# Scribble

Scribble is a local-first notebook website for handwritten notes, sketches, annotated PDFs, images, formulas, and function plots. The existing editor uses HTML, CSS, and JavaScript; an incremental React/TypeScript workspace is available alongside it. There is no backend, and the site can be published as a static site.

## Features

- Infinite or centered A4 canvas with zoom, pan, and optional grid.
- Pen, highlighter, eraser, line, arrow, rectangle, ellipse, and text tools.
- Geometry tools for measured rulers, compass circles, angle and length dimensions, and regular polygons.
- CAD-style snapping, box/lasso selection, geometry node editing, and intersection-based quick trim.
- Rotate and flip selected objects individually or as a group; transforms remain editable and persist with the note.
- Partial-stroke erasing that splits ink around the eraser path.
- A temporary laser pointer for presentations; marks fade and are not saved.
- Pen width presets and a paint bucket for closed shapes.
- Multi-page PDF viewer with a separate annotation layer on each page.
- Insert, move, and resize raster images, including images pasted from the clipboard.
- Editable LaTeX formula objects with an in-dialog preview.
- Cartesian, parametric, and polar plots with configurable ranges, equation labels, and optional sample-point tables.
- Note management, undo/redo, theme settings, PNG and PDF export, JSON backup/import, and browser-supported folder backups.
- Responsive desktop and mobile layouts.

## Use Scribble

### Open the Engineering & Academic Note workspace

Run the React/TypeScript workspace with:

```powershell
npm install
npm run dev
```

### Local production and offline use

Run `npm run build` and then `npm run preview`. Open /workspace.html on the printed host and port. Keep using that same address and browser profile. Different ports use separate storage. Let the production service worker finish installing online before disconnecting. The development server does not install it.

Use **Back up library** to download an unencrypted .anote package including folders, notes, tags, Trash, pages and referenced media. **Restore library** previews the counts and imports independent copies under a new folder. Keep the original backup until the restored data is verified. **JSON & folder backup** reads individual legacy notes, arrays and Scribble v2 files. Export JSON includes active notes and their attachments. Use .anote to preserve Trash and folder structure. Folder access requires a browser with the directory picker on localhost or HTTPS.

**Add page** inserts a page after the current one. **Move earlier** and **Move later** reorder it. Choose blank, grid, lined or dotted guides per page. The legacy editor shows only the active ordinary page. Select a graph to edit it. Select a ruler or dimension and use **Calibrate page** to enter its known length in mm. This applies a scale to the current measurements and subsequent ones while calibrated objects remain. Use **Snapping** and **Snap options** to target endpoints, centers, intersections or edges. Hold Alt to bypass. Use **Snap 15°** or Shift for angles and Shift for squares or equal-axis ellipses. **All tools** opens the mobile tool palette.

### Workspace drawing controls

- **Open PDF** creates a separate annotated note. **Export PNG** saves the current page. **Canvas mode** switches ordinary notes between A4 and infinite paper.
- **Laser** (L) leaves a temporary trace. **Text** (T) places multiline text. **Bucket** (G) fills a closed shape. Shift-click with Bucket to clear the fill.
- **Nodes** drags individual vertices. **Trim** removes portions between intersections. **Stroke eraser** cuts ink locally. **Eraser** removes entire objects. **Angle dimension** takes a vertex followed by two rays.
- **Lasso** selects a group to move, flip or rotate. Drag an image's lower right handle to resize it. Hold Shift to keep its proportions. Double-click a formula to edit it. Enable **Show value table** in the graph dialog to show sample values.
- Press B for quick notes, C or Shift+C to cycle ink colors and the bracket keys to change width. Choose a preset or set a custom width. The header theme switch persists across reloads.

A legacy deletion moves an existing mirrored note into workspace Trash on reload. Delete forever clears legacy copies and records a deletion marker to prevent reimport. Reload stale tabs before editing. Back up changes first if a conflict warning appears. For documents over 100 pages, enter a range such as 101-150 and repeat for other ranges.

Vite opens `/workspace.html`. The workspace provides a notebook library (nested folders, title/tag search, sorting, favorites, recent notes, Trash/restore, and note metadata) and an editable canvas. The canvas supports pen/highlighter drawing, erasing, selection and moving, group rotation/flips, pan/zoom, undo/redo, lines, arrows, rectangles, ellipses, compass circles, rulers, triangles, angles, and length/radius dimensions. Use **Insert image**, **Formula**, or **Graph** to add raster images, editable LaTeX, or Cartesian/parametric/polar plots. Image files are limited to 20 MB; SVG is not accepted. Formula input uses the locally hosted MathJax TeX support; graph expressions use a restricted math.js parser rather than JavaScript evaluation. **Export PDF** rasterizes the note or all pages of a PDF-backed note; export is limited to 100 pages. `P`, `H`, `E`, and `V` select Pen, Highlighter, Eraser, and Select; hold `Space` while dragging to pan, and use `Ctrl/Cmd+Z` and `Ctrl/Cmd+Y` for undo and redo. Image clipboard paste works when the canvas is active.

