# Feature Specifications

## Gemini Live Bridge Restart
The global restart control opens a menu with **Restart Terminal TUI** and **Restart Live Bridge**. The bridge action calls `POST /api/live-bridge/restart`, stops a listener on port `18766` when possible, launches `gemini_live_bridge.mjs` with Node.js, and checks `/health` for up to six seconds. The menu closes on outside click or Escape and reports success or failure with a toast.

**Implementation:** `templates/index.html` (`#restart-action-wrap`, `#restart-action-menu`), `static/js/05_bookmarks_layout.js` (`restartLiveBridge()`), `app.py` (`api_live_bridge_restart()`).

## Chat Queued Sends and Rich Prompt History
The integrated Chat composer persists pending drafts and messages waiting for automatic send through `GET`/`PUT /api/chat/queued-sends`; the backend stores the queue in `json/queued_sends.json` and the client restores it during Chat initialization. Cross-workspace prompt history includes user messages that contain attachments even when their text is empty, preserves attachment metadata, inline image segments, and referenced skills, and deduplicates entries using prompt text plus attachment identity. Browsing history restores the message content and chips; returning past the newest history entry restores the complete composer draft, including attachments and file, skill, thread, and element references.

**Implementation:** `chat_backend.py` (`/api/chat/queued-sends`, `/api/chat/prompt-history`), `static/chat.js` (`loadQueuedSends()`, `persistQueuedSends()`, `applyPromptHistoryItem()`, `captureComposerDraftObject()`, `restoreComposerDraftObject()`).

## AI Studio Web Usage in Chat Usage Dialog
The Chat Usage dialog includes an **AI Studio Web** tab for usage recorded by the AI Studio Chrome extension. It fetches `/api/browser/aistudio/usage` when selected and provides a manual refresh. A quota ring summarizes combined capped usage, or the share of exhausted models when no caps are available. Summary cards show today's and all-time request totals, estimated input/output tokens for today, and either exhausted models or the top model. Account breakdowns are ranked and visualized with proportional bars; a Today/All Time toggle switches the metric and defaults to today when requests exist, otherwise all-time. Model usage is aggregated across accounts for a daily request donut and per-model quota/token bars. Account/model rows retain exhaustion status and configured or learned daily caps. The selected main usage tab is remembered in browser local storage.

## Workspace Todo & Markdown Notes
Each workspace has a shared checklist and Markdown notes stored in `Project_data/<workspace>/todo.json`. The sidebar Todo panel supports adding, completing, deleting, reordering, and sectioning tasks, editing notes, importing Markdown checklists, and copying the rendered list as Markdown. While adding a task, section chips select General or an existing section; **+ Section** opens an inline field to create and select a new section. Deleted items can be restored from the workspace Todo trash or permanently removed. A badge shows pending task count (or a note indicator when no tasks remain). Existing browser-local scratchpad notes are migrated into the workspace file when opened.

Agents can read and update the same workspace todo through the `tui_todo.py` CLI or `/api/todo/<project>` routes. Supported CLI operations include list/Markdown output, add, done/undone, remove, clear completed, notes set/append, Markdown import, and agent-readable summaries. Chat agent system instructions include the current workspace todo summary.

The panel’s **Agent.md** tab edits a single shared global `AGENTS.md` at `md/AGENTS.md` and syncs it to discovered Codex account homes, Pi Agent, and Kiro CLI instruction locations. Gemini, Live, Ollama, and chat providers that do not load global instructions natively receive the master text in their chat instructions. The tab shows per-target sync status and supports manual re-sync.

## Cross-Workspace Conversation Switcher
**Status:** ✅ Implemented
**Description:** F2 opens a searchable palette of recent conversations across workspaces. The refreshed palette matches the F1 Quick Open visual style and provides filters for all conversations, the active workspace, or hiding documentation-update threads. Unfiltered results group by recency (Today, Yesterday, This week, Earlier); search highlights matching title text and the header shows the filtered result count. Rows include title, current-thread and documentation labels where applicable, workspace, provider/model, relative update time, and message count. Arrow keys select a result, Enter opens it, and Escape/F2 closes the palette.

## Bounded File Line Reading Tool
**Status:** ✅ Implemented
**Description:** Gemini CLI models can inspect a one-based line range from a local text file without loading the entire file. The default range is lines 1–200, and each call returns at most 500 lines with line numbers.
**Implementation:** `gemini_cli.py` registers `read_file_lines` in the shared function catalog and dispatches it through the normal workspace-relative path resolver. Missing files, directories, empty ranges, and read failures return descriptive results.
## Shared Browser Interface for Chat and Agents
**Status:** ✅ Implemented
**Description:** Integrated Chat includes a persistent Chromium browser pane. Chat providers and terminal shells can use the same live browser instance, sharing tabs, cookies, console output, and captured network errors. Its start panel lists discovered localhost services as clickable ports, grouping development and application listeners separately from system/background listeners; the latter group is collapsed by default.
**Implementation:** `browser_backend.py` provides local Chrome DevTools Protocol control and lifecycle management; `tui_browser.py` exposes browser actions to command-line agents. Local port discovery labels preferred ports, classifies known development/application and system process names, sorts app ports first, and returns up to 28 results. `static/chat.js` renders labeled port chips and the collapsible system group; `static/chat.css` styles the groups and lets the start panel scroll when needed. Routes are registered by `app.py`. The CDP WebSocket client uses the Python standard library.

## Cross-Workspace Agent Session Picker
The Agent Session Picker can show saved Codex, Pi, Kiro CLI, Antigravity CLI, and Freebuff sessions from every configured workspace and other detected folders. **All workspaces** switches from the default active-workspace scope to the cross-workspace list; each result shows its workspace name, and search matches that name. Counts, empty states, and individual or bulk deletion follow the selected scope. The default view remains scoped to the active workspace.

**Implementation:** `static/js/02_terminal_agents.js` adds the scope toggle, result labels, workspace-aware filtering, and `all=1` requests; `templates/partials/panels.html` defines the stable toggle control. `app.py` resolves workspace names from session working directories and enables cross-workspace listing and deletion.

## Freebuff Agent Session Integration
The Agent session picker discovers Freebuff conversations stored under `~/.config/manicode/projects/<project>/chats/<id>/`, validates that each session belongs to the active workspace, and shows its title, readable user/assistant history, and estimated token count. Sessions can be resumed with `freebuff --continue <id>` in their recorded working directory, deleted, or used as handoff sources. Message previews omit reasoning blocks and are bounded to recent readable text.

## Agent and Chat Storage Cleanup
**Status:** ✅ Implemented
**Description:** `POST /api/agent/storage-cleanup` provides a dry-run and cleanup pass for local session data. It prunes empty Kiro v3 session subdirectories, missing-path entries in the agent session index cache, inactive Compare sandboxes, and orphaned Pi RPC transcript files older than five minutes; it also runs SQLite `VACUUM` on the Antigravity conversation summaries database when space can be reclaimed. The response reports per-category counts and bytes plus warnings for database or file-operation failures. Dry-run estimates candidates and reclaimable space without applying the cleanup.

