import { type ItemNode, GAP } from "./board.js";
import { justify } from "./pack.js";

// Arranging a selection (context menu). Each edits positions in place; the
// scene wraps them in one undoable change. Images may come from several
// folders and stay in their own folder.

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

/** Reading order: rows top to bottom, then left to right. */
function readingOrder(items: ItemNode[], rowH: number) {
  return [...items].sort((a, b) => {
    const ra = Math.round((a.minY + a.maxY) / 2 / rowH);
    const rb = Math.round((b.minY + b.maxY) / 2 / rowH);
    return ra - rb || a.minX - b.minX;
  });
}

function setWorld(it: ItemNode, x: number, y: number, w: number) {
  it.w = w;
  it.x = x - it.group.x;
  it.y = y - it.group.y;
}

/** Tidy rows at the selection's top-left, all at about the same height. */
export function arrangeInRows(items: ItemNode[]) {
  if (items.length < 2) return;
  const h = median(items.map((it) => it.wh)) || 200;
  const x0 = Math.min(...items.map((it) => it.minX));
  const y0 = Math.min(...items.map((it) => it.minY));
  const ordered = readingOrder(items, h);
  const area = ordered.reduce((a, it) => a + it.aspect * h * h, 0);
  const widest = Math.max(...ordered.map((it) => it.aspect * h));
  const width = Math.max(widest, Math.sqrt(area * 1.6));
  const gap = Math.max(2, (h / 220) * GAP);
  const rows = justify(ordered.map((it) => it.aspect), width, h, gap);
  ordered.forEach((it, i) => {
    const r = rows.boxes[i];
    it.rot = 0;
    setWorld(it, x0 + r.x, y0 + r.y, r.w);
  });
}

/** Same height for every selected image, each keeping its center. */
export function matchSizes(items: ItemNode[]) {
  const h = median(items.map((it) => it.wh));
  if (!h) return;
  for (const it of items) {
    const cx = it.wx + it.ww / 2;
    const cy = it.wy + it.wh / 2;
    const w = h * it.aspect;
    setWorld(it, cx - w / 2, cy - h / 2, w);
  }
}

export type AlignEdge = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

function shift(it: ItemNode, dx: number, dy: number) {
  it.x += dx;
  it.y += dy;
  it.minX += dx;
  it.maxX += dx;
  it.minY += dy;
  it.maxY += dy;
}

/** Line up the selection's edges or centers (by their on-canvas bounds). */
export function alignItems(items: ItemNode[], edge: AlignEdge) {
  if (items.length < 2) return;
  const x0 = Math.min(...items.map((it) => it.minX));
  const x1 = Math.max(...items.map((it) => it.maxX));
  const y0 = Math.min(...items.map((it) => it.minY));
  const y1 = Math.max(...items.map((it) => it.maxY));
  for (const it of items) {
    switch (edge) {
      case "left": shift(it, x0 - it.minX, 0); break;
      case "right": shift(it, x1 - it.maxX, 0); break;
      case "hcenter": shift(it, (x0 + x1) / 2 - (it.minX + it.maxX) / 2, 0); break;
      case "top": shift(it, 0, y0 - it.minY); break;
      case "bottom": shift(it, 0, y1 - it.maxY); break;
      case "vcenter": shift(it, 0, (y0 + y1) / 2 - (it.minY + it.maxY) / 2); break;
    }
  }
}

export type PushDir = "left" | "right" | "up" | "down";

/** ⌘/Ctrl + arrow pushes the selection that way. */
export function pushKey(key: string): PushDir | null {
  switch (key) {
    case "ArrowLeft": return "left";
    case "ArrowRight": return "right";
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
  }
  return null;
}

/**
 * Push the selection against one side, PureRef style (⌘/Ctrl + arrow): each
 * image slides toward that edge of the selection until it meets another
 * image in its path, leaving a small gap. Rows and columns pack tight.
 */
export function pushItems(items: ItemNode[], dir: PushDir) {
  if (items.length < 2) return;
  const across = dir === "left" || dir === "right";
  // Work in a frame where "toward the edge" is always toward smaller numbers.
  const s = dir === "left" || dir === "up" ? 1 : -1;
  const lo = (it: ItemNode) => (across ? (s > 0 ? it.minX : -it.maxX) : s > 0 ? it.minY : -it.maxY);
  const hi = (it: ItemNode) => (across ? (s > 0 ? it.maxX : -it.minX) : s > 0 ? it.maxY : -it.minY);
  const inPath = (a: ItemNode, b: ItemNode) =>
    across ? a.minY < b.maxY && b.minY < a.maxY : a.minX < b.maxX && b.minX < a.maxX;
  const gap = Math.max(2, (median(items.map((it) => it.wh)) / 220) * GAP);
  const edge = Math.min(...items.map(lo));
  const placed: ItemNode[] = [];
  for (const it of [...items].sort((a, b) => lo(a) - lo(b))) {
    let at = edge;
    for (const p of placed) if (inPath(it, p)) at = Math.max(at, hi(p) + gap);
    const d = (at - lo(it)) * s;
    if (across) shift(it, d, 0);
    else shift(it, 0, d);
    placed.push(it);
  }
}

/** Even gaps between images, keeping the first and last where they are. */
export function distribute(items: ItemNode[], axis: "x" | "y") {
  if (items.length < 3) return;
  const lo = (it: ItemNode) => (axis === "x" ? it.minX : it.minY);
  const size = (it: ItemNode) => (axis === "x" ? it.maxX - it.minX : it.maxY - it.minY);
  const sorted = [...items].sort((a, b) => lo(a) + size(a) / 2 - (lo(b) + size(b) / 2));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const span = lo(last) + size(last) - lo(first);
  const total = sorted.reduce((a, it) => a + size(it), 0);
  const gap = (span - total) / (sorted.length - 1);
  let at = lo(first);
  for (const it of sorted) {
    const d = at - lo(it);
    if (axis === "x") shift(it, d, 0);
    else shift(it, 0, d);
    at += size(it) + gap;
  }
}

export type NormalizeBy = "height" | "width" | "area" | "longest";

/** Give every image the same height, width, area or longest side (the
 *  selection's median), each keeping its center. */
export function normalize(items: ItemNode[], by: NormalizeBy) {
  if (items.length < 2) return;
  const measure = (it: ItemNode) =>
    by === "height" ? it.wh : by === "width" ? it.ww : by === "area" ? it.ww * it.wh : Math.max(it.ww, it.wh);
  const target = median(items.map(measure));
  if (!target) return;
  for (const it of items) {
    const w =
      by === "height" ? target * it.aspect
      : by === "width" ? target
      : by === "area" ? Math.sqrt(target * it.aspect)
      : it.aspect >= 1 ? target : target * it.aspect;
    const cx = it.wx + it.ww / 2;
    const cy = it.wy + it.wh / 2;
    setWorld(it, cx - w / 2, cy - w / it.aspect / 2, w);
  }
}
