# Locus — notes for AI agents

One free-form canvas: each folder with files is a group you can drag anywhere, and images move, scale and rotate freely (reference-board style). Tauri 2 (Rust) + React/TypeScript, part of the Forme suite. Design and decisions: `docs/plan.md`. What to build next, in order: `docs/roadmap.md` (tick its checklist as items land).

## Where code lives

- `src-tauri/src/` — `lib.rs` (setup, `thumb://` protocol, IPC commands), `menu.rs` (menu bar: single-letter keys stay off it, Help › Keyboard Shortcuts lists them), `scan.rs` (walk + header sizes), `thumbs.rs` (decode, tiers, cache, shared team previews), `layout_store.rs` (per-device layout files: items, groups, instances; merge, follow moved files), `fsops.rs` (move/copy/rename), `share.rs` (board id in `.locus/id.json`, board links, Locus's Forme pairing card; docs/forme-pairing.md), `folders.rs` (is this folder a board, or is one above or below it; shared with Limn and Cerno), `collect.rs` (save pasted/dropped bytes and image URLs, undo an import), `watch.rs`, `tests.rs`.
- `src/lib/` — `board.ts` (model + Auto/Free layout, canvas objects vs files, per-folder padding/gap/image order, collapsed folders), `objects.ts` (shared notes, virtual groups, saved views), `folders.ts` (a folder as a named board: short locations, recent list, the hint a link carries; same file in Limn and Cerno), `notes.ts` (markdown-lite, caption placement), `exporter.ts` (flattened PNG), `dragIcon.ts`, `arrange.ts` (rows, align, distribute, push), `normalize.ts` + `arrangeBy.ts` (PureRef's Normalize and Arrange), `crop.ts` (non-destructive crop math), `instances.ts` (duplicates on the canvas), `collect.ts` + `importer.ts` (paste/drop into a folder), `trash.ts` (Move to Trash for files and folders), `windowMode.ts` (always on top, compact), `keymap.ts` (every command with its default keys and the person's own keys, combos, menu-bar accelerators), `spacing.ts` (personal image gap for Push/Tidy/Arrange, snapping), `display.ts` (personal display settings: folder name bar height, name sizes, far-out names, counts, wheel, zoom speed, double-click; sets `LABEL` and CSS variables), `byFolder.ts` (run an arrange per folder, then keep sibling frames apart), `color.ts`, `arrangeBoard.ts` (Arrange panel), `pack.ts`, `session.ts` (saving, undo, file moves), `mockBackend.ts` (browser build), `prefs.ts` (incl. personal view settings).
- `src/canvas/` — `renderer.ts` (WebGL2 instanced quads, grayscale, pixel reads), `textures.ts` (atlas + tiers + load queue), `scene.ts` (camera, frame, selection), `drag.ts` (pointer input and dragging), `cropTool.ts`, `notes.ts` (DOM notes layer), `snap.ts` (snapping while dragging), `draw.ts` (one frame), `overlay.ts` (DOM labels, file tiles, selection handles), `edits.ts`, `picking.ts`, `camera.ts`, `sizes.ts` (learning image shapes as files arrive), `searchView.ts` (search gathers the results into a temporary arrangement of copies; never saved), `input.ts` (wheel, double-click, right-click), `layoutCommands.ts` (Arrange/Normalize on the selection or everything).
- `src/components/` — React chrome, prop-driven. `SetupSheet.tsx` and `RecentList.tsx` are shared with Limn and Cerno, `SwitchSheet.tsx` (the board's name in the toolbar: switch or rename) with Limn. `useReferenceTools.ts` (Milestone 1 tools) and `useBoardObjects.ts` (notes, groups, views, locks, opacity, collapse, export, drag out) and `useLayoutCommands.ts` (PureRef's Arrange/Normalize keys, Delete) and `useMenuBar.tsx` (the menu bar's selection commands, Keyboard Shortcuts sheet in `Shortcuts.tsx`) keep BoardScreen small. `useKeys.tsx` turns key presses into commands through the keymap and owns the Keyboard Shortcuts sheet (`Shortcuts.tsx`, editable), the key recorder (`KeyRecorder.tsx`; right-click a menu item with a `cmd` opens it), Move to (M, `FolderPicker.tsx`) and Shift+R (repeat the last command or move on the new selection). `Resizer.tsx` makes panels resizable (widths personal). `Preferences.tsx` (⌘,; every personal setting, opened via `usePreferences.tsx`, which also owns the Spacing panel and relays out the board when display settings change). `FolderTree.tsx` is the sidebar's folder tree: rename in place, drag a row onto another to move the folder on disk.
- `src/styles.css` — `@import` barrel; real CSS in `src/styles/*.css`.

## Rules

- The disk is the truth. Never modify image files; only move/copy/add when the person asks, always with undo. Delete sends files (or, from a folder menu, a whole folder) to the system Trash (never deletes outright), only after a confirm dialog; that one has no undo. Crops, grayscale and duplicates live only in layout records.
- Opening a folder never makes a board: `.locus/` is written only after someone presses Set up (`App.tsx` checks every way in, and `open_board` refuses other folders).
- A canvas object is not a file: `ItemNode.key` is unique (the path for a file's own item, an id for an instance), `ItemNode.path` is the file. Disk operations act on files (`sourcesOf`); arranging never moves a file unless the person drops it on another folder (instances never do).
- Arranging a selection never mixes folders: Arrange, Push, Align, Distribute and Tidy go through `transformEach` (`canvas/layoutCommands.ts`), which runs them per folder. Normalize only changes sizes, so it runs across the whole selection.
- Search is a view only: results are drawn from copies (`searchView.ts`), the real board isn't touched, and Esc puts the previous camera back.
- Personal view state (always on top, compact, whole-canvas grayscale, canvas lock, collapsed folders, camera, keyboard shortcuts, spacing, display settings, panel widths) stays in localStorage; never put it in `.locus`.
- Keys: add a command to `COMMANDS` in `lib/keymap.ts` (and handle it in `runCommand`), never a hard-coded key in a keydown handler; give menu items its `cmd` so the hint and right-click rebinding work. Only modes (drawing, cropping, a selected note) and Esc/Enter/Space/⌘C/⌘1–9 read keys directly.
- Each window has its own board: native commands take the calling `Webview` and look up its root by label; events go to one window with `emit_to`. `save_own` merges the file on disk first, so two windows on one board never lose each other's edits.
- Each computer writes only `.locus/people/<its device id>.json`. Never write another device's file, and never empty your own file except through `trim_own` (records the snapshot already holds).
- Never read an online-only (cloud placeholder) file in the background. Only the viewer's `full` tier may download one.
- Keep files under ~600 lines; split before they grow (new UI in `src/components/`, logic in `src/lib/` or `src/canvas/`).
- Relative value imports use a `.js` extension; type-only imports omit it.

## Branding

Follow **[evanviera/forme-brand](https://github.com/evanviera/forme-brand)**. `src/styles/tokens.css` is a copy of its `tokens/ui.css`; change forme-brand first. Blue only for the next action, selection, focus and unread (new-file) dots. Never name the studio behind the apps. Before finishing visual work: `node scripts/check.mjs ../locus` from a forme-brand checkout.

## Verify after changes

```sh
npm run build:web && npm run test:unit
(cd src-tauri && cargo test)
npx playwright test     # in the cloud: PW_CHROMIUM=/opt/pw-browsers/chromium
```
