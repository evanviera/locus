import {
  type GroupNode, type ItemNode, freeze, headerAt, itemAt, layoutBoard, layoutGroup, pinAll
} from "../lib/board.js";
import { type Snapshot, applySnapshot, beforeEdit, snapshot } from "./edits.js";
import { type Rect, anchorFor, dropTargetAt, folderDropAt } from "./picking.js";
import type { Scene } from "./scene";
import { type SnapTargets, snapBox, snapTargets } from "./snap.js";
import { spacing } from "../lib/spacing.js";
import { selectionBounds } from "./overlay.js";
import { descendants } from "../lib/tree.js";

// Pointer input on the canvas: what a press grabs (an image, a group's name,
// a handle, the crop, empty canvas), dragging it, and what letting go does.
// Moved out of scene.ts to keep it small; these work on the scene's state.

/** How long the pointer rests on a folder before a drop would move files into it. */
export const DROP_DWELL = 450;

type DropTo = GroupNode | "top" | null;

/** Every visible frame as it is now: drop targets are judged against these,
 *  so frames growing around the dragged things don't change the answer. */
function startFrames(s: Scene): Map<GroupNode, Rect> {
  return new Map(s.board!.drawGroups.filter((g) => !g.hidden).map((g) => [g, { x0: g.wx, y0: g.wy, x1: g.wx + g.w, y1: g.wy + g.h }]));
}

/** A drop target lights up (with a hint by the pointer) only once the
 *  pointer has rested on it, so passing over frames doesn't flash them. */
function rest(s: Scene, d: { cand?: DropTo; dwell?: ReturnType<typeof setTimeout> }, cand: DropTo, p: { x: number; y: number }, text: (t: GroupNode | "top") => string) {
  if (cand === d.cand) {
    if (s.dropHint) s.dropHint = { ...s.dropHint, x: p.x, y: p.y };
    return;
  }
  d.cand = cand;
  s.clearDrop();
  clearTimeout(d.dwell);
  if (!cand) return;
  d.dwell = setTimeout(() => {
    if (s.drag !== d || d.cand !== cand) return;
    s.dropTo = cand;
    s.dropTarget = cand === "top" ? null : cand;
    s.dropHint = { text: text(cand), x: s.lastPointer.x, y: s.lastPointer.y };
    s.invalidate();
  }, DROP_DWELL);
}

export type Drag =
  | { kind: "pan"; sx: number; sy: number; cx: number; cy: number }
  | {
      kind: "items"; sx: number; sy: number; moved: boolean; before: Snapshot | null; starts: Map<ItemNode, { x: number; y: number }>; frames: Map<GroupNode, Rect> | null;
      /** Moving a virtual group: never a drop onto a folder. */
      noDrop?: boolean;
      snap?: SnapTargets | null;
      box0?: { x0: number; y0: number; x1: number; y1: number };
      /** The folder under the pointer, and the timer that lights it up once the pointer rests there. */
      cand?: DropTo;
      dwell?: ReturnType<typeof setTimeout>;
    }
  | {
      kind: "group"; g: GroupNode; sx: number; sy: number; starts: Map<GroupNode, { x: number; y: number }>; before: Snapshot; moved: boolean;
      frames?: Map<GroupNode, Rect>; cand?: DropTo; dwell?: ReturnType<typeof setTimeout>;
    }
  | { kind: "scale"; items: ItemNode[]; before: Snapshot; ax: number; ay: number; d0: number; starts: Map<ItemNode, { cx: number; cy: number; w: number }>; moved?: boolean }
  | { kind: "rotate"; it: ItemNode; before: Snapshot; a0: number; r0: number; moved?: boolean }
  | { kind: "marquee"; sx: number; sy: number; additive: boolean };

export function startGroupDrag(s: Scene, g: GroupNode, w: { x: number; y: number }) {
  pinAll(s.board!);
  // Everything inside the folder comes along.
  const all = [g, ...descendants(g)];
  s.drag = { kind: "group", g, sx: w.x, sy: w.y, starts: new Map(all.map((n) => [n, { x: n.x, y: n.y }])), before: snapshot([], all), moved: false };
}

