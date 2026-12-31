# Gemini Terminal CLI

## Browser Automation Feature ✨

This CLI now includes **advanced browser automation** for filling web forms automatically!

### Quick Start

```bash
# 1. Check if agent-browser is available
agent-browser --version

# 2. Fill a form
agent-browser open --headed "https://example.com/form" fill the form using @profile.md
```

### How It Works

- **Opens browser** under automation control
- **Inspects form fields** automatically (HTML attributes or accessibility @refs)
- **Fills fields** using profile data
- **Handles Unicode** (Bangla, special characters)
- **No screenshots needed** - Direct DOM interaction

### Key Features

✅ **Automatic field detection** - Discovers field selectors automatically  
✅ **@ref support** - Works with modern React/Vue forms without name attributes  
✅ **Unicode support** - Handles Bangla and special characters  
✅ **Reliable** - No coordinate guessing, no visual AI needed  
✅ **Fast** - Direct browser API calls  

### Documentation

- **[Browser Automation Setup](md/BROWSER_FORM_INSPECTION_SETUP.md)** - Installation and setup guide
- **[Accessibility @refs Solution](md/ACCESSIBILITY_REF_SOLUTION.md)** - How to work with modern forms
- **[Implementation Summary](md/IMPLEMENTATION_SUMMARY.md)** - Technical details

---

# Gemini Terminal CLI

A small, self-contained terminal assistant for Google Gemini.

It is designed to feel closer to a CLI tool than a web app:
- interactive chat loop
- local file tools
- shell command execution
- optional transcript save/load
- Gemini function-calling loop

## Requirements

- Python 3.10+
- `prompt_toolkit` for the interactive input line
- First-time setup needs either a `GEMINI_API_KEY` environment variable, or `/addapi`
- API accounts are stored in an encrypted `api_accounts.lock` file and prompt for a password

Install the input dependency with:

```powershell
pip install prompt_toolkit
```

## Run

```powershell
python .\gemini_terminal_cli\gemini_cli.py
```

### One-shot prompt

```powershell
python .\gemini_terminal_cli\gemini_cli.py -p "Summarize this repo"
```

### Set a project root

```powershell
python .\gemini_terminal_cli\gemini_cli.py --project-root C:\path\to\project
```

### Set the tool-loop limit

```powershell
python .\gemini_terminal_cli\gemini_cli.py --max-tool-loops 12
```

### Load a transcript

```powershell
python .\gemini_terminal_cli\gemini_cli.py --load-transcript .\gemini_terminal_cli\transcripts\latest.json
```

### Load a saved API account at startup

```powershell
python .\gemini_terminal_cli\gemini_cli.py --password mypass /loadapi 09
```

If you omit the account name, the CLI loads the first saved account from `api_accounts.lock`.
If you omit `--password`, the CLI prompts for it.
`--api-password` works the same as `--password`.

### Load a system instruction from a file

```powershell
python .\gemini_terminal_cli\gemini_cli.py /system .\system_instruction.md
```

## Commands inside the REPL

- `/help` - show commands
- `/exit` - quit
- `/reset` - clear conversation
- `/summ` - summarize & condense conversation into a structured briefing to reduce token usage for subsequent turns
- `/mm` - open the model picker (includes Gemini models and discovered `codex:*` models)
- `/usage [account]` - open the interactive per-account model usage viewer (`account_usage.json`) with `ALL ACCOUNTS` summary, live model preview, `Enter` drill-down, `S` sort cycling (`Today`/`Overall`/`Name`), and `R` live refresh
- `/codex` - show Codex CLI status, set reasoning effort, or reset thread (`status`, `effort [level]`, `reset`)
- `/effort [level]` - pick or set Codex reasoning effort (`low`, `medium`, `high`, `xhigh`, `max`) interactively or directly
- `/paint` - launch the transparent PyQt6 screen paint/annotation overlay (`screen_paint.py`); AI agents can draw live via `screen_paint_draw` and control it via `screen_paint_control`
- `/test` - test Gemini models five at a time and hide failures from `/mm` (skips `codex:*`; loads a saved Gemini account if needed)
- `/testapi` - test every saved API account with the currently selected model
- `/addapi` - add a named API key
- `/loadapi` - load the first saved API account, or a named one
- `/loops <n>` - set the max tool-call loops for a turn
- Startup prints the detected environment and selects Windows, Android Termux, Linux, or another POSIX input mode automatically. `/device` displays the detected environment.
- Multiline paste is captured as one prompt on Windows and POSIX terminals; paste the block, then press Enter once to submit it.
- `/add_device` - list, add, or remove named SSH devices
- `/failover` - open the auto-failover picker
- `/failover ...` - control automatic API account rotation on quota or rate-limit errors directly
- `/system <text|file>` - replace the system instruction or load it from a file
- `/tool` - open the categorized tool manager; browse by category, toggle with Space
- `/skill` - interactive browser for custom skill files inside the `skills/` directory
- `/resume`, `/r [file]` - open interactive picker to select and resume a recent conversation session

