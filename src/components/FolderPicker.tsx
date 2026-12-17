import { useEffect, useMemo, useRef, useState } from "react";
import type { Board, GroupNode } from "../lib/board";

// Move to (M) / Copy to: type part of a folder's name, arrows to choose,
// Enter to go. The move itself asks first and can be undone (Session).

interface Props {
  board: Board;
  copy: boolean;
  /** How many files are going ("3 files"). */
  what: string;
  /** Folders they're all in already (no point moving there). */
  from: Set<GroupNode>;
  /** Recently used folders, newest first. */
  recent: string[];
  mac: boolean;
  onPick(g: GroupNode, copy: boolean): void;
  onClose(): void;
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export function FolderPicker({ board, copy, what, from, recent, mac, onPick, onClose }: Props) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const options = useMemo(() => {
    const all = board.drawGroups.filter((g) => copy || !from.has(g));
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const text = (g: GroupNode) => (g.path || board.rootName).toLowerCase();
    if (!words.length) {
      const rank = (g: GroupNode) => {
        const i = recent.indexOf(g.path);
        return i < 0 ? recent.length : i;
      };
      return [...all].sort((a, b) => rank(a) - rank(b));
    }
    const name = (g: GroupNode) => (g.path ? g.name : board.rootName).toLowerCase();
    const found = all.filter((g) => words.every((w) => text(g).includes(w)));
    // Names that start with what's typed first, then names that contain it, then paths.
    const score = (g: GroupNode) => (name(g).startsWith(words[0]) ? 0 : name(g).includes(words[0]) ? 1 : 2);
    return found.sort((a, b) => score(a) - score(b));
  }, [board, copy, from, q, recent]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(".picker-row.active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = options.length;
      if (n) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const g = options[active];
      if (g) onPick(g, copy || e.altKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  const alt = mac ? "⌥" : "Alt+";
  return (
    <div className="dialog-scrim picker-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog folder-picker" role="dialog" aria-modal="true" aria-label={`${copy ? "Copy" : "Move"} ${what} to`} data-testid="folder-picker">
        <input
          autoFocus
          className="picker-input"
          placeholder={`${copy ? "Copy" : "Move"} ${what} to…`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={key}
          role="combobox"
          aria-expanded="true"
          aria-controls="picker-list"
          aria-activedescendant={options[active] ? `picker-${active}` : undefined}
        />
        <ul className="picker-list" id="picker-list" role="listbox" ref={listRef}>
          {options.map((g, i) => (
            <li
              key={g.path || "/"}
              id={`picker-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "picker-row active" : "picker-row"}
              onPointerEnter={() => setActive(i)}
              onClick={(e) => onPick(g, copy || e.altKey)}
            >
              <span className="picker-name">{g.path ? g.name : board.rootName}</span>
              <span className="picker-path">{g.path ? parentOf(g.path) || board.rootName : "board folder"}</span>
            </li>
          ))}
          {!options.length && <li className="picker-empty">No folder matches.</li>}
        </ul>
        <div className="picker-foot">
          <span><kbd>↩</kbd> {copy ? "Copy" : "Move"}</span>
          {!copy && <span><kbd>{alt}↩</kbd> Copy</span>}
          <span><kbd>Esc</kbd> Cancel</span>
        </div>
      </div>
    </div>
  );
}
