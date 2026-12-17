import { type GroupNode, type ItemNode, GROUP_GAP, boardBounds, layoutBoard } from "../lib/board.js";
import { type ArrangeMode, arrangeBy, nextReversed } from "../lib/arrangeBy.js";
import { type NormalizeBy, type NormalizeFrom, normalize } from "../lib/normalize.js";
import { packFolders } from "../lib/arrangeBoard.js";
import { skyline } from "../lib/pack.js";
import { eachFolder, splitByFolder } from "../lib/byFolder.js";
import type { Scene } from "./scene";

// PureRef's Arrange and Normalize on the canvas. They act on the selection,
// or, with nothing selected, on every image (as in PureRef). Each is one
// undoable edit. Arranging works folder by folder: images stay in their own
// folder's frame.

/** Images on screen that can change: not inside folded folders. */
function everything(s: Scene): ItemNode[] {
  return s.board ? s.board.drawItems.filter((it) => !it.group.folded) : [];
}

export function runNormalize(s: Scene, by: NormalizeBy, from: NormalizeFrom) {
  if (!s.board) return;
  if (s.selection.size) return s.transformSelection((xs) => normalize(xs, by, from));
  // Nothing selected: there is no first image, so the whole board averages.
  s.transformItems(everything(s), (xs) => normalize(xs, by, "average"));
}

/** Reading order of folders as they sit now, so re-packing keeps their order. */
const byPlace = (a: GroupNode, b: GroupNode) => a.wy - b.wy || a.wx - b.wx;

/** Change the selection's layout folder by folder (lib/byFolder.ts), as one undo step. */
export function transformEach(s: Scene, fn: (xs: ItemNode[]) => void) {
  const board = s.board;
  if (!board || !s.selection.size) return;
  const many = splitByFolder([...s.selection]).length > 1;
  s.transformItems([...s.selection], (xs) => void eachFolder(board, xs, fn), false, many);
}

export function runArrange(s: Scene, mode: ArrangeMode) {
  const board = s.board;
  if (!board) return;
  const aspect = s.renderer.width / Math.max(1, s.renderer.height);
  // One "reversed" for the whole selection, so a repeat reverses every folder.
  if (s.selection.size) {
    const reversed = nextReversed([...s.selection], mode);
    return transformEach(s, (xs) => arrangeBy(xs, mode, aspect, reversed));
  }
  // Nothing selected: arrange inside each folder (images stay in their own
  // folder), then place the folders again so their new frames don't overlap.
  const all = everything(s);
  s.transformItems(all, (xs) => {
    const reversed = nextReversed(xs, mode);
    const byGroup = new Map<GroupNode, ItemNode[]>();
    for (const it of xs) {
      const list = byGroup.get(it.group);
      if (list) list.push(it);
      else byGroup.set(it.group, [it]);
    }
    const anchor = boardBounds(board);
    for (const items of byGroup.values()) arrangeBy(items, mode, aspect, reversed);
    layoutBoard(board);
    packFolders(board, anchor, skyline, byPlace, GROUP_GAP);
  }, false, true);
}
