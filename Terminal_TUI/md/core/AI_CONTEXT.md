# Terminal TUI - AI Context / Project Brief

> **Purpose**: Single-file reference for web-based AI agents to understand the project structure, feature locations, and diagnostic commands.
> **Maintenance**: Update when major features are added/moved or the project structure changes significantly.

---

## What It Is
A **web-based multi-workspace terminal dashboard** for Windows/Termux. Each workspace maps to a project folder with a persistent shell session (PowerShell on Windows, bash on Termux), advanced git integration, split panes, mobile controls, integrated chat, file explorer, and AI-powered workflows.

The global restart control includes a separate Gemini Live Bridge action. `POST /api/live-bridge/restart` restarts the Node bridge script `gemini_live_bridge.mjs` on port `18766` and waits for its `/health` endpoint before returning success.

---

## Tech Stack
| Layer | Technology |
|-------|-----------|
| Backend | Python 3.11+ — Flask + Flask-SocketIO |
| Frontend | Vanilla JS — Single-page app in `templates/index.html` |
| Terminal | Xterm.js (rendering) + WinPTY (Windows) / ptyprocess (Termux) |
| Real-time | Socket.IO (namespace `/pty`) |
| Storage | JSON files (`projects.json`, `tui_config.json`) + browser `localStorage` |
| Chat AI | Gemini (via Gemini_CLI proxy) + Codex (direct JSON-RPC) |

---

## Project Structure

### **Core Backend Files**
```
app.py                              # Main Flask server (5577), terminal sessions, workspace/git APIs
chat_backend.py                     # Chat blueprint (/api/chat/*), Gemini + Codex integration
browser_backend.py                  # Browser control via tui_browser.py CLI
agents_md_backend.py               # Unified AGENTS.md sync across Codex/Pi/Kiro/Freebuff
gemini_live_bridge.mjs             # Node.js WebSocket bridge for Gemini Live audio (port 8080)
```

### **Frontend (All-in-One SPA)**
```
templates/
├── index.html                      # ~8700 lines: HTML structure + inline CSS + inline JS
│                                   # Loads external: static/chat.css, static/chat.js, xterm.js CDN
└── partials/                       # Jinja2 template fragments included in index.html
    ├── add_workspace_modal.html
    ├── bookmarks_modal.html
    ├── customize_workspace_modal.html
    ├── file_explorer_modal.html
    ├── git_modal.html
    ├── github_projects_modal.html
    ├── rclone_modal.html
    ├── rclone_projects_modal.html
    ├── settings_modal.html
    ├── subprocess_monitor_modal.html
    ├── todo_modal.html
    └── workspace_todo_modal.html
```

### **Static Assets (Chat Only)**
```
static/
├── chat.css                        # ~176 KB: Chat UI styles
├── chat.js                         # ~584 KB: Chat logic, model switching, streaming, tools
├── favicon.png
└── js/                             # Legacy modular JS (deprecated, moved inline to index.html)
    └── 01_*.js ... 14_*.js         # Will be removed once confirmed unused
```

### **Configuration & Data**
```
C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\
├── projects.json                   # Workspace list: name, path, theme, bookmarks, git remote, etc.
├── tui_config.json                 # Global settings: AI usage, Rclone, GitHub checks, etc.
├── custom_agents.json              # Custom agent definitions
├── hidden_models.json              # AI model visibility toggles
├── agent_session_index_cache.json  # Cached agent session metadata
└── Project_data/                   # Per-workspace data
    └── <workspace_name>/
        ├── profile.ps1             # Custom PowerShell profile (Windows)
        ├── history.txt             # PowerShell command history
        ├── chats/                  # Integrated chat threads (JSON)
        └── todo.json               # Workspace-specific todo list
```

### **Tracked Project Data**
```
json/
└── snippets.json                   # Default integrated-chat prompt snippets; loaded by chat_backend.py
```
The integrated chat backend reads snippet definitions from `json/snippets.json` at startup. The file is tracked with the project so the starter prompt set is versioned with the code; missing, invalid, or unreadable data falls back to an empty snippet list.

