# AI Context

## Project purpose

Region Capture is a Windows screenshot utility. Its main workflow captures the full desktop image, lets the user select a shape or window, then presents actions for clipboard, files, browser services, and OCR.

## Current implementation

- Main entry point: `region_screenshot.py`; helper process: `paste_to_claude.py`.
- UI and event loop: PyQt6. Image capture, processing, and PNG output: Pillow.
- Core import checks occur before the GUI imports. If required modules are missing, `ensure_dependencies()` invokes `uv pip install` or `python -m pip install` at runtime.
- OCR engine imports are lazy. OCR executes in a `QThread`.
- Folder configuration is resolved relative to the script as `folders.json`; preferences and action SVGs are in `setting.json`.
- Windows-specific behavior includes clipboard formats, screen/window enumeration, launching services, and the Claude paste helper.

## Preferences and valid values

`last_capture_mode` accepts `rect`, `window`, `fullscreen`, or `freeform`, defaulting to `rect`. `last_ocr_mode` accepts `en`, `bn`, or `mixed`, defaulting to `en`. Invalid or absent values fall back to those defaults. Settings read/write errors are handled by the helpers in source.

## Documentation rules

Treat `md/core/` as the current code-derived description. Put dated changes in `md/changelog/` and failure investigations or fixes in `md/incidents/`. The source files are authoritative when prose disagrees. Historical documents retain their original claims and may describe superseded behavior; check their context before using them as current instructions.

## Known verification boundary

The repository includes source and configuration, but no automated test suite or captured runtime evidence. In particular, multi-monitor/high-DPI selection and external browser/service behavior are not established by static inspection alone.
