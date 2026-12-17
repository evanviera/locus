import { describe, expect, it } from "vitest";
import { buildBoard, freeze, layoutBoard, type ItemNode } from "../../src/lib/board";
import { normalize } from "../../src/lib/normalize";
import { arrangeBy, forgetLastArrange, nextReversed } from "../../src/lib/arrangeBy";
import type { MergedLayout, ScanResult } from "../../src/types";

const emptyLayout: MergedLayout = { clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1 };

function board(sizes: [number, number][]) {
  const images = sizes.map(([w, h], i) => ({
    path: `f/img ${String(i).padStart(2, "0")}.jpg`, folder: "f", name: `img ${String(i).padStart(2, "0")}.jpg`, ext: "jpg",
    size: 1, mtime: 1000 - i, width: w, height: h, fileId: `${i}`, onlineOnly: false
  }));
  const scan: ScanResult = { root: "/r", folders: [{ path: "", name: "r", parent: null }, { path: "f", name: "f", parent: "" }], images, elapsedMs: 0 };
  const b = buildBoard(scan, emptyLayout, null);
  layoutBoard(b);
  for (const g of b.drawGroups) freeze(g);
  layoutBoard(b);
  return b;
}

const h = (it: ItemNode) => it.w / it.aspect;
const center = (it: ItemNode) => [it.x + it.w / 2, it.y + h(it) / 2];
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe("normalize", () => {
  const sizes: [number, number][] = [[1600, 900], [900, 1600], [1000, 1000], [3000, 1000]];
  const setup = () => {
    const b = board(sizes);
    const items = [...b.items.values()];
    items.forEach((it, i) => (it.w = 100 + i * 70));
    return items;
  };

  it("height from first: everyone takes the first image's height and keeps their center", () => {
    const items = setup();
    const c = items.map(center);
    const want = h(items[0]);
    normalize(items, "height", "first");
    for (const it of items) close(h(it), want);
    items.forEach((it, i) => { close(center(it)[0], c[i][0]); close(center(it)[1], c[i][1]); });
  });

  it("width / size / area from average", () => {
    let items = setup();
    const avgW = items.reduce((a, it) => a + it.w, 0) / items.length;
    normalize(items, "width", "average");
    for (const it of items) close(it.w, avgW);

    items = setup();
    const longest = (it: ItemNode) => Math.max(it.w, h(it));
    const avgL = items.reduce((a, it) => a + longest(it), 0) / items.length;
    normalize(items, "size", "average");
    for (const it of items) close(longest(it), avgL);

    items = setup();
    const area = (it: ItemNode) => it.w * h(it);
    const avgA = items.reduce((a, it) => a + area(it), 0) / items.length;
    normalize(items, "area", "average");
    for (const it of items) expect(Math.abs(area(it) - avgA) / avgA).toBeLessThan(1e-9);
  });

  it("scale: same size relative to each image's pixels", () => {
    const items = setup();
    normalize(items, "scale", "first");
    const s = items[0].w / items[0].img.width;
    for (const it of items) close(it.w / it.img.width, s);
  });
});

describe("arrange", () => {
  const overlaps = (xs: ItemNode[]) => {
    for (let i = 0; i < xs.length; i += 1)
      for (let j = i + 1; j < xs.length; j += 1) {
        const a = xs[i], b = xs[j];
        if (a.minX < b.maxX - 0.01 && b.minX < a.maxX - 0.01 && a.minY < b.maxY - 0.01 && b.minY < a.maxY - 0.01) return true;
      }
    return false;
  };
  const sizes: [number, number][] = Array.from({ length: 24 }, (_, i) => [800 + ((i * 37) % 9) * 200, 600 + ((i * 53) % 7) * 150]);

  for (const mode of ["optimal", "name", "path", "order", "addition", "random"] as const) {
    it(`${mode}: no overlaps, sizes unchanged, block shaped like the window`, () => {
      forgetLastArrange();
      const b = board(sizes);
      const items = [...b.items.values()];
      // Scatter them first.
      items.forEach((it, i) => { it.x = (i * 7919) % 5000; it.y = (i * 104729) % 4000; });
      layoutBoard(b);
      const widths = items.map((it) => it.w);
      arrangeBy(items, mode, 16 / 9, nextReversed(items, mode));
      layoutBoard(b);
      expect(overlaps(items)).toBe(false);
      expect(items.map((it) => it.w)).toEqual(widths);
      const x0 = Math.min(...items.map((it) => it.minX)), x1 = Math.max(...items.map((it) => it.maxX));
      const y0 = Math.min(...items.map((it) => it.minY)), y1 = Math.max(...items.map((it) => it.maxY));
      const ratio = (x1 - x0) / (y1 - y0);
      expect(ratio).toBeGreaterThan(16 / 9 / 1.8);
      expect(ratio).toBeLessThan((16 / 9) * 1.8);
    });
  }

  const readOrder = (items: ItemNode[]) =>
    [...items].sort((a, b) => Math.round(a.minY) - Math.round(b.minY) || a.minX - b.minX).map((it) => it.img.name);

  it("by name reads in name order, and running it again reverses", () => {
    forgetLastArrange();
    const b = board(sizes.map(() => [1000, 800]));
    const items = [...b.items.values()].reverse();
    arrangeBy(items, "name", 16 / 9, nextReversed(items, "name"));
    layoutBoard(b);
    const names = items.map((it) => it.img.name).sort();
    expect(readOrder(items)).toEqual(names);
    arrangeBy(items, "name", 16 / 9, nextReversed(items, "name"));
    layoutBoard(b);
    expect(readOrder(items)).toEqual([...names].reverse());
    arrangeBy(items, "name", 16 / 9, nextReversed(items, "name"));
    layoutBoard(b);
    expect(readOrder(items)).toEqual(names);
  });

  it("by addition is oldest first", () => {
    forgetLastArrange();
    const b = board(sizes.map(() => [1000, 800]));
    const items = [...b.items.values()];
    arrangeBy(items, "addition", 16 / 9, nextReversed(items, "addition"));
    layoutBoard(b);
    const want = [...items].sort((a, c) => a.img.mtime - c.img.mtime).map((it) => it.img.name);
    expect(readOrder(items)).toEqual(want);
  });
});
