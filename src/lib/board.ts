import type { Crop, GroupMode, GroupRec, ImageEntry, InstanceRec, ItemRec, MergedLayout, ScanResult } from "../types";
import { justify, shelf } from "./pack.js";
import { frameAll, frameOne, linkTree, placeFresh } from "./tree.js";
import { cropRatio, validCrop } from "./crop.js";

// The board model: one group per folder that holds files (or holds folders
// that do), all on one infinite canvas. Folders nest as they do on disk: a
// folder's frame is drawn around its own images and around its subfolders'
// frames, and moving a folder moves everything inside it (see tree.ts). The
// board folder's own loose files are a group of their own at the top level.
// Images live anywhere: a group's frame is drawn around wherever they are. Item positions are
// stored relative to the group's origin, so dragging a group moves its images
// and a folder moved on disk keeps its arrangement.
//
// A group the person hasn't touched is "auto": its images sit in tidy rows
// that reflow as image shapes arrive. Touching anything inside makes it
// "free" (every image keeps the spot it was given), and Tidy goes back.

/** The folder name sits in this strip above the group's frame. Tall enough
 *  that names fit in it at working zoom; further out they shrink with the
 *  board (overlay.ts), so they never cover pictures. Personal: Preferences
 *  › Folders sets it (lib/display.ts); importers see the new value. */
export let LABEL = 60;
/** Defaults for a group's padding (frame to images) and gap between images. */
export const PAD = 16;
export const GAP = 10;
export const ROW_H = 220;
export const GROUP_GAP = 140;
/** Tiles for files that aren't pictures: a page-like card. */
export const FILE_ASPECT = 0.8;

/** How images in a tidy (auto) group are ordered. */
export const ITEM_SORTS = ["name", "date", "size", "type", "shape"] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

export interface ItemNode {
  /** Unique on the board: the file's path for its own record, the instance
   *  id for an extra instance. Maps, selection and snapshots use this. */
  key: string;
  /** Path of the source file (shared by every instance of it). */
  path: string;
  /** Set on extra instances: the id their record is stored under. */
  inst?: string;
  img: ImageEntry;
  kind: "image" | "file";
  group: GroupNode;
  /** Shape of what is shown (the crop, if any). */
  aspect: number;
  /** Shape of the whole image. */
  base: number;
  crop: Crop | null;
  gray: boolean;
  source?: string;
  opacity: number;
  locked: boolean;
  /** Position relative to the group origin (top-left of the image) and width. */
  x: number;
  y: number;
  w: number;
  rot: number;
  fx: boolean;
  fy: boolean;
  z: number;
  /** Needs a spot in a free group (new file, or moved here on disk). */
  unplaced: boolean;
  /** World geometry, recomputed by `layoutBoard`. */
  wx: number;
  wy: number;
  ww: number;
  wh: number;
  /** Axis-aligned bounds of the rotated image, for culling and hit tests. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  isNew: boolean;
  /** Placed by the app (not by a person) during the last layout; saved so teammates agree. */
  autoPlaced?: boolean;
  /** Index in the draw order. */
  order: number;
}

export interface GroupNode {
  path: string;
  /** Folder name ("Boy"). */
  name: string;
  /** Path shown on the canvas ("Characters / Heroes / Boy"). */
  label: string;
  items: ItemNode[];
  /** Position in folder order, for alternating shades. */
  index: number;
  mode: GroupMode;
  /** Has a stored place on the canvas (or was pinned this session). */
  hasRec: boolean;
  /** Origin of the group's contents in world space. */
  x: number;
  y: number;
  /** Frame size, and the frame's offset from the origin. */
  w: number;
  h: number;
  lx: number;
  ly: number;
  /** Frame top-left in world space. */
  wx: number;
  wy: number;
  /** Files in this folder and every folder inside it. */
  total: number;
  autoPlaced?: boolean;
  /** Width an auto group keeps for this session, so learning image shapes or
   *  a rescan reflows rows inside it instead of reshaping it. */
  keepW?: number;
  /** Space between the frame and the images, between images, and image order. */
  pad: number;
  gap: number;
  sort: ItemSort;
  /** Folded to its name (personal): its images aren't drawn. */
  collapsed?: boolean;
  /** The folder this one is in (null at the top level), and its subfolders. */
  parent: GroupNode | null;
  children: GroupNode[];
  depth: number;
  /** Inside a folded folder: nothing of it is drawn. */
  hidden?: boolean;
  /** Folded itself or inside a folded folder: its images aren't drawn. */
  folded?: boolean;
  /** Being placed by `placeFresh`: left out of its parent's frame for now. */
  pending?: boolean;
}

