# Scribble

Scribble is a local-first React and TypeScript notebook for handwriting, sketches, annotated PDFs, formulas, and function plots. The static site opens at `/`. Open **Library & folders** inside the workspace to organize notes without changing URLs.

## Storage and privacy

- New notes, restored imports, folders and attachments are temporary and scoped to the current tab. Reloading keeps the session. Restore the **same tab** within five minutes of closing if your browser retains its session. Opening a fresh tab starts a separate session.
- Once the grace period expires, the session is inaccessible. A running Scribble tab periodically removes expired records and unreferenced media. If the browser has closed, cleanup happens when Scribble next runs.
- Older permanent notes without a session ID remain available to everyone using that browser profile. Older items moved into a temporary folder return to the library root when that folder expires. Use separate browser profiles on shared devices. This app has no account system, encryption boundary between tabs, or remote note storage.
- **Saved** refers to browser storage. Use **Backup** for a durable private copy. Backups include Trash and page recovery history. **Export this note** excludes deleted-page history and unrelated attachments. Downloads and folder backups remain on disk after expiry.
- The local site and a deployed site have independent storage. Export a backup before clearing site data or changing devices or origins.

## Features

- Infinite or centered A4 canvas with zoom, pan, and optional grid.
- Pen, highlighter, eraser, line, arrow, rectangle, ellipse, and text tools.
- Geometry tools for measured rulers, compass circles, angle and length dimensions, and regular polygons.
- CAD-style snapping, box/lasso selection, geometry node editing, and intersection-based quick trim.
- Rotate and flip selected objects individually or as a group. Transforms remain editable and persist with the note.
- Partial-stroke erasing that splits ink around the eraser path.
- A temporary laser pointer for presentations. Marks fade automatically.
- Pen width presets and a paint bucket for closed shapes.
- Multi-page PDF viewer with a separate annotation layer on each page.
- Insert, move, and resize raster images, including images pasted from the clipboard.
- Editable LaTeX formula objects with an in-dialog preview.
- Cartesian, parametric, and polar plots with configurable ranges, equation labels, and optional sample-point tables.
- Note management, undo/redo, theme settings, PNG and PDF export, JSON backup/import, and browser-supported folder backups.
- Scientific calculator with DEG/RAD, integer base conversion, factorials, percentages, fractions, memory, numerical integration and differentiation.
- Responsive desktop and mobile layouts.

## Use Scribble

