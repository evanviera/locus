import type { BoardPayload, LayoutDoc, LoadedThumb, Tier } from "./types";
import { mockBackend } from "./lib/mockBackend.js";

/** Everything the UI needs from the native side. The browser build (used by
 *  `npm run dev:vite` and the e2e tests) swaps in a generated mock board. */
export interface Backend {
  native: boolean;
  pickFolder(): Promise<string | null>;
  openBoard(root: string): Promise<BoardPayload>;
  rescan(): Promise<BoardPayload>;
  saveLayout(own: LayoutDoc): Promise<void>;
  compactLayout(): Promise<void>;
  moveImage(from: string, toFolder: string, copy: boolean): Promise<string>;
  /** Rename a file or folder in place; returns its new path. */
  renamePath(path: string, name: string): Promise<string>;
  /** Save bytes (pasted or dropped in) as a new file; returns its path. */
  importBytes(toFolder: string, name: string, bytes: Uint8Array): Promise<string>;
  /** Download an image from the web into a folder; returns its path. */
  importUrl(url: string, toFolder: string, name?: string): Promise<string>;
  /** Undo an import: remove the file it made, if it is unchanged. */
  discardImport(path: string, size: number): Promise<void>;
  createFolder(parent: string, name: string): Promise<string>;
  reveal(path: string): Promise<void>;
  openFile(path: string): Promise<void>;
  /** A thumbnail; reading an online-only file makes the sync app download it. */
  loadThumb(path: string, tier: Tier): Promise<LoadedThumb>;
  thumbUrl(path: string, tier: Tier): string;
  on(event: "files-changed" | "layout-changed" | "menu", handler: (payload: string) => void): () => void;
}

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function tauriBackend(): Promise<Backend> {
  const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const url = (path: string, tier: Tier) => convertFileSrc(`${tier}/${path}`, "thumb");
  return {
    native: true,
    pickFolder: () => invoke("pick_folder"),
    openBoard: (root) => invoke("open_board", { root }),
    rescan: () => invoke("rescan"),
    saveLayout: (own) => invoke("save_layout", { own }),
    compactLayout: () => invoke("compact_layout"),
    moveImage: (from, toFolder, copy) => invoke("move_image", { from, toFolder, copy }),
    renamePath: (path, name) => invoke("rename_path", { path, name }),
    importBytes: (toFolder, name, bytes) =>
      invoke("import_bytes", bytes, { headers: { "x-folder": encodeURIComponent(toFolder), "x-name": encodeURIComponent(name) } }),
    importUrl: (url, toFolder, name) => invoke("import_url", { url, toFolder, name: name ?? null }),
    discardImport: (path, size) => invoke("discard_import", { path, size }),
    createFolder: (parent, name) => invoke("create_folder", { parent, name }),
    reveal: (path) => invoke("reveal", { path }),
    openFile: (path) => invoke("open_file", { path }),
    thumbUrl: url,
    async loadThumb(path, tier) {
      const res = await fetch(url(path, tier));
      if (!res.ok) throw new Error(`thumb ${res.status}`);
      const m = /^(\d+)x(\d+)$/.exec(res.headers.get("X-Image-Size") ?? "");
      return { blob: await res.blob(), size: m ? [Number(m[1]), Number(m[2])] : undefined };
    },
    on(event, handler) {
      const name = event === "menu" ? "menu" : `board:${event}`;
      let stop: (() => void) | null = null;
      let cancelled = false;
      void listen<string>(name, (e) => handler(String(e.payload ?? ""))).then((un) => {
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
