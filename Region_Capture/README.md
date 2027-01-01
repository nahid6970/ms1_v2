# Region Capture

A Windows desktop screenshot utility built with PyQt6 and Pillow. Capture one or more regions, windows, monitors, freeform selections, or matching color ranges; measure screen spans with the ruler; then copy, save, route captures to a destination folder, open them in a browser service, or extract text with offline OCR. The selector remembers its capture mode; the current default in `setting.json` is window.

## Documentation

- [AI context](md/core/AI_CONTEXT.md) — project purpose, runtime constraints, and source of truth.
- [Architecture](md/core/ARCHITECTURE.md) — startup and capture/action flow.
- [Features](md/core/FEATURES.md) — implemented behavior and known limits.
- [UI and UX](md/core/UI_UX.md) — dialogs, controls, shortcuts, and visual design.
- [Recent history](md/changelog/RECENT.md) — preserved project notes from `recent.md`.
- [Development history](md/changelog/DEV.md) — dated implementation history.
- [Problems and fixes](md/incidents/PROBLEMS_AND_FIXES.md) — preserved Claude paste investigation and fix notes.

## Run

Run `python region_screenshot.py` on Windows with Python 3.12 or newer. The source declares Pillow, PyQt6, pywin32, pytesseract, numpy, and easyocr in its inline script metadata. Core imports are checked at startup; the launcher currently attempts to install missing core dependencies using `uv` or pip. OCR libraries are optional/lazy integrations. The Claude helper uses `paste_to_claude.py` and pywin32/Windows Script Host.

Configuration is stored beside the script: `setting.json` holds remembered capture and OCR modes plus action icon SVGs; `folders.json` is read/written for destination folders and may be created when folders are saved.

This documentation describes behavior visible in the current source. Multi-monitor/high-DPI geometry and interactive service integrations still need verification on the target Windows setup; see [Recent history](md/changelog/RECENT.md).
