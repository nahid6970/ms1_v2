# Development Changelog

## 2027-01-02 — Ruler measurement label placement

- Added reusable ruler pill sizing and rectangle drawing helpers. Horizontal and vertical labels now use balanced opposite quadrants around the crosshair, clamp to the active monitor's inset bounds, and shift apart when needed to prevent overlap.

## 2027-01-02 — Screen ruler / scale mode

- Added ruler mode (`7`/`U`) with RGB color-edge scanning, horizontal/vertical/both axis controls, adjustable tolerance, live pixel-span guides, and manual drag measurement.
- Added clipboard copy for hover measurements and Enter/Space handling for copying or capturing a sufficiently large manual selection.

## 2026-12-31 — Element detection refinement

- Reworked element mode to score closed rectangular boundaries with edge coverage and surrounding smoothness checks, filtering likely photo/text texture noise.
- Added bounded local color-component candidates for borderless content, score-based overlap clustering, nested candidate filtering, and the window fallback. Detection continues to operate on screenshots rather than DOM or accessibility data.
- Made the 1D span helper accept array-like rows by converting objects that expose `tobytes()`.

## 2026-12-31 — Color-range selection and capture controls

- Added the color mode (`6`/`C`) to the selector. Clicks add sampled RGB colors; each sample matches pixels within its per-channel tolerance, and the combined mask is shown in a live overlay with a bounding box.
- Added per-sample tolerance adjustment (0–255) with optional all-sample synchronization, connected flood fill from the sampled points, inversion, transparent RGBA cutout or solid crop output, and color swatch management. Keyboard, slider, and wheel controls adjust the selection before capture.

## 2026-12-30 — Color-range selection and capture controls

- Added color mode to the selector toolbar and persisted capture-mode values. Users can sample multiple colors, adjust RGB channel tolerance per sample or across all samples, preview matches, and capture matching pixels.
- Added optional connected flood fill seeded by clicked samples, mask inversion, transparent RGBA cutout or solid bounding-box output, plus HUD swatches and keyboard/wheel controls.

## 2026-12-30 — Freeform polygon rendering

- Changed freeform selection clipping to use a closed `QPainterPath` built from floating-point polygon points; the outline remains drawn from the original polygon points.

## 2026-12-30 — Documentation organized

- Added the Terminal_TUI documentation layout.
- Moved the prior `recent.md` contents intact to [RECENT.md](RECENT.md).
- Moved the prior Claude paste investigation intact to [PROBLEMS_AND_FIXES.md](../incidents/PROBLEMS_AND_FIXES.md).
- Added code-derived current documentation under `md/core/`.

## 2026-12-30 — Multi-capture support

- Added an optional queued multi-capture workflow to the selector, with capture count badge, queued-region outlines, toast feedback, `M` finish/toggle, and `Ctrl+Z` undo.
- Expanded Capture Studio for thumbnail navigation, single/all-file clipboard actions, vertical stitch-and-copy, path copying, shot removal, and bulk saves. Multi-file clipboard data uses temporary PNGs and Windows `CF_HDROP`; OCR and single-shot actions use the active shot, while Claude copies the full queue.
- Changed the checked-in `last_capture_mode` preference from `rect` to `window`.

## Source history

The project history available in this repository was an undated `recent.md` implementation summary and a Claude paste issue/fix document. Their original contents are preserved in the linked history files. No source-code changes were made as part of this documentation reorganization.
