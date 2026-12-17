import { describe, expect, it } from "vitest";
import { justify, shelf, skyline } from "../../src/lib/pack";
import { LABEL, buildBoard, freeze, groupRec, layoutBoard, itemRec, pinAll, tidy, type Board } from "../../src/lib/board";
import { descendants, isAncestor } from "../../src/lib/tree";
import type { GroupNode } from "../../src/lib/board";
import type { MergedLayout, ScanResult } from "../../src/types";

const inside = (c: GroupNode, p: GroupNode) => c.wx >= p.wx && c.wy >= p.wy && c.wx + c.w <= p.wx + p.w + 0.01 && c.wy + c.h <= p.wy + p.h + 0.01;

const emptyLayout: MergedLayout = { clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1 };

function scan(): ScanResult {
  const images = [] as ScanResult["images"];
  const add = (folder: string, n: number, w = 1600, h = 900) => {
    for (let i = 0; i < n; i += 1) {
      const name = `img ${i}.jpg`;
      images.push({ path: folder ? `${folder}/${name}` : name, folder, name, ext: "jpg", size: 1000 + i, mtime: 0, width: w, height: h, fileId: `${folder}-${i}`, onlineOnly: false });
    }
  };
  add("", 3);
  add("a", 20);
  add("a/b", 7, 900, 1600);
  add("c", 12);
  return {
    root: "/r",
    folders: [
      { path: "", name: "root", parent: null },
      { path: "a", name: "a", parent: "" },
      { path: "a/b", name: "b", parent: "a" },
      { path: "c", name: "c", parent: "" }
    ],
    images,
    elapsedMs: 0
  };
}

function overlaps(board: Board) {
  const gs = board.drawGroups;
  for (let i = 0; i < gs.length; i += 1) {
    for (let j = i + 1; j < gs.length; j += 1) {
      const a = gs[i], b = gs[j];
      if (isAncestor(a, b) || isAncestor(b, a)) continue;
      if (a.wx < b.wx + b.w && b.wx < a.wx + a.w && a.wy < b.wy + b.h && b.wy < a.wy + a.h) return true;
    }
  }
  return false;
}

describe("justify", () => {
  it("fills full rows exactly and keeps aspect ratios", () => {
    const r = justify([1.5, 1, 0.66, 2, 1.5, 1], 1000, 200, 10);
    const firstRow = r.boxes.filter((b) => b.y === 0);
    const right = Math.max(...firstRow.map((b) => b.x + b.w));
    expect(right).toBeCloseTo(1000, 3);
    r.boxes.forEach((b, i) => expect(b.w / b.h).toBeCloseTo([1.5, 1, 0.66, 2, 1.5, 1][i], 5));
  });
  it("handles no images", () => {
    expect(justify([], 500, 200, 10).height).toBe(0);
  });
});

describe("shelf", () => {
  it("wraps at the width without overlaps", () => {
    const r = shelf([{ w: 300, h: 100 }, { w: 300, h: 200 }, { w: 300, h: 50 }], 650, 10);
    expect(r.boxes[2]).toMatchObject({ x: 0, y: 210 });
    expect(r.height).toBe(260);
  });
});

describe("skyline", () => {
  it("fills the gap next to a tall box instead of starting a new row", () => {
    const r = skyline([{ w: 300, h: 400 }, { w: 300, h: 100 }, { w: 300, h: 100 }], 620, 10);
    expect(r.boxes[1]).toMatchObject({ x: 310, y: 0 });
    expect(r.boxes[2]).toMatchObject({ x: 310, y: 110 });
    expect(r.height).toBe(400);
  });
});

