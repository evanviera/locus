import type { Board, GroupNode } from "../lib/board";
import type { ViewRec } from "../types";

interface Props {
  board: Board;
  onPick(g: GroupNode): void;
  views: [string, ViewRec][];
  onView(id: string): void;
  onRenameView(id: string): void;
  onDeleteView(id: string): void;
  onSaveView(): void;
  onToggleCollapse(g: GroupNode): void;
}

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** Saved views, then every folder on the board in folder order. Folders that
 *  only hold other folders aren't on the board, so a row shows its parent
 *  path in grey. */
export function Sidebar({ board, onPick, views, onView, onRenameView, onDeleteView, onSaveView, onToggleCollapse }: Props) {
  return (
    <aside className="sidebar">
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
        <ul className="tree">
          {board.drawGroups.map((g) => {
            const parent = g.path.includes("/") ? g.path.slice(0, g.path.lastIndexOf("/")) : "";
            const fold = g.collapsed ? "Expand folder" : "Collapse folder";
            return (
              <li key={g.path}>
                <div className={g.collapsed ? "tree-row collapsed" : "tree-row"}>
                  <button className="tree-fold" onClick={() => onToggleCollapse(g)} disabled={!g.items.length} aria-label={fold} title={fold} />
                  <button className="tree-name" onClick={() => onPick(g)} title={g.path || g.name}>
                    <span className="tree-label">
                      {parent && <span className="tree-parent">{parent.split("/").join(" / ")} / </span>}
                      {g.name}
                    </span>
                    <span className="tree-count">{g.total}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
