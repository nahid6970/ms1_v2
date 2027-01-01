# Enhanced Screenshot & UI Automation Feature

## Overview

The screenshot feature has been significantly enhanced to automatically detect and label clickable UI elements, making it much easier for the AI to interact with the desktop.

## Key Improvements

### 1. **Automatic UI Element Detection**
- Takes a screenshot and automatically detects visible UI elements using Windows UI Automation API
- Each detected element gets a numbered label: `[1]`, `[2]`, `[3]`, etc.
- Elements are drawn with green bounding boxes for easy visual identification

### 2. **Smart Element Clicking**
Instead of manually specifying pixel coordinates, you can now:
- **Click by element ID**: `mouse_click_element(element_id=1)` clicks element [1]
- **Click by text search**: `mouse_click_element(search_text="OK")` finds and clicks a button containing "OK"

### 3. **OCR Text Detection** (Optional)
- For text that isn't detected as a UI element, use `find_text_on_screen(search_text="Login")`
- Returns coordinates of all text occurrences found via OCR
- Requires `pytesseract` and Tesseract-OCR to be installed

## Workflow

## Capture options

`take_screenshot` keeps annotations and the cyan pixel grid enabled by default. Set `annotate=false` to omit UIA labels and `show_grid=false` to remove rulers. Optional arguments:

| Argument | Behavior |
|---|---|
| `region=[x, y, width, height]` | Capture a crop in physical virtual-screen coordinates; dimensions must be positive. |
| `monitor=N` | Capture one monitor by 1-based index, with monitor 1 being primary. |
| `max_width=N` | Downscale the saved image when wider than N pixels; overlays are drawn first and continue to represent physical pixels. |
| `img_format="png"` | Choose `png`, `jpeg` (or `jpg`), or `webp`; default is PNG. |
| `quality=85` | JPEG/WebP quality, clamped to 30–95. |

Use either `region` or `monitor` in a call; a region takes precedence. Auto-generated screenshot names use the selected format. Automatic cleanup keeps the newest 30 matching generated screenshot and click-debug files; user-supplied save paths are not pruned. UIA detection has a 1.5-second time budget and may return a partial list. Element-cache clicks warn when the foreground window changed or the screenshot is over two minutes old. Legacy list-only cache files are still accepted.

## Workflow

### Enhanced Workflow (Recommended)
```
1. take_screenshot(annotate=true)
   → Returns numbered UI elements: [1] Button 'OK', [2] Window 'Settings', etc.

2. mouse_click_element(element_id=1)
   → Clicks element [1] at its center point automatically

3. take_screenshot(annotate=true)
   → Verify the action succeeded
```

### Text-Based Workflow
```
1. take_screenshot(annotate=true)
   → Shows available UI elements

2. mouse_click_element(search_text="Submit")
   → Finds and clicks first element containing "Submit"
```

### OCR Workflow (for non-UI text)
```
1. find_text_on_screen(search_text="Username")
   → Returns: Found at (450, 320)

2. mouse_click(450, 320)
   → Clicks the text location
```

### Fallback Workflow (manual coordinates)
```
1. take_screenshot(annotate=false, show_grid=false)
   → Plain screenshot without annotations or grid

2. inspect_image("screenshots/screenshot_20241215_120000.png")
   → AI analyzes the image visually

3. mouse_click(x=500, y=300)
   → Manual coordinate click
```

## Technical Details

### Windows desktop input
- `keyboard_type` sends text through Win32 `SendInput`, including UTF-16 surrogate pairs for emoji and other non-BMP characters; newline and tab characters are sent as Enter and Tab key events. `delay_ms` is bounded to 0–200.
- `keyboard_hotkey` parses literal plus signs (for example `ctrl++`), punctuation through `VkKeyScanW`, and extended keys including F1–F24.
- `mouse_hold(x?, y?, duration_ms=3000, button="left", modifiers="")` holds the left, right, or middle mouse button at an optional screen coordinate (otherwise at the current cursor position). Optional modifiers accept `ctrl`, `shift`, `alt`, or `win`.
- `keyboard_hold(key, duration_ms=3000)` holds a key or parsed combination, such as `space`, `w`, or `ctrl+shift`.
- Both hold tools clamp durations to 50–30000 ms and release the held input when the hold completes. They are useful for long-press controls, drag-like press interactions, and games or apps that react to sustained keys.
- Clipboard reads and writes use Win32 Unicode clipboard APIs and retry briefly when another process holds the clipboard. `focus_window` restores and attempts foreground activation through Windows lock fallbacks, then reports whether focus succeeded.

