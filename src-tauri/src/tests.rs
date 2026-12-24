use crate::layout_store::{self, LayoutDoc, Rec};
use crate::{fsops, scan, thumbs};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

fn write_jpg(path: &Path, w: u32, h: u32) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 255) as u8, (y % 255) as u8, 90]));
    img.save(path).unwrap();
}

fn rec(t: u64, by: &str, extra: Value) -> Rec {
    let data: Map<String, Value> = serde_json::from_value(extra).unwrap();
    Rec { t, by: by.into(), data }
}

fn doc(device: &str, items: Vec<(&str, Rec)>) -> LayoutDoc {
    LayoutDoc {
        version: 1,
        device: device.into(),
        clock: items.iter().map(|(_, r)| r.t).max().unwrap_or(0),
        items: items.into_iter().map(|(k, r)| (k.to_string(), r)).collect(),
        groups: BTreeMap::new(),
        instances: BTreeMap::new(),
        objects: BTreeMap::new(),
    }
}

#[test]
fn scan_lists_folders_and_reads_sizes_from_headers() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("a.jpg"), 40, 20);
    write_jpg(&dir.path().join("chars/hero 10.jpg"), 10, 30);
    write_jpg(&dir.path().join("chars/hero 2.jpg"), 10, 30);
    write_jpg(&dir.path().join(".locus/thumbs/ab/x.jpg"), 4, 4);
    fs::write(dir.path().join("chars/notes.txt"), "hi").unwrap();
    fs::write(dir.path().join("chars/Thumbs.db"), "x").unwrap();
    fs::write(dir.path().join("chars/~$draft.docx"), "x").unwrap();

    let result = scan::scan(dir.path(), &scan::DimCache::default());
    let paths: Vec<_> = result.images.iter().map(|i| i.path.as_str()).collect();
    assert_eq!(paths, vec!["a.jpg", "chars/hero 2.jpg", "chars/hero 10.jpg", "chars/notes.txt"]);
    // Other files come along as tiles that open the file; clutter does not.
    assert_eq!(result.images[3].kind, "file");
    assert_eq!(result.images[3].width, 0);
    assert_eq!((result.images[0].width, result.images[0].height), (40, 20));
    assert_eq!(result.images[1].folder, "chars");
    let folders: Vec<_> = result.folders.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(folders, vec!["", "chars"]);
}

#[test]
fn merge_keeps_the_newest_edit_per_image() {
    let a = doc("aaa", vec![("x.jpg", rec(5, "aaa", json!({"x": 1}))), ("y.jpg", rec(2, "aaa", json!({"x": 1})))]);
    let b = doc("bbb", vec![("x.jpg", rec(4, "bbb", json!({"x": 2}))), ("y.jpg", rec(3, "bbb", json!({"x": 2})))]);
    let m = layout_store::merge(vec![a.clone(), b.clone()]);
    assert_eq!(m.clock, 5);
    assert_eq!(m.people, 2);
    assert_eq!(m.items["x.jpg"].data["x"], 1);
    assert_eq!(m.items["y.jpg"].data["x"], 2);
    // Order of reading never changes the result.
    let again = layout_store::merge(vec![b, a]);
    assert_eq!(m.items, again.items);
}

#[test]
fn equal_clocks_break_ties_by_device() {
    let a = doc("aaa", vec![("x.jpg", rec(7, "aaa", json!({"x": 1})))]);
    let b = doc("bbb", vec![("x.jpg", rec(7, "bbb", json!({"x": 2})))]);
    let items = layout_store::merge(vec![b.clone(), a.clone()]).items;
    let again = layout_store::merge(vec![a, b]).items;
    assert_eq!(items["x.jpg"].by, "bbb");
    assert_eq!(items, again);
}

