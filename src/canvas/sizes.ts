import { type Board, type ItemNode, layoutBoard } from "../lib/board.js";

/** Learning image shapes as files arrive. A file that was online-only at scan
 *  time (or whose header the scan couldn't read) gets its real shape once a
 *  thumbnail loads. Layout is redone at most a few times a second while
 *  downloads run, and never while the person is dragging, zooming or panning:
 *  a group that reflows under the pointer reads as the board jumping around. */
export class SizeLearner {
  private resized = new Set<ItemNode>();
  private timer = 0;
  private disposed = false;

  constructor(
    private board: () => Board | null,
    private busy: () => boolean,
    /** After a relayout: the images in hand-arranged groups, whose records need the new shape. */
    private done: (stored: ItemNode[]) => void
  ) {}

  learn(path: string, w: number, h: number, exact: boolean) {
    const it = this.board()?.items.get(path);
    if (!it || it.kind === "file" || w <= 0 || h <= 0) return;
    if (exact) {
      it.img.width = w;
      it.img.height = h;
      it.img.onlineOnly = false;
    } else if (it.img.width > 0) {
      return; // the scan already knew; a thumbnail's rounding is no better
    }
    const aspect = w / h;
    if (Math.abs(aspect - it.aspect) / it.aspect < 0.01) return;
    it.aspect = aspect;
    this.resized.add(it);
    if (!this.timer) this.timer = window.setTimeout(() => this.apply(), 400);
  }

  private apply() {
    this.timer = 0;
    const board = this.board();
    if (this.disposed || !board || !this.resized.size) return;
    if (this.busy()) {
      this.timer = window.setTimeout(() => this.apply(), 500);
      return;
    }
    const items = [...this.resized].filter((it) => board.items.get(it.path) === it);
    this.resized.clear();
    // Groups keep their width; only the rows inside them reflow.
    for (const g of board.groups.values()) if (!g.hasRec) g.keepW = g.w;
    layoutBoard(board);
    this.done(items.filter((it) => it.group.mode === "free"));
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
  }
}
