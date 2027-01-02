# Recent Development Log

## [2027-01-03] Add a dedicated Gemini Live Bridge restart action
- Changed the global restart button into a menu with separate Terminal TUI and Gemini Live Bridge restart actions. The menu supports outside-click and Escape dismissal.
- Added `POST /api/live-bridge/restart`: it stops a listener on port `18766` when possible, launches `gemini_live_bridge.mjs`, then polls `/health` for up to six seconds and reports the result.
**Files Modified:** `app.py`, `gemini_live_bridge.mjs`, `static/js/05_bookmarks_layout.js`, `templates/index.html`, `md/core/FEATURES.md`, `md/changelog/RECENT.md`.
## [2027-01-02] - Track AppLOCK Usage and Add AI Studio Extension Icons
- AppLOCK now samples tracked applications for running process count, aggregate memory use, foreground focus time, and active window title. Per-app usage dialogs show live status, today and all-time foreground totals, current-session details, and up to 50 recent sessions, with a clear-history action. Data is persisted in `%APPDATA%/PyAppLocker/usage.json`, separate from configuration, and active sessions are finalized at monitor shutdown.
- Added 16, 32, 48, and 128 pixel icon assets for the AI Studio Bridge Chrome extension and wired them into the manifest for the extension and toolbar action.

## [2027-01-02] - Quote Selected Chat Text in a Follow-Up
- Selecting text in a chat message opens a compact action popover to quote the selection or add it as a comment/context reference to the composer.
- Quote references retain the source message ID and role, appear as removable composer chips, and can jump back to the source message; they also survive draft and queued-send restoration.
- The chat stream accepts up to 12 quote references, truncates each quote to 4,000 characters, stores compact quote descriptors with the user message, and adds readable quoted text to provider prompt context.

## [2027-01-02] - Run Selected Codex Profiles Without the Daemon
- The PowerShell script generated for a selected Codex profile now defines a `codex` wrapper that resolves the installed executable and forwards arguments with `--no-daemon`.
- This avoids Codex's daemon state-directory privacy error for profile homes shared with other Windows users; missing Codex installations produce a clear PATH error.

## [2027-01-02] - Browse Saved Agent Sessions Across Workspaces
- Added an **All workspaces** toggle to the Agent Session Picker to list saved Codex, Pi, Kiro, Antigravity, and Freebuff sessions across configured workspaces and other detected folders.
- Cross-workspace results include a workspace badge and searchable workspace name; counts and empty states describe the selected scope.
- Session deletion, including bulk deletion, supports the all-workspaces view while retaining the existing workspace-scoped default.

## [2027-01-01] - Log Browser Chat Errors and UI Freeze Diagnostics
- Added `POST /api/chat/client-incident`, which bounds and records browser client incident payloads through the shared incident logger.
- The chat client reports uncaught JavaScript errors, unhandled promise rejections, main-thread long tasks of 500 ms or more, and visible event-loop stalls of eight seconds or more, with current stream context and DOM size where relevant.
- A throttled localStorage breadcrumb records recent stream state so a reload after an active stream can be logged as a stale-stream incident; normal reports are rate-limited in the browser.

## [2027-01-01] - Forward Screenshot Images in Gemini Live Bridge (`/live-tool-result`)
- Extended `POST /live-tool-result` in `gemini_live_bridge.mjs` to accept an optional `images: [{ data, mimeType }]` array alongside `function_responses`.
- After `session.sendToolResponse({ functionResponses })`, forwards each image via `session.sendRealtimeInput({ video: { data, mimeType } })` so tool-enabled Gemini Live callers (`Gemini_CLI` and `gemini-live-app` CLI mode) can visually see `take_screenshot` / `inspect_image` results.
- Kept full backward compatibility with Terminal TUI's existing `/live-tool-result` payload.

## [2027-01-01] - Persist Queued Sends and Restore Rich Prompt History
- Persist pending drafts and auto-send queue items through `GET`/`PUT /api/chat/queued-sends` in `json/queued_sends.json`, restoring them when Chat initializes.
- Prompt history now includes attachment-only messages and retains attachment metadata, inline image segments, and referenced skills; entries are distinguished by text and attachment identity.
- Browsing history restores rich prompt content and preserves the complete composer draft, including attachments and file, skill, thread, and element references.

## [2027-01-01] - Attach Docs Follow-Up to Initial Prompt
- Added a persistent **Attach follow-up to first prompt** option (`tui-docs-append-followup`) to the Docs Drift menu.
- When enabled, the configured follow-up text (or the built-in default) is appended to the initial documentation update prompt and sent in the same turn; a separate queued follow-up is not created.
- When disabled, the existing **Follow-up Message** behavior queues and sends the follow-up after the initial response succeeds.

## [2027-01-01] - Improve Chat Message Actions and Workspace File References
- Keep Copy available for messages with IDs during active chat streaming; completed messages retain their available pin/save and copy controls, while other message actions remain hidden during streaming.
- Show Copy for temporary messages when they have an ID, without exposing persistent-message actions for `tmp_` IDs.
- Include each selected `@` workspace file in the outgoing chat attachment payload with its workspace path and source metadata, alongside regular attachments and thread references.

## [2027-01-01] - Refresh Cross-Workspace Conversation Switcher
- Restyled the F2 conversation switcher to match the F1 Quick Open palette, with a compact search/back header, filter chips, count, grouped results, and keyboard-hint footer.
- Added all/workspace/hide-documentation filters, matching-text highlights, recency groups, and distinct documentation-update row labels and styling.

## [2027-01-01] - Improve Game Arena Chess Guidance and Move Animation
- Added turn-aware strategy guidance to chess prompts: models are encouraged to develop and coordinate all pieces, and material-leading players are directed to advance passed pawns, restrict the opposing king, and pursue checkmate while avoiding repetition or stalemate.
- Added a smooth slide animation for the latest chess move, including the rook's movement during castling.

## [2027-01-01] - Refine Game Arena Chessboard Layout
- Adjusted the chessboard grid to keep all eight rows and columns evenly sized within its square area, with board cells constrained to square dimensions and allowed to shrink cleanly.
- Increased spacing around rank and file coordinates to improve alignment with the board.

## [2027-01-01] - Add Chess to Game Arena
- Added Chess as a built-in Game Arena match for two selected models, with a rendered 8×8 board, move log, captured pieces, check status, and material balance.
- Added standard legal move handling including castling, en passant, and promotion, plus checkmate, stalemate, threefold repetition, 50-move, and insufficient-material results. The backend implementation has no added dependency.

## [2027-01-01] - Add AI Studio Web Usage Tab to Chat Usage Dialog
- Added an **AI Studio Web** tab that reads usage recorded by the Chrome extension from `/api/browser/aistudio/usage`, with an on-demand refresh and a remembered tab selection.
- Redesigned the usage view with a quota ring, KPI cards, ranked account bars, a Today/All Time selector, an aggregated Models Today donut, and per-model limit/token bars. Account selection defaults to today when requests exist, otherwise all-time.
- Show today and all-time request counts, estimated tokens, exhausted models, per-account/model usage, and configured or learned caps.
- Documented the new usage view in the feature and UI references.

## [2027-01-01] - Lower Chat Quota Warning Default
- Changed the default Codex and Kiro quota warning threshold from 15% to 5%. The configurable threshold still controls the low-quota warning and automatic account-switch trigger; automatic switching remains off by default.

## [2027-01-01] - Preserve Chat Scroll Position When Switching
- Save each integrated chat's scroll offset in browser memory before switching chats or projects, keyed by workspace and chat ID.
- Restore the saved position when returning to a chat; chats previously scrolled near the bottom resume at the bottom, while other chats restore their prior offset.

## [2027-01-01] - Restore Full Chat Message Rendering and Continuous Project Polling
- Rebuild the integrated chat message stream on each render while preserving which tool cards are open; remove the rendered-chat prefix tracking and append-only/tail-update path.
- Keep GitHub/Rclone project auto-check state, results, and countdown polling active on their normal intervals regardless of document visibility or Settings modal state.
- Keep the active workspace stats monitor updating on its interval in hidden tabs and remove the visibility-return refresh handler.

## [2027-01-01] - Remove Chat Message Content Visibility Hint
- Removed `content-visibility: auto` and the intrinsic-size estimate from `.tchat-msg`; chat messages now use normal browser rendering and sizing.
- Kept the incremental message renderer, which updates the tail and appends messages without rebuilding the full stream when possible.

## [2027-01-01] - Start Docs Follow-Ups in the Background
- Queued Docs Drift follow-ups now retain their target workspace and chat, so they start automatically after the initial update succeeds even when the user has switched to another thread.
- Show a toast when the follow-up starts in the background; failed or stopped updates still remove the queued follow-up when the catch-up thread is active.
- Updated the Docs Drift feature and UI notes for the background-send behavior.

## [2027-01-01] - Reduce Integrated Chat Message Rendering Work
- Apply `content-visibility: auto` with an intrinsic message size so off-screen chat messages can skip rendering work while retaining scroll layout.
- Reuse existing rendered message nodes when the active thread is unchanged and its existing message IDs remain a prefix of the new list: refresh the current tail message, append newly added messages, and update summary content in place.
- Fall back to a full message rebuild when the thread changes, messages are edited, or the summary structure changes; preserve open tool cards during replacement/rebuild.

## [2027-01-01] - Preserve Docs Follow-Up When Switching Threads
- Keep the queued documentation follow-up when the user switches away from the catch-up thread before its initial response finishes; it auto-sends when they return to that thread.
- Continue removing the follow-up when the initial response fails or is stopped in the catch-up thread, and show a toast explaining that a follow-up is still queued after a thread switch.
- Updated the Docs Drift feature and UI notes to describe the thread-switch behavior.

## [2027-01-01] - Reduce Background Overlay Effects and AI Usage UI Updates
- Removed backdrop blur from several full-screen chat and application overlays and darkened their scrims; the restart progress overlay now uses a more opaque background without blur.
- Skip AI usage polling work while the document is hidden, reuse one Pacific-time formatter for daily reset calculations, and update usage DOM content only when the rendered value changes.

## [2027-01-01] - Pause Project and Workspace Stats Polling in Hidden Tabs
- Skip routine GitHub/Rclone project auto-check status and result fetches while the page is hidden; refresh server state and results when the page becomes visible again.
- Update project check countdowns only while the Settings modal is open and the page is visible, with an immediate refresh on visibility return when applicable.
- Skip background workspace stats monitor requests while hidden and refresh the active workspace stats when the page becomes visible.

## [2027-01-01] - Group Discovered Local Browser Ports
- Classify discovered listening ports as **Dev & Apps** or **System & Background** using preferred ports, recognized development/application process names, and known system process names; keep system ports collapsed by default.
- Sort application ports ahead of system ports, show port numbers and process labels in compact chips, and increase the result cap from 24 to 28.
- Allow the browser start panel to scroll when the grouped port list exceeds its available height.

## [2027-01-01] - Scope Workspace Category Filter Updates
- Reapply an active category filter when workspace rows are added to either workspace list, using child-list observers on the two list containers instead of observing all of `document.body`.
- Avoid filter-driven reflows from terminal output, chat streaming, and hover-state mutations; recalculate category icon overlap after repositioning an existing strip.
- Updated the category filter feature, UI, and architecture notes.

## [2027-01-01] - Reduce Git Documentation Status Refresh Work
- Cached docs-status responses for 10 seconds per workspace and detail mode, coalesced concurrent backend refreshes, and invalidated the cache after Git status changes and ignored commit/extension updates.
- Debounced frontend refresh triggers by 800 ms, prevented overlapping docs-status fetches, and raised the focus/visibility refresh age threshold from four to 30 seconds.
- Updated the feature, architecture, and AI context documentation for the new refresh behavior.

## [2027-01-01] - Send Documentation Review Follow-Up from Pending Queue
- Queue the configured follow-up before the documentation catch-up response runs, so the normal pending-send workflow sends it automatically after a successful, non-stopped response.
- Remove the queued follow-up when the initial response fails or is stopped; update the Docs Drift feature and UI notes to describe this behavior.

## [2027-01-01] - Add Optional Documentation Review Follow-Up
- Added a persistent **Follow-up Message** toggle and editable prompt to the Docs Drift context menu; the toggle and custom prompt persist in browser local storage, and an empty prompt uses the built-in review-and-correct message.
- After a successful, non-stopped documentation update response, the configured follow-up is added to the composer queue as a draft in the same catch-up chat for review or manual sending; failed or stopped responses do not queue it.
- Documented the setting, prompt editor, and queue behavior in the feature and UI notes.

## [2026-12-31] - Enhance AI Studio Interactions API and Turn Footer Token Tracking
- Added support for `CreateInteraction` and `GetInteractionStream` network requests in the AI Studio extension network hook, along with active interaction tracking and streaming generation lifecycle management.
- Implemented turn footer token parsing (`detectLatestTurnFooterTokens`, `parseHumanTokenCount`) in `content.js` to extract precise IN/OUT/THINK token counts from model turn footers and clean token badges from text extraction.
- Added extension context invalidation handling to gracefully stop background timers and prompt for a refresh when the extension context is invalidated.

## [2026-12-31] - Stabilize AI Studio Usage Turn and Model Tracking
- Extract usage replies from outer model turns, remove thought/reasoning and UI chrome from the measured text, and ignore thought-only turns.
- Wait for reply text to remain stable across consecutive checks before finalizing estimates; this handles delayed rendering and streaming without prematurely closing a turn.
- Prefer the latest network model identity, keep manually selected/custom models pinned against polling updates, and ignore unrelated `MakerSuiteService` requests in the network tracker.

## [2026-12-31] - Improve AI Studio Usage Tracking During Streaming
- Select only outer AI Studio turn elements to avoid duplicate or nested reply text, and choose the largest matching token-count value before visible accessibility-label fallbacks.
- Sync estimated output tokens incrementally while replies grow, then finalize pending turns after generation settles so delayed rendering and HTTP 429 responses are handled consistently.
- Reverse both request and token estimates for failed turns with no reply, allow signed token deltas through the usage API, and keep learned daily caps from decreasing.
- Updated the AI Studio extension guide, feature specification, UI notes, and architecture notes for the revised usage accounting.

## [2026-12-31] - Compact GitHub Project Tool Row
- Centered the GitHub project tool controls, tightened their spacing and button sizing, and allowed the toolbar to wrap when needed.

## [2026-12-31] - Allow AI Studio Merge Prompts Without Selected Files
- Removed the requirement to select at least one Merger file before building, injecting, or copying a merge prompt.
- Empty workspaces now receive an explicit empty-project note with guidance to create files using `replace_file`; workspaces with files but no selected files receive a “No files attached yet” note.
- Updated prompt status text and documented both no-selection cases in the AI Studio extension guide and feature specification.

## [2026-12-31] - Document AI Studio Browser JavaScript Run Mode
- Expanded the extension guide and feature specification with the `js` run label, page-context execution behavior, async and return-value support, console stream mapping, automatic output copying, and the `@diag` shortcut.

## [2026-12-31] - Add Compact AI Studio Merge Prompt Copy
- Added a compact pill button to copy the merge prompt for the selected Merger files.
- The action loads the workspace file inventory on demand, requires a selected workspace, blocks duplicate builds while busy, and uses the safe clipboard helper with a clear failure status.
- Documented the compact pill workflow in the AI Studio extension guide and feature specification.

## [2026-12-31] - Route AI Studio Browser JavaScript Through User Scripts
- Run-tab and Grab & Run browser JavaScript now execute through `chrome.userScripts.execute` in the AI Studio page's main world, allowing execution under the page's Trusted Types policy while retaining correlated output and console capture.
- Documented the required **Allow User Scripts** extension setting for Chrome 138+ and the need to refresh AI Studio after reloading the extension.

## [2026-12-31] - Remove AI Studio Starter Template Copy Controls
- Removed **Tpl** from the compact AI Studio extension pill and **Copy Tpl** from the expanded Merger preparation view. The extension keeps the existing prompt injection and copy actions.

## [2026-12-31] - Add AI Studio Starter Template Copy Controls
- Added a **Tpl** control to the collapsed AI Studio extension pill. It copied the full protocol and format rules from Terminal TUI, with a minimal `@@FILE` / `@@MODE` / `@@RUN` starter template fallback when Terminal TUI was unavailable.
- Added **Copy Tpl** to the expanded Merger preparation actions to copy the minimal starter template, including replace-block and PowerShell run examples.

## [2026-12-31] - Add AI Studio Page JavaScript Diagnostics and Request-Level Usage Tracking
- Added a Run-tab **browser js** mode that evaluates JavaScript in the AI Studio page, captures console output and errors, and returns bounded results; `@diag` reports hook state, current model, generation count, token UI text, chat-turn count, widget presence, and recent page warnings/errors.
- Added a **Page Diag** one-click action that runs the built-in report and copies its formatted output. Manual commands and `[[TUI_RUN:]] js` / `[[TUI_RUN:]] browser_js` blocks can run page JavaScript without selecting a workspace.
- Usage tracking now counts distinct network-observed generation requests at request start, associates their completion status with pending turns, and estimates output from the completed reply. Token-context detection prioritizes AI Studio token-count elements; usage-sync failures are logged for diagnostics.

## [2026-12-31] - Refresh Git Documentation Drift Status Automatically
- Recheck Markdown drift after successful Git commit and file mutation operations, including merge apply, overwrite/write/delete, discard, restore, stash, and checkout.
- Watch the status bar Git summary and refresh docs status when its branch or displayed state changes; refresh again when the page becomes visible or focused if the last check is at least four seconds old.
- Debounce mutation-triggered refreshes and avoid overlapping them while a docs status request is already busy.

## [2026-12-31] - Improve AI Studio Usage Model Detection and Controls
- Added a document-start page-world fetch/XHR hook that reports actual AI Studio model IDs even with the model sidebar closed, plus generation HTTP 429 status signals.
- Added manual tracked-model selection and custom model entry, corrected just-started turn attribution when the network model arrives, and formatted million-scale token totals compactly.
- Restricted quota detection to visible AI Studio alert/error surfaces and stopped tracking cleanly when Chrome invalidates the extension context, with a refresh prompt.
## [2026-12-31] - Refine AI Studio Usage Tracking
- Keep account/model usage tracking active when the floating widget is disabled or hidden.
- Reset the turn baseline on URL changes and suppress thread hydration, post-generation updates, and brief Stop-button flicker to avoid duplicate or historical counts; retain a fallback for fast replies missed between polls.
- Estimate output tokens from only the newly added reply text, and reverse failed request estimates when a quota error appears without a new reply.

## [2026-12-31] - Improve AI Studio Usage Model Detection and Cleanup
- Ignore an `unknown` saved model and recover the detected model from the account's most recently used known model history when current detection is empty.
- Check visible model selectors, mounted selectors in collapsed settings, and short visible model-labelled controls outside chat turns; save detected model changes locally.
- Added a remove control to each Usage model row and backend `delete_model` handling to remove the selected account's model history entry.

## [2026-12-31] - Track AI Studio Playground Daily Usage
- Added a Usage tab and compact pill that track estimated turns and input/output tokens by detected Google account and model, show a daily reset countdown and model history, and flag detected daily quota exhaustion.
- Added manual count adjustments, per-model custom caps, learned caps from daily-limit errors, and local/backend synchronization with daily rollover at midnight Pacific Time.
- Added `GET/POST /api/browser/aistudio/usage`; the backend stores the tracker in `Project_data/_aistudio_web_usage.json` with serialized, atomic persistence.
- Usage is an estimate because AI Studio does not expose a live remaining-quota API.

## [2026-12-31] - Add Composer Drafts and Manageable Pending Messages
- Press **Ctrl+Enter** (or **Cmd+Enter** on macOS) to hold the current composer payload as a draft while a chat response is running; ordinary **Enter** still sends immediately or queues the message for automatic send after the response.
- Show pending items as stacked pills above the composer, with controls to send now, move an item back to the composer for editing, or remove it. Pills distinguish held drafts from auto-send queue items and summarize attached content.
- Preserve referenced agents when queued messages are sent, include agent-only payloads, and associate pending items with a newly created chat when applicable. Remove pending items when their chat is deleted.

## [2026-12-31] - Keep AI Studio Extension Status Visible Around the Panel
- Moved the extension's status message into a floating panel footer so it no longer changes the panel's layout.
- The status appears below the panel when space permits and flips above it when the panel is near the bottom of the viewport; its position updates on resize and while dragging.
- Repositioned the footer whenever a non-empty status is set and after the panel is rendered.

## [2026-12-31] - Refine AI File Picker Layout and Scrolling
- Moved the **+ MD** control onto the provider/model row and increased its height and text size for clearer access.
- Tightened the provider/model row and aligned the model dropdown to the right within its available width.
- Updated the extension's Soft Light palette to muted cool-gray surfaces with clearer secondary text.
- Suppressed horizontal overflow and reserved scrollbar space in the extension's scrollable lists and panels to keep content aligned.

## [2026-12-31] - Refine AI Studio Extension UI, Theming, and File Path Rendering
- Added `#ais-foot` footer visibility handling in the status indicator when message states change.
- Split rendered file paths in the Merger inventory into distinct directory and filename spans for targeted styling.
- Updated base WebKit scrollbar width to 6px and anchored textarea resizer backgrounds to prevent rendering artifacts.
- Refactored Soft Light and Dark theme variables, panel dimensions, pill spacing, shadow depths, and status indicator dots.
- Added a persistent Font rendering setting with ClearType (`auto`) and Smooth (`antialiased`) modes; the default is ClearType, and Reset restores it.
- Updated the extension's fallback font order, isolated its host typography from AI Studio page styles, and routed its UI and monospace text through the selected font preferences.
- Reduced default UI font weights and adjusted dark-theme text and status colors for a softer, more balanced appearance.


## [2026-12-31] - Support Chat Provider Models for AI Commit Suggestions and Enhance Dropdown Selection
- Added search filtering and provider grouping to the AI suggestion dropdown in `09_sched_rclone.js` and updated `app.css` styles.


## [2026-12-31] - Persist AI Model Selection for Markdown Documentation Updates
- Added `tui-docs-model` persistence in browser local storage and a model selection dropdown (`tui-docs-model-select`) in the Docs Drift popover.
- Integrated the user's pinned documentation model into `triggerGitDocsAiSuggest`, falling back to the UI selection or default when unset.


## [2026-12-31] - Harden Chat Snippet Persistence and Reordering
- `POST /api/chat/snippets` now normalizes the submitted list and atomically writes it to the tracked `json/snippets.json` file, keeping edits aligned with the source used to load snippets.
- The snippet popover uses delegated list handlers for insertion, hover selection, and drag-and-drop; dragging is disabled while filtering, and successful reorder saves confirm with a toast.


## [2026-12-31] - Reorder Chat Prompt Snippets by Dragging
- Added drag-and-drop ordering to the integrated-chat snippet popover, with a visible drag handle and cursor/drag feedback.
- Persisted the reordered full snippet list through `POST /api/chat/snippets/reorder`, which atomically writes `json/snippets.json` and reports invalid input or write failures.

## [2026-12-31] - Move Default Chat Snippets to a Tracked JSON File
- Moved the starter integrated-chat prompt snippets out of `chat_backend.py` defaults into `json/snippets.json`.
- Chat configuration loading now always uses that file for `chat_snippets`, overriding any list from `chat_config.json`; missing or invalid data falls back to an empty list.
- Updated architecture and feature documentation to identify the tracked file as the source for default snippets.

## [2026-12-31] - Expand AI Documentation Initialization Guidance
- Updated the Git documentation initialization/organization prompt and the default chat snippet to request comprehensive, AI-agent-friendly Markdown documentation, based on inspection of real code and existing docs.
- Defined `md/core/AI_CONTEXT.md` as a standalone project reference with stack and structure maps, feature-to-file mappings, entry points, diagnostic commands, dependencies, invariants, gotchas, preferred workflow, and a “Where Is...?” lookup.
- Kept the workflow scoped to Markdown edits and clarified the separation of current project facts from changelog and incident history.

## [2026-12-31] - Add Agent Storage Cleanup and Arena-Aware Thread Summaries
- Added `POST /api/agent/storage-cleanup` with dry-run reporting and cleanup for empty Kiro v3 folders, stale session-index entries, inactive Compare sandboxes, orphaned Pi RPC transcripts, and reclaimable Antigravity SQLite pages.
- Cleanup results include category counts and byte totals, with warnings for busy databases and failed file operations.
- Chat thread summaries now normalize chat/compare/dialogue/game kinds and derive non-chat counts and summary metadata from saved Arena state, including model/provider details and mode-specific fields.

