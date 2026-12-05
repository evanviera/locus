//! Shared layout storage that never conflicts on Google Drive or Dropbox.
//!
//! ```text
//! <root>/.locus/board.json            snapshot everyone reads (rarely rewritten)
//! <root>/.locus/people/<device>.json  one file per computer; only it writes there
//! ```
//!
//! Every record (an image's or a folder box's layout) carries a logical clock
//! `t` and the device `by` that wrote it. Loading merges the snapshot with every
//! person's file and keeps, per key, the record with the highest `(t, by)`.
//! Because each computer writes only its own file, sync services never see two
//! writers on one file, and every computer converges on the same board.
//!
//! The record body is opaque here (the frontend owns its shape); this module
//! only reads `t`, `by` and the identity fields used to follow moved files.
//!
//! Three maps: `items` (a file's own place on the canvas, keyed by its path),
//! `groups` (folder groups, keyed by folder path) and `instances` (extra canvas
//! instances of a file, keyed by their own id, each naming its file in `src`).
//! A fourth, `objects`, holds board objects that aren't files (notes, virtual
//! groups, saved views), keyed by id, each with a `kind`.

use crate::scan::{ImageEntry, BOARD_DIR};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Rec {
    pub t: u64,
    pub by: String,
    #[serde(flatten)]
    pub data: Map<String, Value>,
}

impl Rec {
    fn newer_than(&self, other: &Rec) -> bool {
        (self.t, &self.by) > (other.t, &other.by)
    }
    fn str_field(&self, k: &str) -> Option<&str> {
        self.data.get(k).and_then(|v| v.as_str())
    }
    fn u64_field(&self, k: &str) -> Option<u64> {
        self.data.get(k).and_then(|v| v.as_u64())
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LayoutDoc {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub device: String,
    #[serde(default)]
    pub clock: u64,
    #[serde(default)]
    pub items: BTreeMap<String, Rec>,
    #[serde(default)]
    pub groups: BTreeMap<String, Rec>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub instances: BTreeMap<String, Rec>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub objects: BTreeMap<String, Rec>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedLayout {
    pub clock: u64,
    /// Item records keyed by the image's current path.
    pub items: BTreeMap<String, Rec>,
    pub groups: BTreeMap<String, Rec>,
    /// Extra canvas instances whose file is on disk, keyed by instance id.
    pub instances: BTreeMap<String, Rec>,
    /// Notes, virtual groups and saved views (tombstones left out).
    pub objects: BTreeMap<String, Rec>,
    /// Records whose image is not on disk (kept so a returning drive restores them).
    pub missing: BTreeMap<String, Rec>,
    /// Images recognized at a new path since the layout was written.
    pub moved: Vec<Moved>,
    /// Number of people whose edits were merged (including this computer).
    pub people: usize,
}

pub fn board_dir(root: &Path) -> PathBuf {
    root.join(BOARD_DIR)
}

fn people_dir(root: &Path) -> PathBuf {
    board_dir(root).join("people")
}

pub fn own_file(root: &Path, device: &str) -> PathBuf {
    people_dir(root).join(format!("{device}.json"))
}

fn read_doc(path: &Path) -> Option<LayoutDoc> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)
}

fn merge_into(target: &mut BTreeMap<String, Rec>, source: BTreeMap<String, Rec>) {
    for (k, rec) in source {
        match target.get(&k) {
            Some(cur) if !rec.newer_than(cur) => {}
            _ => {
                target.insert(k, rec);
            }
        }
    }
}

/// Every layout document under the board folder: the snapshot, each person's
/// file, and any "conflicted copy" a sync service left behind.
pub fn read_all(root: &Path) -> Vec<LayoutDoc> {
    let mut docs = Vec::new();
    if let Some(doc) = read_doc(&board_dir(root).join("board.json")) {
        docs.push(doc);
    }
    if let Ok(entries) = fs::read_dir(people_dir(root)) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().map(|e| e == "json").unwrap_or(false) {
                if let Some(doc) = read_doc(&p) {
                    docs.push(doc);
                }
            }
        }
    }
    docs
}

pub struct Merged {
    pub clock: u64,
    pub items: BTreeMap<String, Rec>,
    pub groups: BTreeMap<String, Rec>,
    pub instances: BTreeMap<String, Rec>,
    pub objects: BTreeMap<String, Rec>,
    pub people: usize,
}

