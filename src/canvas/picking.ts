import type { GroupNode, ItemNode } from "../lib/board";
import { selectionBounds } from "./overlay.js";
import { isAncestor } from "../lib/tree.js";

// Geometry for dragging: where a scale grows from, and which folder a drop lands in.

export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** The point a scale drag grows from: the corner opposite the handle. */
export function anchorFor(sel: ItemNode[], corner: string) {
  const ox = corner.includes("w") ? 1 : -1;
  const oy = corner.includes("n") ? 1 : -1;
  if (sel.length === 1) {
    const it = sel[0];
    const a = (it.rot * Math.PI) / 180;
    const lx = (ox * it.ww) / 2;
    const ly = (oy * it.wh) / 2;
    return { x: it.wx + it.ww / 2 + lx * Math.cos(a) - ly * Math.sin(a), y: it.wy + it.wh / 2 + lx * Math.sin(a) + ly * Math.cos(a) };
  }
  const b = selectionBounds(sel);
  return { x: ox > 0 ? b.x1 : b.x0, y: oy > 0 ? b.y1 : b.y0 };
}

/** The folder the dragged images would move into: the smallest frame under
 *  the pointer (as frames were when the drag began), unless that is their own.
 *  A folder that holds theirs never counts: its frame is all around them, so
 *  arranging inside a nested folder would keep offering to move files up. */
export function dropTargetAt(frames: Map<GroupNode, Rect>, items: ItemNode[], w: { x: number; y: number }): GroupNode | null {
  let hit: GroupNode | null = null;
  let area = Infinity;
  const holds = (g: GroupNode) => items.some((it) => isAncestor(g, it.group));
  for (const [g, r] of frames) {
    if (holds(g)) continue;
    if (w.x < r.x0 || w.x > r.x1 || w.y < r.y0 || w.y > r.y1) continue;
    const a = (r.x1 - r.x0) * (r.y1 - r.y0);
    if (a < area) {
      hit = g;
      area = a;
    }
  }
  return hit && items.some((it) => it.group !== hit) ? hit : null;
}

