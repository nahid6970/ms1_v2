# Terminal TUI - Multi-Workspace Terminal Dashboard

## Applying Code Changes

The Flask server serves the frontend template, so browser-side changes in `templates/index.html` take effect after a browser refresh. Python backend changes require restarting the Flask process. When a change includes both backend and frontend work, restart the app and then refresh the browser. State the required action at the end of the user-facing completion response; for session-only or data-only changes, name the needed action or say no restart is needed.

A web-based terminal dashboard application that provides multiple persistent PowerShell workspace sessions with advanced git integration, customizable UI, and mobile-friendly controls.

## Architecture Overview

**Stack:**
- **Backend**: Python Flask + Flask-SocketIO
- **Frontend**: Vanilla JavaScript + Xterm.js
- **Terminal**: WinPTY for Windows PowerShell spawning; `ptyprocess`-backed PTYs with bash/sh on Termux
- **Real-time**: Socket.IO for bidirectional terminal I/O
- **Storage**: JSON file-based config + localStorage for UI state; config cache reloads when the file changes on disk

**Core Components:**
1. `app.py` - Flask server with REST API and WebSocket handlers
2. `templates/index.html` - Single-page app markup, template-specific styles/scripts, and references to the main static assets
3. `static/app.css` - Main browser application stylesheet loaded by the template
4. `static/js/01_*.js` through `static/js/14_*.js` - Ordered browser modules loaded by the template
5. `templates/partials/` - Jinja fragments for major dialog, panel, and popover markup included by the main template
6. WinPTY on Windows or the POSIX PTY adapter on Termux - Creates persistent shell sessions per workspace
7. Custom PowerShell profiles per workspace on Windows (stored in `Project_data/`)

**Git documentation drift details:** `GET /api/project/<project>/git/docs-status` keeps its default response compact. Passing `details=1` adds the bounded pending commit/file preview data consumed by the documentation badge context menu: at most 25 commits, up to 40 paths per commit, a unique path count, and up to 40 uncommitted non-Markdown paths when code drift is present. The frontend stores the badge's persistent committed/uncommitted click preference in `localStorage` under `tui-docs-badge-mode`; committed mode tracks commits since the last Markdown update, while uncommitted mode tracks current uncommitted code files. The selected scope controls the badge count and left-click catch-up, and an up-to-date scope remains represented by a compact check badge whose menu remains available. The detailed preview and actions refresh when the preference changes.

GitHub/Rclone project check state, results, and countdowns poll on their configured intervals without gating on document visibility or Settings modal state. The active workspace stats monitor also continues its interval updates while the document is hidden and has no visibility-return refresh handler.

The AI Copilot rate-limit display skips its periodic refresh work while the document is hidden. Its Pacific-time reset clock formatter is reused for daily quota calculations, and usage labels only replace their DOM content when the displayed HTML or text changes, avoiding repeated layout work for unchanged values.

`app.py` caches documentation status responses for 10 seconds per normalized workspace path and detail level, using per-key refresh locks to coalesce concurrent reads. Normal Git status invalidation also clears that workspace’s docs-status entries; changing ignored commits clears the workspace entry, and changing ignored extensions clears all entries. `static/chat.js` schedules refreshes after successful Git commits and supported file mutation routes, observes branch and state changes in the status bar Git summary, and checks again on window focus or tab visibility after a 30-second age threshold. Mutation refreshes are debounced by 800 ms, and the frontend skips scheduled refreshes while a docs status request is in flight.

### Browser Client Incident Diagnostics
`static/chat.js` reports browser-side JavaScript errors, unhandled promise rejections, main-thread long tasks of at least 500 ms, and event-loop stalls of at least eight seconds while the page is visible to `POST /api/chat/client-incident`. The route in `chat_backend.py` validates and bounds the submitted fields, then writes them through the shared incident logger to `incident.log`. Client events include a compact chat context (provider, workspace, chat/run IDs, stream event, tool count, and content length); recent stream activity is kept as a throttled localStorage breadcrumb so a reload after a disrupted stream can be recorded as `stale_stream_reload`. Ordinary incident reports are rate-limited client-side, while recovered-freeze and watchdog reports bypass that throttle. Unsupported Long Task APIs and unavailable browser storage do not prevent chat use.

---

## Key Features

### 1. Workspace Management
- **Multiple workspaces**: Each workspace = a project folder + persistent terminal session
- **Add Workspace folder picker**: Press Tab in the Local Directory Path field to open a local drive/folder browser. It lists child directories, selects the current folder, supports creating a child folder, and stores bookmarked directory paths in browser localStorage for quick navigation. Backend routes: `GET /api/local/directories` and `POST /api/local/directories/create`.
- **Custom PowerShell profiles**: Each workspace has its own profile.ps1 with:
  - Custom ANSI-colored prompt showing workspace name, relative subfolder segments with `/` separators, and a green `❯` chevron (with the `\x1b]9;ttui;prompt;<base64-cwd>\x07` OSC marker returned directly in the prompt string and stripped by `stripTerminalPromptMarkers()` before xterm.js rendering)
  - `cd` command defaults to project root
  - Project-specific aliases and environment variables
  - Per-project command history
- **Categories**: Group workspaces by category
- **Category icons and operations**: `tui_config.json` stores the `category_icons` mapping from category names to SVG strings. `GET`/`POST /api/category-icons` reads and replaces the mapping; the POST route skips blank entries and rejects names over 80 characters or SVG strings over 50,000 characters. `POST /api/categories/rename` changes matching workspace category values and moves the matching icon, rejecting a case-insensitive collision with HTTP 409. `POST /api/categories/merge` reassigns selected source categories and any existing target category to the target; the target icon wins, otherwise the first source with an icon is retained. Both operations return updated icon mappings and changed workspace counts.
- **Platform-specific paths**: A workspace can store a Windows path and an Android path. Termux resolves relative Android paths from `$HOME`, uses the Android path at runtime, and preserves the Windows path in the shared config.
- **Pin/unpin**: Keep important workspaces at the top

- **Workspace icons**: A project-relative SVG, PNG, or ICO can replace the status dot in the sidebar and workspace dropdown. `iconPath` is saved with the workspace configuration; the icon picker lists supported files under the project and the backend validates resolved paths stay inside that project.
- **Drag-to-reorder**: Custom ordering persists in `projects.json`
- **Workspace filters**: A synchronized connected three-icon control filters the sidebar and workspace dropdown; the All layers, GitHub, and Rclone SVG icons are directly clickable. GitHub uses saved `gitRemote` URLs containing `github.com`, and Rclone uses a saved destination. Category SVG buttons below the controls filter each list by category and toggle off when selected again. Category filtering observes child-list changes only within `#project-list` and `#workspace-selector-dropdown-content`, and only reapplies while that list has an active category selection; unrelated document mutations do not schedule filter work. Repositioned category strips recalculate icon overlap.
- **Git initialization remote**: `POST /api/project/<project>/git/init` persists its configured GitHub URL to the workspace's `gitRemote` field as well as adding it to the local Git repository. The frontend refreshes project data and the Customize Workspace remote input after initialization.
- **GitHub Projects manager**: The second child of `#subprocess-monitor` contains a GitHub button. Its modal has icon-only AI Commit and Check all header actions, each with an accessible label and hover title. AI Commit checks all projects, finds those with uncommitted files, generates editable messages through `/api/project/<project>/git/suggest-commit`, and opens a batch review popup. Popup actions use `/api/project/<project>/git/commit` to commit and push individually or sequentially for all reviewed projects. The modal also provides Select, Pull (`git pull --ff-only origin`), Fetch (`git fetch --prune origin`), and Clone (when the configured folder is missing or empty) per row. Checked rows with local or remote changes are highlighted. Check all compares `origin/<branch>` with `HEAD` and reports workspace-scoped changed-file and line counts. Settings → Project Checks stores separate per-batch concurrency controls, auto-check intervals, enabled flags, and two independent notification toggles (**Desktop notifications** and **Tray icon notification**) for GitHub and Rclone in `tui_config.json`. Flask runs scheduled checks and sends the enabled notification types after completed batches find changes, so the settings work while the browser page is closed as long as Flask is running in the signed-in Windows session. Latest background check results stay in Flask memory and update the manager badges when the page polls; they reset if Flask restarts. Browser polling skips GitHub/Rclone status and result requests while the page is hidden, refreshes them on return, and updates countdowns only while the visible Settings modal is open. The settings page displays a live minute/second countdown from the server scheduler. Concurrency defaults to one; zero checks all eligible projects concurrently. The GitHub manual override can check all projects concurrently on demand while scheduled GitHub checks continue using the configured concurrency. `GET /api/projects` includes `pathExists` and `pathIsEmpty`; the existing `/api/project/<project>/git/sync-remote` route accepts an `action` value.

