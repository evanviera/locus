import { describe, expect, it } from "vitest";
import { buildBoard, freeze, layoutBoard } from "../../src/lib/board";
import { arrangeBy } from "../../src/lib/arrangeBy";
import { pushItems } from "../../src/lib/arrange";
import { eachFolder, splitByFolder } from "../../src/lib/byFolder";
import type { MergedLayout, ScanResult } from "../../src/types";

const emptyLayout: MergedLayout = { clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1 };

function board() {
  const images = ["a", "b"].flatMap((f) =>
    Array.from({ length: 8 }, (_, i) => ({
      path: `${f}/img ${i}.jpg`, folder: f, name: `img ${i}.jpg`, ext: "jpg",
      size: 1, mtime: 1000 - i, width: 800 + i * 150, height: 900, fileId: `${f}${i}`, onlineOnly: false
    }))
  );
  const scan: ScanResult = {
    root: "/r",
    folders: [{ path: "", name: "r", parent: null }, { path: "a", name: "a", parent: "" }, { path: "b", name: "b", parent: "" }],
    images, elapsedMs: 0
  };
  const b = buildBoard(scan, emptyLayout, null);
  layoutBoard(b);
  for (const g of b.drawGroups) freeze(g);
  layoutBoard(b);
  return b;
}

const inside = (it: { minX: number; maxX: number; minY: number; maxY: number }, g: { wx: number; wy: number; w: number; h: number }) =>
  it.minX >= g.wx - 1e-6 && it.maxX <= g.wx + g.w + 1e-6 && it.minY >= g.wy - 1e-6 && it.maxY <= g.wy + g.h + 1e-6;

describe("arranging a selection across folders", () => {
  it("arranges each folder's images among themselves and keeps them in their frame", () => {
    const b = board();
    const items = [...b.items.values()];
    expect(splitByFolder(items)).toHaveLength(2);
    eachFolder(b, items, (xs) => arrangeBy(xs, "optimal", 1.6));
    layoutBoard(b);
    const ga = b.groups.get("a")!;
    const gb = b.groups.get("b")!;
    for (const it of items) expect(inside(it, it.group)).toBe(true);
    // The two frames don't run into each other.
    const hit = ga.wx < gb.wx + gb.w && gb.wx < ga.wx + ga.w && ga.wy < gb.wy + gb.h && gb.wy < ga.wy + ga.h;
    expect(hit).toBe(false);
  });

  it("push left packs each folder against its own left edge", () => {
    const b = board();
    const items = [...b.items.values()];
    const left = new Map(splitByFolder(items).map((p) => [p[0].group, Math.min(...p.map((it) => it.minX))]));
    eachFolder(b, items, (xs) => pushItems(xs, "left"));
    layoutBoard(b);
    for (const p of splitByFolder(items)) expect(Math.min(...p.map((it) => it.minX))).toBeCloseTo(left.get(p[0].group)!, 6);
    for (const it of items) expect(inside(it, it.group)).toBe(true);
  });
});
