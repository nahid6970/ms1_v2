# Usage Tracking in Gemini CLI - Complete Guide

## Overview
Gemini CLI tracks model usage counts in `model_prefs.json`. This guide explains how tracking works across different tools and how to keep data synced when using multiple interfaces.

## Where Usage is Tracked

### ✅ Tracked Automatically
1. **Gemini CLI Interactive Mode** - Every successful query increments the count
2. **Gemini CLI with `-p` flag** - Single-shot prompts track usage
3. **Gemini Live App (CLI Mode)** - Spawns Python subprocess, tracks via `-p` flag
4. **Proxy Mode** - Pi AI agent requests through `gemini_cli.py --proxy`

### ❌ NOT Tracked
1. **Gemini Live App (Voice Mode)** - Uses Google SDK directly, bypasses CLI
2. **Gemini Live App (Text Mode)** - Uses Google SDK directly, bypasses CLI
3. **System Status shortcuts** - JavaScript shortcuts in Gemini Live (time, pc info)

## Storage Location
```
C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json
```

**Structure**:
```json
{
  "model_usage_counts": {
    "gemini-3.5-flash-lite": 920,
    "gemini-3.8-flash": 15,
    ...
  }
}
```

## How to View Usage Counts

### Method 1: In `/usage` Interactive Viewer (Per-Account Today & Overall)
```bash
$ python gemini_cli.py --password 182358
> /usage
# Opens an interactive table matching /mm and /tool:
# - ALL ACCOUNTS summary row + per-account Today, Overall, Top Model, Bar, and active (*) marker
# - Live bottom preview pane showing the selected account's top models
# - Enter: drill down into full per-model share (%) and bar breakdown (or run /usage <account>)
# - S: cycle sort (Today -> Overall -> Name)
# - R: refresh live from account_usage.json
# - Esc/Q: back/close (falls back to plain text when non-TTY)
```

Per-account daily & overall counts are stored separately in:
```
C:\Users\nahid\delta\ms1\Gemini_CLI\account_usage.json
```
(auto-resets each account's `today` bucket at **midnight Pacific Time** — **1:00 PM BDT** during US DST/PDT and **2:00 PM BDT** during US Standard Time/PST, matching Google AI Studio's free API quota reset; gitignored).

### Method 2: In `/mm` Model Picker
```bash
$ python gemini_cli.py --password 182358
> /mm
# Each model shows usage: [📊 920] [⚡ fast]
```

### Method 3: Check File Directly
```powershell
# Windows PowerShell
(Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts

# Linux/Mac
cat C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | jq .model_usage_counts
```

### Method 4: Check Specific Model
```powershell
$prefs = Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json
$prefs.model_usage_counts.'gemini-3.5-flash-lite'
```

## Keeping Data Synced

### Problem: Stale Data in Interactive Sessions
When running Gemini CLI interactively, usage counts are loaded into memory at startup. If another process (like Gemini Live app) updates the file, your interactive session won't see the changes until you reload.

### Solution 1: Auto-Reload (Automatic)
Every time you run `/mm` or `/test`, counts are automatically reloaded from the file.

**How it works**:
```python
# Happens automatically when you run /mm or /test
if command in {"/mm", "/test"}:
    fresh_prefs = load_model_prefs()
    model_usage_counts.clear()
    model_usage_counts.update(fresh_prefs.get("model_usage_counts", {}))
```

**Usage**:
```bash
# 1. Use Gemini Live CLI mode (updates file)
# 2. In interactive CLI: /mm
# → Automatically shows fresh counts ✅
```

### Solution 2: Press 'R' to Refresh (Manual)
While in the `/mm` model picker, press `R` to reload usage counts in real-time.

**Usage**:
```bash
# 1. In CLI: /mm (keep picker open)
# 2. Use Gemini Live CLI mode in another window
# 3. In CLI picker: Press 'R'
# → Display updates immediately! ✅
```

**What happens when you press 'R'**:
1. Reloads `model_prefs.json` from disk
2. Updates `model_usage_counts` in memory
3. Re-applies display tags (like `[📊 921]`)
4. Redraws screen with fresh data

