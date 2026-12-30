# Features

Current behavior verified in `region_screenshot.py` and `paste_to_claude.py`:

## Capture

- Rectangle, window, full-screen, and freeform/lasso selection.
- Window mode enumerates visible, non-minimized top-level windows and filters cloaked/system windows where Windows APIs permit.
- Full-screen mode supports monitor selection and an all-monitors option; a single monitor can be captured immediately.
- Keyboard mode shortcuts: `1`/`R` rectangle, `2`/`W` window, `3`/`F` full screen, `4`/`L` freeform; `Esc` cancels. Full-screen offers `A`/`Enter` for all monitors.
- Selected capture mode is persisted in `setting.json`.

## Capture actions and destinations

- Copy image to clipboard; clipboard data includes bitmap and file-drop formats when the Windows clipboard API succeeds.
- Copy plus path, Save As, and save into configured destination folders.
- Open in Chrome, open in Claude, open Google Lens, or extract text.
- Destination folders can be added and managed through context actions including rename, color, open folder, and remove. Display names/colors are metadata; rename does not rename the underlying directory.
- Action icons are configurable as SVG with preview, reset, and invalid-markup status.
- Claude action opens `https://claude.ai/new`, then starts the standalone helper. Helper success means a foreground-confirmed paste attempt, not confirmed upload.

## OCR

- Modes: English, Bangla, and mixed English/Bangla; the latest mode is remembered.
- OCR runs on a worker thread and tries available offline engines in a mode-specific order. Windows OCR can use `winocr` when installed or a PowerShell Windows.Media.Ocr bridge; Tesseract and EasyOCR are optional fallbacks.
- Image preprocessing accounts for alpha, size, padding, and dark captures. Results show engine/time status and support rerun, copy, and copy-and-close.
- Bangla/mixed recognition depends on suitable language support in the installed engine.

## Limits visible from the implementation

- Lens flow copies the capture and opens Lens; the user may need to paste manually.
- Claude automation depends on Chrome title detection, foreground focus, Windows Script Host, and clipboard state; service acceptance is not observed.
- Static source inspection cannot establish correct coordinate mapping across every DPI/multi-monitor arrangement or successful behavior on a particular Windows machine.