- `/save <file>` - write transcript JSON
- `/load <file>` - load transcript JSON

## Local Tools

Tool definitions are stored in **`tools.json`** — an editable JSON array. Each entry has:
- `name` — tool function name
- `category` — grouping shown in `/tool` menu
- `rating` — short advice shown in the info footer
- `description` — detailed explanation shown when selected

The `/tool` menu loads categories dynamically from `tools.json`. Adding a new category in the JSON will auto-create a new section in the menu.

### Tool Categories

**Inspection & File System** (read-only, safe):
- `read_file` — read file content (truncates at 12k chars)
- `list_directory` — list dir contents
- `get_system_info` — OS, Python version, cwd
- `search_file` — case-insensitive text search in files/dirs
- `search_web` — DuckDuckGo web search (no API key)
- `search_tavily` — Tavily web search (uses saved API keys)
- `delete_file` — delete file or directory (destructive)

**Code Modifications** (editing tools, toggleable):
- `fuzzy_apply_patch` — unified diff with ±50 line fuzzy search + normalized whitespace matching
- `smart_replace_block` — find-and-replace with 3-tier fallback (exact → CRLF normalized → trailing whitespace stripped)
- `verify_file_content` — double-check if expected text is present and/or unexpected text is absent after editing

- `replace_lines` — replace 1-indexed line range (lowest token cost)
- `replace_block` — strict exact find-and-replace (no fallback)
- `apply_patch` — strict unified diff (no fuzzy search)
- `insert_after` — insert text after exact anchor string
- `delete_block` — delete exact text block
- `write_file` — overwrite entire file (high token cost)
- `replace_file` — alias for write_file

**OS & GUI Automation** (new enhanced workflow):
- `take_screenshot` — capture annotated screenshot with numbered UI elements [1], [2], etc.
- `mouse_click_element` — click UI element by ID or search text (easier than coordinates)
- `find_text_on_screen` — OCR text detection, returns coordinates (requires pytesseract)
- `mouse_click` — click at (x, y) coordinates with button/modifiers (manual fallback)
- `mouse_move` — move cursor to coordinates
- `mouse_drag` — click and drag between coordinates
- `keyboard_type` — type Unicode text into focused window
- `keyboard_hotkey` — send keyboard shortcuts (ctrl+s, alt+f4, etc.)
- `mouse_scroll` — scroll mouse wheel up or down

**Enhanced Screenshot Workflow**: The new `take_screenshot` automatically detects clickable UI elements and labels them with numbers. Use `mouse_click_element(element_id=1)` to click element [1], or `mouse_click_element(search_text="OK")` to search and click by text. This eliminates the need to manually specify pixel coordinates. See `screenshot_feature.md` for details.

**Execution & Shell**:
- `run_shell_command` — run commands through the host platform shell (POSIX commands on Termux/Linux/macOS). Accepts optional `cwd` and `timeout_seconds` (default 60; clamped to 1–300 seconds); validates the working directory, closes stdin, decodes output as UTF-8 with replacement for invalid bytes, and reports non-zero exit codes. Large combined stdout/stderr output is truncated to a head and tail within the text limit.
- `run_powershell` — run PowerShell commands on hosts where `powershell.exe` is installed, usually Windows. Accepts the same optional `cwd` and `timeout_seconds` settings and applies the same working-directory validation, output formatting, truncation, and timeout behavior.

Both shell tools intercept direct `agent-browser` invocations (including executable paths and common Windows extensions) and redirect them to the browser automation tools. Version/help queries are allowed through. Commands that time out report the configured timeout and include any output captured before the timeout.

