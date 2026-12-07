//! Tests for reading PureRef 2 boards and importing them. The boards are
//! built here from scratch (schema, serialized cells and container), so no
//! third-party files are needed.

use crate::pureref::{self, Affine};
use crate::pureref_import;
use rusqlite::Connection;
use std::fs;
use std::path::Path;

const SCHEMA: &str = "
CREATE TABLE images (id INTEGER PRIMARY KEY,source_type INTEGER,origin TEXT,source TEXT,format TEXT,checksum TEXT,data BLOB,width INTEGER,height INTEGER);
CREATE TABLE metadata (id INTEGER PRIMARY KEY,scene_rect TEXT,application_version TEXT,view_transform TEXT,thumbnail BLOB,horizontal_scroll INTEGER,vertical_scroll INTEGER,last_save_path TEXT,last_load_path TEXT,last_load_checksum TEXT,saved INTEGER);
CREATE TABLE items (parent INTEGER,id INTEGER PRIMARY KEY,name TEXT,transform BLOB,sort_order BLOB,z REAL,opacity REAL,locked INTEGER,comment INTEGER);
CREATE TABLE items_images (image INTEGER,playback_speed REAL,id INTEGER PRIMARY KEY,playback_state INTEGER,image_transform BLOB,image_bounds BLOB,playback_frame INTEGER,flags INTEGER);
CREATE TABLE items_drawings (id INTEGER PRIMARY KEY,strokes BLOB);
CREATE TABLE items_notes (text_color TEXT,id INTEGER PRIMARY KEY,fixed_size TEXT,background_color TEXT,text TEXT,style INTEGER);
CREATE TABLE items_groups (id INTEGER PRIMARY KEY,background_color TEXT,lock_mode INTEGER);
";

/// Bytes stored the way PureRef stores them: one character per byte.
fn latin1(b: &[u8]) -> String {
    b.iter().map(|&c| c as char).collect()
}

fn qtransform(t: [f64; 6]) -> String {
    let [a, b, c, d, e, f] = t;
    let mut out = 80u32.to_be_bytes().to_vec();
    out.push(0);
    for v in [a, b, 0.0, c, d, 0.0, e, f, 1.0] {
        out.extend(v.to_be_bytes());
    }
    latin1(&out)
}

fn qrect_path(x0: f64, y0: f64, x1: f64, y1: f64) -> String {
    let mut out = 1024u32.to_be_bytes().to_vec();
    out.push(0);
    out.extend(13u32.to_be_bytes());
    out.extend(b"QPainterPath\0");
    out.extend(5u32.to_be_bytes());
    for (i, (x, y)) in [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)].into_iter().enumerate() {
        out.extend((if i == 0 { 0i32 } else { 1 }).to_be_bytes());
        out.extend(x.to_be_bytes());
        out.extend(y.to_be_bytes());
    }
    out.extend(0i32.to_be_bytes());
    out.extend(0i32.to_be_bytes());
    latin1(&out)
}

/// One dashed orange stroke: a line then a curve, in the stroke list format.
fn strokes_cell() -> String {
    let mut out = 1024u32.to_be_bytes().to_vec();
    out.push(0);
    let name = b"QList<GraphicsDrawItem::Stroke>\0";
    out.extend((name.len() as u32).to_be_bytes());
    out.extend(name);
    out.extend(1u32.to_be_bytes());
    out.push(100); // version
    out.push(1); // RGB
    for c in [255u16, 255, 100, 20, 0] {
        out.extend((c * 257).to_be_bytes());
    }
    out.extend(3.0f64.to_be_bytes());
    let els: [(i32, f64, f64); 5] = [(0, 0.0, 0.0), (1, 100.0, 0.0), (2, 100.0, 50.0), (3, 50.0, 100.0), (3, 0.0, 100.0)];
    out.extend((els.len() as u32).to_be_bytes());
    for (t, x, y) in els {
        out.extend(t.to_be_bytes());
        out.extend(x.to_be_bytes());
        out.extend(y.to_be_bytes());
    }
    out.extend(0i32.to_be_bytes());
    out.extend(0i32.to_be_bytes());
    out.extend(0f64.to_be_bytes());
    out.extend(0f64.to_be_bytes());
    out.extend(1i32.to_be_bytes()); // dashed
    latin1(&out)
}

