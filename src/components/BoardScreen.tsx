import { useCallback, useEffect, useRef, useState } from "react";
import type { LoadedThumb, Tier } from "../types";
import type { Backend } from "../ipc";
import type { GroupNode, ItemNode } from "../lib/board";
import { isFile, layoutBoard, tidy } from "../lib/board.js";
import { arrangeInRows, matchSizes } from "../lib/arrange.js";
import type { Session } from "../lib/session";
import { Scene, snapshot } from "../canvas/scene.js";
import { FOLDER_STYLES, type FolderStyle, type Theme, prefs } from "../lib/prefs.js";
import { Toolbar } from "./Toolbar.js";
import { Sidebar } from "./Sidebar.js";
import { Viewer } from "./Viewer.js";
import { ContextMenu, type MenuEntry } from "./ContextMenu.js";
import { type MenuActions, canvasMenu, groupMenu, itemMenu } from "./menus.js";
import { copyImage, copyText } from "../lib/clipboard.js";
import { boardLink } from "../lib/share.js";
import { CloudStatus } from "./CloudStatus.js";
import { ConfirmDialog, type ConfirmRequest } from "./ConfirmDialog.js";
import { ArrangePanel } from "./ArrangePanel.js";
import { useArrange } from "./useArrange.js";
import { useLayoutCommands } from "./useLayoutCommands.js";
import { useReferenceTools } from "./useReferenceTools.js";
import { ColorPicker } from "./ColorPicker.js";
import { CompactBar } from "./CompactBar.js";
import { sourceOf } from "../lib/board.js";
import { useBoardObjects } from "./useBoardObjects.js";
import { importPureRef } from "../lib/pureref.js";
import { usePlayback } from "./usePlayback.js";
import { videoFrame } from "../lib/poster.js";
import { useDrawing } from "./useDrawing.js";
import { useMenuBar } from "./useMenuBar.js";
import { trashFolder } from "../lib/trash.js";
import { DrawBar } from "./DrawBar.js";

/** Show a folder (or the whole board) because a link asked to. */
export interface FocusRequest {
  seq: number;
  folder: string;
  error?: string | null;
}

interface Props {
  backend: Backend;
  session: Session;
  focus?: FocusRequest | null;
  theme: Theme;
  onTheme(t: Theme): void;
  onClose(): void;
}

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

