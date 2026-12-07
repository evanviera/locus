import type { Board } from "./board";
import type { NoteRec } from "../types";

// Text notes on the canvas, and captions (a note attached to an image, which
// sits under it and moves with it). Notes are shared board objects.

export const NOTE_SIZE = 18;
export const NOTE_W = 280;
/** Space between an image and its caption. */
const CAPTION_GAP = 8;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(s: string) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}

/** A little markdown: # headings, - bullets, **bold**, *italic*, `code`. */
export function renderNote(text: string): string {
  const out: string[] = [];
  let list = false;
  for (const line of text.split("\n")) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) out.push("<ul>");
      list = true;
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    if (list) out.push("</ul>");
    list = false;
    const head = /^(#{1,3})\s+(.*)$/.exec(line);
    if (head) out.push(`<p class="h${head[1].length}">${inline(head[2])}</p>`);
    else out.push(line.trim() ? `<p>${inline(line)}</p>` : "<p><br></p>");
  }
  if (list) out.push("</ul>");
  return out.join("");
}

/** Where a note sits on the canvas: its own spot, or under the image it captions.
 *  Null when the image it captions isn't shown. */
export function notePlace(board: Board, rec: NoteRec): { x: number; y: number; w: number } | null {
  if (!rec.attach) return { x: rec.x, y: rec.y, w: rec.w };
  const it = board.items.get(rec.attach);
  if (!it || it.group.folded) return null;
  return { x: it.minX, y: it.maxY + CAPTION_GAP, w: Math.max(it.maxX - it.minX, 60) };
}

/** A new note; zoomed far out, it is made big enough to read at that zoom. */
export function newNote(x: number, y: number, attach?: string, zoom = 1): NoteRec {
  const scale = Math.max(1, 14 / NOTE_SIZE / zoom);
  const size = Math.round(NOTE_SIZE * scale);
  return { kind: "note", x: Math.round(x), y: Math.round(y), w: Math.round(NOTE_W * scale), size, text: "", ...(attach ? { attach } : {}) };
}