function startItemsDrag(s: Scene, w: { x: number; y: number }, items: ItemNode[], noDrop: boolean) {
  s.drag = {
    kind: "items", sx: w.x, sy: w.y, moved: false, before: null, frames: null, noDrop,
    starts: new Map(items.map((x) => [x, { x: x.x, y: x.y }]))
  };
}

export function onDown(s: Scene, e: PointerEvent) {
  if (!s.board) return;
  // A press anywhere on the canvas ends editing a note (folder names and
  // handles keep the pointer, so the note wouldn't lose focus by itself).
  const active = document.activeElement as HTMLElement | null;
  if (active?.classList.contains("note-edit")) active.blur();
  const p = s.local(e);
  const w = s.toWorld(p.x, p.y);
  const target = e.target as HTMLElement;
  const handle = target.dataset?.handle;
  // Right-click is left to the contextmenu event; capturing the pointer
  // here would hide which element (a folder name) was clicked.
  if (e.button === 2) return;
  s.anim = null;
  if (s.picking && e.button === 0) {
    if (s.lastColor) s.events.colorPicked(s.lastColor);
    return;
  }
  if (s.cropTool.active && e.button === 0) {
    if (s.cropTool.down(target, w) === "outside") s.endCrop(true);
    else s.host.setPointerCapture(e.pointerId);
    return;
  }
  s.host.setPointerCapture(e.pointerId);
  const pan = () => (s.drag = { kind: "pan", sx: p.x, sy: p.y, cx: s.cam.x, cy: s.cam.y });
  if (e.button === 1 || s.space || (e.button === 0 && e.altKey && e.shiftKey)) {
    pan();
    return;
  }
  if (e.button !== 0) return;
  if (s.search) return searchDown(s, e, w, pan);
  const sel = [...s.selection];
  const frozen = s.canvasLocked || sel.some((it) => it.locked);
  if (handle && frozen) return;
  const vlabel = target.closest?.(".vgroup-label") as HTMLElement | null;
  const vg = vlabel && s.vgroups.find((v) => v.id === vlabel.dataset.vgroup);
  if (vg) {
    s.select(vg.members, e.shiftKey || e.metaKey);
    if (s.canvasLocked || vg.members.some((it) => it.locked)) return void pan();
    startItemsDrag(s, w, vg.members, true);
    return;
  }
  if (sel.length && handle === "scale") {
    const corner = target.dataset.corner ?? "se";
    const anchor = anchorFor(sel, corner);
    const before = beforeEdit(s.board, sel);
    for (const it of sel) freeze(it.group);
    s.drag = {
      kind: "scale", items: sel, before, ax: anchor.x, ay: anchor.y,
      d0: Math.max(1, Math.hypot(w.x - anchor.x, w.y - anchor.y)),
      starts: new Map(sel.map((it) => [it, { cx: it.wx + it.ww / 2, cy: it.wy + it.wh / 2, w: it.w }]))
    };
    return;
  }
  if (sel.length === 1 && handle === "rotate") {
    const it = sel[0];
    const before = beforeEdit(s.board, sel);
    freeze(it.group);
    s.drag = { kind: "rotate", it, before, a0: Math.atan2(w.y - (it.wy + it.wh / 2), w.x - (it.wx + it.ww / 2)), r0: it.rot };
    return;
  }
  const labelled = s.labelGroup(target);
  if (labelled) return s.canvasLocked ? void pan() : startGroupDrag(s, labelled, w);
  const it = itemAt(s.board, w.x, w.y);
  if (it) {
    if (e.shiftKey || e.metaKey) {
      if (s.selection.has(it)) s.selection.delete(it);
      else s.selection.add(it);
      s.events.selectionChanged(s.selection.size);
    } else if (!s.selection.has(it)) s.select([it]);
    // A locked image (or a locked canvas) is selected but never moved: the drag pans.
    const items = [...s.selection];
    if (s.canvasLocked || items.some((x) => x.locked)) {
      pan();
      s.invalidate();
      return;
    }
    startItemsDrag(s, w, items, false);
    s.invalidate();
    return;
  }
  const header = headerAt(s.board, w.x, w.y);
  if (header) return s.canvasLocked ? void pan() : startGroupDrag(s, header, w);
  s.drag = { kind: "marquee", sx: p.x, sy: p.y, additive: e.shiftKey || e.metaKey };
}

