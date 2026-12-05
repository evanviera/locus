import type { Backend } from "../ipc";
import type { BoardPayload, GroupRec, ItemRec, LayoutDoc, Stamped } from "../types";
import { type Board, type GroupNode, type ItemNode, GAP, ROW_H, buildBoard, freeze, groupRec, itemRec, layoutBoard, pinAll } from "./board.js";
import type { Change, Snapshot } from "../canvas/scene";
import { applySnapshot } from "../canvas/scene.js";

// One open board: the model, this computer's own layout document (the only
// layout file it ever writes), saving, undo/redo and moving files on disk.

interface UndoEntry {
  label: string;
  /** Return false when the person cancelled, so the step stays where it was. */
  undo(): Promise<void | boolean> | void | boolean;
  redo(): Promise<void | boolean> | void | boolean;
}

const SEEN_KEY = (root: string) => `locus:seen:${root}`;

export class Session {
  board: Board;
  own: LayoutDoc;
  clock: number;
  people: number;
  missing: number;
  private saveTimer = 0;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  /** Folders made on this board this session: shown even while empty, so
   *  there is somewhere to drop images into. */
  private keepEmpty = new Set<string>();
  /** Paths this computer just created by moving, copying or renaming: not
   *  "new" to the person who did it, so they get no unread dot. */
  private expected = new Set<string>();
  private reloading: Promise<void> | null = null;
  private reloadAgain = false;
  onBoard: (board: Board, keepCamera: boolean) => void = () => {};
  onNotice: (text: string, undo?: () => void) => void = () => {};
  /** Ask the person before anything changes on disk. Resolves to null on cancel. */
  ask: (q: { title: string; body?: string; confirm: string; input?: string; select?: number }) => Promise<string | null> = async () => "yes";

  constructor(private backend: Backend, readonly root: string, payload: BoardPayload) {
    this.own = payload.own;
    this.clock = Math.max(payload.layout.clock, payload.own.clock);
    this.people = payload.layout.people;
    this.missing = Object.keys(payload.layout.missing).length;
    this.board = buildBoard(payload.scan, payload.layout, this.readSeen(), undefined, this.keepEmpty);
    this.markSeen();
    this.persistUnplaced();
  }

  private readSeen(): Set<string> | null {
    try {
      const raw = localStorage.getItem(SEEN_KEY(this.root));
      return raw ? new Set(JSON.parse(raw) as string[]) : null;
    } catch {
      return null;
    }
  }

  /** Remember what this computer has seen, so the next open can mark new files. */
  private markSeen() {
    try {
      localStorage.setItem(SEEN_KEY(this.root), JSON.stringify([...this.board.items.keys()]));
    } catch {
      /* storage full or blocked: new-file dots just won't show */
    }
  }

  /** Images placed for the first time in free groups, and groups given a
   *  place on the canvas, get records so teammates see the same board. */
  private persistUnplaced() {
    const items = [...this.board.items.values()].filter((it) => it.autoPlaced);
    const groups = [...this.board.groups.values()].filter((g) => g.autoPlaced);
    for (const it of items) it.autoPlaced = false;
    for (const g of groups) g.autoPlaced = false;
    if (items.length || groups.length) this.write(items, groups);
  }

  // ---------- saving ----------

  private stamp<T>(rec: T): Stamped<T> {
    this.clock += 1;
    return { ...rec, t: this.clock, by: this.own.device };
  }

  write(items: Iterable<ItemNode>, groups: Iterable<GroupNode>) {
    for (const it of items) this.own.items[it.path] = this.stamp<ItemRec>(itemRec(it));
    for (const g of groups) this.own.groups[g.path] = this.stamp<GroupRec>(groupRec(g));
    this.scheduleSave();
  }

  private tombstone(path: string) {
    this.own.items[path] = this.stamp<ItemRec>({ gone: true });
  }

