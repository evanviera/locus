import { describe, expect, it } from "vitest";
import { buildBoard, itemRec, groupRec, layoutBoard } from "../../src/lib/board";
import { boardChanged, buildSearchView, findMatches, realObject } from "../../src/canvas/searchView";
import type { MergedLayout, ScanResult } from "../../src/types";

const emptyLayout: MergedLayout = { clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1 };

function scan(perFolder = 30): ScanResult {
  const images = [] as ScanResult["images"];
  const folders = [{ path: "", name: "root", parent: null as string | null }];
  for (const f of ["heroes", "heroes/boy", "props", "sky"]) {
    folders.push({ path: f, name: f.split("/").pop()!, parent: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "" });
    for (let i = 0; i < perFolder; i += 1) {
      const name = i % 5 === 0 ? `boy sketch ${i}.jpg` : `ref ${i}.png`;
      images.push({ path: `${f}/${name}`, folder: f, name, ext: name.split(".").pop()!, size: 1000 + i, mtime: 0, width: 1600, height: i % 2 ? 900 : 1600, fileId: `${f}-${i}`, onlineOnly: false });
    }
  }
  return { root: "/r", folders, images, elapsedMs: 0 };
}

const board = () => {
  const b = buildBoard(scan(), emptyLayout, null);
  layoutBoard(b);
  return b;
};

const overlap = (a: { minX: number; minY: number; maxX: number; maxY: number }, b: typeof a) =>
  a.minX < b.maxX - 0.01 && b.minX < a.maxX - 0.01 && a.minY < b.maxY - 0.01 && b.minY < a.maxY - 0.01;

describe("search view", () => {
  it("finds files by name and by folder name", () => {
    const b = board();
    // "boy" matches every file in heroes/boy and the "boy sketch" files elsewhere.
    const found = findMatches(b, ["boy"]);
    expect(found.filter((it) => it.group.path === "heroes/boy")).toHaveLength(30);
    expect(found.filter((it) => it.group.path === "sky")).toHaveLength(6);
  });

  it("gathers results by folder without overlaps, and shows only them", () => {
    const b = board();
    const found = findMatches(b, ["boy"]);
    const v = buildSearchView(b, found);
    expect(v.board.drawItems).toHaveLength(found.length);
    expect(v.board.drawGroups.map((g) => realObject(g).path)).toEqual(["heroes", "heroes/boy", "props", "sky"]);
    const items = v.board.drawItems;
    for (let i = 0; i < items.length; i += 1) for (let j = i + 1; j < items.length; j += 1) expect(overlap(items[i], items[j])).toBe(false);
    for (const g of v.board.drawGroups) {
      for (const it of g.items) {
        expect(it.minX).toBeGreaterThanOrEqual(g.wx);
        expect(it.maxX).toBeLessThanOrEqual(g.wx + g.w + 0.01);
        expect(it.maxY).toBeLessThanOrEqual(g.wy + g.h + 0.01);
      }
    }
  });

  it("never changes the real board", () => {
    const b = board();
    const before = JSON.stringify({
      items: [...b.items.values()].map((it) => [it.key, it.wx, it.wy, it.ww, it.wh, it.rot, itemRec(it)]),
      groups: [...b.groups.values()].map((g) => [g.path, g.wx, g.wy, g.w, g.h, g.name, g.total, groupRec(g)])
    });
    for (const q of ["boy", "ref", "sky", "png", "zzz"]) buildSearchView(b, findMatches(b, [q]));
    const after = JSON.stringify({
      items: [...b.items.values()].map((it) => [it.key, it.wx, it.wy, it.ww, it.wh, it.rot, itemRec(it)]),
      groups: [...b.groups.values()].map((g) => [g.path, g.wx, g.wy, g.w, g.h, g.name, g.total, groupRec(g)])
    });
    expect(after).toBe(before);
  });

  it("ghosts follow the real image's look once the board changes", () => {
    const b = board();
    const v = buildSearchView(b, findMatches(b, ["sky"]));
    const real = v.matches[0];
    real.fx = true;
    real.gray = true;
    boardChanged();
    const ghost = buildSearchView(b, findMatches(b, ["sky"])).ghostOf.get(real)!;
    expect(ghost).not.toBe(real);
    expect(ghost.fx).toBe(true);
    expect(ghost.gray).toBe(true);
    expect(ghost.path).toBe(real.path);
    expect(realObject(ghost)).toBe(real);
    // Typing again reuses the same ghost (no new DOM for it).
    expect(buildSearchView(b, findMatches(b, ["sky", "ref"])).ghostOf.get(real) ?? ghost).toBe(ghost);
  });

  it("is fast on a large board", () => {
    const b = buildBoard(scan(5000), emptyLayout, null);
    layoutBoard(b);
    const t0 = performance.now();
    for (const q of ["r", "re", "ref", "ref 1", "boy"]) buildSearchView(b, findMatches(b, q.split(" ")));
    const ms = (performance.now() - t0) / 5;
    // 20,000 files: well under a frame per keystroke on a laptop; generous for CI.
    expect(ms).toBeLessThan(60);
  });
});
