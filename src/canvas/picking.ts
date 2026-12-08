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


/** Where a dragged folder would move on disk: the smallest frame under the
 *  pointer outside the folder itself (none if that is where it already is);
 *  for a folder inside another, "top" (the board folder) when the pointer is
 *  outside every frame and outside its parent. */
export function folderDropAt(frames: Map<GroupNode, Rect>, g: GroupNode, w: { x: number; y: number }): GroupNode | "top" | null {
  let hit: GroupNode | null = null;
  let area = Infinity;
  for (const [f, r] of frames) {
    if (f === g || isAncestor(g, f)) continue;
    if (w.x < r.x0 || w.x > r.x1 || w.y < r.y0 || w.y > r.y1) continue;
    const a = (r.x1 - r.x0) * (r.y1 - r.y0);
    if (a < area) {
      hit = f;
      area = a;
    }
  }
  // The board folder's own frame stands for the board folder.
  if (hit && !hit.path) return g.parent ? "top" : null;
  if (hit) return hit === g.parent ? null : hit;
  return g.parent ? "top" : null;
}
