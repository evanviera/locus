// Every command that can have a keyboard shortcut, its default keys, and the
// person's own changes (Help › Keyboard Shortcuts, or right-click an item in a
// right-click menu). Personal: kept in localStorage, never in the board.
//
// A combo is written "Mod+Alt+Shift+K": Mod is ⌘ on a Mac and Ctrl elsewhere.
// Letters and digits are read by physical key (⌥ changes e.key on a Mac);
// punctuation is read as typed, so "?" is Shift+/ without the Shift.

export type Section = "Moving around" | "Images" | "Files" | "Arrange" | "Board" | "Window";
export const SECTIONS: Section[] = ["Moving around", "Images", "Files", "Arrange", "Board", "Window"];

export interface CommandDef {
  id: string;
  label: string;
  section: Section;
  keys: string[];
  /** Shift+R can do it again on a new selection. */
  repeat?: boolean;
  /** Works while typing in a text field too. */
  typing?: boolean;
}

const c = (section: Section, id: string, label: string, keys: string[] = [], more: Partial<CommandDef> = {}): CommandDef => ({ id, label, section, keys, ...more });
const R = { repeat: true };

export const COMMANDS: CommandDef[] = [
  c("Moving around", "zoom-in", "Zoom in", ["=", "Mod+="]),
  c("Moving around", "zoom-out", "Zoom out", ["-", "Mod+-"]),
  c("Moving around", "zoom-selection", "Fit the selection (or the board)", ["F"]),
  c("Moving around", "fit", "Fit the board", ["Mod+0"], { typing: true }),
  c("Moving around", "find", "Find by name", ["/", "Mod+F"], { typing: true }),
  c("Moving around", "select-all", "Select all", ["Mod+A"]),
  c("Moving around", "select-none", "Deselect all"),
  c("Moving around", "select-folder", "Select everything in the image's folder"),
  c("Images", "view-full", "View full size"),
  c("Images", "crop", "Crop", ["C"]),
  c("Images", "reset-crop", "Reset crop", [], R),
  c("Images", "gray", "Grayscale", ["G"], R),
  c("Images", "flip-h", "Flip horizontal", ["H"], R),
  c("Images", "flip-v", "Flip vertical", ["V"], R),
  c("Images", "rotate-right", "Rotate 90° right", [], R),
  c("Images", "rotate-left", "Rotate 90° left", [], R),
  c("Images", "reset-transform", "Reset rotation and flip", ["R"], R),
  c("Images", "reset-size", "Reset size", [], R),
  c("Images", "bring-front", "Bring to front", ["]"], R),
  c("Images", "send-back", "Send to back", ["["], R),
  c("Images", "lock", "Lock in place", ["L"], R),
  c("Images", "opacity-100", "Opacity 100%", [], R),
  c("Images", "opacity-75", "Opacity 75%", [], R),
  c("Images", "opacity-50", "Opacity 50%", [], R),
  c("Images", "opacity-25", "Opacity 25%", [], R),
  c("Images", "pick-color", "Pick a color", ["I"]),
  c("Images", "duplicate", "Duplicate on the canvas", ["Mod+D"], R),
  c("Images", "remove-instance", "Remove duplicate from the canvas", [], R),
  c("Images", "caption", "Add caption"),
  c("Files", "move-to", "Move to folder…", ["M"]),
  c("Files", "copy-to", "Copy to folder…"),
  c("Files", "into-new-folder", "Put in a new folder…"),
  c("Files", "rename", "Rename…"),
  c("Files", "delete", "Remove a duplicate, or move files to the Trash", ["Delete", "Backspace"]),
  c("Files", "open-default", "Open in default app"),
  c("Files", "reveal-selection", "Show in Finder"),
  c("Files", "copy-path", "Copy path"),
  c("Arrange", "arrange-optimal", "Arrange optimally", ["Mod+P"], R),
  c("Arrange", "arrange-name", "Arrange by name", ["Mod+Alt+N"], R),
  c("Arrange", "arrange-path", "Arrange by path", ["Mod+Alt+D"], R),
  c("Arrange", "arrange-order", "Arrange by order", ["Mod+Alt+O"], R),
  c("Arrange", "arrange-addition", "Arrange by addition", ["Mod+Alt+A"], R),
  c("Arrange", "arrange-random", "Arrange randomly", ["Mod+Alt+R"], R),
  c("Arrange", "normalize-height", "Normalize height", ["Mod+Alt+ArrowLeft"], R),
  c("Arrange", "normalize-width", "Normalize width", ["Mod+Alt+ArrowRight"], R),
  c("Arrange", "normalize-size", "Normalize size", ["Mod+Alt+ArrowUp"], R),
  c("Arrange", "normalize-area", "Normalize area", [], R),
  c("Arrange", "normalize-scale", "Normalize scale", ["Mod+Alt+ArrowDown"], R),
  c("Arrange", "push-left", "Push left", ["Mod+ArrowLeft"], R),
  c("Arrange", "push-right", "Push right", ["Mod+ArrowRight"], R),
  c("Arrange", "push-up", "Push up", ["Mod+ArrowUp"], R),
  c("Arrange", "push-down", "Push down", ["Mod+ArrowDown"], R),
  c("Arrange", "align-left", "Align left edges", [], R),
  c("Arrange", "align-hcenter", "Align centers", [], R),
  c("Arrange", "align-right", "Align right edges", [], R),
  c("Arrange", "align-top", "Align top edges", [], R),
  c("Arrange", "align-vcenter", "Align middles", [], R),
  c("Arrange", "align-bottom", "Align bottom edges", [], R),
  c("Arrange", "distribute-x", "Distribute horizontally", [], R),
  c("Arrange", "distribute-y", "Distribute vertically", [], R),
  c("Arrange", "tidy-rows", "Tidy the selection into rows", ["A"], R),
  c("Arrange", "group", "Group", ["Mod+G"], R),
  c("Arrange", "ungroup", "Ungroup", ["Mod+Shift+G"], R),
  c("Arrange", "arrange", "Arrange board…"),
  c("Arrange", "spacing", "Spacing…"),
  c("Board", "repeat", "Repeat the last action", ["Shift+R"]),
  c("Board", "undo", "Undo", ["Mod+Z"]),
  c("Board", "redo", "Redo", ["Mod+Shift+Z"]),
  c("Board", "draw", "Draw", ["D"]),
  c("Board", "add-note", "Add a note", ["N"]),
  c("Board", "play", "Play or pause GIFs and videos", ["K"]),
  c("Board", "gray-all", "Grayscale the whole canvas", ["Shift+G"]),
  c("Board", "lock-canvas", "Lock the canvas", ["Shift+L"]),
  c("Board", "new-folder", "New folder", ["Mod+Shift+N"]),
  c("Board", "save-view", "Save view…"),
  c("Board", "collapse-all", "Collapse all folders"),
  c("Board", "expand-all", "Expand all folders"),
  c("Board", "reload", "Rescan the folder", ["Mod+R"]),
  c("Board", "reveal-root", "Show the board folder", ["Mod+Shift+R"]),
  c("Board", "copy-link", "Copy board link"),
  c("Board", "import-pureref", "Import PureRef board…"),
  c("Board", "export-board", "Export board as PNG…"),
  c("Board", "export-selection", "Export selection as PNG…"),
  c("Window", "sidebar", "Show or hide the sidebar", ["Mod+\\"], { typing: true }),
  c("Window", "new-window", "New window", ["Mod+N"]),
  c("Window", "on-top", "Keep on top of other apps", ["Mod+Shift+T"]),
  c("Window", "compact", "Compact reference mode", ["Mod+Shift+M"]),
  c("Window", "fit-window", "Fit the window to the selection", ["Mod+Shift+F"]),
  c("Window", "boards", "Switch or rename boards", ["Mod+Shift+O"]),
  c("Window", "close-board", "Close board"),
  c("Window", "shortcuts", "Keyboard shortcuts", ["?", "Mod+/"]),
  c("Window", "preferences", "Preferences…", ["Mod+,"], { typing: true })
];

