# AI Context: Gemini CLI

**Purpose:** This is the standalone briefing for an AI agent that has access to this file only. It describes the current implementation based on the repository code inspected on 2027-01-01. Paths below are relative to the repository root. Source code remains authoritative if implementation changes.

## Project at a glance

Gemini CLI is a Python 3.10+ terminal assistant. Its main module, `gemini_cli.py` (about 11,000 lines), implements command-line parsing, interactive REPL, Gemini API calls, tool definitions and dispatch, Codex CLI integration, local proxy, persistence, account/model pickers, and terminal rendering. `codex_mcp_server.py` wraps the shared tool implementation as a stdio MCP server. `screen_paint.py` is a separate PyQt6 desktop annotation process. There is no web application, router framework, package manifest, or conventional test suite in this repository.

The main execution modes are:

1. **Interactive/one-shot assistant:** `gemini_cli.py` → `main()` → argument and persisted preference loading → optional initial transcript/model/account setup → prompt loop or `-p` turn → `run_turn()` → Gemini or Codex client → optional iterative local tool execution → rendered output and persistence.
2. **Gemini-compatible proxy:** `gemini_cli.py --proxy` → `main()` → `run_gemini_proxy()` → `ThreadingHTTPServer` and `GeminiProxyHandler`. Requests route to Gemini with encrypted account failover or to Codex when model starts `codex:`.
3. **Codex MCP:** `codex exec` starts `codex_mcp_server.py` over stdio → MCP `initialize`/`tools/list`/`tools/call` handlers → delegates to `gemini_cli.FUNCTIONS` and `gemini_cli.execute_tool()`.
4. **Screen paint:** REPL `/paint` or tool dispatch → launch `screen_paint.py` detached on Windows → overlay reads complete newline-terminated UTF-8 paint commands from a local JSONL IPC queue. AI draw coordinates default to physical pixels and are mapped per monitor to logical overlay coordinates; logical input is also supported.

Gemini Live text-only behavior is controlled by `--live-text-only` or the persisted `live_text_only` model preference. In the REPL, `/live text` enables it, `/live voice` disables it, `/live toggle` switches it, and `/live` reports the current setting. It applies to Gemini Live requests; the bridge suppresses audio payload playback while text transcription/events continue. The Gemini Live desktop app can pass the startup flag for `live:*` models through its CLI Settings option.

## Tech stack

| Area | Technology | Role / evidence |
|---|---|---|
| Language/runtime | Python 3.10+ | All application modules; `gemini_cli.py` has a PEP 723 script metadata block. |
| Gemini transport | Python standard library (`urllib`, `http.server`) | Direct Gemini API HTTP requests and threaded local compatibility proxy; no Gemini SDK is imported in the main CLI. |
| Interactive terminal | `prompt_toolkit` (startup-installed if missing), built-in `readline`/raw input fallback | Completion, history, paste/input behavior, interactive tables. |
| Encrypted account storage | `pycryptodomex` (`Cryptodome`) | Optional encryption/PBKDF2 code paths for `api_accounts.lock`. |
| Desktop overlay | PyQt6 | Optional GUI and screen paint overlay. |
| MCP | JSON-RPC over stdio, implemented in `codex_mcp_server.py` with standard library | MCP server named `gemini_cli_tools`; no MCP package import. |
| Local Codex models | External `codex` CLI | `CodexExecClient`, model discovery and Codex-backed proxy routing. |
| Browser automation | External `agent-browser` CLI | Wrapper functions and selector/accessibility-ref workflows. |
| OCR | Optional `pytesseract` plus installed Tesseract executable | Screen text and input-label detection. |
| State/configuration | JSON, encrypted binary, text, JSONL | Files at repository root and under `memory/`, `transcripts/`, `screenshots/`, `pi/`. |
| Platforms | Windows, Linux/POSIX, Android Termux | Environment-aware input/shell handling; some desktop features are Windows-specific. |

### Dependency caution

At import/startup, `gemini_cli.py` calls `ensure_dependencies("prompt_toolkit")`; it invokes `uv pip install` or `python -m pip install` if the dependency is absent. `--gui` similarly checks PyQt6. Do not import or execute this module in a no-install environment until this behavior is accounted for. `pycryptodomex` is imported lazily when encrypted account functionality is used. OCR and `agent-browser` are external optional dependencies. The repository does not contain a requirements/pyproject file.