/** Height of a collapsed folder: its name strip and a thin frame. */
export let COLLAPSED_H = LABEL + 28;

export function setLabelHeight(h: number) {
  LABEL = h;
  COLLAPSED_H = h + 28;
}

export interface Board {
  rootName: string;
  groups: Map<string, GroupNode>;
  /** Every canvas object by `key`. */
  items: Map<string, ItemNode>;
  /** Extra instances by source path. */
  instances: Map<string, ItemNode[]>;
  /** Groups in folder order, then items in paint order. */
  drawGroups: GroupNode[];
  drawItems: ItemNode[];
  maxZ: number;
}

const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export const isFile = (it: ItemNode) => it.kind === "file";
export const isInstance = (it: ItemNode) => !!it.inst;

/** Every canvas object showing this file: its own item, then its instances. */
export function nodesOf(board: Board, path: string): ItemNode[] {
  const own = board.items.get(path);
  return [...(own ? [own] : []), ...(board.instances.get(path) ?? [])];
}

/** The file's own item for a canvas object (itself unless it is an instance). */
export const sourceOf = (board: Board, it: ItemNode): ItemNode => (it.inst ? board.items.get(it.path) ?? it : it);

/** Distinct source files behind some canvas objects (for disk operations). */
export function sourcesOf(board: Board, items: ItemNode[]): ItemNode[] {
  return [...new Set(items.map((it) => sourceOf(board, it)))];
}

/** A canvas object for one file, from its stored record (if any). */
export function makeNode(img: ImageEntry, g: GroupNode, rec: ItemRec | undefined, key: string, learned = 0): ItemNode {
  const kind = img.kind === "file" ? "file" : "image";
  let base = FILE_ASPECT;
  if (kind === "image") {
    const iw = img.width || rec?.iw || learned || 1;
    const ih = img.height || rec?.ih || 1;
    base = iw / ih;
  }
  const crop = kind === "image" ? validCrop(rec?.crop) : null;
  const aspect = base * cropRatio(crop);
  const placed = rec && rec.x !== undefined && rec.y !== undefined && !rec.moved;
  return {
    key, path: img.path, img, kind, group: g, aspect, base, crop,
    gray: kind === "image" && !!rec?.gray, source: rec?.source,
    opacity: typeof rec?.opacity === "number" ? Math.min(1, Math.max(0.1, rec.opacity)) : 1,
    locked: !!rec?.locked,
    x: placed ? rec!.x! : 0,
    y: placed ? rec!.y! : 0,
    w: rec?.w ?? ROW_H * aspect,
    rot: rec?.rot ?? 0, fx: rec?.fx ?? false, fy: rec?.fy ?? false, z: rec?.z ?? 0,
    unplaced: !placed,
    wx: 0, wy: 0, ww: 0, wh: 0, minX: 0, minY: 0, maxX: 0, maxY: 0,
    isNew: false,
    order: 0
  };
}

/** Add an extra instance to the board (from its record). */
export function addInstance(board: Board, id: string, rec: InstanceRec): ItemNode | null {
  const own = rec.src ? board.items.get(rec.src) : undefined;
  if (!own || own.kind !== "image") return null;
  const node = makeNode(own.img, own.group, rec, id);
  node.inst = id;
  node.base = own.base;
  node.aspect = own.base * cropRatio(node.crop);
  if (rec.w === undefined) node.w = ROW_H * node.aspect;
  own.group.items.push(node);
  board.items.set(id, node);
  const list = board.instances.get(own.path) ?? [];
  list.push(node);
  board.instances.set(own.path, list);
  return node;
}

