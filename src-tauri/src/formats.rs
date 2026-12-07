//! Which files the board shows as pictures, how big they are, and how to
//! decode the ones the `image` crate can't: SVG (drawn with resvg), and on
//! macOS everything Quick Look can preview (HEIC, AVIF, PDF, camera raw,
//! video frames). Videos and GIFs are also marked so the canvas can play them.

use image::DynamicImage;
use std::path::Path;

/// Decoded everywhere, by Locus itself.
pub const ALWAYS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "psd", "exr", "hdr", "tga", "qoi", "ico", "svg",
];

/// Previewed by the system (Quick Look) on macOS. On Windows they are file
/// tiles that open in their own app.
#[cfg(target_os = "macos")]
pub const SYSTEM: &[&str] = &[
    "heic", "heif", "avif", "pdf", "ai", "psb", "jxl", "dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2",
];
#[cfg(not(target_os = "macos"))]
pub const SYSTEM: &[&str] = &[];

/// Films the canvas can play (what macOS and Windows webviews decode).
pub const VIDEO: &[&str] = &["mp4", "mov", "m4v", "webm"];

pub fn is_picture(ext: &str) -> bool {
    ALWAYS.contains(&ext) || SYSTEM.contains(&ext) || VIDEO.contains(&ext)
}

/// "video" for films, "anim" for GIFs (which may move), else nothing.
pub fn media(ext: &str) -> Option<&'static str> {
    if VIDEO.contains(&ext) {
        Some("video")
    } else if ext == "gif" {
        Some("anim")
    } else {
        None
    }
}

/// Pixel size without decoding, when it can be found cheaply. `(0, 0)` means
/// "not known yet": the board learns it when the preview arrives.
pub fn size(path: &Path, ext: &str) -> Option<(u32, u32)> {
    if ext == "svg" {
        return Some(svg_size(path).unwrap_or((0, 0)));
    }
    if VIDEO.contains(&ext) {
        return Some(mp4_size(path).unwrap_or((0, 0)));
    }
    if let Ok(s) = imagesize::size(path) {
        return Some((s.width as u32, s.height as u32));
    }
    if SYSTEM.contains(&ext) {
        return Some((0, 0));
    }
    None
}

fn svg_tree(path: &Path) -> Result<resvg::usvg::Tree, String> {
    use std::sync::OnceLock;
    // System fonts, loaded once and only when an SVG with text needs them.
    static FONTS: OnceLock<resvg::usvg::FontdbResolver> = OnceLock::new();
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    let opt = resvg::usvg::Options { resources_dir: path.parent().map(|p| p.to_path_buf()), ..Default::default() };
    let resolvers = resvg::usvg::Resolvers { font: FONTS.get_or_init(resvg::usvg::FontdbResolver::system), ..Default::default() };
    resvg::usvg::Tree::from_data(&data, &opt, &resolvers).map_err(|e| e.to_string())
}

fn svg_size(path: &Path) -> Option<(u32, u32)> {
    // Fonts aren't needed for the size; skip loading them.
    let data = std::fs::read(path).ok()?;
    let tree = resvg::usvg::Tree::from_data(&data, &resvg::usvg::Options::default(), &resvg::usvg::Resolvers::default()).ok()?;
    let s = tree.size();
    Some((s.width().ceil().max(1.0) as u32, s.height().ceil().max(1.0) as u32))
}

