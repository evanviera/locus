import type { Camera } from "./renderer";

// Camera helpers: framing a rectangle, and the glide between two views.

type View = { w: number; h: number };

export const ease = (t: number) => 1 - (1 - t) ** 3;

/** The view that shows a world rectangle with a margin around it. */
export function cameraFor(view: View, x: number, y: number, w: number, h: number, margin: number): Camera {
  const zoom = Math.min(8, Math.max(0.005, Math.min(view.w / (w * (1 + margin * 2)), view.h / (h * (1 + margin * 2)))));
  return { zoom, x: x + w / 2 - view.w / 2 / zoom, y: y + h / 2 - view.h / 2 / zoom };
}

/** A view part way (k from 0 to 1) between two. Zoom moves in log space and
 *  the view's center moves straight, so the glide reads as one motion. */
export function glide(from: Camera, to: Camera, k: number, view: View): Camera {
  const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * k);
  const c0 = { x: from.x + view.w / 2 / from.zoom, y: from.y + view.h / 2 / from.zoom };
  const c1 = { x: to.x + view.w / 2 / to.zoom, y: to.y + view.h / 2 / to.zoom };
  const cx = c0.x + (c1.x - c0.x) * k;
  const cy = c0.y + (c1.y - c0.y) * k;
  return { zoom, x: cx - view.w / 2 / zoom, y: cy - view.h / 2 / zoom };
}
