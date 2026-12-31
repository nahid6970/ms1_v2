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

Desktop automation operates on the user's screen using screenshots, detected element IDs, OCR, coordinates, keyboard and mouse events. `take_screenshot` accepts `annotate` and `show_grid` toggles, a physical virtual-screen `region` (`[x, y, width, height]`) or 1-based `monitor`, plus `max_width`, `img_format` (`png`, `jpeg`, `webp`) and `quality` options. The grid defaults on; set `show_grid=false` for a cleaner view. Width reduction happens after annotations, so ruler labels and element coordinates still describe physical pixels. Auto-named captures and click-debug images are pruned to the latest 30 matching files; explicit save paths are retained.

Element IDs refer to the cached result from the most recent annotated screenshot. The cache records the capture time and foreground window; clicking warns if that window changed or the cache is older than two minutes. Detection is limited to 1.5 seconds and can return a partial element list. Coordinates and OCR bounds have DPI and virtual-screen handling. Windows typing sends Unicode including non-BMP characters, treats newline and tab as key events, and supports punctuation/literal-plus hotkeys. Clipboard reads/writes use native Unicode clipboard APIs with lock retries; window focus is verified after several Windows foreground-lock fallbacks. Use the browser tool path for web pages when available; use screenshots/coordinates for native desktop UI.

## Screen Paint

`/paint` launches a transparent PyQt6 virtual-desktop overlay. It includes pen/pencil/marker, line/arrow/shapes/text/eraser, palette/custom color, width control, undo/redo, clear, full virtual-desktop PNG save and toolbar toggle. F8 enables/disables real Win32 click-through so desktop clicks can pass through the drawing while the separate floating toolbar remains clickable; use `screen_paint_control` with `clickthrough` to pass clicks through and `draw` to restore drawing (the control API also accepts `passthrough` as an alias).

AI drawing uses `screen_paint_draw`. Coordinates default to physical screen pixels, matching `take_screenshot` and UIA, and are mapped per monitor to overlay logical coordinates for mixed-DPI layouts; callers can set `coord_space="logical"` when supplying Qt logical screen coordinates. Freehand point lists are validated and converted to numeric pairs. The overlay uses a high-DPI canvas, and its JSONL IPC waits for complete newline-terminated UTF-8 commands. Command IPC and paint state live under `screenshots/`.

## UX invariants and known friction

- Maintain consistent keyboard interaction and non-TTY behavior when changing pickers or prompt handling.
- Browser `@ref` values are snapshot-scoped; refresh the snapshot after navigation or when a selector fails.
- OCR depends on both a Python wrapper and system Tesseract. Desktop capture/automation may be unavailable without an interactive display.
- Startup checks can install missing `prompt_toolkit`; account encryption and GUI features use optional dependencies.
- Detailed historical behavior notes include [terminal input fixes](../Recentfixes.md), [usage tracking](../USAGE_TRACKING_GUIDE.md), [browser automation](../BROWSER_AUTOMATION_GUIDE.md), and [screenshot automation](../screenshot_feature.md).
