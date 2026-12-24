# Engineering & Academic Note Architecture

## Current application

The repository ships a static, single-page HTML/CSS/JavaScript editor at `/` and an incremental React/TypeScript workspace at `/workspace.html`:

- `index.html` owns the current application shell and loads local vendor scripts.
- `app.js` contains note state, validation, Canvas 2D drawing, input handling, editing tools, and import/export.
- `styles.css` contains the responsive interface and theme variables.
- `media-store.js` persists PDF and image blobs in IndexedDB.
- Note metadata and editable elements are stored in `localStorage` under the versioned `scribble-workspace-v1` key.
- `scripts/build-vendor.js` builds and copies the self-hosted PDF.js, MathJax, and math.js browser assets into `vendor/`.

There is no client router. Both editors use Canvas 2D world-coordinate rendering; pointer coordinates are mapped through the current zoom and pan. The legacy app remains available at `/` for compatibility while the workspace is developed and validated.

## Target architecture

The target uses React, TypeScript, and Vite for new application code. The current Canvas 2D implementation remains the rendering engine during the first migration phases; switching to a scene-graph library is not a prerequisite and would require a separate behavior and data compatibility review.

```text
src/
  app/                 React app shell and composition
  components/          Shared accessible UI
  features/
    library/           Notebook and folder management
    editor/            Canvas tools and editor state
    pages/             Page and template management
    geometry/          Construction and measurement
    equations/         Editable math objects
    graphs/            Parsed expressions and plotted objects
    pdf/               PDF viewing and annotation
    export/            PNG, PDF, and package export
    backup/            Workspace backup and restore
  domain/              Typed note, page, and object contracts
  storage/             IndexedDB repositories and migrations
  rendering/           Canvas rendering and coordinate math
  services/            Import, export, and file operations
  workers/              CPU-intensive work moved off the UI thread
  hooks/                React hooks
  styles/              Design tokens and global styles
  utils/                Pure shared helpers

tests/
  unit/
  integration/
  e2e/
```

## Key decisions and invariants

1. **Migrate incrementally.** The current editor remains the production entry at `/` until a migrated feature has parity tests. The React foundation is available at `/workspace.html`.
2. **Keep documents editable.** Strokes remain point arrays; shapes, formulas, graphs, images, and annotations remain typed document objects. Rendered images are export artifacts, never the canonical note.
3. **Keep data local by default.** IndexedDB is the target store for notes, pages, objects, assets, and preferences. Dexie may provide the repository layer; schema validation and migration boundaries remain explicit.
4. **Protect existing data.** Migrations are additive, versioned, and tested against existing `localStorage` notes and the `scribble-media` IndexedDB database. Do not delete or rewrite a source record until the migrated destination has been validated.
5. **Validate external input.** File imports, persisted objects, graph expressions, and restored workspaces must be validated at their boundary. Graph math must use a restricted parser, never JavaScript `eval`.
6. **Preserve the current renderer first.** Canvas 2D remains acceptable while typed rendering adapters and isolated geometry functions are introduced. Evaluate Konva/Fabric only if concrete interaction or accessibility requirements justify replacing it.
7. **Reuse compatible libraries.** Keep PDF.js for PDF rendering and MathJax for the existing broad TeX support unless a tested requirement justifies a replacement. Add a PDF generation library only when native/editable PDF output is being implemented.
8. **Build and test every phase.** New code is linted and type-checked; domain and storage behavior gets unit/integration coverage; user journeys get Playwright coverage. Legacy behavior remains smoke-tested until it is migrated.

## Phase 0 scaffold

The Vite application shell and its tests are separate from the legacy editor. `npm run dev` opens the React foundation at `/workspace.html`; the existing editor remains at `/`. Production builds include both HTML entry points and copy the self-hosted `vendor/` assets required by the legacy editor.

The React workspace contains the notebook library and the migrated canvas editor at `/workspace.html`. Its Zod note/element contracts and Dexie repositories live in `src/domain/` and `src/storage/`. On workspace startup, migration validates legacy notes, copies their page/object projections and referenced media to the new database, and leaves the original localStorage and IndexedDB records untouched. Migration is idempotent and compares source timestamps before updating an already migrated record.

`src/features/editor/CanvasEditor.tsx` renders strokes, geometry, images, formulas, graphs, and PDF page backgrounds. The toolbar creates drawing/geometry objects, raster images, editable MathJax formulas, and Cartesian/parametric/polar graphs; graph expressions are parsed and checked against a whitelist before evaluation. Selection/move, group transforms, pan, zoom, undo/redo, multi-page PDF export, and page-specific annotation persistence are supported. Saves update the note document and page/object projections in one IndexedDB transaction and mirror canvas/PDF changes to legacy browser storage when the legacy timestamp check permits. Tests cover migrated-object rendering, image insertion and persistence, formula/graph creation, shape gestures, transforms, PDF export/rendering/annotations, and legacy write-back protection. The React workspace remains a separate local database and does not provide live cross-route collaboration. Metadata is mirrored on save. Deletion markers in the meta table prevent reimport. Production builds generate a versioned app cache in sw.js.

