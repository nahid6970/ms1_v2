# Architecture

## Runtime flow

1. `main()` creates/reuses `QApplication`, applies the global QSS and font, then captures all screens with Pillow `ImageGrab`.
2. `RegionSelector.select()` opens a frameless, always-on-top selector spanning the Qt virtual desktop. It lazily enumerates windows when window selection is needed and returns a cropped Pillow image or cancellation.
3. `FolderChooser` displays the capture preview and action controls. Its `choice` determines the post-dialog path.
4. Clipboard and file actions are handled directly. OCR opens `OCRDialog`; OCR work runs in `OCRWorker` (`QThread`). Claude clipboard/browser setup is performed by the chooser and `paste_to_claude.py` is launched as a separate process.

## Main components

- `RegionSelector`: selection modes, monitor/window targeting, overlay drawing, crop/mask generation, keyboard handling.
- `FolderChooser`: preview, quick actions, service actions, destination folder grid, folder management menus, action icon settings entry point.
- `SettingsDialog`: per-action SVG editing, preview, reset, and invalid-SVG feedback.
- `CapturePreview`, `HeaderBar`, `CaptureActionTile`, `FolderCardButton`: reusable widgets used by Capture Studio.
- `OCRDialog` / `OCRWorker`: mode selection, asynchronous engine fallback, status and text actions.
- `paste_to_claude.py`: polls visible Chrome window titles, chooses a stable Claude window when found, foregrounds it, and sends Ctrl+V through `WScript.Shell`.

## Data and external effects

- `setting.json`: action icon SVG strings, `last_capture_mode`, `last_ocr_mode`.
- `folders.json`: list of destination paths (legacy string list also accepted) or folder records with path/color/name metadata.
- Clipboard publication uses Windows `CF_DIB` and `CF_HDROP` when available; the Qt clipboard is a fallback. Copy-plus-path also publishes text path data.
- Saved captures use timestamped PNG names. Copy-to-clipboard creates a durable temporary PNG for `CF_HDROP`.
- Browser integrations open Chrome/service URLs. Google Lens receives a copied image for manual paste. Claude paste is an attempted keystroke; the helper does not verify service acceptance.

## Error handling

The top-level capture flow displays a critical dialog for uncaught exceptions. Settings/folder persistence displays error dialogs. OCR reports engine status or errors in its dialog. The Claude helper writes diagnostics to `%TEMP%\claude_paste_debug.txt`.