/** Take an extra instance off the board. */
export function removeInstance(board: Board, node: ItemNode) {
  if (!node.inst) return;
  board.items.delete(node.key);
  node.group.items = node.group.items.filter((x) => x !== node);
  const list = (board.instances.get(node.path) ?? []).filter((x) => x !== node);
  if (list.length) board.instances.set(node.path, list);
  else board.instances.delete(node.path);
}

/** `prev` is the board being replaced (after a rescan): image shapes learned
 *  from downloads and the widths of auto groups carry over, so nothing jumps.
 *  `keepEmpty` lists folders to show even without files (made this session). */
export function buildBoard(
  scan: ScanResult,
  layout: MergedLayout,
  seen: Set<string> | null,
  prev?: Board,
  keepEmpty: Set<string> = new Set(),
  collapsed: Set<string> = new Set()
): Board {
  const rootName = scan.folders.find((f) => f.path === "")?.name || scan.root.split(/[\\/]/).pop() || "Board";
  const known = new Set(scan.folders.map((f) => f.path));
  const groups = new Map<string, GroupNode>();
  const ensure = (path: string): GroupNode => {
    let g = groups.get(path);
    if (!g) {
      g = {
        path, name: path ? path.split("/").pop()! : rootName, label: path ? path.split("/").join("  /  ") : rootName,
        items: [], index: 0, mode: "auto", hasRec: false,
        x: 0, y: 0, w: 0, h: 0, lx: 0, ly: 0, wx: 0, wy: 0, total: 0,
        pad: PAD, gap: GAP, sort: "name", parent: null, children: [], depth: 0
      };
      groups.set(path, g);
    }
    return g;
  };
  for (const p of keepEmpty) if (known.has(p)) ensure(p);

  const items = new Map<string, ItemNode>();
  let maxZ = 0;
  for (const img of scan.images) {
    const g = ensure(img.folder ?? parentOf(img.path));
    const before = prev?.items.get(img.path);
    // A shape learned from a download carries over a rescan.
    const learned = !img.width && before && before.base !== 1 ? before.base : 0;
    const item = makeNode(img, g, layout.items[img.path], img.path, learned);
    item.isNew = seen !== null && !seen.has(img.path);
    maxZ = Math.max(maxZ, item.z);
    g.items.push(item);
    items.set(img.path, item);
  }
  // Folders that hold only folders still get a frame, so nesting shows.
  for (const p of [...groups.keys()]) {
    for (let q = parentOf(p); p && q; q = parentOf(q)) ensure(q);
  }
  const board: Board = { rootName, groups, items, instances: new Map(), drawGroups: [], drawItems: [], maxZ };
  for (const [id, rec] of Object.entries(layout.instances ?? {})) {
    if (rec.gone) continue;
    const node = addInstance(board, id, rec);
    if (node) maxZ = Math.max(maxZ, node.z);
  }

  for (const [path, rec] of Object.entries(layout.groups)) {
    const g = groups.get(path);
    if (!g) continue;
    g.mode = rec.mode === "free" ? "free" : "auto";
    const r = rec as GroupRec;
    if (typeof r.pad === "number" && r.pad >= 0 && r.pad <= 400) g.pad = r.pad;
    if (typeof r.gap === "number" && r.gap >= 0 && r.gap <= 400) g.gap = r.gap;
    if (r.sort && (ITEM_SORTS as readonly string[]).includes(r.sort)) g.sort = r.sort as ItemSort;
    if ((rec as GroupRec).canvas !== 2) continue; // nested layout from 0.1: keep only the mode
    g.x = rec.x;
    g.y = rec.y;
    g.w = rec.w;
    g.h = rec.h;
    g.hasRec = true;
  }
  if (prev) {
    for (const g of groups.values()) {
      const old = prev.groups.get(g.path);
      if (old && !g.hasRec && old.w > 0) g.keepW = old.w;
    }
  }
  const order = [...groups.values()].sort((a, b) => (a.path === "" ? -1 : b.path === "" ? 1 : a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" })));
  order.forEach((g, i) => {
    g.index = i;
    g.total = g.items.length;
  });
  board.groups = new Map(order.map((g) => [g.path, g]));
  linkTree(order);
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const g = order[i];
    g.total = g.items.length + g.children.reduce((n, c) => n + c.total, 0);
  }
  for (const g of order) g.collapsed = collapsed.has(g.path) && (g.items.length > 0 || g.children.length > 0);
  board.drawGroups = order;
  board.maxZ = maxZ;
  layoutBoard(board);
  return board;
}

/** Content width for an auto group laid out for the first time: roughly
 *  square, but never so narrow that a handful of images stack in a column. */
function naturalWidth(g: GroupNode): number {
  let area = 0;
  let row = 0;
  for (const it of g.items) {
    area += it.aspect * ROW_H * ROW_H * 1.15;
    row += it.aspect * ROW_H + g.gap;
  }
  return Math.max(Math.sqrt(area * 1.4), Math.min(row, ROW_H * 3), ROW_H);
}

export function extent(it: ItemNode) {
  const h = it.w / it.aspect;
  const a = (it.rot * Math.PI) / 180;
  const ex = (Math.abs(Math.cos(a)) * it.w + Math.abs(Math.sin(a)) * h) / 2;
  const ey = (Math.abs(Math.sin(a)) * it.w + Math.abs(Math.cos(a)) * h) / 2;
  return { cx: it.x + it.w / 2, cy: it.y + h / 2, ex, ey };
}

/** Lay out a group's contents (relative to its origin) and size its frame. */
function sizeGroup(g: GroupNode) {
  if (g.mode === "auto") {
    const cw = g.hasRec && g.w > 0 ? Math.max(ROW_H, g.w - g.pad * 2) : g.keepW ? Math.max(ROW_H, g.keepW - g.pad * 2) : naturalWidth(g);
    g.items.sort(itemOrder(g.sort));
    const rows = justify(g.items.map((it) => it.aspect), cw, ROW_H, g.gap);
    g.items.forEach((it, i) => {
      const r = rows.boxes[i];
      it.x = r.x;
      it.y = r.y;
      it.w = r.w;
      it.unplaced = false;
    });
  } else {
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const it of g.items) {
      if (it.unplaced) continue;
      const e = extent(it);
      maxY = Math.max(maxY, e.cy + e.ey);
      minX = Math.min(minX, e.cx - e.ex);
      maxX = Math.max(maxX, e.cx + e.ex);
    }
    const unplaced = g.items.filter((it) => it.unplaced);
    if (unplaced.length) {
      const any = maxY > -Infinity;
      const x0 = any ? minX : 0;
      const width = any ? Math.max(maxX - minX, ROW_H * 3) : naturalWidth(g);
      const startY = any ? maxY + Math.max(g.gap, GAP) * 3 : 0;
      const rows = justify(unplaced.map((it) => it.aspect), width, ROW_H, g.gap, false);
      unplaced.forEach((it, i) => {
        const r = rows.boxes[i];
        it.x = x0 + r.x;
        it.y = startY + r.y;
        it.w = r.w;
        it.unplaced = false;
        it.autoPlaced = true;
      });
    }
  }
}

