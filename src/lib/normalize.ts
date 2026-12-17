import type { ItemNode } from "./board";

// Normalize, as in PureRef: give the chosen images the same height, width,
// size, area or scale. The reference is either the first image selected
// ("From first") or the average of them all ("Average"). Each image keeps its
// center and its shape. The scene wraps this in one undoable edit.

export const NORMALIZE_BYS = ["height", "width", "size", "area", "scale"] as const;
export type NormalizeBy = (typeof NORMALIZE_BYS)[number];
export type NormalizeFrom = "first" | "average";

/** Pixel width of what is shown (the crop, if any); 0 when unknown. */
function pixelWidth(it: ItemNode): number {
  if (it.kind === "file" || !it.img.width) return 0;
  const c = it.crop;
  return it.img.width * (c ? c[2] - c[0] : 1);
}

/** The measure being made equal, for one image. */
function measure(it: ItemNode, by: NormalizeBy): number {
  const w = it.w;
  const h = it.w / it.aspect;
  switch (by) {
    case "height": return h;
    case "width": return w;
    // The longer side: landscape and portrait images fit the same square.
    case "size": return Math.max(w, h);
    case "area": return w * h;
    case "scale": {
      const px = pixelWidth(it);
      return px ? w / px : 0;
    }
  }
}

/** The width that gives this image the target measure. */
function widthFor(it: ItemNode, by: NormalizeBy, target: number): number {
  switch (by) {
    case "height": return target * it.aspect;
    case "width": return target;
    case "size": return it.aspect >= 1 ? target : target * it.aspect;
    case "area": return Math.sqrt(target * it.aspect);
    case "scale": return target * pixelWidth(it);
  }
}

/**
 * Make `items` the same by `by`. `items` is in selection order, so with
 * "first" the first one sets the size and stays as it is. Images without a
 * known pixel size (and file tiles) are left out of "scale".
 */
export function normalize(items: ItemNode[], by: NormalizeBy, from: NormalizeFrom) {
  const use = items.filter((it) => measure(it, by) > 0);
  if (use.length < 2) return;
  const target = from === "first" ? measure(use[0], by) : use.reduce((a, it) => a + measure(it, by), 0) / use.length;
  if (!(target > 0)) return;
  for (const it of use) {
    const w = widthFor(it, by, target);
    if (!(w > 0) || Math.abs(w - it.w) < 1e-6) continue;
    // Keep the center: x/y are the top-left in the group's space.
    const cx = it.x + it.w / 2;
    const cy = it.y + it.w / it.aspect / 2;
    it.w = w;
    it.x = cx - w / 2;
    it.y = cy - w / it.aspect / 2;
  }
}
