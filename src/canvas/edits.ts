import { type Board, type GroupNode, type ItemNode, layoutBoard, pinAll } from "../lib/board.js";

// Layout edits as before/after snapshots: what undo restores and what gets saved.

export type ItemState = Pick<ItemNode, "x" | "y" | "w" | "rot" | "fx" | "fy" | "z" | "crop" | "gray" | "aspect" | "opacity" | "locked">;
export type GroupState = Pick<GroupNode, "x" | "y" | "w" | "h" | "mode" | "pad" | "gap" | "sort">;

export interface Snapshot {
  items: Map<ItemNode, ItemState>;
  groups: Map<GroupNode, GroupState>;
}

export interface Change {
  before: Snapshot;
  after: Snapshot;
}

export function snapshot(items: Iterable<ItemNode>, groups: Iterable<GroupNode>): Snapshot {
  const s: Snapshot = { items: new Map(), groups: new Map() };
  for (const it of items) s.items.set(it, { x: it.x, y: it.y, w: it.w, rot: it.rot, fx: it.fx, fy: it.fy, z: it.z, crop: it.crop, gray: it.gray, aspect: it.aspect, opacity: it.opacity, locked: it.locked });
  for (const g of groups) s.groups.set(g, { x: g.x, y: g.y, w: g.w, h: g.h, mode: g.mode, pad: g.pad, gap: g.gap, sort: g.sort });
  return s;
}

export function applySnapshot(board: Board, s: Snapshot) {
  for (const [it, v] of s.items) Object.assign(it, v, { unplaced: false });
  for (const [g, v] of s.groups) Object.assign(g, v, { hasRec: true });
  layoutBoard(board);
}

/** Before-snapshot for editing these items: every image of each group that is
 *  about to switch to free placement comes along, so all of them get saved. */
export function beforeEdit(board: Board, items: ItemNode[]): Snapshot {
  const groups = new Set(items.map((it) => it.group));
  const all = new Set(items);
  for (const g of groups) if (g.mode === "auto") for (const it of g.items) all.add(it);
  pinAll(board);
  return snapshot(all, groups);
}

