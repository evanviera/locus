import type { Crop } from "../types";
import { type Board, type ItemNode, freeze, layoutBoard, layoutGroup } from "../lib/board.js";
import { FULL, clampCrop, fullSize, setCrop, toCanvas, toImage } from "../lib/crop.js";
import type { Camera } from "./renderer";
import { type Change, type Snapshot, applySnapshot, beforeEdit, snapshot } from "./edits.js";

// Cropping one image without touching its file. While cropping, the whole
// picture shows with everything outside the crop dimmed; handles on the
// edges and corners resize the crop, and dragging inside moves the picture
// under the crop. Enter, a double-click or a click outside keeps it; Esc
// puts everything back. The result is one undoable layout edit.

type Side = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const SIDES: Side[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

type Drag =
  | { kind: "edge"; side: Side; sx: number; sy: number; start: Crop }
  | { kind: "pan"; sx: number; sy: number; start: Crop; x: number; y: number };

export class CropTool {
  readonly box: HTMLDivElement;
  private rect: HTMLDivElement;
  it: ItemNode | null = null;
  private pending: Crop = FULL;
  private before: Snapshot | null = null;
  private drag: Drag | null = null;

  constructor(root: HTMLElement) {
    this.box = document.createElement("div");
    this.box.className = "crop-box";
    this.box.hidden = true;
    this.rect = document.createElement("div");
    this.rect.className = "crop-rect";
    this.rect.dataset.crop = "pan";
    this.rect.innerHTML = SIDES.map((s) => `<span class="crop-handle" data-crop="${s}"></span>`).join("");
    this.box.appendChild(this.rect);
    root.appendChild(this.box);
  }

  get active() {
    return !!this.it;
  }

  /** Start cropping: show the whole picture at its current scale. */
  begin(board: Board, it: ItemNode) {
    if (it.kind !== "image") return;
    this.before = beforeEdit(board, [it]);
    freeze(it.group);
    this.pending = it.crop ?? FULL;
    setCrop(it, null);
    layoutBoard(board);
    this.it = it;
  }

  /** Finish. Keeping it returns the change to save; Esc returns null. */
  end(board: Board, keep: boolean): Change | null {
    const it = this.it;
    const before = this.before;
    this.it = null;
    this.before = null;
    this.drag = null;
    this.box.hidden = true;
    if (!it || !before) return null;
    if (!keep) {
      applySnapshot(board, before);
      return null;
    }
    setCrop(it, this.pending);
    layoutBoard(board);
    // Nothing changed: put it back as it was (a tidy folder stays tidy).
    if (JSON.stringify(before.items.get(it)?.crop ?? null) === JSON.stringify(it.crop)) {
      applySnapshot(board, before);
      return null;
    }
    return { before, after: snapshot(before.items.keys(), before.groups.keys()) };
  }

  /** A press while cropping. "inside": the tool took it; "outside": the
   *  press was elsewhere, so the crop should be kept. */
  down(target: HTMLElement, w: { x: number; y: number }): "inside" | "outside" {
    const it = this.it;
    const role = target.closest?.("[data-crop]")?.getAttribute("data-crop");
    if (!it || !role) return "outside";
    if (role === "pan") this.drag = { kind: "pan", sx: w.x, sy: w.y, start: this.pending, x: it.x, y: it.y };
    else this.drag = { kind: "edge", side: role as Side, sx: w.x, sy: w.y, start: this.pending };
    return "inside";
  }

  move(w: { x: number; y: number }): boolean {
    const it = this.it;
    const d = this.drag;
    if (!it || !d) return false;
    const { fw, fh } = fullSize(it);
    const { du, dv } = toImage(it, w.x - d.sx, w.y - d.sy);
    const nu = du / fw;
    const nv = dv / fh;
    if (d.kind === "edge") {
      // Handles are named by where they sit on screen; with a flip, the
      // screen's left edge is the picture's right edge.
      let [l, t, r, b] = d.start;
      const west = d.side.includes("w"), east = d.side.includes("e");
      const north = d.side.includes("n"), south = d.side.includes("s");
      if (west) it.fx ? (r += nu) : (l += nu);
      if (east) it.fx ? (l += nu) : (r += nu);
      if (north) it.fy ? (b += nv) : (t += nv);
      if (south) it.fy ? (t += nv) : (b += nv);
      const c = clampCrop([Math.min(l, r), Math.min(t, b), Math.max(l, r), Math.max(t, b)]);
      this.pending = c;
    } else {
      // The picture moves, the crop stays put on screen: shift the crop the
      // other way, as far as the picture's edges allow.
      const [l, t, r, b] = d.start;
      const su = Math.max(-l, Math.min(1 - r, -nu));
      const sv = Math.max(-t, Math.min(1 - b, -nv));
      this.pending = [l + su, t + sv, r + su, b + sv];
      const m = toCanvas(it, -su * fw, -sv * fh);
      it.x = d.x + m.x;
      it.y = d.y + m.y;
      layoutGroup(it.group);
    }
    return true;
  }

  up(): boolean {
    const had = !!this.drag;
    this.drag = null;
    return had;
  }

  /** Drop the crop without touching the board (it was replaced). */
  abandon() {
    this.it = null;
    this.before = null;
    this.drag = null;
    this.box.hidden = true;
  }

  /** Reset to the whole picture (keeps cropping). */
  reset() {
    this.pending = FULL;
  }

  draw(cam: Camera) {
    const it = this.it;
    if (!it) return;
    const z = cam.zoom;
    const W = it.ww * z;
    const H = it.wh * z;
    const cx = (it.wx + it.ww / 2 - cam.x) * z;
    const cy = (it.wy + it.wh / 2 - cam.y) * z;
    Object.assign(this.box.style, {
      width: `${W}px`,
      height: `${H}px`,
      transform: `translate(${cx - W / 2}px, ${cy - H / 2}px) rotate(${it.rot}deg)`
    });
    const [l, t, r, b] = this.pending;
    const x0 = it.fx ? 1 - r : l;
    const y0 = it.fy ? 1 - b : t;
    Object.assign(this.rect.style, {
      left: `${x0 * W}px`,
      top: `${y0 * H}px`,
      width: `${(r - l) * W}px`,
      height: `${(b - t) * H}px`
    });
    this.box.hidden = false;
  }
}