## AI Studio Workspace Bridge
**Status:** ✅ Implemented
**Description:** The Live Browser pane includes a Google AI Studio extension panel with Bridge, Merger, and Run tabs. Bridge injects/copies a workspace tool protocol and schemas, polls AI Studio responses for `[[TUI_TOOL]] ... [[/TUI_TOOL]]` or fenced `tui-tool` blocks, executes calls in the selected project, and sends results back; Read blocks mutation and Ask requires approval. Sync follows the active Terminal TUI project, and the compact pill provides the searchable workspace picker, Sync toggle, **Copy merge prompt**, Grab, Apply, and expand controls. The copy action uses currently selected Merger files, loads the workspace file inventory on demand, requires a selected workspace, and prevents duplicate builds while busy. With no selection, it still builds a prompt: an empty workspace is identified as empty and instructed to create files with `replace_file`, while a workspace containing files gets a “No files attached yet” note. Inject/copy status identifies the file count or which no-file prompt was produced. Merger inventories workspace files with configurable excludes, provides file-size/token estimates and per-extension selection, and supports generated merge prompts and `@@FILE` preview/apply. Run executes workspace commands using PowerShell, pwsh, cmd, Python, Bash, or sh, and can execute JavaScript directly in the AI Studio page using **browser js** without a workspace. Browser JavaScript runs through `chrome.userScripts.execute` in the page's main world, supports `async/await`, captures console output (`log`/`info` to stdout and `warn`/`error` to stderr), serializes returned values including objects, errors, and DOM elements, and copies output automatically. Chrome 138+ requires the extension's **Allow User Scripts** setting because AI Studio enforces Trusted Types. The **Page Diag** action runs built-in `@diag` diagnostics and copies network-hook, model/generation, token UI, chat-turn, widget, and recent warning/error details; browser execution has a 15-second response timeout. **Grab & Run** extracts separate `[[TUI_RUN:]] <shell>` / `[[TUI_RUN_END]]` blocks, accepts JavaScript labels `js`, `javascript`, `browser`, and `browser_js`, runs blocks sequentially, and copies combined output. Manual commands remain available, and output can be copied or inserted into the AI Studio prompt.
**Implementation:** `browser_backend.py` provides project resolution, protocol/schema generation, active-tab polling, workspace tool execution, file inventory, and merge-apply routes. `ai_studio_extension/content.js` implements the draggable panel, persistent project/file selections, model and exclude controls, prompt generation, response capture, preview, and apply workflow. The Manifest V3 extension can connect to AI Studio tabs, including Incognito windows.

**Browser extension bridge:** `ai_studio_extension/` contains a Manifest V3 Chrome extension for AI Studio tabs, including Incognito windows. Its toolbar popup toggles the page widget on/off and can reset its position. The widget has a searchable, keyboard-navigable project picker; project, tab, model, exclusion, selected-file, and usage preferences persist in Chrome storage. A dedicated Usage tab and compact usage pill track AI Studio Playground turns by detected Google account and model, with estimated daily caps, input/output token estimates, reset countdown, limit detection, manual count adjustments, custom caps, and per-account model history. Model detection reads AI Studio fetch/XHR requests through a page-start network hook, so it can identify the actual request model with the sidebar closed; URL parameters and dedicated model selectors are fallbacks. A detected request model can re-attribute a just-started turn. It ignores an `unknown` saved model and can recover the account's most recently used known model from stored history. Detected model changes are saved locally, and the Usage tab allows selecting a tracked model or adding a custom one. Each model history row has a remove control that deletes the model entry from local and backend account usage data. Daily counts roll over at midnight Pacific Time (PT); usage is stored by the Terminal TUI backend in `Project_data/_aistudio_web_usage.json` and synchronized with the extension. The tracker counts only outer turn elements when available, selects the largest matching token-count element (then visible accessible-label fallbacks), estimates output tokens incrementally from reply growth, and waits for pending generations to settle before finalizing. Failed requests without a new reply reverse request and token estimates, and learned daily caps do not decrease. Visible quota detection is limited to AI Studio alert, snackbar, and error elements rather than assistant reply text; HTTP 429 generation responses trigger a follow-up check for daily-limit messaging. Because AI Studio exposes no live remaining-quota API, cap values are estimates that can be customized or learned from detected daily-limit errors. Large token totals are formatted in millions. If Chrome reloads the extension while AI Studio is open, the tracker stops its observers and timers and asks for a page refresh. Configured and temporary workspaces are available in the picker; pinned entries sort first, then temporary entries, and temporary workspaces have a lightning badge. If the active workspace is absent from the cached picker list, the extension refreshes the list from the projects API before resolving it. It connects to the local Terminal TUI API on port `5577` and uses the `/api/browser/aistudio/*` protocol, execution, and merger endpoints. The backend allows CORS only from AI Studio, localhost, and Chrome extension origins; local port discovery filters common ephemeral/system ports while retaining recognized development runtimes. The extension UI incorporates refined typography, 6px WebKit scrollbars with anchored textarea resizers, a muted cool-gray Soft Light palette and Slate-Charcoal Dark theme, and responsive layout scaling for pill and panel components. Scrollable lists reserve scrollbar space and hide horizontal overflow; the AI File Picker's **+ MD** control shares the provider/model row. Status indicators manage footer visibility dynamically upon state updates.
The Merger model picker includes a **Starred** provider tab that combines models bookmarked in Chat and AI Copilot. Both UIs synchronize bookmark lists to the browser backend so the extension can use the same starred models.

## One-Click AI Suggest and Commit
The Git modal adds a **Commit** action next to AI Suggest. It runs the existing AI commit-message suggestion, waits for a successful result to populate the message field, then invokes the normal commit action. The button shows a busy state during generation and does not commit when suggestion fails or produces no message.

## Kiro Profile Login from Usage Comparison
The Codex usage comparison modal provides a Kiro login action for the displayed account email. On Windows it can log out the current Kiro CLI session, launch `kiro-cli login`, and route the CLI auth portal to the real Kiro sign-in page in Chrome Incognito. The `ai_studio_extension/kiro_login_helper.js` content script assists with Google account selection and email entry. If the installed CLI does not support portal interception, the UI reports that sign-in may have opened in the default browser.
The comparison modal also opens an **Extra accounts** manager for Google emails that do not have Codex profiles. Saved entries can be added or removed and provide AI Studio and Kiro login actions. They are stored in `tui_config.json` as `kiro_studio_accounts` and do not create Codex usage profiles.
The most recently opened Kiro login and AI Studio buttons are each highlighted across both the usage comparison and extra-account modals, so one remembered account per action is shown consistently in either view. Preferences use browser local storage and match by email across modals, with account ID/label fallbacks within the originating modal while profile data loads.

## Gemini Live chat dictation
**Status:** ✅ Implemented; requires Node.js, installed bridge dependencies, and browser microphone permission.
**Description:** A microphone toggle immediately before `#tchat-send-btn` streams microphone audio to the existing Gemini Live bridge and appends recognized input transcription to the integrated chat composer. Dictated text uses the existing per-chat draft autosave.
**Implementation:** `templates/index.html` (`#tchat-live-mic-btn`), `static/chat.js` (WebSocket `/live` connection, 16 kHz PCM capture, transcript insertion and cleanup), `gemini_live_bridge.mjs`, and `static/chat.css` (recording indicator). The app starts the lightweight Node bridge at startup; it listens locally on `127.0.0.1:18766` and waits idle until a mic connection. Copy `gemini_live_config.example.json` to the gitignored `gemini_live_config.json` and set `api_key`; `GEMINI_LIVE_CONFIG_PATH` can override the config path. Run `npm install` from the project root to install bridge dependencies. Refresh the browser after frontend changes.

## Gemini Live chat provider
**Status:** ✅ Implemented; requires Node.js, the Gemini Live API key/config, bridge dependencies, and an available Gemini Live model.
**Description:** Integrated Chat can run coding turns through Gemini Live models, with streamed text responses, shared project tools and access-mode handling, and optional voice playback. Gemini Live appears as an independently enabled provider in Chat Providers settings. The built-in catalog includes Gemini 3.8 and Gemini 3.1 Flash Live; an additional configured custom model is included unless it duplicates a built-in entry.
**Files Involved:** `app.py` (routes: `/api/projects/*`), `templates/index.html` (sidebar UI)
**Usage:** Click `+` in sidebar → enter name + folder path → click workspace card to spawn terminal.

**Workspace icons:** Click the small icon or dot beside a workspace name in the sidebar or workspace dropdown to choose an SVG, PNG, or ICO already in that project's folder. Search filters the project files, and **Use dot** clears the custom icon. The relative icon path is saved with the workspace, so it follows the project when opened on a platform with the same file.
**Implementation:** `app.py` lists and serves only supported icon files inside the selected project and stores `iconPath` in the workspace configuration. `templates/index.html` renders the picker and uses the selected icon in both workspace lists.

