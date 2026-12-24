//! Board links and Forme pairing.
//!
//! Every board folder gets a stable id in `.locus/id.json`, written once, when
//! someone sets the folder up, so the id travels with the shared folder. The
//! board's name is next to it and changes when someone renames it for the team
//! (`folders::rename`). A link names the id (and optionally a folder inside the board):
//!
//!   locus://board/<id>?folder=<path inside the board>
//!   https://forme.md/open/locus/board/<id>?folder=…   (opens the app)
//!
//! `name` and `in` in a link say what the board is called and where it lives,
//! for people who haven't opened it (src/lib/folders.ts).
//!
//! Locus keeps a card in the Forme pairing folder (`<data dir>/Forme/apps/
//! locus.json`, see docs/forme-pairing.md) listing the boards on this
//! computer. Links are resolved against it, and Atrium reads it to preview
//! board links.

use crate::layout_store::write_atomic;
use crate::scan::BOARD_DIR;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const PAIRING_FORMAT: u32 = 1;
const MAX_BOARDS: usize = 40;
const MAX_CARD: u64 = 1024 * 1024;

pub fn is_board_id(id: &str) -> bool {
    id.len() >= 8 && id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[derive(Serialize, Deserialize)]
struct IdFile {
    id: String,
    /// The board's name, if someone gave it one; else the folder's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
}

fn id_file(root: &Path) -> PathBuf {
    root.join(BOARD_DIR).join("id.json")
}

/// The board's id, if it has one.
pub fn read_board_id(root: &Path) -> Option<String> {
    let text = fs::read_to_string(id_file(root)).ok()?;
    let f: IdFile = serde_json::from_str(&text).ok()?;
    is_board_id(&f.id).then_some(f.id)
}

/// Make this folder a board with this name. If a teammate's board synced in
/// meanwhile, theirs stays as it is.
pub fn set_up(root: &Path, name: &str) -> Result<(), String> {
    let name = crate::folders::clean_name(name)?;
    make_id(root, Some(name)).map(|_| ())
}

/// The board's id. Boards from before ids get one the first time they're opened.
pub fn board_id(root: &Path) -> Result<String, String> {
    make_id(root, None)
}

fn make_id(root: &Path, name: Option<String>) -> Result<String, String> {
    if let Some(id) = read_board_id(root) {
        return Ok(id);
    }
    let seed = format!("{:?}{}{}", std::time::SystemTime::now(), std::process::id(), root.display());
    let id = format!("board_{:016x}", xxhash_rust::xxh3::xxh3_64(seed.as_bytes()));
    let text = serde_json::to_string_pretty(&IdFile { id: id.clone(), name }).map_err(|e| e.to_string())?;
    write_atomic(&id_file(root), format!("{text}\n").as_bytes()).map_err(|e| e.to_string())?;
    Ok(id)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct BoardEntry {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Deserialize)]
struct Card {
    app: String,
    format: u32,
    boards: Vec<BoardEntry>,
}

fn card_file(forme: &Path) -> PathBuf {
    forme.join("apps").join("locus.json")
}

/// The boards Locus has opened on this computer, most recent first.
pub fn known_boards(forme: &Path) -> Vec<BoardEntry> {
    let path = card_file(forme);
    if fs::metadata(&path).map(|m| m.len() > MAX_CARD).unwrap_or(true) {
        return Vec::new();
    }
    fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str::<Card>(&t).ok())
        .filter(|c| c.app == "locus")
        .map(|c| c.boards)
        .unwrap_or_default()
}

/// Put a board at the top of the card; boards whose folder is gone drop off.
pub fn remember_board(forme: &Path, entry: BoardEntry) -> Result<(), String> {
    let mut boards = vec![entry.clone()];
    for b in known_boards(forme) {
        if b.path != entry.path && b.id != entry.id && Path::new(&b.path).is_dir() && boards.len() < MAX_BOARDS {
            boards.push(b);
        }
    }
    write_card(forme, boards)
}

fn write_card(forme: &Path, boards: Vec<BoardEntry>) -> Result<(), String> {
    let card = Card { app: "locus".into(), format: PAIRING_FORMAT, boards };
    let text = serde_json::to_string_pretty(&card).map_err(|e| e.to_string())?;
    let file = card_file(forme);
    let dir = file.parent().unwrap();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(".locus.json.tmp");
    fs::write(&tmp, format!("{text}\n")).map_err(|e| e.to_string())?;
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// Rename a board for everyone who shares it, and on this computer's card,
/// so Atrium and Cerno show the new name too. The folder keeps its own name.
pub fn rename_board(forme: Option<&Path>, root: &Path, name: &str) -> Result<crate::folders::Project, String> {
    // Boards from before ids have no file to hold the name yet.
    board_id(root)?;
    let board = crate::folders::rename(&crate::folders::LOCUS, root, name)?;
    if let Some(forme) = forme {
        let mut boards = known_boards(forme);
        if let Some(b) = boards.iter_mut().find(|b| b.path == board.path) {
            b.name = board.name.clone();
            // The name is saved for the team by now; the card catches up on the next open.
            let _ = write_card(forme, boards);
        }
    }
    Ok(board)
}

/// The folder on this computer for a board id, checked against the board's own id file.
pub fn find_board(forme: &Path, id: &str) -> Option<String> {
    known_boards(forme)
        .into_iter()
        .find(|b| b.id == id && read_board_id(Path::new(&b.path)).as_deref() == Some(id))
        .map(|b| b.path)
}

#[derive(Debug, PartialEq)]
pub struct Link {
    pub id: String,
    /// A folder inside the board ("" = the board itself).
    pub folder: String,
    /// What the link says about the board (`name=…&in=…`), as written.
    pub hint: String,
}

/// `locus://board/<id>?folder=<path>`; the folder must stay inside the board.
pub fn parse_link(url: &str) -> Option<Link> {
    let rest = url.strip_prefix("locus://board/")?;
    let (id, query) = rest.split_once('?').unwrap_or((rest, ""));
    let id = id.trim_end_matches('/');
    if !is_board_id(id) {
        return None;
    }
    let folder = query
        .split('&')
        .find_map(|kv| kv.strip_prefix("folder="))
        .map(|v| crate::percent_decode(&v.replace('+', " ")))
        .unwrap_or_default();
    let folder = folder.trim_matches('/').to_string();
    if folder.split('/').any(|p| p == ".." || p == "." || p == BOARD_DIR) || folder.contains('\\') || folder.contains('\0') {
        return None;
    }
    let hint = query.split('&').filter(|kv| kv.starts_with("name=") || kv.starts_with("in=")).collect::<Vec<_>>().join("&");
    Some(Link { id: id.to_string(), folder, hint })
}