/** Own images' extent relative to the group origin, or null if it has none. */
export function ownBounds(g: GroupNode): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of g.items) {
    const e = extent(it);
    x0 = Math.min(x0, e.cx - e.ex);
    x1 = Math.max(x1, e.cx + e.ex);
    y0 = Math.min(y0, e.cy - e.ey);
    y1 = Math.max(y1, e.cy + e.ey);
  }
  return x0 === Infinity ? null : { x0, y0, x1, y1 };
}

export function placeItemWorld(it: ItemNode) {
  const g = it.group;
  it.wx = g.x + it.x;
  it.wy = g.y + it.y;
  it.ww = it.w;
  it.wh = it.w / it.aspect;
  const cx = it.wx + it.ww / 2;
  const cy = it.wy + it.wh / 2;
  const a = (it.rot * Math.PI) / 180;
  const ex = (Math.abs(Math.cos(a)) * it.ww + Math.abs(Math.sin(a)) * it.wh) / 2;
  const ey = (Math.abs(Math.sin(a)) * it.ww + Math.abs(Math.cos(a)) * it.wh) / 2;
  it.minX = cx - ex;
  it.maxX = cx + ex;
  it.minY = cy - ey;
  it.maxY = cy + ey;
}

function placeGroupWorld(g: GroupNode) {
  for (const it of g.items) placeItemWorld(it);
}

