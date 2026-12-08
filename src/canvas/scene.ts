import {
  type Board, type GroupNode, type ItemNode, boardBounds, freeze, groupAt, headerAt, itemAt, layoutBoard,
  matchesQuery
} from "../lib/board.js";
import type { Loader } from "./textures";
import { TextureStore } from "./textures.js";
import { drawBoard } from "./draw.js";
import { SizeLearner } from "./sizes.js";
import { type Change, type Snapshot, applySnapshot, beforeEdit, snapshot } from "./edits.js";

export { type Change, type Snapshot, applySnapshot, snapshot };
import { Overlay, selectionBounds } from "./overlay.js";
import { cameraFor, ease, glide } from "./camera.js";
import { type Camera, type RGBA, Renderer, parseColor } from "./renderer.js";
import { CropTool } from "./cropTool.js";
import { type Drag, onDown, onMove, onUp } from "./drag.js";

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
  /** Color picker: the color under the pointer (null off the canvas), and a click. */
  colorAt(rgb: [number, number, number] | null, at: { x: number; y: number }): void;
  colorPicked(rgb: [number, number, number]): void;
  /** Cropping started or ended. */
  cropping(on: boolean): void;
  /** Images dragged out of the window: start a drag to other apps. True if it started. */
  dragOut(items: ItemNode[]): boolean;
  /** The collapse arrow on a folder's name. */
  toggleCollapse(path: string): void;
  /** A folder dropped into another ("" = the board folder); `at` is where its frame goes. */
  moveFolder(g: GroupNode, toParent: string, at: { x: number; y: number }): void;
}

/** A virtual group as drawn: a frame around its members. */
export interface VGroupView {
  id: string;
  name: string;
  members: ItemNode[];
}

export type HierarchyStyle = import("../lib/prefs").FolderStyle;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name);

export class Scene {
  readonly renderer: Renderer;
  readonly textures: TextureStore;
  board: Board | null = null;
  cam: Camera = { x: 0, y: 0, zoom: 0.2 };
  selection = new Set<ItemNode>();
  query: string[] = [];
  private matches: ItemNode[] = [];
  drag: Drag | null = null;
  dropTarget: GroupNode | null = null;
  /** Where a drop would move files or a folder once the pointer has rested
   *  ("top" = out to the board folder), and the hint shown by the pointer. */
  dropTo: GroupNode | "top" | null = null;
  dropHint: { text: string; x: number; y: number } | null = null;

  clearDrop() {
    this.dropTarget = null;
    this.dropTo = null;
    this.dropHint = null;
  }
  private dirty = true;
  private raf = 0;
  space = false;
  anim: { from: Camera; to: Camera; start: number; ms: number } | null = null;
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
  overlayLayer: Overlay;
  private frames: number[] = [];
  private lastBackground = 0;
  private ro: ResizeObserver;
  private disposed = false;
  private listeners = new AbortController();
  private sizes: SizeLearner;
  private lastCloudLeft = -1;
  lastInput = 0;
  cropTool: CropTool;
  /** Virtual groups (frames around chosen images, any folder). */
  vgroups: VGroupView[] = [];
  /** Canvas lock (personal): nothing moves; dragging pans. */
  canvasLocked = false;
  /** Called after each frame (notes follow the camera). */
  afterDraw: (cam: Camera, view: { w: number; h: number }) => void = () => {};
  /** More layers that follow the camera (drawn marks, playing videos). */
  followers = new Set<(cam: Camera, view: { w: number; h: number }) => void>();
  /** Alignment guides while dragging (world coordinates). */
  guides: { x: number[]; y: number[] } = { x: [], y: [] };
  /** Color picker on: the pointer samples what's on screen. */
  picking = false;
  pointer: { x: number; y: number } | null = null;
  /** Last pointer position over the canvas (local), for hints. */
  lastPointer = { x: 0, y: 0 };
  lastColor: [number, number, number] | null = null;

