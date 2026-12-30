# Development Changelog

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
