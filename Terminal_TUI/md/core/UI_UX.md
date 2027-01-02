# UI/UX Design & Guidelines

## Design Philosophy
Dark-themed, compact, power-user focused. Every pixel serves a purpose. Icons over text where possible. Hover-reveal for secondary actions to keep the UI clean.

---

## Color Palette & Theme

### CSS Custom Properties
```css
--bg-main         /* Main background */
--bg-sidebar      /* Sidebar / panel backgrounds */
--bg-card         /* Card / dropdown backgrounds */
--bg-card-hover   /* Card hover state */
--border-color    /* All borders */
--text-primary    /* Primary text */
--text-secondary  /* Secondary / muted text */
--text-muted      /* Very low emphasis text */
--accent-color    /* Primary accent (links, focus states) */
```

### Accent Colors by Function
| Color | Hex | Usage |
|-------|-----|-------|
| Blue | `#3b82f6` | Default accent, links, focus rings |
| Sky Blue | `#38bdf8` | Directory names, project name |
| Purple | `#a78bfa` | Screenshot button, debug features |
| Green | `#10b981` | Success states, git clean, run button hover |
| Yellow | `#fbbf24` | Schedule button, warnings |
| Red | `#ef4444` | Delete hover, errors, kill actions |
| Cyan | `#06b6d4` | Mobile keyboard button |
| Pink | `#f472b6` | Snippets button |

---

## Typography
- **Primary font**: System font stack (customizable via Settings)
- **Monospace font**: `'Fira Code', monospace` — used in terminal, file viewer, code inputs
- **Headings**: `'Outfit', sans-serif` — used in panel headers
- **Font sizes**: Range from `0.68rem` (path labels) to `1.1rem` (modal headers)

---

## Layout Structure

### Git Modal
- The AI Suggest action is paired with an AI Suggest and Commit button. The combined button shows a busy spinner while generating, then submits through the existing Commit button when a message is available.
- GitHub project tool controls use a centered, wrapping toolbar with tighter spacing and smaller button labels to keep the action row compact.

### Account Login Controls
- The most recently used Kiro login and AI Studio buttons are highlighted consistently across both account modals. Tooltips mark the last-opened action, including while profile details are still loading.

### Main Layout
```
┌──────────────────────────────────────────────┐
│ Sidebar (left, collapsible)                  │
│ ┌──────────┐ ┌─────────────────────────────┐ │
│ │ Workspace│ │ Terminal Tabs + Panes         │ │
│ │ Cards    │ │ (default tabs, split options) │ │
│ │          │ │                               │ │
│ └──────────┘ └─────────────────────────────┘ │
│ Status Bar (bottom)                          │
└──────────────────────────────────────────────┘
```

### Sidebar
- Fixed width, collapsible via toggle button
- Contains: workspace selector, toolbar buttons, workspace cards
- Toolbar: explorer button (left-click toggles the panel; right-click opens the active project folder in Windows Explorer), workspace selector, branch info, bookmarks, split, search, scratchpad, settings, reset
- The Workspace Todo panel has Checklist, Notes, Preview, and Agent.md tabs. In Checklist, compact section chips choose the section for new tasks, with General as the unsectioned choice; **+ Section** reveals an inline name field, and Enter or leaving the field commits the new section. Agent.md edits the shared `md/AGENTS.md` master, with Save & Sync and Sync actions plus an expandable list of target paths and their sync status.
- Agent Session Picker trigger (`#agent-session-picker-btn`): 34×34px icon button with a subtle violet→cyan gradient tint, purple-tinted border, glow/lift hover state, and a robot SVG (`fill="currentColor"`).
- Agent Session Picker (`#agent-session-picker-modal`): the **All workspaces** control (`#agent-session-all-workspaces-toggle`) switches between sessions in the active workspace and saved sessions across all workspaces/folders. In the all-workspaces view, each result shows a workspace badge, and workspace names are included in search. The result count and empty state reflect the selected scope; selection and deletion controls work in either view.
- The active workspace selector displays its configured custom workspace icon when available, replacing the default leading icon; it restores the default if the custom icon cannot load.
- Category filters appear as overlapping circular SVG icon buttons beneath the connected workspace filter controls in both the sidebar and workspace dropdown. The active category icon is highlighted; clicking it again clears the category filter. A management button opens a searchable modal with SVG text inputs, live previews, clear actions, inline rename controls, and a merge bar for selected categories. When a category filter is active, newly added workspace rows are filtered in both lists; list-only observers avoid reacting to unrelated chat, terminal, and hover updates. Moving an existing category strip refreshes its icon overlap layout.
- A shared custom tooltip replaces native browser title popups. It preserves title text as tooltip content, positions above or below the hovered element to fit the viewport, and dismisses on pointer press, keyboard input, scrolling, or window blur. Category icon tooltips show the category name and workspace count; inline category SVG IDs and their local references are uniquely scoped per rendered icon to prevent definition collisions.

