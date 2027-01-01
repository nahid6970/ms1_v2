# AI Project Context

## Project
Windows PyQt6 status-bar utility (`mypygui_qt.py`) plus a separate Gemini Live conversation desktop app built with Vite, React, and Electron.

## Architecture
- MyPyGUI Voice Input menu selects Gemini Live and launches `gemini-live-app/release/win-unpacked/Gemini Live.exe` when packaged.
- Electron opens the built React UI in a frameless, resizable window with a custom close button.
- React handles microphone capture, typed messages, shared transcript, audio playback, and live frequency bars.
- `gemini-live-app/server.js` is a local Node WebSocket bridge to Gemini Live. It reads the local `gemini_live_config.json` API key/model; the key is not sent in frontend source.
- Vite is for development. Packaged Electron loads `dist/index.html`.

## Invariants / gotchas
- Keep credentials out of Git and renderer code.
- Local bridge binds to `127.0.0.1:18765`; Vite uses `127.0.0.1:5173`. Check each service independently.
- Input audio is mono PCM 16 kHz. Keep the mic visualization based on live analyser data.
- Keep the `BrowserWindow` reference and Vite `base: './'` for packaged files.
- Frameless header is draggable; interactive controls must use `-webkit-app-region: no-drag`.
- Rebuild the executable after source changes; close it first if release files are locked.
- Settings includes **Build Gemini Live**, which closes Gemini Live, opens a visible Command Prompt in the `gemini-live-app` project directory, and runs `npm run build:app`. The terminal waits briefly for the app process to exit and stays open after the build so its output remains visible.

## Script monitor
- The status-bar script monitor stores per-script launch arguments in `script_args`, runner choices in `script_runners`, and optional display names in `script_names` in `mypygui_config.json`. Display names are keyed by the monitored entry path and are used in the status-bar summary; an empty name falls back to the path/arguments.
- The control panel's **Edit** dialog can update a monitored path, display name, arguments, and runner together. When the path changes, migrate those settings to the new key and remove old keyed values. Keep runner and argument settings working for individual **Run/Rerun** and **Run all stopped**.
- The table uses a compact argument-presence icon with the configured values in its tooltip, plus a live running/stopped summary badge.
- `_find_matching_pids()` returns PIDs matching the resolved script target and configured arguments; process records include PID, name, executable, and command line. Keep argument-aware matching consistent between status checks and kill actions.
- The table offers **Run/Rerun** and **Kill** per entry. Kill acts only on that row's matched PIDs, calls terminate, waits briefly, then calls kill on survivors. Process lookup and termination can race with process exit or access restrictions; handle psutil's missing/access-denied/zombie exceptions.
- Running detection uses the script target plus configured argument tokens; status labels include configured arguments. On Windows, direct Python runners use `Popen` without a shell so visible Python runners can open a new console and `pythonw` can remain windowless.

## Komorebi integration
- `KomorebiWidget` subscribes to Komorebi events via a named pipe (`_komorebi_event_listener` → `_komorebi_handle_event_line`).
- Auto-resize rules are stored in `mypygui_config.json` under `komorebi_auto_resize_enabled` (bool) and `komorebi_resize_rules` (list of `{enabled, kind, matching_strategy, id, target_workspace, follow_workspace, resize_file}`), with saved layout snapshots under `komorebi_resizes/`.
- `_komorebi_check_auto_resize(state)` runs on incoming event-pipe state snapshots (skipped when `is_paused` is true). It first checks focused-window `target_workspace` moves (`move-to-named-workspace` / `send-to-named-workspace` with a 2s per-hwnd cooldown) and then tracks active `(workspace_index, rule_index)` pairs with a 1.5s cooldown so dynamic title changes (e.g. unread counts) do not re-trigger `load-resize` continuously.

## Conversation behavior
- Voice mode uses Gemini Live for speech input and Live responses.
- Text mode still sends microphone audio to Gemini Live for transcription; transcripts and typed messages go to the selected text model, whose response is shown as text.
- CLI mode runs `gemini_cli.py` in one-shot mode with its full tool loop; each app turn loads and saves a persistent transcript under `%APPDATA%/Gemini Live/cli-session.json`. The selected CLI model and configurable project root are passed to the process. Local config stays in ignored `gemini_live_config.json`.
- The text-model setting is saved in localStorage. Supported model IDs are listed in `md/FEATURES.md`; the bridge validates model IDs and reads the API key from local config.
- Microphone behavior is selected with Continuous, Pause after reply, or Wake with �Gemini�; the selection is saved as `gemini-mic-mode`. Wake mode gates responses until the wake phrase is heard and keeps a rolling pre-wake transcript buffer (configurable `gemini-wake-buffer-seconds`, default 60s) that can be flushed with an optional end wake word (`gemini-end-wake-word`) either directly to the model or into the composer (`gemini-end-wake-to-input`). Auto-pause state is read through a ref so changes apply without restarting.
- CLI settings include project-folder selection, notification suppression, and memory-tool suppression. The CLI process uses UTF-8 output and raw-Markdown response markers for the React renderer.
- Markdown is rendered by `gemini-live-app/src/Markdown.jsx`; tables scroll horizontally in message bubbles and `---` becomes a horizontal rule. Keep model output escaped as React text/elements.

## Composer behavior
`#message-input` is an uncontrolled textarea for responsive native typing; `inputDraftRef` is the authoritative current draft used by Send. If code adds text programmatically (voice end-wake capture or prompt-history recall), update both `inputDraftRef` and `draft` state so the rendered box and Send payload stay in sync. Resize on draft/mode changes. In mini mode the textarea scrolls internally (CSS max height `84px`) and Electron resizes the compact window as its content changes; the mini window is clamped to `88–260px` high and starts at `400×92px` with a `340×88px` minimum. Its placeholder uses `Ask <model>…`, with a trailing `(Tools)` model suffix removed.