**Category icons, filtering, rename, and merge:** The category icon manager assigns custom SVG markup to workspace categories. Overlapping category icon buttons appear below the workspace filters in both the sidebar and workspace dropdown; choosing one shows only workspaces in that category, and choosing it again clears the category filter. Category tooltips show the name and workspace count. Sanitized inline SVGs have per-icon unique IDs, with local fragment and `url(#...)` references rewritten to match, preventing shared gradient/filter IDs from colliding. The manager supports searching, editing and clearing SVGs, and provides a live preview. Categories can be renamed (updating matching workspaces and moving their icon) or merged into a target category. Merge keeps the target icon when set, otherwise it uses the first available source icon. Category icon mappings persist in `tui_config.json`.
**Implementation:** `static/chat.js` renders the category strips and management modal. While a category filter is active, child-list observers on the sidebar and workspace dropdown reapply it when workspace rows are added; they do not watch unrelated body mutations such as terminal output, chat streaming, or hover-state changes. Repositioning an existing strip recalculates icon overlap. `app.py` exposes `GET`/`POST /api/category-icons` and `POST /api/categories/rename` and `/api/categories/merge`. Category names are limited to 80 characters; submitted SVG strings are limited to 50,000 characters.

**Custom tooltips:** The chat frontend installs one delegated tooltip handler for elements with `title` or `data-tui-tip`. It consumes title text into `data-tui-tip`, displays a styled tooltip with viewport-aware placement, and dismisses it on pointer press, keyboard input, scrolling, or window blur.

**Local path picker:** In the Add Workspace modal, focus Local Directory Path and press Tab to browse local drives and folders. Select the current folder to fill the path; if Workspace Name is empty, it is filled from the selected folder name. The picker can create a new folder in the current directory. Its **Bookmarked Directories** section saves frequently used paths in browser localStorage; click a path to navigate there, or remove it with ×.

**Duplicate path warning:** Adding a workspace whose folder path is already registered is rejected with a warning naming the existing workspace. Path comparison ignores case and separator differences and resolves equivalent filesystem paths.

**Closing the last terminal tab:** Closing the last pane stops that workspace session, clears its saved tab layout, and returns to Home. Home selection is persisted so a page refresh does not reopen the previously active workspace.

**Termux compatibility:** Termux workspaces use their configured `androidPath` (or Android Rclone source fallback) while retaining their Windows path for PC use. The Rclone dialog saves an Android source and a per-workspace pull-only toggle; when enabled, Termux rejects source-to-destination syncs. Saved Android source paths remain visible even when invalid so they can be corrected. The app reloads `tui_config.json` after an external file change.

### Workspace List Filters
**Status:** ✅ Complete
**Description:** A synchronized connected four-option icon control filters projects in both the sidebar and workspace dropdown: All, Running, GitHub, and Rclone. Running includes workspaces with an active session plus the currently selected workspace. Each icon can be selected directly and includes an accessible name and tooltip.
**Implementation:** `templates/index.html` stores the selected filter in `localStorage` and applies it to both project renderers. `app.py` includes the project activity state and a `hasRcloneDestination` flag in the projects response; successful Rclone destination saves update the current client-side project data immediately.

**Per-workspace Git remote recovery:** Save a Git remote URL under Customize Workspace. The missing-folder dialog can clone that remote into the saved workspace path, including an existing empty folder. The same settings action runs `git fetch --prune origin` when the folder already contains a Git repository; this updates remote refs without changing the checked-out files. The URL is stored in the workspace record in `tui_config.json`.
**Git initialization remote:** When Git initialization is given a GitHub username and repository name, the generated URL is saved as the workspace's `gitRemote`, so Customize Workspace and the GitHub Projects manager reflect it immediately.

### GitHub Projects Manager
**Status:** ✅ Complete
**Description:** A button in the subprocess monitor opens a list of all workspaces with saved GitHub remotes. Projects with detected changes, errors, or commits ahead/behind are automatically sorted to the top of the list. Its compact header has icon-only AI Commit and Check all buttons with accessible labels and hover titles; the subtitle is omitted. The GitHub project tool row is centered, wraps when needed, and uses compact gaps, padding, and labels. Check all runs a manual refresh of every linked workspace and shows changed-file counts, additions/deletions, and commits to push or pull. Opening the modal does not trigger a check. Latest manual and background check results are saved in the browser, and commit results update that saved status. Changed project cards are highlighted, and Select switches the terminal to that workspace. A Push action appears on any checked project with commits waiting to push; it pushes that project's commits and refreshes its status. The header AI Commit action checks all projects, generates editable commit messages only for projects with uncommitted working-tree files, and opens a separate review popup. From there, projects can be committed and pushed individually or sequentially with Commit & Push All; failed pushes can be retried. Review rows show the project, editable commit message, and action button without a redundant per-project status label. The per-project AI suggestion action loads a message into a compact single-line commit input at the bottom of the modal, with a Push checkbox and Commit button beside it. Suggestion progress appears as placeholder text in the input; commit status appears in the projects message bar. Select, AI suggest, Push, Pull, Fetch, and Clone use icon-only SVG controls with accessible labels. After any projects have been checked, the `#github-projects-message` bar shows a live running count — "N of M checked · X projects with changes" (amber) or "· all clean" (green) — updating after each project finishes. The completion line after Check all also appends this colored summary.
**Implementation:** `GET /api/projects` reports whether each configured folder exists and is empty. `POST /api/project/<project>/git/sync-remote` accepts `status`, `pull`, `fetch`, or `clone`; status fetches refs, compares the current branch with `origin/<branch>`, and counts changed files/lines scoped to the workspace folder. Pull uses fast-forward-only mode, fetch only updates remote refs, and clone works when the configured folder is missing or already exists and is empty.
**Files Involved:** `app.py`, `templates/index.html`
**Restore a folder to a past commit:** Each past commit has a second restore action beside Checkout. It restores the workspace subtree snapshot into the index and working tree, removes untracked files under that subtree, preserves ignored files, and leaves paths outside the workspace untouched. A confirmation explains the discarded changes before it runs.
**Sub-features:**
- **Group AI Commit All workspaces by repository:** Optional Global Settings → Project Checks preference groups workspace cards that share a Git root and labels each workspace's relative folder. Groups use a single left-side repository accent line and a one-line heading with repository folder name and full path; grouped and standalone workspace rows share aligned commit and discard button columns. Workspace names use a brighter blue accent and heavier weight to stand apart from paths and file summaries. When a repository has only one workspace at its root, it appears as a normal row labeled Repository root. Each row shows a high-contrast changed-file count and line additions/deletions beside the workspace name; hovering or focusing that summary chip opens a styled file-list tooltip. A diff icon opens the existing viewer for that workspace's assigned files, including untracked files. The tooltip flips above rows near the bottom of the list. Commit/push, discard, working, retry, and success actions use aligned icon buttons with accessible labels and tooltips. Discard opens a styled password dialog (password `1823`) and removes only the listed files for that workspace. It discovers registered workspaces inside a checked repository even when only the parent has a saved GitHub remote. If workspaces are nested (for example, `ms1` and `ms1/terminal_tui`), changed files are assigned to the deepest matching workspace so parent and child commits do not overlap. Files outside registered child workspaces are grouped in the parent workspace's commit, ordered last in the repository group.
- Categories — group workspaces
- Pin/unpin — keep important workspaces at top
- Drag-to-reorder — custom ordering persisted
- Custom PowerShell profiles with project-specific prompt, aliases, history
- Duplicate the active workspace into the next available `-2`, `-3`, … sibling folder, copying workspace settings and files while omitting Git metadata and common generated folders
- **Workspace bar** (top of terminal area) shows running workspace chips for quick switching — single-click switches immediately with a brief terminal fade, while double-click still stops the selected workspace. It auto-hides when only one workspace is running and reappears as soon as a second one opens.

---

