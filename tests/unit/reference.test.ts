import { describe, expect, it } from "vitest";
import { addInstance, buildBoard, freeze, instanceRec, itemRec, layoutBoard, nodesOf, removeInstance, sourcesOf } from "../../src/lib/board";
import { FULL, cropRatio, cropUv, setCrop, validCrop } from "../../src/lib/crop";
import { hex, hsv } from "../../src/lib/color";
import { dataUrlBytes, imageInHtml, stampedName } from "../../src/lib/collect";
import type { MergedLayout, ScanResult } from "../../src/types";

const layout = (extra: Partial<MergedLayout> = {}): MergedLayout => ({ clock: 0, items: {}, groups: {}, missing: {}, moved: [], people: 1, ...extra });

function scan(): ScanResult {
  const img = (folder: string, name: string, w = 1600, h = 800) => ({
    path: `${folder}/${name}`, folder, name, ext: "jpg", size: 100, mtime: 0, width: w, height: h, fileId: name, onlineOnly: false
  });
  return {
    root: "/r",
    folders: [{ path: "", name: "r", parent: null }, { path: "a", name: "a", parent: "" }],
    images: [img("a", "one.jpg"), img("a", "two.jpg", 800, 800)],
    elapsedMs: 0
  };
}

/** Where a point of the picture (u, v as fractions of the whole image) is on the canvas. */
function worldOf(it: ReturnType<typeof nodesOf>[number], u: number, v: number) {
  const c = it.crop ?? FULL;
  const fw = it.ww / (c[2] - c[0]);
  const fh = fw / it.base;
  let dx = (u - (c[0] + c[2]) / 2) * fw;
  let dy = (v - (c[1] + c[3]) / 2) * fh;
  if (it.fx) dx = -dx;
  if (it.fy) dy = -dy;
  const a = (it.rot * Math.PI) / 180;
  return { x: it.wx + it.ww / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: it.wy + it.wh / 2 + dx * Math.sin(a) + dy * Math.cos(a) };
}

describe("crop", () => {
  it("ignores unusable crops and the whole picture", () => {
    expect(validCrop([0, 0, 1, 1])).toBeNull();
    expect(validCrop([0.5, 0.5, 0.4, 1])).toBeNull();
    expect(validCrop("x")).toBeNull();
    expect(validCrop([0.1, 0.2, 0.6, 0.7])).toEqual([0.1, 0.2, 0.6, 0.7]);
    expect(cropRatio([0, 0, 0.5, 1])).toBeCloseTo(0.5);
    cropUv([0.5, 0, 1, 0.5], [0.2, 0.2, 0.4, 0.4])!.forEach((v, i) => expect(v).toBeCloseTo([0.3, 0.2, 0.4, 0.3][i], 9));
  });

  it("keeps the picture still on the canvas, also rotated and flipped", () => {
    for (const [rot, fx, fy] of [[0, false, false], [30, true, false], [-75, false, true], [180, true, true]] as const) {
      const board = buildBoard(scan(), layout(), null);
      const it = board.items.get("a/one.jpg")!;
      freeze(it.group);
      Object.assign(it, { rot, fx, fy });
      layoutBoard(board);
      const before = worldOf(it, 0.7, 0.4);
      const scale = it.ww / (1600);
      setCrop(it, [0.5, 0.25, 0.9, 0.75]);
      layoutBoard(board);
      const after = worldOf(it, 0.7, 0.4);
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.y).toBeCloseTo(before.y, 6);
      expect(it.aspect).toBeCloseTo((0.4 * 1600) / (0.5 * 800));
      expect(it.ww / (0.4 * 1600)).toBeCloseTo(scale, 6);
      // Reset brings back the same whole picture in the same place.
      setCrop(it, null);
      layoutBoard(board);
      expect(it.crop).toBeNull();
      expect(worldOf(it, 0.7, 0.4).x).toBeCloseTo(before.x, 6);
    }
  });

  it("is saved with the record and read back", () => {
    const board = buildBoard(scan(), layout(), null);
    const it = board.items.get("a/one.jpg")!;
    setCrop(it, [0.1, 0.1, 0.6, 0.6]);
    it.gray = true;
    const rec = itemRec(it);
    expect(rec.crop).toEqual([0.1, 0.1, 0.6, 0.6]);
    expect(rec.gray).toBe(true);
    const again = buildBoard(scan(), layout({ items: { "a/one.jpg": { ...rec, t: 1, by: "x" } } }), null);
    const back = again.items.get("a/one.jpg")!;
    expect(back.crop).toEqual([0.1, 0.1, 0.6, 0.6]);
    expect(back.aspect).toBeCloseTo(2);
    expect(back.gray).toBe(true);
  });
});

describe("instances", () => {
  it("are canvas objects of their own that point at one file", () => {
    const rec = { src: "a/one.jpg", x: 900, y: 0, w: 200, crop: [0, 0, 0.5, 1] as [number, number, number, number], gray: true, t: 1, by: "x" };
    const board = buildBoard(scan(), layout({ instances: { i1: rec, gone: { gone: true, t: 2, by: "x" }, lost: { src: "a/nope.jpg", t: 1, by: "x" } } }), null);
    const inst = board.items.get("i1")!;
    expect(inst.inst).toBe("i1");
    expect(inst.path).toBe("a/one.jpg");
    expect(inst.group.path).toBe("a");
    expect(inst.aspect).toBeCloseTo(1);
    expect(board.items.has("gone")).toBe(false);
    expect(board.items.has("lost")).toBe(false);
    expect(nodesOf(board, "a/one.jpg").map((n) => n.key)).toEqual(["a/one.jpg", "i1"]);
    // Disk operations on an instance act on its file, once.
    expect(sourcesOf(board, [inst, board.items.get("a/one.jpg")!]).map((n) => n.key)).toEqual(["a/one.jpg"]);
    expect(instanceRec(inst)).toMatchObject({ src: "a/one.jpg", gray: true, crop: [0, 0, 0.5, 1] });
    // The file's own item is unchanged by its instance.
    expect(board.items.get("a/one.jpg")!.crop).toBeNull();
  });

  it("can be added and removed without touching the file's item", () => {
    const board = buildBoard(scan(), layout(), null);
    const node = addInstance(board, "i2", { src: "a/two.jpg", x: 10, y: 10 })!;
    layoutBoard(board);
    expect(board.drawItems).toContain(node);
    expect(node.w).toBeCloseTo(220);
    removeInstance(board, node);
    layoutBoard(board);
    expect(board.items.has("i2")).toBe(false);
    expect(board.drawItems).not.toContain(node);
    expect(board.instances.size).toBe(0);
    expect(board.items.has("a/two.jpg")).toBe(true);
  });
});

describe("color values", () => {
  it("formats HEX and HSV", () => {
    expect(hex([59, 140, 255])).toBe("#3B8CFF");
    expect(hsv([255, 0, 0])).toEqual([0, 100, 100]);
    expect(hsv([0, 0, 0])).toEqual([0, 0, 0]);
    expect(hsv([0, 128, 128])).toEqual([180, 100, 50]);
  });
});

describe("collecting", () => {
  it("names pasted images by time and reads data URLs", () => {
    expect(stampedName("Pasted image", "image/jpeg", new Date(2026, 11, 5, 9, 3, 7))).toBe("Pasted image 2026-12-05 at 09.03.07.jpg");
    const d = dataUrlBytes("data:image/png;base64,iVBORw0KGgo=")!;
    expect(d.type).toBe("image/png");
    expect([...d.bytes.slice(1, 4)]).toEqual([80, 78, 71]);
  });
});
