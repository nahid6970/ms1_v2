# UI and UX

## Capture selector

In element mode, hovering highlights the best detected screenshot-based target; Up/Down or the wheel moves through smaller-to-larger nested candidates, and clicking captures the highlighted box. Detection uses visual edges and local color regions, not DOM or accessibility metadata.

The application opens a frameless, topmost overlay over the virtual desktop. A compact capture toolbar exposes rectangle, window, full screen, freeform, element, color-range, ruler, and a multi-capture toggle. The selector defaults to the saved mode (`window` in the current settings). Color mode adds a floating HUD with tolerance slider and per-sample swatches, synchronized tolerance, flood-fill, cutout, invert, clear, and capture controls. Clicking samples additional colors; the live overlay marks matching pixels and previews the selection bounds. `+`/Up and `-`/Down adjust tolerance (Shift uses single-unit keyboard steps); wheel adjusts by five, Ctrl+wheel by one, and Shift+wheel synchronizes all samples. `G`, `T`, and `I` toggle flood, cutout, and inversion. Ruler mode adds a floating HUD for horizontal, vertical, or combined measurements and color-edge tolerance. Hover draws guides and pixel labels for spans bounded by RGB changes; the dimension pills sit in balanced opposite quadrants around the crosshair, remain within the current monitor's inset bounds, and are repositioned to avoid overlapping each other. Dragging previews a manual rectangle measurement. Click/release copies the hover measurement, and Enter/Space copies it or captures a sufficiently large drag. Tab cycles axes; `X`, `Y`, and `B` choose horizontal, vertical, and both; `+`/Up and `-`/Down adjust tolerance (Shift uses single-unit keyboard steps), and the wheel adjusts by three (Ctrl+wheel by one). In multi-capture mode, queued regions receive numbered dashed outlines, the toolbar badge shows the count, and short toast messages explain capture/undo/finish actions. `M` toggles multi-capture; `Ctrl+Z` undoes the last queued shot (or removes a color sample in color mode); Enter/Space captures a color selection; `Esc` cancels. Mode shortcuts are documented in [Features](FEATURES.md).

## Capture Studio

`FolderChooser` is titled “CAPTURE STUDIO”. For one image it presents the existing preview and quick actions. For multiple images it grows vertically and adds a horizontal thumbnail strip; click a thumbnail to switch the preview, or right-click to copy/remove a shot. The primary copy action copies all images; additional controls copy the active shot or stitch all shots vertically into one bitmap. Copy Paths and Save All As replace the single-image labels. Left/right switches shots; Enter/Ctrl+C copies all and Ctrl+S saves all. OCR uses the active preview, while Claude copies the full queue. Header controls include settings and restart, and folder edit actions remain in the folder context menu. The UI uses a dark cyberpunk palette with cyan/yellow accents and JetBrainsMono NFP when available.

## Action icon settings

The settings dialog is titled “Action Icons Settings”. Each configured action has an SVG editor, rendered preview, status (`CUSTOM SVG`, `INVALID SVG`, or `DEFAULT`), and reset control. Invalid SVG is indicated instead of rendered as a valid custom icon.

## OCR dialog

The “OCR Text Extractor” dialog shows engine/status text, English/Bangla/mixed mode buttons, a text area, re-run, copy text, copy and close, and close actions. Copy controls become enabled when usable text is available.

## Interaction details

The chooser supports keyboard actions for copy (`Enter`/`Ctrl+C`), copy plus path (`Ctrl+Shift+C`), Save As (`Ctrl+S`), OCR (`Ctrl+O`), and close (`Esc`) as recorded by the implemented shortcut wiring. Folder display names and colors can be adjusted independently from the filesystem path.

## Style references and verification

Palette values and component styling are defined in `region_screenshot.py`; its comment names an external `THEME_GUIDE.md`, which is not present in this repository. This description is based on source-defined UI and is not a claim of interactive visual testing.