For PC commands and file work, use SSH through `run_shell_command`, for example `ssh -i ~/.ssh/id_ed25519_windows_pc -o WarnWeakCrypto=no-pq-kex -p 22 nahid@192.168.0.101 "<command>"`. This includes requests that mention port 7777; use SSH instead of the Flask app. SSH starts in the PC user's home folder when no directory is named and uses the remote server's configured shell. Never ask for or store the SSH password. Never use remote command execution to download/install packages or build packages; provide those commands for the user to run.

`/add_device` opens a manager where each entry has exactly two fields: a device name and its full SSH connection command. For example, name it `pc` and enter `ssh -i ~/.ssh/id_ed25519_windows_pc -o WarnWeakCrypto=no-pq-kex -p 22 nahid@192.168.0.101`. Select an existing device to view or modify it, or remove it from the manager. `/add_device add`, `/add_device edit <name>`, `/add_device remove <name>`, and `/add_device list` are also available. The CLI saves the connection commands in `model_prefs.json` so the model can select a device by name. Do not include passwords or a remote command in the saved connection command.

**Memory & Context**:
- `save_memory` — save basic facts to `memory/main.json` or create structured topic sub-memory files/folders in `memory/`
- `read_memory` — view main memory summary index or inspect specific sub-memory topic files
- `list_memories` — view directory tree of all saved sub-memories and folders
- `delete_memory` — delete specific memory keys or entire sub-memory topic files/folders

**Control Flow**:
- `request_follow_up` — request another AI turn for multi-step work

### Recommended Configuration

For best balance of reliability and token efficiency, enable only:
- ✅ `fuzzy_apply_patch` — resilient multi-file edits
- ✅ `smart_replace_block` — targeted single-file edits with fuzzy fallback
- ✅ `replace_lines` — low-token line-range replacement

Keep disabled:
- ❌ `apply_patch` — superseded by `fuzzy_apply_patch`
- ❌ `replace_block` — superseded by `smart_replace_block`
- ❌ `write_file` / `replace_file` — full-file overwrite, wastes tokens

### Tool State (on/off)

Disabled tools are stored in `model_prefs.json` under the `disabled_tools` array. Only disabled tool names are listed; if a tool is absent from the array, it's enabled. You can edit this manually or use `/tool` in the REPL.

### Codex CLI integration & MCP tool bridge

The CLI can route `codex:*` models (discovered from `~/.codex/models_cache.json`) through the local `codex` binary using `codex exec --json --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check`.

- **Select a model:** run `/mm` and pick a model under the **Codex** group (e.g., `codex:gpt-6-luna`), or pass `--model codex:gpt-6-luna` on the command line (no Gemini API key required).
- **Reasoning effort:** use `--reasoning-effort <low|medium|high|xhigh|max>`, `/effort [level]`, or `/codex effort [level]`. Running `/effort` with no argument opens an interactive picker and saves `codex_reasoning_effort` in `model_prefs.json`.
- **Thread continuity:** `codex_thread_id` is saved in transcript JSON (`/save`, `/load`, `--load-transcript`, `--save-transcript`, `/resume`). Use `/reset` or `/codex reset` to start a fresh Codex thread.
- **MCP tool bridge (`codex_mcp_server.py`):** automatically attached per run as `gemini_cli_tools`, exposing 39 non-overlapping CLI tools (screenshot, vision, GUI automation including `double_click`/`right_click`/`list_windows`/`focus_window`/`get_clipboard`/`set_clipboard`/`wait_ms`, live `screen_paint`/`screen_paint_draw`/`screen_paint_control`, browser automation with `@ref` support, memory, `get_system_info`, web search). Set `CODEX_MCP_ALL_TOOLS=1` to also expose overlapping file/shell tools.
- **No persistent MCP registration:** the CLI passes the local MCP server configuration to each Codex run. Keep `codex_mcp_server.py` next to `gemini_cli.py`.
- **Image vision & element cache:** `take_screenshot` and `inspect_image` return MCP `image` content blocks directly to Codex. `os_take_screenshot()` caches detected UI elements in `screenshots/.last_elements.json` so `mouse_click_element(element_id=N)` clicks the exact labeled element from the last screenshot.
- **Full access:** Codex runs with `--dangerously-bypass-approvals-and-sandbox`, so it can run commands and use exposed tools with the current user's access. Only use this mode with trusted prompts and projects.
- **Pi failover isolation:** `/test` skips `codex:*` models and `sync_pi_failover_models()` keeps Pi's `google-failover` catalog Gemini-only.
- **Model testing:** `/test` checks up to five Gemini models concurrently. Every failed model is added to `hidden_models` and removed from `/mm`; passing models are restored. Quota and account failures also count as failures and are hidden.

