# ChatBOX AI Context

ChatBOX is a local project-based AI chat GUI. Flask serves a build-free HTML/CSS/JS frontend. It reads projects and pins from Terminal_TUI and uses Gemini_CLI for models, tool execution, skills, and usage information. Chats are stored under `chats/<project-slug>/*.json`.

## Main files

- `app.py`: Flask routes, streaming, integrations, tool handling, persistence.
- `templates/index.html`: browser UI and client-side logic.
- `chatbox_config.json`: local runtime settings.

## Invariants

- Keep chat data scoped to its project.
- Preserve Full access, Ask approval, and Read-only semantics.
- Keep local credentials and user data out of Git.
- Maintain stable selectors for meaningful interactive elements.
- No frontend build step. KaTeX 0.16.22 is loaded from jsDelivr.
