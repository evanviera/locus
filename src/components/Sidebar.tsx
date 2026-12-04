import type { Board, GroupNode } from "../lib/board";

interface Props {
  board: Board;
  onPick(g: GroupNode): void;
}

/** Every folder on the board, in folder order. Folders that only hold other
 *  folders aren't on the board, so a row shows its parent path in grey. */
export function Sidebar({ board, onPick }: Props) {
  return (
    <nav className="sidebar" aria-label="Folders">
      <div className="sidebar-head">Folders</div>
      <ul className="tree">
        {board.drawGroups.map((g) => {
          const parent = g.path.includes("/") ? g.path.slice(0, g.path.lastIndexOf("/")) : "";
          return (
            <li key={g.path}>
              <div className="tree-row">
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
  );
}
