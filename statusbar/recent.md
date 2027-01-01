# Recent Handoff

## 2027-01-01 — Script monitor compact status and action controls
- Replaced status text pills with green/red dots; hover shows matching running PIDs or the stopped state.
- Run/Rerun, Kill, and Edit are now centered icon-only buttons with tooltips. Status/action columns use fixed widths, and table cell focus outlines are suppressed.
- The monitor picks a content-based initial size and retains it when status refreshes.

## 2027-01-01 — Gemini Live mini-mode sizing and composer polish
- Increased the mini window default size to `400×92px`, with minimum dimensions of `340×88px`; automatic height is now clamped to `88–260px`.
- Refined the mini layout for the header, mode switch, status pill, composer, send, and mic controls. Long drafts continue to scroll inside the composer.
- Mini mode now prompts `Ask <model>…` and strips a trailing `(Tools)` suffix from the displayed model name.
- Rebuild the packaged app after closing it to apply the Electron and renderer changes.

## 2027-01-01 — Tool-enabled Gemini Live models (`live:*`) in `gemini-live-app` CLI mode
- Updated `gemini-live-app/server.js` (`LIVE_CLI_MODELS`, `withLiveCliModels()` inside `loadCliModels()`) so `live:gemini-4-live`, `live:gemini-3.8-live`, and `live:gemini-3.1-flash-live-preview` always appear in the CLI model list.
- Selecting one spawns `Gemini_CLI/gemini_cli.py --model live:...`, which routes through Terminal TUI's `gemini_live_bridge.mjs` (`127.0.0.1:18766`) with full CLI tool execution and `take_screenshot`/`inspect_image` image forwarding.
- Native Voice and Text tabs remain unchanged; restart `gemini-live-app/server.js` (`18765`) for the updated model list to appear.

## 2026-11-03 — Voice shortcut text entry
- Global voice hotkey recordings now skip the transcription/action windows and paste the recognized text directly into the focused app.
- Main Settings → VOICE INPUT includes SHORTCUT LANGUAGE (English/Bangla), persisted as `shortcut_language` in `C:\@delta\ms1\tools\Voice\voice_config.json` (defaults to English).
- Mic-button recordings retain the existing language/action UI.

## 1. Project DNA (Permanent)
PyQt6 status bar desktop app (`mypygui_qt.py`) for system automation, script monitoring, and launcher controls, driven by config (`mypygui_config.json`) and pwsh-launching helpers (`run_command`, `open_git_cmd`).

## 2. Latest Implementation

### [2026-10-05] - Git Commit Exclude Patterns

**Feature:** Persistent list of file names / extensions that are automatically excluded from git operations — hidden from the statusbar git status display and unstaged before committing.

**Settings dialog — new "GIT COMMIT EXCLUDE" group box** (left column, after GIT STATUS COLORS):
- Description label with format examples (`*.json`, `yarn.lock`, `tui_config.json`)
- `QListWidget` showing all saved patterns (height 90px)
- Text input + **Add** button (fires on Enter too) + **Remove** button for selected items
- Saved to `cfg["git_exclude_patterns"]` (list of strings) in `mypygui_config.json` on Save

**`check_git_status` — filter excluded files from statusbar:**
- After parsing porcelain lines, runs `_excluded(line)` helper against `git_exclude_patterns`
- Supports both `*.ext` glob style and exact filename matching
- Filtered lines are dropped before color calculation and tooltip rendering
- Result: if only excluded files changed, label shows green/clean; excluded files never appear in hover tooltip

**`git_sync(path)` — unstage excluded files after `git add .`:**
- Reads `git_exclude_patterns` from config at call time
- For `*.ext` patterns: uses `git restore --staged -- ':(glob)**/*.ext'` (git handles glob natively)
- For exact filenames: pipes `git diff --cached --name-only | Where-Object { basename -eq pat } | ForEach-Object { git restore --staged }` 
- Each unstaged file prints `[excluded] <pattern>` in dark gray in the commit window
- Commit message prompt appears after unstaging, so excluded files are never committed

**Config key:** `git_exclude_patterns` (list of strings, default `[]`) in `mypygui_config.json`

