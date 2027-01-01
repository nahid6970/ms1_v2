# AI Context

## Project purpose

Region Capture is a Windows screenshot utility. Its main workflow captures the full desktop image, lets the user select a shape or window, then presents actions for clipboard, files, browser services, and OCR.

## Current implementation

- Main entry point: `region_screenshot.py`; helper process: `paste_to_claude.py`.
- UI and event loop: PyQt6. Image capture, processing, and PNG output: Pillow.
- Core import checks occur before the GUI imports. If required modules are missing, `ensure_dependencies()` invokes `uv pip install` or `python -m pip install` at runtime.
- OCR engine imports are lazy. OCR executes in a `QThread`.
- Folder configuration is resolved relative to the script as `folders.json`; preferences and action SVGs are in `setting.json` and `temp.json`.
- Windows-specific behavior includes clipboard formats, screen/window enumeration, launching services, and the Claude paste helper.

## Preferences and valid values

`last_capture_mode` accepts `rect`, `window`, `element`, `fullscreen`, `freeform`, `color`, or `ruler`; the current `setting.json` value is `window` and the code fallback is `rect`. `last_ocr_mode` accepts `en`, `bn`, or `mixed`, defaulting to `en`. Invalid or absent values fall back to those defaults. Settings read/write errors are handled by the helpers in source. Multi-capture and color-range/ruler options are per-session selector state and are not persisted.

## Color-range capture update

The selector adds a color mode (`6`/`C`) that samples one or more screen colors and selects pixels when each RGB channel is within that sample's tolerance (0–255). Sample masks are combined; optional connected flood fill keeps only matches connected to sampled seed points, and inversion flips the mask. Capture returns the bounding box as either an RGBA transparent cutout or an ordinary crop. The HUD provides swatches, per-range or synchronized tolerance, flood, cutout, invert, clear, and capture controls. These settings are session-only. See [Features](FEATURES.md) and [UI and UX](UI_UX.md).

## Screen ruler update

Ruler mode (`7`/`U`) measures screen-pixel spans. Hover measurement scans outward from the cursor until sampled RGB values differ from the cursor color by more than the adjustable tolerance (initially ±12, clamped to 0–120); axis controls select horizontal, vertical, or both spans. Dragging measures a manual rectangle. A click/release copies the hover measurement to the clipboard, while Enter/Space also copies it; a sufficiently large drag can be captured with Enter/Space. Axis shortcuts are Tab to cycle, `X` horizontal, `Y` vertical, and `B` both. Tolerance changes by three with `+`/Up, `-`/Down, or wheel, by one with Shift+keyboard or Ctrl+wheel. Ruler settings are session-only. See [Features](FEATURES.md) and [UI and UX](UI_UX.md).

## Multi-capture update

The selector can queue multiple captures during one session. `RegionSelector.select()` returns the queued image list (or `None` on cancel); the chooser previews the active shot and supports copying all shots, copying one, stitching them vertically into one bitmap, copying temporary file paths, saving all, and removing shots from the thumbnail context menu. OCR and single-shot copy operate on the active shot; the Claude action copies the full queue. See [Features](FEATURES.md) and [Architecture](ARCHITECTURE.md) for the flow and clipboard formats.

## Element-selection update

Element mode (`5`/`E`) detects visual rectangular targets from the screenshot inside the hovered window. It combines scored four-edge boundary candidates with local color-component candidates for borderless content, suppresses likely texture noise, clusters overlaps, and returns a compact nested list from smaller target to larger container. The window itself is appended as a fallback when it is not already represented. Detection is image-based and does not inspect DOM or accessibility trees; candidate quality can vary with screenshot content and should be verified on target displays.

## Documentation rules

Treat `md/core/` as the current code-derived description. Put dated changes in `md/changelog/` and failure investigations or fixes in `md/incidents/`. The source files are authoritative when prose disagrees. Historical documents retain their original claims and may describe superseded behavior; check their context before using them as current instructions.

## Known verification boundary

The repository includes source and configuration, but no automated test suite or captured runtime evidence. In particular, multi-monitor/high-DPI selection and external browser/service behavior are not established by static inspection alone.
