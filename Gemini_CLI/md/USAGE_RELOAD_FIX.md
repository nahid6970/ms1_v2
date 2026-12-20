# Usage Count Reload Fix

## Problem
When running Gemini CLI in interactive mode and using Gemini Live app simultaneously:

1. Open Gemini CLI → loads `model_usage_counts` into memory
2. Use Gemini Live CLI mode → spawns separate Python process → updates counts in file
3. Run `/mm` in interactive CLI → shows **stale counts** from memory
4. Close and reopen CLI → shows fresh counts ✅

The issue was that the interactive CLI session keeps `model_usage_counts` in memory and doesn't reload from the file when external processes update it.

## Solution (Implemented)

### 1. Auto-reload on `/mm` and `/test` open
Every time you run `/mm` or `/test`, the CLI automatically reloads `model_usage_counts` from the file before displaying the picker.

**Code**: Line ~8269
```python
if command in {"/mm", "/test"}:
    # Reload model_usage_counts from file to pick up external updates
    try:
        fresh_prefs = load_model_prefs()
        model_usage_counts.clear()
        model_usage_counts.update(fresh_prefs.get("model_usage_counts", {}))
    except Exception:
        pass
    if not model_cache:
        refresh_model_cache()
```

### 2. Press 'R' to refresh while in `/mm` picker
While the model picker is open, press `R` to reload usage counts in real-time and see the updated display immediately.

**Implementation**:
- `pick_model_interactive()` accepts `model_usage_counts_ref` and `speed_tags_ref` parameters
- Passes **raw models** (without pre-applied tags) to the picker
- When 'R' is pressed:
  1. Reloads counts from `model_prefs.json`
  2. Re-applies `apply_model_tags()` with fresh counts
  3. Updates display in real-time

**Code**: `pick_model_interactive()` line ~5732
```python
def handle_refresh_key(key: str, items: List[Dict[str, Any]], index: int) -> Optional[str]:
    if key.lower() == 'r' and model_usage_counts_ref is not None:
        try:
            # Reload usage counts from file
            fresh_prefs = load_model_prefs()
            model_usage_counts_ref.clear()
            model_usage_counts_ref.update(fresh_prefs.get("model_usage_counts", {}))
            # Rebuild models with fresh tags
            items.clear()
            items.extend(rebuild_models())  # Re-applies display tags
        except Exception:
            pass
    return None
```

## Result
Now you have **two ways** to see updated usage counts:

1. ✅ **Close and reopen `/mm`** - Auto-reloads on open
2. ✅ **Press 'R' while in picker** - Live refresh without exiting

## Usage Workflow

### Scenario 1: Check after using Gemini Live
```bash
# 1. Use Gemini Live CLI mode (updates file)
# 2. In CLI: /mm
# → Automatically shows fresh counts from step 1
```

### Scenario 2: Monitor in real-time
```bash
# 1. In CLI: /mm
# 2. Keep picker open
# 3. Use Gemini Live CLI mode in another window
# 4. In CLI picker: Press 'R'
# → Display updates immediately with new counts!
```

## Key Design Points

- **Auto-reload on entry**: Every `/mm` or `/test` command reloads before showing picker
- **Manual refresh**: Press 'R' anytime to reload while browsing models
- **Real-time update**: Display updates immediately when 'R' is pressed
- **No disruption**: Current selection and scroll position preserved
- **Graceful fallback**: If file read fails, continues with cached values
- **Backward compatible**: Works with or without refresh references passed

## Files Modified
- `gemini_cli.py` line ~8269: Auto-reload in `/mm` and `/test` handler
- `gemini_cli.py` line ~5732: `pick_model_interactive()` with 'R' key refresh support
- `gemini_cli.py` line ~8333: Call site passes raw models and tag references

## Notes
- Both methods are independent - use whichever fits your workflow
- The 'R' key is case-insensitive (both 'r' and 'R' work)
- Refresh only affects usage counts, not model list or cooldowns
- Multiple CLI sessions can each refresh independently
