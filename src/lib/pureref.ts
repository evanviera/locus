import type { GroupNode, ItemNode } from "./board";
import { GROUP_GAP, addInstance, layoutBoard, pinAll, removeInstance } from "./board.js";
import { cropRatio, validCrop } from "./crop.js";
import { newInstanceId } from "./instances.js";
import { NOTE_SIZE, NOTE_W } from "./notes.js";
import { newObjectId } from "./objects.js";
import type { Session } from "./session";
import type { Crop, DrawingRec, InstanceRec, NoteRec } from "../types";

// Importing a PureRef board (.pur). The native side writes every image as a
// file, in a new folder named after the board with a subfolder per PureRef
// group, and returns a plan: where each picture sat on the PureRef canvas.
// Here the new folders are laid out the same way, to the right of what is
// already on the board. Undo removes the files and folders it made.

export interface PurPlaced {
  path: string;
  cx: number;
  cy: number;
  w: number;
  rot: number;
  fx: boolean;
  crop: Crop | null;
  gray: boolean;
  opacity: number;
  locked: boolean;
  z: number;
  source: string | null;
}

export interface PurPlan {
  folder: string;
  files: { path: string; size: number }[];
  folders: string[];
  items: PurPlaced[];
  notes: { x: number; y: number; w: number | null; scale: number; text: string }[];
  marks: { pts: number[]; color: string; width: number; dashed: boolean }[];
  missing: string[];
  drawings: number;
}

