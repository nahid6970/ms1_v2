# Debugging Form Click Issue

## What to Tell Your AI

Ask your AI to run:

```
click_input_field(label_text="Applicant")
```

## What You Should See in the Response

The AI should return detailed debug information like:

```
✓ Found 'Applicant's Name' (conf 92%) at screen position (582,291)
✓ Label size: 120x18px
✓ Calculated click position: (752,300) [+50px offset]
✓ Clicked left at (752, 300)

📸 Debug image saved: C:\Users\nahid\delta\ms1\Gemini_CLI\screenshots\click_debug_095630.png
   Blue box = found label, Red crosshair = click target
```

The reported label and click positions are physical virtual-screen coordinates. On multi-monitor desktops, the virtual-screen origin is included, so the coordinates can be negative when a monitor is positioned to the left or above the primary display. The debug image draws OCR boxes and the click crosshair in screenshot-image coordinates, and labels the crosshair with the physical screen coordinate that will be clicked.

## Check the Debug Image

1. Look at the saved debug image (path shown in response)
2. You should see:
   - **Blue box** around the label text
   - **Red crosshair** where it will click
3. If the red crosshair is in the wrong place, the problem is clear!

## Common Issues & Fixes

### Issue 1: "pytesseract not installed"
```bash
pip install pytesseract
```
Then download Tesseract-OCR from: https://github.com/UB-Mannheim/tesseract/wiki

### Issue 2: "Text 'Applicant' not found"
- Try partial text: `click_input_field(label_text="Name")`
- Multi-word searches such as `label_text="Father's Name"` are matched as a contiguous phrase on one OCR line.
- Make sure the search text is not empty; an empty label returns `Error: label_text is required.`
- Or check exact text with: `find_text_on_screen(search_text="Applicant")`

### Issue 3: Clicking wrong position (coordinates are off)
Check the debug image to see where blue box and red crosshair are:

**If red crosshair is too far left:**
```python
click_input_field(label_text="Applicant", offset_x=100)  # Increase offset
```

**If red crosshair is too far right:**
```python
click_input_field(label_text="Applicant", offset_x=20)   # Decrease offset
```

### Issue 4: OCR finds wrong text
The debug output shows "Top text found on screen" - use that to find the correct label text.

## Manual Fallback

If OCR completely fails, use manual coordinates from your screenshot:

1. Take a screenshot
2. Open in paint, hover over the input field, note coordinates
3. Use direct click:
```python
mouse_click(x=875, y=291)  # Your measured coordinates
keyboard_type(text="...")
```

## Test Command

Tell your AI:

```
"First, test click_input_field(label_text='Applicant') and show me the full output including the debug image path. I'll check if the red crosshair is in the right position."
```

Then examine the debug image to see exactly where it's trying to click!
