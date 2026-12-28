# Scribble workspace release checks

## Using the workspace

Open `/workspace.html` for the canvas, `/workspace.html?library` for the library and `/` for Classic view. In the Explorer, Help & shortcuts opens an offline reference. Focus the canvas and press ? for the same dialog.

- Use the page counter for thumbnails, jump, fit width and page actions. Each sheet can have its own paper size, color, pattern and calibration. Custom sizes use 96–4096 CSS pixels per dimension. Apply layout saves the changes.
- Repeating a layout replaces the size, background and template on all existing sheets. A new sheet inherits a repeating template. An attached PDF template uses a raster image of the selected page. Import the original PDF separately to search its text.
- Undo page deletion restores the last deleted sheet in that note, including its template. Drawing history is kept for up to 12 recently mounted pages during the session. Reloading clears drawing undo history.
- Export PDF creates a combined file. Current page PDF exports just the active sheet. Export range takes a start and end such as 100-101. Split PDFs (ZIP) creates separate page files. Export requests are limited to 100 pages per batch.
- Backup includes Trash. On storage errors, Download recovery copy packages the pending drawing with its note. Store the downloaded file outside browser storage. Clearing site data removes local notes, preferences and the offline cache.
- Folder sync is opt-in and one-way. Closing Explorer keeps the session connected. Closing or reloading the workspace ends it. A changed destination or lost permission pauses writing. Import external edits explicitly.

## Verification commands

Run these commands in the project directory with the Playwright engines installed. Use a clean local server for release checks.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
$env:SCRIBBLE_CROSS_BROWSER='1'
npm.cmd run test:e2e
Remove-Item Env:SCRIBBLE_CROSS_BROWSER
npx.cmd playwright test --config playwright.release.config.ts
```

The normal Playwright configuration uses a production build so its offline worker is available. Configuring SCRIBBLE_CROSS_BROWSER adds Firefox and WebKit. Chromium covers CDP pressure and touch injection, browser directory handles and offline network interception. Other engines cover the shared UI, storage and export flows. The release config runs serially with the production preview on port 4291.

## Performance sample

A clean Chromium profile imported synthetic notes with 500 and 5,000 two-point strokes. For each document the test sends four pointer moves per animation frame and checks that the stroke committed with more than 400 samples. The first ten frames are discarded. In a serial headless run, the 95th percentile across 120 measured frame intervals was 16.7 ms at both sizes. This measures frame cadence during drawing. It does not measure hardware input latency, save time, or battery usage.

A separate fixture uses a synthetic PDF over 10 MB with 101 pages. The test annotates page 101, closes the tab and opens a fresh tab offline in the same browser context. It verifies the last page and the page count in the PDF exported from pages 100–101.

## Remaining device checks

A physical pen and touchscreen are needed to verify palm rejection, pressure curves and handwriting feel. Test a real screen reader with the dialogs, toolbars and reading order before claiming screen-reader compatibility. Playwright WebKit on Windows does not establish Safari or iPad compatibility. No public deployment is part of these checks.