### UI Element Detection
- Uses `uiautomation` (Windows UI Automation API) as the primary backend with per-monitor DPI awareness (`_ensure_dpi_awareness()`)
- Detects all visible **Desktop icons** (`SysListView32`) with exact physical pixel bounding boxes
- Walks the active foreground window up to `maxDepth=14` (up to 80 interactive controls, including `Button`, `ListItem`, `MenuItem`, `TabItem`, `Hyperlink`, `Edit`, `ComboBox`, `CheckBox`, `RadioButton`, `SplitButton`, `TreeItem`)
- When `mouse_click_element(search_text=...)` doesn't find a match in the initial list, performs a deep UIA fallback search (`maxDepth=20`) on the active foreground window (useful for HTML/browser controls)
- Fallback to pywinauto if `uiautomation` isn't available, then Win32 API window enumeration

### Annotation Rendering
- Cyan 100px major / 50px dashed minor pixel coordinate grid with top/bottom X-axis and left Y-axis ruler labels (offset by virtual desktop origin)
- Green bounding boxes (`#00FF00`) around each element
- Numbered labels with green background for visibility
- Labels positioned above the element
- Font: Arial 14pt for labels, 11pt for details and ruler ticks

### Element Information
Each detected element includes:
- `type`: Window, Button, Edit, etc.
- `name`: The element's text/title
- `rect`: (x, y, width, height)
- Center point calculated automatically for clicking

## Dependencies

### Core Features (Always Available)
- PIL/Pillow - for screenshot capture and annotation
- ctypes - for Windows API calls
- Built-in Windows UI Automation

### Optional Enhancements
- **pywinauto** - Better UI element detection
- **pytesseract** - OCR text detection
- **Tesseract-OCR** - OCR engine (external executable)

Install optional dependencies:
```powershell
pip install pywinauto pytesseract
```

Install Tesseract-OCR:
Download from: https://github.com/UB-Mannheim/tesseract/wiki

## Examples

### Example 1: Click a button by ID
```python
# AI workflow:
take_screenshot(annotate=true)
# Returns: "[1] Button 'OK' at (450, 320)"

mouse_click_element(element_id=1)
# Clicks button automatically
```

### Example 2: Search for a window
```python
take_screenshot(annotate=true)
# Returns: "[5] Window 'Settings' at (800, 400)"

mouse_click_element(search_text="Settings")
# Finds and clicks the Settings window
```

### Example 3: OCR text search
```python
find_text_on_screen(search_text="Login")
# Returns: "Found at (650, 450)"

mouse_click(650, 450)
```

## Advantages Over Previous Approach

### Before (Manual Coordinate Detection)
❌ AI had to visually analyze screenshots
❌ Had to estimate pixel coordinates manually
❌ Error-prone coordinate guessing
❌ Required multiple attempts to find correct position

### After (Automated Element Detection)
✅ Automatic UI element detection
✅ Numbered labels for easy reference
✅ Click by element ID or text search
✅ Accurate center-point calculation
✅ Fallback options available (OCR, manual)

## Limitations

1. **UI Automation Scope**: Only detects UI elements that expose automation interfaces (most modern apps do)
2. **OCR Accuracy**: Text detection depends on Tesseract quality and image clarity
3. **Element Limit**: Returns max 50 elements to avoid overwhelming the output
4. **Annotation Overhead**: Annotated screenshots are slightly larger due to drawing operations

## Future Enhancements

Potential improvements:
- Element filtering by type or property
- Hierarchical element tree navigation
- Element state detection (focused, selected, etc.)
- Screenshot region cropping for specific areas
- Element similarity matching for fuzzy search
