# Usage Count Refresh - Quick Reference

## TL;DR
When using Gemini CLI and Gemini Live app together, you now have **two ways** to see updated usage counts without restarting:

1. **Exit and reopen `/mm`** → Auto-reloads from file
2. **Press 'R' while in `/mm`** → Live refresh without exiting

## The Problem We Solved
```
Interactive CLI session loads counts → Uses Gemini Live app → Counts in file update → CLI still shows old counts ❌
```

## The Solution

### ✅ Auto-Reload (Automatic)
Every `/mm` or `/test` command reloads counts from file first.

```bash
# Use Gemini Live (updates file to 921)
# In CLI:
> /mm
# → Shows 921 ✅ (auto-reloaded on open)
```

### ✅ Press 'R' (Manual, Real-Time)
While picker is open, press `R` to reload and redraw.

```bash
> /mm
# (Picker shows 920)
# Use Gemini Live in another window (updates to 921)
# Press 'R' in picker
# → Display updates to 921 immediately! ✅
```

## Implementation Summary

### Auto-Reload (`/mm` handler, line ~8269)
```python
if command in {"/mm", "/test"}:
    # Reload from file before showing picker
    fresh_prefs = load_model_prefs()
    model_usage_counts.clear()
    model_usage_counts.update(fresh_prefs.get("model_usage_counts", {}))
    ...
```

### Press 'R' (`pick_model_interactive`, line ~5732)
```python
def handle_refresh_key(key: str, items: List[Dict[str, Any]], index: int):
    if key.lower() == 'r':
        # 1. Reload from file
        fresh_prefs = load_model_prefs()
        model_usage_counts_ref.clear()
        model_usage_counts_ref.update(fresh_prefs.get("model_usage_counts", {}))
        
        # 2. Re-apply display tags
        items.clear()
        items.extend(rebuild_models())  # Recalculates [📊 921] tags
```

**Key Insight**: Pass **raw models** (without tags) to picker, then re-apply `apply_model_tags()` on refresh. This recalculates display text from scratch using fresh counts.

## Files Modified
1. `gemini_cli.py` line ~8269: Auto-reload in `/mm` and `/test`
2. `gemini_cli.py` line ~5732: `pick_model_interactive()` with 'R' key refresh
3. `gemini_cli.py` line ~8333: Call site passes raw models and tag references

## Documentation
- **USAGE_TRACKING_GUIDE.md** - Complete guide (workflows, troubleshooting)
- **USAGE_RELOAD_FIX.md** - Auto-reload details
- **REFRESH_KEY_FEATURE.md** - 'R' key feature details
- **REFRESH_FIX_FINAL.md** - Technical implementation notes

## Quick Test
```powershell
# Terminal 1: Open CLI
python gemini_cli.py --password 182358
# > /mm
# Note count for gemini-3.5-flash-lite: 920

# Terminal 2: Run query (or use Gemini Live)
python gemini_cli.py -p "test" --password 182358 --model gemini-3.5-flash-lite --no-notify

# Terminal 1: Press 'R' in picker
# → Count updates to 921 immediately! ✅
```

## Benefits
- ✅ No need to close/reopen CLI
- ✅ Real-time visibility into usage
- ✅ Works seamlessly with Gemini Live app
- ✅ Multiple refresh methods (auto + manual)
- ✅ Preserves scroll position and selection

## Common Questions

**Q: Do I need to press 'R' every time?**  
A: No! Just exit and reopen `/mm` - it auto-reloads. Use 'R' when you want to monitor in real-time.

**Q: Does 'R' work in other pickers?**  
A: Currently only in `/mm` model picker. Other pickers don't have usage counts.

**Q: What if 'R' doesn't work?**  
A: Clear Python cache: `rm -rf __pycache__`, then restart CLI.

**Q: Does this work with Voice/Text mode in Gemini Live?**  
A: No - those modes bypass the CLI entirely and don't track usage. Use CLI mode for tracking.

## Status
✅ **Implemented and Working**
- Auto-reload on `/mm` and `/test` open
- Press 'R' to refresh while in picker
- Python cache cleared
- Documentation updated
