# Locus roadmap: an artist's working reference tool

Agreed with Evan on Dec 5 2026, after a review of Locus 0.3.0 against PureRef. Built in phases; each milestone ships through PRs Evan reviews, and nothing is released until he asks.

**North star:** make Locus an artist's working reference tool first, and an intelligent visual asset manager second. Keep what PureRef can't do (the filesystem *is* the library: shared folder layouts, nested folders, cloud placeholders, real file organization) and add PureRef's best artist-facing interactions.

## Where 0.3.0 stands

Already in place: infinite canvas, free arrangement, move/scale/rotate/flip, multi-select, automatic arrangement, basic size matching, focus image/folder/board, full-size viewer, stacking order, keyboard navigation, undo/redo, copy image, local file drag and drop, themes, thumbnail cache. Plus what PureRef lacks: filesystem sync, shared layouts, filename search, cloud-placeholder handling and moving files between folders.

Missing before this roadmap: browser import, always on top, non-destructive crop, artistic analysis tools, notes.

## Architecture first

Three separations underpin most of the roadmap. They come before the features that need them.

1. **Source files vs canvas instances.** A layout record used to mean "the one place this file sits". Now the canvas holds *instances*: the file's own record (keyed by its path, as before) plus any number of extra instances, each with its own id, position, crop, flip and grayscale, all pointing at one source file. Instances follow their file when it moves or is renamed. Needed by virtual duplicates, independent crops and, later, cross-folder collections.
2. **Personal view state vs shared board state.** Shared (in `.locus/people/<device>.json`): layout, crops, instances, per-image grayscale studies, source URLs. Personal (this computer only, never synced): always on top, compact mode, whole-canvas grayscale, window opacity, zoom and camera.
3. **Visual organization vs file organization.** Arranging is never a disk operation unless the person asks for one. Instances can't move their file by being dragged; future virtual groups and collections won't either.

## P0: essential artist workflows (Milestone 1)

1. **Always on top and compact reference mode.** Float above Blender, Photoshop, ZBrush. Borderless window, hidden toolbar and sidebar, small window sizes allowed, fit window to selection. *Very high value.*
2. **Instant image collection.** Drag images from a browser, paste screenshots and clipboard images, paste image URLs. Saves into the intended folder with a generated name, keeps the source URL, adds it to the canvas. No confirmation for routine imports (undo instead). *Very high value.*
3. **Non-destructive crop.** Handles, reposition inside the crop, reset. Crop stored in `.locus`; the image file is never touched. *Very high value.*
4. **Grayscale / value check.** Toggle for an image, a selection, or the whole canvas, with a shortcut. *High value, small.*
5. **Virtual image instances.** Several instances of one file (full, cropped detail, grayscale study, mirrored) without duplicating it. *Very high value; suits Locus's architecture.*
6. **Color picker.** Sample from references, copy HEX / RGB / HSV. Later: drag colors onto the canvas as swatches. *High value.*

## P1: reference board usability (Milestone 2)

| Feature | Value | Notes |
| --- | --- | --- |
| Text notes | Very high | Free-floating notes, headings, captions attached to images. Simple Markdown. |
| Virtual groups | Very high | Group references visually without moving files. |
| Lock images and canvas | High | Prevent accidental edits while consulting a board. |
| Better normalization | High | PureRef's Normalize: height, width, size, area or scale, from the first selected or the average (⌥⌘ arrows). Done in 0.6.2, with PureRef's Arrange (⌘P, ⌥⌘N/D/O/A/R) and Delete to the Trash. |
| Alignment and distribution | High | Align edges, distribute evenly, snap neighbours. |
| Drag images out | High | Into Blender, Photoshop, Slack. |
| Multiple windows | High | Several boards, or several views of one board. |
| Saved views | High | Bookmark a region and zoom. |
| Image opacity | High | For visual comparisons. |
| Collapse folders | High | Hide collections you aren't using. |
| Source attribution | Medium–high | Show and open the source URL of imported references. |
| Custom shortcuts | Medium–high | Match existing muscle memory. |
| Board export | Medium–high | Folder, selection or board as one flattened image. |
| Minimap | Medium | Navigate very large libraries. |

## P2: professional artist tools (Milestone 3)

