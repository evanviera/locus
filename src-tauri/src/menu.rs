use tauri::{
    menu::{AboutMetadataBuilder, Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager,
};

fn item(app: &AppHandle, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<tauri::Wry>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadataBuilder::new()
        .name(Some("Locus"))
        .version(Some(env!("CARGO_PKG_VERSION")))
        .comments(Some("Folders as reference boards"))
        .build();
    let app_menu = Submenu::with_items(
        app,
        "Locus",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Locus"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:check-updates", "Check for Updates…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item(app, "locus:new-window", "New Window", Some("CmdOrCtrl+N"))?,
            &item(app, "locus:open", "Open Folder…", Some("CmdOrCtrl+O"))?,
            &item(app, "locus:reload", "Rescan Folder", Some("CmdOrCtrl+R"))?,
            &item(app, "locus:reveal-root", "Show Board Folder", Some("CmdOrCtrl+Shift+R"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:new-folder", "New Folder", Some("CmdOrCtrl+Shift+N"))?,
            &item(app, "locus:import-pureref", "Import PureRef Board…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &item(app, "locus:undo", "Undo", Some("CmdOrCtrl+Z"))?,
            &item(app, "locus:redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:find", "Find…", Some("CmdOrCtrl+F"))?,
        ],
    )?;
    // Single-letter shortcuts (C, G, I) are handled by the canvas, not the
    // menu: a menu accelerator would fire while typing in the search box.
    // PureRef's keys for Arrange and Normalize.
    let arrange_menu = Submenu::with_items(
        app,
        "Arrange",
        true,
        &[
            &item(app, "locus:arrange-optimal", "Optimal", Some("CmdOrCtrl+P"))?,
            &item(app, "locus:arrange-name", "By Name", Some("CmdOrCtrl+Alt+N"))?,
            &item(app, "locus:arrange-path", "By Path", Some("CmdOrCtrl+Alt+D"))?,
            &item(app, "locus:arrange-order", "By Order", Some("CmdOrCtrl+Alt+O"))?,
            &item(app, "locus:arrange-addition", "By Addition", Some("CmdOrCtrl+Alt+A"))?,
            &item(app, "locus:arrange-random", "Randomly", Some("CmdOrCtrl+Alt+R"))?,
        ],
    )?;
    let normalize_menu = Submenu::with_items(
        app,
        "Normalize",
        true,
        &[
            &item(app, "locus:normalize-from-first", "From First Selected", None)?,
            &item(app, "locus:normalize-from-average", "From Average", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:normalize-height", "Height", Some("CmdOrCtrl+Alt+ArrowLeft"))?,
            &item(app, "locus:normalize-width", "Width", Some("CmdOrCtrl+Alt+ArrowRight"))?,
            &item(app, "locus:normalize-size", "Size", Some("CmdOrCtrl+Alt+ArrowUp"))?,
            &item(app, "locus:normalize-area", "Area", None)?,
            &item(app, "locus:normalize-scale", "Scale", Some("CmdOrCtrl+Alt+ArrowDown"))?,
        ],
    )?;
    let image_menu = Submenu::with_items(
        app,
        "Image",
        true,
        &[
            &arrange_menu,
            &normalize_menu,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:draw", "Draw", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:crop", "Crop", None)?,
            &item(app, "locus:reset-crop", "Reset Crop", None)?,
            &item(app, "locus:duplicate", "Duplicate on Canvas", Some("CmdOrCtrl+D"))?,
            &item(app, "locus:remove-instance", "Remove Duplicate from Canvas", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:gray", "Grayscale", None)?,
            &item(app, "locus:pick-color", "Pick Color", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:lock", "Lock or Unlock", None)?,
            &item(app, "locus:group", "Group", Some("CmdOrCtrl+G"))?,
            &item(app, "locus:ungroup", "Ungroup", Some("CmdOrCtrl+Shift+G"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:export-selection", "Export Selection as PNG…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:delete", "Move to Trash…", None)?,
        ],
    )?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item(app, "locus:fit", "Fit Board", Some("CmdOrCtrl+0"))?,
            &item(app, "locus:sidebar", "Toggle Folders", Some("CmdOrCtrl+\\"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:gray-all", "Grayscale Canvas", None)?,
            &item(app, "locus:play", "Play or Pause GIFs and Videos", None)?,
            &item(app, "locus:lock-canvas", "Lock Canvas", None)?,
            &item(app, "locus:collapse-all", "Collapse All Folders", None)?,
            &item(app, "locus:expand-all", "Expand All Folders", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:add-note", "Add Note", None)?,
            &item(app, "locus:save-view", "Save View…", None)?,
            &item(app, "locus:export-board", "Export Board as PNG…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:on-top", "Always on Top", Some("CmdOrCtrl+Shift+T"))?,
            &item(app, "locus:compact", "Compact Reference Mode", Some("CmdOrCtrl+Shift+M"))?,
            &item(app, "locus:fit-window", "Fit Window to Selection", Some("CmdOrCtrl+Shift+F"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "locus:theme", "Next Theme", None)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &image_menu, &view_menu, &window_menu])
}

/// Menu commands go to the window in front (the first one, if none is focused).
pub fn forward(app: &AppHandle, id: &str) {
    let Some(cmd) = id.strip_prefix("locus:") else { return };
    let windows = app.webview_windows();
    let target = windows
        .iter()
        .find(|(_, w)| w.is_focused().unwrap_or(false))
        .or_else(|| windows.iter().next())
        .map(|(label, _)| label.clone());
    match target {
        Some(label) => {
            let _ = app.emit_to(label.as_str(), "menu", cmd.to_string());
        }
        None => {
            let _ = app.emit("menu", cmd.to_string());
        }
    }
}
