# Scribble

Scribble is a lightweight, browser-based notebook for handwriting, sketches, and quick notes. It is built with plain HTML, CSS, and JavaScript; there is no build step or package installation.

## Run locally

Open `index.html` in a browser. Alternatively, from this folder run:

```powershell
python -m http.server 4173
```

Then visit `http://localhost:4173`.

## Publish as a website with GitHub Pages

The project is a static website, so it can be hosted directly without a build step:

1. Push this folder's source files to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select the branch containing the app and `/(root)`, then save.
4. Open the URL GitHub Pages provides after deployment completes.

## Features

- Draw with a pen or highlighter, erase, and add lines, arrows, rectangles, ellipses, and text.
- Select and move canvas objects; undo and redo changes.
- Pan and zoom the canvas, switch between infinite and A4 page modes, and toggle the grid.
- Create, rename, switch between, and delete notes.
- Export the canvas as a PNG and back up or import notes as JSON.
- Switch between light and dark themes.

## Keyboard shortcuts

- `[` / `]` — decrease / increase stroke size
- `C` / `Shift+C` — cycle through preset ink colors
- `P`, `H`, `E`, `V`, `T` — pen, highlighter, eraser, select, and text tools
- `Ctrl/Cmd+Z` — undo; `Ctrl/Cmd+Shift+Z` or `Ctrl/Cmd+Y` — redo
- `Space` + drag — pan the canvas; `B` — toggle the notes sidebar

## Data and backups

Notes and preferences are saved in the browser's local storage on this device. They are not automatically included when this source folder is pushed to GitHub. Use **Backup** in Scribble to export notes as a JSON file and keep that backup separately.

## Project files

- `index.html` — app structure and controls
- `styles.css` — layout, themes, and responsive styles
- `app.js` — drawing, note management, persistence, and backup/import
