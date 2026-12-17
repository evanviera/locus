import type { Backend } from "../ipc";
import type { BoardPayload, GroupRec, InstanceRec, ItemRec, LayoutDoc, ObjectRec, Stamped } from "../types";
import { BoardObjects } from "./objects.js";
import { type Board, type GroupNode, type ItemNode, GAP, buildBoard, freeze, groupRec, instanceRec, itemRec, layoutBoard, pinAll, sourcesOf } from "./board.js";
import type { Change, Snapshot } from "../canvas/scene";
import { applySnapshot } from "../canvas/scene.js";
import { viewPrefs } from "./prefs.js";

// One open board: the model, this computer's own layout document (the only
// layout file it ever writes), saving, undo/redo and moving files on disk.

export interface UndoEntry {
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
  expected = new Set<string>();
  private reloading: Promise<void> | null = null;
  private reloadAgain = false;
  /** Notes, virtual groups and saved views. */
  readonly objects: BoardObjects;
  /** Folders folded to their name on this computer (personal). */
  readonly collapsed: Set<string>;
  onBoard: (board: Board, keepCamera: boolean) => void = () => {};
  onNotice: (text: string, undo?: () => void) => void = () => {};
  /** Ask the person before anything changes on disk. Resolves to null on cancel. */
  ask: (q: { title: string; body?: string; confirm: string; input?: string; select?: number }) => Promise<string | null> = async () => "yes";

  /** The board's stable id, for links ("" if it has none). */
  readonly boardId: string;

