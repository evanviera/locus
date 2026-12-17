import { describe, expect, it } from "vitest";
import { COLLAPSED_H, buildBoard, freeze, itemRec, layoutBoard } from "../../src/lib/board";
import { alignItems, distribute, pushItems, pushKey } from "../../src/lib/arrange";
import { normalize } from "../../src/lib/normalize";
import { notePlace, renderNote } from "../../src/lib/notes";
import { snapBox } from "../../src/canvas/snap";
import { BoardObjects } from "../../src/lib/objects";
import type { LayoutDoc, MergedLayout, ScanResult, Stamped } from "../../src/types";

const layout = (extra: Partial<MergedLayout> = {}): MergedLayout => ({ clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1, ...extra });

function scan(): ScanResult {
  const img = (folder: string, name: string, w = 1600, h = 800) => ({
    path: `${folder}/${name}`, folder, name, ext: "jpg", size: 100, mtime: 0, width: w, height: h, fileId: name, onlineOnly: false
  });
  return {
    root: "/r",
    folders: [{ path: "", name: "r", parent: null }, { path: "a", name: "a", parent: "" }, { path: "b", name: "b", parent: "" }],
    images: [img("a", "one.jpg"), img("a", "two.jpg", 800, 800), img("a", "three.jpg", 600, 1200), img("b", "four.jpg")],
    elapsedMs: 0
  };
}

/** A board whose folder "a" is free, with its three images scattered. */
function scattered() {
  const board = buildBoard(scan(), layout(), null);
  const a = board.groups.get("a")!;
  freeze(a);
  const [one, two, three] = ["a/one.jpg", "a/two.jpg", "a/three.jpg"].map((p) => board.items.get(p)!);
  Object.assign(one, { x: 0, y: 0, w: 200 });
  Object.assign(two, { x: 500, y: 300, w: 100 });
  Object.assign(three, { x: 260, y: 40, w: 120 });
  layoutBoard(board);
  return { board, items: [one, two, three] };
}

describe("align, distribute, normalize", () => {
  it("lines up left edges, centers and bottoms", () => {
    const { board, items } = scattered();
    alignItems(items, "left");
    layoutBoard(board);
    const left = items[0].minX;
    items.forEach((it) => expect(it.minX).toBeCloseTo(left, 6));
    alignItems(items, "bottom");
    layoutBoard(board);
    const bottom = Math.max(...items.map((it) => it.maxY));
    items.forEach((it) => expect(it.maxY).toBeCloseTo(bottom, 6));
    alignItems(items, "vcenter");
    layoutBoard(board);
    const mid = (items[0].minY + items[0].maxY) / 2;
    items.forEach((it) => expect((it.minY + it.maxY) / 2).toBeCloseTo(mid, 6));
  });

  it("pushes the selection to one side, packing images in each other's path (⌘ + arrows)", () => {
    const { board, items } = scattered();
    const [one, two, three] = items;
    const x0 = one.minX;
    const ys = items.map((it) => it.minY);
    pushItems(items, "left");
    layoutBoard(board);
    // one is already at the left edge; three sits beside it (same rows); two has a clear path.
    expect(one.minX).toBeCloseTo(x0, 6);
    expect(two.minX).toBeCloseTo(x0, 6);
    expect(three.minX).toBeGreaterThan(one.maxX);
    expect(three.minX - one.maxX).toBeLessThan(20);
    items.forEach((it, i) => expect(it.minY).toBeCloseTo(ys[i], 6));

    for (const dir of ["left", "right", "up", "down"] as const) {
      const { board, items } = scattered();
      const edge = (it: (typeof items)[0]) => (dir === "left" ? it.minX : dir === "right" ? it.maxX : dir === "up" ? it.minY : it.maxY);
      const want = dir === "left" || dir === "up" ? Math.min(...items.map(edge)) : Math.max(...items.map(edge));
      pushItems(items, dir);
      layoutBoard(board);
      expect(items.some((it) => Math.abs(edge(it) - want) < 1e-6)).toBe(true);
      for (const a of items) for (const b of items) {
        if (a === b) continue;
        const overlap = a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
        expect(overlap).toBe(false);
      }
    }
    expect(pushKey("ArrowDown")).toBe("down");
    expect(pushKey("a")).toBeNull();
  });

  it("spaces images evenly, keeping the outer two in place", () => {
    const { board, items } = scattered();
    const sorted = [...items].sort((a, b) => a.minX - b.minX);
    const first = sorted[0].minX;
    const last = sorted[2].maxX;
    distribute(items, "x");
    layoutBoard(board);
    const s = [...items].sort((a, b) => a.minX - b.minX);
    expect(s[0].minX).toBeCloseTo(first, 6);
    expect(s[2].maxX).toBeCloseTo(last, 6);
    expect(s[1].minX - s[0].maxX).toBeCloseTo(s[2].minX - s[1].maxX, 6);
  });

  it("gives every image the same height, width or area, each keeping its center", () => {
    for (const by of ["height", "width", "area", "size"] as const) {
      const { board, items } = scattered();
      const centers = items.map((it) => ({ x: it.wx + it.ww / 2, y: it.wy + it.wh / 2 }));
      normalize(items, by, "average");
      layoutBoard(board);
      const m = items.map((it) => (by === "height" ? it.wh : by === "width" ? it.ww : by === "area" ? it.ww * it.wh : Math.max(it.ww, it.wh)));
      m.forEach((v) => expect(v).toBeCloseTo(m[0], 4));
      items.forEach((it, i) => {
        expect(it.wx + it.ww / 2).toBeCloseTo(centers[i].x, 4);
        expect(it.wy + it.wh / 2).toBeCloseTo(centers[i].y, 4);
      });
    }
  });
});

