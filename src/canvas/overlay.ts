import { type Board, type GroupNode, type ItemNode, LABEL } from "../lib/board.js";
import { display, nameHeight } from "../lib/display.js";
import type { Camera } from "./renderer";
import type { FolderStyle } from "../lib/prefs";
import type { VGroupView } from "./scene";

export interface OverlayExtras {
  /** Canvas lock: no handles. */
  locked: boolean;
  /** Snapping guides (world coordinates). */
  guides: { x: number[]; y: number[] };
  vgroups: VGroupView[];
  /** What letting go would do, shown by the pointer (screen coordinates). */
  hint?: { text: string; x: number; y: number } | null;
}

const VPAD = 14;

// The DOM layer drawn over the canvas: folder names (also the handle for
// dragging a group), tiles for files that aren't pictures (with a link that
// opens them), and selection outlines with resize and rotate handles. Only
// what is on screen gets an element.

const MAX_OUTLINES = 400;

export class Overlay {
  private labels = new Map<GroupNode, HTMLDivElement>();
  private tiles = new Map<ItemNode, HTMLDivElement>();
  private outlines: HTMLDivElement[] = [];
  private guideEls: HTMLDivElement[] = [];
  private vgroupEls = new Map<string, HTMLDivElement>();
  readonly frame: HTMLDivElement;
  readonly marquee: HTMLDivElement;
  private hint: HTMLDivElement;

  constructor(private root: HTMLElement) {
    this.frame = this.el("sel-frame");
    this.frame.innerHTML =
      ["nw", "ne", "sw", "se"].map((c) => `<span class="sel-handle" data-handle="scale" data-corner="${c}"></span>`).join("") +
      '<span class="sel-rotate" data-handle="rotate"></span>';
    this.marquee = this.el("marquee");
    this.hint = this.el("drop-hint");
  }

  private el(cls: string) {
    const e = document.createElement("div");
    e.className = cls;
    e.hidden = true;
    this.root.appendChild(e);
    return e;
  }

  /** Forget elements for groups and files that left the board. */
  prune(board: Board) {
    for (const [g, label] of this.labels) {
      if (board.groups.get(g.path) !== g) {
        label.remove();
        this.labels.delete(g);
      }
    }
    for (const [it, tile] of this.tiles) {
      if (board.items.get(it.key) !== it) {
        tile.remove();
        this.tiles.delete(it);
      }
    }
  }

