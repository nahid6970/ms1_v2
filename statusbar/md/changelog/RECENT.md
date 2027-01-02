# Recent Development Log

## [2027-01-03] Add a Gemini CLI Live text-only setting
**What We Accomplished:** Added **Live models: text-only mode** to CLI Settings. The WebSocket server persists it as `cli_live_text_only` in `gemini_live_config.json` and starts Gemini CLI with `--live-text-only` only for selected models whose IDs begin with `live:`.

**Files Modified:** `gemini-live-app/server.js`, `gemini-live-app/src/main.jsx`, `Gemini_CLI/gemini_cli.py`, `md/core/FEATURES.md`, `md/core/AI_CONTEXT.md`, `md/changelog/RECENT.md`.

## [2027-01-01] Script monitor compact status and action controls
**What We Accomplished:** Replaced text status pills with compact green/red status dots and converted Run/Rerun, Kill, and Edit actions to tooltip-labeled SVG icon buttons. Fixed the status and actions column widths, centered the actions, removed table focus outlines, and kept the dialog's initial content-based size stable during status refreshes.

**Files Modified:** `statusbar/mypygui_qt.py`, `md/UI_UX.md`, `md/FEATURES.md`, `md/RECENT.md`.

**Notes:** The Kill icon remains muted and disabled for stopped scripts. The status dot tooltip reports matching PIDs while running.

## [2027-01-01] Script monitor names and entry editor
**What We Accomplished:** Redesigned the monitored scripts panel with a running/stopped summary, clearer status pills, and columns for custom name, path, argument indicator, runner, and actions. Added an **Edit** dialog to change a script's display name, path, arguments, and runner, including a file picker and empty-path validation. Display names are stored in `script_names` and shown in status-bar summaries; the arguments column uses an icon with a tooltip for the saved values. Updated the Run All Stopped path to use the stored arguments.

**Files Modified:** `mypygui_qt.py`, `mypygui_config.json`, `md/FEATURES.md`, `md/AI_CONTEXT.md`, `md/UI_UX.md`, `md/RECENT.md`.

**Notes:** Existing entries without custom names continue to display their script path/arguments. Editing a path moves its name, arguments, and runner settings to the new path key.

## [2027-01-01] Script monitor process IDs and Kill action
**What We Accomplished:** Extended script process matching to return matching PIDs, preserving target and configured-argument matching. The monitor now shows **Run/Rerun** and **Kill** controls together; Kill is enabled only for running matches and targets the matching PIDs. It sends terminate first, waits briefly, then force-kills any processes that remain, and refreshes the table afterward.

**Files Modified:** `statusbar/mypygui_qt.py`.

**Notes:** The Kill action applies to every process matched for that script and its configured arguments. Process enumeration still skips processes that disappear or deny access.

## [2027-01-01] Gemini Live mini-mode sizing and composer polish
**What We Accomplished:** Increased the mini window default size to `400×92px`, set a `340×88px` minimum, and changed automatic height limits to `88–260px`. Refined compact-mode spacing and control sizing, retained internal scrolling for long drafts, and changed the mini composer prompt to `Ask <model>…` with a trailing `(Tools)` suffix removed.

**Files Modified:** `gemini-live-app/electron/main.cjs`, `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/UI_UX.md`, `md/AI_CONTEXT.md`, `md/FEATURES.md`.

**Build:** Not run for these changes. Close `Gemini Live.exe` and run `npm run build:app` in `gemini-live-app/` to package the update.

## [2026-12-24] Komorebi Window Rules (auto-resize & workspace-move) in statusbar Layout menu
**What We Accomplished:** Added event-driven auto-resize and auto-move rule support to `KomorebiWidget` in `mypygui_qt.py`. The Layout menu now includes a global **Auto Window Rules** toggle and a **Window Rules...** dialog (`_KomorebiAutoResizeDialog`) with per-rule enable checkboxes, **Title**/**Exe**/**Class** matching (`Contains`, `Equals`, `StartsWith`, `EndsWith`, `Regex`), optional target **WORKSPACE** + **Follow** (`move-to-named-workspace` / `send-to-named-workspace`), **Pick Window...** capture, and **Save Current Layout** (`komorebic save-resize` to `komorebi_resizes/`). Incoming Komorebi event-pipe snapshots run `_komorebi_check_auto_resize()` to move matching focused windows and trigger `komorebic load-resize <file>` (or `quick-load-resize`) once per workspace match with a 1.5s debounce.

**Files Modified:** `mypygui_qt.py`, `md/FEATURES.md`, `md/AI_CONTEXT.md`, `md/RECENT.md`.

