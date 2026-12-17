import { type Board, type GroupNode, type ItemNode, ROW_H, isFile, sourceOf, sourcesOf } from "../lib/board.js";
import type { MenuEntry, MenuItem } from "./ContextMenu";
import { subtreeItems } from "../lib/tree.js";
import { type AlignEdge, type PushDir, alignItems, distribute, pushItems } from "../lib/arrange.js";
import type { NormalizeBy, NormalizeFrom } from "../lib/normalize";
import type { ArrangeMode } from "../lib/arrangeBy";

// The right-click menus: on images and files, on a folder group (its name or
// frame), and on empty canvas. Anything that changes files on disk asks first
// and can be undone (that lives in Session); these only wire the choices.

export interface MenuActions {
  isMac: boolean;
  /** Import a PureRef board (.pur) into this folder. */
  importPureRef(folder: string): void;
  /** Turn drawing on. */
  draw(): void;
  /** GIFs and videos play on the canvas (personal). */
  playing: boolean;
  togglePlay(): void;
  board: Board;
  /** Full path on this computer for a board-relative path. */
  fullPath(path: string): string;
  zoomTo(it: ItemNode): void;
  view(it: ItemNode): void;
  openFile(it: ItemNode): void;
  reveal(path: string): void;
  copyImage(it: ItemNode): void;
  copyText(text: string, what: string): void;
  /** Copy a link to the board, or to a folder on it ("" = the board). */
  copyLink(folder: string): void;
  /** False until the board has an id (its .locus folder couldn't be written). */
  canLink: boolean;
  fitItems(items: ItemNode[]): void;
  fitGroup(g: GroupNode): void;
  fitBoard(): void;
  select(items: ItemNode[]): void;
  /** Change the selection's layout as one undoable edit. */
  transform(fn: (items: ItemNode[]) => void): void;
  /** The same, folder by folder: images are arranged within their own folder. */
  transformEach(fn: (items: ItemNode[]) => void): void;
  arrange(): void;
  sameSize(): void;
  tidy(g: GroupNode, resetSizes?: boolean): void;
  moveTo(items: ItemNode[], to: GroupNode, copy: boolean): void;
  intoNewFolder(items: ItemNode[]): void;
  /** Move a folder on disk into another ("" = the board folder). */
  moveFolder(g: GroupNode, toParent: string): void;
  newFolder(parent: { path: string; name: string }): void;
  renameFile(it: ItemNode): void;
  renameFolder(g: GroupNode): void;
  rescan(): void;
  arrangeBoard(): void;
  arrangeFolder(g: GroupNode): void;
  crop(it: ItemNode): void;
  resetCrop(items: ItemNode[]): void;
  /** More instances of the same files on the canvas (no copy on disk). */
  duplicate(items: ItemNode[]): void;
  removeInstances(items: ItemNode[]): void;
  toggleGray(items: ItemNode[]): void;
  /** Personal view settings. */
  grayAll: boolean;
  toggleGrayAll(): void;
  pickColor(): void;
  onTop: boolean;
  compact: boolean;
  windowCommand(cmd: "on-top" | "compact" | "fit-window"): void;
  /** Notes, locks, virtual groups, views, folders and export. */
  addNote(at?: { x: number; y: number }): void;
  caption(it: ItemNode): void;
  toggleLock(items: ItemNode[]): void;
  canvasLocked: boolean;
  toggleCanvasLock(): void;
  setOpacity(v: number, items: ItemNode[]): void;
  group(items: ItemNode[]): void;
  ungroup(items: ItemNode[]): void;
  inGroup(items: ItemNode[]): boolean;
  saveView(): void;
  toggleCollapse(g: GroupNode): void;
  collapseAll(on: boolean): void;
  exportPng(scope: "board" | "selection" | GroupNode): void;
  newWindow(): void;
  /** PureRef's Arrange and Normalize: the selection, or everything when nothing is selected. */
  arrangeBy(mode: ArrangeMode): void;
  normalize(by: NormalizeBy): void;
  normalizeFrom: NormalizeFrom;
  setNormalizeFrom(v: NormalizeFrom): void;
  /** Move the files behind these images to the Trash (asks first). */
  trash(items: ItemNode[]): void;
  /** Move a folder and everything in it to the Trash (asks first). */
  trashFolder(g: GroupNode): void;
  /** Arrange › Spacing… (the gaps arranging uses, snapping). */
  spacing(): void;
}