export const BY_ID = new Map(COMMANDS.map((d) => [d.id, d]));

/** Keys that aren't commands (they depend on where you are), listed in the sheet. */
export function fixedKeys(mac: boolean): [Section, string, string][] {
  const m = mac ? "⌘" : "Ctrl+";
  return [
    ["Moving around", "Space + drag", "Pan"],
    ["Moving around", mac ? "Scroll, pinch, ⌘ + scroll" : "Scroll, Ctrl + scroll", "Pan and zoom"],
    ["Moving around", "Double-click", "Zoom to an image; select everything in a folder"],
    ["Moving around", "Esc", "Back out: zoom, search, selection"],
    ["Moving around", `${m}1 – ${m}9`, "Saved views"],
    ["Images", "Enter", "View full size, or open a file"],
    ["Images", `${m}C`, "Copy the image"],
    ["Files", "Drag onto a folder", "Move files (hold ⌥ to copy)".replace("⌥", mac ? "⌥" : "Alt")],
    ["Board", "Double-click or F2", "Rename a folder in the sidebar"],
    ["Window", `${m}O`, "Open a folder"]
  ];
}

// ---- The person's changes ----

const STORE = "locus:keys";
type Overrides = Record<string, string[]>;

function load(): Overrides {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return v && typeof v === "object" ? (v as Overrides) : {};
  } catch {
    return {};
  }
}

let overrides: Overrides = load();
let reverse: Map<string, string> | null = null;
const listeners = new Set<() => void>();

function changed(save: boolean) {
  reverse = null;
  if (save) {
    try {
      localStorage.setItem(STORE, JSON.stringify(overrides));
    } catch {
      /* ignore */
    }
  }
  listeners.forEach((f) => f());
}

// Another window changed them.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORE) return;
    overrides = load();
    changed(false);
  });
}

