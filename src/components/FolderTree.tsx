import { useRef, useState } from "react";
import type { Board, GroupNode } from "../lib/board";

/** Drag type for a folder row, so the canvas's own drop handler leaves it alone. */
export const FOLDER_DRAG = "application/x-locus-folder";

interface Props {
  board: Board;
  onPick(g: GroupNode): void;
  onToggleCollapse(g: GroupNode): void;
  /** Rename on disk (the name was typed in the row). */
  onRename(g: GroupNode, name: string): void;
  /** Move `g` into `toParent` on disk ("" = the board folder). Asks first. */
  onMove(g: GroupNode, toParent: string): void;
  /** Right-click on a row. `rename` starts editing that row's name in place. */
  onMenu(g: GroupNode, at: { x: number; y: number }, rename: () => void): void;
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Can the folder at `from` move into `to`? Not into itself, below itself, or where it already is. */
export function canDropFolder(from: string, to: string): boolean {
  return !!from && from !== to && !to.startsWith(`${from}/`) && parentOf(from) !== to;
}

/** Every folder on the board as an indented tree. Click fits it, double-click
 *  (or F2, or Rename in its menu) renames it in place, and dragging a row onto
 *  another moves the folder there on disk. */
export function FolderTree({ board, onPick, onToggleCollapse, onRename, onMove, onMenu }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragging = useRef<string | null>(null);
  const live = useRef<string | null>(null);
  const edit = (path: string) => {
    live.current = path;
    setEditing(path);
  };

  /** Enter or leaving the field keeps the name; Escape doesn't. Only once. */
  const finish = (g: GroupNode, value: string | null) => {
    if (live.current !== g.path) return;
    live.current = null;
    setEditing(null);
    if (value !== null && value.trim() && value.trim() !== g.name) onRename(g, value.trim());
  };

  return (
    <ul className="tree" data-testid="folder-tree" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}>
      {board.drawGroups.map((g) => {
        if (g.hidden) return null;
        const fold = g.collapsed ? "Expand folder" : "Collapse folder";
        const cls = ["tree-row", g.collapsed && "collapsed", over === g.path && "drop", dragging.current === g.path && "dragging"].filter(Boolean).join(" ");
        return (
          <li key={g.path} style={{ paddingLeft: g.depth * 14 }}>
            <div
              className={cls}
              data-path={g.path}
              draggable={!!g.path && editing !== g.path}
              onDragStart={(e) => {
                dragging.current = g.path;
                e.dataTransfer.setData(FOLDER_DRAG, g.path);
                e.dataTransfer.setData("text/plain", g.name);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                dragging.current = null;
                setOver(null);
              }}
              onDragOver={(e) => {
                const from = dragging.current;
                if (from === null) return;
                e.preventDefault();
                const ok = canDropFolder(from, g.path);
                e.dataTransfer.dropEffect = ok ? "move" : "none";
                setOver(ok ? g.path : null);
              }}
              onDrop={(e) => {
                const from = dragging.current;
                dragging.current = null;
                setOver(null);
                if (from === null || !canDropFolder(from, g.path)) return;
                e.preventDefault();
                const moving = board.groups.get(from);
                if (moving) onMove(moving, g.path);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                onMenu(g, { x: e.clientX, y: e.clientY }, () => g.path && edit(g.path));
              }}
            >
              <button className="tree-fold" onClick={() => onToggleCollapse(g)} disabled={!g.items.length && !g.children.length} aria-label={fold} title={fold} />
              {editing === g.path ? (
                <input
                  className="tree-edit"
                  aria-label={`New name for ${g.name}`}
                  defaultValue={g.name}
                  autoFocus
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") finish(g, e.currentTarget.value);
                    if (e.key === "Escape") finish(g, null);
                  }}
                  onBlur={(e) => finish(g, e.currentTarget.value)}
                />
              ) : (
                <button
                  className="tree-name"
                  onClick={() => onPick(g)}
                  onDoubleClick={() => g.path && edit(g.path)}
                  onKeyDown={(e) => {
                    if (e.key === "F2" && g.path) {
                      e.preventDefault();
                      edit(g.path);
                    }
                  }}
                  title={g.path ? `${g.path} (double-click to rename, drag to move)` : g.name}
                >
                  <span className="tree-label">{g.name}</span>
                  <span className="tree-count">{g.total}</span>
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
