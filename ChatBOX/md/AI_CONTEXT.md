# ChatBOX AI Context

ChatBOX is a local project-based AI chat GUI. Flask serves a build-free HTML/CSS/JS frontend. It reads projects and pins from Terminal_TUI and uses Gemini_CLI for models, tool execution, skills, and usage information. Chats are stored under `chats/<project-slug>/*.json`.

## Connected Projects and Cross-Project Fixes
ChatBOX depends on **Terminal_TUI** and **Gemini_CLI**. Before fixing a bug in a connected feature, inspect the provider and consumer paths in all affected repositories. If the shared contract or both implementations need changes, update both; a local-only change is enough when evidence shows the other project is unaffected.
- **Terminal_TUI** (`C:\Users\nahid\delta\ms1\Terminal_TUI`) owns the workspace data ChatBOX reads from `tui_config.json` and the Codex `/api/codex/limits` and `/api/codex/set-profile` endpoints. ChatBOX's Codex usage display and profile switch depend on those routes. Terminal TUI also owns terminal-session Codex launch behavior; ChatBOX's chat-generation path is separate.
- **Gemini_CLI** (`C:\Users\nahid\delta\ms1\Gemini_CLI`) owns the local proxy used for Gemini and `codex:*` model generation, the live model catalog, and the `FUNCTIONS` / `execute_tool()` interface imported by ChatBOX. Check Gemini_CLI when model requests, streaming, model listings, or tools fail.
- **Cross-project workflow:** trace the issue from ChatBOX through its provider route and back to the relevant consumer; preserve endpoint and payload compatibility; make changes in every repository that needs them; document the issue in each affected project's `md/PROBLEMS_AND_FIXES.md` and `md/RECENT.md`. See `README.md` → **What It Connects To** for the current integration map.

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