**Files modified:** `mypygui_qt.py`, `recent.md`
  - When hovering over the uptime label, scrolling the mouse wheel **up = +1h**, **down = −1h** shifts **both** clocks (Bangladesh yellow + Canada cyan) simultaneously, preserving their relative timezone difference.
  - Stored in `self._clock_hour_scroll` (int, in-memory, separate from `_clock_overrides`) so it survives label/timezone menu changes without touching config.
  - The floating tooltip refreshes **instantly** on each scroll tick — no wait for the 1s timer (`_get_tip_label()` text updated directly if visible).
  - Left-click → clock menu → **↺ Reset to defaults** now clears `_clock_hour_scroll` too; `has_ov` check includes `_clock_hour_scroll != 0` so Reset is enabled after scrolling even with no other overrides.
  - Implementation: `_uptime_wheel` closure in `_build_left` assigned to `self.uptime_label.wheelEvent`; `_update_clock_tip` adds `_clock_hour_scroll` to both `bd_offset` and `ca_offset` before computing times.
All in `mypygui_qt.py`:
- **FIX: komorebi event pipe crash (error 230 "pipe state is invalid")** — pipe was created with `FILE_FLAG_OVERLAPPED` (async mode), but `PeekNamedPipe` only works on synchronous pipes; calling it on an overlapped pipe immediately returns Windows error 230 (`ERROR_BAD_PIPE`), causing connect → instant crash → 5s retry → connect loop. Fix: removed `FILE_FLAG_OVERLAPPED` from `CreateNamedPipe` (now synchronous). The overlapped `ConnectNamedPipe` timeout trick was replaced with a background thread + `join(timeout=5.0)`. `win32event` import removed. Event pipe now stays connected and drives instant workspace updates as intended.
- **Reverted to komorebi workspace widget** (GlazeWM code removed, commit aedde00f7).
- KomorebiWidget layout label: left-click opens layout menu; right-click on label suppressed (PreventContextMenu); hover shows layout-only tooltip (e.g. "Layout: BSP") instead of the workspace list; widget/dots hover still shows workspace list.
- **Menus & tooltips positioned above/below statusbar**: `_menu_gpos(anchor, menu, cursor)` — docked: y = bar_bottom+2 (below), undocked: y = bar_top - menu_height - 2 (above, like popup windows). Used by komorebi layout/apps menus, git menu, and hover tooltips.
- **Rich tooltip-style menu items** (komorebi layout + apps menus): QMenu can't render HTML in plain actions, so `_menu_rich_action()` builds each item as a QWidgetAction + transparent rich-text QLabel (hover highlight shows through); `_KOMOREBI_MENU_QSS` styles the menus. Layout menu marks the current layout with a cyan ●; apps menu mirrors the tooltip (● WS · (n) ACTIVE/idle headers + indented exe — title entries).
- **Fast statusbar refresh after komorebi actions**: `_komorebi_refresh_once(0.2s)` (background thread: kick fast-poll immediately → sleep 200ms → push fresh `komorebic state`) replaces the slow kick at all 5 action sites (focus ws, change layout, toggle, flip, jump-to-app); `_drain_komorebi_queue` now applies only the NEWEST snapshot (drains all, applies last); drain timer 300→100ms. Statusbar now reflects a workspace click in ~0.5s (was ~1s).
- **NEW Komorebi workspace widget** (`KomorebiWidget`): 3 clickable dots + layout label, added in `_build_left` right after the uptime clock. Left-click dot → `komorebic focus-workspace N`. Left-click layout label or right-click dots → menu: change-layout (bsp/columns/rows/vertical-stack/horizontal-stack/ultrawide-vertical-stack/grid/right-main-vertical-stack) + Flip, Toggle Float/Monocle/Pause, and **💾 Save Layout Resize / 📂 Load Layout Resize** (→ `komorebic quick-save-resize` / `quick-load-resize`, with Alt+F5/F6 hint) — snapshots/restores the focused workspace's layout proportions. Hover tooltip shows per-workspace name, window count (tiled only), layout, ACTIVE/idle. **Event-driven updates**: `_komorebi_event_listener` thread creates a named pipe `\\.\pipe\mypygui-komorebi-*`, runs `komorebic subscribe <name>`, and on every event parses the full state embedded in the message (`{"event":…, "state": <full state>}` per line) via `_komorebi_parse_state` → `_komorebi_queue` → `_drain_komorebi_queue` (100ms timer). Instant updates with zero polling/subprocess; `_komorebi_item_sig` dedups identical snapshots (window drags). **Rapid-click jiggle fix**: every snapshot is timestamped (`_komorebi_put` → `t`) and `_drain_komorebi_queue` applies the **newest-`t`** item (not last-pushed), so a stale snapshot can never land after a fresh one; while events are flowing the poll loop skips entirely (15s-quiet watchdog) and `_komorebi_refresh_once` skips its delayed manual push when an event already arrived since the action. If pywin32/komorebi is unavailable the old loop stays as a 2s safety-net poll; `_kick_komorebi_refresh(8s)` still fast-polls 0.3s after widget actions. Contents margins (10,0,1,0) match the pagination arrows' padx.
- **NEW KomorebiAppsWidget** (next to the dots widget): 🖥 + count of ALL open windows across ALL workspaces. Left/right-click → menu grouped by workspace (plain text; ● active / ○ idle headers) listing every `exe — title`; click → `komorebic focus-workspace N` + delayed (250ms) `ShowWindow(SW_RESTORE)` + `SetForegroundWindow` to jump to that app. Hover tooltip lists them too. Fixes the duplicate-launch problem (taskbar hides inactive-workspace windows because komorebi config already has `window_hiding_behaviour: 'Cloak'`).
- **NEW Workspace app rules** (komorebi): right-click a workspace dot → rich menu (disabled cyan header `● name · app rules`, `＋ Assign App to Workspace...`, then ✕ remove-item per rule). `_assign_app` opens a modal dialog (Kind: Exe/Class/Title/Path, identifier, matching-strategy Equals/Contains/StartsWith/EndsWith/Regex — auto-switches to Contains for Title). `_remove_rule` confirms with a Yes/No box first. Helpers `_komorebi_config_path` (candidates: ~/.config/komorebi, ~/komorebi.json, LOCALAPPDATA), `_komorebi_find_workspaces`, `_komorebi_get_workspace_rules` (dedup by kind+id), `_komorebi_save_workspace_rule(name, kind, id, strategy, remove)` → writes per-workspace `workspace_rules` into the user's `komorebi.json` (found at `~/komorebi.json`, v0.1.41) then runs `komorebic reload-configuration` (CREATE_NO_WINDOW). JSON round-trip preserves indent (detected via regex), CRLF/LF, and trailing-newline exactly (read with newline='', write with newline=""). `apply_state` failure branch resets `_ws_names=[]`.
- **NEW Pick App Window capture** (komorebi right-click dot menu): `🎯 Pick App Window...` mirrors `asset/komorebi/komorebi_gui_custom.py` — asks CLICK MODE / TIMEOUT(ns) / CANCEL (timeout read from komorebi.json `gui_settings.capture_timeout`, default 3, clamped ≥1), then `_WindowCaptureDialog` (click = poll `GetAsyncKeyState` 50ms with release-then-press; timeout = 1s countdown at cursor; **centered on the primary screen**; presses that land on our own dialog — e.g. the Cancel button — are ignored via an own-pid check so a cancel click can't be mistaken for a target capture) → `_capture_window_info` (win32gui WindowFromPoint → GetAncestor(GA_ROOT) → title/class; OpenProcess+GetModuleFileNameEx → exe/path; skips own-process windows) → `_WindowAttributePicker` (choose Exe/Title/Class/Path; Unknown/empty values hidden) → `_assign_app(name, preset_kind, preset_id)` pre-fills the existing assign dialog (Title auto-switches to Contains strategy) which saves the rule + reloads komorebi. Context menu closes first so the target click lands. Manual `＋ Assign App Manually...` kept as fallback.
- **Workspace dot visuals** (`_set_dot(b, color, active)`): the active workspace dot is a wider pill (15×11 vs 11×11 for idle dots). Colors are activity-based: active = white `#FFFFFF`, idle with windows = gray `#8a8a8a`, idle empty = `#333333` (unchanged). Maximized/monocle no longer tint the dot — layout/state detail stays in the hover tooltip.
- Embedded the pwsh-profile `gitter` fn as `_GIT_SYNC_PS` + `git_sync(path)`; left-click commit now shows the branch.
- `git pull --rebase --autostash` before push; fixed infinite commit-retry loop on clean trees.
- Repo labels: no ⇡/⇣ arrows (they flashed mid-push); info still in hover tooltip.
- Right-click power menu `_show_git_menu`: Commit&Push, Pull, Push, Stash, Pop, Discard, Force Push (overwrite remote), Force Pull (overwrite local), Force Checkout (lazygit-F style, discards edits keeps commits), Delete Lock Files, Status&Diff, lazygit, GitHub, Switch Branch, Set/Reset Branch Dot Color.
- Branch indicator `GitIconLabel`: dot (bottom-right) or underline (Settings → BRANCH INDICATOR), colored via `branch_color` (config override → fixed palette → hash).
- **NEW Git right-click mode** (Settings → GIT STATUS COLORS → RIGHT CLICK): `Context Menu` (code default) or `Lazygit`. Config key `git_right_click`; when `lazygit`, right-clicking a repo label opens lazygit directly instead of the power menu (Ctrl+Right-click still = git restore).
- Git icon in the status bar is now a mode toggle: click it to switch repo right-click behavior between `Context Menu` and `Lazygit`. Green indicates Context Menu; cyan indicates Lazygit. Tooltip shows the active mode. The Settings dropdown remains synchronized with the icon.
- **FIX: Komorebi tasklist font & Bangla text layout alignment**:
  - `_menu_rich_action()`: set `lbl.setFixedHeight(22)` and `Qt.AlignmentFlag.AlignVCenter` to guarantee uniform 22px row height and centered baseline regardless of script fallbacks.
  - Set font family stack to `'JetBrainsMono NFP', 'Consolas', 'Segoe UI', 'Kalpurush', 'Vrinda', sans-serif` across `_menu_rich_action` and `_tip_label`.
  - Replaced space-padding hacks (`&nbsp;`) in `KomorebiAppsWidget.apply_state` hover tooltip with clean block `<div style="margin-left: Npx;">` elements to preserve item indentation across Bangla titles and mixed script items.
- **FIX: `KomorebiAppsWidget.apply_state` `UnboundLocalError`** — `tip_html` was only assigned inside the `else` branch (apps exist), but used unconditionally after the `if/else`. Fixed by assigning `tip_html = '<span …>no windows open</span>'` in the empty-apps `if` branch.
- **FIX: `KomorebiAppsWidget` configurable indent** (from prior session):
  - Added `ITEM INDENT (PX)` setting in Settings dialog → `KOMOREBI` group box → saves `komorebi_item_indent` (default 20).
  - Dynamic `margin-left: {indent_px}px` in both the hover tooltip `<div>` blocks and the `_menu_rich_action` left padding.
- **Improved Komorebi toggle button**: Replaced text-based play/stop icon with color-coded SVG icons (green for play, red for stop) for a cleaner look.
- **Optimization**: Added `run_detached` helper to centralize and standardize subprocess management, ensuring all external processes are detached from the GUI.
- **Optimization**: Increased `_git_timer` interval from 100ms to 1000ms to reduce CPU usage.
- **GPU Bar Graph**: Replaced GPU text label with a 5-second cumulative bar graph in the status bar, with color-coded bars (green <50%, yellow <80%, red >=80%).
- **Git status performance fix**: Added `CREATE_BREAKAWAY_FROM_JOB` to `git status` subprocess calls in `mypygui_qt.py` to prevent git processes from being tied to the parent process's job object, which should help reduce orphaned git process accumulation.
- **NEW `gg` mode cycle**: Right-clicking the `BN/EN` toggle now cycles through 3 modes: `search` (orange border) → `clipboard` (blue border) → `gg` (neon green border).
- **FIX `gg` project root**: When in `gg` mode, executing `gg "text"` now explicitly uses the user's home directory (`cwd=os.path.expanduser("~")`) to prevent it from treating the `mypygui` repository directory as the project root.
- **NEW Centered Language Selection Popup on Voice Stop**:
  - When recording finishes (via hotkey / stop button / Space), `VoiceThread` / `SpaceStopThread` captures the raw audio buffer and displays `LanguageChoiceDialog` directly in the center of the screen with a cyan border and **square corners** (`border-radius: 0px`).
  - Buttons show full text: **`ENGLISH`** (red background) and **`বাংলা`** (green background) — colors are applied immediately without requiring hover.
  - Keyboard shortcuts: <kbd>E</kbd> for English, <kbd>B</kbd> for Bengali, <kbd>Esc</kbd> to cancel.
  - Spawns transcription in a background worker thread (`_run_transcription_worker`) using `transcription_ready` / `transcription_error` Qt signals (not `QTimer.singleShot`) for reliable cross-thread dispatch to `on_result`.
  - Dispatches to the active mode (`search` ➔ Google search, `gg` ➔ `gg -gui "<text>"`, `clipboard` ➔ `paste_text` via <kbd>Ctrl+V</kbd>).
- **REFACTOR Voice Widget — right-click popup menu added**:
  - The `BN/EN` language toggle button has been removed from the status bar entirely.
  - **Right-click on the mic icon** now opens a rich popup menu (`_show_voice_popup_menu` positioned via `_menu_gpos`) to directly select action mode (`🔍 Google Search`, `📋 Clipboard / Paste`, `⚡ GG`), toggle `Stop on Space (SPC)` or `Continuous Live Mode`, and open `Voice Settings...`.
  - The **mic icon color** reflects the active mode: 🟠 orange = search, 🔵 cyan = clipboard, 🟢 green = gg.
  - `_update_status_icon_mode()` recolors the SVG mic fill; `_update_status_tooltip()` updates the hover tooltip with the current mode name.
  - Mode color persists across all state transitions (after successful transcription, after cancel, after error flash) — `_update_status_icon_mode()` is called in `on_result`, `on_error`, `_on_continuous_finished`, and the dialog cancel branch.
  - On error (no speech / API failure), mic **flashes red for 800ms** then auto-restores mode color.
- **Voice settings moved to Main Settings dialog** (`VOICE INPUT` group box):
  - Fields: `ACTION MODE` (Search / Clipboard / GG), `STOP ON SPACE`, `MAX SPEAK (SEC)`, `HOTKEY`.
  - Saves directly to `voice_config.json`; hot-reloads the live `VoiceApp` instance on save.

## 3. Critical Context
- `check_git_status` / `check_komorebi_status` (worker threads) queue dicts; `_drain_git_queue` / `_drain_komorebi_queue` (GUI timers) apply them. Komorebi queue item: {ok, workspaces(≤3), focused, focused_layout, paused, apps}. `_komorebi_parse_state(data)` is shared by the poll loop and the event-pipe listener; requires pywin32 (`win32pipe`/`win32file` in install_deps.py IMPORT_TO_PKG) and komorebi ≥ 0.1.x with `subscribe` named-pipe support. Statusbar now reflects workspace switches/window changes instantly (~<200ms).
- `_GIT_SYNC_PS` = adjacent Python literals + `.replace("{path}", ...)` (not an f-string → braces literal).
- Native Qt tooltips need window focus here → custom `_TipFilter` + always-on-top `_tip_label` (`Qt.ToolTip`, WA_ShowWithoutActivating); git labels + komorebi widget/labels/buttons carry `_tip_text`.
- Clock overrides: `_clock_overrides` (dict, in-memory, from left-click menu) + `_clock_hour_scroll` (int, from scroll wheel) both feed `_update_clock_tip`; Reset clears both. Neither is saved to config.
- Komorebi layout label maps names via `_komorebi_layout_short` (BSP/COL/ROW/VSTK/HSTK/ULTW/GRID/RMAIN); shows ⏸ when paused; `focused_layout` reported separately so layout shows even when focused workspace is beyond the 3 visible dots.
- Config keys: `branch_colors`, `git_indicator_style`, `git_status_colors`, `komorebi_item_indent`, `proc_top_n` (default 8, controls ProcessPopup row count).
- Komorebi config write path: `~/komorebi.json` (0.1.41, pretty-printed 4-space CRLF, NO trailing newline). `workspace_rules` per workspace = array of {kind, id, matching_strategy} — same shape as `ignore_rules`. Rules apply to apps started AFTER the rule is saved (komorebi applies at window-manage time).
- File is CRLF; multi-line edits are safest via temp fix scripts.

- **NEW ProcessPopup — CPU & RAM hover popup with kill buttons**:
  - `ProcessPopup(mode)` class (standalone, inserted after `_menu_gpos` / before `_menu_rich_action`). Mode is `'cpu'` or `'ram'`.
  - Frameless `QFrame` with `Qt.Tool | FramelessWindowHint | WindowStaysOnTopHint` + `WA_ShowWithoutActivating` — doesn't steal focus.
  - Appears after a **250 ms dwell** on the `lb_cpu` or `lb_ram` button (prevents flicker on quick mouse-over). Auto-refreshes every **2 s** while visible.
  - Header: `🖥 CPU TOP PROCESSES` (cyan border/accent) or `🧠 RAM TOP PROCESSES` (orange border/accent); ↻ manual refresh button + ✕ close button in the header.
  - Column header row: `PROCESS · PID · USAGE` (dim text).
  - **Configurable N process rows** (default 8, set via Settings → PROCESS MONITOR → TOP N PROCESSES, range 1–30, saved as `proc_top_n` in config). Each row: rank `#N` (purple `#A78BFA`), process name (truncated to 22 chars, full name in tooltip), PID, usage `%.1f%` with heat-color (accent < 20%, yellow 20–60%, red ≥ 60%), and a `✕` kill button (hover = red background). Killing a process triggers a 400 ms delayed refresh.
  - `_top_n` is read from config on `__init__`; `_do_show` re-reads it and calls `_build_rows` to rebuild if the count changed (no restart needed). `_build_rows` clears existing rows before building.
  - `RANK_COLOR = "#A78BFA"` (purple) — visually distinct from cyan/orange accents, dim-gray PIDs, and white process names.
  - Data source: `psutil.process_iter(["pid", "name", "cpu_percent"])` for CPU mode; `memory_info.rss / total_memory * 100` for RAM mode.
  - **Positioning**: same above/below logic as `_menu_gpos` — docked bar → popup below button; undocked/bottom bar → popup above button.
  - **Hover-to-popup bridge**: `_attach_proc_popup(btn, popup)` wraps `btn.enterEvent`/`leaveEvent` with `popup.schedule_show(btn)` / `popup.cancel_show()`. A 120 ms grace timer prevents the popup from hiding when the cursor moves from the button into the popup itself (`_cursor_inside` flag in `enterEvent`/`leaveEvent` of the popup).
  - In `_build_right`: `self._cpu_popup` and `self._ram_popup` created after `lb_cpu`/`lb_ram` `_bind_static` calls; `_attach_proc_popup` wires hover for both.

- **FIX: `NetPopup` dynamic resize & layout spacing / text overlap**:
  - Removed old fixed size restrictions (`setFixedSize` locking `minimumSize`) which prevented the popup from shrinking when the process list shortened, causing big empty gaps.
  - Replaced `item.widget().setParent(None)` with `w.setParent(None)` and `w.deleteLater()` during row cleanup so Qt layout resets its cached geometries immediately.
  - Explicitly fixed row height (`setFixedHeight(22)`) and label heights (`setFixedHeight(20)`) with zero layout margins and matched column widths between headers and rows (170px process name, 70px speed in per-process mode; 140px/64px/64px/58px/58px in adapter mode) preventing text overlap and label clipping.
  - Updated `_fit_and_reposition()` and `_position_popup()` to reset `setMinimumSize(0, 0)` and dynamic resize via `sizeHint()` so window expands and contracts cleanly.

- **FIX: Git background processes pileup (`git.exe` in CPU/RAM process list)**:
  - Previously, `check_git_status` ran 3 separate `git` commands sequentially (`git status`, `git branch --show-current`, `git rev-list`) with no timeouts and default git lock / auto-gc behavior.
  - Combined into a **single atomic command** per repo: `git -c gc.auto=0 --no-optional-locks status --porcelain=v1 -b` with a hard `timeout=3s`.
  - Extracted branch name and ahead/behind counts directly from the `# branch...upstream [ahead X, behind Y]` porcelain header, cutting git process executions by 67%.
  - Added `-c gc.auto=0 --no-optional-locks` and `timeout=3s` to all git polling functions, preventing background maintenance tasks, index lock file contention, and hanging orphan processes.
  - Added `_git_loop_started` guard to prevent duplicate polling thread spawns.

- **FIX: `NetPopup` text clipping and dynamic row pooling**:
  - Replaced destructive widget rebuilds (`takeAt`/`deleteLater`) with pre-built row pools (`_proc_rows` and `_nic_rows`) like `ProcessPopup`.
  - Hiding and showing pre-allocated rows allows Qt's native `adjustSize()` to calculate the exact, complete window bounds including bottom margins, eliminating bottom row text clipping.
  - Separate `_proc_container` and `_nic_container` toggle cleanly without layout shifts or extra spacing.

- **NEW Voice transcription result windows**:
  - Local voice recording now transcribes the same audio concurrently in English (`en-US`) and Bengali (`bn-BD`) using separate recognizers, so one language failure does not prevent the other result from appearing.
  - Results open in two independent frameless windows, English first and বাংলা below, positioned below the voice/statusbar anchor.
  - Each window contains only its editable transcription box and three icon-only actions below it: Google search (`🔍`), clipboard/paste (`📋`), and GG (`⚡`). Buttons act on the current edited text in that language's box.
  - Text boxes are fixed at 350px wide and calculate their height from explicit newlines plus wrapped content using `QTextDocument`; short text stays compact and longer transcriptions expand up to 600px.
  - Per-language transcription errors are shown inside the affected editor instead of silently dropping that result.
  - Validation: `python -m py_compile mypygui_qt.py` and `git diff --check` pass.

## 4. Pending Task / Known Issue

### [2026-10-10] - Helium Incognito Toggle

- Simplified incognito control to one write-capable control: the statusbar toolbar icon. The right-click utility at `C:\@delta\ms1\tools\terminal_link\helium_incognito_setup.py` is now read-only; its Enable/Disable buttons were removed.
- The toolbar now finds Chrome's registered HTTP ProgID (including the Start Menu Internet client registration) and toggles Chrome's launch command directly. It no longer targets whichever browser Windows currently lists under `UrlAssociations\http\UserChoice`, which could be Edge even when Chrome was selected in the utility.
- Toggle state detection handles case-insensitive private flags. After writing the registry command, the toolbar reads the state back and reports failure instead of silently appearing to toggle when the update did not stick.
- The right-click status window explains that the toolbar targets Chrome; its dropdown is for inspecting a browser's status and does not change the toolbar target.
- `git diff --check` passed. The UI and Chrome launch behavior were not live-tested.

### 🐛 Chrome black top bar on statusbar restart (UNSOLVED)

**Symptom:** After restarting the statusbar (🔄 button → `_app_restart()`), Chrome windows (identified by komorebi as "Chrome Legacy Window") show a black strip at the top, and the minimize/maximize/close buttons appear shifted down. The more restarts, the worse it gets — if the focused window is on workspace 2 when restarting, workspace 1's Chrome gets the black bar.

**Root cause confirmed:** Komorebi is the cause. Manually pausing komorebi (`komorebic toggle-pause`) *before* clicking restart fixes it completely. When komorebi is active during restart, it fights the AppBar work-area reservation and retiles windows with wrong top offsets — particularly affecting *unfocused* workspace windows.

**What was tried (all reverted):**
- Moved `hwnd = int(self.winId())` to after `setWindowFlags + show()` — didn't help
- `reset_workarea()` via `SPI_SETWORKAREA` before register — didn't help, also broke positioning
- Replacing `SHAppBarMessage` entirely with `SPI_SETWORKAREA` — bar appeared at bottom
- `komorebic toggle-pause` in `_app_restart` before relaunch — correct approach but `pause`/`unpause` subcommands don't exist; correct command is `komorebic toggle-pause`
- Polling until `is_paused=true` confirmed before launching new process + 2500ms unpause delay + `komorebic retile` after unpause — still intermittent

**What works manually:** pause komorebi → restart statusbar → windows settle correctly → unpause komorebi.

**Fix needed in `_app_restart()` (line ~697 in `mypygui_qt.py`):**
```python
def _app_restart():
    def _do():
        try:
            subprocess.run(["komorebic", "toggle-pause"],
                           creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
        except Exception:
            pass
        time.sleep(5)  # wait for AppBar to settle with komorebi paused
        subprocess.Popen([sys.executable] + sys.argv)
        QTimer.singleShot(0, QApplication.instance().quit)
    threading.Thread(target=_do, daemon=True).start()
```
Note: This leaves komorebi paused after restart — user unpauses manually. A smarter version would check prior state and auto-unpause, but timing is tricky.

**AppBar code:** `register_appbar` / `unregister_appbar` / `set_appbar_position` using `SHAppBarMessage` are correct and should NOT be changed. The work area is correct (`top=39`) when measured — the problem is purely komorebi retiling windows before the AppBar reservation is stable.

---

Live-test workspace app rules: right-click a dot → assign an exe → launch it → confirm it opens on that workspace; remove the rule afterwards.

Verify event pipe stays stable after the FILE_FLAG_OVERLAPPED fix (no more error 230 loop in log).

## 2026-12-18 — Gemini Live desktop documentation
- Added `dev.md` and focused project docs under `md/`.
- Current architecture: MyPyGUI launches Electron; React UI and local Node Gemini bridge run in the desktop app.
