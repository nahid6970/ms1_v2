# Terminal TUI - AI Context / Project Brief

> Short, stable summary for AI handoff. Update only when the project shape changes.

## What It Is
A **web-based multi-workspace terminal dashboard** for Windows. Each workspace maps to a project folder with a persistent PowerShell session, advanced git integration, split panes, mobile controls, and a full-featured file explorer.

## Tech Stack
| Layer | Technology |
|-------|-----------|
| Backend | Python 3 — Flask + Flask-SocketIO |
| Frontend | Vanilla JS — Single-page `templates/index.html` |
| Terminal | Xterm.js (rendering) + WinPTY (Windows PTY) |
| Real-time | Socket.IO (namespace `/pty`) |
| Storage | `projects.json` (server) + `localStorage` (client) |

## Entry Points
- **`app.py`** — Flask server, all REST API routes, WebSocket handlers, terminal session management. Runs on port `5577`. Registers the integrated chat blueprint from `chat_backend.py`.
- **`chat_backend.py`** — Flask blueprint (`/api/chat/*`) for the integrated Chat GUI: Gemini via the `Gemini_CLI` failover proxy + shared tools/skills/usage, and Codex directly via the local `codex --no-daemon app-server --listen stdio://` JSON-RPC harness (same protocol as T3 Code).
- Terminal sessions also expose pane listing, sanitized output retrieval, and run-in-pane routes used by the Chat ↔ Terminal bridge; chat uploads preserve binary file attachments and can open permitted files in the host default application.
- **`templates/index.html`** — Entire frontend SPA (~8700 lines). All JS/CSS is inline except the integrated chat assets (`static/chat.css`, `static/chat.js`). No build step.
- **`projects.json`** — Located at `C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\projects.json`. Stores workspace configs, bookmarks, themes, layouts.
- **`Project_data/<workspace>/`** — Per-workspace PowerShell profile (`profile.ps1`), command history (`history.txt`), and integrated chat threads (`chats/*.json`).

## External AI Dependency (`Gemini_CLI` Proxy)
Terminal TUI routes its Gemini and `codex:*` AI suggestions, `/api/ai-command` (Gemini branch), and model dropdowns through the local failover proxy in **`C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py --proxy`** (default `http://127.0.0.1:8765`).
- Override via env vars `GEMINI_PROXY_URL` / `GEMINI_PROXY_KEY` or `tui_config.json` `gemini_proxy: {enabled, url, key}`.
- Model listing: `GET /api/ai/models` reads `C:\Users\nahid\delta\ms1\Gemini_CLI\working_models.json` (written by `/test`, overridable via `GEMINI_CLI_WORKING_MODELS_PATH`, falling back to `model_prefs.json` `model_usage_counts` minus `hidden_models`), plus any extra `codex:*` models from the proxy.
- Shared hidden models: eye-icon visibility toggles persist server-side in gitignored `hidden_models.json` via `GET/POST /api/ai/hidden-models` (synced across `localhost` and LAN IPs).
- Generation: `_build_gemini_generate_url()` -> proxy `POST /v1beta/models/<model>:generateContent?key=...` (Gemini account failover + read-only ephemeral `codex:*` runs).
- Keep the proxy running in the background; to bypass it temporarily, set `"gemini_proxy": {"enabled": false}` in `tui_config.json`.
- Tool execution: `/api/ai-command` dynamically loads `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py` (overridable via `GEMINI_CLI_SCRIPT`) to reuse its `FUNCTIONS` schema catalog and `execute_tool()` (`Terminal_TUI/ai_tools.py` has been removed).
- Integrated Chat GUI (`chat_backend.py`): Gemini models use the `Gemini_CLI` proxy (`streamGenerateContent`) and shared `FUNCTIONS` / `execute_tool()`, `tools.json`, `skills/*.md`, and `account_usage.json`. Codex models in the integrated chat bypass `Gemini_CLI`'s `codex:*` proxy and spawn `codex --no-daemon app-server --listen stdio://` directly over JSON-RPC.
- Auto-start & health check: `Terminal_TUI` checks `127.0.0.1:8765` at startup (background thread) and on-demand before any proxied AI request (`_ensure_gemini_proxy_running()`, also exposed at `GET /api/ai/proxy-status`). If not running, it spawns `gemini_cli.py --proxy` in the background using `GEMINI_ACCOUNTS_PASSWORD` (resolved from env var, `tui_config.json` `gemini_proxy.password`, or `gemini_live_config.json` `cli_api_password`) and `GEMINI_PROXY_KEY` in the child environment (no `--password` CLI flag). Set `"gemini_proxy": {"auto_start": false}` in `tui_config.json` to disable auto-start.
- Cross-project integration details: `C:\Users\nahid\delta\ms1\Gemini_CLI\md\INTEGRATIONS.md`.

