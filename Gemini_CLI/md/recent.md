# Recent Development Log

Session history is maintained without archiving. Existing entries were retained in their original files during this documentation reorganization:

- [recent.md](recent.md)
- [Recentfixes.md](Recentfixes.md)

## [2026-12-20] - Codex CLI integration, MCP bridge, and `/effort` picker
**What We Accomplished:**
- Added `CodexExecClient` and `codex:*` model discovery in `gemini_cli.py` using `codex exec --json --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check`.
- Added `codex_mcp_server.py` (pure-stdlib stdio MCP server `gemini_cli_tools`) exposing 27 non-overlapping CLI tools with MCP `image` content blocks for `take_screenshot` and `inspect_image`.
- Cached screenshot UI elements in `screenshots/.last_elements.json` so `mouse_click_element(element_id=N)` matches the last annotated screenshot deterministically, and updated screenshot path parsing to handle spaces.
- Added `--reasoning-effort`, `/codex` (`status`, `effort`, `reset`), `/effort [level]` (with `/` autocomplete and interactive arrow-key picker), and `codex_reasoning_effort` persistence in `model_prefs.json`.
- Persisted `codex_thread_id` in transcript JSON, kept `/test` and `sync_pi_failover_models()` Gemini-only, and fixed `is_codex_model()` / `strip_codex_model_prefix()` to handle `models/codex:` prefixes.
- Verified with `py_compile`, live MCP `tools/list` + `tools/call`, live `CodexExecClient` MCP call, end-to-end `-p --model codex:gpt-6-luna --raw-output`, completer checks, and element-cache/image/regex unit checks.
**Files Modified:** `gemini_cli.py`, `codex_mcp_server.py`, `README.md`, `md/AI_CONTEXT.md`, `md/FEATURES.md`, `md/INTEGRATIONS.md`, `md/recent.md`.

## [2026-12-19] - Documentation organization
**What We Accomplished:**
- Moved root-level topic documentation into `md/`.
- Added project context, feature and problem indexes, and a developer guide.
**Files Modified:** Markdown files and documentation navigation.
**Known Issues:** The existing historical notes have not been reconciled or independently verified against current code.
*Next session: Review historical notes and update any implementation details that have changed.*
