# Connected Project Map

This file maps the local projects that exchange data or requests. When an issue crosses one of these links, inspect both the caller and the owner before deciding which repositories need code changes.

| Project pair | Direction and contract | Check both sides when |
| --- | --- | --- |
| Terminal_TUI → Gemini_CLI | Terminal_TUI calls Gemini_CLI's local `--proxy` HTTP API for Gemini and `codex:*` model discovery, generation, and streaming. It dynamically imports Gemini_CLI's `FUNCTIONS` and `execute_tool()` for tool execution. The integrated Chat GUI (`chat_backend.py`) uses the proxy/tools/skills/usage only for **Gemini** models and excludes `codex:*`. | Proxy routes/payloads/streaming, model metadata, `tools.json`, `skills/*.md`, `account_usage.json`, or tool definitions/execution change or fail. |
| Terminal_TUI → Codex CLI | The integrated Chat GUI (`chat_backend.py`) spawns `codex --no-daemon app-server --listen stdio://` directly over JSON-RPC for Codex models (persistent threads, streaming deltas, native `localImage`, approvals, `turn/interrupt`), respecting `~/.terminal_tui/codex_profile.ps1` / selected Codex account ID. | Codex CLI version, app-server JSON-RPC protocol, authentication, or profile permissions change or fail. |
| Terminal_TUI → Pi CLI | The integrated Chat GUI discovers models with `pi --list-models` and starts persistent per-project sessions through Pi's JSONL RPC mode, using the existing Pi provider authentication and tools. Read-only access limits tools; Ask approval uses a Terminal TUI bridge extension. | Pi CLI model listing, RPC event/command contract, provider authentication, or tool approval bridge changes or fail. |
| Terminal_TUI → Kiro CLI | The integrated Chat GUI discovers models with `kiro-cli chat --list-models --format json` and runs turns through `kiro-cli acp --agent-engine=v3 --auth-method=cli` (JSON-RPC over stdio), keeping auth in `kiro-cli`, resuming sessions via `kiro_session_id`, mapping access modes to `mode`/`autopilot`, and bridging `session/request_permission` inline (preferring `allow_once`). | Kiro CLI version, ACP v3 protocol/config options (`mode`, `autopilot`, `model`, `effortLevel`), `--list-models` JSON format, or CLI auth changes or fail. |
| Terminal_TUI → Ollama | The integrated Chat GUI calls the configured local Ollama HTTP API (`/api/tags` for installed model discovery, `/api/ps` for loaded models, and `/api/chat` for generation, streaming, tool calls, and model ejection with `keep_alive: 0`). For local hosts it can launch the Ollama app or `ollama serve`, and force-kill Ollama processes; remote hosts are status-only. The default host is `http://127.0.0.1:11434`; `OLLAMA_HOST` or the saved `ollama_url` can override it. Tool-capable models use shared Gemini_CLI tool definitions and Terminal TUI access-mode approvals. | Ollama host availability, API compatibility, installed model names, image support, or model tool-call support changes or fails. |
| ChatBOX → Terminal_TUI | ChatBOX reads Terminal_TUI's `tui_config.json` for workspaces and calls `/api/codex/limits` and `/api/codex/set-profile` for quota and active profile selection. | Workspace/project selection, Codex usage, or profile switching fails. |
| ChatBOX → Gemini_CLI | ChatBOX calls the same proxy for Gemini and `codex:*` chat generation, reads Gemini_CLI's model and usage data and skills, and imports `FUNCTIONS` / `execute_tool()`. | Chat generation/streaming, model listing, skills, or tool execution fails. |
| Gemini_CLI → Terminal_TUI | ChatBOX's Codex quota/profile flow reaches Terminal_TUI's APIs; Terminal_TUI also owns selected-profile terminal launch behavior. Gemini_CLI's Codex proxy execution is a separate launch path. | A shared Codex profile issue affects quota, profile selection, terminal commands, or proxy generations. |

## Fix workflow

1. Trace the failing call from the UI/consumer to the API, proxy, or imported implementation that owns it.
2. Inspect the linked project's caller and provider code. Change each repository that needs a change; avoid unrelated edits when the other side is unaffected.
3. Preserve request/response, model metadata, streaming, and tool contracts for all consumers.
4. Record resolved bugs in `md/PROBLEMS_AND_FIXES.md` and work in `md/RECENT.md` in each repository changed.

Related context: `md/AI_CONTEXT.md`, `C:\Users\nahid\delta\ms1\ChatBOX\md\PROJECT_INTEGRATIONS.md`, and `C:\Users\nahid\delta\ms1\Gemini_CLI\md\PROJECT_INTEGRATIONS.md`.
