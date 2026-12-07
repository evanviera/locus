//! Importing a PureRef board into a Locus board: every image becomes a real
//! file, every PureRef group a folder (nested groups, nested folders), all
//! inside one new folder named after the `.pur` file. Images loose on the
//! PureRef canvas go in that top folder. One picture used several times in a
//! group is saved once; its other uses become canvas instances.
//!
//! Nothing existing is overwritten: names are made unique and files are
//! created with `create_new`. The frontend places everything on the canvas
//! from the returned plan, and undo removes exactly the files and folders
//! made here.

use crate::collect::{safe_name, sniff_ext};
use crate::fsops::{free_name, inside};
use crate::pureref::{self, Board};
use crate::scan::rel_path;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    pub path: String,
    pub size: u64,
}

/// One canvas object to place: the file it shows and where.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Placed {
    pub path: String,
    pub cx: f64,
    pub cy: f64,
    pub w: f64,
    pub rot: f64,
    pub fx: bool,
    pub crop: Option<[f64; 4]>,
    pub gray: bool,
    pub opacity: f64,
    pub locked: bool,
    pub z: f64,
    /// Where the picture came from, when PureRef knew (a web address or a path).
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacedNote {
    pub x: f64,
    pub y: f64,
    pub w: Option<f64>,
    pub scale: f64,
    pub text: String,
}

/// A drawn stroke to bring over as a Locus mark.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacedMark {
    pub pts: Vec<f64>,
    pub color: String,
    pub width: f64,
    pub dashed: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    /// The new top folder (board-relative).
    pub folder: String,
    /// Files made, in order.
    pub files: Vec<Made>,
    /// Folders made, deepest first (the order to remove them in).
    pub folders: Vec<String>,
    /// Canvas objects, back to front.
    pub items: Vec<Placed>,
    pub notes: Vec<PlacedNote>,
    pub marks: Vec<PlacedMark>,
    /// Linked images whose file isn't on this computer.
    pub missing: Vec<String>,
    pub drawings: usize,
}

/// A folder name that is safe everywhere (no separators, no leading dot).
pub fn folder_name(name: &str, fallback: &str) -> String {
    let cleaned: String = name.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let mut s = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    s = s.trim_start_matches('.').trim_end_matches(['.', ' ']).to_string();
    if s.chars().count() > 80 {
        s = s.chars().take(80).collect::<String>().trim_end().to_string();
    }
    if s.is_empty() {
        fallback.to_string()
    } else {
        s
    }
}

/// The last segment of a path or address (either slash), for a file name.
fn base_name(source: &str) -> String {
    let s = source.split(['?', '#']).next().unwrap_or(source);
    crate::percent_decode(s.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or(""))
}

struct Writer<'a> {
    root: &'a Path,
    plan: Plan,
}

impl Writer<'_> {
    fn mkdir(&mut self, parent: &Path, name: &str) -> Result<PathBuf, String> {
        let dir = free_name(parent, name);
        fs::create_dir(&dir).map_err(|e| format!("Couldn't make the folder {name}: {e}"))?;
        self.plan.folders.insert(0, rel_path(self.root, &dir));
        Ok(dir)
    }

    fn write(&mut self, dir: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
        let dest = free_name(dir, &safe_name(name, bytes));
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&dest).map_err(|e| e.to_string())?;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        let rel = rel_path(self.root, &dest);
        self.plan.files.push(Made { path: rel.clone(), size: bytes.len() as u64 });
        Ok(rel)
    }
}

/// Import the `.pur` file at `pur` into the board folder `to_folder`.
pub fn import(root: &Path, pur: &Path, to_folder: &str) -> Result<Plan, String> {
    let bytes = fs::read(pur).map_err(|e| format!("Couldn't open {}: {e}", pur.display()))?;
    let board = pureref::read(bytes)?;
    if board.images.is_empty() && board.notes.is_empty() && board.strokes.is_empty() {
        return Err("This PureRef board has no images or notes to import".into());
    }
    let parent = inside(root, to_folder)?;
    if !parent.is_dir() {
        return Err(format!("The folder {to_folder} is no longer on disk"));
    }
    let stem = pur.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut w = Writer { root, plan: Plan { drawings: board.drawings, ..Plan::default() } };
    let top = w.mkdir(&parent, &folder_name(&stem, "PureRef board"))?;
    w.plan.folder = rel_path(root, &top);
    let result = fill(&mut w, &board, &top, pur.parent());
    if let Err(e) = result {
        undo(root, &w.plan);
        return Err(e);
    }
    Ok(w.plan)
}

