# Architecture

## System Overview

The Statusbar project consists of two independent but integrated applications:

1. **MyPyGUI** - Native Windows status bar (always-on-top PyQt6 application)
2. **Gemini Live** - Electron desktop app for AI conversations

They communicate through:
- File-based configuration (`gemini_live_config.json`)
- Process spawning (MyPyGUI launches Gemini Live executable)
- No direct IPC between the two main processes

## Component Architecture

### MyPyGUI Status Bar

```
┌─────────────────────────────────────────────────────────────┐
│                    mypygui_qt.py                            │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              QMainWindow (MyPyGUI)                   │  │
│  │  ┌────────────────────────────────────────────────┐  │  │
│  │  │  Status Bar Layout (QHBoxLayout)               │  │  │
│  │  │  ┌──────────┬──────────┬──────────┬─────────┐  │  │  │
│  │  │  │ Buttons  │   Git    │ Komorebi │ System  │  │  │  │
│  │  │  │  Left    │  Labels  │  Widget  │ Monitor │  │  │  │
│  │  │  └──────────┴──────────┴──────────┴─────────┘  │  │  │
│  │  └────────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  Background Threads:                                        │
│  • check_git_status() → 1s poll → _git_queue               │
│  • check_komorebi_status() → 2s poll → _komorebi_queue     │
│  • _komorebi_event_listener() → named pipe subscriber      │
│                                                             │
│  GUI Timers (QTimer):                                       │
│  • _drain_git_queue() → 300ms → update GitIconLabel        │
│  • _drain_komorebi_queue() → 100ms → update KomorebiWidget │
│  • _update_system_monitor() → 1s → CPU/RAM/Net labels      │
│                                                             │
│  Dialog Windows:                                            │
│  • ScriptMonitorDialog - Script process control            │
│  • SettingsDialog - Configuration editor                   │
│  • _KomorebiAutoResizeDialog - Window rules manager        │
│  • ProcessPopup / NetPopup - Hover detail panels           │
└─────────────────────────────────────────────────────────────┘
         │                                      ▲
         │ spawn()                              │ reads
         ▼                                      │
┌────────────────────┐              ┌───────────────────────┐
│ Gemini Live.exe    │              │ mypygui_config.json   │
└────────────────────┘              │ (git repos, buttons,  │
                                    │  scripts, rules, etc) │
                                    └───────────────────────┘
```

### Gemini Live Desktop App

```
┌───────────────────────────────────────────────────────────────┐
│                    Gemini Live.exe                            │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │              Electron Main Process                      │  │
│  │              (electron/main.cjs)                        │  │
│  │  • Create frameless BrowserWindow                       │  │
│  │  • Register Windows AppBar (optional)                   │  │
│  │  • Spawn server.js bridge (packaged mode)              │  │
│  │  • IPC handlers: close, mini-mode, always-on-top       │  │
│  └─────────────────────────────────────────────────────────┘  │
│              │                                    ▲             │
│              │ creates                            │ IPC         │
│              ▼                                    │             │
│  ┌─────────────────────────────────────────────────────────┐  │
│  │          Renderer Process (Chromium)                    │  │
│  │          React App (src/main.jsx)                       │  │
│  │  ┌───────────────────────────────────────────────────┐  │  │
│  │  │  UI Components:                                   │  │  │
│  │  │  • Header (mode switch, model selector, settings) │  │  │
│  │  │  • Chat Messages (bubbles, streaming, markdown)   │  │  │
│  │  │  • Tool Status (pinned above composer)            │  │  │
│  │  │  • Composer (textarea, send, mic button)          │  │  │
│  │  │  • Settings Panel (project picker, toggles)       │  │  │
│  │  │  • Conversations Dialog (save/load/rename)        │  │  │
│  │  └───────────────────────────────────────────────────┘  │  │
│  │              │                                            │  │
│  │              │ WebSocket                                  │  │
│  │              ▼                                            │  │
│  └─────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────┘
                 │
                 │ ws://127.0.0.1:18765/live
                 ▼
┌─────────────────────────────────────────────────────────────┐
│                    Node Bridge Process                       │
│                    (server.js)                              │
│  • HTTP server (health check)                               │
│  • WebSocket server (/live endpoint)                        │
│  • Gemini API client (@google/genai)                        │
│  • CLI process spawner (gemini_cli.py)                      │
│  • Message routing:                                         │
│    - audio → Gemini Live session                            │
│    - text → Gemini Live session (text input)                │
│    - textModel → GoogleGenAI.generateContent()              │
│    - cliModel → spawn Python CLI with tools                 │
└─────────────────────────────────────────────────────────────┘
         │                           │
         │ HTTPS                     │ spawn()
         ▼                           ▼
┌──────────────────┐    ┌────────────────────────────┐
│ Gemini API       │    │ gemini_cli.py              │
│ (Live/Text)      │    │ (--save-transcript, etc)   │
└──────────────────┘    └────────────────────────────┘
                                  │
                                  │ reads/writes
                                  ▼
                        ┌────────────────────────────┐
                        │ %APPDATA%/Gemini Live/     │
                        │   cli-sessions/*.json      │
                        └────────────────────────────┘
```

