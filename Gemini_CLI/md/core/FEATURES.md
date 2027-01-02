# Features (Current)

This inventory describes implemented code paths rather than proposals. For exact symbols, file mappings, command diagnostics and known constraints, see the standalone [AI_CONTEXT.md](AI_CONTEXT.md). Historical implementation notes remain under `md/` and `md/changelog/`.

| Feature | Current behavior | Implementation |
|---|---|---|
| Interactive and one-shot chat | Gemini, Codex, or Gemini Live (`live:*`) backed request, terminal output, `/` commands, prompt completion/history where supported | `gemini_cli.py:main()`, `GeminiClient`, `CodexExecClient`, `GeminiLiveClient` |
| Tool calling | JSON-schema-like catalog filtered by settings; tool calls run locally in a bounded turn loop | `FUNCTIONS`, `execute_tool()`, `tools.json` |
| File and code editing tools | Read/write/list, bounded `read_file_lines`, configurable text/regex file search, block/line replacements, strict/fuzzy patching and verification. Smart block replacement tries exact text, normalized line endings, then trailing-whitespace-insensitive matching; repeated matches require a 1-based `occurrence` or explicit `replace_all=true`. Replacement and fuzzy patch writes preserve detected CRLF/LF style and existing trailing-newline state. Fuzzy patches search within ±50 lines, prefer the nearest exact context before whitespace-normalized context, and report shifted hunk locations; failures include nearby source lines. | `gemini_cli.py` local file and patch helper groups |
| Shell execution | Host shell and PowerShell tools with timeout/output handling; direct agent-browser shell calls are redirected to browser tools | `run_shell_command()`, `run_powershell_command()` |
| Browser automation | Open, inspect accessibility snapshot/form, click, type, select, wait and read text via external `agent-browser`; selectors can use CSS or snapshot `@ref`s | `browser_*()` functions in `gemini_cli.py` |
| Desktop automation and screenshots | Annotated or clean screenshot capture with grid toggle, physical-pixel crop or monitor selection, optional width downscaling, PNG/JPEG/WebP output and retention pruning for auto-generated images. UIA scanning is region-aware and time-bounded; cached element clicks warn when the foreground window changed or the cache is older than two minutes. Windows keyboard input supports Unicode surrogate pairs, Enter/Tab, punctuation and literal-plus hotkeys; press-and-hold is available via `mouse_hold` and `keyboard_hold` (50–30000 ms); focus is verified and clipboard uses retried Win32 Unicode access. | `os_take_screenshot()`, `detect_ui_elements()`, `os_mouse_*()`, `os_keyboard_*()`, `os_focus_window()`, `os_*clipboard()` |
| OCR form interaction | Search screen text and click detected labels; requires `pytesseract` and Tesseract executable | `os_find_text_on_screen()`, `os_click_input_field()` |
| Screen paint | PyQt6 transparent multi-monitor overlay with drawing tools, undo/redo, full virtual-desktop PNG save, Win32 click-through, and live AI draw/control IPC; AI coordinates default to screenshot-compatible physical pixels with per-monitor DPI mapping (logical coordinates are optional) | `screen_paint.py`, CLI integration in `gemini_cli.py` |
| Gemini model test and picker | `/test` checks Gemini models concurrently, updates hidden model state and writes working model list; `/mm` selects models and Codex entries | `test_all_models()`, `write_working_models()`, model picker functions |
| Encrypted accounts | Named Gemini and optional Tavily credentials are loaded/saved via encrypted store; account selection and usage UI are in REPL | crypto/account functions in `gemini_cli.py`; `api_accounts.lock` |
| Automatic API failover | Proxy/direct retry logic can rotate saved Gemini accounts for supported quota/rate-limit failures; project/session/default controls are persisted or session-scoped as implemented | `GeminiFailoverRouter`, `/failover`, preference state |
| Local Gemini-compatible proxy | Authenticated model list, `generateContent` and `streamGenerateContent`; `codex:*` requests route to Codex CLI | `GeminiProxyHandler`, `run_gemini_proxy()` |
| Codex model support | Discover installed Codex models, run Codex CLI, preserve thread identifiers, set reasoning effort; attaches a local MCP server per invocation | `CodexExecClient`, `codex_mcp_server.py` |
| MCP tools | Stdio MCP bridge exposes shared CLI tools and image blocks for screenshot/vision calls | `codex_mcp_server.py` |
| Usage tracking | Global model counters plus per-account today/overall data; `/usage` offers an interactive view and non-TTY text fallback | `model_prefs.json`, `account_usage.json`, usage helpers |
| Memory | Main summary plus topic memory files, list/read/write/delete operations | `memory/`, memory helpers and tools |
| Transcript continuity | Save/load/resume history; app callers can provide transcript paths; Codex thread ID travels with saved state | `transcripts/`, transcript helpers |
| Skills | Browse and load Markdown prompt skills from `skills/` | `list_skills()`, skill picker, `skills/*.md` |
| Pi integration | `/test` synchronizes passing Gemini models to the user's Pi provider config; proxy serves requests | `pi/`, `sync_pi_failover_models()` |
| Gemini Live models (`live:*`) | Routes `live:gemini-4-live`, `live:gemini-3.8-live`, and `live:gemini-3.1-flash-live-preview` through Terminal TUI's local Node bridge (`127.0.0.1:18766`, auto-started if needed) with full `execute_tool()` calls and `take_screenshot`/`inspect_image` image forwarding; tracked under `"gemini-live"` usage. Strict text-only mode disables audio output and requests compact structured text; use `/live text`, `/live voice`, or `/live toggle` to change it. | `GeminiLiveClient`, `list_live_models()`, `_ensure_live_bridge_running()` |
| Gemini Live integration | One-shot prompt invocation, transcript continuity and raw-output delimiters are supported by CLI arguments; `gemini-live-app` exposes the `live:*` tool-enabled models in its CLI picker | `-p`, `--load-transcript`, `--save-transcript`, `--raw-output` |

## Current limitations and prerequisites

- `search_file` caps results at 200 (default 20), clips long matching lines, and skips binary or oversized files. It uses `rg` when available and otherwise falls back to Python; recursive fallback skips common generated/cache directories. Search supports optional regex, case-sensitive matching, and comma-separated filename/path globs.
- The repository has no automated test suite or dependency manifest. Main-module startup can try to install missing `prompt_toolkit`; GUI mode can do likewise for PyQt6.
- Codex, agent-browser, OCR, Tesseract and PyQt6 require their external/local prerequisites.
- OCR and screen painting are desktop-oriented; not all features work in headless environments.
- The proxy defaults to loopback and requires a local proxy key. Keep that boundary in mind when configuring clients.
- `working_models.json` is generated local state, not a checked-in authoritative catalog.
