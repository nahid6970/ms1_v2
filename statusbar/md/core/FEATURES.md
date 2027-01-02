# Feature Specifications

## Gemini Live desktop conversation
**Status:** ✅ Implemented; API use requires valid local credentials, network, and a working microphone.

**Description:** Shared English/Bangla-capable conversation, live mic audio and model playback, text composer, transcript, frequency-reactive mic indicator, frameless resizable app window.

**Implementation:** React/Vite in `gemini-live-app/src/`; Electron host/preload in `electron/`; local Gemini API bridge in `server.js`.

**Usage:** Right-click MyPyGUI Voice Input → choose Gemini Live → click voice icon. App launches packaged `release/win-unpacked/Gemini Live.exe` when available. Mic starts when Live connects. Send typed messages with Enter or the send icon.

**Build:** From `gemini-live-app/`, run `npm install`, then `npm run build:app`. Output is `release/win-unpacked/`; distribute the entire folder.

**Dependencies:** Node.js/npm, React, Vite, Electron, `@google/genai`, `ws`, API key/model config, microphone permission.

## MyPyGUI status-bar utilities
**Status:** Existing project functionality. Main code is `mypygui_qt.py`; settings/config and long-form history are in the project root.

### Script monitor
- The control panel shows a running/stopped summary and a six-column table for status, display name, script path, argument indicator, runner, and actions. Status is shown with a green/red dot whose tooltip gives running PIDs or the stopped state. The fixed-width status and action columns keep the centered, icon-only Run/Rerun, Kill, and Edit buttons compact; button tooltips identify each action. The dialog sizes itself on first population and preserves its size across status refreshes. Optional per-script display names are saved in `script_names` in the local config and appear in the status-bar summary; unset names fall back to the script path and arguments.
- Use **Edit** to set a display name, change the script path, update command-line arguments, and choose or enter a runner. The path browser accepts common scripts and executables; saving an empty path is blocked. Editing a path updates the monitored entry and its name, arguments, and runner settings.
- Arguments are saved in `script_args` and passed by both individual **Run/Rerun** actions and **Run all stopped**. The table uses an icon to indicate whether arguments are configured; hover to read the argument text.
- Running status checks the configured script target and arguments, so separate invocations of the same script can be tracked. Matching process IDs are collected for each monitored entry.
- Each row has **Run** or **Rerun**, **Kill**, and **Edit** actions. Kill is enabled when matching processes are running, targets the matched PIDs, requests graceful termination, then force-kills processes that remain after a short wait. The table refreshes after a kill attempt.
- **Refresh Status** rechecks process state, and **Run All Stopped** launches entries not currently detected as running.
- On Windows, Python runners open a visible console; `pythonw` starts without one. Direct Python launches avoid shell mediation so the console settings apply.

### Komorebi Window Rules (Auto-Resize & Auto-Move)
- The Komorebi **Layout** menu (`KomorebiWidget._show_layout_menu`) includes a global **Auto Window Rules** toggle and a **Window Rules...** manager (`_KomorebiAutoResizeDialog`).
- Rules match windows on the focused workspace by **Title**, **Exe**, or **Class** using **Contains**, **Equals**, **StartsWith**, **EndsWith**, or **Regex** (case-insensitive), and can each be enabled/disabled independently.
- Each rule can optionally specify a target **WORKSPACE** (`I`, `II`, `III`, etc.) and **Follow** toggle: when a matching focused window is on a different workspace, it runs `komorebic move-to-named-workspace` (follow) or `komorebic send-to-named-workspace` (background).
- On Komorebi state events (`_komorebi_handle_event_line` → `_komorebi_check_auto_resize`), newly matched enabled rules run `komorebic load-resize <file>` (or `komorebic quick-load-resize` when no file or target workspace is set), with per-workspace active-state tracking and a 1.5s debounce so dynamic title updates do not repeatedly re-trigger.
- Supports **Pick Window...** (click/timeout capture) and **Save Current Layout** (`komorebic save-resize` into `komorebi_resizes/`).