## Usage Tracking Flow

### Interactive CLI
```
User input → run_turn() → client.generate() → record_model_usage() → persist_selection() → model_prefs.json
```

### Gemini Live CLI Mode
```
User input (in app) → server.js spawns → python gemini_cli.py -p "..." → run_turn() → record_model_usage() → model_prefs.json
```

### Proxy Mode (Pi AI)
```
Pi request → proxy endpoint → GeminiFailoverRouter.generate() → record_proxy_model_usage() → model_prefs.json
```

## Common Workflows

### Workflow 1: Mixed Usage (CLI + Gemini Live)
```bash
# Morning: Interactive CLI session
$ python gemini_cli.py --password 182358
> ask some questions...  # Counts increment

# Afternoon: Gemini Live app (CLI mode)
# Use app...  # Counts increment in file

# Back to CLI session:
> /mm  # Auto-reloads, shows updated counts ✅
```

### Workflow 2: Real-Time Monitoring
```bash
# Terminal 1: Keep /mm open
$ python gemini_cli.py --password 182358
> /mm
# Browse models...

# Terminal 2: Use Gemini Live or run queries
# (Updates happening in background)

# Terminal 1: Press 'R' anytime
# → See live updates! ✅
```

### Workflow 3: Multiple CLI Sessions
```bash
# Session 1:
$ python gemini_cli.py --password 182358
> ask questions...

# Session 2:
$ python gemini_cli.py --password 182358
> /mm  # Auto-loads latest from session 1 ✅
```

## Debugging Usage Tracking

### Check if CLI Mode is Being Used
```bash
# Look for recent entries in debug log
Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\usage_debug.log -Tail 10

# Example output:
# 2026-12-19 22:08:35 | Model: gemini-3.5-flash-lite | Count: 921 | From: CLI
```

### Verify File Updates
```powershell
# Check last modified time
(Get-Item C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json).LastWriteTime

# Watch for changes (Windows)
Get-ChildItem C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | Select-Object Name, LastWriteTime
```

### Manual Test
```powershell
# 1. Check current count
$before = (Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts.'gemini-3.5-flash-lite'
Write-Output "Before: $before"

# 2. Run a query
python C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py -p "test" --password 182358 --model gemini-3.5-flash-lite --no-notify --no-memory --raw-output

# 3. Check after
$after = (Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts.'gemini-3.5-flash-lite'
Write-Output "After: $after"
Write-Output "Increased by: $($after - $before)"
```

## Best Practices

1. **Use Auto-Reload**: Just run `/mm` again to see fresh counts (easiest)
2. **Use 'R' for Monitoring**: Press 'R' when actively monitoring usage while using other tools
3. **Check Debug Log**: If tracking seems wrong, check `usage_debug.log` for verification
4. **Clear Cache**: If errors occur, clear Python cache: `rm -rf __pycache__`
5. **Single Source of Truth**: All processes share `model_prefs.json` - never edit manually

## Troubleshooting

### "Counts aren't updating"
1. Check if you're using CLI mode in Gemini Live (not Voice/Text)
2. Run `/mm` to trigger auto-reload
3. Check `usage_debug.log` to see if tracking is happening

### "Press 'R' doesn't work"
1. Clear Python cache: `rm -rf C:\Users\nahid\delta\ms1\Gemini_CLI\__pycache__`
2. Restart CLI session
3. Verify picker shows "Press R to refresh usage" in footer

### "Different counts in different sessions"
1. Each session loads counts at startup
2. Run `/mm` in older session to reload
3. Or press 'R' while in picker

## Related Documentation
- `USAGE_RELOAD_FIX.md` - Details on auto-reload implementation
- `REFRESH_KEY_FEATURE.md` - Details on 'R' key refresh feature
- `REFRESH_FIX_FINAL.md` - Technical details on tag reapplication
- `INTEGRATIONS.md` - How Gemini Live and Pi integrate with usage tracking
