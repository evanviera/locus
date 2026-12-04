import {
  type Board, type GroupNode, type ItemNode, boardBounds, freeze, groupAt, headerAt, itemAt, layoutBoard,
  layoutGroup, matchesQuery, pinAll
} from "../lib/board.js";
import type { Loader } from "./textures";
import { TextureStore } from "./textures.js";
import { drawBoard } from "./draw.js";
import { type Change, type Snapshot, applySnapshot, beforeEdit, snapshot } from "./edits.js";

export { type Change, type Snapshot, applySnapshot, snapshot };
import { Overlay, selectionBounds } from "./overlay.js";
import { cameraFor, ease, glide } from "./camera.js";
import { type Rect, anchorFor, dropTargetAt } from "./picking.js";
import { type Camera, type RGBA, Renderer, parseColor } from "./renderer.js";

// The interactive canvas: camera, culling, level of detail, picking and
// dragging. Everything is free-form: images and folder groups go anywhere,
// images scale from any corner, and a group's frame follows its images.
// React owns the chrome around it; this class owns everything inside.

export interface SceneEvents {
  /** Layout changed for these images/groups (persist + push undo). */
  edit(change: Change): void;
  /** Images were dropped onto another folder's group. */
  moveFiles(items: ItemNode[], to: GroupNode, copy: boolean, dropAt: { x: number; y: number }): void;
  openViewer(item: ItemNode): void;
  /** Open a file in its default app (files that aren't pictures). */
  openFile(item: ItemNode): void;
  contextMenu(target: ItemNode | GroupNode | null, screen: { x: number; y: number }): void;
  selectionChanged(count: number): void;
  stats(s: { visible: number; drawCalls: number; fps: number; atlas: number; loading: boolean }): void;
  /** Online-only images still to download in the background. */
  cloudLeft(n: number): void;
  /** Images whose shape was learned from a download and that have stored records. */
  sizesLearned(items: ItemNode[]): void;
}

export type HierarchyStyle = import("../lib/prefs").FolderStyle;

type Drag =
  | { kind: "pan"; sx: number; sy: number; cx: number; cy: number }
  | { kind: "items"; sx: number; sy: number; moved: boolean; before: Snapshot | null; starts: Map<ItemNode, { x: number; y: number }>; frames: Map<GroupNode, Rect> | null }
  | { kind: "group"; g: GroupNode; sx: number; sy: number; ox: number; oy: number; before: Snapshot; moved: boolean }
  | { kind: "scale"; items: ItemNode[]; before: Snapshot; ax: number; ay: number; d0: number; starts: Map<ItemNode, { cx: number; cy: number; w: number }> }
  | { kind: "rotate"; it: ItemNode; before: Snapshot; a0: number; r0: number }
  | { kind: "marquee"; sx: number; sy: number; additive: boolean };

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);

export class Scene {
  readonly renderer: Renderer;
  readonly textures: TextureStore;
  board: Board | null = null;
  cam: Camera = { x: 0, y: 0, zoom: 0.2 };
  selection = new Set<ItemNode>();
  query: string[] = [];
  private matches: ItemNode[] = [];
  private drag: Drag | null = null;
  private dropTarget: GroupNode | null = null;
  private dirty = true;
  private raf = 0;
  private space = false;
  private anim: { from: Camera; to: Camera; start: number; ms: number } | null = null;
  /** Double-click zoom: the image zoomed to and the view to return to. */
  private zoomedOn: ItemNode | null = null;
  private zoomBack: Camera | null = null;
  private colors = {
    bg: [0, 0, 0, 1] as RGBA,
    boxes: [] as RGBA[],
    placeholder: [0, 0, 0, 1] as RGBA,
    accent: [0, 0, 0, 1] as RGBA,
    accentSoft: [0, 0, 0, 1] as RGBA,
    offline: [0, 0, 0, 1] as RGBA,
    border: [0, 0, 0, 1] as RGBA,
    raised: [0, 0, 0, 1] as RGBA
  };
  /** How folder groups are drawn (see `drawFolder`). */
  hierarchy: HierarchyStyle = "frames";
  private overlayLayer: Overlay;
  private frames: number[] = [];
  private lastBackground = 0;
  private ro: ResizeObserver;
  private disposed = false;
  private listeners = new AbortController();
  private resized = new Set<ItemNode>();
  private resizeTimer = 0;
  private lastCloudLeft = -1;
  private lastInput = 0;

