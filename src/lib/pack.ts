// Packing helpers for Auto boxes. Pure functions, unit-tested in tests/pack.test.ts.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Justified rows: images keep their aspect ratio, each full row is scaled to
 *  fill `width` exactly, and the last row keeps the target height (unless
 *  `stretchLast`). Rows never get taller than 1.6x the target, so a single
 *  very wide image doesn't become huge. */
export function justify(aspects: number[], width: number, rowH: number, gap: number, stretchLast = false) {
  const boxes: Box[] = new Array(aspects.length);
  let y = 0;
  let start = 0;
  let sum = 0;
  const flush = (end: number, last: boolean) => {
    const count = end - start;
    if (count === 0) return;
    const avail = width - gap * (count - 1);
    let h = avail / sum;
    if (last && !stretchLast) h = Math.min(h, rowH);
    h = Math.min(h, rowH * 1.6);
    let x = 0;
    for (let i = start; i < end; i += 1) {
      const w = aspects[i] * h;
      boxes[i] = { x, y, w, h };
      x += w + gap;
    }
    y += h + gap;
    start = end;
    sum = 0;
  };
  for (let i = 0; i < aspects.length; i += 1) {
    sum += aspects[i];
    const count = i - start + 1;
    if (sum * rowH + gap * (count - 1) >= width) flush(i + 1, false);
  }
  flush(aspects.length, true);
  return { boxes, height: aspects.length ? y - gap : 0 };
}

/** Shelf packing for sub-folder boxes: left to right in order, wrapping at `width`. */
export function shelf(sizes: { w: number; h: number }[], width: number, gap: number) {
  const boxes: Box[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const s of sizes) {
    if (x > 0 && x + s.w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    boxes.push({ x, y, w: s.w, h: s.h });
    x += s.w + gap;
    rowH = Math.max(rowH, s.h);
  }
  return { boxes, height: sizes.length ? y + rowH : 0 };
}

/** Skyline packing: each box goes where its top ends up highest (then
 *  leftmost), so folder groups of very different heights fill the gaps a
 *  plain shelf would leave. Order is kept as the tie-breaker. */
export function skyline(sizes: { w: number; h: number }[], width: number, gap: number) {
  // The skyline as segments [x0, x1) at height y, covering [0, ∞).
  let segs: { x0: number; x1: number; y: number }[] = [{ x0: 0, x1: Infinity, y: 0 }];
  const boxes: Box[] = [];
  let height = 0;
  for (const s of sizes) {
    let best = { x: 0, y: Infinity };
    for (const seg of segs) {
      const x = seg.x0;
      if (x > 0 && x + s.w > width) break;
      let y = 0;
      for (const o of segs) if (o.x1 > x && o.x0 < x + s.w) y = Math.max(y, o.y);
      if (y < best.y) best = { x, y };
    }
    const box = { x: best.x, y: best.y, w: s.w, h: s.h };
    boxes.push(box);
    height = Math.max(height, box.y + box.h);
    const top = box.y + box.h + gap;
    const x0 = box.x;
    const x1 = box.x + box.w + gap;
    const next: typeof segs = [];
    for (const o of segs) {
      if (o.x1 <= x0 || o.x0 >= x1) next.push(o);
      else {
        if (o.x0 < x0) next.push({ x0: o.x0, x1: x0, y: o.y });
        if (o.x1 > x1) next.push({ x0: x1, x1: o.x1, y: o.y });
      }
    }
    next.push({ x0, x1, y: top });
    next.sort((a, b) => a.x0 - b.x0);
    segs = next;
  }
  return { boxes, height };
}
