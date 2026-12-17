import { useEffect, useRef, useState } from "react";
import type { Backend } from "../ipc";
import type { Board, GroupNode, ItemNode } from "../lib/board";
import { sourcesOf } from "../lib/board.js";
import { BY_ID, anyChanged, commandFor, comboOf, freedDefault, menuKeys, onKeysChanged, showCombo } from "../lib/keymap.js";
import type { MenuEntry } from "./ContextMenu";
import { FolderPicker } from "./FolderPicker.js";
import { KeyRecorder, type RecordTarget } from "./KeyRecorder.js";
import { Shortcuts } from "./Shortcuts.js";

// Keyboard shortcuts as the person set them (lib/keymap.ts): turning key
// presses into commands, the Keyboard Shortcuts sheet and the key recorder,
// Move to (M) and Copy to, and Shift+R, which does the last action again on
// whatever is selected now.

interface Deps {
  mac: boolean;
  backend: Backend;
  board(): Board;
  selection(): ItemNode[];
  run(cmd: string): void;
  moveTo(items: ItemNode[], to: GroupNode, copy: boolean): void;
  notify(text: string): void;
}

interface Last {
  label: string;
  run(): void;
}

export function useKeys(d: Deps) {
  const [sheet, setSheet] = useState(false);
  const [recording, setRecording] = useState<RecordTarget | null>(null);
  const [picker, setPicker] = useState<{ copy: boolean; items: ItemNode[] } | null>(null);
  const last = useRef<Last | null>(null);
  const recent = useRef<string[]>([]);
  const deps = useRef(d);
  deps.current = d;

  // The menu bar shows (and answers to) the same keys.
  useEffect(() => {
    const sync = () => {
      if (deps.current.backend.native) void deps.current.backend.setMenuKeys(menuKeys()).catch(() => {});
    };
    if (anyChanged()) sync();
    return onKeysChanged(sync);
  }, []);

  /** Remember an action for Shift+R. */
  const remember = (label: string, run: () => void) => {
    last.current = { label, run };
  };

  /** Remember a move into a folder (by path, so it still works after a rescan) for Shift+R and the picker. */
  const rememberMove = (path: string, copy: boolean) => {
    const g = deps.current.board().groups.get(path);
    if (!g) return;
    recent.current = [path, ...recent.current.filter((p) => p !== path)].slice(0, 5);
    remember(`${copy ? "Copy" : "Move"} to “${g.path ? g.name : deps.current.board().rootName}”`, () =>
      moveInto(deps.current.selection(), path, copy)
    );
  };

  /** Move or copy the files behind these items into a folder (asks first; undo). */
  const moveInto = (items: ItemNode[], path: string, copy: boolean) => {
    const g = deps.current.board().groups.get(path);
    if (!g) return deps.current.notify("That folder isn't on the board any more.");
    const files = sourcesOf(deps.current.board(), items);
    if (!files.length) return deps.current.notify(`Select the images or files to ${copy ? "copy" : "move"} first.`);
    rememberMove(path, copy);
    deps.current.moveTo(files, g, copy);
  };

  /** Right-click menu items that are commands Shift+R can repeat remember themselves when chosen. */
  const repeatable = (list: MenuEntry[]): MenuEntry[] =>
    list.map((m) => {
      if (m === "-") return m;
      const def = m.cmd ? BY_ID.get(m.cmd) : undefined;
      const run = m.run;
      const again = def?.repeat && run ? () => (run(), remember(def.label, () => deps.current.run(def.id))) : run;
      return { ...m, submenu: m.submenu && repeatable(m.submenu), run: again };
    });

  const openPicker = (copy: boolean) => {
    const items = deps.current.selection();
    if (!sourcesOf(deps.current.board(), items).length) return deps.current.notify(`Select the images or files to ${copy ? "copy" : "move"} first.`);
    setPicker({ copy, items });
  };

  const repeat = () => {
    const l = last.current;
    if (!l) return deps.current.notify("Nothing to repeat yet. Shift+R does your last action again on what's selected.");
    if (!deps.current.selection().length) return deps.current.notify(`Select something to repeat “${l.label}” on.`);
    l.run();
  };

  /** Commands owned here. True if handled. */
  const command = (cmd: string): boolean => {
    switch (cmd) {
      case "shortcuts": setSheet((v) => !v); return true;
      case "move-to": openPicker(false); return true;
      case "copy-to": openPicker(true); return true;
      case "repeat": repeat(); return true;
    }
    return false;
  };

  /** A key press that is a command (as the person set them). True if handled. */
  const dispatch = (e: KeyboardEvent, typing: boolean): boolean => {
    const combo = comboOf(e);
    if (!combo) return false;
    const id = commandFor(combo);
    if (id) {
      if (typing && !BY_ID.get(id)?.typing) return false;
      e.preventDefault();
      deps.current.run(id);
      return true;
    }
    if (!typing && freedDefault(combo)) {
      e.preventDefault();
      return true;
    }
    return false;
  };

  /** Keys while the sheet is open (it has its own filter box). */
  const sheetKey = (e: KeyboardEvent) => {
    const typing = !!(e.target as HTMLElement)?.closest?.("input, textarea");
    if (e.key === "Escape" || (!typing && commandFor(comboOf(e) ?? "") === "shortcuts")) {
      e.preventDefault();
      setSheet(false);
    }
  };

  const recorded = (took: string[], combo: string | null) => {
    setRecording(null);
    if (combo && took.length) {
      const names = took.map((id) => `“${BY_ID.get(id)?.label}”`).join(" and ");
      deps.current.notify(`${showCombo(combo, deps.current.mac)} now does “${BY_ID.get(recording?.id ?? "")?.label}”. It no longer does ${names}.`);
    }
  };

  const overlay = (
    <>
      {sheet && <Shortcuts mac={d.mac} onEdit={(id, replace) => setRecording({ id, replace })} onClose={() => setSheet(false)} />}
      {recording && <KeyRecorder mac={d.mac} target={recording} onDone={recorded} onClose={() => setRecording(null)} />}
      {picker && (
        <FolderPicker
          board={d.board()}
          copy={picker.copy}
          what={(() => {
            const n = sourcesOf(d.board(), picker.items).length;
            return n === 1 ? "1 file" : `${n} files`;
          })()}
          from={new Set(sourcesOf(d.board(), picker.items).map((it) => it.group))}
          recent={recent.current}
          mac={d.mac}
          onPick={(g, copy) => {
            setPicker(null);
            moveInto(picker.items, g.path, copy);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </>
  );

  return {
    command, dispatch, sheetKey, remember, rememberMove, moveInto, repeatable, overlay,
    /** Assign a key to a command (from a right-click menu: replaces its keys). */
    record: (id: string, replace?: string) => setRecording({ id, replace }),
    sheet,
    /** Something here has the keyboard. */
    busy: !!recording || !!picker
  };
}
