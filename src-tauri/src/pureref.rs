//! Reading PureRef 2 boards (`.pur`).
//!
//! A PureRef 2 file is a SQLite database whose first bytes were swapped for a
//! small header; those displaced bytes sit at the end of the file. This
//! module puts the database back together, reads its tables and returns the
//! board as plain data: groups (with their parents), image instances with
//! their place on the canvas in world units, the image resources (embedded
//! bytes or a linked path) and notes. Drawings are counted, not read.
//!
//! Written from the community format description at
//! <https://github.com/FyorDev/pur-2-file-format> (FORMAT.md), checked
//! against boards saved by PureRef 2.0.3 and 2.1.3. PureRef 1.x files use an
//! unrelated format and are refused with a hint to re-save them in PureRef 2.

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;

const OLD_FORMAT: &str =
    "This board was saved by PureRef 1. Open it in PureRef 2, save it, then import it again.";
const NOT_PUREREF: &str = "This doesn't look like a PureRef board";

/// A group on the PureRef canvas (becomes a folder).
#[derive(Debug, Clone, Serialize)]
pub struct Group {
    pub id: i64,
    /// Parent group id, `None` at the top level.
    pub parent: Option<i64>,
    pub name: String,
}

/// One image on the canvas, already in world coordinates.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub id: i64,
    /// Group it sits in, `None` when it is loose on the canvas.
    pub group: Option<i64>,
    /// Resource id (several images can show one resource).
    pub res: i64,
    /// Centre of the visible (cropped) picture, in world units.
    pub cx: f64,
    pub cy: f64,
    /// Width of the visible picture in world units.
    pub w: f64,
    /// Clockwise degrees, applied after the flip (as Locus does).
    pub rot: f64,
    pub fx: bool,
    /// Visible part as fractions of the full image [left, top, right, bottom].
    pub crop: Option<[f64; 4]>,
    pub gray: bool,
    pub opacity: f64,
    pub locked: bool,
    /// Stacking (higher is in front).
    pub z: f64,
}

/// An image resource: its bytes when embedded, else the path it links to.
#[derive(Debug, Clone, Serialize)]
pub struct Resource {
    pub id: i64,
    /// The image's bytes are in the board (else it links to `source`).
    pub embedded: bool,
    /// Where the image came from (a path or a web address), if known.
    pub source: Option<String>,
    pub width: u32,
    pub height: u32,
}

/// A text note, top-left in world units.
#[derive(Debug, Clone, Serialize)]
pub struct Note {
    pub id: i64,
    pub group: Option<i64>,
    pub x: f64,
    pub y: f64,
    /// Fixed width when PureRef had one.
    pub w: Option<f64>,
    /// How much the note was scaled on the canvas.
    pub scale: f64,
    pub text: String,
    pub z: f64,
}

/// A drawn stroke, in world units: points along it (curves sampled).
#[derive(Debug, Clone, Serialize)]
pub struct Stroke {
    pub group: Option<i64>,
    pub pts: Vec<f64>,
    /// "#rrggbb".
    pub color: String,
    pub alpha: f64,
    pub width: f64,
    pub dashed: bool,
    pub z: f64,
}

#[derive(Default, Serialize)]
pub struct Board {
    pub groups: Vec<Group>,
    pub images: Vec<Image>,
    pub resources: Vec<Resource>,
    pub notes: Vec<Note>,
    /// Drawing items on the board.
    pub drawings: usize,
    /// Their strokes.
    pub strokes: Vec<Stroke>,
    /// The unpacked database, for reading image bytes one at a time.
    #[serde(skip)]
    db: Option<Db>,
}

/// A private temporary copy of the board's database, removed when dropped.
struct Db {
    conn: Connection,
    path: PathBuf,
}

impl Drop for Db {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

impl Board {
    /// The encoded bytes of an embedded image (read on demand: boards can
    /// hold gigabytes of images).
    pub fn image_bytes(&self, res: i64) -> Option<Vec<u8>> {
        let db = self.db.as_ref()?;
        db.conn
            .query_row("SELECT data FROM images WHERE id = ?1", [res], |r| match r.get_ref(0)? {
                ValueRef::Blob(b) if !b.is_empty() => Ok(Some(b.to_vec())),
                _ => Ok(None),
            })
            .ok()
            .flatten()
    }
}

// ---------------------------------------------------------------- container

pub(crate) struct Reader<'a> {
    pub(crate) b: &'a [u8],
    pub(crate) at: usize,
}

