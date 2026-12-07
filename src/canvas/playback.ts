import type { Board, ItemNode } from "../lib/board";
import type { Camera } from "./renderer";

// GIFs and videos play in place. The canvas keeps drawing their still
// preview; on top of it, a few that are big enough on screen and not covered
// by another picture get a live <img> or <video> that follows the camera,
// with the same crop, flip, rotation, opacity and grayscale. Videos are muted
// and loop. Online-only files never play (that would download them).

/** Most pictures playing at once. */
export const MAX_PLAYING = 8;
/** Smallest on-screen size (css px, longest side) worth playing. */
export const MIN_PLAY_PX = 64;

export interface PlayHost {
  board(): Board | null;
  grayAll(): boolean;
  /** Where the browser can read the file, or null if it can't. */
  url(path: string): Promise<string | null>;
}

interface Player {
  it: ItemNode;
  wrap: HTMLDivElement;
  media: HTMLImageElement | HTMLVideoElement;
}

const overlaps = (a: ItemNode, b: ItemNode) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

/** Which items play: on screen, big enough, local, not covered by a later
 *  (higher) picture; biggest first, at most `max`. */
export function choosePlaying(board: Board, cam: Camera, view: { w: number; h: number }, max = MAX_PLAYING): ItemNode[] {
  const vx1 = cam.x + view.w / cam.zoom;
  const vy1 = cam.y + view.h / cam.zoom;
  const open: ItemNode[] = [];
  const covered = new Set<ItemNode>();
  for (const it of board.drawItems) {
    if (it.minX > vx1 || it.minY > vy1 || it.maxX < cam.x || it.maxY < cam.y) continue;
    for (const c of open) if (!covered.has(c) && overlaps(c, it)) covered.add(c);
    if (it.kind !== "image" || !it.img.media || it.img.onlineOnly || it.opacity <= 0.02) continue;
    if (Math.max(it.ww, it.wh) * cam.zoom < MIN_PLAY_PX) continue;
    open.push(it);
  }
  return open
    .filter((c) => !covered.has(c))
    .sort((a, b) => b.ww * b.wh - a.ww * a.wh)
    .slice(0, max);
}

export class PlayLayer {
  private root: HTMLDivElement;
  private players = new Map<string, Player>();
  private urls = new Map<string, Promise<string | null>>();
  private lastPick = 0;
  private chosen: ItemNode[] = [];
  private later: ReturnType<typeof setTimeout> | null = null;
  private last: { cam: Camera; view: { w: number; h: number } } | null = null;
  /** Personal setting: play GIFs and videos at all. */
  enabled = true;

  constructor(overlay: HTMLElement, private host: PlayHost) {
    this.root = document.createElement("div");
    this.root.className = "players";
    this.root.setAttribute("aria-hidden", "true");
    // Under everything else in the overlay (labels, notes, marks, handles).
    overlay.insertBefore(this.root, overlay.firstChild);
  }

  dispose() {
    if (this.later) clearTimeout(this.later);
    for (const p of this.players.values()) this.stop(p);
    this.players.clear();
    this.root.remove();
  }

  /** Follow the camera (called after every frame). */
  draw(cam: Camera, view: { w: number; h: number }) {
    this.last = { cam: { ...cam }, view };
    const board = this.host.board();
    const now = performance.now();
    if (!board || !this.enabled) {
      this.chosen = [];
    } else if (now - this.lastPick > 120 || this.chosen.some((it) => board.items.get(it.key) !== it)) {
      this.lastPick = now;
      this.chosen = choosePlaying(board, cam, view);
    } else if (!this.later) {
      // Choose again once the camera settles.
      this.later = setTimeout(() => {
        this.later = null;
        this.lastPick = 0;
        if (this.last) this.draw(this.last.cam, this.last.view);
      }, 140);
    }
    const keep = new Set(this.chosen.map((it) => it.key));
    for (const [key, p] of this.players) {
      if (keep.has(key) && p.it === board?.items.get(key)) continue;
      this.stop(p);
      this.players.delete(key);
    }
    const gray = this.host.grayAll();
    for (const it of this.chosen) {
      const p = this.players.get(it.key) ?? this.start(it);
      this.place(p, cam, gray);
    }
  }

  private start(it: ItemNode): Player {
    const video = it.img.media === "video";
    const media = video ? document.createElement("video") : document.createElement("img");
    if (media instanceof HTMLVideoElement) {
      media.muted = true;
      media.loop = true;
      media.playsInline = true;
      media.autoplay = true;
      media.preload = "auto";
      media.addEventListener("loadeddata", () => media.classList.add("ready"), { once: true });
    } else {
      media.decoding = "async";
      media.addEventListener("load", () => media.classList.add("ready"), { once: true });
    }
    media.draggable = false;
    const wrap = document.createElement("div");
    wrap.className = "player";
    wrap.dataset.play = it.key;
    wrap.appendChild(media);
    this.root.appendChild(wrap);
    const p: Player = { it, wrap, media };
    let url = this.urls.get(it.path);
    if (!url) {
      url = this.host.url(it.path).catch(() => null);
      this.urls.set(it.path, url);
    }
    void url.then((src) => {
      if (!src || !wrap.isConnected) return;
      media.src = src;
      if (media instanceof HTMLVideoElement) void media.play().catch(() => {});
    });
    this.players.set(it.key, p);
    return p;
  }

  private stop(p: Player) {
    if (p.media instanceof HTMLVideoElement) {
      p.media.pause();
      p.media.removeAttribute("src");
      p.media.load();
    } else {
      p.media.removeAttribute("src");
    }
    p.wrap.remove();
  }

  private place(p: Player, cam: Camera, grayAll: boolean) {
    const { it, wrap, media } = p;
    const z = cam.zoom;
    const s = wrap.style;
    s.left = `${(it.wx - cam.x) * z}px`;
    s.top = `${(it.wy - cam.y) * z}px`;
    s.width = `${it.ww * z}px`;
    s.height = `${it.wh * z}px`;
    s.opacity = String(it.opacity);
    s.transform = `rotate(${it.rot}deg) scale(${it.fx ? -1 : 1}, ${it.fy ? -1 : 1})`;
    s.filter = it.gray || grayAll ? "grayscale(1)" : "";
    const c = it.crop ?? [0, 0, 1, 1];
    const cw = c[2] - c[0];
    const ch = c[3] - c[1];
    const m = media.style;
    m.width = `${100 / cw}%`;
    m.height = `${100 / ch}%`;
    m.left = `${(-c[0] / cw) * 100}%`;
    m.top = `${(-c[1] / ch) * 100}%`;
  }

  /** Turn playing on or off (a personal setting). */
  setEnabled(on: boolean) {
    this.enabled = on;
    this.lastPick = 0;
    if (this.last) this.draw(this.last.cam, this.last.view);
  }

  /** Items playing now (for tests). */
  get playing(): string[] {
    return [...this.players.keys()];
  }
}
