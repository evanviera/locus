import { type ArrangeOptions, DEFAULT_ARRANGE } from "./arrangeBoard.js";
import { type RecentProject, folderBase } from "./folders.js";

// Per-computer conveniences kept in localStorage. Everything shared lives in
// the board folder instead.

export const THEMES = ["dark", "graphite", "storm", "ash", "fog", "light"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_NAMES: Record<Theme, string> = {
  dark: "Dark", graphite: "Graphite", storm: "Storm", ash: "Ash", fog: "Fog", light: "Light"
};

export const FOLDER_STYLES = ["frames", "bars", "alternate", "tint"] as const;
export type FolderStyle = (typeof FOLDER_STYLES)[number];
export const FOLDER_STYLE_NAMES: Record<FolderStyle, string> = {
  frames: "Outlined folders", bars: "Title bars", alternate: "Alternating shades", tint: "Shaded folders"
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export const prefs = {
  theme: () => read<Theme>("locus:theme", "dark"),
  setTheme: (t: Theme) => write("locus:theme", t),
  /** Boards opened here, newest first. Until 0.6.4 this was a list of paths. */
  recent: (): RecentProject[] => read<(string | RecentProject)[]>("locus:recent", []).map((r) => (typeof r === "string" ? { path: r, name: folderBase(r) } : r)),
  setRecent: (list: RecentProject[]) => write("locus:recent", list),
  folderStyle: () => {
    const v = read<string>("locus:folder-style", "frames");
    return (FOLDER_STYLES as readonly string[]).includes(v) ? (v as FolderStyle) : "frames";
  },
  setFolderStyle: (v: FolderStyle) => write("locus:folder-style", v),
  sidebar: () => read<boolean>("locus:sidebar", true),
  setSidebar: (v: boolean) => write("locus:sidebar", v),
  /** Last options used in Arrange board. */
  arrange: (): ArrangeOptions => ({ ...DEFAULT_ARRANGE, ...read<Partial<ArrangeOptions>>("locus:arrange", {}) }),
  setArrange: (o: ArrangeOptions) => write("locus:arrange", o),
  /** Normalize's reference: the first image selected, or the average (personal, as in PureRef). */
  normalizeFrom: (): "first" | "average" => (read<string>("locus:normalize-from", "average") === "first" ? "first" : "average"),
  setNormalizeFrom: (v: "first" | "average") => write("locus:normalize-from", v)
};

export function applyTheme(t: Theme) {
  if (t === "dark") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

/** Personal view settings: this computer only, never written to the board. */
export const viewPrefs = {
  grayAll: () => read<boolean>("locus:gray-all", false),
  setGrayAll: (v: boolean) => write("locus:gray-all", v),
  /** Play GIFs and videos on the canvas. */
  play: () => read<boolean>("locus:play", true),
  setPlay: (v: boolean) => write("locus:play", v),
  onTop: () => read<boolean>("locus:on-top", false),
  setOnTop: (v: boolean) => write("locus:on-top", v),
  /** Per board (by its folder): canvas lock and collapsed folders. */
  canvasLocked: (root: string) => read<boolean>(`locus:locked:${root}`, false),
  setCanvasLocked: (root: string, v: boolean) => write(`locus:locked:${root}`, v),
  collapsed: (root: string) => new Set(read<string[]>(`locus:collapsed:${root}`, [])),
  setCollapsed: (root: string, v: Set<string>) => write(`locus:collapsed:${root}`, [...v])
};