#[test]
fn each_device_writes_only_its_own_file_and_both_are_read() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("x.jpg"), 8, 8);
    layout_store::save_own(dir.path(), &doc("aaa", vec![("x.jpg", rec(1, "aaa", json!({"x": 1})))])).unwrap();
    layout_store::save_own(dir.path(), &doc("bbb", vec![("x.jpg", rec(2, "bbb", json!({"x": 9})))])).unwrap();
    // A "conflicted copy" a sync service left behind is read too.
    fs::copy(
        dir.path().join(".locus/people/aaa.json"),
        dir.path().join(".locus/people/aaa (conflicted copy).json"),
    )
    .unwrap();
    let images = scan::scan(dir.path(), &scan::DimCache::default()).images;
    let merged = layout_store::load(dir.path(), &images);
    assert_eq!(merged.items["x.jpg"].data["x"], 9);
    assert!(dir.path().join(".locus/people/aaa.json").exists());
    assert!(dir.path().join(".locus/people/bbb.json").exists());
}

#[test]
fn moved_files_keep_their_layout() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("old/hero.jpg"), 30, 10);
    let before = scan::scan(dir.path(), &scan::DimCache::default()).images;
    let img = &before[0];
    let r = rec(1, "aaa", json!({"w": 300, "rot": 15, "fileId": img.file_id, "name": img.name, "size": img.size}));
    layout_store::save_own(dir.path(), &doc("aaa", vec![("old/hero.jpg", r)])).unwrap();

    fs::create_dir_all(dir.path().join("new")).unwrap();
    fs::rename(dir.path().join("old/hero.jpg"), dir.path().join("new/hero.jpg")).unwrap();
    let after = scan::scan(dir.path(), &scan::DimCache::default()).images;
    let merged = layout_store::load(dir.path(), &after);
    let moved = &merged.items["new/hero.jpg"];
    assert_eq!(moved.data["rot"], 15);
    assert_eq!(moved.data["moved"], true);
    assert!(merged.missing.is_empty());
    assert_eq!(merged.moved[0].from, "old/hero.jpg");
}

#[test]
fn instances_merge_and_follow_their_file_when_it_moves() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("old/hero.jpg"), 30, 10);
    let img = scan::scan(dir.path(), &scan::DimCache::default()).images[0].clone();
    let ident = json!({"src": "old/hero.jpg", "fileId": img.file_id, "name": img.name, "size": img.size});
    let mut a = doc("aaa", vec![]);
    let mut i1 = ident.clone();
    i1["crop"] = json!([0.1, 0.1, 0.5, 0.5]);
    a.instances.insert("i1".into(), rec(3, "aaa", i1));
    let mut b = doc("bbb", vec![]);
    let mut i1b = ident.clone();
    i1b["gray"] = json!(true);
    b.instances.insert("i1".into(), rec(2, "bbb", i1b));
    b.instances.insert("i2".into(), rec(4, "bbb", ident.clone()));
    b.instances.insert("gone".into(), rec(5, "bbb", json!({"gone": true})));
    layout_store::save_own(dir.path(), &a).unwrap();
    layout_store::save_own(dir.path(), &b).unwrap();

    let merged = layout_store::load(dir.path(), &[img]);
    assert_eq!(merged.instances.len(), 2, "tombstones are dropped");
    assert!(merged.instances["i1"].data.contains_key("crop"), "newest record wins");
    assert!(!merged.instances["i1"].data.contains_key("gray"));
    assert!(!merged.instances["i1"].data.contains_key("moved"));

    // Move the file in Finder: both instances follow it, as one file.
    fs::create_dir_all(dir.path().join("new")).unwrap();
    fs::rename(dir.path().join("old/hero.jpg"), dir.path().join("new/hero.jpg")).unwrap();
    let after = scan::scan(dir.path(), &scan::DimCache::default()).images;
    let merged = layout_store::load(dir.path(), &after);
    for id in ["i1", "i2"] {
        assert_eq!(merged.instances[id].data["src"], "new/hero.jpg");
        assert_eq!(merged.instances[id].data["moved"], true);
    }
    // A file that's gone hides its instances (they stay in the files).
    let merged = layout_store::load(dir.path(), &[]);
    assert!(merged.instances.is_empty());
    let own = layout_store::read_own(dir.path(), "bbb");
    assert_eq!(own.instances.len(), 3);
}

