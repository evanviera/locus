import { type Board, type GroupNode, type ItemNode, ROW_H, isFile } from "../lib/board.js";
import type { MenuEntry, MenuItem } from "./ContextMenu";

// The right-click menus: on images and files, on a folder group (its name or
// frame), and on empty canvas. Anything that changes files on disk asks first
// and can be undone (that lives in Session); these only wire the choices.

export interface MenuActions {
  isMac: boolean;
  board: Board;
  /** Full path on this computer for a board-relative path. */
  fullPath(path: string): string;
  zoomTo(it: ItemNode): void;
  view(it: ItemNode): void;
  openFile(it: ItemNode): void;
  reveal(path: string): void;
  copyImage(it: ItemNode): void;
  copyText(text: string, what: string): void;
  fitItems(items: ItemNode[]): void;
  fitGroup(g: GroupNode): void;
  fitBoard(): void;
  select(items: ItemNode[]): void;
  /** Change the selection's layout as one undoable edit. */
  transform(fn: (items: ItemNode[]) => void): void;
  arrange(): void;
  sameSize(): void;
  tidy(g: GroupNode): void;
  moveTo(items: ItemNode[], to: GroupNode, copy: boolean): void;
  intoNewFolder(items: ItemNode[]): void;
  newFolder(parent: { path: string; name: string }): void;
  renameFile(it: ItemNode): void;
  renameFolder(g: GroupNode): void;
  rescan(): void;
  arrangeBoard(): void;
  arrangeFolder(g: GroupNode): void;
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

/** Right-click on an image or file tile. `items` is the selection (it includes `target`). */
export function itemMenu(a: MenuActions, target: ItemNode, items: ItemNode[]): MenuEntry[] {
  const one = items.length === 1;
  const file = isFile(target);
  const what = one ? "" : ` ${items.length} files`;
  const open: MenuEntry[] = !one
    ? [{ label: `Fit ${items.length} selected`, hint: "F", run: () => a.fitItems(items) }]
    : file
      ? [{ label: "Open", hint: "↩", run: () => a.openFile(target) }]
      : [
          { label: "Zoom to image", hint: "Double-click", run: () => a.zoomTo(target) },
          { label: "View full size", hint: "↩", run: () => a.view(target) },
          { label: "Open in default app", run: () => a.openFile(target) }
        ];
  const clip: MenuEntry[] = [
    ...(one && !file ? [{ label: "Copy image", hint: `${MOD(a.isMac)}C`, run: () => a.copyImage(target) }] : []),
    {
      label: one ? "Copy path" : `Copy ${items.length} paths`,
      run: () => a.copyText(items.map((it) => a.fullPath(it.path)).join("\n"), one ? "Path" : "Paths")
    },
    { label: finder(a.isMac), run: () => a.reveal(target.path) },
    { label: "Rename…", disabled: !one, run: () => a.renameFile(target) }
  ];
  const disk: MenuEntry[] = [
    { label: `Move${what} to`, submenu: folderList(a, items, false) },
    { label: `Copy${what} to`, submenu: folderList(a, items, true) },
    { label: one ? "Put in a new folder…" : `Put ${items.length} files in a new folder…`, run: () => a.intoNewFolder(items) }
  ];
  const transform: MenuItem = {
    label: "Rotate and flip",
    submenu: [
      { label: "Rotate 90° right", run: () => a.transform((xs) => xs.forEach((it) => (it.rot = turn(it.rot + 90)))) },
      { label: "Rotate 90° left", run: () => a.transform((xs) => xs.forEach((it) => (it.rot = turn(it.rot - 90)))) },
      "-",
      { label: "Flip horizontal", hint: "H", run: () => a.transform((xs) => xs.forEach((it) => (it.fx = !it.fx))) },
      { label: "Flip vertical", hint: "V", run: () => a.transform((xs) => xs.forEach((it) => (it.fy = !it.fy))) },
      "-",
      { label: "Reset rotation and flip", hint: "R", run: () => a.transform((xs) => xs.forEach((it) => { it.rot = 0; it.fx = false; it.fy = false; })) }
    ]
  };
  const arrange: MenuEntry[] = [
    { label: "Bring to front", hint: "]", run: () => a.transform((xs) => bringToFront(a.board, xs)) },
    { label: "Send to back", hint: "[", run: () => a.transform((xs) => sendToBack(a.board, xs)) },
    transform,
    { label: one ? "Reset size" : "Reset sizes", run: () => a.transform(resetSize) },
    ...(one
      ? []
      : [
          { label: "Arrange in rows", hint: "A", run: a.arrange },
          { label: "Make the same size", run: a.sameSize }
        ])
  ];
  const g = target.group;
  const folder: MenuEntry[] = [
    { label: `Select everything in “${g.name}”`, run: () => a.select(g.items) },
    { label: `Tidy “${g.name}” into rows`, disabled: g.mode === "auto", run: () => a.tidy(g) }
  ];
  return [...open, "-", ...clip, "-", ...disk, "-", ...arrange, "-", ...folder];
}

/** Right-click on a folder's name or frame. */
export function groupMenu(a: MenuActions, g: GroupNode): MenuEntry[] {
  return [
    { label: "Fit folder", run: () => a.fitGroup(g) },
    { label: "Select everything in it", run: () => a.select(g.items) },
    { label: "Tidy into rows", disabled: g.mode === "auto", run: () => a.tidy(g) },
    { label: "Arrange folder…", run: () => a.arrangeFolder(g) },
    "-",
    { label: finder(a.isMac), run: () => a.reveal(g.path) },
    { label: "Copy path", run: () => a.copyText(a.fullPath(g.path), "Path") },
    { label: "Rename folder…", disabled: !g.path, run: () => a.renameFolder(g) },
    { label: "New folder inside…", run: () => a.newFolder(g) }
  ];
}

/** Right-click on empty canvas. */
export function canvasMenu(a: MenuActions): MenuEntry[] {
  const all = a.board.drawItems;
  return [
    { label: "Fit board", hint: `${MOD(a.isMac)}0`, run: a.fitBoard },
    { label: "Select all", hint: `${MOD(a.isMac)}A`, disabled: !all.length, run: () => a.select(all) },
    { label: "Arrange board…", disabled: !a.board.drawGroups.length, run: a.arrangeBoard },
    "-",
    { label: "New folder…", run: () => a.newFolder({ path: "", name: a.board.rootName }) },
    { label: "Show board folder", run: () => a.reveal("") },
    { label: "Rescan folder", hint: `${MOD(a.isMac)}R`, run: a.rescan }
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