### Status Bar
- Anchored to bottom
- Left: Git info badge (clickable → git modal)
- Right: Screenshot, mobile keyboard, schedule, quick tools, snippets, project name, auto-scroll toggle
- The Codex usage comparison modal places a Google AI Studio logo button and a green arrow Codex login button beside each profile's Use control. Profile rows appear with quota loading indicators and update independently as requests finish, with aggregate progress in the status line. The AI Studio button opens its account chooser in Chrome incognito and pre-fills the profile email when available; the most recently opened profile stays highlighted and is marked in its tooltip across modal opens. The Codex login button starts OAuth for the selected profile and adds the profile email as an encoded `login_hint` when available; status text reports startup and sign-in errors.

### Terminal Tabs
- Default terminal view shows a tab strip even for one terminal.
- `+` tab creates a new terminal tab using the existing tabbed split path.
- Closing tabs keeps the remaining single terminal in tabbed mode.

### Integrated Chat View
- Header toggle button (`#tui-chat-toggle-btn`, next to `#agent-session-picker-btn`) swaps between `#terminal-wrapper` and `#tui-chat-panel` for the active workspace.
- Layout: collapsible per-project thread rail (`.tchat-threads`), top bar with model refresh / Summarize / back-to-terminal controls, scrollable message stream with Markdown and collapsible tool-call cards (`.tchat-tool-card`), and a compact bottom composer supporting `@` files, `$` skills, `/` commands, attachments, access-mode coloring (red Full access, amber Ask approval, blue Read-only), model/effort selectors, and a combined context/usage pill, plus inline approval bars.
- The integrated chat saves scroll position per workspace and thread while switching chats or projects. Returning to a thread restores its previous offset; a thread that was within 80px of the bottom resumes at the bottom.
- In the composer, `Ctrl+↑` and `Ctrl+↓` browse recent prompts across workspaces; a toast identifies each prompt's source project/chat and age. History can restore text, attachments, inline image placements, and referenced skills; browsing back restores the full composer draft, including attachment and reference chips.
- Selecting text in a chat message shows a compact quote/comment popover. Adding the selection creates a removable composer quote chip labeled by its source role; clicking a chip or a sent quote card returns to the source message and briefly highlights it. Sent quote cards show a shortened excerpt and whether it came from a prompt or reply.
- Press **Ctrl+Enter** (or **Cmd+Enter** on macOS) to hold the composer content as a draft. Pending drafts and messages waiting for automatic send appear in a stacked pill list above the composer; each item can be sent immediately, moved back into the composer for editing, or removed. The backend persists the queue and restores it when Chat initializes. Regular **Enter** sends normally, including queueing behind the active response.
- The composer’s **Snippets** control opens a searchable popover. Choosing a snippet inserts its prompt or auto-sends it according to its setting; the popover also manages snippet creation, editing, deletion, and drag-and-drop ordering. A visible handle marks draggable rows, and the chosen order is saved to the tracked snippet list. Chat Providers settings include a toggle for documentation-drift toasts.
- The Arena **Agent Chat** controls keep the four-mode workspace tool selector in the top control row, beside the setup/persona and continuation actions. The selector labels Off, Read-only, Ask approval, and Full access; Ask approval prompts appear inline with the agent's streamed tool cards. Tool-only turns still show a transcript entry, and continuing the dialogue carries earlier tool-call details forward.
- AI replies and code blocks have save controls that toggle their entry in the workspace library. The **Saved** header action opens a searchable, filterable library with preview, title/tag editing, copy, composer insertion, source-message navigation, and delete actions; its badge reflects the workspace's saved item count.
- Chat code blocks include a run control that sends the snippet to the active terminal pane. Running multiline or recognized risky commands asks for confirmation; Shift-click pastes without executing. Binary attachments appear as file chips and expose an action to open the file in its default desktop application.
- Terminal and Chat share a bridge: terminal selection, last command output, and a bounded output tail can be attached to the composer; **Fix last terminal error** attaches the latest command context with a repair prompt. The terminal view also exposes a quick Chat action and a menu for these choices. Multi-pane workspaces let the user select which pane's output to attach.
- The Git status tooltip can show the changed-file list alongside its existing status summary.
- Git changed-file details use a styled tooltip/popover that can show file paths and additions/deletions; the Git status tooltip omits its native title text to avoid repeating the summary.
- The Chat Usage dialog has a **Telemetry & Speed** tab with date-range and workspace filters, summary cards, and sortable provider/model metrics for response time, estimated tokens, tool calls, errors, retries, stopped turns, and Arena results. **Import Past** scans saved thread histories for historical data.
- The Chat Usage dialog includes **AI Studio Web** alongside Gemini Quota, Context, and Telemetry & Speed. Its toolbar labels the Pacific Time usage date and reset time. A quota ring summarizes combined capped usage, or exhausted-model share when caps are unavailable; KPI cards show today/all-time requests, input/output token estimates, and exhausted count or top model. **Account Breakdown** sorts accounts by the selected metric and shows proportional bars, share, the other period's total, and model chips. Its Today/All Time toggle defaults to today when there is activity and otherwise all-time. **Models Today** aggregates models across accounts into a request-share donut; **Model Limits & Tokens** shows aggregated request progress, cap, token estimates, and exhaustion. Refresh reloads extension data, and the selected main tab persists across opens.
- The Chat Usage dialog includes a **Context** tab for context usage details; the composer pill also surfaces context alongside usage statistics.
- Codex and Kiro quota controls open account popovers with per-account usage, refresh, and account selection. The configurable warning threshold defaults to 5% remaining. Each popover has an Auto toggle that switches to the account with the highest remaining quota when the active account falls below the threshold or hits a rate limit; Auto starts off.
- The chat composer footer stays on one line. A `ResizeObserver` checks available width and hides lower-priority controls first, preserving Send, then progressively preserving dictation, model, access mode, orchestration, and effort controls as space allows; hidden controls return when width grows.
- Assistant answers and pending plan approvals can show an inline multiple-choice panel. Users can select options, fill an Other field or additional note, clear selections, and send answers or feed them back to plan approval.
- Thread cards show provider icons (Gemini, Codex, Pi, Kiro) instead of text badges, with no background or border styling—just the clean icon.
- Message footers display the same provider icons next to the model name and elapsed time.
- Thread cards have a lock-position action and a bug-fix flag action. Flagged conversations show a red bug icon beside the title; the flag is saved with that conversation.
- Edited/resubmitted messages expose a version-history control. Users can inspect saved versions, restore one into the active thread, or fork a conversation from that version; forked thread cards indicate their source.
- Message action buttons adapt to streaming state: Copy stays available for messages with IDs while a response is active, and temporary `tmp_` messages expose Copy without persistent-message controls. Once streaming ends, persistent messages regain their pin/save and other available actions; completed assistant responses also show Copy and pin/save when the full action row is not available.
- Selected `@` workspace files travel with the chat request as file references carrying the workspace-relative path and `workspace` source metadata.
- The Git documentation coverage badge has a persistent **Committed / Uncommitted** switch in its context menu (`tui-docs-badge-mode`). Committed is the default and shows `MD · N` for commits since the last `.md` update (or `MD?` when uncommitted code also lacks Markdown updates); Uncommitted shows `MD* · N` on the status bar and `MD · N WIP` in the Git modal for current uncommitted code files only. Left-click starts catch-up for the selected scope in a new chat thread for the selected model, with a dedicated thread title and no carried-over composer draft. When the selected scope has no pending work, the badge remains as a compact, borderless green check icon with a subtle hover emphasis and still opens its configuration menu; the Git modal uses a slightly larger icon. The catch-up flow uses the AI model selected in the Docs Drift popover, falling back to the UI selection or default when unset.
- Right-clicking the Git documentation coverage badge opens a styled pending-change preview and context actions refreshed from the latest status details. Its two-button mode switch updates the preview and actions immediately; one-off committed or uncommitted catch-up remains available alongside ignore/reset and initialization when applicable. The preview expands commit rows to inspect changed paths and status markers; large results show truncation counts, and uncommitted non-Markdown code changes appear in a WIP row. The WIP row is expanded by default when it is the only change group; otherwise it starts collapsed.
- Documentation drift status refreshes after successful Git commits and file mutations, when the status bar Git summary changes, and when the user returns to a stale page. Mutation refreshes are debounced; focus and visibility refreshes run only when the prior check is at least four seconds old.
- Within the Docs Drift popover, an **MD model** row (`#tui-docs-model-row`) presents a starred and available model selector (`#tui-docs-model-select`). Users can pin a preferred model for Markdown updates, which is persisted in browser local storage (`tui-docs-model`). The selector displays the saved model or defaults to automatic resolution.
- The Docs Drift popover has persistent **Auto-commit after MD update**, **Follow-up Message**, and **Attach follow-up to first prompt** toggles. **Edit message** opens a dark textarea editor with Save and Cancel for the follow-up prompt, which is saved in browser local storage. With **Attach follow-up to first prompt** enabled, the configured follow-up text (or the built-in default) is appended to the initial update prompt and sent in the same turn; no separate follow-up is queued. Otherwise, when **Follow-up Message** is enabled, the follow-up is queued as an auto-send item in the same catch-up chat before the initial update runs. A successful, non-stopped initial response lets the normal pending-send workflow send it automatically. If the user switches threads before the update finishes, the queued follow-up retains its target workspace and catch-up chat and starts automatically there after the initial response succeeds, even while another thread is visible; a toast reports that it is starting in the background. Failed or stopped responses remove the pending follow-up when the catch-up thread is active. An empty custom prompt uses the built-in review-and-correct message.
- Failed assistant responses remain in the conversation, and client-side errors remain visible after chat refreshes.
- Chat messages use normal browser rendering and sizing. Each message refresh rebuilds the rendered stream, while preserving the open state of tool cards that remain in the new render.
- The composer footer places `#tchat-live-mic-btn` immediately before `#tchat-send-btn`. It toggles Gemini Live dictation, appending recognized speech to the composer and showing a pulsing recording state while active. It connects to Terminal TUI's local Gemini Live bridge on port `18766`. The bridge process starts with the app and waits idle between recordings.
- Gemini Live is also available as a chat provider in the model controls and Settings → Chat Providers. Selecting a `live:` model streams a coding turn through the local bridge; generated voice chunks can play in the browser, and Live function calls use the shared tool cards and approval flow.
- Uses the same `.modal-overlay` / `.modal-content` pattern for Tools Manager (`#tchat-tools-modal`) and Usage (`#tchat-usage-modal`).
- The Live Browser pane includes an AI Studio workspace bridge drawer with project and access-mode selectors, watch/poll controls, protocol injection/copy, schema copy, and a tool result log. Ask mode displays Allow, Allow all for session, and Deny controls before mutating workspace calls execute. Status indicators dynamically manage footer visibility upon state updates.
- The Live Browser start panel groups detected localhost ports into **Dev & Apps** and collapsed **System & Background** sections. Each compact chip shows its port and process label and navigates to that local service; the panel scrolls when the grouped list is taller than the available space.
- The AI Studio Usage tab tracks Playground usage by detected account and model. It ignores an `unknown` saved model, falls back to the account's most recently used known model when current detection is empty, and saves newly detected model identity locally. Distinct network-observed generation requests are counted at start and paired with completion status; the tracker reads outer model turns and strips thought/reasoning content and UI chrome to avoid nested or non-reply text in output estimates. It chooses the largest matching token-count UI value for input estimates, syncs output estimates incrementally while replies stream, and waits for stable text before finalizing. The latest network model takes precedence over stale detection, while a manually selected or custom model stays pinned against polling updates. Failed turns without a new reply reverse request and token estimates; learned daily caps cannot decrease. Each model history row includes a remove button that deletes that model's account entry from local and backend usage storage.
- The collapsed AI Studio extension pill shows a clickable active workspace picker and compact **Sync**, **Grab**, **Apply**, and expand icon controls. Its picker supports search and keyboard navigation; dragging the pill does not activate controls. Apply displays working, success, or failure status in a floating footer that leaves the panel layout unchanged. The footer opens below the panel when space permits and flips above near the viewport bottom; it is repositioned on resize, panel dragging, rendering, and status updates. Sync follows the active Terminal TUI workspace until a manual selection. The component implements refined padding, pill height, shadow depths, and status indicator dots.
- The extension Run tab supports workspace commands and **browser js** code evaluated in the current AI Studio page. **Page Diag** runs `@diag` and copies hook, model, generation, token UI, turn-count, widget, and recent error details. **Grab & Run** picks `[[TUI_RUN:]] <shell>` blocks (including JavaScript aliases) from the latest reply, runs them sequentially, and copies combined formatted output; manual command entry remains available.
- If Merger Apply fails while the AI Studio panel is collapsed, the extension copies available formatted merge errors to the clipboard and indicates the copy in the compact status; top-level failure messages use the same fallback copy behavior. The Merger inventory splits file paths into directory and filename segments for targeted styling.
- The extension UI incorporates a muted cool-gray Soft Light palette and a Slate-Charcoal Dark theme, with 6px WebKit scrollbars and anchored textarea resizer backgrounds. Scrollable panels and lists suppress horizontal overflow and reserve scrollbar space to keep rows aligned. In the AI File Picker, the **+ MD** control sits on the provider/model row, and the model dropdown aligns to the right within its available width. Full window panels feature updated dimensions, corner radii, and header spacing. Settings expose a persistent **Font rendering** choice between ClearType (the default, browser `auto`) and Smooth (`antialiased`); the extension host resets inherited page typography, and selected UI/monospace fonts are used consistently. The dark palette and control weights use softer contrast and lighter emphasis.

