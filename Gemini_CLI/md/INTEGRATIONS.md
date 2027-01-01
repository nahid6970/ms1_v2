# Gemini CLI Integrations & Move Guide





How external apps connect to `C:\Users\nahid\delta\ms1\Gemini_CLI`, how model usage counts are updated, and what to update if you move any project folder.





## 1. Gemini Live Desktop App (CLI mode)





- **Connection:** Direct Python subprocess spawn from `C:\Users\nahid\delta\ms1\statusbar\gemini-live-app\server.js`.


- **Hardcoded paths (with env var overrides):**


  - Model list (primary): `C:/Users/nahid/delta/ms1/Gemini_CLI/working_models.json` (`GEMINI_CLI_WORKING_MODELS_PATH`, written by `/test`), with fallback to `C:/Users/nahid/delta/ms1/Gemini_CLI/model_prefs.json` → `model_usage_counts` (`GEMINI_CLI_MODEL_PREFS_PATH`). **Do not rename or change either shape without updating `gemini-live-app/server.js`.**
  - Model catalog (fallback): `C:/Users/nahid/delta/ms1/Gemini_CLI/pi/models.json` (`GEMINI_CLI_MODELS_PATH`)


  - CLI script: `C:/Users/nahid/delta/ms1/Gemini_CLI/gemini_cli.py` (`GEMINI_CLI_SCRIPT`)


  - Default fallback project root: `C:/Users/nahid/delta/ms1/Terminal_TUI/gemini_terminal_cli` (overridden by `cli_project_root` in `gemini_live_config.json`)


- **Config location (packaged app):** `gemini-live-app/electron/main.cjs` resolves `gemini_live_config.json` relative to itself (`../../../../../../gemini_live_config.json`, or `GEMINI_LIVE_CONFIG_PATH`).


- **Session transcript:** Stored outside the project at `%APPDATA%\Gemini Live\cli-session.json`.


