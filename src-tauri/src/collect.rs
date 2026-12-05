//! Collecting images into the board: bytes pasted or dropped in (from the
//! clipboard, a browser, or Finder/Explorer) and images fetched by URL. Each
//! is saved into a folder of the board under a safe, unused name, never
//! overwriting anything. Undoing an import removes only the file it made,
//! and only while that file is unchanged.

use crate::fsops::{free_name, inside};
use std::fs;
use std::path::Path;

/// Largest image saved from a URL (bytes).
const MAX_DOWNLOAD: usize = 200 * 1024 * 1024;

/// A file name that is safe on macOS, Windows and Linux: no separators or
/// reserved characters, no leading dot, not too long, and an extension that
/// matches what the bytes really are when they are a known image.
pub fn safe_name(name: &str, bytes: &[u8]) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { ' ' } else { c })
        .collect();
    let mut name = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    name = name.trim_start_matches('.').trim_end_matches(['.', ' ']).to_string();
    let p = Path::new(&name);
    let mut stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if let Some(real) = sniff_ext(bytes) {
        let same = ext == real || (real == "jpg" && ext == "jpeg") || (real == "tif" && ext == "tiff");
        if !same {
            // "photo.php" or "image" from a URL: keep the whole name as the stem.
            if !ext.is_empty() && !crate::scan::IMAGE_EXTS.contains(&ext.as_str()) {
                stem = name.clone();
            }
            ext = real.to_string();
        }
    }
    stem = stem.trim().to_string();
    if stem.chars().count() > 100 {
        stem = stem.chars().take(100).collect::<String>().trim_end().to_string();
    }
    if stem.is_empty() {
        stem = "image".into();
    }
    if ext.is_empty() {
        stem
    } else {
        format!("{stem}.{ext}")
    }
}

/// The extension for a known image format, from its first bytes.
pub fn sniff_ext(bytes: &[u8]) -> Option<&'static str> {
    use image::ImageFormat::*;
    if bytes.starts_with(b"8BPS") {
        return Some("psd");
    }
    match image::guess_format(bytes).ok()? {
        Png => Some("png"),
        Jpeg => Some("jpg"),
        Gif => Some("gif"),
        WebP => Some("webp"),
        Bmp => Some("bmp"),
        Tiff => Some("tif"),
        Avif => Some("avif"),
        _ => None,
    }
}

/// Save bytes as a new file in `to_folder`. Returns its board-relative path.
pub fn save_bytes(root: &Path, to_folder: &str, name: &str, bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("There was nothing to save".into());
    }
    let dir = inside(root, to_folder)?;
    if !dir.is_dir() {
        return Err(format!("The folder {to_folder} is no longer on disk"));
    }
    let dest = free_name(&dir, &safe_name(name, bytes));
    // create_new: never replace a file that appeared in the meantime.
    use std::io::Write;
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&dest).map_err(|e| e.to_string())?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(crate::scan::rel_path(root, &dest))
}

/// The last path segment of a URL, decoded, as a starting file name
/// ("" when the URL has no path).
pub fn name_from_url(url: &str) -> String {
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let path = rest.split(['?', '#']).next().unwrap_or("");
    let Some((_, path)) = path.split_once('/') else { return String::new() };
    crate::percent_decode(path.trim_end_matches('/').rsplit('/').next().unwrap_or(""))
}

/// Download an image. Only http(s), only images, at most `MAX_DOWNLOAD`.
pub async fn download(url: &str) -> Result<Vec<u8>, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web addresses (http or https) can be saved".into());
    }
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Locus reference board)")
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client.get(url).send().await.map_err(|e| format!("Couldn't reach the image: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("The site answered {}", res.status()));
    }
    if res.content_length().is_some_and(|n| n as usize > MAX_DOWNLOAD) {
        return Err("That image is too large to save".into());
    }
    let mime = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_DOWNLOAD {
        return Err("That image is too large to save".into());
    }
    if !mime.starts_with("image/") && sniff_ext(&bytes).is_none() {
        return Err("That address isn't an image".into());
    }
    Ok(bytes.to_vec())
}

/// Undo an import: remove the file it made, if it is still exactly that
/// file (same size, inside the board, not a folder).
pub fn discard(root: &Path, rel: &str, size: u64) -> Result<(), String> {
    let path = inside(root, rel)?;
    let meta = fs::metadata(&path).map_err(|_| format!("{rel} is no longer on disk"))?;
    if !meta.is_file() || meta.len() != size {
        return Err(format!("{rel} has changed since it was added, so it was left in place"));
    }
    fs::remove_file(&path).map_err(|e| e.to_string())
}