Existing Scribble notes and referenced PDF/image attachments are copied into the workspace database on first open; the original legacy browser data is retained. Migrated images, formulas, graphs, geometry objects, and PDF pages are rendered in the workspace. PDF page annotations are saved separately, and canvas/PDF edits are mirrored to legacy browser storage when possible; newer legacy edits are protected from overwrite. The workspace also mirrors title, tags, favorite state and folder references. Folder organization is managed in the workspace. The **Legacy editor** link opens `/` for compatibility.

The repository validation commands are `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, and `npm run build`. `npm run check` continues to syntax-check the legacy `app.js`.

### Start the website

From the project directory, run:

```powershell
python -m http.server 4173
```

To run only the existing editor, open <http://localhost:4173> after starting the server. Use a local web server rather than opening `index.html` directly: PDF.js workers, browser modules, and IndexedDB require an HTTP origin. Stop the server with `Ctrl+C`.

### Canvas and drawing

Choose **Infinite** or **A4 page** from the canvas mode menu. Select a drawing tool and drag on the canvas; the Text tool opens a dialog when you click. Use **Select** to move objects, Shift-click to add or remove objects, or drag an empty area to box-select. **Lasso** selects objects inside a freeform boundary. **Nodes** lets you drag available endpoints and vertices. **Laser pointer** (or `L`) draws temporary marks that fade automatically and are not included in saved notes or exports. For images, drag the lower-right selection handle to resize. The Eraser removes the ink it passes over while preserving stroke sections outside its path; non-stroke objects are removed as whole objects. Pan with the Pan tool or hold `Space` while dragging. Zoom with the on-screen controls or the mouse wheel.

The Ink picker, Pen preset, and Size slider affect new marks. Presets provide Fine, Pen, Bold, and Marker widths; choose Custom when setting a non-preset width with the slider. Existing marks retain their saved styling. `C` and `Shift+C` cycle through preset ink colors; `[` and `]` adjust stroke size.

### Geometry tools

- **Ruler:** drag between two points to draw a straight edge with ticks every 20 canvas units and a total-length label. The unit scale is a drawing reference, not a physical measurement calibration.
- **Compass:** drag from the circle center outward to set its radius.
- **Angle:** drag from a vertex to make an angle from the right-facing horizontal ray; the arc displays the angle in degrees.
- **Polygon:** choose 3–16 sides, then drag from the center to set the radius and orientation.
- **Length / Radius / Angle dim:** create dimension annotations by dragging the measured points; angle dimensions use three clicks (vertex, first ray, second ray).
- **Nodes:** select a geometry endpoint or vertex and drag to edit it.
- **Trim:** click or drag on a line, arrow, or ruler segment to remove the portion between its intersections. Clicking directly on an intersection does not trim.
- **Bucket** (or `G`): click inside a rectangle, ellipse, circle, polygon, or closed freehand stroke to fill it with the current ink color.
- **Snap options:** enable endpoint, intersection, center, and stroke-edge snapping. **Snap 15°** separately constrains line, arrow, ruler, angle, and polygon orientations.

Geometry objects can be selected, moved, erased, undone, saved, included in backups, and exported with the rest of the canvas.

### PDFs

Choose **PDF** and select a document. Scribble creates a note with the PDF as its page background. Use the page arrows at the top of the canvas to navigate. Each page keeps its own annotations; use the standard drawing and selection tools to mark it. The PNG export downloads the currently displayed PDF page with its annotations.

The **PDF** export button in the header exports the active note as a PDF. For a PDF-backed note, the export includes every page and its annotations; otherwise it exports one page. Pages are rasterized, so the output is visually portable but does not preserve the source PDF's selectable text or vector content. PDF export is limited to 100 pages per operation to avoid excessive browser memory use. PDF imports are limited to 100 MB and 2,000 pages; larger documents may also be limited by available browser memory.

### Images

Choose **Image** and select a raster image (for example PNG, JPEG, GIF, or WebP). It is placed near the center of the canvas. Select it to move it; drag its lower-right handle to resize. Images are limited to 20 MB each. SVG uploads are not accepted.

You can also copy an image and press `Ctrl+V` / `Cmd+V` while the canvas is active. Clipboard image pasting uses the same raster-image validation and size limit as file insertion.

### LaTeX formulas

Choose **ƒx**, enter LaTeX, review the preview, and select **Insert formula**. Select and drag the formula like other canvas objects. With **Select** active, double-click a formula to edit its source. Formula objects remain editable in Scribble and are rendered into PNG exports. MathJax is hosted locally with common extensions for physics notation, chemistry (`\ce`), cancellation, units, matrices, and related TeX constructs. This is a broad MathJax TeX subset, not an unrestricted TeX installation; arbitrary third-party packages and custom macros are not supported.

### Graphs

Choose **Graph**, select a graph type, enter its expression, and set the ranges. Enable **Include a sample point table** to attach a small table of plotted sample coordinates to the graph:

- **Cartesian:** `f(x)` with x and y ranges, such as `sin(x)` or `x^2`.
- **Parametric:** `x(t)` and `y(t)` over a t range, such as `cos(t)` and `sin(t)`. Coordinate minimum and maximum set both plot axes.
- **Polar:** `r(θ)` over a θ range in radians, such as `2*cos(3*theta)`. Coordinate minimum and maximum set both plot axes.

Supported functions include common trigonometric and inverse-trigonometric functions, `sqrt`, `abs`, `exp`, `log`, `min`, and `max`; constants include `pi` and `e`. Expressions are parsed as math expressions, not executed as JavaScript. Graphs are saved as plotted paths, can be moved like other objects, and are included in PNG exports.

### Notes, shortcuts, and files

Create, rename, switch between, and delete notes from the sidebar. Undo and redo apply to canvas edits in the current note. Useful shortcuts:

| Shortcut | Action |
| --- | --- |
| `P` / `H` / `E` | Pen / Highlighter / Eraser |
| `V` / `T` | Select / Text |
| `[` / `]` | Decrease / increase stroke size |
| `C` / `Shift+C` | Next / previous preset ink color |
| `Ctrl+Z` / `Cmd+Z` | Undo |
| `Ctrl+Y` / `Cmd+Y` or `Ctrl+Shift+Z` / `Cmd+Shift+Z` | Redo |
| Hold `Space` and drag | Pan canvas |
| `B` | Toggle notes sidebar |

With **Select** active, use the transform toolbar to rotate a selection by 90 degrees or flip it horizontally/vertically. Group selections are transformed together.

**Export** saves the active note as a PNG; the header's **PDF** button saves it as a PDF. **Backup** downloads all notes and their PDF/image attachments as `scribble-backup.json`; **Import** adds notes from that backup and assigns new IDs. **Folder** saves or restores `scribble-backup.json` through the browser's directory picker when supported. Folder access requires a secure origin (HTTPS or localhost) and explicit user permission; it is a manual backup, not background or cross-device sync. Keep backups in a safe location: they may be large because media files are embedded.

## How it works

The Canvas 2D API draws the active note from an ordered list of typed objects. Pointer coordinates are converted to world coordinates so that zoom and pan do not change saved object positions. PDF pages are rendered locally with PDF.js, and each page's annotations are stored independently. PDF export embeds rendered page images and annotations; output is rasterized and limited to 100 pages to bound browser memory use. MathJax renders editable LaTeX objects to SVG; math.js parses graph expressions against a whitelist of variables, operators, constants, and functions before sampling curves. Notes, page/object projections, and assets are stored in the React workspace's IndexedDB database. Canvas saves update the legacy localStorage/IndexedDB representation when possible, with a timestamp check to avoid overwriting a newer legacy note. These libraries and the PDF worker are hosted in the project under `vendor/`—the site does not load them from a CDN.

The legacy editor stores note metadata and annotation objects in browser `localStorage`, and PDF/image bytes in IndexedDB. The React workspace stores notes, pages, objects, and assets in its own IndexedDB database and migrates legacy data without deleting its source. Canvas edits are mirrored to legacy browser storage on a best-effort basis, but the two routes do not share a live database or conflict-free collaboration. Browser storage is scoped to the current origin; data is not synced between devices or between `localhost` and a published site. Scribble does not have accounts, cloud sync, or a server-side database.

## Project files

| Path | Purpose |
| --- | --- |
| `index.html` | Application structure, dialogs, controls, and local library scripts. |
| `styles.css` | Visual system and responsive layout. |
| `app.js` | Note state, canvas renderer, tools, PDF/image/formula/graph behavior, and backup/export. |
| `workspace.html` | Vite entry point for the React notebook workspace. |
| `src/` | React app, typed domain/storage, workspace canvas editor, and coordinate utilities. |
| `tests/` | Unit tests and Playwright browser coverage for both app routes. |
| `media-store.js` | IndexedDB storage for binary attachments. |
| `scripts/browser-engines.js` | Browser bundle entry for PDF.js and math.js. |
| `scripts/build-vendor.js` | Copies/builds self-hosted libraries, workers, fonts, maps, and licenses into `vendor/`. |
| `vendor/` | Generated browser libraries and their license files; include it when publishing. |
| `package.json` / `package-lock.json` | Pinned build dependencies and vendor build command. |

## Development and publishing

Node.js and npm are required only to rebuild the local browser libraries:

```powershell
npm install
npm run build:vendor
node --check app.js
```

Commit `vendor/` along with the site files so that a static deployment works without installing packages. `node_modules/` is excluded by `.gitignore`. To publish on GitHub Pages, push the project to GitHub, select **Settings → Pages → Deploy from a branch**, and publish the branch's repository root.

## Storage and privacy

All notes and attachments remain in the browser unless the user downloads or shares a backup. Folder backups are written only after selecting a folder and granting permission. Clearing site data removes local notes and media. Use **Backup** or **Folder** before clearing browser data or moving to another device.
