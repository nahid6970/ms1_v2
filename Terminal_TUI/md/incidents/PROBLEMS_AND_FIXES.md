# Problems & Fixes Log

---

## [2026-12-31] - Codex App-Server Requests and Login Could Hang or Leave Child Processes
**Problem:** Short-lived Codex app-server requests and login flows could wait without a clear initialization bound, and terminating a Windows command shim could leave its child process running. Integrated Codex chat and model comparison workers also lacked bounded idle/join waits.
**Solution:** Added process-tree termination for Codex subprocess cleanup, bounded login initialization to 12 seconds, and set 8-second direct OAuth/usage and 10-second app-server quota timeouts. Integrated Codex turns now fail after five minutes without activity; comparison runs use a shared ten-minute worker deadline and request cancellation when it expires.
**Files Modified:** `app.py`, `chat_backend.py`, `md/changelog/RECENT.md`, `md/core/ARCHITECTURE.md`, `md/core/FEATURES.md`

## [2026-12-26] - UI Freeze During Terminal Session and Agent Startup
**Problem:** The UI would freeze when switching workspaces, opening chat, or starting agents (Codex, Pi, Kiro). Sometimes the entire window became unresponsive, unable to switch chats or workspaces. The restart overlay would get stuck at 8% during session cleanup.
**Root Cause:** The `/api/session/<project>` endpoint held the global `sessions_lock` while creating new `TerminalSession` objects. On Windows, WinPTY initialization can take several seconds, blocking all workspace operations and other terminal requests. Additionally, there was no diagnostic logging when agent processes failed to spawn or their stdout readers encountered exceptions, making it impossible to diagnose hangs.
**Solution:** Moved `TerminalSession` creation **outside** the lock. The endpoint now checks for existing sessions under lock, creates new sessions without holding the lock, then briefly acquires the lock only to register the new session. Added race-condition guard to handle concurrent creation attempts. Added comprehensive incident logging: terminal startup attempts with workspace/pane/path, success with PID, failures with full traceback, and agent process spawn/reader lifecycle events (Codex, Pi, Kiro) with run_id/PID/model details.
**Files Modified:** `app.py`, `chat_backend.py`, `md/ISSUE_WORKSPACE_FREEZE_CODEX_LOGGING.md`, `md/PROBLEMS_AND_FIXES.md`

## [2026-12-26] - Composer Stop Button Persisted Across Threads and Stuck After Stream End
**Problem:** While a chat thread was running, switching to another thread or starting a new/draft chat still showed the red Stop button in the composer (and blocked sending/forking/message actions). Sometimes the Stop button also stayed visible after generation finished.
**Root Cause:** `static/chat.js` tracked generation with a single global `state.streaming` / `state.runId` / `state.abortController` instead of keying runs per `(project, chatId)`. In `sendMessage()`, `state.streaming = false` was delayed until after `await refreshRunningChat()` completed, and the SSE loop did not break cleanly on `done`/`error`. Additionally, `openChatThread()` had no sequence guard against stale fetches, and queued sends were shifted globally rather than per thread.
**Solution:** Replaced the global run state with a per-thread `state.activeRuns` map keyed by `${project}::${chatId}`. Scoped the composer Stop button, message actions, fork guard, approvals, Stop action, and queued-send handling to the active thread. Cleared the thread's active run immediately in `finally` before the final checkpoint refresh, exited the SSE reader on `done`/`error`, and added an `openChatSeq` guard plus live-run merging when switching back to a running thread.
**Files Modified:** `static/chat.js`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-26] - Integrated Chat Stream Stalled Visually After Switching Threads
**Problem:** While an AI response was streaming, opening another chat stopped the visible updates. Returning to the generating chat showed a stale checkpoint until generation finished.
**Root Cause:** The stream handler updated the original in-memory active chat. Opening another thread replaced `state.activeChat`, and the UI had no refresh path for the chat still generating. The backend already checkpointed messages during generation.
**Solution:** Keep polling the generating thread's saved state while its stream is active, merge the latest local stream event state into each refresh, and render only when that thread is selected. Fetch once more when the stream ends so returning to the thread shows the final response immediately.
**Files Modified:** `static/chat.js`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-26] - Show and Navigate Chat Summaries and Forks
**Problem:** Chat summaries were not visible in the conversation, summary generation always used the Gemini proxy, and forked chats lacked a compact way to return to their source.
**Root Cause:** Summary rendering and provider routing were missing from the chat view; summary creation did not create a navigable thread; fork metadata was not displayed in the toolbar.
**Solution:** Added a summary provider/model setting with provider-aware generation and progress feedback. Summarizing creates a new thread with the summary as its first assistant message and source metadata. Added a compact fork icon that opens the original thread, and rendered the same origin link for regular forks.
**Files Modified:** `templates/index.html`, `static/chat.js`, `static/chat.css`, `chat_backend.py`

## [2026-12-26] - Smooth Workspace Restore and Switching Motion
**Problem:** Refreshing the page or switching workspaces left the terminal UI feeling abrupt and visually muddy.
**Root Cause:** Workspace switching dimmed and blurred the whole terminal content, then removed the effect abruptly after asynchronous session restoration.
**Solution:** Removed the blur, softened the outgoing state, and added a short terminal content entrance animation after workspace restoration. The same entrance runs when restoring a workspace after refresh and respects reduced-motion preferences.
**Files Modified:** `templates/index.html`