## [2026-12-24] Script monitor arguments and Python console handling
**What We Accomplished:** Added an **Arguments** field to each monitored script so the monitor can save and pass command-line options when launching scripts, including through **Run all stopped**. Process detection now checks configured arguments as well as the script target, and the status display includes configured arguments. Added the Gemini CLI proxy script to the monitor configuration. Windows Python launches use a new console for visible runners, while `pythonw` uses no console; direct Python runners bypass the shell to apply those settings correctly.

**Files Modified:** `statusbar/mypygui_qt.py`, `statusbar/mypygui_config.json`.

## [2026-12-23] Reliable visible build terminal
**What We Accomplished:** Fixed the **Build Gemini Live** Settings action to open one visible Command Prompt directly and run `npm run build:app` after Gemini Live exits. Removed Windows Terminal command parsing and temporary script path failures; the Command Prompt remains open after the build so its output can be reviewed. Closed the stale terminal/cmd processes left by earlier launcher attempts.

**Files Modified:** `gemini-live-app/electron/main.cjs`, `md/AI_CONTEXT.md`, `md/UI_UX.md`.

**Build:** Rebuilt successfully with `npm run build:app`.

## [2026-12-23] One-click Gemini Live desktop build
**What We Accomplished:** Added **Build desktop app** to the top of Gemini Live Settings. Clicking it closes Gemini Live, opens PowerShell in the `gemini-live-app` project directory, waits for the app process to exit, then runs `npm run build:app`.

**Files Modified:** `gemini-live-app/electron/main.cjs`, `electron/preload.cjs`, `src/main.jsx`, `src/style.css`, `md/AI_CONTEXT.md`, `md/UI_UX.md`.

**Build:** Not run. The new Settings action runs it after the app closes.

## [2026-12-18] Gemini Live desktop app and project docs
**What We Accomplished:** Electron-packaged Vite/React app; local Gemini bridge; MyPyGUI launcher; mic/transcript/audio UI; frameless window; custom controls; frequency-reactive mic indicator; reusable project docs.

**Files Modified:** `mypygui_qt.py`, `.gitignore`, `gemini-live-app/`, `md/`, root `recent.md`.

**Known Issues:** Verify Live API, model access, microphone, and playback on target device after audio changes.

*Next: Keep docs aligned with implementation; rebuild app after source changes.*

## [2026-12-19] Text mode, model selection, and Markdown
**What We Accomplished:** Added a Voice/Text switch. Text mode keeps Gemini Live speech transcription and uses the selected text model for written answers. Added text-model choices and Markdown rendering for formatted responses, tables, and separators.

**Files Modified:** `gemini-live-app/src/main.jsx`, `src/Markdown.jsx`, `src/style.css`, `server.js`, local config, and `md/FEATURES.md` / `md/AI_CONTEXT.md`.

**Build:** Run `npm run build:app` from `gemini-live-app/`; output is under `release/win-unpacked/`.


## [2026-12-19] Gemini CLI mode
**What We Accomplished:** Added a CLI mode that sends typed messages and Gemini Live transcripts through the local Gemini CLI failover proxy. Proxy settings are stored in the ignored local config.

**Files Modified:** `gemini-live-app/src/main.jsx`, `server.js`, `gemini_live_config.json`, and feature/context/UI docs.

**Build:** From `gemini-live-app/`, run `npm run build:app` after closing the packaged app.


## [2026-12-19] CLI continuity, tools, controls, and Live model selection
**What We Accomplished:** Added full CLI tool-loop execution from CLI mode, persistent CLI transcript continuation, separate Text/CLI/Live model selectors, project-folder selection, CLI notification and memory flags, visible CLI activity/errors, app-managed system-status/time tools, raw Markdown responses, mode persistence, and three microphone modes. Added UTF-8 output for Unicode CLI responses.

**Files Modified:** `gemini-live-app/src/`, `server.js`, `electron/main.cjs`, `electron/preload.cjs`, local ignored config, and `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py`.

**Build:** `npm run build:app` from `gemini-live-app/`; successful builds output `release/win-unpacked/`.

## [2026-12-19] Markdown rendering, spacing, and UTF-8 UI fixes
**What We Accomplished:** Resolved literal `<br>` / `` `<br>` `` rendering in tables and lists via a `remarkBrTags` AST plugin (keeping raw HTML disabled and fenced code blocks untouched). Fixed excessive Markdown vertical spacing by resetting `white-space: normal` on `.markdown-content` and tuning compact margins (`h1`–`h6` at `18px 0 6px`, tables at `10px 0`, `p`/`ul`/`ol` at `0 0 6px`, `li` at `2px 0`). Fixed 12 mojibake UTF-8 strings in `src/main.jsx` (`✳`, `…`, `·`, `−`, `✓`).