### 1.1 Rclone Workspace Sync
- Frontend builds `rclone check` and directional `rclone sync` commands for the active workspace and starts them in a new terminal tab.
- The subprocess monitor includes a separate Rclone Projects modal listing workspaces with saved destinations. Opening it does not run checks or syncs. Its header Check difference action checks all eligible workspaces, and Sync all runs their SRC → DST syncs sequentially with overall project, byte, and average-speed progress. Clicking another row's SRC → DST while a sync runs appends that project to the same queue. Project cards show each sync's queued, active, completed, or failed state, its individual progress bar, and recent file events. Cards sort by priority: projects with check results needing attention first, the active sync next, queued syncs after that, then remaining projects. Starting a sync clears and persists any previous difference result; successful syncs run a fresh check, and automatic check results are persisted for reloads. Each row can also be checked individually or selected into the terminal. `POST /api/project/<project>/rclone/check` runs `rclone check --fast-list --size-only -v` with the saved exclude list and returns complete categorized file details; a searchable popup in the modal displays the full result when the card preview is truncated. `POST /api/project/<project>/rclone/sync-stream` runs the saved directional sync and streams newline-delimited JSON output, including one-second stats, to the modal.
- The centered Rclone modal sizes to its contents, grows when the ignore suggestion preview appears, and keeps the action footer visible while the content area scrolls. On small Android viewports, its fields scroll within the modal; when no workspace is active or settings fail to load, it clears stale values and displays a status message.
- The header button reflects the active workspace's saved destination. Its configured foreground and background colors support presets and custom colors stored in browser local storage.
- Pressing Tab in the destination field opens a combined local/Rclone folder browser. Local browsing uses the filesystem; remote browsing lists only configured Rclone remotes through `GET /api/rclone/destination-directories`.
- Project-specific destination, flags (including `--drive-acknowledge-abuse`), transfer count, and ignorelist path are stored with workspace settings; enabled flags are added to the corresponding Rclone sync command.
- Per-workspace `androidSource` and `androidPullOnly` values are stored with Rclone settings. Termux returns the configured Android source to the form even when the path is invalid; actual sync resolves to that source only when it exists, otherwise it falls back to the workspace Android path. Pull-only mode blocks source-to-destination sync on POSIX.
- In the Rclone Projects modal, a pull-only Termux workspace keeps the same sync icon but colors it orange and binds it to destination-to-source sync. Other workspaces keep the green source-to-destination action.
- When a Termux sync reads from or writes to Android shared storage, the command uses Rclone's local encoding for characters that Android rejects in filenames.
- The AI ignore suggester calls `GET /api/project/<project>/rclone/scan` to collect a bounded directory inventory and then `POST /api/project/<project>/rclone/suggest-ignore` to call Gemini with the selected model.
- The Git modal's AI `.gitignore` suggester scans all workspace paths locally (skipping `.git` internals and not following symlinks), sends a bounded inventory plus any existing root `.gitignore` to Gemini, and opens an editable proposal. The prompt requires concise, evidence-based rules rather than generic ecosystem templates. `POST /api/project/<project>/git/suggest-ignore` generates it; `POST /api/project/<project>/git/gitignore` saves the reviewed file atomically at the workspace root and invalidates cached Git status.
- The Git modal Rescue panel uses `GET/POST /api/project/<project>/git/rescue` to inspect repository health and perform confirmed config/index/lock/ref repairs. If Git cannot parse `.git/config`, repository detection falls back to locating `.git` directly so the status modal and rescue route remain available. Invalid config is backed up before safe defaults are written; a NUL-corrupt `FETCH_HEAD` is backed up and removed. Index rebuild backs up the damaged index and refuses to run during active Git processes or interrupted operations; lock files are moved into `.git/git-ref-rescue-backups` only when no Git process is active. Invalid refs are limited to `refs/remotes/origin`, backed up, removed, then recreated by fetching `origin` and refreshing its symbolic `HEAD`.
- The scanner records directory paths and immediate file/subfolder counts at all depths, plus a bounded extension and top-level filename summary. It prunes known heavy and hidden directories, and sends at most 500 directory records rather than individual file paths.
- Suggested bare glob patterns are previewed and saved through the project file-overwrite route. An absolute configured path outside the workspace is redirected to `<workspace>/ignorelist.txt`.

### 2. Terminal Features
- **Split panes**: Multiple terminal panes per workspace
- **Layouts**: Save/restore split layouts (default tabs, vertical, horizontal, quad)
- **Font customization**: Per-workspace font family and size
- **Theme customization**: Per-workspace terminal colors + workspace card colors
- **Search in terminal**: Ctrl+F to search terminal output
- **Copy/paste**: Ctrl+C copies selected terminal text; Ctrl+C with no selection remains the terminal interrupt; Ctrl+V and Shift+Insert paste clipboard text into the active pane
- **Refresh recovery**: Terminal sessions retain up to 500,000 characters server-side and xterm panes restore up to 20,000 scrollback rows after browser reconnects.
- **Terminal/Chat bridge APIs**: `GET /api/session/<project>/panes` lists live workspace panes; `GET /api/session/<project>/output` returns sanitized `tail` or `last_command` output (bounded by line and character limits); and `POST /api/session/<project>/run-in-pane` pastes or executes a command in a pane, starting a session when needed. Chat frontend actions use these APIs to attach terminal context or send code to the active pane. Output cleaning removes OSC/ANSI control sequences and resolves carriage-return progress updates.
- **Chat context and usage display**: The composer usage pill combines the current context usage with usage statistics. The Usage dialog presents context details in a dedicated Context tab alongside its other usage views.
- **Binary chat attachments**: `/api/chat/upload` detects non-text files by known extension and content and returns a `file` attachment with MIME and size metadata. `/api/chat/open-file` opens upload or project files in the OS default application after resolving the target and checking it remains under the chat upload directory or active workspace. Thread serialization and chat streaming retain `file` attachment metadata.
- **Paste de-duplication**: Ctrl+V is handled by one capture-phase paste listener before xterm.js; Shift+Insert uses the explicit clipboard API path.

