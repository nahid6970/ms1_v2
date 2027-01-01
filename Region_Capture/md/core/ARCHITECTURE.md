# Architecture

## Runtime flow

1. `main()` creates/reuses `QApplication`, applies the global QSS and font, then captures all screens with Pillow `ImageGrab`.
2. `RegionSelector.select()` opens a frameless, always-on-top selector spanning the Qt virtual desktop. It lazily enumerates windows when window selection is needed and returns a list of captured Pillow images or cancellation. In normal mode the list has one image; multi-capture keeps the selector open between captures.
3. `FolderChooser` displays the active capture preview and, for multiple captures, a thumbnail strip. Its `choice` determines the post-dialog path; it retains the possibly edited image list for bulk saving.
4. Clipboard and file actions are handled directly. OCR opens `OCRDialog`; OCR work runs in `OCRWorker` (`QThread`). Claude clipboard/browser setup is performed by the chooser and `paste_to_claude.py` is launched as a separate process.

## Main components

- `RegionSelector`: selection modes, monitor/window targeting, overlay drawing, crop/mask generation (freeform masks use a closed `QPainterPath` built from floating-point polygon points; color mode computes tolerance masks, optional connected flood masks, and cutout crops; ruler mode scans screen RGB pixels to find color-bounded spans and supports manual rectangle measurement), keyboard handling.
- `ElementDetector`: analyzes the screenshot crop for the hovered window. It scores closed rectangular edge boundaries and local color-connected content, filters likely texture noise, clusters overlapping boxes, and returns nested candidates ordered from smaller to larger; the selector appends the window box as a fallback.
- `FolderChooser`: preview, quick actions, service actions, destination folder grid, folder management menus, action icon settings entry point.
- `SettingsDialog`: per-action SVG editing, preview, reset, and invalid-SVG feedback.
- `CapturePreview`, `HeaderBar`, `CaptureActionTile`, `FolderCardButton`: reusable widgets used by Capture Studio.
- `OCRDialog` / `OCRWorker`: mode selection, asynchronous engine fallback, status and text actions.
- `paste_to_claude.py`: polls visible Chrome window titles, chooses a stable Claude window when found, foregrounds it, and sends Ctrl+V through `WScript.Shell`.

## Data and external effects

- `setting.json` and `temp.json`: action icon SVG strings, `last_capture_mode`, `last_ocr_mode`. Layered settings loading merges both files, with `temp.json` shadowing `setting.json`.
- `folders.json`: list of destination paths (legacy string list also accepted) or folder records with path/color/name metadata.
- Clipboard publication uses Windows `CF_DIB` and `CF_HDROP` when available; the Qt clipboard is a fallback. Multi-copy uses a `CF_HDROP` list of temporary PNGs, omitting `CF_DIB` so multi-file-aware apps can receive every image. Copy-paths also publishes newline-separated Unicode paths. Single-image copy retains bitmap and file-drop behavior.
- Saved captures use timestamped PNG names. Bulk folder saves use a shared timestamp and numbered suffixes. Clipboard file-drop operations create durable temporary PNGs under `%TEMP%\screenshot_temp`.
- Multi-capture state lives in the selector/chooser session. The chooser can copy one shot, copy all shots, vertically stitch all shots into one bitmap, copy their paths, save all remaining shots, or remove a shot. OCR and single-shot actions use the active preview image; Claude copies the full queue before opening its chat URL.
- Color-range selection state also lives in the selector session. For each sampled RGB color, pixels match when all three channel differences are within that sample's tolerance; sample masks are combined. Optional scanline flood fill keeps matches connected to sampled seed points, and inversion flips the resulting mask. Capture returns the mask's bounding box as either an alpha-masked RGBA cutout or a solid crop. A downscaled preview mask is used for the live overlay while final capture masking uses the full-resolution image.
- Browser integrations open Chrome/service URLs. Google Lens receives a copied image for manual paste. Claude paste is an attempted keystroke; the helper does not verify service acceptance.

Element selection is screenshot-based: the detector uses edge continuity and smoothness to find rectangular boundaries, plus bounded local color flood fills for borderless content. It scores and deduplicates candidates, then exposes a child-to-parent hierarchy for hover and depth navigation. It does not query browser DOM or desktop accessibility APIs.

Ruler mode keeps a full-resolution RGB buffer and scans outward from the pointer along the selected axes until a pixel differs from the cursor color by more than the tolerance. Manual drags show width/height in screen pixels; click/release copies the hover measurement to the clipboard. Ruler settings are session-only.

## Error handling

The top-level capture flow displays a critical dialog for uncaught exceptions. Settings/folder persistence displays error dialogs. OCR reports engine status or errors in its dialog. The Claude helper writes diagnostics to `%TEMP%\claude_paste_debug.txt`.
