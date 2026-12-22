# DeskDive Windows Setup, MCP & Rebuild Guide

Complete reference for reinstalling, configuring, fixing, and connecting DeskDive after a fresh Windows setup.

## Key Paths
- **Binary:** `C:\Users\nahid\AppData\Local\DeskDive\bin\deskdive.exe`
- **Config:** `C:\Users\nahid\.config\deskdive\deskdive.toml`
- **Credentials:** `C:\Users\nahid\.config\deskdive\env` (`GEMINI_API_KEY`)
- **Daemon log:** `C:\Users\nahid\.config\deskdive\run\daemon.log`
- **Codex MCP config:** `C:\Users\nahid\.codex\config.toml`
- **DeskDive version tested:** `0.4.1`

---

## 1. Fresh PC Install & User `PATH`

Install DeskDive:
```powershell
irm https://raw.githubusercontent.com/lymvista/DeskDive/main/scripts/install.ps1 | iex
```

Add the install directory to your persistent Windows User `PATH`:
```powershell
$dir = "$env:LOCALAPPDATA\DeskDive\bin"
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$parts = @()
if ($userPath) { $parts = $userPath -split ";" | Where-Object { $_ -ne "" } }
if ($parts -notcontains $dir) {
  [Environment]::SetEnvironmentVariable("Path", (($parts + $dir) -join ";"), "User")
  Write-Output "Added to User PATH: $dir"
}
```

Open a **new** terminal window, then verify:
```powershell
deskdive doctor
```

---

## 2. Store Credentials

Save `GEMINI_API_KEY` (never put secrets in `deskdive.toml`):
```powershell
# Preferred: stores in ~/.config/deskdive/env
$env:GEMINI_API_KEY | deskdive credential set GEMINI_API_KEY

# Verify key name is stored (values are never printed)
deskdive credential list --json
```

---

## 3. Configure `deskdive.toml` (Text-Only + Optional Voice)

Edit `C:\Users\nahid\.config\deskdive\deskdive.toml`:

```toml
version = 1

[providers]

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

[control]
execution_mode = "standard"
pacing = "standard"
```

### Why this config?
- **`speech = "disabled"` + `brain = "gemini_http"`** prevents `gemini-live` from claiming voice mode and blocking `--text-only` runs.
- **`model = "gemini-3.5-flash-lite"`** avoids the HTTP `404` on `gemini-2.5-flash` (deprecated for new users on the API key).
- **`[providers.gemini-live]`** is kept defined in case you want to switch back to voice later.

---

## 4. Connect MCP (Codex & Other Hosts)

### Standalone Codex CLI
```powershell
deskdive connect codex
```

This adds the following to `C:\Users\nahid\.codex\config.toml`:
```toml
[mcp_servers.deskdive]
command = 'C:\Users\nahid\AppData\Local\DeskDive\bin\deskdive.exe'
args = ["mcp"]
```

Other supported hosts:
```powershell
deskdive connect claude-code
deskdive connect opencode
deskdive connect cursor

# Remove registration
deskdive disconnect codex
```

### How to navigate with Codex vs. `deskdive run`
These are **two separate modes**:

| Mode | Which model thinks/navigates | How to use |
| --- | --- | --- |
| **`deskdive run` / `deskdive ui`** | `brain` from `deskdive.toml` (`gemini-3.5-flash-lite`) | `deskdive run --text-only --prompt "..."` |
| **Codex via MCP** | **Codex** (calls `desktop_observe` & `desktop_act` directly; does **not** use Gemini) | Open a new `codex` session (or pick `codex:*` in `Gemini_CLI`) and ask it to use DeskDive to observe/control the screen |

> DeskDive cannot call your ChatGPT/Codex CLI subscription directly as a `brain` inside `deskdive run` (that would require `OPENAI_API_KEY` + an `openai`/`openai-compat` provider in `deskdive.toml`).