## Connected Projects and Cross-Project Fixes
Terminal TUI is part of a connected local app set. Treat an integration bug as a possible provider-and-consumer issue: inspect the relevant code and contract in each dependent project, and update both sides when both need changes. Do not assume a fix in this repository automatically fixes the other apps.
- **ChatBOX** (`C:\Users\nahid\delta\ms1\ChatBOX`) reads Terminal TUI's `tui_config.json` for workspace names, paths, and pins. It calls Terminal TUI's `/api/codex/limits` and `/api/codex/set-profile` for Codex quota and profile switching. ChatBOX sends Gemini and `codex:*` generations to the Gemini_CLI proxy and dynamically imports Gemini_CLI's `FUNCTIONS` and `execute_tool()` for tool execution. If project selection, Codex profiles/quota, model requests, or tools break, inspect the owning API and the ChatBOX consumer.
- **Gemini_CLI** (`C:\Users\nahid\delta\ms1\Gemini_CLI`) provides the shared proxy, model catalog, and tool implementation used by Terminal TUI and ChatBOX. Changes to proxy routes, model response shapes, account behavior, or tool interfaces must be checked against both consumers.
- **Cross-project workflow:** identify the owner and consumers from `md/INTEGRATIONS.md` in Gemini_CLI and the AI context/README in ChatBOX; trace the failing request in both codebases; fix each side that actually requires a change; keep shared endpoint and payload behavior compatible; record the issue in each affected project's `md/PROBLEMS_AND_FIXES.md` and `md/RECENT.md`.

## Critical Invariants
1. **Terminal sessions** are keyed as `<project>` (main) or `<project>::<pane-id>` (splits) in the `active_sessions` dict.
2. **PowerShell profiles** are auto-regenerated on session start. User customizations are preserved below the `# Add your custom project aliases...` marker.
3. **Codex profile management** uses a separate script at `~/.terminal_tui/codex_profile.ps1` that sets `$env:CODEX_HOME`. User's main profile imports this once. Backend route `/api/codex/set-profile` updates the separate script, keeping the main profile clean.
4. **Git commands** resolve `git_root` via `git rev-parse --show-toplevel` and use `pathspec` for the workspace subfolder. Always use `creationflags=0x08000000` on Windows to hide console windows.
5. **All modals** use `.modal-overlay` + `.modal-content` + `.classList.add('show')` / `.remove('show')` pattern.
6. **Status bar buttons** use the `.sbicon-btn` class with inline SVG icons.
7. **File explorer** actions (run, view, delete) show on hover via an `actionsContainer` with `opacity` toggle.

## What Not to Break
- The PowerShell profile regeneration logic (system section + user customization marker).
- The `splitTerminal()` function — it handles all pane creation/layout management.
- The `projects.json` read/write cycle — many routes read, modify, and write back.
- Socket.IO namespace `/pty` — terminal I/O depends on this.

## Common Gotchas
- **PowerShell special characters**: When wrapping commands for execution, use `-EncodedCommand` with Base64 to avoid parsing issues with `$?`, quotes, etc.
- **File paths**: Always use `os.path.normpath()` and validate with `.startswith(base_path)` to prevent path traversal.
- **Frontend is one huge file**: `index.html` contains all HTML, CSS, and JS inline. Search by function name or HTML ID, not by file.
- **Port 5577** is hardcoded in `app.py`.
- **Terminal keyboard focus**: F1/F5 are handled in a document capture listener because xterm.js can consume function keys before bubbling listeners. Ctrl+C copies only when xterm has a selection; otherwise it must continue to send the interrupt signal.

## Preferred Workflow
1. **New features**: Add HTML (modal/UI) → Add JS functions → Add backend API route if needed.
2. **Bug fixes**: Document in `md/PROBLEMS_AND_FIXES.md` with root cause.
3. **No build step:** Frontend changes take effect after refreshing the browser; backend Python changes generally need the Flask app restarted.
4. **End every user-facing response with an action note** stating whether the change requires an app restart, only a browser refresh, or neither. If a new terminal session or another step is needed instead, say that clearly. Do not claim an app restart is required for frontend-only changes.