pub fn merge(docs: Vec<LayoutDoc>) -> Merged {
    let mut items = BTreeMap::new();
    let mut groups = BTreeMap::new();
    let mut instances = BTreeMap::new();
    let mut objects = BTreeMap::new();
    let mut clock = 0;
    let mut devices = HashSet::new();
    for doc in docs {
        clock = clock.max(doc.clock);
        if !doc.device.is_empty() {
            devices.insert(doc.device.clone());
        }
        for r in doc.items.values().chain(doc.groups.values()).chain(doc.instances.values()).chain(doc.objects.values()) {
            clock = clock.max(r.t);
        }
        merge_into(&mut items, doc.items);
        merge_into(&mut groups, doc.groups);
        merge_into(&mut instances, doc.instances);
        merge_into(&mut objects, doc.objects);
    }
    Merged { clock, items, groups, instances, objects, people: devices.len() }
}

fn folder_of(path: &str) -> &str {
    path.rfind('/').map(|i| &path[..i]).unwrap_or("")
}

/// Follow images that moved on disk. A record whose path is gone is matched to
/// an unclaimed image by platform file id, then by file name + size (which also
/// works for online-only files that can't be read). A match in another folder
/// is flagged `moved` so the canvas places it in its new box; its size,
/// rotation and flip carry over.
pub fn reconcile(
    items: BTreeMap<String, Rec>,
    images: &[ImageEntry],
) -> (BTreeMap<String, Rec>, BTreeMap<String, Rec>, Vec<Moved>) {
    let on_disk: HashSet<&str> = images.iter().map(|i| i.path.as_str()).collect();
    let mut kept = BTreeMap::new();
    let mut orphans = Vec::new();
    for (path, rec) in items {
        if rec.data.get("gone").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        if on_disk.contains(path.as_str()) {
            kept.insert(path, rec);
        } else {
            orphans.push((path, rec));
        }
    }

    let unclaimed: Vec<&ImageEntry> = images.iter().filter(|i| !kept.contains_key(&i.path)).collect();
    let mut by_id: HashMap<&str, &ImageEntry> = HashMap::new();
    let mut by_name_size: HashMap<(&str, u64), Vec<&ImageEntry>> = HashMap::new();
    for img in &unclaimed {
        if let Some(id) = img.file_id.as_deref() {
            by_id.insert(id, img);
        }
        by_name_size.entry((img.name.as_str(), img.size)).or_default().push(img);
    }

    let mut claimed: HashSet<String> = HashSet::new();
    let mut missing = BTreeMap::new();
    let mut moved = Vec::new();
    for (old, mut rec) in orphans {
        let by_file_id = rec
            .str_field("fileId")
            .and_then(|id| by_id.get(id).copied())
            .filter(|img| !claimed.contains(&img.path));
        let found = by_file_id.or_else(|| {
            let name = rec.str_field("name")?;
            let size = rec.u64_field("size")?;
            by_name_size
                .get(&(name, size))?
                .iter()
                .copied()
                .find(|img| !claimed.contains(&img.path))
        });
        match found {
            Some(img) => {
                if folder_of(&old) != img.folder {
                    rec.data.insert("moved".into(), Value::Bool(true));
                }
                rec.data.insert("fileId".into(), img.file_id.clone().map(Value::String).unwrap_or(Value::Null));
                claimed.insert(img.path.clone());
                moved.push(Moved { from: old, to: img.path.clone() });
                kept.insert(img.path.clone(), rec);
            }
            None => {
                missing.insert(old, rec);
            }
        }
    }
    (kept, missing, moved)
}

