//! Locus: folders shown as boxes on one canvas, images arranged freely inside.
//! This file holds app setup, the `thumb://` protocol and the IPC commands.
//! Subsystems live in their own modules.

mod collect;
mod formats;
mod fsops;
mod layout_store;
mod menu;
mod pureref;
mod pureref_draw;
mod pureref_import;
mod scan;
mod thumbs;
mod watch;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod pureref_tests;

use layout_store::{LayoutDoc, MergedLayout};
use scan::{DimCache, ScanResult};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{http, AppHandle, Emitter, Manager, State, Webview};

struct AppState {
    /// Each window shows its own board, by window label.
    roots: Mutex<HashMap<String, PathBuf>>,
    watchers: Mutex<HashMap<String, watch::BoardWatcher>>,
    windows: AtomicU32,
    dims: DimCache,
    device: String,
    cache_dir: PathBuf,
    /// Reads of online-only files wait on a download, so they get their own
    /// few threads and never hold up local thumbnails.
    cloud: rayon::ThreadPool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BoardPayload {
    scan: ScanResult,
    layout: MergedLayout,
    own: LayoutDoc,
    device: String,
}

fn root_of(state: &AppState, label: &str) -> Result<PathBuf, String> {
    state.roots.lock().unwrap().get(label).cloned().ok_or_else(|| "No folder is open".into())
}

/// The board folder open in the window that called.
fn current_root(state: &AppState, webview: &Webview) -> Result<PathBuf, String> {
    root_of(state, webview.label())
}

/// Tell other windows showing the same board that its layout changed.
fn notify_siblings(app: &AppHandle, state: &AppState, me: &str, root: &Path) {
    let others: Vec<String> = state.roots.lock().unwrap().iter().filter(|(l, r)| l.as_str() != me && r.as_path() == root).map(|(l, _)| l.clone()).collect();
    for label in others {
        let _ = app.emit_to(label.as_str(), "board:layout-changed", ());
    }
}

fn device_id(config_dir: &Path) -> String {
    let file = config_dir.join("device-id");
    if let Ok(id) = std::fs::read_to_string(&file) {
        let id = id.trim().to_string();
        if !id.is_empty() {
            return id;
        }
    }
    let seed = format!(
        "{:?}{}{:?}",
        std::time::SystemTime::now(),
        std::process::id(),
        std::env::var("HOSTNAME").or_else(|_| std::env::var("COMPUTERNAME")).ok()
    );
    let id = format!("{:012x}", xxhash_rust::xxh3::xxh3_64(seed.as_bytes()) & 0xffff_ffff_ffff);
    let _ = std::fs::create_dir_all(config_dir);
    let _ = std::fs::write(&file, &id);
    id
}

fn load_board(state: &AppState, root: &Path) -> BoardPayload {
    let scan = scan::scan(root, &state.dims);
    let layout = layout_store::load(root, &scan.images);
    let own = layout_store::trim_own(root, layout_store::read_own(root, &state.device));
    BoardPayload { scan, layout, own, device: state.device.clone() }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_folder() -> Result<Option<String>, String> {
    blocking(|| {
        rfd::FileDialog::new()
            .set_title("Open a folder as a board")
            .pick_folder()
            .map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
async fn open_board(app: AppHandle, webview: Webview, root: String) -> Result<BoardPayload, String> {
    let root = PathBuf::from(root);
    if !root.is_dir() {
        return Err("That folder is no longer on disk".into());
    }
    let label = webview.label().to_string();
    let state = app.state::<AppState>();
    state.roots.lock().unwrap().insert(label.clone(), root.clone());
    // Videos and GIFs play straight from the file (with seeking), so the
    // webview may read files inside this board.
    let _ = app.asset_protocol_scope().allow_directory(&root, true);
    let own_file = layout_store::own_file(&root, &state.device);
    match watch::start(app.clone(), label.clone(), root.clone(), own_file) {
        Ok(w) => state.watchers.lock().unwrap().insert(label, w),
        Err(_) => state.watchers.lock().unwrap().remove(&label),
    };
    let a = app.clone();
    blocking(move || load_board(&a.state::<AppState>(), &root)).await
}

#[tauri::command]
async fn rescan(app: AppHandle, webview: Webview) -> Result<BoardPayload, String> {
    let root = current_root(&app.state::<AppState>(), &webview)?;
    let a = app.clone();
    blocking(move || load_board(&a.state::<AppState>(), &root)).await
}

#[tauri::command]
fn save_layout(app: AppHandle, webview: Webview, state: State<AppState>, own: LayoutDoc) -> Result<(), String> {
    let root = current_root(&state, &webview)?;
    let mut own = own;
    own.device = state.device.clone();
    own.version = 1;
    layout_store::save_own(&root, &own).map_err(|e| e.to_string())?;
    // The watcher ignores this computer's own file, so other windows on the
    // same board hear about the change from here.
    notify_siblings(&app, &state, webview.label(), &root);
    Ok(())
}

#[tauri::command]
async fn compact_layout(app: AppHandle, webview: Webview) -> Result<(), String> {
    let root = current_root(&app.state::<AppState>(), &webview)?;
    blocking(move || layout_store::compact(&root).map_err(|e| e.to_string())).await?
}

#[tauri::command]
fn move_image(webview: Webview, state: State<AppState>, from: String, to_folder: String, copy: bool) -> Result<String, String> {
    fsops::transfer(&current_root(&state, &webview)?, &from, &to_folder, copy)
}

#[tauri::command]
fn rename_path(webview: Webview, state: State<AppState>, path: String, name: String) -> Result<String, String> {
    fsops::rename(&current_root(&state, &webview)?, &path, &name)
}

#[tauri::command]
fn move_folder(webview: Webview, state: State<AppState>, path: String, to_parent: String) -> Result<String, String> {
    fsops::move_folder(&current_root(&state, &webview)?, &path, &to_parent)
}

#[tauri::command]
fn import_files(webview: Webview, state: State<AppState>, sources: Vec<String>, to_folder: String) -> Result<Vec<String>, String> {
    fsops::import(&current_root(&state, &webview)?, &sources, &to_folder)
}

/// The header value set by the frontend for a raw-bytes command (URI-encoded).
fn header(request: &tauri::ipc::Request, name: &str) -> String {
    request.headers().get(name).and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default()
}

/// Save pasted or dropped bytes (the body) as a new file. Headers:
/// `x-folder` (board-relative folder) and `x-name` (suggested file name).
#[tauri::command]
fn import_bytes(webview: Webview, state: State<AppState>, request: tauri::ipc::Request) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the file's bytes".into());
    };
    collect::save_bytes(&current_root(&state, &webview)?, &header(&request, "x-folder"), &header(&request, "x-name"), bytes)
}

/// Download an image from the web into a folder. Returns its path.
#[tauri::command]
async fn import_url(app: AppHandle, webview: Webview, url: String, to_folder: String, name: Option<String>) -> Result<String, String> {
    let root = current_root(&app.state::<AppState>(), &webview)?;
    let bytes = collect::download(&url).await?;
    let suggested = name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| collect::name_from_url(&url));
    blocking(move || collect::save_bytes(&root, &to_folder, &suggested, &bytes)).await?
}

/// Undo an import: remove the file it made while it is unchanged.
#[tauri::command]
fn discard_import(webview: Webview, state: State<AppState>, path: String, size: u64) -> Result<(), String> {
    collect::discard(&current_root(&state, &webview)?, &path, size)
}

/// Choose a PureRef board (.pur) to import.
#[tauri::command]
async fn pick_pureref() -> Result<Option<String>, String> {
    blocking(|| {
        rfd::FileDialog::new()
            .set_title("Import a PureRef board")
            .add_filter("PureRef board", &["pur"])
            .pick_file()
            .map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

/// Import a PureRef board into a folder of the board: its images become
/// files, its groups folders. Returns what was made and where it goes.
#[tauri::command]
async fn import_pureref(app: AppHandle, webview: Webview, pur: String, to_folder: String) -> Result<pureref_import::Plan, String> {
    let root = current_root(&app.state::<AppState>(), &webview)?;
    blocking(move || pureref_import::import(&root, Path::new(&pur), &to_folder)).await?
}

/// Undo a PureRef import's folders: remove one while it is empty.
#[tauri::command]
fn discard_folder(webview: Webview, state: State<AppState>, path: String) -> Result<(), String> {
    pureref_import::remove_empty_dir(&current_root(&state, &webview)?, &path)
}

#[tauri::command]
fn create_folder(webview: Webview, state: State<AppState>, parent: String, name: String) -> Result<String, String> {
    fsops::create_folder(&current_root(&state, &webview)?, &parent, &name)
}

/// Show a file or folder in Finder / Explorer, selected in its folder.
#[tauri::command]
fn reveal(webview: Webview, state: State<AppState>, path: String) -> Result<(), String> {
    let root = current_root(&state, &webview)?;
    let target = fsops::inside(&root, &path)?;
    if !target.exists() {
        return Err(format!("{path} is no longer on disk"));
    }
    #[cfg(target_os = "macos")]
    {
        return std::process::Command::new("open").arg("-R").arg(&target).spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let mut arg = std::ffi::OsString::from("/select,");
        arg.push(&target);
        return std::process::Command::new("explorer").arg(arg).spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    #[allow(unreachable_code)]
    {
        let folder = if target.is_dir() { target.clone() } else { target.parent().unwrap_or(&root).to_path_buf() };
        open::that_detached(folder).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn open_file(webview: Webview, state: State<AppState>, path: String) -> Result<(), String> {
    let target = fsops::inside(&current_root(&state, &webview)?, &path)?;
    if !target.exists() {
        return Err(format!("{path} is no longer on disk"));
    }
    open::that_detached(target).map_err(|e| e.to_string())
}

/// Ask where to save an exported PNG (the body) and write it. Header `x-name`
/// is the suggested file name. Returns the saved path, or None if cancelled.
#[tauri::command]
async fn save_export(request: tauri::ipc::Request<'_>) -> Result<Option<String>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the image's bytes".into());
    };
    let bytes = bytes.clone();
    let name = header(&request, "x-name");
    blocking(move || {
        let Some(path) = rfd::FileDialog::new().set_title("Export as PNG").set_file_name(&name).add_filter("PNG image", &["png"]).save_file() else {
            return Ok(None);
        };
        std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await?
}

/// Open another window, on a board folder or the start screen.
#[tauri::command]
fn new_window(app: AppHandle, state: State<AppState>, root: Option<String>) -> Result<(), String> {
    let n = state.windows.fetch_add(1, Ordering::Relaxed) + 1;
    let query = root.map(|r| format!("?open={}", percent_encode(&r))).unwrap_or_default();
    tauri::WebviewWindowBuilder::new(&app, format!("board-{n}"), tauri::WebviewUrl::App(format!("index.html{query}").into()))
        .title("Locus")
        .inner_size(1280.0, 820.0)
        .min_inner_size(900.0, 600.0)
        .disable_drag_drop_handler()
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

pub(crate) fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() + 1 && i + 3 <= bytes.len() {
            if let Some(b) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn respond(status: u16, mime: &str, body: Vec<u8>, size: Option<(u32, u32)>) -> http::Response<Vec<u8>> {
    let mut res = http::Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Expose-Headers", "X-Image-Size")
        .header("Cache-Control", "no-store");
    if let Some((w, h)) = size {
        res = res.header("X-Image-Size", format!("{w}x{h}"));
    }
    res.body(body).unwrap()
}

/// `thumb://localhost/<tier>/<url-encoded relative path>` → tier and path.
/// The frontend encodes "<tier>/<path>" as one URI component.
fn parse_thumb(state: &AppState, label: &str, uri_path: &str) -> Result<(thumbs::Tier, PathBuf, PathBuf), u16> {
    let decoded = percent_decode(uri_path);
    let trimmed = decoded.trim_start_matches('/');
    let (tier, rel) = trimmed.split_once('/').ok_or(400u16)?;
    let tier = thumbs::Tier::parse(tier).ok_or(404u16)?;
    let root = root_of(state, label).map_err(|_| 404u16)?;
    let path = fsops::inside(&root, rel).map_err(|_| 403u16)?;
    Ok((tier, root, path))
}

/// Serves the image and, for the small tier, its pixel size in `X-Image-Size`
/// so the board learns the shape of files that were online-only at scan time.
///
/// Decoders can panic on unusual files (odd PSDs, truncated images). A panic
/// inside a rayon job aborts the whole app, so it is caught here and the image
/// just shows as a plain tile.
fn serve_thumb(state: &AppState, tier: thumbs::Tier, root: &Path, path: &Path) -> http::Response<Vec<u8>> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        match thumbs::get_for_board(root, path, tier, &state.cache_dir) {
            Ok(t) => {
                // Files whose header holds no size (videos, PDFs…) report the
                // preview's own shape, which is all the board needs.
                let size = if tier == thumbs::Tier::Small {
                    state.dims.size_of(path).filter(|d| d.0 > 0 && d.1 > 0).or_else(|| {
                        imagesize::blob_size(&t.bytes).ok().map(|s| (s.width as u32, s.height as u32))
                    })
                } else {
                    None
                };
                respond(200, t.mime, t.bytes, size)
            }
            Err(e) => respond(404, "text/plain", e.into_bytes(), None),
        }
    }))
    .unwrap_or_else(|_| respond(415, "text/plain", b"This file couldn't be read".to_vec(), None))
}

pub fn run() {
    // Belt and braces: a panic in any thumbnail job must never take the app down.
    let _ = rayon::ThreadPoolBuilder::new().panic_handler(|_| {}).build_global();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_drag::init())
        .setup(|app| {
            let cache_dir = app.path().app_cache_dir()?.join("thumbs");
            let config_dir = app.path().app_config_dir()?;
            app.manage(AppState {
                roots: Mutex::new(HashMap::new()),
                watchers: Mutex::new(HashMap::new()),
                windows: AtomicU32::new(0),
                dims: DimCache::default(),
                device: device_id(&config_dir),
                cache_dir,
                cloud: rayon::ThreadPoolBuilder::new()
                    .num_threads(6)
                    .thread_name(|i| format!("locus-cloud-{i}"))
                    .panic_handler(|_| {})
                    .build()
                    .expect("cloud thread pool"),
            });
            Ok(())
        })
        .menu(menu::build)
        .on_menu_event(|app, event| menu::forward(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            // A closed window lets go of its board (and stops watching it).
            if let tauri::WindowEvent::Destroyed = event {
                let state = window.state::<AppState>();
                state.roots.lock().unwrap().remove(window.label());
                state.watchers.lock().unwrap().remove(window.label());
            }
        })
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            let state = app.state::<AppState>();
            match parse_thumb(&state, ctx.webview_label(), &path) {
                Err(status) => responder.respond(respond(status, "text/plain", Vec::new(), None)),
                Ok((tier, root, file)) => {
                    let cloud = thumbs::is_online_only(&file);
                    let job = {
                        let app = app.clone();
                        move || {
                            let state = app.state::<AppState>();
                            responder.respond(serve_thumb(&state, tier, &root, &file));
                        }
                    };
                    if cloud {
                        state.cloud.spawn(job);
                    } else {
                        rayon::spawn(job);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            open_board,
            rescan,
            save_layout,
            compact_layout,
            move_image,
            rename_path,
            move_folder,
            import_files,
            import_bytes,
            import_url,
            discard_import,
            pick_pureref,
            import_pureref,
            discard_folder,
            create_folder,
            reveal,
            open_file,
            restart_app,
            save_export,
            new_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running Locus");
}