---

## Component Patterns

### Modals
- **Overlay**: `.modal-overlay` — full-screen dark backdrop, `z-index: 1000+`
- Full-screen chat and application overlays use darkened scrims without backdrop blur to reduce overlay compositing work; the restart progress screen uses a more opaque scrim.
- **Content**: `.modal-content` — centered card with `max-width`, `padding: 24px`, `border-radius: 12px`
- **Scrollbars**: Custom thin, dark-themed scrollbars on long-content modal panels, including the Git diff modal.
- **Show/hide**: `.classList.add('show')` / `.remove('show')`
- **Close**: Click overlay (outside content), ✕ button, or Escape key

### Card-Style Selection (Split Modal Pattern)
```
┌─────────┐ ┌─────────┐
│  Icon   │ │  Icon   │
│  Title  │ │  Title  │
│  Desc   │ │  Desc   │
└─────────┘ └─────────┘
```
- `display: grid; grid-template-columns: 1fr 1fr`
- Each card: `border: 1px solid var(--border-color)`, `border-radius: 10px`
- Scrollbars: Custom thin, dark-themed scrollbars on long-content modal panels, including the Git diff modal.
- AI Documentation Updates: Once updates are written to the workspace, the standard Git diff modal presents the resulting changes for review.
- Used for: Split layout selector, Run Script mode selector

