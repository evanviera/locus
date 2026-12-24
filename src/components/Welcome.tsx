import type { Backend } from "../ipc";
import type { RecentProject } from "../lib/folders";
import { RecentList } from "./RecentList.js";

interface Props {
  backend: Backend;
  recent: RecentProject[];
  onOpen(): void;
  onOpenRecent(root: string): void;
  onRecent(recent: RecentProject[]): void;
  error: string | null;
}

export function Welcome({ backend, recent, onOpen, onOpenRecent, onRecent, error }: Props) {
  return (
    <main className="welcome">
      <div className="welcome-inner">
        <h1>Locus</h1>
        <p className="welcome-lede">Open a folder to see every image in it, and in every folder below it, on one board.</p>
        <button className="btn primary" onClick={onOpen}>
          Open folder…
        </button>
        {error && <p className="welcome-error" role="alert">{error}</p>}
        <RecentList
          title="Recent boards"
          recent={recent}
          look={(paths) => backend.recentBoards(paths)}
          onOpen={onOpenRecent}
          onLocate={onOpen}
          onRemove={(path) => onRecent(recent.filter((r) => r.path !== path))}
          onReveal={(path) => void backend.revealBoard(path)}
          onRename={async (path, name) => {
            const p = await backend.renameBoard(path, name);
            onRecent(recent.map((r) => (r.path === path ? { ...r, name: p.name, id: p.id } : r)));
          }}
        />
      </div>
    </main>
  );
}
