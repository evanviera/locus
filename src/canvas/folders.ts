import { type GroupNode, LABEL } from "../lib/board.js";
import type { FolderStyle } from "../lib/prefs";
import { type RGBA, MODE_SOLID, type Renderer } from "./renderer.js";

// Folder boxes. People pick the style in the toolbar; each one makes nesting
// readable a different way, using only the theme's greys.

export interface FolderColors {
  bg: RGBA;
  boxes: RGBA[];
  border: RGBA;
  raised: RGBA;
}

/** One folder group's frame in the chosen style. Groups float side by side
 *  on the canvas, so every style only has to separate a group from the
 *  background and give its name strip a place.
 *  frames:    one fill, outlined (default)
 *  bars:      the name strip is a darker bar
 *  alternate: neighbours alternate between two shades
 *  tint:      a plain shaded area, no outline */
export function drawFolder(r: Renderer, colors: FolderColors, style: FolderStyle, g: GroupNode, px: number) {
  const { boxes, border, raised } = colors;
  // The name strip is above the frame; only Title bars fills it.
  const top = g.wy + LABEL;
  const h = Math.max(0, g.h - LABEL);
  const radius = Math.min(6 * px, g.w / 2, h / 2);
  const rect = (x: number, y: number, w: number, hh: number, c: RGBA, rad = radius) =>
    r.push(x + w / 2, y + hh / 2, w / 2, hh / 2, 0, false, false, null, 0, MODE_SOLID, c, rad);
  if (style === "frames") {
    const line = px;
    rect(g.wx, top, g.w, h, border);
    rect(g.wx + line, top + line, g.w - line * 2, h - line * 2, boxes[0], Math.max(0, radius - line));
    return;
  }
  if (style === "bars") {
    const bar = Math.min(LABEL, g.h);
    const rad = Math.min(6 * px, g.w / 2, bar / 2);
    rect(g.wx, g.wy, g.w, bar, border, rad);
    rect(g.wx, g.wy + bar / 2, g.w, bar / 2, border, 0);
    rect(g.wx, top, g.w, h, boxes[1]);
    rect(g.wx, top, g.w, h / 2, boxes[1], 0);
    return;
  }
  if (style === "alternate") {
    rect(g.wx, top, g.w, h, g.index % 2 ? raised : boxes[1]);
    return;
  }
  rect(g.wx, top, g.w, h, boxes[1]);
}