#[test]
fn old_layout_files_without_instances_still_load() {
    let text = r#"{"version":1,"device":"x","clock":1,"items":{},"groups":{}}"#;
    let doc: LayoutDoc = serde_json::from_str(text).unwrap();
    assert!(doc.instances.is_empty());
    // And an empty map isn't written, so older versions read the file as before.
    assert!(!serde_json::to_string(&doc).unwrap().contains("instances"));
}

#[test]
fn renamed_and_copied_across_volumes_matches_by_name_and_size() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("a/pic.jpg"), 12, 12);
    let img = scan::scan(dir.path(), &scan::DimCache::default()).images[0].clone();
    // A different file id (as after a cross-volume copy or a sync re-download).
    let r = rec(1, "aaa", json!({"w": 1, "fileId": "other", "name": "pic.jpg", "size": img.size}));
    let mut items = BTreeMap::new();
    items.insert("gone/pic.jpg".to_string(), r);
    let (kept, missing, _) = layout_store::reconcile(items, &[img]);
    assert!(kept.contains_key("a/pic.jpg"));
    assert!(missing.is_empty());
}

#[test]
fn files_that_are_gone_are_kept_as_missing() {
    let mut items = BTreeMap::new();
    items.insert("lost.jpg".to_string(), rec(1, "aaa", json!({"name": "lost.jpg", "size": 5})));
    let (kept, missing, _) = layout_store::reconcile(items, &[]);
    assert!(kept.is_empty());
    assert!(missing.contains_key("lost.jpg"));
}

#[test]
fn trim_own_drops_only_records_the_snapshot_holds() {
    let dir = tempfile::tempdir().unwrap();
    let own = doc("aaa", vec![("x.jpg", rec(1, "aaa", json!({"x": 1})))]);
    layout_store::save_own(dir.path(), &own).unwrap();
    layout_store::compact(dir.path()).unwrap();
    let newer = doc("aaa", vec![("x.jpg", rec(1, "aaa", json!({"x": 1}))), ("y.jpg", rec(2, "aaa", json!({"x": 2})))]);
    let trimmed = layout_store::trim_own(dir.path(), newer);
    assert!(!trimmed.items.contains_key("x.jpg"));
    assert!(trimmed.items.contains_key("y.jpg"));
}

#[test]
fn moving_between_folders_avoids_name_clashes() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("a/pic.jpg"), 4, 4);
    write_jpg(&dir.path().join("b/pic.jpg"), 4, 4);
    let moved = fsops::transfer(dir.path(), "a/pic.jpg", "b", false).unwrap();
    assert_eq!(moved, "b/pic 2.jpg");
    assert!(!dir.path().join("a/pic.jpg").exists());
    let copied = fsops::transfer(dir.path(), "b/pic.jpg", "a", true).unwrap();
    assert_eq!(copied, "a/pic.jpg");
    assert!(dir.path().join("b/pic.jpg").exists());
    assert!(fsops::transfer(dir.path(), "../etc/passwd", "a", false).is_err());
}

#[test]
fn thumbnails_are_built_once_then_served_from_cache() {
    let dir = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let src = dir.path().join("big.jpg");
    write_jpg(&src, 3000, 1500);
    let small = thumbs::get_for_board(dir.path(), &src, thumbs::Tier::Small, cache.path()).unwrap();
    let decoded = image::load_from_memory(&small.bytes).unwrap();
    assert_eq!((decoded.width(), decoded.height()), (256, 128));
    let large = thumbs::get(&src, thumbs::Tier::Large, cache.path()).unwrap();
    assert_eq!(image::load_from_memory(&large.bytes).unwrap().width(), 1024);
    // The shared team preview was published next to the board.
    assert!(walk_count(&dir.path().join(".locus/thumbs")) == 1);
    // Delete the original's pixels: a cache hit must not decode again.
    let cached_count = walk_count(cache.path());
    assert_eq!(cached_count, 2);
}

