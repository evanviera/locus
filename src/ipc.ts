import type { FolderCheck, FolderProject } from "./lib/folders";
import type { BoardPayload, LayoutDoc, LoadedThumb, Tier } from "./types";
import { mockBackend } from "./lib/mockBackend.js";
import type { PurPlan } from "./lib/pureref";

/** Where a `locus://board/<id>` link points, for the window that shows it.
 *  `root` is null when this window already shows that board. */
export interface LinkTarget {
  seq: number;
  root: string | null;
  folder: string;
  error: string | null;
  /** The board isn't on this computer yet: its id, and what the link says about it (folders.ts parseHint). */
  lost: { id: string; hint: string } | null;
}

/** Everything the UI needs from the native side. The browser build (used by
 *  `npm run dev:vite` and the e2e tests) swaps in a generated mock board. */
export interface Backend {
  native: boolean;
  pickFolder(): Promise<string | null>;
  /** Is this folder a board, or is one right above or below it? Writes nothing. */
  checkFolder(path: string): Promise<FolderCheck>;
  /** The board at each path, null where the folder isn't here. */
  recentBoards(paths: string[]): Promise<(FolderProject | null)[]>;
  /** Make a folder a board, with a name for the team. */
  setUpBoard(path: string, name: string): Promise<void>;
  /** Rename a board for everyone who shares its folder. */
  renameBoard(path: string, name: string): Promise<FolderProject>;
  revealBoard(path: string): Promise<void>;
  /** Only a folder that's set up; checkFolder first. */
  openBoard(root: string): Promise<BoardPayload>;
  rescan(): Promise<BoardPayload>;
  saveLayout(own: LayoutDoc): Promise<void>;
  compactLayout(): Promise<void>;
  moveImage(from: string, toFolder: string, copy: boolean): Promise<string>;
  /** Rename a file or folder in place; returns its new path. */
  renamePath(path: string, name: string): Promise<string>;
  /** Move a folder into another one ("" = the board folder). Its new path. */
  moveFolder(path: string, toParent: string): Promise<string>;
  /** Move files to the system Trash; returns the paths that went. */
  trashFiles(paths: string[]): Promise<string[]>;
  /** Move a folder and everything in it to the system Trash. */
  trashFolder(path: string): Promise<void>;
  /** Save bytes (pasted or dropped in) as a new file; returns its path. */
  importBytes(toFolder: string, name: string, bytes: Uint8Array): Promise<string>;
  /** Download an image from the web into a folder; returns its path. */
  importUrl(url: string, toFolder: string, name?: string): Promise<string>;
  /** Undo an import: remove the file it made, if it is unchanged. */
  discardImport(path: string, size: number): Promise<void>;
  createFolder(parent: string, name: string): Promise<string>;
  /** Choose a PureRef board (.pur) to import; its full path, or null. */
  pickPureRef(): Promise<string | null>;
  /** Write a PureRef board's images into a new folder (subfolders per group). */
  importPureRef(pur: string, toFolder: string): Promise<PurPlan>;
  /** Undo a PureRef import's folder: remove it while it is empty. */
  discardFolder(path: string): Promise<void>;
  reveal(path: string): Promise<void>;
  openFile(path: string): Promise<void>;
  /** A thumbnail; reading an online-only file makes the sync app download it. */
  loadThumb(path: string, tier: Tier): Promise<LoadedThumb>;
  thumbUrl(path: string, tier: Tier): string;
  /** Where the webview can read a board file itself (GIFs and videos play from it). */
  mediaUrl(root: string, path: string): Promise<string | null>;
  /** Ask where to save an exported PNG and write it; the saved path, or null if cancelled. */
  saveExport(name: string, bytes: Uint8Array): Promise<string | null>;
  /** Start dragging files (full paths) out to another app. False where that isn't possible. */
  dragOut(paths: string[], icon: string): Promise<boolean>;
  /** Open another window (on a board folder, or the start screen). */
  newWindow(root?: string): Promise<void>;
  /** The person's own keyboard shortcuts, for the menu bar (id → accelerator or null). */
  setMenuKeys(keys: Record<string, string | null>): Promise<void>;
  /** The board link that launched the app, if this window should show it. */
  takeLink(): Promise<LinkTarget | null>;
  /** "open-link" payloads are LinkTarget JSON. */
  on(event: "files-changed" | "layout-changed" | "menu" | "open-link", handler: (payload: string) => void): () => void;
}

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function tauriBackend(): Promise<Backend> {
  const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
  // Events are for this window only: each window has its own board.
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const win = getCurrentWebviewWindow();
  const listen = win.listen.bind(win);
  const url = (path: string, tier: Tier) => convertFileSrc(`${tier}/${path}`, "thumb");
  return {
    native: true,
    pickFolder: () => invoke("pick_folder"),
    checkFolder: (path) => invoke("check_folder", { path }),
    recentBoards: (paths) => invoke("recent_boards", { paths }),
    setUpBoard: (path, name) => invoke("set_up_board", { path, name }),
    renameBoard: (path, name) => invoke("rename_board", { path, name }),
    revealBoard: (path) => invoke("reveal_board", { path }),
    openBoard: (root) => invoke("open_board", { root }),
    rescan: () => invoke("rescan"),
    saveLayout: (own) => invoke("save_layout", { own }),
    compactLayout: () => invoke("compact_layout"),
    moveImage: (from, toFolder, copy) => invoke("move_image", { from, toFolder, copy }),
    renamePath: (path, name) => invoke("rename_path", { path, name }),
    moveFolder: (path, toParent) => invoke("move_folder", { path, toParent }),
    trashFiles: (paths) => invoke("trash_files", { paths }),
    trashFolder: (path) => invoke("trash_folder", { path }),
    importBytes: (toFolder, name, bytes) =>
      invoke("import_bytes", bytes, { headers: { "x-folder": encodeURIComponent(toFolder), "x-name": encodeURIComponent(name) } }),
    importUrl: (url, toFolder, name) => invoke("import_url", { url, toFolder, name: name ?? null }),
    discardImport: (path, size) => invoke("discard_import", { path, size }),
    createFolder: (parent, name) => invoke("create_folder", { parent, name }),
    pickPureRef: () => invoke("pick_pureref"),
    importPureRef: (pur, toFolder) => invoke("import_pureref", { pur, toFolder }),
    discardFolder: (path) => invoke("discard_folder", { path }),
    reveal: (path) => invoke("reveal", { path }),
    openFile: (path) => invoke("open_file", { path }),
    thumbUrl: url,
    mediaUrl: async (root, path) => convertFileSrc(`${root.replace(/[\\/]+$/, "")}/${path}`),
    saveExport: (name, bytes) => invoke("save_export", bytes, { headers: { "x-name": encodeURIComponent(name) } }),
    async dragOut(paths, icon) {
      const { startDrag } = await import("@crabnebula/tauri-plugin-drag");
      await startDrag({ item: paths, icon, mode: "copy" });
      return true;
    },
    newWindow: (root) => invoke("new_window", { root: root ?? null }),
    setMenuKeys: (keys) => invoke("set_menu_keys", { keys }),
    takeLink: () => invoke("take_link"),
    async loadThumb(path, tier) {
      const res = await fetch(url(path, tier));
      if (!res.ok) throw new Error(`thumb ${res.status}`);
      const m = /^(\d+)x(\d+)$/.exec(res.headers.get("X-Image-Size") ?? "");
      return { blob: await res.blob(), size: m ? [Number(m[1]), Number(m[2])] : undefined };
    },
    on(event, handler) {
      const name = event === "menu" || event === "open-link" ? event : `board:${event}`;
      let stop: (() => void) | null = null;
      let cancelled = false;
      void listen<unknown>(name, (e) => handler(typeof e.payload === "string" ? e.payload : JSON.stringify(e.payload ?? ""))).then((un) => {
        if (cancelled) un();
        else stop = un;
      });
      return () => {
        cancelled = true;
        stop?.();
      };
    }
  };
}

let backendPromise: Promise<Backend> | null = null;

export function getBackend(): Promise<Backend> {
  backendPromise ??= isTauri ? tauriBackend() : Promise.resolve(mockBackend());
  return backendPromise;
}