export function onKeysChanged(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export const keysFor = (id: string): string[] => overrides[id] ?? BY_ID.get(id)?.keys ?? [];
export const isChanged = (id: string) => id in overrides;
export const anyChanged = () => Object.keys(overrides).length > 0;

/** The command a combo runs, if any. */
export function commandFor(combo: string): string | null {
  if (!reverse) {
    reverse = new Map();
    for (const d of COMMANDS) for (const k of keysFor(d.id)) if (!reverse.has(k)) reverse.set(k, d.id);
  }
  return reverse.get(combo) ?? null;
}

/** A default key the person moved away and didn't give to anything else:
 *  swallow it, so the old handler doesn't run behind their back. */
export function freedDefault(combo: string): boolean {
  return !commandFor(combo) && COMMANDS.some((d) => d.keys.includes(combo));
}

/** Give a command these keys. A key another command had moves here; returns
 *  those commands so the person can be told. */
export function setKeys(id: string, keys: string[]): string[] {
  const took: string[] = [];
  for (const d of COMMANDS) {
    if (d.id === id) continue;
    const mine = keysFor(d.id);
    const left = mine.filter((k) => !keys.includes(k));
    if (left.length !== mine.length) {
      took.push(d.id);
      put(d.id, left);
    }
  }
  put(id, [...new Set(keys)]);
  changed(true);
  return took;
}

function put(id: string, keys: string[]) {
  const def = BY_ID.get(id)?.keys ?? [];
  if (keys.length === def.length && keys.every((k, i) => k === def[i])) delete overrides[id];
  else overrides[id] = keys;
}

/** Back to the default keys (one command, or all). */
export function resetKeys(id?: string) {
  if (id) {
    const def = BY_ID.get(id)?.keys ?? [];
    delete overrides[id];
    // Its defaults may have been given away: take them back.
    for (const d of COMMANDS) {
      if (d.id === id) continue;
      const mine = keysFor(d.id);
      const left = mine.filter((k) => !def.includes(k));
      if (left.length !== mine.length) put(d.id, left);
    }
    reverse = null;
    // Commands that only lost keys (to this one, say) get back defaults nobody uses now.
    for (const d of COMMANDS) {
      const mine = keysFor(d.id);
      if (!isChanged(d.id) || !mine.every((k) => d.keys.includes(k))) continue;
      put(d.id, d.keys.filter((k) => mine.includes(k) || !commandFor(k)));
      reverse = null;
    }
  } else overrides = {};
  changed(true);
}

// ---- Reading and writing combos ----

const MODIFIERS = new Set(["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn", "OS", "Hyper", "Super", "AltGraph"]);
const isPunct = (k: string) => k.length === 1 && !/[A-Z0-9]/.test(k);

/** The combo a key press makes, or null for a modifier on its own. */
export function comboOf(e: KeyboardEvent): string | null {
  if (MODIFIERS.has(e.key)) return null;
  let k: string;
  if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  else if (e.key === " ") k = "Space";
  else if (e.key === "+") k = "=";
  else if (e.key.length === 1) k = e.key.toUpperCase();
  else k = e.key;
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey && !isPunct(k)) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}

const MAC_KEYS: Record<string, string> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Backspace: "⌫", Delete: "⌦", Enter: "↩", Escape: "Esc", Tab: "⇥", Space: "Space", "-": "−"
};
const PC_KEYS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc", "-": "−" };

/** How a combo reads: ⌥⌘N on a Mac, Ctrl+Alt+N elsewhere. */
export function showCombo(combo: string, mac: boolean): string {
  const parts = combo.split("+");
  // "Mod+=" splits into ["Mod", "="]; a bare "+" key never occurs (it reads as "=").
  const key = parts.pop() || "+";
  const has = (m: string) => parts.includes(m);
  if (mac) return `${has("Alt") ? "⌥" : ""}${has("Shift") ? "⇧" : ""}${has("Mod") ? "⌘" : ""}${MAC_KEYS[key] ?? key}`;
  return [has("Mod") && "Ctrl", has("Alt") && "Alt", has("Shift") && "Shift", PC_KEYS[key] ?? key].filter(Boolean).join("+");
}

/** The first key of a command, as it reads (for menus). */
export function hintFor(id: string, mac: boolean): string | undefined {
  const k = keysFor(id)[0];
  return k ? showCombo(k, mac) : undefined;
}

// Menu-bar keys would also fire while typing in the search box, so only ⌘/Ctrl
// combos go there, and not the ones text fields need.
const TEXT_KEYS = new Set(["A", "C", "V", "X", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Backspace", "Delete"]);

function native(combo: string): string | null {
  const parts = combo.split("+");
  const key = parts.pop() || "+";
  if (!parts.includes("Mod")) return null;
  if (TEXT_KEYS.has(key) && !parts.includes("Alt") && !parts.includes("Shift")) return null;
  return ["CmdOrCtrl", ...parts.filter((p) => p !== "Mod"), key].join("+");
}

/** Accelerators for the menu bar (id → key, or null for none). */
export function menuKeys(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const d of COMMANDS) out[d.id] = keysFor(d.id).map(native).find(Boolean) ?? null;
  return out;
}
