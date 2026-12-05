import { type ItemNode, GAP, ROW_H, freeze, layoutBoard, pinAll } from "./board.js";
import type { Incoming } from "./collect";
import type { Session } from "./session";

// Collecting images into the board: whatever was pasted or dropped is saved
// as a new file in the folder under the point (the board folder on empty
// canvas), named after where it came from, and set down in a row at that
// point. Routine imports don't ask first; undo removes the new files (after
// a confirm, as for every change on disk) as long as they are unchanged.

interface Saved {
  path: string;
  size: number;
  source?: string;
  /** Kept so redo can save the same file again. */
  again: Incoming;
}

const fileName = (p: string) => p.split("/").pop() ?? p;

/** Save each incoming image into `folder`. Failures become notices. */
async function save(session: Session, incoming: Incoming[], folder: string): Promise<Omit<Saved, "size">[]> {
  const out: Omit<Saved, "size">[] = [];
  for (const inc of incoming) {
    try {
      if (inc.kind === "bytes") {
        const bytes = await inc.read();
        const path = await session.backend.importBytes(folder, inc.name, bytes);
        out.push({ path, source: inc.source, again: { kind: "bytes", name: inc.name, read: async () => bytes, source: inc.source } });
      } else {
        const path = await session.backend.importUrl(inc.url, folder);
        out.push({ path, source: inc.source, again: inc });
      }
      session.expected.add(out[out.length - 1].path);
    } catch (e) {
      const what = inc.kind === "url" ? inc.url.slice(0, 80) : inc.name;
      session.onNotice(`Couldn't save ${what}. ${String(e).replace(/^Error: /, "")}`);
    }
  }
  return out;
}

/** Set the new files down in a row centred on `at`, on top of everything,
 *  remembering where each came from. */
function place(session: Session, folder: string, saved: Omit<Saved, "size">[], at: { x: number; y: number }, hadGroup: boolean): ItemNode[] {
  const board = session.board;
  const g = board.groups.get(folder);
  const nodes = saved.map((s) => board.items.get(s.path)).filter((n): n is ItemNode => !!n);
  if (!g || !nodes.length) return nodes;
  pinAll(board);
  session.persistUnplaced();
  if (!hadGroup) {
    // A folder new to the board starts where the images were dropped.
    g.x = at.x;
    g.y = at.y;
    g.hasRec = true;
  }
  if (freeze(g)) session.write(g.items, [g]);
  layoutBoard(board);
  const total = nodes.reduce((a, n) => a + ROW_H * n.aspect, 0) + GAP * (nodes.length - 1);
  let x = at.x - g.x - total / 2;
  let z = board.maxZ;
  for (const n of nodes) {
    n.w = ROW_H * n.aspect;
    n.x = x;
    n.y = at.y - g.y - ROW_H / 2;
    n.z = ++z;
    n.unplaced = false;
    n.source = saved.find((s) => s.path === n.path)?.source ?? n.source;
    x += n.w + GAP;
  }
  layoutBoard(board);
  session.write(nodes, [g]);
  session.onBoard(board, true);
  return nodes;
}

/** Save pasted or dropped images into a folder and put them on the canvas.
 *  Returns the new canvas objects (selected by the caller). */
export async function collectInto(
  session: Session,
  incoming: Incoming[],
  target: { path: string; name: string },
  at: { x: number; y: number }
): Promise<ItemNode[]> {
  if (!incoming.length) return [];
  let current: Saved[] = [];
  const run = async (items: Incoming[]): Promise<ItemNode[]> => {
    const hadGroup = session.board.groups.has(target.path);
    const saved = await save(session, items, target.path);
    if (!saved.length) return [];
    await session.flush();
    await session.reload(true);
    const nodes = place(session, target.path, saved, at, hadGroup);
    await session.flush();
    current = saved.map((s) => ({ ...s, size: session.board.items.get(s.path)?.img.size ?? -1 }));
    return nodes;
  };
  const nodes = await run(incoming);
  if (!current.length) return [];
  const where = target.name || "the board folder";
  const one = current.length === 1 ? fileName(current[0].path) : `${current.length} images`;
  session.push({
    label: "Add images",
    undo: async () => {
      const ok = await session.ask({
        title: `Remove ${current.length === 1 ? `“${one}”` : one} from “${where}”?`,
        body: `This deletes the ${current.length === 1 ? "file" : "files"} Locus just saved in ${target.path || "the board folder"}. Files changed since are left alone.`,
        confirm: "Remove"
      });
      if (!ok) return false;
      for (const s of current) {
        try {
          await session.backend.discardImport(s.path, s.size);
        } catch (e) {
          session.onNotice(String(e).replace(/^Error: /, ""));
        }
      }
      await session.reload(true);
    },
    redo: async () => {
      const again = await run(current.map((s) => s.again));
      return again.length > 0;
    }
  });
  session.onNotice(`Added ${one} to ${where}.`, () => void session.undo());
  return nodes;
}
