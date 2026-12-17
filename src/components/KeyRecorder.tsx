import { useEffect, useState } from "react";
import { BY_ID, comboOf, isChanged, keysFor, resetKeys, setKeys, showCombo } from "../lib/keymap.js";

/** Which command to give a key, and which of its keys the new one replaces
 *  ("all" from a right-click menu; one key from the sheet; none adds). */
export interface RecordTarget {
  id: string;
  replace?: string;
}

interface Props {
  mac: boolean;
  target: RecordTarget;
  /** Commands that lost a key to this one (to tell the person). */
  onDone(took: string[], combo: string | null): void;
  onClose(): void;
}

/** "Press the keys you want": the next key press becomes the shortcut. Esc
 *  cancels. Keys pressed here never reach the board. */
export function KeyRecorder({ mac, target, onDone, onClose }: Props) {
  const def = BY_ID.get(target.id);
  const [mods, setMods] = useState("");
  const current = keysFor(target.id);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return onClose();
      const combo = comboOf(e);
      if (!combo) {
        setMods(showCombo(`${e.metaKey || e.ctrlKey ? "Mod+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}…`, mac));
        return;
      }
      const old = keysFor(target.id);
      const keys =
        target.replace === "all" ? [combo] : target.replace ? old.map((k) => (k === target.replace ? combo : k)) : [...old, combo];
      onDone(setKeys(target.id, keys), combo);
    };
    const up = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) setMods("");
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [mac, target, onDone, onClose]);

  if (!def) return null;
  const remove = () => {
    const keys = target.replace && target.replace !== "all" ? current.filter((k) => k !== target.replace) : [];
    setKeys(target.id, keys);
    onDone([], null);
  };
  return (
    <div className="dialog-scrim recorder-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog key-recorder" role="dialog" aria-modal="true" aria-labelledby="recorder-title" data-testid="key-recorder">
        <h2 id="recorder-title">Shortcut for “{def.label}”</h2>
        <div className="recorder-keys" aria-live="polite">
          {mods ? <kbd>{mods}</kbd> : <span>Press the keys you want</span>}
        </div>
        <p className="recorder-note">
          {current.length ? <>Now: {current.map((k) => <span className="key-chip" key={k}>{showCombo(k, mac)}</span>)}</> : "No shortcut yet."} Esc cancels.
        </p>
        <div className="dialog-actions">
          {isChanged(target.id) && (
            <button className="btn ghost" onPointerDown={(e) => e.preventDefault()} onClick={() => { resetKeys(target.id); onDone([], null); }}>
              Reset to default
            </button>
          )}
          {current.length > 0 && target.replace !== undefined && (
            <button className="btn ghost" onClick={remove}>
              {target.replace === "all" || current.length === 1 ? "Remove shortcut" : `Remove ${showCombo(target.replace, mac)}`}
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