## [2026-12-31] - Improve Saved Agent Session Deletion Feedback and Reliability
- Saved agent session deletion now retries transient Windows file locks and read-only file failures, removes stale session-index cache entries after successful deletion, and uses cached workspace metadata to validate deletion after a workspace has been renamed or moved.
- Antigravity summary and conversation SQLite connections are explicitly closed; summary deletion commits within the connection transaction.
- Individual and bulk deletion failures now open a detailed error dialog with per-session IDs, paths, and messages, plus a copy-errors action. Bulk failures keep their rows selected for retry, with guidance for locked Antigravity files.

## [2026-12-31] - Add Tool Access Modes to Agent Chat
- Replaced Agent Chat's read-only tools checkbox with a persisted access selector offering Off, Read-only, Ask approval, and Full access. Each mode applies the corresponding enabled-tool policy and turn limit to both agents.
- Streamed tool starts, results, and approval requests into the dialogue transcript with the existing tool cards; approvals use the shared chat approval endpoint, and stopping a dialogue denies its pending approvals.
- Saved dialogue transcripts now retain tool-call records so saved chat threads can show the actions taken. Moderator and partner transcript context also includes concise tool-use summaries, and continuing a discussion sends prior tool calls back as history.
- Tool-only agent turns are retained as transcript entries, the tool-access selector sits with the main dialogue controls, and completed turns log speaker, model, access mode, tool count, and elapsed time.

## [2026-12-31] - Harden Codex App-Server Login and Process Cleanup
- Added process-tree termination for short-lived Codex app-server requests and login flows so Windows `.cmd` shims do not leave child processes behind.
- Codex login now waits up to 12 seconds for the app-server `initialize` response before starting OAuth, and cleans up the process tree on startup errors and completion.
- Reduced direct Codex OAuth refresh and usage request timeouts to 8 seconds, and the app-server fallback timeout to 10 seconds.
- Integrated Codex chat turns now fail with a clear error after five minutes without activity; tool approval requests count as activity. Model comparison threads share a ten-minute join deadline and request cancellation if it expires.

## [2026-12-31] - Add Optional Auto-Commit After Documentation Catch-Up
- Added an **Auto-commit after MD update** toggle to the Git documentation badge menu, persisted in browser local storage (`tui-docs-auto-commit`). When enabled, a documentation catch-up that finishes cleanly triggers the existing AI Suggest & Commit action if the active workspace has uncommitted changes.
- The automatic action is skipped after failed or stopped catch-ups, when there are no uncommitted changes, or when the user has switched to another workspace.

## [2026-12-31] - Refine the Clean Documentation Badge
- Restyled the Git documentation coverage badge's clean state as a compact, borderless green check icon with a subtle hover emphasis; the Git modal uses a slightly larger version.

## [2026-12-31] - Improve Git Documentation Catch-Up Actions
- Added a persistent **Committed / Uncommitted** preference to the documentation badge menu (`tui-docs-badge-mode`). Left-click follows the selected mode: committed drift by default, or current uncommitted code files only; the badge shows mode-specific counts and a green check icon when the selected scope has no pending work.
- The badge menu includes a two-button mode switch and keeps one-off committed or uncommitted catch-up actions available. Switching modes refreshes the menu preview and actions immediately.
- Documentation previews now include uncommitted code changes alongside pending commits, and show WIP counts in the summary whenever present. The WIP section opens automatically when there are no pending commits.
- The badge context menu refreshes its actions after loading detailed status, offering committed or uncommitted-only catch-up as appropriate, plus initialization and ignore/reset actions when available. Badge help text now includes the number of uncommitted code files and points to the right-click options.

## [2026-12-30] - Add AI Studio Grab and Run and Compact Workspace Controls
- Added `[[TUI_RUN:]] <shell>` / `[[TUI_RUN_END]]` reply blocks and a Run-tab **Grab & Run** action that executes supported command blocks sequentially in the selected workspace and copies their combined formatted output. Manual command entry remains available.
- Expanded the compact AI Studio pill with a searchable workspace picker, Sync toggle, Grab, Apply, and expand controls. Picker search supports keyboard navigation, and dragging no longer triggers clicks.
- Replaced compact Sync and Grab text labels with icons and prevented picker toggles after drag completion while allowing clicks inside the host.

> **Git documentation coverage:** Updated through commit `77dbe4f` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Include Temporary Workspaces in AI Studio Picker
- The AI Studio workspace API now combines configured and temporary workspace entries, deduplicates names without case sensitivity, and sorts pinned workspaces first followed by temporary workspaces.
- The AI Studio extension labels temporary workspaces with a lightning badge and refreshes its project list from the API when the active workspace is missing from its cached list.

> **Git documentation coverage:** Updated through commit `2f82066` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Add Agent Dialogue and Game Arena
- Added an Integrated Chat **Agent Chat** mode where two selected providers take turns discussing a topic. Configure names and personas, who speaks first, turn limits or continuous mode, a target goal, reasoning effort, delay, and optional read-only repository tools; pause/resume, inject moderator notes, continue a discussion, and save it as a chat thread.
- Added **Game Arena** for model-versus-model matches in Tic-Tac-Toe, Connect 4, Gomoku 9×9, Rock-Paper-Scissors, custom referee-judged rules, and custom CLI games. The arena displays the board, move log, scoreboard, pause and stop controls, rematches, and configurable player models/personas.
- Added streaming dialogue and game APIs with per-run stop/pause state and provider-neutral model turns. Git commit, AI commit suggestion, and documentation-context handlers now resolve workspaces through `runtime_project_details()` so they use runtime project details consistently.

> **Git documentation coverage:** Updated through commit `9b66b7c` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Configure Ignored Extensions for Git Documentation Tracking
- Added a global ignored-extension list for Git documentation drift tracking, stored in `tui_config.json` and managed from the documentation badge context menu. Extensions are normalized, deduplicated, validated, and `.md` cannot be excluded.
- Excluded configured extensions from committed drift counts and pending commit/file previews; uncommitted files with those extensions no longer count as code drift. The context menu supports adding extensions and removing them from the list.

> **Git documentation coverage:** Updated through commit `793b538` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Preview Pending Documentation Commits and Files
- Expanded the Git documentation status endpoint with optional `details=1` data: up to 25 commits since the effective documentation baseline, changed-file summaries per commit, the unique changed-file count, and up to 40 uncommitted non-Markdown files when uncommitted code drift exists.
- Added a right-click documentation badge preview showing pending commits and their changed paths, with expandable commit rows, file-status markers, truncation counts, and a separate WIP row for uncommitted code changes.
- Updated the catch-up documentation to describe the preview and detailed status response.

> **Git documentation coverage:** Updated through commit `a9b9df9` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Handle Chat Stream Closure and Clear Stale State
- Chat streaming now parses provider SSE events directly and skips empty/unparseable chunks instead of serializing and reparsing each event. Summary threads use ISO timestamps for `created_at` and `updated_at`.
- The Gemini Live bridge now detects client disconnects from the response socket and finishes only when the response did not end normally, avoiding treating an incoming request close as a failed stream.
- Chat cleanup clears referenced agents and edit-draft state; context notices rerender only the matching active thread. Reopen actions can bring the chat panel into view when the main view switcher is unavailable.
- Removed duplicated AI tool progress emissions and a duplicate exception handler.

> **Git documentation coverage:** Updated through commit `615dabb` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Ignore Git Documentation Drift Until a Commit
- Added controls to the Git documentation-drift badges to ignore commits through the current HEAD, with a visible skipped state and an option to reset the ignored baseline.
- The backend stores the ignored commit per workspace and only honors it while it remains an ancestor of HEAD; the badge reports pending commits relative to the later of the last Markdown update or ignored commit.
- Added right-click options on documentation badges and updated their labels and help text for committed and uncommitted drift.

## [2026-12-30] - Add Context Usage Details and Documentation Setup Modes
- The Chat Usage dialog now includes a **Context** tab, and the composer usage pill combines context size with usage statistics. Context usage is also displayed in the pill when context data is available.
- Added `init` and `organize` modes to Git documentation catch-up. They can work outside a Git repository, gather a bounded workspace overview (top-level folders/files, plus recent commits when available), and provide the standard Terminal TUI documentation structure and migration guidance to the chat model. Added an **Init / organize docs (TUI layout)** prompt snippet.
- AI Studio Merger Apply now disables merge backups (`backup: false`). Cleaned whitespace artifacts from the chat composer editor.

> **Git documentation coverage:** Updated through commit `0f80b3c` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Add Chat Telemetry and Improve Git File Tooltips
- Added a **Telemetry & Speed** tab to the Chat Usage dialog with today, 7-day, 30-day, and all-time ranges plus workspace filtering. It summarizes chat turns by provider and model with response speed percentiles, estimated input/output tokens, tool usage and failures, errors, retries, stopped turns, and Side-by-Side Arena wins/losses. **Import Past** backfills bounded metrics from saved active and settled chat threads; telemetry is stored locally in ignored `chat_telemetry.json`, with event and Arena history caps.
- Added telemetry recording for completed chat provider turns and Arena votes, including elapsed time, estimated token counts, tool-call outcomes, retries, and turn status.
- Git status tooltips now render changed-file summaries in a styled popover with file paths and line-change details where available; the tooltip displays only its Git content without a duplicate title.

> **Git documentation coverage:** Updated through commit `6b72b36` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Bridge Integrated Chat and Terminal Workflows
- Added a Terminal → Chat bridge that attaches selected terminal text, the last command and its output, or a bounded tail of pane output to the chat composer. A **Fix last terminal error** action adds a focused prompt. The terminal pane list, output reader, and run-in-pane API preserve workspace and pane context, strip ANSI/OSC control sequences, and cap returned output; chat code blocks can be pasted or run in the active terminal pane with confirmation for multiline or risky commands.
- Added a binary attachment type for common document, archive, media, database, and design formats. Binary files remain attached and can be opened in the host OS default application; the open-file route restricts targets to chat uploads or the active workspace. Saved thread attachments now preserve file metadata.
- Added changed-file details to the Git status tooltip and refined the chat/terminal bridge, attachment, and code action presentation.

> **Git documentation coverage:** Updated through commit `4f0b372` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Add Saved Chat Library and Codex/Kiro Quota Switching
- Added a project-scoped Saved library for AI replies and code blocks, with search, reply/code filters, preview, copy, composer insertion, source-chat navigation, title/tag editing, and deletion. Message and code-block save controls can add or remove an item, and the library shows its saved-item count.
- Added integrated Chat quota popovers for Codex and Kiro. They load per-account quota summaries, allow selecting the active account, and can automatically switch to the account with the most remaining quota when the current account is low or rate-limited. The warning threshold is configurable; switching is off by default. The threshold default was later lowered from 15% to 5% on 2027-01-01.
- Added cached account quota refresh and account selection routes, using the existing Codex and Kiro profile homes and account identity readers.

> **Git documentation coverage:** Updated through commit `2bd639e` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Restore Context When Resuming Provider Sessions
- When a Codex or Kiro provider session is new or its stored session can no longer be resumed, the chat backend now seeds it with a bounded briefing from the saved conversation summary and recent turns, including attachment names and tool-call context.
- Added provider-session transcript checks and frontend recovery/status handling so a resumed chat can rebuild missing provider context while retaining the existing conversation history.

## [2026-12-30] - Add Prompt Snippets and Chat Notification Controls
- Added customizable chat prompt snippets with search, quick insertion or auto-send, and a composer popover for adding, editing, reordering, and deleting snippets. Snippets are normalized and persisted in chat configuration through `GET/POST /api/chat/snippets`; starter snippets cover root-cause analysis, uncommitted-change review, and browser error checks.
- Added a Chat Providers setting to disable documentation-drift toasts while retaining the default enabled behavior; the preference is saved as `chat_notify_docs_toast`.
- When AI Studio Merger Apply fails while the extension panel is collapsed, formatted per-file errors (or a top-level failure message) are copied to the clipboard when available, and the compact status reports that the error text was copied.

> **Git documentation coverage:** Updated through commit `10270ed` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Add Custom Tooltips and Isolate Category SVGs
- Replaced native browser title popups with a shared styled tooltip that follows hovered controls, adapts its placement near viewport edges, and hides during pointer, keyboard, scroll, and window-focus changes. Existing title text is retained as tooltip data when consumed.
- Improved category SVG safety and rendering by removing embedded SVG `<title>` nodes and assigning each inline SVG unique IDs. Rewrites local fragment and `url(#...)` references so gradients, filters, and other definitions do not collide between category icons.
- Made category SVG content ignore pointer input and kept category button titles concise, showing the category name and workspace count.

> **Git documentation coverage:** Updated through commit `d147111` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Manage Workspace Category Icons and Categories
- Added persistent custom SVG icons for workspace categories, with a management modal to search categories, edit or clear SVG markup, and preview each icon.
- Added overlapping category icon strips beneath the workspace filters in the sidebar and workspace dropdown. Selecting an icon filters that list to its category; selecting the active icon again clears the category filter.
- Added category rename and merge actions. Rename updates matching workspace categories and moves the category icon; merge reassigns selected categories to a target and retains the target icon when present, otherwise using the first available source icon.
- Added `GET`/`POST /api/category-icons`, `POST /api/categories/rename`, and `POST /api/categories/merge`; icon configuration is saved in `tui_config.json`.
- Updated workspace category/filter documentation and the dark modal scrollbar styling.

**Files Modified:** `app.py`, `static/chat.js`, `static/chat.css`, `tui_config.json`, `md/changelog/RECENT.md`, `md/core/FEATURES.md`, `md/core/ARCHITECTURE.md`, `md/core/UI_UX.md`.

> **Git documentation coverage:** Updated through commit `7ccdacc` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Add Adaptive Orchestration Agents and Improve Patch Guidance
- Added an adaptive implementer option: the read-only Scout decides whether the task needs one implementer or up to five parallel implementers, splitting work only when assignments use disjoint files. The option is stored in chat configuration and reusable presets; manual agent counts remain available.
- Forwarded the user's attachments and ordered message segments to every implementer so parallel agents receive the same input context.
- Widened and recentered the orchestration popover, and tightened checkbox/help-text alignment for the expanded controls.
- Updated the AI Studio extension's injected patch instructions so all `@@FILE` / mode / end patch blocks stay inside one code block, followed by a short prose summary outside it.

> **Git documentation coverage:** Updated through commit `d5a3bb7` (2026-12-30). For the next docs pass, check commits after this hash; advance this marker after documenting them.

## [2026-12-30] - Tag Orchestrated Stream Events With Step IDs
- Tagged streamed orchestration `token`, `tool_start`, `tool_result`, and `approval_required` events with their originating step ID when the event did not already identify a step. Plan approval tool events remain untagged, and events that already carry a step ID are preserved.
- Added step IDs to orchestration-generated Scout, implementation, review, fallback, fix, and warning text events so the frontend can consistently associate streamed output and tool activity with the correct step.

## [2026-12-30] - Stream Git Documentation Catch-Up in Chat Threads
- Added `GET`/`POST /api/project/<project>/git/docs-context` to gather the selected Git change context, Markdown file inventory, and a ready-to-send instruction prompt for documentation catch-up.
- The catch-up action now opens a fresh integrated chat thread and streams the work through the selected chat model, so documentation edits happen in the normal chat/tool workflow. New-thread options support a custom title and explicit draft clearing so the catch-up prompt does not inherit the composer draft.
- Kept `POST /api/project/<project>/git/suggest-docs` for the existing direct AI suggestion flow, but refactored it to share Git context collection with the new endpoint.
- Updated the Git documentation status tooltip to say that catch-up opens a new thread.

**Files Modified:** `app.py`, `static/chat.js`, `md/changelog/RECENT.md`, `md/core/ARCHITECTURE.md`, `md/core/FEATURES.md`, `md/core/UI_UX.md`.

## [2026-12-30] - Add Chat Version History and Compact AI Studio Actions
- Chat messages support version history when a user edits/resends a message. Saved versions can be restored in place or used to fork a conversation; snapshots include trailing messages removed by the edit and exclude recursive history and inline image data.
- Forked conversations are marked in the thread list and retain a link to their source conversation/message.
- Chat streaming now updates message content incrementally, preserving local UI state during stream updates. Failed responses remain persisted, and client errors survive chat refreshes.
- Moved orchestration progress into the message header and improved parsing and navigation between orchestration steps.
- Added Grab and Apply actions to the compact AI Studio extension pill, with visible apply progress/results and workspace name in the pill. Compact message actions and the history button were also refined.

## [2026-12-30] - Run Parallel Orchestration Implementers
- Added an orchestration setting to run one to five implementation agents after the Scout step, with the count saved in chat configuration and reusable orchestration presets.
- Scout output can divide work into titled agent tasks with optional file assignments. Implementers run concurrently, stream step-tagged text and tool events into the chat, and report their completion status.
- Updated orchestration controls and rendering to support the parallel implementation steps while retaining the single-implementer default.

## [2026-12-30] - Configure Gemini Proxy Auto-Start
- Added a setting to control whether using Gemini chat can ensure the local `Gemini_CLI` proxy is running; the backend and chat startup path now honor the configured behavior.

## [2026-12-30] - Improve Conversation Switcher and Agent List Identity
- Added workspace icons to conversation switcher and agent rows, and refined provider icons to display without badge backgrounds while keeping provider marks visible.
- Preserved client-side errors across chat refreshes so they remain visible after the thread reloads.

## [2026-12-29] - Add Todo Search and Compact Section Picker
- Added checklist search and replaced the expanded section chips with a compact section dropdown.

## [2026-12-29] - Improve Git Suggest and Commit Flows
- Fixed opening the AI commit suggestion flow and loading the saved model for direct commits; updated the suggest/commit button icon and moved the AI Commit action into the project monitor.
- Added a chat-side AI suggest-and-commit control and starred model choices in the custom agent picker.

## [2026-12-29] - Refine Chat Controls and Text-Only Live Mode
- Added configurable terminal chat interface refinements and removed voice-mode change toasts.
- Reinforced text-only mode for Gemini Live turns.

## [2026-12-29] - Add Cross-Workspace Chat Conversation Switcher
- Added an F2 switcher with searchable recent conversations across workspaces; search matches conversation title, workspace, model, and provider.
- The switcher supports arrow-key navigation, Enter to open, and Escape/F2 to close. Added `GET /api/chat/threads/recent` for the recent conversation list.

## [2026-12-29] - Configure Custom Agent Provider and Model
- Custom agents can now specify a provider and model, with searchable picker menus and a thread-mode option in the agent manager.
- Opening the agent picker handles the selected provider state so its controls reflect the active configuration.

## [2026-12-29] - Refine Scratchpad Badge Color
- Changed the scratchpad badge accent to amber.

## [2026-12-29] - Keep Other-Thread Change Indicator in Chat Header
- Moved the other-thread changes status and Review/Include/Dismiss actions into the chat top bar, ahead of the remaining header controls.
- Kept the status pill from shrinking or offsetting vertically when the header controls are laid out.

## [2026-12-29] - Add Reusable Custom Chat Agents
- Added a custom agent manager for creating, editing, and deleting reusable agents with user-defined instructions and optional model/provider settings.
- Added composer invocation for saved agents; invoking one applies its instructions and configuration to the chat request.

## [2026-12-29] - Add Todo Trash Management
- Deleted workspace Todo items now move to a per-workspace trash instead of being immediately discarded.
- Added trash controls to restore items or permanently delete them, with backend persistence for deleted task records.

## [2026-12-29] - Expand Other-Thread Change Indicator
- Centered and enlarged the composer indicator for changes from other chat threads.
- Added hover-revealed change summary and review/include actions so the indicator stays compact until needed.

## [2026-12-29] - Improve Scratchpad Markdown Preview
- Improved Markdown rendering in the floating scratchpad, including formatted code blocks, tables, lists, links, and inline code.
- Added preview styling and safer handling for rendered links and code content.

## [2026-12-29] - Multi-Select Todo Tasks and Refine Controls
- Workspace Todo now supports selecting multiple items for agent chat, persists selections per workspace, and preserves existing single-item selections when migrating storage.
- Todo sections use consistent colors, and selection/delete controls use a compact hover or keyboard-focus reveal.
- Refined the other-thread changes handoff indicator styling in chat.

## [2026-12-29] - Review Changes from Other Chat Threads
- Added a chat composer indicator for files changed in other or forked threads, plus `/sync` and `/changes` commands to review them.
- The review modal lists thread and file summaries, supports showing all project threads with edits, and lets users select changes to include in the next message. An Include action attaches the selected summaries to the composer.
- Added `GET /api/chat/projects/<project>/threads/<chat_id>/other-changes` to collect per-thread file change summaries and identify edits newer than the active chat's last activity.

## [2026-12-29] - Select Todo Items for Agent Chat
- Added per-workspace selection for a todo item, persisted in browser local storage, with a selected-task banner and clear action in the Workspace Todo panel.
- Added a Send to Chat action that inserts the selected task prompt into the chat composer, and selection styling and controls on each todo row.

## [2026-12-29] - Split Frontend into Modules and Partials
- Reorganized the main browser JavaScript into 14 ordered files under `static/js/`, loaded by `templates/index.html` in dependency order.
- Moved groups of workspace, AI, settings, panel, manager, and Git dialogs into seven Jinja partials under `templates/partials/` and included them from the main template.
- Removed the former monolithic `static/app.js` after its code was split into the numbered modules.

## [2026-12-29] - Extract Main Frontend Assets
- Moved the main application stylesheet from `templates/index.html` into `static/app.css` and the main application JavaScript into `static/app.js`.
- Updated the template to load the extracted stylesheet and script through Flask's static URL helper. Template-specific inline styles and small bootstrap scripts remain in the HTML.

## [2026-12-28] - Add Kiro Login to Usage Comparison
- Added a Kiro login action for the selected usage profile. It logs out the existing Kiro CLI session when needed, starts `kiro-cli login`, and routes the Kiro auth portal into Chrome Incognito when supported.
- The extension helper assists with Google account selection/email entry; pending email hints expire, and the UI reports when portal interception is unavailable.

## [2026-12-28] - Edit Chat Messages with Attachments
- Inline editing of user messages now supports adding images/files by picker, paste, or drag-and-drop, and removing image, file, element, thread, and skill attachments before saving or resending.
- Save-only persists edited text and attachment metadata; Save & resend replaces the original user turn with the edited content and explicitly applies attachment removals.

## [2026-12-28] - Remember the Last AI Studio Account
- The Codex usage comparison modal now highlights the profile whose AI Studio login was opened most recently and marks it in the button tooltip.
- The last-opened profile key is stored in browser local storage and restored when the comparison modal is reopened.

## [2026-12-28] - Expand Orchestration Providers and Controls
- Expanded orchestration to configure multiple agent steps and provider/model choices, with starred-only filtering for agent selection and a refreshed settings menu.
- Added orchestration support for Gemini, Codex, Kiro, and Live provider flows, including provider-aware default model selection and implementation/review configuration.
- Updated workspace change tracking so read-only calls and plan approval records do not count as file mutations; orchestrated turns use the implementation provider when deciding whether to capture changes.

## [2026-12-28] - Add Iterative Plan Revision to Orchestration
- Plan approval feedback now offers two choices: **New Plan** sends feedback back to the read-only Gemini Scout for a revised brief, while **Implement** forwards feedback to Codex and proceeds.
- Replanning can repeat up to five times; denying approval or reaching the limit skips implementation and automatic review.

## [2026-12-28] - Add Plan Feedback and Per-Chat Orchestration
- Plan approval now offers a Comment action; submitted feedback is passed to the Codex implementer along with the Scout Brief, while Allow proceeds unchanged and Deny skips implementation.
- Orchestration enablement is now stored per chat and restored when reopening that chat, instead of using a browser-wide local-storage toggle.

## [2026-12-28] - Require Approval Before Orchestrated Implementation
- Added a “Review plan before implementing” setting to the Orchestrate popover. When enabled, the pipeline pauses after the Gemini Scout Brief and shows Allow / Deny controls before starting Codex.
- Denying or timing out the approval skips implementation and automatic review; cancellation marks the plan gate cancelled. The setting is saved in chat config and is enabled in the current local config.

## [2026-12-28] - Configure Scout, Implementer, and Review Models
- Added a right-click Orchestrate settings popover to choose Gemini Scout and review models, the Codex implementation model, and optional automatic diff review.
- Added an “Adapt to composer model” setting: selected Gemini can serve as Scout and selected Codex as Implementer; otherwise configured models are used. Settings save through chat config, while the on/off toggle remains in browser local storage.
- Reworked the composer control as an icon button with an active flow preview in its tooltip.

## [2026-12-28] - Add Scout → Implementer Chat Orchestration
- Added a persistent Orchestrate toggle to the chat composer. When enabled, eligible Gemini/Codex chat requests run a read-only Gemini Scout step followed by Codex implementation, with step headings and status streamed into the assistant response.
- Scout tools are restricted to read-only workspace inspection; Codex implements using the selected Codex model or configured implementation model. Optional auto-review sends the resulting Git diff to a Gemini reviewer.
- Added chat configuration for Scout, implementation, and review models and the auto-review preference.