const MOD = (mac: boolean) => (mac ? "⌘" : "Ctrl+");
const finder = (mac: boolean) => (mac ? "Show in Finder" : "Show in Explorer");
const turn = (r: number) => ((r % 360) + 540) % 360 - 180;

function folderList(a: MenuActions, items: ItemNode[], copy: boolean): MenuEntry[] {
  return a.board.drawGroups.map((g) => ({
    label: g.path ? g.label : `${g.label} (board folder)`,
    disabled: !copy && items.every((it) => it.group === g),
    run: () => a.moveTo(items, g, copy)
  }));
}

/** Where a folder can move: the board folder, or any folder outside it. */
function folderTargets(a: MenuActions, g: GroupNode): MenuEntry[] {
  const parent = g.path.includes("/") ? g.path.slice(0, g.path.lastIndexOf("/")) : "";
  const top: MenuEntry = { label: `${a.board.rootName} (board folder)`, disabled: parent === "", run: () => a.moveFolder(g, "") };
  const others = a.board.drawGroups
    .filter((t) => t.path && t !== g && !t.path.startsWith(`${g.path}/`))
    .map((t) => ({ label: t.label, disabled: t.path === parent, run: () => a.moveFolder(g, t.path) }));
  return [top, ...others];
}

/** Right-click on an image or file tile. `items` is the selection (it includes `target`). */
export function itemMenu(a: MenuActions, target: ItemNode, items: ItemNode[]): MenuEntry[] {
  const one = items.length === 1;
  const file = isFile(target);
  // Disk operations act on the files behind the selection (an instance
  // stands for its file); layout operations act on what is selected.
  const files = sourcesOf(a.board, items);
  const pics = items.filter((it) => !isFile(it));
  const instances = items.filter((it) => it.inst);
  const what = one ? "" : ` ${items.length} files`;
  const open: MenuEntry[] = !one
    ? [{ label: `Fit ${items.length} selected`, cmd: "zoom-selection", run: () => a.fitItems(items) }]
    : file
      ? [{ label: "Open", hint: "↩", run: () => a.openFile(target) }]
      : [
          { label: "Zoom to image", hint: "Double-click", run: () => a.zoomTo(target) },
          { label: "View full size", hint: "↩", run: () => a.view(target) },
          { label: "Open in default app", cmd: "open-default", run: () => a.openFile(target) }
        ];
  const clip: MenuEntry[] = [
    ...(one && !file ? [{ label: "Copy image", hint: `${MOD(a.isMac)}C`, run: () => a.copyImage(target) }] : []),
    {
      label: one ? "Copy path" : `Copy ${items.length} paths`,
      cmd: "copy-path",
      run: () => a.copyText(files.map((it) => a.fullPath(it.path)).join("\n"), files.length === 1 ? "Path" : "Paths")
    },
    { label: finder(a.isMac), cmd: "reveal-selection", run: () => a.reveal(target.path) },
    { label: "Rename…", cmd: "rename", disabled: files.length !== 1, run: () => a.renameFile(sourceOf(a.board, target)) }
  ];
  const disk: MenuEntry[] = [
    { label: `Move${what} to`, cmd: "move-to", submenu: folderList(a, files, false) },
    { label: `Copy${what} to`, cmd: "copy-to", submenu: folderList(a, files, true) },
    { label: files.length === 1 ? "Put in a new folder…" : `Put ${files.length} files in a new folder…`, cmd: "into-new-folder", run: () => a.intoNewFolder(files) },
    { label: files.length === 1 ? "Move to Trash…" : `Move ${files.length} files to Trash…`, cmd: "delete", run: () => a.trash(items) }
  ];
  const study: MenuEntry[] = pics.length
    ? [
        { label: "Crop", cmd: "crop", disabled: !one, run: () => a.crop(target) },
        ...(pics.some((it) => it.crop) ? [{ label: one ? "Reset crop" : "Reset crops", cmd: "reset-crop", run: () => a.resetCrop(pics) }] : []),
        { label: pics.every((it) => it.gray) ? "Show in color" : "Grayscale", cmd: "gray", run: () => a.toggleGray(pics) },
        { label: one ? "Duplicate on canvas" : `Duplicate ${pics.length} on canvas`, cmd: "duplicate", run: () => a.duplicate(pics) },
        ...(instances.length
          ? [{ label: instances.length === 1 ? "Remove duplicate from canvas" : `Remove ${instances.length} duplicates from canvas`, cmd: "remove-instance", hint: "⌫", run: () => a.removeInstances(instances) }]
          : []),
        { label: "Pick a color", cmd: "pick-color", run: a.pickColor }
      ]
    : [];
  const transform: MenuItem = {
    label: "Rotate and flip",
    submenu: [
      { label: "Rotate 90° right", cmd: "rotate-right", run: () => a.transform((xs) => xs.forEach((it) => (it.rot = turn(it.rot + 90)))) },
      { label: "Rotate 90° left", cmd: "rotate-left", run: () => a.transform((xs) => xs.forEach((it) => (it.rot = turn(it.rot - 90)))) },
      "-",
      { label: "Flip horizontal", cmd: "flip-h", run: () => a.transform((xs) => xs.forEach((it) => (it.fx = !it.fx))) },
      { label: "Flip vertical", cmd: "flip-v", run: () => a.transform((xs) => xs.forEach((it) => (it.fy = !it.fy))) },
      "-",
      { label: "Reset rotation and flip", cmd: "reset-transform", run: () => a.transform((xs) => xs.forEach((it) => { it.rot = 0; it.fx = false; it.fy = false; })) }
    ]
  };
  const arrange: MenuEntry[] = [
    { label: "Bring to front", cmd: "bring-front", run: () => a.transform((xs) => bringToFront(a.board, xs)) },
    { label: "Send to back", cmd: "send-back", run: () => a.transform((xs) => sendToBack(a.board, xs)) },
    transform,
    { label: one ? "Reset size" : "Reset sizes", cmd: "reset-size", run: () => a.transform(resetSize) },
    ...(one
      ? []
      : [
          { label: "Arrange", submenu: [...arrangeMenu(a), "-" as const, { label: "In tidy rows", cmd: "tidy-rows", run: a.arrange }] },
          { label: "Align and distribute", submenu: alignMenu(a) },
          { label: "Normalize", submenu: normalizeMenu(a) }
        ])
  ];
  const locked = items.every((it) => it.locked);
  const layer: MenuEntry[] = [
    ...(one ? [{ label: "Add caption", cmd: "caption", run: () => a.caption(target) }] : []),
    { label: locked ? "Unlock" : "Lock in place", cmd: "lock", run: () => a.toggleLock(items) },
    ...(pics.length
      ? [{
          label: "Opacity",
          submenu: [1, 0.75, 0.5, 0.25].map((v) => ({
            label: `${Math.round(v * 100)}%${pics.every((it) => Math.abs(it.opacity - v) < 0.01) ? "  ✓" : ""}`,
            cmd: `opacity-${Math.round(v * 100)}`,
            run: () => a.setOpacity(v, pics)
          }))
        }]
      : []),
    ...(one ? [] : [{ label: "Group", cmd: "group", run: () => a.group(items) }]),
    ...(a.inGroup(items) ? [{ label: "Ungroup", cmd: "ungroup", run: () => a.ungroup(items) }] : []),
    { label: one ? "Export as PNG…" : `Export ${items.length} as PNG…`, cmd: "export-selection", run: () => a.exportPng("selection") }
  ];
  const g = target.group;
  const folder: MenuEntry[] = [
    { label: `Select everything in “${g.name}”`, cmd: "select-folder", run: () => a.select(g.items) },
    { label: `Tidy “${g.name}” into rows`, disabled: g.mode === "auto", run: () => a.tidy(g) },
    { label: "Tidy and reset sizes", disabled: g.mode === "auto", run: () => a.tidy(g, true) }
  ];
  const studyPart: MenuEntry[] = study.length ? [...study, "-"] : [];
  return [...open, "-", ...studyPart, ...layer, "-", ...clip, "-", ...disk, "-", ...arrange, "-", ...folder];
}