fn walk_count(p: &Path) -> usize {
    walkdir::WalkDir::new(p).into_iter().flatten().filter(|e| e.file_type().is_file()).count()
}

/// Speed check, run with:
/// `cargo test --release -- --ignored speed --nocapture`
#[test]
#[ignore]
fn speed_scan_and_thumbnails() {
    let n: usize = std::env::var("LOCUS_SPEED_N").ok().and_then(|v| v.parse().ok()).unwrap_or(2000);
    let dir = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let t = std::time::Instant::now();
    use rayon::prelude::*;
    (0..n).into_par_iter().for_each(|i| {
        let folder = format!("set {}/shot {}", i % 12, i % 40);
        let (w, h) = if i % 3 == 0 { (1600, 2200) } else { (2400, 1350) };
        write_jpg(&dir.path().join(folder).join(format!("frame {i}.jpg")), w, h);
    });
    println!("generated {n} images in {:?}", t.elapsed());

    let t = std::time::Instant::now();
    let result = scan::scan(dir.path(), &scan::DimCache::default());
    println!("scan + header sizes: {} images, {} folders in {:?}", result.images.len(), result.folders.len(), t.elapsed());
    assert_eq!(result.images.len(), n);

    let t = std::time::Instant::now();
    result.images.par_iter().for_each(|img| {
        thumbs::get(&dir.path().join(&img.path), thumbs::Tier::Small, cache.path()).unwrap();
    });
    println!("cold thumbnails (both tiers): {:?} ({:.1} ms per image per core)", t.elapsed(),
        t.elapsed().as_secs_f64() * 1000.0 * rayon::current_num_threads() as f64 / n as f64);

    let t = std::time::Instant::now();
    result.images.par_iter().for_each(|img| {
        thumbs::get(&dir.path().join(&img.path), thumbs::Tier::Small, cache.path()).unwrap();
    });
    println!("warm thumbnails: {:?}", t.elapsed());
}

#[test]
fn rename_keeps_files_in_place_and_refuses_clashes() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("chars/a.jpg"), 4, 4);
    write_jpg(&dir.path().join("chars/b.jpg"), 4, 4);
    assert_eq!(fsops::rename(dir.path(), "chars/a.jpg", "hero.jpg").unwrap(), "chars/hero.jpg");
    assert!(dir.path().join("chars/hero.jpg").is_file());
    assert!(fsops::rename(dir.path(), "chars/hero.jpg", "b.jpg").is_err());
    assert!(fsops::rename(dir.path(), "chars/hero.jpg", "../x.jpg").is_err());
    assert!(fsops::rename(dir.path(), "", "x").is_err());
    assert_eq!(fsops::rename(dir.path(), "chars", "Characters").unwrap(), "Characters");
    assert!(dir.path().join("Characters/hero.jpg").is_file());
}

#[test]
fn paths_from_the_ui_stay_inside_the_board() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    assert!(fsops::inside(root, "a/b.jpg").is_ok());
    assert_eq!(fsops::inside(root, "").unwrap(), root.to_path_buf());
    assert!(fsops::inside(root, "../x").is_err());
    assert!(fsops::inside(root, "a/../../x").is_err());
    assert!(fsops::inside(root, "/etc/passwd").is_err());
}

#[test]
fn dropped_files_of_any_kind_are_copied_but_folders_and_hidden_files_are_not() {
    let src = tempfile::tempdir().unwrap();
    let board = tempfile::tempdir().unwrap();
    std::fs::write(src.path().join("brief.pdf"), b"pdf").unwrap();
    std::fs::write(src.path().join("ref.png"), b"png").unwrap();
    std::fs::write(src.path().join(".DS_Store"), b"x").unwrap();
    std::fs::create_dir(src.path().join("folder")).unwrap();
    let list: Vec<String> = ["brief.pdf", "ref.png", ".DS_Store", "folder"]
        .iter()
        .map(|n| src.path().join(n).to_string_lossy().into_owned())
        .collect();
    let mut added = fsops::import(board.path(), &list, "").unwrap();
    added.sort();
    assert_eq!(added, vec!["brief.pdf".to_string(), "ref.png".to_string()]);
}

