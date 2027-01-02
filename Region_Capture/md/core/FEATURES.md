# Features

Current behavior verified in `region_screenshot.py` and `paste_to_claude.py`:

## Capture

- Element selection (`5`/`E`): hover to detect and highlight a visual target, then click to capture it. Detection combines scored four-sided rectangular boundaries with local color-connected candidates for borderless icons, avatars, and text blocks; likely interior texture noise is filtered, and candidates are clustered into a smaller-to-larger hierarchy. Up/Down (or wheel) moves through nested candidates. The hovered window is available as a fallback candidate. This is screenshot-based detection and does not use DOM or accessibility metadata.
- Rectangle, window, full-screen, and freeform/lasso selection.
- Color-range selection: click to sample one or more RGB colors, adjust each sample's per-channel tolerance (0–255), and capture pixels matching any sample. A pixel matches a sample only when each of its RGB channel differences is within tolerance. The live overlay previews the mask and its bounding box; the final mask is computed at full image resolution.
- Color-range options include contiguous flood fill from sampled points, mask inversion, and either a transparent RGBA cutout or a solid bounding-box crop. Tolerance can be adjusted per sample or synchronized across all samples.
- Screen Ruler / Scale (`7`/`U`) measures horizontal and/or vertical screen-pixel spans by scanning from the pointer to RGB color edges. Its HUD selects both axes, horizontal, or vertical and adjusts color tolerance (initially ±12; range 0–120). Hover draws the detected bounds and pixel counts; measurement pills are positioned in opposite quadrants around the crosshair, kept within the current monitor's safe inset, and separated when they would overlap. Click/release copies the measurement. Dragging displays a manual rectangle measurement, and Enter/Space captures a sufficiently large dragged rectangle or copies the current hover measurement.
- Freeform selections use a closed polygon path for the captured image mask, while the visible lasso outline follows the sampled points.
- Window mode enumerates visible, non-minimized top-level windows and filters cloaked/system windows where Windows APIs permit.
- Full-screen mode supports monitor selection and an all-monitors option; a single monitor can be captured immediately.
- Keyboard mode shortcuts: `1`/`R` rectangle, `2`/`W` window, `3`/`F` full screen, `4`/`L` freeform, `5`/`E` element, `6`/`C` color, and `7`/`U` ruler; `Esc` cancels. Full-screen offers `A`/`Enter` for all monitors. In color mode, Enter/Space captures, `+`/Up and `-`/Down adjust tolerance, `G` toggles flood, `T` toggles cutout, `I` inverts, and Delete/Backspace or Ctrl+Z removes the active sample. Wheel adjusts tolerance; Ctrl+wheel uses single-unit steps and Shift+wheel synchronizes ranges. In ruler mode, Tab cycles both/horizontal/vertical, `X` selects horizontal, `Y` vertical, `B` both, and `+`/Up or `-`/Down adjusts tolerance (Shift gives one-unit steps); wheel adjusts by three and Ctrl+wheel by one. Enter/Space copies the current hover measurement or captures a sufficiently large drag.
- Selected capture mode is persisted in `setting.json`.
- Multi-capture toggle (`M` or toolbar button) keeps the selector open after each capture, draws numbered outlines for queued regions, and shows the queue count in a badge. `Ctrl+Z` removes the latest capture; `M` or Enter finishes once at least one shot is queued. `Esc` cancels the selector.

## Capture actions and destinations

- Copy image to clipboard; clipboard data includes bitmap and file-drop formats when the Windows clipboard API succeeds.
- Copy plus path, Save As, and save into configured destination folders.
- Open in Chrome, open in Claude, open Google Lens, or extract text.
- Destination folders can be added and managed through context actions including rename, color, open folder, and remove. Display names/colors are metadata; rename does not rename the underlying directory.
- Action icons are configurable as SVG with preview, reset, and invalid-markup status.
- Claude action opens `https://claude.ai/new`, then starts the standalone helper. Helper success means a foreground-confirmed paste attempt, not confirmed upload.
- With multiple captures, Capture Studio provides a thumbnail strip for preview/switching, Copy All, Copy selected, Stitch & Copy (vertical composite), Copy Paths, Save All As, and per-shot removal. Enter/Ctrl+C copies all; left/right switches the active preview; Ctrl+Shift+C copies paths; Ctrl+S saves all. Configured destination folders save all retained shots with a shared timestamp and numbered filenames. OCR and single-shot actions use the active shot; Claude copies the full queue.
- Multi-file clipboard copy writes temporary PNG files under `%TEMP%\screenshot_temp` and publishes a Windows `CF_HDROP` file list without `CF_DIB`, allowing multi-file-aware apps to receive all shots. Copy Paths adds newline-separated Unicode path text. If Windows clipboard publication fails, the Qt fallback can publish text for Copy Paths or only the first image for Copy All.

## OCR

- Modes: English, Bangla, and mixed English/Bangla; the latest mode is remembered.
- OCR runs on a worker thread and tries available offline engines in a mode-specific order. Windows OCR can use `winocr` when installed or a PowerShell Windows.Media.Ocr bridge; Tesseract and EasyOCR are optional fallbacks.
- Image preprocessing accounts for alpha, size, padding, and dark captures. Results show engine/time status and support rerun, copy, and copy-and-close.
- Bangla/mixed recognition depends on suitable language support in the installed engine.

## Limits visible from the implementation

- Lens flow copies the capture and opens Lens; the user may need to paste manually.
- Claude automation depends on Chrome title detection, foreground focus, Windows Script Host, and clipboard state; service acceptance is not observed.
- Static source inspection cannot establish correct coordinate mapping across every DPI/multi-monitor arrangement or successful behavior on a particular Windows machine.
- Multi-file attachment behavior depends on the target app accepting `CF_HDROP`; the fallback clipboard path cannot represent multiple images. Temporary files are durable and this code does not clean them up.
