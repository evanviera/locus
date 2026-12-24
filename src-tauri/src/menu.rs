use tauri::{
    menu::{AboutMetadataBuilder, Menu, MenuItem, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager,
};

fn item(app: &AppHandle, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<tauri::Wry>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

fn sep(app: &AppHandle) -> tauri::Result<PredefinedMenuItem<tauri::Wry>> {
    PredefinedMenuItem::separator(app)
}

/// A submenu of plain items: (id, label, accelerator); an empty id is a separator.
fn sub(app: &AppHandle, label: &str, rows: &[(&str, &str, Option<&str>)]) -> tauri::Result<Submenu<tauri::Wry>> {
    let menu = Submenu::new(app, label, true)?;
    for (id, text, accel) in rows {
        if id.is_empty() {
            menu.append(&sep(app)?)?;
        } else {
            menu.append(&item(app, id, text, *accel)?)?;
        }
    }
    Ok(menu)
}

const FINDER: &str = if cfg!(target_os = "macos") { "Show in Finder" } else { "Show in Explorer" };

// Single-letter keys (C, G, H, V, F, A, [, ] …) are handled by the canvas,
// not given to menu items: a menu accelerator would fire while typing in the
// search box. Help › Keyboard Shortcuts lists them. The ⌥⌘ keys are PureRef's.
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
            &sep(app)?,
            &item(app, "locus:check-updates", "Check for Updates…", None)?,
            &sep(app)?,
            &item(app, "locus:preferences", "Preferences…", Some("CmdOrCtrl+,"))?,
            &sep(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &sep(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;

    let export = sub(
        app,
        "Export",
        &[("locus:export-board", "Board as PNG…", None), ("locus:export-selection", "Selection as PNG…", None)],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item(app, "locus:new-window", "New Window", Some("CmdOrCtrl+N"))?,
            &item(app, "locus:open", "Open Folder…", Some("CmdOrCtrl+O"))?,
            &item(app, "locus:boards", "Boards…", Some("CmdOrCtrl+Shift+O"))?,
            &item(app, "locus:close-board", "Close Board", None)?,
            &sep(app)?,
            &item(app, "locus:new-folder", "New Folder…", Some("CmdOrCtrl+Shift+N"))?,
            &item(app, "locus:move-to", "Move to Folder…", None)?,
            &item(app, "locus:copy-to", "Copy to Folder…", None)?,
            &item(app, "locus:into-new-folder", "Put Selection in New Folder…", None)?,
            &item(app, "locus:rename", "Rename…", None)?,
            &item(app, "locus:delete", "Move to Trash…", None)?,
            &sep(app)?,
            &item(app, "locus:reveal-selection", FINDER, None)?,
            &item(app, "locus:reveal-root", "Show Board Folder", Some("CmdOrCtrl+Shift+R"))?,
            &item(app, "locus:copy-path", "Copy Path", None)?,
            &item(app, "locus:copy-link", "Copy Board Link", None)?,
            &sep(app)?,
            &item(app, "locus:import-pureref", "Import PureRef Board…", None)?,
            &export,
            &sep(app)?,
            &item(app, "locus:reload", "Rescan Folder", Some("CmdOrCtrl+R"))?,
            &sep(app)?,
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
            &item(app, "locus:repeat", "Repeat Last Action", None)?,
            &sep(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &item(app, "locus:select-folder", "Select All in Folder", None)?,
            &item(app, "locus:select-none", "Deselect All", None)?,
            &sep(app)?,
            &item(app, "locus:find", "Find…", Some("CmdOrCtrl+F"))?,
        ],
    )?;

    let rotate = sub(
        app,
        "Rotate and Flip",
        &[
            ("locus:rotate-right", "Rotate 90° Right", None),
            ("locus:rotate-left", "Rotate 90° Left", None),
            ("", "", None),
            ("locus:flip-h", "Flip Horizontal", None),
            ("locus:flip-v", "Flip Vertical", None),
            ("", "", None),
            ("locus:reset-transform", "Reset Rotation and Flip", None),
        ],
    )?;
    let opacity = sub(
        app,
        "Opacity",
        &[
            ("locus:opacity-100", "100%", None),
            ("locus:opacity-75", "75%", None),
            ("locus:opacity-50", "50%", None),
            ("locus:opacity-25", "25%", None),
        ],
    )?;
    let image_menu = Submenu::with_items(
        app,
        "Image",
        true,
        &[
            &item(app, "locus:view-full", "View Full Size", None)?,
            &item(app, "locus:open-default", "Open in Default App", None)?,
            &sep(app)?,
            &item(app, "locus:crop", "Crop", None)?,
            &item(app, "locus:reset-crop", "Reset Crop", None)?,
            &rotate,
            &item(app, "locus:reset-size", "Reset Size", None)?,
            &sep(app)?,
            &item(app, "locus:gray", "Grayscale", None)?,
            &opacity,
            &item(app, "locus:pick-color", "Pick Color", None)?,
            &sep(app)?,
            &item(app, "locus:caption", "Add Caption", None)?,
            &item(app, "locus:duplicate", "Duplicate on Canvas", Some("CmdOrCtrl+D"))?,
            &item(app, "locus:remove-instance", "Remove Duplicate from Canvas", None)?,
            &item(app, "locus:lock", "Lock or Unlock", None)?,
            &sep(app)?,
            &item(app, "locus:draw", "Draw", None)?,
        ],
    )?;

    let arrange_by = sub(
        app,
        "Arrange",
        &[
            ("locus:arrange-optimal", "Optimal", Some("CmdOrCtrl+P")),
            ("locus:arrange-name", "By Name", Some("CmdOrCtrl+Alt+N")),
            ("locus:arrange-path", "By Path", Some("CmdOrCtrl+Alt+D")),
            ("locus:arrange-order", "By Order", Some("CmdOrCtrl+Alt+O")),
            ("locus:arrange-addition", "By Addition", Some("CmdOrCtrl+Alt+A")),
            ("locus:arrange-random", "Randomly", Some("CmdOrCtrl+Alt+R")),
        ],
    )?;
    let normalize = sub(
        app,
        "Normalize",
        &[
            ("locus:normalize-from-first", "From First Selected", None),
            ("locus:normalize-from-average", "From Average", None),
            ("", "", None),
            ("locus:normalize-height", "Height", Some("CmdOrCtrl+Alt+ArrowLeft")),
            ("locus:normalize-width", "Width", Some("CmdOrCtrl+Alt+ArrowRight")),
            ("locus:normalize-size", "Size", Some("CmdOrCtrl+Alt+ArrowUp")),
            ("locus:normalize-area", "Area", None),
            ("locus:normalize-scale", "Scale", Some("CmdOrCtrl+Alt+ArrowDown")),
        ],
    )?;
    // ⌘ + arrows push (canvas keys: as menu keys they'd steal the search box's).
    let align = sub(
        app,
        "Align and Distribute",
        &[
            ("locus:push-left", "Push Left", None),
            ("locus:push-right", "Push Right", None),
            ("locus:push-up", "Push Up", None),
            ("locus:push-down", "Push Down", None),
            ("", "", None),
            ("locus:align-left", "Align Left Edges", None),
            ("locus:align-hcenter", "Align Centers", None),
            ("locus:align-right", "Align Right Edges", None),
            ("", "", None),
            ("locus:align-top", "Align Top Edges", None),
            ("locus:align-vcenter", "Align Middles", None),
            ("locus:align-bottom", "Align Bottom Edges", None),
            ("", "", None),
            ("locus:distribute-x", "Distribute Horizontally", None),
            ("locus:distribute-y", "Distribute Vertically", None),
        ],
    )?;
    let arrange_menu = Submenu::with_items(
        app,
        "Arrange",
        true,
        &[
            &arrange_by,
            &normalize,
            &align,
            &item(app, "locus:tidy-rows", "Tidy into Rows", None)?,
            &sep(app)?,
            &item(app, "locus:bring-front", "Bring to Front", None)?,
            &item(app, "locus:send-back", "Send to Back", None)?,
            &sep(app)?,
            &item(app, "locus:group", "Group", Some("CmdOrCtrl+G"))?,
            &item(app, "locus:ungroup", "Ungroup", Some("CmdOrCtrl+Shift+G"))?,
            &sep(app)?,
            &item(app, "locus:arrange", "Arrange Board…", None)?,
            &item(app, "locus:spacing", "Spacing…", None)?,
        ],
    )?;

    let folder_style = sub(
        app,
        "Folder Style",
        &[
            ("locus:folder-style-frames", "Outlined", None),
            ("locus:folder-style-bars", "Title Bars", None),
            ("locus:folder-style-alternate", "Alternating", None),
            ("locus:folder-style-tint", "Shaded", None),
        ],
    )?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item(app, "locus:zoom-in", "Zoom In", Some("CmdOrCtrl+="))?,
            &item(app, "locus:zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?,
            &item(app, "locus:fit", "Fit Board", Some("CmdOrCtrl+0"))?,
            &item(app, "locus:zoom-selection", "Fit Selection", None)?,
            &sep(app)?,
            &item(app, "locus:sidebar", "Show or Hide Sidebar", Some("CmdOrCtrl+\\"))?,
            &folder_style,
            &item(app, "locus:theme", "Next Theme", None)?,
            &sep(app)?,
            &item(app, "locus:collapse-all", "Collapse All Folders", None)?,
            &item(app, "locus:expand-all", "Expand All Folders", None)?,
            &item(app, "locus:gray-all", "Grayscale Canvas", None)?,
            &item(app, "locus:play", "Play or Pause GIFs and Videos", None)?,
            &item(app, "locus:lock-canvas", "Lock Canvas", None)?,
            &sep(app)?,
            &item(app, "locus:add-note", "Add Note", None)?,
            &item(app, "locus:save-view", "Save View…", None)?,
            &sep(app)?,
            &item(app, "locus:on-top", "Always on Top", Some("CmdOrCtrl+Shift+T"))?,
            &item(app, "locus:compact", "Compact Reference Mode", Some("CmdOrCtrl+Shift+M"))?,
            &item(app, "locus:fit-window", "Fit Window to Selection", Some("CmdOrCtrl+Shift+F"))?,
            &sep(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    let help_menu = Submenu::with_items(app, "Help", true, &[&item(app, "locus:shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))?])?;
    #[cfg(target_os = "macos")]
    {
        // macOS lists open windows here and adds its search field to Help.
        window_menu.set_as_windows_menu_for_nsapp()?;
        help_menu.set_as_help_menu_for_nsapp()?;
    }
    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &image_menu, &arrange_menu, &view_menu, &window_menu, &help_menu])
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

/// The person's own keyboard shortcuts (Help › Keyboard Shortcuts): command id
/// (without "locus:") → accelerator, or None to take the key off the item.
/// Ids the menu bar doesn't have are ignored, and so is a key it can't show.
pub fn set_keys(app: &AppHandle, keys: &std::collections::HashMap<String, Option<String>>) {
    fn walk(kind: &MenuItemKind<tauri::Wry>, keys: &std::collections::HashMap<String, Option<String>>) {
        match kind {
            MenuItemKind::MenuItem(i) => {
                if let Some(accel) = i.id().as_ref().strip_prefix("locus:").and_then(|cmd| keys.get(cmd)) {
                    let _ = i.set_accelerator(accel.as_deref());
                }
            }
            MenuItemKind::Submenu(s) => {
                for k in s.items().unwrap_or_default() {
                    walk(&k, keys);
                }
            }
            _ => {}
        }
    }
    if let Some(menu) = app.menu() {
        for k in menu.items().unwrap_or_default() {
            walk(&k, keys);
        }
    }
}