describe("board", () => {
  it("gives every folder with files its own group, nested as on disk, around its images", () => {
    const board = buildBoard(scan(), emptyLayout, null);
    expect(board.items.size).toBe(42);
    expect([...board.groups.keys()]).toEqual(["", "a", "a/b", "c"]);
    expect(board.groups.get("a/b")!.label).toBe("a  /  b");
    for (const it of board.items.values()) {
      const g = it.group;
      expect(it.wx).toBeGreaterThanOrEqual(g.wx - 0.01);
      expect(it.wy + it.wh).toBeLessThanOrEqual(g.wy + g.h + 0.01);
      expect(it.wx + it.ww).toBeLessThanOrEqual(g.wx + g.w + 0.01);
    }
    expect(overlaps(board)).toBe(false);
    // a/b sits inside a's frame, and the board folder's own files stay apart.
    expect(board.groups.get("a/b")!.parent).toBe(board.groups.get("a"));
    expect(inside(board.groups.get("a/b")!, board.groups.get("a")!)).toBe(true);
    expect(board.groups.get("a")!.parent).toBeNull();
    expect(board.groups.get("a")!.total).toBe(27);
  });

  it("moves a folder's subfolders with it and frames them inside it", () => {
    const board = buildBoard(scan(), emptyLayout, null);
    pinAll(board);
    const a = board.groups.get("a")!;
    const b = board.groups.get("a/b")!;
    const bx = b.wx;
    for (const n of [a, ...descendants(a)]) n.x += 500;
    layoutBoard(board);
    expect(b.wx).toBeCloseTo(bx + 500);
    b.x += 3000;
    layoutBoard(board);
    expect(inside(b, a)).toBe(true);
  });

  it("puts a new subfolder inside its placed parent", () => {
    const first = buildBoard(scan(), emptyLayout, null);
    pinAll(first);
    const groups = Object.fromEntries([...first.groups.values()].filter((g) => g.path !== "a/b").map((g) => [g.path, { ...groupRec(g), t: 1, by: "x" }]));
    const second = buildBoard(scan(), { ...emptyLayout, groups }, null);
    const a = second.groups.get("a")!;
    const b = second.groups.get("a/b")!;
    expect(inside(b, a)).toBe(true);
    expect(second.groups.get("c")!.wx).toBeCloseTo(first.groups.get("c")!.wx);
    expect(overlaps(second)).toBe(false);
  });

  it("frames folders that hold only folders", () => {
    const s = scan();
    s.folders.push({ path: "only/sub", name: "sub", parent: "only" }, { path: "only", name: "only", parent: "" });
    s.images.push({ path: "only/sub/x.jpg", folder: "only/sub", name: "x.jpg", ext: "jpg", size: 10, mtime: 0, width: 100, height: 100, fileId: null, onlineOnly: false });
    const board = buildBoard(s, emptyLayout, null);
    const only = board.groups.get("only")!;
    expect(only.items).toHaveLength(0);
    expect(inside(board.groups.get("only/sub")!, only)).toBe(true);
    expect(overlaps(board)).toBe(false);
  });

  it("skips folders with no files anywhere inside and shows other files as tiles", () => {
    const s = scan();
    s.folders.push({ path: "empty", name: "empty", parent: "" }, { path: "only/sub", name: "sub", parent: "only" }, { path: "only", name: "only", parent: "" });
    s.images.push({ path: "only/sub/notes.pdf", folder: "only/sub", name: "notes.pdf", ext: "pdf", size: 10, mtime: 0, width: 0, height: 0, fileId: null, onlineOnly: false, kind: "file" });
    const board = buildBoard(s, emptyLayout, null);
    expect(board.groups.has("empty")).toBe(false);
    expect(board.groups.has("only")).toBe(true);
    const tile = board.items.get("only/sub/notes.pdf")!;
    expect(tile.kind).toBe("file");
    expect(tile.ww / tile.wh).toBeCloseTo(0.8);
    // A folder made this session stays visible while empty, as a drop zone.
    expect(buildBoard(s, emptyLayout, null, undefined, new Set(["empty"])).groups.has("empty")).toBe(true);
  });

  it("lets images sit anywhere: the frame follows them", () => {
    const board = buildBoard(scan(), emptyLayout, null);
    const c = board.groups.get("c")!;
    freeze(c);
    const it = board.items.get("c/img 0.jpg")!;
    it.x = -2000;
    it.y = 3000;
    layoutBoard(board);
    expect(c.wx).toBeLessThan(it.wx);
    expect(c.wy + c.h).toBeGreaterThan(it.wy + it.wh);
  });

  it("keeps groups still once pinned, and puts new folders below", () => {
    const first = buildBoard(scan(), emptyLayout, null);
    pinAll(first);
    const groups = Object.fromEntries([...first.groups.values()].filter((g) => g.path !== "c").map((g) => [g.path, { ...groupRec(g), t: 1, by: "x" }]));
    const second = buildBoard(scan(), { ...emptyLayout, groups }, null);
    for (const g of second.groups.values()) {
      if (g.path === "c") continue;
      expect(second.groups.get(g.path)!.wx).toBeCloseTo(first.groups.get(g.path)!.wx);
    }
    const c = second.groups.get("c")!;
    const bottom = Math.max(...[...second.groups.values()].filter((g) => g !== c).map((g) => g.wy + g.h));
    expect(c.wy).toBeGreaterThan(bottom);
  });

  it("ignores box positions from the nested 0.1 layout but keeps their mode", () => {
    const board = buildBoard(scan(), { ...emptyLayout, groups: { c: { x: 5, y: 5, w: 100, h: 100, mode: "free", t: 1, by: "x" } } }, null);
    const c = board.groups.get("c")!;
    expect(c.mode).toBe("free");
    expect(c.hasRec).toBe(false);
    expect(overlaps(board)).toBe(false);
  });

  it("restores stored free placements and places newcomers below them", () => {
    const first = buildBoard(scan(), emptyLayout, null);
    const g = first.groups.get("c")!;
    freeze(g);
    const moved = first.items.get("c/img 0.jpg")!;
    moved.x = 900;
    moved.y = 40;
    moved.rot = 30;
    layoutBoard(first);
    const layout: MergedLayout = {
      ...emptyLayout,
      groups: { c: { ...groupRec(g), t: 1, by: "x" } },
      items: Object.fromEntries([...g.items].filter((it) => it.path !== "c/img 11.jpg").map((it) => [it.path, { ...itemRec(it), t: 1, by: "x" }]))
    };
    const second = buildBoard(scan(), layout, new Set(first.items.keys()));
    const again = second.items.get("c/img 0.jpg")!;
    expect(again.x).toBe(900);
    expect(again.rot).toBe(30);
    const newcomer = second.items.get("c/img 11.jpg")!;
    const maxBottom = Math.max(...[...second.groups.get("c")!.items].filter((i) => i !== newcomer).map((i) => i.y + i.w / i.aspect));
    expect(newcomer.y).toBeGreaterThan(maxBottom);
    expect(newcomer.autoPlaced).toBe(true);
  });

  it("marks files not seen before as new", () => {
    const seen = new Set(["a/img 0.jpg"]);
    const board = buildBoard(scan(), emptyLayout, seen);
    expect(board.items.get("a/img 0.jpg")!.isNew).toBe(false);
    expect(board.items.get("a/img 1.jpg")!.isNew).toBe(true);
  });
});