## Rclone Workspace Sync
**Status:** ✅ Complete
**Description:** Compare or sync the active workspace with a local folder or rclone remote. Projects with detected differences, errors, or missing files are automatically sorted to the top of the Rclone Projects modal list. While syncing, projects needing attention come first, followed by the active sync, queued projects, and finally the remaining projects. The active workspace's commands open in a new terminal tab; per-project SRC → DST and header Sync all actions in the Rclone Projects modal run in place. Clicking another project's SRC → DST button during a sync queues it to run next; Sync all processes configured projects sequentially. Overall progress, total transferred bytes, and average speed appear in the modal bottom status bar; each syncing card also shows its own percentage, bytes, speed, ETA, and progress bar. Each project card shows recent file events and queued, syncing, synced, or failed state. Each card also has its own expandable Raw output; repetitive transfer stats are omitted. Difference results show a short file preview; click `+N more` to open a searchable popup containing the full changed, missing, symlink, and other check entries, with local file sizes, modified times, per-category available-size totals, and ascending/descending sort options. Stale difference-check details are cleared and persisted when a project is queued for syncing; a successful sync runs a fresh difference check so current results survive browser restarts. Transient browser request errors such as `Failed to fetch` are not kept as saved check results and are cleared after the app becomes reachable again. Opening the Rclone Projects modal does not start a check or sync. The centered Rclone dialog fits its content, grows when filter previews appear, and keeps its action buttons visible while long content scrolls. The configured button foreground and background colors can be changed in Global Settings with presets or custom colors. The Rclone Projects modal's `#rclone-projects-message` bar shows a live change count after any project is checked — "N of M checked · X projects with changes" (amber) or "· all in sync" (green) — and the Check difference completion line appends the same colored summary.
**Persistence:** Manual GitHub and Rclone check results are saved in localStorage for seven days and restored when the page reloads.
**Implementation:** `templates/index.html` builds `rclone check` or directional `rclone sync` commands; `app.py` provides workspace scanning, Gemini ignore suggestions, a structured Rclone check route, and a newline-delimited JSON sync stream for the projects modal. The subprocess monitor includes a separate Rclone Projects modal with per-project Select, Check, and SRC → DST actions plus a header Check difference action for all configured workspaces. Results include difference, error, matching, and missing counts with expandable file-level details.
**Usage:** Open the Rclone button in the workspace header (before Delete), set Destination and optional ignorelist, then use Check, SRC → DST, or DST → SRC. Press Tab in Destination to browse local folders and configured Rclone remotes; the browser starts at the entered path or lists available drives/remotes when empty. Configure button colors in Global Settings → General. Ignorelist patterns are read from the configured file and passed as individual `--exclude` flags.
**AI ignore suggestions:** The ✨ action scans folder names at all depths and immediate file/subfolder counts, plus up to 40 top-level filenames, up to 200 extensions, and up to 12,000 characters of `.gitignore`. Known heavy and hidden folders are reported as pruned and not recursively scanned. The AI receives at most 500 directory records (favoring folders with more immediate files), never individual file paths. Suggestions appear in the preview before the user saves them. The modal expands to fit the preview when possible; on smaller screens, its content scrolls while the action buttons stay visible. The Gemini model is selectable and remembered locally. An absolute ignorelist path outside the workspace falls back to `<workspace>/ignorelist.txt` and updates the field.
**Termux settings:** Android source paths and pull-only mode are stored per workspace. The backend uses a valid configured Android source for Rclone and falls back to the workspace's Android path if that source is unavailable. Pull-only mode blocks source-to-destination syncs on POSIX/Termux; in the Rclone Projects list, affected workspaces use the existing sync button in orange for destination-to-source sync. Syncs involving Android shared storage use Rclone's local filename encoding to map characters such as `:` and `|` that Android rejects. Rclone flags appear as responsive tiles, with enabled flags highlighted green. The transfer count has a touch-friendly stepper and remains editable from 1 to 64. The `--drive-acknowledge-abuse` flag can be enabled and saved per workspace for Google Drive downloads.
**Files Involved:** `app.py` (`/api/project/<project>/rclone/check`, `/api/project/<project>/rclone/sync-stream`, `/api/project/<project>/rclone/scan`, `/api/project/<project>/rclone/suggest-ignore`, `/api/rclone/destination-directories`, `/api/local/directories`, `/api/local/directories/create`), `templates/index.html` (Rclone project manager, sync modal, color settings, and local folder pickers)

---

## Project Change Notifications
**Status:** ✅ Complete
**Description:** Independent notification toggles for GitHub and Rclone project checks. Each manager has two separate options — **Desktop notifications** (persistent Windows toast via winotify, stays until dismissed) and **Tray icon notification** (Windows system tray icon via pywin32). Either, both, or neither can be enabled at the same time.
**Implementation:**
- `trayNotificationsEnabled` and `notificationsEnabled` are stored per manager in the `project_auto_checks` section of `tui_config.json` and mirrored to `localStorage`.
- `_send_project_check_toast` (winotify) fires for desktop notifications; `_send_project_check_tray` (pywin32 message loop) fires for tray notifications.
- `_send_project_check_tray` creates a hidden window, adds a tray icon with a summary tooltip (provider name + changed project lines), and runs `PumpMessages()` until the user clicks the icon. Left-click first activates an existing Workspaces Chrome app window; it launches the installed app shortcut only when none is open. A `project-check-open` event over the app-level Socket.IO connection opens the matching GitHub or Rclone manager in the foreground app window, even when no workspace is active. Right-click dismisses the tray icon. If the installed shortcut is unavailable, it falls back to the default URL handler.
- `POST /api/project-check-notify` accepts `{manager, results, toastNotification, trayNotification}` and fires only the requested types in a daemon thread.
- `dispatchProjectChangeNotification` in JS checks both localStorage keys, skips both when neither is enabled, and passes the flags to the server endpoint.
- The Flask background auto-check worker reads `trayNotificationsEnabled` from `tui_config.json` alongside `notificationsEnabled`.
**Settings location:** Settings → Project Checks → GitHub auto-check / Rclone auto-check sub-cards, below the existing "Desktop notifications" checkbox.
**Files Involved:** `app.py` (`_send_project_check_tray`, `_send_project_check_toast`, `/api/project-check-notify`, `DEFAULT_PROJECT_AUTO_CHECK_SETTINGS`, `_normalized_project_auto_check_settings`), `templates/index.html` (checkboxes, `loadProjectCheckSettings`, `handleSaveSettings`, `dispatchProjectChangeNotification`)

## Git .gitignore AI Suggestion
**Status:** ✅ Complete
**Description:** An AI action beside the Git modal heading scans the workspace file and folder paths, then suggests a project-specific `.gitignore` or updates the existing one.
**Implementation:** `POST /api/project/<project>/git/suggest-ignore` scans paths locally while skipping `.git` internals and symlink traversal. Gemini receives the existing root `.gitignore` (if present) and a compact bounded inventory of extensions, directory names, busy directories, and sampled paths; file contents are not read. The prompt favors concise, evidence-based rules and rejects generic boilerplate for ecosystems or tools absent from the inventory. The result opens in an editable preview. `POST /api/project/<project>/git/gitignore` atomically writes the reviewed contents to the workspace root and invalidates Git status cache.
**Usage:** Open the Git modal, select the `.gitignore` AI button beside its heading, review and edit the proposal, then choose Create or Update to save. The changed-file list refreshes after saving.
**Files Involved:** `app.py` (Git suggestion and save endpoints), `templates/index.html` (Git modal action, editable preview, and refresh), `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

## Git AI Documentation Updates

**Model Selection and Persistence:** Users can select and persist a dedicated AI model for Markdown documentation updates via the **MD model** row (`#tui-docs-model-row`) in the Docs Drift popover. The selection dropdown (`#tui-docs-model-select`) lists starred and available models and persists the chosen model ID in browser local storage under the key `tui-docs-model`. When triggering documentation catch-up or AI suggestions via Git tools (`triggerGitDocsAiSuggest`), the system resolves the compatible docs model; if set, this model is prioritized for generating the `.md` update, falling back to the UI selection or the default model (`gemini-2.5-flash`) when unset.