## [2026-12-27] - Open External Chat Links in the Default Browser
- Rendered external HTTP and HTTPS links in chat as safe new-tab links and route clicks through a new `/api/chat/open-url` endpoint to open them in the host's default browser.
- LAN clients open links in their own browser; only HTTP and HTTPS URLs are accepted. Existing project-scoped `file://` link handling remains in place.

## [2026-12-27] - Prefill Codex OAuth with the Profile Email
- The Codex login action sends the loaded account email to `/api/codex/login`; when the request does not include one, the backend reads it from that profile's Codex account data.
- The OAuth authorization URL now includes an encoded `login_hint` when an email is available, and the response reports the applied hint.

## [2026-12-27] - Load Codex Profile Quotas Asynchronously
- The usage comparison modal creates each profile row immediately with a loading indicator, then fills in quota and account-email details as each request finishes.
- Progress reports loaded versus total profiles; empty profile lists show an explicit message, and stale requests still stop updating a closed or refreshed modal.

## [2026-12-27] - Add AI Studio and Codex Login Buttons to Usage Comparison Modal
- Added a Google AI Studio logo button beside each "Use" control. It opens Google's account chooser in Chrome incognito and pre-fills the profile email when available.
- Added a green arrow button to start Codex ChatGPT OAuth for the selected default or named profile. The app starts a Codex app-server with that profile's `CODEX_HOME`, opens the returned authorization URL in Chrome incognito, and reports startup failures in the modal.
- The login process listens for completion, then clears that profile's cached usage identity; it is stopped after completion or a five-minute timeout.
- The AI Studio button now uses Google's multicolor AI Studio mark.

## [2026-12-27] - Allow Reordering Locked Workspaces
- Workspace bar drag-and-drop now applies manual order changes to locked workspaces as well as unlocked ones.
- Kept the lock behavior for automatic ordering changes; it no longer blocks the user's explicit drag reorder.

## [2026-12-27] - Enforce and Cancel Codex Ask-Mode Approvals
- Enforced inline Codex tool approval prompts when chat access mode is Ask, keeping tools blocked until the user allows or denies the request.
- Made pending approval waits respond to run cancellation, removed stale approval IDs, and emitted the final tool state so stopped runs do not leave approval UI behind.
- Updated the associated default TUI configuration values in the same follow-up.

## [2026-12-27] - Cache Model Catalogs and Speed Provider Refresh
- Persisted Codex, Pi, and Kiro model catalogs to `chat_models_cache.json` and seed them at startup; stale data refreshes in a background thread.
- Reused provider model caches, cached Ollama catalogs per URL, and parallelized required provider lookups to reduce refresh latency.
- Deferred loading settings model lists until Chat bootstrap or the related dropdown is opened.

## [2026-12-27] - Prune Excluded Code Merger Directories
- Skip hidden and pattern-matched directories during recursive Code Merger file discovery so excluded trees are not walked.
- Fetch selected file contents concurrently when assembling PREP prompts, retaining selection order and skipping failed reads.
- Clarified that Code Merger diagnostic commands should be read-only, non-interactive, and concise.

## [2026-12-27] - Enhance Chat and Code Merger Workflows
- Added paginated chat thread loading with a load-more control, preserving search and project context as older threads are fetched.
- Added Code Merger file suggestions based on task text and selectors, plus project-scoped diagnostic command execution and file discovery endpoints.
- Improved chat startup and thread restoration to reopen the saved or most recent conversation and restore its model selection.

## [2026-12-27] - Batch Terminal Output and Cache Project Data
- Batched PTY output before emitting it to connected browser sessions, reducing per-chunk socket overhead while keeping flushes bounded by size and a short interval.
- Cached project disk status and added a persistent chat-thread summary index with signature-based reuse and incremental updates, reducing repeated directory scans and chat JSON parsing.
- Reduced redundant frontend refresh work around chat/project state.
## [2026-12-27] - Add Bounded File Line Reading Tool
- Added the shared `read_file_lines` tool for one-based line ranges, capped at 500 lines per call and labeled with source line numbers.
- Registered the tool in Gemini CLI function calling with defaults of lines 1–200; missing files, directories, empty ranges, and read failures return clear messages.


## [2026-12-27] - Load Tavily Accounts for Gemini Live Tool Calls
- Passed the Gemini proxy password resolver into the chat backend and load saved Tavily account credentials when Gemini Live has `search_tavily` enabled.
- Forwarded the account map to shared tool execution and added Live prompt guidance to search first for current web questions, cite returned URLs, and use focused file-reading tools.

## [2026-12-27] - Refresh Gemini Live Model Catalog
- Added Gemini 3.8 Live and Gemini 3.1 Flash Live to the built-in model choices.
- Removed Gemini Live 1 from the catalog and prevented the configured custom model from duplicating a built-in choice.

## [2026-12-27] - Add Gemini Live Chat Provider
- Added Gemini Live to the enabled-provider settings and model catalog, including configured custom models and the `live:` model ID namespace.
- Routed Live coding turns through the local Node bridge with streamed text, shared project tool calls and access-mode handling, plus model effort configuration.
- Added Live health checks and bridge startup from chat requests, with clear handling for missing Node/bridge files and stale bridge versions.
- Added browser-side Live audio playback controls and provider styling while keeping the existing microphone dictation workflow.

## [2026-12-27] - Defer Duplicate Session Cleanup Outside the Lock
- Changed the terminal session race path to register the winning session under `sessions_lock`, then terminate the duplicate in a background thread after releasing the lock. This avoids blocking other session requests during PTY cleanup.
- Moved chat backend incident logging to a module-level logger instead of importing it from `app` inside Codex, Pi, and Kiro turn functions.

## [2026-12-27] - Add Ollama to Chat Provider Settings
- Added an Ollama toggle to Settings → Chat Providers and included it when loading and saving enabled-provider settings.
- Populated default provider/model, title, and summary choices from Ollama's discovered model catalog; refreshes those choices when models load.

## [2026-12-27] - Start and Stop Local Ollama from Chat
- Added Ollama online/offline status and local process controls to the model picker: launch the desktop app, start `ollama serve`, and force-kill the app/server/runner processes.
- Added backend start and kill endpoints with local-host checks, executable discovery, startup polling, and model cache refresh. Remote Ollama hosts remain status-only.

## [2026-12-27] - Inspect and Eject Loaded Ollama Models
- Added loaded model status from Ollama's `/api/ps` endpoint, shown in the model picker with available RAM/VRAM size.
- Added per-model and eject-all controls in the picker, plus a composer eject button for the active loaded Ollama model. Ejection uses Ollama `/api/chat` with `keep_alive: 0` and refreshes the loaded model list.
- Added `/api/chat/ollama/loaded` and `/api/chat/ollama/eject` endpoints.

## [2026-12-27] - Add Local Ollama Models and Tool Support
- Added Ollama model discovery from the configured local server's `/api/tags` endpoint and integrated local models into the chat model picker, provider badges, and provider selection.
- Added streaming generation through `/api/chat`, image attachment forwarding, thinking status updates, and optional shared Gemini_CLI tool calls with Read-only blocking and Ask approval handling. Models that reject tool definitions continue without tools.
- Added Ollama support for chat title regeneration and conversation summaries. The host defaults to `http://127.0.0.1:11434` and can be set with `OLLAMA_HOST` or `ollama_url`; Ollama and the selected model need to be available locally.

## [2026-12-27] - Capture Browser Elements as Chat Context
- Added hover inspection and element picking in the shared browser pane, including element selector, page URL/title, text, bounds, computed styles, HTML, and recent console errors.
- Attach a picked element and optional screenshot to a chat message so the active AI provider can use the page context; keep a compact element descriptor with the message for later reference.

## [2026-12-27] - Add Shared Browser Interface for Chat and AI Agents
- Added a persistent Chromium browser pane to integrated Chat, with shared tabs, cookies, console output, and network error capture available to supported AI agents and terminal shells.
- Added the `tui_browser.py` command interface for browser actions and registered browser backend routes in the application.
- Implemented local Chrome DevTools Protocol control and browser lifecycle management without adding a WebSocket package dependency.

## [2026-12-27] - Attach Conversation Threads as Chat Context
- Added thread references to the composer, including attaching a thread from its context menu and pasting copied thread-reference links; references can target chats in other projects.
- Preserve references in queued, edited, and retried messages. Save compact references with user messages and provide hydrated transcripts to the model across providers.
- Show attached thread chips and message references with controls to open the source conversation.

## [2026-12-26] - Custom Delete Confirmation Dialog
- Replaced native browser `confirm()` dialog with a custom styled modal for conversation deletion.
- Added smooth fade-in and slide-up animations, glassmorphism backdrop blur effect, warning icon, and clear visual hierarchy.
- Features keyboard support (Enter to confirm, Escape to cancel), click-outside-to-dismiss, and matches the app's dark theme design language.
- Files updated: `templates/index.html` (modal HTML), `static/chat.css` (styling), `static/chat.js` (`showConfirmDialog()` function).

## [2026-12-26] - Use Provider Icons Instead of Text in Chat UI
- Replaced provider text badges with icons in both the conversation list (sidebar thread cards) and chat message footers.
- Added CSS rules to properly size and display provider icons (14px) without background or border styling when icons are present.
- Provider icons now show cleanly alongside message metadata (model name, elapsed time).

## [2026-12-26] - Suppress Chat Renders During User Interactions
- Briefly suppress scheduled streaming message renders while switching workspaces or threads and while opening model, reasoning effort, or access mode dropdowns.
- Check suppression both before scheduling and immediately before rendering to avoid replacing interactive UI during those transitions.

## [2026-12-26] - Notify When Chat Tool Approval Is Required
- Added a separate Chat Providers setting to notify when an AI tool call is waiting for approval; it defaults to enabled and uses the configured in-app and/or desktop notification channels.
- Approval alerts include the project, thread, tool name, and a short command or path preview when available, and remain on screen in the browser until dismissed.
- Clicking an alert returns to the chat that needs approval. The preference is saved as `chat_notify_approval` in `chat_config.json`.

## [2026-12-26] - Add Configurable Chat Response Notifications
- Added Chat Providers settings to enable alerts when an AI response finishes, with separate in-app and browser desktop notification options.
- In-app alerts play the terminal notification sound and show a toast with the project, thread, provider/model, and response duration; clicking the toast returns to the related chat.
- Browser notifications request permission when enabled, support click-through to the chat, and can be previewed with a test notification button.
- Persisted the settings as `chat_notify_enabled`, `chat_notify_inapp`, and `chat_notify_browser` in `chat_config.json`.

## [2026-12-26] - Preserve Inline Image Positions and Copy Chat Attachments
- Updated the chat composer to keep image thumbnails in the existing attachment strip while inserting a filename and size link at the caret position in the message text.
- Persisted ordered text/image segments with user messages and forwarded them in order to Gemini, Codex, Pi, and Kiro; sent messages render clickable image links at their original positions.
- Message copy now caches image attachments and inline segment positions for paste back into the chat composer; a single image is also written to the system clipboard when browser clipboard support allows it.

## [2026-12-26] - Sync Thread Cards and Allow Locked Thread Reordering
- Synchronize active thread model/provider changes into the thread list immediately so the card badge updates with the selected model.
- Save manual drag-and-drop order directly, including locked threads; locked placement still applies when new threads are registered or thread lists are merged.

## [2026-12-26] - Clear Completed Chat Loading Indicators Immediately
- Render the final active-thread state as soon as a run ends, before waiting for the final background refresh, and only show message spinners while the message is still active.

## [2026-12-26] - Harden Integrated Chat Concurrency, Stop Cleanup, and Live Rendering
- Added `_terminate_process_tree()` (`taskkill /T /F /PID` on Windows with terminate/kill fallback) and used it in Codex, Pi, and Kiro turn cleanup so stopping a thread immediately kills spawned grandchild shell commands.
- Made `_atomic_write_json()` use unique temp filenames with brief `PermissionError` retries on Windows, and preserved external `title`, `order_locked`, and `needs_debug` edits when background checkpoints save a running chat.
- Removed redundant 750ms/1000ms full-DOM polling intervals during healthy SSE streams in `static/chat.js`, preserved expanded tool-card `<details>` state across re-renders, and stopped silently dropping queued messages when switching threads before a run finishes.
- Styled the live response status line as a spinning pill matching tool cards, updated elapsed seconds beside the model in real time every 100ms via a lightweight DOM ticker (no full re-render), and displayed the completion timestamp (`finished_at`) after a response finishes.

## [2026-12-26] - Decouple Chat Runs From Browser SSE Connections
- Ran `/api/chat/stream` generation in a background daemon thread with an in-memory event log and subscriber stream, so refreshing the browser no longer kills or interrupts an active chat run.
- Added `GET /api/chat/runs/<run_id>/events` plus `active_run` metadata on thread detail and `is_running` on thread list responses; opening a running thread after refresh automatically reattaches to its live event stream and Stop button.
- Cleared stale `in_progress`, `status_text`, and running tool markers when no backend run is active, and gated the "thinking…" line in the UI on an active stream so stopped messages never appear stuck thinking.
- Finalized open `running`/`waiting_approval` tool calls to `interrupted` ("Stopped") whenever a turn finishes, stops, or errors (and immediately in the UI on Stop), and tracked per-tool `started_at`/`elapsed_ms` so completed tool pills show runtime (e.g. `1.4s`, `12s`, `1m 5s`) instead of `Completed`.
- Also noted that the Gemini CLI proxy `ConnectionResetError [WinError 10054]` is a normal client disconnect during keep-alive/refresh (while the `429` / `503` lines are upstream quota/demand failover).

## [2026-12-26] - Scope Chat Stop Button and Running State Per Thread
- Tracked active chat runs per `(project, chatId)` instead of globally, so switching to another thread or opening a new/draft chat shows the normal Send button instead of the red Stop button.
- Cleared a thread's running state immediately when its stream emits `done`/`error` or finishes (before the final checkpoint fetch), preventing a stuck Stop button.
- Scoped queued sends, approvals, and Stop actions per thread, merged live progress when switching back to a running thread, and guarded async thread switches against stale responses.

## [2026-12-26] - Flag Chat Threads for Bug Fixing
- Added a per-conversation bug-fix flag action in the thread rail. Flagged threads show a red bug icon beside the title and a subtle red card edge.
- Persisted the flag in each chat JSON and exposed it in the thread list, so it remains visible after refresh and when switching workspaces.

## [2026-12-26] - Keep Chat Responses Updating Across Thread Switches
- Refresh the saved state of the chat that is still generating, even while another thread is open.
- When the generating thread is selected, merge server checkpoints with the latest local stream events and render updates without forcing a scroll jump.
- Fetch the final saved chat state when the stream ends so switching back shows the completed response right away.

## [2026-12-26] - Inspect and Remove Individual Queued Messages
- Added a hover/focus queue panel listing every queued message.
- Added per-message removal controls so mistaken messages can be removed without clearing the rest of the queue.

## [2026-12-26] - Show Queued Message Beside Queue Status
- Added a compact preview of queued composer text beside the **Queued to send** status.
- Captured the queued text when Enter queues it, and show the full text on hover when the preview is clipped.

## [2026-12-26] - Configure Local Gemini Live Dictation Bridge
- Added a gitignored `gemini_live_config.json` for the Live API key and a checked-in example config template.
- Documented that the Node bridge starts with Terminal TUI and waits idle on localhost until the mic connects.

## [2026-12-26] - Add Gemini Live Dictation to Integrated Chat
- Added a mic toggle before the chat send button. It streams microphone audio to the existing local Gemini Live bridge, appends input transcription to the composer, and persists dictated text through chat draft autosave.
- Added a pulsing recording state and cleanup for microphone tracks, audio nodes, and the Live WebSocket when recording stops.
- The Gemini Live bridge must be running at `127.0.0.1:18766`; the browser also needs microphone permission.
- Updated `md/FEATURES.md` and `md/UI_UX.md`.

## [2026-12-26] - Chat Summary Threads and Fork Navigation

- Added a configurable provider/model for chat summarization, routed Gemini, Codex, Pi, and Kiro summaries through their matching providers, and added an inline progress indicator.
- Summarizing now creates a new chat containing the generated summary and opens it, preserving the source conversation.
- Added a compact fork-origin button in the chat toolbar that opens the source conversation; summary threads link back to the source too.
- Rendered summaries in the conversation timeline and refined the summary card and toolbar icon sizing.

**Files Modified:** `templates/index.html`, `static/chat.js`, `static/chat.css`, `chat_backend.py`, `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`.

## [2026-12-26] - Smooth Workspace Restore and Switching Motion

- Replaced the heavy dim-and-blur workspace switch effect with a lighter, faster transition.
- Added a brief terminal content entrance animation after switching or restoring a workspace on page refresh.
- Respects the operating system's reduced-motion preference.

**Files Modified:** `templates/index.html`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`.

## [2026-12-26] - Repair Invalid Git Origin Refs

- Added a confirmed Rescue action that backs up malformed `origin` tracking refs, removes the invalid entries, fetches `origin`, and refreshes `origin/HEAD`.
- Added a copy icon to copy the Git health report.
- Health results now suggest the matching repair action when config, index, lock, or remote-ref problems are detected.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-26] - Regenerate Integrated Chat Titles

- Added a regenerate-title action to each chat row. It asks for a concise title and updates the chat title without appending a conversation message.
- Added provider and model selectors under Settings → Chat Providers, backed by saved `title_model` configuration and the integrated chat model catalog.
- Routed generation through the selected Gemini proxy, Codex app-server, Pi RPC, or Kiro ACP adapter.

**Files Modified:** `chat_backend.py`, `static/chat.js`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-25] - Reorder Integrated Chat Favorite Models

- Added drag-and-drop ordering in the model picker Favorites tab, with a visible handle and insertion indicator.
- Persisted the custom order in the existing `tui-chat-fav-models` local storage setting.

**Files Modified:** `static/chat.js`, `static/chat.css`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-25] - Add Kiro CLI ACP v3 Provider to Integrated Chat

- Added Kiro as the fourth integrated chat provider using `kiro-cli acp --agent-engine=v3 --auth-method=cli` (matching T3 Code's V3 launch flags) and model discovery via `kiro-cli chat --list-models --format json` (120s cache, plus per-model effort mapping).
- Added `_run_kiro_acp_turn()` in `chat_backend.py`: `initialize` → `session/load` / `session/new` (`kiro_session_id`), `mode`/`autopilot`/`model`/`effortLevel` configuration, streaming `agent_message_chunk`, `agent_thought_chunk`, and `tool_call`/`tool_call_update`, inline `session/request_permission` approvals (preferring `allow_once` over `allow_always`), `session/cancel`, and prior-turn context carry-over on new sessions.
- Wired `kiro` into `/api/chat/models`, `/api/chat/stream`, `enabled_providers` config, and session invalidation on provider switch, reset, delete, truncate, and edit.
- Updated frontend with `providerForModelId()`, Kiro rail tab/icon (`static/icon-kiro.svg`), effort filtering, tool badge label/tooltip, `.tchat-badge.kiro` styling, and the **Kiro · Kiro CLI ACP v3** toggle in Chat Providers settings.
- Verified with `py_compile`, `node --check`, and a live `kiro-cli 3.13.0` model list + ACP v3 turn smoke test.

**Files Modified:** `chat_backend.py`, `static/chat.js`, `static/chat.css`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/PROJECT_INTEGRATIONS.md`, `md/RECENT.md`. **Added:** `static/icon-kiro.svg`.

## [2026-12-25] - Add Running Projects Filter

- Added a synchronized Running filter to the sidebar and workspace dropdown project filters.
- It appears second, after All, and shows projects with active sessions plus the currently selected workspace.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-25] - Save Composer Drafts Per Chat

- Autosave unsent composer text per project and conversation in browser local storage; restore it on chat selection and browser refresh.
- Clear saved text after send and remove it when its conversation is deleted.

**Files Modified:** `static/chat.js`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-25] - Show and Cancel Queued Chat Messages

- Added a floating **Queued to send** status above the composer when Enter queues a draft during an active response.
- Added a **Cancel** action that cancels the queued send while leaving the draft in the composer.

**Files Modified:** `templates/index.html`, `static/chat.css`, `static/chat.js`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-25] - Queue Composer Sends During Active Responses

- Fixed Enter being interpreted as Stop when a new draft was typed while the previous response was still finishing. Enter now queues the draft for the same project and conversation, then sends it after the active stream ends; Shift+Enter remains a newline.

**Files Modified:** `static/chat.js`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-25] - Open Chat File Links With the Appropriate App

- Chat `file://` links now use a project-scoped backend route that rejects paths outside the active project.
- HTML files open in a new Google Chrome tab; other files open through their registered Windows default app instead of downloading through the embedded chat window.

**Files Modified:** `chat_backend.py`, `static/chat.js`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-25] - Add Pi AI Agent Models to Integrated Chat

- Added Pi CLI model discovery to the chat model picker using the installed `pi --list-models` catalog, preserving provider/model ids so existing Pi authentication and provider configuration are used.
- Added a persistent Pi RPC chat adapter with streaming text, native image inputs, tool activity cards, cancellation, per-project sessions, conversation context carry-over, and reasoning-level controls.
- Added Pi read-only tool limits and a `tool_call` approval extension that routes Pi confirmations through the existing Ask approval cards.
- Added Pi branding to the model picker, thread badges, and chat controls; documented the direct Pi CLI integration.

**Files Modified:** `chat_backend.py`, `static/chat.js`, `static/chat.css`, `static/pi_chat_approval.ts`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/PROJECT_INTEGRATIONS.md`, `md/RECENT.md`.

## [2026-12-25] - Image Previews, Edit/Retry/Delete Messages, Rename & Copy Conversation

- Replaced text-chip image attachments with thumbnail tiles (`.tchat-img-tile`) in the composer and inline image thumbnails (`.tchat-msg-img`) in user messages, plus a click-to-zoom lightbox (`#tchat-lightbox`, `Escape` or click to close).
- Added conversation management: **Copy** whole conversation as Markdown (`#tchat-copy-chat-btn`), **Rename** conversation (click the active title or the rename icon in the thread list).
- Replaced plain green/blue status dots on tool/command cards with animated SVG status icons (spinning loader for **Running…**, check-circle for **Completed**, x-circle for **Failed/Denied**, shield alert for **Approval**), pill badges, chevron toggle indicator, and cleaner command previews (stripping verbose `pwsh.exe -Command` wrappers).
- Fixed assistant responses grouping all tool/command cards above all text: `chat_backend.py` now records chronological `segments` (`{type: "text", text}` / `{type: "tool", id}`) for both **Codex app-server** and **Gemini** turns, and `static/chat.js` renders them in exact interleaved order during live streaming and after reload (falling back gracefully for older chats without `segments`).
- Replaced chat top-bar and message/thread action controls with inline SVG icons (`#tchat-toggle-threads-btn`, `#tchat-copy-chat-btn`, `#tchat-refresh-models-btn`, `#tchat-summ-btn`, `#tchat-back-terminal-btn`, plus copy/edit/retry/delete icons on messages and threads).
- Kept the **Copy** SVG icon permanently visible on assistant responses while revealing Edit/Retry/Delete on hover.
- Fixed Chat view resetting to Terminal on browser refresh by restoring `localStorage['tui-chat-open']` after `restoreTerminalLayout` completes (and clearing it in `goHome`).
- Added per-message hover actions: **Copy**, **Edit** (inline editor with **Save only** and **Save & resend** for user messages), **Retry** (re-run from a user message or regenerate from an assistant response), and **Delete**.
- Extended `PATCH /api/chat/projects/<project>/threads/<chat_id>` (`edit_message`, `delete_message_id`, `truncate_from_id`) and `POST /api/chat/stream` (`replace_from_id` with preserved image attachments and prior-turn context carry-over for Codex threads) in `chat_backend.py`.

**Files Modified:** `chat_backend.py`, `templates/index.html`, `static/chat.css`, `static/chat.js`, `md/RECENT.md`.

## [2026-12-25] - ChatBOX-Style Dropdowns, KaTeX Math & Syntax Highlighting in Integrated Chat