fn fill(w: &mut Writer, board: &Board, top: &Path, pur_dir: Option<&Path>) -> Result<(), String> {
    // Only groups that hold an image (at any depth) get a folder.
    let parent_of: HashMap<i64, Option<i64>> = board.groups.iter().map(|g| (g.id, g.parent)).collect();
    let mut needed: std::collections::HashSet<i64> = Default::default();
    for img in &board.images {
        let mut cur = img.group;
        let mut steps = 0;
        while let Some(g) = cur {
            if !needed.insert(g) || steps > 64 {
                break;
            }
            cur = parent_of.get(&g).copied().flatten();
            steps += 1;
        }
    }
    // PureRef groups rarely have names; people title them with a note
    // inside. An unnamed group takes its topmost note's first line as its
    // folder name, and that note isn't brought over (the folder label says it).
    let titles = group_titles(board);
    let names: HashMap<i64, &str> = board
        .groups
        .iter()
        .map(|g| (g.id, if g.name.is_empty() { titles.get(&g.id).map(|(_, t)| t.as_str()).unwrap_or("") } else { g.name.as_str() }))
        .collect();
    let used: std::collections::HashSet<i64> = board
        .groups
        .iter()
        .filter(|g| g.name.is_empty() && needed.contains(&g.id))
        .filter_map(|g| titles.get(&g.id).map(|(id, _)| *id))
        .collect();
    let mut dirs: HashMap<i64, PathBuf> = HashMap::new();
    fn dir_for(w: &mut Writer, g: i64, top: &Path, parent_of: &HashMap<i64, Option<i64>>, names: &HashMap<i64, &str>, dirs: &mut HashMap<i64, PathBuf>, depth: u32) -> Result<PathBuf, String> {
        if let Some(d) = dirs.get(&g) {
            return Ok(d.clone());
        }
        let parent = match parent_of.get(&g).copied().flatten() {
            Some(p) if depth < 64 => dir_for(w, p, top, parent_of, names, dirs, depth + 1)?,
            _ => top.to_path_buf(),
        };
        let d = w.mkdir(&parent, &folder_name(names.get(&g).copied().unwrap_or(""), "Group"))?;
        dirs.insert(g, d.clone());
        Ok(d)
    }
    // Create folders in group order so their names come out predictably.
    for g in &board.groups {
        if needed.contains(&g.id) {
            dir_for(w, g.id, top, &parent_of, &names, &mut dirs, 0)?;
        }
    }

    let resources: HashMap<i64, &pureref::Resource> = board.resources.iter().map(|r| (r.id, r)).collect();
    // One file per (resource, folder).
    let mut saved: HashMap<(i64, Option<i64>), String> = HashMap::new();
    let mut unnamed = 0;
    // Name files in reading order (top to bottom, left to right), not stacking order.
    let mut order: Vec<&pureref::Image> = board.images.iter().collect();
    order.sort_by(|a, b| (a.cy - a.w / 2.0).total_cmp(&(b.cy - b.w / 2.0)).then(a.cx.total_cmp(&b.cx)));
    for img in order {
        let key = (img.res, img.group);
        if saved.contains_key(&key) {
            continue;
        }
        let Some(res) = resources.get(&img.res) else { continue };
        let dir = match img.group {
            Some(g) => dirs.get(&g).cloned().unwrap_or_else(|| top.to_path_buf()),
            None => top.to_path_buf(),
        };
        let mut name = res.source.as_deref().map(base_name).unwrap_or_default();
        let bytes: Vec<u8> = match res.embedded.then(|| board.image_bytes(res.id)).flatten() {
            Some(d) => d,
            None => match res.source.as_deref().and_then(|s| linked_file(s, pur_dir)) {
                Some(p) => fs::read(&p).map_err(|e| format!("Couldn't copy {}: {e}", p.display()))?,
                None => {
                    let what = res.source.clone().unwrap_or_else(|| format!("image {}", img.res));
                    if !w.plan.missing.contains(&what) {
                        w.plan.missing.push(what);
                    }
                    continue;
                }
            },
        };
        if name.is_empty() || Path::new(&name).file_stem().is_none() {
            unnamed += 1;
            name = format!("image {unnamed}");
        }
        if sniff_ext(&bytes).is_none() && Path::new(&name).extension().is_none() {
            name.push_str(".png");
        }
        let path = w.write(&dir, &name, &bytes)?;
        saved.insert(key, path);
    }

    for img in &board.images {
        let Some(path) = saved.get(&(img.res, img.group)) else { continue };
        let source = resources.get(&img.res).and_then(|r| r.source.clone()).filter(|s| s.starts_with("http://") || s.starts_with("https://"));
        w.plan.items.push(Placed {
            path: path.clone(),
            cx: img.cx,
            cy: img.cy,
            w: img.w,
            rot: img.rot,
            fx: img.fx,
            crop: img.crop,
            gray: img.gray,
            opacity: img.opacity,
            locked: img.locked,
            z: img.z,
            source,
        });
    }
    let mut strokes: Vec<&pureref::Stroke> = board.strokes.iter().filter(|s| s.pts.len() >= 2 && s.alpha > 0.02).collect();
    strokes.sort_by(|a, b| a.z.total_cmp(&b.z));
    w.plan.marks = strokes
        .into_iter()
        .map(|s| PlacedMark { pts: s.pts.iter().map(|v| (v * 10.0).round() / 10.0).collect(), color: s.color.clone(), width: (s.width * 10.0).round().max(1.0) / 10.0, dashed: s.dashed })
        .collect();
    w.plan.notes = board.notes.iter().filter(|n| !used.contains(&n.id)).map(|n| PlacedNote { x: n.x, y: n.y, w: n.w, scale: n.scale, text: n.text.clone() }).collect();
    Ok(())
}

