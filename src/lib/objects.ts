import type { LayoutDoc, ObjectRec, Stamped } from "../types";

// Board objects that aren't files: notes, virtual groups and saved views.
// They are shared like the layout (each computer writes them into its own
// file in `.locus/people/`, newest edit wins). This keeps the merged view
// of all of them and records this computer's edits.

export class BoardObjects {
  private all = new Map<string, Stamped<ObjectRec>>();
  onChange: () => void = () => {};

  constructor(
    private own: () => LayoutDoc,
    private stamp: <T>(rec: T) => Stamped<T>,
    private save: () => void
  ) {}

  /** Take the merged objects from a (re)load, keeping this computer's newer edits. */
  load(merged: Record<string, Stamped<ObjectRec>> | undefined) {
    const next = new Map(Object.entries(merged ?? {}));
    for (const [id, rec] of Object.entries(this.own().objects ?? {})) {
      const cur = next.get(id);
      if (cur && (cur.t > rec.t || (cur.t === rec.t && cur.by > rec.by))) continue;
      if ("gone" in rec) next.delete(id);
      else next.set(id, rec as Stamped<ObjectRec>);
    }
    this.all = next;
    this.onChange();
  }

  get(id: string): ObjectRec | undefined {
    return this.all.get(id);
  }

  list<K extends ObjectRec["kind"]>(kind: K): [string, Extract<ObjectRec, { kind: K }>][] {
    return [...this.all].filter(([, r]) => r.kind === kind) as unknown as [string, Extract<ObjectRec, { kind: K }>][];
  }

  set(id: string, rec: ObjectRec) {
    const s = this.stamp(rec);
    (this.own().objects ??= {})[id] = s;
    this.all.set(id, s);
    this.save();
    this.onChange();
  }

  remove(id: string) {
    (this.own().objects ??= {})[id] = this.stamp({ gone: true as const });
    this.all.delete(id);
    this.save();
    this.onChange();
  }
}

let n = 0;
/** A new object id, unique across computers. */
export function newObjectId(prefix: string): string {
  n += 1;
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${n.toString(36)}${rand}`;
}