### Status Bar Popovers
- Absolute positioned above the status bar
- Class: `.sbpop-*` — consistent styling
- Close button: `.sbpop-close` (✕ in top-right)
- Used for: Schedule, Quick Tools, Snippets, Mobile Input, Code Merger (`.cm-header`, `.cm-segmented`, `.cm-toolbar`, `.cm-section-card`, `.cm-footer-bar`)

### Action Buttons (Explorer)
- Hidden by default (`opacity: 0`)
- Revealed on parent row hover (`opacity: 1`)
- Each button: `background:none; border:none;` with SVG icon
- Color change on hover (green=run, blue=view, red=delete)

### Form Inputs
- Class: `.form-input`
- Dark background: `var(--bg-main)`
- Border: `1px solid var(--border-color)` → `var(--accent-color)` on focus
- Border radius: `8px`
- Font: Monospace for code inputs, system font for labels

---

## Interactions & Animations

### Transitions
- **Default**: `all 0.2s` for most interactive elements
- **Sidebar slide**: `left 0.3s cubic-bezier(0.4, 0, 0.2, 1)` for explorer/scratchpad panels
- **Opacity reveal**: `opacity 0.15s` for hover-reveal action buttons
- **Background color**: `background-color 0.15s` for list item hover

### Hover Effects
- Buttons: border color → accent, text color brighten
- List items: background → `var(--bg-card-hover)`
- Action icons: color change (functional colors: green/blue/red)

