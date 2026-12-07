import { describe, expect, it } from "vitest";
import { finishMark, hitsMark, markBounds, markPath, simplify } from "../../src/lib/drawing";
import type { DrawingRec } from "../../src/types";

const mark = (tool: DrawingRec["tool"], pts: number[], width = 4): DrawingRec => ({ kind: "drawing", tool, pts, color: "#ff4d4d", width });

describe("drawing", () => {
  it("draws each tool as a path", () => {
    expect(markPath(mark("line", [0, 0, 10, 20]))).toBe("M0 0L10 20");
    expect(markPath(mark("rect", [10, 20, 0, 0]))).toBe("M0 0H10V20H0Z");
    expect(markPath(mark("arrow", [0, 0, 100, 0]))).toMatch(/^M0 0L100 0M[\d.]+ -?[\d.]+L100 0L/);
    expect(markPath(mark("ellipse", [0, 0, 20, 10]))).toContain("a10 5");
    expect(markPath(mark("pen", [0, 0, 5, 5, 10, 0]))).toBe("M0 0Q5 5 7.5 2.5L10 0");
  });

  it("finds marks under the pointer along their lines, not inside shapes", () => {
    const r = mark("rect", [0, 0, 100, 100], 2);
    expect(hitsMark(r, 0, 50, 3)).toBe(true);
    expect(hitsMark(r, 50, 50, 3)).toBe(false);
    const e = mark("ellipse", [0, 0, 100, 100], 2);
    expect(hitsMark(e, 100, 50, 3)).toBe(true);
    expect(hitsMark(e, 50, 50, 3)).toBe(false);
    const p = mark("pen", [0, 0, 50, 0, 50, 50], 2);
    expect(hitsMark(p, 50, 25, 3)).toBe(true);
    expect(hitsMark(p, 20, 30, 3)).toBe(false);
  });

  it("keeps the width it was drawn at on screen, in world units", () => {
    const m = finishMark("line", [0, 0, 10, 0], "#fff", 4, 2)!;
    expect(m.width).toBe(2);
    expect(finishMark("rect", [0, 0, 1, 1], "#fff", 4, 1)).toBeNull();
    expect(markBounds(m)).toEqual({ x0: -1, y0: -1, x1: 11, y1: 1 });
  });

  it("thins out freehand points but keeps the ends", () => {
    const pts = [0, 0, 0.2, 0, 0.4, 0, 5, 0, 5.1, 0, 10, 0];
    expect(simplify(pts, 1)).toEqual([0, 0, 5, 0, 10, 0]);
  });
});
