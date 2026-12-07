import type { DrawingRec, DrawTool } from "../types";
import type { Camera } from "./renderer";
import { finishMark, hitsMark, markPath } from "../lib/drawing.js";

// Drawn marks, as one SVG over the images and under the notes. Lines are
// vectors, so they stay crisp at any zoom. While drawing is on, this layer
// takes the pointer: press and drag draws with the current tool, and the
// eraser takes away any mark it passes over (one undo step per drag).

export type DrawMode = DrawTool | "eraser";

export interface MarkEvents {
  add(rec: DrawingRec): void;
  erase(ids: string[]): void;
}

const SVG = "http://www.w3.org/2000/svg";

export class MarkLayer {
  private svg: SVGSVGElement;
  private g: SVGGElement;
  private paths = new Map<string, SVGPathElement>();
  private marks: [string, DrawingRec][] = [];
  private livePath: SVGPathElement;
  private cam: Camera = { x: 0, y: 0, zoom: 1 };
  private stroke: { pts: number[]; pointer: number } | null = null;
  private erasing: { ids: Set<string>; pointer: number } | null = null;
  /** The tool in use while drawing is on; null when it's off. */
  mode: DrawMode | null = null;
  color = "#ff4d4d";
  width = 4;
  dashed = false;

  constructor(overlay: HTMLElement, private host: HTMLElement, private events: MarkEvents, private redraw: () => void) {
    this.svg = document.createElementNS(SVG, "svg");
    this.svg.classList.add("marks");
    this.svg.setAttribute("aria-hidden", "true");
    this.g = document.createElementNS(SVG, "g");
    this.svg.appendChild(this.g);
    this.livePath = document.createElementNS(SVG, "path");
    this.livePath.classList.add("mark-live");
    this.g.appendChild(this.livePath);
    // Over the images, under the notes (which sit first in the overlay).
    const notes = overlay.querySelector(".notes");
    overlay.insertBefore(this.svg, notes ? notes.nextSibling : overlay.firstChild);
    host.addEventListener("pointerdown", this.onDown, true);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
  }

  dispose() {
    this.host.removeEventListener("pointerdown", this.onDown, true);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.svg.remove();
  }

  setMarks(list: [string, DrawingRec][]) {
    this.marks = list;
    const keep = new Set(list.map(([id]) => id));
    for (const [id, el] of this.paths) {
      if (keep.has(id)) continue;
      el.remove();
      this.paths.delete(id);
    }
    for (const [id, rec] of list) {
      let el = this.paths.get(id);
      if (!el) {
        el = document.createElementNS(SVG, "path");
        el.classList.add("mark");
        el.dataset.mark = id;
        this.g.insertBefore(el, this.livePath);
        this.paths.set(id, el);
      }
      this.style(el, rec);
      el.setAttribute("d", markPath(rec));
    }
    this.redraw();
  }

  setMode(mode: DrawMode | null) {
    this.mode = mode;
    this.svg.classList.toggle("drawing", !!mode);
    this.svg.classList.toggle("erasing", mode === "eraser");
    this.cancel();
  }

  private style(el: SVGPathElement, rec: { color: string; width: number; dashed?: boolean }) {
    el.setAttribute("stroke", rec.color);
    el.setAttribute("stroke-width", String(rec.width));
    if (rec.dashed) el.setAttribute("stroke-dasharray", `${rec.width * 3} ${rec.width * 2.2}`);
    else el.removeAttribute("stroke-dasharray");
  }

  draw(cam: Camera) {
    this.cam = cam;
    this.g.setAttribute("transform", `scale(${cam.zoom}) translate(${-cam.x} ${-cam.y})`);
  }

  private world(e: PointerEvent) {
    const r = this.host.getBoundingClientRect();
    return { x: this.cam.x + (e.clientX - r.left) / this.cam.zoom, y: this.cam.y + (e.clientY - r.top) / this.cam.zoom };
  }

  private cancel() {
    this.stroke = null;
    this.erasing = null;
    this.livePath.setAttribute("d", "");
    for (const el of this.paths.values()) el.classList.remove("erasing");
  }

  private onDown = (e: PointerEvent) => {
    if (!this.mode || e.button !== 0) return;
    const t = e.target as HTMLElement;
    // Notes, menus and the draw bar keep working while drawing is on.
    if (t.closest?.(".note, .draw-bar, [role=menu], .toast")) return;
    e.preventDefault();
    e.stopPropagation();
    const w = this.world(e);
    if (this.mode === "eraser") {
      this.erasing = { ids: new Set(), pointer: e.pointerId };
      this.eraseAt(w.x, w.y);
      return;
    }
    this.stroke = { pts: [w.x, w.y], pointer: e.pointerId };
    this.style(this.livePath, { color: this.color, width: this.width / this.cam.zoom, dashed: this.dashed });
    this.showLive();
  };

  private eraseAt(x: number, y: number) {
    const e = this.erasing;
    if (!e) return;
    for (const [id, rec] of this.marks) {
      if (e.ids.has(id) || !hitsMark(rec, x, y, 6 / this.cam.zoom)) continue;
      e.ids.add(id);
      this.paths.get(id)?.classList.add("erasing");
    }
  }

  private showLive() {
    const s = this.stroke;
    if (!s || !this.mode || this.mode === "eraser") return;
    const rec = { kind: "drawing" as const, tool: this.mode, pts: s.pts, color: this.color, width: this.width / this.cam.zoom };
    this.livePath.setAttribute("d", markPath(rec));
  }

  private onMove = (e: PointerEvent) => {
    if (this.erasing && e.pointerId === this.erasing.pointer) {
      const w = this.world(e);
      this.eraseAt(w.x, w.y);
      return;
    }
    const s = this.stroke;
    if (!s || e.pointerId !== s.pointer) return;
    const w = this.world(e);
    if (this.mode === "pen") s.pts.push(w.x, w.y);
    else s.pts = [s.pts[0], s.pts[1], w.x, w.y];
    if (e.shiftKey && this.mode !== "pen" && s.pts.length === 4) {
      // Shift: straight lines snap to 45°, shapes become squares and circles.
      const [ax, ay] = s.pts;
      const dx = w.x - ax, dy = w.y - ay;
      if (this.mode === "rect" || this.mode === "ellipse") {
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        s.pts = [ax, ay, ax + Math.sign(dx || 1) * m, ay + Math.sign(dy || 1) * m];
      } else {
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        s.pts = [ax, ay, ax + Math.cos(a) * len, ay + Math.sin(a) * len];
      }
    }
    this.showLive();
  };

  private onUp = (e: PointerEvent) => {
    if (this.erasing && e.pointerId === this.erasing.pointer) {
      const ids = [...this.erasing.ids];
      this.cancel();
      if (ids.length) this.events.erase(ids);
      return;
    }
    const s = this.stroke;
    if (!s || e.pointerId !== s.pointer || !this.mode || this.mode === "eraser") return;
    const rec = finishMark(this.mode, s.pts, this.color, this.width, this.cam.zoom);
    this.cancel();
    if (rec) this.events.add(this.dashed ? { ...rec, dashed: true } : rec);
  };
}