### **Documentation**
```
md/
├── AGENTS.md                       # Master AI agent instructions (synced globally)
├── FEATURES.md                     # (Currently empty placeholder)
├── changelog/
│   ├── RECENT.md                   # Latest changes
│   ├── dev.md                      # Development changelog
│   └── recent_legacy.md
├── core/
│   ├── AI_CONTEXT.md               # THIS FILE - Project map for AI agents
│   ├── ARCHITECTURE.md             # Deep technical architecture (~30K chars)
│   ├── FEATURES.md                 # (Duplicate placeholder)
│   ├── PROJECT_INTEGRATIONS.md     # Cross-project dependencies
│   ├── tool_calling_feature.md
│   └── UI_UX.md
├── guides/
│   ├── BANGLA_TERMINAL_RENDERING.md
│   ├── CODEX_PROFILE_SETUP.md
│   └── ...
└── problems/
    └── PROBLEMS_AND_FIXES.md       # Bug tracking and solutions
```

---

## Feature → File Mapping

### **Workspace Management**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Workspace CRUD | `app.py` `/api/projects` | `templates/index.html` `addWorkspace()`, `deleteProject()` | Config in `projects.json` |
| Workspace switching | `app.py` `/api/session/<project>/start` | `switchWorkspace()` | Creates/connects PTY sessions |
| Pin/unpin | `app.py` `/api/projects/<project>/pin` | `togglePinProject()` | Updates `pinned` field |
| Drag reorder | `app.py` `/api/projects/reorder` | Sortable.js handlers | Persists custom order |
| Categories | `app.py` `/api/categories/*` | `#category-filter` buttons | Icons in `tui_config.json` |
| Workspace icons | `app.py` validates `iconPath` | File picker in Customize modal | SVG/PNG/ICO relative to project |

### **Terminal Features**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| PTY sessions | `app.py` `spawn_terminal()`, Socket.IO `/pty` | Xterm.js instances | WinPTY (Windows) / ptyprocess (Termux) |
| Split panes | `app.py` manages `<project>::<pane-id>` sessions | `splitTerminal()` | Layouts: tabs, vertical, horizontal, quad |
| PowerShell profiles | `app.py` `generate_powershell_profile()` | Auto-loaded per workspace | Per-workspace `profile.ps1` |
| Custom buttons | Frontend only | `#mobile-controls-container` | Stored in `localStorage` per project |
| Search (Ctrl+F) | Frontend only | Xterm.js SearchAddon | Capture-phase keyboard handler |
| Copy/paste | Frontend only | `handleTerminalCopy/Paste()` | Ctrl+C (with selection), Ctrl+V, Shift+Insert |

### **Git Integration**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Git status | `app.py` `/api/project/<project>/git/files` | Git modal `#git-modal` | Changed/staged/untracked files |
| Commit & push | `app.py` `/api/project/<project>/git/commit` | `gitCommit()` | Optional auto-push |
| Commit history | `app.py` `/api/project/<project>/git/commits` | Collapsible past commits section | Last 10 commits |
| Checkout commit | `app.py` `/api/project/<project>/git/checkout` | Time-travel UI | Detached HEAD warning |
| Discard changes | `app.py` `/api/project/<project>/git/discard` | `git restore` + `git clean` | Confirmation modal |
| AI commit messages | `app.py` `/api/project/<project>/git/suggest-commit` | Gemini_CLI proxy | Uses diff context |
| AI documentation | `app.py` `/api/project/<project>/git/suggest-docs` | Gemini or Codex via proxy | Updates `.md` files |
| `.gitignore` suggester | `app.py` `/api/project/<project>/git/suggest-ignore` | Scans workspace, calls Gemini | Atomic write |
| Git rescue | `app.py` `/api/project/<project>/git/rescue` | Health checks + repairs | Backs up before fixing |
| Docs drift tracking | `app.py` `/api/project/<project>/git/docs-status` | `static/chat.js` badge refresh; badge in status bar | Commits since Markdown update; refreshes after Git/file mutations, Git summary changes, and stale-tab wake (800 ms debounce, 30-second wake threshold; backend responses cached for 10 seconds) |

