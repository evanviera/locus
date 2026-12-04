import { type GroupNode, HEADER } from "../lib/board.js";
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
  const radius = Math.min(6 * px, g.w / 2, g.h / 2);
  const rect = (x: number, y: number, w: number, h: number, c: RGBA, rad = radius) =>
    r.push(x + w / 2, y + h / 2, w / 2, h / 2, 0, false, false, null, 0, MODE_SOLID, c, rad);
  if (style === "frames") {
    const line = px;
    rect(g.wx, g.wy, g.w, g.h, border);
    rect(g.wx + line, g.wy + line, g.w - line * 2, g.h - line * 2, boxes[0], Math.max(0, radius - line));
    return;
  }
  if (style === "bars") {
    rect(g.wx, g.wy, g.w, g.h, boxes[1]);
    const bar = Math.min(HEADER - 6, g.h);
    rect(g.wx, g.wy, g.w, bar, border);
    rect(g.wx, g.wy + bar / 2, g.w, bar / 2, border, 0);
    return;
  }
  if (style === "alternate") {
    rect(g.wx, g.wy, g.w, g.h, g.index % 2 ? raised : boxes[1]);
    return;
  }
  rect(g.wx, g.wy, g.w, g.h, boxes[1]);
}
