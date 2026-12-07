import { describe, expect, it } from "vitest";
import { choosePlaying } from "../../src/canvas/playback";
import type { Board, ItemNode } from "../../src/lib/board";

const item = (key: string, x: number, y: number, w: number, media?: "video" | "anim", more: Partial<ItemNode> = {}) =>
  ({
    key, path: key, kind: "image", opacity: 1, ww: w, wh: w, wx: x, wy: y,
    minX: x, minY: y, maxX: x + w, maxY: y + w,
    img: { media, onlineOnly: false },
    ...more
  }) as unknown as ItemNode;

const board = (items: ItemNode[]) => ({ drawItems: items }) as unknown as Board;
const cam = { x: 0, y: 0, zoom: 1 };
const view = { w: 1000, h: 1000 };

describe("choosing what plays", () => {
  it("plays big, local, uncovered GIFs and videos, biggest first", () => {
    const b = board([
      item("still", 0, 0, 300),
      item("small.gif", 400, 0, 20, "anim"),
      item("a.gif", 400, 100, 200, "anim"),
      item("b.mp4", 0, 400, 400, "video"),
      item("cloud.mp4", 600, 600, 300, "video", { img: { media: "video", onlineOnly: true } } as Partial<ItemNode>),
      item("off.gif", 5000, 0, 300, "anim")
    ]);
    expect(choosePlaying(b, cam, view).map((i) => i.key)).toEqual(["b.mp4", "a.gif"]);
  });

  it("leaves out one that a picture above it covers", () => {
    const b = board([item("a.gif", 0, 0, 200, "anim"), item("top", 150, 150, 200), item("b.gif", 500, 500, 200, "anim")]);
    expect(choosePlaying(b, cam, view).map((i) => i.key)).toEqual(["b.gif"]);
  });

  it("plays at most the limit", () => {
    const b = board(Array.from({ length: 12 }, (_, i) => item(`${i}.gif`, (i % 4) * 250, Math.floor(i / 4) * 250, 200, "anim")));
    expect(choosePlaying(b, cam, view, 3)).toHaveLength(3);
  });
});
