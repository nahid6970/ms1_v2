# Problems and Fixes (Historical Incidents)

Historical problem reports and fixes retained from `md/PROBLEMS_AND_FIXES.md`. These entries document what was reported and changed at the time; they do not establish that the same defect exists in current code. Current behavior is in `../core/`. Other detailed incident notes remain in their original `md/*.md` files and are indexed below.

---
# Problems & Fixes Log

## [2027-01-01] - Improve OCR form-label matching and screen coordinate alignment
**Problem:** `click_input_field()` matched labels word by word, which made multi-word labels unreliable, and its screenshot-relative coordinates could diverge from physical mouse coordinates on DPI-scaled or multi-monitor desktops.
**Solution:** Normalize and validate the label query, match multi-word phrases across contiguous OCR words on the same line (with a line-level fallback), and convert image-space results to physical virtual-screen coordinates using the virtual-screen origin. Debug overlays remain in screenshot coordinates and show the actual physical click target.
**Files Modified:** `gemini_cli.py`, `md/WEB_FORM_SOLUTION.md`, `md/DEBUG_INSTRUCTIONS.md`, `md/PROBLEMS_AND_FIXES.md`, `md/recent.md`

## [2026-12-25] - Codex Proxy Requests Failed for Shared Profile Folders
**Problem:** Codex requests routed through the Gemini_CLI proxy could fail when Codex tried to create its daemon state directory under a profile shared with other Windows users.
**Root Cause:** `CodexExecClient` launched `codex exec` with the selected `CODEX_HOME`, whose inherited ACLs were not private to the current user.
**Solution:** Keep the shared profile ACLs and launch `codex --no-daemon exec`, so proxy Codex requests use foreground mode. Terminal TUI's selected-profile shell wrapper and app-server fallback handle their separate Codex launch paths.
**Files Modified:** `gemini_cli.py`, `md/AI_CONTEXT.md`, `md/INTEGRATIONS.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

This index points to existing fix reports. Their original detail is preserved in the linked documents; entries have not been rewritten as verified current behavior.

## Browser automation and form interaction
- [Browser automation fix summary](BROWSER_AUTOMATION_FIX.md)
- [Accessibility reference solution](ACCESSIBILITY_REF_SOLUTION.md)
- [Web form solution](WEB_FORM_SOLUTION.md)
- [Clicking issue summary](CLICKING_ISSUE_SUMMARY.md)
- [Keyboard typing fix](KEYBOARD_TYPING_FIX.md)
- [No Playwright fix](NO_PLAYWRIGHT_FIX.md)

## Usage refresh
- [Usage reload fix](USAGE_RELOAD_FIX.md)
- [Refresh key feature](REFRESH_KEY_FEATURE.md)
- [Final refresh fix notes](REFRESH_FIX_FINAL.md)

## Other fixes and implementation notes
- [Final command interception fix](FINAL_FIX_COMMAND_INTERCEPTION.md)
- [Screenshot improvements](SCREENSHOT_IMPROVEMENTS.md)
- [DeskDive setup & `/tool` toggle](../deskdive-setup-fix.md)
- [Recent fixes history](Recentfixes.md)

### 2026-12-24: `--proxy` `ConnectionAbortedError` traceback when sending error JSON to closed client
- **Root cause:** After a 120s upstream timeout (`GeminiUpstreamError(502)`), if the local client had already closed its socket (`[WinError 10053]`), `do_POST()`'s `except GeminiUpstreamError:` / `ValueError:` / `Exception:` blocks called `_send_json()` outside the `ConnectionAbortedError` handler, producing an uncaught traceback.
- **Fix:** Caught `(BrokenPipeError, ConnectionResetError, ConnectionAbortedError)` inside `GeminiProxyHandler._send_json()` to set `self.close_connection = True` and log a clean `DROP` line, and passed `model=model_name` from `do_POST()`'s error handlers.

### 2026-12-23: `--proxy` `ConnectionAbortedError` traceback on mid-stream client disconnect
- **Root cause:** When a client closed an SSE stream early (`[WinError 10053]`), `do_POST()` caught it in `except Exception` and tried to call `_send_json(500, ...)` even though `200` headers were already sent, printing a noisy double traceback and misleading `HTTP 500`.
- **Fix:** Tracked `headers_sent` in `GeminiProxyHandler.do_POST()`, caught `(BrokenPipeError, ConnectionResetError, ConnectionAbortedError)` to close the connection cleanly with a compact `DROP` log line, and skipped `_send_json()` whenever headers have already been sent.

### 2026-12-23: Removed DeskDive integration & Codex MCP entry
- **Root cause:** DeskDive caused repeated issues across runs and multi-profile Codex configs.
- **Fix:** Removed DeskDive wiring from `gemini_cli.py`, removed the `deskdive` entry from `tools.json`, removed `deskdive` from `model_prefs.json` `disabled_tools`, and deleted `[mcp_servers.deskdive]` from `C:\Users\nahid\.codex\config.toml`.

### 2026-12-22: DeskDive triggering on greetings & hidden desktop icons highlighted
- **DeskDive MCP toggle:** Added `deskdive` to `tools.json` (**OS & GUI Automation**) and updated `gemini_cli.py` to pass `-c mcp_servers.deskdive.enabled=false` when disabled in `/tool` or with `--no-tools` (overrides global `~/.codex/config.toml`), plus tightened the MCP hint to avoid calling DeskDive for greetings/plain text. Run `/reset` after toggling to apply to a Codex thread.
- **Occluded desktop icons:** Updated `detect_ui_elements()` in `gemini_cli.py` to skip desktop icons when the foreground window is maximized (`IsZoomed`) and otherwise verify each icon's center hits the desktop (`WindowFromPoint` in `Progman`/`WorkerW`/`SHELLDLL_DefView`).

