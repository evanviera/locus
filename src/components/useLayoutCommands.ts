import { useState } from "react";
import type { Scene } from "../canvas/scene";
import type { Session } from "../lib/session";
import { runArrange, runNormalize } from "../canvas/layoutCommands.js";
import { type ArrangeMode, ARRANGE_MODES } from "../lib/arrangeBy.js";
import { type NormalizeBy, type NormalizeFrom, NORMALIZE_BYS } from "../lib/normalize.js";
import { removeFromCanvas } from "../lib/instances.js";
import { prefs } from "../lib/prefs.js";
import { trashFiles } from "../lib/trash.js";

// PureRef's Arrange (⌘P, ⌥⌘N/D/O/A/R) and Normalize (⌥⌘ + arrows), with the
// same keys (Ctrl / Ctrl+Alt on Windows), and Delete: duplicates leave the
// canvas, files go to the Trash after asking.

/** ⌥⌘ + key → command. Letters by physical key: ⌥ changes `e.key` on a Mac. */
const ALT_KEYS: Record<string, string> = {
  KeyN: "arrange-name", KeyD: "arrange-path", KeyO: "arrange-order", KeyA: "arrange-addition", KeyR: "arrange-random",
  ArrowLeft: "normalize-height", ArrowRight: "normalize-width", ArrowUp: "normalize-size", ArrowDown: "normalize-scale"
};

export function useLayoutCommands(
  sceneRef: React.RefObject<Scene | null>,
  session: Session,
  notify: (n: { text: string; undo?: () => void }) => void
) {
  const [from, setFrom] = useState<NormalizeFrom>(prefs.normalizeFrom);

  const setNormalizeFrom = (v: NormalizeFrom) => {
    prefs.setNormalizeFrom(v);
    setFrom(v);
  };

  const arrangeBy = (mode: ArrangeMode) => {
    const s = sceneRef.current;
    if (s) runArrange(s, mode);
  };

  const normalize = (by: NormalizeBy) => {
    const s = sceneRef.current;
    // Read the setting fresh: the native menu can call this from an old render.
    if (s) runNormalize(s, by, prefs.normalizeFrom());
  };

  /** Delete / Backspace: duplicates leave the canvas (undo puts them back);
   *  the files behind the rest go to the Trash, after asking. */
  const remove = (items = [...(sceneRef.current?.selection ?? [])]) => {
    if (!items.length) return;
    const dupes = items.filter((it) => it.inst);
    const own = items.filter((it) => !it.inst);
    if (dupes.length) {
      const n = removeFromCanvas(session, dupes);
      if (n && !own.length) notify({ text: `Removed ${n === 1 ? "a duplicate" : `${n} duplicates`} from the canvas.`, undo: () => void session.undo() });
    }
    if (own.length) void trashFiles(session, own).then((n) => n && sceneRef.current?.select([]));
    else sceneRef.current?.select([]);
  };

  /** Menu commands ("arrange-name", "normalize-height", ...). True if handled. */
  const command = (cmd: string): boolean => {
    if (cmd === "delete") return remove(), true;
    if (cmd === "normalize-from-first") return setNormalizeFrom("first"), true;
    if (cmd === "normalize-from-average") return setNormalizeFrom("average"), true;
    const [kind, what] = cmd.split(/-(.*)/s);
    if (kind === "arrange" && (ARRANGE_MODES as readonly string[]).includes(what)) return arrangeBy(what as ArrangeMode), true;
    if (kind === "normalize" && (NORMALIZE_BYS as readonly string[]).includes(what)) return normalize(what as NormalizeBy), true;
    return false;
  };

  /** Keys on the canvas (not while typing). True if handled. */
  const key = (e: KeyboardEvent): boolean => {
    const mod = e.metaKey || e.ctrlKey;
    let cmd: string | null = null;
    if (mod && e.altKey && !e.shiftKey) cmd = ALT_KEYS[e.code] ?? null;
    else if (mod && !e.altKey && !e.shiftKey && e.code === "KeyP") cmd = "arrange-optimal";
    else if (!mod && !e.altKey && (e.key === "Delete" || e.key === "Backspace")) cmd = "delete";
    if (!cmd) return false;
    e.preventDefault();
    return command(cmd);
  };

  return { arrangeBy, normalize, normalizeFrom: from, setNormalizeFrom, remove, command, key };
}
