# UI and UX

## Capture selector

The application opens a frameless, topmost overlay over the virtual desktop. A compact capture toolbar exposes the four modes: rectangle, window, full screen, and freeform. The selection overlay provides visual feedback for the active selection/window/monitor. `Esc` cancels; mode shortcuts are documented in [Features](FEATURES.md).

## Capture Studio

`FolderChooser` is titled “CAPTURE STUDIO”. It presents a capture preview, quick actions for clipboard/copy plus path/save as, service tiles for Chrome/Claude/Google Lens/OCR, and a destination-folder area with an add-folder action. Header controls include settings and restart. Folder edit actions are available from the folder context menu. The UI uses a dark cyberpunk palette with cyan/yellow accents and JetBrainsMono NFP when available.

## Action icon settings

The settings dialog is titled “Action Icons Settings”. Each configured action has an SVG editor, rendered preview, status (`CUSTOM SVG`, `INVALID SVG`, or `DEFAULT`), and reset control. Invalid SVG is indicated instead of rendered as a valid custom icon.

## OCR dialog

The “OCR Text Extractor” dialog shows engine/status text, English/Bangla/mixed mode buttons, a text area, re-run, copy text, copy and close, and close actions. Copy controls become enabled when usable text is available.

## Interaction details

The chooser supports keyboard actions for copy (`Enter`/`Ctrl+C`), copy plus path (`Ctrl+Shift+C`), Save As (`Ctrl+S`), OCR (`Ctrl+O`), and close (`Esc`) as recorded by the implemented shortcut wiring. Folder display names and colors can be adjusted independently from the filesystem path.

## Style references and verification

Palette values and component styling are defined in `region_screenshot.py`; its comment names an external `THEME_GUIDE.md`, which is not present in this repository. This description is based on source-defined UI and is not a claim of interactive visual testing.