/// Draw an SVG so its longest edge is `edge` pixels (vectors stay sharp at any size).
pub fn render_svg(path: &Path, edge: u32) -> Result<DynamicImage, String> {
    let tree = svg_tree(path)?;
    let s = tree.size();
    let scale = edge as f32 / s.width().max(s.height()).max(1.0);
    let (w, h) = (((s.width() * scale).round() as u32).max(1), ((s.height() * scale).round() as u32).max(1));
    let mut pix = resvg::tiny_skia::Pixmap::new(w, h).ok_or("SVG is too large")?;
    resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(scale, scale), &mut pix.as_mut());
    // tiny-skia keeps premultiplied alpha; images want it straight.
    let mut rgba = pix.take();
    for p in rgba.chunks_exact_mut(4) {
        let a = p[3] as u32;
        if a > 0 && a < 255 {
            for c in &mut p[..3] {
                *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    image::RgbaImage::from_raw(w, h, rgba).map(DynamicImage::ImageRgba8).ok_or_else(|| "SVG render failed".into())
}

/// A preview from macOS Quick Look, longest edge about `edge` pixels.
#[cfg(target_os = "macos")]
pub fn quicklook(path: &Path, edge: u32) -> Result<DynamicImage, String> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!("locus-ql-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let out = std::process::Command::new("/usr/bin/qlmanage")
        .args(["-t", "-s", &edge.to_string(), "-o"])
        .arg(&dir)
        .arg(path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    let name = format!("{}.png", path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let result = match out {
        Ok(_) => image::open(dir.join(&name)).map_err(|_| "No preview for this file".to_string()),
        Err(e) => Err(e.to_string()),
    };
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(not(target_os = "macos"))]
pub fn quicklook(_path: &Path, _edge: u32) -> Result<DynamicImage, String> {
    Err("No preview for this file".into())
}

/// Width and height of the first video track of an MP4 / MOV, turned the way
/// it plays (phone videos are often stored sideways with a rotation).
pub fn mp4_size(path: &Path) -> Option<(u32, u32)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let mut at = 0u64;
    // Find the top-level `moov` box (often at the end), then read just it.
    while at + 8 <= len {
        f.seek(SeekFrom::Start(at)).ok()?;
        let mut head = [0u8; 16];
        f.read_exact(&mut head[..8]).ok()?;
        let mut size = u32::from_be_bytes(head[..4].try_into().ok()?) as u64;
        let mut header = 8;
        if size == 1 {
            f.read_exact(&mut head[8..16]).ok()?;
            size = u64::from_be_bytes(head[8..16].try_into().ok()?);
            header = 16;
        } else if size == 0 {
            size = len - at;
        }
        if size < header {
            return None;
        }
        if &head[4..8] == b"moov" {
            if size > 64 << 20 {
                return None;
            }
            let mut moov = vec![0u8; (size - header) as usize];
            f.read_exact(&mut moov).ok()?;
            return tkhd_size(&moov);
        }
        at += size;
    }
    None
}

fn boxes(data: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    let mut at = 0usize;
    std::iter::from_fn(move || {
        if at + 8 > data.len() {
            return None;
        }
        let size = u32::from_be_bytes(data[at..at + 4].try_into().ok()?) as usize;
        let kind = &data[at + 4..at + 8];
        if size < 8 || at + size > data.len() {
            return None;
        }
        let body = &data[at + 8..at + size];
        at += size;
        Some((kind, body))
    })
}

fn tkhd_size(moov: &[u8]) -> Option<(u32, u32)> {
    for (kind, trak) in boxes(moov) {
        if kind != b"trak" {
            continue;
        }
        for (k, tkhd) in boxes(trak) {
            if k != b"tkhd" || tkhd.is_empty() {
                continue;
            }
            let skip = if tkhd[0] == 1 { 32 } else { 20 };
            let m = 4 + skip + 8 + 8; // version/flags, times, reserved, layer..volume
            let fixed = |o: usize| tkhd.get(o..o + 4).map(|b| i32::from_be_bytes(b.try_into().unwrap()));
            let (a, b) = (fixed(m)?, fixed(m + 4)?);
            let (w, h) = (fixed(m + 36)? as u32 >> 16, fixed(m + 40)? as u32 >> 16);
            if w == 0 || h == 0 {
                continue; // an audio track
            }
            return Some(if a == 0 && b != 0 { (h, w) } else { (w, h) });
        }
    }
    None
}