describe("snapping", () => {
  it("nudges a box onto the nearest edge or center within reach", () => {
    const targets = { xs: [0, 50, 100], ys: [0, 100, 200] };
    const hit = snapBox(targets, { x0: 103, y0: 196, x1: 153, y1: 246 }, 6);
    expect(hit.dx).toBeCloseTo(-3);
    expect(hit.dy).toBeCloseTo(4);
    expect(hit.gx).toContain(100);
    expect(hit.gy).toContain(200);
    const miss = snapBox(targets, { x0: 120, y0: 120, x1: 140, y1: 140 }, 6);
    expect(miss).toEqual({ dx: 0, dy: 0, gx: [], gy: [] });
  });
});

describe("opacity and lock", () => {
  it("are stored on the image's record (and read back, clamped)", () => {
    const board = buildBoard(scan(), layout(), null);
    const it = board.items.get("a/one.jpg")!;
    it.opacity = 0.5;
    it.locked = true;
    const rec = itemRec(it);
    expect(rec.opacity).toBe(0.5);
    expect(rec.locked).toBe(true);
    const again = buildBoard(scan(), layout({ items: { "a/one.jpg": { ...rec, opacity: 0.01, t: 1, by: "x" } } }), null);
    expect(again.items.get("a/one.jpg")!.opacity).toBeCloseTo(0.1);
    expect(again.items.get("a/one.jpg")!.locked).toBe(true);
    expect(itemRec(board.items.get("a/two.jpg")!).opacity).toBeUndefined();
  });
});

describe("collapsed folders", () => {
  it("fold to their name: no images drawn, short frame", () => {
    const board = buildBoard(scan(), layout(), null, undefined, new Set(), new Set(["a"]));
    const a = board.groups.get("a")!;
    expect(a.collapsed).toBe(true);
    expect(a.h).toBe(COLLAPSED_H);
    expect(board.drawItems.map((it) => it.path)).toEqual(["b/four.jpg"]);
    expect(board.items.size).toBe(4);
  });
});

describe("notes", () => {
  it("render a little markdown safely", () => {
    const html = renderNote("# Title\n- **bold** and *it*\n<script>");
    expect(html).toContain('<p class="h1">Title</p>');
    expect(html).toContain("<li><strong>bold</strong> and <em>it</em></li>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("captions sit under their image and follow it", () => {
    const board = buildBoard(scan(), layout(), null);
    const it = board.items.get("a/one.jpg")!;
    const at = notePlace(board, { kind: "note", x: 0, y: 0, w: 100, size: 18, text: "hi", attach: "a/one.jpg" })!;
    expect(at.x).toBeCloseTo(it.minX);
    expect(at.y).toBeGreaterThan(it.maxY);
    expect(notePlace(board, { kind: "note", x: 0, y: 0, w: 100, size: 18, text: "hi", attach: "gone" })).toBeNull();
    expect(notePlace(board, { kind: "note", x: 5, y: 6, w: 100, size: 18, text: "hi" })).toEqual({ x: 5, y: 6, w: 100 });
  });
});

describe("board objects", () => {
  it("keep this computer's newer edits over a reload, and drop removed ones", () => {
    const own: LayoutDoc = { version: 1, device: "me", clock: 0, items: {}, groups: {} };
    let clock = 10;
    const objs = new BoardObjects(() => own, <T,>(r: T) => ({ ...r, t: ++clock, by: "me" }) as Stamped<T>, () => {});
    objs.set("v1", { kind: "view", name: "Mine", x: 0, y: 0, w: 1, h: 1 });
    objs.set("v2", { kind: "view", name: "Old", x: 0, y: 0, w: 1, h: 1 });
    objs.remove("v2");
    // A reload with an older copy of v1 and v2 from someone else, and a new note.
    objs.load({
      v1: { kind: "view", name: "Theirs", x: 0, y: 0, w: 1, h: 1, t: 1, by: "you" },
      v2: { kind: "view", name: "Old", x: 0, y: 0, w: 1, h: 1, t: 1, by: "you" },
      n1: { kind: "note", x: 0, y: 0, w: 10, size: 10, text: "hello", t: 2, by: "you" }
    });
    expect((objs.get("v1") as { name: string }).name).toBe("Mine");
    expect(objs.get("v2")).toBeUndefined();
    expect(objs.list("note").map(([id]) => id)).toEqual(["n1"]);
  });
});
