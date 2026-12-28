# Development Plan

See [Workspace release checks](docs/Workspace-release.md) for the current implementation, verification commands, offline behavior and outstanding device tests. The phase descriptions below record the original migration goals.

This plan moves the current local-first Scribble editor toward the Engineering & Academic Note requirements without replacing working behavior in one step. The current editor stays available at `/` while the React/TypeScript app is developed at `/workspace.html`.

## Phase 0 — Architecture and build foundation

**Status: complete.**

- Document the current and target architecture, decisions, phased plan, and requirements traceability.
- Add a React + TypeScript + Vite foundation without changing the legacy editor entry point.
- Add lint, typecheck, unit-test, end-to-end-test, and production-build scripts.
- Verify the scaffold, legacy entry point, and existing vendor assets build together.

**Exit criteria:** all six project scripts run successfully; the legacy entry remains reachable; the React scaffold has unit and browser smoke tests.

## Phase 1 — Domain model, storage, and notebook library

- **Status: complete for the initial library scope.**
- Define Zod-validated legacy canvas element and note contracts plus typed note, folder, page, object, and asset records.
- Add a versioned Dexie IndexedDB repository for notes, folders, page/object projections, assets, and asset links.
- Copy legacy `localStorage` notes and referenced `scribble-media` attachments into the new database without deleting or rewriting the legacy source.
- Build nested folder create/rename/move/delete rules; note create/rename/move/favorite/trash/restore/permanent-delete; title/tag search; date/title sorting; recent notes; empty/error states; and save/offline status.
- Add unit and browser tests for folder cycles, note lifecycle, legacy migration, media preservation, search, nested folders, and reload persistence.

**Phase 1 boundary:** the React library currently edits note metadata and organization, not canvas content. Canvas editing and bidirectional legacy-editor data synchronization are Phase 2 migration work. Browser storage quota warning and emergency export also remain scheduled for Phase 6.

**Exit criteria:** two same-title notes remain independent; hierarchy and active selection survive reload; failed saves are visible and recoverable; migration preserves legacy notes and attachments.

## Phase 2 — Canvas engine migration

- **Status: implemented with device verification pending.** The React workspace now has a Canvas 2D editor with pen, highlighter, whole-object eraser, selection/move, pan, zoom, undo/redo, keyboard shortcuts, and transactional IndexedDB persistence.
- Existing notes open in the canvas without dropping unsupported objects on save. PDF-backed notes and unsupported image/formula/graph/angle rendering are explicitly identified rather than silently flattened or discarded.
- Coordinate tests cover 50%, 100%, and 200% zoom; browser tests cover drawing, undo/redo, zoom, reload persistence, and continued access to the legacy route.
- PDF and page handling, simulated pressure, touch cancellation and sync-conflict checks are implemented. Physical pen and palm-rejection checks remain open. GOAT import reports unsupported objects before confirmation.

**Exit criteria:** drawing positions agree at 50%, 100%, and 200%; committed content survives reload; undo/redo, selection, pan, and gesture cancellation work across supported input devices; unsupported content and legacy synchronization have explicit tested behavior.

## Phase 3 — Objects, equations, and geometry

- Migrate shape, text, image, and equation objects while preserving their source data and editability.
- Add the richer text and object controls from requirements.
- Build calibrated measurement and editable geometry tools with explicit document units.
- Keep MathJax initially; evaluate KaTeX only against actual formula requirements and regression tests.

**Exit criteria:** objects remain editable after reload and all required geometry constructions have measured, exported test coverage.

## Phase 4 — Graph plotter

- Add parsed multi-curve expressions, manual points, previews, axis settings, and graph editing.
- Implement a bounded restricted expression parser and discontinuity handling.
- Add unit tests for the specified functions, invalid syntax, multiple curves, poles, and coordinate conversion.

**Exit criteria:** graph data remains editable and safe; equations and coordinate tables can be changed after insertion.

## Phase 5 — Pages, templates, and PDFs

- Add page presets, custom sizes, page ordering, thumbnails, and reusable templates.
- Migrate PDF view/annotation behavior with import progress and cancellation.
- Add PDF text search/status where extractable text exists and annotated PDF output using a PDF-generation library.

**Exit criteria:** page-level annotation, import cancellation/error handling, and annotated export pass integration and browser tests.

## Phase 6 — Export, backup, and offline operation

- Define and validate a versioned `.anote` package and workspace backup/restore flow.
- Add import preview, collision handling, asset deduplication, and explicit restore confirmation.
- Add service-worker offline launch, offline editing/export, storage warnings, and emergency export.

**Exit criteria:** restore never silently overwrites data; the app launches and edits offline after one online visit; exported packages round-trip in a clean profile.

## Phase 7 — Themes, accessibility, and responsive polish

- Complete design tokens, accent selection, keyboard navigation, focus states, reduced motion, accessible dialogs, and tablet/mobile workflows.
- Validate the required shortcuts and screen-reader labels with automated and manual checks.

**Exit criteria:** keyboard-only core workflows and supported viewport/input modes pass the accessibility and end-to-end checklist.

## Phase gates

- Each phase is implemented and tested independently; do not report planned work as complete.
- Do not start a later feature phase until its architecture and migration approach have been reviewed.
- Cloud sync, accounts, collaboration, OCR, and AI remain out of scope unless separately approved with privacy and security review.