### **Integrated Chat**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Chat UI | `chat_backend.py` `/api/chat/*` | `static/chat.js` + `static/chat.css` | Gemini + Codex models |
| Model switching | `chat_backend.py` `/api/chat/models` | Dropdown in composer | Reads Gemini_CLI `working_models.json` |
| Streaming responses | `chat_backend.py` `/api/chat/stream` | SSE consumption | Thinking/Content blocks |
| Tool execution | Dynamic import from `Gemini_CLI/gemini_cli.py` | Tool result display | Shared `FUNCTIONS` schema |
| File attachments | `chat_backend.py` `/api/chat/upload` | Binary/text detection | Stored in `chat_uploads/` |
| Terminal bridge | `app.py` `/api/session/<project>/output`, `/run-in-pane` | Chat → Terminal actions | Paste or execute in pane |
| Thread persistence | `chat_backend.py` saves `chats/<uuid>.json` | Thread sidebar | Per-workspace threads |
| Usage tracking | `chat_backend.py` `/api/chat/usage` | Usage pill in composer | Context + token counts |

### **File Explorer**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Directory listing | `app.py` `/api/project/<project>/files` | `#file-explorer-modal` | Recursive tree view |
| File preview | `app.py` `/api/project/<project>/file-content` | Syntax-highlighted viewer | Detects language |
| Run in terminal | Frontend only | Pastes command to active pane | Python/Node/batch detection |
| Delete files | `app.py` `/api/project/<project>/file-delete` | Confirmation prompt | Recursive for directories |
| Upload files | `app.py` `/api/project/<project>/file-upload` | Drag-and-drop zone | Creates parent dirs |
| New file/folder | `app.py` `/api/project/<project>/file-create` | Context menu actions | Validates path safety |

### **Bookmarks**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Add bookmark | `app.py` `/api/projects/<project>/bookmarks` | Bookmark modal | Per-workspace or global |
| Execute bookmark | Frontend only | Sends command to active pane | Optional window title |
| Drag reorder | `app.py` implicit via save | Sortable.js in dropdown | Persists to `projects.json` |
| Global bookmarks | `app.py` `/api/projects/<project>/bookmarks/<index>/global` | Toggle checkbox | Shown across workspaces |
| Orphaned bookmarks | `app.py` `/api/bookmarks/orphaned` | Assign to workspace UI | From deleted workspace owners |

### **Subprocess Monitoring**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| CPU/Memory stats | `app.py` `/api/session/<project>/stats` | Status bar live update | PTY process tree |
| Agent sessions | `app.py` `/api/agent/sessions` | AGENT button modal | Codex/Pi/Kiro/Freebuff/AGY |
| AI quota display | `app.py` `/api/codex/limits`, `/api/agy/quota` | Quota icons in monitor | Percentage remaining |
| GitHub projects | `app.py` `/api/projects`, `/api/project/<project>/git/sync-remote` | GitHub button modal | Batch pull/fetch/check |
| Rclone projects | `app.py` `/api/project/<project>/rclone/check`, `/sync-stream` | Rclone button modal | Batch sync queue |

### **Workspace Todo**
| Feature | Backend | Frontend | CLI | Notes |
|---------|---------|----------|-----|-------|
| Todo CRUD | `app.py` `/api/project/<project>/todo/*` | `#workspace-todo-modal` | `tui_todo.py` | Markdown-aware items |
| Sections | Stored in `todo.json` per workspace | Collapsible sections | `--section` flag | Features, Bugs, etc. |
| Import from files | `app.py` `/api/project/<project>/todo/import` | Import button | `import <file>` | Extracts `- [ ]` items |

### **Settings & Configuration**
| Feature | Backend | Frontend | Notes |
|---------|---------|----------|-------|
| Settings modal | `app.py` `/api/config`, `/api/config/save` | `#settings-modal` tabs | Saves to `tui_config.json` |
| Codex profiles | `app.py` `/api/codex/profiles`, `/set-profile` | AI Usage tab | Writes `~/.terminal_tui/codex_profile.ps1`; selected-profile terminals get a `codex` wrapper that resolves the executable and forwards arguments with `--no-daemon` for shared Windows profile homes |
| Gemini proxy config | `app.py` reads `tui_config.json` `gemini_proxy` | Settings → AI Usage | Auto-start on demand |
| Theme customization | Per-workspace in `projects.json` | Customize Workspace modal | Terminal + card colors |
| Font customization | Per-workspace in `projects.json` | Customize Workspace modal | Family + size |

---

## External Dependencies

### **Gemini_CLI Proxy** (Critical)
- **Location**: `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py --proxy`
- **Default URL**: `http://127.0.0.1:8765`
- **Purpose**: Account failover, model listing, Gemini generation, `codex:*` ephemeral runs
- **Used By**: All AI features (commit messages, docs, chat, model dropdowns)
- **Auto-start**: `app.py` spawns if not running (via `_ensure_gemini_proxy_running()`)
- **Override**: `tui_config.json` `gemini_proxy: {enabled, url, key, auto_start, password}`
- **Shared Resources**: `working_models.json`, `FUNCTIONS` schema, `execute_tool()`, `account_usage.json`