  constructor(
    readonly host: HTMLElement,
    private canvas: HTMLCanvasElement,
    overlay: HTMLElement,
    load: Loader,
    readonly events: SceneEvents
  ) {
    this.renderer = new Renderer(canvas);
    this.textures = new TextureStore(this.renderer.gl, load);
    this.textures.onChange = () => this.invalidate();
    this.textures.isCloud = (p) => this.board?.items.get(p)?.img.onlineOnly ?? false;
    this.sizes = new SizeLearner(
      () => this.board,
      () => !!this.drag || !!this.anim || performance.now() - this.lastInput < 1500,
      (stored) => {
        this.invalidate();
        if (stored.length) this.events.sizesLearned(stored);
      }
    );
    this.textures.onSize = (p, w, h, exact) => this.sizes.learn(p, w, h, exact);
    this.overlayLayer = new Overlay(overlay);
    this.cropTool = new CropTool(overlay);
    this.readColors();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.bindInput();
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
    const paths = new Map<string, string>();
    for (const it of board.items.values()) if (it.kind === "image") paths.set(it.path, `${it.img.size}:${it.img.mtime}`);
    this.textures.reserve(paths.size);
    this.textures.retain(paths);
    const old = new Set([...this.selection].map((it) => it.key));
    const same = board === this.board;
    this.board = board;
    this.selection = new Set([...old].map((p) => board.items.get(p)).filter((x): x is ItemNode => !!x));
    if (this.selection.size !== old.size) this.events.selectionChanged(this.selection.size);
    // A drag that started on an old board would edit nodes that are gone.
    // (The same board refreshed, as when notes or learned sizes save, keeps it.)
    if (!same && this.drag && this.drag.kind !== "pan" && this.drag.kind !== "marquee") {
      this.drag = null;
      this.clearDrop();
    }
    if (this.zoomedOn) this.zoomedOn = board.items.get(this.zoomedOn.key) ?? null;
    if (this.cropTool.active) {
      this.cropTool.abandon();
      this.events.cropping(false);
    }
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
        .filter((it) => it.kind === "image" && !it.inst && !this.textures.atlas.has(it.path))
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

    const cropping = this.cropTool.active;
    this.overlayLayer.draw(board, cam, { w: r.width, h: r.height }, cropping ? new Set() : this.selection, this.hierarchy, this.dropTarget, {
      locked: this.canvasLocked, guides: this.guides, vgroups: this.vgroups, hint: this.dropHint
    });
    this.afterDraw(cam, { w: r.width, h: r.height });
    for (const f of this.followers) f(cam, { w: r.width, h: r.height });
    if (cropping) this.cropTool.draw(cam);
    // The drawing buffer can only be read now, before the browser shows it.
    if (this.picking && this.pointer) {
      this.lastColor = r.readPixel(this.pointer.x, this.pointer.y);
      this.events.colorAt(this.lastColor, this.pointer);
    }
    const fps = this.frames.length;
    this.events.stats({ visible, drawCalls: r.drawCalls, fps, atlas: this.textures.atlas.size, loading: this.textures.busy });
  }

  // ---------- input ----------