impl<'a> Reader<'a> {
    pub(crate) fn new(b: &'a [u8]) -> Self {
        Reader { b, at: 0 }
    }
    pub(crate) fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.at.checked_add(n)?;
        let s = self.b.get(self.at..end)?;
        self.at = end;
        Some(s)
    }
    pub(crate) fn u8(&mut self) -> Option<u8> {
        self.take(1).map(|s| s[0])
    }
    pub(crate) fn u32(&mut self) -> Option<u32> {
        self.take(4).map(|s| u32::from_be_bytes(s.try_into().unwrap()))
    }
    pub(crate) fn i32(&mut self) -> Option<i32> {
        self.u32().map(|v| v as i32)
    }
    pub(crate) fn u64(&mut self) -> Option<u64> {
        self.take(8).map(|s| u64::from_be_bytes(s.try_into().unwrap()))
    }
    pub(crate) fn f64(&mut self) -> Option<f64> {
        self.u64().map(f64::from_bits)
    }
    /// Qt QString: byte count, then UTF-16BE. `None` for a null string too.
    fn qstring(&mut self) -> Option<String> {
        let n = self.u32()?;
        if n == u32::MAX {
            return Some(String::new());
        }
        if n % 2 != 0 || n > 1 << 20 {
            return None;
        }
        let raw = self.take(n as usize)?;
        let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        String::from_utf16(&units).ok()
    }
    /// Qt QByteArray: byte count, then bytes.
    fn qbytes(&mut self) -> Option<&'a [u8]> {
        let n = self.u32()?;
        if n == u32::MAX {
            return Some(&[]);
        }
        self.take(n as usize)
    }
}

/// Put the SQLite database back together from a `.pur` file, in place.
pub fn database(mut file: Vec<u8>) -> Result<Vec<u8>, String> {
    let (n, h) = layout(&file)?;
    let _ = n;
    file.drain(..h);
    file.rotate_right(h);
    if !file.starts_with(b"SQLite format 3\0") {
        return Err("This PureRef board is damaged or incomplete".into());
    }
    Ok(file)
}

/// The database length and header length of a `.pur` file.
fn layout(file: &[u8]) -> Result<(usize, usize), String> {
    let mut r = Reader::new(file);
    let version = r.qstring().ok_or(NOT_PUREREF)?;
    let major: u32 = version.split('.').next().and_then(|m| m.parse().ok()).ok_or(NOT_PUREREF)?;
    if major < 2 {
        return Err(OLD_FORMAT.into());
    }
    if major > 2 {
        return Err(format!("This board was saved by a newer PureRef (format {version}), which Locus can't read yet"));
    }
    r.u32().ok_or(NOT_PUREREF)?;
    let n = r.u64().ok_or(NOT_PUREREF)? as usize;
    r.qstring().ok_or(NOT_PUREREF)?; // application version
    r.qstring().ok_or(NOT_PUREREF)?; // checksum (not verified: a mismatch still reads)
    if version != "2.0" {
        r.qbytes().ok_or(NOT_PUREREF)?; // preview thumbnail
    }
    let h = r.at;
    if n < h || n > file.len() || file.len() - n != h {
        return Err("This PureRef board is damaged or incomplete".into());
    }
    Ok((n, h))
}

// ------------------------------------------------------------ cell values

/// A 2D affine transform: x' = a·x + c·y + e, y' = b·x + d·y + f.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Affine {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

impl Affine {
    pub const ID: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };
    /// `self` after `inner` (apply `inner` first).
    pub fn then(&self, outer: &Affine) -> Affine {
        Affine {
            a: outer.a * self.a + outer.c * self.b,
            b: outer.b * self.a + outer.d * self.b,
            c: outer.a * self.c + outer.c * self.d,
            d: outer.b * self.c + outer.d * self.d,
            e: outer.a * self.e + outer.c * self.f + outer.e,
            f: outer.b * self.e + outer.d * self.f + outer.f,
        }
    }
    pub fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        (self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f)
    }
    pub fn invert(&self) -> Option<Affine> {
        let det = self.a * self.d - self.b * self.c;
        if det.abs() < 1e-12 || !det.is_finite() {
            return None;
        }
        let (a, b, c, d) = (self.d / det, -self.b / det, -self.c / det, self.a / det);
        Some(Affine { a, b, c, d, e: -(a * self.e + c * self.f), f: -(b * self.e + d * self.f) })
    }
}

