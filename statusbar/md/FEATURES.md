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
- The CLI bridge sends tool activity and process failures to the UI. App-managed CLI tools handle basic system status and local time; other tasks run through the full CLI tool loop.
- Microphone modes: **Continuous**, **Pause after reply**, and **Wake with �Gemini.�** The chosen mode persists across launches. In Wake mode, Settings also provides an optional **End wake word**, a configurable **Pre-wake buffer (seconds)** (5–300s, default 60s), and a **Send end wake word to input field** toggle.

## Markdown rendering
`src/Markdown.jsx` renders headings, emphasis, lists, code, links, pipe tables, and horizontal rules as React elements. CLI app integration requests raw Markdown so terminal table formatting does not reach the renderer. Keep output escaped; do not use `dangerouslySetInnerHTML`.
