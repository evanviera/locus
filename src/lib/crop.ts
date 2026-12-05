import type { Crop } from "../types";
import type { ItemNode } from "./board";

// Non-destructive crop. A crop is the visible part of an image as fractions
// of its full size: [left, top, right, bottom] in the file's own pixels,
// before flipping or rotating. Only the layout record holds it.

export const FULL: Crop = [0, 0, 1, 1];
/** Smallest crop side, as a fraction of the image. */
export const MIN_CROP = 0.02;

/** A stored crop, or null when there is none (or it is unusable). */
export function validCrop(c: unknown): Crop | null {
  if (!Array.isArray(c) || c.length !== 4 || !c.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  const [l, t, r, b] = c as Crop;
  if (l < 0 || t < 0 || r > 1 || b > 1 || r - l < MIN_CROP / 2 || b - t < MIN_CROP / 2) return null;
  if (l <= 1e-4 && t <= 1e-4 && r >= 1 - 1e-4 && b >= 1 - 1e-4) return null;
  return [l, t, r, b];
}

/** How the crop changes the shape: shown aspect = full aspect × this. */
export function cropRatio(c: Crop | null): number {
  return c ? (c[2] - c[0]) / (c[3] - c[1]) : 1;
}

/** Texture coordinates for the crop inside a sub-rectangle (an atlas slot). */
export function cropUv(c: Crop | null, uv: [number, number, number, number] | null): [number, number, number, number] | null {
  if (!c) return uv;
  const [u0, v0, u1, v1] = uv ?? FULL;
  return [u0 + (u1 - u0) * c[0], v0 + (v1 - v0) * c[1], u0 + (u1 - u0) * c[2], v0 + (v1 - v0) * c[3]];
}

/** Keep a crop inside the image and at least the minimum size. */
export function clampCrop(c: Crop): Crop {
  let [l, t, r, b] = c;
  l = Math.max(0, Math.min(l, 1 - MIN_CROP));
  t = Math.max(0, Math.min(t, 1 - MIN_CROP));
  r = Math.min(1, Math.max(r, l + MIN_CROP));
  b = Math.min(1, Math.max(b, t + MIN_CROP));
  return [l, t, r, b];
}

/** World size of the whole (uncropped) image at the item's current scale. */
export function fullSize(it: Pick<ItemNode, "w" | "crop" | "base">) {
  const c = it.crop ?? FULL;
  const fw = it.w / (c[2] - c[0]);
  return { fw, fh: fw / it.base };
}

/** Turn a vector in the image's own (unflipped, unrotated) frame into the
 *  item's frame on the canvas. */
export function toCanvas(it: Pick<ItemNode, "rot" | "fx" | "fy">, du: number, dv: number) {
  const x = it.fx ? -du : du;
  const y = it.fy ? -dv : dv;
  const a = (it.rot * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}

/** The inverse of `toCanvas`. */
export function toImage(it: Pick<ItemNode, "rot" | "fx" | "fy">, dx: number, dy: number) {
  const a = (-it.rot * Math.PI) / 180;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return { du: it.fx ? -x : x, dv: it.fy ? -y : y };
}

/** Change an item's crop, keeping the picture itself still on the canvas:
 *  the frame grows or shrinks around it, as when cropping on paper. */
export function setCrop(it: ItemNode, next: Crop | null) {
  const c = it.crop ?? FULL;
  const n = next ? validCrop(clampCrop(next)) : null;
  const nc = n ?? FULL;
  const { fw, fh } = fullSize(it);
  const h = it.w / it.aspect;
  const cx = it.x + it.w / 2;
  const cy = it.y + h / 2;
  const d = toCanvas(it, ((nc[0] + nc[2]) / 2 - (c[0] + c[2]) / 2) * fw, ((nc[1] + nc[3]) / 2 - (c[1] + c[3]) / 2) * fh);
  it.crop = n;
  it.aspect = it.base * cropRatio(n);
  it.w = (nc[2] - nc[0]) * fw;
  it.x = cx + d.x - it.w / 2;
  it.y = cy + d.y - it.w / it.aspect / 2;
}