/** Search results are a view, not the board: a press selects, and dragging
 *  pans (nothing can be moved or resized there). */
function searchDown(s: Scene, e: PointerEvent, w: { x: number; y: number }, pan: () => void) {
  const it = s.real(itemAt(s.view!, w.x, w.y));
  if (it) {
    if (e.shiftKey || e.metaKey) {
      if (s.selection.has(it)) s.selection.delete(it);
      else s.selection.add(it);
      s.events.selectionChanged(s.selection.size);
    } else s.select([it]);
  } else if (!e.shiftKey && !e.metaKey && s.selection.size && !s.labelGroup(e.target)) {
    s.select([]);
  }
  pan();
  s.invalidate();
}

export function onMove(s: Scene, e: PointerEvent) {
  s.lastPointer = s.local(e);
  if (s.picking) {
    s.pointer = s.local(e);
    s.invalidate();
  }
  if (s.cropTool.active) {
    const c = s.local(e);
    if (s.cropTool.move(s.toWorld(c.x, c.y))) s.invalidate();
    return;
  }
  const d = s.drag;
  if (!d || !s.board) return;
  const p = s.local(e);
  const w = s.toWorld(p.x, p.y);
  const touched = new Set<GroupNode>();
  switch (d.kind) {
    case "pan":
      s.cam.x = d.cx - (p.x - d.sx) / s.cam.zoom;
      s.cam.y = d.cy - (p.y - d.sy) / s.cam.zoom;
      break;
    case "items": {
      const dx = w.x - d.sx;
      const dy = w.y - d.sy;
      if (!d.moved && Math.hypot(dx, dy) * s.cam.zoom < 4) return;
      if (!d.before) {
        // First real movement: remember where every frame was (drop
        // targets are judged against those), then lift the images on top.
        d.frames = startFrames(s);
        d.before = beforeEdit(s.board, [...d.starts.keys()]);
        for (const it of d.starts.keys()) freeze(it.group);
        const lifted = [...d.starts.keys()].sort((a, b) => a.order - b.order);
        let z = s.board.maxZ;
        for (const it of lifted) it.z = ++z;
        layoutBoard(s.board);
      }
      d.moved = true;
      const moving = [...d.starts.keys()];
      // Dragged out of the window: hand the files to the other app.
      if (outsideWindow(e) && !d.noDrop && s.events.dragOut(moving)) {
        s.cancelDrag();
        return;
      }
      if (!d.snap) {
        const r = s.renderer;
        d.snap = snapTargets(s.board, new Set(moving), { x0: s.cam.x, y0: s.cam.y, x1: s.cam.x + r.width / s.cam.zoom, y1: s.cam.y + r.height / s.cam.zoom });
        d.box0 = selectionBounds(moving);
      }
      let sdx = dx;
      let sdy = dy;
      s.guides = { x: [], y: [] };
      const sp = spacing();
      if (sp.snap && !(e.metaKey || e.ctrlKey) && d.box0) {
        const b = d.box0;
        const hit = snapBox(d.snap, { x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy }, sp.snapDistance / s.cam.zoom);
        sdx += hit.dx;
        sdy += hit.dy;
        s.guides = { x: hit.gx, y: hit.gy };
      }
      for (const [it, st] of d.starts) {
        it.x = st.x + sdx;
        it.y = st.y + sdy;
        touched.add(it.group);
      }
      // Instances never move their file, so they have no drop target.
      const cand = d.noDrop || moving.some((it) => it.inst) ? null : dropTargetAt(d.frames!, moving, w);
      const what = moving.length === 1 ? `“${moving[0].img.name}”` : `${moving.length} files`;
      rest(s, d, cand, p, (t) => `${e.altKey ? "Copy" : "Move"} ${what} to “${t === "top" ? "" : t.name}”`);
      break;
    }
    case "group": {
      if (!d.moved && Math.hypot(w.x - d.sx, w.y - d.sy) * s.cam.zoom < 4) return;
      if (!d.moved) d.frames = startFrames(s);
      d.moved = true;
      for (const [n, st] of d.starts) {
        n.x = st.x + (w.x - d.sx);
        n.y = st.y + (w.y - d.sy);
        touched.add(n);
      }
      // Rest on another folder to move this one into it on disk, or, for a
      // folder inside another, outside its parent to move it out.
      const g = d.g;
      rest(s, d, folderDropAt(d.frames!, g, w), p, (t) => (t === "top" ? `Move “${g.name}” out to the board folder` : `Move “${g.name}” into “${t.name}”`));
      break;
    }
    case "scale": {
      d.moved = true;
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
      d.moved = true;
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
      const m = s.overlayLayer.marquee;
      const x = Math.min(d.sx, p.x), y = Math.min(d.sy, p.y);
      Object.assign(m.style, { transform: `translate(${x}px, ${y}px)`, width: `${Math.abs(p.x - d.sx)}px`, height: `${Math.abs(p.y - d.sy)}px` });
      m.hidden = Math.hypot(p.x - d.sx, p.y - d.sy) < 4;
      return;
    }
  }
  // Innermost first, so each folder's frame takes in its subfolders' new frames.
  for (const g of [...touched].sort((a, b) => b.depth - a.depth)) layoutGroup(g);
  s.invalidate();
}

