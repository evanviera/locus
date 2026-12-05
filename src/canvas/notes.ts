import type { Board } from "../lib/board";
import type { NoteRec } from "../types";
import type { Camera } from "./renderer";
import { notePlace, renderNote } from "../lib/notes.js";

// Notes and captions, drawn as DOM over the canvas so text stays sharp and
// editable. Each note scales with the camera. Drag a note to move it, drag
// its right edge to change its width, double-click to edit the text.

export interface NoteEvents {
  /** A finished change (move, resize, new text): one undoable step. */
  change(id: string, rec: NoteRec): void;
  /** Editing left an empty note: take it away. */
  discard(id: string): void;
  select(id: string | null): void;
}

type Gesture = { id: string; mode: "move" | "width"; sx: number; sy: number; start: NoteRec; moved: boolean };

export class NoteLayer {
  private root: HTMLDivElement;
  private els = new Map<string, HTMLDivElement>();
  private notes: [string, NoteRec][] = [];
  private live = new Map<string, NoteRec>();
  private gesture: Gesture | null = null;
  editing: string | null = null;
  selected: string | null = null;
  locked = false;
  private cam: Camera = { x: 0, y: 0, zoom: 1 };
  private board: Board | null = null;

  constructor(overlay: HTMLElement, private events: NoteEvents, private redraw: () => void) {
    this.root = document.createElement("div");
    this.root.className = "notes";
    overlay.insertBefore(this.root, overlay.firstChild);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
  }

  setNotes(list: [string, NoteRec][]) {
    this.notes = list;
    // Drop what is being dragged only if it was removed.
    for (const id of [...this.live.keys()]) if (!list.some(([n]) => n === id)) this.live.delete(id);
    for (const [id, el] of this.els) {
      if (list.some(([n]) => n === id)) continue;
      el.remove();
      this.els.delete(id);
    }
    if (this.selected && !list.some(([n]) => n === this.selected)) this.select(null);
    this.redraw();
  }

  private rec(id: string): NoteRec | undefined {
    return this.live.get(id) ?? this.notes.find(([n]) => n === id)?.[1];
  }

  draw(board: Board, cam: Camera, view: { w: number; h: number }) {
    this.cam = cam;
    this.board = board;
    const { zoom } = cam;
    for (const [id, base] of this.notes) {
      const rec = this.live.get(id) ?? base;
      const at = notePlace(board, rec);
      let el = this.els.get(id);
      const tiny = rec.size * zoom < 3.5;
      const sx = at ? (at.x - cam.x) * zoom : 0;
      const sy = at ? (at.y - cam.y) * zoom : 0;
      const off = !at || tiny || sx > view.w || sy > view.h || sx + at.w * zoom < 0;
      if (off && id !== this.editing) {
        if (el) el.hidden = true;
        continue;
      }
      if (!el) el = this.make(id);
      if (id !== this.editing && el.dataset.text !== rec.text) {
        el.dataset.text = rec.text;
        (el.firstChild as HTMLElement).innerHTML = rec.text ? renderNote(rec.text) : '<p class="empty">Note</p>';
      }
      el.classList.toggle("caption", !!rec.attach);
      el.classList.toggle("selected", id === this.selected);
      el.style.width = `${at!.w}px`;
      el.style.fontSize = `${rec.size}px`;
      el.style.transform = `translate(${sx}px, ${sy}px) scale(${zoom})`;
      el.hidden = false;
    }
  }

  private make(id: string) {
    const el = document.createElement("div");
    el.className = "note";
    el.dataset.note = id;
    el.dataset.canvasControl = "";
    el.innerHTML = '<div class="note-body"></div><span class="note-width" title="Drag to change the width"></span>';
    el.addEventListener("pointerdown", (e) => this.onDown(e, id));
    el.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      this.edit(id);
    });
    el.addEventListener("contextmenu", (e) => e.stopPropagation());
    this.root.appendChild(el);
    this.els.set(id, el);
    return el;
  }

  select(id: string | null) {
    if (this.selected === id) return;
    this.selected = id;
    this.events.select(id);
    this.redraw();
  }

  private onDown(e: PointerEvent, id: string) {
    if (id === this.editing || e.button !== 0) return;
    e.stopPropagation();
    this.select(id);
    const rec = this.rec(id);
    if (!rec || this.locked) return;
    const width = (e.target as HTMLElement).classList.contains("note-width");
    if (rec.attach && !width) return; // a caption moves with its image
    this.gesture = { id, mode: width ? "width" : "move", sx: e.clientX, sy: e.clientY, start: { ...rec }, moved: false };
  }

  private onMove = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g) return;
    const dx = (e.clientX - g.sx) / this.cam.zoom;
    const dy = (e.clientY - g.sy) / this.cam.zoom;
    if (!g.moved && Math.hypot(dx, dy) * this.cam.zoom < 3) return;
    g.moved = true;
    const next = { ...g.start };
    if (g.mode === "move") {
      next.x = Math.round(g.start.x + dx);
      next.y = Math.round(g.start.y + dy);
    } else {
      const startW = (this.board && notePlace(this.board, g.start)?.w) ?? g.start.w;
      next.w = Math.round(Math.max(60, startW + dx));
      if (next.attach) next.size = Math.max(6, Math.round((g.start.size * next.w) / startW));
    }
    this.live.set(g.id, next);
    this.redraw();
  };

  private onUp = () => {
    const g = this.gesture;
    this.gesture = null;
    if (!g) return;
    const rec = this.live.get(g.id);
    this.live.delete(g.id);
    if (g.moved && rec) this.events.change(g.id, rec);
  };

  /** Edit a note's text in place. Empty text on leaving removes the note. */
  edit(id: string) {
    const rec = this.rec(id);
    if (!rec || this.editing === id) return;
    this.editing = id;
    this.select(id);
    this.redraw();
    const el = this.els.get(id) ?? this.make(id);
    const body = el.firstChild as HTMLElement;
    const area = document.createElement("textarea");
    area.className = "note-edit";
    area.value = rec.text;
    area.placeholder = "Note";
    area.rows = Math.max(1, rec.text.split("\n").length);
    body.replaceChildren(area);
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight}px`;
    };
    area.addEventListener("input", fit);
    area.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) area.blur();
    });
    area.addEventListener("blur", () => {
      this.editing = null;
      el.dataset.text = "\u0000"; // re-render
      const text = area.value.replace(/\s+$/, "");
      if (!text) this.events.discard(id);
      else if (text !== rec.text) this.events.change(id, { ...rec, text });
      this.redraw();
    });
    requestAnimationFrame(() => {
      area.focus();
      fit();
    });
  }

  dispose() {
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.root.remove();
  }
}
