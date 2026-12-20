# MyPyGUI Developer Guide

MyPyGUI is a Windows PyQt6 status-bar utility. The Gemini Live conversation is a separate Vite + React desktop app packaged with Electron.

## Main components

- `mypygui_qt.py` — the main status-bar app; its Voice Input right-click menu selects Gemini Live and its mic click launches the desktop app.
- `gemini-live-app/src/` — React conversation UI, microphone capture, live audio visualization, and message display.
- `gemini-live-app/electron/` — Electron main process and secure preload bridge. The frameless window loads the built React UI and provides its custom close button.
- `gemini-live-app/server.js` — local Node WebSocket bridge to Gemini Live. It reads the local API configuration and keeps the key out of renderer code.
- `gemini_live_config.json` — local API key and model configuration; ignored by Git. Never commit or copy its key into documentation.

## Window frame and controls

The Windows app intentionally uses a frameless Electron window. Keep `frame: false` in `electron/main.cjs`; the UI owns the header, drag region, close button, and dark styling. Preserve the BrowserWindow reference and ensure buttons inside the draggable header use `-webkit-app-region: no-drag`.

## Run in development

From `gemini-live-app/`:

```powershell
npm install
npm run desktop
```

The dev launcher starts the local Gemini bridge and Vite only when they are not already healthy, then opens Electron. Vite serves the React source at `http://127.0.0.1:5173`; the bridge listens on `127.0.0.1:18765`.

## Build the Windows app

From `gemini-live-app/`:

```powershell
npm run build:app
```

The build produces the unpacked Electron application under `gemini-live-app/release/win-unpacked/`. Launch `Gemini Live.exe` from that folder and keep the adjacent runtime files together. The build script uses electron-builder's Windows directory target; the config also retains a portable artifact name/target setting, so verify the actual output when changing packaging options.

The MyPyGUI launcher prefers the packaged executable when it exists. Otherwise it starts the development workflow in a terminal.

## Configuration and security

`gemini_live_config.json` stores `api_key` and `model` outside the React renderer. `.gitignore` excludes it, along with `node_modules`, `dist`, Vite cache, and packaged releases. Do not expose the key through frontend source, logs, or Markdown files.

## Documentation

- [AI project context](md/AI_CONTEXT.md)
- [Feature specifications](md/FEATURES.md)
- [UI/UX notes](md/UI_UX.md)
- [Problems and fixes](md/PROBLEMS_AND_FIXES.md)
- [Recent project work](md/RECENT.md)
- [Older MyPyGUI history](recent.md)
