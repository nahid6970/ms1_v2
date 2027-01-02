# Quick Start: Codex Profile Management

## First-Time Setup (One Command!)

Run this in PowerShell:

```powershell
Add-Content $PROFILE "if (Test-Path `"`$env:USERPROFILE\.terminal_tui\codex_profile.ps1`") { . `"`$env:USERPROFILE\.terminal_tui\codex_profile.ps1`" }"
```

Then reload your profile:

```powershell
. $PROFILE
```

## Daily Usage

1. **Open Terminal TUI**
2. **Switch Codex account** (Settings → AI Usage, or click Codex badge)
3. **Done!** New terminals automatically use the selected account

For a selected profile, the generated PowerShell script also wraps `codex` with the supported `--no-daemon` option. Arguments such as `resume` and `fork` are forwarded, so shared profile folders can be used from regular Windows Terminal sessions without Codex's daemon privacy error.

## How It Works

```
Terminal TUI
    ↓ Updates
~/.terminal_tui/codex_profile.ps1
    ↓ Imported by
Your $PROFILE
    ↓ Sets
$env:CODEX_HOME
```

## Verify It's Working

```powershell
# Check current account
$env:CODEX_HOME

# View the auto-managed file
cat ~/.terminal_tui/codex_profile.ps1
```

## If Something Goes Wrong

### File deleted by mistake?
No problem! Switch accounts in Terminal TUI → file is recreated automatically.

### Profile not loading?
1. Check the import line is in your profile: `cat $PROFILE | Select-String "terminal_tui"`
2. Reload profile: `. $PROFILE`
3. Open a new PowerShell window

### Want to disable?
Comment out the import line in your profile:
```powershell
# if (Test-Path "$env:USERPROFILE\.terminal_tui\codex_profile.ps1") { ... }
```

## Full Documentation

See `CODEX_PROFILE_SETUP.md` for detailed information.