- Replaced the emoji attach/tools buttons with `ChatBOX`'s inline SVG paperclip (`#tchat-attach-btn`) and blue hammer + count pill (`#tchat-tools-btn` / `#tchat-tools-count`).
- Replaced native `<select>` controls for Model, Reasoning Effort, and Approval/Access Mode with ChatBOX-style floating popovers (`#tchat-model-btn` + two-pane `#tchat-model-picker-menu` with Favorites/Codex/Gemini rail, live search, star favorites persisted in `localStorage`, and `Ctrl+1..9`; `#tchat-effort-btn` and `#tchat-mode-btn` with `#tchat-dropdown-menu` and red/amber/blue access styling).
- Copied `static/icon-codex.svg` and `static/icon-gemini.svg` from `ChatBOX` for model/provider icons.
- Added pinned KaTeX `0.16.22` (`auto-render`) with ChatBOX's `normalizeMathDelimiters()` helper (supports `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `$$$...$$$`, escaped `\$`, and common undelimited Gemini LaTeX commands while keeping code blocks literal) plus scrollable `.katex-display` panels.
- Added `highlight.js@11.10.0` (`github-dark`) syntax highlighting, styled tables, and wrapped `<pre>` blocks with language headers and copy buttons.

**Files Modified:** `templates/index.html`, `static/chat.css`, `static/chat.js`, `md/FEATURES.md`, `md/RECENT.md`. **Added:** `static/icon-codex.svg`, `static/icon-gemini.svg`.

## [2026-12-25] - Integrated Chat GUI (Gemini CLI + Codex App-Server Harness)

- Added a zero-build integrated Chat view inside Terminal TUI (`#tui-chat-toggle-btn` in the workspace header next to the agent session picker, switching `#terminal-wrapper` ↔ `#tui-chat-panel` per active workspace).
- Added Flask blueprint `chat_backend.py` registered from `app.py` with project-scoped threads stored in `Project_data/<project>/chats/*.json`, file/image uploads (`chat_uploads/`), `@` project file search, `$` Gemini CLI skills, `/` commands (`/new`, `/reset`, `/summ`, `/tool`, `/usage`, `/effort`, `/folder`), Tools Manager, and Gemini CLI usage summary.
- **Gemini models** route through the local `Gemini_CLI` failover proxy (`streamGenerateContent`) with `FUNCTIONS`/`execute_tool()` and Full access / Ask approval / Read-only modes.
- **Codex models** bypass `Gemini_CLI`'s `codex:*` proxy and connect directly to the local `codex --no-daemon app-server --listen stdio://` JSON-RPC harness (same protocol as T3 Code), supporting `model/list`, persistent `thread/start` + `thread/resume`, streaming `item/agentMessage/delta`, native `localImage` input, live tool cards (`commandExecution`, `fileChange`, `mcpToolCall`, `webSearch`), inline approval requests (`Ask approval`), and `turn/interrupt`. Respects `~/.terminal_tui/codex_profile.ps1` / selected Codex account ID.
- Added `static/chat.css` and `static/chat.js`, plus minimal HTML hooks in `templates/index.html`. Fixed `tools.json` list-format parsing and `account_usage.json` `today_date`/`today`/`total` parsing in `chat_backend.py`.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`. **Added:** `chat_backend.py`, `static/chat.css`, `static/chat.js`.

## [2026-12-25] - Per-Workspace Project File Icons

- Added a searchable picker for SVG, PNG, and ICO files in a workspace project. Clicking the workspace marker in the sidebar or selector opens the picker; the selected icon appears in both places, and **Use dot** restores the default marker.
- Saved the project-relative `iconPath` in workspace configuration and added backend path validation and icon serving.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-25] - Run Codex in Foreground for Shared Account Profiles

- Selected Codex account sessions now define a PowerShell `codex` wrapper that forwards the original arguments with `--no-daemon`; Terminal TUI's app-server quota fallback also starts in no-daemon mode. This avoids daemon privacy errors while preserving shared profile ACLs.
- This applies to new terminal sessions and supports commands such as `codex resume` and `codex fork`.

**Files Modified:** `app.py`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`.

## [2026-12-24] - Git Diff Line-Wrap Icon Toggle & Code Merger Popover Overhaul

- Added an icon-only line-wrap toggle (`#git-diff-wrap-btn`) to the `#git-diff-modal` header, synced with `localStorage` (`diff-wrap-text`) and Settings → Terminal & Editor Behavior, and fixed `renderDiffForFile()` table layout (`table-layout: fixed`, `overflow-wrap: anywhere`) so long lines wrap cleanly inside the modal.
- Overhauled `#code-merger-popover` layout and styling:
  - Unified header (`.cm-header`) with project pill (`#cm-project-label`) and segmented **Prep / Merge** toggle (`.cm-segmented`).
  - Added live file filter (`#cm-file-search`) alongside compact **All**, **None**, **⊘ Exclude**, and **Refresh** chip buttons (`.cm-toolbar`, `.cm-chip-btn`).
  - Styled file rows (`.cm-file-row`) with checked-state highlighting and extension badges (`.cm-ext-badge`), and wrapped **Task / Instructions** and **AI Response** inputs in dark section cards (`.cm-section-card`) with an icon-backed action footer (`.cm-footer-bar`).

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/UI_UX.md`, `md/RECENT.md`.

## [2026-12-23] - Redesign Settings Interface and Add Search

- Reworked the Settings modal into a structured, scrollable layout with grouped sections, cards, responsive field grids, and a compact category navigation.
- Added a settings search field with clear and match-count controls; matching settings sections and their navigation items are highlighted while nonmatching items are subdued.
- Updated the modal header, spacing, controls, and responsive behavior for the redesigned interface.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-23] - Route Applied AI Documentation Updates to Git Diff

- Removed the dedicated AI documentation review/edit modal and its Escape handling.
- After the AI docs flow writes Markdown directly, the Git UI opens the standard Git diff modal against `HEAD`; if files were not applied, the status explains that a diff is available after writing.
- Added helpers to display proposed Markdown content in the Git diff modal, including new-file content and line-level changes.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-23] - Add Diff/Edit Toggle to AI Documentation Preview Modal

- Added a toggle button (`#git-docs-ai-view-toggle`) to the AI documentation preview modal in `templates/index.html`, allowing users to switch between a color-coded diff view (for proposed changes) and an editable textarea.
- Added `#git-docs-ai-preview-rendered` to display the diff view with syntax highlighting for additions, deletions, and hunk headers.

**Files Modified:** `templates/index.html`, `md/RECENT.md`.


## [2026-12-23] - Preserve Existing Markdown When Applying AI Documentation Updates

- Updated `POST /api/project/<project>/git/suggest-docs` to resolve the latest commit affecting the selected workspace pathspec and generate suggestions from that commit, rather than assuming repository `HEAD` contains the relevant changes.
- AI proposals now specify `prepend`, `append`, or `replace` actions. The save route inserts changelog entries after the heading, appends new sections, or replaces content as requested; large existing files are protected from short accidental replacements by converting them to append actions.
- Updated the preview to display each proposed action, carry it through saving, and open with the first proposal selected for review.

**Files Modified:** `app.py`, `templates/index.html`.

## [2026-12-22] - Add `✨ Docs` 3-Option AI Documentation Updater in Git Modal

- Added `#git-docs-ai-suggest-btn` (`✨ Docs`) next to `✨ .gitignore` in `#git-modal` with a 3-option menu (`#git-docs-ai-menu`):
  1. **Uncommitted changes** (`mode: "uncommitted"`) — proposes `.md` updates from the checked files' git diff.
  2. **Last commit (HEAD)** (`mode: "last_commit"`) — proposes `.md` updates from `git show HEAD`.
  3. **Custom prompt…** (`mode: "custom"`) — expands an inline textarea (`#git-docs-custom-prompt`, supports `Ctrl+Enter`) to describe custom `.md` updates.
- Added `POST /api/project/<project>/git/suggest-docs` and `POST /api/project/<project>/git/save-docs` in `app.py`, routing through `_build_gemini_generate_url()` so both Gemini failover and `codex:*` models in `#git-ai-model-select` work.
- Added `#git-docs-ai-preview-modal` to review, toggle, and edit each proposed `.md` file before writing it atomically and refreshing `#git-modal`.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-22] - Auto-Check & Auto-Start `Gemini_CLI` Proxy From `Terminal_TUI`

- Added `_is_gemini_proxy_reachable()`, `_resolve_gemini_proxy_password()`, and `_ensure_gemini_proxy_running()` in `app.py` to check `127.0.0.1:8765` at startup (background thread) and on-demand inside `_build_gemini_generate_url()`.
- When the proxy is not running on loopback (`auto_start` defaults to `true`), `Terminal_TUI` spawns `gemini_cli.py --proxy` in the background, passing `GEMINI_ACCOUNTS_PASSWORD` (from env var, `tui_config.json` `gemini_proxy.password`, or `statusbar/gemini_live_config.json` `cli_api_password`) and `GEMINI_PROXY_KEY` via environment variables rather than `--password` CLI args, logging to `gemini_proxy.log`.
- Added `GET /api/ai/proxy-status` (supports `?ensure=1`).
- Updated `md/AI_CONTEXT.md` and `md/ARCHITECTURE.md`.

**Files Modified:** `app.py`, `md/AI_CONTEXT.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-22] - Custom Suggestion Dropdown Menu Styling & Hide Legacy Gemini Copilot/Modal Controls

- Replaced the native OS `<select>` popup in `.ai-suggest-model-select` with a custom dark floating menu (`.ai-suggest-dd-wrap`, `.ai-suggest-dd-trigger`, `.ai-suggest-dd-menu`, `.ai-suggest-dd-group`, `.ai-suggest-dd-opt`) via `_syncCustomSuggestDropdown()` and `_closeAllCustomSuggestDropdowns()`, keeping the purple-accented closed trigger pill, distinct group header colors (**GEMINI (FAILOVER)** purple / **CODEX CLI** cyan), and tall max-height (`min(460px, calc(100vh - 24px))`) while keeping underlying `<select>` values/events in sync.
- Hid `#ai-acc-label-dd-container` in `#ai-copilot-popover` when `Google Gemini` is selected (since `Gemini_CLI` handles account rotation automatically).
- Updated `switchAIFilterTab()` in `#ai-model-filter-modal` to hide `API Settings`, `🧪 Test All Models` (`#ai-test-all-models-btn`), and `#ai-modal-label-selector` on the `Gemini` tab, showing `#ai-gemini-cli-proxy-badge` (`Managed by Gemini CLI (/test & Failover Proxy)`) while keeping them active for `Groq`, `Morph`, and `OpenRouter`.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-22] - Switch to `working_models.json`, Server-Side `hidden_models.json`, and Unify Suggestion Dropdowns

- Updated `_load_models_from_usage_counts()` / `GET /api/ai/models` in `app.py` to read `C:\Users\nahid\delta\ms1\Gemini_CLI\working_models.json` (written by `/test`, overridable via `GEMINI_CLI_WORKING_MODELS_PATH`), falling back to `model_prefs.json` `model_usage_counts` minus `hidden_models`.
- Added server-side hidden model persistence in gitignored `hidden_models.json` (`GET/POST /api/ai/hidden-models`) with one-time migration from `localStorage` so eye-icon hides stay in sync across `localhost:5577` and LAN IPs.
- Added shared `.ai-suggest-model-select` styling and `_populateAISuggestModelSelect()` helper (grouped under **Gemini (Failover)** and **Codex CLI**) across Git, Rclone, Code Merger (`#cm-ai-model-select`), Agent Session Title (`#agent-session-title-model-select`), and GitHub Projects (`#github-projects-ai-model-select`).
- Removed remaining blocking client-side `No Gemini API key` checks on suggestion buttons and updated `_populateAISuggestModelSelect()` to fetch `/api/ai/models` with `{ cache: 'no-store' }`.

**Files Modified:** `app.py`, `templates/index.html`, `.gitignore`, `md/AI_CONTEXT.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-22] - Drop `ai_tools.py` and Share `Gemini_CLI` Tool Catalog / Executor

- Removed `Terminal_TUI/ai_tools.py`.
- Added `_load_gemini_cli_tools()`, `_gemini_schema_to_json_schema()`, `_get_shared_gemini_tools()`, `_get_shared_openai_tools()`, and `_execute_shared_tool()` in `app.py` to lazily import `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py` (overridable via `GEMINI_CLI_SCRIPT`) and reuse its `FUNCTIONS` declarations and `execute_tool()` across all providers in `/api/ai-command`.
- Updated `md/AI_CONTEXT.md`, `md/ARCHITECTURE.md`, and `Gemini_CLI/md/INTEGRATIONS.md` to document the new shared-module dependency.

**Files Modified:** `app.py`, `md/AI_CONTEXT.md`, `md/ARCHITECTURE.md`, `md/RECENT.md` (removed `ai_tools.py`).

## [2026-12-22] - Route Gemini & `codex:*` Suggestions and Model Dropdowns Through `Gemini_CLI` Proxy

- Added `_get_gemini_proxy_config()`, `_is_valid_ai_model_name()`, `_build_gemini_generate_url()`, and `_has_ai_proxy_or_key()` in `app.py` (configurable via `GEMINI_PROXY_URL`/`GEMINI_PROXY_KEY` env vars or `tui_config.json` `gemini_proxy: {enabled, url, key}`, defaulting to `http://127.0.0.1:8765`, `pi-local-secret`, `enabled: true`).
- Routed all 6 Gemini endpoints through the local `Gemini_CLI` failover proxy with `codex:*` support (URL-encoding `:` and using 120–150s timeouts for `codex:*`): `/api/agent/session-title/suggest`, `/api/project/<project>/git/suggest-commit`, `/api/project/<project>/git/suggest-ignore`, `/api/project/<project>/code-merger/suggest-files`, `/api/project/<project>/rclone/suggest-ignore`, and `/api/ai-command` (skips Gemini tool schemas for `codex:*`).
- Added `GET /api/ai/models` in `app.py` to fetch both Gemini and `codex:*` models from the proxy's `GET /v1beta/models`.
- Updated `fetchDynamicModels('gemini')` (`#ai-model-dd-menu`), `populateGitAIModelDropdown()` (`#git-ai-model-select`), and `populateRcloneAIModelDropdown()` (`#rclone-ai-model-select`) in `templates/index.html` to load from `/api/ai/models`, and removed blocking client-side `if (!apiKey)` checks on suggestion buttons.
- Documented the cross-project dependency in `md/AI_CONTEXT.md` and `md/ARCHITECTURE.md` (and `Gemini_CLI/md/INTEGRATIONS.md`).

**Files Modified:** `app.py`, `templates/index.html`, `md/AI_CONTEXT.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`.

## [2026-12-22] - Fix PowerShell Prompt Cursor Offset & Style Working Directory

- Fixed the bug where typed/recalled commands (e.g., `npm run deploy:pages`) rendered on the line below the prompt indented to the right by returning the OSC marker (`\x1b]9;ttui;prompt;<base64-cwd>\x07`) directly from PowerShell's `prompt` function instead of emitting it with `Write-Host -NoNewline`.
- Updated `stripTerminalPromptMarkers()` in `templates/index.html` to strip both payloadless (`\x1b]9;ttui;prompt\x07`) and payload-bearing (`\x1b]9;ttui;prompt;<cwd>\x07`) markers, including across PTY chunk boundaries.
- Styled the generated PowerShell prompt path in `app.py` with ANSI truecolor codes: sky-blue project name (`#38bdf8`), muted `/` separators (`#64748b`), light relative subfolder path (`#e2e8f0`), muted full path outside the workspace root (`#94a3b8`), and a green `❯` chevron (`#4ade80`).

**Files Modified:** `app.py`, `templates/index.html`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`, `md/ARCHITECTURE.md`

## [2026-12-19] - Code Merger AI File Suggestion, Selected-First Sorting, and Saved Selection

- Added `#cm-ai-suggest-btn` (`✨`) beside the Copy button in `#code-merger-popover` (styled like `#rclone-ai-suggest-btn`) with a 2-option menu: **Paths & extensions** (fast scan of paths, extensions, counts, and optional task) and **Read .md + scan** (reads project `.md` docs first for context, then runs the same selection).
- Added `POST /api/project/<project>/code-merger/suggest-files` in `app.py` to summarize extensions/counts, optionally read prioritized `.md` files (with path traversal guard, per-file 6 KB and total 30 KB caps), factor in any task text from `#cm-task-input`, request a JSON array of exact relative file paths from Gemini, and filter the result against the candidate list.
- Updated `cmRenderFileList()` so checked items always sort to the top (and re-order immediately when toggled), and updated the summary row to show `X / Y selected`.
- Added per-workspace selection persistence in `localStorage` (`cm-selected-<project>`) via `_cmSelectionStorageKey()`, `cmLoadSavedSelection()`, and `cmSaveSelection()`, automatically saving on checkbox toggles, **All / None**, and AI suggest, and restoring on reload/reopen (falling back to text/code extensions when nothing is saved yet).

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`, `md/FEATURES.md`, `md/ARCHITECTURE.md`

## [2026-12-19] - Optimize Agent Session Loading with Single-Pass + Persistent Cache

- Removed the unused duplicate file open in `api_agent_sessions()` and replaced separate metadata, transcript, and token-estimate passes with `_parse_agent_session_file_once()`.
- Added an in-memory index cache backed by the ignored local `agent_session_index_cache.json` inside `tools/terminal_tui/` (matching `tui_config.json` and `tui_runtime_state.json`), keyed by file path and `[st_mtime_ns, st_size]` (plus transcript signature for matching Kiro sessions), keeping `tui_runtime_state.json` small (20.3 KB).
- Removed the unused leftover `BASE_DIR` constant from `app.py`.
- Deduplicated nested session roots (avoiding a double scan of `.kiro/sessions/cli`), switched directory traversal to `os.scandir()`, and cached normalized `normCwd` values to avoid ~9k redundant `os.path.realpath()` calls on Windows.
- Benchmark on `Terminal TUI`: dropped from **18.3s** to **~0.70s** (26× faster) with all 16 sessions returned.
- Restyled the `#agent-session-open-app-group` split button to match neighboring dark `#111`/`#303030` header controls and removed auto-launch when picking an app from the dropdown.
- Restyled `#agent-session-picker-btn` with a subtle violet→cyan gradient glow and replaced its chat bubble icon with a robot SVG (`fill="currentColor"`).

**Files Modified:** `app.py`, `templates/index.html`, `.gitignore`, `md/RECENT.md`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/UI_UX.md`

## [2026-12-19] - Add Open-in-App Split Dropdown to Agent Session Picker

- Turned `#agent-session-open-t3code` into a split button (`#agent-session-open-app-group`) with a caret menu (`#agent-session-open-app-menu`) offering **T3 Code**, **Antigravity**, **Kiro**, and **Codex**.
- Persists the last selected app in `localStorage` (`agent-session-open-default-app`), displays its icon/label and tooltip on the main button, and marks the active choice with a checkmark in the menu.
- Added `POST /api/open-in-app` in `app.py` while keeping `POST /api/open-t3code` intact via the shared `_open_project_in_t3code()` helper.
- Uses registry/PATH lookup for `Antigravity.exe` and `kiro`/`Kiro.exe`, and `chatgpt-desktop.exe` (with `shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App` fallback) for Codex Desktop (`codex`, with `chatgpt` accepted as an alias).

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-12-19] - Fix Antigravity Warm-Up Model Selection and Remove Claude

- Removed Claude from Antigravity warm-up logic and from the `#antigravity-usage-comparison-modal` comparison table since `agy models` no longer lists Claude models.
- Restored ACP warm-up (`_ai_reset_warmup_antigravity_acp` + `_ai_reset_warmup_acp_model_options`) for named Google profiles because `agy.exe --print` ignores `GEMINI_HOME`/`AGY_ACP_FORCE_FILE_STORAGE=1` and always hits the system keyring account instead of the profile's `acp_token.json`.
- Updated model selection (both ACP and `agy` CLI) to preserve output order (picking the newest model listed first) and prefer `low` (falling back to `flash`, `medium`, then other).
- Added `--disable-slash-commands` to `agy --print`, included `stderr`/exit code in warm-up errors, returned exact warmed model IDs, showed live warm-up progress/results/errors in `#antigravity-usage-comparison-status`, and increased the manual warm-up poll timeout to 90s.
- Verified live on account `01` (`nahid69701@gmail.com`): warmed `gemini-helium` via ACP and quota moved from `100.0%` to `99.2%`.

**Files Modified:** `app.py`, `templates/index.html`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-19] - Add Vite + React + Electron Starter

- Added an Electron starter card to the framework selector with a companion packaging guide.
- Extended the official framework scaffolder to add Electron main/preload files, Vite relative asset paths, development scripts, and Windows packaging configuration without installing dependencies.
- The guide lists `npm install`, `npm run desktop`, and `npm run build:app`.
- Electron scaffolding now uses the active terminal's current directory, so `cd` controls where the starter is created. A blank output folder means that directory itself; non-empty folders remain protected.
- Applied the same active-terminal directory handling to every framework initializer and clarified the relative output-folder label.
- Clarified the scaffolder success message to run `npm install` before starting or packaging the generated project.
- Updated generated Electron apps to use a frameless resizable window with accessible minimize, maximize, and close controls via a restricted preload API; added inline SVG controls and optional Nerd Font asset setup files.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-12-17] - Separate Runtime State from TUI Configuration

- Moved agent handoff conversation links and AI quota reset warm-up snapshots/statuses to the ignored local `tui_runtime_state.json` file.
- Moved agent session title overrides to the same runtime file so renaming sessions does not update `tui_config.json`.
- Kept the warm-up enabled preference in `tui_config.json` because it is a user setting.
- Added startup migration so existing runtime state is transferred out of `tui_config.json` without losing handoff history or quota snapshots.

## [2026-12-16] - Resume Codex Sessions with Full Access

- Updated Codex sessions opened from the AGENT picker to use `--dangerously-bypass-approvals-and-sandbox`, matching the configured Codex resume command.
- Documented the full-access resume flags used by Codex, Pi, Kiro, and Antigravity.
- Added an explicit selection mode to the AGENT picker; row checkboxes stay hidden until enabled, with select-all-matching and confirmed bulk deletion.
- Bulk-delete failures now show a concise count and failed session names; failed rows remain selected for retry.
- Antigravity conversation database deletion retries transient Windows sharing violations and reports file locks without assuming AGY is active.
- Added an AGY row folder action that opens File Explorer with the validated conversation database selected.

## [2024-12-15] - Codex Profile Management via Separate Script

**What Changed:**
- Terminal TUI now manages Codex account profiles through a separate PowerShell script instead of directly editing the user's main profile
- Created `~/.terminal_tui/codex_profile.ps1` that sets `$env:CODEX_HOME`
- User's main PowerShell profile imports this file once with a guarded `Test-Path` check
- Backend route `/api/codex/set-profile` creates/updates the separate script automatically

**Implementation:**
- **Backend route:** `POST /api/codex/set-profile` in `app.py`
  - Accepts `accountId` parameter (empty string for default account)
  - Resolves Codex home path via `_codex_home_for_account_id()`
  - Creates `~/.terminal_tui/` directory if missing with `os.makedirs(..., exist_ok=True)`
  - Writes the separate profile script with current timestamp in comment
  - Checks if main profile has the import line; returns setup instructions if missing
- **Separate script format:**
  ```powershell
  # Terminal TUI - Codex Profile Configuration
  # This file is auto-managed by Terminal TUI
  # Last updated: <user> at <timestamp>
  
  # Set the active Codex account
  $env:CODEX_HOME = '<path>'
  ```
- **Main profile import:** User adds this once to `$PROFILE`:
  ```powershell
  if (Test-Path "$env:USERPROFILE\.terminal_tui\codex_profile.ps1") {
      . "$env:USERPROFILE\.terminal_tui\codex_profile.ps1"
  }
  ```
- **Frontend:** First-time setup shows a modal with copy-paste instructions and an "Add to profile" command

**Benefits:**
- User's main profile stays clean and unmodified
- Easy to enable/disable (comment out one import line)
- Can be version-controlled separately or gitignored
- Resilient - script is auto-created if deleted
- Safe import with `Test-Path` guard prevents errors

**Files Modified:**
- `app.py` - Added `/api/codex/set-profile` route
- User's PowerShell profile - Replaced old managed section with clean import line
- Created: `~/.terminal_tui/codex_profile.ps1`
- Created: `CODEX_PROFILE_SETUP.md` - User setup guide

**Next Action:** Restart Flask app. When switching Codex accounts, Terminal TUI will update the separate script. First-time users see setup instructions modal.

---

## [2026-12-10] - Sort Projects with Changes First in GitHub and Rclone Modals

- Updated both `#github-projects-modal > div` and `#rclone-projects-modal > div` to automatically sort projects with detected changes, errors, or commits ahead/behind to the top of the list.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-12-22] - Prioritize Active Rclone Sync Queue Items

- Rclone Projects sorts projects needing attention first, followed by the currently syncing project, queued syncs, and finally the remaining projects.
- Queue order stays visible as the queue advances because the list is re-sorted whenever the modal renders.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-12-09] - Rescue Repositories with Corrupt Git Config