## Data Flow Patterns

### Git Status Updates (MyPyGUI)

```
Background Thread              GUI Thread
────────────────────          ────────────────────
┌──────────────────┐          ┌──────────────────┐
│ check_git_status │          │ _drain_git_queue │
│   (1s poll)      │          │   (300ms timer)  │
└────────┬─────────┘          └────────▲─────────┘
         │                              │
         │ for each repo:               │
         │   git status --porcelain     │
         │   parse branch.ab            │
         │   filter excludes            │
         │                              │
         ├─ queue.put(snapshot) ────────┤
         │                              │
         │                              │
         │                              ├─ queue.get_nowait()
         │                              │  update label colors
         │                              │  update tooltips
         │                              │
         └─ time.sleep(1) ──────────────┘
```

### Komorebi Event-Driven Updates

```
Named Pipe Thread          Event Processing         GUI Thread
─────────────────         ─────────────────        ────────────────
┌──────────────┐         ┌──────────────┐        ┌────────────────┐
│ _komorebi_   │         │ _komorebi_   │        │ _drain_        │
│ event_       │         │ queue        │        │ komorebi_queue │
│ listener()   │         │              │        │   (100ms)      │
└──────┬───────┘         └──────▲───────┘        └────────▲───────┘
       │                        │                         │
       │ komorebic subscribe    │                         │
       │ read pipe              │                         │
       │ parse JSON state       │                         │
       │                        │                         │
       ├─ _komorebi_queue.put() ┤                         │
       │                        │                         │
       │                        │                         │
       │                        │                         ├─ get newest
       │                        │                         │  apply_state()
       │                        │                         │  check auto-resize
       │                        │                         │
       └─ loop ─────────────────┴─────────────────────────┘
```

### Gemini Live Voice Flow

```
Renderer (React)         WebSocket Bridge         Gemini API
────────────────        ─────────────────        ───────────────
┌──────────────┐       ┌──────────────┐        ┌──────────────┐
│ Microphone   │       │ server.js    │        │ Gemini Live  │
│ Web Audio    │       │              │        │              │
└──────┬───────┘       └──────▲───────┘        └──────▲───────┘
       │                      │                       │
       │ getUserMedia()       │                       │
       │ AudioContext         │                       │
       │ ScriptProcessor      │                       │
       │                      │                       │
       ├─ PCM 16kHz ──────────┤                       │
       │  base64 chunks       │                       │
       │  ws.send({audio})    │                       │
       │                      │                       │
       │                      ├─ session.send        ─┤
       │                      │  RealtimeInput({audio})│
       │                      │                       │
       │                      │                       │
       │                      │                       ├─ process
       │                      │                       │  transcribe
       │                      │                       │  generate
       │                      │                       │
       │                      │◄─ onmessage callback ─┤
       │                      │   {audio, transcript} │
       │                      │                       │
       │◄─ ws.onmessage ──────┤                       │
       │   {type: 'audio',    │                       │
       │    data: base64}     │                       │
       │                      │                       │
       ├─ decode PCM          │                       │
       │  AudioContext.play() │                       │
       │                      │                       │
       └──────────────────────┴───────────────────────┘
```

### CLI Mode Tool Execution

