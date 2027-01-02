# Terminal TUI - Codex Profile Setup

## Overview

Terminal TUI now creates a separate PowerShell script (`~/.terminal_tui/codex_profile.ps1`) that sets your active Codex account. This keeps your main PowerShell profile clean.

## One-Time Setup

Add this line to your PowerShell profile to enable automatic Codex profile switching:

```powershell
# Add Terminal TUI Codex profile
. "$env:USERPROFILE\.terminal_tui\codex_profile.ps1"
```

### Quick Setup Command

Run this in PowerShell:

```powershell
Add-Content $PROFILE ". `"$env:USERPROFILE\.terminal_tui\codex_profile.ps1`""
```

Then reload your profile:

```powershell
. $PROFILE
```

## How It Works

```
Terminal TUI
    ↓ Updates
~/.terminal_tui/codex_profile.ps1
    ↓ Imported by
Your PowerShell Profile ($PROFILE)
    ↓ Sets
$env:CODEX_HOME
```

The managed script also defines a `codex` function for selected profiles. It resolves the installed `codex` application (rather than calling itself) and forwards all arguments with `--no-daemon`. This lets profiles whose directories are shared with other Windows users run Codex without the daemon's private-directory check rejecting `app-server-daemon`. If Codex is not on `PATH`, the function reports that directly.

## Usage

1. **Switch Codex account in Terminal TUI** (via Settings → AI Usage or Codex badge menu)
2. Terminal TUI updates `~/.terminal_tui/codex_profile.ps1`
3. Any new PowerShell window/terminal automatically uses that account

## Benefits

✅ **Clean separation** - Your main profile stays untouched  
✅ **Easy to disable** - Just comment out the import line  
✅ **Version control friendly** - Can .gitignore `.terminal_tui/`  
✅ **Shared across tools** - Any tool that reads `$env:CODEX_HOME` works  

## File Locations

- **Profile script**: `~/.terminal_tui/codex_profile.ps1` (auto-created)
- **Your PowerShell profile**: `~/Documents/PowerShell/Microsoft.PowerShell_profile.ps1`

## Verification

Check if it's working:

```powershell
# 1. Check the script exists
cat ~/.terminal_tui/codex_profile.ps1

# 2. Check CODEX_HOME is set
$env:CODEX_HOME

# 3. Test with Codex CLI (runs in foreground for the selected profile)
codex --version
```

## Troubleshooting

### "Script not found"
Run the setup command above, or switch a Codex account in Terminal TUI once to create it.

### "CODEX_HOME not set"
Make sure you've reloaded your profile: `. $PROFILE`

### "Still using wrong account"
Open a new PowerShell window (not a tab in an existing window).

## Removal

To stop using this feature:

```powershell
# Remove the import line from your profile
# Or comment it out:
# . "$env:USERPROFILE\.terminal_tui\codex_profile.ps1"
```