## Entry points and major flows

| Flow | Entry point | Next key locations |
|---|---|---|
| Script CLI | `gemini_cli.py` module guard near EOF | `main()` around line 9546 parses args; proxy branch; otherwise config/startup and REPL/one-shot logic. |
| Package CLI | `__main__.py` | Imports `.gemini_cli.main` and exits with its return code. |
| Prompt request | `main()` prompt path / REPL loop | `make_user_content_from_input()`, client selection, nested `run_turn()` (defined inside `main()`), generation and tool loop. |
| Tool-call schema | `FUNCTIONS` around line 4234 | Gemini-compatible schema dict; `list_tool_catalog()` / `enabled_tool_names()` filter the catalog. |
| Tool execution | `execute_tool()` around line 4902 | Dispatch to local file, shell, browser, desktop, memory, patch and paint functions. |
| Proxy startup | `main()` when `args.proxy` is true | `run_gemini_proxy()` around 6991; configured handler/router; `do_GET()` and `do_POST()` around 6841/6914. |
| Codex generation | `CodexExecClient` around line 5512 | `codex exec`; before each turn, rereads `%USERPROFILE%\\.terminal_tui\\codex_profile.ps1` and uses its quoted `$env:CODEX_HOME` assignment when the target directory exists; MCP config is passed per invocation; transcript carries Codex thread id. |
| MCP server | `codex_mcp_server.py` module guard | `main()` around line 279; `_handle_request()` dispatches JSON-RPC; `_call_tool()` bridges to shared CLI. |
| Screen paint | `screen_paint.py` module guard | `launch_screen_paint()` around line 633; `ScreenPaintOverlay` around line 75. |
| Preferences and account crypto | `main()` calls loaders; helpers near lines 7555–7950 | `load_model_prefs()`, `save_model_prefs()`, `load_api_accounts()`, `save_api_accounts()`. |
| Transcript resume | `main()` `--load-transcript`/`--resume` branches | `load_transcript()`, `save_transcript()`, transcript picker; transcript directory is `transcripts/`. |

There are no HTTP routes in a web framework. The proxy's supported route patterns are `GET /v1/models` or `/v1beta/models` and `POST /v1[beta]/models/<model>:generateContent` or `:streamGenerateContent`. A local key is required via `?key=` or `x-goog-api-key`.

## Feature → file mapping

