export interface Folder {
  path: string;
  name: string;
  parent: string | null;
}

export interface ImageEntry {
  path: string;
  folder: string;
  name: string;
  ext: string;
  size: number;
  mtime: number;
  width: number;
  height: number;
  fileId: string | null;
  onlineOnly: boolean;
  /** "file" for anything that isn't a picture: shown as a tile that opens it. */
  kind?: "image" | "file";
  /** "video" for films, "anim" for GIFs: the canvas can play them. */
  media?: "video" | "anim";
}

/** A thumbnail and, when the file is on disk, its pixel size. */
export interface LoadedThumb {
  blob: Blob;
  size?: [number, number];
}

export interface ScanResult {
  root: string;
  folders: Folder[];
  images: ImageEntry[];
  elapsedMs: number;
}

/** Stored per image. Positions are relative to the folder box's content origin. */
export interface ItemRec {
  x?: number;
  y?: number;
  /** Width in world units; height follows the aspect ratio. */
  w?: number;
  rot?: number;
  fx?: boolean;
  fy?: boolean;
  z?: number;
  /** Identity, so the image is recognized after it moves on disk. */
  name?: string;
  size?: number;
  fileId?: string | null;
  /** Pixel size, so teammates with online-only copies still lay it out right. */
  iw?: number;
  ih?: number;
  /** Set by the backend when the file was found in another folder. */
  moved?: boolean;
  /** Tombstone for a path that no longer holds this image. */
  gone?: boolean;
  /** Non-destructive crop: the visible part of the image as fractions of
   *  its full size [left, top, right, bottom]. The file is never touched. */
  crop?: Crop;
  /** Shown in grayscale (a value study). Part of the shared board. */
  gray?: boolean;
  /** Where an imported image came from (the web page or image URL). */
  source?: string;
  /** 0.1 to 1, for comparing references; absent means fully opaque. */
  opacity?: number;
  /** Locked against accidental moves and edits. */
  locked?: boolean;
}

export type Crop = [number, number, number, number];

/** An extra canvas instance of a file: its own place, crop, flip and
 *  grayscale, pointing at one source file. Keyed by its own id. The file's
 *  own record (keyed by path) is the first instance; these are the rest. */
export interface InstanceRec extends ItemRec {
  /** Board-relative path of the source file. */
  src?: string;
}

export type GroupMode = "auto" | "free";

/** Stored per folder group. x/y is where the group's contents start on the
 *  canvas; w/h is its frame. `canvas: 2` marks the free-canvas layout (0.2+);
 *  older records held nested positions and only their mode is still used. */
export interface GroupRec {
  x: number;
  y: number;
  w: number;
  h: number;
  mode: GroupMode;
  canvas?: number;
  /** Padding inside the frame and gap between images, when not the default. */
  pad?: number;
  gap?: number;
  /** Image order in tidy rows: name (default), date, size, type or shape. */
  sort?: string;
}

/** A free-floating note, or with `attach` a caption: it sits under that
 *  canvas object (by key) and moves with it, and `x`/`y` are ignored. */
export interface NoteRec {
  kind: "note";
  x: number;
  y: number;
  /** Width in world units (text wraps); font size in world units. */
  w: number;
  size: number;
  text: string;
  attach?: string;
}

/** A visual group of canvas objects from any folders; no file moves. */
export interface VGroupRec {
  kind: "vgroup";
  name: string;
  /** Canvas object keys (file paths or instance ids). */
  members: string[];
}

/** A saved view: a region of the board to come back to. */
export interface ViewRec {
  kind: "view";
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type DrawTool = "pen" | "line" | "arrow" | "rect" | "ellipse";

/** A drawn mark over the references (world units). `pts` is x, y pairs:
 *  every point for the pen, start and end for the other tools. */
export interface DrawingRec {
  kind: "drawing";
  tool: DrawTool;
  pts: number[];
  color: string;
  width: number;
  dashed?: boolean;
}

/** Board objects that aren't files, keyed by id. */
export type ObjectRec = NoteRec | VGroupRec | ViewRec | DrawingRec;

export type Stamped<T> = T & { t: number; by: string };

export interface LayoutDoc {
  version: number;
  device: string;
  clock: number;
  items: Record<string, Stamped<ItemRec>>;
  groups: Record<string, Stamped<GroupRec>>;
  /** Extra canvas instances, by instance id (absent in files from 0.3 and older). */
  instances?: Record<string, Stamped<InstanceRec>>;
  /** Notes, virtual groups and saved views, by id; `{ gone: true }` deletes. */
  objects?: Record<string, Stamped<ObjectRec | { gone: true }>>;
}

export interface MergedLayout {
  clock: number;
  items: Record<string, Stamped<ItemRec>>;
  groups: Record<string, Stamped<GroupRec>>;
  /** Instances whose source file is on disk (followed if it moved). */
  instances?: Record<string, Stamped<InstanceRec>>;
  objects?: Record<string, Stamped<ObjectRec>>;
  missing: Record<string, Stamped<ItemRec>>;
  moved: { from: string; to: string }[];
  people: number;
}

export interface BoardPayload {
  /** The board's stable id (`.locus/id.json`), for links; "" if it couldn't be written. */
  boardId: string;
  /** What the team calls the board: the folder's name until someone renames it. */
  boardName: string;
  scan: ScanResult;
  layout: MergedLayout;
  own: LayoutDoc;
  device: string;
}

export type Tier = "256" | "1024" | "full";