describe("rescans while images download", () => {
  it("keep learned shapes and box widths, so nothing jumps", () => {
    const s = scan();
    // Folder c is online-only: sizes unknown at scan time.
    for (const img of s.images) if (img.folder === "c") Object.assign(img, { width: 0, height: 0, onlineOnly: true });
    const first = buildBoard(s, emptyLayout, null);
    const c = first.items.get("c/img 0.jpg")!;
    expect(c.aspect).toBe(1);
    // A download teaches the board the real shape; groups keep their width.
    for (const it of first.groups.get("c")!.items) it.aspect = it.base = 16 / 9;
    for (const g of first.groups.values()) if (!g.hasRec) g.keepW = g.w;
    layoutBoard(first);
    const widths = new Map([...first.groups.values()].map((g) => [g.path, g.w]));
    const pos = { x: first.items.get("a/img 3.jpg")!.wx, y: first.items.get("a/img 3.jpg")!.wy };

    // The sync app touches files, a rescan runs, the files are still online-only.
    const again = buildBoard(scan_withCloud(), emptyLayout, null, first);
    expect(again.items.get("c/img 0.jpg")!.aspect).toBeCloseTo(16 / 9);
    for (const g of again.groups.values()) expect(g.w).toBeCloseTo(widths.get(g.path)!, 6);
    expect(again.items.get("a/img 3.jpg")!.wx).toBeCloseTo(pos.x, 6);
    expect(again.items.get("a/img 3.jpg")!.wy).toBeCloseTo(pos.y, 6);
  });
});

function scan_withCloud() {
  const s = scan();
  for (const img of s.images) if (img.folder === "c") Object.assign(img, { width: 0, height: 0, onlineOnly: true });
  return s;
}

