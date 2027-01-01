# UI/UX Design Notes

## Script monitor control panel
The **Script Monitor - Status & Rerun** dialog presents a live running/stopped summary above a dark six-column table: status pill, custom name, script/process path, argument-presence icon, runner, and actions. The argument icon tooltip contains the configured arguments. Each row offers **Run/Rerun**, **Kill** (disabled when stopped), and **Edit**. The edit dialog provides display name, browsable script path, optional arguments, and an editable runner selector; the path cannot be saved blank. Footer controls refresh status, run all stopped entries, or close the panel.

## Gemini Live window
**Layout:** Frameless resizable window, draggable title/header, custom close button, scrollable chat, pinned tool/loading status pill (`#tool-loading-status`) directly above the composer so it never scrolls out of view, compact composer with text input, icon send, and round mic control. Footer connection/help text was removed per user request.

**Mini mode:** The compact window opens at `400×92px`, with a minimum size of `340×88px`. Its height follows composer and tool-status content and is clamped between `88px` and `260px`. The compact header, mode switch, status pill, composer, send, and mic controls use a tighter layout; long drafts scroll inside the textarea. The placeholder switches to `Ask <model>…` and omits a trailing `(Tools)` label.

**Theme:** Near-black green tint, dark green chat bubbles, green send/idle mic, red recording state. Segoe UI/system sans-serif with Bengali fallback.

**Interactions:** Header mode switch offers Voice, Text, and CLI, remembers the last mode, and uses separate mode-specific model selectors. Header also includes a Conversations overflow button (`#conversations-button`) that opens `#conversations-dialog` with a **+ New** button (`#new-conversation-button`) and a scrollable list of saved conversations supporting switching, inline renaming, and deletion. Assistant messages show a pulsing streaming dot while generating and a bottom `.message-footer` row with a clipboard SVG copy icon, generation duration badge, and inline Retry button on errors. Fenced code blocks include a hover/focus copy icon, and tables scroll horizontally inside `.md-table-wrap`. Chat history persists across conversations in `localStorage` (`gemini-conversations` and `gemini-active-conversation-id`, with legacy `gemini-chat-history` migration). Settings expose the **Build Gemini Live** action (`#build-app-button`), which closes the app and runs `npm run build:app` in a visible Command Prompt window at the project directory; the window remains open after the build so its output can be read. Settings also expose the CLI project folder, microphone modes (Continuous, Pause after reply, Wake with custom wake word input), grouped checkbox toggles (`#settings-toggles`: Disable CLI notifications, Disable CLI memory, Always on top), and Conversation font picker. Mic starts after bridge connection. Frequency bars reflect live microphone spectrum. Typed messages send with Enter or icon.

**Accessibility:** Labeled icon buttons and keyboard send. Keep controls outside the draggable region. Custom close uses Electron preload/IPC.


**CLI project folder control:** Settings shows the current folder with a compact folder icon button that opens the native directory picker.
