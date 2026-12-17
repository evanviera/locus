import { type Board, type GroupNode, type ItemNode, LABEL, matchesQuery } from "../lib/board.js";
import { justify, shelf } from "../lib/pack.js";

// Searching gathers what matches into one tidy arrangement and hides the
// rest. It is a view only: every result is drawn from a "ghost", a copy of
// the real canvas object (same crop, flip, gray and texture) with its own
// place. The real board, its layout records and the files on disk are never
// touched, so leaving the search shows the board exactly as it was. Ghosts
// are plain copies (not prototype chains) so the draw loop stays as fast as
// it is for the board; they are refreshed whenever the board changes.

/** Height of a row of results, in world units. */
const ROW = 240;
const GAP = 16;
const PAD = 28;
const CLUSTER_GAP = 90;

export interface SearchView {
  /** A stand-in board holding only the results, ready to draw and pick. */
  board: Board;
  /** The real objects found, in the order they are shown. */
  matches: ItemNode[];
  ghostOf: Map<ItemNode, ItemNode>;
  groupGhostOf: Map<GroupNode, GroupNode>;
}

// Ghosts are reused from one keystroke to the next (typing only moves them),
// so DOM tiles and labels made for them aren't rebuilt either. A ghost is
// copied from its real object again once the board has changed since.
interface Ghost<T> {
  g: T;
  v: number;
}
const itemGhosts = new WeakMap<ItemNode, Ghost<ItemNode>>();
const groupGhosts = new WeakMap<GroupNode, Ghost<GroupNode>>();
const realOf = new WeakMap<object, ItemNode | GroupNode>();
let version = 0;

/** The board changed (an edit, a rescan, learned sizes): ghosts copy it again. */
export function boardChanged() {
  version += 1;
}

function ghost<T extends ItemNode | GroupNode>(cache: WeakMap<T, Ghost<T>>, real: T): T {
  const rec = cache.get(real);
  if (!rec) {
    const g = { ...real };
    cache.set(real, { g, v: version });
    realOf.set(g, real);
    return g;
  }
  if (rec.v !== version) {
    Object.assign(rec.g, real);
    rec.v = version;
  }
  return rec.g;
}

/** The real object behind a ghost (anything else is returned as is). */
export function realObject<T extends ItemNode | GroupNode>(x: T): T {
  return (realOf.get(x) as T | undefined) ?? x;
}

/** Everything on the board (folded folders included) that matches. */
export function findMatches(board: Board, terms: string[]): ItemNode[] {
  const out: ItemNode[] = [];
  if (!terms.length) return out;
  for (const it of board.items.values()) if (matchesQuery(it, terms)) out.push(it);
  return out;
}

const shapeOf = (it: ItemNode) => (it.ww > 0 && it.wh > 0 ? it.ww / it.wh : it.aspect > 0 ? it.aspect : 1);

export function buildSearchView(board: Board, found: ItemNode[]): SearchView {
  // One cluster per folder, in folder order; results keep the folder's order.
  const byGroup = new Map<GroupNode, ItemNode[]>();
  for (const it of found) {
    const list = byGroup.get(it.group);
    if (list) list.push(it);
    else byGroup.set(it.group, [it]);
  }
  const rank = new Map<GroupNode, number>();
  board.drawGroups.forEach((g, i) => rank.set(g, i));
  const clusters = [...byGroup.entries()].sort((a, b) => (rank.get(a[0]) ?? 0) - (rank.get(b[0]) ?? 0));

  // Lay each folder's results out in justified rows, about as wide as tall.
  const laid = clusters.map(([g, items]) => {
    const aspects = items.map(shapeOf);
    const sum = aspects.reduce((a, b) => a + b, 0);
    let widest = 0;
    for (const a of aspects) widest = Math.max(widest, a);
    const width = Math.max(widest * ROW, Math.sqrt(sum * 1.6) * ROW, 360);
    const { boxes, height } = justify(aspects, width, ROW, GAP);
    let used = 0;
    for (const b of boxes) used = Math.max(used, b.x + b.w);
    return { g, items, boxes, w: Math.max(used, 200) + PAD * 2, h: LABEL + height + PAD * 2 };
  });

  // Then the folders side by side, wrapping so the whole result is roughly square.
  const area = laid.reduce((a, c) => a + (c.w + CLUSTER_GAP) * (c.h + CLUSTER_GAP), 0);
  const wrap = Math.max(Math.sqrt(area) * 1.5, ...laid.map((c) => c.w));
  const spots = shelf(laid.map((c) => ({ w: c.w, h: c.h })), wrap, CLUSTER_GAP).boxes;

  const items = new Map<string, ItemNode>();
  const groups = new Map<string, GroupNode>();
  const drawGroups: GroupNode[] = [];
  const drawItems: ItemNode[] = [];
  const matches: ItemNode[] = [];
  const shown = new Map<ItemNode, ItemNode>();
  const groupGhostOf = new Map<GroupNode, GroupNode>();

  laid.forEach((c, ci) => {
    const spot = spots[ci];
    const gg = ghost(groupGhosts, c.g);
    const ghosts: ItemNode[] = [];
    Object.assign(gg, {
      wx: spot.x, wy: spot.y, x: spot.x, y: spot.y, w: c.w, h: c.h, lx: 0, ly: 0,
      name: c.g.label || c.g.name || board.rootName, total: c.items.length, index: ci,
      items: ghosts, children: [], parent: null, depth: 0,
      hidden: false, folded: false, collapsed: false, pending: false
    });
    groups.set(c.g.path, gg);
    drawGroups.push(gg);
    groupGhostOf.set(c.g, gg);
    const ox = spot.x + PAD;
    const oy = spot.y + LABEL + PAD;
    c.items.forEach((it, i) => {
      const b = c.boxes[i];
      const gi = ghost(itemGhosts, it);
      const wx = ox + b.x;
      const wy = oy + b.y;
      gi.wx = wx;
      gi.wy = wy;
      gi.ww = b.w;
      gi.wh = b.h;
      gi.minX = wx;
      gi.minY = wy;
      gi.maxX = wx + b.w;
      gi.maxY = wy + b.h;
      gi.rot = 0;
      gi.opacity = 1;
      gi.order = drawItems.length;
      ghosts.push(gi);
      drawItems.push(gi);
      matches.push(it);
      items.set(it.key, gi);
      shown.set(it, gi);
    });
  });

  const view: Board = {
    rootName: board.rootName, groups, items, instances: new Map(), drawGroups, drawItems, maxZ: board.maxZ
  };
  return { board: view, matches, ghostOf: shown, groupGhostOf };
}