describe("arrangeBoard", () => {
  it("keeps groups apart with the chosen spacing, in the chosen order, for every layout", async () => {
    const { arrangeBoard, DEFAULT_ARRANGE, LAYOUTS } = await import("../../src/lib/arrangeBoard");
    for (const layout of LAYOUTS) {
      const board = buildBoard(scan(), emptyLayout, null);
      arrangeBoard(board, { ...DEFAULT_ARRANGE, layout, sort: "count", spacing: 50, padding: 30, gap: 4 });
      expect(overlaps(board)).toBe(false);
      for (const g of board.drawGroups) {
        expect(g.pad).toBe(30);
        expect(g.gap).toBe(4);
        expect(g.hasRec).toBe(true);
        // Images sit `pad` inside the frame, below the name strip.
        const top = Math.min(...g.items.map((it) => it.minY));
        expect(top - (g.wy + LABEL)).toBeCloseTo(30, 5);
      }
    }
  });

  it("orders a one-column board by file count and keeps its top-left corner", async () => {
    const { arrangeBoard, DEFAULT_ARRANGE } = await import("../../src/lib/arrangeBoard");
    const board = buildBoard(scan(), emptyLayout, null);
    const x0 = Math.min(...board.drawGroups.map((g) => g.wx));
    const y0 = Math.min(...board.drawGroups.map((g) => g.wy));
    arrangeBoard(board, { ...DEFAULT_ARRANGE, layout: "column", sort: "count", spacing: 20 });
    // The outermost folders, by how many files they hold (a counts a/b's).
    const byTop = board.drawGroups.filter((g) => !g.parent).sort((a, b) => a.wy - b.wy);
    expect(byTop.map((g) => g.path)).toEqual(["a", "c", ""]);
    expect(byTop[0].wx).toBeCloseTo(x0, 5);
    expect(byTop[0].wy).toBeCloseTo(y0, 5);
    expect(byTop[1].wy - (byTop[0].wy + byTop[0].h)).toBeCloseTo(20, 5);
  });

  it("orders images in tidy rows and stores non-default padding, gap and order", () => {
    const board = buildBoard(scan(), emptyLayout, null);
    const g = board.groups.get("a")!;
    g.sort = "size";
    g.pad = 40;
    layoutBoard(board);
    expect(g.items[0].img.size).toBeGreaterThan(g.items[1].img.size);
    const rec = groupRec(g);
    expect(rec.sort).toBe("size");
    expect(rec.pad).toBe(40);
    expect(rec.gap).toBeUndefined();
    // And they come back from the record.
    const again = buildBoard(scan(), { ...emptyLayout, groups: { a: { ...rec, t: 1, by: "x" } } }, null);
    expect(again.groups.get("a")!.pad).toBe(40);
    expect(again.groups.get("a")!.sort).toBe("size");
  });

  it("tidy keeps the sizes people gave images; Tidy and reset sizes brings back the default", () => {
    const board = buildBoard(scan(), emptyLayout, null);
    const g = board.groups.get("c")!;
    const base = g.items[0].w;
    freeze(g);
    g.items[0].w = base * 2.5;
    g.items[1].rot = 30;
    layoutBoard(board);
    tidy(g);
    layoutBoard(board);
    expect(g.mode).toBe("free");
    expect(g.items[0].w).toBeCloseTo(base * 2.5, 5);
    expect(g.items[1].rot).toBe(0);
    // Rows: nothing overlaps.
    const boxes = g.items.map((it) => ({ x0: it.wx, y0: it.wy, x1: it.wx + it.ww, y1: it.wy + it.wh }));
    for (let i = 0; i < boxes.length; i += 1)
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i], b = boxes[j];
        expect(a.x1 <= b.x0 + 0.01 || b.x1 <= a.x0 + 0.01 || a.y1 <= b.y0 + 0.01 || b.y1 <= a.y0 + 0.01).toBe(true);
      }
    tidy(g, true);
    layoutBoard(board);
    expect(g.mode).toBe("auto");
    expect(g.items[0].w).toBeCloseTo(g.items[1].w * (g.items[0].aspect / g.items[1].aspect), 3);
  });
});
