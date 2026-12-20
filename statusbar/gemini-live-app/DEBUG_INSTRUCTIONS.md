# Gemini Live App - CLI Usage Tracking Debug

## Changes Made

### 1. Added Debug Logging to server.js
The `server.js` now logs:
- Full command being executed
- Model and conversation text
- Exit code
- STDOUT and STDERR output

### 2. Added Usage Recording Log to gemini_cli.py
Every time `record_model_usage()` is called, it writes to:
`C:\Users\nahid\delta\ms1\Gemini_CLI\usage_debug.log`

Format: `<timestamp> | Model: <model> | Count: <count> | From: CLI`

## How to Debug

### Step 1: Run the Rebuilt App
```powershell
cd C:\Users\nahid\delta\ms1\statusbar\gemini-live-app\release\win-unpacked
.\Gemini` Live.exe
```

### Step 2: Use CLI Mode
1. Switch to **CLI** mode (not Voice or Text)
2. Ask a question that is **NOT**:
   - "what time is it"
   - "system status"
   - "pc info"
   - "computer specs"
   
   These shortcuts bypass the Python CLI!

3. Try something like:
   - "explain Python in 10 words"
   - "what is 2+2"
   - "tell me a joke"

### Step 3: Check the Logs

#### Console Output (if running from terminal):
Look for lines like:
```
[CLI DEBUG] Spawning: python C:/Users/nahid/delta/ms1/Gemini_CLI/gemini_cli.py ...
[CLI DEBUG] Model: gemini-3.5-flash-lite, Conversation: explain Python...
[CLI DEBUG] Exit code: 0
[CLI DEBUG] STDOUT (XXX chars): ...
```

#### Usage Debug Log:
```powershell
Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\usage_debug.log -Tail 5
```

Should show new entries with timestamps matching your queries.

#### Model Prefs (Usage Counts):
```powershell
(Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts.'gemini-3.5-flash-lite'
```

Should increment after each CLI query.

## Common Issues

### Issue: No entry in usage_debug.log
**Cause**: The Python CLI never ran or crashed before reaching `record_model_usage()`

**Check**:
1. Exit code should be 0
2. STDOUT should contain `__APP_RESPONSE_BEGIN__` and `__APP_RESPONSE_END__`
3. Check STDERR for errors

### Issue: Entry in log but count didn't increase
**Cause**: Race condition or file write issue

**Check**:
1. File permissions on `model_prefs.json`
2. Multiple instances running?
3. Check the actual count value in the log entry

### Issue: "system status" or "time" queries work but don't track
**Expected**: These are JavaScript shortcuts that bypass the CLI intentionally for speed

**Solution**: Use these shortcuts only for quick info, use regular queries for tracked usage

## Verification Test
Run this manually to verify tracking works:

```powershell
# Check current count
$before = (Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts.'gemini-3.5-flash-lite'
Write-Output "Before: $before"

# Run CLI
python C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py -p "test" --password 182358 --model gemini-3.5-flash-lite --no-notify --no-memory --raw-output

# Check after
$after = (Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\model_prefs.json | ConvertFrom-Json).model_usage_counts.'gemini-3.5-flash-lite'
Write-Output "After: $after"
Write-Output "Increased by: $($after - $before)"

# Check log
Get-Content C:\Users\nahid\delta\ms1\Gemini_CLI\usage_debug.log -Tail 1
```

Expected output:
```
Before: 912
After: 913
Increased by: 1
2026-12-19 22:08:35.552458 | Model: gemini-3.5-flash-lite | Count: 913 | From: CLI
```

## Next Steps

If usage tracking still doesn't work after checking these logs:

1. **Share the console output** - especially the `[CLI DEBUG]` lines
2. **Share the last few lines of usage_debug.log** (or confirm it's empty)
3. **Confirm exit code** - should be 0 for success
4. **Check for STDERR output** - indicates errors during execution

## To Revert Debug Logging

If you want to remove the verbose logging later:

1. Remove console.log lines from `server.js` (search for `[CLI DEBUG]`)
2. Remove the debug log block from `record_model_usage()` in `gemini_cli.py`
3. Rebuild: `npm run build:app`