function alignMenu(a: MenuActions): MenuEntry[] {
  const al = (label: string, edge: AlignEdge): MenuEntry => ({ label, cmd: `align-${edge}`, run: () => a.transformEach((xs) => alignItems(xs, edge)) });
  const push = (label: string, dir: PushDir): MenuEntry => ({ label, cmd: `push-${dir}`, run: () => a.transformEach((xs) => pushItems(xs, dir)) });
  return [
    push("Push left", "left"), push("Push right", "right"), push("Push up", "up"), push("Push down", "down"),
    "-",
    al("Align left edges", "left"), al("Align centers", "hcenter"), al("Align right edges", "right"),
    "-",
    al("Align top edges", "top"), al("Align middles", "vcenter"), al("Align bottom edges", "bottom"),
    "-",
    { label: "Distribute horizontally", cmd: "distribute-x", run: () => a.transformEach((xs) => distribute(xs, "x")) },
    { label: "Distribute vertically", cmd: "distribute-y", run: () => a.transformEach((xs) => distribute(xs, "y")) }
  ];
}

/** PureRef's keys (lib/keymap.ts): ⌥⌘ (Ctrl+Alt) with a letter or an arrow, ⌘P for Optimal. */
export function arrangeMenu(a: MenuActions): MenuEntry[] {
  const r = (label: string, mode: ArrangeMode): MenuEntry => ({ label, cmd: `arrange-${mode}`, run: () => a.arrangeBy(mode) });
  return [r("Optimal", "optimal"), r("By name", "name"), r("By path", "path"), r("By order", "order"), r("By addition", "addition"), r("Randomly", "random")];
}