### **Cross-Project Integrations**
- **ChatBOX** (`C:\Users\nahid\delta\ms1\ChatBOX`): Reads `tui_config.json` for workspaces, calls `/api/codex/limits` and `/api/codex/set-profile`
- **Gemini_CLI** (`C:\Users\nahid\delta\ms1\Gemini_CLI`): Provides proxy, model catalog, tools; see `Gemini_CLI/md/INTEGRATIONS.md`

---

## Diagnostic Commands for AI Agents

### **Understanding the Codebase**
```powershell
# Line counts by file type
Get-ChildItem -Recurse -File | Where-Object {$_.Extension -in '.py','.html','.js','.css'} | Group-Object Extension | Select-Object Name, Count, @{N='Lines';E={(Get-Content ($_.Group.FullName) | Measure-Object -Line).Lines | Measure-Object -Sum).Sum}}

# Find all Flask routes
Select-String -Path app.py,chat_backend.py,browser_backend.py,agents_md_backend.py -Pattern "@.*\.route\("

# Find all Socket.IO events
Select-String -Path app.py -Pattern "@socketio\.on\("

# Frontend function inventory
Select-String -Path templates/index.html -Pattern "function \w+\("
```

### **Configuration Status**
```powershell
# Active workspaces
python -c "import json; print(json.dumps(json.load(open('C://@delta/msBackups/DataBase/Terminal_Tui_workspace/projects.json')), indent=2))"

# Global settings
python -c "import json; print(json.dumps(json.load(open('C://@delta/msBackups/DataBase/Terminal_Tui_workspace/tui_config.json')), indent=2))"

# Gemini proxy status
curl http://127.0.0.1:8765/api/health

# Available AI models
curl http://127.0.0.1:8765/api/models
```

### **Runtime State**
```powershell
# Check Flask process
Get-Process python | Where-Object {$_.CommandLine -like '*app.py*'}

# Check Gemini proxy
Get-Process python | Where-Object {$_.CommandLine -like '*gemini_cli.py*'}

# Active terminal sessions (requires Flask running)
curl http://localhost:5577/api/projects | python -c "import sys,json; [print(p['name']) for p in json.load(sys.stdin)]"

# Logs
Get-Content app.log -Tail 50
Get-Content gemini_proxy.log -Tail 50
```

---

## Entry Points

### **Backend Entry**
1. **`app.py`** (line 1) → Flask app initialization (port 5577)
2. Register blueprints: `chat_backend.bp`, `browser_backend.bp`, `agents_md_backend.bp`
3. Socket.IO namespace `/pty` for terminal I/O
4. Routes grouped by prefix: `/api/projects/*`, `/api/session/*`, `/api/project/<project>/*`, `/api/chat/*`

### **Frontend Entry**
1. **`templates/index.html`** (line 1) → Full SPA structure
2. `<script>` blocks near end of file contain all JS
3. Key init functions: `initializeApp()`, `loadProjects()`, `connectSocketIO()`
4. Modal initialization: `initializeModals()` wires up all UI controls

### **Terminal Session Lifecycle**
1. User switches workspace → `switchWorkspace(project)` (frontend)
2. `POST /api/session/<project>/start` → `spawn_terminal()` (backend)
3. WinPTY/ptyprocess creates shell with custom profile
4. Socket.IO connects to `/pty` namespace, room = `<project>` or `<project>::<pane-id>`
5. Xterm.js renders in `#terminal-container`

### **Chat Turn Lifecycle (Gemini)**
1. User sends message → `sendMessage()` → `POST /api/chat/stream`
2. `chat_backend.py` → Gemini_CLI proxy `POST /v1beta/models/<model>:streamGenerateContent`
3. Proxy handles account failover, rate limiting
4. SSE stream: `thinking` chunks → `content` chunks → `tool_call` → `tool_result` → `done`
5. Frontend renders in `#tchat-messages`

