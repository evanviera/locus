import { useState } from "react";
import type { GroupNode } from "../lib/board";
import { layoutBoard, pinAll } from "../lib/board.js";
import { type ArrangeOptions, DEFAULT_ARRANGE, arrangeBoard, styleGroup } from "../lib/arrangeBoard.js";
import type { Session } from "../lib/session";
import { type Snapshot, applySnapshot, snapshot } from "../canvas/scene.js";
import { prefs } from "../lib/prefs.js";

interface Open {
  board: import("../lib/board").Board;
  folder: GroupNode | null;
  before: Snapshot;
  options: ArrangeOptions;
}

/** State behind the Arrange panel: a snapshot taken when it opens, a live
 *  preview on every change, and one undoable edit on Apply. */
export function useArrange(session: Session) {
  const [open, setOpen] = useState<Open | null>(null);

  /** The board was rebuilt underneath (files changed on disk): the snapshot
   *  no longer matches it, so close without touching anything. */
  const stale = (o: Open) => o.board !== session.board;

  const preview = (o: Open) => {
    const board = session.board;
    if (stale(o)) return setOpen(null);
    applySnapshot(board, o.before);
    if (o.folder) {
      styleGroup(o.folder, o.options, o.options.tidyAll && o.folder.mode === "free");
      layoutBoard(board);
    } else {
      arrangeBoard(board, o.options);
    }
    session.onBoard(board, true);
  };

  const start = (folder: GroupNode | null) => {
    if (open) return;
    const board = session.board;
    pinAll(board);
    const groups = folder ? [folder] : board.drawGroups;
    // Hand-arranged folders may get tidied, so keep their images' places too.
    const items = groups.filter((g) => g.mode === "free").flatMap((g) => g.items);
    const saved = prefs.arrange();
    const options: ArrangeOptions = folder
      ? { ...saved, padding: folder.pad, gap: folder.gap, imageSort: folder.sort, tidyAll: false }
      : { ...saved, tidyAll: false };
    setOpen({ board, folder, before: snapshot(items, groups), options });
  };

  const change = (options: ArrangeOptions) => {
    if (!open) return;
    const next = { ...open, options };
    setOpen(next);
    preview(next);
  };

  const apply = () => {
    if (!open) return;
    if (stale(open)) return setOpen(null);
    const { before, folder, options } = open;
    const after = snapshot(before.items.keys(), before.groups.keys());
    session.edit({ before, after }, folder ? "Arrange folder" : "Arrange board");
    if (!folder) prefs.setArrange({ ...options, tidyAll: false });
    setOpen(null);
  };

  const cancel = () => {
    if (!open) return;
    if (stale(open)) return setOpen(null);
    applySnapshot(session.board, open.before);
    session.onBoard(session.board, true);
    setOpen(null);
  };

  return { open, start, change, apply, cancel, defaults: DEFAULT_ARRANGE };
}