export function normalizeMenu(a: MenuActions): MenuEntry[] {
  const n = (label: string, by: NormalizeBy): MenuEntry => ({ label, cmd: `normalize-${by}`, run: () => a.normalize(by) });
  const from = (label: string, v: NormalizeFrom): MenuEntry => ({ label: `${label}${a.normalizeFrom === v ? "  ✓" : ""}`, run: () => a.setNormalizeFrom(v) });
  return [
    from("From first", "first"), from("Average", "average"),
    "-",
    n("Height", "height"), n("Width", "width"), n("Size", "size"), n("Area", "area"), n("Scale", "scale")
  ];
}

/** Right-click on a folder's name or frame, or its row in the sidebar. The
 *  board folder itself ("") can't be renamed, moved or trashed from here. */
export function groupMenu(a: MenuActions, g: GroupNode): MenuEntry[] {
  const up = g.parent ? (g.parent.path.includes("/") ? g.parent.path.slice(0, g.parent.path.lastIndexOf("/")) : "") : null;
  const disk: MenuEntry[] = g.path
    ? [
        { label: "Rename folder…", run: () => a.renameFolder(g) },
        ...(g.parent && up !== null ? [{ label: `Move out of “${g.parent.name}”`, run: () => a.moveFolder(g, up) }] : []),
        { label: "Move folder to", submenu: folderTargets(a, g) }
      ]
    : [];
  return [
    { label: "Fit folder", run: () => a.fitGroup(g) },
    { label: g.collapsed ? "Expand folder" : "Collapse folder", disabled: !g.items.length && !g.children.length, run: () => a.toggleCollapse(g) },
    { label: g.children.length ? "Select everything in it, subfolders too" : "Select everything in it", disabled: !g.total, run: () => a.select(subtreeItems(a.board, g)) },
    { label: "Tidy into rows", disabled: g.mode === "auto" || !g.items.length, run: () => a.tidy(g) },
    { label: "Tidy and reset sizes", disabled: g.mode === "auto" || !g.items.length, run: () => a.tidy(g, true) },
    { label: "Arrange folder…", run: () => a.arrangeFolder(g) },
    "-",
    { label: finder(a.isMac), run: () => a.reveal(g.path) },
    { label: "Copy path", run: () => a.copyText(a.fullPath(g.path), "Path") },
    { label: g.path ? "Copy link" : "Copy board link", disabled: !a.canLink, run: () => a.copyLink(g.path) },
    "-",
    ...disk,
    { label: "New folder inside…", run: () => a.newFolder(g) },
    { label: "Import PureRef board here…", run: () => a.importPureRef(g.path) },
    ...(g.path ? [{ label: "Move folder to Trash…", run: () => a.trashFolder(g) }] : []),
    "-",
    { label: "Export folder as PNG…", disabled: (!g.items.length && !g.children.length) || !!g.collapsed, run: () => a.exportPng(g) }
  ];
}