  draw(board: Board, cam: Camera, view: { w: number; h: number }, selection: Set<ItemNode>, style: FolderStyle, dropTarget: GroupNode | null, extra: OverlayExtras) {
    const { zoom } = cam;
    const vx0 = cam.x, vy0 = cam.y, vx1 = cam.x + view.w / zoom, vy1 = cam.y + view.h / zoom;
    const sx = (x: number) => (x - cam.x) * zoom;
    const sy = (y: number) => (y - cam.y) * zoom;

    // Folder names sit in the strip above each frame, at full size while the
    // strip can hold them. Further out they shrink with the board, so they
    // stay inside their strip and never cover pictures, and they hide once
    // too small to read.
    // Zoomed all the way out, top folders keep a small name in the gap
    // above their frame (there's room between top folders) so the board can
    // still be read; subfolder names come back as you zoom in.
    const pref = display();
    const top = nameHeight(pref.nameSize);
    const sub = nameHeight(pref.subNameSize);
    const fitFor = (h: number) => Math.min(1, (LABEL * zoom) / h);
    const seen = new Set<GroupNode>();
    for (const g of board.drawGroups) {
      if (g.hidden) continue;
      if (g.wx > vx1 || g.wy > vy1 || g.wx + g.w < vx0 || g.wy + g.h < vy0) continue;
      const NAME_H = g.parent ? sub : top;
      const fit = fitFor(NAME_H);
      // Far out: top folders only (or all, or none, as set in Preferences).
      if (fit < 0.5 && (pref.farNames === "none" || (pref.farNames === "top" && g.parent))) continue;
      const k = Math.max(fit, pref.minNameScale);
      const sw = g.w * zoom;
      // A folded folder keeps its name (and the button that opens it) longer.
      if (g.collapsed ? sw < 40 : sw < 60 * k || g.h * zoom < 30 * k) continue;
      const inset = (style === "bars" ? 10 : 2) * k;
      const x = Math.max(4, sx(g.wx) + inset);
      const strip = LABEL * zoom;
      // Bars: centered in the bar. Otherwise: sitting on the frame's top edge.
      let y = style === "bars" ? sy(g.wy) + (strip - NAME_H * k) / 2 : sy(g.wy) + strip - (NAME_H + 2) * k;
      // Names stick to the top of the view while their folder is partly off
      // screen, but never run past its bottom edge.
      y = Math.max(4, y);
      const room = sx(g.wx + g.w) - x;
      if (room < 40 * k || (y > sy(g.wy + g.h) - NAME_H * k && !g.collapsed)) continue;
      seen.add(g);
      let label = this.labels.get(g);
      if (!label) {
        label = document.createElement("div");
        label.className = "group-label";
        label.dataset.group = g.path;
        label.innerHTML = '<span class="name"></span><span class="count"></span><button class="fold" data-canvas-control aria-label="Collapse folder"></button>';
        (label.lastChild as HTMLElement).dataset.collapse = g.path;
        this.root.appendChild(label);
        this.labels.set(g, label);
      }
      (label.children[0] as HTMLElement).textContent = g.name;
      label.title = g.label;
      (label.children[1] as HTMLElement).textContent = g.total ? g.total.toLocaleString() : "Empty";
      label.classList.toggle("collapsed", !!g.collapsed);
      (label.lastChild as HTMLElement).setAttribute("aria-label", g.collapsed ? "Expand folder" : "Collapse folder");
      label.dataset.style = style;
      label.classList.toggle("sub", !!g.parent);
      label.style.transform = k < 1 ? `translate(${x}px, ${y}px) scale(${k})` : `translate(${x}px, ${y}px)`;
      label.style.maxWidth = `${Math.max(0, Math.min(sw - inset * 2, room - inset) / k)}px`;
      label.classList.toggle("drop", g === dropTarget);
      label.hidden = false;
    }
    for (const [g, label] of this.labels) if (!seen.has(g)) label.hidden = true;

    // File tiles: extension and a link that opens the file.
    const shown = new Set<ItemNode>();
    for (const it of board.drawItems) {
      if (it.kind !== "file") continue;
      if (it.minX > vx1 || it.minY > vy1 || it.maxX < vx0 || it.maxY < vy0) continue;
      const w = it.ww * zoom;
      if (w < 64) continue;
      shown.add(it);
      let tile = this.tiles.get(it);
      if (!tile) {
        tile = document.createElement("div");
        tile.className = "file-tile";
        tile.innerHTML = '<span class="file-ext"></span><button class="file-open" data-canvas-control></button>';
        (tile.firstChild as HTMLElement).textContent = (it.img.ext || "file").toUpperCase().slice(0, 5);
        const link = tile.lastChild as HTMLButtonElement;
        link.textContent = it.img.name;
        link.title = `Open ${it.img.name}`;
        link.dataset.open = it.path;
        this.root.appendChild(tile);
        this.tiles.set(it, tile);
      }
      tile.style.width = `${w}px`;
      tile.style.height = `${it.wh * zoom}px`;
      tile.style.transform = `translate(${sx(it.wx)}px, ${sy(it.wy)}px) rotate(${it.rot}deg)`;
      tile.style.order = String(it.order);
      tile.classList.toggle("small", w < 120);
      tile.hidden = false;
    }
    for (const [it, tile] of this.tiles) if (!shown.has(it)) tile.hidden = true;

    this.drawVGroups(extra.vgroups, sx, sy, zoom);
    this.drawGuides(extra.guides, sx, sy, view);
    const hint = extra.hint;
    this.hint.hidden = !hint;
    if (hint) {
      this.hint.textContent = hint.text;
      this.hint.style.transform = `translate(${Math.min(hint.x + 16, view.w - 260)}px, ${hint.y + 18}px)`;
    }

    // Selection: an outline per item (up to a limit) and one frame with
    // handles around the whole selection (rotated with it for a single item).
    const sel = [...selection];
    let used = 0;
    for (const it of sel) {
      if (used >= MAX_OUTLINES || sel.length === 1) break;
      if (it.minX > vx1 || it.minY > vy1 || it.maxX < vx0 || it.maxY < vy0) continue;
      let box = this.outlines[used];
      if (!box) {
        box = document.createElement("div");
        box.className = "sel";
        this.root.appendChild(box);
        this.outlines.push(box);
      }
      used += 1;
      box.style.width = `${it.ww * zoom}px`;
      box.style.height = `${it.wh * zoom}px`;
      box.style.transform = `translate(${sx(it.wx)}px, ${sy(it.wy)}px) rotate(${it.rot}deg)`;
      box.hidden = false;
    }
    for (let i = used; i < this.outlines.length; i += 1) this.outlines[i].hidden = true;

    const f = this.frame;
    f.hidden = sel.length === 0;
    if (!sel.length) return;
    let w: number, h: number, x: number, y: number, rot = 0;
    if (sel.length === 1) {
      const it = sel[0];
      [x, y, w, h, rot] = [sx(it.wx), sy(it.wy), it.ww * zoom, it.wh * zoom, it.rot];
    } else {
      const b = selectionBounds(sel);
      [x, y, w, h] = [sx(b.x0), sy(b.y0), (b.x1 - b.x0) * zoom, (b.y1 - b.y0) * zoom];
    }
    f.style.width = `${w}px`;
    f.style.height = `${h}px`;
    f.style.transform = `translate(${x}px, ${y}px) rotate(${rot}deg)`;
    f.classList.toggle("handles", Math.min(w, h) > 24);
    f.classList.toggle("multi", sel.length > 1);
    f.classList.toggle("locked", extra.locked || sel.some((it) => it.locked));
  }

