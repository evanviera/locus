import {
  type GroupNode, type ItemNode, freeze, headerAt, itemAt, layoutBoard, layoutGroup, pinAll
} from "../lib/board.js";
import { type Snapshot, applySnapshot, beforeEdit, snapshot } from "./edits.js";
import { type Rect, anchorFor, dropTargetAt } from "./picking.js";
import type { Scene } from "./scene";

// Pointer input on the canvas: what a press grabs (an image, a group's name,
// a handle, the crop, empty canvas), dragging it, and what letting go does.
// Moved out of scene.ts to keep it small; these work on the scene's state.

export type Drag =
  | { kind: "pan"; sx: number; sy: number; cx: number; cy: number }
  | { kind: "items"; sx: number; sy: number; moved: boolean; before: Snapshot | null; starts: Map<ItemNode, { x: number; y: number }>; frames: Map<GroupNode, Rect> | null }
  | { kind: "group"; g: GroupNode; sx: number; sy: number; ox: number; oy: number; before: Snapshot; moved: boolean }
  | { kind: "scale"; items: ItemNode[]; before: Snapshot; ax: number; ay: number; d0: number; starts: Map<ItemNode, { cx: number; cy: number; w: number }>; moved?: boolean }
  | { kind: "rotate"; it: ItemNode; before: Snapshot; a0: number; r0: number; moved?: boolean }
  | { kind: "marquee"; sx: number; sy: number; additive: boolean };

export function startGroupDrag(s: Scene, g: GroupNode, w: { x: number; y: number }) {
  pinAll(s.board!);
  s.drag = { kind: "group", g, sx: w.x, sy: w.y, ox: g.x, oy: g.y, before: snapshot([], [g]), moved: false };
}

export function onDown(s: Scene, e: PointerEvent) {
  if (!s.board) return;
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
  if (e.button === 1 || s.space || (e.button === 0 && e.altKey && e.shiftKey)) {
    s.drag = { kind: "pan", sx: p.x, sy: p.y, cx: s.cam.x, cy: s.cam.y };
    return;
  }
  if (e.button !== 0) return;
  const sel = [...s.selection];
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
  if (labelled) return startGroupDrag(s, labelled, w);
  const it = itemAt(s.board, w.x, w.y);
  if (it) {
    if (e.shiftKey || e.metaKey) {
      if (s.selection.has(it)) s.selection.delete(it);
      else s.selection.add(it);
      s.events.selectionChanged(s.selection.size);
    } else if (!s.selection.has(it)) s.select([it]);
    const items = [...s.selection];
    s.drag = {
      kind: "items", sx: w.x, sy: w.y, moved: false, before: null, frames: null,
      starts: new Map(items.map((x) => [x, { x: x.x, y: x.y }]))
    };
    s.invalidate();
    return;
  }
  const header = headerAt(s.board, w.x, w.y);
  if (header) return startGroupDrag(s, header, w);
  s.drag = { kind: "marquee", sx: p.x, sy: p.y, additive: e.shiftKey || e.metaKey };
}

export function onMove(s: Scene, e: PointerEvent) {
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
        d.frames = new Map(s.board.drawGroups.map((g) => [g, { x0: g.wx, y0: g.wy, x1: g.wx + g.w, y1: g.wy + g.h }]));
        d.before = beforeEdit(s.board, [...d.starts.keys()]);
        for (const it of d.starts.keys()) freeze(it.group);
        const lifted = [...d.starts.keys()].sort((a, b) => a.order - b.order);
        let z = s.board.maxZ;
        for (const it of lifted) it.z = ++z;
        layoutBoard(s.board);
      }
      d.moved = true;
      for (const [it, s] of d.starts) {
        it.x = s.x + dx;
        it.y = s.y + dy;
        touched.add(it.group);
      }
      // Instances never move their file, so they have no drop target.
      const moving = [...d.starts.keys()];
      s.dropTarget = moving.some((it) => it.inst) ? null : dropTargetAt(d.frames!, moving, w);
      break;
    }
    case "group": {
      if (!d.moved && Math.hypot(w.x - d.sx, w.y - d.sy) * s.cam.zoom < 4) return;
      d.moved = true;
      d.g.x = d.ox + (w.x - d.sx);
      d.g.y = d.oy + (w.y - d.sy);
      touched.add(d.g);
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
  for (const g of touched) layoutGroup(g);
  s.invalidate();
}

export function onUp(s: Scene, e: PointerEvent) {
  if (s.cropTool.active) {
    s.cropTool.up();
    return;
  }
  const d = s.drag;
  s.drag = null;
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
      const target = s.dropTarget;
      s.dropTarget = null;
      const items = [...d.starts.keys()];
      if (target && !items.some((it) => it.inst) && items.every((it) => it.group !== target)) {
        const w = s.toWorld(p.x, p.y);
        applySnapshot(board, d.before);
        s.events.moveFiles(items, target, e.altKey, w);
        break;
      }
      emit(d.before);
      break;
    }
    case "group":
      if (d.moved) emit(d.before);
      else s.select(d.g.items, e.shiftKey || e.metaKey);
      break;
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

