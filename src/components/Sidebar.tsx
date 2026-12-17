import type { Board, GroupNode } from "../lib/board";
import type { ViewRec } from "../types";
import { FolderTree } from "./FolderTree.js";
import { ResizeHandle, useWidth } from "./Resizer.js";

interface Props {
  board: Board;
  onPick(g: GroupNode): void;
  views: [string, ViewRec][];
  onView(id: string): void;
  onRenameView(id: string): void;
  onDeleteView(id: string): void;
  onSaveView(): void;
  onToggleCollapse(g: GroupNode): void;
  onRenameFolder(g: GroupNode, name: string): void;
  onMoveFolder(g: GroupNode, toParent: string): void;
  onFolderMenu(g: GroupNode, at: { x: number; y: number }, rename: () => void): void;
}

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** Saved views, then every folder on the board as a tree (rename and move
 *  folders right there; see FolderTree). Drag its edge to resize it. */
export function Sidebar({ board, onPick, views, onView, onRenameView, onDeleteView, onSaveView, onToggleCollapse, onRenameFolder, onMoveFolder, onFolderMenu }: Props) {
  const size = useWidth("sidebar", 248, 180, 560);
  return (
    <>
      <aside className="sidebar" style={{ flexBasis: size.width }}>
        <nav aria-label="Saved views">
          <div className="sidebar-head">
            <span>Views</span>
            <button className="sidebar-add" onClick={onSaveView} title="Save the current view" aria-label="Save the current view">+</button>
          </div>
          {views.length ? (
            <ul className="tree views" data-testid="views">
              {views.map(([id, v], i) => (
                <li key={id}>
                  <div className="tree-row">
                    <button className="tree-name" onClick={() => onView(id)} onDoubleClick={() => onRenameView(id)} title={`${v.name} (double-click to rename)`}>
                      <span className="tree-label">{v.name}</span>
                      {i < 9 && <span className="tree-count">{isMac ? "⌘" : "Ctrl+"}{i + 1}</span>}
                    </button>
                    <button className="tree-remove" onClick={() => onDeleteView(id)} aria-label={`Delete ${v.name}`} title="Delete view">×</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="sidebar-empty">Save a view to come back to part of the board.</p>
          )}
        </nav>
        <nav aria-label="Folders">
          <div className="sidebar-head">Folders</div>
          <FolderTree board={board} onPick={onPick} onToggleCollapse={onToggleCollapse} onRename={onRenameFolder} onMove={onMoveFolder} onMenu={onFolderMenu} />
        </nav>
      </aside>
      <div className="sidebar-edge">
        <ResizeHandle edge="right" size={size} label="Sidebar width" />
      </div>
    </>
  );
}