## [2026-12-25] - Codex Daemon Refused a Shared Account Profile
**Problem:** Running `codex` after selecting a saved account profile failed because the profile's `app-server-daemon` directory was not private to the current Windows user.
**Root Cause:** The Codex profile folder inherits access for `CodexSandboxUsers` and another SID. Codex's daemon mode rejects a state directory that is shared with other principals.
**Solution:** Keep the shared profile ACL intact. Define a PowerShell `codex` wrapper in terminal sessions using a selected Codex profile, and launch Codex's app-server fallback with its supported `--no-daemon` option. The wrapper resolves the real executable and forwards all arguments, including resume and fork commands. This also covers ChatBOX quota requests routed through Terminal TUI when its direct quota lookup falls back to app-server.
**Files Modified:** `app.py`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-22] - PowerShell Command Input Rendered on Next Line Indented
**Problem:** After a command finished, typing or recalling the next command (e.g., `npm run deploy:pages`) rendered it on the line below the prompt, indented across to the right instead of directly after `myhome> `.
**Root Cause:** The generated PowerShell `prompt` function emitted the OSC marker `\x1b]9;ttui;prompt;<base64-cwd>\x07` via `Write-Host -NoNewline` before returning the visible prompt string. PSReadLine measures the visible prompt width from the string returned by `prompt` and did not strip the `;<base64-cwd>` payload, while the frontend `stripTerminalPromptMarkers()` only stripped the older payloadless `\x1b]9;ttui;prompt\x07` form. The unstripped OSC sequence leaked to xterm.js and desynchronized PSReadLine's cursor column calculation, pushing typed input onto a wrapped/indented line.
**Solution:** Return the OSC marker prepended directly to the prompt string in `app.py` (removing `Write-Host -NoNewline`), and update `stripTerminalPromptMarkers()` in `templates/index.html` to strip both `\x1b]9;ttui;prompt\x07` and `\x1b]9;ttui;prompt;<cwd>\x07` (including across PTY chunk boundaries). Also styled the prompt path with ANSI colors and `/` separators (sky-blue project name, muted `/` separators, light relative path, green `❯` chevron).
**Files Modified:** `app.py`, `templates/index.html`, `md/PROBLEMS_AND_FIXES.md`

## [2026-12-19] - Antigravity Warm-Up Failed Missing Unavailable Claude Models
**Problem:** Antigravity quota reset warm-up failed for accounts `01` and `02` with `agy did not list a usable claude model for this account.`, and even after removing Claude, manual warm-up on named account `01` reported `completed` without moving `01` off `100.0%`.
**Root Cause:** (1) `agy models` no longer lists Claude models, while `_ai_reset_warmup_agy_models()` required every requested family. (2) Commit `6a9bd4bef` switched named Google profiles from `agy_acp_server.exe` to `agy.exe --print`; `agy.exe` ignores `GEMINI_HOME` + `AGY_ACP_FORCE_FILE_STORAGE=1` and always hits the system keyring login (`00`), never warming `01`/`02`.
**Solution:** Removed Claude from Antigravity warm-up logic and from `#antigravity-usage-comparison-modal`. Restored `_ai_reset_warmup_acp_model_options()` and `_ai_reset_warmup_antigravity_acp()` for named Google profiles (Gemini-only, preserving ACP order to pick the newest model, ranking `low` → `flash` → `medium` → other) while keeping `agy.exe` only for `default`. Also wired `manuallyWarmUsageAccount()` to show live warm-up status/results/errors in `#antigravity-usage-comparison-status` and bumped the poll timeout from 60s to 90s. Verified live on `01` (`nahid69701@gmail.com`): `gemini-helium` warmed and quota moved from `100.0%` to `99.2%`.
**Files Modified:** `app.py`, `templates/index.html`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-09] - Git Rescue Inaccessible When Repository Config Is Corrupt
**Problem:** A malformed or NUL-filled `.git/config` caused Git status to fail. The status bar treated the repository as uninitialized and showed the Initialize Git button, hiding the route to the Git modal's Rescue panel. The rescue endpoint also depended on `git rev-parse`, which failed on the same damaged config.
**Root Cause:** Repository detection was coupled to successful Git commands, so unreadable repository metadata was indistinguishable from a folder without `.git`.
**Solution:** Fall back to locating `.git` metadata directly for status and rescue. Keep the status control active with a “Git needs rescue” indicator, and keep the Git modal open with its Rescue panel expanded when loading changed files hits the same metadata error. Report config health and add a confirmed repair that backs up the invalid config, writes safe defaults, and backs up/removes `FETCH_HEAD` only when it contains NUL bytes. The config backup is retained under `.git/git-ref-rescue-backups`; remotes may need to be re-added.
**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-28] - Pin Workspace Click Did Not Save or Reorder
**Problem:** Clicking a workspace's pin dot appeared to do nothing.
**Root Cause:** The pin button posted only `name` and `pinned` to the customize endpoint, which also requires a workspace path and rejected the request before applying the pin state. The sidebar sort also did not prioritize pinned workspaces.
**Solution:** Added a dedicated pin endpoint that updates only the pinned field, routed the pin action to it, and made pinned workspaces sort above unpinned workspaces.
**Files Modified:** `app.py`, `templates/index.html`

## [2026-11-28] - Workspace Width Shifted When Activating a Terminal
**Problem:** The workspace area could shift horizontally when a terminal project was opened.
**Root Cause:** The main workspace flex item kept its automatic min-content width. Wide terminal/header content could make it compete with the sidebar for width.
**Solution:** Set `min-width: 0` on the workspace and give the sidebar a fixed flex basis, including a zero basis when collapsed, so terminal content stays inside the remaining workspace width.
**Files Modified:** `templates/index.html`

