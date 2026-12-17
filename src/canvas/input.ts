import type { GroupNode } from "../lib/board";
import { groupAt, headerAt, itemAt } from "../lib/board.js";
import { subtreeItems } from "../lib/tree.js";
import { display } from "../lib/display.js";
import { onDown, onMove, onUp } from "./drag.js";
import type { Scene } from "./scene";

// Wheel, pointer, double-click and right-click on the canvas, wired to the
// scene. (Dragging itself is in drag.ts.) Moved out of scene.ts to keep it small.

export function bindInput(s: Scene, signal: AbortSignal) {
  const host = s.host;
  host.addEventListener("wheel", (e) => { s.lastInput = performance.now(); onWheel(s, e); }, { passive: false, signal });
  // Controls floating over the canvas (download status, file links) handle their own clicks.
  const onControl = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("[data-canvas-control]");
  host.addEventListener("pointerdown", (e) => !onControl(e) && onDown(s, e), { signal });
  host.addEventListener("pointermove", (e) => { if (s.drag) s.lastInput = performance.now(); onMove(s, e); }, { signal });
  host.addEventListener("pointerup", (e) => onUp(s, e), { signal });
  host.addEventListener("pointercancel", () => s.cancelDrag(), { signal });
  host.addEventListener("pointerleave", () => {
    if (!s.picking) return;
    s.pointer = null;
    s.lastColor = null;
    s.events.colorAt(null, { x: 0, y: 0 });
  }, { signal });
  host.addEventListener("dblclick", (e) => !onControl(e) && onDouble(s, e), { signal });
  host.addEventListener("click", (e) => {
    const fold = (e.target as HTMLElement | null)?.closest?.("[data-collapse]") as HTMLElement | null;
    if (fold) return s.events.toggleCollapse(fold.dataset.collapse ?? "");
    const open = (e.target as HTMLElement | null)?.closest?.("[data-open]") as HTMLElement | null;
    const it = open && s.board?.items.get(open.dataset.open ?? "");
    if (it) s.events.openFile(it);
  }, { signal });
  host.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!s.board) return;
    const p = s.local(e);
    const w = s.toWorld(p.x, p.y);
    // A folder name floats over images when zoomed out; it wins, as it does for dragging.
    const view = s.view!;
    const labelled = s.labelGroup(e.target);
    const it = labelled ? null : s.real(itemAt(view, w.x, w.y));
    if (it && !s.selection.has(it)) s.select([it]);
    s.events.contextMenu(it ?? labelled ?? s.real(groupAt(view, w.x, w.y)), { x: e.clientX, y: e.clientY });
  }, { signal });
}

function onWheel(s: Scene, e: WheelEvent) {
  e.preventDefault();
  s.anim = null;
  const p = s.local(e);
  const lineScale = e.deltaMode === 1 ? 16 : 1;
  const dx = e.deltaX * lineScale;
  const dy = e.deltaY * lineScale;
  // Pinch arrives as ctrl+wheel; a mouse wheel sends large vertical steps only.
  // Preferences › Canvas can make scrolling always zoom or always pan.
  const pref = display();
  const mouseWheel = e.deltaMode === 1 || (dx === 0 && Math.abs(dy) >= 40 && Number.isInteger(dy));
  const zoom = pref.wheel === "zoom" ? true : pref.wheel === "pan" ? false : mouseWheel;
  if (e.ctrlKey || e.metaKey || zoom) {
    s.zoomAt(p.x, p.y, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022) * pref.zoomSpeed));
  } else {
    s.cam.x += dx / s.cam.zoom;
    s.cam.y += dy / s.cam.zoom;
    s.invalidate();
  }
}

function onDouble(s: Scene, e: MouseEvent) {
  if (!s.board || s.picking) return;
  if (s.cropTool.active) return s.endCrop(true);
  const p = s.local(e);
  const w = s.toWorld(p.x, p.y);
  const view = s.view!;
  // A folder (its name or the top of its frame): select everything in it,
  // subfolders too. Shift or ⌘ adds to the selection.
  const g = s.labelGroup(e.target) ?? (s.real(itemAt(view, w.x, w.y)) ? null : s.real(headerAt(view, w.x, w.y)));
  if (g) return selectFolder(s, g, e.shiftKey || e.metaKey);
  const it = s.real(itemAt(view, w.x, w.y));
  if (it) return it.kind === "file" ? s.events.openFile(it) : display().doubleClick === "view" ? s.events.openViewer(it) : s.toggleZoom(it);
}

function selectFolder(s: Scene, g: GroupNode, add: boolean) {
  if (s.search) return s.fitGroup(g);
  const items = subtreeItems(s.board!, g);
  s.select(add ? [...s.selection, ...items] : items);
}