**Files Modified:** `gemini-live-app/src/Markdown.jsx`, `gemini-live-app/src/style.css`, `gemini-live-app/src/main.jsx`, `md/gemini-live-markdown-rendering-issue.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`.

**Build:** Rebuilt successfully with `npm run build:app` to `release/win-unpacked/Gemini Live.exe`.

## [2026-12-19] Chat UX upgrades, Settings controls, and wake-word fix
**What We Accomplished:** Wired `.md-table-wrap` horizontal scrolling for Markdown tables; added SVG copy-icon buttons on fenced code blocks and below assistant messages (`.message-footer`); added response generation duration badges (`ms`/`s`/`m s`), pulsing streaming dot, and inline Retry on error messages; added `#clear-chat-button` and `localStorage` chat history persistence (`gemini-chat-history`, max 100 messages); fixed smart auto-scroll for voice mode (re-arms on spoken user transcripts, uses `requestAnimationFrame` after reflow, `120px` threshold); added **Always on top** Electron IPC toggle and **Custom wake word** input; fixed wake-word gating (disarmed on launch/switch, Unicode-aware boundary regex); grouped all Settings checkboxes inside `#settings-toggles`.

**Files Modified:** `gemini-live-app/src/Markdown.jsx`, `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `gemini-live-app/electron/main.cjs`, `gemini-live-app/electron/preload.cjs`, `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`, `md/UI_UX.md`.

**Build:** Rebuilt successfully with `npm run build:app` to `release/win-unpacked/Gemini Live.exe`.

## [2026-12-19] Pinned loading status and CLI/Text auto-scroll fix
**What We Accomplished:** Moved `#tool-loading-status` out of the scrollable `#conversation-view` container to sit directly above the composer footer (`flex: none`, `role="status"`, `aria-live="polite"`) so it stays visible regardless of conversation length. Fixed CLI/Text auto-scroll by tracking `lastScrollTopRef` so tall non-streaming `textReply` insertions no longer falsely disable auto-scroll, splitting scroll into its own `useEffect([messages, toolStatus])`, and following up with double `requestAnimationFrame` + a `120ms` timer.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/RECENT.md`, `md/PROBLEMS_AND_FIXES.md`, `md/UI_UX.md`.

**Build:** Rebuilt successfully with `npm run build:app` to `release/win-unpacked/Gemini Live.exe`.

## [2026-12-19] Gemini CLI proxy usage tracking & integrations doc
**What We Accomplished:** Added thread-safe, atomic `record_proxy_model_usage()` inside `GeminiFailoverRouter` (`generate()` and `open_stream()`) so Pi AI agent requests via `--proxy` increment `model_usage_counts` in `model_prefs.json` alongside Gemini Live CLI mode. Documented how Gemini Live and Pi connect to `Gemini_CLI` and the impact of moving project folders in `C:\Users\nahid\delta\ms1\Gemini_CLI\INTEGRATIONS.md`.

**Files Modified:** `C:\Users\nahid\delta\ms1\Gemini_CLI\gemini_cli.py`, `C:\Users\nahid\delta\ms1\Gemini_CLI\INTEGRATIONS.md`, `C:\Users\nahid\delta\ms1\Gemini_CLI\recent.md`, `C:\Users\nahid\delta\ms1\Gemini_CLI\DOCUMENTATION_INDEX.md`, `md/RECENT.md`.

**Notes:** Restart any running `gemini_cli.py --proxy` process to pick up proxy usage tracking. No `Gemini Live.exe` rebuild required.

## [2026-12-20] Multi-conversation overflow menu and inline rename
**What We Accomplished:** Replaced the header trash/clear button (`#clear-chat-button`) with a Conversations overflow button (`#conversations-button`). Opening `#conversations-dialog` lets users start a new conversation (`#new-conversation-button`), switch between saved conversations, rename them inline (`Enter`/blur to save, `Escape` to cancel), and delete them. Persisted conversations in `localStorage` (`gemini-conversations`, `gemini-active-conversation-id`) with automatic migration from legacy `gemini-chat-history`.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/UI_UX.md`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/`; run `npm run build:app` (after closing `Gemini Live.exe`) to package.