## [2026-11-28] - Home Page Returned HTTP 500 After Adding Bookmark Placeholder Help
**Problem:** Opening the app home page returned an Internal Server Error.
**Root Cause:** The literal `{{field:Name}}` example in `templates/index.html` was parsed as Jinja expression syntax and failed template compilation.
**Solution:** Rendered the braces through HTML entities, then standardized bookmark placeholders on the Jinja-safe `[[Name]]` format.
**Files Modified:** `templates/index.html`, `md/FEATURES.md`

## [2026-11-28] - Output-Only Notification Triggered for Silent Commands
**Problem:** A command such as `Clear-Host` could trigger the output notification rule even when it displayed no command result.
**Root Cause:** The PTY echoes typed command text, and output detection counted that echo and ANSI terminal control sequences as command output.
**Solution:** Buffer PTY text from command submission to the prompt marker, remove ANSI/OSC sequences and the echoed command line, then test for visible output.
**Files Modified:** `app.py`, `md/FEATURES.md`

## [2026-11-26] - Saved Bookmark SVG Looked Incomplete
**Problem:** A pasted SVG icon with multiple paths or other SVG features did not render correctly in the bookmark dropdown.
**Root Cause:** An earlier save path stored a rebuilt, restricted SVG instead of the original source, which could discard paths, styles, gradients, and other markup.
**Solution:** Keep the full pasted SVG source and render it as an SVG image. For icons saved by the older implementation, clear the stored code and paste the complete SVG source from the web again. The editor now previews the SVG and offers base-color replacement and hover-color overrides.
**Files Modified:** `templates/index.html`, `app.py`

## [2026-11-26] - Global Bookmark Disappears When Its Workspace Is Deleted
**Problem:** A global bookmark was stored on its original workspace and disappeared from every workspace when that workspace entry was deleted.
**Root Cause:** Global visibility was implemented by sharing the owner's bookmark across workspaces, while deletion removed the owner and its bookmark together.
**Solution:** Preserve global bookmarks in a top-level unassigned list when deleting a workspace. Show them dimmed in the bookmark dropdown and allow assigning them to a workspace. Recover orphaned command roots with saved subcommands once on startup so existing unowned commands can be assigned.
**Files Modified:** `app.py`, `templates/index.html`

## [2026-11-26] - API Account Backup Import Failed on Android
**Problem:** Importing an encrypted API accounts backup in Chrome on Android returned an error saying the backup picker endpoint was unavailable.
**Root Cause:** The import button called a server-side Tkinter file picker, which is only available on the desktop host and cannot open Android's local file picker.
**Solution:** Open the hidden browser file input directly from the Import button and read the selected `.enc` or `.json` file with `FileReader`. Keep decryption and account merging in the browser. Constrain the accounts modal to the mobile viewport and allow it to scroll.
**Files Modified:** `templates/index.html`

## [2026-11-25] - Termux Terminal Failed to Start with an Unbound `shutil`
**Problem:** Selecting a workspace in Termux returned HTTP 500 and did not activate the terminal.
**Root Cause:** `TerminalSession.__init__` conditionally imported `shutil` inside a backup-migration branch. Python treated `shutil` as a local throughout the function, so the Termux shell lookup with `shutil.which()` failed when the migration branch had not run.
**Solution:** Use the existing module-level `shutil` import. The session API now returns the startup exception as JSON and prints the traceback; the browser displays the server error when terminal startup fails.
**Files Modified:** `app.py`, `templates/index.html`

## [2026-11-25] - Termux Did Not Show Synced Rclone Settings
**Problem:** The PC showed an Android source and pull-only mode, while Termux showed an empty source and an off toggle after config sync.
**Root Cause:** The server cached `tui_config.json` for its lifetime, so external file updates were invisible until restart. The settings endpoint also replaced a saved Android source with a runtime fallback when that path did not exist, hiding the configured value.
**Solution:** Compare the config file signature before reads and reload the in-memory cache when the file changes. Return the saved Android source to the settings form even when invalid; Rclone runtime resolution still falls back to the workspace Android path when needed. Relative Android workspace paths resolve from Termux `$HOME`.
**Files Modified:** `app.py`

## [2026-11-25] - Restoring a Recreated Empty Workspace Failed
**Problem:** Git remote restore failed after a missing workspace folder had been recreated as an empty directory. Activation and restore errors were difficult to see on mobile.
**Root Cause:** The default Git restore action cloned when the path was missing but treated an existing empty folder as a non-repository. The missing-folder restore UI suppressed errors, and terminal startup failures only reached the browser console or a generic HTTP status.
**Solution:** Allow the default restore action to clone into an empty folder, show restore errors in the dialog, and display workspace activation/session startup errors in the UI. Rclone settings now clear stale values and show a status when no workspace is active or loading fails.
**Files Modified:** `app.py`, `templates/index.html`