export function onUp(s: Scene, e: PointerEvent) {
  if (s.cropTool.active) {
    s.cropTool.up();
    return;
  }
  const d = s.drag;
  s.drag = null;
  s.guides = { x: [], y: [] };
  if (d?.kind === "items" || d?.kind === "group") clearTimeout(d.dwell);
  if (!d || !s.board) return;
  const p = s.local(e);
  const board = s.board;
  const emit = (before: Snapshot) => {
    layoutBoard(board);
    s.events.edit({ before, after: snapshot(before.items.keys(), before.groups.keys()) });
  };
  switch (d.kind) {
    case "items": {
      if (!d.moved || !d.before) {
        if (!(e.shiftKey || e.metaKey)) {
          const w = s.toWorld(p.x, p.y);
          const it = itemAt(board, w.x, w.y);
          if (it) s.select([it]);
        }
        break;
      }
      const target = s.dropTo === "top" ? null : s.dropTo;
      s.clearDrop();
      const items = [...d.starts.keys()];
      if (target && !d.noDrop && !items.some((it) => it.inst) && items.every((it) => it.group !== target)) {
        const w = s.toWorld(p.x, p.y);
        applySnapshot(board, d.before);
        s.events.moveFiles(items, target, e.altKey, w);
        break;
      }
      emit(d.before);
      break;
    }
    case "group": {
      clearTimeout(d.dwell);
      const to = s.dropTo;
      s.clearDrop();
      if (d.moved && to) {
        const at = { x: d.g.wx, y: d.g.wy };
        applySnapshot(board, d.before);
        s.events.moveFolder(d.g, to === "top" ? "" : to.path, at);
        break;
      }
      if (d.moved) emit(d.before);
      // A click on a folded folder opens it again; on an open one, selects its images.
      else if (d.g.collapsed) s.events.toggleCollapse(d.g.path);
      else s.select(d.g.items, e.shiftKey || e.metaKey);
      break;
    }
    case "scale":
    case "rotate":
      // A click on a handle that didn't drag changes nothing (and keeps a
      // tidy folder tidy).
      if (d.moved) emit(d.before);
      else applySnapshot(board, d.before);
      break;
    case "marquee": {
      s.overlayLayer.marquee.hidden = true;
      const a = s.toWorld(Math.min(d.sx, p.x), Math.min(d.sy, p.y));
      const b = s.toWorld(Math.max(d.sx, p.x), Math.max(d.sy, p.y));
      if (Math.hypot(p.x - d.sx, p.y - d.sy) < 4) {
        if (!d.additive) s.select([]);
        break;
      }
      const hits = board.drawItems.filter((it) => it.maxX >= a.x && it.minX <= b.x && it.maxY >= a.y && it.minY <= b.y);
      s.select(hits, d.additive);
      break;
    }
  }
  s.invalidate();
}


/** The pointer has left the window (it is captured, so moves still arrive). */
function outsideWindow(e: PointerEvent) {
  return e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
}
