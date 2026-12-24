import { useCallback, useEffect, useRef, useState } from "react";
import { type Backend, getBackend } from "./ipc.js";
import { Session } from "./lib/session.js";
import { THEMES, type Theme, applyTheme, prefs } from "./lib/prefs.js";
import { Welcome } from "./components/Welcome.js";
import { BoardScreen, type FocusRequest } from "./components/BoardScreen.js";
import type { LinkTarget } from "./ipc";
import { SetupSheet } from "./components/SetupSheet.js";
import { ConfirmDialog } from "./components/ConfirmDialog.js";
import { type FolderCheck, type FolderWords, type RecentProject, addRecent, lookFor, parseHint } from "./lib/folders.js";
import { UpdateBar } from "./components/UpdateBar.js";

const WORDS: FolderWords = {
  app: "Locus",
  noun: "board",
  adds: "Setting it up adds a hidden .locus folder for the layout your team shares. Your images stay as they are."
};

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [theme, setTheme] = useState<Theme>(prefs.theme());
  const [recent, setRecentState] = useState(prefs.recent);
  /** A folder that isn't a board yet: asked about before anything is written. */
  const [sheet, setSheet] = useState<FolderCheck | null>(null);
  /** A link to a board that isn't on this computer. */
  const [lost, setLost] = useState<(LinkTarget & { problem?: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [focus, setFocus] = useState<FocusRequest | null>(null);

  useEffect(() => {
    void getBackend().then(setBackend);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    prefs.setTheme(theme);
  }, [theme]);

  const setRecent = useCallback((list: RecentProject[]) => {
    prefs.setRecent(list);
    setRecentState(list);
  }, []);

  // Every way in (picking, a recent board, a link, a new window) looks at the
  // folder first: Locus writes into one only after someone sets it up.
  const open = useCallback(
    async (root: string): Promise<boolean> => {
      if (!backend) return false;
      setOpening(true);
      setError(null);
      try {
        const check = await backend.checkFolder(root);
        if (check.state === "missing") {
          const name = prefs.recent().find((r) => r.path === root)?.name ?? check.project.name;
          setError(`Can't find “${name}”. Check that its drive is connected and the folder is still synced.`);
          return false;
        }
        if (check.state !== "ready") {
          setSheet(check);
          return false;
        }
        setSheet(null);
        // Save the open board first: opening another folder points the
        // native side at it, and a late save must not land there.
        await session?.flush();
        const payload = await backend.openBoard(root);
        setRecent(addRecent(prefs.recent(), check.project));
        setSession(new Session(backend, root, payload));
        return true;
      } catch (e) {
        setError(`Couldn't open ${root}. ${String(e)}`);
        return false;
      } finally {
        setOpening(false);
      }
    },
    [backend, session, setRecent]
  );

  const pick = useCallback(async () => {
    const root = await backend?.pickFolder();
    if (root) await open(root);
  }, [backend, open]);

  // A new window can be asked to open a board (`?open=<folder>`, and
  // `&folder=<path>` from a board link); the browser build opens the
  // generated board straight away.
  const [startWith] = useState(() => new URLSearchParams(location.search).get("open"));
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!backend || session || started) return;
    const root = startWith ?? (backend.native ? null : "/Volumes/Studio/Pre-production");
    setStarted(true);
    const folder = new URLSearchParams(location.search).get("folder");
    if (root) void open(root).then((ok) => ok && folder && setFocus({ seq: -1, folder }));
  }, [backend, session, open, startWith, started]);

  // Board links (`locus://board/<id>`): the native side picks the window and
  // sends where to go; one that launched the app waits for us to ask.
  const seen = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const followLink = useCallback(
    async (t: LinkTarget | null) => {
      if (!t || t.seq <= seen.current) return;
      seen.current = t.seq;
      if (t.error) {
        if (sessionRef.current) setFocus({ seq: t.seq, folder: "", error: t.error });
        else setError(t.error);
        return;
      }
      if (t.lost) {
        setLost(t);
        return;
      }
      if (t.root && t.root !== sessionRef.current?.root && !(await open(t.root))) return;
      setFocus({ seq: t.seq, folder: t.folder });
    },
    [open]
  );
  useEffect(() => {
    if (!backend) return;
    void backend.takeLink().then(followLink);
    return backend.on("open-link", (raw) => {
      try {
        void followLink(JSON.parse(raw) as LinkTarget);
      } catch {
        // not a link payload
      }
    });
  }, [backend, followLink]);

  /** Pick the folder a link is for: the one chosen, or the board right above or below it. */
  const findLost = async (t: LinkTarget) => {
    const path = await backend?.pickFolder();
    if (!backend || !path) return;
    const check = await backend.checkFolder(path);
    const board = [check.state === "ready" ? check.project : null, check.inside, ...check.below].find((b) => b && b.id === t.lost?.id);
    if (!board) return setLost({ ...t, problem: `“${check.project.name}” isn't the folder this link is for.` });
    setLost(null);
    if (await open(board.path)) setFocus({ seq: t.seq, folder: t.folder });
  };

  // File > Open Folder works with or without a board open; View > Theme steps
  // through the themes (the toolbar has the full list).
  useEffect(() => {
    if (!backend) return;
    return backend.on("menu", (cmd) => {
      if (cmd === "open") void pick();
      if (cmd === "new-window") void backend.newWindow();
      if (cmd === "theme") setTheme((t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]);
    });
  }, [backend, pick]);

  if (!backend) return null;
  return (
    <>
      {session ? (
        <BoardScreen
          key={session.root}
          backend={backend}
          session={session}
          focus={focus}
          theme={theme}
          onTheme={setTheme}
          onClose={() => {
            void session.flush();
            setSession(null);
          }}
        />
      ) : (
        <Welcome backend={backend} recent={recent} onRecent={setRecent} onOpen={() => void pick()} onOpenRecent={(r) => void open(r)} error={opening ? null : error} />
      )}
      {lost && (
        <ConfirmDialog
          key={lost.problem ?? ""}
          req={{
            title: "That board isn't here yet",
            body: `${lost.problem ? `${lost.problem} ` : ""}${lookFor(parseHint(lost.lost?.hint), WORDS)}`,
            confirm: "Find the folder…",
            resolve: (v) => (v ? void findLost(lost) : setLost(null))
          }}
          onDone={() => {}}
        />
      )}
      {sheet && (
        <SetupSheet
          key={sheet.project.path}
          check={sheet}
          words={WORDS}
          primary="btn primary"
          onOpen={(path) => void open(path)}
          onSetUp={async (name) => {
            await backend.setUpBoard(sheet.project.path, name);
            await open(sheet.project.path);
          }}
          onPick={() => void pick()}
          onRetry={() => void open(sheet.project.path)}
          onClose={() => setSheet(null)}
        />
      )}
      <UpdateBar backend={backend} beforeRestart={async () => { await session?.flush(); }} />
    </>
  );
}
