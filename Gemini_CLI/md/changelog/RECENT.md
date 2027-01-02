# Recent Development History

## [2027-01-03] - Add persistent Gemini Live text-only mode
- Added `--live-text-only` and the `/live text|voice|toggle` command. The preference is stored as `live_text_only` in model preferences and defaults to off.
- Live requests in text-only mode ask for compact structured text and send a `text_only` flag to the Node bridge, which skips audio output payloads while retaining text transcription events.
- Gemini Live desktop CLI settings can enable the mode for `live:*` models.
**Files Modified:** `gemini_cli.py`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/changelog/RECENT.md`, `statusbar/gemini-live-app/server.js`, `statusbar/gemini-live-app/src/main.jsx`.

## [2027-01-01] - Add `mouse_hold` and `keyboard_hold` long-press tools
- Added `os_mouse_hold()` / `mouse_hold(x?, y?, duration_ms=3000, button="left", modifiers="")` and `os_keyboard_hold()` / `keyboard_hold(key, duration_ms=3000)` in `gemini_cli.py` (50–30000 ms, guaranteed release in `finally`).
- Registered both tools in `FUNCTIONS`, `execute_tool()`, `tools.json`, and the Codex MCP prompt hint so Gemini, Gemini Live (`live:*`), Codex (`codex:*`), and other shared-tool callers can perform long-press and key-hold actions.
- Updated `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, and `md/changelog/RECENT.md`.
**Files Modified:** `gemini_cli.py`, `tools.json`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Integrate Gemini Live models (`live:*`) via Terminal TUI Node bridge
- Added `LIVE_MODEL_PREFIX` (`live:`), `LIVE_MODELS` (`gemini-4-live`, `gemini-3.8-live`, `gemini-3.1-flash-live-preview`), `is_live_model()`, `strip_live_model_prefix()`, `list_live_models()`, `_check_live_bridge_health()`, and `_ensure_live_bridge_running()` in `gemini_cli.py`, reusing Terminal TUI's local Node bridge (`http://127.0.0.1:18766`, auto-started when reachable script exists).
- Added `GeminiLiveClient.run_turn()` to stream NDJSON from `/live-turn`, execute CLI tool calls via `execute_tool()`, and forward `take_screenshot`/`inspect_image` image bytes alongside `function_responses` to `/live-tool-result` so Live models can visually see screenshots.
- Wired `live:*` into `/mm` (`Live` group, recommended), `refresh_model_cache()`, `short_model_name()` / `short_model_label()`, `record_model_usage()` (`"gemini-live"` account label), `run_turn()` (including `--raw-output` delimiters), and guards for `/testapi`, token count, and Pi failover sync.
- Updated `md/core/FEATURES.md`, `md/core/ARCHITECTURE.md`, `md/core/AI_CONTEXT.md`, `md/INTEGRATIONS.md`, and `md/changelog/RECENT.md`.
**Files Modified:** `gemini_cli.py`, `md/core/FEATURES.md`, `md/core/ARCHITECTURE.md`, `md/core/AI_CONTEXT.md`, `md/INTEGRATIONS.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Apply current Terminal TUI Codex profile on every turn
- `CodexExecClient` now rereads `%USERPROFILE%\\.terminal_tui\\codex_profile.ps1` for each turn and applies its quoted `$env:CODEX_HOME` when the configured directory exists.
- Codex account/profile changes made in Terminal TUI now take effect on the next Codex request without restarting the Gemini CLI proxy; missing or invalid profile settings preserve the inherited subprocess environment.
- Updated current architecture and integration documentation.
**Files Modified:** `gemini_cli.py`, `md/core/AI_CONTEXT.md`, `md/core/ARCHITECTURE.md`, `md/INTEGRATIONS.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Improve Screen Paint multi-monitor drawing and click-through
- Screen Paint now saves the full virtual-desktop capture with annotations and uses a high-DPI canvas with per-monitor physical-to-logical coordinate mapping for AI drawing. `screen_paint_draw` accepts `coord_space="physical"` by default (matching screenshot/UIA coordinates) or `"logical"`, and validates/normalizes point pairs before sending them to the overlay.
- Added real Win32 click-through control while keeping the floating toolbar clickable; F8 toggles click-through, and `screen_paint_control` supports `clickthrough` (also accepting the `passthrough` alias) and `draw` to re-enable drawing.
- Improved overlay lifecycle/toolbar visibility and made JSONL IPC consume only complete newline-terminated UTF-8 commands, including multibyte text.
- Updated current Screen Paint feature, architecture and UI documentation.
**Files Modified:** `gemini_cli.py`, `screen_paint.py`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/core/UI_UX.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Expand screenshot capture and harden Windows desktop input
- Extended `take_screenshot` with grid control, physical-pixel region crops, 1-based monitor selection, optional width downscaling, PNG/JPEG/WebP output, and bounded retention of auto-generated captures/debug images (30 files).
- Made UIA element detection region-aware and time-bounded (1.5 seconds); screenshot element cache now stores capture time and foreground HWND so clicks can warn when the window changed or the cache is over two minutes old. Existing list-shaped caches remain readable.
- Reworked Windows keyboard input for UTF-16 surrogate pairs, Enter/Tab events, punctuation and literal-plus hotkeys; moved clipboard access to Win32 Unicode APIs with retries, and strengthened window-focus attempts with verification.
- Updated screenshot, desktop interaction and current feature documentation.
**Files Modified:** `gemini_cli.py`, `tools.json`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/core/UI_UX.md`, `md/screenshot_feature.md`, `md/SCREENSHOT_IMPROVEMENTS.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Make block replacement and fuzzy patches safer across line endings
- Updated `smart_replace_block` to match in three tiers: exact text, normalized line endings, then trailing whitespace ignored. Multiple matches now return their line numbers unless a 1-based `occurrence` or `replace_all=true` is provided.
- Preserved each file's detected CRLF/LF style and trailing-newline state when smart replacements or fuzzy patches write changes.
- Improved fuzzy patch handling for blank context lines, nearest-match selection within the ±50-line window, hunk drift tracking, shifted-match reporting, and context failure snippets.
- Updated the current feature inventory and standalone AI context.
**Files Modified:** `gemini_cli.py`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/changelog/RECENT.md`.

Chronological project changes copied from the retained `md/recent.md` source. Entries are historical reports; current behavior belongs in `../core/`. Original notes remain untouched.

---
# Recent Development Log
## [2027-01-01] - Expand local file search options and bound output
- Extended `search_file` with regex and case-sensitive matching, comma-separated filename/path glob filters, and a clamped 1–200 result limit (default 20).
- Added an `rg` fast path when ripgrep is installed and a Python fallback that skips common generated/cache directories during recursive scans; both avoid binary/oversized files and clip long result lines.
- Documented the search behavior and limits in the current feature inventory and standalone AI context.
**Files Modified:** `gemini_cli.py`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/changelog/RECENT.md`.

