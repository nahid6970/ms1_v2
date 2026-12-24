# AI Context

Gemini CLI is a Python command-line application for using Gemini models and local Codex CLI models. The repository also documents browser automation, usage tracking, Gemini Live, Pi, and Codex MCP integrations.

## Entry points and supporting areas
- `gemini_cli.py`: main CLI implementation (includes `CodexExecClient` for `codex:*` models).
- `codex_mcp_server.py`: pure-stdlib stdio MCP server (`gemini_cli_tools`) exposing desktop, screenshot/vision, browser, memory, and search tools to Codex CLI.
- Codex MCP server configuration is injected for each `codex exec` invocation; it does not require a persistent `codex mcp add` entry. Codex runs with `--dangerously-bypass-approvals-and-sandbox` to support the requested desktop automation.
- When started directly on a Codex model, Gemini account loading is deferred until `/mm` or `/test`. `/test` checks Gemini models with up to five concurrent requests, skips Codex models, hides every failed Gemini model from `/mm`, and restores passing models.
- `skills/`: skill and instruction documents used by the application.
- `pi/`: Pi integration setup.
- `md/`: development documentation and feature guides.
- `working_models.json` (gitignored, written by `/test`): single source of truth for passing Gemini models plus discovered `codex:*` models (sorted by `model_usage_counts` desc). Consumed by `GeminiProxyHandler` (`GET /v1beta/models`), **Terminal TUI** (`GET /api/ai/models`), and **Gemini Live** (`statusbar/gemini-live-app/server.js`). Keep its `{ "updated_at": "...", "models": [{ "id", "displayName", "provider", "uses" }] }` shape intact.
- `model_prefs.json`: stores CLI preferences (`codex_reasoning_effort`, etc.) and `model_usage_counts`; **Gemini Live** and **Terminal TUI** fall back to `model_usage_counts` when `working_models.json` does not exist yet.
- `account_usage.json` (gitignored): stores per-account `today` (auto-reset on date change) and overall model usage counts, updated by direct CLI and `--proxy` calls and viewed via the interactive `/usage [account]` UI.
- **Cross-project dependents (see `md/INTEGRATIONS.md`):**
  - **Terminal TUI (`C:\Users\nahid\delta\ms1\Terminal_TUI`)** depends on `gemini_cli.py --proxy` (`http://127.0.0.1:8765`, `GET /v1beta/models` and `POST /v1beta/models/<model>:(generateContent|streamGenerateContent)`) for all Gemini and `codex:*` AI suggestions, `/api/ai-command`, and model dropdowns. Keep those routes, `candidates[0].content.parts[0].text` response shape, and URL-decoded `codex:*` routing intact.
  - **ChatBOX (`C:\Users\nahid\delta\ms1\ChatBOX`)** uses the same proxy for Gemini and `codex:*` chat generation, imports `FUNCTIONS` and `execute_tool()` from `gemini_cli.py`, and reads `working_models.json`, `account_usage.json`, and Gemini_CLI skills. Keep the proxy protocol, stream behavior, model metadata, and tool catalog/execution interface compatible with ChatBOX as well as Terminal TUI.
  - **Pi** depends on the same `--proxy` endpoint and `/test` syncing into `~/.pi/agent/models.json` & `settings.json`.
  - **Gemini Live** spawns `gemini_cli.py -p` and reads `model_prefs.json` `model_usage_counts`.

## Connected Project Bug-Fix Workflow
Terminal TUI, ChatBOX, Gemini Live, and other proxy consumers share contracts maintained here. For a reported integration issue, inspect the Gemini_CLI provider implementation and the affected consumer before deciding the scope. Fix every side that needs a change, preserve compatibility for unaffected consumers, and update `md/PROBLEMS_AND_FIXES.md` and `md/RECENT.md` in each repository changed. ChatBOX also depends on Terminal TUI for workspace data and Codex quota/profile endpoints; consult `C:\Users\nahid\delta\ms1\ChatBOX\md\AI_CONTEXT.md` and `C:\Users\nahid\delta\ms1\Terminal_TUI\md\AI_CONTEXT.md` for those links.

## Important invariants
- Keep the CLI's existing command-line and interactive workflows compatible when changing behavior.
- Treat credentials and local configuration as sensitive; do not copy secrets into docs.
- Browser automation guidance should describe the current implementation, and distinguish DOM/accessibility selectors from coordinate-based desktop automation.
- Keep durable project context here concise; put session history in `RECENT.md`.

## Workflow
Read `dev.md` and the relevant topic guide before changing a feature. Document resolved defects in `PROBLEMS_AND_FIXES.md` and development sessions in `RECENT.md`.
