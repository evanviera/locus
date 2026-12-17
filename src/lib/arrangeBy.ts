import { type ItemNode, GAP } from "./board.js";
import { median, shift } from "./arrange.js";
import { skyline } from "./pack.js";

// Arrange, as in PureRef: lay the chosen images out side by side, without
// changing their sizes, in a block shaped like the window.
//   optimal   packs them as tightly as it can (order doesn't matter)
//   name      by file name
//   path      by path (folder, then name)
//   order     by stacking order (back to front)
//   addition  by when the file was added (its date on disk)
//   random    shuffled
// Running the same arrange again on the same images reverses the order.

export const ARRANGE_MODES = ["optimal", "name", "path", "order", "addition", "random"] as const;
export type ArrangeMode = (typeof ARRANGE_MODES)[number];

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sortFor(mode: ArrangeMode): ((a: ItemNode, b: ItemNode) => number) | null {
  switch (mode) {
    case "name": return (a, b) => natural.compare(a.img.name, b.img.name) || natural.compare(a.path, b.path);
    case "path": return (a, b) => natural.compare(a.path, b.path);
    case "order": return (a, b) => a.z - b.z || a.order - b.order;
    case "addition": return (a, b) => a.img.mtime - b.img.mtime || natural.compare(a.path, b.path);
    default: return null;
  }
}

function shuffle<T>(xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}

/** Same command on the same images again: reverse. */
let last: { mode: ArrangeMode; sig: string; reversed: boolean } | null = null;

type Size = { w: number; h: number };

/** Rows left to right in order, wrapping at `width`. */
function rows(sizes: Size[], width: number, gap: number) {
  const boxes: { x: number; y: number }[] = [];
  let x = 0, y = 0, rowH = 0, w = 0;
  for (const s of sizes) {
    if (x > 0 && x + s.w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    boxes.push({ x, y });
    x += s.w + gap;
    w = Math.max(w, x - gap);
    rowH = Math.max(rowH, s.h);
  }
  return { boxes, w, h: y + rowH };
}

function packed(sizes: Size[], width: number, gap: number) {
  const { boxes } = skyline(sizes, width, gap);
  let w = 0, h = 0;
  boxes.forEach((b, i) => {
    w = Math.max(w, b.x + sizes[i].w);
    h = Math.max(h, b.y + sizes[i].h);
  });
  return { boxes, w, h };
}

/** Try a range of widths; keep the layout whose shape is closest to `aspect`,
 *  preferring less empty space. */
function bestLayout(sizes: Size[], aspect: number, gap: number, pack: typeof rows) {
  let widest = 0, total = 0, area = 0;
  for (const s of sizes) {
    widest = Math.max(widest, s.w);
    total += s.w + gap;
    area += (s.w + gap) * (s.h + gap);
  }
  const ideal = Math.sqrt(area * aspect);
  const lo = Math.max(widest, ideal * 0.55);
  const hi = Math.max(lo, Math.min(total, ideal * 1.8));
  const tries = sizes.length > 1500 ? 8 : 20;
  let best: ReturnType<typeof rows> | null = null;
  let bestScore = Infinity;
  for (let i = 0; i <= tries; i += 1) {
    const width = lo + ((hi - lo) * i) / tries;
    const r = pack(sizes, width, gap);
    if (!r.w || !r.h) continue;
    const shape = Math.abs(Math.log(r.w / r.h / aspect));
    const waste = (r.w * r.h) / area;
    const score = shape * 2 + waste;
    if (score < bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best ?? pack(sizes, widest, gap);
}

/** Whether this arrange should run reversed: the same command on the same
 *  images as last time flips the order (and flips it back the time after). */
export function nextReversed(items: ItemNode[], mode: ArrangeMode): boolean {
  const sig = items.map((it) => it.key).sort().join("\n");
  const again = !!last && last.mode === mode && last.sig === sig;
  const reversed = mode !== "random" && mode !== "optimal" && again && !last!.reversed;
  last = { mode, sig, reversed };
  return reversed;
}

/**
 * Arrange `items` in place, starting at their top-left corner. `aspect` is the
 * window's width / height. Rotated images take the room of their bounds.
 */
export function arrangeBy(items: ItemNode[], mode: ArrangeMode, aspect: number, reversed = false) {
  if (items.length < 2) return;

  const x0 = Math.min(...items.map((it) => it.minX));
  const y0 = Math.min(...items.map((it) => it.minY));
  const gap = Math.max(2, (median(items.map((it) => it.maxY - it.minY)) / 220) * GAP);
  let ordered: ItemNode[];
  if (mode === "random") ordered = shuffle([...items]);
  else if (mode === "optimal") {
    // Tallest first packs tightest; ties keep reading order.
    ordered = [...items].sort((a, b) => b.maxY - b.minY - (a.maxY - a.minY) || a.minY - b.minY || a.minX - b.minX);
  } else {
    ordered = [...items].sort(sortFor(mode)!);
    if (reversed) ordered.reverse();
  }
  const sizes = ordered.map((it) => ({ w: it.maxX - it.minX, h: it.maxY - it.minY }));
  const layout = bestLayout(sizes, aspect > 0 ? aspect : 1.6, gap, mode === "optimal" ? packed : rows);
  ordered.forEach((it, i) => {
    const b = layout.boxes[i];
    shift(it, x0 + b.x - it.minX, y0 + b.y - it.minY);
  });
}

/** For tests: forget the last arrange (so a repeat doesn't reverse). */
export function forgetLastArrange() {
  last = null;
}
