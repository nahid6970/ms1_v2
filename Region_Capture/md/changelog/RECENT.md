# 1. Project DNA (Permanent)

## 2027-01-02 — Ruler measurement label placement

- Reworked ruler dimension pills to use consistent measured rectangles and draw around the crosshair in opposite quadrants. Placement stays within an inset of the active monitor and separates the labels when their rectangles would overlap.

## 2027-01-02 — Screen ruler / scale mode

- Added ruler mode (`7`/`U`) with live horizontal and vertical measurements between color edges, an adjustable RGB tolerance, axis selection, and manual drag measurements.
- Hover measurements and manual drag dimensions are shown in screen pixels; click/release copies the hover result, while Enter/Space copies the current measurement or captures a sufficiently large manual rectangle.

## 2026-12-31 — Element detection refinement

- Reworked element-mode detection to score closed four-side rectangular boundaries using edge coverage and local smoothness, reducing accidental candidates from photo and text texture.
- Added local, bounded color-component candidates for borderless content such as icons, avatars, and text blocks; overlapping detections are clustered and filtered into a compact child-to-parent hierarchy, with the hovered window retained as a fallback.
- Added array compatibility in the 1D run-span helper. Element detection remains screenshot-based and does not use browser DOM or accessibility metadata.

## 2026-12-31 — Color-range selection and capture controls

- Added a selector mode (`6`/`C`) that samples multiple screen colors and unions pixels whose RGB channels each fall within that sample's 0–255 tolerance. The live overlay previews the mask and its bounds; capture uses the full-resolution mask.
- Added individually adjustable or synchronized tolerances, optional connected flood fill from sample points, mask inversion, and output as either an alpha-masked RGBA cutout or a solid bounding-box crop. The color HUD includes sample swatches and clear/capture controls; Enter/Space captures, `G`/`T`/`I` toggle mask options, `+`/Up and `-`/Down adjust tolerance, and Delete/Backspace or Ctrl+Z removes the active sample.
- Updated settings persistence to read from both `setting.json` and `temp.json`, merging them, and directing saves to `temp.json`.

## 2026-12-30 — Color-range capture

- Added a color selection mode (`6`/`C`) that samples multiple RGB colors, previews tolerance-based matches, and captures the matching pixels as a transparent cutout or solid bounding-box crop.
- Added per-sample tolerance controls, optional synchronized tolerance, connected flood fill from sample points, mask inversion, color swatches, and keyboard/wheel controls.

## 2026-12-30 — Freeform polygon rendering

- Updated freeform selection rendering to build its clipping mask from a closed `QPainterPath` using floating-point polygon points. The visible lasso outline continues to draw from the sampled points.

## 2026-12-30 — Multi-capture and selector badge

- Added an optional multi-capture selector mode with queued region/window/full-screen/freeform captures, numbered outlines, a live count badge, toast feedback, `M` toggle, and `Ctrl+Z` undo. Enter or toggling off finishes a nonempty queue.
- Capture Studio now previews/switches queued shots with thumbnails and supports copying all files, copying one shot, vertical stitch-and-copy, copying paths, saving all, and removing individual shots. Bulk clipboard uses temporary PNGs and Windows `CF_HDROP`; bulk folder saves use numbered names. OCR and single-shot actions use the active shot; Claude copies the full queue.
- Set `last_capture_mode` to `window` in `setting.json`; the fallback for missing/invalid settings remains rectangle mode.

Windows screenshot utility built with PyQt6 and Pillow, using a single Qt event loop with modular dialogs for region selection, destination actions, folder management, and lazy OCR. Its goal is to capture a screen region quickly and copy, save, move, open, search, or extract text from it.

# 2. Latest Implementation