**Chat catch-up:** The Git documentation coverage indicator can start a catch-up in a new integrated chat thread. `GET/POST /api/project/<project>/git/docs-context` gathers the commit range since the latest `.md` update (or current uncommitted changes only, including untracked files), a Markdown inventory, and a prompt; the selected chat model then performs and streams the documentation work through the regular chat workflow. The thread opens with a catch-up title and a cleared composer draft. A persistent **Committed / Uncommitted** toggle in the badge's context menu (`localStorage` key `tui-docs-badge-mode`) controls what left-clicking the MD badge runs: **Committed** (default) tracks commits since the last `.md` update (`MD · N`, or `MD?` when uncommitted code lacks `.md` edits), while **Uncommitted** tracks current uncommitted code files only (`MD* · N` on the status bar, `MD · N WIP` in the Git modal) so left-clicking MD runs uncommitted-only updates directly. Right-clicking the badge lets users switch modes, toggle **Auto-commit after MD update** (`tui-docs-auto-commit`, which triggers `#monitor-git-ai-commit-btn` when an update finishes cleanly with uncommitted changes in the active workspace), and configure follow-up behavior. **Follow-up Message** (`tui-docs-auto-followup`) enables the configured review prompt; **Attach follow-up to first prompt** (`tui-docs-append-followup`) appends that text to the initial documentation prompt and sends it in the same turn, without creating a queued second send. With attachment off, an enabled Follow-up Message is queued as an auto-send item in the same catch-up chat before the initial documentation update runs. After a successful, non-stopped initial assistant response, the normal pending-send workflow sends it automatically. If the user switches to another thread before the update finishes, the queued follow-up retains its target workspace and catch-up chat and starts automatically there after the initial response succeeds, even while another thread is visible; a toast reports that it is starting in the background. If the initial response fails or is stopped while the catch-up thread is active, its pending follow-up is removed. The default prompt asks the assistant to review its documentation edits against the current project, correct omissions or inaccuracies, and summarize any additional changes. **Edit message** in the popover opens an editor with Save and Cancel; the custom prompt persists in browser local storage and an empty saved prompt falls back to the default. The menu also offers one-off update actions and ignored commit/extension management. When the selected mode has nothing pending (or drift is ignored on the status bar), the badge stays visible as a compact green check SVG icon; clicking or right-clicking it opens the configuration menu. The direct suggestion endpoint remains available for its existing Git modal flow.

**Pending-change preview:** Right-clicking a Git documentation coverage badge opens a preview of the commits and files included in catch-up. `GET /api/project/<project>/git/docs-status?details=1` adds up to 25 pending commits with changed-file summaries (up to 40 paths displayed per commit), the unique changed-file total, and up to 40 uncommitted non-Markdown files when applicable. Commit entries expand to show file status and paths; oversized lists show a remaining-file count. Uncommitted code changes appear separately as a WIP row, included in counts regardless of whether committed changes are also present. The WIP row is expanded by default when no commits are pending. Refreshed status details update both the preview and available context actions. The ordinary docs-status response remains compact when `details` is omitted.

**Automatic status refresh:** The frontend refreshes documentation drift status after successful Git commit and file-changing POST operations (merge apply, file overwrite/write/delete, discard, restore, stash, and checkout). It also observes changes to the status bar Git summary and schedules a debounced refresh when the branch or displayed Git state changes. Returning to a visible tab or focused window triggers a refresh when the previous check is at least 30 seconds old. Mutation and Git-summary refreshes are debounced by 800 ms, and a new refresh is skipped while another docs status request is in flight. The backend caches docs-status responses for 10 seconds per normalized workspace path and detail level, and invalidates relevant entries after Git status changes or ignored commit/extension settings change.

**Ignored extensions:** The badge context menu also manages a global list of file extensions excluded from documentation drift tracking. `POST /api/project/<project>/git/docs-ignore-extensions` adds or removes an extension and can return refreshed status details. Inputs are normalized to lowercase dotted extensions, deduplicated, and validated; `.md` is always tracked and cannot be excluded. Configured extensions are omitted from committed drift counts, pending commit/file previews, and uncommitted code drift counts. The normalized list is persisted in `tui_config.json` as `git_docs_ignored_extensions`.

The documentation context endpoint also supports `init` and `organize` modes. These modes can run in a non-Git workspace, supply a bounded top-level workspace overview and recent commits when present, and prompt the model to initialize or consolidate docs using the standard project documentation layout while preserving existing history. A default chat snippet offers the same task. The prompt requires inspecting real code and existing Markdown first, editing Markdown only, and separating current facts from history. It calls for `md/core/AI_CONTEXT.md` to serve as a comprehensive standalone handoff for web-based AI agents, with a tech-stack table, project tree, feature-to-file maps, entry points, diagnostic commands, external dependencies, invariants, gotchas, preferred workflow, and a “Where Is...?” lookup.
**Description:** Bangla text displays correctly shaped in the main terminal. Matras, hasants, and conjuncts combine properly instead of appearing as broken isolated cells.
**Implementation:** `templates/index.html` — after each `pty-output` write, scroll, and resize, `renderBanglaRows()` scans the visible xterm buffer rows and places absolutely-positioned `<div class="bangla-row-overlay">` elements inside `.xterm-screen` at the exact pixel position of any row containing Bangla characters (U+0980–U+09FF). The overlays use `Nirmala UI`/`Vrinda` fonts so the browser shapes the text correctly. Non-Bangla rows are untouched. Overlays are `pointer-events: none` so all input passes through to xterm.
**Key functions:** `renderBanglaRows(term, paneDiv)`, `_banglaRowHtml(term, bufferRow)`

## Split Terminal Panes
**Status:** ✅ Complete
**Description:** Multiple terminal panes per workspace with a tabbed terminal bar shown by default.
**Implementation:** `splitTerminal(layout, initialCmd)` creates new PTY sessions. Layouts: `tabs` (default tabbed), `right` (vertical), `bottom` (horizontal), `stacked` (quad). Pane IDs and the active tab are stored in browser `localStorage`, not workspace JSON, so browser refresh reconnects to the same tabs. Resetting all sessions clears the saved tabs.
**Files Involved:** `templates/index.html` (JS: `splitTerminal()`, `confirmSplitLayout()`), `app.py` (session keyed as `<project>::<pane-id>`)
**Usage:** Click the `+` terminal tab to open another tab, or click split button in toolbar → select layout from card-style modal.
**Notifications:** An unfocused terminal tab plays a brief sound and shows an amber dot when PowerShell returns to its prompt after a command. Selecting the tab clears the dot.

---

## Git Integration

### Git Project Rescue
**Status:** ✅ Complete
**Description:** The Git modal has a Rescue action for repository health inspection and narrowly scoped Git metadata recovery. Health checks report branch/HEAD, config validity, index signature, lock files, interrupted operations, working-tree status, and `git fsck` output, with a copy button for the report. Matching config, index, lock, or invalid `origin` ref findings show their corresponding repair actions as suggestions. Invalid config can be backed up and replaced with safe defaults after confirmation; a NUL-corrupt `FETCH_HEAD` is backed up and removed. A corrupt index can be rebuilt from `HEAD` after confirmation and is backed up first; stale lock files can be moved into `.git/git-ref-rescue-backups` after confirmation and only when no `git.exe` process is running. Invalid `origin` tracking refs can be backed up and removed before fetching `origin` and refreshing `origin/HEAD`. Interrupted merge/rebase/cherry-pick operations are reported for manual resolution. Repository discovery falls back to `.git` metadata when Git itself cannot parse the config, so the Rescue panel remains accessible and automatically expands when the changed-files request encounters that error.
**Implementation:** `app.py` (`GET/POST /api/project/<project>/git/rescue`), `templates/index.html` (Git modal Rescue panel)
**Usage:** Open the Git status modal, select **Rescue**, then run **Check health** or choose a repair action. Restoring invalid config may require re-adding the remote URL. Rebuilding the index preserves working files but may lose staged changes that existed only in the damaged index.

