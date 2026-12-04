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