## [2026-11-25] - Project Check Tray Click Opened the Wrong Window
**Problem:** Clicking a GitHub or Rclone tray icon opened the default browser at the app home page instead of the installed standalone web app and the relevant project-check window.
**Root Cause:** The tray handler used `webbrowser.open()` with the generic app URL and did not identify which manager should open.
**Solution:** Find and activate the existing Workspaces Chrome window before launching anything; use the installed app-ID shortcut only when no app window exists. Send the manager choice over a global app-level Socket.IO connection so it works with no active workspace, and let only the foreground app window handle it. Right-click dismisses the tray icon without opening a browser.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-10-12] - Bangla Text Broken/Unreadable in Terminal
**Problem:** Bangla text in the terminal appeared with broken spacing — each character isolated in its own cell, matras and hasants not combining, text completely unreadable.
**Root Cause:** xterm.js uses a fixed-width cell grid. Bangla Unicode shaping requires combining multiple codepoints into single glyphs that can reorder visually. This is fundamentally incompatible with the cell model, regardless of font choice. Previous attempts (Vrinda/Nirmala UI font stack, Unicode 11 width handling) confirmed this — fonts supply glyphs but cannot change the cell model.
**Solution:** Inline row overlay. After each `pty-output` write, scroll, and resize, `renderBanglaRows()` reads the visible xterm buffer rows, detects which contain Bangla (U+0980–U+09FF), and places absolutely-positioned `<div class="bangla-row-overlay">` elements inside `.xterm-screen` at the exact pixel coordinates of those rows. The divs use a Bangla-capable font so the browser shapes the text correctly. Non-Bangla rows are left completely alone. Overlays are `pointer-events: none` so all input/interaction passes through to xterm.
**Files Modified:** `templates/index.html`

---

## [2026-10-11] - Collapsed Sidebar Flashes on Page Refresh
**Problem:** The workspace sidebar briefly appeared on refresh even when it had been collapsed.
**Root Cause:** The saved `sidebar-collapsed` state was applied in `window.onload`, after the page had already painted (and after asynchronous startup work began).
**Solution:** Read the saved sidebar width and collapsed state in the early `<head>` script, then apply a root class that collapses the sidebar before first paint. Keep that class synchronized when the sidebar toggle is used.
**Files Modified:** `templates/index.html`

---

## [2026-10-11] - Delete Workspace Leaves Empty Folder on Windows
**Problem:** Checking "Project folder" in the delete workspace modal deleted files inside the folder but left the folder itself behind.
**Root Cause:** `kill_sessions(..., wait=False)` returned before the PowerShell PTY process actually exited. The process kept the project folder as its working directory, so Windows prevented `shutil.rmtree` from removing the directory itself (only contents could be deleted).
**Solution:** Changed to `kill_sessions(..., wait=True)` in `api_project_delete_full` so processes fully exit before `rmtree` runs. Also normalized the path with `os.path.abspath` to handle trailing slashes.
**Files Modified:** `app.py`

## [2026-11-30] - Report and Retry Workspace Folder Deletion Failures
**Problem:** The Delete Workspace dialog could remove the workspace entry even when permanent folder deletion failed, while the frontend ignored backend warnings and left the failure unclear.
**Solution:** Delete the actual folder before removing its workspace entry, retry transient/read-only removal failures, verify the folder is gone, keep the entry available when deletion fails, and show returned warnings in the UI.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-10-11] - Git Status Process Buildup (30-40 processes)
**Problem:** Over time, 30-40 git processes would accumulate, lagging the system.
**Root Cause:** Each stats poll triggered 5 git subprocesses. With a 30s cache and multiple workspaces, slow git operations (large repos, antivirus) could pile up faster than they resolved.
**Solution:** Reduced to 3 git processes per scan by combining `rev-parse --show-toplevel` + `--abbrev-ref HEAD` into one call, and replacing two `diff --shortstat` calls (staged + unstaged separately) with a single `diff --shortstat HEAD`. Cache TTL reduced from 30s to 5s. Coalescing lock already prevents concurrent duplicate scans for the same repo.
**Files Modified:** `app.py` — `_get_git_status_uncached`, `GIT_STATUS_CACHE_SECONDS`

---

## [2026-10-10] - File Explorer Path Paste Silently Broken on HTTP
**Problem:** Clicking a file in the workspace file explorer did nothing — path was not pasted into the terminal and the filename didn't flash green.
**Root Cause:** `navigator.clipboard.writeText()` throws `TypeError: Cannot read properties of undefined (reading 'writeText')` on HTTP (non-localhost) because `navigator.clipboard` is `undefined` on insecure origins. This uncaught exception killed the onclick handler before `term.paste()` was reached. A secondary issue was that the handler still used the old `socket.emit('pty-input')` direct emit instead of `term.paste()`, which could silently drop on a momentarily disconnected socket.
**Solution:** Wrapped `navigator.clipboard.writeText()` in `try/catch`. Replaced direct `socket.emit` with `term.paste(relativePath)` to match all other paste paths.
**Files Modified:** `templates/index.html`

---

## [2026-10-08] - Git Exclude Patterns Not Reflected in Status Bar
**Problem:** Files added to the git modal's ⊘ Exclude list still counted toward the status bar's file-changed count, +insertions, and -deletions. The exclude patterns only filtered the modal's file list display (frontend JS) — the backend `_get_git_status_uncached` had no knowledge of them.
**Root Cause:** `_get_git_status_uncached` passed only the project pathspec to `git status --porcelain` and `git diff --shortstat`, never reading the saved `git_exclude_patterns` config.
**Solution:** Load `git_exclude_patterns` from config in `_get_git_status_uncached` and append `:(exclude,icase)**/pattern` pathspecs to both git calls. Also invalidate the git status cache for all projects in `api_post_git_exclude_patterns` so the status bar updates immediately when patterns change. The modal's `api_git_changed_files` route is intentionally left unfiltered so excluded files still appear unchecked in the modal.
**Files Modified:** `app.py`

---