## [2026-12-20] End wake word, pre-wake buffer, and scrollable Settings panel
**What We Accomplished:** Added a rolling pre-wake transcript buffer (`pendingTranscriptRef`) for **Wake** mode so forgotten wake words can be recovered with a separate **End wake word**. Added Settings controls for **End wake word (optional)** (`#end-wake-word-input`, `gemini-end-wake-word`), **Pre-wake buffer (seconds)** (`#wake-buffer-seconds-input`, default `60`, range `5`–`300`, `gemini-wake-buffer-seconds`), and **Send end wake word to input field** (`#end-wake-to-input-toggle`, `gemini-end-wake-to-input`) to place recovered speech in `#message-input` for editing instead of auto-sending. Hidden default number input spinner arrows on `#wake-buffer-seconds-input` and made the Settings panel (`.font-picker`) scrollable (`max-height: calc(100vh - 68px); overflow-y: auto;`) with thin dark scrollbars.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/RECENT.md`, `md/FEATURES.md`, `md/AI_CONTEXT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-20] Auto-growing message composer textarea
**What We Accomplished:** Converted `#message-input` from a single-line `<input>` to an auto-growing `<textarea>` (`rows={1}`) that expands vertically with `draft` length up to `160px` before scrolling internally. `Enter` submits the message and `Shift+Enter` inserts a newline. Updated `footer form` to `height: auto; min-height: 46px; align-items: flex-end;` so the send and mic buttons stay bottom-aligned as the composer grows.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-20] Live mode Send/Retry wake fix and streaming label shimmer
**What We Accomplished:** Fixed Live/Voice mode dropping assistant replies when sending a typed message or retrying while in **Wake** mode by setting `wakeArmedRef.current = true` and clearing `pendingTranscriptRef.current` in `send()` and `dispatchPrompt()`. Replaced the pulsing `.streaming-dot` next to `Gemini` with a seamless left-to-right green shimmer animation (`.streaming-label`, `background-size: 200% 100%`, `labelshimmer 1.8s linear infinite` from `200% 0` to `0% 0`) clipped directly to the `Gemini` label text while streaming.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-20] Mini mode, header pin toggle, and composer prompt history
**What We Accomplished:** Added **Mini mode** (`#mini-mode-toggle` after Settings) with `window:setMiniMode` and `window:setMiniHeight` Electron IPC handlers so the window shrinks to show only the mode switch, optional CLI/tool status, text box, send button, and mic button; auto-fits window height by summing `shellRef` children `offsetHeight` (clamped `82px`–`260px`) when multi-line text or `#tool-loading-status` appears. Moved **Always on top** out of Settings into a header pin toggle button (`#always-on-top-button`) right before Settings (visible in both full and mini modes). Added **ArrowUp / ArrowDown** prompt history navigation in `#message-input` to recall past user messages in the current conversation and restore the unsent draft.

**Files Modified:** `gemini-live-app/electron/main.cjs`, `gemini-live-app/electron/preload.cjs`, `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-20] Fix escaped currency `\$` collision in Markdown/KaTeX math
**What We Accomplished:** Fixed broken/red LaTeX math rendering when responses contain escaped currency signs (`\$`, e.g., `$\text{Total Pay} = \$720 + \$162 = \mathbf{\$882}$`). Added `escapeDollarInMath()` in `gemini-live-app/src/Markdown.jsx` to replace `\$` with `\char36 ` inside math spans (`$$$...$$$`, `$$...$$`, `$...$`, `\(...\)`, `\[...\]`) before `remark-math` parses delimiters, and updated the inline math matcher in `formatAssistantMath()` so it does not split on escaped `\$`.

**Files Modified:** `gemini-live-app/src/Markdown.jsx`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-20] Fix textarea typing lag and model name header
**What We Accomplished:** Completely eliminated typing lag in the message textarea by switching from React-state binding (`setDraft`) on every keystroke to uncontrolled high-performance `inputDraftRef` syncing during `onInput`, while preserving ArrowUp/ArrowDown prompt history and clean clearing on send. Updated assistant message headers to display the active model name used (e.g. `gemini-4-helium`, `gemini-3.5-flash-lite`, `gemini-4-live`) instead of static `Gemini`.

**Files Modified:** `gemini-live-app/src/main.jsx`, `md/RECENT.md`.

**Build:** Verified with `npm run build:web` in `gemini-live-app/` (passed). Close `Gemini Live.exe` and run `npm run build:app` to update the packaged app.

## [2026-12-21] Composer reliability and mini-mode typing performance
**What We Accomplished:** Updated the composer placeholder to show the selected model; fixed end-wake-to-input staging so Send and Enter use the staged transcript; restored textarea resizing when external drafts change; moved normal keystrokes to native uncontrolled textarea updates to avoid rerendering the whole chat on each key; and constrained mini-mode long drafts to a scrollable 80px textarea while keeping mini window height in sync.

**Files Modified:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`, `md/AI_CONTEXT.md`, `md/PROBLEMS_AND_FIXES.md`, `md/RECENT.md`.

**Build:** Not run for these composer changes. Run `npm run build:web` in `gemini-live-app/` to verify the renderer; run `npm run build:app` after closing the packaged app to update the executable.