| Feature/subsystem | Implementation files | Main symbols/state |
|---|---|---|
| CLI parsing, REPL, slash commands, one-shot mode | `gemini_cli.py`, `__main__.py` | `main()`, `GeminiCliCompleter`, prompt helpers, `run_turn()` nested in `main()` |
| Gemini HTTP client and tool-call cycle | `gemini_cli.py` | `GeminiClient`, `FUNCTIONS`, `execute_tool()`, `extract_function_calls()` |
| Model listing/testing/picker, Codex & Live discovery | `gemini_cli.py` | `list_chat_models()`, `test_all_models()`, `sync_pi_failover_models()`, `list_codex_models()`, `list_live_models()`, `interactive_select()` |
| Gemini Live model execution | `gemini_cli.py`, `../Terminal_TUI/gemini_live_bridge.mjs` | `GeminiLiveClient`, `is_live_model()`, `_ensure_live_bridge_running()`; posts tool results + screenshot images to `/live-tool-result` |
| Codex model execution and MCP bridge | `gemini_cli.py`, `codex_mcp_server.py` | `CodexExecClient`, `_build_codex_mcp_config_args()`, MCP `_handle_request()` and `_call_tool()` |
| Gemini-compatible proxy and streaming | `gemini_cli.py` | `run_gemini_proxy()`, `GeminiProxyHandler`, `GeminiFailoverRouter`, `_run_codex_proxy_request()` |
| Encrypted Gemini/Tavily account store | `gemini_cli.py`, `api_accounts.lock` | `_encrypt_api_accounts()`, `_decrypt_api_accounts()`, `load_api_accounts()`, `save_api_accounts()` |
| Model preferences, aliases, disabled tools | `gemini_cli.py`, `model_prefs.json` | `default_model_prefs()`, `load_model_prefs()`, `save_model_prefs()`; local file is ignored by Git |
| Available/working model catalog | `gemini_cli.py`, `working_models.json` | `/test`, `write_working_models()`, `load_working_models()`; consumers include proxy/integrations |
| Usage tracking and `/usage` UI | `gemini_cli.py`, `account_usage.json`, `model_prefs.json` | `record_account_model_usage()`, `show_usage_interactive()`, `record_model_usage()`; exact preference counts also in `model_prefs.json` |
| File/search/patch/shell tools | `gemini_cli.py` | `search_file()` supports literal or regex matching, case sensitivity, comma-separated file globs, and a 1–200 result cap; uses `rg` when available with a bounded Python fallback. `smart_replace_block` tries exact, normalized-EOL, then trailing-whitespace-insensitive matching; ambiguous matches fail with line numbers unless `occurrence` (1-based) or `replace_all=true` is supplied. Fuzzy patching supports blank context lines, searches ±50 lines (nearest exact match first, then whitespace-normalized), and includes nearby actual lines on context failure. Both fuzzy patch and smart replacement preserve detected CRLF/LF and trailing-newline state. File helpers around 1796–2090, patch helpers around 3592–4040, shell helpers around 4100–4230 |
| Browser automation | `gemini_cli.py`, `md/BROWSER_AUTOMATION_GUIDE.md` and related guides | `browser_open/click/type/select/get_text/wait/snapshot/inspect_form()` call external `agent-browser` |
| Screenshot, desktop input, OCR | `gemini_cli.py` | `os_take_screenshot()` supports annotations/grid, physical-pixel crop or monitor, downscaling and PNG/JPEG/WebP; auto-generated captures/debug images retain at most 30 matching files. UIA detection is region-aware and time-bounded; cache metadata enables stale-window/age warnings. Windows input supports Unicode surrogate pairs and Enter/Tab, robust hotkey parsing, `mouse_hold`/`keyboard_hold` (50–30000 ms), verified focus, and retried native Unicode clipboard access; OCR requires optional tools. |
| Paint overlay and IPC | `gemini_cli.py`, `screen_paint.py`, `screenshots/` | high-DPI multi-monitor annotation, per-monitor physical/logical coordinate conversion, Win32 click-through, full virtual-desktop PNG save, and overlay command queue `.paint_commands.jsonl` |
| Memory tools | `gemini_cli.py`, `memory/` | `save_memory()`, `read_memory()`, `list_memories()`, `delete_memory_item()` |
| Prompt history and transcripts | `gemini_cli.py`, `prompt_history.txt`, `transcripts/` | `append_prompt_history()`, `load_transcript()`, `save_transcript()` |
| Skills | `gemini_cli.py`, `skills/*.md` | `list_skills()`, `pick_skill_interactive()`; these Markdown files are runtime prompt content, not only docs |
| Pi provider setup | `gemini_cli.py`, `pi/` | `sync_pi_failover_models()`; template/config files and `pi/gemini-failover-setup.md` |
| User/developer documentation | `README.md`, `md/core/`, `md/changelog/`, `md/incidents/`, remaining `md/*.md`, `dev.md` | Current truth is in `md/core/`; existing guides remain useful topic references and history |

## Diagnostic commands

Run from the repository root. These commands inspect source or local state and do not intentionally install/build anything.

