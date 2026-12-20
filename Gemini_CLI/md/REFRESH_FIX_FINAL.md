# Press 'R' to Refresh - Fixed Implementation

## Problem
The initial implementation updated `model_usage_counts` in memory but didn't redraw the screen because the usage count **tags** (the display text) were already baked into the model objects before entering the picker.

## Root Cause
```
Call site → apply_model_tags(models, speed_tags, usage_counts) → pick_model_interactive
```

The `apply_model_tags()` function adds display text like `[📊 907]` to each model based on the **current** usage counts. When we reload the counts inside the picker, the **display tags weren't being recalculated**.

## Solution
Pass **raw models** (without tags) to `pick_model_interactive`, along with references to `speed_tags` and `model_usage_counts`. When 'R' is pressed:

1. ✅ Reload `model_usage_counts` from file
2. ✅ Re-apply `apply_model_tags()` with fresh counts
3. ✅ Replace the items list in-place
4. ✅ `interactive_select` redraws on next loop iteration

## Implementation

### Function Signature
```python
def pick_model_interactive(
    models: List[Dict[str, Any]],  # RAW models (no tags applied yet)
    current_model: str,
    title_text: str = "Select Model",
    model_cooldowns: Optional[Dict[str, dt.datetime]] = None,
    model_usage_counts_ref: Optional[Dict[str, int]] = None,  # For refresh
    speed_tags_ref: Optional[Dict[str, str]] = None,  # For re-tagging
) -> Optional[str]:
```

### Key Function: `rebuild_models()`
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

### Refresh Handler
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
            items.extend(rebuild_models())  # <-- Re-applies apply_model_tags()
        except Exception:
            pass
    return None
```

### Call Site
```python
# BEFORE (tags applied too early):
chosen = pick_model_interactive(
    apply_model_tags(raw_models, speed_tags, model_usage_counts),  # ❌ Tags baked in
    ...
)

# AFTER (tags applied inside picker):
raw_models = [m for m in filter_models_for_display(model_cache, hidden_models, show_all=True)
              if not m.get("_hidden")]

chosen = pick_model_interactive(
    raw_models,  # ✅ No tags yet
    client.model,
    title_text="Select Model",
    model_cooldowns=model_cooldowns,
    model_usage_counts_ref=model_usage_counts,  # ✅ Reference for refresh
    speed_tags_ref=speed_tags,  # ✅ For re-tagging
)
```

## How It Works Now

1. **Open `/mm`**
   - Auto-reloads counts from file (happens before picker opens)
   - Raw models passed to picker
   - `rebuild_models()` applies tags with current counts
   - Picker displays with fresh tags

2. **Press 'R' in picker**
   - Reloads `model_usage_counts` from file
   - Calls `rebuild_models()` → re-applies `apply_model_tags()`
   - Clears and replaces `items` list in-place
   - `interactive_select` loop continues → redraws screen
   - **Display updates immediately with new usage counts!** ✅

3. **Screen redraw timing**
   - `interactive_select` runs `while True:` loop
   - Each iteration: `clear_screen()` → render all items
   - After `on_key` returns, loop continues from top
   - Next iteration sees the updated `items` list → renders with new tags

## Testing
```bash
# Terminal: Open CLI
$ python gemini_cli.py --password 182358
> /mm
# See current usage counts (e.g., gemini-3.5-flash-lite: 920)

# In another window: Use Gemini Live CLI mode
# (This updates the file to 921)

# Back in Terminal: Still in /mm picker
# Press 'R'
# → Display updates immediately from 920 to 921! ✅
```

## Why Previous Implementation Failed
```python
# OLD CODE (didn't work):
def rebuild_models():
    for model in models:  # ← These models already had old tags baked in
        copy_model = dict(model)  # ← Just copying old data
        copy_model["_state"] = ...
        decorated_models.append(copy_model)
    return decorated_models
```

The old tags like `[📊 907]` were still in the model objects. Copying them didn't help because the **source data** still had old tags.

## Why New Implementation Works
```python
# NEW CODE (works!):
def rebuild_models():
    tagged = apply_model_tags(models, speed_tags_ref, model_usage_counts_ref)
    # ↑ Re-calculates tags from scratch using fresh usage_counts_ref
    for model in tagged:  # ← Models now have FRESH tags
        ...
```

By re-running `apply_model_tags()` with the updated `model_usage_counts_ref`, we get fresh display tags that reflect the current usage numbers.

## Benefits
- ✅ Instant visual feedback when pressing 'R'
- ✅ No need to exit and re-enter `/mm`
- ✅ Can refresh multiple times
- ✅ Works seamlessly with Gemini Live app updates
- ✅ Screen redraws automatically via `interactive_select` loop

## Files Modified
- `gemini_cli.py`:
  - `pick_model_interactive()` - Added `speed_tags_ref` parameter, re-applies tags on refresh
  - `/mm` handler - Passes raw models and tag references