### Inside `Gemini_CLI`
- **Codex models (`codex:*` via `/mm`):** wired in `gemini_cli.py`. Unless `--no-tools` is passed, it automatically attaches:
  - `gemini_cli_tools` (`codex_mcp_server.py`)
  - `deskdive` (`deskdive.exe mcp` — `desktop_observe`, `desktop_act`), toggleable via `/tool` → **OS & GUI Automation** → `deskdive`
- **Disabling DeskDive in `/tool`:** when `deskdive` is turned off (saved in `disabled_tools` in `model_prefs.json`) or `--no-tools` is passed, `gemini_cli.py` passes `-c mcp_servers.deskdive.enabled=false` to override any global `[mcp_servers.deskdive]` entry in `C:\Users\nahid\.codex\config.toml`. Run `/reset` (or `/codex reset`) after toggling so a fresh Codex thread picks up the change.
- **Prompt hint:** when enabled, Codex is instructed to call `deskdive` only when explicitly asked to inspect or control the PC screen/GUI (never for greetings or plain text questions).
- **Gemini models in `Gemini_CLI`:** not yet wired to DeskDive MCP (they currently use the built-in Python GUI/vision tools).

---

## 5. Common Issues & Fixes

### `Action blocked by session state (Terminated)`
- `deskdive session reset` can report success while leaving `state: "terminated"` and `active_route: null`.
- `deskdive daemon restart` does **not** exist in `0.4.1`.
- **Fix:**
  ```powershell
  deskdive session resume
  # or restart the daemon cleanly:
  deskdive daemon stop
  deskdive daemon start
  ```

### `Command cancelled` or `Control busy (owned by Voice)`
- Happens when both `speech` and `brain` are routed to `gemini-live` and you run `--text-only`, because the daemon enters `listening` mode on startup.
- **Fix:** Set `speech = "disabled"` and `brain = "gemini_http"` in `deskdive.toml`, then `deskdive daemon stop` and `deskdive daemon start`.

### `Command failed` with HTTP `404` on Gemini
- `gemini-2.5-flash` is deprecated for new users on the API key.
- **Fix:** Use `model = "gemini-3.5-flash-lite"` under `[providers.gemini_http]`.

### Session auto-pauses (`"state": "paused"`)
- Physical mouse/keyboard movement triggers DeskDive's takeover safety pause.
- **Fix:**
  ```powershell
  deskdive session resume
  ```

### Codex doesn't see DeskDive MCP tools
- Start a **new** Codex session after running `deskdive connect codex`.
- Verify `[mcp_servers.deskdive]` is present in `C:\Users\nahid\.codex\config.toml`.
- Verify `deskdive mcp --print-config` works and `deskdive` is on `PATH`.

---

## 6. Useful Commands

### Daily Use
```powershell
deskdive run --text-only --prompt "Describe the active window."
deskdive run --text-only --headless --prompt "Describe the active window."
deskdive ui
deskdive doctor
deskdive doctor --json
```

### Daemon & Session Management
```powershell
deskdive daemon start
deskdive daemon stop
deskdive daemon status --json
deskdive daemon logs --json

deskdive session status --json
deskdive session resume
deskdive session pause
deskdive session stop
deskdive session reset
```

### Providers, Config & Credentials
```powershell
deskdive config show --json
deskdive provider list --json
deskdive provider test gemini-live --json
deskdive credential list --json
```

### MCP, Recording & History
```powershell
deskdive mcp --print-config
deskdive mcp --headless
deskdive connect codex
deskdive disconnect codex
deskdive record --help
deskdive history --json
deskdive usage --json
```

---

## 7. Quick Rebuild Verification Checklist
1. `deskdive doctor` → all checks `[ok]`
2. `deskdive credential list --json` → contains `GEMINI_API_KEY`
3. `deskdive daemon start` → `deskdive session status --json` shows `state: "ready"` and `active_route: "gemini_http/gemini-3.5-flash-lite"`
4. `deskdive run --text-only --headless --prompt "Describe the active window in one short sentence."` → exits `0`
5. `deskdive connect codex` → `[mcp_servers.deskdive]` appears in `C:\Users\nahid\.codex\config.toml`
6. Open a new Codex session (or `Gemini_CLI` with a `codex:*` model) and confirm it can call `desktop_observe`
