import type { Board, GroupNode, ItemNode } from "./board";
import { GROUP_GAP, boardBounds, layoutBoard } from "./board.js";
import { packFolders } from "./arrangeBoard.js";
import { skyline } from "./pack.js";

// Arranging a selection that spans folders respects the folders: each
// folder's images are arranged among themselves, inside their own frame.
// If a folder's frame then runs into a neighbour, the folders are packed
// again (in the order they sit), as Arrange does with nothing selected.

/** The selection split by the folder each image is in. */
export function splitByFolder(items: ItemNode[]): ItemNode[][] {
  const by = new Map<GroupNode, ItemNode[]>();
  for (const it of items) {
    const list = by.get(it.group);
    if (list) list.push(it);
    else by.set(it.group, [it]);
  }
  return [...by.values()];
}

type Box = { x0: number; y0: number; x1: number; y1: number };
const boxOf = (g: GroupNode): Box => ({ x0: g.wx, y0: g.wy, x1: g.wx + g.w, y1: g.wy + g.h });
const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Pairs of sibling frames that overlap, among the given folders and their ancestors. */
function overlaps(board: Board, folders: Set<GroupNode>): Set<string> {
  const out = new Set<string>();
  const seen = new Set<GroupNode>();
  for (const g of folders) {
    for (let n: GroupNode | null = g; n && !seen.has(n); n = n.parent) {
      seen.add(n);
      const sibs: GroupNode[] = n.parent ? n.parent.children : board.drawGroups.filter((x) => !x.parent);
      const a = boxOf(n);
      for (const s of sibs) if (s !== n && !s.hidden && hits(a, boxOf(s))) out.add([n.path, s.path].sort().join("\n"));
    }
  }
  return out;
}

const byPlace = (a: GroupNode, b: GroupNode) => a.wy - b.wy || a.wx - b.wx;

/** Run `fn` on each folder's share of the selection; re-pack folders only if
 *  a frame now runs into one it didn't before. True if folders moved. */
export function eachFolder(board: Board, items: ItemNode[], fn: (xs: ItemNode[]) => void): boolean {
  const parts = splitByFolder(items);
  if (parts.length < 2) {
    fn(items);
    return false;
  }
  const folders = new Set(parts.map((p) => p[0].group));
  const before = overlaps(board, folders);
  const anchor = boardBounds(board);
  for (const p of parts) fn(p);
  layoutBoard(board);
  const after = overlaps(board, folders);
  if ([...after].every((k) => before.has(k))) return false;
  packFolders(board, anchor, skyline, byPlace, GROUP_GAP);
  return true;
}
