# ChatBOX

Lightweight, **zero-build** local AI chat GUI modeled after **Terminal_TUI** (single-file HTML/CSS/JS + Flask backend) and powered by **Gemini_CLI**'s failover proxy, tools, skills, and usage tracking.

## Run

```powershell
python C:\Users\nahid\delta\ms1\ChatBOX\app.py
```

Open **http://127.0.0.1:5588** in your browser.

Make sure the `Gemini_CLI` proxy is running (it serves both Gemini failover and `codex:*` models):

```powershell
python C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py --proxy
```

## What It Connects To

- **Projects:** Reads `C:\Users\nahid\delta\ms1\Terminal_TUI\tui_config.json` (same order and pins as Terminal_TUI).
- **Models:** Reads `C:\Users\nahid\delta\ms1\Gemini_CLI\working_models.json` plus live models from `http://127.0.0.1:8765/v1beta/models`.
- **Tools:** Dynamically imports `FUNCTIONS` and `execute_tool()` from `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py` and categories from `tools.json`.
- **Skills:** Reads `C:\Users\nahid\delta\ms1\Gemini_CLI\skills\*.md` (triggered with `$` in the composer).
- **Usage:** Reads `C:\Users\nahid\delta\ms1\Gemini_CLI\account_usage.json`.
- **Codex profiles and quota:** Reads saved Codex profiles and live per-profile quota from Terminal_TUI's `/api/codex/limits` endpoint. Quota requests run concurrently for the saved profiles; the usage view shows each profile's remaining quota and reset countdown, and lets you switch the active profile through `/api/codex/set-profile`.
- **Chats:** Stored per project in `C:\Users\nahid\delta\ms1\ChatBOX\chats\<project-slug>\*.json`.
- **Empty projects:** Projects with no chats keep a clean sidebar; use the project row's **+** button to create the first chat.

## Composer Features

- `@` — fuzzy-pick files from the active project folder and attach them to the message.
- `$` — attach a `Gemini_CLI` skill Markdown file to the turn's system instruction.
- `/` — quick commands (`/new`, `/reset`, `/summ`, `/mm`, `/tool`, `/usage`, `/effort`, `/folder`, `/settings`).
- Paperclip / Ctrl+V image paste — upload files or screenshots.
- Tool wrench — toggle `Gemini_CLI` tools per chat, grouped by category.
- Folder icon — open the active project folder in Explorer.
- Model picker — switch between Gemini and `codex:*` models.
- Reasoning effort — `Low` / `Medium` / `High` / `XHigh` (passed as Gemini `thinkingBudget`).
- Access mode — `Full access`, `Ask approval` (inline Allow / Allow All / Deny cards), or `Read-only`.
- Green pill — estimated context window usage `%`.
- Purple pill — today's `Gemini_CLI` request count vs configurable daily soft cap (click for `/usage` breakdown).
- Usage modal — view live Codex quota and reset timing for all saved profiles, then select **Use** to switch the active Codex profile. The displayed quota is unavailable when Terminal_TUI cannot provide live data.
- `F1` — Quick Open project switcher.

## Response formatting

- Chat messages render Markdown plus KaTeX math. Use `$...$` or `\(...\)` for inline math, and `$$...$$` or `\[...\]` for centered display math. Gemini's occasional `$$$...$$$` form is accepted too.
- Common undelimited Gemini LaTeX expressions, including `\frac{a}{b}` and `\sqrt{x}`, are detected. A line with a math command after a colon (for example, `Result: \sum ...`) renders the expression after the colon as inline math.
- Escaped dollar signs inside math are treated as currency symbols. Inline code and fenced code remain literal and are not passed to KaTeX.
- Long display equations scroll horizontally inside a styled panel. KaTeX 0.16.22 JavaScript and CSS load from jsDelivr, matching ChatBOX's zero-build CDN setup; math rendering needs the CDN assets to be reachable.

## Environment Overrides

- `CHATBOX_PORT` (default `5588`)
- `CHATBOX_HOST` (default `127.0.0.1`)
- `GEMINI_PROXY_URL` (default `http://127.0.0.1:8765`)
- `GEMINI_PROXY_KEY` (default `pi-local-secret`)
- `TERMINAL_TUI_DIR` (default `C:\Users\nahid\delta\ms1\Terminal_TUI`)
- `GEMINI_CLI_DIR` (default `C:\Users\nahid\delta\ms1\Gemini_CLI`)