## [2027-01-01] - Match multi-word OCR form labels and align physical screen clicks
- Updated `click_input_field()` to reject empty label queries and match multi-word label phrases across contiguous OCR words on the same line, with a line-level fallback for split text.
- Made OCR screenshot bounds and mouse clicks use DPI-aware physical virtual-screen coordinates, including the virtual desktop origin for multi-monitor layouts; debug overlays use image-space drawing while displaying the physical click position.
- Updated the web-form and debugging guides with phrase matching and coordinate behavior.
**Files Modified:** `gemini_cli.py`, `md/WEB_FORM_SOLUTION.md`, `md/DEBUG_INSTRUCTIONS.md`, `md/PROBLEMS_AND_FIXES.md`, `md/recent.md`.

## [2026-12-27] - Add Bounded File Line Reading Tool
- Registered `read_file_lines` for one-based, line-numbered file ranges, defaulting to lines 1–200 and capped at 500 lines per call.
- Routed tool calls through the existing workspace-relative path resolver.


## [2026-12-25] - Run Codex Proxy Requests Without the Daemon
- `CodexExecClient` now starts Codex with `--no-daemon` so `codex:*` proxy requests can use shared account profile folders whose ACLs are not private to the current user.
- Restart `gemini_cli.py --proxy` after this backend change.
**Files Modified:** `gemini_cli.py`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`.

## [2026-12-24] - Handle client disconnects inside `GeminiProxyHandler._send_json()`
**What We Accomplished:**
- Caught `(BrokenPipeError, ConnectionResetError, ConnectionAbortedError)` inside `GeminiProxyHandler._send_json()` in `gemini_cli.py` so sending `502`/`400`/`500` error JSON (or any JSON response) to a client that already disconnected logs a compact `DROP` line and closes cleanly instead of printing a traceback.
- Passed optional `model=model_name` from `do_POST()`'s `GeminiUpstreamError`, `ValueError`, and `Exception` handlers so the `DROP` line includes the model name.
- Verified with `python -m py_compile gemini_cli.py` and a simulated `ConnectionAbortedError(10053)` check on `_send_json()`.
**Files Modified:** `gemini_cli.py`, `md/PROBLEMS_AND_FIXES.md`, `md/recent.md`.

## [2026-12-23] - Switch `/usage` daily reset to Pacific midnight (BDT DST-aware timetable)
**What We Accomplished:**
- Added `_BDT_TZ`, `_us_pacific_offset()`, `_pacific_now()`, and `_get_quota_reset_info()` in `gemini_cli.py` (uses `ZoneInfo("America/Los_Angeles")` with a pure-Python US DST fallback).
- Updated `_today_iso_date()` to track the active quota day in Pacific Time so `account_usage.json`'s `today` bucket resets automatically at midnight PT (`1:00 PM BDT` during US PDT / `2:00 PM BDT` during US PST).
- Added the live reset timetable & countdown line (`Reset: daily ... BDT (midnight PST/PDT) | next in ...`) to `/usage` overview, detail view, and plain-text fallback.
- Updated `md/USAGE_TRACKING_GUIDE.md` and `md/recent.md`.
**Files Modified:** `gemini_cli.py`, `md/USAGE_TRACKING_GUIDE.md`, `md/recent.md`.

## [2026-12-23] - Color-coded, compact `--proxy` terminal output
**What We Accomplished:**
- Added `_PROXY_LOG_LOCK`, `_stderr_ansi_wrap()`, `_shorten_proxy_error_reason()`, `_format_proxy_kv()`, and `_write_proxy_line()` in `gemini_cli.py`.
- Updated `proxy_log()` to emit aligned, color-coded single-line entries (`TRY` cyan, `SWAP` yellow, `OK` green, `ERR` red/yellow with shortened quota/503 reasons and stripped docs URLs, `WARN` red, respecting `NO_COLOR` and non-TTY streams).
- Updated `GeminiProxyHandler.log_message()` to format HTTP responses as aligned `HTTP <status> <method> <path>` rows (with status colors and masked `?key=` values).
- Replaced the plain `--proxy` startup lines with a bordered box banner showing the URL, account count/list, event legend, and stop hint (with ASCII fallback on non-UTF-8 consoles).
- Fixed mid-stream client disconnects (`ConnectionAbortedError` / `BrokenPipeError` / `ConnectionResetError`) in `GeminiProxyHandler.do_POST()` so they log a clean `DROP` line instead of attempting a second `HTTP 500` response and crashing with a double traceback.
**Files Modified:** `gemini_cli.py`, `md/PROBLEMS_AND_FIXES.md`, `md/recent.md`.

## [2026-12-23] - Interactive `/usage` viewer matching `/mm` & `/tool` style
**What We Accomplished:**
- Added `_usage_bar()`, `_build_usage_account_rows()`, `_build_usage_model_rows()`, `_show_usage_account_detail()`, and `show_usage_interactive()` in `gemini_cli.py`.
- Reuses `interactive_select` (with a new `"reload"` sentinel return in `on_key`) to display an interactive account table with `ALL ACCOUNTS` summary row, Today/Overall totals, top model, proportional bar, active account highlight, and a live bottom preview pane showing the selected account's models.
- Supports `Enter` drill-down into full per-model share/bar breakdown, `S` sort cycling (`Today` / `Overall` / `Name`), `R` live refresh from `account_usage.json`, `/usage <account>` direct filtering, and automatic plain-text fallback when non-TTY.
- Updated `/usage` autocomplete/help description and wired `/usage` to `show_usage_interactive()`.
- Updated `README.md`, `md/AI_CONTEXT.md`, `md/FEATURES.md`, and `md/USAGE_TRACKING_GUIDE.md` to document `account_usage.json` and the interactive `/usage` viewer.
**Files Modified:** `gemini_cli.py`, `README.md`, `md/AI_CONTEXT.md`, `md/FEATURES.md`, `md/USAGE_TRACKING_GUIDE.md`, `md/recent.md`.

## [2026-12-23] - Remove DeskDive tools and Codex MCP registration
**What We Accomplished:**
- Removed `DESKDIVE_BIN`, `_codex_config_has_deskdive()`, all `enable_deskdive` parameters/flags, and the DeskDive MCP prompt hint from `gemini_cli.py`.
- Removed the `deskdive` entry from `tools.json` and cleared `deskdive` from `disabled_tools` in `model_prefs.json`.
- Removed `[mcp_servers.deskdive]` from `C:\Users\nahid\.codex\config.toml`.
- Updated `md/INTEGRATIONS.md`, `md/PROBLEMS_AND_FIXES.md`, and `md/recent.md`.
**Files Modified:** `gemini_cli.py`, `tools.json`, `md/INTEGRATIONS.md`, `md/PROBLEMS_AND_FIXES.md`, `md/recent.md` (plus local `model_prefs.json` and `~/.codex/config.toml`).

## [2026-12-23] - Allow trusted proxy callers to select Codex workspace and sandbox
**What We Accomplished:**
- Extended `_run_codex_proxy_request()` to honor optional `_codex_cwd` and `_codex_sandbox` request fields, allowing local callers such as Terminal TUI to run ephemeral Codex turns in an existing workspace with either `read-only` or `workspace-write` sandbox access.
- Kept the default isolated temporary directory and `read-only` sandbox. Invalid sandbox values and unusable requested directories fall back to the safe defaults.
**Files Modified:** `gemini_cli.py`, `md/INTEGRATIONS.md`, `md/recent.md`.

Session history is maintained without archiving. Existing entries were retained in their original files during this documentation reorganization:

- [recent.md](recent.md)
- [Recentfixes.md](Recentfixes.md)

## [2026-12-22] - Add `/usage` per-account today & overall model usage overview
**What We Accomplished:**
- Added `ACCOUNT_USAGE_FILE` (`account_usage.json`, gitignored), `record_account_model_usage()`, `load_account_usage()`, and `print_account_usage_overview()` in `gemini_cli.py`.
- Wired per-account usage recording into both direct CLI turns (`record_model_usage()`) and proxy calls (`GeminiFailoverRouter.generate()`, `open_stream()`, and `_run_codex_proxy_request()`).
- Added the `/usage [account]` slash command (with autocomplete and `/help` entry) to display each account's today count (auto-resetting when the date changes) and overall count per model.
- Verified with `python -m py_compile gemini_cli.py`.
**Files Modified:** `gemini_cli.py`, `.gitignore`, `md/recent.md`.

## [2026-12-22] - Track proxy failover counts in `model_prefs.json` (`/api` `Failovers` column)
**What We Accomplished:**
- Added `record_proxy_failover_use(account_name)` in `gemini_cli.py` to atomically increment `api_accounts[account_name].failover_uses` in `model_prefs.json` under `_MODEL_PREFS_LOCK`.
- Wired `GeminiFailoverRouter.generate()` and `GeminiFailoverRouter.open_stream()` to call `record_proxy_failover_use(name)` whenever a request succeeds after failing over (`offset > 0`), so Pi and Terminal TUI failovers update the `Failovers` (`Nx`) column in `/api`.
- Updated `md/INTEGRATIONS.md` and `md/recent.md`.
**Files Modified:** `gemini_cli.py`, `md/INTEGRATIONS.md`, `md/recent.md`.

## [2026-12-22] - Add `working_models.json` (written by `/test`) + guard DeskDive disable flag for multi-profile Codex
**What We Accomplished:**
- Added `WORKING_MODELS_FILE`, `load_working_models()`, and `write_working_models()` in `gemini_cli.py`, and added `working_models.json` to `.gitignore`.
- Updated `/test` to write `working_models.json` atomically with passing Gemini models plus discovered `codex:*` models (sorted by `model_usage_counts` descending).
- Updated `GeminiProxyHandler.do_GET()` (`/v1beta/models`) to read `working_models.json` first (falling back to `model_usage_counts` minus `hidden_models`).
- Added `_codex_config_has_deskdive()` and updated `_build_codex_mcp_config_args()` to pass `-c mcp_servers.deskdive.enabled=false` only when `[mcp_servers.deskdive]` exists in the active `$CODEX_HOME/config.toml` (fixing `invalid transport in mcp_servers.deskdive` on profiles without DeskDive).
- Updated **Gemini Live** (`statusbar/gemini-live-app/server.js`) `loadCliModels()` to prefer `working_models.json` (`GEMINI_CLI_WORKING_MODELS_PATH`).
**Files Modified:** `gemini_cli.py`, `.gitignore`, `md/AI_CONTEXT.md`, `md/INTEGRATIONS.md`, `md/recent.md` (and `statusbar/gemini-live-app/server.js`).

## [2026-12-22] - Proxy `GET /v1beta/models` + read-only ephemeral `codex:*` routing (Terminal TUI integration)
**What We Accomplished:**
- Added `sandbox_mode` and `ephemeral` options to `CodexExecClient.run_turn()` in `gemini_cli.py` so proxied Codex turns run without `--dangerously-bypass-approvals-and-sandbox` or persisted session files.
- Added `_extract_gemini_payload_prompt()` and `_run_codex_proxy_request()` to handle `codex:*` requests in `GeminiProxyHandler` (`enable_mcp=False`, `enable_deskdive=False`, `no_memory=True`, `sandbox_mode="read-only"`, `ephemeral=True`), incrementing `model_usage_counts` and returning Gemini-compatible `candidates[0].content.parts[0].text` JSON (or SSE for `streamGenerateContent`).
- Added `_check_auth()` and `do_GET()` for `/v1(?:beta)?/models` in `GeminiProxyHandler`, returning non-hidden Gemini models (with `model_usage_counts` fallback) plus discovered `codex:*` models from `list_codex_models()`.
- Documented the **Terminal TUI** cross-project dependency in `md/INTEGRATIONS.md` and `md/AI_CONTEXT.md`.
- Verified with `python -m py_compile gemini_cli.py`.
**Files Modified:** `gemini_cli.py`, `md/INTEGRATIONS.md`, `md/AI_CONTEXT.md`, `md/recent.md`.

## [2026-12-22] - DeskDive `/tool` toggle + skip occluded desktop icons in screenshots
**What We Accomplished:**
- Added a `deskdive` toggle entry to `tools.json` under **OS & GUI Automation** so DeskDive MCP can be enabled/disabled from `/tool` (persisted in `model_prefs.json` `disabled_tools`).
- Updated `_build_codex_mcp_config_args()`, `CodexExecClient.run_turn()`, and `run_turn()` in `gemini_cli.py` to pass `-c mcp_servers.deskdive.enabled=false` when `deskdive` is disabled or `--no-tools` is used (overriding any global `[mcp_servers.deskdive]` in `~/.codex/config.toml`), and tightened the Codex MCP hint so DeskDive is only called when explicitly asked to inspect or control the PC screen/GUI.
- Updated `detect_ui_elements()` in `gemini_cli.py` to skip desktop icons when the foreground window is maximized (`user32.IsZoomed`) and otherwise check `user32.WindowFromPoint` so only desktop icons actually visible (hit window in `Progman`/`WorkerW`/`SHELLDLL_DefView`) are annotated.
- Verified with `py_compile` and `tools.json` JSON/count check (**57** entries).
**Files Modified:** `tools.json`, `gemini_cli.py`, `deskdive-setup-fix.md`, `md/recent.md`, `md/PROBLEMS_AND_FIXES.md`, `md/SCREENSHOT_IMPROVEMENTS.md`.

## [2026-12-21] - Gemini `tools.json` sync + dynamic `screen_paint_draw` guidance
**What We Accomplished:**
- Added all 12 missing tools (`double_click`, `double_click_element`, `right_click`, `right_click_element`, `list_windows`, `focus_window`, `get_clipboard`, `set_clipboard`, `wait_ms`, `screen_paint`, `screen_paint_draw`, `screen_paint_control`) to `tools.json` so Gemini models receive them alongside Codex MCP (**56** tools in sync between `FUNCTIONS` and `tools.json`).
- Injected dynamic `SCREEN PAINTING:` runtime guidance into `get_effective_system_instruction()` (whenever `screen_paint_draw` is enabled) so models use `screen_paint_draw` instead of writing a separate Python GUI script, even with an older saved `system_instruction` in `model_prefs.json`.
- Verified with `py_compile`, `FUNCTIONS == tools.json` sync assertion, and `get_effective_system_instruction()` check.
**Files Modified:** `tools.json`, `gemini_cli.py`, `md/recent.md`.

## [2026-12-21] - Screen Paint live AI IPC + Windows Job Object persistence
**What We Accomplished:**
- Added live JSONL IPC queue (`screenshots/.paint_commands.jsonl` + `.paint_overlay.pid`, polled every 80 ms) to `screen_paint.py`.
- Added `screen_paint_draw` and `screen_paint_control` tools to `gemini_cli.py` (exposed via `codex_mcp_server.py`, now 39 tools) and updated Codex's `[MCP TOOLS AVAILABLE ...]` prompt hint to include all newer automation and paint tools.
- Fixed the overlay vanishing when Codex turns finish by spawning `screen_paint.py` via `Win32_Process.Create` (`pythonw.exe` preferred) on Windows with breakaway `Popen` fallback.
- Added `screenshots/.paint_commands.jsonl` and `screenshots/.paint_overlay.pid` to `.gitignore`.
**Files Modified:** `screen_paint.py`, `gemini_cli.py`, `.gitignore`, `README.md`, `md/FEATURES.md`, `md/recent.md`.

## [2026-12-20] - Screen Paint overlay (`screen_paint.py` + `/paint`)
**What We Accomplished:**
- Added `screen_paint.py` — a transparent multi-monitor PyQt6 annotation overlay with Pen, Pencil, Marker, Line, Arrow, Rect, Ellipse, Text, Eraser, 10 preset colors + custom color picker, 1–40 px width slider + mouse wheel, Undo/Redo/Clear, Save PNG to `screenshots/`, Tab toolbar toggle, and Esc exit.
- Wired `os_launch_screen_paint()`, `/paint` slash command + autocomplete, and `screen_paint` tool into `gemini_cli.py` (automatically exposed via `codex_mcp_server.py`).
- Verified with `py_compile`, `git diff --check`, and tool registration check.
**Files Modified:** `screen_paint.py`, `gemini_cli.py`, `README.md`, `md/FEATURES.md`, `md/recent.md`.

## [2026-12-20] - Automation tool improvements (`right_click`, window/clipboard/wait, `@ref` docs)
**What We Accomplished:**
- Added `right_click(x, y)` and `right_click_element(element_id=... or search_text=...)` alongside `double_click`/`double_click_element`.
- Added `clear_first` and `press_enter` optional flags to `keyboard_type`.
- Added `list_windows(filter_text="")`, `focus_window(title_query)`, `get_clipboard()`, `set_clipboard(text)`, and `wait_ms(ms)` (all exposed automatically via `codex_mcp_server.py`, now 36 tools).
- Updated `browser_click`, `browser_type`, `browser_select`, `browser_get_text`, `browser_wait`, and `browser_snapshot` descriptions in `gemini_cli.py` to document `@ref` selectors.
- Verified with `py_compile`, `git diff --check`, and an MCP stdio probe (`tools/list`, `wait_ms`, `list_windows`).
**Files Modified:** `gemini_cli.py`, `README.md`, `md/FEATURES.md`, `md/recent.md`.

## [2026-12-20] - Codex CLI integration, MCP bridge, and `/effort` picker
**What We Accomplished:**
- Added `CodexExecClient` and `codex:*` model discovery in `gemini_cli.py` using `codex exec --json --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check`.
- Added `codex_mcp_server.py` (pure-stdlib stdio MCP server `gemini_cli_tools`) exposing 27 non-overlapping CLI tools with MCP `image` content blocks for `take_screenshot` and `inspect_image`.
- Cached screenshot UI elements in `screenshots/.last_elements.json` so `mouse_click_element(element_id=N)` matches the last annotated screenshot deterministically, and updated screenshot path parsing to handle spaces.
- Added `--reasoning-effort`, `/codex` (`status`, `effort`, `reset`), `/effort [level]` (with `/` autocomplete and interactive arrow-key picker), and `codex_reasoning_effort` persistence in `model_prefs.json`.
- Persisted `codex_thread_id` in transcript JSON, kept `/test` and `sync_pi_failover_models()` Gemini-only, and fixed `is_codex_model()` / `strip_codex_model_prefix()` to handle `models/codex:` prefixes.
- Verified with `py_compile`, live MCP `tools/list` + `tools/call`, live `CodexExecClient` MCP call, end-to-end `-p --model codex:gpt-6-luna --raw-output`, completer checks, and element-cache/image/regex unit checks.
**Files Modified:** `gemini_cli.py`, `codex_mcp_server.py`, `README.md`, `md/AI_CONTEXT.md`, `md/FEATURES.md`, `md/INTEGRATIONS.md`, `md/recent.md`.

## [2026-12-19] - Documentation organization
**What We Accomplished:**
- Moved root-level topic documentation into `md/`.
- Added project context, feature and problem indexes, and a developer guide.
**Files Modified:** Markdown files and documentation navigation.
**Known Issues:** The existing historical notes have not been reconciled or independently verified against current code.
*Next session: Review historical notes and update any implementation details that have changed.*