  /** A dashed frame and a name tag around each virtual group's images. */
  private drawVGroups(list: VGroupView[], sx: (x: number) => number, sy: (y: number) => number, zoom: number) {
    const seen = new Set<string>();
    for (const v of list) {
      if (!v.members.length) continue;
      const b = selectionBounds(v.members);
      const pad = Math.min(VPAD / zoom, 40);
      const w = (b.x1 - b.x0 + pad * 2) * zoom;
      const h = (b.y1 - b.y0 + pad * 2) * zoom;
      if (w < 24 || h < 24) continue;
      seen.add(v.id);
      let el = this.vgroupEls.get(v.id);
      if (!el) {
        el = document.createElement("div");
        el.className = "vgroup";
        el.innerHTML = '<span class="vgroup-label"></span>';
        (el.firstChild as HTMLElement).dataset.vgroup = v.id;
        this.root.insertBefore(el, this.root.firstChild);
        this.vgroupEls.set(v.id, el);
      }
      (el.firstChild as HTMLElement).textContent = v.name;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.transform = `translate(${sx(b.x0 - pad)}px, ${sy(b.y0 - pad)}px)`;
      el.hidden = false;
    }
    for (const [id, el] of this.vgroupEls) {
      if (seen.has(id)) continue;
      if (!list.some((v) => v.id === id)) {
        el.remove();
        this.vgroupEls.delete(id);
      } else el.hidden = true;
    }
  }

  private drawGuides(g: { x: number[]; y: number[] }, sx: (x: number) => number, sy: (y: number) => number, view: { w: number; h: number }) {
    const lines = [...g.x.map((x) => ({ v: true, at: sx(x) })), ...g.y.map((y) => ({ v: false, at: sy(y) }))];
    lines.forEach((l, i) => {
      let el = this.guideEls[i];
      if (!el) {
        el = document.createElement("div");
        this.root.appendChild(el);
        this.guideEls.push(el);
      }
      el.className = l.v ? "guide v" : "guide h";
      el.style.transform = l.v ? `translateX(${l.at}px)` : `translateY(${l.at}px)`;
      // Set both sides: an element reused for the other direction keeps its
      // old inline size otherwise (a vertical guide as wide as the view).
      el.style.width = l.v ? "1px" : `${view.w}px`;
      el.style.height = l.v ? `${view.h}px` : "1px";
      el.hidden = false;
    });
    for (let i = lines.length; i < this.guideEls.length; i += 1) this.guideEls[i].hidden = true;
  }

  dispose() {
    this.root.innerHTML = "";
  }
}

export function selectionBounds(items: ItemNode[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of items) {
    x0 = Math.min(x0, it.minX);
    y0 = Math.min(y0, it.minY);
    x1 = Math.max(x1, it.maxX);
    y1 = Math.max(y1, it.maxY);
  }
  return { x0, y0, x1, y1 };
}
