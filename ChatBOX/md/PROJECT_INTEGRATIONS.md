# Connected Project Map

This file maps the local projects ChatBOX exchanges data or requests with. When an issue crosses one of these links, inspect both the caller and the owner before deciding which repositories need code changes.

| Project pair | Direction and contract | Check both sides when |
| --- | --- | --- |
| ChatBOX → Terminal_TUI | ChatBOX reads Terminal_TUI's `tui_config.json` for workspaces and calls `/api/codex/limits` and `/api/codex/set-profile` for quota and profile switching. | Workspace/project selection, Codex usage, or profile switching fails. |
| ChatBOX → Gemini_CLI | ChatBOX uses Gemini_CLI's local proxy for Gemini and `codex:*` generation and streaming; reads model/usage data and skills; imports `FUNCTIONS` and `execute_tool()`. | Generation/streaming, model listing, skill loading, or tool execution fails. |
| Terminal_TUI → Gemini_CLI | Terminal_TUI uses the same proxy for model listing, Gemini and `codex:*` suggestions, and dynamically imports the shared tool catalog/executor. | ChatBOX and Terminal_TUI show related failures in proxy requests, model metadata, or tools. |

## Fix workflow

1. Trace the failing call from the UI/consumer to the API, proxy, or imported implementation that owns it.
2. Inspect the linked project's caller and provider code. Change each repository that needs a change; avoid unrelated edits when the other side is unaffected.
3. Preserve request/response, model metadata, streaming, and tool contracts for all consumers.
4. Record resolved bugs in `md/PROBLEMS_AND_FIXES.md` and work in `md/RECENT.md` in each repository changed.

Related context: `md/AI_CONTEXT.md`, `C:\Users\nahid\delta\ms1\Terminal_TUI\md\PROJECT_INTEGRATIONS.md`, and `C:\Users\nahid\delta\ms1\Gemini_CLI\md\PROJECT_INTEGRATIONS.md`.