  constructor(
    private host: HTMLElement,
    private canvas: HTMLCanvasElement,
    overlay: HTMLElement,
    load: Loader,
    private events: SceneEvents
  ) {
    this.renderer = new Renderer(canvas);
    this.textures = new TextureStore(this.renderer.gl, load);
    this.textures.onChange = () => this.invalidate();
    this.textures.isCloud = (p) => this.board?.items.get(p)?.img.onlineOnly ?? false;
    this.textures.onSize = (p, w, h, exact) => this.learnSize(p, w, h, exact);
    this.overlayLayer = new Overlay(overlay);
    this.readColors();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.bindInput();
  }

  /** A file that was online-only at scan time has arrived: give it its real
   *  shape. Layout is redone at most a few times a second while downloads run,
   *  and never in the middle of a drag. */
  private learnSize(path: string, w: number, h: number, exact: boolean) {
    const it = this.board?.items.get(path);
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
    if (!this.resizeTimer) this.resizeTimer = window.setTimeout(() => this.applySizes(), 400);
  }

  private applySizes() {
    this.resizeTimer = 0;
    if (this.disposed || !this.board || !this.resized.size) return;
    // Wait until the person stops dragging, zooming or panning: a group that
    // reflows under the pointer reads as the board jumping around.
    if (this.drag || this.anim || performance.now() - this.lastInput < 1500) {
      this.resizeTimer = window.setTimeout(() => this.applySizes(), 500);
      return;
    }
    const items = [...this.resized].filter((it) => this.board!.items.get(it.path) === it);
    this.resized.clear();
    // Groups keep their width; only the rows inside them reflow.
    for (const g of this.board.groups.values()) if (!g.hasRec) g.keepW = g.w;
    layoutBoard(this.board);
    this.invalidate();
    const stored = items.filter((it) => it.group.mode === "free");
    if (stored.length) this.events.sizesLearned(stored);
  }

  /** Stop or resume background downloads of online-only files. */
  setCloudPaused(paused: boolean) {
    this.textures.cloudPaused = paused;
    this.invalidate();
  }

  readColors() {
    this.colors = {
      bg: parseColor(css("--ui-bg")),
      boxes: [parseColor(css("--ui-surface-1")), parseColor(css("--ui-surface-2")), parseColor(css("--ui-surface-3"))],
      placeholder: parseColor(css("--ui-surface-hover")),
      accent: parseColor(css("--ui-accent")),
      accentSoft: parseColor(css("--ui-accent"), 0.12),
      offline: parseColor(css("--ui-border")),
      border: parseColor(css("--ui-border")),
      raised: parseColor(css("--ui-surface-raised"))
    };
    this.invalidate();
  }

  setBoard(board: Board, keepCamera: boolean) {
    const paths = new Set([...board.items.values()].filter((it) => it.kind === "image").map((it) => it.path));
    this.textures.reserve(paths.size);
    this.textures.retain(paths);
    const old = new Set([...this.selection].map((it) => it.path));
    this.board = board;
    this.selection = new Set([...old].map((p) => board.items.get(p)).filter((x): x is ItemNode => !!x));
    if (this.zoomedOn) this.zoomedOn = board.items.get(this.zoomedOn.path) ?? null;
    this.overlayLayer.prune(board);
    this.setQuery(this.query.join(" "));
    if (!keepCamera) this.fit(false);
    this.lastBackground = 0;
    this.invalidate();
  }

  resize() {
    const r = this.host.getBoundingClientRect();
    this.renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
    this.invalidate();
  }