### Git Commit Size Indicators
**Status:** ✅ Complete
**Description:** The changed-files list shows selected/total counts, a combined approximate size for selected files, and per-file size badges. Large files use warmer colors; detected binary files are marked on the row and trigger a warning tag in the pinned selection header. The selection header stays pinned while the file list scrolls.
**Implementation:** `app.py` adds current working-copy size and a NUL-byte binary hint to `GET /api/project/<project>/git/files`; `templates/index.html` renders and updates the selected total as checkboxes change.
**Note:** Sizes approximate the current working copies, not the compressed Git pack or exact commit transfer size. Deleted files contribute 0 B.

**Status:** ✅ Complete
**Description:** Full git workflow from the status bar — view changes, stage, commit, push, checkout, branch management, diff viewer, AI-suggested commit messages.
**Implementation:** Backend runs git CLI commands via `subprocess`. Frontend renders in modals.
**Files Involved:** `app.py` (routes: `/api/project/<project>/git/*`), `templates/index.html` (git modal UI)
**Usage:** Click git badge in status bar → review files → commit → push.
**Sub-features:**
- Stage all (`git add -A`)
- Commit + auto-push
- Past commits (last 10) with rename, checkout, push
- HEAD is marked in the commit list only when that commit actually touched files in the active workspace folder — foreign commits from other workspaces sharing the same repo are not injected
- Preview a past commit's own changes scoped to the workspace folder (parent → commit diff, not HEAD → commit)
- Global setting to hide or show commit hashes in the past-commits list
- Compact relative commit times (`35s`, `15h`, `11d`) without an “ago” suffix
- Detached HEAD warning with "Return to latest"
- Discard all changes (`git restore` + `git clean`)
- Branch management (create, switch, merge, delete)
- Diff viewer with line-by-line changes and a header line-wrap icon toggle (`#git-diff-wrap-btn`, synced with Settings → Terminal & Editor Behavior)
- Git graph visualization
- **AI Suggest Commit Message** — `✨` button + Gemini model dropdown in commit message row; fetches git diff, calls Gemini API, fills textarea with conventional commit suggestion. Model dropdown is independent from AI copilot, respects hidden-models list, persists selection.

---

## Bookmarks
**Status:** ✅ Complete
**Description:** Save frequently used commands per workspace with global option.
**Implementation:** Stored with workspace records in `tui_config.json`. Dropdown in toolbar.
**Files Involved:** `app.py` (routes: `/api/projects/<project>/bookmarks/*`), `templates/index.html` (bookmark dropdown + edit modal)
**Usage:** Click 🔖 dropdown → select command → auto-executes. Click ⭐ to bookmark current command.
**Sub-features:**
- Global bookmarks (appear in all workspaces)
- Deleting a workspace preserves its global bookmarks as dimmed, unassigned entries in the bookmark dropdown; click one to assign it to a workspace.
- On first load after this update, orphaned bookmark command roots with saved subcommands are recovered as unassigned entries.
- Edit command, name, window title
- Reorder by dragging bookmark rows.
- Add optional inline SVG icons to main commands and subcommands. The SVG editor provides a live preview, base-color replacement, and separate hover-color overrides; original SVG markup is kept intact.
- If an older saved SVG looks incomplete, clear it and paste the complete SVG source again. Earlier saves may have removed unsupported SVG elements or attributes.

---

## File Explorer
**Status:** ✅ Complete
**Description:** Slide-out file explorer panel with recursive directory browsing.
**Implementation:** Backend serves directory listings. Frontend renders tree with lazy-loading subdirectories.
**Files Involved:** `app.py` (routes: `/api/project/<project>/files`, `file-content`, `file-delete`, `file-write`, `paste-clipboard`), `templates/index.html` (explorer panel + file viewer modal)
**Usage:** Click folder icon in toolbar → browse files → hover for action buttons.
Right-click the same folder button to open the active project folder in Windows Explorer.
**Sub-features:**
- View file content with syntax highlighting and line numbers
- Run scripts (opens card-style modal: PowerShell / CMD / Raw)
- Delete files and folders
- Paste files from Windows clipboard

---

## Status Monitor
**Status:** ✅ Complete
**Description:** Real-time status bar showing system and git info.
**Implementation:** Polls `/api/session/<project>/stats` periodically.
**Files Involved:** `app.py` (route: `/api/session/<project>/stats`), `templates/index.html` (status bar)
**Usage:** Visible at bottom of screen when a workspace is active.
**Sub-features:**
- CPU usage (SVG icon)
- RAM usage (integer, SVG icon)
- Active pane count
- Git branch, modifications count, insertions/deletions
- The periodic stats monitor skips fetches while the browser tab is hidden and refreshes the active workspace when the tab becomes visible again.
- Codex quota percentage and reset details from the local Codex CLI
- Additional named Codex profiles, each mapped to a separate Codex home folder; the selected profile is used for quota reads and newly started terminal sessions
- Additional named Kiro CLI profiles, each mapped to a separate `KIRO_HOME`; the selected profile is used for Kiro usage checks and newly started terminal sessions
- Right-click the Codex quota badge to rotate the displayed quota between the default login and saved profiles
- Open the Codex usage comparison modal to compare usage across profiles and switch the active account. Each profile row has a Google AI Studio logo button that opens AI Studio in Chrome incognito, pre-filling the profile email in Google's account chooser when available, and a Codex login button that starts ChatGPT OAuth for that profile and opens the authorization URL in Chrome incognito. On successful login, the profile's cached usage identity is cleared.
- Codex login waits for the app-server initialization response before opening OAuth and cleans up the app-server process tree on exit. Quota requests use bounded timeouts; integrated Codex chat reports an idle timeout after five minutes, and model comparison runs have a shared ten-minute worker deadline with cancellation requested on expiry.
- Independent settings for visible auto-refresh cadence, browser snapshot reuse, and backend CLI-result caching, with an info popup explaining each interval
- Kiro included credits remaining and monthly reset date from `kiro-cli /usage`
- Google Antigravity CLI start/continue actions in Settings and the AGENT picker
- Google Antigravity usage badge reads remaining 5-hour and weekly quota windows using the signed-in ACP profile. Its tooltip identifies the Google account email and shows each available window with its reset time on a separate line; click the badge to refresh, or right-click to open the comparison modal (`#antigravity-usage-comparison-modal`) showing Gemini quota and per-account warm-up buttons (Claude column removed). Warm-up status, warmed model ID, and errors display live in the modal status bar.
- Google Antigravity ACP runtime installer with named, independently signed-in account profiles; select a profile to drive the quota badge, or add/remove profiles without signing out of others. Sign-out uses the ACP logout protocol for only the selected profile
- **Antigravity profile system:** Default profile runs `agy --print /usage` CLI subprocess (auth owned by the `agy` keyring) and warms via `agy --print --disable-slash-commands`. Named profiles each store an independent Google OAuth token in `%LOCALAPPDATA%\TerminalTUI\antigravity-acp\profiles\<uuid>\antigravity-acp\acp_token.json`; the app exchanges the `refresh_token` directly with Google to read quota and runs `agy_acp_server.exe` (`session/set_config_option` + `session/prompt`) for warm-ups so the target profile's own token is used. Model selection preserves returned order (newest first) and prefers `low` → `flash` → `medium` → other. If the CLI badge errors, run `agy auth login` in a terminal. If a named profile errors, use Sign out → Sign in in the settings card to refresh the stored token. ACP sign-in and `agy auth` are fully independent and do not affect each other.
- Manual refresh from each provider badge; optional shared 1/2/5/10/15-minute refresh interval

---

## Mobile Controls
**Status:** ✅ Complete
**Description:** Touch-friendly buttons on terminal panes + persistent input tray for Gboard text editing.
**Implementation:** Buttons positioned on right side of each pane. Input tray is a slide-out panel in status bar.
**Files Involved:** `templates/index.html` (mobile button rendering, input tray)
**Sub-features:**
- Close pane (×), ESC, Ctrl+C, scroll up/down, cursor left/right
- Custom button shortcuts (+ button → modal → saved per project in localStorage)
- Mobile Input Helper tray — type/edit with native cursor features, insert to terminal without auto-enter