```
React UI              Bridge Server           CLI Process
────────              ─────────────           ───────────
┌──────────┐         ┌──────────┐           ┌──────────┐
│ sendCli()│         │ spawn()  │           │ gemini_  │
│          │         │          │           │ cli.py   │
└────┬─────┘         └────▲─────┘           └────▲─────┘
     │                    │                      │
     │ ws.send({          │                      │
     │  type: 'cliModel', │                      │
     │  model, messages}) │                      │
     │                    │                      │
     ├────────────────────┤                      │
     │                    │                      │
     │                    ├─ spawn('python',     │
     │                    │  ['gemini_cli.py',   │
     │                    │   '--save-transcript',│
     │                    │   sessionPath, ...]) ─┤
     │                    │                      │
     │                    │                      ├─ load transcript
     │                    │                      │  execute tools
     │                    │                      │  generate response
     │                    │                      │
     │                    │◄─ stdout ────────────┤
     │                    │  __APP_RESPONSE_     │
     │                    │  BEGIN__...END__     │
     │                    │                      │
     │                    ├─ parse output        │
     │                    │  ws.send({           │
     │                    │   type: 'textReply'})│
     │                    │                      │
     │◄───────────────────┤                      │
     │  render markdown   │                      │
     │                    │                      │
     └────────────────────┴──────────────────────┘
```

## Threading & Concurrency

### MyPyGUI

| Thread/Timer | Purpose | Interval | Queue |
|--------------|---------|----------|-------|
| Main GUI | PyQt event loop, user interactions | N/A | Main thread |
| `check_git_status()` | Poll git repos, parse status | 1s | `_git_queue` |
| `check_komorebi_status()` | Fallback polling if no events | 2s | `_komorebi_queue` |
| `_komorebi_event_listener()` | Named pipe subscription | Blocking | `_komorebi_queue` |
| `_drain_git_queue()` QTimer | Apply git snapshots to UI | 300ms | Reads `_git_queue` |
| `_drain_komorebi_queue()` QTimer | Apply komorebi snapshots to UI | 100ms | Reads `_komorebi_queue` |
| `_update_system_monitor()` QTimer | Update CPU/RAM/Net labels | 1s | N/A |

**Thread Safety:**
- Background threads NEVER directly modify Qt widgets
- All UI updates go through QTimer handlers on main thread
- Queues (`Queue.Queue`) are thread-safe
- `_komorebi_queue` uses timestamped items to prevent stale updates

### Gemini Live

| Process/Thread | Purpose | Communication |
|----------------|---------|---------------|
| Main (Electron) | Window management, IPC, spawn bridge | IPC to renderer |
| Renderer (Chromium) | React UI, WebSocket client | WebSocket to bridge |
| Bridge (Node) | WebSocket server, API client, CLI spawner | WebSocket to renderer, HTTPS to API |
| CLI (Python) | Tool execution, file ops | stdin/stdout with bridge |

**Async Patterns:**
- React: `useState`, `useEffect`, `useRef` for UI state
- WebSocket: Event-driven message passing
- Bridge: Async/await for API calls, child_process for CLI
- No shared memory between processes

## Configuration Architecture

### mypygui_config.json

```json
{
  "git_repos": [          // Array of git repo definitions
    {
      "name": "...",
      "path": "...",
      "label": "..."
    }
  ],
  "monitored_scripts": [], // Scripts to monitor
  "script_args": {},       // Per-script command args
  "script_runners": {},    // Per-script interpreters
  "script_names": {},      // Per-script display names
  "buttons_left": [],      // Custom buttons
  "buttons_right": [],
  "komorebi_resize_rules": [], // Auto-resize/move rules
  "komorebi_auto_resize_enabled": true,
  "git_status_colors": {}, // Color overrides
  "git_exclude_patterns": [], // Git ignore patterns
  "proc_top_n": 8          // Process monitor rows
}
```

**Load/Save:**
- Loaded once at startup: `load_config()` in `mypygui_qt.py`
- Saved on Settings dialog close: `save_config()`
- Modified in-place by settings UI, git menu, script monitor, komorebi rules dialog

### gemini_live_config.json (GITIGNORED)