### Click Feedback
- Modal show/hide with backdrop fade
- Button text momentarily changes (e.g., "Copy" → "✓ Copied")

---

## Mobile Considerations
- **Touch targets**: Minimum 34px height for buttons
- **Mobile controls**: Right-side buttons on terminal panes (ESC, ^C, arrows, custom)
- **Input tray**: Persistent text input for Gboard spacebar-slide cursor movement
- **Status bar**: Compact icons, git dot indicator instead of full text on small screens

---

## Accessibility Notes
- Interactive elements can use `title` text for tooltips; the shared tooltip handler consumes it into `data-tui-tip` when hovered and displays the styled tooltip.
- Interface SVG controls use `stroke="currentColor"` where inheriting the surrounding control color is intended. Bookmark and subcommand SVGs retain their own artwork colors and do not inherit the command label color.
- Focus states via `outline` or `border-color` change
- High contrast text on dark backgrounds
- Keyboard shortcuts: F1 (Quick Open), F5 (page refresh), Ctrl+F (terminal search), Ctrl+C/Ctrl+V (terminal copy/paste behavior), Shift+Insert (paste)

### Quick Open Palette
- F1 opens the keyboard-friendly Quick Open modal even when a terminal pane has focus.
- The palette uses a centered, dark, rounded command-panel layout with a compact search/back row, grouped result area, and keyboard-hint footer.
- Projects can be searched and selected directly.
- Commands searches saved bookmarks available to the active workspace.
- The New project action opens the existing workspace creation form.
- An icon beside the active workspace controls duplicates its files and settings into the next available numbered sibling, then switches to the copy.
- Arrow keys navigate results and Enter activates the highlighted result.
- Ctrl/Cmd+1–9 selects the corresponding visible project result.

### Cross-Workspace Conversation Switcher
- F2 opens a centered dark conversation palette styled consistently with F1 Quick Open. The fixed-height panel has a search/back header, filter chips, a scrollable result list, and a keyboard-hint footer.
- Search results highlight the matching text. Without an active query, conversations are grouped by recency (Today, Yesterday, This week, Earlier); a result count appears in the header.
- Filter chips show all conversations, limit results to the current workspace, or hide documentation-update threads. Documentation-update rows are labeled and visually muted until hovered or selected.
- Rows show the conversation title, current-thread marker, workspace, provider/model, relative time, and message count. Arrow keys move the active row, Enter opens it, and Escape/F2 closes the palette.
