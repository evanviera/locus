// The window as a floating reference: always on top of other apps, and a
// compact borderless mode with no toolbar or sidebar that can be made very
// small. These are personal view settings (this computer only), never part
// of the shared board. In the browser build they only change the page.

const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** The normal smallest window (tauri.conf.json), and the compact one. */
const NORMAL_MIN = { w: 900, h: 600 };
const COMPACT_MIN = { w: 120, h: 90 };

async function win() {
  if (!isTauri) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export async function setAlwaysOnTop(on: boolean) {
  await (await win())?.setAlwaysOnTop(on);
}

/** Size before going compact, to come back to. */
let normalSize: { w: number; h: number } | null = null;

export async function setCompact(on: boolean) {
  const w = await win();
  if (!w) return;
  const { LogicalSize } = await import("@tauri-apps/api/dpi");
  if (on) {
    const scale = await w.scaleFactor();
    const inner = (await w.innerSize()).toLogical(scale);
    normalSize = { w: inner.width, h: inner.height };
    await w.setMinSize(new LogicalSize(COMPACT_MIN.w, COMPACT_MIN.h));
    await w.setDecorations(false);
  } else {
    await w.setDecorations(true);
    await w.setMinSize(new LogicalSize(NORMAL_MIN.w, NORMAL_MIN.h));
    const back = normalSize ?? NORMAL_MIN;
    await w.setSize(new LogicalSize(Math.max(back.w, NORMAL_MIN.w), Math.max(back.h, NORMAL_MIN.h)));
  }
}

/** Shape the window around a region of the board: same aspect, about the
 *  same area as now, within sensible limits. Returns false in the browser. */
export async function fitWindowTo(aspect: number, compact: boolean): Promise<boolean> {
  const w = await win();
  if (!w || !Number.isFinite(aspect) || aspect <= 0) return false;
  const { LogicalSize } = await import("@tauri-apps/api/dpi");
  const scale = await w.scaleFactor();
  const inner = (await w.innerSize()).toLogical(scale);
  const area = inner.width * inner.height;
  const min = compact ? COMPACT_MIN : NORMAL_MIN;
  const maxW = Math.max(min.w, (window.screen?.availWidth ?? 1600) * 0.9);
  const maxH = Math.max(min.h, (window.screen?.availHeight ?? 1000) * 0.9);
  let width = Math.sqrt(area * aspect);
  let height = width / aspect;
  const shrink = Math.min(1, maxW / width, maxH / height);
  width = Math.max(min.w, width * shrink);
  height = Math.max(min.h, height * shrink);
  await w.setSize(new LogicalSize(Math.round(width), Math.round(height)));
  return true;
}

/** Drag the borderless window from a pointer press. */
export async function startWindowDrag() {
  await (await win())?.startDragging();
}
