import { type Board, type GroupNode, type ItemNode, LABEL, matchesQuery } from "../lib/board.js";
import type { FolderStyle } from "../lib/prefs";
import type { TextureStore } from "./textures";
import { type FolderColors, drawFolder } from "./folders.js";
import { type Camera, type RGBA, GRAY, MODE_ATLAS, MODE_DOT, MODE_SINGLE, MODE_SOLID, type Renderer } from "./renderer.js";
import { cropUv } from "../lib/crop.js";

// One frame of the board into the renderer: folder frames, then images (with
// a level of detail chosen by on-screen size) and file tiles, then unread dots.

export interface BoardColors extends FolderColors {
  placeholder: RGBA;
  accent: RGBA;
  accentSoft: RGBA;
  offline: RGBA;
}

export function drawBoard(
  r: Renderer, textures: TextureStore, colors: BoardColors, board: Board, cam: Camera,
  query: string[], style: FolderStyle, dropTarget: GroupNode | null
) {
  const vx0 = cam.x;
  const vy0 = cam.y;
  const vx1 = cam.x + r.width / cam.zoom;
  const vy1 = cam.y + r.height / cam.zoom;
  const px = 1 / cam.zoom; // one css pixel in world units

  // Folder frames, under every image.
  for (const g of board.drawGroups) {
    if (g.hidden) continue;
    if (g.wx > vx1 || g.wy > vy1 || g.wx + g.w < vx0 || g.wy + g.h < vy0) continue;
    if (g.w * cam.zoom < 2) continue;
    drawFolder(r, colors, style, g, px);
    if (g === dropTarget) {
      const h = Math.max(0, g.h - LABEL);
      const radius = Math.min(6 * px, g.w / 2, h / 2);
      r.push(g.wx + g.w / 2, g.wy + LABEL + h / 2, g.w / 2, h / 2, 0, false, false, null, 0, MODE_SOLID, colors.accentSoft, radius);
    }
  }

  // Images and file tiles: cull, choose a level of detail, request what is missing.
  const dpr = r.dpr;
  const dim = query.length > 0;
  let visible = 0;
  const center = { x: (vx0 + vx1) / 2, y: (vy0 + vy1) / 2 };
  const dotR = 4 * px;
  const dots: ItemNode[] = [];
  for (const it of board.drawItems) {
    if (it.minX > vx1 || it.minY > vy1 || it.maxX < vx0 || it.maxY < vy0) continue;
    visible += 1;
    const alpha = (dim && !matchesQuery(it, query) ? 0.14 : 1) * it.opacity;
    const cx = it.wx + it.ww / 2;
    const cy = it.wy + it.wh / 2;
    const rot = (it.rot * Math.PI) / 180;
    const radius = Math.min(2 * px, it.ww / 4);
    if (it.kind === "file") {
      const b = colors.border;
      const f = colors.raised;
      const line = Math.min(px, it.ww / 8);
      r.push(cx, cy, it.ww / 2, it.wh / 2, rot, false, false, null, 0, MODE_SOLID, [b[0], b[1], b[2], alpha], Math.min(4 * px, it.ww / 4));
      r.push(cx, cy, it.ww / 2 - line, it.wh / 2 - line, rot, false, false, null, 0, MODE_SOLID, [f[0], f[1], f[2], alpha], Math.min(3 * px, it.ww / 4));
      if (it.isNew && it.ww * cam.zoom > 28) dots.push(it);
      continue;
    }
    // A crop shows part of the picture bigger, so it needs a finer tier.
    const zoomIn = it.crop ? 1 / Math.min(it.crop[2] - it.crop[0], it.crop[3] - it.crop[1]) : 1;
    const screen = Math.max(it.ww, it.wh) * cam.zoom * dpr * zoomIn;
    const dist = Math.hypot(cx - center.x, cy - center.y) * cam.zoom;
    const prio = screen - dist * 0.02;
    const want = screen > 300 ? "1024" : screen > 72 ? "256" : null;
    let tex: WebGLTexture | null = null;
    if (want) {
      tex = textures.single(it.path, want);
      if (!tex) {
        textures.want(it.path, want, prio);
        tex = want === "1024" ? textures.single(it.path, "256") : null;
      }
    }
    const gray = it.gray ? GRAY : 0;
    if (tex) {
      r.push(cx, cy, it.ww / 2, it.wh / 2, rot, it.fx, it.fy, cropUv(it.crop, null), 0, MODE_SINGLE + gray, [1, 1, 1, alpha], radius, tex);
    } else {
      const slot = textures.atlas.get(it.path);
      if (slot) {
        r.push(cx, cy, it.ww / 2, it.wh / 2, rot, it.fx, it.fy, cropUv(it.crop, slot.uv), slot.layer, MODE_ATLAS + gray, [1, 1, 1, alpha], radius);
      } else {
        textures.want(it.path, "atlas", prio - 1000);
        const c = it.img.onlineOnly ? colors.offline : colors.placeholder;
        r.push(cx, cy, it.ww / 2, it.wh / 2, rot, false, false, null, 0, MODE_SOLID, [c[0], c[1], c[2], alpha], radius);
      }
    }
    if (it.isNew && it.ww * cam.zoom > 28) dots.push(it);
  }
  // Unread dots for files that are new since this computer last opened the board.
  for (const it of dots) {
    r.push(it.wx + it.ww - dotR * 2.5, it.wy + dotR * 2.5, dotR, dotR, 0, false, false, null, 0, MODE_DOT, colors.accent, 0);
  }
  r.atlasTex = textures.atlasTex;
  r.flush(cam, colors.bg);
  return { visible, center };
}