/// For each group, its topmost note: (note id, first line).
fn group_titles(board: &Board) -> HashMap<i64, (i64, String)> {
    let mut best: HashMap<i64, &pureref::Note> = HashMap::new();
    for n in &board.notes {
        let Some(g) = n.group else { continue };
        if best.get(&g).is_none_or(|b| (n.y, n.x) < (b.y, b.x)) {
            best.insert(g, n);
        }
    }
    best.into_iter()
        .filter_map(|(g, n)| {
            let line = n.text.lines().map(str::trim).find(|l| !l.is_empty())?;
            Some((g, (n.id, line.to_string())))
        })
        .collect()
}

/// The file a linked PureRef image points at, if it is on this computer.
/// Like PureRef, also look next to the `.pur` file, dropping leading folders.
fn linked_file(source: &str, pur_dir: Option<&Path>) -> Option<PathBuf> {
    if source.starts_with("http://") || source.starts_with("https://") {
        return None;
    }
    let p = PathBuf::from(source);
    if p.is_absolute() && p.is_file() {
        return Some(p);
    }
    let dir = pur_dir?;
    let parts: Vec<&str> = source.split(['/', '\\']).filter(|s| !s.is_empty() && !s.ends_with(':')).collect();
    (0..parts.len()).map(|i| parts[i..].iter().fold(dir.to_path_buf(), |acc, s| acc.join(s))).find(|c| c.is_file())
}

/// Remove what an import made, as far as it is unchanged: files of the same
/// size, then folders that are empty apart from system clutter.
pub fn undo(root: &Path, plan: &Plan) -> Vec<String> {
    let mut kept = Vec::new();
    for f in &plan.files {
        if let Err(e) = crate::collect::discard(root, &f.path, f.size) {
            if inside(root, &f.path).map(|p| p.exists()).unwrap_or(false) {
                kept.push(e);
            }
        }
    }
    for d in &plan.folders {
        if let Err(e) = remove_empty_dir(root, d) {
            kept.push(e);
        }
    }
    kept
}

/// Remove a folder only when nothing but system clutter is in it.
pub fn remove_empty_dir(root: &Path, rel: &str) -> Result<(), String> {
    if rel.is_empty() {
        return Err("The board folder itself is never removed".into());
    }
    let dir = inside(root, rel)?;
    let Ok(entries) = fs::read_dir(&dir) else { return Ok(()) };
    let clutter = [".DS_Store", "Thumbs.db", "desktop.ini"];
    let entries: Vec<_> = entries.flatten().collect();
    if entries.iter().any(|e| !clutter.contains(&e.file_name().to_string_lossy().as_ref())) {
        return Err(format!("{rel} has other files in it now, so it was left in place"));
    }
    for e in entries {
        let _ = fs::remove_file(e.path());
    }
    fs::remove_dir(&dir).map_err(|e| e.to_string())
}
