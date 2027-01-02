# AI Context - Complete Project Reference

**Upload ONLY this file to web-based AI agents for full project understanding.**

---

## Project Overview

**Statusbar** is a dual-component Windows system utility:
1. **MyPyGUI** (`mypygui_qt.py`) - PyQt6 status-bar for system monitoring, git management, script control, Komorebi integration
2. **Gemini Live** (`gemini-live-app/`) - Electron/React desktop app for AI conversations with voice, text, and CLI modes

---

## Tech Stack

| Component | Languages/Frameworks | Key Libraries |
|-----------|---------------------|---------------|
| MyPyGUI Status Bar | Python 3.12+ | PyQt6, psutil, pyaudio, SpeechRecognition, pywin32, pynput, pyperclip |
| Gemini Live Desktop | JavaScript (Node + React) | Electron 37, React 18, Vite, @google/genai, ws, react-markdown, katex |
| Bridge Server | Node.js | WebSocket (ws), HTTP server |
| Build System | npm scripts | electron-builder, Vite bundler |

---

## Project Structure

```
statusbar/
├── mypygui_qt.py                      # Main PyQt6 status bar application
├── mypygui_config.json                # User configuration (git repos, buttons, scripts, komorebi rules)
├── gemini_live_config.json            # Gemini API credentials (GITIGNORED)
├── .gitignore                         # Excludes credentials and build artifacts
├── dev.md                             # Legacy quick-start (points to md/ docs)
├── recent.md                          # Legacy history (migrated to md/changelog/)
│
├── gemini-live-app/                   # Electron desktop conversation app
│   ├── src/
│   │   ├── main.jsx                  # React root: UI, WebSocket, mic, chat, settings
│   │   ├── Markdown.jsx              # Markdown renderer (KaTeX, tables, code)
│   │   └── style.css                 # Global app styles
│   ├── electron/
│   │   ├── main.cjs                  # Electron main process (window, IPC, AppBar)
│   │   └── preload.cjs               # IPC bridge for renderer
│   ├── server.js                     # Node WebSocket bridge (port 18765)
│   ├── dev.js                        # Dev server startup script
│   ├── index.html                    # HTML entry point
│   ├── vite.config.js                # Vite bundler config (base: './')
│   ├── package.json                  # npm scripts & dependencies
│   ├── package-lock.json
│   ├── dist/                         # Vite build output (GITIGNORED)
│   ├── release/                      # electron-builder output (GITIGNORED)
│   │   └── win-unpacked/
│   │       └── Gemini Live.exe
│   └── DEBUG_INSTRUCTIONS.md         # CLI usage tracking debug notes
│
└── md/                                # Documentation
    ├── core/                         # Current truth
    │   ├── AI_CONTEXT.md            # ← THIS FILE (complete reference)
    │   ├── ARCHITECTURE.md          # System design
    │   ├── FEATURES.md              # Feature specs
    │   └── UI_UX.md                 # Design guidelines
    ├── changelog/                    # History
    │   ├── RECENT.md                # Latest work
    │   └── DEV.md                   # Archived development log
    └── incidents/                    # Troubleshooting
        └── PROBLEMS_AND_FIXES.md    # Known issues & solutions
```

---

## Feature → File Mapping

### MyPyGUI Status Bar Features

