# Locus

Locus · Reference boards from your folders.

Open any folder and see every image in it, and in every folder below it, on one canvas. Each folder is a box, sub-folders are boxes inside it, and inside a box you arrange images freely: move, resize, rotate, flip. Nothing is packaged or copied. Images stay where they are on disk; the arrangement lives in a small hidden `.locus` folder next to them, shared with everyone who opens the same folder on Google Drive, Dropbox or a server.

Part of the [Forme](https://forme.md) suite. Branding follows [evanviera/forme-brand](https://github.com/evanviera/forme-brand).

## Using it

| Do | How |
| --- | --- |
| Pan | Two-finger scroll, Space + drag, or middle mouse |
| Zoom | Pinch, ⌘ + scroll, mouse wheel, `+` / `-` |
| Fit board / selection | ⌘0 / `F` |
| Jump to a folder | Click it in the Folders list, or double-click its box's name |
| Select | Click, Shift-click, or drag a box around images |
| Arrange | Drag images. The first drag turns the box from **Auto** (a tidy grid) into **Free** |
| Resize / rotate | Corner handle / top handle (Shift snaps rotation to 15°) |
| Flip / reset | `H`, `V`, `R` |
| Move a file to another folder | Drop the image on that folder's box (Alt/Option copies instead) |
| Tidy a box | Right-click the box > Tidy |
| Look closely | Double-click or Enter. Arrows step through the folder |
| Find | ⌘F or `/`, then Enter / Shift+Enter to fly between matches |
| Undo / redo | ⌘Z / ⇧⌘Z (including file moves) |
| Add images | Paste (⌘V) a screenshot or copied image, or drag images in from a browser or Finder. They're saved into the folder under the pointer (the board folder on empty canvas), with the web address they came from |
| Crop | `C`, then drag the edges; drag inside to move the picture; Enter keeps it, Esc cancels. The file is never changed |
| Grayscale | `G` for the selection; with nothing selected (or ⇧G), the whole canvas, just for you |
| Duplicate on the canvas | ⌘D. Another copy of the image on the board (its own crop, flip, grayscale) without copying the file. ⌫ removes a duplicate |
| Pick a color | `I`, then click; HEX is copied, RGB and HSV are one click away |
| Float over other apps | ⇧⌘T keeps Locus on top; ⇧⌘M is compact mode (no toolbar, any small size); ⇧⌘F fits the window to the selection |
| Notes and captions | `N` adds a note under the pointer (# headings, - bullets, **bold**, *italic*). Right-click an image > Add caption. Double-click to edit, drag to move, drag the right edge for width |
| Group without moving files | ⌘G groups the selection (any folders); drag the group's name to move them together, double-click it to rename; ⇧⌘G ungroups |
| Lock | `L` locks the selection in place (shared); ⇧L locks the whole canvas, just for you. Dragging something locked pans |
| Opacity | Right-click > Opacity |
| Push to one side | ⌘ + arrow keys (Ctrl on Windows) push the selection left, right, up or down: each image slides that way until it meets another, so rows and columns pack tight (like PureRef's Align) |
| Align, distribute, same size | Right-click a selection > Align and distribute / Make the same. Dragged images snap to their neighbors' edges and centers (hold ⌘ to stop snapping) |
| Collapse a folder | The arrow by its name, or in the sidebar. Just for you |
| Saved views | The + by Views in the sidebar; ⌘1 to ⌘9 jump to them. Shared with everyone on the folder |
| Export a picture | Right-click > Export as PNG (selection), Export folder as PNG, or Export board as PNG |
| Drag out | Drag images out of the window into Photoshop, Blender, Slack or Finder (the files themselves) |
| More windows | ⌘N. Each window shows its own board, or the same board from another angle |

## How the board is stored

```
<your folder>/.locus/
  board.json            shared snapshot
  people/<device>.json  each computer's own edits (only that computer writes it)
  thumbs/               small shared previews, so teammates don't download originals
```

Each computer writes only its own file, so sync services never see two people editing one file. Locus merges all of them; the newest change to each image wins. Crops, grayscale and duplicates on the canvas are part of a person's file too (duplicates are stored as instances that point at one image file). Notes, captions, groups, saved views, image locks and opacity are shared the same way (notes, groups and views are "objects" in each person's file). Always on top, compact mode, grayscale for the whole canvas, the canvas lock and collapsed folders stay on your computer. Images that move on disk are recognised by file id, then by name and size, and keep their size and rotation in their new box. See [docs/plan.md](docs/plan.md) for the full design and [docs/roadmap.md](docs/roadmap.md) for what comes next.

## Develop

```sh
npm install
npm run tauri:dev          # the app
npm run dev:vite           # the canvas in a browser, on a generated board (?n=3000&stats)
```

## Verify

```sh
npm run build:web                      # tsc + vite build
npm run test:unit                      # layout tests
(cd src-tauri && cargo test)           # scan, thumbnails, shared layout, file moves
npx playwright test                    # canvas e2e on the browser build
(cd src-tauri && cargo test --release -- --ignored speed --nocapture)   # speed check
```

## Release

Same as every Forme app (forme-website `app-kit/README.md`): set the secrets once with `app-kit/setup-secrets.sh evanviera/locus`, then `npm run release:version -- X.Y.Z`, commit, and run the Release workflow with that version.
