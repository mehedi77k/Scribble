# Scribble

Scribble is a local-first notebook website for handwritten notes, sketches, annotated PDFs, images, formulas, and function plots. It is built with HTML, CSS, and JavaScript, has no backend, and can be published as a static site.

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

### Start the website

From the project directory, run:

```powershell
python -m http.server 4173
```

Open <http://localhost:4173>. Use a local web server rather than opening `index.html` directly: PDF.js workers, browser modules, and IndexedDB require an HTTP origin. Stop the server with `Ctrl+C`.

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

The Canvas 2D API draws the active note from an ordered list of objects. Pointer coordinates are converted to canvas coordinates so that zoom and pan do not change saved object positions. PDF pages are rendered locally with PDF.js; PDF export embeds rendered page images and annotations in a PDF container. MathJax renders LaTeX to SVG; math.js parses and samples graph expressions. These libraries and the PDF worker are hosted in the project under `vendor/`—the site does not load them from a CDN.

Note metadata and annotation objects are stored in browser `localStorage`; PDF and image bytes are stored in IndexedDB. Both stores are scoped to the current browser and website origin. Data is not synced between devices or between `localhost` and a published site. Scribble does not have accounts, cloud sync, or a server-side database.

## Project files

| Path | Purpose |
| --- | --- |
| `index.html` | Application structure, dialogs, controls, and local library scripts. |
| `styles.css` | Visual system and responsive layout. |
| `app.js` | Note state, canvas renderer, tools, PDF/image/formula/graph behavior, and backup/export. |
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