/// The raw bytes of a serialized cell. PureRef stores them as TEXT whose
/// characters are the bytes 0..255 (or, rarely, as a BLOB).
fn cell_bytes(v: ValueRef) -> Option<Vec<u8>> {
    match v {
        ValueRef::Blob(b) => Some(b.to_vec()),
        ValueRef::Text(t) => {
            let s = std::str::from_utf8(t).ok()?;
            s.chars().map(|c| u8::try_from(c as u32).ok()).collect()
        }
        _ => None,
    }
}

/// Skip a QVariant header: type id, null flag, and a custom type's name.
pub(crate) fn variant(r: &mut Reader, want: u32, name: &[u8]) -> Option<()> {
    let ty = r.u32()?;
    if ty != want {
        return None;
    }
    r.u8()?;
    if ty == 1024 {
        let n = r.qbytes()?;
        if n.strip_suffix(b"\0").unwrap_or(n) != name {
            return None;
        }
    }
    Some(())
}

/// A serialized QTransform (nine doubles, row by row).
pub fn transform(bytes: &[u8]) -> Option<Affine> {
    let mut r = Reader::new(bytes);
    variant(&mut r, 80, b"")?;
    let m: Vec<f64> = (0..9).map(|_| r.f64()).collect::<Option<_>>()?;
    let t = Affine { a: m[0], b: m[1], c: m[3], d: m[4], e: m[6], f: m[7] };
    [t.a, t.b, t.c, t.d, t.e, t.f].iter().all(|v| v.is_finite()).then_some(t)
}

/// Bounding box of a serialized QPainterPath: (x0, y0, x1, y1).
pub fn path_bounds(bytes: &[u8]) -> Option<(f64, f64, f64, f64)> {
    let mut r = Reader::new(bytes);
    variant(&mut r, 1024, b"QPainterPath")?;
    let n = r.u32()?;
    if n == 0 || n > 1 << 20 {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for _ in 0..n {
        r.i32()?;
        let (x, y) = (r.f64()?, r.f64()?);
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    (x1 > x0 && y1 > y0).then_some((x0, y0, x1, y1))
}

/// A serialized QSizeF.
fn size(bytes: &[u8]) -> Option<(f64, f64)> {
    let mut r = Reader::new(bytes);
    variant(&mut r, 22, b"")?;
    Some((r.f64()?, r.f64()?))
}

/// Plain text from a note's Qt rich-text HTML: paragraphs and line breaks
/// become new lines, tags go, entities are decoded.
pub fn html_text(html: &str) -> String {
    let body = match html.find("<body") {
        Some(i) => &html[i..],
        None => html,
    };
    let mut out = String::new();
    let mut rest = body;
    while let Some(lt) = rest.find('<') {
        out.push_str(&rest[..lt]);
        let Some(gt) = rest[lt..].find('>') else { break };
        let tag = rest[lt + 1..lt + gt].trim_start_matches('/').to_ascii_lowercase();
        let name = tag.split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
        if matches!(name, "br" | "p" | "div" | "li" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "tr") && !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        rest = &rest[lt + gt + 1..];
    }
    out.push_str(rest);
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    let lines: Vec<&str> = decoded.lines().map(|l| l.trim_end()).collect();
    lines.join("\n").trim().to_string()
}

// ----------------------------------------------------------------- tables

struct Row {
    id: i64,
    parent: i64,
    name: Option<String>,
    transform: Affine,
    z: f64,
    opacity: f64,
    locked: bool,
}

/// Read a PureRef 2 board from the bytes of a `.pur` file.
pub fn read(file: Vec<u8>) -> Result<Board, String> {
    let db = database(file)?;
    // rusqlite opens files; a private temporary copy keeps this simple.
    let tmp = temp_path();
    std::fs::write(&tmp, &db).map_err(|e| e.to_string())?;
    drop(db);
    let conn = match Connection::open_with_flags(&tmp, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX) {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("Couldn't read this PureRef board ({e})"));
        }
    };
    let db = Db { conn, path: tmp };
    let mut board = read_db(&db.conn).map_err(|e| format!("Couldn't read this PureRef board ({e})"))?;
    board.db = Some(db);
    Ok(board)
}

fn temp_path() -> PathBuf {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    std::env::temp_dir().join(format!("locus-pureref-{}-{t}-{n}.sqlite", std::process::id()))
}