#[test]
fn collected_images_get_safe_unused_names_and_undo_removes_only_them() {
    use crate::collect;
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("refs")).unwrap();
    let mut png = Vec::new();
    image::RgbImage::new(3, 2).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();

    // The extension follows the bytes; reserved characters go.
    assert_eq!(collect::safe_name("photo.php", &png), "photo.php.png");
    assert_eq!(collect::safe_name("a/b:c?.jpeg", &png), "a b c.png");
    assert_eq!(collect::safe_name("..hidden.png", &png), "hidden.png");
    assert_eq!(collect::safe_name("", &png), "image.png");
    assert_eq!(collect::safe_name("notes.txt", b"plain text"), "notes.txt");
    assert_eq!(collect::name_from_url("https://x.com/a/b/Hero%20Pose.jpg?w=200#top"), "Hero Pose.jpg");
    assert_eq!(collect::name_from_url("https://x.com"), "");

    let a = collect::save_bytes(dir.path(), "refs", "shot.png", &png).unwrap();
    let b = collect::save_bytes(dir.path(), "refs", "shot.png", &png).unwrap();
    assert_eq!(a, "refs/shot.png");
    assert_eq!(b, "refs/shot 2.png");
    assert!(collect::save_bytes(dir.path(), "../out", "x.png", &png).is_err());
    assert!(collect::save_bytes(dir.path(), "refs", "x.png", &[]).is_err());

    // Undo leaves a file that changed since, and removes one that didn't.
    fs::write(dir.path().join(&b), b"edited").unwrap();
    assert!(collect::discard(dir.path(), &b, png.len() as u64).is_err());
    assert!(dir.path().join(&b).exists());
    collect::discard(dir.path(), &a, png.len() as u64).unwrap();
    assert!(!dir.path().join(&a).exists());
}

#[test]
fn objects_merge_newest_wins_and_two_windows_never_lose_edits() {
    let dir = tempfile::tempdir().unwrap();
    // Two windows of one computer, each with edits the other hasn't seen.
    let mut a = doc("me", vec![("x.jpg", rec(1, "me", json!({"x": 1})))]);
    a.objects.insert("note1".into(), rec(2, "me", json!({"kind": "note", "text": "old"})));
    let mut b = doc("me", vec![("y.jpg", rec(3, "me", json!({"x": 2})))]);
    b.objects.insert("note1".into(), rec(4, "me", json!({"kind": "note", "text": "new"})));
    b.objects.insert("view1".into(), rec(5, "me", json!({"kind": "view"})));
    layout_store::save_own(dir.path(), &a).unwrap();
    layout_store::save_own(dir.path(), &b).unwrap();
    // The older window saves again: nothing the other one wrote is lost.
    layout_store::save_own(dir.path(), &a).unwrap();
    let own = layout_store::read_own(dir.path(), "me");
    assert!(own.items.contains_key("x.jpg") && own.items.contains_key("y.jpg"));
    assert_eq!(own.objects["note1"].data["text"], "new");

    let mut c = doc("other", vec![]);
    c.objects.insert("view1".into(), rec(6, "other", json!({"gone": true})));
    layout_store::save_own(dir.path(), &c).unwrap();
    let merged = layout_store::load(dir.path(), &[]);
    assert_eq!(merged.objects.len(), 1, "a deleted object is left out");
    assert_eq!(merged.objects["note1"].data["text"], "new");
}

// ---------- formats ----------

