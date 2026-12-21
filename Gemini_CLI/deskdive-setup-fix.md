# DeskDive Windows Setup & Troubleshooting Notes

## Environment
- **DeskDive version:** `0.4.1`
- **Binary:** `C:\Users\nahid\AppData\Local\DeskDive\bin\deskdive.exe`
- **Config:** `C:\Users\nahid\.config\deskdive\deskdive.toml`
- **Credentials:** `C:\Users\nahid\.config\deskdive\env` (`GEMINI_API_KEY`)
- **Daemon log:** `C:\Users\nahid\.config\deskdive\run\daemon.log`

---

## Issues Found

### 1. Stale daemon stuck in `terminated`
- `deskdive run --text-only --prompt "Describe the active window."` failed with:
  ```
  Stopped
  DeskDive: Action blocked by session state (Terminated)
  ```
- `deskdive session reset` reported success, but left the daemon in `state: "terminated"` with `active_route: null`.
- `deskdive daemon restart` does not exist in `deskdive 0.4.1`.
- **Fix:** Use `deskdive session resume` to leave `terminated`/`paused`, or restart cleanly with `deskdive daemon stop` followed by `deskdive daemon start`.

### 2. `gemini-live` routing conflicted with `--text-only`
- The original config routed both `speech` and `brain` to `gemini-live`.
- On a fresh start, the daemon immediately entered `listening` (voice mode) and held the control lock.
- Running `deskdive run --text-only --prompt "..."` then failed with `Command cancelled` or `Control busy (owned by Voice)`.
- **Fix:** Set `speech = "disabled"` and route `brain` to an HTTP provider for text-only use (keeping `[providers.gemini-live]` defined for optional voice use later).

### 3. `gemini-2.5-flash` deprecated on the API key
- Calling `generateContent` with `gemini-2.5-flash` returned HTTP `404`:
  > `This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite...`
- Checking the available models endpoint confirmed `gemini-4-live` and `gemini-3.5-flash-lite` are available on the key.
- **Fix:** Configured `[providers.gemini_http]` with `model = "gemini-3.5-flash-lite"`.

---

## Final Configuration (`C:\Users\nahid\.config\deskdive\deskdive.toml`)

```toml
[providers.gemini-live]
kind = "gemini-live"

[providers.gemini_http]
kind = "gemini-http"
model = "gemini-3.5-flash-lite"
api_key_env = "GEMINI_API_KEY"

[routing]
speech = "disabled"
brain = "gemini_http"
decide = "local"
motor = "direct"
verify = "os"
```

---

## Added DeskDive to User `PATH`

Persisted `C:\Users\nahid\AppData\Local\DeskDive\bin` in the Windows User `Path` environment variable:

```powershell
$dir = "C:\Users\nahid\AppData\Local\DeskDive\bin"
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$parts = @()
if ($userPath) { $parts = $userPath -split ";" | Where-Object { $_ -ne "" } }
if ($parts -notcontains $dir) {
  [Environment]::SetEnvironmentVariable("Path", (($parts + $dir) -join ";"), "User")
}
```

Open a new terminal window for `deskdive` to be available automatically.

---

## Verification

- Verified `gemini-http` + `gemini-3.5-flash-lite` + `speech = "disabled"` with:
  ```powershell
  deskdive run --text-only --headless --prompt "Describe the active window in one short sentence."
  ```
  Result: `Ready`, exit code `0`, HTTP round-trip logged in `daemon.log` (`request_ms=2356`).
- Verified `C:\Users\nahid\AppData\Local\DeskDive\bin` is persisted in User `Path`.
- Started the daemon against the updated config (`active_route: "gemini_http/gemini-3.5-flash-lite"`, `state: "ready"`).

---

## Quick Usage

```powershell
# Run a text-only prompt (open a new terminal after the PATH change)
deskdive run --text-only --prompt "Describe the active window."

# If physical mouse/keyboard input auto-pauses the session
deskdive session resume

# Check daemon and session state
deskdive session status --json

# Restart the daemon cleanly (there is no `daemon restart`)
deskdive daemon stop
deskdive daemon start
```