- `region_screenshot.py` — Capture Studio now uses a compact dark interface with an image preview, quick copy/save actions, browser/Claude/Lens/OCR send tiles, destination cards, and a right-click destination menu with Rename, Change Color, Open Folder, and Remove. Action SVG settings include live previews and invalid-markup status. Keyboard actions include Enter/Ctrl+C to copy, Ctrl+Shift+C for copy + path, Ctrl+S for Save As, Ctrl+O for OCR, and Esc to close.
- `region_screenshot.py` — Capture mode is remembered in `setting.json` (`last_capture_mode`) and restored on the next launch. Window enumeration is deferred until window mode is needed, the selector reuses its base pixmap across paints/resizes, and `SCREENSHOT_DEBUG=1` enables startup timing messages.
- `region_screenshot.py` — Added offline OCR with remembered language mode (`last_ocr_mode`: `en`, `bn`, or `mixed`). English tries Windows OCR, Tesseract, then EasyOCR; Bangla uses the same order; mixed mode tries Tesseract, EasyOCR, then Windows English OCR as fallback. Windows OCR uses the optional `winocr` wrapper when present, otherwise a built-in PowerShell/Windows.Media.Ocr bridge. Tesseract and EasyOCR remain optional fallback engines; Bangla or mixed recognition needs suitable Bangla language data in Tesseract or EasyOCR. OCR preprocessing handles alpha, small/large captures, padding, and dark screenshots; the dialog shows engine/time status and supports rerun, copy, and copy-and-close.
- `setting.json` — Added defaults for `last_capture_mode` (`rect`) and `last_ocr_mode` (`en`); both preferences are updated as the user changes modes.
- `region_screenshot.py` — Replaced Tkinter/bootstrap flow with PyQt6; added cyberpunk QSS, explicit screenshot action row, “MOVE TO FOLDER”, a four-column destination grid with native default folder icons, restart/settings controls, responsive OCR worker, and right-click folder menus for Rename/Color/Remove.
- `region_screenshot.py` — Added a capture-mode toolbar with rectangle (default), window, full-screen, and freeform snips. Window mode highlights visible, non-cloaked top-level windows; full-screen mode selects a monitor or all monitors; freeform mode creates a transparent alpha mask around the lasso. Shortcuts: 1/R rectangle, 2/W window, 3/F full screen, 4/L freeform, Esc cancel, and A/Enter all monitors in full-screen mode. Full-screen mode on a single monitor captures immediately.
- `paste_to_claude.py` — Updated Claude/Chrome detection to wait up to 60 seconds for a stable Claude window title, prefer a loaded “New chat” title, foreground and verify Chrome, then send Ctrl+V through `WScript.Shell.SendKeys`. If no Claude title appears, it falls back to a visible Chrome window. Debug output remains in `%TEMP%\\claude_paste_debug.txt`; a foreground-confirmed attempt does not guarantee that Claude accepted the paste.

# 3. Critical Context

- Theme constants and styling follow `C:\@delta\ms1\md\THEME_GUIDE.md`.
- `BASE_DIR = Path(__file__).resolve().parent` keeps `folders.json` relative to the script.
- OCR imports remain lazy and run in `QThread`; EasyOCR is preferred with pytesseract fallback.
- Startup no longer calls `install_deps.bootstrap()`; dependencies must already be installed.
- Action results are represented by `FolderChooser.choice`; selecting a destination folder saves the in-memory crop directly.
- Folder display names are stored as optional `name` fields; renaming does not change the actual filesystem path.
- Destination card colors now appear as consistent card borders; all destination icons intentionally use the native Windows folder icon.
- Native folder icons are color-tinted with the saved color, and icon/name spacing is compact.
- Destination cards use borderless dark rounded panels with compact icon/caption spacing; folder colors remain on the icon and caption.
- The chooser header has `TEMP IMAGES`, Settings, and Restart; folder editing is exclusively through right-click context menus (no Edit toggle).
- OCR runs asynchronously in a worker thread and falls through the configured offline engines when an engine is missing, errors, or returns no text. Cached EasyOCR readers are reused; language selection and status are persisted in `setting.json`.
- Google Lens copies a durable Windows CF_DIB bitmap before opening `https://lens.google.com/`, allowing manual Ctrl+V on the Lens page.
- The Copy action publishes both CF_DIB and CF_HDROP, so image editors get pixels and Windows Explorer can paste a PNG file.

# 4. Pending Task

Run the script interactively and verify region coordinates, multi-monitor/high-DPI behavior, and each action button on the target Windows setup.