## [2026-10-04] - Pasted Image Paths Sent with Literal Quote Characters
**Problem:** Pasting an image (clipboard image, drag-drop, or screenshot upload) into any AI CLI tool (Kiro, Gemini, Codex) sent the path wrapped in double quotes, e.g. `"C:/Users/.../pasted_image.png"`. The quotes appeared as literal characters in the tool's input rather than acting as shell quoting.
**Root Cause:** All four paste code paths used `` `"${result.path}"` `` to wrap the returned path — intended for PowerShell/CMD shell safety — but `paneTerm.paste()` and the `/input/` PTY write both pass text verbatim, so the `"` characters became part of the string received by the AI tool.
**Solution:** Removed quote-wrapping from all four paste paths. Paths are now sent as `result.path`. The temp directory filenames never contain spaces, so no shell quoting is needed, and AI tools receive a clean path.
**Files Modified:** `templates/index.html`

---

## [2026-10-02] - Git Status Badge Stale for Several Seconds After Commit
**Problem:** After committing via the git modal, the status bar kept showing "N files changed" for 6–7 seconds (up to 30s) before clearing to clean.
**Root Cause:** `GIT_STATUS_CACHE_SECONDS = 30`. The commit route never invalidated the cache, so `updateStatsMonitor()` called immediately after commit returned the stale cached result until the TTL expired.
**Solution:** Added `invalidate_git_status_cache(path)` that drops the cache entry for a given path. Called it in `api_git_commit` right after a successful `git commit` so the very next stats poll runs a fresh scan.
**Files Modified:** `app.py`

---

## [2026-10-01] - Git Process Buildup and Terminal Tabs Stalling
**Problem:** Git processes accumulated during active workspace monitoring. Closing tabs could leave their PowerShell sessions and child processes running, and a slow session shutdown could hold the global session lock and block opening another workspace.
**Root Cause:** The stats endpoint ran multiple Git commands every three seconds with no request coalescing. Closing a non-final tab only disconnected its socket; it never stopped its server-side PTY. Session cleanup also ran while holding the lock and the `taskkill` call had no timeout.
**Solution:** Cache and coalesce Git status scans for 30 seconds, prevent overlapping stats requests and stale workspace responses, add a per-pane stop endpoint used when closing a tab, detach sessions before cleanup, and bound `taskkill` to five seconds.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-10-01] - Multiline Terminal Paste Submitted Each Line
**Problem:** Multiline clipboard text in the embedded terminal could be interpreted as separate Enter submissions by CLI prompts.
**Root Cause:** The custom clipboard path sent text directly to the PTY, bypassing xterm.js paste transformations and bracketed-paste handling.
**Solution:** Keep the existing single-paste and deduplication flow, but pass clipboard text through the public `paneTerm.paste(text)` API. xterm.js then forwards the transformed paste through the existing `onData` handler.
**Files Modified:** `templates/index.html`

---

## [2026-09-26] - Duplicate a Workspace into a Numbered Copy
**Problem:** There was no quick way to create a similar workspace with a separate copy of the current workspace files.
**Solution:** Added an active-workspace duplicate action. It chooses the next available `-2`, `-3`, … sibling name, copies files while excluding Git metadata and common generated folders, copies category/theme/bookmarks, resets the terminal layout, registers the new workspace, and opens it.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-09-25] - Git Monitor Missed Project After Folder Case Rename
**Problem:** The Git status monitor did not reliably show edits in `testing/mypygui` after the parent directory casing changed from `Testing` to `testing`.
**Root Cause:** Git stores the tracked path with its original casing while the workspace config uses the renamed casing; status and diff queries depended on Git's implicit case-insensitive path matching.
**Solution:** Added Git's explicit `--icase-pathspecs` option to the monitor's status and diff queries and the changed-files query, so the configured workspace path matches the tracked path regardless of case.
**Files Modified:** `app.py`

---

## [2026-09-24] - Add Colors to Bookmark Commands
**Problem:** Bookmark commands had no per-command visual color, making it harder to distinguish frequently used tools in the merged command list.
**Solution:** Added an optional custom hex color to the bookmark editor, with a one-line color picker and direct six-digit hex input such as `#ff55ff`. The row uses a targeted flex-direction override so the shared vertical form layout cannot stack its controls. The color is saved with the bookmark and applied to its display name; disabling the option restores the normal theme text color.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-09-24] - Global Bookmarks Could Not Be Dragged
**Problem:** A global bookmark appeared in the merged bookmark list without a usable drag operation. Drops onto bookmarks from another workspace did nothing.
**Root Cause:** The drag handler required source and target bookmarks to belong to the same workspace, even though the visible list merges bookmarks from multiple workspaces.
**Solution:** Persist a merged display order on bookmark records and reorder the complete visible list, allowing local and global bookmarks to be dragged across workspace boundaries.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-09-24] - Terminal Tabs Hidden by Default
**Problem:** The terminal could start as a plain single pane, so there was no visible Notepad++-style tab strip or `+` tab for opening more terminals.
**Root Cause:** The default and single-pane fallback layout used `split-right`, while the tab bar only rendered for `split-tabs`.
**Solution:** Made `split-tabs` the default single-terminal layout, normalized old one-pane `split-right` layouts to tabs, kept one remaining pane in tab mode after closes, and added a `+` terminal tab.
**Files Modified:** `templates/index.html`

---

## [2026-09-24] - Ctrl+V Text Paste Still Inserted Twice
**Problem:** After blocking AI CLI image-paste shortcuts, Ctrl+V could still paste the same text twice in terminal panes.
**Root Cause:** Ctrl+V was handled by both the xterm key handler and the browser paste event handler.
**Solution:** Made the browser paste event the primary Ctrl+V text path, kept a delayed plain-text fallback when no paste event arrives, preserved Shift+Insert support, and added a short same-text dedupe guard shared by all paste paths.
**Files Modified:** `templates/index.html`

---