| Subsystem | Commands |
|---|---|
| CLI arguments and command behavior | `rg -n "add_argument|def main|if __name__|command ==|startup_args" gemini_cli.py` |
| Tool catalog and dispatch | `rg -n "^FUNCTIONS =|^def execute_tool|^def list_tool_catalog|^def enabled_tool_names|^    \"[a-z_]+\": \{" gemini_cli.py` |
| Proxy paths, auth, streaming, failover | `rg -n "class GeminiProxyHandler|def do_GET|def do_POST|def run_gemini_proxy|class GeminiFailoverRouter|generateContent|streamGenerateContent" gemini_cli.py` |
| Codex CLI/MCP | `rg -n "class CodexExecClient|def list_codex_models|def _build_codex_mcp_config_args|def _handle_request|def _call_tool|def main" gemini_cli.py codex_mcp_server.py` |
| Persisted-state read/write points | `rg -n "MODEL_PREFS_FILE|WORKING_MODELS_FILE|ACCOUNT_USAGE_FILE|API_ACCOUNTS_FILE|TRANSCRIPTS_DIR|MEMORY_DIR|save_model_prefs|load_model_prefs|write_working_models|load_transcript" gemini_cli.py` |
| Browser, desktop, screenshot, paint | `rg -n "^def browser_|^def os_|screen_paint|agent-browser|pytesseract" gemini_cli.py screen_paint.py` |
| Docs inventory / stale paths | `rg --files -g '*.md'; rg -n "gemini_terminal_cli|md/AI_CONTEXT|RECENT\.md|PROBLEMS_AND_FIXES" README.md md dev.md` |
| JSON state shape (without dumping secrets) | `python -c "import json,pathlib; p=pathlib.Path('model_prefs.json'); print(sorted(json.loads(p.read_text()).keys()) if p.exists() else 'missing')"` |
| Syntax-only parse, avoiding module imports/startup dependency logic | `python -c "import ast,pathlib; [ast.parse(pathlib.Path(p).read_text(encoding='utf-8')) for p in ('gemini_cli.py','codex_mcp_server.py','screen_paint.py')]; print('syntax parsed')"` |

Avoid `python gemini_cli.py` or importing it merely for diagnosis when `prompt_toolkit` may be missing: module startup may invoke a package installer. `python gemini_cli.py --help` is not a guaranteed no-side-effect check for the same reason.

## Project structure

```text
Gemini_CLI/
├── README.md                 User-facing overview and launch examples
├── __init__.py               Package marker
├── __main__.py               `python -m ...` entry point
├── gemini_cli.py             Main CLI, Gemini/Codex, proxy, tools, state and UI
├── codex_mcp_server.py       Pure-stdlib stdio MCP server delegating to CLI tools
├── screen_paint.py           PyQt6 annotation overlay subprocess
├── tools.json                Tool labels/categories/configuration for `/tool`
├── icon.svg                  Application icon asset
├── api_accounts.lock         Encrypted account store (local sensitive state)
├── model_prefs.json          Local preferences and usage counters (gitignored)
├── working_models.json       Tested/discovered model catalog (gitignored)
├── account_usage.json        Per-account usage data (gitignored)
├── prompt_history.txt        REPL history (gitignored)
├── memory/                   Main and topic memory JSON/Markdown
├── transcripts/              Saved conversation transcript JSON
├── screenshots/              Screenshots, paint output, and transient IPC/cache
├── skills/                   Markdown skills loaded by `/skill`
├── pi/                       Pi model/provider/settings integration files
└── md/
    ├── core/                 Current architecture, feature and UX truth
    ├── changelog/            Recent and development history
    ├── incidents/            Historical problems and fixes
    └── *.md                  Retained detailed guides and older source notes
```

## Where Is? quick reference

| Question | Location |
|---|---|
| Where does the program start? | `gemini_cli.py:main()`; package entry in `__main__.py` |
| Where is the main chat/tool loop? | Nested `run_turn()` and REPL handling inside `main()` in `gemini_cli.py` |
| Where are tools declared and executed? | `FUNCTIONS` and `execute_tool()` in `gemini_cli.py` |
| Where are proxy endpoints? | `GeminiProxyHandler.do_GET()` / `do_POST()` in `gemini_cli.py` |
| Where is Gemini account failover? | `GeminiFailoverRouter` in `gemini_cli.py` |
| Where is Codex invoked? | `CodexExecClient` in `gemini_cli.py`; MCP server in `codex_mcp_server.py` |
| Where do I configure tool display/categories? | `tools.json`; enabled/disabled state in ignored `model_prefs.json` |
| Where are model preferences and counters? | ignored `model_prefs.json`; tested list in ignored `working_models.json` |
| Where are encrypted API accounts? | `api_accounts.lock`; never include its contents in logs/docs |
| Where are saved conversations and input history? | `transcripts/` and ignored `prompt_history.txt` |
| Where is memory? | `memory/main.json` and additional files under `memory/` |
| Where are skills? | `skills/*.md` |
| Where are screenshots/paint IPC? | `screenshots/` |
| Where are Pi setup templates? | `pi/` |
| Where is current project truth? | `md/core/` (this file is the complete standalone overview) |
| Where is previous development/fix history? | `md/changelog/` and `md/incidents/`, plus retained original notes under `md/` |