export function BoardScreen({ backend, session, focus, theme, onTheme, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const [, setVersion] = useState(0);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<number | null>(null);
  const [sidebar, setSidebar] = useState(prefs.sidebar());
  const [folderStyle, setFolderStyle] = useState<FolderStyle>(() => {
    const fromUrl = new URLSearchParams(location.search).get("folders");
    return (FOLDER_STYLES as readonly string[]).includes(fromUrl ?? "") ? (fromUrl as FolderStyle) : prefs.folderStyle();
  });
  const folderStyleRef = useRef(folderStyle);
  const [viewer, setViewer] = useState<ItemNode | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [stats, setStats] = useState({ visible: 0, drawCalls: 0, fps: 0, atlas: 0, loading: false });
  const [selected, setSelected] = useState(0);
  const [cloudLeft, setCloudLeft] = useState(0);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const [cloudPaused, setCloudPaused] = useState(false);
  const showStats = new URLSearchParams(location.search).has("stats");
  const arrangeBoard = useArrange(session);
  const tools = useReferenceTools(sceneRef, hostRef, session, setNotice);
  const toolEvents = useRef(tools.events);
  toolEvents.current = tools.events;
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  const objs = useBoardObjects(sceneRef, hostRef, session, backend, setNotice);
  const objsRef = useRef(objs);
  objsRef.current = objs;
  const layout = useLayoutCommands(sceneRef, session, setNotice);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const drawing = useDrawing(session, objs.alsoRefresh, setNotice);
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  const playback = usePlayback(session, () => toolsRef.current.grayAll);
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const bar = useMenuBar({ mac: isMac, scene: () => sceneRef.current, actions: () => actions(), notify: (text) => setNotice({ text }), setFolderStyle, closeBoard: onClose });
  const barRef = useRef(bar);
  barRef.current = bar;

  const board = session.board;
  let imageCount = 0;
  for (const it of board.items.values()) if (!isFile(it) && !it.inst) imageCount += 1;

  // Where the system makes no video preview (Windows), take a frame ourselves.
  const poster = async (path: string, tier: Tier, err: unknown): Promise<LoadedThumb> => {
    const img = session.board.items.get(path)?.img;
    if (!backend.native || img?.media !== "video" || img.onlineOnly) throw err;
    const src = await backend.mediaUrl(session.root, path);
    if (!src) throw err;
    return videoFrame(src, tier);
  };

  // Create the scene once per session.
  useEffect(() => {
    const scene = new Scene(hostRef.current!, canvasRef.current!, overlayRef.current!, (p, t) => backend.loadThumb(p, t).catch((err) => poster(p, t, err)), {
      edit: (change) => session.edit(change),
      moveFiles: (items, to, copy, at) => void session.moveFiles(items, to, copy, at),
      openViewer: (it) => setViewer(sourceOf(session.board, it)),
      openFile: (it) => void backend.openFile(it.path),
      contextMenu: (target, at) => openMenu(target, at),
      selectionChanged: (n) => setSelected(n),
      stats: (s) => showStats && setStats(s),
      cloudLeft: (n) => setCloudLeft(n),
      sizesLearned: (items) => session.write(items, []),
      colorAt: (rgb, at) => toolEvents.current.colorAt(rgb, at),
      colorPicked: (rgb) => toolEvents.current.colorPicked(rgb),
      cropping: (on) => toolEvents.current.cropping(on),
      dragOut: (items) => objsRef.current.dragOut(items),
      toggleCollapse: (path) => objsRef.current.toggleCollapse(path),
      moveFolder: (g, to, at) => void session.moveFolder(g, to, at)
    });
    sceneRef.current = scene;
    scene.onSearchEnd = () => {
      setQuery("");
      setMatches(null);
    };
    scene.setGrayAll(tools.grayAll);
    scene.hierarchy = folderStyleRef.current;
    if (!backend.native) (window as unknown as { __locus: unknown }).__locus = { session, scene };
    scene.setBoard(session.board, false);
    const detachObjs = objsRef.current.attach(scene, overlayRef.current!);
    const detachMarks = drawingRef.current.attach(scene, overlayRef.current!);
    const detachPlay = playbackRef.current.attach(scene, overlayRef.current!);
    const detach = () => {
      detachPlay();
      detachMarks();
      detachObjs();
    };
    session.onBoard = (b, keep) => {
      scene.setBoard(b, keep);
      objsRef.current.refresh();
      setVersion((v) => v + 1);
    };
    session.onNotice = (text, undo) => setNotice({ text, undo });
    session.ask = (q) => new Promise((resolve) => setConfirmReq({ ...q, resolve }));
    const offFiles = backend.on("files-changed", () => void session.reload(true));
    // Letting go of Space in another window must not leave the hand tool on.
    const onBlur = () => scene.setSpace(false);
    window.addEventListener("blur", onBlur);
    const offLayout = backend.on("layout-changed", () => void session.reload(true));
    return () => {
      offFiles();
      offLayout();
      window.removeEventListener("blur", onBlur);
      void session.flush();
      detach();
      scene.dispose();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  // A board link asked for a folder: frame it (after the first frame has
  // settled the camera). A folder that's gone falls back to the whole board.
  useEffect(() => {
    if (!focus) return;
    if (focus.error) {
      setNotice({ text: focus.error });
      return;
    }
    const t = window.setTimeout(() => {
      const scene = sceneRef.current;
      if (!scene) return;
      const g = focus.folder ? session.board.groups.get(focus.folder) : undefined;
      if (g) scene.fitGroup(g);
      else scene.fit();
      if (focus.folder && !g) setNotice({ text: `“${focus.folder}” isn't on this board any more.` });
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.seq, session]);

  // The theme attribute is set by App's effect, which runs after this one, so
  // read the new colors on the next frame.
  useEffect(() => {
    const id = requestAnimationFrame(() => sceneRef.current?.readColors());
    return () => cancelAnimationFrame(id);
  }, [theme]);

  useEffect(() => {
    prefs.setSidebar(sidebar);
  }, [sidebar]);

  useEffect(() => {
    folderStyleRef.current = folderStyle;
    prefs.setFolderStyle(folderStyle);
    const scene = sceneRef.current;
    if (scene) {
      scene.hierarchy = folderStyle;
      scene.invalidate();
    }
  }, [folderStyle]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), notice.undo ? 8000 : 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const sel = () => [...(sceneRef.current?.selection ?? [])];

  const step = useCallback((dir: number) => {
    setViewer((cur) => {
      if (!cur) return cur;
      const list = cur.group.items.filter((it) => !isFile(it) && !it.inst);
      const i = list.indexOf(cur);
      return list[(i + dir + list.length) % list.length] ?? cur;
    });
  }, []);

  const viewerSource = useCallback(
    (it: ItemNode) =>
      backend.native ? Promise.resolve(backend.thumbUrl(it.path, "full")) : backend.loadThumb(it.path, "full").then((t) => URL.createObjectURL(t.blob)),
    [backend]
  );

  const arrange = () => sceneRef.current?.transformSelection(arrangeInRows);
  const sameSize = () => sceneRef.current?.transformSelection(matchSizes);

  const tidyGroup = (g: GroupNode, resetSizes = false) => {
    const before = snapshot(g.items, [g]);
    tidy(g, resetSizes);
    layoutBoard(session.board);
    session.edit({ before, after: snapshot(g.items, [g]) }, "Tidy");
    session.onBoard(session.board, true);
  };

  const newFolder = async (parent: { path: string; name: string }) => {
    const name = await session.ask({ title: `New folder in “${parent.name || "the board folder"}”`, input: "New folder", confirm: "Create" });
    if (name) void session.createFolder(parent, name.trim());
  };

  const actions = (): MenuActions => {
    const scene = sceneRef.current!;
    const sep = session.root.includes("\\") ? "\\" : "/";
    return {
      isMac,
      board: session.board,
      fullPath: (p) => (p ? `${session.root}${sep}${p.split("/").join(sep)}` : session.root),
      zoomTo: (it) => scene.toggleZoom(it),
      view: (it) => setViewer(sourceOf(session.board, it)),
      openFile: (it) => void backend.openFile(it.path),
      reveal: (p) => void backend.reveal(p),
      copyImage: (it) =>
        void copyImage(backend, it).then(
          () => setNotice({ text: `Copied ${it.img.name}.` }),
          (e) => setNotice({ text: `Couldn't copy the image. ${String(e)}` })
        ),
      canLink: !!session.boardId,
      copyLink: (folder) =>
        void copyText(boardLink(session.boardId, folder)).then(
          () => setNotice({ text: "Link copied. It opens this board for anyone who has it on their computer." }),
          () => setNotice({ text: "Couldn't copy the link." })
        ),
      copyText: (text, what) =>
        void copyText(text).then(
          () => setNotice({ text: `${what} copied.` }),
          () => setNotice({ text: `Couldn't copy.` })
        ),
      fitItems: (items) => scene.fitItems(items),
      fitGroup: (g) => scene.fitGroup(g),
      fitBoard: () => scene.fit(),
      select: (items) => scene.select(items),
      transform: (fn) => scene.transformSelection(fn),
      arrangeBy: layout.arrangeBy,
      normalize: layout.normalize,
      normalizeFrom: layout.normalizeFrom,
      setNormalizeFrom: layout.setNormalizeFrom,
      trash: (items) => layout.remove(items),
      trashFolder: (g) => void trashFolder(session, g),
      arrange,
      sameSize,
      tidy: tidyGroup,
      moveTo: (items, to, copy) => void session.moveFiles(items, to, copy, session.belowContents(to, items[0])),
      intoNewFolder: (items) => void session.groupIntoNewFolder(items),
      moveFolder: (g, to) => void session.moveFolder(g, to),
      newFolder: (parent) => void newFolder(parent),
      renameFile: (it) => void session.renameFile(it),
      renameFolder: (g) => void session.renameFolder(g),
      rescan: () => void session.reload(true),
      arrangeBoard: () => arrangeBoard.start(null),
      arrangeFolder: (g) => arrangeBoard.start(g),
      crop: (it) => tools.crop(it),
      resetCrop: (items) => tools.resetCrop(items),
      duplicate: (items) => tools.duplicate(items),
      removeInstances: (items) => tools.removeInstances(items),
      toggleGray: (items) => tools.toggleGray(items),
      grayAll: tools.grayAll,
      toggleGrayAll: () => tools.command("gray-all"),
      pickColor: () => tools.setPicking(true),
      onTop: tools.onTop,
      compact: tools.compact,
      windowCommand: (cmd) => tools.command(cmd),
      addNote: (at) => objs.addNote(at),
      caption: (it) => objs.caption(it),
      toggleLock: (items) => objs.toggleLock(items),
      canvasLocked: objs.canvasLocked,
      toggleCanvasLock: objs.toggleCanvasLock,
      setOpacity: (v, items) => objs.setOpacity(v, items),
      group: (items) => objs.group(items),
      ungroup: (items) => objs.ungroup(items),
      inGroup: (items) => objs.vgroupsOf(items).length > 0,
      saveView: () => void objs.saveView(),
      toggleCollapse: (g) => objs.toggleCollapse(g.path),
      collapseAll: (on) => objs.collapseAll(on),
      exportPng: (scope) => void objs.exportPng(scope),
      newWindow: () => void backend.newWindow(),
      importPureRef: (folder) => importPur(folder),
      draw: () => drawingRef.current.setOn(true),
      playing: playbackRef.current.playing,
      togglePlay: () => playbackRef.current.toggle()
    };
  };

  function importPur(folder: string) {
    void importPureRef(session, folder).then((nodes) => {
      if (nodes.length) sceneRef.current?.fitItems(nodes);
    });
  }

  function openMenu(target: ItemNode | GroupNode | null, at: { x: number; y: number }, over?: Partial<MenuActions>) {
    const a = { ...actions(), ...over };
    const scene = sceneRef.current!;
    const local = scene.local({ clientX: at.x, clientY: at.y });
    const items = !target ? canvasMenu(a, scene.toWorld(local.x, local.y)) : "img" in target ? itemMenu(a, target, sel()) : groupMenu(a, target);
    setMenu({ ...at, items });
  }

  const runCommand = useCallback(
    (cmd: string) => {
      const scene = sceneRef.current;
      if (!scene) return;
      if (toolsRef.current.command(cmd)) return;
      if (layoutRef.current.command(cmd)) return;
      if (barRef.current.command(cmd)) return;
      if (objsRef.current.command(cmd)) return;
      switch (cmd) {
        case "undo": return void session.undo();
        case "redo": return void session.redo();
        case "find": searchRef.current?.focus(); searchRef.current?.select(); return;
        case "fit": return scene.fit();
        case "sidebar": return setSidebar((s) => !s);
        case "reload": return void session.reload(true);
        case "reveal-root": return void backend.reveal("");
        case "arrange": return arrangeBoard.start(null);
        case "import-pureref": return importPur(sel()[0]?.group.path ?? "");
        case "draw": return drawingRef.current.setOn((v) => !v);
        case "play": return playbackRef.current.toggle();
        case "new-folder": {
          const target = sel()[0]?.group ?? { path: "", name: session.board.rootName };
          return newFolder(target);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, backend]
  );

  useEffect(() => backend.on("menu", runCommand), [backend, runCommand]);

  // Keyboard shortcuts (the native menu sends the same commands on macOS).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const scene = sceneRef.current;
      if (!scene || viewer || confirmReq || arrangeBoard.open) return;
      if (barRef.current.open) return void barRef.current.key(e);
      const typing = (e.target as HTMLElement)?.closest?.("input, textarea, select");
      if (!typing && drawingRef.current.key(e)) return;
      if (!typing && tools.key(e)) return;
      if (!typing && objsRef.current.key(e)) return;
      if (!typing && layoutRef.current.key(e)) return;
      if (!typing && barRef.current.key(e)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); runCommand(e.shiftKey ? "redo" : "undo"); return; }
      if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); runCommand("find"); return; }
      if (mod && e.key === "0") { e.preventDefault(); scene.fit(); return; }
      if (mod && e.key === "\\") { e.preventDefault(); runCommand("sidebar"); return; }
      if (mod && e.key.toLowerCase() === "a" && !typing) { e.preventDefault(); scene.select(scene.searching ? scene.found : board.drawItems); return; }
      if (mod && e.key.toLowerCase() === "d" && !typing) { e.preventDefault(); tools.duplicate(); return; }
      if (mod && !e.shiftKey && e.key.toLowerCase() === "n") { e.preventDefault(); void backend.newWindow(); return; }
      if (mod && e.shiftKey && !typing) {
        const k = e.key.toLowerCase();
        const cmd = k === "t" ? "on-top" : k === "m" ? "compact" : k === "f" ? "fit-window" : null;
        // The native menu takes these first where it has them (as with Undo).
        if (cmd) { e.preventDefault(); tools.command(cmd); return; }
      }
      if (mod && e.key.toLowerCase() === "c" && !typing && !window.getSelection()?.toString()) {
        const items = sel();
        if (!items.length) return;
        e.preventDefault();
        const a = actions();
        if (items.length === 1 && !isFile(items[0])) a.copyImage(items[0]);
        else a.copyText(items.map((it) => a.fullPath(it.path)).join("\n"), items.length === 1 ? "Path" : "Paths");
        return;
      }
      if (typing) return;
      if (e.key === " ") { e.preventDefault(); scene.setSpace(true); return; }
      const items = sel();
      switch (e.key) {
        case "Escape":
          // Back out one step: a drag, a zoom, the search (to the view before it), the selection.
          if (scene.cancelDrag() || scene.zoomOut()) break;
          if (scene.searching) onQuery("");
          else scene.select([]);
          break;
        case "Enter": if (items[0]) { if (isFile(items[0])) void backend.openFile(items[0].path); else setViewer(items[0]); } break;
        case "a": case "A": if (items.length > 1) arrange(); break;
        case "]": if (items.length) runCommand("bring-front"); break;
        case "[": if (items.length) runCommand("send-back"); break;
        case "f": case "F": items.length ? scene.fitItems(items) : scene.fit(); break;
        case "h": case "H": if (items.length) runCommand("flip-h"); break;
        case "v": case "V": if (items.length) runCommand("flip-v"); break;
        case "r": case "R": if (items.length) runCommand("reset-transform"); break;
        case "c": case "C": if (items.length === 1) tools.crop(items[0]); break;
        case "g": e.shiftKey ? tools.command("gray-all") : tools.toggleGray(); break;
        case "G": tools.command("gray-all"); break;
        case "i": case "I": tools.setPicking(!tools.picking); break;
        case "k": case "K": playbackRef.current.toggle(); break;
        case "/": e.preventDefault(); runCommand("find"); break;
        case "=": case "+": runCommand("zoom-in"); break;
        case "-": runCommand("zoom-out"); break;
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") sceneRef.current?.setSpace(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewer, runCommand, board, confirmReq, arrangeBoard.open, tools.picking, tools.compact, tools.grayAll, tools.onTop]);

  const onQuery = (q: string) => {
    setQuery(q);
    const n = sceneRef.current?.setQuery(q) ?? 0;
    setMatches(q.trim() ? n : null);
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sceneRef.current?.nextMatch(e.shiftKey ? -1 : 1);
    }
    if (e.key === "Escape") {
      onQuery("");
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <div className={tools.compact ? "app-shell compact" : "app-shell"}>
      {!tools.compact && <Toolbar
        name={board.rootName}
        images={imageCount}
        files={board.items.size - imageCount - [...board.instances.values()].reduce((a, l) => a + l.length, 0)}
        folders={board.groups.size}
        people={session.people}
        missing={session.missing}
        query={query}
        matches={matches}
        searchRef={searchRef}
        theme={theme}
        folderStyle={folderStyle}
        onFolderStyle={setFolderStyle}
        sidebar={sidebar}
        onQuery={onQuery}
        onSearchKey={onSearchKey}
        onFit={() => sceneRef.current?.fit()}
        onArrange={() => arrangeBoard.start(null)}
        drawing={drawing.on}
        onDraw={() => drawing.setOn((v) => !v)}
        arranging={!!arrangeBoard.open}
        onTheme={onTheme}
        onToggleSidebar={() => setSidebar((s) => !s)}
        onClose={onClose}
      />}
      <div className="workspace">
        {sidebar && !tools.compact && (
          <Sidebar
            board={board}
            onPick={(g) => {
              // A folder with no results is only on the board itself.
              if (sceneRef.current?.search && !sceneRef.current.search.groupGhostOf.has(g)) onQuery("");
              sceneRef.current?.fitGroup(g);
            }}
            views={objs.views}
            onView={objs.goView}
            onRenameView={(id) => void objs.renameView(id)}
            onDeleteView={objs.deleteView}
            onSaveView={() => void objs.saveView()}
            onToggleCollapse={(g) => objs.toggleCollapse(g.path)}
            onRenameFolder={(g, name) => void session.renameFolder(g, name)}
            onMoveFolder={(g, to) => void session.moveFolder(g, to)}
            onFolderMenu={(g, at, rename) => openMenu(g, at, { renameFolder: rename })}
          />
        )}
        <div className={`canvas-host${tools.collecting ? " collecting" : ""}${drawing.on ? " draw-mode" : ""}`} ref={hostRef} data-testid="canvas">
          <canvas ref={canvasRef} />
          <div className="overlay" ref={overlayRef} />
          {showStats && (
            <div className="stats" data-testid="stats">
              {stats.fps} fps · {stats.visible.toLocaleString()} visible · {stats.drawCalls} draws · {stats.atlas.toLocaleString()} thumbs{stats.loading ? " · loading" : ""}
            </div>
          )}
          {drawing.on && (
            <DrawBar
              {...drawing.style}
              onChange={drawing.set}
              onClear={drawing.clearAll}
              onDone={() => drawing.setOn(false)}
            />
          )}
          {selected > 1 && !tools.picking && !tools.cropping && <div className="selection-count">{selected} selected</div>}
          {objs.canvasLocked && (
            <div className="lock-chip" data-canvas-control>
              <span>Canvas locked</span>
              <button className="btn small" onClick={objs.toggleCanvasLock}>Unlock <kbd>⇧L</kbd></button>
            </div>
          )}
          {tools.compact && (
            <CompactBar onTop={tools.onTop} onToggleTop={() => tools.command("on-top")} onFitWindow={() => tools.command("fit-window")} onExit={() => tools.command("compact")} />
          )}
          {tools.picking && (
            <ColorPicker
              hover={tools.hover}
              picked={tools.picked}
              onCopy={(text, what) => void copyText(text).then(() => setNotice({ text: `Copied ${what}.` }), () => setNotice({ text: "Couldn't copy." }))}
              onClose={() => tools.setPicking(false)}
            />
          )}
          {tools.cropping && (
            <div className="crop-hint" data-canvas-control>
              <span>Drag the edges to crop, drag inside to move the picture</span>
              <span><kbd>↩</kbd> Done</span>
              <span><kbd>Esc</kbd> Cancel</span>
              <button className="btn small" onClick={() => tools.resetCrop()}>Show all</button>
            </div>
          )}
          {cloudLeft > 0 && (
            <CloudStatus
              left={cloudLeft}
              paused={cloudPaused}
              onToggle={() => {
                sceneRef.current?.setCloudPaused(!cloudPaused);
                setCloudPaused(!cloudPaused);
              }}
            />
          )}
        </div>
      </div>
      {viewer && <Viewer item={viewer} source={viewerSource} onStep={step} onClose={() => setViewer(null)} />}
      {arrangeBoard.open && (
        <ArrangePanel
          folder={arrangeBoard.open.folder ? { name: arrangeBoard.open.folder.name, free: arrangeBoard.open.folder.mode === "free" } : null}
          anyFree={board.drawGroups.some((g) => g.mode === "free")}
          options={arrangeBoard.open.options}
          onChange={arrangeBoard.change}
          onApply={arrangeBoard.apply}
          onCancel={arrangeBoard.cancel}
        />
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {bar.overlay}
      {confirmReq && <ConfirmDialog req={confirmReq} onDone={() => setConfirmReq(null)} />}
      {notice && (
        <div className="toast" role="status">
          <span>{notice.text}</span>
          {notice.undo && (
            <button className="btn small" onClick={() => { notice.undo!(); setNotice(null); }}>
              Undo <kbd>{MOD}Z</kbd>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
