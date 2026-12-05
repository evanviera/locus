import type { Board, ItemNode } from "../lib/board";

// Snapping while dragging images: the moving selection's edges and center
// line up with the edges and centers of other images on screen. Hold
// Cmd/Ctrl to drag without snapping.

export interface SnapTargets {
  xs: number[];
  ys: number[];
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Edges and centers of the images near the view that aren't moving. */
export function snapTargets(board: Board, moving: Set<ItemNode>, view: Box, limit = 4000): SnapTargets {
  const xs: number[] = [];
  const ys: number[] = [];
  const mx = (view.x1 - view.x0) * 0.5;
  const my = (view.y1 - view.y0) * 0.5;
  for (const it of board.drawItems) {
    if (moving.has(it)) continue;
    if (it.maxX < view.x0 - mx || it.minX > view.x1 + mx || it.maxY < view.y0 - my || it.minY > view.y1 + my) continue;
    xs.push(it.minX, (it.minX + it.maxX) / 2, it.maxX);
    ys.push(it.minY, (it.minY + it.maxY) / 2, it.maxY);
    if (xs.length > limit * 3) break;
  }
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  return { xs, ys };
}

/** The nearest target to `v` (sorted list), or null if none within `tol`. */
function nearest(list: number[], v: number, tol: number): number | null {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  let best: number | null = null;
  for (const i of [lo - 1, lo]) {
    const c = list[i];
    if (c === undefined || Math.abs(c - v) > tol) continue;
    if (best === null || Math.abs(c - v) < Math.abs(best - v)) best = c;
  }
  return best;
}

function axis(list: number[], lines: number[], tol: number) {
  let shift = 0;
  let found = false;
  for (const v of lines) {
    const c = nearest(list, v, tol);
    if (c === null) continue;
    if (!found || Math.abs(c - v) < Math.abs(shift)) shift = c - v;
    found = true;
  }
  if (!found) return { shift: 0, guides: [] as number[] };
  // Every line that now sits on a target gets a guide.
  const guides = lines.map((v) => v + shift).filter((v) => nearest(list, v, 0.01) !== null);
  return { shift, guides };
}

/** How far to nudge a box so it lines up, and the guide lines to show. */
export function snapBox(t: SnapTargets, b: Box, tol: number) {
  const x = axis(t.xs, [b.x0, (b.x0 + b.x1) / 2, b.x1], tol);
  const y = axis(t.ys, [b.y0, (b.y0 + b.y1) / 2, b.y1], tol);
  return { dx: x.shift, dy: y.shift, gx: x.guides, gy: y.guides };
}