```json
{
  "api_key": "...",           // Gemini API key
  "model": "...",             // Voice model
  "text_model": "...",        // Text model
  "cli_proxy_url": "...",     // Proxy endpoint
  "cli_api_password": "...",  // CLI password
  "cli_project_root": "...",  // CLI working directory
  "cli_no_notify": true,      // Suppress notifications
  "cli_no_memory": false      // Suppress memory tools
}
```

**Load/Save:**
- Loaded by `server.js` on each WebSocket connection
- Modified by Settings UI through `setCliOptions` / `setCliProjectRoot` messages
- Written atomically with newline at end

### localStorage (Gemini Live UI)

```
gemini-text-model              // Selected text model ID
gemini-mic-mode                // 'continuous' | 'pause' | 'wake'
gemini-wake-word               // Custom wake phrase
gemini-end-wake-word           // Optional end wake phrase
gemini-wake-buffer-seconds     // 5-300
gemini-end-wake-to-input       // true/false
gemini-mini-mode               // true/false
gemini-conversations           // Array of conversation objects
gemini-active-conversation-id  // UUID
gemini-conversation-font       // Font family
```

**Persistence:**
- Loaded on React mount: `useState` + `useEffect` with `localStorage.getItem`
- Saved on state change: `useEffect` with `localStorage.setItem`
- Migration: Legacy `gemini-chat-history` converted to conversations on first load

## Security Model

### Credential Isolation

```
Secrets Location:           Access:
────────────────────       ─────────────────────────────
gemini_live_config.json    server.js (Node bridge)
  • Gemini API key         electron/main.cjs (spawns bridge)
  • CLI password           NEVER in renderer/client code
                           NEVER committed to Git

User Config:
────────────────────
mypygui_config.json        mypygui_qt.py (PyQt app)
  • No secrets             Safe to commit (repo paths only)
  • Repo paths
  • UI settings
```

### Network Boundaries

```
┌──────────────────────────────────────────┐
│          Internet / Gemini API           │
│                                          │
│  • HTTPS only                            │
│  • Gemini API key authentication         │
└────────────────▲─────────────────────────┘
                 │
                 │ HTTPS
                 │
       ┌─────────┴──────────┐
       │   Bridge (server.js)│
       │   127.0.0.1:18765   │
       │                     │
       │  • Localhost only   │
       │  • No authentication│
       └─────────▲───────────┘
                 │
                 │ WebSocket
                 │
       ┌─────────┴───────────┐
       │  Renderer (React)    │
       │  Same-origin policy  │
       │                      │
       │  • No API key access │
       │  • No file system    │
       └──────────────────────┘
```

**Threat Model:**
- Bridge trusts renderer (same machine, user-controlled)
- No remote access (localhost only)
- API key never exposed to browser
- CLI password passed via command args (visible in process list - acceptable for local-only tool)

## Build & Packaging

### MyPyGUI (No Build)
- Distributed as source: `mypygui_qt.py`
- Dependencies auto-installed via `ensure_dependencies()`
- Uses `uv` if available, falls back to `pip`

### Gemini Live (Electron Builder)

```
Source Files                 Build Process              Output
────────────────            ─────────────────          ──────────────────
src/main.jsx                │                          dist/assets/*.js
src/Markdown.jsx            │                          dist/assets/*.css
src/style.css               │                          dist/index.html
                            ▼
                        Vite Build
                        (npm run build:web)
                            │
                            ▼
                        dist/ (bundled)
                            │
                            ▼
electron/main.cjs           │                          release/win-unpacked/
electron/preload.cjs        │                            Gemini Live.exe
server.js                   │                            *.dll, *.pak
package.json                │                            resources/app/
                            │                              electron/
                            │                              dist/
                            ▼                              server.js
                    electron-builder                       package.json
                    (npm run build:app)
                            │
                            ▼
                    release/win-unpacked/
                    (portable executable)
```

**Asset Resolution:**
- **Dev:** Vite dev server at `http://127.0.0.1:5173`, HMR enabled
- **Packaged:** `file:///path/to/dist/index.html`, `base: './'` for relative paths

**What's Included:**
- Electron runtime (Chromium + Node.js)
- Bundled React app (minified)
- Node modules required by `server.js`
- No source maps in production build

## State Management