| Feature | Primary Files | Config Keys |
|---------|--------------|-------------|
| **Git Status & Controls** | `mypygui_qt.py`: `check_git_status()`, `git_sync()`, `_show_git_menu()`, `GitIconLabel` | `git_repos`, `branch_colors`, `git_status_colors`, `git_indicator_style`, `git_right_click`, `git_exclude_patterns` |
| **Script Monitor Panel** | `mypygui_qt.py`: `ScriptMonitorDialog`, `_find_matching_pids()`, `_run_script()`, `_kill_script()` | `monitored_scripts`, `script_args`, `script_runners`, `script_names` |
| **Komorebi Integration** | `mypygui_qt.py`: `KomorebiWidget`, `_komorebi_event_listener()`, `_komorebi_check_auto_resize()`, `_KomorebiAutoResizeDialog` | `komorebi_auto_resize_enabled`, `komorebi_resize_rules`, `komorebi_item_indent` |
| **System Monitoring** | `mypygui_qt.py`: `lb_cpu`, `lb_ram`, `ProcessPopup`, `NetPopup` | `proc_top_n` |
| **Voice Input** | `mypygui_qt.py`: `VoiceApp`, `VoiceThread`, `LanguageChoiceDialog` | (stored in separate voice_config.json) |
| **Custom Buttons** | `mypygui_qt.py`: `IconLabel`, `SvgInputDialog`, `_build_left()`, `_build_right()` | `buttons_left`, `buttons_right` |
| **Clock Overrides** | `mypygui_qt.py`: `_uptime_wheel()`, `_update_clock_tip()` | In-memory: `_clock_overrides`, `_clock_hour_scroll` |

### Gemini Live Desktop Features

