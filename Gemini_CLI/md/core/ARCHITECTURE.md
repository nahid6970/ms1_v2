# Architecture (Current)

The canonical standalone architecture and subsystem/file lookup is in [AI_CONTEXT.md](AI_CONTEXT.md). This document explains the main runtime boundaries in a little more depth. It reflects the inspected code as of 2027-01-01.

## Runtime layers

```text
CLI args / interactive REPL
          │
          ├── GeminiClient ── urllib ── Gemini API
          ├── CodexExecClient ── codex exec ── Codex CLI
          ├── GeminiLiveClient ── HTTP/NDJSON ── Terminal_TUI/gemini_live_bridge.mjs (127.0.0.1:18766)
          └── run_turn tool loop ── FUNCTIONS ── execute_tool
                                      ├── files, patches, shell
                                      ├── browser / desktop / OCR
                                      ├── memory / search
                                      └── screen paint process

--proxy ── ThreadingHTTPServer ── GeminiProxyHandler
                                  ├── GeminiFailoverRouter ── saved accounts ── Gemini API
                                  └── codex:* ── Codex CLI

Codex CLI ── per-call stdio MCP configuration ── codex_mcp_server.py
                                                 └── gemini_cli.FUNCTIONS / execute_tool
```

## State ownership

| State | Owner and purpose | Persistence boundary |
|---|---|---|
| `model_prefs.json` | Main UI/model/tool settings, hidden models, usage counts, failover settings | Local root file, Git-ignored |
| `api_accounts.lock` | Encrypted Gemini and optional Tavily account data | Local root file; sensitive, not ignored by `.gitignore` currently, so handle carefully and never stage credentials |
| `working_models.json` | Last tested model catalog | Local root file, Git-ignored |
| `account_usage.json` | Per-account and per-model today/overall proxy/direct usage | Local root file, Git-ignored |
| `prompt_history.txt` | Interactive prompt history | Local root file, Git-ignored |
| `transcripts/*.json` | Saved conversation and client continuity state | Runtime directory ignored by Git |
| `memory/` | User-managed long-term assistant memory | Runtime data; avoid putting secrets here |
| `screenshots/` | Captures, paint output, cached UI element map and paint IPC | Runtime artifacts; most generated files ignored |

Account encryption uses optional `pycryptodomex`. Preferences and usage updates are JSON-based, with locks around shared updates in relevant concurrent paths. Proxy requests are handled by `ThreadingHTTPServer`.

## Integration boundaries

- **Gemini API:** standard-library HTTP calls in `GeminiClient` and `GeminiFailoverRouter`.
- **Codex CLI:** subprocess execution in `CodexExecClient`; the proxy also dispatches `codex:*` requests.
- **Gemini Live bridge:** `GeminiLiveClient` calls Terminal TUI's local Node service (`http://127.0.0.1:18766`, overridable via `GEMINI_LIVE_BRIDGE_URL`, `GEMINI_LIVE_BRIDGE_SCRIPT`, `GEMINI_LIVE_CONFIG_PATH`), auto-starting it when needed. Tool results and optional screenshot/image frames (`images: [{ data, mimeType }]`) are posted back to `/live-tool-result`.
- **Codex profile selection:** On every `CodexExecClient` turn, the subprocess environment is prepared by rereading `%USERPROFILE%\\.terminal_tui\\codex_profile.ps1`. A quoted `$env:CODEX_HOME` assignment is applied only when its target directory exists, so account/profile switches made in Terminal TUI take effect without restarting the Gemini CLI proxy. Missing or unreadable profile files leave the inherited environment in place.
- **MCP:** `codex_mcp_server.py` implements JSON-RPC stdio methods and reuses the Gemini CLI tool schema and dispatcher. Keep stdout protocol-clean.
- **Proxy clients:** GET models and POST generation endpoints are Gemini-compatible. Consult `md/INTEGRATIONS.md` before changing details because other repositories consume this server.
- **Agent browser:** wrapper tools call the external `agent-browser` executable. Selector/`@ref` automation is independent of screenshot-based desktop automation.
- **Paint:** CLI launches an independent PyQt6 overlay. A JSONL queue under `screenshots/` carries live drawing/control commands.

## Source navigation

The main module groups related helpers by function, not by separate packages: preferences/account crypto, terminal interaction, local tools, clients, proxy, model pickers, transcript/skill handling, and `main()`. Use the symbol-to-file table and read-only diagnostic commands in [AI_CONTEXT.md](AI_CONTEXT.md). Do not infer route behavior from docs alone; `GeminiProxyHandler.do_GET()` and `do_POST()` are the implementation.
