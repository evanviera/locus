import { GAP, ROW_H } from "./board.js";

// How far apart arranging puts images, and how close snapping pulls.
// Personal (this computer): Arrange › Spacing…. The space between folders and
// inside them is board layout, set per folder in Arrange board.
//
// The image gap is in canvas units (pixels at 100% zoom). Scaled, it's the
// gap for an image of the standard height (220) and grows or shrinks with
// the images being arranged (the median height), never below 2 units.

export interface Spacing {
  /** Space between images for Push (⌘ arrows), Tidy into rows and Arrange (⌘P, ⌥⌘N…). */
  gap: number;
  /** Scale that gap with the images' size. */
  scale: boolean;
  /** Snap to other images' edges and centers while dragging. */
  snap: boolean;
  /** How close (screen pixels) an edge must come to snap. */
  snapDistance: number;
}

export const DEFAULT_SPACING: Spacing = { gap: GAP, scale: true, snap: true, snapDistance: 6 };

const KEY = "locus:spacing";

function load(): Spacing {
  try {
    return { ...DEFAULT_SPACING, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_SPACING };
  }
}

let current = typeof localStorage === "undefined" ? { ...DEFAULT_SPACING } : load();

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) current = load();
  });
}

export const spacing = (): Spacing => current;

export function setSpacing(s: Spacing) {
  current = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/** The gap between images of these heights (canvas units). */
export function imageGap(heights: number[], s: Spacing = current): number {
  if (s.gap <= 0) return 0;
  if (!s.scale) return s.gap;
  const sorted = [...heights].sort((a, b) => a - b);
  const h = sorted[Math.floor(sorted.length / 2)] || ROW_H;
  return Math.max(Math.min(2, s.gap), (h / ROW_H) * s.gap);
}