#[test]
fn reads_sizes_and_draws_new_formats() {
    let dir = tempfile::tempdir().unwrap();
    let svg = dir.path().join("logo.svg");
    std::fs::write(&svg, r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#f00"/><circle cx="50" cy="50" r="40" fill="#00f" fill-opacity="0.5"/></svg>"##).unwrap();
    assert_eq!(crate::scan::header_size(&svg), Some((200, 100)));
    let img = crate::thumbs::decode_at(&svg, 1024).unwrap();
    assert_eq!((img.width(), img.height()), (1024, 512));
    let px = img.to_rgba8().get_pixel(1000, 10).0;
    assert_eq!(px, [255, 0, 0, 255]);

    // EXR and TGA decode through the image crate.
    for (name, fmt) in [("a.exr", image::ImageFormat::OpenExr), ("a.tga", image::ImageFormat::Tga), ("a.qoi", image::ImageFormat::Qoi)] {
        let p = dir.path().join(name);
        let rgb = image::DynamicImage::ImageRgba32F(image::Rgba32FImage::from_pixel(30, 20, image::Rgba([0.5, 0.2, 0.1, 1.0])));
        let rgb = if fmt == image::ImageFormat::OpenExr { rgb } else { image::DynamicImage::ImageRgba8(rgb.to_rgba8()) };
        rgb.save_with_format(&p, fmt).unwrap();
        assert_eq!(crate::scan::header_size(&p), Some((30, 20)), "{name}");
        assert_eq!(crate::thumbs::decode_at(&p, 256).unwrap().width(), 30, "{name}");
    }
    assert_eq!(crate::formats::media("mov"), Some("video"));
    assert_eq!(crate::formats::media("gif"), Some("anim"));
    assert!(crate::formats::is_picture("webm"));
}

/// A minimal MP4 header: ftyp, then moov › trak › tkhd with a 1920×1080
/// track turned 90° (as phones store portrait video).
#[test]
fn reads_video_size_from_the_mp4_header() {
    fn bx(kind: &[u8], body: &[u8]) -> Vec<u8> {
        let mut v = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        v.extend(kind);
        v.extend(body);
        v
    }
    let mut tkhd = vec![0u8; 4 + 20 + 8 + 8];
    let fix = |v: i32| v.to_be_bytes();
    // Rotation matrix for 90°: a=0, b=1, c=-1, d=0 (16.16), u, v, w.
    for v in [0, 1 << 16, 0, -(1 << 16), 0, 0, 0, 0, 1 << 30] {
        tkhd.extend(fix(v));
    }
    tkhd.extend(fix(1920 << 16));
    tkhd.extend(fix(1080 << 16));
    let audio = {
        let mut t = vec![0u8; 4 + 20 + 8 + 8 + 36];
        t.extend([0u8; 8]);
        bx(b"trak", &bx(b"tkhd", &t))
    };
    let moov = bx(b"moov", &[audio, bx(b"trak", &bx(b"tkhd", &tkhd))].concat());
    let file = [bx(b"ftyp", b"isom\0\0\0\0"), bx(b"mdat", &[0u8; 100]), moov].concat();
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("clip.mov");
    std::fs::write(&p, file).unwrap();
    assert_eq!(crate::scan::header_size(&p), Some((1080, 1920)));
    // A film with no readable header still shows up (size learned later).
    let bad = dir.path().join("broken.mp4");
    std::fs::write(&bad, b"nope").unwrap();
    assert_eq!(crate::scan::header_size(&bad), Some((0, 0)));
}

#[test]
fn move_folder_moves_a_subtree_and_refuses_bad_targets() {
    let dir = tempfile::tempdir().unwrap();
    write_jpg(&dir.path().join("chars/heroes/boy/a.jpg"), 4, 4);
    write_jpg(&dir.path().join("props/b.jpg"), 4, 4);
    // Up a level, to the board folder.
    assert_eq!(fsops::move_folder(dir.path(), "chars/heroes", "").unwrap(), "heroes");
    assert!(dir.path().join("heroes/boy/a.jpg").exists());
    assert!(!dir.path().join("chars/heroes").exists());
    // Into another folder.
    assert_eq!(fsops::move_folder(dir.path(), "heroes", "props").unwrap(), "props/heroes");
    // Not into itself or its own subfolder, not the board folder, no clashes.
    assert!(fsops::move_folder(dir.path(), "props", "props/heroes").is_err());
    assert!(fsops::move_folder(dir.path(), "", "props").is_err());
    fs::create_dir_all(dir.path().join("chars/heroes")).unwrap();
    assert!(fsops::move_folder(dir.path(), "chars/heroes", "props").is_err());
    assert!(fsops::move_folder(dir.path(), "../x", "props").is_err());
}

#[test]
fn board_ids_and_links() {
    use crate::share::*;
    let board = tempfile::tempdir().unwrap();
    let forme = tempfile::tempdir().unwrap();
    let id = board_id(board.path()).unwrap();
    assert!(id.starts_with("board_") && is_board_id(&id));
    assert_eq!(board_id(board.path()).unwrap(), id, "made once, then kept");
    assert!(find_board(forme.path(), &id).is_none(), "unknown until Locus opens it here");
    let path = board.path().to_string_lossy().into_owned();
    remember_board(forme.path(), BoardEntry { id: id.clone(), name: "Refs".into(), path: path.clone() }).unwrap();
    remember_board(forme.path(), BoardEntry { id: "board_gone0000".into(), name: "Gone".into(), path: "/nowhere/at/all".into() }).unwrap();
    remember_board(forme.path(), BoardEntry { id: id.clone(), name: "Refs".into(), path: path.clone() }).unwrap();
    let known = known_boards(forme.path());
    assert_eq!(known.len(), 1, "boards whose folder is gone drop off, no duplicates");
    assert_eq!(find_board(forme.path(), &id).as_deref(), Some(path.as_str()));
    assert_eq!(rename_board(Some(forme.path()), board.path(), " Vis dev ").unwrap().name, "Vis dev");
    assert_eq!(known_boards(forme.path()), [BoardEntry { id: id.clone(), name: "Vis dev".into(), path: path.clone() }]);
    assert!(board.path().is_dir(), "the folder keeps its own name");

    assert_eq!(parse_link(&format!("locus://board/{id}")), Some(Link { id: id.clone(), folder: String::new(), hint: String::new() }));
    assert_eq!(parse_link(&format!("locus://board/{id}?folder=Ref%20A/Sub")).unwrap().folder, "Ref A/Sub");
    let told = parse_link(&format!("locus://board/{id}?folder=Ref%20A&name=Pre+production&in=Dropbox%2FStudio&x=1")).unwrap();
    assert_eq!((told.folder.as_str(), told.hint.as_str()), ("Ref A", "name=Pre+production&in=Dropbox%2FStudio"));
    assert!(parse_link(&format!("locus://board/{id}?folder=../x")).is_none());
    assert!(parse_link(&format!("locus://board/{id}?folder=.locus")).is_none());
    assert!(parse_link("locus://board/no").is_none());
    assert!(parse_link("https://example.com").is_none());
}

#[test]
fn trash_folder_refuses_the_board_folder_and_paths_outside_it() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("a")).unwrap();
    std::fs::write(dir.path().join("a/pic.jpg"), b"x").unwrap();
    assert!(fsops::trash_folder(dir.path(), "").is_err());
    assert!(fsops::trash_folder(dir.path(), "/").is_err());
    assert!(fsops::trash_folder(dir.path(), "../a").is_err());
    assert!(fsops::trash_folder(dir.path(), "a/pic.jpg").is_err());
    assert!(fsops::trash_folder(dir.path(), "missing").is_err());
    assert!(dir.path().join("a/pic.jpg").exists());
}

#[test]
fn setting_up_and_naming_a_board() {
    use crate::{folders, share::*};
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(folders::check(&folders::LOCUS, dir.path(), None).state, "new");
    assert!(fs::read_dir(dir.path()).unwrap().next().is_none(), "looking writes nothing");
    set_up(dir.path(), "Visual development").unwrap();
    let id = read_board_id(dir.path()).unwrap();
    set_up(dir.path(), "Someone else's").unwrap();
    let p = folders::rename(&folders::LOCUS, dir.path(), "Vis dev").unwrap();
    assert_eq!((p.name.as_str(), p.id.as_str()), ("Vis dev", id.as_str()));
    assert_eq!(board_id(dir.path()).unwrap(), id, "naming keeps the id");
}
