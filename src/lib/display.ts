import { setLabelHeight } from "./board.js";

// How the canvas looks and answers, for this computer (Preferences). Folder
// bar height changes frame geometry on this screen only; folder positions
// on the board are shared and don't move.

export type WheelMode = "auto" | "zoom" | "pan";
export type FarNames = "top" | "all" | "none";

export interface Display {
  /** Height of the strip a folder's name sits in, above its frame (canvas units). */
  barHeight: number;
  /** Folder name size (screen px at 100% zoom and closer). */
  nameSize: number;
  /** Subfolder name size. */
  subNameSize: number;
  /** Image counts next to folder names. */
  showCounts: boolean;
  /** Zoomed far out: names of top folders only, all folders, or none. */
  farNames: FarNames;
  /** Smallest a name may shrink to when zoomed out (fraction of its size). */
  minNameScale: number;
  /** A mouse wheel or two-finger scroll: guess (wheel zooms, trackpad pans), always zoom, or always pan. */
  wheel: WheelMode;
  /** Zoom speed (1 = normal). */
  zoomSpeed: number;
  /** Double-click an image: zoom to it, or view it full size. */
  doubleClick: "zoom" | "view";
}

export const DEFAULT_DISPLAY: Display = {
  barHeight: 60, nameSize: 13, subNameSize: 13, showCounts: true, farNames: "top", minNameScale: 0.6,
  wheel: "auto", zoomSpeed: 1, doubleClick: "zoom"
};

const KEY = "locus:display";

function load(): Display {
  try {
    return { ...DEFAULT_DISPLAY, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_DISPLAY };
  }
}

let current: Display = typeof localStorage === "undefined" ? { ...DEFAULT_DISPLAY } : load();
const listeners = new Set<() => void>();

export const display = (): Display => current;

/** CSS variables and the bar height follow the settings. */
function apply() {
  setLabelHeight(current.barHeight);
  if (typeof document === "undefined") return;
  const s = document.documentElement.style;
  s.setProperty("--folder-name-size", `${current.nameSize}px`);
  s.setProperty("--subfolder-name-size", `${current.subNameSize}px`);
  document.documentElement.toggleAttribute("data-hide-counts", !current.showCounts);
}
apply();

export function setDisplay(d: Display) {
  current = d;
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* ignore */
  }
  apply();
  listeners.forEach((f) => f());
}

export function onDisplayChanged(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    current = load();
    apply();
    listeners.forEach((f) => f());
  });
}

/** A label's height for a name size (the line plus a little air). */
export const nameHeight = (size: number) => Math.round(size * 1.65);