- Detect repository metadata from `.git` directly when Git status fails to parse a damaged `.git/config`, keeping the Git status control available instead of showing Initialize Git.
- Keep the Git modal in rescue mode when its changed-files request hits the same failure, rather than redirecting to Initialize Git.
- Added a confirmed config recovery action that backs up the invalid config, writes safe defaults, and backs up/removes a NUL-corrupt `FETCH_HEAD`.
- Git rescue health checks now report config validity, including for repositories whose config prevents `git rev-parse` from working.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-12-05] - Combine Explorer and Project Path Buttons

- Kept the file explorer toolbar button and moved the project-folder action to its right-click context menu.
- Removed the separate project path button and migrated saved toolbar ordering to omit it.
- Updated the toolbar documentation.

**Files Modified:** `templates/index.html`, `app.py`, `md/FEATURES.md`, `md/UI_UX.md`, `md/RECENT.md`

## [2026-12-01] - Bookmark Local Directory Picker Paths

- Added a Bookmarked Directories section to the Add Workspace folder picker. Save the current directory, click a saved path to navigate directly to it, and remove bookmarks as needed. Bookmarks persist in browser localStorage.

All sessions recorded here — no archiving, full history in one place.
Read this file only when relevant to the current task. When reading, reference the last 5 sessions max.

## [2026-11-30] - Clarify Checkout and Restore Actions

- Use styled, readable tooltips to distinguish checkout (move HEAD to a commit) from restore (keep HEAD, replace and stage workspace files).

## [2026-11-30] - Simplify Current Commit Row

- Mark the current commit with a dot after its message and remove its rename and push controls while retaining aligned action columns for older commits.

## [2026-11-30] - Add Project Search to GitHub Projects Modal

- Add a header search field that filters linked workspaces by project name, local path, or remote URL while preserving the full checked-project summary.

## [2026-11-30] - Let Batch Commit File Lists Escape the Modal

- Render the changed-file popover at the page overlay layer, sized to the available viewport space rather than the batch modal's scroll area.

## [2026-11-30] - Add Per-Workspace Diff Shortcut to GitHub Projects

- Add an SVG diff button to each existing workspace row in the GitHub Projects modal and open that workspace's current changes in the diff viewer.

## [2026-11-30] - Show Changed File Sizes and Binary Warning Icon

- Show each workspace's changed-file total size beside its diff button in the batch commit modal.
- Replace the binary-file warning text in Git file selection with an accessible warning icon and tooltip.

## [2026-11-30] - Make Workspace Folder Deletion Failures Visible

- Delete the selected folder before removing its workspace entry, retry transient/read-only failures, and keep the entry if the folder remains.
- Surface backend deletion warnings in the UI and return to Home after the workspace terminal is stopped.

## [2026-11-30] - Align Workspace Customization Fields

- Align Name, Windows path, Android path, Category, and Git remote inputs to a shared label/input grid.
- Replace the Fetch / Restore text button with an accessible icon-only cloud-fetch button.

## [2026-11-29] - Group GitHub Batch Commits by Repository

- Added an opt-in Global Settings → Project Checks option to group AI Commit All review rows by Git root and show each workspace's folder path.
- When workspaces are nested in one repository, assign each changed file to the deepest matching workspace so parent and child commits do not overlap; enabled-mode commits preserve unrelated staged changes.
- Group files outside registered child workspaces into the parent workspace commit and order that commit after deeper workspace commits within the same repository.
- Added repository-root and relative-workspace metadata to the changed-files response.
- Added an outer repository border enclosing its heading and all workspace commit rows in the batch review modal.
- Render a sole workspace that matches the repository root as a normal row labeled Repository root, without a redundant repository group wrapper.
- Replace batch commit/push text actions with consistently sized SVG buttons, keeping state and workspace names in tooltips and accessible labels.
- Add a password-protected per-workspace discard action that restores/removes only the selected workspace's listed changed files.
- Show the changed-file count and file paths in a tooltip when hovering over a workspace name in the batch review.
- Replace the native file-list tooltip with a styled, scrollable popover and show changed file count plus Git line additions/deletions beside each workspace name.
- Move the file summary directly beside each workspace name, increase its contrast, remove summary duplication from the tooltip, and flip the tooltip above rows when the bottom of the list has less room.
- Limit file-list tooltip activation to the summary chip, with a hand cursor and visible hover state; hovering the workspace name no longer opens it.
- Replace the repository group's full outline with a single left accent line and align grouped/standalone commit and discard button columns.
- Render each repository heading on one line as its folder name followed by the full repository path.
- Replace the browser-native discard password prompt and confirmation with a styled, masked-password in-app dialog.
- Add a per-workspace diff icon beside the changed-file summary and support path-scoped tracked/untracked diffs in the existing Git diff viewer.
- Increase workspace-name emphasis with a blue accent, heavier weight, and subtle text glow.

## [2026-11-28] - Repair Workspace Pinning and Layout Sizing

- Route pin updates through a dedicated endpoint because workspace customization requires name and path fields; sort pinned workspaces ahead of unpinned ones.
- Replace the pin emoji with an accessible, theme-colored SVG in the sidebar and workspace selector dropdown.
- Remove the redundant per-project status label from the GitHub batch commit review rows.
- Constrain workspace flex sizing so terminal content cannot force the sidebar to shrink; preserve the configured sidebar width and its collapsed state.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-28] - Parameterized Bookmark Commands

- Bookmark commands accept both `[[Name]]` and `{{field:Name}}` placeholders; running one opens a required-value form and substitutes the values before execution.
- Supports repeated and case-insensitive placeholder names from the workspace bookmark menu and command manager.
- Keep literal double-curly examples out of Jinja-rendered HTML unless escaped; they cause template compilation errors.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-28] - Terminal Command Notifications

- Added a master notification enable toggle, separate in-terminal GUI and desktop display toggles, output and configurable duration rules, and a test alert.
- Command completion notifications appear for the active tab, background tabs, and commands that finish after switching workspaces; background tabs keep their attention marker.
- Show the project name and elapsed time in both in-app and desktop alerts.
- Filter echoed command input and ANSI/OSC controls out of the output rule so silent commands such as `Clear-Host` do not count as producing output.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-26] - Preserve Full Bookmark SVG Source

- Keep original SVG markup instead of saving a restricted rebuilt copy, so multi-path icons and other SVG features remain available.
- Add live SVG preview, base-color replacement swatches, and independent hover-color overrides for bookmark and subcommand icons.
- Document the recovery step for older saved icons: clear the incomplete code and paste the complete source SVG again.

**Files Modified:** `templates/index.html`, `app.py`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`, `md/UI_UX.md`

## [2026-11-26] - Preserve Global Bookmarks When Their Workspace Is Deleted

- Move a deleted workspace's global bookmarks into a top-level unassigned bookmark list.
- Show unassigned bookmarks dimmed in the bookmark dropdown and let the user assign one to a workspace.
- Recover previously orphaned command roots that still have saved subcommands, including Cloudflare Deploys.
- Added API routes for listing, assigning, and deleting unassigned bookmarks.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-26] - Remove Rclone Projects Subtitle

- Remove the Rclone Projects subtitle and its queue-status updates from the modal header.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-26] - Handle Rclone Filenames on Android Shared Storage

- Use Rclone's local filename encoding for Termux syncs that read from or write to Android shared storage, mapping Android-incompatible characters such as `:` and `|`.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-26] - Add Google Drive Abuse Acknowledgement Flag

- Add a per-workspace `--drive-acknowledge-abuse` option to Rclone settings and include it in sync commands when enabled.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-26] - Fix Mobile API Account Backup Import

- Use the browser file picker to import encrypted API account backups on Android and desktop instead of requiring a server-side native file picker.
- Make the API Accounts Manager scroll within small mobile viewports.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-25] - Repair Termux Workspace Settings and Terminal Startup

- Resolve relative Android workspace paths from Termux `$HOME`, preserve saved Rclone Android source values in the settings form, and reload `tui_config.json` when it changes outside the running process.
- Add Termux Rclone pull-only enforcement and make the mobile Rclone and workspace dialogs scroll within the available viewport. Empty workspace folders can be restored by cloning their configured Git remote.
- In the Rclone Projects list, use the existing sync control in orange for destination-to-source sync on Termux workspaces with pull-only enabled.
- Report workspace activation and Git restore failures in the UI; return the terminal startup exception from the session API. Remove a conditional local `shutil` import that broke POSIX shell startup with `UnboundLocalError`.

**Files Modified:** `app.py`, `templates/index.html`, `termux/os.sh`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-25] - Open Project Check Tray Clicks in the App Window

- Focus an existing Workspaces Chrome window on tray clicks, launching the shortcut only if no app window is open.
- Route the GitHub or Rclone manager request over an app-level socket even with no active workspace, and show it only in the foreground window; right-click only dismisses the tray icon.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`

## [2026-11-23] - Use Official Scaffolding Commands for Maintained Frameworks

- Routed React, Vue, Svelte, Next.js, Angular, SolidJS, and Preact through their framework or Vite project generators, alongside Astro, Nuxt, and React Router.
- Kept Alpine.js, AngularJS, Tailwind HTML, and the account-linked Convex samples as local templates.
- Added workspace-empty guards for CLI generators that cannot safely scaffold into a populated root and command/status previews for each framework.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Remove Superseded Framework Starter Templates

- Removed the embedded starter-file definitions for React, Vue, Svelte, Next.js, Angular, SolidJS, and Preact now that their cards use official scaffolding commands.
- Kept local templates only for Alpine.js, AngularJS, Tailwind HTML, and the Convex starter examples.
- Restricted the legacy template endpoint to those remaining template-based choices.

**Files Modified:** `app.py`, `md/RECENT.md`

## [2026-11-23] - Launch Windows npm and npx Shims Correctly

- Routed framework scaffolder commands through the Windows command shell because npm/npx are `.cmd` shims.
- Restricted output-folder characters before shell execution and expose the Node install option if command startup still reports a missing executable.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Offer Missing Framework and Android Tool Installs

- Added prerequisite detection to framework and Android setup dialogs.
- When npm is missing, users can install Node.js LTS with winget; when Android CLI is missing, users can install `Google.AndroidCLI` with winget.
- Added allowlisted backend install actions and restart guidance for PATH updates.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Add Official Astro, Nuxt, and React Router Scaffolding

- Added Astro, Nuxt, and React Router Framework Mode cards to the framework selector.
- Added a setup popup with an optional output folder and command preview.
- Added a backend endpoint that validates workspace paths and invokes the selected official CLI without overwriting an existing output folder.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Add Android Empty Activity Generator

- Added an Android project card and editable configuration form to the framework selector.
- Added a command preview and backend endpoint that validates inputs and runs `android create empty-activity` inside the active workspace.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Keep Rclone Removal Entries in Raw Output

- Retain filename-level remove/delete lines in each project's expandable Raw output, including lines emitted at NOTICE level.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-23] - Count Rclone Copied and Removed Files

- Updated activity parsing to recognize Rclone's `filename: Copied (new)` and filename-prefixed removal messages.
- Per-project completed sync cards now show the accurate copied and removed counts from those events.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-22] - Stabilize Rclone Progress Tags

- Reserved fixed grid slots for the per-project sync metrics so tags do not shift as values arrive.
- Normalized Rclone's speed suffix to avoid duplicate `/s` units.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-22] - Show Per-Project Rclone Transfer Metrics

- Added compact percentage, bytes, transfer speed, and ETA tags to each syncing project card.
- Styled each card's progress bar with a clearer gradient while retaining the overall summary below the project list.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-22] - Persist Manual Project Check Results

- Saved manual GitHub and Rclone check results in localStorage and restore recent results after page refresh.
- Expire saved results after seven days.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-22] - Search Full Rclone Check File Lists

- Made the `+N more` indicators in Rclone project check results clickable.
- Added a searchable popup with all changed, missing, symlink, and other check entries.
- Removed API response caps so the popup can show the complete check result.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-22] - Show Git Commit Size Estimates in Changed Files

- Changed the selection header to show `selected / total` and the combined estimated size of checked files.
- Added color-coded size badges and binary hints beside each changed file.
- Kept the selection count and size summary pinned at the top while scrolling through changed files.
- Added a persistent header warning tag whenever the changed-file list contains a detected binary.
- The API estimates size from current working copies; deleted files show 0 B, and actual compressed Git transfer size may differ.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-21] - Add Git Project Rescue to the Git Modal

- Added a Rescue panel to the Git modal with repository health inspection, corrupt-index rebuild, and stale-lock backup actions.
- Health reports branch and HEAD, index signature, lock files, interrupted operations, working-tree status, and `git fsck` details.
- Index rebuild requires confirmation, backs up the damaged index, refuses to run during active Git processes or interrupted operations, and preserves working files.
- Lock cleanup requires confirmation and refuses to run while `git.exe` is active; moved lock files are retained under `.git/git-ref-rescue-backups`.
- Added `GET/POST /api/project/<project>/git/rescue`.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-21] - Push GitHub Projects from the Projects Modal

- Added a per-project Push button in `#github-projects-modal` when the checked status reports one or more commits ahead of the remote.
- Changed Select, Push, Pull, Fetch, and Clone controls to aligned icon-only SVG buttons with accessible labels and hover titles; action icons remain visible while operations run.
- Added a per-project AI commit-message action; its suggestion opens in a sticky commit panel at the bottom of the modal with an editable message, optional push-after-commit, and a direct Commit button.
- Push uses the existing project Git push endpoint, then refreshes that project's ahead/behind and working-tree status so the Push action disappears when the remote is up to date.
- Shows a clear note if the push succeeds but the follow-up status refresh fails.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-28] - Simplify GitHub Project Commit Input

- Replaced the expanded commit panel with a compact single-line message input, Push checkbox, and adjacent Commit button.
- Kept AI suggestions in the message input and show generation progress in its placeholder instead of a temporary second row.
- Commit progress and results use the existing projects status bar; Push remains enabled by default and can be unchecked.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-28] - Refresh GitHub Project Status After Commit and Reload

- Persisted the updated GitHub project status after a commit and when new background check results arrive.
- Kept opening the GitHub Projects modal passive; Check all remains the manual refresh, while configured background checks continue on schedule.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-28] - Keep Rclone Difference Results Fresh After Sync

- Persisted removal of stale difference results when a sync starts, so an old result cannot reappear after browser restart.
- Run a fresh difference check after successful syncs and persist scheduled Rclone check results.
- Do not restore transient browser request errors such as `Failed to fetch` as saved project results after restart or app recovery.
- Keep opening the Rclone Projects modal passive.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-28] - Batch AI Commit and Push GitHub Projects

- Added an AI Commit action beside Check all in the GitHub Projects modal.
- Made both header actions icon-only with accessible labels, hover feedback, and animated progress spinners while checking or preparing suggestions; removed the modal subtitle.
- The action checks all projects, prepares editable AI commit messages for projects with working-tree changes, then opens a review popup.
- Added per-project Commit & Push, sequential Commit & Push All, and push retry after a partial failure.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-19] - Stream Rclone Project Sync Output in the Modal

- Changed the Rclone Projects SRC → DST action to run the saved sync in place instead of opening a terminal tab.
- Added a Sync all header action that runs configured projects sequentially and reports overall project progress, aggregate bytes transferred, and average throughput.
- Kept other project sync buttons available during a run so additional projects can be queued with a click; queued and active rows show their current state.
- Moved each project's progress, recent file events, and expandable raw output into its card. Removed the entire bottom sync panel; overall progress and aggregate stats now appear in the modal header subtitle.
- Clear stale difference-check details for a project as soon as it is queued, and keep older background-check results from restoring them after sync.
- Standardized project actions as aligned, icon-only SVG buttons with accessible labels; the sync control uses a circular sync icon. NOTICE and WARNING lines appear in recent file events and counts, not Raw output.
- Added a compact progress bar, transfer rate, file action and notice list, and completion/dry-run/error states; repeated idle stats display as "Scanning files…".
- When Rclone reports there was nothing to transfer, hide the empty raw output and recent event list while retaining the concise synced summary and counts.
- Added cumulative transferred bytes and average throughput to the sync progress summary.
- Kept timestamped raw output available in a collapsed details section.
- Added `POST /api/project/<project>/rclone/sync-stream`, which uses the project's saved destination, flags, transfer count, and exclude patterns and streams newline-delimited JSON.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-15] - Live Change Count in GitHub and Rclone Modal Status Bar

- The `#github-projects-message` bar now stays visible after any project has been checked and shows a live summary: "N of M checked · X projects with changes" (amber bold) or "· all clean" (green). It updates after each individual project finishes, so the count fills in incrementally during a Check all run.
- The completion message after Check all finishes now appends a colored suffix: `Checked all 13 GitHub projects · 2 projects with changes.` — the suffix is amber bold for changes, green for all clean.
- Same treatment applied to `#rclone-projects-message`: live count updates inside `renderRcloneProjectsModal` during a run, and the final "Checked all N Rclone projects" line appends "· X projects with changes" or "· all in sync" in the matching colors.
- Both use `innerHTML` for the colored `<span>` suffixes; the base text color remains the existing green/amber per failures.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-15] - Persistent Tray Icon Notification (Click to Open)

- Rewrote `_send_project_check_tray` to use a Windows message loop (`win32gui.PumpMessages`) instead of `time.sleep`, so the tray icon stays in the notification area indefinitely without blocking or showing a "Python" process alongside it.
- Removed the balloon tooltip from the tray implementation; the icon now shows a compact summary in its tooltip text (hover).
- Clicking the tray icon (left, right, or double-click) opens `http://127.0.0.1:5577/` in the default browser and removes the icon.
- The function runs in its own daemon thread so the message loop does not block Flask.

**Files Modified:** `app.py`, `md/RECENT.md`

## [2026-11-15] - Add Tray Icon Notification Option

- Added an independent "Tray icon notification" toggle below "Desktop notifications" in both the GitHub and Rclone sections of Settings → Project Checks.
- When enabled, project change events place a persistent icon in the Windows system tray (notification area) using `pywin32` (`win32gui`/`win32api`) — no winotify dependency.
- Either or both toggles can be enabled at the same time; disabling both suppresses all notifications.
- `trayNotificationsEnabled` is persisted alongside `notificationsEnabled` in `tui_config.json` and localStorage.
- `/api/project-check-notify` now accepts `toastNotification` and `trayNotification` boolean fields in its request body, and fires only the requested notification types.
- The background auto-check worker also respects `trayNotificationsEnabled` from the saved settings.
- The browser Notification fallback inside `dispatchProjectChangeNotification` is now skipped when `toastEnabled` is false (tray-only mode).

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-15] - Put Provider Icons Beside Toast Titles

- Removed the large app-logo override from GitHub and Rclone notifications.
- Registered each provider's PNG as its Windows notification app icon, so Windows can show it in the small attribution row beside the provider name.
- Made the attribution icons transparent and increased the visible marks; the Rclone cloud alert uses the provided SVG.

**Files Modified:** `app.py`, `md/RECENT.md`

## [2026-11-15] - Use Provided SVGs for Project Notifications

- Added the supplied Git and Rclone icon artwork as SVG source assets and rendered transparent PNG variants for Windows toast notifications.
- The server selects the provider-specific icon when showing a notification.

**Files Modified:** `app.py`, `static/images/notifications/github.svg`, `static/images/notifications/github.png`, `static/images/notifications/rclone.svg`, `static/images/notifications/rclone.png`, `md/RECENT.md`

## [2026-11-15] - Add GitHub and Rclone Toast Icons

- Added separate GitHub and Rclone icons to the left side of their Windows toast content.
- Toasts continue to use the provider name as the app title and show the checked time and changed projects.

**Files Modified:** `app.py`, `static/images/notifications/github.png`, `static/images/notifications/rclone.png`, `md/RECENT.md`

## [2026-11-15] - Refresh Project Badges from Background Checks

- Kept the latest GitHub and Rclone auto-check results in Flask memory and exposed them through a read-only endpoint.
- The open page polls those results and restores the manager button badges and project row statuses without writing check results to `tui_config.json`.
- Background result badges reset on Flask restart and repopulate after the next scheduled checks.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-15] - Run Project Auto-Checks in Flask

- Persisted independent GitHub and Rclone auto-check, concurrency, and notification settings in the `project_auto_checks` section of `tui_config.json`; existing browser settings migrate on first load.
- Added a Flask scheduler that runs checks and Windows toast notifications while the browser page is closed, provided the app remains running in the signed-in desktop session.
- The settings countdown now reads each manager's next scheduled run and active state from Flask.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-15] - Show Project Auto-Check Countdown

- Added independent live countdowns in the GitHub and Rclone settings sections, displayed as minutes and seconds until each next scheduled check.
- Countdown status changes to “Checking now…” while that manager's project check is running and returns to the next interval after completion.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-15] - Notify When Each Project Check Completes

- Removed separate GitHub and Rclone notification interval settings and timers.
- When desktop notifications are enabled, send alerts immediately after a completed manual or automatic check finds changes.
- Kept the independent auto-check intervals and project concurrency settings.
- Simplified notification timestamps to one local date/time labeled `(Checked)`.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-15] - Add Timestamps to Project Notifications

- Added the latest completed check time and the notification display time to GitHub and Rclone desktop notification bodies, formatted using the browser's local time.
- Project status records now retain completion timestamps for both successful and failed checks; smoke tests demonstrate the timestamp layout.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-14] - Add Project Check Settings and Change Badges

- Added Settings → Project Checks with a configurable concurrent project count and independent GitHub/Rclone auto-check toggles and intervals.
- Added independent GitHub and Rclone concurrency limits; each Check all batch and its auto-check uses its own queue setting.
- Removed the concurrency cap; setting a manager's concurrency to 0 checks every eligible project at once.
- Added a GitHub manual Check all override to run every project concurrently on demand; scheduled checks continue using the GitHub concurrency value.

## [2026-11-14] - Add Desktop Notifications for Project Changes

- Added independent GitHub and Rclone desktop notification toggles under Settings → Project Checks.
- Added a per-manager smoke-test button that requests browser notification permission and displays a sample desktop notification.
- Completed batches notify with the provider in the title and a per-project list of file/remote changes or Rclone differences; clicking opens the relevant project manager. Smoke tests show example project lines in the same format.
- Added independent notification intervals for GitHub and Rclone; pending changed projects are grouped into alerts on that cadence, independently of scan intervals.
- If a notification interval fires during an active check, defer the desktop alert until that check completes and use its final results.
- Change notifications request persistent interaction and use unique tags so later interval alerts create a new Windows/browser notification instead of silently replacing the previous one.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`
- Added count badges to the GitHub and Rclone toolbar buttons for projects with changes or check errors.
- Auto-check preferences and intervals are stored in browser local storage.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-14] - Smooth GitHub Projects Check All

- Changed GitHub Check all from launching every status request concurrently to a sequential queue, with one workspace checked at a time.
- Show queued/checking states and incremental progress/results in the project cards while the queue runs; individual failures do not stop later checks.
- This limits concurrent Git subprocess load on CPU and disk when many workspaces are linked.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-10] - Add Rclone Projects Difference Manager

- Added a separate Rclone Projects button and modal beside the existing GitHub project manager.
- Added individual checks and a header Check difference action to run `rclone check` for configured workspaces; the GUI summarizes matching, missing, differing, and error counts and exposes relevant detail lines.
- Added per-card Select and SRC → DST actions, matching the GitHub manager's project selection and the existing Rclone sync command behavior.
- Added the `/api/project/<project>/rclone/check` route, using saved destinations and ignore patterns.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-09] - Show Antigravity Reset Countdown in Total Hours

- In the Antigravity account comparison table, render reset countdowns as total hours and minutes (for example, `167h 52m`) instead of days, hours, and minutes.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-09] - Warm Codex and Antigravity Profiles After Long Quota Resets

- Added a server-side monitor that checks configured Codex and Antigravity accounts and warms full weekly/monthly quota windows at startup; it then detects usage returning to full and uses a persisted weekly/monthly cooldown when providers expose rolling reset times.
- For each Antigravity account, explicitly select one available Gemini model and one available Claude model and send each a short “Reply with only: OK” prompt (with no tool use requested). Codex uses one `codex exec` prompt with the account's `CODEX_HOME`.
- Named Google accounts use ACP model `configOptions` with `session/set_config_option` and `session/prompt`; the default Google profile discovers models with `agy models` and uses the headless CLI `--model` option.
- Skip Codex 5-hour windows, persist per-window warm-up times to avoid duplicate prompts, and add a Settings toggle/status line. Antigravity's moving `resetTime` is not treated as a reset by itself.
- Automatic warm-up defaults on and can be disabled under Settings → AI Usage & Accounts.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-09] - Codex Right-Click Quota Comparison Table

- Right-click on the Codex quota badge now opens `#codex-usage-comparison-modal` — a table mirroring the Antigravity ACP comparison modal.
- Table has four columns: **Account** (name + email), **5-hour** window, **Weekly** window, **Use** (active account switcher button).
- Each quota cell shows a colour-coded percent badge (green ≥70%, yellow ≥30%, red <30%) and a "Resets in Xh Ym" countdown, matching the ACP style.
- The **Use** column shows a green ✓ for the currently active profile and a clickable **Use** button for others; clicking it calls `selectCodexUsageAccount` and closes the modal.
- Added `closeCodexUsageComparison` and `openCodexUsageComparison` functions. The existing `openCodexUsageAccountMenu` dropdown is preserved for Settings-triggered calls.
- Badge `data-quota-details` and `aria-label` updated to "right-click to compare accounts".

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-09] - Codex Direct OAuth Quota Reading (ACP-style)

