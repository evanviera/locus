import type { Backend } from "../ipc";
import type { ItemNode } from "./board";

// The picture that follows the pointer when images are dragged out to
// another app: a small thumbnail of the first one, with a count for several.

const SIZE = 96;

export async function dragIcon(backend: Backend, first: ItemNode, count: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  let drawn = false;
  if (first.kind === "image") {
    try {
      const load = backend.native ? fetch(backend.thumbUrl(first.path, "256")).then((r) => r.blob()) : backend.loadThumb(first.path, "256").then((t) => t.blob);
      const blob = await Promise.race([load, new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), 250))]);
      const bmp = await createImageBitmap(blob);
      const k = Math.min(SIZE / bmp.width, SIZE / bmp.height);
      const w = bmp.width * k;
      const h = bmp.height * k;
      ctx.drawImage(bmp, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
      bmp.close();
      drawn = true;
    } catch {
      // fall back to a plain tile
    }
  }
  if (!drawn) {
    ctx.fillStyle = "#3a3d42";
    ctx.fillRect(8, 4, SIZE - 16, SIZE - 8);
  }
  if (count > 1) {
    ctx.fillStyle = "#3b8cff";
    ctx.beginPath();
    ctx.arc(SIZE - 16, 16, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0b0d10";
    ctx.font = "600 13px -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(Math.min(count, 99)), SIZE - 16, 16);
  }
  return canvas.toDataURL("image/png");
}