### 2.1 Global Keyboard Shortcuts
- **F1**: Open the Quick Open palette. Capture-phase handling keeps it available while xterm has focus.
- **F2**: Open the cross-workspace conversation switcher. Its frontend filters the recent-thread data to all workspaces, the active workspace, or non-documentation-update threads, then groups unsearched rows by update recency and renders keyboard navigation state.
- **AGENT toolbar action**: Opens a newest-first searchable list of saved Codex, Pi, Kiro CLI, Antigravity CLI, and Freebuff sessions scoped to the active workspace by default. The picker can request `GET /api/agent/sessions?all=1` to include sessions across configured workspaces and other detected folders; each result carries a resolved `workspaceName`, which is searchable and shown as a badge. The delete route accepts `allowAll` for deletion from this view. Resume commands use full-access options: Codex `codex --dangerously-bypass-approvals-and-sandbox resume <id>`, Pi `pi --approve --session <path>`, Kiro `kiro-cli chat --trust-all-tools --resume-id <id>`, and Antigravity `agy --dangerously-skip-permissions --conversation <id>`. Rename stores a Terminal TUI display-title override in the ignored local `tui_runtime_state.json`; handoff copies saved AGY user requests plus readable summary details, and delete removes its summary row, conversation database, and per-conversation brain folder. File deletion retries transient Windows sharing/permission failures, then clears the matching session-index cache entry. If a workspace was renamed or moved, deletion can validate ownership from the cached normalized workspace path when the indexed file signature still matches. Individual and bulk failures use a dialog with per-session identifiers, paths, messages, and copyable diagnostics; failed bulk rows stay selected for retry.
- **AI quota indicators and profiles**: Codex, Kiro, and Antigravity icons with remaining percentages appear in the subprocess monitor. Settings → AI Usage & Accounts manages Codex and Kiro profiles and named Antigravity ACP profile homes. Each named ACP account has an isolated `GEMINI_HOME` and file-backed OAuth token profile; the selected account supplies quota and account-email data. Antigravity sign-in uses ACP v1 `authenticate` with `oauth-personal`; sign-out sends ACP v1 `logout` for only that profile and leaves the other profiles intact. The ACP profiles are separate from `agy`; no background ACP process remains after authentication.
- **Freebuff saved sessions:** `GET /api/agent/sessions` scans `~/.config/manicode/projects/<project-folder>/chats/<session-id>/`, validates chat paths and `run-state.json` project roots, and reads metadata plus `chat-messages.json`. The session index caches directory metadata; readable user/assistant text is bounded and reasoning blocks are excluded. The Agent picker renders Freebuff sessions with token estimates and supports resume (`freebuff --continue`), deletion, and handoff source selection.
- **Unified global agent instructions:** `agents_md_backend.py` stores the master at `md/AGENTS.md`, discovers and de-duplicates configured/discovered Codex homes plus Pi and Kiro global instruction paths, and syncs atomically through `/api/agents-md` and `/api/agents-md/sync`. `get_agents_md_for_prompt()` injects the master into integrated chat providers; Codex and Kiro setup paths also include the shared instructions. The Workspace Todo panel’s Agent.md tab edits the master, runs sync, and reports target statuses/errors.
- **Kiro login from quota comparison:** `POST /api/kiro/login` starts Kiro CLI authentication, optionally logs out the existing session, and configures `KIRO_AUTH_PORTAL_URL` to a short-lived local portal route. The portal redirects to `https://app.kiro.dev` in Chrome Incognito and provides a pending account email to the extension helper, which assists on Kiro/Google sign-in pages. Completion clears usage cache and portal state; unsupported CLI interception returns a fallback note. The quota modal exposes this action beside each profile's existing controls.
- **Extra Kiro/AI Studio email accounts:** `GET/POST/DELETE /api/kiro-studio/accounts` validates and stores labeled email entries in `tui_config.json` under `kiro_studio_accounts`. The usage comparison modal manages these entries separately from Codex profiles and creates per-account Google AI Studio chooser and Kiro login buttons; removal only deletes the saved email entry.
- **Codex usage comparison and login**: The comparison modal creates profile rows before fetching quotas, loads each profile independently, and displays request progress; generation checks prevent late responses from updating a closed or refreshed modal. The login action passes the row's account email to `POST /api/codex/login`; the backend falls back to reading that profile's account email and appends it as the OAuth URL's `login_hint` when available. Login waits up to 12 seconds for app-server initialization. Short-lived app-server and login subprocesses are stopped with their child process trees; direct OAuth refresh and usage calls time out after 8 seconds, and the app-server quota fallback after 10 seconds.
- **Codex chat and comparison timeouts**: An integrated Codex turn errors after five minutes without app-server activity, including tool approval request processing as activity. Model comparison workers share a ten-minute join deadline; if it expires, the run requests cancellation before completion is reported.
- **Quota reset session warm-up**: The background usage monitor tracks weekly/monthly quota windows for Codex profiles, named Antigravity ACP profiles, and the default `agy` CLI account. It starts full windows on first observation, then watches for usage returning to full and applies a persisted local cooldown because Antigravity can report moving reset times for unused quotas. Snapshots and warm-up statuses are stored in the ignored local `tui_runtime_state.json`; the enable/disable preference remains in `tui_config.json`. Named Antigravity profiles warm up through `agy_acp_server.exe` (`session/new` → `session/set_config_option` → `session/prompt`) using each profile's isolated `acp_token.json`, because `agy.exe --print` ignores `GEMINI_HOME`/`AGY_ACP_FORCE_FILE_STORAGE=1` and always uses the system keyring login. Only Gemini models are targeted (Claude was removed since it is no longer listed), preserving returned model order so the newest model listed first is picked with `low` → `flash` → `medium` → other tier preference. The default `agy` CLI account still uses `agy --print --disable-slash-commands`. Codex 5-hour windows are skipped. Settings → AI Usage & Accounts can disable this behavior.
- **F5**: Refresh the current page. Capture-phase handling prevents xterm/browser focus from swallowing the shortcut.
- **Ctrl+F**: Open terminal output search when a terminal pane is focused.
- **Arrow Up/Down + Enter**: Navigate and select items in the F1 palette.

### 3. Mobile Controls (Right Side Buttons)
Buttons appear on the right side of each terminal pane:
- **× (top)**: Close pane
- **ESC**: Send escape key
- **^C**: Send Ctrl+C (interrupt)
- **▲**: Scroll up
- **▼**: Scroll down
- **◀**: Move cursor left
- **▶**: Move cursor right
- **+ (green)**: Add custom buttons
- **[Custom buttons]**: User-defined shortcuts (Tab, Enter, etc.)

Custom buttons:
- Click + to open modal
- Enter label and escape sequence (e.g., `\t` for Tab)
- Saved per project in localStorage
- Auto-restored on workspace load

### 4. Git Integration
Click git info badge in status bar to open Git modal:

**Main Features:**
- View changed files (staged/unstaged/untracked)
- Show per-file working-copy sizes and binary hints, plus the selected-file size total in the changed-files header
- Stage all changes: `git add -A` (includes moved files)
- Commit with message
- Auto-push after commit option
- Discard all uncommitted changes button

**Past Commits (collapsible section):**
- Toggle with › arrow to expand/collapse
- Shows last 10 commits (hash, time, message)
- **Rename** (✏️): Only on HEAD commit - amends commit message
- **Push** (⬆): Only on HEAD commit - pushes to remote
- **Checkout** (⏱): On older commits - time-travel to that commit
  - Puts you in detached HEAD state
  - Shows warning banner with "Return to latest" button
- **Return to latest** (↩): Returns to branch HEAD from detached state

**Backend Routes:**
- `GET /api/project/<project>/git/files` - Changed files
- `POST /api/project/<project>/git/commit` - Commit + push
- `GET /api/project/<project>/git/commits` - Last 10 commits
- `GET /api/project/<project>/git/diff?from=<ref>&to=<ref>` - Compare refs, scoped to the workspace folder
- `POST /api/project/<project>/git/commit/rename` - Amend HEAD commit
- `POST /api/project/<project>/git/checkout` - Checkout commit
- `POST /api/project/<project>/git/return-branch` - Return to branch
- `POST /api/project/<project>/git/push` - Push to remote
- `POST /api/project/<project>/git/restore-folder` - Restore the workspace folder's staged and working files to a commit snapshot
- `GET/POST /api/project/<project>/git/docs-context` - Build Git change context and a ready-to-send prompt for catching Markdown up to the selected commit range; returns the workspace Markdown inventory and documentation coverage metadata
- `POST /api/project/<project>/git/suggest-docs` - Update `.md` documentation from uncommitted diff, last commit (`HEAD`), or a custom prompt. Gemini models use the shared file-tool loop with workspace and Markdown path checks; `codex:*` models use the Gemini_CLI proxy with `workspace-write` rooted at the workspace. Changed Markdown is returned for preview and optional edits.
- `POST /api/project/<project>/git/save-docs` - Atomically write reviewed `.md` documentation updates into the workspace and invalidate cached Git status
- `POST /api/project/<project>/git/discard` - Discard all changes (`git restore` + `git clean`)