- Added `_read_codex_auth_json`, `_codex_oauth_refresh`, `_parse_codex_wham_windows`, and `_read_codex_rate_limits_direct` to `app.py`.
- `_read_codex_rate_limits` now tries the direct HTTP path first: reads `auth.json`, refreshes the access token via `auth.openai.com/oauth/token` (client ID `app_EMoamEEZ73f0CkXaXp7hrann`), then calls `chatgpt.com/backend-api/wham/usage` — no `codex` CLI binary required.
- Falls back silently to the existing `codex app-server` subprocess path if the direct call fails.
- Response shape is identical to the existing path; a `source` field (`"direct"` or `"app-server"`) is added for diagnostics.
- Works for all named Codex profiles (each with their own `CODEX_HOME`/`auth.json`) exactly the same way named Antigravity ACP profiles work.

**Files Modified:** `app.py`, `md/RECENT.md`

## [2026-11-08] - Smooth Workspace Bar Switching

- Start workspace switching on the first chip click instead of waiting for the double-click timeout.
- Fade the terminal panes during workspace restoration and preserve double-click-to-stop behavior, including while a switch is still loading.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-08] - Highlight and Select GitHub Projects

- Highlight GitHub project cards with local or remote changes after Check all, and show failed checks in red.
- Add a Select button to switch the terminal to the chosen workspace.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-07] - Save GitHub Remote on Git Initialization

- Persist the generated GitHub URL in the workspace configuration when Git init adds `origin`.
- Refresh the project list and update `#theme-proj-git-remote` plus its remote sync button after initialization.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-07] - Show Restart and Startup Progress

- Added a full-screen progress view for stopping sessions, waiting for the server restart, and loading workspace data.
- The restart flow now waits for the server to go offline and for `/api/projects` to respond before reloading; it no longer reloads into a connection-refused page on a short timeout.
- Keep the progress view across reload and show a ready state after the dashboard startup sequence completes. Add an error and retry action if startup takes longer than 60 seconds.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-07] - Make Restart Button Direct

- Changed `#restart-action-toggle` to immediately run the existing app restart/session reset flow.
- Removed the confirmation prompt so the button starts restarting immediately.
- Removed the restart/refresh menu; F5 remains the page refresh shortcut.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-07] - Clone into Existing Empty Workspace Folder

- Allow Clone to target an already-existing empty project folder, not only a missing path.
- Keep Clone disabled for non-empty folders and return a clear message to avoid overwriting project files.
- Expose folder emptiness in the projects API for the GitHub Projects window.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-07] - Aggregate GitHub Project Change Checks

- Moved status checking into a Check all button in the GitHub Projects window header, beside Close.
- The batch check fetches each linked project and reports changed files, added/deleted lines, and commits to push or pull.
- Scoped file and line counts to each configured workspace folder.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-07] - Show GitHub Push and Working Tree Status

- Added Git status comparison for local commits to push, remote commits to pull, and uncommitted changes; the follow-up above consolidates this into the modal's Check all action.
- The comparison handles branches without a matching remote branch by counting local commits for an initial push.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-07] - Add GitHub Projects Manager

- Added a GitHub toolbar button in the subprocess monitor that opens a list of saved GitHub-linked workspaces with Pull, Fetch, and Clone actions on each row.
- Extended the existing remote sync API to support fast-forward-only pull, fetch, and clone into missing folders; project data now reports whether its configured folder exists.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-04] - Open ACP OAuth Browser Flow

## [2026-11-04] - Add Antigravity CLI Session Actions

- Allow Antigravity CLI conversations to be renamed in the AGENT session picker using a Terminal TUI display-title override.
- Allow AGY conversations to hand off their saved user requests and readable summary details into a new Codex, Pi, or Kiro session.
- Scope AGY sessions to the active workspace and add deletion of their indexed conversation files from the picker.
- Validate Antigravity conversation IDs and workspace ownership against the local conversation summary database before saving a title.
- Start and resume `agy` sessions with the documented `--dangerously-skip-permissions` flag.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-04] - Open ACP OAuth Browser Flow

- Capture the OAuth URL emitted by the ACP runtime and open it in the user's default browser during sign-in.
- Keep ACP diagnostics private while draining stderr so the headless runtime cannot block on its output pipe.
- Increase the Windows ACP initialize timeout to 90 seconds; a local startup probe took about 27 seconds to answer the first handshake.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-04] - Restore Antigravity ACP Quota Source

- Restore quota reads from the ACP OAuth profile, including the account email and separate Gemini/Claude quota windows.
- Restore the ACP runtime installer and Settings sign-in/sign-out controls, removing the dependency on the headless `agy /usage` response.
- Add named ACP profile homes so multiple Google accounts can stay signed in; the selected profile drives the quota badge, and sign-out/removal applies only to that profile.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-04] - Remove Free-Tier Lines from Quota Tooltips

- Remove the standalone Free plan labels from the Codex and Kiro rich tooltips to reduce vertical space while keeping account and quota details.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-04] - Use Antigravity CLI Authentication for ACP

- Replace the separate 560 MB ACP runtime installer and OAuth sign-in/out controls in Settings with a button that opens the installed `agy` CLI in a terminal.
- Document that `agy acp` shares the CLI's OS keyring credentials and that `/logout` in the CLI signs out.
- Replace direct OAuth-token and internal Google quota API calls with the CLI's machine-readable `agy --print /usage --output-format json` response, aligning quota checks with the shared CLI/ACP account.
- Identify the quota source as the signed-in Antigravity CLI account because the headless `/usage` response contains quotas but not an email address.
- Add a lightweight API status endpoint for Antigravity CLI installation/version detection.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-04] - Style Usage Percentages in Quota Tooltips

- Present each percentage inside Codex, Kiro, and Antigravity quota tooltips in a compact provider-colored pill with coordinated foreground, background, and border colors.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-04] - Keep Quota Reset Times Together in Tooltips

- Widen the shared quota tooltip and render Codex quota windows on separate lines.
- Keep date/time reset strings unbreakable for Codex and Antigravity while allowing the tooltip to fit narrow screens.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-04] - Show Antigravity Account and Separate Quota Lines

- Display each Gemini or Claude/GPT quota window on its own tooltip line, including its reset time.
- Identify the Google account from its ID token or the Google OpenID Connect userinfo endpoint; the token itself stays server-side.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-04] - Stabilize Antigravity ACP Authentication State

- Replace the `acpx sessions ensure` plus `/logout` sign-out sequence with the ACP v1 `logout` request; it no longer requires an open workspace or Node.js.
- Clear and verify both the ACP OAuth profile file and the `gemini:antigravity` Windows Credential Manager entry after logout, so stale credentials cannot keep Settings on “Sign out.”
- Report saved ACP credentials separately from the OAuth token profile needed by quota checks.
- Start sign-in with the ACP v1 `authenticate` request using `oauth-personal`, then poll Settings and refresh quota after browser authentication completes; show runtime failures in Settings.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-04] - Include Kiro CLI v3 Chats in the Session Picker

- Discover Kiro v3 sessions under `sessions/<workspace-id>/<session-id>/` while retaining the legacy `sessions/cli` scan.
- Read v3 workspace paths and titles from `session.json`, and parse the paired `messages.jsonl` transcript for titles and token estimates.
- Use the v3 transcript path for session context, handoffs, and deletion of the paired transcript.
- Updated the session picker feature note to document both Kiro storage formats.

**Files Modified:** `app.py`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-01] - Apply Selected Codex Account to New Terminals

- Pass the selected Codex profile into terminal creation and set `CODEX_HOME` in the new PowerShell session's project profile.
- Apply the selected profile during restored pane creation as well as newly created terminal sessions; existing live shells retain their current account.
- Clarify the selection behavior in AI Usage & Accounts settings.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`, `recent.md`

## [2026-11-01] - Expose AI Usage Timing Controls

- Added independent controls for automatic polling, browser snapshot reuse, and server-side CLI result caching in AI Usage & Accounts settings.
- Added an info popup describing when each interval applies and what to report when debugging quota refresh behavior.
- Pass the configured backend cache interval to Codex and Kiro usage endpoints; a zero value disables server-side reuse.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`, `recent.md`

## [2026-11-01] - Avoid Repeated Usage Checks on App Reopen

- Cache successful Codex and Kiro quota results in browser storage and reuse them for the configured refresh interval (or two minutes when automatic refresh is disabled).
- Deduplicate overlapping page-load and visibility requests; manual badge refresh still bypasses the cache.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-11-01] - Switch Codex Quota Account from Badge

- Added a right-click menu to the Codex quota badge to select the default login or a saved Codex profile.
- Added a direct route from the menu to AI Usage & Accounts settings and Escape/outside-click dismissal.

**Files Modified:** `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-11-01] - Settings Sidebar Layout

- Replaced the settings icon row with a labeled left sidebar and a scrollable right-hand settings panel.
- Kept navigation usable on narrow screens by switching it to a horizontally scrollable row.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-01] - Multiple Codex Usage Profiles

- Added named Codex profile folders in Settings → AI Usage & Accounts.
- The selected profile is queried by setting `CODEX_HOME` only for the short-lived app-server process; terminal sessions continue using their existing environment and login.
- Profile names and folder paths are saved in `tui_config.json`; authentication files remain in the user's profile folders and are never returned to the browser.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `recent.md`

## [2026-11-01] - Show Codex and Kiro Subscription Quota

- Replaced the pane count in the subprocess monitor with compact Codex and Kiro badges; each shows the remaining percentage and can be clicked to refresh.
- Codex limits come from the local app-server JSON-RPC interface; Kiro monthly included-credit usage and reset date come from the non-interactive `/usage` CLI command.
- Both readings cache for two minutes and refresh manually or on a shared 1, 2, 5, 10, or 15-minute interval (default 5 minutes while the app is visible).
- Verified Kiro's current output reports 14.75 of 50 included credits used (29.5%) and a monthly reset date.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/RECENT.md`, `recent.md`

## [2026-11-01] - Close Terminal Pane Tabs on Double-Click

- Terminal pane tabs now close their pane on double-click, with shared click tracking so the tab-bar rerender after activation does not lose the second click.
- Single-click activates the pane after a 550 ms double-click window; tabs expose stable `data-testid="terminal-tab"` and pane ID selectors.

**Files Modified:** `templates/index.html`, `recent.md`, `md/RECENT.md`

## [2026-11-01] - Open Active Workspace in T3 Code

- Added a T3 button beside the agent launch buttons in the saved-session picker header; it opens the active workspace in T3 Code.
- The backend resolves a saved workspace name to its registered folder, starts or focuses T3 Code via its registered Windows app, then retries `t3 app <path>` during startup; clear errors appear if the app or CLI is unavailable.
- The button exposes `data-testid="open-project-in-t3code"` for stable UI targeting.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`, `recent.md`

## [2026-10-31] - Show Session Token Estimates

- Added an approximate token badge next to each session ID below the row action buttons.
- The estimate uses readable user/assistant message text at roughly four characters per token; the tooltip clarifies that tool metadata is excluded.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-10-31] - Rebuild Agent Trails After Session Deletion

- Agent history trails now include only surviving native sessions, so deleting a switched session falls back to the remaining earlier agents.

**Files Modified:** `app.py`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-10-31] - Add Cross-Agent Conversation Handoffs

- Added a **Switch** action on each saved Codex, Pi, and Kiro CLI session. Any agent can hand off to either of the other two.
- Handoff context is assembled from the saved transcript, editable before launch, and starts a fresh native target-agent session in a new terminal tab.
- Linked conversations retain their origin and active agent labels; reopening any linked row resumes the latest active native session.
- Added project and storage-path validation to context loading and persisted handoff lineage in the local app config.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`, `.gitignore`

## [2026-10-31] - Show Agent Switch History as Icons

- Replaced the text lineage label with a compact chronological trail of agent icons, such as Codex → Kiro → Pi.
- Moved the trail onto the existing timestamp/session-ID row and kept the newest icons visible when the trail needs horizontal scrolling.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

## [2026-10-31] - Pass Native Session Paths to Handoff Agents

- Each switch now sends a compact prompt with the source agent, session ID, and original transcript path; the target reads that file directly.
- The target starts a fresh native session and is told to follow prior handoff paths when present, preserving the agent chain without copying or converting session files.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-10-31] - Add Session Delete Action

- Replaced the Switch text with an accessible icon-only control and added a neighboring trash icon for saved sessions.
- Added a confirmed delete endpoint that validates the session path, agent, and workspace before removing it; deleting one item leaves other agent sessions in the linked conversation intact.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-10-31] - Add Unified AI Agent Session Resume

- Added a workspace toolbar AGENT button that opens a searchable, newest-first list of Codex, Pi, and Kiro CLI sessions scoped to the active workspace.
- Added each agent icon to the left of the session title, workspace path, modified time, and session ID.
- Selecting a session opens Codex with `codex --yolo resume <SESSION_ID>`, Pi with `pi --approve --session <SESSION_PATH>`, or Kiro with `kiro-cli chat --trust-all-tools --resume-id <SESSION_ID>` in a new terminal tab.
- New cross-agent handoffs use the same agent-specific approval options: Codex `--yolo`, Pi `--approve`, and Kiro CLI `--trust-all-tools`.
- Added icon-only Codex, Kiro CLI, and Pi launch buttons in the saved-session picker header before its close button; each starts a fresh session in a new tab rooted at the active workspace.
- Added a rename icon before the switch control in each saved-session row. Linked agent sessions share the renamed conversation title; standalone session titles are stored as workspace-scoped display overrides.
- Improved session timestamps with a brighter, larger date-and-time chip, clock icon, and full local date on hover.
- Restyled the toolbar AGENTS button with an opaque `#aaaaff` background, dark label, hover/focus feedback, and an expanded state while its session picker is open.
- Aligned the AGENT button with adjacent toolbar controls by matching their corner radius and removing the hover lift; mobile sizing now matches the compact header buttons.
- Changed the toolbar label to centered uppercase “AGENTS” with a consistent text line box.
- Changed the AGENTS button corners to square.
- Simplified the session token badge to show only the compact count without a tilde or “tokens” suffix.
- Added size-based token badge colors: blue under 1k, violet from 1k, amber from 10k, and rose from 50k.
- Centralized token badge range colors in CSS variables so each range keeps its text, background, border, and icon colors coordinated.
- Added an editable Gemini title suggestion flow to the session rename dialog, with model selection and a new validated title-generation endpoint.
- Skipped injected `AGENTS.md` and environment context blocks when choosing chat titles.
- Added `GET /api/agent/sessions?project=<workspace>` to read Codex and Pi session metadata, filtered to the workspace folder and its descendants.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

## [2026-10-25] - Add Synchronized Workspace Filters

- Added a three-state project filter (All, GitHub, Rclone) to the sidebar and workspace dropdown.
- Presented the choices as connected rounded icon buttons (no visible labels) with direct selection and white, yellow, and blue active states.
- Persisted the selected filter in browser local storage; both project lists stay synchronized.
- GitHub matches projects with a saved Git remote. Rclone matches projects with a saved destination; the projects API exposes that boolean and a saved destination updates the current UI immediately.

**Files Modified:** `app.py`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`, `md/ARCHITECTURE.md`

---

## [2026-10-14] - Document Restart Guidance for AI Responses

- Added project guidance to end completion responses with the exact next action: restart the Flask app, refresh the browser, start a new terminal session, or take no restart action.
- Documented that Python backend changes require an app restart, while frontend-only changes require a browser refresh.

**Files Modified:** `md/AI_CONTEXT.md`, `dev.md`, `md/FEATURES.md`, `md/ARCHITECTURE.md`, `md/RECENT.md`

---

## [2026-10-14] - Return Home After Closing the Last Terminal Pane

- Closing the final terminal pane now stops the workspace session, removes its saved pane and active-tab IDs, and returns to Home.
- Home removes the saved active-workspace selection, preventing that workspace from reopening after a page refresh.

**Files Modified:** `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`

---

## [2026-10-14] - Warn When Adding an Existing Workspace Path

- The add-workspace endpoint now rejects a folder path already registered to another workspace, comparing normalized resolved paths case-insensitively.
- The existing inline add-workspace error area displays the warning and names the workspace already using that folder.

**Files Modified:** `app.py`, `md/FEATURES.md`, `md/RECENT.md`

---

## [2026-10-13] - Git Modal AI .gitignore Suggestion

- Added an AI action beside the Git modal heading to scan all workspace file and folder paths and suggest a root `.gitignore`.
- The scan skips `.git` internals, does not follow symlinks, reads no file contents, and sends Gemini a bounded inventory plus the existing `.gitignore` when available.
- Suggestions open in an editable preview. Saving explicitly creates or updates the workspace root `.gitignore` atomically, invalidates cached Git status, and refreshes the changed-file list.
- Added `POST /api/project/<project>/git/suggest-ignore` and `POST /api/project/<project>/git/gitignore`.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

---

## [2026-10-13] - Keep AI .gitignore Suggestions Project-Specific

- Tightened the Git ignore suggestion prompt to require evidence for each rule and avoid generic ecosystem templates.
- Added a 30-line maximum and instructed Gemini to return an empty file when the scan supports no ignore patterns. Existing meaningful rules must still be preserved.

**Files Modified:** `app.py`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

---

## [2026-10-13] - Rclone Ignore Suggestions and Local Workspace Folder Picker

- Added an AI ignorelist suggester to the centered Rclone modal with a selectable, remembered Gemini model.
- Workspace scans collect directory paths and immediate file/subfolder counts at all depths, plus capped top-level filenames and extensions. Known heavy and hidden folders are pruned; the AI receives no individual file paths and at most 500 directory records.
- Suggested patterns can be reviewed and saved. If the configured absolute ignorelist path is outside the workspace, saving writes `<workspace>/ignorelist.txt` and updates the setting to that path.
- Added a local folder picker to Add Workspace. Press Tab in Local Directory Path to browse drives/folders, select the current folder, or create a folder in the current location. Workspace Name is filled from the selected folder when blank.
- Added `GET /api/local/directories` and `POST /api/local/directories/create` for local browsing and folder creation.
- Changed the Rclone controls to open in a centered modal and made the header button color update as each workspace's saved destination loads.
- Added Rclone button foreground/background color presets and custom color pickers under Global Settings → General; selections apply immediately and persist in local storage.
- Made the Rclone modal fit its current contents, expand when suggestion previews appear, and keep its action buttons pinned while longer content scrolls.
- Added Tab-triggered destination browsing for local folders and configured Rclone remotes, starting from the typed path or showing available roots when empty.

**Files Modified:** `app.py`, `templates/index.html`, `md/ARCHITECTURE.md`, `md/FEATURES.md`, `md/RECENT.md`

---

## [2026-10-12] - Workspace Bar Auto-Hides With One Workspace

`updateWorkspaceBar()` now hides `#workspace-bar` when only one workspace is running (the only running workspace is the active one — no switching needed). The bar reappears automatically as soon as a second workspace session is opened. The existing "Show Workspace Bar" global setting still suppresses it entirely when disabled.

**Files Modified:** `templates/index.html` — `updateWorkspaceBar()`

---

## [2026-10-12] - Fix Git Modal: Stop Foreign HEAD Injection + Fix Preview Diff Base

### Problem
Multiple workspaces can share the same git repo (each workspace = a subfolder).
When workspace A commits, that commit becomes repo HEAD. Opening the git modal in workspace B caused two bugs:

1. **Foreign HEAD injected into commit list** — the backend fetched `git show HEAD` and inserted it at the top of B's scoped commit list (which only contains commits that touched B's folder). Workspace B would always show workspace A's last commit as "CURRENT", even though it changed nothing in B's folder.

2. **Preview diff showed nothing** — the preview (eye) button called `openGitDiffModal('HEAD', commit.hash)`, meaning "diff from HEAD to this commit scoped to workspace B". Since HEAD was already workspace A's commit, git saw no changes in B's folder and the diff was empty.

### Fix

**Backend (`app.py`) — `api_git_past_commits`:**
- Replaced the `git show HEAD` injection block with a simple `git rev-parse --short HEAD` lookup.
- Only marks `isHead: true` on a commit if it already exists in the scoped `git log` result.
- If HEAD touched only other workspaces' files, it simply doesn't appear in this workspace's list — no injection.

**Frontend (`templates/index.html`) — `refreshPastCommits`:**
- Changed the preview button from `openGitDiffModal('HEAD', c.hash)` → `openGitDiffModal(c.hash + '~1', c.hash)`.
- Now previews "what this commit itself changed in this workspace folder" (parent → commit), not "what changed between HEAD and this commit" (which was wrong cross-workspace).
- Updated the diff modal label: `abc123~1 → abc123` is rendered as `abc123 parent  →  abc123` for readability.

**Backend diff route** already accepts any git ref notation including `~1`, so no changes needed there.

**Files Modified:**
- `app.py` — `api_git_past_commits` HEAD injection removed
- `templates/index.html` — preview button `openGitDiffModal` call + diff label display

---

## [2026-10-12] - Bangla Inline Row Overlay (main terminal fix)

Bangla text now renders correctly shaped inside the main xterm.js terminal — no separate view, no toggle button.

### Problem
xterm.js assigns each character to a fixed-width cell. Bangla shaping requires combining base chars, matras, and hasants into single glyphs that can reorder visually — impossible in the cell model. No font choice fixed this. Previous attempts: Vrinda/Nirmala UI font stack, Unicode 11 width handling, full-screen overlay panel (all failed or were read-only).

### Solution — inline row overlay
After each `pty-output` write, scroll, and resize, `renderBanglaRows(term, paneDiv)` runs:
1. Reads only the currently **visible rows** from the xterm.js buffer via `buf.getLine(r)` / `line.getCell(c)`.
2. For each visible row containing any Bangla character (U+0980–U+09FF), creates an absolutely-positioned `<div class="bangla-row-overlay">` inside `.xterm-screen` at the exact pixel position of that row (measured from `term._core._renderService.dimensions`).
3. The overlay div renders the row's text with a Bangla font (`Nirmala UI`, `Vrinda`) and full color fidelity (16-color palette + RGB truecolor + bold/italic/underline via inline spans).
4. Rows with no Bangla are untouched — xterm renders them normally.
5. Overlays are `pointer-events: none` so all keyboard input and mouse interaction passes through to xterm.

**Files Modified:** `templates/index.html` — `renderBanglaRows()`, `_banglaRowHtml()`, `BANGLA_RE`, `BANGLA_ANSI_FG`, CSS `.bangla-row-overlay`, three hook call sites (pty-output, scroll, resize). `BANGLA_TERMINAL_RENDERING.md` updated.

---

## [2026-10-11] - Prevent Sidebar Flash on Refresh
- Applied the saved sidebar width and collapsed state in the early `<head>` script so refresh does not briefly show a collapsed sidebar.
- Kept the pre-paint collapsed class synchronized with the sidebar toggle.
- `templates/index.html`

---

## [2026-10-11] - Switch Terminal to pwsh (PowerShell Core)

### Change
Switched `TerminalSession` from `powershell.exe` to `pwsh.exe` (PowerShell Core 7+).

**Root cause of previous attempts failing:**
- `cmdline` in `PTY.spawn` is parameters only — winpty adds the exe name itself. Including `pwsh.exe` in `cmdline` caused pwsh to treat it as a `-File` argument.
- `-Command "{ . 'path' }"` works for `powershell.exe` but pwsh is stricter about scriptblock syntax in command strings.

**Fix:** Use `-EncodedCommand` (Base64 UTF-16LE encoded dot-source command). Removed `-NoProfile` so the user's default `$PROFILE` loads first, then the workspace profile runs on top.

**Startup order:**
1. `$PROFILE` — user's default profile (aliases, oh-my-posh, tools)
2. Workspace profile — sets `$PROJECT_ROOT_PATH`, custom `cd`, `HistorySavePath`, custom prompt + ttui marker

