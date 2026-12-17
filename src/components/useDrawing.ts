import { type MutableRefObject, useEffect, useRef, useState } from "react";
import type { Scene } from "../canvas/scene";
import type { Session } from "../lib/session";
import type { DrawingRec } from "../types";
import { type DrawMode, MarkLayer } from "../canvas/marks.js";
import { MARK_COLORS, MARK_WIDTHS } from "../lib/drawing.js";
import { newObjectId } from "../lib/objects.js";
import { comboOf, commandFor } from "../lib/keymap.js";

// Drawing and markup. D (or the Draw button) turns drawing on; the draw bar
// picks the tool, color and thickness; Esc or D again turns it off. Marks are
// shared board objects, and every mark or erase is one undo step.

type Notice = (n: { text: string; undo?: () => void }) => void;

const PREF = "locus.draw";

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREF) ?? "{}");
    return {
      tool: (typeof p.tool === "string" ? p.tool : "pen") as DrawMode,
      color: MARK_COLORS.includes(p.color) ? (p.color as string) : MARK_COLORS[0],
      width: MARK_WIDTHS.includes(p.width) ? (p.width as number) : MARK_WIDTHS[1],
      dashed: !!p.dashed
    };
  } catch {
    return { tool: "pen" as DrawMode, color: MARK_COLORS[0], width: MARK_WIDTHS[1], dashed: false };
  }
}

export function useDrawing(session: Session, alsoRefresh: MutableRefObject<() => void>, notify: Notice) {
  const [on, setOn] = useState(false);
  const [style, setStyle] = useState(loadPrefs);
  const layer = useRef<MarkLayer | null>(null);

  const refresh = () => layer.current?.setMarks(session.objects.list("drawing"));

  /** Hook the marks layer to a new scene. Returns the clean-up. */
  const attach = (s: Scene, overlay: HTMLElement) => {
    const marks = new MarkLayer(overlay, s.host, {
      add: (rec: DrawingRec) => {
        const id = newObjectId("d");
        session.setObjects([[id, rec]], "Draw");
      },
      erase: (ids) => {
        session.setObjects(ids.map((id) => [id, null]), "Erase");
        notify({ text: `Erased ${ids.length === 1 ? "a mark" : `${ids.length} marks`}.`, undo: () => void session.undo() });
      }
    }, () => s.invalidate());
    const follow = (cam: Parameters<MarkLayer["draw"]>[0]) => marks.draw(cam);
    s.followers.add(follow);
    layer.current = marks;
    alsoRefresh.current = refresh;
    refresh();
    return () => {
      s.followers.delete(follow);
      alsoRefresh.current = () => {};
      marks.dispose();
      layer.current = null;
    };
  };

  useEffect(() => {
    const l = layer.current;
    if (!l) return;
    l.setMode(on ? style.tool : null);
    l.color = style.color;
    l.width = style.width;
    l.dashed = style.dashed;
    localStorage.setItem(PREF, JSON.stringify(style));
  }, [on, style]);

  const set = (p: Partial<typeof style>) => setStyle((s) => ({ ...s, ...p }));

  /** Keys while drawing (outside text fields). True if handled. The draw
   *  key itself (D) turns drawing on through the keymap. */
  const key = (e: KeyboardEvent): boolean => {
    if (!on || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "Escape" || commandFor(comboOf(e) ?? "") === "draw") {
      setOn(false);
      return true;
    }
    const tools: Record<string, DrawMode> = { p: "pen", l: "line", a: "arrow", r: "rect", o: "ellipse", e: "eraser" };
    const t = tools[e.key.toLowerCase()];
    if (t) {
      set({ tool: t });
      return true;
    }
    if (/^[1-6]$/.test(e.key)) {
      set({ color: MARK_COLORS[Number(e.key) - 1] });
      return true;
    }
    return false;
  };

  const clearAll = () => {
    const all = session.objects.list("drawing");
    if (!all.length) return;
    session.setObjects(all.map(([id]) => [id, null]), "Clear drawings");
    notify({ text: `Cleared ${all.length === 1 ? "1 mark" : `${all.length} marks`}.`, undo: () => void session.undo() });
  };

  return { on, setOn, style, set, attach, refresh, key, clearAll };
}