## Critical invariants

1. **Keep proxy wire compatibility.** Preserve auth behavior, endpoint patterns, `models` list shape, Gemini response shape, and stream semantics for consumers such as Pi, Terminal TUI, ChatBOX, and Gemini Live. Inspect `md/INTEGRATIONS.md` before changing cross-project contracts.
2. **Keep `working_models.json` shape stable:** `{ "updated_at": ..., "models": [{ "id", "displayName", "provider", "uses" }] }`. Proxy consumers and connected apps depend on it; model IDs may include `codex:`.
3. **Keep Gemini, Codex, and Live paths distinct where required.** `/test`, `/testapi`, and Pi `google-failover` synchronization are Gemini-only; proxy model routing sends `codex:*` to Codex CLI; `live:*` models run through Terminal TUI's local Node bridge (`127.0.0.1:18766`).
4. **Preserve `FUNCTIONS` ↔ `execute_tool()` correspondence.** MCP discovers the shared catalog and delegates to shared execution; names, schemas, and dispatch must stay aligned.
5. **Protect credentials.** `api_accounts.lock` is encrypted; proxy clients receive only the local proxy key, never an upstream Gemini key. Do not disclose API keys, passwords, or local secret-bearing file contents.
6. **Preserve transcript continuity.** Transcript JSON may contain conversation state and a Codex thread identifier; load/save/resume changes must retain fields needed by each client.
7. **Do not confuse browser selectors with desktop coordinates.** Browser automation uses CSS selectors or fresh accessibility refs (`@e...`); desktop automation uses screen coordinates or IDs cached from the latest annotated screenshot.
8. **Respect local state boundaries.** Several runtime files are gitignored and user-specific. Avoid treating current local data as a committed default/configuration contract.
9. **Keep proxy default loopback.** `--proxy-host` defaults to `127.0.0.1`; widening network exposure changes the trust boundary and requires deliberate authentication/network controls.

## Common gotchas

- `gemini_cli.py` is intentionally monolithic, and `run_turn()` plus portions of REPL flow are nested in `main()`; use `rg` and line anchors rather than assuming separate modules.
- Importing the main module can attempt dependency installation for `prompt_toolkit`; GUI mode can attempt PyQt6 installation. Prefer source inspection or AST parsing in controlled environments.
- `working_models.json` can be absent; the proxy falls back to usage counts in `model_prefs.json` and appends discovered Codex models.
- `search_file` skips common binary extensions, NUL-containing files, and files over 2 MiB. `rg` uses its normal ignore behavior; the Python fallback skips common generated/cache directories during recursive scans. File globs are comma-separated and apply to directory searches.
- `model_prefs.json`, `working_models.json`, `account_usage.json`, and `prompt_history.txt` are ignored local files. Their presence/content varies by machine.
- Browser tools rely on external `agent-browser`, not Playwright. `@ref` values come from a current `browser_snapshot()` and may become stale after navigation or rerender.
- OCR requires both Python `pytesseract` and a working Tesseract executable. OCR boxes use screenshot/image coordinates and click paths account for DPI/virtual-screen coordinates.
- `screen_paint.py` needs PyQt6 and a desktop session. Its command queue and PID/cache files under `screenshots/` are transient runtime state.
- `codex_mcp_server.py` suppresses imported CLI stdout so MCP stdio remains protocol-safe. Keep diagnostics off stdout in the server process.
- This checkout contains large transcript JSON and screenshots. Do not mistake those runtime artifacts for source modules or inspect/output sensitive conversation content without need.
- Some old docs refer to former paths such as `gemini_terminal_cli/gemini_cli.py` or `md/RECENT.md`; use this tree and current `README.md` as the present layout. Legacy notes remain available as history, not guaranteed current truth.

## Documentation boundary

`md/core/` describes current code behavior. `md/changelog/` records dated development work. `md/incidents/` records problems and fixes as historical cases; a fix log does not guarantee the defect is still present. Older topic documents remain in `md/` to preserve source detail and history. The accompanying [Architecture](ARCHITECTURE.md), [Features](FEATURES.md), and [UI/UX](UI_UX.md) files are focused current-truth views.
