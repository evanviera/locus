import type { Board, GroupNode, ItemNode } from "./board";
import { COLLAPSED_H, GROUP_GAP, LABEL, ROW_H, ownBounds } from "./board.js";
import { shelf, skyline } from "./pack.js";

// Folders inside folders. A folder's frame goes around its own images and
// around the frames of its subfolders, so the canvas shows the same nesting
// as the disk. Moving a folder moves everything inside it. Folders that
// arrive without a place are packed inside their parent (or, at the top
// level, below everything else), and Arrange packs each level in turn.

/** Space between subfolders inside a folder. */
export const NEST_GAP = 60;

type Pack = (sizes: { w: number; h: number }[], width: number, gap: number) => { boxes: { x: number; y: number }[] };

/** Parents, children and depth. `order` is in path order (parents first).
 *  The board folder's own group stays at the top level, beside the rest. */
export function linkTree(order: GroupNode[]) {
  const byPath = new Map(order.map((g) => [g.path, g]));
  for (const g of order) {
    g.children = [];
    g.parent = null;
  }
  for (const g of order) {
    if (!g.path) continue;
    for (let p = g.path; p.includes("/"); ) {
      p = p.slice(0, p.lastIndexOf("/"));
      const parent = byPath.get(p);
      if (parent) {
        g.parent = parent;
        parent.children.push(g);
        break;
      }
    }
    g.depth = g.parent ? g.parent.depth + 1 : 0;
  }
}

/** Every folder inside this one, at any depth (parents before children). */
/** Everything on the canvas in a folder and its subfolders (not what a collapsed folder hides). */
export function subtreeItems(board: Board, g: GroupNode): ItemNode[] {
  const inside = new Set([g, ...descendants(g)]);
  return board.drawItems.filter((it) => inside.has(it.group));
}

export function descendants(g: GroupNode): GroupNode[] {
  const out: GroupNode[] = [];
  const walk = (n: GroupNode) => {
    for (const c of n.children) {
      out.push(c);
      walk(c);
    }
  };
  walk(g);
  return out;
}

export function isAncestor(a: GroupNode, g: GroupNode): boolean {
  for (let p = g.parent; p; p = p.parent) if (p === a) return true;
  return false;
}

/** One frame: its own images and its subfolders' frames (already framed),
 *  plus padding, with the name strip on top. */
export function frameOne(g: GroupNode) {
  const own = ownBounds(g);
  let x0 = own?.x0 ?? Infinity, y0 = own?.y0 ?? Infinity, x1 = own?.x1 ?? -Infinity, y1 = own?.y1 ?? -Infinity;
  for (const c of g.children) {
    // A folded folder keeps its full width (a rolled-up bar), so nothing
    // around it needs to move and its name stays easy to find.
    if (c.pending || (c.hidden && !g.collapsed)) continue;
    x0 = Math.min(x0, c.wx - g.x);
    y0 = Math.min(y0, c.wy - g.y);
    x1 = Math.max(x1, c.wx + c.w - g.x);
    y1 = Math.max(y1, c.wy + c.h - g.y);
  }
  if (x0 === Infinity) {
    // An empty folder made this session: a drop zone.
    x0 = 0;
    y0 = 0;
    x1 = ROW_H * 1.6;
    y1 = ROW_H * 0.6;
  }
  g.lx = x0 - g.pad;
  g.ly = y0 - g.pad - LABEL;
  g.w = x1 - x0 + g.pad * 2;
  g.h = y1 - y0 + g.pad * 2 + LABEL;
  g.wx = g.x + g.lx;
  g.wy = g.y + g.ly;
  if (g.collapsed) g.h = COLLAPSED_H;
}

/** Frames for this folder and everything inside it, innermost first. */
export function frameSubtree(g: GroupNode) {
  const all = [g, ...descendants(g)];
  for (let i = all.length - 1; i >= 0; i -= 1) frameOne(all[i]);
}

/** Every frame on the board, innermost first. */
export function frameAll(board: Board) {
  const order = board.drawGroups;
  for (let i = order.length - 1; i >= 0; i -= 1) frameOne(order[i]);
}

/** Move a folder and everything inside it (origins and frames). */
export function shiftTree(g: GroupNode, dx: number, dy: number) {
  for (const n of [g, ...descendants(g)]) {
    n.x += dx;
    n.y += dy;
    n.wx += dx;
    n.wy += dy;
  }
}

const packer = (sizes: { w: number; h: number }[], gap: number) => {
  const widest = Math.max(...sizes.map((s) => s.w));
  const area = sizes.reduce((a, s) => a + (s.w + gap) * (s.h + gap), 0);
  return Math.max(widest, Math.sqrt(area * 1.6));
};

/** Pack a folder's own images (as one block) and its subfolders, each packed
 *  the same way first. Positions are local; move the result with shiftTree. */
