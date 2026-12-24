import type { Backend } from "../ipc";
import type { RecentProject } from "../lib/folders";
import { RecentList } from "./RecentList.js";

interface Props {
  backend: Backend;
  recent: RecentProject[];
  /** The open board's folder. */
  current?: string;
  onOpen(root: string): void;
  onPick(): void;
  onRecent(recent: RecentProject[]): void;
  onRenamed(root: string, name: string): void;
}

/** The boards opened on this computer: on the welcome screen, and when
 *  switching from an open board. */
export function Boards({ backend, recent, current, onOpen, onPick, onRecent, onRenamed }: Props) {
  return (
    <RecentList
      title="Recent boards"
      recent={recent}
      current={current}
      look={(paths) => backend.recentBoards(paths)}
      onOpen={onOpen}
      onLocate={onPick}
      onRemove={(path) => onRecent(recent.filter((r) => r.path !== path))}
      onReveal={(path) => void backend.revealBoard(path)}
      onRename={async (path, name) => {
        const p = await backend.renameBoard(path, name);
        onRenamed(path, p.name);
        onRecent(recent.map((r) => (r.path === path ? { ...r, name: p.name, id: p.id } : r)));
      }}
    />
  );
}
