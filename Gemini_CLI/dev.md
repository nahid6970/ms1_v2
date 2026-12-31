# Developer Guide

## Documentation workflow

- Use [md/core/AI_CONTEXT.md](md/core/AI_CONTEXT.md) as the standalone project map and current code reference.
- Keep current behavior in `md/core/` and user-facing orientation in `README.md`.
- Add dated implementation records to [md/changelog/RECENT.md](md/changelog/RECENT.md) and engineering/process notes to [md/changelog/DEV.md](md/changelog/DEV.md).
- Record historical defects and resolutions in [md/incidents/PROBLEMS_AND_FIXES.md](md/incidents/PROBLEMS_AND_FIXES.md).
- Preserve existing detailed topic notes under `md/`, `skills/`, and `pi/`; update their navigation links when their location changes.

## Repository layout

- `gemini_cli.py`: main CLI, tool catalog/dispatch, clients, proxy and state handling.
- `codex_mcp_server.py`: stdio MCP bridge to shared tools.
- `screen_paint.py`: PyQt6 annotation overlay.
- `md/core/`: current architecture, feature and UX truth.
- `md/changelog/` and `md/incidents/`: dated history.
- `skills/` and `pi/`: runtime skills and Pi integration material.