/** Recompute every group and every world position. O(images); about a
 *  millisecond for a few thousand. */
export function layoutBoard(board: Board) {
  for (const g of board.drawGroups) {
    g.hidden = g.parent ? !!g.parent.folded : false;
    g.folded = !!g.collapsed || g.hidden;
    sizeGroup(g);
  }
  placeFresh(board);
  frameAll(board);
  const all: ItemNode[] = [];
  for (const g of board.drawGroups) {
    placeGroupWorld(g);
    if (!g.folded) for (const it of g.items) all.push(it);
  }
  // Stable: equal z keeps folder order.
  all.sort((a, b) => a.z - b.z);
  all.forEach((it, i) => (it.order = i));
  board.drawItems = all;
  board.maxZ = all.length ? all[all.length - 1].z : 0;
}

/** Cheap update for one group while dragging: world positions, then its
 *  frame and the frames of the folders it is in. */
export function layoutGroup(g: GroupNode) {
  placeGroupWorld(g);
  for (let a: GroupNode | null = g; a; a = a.parent) frameOne(a);
}

/** Give every group a stored place, so nothing moves on its own once the
 *  person starts arranging. Returns the groups that were newly pinned. */
export function pinAll(board: Board): GroupNode[] {
  const out: GroupNode[] = [];
  for (const g of board.drawGroups) {
    if (g.hasRec) continue;
    g.hasRec = true;
    g.autoPlaced = true;
    out.push(g);
  }
  return out;
}

export function groupRec(g: GroupNode): GroupRec {
  const rec: GroupRec = { x: round(g.x), y: round(g.y), w: round(g.w), h: round(g.h), mode: g.mode, canvas: 2 };
  if (g.pad !== PAD) rec.pad = g.pad;
  if (g.gap !== GAP) rec.gap = g.gap;
  if (g.sort !== "name") rec.sort = g.sort;
  return rec;
}

export function itemRec(it: ItemNode): ItemRec {
  const rec: ItemRec = {
    x: round(it.x), y: round(it.y), w: round(it.w),
    rot: round(it.rot), fx: it.fx, fy: it.fy, z: it.z,
    name: it.img.name, size: it.img.size, fileId: it.img.fileId,
    iw: it.img.width || undefined, ih: it.img.height || undefined
  };
  if (it.crop) rec.crop = it.crop.map((v) => Math.round(v * 1e5) / 1e5) as Crop;
  if (it.gray) rec.gray = true;
  if (it.source) rec.source = it.source;
  if (it.opacity < 1) rec.opacity = Math.round(it.opacity * 100) / 100;
  if (it.locked) rec.locked = true;
  return rec;
}

