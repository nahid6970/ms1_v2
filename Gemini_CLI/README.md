# Gemini CLI

Gemini CLI is a Python terminal assistant that can chat with Google Gemini or local Codex CLI models, call local tools, and expose a loopback Gemini-compatible proxy for other applications. The repository also contains a stdio MCP bridge for Codex, a Windows screen annotation overlay, integration setup files, and skills.

## Start

From this directory, use Python 3.10 or newer:

```powershell
python .\gemini_cli.py
python .\gemini_cli.py -p "Summarize this repository"
python .\gemini_cli.py --project-root C:\path\to\workspace
python .\gemini_cli.py --help
```

Authentication can come from `GEMINI_API_KEY` or an encrypted account added with `/addapi`. A password-protected `api_accounts.lock` is read when an account is loaded. Optional integrations may need their own local tools: Codex CLI, `agent-browser`, Tesseract plus `pytesseract` for OCR, and PyQt6 for `--gui` or screen painting. The script currently attempts to install missing `prompt_toolkit` (and GUI mode attempts PyQt6); review `gemini_cli.py`'s startup dependency behavior before running in an offline or controlled environment.

## Main workflows

- Interactive chat: `/mm`, `/api`, `/tool`, `/usage`, `/failover`, `/test`, `/resume`, `/system`, `/skill`, `/paint`.
- One-shot/app mode: `-p`, `--raw-output`, `--load-transcript`, `--save-transcript`, `--no-notify`, `--no-memory`.
- Local proxy: set `GEMINI_ACCOUNTS_PASSWORD` and `GEMINI_PROXY_KEY`, then run `python .\gemini_cli.py --proxy`. It binds to `127.0.0.1:8765` by default.
- Codex models: choose a `codex:*` model in `/mm` or pass `--model codex:<model>`; Codex CLI must be installed and available.

## Documentation

- [Complete project context for AI agents](md/core/AI_CONTEXT.md) — intended as a standalone project briefing.
- [Architecture](md/core/ARCHITECTURE.md), [current features](md/core/FEATURES.md), and [UI/UX](md/core/UI_UX.md).
- [Recent changes](md/changelog/RECENT.md), [development history](md/changelog/DEV.md), and [incident history](md/incidents/PROBLEMS_AND_FIXES.md).
- [Existing detailed guides and historical notes](md/): browser automation, usage tracking, integrations, screenshot tools, and prior fixes.

## Data and integrations

Runtime state files include `model_prefs.json`, `working_models.json`, `account_usage.json`, `prompt_history.txt`, `api_accounts.lock`, `memory/`, `transcripts/`, and `screenshots/`. Some are ignored by Git and may contain local or sensitive state. Do not commit credentials or copy their contents into documentation.

The proxy, MCP, Pi, Gemini Live, and connected-app contracts are described in [AI_CONTEXT](md/core/AI_CONTEXT.md) and the retained [integration guide](md/INTEGRATIONS.md). Keep their documented request/response and JSON shapes compatible when changing shared code.