fn read_db(conn: &Connection) -> rusqlite::Result<Board> {
    let mut rows: HashMap<i64, Row> = HashMap::new();
    {
        let mut q = conn.prepare("SELECT id, parent, name, transform, z, opacity, locked FROM items")?;
        let mut it = q.query([])?;
        while let Some(r) = it.next()? {
            let id: i64 = r.get(0)?;
            let parent: Option<i64> = r.get(1).ok();
            let name: Option<String> = r.get(2).ok().flatten();
            let t = cell_bytes(r.get_ref(3)?).and_then(|b| transform(&b)).unwrap_or(Affine::ID);
            let z: f64 = r.get::<_, Option<f64>>(4).ok().flatten().unwrap_or(0.0);
            let opacity: f64 = r.get::<_, Option<f64>>(5).ok().flatten().unwrap_or(1.0);
            let locked: i64 = r.get::<_, Option<i64>>(6).ok().flatten().unwrap_or(0);
            rows.insert(id, Row { id, parent: parent.unwrap_or(-1), name, transform: t, z, opacity, locked: locked != 0 });
        }
    }
    let ids = |table: &str| -> rusqlite::Result<Vec<i64>> {
        let mut q = conn.prepare(&format!("SELECT id FROM {table}"))?;
        let v = q.query_map([], |r| r.get(0))?.collect();
        v
    };
    let group_ids: std::collections::HashSet<i64> = ids("items_groups")?.into_iter().collect();

    // World transform of an item: its own, then each parent's.
    let world = |id: i64| -> Affine {
        let mut t = Affine::ID;
        let mut cur = Some(id);
        let mut steps = 0;
        while let Some(i) = cur {
            let Some(row) = rows.get(&i) else { break };
            t = t.then(&row.transform);
            cur = (row.parent >= 0).then_some(row.parent);
            steps += 1;
            if steps > 64 {
                break;
            }
        }
        t
    };
    // The nearest group an item sits in.
    let group_of = |id: i64| -> Option<i64> {
        let mut cur = rows.get(&id).map(|r| r.parent);
        let mut steps = 0;
        while let Some(p) = cur {
            if p < 0 || steps > 64 {
                return None;
            }
            if group_ids.contains(&p) {
                return Some(p);
            }
            cur = rows.get(&p).map(|r| r.parent);
            steps += 1;
        }
        None
    };

    let mut board = Board::default();
    let mut gids: Vec<i64> = group_ids.iter().copied().filter(|g| rows.contains_key(g)).collect();
    gids.sort_unstable();
    for g in gids {
        let row = &rows[&g];
        board.groups.push(Group { id: g, parent: group_of(row.id), name: row.name.clone().unwrap_or_default().trim().to_string() });
    }

    {
        let mut q = conn.prepare("SELECT id, source_type, source, origin, length(data) > 0, width, height FROM images")?;
        let mut it = q.query([])?;
        while let Some(r) = it.next()? {
            let embedded = r.get::<_, Option<bool>>(4).ok().flatten().unwrap_or(false);
            let source: Option<String> = r.get::<_, Option<String>>(2).ok().flatten().filter(|s| !s.is_empty());
            let origin: Option<String> = r.get::<_, Option<String>>(3).ok().flatten().filter(|s| !s.is_empty());
            board.resources.push(Resource {
                id: r.get(0)?,
                embedded,
                source: source.or(origin),
                width: r.get::<_, Option<i64>>(5).ok().flatten().unwrap_or(0).max(0) as u32,
                height: r.get::<_, Option<i64>>(6).ok().flatten().unwrap_or(0).max(0) as u32,
            });
        }
    }
    let sizes: HashMap<i64, (f64, f64)> = board.resources.iter().map(|r| (r.id, (r.width as f64, r.height as f64))).collect();

    {
        let mut q = conn.prepare("SELECT id, image, image_transform, image_bounds, flags FROM items_images")?;
        let mut it = q.query([])?;
        while let Some(r) = it.next()? {
            let id: i64 = r.get(0)?;
            let res: i64 = r.get(1)?;
            let Some(row) = rows.get(&id) else { continue };
            let Some(&(pw, ph)) = sizes.get(&res) else { continue };
            if pw <= 0.0 || ph <= 0.0 {
                continue;
            }
            let it_t = cell_bytes(r.get_ref(2)?).and_then(|b| transform(&b)).unwrap_or(Affine { e: -pw / 2.0, f: -ph / 2.0, ..Affine::ID });
            let bounds = cell_bytes(r.get_ref(3)?).and_then(|b| path_bounds(&b));
            let flags: i64 = r.get::<_, Option<i64>>(4).ok().flatten().unwrap_or(1);
            if let Some(img) = place_image(id, res, (pw, ph), &it_t, bounds, &world(id)) {
                board.images.push(Image {
                    group: group_of(id),
                    gray: flags & 2 != 0,
                    opacity: row.opacity.clamp(0.0, 1.0),
                    locked: row.locked,
                    z: row.z,
                    ..img
                });
            }
        }
    }

    {
        let mut q = conn.prepare("SELECT id, text, fixed_size FROM items_notes")?;
        let mut it = q.query([])?;
        while let Some(r) = it.next()? {
            let id: i64 = r.get(0)?;
            let Some(row) = rows.get(&id) else { continue };
            let html: String = r.get::<_, Option<String>>(1).ok().flatten().unwrap_or_default();
            let text = html_text(&html);
            if text.is_empty() {
                continue;
            }
            let t = world(id);
            let scale = (t.a * t.a + t.b * t.b).sqrt();
            let fixed = cell_bytes(r.get_ref(2)?).and_then(|b| size(&b)).filter(|s| s.0 > 0.0);
            let (x, y) = t.apply(0.0, 0.0);
            board.notes.push(Note { id, group: group_of(id), x, y, w: fixed.map(|s| s.0 * scale), scale, text, z: row.z });
        }
    }
    {
        let mut q = conn.prepare("SELECT id, strokes FROM items_drawings")?;
        let mut it = q.query([])?;
        while let Some(r) = it.next()? {
            let id: i64 = r.get(0)?;
            board.drawings += 1;
            let Some(row) = rows.get(&id) else { continue };
            let Some(bytes) = cell_bytes(r.get_ref(1)?) else { continue };
            let t = world(id);
            let scale = (t.a * t.d - t.b * t.c).abs().sqrt();
            for mut st in crate::pureref_draw::strokes(&bytes, &t, scale) {
                st.group = group_of(id);
                st.z = row.z;
                board.strokes.push(st);
            }
        }
    }
    board.images.sort_by(|a, b| a.z.total_cmp(&b.z).then(a.id.cmp(&b.id)));
    Ok(board)
}