export function packTree(g: GroupNode, pack: Pack = skyline, gap = NEST_GAP, order?: (a: GroupNode, b: GroupNode) => number) {
  const kids = order ? [...g.children].sort(order) : g.children;
  for (const c of kids) {
    packTree(c, pack, gap, order);
    frameSubtree(c);
  }
  const parts: { w: number; h: number; put: (x: number, y: number) => void }[] = [];
  const own = ownBounds(g);
  if (own && !g.collapsed) parts.push({ w: own.x1 - own.x0, h: own.y1 - own.y0, put: (x, y) => { g.x = x - own.x0; g.y = y - own.y0; } });
  for (const c of kids) {
    if (g.collapsed) break;
    parts.push({ w: c.w, h: c.h, put: (x, y) => shiftTree(c, x - c.wx, y - c.wy) });
  }
  if (!own || g.collapsed) {
    g.x = 0;
    g.y = 0;
  }
  if (!parts.length) return;
  const sizes = parts.map((p) => ({ w: p.w, h: p.h }));
  const boxes = pack(sizes, packer(sizes, gap), gap).boxes;
  parts.forEach((p, i) => p.put(boxes[i].x, boxes[i].y));
}

/** Place folders that have no stored place yet. A folder that is new along
 *  with everything inside it is packed as a unit; it goes inside its parent,
 *  below what is there, or at the top level below everything (on a fresh
 *  board, everything is packed into a screen-shaped block). */
export function placeFresh(board: Board) {
  const groups = board.drawGroups;
  const allFresh = new Map<GroupNode, boolean>();
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    allFresh.set(g, !g.hasRec && g.children.every((c) => allFresh.get(c)));
  }
  const roots = groups.filter((g) => allFresh.get(g) && !(g.parent && allFresh.get(g.parent)));
  // Partly new folders (a folder that gained images while its subfolders were
  // already placed): their own images need a spot too.
  const partial = groups.filter((g) => !g.hasRec && !allFresh.get(g) && g.items.length && !g.collapsed);
  if (!roots.length && !partial.length) return;
  for (const r of roots) {
    packTree(r);
    frameSubtree(r);
    r.pending = true;
  }
  frameAll(board);
  const byParent = new Map<GroupNode | null, GroupNode[]>();
  for (const r of roots) byParent.set(r.parent, [...(byParent.get(r.parent) ?? []), r]);
  for (const g of partial) if (!byParent.has(g)) byParent.set(g, []);
  // Innermost parents first, so their new size counts for the next level up.
  const parents = [...byParent.keys()].filter((p): p is GroupNode => !!p).sort((a, b) => b.depth - a.depth);
  for (const p of parents) {
    const kids = byParent.get(p)!;
    const parts: { w: number; h: number; put: (x: number, y: number) => void }[] = [];
    const own = !p.hasRec ? ownBounds(p) : null;
    // Bounds of what is already placed inside (subfolders only, for a partly new folder).
    const placedKids = p.children.filter((c) => !c.pending && !c.hidden);
    let x0 = p.wx + p.pad, y = p.wy + p.h;
    if (own && placedKids.length) {
      x0 = Math.min(...placedKids.map((c) => c.wx));
      y = Math.max(...placedKids.map((c) => c.wy + c.h)) + NEST_GAP;
      parts.push({ w: own.x1 - own.x0, h: own.y1 - own.y0, put: (x, yy) => { p.x = x - own.x0; p.y = yy - own.y0; } });
    } else {
      if (own) parts.push({ w: own.x1 - own.x0, h: own.y1 - own.y0, put: (x, yy) => { p.x = x - own.x0; p.y = yy - own.y0; } });
      y += NEST_GAP - p.pad;
    }
    for (const k of kids) parts.push({ w: k.w, h: k.h, put: (x, yy) => shiftTree(k, x - k.wx, yy - k.wy) });
    if (parts.length) {
      const sizes = parts.map((q) => ({ w: q.w, h: q.h }));
      const boxes = shelf(sizes, Math.max(p.w - p.pad * 2, ...sizes.map((q) => q.w)), NEST_GAP).boxes;
      parts.forEach((q, i) => q.put(x0 + boxes[i].x, y + boxes[i].y));
    }
    for (const k of kids) k.pending = false;
    for (let a: GroupNode | null = p; a; a = a.parent) frameOne(a);
  }
  const top = byParent.get(null) ?? [];
  for (const r of top) r.pending = false;
  if (!top.length) return;
  const placed = groups.filter((g) => !g.parent && !top.includes(g));
  const sizes = top.map((g) => ({ w: g.w, h: g.h }));
  const widest = Math.max(...sizes.map((q) => q.w));
  let ox = 0;
  let oy = 0;
  let width: number;
  if (placed.length) {
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const g of placed) {
      x0 = Math.min(x0, g.wx);
      x1 = Math.max(x1, g.wx + g.w);
      y1 = Math.max(y1, g.wy + g.h);
    }
    ox = x0;
    oy = y1 + GROUP_GAP;
    width = Math.max(x1 - x0, widest);
  } else {
    width = packer(sizes, GROUP_GAP);
  }
  const boxes = skyline(sizes, width, GROUP_GAP).boxes;
  top.forEach((g, i) => shiftTree(g, ox + boxes[i].x - g.wx, oy + boxes[i].y - g.wy));
}