| Feature | Value | Notes |
| --- | --- | --- |
| Drawing and markup | High | Lines, arrows, circles, rectangles, eraser. Not a paint app. |
| Video playback | High | Play and scrub film and animation reference. Prioritized earlier than PureRef did, for animation studios. |
| Animated GIF controls | High | Speed, frame stepping, frame extraction. |
| Click-through mode | Medium–high | Overlay references on other apps for tracing. |
| Transparent canvas | Medium–high | No background in compact mode. |
| Window opacity | Medium–high | Semi-transparent window. |
| App-specific pinning | Medium–high | Float above Blender only. |
| More formats | High | EXR, HEIC, SVG, PDF, Krita, Procreate previews. |
| Color management | High | Respect embedded profiles. |
| Pixel-perfect sampling | Medium | Nearest-neighbour filtering. |
| Presentation mode | Medium | Cycle images or folders in reviews. |
| Command palette | Medium | Find and run commands by name. |

## Where Locus can beat PureRef (Milestone 4)

- **Live reference libraries:** surface teammates' new references, highlight recent changes, jump to new additions.
- **Virtual collections:** curated boards from images across folders, without copying; one image in several collections.
- **Local semantic search:** "snow-covered rooftops", "warm interior lighting", regardless of file names.
- **Film and animation references:** MP4/MOV playback, frame extraction, looping, contact sheets, side-by-side.
- **Forme integrations:** board links (Copy link on the board or a folder; `locus://board/<id>`, previews in Atrium) are in. Still to do: link references to Limn cards, send images to Snapback for feedback.

## Deprioritized

Embedded proprietary project files (against filesystem-first), destructive compression/cropping (originals stay untouched), always-on-bottom, extensive slideshow settings, rich-text editing (Markdown is enough), extensive drawing tools, SpaceMouse, extensive CLI automation, arbitrary nested visual hierarchies.

## Development checklist

### Milestone 1: everyday reference tool
Built Dec 5 2026 (PR on branch `claude/project-thread-yqqkzu`), not released yet.
- [x] Data model: canvas instances separate from source files; personal view state separate from shared
- [x] Always on top
- [x] Compact, borderless reference mode
- [x] Browser drag and drop
- [x] Clipboard image and screenshot paste
- [x] Non-destructive cropping
- [x] Grayscale toggle
- [x] Virtual image instances
- [x] Color picker

### Milestone 2: mature reference boards
- [x] Text notes and captions
- [x] Virtual groups
- [x] Canvas and image locking
- [x] Alignment and normalization tools
- [x] Drag images into external applications
- [x] Multiple windows
- [x] Saved canvas views
- [x] Image opacity
- [x] Collapse folders
- [x] Board and selection export

### Milestone 3: professional artist workflows
- [x] Drawing and markup (pen, line, arrow, rectangle, ellipse, eraser; shared marks; PureRef drawings import as marks)
- [x] Video and GIF playback (GIFs, MP4, MOV, M4V, WebM play in place, muted and looping; K pauses. Scrubbing and speed still to do.)
- [ ] Frame extraction
- [ ] Transparent canvas and click-through
- [x] Expanded creative file format support (SVG, TGA, QOI, ICO, HDR and more everywhere; HEIC, AVIF, PDF, AI, PSB, JXL and camera RAW on macOS through the system. Krita and Procreate still to do.)
- [ ] Color management
- [ ] Customizable keyboard shortcuts

### Milestone 4: Locus differentiators
- [ ] Virtual collections across folders
- [ ] Local semantic search
- [ ] Duplicate and similar-image detection
- [ ] Recently added and modified image filters
- [ ] Film contact sheets
- [x] Board links (Copy link, `locus://board/<id>`, Atrium previews)
- [ ] Limn and Snapback integrations

### Outside the milestones
- [x] Import PureRef 2 boards (.pur): images become files, groups become folders, layout, crops, grayscale and notes carry over (drawings not yet)
- [x] Folders as named boards (Evan, Dec 24): opening a new folder asks first and offers the board above or below it, Recent boards by name with a short location, renaming for the team, and links that say which folder to look for
- [x] Boards (click the board's name, or File › Boards…): switch to another board or rename one for the team without closing the one that's open (Evan, Dec 24)