## [2026-09-24] - Ctrl+V Triggered AI CLI Image Paste
**Problem:** Pasting text into an AI CLI through the terminal produced repeated “Failed to paste image” errors instead of inserting the text.
**Root Cause:** Ctrl+V was allowed through to the PTY after duplicate-paste handling was added. Some AI CLI tools interpret Ctrl+V as an image-paste command.
**Solution:** Consume Ctrl+V in the frontend, read the plain clipboard text once, and send only that text to the PTY. Direct paste events continue to use the capture-phase text handler.
**Files Modified:** `templates/index.html`

---

## [2026-09-23] - Terminal Clipboard Paste Inserted Twice
**Problem:** Copying and pasting terminal text caused the pasted content to appear twice.
**Root Cause:** Ctrl+V used a custom `navigator.clipboard.readText()` emission while xterm/browser also processed the native paste event.
**Solution:** Added one capture-phase text-paste handler on the terminal pane and limited the custom clipboard path to Shift+Insert, so Ctrl+V is emitted exactly once.
**Files Modified:** `templates/index.html`

---

## [2026-09-23] - Document Terminal Clipboard and Refresh Recovery
**What Changed:** Updated the feature, architecture, UI/UX, problem/fix, and recent-session documentation to reflect single-event Ctrl+V handling, Shift+Insert paste, and retained terminal scrollback after refresh.
**Files Modified:** Markdown documentation files.

---

## [2026-09-23] - Older AI Output Missing After Page Refresh
**Problem:** After refreshing the page and scrolling to the top of a terminal, older output generated by AI tools was no longer visible.
**Root Cause:** The server replay buffer was limited to 100,000 characters and xterm.js used its default limited scrollback, so long transcripts were trimmed during restoration.
**Solution:** Increased the server-side terminal history limit to 500,000 characters and configured xterm.js with 20,000 scrollback rows.
**Files Modified:** `app.py`, `templates/index.html`

---

## [2026-09-23] - Quick Open Category Tags Shifted Position
**Problem:** In the F1 Quick Open palette, category tags appeared beside the project name for the first nine projects but moved to the far right for later projects.
**Root Cause:** The project title row used `justify-content: space-between`; the presence of the `⌘ 1–9` shortcut element changed the flex distribution.
**Solution:** Changed the row to left-aligned flex layout, made the project-name group shrinkable, and kept shortcut labels right-aligned with `margin-left: auto`.
**Files Modified:** `templates/index.html`

---

## [2026-09-22] - Missing Page Refresh Action and F5 Shortcut
**Problem:** The global restart button immediately restarted the app, but there was no visible control for refreshing only the current page, and F5 did not refresh the SPA reliably.
**Root Cause:** The restart control had only one action and the frontend did not handle the F5 key.
**Solution:** Added a restart-options menu with separate “Restart app” and “Refresh page” actions, plus a global F5 handler that prevents the browser default and calls `window.location.reload()`.
**Files Modified:** `templates/index.html`

---

## [2026-09-22] - Terminal Focus Shortcuts and Clipboard Paste
**Problem:** F1/F5 did not work when an xterm terminal pane had focus, and Ctrl+V was suppressed without inserting clipboard text. Ctrl+C selection copy also had no failure handling.
**Root Cause:** xterm.js consumed function keys before the bubbling document handler, while the custom xterm key handler returned `false` for Ctrl+V without reading the clipboard.
**Solution:** Added capture-phase F1/F5 handlers, implemented clipboard read/write for Ctrl+V/Ctrl+C, preserved Ctrl+C as terminal interrupt when there is no selection, and added Shift+Insert paste support.
**Files Modified:** `templates/index.html`

---

## [2026-09-23] - F1 Palette Visual Alignment
**Problem:** The F1 workspace window did not resemble the compact command palette shown in the reference design.
**Solution:** Restyled it as a centered dark rounded palette with a compact search/back row, grouped project results, shortcut labels, command switching, and keyboard hints.
**Files Modified:** `templates/index.html`

---

## [2026-08-31] - Ctrl+C in Terminal Pane Accidentally Closes the Browser Tab
**Problem:** Pressing Ctrl+C inside a workspace terminal pane (to cancel a running AI agent or command) would sometimes trigger the auto-close sequence, closing the entire browser tab unexpectedly.
**Root Cause:** `startBackendHealthCheck()` polled `/api/projects` every 1 second with an 800ms abort timeout and a threshold of only 2 consecutive failures. When Ctrl+C caused a subprocess/PTY cleanup that briefly blocked Flask's event loop, the fetch timed out twice in a row — enough to satisfy the failure threshold and trigger `window.close()`.
**Solution:** Removed the feature entirely (`showConnectionLostOverlay` and `startBackendHealthCheck` functions + the `window.onload` call). The feature's benefit (auto-closing a dead tab) did not outweigh the false-trigger cost for a tool used heavily with Ctrl+C.
**Files Modified:** `templates/index.html`


**Problem:** Running debug scripts via PowerShell wrapper `& { script } ; if (-not $?) { ... }` failed with parser errors:
```
Missing expression after unary operator '-not'.
Unexpected token 'True' in expression or statement.
```
**Root Cause:** The outer shell was interpreting `$?` and other PowerShell syntax before the inner command could process it, causing token parsing failures.
**Solution:** Switched to PowerShell `-EncodedCommand` with Base64 encoding. The script is converted to UTF-16LE bytes, Base64-encoded, and passed as `-EncodedCommand` so no shell interpolation occurs.
**Files Modified:** `templates/index.html` — `handleRunDebugScript()` / `executeExplorerRun()`

---