  constructor(readonly backend: Backend, readonly root: string, payload: BoardPayload) {
    this.boardId = payload.boardId ?? "";
    this.own = payload.own;
    this.clock = Math.max(payload.layout.clock, payload.own.clock);
    this.people = payload.layout.people;
    this.missing = Object.keys(payload.layout.missing).length;
    this.collapsed = viewPrefs.collapsed(root);
    this.board = buildBoard(payload.scan, payload.layout, this.readSeen(), undefined, this.keepEmpty, this.collapsed);
    this.objects = new BoardObjects(() => this.own, (r) => this.stamp(r), () => this.scheduleSave());
    this.objects.load(payload.layout.objects);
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
      localStorage.setItem(SEEN_KEY(this.root), JSON.stringify([...this.board.items.values()].filter((it) => !it.inst).map((it) => it.path)));
    } catch {
      /* storage full or blocked: new-file dots just won't show */
    }
  }

  /** Images placed for the first time in free groups, and groups given a
   *  place on the canvas, get records so teammates see the same board. */
  persistUnplaced() {
    const items = [...this.board.items.values()].filter((it) => it.autoPlaced);
    const groups = [...this.board.groups.values()].filter((g) => g.autoPlaced);
    for (const it of items) it.autoPlaced = false;
    for (const g of groups) g.autoPlaced = false;
    if (items.length || groups.length) this.write(items, groups);
  }

  // ---------- saving ----------

  stamp<T>(rec: T): Stamped<T> {
    this.clock += 1;
    return { ...rec, t: this.clock, by: this.own.device };
  }

  write(items: Iterable<ItemNode>, groups: Iterable<GroupNode>) {
    for (const it of items) {
      if (it.inst) this.instances()[it.inst] = this.stamp<InstanceRec>(instanceRec(it));
      else this.own.items[it.path] = this.stamp<ItemRec>(itemRec(it));
    }
    for (const g of groups) this.own.groups[g.path] = this.stamp<GroupRec>(groupRec(g));
    this.scheduleSave();
  }

  private tombstone(path: string) {
    this.own.items[path] = this.stamp<ItemRec>({ gone: true });
  }

  /** This computer's instance records (created on first use). */
  instances(): Record<string, Stamped<InstanceRec>> {
    this.own.instances ??= {};
    return this.own.instances;
  }

  /** Take an instance off the board for good (its file stays). */
  forgetInstance(id: string) {
    this.instances()[id] = this.stamp<InstanceRec>({ gone: true });
    this.scheduleSave();
  }

  /** Point the instances of a file at its new path after a move or rename.
   *  `moved`: it went to another folder, so they get a fresh place there. */
  private retarget(from: string, to: string, moved: boolean) {
    for (const node of this.board.instances.get(from) ?? []) {
      const rec: InstanceRec = { ...instanceRec(node), src: to, name: to.split("/").pop() };
      if (moved) Object.assign(rec, { moved: true, x: undefined, y: undefined });
      this.instances()[node.inst!] = this.stamp<InstanceRec>(rec);
    }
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

  /** Fold folders to their names, or open them again (this computer only). */
  setCollapsed(paths: string[], on: boolean) {
    for (const p of paths) {
      const g = this.board.groups.get(p);
      if (!g || (!g.items.length && !g.children.length)) continue;
      if (on) this.collapsed.add(p);
      else this.collapsed.delete(p);
      g.collapsed = on;
    }
    viewPrefs.setCollapsed(this.root, this.collapsed);
    // Folding a folder is personal: hold every other folder where it is.
    pinAll(this.board);
    this.persistUnplaced();
    layoutBoard(this.board);
    this.onBoard(this.board, true);
  }

  /** Add, change or remove (null) notes, virtual groups or saved views, as one undoable step. */
  setObjects(changes: [string, ObjectRec | null][], label = "Edit") {
    if (!changes.length) return;
    const before = changes.map(([id]) => [id, this.objects.get(id) ?? null] as [string, ObjectRec | null]);
    const apply = (list: [string, ObjectRec | null][]) => {
      for (const [id, r] of list) {
        if (r) this.objects.set(id, r);
        else if (this.objects.get(id)) this.objects.remove(id);
      }
    };
    apply(changes);
    this.push({ label, undo: () => apply(before), redo: () => apply(changes) });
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

  push(entry: UndoEntry) {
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
  async moveFiles(picked: ItemNode[], to: GroupNode, copy: boolean, dropAt: { x: number; y: number }, record = true, confirmed = false): Promise<boolean> {
    // Disk operations act on files: an instance stands for its file.
    const items = sourcesOf(this.board, picked);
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
      this.write(to.items, []);
    }
    for (const d of done) {
      if (!copy) {
        this.tombstone(d.from);
        this.retarget(d.from, d.to, true);
      }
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
          this.retarget(d.to, back, true);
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

  /** Move the files behind these images to the system Trash, after asking.
   *  Locus can't take a file back out of the Trash, so this has no undo; the
   *  dialog says where to find them. Returns how many went. */
  async trashFiles(picked: ItemNode[]): Promise<number> {
    const items = sourcesOf(this.board, picked);
    if (!items.length) return 0;
    const one = items.length === 1;
    const sure = await this.ask({
      title: one ? `Move “${items[0].img.name}” to the Trash?` : `Move ${items.length.toLocaleString()} files to the Trash?`,
      body: `This deletes ${one ? "the file" : "the files"} from the board folder on disk, for everyone who shares it. You can get ${one ? "it" : "them"} back from the Trash, but not with Undo.`,
      confirm: "Move to Trash"
    });
    if (!sure) return 0;
    let gone: string[] = [];
    try {
      gone = await this.backend.trashFiles(items.map((it) => it.path));
    } catch (e) {
      this.onNotice(`Couldn't move ${one ? items[0].img.name : "the files"} to the Trash. ${String(e)}`);
      return 0;
    }
    for (const p of gone) {
      this.tombstone(p);
      // Duplicates of a file that's gone go with it.
      for (const node of this.board.instances.get(p) ?? []) if (node.inst) this.forgetInstance(node.inst);
    }
    await this.flush();
    await this.reload(true);
    if (gone.length < items.length) this.onNotice(`Moved ${gone.length} of ${items.length} files to the Trash. The rest were no longer on disk.`);
    else this.onNotice(`Moved ${one ? items[0].img.name : `${gone.length.toLocaleString()} files`} to the Trash.`);
    return gone.length;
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
    await this.carry(from, to, folder);
    return to;
  }

  /** Move a folder into another one on disk (asks first; undo moves it back).
   *  `at`, if given, is where its frame's top-left goes on the canvas. */
  async moveFolder(g: GroupNode, toParent: string, at?: { x: number; y: number }) {
    if (!g.path) return;
    const where = toParent ? `“${toParent.split("/").pop()}”` : "the board folder";
    const fromParent = g.path.includes("/") ? g.path.slice(0, g.path.lastIndexOf("/")) : "";
    const ok = await this.ask({
      title: `Move the folder “${g.name}” into ${where}?`,
      body: "This moves the folder and everything in it on disk. Everyone who shares this folder will see the change.",
      confirm: "Move"
    });
    if (!ok) return;
    const go = async (from: string, parent: string, place?: { x: number; y: number }) => {
      let to: string;
      try {
        to = await this.backend.moveFolder(from, parent);
      } catch (e) {
        this.onNotice(`Couldn't move ${from.split("/").pop()}. ${String(e)}`);
        return null;
      }
      await this.carry(from, to, true, place);
      return to;
    };
    const start = { x: g.wx, y: g.wy };
    const to = await go(g.path, toParent, at);
    if (!to) return;
    this.push({
      label: "Move folder",
      undo: async () => {
        const back = await this.ask({ title: `Move “${g.name}” back?`, body: "This moves the folder on disk again.", confirm: "Move back" });
        return back ? (await go(to, fromParent, start)) !== null : false;
      },
      redo: async () => (await go(g.path, toParent, at)) !== null
    });
    this.onNotice(`Moved ${g.name} into ${toParent ? toParent.split("/").pop() : "the board folder"}.`, () => void this.undo());
  }

  /** After a rename or move on disk: carry every layout record from `from` to
   *  `to`, so nothing moves on the canvas (or, with `place`, the moved
   *  folder's frame lands there). */
  private async carry(from: string, to: string, folder: boolean, place?: { x: number; y: number }) {
    const moved = this.board.groups.get(from);
    const shift = place && moved ? { dx: place.x - moved.wx, dy: place.y - moved.wy } : null;
    const swap = (p: string) => (p === from ? to : folder && p.startsWith(`${from}/`) ? to + p.slice(from.length) : null);
    pinAll(this.board);
    this.persistUnplaced();
    for (const it of this.board.items.values()) {
      const next = swap(it.path);
      if (!next || it.inst) continue;
      this.retarget(it.path, next, false);
      this.tombstone(it.path);
      this.expected.add(next);
      this.own.items[next] = this.stamp<ItemRec>({ ...itemRec(it), name: next.split("/").pop() });
    }
    if (folder) {
      for (const g of this.board.groups.values()) {
        const next = swap(g.path);
        if (!next) continue;
        const rec = groupRec(g);
        if (shift) {
          rec.x = Math.round(rec.x + shift.dx);
          rec.y = Math.round(rec.y + shift.dy);
        }
        this.own.groups[next] = this.stamp<GroupRec>(rec);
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
    // Keep this device's unsaved edits, and take newer ones another window
    // of this computer saved to the same file.
    this.own = {
      ...payload.own,
      items: newest(payload.own.items, this.own.items),
      groups: newest(payload.own.groups, this.own.groups),
      instances: newest(payload.own.instances ?? {}, this.own.instances ?? {}),
      objects: newest(payload.own.objects ?? {}, this.own.objects ?? {})
    };
    this.objects.load(payload.layout.objects);
    const seen = new Set([...this.board.items.keys(), ...this.expected]);
    this.expected.clear();
    const prev = this.board;
    this.board = buildBoard(payload.scan, payload.layout, seen, prev, this.keepEmpty, this.collapsed);
    // New-file dots that were showing stay until the board is reopened.
    for (const it of this.board.items.values()) if (prev.items.get(it.path)?.isNew) it.isNew = true;
    layoutBoard(this.board);
    this.markSeen();
    this.persistUnplaced();
    this.onBoard(this.board, keepCamera);
  }
}

/** Per key, the record with the later stamp (ties: the larger device id). */
function newest<T extends { t: number; by: string }>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out = { ...a };
  for (const [k, r] of Object.entries(b)) {
    const cur = out[k];
    if (!cur || r.t > cur.t || (r.t === cur.t && r.by >= cur.by)) out[k] = r;
  }
  return out;
}