/** Right-click on empty canvas. */
export function canvasMenu(a: MenuActions, at?: { x: number; y: number }): MenuEntry[] {
  const all = a.board.drawItems;
  const anyCollapsed = a.board.drawGroups.some((g) => g.collapsed);
  return [
    { label: "Add note here", cmd: "add-note", run: () => a.addNote(at) },
    { label: "Draw", cmd: "draw", run: a.draw },
    { label: "Save view…", cmd: "save-view", run: a.saveView },
    "-",
    { label: "Fit board", cmd: "fit", run: a.fitBoard },
    { label: "Select all", cmd: "select-all", disabled: !all.length, run: () => a.select(all) },
    { label: "Arrange board…", cmd: "arrange", disabled: !a.board.drawGroups.length, run: a.arrangeBoard },
    { label: "Spacing…", cmd: "spacing", run: a.spacing },
    { label: "Arrange all images", disabled: !all.length, submenu: arrangeMenu(a) },
    { label: "Normalize all images", disabled: !all.length, submenu: normalizeMenu(a) },
    { label: anyCollapsed ? "Expand all folders" : "Collapse all folders", cmd: anyCollapsed ? "expand-all" : "collapse-all", run: () => a.collapseAll(!anyCollapsed) },
    { label: a.canvasLocked ? "Unlock canvas" : "Lock canvas", cmd: "lock-canvas", run: a.toggleCanvasLock },
    "-",
    { label: a.grayAll ? "Show canvas in color" : "Grayscale canvas", cmd: "gray-all", run: a.toggleGrayAll },
    { label: "Pick a color", cmd: "pick-color", run: a.pickColor },
    { label: a.playing ? "Pause GIFs and videos" : "Play GIFs and videos", cmd: "play", run: a.togglePlay },
    { label: a.onTop ? "Stop keeping on top" : "Keep on top of other apps", cmd: "on-top", run: () => a.windowCommand("on-top") },
    { label: a.compact ? "Leave compact mode" : "Compact reference mode", cmd: "compact", run: () => a.windowCommand("compact") },
    "-",
    { label: "New folder…", cmd: "new-folder", run: () => a.newFolder({ path: "", name: a.board.rootName }) },
    { label: "Import PureRef board…", cmd: "import-pureref", run: () => a.importPureRef("") },
    { label: "Show board folder", cmd: "reveal-root", run: () => a.reveal("") },
    { label: "Copy board link", cmd: "copy-link", disabled: !a.canLink, run: () => a.copyLink("") },
    { label: "Rescan folder", cmd: "reload", run: a.rescan },
    "-",
    { label: "Export board as PNG…", cmd: "export-board", disabled: !all.length, run: () => a.exportPng("board") },
    { label: "New window", cmd: "new-window", run: a.newWindow }
  ];
}

export function bringToFront(board: Board, items: ItemNode[]) {
  let z = board.maxZ;
  for (const it of [...items].sort((x, y) => x.order - y.order)) it.z = ++z;
}

export function sendToBack(board: Board, items: ItemNode[]) {
  let z = Math.min(0, ...board.drawItems.map((it) => it.z)) - items.length;
  for (const it of [...items].sort((x, y) => x.order - y.order)) it.z = z++;
}

/** Back to the size images first get on the board, each keeping its center. */
export function resetSize(items: ItemNode[]) {
  for (const it of items) {
    const cx = it.x + it.w / 2;
    const cy = it.y + it.w / it.aspect / 2;
    it.w = ROW_H * it.aspect;
    it.x = cx - it.w / 2;
    it.y = cy - ROW_H / 2;
  }
}