### **Chat Turn Lifecycle (Codex)**
1. User sends message → `sendMessage()` → `POST /api/chat/stream`
2. `chat_backend.py` spawns `codex --no-daemon app-server --listen stdio://`
3. JSON-RPC over stdin/stdout: `request`, `tool_approval`, `tool_result`, `done`
4. Same SSE stream format to frontend
5. App-server subprocess terminates after turn

---

## Critical Invariants
1. **Terminal session keys**: Main = `<project>`, splits = `<project>::<pane-id>` in `active_sessions` dict
2. **PowerShell profiles**: Auto-regenerated on session start; user customizations preserved below `# Add your custom project aliases...` marker
3. **Codex profile**: Separate `~/.terminal_tui/codex_profile.ps1` sets `$env:CODEX_HOME`; user's main profile imports once
4. **Git commands**: Resolve `git_root` via `git rev-parse --show-toplevel`, use `pathspec` for workspace subfolder
5. **Windows subprocess**: Always use `creationflags=0x08000000` to hide console windows
6. **Modal pattern**: `.modal-overlay` + `.modal-content` + `.classList.add('show')` / `.remove('show')`
7. **Status bar buttons**: `.sbicon-btn` class with inline SVG icons
8. **File operations**: `os.path.normpath()` + `.startswith(base_path)` validation to prevent path traversal
9. **Frontend is monolithic**: All HTML/CSS/JS in `templates/index.html` except chat assets; no build step

---

## What Not to Break
- PowerShell profile regeneration logic (system section + user marker)
- `splitTerminal()` function (handles all pane layouts)
- `projects.json` read/modify/write cycle (many routes depend on this)
- Socket.IO namespace `/pty` (terminal I/O contract)
- Gemini_CLI proxy contract (model listing, generation, tools)
- Cross-project APIs (`/api/codex/limits`, `/api/codex/set-profile` for ChatBOX)

---

## Common Gotchas
- **PowerShell special characters**: Use `-EncodedCommand` with Base64 to avoid parsing issues
- **File paths**: Always normalize and validate; never trust user input
- **Frontend search**: Search `templates/index.html` by function name or HTML ID (it's one huge file)
- **Port 5577**: Hardcoded in `app.py`
- **Keyboard shortcuts**: F1/F5/Ctrl+F use capture-phase listeners because xterm.js consumes them
- **Ctrl+C logic**: Copies if xterm has selection, else sends interrupt signal
- **Gemini proxy required**: Most AI features fail without it running
- **Windows console windows**: Missing `creationflags=0x08000000` creates visible cmd.exe flashes

---

## Preferred Workflow
1. **New features**: Add HTML (modal/UI) → Add JS functions → Add backend API route if needed
2. **Bug fixes**: Document in `md/problems/PROBLEMS_AND_FIXES.md` with root cause
3. **Testing**:
   - Frontend changes: Refresh browser (F5)
   - Backend changes: Restart Flask (`Ctrl+C` → `python app.py`)
   - Chat/AI changes: Check Gemini_CLI proxy is running
4. **End-of-task communication**: State whether change requires app restart, browser refresh, or neither
5. **Cross-project fixes**: Check integration contracts in both repos; update `md/INTEGRATIONS.md` and `PROBLEMS_AND_FIXES.md` in affected projects

---

## Quick Reference: Where Is...?

| "Where is...?" | Answer |
|----------------|--------|
| Workspace list UI | `templates/index.html` sidebar + dropdown |
| Terminal rendering | `templates/index.html` Xterm.js + Socket.IO `/pty` |
| Git modal | `templates/partials/git_modal.html` + inline JS in `index.html` |
| Chat UI | `static/chat.js` + `static/chat.css` + `chat_backend.py` |
| File explorer | `templates/partials/file_explorer_modal.html` |
| Settings | `templates/partials/settings_modal.html` |
| Bookmarks | `templates/partials/bookmarks_modal.html` |
| Workspace config | `C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\projects.json` |
| Global config | `C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\tui_config.json` |
| PowerShell profiles | `C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\Project_data\<workspace>\profile.ps1` |
| Chat threads | `C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\Project_data\<workspace>\chats\<uuid>.json` |
| Logs | `app.log`, `gemini_proxy.log`, `app.previous.log` |
| AI agent instructions | `md/AGENTS.md` |
| Architecture docs | `md/core/ARCHITECTURE.md` |
| Bug tracking | `md/problems/PROBLEMS_AND_FIXES.md` |
| Recent changes | `md/changelog/RECENT.md` |
