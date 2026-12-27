# Feature Specifications

The detailed documents below are preserved as the source of feature behavior and implementation notes. Status labels summarize the documents' stated condition and have not been revalidated against the current code.

## Bounded File Line Reading
**Status:** Implemented (`gemini_cli.py`)
**Description:** The `read_file_lines` tool reads a one-based range from a local text file, returning line-numbered output. Defaults to lines 1–200 and limits each call to 500 lines.
**Implementation:** Registered in the shared function catalog and dispatched through the workspace-relative path resolver.

## Browser automation
**Status:** Implemented according to existing guides
**Description:** Browser interaction through agent-browser, including page inspection, selectors, and form workflows.
**Documentation:** [Browser automation guide](BROWSER_AUTOMATION_GUIDE.md), [integration plan](AGENT_BROWSER_INTEGRATION.md), [form inspection setup](BROWSER_FORM_INSPECTION_SETUP.md), [ready notes](BROWSER_AUTOMATION_READY.md), [accessibility references](ACCESSIBILITY_REF_SOLUTION.md).

## Usage tracking and refresh
**Status:** Implemented (`gemini_cli.py`)
**Description:** Global model usage tracking in `model_prefs.json` and per-account today/overall usage tracking in `account_usage.json` (gitignored). `/usage [account]` opens an interactive table viewer matching `/mm` and `/tool` with an `ALL ACCOUNTS` summary row, live model preview footer, `Enter` drill-down (with share `%` and bars), `S` sort cycling (`Today`/`Overall`/`Name`), `R` live refresh, ASCII bar fallback for non-UTF-8 terminals, and plain-text fallback when non-TTY.
**Documentation:** [Usage tracking guide](USAGE_TRACKING_GUIDE.md), [reload fix](USAGE_RELOAD_FIX.md), [refresh key feature](REFRESH_KEY_FEATURE.md), [refresh fix notes](REFRESH_FIX_FINAL.md).

## Screenshot and desktop interaction
**Status:** Documented
**Description:** Screenshot-based interaction and related improvements.
**Documentation:** [Screenshot feature](screenshot_feature.md), [screenshot improvements](SCREENSHOT_IMPROVEMENTS.md).

## Screen paint overlay
**Status:** Implemented (`screen_paint.py`, `gemini_cli.py`)
**Description:** Transparent PyQt6 full-desktop annotation overlay launched via `/paint`, `screen_paint` tool, or `python screen_paint.py`. Includes Pen (`1`), Pencil (`2`), Marker (`3`), Line (`4`), Arrow (`5`), Rect (`6`), Ellipse (`7`), Text (`8`), Eraser (`9`), 10-color palette + custom picker, 1–40 px width slider + mouse wheel, Undo/Redo, Clear, Save PNG to `screenshots/`, and Tab toolbar toggle. Supports live AI drawing via `screen_paint_draw` / `screen_paint_control` over a local IPC queue (`screenshots/.paint_commands.jsonl`, `.paint_overlay.pid`), launched detached via `Win32_Process.Create` on Windows so drawings persist after Codex turns end.
**Documentation:** [README](../README.md).

## Codex CLI & MCP tool bridge
**Status:** Implemented (`gemini_cli.py`, `codex_mcp_server.py`)
**Description:** Runs local `codex:*` models via `codex exec --json --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check`, with model discovery from `~/.codex/models_cache.json`, transcript `codex_thread_id` persistence, `/codex` and `/effort` commands (with autocomplete and interactive picker), and a stdio MCP server exposing 39 non-overlapping CLI tools (including `double_click*`, `right_click*`, `list_windows`/`focus_window`, `get_clipboard`/`set_clipboard`, `wait_ms`, `screen_paint*`, `keyboard_type` `clear_first`/`press_enter`, and `@ref`-aware `browser_*` descriptions) with MCP `image` return blocks for `take_screenshot`/`inspect_image` and cached element IDs (`screenshots/.last_elements.json`).
**Documentation:** [README](../README.md), [Integrations](INTEGRATIONS.md), [AI context](AI_CONTEXT.md).

## Gemini model testing and visibility
**Status:** Implemented
**Description:** `/test` loads the saved Gemini account if needed, checks up to five Gemini models concurrently, skips Codex models, hides failures from `/mm`, and restores models that pass.
**Documentation:** [README model testing notes](../README.md#commands-inside-the-repl), [Integrations](INTEGRATIONS.md).

## Integrations
**Status:** Documented
**Description:** Connections to Gemini Live, Pi, and Codex CLI.
**Documentation:** [Integrations](INTEGRATIONS.md), [Pi failover setup](../pi/gemini-failover-setup.md).