- **Usage tracking:** **Yes.** Calls `gemini_cli.py -p`, which invokes `record_model_usage(client.model)` inside `run_turn()` on every successful `client.generate(...)` call.


  - *(Voice and Text modes call the Gemini SDK directly and do not increment `model_usage_counts`. CLI mode also includes `live:gemini-4-live`, `live:gemini-3.8-live`, and `live:gemini-3.1-flash-live-preview`, which spawn `gemini_cli.py --model live:...` → Terminal TUI's `gemini_live_bridge.mjs` on `127.0.0.1:18766` for tool + screenshot support.)*





## 2. Pi AI Agent (`--proxy` mode)





- **Connection:** Local HTTP proxy on `http://127.0.0.1:8765/v1beta` (authenticated with `cli_proxy_key` / local proxy key; Pi never sees real Google API keys or the account-store password).


- **Config location:** `C:\Users\<user>\.pi\agent\` (`PI_AGENT_DIR = Path.home() / ".pi" / "agent"` in `gemini_cli.py`).


- **Model sync:** Running `/test` in Gemini CLI writes passing models into `pi/models.json` and `pi/settings.json`; run `/reload` in Pi afterward.


- **Usage & failover tracking:** **Yes.** `GeminiFailoverRouter.generate()` and `GeminiFailoverRouter.open_stream()` call `record_proxy_model_usage(model)` on success (incrementing `model_usage_counts` in `model_prefs.json`) and `record_proxy_failover_use(name)` whenever a request succeeds after failing over (`offset > 0`, incrementing `api_accounts[name].failover_uses` shown in `/api`), both atomically under `_MODEL_PREFS_LOCK`.


  - Restart any running `gemini_cli.py --proxy` process after updating `gemini_cli.py`.





## 3. Terminal TUI (`--proxy` mode)

- **Connection:** `C:\Users\nahid\delta\ms1\Terminal_TUI\app.py` calls the local HTTP proxy on `http://127.0.0.1:8765` (overridable via `GEMINI_PROXY_URL` / `GEMINI_PROXY_KEY` env vars or `tui_config.json` `gemini_proxy: {enabled, url, key}`).
- **Endpoints Terminal TUI depends on:**
  - `GET /v1beta/models?key=<proxy_key>` — returns `{ "models": [{ "name": "models/<id>", "displayName": "...", "supportedGenerationMethods": ["generateContent"], "provider": "gemini"|"codex" }] }` built from `working_models.json` (written by `/test`, sorted by usage descending), falling back to `model_prefs.json` `model_usage_counts` minus `hidden_models`, plus any extra discovered `codex:*` models from `list_codex_models()`.
  - `POST /v1beta/models/<model>:generateContent?key=<proxy_key>` (and `:streamGenerateContent`) — used by:
    - `/api/agent/session-title/suggest`
    - `/api/project/<project>/git/suggest-commit`
    - `/api/project/<project>/git/suggest-ignore`
    - `/api/project/<project>/code-merger/suggest-files`
    - `/api/project/<project>/rclone/suggest-ignore`
    - `/api/ai-command` (Gemini branch; skips Gemini tool declarations for `codex:*` models)
- **Codex routing inside the proxy:** When the URL-decoded model name starts with `codex:`, `GeminiProxyHandler` calls `_run_codex_proxy_request()` -> `CodexExecClient.run_turn()` with `enable_mcp=False`, `no_memory=True`, and `ephemeral=True`, then returns a standard Gemini `candidates[0].content.parts[0].text` JSON response (or SSE chunk for `streamGenerateContent`). By default it uses a temporary working directory and `read-only` sandbox. Trusted local callers can pass `_codex_cwd` (an existing directory) and `_codex_sandbox` (`read-only` or `workspace-write`) in the request payload to run in that directory; invalid sandbox values fall back to `read-only`. If the requested directory is missing or invalid, it falls back to the temporary directory and read-only sandbox.
- **Codex account/profile selection:** Every Codex turn rereads `%USERPROFILE%\\.terminal_tui\\codex_profile.ps1`. If it contains a quoted `$env:CODEX_HOME` assignment pointing to an existing directory, that path is placed in the Codex subprocess environment. This lets Terminal TUI account switches apply to subsequent `codex:*` requests without restarting the proxy; absent, invalid, or unreadable profile settings leave the inherited environment unchanged.
- **Gemini failover:** Non-Codex models continue to route through `GeminiFailoverRouter` (circular rotation across `api_accounts.lock` on retryable quota/429/503 errors).
- **Usage & failover tracking:** **Yes.** Both Gemini and `codex:*` proxy calls increment `model_usage_counts` in `model_prefs.json`, and proxy failovers (`offset > 0`) increment `api_accounts[name].failover_uses` via `record_proxy_failover_use(name)` for `/api`.
- **Shared tool catalog & executor:** `Terminal_TUI/app.py` also imports `gemini_cli.py` dynamically (via `GEMINI_CLI_SCRIPT`, default `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py`) to reuse `FUNCTIONS` and `execute_tool()` in `/api/ai-command` (`Terminal_TUI/ai_tools.py` was removed). Keep `FUNCTIONS` and `execute_tool(name, args, cwd, tavily_accounts=...)` signatures compatible.
- **Restart note:** Restart any background `gemini_cli.py --proxy` process after changing `GeminiProxyHandler`, `GeminiFailoverRouter`, or `CodexExecClient`.

## 4. ChatBOX (`--proxy` mode)

- **Connection:** `C:\Users\nahid\delta\ms1\ChatBOX\app.py` calls `http://127.0.0.1:8765` for Gemini and `codex:*` chat generation and model discovery. The proxy URL/key can be changed with `GEMINI_PROXY_URL` / `GEMINI_PROXY_KEY` or ChatBOX settings.
- **Shared model contract:** ChatBOX reads `working_models.json` and live `GET /v1beta/models` results, then calls `POST /v1beta/models/<model>:generateContent` or `:streamGenerateContent`. Keep model IDs, `provider` metadata, Gemini response shape, and SSE stream behavior compatible.
- **Shared tool implementation:** ChatBOX dynamically imports `FUNCTIONS` and `execute_tool()` from `gemini_cli.py`. Keep the catalog and executor signature compatible; coordinate changes with both ChatBOX and Terminal TUI.
- **Other dependencies:** ChatBOX reads `account_usage.json` and `skills/*.md` from this project. Its Codex quota/profile UI uses Terminal TUI's `/api/codex/limits` and `/api/codex/set-profile`; that path is documented in ChatBOX's `md/AI_CONTEXT.md`.
- **Restart note:** Restart `gemini_cli.py --proxy` after changing proxy, model routing, or streaming code. Restart ChatBOX after changing its Python integration code.

## 5. Internal CLI State





- `gemini_cli.py` resolves `model_prefs.json` and `api_accounts.lock` **relative to its own script location** (`Path(__file__).with_name(...)`), so they move cleanly with the `Gemini_CLI` folder.





## 6. Codex CLI models and Gemini CLI MCP tools

- **Connection:** `gemini_cli.py` starts the local `codex` executable for each Codex turn using `codex exec --json`. Codex uses its own local authentication and configuration under `~/.codex`; Gemini API credentials are not used for Codex model requests.
- **Model discovery:** Codex model IDs are read from `~/.codex/models_cache.json` and shown in the `/mm` picker with the `codex:` prefix. Keep Codex installed and available on `PATH` or in a standard install location.
- **MCP tools:** Each Codex run gets a temporary `gemini_cli_tools` stdio MCP server configuration pointing at this repo's `codex_mcp_server.py`. No persistent `codex mcp add` registration is needed. The server exposes the CLI's desktop, screenshot/vision, browser, memory, and web-search tools; screenshot and image inspection results include image content for Codex.
- **Tool selection:** Tools disabled in `model_prefs.json` remain unavailable through MCP. The default MCP set avoids duplicating Codex's native file and shell tools. Set `CODEX_MCP_ALL_TOOLS=1` in the environment to expose those overlapping tools too. Set `CODEX_MCP_NO_MEMORY=1` to suppress memory tools.
- **Reasoning and thread state:** `/effort` and `/codex effort` set the Codex reasoning effort (`low`, `medium`, `high`, `xhigh`, or `max`). The preference is stored in `model_prefs.json`; `codex_thread_id` is stored in transcript files and can be cleared with `/codex reset`.
- **Security:** Codex runs with `--dangerously-bypass-approvals-and-sandbox`, as requested for desktop automation. This gives Codex and its MCP tools unrestricted access under the current user account. Use this mode only for prompts and projects you trust.
- **Gemini/Pi isolation:** Codex model IDs are skipped by Gemini `/test` and are not added to Pi's `google-failover` catalog. Codex calls still update `model_usage_counts`, which Gemini Live reads for its CLI model picker.

Moving the repository does not require a separate Codex MCP registration update because the server path is derived from `gemini_cli.py`. Keep `gemini_cli.py` and `codex_mcp_server.py` together.

## 7. What Breaks If You Move Projects





| Moved folder | Impact | What to update |


| --- | --- | --- |


| `C:\Users\nahid\delta\ms1\Gemini_CLI` | Gemini Live CLI mode cannot find `gemini_cli.py` or `pi/models.json`. Pi and **Terminal TUI** break if the background `gemini_cli.py --proxy` launch command is not updated. `model_prefs.json` & `api_accounts.lock` move cleanly with it. | Update the two paths in `gemini-live-app/server.js` (or set `GEMINI_CLI_SCRIPT` and `GEMINI_CLI_MODELS_PATH`) and rebuild `Gemini Live.exe`. Update your `--proxy` launch command (Terminal TUI only depends on the HTTP URL/key, not the folder path). |


| `gemini-live-app` / `release/win-unpacked` | Packaged app cannot find `gemini_live_config.json` (no API key or CLI password). | Keep `win-unpacked` in its relative position, set `GEMINI_LIVE_CONFIG_PATH`, or update the relative path in `electron/main.cjs`. |


| `C:\Users\nahid\delta\ms1\Terminal_TUI\gemini_terminal_cli` | Only affects the default fallback project root when `cli_project_root` is unset. | Pick a new folder in Gemini Live **Settings → CLI project folder**. |


| `C:\Users\<user>\.pi\agent` | `/test` sync targets `Path.home() / ".pi" / "agent"`. | Update `PI_AGENT_DIR` in `gemini_cli.py` only if you relocate it. |


