import type { Backend } from "../ipc";
import type { ItemNode } from "./board";

// Copying an image so it pastes into Photoshop, Slack, a browser and so on.
// The clipboard takes PNG everywhere, so other formats are converted first.
// The item is handed over as a promise so the copy stays inside the click
// that asked for it (WebKit requires that).

async function pngOf(backend: Backend, it: ItemNode): Promise<Blob> {
  const source = backend.native
    ? await (await fetch(backend.thumbUrl(it.path, "full"))).blob()
    : (await backend.loadThumb(it.path, "full")).blob;
  if (source.type === "image/png") return source;
  const bmp = await createImageBitmap(source);
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  return canvas.convertToBlob({ type: "image/png" });
}

export function copyImage(backend: Backend, it: ItemNode): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ "image/png": pngOf(backend, it) })]);
}

export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}
