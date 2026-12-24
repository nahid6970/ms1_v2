# Connected Project Map

This file maps the local projects that consume Gemini_CLI data, APIs, or implementations. When an issue crosses one of these links, inspect both the caller and the owner before deciding which repositories need code changes.

| Project pair | Direction and contract | Check both sides when |
| --- | --- | --- |
| Terminal_TUI → Gemini_CLI | Terminal_TUI calls Gemini_CLI's local `--proxy` API for Gemini and `codex:*` model discovery, generation, and streaming. It imports `FUNCTIONS` and `execute_tool()` for tool execution. | Proxy routes/payloads/streaming, model metadata, or tool definitions/execution change or fail. |
| ChatBOX → Gemini_CLI | ChatBOX calls the same proxy for Gemini and `codex:*` chat generation, reads model and usage data and skills, and imports `FUNCTIONS` / `execute_tool()`. | Chat generation/streaming, model listing, skills, or tool execution fails. |
| ChatBOX → Terminal_TUI | ChatBOX reads Terminal_TUI's `tui_config.json` and calls `/api/codex/limits` and `/api/codex/set-profile`. | Workspace/project selection, Codex usage, or profile switching fails. |
| Gemini_CLI → Codex CLI | `CodexExecClient` starts the local Codex executable for `codex:*` requests. Codex reads authentication and state from `CODEX_HOME` (normally `~/.codex`). | Codex startup, profile permissions, authentication, or model execution fails. |

## Fix workflow

1. Trace the failing call from the UI/consumer to the API, proxy, or imported implementation that owns it.
2. Inspect the linked project's caller and provider code. Change each repository that needs a change; avoid unrelated edits when the other side is unaffected.
3. Preserve request/response, model metadata, streaming, and tool contracts for all consumers.
4. Record resolved bugs in `md/PROBLEMS_AND_FIXES.md` and work in `md/RECENT.md` in each repository changed.

Related context: `md/AI_CONTEXT.md`, `md/INTEGRATIONS.md`, `C:\Users\nahid\delta\ms1\ChatBOX\md\PROJECT_INTEGRATIONS.md`, and `C:\Users\nahid\delta\ms1\Terminal_TUI\md\PROJECT_INTEGRATIONS.md`.