fn qstring(s: &str) -> Vec<u8> {
    let units: Vec<u8> = s.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
    let mut out = (units.len() as u32).to_be_bytes().to_vec();
    out.extend(units);
    out
}

/// Wrap a SQLite database in PureRef's container (2.1 layout, empty thumbnail).
fn wrap(db: &[u8]) -> Vec<u8> {
    let mut head = qstring("2.1");
    head.extend(0u32.to_be_bytes());
    head.extend((db.len() as u64).to_be_bytes());
    head.extend(qstring("2.1.3"));
    head.extend(qstring(&"0".repeat(32)));
    head.extend(0u32.to_be_bytes()); // empty thumbnail
    let h = head.len();
    let mut file = head;
    file.extend(&db[h..]);
    file.extend(&db[..h]);
    file
}

fn png(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
    let img = image::RgbImage::from_pixel(w, h, image::Rgb(rgb));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// A board: group "Heroes" holding group "Faces" (nested); a red 40×20 image
/// in Faces twice (once cropped, once flipped and rotated), a blue 10×10
/// image loose on the canvas, a linked image that isn't on disk, and a note.
fn sample_board(dir: &Path) -> Vec<u8> {
    let path = dir.join("scene.sqlite");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    let red = png(40, 20, [255, 0, 0]);
    let blue = png(10, 10, [0, 0, 255]);
    let ins_img = "INSERT INTO images (id, source_type, origin, source, format, data, width, height) VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7)";
    conn.execute(ins_img, rusqlite::params![0, 1, "C:/refs/red face.png", "PNG", red, 40, 20]).unwrap();
    conn.execute(ins_img, rusqlite::params![1, 1, "https://example.com/sky.png?x=1", "PNG", blue, 10, 10]).unwrap();
    conn.execute(ins_img, rusqlite::params![2, 2, "/nowhere/missing.png", "png", Option::<Vec<u8>>::None, 8, 8]).unwrap();
    let ins = "INSERT INTO items (parent, id, name, transform, z, opacity, locked) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)";
    let id = |x: f64, y: f64| qtransform([1.0, 0.0, 0.0, 1.0, x, y]);
    conn.execute(ins, rusqlite::params![-1, 10, "Heroes", id(100.0, 0.0), 1.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![10, 11, "Faces/Close", id(0.0, 50.0), 2.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![-1, 12, "Empty", id(0.0, 0.0), 0.0, 1.0, 0]).unwrap();
    // Red, plain: centre (100+0+20, 0+50+10)... at local (20, 10), scale 2.
    conn.execute(ins, rusqlite::params![11, 20, Option::<String>::None, qtransform([2.0, 0.0, 0.0, 2.0, 20.0, 10.0]), 5.0, 0.5, 1]).unwrap();
    // Red again: flipped horizontally and turned 90° clockwise.
    conn.execute(ins, rusqlite::params![11, 21, Option::<String>::None, qtransform([0.0, 1.0, 1.0, 0.0, 300.0, 0.0]), 6.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![-1, 22, Option::<String>::None, id(-50.0, -50.0), 3.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![-1, 23, Option::<String>::None, id(0.0, 0.0), 4.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![-1, 30, Option::<String>::None, id(10.0, 400.0), 7.0, 1.0, 0]).unwrap();
    // An unnamed group titled by a note inside it (as people do in PureRef).
    conn.execute(ins, rusqlite::params![-1, 13, Option::<String>::None, id(0.0, 1000.0), 0.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![13, 24, Option::<String>::None, id(0.0, 100.0), 8.0, 1.0, 0]).unwrap();
    conn.execute(ins, rusqlite::params![13, 31, Option::<String>::None, id(0.0, 0.0), 9.0, 1.0, 0]).unwrap();
    // A drawing scaled ×2 and moved to (10, 20).
    conn.execute(ins, rusqlite::params![-1, 40, Option::<String>::None, qtransform([2.0, 0.0, 0.0, 2.0, 10.0, 20.0]), 10.0, 1.0, 0]).unwrap();
    conn.execute("INSERT INTO items_drawings (id, strokes) VALUES (40, ?1)", [strokes_cell()]).unwrap();
    let ins_ii = "INSERT INTO items_images (image, id, image_transform, image_bounds, flags) VALUES (?1, ?2, ?3, ?4, ?5)";
    let half = |w: f64, h: f64| qtransform([1.0, 0.0, 0.0, 1.0, -w / 2.0, -h / 2.0]);
    // Crop the left half of the red image: pixels 0..20 × 0..20.
    conn.execute(ins_ii, rusqlite::params![0, 20, half(40.0, 20.0), qrect_path(-20.0, -10.0, 0.0, 10.0), 3]).unwrap();
    conn.execute(ins_ii, rusqlite::params![0, 21, half(40.0, 20.0), qrect_path(-20.0, -10.0, 20.0, 10.0), 1]).unwrap();
    conn.execute(ins_ii, rusqlite::params![1, 22, half(10.0, 10.0), qrect_path(-5.0, -5.0, 5.0, 5.0), 1]).unwrap();
    conn.execute(ins_ii, rusqlite::params![1, 24, half(10.0, 10.0), qrect_path(-5.0, -5.0, 5.0, 5.0), 1]).unwrap();
    conn.execute(ins_ii, rusqlite::params![2, 23, half(8.0, 8.0), qrect_path(-4.0, -4.0, 4.0, 4.0), 1]).unwrap();
    conn.execute("INSERT INTO items_groups (id, lock_mode) VALUES (10, 1), (11, 1), (12, 1), (13, 1)", []).unwrap();
    conn.execute(
        "INSERT INTO items_notes (id, text, fixed_size, style) VALUES (30, ?1, NULL, 0)",
        ["<!DOCTYPE HTML><html><head><style>p{}</style></head><body><p>Look at the <b>light</b> &amp; shadow</p><p>second line</p></body></html>"],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO items_notes (id, text, fixed_size, style) VALUES (31, ?1, NULL, 0)",
        ["<html><body><p>MOOD / Rooftops</p><p>more words</p></body></html>"],
    )
    .unwrap();
    drop(conn);
    let db = fs::read(&path).unwrap();
    fs::remove_file(&path).unwrap();
    wrap(&db)
}

#[test]
fn affine_composes_inner_first() {
    let scale = Affine { a: 2.0, d: 2.0, ..Affine::ID };
    let shift = Affine { e: 10.0, ..Affine::ID };
    assert_eq!(scale.then(&shift).apply(1.0, 1.0), (12.0, 2.0));
    assert_eq!(shift.then(&scale).apply(1.0, 1.0), (22.0, 2.0));
    let inv = scale.then(&shift).invert().unwrap();
    assert_eq!(inv.apply(12.0, 2.0), (1.0, 1.0));
}

#[test]
fn reads_container_and_refuses_other_formats() {
    let dir = tempfile::tempdir().unwrap();
    let file = sample_board(dir.path());
    assert!(pureref::database(file.clone()).unwrap().starts_with(b"SQLite format 3\0"));
    let mut old = qstring("1.10");
    old.extend([0u8; 64]);
    assert!(pureref::database(old).unwrap_err().contains("PureRef 1"));
    assert!(pureref::database(b"\x89PNG\r\n".to_vec()).is_err());
    assert!(pureref::database(file[..file.len() - 10].to_vec()).is_err());
}

#[test]
fn reads_groups_images_and_notes() {
    let dir = tempfile::tempdir().unwrap();
    let board = pureref::read(sample_board(dir.path())).unwrap();
    let names: Vec<_> = board.groups.iter().map(|g| (g.id, g.parent, g.name.as_str())).collect();
    assert_eq!(names, vec![(10, None, "Heroes"), (11, Some(10), "Faces/Close"), (12, None, "Empty"), (13, None, "")]);
    assert_eq!(board.images.len(), 5);
    let red = board.images.iter().find(|i| i.id == 20).unwrap();
    assert_eq!(red.group, Some(11));
    // Crop keeps pixels 0..20 of 40 wide; shown width = 20 px × scale 2.
    assert_eq!(red.crop, Some([0.0, 0.0, 0.5, 1.0]));
    assert!((red.w - 40.0).abs() < 1e-9);
    // Centre of the crop: local (-10, 0) → ×2 + (20, 10) → + group offsets (100, 50).
    assert!((red.cx - 100.0).abs() < 1e-9 && (red.cy - 60.0).abs() < 1e-9, "{red:?}");
    assert!(red.gray && red.locked && (red.opacity - 0.5).abs() < 1e-9);
    assert_eq!(red.rot, 0.0);
    assert!(!red.fx);
    let turned = board.images.iter().find(|i| i.id == 21).unwrap();
    assert!(turned.fx, "{turned:?}");
    assert!((turned.w - 40.0).abs() < 1e-9);
    assert!(turned.crop.is_none());
    // Flipped, then turned a quarter anticlockwise: x axis ends up pointing down.
    assert!((turned.rot + 90.0).abs() < 1e-9, "{turned:?}");
    let loose = board.images.iter().find(|i| i.id == 22).unwrap();
    assert_eq!(loose.group, None);
    assert_eq!((loose.cx, loose.cy, loose.w), (-50.0, -50.0, 10.0));
    assert_eq!(board.notes.len(), 2);
    assert_eq!(board.notes[1].group, Some(13));
    assert_eq!(board.notes[0].text, "Look at the light & shadow\nsecond line");
    assert_eq!((board.notes[0].x, board.notes[0].y), (10.0, 400.0));
    // The drawing: one stroke, color, dashes, width and points in world units.
    assert_eq!(board.drawings, 1);
    let st = &board.strokes[0];
    assert_eq!((st.color.as_str(), st.dashed, st.width), ("#ff6414", true, 6.0));
    assert_eq!(&st.pts[..4], &[10.0, 20.0, 210.0, 20.0]);
    assert_eq!(&st.pts[st.pts.len() - 2..], &[10.0, 220.0]);
    assert_eq!(st.pts.len(), 2 * (2 + 8));
    // Back to front.
    let zs: Vec<f64> = board.images.iter().map(|i| i.z).collect();
    assert!(zs.windows(2).all(|w| w[0] <= w[1]));
}

#[test]
fn imports_files_into_folders_by_group() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("board");
    fs::create_dir_all(root.join("refs")).unwrap();
    let pur = dir.path().join("My Board.pur");
    fs::write(&pur, sample_board(dir.path())).unwrap();

    let plan = pureref_import::import(&root, &pur, "refs").unwrap();
    assert_eq!(plan.folder, "refs/My Board");
    // Folders only for groups with images; "/" in a name is replaced.
    // An unnamed group is named after its title note.
    assert_eq!(plan.folders, vec!["refs/My Board/MOOD Rooftops", "refs/My Board/Heroes/Faces Close", "refs/My Board/Heroes", "refs/My Board"]);
    let files: Vec<&str> = plan.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(files, vec!["refs/My Board/sky.png", "refs/My Board/Heroes/Faces Close/red face.png", "refs/My Board/MOOD Rooftops/sky.png"]);
    assert_eq!(fs::read(root.join("refs/My Board/sky.png")).unwrap(), png(10, 10, [0, 0, 255]));
    assert!(!root.join("refs/My Board/Empty").exists());
    // Both uses of the red image point at its one file; the web address is kept.
    assert_eq!(plan.items.len(), 4);
    assert_eq!(plan.items.iter().filter(|i| i.path.ends_with("red face.png")).count(), 2);
    let sky = plan.items.iter().find(|i| i.path == "refs/My Board/sky.png").unwrap();
    assert_eq!(sky.source.as_deref(), Some("https://example.com/sky.png?x=1"));
    assert_eq!(plan.missing, vec!["/nowhere/missing.png"]);
    // The title note became the folder's name, so only the other note comes along.
    assert_eq!(plan.notes.len(), 1);
    assert!(plan.notes[0].text.starts_with("Look at"));
    assert_eq!(plan.marks.len(), 1);
    assert_eq!(plan.marks[0].color, "#ff6414");

    // Importing again never overwrites: a second top folder.
    let again = pureref_import::import(&root, &pur, "refs").unwrap();
    assert_eq!(again.folder, "refs/My Board 2");

    // Undo removes exactly what was made.
    assert!(pureref_import::undo(&root, &plan).is_empty());
    assert!(!root.join("refs/My Board").exists());
    assert!(root.join("refs/My Board 2/sky.png").exists());
}

#[test]
fn undo_leaves_changed_things_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("board");
    fs::create_dir_all(&root).unwrap();
    let pur = dir.path().join("b.pur");
    fs::write(&pur, sample_board(dir.path())).unwrap();
    let plan = pureref_import::import(&root, &pur, "").unwrap();
    fs::write(root.join("b/notes.txt"), "mine").unwrap();
    let kept = pureref_import::undo(&root, &plan);
    assert_eq!(kept.len(), 1, "{kept:?}");
    assert!(root.join("b/notes.txt").exists());
    assert!(!root.join("b/sky.png").exists());
    assert!(pureref_import::remove_empty_dir(&root, "").is_err());
}

#[test]
fn copies_linked_images_found_next_to_the_board() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("board");
    fs::create_dir_all(&root).unwrap();
    fs::create_dir_all(dir.path().join("missing-dir")).unwrap();
    fs::write(dir.path().join("missing.png"), png(8, 8, [0, 255, 0])).unwrap();
    let pur = dir.path().join("b.pur");
    fs::write(&pur, sample_board(dir.path())).unwrap();
    let plan = pureref_import::import(&root, &pur, "").unwrap();
    assert!(plan.missing.is_empty());
    assert!(root.join("b/missing.png").exists());
}

/// Read every `.pur` in `$PUR_DIR` (boards saved by PureRef itself) and print
/// what was found. `PUR_DIR=… cargo test real_boards -- --ignored --nocapture`
#[test]
#[ignore]
fn real_boards() {
    let Ok(dir) = std::env::var("PUR_DIR") else { return };
    let mut paths: Vec<_> = fs::read_dir(dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "pur")).collect();
    paths.sort();
    for p in paths {
        match pureref::read(fs::read(&p).unwrap()) {
            Ok(b) => {
                println!("{}: {} groups, {} images, {} notes, {} drawings", p.display(), b.groups.len(), b.images.len(), b.notes.len(), b.drawings);
                for g in &b.groups { println!("   group {:?}", g); }
                for i in &b.images { println!("   image {} res {} group {:?} c=({:.1},{:.1}) w={:.1} rot={:.1} fx={} crop={:?} gray={} op={}", i.id, i.res, i.group, i.cx, i.cy, i.w, i.rot, i.fx, i.crop, i.gray, i.opacity); }
                for r in &b.resources { println!("   res {} {:?} {}x{} embedded={}", r.id, r.source, r.width, r.height, r.embedded); }
                for n in &b.notes { println!("   note ({:.1},{:.1}) w={:?} {:?}", n.x, n.y, n.w, n.text); }
            }
            Err(e) => println!("{}: ERROR {e}", p.display()),
        }
    }
}
