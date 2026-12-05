import type { InstanceRec } from "../types";
import { type ItemNode, GAP, addInstance, freeze, instanceRec, layoutBoard, removeInstance } from "./board.js";
import type { Session } from "./session";

// Virtual instances: more than one canvas object for one file (a full image,
// a cropped detail, a grayscale study, a mirrored copy) without copying the
// file. Each has its own record under its own id; nothing changes on disk.

let counter = 0;

/** A new instance id: random enough that two computers never collide. */
export function newInstanceId(): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "").slice(0, 12) : Math.random().toString(36).slice(2, 14);
  counter += 1;
  return `i${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

/** Duplicate images on the canvas, each instance just to the right of the
 *  one it was made from (same crop, flip, rotation and grayscale). Returns
 *  the new instances, already saved and on the undo stack. */
export function duplicateOnCanvas(session: Session, items: ItemNode[]): ItemNode[] {
  const board = session.board;
  const images = items.filter((it) => it.kind === "image");
  if (!images.length) return [];
  const groups = new Set(images.map((it) => it.group));
  const frozen = [...groups].filter((g) => freeze(g));
  // A tidy group switching to free: everything in it keeps its spot, saved.
  for (const g of frozen) session.write(g.items, [g]);
  layoutBoard(board);
  let z = board.maxZ;
  const made: { id: string; rec: InstanceRec }[] = [];
  for (const it of images) {
    const rec: InstanceRec = { ...instanceRec(it), x: it.x + it.w + GAP * 2, z: ++z };
    made.push({ id: newInstanceId(), rec });
  }
  const nodes: ItemNode[] = [];
  const add = () => {
    const board = session.board;
    nodes.length = 0;
    for (const m of made) {
      const node = addInstance(board, m.id, m.rec);
      if (node) nodes.push(node);
    }
    layoutBoard(board);
    session.write(nodes, []);
    session.onBoard(board, true);
  };
  const remove = () => {
    const board = session.board;
    for (const m of made) {
      const node = board.items.get(m.id);
      if (node) removeInstance(board, node);
      session.forgetInstance(m.id);
    }
    layoutBoard(board);
    session.onBoard(board, true);
  };
  add();
  session.push({ label: "Duplicate", undo: remove, redo: add });
  return [...nodes];
}

/** Take instances off the canvas. Files and their own items are untouched;
 *  undo puts the instances back exactly as they were. */
export function removeFromCanvas(session: Session, items: ItemNode[]): number {
  const gone = items.filter((it) => it.inst).map((it) => ({ id: it.inst!, rec: instanceRec(it) }));
  if (!gone.length) return 0;
  const remove = () => {
    const board = session.board;
    for (const g of gone) {
      const node = board.items.get(g.id);
      if (node) removeInstance(board, node);
      session.forgetInstance(g.id);
    }
    layoutBoard(board);
    session.onBoard(board, true);
  };
  const restore = () => {
    const board = session.board;
    const nodes = gone.map((g) => addInstance(board, g.id, g.rec)).filter((n): n is ItemNode => !!n);
    layoutBoard(board);
    session.write(nodes, []);
    session.onBoard(board, true);
  };
  remove();
  session.push({ label: "Remove from canvas", undo: restore, redo: remove });
  return gone.length;
}
