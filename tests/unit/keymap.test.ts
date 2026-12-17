import { describe, expect, it, beforeEach } from "vitest";
import { COMMANDS, comboOf, commandFor, freedDefault, keysFor, menuKeys, resetKeys, setKeys, showCombo } from "../../src/lib/keymap";
import { DEFAULT_SPACING, imageGap } from "../../src/lib/spacing";

const ev = (key: string, code: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("keymap", () => {
  beforeEach(() => resetKeys());

  it("reads key presses as combos", () => {
    expect(comboOf(ev("m", "KeyM"))).toBe("M");
    expect(comboOf(ev("R", "KeyR", { shiftKey: true }))).toBe("Shift+R");
    // ⌥ changes e.key on a Mac; the physical key counts.
    expect(comboOf(ev("˜", "KeyN", { metaKey: true, altKey: true }))).toBe("Mod+Alt+N");
    expect(comboOf(ev("?", "Slash", { shiftKey: true }))).toBe("?");
    expect(comboOf(ev("+", "Equal", { ctrlKey: true, shiftKey: true }))).toBe("Mod+=");
    expect(comboOf(ev("ArrowLeft", "ArrowLeft", { metaKey: true }))).toBe("Mod+ArrowLeft");
    expect(comboOf(ev("Shift", "ShiftLeft", { shiftKey: true }))).toBeNull();
  });

  it("shows combos the platform's way", () => {
    expect(showCombo("Mod+Alt+N", true)).toBe("⌥⌘N");
    expect(showCombo("Mod+Alt+N", false)).toBe("Ctrl+Alt+N");
    expect(showCombo("Shift+R", true)).toBe("⇧R");
    expect(showCombo("Mod+=", false)).toBe("Ctrl+=");
    expect(showCombo("Backspace", true)).toBe("⌫");
  });

  it("has unique default keys", () => {
    const seen = new Map<string, string>();
    for (const d of COMMANDS) for (const k of d.keys) {
      expect(seen.get(k), `${k} is on ${seen.get(k)} and ${d.id}`).toBeUndefined();
      seen.set(k, d.id);
    }
    expect(commandFor("M")).toBe("move-to");
    expect(commandFor("Shift+R")).toBe("repeat");
    expect(commandFor("R")).toBe("reset-transform");
  });

  it("moves a key from one command to another, and back on reset", () => {
    const took = setKeys("flip-h", ["Shift+R"]);
    expect(took).toEqual(["repeat"]);
    expect(commandFor("Shift+R")).toBe("flip-h");
    expect(keysFor("repeat")).toEqual([]);
    // H was flip's default and now does nothing: it must not reach the old handler.
    expect(freedDefault("H")).toBe(true);
    resetKeys("flip-h");
    expect(commandFor("H")).toBe("flip-h");
    expect(commandFor("Shift+R")).toBe("repeat");
  });

  it("gives the menu bar only ⌘ keys it can show without stealing text keys", () => {
    setKeys("gray", ["Mod+Shift+Y"]);
    const m = menuKeys();
    expect(m.gray).toBe("CmdOrCtrl+Shift+Y");
    expect(m.undo).toBe("CmdOrCtrl+Z");
    expect(m["normalize-height"]).toBe("CmdOrCtrl+Alt+ArrowLeft");
    expect(m["push-left"]).toBeNull();
    expect(m["flip-h"]).toBeNull();
  });
});

describe("spacing", () => {
  it("scales the image gap with image height", () => {
    expect(imageGap([220, 220, 220], DEFAULT_SPACING)).toBe(10);
    expect(imageGap([110, 110], DEFAULT_SPACING)).toBe(5);
    expect(imageGap([10], DEFAULT_SPACING)).toBe(2);
    expect(imageGap([440], { ...DEFAULT_SPACING, scale: false, gap: 24 })).toBe(24);
    expect(imageGap([440], { ...DEFAULT_SPACING, gap: 0 })).toBe(0);
  });
});
