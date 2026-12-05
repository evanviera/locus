// Reading what was dropped or pasted onto the board: image files (from
// Finder/Explorer, a browser or a screenshot), image data, or a web address
// of an image. Nothing is saved here; see importer.ts.

export type Incoming =
  | { kind: "bytes"; name: string; read: () => Promise<Uint8Array>; source?: string }
  | { kind: "url"; url: string; source?: string };

const GENERIC = /^(image|clipboard|blob|untitled)?\.?(png|jpe?g|gif|webp|bmp|tiff?|avif)?$/i;
const EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
  "image/bmp": "bmp", "image/tiff": "tif", "image/avif": "avif", "image/svg+xml": "svg"
};

const pad = (n: number) => String(n).padStart(2, "0");

/** "Pasted image 2026-12-05 at 14.03.22.png": sorts by time, never clashes in practice. */
export function stampedName(label: string, type: string, now = new Date()): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  return `${label} ${day} at ${time}.${EXT[type] ?? "png"}`;
}

const isWeb = (u: string) => /^https?:\/\//i.test(u);

/** The first image address in some HTML (a browser drag carries the <img>). */
export function imageInHtml(html: string): string | null {
  if (!html) return null;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const img = doc.querySelector("img[src]");
    const src = img?.getAttribute("src") ?? "";
    return src && (isWeb(src) || src.startsWith("data:image/")) ? src : null;
  } catch {
    return null;
  }
}

function firstUri(list: string): string | null {
  return list.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("#")) ?? null;
}

/** Bytes of a data: URL. */
export function dataUrlBytes(url: string): { type: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const type = m[1] || "application/octet-stream";
  if (m[2]) {
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { type, bytes };
  }
  return { type, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
}

/** What a drop or paste holds, best source first. `label` names files that
 *  arrive without a useful name ("Pasted image", "Dropped image"). */
export function readTransfer(dt: DataTransfer | null, label: string): Incoming[] {
  if (!dt) return [];
  const html = dt.getData("text/html");
  const uri = firstUri(dt.getData("text/uri-list") || "");
  const text = (dt.getData("text/plain") || "").trim();
  const address = imageInHtml(html) ?? (uri && (isWeb(uri) || uri.startsWith("data:image/")) ? uri : null) ?? (isWeb(text) && !/\s/.test(text) ? text : null);
  const files = [...dt.files].filter((f) => f.size > 0 || f.type.startsWith("image/"));
  if (files.length) {
    const now = new Date();
    return files.map((f) => ({
      kind: "bytes" as const,
      name: GENERIC.test(f.name) ? stampedName(label, f.type, now) : f.name,
      read: async () => new Uint8Array(await f.arrayBuffer()),
      // A browser drag of one picture carries its address too.
      source: files.length === 1 && address && isWeb(address) ? address : undefined
    }));
  }
  if (!address) return [];
  if (address.startsWith("data:")) {
    const data = dataUrlBytes(address);
    if (!data || !data.type.startsWith("image/")) return [];
    return [{ kind: "bytes", name: stampedName(label, data.type), read: async () => data.bytes }];
  }
  return [{ kind: "url", url: address, source: address }];
}

/** Could this drag hold something to collect? (Checked while dragging, when
 *  the data itself can't be read yet.) */
export function mightCollect(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = [...dt.types];
  return types.includes("Files") || types.includes("text/uri-list") || types.includes("text/html");
}
