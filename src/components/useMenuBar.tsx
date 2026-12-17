import { useState } from "react";
import type { Scene } from "../canvas/scene";
import type { ItemNode } from "../lib/board";
import { isFile, sourceOf, sourcesOf } from "../lib/board.js";
import { type AlignEdge, type PushDir, alignItems, distribute, pushItems, pushKey } from "../lib/arrange.js";
import { FOLDER_STYLES, type FolderStyle } from "../lib/prefs.js";
import { type MenuActions, bringToFront, resetSize, sendToBack } from "./menus.js";
import { Shortcuts } from "./Shortcuts.js";

// The menu bar's commands that act on the selection (Image and Arrange
// menus, plus a few in File, Edit and View), the same things the right-click
// menus offer, and the Keyboard Shortcuts sheet (Help menu, or ?).

const turn = (r: number) => ((r % 360) + 540) % 360 - 180;
const OPACITY: Record<string, number> = { "opacity-100": 1, "opacity-75": 0.75, "opacity-50": 0.5, "opacity-25": 0.25 };
const ALIGN: Record<string, AlignEdge> = {
  "align-left": "left", "align-hcenter": "hcenter", "align-right": "right",
  "align-top": "top", "align-vcenter": "vcenter", "align-bottom": "bottom"
};

interface Deps {
  mac: boolean;
  scene(): Scene | null;
  actions(): MenuActions;
  notify(text: string): void;
  setFolderStyle(s: FolderStyle): void;
  closeBoard(): void;
}

export function useMenuBar(d: Deps) {
  const [sheet, setSheet] = useState(false);

  /** A menu command. True if it was one of these. */
  const command = (cmd: string): boolean => {
    if (cmd === "shortcuts") return setSheet((v) => !v), true;
    if (cmd === "close-board") return d.closeBoard(), true;
    if (cmd.startsWith("folder-style-")) {
      const s = cmd.slice("folder-style-".length);
      if ((FOLDER_STYLES as readonly string[]).includes(s)) d.setFolderStyle(s as FolderStyle);
      return true;
    }
    const scene = d.scene();
    if (!scene) return false;
    const a = d.actions();
    const items = [...scene.selection];
    const pics = items.filter((it) => !isFile(it));
    const one = items[0] as ItemNode | undefined;
    const need = (n: number, what = "images") => {
      if (items.length >= n) return true;
      d.notify(n > 1 ? `Select at least ${n} ${what} first.` : `Select ${what === "images" ? "an image" : what} first.`);
      return false;
    };
    const t = (fn: (xs: ItemNode[]) => void) => need(1) && a.transform(fn);
    const zoom = (f: number) => scene.zoomAt(scene.renderer.width / 2, scene.renderer.height / 2, f);
    if (cmd in OPACITY) return need(1) && a.setOpacity(OPACITY[cmd], pics), true;
    if (cmd in ALIGN) return need(2) && a.transform((xs) => alignItems(xs, ALIGN[cmd])), true;
    if (cmd.startsWith("push-")) return need(1) && a.transform((xs) => pushItems(xs, cmd.slice(5) as PushDir)), true;
    switch (cmd) {
      case "rotate-right": t((xs) => xs.forEach((it) => (it.rot = turn(it.rot + 90)))); return true;
      case "rotate-left": t((xs) => xs.forEach((it) => (it.rot = turn(it.rot - 90)))); return true;
      case "flip-h": t((xs) => xs.forEach((it) => (it.fx = !it.fx))); return true;
      case "flip-v": t((xs) => xs.forEach((it) => (it.fy = !it.fy))); return true;
      case "reset-transform": t((xs) => xs.forEach((it) => { it.rot = 0; it.fx = false; it.fy = false; })); return true;
      case "reset-size": t(resetSize); return true;
      case "bring-front": t((xs) => bringToFront(a.board, xs)); return true;
      case "send-back": t((xs) => sendToBack(a.board, xs)); return true;
      case "distribute-x": if (need(3)) a.transform((xs) => distribute(xs, "x")); return true;
      case "distribute-y": if (need(3)) a.transform((xs) => distribute(xs, "y")); return true;
      case "tidy-rows": if (need(2)) a.arrange(); return true;
      case "caption": if (need(1)) a.caption(one!); return true;
      case "view-full":
        if (need(1, "an image or file")) isFile(one!) ? a.openFile(one!) : a.view(one!);
        return true;
      case "open-default": if (need(1, "an image or file")) a.openFile(one!); return true;
      case "zoom-selection": items.length ? a.fitItems(items) : a.fitBoard(); return true;
      case "zoom-in": zoom(1.25); return true;
      case "zoom-out": zoom(0.8); return true;
      case "select-none": a.select([]); return true;
      case "select-folder": if (need(1, "an image in the folder")) a.select(one!.group.items); return true;
      case "reveal-selection": a.reveal(one ? sourceOf(a.board, one).path : ""); return true;
      case "copy-link": a.copyLink(""); return true;
      case "copy-path": {
        const files = sourcesOf(a.board, items);
        const paths = files.length ? files.map((it) => a.fullPath(it.path)) : [a.fullPath("")];
        a.copyText(paths.join("\n"), paths.length === 1 ? "Path" : "Paths");
        return true;
      }
      case "rename": {
        const files = sourcesOf(a.board, items);
        if (files.length === 1) a.renameFile(files[0]);
        else d.notify(files.length ? "Select one image or file to rename." : "Select an image or file to rename. Rename a folder from the sidebar (double-click it).");
        return true;
      }
      case "into-new-folder": if (need(1, "an image or file")) a.intoNewFolder(sourcesOf(a.board, items)); return true;
    }
    return false;
  };

  /** Keys (not while typing). True if handled. */
  const key = (e: KeyboardEvent): boolean => {
    const scene = d.scene;
    const mod = e.metaKey || e.ctrlKey;
    let cmd: string | null = null;
    const push = mod && !e.shiftKey && !e.altKey ? pushKey(e.key) : null;
    // PureRef's align keys: push the selection against that side.
    if (push) cmd = scene()?.selection.size ? `push-${push}` : null;
    else if ((!mod && e.key === "?") || (mod && e.key === "/")) cmd = "shortcuts";
    // The menu bar's ⌘= and ⌘−; plain = and − zoom too (BoardScreen).
    else if (mod && !e.altKey && (e.key === "=" || e.key === "+")) cmd = "zoom-in";
    else if (mod && !e.altKey && e.key === "-") cmd = "zoom-out";
    else if (sheet && e.key === "Escape") cmd = "shortcuts";
    if (!cmd) return false;
    e.preventDefault();
    return command(cmd);
  };

  const overlay = sheet ? <Shortcuts mac={d.mac} onClose={() => setSheet(false)} /> : null;
  return { command, key, overlay, open: sheet };
}