/// Follow the files behind extra instances. An instance whose file is gone
/// is matched like an item record (by the move list, then file id, then name
/// and size), except that several instances may share one file. Instances
/// whose file can't be found are left out (they stay in the layout files, so
/// they come back with the file). One found in another folder is flagged
/// `moved` so the canvas places it in its new group.
pub fn reconcile_instances(instances: BTreeMap<String, Rec>, images: &[ImageEntry], moved: &[Moved]) -> BTreeMap<String, Rec> {
    let by_path: HashMap<&str, &ImageEntry> = images.iter().map(|i| (i.path.as_str(), i)).collect();
    let mut by_id: HashMap<&str, &ImageEntry> = HashMap::new();
    let mut by_name_size: HashMap<(&str, u64), &ImageEntry> = HashMap::new();
    for img in images {
        if let Some(id) = img.file_id.as_deref() {
            by_id.insert(id, img);
        }
        by_name_size.entry((img.name.as_str(), img.size)).or_insert(img);
    }
    let moves: HashMap<&str, &str> = moved.iter().map(|m| (m.from.as_str(), m.to.as_str())).collect();
    let mut kept = BTreeMap::new();
    for (id, mut rec) in instances {
        if rec.data.get("gone").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let Some(src) = rec.str_field("src").map(str::to_string) else { continue };
        if by_path.contains_key(src.as_str()) {
            kept.insert(id, rec);
            continue;
        }
        let found = moves
            .get(src.as_str())
            .and_then(|to| by_path.get(to).copied())
            .or_else(|| rec.str_field("fileId").and_then(|f| by_id.get(f).copied()))
            .or_else(|| by_name_size.get(&(rec.str_field("name")?, rec.u64_field("size")?)).copied());
        if let Some(img) = found {
            if folder_of(&src) != img.folder {
                rec.data.insert("moved".into(), Value::Bool(true));
            }
            rec.data.insert("src".into(), Value::String(img.path.clone()));
            kept.insert(id, rec);
        }
    }
    kept
}

pub fn load(root: &Path, images: &[ImageEntry]) -> MergedLayout {
    let m = merge(read_all(root));
    let (items, missing, moved) = reconcile(m.items, images);
    let instances = reconcile_instances(m.instances, images, &moved);
    let objects = m.objects.into_iter().filter(|(_, r)| !r.data.get("gone").and_then(|v| v.as_bool()).unwrap_or(false)).collect();
    MergedLayout { clock: m.clock, items, groups: m.groups, instances, objects, missing, moved, people: m.people }
}

/// Write this computer's own edits. `doc` holds every record this device has
/// written since its last compaction. Two windows on one board share this
/// file, so what is already on disk is merged in (newest record wins) rather
/// than overwritten. Returns the merged document.
pub fn save_own(root: &Path, doc: &LayoutDoc) -> std::io::Result<LayoutDoc> {
    let path = own_file(root, &doc.device);
    let mut out = doc.clone();
    if let Some(disk) = read_doc(&path) {
        // Records the snapshot already holds were trimmed on purpose; don't
        // bring them back.
        let snap = read_doc(&board_dir(root).join("board.json")).unwrap_or_default();
        let fresh = |m: BTreeMap<String, Rec>, s: &BTreeMap<String, Rec>| -> BTreeMap<String, Rec> {
            m.into_iter().filter(|(k, r)| s.get(k) != Some(r)).collect()
        };
        out.clock = out.clock.max(disk.clock);
        merge_into(&mut out.items, fresh(disk.items, &snap.items));
        merge_into(&mut out.groups, fresh(disk.groups, &snap.groups));
        merge_into(&mut out.instances, fresh(disk.instances, &snap.instances));
        merge_into(&mut out.objects, fresh(disk.objects, &snap.objects));
    }
    let bytes = serde_json::to_vec(&out).map_err(std::io::Error::other)?;
    write_atomic(&path, &bytes)?;
    Ok(out)
}

/// Fold everyone's edits into the snapshot. Own files are not emptied here:
/// another computer may still be syncing an older snapshot. Instead,
/// [`trim_own`] later drops only records the snapshot on disk already holds.
pub fn compact(root: &Path) -> std::io::Result<()> {
    let m = merge(read_all(root));
    let snapshot = LayoutDoc { version: 1, device: String::new(), clock: m.clock, items: m.items, groups: m.groups, instances: m.instances, objects: m.objects };
    let bytes = serde_json::to_vec(&snapshot).map_err(std::io::Error::other)?;
    write_atomic(&board_dir(root).join("board.json"), &bytes)
}

/// Remove from this device's own document every record the snapshot already
/// contains unchanged. Returns the trimmed document.
pub fn trim_own(root: &Path, mut own: LayoutDoc) -> LayoutDoc {
    let Some(snap) = read_doc(&board_dir(root).join("board.json")) else {
        return own;
    };
    own.items.retain(|k, r| snap.items.get(k) != Some(r));
    own.groups.retain(|k, r| snap.groups.get(k) != Some(r));
    own.instances.retain(|k, r| snap.instances.get(k) != Some(r));
    own.objects.retain(|k, r| snap.objects.get(k) != Some(r));
    own
}

/// This device's own document as last written (empty if none yet).
pub fn read_own(root: &Path, device: &str) -> LayoutDoc {
    read_doc(&own_file(root, device)).unwrap_or(LayoutDoc {
        version: 1,
        device: device.into(),
        ..Default::default()
    })
}