### 5. Bookmarks
- Save frequently used commands per workspace
- Mark as global to show in all workspaces
- Reorder by dragging
- Edit command, name, window title
- Quick execute from dropdown

### 6. Status Monitor
Shows for active workspace:
- CPU usage (all PTY processes)
- Memory usage (RSS)
- Active pane count
- Git info: branch, modifications, staged/unstaged, insertions/deletions

### 7. Scratchpad
- Floating notepad for quick notes
- Auto-saved to localStorage
- Draggable
- Markdown preview

---

## File Structure

```
C:\Users\nahid\delta\ms1\Terminal_TUI\
├── app.py                          # Flask server
├── templates/
│   └── index.html                  # Single-page frontend
├── static/
│   └── favicon.png
├── app.log                         # Server logs
└── Project_data/                   # Auto-created per workspace
    └── <workspace_name>/
        ├── profile.ps1             # Custom PowerShell profile
        └── history.txt             # PowerShell command history

C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\
├── projects.json                   # Workspace config (name, path, theme, bookmarks, etc.)
└── Project_data/                   # Per-workspace data (same as above)
```

---

## Codex Profile Management

Terminal TUI manages which Codex account is active through a separate PowerShell profile script:
- **Profile script location:** `~/.terminal_tui/codex_profile.ps1`
- **Main profile imports it:** User adds `. "$env:USERPROFILE\.terminal_tui\codex_profile.ps1"` to their PowerShell profile once
- **Backend route:** `POST /api/codex/set-profile` accepts `accountId` and updates the separate script
- **Auto-creation:** Script is created if missing; directory is created with `os.makedirs(..., exist_ok=True)`
- **Safe import:** Profile import is guarded with `Test-Path` check to prevent errors if file is deleted
- **Frontend behavior:** First-time setup shows a modal with copy-paste instructions for adding the import line to `$PROFILE`
- **Persistence:** The auto-managed script sets `$env:CODEX_HOME` and defines a `codex` PowerShell function. The function resolves the first `codex` application on `PATH`, invokes it with `--no-daemon`, and forwards `@args`; a missing executable produces a clear error. Foreground mode avoids Codex's daemon-directory privacy check for profile homes shared with other Windows users.

This design keeps the user's main PowerShell profile clean while allowing Terminal TUI to manage Codex accounts centrally.

## Configuration Files

### projects.json
Stores all workspace metadata:
```json
[
  {
    "name": "MyProject",
    "path": "C:\\path\\to\\project",
    "gitRemote": "https://github.com/user/repo.git",
    "category": "Work",
    "pinned": false,
    "theme": {
      "background": "#000000",
      "foreground": "#d1d5db",
      "cursor": "#3b82f6",
      "scrollbarColor": "#475569",
      "scrollbarIdleColor": "#2d3748"
    },
    "cardTheme": {
      "bgColor": "#161c26",
      "textColor": "#f1f5f9",
      "pathColor": "#94a3b8",
      "accentColor": "#2563eb"
    },
    "bookmarks": [
      {
        "command": "npm run dev",
        "global": false,
        "name": "Dev Server",
        "windowTitle": "",
        "color": "#D1D5DB",
        "iconSvg": "<svg viewBox=\"0 0 24 24\">…</svg>",
        "iconHoverMap": {
          "#3B82F6": "#22C55E"
        }
      }
    ]
  }
]
```

Terminal pane IDs and the active tab are stored in browser `localStorage`, not `projects.json`. A browser refresh reconnects to those terminal sessions. The Reset All Sessions action clears the saved tab state along with the sessions.

### profile.ps1 (per workspace)
```powershell
# System-managed section (auto-generated)
$global:PROJECT_ROOT_PATH = "C:\path\to\project"
Import-Module PSReadLine -ErrorAction SilentlyContinue
Set-PSReadLineOption -HistorySavePath "C:\path\to\history.txt"

function cd { ... }
function prompt { ... }

# User customization section
# Add your custom aliases, functions, environment variables below:
# Set-Alias ll Get-ChildItem
```

---

## API Endpoints

### Projects
- `GET /api/projects` - List all workspaces
- `POST /api/projects` - Add new workspace
- `POST /api/projects/<project>/duplicate` - Copy workspace files/settings into the next numbered sibling
- `DELETE /api/projects/<project>` - Delete workspace
- `POST /api/projects/customize` - Update workspace settings
- `POST /api/projects/<project>/pin` - Update only the workspace's pinned state
- `POST /api/project/<project>/git/sync-remote` - Clone saved remote into a missing workspace folder or fetch origin refs in an existing repository
- `POST /api/projects/reorder` - Reorder workspace list
- `POST /api/projects/<project>/layout` - Save split layout

### Bookmarks
- `POST /api/projects/<project>/bookmarks` - Add bookmark
- `DELETE /api/projects/<project>/bookmarks/<index>` - Delete bookmark
- `POST /api/projects/<project>/bookmarks/<index>/global` - Toggle global
- `POST /api/projects/<project>/bookmarks/<index>/edit` - Edit bookmark
- `GET /api/bookmarks/orphaned` - List unassigned global bookmarks
- `POST /api/bookmarks/orphaned/<index>/assign` - Assign an unowned bookmark to a workspace

Global bookmarks remain owned by a workspace until that workspace entry is deleted. Deleting the owner moves its global bookmarks into the top-level `orphaned_bookmarks` config list. The bookmark dropdown shows these entries dimmed and lets the user assign one to a workspace; assignment creates a global bookmark there. A one-time migration also recovers command roots with saved subcommands when no workspace still owns the root bookmark.