## [2026-07-06 15:40] - File Delete Shows "Error deleting file" Despite Success
**Problem:** After successfully deleting a file, the UI displayed an alert saying "Error deleting file."
**Root Cause:** The success handler called `refreshFileTree()` which **did not exist** as a function. This threw a `ReferenceError`, which was caught by the surrounding `try/catch` block and displayed the error alert.
**Solution:** Replaced `refreshFileTree()` with `loadExplorerRoot()` — the actual function that reloads the file explorer tree.
**Files Modified:** `templates/index.html` — `deleteExplorerFile()`

---

## [2026-07-06 15:28] - Debug Script Runner Interfering with Agent CLIs
**Problem:** Running a debug script executed it in the current terminal pane, which disrupted any running agent CLI session.
**Root Cause:** The original implementation wrote the command directly to the active terminal pane.
**Solution:** Changed to open a new tab via `splitTerminal('tabs', cmd + '\r')` so the debug script runs in an isolated pane.
**Files Modified:** `templates/index.html` — `handleRunDebugScript()` → `executeExplorerRun()`

---

## [2026-07-06 ~15:25] - Autocomplete Dropdown Showing `python script.py` Instead of `script.py`
**Problem:** The debug script autocomplete dropdown was displaying command-prefixed strings (e.g., `python myscript.py`) instead of just the filename.
**Root Cause:** The dropdown options were being formatted with the runner prefix before being displayed.
**Solution:** Changed to show raw filenames only (e.g., `myscript.py`, `.\\test.ps1`). The runner prefix is added only at execution time based on the selected mode.
**Files Modified:** `templates/index.html` — `filterDebugScripts()` / `openDebugScriptModal()`

---

## [2026-07-08 21:00] - Mobile Layout Disappears / Covered by Black UI Overlay
**Problem:** On mobile browsers (Safari/Chrome), the top header and bottom status bar completely disappeared or were covered by a black/blurry layer after recent commits.
**Root Cause:** Hidden modal overlays (`.modal-overlay`) with high z-index (like `ai-model-tester-modal` and `ai-system-prompt-modal` at `z-index: 3000`) had `display: flex` and were only hidden via `opacity: 0; pointer-events: none;`. A rendering/compositing bug on mobile GPUs causes the `backdrop-filter: blur(8px)` and/or the background overlay to still render and composite on top of all other page elements, blocking the entire screen.
**Solution:** Added `visibility: hidden;` to `.modal-overlay` and transitioned it in CSS (`transition: opacity 0.25s ease, visibility 0.25s ease;`), toggling it to `visibility: visible;` in `.modal-overlay.show`. This completely excludes the hidden overlays from the render tree, resolving the GPU compositing bug.
**Files Modified:** `templates/index.html` — `.modal-overlay` / `.modal-overlay.show` styles

---

## [2026-07-08 21:05] - Upload Button Only Allows Selecting One Image at a Time
**Problem:** The screenshot/image upload button (`#screenshot-upload-btn`) only allowed selecting and uploading a single image at a time.
**Root Cause:** The underlying `<input type="file" id="screenshot-file-input">` element lacked the `multiple` HTML attribute, and the `handleScreenshotFileSelect(event)` javascript handler only processed `event.target.files[0]`.
**Solution:** Added the `multiple` attribute to the input file element, and updated `handleScreenshotFileSelect` to map files to concurrent upload promises, await them with `Promise.all`, and write the resulting space-separated, quoted paths to the active terminal input.
**Files Modified:** `templates/index.html` — screenshot-file-input element & handleScreenshotFileSelect JS function

---

## [2026-07-08 23:57] - Performance Overhead from Loading Multiple JSON Configuration Files
**Problem:** The application had to load and parse six separate JSON configuration files (projects, extension icons, subcommands, starred ports, custom buttons, snippets), causing unnecessary disk I/O and potential performance bottlenecks.
**Root Cause:** The configuration system was fragmented across multiple files, each read and written independently on demand.
**Solution:** Consolidated all six JSON configuration files into a single unified config file (`tui_config.json`). Added automated backward-compatible migration logic on startup to merge existing old configuration files if `tui_config.json` doesn't exist, and implemented thread-safe in-memory configuration caching to make subsequent reads near-instantaneous.
**Files Modified:** `app.py` — Config variables, helpers, and endpoints refactored

---