## Notes

- Runtime OS and shell guidance is added to each model request. In Termux, use `run_shell_command` with POSIX `sh` syntax; use `bash -lc '…'` for Bash-only syntax only when Bash is installed. `run_powershell` requires `powershell.exe`.
- When an `apply_patch` or `fuzzy_apply_patch` call is shown in the terminal, removed diff lines render red and added diff lines render green.
- REPL input history is stored in `prompt_history.txt` so Up/Down history survives restarts.
- The CLI restores the last-used API account and model on startup when saved.
- `/failover` opens an interactive picker for project, session, and global failover scopes.
- Auto failover retries retryable quota/rate-limit errors, walking saved API accounts in circular order.
- `/failover on|off` stores a project-specific override; `/failover session on|off` is process-only; `/failover default on|off` sets the global default.
- The `/api` picker shows a `Failovers` column per account.
- The `/mm` picker shows cumulative model `Uses` counts.
- The tool-loop limit is stored in `model_prefs.json` and can be overridden with `--max-tool-loops`.
- `--password` or `--api-password` avoids interactive password prompts for locked API accounts.

### Local Gemini failover proxy

The CLI can expose its existing encrypted API-account rotation as a loopback-only Gemini-compatible proxy. It forwards
the original `generateContent` JSON to Google and tries the next saved account when the upstream response is a quota or
rate-limit error. No real Google key is exposed to the proxy client.

Set the encrypted-account password and a local client key, then start it:

```powershell
$env:GEMINI_ACCOUNTS_PASSWORD = "your-api-accounts-password"
$env:GEMINI_PROXY_KEY = "local-gemini-proxy-key"
python .\gemini_cli.py --proxy --proxy-port 8765
```

The proxy accepts requests at:

```text
http://127.0.0.1:8765/v1beta/models/<model>:generateContent?key=local-gemini-proxy-key
```

Configure Pi's Google model/provider base URL as `http://127.0.0.1:8765` and its API key as
`local-gemini-proxy-key`. Keep the bind address at `127.0.0.1` unless you intentionally add authentication and network
controls for remote clients.

When `/test` runs in this CLI, every passing Gemini model is also synchronized into Pi's
`C:\Users\<user>\.pi\agent\models.json` and `settings.json` under `google-failover`. Run `/reload` in Pi after the test
to refresh its model picker. If no models pass, the existing Pi failover catalog is left unchanged.

### Pi setup on Windows

Restore the Pi provider files from this project's `pi` folder into `C:\Users\<user>\.pi\agent`. The saved settings use
`google-failover/gemini-3.1-flash-lite` by default. On Windows with Scoop Git, set this in the Pi agent `settings.json`
so Pi can find Bash for its command tool:

```json
"shellPath": "~\\scoop\\apps\\git\\current\\bin\\bash.exe"
```

If Pi says it cannot find Git Bash, verify that `C:\Users\<user>\scoop\apps\git\current\bin\bash.exe` exists,
then restart Pi. Do not add `npm:pi-multi-account` just for this provider; Pi may try to install configured packages
on startup. Keep other packages only when they are intentionally needed.

The proxy prints safe diagnostics to its console, including `attempt`, `upstream_error`, `failover`, and `success` events
with account names, model names, status codes, and mode. It never logs API keys or request contents.
- `/test` is the model testing command; `/mm test` remains an alias.



## Gemini Live app integration
The Gemini Live desktop app runs this CLI with `-p` for each turn and resumes a transcript using `--load-transcript` / `--save-transcript`, keeping tool calls and conversation state between turns. It passes the selected model and configured project root.

App integration options:
- `--raw-output` emits `__APP_RESPONSE_BEGIN__` / `__APP_RESPONSE_END__` markers around raw Markdown so a chat renderer can format tables and lists.
- `--no-notify` suppresses desktop notification hooks for the process.
- `--no-memory` removes `save_memory`, `read_memory`, `list_memories`, and `delete_memory` from the tool catalog for that run.

The app sets `PYTHONIOENCODING=utf-8` and `PYTHONUTF8=1` so Unicode responses can be captured on Windows.