  local(e: { clientX: number; clientY: number }) {
    const r = this.host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private bindInput() {
    const host = this.host;
    const signal = this.listeners.signal;
    host.addEventListener("wheel", (e) => { this.lastInput = performance.now(); this.onWheel(e); }, { passive: false, signal });
    // Controls floating over the canvas (download status, file links) handle their own clicks.
    const onControl = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("[data-canvas-control]");
    host.addEventListener("pointerdown", (e) => !onControl(e) && onDown(this, e), { signal });
    host.addEventListener("pointermove", (e) => { if (this.drag) this.lastInput = performance.now(); onMove(this, e); }, { signal });
    host.addEventListener("pointerup", (e) => onUp(this, e), { signal });
    host.addEventListener("pointercancel", () => this.cancelDrag(), { signal });
    host.addEventListener("pointerleave", () => {
      if (!this.picking) return;
      this.pointer = null;
      this.lastColor = null;
      this.events.colorAt(null, { x: 0, y: 0 });
    }, { signal });
    host.addEventListener("dblclick", (e) => !onControl(e) && this.onDouble(e), { signal });
    host.addEventListener("click", (e) => {
      const fold = (e.target as HTMLElement | null)?.closest?.("[data-collapse]") as HTMLElement | null;
      if (fold) return this.events.toggleCollapse(fold.dataset.collapse ?? "");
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

  labelGroup(target: EventTarget | null): GroupNode | null {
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

  /** Drop a drag in progress and put everything back (Escape, or the
   *  system took the pointer away). True if there was one. */
  cancelDrag(): boolean {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    this.clearDrop();
    this.guides = { x: [], y: [] };
    this.overlayLayer.marquee.hidden = true;
    const before = "before" in d ? d.before : null;
    if (before && this.board) applySnapshot(this.board, before);
    this.invalidate();
    return true;
  }

  private onDouble(e: MouseEvent) {
    if (!this.board || this.picking) return;
    if (this.cropTool.active) return this.endCrop(true);
    const p = this.local(e);
    const w = this.toWorld(p.x, p.y);
    const labelled = this.labelGroup(e.target);
    if (labelled) return this.fitGroup(labelled);
    const it = itemAt(this.board, w.x, w.y);
    if (it) return it.kind === "file" ? this.events.openFile(it) : this.toggleZoom(it);
    const g = headerAt(this.board, w.x, w.y);
    if (g) this.fitGroup(g);
  }

  /** Change the selection's layout as one undoable edit (flip, arrange, ...).
   *  Locked images (and everything, on a locked canvas) are left out unless
   *  `includeLocked` (for changes that don't move anything: lock, opacity, gray). */
  transformSelection(fn: (items: ItemNode[]) => void, includeLocked = false) {
    if (!this.board || !this.selection.size) return;
    const items = includeLocked ? [...this.selection] : [...this.selection].filter((it) => !it.locked && !this.canvasLocked);
    if (!items.length) return;
    const before = beforeEdit(this.board, items);
    for (const it of items) freeze(it.group);
    layoutBoard(this.board);
    fn(items);
    layoutBoard(this.board);
    this.events.edit({ before, after: snapshot(before.items.keys(), before.groups.keys()) });
    this.invalidate();
  }

  // ---------- crop, grayscale, color picker ----------

  get cropping() {
    return this.cropTool.active;
  }

  /** Crop one image (shows the whole picture with crop handles). */
  startCrop(it: ItemNode) {
    if (!this.board || it.kind !== "image") return;
    if (this.cropTool.active) this.endCrop(true);
    this.cancelDrag();
    this.select([it]);
    this.cropTool.begin(this.board, it);
    this.events.cropping(true);
    this.invalidate();
  }

  /** Keep (Enter, click outside) or cancel (Esc) the crop in progress. */
  endCrop(keep: boolean) {
    if (!this.board || !this.cropTool.active) return;
    const change = this.cropTool.end(this.board, keep);
    if (change) this.events.edit(change);
    this.events.cropping(false);
    this.invalidate();
  }

  /** Show the whole picture again while cropping. */
  resetPendingCrop() {
    this.cropTool.reset();
    this.invalidate();
  }

  /** Every image in grayscale: a personal view setting, never saved to the board. */
  setGrayAll(on: boolean) {
    this.renderer.grayAll = on;
    this.invalidate();
  }

  setVGroups(v: VGroupView[]) {
    this.vgroups = v;
    this.invalidate();
  }

  /** Glide to a saved view: a world rectangle. */
  goToRect(x: number, y: number, w: number, h: number) {
    this.zoomedOn = null;
    this.goTo(this.cameraFor(x, y, w, h, 0));
  }

  /** The world rectangle on screen now. */
  viewRect() {
    return { x: this.cam.x, y: this.cam.y, w: this.renderer.width / this.cam.zoom, h: this.renderer.height / this.cam.zoom };
  }

  setCanvasLocked(on: boolean) {
    this.canvasLocked = on;
    if (on) this.cancelDrag();
    this.host.classList.toggle("locked", on);
    this.invalidate();
  }

  setPicking(on: boolean) {
    this.picking = on;
    this.host.classList.toggle("picking", on);
    if (!on) {
      this.pointer = null;
      this.lastColor = null;
    }
    this.invalidate();
  }

  dispose() {
    this.disposed = true;
    this.listeners.abort();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.sizes.dispose();
    this.textures.dispose();
    this.overlayLayer.dispose();
  }
}