---

## Scheduled Commands
**Status:** ✅ Complete
**Description:** Schedule commands to run after a delay.
**Implementation:** Backend uses threading timers. Frontend popover with quick-set buttons.
**Files Involved:** `app.py` (routes: `/api/project/<project>/schedule/*`), `templates/index.html` (sched popover)
**Usage:** Click ⏰ in status bar → enter command + delay → schedule.

---

## Quick Tools
**Status:** ✅ Complete
**Description:** Built-in utilities: grep search, file stats, process killer, port checker.
**Implementation:** Backend runs system commands. Frontend renders in tabbed popover.
**Files Involved:** `app.py` (routes: `/api/project/<project>/tools/*`, `/api/tools/*`), `templates/index.html` (qtools popover)
**Usage:** Click 🔧 in status bar → select tab → run tool.

---

## Snippets
**Status:** ✅ Complete
**Description:** Save and send text snippets to the active terminal.
**Implementation:** Stored via backend API. Frontend popover.
**Files Involved:** `app.py` (routes: `/api/snippets`), `templates/index.html` (snippets popover)
**Usage:** Click snippets button in status bar → add/send snippets.

---

## Scratchpad
**Status:** ✅ Complete
**Description:** Floating notepad per workspace for quick notes.
**Implementation:** Saved to localStorage per project. Draggable panel.
**Files Involved:** `templates/index.html` (scratchpad panel)
**Usage:** Click 📝 in toolbar → type notes → auto-saved.

---

## Theme Customization
**Status:** ✅ Complete
**Description:** Per-workspace terminal and card theming.
**Implementation:** Stored in `projects.json`. Applied via CSS custom properties and Xterm.js theme options.
**Files Involved:** `app.py` (route: `/api/projects/customize`), `templates/index.html` (theme modal)
**Sub-features:**
- Terminal colors (background, foreground, cursor, scrollbar)
- Workspace card colors (bg, text, path, accent)
- Font family and size selection
- Global app font override

---

## Screenshot / Image Upload
**Status:** ✅ Complete
**Description:** Upload or paste images, saved to temp directory with path copied to clipboard.
**Implementation:** Backend saves to `C:\Users\nahid\AppData\Local\Temp\screenshot_temp`.
**Files Involved:** `app.py` (routes: `/api/images/temp`, `/api/session/<project>/paste-image`), `templates/index.html` (file input + paste handler)
**Usage:** Click 📷 button or paste image → path auto-copied.

---

## AI Copilot
**Status:** ✅ Complete
**Description:** In-app AI assistant powered by Google Gemini, Groq, Morph, or OpenRouter. Supports tool use, chat history, system prompts, and model management.
**Implementation:** Backend `/api/ai-command` routes requests to the selected provider. Frontend renders a popover with chat history, model/provider selector, and tool toggles.
**Files Involved:** `app.py` (route: `/api/ai-command`), `ai_tools.py`, `templates/index.html` (AI copilot popover)
**Usage:** Click 🤖 in status bar (or Ctrl+I) → type prompt → Enter.
**Sub-features:**
- Multi-provider: Gemini, Groq, Morph, OpenRouter
- Dynamic model list fetched live from each provider's API
- Integrated chat model picker Favorites can be reordered by dragging; order persists in browser local storage
- Model visibility toggle (hide/show per provider)
- Bookmarked models sorted to top
- Speed tags (Fast / Medium / Slow) per model — manually set or auto-measured by batch tester
- Rate limit display per model (RPM / RPD / TPM)
- Custom system prompts (stored in `tui_config.json`)
- Chat history with re-prompt
- Tool use: shell commands, file read/write, directory listing
- Multiple API accounts per provider with label selector
- **Encrypted API account backup:** Import `.enc` or `.json` backups through the browser file picker, including on Android/Termux. AES-GCM decryption and merge remain client-side; the accounts modal scrolls on small screens.
- **Model Batch Tester** — sends a test prompt to every model of a provider sequentially:
  - Auto-hides failed models (adds to hidden list)
  - Auto-classifies speed from elapsed time (< 3 s Fast, 3–8 s Medium, ≥ 8 s Slow)
  - Per-model ignore toggle (skip in tests without hiding)
  - Eye toggle (hide/show globally) per card
  - Speed select override per card
  - Syncs copilot dropdown speed tags after batch completes

---

## Unified Agent Sessions and Handoff
**Status:** ✅ Complete
**Description:** Browse and resume saved Codex, Pi, Kiro CLI, and Google Antigravity CLI sessions from the AGENT session picker. Antigravity conversation titles can be renamed for display in the Terminal TUI session list. Deletion retries transient Windows file locks and read-only permission errors, uses signature-matched cached workspace metadata when a workspace has moved or been renamed, and removes the deleted entry from the session index cache.
**Implementation:** Session picker merges each agent's local session store and sorts by modification time. Each row shows an approximate token count beside the right-aligned session ID beneath its action buttons, estimated from readable user/assistant text. A handoff starts a new native target-agent session with a concise prompt containing the source agent, session ID, and original transcript file path. The target reads the source transcript directly; the source session is not copied or modified. The active switched session shows the chronological trail of surviving handoff agents beside the timestamp; the original row shows no trail when no switched session remains.
**Files Involved:** `app.py` (routes: `/api/agent/sessions`, `/api/agent/session-context`, `/api/agent/handoffs`), `templates/index.html` (agent session picker and handoff dialog)
**Usage:** Click **AGENT** beside the workspace selector, choose the switch icon on any session, select a different agent, and optionally add a short note. Use the adjacent trash icon to permanently delete one native session; other linked agent sessions remain. If deletion fails, the error dialog shows session details and supports copying the report. For bulk deletion, failed rows remain selected so they can be retried.
**Supported directions:** Codex ↔ Pi, Codex ↔ Kiro CLI, Pi ↔ Kiro CLI.
**Notes:** Handoffs create a fresh target-agent session, not a conversion or copy of the source agent's private session format. The target is asked to read the original transcript as reference and follow any earlier handoff paths it finds there. Each newly created native session is linked back to the original conversation when it appears in the session store.
**Open in Desktop App:** The dark split button in the session picker header (`#agent-session-open-app-group`) opens the active workspace in **T3 Code**, **Antigravity**, **Kiro**, or **Codex** via `POST /api/open-in-app`. Selecting an app from the dropdown only saves it as the default in `localStorage` (`agent-session-open-default-app`), updates the main button icon/label, and marks it with a checkmark — clicking the main button opens the workspace in that app.
**Persistence:** Handoff conversation links and agent session title overrides are stored in the ignored local `tui_runtime_state.json`, separately from user configuration. The agent session metadata/token index cache is stored in the separate ignored local `agent_session_index_cache.json` to keep `tui_runtime_state.json` small and fast.

**Self-contained bridge:** gemini_live_bridge.mjs is launched by pp.py, listens on 127.0.0.1:18766, and reads the API key from GEMINI_LIVE_CONFIG_PATH (defaulting to the existing local Gemini Live config). Install the declared Node dependencies from the project root with 
pm install before using dictation.

- **Conversation thread references:** Attach other conversation threads from the thread context menu or by pasting copied thread-reference links, including threads in other projects. Their transcripts are hydrated as model context across providers, while compact references are saved with messages and preserved through queued sends, edits, and retries. Thread chips and message references open the source conversation.

- **Quote selected chat text:** Select text in a chat message to open the quote/comment popover and add the selection to the composer as context. Quote references preserve the source message ID and speaker role, can be removed from the composer, and jump back to the source message from the composer chip or saved message card. Quotes are included in provider prompt context and persist with sent messages, composer drafts, and queued sends; the stream accepts up to 12 quotes and truncates quote text to 4,000 characters each.

- **Composer drafts and pending messages:** Press **Ctrl+Enter** (or **Cmd+Enter** on macOS) to hold the current prompt and its attachments/references as a manual draft. While a response is active, ordinary **Enter** adds an auto-send item that starts when the response finishes. A stacked list above the composer shows both kinds of pending item with a content preview and actions to send, edit by restoring it to the composer, or remove it. Pending items are scoped to their workspace/chat; an item created before a new chat is assigned to that chat once it exists, and deleting a chat clears its pending items.

