import type { DrawingRec, DrawTool } from "../types";

// Drawing and markup: strokes, lines, arrows, rectangles and ellipses drawn
// over the references. Each mark is a shared board object (like a note),
// stored in world units so it stays put and scales with the canvas. Marks are
// for pointing things out, not painting: no fills, no layers, no brushes.

/** Annotation colors are content, like the references themselves. */
// brand-ignore: annotation colors are user content, not UI colors
export const MARK_COLORS = ["#ff4d4d", "#ffb020", "#3ddc84", "#3b8cff", "#ffffff", "#111111"];
/** Thin, medium and thick, in screen pixels at the zoom they are drawn. */
export const MARK_WIDTHS = [2, 4, 8];
export const DRAW_TOOLS: DrawTool[] = ["pen", "line", "arrow", "rect", "ellipse"];
export const TOOL_NAMES: Record<DrawTool | "eraser", string> = {
  pen: "Pen", line: "Line", arrow: "Arrow", rect: "Rectangle", ellipse: "Ellipse", eraser: "Eraser"
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Points as pairs. */
export function pairs(pts: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) out.push([pts[i], pts[i + 1]]);
  return out;
}

/** Drop points closer together than `min` (keeps the first and last). */
export function simplify(pts: number[], min: number): number[] {
  const p = pairs(pts);
  if (p.length < 3) return pts.map(r1);
  const out: [number, number][] = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const last = out[out.length - 1];
    if (Math.hypot(p[i][0] - last[0], p[i][1] - last[1]) >= min) out.push(p[i]);
  }
  out.push(p[p.length - 1]);
  return out.flat().map(r1);
}

/** SVG path data for a mark (world units). */
export function markPath(rec: DrawingRec): string {
  const p = pairs(rec.pts);
  if (!p.length) return "";
  const [a, b] = [p[0], p[p.length - 1]];
  switch (rec.tool) {
    case "line":
      return `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
    case "arrow": {
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const head = Math.min(len * 0.4, Math.max(rec.width * 4, 10));
      const h1 = [b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45)];
      const h2 = [b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)];
      return `M${a[0]} ${a[1]}L${b[0]} ${b[1]}M${r1(h1[0])} ${r1(h1[1])}L${b[0]} ${b[1]}L${r1(h2[0])} ${r1(h2[1])}`;
    }
    case "rect": {
      const [x0, y0, x1, y1] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      return `M${x0} ${y0}H${x1}V${y1}H${x0}Z`;
    }
    case "ellipse": {
      const [cx, cy, rx, ry] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2];
      if (!rx || !ry) return `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
      return `M${r1(cx - rx)} ${r1(cy)}a${r1(rx)} ${r1(ry)} 0 1 0 ${r1(rx * 2)} 0a${r1(rx)} ${r1(ry)} 0 1 0 ${r1(-rx * 2)} 0Z`;
    }
    default: {
      if (p.length === 1) return `M${a[0]} ${a[1]}l0.01 0`;
      // Smooth freehand: quadratic curves through the midpoints.
      let d = `M${a[0]} ${a[1]}`;
      for (let i = 1; i < p.length - 1; i++) {
        const mx = r1((p[i][0] + p[i + 1][0]) / 2);
        const my = r1((p[i][1] + p[i + 1][1]) / 2);
        d += `Q${p[i][0]} ${p[i][1]} ${mx} ${my}`;
      }
      return d + `L${b[0]} ${b[1]}`;
    }
  }
}

/** Bounds of a mark, padded by half its width. */
export function markBounds(rec: DrawingRec) {
  const p = pairs(rec.pts);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const h = rec.width / 2;
  return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether a point (world) is within `tol` of the mark's line. */
export function hitsMark(rec: DrawingRec, x: number, y: number, tol: number): boolean {
  const b = markBounds(rec);
  if (x < b.x0 - tol || x > b.x1 + tol || y < b.y0 - tol || y > b.y1 + tol) return false;
  const p = pairs(rec.pts);
  const reach = tol + rec.width / 2;
  if (!p.length) return false;
  const [a, z] = [p[0], p[p.length - 1]];
  if (rec.tool === "rect") {
    const [x0, y0, x1, y1] = [Math.min(a[0], z[0]), Math.min(a[1], z[1]), Math.max(a[0], z[0]), Math.max(a[1], z[1])];
    return [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]].some(([ax, ay, bx, by]) => segDist(x, y, ax, ay, bx, by) <= reach);
  }
  if (rec.tool === "ellipse") {
    const [cx, cy, rx, ry] = [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2, Math.abs(z[0] - a[0]) / 2 || 1, Math.abs(z[1] - a[1]) / 2 || 1];
    const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return Math.abs(d - 1) * Math.min(rx, ry) <= reach;
  }
  if (rec.tool === "line" || rec.tool === "arrow") return segDist(x, y, a[0], a[1], z[0], z[1]) <= reach;
  if (p.length === 1) return Math.hypot(x - a[0], y - a[1]) <= reach;
  for (let i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= reach) return true;
  return false;
}

/** A finished mark, or null when it is too small to mean anything. */
export function finishMark(tool: DrawTool, pts: number[], color: string, width: number, zoom: number): DrawingRec | null {
  const p = pairs(pts);
  if (!p.length) return null;
  const [a, b] = [p[0], p[p.length - 1]];
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]) * zoom;
  if (tool !== "pen" && span < 4) return null;
  const kept = tool === "pen" ? simplify(pts, 1.5 / zoom) : [...a, ...b].map(r1);
  return { kind: "drawing", tool, pts: kept, color, width: r1(width / zoom) || 0.1 };
}
