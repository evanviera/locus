import { type RefObject, useEffect, useRef, useState } from "react";
import type { Backend } from "../ipc";
import type { Scene, VGroupView } from "../canvas/scene";
import type { Session } from "../lib/session";
import type { GroupNode, ItemNode } from "../lib/board";
import type { ObjectRec, ViewRec } from "../types";
import { NoteLayer } from "../canvas/notes.js";
import { newNote, notePlace } from "../lib/notes.js";
import { newObjectId } from "../lib/objects.js";
import { viewPrefs } from "../lib/prefs.js";
import { sourcesOf } from "../lib/board.js";
import { descendants } from "../lib/tree.js";
import { exportName, renderExport } from "../lib/exporter.js";
import { markBounds } from "../lib/drawing.js";
import { dragIcon } from "../lib/dragIcon.js";

// Board objects that aren't files (notes and captions, virtual groups, saved
// views) and the board-wide tools around them: locking, opacity, collapsing
// folders, export to PNG and dragging images out to other apps.
// Notes, virtual groups, saved views, image locks and opacity are shared;
// the canvas lock and collapsed folders are personal (this computer only).

type Notice = (n: { text: string; undo?: () => void }) => void;
type Ask = Session["ask"];

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function useBoardObjects(sceneRef: RefObject<Scene | null>, hostRef: RefObject<HTMLDivElement | null>, session: Session, backend: Backend, notify: Notice) {
  const [views, setViews] = useState<[string, ViewRec][]>([]);
  const [noteSel, setNoteSel] = useState<string | null>(null);
  const [canvasLocked, setCanvasLocked] = useState(() => viewPrefs.canvasLocked(session.root));
  const [exporting, setExporting] = useState(false);
  const notes = useRef<NoteLayer | null>(null);
  /** Notes made this session and not yet given any text. */
  const fresh = useRef(new Set<string>());
  const pointer = useRef<{ x: number; y: number } | null>(null);
  /** Other layers that show shared objects (drawn marks) refresh with these. */
  const alsoRefresh = useRef<() => void>(() => {});

  const scene = () => sceneRef.current;
  const sel = () => [...(scene()?.selection ?? [])];
  const ask: Ask = (q) => session.ask(q);

  const vgroupViews = (): VGroupView[] =>
    session.objects.list("vgroup").map(([id, r]) => ({
      id, name: r.name,
      members: r.members.map((k) => session.board.items.get(k)).filter((it): it is ItemNode => !!it && !it.group.folded)
    }));

  /** Push the shared objects into the canvas (after a load, an edit or a new board). */
  const refresh = () => {
    notes.current?.setNotes(session.objects.list("note"));
    scene()?.setVGroups(vgroupViews());
    setViews(session.objects.list("view"));
    alsoRefresh.current();
  };

  /** Hook the notes layer to a new scene. Returns the clean-up. */
  const attach = (s: Scene, overlay: HTMLElement) => {
    const layer = new NoteLayer(overlay, {
      change: (id, rec) => {
        if (fresh.current.delete(id)) {
          session.objects.set(id, rec);
          session.push({ label: "Add note", undo: () => session.objects.remove(id), redo: () => session.objects.set(id, rec) });
        } else session.setObjects([[id, rec]], "Edit note");
      },
      discard: (id) => {
        if (fresh.current.delete(id)) session.objects.remove(id);
        else session.setObjects([[id, null]], "Delete note");
      },
      select: (id) => {
        setNoteSel(id);
        if (id) s.select([]);
      }
    }, () => s.invalidate());
    layer.locked = viewPrefs.canvasLocked(session.root);
    notes.current = layer;
    s.afterDraw = (cam, view) => s.board && layer.draw(s.board, cam, view);
    session.objects.onChange = refresh;
    refresh();
    return () => {
      session.objects.onChange = () => {};
      layer.dispose();
      notes.current = null;
    };
  };

  useEffect(() => {
    scene()?.setCanvasLocked(canvasLocked);
    if (notes.current) notes.current.locked = canvasLocked;
    viewPrefs.setCanvasLocked(session.root, canvasLocked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasLocked]);

  // Pointer position (for N), clicks off a note, and renaming a virtual group.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.(".note")) notes.current?.select(null);
    };
    const dbl = (e: MouseEvent) => {
      const label = (e.target as HTMLElement).closest?.(".vgroup-label") as HTMLElement | null;
      if (label) void renameVGroup(label.dataset.vgroup ?? "");
    };
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerdown", down, true);
    host.addEventListener("dblclick", dbl);
    return () => {
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerdown", down, true);
      host.removeEventListener("dblclick", dbl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  /** World point under the pointer, or the middle of the view. */
  const here = () => {
    const s = scene();
    if (!s) return { x: 0, y: 0 };
    const p = pointer.current ?? { x: s.renderer.width / 2, y: s.renderer.height / 2 };
    return s.toWorld(p.x, p.y);
  };

  // ---------- notes ----------

  const addNote = (at = here()) => {
    const id = newObjectId("n");
    fresh.current.add(id);
    session.objects.set(id, newNote(at.x, at.y, undefined, scene()?.cam.zoom ?? 1));
    notes.current?.edit(id);
  };

  const caption = (it: ItemNode) => {
    const existing = session.objects.list("note").find(([, r]) => r.attach === it.key);
    if (existing) return notes.current?.edit(existing[0]);
    const id = newObjectId("n");
    fresh.current.add(id);
    session.objects.set(id, newNote(0, 0, it.key));
    // Keep the caption in view while it is typed (it sits under the image).
    const s = scene();
    const v = s?.viewRect();
    if (s && v && it.maxY + 80 > v.y + v.h) {
      const h = it.maxY - it.minY + 120;
      s.goToRect(it.minX, it.minY - 20, it.maxX - it.minX, h);
    }
    notes.current?.edit(id);
  };

  const deleteNote = (id = noteSel) => {
    if (id) session.setObjects([[id, null]], "Delete note");
  };

  // ---------- virtual groups ----------

  const vgroupsOf = (items: ItemNode[]) => {
    const keys = new Set(items.map((it) => it.key));
    return session.objects.list("vgroup").filter(([, r]) => r.members.some((k) => keys.has(k)));
  };

  const group = (items = sel()) => {
    if (items.length < 2) return;
    const keys = items.map((it) => it.key);
    const taken = new Set(keys);
    // An image belongs to one group at a time.
    const changes: [string, ObjectRec | null][] = vgroupsOf(items).map(([id, r]) => {
      const rest = r.members.filter((k) => !taken.has(k));
      return [id, rest.length > 1 ? { ...r, members: rest } : null];
    });
    const n = session.objects.list("vgroup").length + 1;
    changes.push([newObjectId("g"), { kind: "vgroup", name: `Group ${n}`, members: keys }]);
    session.setObjects(changes, "Group");
    notify({ text: `Grouped ${items.length} images. Drag the group's name to move them together.`, undo: () => void session.undo() });
  };

  const ungroup = (items = sel()) => {
    const hit = vgroupsOf(items);
    if (!hit.length) return;
    session.setObjects(hit.map(([id]) => [id, null]), "Ungroup");
    notify({ text: hit.length === 1 ? "Ungrouped." : `Removed ${hit.length} groups.`, undo: () => void session.undo() });
  };

  async function renameVGroup(id: string) {
    const r = session.objects.get(id);
    if (!r || r.kind !== "vgroup") return;
    const name = (await ask({ title: "Rename group", input: r.name, confirm: "Rename" }))?.trim();
    if (name && name !== r.name) session.setObjects([[id, { ...r, name }]], "Rename group");
  }

  // ---------- saved views ----------

  const saveView = async () => {
    const s = scene();
    if (!s) return;
    const rect = s.viewRect();
    const name = (await ask({
      title: "Save this view",
      body: "Saved views are part of the board, so everyone who opens this folder can jump to them.",
      input: `View ${views.length + 1}`,
      confirm: "Save view"
    }))?.trim();
    if (!name) return;
    const r = (n: number) => Math.round(n);
    session.setObjects([[newObjectId("v"), { kind: "view", name, x: r(rect.x), y: r(rect.y), w: r(rect.w), h: r(rect.h) }]], "Save view");
    notify({ text: `Saved “${name}”. Find it in the sidebar.` });
  };

  const goView = (id: string) => {
    const v = session.objects.get(id);
    if (v?.kind === "view") scene()?.goToRect(v.x, v.y, v.w, v.h);
  };

  const deleteView = (id: string) => {
    const v = session.objects.get(id);
    if (v?.kind !== "view") return;
    session.setObjects([[id, null]], "Delete view");
    notify({ text: `Deleted “${v.name}”.`, undo: () => void session.undo() });
  };

  const renameView = async (id: string) => {
    const v = session.objects.get(id);
    if (v?.kind !== "view") return;
    const name = (await ask({ title: "Rename view", input: v.name, confirm: "Rename" }))?.trim();
    if (name && name !== v.name) session.setObjects([[id, { ...v, name }]], "Rename view");
  };

  // ---------- locking, opacity, collapsing ----------

  /** Lock or unlock the selection; with nothing selected, the whole canvas. */
  const toggleLock = (items = sel()) => {
    if (!items.length) return toggleCanvasLock();
    const on = !items.every((it) => it.locked);
    scene()?.transformSelection((xs) => xs.forEach((it) => (it.locked = on)), true);
    notify({ text: on ? `Locked ${items.length === 1 ? "the image" : `${items.length} images`}. It can't be moved until you unlock it.` : "Unlocked." });
  };

  const toggleCanvasLock = () => {
    setCanvasLocked((l) => !l);
    scene()?.invalidate();
  };

  const setOpacity = (v: number, items = sel()) => {
    if (items.length) scene()?.transformSelection((xs) => xs.forEach((it) => (it.opacity = v)), true);
  };

  const toggleCollapse = (path: string) => {
    const on = !session.collapsed.has(path);
    session.setCollapsed([path], on);
    if (on) scene()?.select(sel().filter((it) => !it.group.folded));
  };

  const collapseAll = (on: boolean) => {
    session.setCollapsed(session.board.drawGroups.map((g) => g.path), on);
    if (on) scene()?.select([]);
  };

  // ---------- export ----------

  const exportPng = async (scope: "board" | "selection" | GroupNode) => {
    if (exporting) return;
    const board = session.board;
    const items = scope === "board" ? board.drawItems : scope === "selection" ? sel() : scope.collapsed ? [] : [scope, ...descendants(scope)].filter((g) => !g.folded).flatMap((g) => g.items);
    const keys = new Set(items.map((it) => it.key));
    const list = session.objects.list("note").flatMap(([, rec]) => {
      const at = notePlace(board, rec);
      return at && (scope === "board" || (rec.attach && keys.has(rec.attach))) ? [{ rec, at }] : [];
    });
    // Marks: all of them for the board, else those inside what is exported.
    const box = items.reduce((b, it) => ({ x0: Math.min(b.x0, it.minX), y0: Math.min(b.y0, it.minY), x1: Math.max(b.x1, it.maxX), y1: Math.max(b.y1, it.maxY) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    const marks = session.objects.list("drawing").map(([, r]) => r).filter((r) => {
      if (scope === "board") return true;
      const b = markBounds(r);
      return b.x0 >= box.x0 - 40 && b.y0 >= box.y0 - 40 && b.x1 <= box.x1 + 40 && b.y1 <= box.y1 + 40;
    });
    if (!items.length && !list.length && !marks.length) return notify({ text: "There's nothing to export." });
    const part = scope === "board" ? undefined : scope === "selection" ? `${items.length} selected` : scope.name;
    setExporting(true);
    try {
      const blob = await renderExport(backend, { items, notes: list, marks, background: css("--ui-bg"), text: css("--ui-text") }, (done, total) => {
        if (total > 16) notify({ text: `Exporting… ${done} of ${total} images` });
      });
      const saved = await backend.saveExport(exportName(board.rootName, part), new Uint8Array(await blob.arrayBuffer()));
      notify({ text: saved ? `Exported ${saved.split(/[\\/]/).pop()}.` : "Export cancelled." });
    } catch (e) {
      notify({ text: `Couldn't export. ${String(e)}` });
    } finally {
      setExporting(false);
    }
  };

  // ---------- drag out ----------

  const fullPath = (p: string) => {
    const sep = session.root.includes("\\") ? "\\" : "/";
    return `${session.root}${sep}${p.split("/").join(sep)}`;
  };

  /** Images dragged out of the window: hand their files to the other app. */
  const dragOut = (items: ItemNode[]): boolean => {
    if (!backend.native) return false;
    const files = sourcesOf(session.board, items);
    if (!files.length) return false;
    void dragIcon(backend, files[0], files.length)
      .then((icon) => backend.dragOut(files.map((it) => fullPath(it.path)), icon))
      .catch((e) => notify({ text: `Couldn't drag out. ${String(e)}` }));
    return true;
  };

  /** Keys these tools own (outside text fields). True if handled. */
  const key = (e: KeyboardEvent): boolean => {
    const mod = e.metaKey || e.ctrlKey;
    if (noteSel && (e.key === "Backspace" || e.key === "Delete")) {
      e.preventDefault();
      deleteNote();
      return true;
    }
    if (noteSel && e.key === "Enter") {
      e.preventDefault();
      notes.current?.edit(noteSel);
      return true;
    }
    if (noteSel && e.key === "Escape") {
      notes.current?.select(null);
      return true;
    }
    if (mod && e.key.toLowerCase() === "g") {
      e.preventDefault();
      if (e.shiftKey) ungroup();
      else group();
      return true;
    }
    if (mod && /^[1-9]$/.test(e.key)) {
      const v = views[Number(e.key) - 1];
      if (v) {
        e.preventDefault();
        goView(v[0]);
        return true;
      }
    }
    if (mod || e.altKey) return false;
    switch (e.key) {
      case "n": case "N": e.preventDefault(); addNote(); return true;
      case "l": toggleLock(); return true;
      case "L": toggleCanvasLock(); return true;
    }
    return false;
  };

  /** Menu commands these tools own. True if handled. */
  const command = (cmd: string): boolean => {
    switch (cmd) {
      case "add-note": addNote(); return true;
      case "lock": toggleLock(); return true;
      case "lock-canvas": toggleCanvasLock(); return true;
      case "group": group(); return true;
      case "ungroup": ungroup(); return true;
      case "save-view": void saveView(); return true;
      case "export-board": void exportPng("board"); return true;
      case "export-selection": void exportPng(sel().length ? "selection" : "board"); return true;
      case "collapse-all": collapseAll(true); return true;
      case "expand-all": collapseAll(false); return true;
    }
    return false;
  };

  return {
    views, noteSel, canvasLocked, exporting, attach, refresh, alsoRefresh, key, command,
    addNote, caption, deleteNote, group, ungroup, vgroupsOf, renameVGroup,
    saveView, goView, deleteView, renameView,
    toggleLock, toggleCanvasLock, setOpacity, toggleCollapse, collapseAll,
    exportPng, dragOut
  };
}