### Sessions
- `POST /api/session/<project>` - Start/connect terminal session
- `GET /api/agent/sessions?project=<workspace>[&all=1]` - List saved Codex, Pi, Kiro CLI, Antigravity CLI, and Freebuff conversations for one workspace or, with `all=1`, across configured workspaces and other detected folders; cross-workspace results include a resolved workspace name. Listing uses single-pass parsing (`_parse_agent_session_file_once`), `os.scandir()`, nested-root deduplication, and the ignored local `agent_session_index_cache.json` cache (keyed by `[st_mtime_ns, st_size]` with cached `normCwd`), including rough readable-text token estimates where available
- `GET /api/agent/session-context?project=<workspace>&agent=<agent>&sessionId=<id>&sessionPath=<path>` - Build editable context from a saved native session after validating its workspace and agent storage path
- `POST /api/agent/handoffs` - Link the source session ID and native transcript path in a short prompt, then create a linked native session in the target agent
- `DELETE /api/agent/session` - Permanently remove one validated native session file (and Kiro's transcript companion), retry transient Windows sharing violations and read-only permission failures, clear its index-cache entry, then update linked conversation state. Workspace ownership can fall back to a signature-matched cached `normCwd` after a workspace rename/move. Antigravity deletion also removes its summary row transactionally; SQLite connections are explicitly closed.
- `POST /api/agent/storage-cleanup` - Inspect or clean up local agent/chat storage. `dry_run` reports candidates without deleting or vacuuming. Cleanup removes empty nested Kiro v3 session folders, stale agent-session index entries, inactive Compare sandbox directories, and unreferenced Pi RPC JSONL transcripts older than five minutes; it also vacuums the Antigravity conversation summaries SQLite database. The response groups item counts and estimated/reclaimed bytes by category and includes per-item warnings where operations fail.
- `POST /api/session/<project>/stop` - Kill terminal session
- `GET /api/session/<project>/stats` - CPU/memory/git stats
- `POST /api/sessions/reset` - Kill all sessions + reset layouts

### Git (see section 4 above)
- `GET /api/project/<project>/git/rescue` - Inspect branch/HEAD, config/index health, lock files, interrupted operations, working-tree state, and `git fsck`
- `POST /api/project/<project>/git/rescue` - Perform confirmed `restore-config`, `rebuild-index`, `move-locks`, or `repair-origin-refs` rescue action

### Files
- `GET /api/project/<project>/files` - List directory contents
- `GET /api/project/<project>/file-content` - Read file content (1 MB limit)
- `POST /api/project/<project>/file-write` - Create a new file (errors if exists)
- `POST /api/project/<project>/file-overwrite` - Write file (create or overwrite)
- `POST /api/project/<project>/file-delete` - Delete file or folder
- `POST /api/project/<project>/paste-clipboard` - Paste files from Windows clipboard
- `POST /api/project/<project>/merge-apply` - Parse and apply `@@FILE/@@MODE/@@END` AI response blocks
- `POST /api/images/temp` - Upload temporary image

### Misc
- `GET /api/ai/proxy-status` - Check (and optionally auto-start with `?ensure=1`) the local `Gemini_CLI` failover proxy
- `GET /api/ai/models` - Return working Gemini and `codex:*` models from `Gemini_CLI/working_models.json` (written by `/test`, falling back to `model_usage_counts` minus `hidden_models`), plus any extra `codex:*` models from the live proxy
- `POST /api/agent/session-title/suggest` - Suggest a concise session title via the local `Gemini_CLI` proxy (supports Gemini failover and `codex:*` models)
- `POST /api/ai-command` - Run AI command helper (Gemini branch and `codex:*` models route through the local `Gemini_CLI` proxy; Gemini tool declarations are skipped for `codex:*`)
- `GET /api/fonts` - List system fonts
- `POST /api/open-explorer` - Open path in Windows Explorer
- `POST /api/open-t3code` - Launch or focus T3 Code and open a registered workspace with its CLI
- `POST /api/open-in-app` - Open a registered workspace in **T3 Code**, **Antigravity**, **Kiro**, or **Codex** (`t3code`, `antigravity`, `kiro`, `codex`; `chatgpt` accepted as an alias for `codex`)
- `POST /shutdown` - Shutdown server

---

## Code Merger (Status Bar Feature)

A self-contained AI prompt-prep and response-apply workflow built into the status bar popover.

### Entry point
Click the cyan `⇅` button (`#code-merger-btn`) in `#subprocess-monitor`.

### PREP flow
1. `cmLoadFiles()` — recursively fetches files via `/api/project/<project>/files`, filters through `_cmExcludePatterns` via `cmIsExcluded()`, restores saved selection from `localStorage` (`cm-selected-<project>`) if present or auto-checks text/code extensions.
2. User checks/unchecks files (selected items sort to the top live and persist automatically), optionally adds exclusion patterns, writes a task description, or clicks `#cm-ai-suggest-btn` (`cmAiSuggestFiles()`) to call `POST /api/project/<project>/code-merger/suggest-files` and auto-check important files via Gemini.
3. `cmGeneratePrompt()` — fetches each checked file's content via `/api/project/<project>/file-content`, assembles the `@@FILE/@@MODE/@@END` format guide + task + file blocks into `_cmPromptText`.
4. Copy to clipboard via `cmCopyPrompt()`.

### MERGE flow
1. User pastes AI response into `#cm-response-input`.
2. `cmParseResponse()` — client-side parse to preview blocks (no writes).
3. `cmApplyResponse()` — POSTs `{ response, backup }` to `/api/project/<project>/merge-apply`.
4. Backend parses blocks, applies changes with optional `.bak` backups, returns `[{file, status, mode, message}]`.
5. Results rendered as `✅`/`❌` rows with error detail.

### Exclusion pattern matching (`cmIsExcluded`)
- `folder/` → matches any path segment equal to `folder`
- `*.ext` → extension match
- otherwise → substring match on full relative path

---

## External AI Proxy Dependency (`Gemini_CLI`)

Terminal TUI does **not** manage Gemini API-key failover or `codex:*` suggestion execution itself. It delegates to the background HTTP proxy started from `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py --proxy`.

- **Config & Auto-start:** `_get_gemini_proxy_config()` reads `GEMINI_PROXY_URL` / `GEMINI_PROXY_KEY` env vars, then `tui_config.json` `gemini_proxy` (`{ "enabled": true, "auto_start": true, "url": "http://127.0.0.1:8765", "key": "pi-local-secret" }`). `_ensure_gemini_proxy_running()` checks TCP reachability at startup and before proxied requests; if down on loopback, it spawns `gemini_cli.py --proxy` with `GEMINI_ACCOUNTS_PASSWORD` (from env, `tui_config.json` `gemini_proxy.password`, or `gemini_live_config.json` `cli_api_password`) and `GEMINI_PROXY_KEY` passed via environment variables (no `--password` CLI arg), logging to `gemini_proxy.log`.
- **Model dropdowns:** `GET /api/ai/models` reads `Gemini_CLI/working_models.json` (written by `/test`, overridable via `GEMINI_CLI_WORKING_MODELS_PATH`, falling back to `model_prefs.json` `model_usage_counts` minus `hidden_models`) plus any extra `codex:*` models from the proxy. Hidden visibility state is persisted server-side in the gitignored `hidden_models.json` (`GET/POST /api/ai/hidden-models`) so both `localhost` and LAN IPs stay in sync. It feeds the shared `_populateAISuggestModelSelect()` helper (`.ai-suggest-model-select`, grouped under **Gemini (Failover)** and **Codex CLI**) across:
  - AI Copilot popover (`#ai-model-dd-menu` / `#ai-model-select` via `fetchDynamicModels('gemini')`)
  - Git commit & `.gitignore` suggestions (`#git-ai-model-select` via `populateGitAIModelDropdown()`)
  - Rclone ignorelist suggestions (`#rclone-ai-model-select` via `populateRcloneAIModelDropdown()`)
  - Code Merger file suggestions (`#cm-ai-model-select` via `populateCodeMergerAIModelDropdown()`)
  - Agent session title suggestions (`#agent-session-title-model-select` via `populateAgentSessionTitleModelDropdown()`)
  - GitHub Projects modal AI commit suggestions (`#github-projects-ai-model-select` via `populateGitHubProjectsAIModelDropdown()`, shares `git-ai-commit-model`)
- **Suggestion & command endpoints routed through `_build_gemini_generate_url()`:**
  - `/api/agent/session-title/suggest`
  - `/api/project/<project>/git/suggest-commit`
  - `/api/project/<project>/git/suggest-ignore`
  - `/api/project/<project>/code-merger/suggest-files`
  - `/api/project/<project>/rclone/suggest-ignore`
  - `/api/ai-command` (Gemini branch; `codex:*` skips Gemini tool schemas)
- **Timeout behavior:** `codex:*` requests use longer timeouts (120–150s) than Gemini requests (30–90s).
- **Shared tool catalog & execution:** `/api/ai-command` no longer uses a local `ai_tools.py` (removed). `_load_gemini_cli_tools()` imports `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py` (override via `GEMINI_CLI_SCRIPT`) once under a lock and reuses `FUNCTIONS` + `execute_tool()` via `_get_shared_gemini_tools()`, `_get_shared_openai_tools()`, and `_execute_shared_tool()`.
- **Direct fallback:** Setting `"gemini_proxy": { "enabled": false }` in `tui_config.json` falls back to `generativelanguage.googleapis.com` using the supplied `api_key`.
- **AI Copilot & Model Visibility UI cleanup:** For the `gemini` provider, `#ai-acc-label-dd-container` (account-profile selector in `#ai-copilot-popover`) and `API Settings` / `🧪 Test All Models` / `#ai-modal-label-selector` in `#ai-model-filter-modal` are hidden and replaced with a **Managed by Gemini CLI (/test & Failover Proxy)** badge; they remain active for `groq`, `morph`, and `openrouter`.

## Integrated Chat GUI Architecture (`chat_backend.py` + `static/chat.*`)

Terminal TUI embeds a zero-build chat view alongside the terminal panes, toggled per active workspace via `#tui-chat-toggle-btn` (`#terminal-wrapper` ↔ `#tui-chat-panel`).

- **AI Studio workspace bridge, merger, and Run tab:** `app.py` injects workspace resolution and Gemini CLI tool helpers into `browser_backend.py`. The Manifest V3 extension panel (`ai_studio_extension/content.js`) provides Bridge, Merger, and Run tabs, plus a toolbar popup (`popup.html`/`popup.js`) to enable/disable the widget and reset position. Searchable project/model pickers and project file selections persist in Chrome storage. The workspace picker is searchable and keyboard navigable; the projects endpoint combines configured and temporary workspaces, deduplicates names case-insensitively, and orders pinned workspaces before temporary workspaces, marking temporary entries with a lightning badge. If active-workspace resolution misses the extension's cached list, it refreshes from the projects endpoint and retries. Chat reports the active workspace through `POST /api/browser/aistudio/active-project`; the extension's Sync control polls this route and follows project changes until the user manually selects another project. The compact pill exposes the picker, Sync, Grab, Apply, and expand controls; drag completion is distinguished from clicks so repositioning does not activate controls. `/api/browser/aistudio/bookmarked-models` stores separate Chat and Copilot bookmark lists in `Project_data/_bookmarked_models.json` and returns a de-duplicated combined list used by the extension's Starred provider filter. The inventory route returns file byte sizes for approximate token totals; configurable giant-file skipping prunes over-threshold files from selections and bulk select. Bridge routes parse `[[TUI_TOOL]]` or fenced `tui-tool` calls, execute workspace tools, and return results; shell arguments normalize to `cmd`. Read mode filters mutation and Ask mode gates it on approval. Merger supports selected-file prompt generation via Gemini generation or `chat_backend.run_oneshot_model_prompt()` for Pi, Kiro, Ollama, Live, and Codex, then `@@FILE` preview/apply with optional backups; failed patch anchor context can be copied or inserted into the AI Studio prompt for correction. Run executes workspace commands through the existing code-merger command route using PowerShell, pwsh, cmd, Python, Bash, or sh. The `browser_js` mode sends code from the content script to the extension background service worker, which dispatches it with `chrome.userScripts.execute` in the AI Studio page's `MAIN` world; the correlated page response returns within 15 seconds with captured console output/errors. `aistudio_net_hook.js` provides the console-capture wrapper and built-in `@diag` page report; Chrome 138+ requires the extension's **Allow User Scripts** permission because AI Studio enforces Trusted Types. **Grab & Run** parses separate `[[TUI_RUN:]] <shell>` / `[[TUI_RUN_END]]` blocks, accepts browser JavaScript aliases (`js`, `javascript`, `browser`, `browser_js`), runs blocks sequentially, and copies combined formatted output. Workspace commands require a selected project; page JavaScript does not. CORS is restricted to AI Studio, localhost, and extension origins. The extension detects the current Playground account and observes generated turns and estimated token counts. `aistudio_net_hook.js` runs at document start in the page main world and passively monitors fetch/XHR metadata, emitting request start/end IDs, model IDs, and generation HTTP 429 statuses to `content.js`; it also keeps a bounded recent warning/error/rejection ring buffer for diagnostics. Usage counts distinct generation requests at start, pairs request completion with pending-turn state, and uses AI Studio token-count elements before accessible-label fallbacks for input estimates, selecting the largest matching count. Turn extraction prefers outer `ms-chat-turn` elements and falls back to `.chat-turn-container` only when outer elements are absent. Output tokens are estimated incrementally from reply growth and synced while generation streams; pending turns use delayed settlement checks for late-rendered replies and request completion. Failed requests with no added reply reverse request and input/output token deltas, so the usage route accepts signed token changes while clamping resulting stored totals at zero. Learned daily caps retain the larger of the prior and newly observed counts. URL parameters and dedicated model selectors remain model-detection fallbacks. The content script handles extension-context invalidation by stopping tracker observers/timers and prompting for a page refresh. Usage supports manual selection/addition of tracked models, re-attributes a just-started turn when its network model arrives, and inspects visible AI Studio alert/snackbar/error elements for quota messaging rather than assistant reply text. It syncs per-account/per-model counters and configurable or learned caps through `GET/POST /api/browser/aistudio/usage`. The route serializes access with a lock, persists JSON atomically in `Project_data/_aistudio_web_usage.json`, and rolls daily counters at midnight America/Los_Angeles while retaining all-time request totals and cap settings.
- **AI Studio usage turn/model stabilization:** Usage text extraction removes thought sections and UI chrome from cloned outer model turns, skipping thought-only turns. Pending generation estimates are finalized only after reply text remains stable across checks. Current document model metadata is preferred over stale network state, while a manual model selection pins that model against poll updates; the network hook omits unrelated `MakerSuiteService` traffic.
- **Blueprint registration:** `app.py` registers `chat_bp` from `chat_backend.py` and injects `load_projects_config`, `project_path_for_runtime`, `_load_models_from_usage_counts`, `_get_gemini_proxy_config`, `_ensure_gemini_proxy_running`, `_load_gemini_cli_tools`, and `_codex_home_for_account_id`.
- **Storage:** Per-project chat threads live in `Project_data/<project>/chats/*.json` (safe slug fallback when a project name contains invalid path characters); unsent composer text and ordered image segments are saved per project and chat in browser `localStorage`; uploaded files/images live in `chat_uploads/`; chat settings live in `chat_config.json`; the default prompt-snippet list is maintained in tracked `json/snippets.json`.
- **Thread summary indexing:** The persistent per-project summary index reuses entries by file signature and updates incrementally. Summary records normalize `thread_kind` to chat, compare, dialogue, or game; non-chat summaries derive their preview, interaction count, and compact Arena metadata from the saved arena state, including participating models/providers and mode-specific outcome or topic fields.
- **Prompt snippets and docs-drift notifications:** `chat_backend.py` loads snippet records from `json/snippets.json` into `chat_snippets` whenever chat configuration is loaded, overriding any snippet list from `chat_config.json`; missing, malformed, or unreadable files produce an empty list. `GET /api/chat/snippets` returns normalized records, while `POST /api/chat/snippets` normalizes the submitted list and atomically writes the tracked file. `POST /api/chat/snippets/reorder` atomically saves the complete order submitted after drag-and-drop. The separate `chat_notify_docs_toast` boolean is stored in chat configuration and defaults to enabled.
- **Chat telemetry:** Completed provider turns and Arena winner selections are recorded in the local gitignored `chat_telemetry.json`. Event records include project, provider/model, source, elapsed time, estimated input/output tokens, tool-call counts/errors, retries, and error/stopped status. `GET /api/chat/telemetry?range=<today|7d|30d|all>&project=<name>` returns filtered provider/model summaries and Arena results; `POST /api/chat/telemetry/backfill` imports metrics from saved active and settled chat JSON, deduplicating by project, thread, and message ID. Storage is bounded to 5,000 events and 1,000 Arena wins. Token counts are estimates based on message text and tool payloads.
- **Cross-workspace prompt history:** `GET /api/chat/prompt-history` scans a bounded set of newest chat JSON files (newest 80 globally plus up to 25 from the active project), includes text prompts and attachment-only user messages, and returns up to 200 newest entries. Entries carry attachment metadata, inline image segments, and referenced skills; deduplication uses prompt text plus attachment name/path/type signature. The frontend binds Ctrl+ArrowUp/Down to browse and restore rich prompt content while preserving/restoring the complete composer draft and its attachment/reference state.
- **Queued sends:** `GET` and `PUT /api/chat/queued-sends` read and atomically replace the shared pending/auto-send queue in `json/queued_sends.json`. The frontend loads it during Chat initialization and debounces saves after queue state changes; a process-local lock protects file reads and writes.
- **Thread creation:** `_create_chat()` selects an explicit model first, then a matching configured provider default, then a warm provider model cache, and finally the configured fallback. It avoids synchronous CLI model discovery during thread creation. The frontend passes selected composer state when first send creates a thread and preserves that draft context.
- **Active workspace icon:** Chat refreshes the workspace icon map from `GET /api/projects` and applies the active project's configured icon to the workspace selector via `GET /api/project/<project>/icon?path=...`. A mutation observer reapplies the icon if the selector rerenders, and project switches trigger a refresh.
- **Orchestration inputs and review:** Scout/review steps receive the user's attachments and ordered segments, and every implementation agent receives copies of those attachments and segments. Eligible providers also receive active skill instructions. Automatic review gathers working-tree status and tracked diff, then adds bounded previews for up to 12 untracked files (text previews capped at 64 KiB per file and 6,000 characters total); binary and oversized files are listed without content. The settings preview's Lock picks action disables adapting the implementation step to the composer model.
- **Provider session context recovery:** When a saved Codex or Kiro provider session is absent or no longer resumable, the backend builds a bounded reseed briefing from the saved conversation summary and recent messages. It includes attachment names and compact tool-call details, then starts a fresh provider session with that context while preserving the Terminal TUI chat history. Kiro session transcript counts are checked when available to distinguish a resumable session from one needing recovery.
- **Orchestration workflow controls:** Scout, implementation, and review each have configurable effort and model settings; reusable presets are persisted in `chat_config.json`. Implementation count is configurable from one to five, defaults to one, and is saved globally or with a preset. An adaptive implementer setting is also persisted globally or in presets; it asks Scout to choose one implementer for small, sequential, tightly coupled, or overlapping-file work, and two to five only for independent tasks with strictly disjoint file assignments. When multiple implementers are selected, Scout output can define titled task blocks with optional file assignments; the backend runs these implementation steps concurrently and tags streamed text/tool events with step IDs so the frontend keeps each agent's output and status distinct. Orchestrated `token`, `tool_start`, `tool_result`, and `approval_required` SSE events are tagged with the originating step ID when one is not already present; plan approval tool events are exempt, and existing IDs are preserved. Orchestration-generated step headers and warning text also carry their step IDs. Optional auto-fix loops review and implementation up to the configured 1–3 fix limit, while the review's targeted Fix action starts an orchestration run without repeating Scout. Live orchestration step events expose current provider/model and step status, and each step's expanded/collapsed state is tracked in the frontend.
- **Orchestration fallback and browser context:** Scout and Review can retry on a configured, enabled provider/model after primary rate-limit or CLI failures. When enabled and the Browser pane is open, orchestration can add captured active-tab console warnings/errors and failed network requests to Scout and Review input; capture is read-only and bounded to recent entries.
- **Model routing:**
  - **Gemini:** Streams through the local `Gemini_CLI` failover proxy (`streamGenerateContent`), executes tools via `FUNCTIONS` / `execute_tool()`, and reads `Gemini_CLI/tools.json`, `skills/*.md`, and `account_usage.json`. `codex:*` entries from `Gemini_CLI` are filtered out of the Gemini group.
  - **Codex:** Spawns `codex --no-daemon app-server --listen stdio://` directly over JSON-RPC (respecting the selected Codex account ID or `~/.terminal_tui/codex_profile.ps1`). Uses `initialize` → `model/list`, `thread/start` / `thread/resume` (persisted as `codex_thread_id`), `turn/start` (with native `localImage` inputs), streaming `item/agentMessage/delta`, live tool items (`commandExecution`, `fileChange`, `mcpToolCall`, `webSearch`), server-initiated approval requests (`Ask approval` mode), and `turn/interrupt`.
  - **Pi:** Discovers the installed Pi CLI model catalog via `pi --list-models`, then runs the selected provider/model with Pi's JSONL RPC protocol and the user's existing Pi auth, extensions, and tools. Chat sessions persist under `Project_data/<project>/chats/pi_sessions/`; image inputs use Pi's native RPC image format. Read-only mode limits Pi to read/search/list tools; Ask approval loads a small extension that bridges each Pi tool preflight into the chat approval card.
  - **Orchestration:** The configured step runner supports Pi alongside Gemini, Codex, Kiro, and Live. Pi may run the Scout step in read-only mode or the implementation step with the thread's access mode; implementation can use Pi's configured auto-continue behavior for truncated or overload responses.
  - **Kiro:** Discovers models via `kiro-cli chat --list-models --format json` (120s cache, with effort-level metadata matching T3 Code's mapping), then runs each turn against `kiro-cli acp --agent-engine=v3 --auth-method=cli` over JSON-RPC stdio using `kiro-cli`'s own auth store. Sessions persist via `kiro_session_id` (`session/load` / `session/new`). Maps UI access modes to ACP `mode` (`plan` vs `vibe`) and `autopilot` (`on` for full access, `off` for ask/read), applies `model` and `effortLevel` via `session/set_config_option`, streams `agent_message_chunk`, `agent_thought_chunk`, and `tool_call`/`tool_call_update`, bridges `session/request_permission` inline (preferring `allow_once` over `allow_always`), and supports `session/cancel`. `kiro_session_id` is cleared when switching providers, resetting, deleting, truncating, or editing messages.
- **Routes (`/api/chat/*`):** `config`, `models`, `tools`, `skills`, `usage`, `telemetry`, `telemetry/backfill`, `snippets`, `accounts/quota`, `accounts/select`, `projects/<project>/threads`, `projects/<project>/threads/<chat_id>`, `projects/<project>/threads/<chat_id>/summarize`, `projects/<project>/threads/<chat_id>/messages/<msg_id>/restore-version`, `projects/<project>/saved`, `projects/<project>/saved/<item_id>`, `projects/<project>/files`, `projects/<project>/file`, `open-url`, `uploads`, `uploads/<filename>`, `stream`, `stop`, `approve`, Side-by-Side Compare (`compare/stream`, `compare/stop`, `compare/<compare_id>/diff`, `compare/<compare_id>/apply`, `compare/<compare_id>/undo-apply`, `compare/<compare_id>/cleanup`), Agent Dialogue (`dialogue/stream`, `dialogue/stop`, `dialogue/pause`, `dialogue/inject`, `dialogue/save`), and Game Arena (`game/stream`, `game/stop`, `game/pause`). Dialogue and game runs use provider-neutral model turns and keep their active transcript or board state, pause/cancel controls, and streamed events in process memory. Dialogue accepts Off, Read-only, Ask approval, or Full access modes; tool events and approval requests stream to the client, `/approve` resolves dialogue approvals against the shared dialogue run state, and stopping a dialogue denies outstanding approvals. Tool-call records and summaries are retained in dialogue transcript entries and saved chat messages. Dialogue can queue moderator input and save its transcript as a regular chat thread. Game Arena validates built-in game moves and supports referee-judged custom rules and workspace CLI adapters. Chess state includes the board, side to move, castling and en-passant rights, move counters, captures, repetition counts, check status, and result; its built-in rules cover legal moves and standard checkmate/draw conditions. Saved items are workspace-scoped; the collection route lists or creates saved replies/code blocks and the item route updates metadata or deletes an item. The quota summary route reads cached/refreshed Codex and Kiro account usage; account selection updates the active chat account. Telemetry summarizes bounded locally stored turn and Arena metrics and can backfill completed messages from saved threads. Prompt snippet definitions are stored in tracked `json/snippets.json`; the snippets API normalizes writes and persists them atomically. The restore-version route restores a saved message snapshot or forks from it; snapshots are bounded to 20 versions per message and strip transient state and inline image data. Fork metadata is included in thread summaries for list presentation. The project file route validates files against the active project; its chat-link POST action opens HTML files in Chrome and other files with their Windows default app. `POST /api/chat/open-url` accepts only HTTP/HTTPS URLs, opens them with the host's default browser for localhost clients, and tells LAN clients to open them in their own browser.
- **Frontend:** `static/chat.css` and `static/chat.js` (loaded by `templates/index.html`) reuse `marked` for Markdown rendering and hook `restoreTerminalLayout` and `goHome` to keep the active project and thread rail synchronized. The contenteditable composer serializes ordered text/image segments; image thumbnails remain in the attachment strip while inline filename links mark their locations. Manual drag order is saved as supplied, including locked threads, while lock-slot handling remains in new-thread registration/list merging. Active model changes patch the thread card immediately, stream updates patch message content incrementally to preserve UI state, and completed runs clear message loading indicators before the final state refresh. Message edit history supports restoring a saved version in the current thread or creating a fork. The arena mode selector switches between Compare, Agent Chat, and Game Arena. Dialogue and game panels each have independent model/persona and run controls; dialogue provides a persistent four-mode workspace tool selector, renders streamed tool cards and approval prompts within each agent turn, and includes tool records in saved transcript messages, while game mode renders a board, score, status, and move log. Chess renders an 8×8 board with rank/file coordinates, piece colors, captured pieces, last-move highlighting, side-to-move, check, and material balance.
- **Message stream rendering:** `.tchat-msg` uses normal browser rendering and sizing. Each message render rebuilds the message stream from the current message list and summary. Open tool-card IDs are captured before replacement and restored to matching cards in the new stream.
- **Message actions and references:** `static/chat.js` distinguishes temporary message IDs prefixed `tmp_` from persistent IDs when rendering action controls. Copy remains available for identified messages during streaming, while persistent pin/save and other message actions are reserved for non-streaming state; completed assistant messages can retain copy and pin/save controls when the full action row is hidden. Composer-selected workspace files are appended to the outgoing attachment list as `{type: "file", name: "@<path>", path, source: "workspace"}` entries. Highlighted chat selections travel as quote references with `id`, `msg_id`, `role`, and `text`; the stream accepts at most 12 references and bounds each quote to 4,000 characters. The backend stores compact quote descriptors on the user message and adds formatted quoted text to provider prompt attachments. Composer drafts and queued sends carry quote references, and rendered quote cards/chips can navigate to the original message.
- **Stream and transient state handling:** Provider SSE events are parsed into `(event_name, data)` pairs before frontend processing, and empty/unparseable events are skipped. Context notices rerender only when their run still matches the active project and thread. Draft editing state and referenced-agent state are reset when their associated chat flows finish or clear. The Gemini Live bridge observes the HTTP response's `close` event and only finalizes a turn for an unfinished response, so a normally completed response is not mistaken for a client disconnect.

## WebSocket Handlers (namespace /pty)

```javascript
// Client → Server
socket.emit('join-session', { project, paneId, useRealDirName })
socket.emit('pty-input', { project, paneId, data })
socket.emit('resize', { project, paneId, cols, rows })

// Server → Client
socket.on('pty-output', { data })
socket.on('pty-output', { eof: true })
socket.on('session-ready', { name, paneId, path })
```

---

## LocalStorage Keys

Per-workspace:
- `custom-btns-<project>` - Custom terminal button shortcuts
- `scratchpad-<project>` - Scratchpad content

Global:
- `terminal-font-family` - Font choice
- `terminal-font-size` - Font size
- `use-real-dir-prompt` - Use real dir name in prompt
- `workspaces-order` - Custom workspace order

---

## Running the App

**Requirements:**
- Python 3.x
- Flask, Flask-SocketIO, winpty
- Windows (for WinPTY)

**Start:**
```bash
python app.py
```

**Access:**
- Local: http://127.0.0.1:5577/
- Network: http://<local_ip>:5577/

**Config:**
- Set `TERMINAL_TUI_DEBUG=1` env var to enable debug mode

---

## Code Style & Patterns

### Backend (app.py)
- Flask routes follow RESTful patterns
- All git commands run in `git_root` (repo root) with `pathspec` for workspace subfolder
- `creationflags=0x08000000` on Windows to hide console windows
- Error handling returns JSON with `{"error": "message"}`

### Frontend (index.html)
- No build step - pure vanilla JS
- Xterm.js for terminal rendering
- Socket.IO for real-time communication
- All modals use `.modal-overlay` + `.modal-content` classes
- Mobile controls use absolute positioning with `right: 6px`
- CSS custom properties for theming (`var(--bg-main)`, etc.)

### Terminal Sessions
- Each session = TerminalSession instance in `active_sessions` dict
- Key format: `<project>` (main pane) or `<project>::<pane-id>` (split panes)
- PTY process spawns PowerShell with custom profile
- Background thread reads PTY output and broadcasts via Socket.IO
- Session cleanup on disconnect/close

---

## Common Workflows

### Adding a New Workspace
1. Click + in sidebar
2. Enter name + folder path
3. Creates entry in projects.json
4. Creates profile.ps1 in Project_data/<name>/
5. Click workspace card to spawn terminal

### Duplicating a Workspace
1. Select a workspace and use the duplicate icon beside the workspace controls.
2. The backend copies files into the next available numbered sibling folder (`name-2`, `name-3`, …), omitting `.git`, virtual environments, dependency folders, caches, and common build output.
3. A separate workspace is registered with the source category, theme, and bookmarks; its terminal layout starts fresh.
4. The new workspace is selected and gets a new per-workspace profile when its terminal starts.

### Customizing Workspace
1. Right-click workspace card → Customize
2. Change name, path, category, theme, card colors
3. Pin to top if desired
4. Name/path changes kill active session (clean restart)

### Using Git Integration
1. Click git badge in status bar
2. Review changed files
3. Write commit message
4. Check "Stage all changes" (uses `git add -A`)
5. Check "Push after commit" if desired
6. Click Commit button
7. Expand "Past Commits ›" to manage history

### Adding Custom Mobile Buttons
1. Click green + button on terminal right side
2. Enter label (e.g., "Tab")
3. Enter key code (e.g., `\t`)
4. Click Add Button
5. New button appears below + button
6. Saved in localStorage per project

---

## Troubleshooting

**Terminal not connecting:**
- Check if PowerShell is in PATH
- Check app.log for PTY errors
- Verify workspace path exists

**Git commands fail:**
- Ensure workspace folder is inside a git repo
- Check git is in PATH
- Run `git rev-parse --show-toplevel` in workspace folder manually

**Layout not saving:**
- Check projects.json is writable
- Verify `POST /api/projects/<project>/layout` succeeds

**Custom buttons not restoring:**
- Check localStorage quota
- Verify key format: `custom-btns-<project_name>`
- Check console for errors

---

## Recent Changes (2026-07-03)

1. **Git add -A**: Changed from `git add .` to `git add -A` to handle moved files
2. **Past commits section**: Added collapsible section with last 10 commits
3. **Commit rename**: Only HEAD commit can be renamed (git commit --amend)
4. **Checkout commits**: Time-travel to any past commit with detached HEAD warning
5. **Discard changes**: Added button to run `git restore` + `git clean`
6. **Mobile controls**: Added ESC, Ctrl+C, ← →, and + buttons
7. **Custom buttons**: Modal to add user-defined shortcuts per project
8. **UI polish**: Compact git modal, single-line commit rows, chevron toggle arrow

---

## Future Enhancements

- [ ] Multi-user support (auth)
- [ ] Remote SSH connections
- [ ] Terminal tabs within panes
- [ ] More git operations (stash, branch switching, merge)
- [ ] File explorer sidebar
- [ ] Code editor integration
- [ ] Theme marketplace
- [ ] Export/import workspace configs
- [ ] Linux/Mac support (replace WinPTY with node-pty)

---

## License & Credits

**Author**: Built with Kiro AI assistance  
**Created**: 2026  
**Dependencies**:
- [Xterm.js](https://xtermjs.org/) - Terminal emulator
- [Flask](https://flask.palletsprojects.com/) - Python web framework
- [Socket.IO](https://socket.io/) - Real-time communication
- [WinPTY](https://github.com/rprichard/winpty) - Windows PTY wrapper