| Feature | Primary Files | Storage |
|---------|--------------|---------|
| **Voice Mode** | `src/main.jsx`: mic capture, `handleAudioChunk()`, frequency bars | WebSocket to server.js |
| **Text Mode** | `src/main.jsx`: `sendTextModel()`, model selector | localStorage: `gemini-text-model` |
| **CLI Mode** | `src/main.jsx`: `sendCli()`, tool status display; `server.js`: `gemini_cli.py` spawn | %APPDATA%/Gemini Live/cli-sessions/*.json |
| **Markdown Rendering** | `src/Markdown.jsx`: react-markdown, remark-gfm/math, rehype-katex, `remarkBrTags` plugin | N/A |
| **Conversations** | `src/main.jsx`: ConversationsDialog, rename/delete | localStorage: `gemini-conversations`, `gemini-active-conversation-id` |
| **Mini Mode** | `src/main.jsx`: `setMiniMode()`, height sync; `electron/main.cjs`: `window:setMiniMode` IPC | localStorage: `gemini-mini-mode` |
| **Wake Word** | `src/main.jsx`: `wakeArmedRef`, pre-wake buffer | localStorage: `gemini-wake-word`, `gemini-end-wake-word`, `gemini-wake-buffer-seconds` |
| **Settings** | `src/main.jsx`: SettingsPanel, project picker, CLI option controls | gemini_live_config.json: `cli_project_root`, `cli_no_notify`, `cli_no_memory`, `cli_live_text_only` |

---

## Entry Points

### MyPyGUI Status Bar
- **Launch**: `python mypygui_qt.py`
- **Main Class**: `MyPyGUI(QMainWindow)` at line ~1200
- **Initialization Flow**:
  1. `ensure_dependencies()` → auto-install missing packages
  2. `load_config()` → read mypygui_config.json
  3. `__init__()` → setup UI, timers, threads
  4. `_build_left()` / `_build_right()` → create status bar widgets
  5. Start background threads: `check_git_status()`, `check_komorebi_status()`, `_komorebi_event_listener()`

### Gemini Live Desktop
- **Launch Dev**: `npm run dev` → spawns server.js + Electron
- **Launch Packaged**: `release/win-unpacked/Gemini Live.exe`
- **Entry Flow**:
  1. `electron/main.cjs`: `app.whenReady()` → spawn server.js bridge (packaged), create BrowserWindow
  2. Load `dist/index.html` (packaged) or `http://127.0.0.1:5173` (dev)
  3. `src/main.jsx`: `<StrictMode>` → `<App />` → WebSocket connect to ws://127.0.0.1:18765/live
  4. Bridge reads `gemini_live_config.json` → `GoogleGenAI.live.connect()`

### WebSocket Bridge
- **File**: `gemini-live-app/server.js`
- **Port**: 18765 (HTTP health check: `/health`)
- **WebSocket Path**: `/live`
- **Message Types**:
  - `audio` → send PCM to Gemini Live session
  - `text` → send text to Live session
  - `textModel` → generate with text model
  - `cliModel` → spawn gemini_cli.py with tools
  - `setPersona` → update system instruction
  - `setCliOptions` / `setCliProjectRoot` → update config
  - `deleteCliSession` → remove saved transcript

---

## Diagnostic Commands

### MyPyGUI
```powershell
# Check running processes
Get-Process python | Where-Object { $_.MainWindowTitle -match "mypygui" }

# View logs
Get-Content "C:\@delta\output\mypygui\mypygui_log.log" -Tail 50

# Check config syntax
Get-Content mypygui_config.json | ConvertFrom-Json | Out-Null

# Test komorebi event pipe (requires pywin32)
python -c "import win32pipe, win32file; print('pywin32 OK')"

# List monitored scripts
(Get-Content mypygui_config.json | ConvertFrom-Json).monitored_scripts
```

### Gemini Live
```powershell
# Check bridge health
Invoke-WebRequest http://127.0.0.1:18765/health

# Test WebSocket connection
node -e "const ws = require('ws'); const c = new ws.WebSocket('ws://127.0.0.1:18765/live'); c.on('open', () => console.log('OK'))"

# View CLI session transcripts
Get-ChildItem "$env:APPDATA\Gemini Live\cli-sessions"

# Check Vite dev server
curl http://127.0.0.1:5173

# Rebuild app
cd gemini-live-app
npm run build:web    # Vite bundle to dist/
npm run build:app    # Electron package to release/

# View package.json scripts
Get-Content gemini-live-app\package.json | ConvertFrom-Json | Select-Object -ExpandProperty scripts
```

### Git Integration
```powershell
# Verify git porcelain format
git -c gc.auto=0 --no-optional-locks status --porcelain=v1 -b

# Test exclude pattern matching
git diff --cached --name-only | Where-Object { $_ -match '\.json$' }

# Check branch colors
(Get-Content mypygui_config.json | ConvertFrom-Json).branch_colors
```

### Komorebi Integration
```powershell
# Check komorebi state
komorebic state

# Test event subscription (blocks until event)
komorebic subscribe mypygui-test

# View workspace rules
Get-Content ~\komorebi.json | ConvertFrom-Json | Select-Object -ExpandProperty workspace_rules

# List saved resize layouts
Get-ChildItem komorebi_resizes\
```

---

## 'Where Is?' Quick Reference

| What are you looking for? | File | Line/Function | Notes |
|---------------------------|------|---------------|-------|
| Status bar main loop | mypygui_qt.py | `MyPyGUI.__init__()` ~1250 | Creates timers, starts threads |
| Git status polling | mypygui_qt.py | `check_git_status()` ~1700 | Background thread, 1s interval |
| Git commit & push | mypygui_qt.py | `git_sync()` ~1850 | Embedded PowerShell gitter function |
| Script monitor panel | mypygui_qt.py | `ScriptMonitorDialog` ~950 | Table with status/actions |
| Script process matching | mypygui_qt.py | `_find_matching_pids()` ~900 | psutil enumeration with args |
| Komorebi event listener | mypygui_qt.py | `_komorebi_event_listener()` ~600 | Named pipe subscription thread |
| Komorebi auto-resize rules | mypygui_qt.py | `_KomorebiAutoResizeDialog` ~450 | Rules dialog, `_komorebi_check_auto_resize()` ~550 |
| Voice input integration | mypygui_qt.py | `VoiceApp`, `VoiceThread` ~100 | SpeechRecognition, PyAudio |
| Gemini Live React UI | gemini-live-app/src/main.jsx | `App()` ~100 | Main component |
| WebSocket message handler | gemini-live-app/src/main.jsx | `useEffect(() => { if (!ws) return; ws.onmessage = ...` ~300 | Bridge protocol |
| Microphone capture | gemini-live-app/src/main.jsx | `handleAudioChunk()` ~700 | PCM 16kHz encoding |
| Markdown rendering | gemini-live-app/src/Markdown.jsx | `Markdown()` ~50 | react-markdown pipeline |
| CLI process spawn | gemini-live-app/server.js | `message.type === 'cliModel'` ~350 | spawn gemini_cli.py |
| Electron window setup | gemini-live-app/electron/main.cjs | `createWindow()` ~30 | Frameless, resizable, AppBar |
| IPC handlers | gemini-live-app/electron/main.cjs | `ipcMain.on/handle` ~60 | close, mini-mode, always-on-top |
| Vite config | gemini-live-app/vite.config.js | | base: './' for packaged assets |
| Build script | gemini-live-app/package.json | scripts.build:app | Vite + electron-builder |

---

## Critical Invariants

### Security & Credentials
- **NEVER commit** `gemini_live_config.json` (contains API key)
- API key is read server-side only in `server.js` and `electron/main.cjs`
- Bridge binds to `127.0.0.1` (localhost only)
- CLI password stored in config, passed via `--password` arg

### File Formats
- **mypygui_config.json**: 4-space indent, UTF-8, CRLF line endings
- **komorebi.json**: Preserve user's indent/newline style on write
- **CLI transcripts**: JSON with `conversation` array in `%APPDATA%/Gemini Live/cli-sessions/`

### Audio
- Microphone: Mono PCM, 16kHz, 16-bit, sent as base64
- Gemini Live output: PCM 24kHz (model-dependent)
- Keep audio processing in background to avoid UI lag

### UI & Window Management
- Status bar uses Windows AppBar API (`SHAppBarMessage`) to reserve top screen space
- Gemini Live window is frameless (`frame: false`) with custom close button
- Draggable header must exclude interactive controls (`-webkit-app-region: no-drag`)
- Mini mode window size: `400×92px` default, `340×88px` minimum, height clamped `88–260px`

### React Rendering
- Composer textarea is **uncontrolled** (`inputDraftRef`) for typing performance
- Auto-scroll uses `requestAnimationFrame` after KaTeX/table reflow
- Markdown uses `dangerouslySetInnerHTML: false` (all content escaped)

### Komorebi Integration
- Event pipe requires pywin32 (`win32pipe`, `win32file`)
- Pipe must be **synchronous** (no `FILE_FLAG_OVERLAPPED`) for `PeekNamedPipe`
- Auto-resize rules stored in `mypygui_config.json`, applied on focus events
- Workspace rules written to `~/komorebi.json`, require `komorebic reload-configuration`

### Git Operations
- Always use `-c gc.auto=0 --no-optional-locks` to prevent background tasks
- Use `timeout=3s` on status checks to prevent hanging
- Exclude patterns support both glob (`*.json`) and exact filename matching
- Branch ahead/behind counts parsed from porcelain `# branch.ab` header

---

## Common Gotchas

### MyPyGUI
1. **Git background processes accumulate**: Use `-c gc.auto=0 --no-optional-locks` and `timeout=3s` on all git commands
2. **Komorebi error 230 (pipe invalid)**: Pipe must be synchronous, not overlapped
3. **Script monitor misses processes**: Check that `script_args` matches actual command line
4. **Voice input crashes**: Ensure PyAudio and SpeechRecognition installed, mic permission granted
5. **Clock scroll doesn't reset**: `_clock_hour_scroll` is in-memory, separate from `_clock_overrides`

### Gemini Live
1. **Blank window after build**: Check Vite `base: './'` and BrowserWindow reference retained
2. **Bridge unavailable**: Port 18765 occupied or server.js not spawned in packaged mode
3. **Typing lag**: Composer must be uncontrolled (`inputDraftRef`), not React state on every keystroke
4. **Auto-scroll stops**: Check `shouldAutoScrollRef` logic and `requestAnimationFrame` timing
5. **Markdown breaks**: Escape `\$` in math before `remark-math`, use `remarkBrTags` for `<br>` tags
6. **Wake mode bypassed**: `wakeArmedRef` must start as `micMode !== 'wake'`, not `true`
7. **Mini mode content clipped**: Recalculate height after draft/status changes, clamp `88–260px`

### Build & Deploy
1. **Close app before rebuild**: Release files locked if `Gemini Live.exe` running
2. **Missing dependencies**: `npm install` required after fresh clone
3. **Wrong Node version**: Electron 37 requires Node.js 18+
4. **Packaged app can't find server.js**: Check `electron/main.cjs` path resolution in `isPackaged` branch

---

## Data Flow Diagrams

### MyPyGUI Git Status Flow
```
User clicks repo label
  → _show_git_menu() (if git_right_click == 'Context Menu')
    → git_sync() for Commit&Push
      → Embedded PowerShell script (_GIT_SYNC_PS)
        → git add ., restore --staged for excludes, commit -m, pull --rebase, push
  → check_git_status() background thread (1s poll)
    → git status --porcelain=v1 -b (with -c gc.auto=0, timeout=3s)
    → Parse branch.ab, filter exclude patterns
    → Update GitIconLabel color, tooltip
```

### Gemini Live Voice Flow
```
User clicks mic button
  → setupMicrophone()
    → navigator.mediaDevices.getUserMedia({ audio })
      → handleAudioChunk() every ~100ms
        → Encode PCM 16kHz base64
        → ws.send({ type: 'audio', data })
          → server.js: session.sendRealtimeInput({ audio })
            → Gemini Live API
              → Server receives audio chunks
                → ws.send({ type: 'audio', data: base64 })
                  → Decode, playAudioChunk()
                    → Web Audio API playback
```

### Gemini Live CLI Flow
```
User types message in CLI mode, clicks Send
  → sendCli()
    → ws.send({ type: 'cliModel', model, messages, attachments })
      → server.js: spawn('python', ['gemini_cli.py', ...])
        → CLI runs tools, reads/writes transcript
        → stdout: __APP_RESPONSE_BEGIN__ ... __APP_RESPONSE_END__
          → ws.send({ type: 'textReply', text })
            → Append to messages[]
              → Markdown.jsx renders response
```

### Komorebi Auto-Resize Flow
```
Komorebi window focus/move event
  → Named pipe: komorebic subscribe mypygui-*
    → _komorebi_event_listener() receives event line
      → Parse JSON with embedded state
        → _komorebi_queue.put(snapshot)
          → _drain_komorebi_queue() (100ms timer)
            → _komorebi_check_auto_resize(state)
              → Match focused window against rules
                → Move: komorebic move-to-named-workspace
                → Resize: komorebic load-resize <file>
                  → Update active rules tracking (1.5s debounce)
```

---

## Workflow Examples

### How to Add a New Git Repository
1. Open `mypygui_config.json`
2. Add entry to `git_repos` array:
   ```json
   {
     "name": "my-repo",
     "path": "C:/path/to/repo",
     "label": "repo"
   }
   ```
3. Restart MyPyGUI or reload config via Settings

### How to Monitor a New Script
1. Right-click script monitor icon → **Manage Scripts**
2. Click **Add Entry**
3. Choose script file, set display name, optional arguments, runner
4. Click **Save**
5. Script appears in monitor table with green/red status dot

### How to Create Komorebi Auto-Resize Rule
1. Click Komorebi layout label → **Window Rules...**
2. Click **Add Rule**
3. Click **Pick Window...**, click target window
4. Choose Exe/Title/Class, matching strategy
5. (Optional) Set target WORKSPACE and Follow toggle
6. Click **Save Current Layout** to capture window proportions
7. Enable rule checkbox → Click **Save**

### How to Add a New Conversation Mode
1. Edit `gemini-live-app/src/main.jsx`:
   - Add mode to `mode` state enum
   - Add model selector UI in header
   - Add send handler in `send()` function
2. Edit `gemini-live-app/server.js`:
   - Add new `message.type` case in `client.on('message')`
   - Implement backend logic (spawn process, call API, etc.)
3. Update `md/core/FEATURES.md` and `md/core/AI_CONTEXT.md`
4. Rebuild: `npm run build:app`

### How to Debug a Feature
1. **Check logs**:
   - MyPyGUI: `C:\@delta\output\mypygui\mypygui_log.log`
   - Gemini Live: Console in DevTools (F12 in dev mode)
   - Bridge: `node server.js` output (dev mode)
2. **Test in isolation**:
   - MyPyGUI features: Run `python mypygui_qt.py` directly, watch log
   - React UI: `npm run vite` → test at `http://127.0.0.1:5173`
   - Bridge: `node server.js` → test with WebSocket client
3. **Use diagnostic commands** (see section above)
4. **Check PROBLEMS_AND_FIXES.md** for known issues

---

## Deployment Checklist

### MyPyGUI
- [ ] Test on fresh Python install with no packages
- [ ] Verify `ensure_dependencies()` installs everything
- [ ] Check `mypygui_config.json` paths are absolute or expandable
- [ ] Test git operations don't leave orphan processes
- [ ] Confirm komorebi event pipe stable across reboots

### Gemini Live
- [ ] Close running `Gemini Live.exe` before build
- [ ] Run `npm run build:web` → verify dist/ output
- [ ] Run `npm run build:app` → verify release/win-unpacked/
- [ ] Test packaged app loads correctly (not blank window)
- [ ] Verify bridge spawns and connects in packaged mode
- [ ] Confirm API key not in bundle (check dist/assets/*.js)
- [ ] Test all three modes (Voice, Text, CLI) in packaged app
- [ ] Verify mini mode window sizing and responsiveness
- [ ] Check Markdown rendering (tables, code, math)
- [ ] Test conversation save/load/rename/delete

---

## Quick Reference: Key Config Values

### mypygui_config.json
```json
{
  "git_repos": [...],                    // Git repository definitions
  "git_status_colors": {...},            // Color codes for git states
  "git_right_click": "Context Menu",     // or "Lazygit"
  "git_exclude_patterns": [],            // Files to hide from git status
  "monitored_scripts": [...],            // Scripts to monitor
  "script_args": {},                     // Per-script command-line args
  "script_runners": {},                  // Per-script interpreter/runner
  "script_names": {},                    // Per-script display names
  "komorebi_auto_resize_enabled": true,
  "komorebi_resize_rules": [...],        // Auto-resize/move rules
  "proc_top_n": 8,                       // Process popup row count
  "buttons_left": [...],                 // Custom status bar buttons
  "buttons_right": [...]
}
```

### gemini_live_config.json (GITIGNORED)
```json
{
  "api_key": "YOUR_KEY",
  "model": "gemini-4-live",
  "text_model": "gemini-3.5-flash-lite",
  "cli_proxy_url": "http://127.0.0.1:8765",
  "cli_api_password": "YOUR_PASSWORD",
  "cli_project_root": "C:\\path",
  "cli_no_notify": true,
  "cli_no_memory": false
}
```

### localStorage (Gemini Live UI)
```
gemini-text-model              // Selected text model ID
gemini-mic-mode                // 'continuous' | 'pause' | 'wake'
gemini-wake-word               // Custom wake phrase
gemini-end-wake-word           // Optional end wake phrase
gemini-wake-buffer-seconds     // Pre-wake transcript buffer (5-300)
gemini-end-wake-to-input       // true = stage to composer, false = auto-send
gemini-mini-mode               // true/false
gemini-conversations           // Array of conversation objects
gemini-active-conversation-id  // UUID of current conversation
gemini-conversation-font       // Selected font family
```

---

## Version & Compatibility

| Component | Version | Notes |
|-----------|---------|-------|
| Python | 3.12+ | MyPyGUI requires walrus operator, annotations |
| Node.js | 18+ | Electron 37 requires Node 18+ |
| Electron | 37.2.0 | Packaged executable embeds Chromium 130 |
| PyQt6 | Latest | Auto-installed via uv/pip |
| Windows | 10/11 | AppBar API, named pipes, pywin32 |
| Komorebi | 0.1.41+ | Requires `subscribe` command support |

---

**End of AI Context. Upload this file ONLY to web-based AI agents for complete project understanding.**
