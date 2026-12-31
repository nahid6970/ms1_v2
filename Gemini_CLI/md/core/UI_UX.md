# UI and UX (Current)

The current UI is a terminal-first Python interface with optional PyQt6 windows and a separate screen annotation overlay. The code is the final reference; older UI writeups under `md/` preserve detailed behavior and prior fixes.

## Terminal interaction

- `main()` detects the host environment and prepares an interactive prompt. `prompt_toolkit` supports completion, history, and paste behavior; fallback input paths exist for POSIX/Termux and Windows.
- `/help` lists commands. `/mm`, `/api`, `/tool`, `/usage`, and `/failover` open interactive pickers/tables. Slash completion is defined in the prompt completer.
- `/device` reports the detected environment; stored legacy device mode does not override detection.
- `/usage` supports account overview and model detail, sort cycling and refresh in interactive TTY mode, with a text fallback when not attached to a TTY.
- `-gui` selects the optional PyQt6 response window. The dependency check for this feature may try to install PyQt6 if unavailable.

## One-shot and app output

- `-p/--prompt` runs a request without entering a multi-turn prompt loop.
- `--raw-output` wraps raw Markdown output in `__APP_RESPONSE_BEGIN__` and `__APP_RESPONSE_END__` markers for a host renderer.
- `--load-transcript` and `--save-transcript` support app-managed session continuity.
- `--no-notify` and `--no-memory` disable the respective process-level features.

## Browser vs desktop UI

Browser automation operates on the browser DOM/accessibility tree through the external `agent-browser` tool. `browser_snapshot()` returns the current tree and accessibility references such as `@e123`; `browser_inspect_form()` inspects form fields. CSS selectors and refs are browser targets, and refs can become stale after a page update.

Desktop automation operates on the user's screen using screenshots, detected element IDs, OCR, coordinates, keyboard and mouse events. Element IDs refer to the cached result from the most recent annotated screenshot. Coordinates and OCR bounds have DPI and virtual-screen handling. Use the browser tool path for web pages when available; use screenshots/coordinates for native desktop UI.

## Screen Paint

`/paint` launches a transparent PyQt6 full-desktop overlay. The overlay includes pen/pencil/marker, line/arrow/shapes/text/eraser, palette/custom color, width control, undo/redo, clear, save-to-PNG and toolbar toggle. AI drawing and controls use `screen_paint_draw` and `screen_paint_control`; command IPC and element cache live under `screenshots/`.

## UX invariants and known friction

- Maintain consistent keyboard interaction and non-TTY behavior when changing pickers or prompt handling.
- Browser `@ref` values are snapshot-scoped; refresh the snapshot after navigation or when a selector fails.
- OCR depends on both a Python wrapper and system Tesseract. Desktop capture/automation may be unavailable without an interactive display.
- Startup checks can install missing `prompt_toolkit`; account encryption and GUI features use optional dependencies.
- Detailed historical behavior notes include [terminal input fixes](../Recentfixes.md), [usage tracking](../USAGE_TRACKING_GUIDE.md), [browser automation](../BROWSER_AUTOMATION_GUIDE.md), and [screenshot automation](../screenshot_feature.md).