  invalidate() {
    this.dirty = true;
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  // ---------- camera ----------

  toWorld(sx: number, sy: number) {
    return { x: this.cam.x + sx / this.cam.zoom, y: this.cam.y + sy / this.cam.zoom };
  }

  private cameraFor(x: number, y: number, w: number, h: number, margin: number): Camera {
    return cameraFor({ w: this.renderer.width, h: this.renderer.height }, x, y, w, h, margin);
  }

  /** Glide to a view (instant when `animate` is false). */
  private goTo(to: Camera, animate = true) {
    if (!animate) {
      this.anim = null;
      this.cam = to;
    } else {
      this.anim = { from: { ...this.cam }, to, start: performance.now(), ms: 240 };
    }
    this.invalidate();
  }

  private stepAnimation(now: number) {
    const a = this.anim;
    if (!a) return;
    const t = Math.min(1, (now - a.start) / a.ms);
    this.cam = t >= 1 ? a.to : glide(a.from, a.to, ease(t), { w: this.renderer.width, h: this.renderer.height });
    if (t >= 1) this.anim = null;
    this.dirty = true;
  }

  fit(animate = true) {
    if (!this.board) return;
    const b = boardBounds(this.board);
    this.zoomedOn = null;
    this.goTo(this.cameraFor(b.x, b.y, b.w, b.h, 0.03), animate);
  }

  fitGroup(g: GroupNode) {
    this.goTo(this.cameraFor(g.wx, g.wy, g.w, g.h, 0.04));
  }

  fitItems(items: ItemNode[]) {
    if (!items.length) return this.fit();
    const b = selectionBounds(items);
    this.goTo(this.cameraFor(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0, items.length === 1 ? 0.04 : 0.1));
  }

  /** Double-click: zoom to an image; again (or Esc) goes back. */
  toggleZoom(it: ItemNode) {
    if (this.zoomedOn === it && this.zoomBack) return this.zoomOut();
    if (!this.zoomedOn) this.zoomBack = { ...this.cam };
    this.zoomedOn = it;
    this.fitItems([it]);
  }

  /** Back to the view before the double-click zoom. False when not zoomed. */
  zoomOut(): boolean {
    if (!this.zoomedOn || !this.zoomBack) return false;
    this.goTo(this.zoomBack);
    this.zoomedOn = null;
    this.zoomBack = null;
    return true;
  }

  zoomAt(sx: number, sy: number, factor: number) {
    this.lastInput = performance.now();
    this.anim = null;
    const before = this.toWorld(sx, sy);
    this.cam.zoom = Math.min(8, Math.max(0.005, this.cam.zoom * factor));
    this.cam.x = before.x - sx / this.cam.zoom;
    this.cam.y = before.y - sy / this.cam.zoom;
    this.invalidate();
  }

  // ---------- search ----------

  setQuery(q: string) {
    this.query = q.toLowerCase().split(/\s+/).filter(Boolean);
    this.matches = this.board && this.query.length ? this.board.drawItems.filter((it) => matchesQuery(it, this.query)) : [];
    this.invalidate();
    return this.matches.length;
  }

  private matchIndex = -1;
  nextMatch(step: number) {
    if (!this.matches.length) return null;
    this.matchIndex = (this.matchIndex + step + this.matches.length) % this.matches.length;
    const it = this.matches[this.matchIndex];
    this.select([it]);
    this.fitItems([it]);
    return { index: this.matchIndex, total: this.matches.length };
  }

  // ---------- selection ----------

  select(items: ItemNode[], additive = false) {
    if (!additive) this.selection.clear();
    for (const it of items) this.selection.add(it);
    this.events.selectionChanged(this.selection.size);
    this.invalidate();
  }

  // ---------- frame ----------

  private frame(t: number) {
    this.raf = 0;
    if (this.disposed) return;
    this.frames.push(t);
    while (this.frames.length && t - this.frames[0] > 1000) this.frames.shift();
    this.stepAnimation(performance.now());
    if (this.dirty) {
      this.dirty = false;
      this.draw();
    }
    this.textures.pump();
    if (this.anim) this.invalidate();
    else if (this.textures.busy) setTimeout(() => this.invalidate(), 120);
  }

  private draw() {
    const r = this.renderer;
    const board = this.board;
    r.begin();
    this.textures.beginFrame();
    if (!board) {
      r.flush(this.cam, this.colors.bg);
      return;
    }
    const { cam } = this;
    const { visible, center } = drawBoard(r, this.textures, this.colors, board, cam, this.query, this.hierarchy, this.dropTarget);

    // Background fill: re-rank the rest of the board by distance every so often.
    const now = performance.now();
    if (now - this.lastBackground > 700) {
      this.lastBackground = now;
      const order = board.drawItems
        .filter((it) => it.kind === "image" && !this.textures.atlas.has(it.path))
        .map((it) => ({ p: it.path, d: Math.hypot(it.wx - center.x, it.wy - center.y) }))
        .sort((a, b) => a.d - b.d)
        .map((x) => x.p);
      this.textures.setBackground(order);
    }
    const left = this.textures.cloudLeft;
    if (left !== this.lastCloudLeft) {
      this.lastCloudLeft = left;
      this.events.cloudLeft(left);
    }

    this.overlayLayer.draw(board, cam, { w: r.width, h: r.height }, this.selection, this.hierarchy, this.dropTarget);
    const fps = this.frames.length;
    this.events.stats({ visible, drawCalls: r.drawCalls, fps, atlas: this.textures.atlas.size, loading: this.textures.busy });
  }

  // ---------- input ----------

  private local(e: { clientX: number; clientY: number }) {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private bindInput() {
    const host = this.host;
    const signal = this.listeners.signal;
    host.addEventListener("wheel", (e) => { this.lastInput = performance.now(); this.onWheel(e); }, { passive: false, signal });
    // Controls floating over the canvas (download status, file links) handle their own clicks.
    const onControl = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("[data-canvas-control]");
    host.addEventListener("pointerdown", (e) => !onControl(e) && this.onDown(e), { signal });
    host.addEventListener("pointermove", (e) => { if (this.drag) this.lastInput = performance.now(); this.onMove(e); }, { signal });
    host.addEventListener("pointerup", (e) => this.onUp(e), { signal });
    host.addEventListener("pointercancel", () => { this.drag = null; this.overlayLayer.marquee.hidden = true; }, { signal });
    host.addEventListener("dblclick", (e) => !onControl(e) && this.onDouble(e), { signal });
    host.addEventListener("click", (e) => {
      const open = (e.target as HTMLElement | null)?.closest?.("[data-open]") as HTMLElement | null;
      const it = open && this.board?.items.get(open.dataset.open ?? "");
      if (it) this.events.openFile(it);
    }, { signal });
    host.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (!this.board) return;
      const p = this.local(e);
      const w = this.toWorld(p.x, p.y);
      // A folder name floats over images when zoomed out; it wins, as it does for dragging.
      const labelled = this.labelGroup(e.target);
      const it = labelled ? null : itemAt(this.board, w.x, w.y);
      if (it && !this.selection.has(it)) this.select([it]);
      this.events.contextMenu(it ?? labelled ?? groupAt(this.board, w.x, w.y), { x: e.clientX, y: e.clientY });
    }, { signal });
  }

