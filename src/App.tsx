import { useCallback, useEffect, useState } from "react";
import { type Backend, getBackend } from "./ipc.js";
import { Session } from "./lib/session.js";
import { THEMES, type Theme, applyTheme, prefs } from "./lib/prefs.js";
import { Welcome } from "./components/Welcome.js";
import { BoardScreen } from "./components/BoardScreen.js";
import { UpdateBar } from "./components/UpdateBar.js";

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [theme, setTheme] = useState<Theme>(prefs.theme());
  const [recent, setRecent] = useState(prefs.recent());
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    void getBackend().then(setBackend);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    prefs.setTheme(theme);
  }, [theme]);

  const open = useCallback(
    async (root: string) => {
      if (!backend) return;
      setOpening(true);
      setError(null);
      try {
        // Save the open board first: opening another folder points the
        // native side at it, and a late save must not land there.
        await session?.flush();
        const payload = await backend.openBoard(root);
        prefs.addRecent(root);
        setRecent(prefs.recent());
        setSession(new Session(backend, root, payload));
      } catch (e) {
        setError(`Couldn't open ${root}. ${String(e)}`);
      } finally {
        setOpening(false);
      }
    },
    [backend, session]
  );

  const pick = useCallback(async () => {
    const root = await backend?.pickFolder();
    if (root) await open(root);
  }, [backend, open]);

  // A new window can be asked to open a board (`?open=<folder>`); the browser
  // build opens the generated board straight away.
  const [startWith] = useState(() => new URLSearchParams(location.search).get("open"));
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!backend || session || started) return;
    const root = startWith ?? (backend.native ? null : "/Volumes/Studio/Pre-production");
    setStarted(true);
    if (root) void open(root);
  }, [backend, session, open, startWith, started]);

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
          theme={theme}
          onTheme={setTheme}
          onClose={() => {
            void session.flush();
            setSession(null);
          }}
        />
      ) : (
        <Welcome recent={recent} onOpen={() => void pick()} onOpenRecent={(r) => void open(r)} error={opening ? null : error} />
      )}
      <UpdateBar backend={backend} beforeRestart={async () => { await session?.flush(); }} />
    </>
  );
}
