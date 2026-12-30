# UI and UX

## Capture selector

The application opens a frameless, topmost overlay over the virtual desktop. A compact capture toolbar exposes rectangle, window, full screen, freeform, and a multi-capture toggle. The selector defaults to the saved mode (`window` in the current settings). In multi-capture mode, queued regions receive numbered dashed outlines, the toolbar badge shows the count, and short toast messages explain capture/undo/finish actions. `M` toggles multi-capture; `Ctrl+Z` undoes the last queued shot; Enter finishes a nonempty queue; `Esc` cancels. Mode shortcuts are documented in [Features](FEATURES.md).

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
