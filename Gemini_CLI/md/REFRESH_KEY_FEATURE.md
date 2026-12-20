# Model Picker Refresh Feature (Press 'R')

## Overview
Press `R` while in the `/mm` model picker to reload usage counts from the file and update the display in real-time, without exiting the picker.

## Why This Feature Exists
When running Gemini CLI interactively and using Gemini Live app simultaneously:
- Gemini Live CLI mode updates usage counts in `model_prefs.json`
- The interactive CLI's model picker keeps data in memory
- **Without this feature**: Must exit `/mm` and reopen to see updates
- **With this feature**: Press `R` to refresh instantly!

## Usage

### Quick Start
1. Open Gemini CLI: `python gemini_cli.py --password 182358`
2. Run `/mm` to open the model picker
3. While picker is open, use Gemini Live app in CLI mode (updates file)
4. Back in picker: **Press `R`**
5. Display updates immediately with fresh usage counts! 🎉

### Two Ways to See Updated Counts

#### Method 1: Auto-reload on open (Automatic)
```bash
# 1. Use Gemini Live CLI mode (updates file)
# 2. In interactive CLI: /mm
# → Automatically shows fresh counts
```

#### Method 2: Live refresh with 'R' key (Manual)
```bash
# 1. In interactive CLI: /mm (keep picker open)
# 2. Use Gemini Live CLI mode
# 3. In picker: Press 'R'
# → Display updates immediately!
```

## Implementation Details

### Function: `pick_model_interactive()` (line ~5732)

**New Parameters**:
```python
def pick_model_interactive(
    models: List[Dict[str, Any]],  # Raw models (no tags yet)
    current_model: str,
    title_text: str = "Select Model",
    model_cooldowns: Optional[Dict[str, dt.datetime]] = None,
    model_usage_counts_ref: Optional[Dict[str, int]] = None,  # For refresh
    speed_tags_ref: Optional[Dict[str, str]] = None,  # For re-tagging
) -> Optional[str]:
```

**Key Function**: `rebuild_models()`
- Called initially to build the display
- Called again when 'R' is pressed
- Re-applies `apply_model_tags()` with fresh usage counts

```python
def rebuild_models():
    # Re-apply tags if refresh is enabled
    if model_usage_counts_ref is not None and speed_tags_ref is not None:
        # Apply usage count tags with FRESH counts
        tagged = apply_model_tags(models, speed_tags_ref, model_usage_counts_ref)
    else:
        tagged = models
    
    # Add state decoration (cooldown/hidden markers)
    decorated_models: List[Dict[str, Any]] = []
    for model in tagged:
        copy_model = dict(model)
        name = model_name(model)
        cooldown_text = format_cooldown_until(model_cooldowns.get(name))
        if cooldown_text:
            copy_model["_state"] = cooldown_text
        elif copy_model.get("_hidden"):
            copy_model["_state"] = "hidden"
        else:
            copy_model["_state"] = ""
        decorated_models.append(copy_model)
    return decorated_models
```

**Refresh Handler**: `handle_refresh_key()`
```python
def handle_refresh_key(key: str, items: List[Dict[str, Any]], index: int) -> Optional[str]:
    if key.lower() == 'r' and model_usage_counts_ref is not None:
        try:
            # 1. Reload usage counts from file
            fresh_prefs = load_model_prefs()
            model_usage_counts_ref.clear()
            model_usage_counts_ref.update(fresh_prefs.get("model_usage_counts", {}))
            
            # 2. Rebuild models with fresh tags
            items.clear()
            items.extend(rebuild_models())  # Re-applies display tags
        except Exception:
            pass  # Silently continue if reload fails
    return None
```

### Call Site (line ~8333)
```python
# Get raw models (no tags applied yet)
raw_models = [
    m for m in filter_models_for_display(model_cache, hidden_models, show_all=True)
    if not m.get("_hidden")
]

# Pass to picker with refresh references
chosen = pick_model_interactive(
    raw_models,
    client.model,
    title_text="Select Model",
    model_cooldowns=model_cooldowns,
    model_usage_counts_ref=model_usage_counts,  # Reference for live refresh
    speed_tags_ref=speed_tags,  # For re-tagging on refresh
)
```

## How It Works

### Initial Display
1. `/mm` command loads raw models (no usage tags yet)
2. Passes models to `pick_model_interactive()` with references
3. `rebuild_models()` applies tags with current counts
4. Display shows with fresh data

### When 'R' is Pressed
1. `handle_refresh_key()` detects 'r' or 'R' key
2. Reloads `model_prefs.json` from disk
3. Updates `model_usage_counts_ref` dictionary (affects outer scope)
4. Calls `rebuild_models()` → re-applies `apply_model_tags()`
5. Clears and replaces `items` list in `interactive_select`
6. Loop continues → `clear_screen()` → redraws with updated tags
7. **Display shows new usage counts immediately!**

### Why It Works Now
**Problem**: Previous implementation copied models that already had old tags like `[📊 907]` baked in.

**Solution**: Pass raw models and re-run `apply_model_tags()` on refresh, which recalculates display tags from scratch using fresh usage counts.

## Screen Redraw Flow
```
while True:  # interactive_select main loop
    ├─ clear_screen()
    ├─ Render title, instructions, header
    ├─ Render items (each with current tags)
    ├─ Render footer
    ├─ key = read_key()
    ├─ if key == 'r': handle_refresh_key()
    │   ├─ Reload model_usage_counts
    │   ├─ Rebuild models with fresh tags
    │   └─ Replace items list
    └─ Loop continues → screen redraws with new data ✅
```

## Expected Behavior
- ✅ Pressing 'R' reloads counts from file
- ✅ Display updates instantly without leaving picker
- ✅ Can press 'R' multiple times
- ✅ Other keys (Up/Down/Enter/Esc) work normally
- ✅ Current selection and scroll position preserved
- ✅ If file read fails, picker continues normally

## Benefits
- 🚀 **Instant feedback**: See updates without restarting
- 🔄 **Multiple refreshes**: Press 'R' as many times as needed
- 🎯 **Accurate tracking**: Always see current usage data
- ⚡ **No interruption**: Continue browsing while refreshing
- 💾 **Low overhead**: Only reloads when you press 'R'

## Testing Scenario
```bash
# Terminal 1: Interactive CLI
$ python gemini_cli.py --password 182358
> /mm
# Note: gemini-3.5-flash-lite shows [📊 920]

# Terminal 2 / Gemini Live App: Run a query
# (Increments count to 921 in file)

# Back in Terminal 1: Still in /mm picker
# Press 'R'
# → Display updates: [📊 920] → [📊 921] ✅
```

## Troubleshooting

### If 'R' doesn't update display:
1. Check Python cache is cleared: `rm -rf __pycache__`
2. Verify file actually updated: `cat model_prefs.json | jq .model_usage_counts`
3. Try exiting and reopening `/mm` (auto-reload should work)

### If error on 'R' press:
- Error is silently caught and ignored
- Picker continues with cached data
- Try again or exit and reopen

## Related Features
- **Auto-reload on `/mm` open**: First line of defense - reloads before showing picker
- **File-based sync**: All processes share usage data through `model_prefs.json`
- **Thread-safe writes**: `record_model_usage()` uses atomic writes

## Notes
- The 'R' key is case-insensitive (both 'r' and 'R' work)
- Refresh only affects usage counts, not model list or cooldowns
- Multiple CLI sessions can each refresh independently
- Footer message shows "Press R to refresh usage" when feature is enabled
- If `model_usage_counts_ref` is None, 'R' key does nothing (backward compatible)
