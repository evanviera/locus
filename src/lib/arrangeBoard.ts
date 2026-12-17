import { type Board, type GroupNode, type ItemSort, GAP, GROUP_GAP, PAD, boardBounds, layoutBoard, tidy } from "./board.js";
import { shelf, skyline } from "./pack.js";
import { frameSubtree, packTree, shiftTree } from "./tree.js";

// Arranging the whole board (or one folder) from the Arrange panel: folder
// order, how folders are laid out, the space between them, and each folder's
// padding, image gap and image order. Edits the board in place; the panel
// snapshots first so it can preview live and cancel.

export const GROUP_SORTS = ["name", "count", "date", "size"] as const;
export type GroupSort = (typeof GROUP_SORTS)[number];
export const GROUP_SORT_NAMES: Record<GroupSort, string> = {
  name: "Folder name", count: "Most files first", date: "Recently changed first", size: "Largest on disk first"
};

export const ITEM_SORT_NAMES: Record<ItemSort, string> = {
  name: "Name", date: "Newest first", size: "Largest first", type: "File type", shape: "Wide to tall"
};

export const LAYOUTS = ["packed", "rows", "column", "row"] as const;
export type BoardLayout = (typeof LAYOUTS)[number];
export const LAYOUT_NAMES: Record<BoardLayout, string> = {
  packed: "Packed", rows: "Rows", column: "One column", row: "One row"
};

export interface ArrangeOptions {
  sort: GroupSort;
  layout: BoardLayout;
  /** Space between folders, in canvas units. */
  spacing: number;
  /** Padding inside each folder's frame. */
  padding: number;
  /** Space between images in tidy rows. */
  gap: number;
  imageSort: ItemSort;
  /** Also put hand-arranged folders back into tidy rows. */
  tidyAll: boolean;
}

export const DEFAULT_ARRANGE: ArrangeOptions = {
  sort: "name", layout: "packed", spacing: GROUP_GAP, padding: PAD, gap: GAP, imageSort: "name", tidyAll: false
};

const byPath = (a: GroupNode, b: GroupNode) =>
  a.path === "" ? -1 : b.path === "" ? 1 : a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" });

function groupOrder(sort: GroupSort): (a: GroupNode, b: GroupNode) => number {
  const newest = (g: GroupNode) => g.items.reduce((m, it) => Math.max(m, it.img.mtime), 0);
  const bytes = (g: GroupNode) => g.items.reduce((s, it) => s + it.img.size, 0);
  switch (sort) {
    case "count": return (a, b) => b.total - a.total || byPath(a, b);
    case "date": return (a, b) => newest(b) - newest(a) || byPath(a, b);
    case "size": return (a, b) => bytes(b) - bytes(a) || byPath(a, b);
    default: return byPath;
  }
}

/** One folder's padding, gap and image order (and tidy, if asked). */
export function styleGroup(g: GroupNode, o: Pick<ArrangeOptions, "padding" | "gap" | "imageSort">, tidyIt: boolean) {
  g.pad = o.padding;
  g.gap = o.gap;
  g.sort = o.imageSort;
  if (tidyIt) tidy(g);
}

export type Pack = (sizes: { w: number; h: number }[], width: number, gap: number) => { boxes: { x: number; y: number }[] };

function packFor(layout: BoardLayout): Pack {
  if (layout === "column") {
    return (sizes, _w, gap) => {
      let y = 0;
      return { boxes: sizes.map((s) => { const b = { x: 0, y }; y += s.h + gap; return b; }) };
    };
  }
  if (layout === "row") {
    return (sizes, _w, gap) => {
      let x = 0;
      return { boxes: sizes.map((s) => { const b = { x, y: 0 }; x += s.w + gap; return b; }) };
    };
  }
  return layout === "rows" ? shelf : skyline;
}

/** Arrange every level: inside each folder, its own images and its subfolders;
 *  at the top, the outermost folders. */
export function arrangeBoard(board: Board, o: ArrangeOptions) {
  if (!board.drawGroups.length) return;
  // Keep the board's top-left corner where it is, so the view doesn't jump.
  const anchor = boardBounds(board);
  for (const g of board.drawGroups) {
    styleGroup(g, o, o.tidyAll && g.mode === "free");
    g.hasRec = true;
  }
  layoutBoard(board); // sizes every frame with the new padding and gaps
  packFolders(board, anchor, packFor(o.layout), groupOrder(o.sort), Math.max(0, o.spacing));
}

/** Place every folder again (subfolders inside their parents, then the
 *  outermost ones), from `anchor`, without touching images inside them. */
export function packFolders(board: Board, anchor: { x: number; y: number }, pack: Pack, order: (a: GroupNode, b: GroupNode) => number, gap: number) {
  const tops = board.drawGroups.filter((g) => !g.parent).sort(order);
  for (const t of tops) {
    packTree(t, pack, Math.round(gap * 0.45), order);
    frameSubtree(t);
  }
  const sizes = tops.map((g) => ({ w: g.w, h: g.h }));
  const widest = Math.max(...sizes.map((s) => s.w));
  const area = sizes.reduce((a, s) => a + (s.w + gap) * (s.h + gap), 0);
  const boxes = pack(sizes, Math.max(widest, Math.sqrt(area * 1.6)), gap).boxes;
  tops.forEach((g, i) => shiftTree(g, anchor.x + boxes[i].x - g.wx, anchor.y + boxes[i].y - g.wy));
  layoutBoard(board);
}
