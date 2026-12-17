import { type RefObject, useEffect, useRef, useState } from "react";
import { FOLDER_DRAG } from "./FolderTree.js";
import type { Scene, SceneEvents } from "../canvas/scene";
import type { Session } from "../lib/session";
import { type ItemNode, groupAt, isFile } from "../lib/board.js";
import type { RGB } from "../lib/color";
import { hex } from "../lib/color.js";
import { mightCollect, readTransfer } from "../lib/collect.js";
import { collectInto } from "../lib/importer.js";
import { duplicateOnCanvas, removeFromCanvas } from "../lib/instances.js";
import { setCrop } from "../lib/crop.js";
import { viewPrefs } from "../lib/prefs.js";
import { fitWindowTo, setAlwaysOnTop, setCompact } from "../lib/windowMode.js";
import { selectionBounds } from "../canvas/overlay.js";

// The artist's reference tools around the canvas: collecting images by
// dropping or pasting, duplicates on the canvas, crop, grayscale, the color
// picker, and the floating window (always on top, compact mode).
// Grayscale for the whole canvas, always on top and compact mode are
// personal (this computer only); per-image grayscale, crops and duplicates
// are part of the shared board.

type Notice = (n: { text: string; undo?: () => void }) => void;

export function useReferenceTools(sceneRef: RefObject<Scene | null>, hostRef: RefObject<HTMLDivElement | null>, session: Session, notify: Notice) {
  const [grayAll, setGrayAll] = useState(viewPrefs.grayAll());
  const [onTop, setOnTop] = useState(viewPrefs.onTop());
  const [compact, setCompactState] = useState(false);
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState<{ rgb: RGB; x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<RGB | null>(null);
  const [cropping, setCropping] = useState(false);
  const [collecting, setCollecting] = useState(false);
  /** Last pointer position over the canvas (css px in the canvas), for paste. */
  const pointer = useRef<{ x: number; y: number } | null>(null);

  const scene = () => sceneRef.current;
  const sel = () => [...(scene()?.selection ?? [])];

  /** Events the scene sends to these tools. */
  const events: Pick<SceneEvents, "colorAt" | "colorPicked" | "cropping"> = {
    colorAt: (rgb, at) => setHover(rgb ? { rgb, ...at } : null),
    colorPicked: (rgb) => {
      setPicked(rgb);
      const text = hex(rgb);
      void navigator.clipboard?.writeText(text).then(
        () => notify({ text: `Copied ${text}.` }),
        () => notify({ text: `Picked ${text}.` })
      );
    },
    cropping: (on) => setCropping(on)
  };

  useEffect(() => {
    scene()?.setGrayAll(grayAll);
    viewPrefs.setGrayAll(grayAll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grayAll]);

  useEffect(() => {
    viewPrefs.setOnTop(onTop);
    void setAlwaysOnTop(onTop).catch(() => {});
  }, [onTop]);

  useEffect(() => {
    scene()?.setPicking(picking);
    if (!picking) setHover(null);
  }, [picking]);

  // Collect images dropped from a browser or Finder/Explorer, or pasted.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const at = (x: number, y: number) => {
      const s = scene();
      const r = host.getBoundingClientRect();
      const inside = x >= r.left && y >= r.top && x <= r.right && y <= r.bottom;
      const px = inside ? { x: x - r.left, y: y - r.top } : { x: r.width / 2, y: r.height / 2 };
      return s ? s.toWorld(px.x, px.y) : { x: 0, y: 0 };
    };
    const run = async (dt: DataTransfer | null, w: { x: number; y: number }, label: string) => {
      const incoming = readTransfer(dt, label);
      if (!incoming.length) return false;
      const g = groupAt(session.board, w.x, w.y);
      const nodes = await collectInto(session, incoming, g ?? { path: "", name: session.board.rootName }, w);
      if (nodes.length) scene()?.select(nodes);
      return true;
    };
    // Without a handler here the webview would open a dropped file as a page.
    const over = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.types.includes(FOLDER_DRAG)) return; // a sidebar row: FolderTree's own
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setCollecting(mightCollect(e.dataTransfer) && host.contains(e.target as Node));
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget || !host.contains(e.relatedTarget as Node)) setCollecting(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setCollecting(false);
      if (!host.contains(e.target as Node) || e.dataTransfer?.types.includes(FOLDER_DRAG)) return;
      void run(e.dataTransfer, at(e.clientX, e.clientY), "Dropped image");
    };
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]")) return;
      const r = host.getBoundingClientRect();
      const p = pointer.current;
      const w = p ? at(p.x + r.left, p.y + r.top) : at(-1, -1);
      if (readTransfer(e.clipboardData, "Pasted image").length) e.preventDefault();
      void run(e.clipboardData, w, "Pasted image");
    };
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const out = () => {
      pointer.current = null;
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", out);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", out);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const images = (items: ItemNode[]) => items.filter((it) => !isFile(it));

  /** Grayscale on the selection, or the whole canvas when nothing is selected. */
  const toggleGray = (items = sel()) => {
    const imgs = images(items);
    if (!imgs.length) return setGrayAll((g) => !g);
    const on = !imgs.every((it) => it.gray);
    scene()?.transformSelection((xs) => xs.forEach((it) => !isFile(it) && (it.gray = on)));
  };

  const duplicate = (items = sel()) => {
    const made = duplicateOnCanvas(session, images(items));
    if (made.length) {
      scene()?.select(made);
      notify({ text: `Duplicated ${made.length === 1 ? made[0].img.name : `${made.length} images`} on the canvas. The file isn't copied.`, undo: () => void session.undo() });
    }
  };

  const removeInstances = (items = sel()) => {
    const n = removeFromCanvas(session, items);
    if (n) {
      scene()?.select([]);
      notify({ text: `Removed ${n === 1 ? "a duplicate" : `${n} duplicates`} from the canvas.`, undo: () => void session.undo() });
    }
  };

  const crop = (it = sel()[0]) => {
    if (it && !isFile(it)) scene()?.startCrop(it);
  };

  const resetCrop = (items = sel()) => {
    if (scene()?.cropping) return scene()!.resetPendingCrop();
    if (images(items).some((it) => it.crop)) scene()?.transformSelection((xs) => xs.forEach((it) => it.crop && setCrop(it, null)));
  };

  const fitWindow = async () => {
    const s = scene();
    if (!s) return;
    const items = sel().length ? sel() : s.board?.drawItems ?? [];
    if (!items.length) return;
    const b = selectionBounds(items);
    const ok = await fitWindowTo((b.x1 - b.x0) / Math.max(1, b.y1 - b.y0), compact);
    // Wait for the resize to land, then frame the selection edge to edge.
    window.setTimeout(() => s.fitItems(items), ok ? 120 : 0);
  };

  const toggleCompact = async () => {
    const next = !compact;
    setCompactState(next);
    await setCompact(next).catch(() => {});
    window.setTimeout(() => scene()?.resize(), 60);
  };

  /** Menu and keyboard commands these tools own. True if handled. */
  const command = (cmd: string): boolean => {
    switch (cmd) {
      case "gray": toggleGray(); return true;
      case "gray-all": setGrayAll((g) => !g); return true;
      case "pick-color": setPicking((p) => !p); return true;
      case "crop": crop(); return true;
      case "reset-crop": resetCrop(); return true;
      case "duplicate": duplicate(); return true;
      case "remove-instance": removeInstances(); return true;
      case "on-top": setOnTop((t) => !t); return true;
      case "compact": void toggleCompact(); return true;
      case "fit-window": void fitWindow(); return true;
    }
    return false;
  };

  /** Keys while cropping or picking come here first. True if handled. */
  const key = (e: KeyboardEvent): boolean => {
    const s = scene();
    if (!s) return false;
    if (s.cropping) {
      if (e.key === "Enter") s.endCrop(true);
      else if (e.key === "Escape") s.endCrop(false);
      else if (e.key === "Backspace" || e.key === "Delete") s.resetPendingCrop();
      e.preventDefault();
      return true;
    }
    if (picking && e.key === "Escape") {
      setPicking(false);
      return true;
    }
    return false;
  };

  return {
    events, grayAll, onTop, compact, picking, hover, picked, cropping, collecting,
    command, key, toggleGray, duplicate, removeInstances, crop, resetCrop, fitWindow,
    setPicking, toggleCompact, setOnTop
  };
}