**Files Modified:** `app.py` — `TerminalSession.__init__`

---

## [2026-10-11] - Sidebar Close Button in Search Box + Misc UX

### Feature — Sidebar Close Button Inside Search Box
Added a `«` button on the left side of the search input inside the sidebar. White background, black text, 42px wide, full input height, rounded left side with a divider. Clicking it calls `toggleSidebar()` so you can collapse the sidebar without moving the mouse to the header toggle button.

### Feature — Duplicate Workspace: Empty Folder Option
Replaced `confirm()` with a styled modal. Added **Empty folder** radio option alongside **Copy files** (default). Empty creates just the directory + workspace entry with same settings, no files copied. Backend `empty_only` flag skips `copytree`.

### Feature — Duplicate Workspace Toast
"Switching to project-name…" toast shown during `selectProject` after duplication.

### Feature — Git Init for Non-Git Projects
- **⎇ Init git** button in status bar (shown when `data.git` is null).
- Standalone `git-init-modal` (not embedded in git commit modal).
- Fields: GitHub username, repo name (auto-slugified), branch (default `main`).
- `POST /api/project/<project>/git/init`: `git init`, `.gitignore`, initial commit, remote, push.
- Push fail: **Create on GitHub** link + **↑ Push now** button (`POST /api/project/<project>/git/push-init`).
- Push fail message: `⚠ push failed — create the repo on GitHub first` (no verbose git error).

### Feature — Delete Workspace Button
- Red 🗑 toolbar button (before settings gear), shown when workspace is active.
- Styled checkbox modal: ✅ Workspace entry, ✅ Terminal data (Project_data), ☐ Project folder (PERMANENT).
- `DELETE /api/project/<project>/full` with `{ delete_entry, delete_data, delete_folder }` flags.
- Uses `kill_sessions(..., wait=True)` so PTY processes fully exit before `rmtree`.

### Fix — Missing Workspace Folder Dialog
`GET /api/project/<project>/path-check` + `POST /api/project/<project>/recreate-path`. Styled modal with 📁 Recreate / 🗑 Delete / Cancel on workspace click.

### Optimization — Git Status: 5 → 3 Processes Per Scan
- `rev-parse --show-toplevel --abbrev-ref HEAD` gets root+branch in one call.
- Single `diff --shortstat HEAD` replaces two separate staged/unstaged diff calls.
- Cache TTL: 30s → 5s. Poll interval stays at 3s.

**Files Modified:**
- `app.py` — `_get_git_status_uncached`, `GIT_STATUS_CACHE_SECONDS`, `api_git_init`, `api_git_push_init`, `api_project_delete_full`, `api_project_path_check`, `api_project_recreate_path`, `api_projects_duplicate`
- `templates/index.html` — sidebar search close btn, git-init-modal, delete workspace modal+btn, duplicate modal+toast, missing path dialog

---

## [2026-10-11] - Workspace Management + Git Init + Git Status Optimization

### Fix — File Explorer Paste (HTTP clipboard)
Already covered in [2026-10-10] but carried forward: `try/catch` around `navigator.clipboard.writeText`, switched to `term.paste()`.

### Feature — Missing Workspace Folder Dialog
When clicking a workspace whose folder is deleted: styled modal with **📁 Recreate** / **🗑 Delete** / Cancel.
- `GET /api/project/<project>/path-check`
- `POST /api/project/<project>/recreate-path`

### Feature — Git Init for Non-Git Projects
- Status bar shows **⎇ Init git** button (purple) for non-git projects (shown when `data.git` is null in stats poll).
- Clicking opens a standalone `git-init-modal` (not embedded in the git modal).
- Fields: GitHub username, repo name (auto-slugified from project name), branch (default `main`).
- Backend `POST /api/project/<project>/git/init`: runs `git init`, creates `.gitignore`, initial commit, adds remote, pushes.
- If push fails (repo doesn't exist on GitHub): shows **Create on GitHub** link (opens `github.com/new?name=...`) + **↑ Push now** button.
- `POST /api/project/<project>/git/push-init`: retry push after creating repo on GitHub.
- Push fail message simplified to `⚠ push failed — create the repo on GitHub first`.

### Feature — Delete Workspace Button
- Red 🗑 toolbar button shown when a workspace is active (before the settings gear).
- Opens styled checkbox modal with three options (first two checked by default):
  - ✅ Workspace entry (remove from list)
  - ✅ Terminal data / Project_data (history + PS profile)
  - ☐ Project folder (actual code — marked PERMANENT in red)
- `DELETE /api/project/<project>/full` — accepts `{ delete_entry, delete_data, delete_folder }` flags.
- Uses `wait=True` when killing sessions so processes fully exit before `rmtree` runs on Windows.

### Feature — Duplicate Workspace Modal
Replaced `confirm()` with styled modal. Added **Empty folder** radio option alongside **Copy files** (default). Empty option creates just the directory + workspace entry with same settings, nothing copied. Backend `duplicate` route reads `empty_only` flag and skips `copytree` when true.

### Feature — Duplicate Workspace Toast
Added "Switching to project-name…" toast during `selectProject` after duplication so the transition doesn't feel frozen.

### Optimization — Git Status: 5 → 3 Processes Per Scan
- `_get_git_status_uncached` now uses 3 git processes instead of 5:
  - `git rev-parse --show-toplevel --abbrev-ref HEAD` — gets root AND branch in one call
  - `git status --porcelain` — staged/unstaged/untracked counts
  - `git diff --shortstat HEAD` — total insertions/deletions in one call (replaces two separate diff calls)
- Cache TTL reduced from 30s → 5s (status updates within ~5s of changes).
- Poll interval kept at 3s.
- `invalidate_git_status_cache` already called after all git modal actions so those update instantly.

**Files Modified:**
- `app.py` — `_get_git_status_uncached`, `GIT_STATUS_CACHE_SECONDS`, `api_git_init`, `api_git_push_init`, `api_project_delete_full`, `api_project_path_check`, `api_project_recreate_path`
- `templates/index.html` — `git-init-modal`, `_showGitInitBanner`, `initGitRepo`, `retryGitPush`, `closeGitInitModal`, `monitor-git-init-btn`, `workspace-delete-btn`, `deleteActiveWorkspace`, duplicate modal + toast, missing path dialog

---

## [2026-10-10] - Code Merger UX Improvements

### Fix 1 — Generate Prompt Works on Empty Folder
Removed the "Select at least one file" guard from `cmGeneratePrompt()`. When no files are checked it now generates the format guide + task section only (no `## NOW, HERE ARE MY FILES:` header), so the AI can create new files from scratch using `@@MODE: replace_file`.

### Fix 2 — Clipboard Copy on HTTP
`navigator.clipboard` is `undefined` on HTTP (non-localhost). Fixed all clipboard usages:
- `cmCopyPrompt()` — now uses `execCommand('copy')` fallback when `navigator.clipboard` unavailable.
- `copyFileViewerContent()` — same fallback added.
These work without a restart.

### Fix 3 — Merge Error Details + Copy All Errors
**Backend (`app.py`):**
- Added `_find_closest_line(needle, haystack)` helper — scores each line in the file against the first line of the needle and returns the best match with surrounding context (line number, context snippet, similarity score).
- `insert_after`, `replace_block`, `delete_block` error results now include a `detail` dict: `anchor_text` (first 300 chars of what was searched for), `anchor_lines` count, `closest_match` (line number, context snippet, score).

**Frontend (`templates/index.html`):**
- Results area redesigned to match `code_merger` app style:
  - **All passed** → single `✅ Applied N changes successfully.` line.
  - **Any failed** → header with `✔ N ok  ✘ N failed` + **📋 Copy all errors** button, then a scrollable `<pre>` block with all errors in plain text (error, searched-for text, closest match with line/context). Paste straight into AI chat.

### Fix 4 — Remove .bak Backups
Removed the `.bak backups` checkbox from the MERGE tab and hardcoded `backup=false`. No more `.bak` files created on apply.

**Files Modified:**
- `app.py` — `_find_closest_line`, enriched error detail in `insert_after`, `replace_block`, `delete_block`
- `templates/index.html` — `cmGeneratePrompt` guard removed, `cmCopyPrompt` fallback, `copyFileViewerContent` fallback, results rendering rewrite, backup checkbox removed

---

## [2026-10-10] - Fix File Explorer Path Paste + Missing Workspace Folder Dialog

### Fix 1 — File Explorer Path Paste Broken

**Problem:** Clicking a file in the workspace file explorer sidebar no longer pasted the path into the active terminal.

**Root Cause:** Two compounding issues:
1. The file click handler was using the old `socket.emit('pty-input', ...)` direct PTY write approach. After the `[2026-10-01]` paste refactor, all other paste paths moved to `paneTerm.paste()` via xterm.js `onData`. The direct emit could silently fail if `socket.connected` was momentarily false.
2. `navigator.clipboard.writeText(relativePath)` throws a `TypeError` on HTTP (non-localhost) because `navigator.clipboard` is `undefined` on insecure origins. This uncaught exception killed the entire onclick before `term.paste()` was ever reached.

**Fix:**
- Replaced `socket.emit('pty-input', ...)` with `term.paste(relativePath)` — consistent with all other paste paths.
- Wrapped `navigator.clipboard.writeText()` in `try/catch` so clipboard failures (HTTP, permissions denied) never block the terminal paste.

**Files Modified:** `templates/index.html` — `renderFileTreeItems` file onclick handler

---

### Fix 2 — Missing Workspace Folder Dialog

**Feature:** When clicking a workspace whose folder has been deleted from disk, instead of silently failing to connect, a dialog now appears with two options:
- **📁 Recreate** — creates the missing directory via backend, then connects normally.
- **🗑 Delete** — removes the workspace entry from the list (folder is not touched).
- **Cancel** — dismisses without action.

**Backend (`app.py`):**
- `GET /api/project/<project>/path-check` — returns `{ exists: bool, path: str }`.
- `POST /api/project/<project>/recreate-path` — creates the directory with `os.makedirs`.

**Frontend (`templates/index.html`):**
- `showMissingPathDialog(projectName, missingPath)` — styled modal dialog, returns a Promise resolving to `'recreated'`, `'removed'`, or `'cancel'`.
- `selectProject()` — calls `path-check` before `restoreTerminalLayout`; shows the dialog if path is missing; only proceeds to connect if result is `'recreated'`.

**Files Modified:**
- `app.py` — two new routes after `api_projects_delete`
- `templates/index.html` — `showMissingPathDialog()`, `selectProject()` guard

---

## [2026-10-08] - Fix Git Exclude Patterns Not Applied to Status Bar

### Problem
The git-exclude patterns (set via the ⊘ Exclude button in the git modal) only filtered the *display* of files inside the modal's file list (frontend JS). The status bar's file count, +insertions, and -deletions came from `_get_git_status_uncached` on the backend which had no knowledge of the exclude list — it ran raw `git status` and `git diff` against the full project path.

### Fix
- `_get_git_status_uncached` in `app.py`: loads `git_exclude_patterns` from config and converts each pattern to a `:(exclude,icase)**/pattern` git pathspec appended after the main pathspec in both `git status --porcelain` and `git diff --shortstat` calls. Status bar now ignores excluded files.
- `api_git_changed_files` (modal file list) intentionally left unchanged — excluded files still appear in the modal, unchecked, so the user can still see and selectively stage them.
- `api_post_git_exclude_patterns`: invalidates the git status cache for all projects immediately when patterns are saved, so the status bar reflects changes on the next poll rather than waiting 30 s.

**Files Modified:**
- `app.py` — `_get_git_status_uncached`, `api_post_git_exclude_patterns`
- `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`

---

## [2026-10-08] - Restart/Refresh Menu SVG Icons

Replaced the plain unicode `↻` and `⟳` characters in the restart/refresh dropdown menu with proper inline SVGs:
- **Restart app** — arrow-into-itself restart icon (consistent with the toggle button's existing SVG).
- **Refresh page** — double circular-arrow sync icon (visually distinct from restart).
Both buttons also gained a subtle hover highlight (`rgba(255,255,255,0.06)`).

**Files Modified:**
- `templates/index.html` — restart menu button HTML

---

## [2026-10-08] - Git Stash Manager + Terminal Explain Selection

### Feature 4 — Git Stash Manager (git modal)

**Backend (`app.py`):**
- Added `_git_stash_root(project)` helper to resolve git root (shared by all stash routes).
- `GET /api/project/<project>/git/stash/list` — returns `[{ref, index, message, when}]` via `git stash list --format=%gd|%s|%cr`.
- `POST /api/project/<project>/git/stash/push` — runs `git stash push -u [-m message]`, invalidates git status cache.
- `POST /api/project/<project>/git/stash/apply` — `git stash apply <ref>`, invalidates cache.
- `POST /api/project/<project>/git/stash/pop` — `git stash pop <ref>`, invalidates cache.
- `POST /api/project/<project>/git/stash/drop` — `git stash drop <ref>`.

**Frontend (`templates/index.html`):**
- Collapsible **Stash** section added to git modal between the Graph panel and Action buttons. Orange (`#fb923c`) accent matches git stash convention.
- Count badge on the header row shows number of stashes (hidden when 0).
- Push row: text input for optional message + Stash button.
- Stash list: each row shows `stash@{n}`, message, relative time, and three action buttons — **Apply** (blue), **Pop** (green), **Drop** (red).
- JS functions: `toggleStashPanel`, `loadStashes`, `gitStashPush`, `gitStashApply`, `gitStashPop`, `gitStashDrop`.
- Apply and Pop call `openGitCommitModal()` after 800 ms to refresh the changed-files list.
- Drop requires `confirm()` before proceeding.
- State (panel open/close, status msg) reset in `openGitCommitModal`.

### Feature 6 — Inline Terminal Explain → AI Copilot

**Frontend only (`templates/index.html`):**
- `paneTerm.onSelectionChange` hook added inside `createTerminalPane` — fires whenever xterm.js selection changes.
- When text is selected: `showExplainButton(paneDiv, text)` positions a fixed floating purple button (`#terminal-explain-btn`) at the top-right corner of the active pane.
- When selection is cleared: `hideExplainButton()` hides the button.
- Button is a single shared DOM element (created once, appended to `<body>`).
- Clicking **Explain** calls `explainTerminalSelection(text)`:
  - Opens AI Copilot popover if not already open (runs full init sequence).
  - Pre-fills `#ai-prompt-input` with prompt: `Explain the following terminal output:\n\`\`\`\n<text>\n\`\`\``.
  - Focuses the input and positions caret at end — user can edit or just press Enter.

**Files Modified:**
- `app.py` — stash routes
- `templates/index.html` — stash panel HTML + JS, explain button JS, `openGitCommitModal` stash reset, `createTerminalPane` selection hook
- `md/RECENT.md`

---

## [2026-10-08] - Git Case-Rename Detection and Fix

### Problem
On Windows, git defaults to `core.ignoreCase = true`. When you rename a folder by case only (e.g. `TOOLS` → `tools`), git silently ignores the change — it never appears in `git status`, so the rename never gets committed.

### What We Built
A warning banner that automatically appears at the top of the git modal when case-sensitivity issues are detected, with a one-click Fix Now button.

### Backend — `app.py`
Two new routes added after `suggest-commit`:

- **`GET /api/project/<project>/git/ignorecase-check`** — checks if `core.ignoreCase` is `true` for the repo; if so, scans the index with `git ls-files` and compares each path component against the actual filesystem to detect case-only mismatches. Returns `{ ignorecase, renames: [{old, new}, ...] }`. Deduplicates to directory-level renames.
- **`POST /api/project/<project>/git/fix-case-renames`** — sets `core.ignoreCase false` via `git config`, then runs `git add -A` to re-index all files so case renames are picked up. Invalidates git status cache. Returns staged file count.

### Frontend — `templates/index.html`

**Banner HTML** (`id="git-case-rename-banner"`):
- Hidden by default, inserted right after the modal header.
- Yellow-accented (`#fbbf24`) warning style.
- Shows detected rename pairs, e.g. `TOOLS → tools`.
- Contains Fix Now button (`id="git-case-rename-fix-btn"`).

**JS — `checkGitCaseRenames()`:**
- Called on every git modal open, right after the modal becomes visible.
- Hides banner first, then fetches `/git/ignorecase-check` async.
- If `ignorecase=true` + renames detected: shows banner with rename list.
- If `ignorecase=true` but no renames yet: shows softer notice about case tracking being disabled.
- If `ignorecase=false`: stays hidden (all good).

**JS — `fixGitCaseRenames()`:**
- Called by the Fix Now button.
- Shows a spinning loader on the button while POSTing to `/git/fix-case-renames`.
- On success: shows green ✓ confirmation, hides banner after 1.5 s, then calls `openGitCommitModal()` to refresh the file list so newly staged renames appear.
- On error: shows red error message, re-enables button.

**Files Modified:**
- `app.py` — `api_git_ignorecase_check`, `api_git_fix_case_renames`
- `templates/index.html` — banner HTML, `checkGitCaseRenames()`, `fixGitCaseRenames()`, `openGitCommitModal()` call
- `md/RECENT.md`

---

## [2026-10-05] - Code Merger Integration

### What We Built
Integrated the Code Merger workflow directly into the terminal_tui status bar as a self-contained popover — no external tools, no coupling to the standalone `code_merger` app.

### Backend — `app.py`
Two new routes added after the existing `file-write` route:

- **`POST /api/project/<project>/file-overwrite`** — writes (creates or overwrites) any file inside the project with path traversal guard.
- **`POST /api/project/<project>/merge-apply`** — parses `@@FILE/@@MODE/@@END` blocks from an AI response and applies them. Supports `replace_file`, `replace_block` (exact + whitespace-tolerant fallback), `insert_after`, `delete_block`. Makes timestamped `.bak` backups by default. Returns per-file `ok`/`error` results with messages.

### Frontend — `templates/index.html`

**Status bar button:**
- Cyan `⇅` icon button (`id="code-merger-btn"`) added to `#subprocess-monitor` right-side div, right after the AI Copilot button.

**Popover (`id="code-merger-popover"`):**
- Two-tab layout: PREP and MERGE.
- Header shows active project name.
- Registered in `closeAllStatusPopovers()`.

**PREP tab:**
- Recursively fetches all project files (skipping known junk dirs via `CM_SKIP_DIRS` set).
- Exclude panel (`⊘ Exclude` button) — collapsible, orange-accented:
  - Accepts `folder/`, `*.ext`, or substring patterns.
  - Pre-loaded with sensible defaults (`node_modules/`, `*.pyc`, `*.log`, `*.bak`, `*.lock`, etc.).
  - Pattern tags with `×` to remove; removal immediately re-filters the list.
  - File count header shows `⊘ N excluded` indicator (clickable).
- All / None checkboxes; text/code files auto-checked.
- Task textarea for AI instructions.
- Generate Prompt builds format guide + task + file contents block.
- Copy to clipboard with visual confirmation.
- Prompt preview with char count.

**MERGE tab:**
- Paste AI response textarea.
- `.bak backups` toggle (on by default).
- Parse — previews changes without writing.
- Apply Changes — POSTs to `merge-apply`, renders per-file `✅`/`❌` rows with error messages.

**Files Modified:**
- `app.py` — `api_project_file_overwrite`, `api_project_merge_apply`
- `templates/index.html` — button, popover HTML, all JS functions
- `md/FEATURES.md`
- `md/RECENT.md`

---

## [2026-10-04] - Remove Quote-Wrapping from Pasted Image Paths

### Problem
All four image paste code paths (pane-level capture handler, document-level paste handler, drag-drop handler, screenshot file select) wrapped the returned path in double quotes: `` `"${result.path}"` ``. This caused AI CLI tools (Kiro, Gemini, Codex) to receive literal `"` characters as part of the path string, e.g. `"C:/Users/nahid/AppData/Local/Temp/screenshot_temp/pasted_image_20261004_230001.png"`.

### Fix
Removed all quote-wrapping — paths are now sent as-is (`result.path`). The temp folder filenames never contain spaces, so shell quoting was never necessary. AI tools handle raw paths directly without shell quoting.

**Files Modified:**
- `templates/index.html` — pane capture handler, document paste handler, `uploadDroppedImage()`, `handleScreenshotFileSelect()`

---

## [2026-10-04] - Fix Image Paste Broken by Terminal Paste Refactor

### Root Cause
The 2026-09-23 "Prevent Duplicate Terminal Paste" refactor added a capture-phase `paste` listener on each `paneDiv`. This listener called `e.stopPropagation()` for text paste — but xterm.js itself also calls `stopPropagation()` internally on its textarea's paste event. The result: when a terminal pane was focused, the `document`-level image-paste handler (`document.addEventListener('paste', ...)`) never fired because the event was consumed by xterm.js before it could bubble to the document.

### Fix
Moved the image-paste detection logic into the pane-level **capture-phase** handler (which fires before xterm.js). When the clipboard contains an image type:
1. `preventDefault()` and `stopPropagation()` are called immediately.
2. The image is uploaded to `/api/session/${activeProject}/paste-image`.
3. The returned path is sent to the active terminal via `sendTerminalPasteText(pathToSend)` (uses `paneTerm.paste()`, targeting the correct pane directly).

Text paste behavior is unchanged. The global `document` paste handler remains as a fallback for non-terminal contexts (e.g., if paste happens while no pane is focused).

**Files Modified:**
- `templates/index.html` — pane-level paste listener
- `md/RECENT.md`

---

## [2026-10-03] - AI Suggest Commit Message + Model Tester Auto-Hide & Speed

### AI Suggest Commit Message Button (git modal)
- Added `✨` icon button in the git modal commit message label row (top-right of the textarea)
- Added independent Gemini model `<select>` dropdown to the left of the button — separate from the AI copilot model selector
- Dropdown populated from `DYNAMIC_AI_MODELS['gemini']` (same live list as AI copilot); falls back to 5 hardcoded models if not yet loaded
- Always fires a background fetch to Gemini models API on git modal open to keep list fresh
- Respects the hidden-models list — models toggled hidden in AI copilot are excluded from the dropdown
- Selection persisted to `localStorage['git-ai-commit-model']`; defaults to AI copilot's last selected Gemini model
- Backend route `POST /api/project/<project>/git/suggest-commit` in `app.py`:
  - Runs `git diff --staged` first, falls back to `git diff`, then `git status --short`
  - Truncates diff to 12,000 chars to stay within token limits
  - Calls Gemini REST API directly with a conventional commits prompt
  - Returns `{"suggestion": "..."}` or `{"error": "..."}`
- Button shows spinning SVG while loading, fills textarea on success, shows green status tick
- `populateGitAIModelDropdown()` also hooked into `fetchDynamicModels` completion so git modal dropdown updates live when AI copilot fetches models

### Model Tester — Auto-hide Failed Models
- After each failed model test (HTTP error or network exception), automatically toggles that model to hidden via `_toggleTesterModelVisibility()`
- Skips models already hidden (no double-toggle)
- Shows count at end: `· N failed model(s) auto-hidden` appended to status line

### Model Tester — Auto-save Speed from Elapsed Time
- After each successful model test, classifies response time and saves to `ai-model-speeds`:
  - < 3 s → **Fast**
  - 3–8 s → **Medium**
  - ≥ 8 s → **Slow**
- Speed select on the card reflects real measured speed immediately after test
- `syncAIModelDropdown()` called after batch completes to update speed tags in AI copilot dropdown

**Files Modified:**
- `app.py` — added `POST /api/project/<project>/git/suggest-commit` route
- `templates/index.html` — git modal HTML, `populateGitAIModelDropdown()`, `suggestGitCommitMessage()`, `runModelBatchTest()` auto-hide + auto-speed logic, `fetchDynamicModels` hook, `@keyframes spin` CSS
- `md/FEATURES.md`
- `md/RECENT.md`

---

## [2026-10-02] - Fix Git Status Stale After Commit
**What We Accomplished:**
- After committing, the git status badge in the status bar kept showing the old "dirty" state for several seconds (up to the 30-second cache window).
- Root cause: the git status cache was never invalidated after a successful commit, so `updateStatsMonitor()` (called immediately after commit) returned the stale cached result.
- Added `invalidate_git_status_cache(path)` helper and called it in `api_git_commit` right after a successful `git commit`. The next stats poll now runs a fresh scan and returns the clean state immediately.

**Files Modified:**
- `app.py`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---


## [2026-10-01] - Preserve Multiline Paste Semantics in Terminal
**What We Accomplished:**
- Routed clipboard text through xterm.js `Terminal.paste()` instead of writing raw text directly to the PTY.
- Retained the existing Ctrl+V, Shift+Insert, image-paste, and duplicate-paste handling while allowing xterm.js to apply paste transformations.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`

---

## [2026-09-26] - Duplicate Workspace into Numbered Copy
**What We Accomplished:**
- Added an active-workspace duplicate button that creates the next available `-2`, `-3`, … sibling copy.
- Copies files while excluding `.git`, virtual environments, dependency folders, caches, and common build output.
- Carries over category, theme, and bookmarks, starts with a fresh terminal layout, and switches to the copy.

**Files Modified:**
- `app.py`
- `templates/index.html`
- `md/FEATURES.md`
- `md/ARCHITECTURE.md`
- `md/UI_UX.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-25] - Make Git Monitor Path Matching Case-Insensitive
**What We Accomplished:**
- Made workspace Git status, diff counts, and changed-file listing match project pathspecs without depending on directory-name casing.
- Covered the `Testing` to `testing` path case for the `mypygui` workspace.

**Files Modified:**
- `app.py`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-24] - Add Bookmark Command Colors
**What We Accomplished:**
- Added an optional color picker to the bookmark edit/add dialog.
- Kept the controls on one line and added direct hex input such as `#ff55ff`.
- Persisted validated six-digit hex colors with bookmark records.
- Applied custom colors to bookmark display names while retaining the default theme color when disabled.