  private labelGroup(target: EventTarget | null): GroupNode | null {
    const label = (target as HTMLElement | null)?.closest?.(".group-label") as HTMLElement | null;
    return label ? this.board?.groups.get(label.dataset.group ?? "") ?? null : null;
  }

  setSpace(down: boolean) {
    this.space = down;
    this.host.classList.toggle("panning", down);
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    this.anim = null;
    const p = this.local(e);
    const lineScale = e.deltaMode === 1 ? 16 : 1;
    const dx = e.deltaX * lineScale;
    const dy = e.deltaY * lineScale;
    // Pinch arrives as ctrl+wheel; a mouse wheel sends large vertical steps only.
    const mouseWheel = e.deltaMode === 1 || (dx === 0 && Math.abs(dy) >= 40 && Number.isInteger(dy));
    if (e.ctrlKey || e.metaKey || mouseWheel) {
      this.zoomAt(p.x, p.y, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022)));
    } else {
      this.cam.x += dx / this.cam.zoom;
      this.cam.y += dy / this.cam.zoom;
      this.invalidate();
    }
  }

  private startGroupDrag(g: GroupNode, w: { x: number; y: number }) {
    pinAll(this.board!);
    this.drag = { kind: "group", g, sx: w.x, sy: w.y, ox: g.x, oy: g.y, before: snapshot([], [g]), moved: false };
  }

  private onDown(e: PointerEvent) {
    if (!this.board) return;
    const p = this.local(e);
    const w = this.toWorld(p.x, p.y);
    const target = e.target as HTMLElement;
    const handle = target.dataset?.handle;
    // Right-click is left to the contextmenu event; capturing the pointer
    // here would hide which element (a folder name) was clicked.
    if (e.button === 2) return;
    this.anim = null;
    this.host.setPointerCapture(e.pointerId);
    if (e.button === 1 || this.space || (e.button === 0 && e.altKey && e.shiftKey)) {
      this.drag = { kind: "pan", sx: p.x, sy: p.y, cx: this.cam.x, cy: this.cam.y };
      return;
    }
    if (e.button !== 0) return;
    const sel = [...this.selection];
    if (sel.length && handle === "scale") {
      const corner = target.dataset.corner ?? "se";
      const anchor = anchorFor(sel, corner);
      const before = beforeEdit(this.board, sel);
      for (const it of sel) freeze(it.group);
      this.drag = {
        kind: "scale", items: sel, before, ax: anchor.x, ay: anchor.y,
        d0: Math.max(1, Math.hypot(w.x - anchor.x, w.y - anchor.y)),
        starts: new Map(sel.map((it) => [it, { cx: it.wx + it.ww / 2, cy: it.wy + it.wh / 2, w: it.w }]))
      };
      return;
    }
    if (sel.length === 1 && handle === "rotate") {
      const it = sel[0];
      const before = beforeEdit(this.board, sel);
      freeze(it.group);
      this.drag = { kind: "rotate", it, before, a0: Math.atan2(w.y - (it.wy + it.wh / 2), w.x - (it.wx + it.ww / 2)), r0: it.rot };
      return;
    }
    const labelled = this.labelGroup(target);
    if (labelled) return this.startGroupDrag(labelled, w);
    const it = itemAt(this.board, w.x, w.y);
    if (it) {
      if (e.shiftKey || e.metaKey) {
        if (this.selection.has(it)) this.selection.delete(it);
        else this.selection.add(it);
        this.events.selectionChanged(this.selection.size);
      } else if (!this.selection.has(it)) this.select([it]);
      const items = [...this.selection];
      this.drag = {
        kind: "items", sx: w.x, sy: w.y, moved: false, before: null, frames: null,
        starts: new Map(items.map((x) => [x, { x: x.x, y: x.y }]))
      };
      this.invalidate();
      return;
    }
    const header = headerAt(this.board, w.x, w.y);
    if (header) return this.startGroupDrag(header, w);
    this.drag = { kind: "marquee", sx: p.x, sy: p.y, additive: e.shiftKey || e.metaKey };
  }

  private onMove(e: PointerEvent) {
    const d = this.drag;
    if (!d || !this.board) return;
    const p = this.local(e);
    const w = this.toWorld(p.x, p.y);
    const touched = new Set<GroupNode>();
    switch (d.kind) {
      case "pan":
        this.cam.x = d.cx - (p.x - d.sx) / this.cam.zoom;
        this.cam.y = d.cy - (p.y - d.sy) / this.cam.zoom;
        break;
      case "items": {
        const dx = w.x - d.sx;
        const dy = w.y - d.sy;
        if (!d.moved && Math.hypot(dx, dy) * this.cam.zoom < 4) return;
        if (!d.before) {
          // First real movement: remember where every frame was (drop
          // targets are judged against those), then lift the images on top.
          d.frames = new Map(this.board.drawGroups.map((g) => [g, { x0: g.wx, y0: g.wy, x1: g.wx + g.w, y1: g.wy + g.h }]));
          d.before = beforeEdit(this.board, [...d.starts.keys()]);
          for (const it of d.starts.keys()) freeze(it.group);
          const lifted = [...d.starts.keys()].sort((a, b) => a.order - b.order);
          let z = this.board.maxZ;
          for (const it of lifted) it.z = ++z;
          layoutBoard(this.board);
        }
        d.moved = true;
        for (const [it, s] of d.starts) {
          it.x = s.x + dx;
          it.y = s.y + dy;
          touched.add(it.group);
        }
        this.dropTarget = dropTargetAt(d.frames!, [...d.starts.keys()], w);
        break;
      }
      case "group": {
        if (!d.moved && Math.hypot(w.x - d.sx, w.y - d.sy) * this.cam.zoom < 4) return;
        d.moved = true;
        d.g.x = d.ox + (w.x - d.sx);
        d.g.y = d.oy + (w.y - d.sy);
        touched.add(d.g);
        break;
      }
      case "scale": {
        const s = Math.max(0.02, Math.hypot(w.x - d.ax, w.y - d.ay) / d.d0);
        for (const [it, st] of d.starts) {
          it.w = Math.max(12, st.w * s);
          const cx = d.ax + (st.cx - d.ax) * (it.w / st.w);
          const cy = d.ay + (st.cy - d.ay) * (it.w / st.w);
          it.x = cx - it.group.x - it.w / 2;
          it.y = cy - it.group.y - it.w / it.aspect / 2;
          touched.add(it.group);
        }
        break;
      }
      case "rotate": {
        const it = d.it;
        const cx = it.wx + it.ww / 2;
        const cy = it.wy + it.wh / 2;
        let rot = d.r0 + ((Math.atan2(w.y - cy, w.x - cx) - d.a0) * 180) / Math.PI;
        if (e.shiftKey) rot = Math.round(rot / 15) * 15;
        it.rot = ((rot % 360) + 540) % 360 - 180;
        touched.add(it.group);
        break;
      }
      case "marquee": {
        const m = this.overlayLayer.marquee;
        const x = Math.min(d.sx, p.x), y = Math.min(d.sy, p.y);
        Object.assign(m.style, { transform: `translate(${x}px, ${y}px)`, width: `${Math.abs(p.x - d.sx)}px`, height: `${Math.abs(p.y - d.sy)}px` });
        m.hidden = Math.hypot(p.x - d.sx, p.y - d.sy) < 4;
        return;
      }
    }
    for (const g of touched) layoutGroup(g);
    this.invalidate();
  }

  private onUp(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.board) return;
    const p = this.local(e);
    const board = this.board;
    const emit = (before: Snapshot) => {
      layoutBoard(board);
      this.events.edit({ before, after: snapshot(before.items.keys(), before.groups.keys()) });
    };
    switch (d.kind) {
      case "items": {
        if (!d.moved || !d.before) {
          if (!(e.shiftKey || e.metaKey)) {
            const w = this.toWorld(p.x, p.y);
            const it = itemAt(board, w.x, w.y);
            if (it) this.select([it]);
          }
          break;
        }
        const target = this.dropTarget;
        this.dropTarget = null;
        const items = [...d.starts.keys()];
        if (target && items.every((it) => it.group !== target)) {
          const w = this.toWorld(p.x, p.y);
          applySnapshot(board, d.before);
          this.events.moveFiles(items, target, e.altKey, w);
          break;
        }
        emit(d.before);
        break;
      }
      case "group":
        if (d.moved) emit(d.before);
        else this.select(d.g.items, e.shiftKey || e.metaKey);
        break;
      case "scale":
      case "rotate":
        emit(d.before);
        break;
      case "marquee": {
        this.overlayLayer.marquee.hidden = true;
        const a = this.toWorld(Math.min(d.sx, p.x), Math.min(d.sy, p.y));
        const b = this.toWorld(Math.max(d.sx, p.x), Math.max(d.sy, p.y));
        if (Math.hypot(p.x - d.sx, p.y - d.sy) < 4) {
          if (!d.additive) this.select([]);
          break;
        }
        const hits = board.drawItems.filter((it) => it.maxX >= a.x && it.minX <= b.x && it.maxY >= a.y && it.minY <= b.y);
        this.select(hits, d.additive);
        break;
      }
    }
    this.invalidate();
  }

  private onDouble(e: MouseEvent) {
    if (!this.board) return;
    const p = this.local(e);
    const w = this.toWorld(p.x, p.y);
    const labelled = this.labelGroup(e.target);
    if (labelled) return this.fitGroup(labelled);
    const it = itemAt(this.board, w.x, w.y);
    if (it) return it.kind === "file" ? this.events.openFile(it) : this.toggleZoom(it);
    const g = headerAt(this.board, w.x, w.y);
    if (g) this.fitGroup(g);
  }

  /** Change the selection's layout as one undoable edit (flip, arrange, ...). */
  transformSelection(fn: (items: ItemNode[]) => void) {
    if (!this.board || !this.selection.size) return;
    const items = [...this.selection];
    const before = beforeEdit(this.board, items);
    for (const it of items) freeze(it.group);
    layoutBoard(this.board);
    fn(items);
    layoutBoard(this.board);
    this.events.edit({ before, after: snapshot(before.items.keys(), before.groups.keys()) });
    this.invalidate();
  }

  dispose() {
    this.disposed = true;
    this.listeners.abort();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.clearTimeout(this.resizeTimer);
    this.textures.dispose();
    this.overlayLayer.dispose();
  }
}
