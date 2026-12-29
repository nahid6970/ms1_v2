# Workspace Freeze and Codex Incident Notes

**Recorded:** 2026-12-26 12:40–12:43 (Asia/Dhaka)
**Updated:** 2026-12-26 (after mitigation)

## Reported behavior

The user reported that workspace switching and opening Git or Chat stopped responding after the app had been open or idle. During the 2026-12-26 incident, they said the freeze occurred while sending a prompt to Codex. The supplied screenshots show a Codex request with a `Starting…` status and, later, the Terminal TUI restart overlay at 8% with the status "Stopping workspace sessions."

## Evidence and limits

The restart overlay remains at 8% while `POST /api/sessions/reset` is pending. Before the change documented below, that request synchronously killed all active terminal sessions. On Windows each `taskkill` call has a five-second timeout, so several slow-to-stop panes could hold the request open. This is a code-supported explanation for the restart progress stall.

The app process was observed running again at 12:42:09, after the screenshots. No fresh `app.log` was present in the project folder, so there is no server trace for this incident. The evidence does not establish that Codex caused the original browser freeze. The restart overlay can block app controls while it is visible, but does not explain why a browser refresh itself would fail.

## Root Causes Identified

1. **Terminal session creation held the global sessions_lock** - `api_session` created new `TerminalSession` objects while holding the lock, blocking workspace switches and other terminal operations during slow PTY initialization (especially on Windows with WinPTY).

2. **No incident logging during agent startup** - When Codex, Pi, or Kiro processes failed to spawn or their stdout readers encountered exceptions, there was no trace in `incident.log` to diagnose the failure.

3. **Reset endpoint held lock during cleanup** - Already fixed in an earlier iteration, but the restart could still appear stuck at 8% while sessions terminated in the background.

## Changes Made (2026-12-26)

### Terminal Session Creation (`app.py`)
- Moved `TerminalSession` creation **outside** `sessions_lock` to prevent blocking other operations.
- Added quick check for existing live session before attempting creation.
- Only hold lock briefly to register the new session in `active_sessions`.
- Added race-condition guard: if another request created the session while we were blocked, close the duplicate.
- Added detailed incident logging: startup attempt, success with PID, and failure with full traceback.

### Agent Process Logging (`chat_backend.py`)
- **Codex:** Log startup attempt with model/cwd/account, process spawn with PID/run_id, spawn failures, stdout reader start/finish, and reader exceptions.
- **Pi:** Log startup attempt with model/provider/session, process spawn with PID, and spawn failures.
- **Kiro:** Log startup attempt with model/cwd, process spawn with PID/run_id, and spawn failures.

### Reset Endpoint (Earlier Fix)
- `/api/sessions/reset` returns immediately and runs session cleanup plus server restart in a background thread.
- The UI can progress beyond 8% while shutdown continues.

## How to Capture the Next Incident

After the next app restart, `incident.log` should be active. If the issue recurs, note the time, whether `Starting…` appeared first, and whether the restart overlay remains at 8%. Copy `incident.log` before restarting. A browser-only renderer freeze may not create a server log entry; browser console/performance evidence is still needed to confirm that case.

**Key log indicators to look for:**
- `Starting terminal session:` followed by no `Terminal session started successfully:` = PTY creation hung or failed
- `Starting Codex/Pi/Kiro` followed by no `process spawned:` = subprocess spawn failed
- `stdout reader started` followed by no `stdout reader finished` = reader loop is stuck
- Exceptions in stdout/stderr readers = agent process output is malformed or unexpected

## Related code

- `app.py`: `TerminalSession`, `api_session`, `api_sessions_reset`, and incident logger setup.
- `chat_backend.py`: `_run_codex_app_server_turn`, `_run_pi_rpc_turn`, `_run_kiro_acp_turn`, and agent process startup/logging.
- `templates/index.html`: restart progress UI and `/api/sessions/reset` request.
