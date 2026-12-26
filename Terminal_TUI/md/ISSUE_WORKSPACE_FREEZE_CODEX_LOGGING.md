# Workspace Freeze and Codex Incident Notes

**Recorded:** 2026-12-26 12:40–12:43 (Asia/Dhaka)

## Reported behavior

The user reported that workspace switching and opening Git or Chat stopped responding after the app had been open or idle. During the 2026-12-26 incident, they said the freeze occurred while sending a prompt to Codex. The supplied screenshots show a Codex request with a `Starting…` status and, later, the Terminal TUI restart overlay at 8% with the status “Stopping workspace sessions.”

## Evidence and limits

The restart overlay remains at 8% while `POST /api/sessions/reset` is pending. Before the change documented below, that request synchronously killed all active terminal sessions. On Windows each `taskkill` call has a five-second timeout, so several slow-to-stop panes could hold the request open. This is a code-supported explanation for the restart progress stall.

The app process was observed running again at 12:42:09, after the screenshots. No fresh `app.log` was present in the project folder, so there is no server trace for this incident. The evidence does not establish that Codex caused the original browser freeze. The restart overlay can block app controls while it is visible, but does not explain why a browser refresh itself would fail.

## Changes made

- `/api/sessions/reset` now returns before stopping terminal sessions. A background worker stops the sessions and then schedules the server restart. The UI can advance beyond its initial 8% state while shutdown continues.
- `app.py` configures `incident.log` in the project folder with timestamps and uncaught background-thread exceptions, including stack traces.
- Workspace terminal startup, Codex command starts, and terminal reader-loop exceptions are logged with workspace/pane identifiers and shell PID. Prompt contents are not logged.

## How to capture the next incident

After the next app restart, `incident.log` should be active. If the issue recurs, note the time, whether `Starting…` appeared first, and whether the restart overlay remains at 8%. Copy `incident.log` before restarting. A browser-only renderer freeze may not create a server log entry; browser console/performance evidence is still needed to confirm that case.

## Related code

- `app.py`: `TerminalSession`, `api_sessions_reset`, and incident logger setup.
- `templates/index.html`: restart progress UI and `/api/sessions/reset` request.