## Recent status-bar features (through `caa85d7`)
- Voice Input menu launches Gemini Live; stale voice callback closures were fixed, typing lag was reduced, and duplicate/dead Python UI code was removed.
- Gemini Live supports Voice, Text, and CLI modes, independent model selectors, persistent conversations with rename/delete, retry/regenerate and edit/resend, prompt history, mini mode, and model labels on assistant replies.
- Composer supports staged end-wake transcripts, multiline input, and responsive typing. Wake mode has configurable custom/start/end wake phrases and a rolling pre-wake buffer.
- The Gemini Live desktop window includes a compact mini mode and supports live conversation, text responses, and Gemini CLI integration.
- Mini mode opens at `400×92px` (minimum `340×88px`) and resizes with composer/status content within an `88–260px` height range. Its compact controls remain aligned, long drafts scroll within the textarea, and the prompt reads `Ask <model>…` without a trailing `(Tools)` suffix.
- Markdown supports tables, code, links, lists, horizontal rules, and LaTeX math, including escaped currency signs inside math.

## Conversation modes and Markdown
- Header mode switch: **Voice** keeps Gemini Live speech input and spoken Live responses. **Text** keeps the Gemini Live mic/transcription active, then routes recognized speech or typed input to the configured text model for a written answer.
- Settings stores the selected text model in `localStorage` (`gemini-text-model`). Supported choices: `gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-3.1-flash-lite`, and `gemini-3.8-flash`.
- `gemini-live-app/server.js` handles `textModel` WebSocket messages with recent conversation history and the API key from `gemini_live_config.json`; model IDs are validated.
- `src/Markdown.jsx` renders headings, emphasis, lists, code, links, tables, and horizontal rules. Keep output as React elements; do not use `dangerouslySetInnerHTML`.


## Conversation modes, models, and microphone behavior
- **Voice** uses the selected voice-capable Gemini Live model. **Text** uses the selected Gemini text model. **CLI** runs the local Gemini CLI with its tool loop and persistent conversation transcript. The last selected mode is restored on startup.
- Voice, Text, and CLI model selectors are independent. Text models use the app catalog; CLI models are read from `Gemini_CLI/model_prefs.json` (`model_usage_counts`, sorted by usage descending) with `Gemini_CLI/pi/models.json` as fallback; Live voice models include Gemini 4 Live, Gemini 3.8 Live, and Gemini 2.5 Flash Native Audio.
- CLI mode stores its transcript in `%APPDATA%/Gemini Live/cli-session.json`, passes only the latest user turn into the resumed CLI session, and preserves tool exchanges. Its project folder is configurable from Settings.
- CLI Settings can suppress CLI desktop notifications and memory tools. The CLI also supports app integration flags `--raw-output`, `--no-notify`, and `--no-memory`.
- CLI Settings includes **Live models: text-only mode**. Its value is persisted as `cli_live_text_only` in `gemini_live_config.json`; the server passes `--live-text-only` only when the selected CLI model starts with `live:`.
- The CLI bridge sends tool activity and process failures to the UI. App-managed CLI tools handle basic system status and local time; other tasks run through the full CLI tool loop.
- Microphone modes: **Continuous**, **Pause after reply**, and **Wake with �Gemini.�** The chosen mode persists across launches. In Wake mode, Settings also provides an optional **End wake word**, a configurable **Pre-wake buffer (seconds)** (5–300s, default 60s), and a **Send end wake word to input field** toggle.

## Markdown rendering
`src/Markdown.jsx` renders headings, emphasis, lists, code, links, pipe tables, and horizontal rules as React elements. CLI app integration requests raw Markdown so terminal table formatting does not reach the renderer. Keep output escaped; do not use `dangerouslySetInnerHTML`.