  private scheduleSave() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), 500);
  }

  async flush() {
    window.clearTimeout(this.saveTimer);
    this.own.clock = this.clock;
    try {
      await this.backend.saveLayout(this.own);
    } catch (e) {
      this.onNotice(`Couldn't save the layout. ${String(e)}`);
    }
  }

  // ---------- edits and undo ----------

  edit(change: Change, label = "Edit") {
    this.persistUnplaced();
    const persist = (s: Snapshot) => {
      applySnapshot(this.board, s);
      this.write(s.items.keys(), s.groups.keys());
      this.onBoard(this.board, true);
    };
    this.write(change.after.items.keys(), change.after.groups.keys());
    this.push({ label, undo: () => persist(change.before), redo: () => persist(change.after) });
  }

  private push(entry: UndoEntry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  async undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    if ((await e.undo()) === false) this.undoStack.push(e);
    else this.redoStack.push(e);
  }

  async redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    if ((await e.redo()) === false) this.redoStack.push(e);
    else this.undoStack.push(e);
  }

  // ---------- files on disk ----------

  /** Move (or copy, with Alt) files into another folder's group. Their size,
   *  rotation and flip carry over; they land where they were dropped.
   *  Returns false if nothing moved (cancelled or failed). A redo passes
   *  `record: false` because its undo entry already exists. */
  async moveFiles(items: ItemNode[], to: GroupNode, copy: boolean, dropAt: { x: number; y: number }, record = true, confirmed = false): Promise<boolean> {
    if (!items.length) return false;
    const what = items.length === 1 ? `“${items[0].img.name}”` : `${items.length.toLocaleString()} files`;
    const where = to.name || "the board folder";
    const sure = confirmed || await this.ask({
      title: `${copy ? "Copy" : "Move"} ${what} to “${where}”?`,
      body: copy
        ? `This makes ${items.length === 1 ? "a copy of the file" : "copies of the files"} in ${to.path || "the board folder"} on disk.`
        : `This moves ${items.length === 1 ? "the file" : "the files"} on disk, into ${to.path || "the board folder"}. Everyone who shares this folder will see the change. You can undo it.`,
      confirm: copy ? "Copy" : "Move"
    });
    if (!sure) return false;
    const done: { from: string; to: string; fromFolder: string; rec: ItemRec }[] = [];
    const anchor = items[0];
    for (const it of items) {
      try {
        const dest = await this.backend.moveImage(it.path, to.path, copy);
        const rec: ItemRec = {
          ...itemRec(it),
          x: dropAt.x - to.x + (it.wx - anchor.wx) - anchor.w / 2,
          y: dropAt.y - to.y + (it.wy - anchor.wy) - anchor.w / anchor.aspect / 2
        };
        done.push({ from: it.path, to: dest, fromFolder: it.group.path, rec });
        this.expected.add(dest);
      } catch (e) {
        this.onNotice(`Couldn't ${copy ? "copy" : "move"} ${it.img.name}. ${String(e)}`);
      }
    }
    if (!done.length) return false;
    // Placing files by hand makes the target hold its images where they are,
    // and fixes every group's place so nothing shifts on the reload.
    pinAll(this.board);
    this.persistUnplaced();
    if (freeze(to)) {
      this.write([], [to]);
      for (const it of to.items) this.own.items[it.path] = this.stamp<ItemRec>(itemRec(it));
    }
    for (const d of done) {
      if (!copy) this.tombstone(d.from);
      this.own.items[d.to] = this.stamp<ItemRec>(d.rec);
    }
    await this.flush();
    await this.reload(true);
    const verb = copy ? "Copied" : "Moved";
    const undo = async () => {
      if (!copy) {
        const back = await this.ask({
          title: `Move ${done.length === 1 ? `“${items[0].img.name}”` : `${done.length.toLocaleString()} files`} back?`,
          body: `This moves ${done.length === 1 ? "the file" : "the files"} on disk back to where ${done.length === 1 ? "it was" : "they were"}.`,
          confirm: "Move back"
        });
        if (!back) return false;
      }
      for (const d of done) {
        if (copy) continue; // copies are left on disk; undo only forgets the layout
        try {
          const back = await this.backend.moveImage(d.to, d.fromFolder, false);
          this.expected.add(back);
          this.tombstone(d.to);
          this.own.items[back] = this.stamp<ItemRec>({ ...d.rec, moved: true, x: undefined, y: undefined });
        } catch (e) {
          this.onNotice(`Couldn't move ${d.to} back. ${String(e)}`);
        }
      }
      await this.flush();
      await this.reload(true);
    };
    const redo = () =>
      this.moveFiles(done.map((d) => this.board.items.get(d.from)).filter((x): x is ItemNode => !!x), to, copy, dropAt, false);
    const summary = `${verb} ${done.length === 1 ? items[0].img.name : `${done.length} files`} to ${to.name || "the board folder"}.`;
    if (copy) {
      // Undo would have to delete the copies, which Locus never does on its own.
      this.onNotice(summary);
      return true;
    }
    if (record) this.push({ label: verb, undo, redo });
    this.onNotice(summary, () => void this.undo());
    return true;
  }

  /** Files dropped in from outside: copied into the folder they were dropped
   *  on (the board folder on empty canvas), laid out in a row from the drop
   *  point. Asks first; the originals are left where they were. */
  async importDropped(sources: string[], to: { path: string; name: string }, at: { x: number; y: number }) {
    const n = sources.length;
    const where = to.name || "the board folder";
    const sure = await this.ask({
      title: `Copy ${n === 1 ? `“${sources[0].split(/[\\/]/).pop()}”` : `${n.toLocaleString()} files`} into “${where}”?`,
      body: `This makes ${n === 1 ? "a copy of the file" : "copies of the files"} in ${to.path || "the board folder"} on disk. The originals stay where they are.`,
      confirm: "Copy"
    });
    if (!sure) return;
    let added: string[];
    try {
      added = await this.backend.importFiles(sources, to.path);
    } catch (e) {
      this.onNotice(`Couldn't copy the files. ${String(e)}`);
      return;
    }
    if (!added.length) {
      this.onNotice("Nothing was copied: folders and hidden files are skipped.");
      return;
    }
    const g = this.board.groups.get(to.path);
    pinAll(this.board);
    this.persistUnplaced();
    if (g) {
      if (freeze(g)) {
        this.write([], [g]);
        for (const it of g.items) this.own.items[it.path] = this.stamp<ItemRec>(itemRec(it));
      }
      let x = at.x - g.x - ROW_H / 2;
      for (const p of added) {
        this.expected.add(p);
        this.own.items[p] = this.stamp<ItemRec>({ x, y: at.y - g.y - ROW_H / 2, w: ROW_H, name: p.split("/").pop() });
        x += ROW_H + GAP;
      }
    } else {
      for (const p of added) this.expected.add(p);
    }
    await this.flush();
    await this.reload(true);
    this.onNotice(`Copied ${added.length === 1 ? added[0].split("/").pop() : `${added.length} files`} into ${where}.`);
  }

  async createFolder(parent: { path: string }, name: string): Promise<string | null> {
    try {
      const path = await this.backend.createFolder(parent.path, name);
      this.keepEmpty.add(path);
      await this.reload(true);
      return path;
    } catch (e) {
      this.onNotice(String(e));
      return null;
    }
  }

  /** Where files sent to a folder from the menu land: under what it holds. */
  belowContents(to: GroupNode, first: ItemNode) {
    return { x: to.wx + to.pad + first.w / 2, y: to.wy + to.h + Math.max(to.gap, GAP) * 3 + first.w / first.aspect / 2 };
  }

  /** Make a folder next to the selection's folder and move the selection
   *  into it, keeping where everything sits on the canvas. One question
   *  covers both steps; undo moves the files back. */
  async groupIntoNewFolder(items: ItemNode[]) {
    if (!items.length) return;
    const parent = items[0].group;
    const name = await this.ask({
      title: `Put ${items.length === 1 ? `“${items[0].img.name}”` : `${items.length.toLocaleString()} files`} in a new folder`,
      body: `This makes a folder inside ${parent.path || "the board folder"} and moves ${items.length === 1 ? "the file" : "the files"} into it on disk. You can undo the move.`,
      input: "New folder",
      confirm: "Create and move"
    });
    if (!name) return;
    const left = Math.min(...items.map((it) => it.minX));
    const top = Math.min(...items.map((it) => it.minY));
    const anchor = items[0];
    const at = { x: anchor.wx + anchor.ww / 2, y: anchor.wy + anchor.wh / 2 };
    const paths = items.map((it) => it.path);
    const path = await this.createFolder(parent, name);
    const to = path ? this.board.groups.get(path) : null;
    if (!to) return;
    // The new group starts where the selection was.
    pinAll(this.board);
    to.x = left;
    to.y = top;
    to.hasRec = true;
    layoutBoard(this.board);
    this.write([], [to]);
    const fresh = paths.map((p) => this.board.items.get(p)).filter((x): x is ItemNode => !!x);
    await this.moveFiles(fresh, to, false, at, true, true);
  }

  // ---------- renaming ----------

  async renameFile(it: ItemNode) {
    const dot = it.img.name.lastIndexOf(".");
    const name = await this.ask({
      title: `Rename “${it.img.name}”`,
      body: "This renames the file on disk. Everyone who shares this folder will see the change.",
      input: it.img.name,
      select: dot > 0 ? dot : undefined,
      confirm: "Rename"
    });
    if (name && name !== it.img.name) await this.renameRecorded(it.path, name, false);
  }

  async renameFolder(g: GroupNode) {
    if (!g.path) return;
    const name = await this.ask({
      title: `Rename the folder “${g.name}”`,
      body: "This renames the folder on disk. Everyone who shares this folder will see the change.",
      input: g.name,
      confirm: "Rename"
    });
    if (name && name !== g.name) await this.renameRecorded(g.path, name, true);
  }

  private async renameRecorded(from: string, name: string, folder: boolean) {
    const oldName = from.split("/").pop()!;
    const to = await this.rename(from, name, folder);
    if (!to) return;
    const undo = async () => {
      const back = await this.ask({ title: `Rename “${name}” back to “${oldName}”?`, body: "This renames it on disk again.", confirm: "Rename back" });
      if (!back) return false;
      return (await this.rename(to, oldName, folder)) !== null;
    };
    const redo = async () => (await this.rename(from, name, folder)) !== null;
    this.push({ label: "Rename", undo, redo });
    this.onNotice(`Renamed ${oldName} to ${name}.`, () => void this.undo());
  }

  /** Rename on disk and carry every layout record along, so nothing moves. */
  private async rename(from: string, name: string, folder: boolean): Promise<string | null> {
    let to: string;
    try {
      to = await this.backend.renamePath(from, name);
    } catch (e) {
      this.onNotice(`Couldn't rename ${from.split("/").pop()}. ${String(e)}`);
      return null;
    }
    const swap = (p: string) => (p === from ? to : folder && p.startsWith(`${from}/`) ? to + p.slice(from.length) : null);
    pinAll(this.board);
    this.persistUnplaced();
    for (const it of this.board.items.values()) {
      const next = swap(it.path);
      if (!next) continue;
      this.tombstone(it.path);
      this.expected.add(next);
      this.own.items[next] = this.stamp<ItemRec>({ ...itemRec(it), name: next.split("/").pop() });
    }
    if (folder) {
      for (const g of this.board.groups.values()) {
        const next = swap(g.path);
        if (next) this.own.groups[next] = this.stamp<GroupRec>(groupRec(g));
      }
      for (const p of [...this.keepEmpty]) {
        const next = swap(p);
        if (next) {
          this.keepEmpty.delete(p);
          this.keepEmpty.add(next);
        }
      }
    }
    await this.flush();
    await this.reload(true);
    return to;
  }

  /** Rescan the disk and merge everyone's layout again. Calls that arrive
   *  while one is running (the file watcher firing after our own move, say)
   *  are folded into one more rescan after it, never run side by side. */
  async reload(keepCamera: boolean): Promise<void> {
    if (this.reloading) {
      this.reloadAgain = true;
      return this.reloading;
    }
    this.reloading = (async () => {
      try {
        do {
          this.reloadAgain = false;
          try {
            await this.reloadOnce(keepCamera);
          } catch (e) {
            this.onNotice(`Couldn't rescan the folder. ${String(e)}`);
          }
        } while (this.reloadAgain);
      } finally {
        this.reloading = null;
      }
    })();
    return this.reloading;
  }

  private async reloadOnce(keepCamera: boolean) {
    await this.flush();
    const payload = await this.backend.rescan();
    this.clock = Math.max(this.clock, payload.layout.clock);
    this.people = payload.layout.people;
    this.missing = Object.keys(payload.layout.missing).length;
    // Keep this device's unsaved view of its own document.
    this.own = { ...payload.own, items: { ...payload.own.items, ...this.own.items }, groups: { ...payload.own.groups, ...this.own.groups } };
    const seen = new Set([...this.board.items.keys(), ...this.expected]);
    this.expected.clear();
    const prev = this.board;
    this.board = buildBoard(payload.scan, payload.layout, seen, prev, this.keepEmpty);
    // New-file dots that were showing stay until the board is reopened.
    for (const it of this.board.items.values()) if (prev.items.get(it.path)?.isNew) it.isNew = true;
    layoutBoard(this.board);
    this.markSeen();
    this.persistUnplaced();
    this.onBoard(this.board, keepCamera);
  }
}
