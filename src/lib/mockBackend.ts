import { type FolderProject, folderBase } from "./folders.js";
import type { Backend } from "../ipc";
import type { PurPlaced } from "./pureref";
import type { BoardPayload, Folder, ImageEntry, LayoutDoc, MergedLayout, Tier } from "../types";

// A generated pre-production folder tree, so the canvas can be developed and
// tested in a plain browser. `?n=3000` sets the image count; `?seed=` varies it.
// `?cloud=0.6` makes that share of images online-only: their size is unknown
// until they are "downloaded", which takes longer, like Google Drive.

const SECTIONS: Record<string, string[]> = {
  Characters: ["Heroes/Boy", "Heroes/Girl", "Sidekick", "Villain", "Crowd"],
  Environments: ["Forest", "Harbor town/Docks", "Harbor town/Market", "Interior"],
  Props: [],
  "Color keys": ["Act 1", "Act 2"],
  Storyboards: ["Seq 010", "Seq 020", "Seq 030"],
  Mood: []
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function buildTree(n: number, seed: number, media = false) {
  const rand = rng(seed);
  const folders: Folder[] = [{ path: "", name: "Pre-production", parent: null }];
  const leaves: string[] = [];
  for (const [section, subs] of Object.entries(SECTIONS)) {
    folders.push({ path: section, name: section, parent: "" });
    if (subs.length === 0) leaves.push(section);
    for (const sub of subs) {
      // "Heroes/Boy" adds "Heroes" once, then "Boy" inside it.
      let parent = section;
      for (const part of sub.split("/")) {
        const path = `${parent}/${part}`;
        if (!folders.some((f) => f.path === path)) folders.push({ path, name: part, parent });
        parent = path;
      }
      leaves.push(parent);
    }
  }
  leaves.push("");
  const weights = leaves.map(() => 0.3 + rand() * 1.7);
  const total = weights.reduce((a, b) => a + b, 0);
  const images: ImageEntry[] = [];
  let i = 0;
  leaves.forEach((folder, li) => {
    const count = li === leaves.length - 1 ? n - i : Math.round((weights[li] / total) * n);
    for (let k = 0; k < count && i < n; k += 1, i += 1) {
      const kind = rand();
      const [width, height] = kind < 0.45 ? [1920, 1080] : kind < 0.7 ? [1200, 1600] : kind < 0.85 ? [1500, 1500] : [2400, 1000];
      const name = `${(folder.split("/").pop() || "ref").toLowerCase().replace(/ /g, "_")}_${String(k + 1).padStart(3, "0")}.jpg`;
      images.push({
        path: folder ? `${folder}/${name}` : name,
        folder,
        name,
        ext: "jpg",
        size: 200_000 + Math.floor(rand() * 4_000_000),
        mtime: Date.now(),
        width,
        height,
        fileId: `mock-${i}`,
        onlineOnly: false
      });
    }
  });
  // Files that aren't pictures (shown as tiles that open them) and a folder
  // with nothing in it (skipped on the board).
  const docs: [string, number][] = [["brief.docx", 48_000], ["Characters/Heroes/Boy/turnaround notes.pdf", 2_400_000], ["Props/props list.xlsx", 31_000], ["Storyboards/Seq 010/animatic_v3.mp4", 88_000_000]];
  for (const [path, size] of docs) {
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const name = path.split("/").pop()!;
    images.push({ path, folder, name, ext: name.split(".").pop()!, size, mtime: Date.now(), width: 0, height: 0, fileId: `mock-doc-${name}`, onlineOnly: false, kind: "file" });
  }
  folders.push({ path: "Exports", name: "Exports", parent: "" });
  if (media) {
    // `?media=1`: the animatic plays, and a looping GIF joins the mood board.
    const anim = images.find((i) => i.ext === "mp4")!;
    Object.assign(anim, { kind: undefined, width: 1280, height: 720, media: "video" });
    images.push({ path: "Mood/loop.gif", folder: "Mood", name: "loop.gif", ext: "gif", size: 900_000, mtime: Date.now(), width: 800, height: 600, fileId: "mock-gif", onlineOnly: false, media: "anim" });
  }
  images.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  return { folders, images };
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

async function paint(img: ImageEntry, edge: number): Promise<Blob> {
  const scale = edge / Math.max(img.width, img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  const r = rng(hash(img.path));
  const hue = Math.floor(r() * 360);
  // brand-ignore: generated stand-in artwork, not UI color
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${hue} 45% ${30 + r() * 30}%)`);
  g.addColorStop(1, `hsl(${(hue + 40 + r() * 80) % 360} 50% ${20 + r() * 40}%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let k = 0; k < 6; k += 1) {
    ctx.fillStyle = `hsla(${(hue + r() * 120) % 360} 60% ${40 + r() * 40}% / 0.55)`;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, (0.05 + r() * 0.3) * w, (0.05 + r() * 0.3) * h, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `${Math.max(9, Math.round(h * 0.07))}px sans-serif`;
  ctx.fillText(img.name, w * 0.05, h * 0.92);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}

// brand-ignore: generated stand-in artwork, not UI color
const ANIMATED_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"><rect width="800" height="600" fill="#2b4a6b"/>' +
    '<circle cx="400" cy="300" r="120" fill="#e8b04a"><animate attributeName="cx" values="200;600;200" dur="2s" repeatCount="indefinite"/></circle></svg>'
)}`;

let videoUrl: Promise<string | null> | null = null;

/** A one-second looping clip, recorded from a canvas (the browser build has no real files). */
function mockVideo(): Promise<string | null> {
  videoUrl ??= new Promise((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 180;
      const ctx = canvas.getContext("2d")!;
      const rec = new MediaRecorder(canvas.captureStream(15), { mimeType: "video/webm" });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => resolve(URL.createObjectURL(new Blob(chunks, { type: "video/webm" })));
      let f = 0;
      const tick = setInterval(() => {
        // brand-ignore: generated stand-in artwork, not UI color
        ctx.fillStyle = "#203040";
        ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = "#d0d8e0";
        ctx.fillRect((f * 20) % 320, 70, 40, 40);
        f += 1;
      }, 66);
      rec.start();
      setTimeout(() => {
        clearInterval(tick);
        rec.stop();
      }, 1000);
    } catch {
      resolve(null);
    }
  });
  return videoUrl;
}

export function mockBackend(): Backend {
  const params = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
  const n = Number(params.get("n") ?? 600);
  const seed = Number(params.get("seed") ?? 7);
  let { folders, images } = buildTree(n, seed, params.get("media") === "1");
  const cloudShare = Number(params.get("cloud") ?? 0);
  // Real sizes stay here; the scan reports 0×0 for online-only files.
  const real = new Map(images.map((img) => [img.path, { ...img }]));
  if (cloudShare > 0) {
    const pick = rng(seed + 1);
    images = images.map((img) => (img.kind !== "file" && pick() < cloudShare ? { ...img, width: 0, height: 0, onlineOnly: true } : img));
  }
  let own: LayoutDoc = { version: 1, device: "browser", clock: 0, items: {}, groups: {} };
  // Files saved by pasting or dropping: their bytes, served as thumbnails.
  const imported = new Map<string, Blob>();
  const listeners = new Map<string, Set<(p: string) => void>>();
  const emit = (event: string, payload = "") => listeners.get(event)?.forEach((h) => h(payload));
  // Tests send menu-bar commands this way (the native menu emits "menu").
  (globalThis as { __locusMenu?: (cmd: string) => void }).__locusMenu = (cmd) => emit("menu", cmd);
  (globalThis as { __locusLink?: (to: unknown) => void }).__locusLink = (to) => emit("open-link", JSON.stringify(to));

  const payload = (): BoardPayload => {
    const layout: MergedLayout = {
      clock: own.clock,
      items: Object.fromEntries(Object.entries(own.items).filter(([, r]) => !r.gone)),
      groups: { ...own.groups },
      instances: Object.fromEntries(Object.entries(own.instances ?? {}).filter(([, r]) => !r.gone && r.src && byPath(r.src))),
      objects: Object.fromEntries(Object.entries(own.objects ?? {}).filter(([, r]) => !("gone" in r))) as MergedLayout["objects"],
      missing: {},
      moved: [],
      people: 1
    };
    return {
      boardId: "board_0123456789abcdef",
      boardName: names.get(openRoot)!,
      scan: { root: "/Volumes/Studio/Pre-production", folders, images, elapsedMs: 3 },
      layout,
      own: structuredClone(own),
      device: "browser"
    };
  };
  // Tests queue folders to pick (window.locusPick). Only the generated board and
  // folders set up here are boards; "gone" ones are missing.
  const HOME = "/Volumes/Studio/Pre-production";
  const names = new Map([[HOME, "Pre-production"]]);
  let openRoot = HOME;
  const boardAt = (path: string): FolderProject => ({ path, name: names.get(path) ?? folderBase(path), id: path === HOME ? "board_0123456789abcdef" : "", by: "" });
  const byPath = (p: string) => images.find((i) => i.path === p);

  return {
    native: false,
    pickFolder: async () => (globalThis as { locusPick?: string[] }).locusPick?.shift() ?? HOME,
    async checkFolder(path) {
      const state = path.includes("gone") ? "missing" : names.has(path) ? "ready" : "new";
      return {
        state, project: boardAt(path), others: [],
        inside: state === "new" && path.startsWith(`${HOME}/`) ? boardAt(HOME) : null,
        below: state === "new" && HOME.startsWith(`${path}/`) ? [boardAt(HOME)] : []
      };
    },
    recentBoards: async (paths) => paths.map((p) => (p.includes("gone") ? null : boardAt(p))),
    async setUpBoard(path, name) {
      names.set(path, name);
    },
    async renameBoard(path, name) {
      names.set(path, name);
      return boardAt(path);
    },
    revealBoard: async () => {},
    async openBoard(root) {
      if (!names.has(root)) throw new Error("That folder isn't set up as a board");
      openRoot = root;
      return payload();
    },
    rescan: async () => payload(),
    async saveLayout(doc) {
      own = structuredClone(doc);
    },
    compactLayout: async () => {},
    async saveExport(name, bytes) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      return name;
    },
    dragOut: async () => false,
    setMenuKeys: async () => {},
    newWindow: async (root) => void window.open(`${location.pathname}${root ? `?open=${encodeURIComponent(root)}` : ""}`, "_blank"),
    async moveImage(from, toFolder, copy) {
      const img = byPath(from);
      if (!img) throw new Error(`${from} is no longer on disk`);
      let name = img.name;
      let k = 2;
      const taken = (nm: string) => images.some((i) => i.path === (toFolder ? `${toFolder}/${nm}` : nm));
      while (taken(name)) name = img.name.replace(/(\.[^.]+)$/, ` ${k++}$1`);
      const path = toFolder ? `${toFolder}/${name}` : name;
      const next = { ...img, path, folder: toFolder, name, fileId: copy ? `${img.fileId}-copy` : img.fileId };
      images = copy ? [...images, next] : images.map((i) => (i === img ? next : i));
      setTimeout(() => emit("files-changed"), 50);
      return path;
    },
    async trashFiles(paths) {
      const gone = new Set(paths.filter((p) => byPath(p)));
      images = images.filter((i) => !gone.has(i.path));
      setTimeout(() => emit("files-changed"), 50);
      return [...gone];
    },
    async trashFolder(path) {
      if (!path || !folders.some((f) => f.path === path)) throw new Error(`${path} isn't a folder on disk any more`);
      const under = (p: string) => p === path || p.startsWith(`${path}/`);
      images = images.filter((i) => !under(i.path.slice(0, i.path.lastIndexOf("/"))));
      folders = folders.filter((f) => !under(f.path));
      setTimeout(() => emit("files-changed"), 50);
    },
    async moveFolder(path, toParent) {
      const name = path.split("/").pop()!;
      const next = toParent ? `${toParent}/${name}` : name;
      if (toParent === path || toParent.startsWith(`${path}/`)) throw new Error("A folder can't go inside itself");
      if (next === path) return path;
      if (folders.some((f) => f.path === next)) throw new Error(`${toParent || "The board folder"} already has a folder named ${name}`);
      const swap = (p: string) => (p === path ? next : p.startsWith(`${path}/`) ? next + p.slice(path.length) : p);
      folders = folders.map((f) => ({ ...f, path: swap(f.path), parent: f.path === path ? toParent : f.parent === null ? null : swap(f.parent) }));
      images = images.map((i) => ({ ...i, path: swap(i.path), folder: swap(i.folder) }));
      setTimeout(() => emit("files-changed"), 50);
      return next;
    },
    async renamePath(path, name) {
      const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      const next = parent ? `${parent}/${name}` : name;
      if (images.some((i) => i.path === next) || folders.some((f) => f.path === next)) throw new Error(`${name} already exists`);
      const swap = (p: string) => (p === path ? next : p.startsWith(`${path}/`) ? next + p.slice(path.length) : p);
      const file = byPath(path);
      if (file) {
        images = images.map((i) => (i === file ? { ...i, path: next, name } : i));
      } else {
        folders = folders.map((f) => ({ ...f, path: swap(f.path), name: f.path === path ? name : f.name, parent: f.parent === null ? null : swap(f.parent) }));
        images = images.map((i) => ({ ...i, path: swap(i.path), folder: swap(i.folder) }));
      }
      setTimeout(() => emit("files-changed"), 50);
      return next;
    },
    async importBytes(toFolder, name, bytes) {
      const blob = new Blob([bytes.slice().buffer]);
      let width = 0, height = 0, kind: "image" | "file" = "file";
      try {
        const bmp = await createImageBitmap(blob);
        [width, height, kind] = [bmp.width, bmp.height, "image"];
        bmp.close();
      } catch {
        /* not a picture: a file tile */
      }
      const base = (name || "image").replace(/[/\\:*?"<>|]/g, " ").trim() || "image";
      let file = base;
      let k = 2;
      const taken = (nm: string) => images.some((i) => i.path === (toFolder ? `${toFolder}/${nm}` : nm));
      while (taken(file)) file = base.includes(".") ? base.replace(/(\.[^.]+)$/, ` ${k++}$1`) : `${base} ${k++}`;
      const path = toFolder ? `${toFolder}/${file}` : file;
      const ext = file.includes(".") ? file.split(".").pop()!.toLowerCase() : "";
      images = [...images, { path, folder: toFolder, name: file, ext, size: bytes.length, mtime: Date.now(), width, height, fileId: `mock-import-${path}`, onlineOnly: false, kind }];
      imported.set(path, blob);
      setTimeout(() => emit("files-changed"), 50);
      return path;
    },
    async importUrl() {
      throw new Error("Saving from a web address works in the desktop app");
    },
    async discardImport(path, size) {
      const img = byPath(path);
      if (!img || img.size !== size) throw new Error(`${path} has changed since it was added`);
      images = images.filter((i) => i !== img);
      imported.delete(path);
      setTimeout(() => emit("files-changed"), 50);
    },
    async createFolder(parent, name) {
      const path = parent ? `${parent}/${name}` : name;
      folders = [...folders, { path, name, parent }];
      setTimeout(() => emit("files-changed"), 50);
      return path;
    },
    pickPureRef: async () => "/Users/me/Downloads/Forest study.pur",
    async importPureRef(pur, toFolder) {
      // A small PureRef board: loose images, a group "Trees" with a nested
      // group "Bark", a group "Light", a duplicate, a crop, a turn and a note.
      const stem = pur.split("/").pop()!.replace(/\.pur$/, "");
      const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
      let top = join(toFolder, stem);
      for (let k = 2; folders.some((f) => f.path === top); k++) top = join(toFolder, `${stem} ${k}`);
      const made = [top, `${top}/Trees`, `${top}/Trees/Bark`, `${top}/Light`];
      for (const path of made) {
        const parent = path.slice(0, path.lastIndexOf("/")) || (path === top ? toFolder : "");
        folders = [...folders, { path, name: path.split("/").pop()!, parent: path === top ? toFolder : parent }];
      }
      const files: [string, number, number][] = [
        [`${top}/clearing.jpg`, 1920, 1080], [`${top}/path.jpg`, 1200, 1600],
        [`${top}/Trees/oak.jpg`, 1500, 1500], [`${top}/Trees/pine.jpg`, 1200, 1600], [`${top}/Trees/birch.jpg`, 1920, 1080],
        [`${top}/Trees/Bark/bark 1.jpg`, 1500, 1500], [`${top}/Trees/Bark/bark 2.jpg`, 1500, 1500],
        [`${top}/Light/god rays.jpg`, 2400, 1000], [`${top}/Light/dusk.jpg`, 1920, 1080]
      ];
      for (const [path, width, height] of files) {
        const name = path.split("/").pop()!;
        images = [...images, { path, folder: path.slice(0, path.lastIndexOf("/")), name, ext: "jpg", size: 300_000 + width, mtime: Date.now(), width, height, fileId: `mock-pur-${path}`, onlineOnly: false, kind: "image" }];
      }
      const it = (path: string, cx: number, cy: number, w: number, more: Partial<PurPlaced> = {}): PurPlaced =>
        ({ path: `${top}/${path}`, cx, cy, w, rot: 0, fx: false, crop: null, gray: false, opacity: 1, locked: false, z: 0, source: null, ...more });
      const items = [
        it("clearing.jpg", 0, 0, 640), it("path.jpg", 460, 40, 240, { rot: 4 }),
        it("Trees/oak.jpg", -80, 520, 300), it("Trees/pine.jpg", 240, 540, 240), it("Trees/birch.jpg", 600, 500, 380, { gray: true }),
        it("Trees/birch.jpg", 600, 760, 200, { crop: [0.3, 0.2, 0.7, 0.8], fx: true }),
        it("Trees/Bark/bark 1.jpg", -60, 940, 220), it("Trees/Bark/bark 2.jpg", 190, 950, 220, { rot: -8 }),
        it("Light/god rays.jpg", 1260, 80, 620), it("Light/dusk.jpg", 1160, 420, 400, { opacity: 0.7 })
      ];
      setTimeout(() => emit("files-changed"), 50);
      return {
        folder: top,
        files: files.map(([path, width]) => ({ path, size: 300_000 + width })),
        folders: [...made].reverse(),
        items,
        notes: [{ x: -320, y: -470, w: 360, scale: 1.4, text: "Forest study\nKeep the greens cool, light warm." }],
        // brand-ignore: a drawn stroke color is user content
        marks: [{ pts: [-300, -300, -200, -340, -100, -300, 0, -340], color: "#ff5a4f", width: 6, dashed: false }],
        missing: [],
        drawings: 1
      };
    },
    async discardFolder(path) {
      if (images.some((i) => i.path.startsWith(`${path}/`)) || folders.some((f) => f.parent === path)) throw new Error(`${path} has other files in it now, so it was left in place`);
      folders = folders.filter((f) => f.path !== path);
      setTimeout(() => emit("files-changed"), 50);
    },
    reveal: async () => {},
    async openFile(path) {
      // Recorded so the browser tests can check what would have opened.
      ((globalThis as unknown as { __opened?: string[] }).__opened ??= []).push(path);
    },
    thumbUrl: (path, tier) => `mock://${tier}/${path}`,
    async mediaUrl(_root, path) {
      const img = byPath(path);
      if (img?.media === "anim") return ANIMATED_SVG;
      if (img?.media === "video") return mockVideo();
      return null;
    },
    async loadThumb(path: string, tier: Tier) {
      const img = byPath(path);
      if (!img || img.kind === "file") throw new Error("missing");
      const saved = imported.get(path);
      if (saved) return { blob: saved, size: [img.width, img.height] as [number, number] };
      // Simulate decode cost so loading order is visible in the browser build,
      // and a download for online-only files.
      const full = real.get(img.path) ?? img;
      const delay = (tier === "256" ? 2 : 8) + (img.onlineOnly ? 40 + (hash(path) % 120) : 0);
      await new Promise((r) => setTimeout(r, delay));
      if (img.onlineOnly) {
        Object.assign(img, { width: full.width, height: full.height, onlineOnly: false });
      }
      const blob = await paint(full, tier === "256" ? 256 : tier === "1024" ? 1024 : 2048);
      return { blob, size: [full.width, full.height] as [number, number] };
    },
    takeLink: async () => null,
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler);
      listeners.set(event, set);
      return () => set.delete(handler);
    }
  };
}
