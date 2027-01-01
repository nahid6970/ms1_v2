# Statusbar Project

A dual-component Windows system utility combining:

1. **MyPyGUI** - PyQt6 status-bar application for system monitoring, git management, script control, and Komorebi window manager integration
2. **Gemini Live** - Electron/React desktop app for voice and text conversations with Google Gemini AI

## Quick Start

### MyPyGUI Status Bar
```powershell
# Run directly
python mypygui_qt.py

# Dependencies are auto-installed on first run via uv or pip
```

### Gemini Live Desktop App
```powershell
cd gemini-live-app

# Development
npm run dev           # Node bridge + Electron
npm run desktop       # Same as above

# Production build
npm run build:app     # Builds to release/win-unpacked/
```

## Documentation

- **[AI Context](md/core/AI_CONTEXT.md)** - Complete architecture reference (upload this ONE file to web AI agents)
- **[Architecture](md/core/ARCHITECTURE.md)** - System design and component interaction
- **[Features](md/core/FEATURES.md)** - Feature specifications and user guides
- **[UI/UX](md/core/UI_UX.md)** - Design patterns and interface guidelines

### History & Troubleshooting
- **[Recent Changes](md/changelog/RECENT.md)** - Latest development work
- **[Development History](md/changelog/DEV.md)** - Archived implementation log
- **[Problems & Fixes](md/incidents/PROBLEMS_AND_FIXES.md)** - Known issues and solutions

## Project Structure

```
statusbar/
├── mypygui_qt.py                 # PyQt6 status bar application
├── mypygui_config.json           # User configuration
├── gemini_live_config.json       # Gemini API credentials (gitignored)
│
├── gemini-live-app/              # Electron desktop app
│   ├── src/                      # React UI components
│   │   ├── main.jsx             # Main app component
│   │   ├── Markdown.jsx         # Markdown renderer
│   │   └── style.css            # Global styles
│   ├── electron/                # Electron process files
│   │   ├── main.cjs             # Main process
│   │   └── preload.cjs          # IPC bridge
│   ├── server.js                # WebSocket bridge to Gemini API
│   ├── index.html               # Entry point
│   └── release/                 # Built executables
│       └── win-unpacked/
│           └── Gemini Live.exe
│
└── md/                          # Documentation
    ├── core/                    # Current architecture & features
    ├── changelog/               # Development history
    └── incidents/               # Problems & solutions
```

## Key Features

### MyPyGUI Status Bar
- Real-time system monitoring (CPU, RAM, GPU, network, uptime)
- Git repository status with commit/push/pull controls
- Script process monitor with run/kill controls
- Komorebi window manager integration with auto-resize rules
- Voice input integration with transcription
- Rclone sync status monitoring

### Gemini Live Desktop
- Voice conversation with live audio streaming
- Text mode with Markdown formatting
- CLI mode with full tool execution
- Multiple model support (Gemini 4 Live, 3.8 Flash, etc.)
- Persistent conversation history
- Mini mode for compact window
- Wake word activation with buffer recovery

## Configuration

### API Setup
Create `gemini_live_config.json` (gitignored):
```json
{
  "api_key": "YOUR_GEMINI_API_KEY",
  "model": "gemini-4-live",
  "text_model": "gemini-3.5-flash-lite",
  "cli_proxy_url": "http://127.0.0.1:8765",
  "cli_api_password": "YOUR_PASSWORD",
  "cli_project_root": "C:\\path\\to\\project"
}
```

### Status Bar Configuration
Edit `mypygui_config.json` for:
- Git repositories to monitor
- Custom buttons and SVG icons
- Script monitor entries
- Komorebi auto-resize rules
- UI colors and fonts

## Build & Distribution

### Gemini Live Executable
```powershell
cd gemini-live-app
npm run build:app

# Output: release/win-unpacked/
# Distribute the entire folder (includes Node runtime & dependencies)
```

### Status Bar
No build needed - Python script runs directly with auto-dependency installation.

## Dependencies

### MyPyGUI
- Python 3.12+
- PyQt6, psutil, pyaudio, SpeechRecognition, pywin32, pynput, pyperclip
- Auto-installed via uv or pip on first run

### Gemini Live
- Node.js / npm
- See `gemini-live-app/package.json` for complete list

## Troubleshooting

See [md/incidents/PROBLEMS_AND_FIXES.md](md/incidents/PROBLEMS_AND_FIXES.md) for common issues and solutions.

## License

Internal project - no public license.