const under = (folder: string) => (p: string) => p === folder || p.startsWith(`${folder}/`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Where the import goes on the canvas: right of everything already there. */
function offsetFor(session: Session, plan: PurPlan, isNew: (p: string) => boolean): { dx: number; dy: number } {
  let minX = Infinity, minY = Infinity;
  for (const it of plan.items) {
    minX = Math.min(minX, it.cx - it.w / 2);
    minY = Math.min(minY, it.cy - it.w / 2);
  }
  for (const n of plan.notes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
  }
  for (const m of plan.marks ?? []) {
    for (let i = 0; i + 1 < m.pts.length; i += 2) {
      minX = Math.min(minX, m.pts[i]);
      minY = Math.min(minY, m.pts[i + 1]);
    }
  }
  let right = -Infinity, top = Infinity;
  for (const g of session.board.groups.values()) {
    if (isNew(g.path) || !g.items.length) continue;
    right = Math.max(right, g.wx + g.w);
    top = Math.min(top, g.wy);
  }
  if (!Number.isFinite(minX)) return { dx: 0, dy: 0 };
  if (!Number.isFinite(right)) return { dx: -minX, dy: -minY };
  return { dx: right + GROUP_GAP * 2 - minX, dy: top - minY };
}

/** Lay the imported files out as they were in PureRef. Returns the new
 *  canvas objects and the ids of the notes, marks and instances made. */
function place(session: Session, plan: PurPlan): { nodes: ItemNode[]; notes: string[]; instances: string[] } {
  const board = session.board;
  const isNew = under(plan.folder);
  const { dx, dy } = offsetFor(session, plan, isNew);
  const seen = new Set<string>();
  const nodes: ItemNode[] = [];
  const instances: string[] = [];
  const groups = new Set<GroupNode>();
  let z = board.maxZ;
  // World top-left of each picture, so each group's origin can sit at its corner.
  const placed: { node: ItemNode; x: number; y: number }[] = [];
  for (const p of plan.items) {
    const own = board.items.get(p.path);
    if (!own || own.kind !== "image") continue;
    const crop = validCrop(p.crop);
    const aspect = own.base * cropRatio(crop);
    const w = Math.max(4, p.w);
    const h = w / aspect;
    const x = p.cx + dx - w / 2;
    const y = p.cy + dy - h / 2;
    let node: ItemNode | null = own;
    if (seen.has(p.path)) {
      const id = newInstanceId();
      const rec: InstanceRec = { src: p.path, x: 0, y: 0, w };
      node = addInstance(board, id, rec);
      if (!node) continue;
      instances.push(id);
    }
    seen.add(p.path);
    Object.assign(node, {
      w, crop, aspect, rot: p.rot, fx: p.fx, fy: false,
      gray: p.gray, opacity: Math.min(1, Math.max(0.1, p.opacity)), locked: p.locked,
      z: ++z, unplaced: false
    });
    if (p.source) node.source = p.source;
    placed.push({ node, x, y });
    groups.add(node.group);
    nodes.push(node);
  }
  for (const g of groups) {
    const mine = placed.filter((p) => p.node.group === g);
    g.mode = "free";
    g.hasRec = true;
    g.x = Math.min(...mine.map((p) => p.x));
    g.y = Math.min(...mine.map((p) => p.y));
    for (const p of mine) {
      p.node.x = p.x - g.x;
      p.node.y = p.y - g.y;
    }
  }
  layoutBoard(board);
  session.write(nodes, groups);
  const notes: string[] = [];
  for (const n of plan.notes) {
    const id = newObjectId("n");
    const size = Math.round(Math.min(200, Math.max(8, NOTE_SIZE * n.scale)));
    const rec: NoteRec = { kind: "note", x: Math.round(n.x + dx), y: Math.round(n.y + dy), w: Math.round(n.w ?? NOTE_W * n.scale), size, text: n.text };
    session.objects.set(id, rec);
    notes.push(id);
  }
  // PureRef drawings become pen marks, in the same place.
  for (const m of plan.marks ?? []) {
    const id = newObjectId("d");
    const pts = m.pts.map((v, i) => Math.round((v + (i % 2 ? dy : dx)) * 10) / 10);
    const rec: DrawingRec = { kind: "drawing", tool: "pen", pts, color: m.color, width: m.width };
    if (m.dashed) rec.dashed = true;
    session.objects.set(id, rec);
    notes.push(id);
  }
  session.onBoard(board, true);
  return { nodes, notes, instances };
}

function summary(plan: PurPlan, where: string): string {
  const images = new Set(plan.items.map((i) => i.path)).size;
  const folders = plan.folders.length;
  let text = `Imported ${plural(images, "image")} into ${where}`;
  if (folders > 1) text += `, in ${plural(folders - 1, "folder")}`;
  text += ".";
  const along = [plan.notes.length && plural(plan.notes.length, "note"), plan.marks?.length && plural(plan.marks.length, "drawn stroke")].filter(Boolean);
  if (along.length) text += ` ${along.join(" and ")} came along.`;
  if (plan.missing.length) text += ` ${plural(plan.missing.length, "linked image")} weren't on this computer.`;
  return text;
}

/** Ask for a PureRef board and import it into `folder` (board-relative). */
export async function importPureRef(session: Session, folder: string, chosen?: string): Promise<ItemNode[]> {
  const pur = chosen ?? (await session.backend.pickPureRef());
  if (!pur) return [];
  // Big boards take a moment to write out.
  session.onNotice(`Importing ${pur.split(/[\\/]/).pop()}…`);
  let plan: PurPlan;
  let made: { notes: string[]; instances: string[] } = { notes: [], instances: [] };
  const run = async (): Promise<ItemNode[] | null> => {
    // Folders already on the board keep their places when the new ones arrive.
    pinAll(session.board);
    session.persistUnplaced();
    try {
      plan = await session.backend.importPureRef(pur, folder);
    } catch (e) {
      session.onNotice(String(e).replace(/^Error: /, ""));
      return null;
    }
    for (const f of plan.files) session.expected.add(f.path);
    await session.flush();
    await session.reload(true);
    const out = place(session, plan);
    made = out;
    await session.flush();
    return out.nodes;
  };
  const nodes = await run();
  if (!nodes) return [];
  const where = `“${plan!.folder.split("/").pop()}”`;
  session.push({
    label: "Import PureRef board",
    undo: async () => {
      const ok = await session.ask({
        title: `Remove the imported board ${where}?`,
        body: `This deletes the ${plural(plan.files.length, "file")} and ${plural(plan.folders.length, "folder")} Locus made in ${plan.folder}. Anything changed or added since is left alone.`,
        confirm: "Remove"
      });
      if (!ok) return false;
      for (const id of made.notes) session.objects.remove(id);
      for (const id of made.instances) {
        const node = session.board.items.get(id);
        if (node) removeInstance(session.board, node);
        session.forgetInstance(id);
      }
      for (const f of plan.files) {
        try {
          await session.backend.discardImport(f.path, f.size);
        } catch (e) {
          session.onNotice(String(e).replace(/^Error: /, ""));
        }
      }
      for (const d of plan.folders) {
        try {
          await session.backend.discardFolder(d);
        } catch (e) {
          session.onNotice(String(e).replace(/^Error: /, ""));
        }
      }
      await session.reload(true);
    },
    redo: async () => (await run()) !== null
  });
  session.onNotice(summary(plan!, where), () => void session.undo());
  return nodes;
}