/// Where an image instance shows on the canvas. `it_t` maps the image's
/// pixels into the item, `bounds` is its clip in item coordinates (the crop)
/// and `world` maps the item onto the canvas.
pub fn place_image(id: i64, res: i64, (pw, ph): (f64, f64), it_t: &Affine, bounds: Option<(f64, f64, f64, f64)>, world: &Affine) -> Option<Image> {
    // Pixels straight to the canvas.
    let p = it_t.then(world);
    // The crop, in pixels.
    let (mut l, mut t, mut r, mut b) = (0.0, 0.0, pw, ph);
    if let (Some((x0, y0, x1, y1)), Some(inv)) = (bounds, it_t.invert()) {
        let corners = [inv.apply(x0, y0), inv.apply(x1, y0), inv.apply(x0, y1), inv.apply(x1, y1)];
        l = corners.iter().map(|c| c.0).fold(f64::MAX, f64::min).max(0.0);
        t = corners.iter().map(|c| c.1).fold(f64::MAX, f64::min).max(0.0);
        r = corners.iter().map(|c| c.0).fold(f64::MIN, f64::max).min(pw);
        b = corners.iter().map(|c| c.1).fold(f64::MIN, f64::max).min(ph);
        if r - l < 1.0 || b - t < 1.0 {
            (l, t, r, b) = (0.0, 0.0, pw, ph);
        }
    }
    let crop = [l / pw, t / ph, r / pw, b / ph];
    let full = crop[0] < 1e-4 && crop[1] < 1e-4 && crop[2] > 1.0 - 1e-4 && crop[3] > 1.0 - 1e-4;
    let (cx, cy) = p.apply((l + r) / 2.0, (t + b) / 2.0);
    // Split the linear part into flip, rotation and scale. Locus flips the
    // image horizontally first, then rotates; a vertical flip is the same as
    // a horizontal one turned 180°.
    let det = p.a * p.d - p.b * p.c;
    let sx = (p.a * p.a + p.b * p.b).sqrt();
    if !(sx > 0.0) || !det.is_finite() || det == 0.0 {
        return None;
    }
    let fx = det < 0.0;
    let rot = if fx { (-p.b).atan2(-p.a) } else { p.b.atan2(p.a) }.to_degrees();
    let rot = if rot.abs() < 1e-6 { 0.0 } else { rot };
    Some(Image {
        id,
        group: None,
        res,
        cx,
        cy,
        w: (r - l) * sx,
        rot,
        fx,
        crop: (!full).then_some(crop),
        gray: false,
        opacity: 1.0,
        locked: false,
        z: 0.0,
    })
}
