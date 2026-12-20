# Gemini CLI Integrations & Move Guide

How external apps connect to `C:\Users\nahid\delta\ms1\Gemini_CLI`, how model usage counts are updated, and what to update if you move any project folder.

## 1. Gemini Live Desktop App (CLI mode)

- **Connection:** Direct Python subprocess spawn from `C:\Users\nahid\delta\ms1\statusbar\gemini-live-app\server.js`.
- **Hardcoded paths (with env var overrides):**
  - Model list (primary): `C:/Users/nahid/delta/ms1/Gemini_CLI/model_prefs.json` → `model_usage_counts` (`GEMINI_CLI_MODEL_PREFS_PATH`), read live on connect/send and sorted by usage count descending. **Do not rename or change the `model_usage_counts` structure without updating `gemini-live-app/server.js`.**
  - Model catalog (fallback): `C:/Users/nahid/delta/ms1/Gemini_CLI/pi/models.json` (`GEMINI_CLI_MODELS_PATH`)
  - CLI script: `C:/Users/nahid/delta/ms1/Gemini_CLI/gemini_cli.py` (`GEMINI_CLI_SCRIPT`)
  - Default fallback project root: `C:/Users/nahid/delta/ms1/Terminal_TUI/gemini_terminal_cli` (overridden by `cli_project_root` in `gemini_live_config.json`)
- **Config location (packaged app):** `gemini-live-app/electron/main.cjs` resolves `gemini_live_config.json` relative to itself (`../../../../../../gemini_live_config.json`, or `GEMINI_LIVE_CONFIG_PATH`).
- **Session transcript:** Stored outside the project at `%APPDATA%\Gemini Live\cli-session.json`.
- **Usage tracking:** **Yes.** Calls `gemini_cli.py -p`, which invokes `record_model_usage(client.model)` inside `run_turn()` on every successful `client.generate(...)` call.
  - *(Voice and Text modes call the Gemini SDK directly and do not increment `model_usage_counts`.)*

## 2. Pi AI Agent (`--proxy` mode)

- **Connection:** Local HTTP proxy on `http://127.0.0.1:8765/v1beta` (authenticated with `cli_proxy_key` / local proxy key; Pi never sees real Google API keys or the account-store password).
- **Config location:** `C:\Users\<user>\.pi\agent\` (`PI_AGENT_DIR = Path.home() / ".pi" / "agent"` in `gemini_cli.py`).
- **Model sync:** Running `/test` in Gemini CLI writes passing models into `pi/models.json` and `pi/settings.json`; run `/reload` in Pi afterward.
- **Usage tracking:** **Yes (added 2026-12-19).** `GeminiFailoverRouter.generate()` and `GeminiFailoverRouter.open_stream()` call `record_proxy_model_usage(model)` on success, incrementing `model_usage_counts` in `model_prefs.json` atomically under `_MODEL_PREFS_LOCK`.
  - Restart any running `gemini_cli.py --proxy` process after updating `gemini_cli.py`.

## 3. Internal CLI State

- `gemini_cli.py` resolves `model_prefs.json` and `api_accounts.lock` **relative to its own script location** (`Path(__file__).with_name(...)`), so they move cleanly with the `Gemini_CLI` folder.

## 4. What Breaks If You Move Projects

| Moved folder | Impact | What to update |
| --- | --- | --- |
| `C:\Users\nahid\delta\ms1\Gemini_CLI` | Gemini Live CLI mode cannot find `gemini_cli.py` or `pi/models.json`. Pi breaks only in whatever script/shortcut starts `gemini_cli.py --proxy`. `model_prefs.json` & `api_accounts.lock` move cleanly with it. | Update the two paths in `gemini-live-app/server.js` (or set `GEMINI_CLI_SCRIPT` and `GEMINI_CLI_MODELS_PATH`) and rebuild `Gemini Live.exe`. Update your `--proxy` launch command. |
| `gemini-live-app` / `release/win-unpacked` | Packaged app cannot find `gemini_live_config.json` (no API key or CLI password). | Keep `win-unpacked` in its relative position, set `GEMINI_LIVE_CONFIG_PATH`, or update the relative path in `electron/main.cjs`. |
| `C:\Users\nahid\delta\ms1\Terminal_TUI\gemini_terminal_cli` | Only affects the default fallback project root when `cli_project_root` is unset. | Pick a new folder in Gemini Live **Settings → CLI project folder**. |
| `C:\Users\<user>\.pi\agent` | `/test` sync targets `Path.home() / ".pi" / "agent"`. | Update `PI_AGENT_DIR` in `gemini_cli.py` only if you relocate it. |
