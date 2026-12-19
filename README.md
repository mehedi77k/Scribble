# Scribble

Scribble is a browser-based notebook for freehand notes, sketches, and simple diagrams. It is a static website built with HTML, CSS, and JavaScript; no framework, build step, or package installation is required.

## Features

- **Canvas:** infinite workspace or centered A4 page; zoom, pan, and optional dot grid.
- **Drawing:** pen, translucent highlighter, line, arrow, rectangle, ellipse, and text.
- **Editing:** select and move whole objects, erase objects, and undo/redo up to 40 recent canvas edits.
- **Notes:** create, rename, switch between, and delete notes.
- **Appearance:** light/dark theme, custom ink color, and stroke size from 1 to 28.
- **Files:** export the active note as PNG; export or import the full notebook as JSON.
- **Responsive layout:** desktop and narrow/mobile browser layouts.

## How it works

### Canvas and note model

The Canvas 2D API renders the active note from JavaScript data. A note contains a title, a canvas mode, and an ordered list of elements:

- A freehand stroke stores its color, width, opacity, and sampled points.
- A line, arrow, rectangle, or ellipse stores its start and end coordinates.
- A text object stores its position, text, and color.

Pointer input is converted to canvas coordinates. Zoom and pan are applied while rendering, so the stored object coordinates remain independent of the current view. A4 mode centers a page; infinite mode renders an open canvas.

Undo/redo stores snapshots of the active note's element list. Switching notes clears the current history. Ink applies to new strokes, shapes, and text; stroke size applies to new strokes and shapes. These controls do not restyle existing objects. Select moves a whole object, while Eraser deletes an object it touches rather than removing only part of a stroke. Text objects can be moved but not edited after placement.

### Persistence

Notes are automatically serialized as JSON in the browser's `localStorage` under `scribble-workspace-v1`. Theme and grid preferences use `scribble-theme` and `scribble-grid`. The app reads legacy storage keys when current Scribble data is absent.

Storage belongs to the browser and website origin. Data is not shared between devices, browsers, `localhost`, and a GitHub Pages deployment. There is no account, backend, or cloud sync.

## Use the app

### Run locally

Run this command from the project directory:

```powershell
python -m http.server 4173
```

Open <http://localhost:4173>. Stop the server with `Ctrl+C`.

### Canvas tools

| Tool | Action |
| --- | --- |
| Pen / Highlighter | Drag on the canvas to draw. |
| Line / Arrow / Rectangle / Ellipse | Drag to define the object. |
| Text | Select Text, click the canvas, enter text, and choose **Add to canvas**. |
| Select | Click an object, then drag to move it. |
| Eraser | Click or drag over an object to delete it. |
| Pan | Drag to move the canvas without editing objects. |

Use the **Ink** picker for any color. `C` and `Shift+C` cycle through the presets: navy, blue, teal, purple, pink, orange, and red. Use the **Size** slider or `[` / `]` to change stroke size.

Choose **Infinite** or **A4 page** from the canvas mode menu. Use the grid button to toggle the dot grid on the infinite canvas. Zoom with `+` and `−`, scroll over the canvas to zoom around the pointer, and choose **Reset** to restore the default view. Pan with the Pan tool or by holding `Space` while dragging.

Create notes with **Create note** or **+**. Rename a note in the title field, select another note from the sidebar, or use **×** to delete one. Notes are listed with the most recently edited first.

### Keyboard shortcuts

Shortcuts are ignored while an input or text area is focused.

| Shortcut | Action |
| --- | --- |
| `P` / `H` / `E` | Pen / Highlighter / Eraser |
| `V` / `T` | Select / Text |
| `[` / `]` | Decrease / increase stroke size |
| `C` / `Shift+C` | Next / previous preset ink color |
| `Ctrl+Z` / `Cmd+Z` | Undo |
| `Ctrl+Shift+Z`, `Ctrl+Y` / `Cmd+Shift+Z`, `Cmd+Y` | Redo |
| Hold `Space` and drag | Pan the canvas |
| `B` | Toggle the notes sidebar |

### Export and import

- **Export** downloads the active note as a PNG.
- **Backup** downloads all notes as `scribble-backup.json`.
- **Import** adds notes from a Scribble JSON backup; imported notes receive new IDs. Invalid data is rejected without replacing the existing notebook.

Keep backup files separately. They are not included when the source code is pushed to GitHub.

## Project structure

| File | Responsibility |
| --- | --- |
| `index.html` | App structure, controls, dialogs, and script entry point. |
| `styles.css` | Layout, visual theme, and responsive breakpoints. |
| `app.js` | Canvas rendering, input handling, note state, history, persistence, and import/export. |
| `README.md` | Project behavior, usage, and setup. |
| `.gitignore` | Operating-system-generated files excluded from Git. |

## Development

There are no dependencies to install and no build command. Check JavaScript syntax with:

```powershell
node --check app.js
```

The repository does not currently have an automated test suite. After changing behavior, manually verify drawing, note switching, undo/redo, import/export, and a narrow mobile viewport in a browser.

## Publish with GitHub Pages

1. Push the project files to a GitHub repository.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select the branch containing the app and `/(root)`, then save.
5. Open the URL GitHub Pages provides after deployment completes.

## Not included

Scribble does not currently provide cloud sync or accounts, PDF markup or multi-page PDFs, image insertion, LaTeX, or graphing tools.