## [2026-07-09 00:02] - Relocation of Unified Configuration to Main Project Directory
**Problem:** The consolidated config file `tui_config.json` was originally saved in the external backup database directory (`C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\`), which separates config from the project root.
**Root Cause:** Initial design placed it alongside original backups, but placing it in the main project directory makes the app more self-contained.
**Solution:** Changed `CONFIG_FILE` path to point to the local project root (`tui_config.json`). Enhanced startup migration logic to: (1) check for the backup folder's `tui_config.json` and copy/migrate it locally, or (2) fallback to migrating from the original 6 separate JSON files. Added `tui_config.json` to `.gitignore` to prevent committing local workspace state.
**Files Modified:** `app.py` — Updated CONFIG_FILE path and migrate_existing_configs, `.gitignore` — added tui_config.json

---

## [2026-07-09 00:04] - Relocation of Project_data to Main Project Directory
**Problem:** Project-specific workspace metadata (PowerShell profiles, command history) was stored externally inside the backup directory (`C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\Project_data\`).
**Root Cause:** Initial layout path placed `Project_data` inside the database backup location, making it dependent on an external directory path structure.
**Solution:** Relocated `Project_data` directory to the local main project root. Added copy-on-initialization migration logic in the backend to check for the backup folder's existing project data folder and migrate it locally if it doesn't already exist.
**Files Modified:** `app.py` — Updated `project_data_dir` path and added copy-on-init migration logic

---

## [2026-07-09 00:20] - Git Constantly Shows `tui_config.json` Modified
**Problem:** Whenever the user works on the project, Git shows `tui_config.json` as modified even when the user hasn't made any manual configuration changes.
**Root Cause:** On page load or session init, the frontend called `saveTerminalLayoutState()` which unconditionally sent a POST request to `/api/projects/<project>/layout` with the new layout. The backend then wrote the configuration file back to disk, causing Git tracking noise.
**Solution:** 
1. Updated `saveTerminalLayoutState` in `templates/index.html` to skip the REST API request if the active project's layout already matches the new state, or if no layout is saved yet and the new state is the default layout.
2. Updated `set_config_val` in `app.py` to check if the new configuration value is identical to the cached version, skipping file write operations if no data changes have occurred.
3. Untracked `tui_config.json` in Git using `git rm --cached` so that local changes to `tui_config.json` are completely ignored by Git.
**Files Modified:** `templates/index.html` — `saveTerminalLayoutState` function; `app.py` — `set_config_val` function.

---

## [2026-07-09 08:10] - Relocate Custom AI Prompts and Button Styles to tui_config.json
**Problem:** Custom AI system prompts, the active system prompt ID selection, and system prompt button styles were stored in Chrome's browser `localStorage`, making them non-persistent across different browsers, devices, or clear-site-data actions.
**Root Cause:** The system prompts feature was initially implemented solely on the client side, separating prompt state from the main backend configuration JSON file.
**Solution:** 
1. Created new GET/POST backend endpoints in `app.py` (`/api/system-prompts`, `/api/active-system-prompt-id`, and `/api/system-prompt-btn-style`) to read and write these settings directly to the consolidated `tui_config.json`.
2. Updated the frontend JavaScript in `templates/index.html` to fetch the configuration state from the server on page load and maintain the state in memory.
3. Implemented a client-side auto-migration check during page initialization to seamlessly upload any existing prompt data from `localStorage` to `tui_config.json` if the server config is empty.
**Files Modified:** `app.py` — added prompt config endpoints; `templates/index.html` — updated system prompt storage helpers, dropdown population, and submission logic.


## [2026-12-26] - Pasting Chat Attachments Also Sent an Image Path to the Terminal
**Problem:** Pasting a copied file or image into the chat composer attached it to the chat, but also caused the active terminal to receive a path under `screenshot_temp`. This happened in every workspace.
**Root Cause:** The chat composer handled the pasted file, then the page-wide image paste listener also processed the same bubbling event and sent its saved image path to the active terminal. That listener did not check whether the paste originated inside the chat panel.
**Solution:** Ignore paste events originating inside `#tui-chat-panel` in the global terminal image-paste listener. The chat composer remains responsible for attaching those files.
**Files Modified:** `templates/index.html`

# 2026-12-27 — Duplicate terminal session cleanup could block the session lock

When concurrent requests created the same terminal session, the losing request terminated its duplicate PTY while holding `sessions_lock`. PTY termination can block, delaying unrelated session lookups and registrations. The losing session is now captured under the lock and terminated on a daemon thread after the lock is released.

Chat backend Codex, Pi, and Kiro startup logging also now uses a module-level incident logger, avoiding runtime imports from `app` during provider turns.



## [2026-12-27] - Codex Chat Approval Mode (Ask Approval) Not Working — FIXED
**Problem:** The chat access mode button's "Ask approval" setting works correctly for Gemini, Pi, Kiro, and Ollama providers, but Codex was auto-executing tool calls even when `access_mode` was set to `"ask"`.
**Investigation:** Added diagnostic logging and confirmed that `access_mode=ask` and `approvalPolicy=on-request` were being passed correctly to the Codex process. However, Codex was not sending any approval requests back.
**Root Cause:** The sandbox policy for "ask" mode was using `workspaceWrite` with pre-granted `writableRoots`, which gave Codex permission to write to the workspace directory without asking. This made the `approvalPolicy: "on-request"` setting ineffective because Codex already had the permissions it needed.
**Solution:** Changed the sandbox policy for "ask" mode from `workspaceWrite` with `writableRoots` to `readOnly`. Now Codex must request approval for any write operation, file change, or command execution. The approval UI appears correctly and user decisions are honored.
**Mode Mapping After Fix:**
- **Full access** → `approvalPolicy: "never"`, `sandboxPolicy: {"type": "dangerFullAccess"}` (auto-approve everything)
- **Ask approval** → `approvalPolicy: "on-request"`, `sandboxPolicy: {"type": "readOnly", "networkAccess": False}` (must ask for all operations)
- **Read-only** → `approvalPolicy: "never"`, `sandboxPolicy: {"type": "readOnly", "networkAccess": False}` (deny all write operations)
**Files Modified:** `chat_backend.py`, `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`

## [2026-12-29] - Integrated Chat Toggle Broken After Restart
**Problem:** The integrated Chat section could not be opened after restarting the PC; clicking its toolbar button did nothing or raised an undefined-function error.
**Root Cause:** Commit `9ff73b2` deleted `static/chat.js`, which defines `toggleTUIChatView()` and initializes the chat UI. `templates/index.html` still rendered the chat toggle and panel and still referenced `/static/chat.js`, so the page had no chat behavior after reload.
**Solution:** Restored `static/chat.js` byte-for-byte from the parent of the deletion commit, preserving the existing chat features and matching the current template.
**Files Modified:** `static/chat.js`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`