On Windows, install Node.js 24 LTS and double-click **Run-Scribble.bat**. Keep the terminal open while working. The launcher installs missing dependencies and opens [Scribble locally](http://127.0.0.1:5173/). Use one instance to keep the same local address.

For development, run `npm ci` and then `npm run dev`. For a production preview, run `npm run build` and then `npm run preview`. Offline use requires a complete first visit to the production build on HTTPS or localhost. After an update is ready, save and back up your work before closing all tabs.

### Workspace drawing controls

- **Open PDF** creates a separate annotated note. **Export PNG** saves the current page. **Canvas mode** switches ordinary notes between A4 and infinite paper.
- **Laser** (L) leaves a temporary trace. **Text** (T) places multiline text. **Bucket** (G) fills a closed shape. Shift-click with Bucket to clear the fill.
- **Nodes** drags individual vertices. **Trim** removes portions between intersections. **Stroke eraser** cuts ink locally. **Eraser** removes entire objects. **Angle dimension** takes a vertex followed by two rays.
- **Lasso** selects a group to move, flip or rotate. Drag an image's lower right handle to resize it. Hold Shift to keep its proportions. Double-click a formula to edit it. Enable **Show value table** in the graph dialog to show sample values.
- Press B for quick notes, C or Shift+C to cycle ink colors and the bracket keys to change width. Choose a preset or set a custom width. The header theme switch persists across reloads.

### Calculator

Use the keypad or type an expression. Select **DEG** or **RAD** for trigonometry, **SHIFT** for alternate functions and **ALPHA** for variables. **STO**, **RECALL** and **MC** manage session memory. **S⇔D** switches between decimal and fractional output. **Insert result** places the calculation on the canvas.

| Expression | Result |
| --- | --- |
| `sin(30)` in DEG | 0.5 |
| `5!` | 120 |
| `integral(x^2,0,3)` | 9 |
| `derivative(x^2,3)` | 6 |
| `sum(x,1,5)` | 15 |

Calculus results are numerical approximations. Sums support up to 10,000 terms. Binary, octal and hexadecimal mode require safe integers.

### Canvas and drawing

Choose **Infinite** or **A4 page** from the canvas mode menu. Use page settings for other formats, paper color, templates and custom sizes. Pan with the hand tool or hold Space while dragging. Zoom with the on-screen controls or the mouse wheel. Use **Select** to move objects, Shift-click to extend a selection, or drag over an empty area to box-select.

### Geometry tools

- **Ruler** drag between two points to draw a straight edge with ticks every 20 canvas units and a total-length label. The unit scale is a drawing reference, not a physical measurement calibration.
- **Compass** drag from the circle center outward to set its radius.
- **Angle** drag from a vertex to make an angle from the right-facing horizontal ray; the arc displays the angle in degrees.
- **Polygon** choose 3–16 sides, then drag from the center to set the radius and orientation.
- **Length / Radius / Angle dim** create dimension annotations by dragging the measured points; angle dimensions use three clicks (vertex, first ray, second ray).
- **Nodes** select a geometry endpoint or vertex and drag to edit it.
- **Trim** click or drag on a line, arrow, or ruler segment to remove the portion between its intersections. Clicking directly on an intersection does not trim.
- **Bucket** (or `G`) lets you click inside a rectangle, ellipse, circle, polygon, or closed freehand stroke to fill it with the current ink color.
- **Snap options** enable endpoint, intersection, center, and stroke-edge snapping. **Snap 15°** separately constrains line, arrow, ruler, angle, and polygon orientations.

Geometry objects can be selected, moved, erased, undone, saved, included in backups, and exported with the rest of the canvas.

### PDFs

Select **Open PDF** and choose a file up to 100 MB and 2,000 pages. Each page has its own annotation layer. Export the current page, selected pages or the whole document. PDF output is rasterized and limited to 100 pages per export.

### Images

Choose **Image** and select a raster image (for example PNG, JPEG, GIF, or WebP). It is placed near the center of the canvas. Select it to move it; drag its lower-right handle to resize. Images are limited to 20 MB each. SVG uploads are not accepted.

You can also copy an image and press `Ctrl+V` / `Cmd+V` while the canvas is active. Clipboard image pasting uses the same raster-image validation and size limit as file insertion.

### Formulas and graphs

Choose **Formula**, enter LaTeX and press **Render formula**. Double-click a formula to edit it. The local renderer loads on demand and includes common TeX extensions for notation, chemistry and physics.

Choose **Graph** for Cartesian, parametric, polar and implicit plots. Enter an expression, specify ranges and use the preview or a table of sampled values. Graph input is limited to supported variables, mathematical functions and operators.

### Notes, shortcuts, and files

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

**Export** offers PNG, PDF, a page range, a ZIP of split PDFs and a single editable .anote. **Backup** downloads a private notebook.anote archive. **Import** reads Scribble and supported GOAT Note archives. **Sync library to folder** writes to a new local backup file while Scribble is open. Select **Stop folder sync** and wait for confirmation to finish the last write before closing.

## Development and publishing

- `src/` contains the workspace, storage, editor, migrations and unit tests.
- `tests/e2e/` contains Playwright browser tests.
- `vendor/` contains local MathJax, PDF resources and licenses. Run `npm run build:vendor` after changing these libraries.
- `npm run check` runs TypeScript checks, lint and unit tests. Run `npx playwright install` once for browser tests.

Run the full browser suite in PowerShell.

```powershell
$env:SCRIBBLE_CROSS_BROWSER = "1"
npm run test:e2e
```

Configure a static host to run `npm run build` and publish `dist`. Keep the host's normal missing-file handling. Share only the root URL. The build includes the PDF worker, locally served formula renderer and offline service worker.
