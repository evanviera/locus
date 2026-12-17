//! File operations the board performs on disk: moving an image into another
//! folder box, copying it, adding dropped files, renaming and new folders. Every operation returns
//! the new relative path so the canvas (and its undo stack) can follow it.

use std::fs;
use std::path::{Path, PathBuf};

/// "name.jpg" -> "name 2.jpg", "name 3.jpg", ... until the name is free.
pub fn free_name(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(file_name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|c| !c.exists())
        .expect("an unused name")
}

/// A path inside the board folder. Relative paths from the UI use `/`; an
/// absolute path, a drive letter or a `..` step would point outside, so they
/// are refused.
pub fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    use std::path::Component;
    if rel.is_empty() {
        return Ok(root.to_path_buf());
    }
    let p = Path::new(rel);
    let plain = p.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if !plain || rel.split(['/', '\\']).any(|seg| seg == "..") {
        return Err("Path leaves the board folder".into());
    }
    Ok(root.join(p))
}

/// Move (or copy) `from` (relative) into the folder `to_folder` (relative).
/// Moves across volumes fall back to copy + delete.
pub fn transfer(root: &Path, from: &str, to_folder: &str, copy: bool) -> Result<String, String> {
    let src = inside(root, from)?;
    let dir = inside(root, to_folder)?;
    if !src.is_file() {
        return Err(format!("{from} is no longer on disk"));
    }
    if !dir.is_dir() {
        return Err(format!("The folder {to_folder} is no longer on disk"));
    }
    let name = src.file_name().ok_or("No file name")?.to_string_lossy().into_owned();
    if !copy && src.parent() == Some(dir.as_path()) {
        return Ok(from.to_string());
    }
    let dest = free_name(&dir, &name);
    if copy {
        fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    } else if fs::rename(&src, &dest).is_err() {
        fs::copy(&src, &dest).map_err(|e| e.to_string())?;
        fs::remove_file(&src).map_err(|e| e.to_string())?;
    }
    Ok(crate::scan::rel_path(root, &dest))
}

/// Copy files dropped from outside the board into a folder box.
pub fn import(root: &Path, sources: &[String], to_folder: &str) -> Result<Vec<String>, String> {
    let dir = inside(root, to_folder)?;
    let mut out = Vec::new();
    for s in sources {
        let src = Path::new(s);
        // Any file is welcome (other files show as tiles); folders and
        // hidden files are skipped.
        if !src.is_file() {
            continue;
        }
        let name = src.file_name().ok_or("No file name")?.to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let dest = free_name(&dir, &name);
        fs::copy(src, &dest).map_err(|e| e.to_string())?;
        out.push(crate::scan::rel_path(root, &dest));
    }
    Ok(out)
}

pub fn create_folder(root: &Path, parent: &str, name: &str) -> Result<String, String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') {
        return Err("That folder name can't be used".into());
    }
    let dir = inside(root, parent)?.join(name);
    if dir.exists() {
        return Err(format!("{name} already exists"));
    }
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    Ok(crate::scan::rel_path(root, &dir))
}

/// Rename a file or folder in place. Returns the new relative path. The new
/// name must be a plain name (no separators) that isn't taken.
pub fn rename(root: &Path, rel: &str, new_name: &str) -> Result<String, String> {
    let name = new_name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') || name == ".." {
        return Err("That name can't be used".into());
    }
    if rel.is_empty() {
        return Err("The board folder itself can't be renamed here".into());
    }
    let src = inside(root, rel)?;
    if !src.exists() {
        return Err(format!("{rel} is no longer on disk"));
    }
    let dest = src.parent().ok_or("No parent folder")?.join(name);
    if dest == src {
        return Ok(rel.to_string());
    }
    // A change of letter case only is allowed on case-insensitive disks.
    let case_only = dest.to_string_lossy().to_lowercase() == src.to_string_lossy().to_lowercase();
    if dest.exists() && !case_only {
        return Err(format!("{name} already exists"));
    }
    fs::rename(&src, &dest).map_err(|e| e.to_string())?;
    Ok(crate::scan::rel_path(root, &dest))
}

/// Move a folder (and everything in it) into another folder of the board
/// ("" is the board folder itself). Returns its new board-relative path.
pub fn move_folder(root: &Path, rel: &str, to_parent: &str) -> Result<String, String> {
    if rel.is_empty() {
        return Err("The board folder itself can't be moved".into());
    }
    let src = inside(root, rel)?;
    if !src.is_dir() {
        return Err(format!("{rel} is no longer on disk"));
    }
    let parent = if to_parent.is_empty() { root.to_path_buf() } else { inside(root, to_parent)? };
    if !parent.is_dir() {
        return Err(format!("{to_parent} is no longer on disk"));
    }
    if parent.starts_with(&src) {
        return Err("A folder can't go inside itself".into());
    }
    let name = src.file_name().ok_or("No folder name")?;
    let dest = parent.join(name);
    if dest == src {
        return Ok(rel.to_string());
    }
    if dest.exists() {
        return Err(format!("{} already has a folder named {}", if to_parent.is_empty() { "The board folder" } else { to_parent }, name.to_string_lossy()));
    }
    fs::rename(&src, &dest).map_err(|e| e.to_string())?;
    Ok(crate::scan::rel_path(root, &dest))
}

/// Move files (board-relative paths) to the system Trash. Returns the ones
/// that went; files already gone are skipped. Never deletes outright.
/// Move a folder (never the board folder itself) and everything in it to
/// the system Trash.
pub fn trash_folder(root: &Path, rel: &str) -> Result<(), String> {
    if rel.trim_matches(['/', '\\']).is_empty() {
        return Err("The board folder itself can't go to the Trash".into());
    }
    let p = inside(root, rel)?;
    if !p.is_dir() {
        return Err(format!("{rel} isn't a folder on disk any more"));
    }
    trash_context().delete(&p).map_err(|e| e.to_string())
}

fn trash_context() -> trash::TrashContext {
    #[allow(unused_mut)]
    let mut ctx = trash::TrashContext::default();
    // The system call, not Finder by AppleScript: no permission prompt.
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx
}

pub fn trash_files(root: &Path, rels: &[String]) -> Result<Vec<String>, String> {
    let mut targets = Vec::new();
    let mut done = Vec::new();
    for rel in rels {
        let p = inside(root, rel)?;
        if p.is_file() {
            targets.push(p);
            done.push(rel.clone());
        }
    }
    if targets.is_empty() {
        return Ok(done);
    }
    trash_context().delete_all(&targets).map_err(|e| e.to_string())?;
    Ok(done)
}