/** The stored record of an extra instance. */
export function instanceRec(it: ItemNode): InstanceRec {
  return { ...itemRec(it), src: it.path };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Switch an auto group to free, keeping everything exactly where it is.
 *  Returns true if it changed (its images then all need records). */
export function freeze(g: GroupNode): boolean {
  if (g.mode === "free") return false;
  g.mode = "free";
  g.hasRec = true;
  return true;
}

const byName = (a: ItemNode, b: ItemNode) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" });

/** Order of images in tidy rows. Ties fall back to the name, so it is stable. */
export function itemOrder(sort: ItemSort): (a: ItemNode, b: ItemNode) => number {
  switch (sort) {
    case "date": return (a, b) => b.img.mtime - a.img.mtime || byName(a, b);
    case "size": return (a, b) => b.img.size - a.img.size || byName(a, b);
    case "type": return (a, b) => a.kind.localeCompare(b.kind) || a.img.ext.localeCompare(b.img.ext) || byName(a, b);
    case "shape": return (a, b) => b.aspect - a.aspect || byName(a, b);
    default: return byName;
  }
}

/** Tidy rows in the group's sort order, each image keeping the size it was
 *  given (scaled-up references stay big). Straightens rotations; flips stay.
 *  With `resetSizes`, back to automatic rows of one height instead. */
export function tidy(g: GroupNode, resetSizes = false) {
  g.hasRec = true;
  for (const it of g.items) {
    it.rot = 0;
    it.z = 0;
    if (resetSizes) {
      it.fx = false;
      it.fy = false;
    }
  }
  if (resetSizes || g.mode === "auto") {
    g.mode = "auto";
    return;
  }
  const items = [...g.items].sort(itemOrder(g.sort));
  const sizes = items.map((it) => ({ w: it.w, h: it.w / it.aspect }));
  const old = ownBounds(g);
  const widest = Math.max(0, ...sizes.map((s) => s.w));
  const area = sizes.reduce((a, s) => a + (s.w + g.gap) * (s.h + g.gap), 0);
  // About as wide as the folder was, but never a single tall column.
  const width = Math.max(widest, Math.min(old ? old.x1 - old.x0 : Infinity, Math.sqrt(area * 2.2)), Math.sqrt(area));
  const boxes = shelf(sizes, width, g.gap).boxes;
  const x0 = old?.x0 ?? 0;
  const y0 = old?.y0 ?? 0;
  items.forEach((it, i) => {
    it.x = x0 + boxes[i].x;
    it.y = y0 + boxes[i].y;
    it.unplaced = false;
  });
  g.mode = "free";
}

const contains = (g: GroupNode, x: number, y: number) => x >= g.wx && x <= g.wx + g.w && y >= g.wy && y <= g.wy + g.h;

/** The smallest group frame under the point (frames can overlap). */
export function groupAt(board: Board, x: number, y: number): GroupNode | null {
  let hit: GroupNode | null = null;
  for (const g of board.drawGroups) {
    if (!g.hidden && contains(g, x, y) && (!hit || g.w * g.h < hit.w * hit.h)) hit = g;
  }
  return hit;
}

/** A group whose name strip (or frame edge) is under the point: grabbing it
 *  moves the group. The strip sits above the frame; the frame's top padding
 *  counts too, so a group with no visible label can still be grabbed. */
export function headerAt(board: Board, x: number, y: number): GroupNode | null {
  let hit: GroupNode | null = null;
  for (const g of board.drawGroups) {
    if (!g.hidden && x >= g.wx && x <= g.wx + g.w && y >= g.wy && y <= g.wy + (g.collapsed ? g.h : LABEL + g.pad) && (!hit || g.w * g.h < hit.w * hit.h)) hit = g;
  }
  return hit;
}

export function pointInItem(it: ItemNode, x: number, y: number): boolean {
  if (x < it.minX || x > it.maxX || y < it.minY || y > it.maxY) return false;
  if (!it.rot) return true;
  const cx = it.wx + it.ww / 2;
  const cy = it.wy + it.wh / 2;
  const a = (-it.rot * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= it.ww / 2 && Math.abs(ly) <= it.wh / 2;
}

export function itemAt(board: Board, x: number, y: number): ItemNode | null {
  for (let i = board.drawItems.length - 1; i >= 0; i -= 1) {
    const it = board.drawItems[i];
    if (pointInItem(it, x, y)) return it;
  }
  return null;
}

export function boardBounds(board: Board) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of board.drawGroups) {
    if (g.hidden) continue;
    x0 = Math.min(x0, g.wx);
    y0 = Math.min(y0, g.wy);
    x1 = Math.max(x1, g.wx + g.w);
    y1 = Math.max(y1, g.wy + g.h);
  }
  if (x0 === Infinity) return { x: 0, y: 0, w: 1000, h: 600 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function matchesQuery(it: ItemNode, terms: string[]): boolean {
  if (!terms.length) return true;
  const shape = it.kind === "file" ? "file" : `${it.img.width}x${it.img.height} ${it.img.width >= it.img.height ? "landscape" : "portrait"}`;
  const hay = `${it.path} ${it.img.ext} ${shape}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}