- **Workspace file references:** Selected `@` workspace files are sent as file-reference entries with their `@`-prefixed name, workspace-relative path, and `workspace` source, alongside the composer’s other attachments and thread references.

- **Message actions during streaming:** Messages with persistent IDs keep Copy available while a response streams; temporary `tmp_` messages expose Copy only. When streaming is inactive, persistent messages can show their usual pin/save, copy, retry/fork, and delete actions; completed assistant responses also expose Copy and pin/save when other actions are unavailable.

- **Browser element capture:** Inspect elements under the pointer and attach picked page elements to chat messages. Element context includes a selector, page URL and title, visible text, bounds, computed styles, HTML, and recent console errors; an optional screenshot can accompany it. The model receives structured text context, while a compact descriptor remains saved with the message.

- **Per-turn workspace checkpoints:** Chat records bounded, content-addressed workspace snapshots around AI turns and stores file-change summaries with completed assistant messages. Review a turn's unified diff and restore the workspace to its before or after state; binary files are tracked without textual diffs, and scan limits keep checkpointing bounded.

- **Settled chat archive:** Move inactive threads out of the active thread list into a per-project Settled drawer, then restore them when needed. Settled threads are loaded only when the drawer is opened; active responses must be stopped before a thread can be settled. Settled threads remain addressable for viewing and deletion.

- **Open project chat folder:** A chat toolbar action opens the active project's conversation storage folder in the system file manager and selects the current thread JSON when available.
- **Open external chat links:** Clicking HTTP/HTTPS links in rendered chat opens them in the host's default browser for localhost sessions; LAN clients open them in their own browser. The backend rejects non-HTTP(S) schemes, and project `file://` links keep their existing project-scoped handling.
- **Terminal → Chat and code execution bridge:** Attach selected text from any terminal pane, the last command and output, or a bounded recent output tail to the chat composer; **Fix last terminal error** adds a repair prompt. The terminal also has a quick send-to-chat control. Chat code blocks can be sent to the active pane to paste or execute, with confirmation for multiline or recognized risky commands.
- **Binary chat attachments:** Common documents, archives, audio/video, database, application, font, and design files are retained as file attachments with name, MIME type, size, and URL metadata rather than decoded as text. The user can open an uploaded file or an active-workspace file using the operating system's default application. The backend limits resolved paths to the chat upload directory or selected workspace.

- **Chat thread trash:** Deleting a thread moves it to a per-project Trash drawer, where it can be restored or permanently deleted. The drawer loads trashed threads only when opened, and offers an empty-trash action for permanent removal of all items.

- **Cross-workspace active chat runs:** A runs endpoint exposes currently active chat responses across projects with their project, thread, provider/model, status, start time, and pending approval count. Runs awaiting approval are listed first, followed by other runs in start order.

- **Finished chat run notifications:** Track completed runs in the chat run panel and let users dismiss them independently from active runs. Queue agent status polls to keep run state updates coordinated and avoid overlapping polling requests.

- **Recent run list clarity:** Keep at most one recent finished-run entry per project and chat, replacing older entries when that chat runs again. Mark the currently open chat with a dot in the run list.
- **Chat message rendering:** The message stream uses normal browser rendering and sizing and is rebuilt on each render. Open tool cards retain their expanded state when their matching cards are present after the rebuild.

## Side-by-Side Model Compare (Arena)
**Status:** ✅ Implemented
**Description:** Toggle **Compare** (`#tchat-compare-toggle-btn`) in the Integrated Chat topbar to run any two models (Gemini, Codex, Pi, Kiro, Ollama, or Live) simultaneously on the same prompt and compare their live streaming responses, tool calls, speed, and code edits side-by-side. Supports **Read-Only** mode (parallel non-destructive inspection against the live workspace) and **Sandbox** mode (clones workspace files into two isolated sandboxes `A` and `B` so both models can edit files and run commands in parallel, then computes unified diffs and lets you inspect and **Apply A/B** to the real workspace with one-click **Undo Apply**). Includes model swap, shared effort setting, multi-turn follow-ups, per-pane winner voting, and `@file` / attachment support.
**Implementation:** `chat_backend.py` (`/api/chat/compare/stream`, `/api/chat/compare/stop`, `/api/chat/compare/<compare_id>/diff`, `/api/chat/compare/<compare_id>/apply`, `/api/chat/compare/<compare_id>/undo-apply`, `/api/chat/compare/<compare_id>/cleanup`), `static/chat.js` (`initComparePanel()`, `sendComparePrompt()`, `openCompareDiffModal()`, `applyCompareWinner()`), `static/chat.css` (`.tcmp-*` split layout).

## Agent Dialogue (A ↔ B)
**Status:** ✅ Implemented
**Description:** Integrated Chat's arena mode menu includes **Agent Chat**, where two selected models alternate in a streamed discussion. Set a topic, player names and personas (including preset personas), first speaker, a turn cap or continuous mode, an optional goal, reasoning effort, and inter-turn delay. Choose **Tools: Off**, **Read-only**, **Ask approval**, or **Full access** for workspace tools; the selection persists in browser local storage and applies to both agents. Read-only turns can inspect the active workspace, Ask approval gates mutating or command actions through the shared approval UI, and Full access permits tool execution without approval. Tool calls, results, and tool-only turns appear in the shared collapsible tool cards. Continuing a discussion includes prior tool-call records in the transcript context. Pause or stop a run, add moderator notes, continue the transcript, and save the discussion as a regular project chat thread with its tool-call records.
**Implementation:** `chat_backend.py` (`/api/chat/dialogue/stream`, `/api/chat/dialogue/stop`, `/api/chat/dialogue/pause`, `/api/chat/dialogue/inject`, `/api/chat/dialogue/save`, shared `/api/chat/approve`), `static/chat.js` (`initDialoguePanel()`, `toggleDialogueMode()`, `startDialogueRun()`), `static/chat.css` (`.tdlg-*`). Provider turns route through shared provider runners with mode-specific tool filtering and loop limits. Active runs retain transcript, tool calls, approval state, pause/cancel state, and queued moderator input; tool records are summarized in subsequent agent context, and completed turns are logged with speaker, model, access mode, tool count, and elapsed time. Stopping a run denies pending approvals.

## Game Arena
**Status:** ✅ Implemented
**Description:** Integrated Chat's arena menu includes **Game Arena**, which runs two selected models against each other with a live board, score, and move/trash-talk log. Built-in games are Chess, Tic-Tac-Toe, Connect 4, Gomoku 9×9, and Rock-Paper-Scissors (configurable first-to score). The Chess board keeps its eight ranks and files in an evenly sized square grid; cells stay square and shrink within the available board width, with coordinate spacing aligned to the grid. The most recent move slides smoothly to its destination, and castling animates the rook as well. Chess uses standard legal moves, including castling, en passant, and promotion, and detects check, checkmate, stalemate, threefold repetition, the 50-move rule, and insufficient material. Chess prompts encourage coordinated development of all pieces; when the player is materially ahead, they also emphasize passed-pawn promotion, restricting the enemy king, and converting the advantage to checkmate while avoiding stalemate or repetition. Custom Rules uses a referee model to judge moves against supplied rules; Custom CLI Game connects a workspace game adapter command. Configure player names/personas, model pair, first player, effort, delay, and turn limit; pause/stop matches, rematch with swapped first player, and reset scores.
**Implementation:** `chat_backend.py` (`/api/chat/game/stream`, `/api/chat/game/stop`, `/api/chat/game/pause`; zero-dependency Chess rules and state), `static/chat.js` (`initGameArenaPanel()`, `startGameRun()`, `renderGameAll()`), `static/chat.css` (`.tgame-*`, including the Chess board). Built-in game rules validate legal moves and determine wins/draws; custom game modes use their configured referee/adapter flow.
