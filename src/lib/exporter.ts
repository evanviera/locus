import type { Backend } from "../ipc";
import type { ItemNode } from "./board";
import type { DrawingRec, NoteRec, Tier } from "../types";
import { markBounds, markPath } from "./drawing.js";

// Export what's on the canvas as one flattened PNG: the whole board, one
// folder or the selection. Images are drawn as arranged (size, rotation,
// flip, crop, opacity, grayscale), with notes on top. Nothing is written
// unless the person picks where to save it.

/** Largest side of an export, in pixels. */
export const MAX_SIDE = 8000;

export interface ExportNote {
  rec: NoteRec;
  at: { x: number; y: number; w: number };
}

export interface ExportJob {
  items: ItemNode[];
  notes: ExportNote[];
  /** Drawn marks to include (the whole board's, or those inside the export). */
  marks?: DrawingRec[];
  background: string;
  text: string;
  /** Pixels per world unit (capped so the long side stays under MAX_SIDE). */
  scale?: number;
}

function bounds(job: ExportJob) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of job.items) {
    x0 = Math.min(x0, it.minX);
    y0 = Math.min(y0, it.minY);
    x1 = Math.max(x1, it.maxX);
    y1 = Math.max(y1, it.maxY);
  }
  for (const n of job.notes) {
    x0 = Math.min(x0, n.at.x);
    y0 = Math.min(y0, n.at.y);
    x1 = Math.max(x1, n.at.x + n.at.w);
    y1 = Math.max(y1, n.at.y + n.rec.size * 1.4 * Math.max(1, n.rec.text.split("\n").length));
  }
  for (const m of job.marks ?? []) {
    const b = markBounds(m);
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}

/** Wrap text to a width; one entry per drawn line. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.replace(/^#{1,3}\s+/, "").replace(/^\s*[-*]\s+/, "• ").replace(/\*\*|`/g, "").split(/\s+/);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && ctx.measureText(next).width > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

async function bitmapOf(backend: Backend, path: string, tier: Tier): Promise<ImageBitmap | null> {
  try {
    const blob = backend.native ? await (await fetch(backend.thumbUrl(path, tier))).blob() : (await backend.loadThumb(path, tier)).blob;
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}

/** Desaturate in place (canvas filters aren't everywhere). */
function grayscale(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}

export async function renderExport(backend: Backend, job: ExportJob, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const b = bounds(job);
  if (b.x0 === Infinity) throw new Error("Nothing to export");
  const margin = 24;
  const ww = b.x1 - b.x0 + margin * 2;
  const wh = b.y1 - b.y0 + margin * 2;
  const scale = Math.min(job.scale ?? 2, MAX_SIDE / Math.max(ww, wh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(ww * scale));
  canvas.height = Math.max(1, Math.round(wh * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = job.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  const ox = b.x0 - margin;
  const oy = b.y0 - margin;

  const pics = [...job.items].filter((it) => it.kind === "image").sort((a, c) => a.order - c.order);
  const tierFor = (it: ItemNode): Tier => {
    const px = Math.max(it.ww, it.wh) * scale;
    return px > 1024 ? "full" : px > 256 ? "1024" : "256";
  };
  // Load a few at a time, draw in paint order.
  const loaded: (ImageBitmap | null)[] = [];
  const BATCH = 8;
  for (let i = 0; i < pics.length; i += 1) {
    if (i % BATCH === 0) {
      const batch = pics.slice(i, i + BATCH);
      loaded.push(...(await Promise.all(batch.map((it) => bitmapOf(backend, it.path, tierFor(it))))));
      onProgress?.(Math.min(i + BATCH, pics.length), pics.length);
    }
    const it = pics[i];
    const bmp = loaded[i];
    loaded[i] = null;
    if (!bmp) continue;
    // The visible part of the picture, in bitmap pixels.
    const c = it.crop ?? [0, 0, 1, 1];
    const sx = c[0] * bmp.width, sy = c[1] * bmp.height;
    const sw = (c[2] - c[0]) * bmp.width, sh = (c[3] - c[1]) * bmp.height;
    const dw = it.ww * scale;
    const dh = it.wh * scale;
    let src: CanvasImageSource = bmp;
    let rect = [sx, sy, sw, sh];
    if (it.gray) {
      const tmp = document.createElement("canvas");
      tmp.width = Math.max(1, Math.round(dw));
      tmp.height = Math.max(1, Math.round(dh));
      const t = tmp.getContext("2d")!;
      t.drawImage(bmp, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);
      grayscale(t, tmp.width, tmp.height);
      src = tmp;
      rect = [0, 0, tmp.width, tmp.height];
    }
    ctx.save();
    ctx.globalAlpha = it.opacity;
    ctx.translate((it.wx + it.ww / 2 - ox) * scale, (it.wy + it.wh / 2 - oy) * scale);
    ctx.rotate((it.rot * Math.PI) / 180);
    ctx.scale(it.fx ? -1 : 1, it.fy ? -1 : 1);
    ctx.drawImage(src, rect[0], rect[1], rect[2], rect[3], -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    bmp.close();
  }

  for (const m of job.marks ?? []) {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, -ox * scale, -oy * scale);
    ctx.strokeStyle = m.color;
    ctx.lineWidth = m.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (m.dashed) ctx.setLineDash([m.width * 3, m.width * 2.2]);
    ctx.stroke(new Path2D(markPath(m)));
    ctx.restore();
  }

  ctx.fillStyle = job.text;
  ctx.textBaseline = "top";
  for (const n of job.notes) {
    const size = n.rec.size * scale;
    ctx.font = `${size}px -apple-system, "Segoe UI", sans-serif`;
    const lines = wrap(ctx, n.rec.text, n.at.w * scale);
    lines.forEach((line, i) => ctx.fillText(line, (n.at.x - ox) * scale, (n.at.y - oy) * scale + i * size * 1.4));
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the PNG"))), "image/png"));
}

/** A file name for an export: "Board name – Folder.png". */
export function exportName(board: string, part?: string) {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `${clean(board)}${part ? ` – ${clean(part)}` : ""}.png`;
}