### MyPyGUI

**Config State:**
- Loaded once at startup into memory
- Modified by settings dialogs, menus
- Saved on settings dialog close
- **No auto-reload** - restart required for external changes

**Runtime State:**
- Git snapshots: `_git_queue` (thread-safe, timestamped)
- Komorebi snapshots: `_komorebi_queue` (thread-safe, timestamped, deduplicated)
- Clock overrides: In-memory `_clock_overrides` dict, `_clock_hour_scroll` int
- Process monitor: On-demand `psutil` queries (no caching)

**UI State:**
- Qt widget properties (text, color, visibility)
- Tooltip content (`_tip_text` property per widget)
- Dialog window state (position, size) - not persisted

### Gemini Live

**Persistent State (localStorage):**
- Model selections, mic mode, wake word, mini mode
- Conversations (array of `{id, name, messages[]}`)
- Active conversation ID
- Font selection

**Session State (React):**
- `messages[]` - Current conversation history (up to 100)
- `draft` - Composer textarea content
- `toolStatus` - CLI/loading indicator text
- `ws` - WebSocket connection instance
- Refs: `inputDraftRef`, `wakeArmedRef`, `pendingTranscriptRef`, etc.

**Transient State:**
- WebSocket connection (`ws`)
- Microphone stream (`mediaStream`)
- Audio context (`audioCtx`)
- CLI child process (on bridge side)

**State Synchronization:**
- Conversations saved to localStorage after every message
- Draft saved to ref on every input event (uncontrolled)
- Settings saved to file through bridge messages

## Error Handling

### MyPyGUI

| Error Type | Strategy | Recovery |
|------------|----------|----------|
| Config load failure | Log, return `{}` | Use empty config, show error dialog |
| Git command timeout | 3s timeout, catch | Skip repo update this cycle |
| Komorebi pipe error | Log, retry in 5s | Fall back to polling mode |
| Process access denied | psutil exception | Skip that process, continue |
| Script spawn failure | Log, show notification | Display error in monitor status |

**Logging:**
- File: `C:\@delta\output\mypygui\mypygui_log.log`
- Stdout/stderr redirected to log
- Uncaught exceptions logged via `sys.excepthook`

### Gemini Live

| Error Type | Strategy | Recovery |
|------------|----------|----------|
| Bridge connection failed | Retry, show error overlay | User restarts bridge manually |
| WebSocket disconnected | Auto-reconnect (3 attempts) | Re-establish on success |
| Mic permission denied | Show error message | User grants permission, refresh |
| CLI spawn failure | Display error in chat | Show stderr output, allow retry |
| Markdown rendering crash | Catch, render raw text | Preserve conversation data |
| API rate limit | Display error message | User waits, retries |

**Logging:**
- Dev: Browser console (F12), Node stdout
- Packaged: Electron logs at `%APPDATA%/Electron/logs/`
- No crash reporting - local-only tool

## Performance Considerations

### MyPyGUI

**Optimizations:**
- Git polling throttled to 1s, uses `--no-optional-locks` and `timeout=3s`
- Komorebi events preferred over polling (instant updates, no CPU waste)
- Queue draining batched (apply newest snapshot only)
- Process popups refresh only when visible
- Qt native tooltips replaced with custom always-on-top labels (no focus steal)

**Bottlenecks:**
- Git operations block worker thread (mitigated by timeout)
- Komorebi event parsing (negligible, JSON <10KB)
- psutil process enumeration (<50ms for 200 processes)

### Gemini Live

**Optimizations:**
- Composer is uncontrolled (`inputDraftRef`) to avoid React re-render on keystroke
- Audio chunks buffered, sent every ~100ms (not every sample)
- Auto-scroll uses `requestAnimationFrame` after reflow
- Markdown memoized per message (React key-based)
- Conversations capped at 100 messages (trim on save)

**Bottlenecks:**
- KaTeX rendering (blocks main thread, ~50ms per equation)
- Large CLI responses (>100KB) slow Markdown parser
- WebSocket backpressure if bridge overwhelmed (not seen in practice)

---

**For implementation details, see [AI_CONTEXT.md](AI_CONTEXT.md). For user features, see [FEATURES.md](FEATURES.md).**
