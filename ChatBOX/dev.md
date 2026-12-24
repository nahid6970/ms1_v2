# ChatBOX Developer Guide

Lightweight, project-scoped AI chat for Terminal_TUI and Gemini_CLI. The UI is a single HTML/CSS/JS template served by Flask; it has no frontend build step.

## Start

In separate PowerShell terminals:

```powershell
python C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py --proxy
python C:\Users\nahid\delta\ms1\ChatBOX\app.py
```

Open `http://127.0.0.1:5588`.

## Architecture

```text
Browser (templates/index.html) → Flask (app.py)
                                  ├─ Gemini_CLI proxy: Gemini/Codex models
                                  ├─ Gemini_CLI module: tools and skills
                                  ├─ Terminal_TUI: projects, pins, Codex profile API
                                  └─ chats/<project-slug>/*.json: chat storage
```

## Invariants

- Keep conversations scoped to their project slug.
- Reuse Terminal_TUI and Gemini_CLI as the source for project, model, and tool data.
- Preserve the three access modes: Full access, Ask approval, and Read-only.
- Keep credentials and user chat/upload data out of source control.
- Give meaningful interactive HTML elements stable IDs or data attributes.
- Keep the frontend build-free.

## Project files

- `app.py` — Flask APIs, streaming, integrations, tool access, and chat persistence.
- `templates/index.html` — complete browser interface and client-side logic.
- `README.md` — user setup and overview.
- `chatbox_config.json` — local settings.

## Documentation

- [AI context](md/AI_CONTEXT.md)
- [Features](md/FEATURES.md)
- [UI/UX](md/UI_UX.md)
- [Keyboard shortcuts](md/KEYBOARD_SHORTCUTS.md)
- [Problems and fixes](md/PROBLEMS_AND_FIXES.md)
- [Recent changes](md/RECENT.md)

## Environment overrides

| Variable | Default |
|---|---|
| `CHATBOX_PORT` | `5588` |
| `CHATBOX_HOST` | `127.0.0.1` |
| `GEMINI_PROXY_URL` | `http://127.0.0.1:8765` |
| `GEMINI_PROXY_KEY` | `pi-local-secret` |
| `TERMINAL_TUI_DIR` | `C:\Users\nahid\delta\ms1\Terminal_TUI` |
| `GEMINI_CLI_DIR` | `C:\Users\nahid\delta\ms1\Gemini_CLI` |