**Files Modified:**
- `app.py`
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-24] - Allow Dragging Global Bookmarks
**What We Accomplished:**
- Added drag handles to global bookmarks in the merged bookmark list.
- Added a persisted merged display order so global and local bookmarks can be dragged across workspace boundaries.
- Kept each bookmark's source workspace and ownership unchanged.

**Files Modified:**
- `templates/index.html`
- `app.py`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-24] - Default Terminal Tabs With Plus Button
**What We Accomplished:**
- Made the tabbed terminal layout the default, including the single-terminal state.
- Added a `+` tab that opens another terminal tab through the existing tabbed split flow.
- Normalized old one-pane `split-right` layouts so they show the tab bar.

**Files Modified:**
- `templates/index.html`
- `md/FEATURES.md`
- `md/UI_UX.md`
- `md/ARCHITECTURE.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-24] - Stop Duplicate Ctrl+V Paste
**What We Accomplished:**
- Routed Ctrl+V terminal paste through the browser paste event with a delayed plain-text fallback.
- Added a short same-text dedupe guard shared by Ctrl+V, fallback, and Shift+Insert paste paths.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-22] - Add Restart Menu and F5 Page Refresh
**What We Accomplished:**
- Changed the global restart icon to open separate “Restart app” and “Refresh page” actions.
- Added a global F5 keyboard handler that refreshes the current page.
- Kept the existing session reset and backend restart flow unchanged.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-24] - Fix Text Paste in AI CLI Terminals
**What We Accomplished:**
- Prevented Ctrl+V from reaching AI CLI tools as their image-paste shortcut.
- Restored single plain-text clipboard insertion through the frontend PTY handler.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-23] - Document Clipboard and Refresh Behavior
**What We Accomplished:**
- Documented the single-event terminal paste path that prevents duplicate Ctrl+V insertion.
- Documented Shift+Insert paste and the larger server/xterm scrollback limits used after refresh.

**Files Modified:**
- `md/FEATURES.md`
- `md/ARCHITECTURE.md`
- `md/UI_UX.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-23] - Prevent Duplicate Terminal Paste
**What We Accomplished:**
- Routed Ctrl+V through a single capture-phase paste handler before xterm.js.
- Kept Shift+Insert clipboard support and prevented duplicate terminal input.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-23] - Preserve More Terminal Output Across Refresh
**What We Accomplished:**
- Increased server-side PTY history retention from 100,000 to 500,000 characters.
- Increased xterm.js scrollback to 20,000 rows so long AI/tool transcripts remain available after browser refresh.

**Files Modified:**
- `app.py`
- `templates/index.html`
- `md/ARCHITECTURE.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-23] - Fix Quick Open Category Tag Alignment
**What We Accomplished:**
- Fixed F1 palette category tags so they stay beside project names consistently.
- Kept `⌘ 1–9` shortcut labels aligned to the right without affecting tag placement.

**Files Modified:**
- `templates/index.html`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-23] - Refresh Documentation for F1 Palette
**What We Accomplished:**
- Updated feature, UI/UX, and problem/fix documentation to describe the reference-style F1 command palette.
- Documented project shortcut selection and the compact search/back/result/footer layout.

**Files Modified:**
- `md/FEATURES.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/UI_UX.md`
- `md/RECENT.md`

---

## [2026-09-22] - Match F1 Palette to Quick-Open Reference
**What We Accomplished:**
- Restyled the F1 palette as a compact centered command panel with a dark rounded surface, search/back row, grouped results, and keyboard footer.
- Added compact project rows, shortcut labels, project/command switching, and Ctrl/Cmd+number project selection.

**Files Modified:**
- `templates/index.html`
- `md/UI_UX.md`
- `md/RECENT.md`

---

## [2026-09-22] - Synchronize Keyboard and Quick Open Documentation
**What We Accomplished:**
- Documented F1 Quick Open, F5 refresh, terminal copy/paste behavior, and terminal-focus capture handling.
- Updated architecture, UI/UX, AI context, feature, problem/fix, and recent-session documentation.

**Files Modified:**
- `md/ARCHITECTURE.md`
- `md/UI_UX.md`
- `md/AI_CONTEXT.md`
- `md/FEATURES.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-09-22] - Fix Terminal-Focused Shortcuts and Clipboard Paste
**What We Accomplished:**
- Captured F1 and F5 before xterm.js so the Quick Open palette and page refresh work with terminal focus.
- Added Ctrl+C copy for selected terminal text while preserving Ctrl+C interrupt behavior with no selection.
- Added Ctrl+V and Shift+Insert clipboard paste into the active terminal pane.

**Files Modified:**
- `templates/index.html`
- `md/FEATURES.md`
- `md/PROBLEMS_AND_FIXES.md`
- `md/RECENT.md`

---

## [2026-08-31] - Remove Backend Health Check Auto-Close Feature
**What We Accomplished:**
- Identified a bug where pressing Ctrl+C in a workspace terminal pane (to cancel an AI agent or command) could accidentally close the browser tab.
- Root cause: `startBackendHealthCheck()` polled `/api/projects` every second with an 800ms timeout and only needed 2 consecutive failures to trigger the auto-close. A brief Flask event loop spike from PTY/subprocess cleanup was enough to fire false positives.
- Removed `showConnectionLostOverlay()` and `startBackendHealthCheck()` functions entirely.
- Removed the `startBackendHealthCheck()` call from `window.onload`.
- The tab will no longer auto-close when the server stops or restarts — users must close it manually.

**Files Modified:**
- `templates/index.html` — removed both functions and the `window.onload` call

---

## [2026-07-03] - Git Integration & Mobile Controls Overhaul
**What We Accomplished:**
- Changed `git add .` to `git add -A` to handle moved files
- Added collapsible past commits section (last 10 commits)
- Added commit rename (amend HEAD only)
- Added checkout for time-travel to past commits with detached HEAD warning
- Added discard all changes (`git restore` + `git clean`)
- Added mobile ESC, Ctrl+C, ← → buttons
- Added custom button shortcuts per project (+ button → modal)
- UI polish: compact git modal, single-line commit rows, chevron toggle

**Files Modified:**
- `app.py` — git routes, session stats
- `templates/index.html` — git modal UI, mobile controls

---

## [2026-07-06 ~14:00] - Mobile Input Tray & Status Bar Updates
**What We Accomplished:**
- Implemented persistent mobile input tray for Gboard spacebar-slide cursor control
- Text is inserted into terminal without auto-enter (user explicitly sends Enter when ready)
- Updated status bar icons: CPU/RAM use SVG icons instead of text labels
- RAM displayed as integer only (no "MB" suffix)
- Status bar button styling with `.sbicon-btn` class

**Files Modified:**
- `templates/index.html` — mobile input tray, status bar icons

---

## [2026-07-06 ~15:00] - Debug Script Runner → Explorer Run Integration
**What We Accomplished:**
- Originally added a Debug Script Runner modal with custom dropdown for script selection
- User didn't like the dropdown UI — replaced with Quick Select pills
- User wanted it integrated into the File Explorer instead of a separate button
- **Final implementation:** Removed standalone Run Debug Script button from toolbar
- Added ▶ (play) icon on each file in the File Explorer (shows on hover, before the 👁 eye icon)
- Clicking play opens a card-style modal (like split-select-modal) with 3 options:
  - **PowerShell** — wraps with `-EncodedCommand` + error pause
  - **Command Prompt** — wraps with `cmd /c "... || pause"`
  - **Raw Execution** — sends directly to new tab
- All run in a new tab (`splitTerminal('tabs')`) to avoid interrupting agent CLIs
- Click-outside-to-close on the modal overlay

**Files Modified:**
- `templates/index.html` — explorer-run-modal HTML, JS functions
- `app.py` — no backend changes for this feature

**Known Issues:**
- PowerShell `-EncodedCommand` is needed because wrapping `$?` in a command string causes parser errors

---

## [2026-07-06 ~15:35] - File Explorer Delete, Paste & Folder Actions
**What We Accomplished:**
- Added 🗑 (trash) delete button in file explorer — appears on hover after the eye icon
- Delete button now shows for **both files and folders** (originally files-only)
- Added `POST /api/project/<project>/file-delete` backend endpoint (handles files + recursive folder delete via `shutil.rmtree`)
- Fixed false "Error deleting file" alert — was caused by calling non-existent `refreshFileTree()` instead of `loadExplorerRoot()`
- Added "Paste Files" button at bottom of explorer panel
- Paste uses PowerShell `[System.Windows.Forms.Clipboard]::GetFileDropList()` to read copied files from Windows clipboard
- Backend `POST /api/project/<project>/paste-clipboard` copies files/folders into project root via `shutil.copy2`/`copytree`
- Added `POST /api/project/<project>/file-write` endpoint for creating files with content

**Files Modified:**
- `app.py` — `file-delete`, `file-write`, `paste-clipboard` routes
- `templates/index.html` — explorer action buttons, paste bar, JS functions

---

## [2026-07-06 ~15:56] - Documentation Restructure
**What We Accomplished:**
- Created proper `md/` documentation folder per project template guide
- Created `md/AI_CONTEXT.md` — stable project brief for AI handoff
- Created `md/FEATURES.md` — all feature specifications with status
- Created `md/UI_UX.md` — design system, color palette, component patterns
- Created `md/RECENT.md` — this development session log
- Created `md/PROBLEMS_AND_FIXES.md` — bug tracking
- Created `dev.md` — main development guide linking to all docs
- Renamed `PROJECT.md` → `md/ARCHITECTURE.md` as the detailed architecture reference

*Next session: Consider adding keyboard shortcuts doc, further UI polish*

---

## [2026-07-08] - Mobile Overlay Bug Fix, Multiple Screenshot Upload & Config Consolidation
**What We Accomplished:**
- Identified and fixed mobile layout rendering bug where the top header and bottom status bar disappeared or were covered by a black/blurry layer.
- Root Cause: Multiple hidden `.modal-overlay` elements with high z-index (3000) and `backdrop-filter: blur(8px)` remained in the layout (`display: flex`) and triggered mobile GPU rendering/compositing bugs, rendering them opaque.
- Solution: Updated `.modal-overlay` CSS to use `visibility: hidden;` and transitioned it along with `opacity` to completely exclude inactive modals from the rendering tree.
- Resolved screenshot upload limitation where only one image could be selected/uploaded at a time.
- Added `multiple` attribute to `screenshot-file-input` and updated JS handler to upload files concurrently using `Promise.all` and join the resulting paths with spaces.
- Consolidated six individual JSON configuration files (`projects.json`, `extension_icons.json`, `subcommands.json`, `starred_ports.json`, `custom_buttons.json`, `snippets.json`) into a single unified configuration file `tui_config.json`.
- Implemented backward-compatible startup migration logic in the backend to merge existing JSON configurations into `tui_config.json`.
- Relocated the unified `tui_config.json` configuration file and the `Project_data` workspace folder to the local main project directory.
- Added `tui_config.json` to `.gitignore` to prevent tracking local configurations in git (note: `Project_data` was already ignored).
- Updated migration logic to check for both the database backup unified configuration or the original six JSON files to perform a seamless transition.
- Implemented copy-on-init migration for `Project_data` workspaces to seamlessly transfer existing profiles and histories to the local project root.
- Added thread-safe, in-memory caching for the unified configuration values to minimize disk reads and optimize TUI responsiveness.
- Updated documentation (`md/PROBLEMS_AND_FIXES.md` and `md/RECENT.md`).

**Files Modified:**
- `templates/index.html` — updated modal-overlay transition/visibility and added multiple screenshot upload support
- `app.py` — refactored config paths, helpers, Project_data location, and endpoints to use local project root
- `.gitignore` — added tui_config.json to ignored files
- `md/PROBLEMS_AND_FIXES.md` — logged bugs and solutions
- `md/RECENT.md` — logged development session

---

## [2026-07-09] - Prevent Redundant Config Saves & Relocate System Prompts to Config File
**What We Accomplished:**
- Prevented `tui_config.json` from showing as modified in Git when working on the project without changing settings.
- Added a layout validation check in `saveTerminalLayoutState` in `templates/index.html` to avoid POSTing layout changes if the active project's layout is identical to the current configuration.
- Updated `set_config_val` in `app.py` to compare new configurations with the cached values (`_CONFIG_CACHE`), skipping disk I/O when configuration contents are unchanged.
- Untracked `tui_config.json` globally in Git using `git rm --cached` so that local updates are completely ignored by Git while retaining the local configuration file.
- Relocated AI system prompts, the active system prompt ID selection, and system prompt button styles from browser `localStorage` to the consolidated `tui_config.json` configuration file.
- Created GET/POST backend endpoints in `app.py` (`/api/system-prompts`, `/api/active-system-prompt-id`, and `/api/system-prompt-btn-style`) to read and write these settings.
- Updated the frontend JavaScript in `templates/index.html` to fetch configuration state from the server on page load and maintain the state in memory, with auto-migration from `localStorage` to `tui_config.json` if the server config is empty.

**Files Modified:**
- `templates/index.html` — updated `saveTerminalLayoutState()`, prompt storage helpers, dropdown population, and Copilot submission logic
- `app.py` — updated `set_config_val()` and added prompt config API endpoints
- `md/PROBLEMS_AND_FIXES.md` — documented problem and fix details
- `md/RECENT.md` — updated recent development logs

# [2026-09-30] - Keep Terminal Tabs Session-Only
- Stopped writing terminal layout and pane IDs to workspace JSON.
- Workspace startup now always creates one default terminal tab, avoiding restoration of empty tabs after an app restart.
- Updated architecture and feature documentation to describe session-only tabs.
# [2026-09-30] - Notify When a Background Tab Finishes a Command
- Added a hidden PowerShell prompt marker and use it to detect command completion in terminal output.
- Show an amber indicator on unfocused terminal tabs after command completion; selecting the tab clears it.
- Filter the marker from terminal display output.

# [2026-09-30] - Restore Terminal Tabs After Browser Refresh
- Save workspace pane IDs and the selected pane in browser `localStorage`, not workspace JSON.
- Reconnect to the same sessions after a browser refresh and clear the saved state from Reset All Sessions.
- Play a brief notification sound when an unfocused tab first receives its completion indicator.

# [2026-10-01] - Stop Closed Pane Processes and Throttle Git Status
- Cache and coalesce Git status scans to reduce repeated Git process creation.
- Closing a tab now removes its PTY session and child process tree; bound process termination and avoid holding the session registry lock during cleanup.

## [2026-10-12] - Restore Workspace Folder to a Past Commit
- Added a per-commit restore action alongside checkout in the Git modal.
- Restores only the configured workspace subtree to the selected commit, stages the snapshot, removes untracked files there, and keeps ignored files and paths outside the workspace.
- Added a confirmation that describes overwritten and removed files.

## [2026-10-12] - Add Setting to Hide Git Commit Hashes
- Added a Global Settings option to show or hide the hash column in the Git modal's past-commits list.
- Persisted the preference in browser local storage and apply it immediately to the rendered list.

## [2026-10-12] - Compact Past Commit Times
- Changed the Git modal's past-commit time column to compact relative units such as `35s`, `15h`, and `11d`, without the trailing “ago”.

## [2026-10-12] - Highlight Current Commit and Preview Folder Changes
- Marked repository HEAD in the past-commits list, adding it when HEAD has no direct changes in the active workspace folder.
- Added a per-commit preview action that compares the selected snapshot with current HEAD, scoped to the workspace folder.
- Scoped the Git diff API's file, stat, and patch output to the active workspace folder.

## [2026-10-12] - Update Git History Limits
- Replaced the graph/commit limit options with 25, 50, 75, 100, 150, 300, 500, and 1000.
- Set 50 as the default and migrate unsupported previously saved values to it.

## [2026-10-11] - Save Per-Workspace Git Remotes and Restore Missing Projects
- Added a Git remote field to workspace customization and persisted it with workspace config.
- Added a workspace Git action that clones into a missing configured path or fetches the saved origin when the repository exists.
- Added a Restore from Git action to the missing-folder dialog and documented the new endpoint and behavior.
- Prevent overlapping stats polls and stale workspace restores from overwriting the active workspace.

## [2026-11-01] - Cross-Device Terminal Tab Syncing, Single-Line Layout & Desktop Viewport Fix

- **Cross-Device Tab Sync**: Terminal tabs and active tab state are now automatically synchronized with the backend server (`tui_config.json`), ensuring tabs opened on your PC are immediately visible when logging in from your phone or another device.
- Ensured the conversation rename modal control row stays on a single line (`flex-wrap: nowrap` and `flex: none` on controls).
- Removed the "Suggested with <model>" success text from the title suggestion modal.
- Added a `'tiny'` token range for sessions with fewer than 500 estimated tokens rendered in a muted gray palette (`#94a3b8`).
- Restricted the mobile visualViewport resize fix to mobile widths (`<= 768px`) so desktop PC layouts never shift or shrink when resizing the window or switching viewports.

**Files Modified:** `app.py`, `templates/index.html`, `md/RECENT.md`

## [2026-11-01] - Make Workspace Tab Double-Click Reliable

- Replaced the native `dblclick` dependency with shared click tracking, so selecting an inactive workspace cannot rebuild the tab element before a double-click is recognized.
- Single-click switches after a 550 ms window; double-click silently stops the workspace session.
- Added stable `data-testid="workspace-tab"` and project name attributes to workspace chips.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-11-01] - Fix Terminal Pane Squished to 1/3 Width in Tabbed Layout

- The active terminal pane in split-tabs mode was set to `display: block` inside `updateTerminalTabs()`, which broke the flex layout and caused xterm.js to measure the wrong dimensions.
- Fixed by setting `display = ''` (clearing inline style) for the active pane so the CSS `flex: 1` rule takes over and fills the full remaining height/width correctly.
- Hidden (inactive) tabs remain `display: none` as before.

**Files Modified:** `templates/index.html`

## [2026-12-18] - Compact Codex Usage Comparison Modal
- Reduced the comparison table's row and header padding and tightened the modal's content spacing.
- Increased the modal's maximum height from 84vh to 92vh so more account profiles fit in the available screen space.
- Kept the table scrollable for profile lists that still exceed the viewport.

**Files Modified:** `templates/index.html`, `md/RECENT.md`

## [2026-12-18] - Copy Codex Profile Path from Usage Comparison
- Added a copy icon beside each account name/email in the Codex usage comparison table.
- Clicking the icon copies that profile's Codex home path.

**Files Modified:** `templates/index.html`, `md/RECENT.md`
## [2026-12-26] - Keep Chat File Paste Out of the Terminal
- Prevented the global terminal image-paste handler from processing paste events inside the chat panel.
- Pasted files and images in chat now stay with the chat attachment flow instead of sending a `screenshot_temp` path to the active terminal.
- Documented the root cause and fix in `md/PROBLEMS_AND_FIXES.md`.


## [2026-12-26] - Add Default Provider and Model Selection for New Chats
- Added configurable default provider and model in Settings → Chat Providers for new chat sessions.
- Added toggle option "Inherit model from active chat" that controls new chat behavior:
  - When enabled (default): New chats use the same model as the currently active conversation (previous behavior).
  - When disabled: New chats automatically use the first available model from the configured default provider.
- When the inherit toggle is disabled, the provider and model dropdowns become active and determine which AI provider and model is used for new chats.
- The provider/model dropdowns are visually disabled (dimmed and unclickable) when "Inherit model from active chat" is enabled.
- Added `default_provider`, `default_model`, and `inherit_model_from_active_chat` fields in `chat_config.json`.
- Updated `_create_chat()` in `chat_backend.py` to intelligently select a model based on the configured provider when no explicit model is provided.
- Frontend conditionally passes model to backend based on inherit setting: passes active chat's model when inherit is enabled, passes nothing when disabled (backend uses provider default).
- Added `updateDefaultProviderUIState()` to toggle provider/model dropdown availability based on inherit checkbox state.

**Files Modified:** `chat_backend.py`, `chat_config.json`, `static/chat.js`, `templates/index.html`, `md/FEATURES.md`, `md/RECENT.md`.

## [2026-12-27] - Add Per-Turn Workspace Checkpoints to Chat
- Capture bounded workspace file manifests and content-addressed blobs around chat turns, then attach changed-file summaries to assistant messages.
- Added per-turn diff review and restore-to-before/after endpoints, including safe handling for added, removed, binary, and skipped files.

## [2026-12-27] - Add Settled Thread Archive and Restore
- Added per-project settled thread storage with a lazy-loaded Settled drawer and settled-thread counts.
- Added actions to settle and restore threads while preserving thread metadata; prevent settling while a response is active and support opening or deleting settled threads.

## [2026-12-27] - Open Project Chat Folder
- Added a chat toolbar action and backend route to open the active project's chat storage folder in the system file manager, selecting the active thread JSON when available.

## [2026-12-27] - Add Chat Thread Trash and Restore
- Changed thread deletion to move conversations into a per-project Trash drawer, with lazy loading and a trash count.
- Added restore, permanent deletion, and empty-trash actions for trashed conversations.

## [2026-12-27] - List Active Chat Runs Across Workspaces
- Added an API endpoint that reports active chat runs across projects, including run status, provider/model, thread identity, and pending approval count.
- Sort runs waiting for approval first, then by start time; keep active run titles synchronized when a thread is renamed.

## [2026-12-27] - Track and Dismiss Finished Chat Runs
- Added finished-run tracking and controls to dismiss completed entries from the chat run UI.
- Queue agent polling so status refreshes are coordinated while active and finished runs remain visible until dismissed.

## [2026-12-27] - Deduplicate Recent Runs and Mark the Open Chat
- Deduplicate recent finished-run entries by project and chat, replacing the previous entry when the conversation runs again.
- Mark the currently open chat with a dot in the run list.


## [2026-12-27] - Debug Codex Chat Approval Mode Issue
- Added comprehensive logging to diagnose why Codex approval mode (Ask approval) may not be working as expected while other providers (Gemini, Pi, Kiro) work correctly.
- Logs now track: Codex startup with `access_mode` and `approval_policy` values, approval request reception with current `access_mode`, and which approval path is taken (auto-approve, auto-deny, or show UI).
- The approval flow logic was already correct: `access_mode == "full"` auto-approves, `access_mode == "read"` auto-denies, and `access_mode == "ask"` shows the approval UI.
- Logs will help identify if the issue is with access_mode not being passed correctly, or if Codex is behaving differently than expected.
**Files Modified:** `chat_backend.py`


## [2026-12-27] - Fix Codex Chat Approval Mode
- **Fixed:** Codex "Ask approval" mode now properly requests user confirmation before executing tools.
- **Root Cause:** The sandbox policy for "ask" mode was using `workspaceWrite` with pre-granted `writableRoots`, which allowed Codex to write files directly without asking. This made the `approvalPolicy: "on-request"` setting ineffective.
- **Solution:** Changed "ask" mode to use a `readOnly` sandbox policy, forcing Codex to request approval for any write operations or commands. The approval policy `on-request` now works as expected.
- **Mode Mapping:**
  - **Full access** → `approvalPolicy: "never"`, `sandboxPolicy: dangerFullAccess` (auto-approve everything)
  - **Ask approval** → `approvalPolicy: "on-request"`, `sandboxPolicy: readOnly` (must ask for all operations)
  - **Read-only** → `approvalPolicy: "never"`, `sandboxPolicy: readOnly` (deny all write operations)
**Files Modified:** `chat_backend.py`, `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`

## [2026-12-29] - Restore Integrated Chat After Restart
- Restored the deleted `static/chat.js` from the parent of commit `9ff73b2`; the template still contained the chat panel and script reference, but had lost the toggle and initialization logic.
- Documented the regression and root cause in `md/PROBLEMS_AND_FIXES.md`.
