# Recent Development Log
All sessions recorded here — no archiving, full history in one place.

---

## [2026-12-21] - Open in New Window Toggle for Links

**What We Accomplished:**
- Added an **Open in New Window** option chip (`#edit-link-open-in-new-window`) to the Edit Link popup.
- Added optional `open_in_new_window` boolean field to the `links` table and to `addLink` / `updateLink` mutation args.
- Added `openUrlInTarget(url, target, openInNewWindow)` so links with the toggle enabled open in a separate centered browser window (`popup=yes`, capped to `1200×800`), overriding the global `openSameTab` setting.
- Wired the flag through `handleUrlOpening`, `handleFallbackUrls`, the link click handler, and the multi-URL context menu.

**Files Modified:**
- `convex/schema.ts`, `convex/functions.ts` - Added `open_in_new_window` optional boolean field.
- `index.html` - Added Open in New Window chip to Edit Link popup.
- `links-handler.js` - Load/save toggle and open URL in a new window when enabled.

---

## [2026-12-07] - Reload Icon Also Refreshes Name and Tooltip in Edit Link Popup

**What We Accomplished:**
- When editing a link, changing the URL and clicking the 🔄 reload icon button now also updates `#edit-link-name` and `#edit-link-title` with the fetched page title.
- `fetchAndSetIcon` now returns the fetched `title` from the `fetchPageTitle` action result.
- `reloadLinkIcon` captures that return value and, when called from `edit-urls-container`, writes it to both the Name and Tooltip fields.
- The add-link reload button and sidebar reload buttons are unaffected.

**Files Modified:**
- `links-handler.js` - `fetchAndSetIcon` returns `fetchedTitle`; `reloadLinkIcon` updates name/title fields when in edit popup context.

---

## [2026-12-06] - Add Inline Color Picker Controls

**What We Accomplished:**
- Added an inline palette button to every color field to open the native color picker.
- Picker selections update the existing text value and live preview.
- Anchored the native picker to its field button so it opens beside the selected field.
- Overlay the separate palette button at the input edge without wrapping or resizing the form fields.
- Added a leading role icon to identify background, foreground, border, and hover color fields.

**Files Modified:**
- `index.html`, `style.css` - Added inline palette icons and native picker behavior without wrapping form fields.
- `md/FEATURES.md` - Updated color field documentation.

---

## [2026-12-06] - Make Group Content Centering Optional

**What We Accomplished:**
- Added a per-group Center option, off by default.
- Center alignment now applies only to groups where the option is enabled, including box-group popup contents.

**Files Modified:**
- `index.html` - Added the Center option to Group Settings.
- `convex/schema.ts`, `convex/functions.ts` - Persisted and validated `center_group_content`.
- `links-handler.js`, `style.css` - Applied alignment conditionally per group.
- `md/FEATURES.md` - Updated the feature description.

---

## [2026-12-06] - Center Group Items in Short Rows

**What We Accomplished:**
- Centered group items when rows are not full, including content in the box-group popup.
- Centered items in list-style groups as well.

**Files Modified:**
- `style.css` - Centered group content and prevented items from stretching across unused row space.

---

## [2026-12-06] - Keep Group Popup Header Visible and Add Group Items

**What We Accomplished:**
- Made the box-group popup header sticky so its title and close control remain visible while scrolling.
- Separated the popup header from the scrolling item content and moved the scrollbar alongside the content.
- Added a header plus button that opens Quick Add with the current group preselected.
- Styled the add and close controls as small blue and red dots with no symbols.

**Files Modified:**
- `index.html` - Added the popup header control.
- `style.css` - Made the header sticky and styled the add button.
- `links-handler.js` - Opened Quick Add prefilled with the active group.

---

## [2026-12-06] - Move Topbar Controls into a Left Sidebar

**What We Accomplished:**
- Converted the topbar into a fixed left rail for the version badge, settings, and sidebar buttons.
- Shifted the main content to account for the rail on desktop and mobile layouts.

**Files Modified:**
- `style.css` - Added the fixed vertical rail and responsive content spacing.

---

## [2026-12-06] - Copy Styling Between Groups

**What We Accomplished:**
- Added a Copy styling from dropdown to Edit Group.
- Made the source picker searchable using the group picker UI and slimmed its scrollbar.
- Selecting a group copies its colors, borders, sizes, fonts, and popup styling into the current form for review before saving.
- Kept group identity, layout type, and behavior settings unchanged.

**Files Modified:**
- `index.html` - Added the style source dropdown.
- `links-handler.js` - Populated the dropdown and copied visual style values into the form.
- `md/FEATURES.md` - Documented the feature.

---

## [2026-12-06] - Set Items Per Row for Normal Groups

**What We Accomplished:**
- Added an Items per row value to the normal group editor; `0` retains automatic wrapping.
- Placed the setting on the same row as Password and New Line.
- Applied the limit to normal groups and kept item-level Start on New Line breaks working.
- Saved the group setting in Convex and preserved it when the group list is reordered.

**Files Modified:**
- `index.html` - Added the group setting input.
- `convex/schema.ts`, `convex/functions.ts` - Stored and validated `items_per_row`.
- `links-handler.js` - Read, saved, and rendered the setting.
- `md/FEATURES.md` - Documented the feature.

---

## [2026-12-06] - Append Moved Links to Destination Groups

**What We Accomplished:**
- Added stable per-group item ordering.
- Moving a link to another group now places it after the existing items; bulk group changes append selected links too.
- Kept link records and IDs intact during normal group moves.
- Fixed client-side cache sorting to honor `item_order` instead of restoring creation-time order.

**Files Modified:**
- `convex/schema.ts` - Added optional per-group `item_order`.
- `convex/functions.ts` - Sort and assign item order during moves and whole-list reorder operations.
- `links-handler.js` - Exclude per-group order when creating a copy so copies can be placed after their source.
- `md/FEATURES.md` - Documented append-on-move behavior.

---

## [2026-12-05] - Multi-Select Bulk CSS Editing

**What We Accomplished:**
- Added link selection in Edit mode and a floating toolbar that remains available while scrolling.
- Bulk CSS editing now reuses the Edit Link popup's styling controls and applies only fields that were changed.
- Added Auto Fit and its scale control to bulk editing, with Auto Fit left unchanged until toggled.
- Kept the format painter available in bulk mode so copied styles can be pasted into the fields for all selected links.
- Improved the display of transparent color fields and removed the extra bulk-edit hint text.
- Shift-click now selects the visual range across groups on the main page, while ranges inside a group popup stay within that popup.
- Edit/delete controls now appear on hover or focus, with the compact edit–select–delete arrangement.
- Updated F1 to refresh an already-open group popup immediately, and restyled its scrollbar to stay visible but subtle.
- Link context-menu copies now appear directly after the source item in its group.
- Kept the original pulsing green viewport frame as the Edit mode indicator.
- Added a Group field to bulk CSS editing so selected links can be moved together.
- Styled the group-picker dropdown scrollbar to match the visible, subdued scrollbar in group popups.

**Files Modified:**
- `index.html` - Bulk mode controls in the Edit Link popup.
- `links-handler.js` - Multi-select, bulk update, Auto Fit, and format painter behavior.
- `convex/functions.ts` - Return the inserted ID from `addLink` so copies can be placed after their source.
- `style.css` - Floating selection toolbar and bulk popup layout.
- `md/FEATURES.md` - Bulk CSS edit usage and behavior.

---

## [2026-07-20] - Link Thumbnail UI Polish & Link Fallback Mechanism

**What We Accomplished:**
- Removed the text label next to the thumbnail refresh checkbox in the edit form, leaving only the checkmark.
- Implemented an automatic failover check for links with multiple URLs. When clicked, it attempts to open the primary URL first. If it is an HTTP/HTTPS URL and unreachable (based on a lightweight `fetch` check with a 5-second timeout), it falls back to the next available URL.
- Added a "Fallback" option chip in the option-chip row next to Note and Folder Picker options.
- The Fallback option chip shows/hides a dropdown containing candidates for the fallback URL (e.g. URL 2, URL 3).

**Files Modified:**
- `index.html` - Removed text label next to edit-link-thumbnail-refresh-enabled checkbox; added fallback option chip and input select container.
- `links-handler.js` - Added reachability checking, fallback handling, fallback options dropdown synchronization, and chip event listeners.

---

## [2026-06-12] - Folder/File Badge & Chip Improvements

**What We Accomplished:**
- Folder badge dot on rendered item now turns **green** when `folder_path` is a file (has extension like `.exe`, `.txt`), stays **orange** for folder paths
- File paths automatically use `openfile:` URI scheme instead of `opendir:` when clicked
- File detection: regex `/\.[^\\/.]+$/` on the path
- Form folder chip turns green (`has-path` CSS class) when a path is typed in the path input
- Tooltip on the badge dot now shows `Open: <path>` instead of the link name

**Files Modified:**
- `links-handler.js` - badge renders `.is-file` class + uses `openfile:` for files; `updateFolderChipColor()` helper; input listeners for both add/edit forms; fixed `openEditLinkPopup` to call color update on load
- `style.css` - `.folder-picker-badge.is-file { background: #4caf50 }`, `.option-chip .option-chip-body.has-path` green style

---

## [2026-06-12] - Icon-Strip Context Menus

**What We Accomplished:**
- Reworked the shared right-click menu into a horizontal icon strip for action menus
- Kept group-pick menus in a vertical list layout so group names remain readable
- Removed duplicate native tooltip bubbles in strip mode and used a single custom tooltip
- Rounded the strip edges so the delete button hover state matches the popup container

**Files Modified:**
- `context-menu.js` - icon-only strip rendering, layout switch, tooltip handling
- `links-handler.js` - action menus now supply icons; group picker uses list layout
- `sidebar-handler.js` - sidebar button menu now uses icons too
- `style.css` - strip/list layout styling, hover states, rounded outer edges

---

## [2026-06-12] - Add Link Payload Now Matches `addLink` Validator

**What We Accomplished:**
- Expanded `functions:addLink` to accept the same note/folder fields already supported by `updateLink`
- Updated the add-link form submit handler to send `note`, `note_enabled`, `folder_picker`, and `folder_path`
- Fixed the `ArgumentValidationError` that occurred when `folder_path` was present in add payloads

**Files Modified:**
- `convex/functions.ts` - added note/folder fields to `addLink` args
- `links-handler.js` - add-link submit now includes note/folder values

---

## [2026-06-11] - openfile: URI Scheme for Local File Links

**What We Accomplished:**
- Extended `open-folder-handler.py` to also register `openfile:` URI scheme (alongside `opendir:`)
- Refactored script: shared `_register_protocol`/`_unregister_protocol` helpers, shared `_decode_uri_path`
- `open_file(uri)` handler: strips `openfile:` prefix, URL-decodes, converts `/` to `\`, calls `os.startfile(path)` → opens with default app
- In `links-handler.js`: replaced the old `file:///` clipboard workaround (copy + open about:blank) with `openfile:C:\path` URI trigger
- Conversion: `file:///C:/path/to/file` → `openfile:C:\path\to\file`
- Re-registered both schemes automatically

**Files Modified:**
- `open-folder-handler.py` - added `openfile:` registration + `open_file()` handler, refactored helpers
- `links-handler.js` - `handleUrlOpening` now uses `openfile:` for `file:///` URLs when running from web

---

## [2026-06-11] - Folder Opener via opendir: URI Scheme

**What We Accomplished:**
- Added `folder_picker` (bool) and `folder_path` (string) fields to schema and `updateLink` args
- Folder chip (folder icon) in edit/add link forms — when enabled shows orange badge; blue dot on chip toggles the `folder_path` text input (hidden by default, same pattern as note chip)
- Orange dot badge at middle-right of item when folder picker is enabled:
  - Click → triggers `opendir:<folder_path>` URI → Windows opens Explorer at that folder
  - Shows notification if no path is set
- Created `open-folder-handler.py`:
  - `--register`: writes `HKCU\Software\Classes\opendir` registry key (no admin needed, idempotent)
  - `--unregister`: removes the registry key
  - Called by Windows with the URI as argument → strips protocol, URL-decodes, runs `explorer.exe`
  - Handles spaces in paths via `urllib.parse.unquote` + list-based `subprocess.Popen`

**Setup:**
```
python open-folder-handler.py --register
```
Chrome shows one-time "Open Python?" prompt — check "Always allow" and click Open Python.

**Files Modified:**
- `open-folder-handler.py` - new file
- `convex/schema.ts` - added `folder_picker`, `folder_path`
- `convex/functions.ts` - added `folder_picker`, `folder_path` to updateLink args
- `index.html` - folder chip + path input in add/edit forms
- `links-handler.js` - badge render, opendir: click handler, load/save fields

---

## [2026-06-11] - Note Field for Link Items

**What We Accomplished:**
- Added `note` and `note_enabled` fields to schema and `updateLink` args
- Note chip (document icon) in edit/add link forms — toggles the badge on the item
- Blue dot indicator on top-right of chip opens/hides the note textarea
- `note_enabled` persists chip state independently of note text (untoggling doesn't erase text)
- Green dot badge (bottom-right of item) when note is enabled:
  - Left-click → copies note to clipboard
  - Right-click → opens quick note edit modal (Save / Clear)
- Note text label removed from chip, icon only

**Files Modified:**
- `convex/schema.ts` - added `note`, `note_enabled` fields
- `convex/functions.ts` - added `note`, `note_enabled` to updateLink args
- `index.html` - note chip + blue dot toggle in add/edit forms, note edit modal
- `links-handler.js` - note badge render, copy on click, edit modal on right-click, load/save fields, `openNoteEditPopup()`
- `style.css` - `.note-badge`, `.note-edit-toggle-btn` styles

---

## [2026-06-11] - Fix: Group Styling/Position Resets on Item Drag-Drop

**Root Cause Diagnosed:**
- Group properties (`top_bg_color`, `group_order`, `collapsible`, etc.) are stored denormalized on every item, but rendering reads only from `items[0]` of each group.
- `updateAllLinks` deletes and re-inserts all links in flat array order, which reassigns `_creationTime`. Frontend sorts by `_creationTime`, so `items[0]` = the item earliest in the flat array for that group.
- After a drag-drop reorder changes the flat array order, a different item can become `items[0]`, causing the group to inherit that item's group property values — changing the CSS styling, `group_order` (position), and layout flags.

**Fix:**
- Added group props normalization step in `reorderLinks()` before saving.
- For each group in the reordered flat array, finds the "canonical" item (most group props set) and copies all group-level fields to every item in that group.
- Ensures `items[0]` always has the correct group props regardless of drag position.

**Files Modified:**
- `links-handler.js` - `reorderLinks()` normalization logic

---

## [2026-05-20] - Top Bar Notification Badges & Cyberpunk Popup Styling

**What We Accomplished:**

**Top Bar Notification Badges:**
- Implemented notification badge system for sidebar (topbar) buttons — ported from old Flask project
- Schema already had `has_notification`, `notification_api`, `mark_seen_api` fields — wired up the UI
- Added "Has Notification Badge" checkbox + two API endpoint inputs to both Add and Edit sidebar button popups
- Badge renders as red pill (top-right of button), hidden when count is 0
- Click handler: if count > 0, confirms then POSTs to `mark_seen_api` before opening URL; if 0, opens URL directly
- `initNotificationBadges()` called after load — fetches counts for all notification buttons on page load
- Added CORS header (`Access-Control-Allow-Origin: *`) to `5011_tv_show/app.py` and `5013_movie_tracker/app.py`
- Added `/api/unseen_count` and `/api/mark_all_seen` routes to `5013_movie_tracker/app.py` (didn't exist before)

**Topbar UI Improvements:**
- Grouped version badge (`v2`) and settings button (⚙️) into a separate left section with a right border separator
- Stacked them vertically (v2 on top, ⚙️ below) to match topbar button height

**Cyberpunk Popup Styling:**
- Applied cyberpunk dark theme to all popups: add/edit link, add/edit sidebar button, edit group, quick-add, reminder
- Black background (`#0a0a0f`), neon green borders/focus glow, red close button, transparent submit with green border
- Custom checkbox/radio styling with neon green fill
- `.add-url-btn` and `.preview-note-button` styled to match

**Files Modified:**
- `style.css` - notification badge CSS, cyberpunk popup styles
- `index.html` - notification fields in add/edit sidebar popups, topbar version+settings grouping
- `sidebar-handler.js` - badge rendering, click handler, `updateButtonNotifications`, `initNotificationBadges`, checkbox toggle wiring, form save/load
- `C:\@delta\ms1\flask\5011_tv_show\app.py` - CORS header
- `C:\@delta\ms1\flask\5013_movie_tracker\app.py` - CORS header + notification API routes

---

## [2026-05-19] - YouTube Notification Bug Fixes & Optimizations

**What We Accomplished:**

**Root Cause Investigation:**
- Confirmed `window.api` was `undefined` at check time (app.js fails to load via `file://` due to CORS on ES modules) — silently blocked all YouTube checks
- Confirmed YouTube RSS feed (`/feeds/videos.xml`) returns 404 for all channels — YouTube has shut it down
- Confirmed 40 channels had `youtube_channel_id` stored correctly but checks never ran

**Fixes:**
- Added `window.convexAction` helper to `links-handler.js` (same string-path pattern as `convexMutation`) — no longer depends on `window.api`
- Removed broken `convexAction` stub that silently returned `undefined`
- Removed `window.api` from the YouTube check guard condition
- Added `window.convexAction` to `app.js` as well for when it loads successfully
- Replaced dead RSS feed with **channel page scraping** — fetches `youtube.com/channel/{id}/videos` and extracts video IDs from embedded JSON using regex
- Fixed empty `youtube_last_video_id` (`""`) being treated as a valid baseline — now treated as "no baseline yet", sets baseline without counting old videos as new
- Fixed check running only once per page load — now runs every **30 minutes** via `setInterval` (first run 3s after load)
- Fixed unconditional `loadLinks()` after check — now only reloads when mutations were actually made
- Fixed local `links` array not being updated after mutation — prevented re-counting on next interval check

**Optimizations:**
- **Parallel fetching** — 5 channels checked simultaneously (batched) instead of sequential awaits
- **Deduplication** — channels sharing the same `channelId + lastVideoId` make only one HTTP request

**Files Modified:**
- `convex/actions.ts` - replaced RSS with channel page scraping
- `links-handler.js` - added `convexAction` helper, fixed check trigger, parallel+dedup logic, baseline handling
- `app.js` - added `window.convexAction` helper

---

## [2026-05-18] - YouTube Update Notifications

**What We Accomplished:**
- Implemented automatic YouTube channel update tracking
- **Backend (Convex):**
    - Updated schema with `youtube_channel_id`, `youtube_last_video_id`, and `youtube_new_video_count`
    - Added `checkYouTubeUpdates` action to fetch channel RSS feeds and count new videos
    - Added `updateYouTubeStatus` mutation to reset counts when channels are visited
- **Frontend:**
    - Modified `links-handler.js` to extract `channelId` during link creation/update
    - Implemented background update check on page load (3s delay)
    - Added bottom-left notification badge showing new video count
    - Implemented auto-reset of video count when clicking a channel link
    - Added per-item YouTube Tracking chip toggle in the edit link form
    - Added matching YouTube Tracking toggle to the add link form
    - Added baseline initialization so enabling tracking does not count old uploads as new
    - Improved channel ID extraction for more YouTube URL/page formats
- **UI/UX:**
    - Styled red notification badges at bottom-left corner of items
    - Added small yellow dot state when tracking is enabled but there are no unseen uploads
    - Fixed oversized edit-link popup width and compact row sizing issues

**Files Modified:**
- `convex/schema.ts` - added YouTube tracking fields
- `convex/functions.ts` - added update/reset mutations
- `convex/actions.ts` - added RSS check action and channelId extraction
- `links-handler.js` - added background checking and badge rendering logic
- `style.css` - added `.link-badge-count` and `.youtube-badge` styles
- `md/FEATURES.md`, `README.md`, `md/UI_UX.md` - documentation updates

---

## [2026-05-15 22:00] - Open in Same Tab, Local File Fix, Version Label

**What We Accomplished:**
- Added "Open links in same tab" toggle to Settings panel (persists in `localStorage` under `myhome-settings.openSameTab`)
- Fixed: links were ignoring `a.target` because `a.onclick` calls `handleUrlOpening()` with hardcoded `window.open(..., '_blank')` — fixed `handleUrlOpening` to read the setting
- Removed chrome-extension-based local file opening (`openLocalFileViaExtension`) from call sites — replaced with: copy URL to clipboard + open `about:blank` new tab (user presses Ctrl+V to navigate)
- Added static version label `<div id="version-badge">v1</div>` in topbar before ⚙️ button — change text before each push to verify GitHub Pages has updated
- Added `set_version.py` — PyQt6 GUI script to change the version label without opening a text editor
- Added `align-items: center` to `.topbar` CSS so version badge aligns with buttons

**Files Modified:**
- `index.html` - "Open links in same tab" checkbox in settings, version badge in topbar
- `links-handler.js` - `handleUrlOpening` respects `openSameTab` setting; local file handling uses copy+open-blank
- `sidebar-handler.js` - local file handling uses copy+open-blank
- `app.js` - added `window.APP_VERSION` constant (unused now, kept for reference)
- `style.css` - `align-items: center` on `.topbar`
- `set_version.py` - new PyQt6 GUI to update version label

*Next session: Continue feature development*

---

## [2026-05-05 01:20] - Custom Password Modal & Various Fixes

**What We Accomplished:**
- Replaced all `prompt()` password dialogs with a custom modal using `<input type="password">` (characters hidden as dots)
- Modal has red border, Cancel/OK buttons, Enter/Escape key support
- Master password now only required when password protect checkbox or password value actually changes (not on every group save)
- Added ⚙️ settings button to topbar (no background, left side) opening a centered panel with red border
- Settings panel: "Hide group names" toggle (persists in localStorage via `body.hide-group-names` CSS class)
- Added section labels to group edit form color rows: "Button Colors", "Button Size & Font", "Popup Colors", "Group Colors"
- Auto Fit toggle for link items (shrinks item box to content size)

**Files Modified:**
- `index.html` - custom password modal, settings button/panel, section labels, auto-fit chip
- `links-handler.js` - async prompt replacements, master password change detection, auto-fit apply
- `style.css` - `body.hide-group-names .link-group > h3 { display:none }`
- `convex/schema.ts`, `convex/functions.ts` - `li_auto_fit` field

*Next session: Continue feature development*

---

## [2026-05-04 15:40] - Auto Fit Toggle for Link Items

**What We Accomplished:**
- Added "Auto Fit" chip toggle in Edit Link form (beside Start on New Line)
- When enabled: removes default `min-width/min-height/padding` from item `li`, sets `width/height: fit-content` so item shrinks to wrap its content exactly
- Added `li_auto_fit: v.optional(v.boolean())` to schema and functions

**Files Modified:**
- `index.html` - Auto Fit option-chip in edit-link form
- `links-handler.js` - load/save/apply li_auto_fit
- `convex/schema.ts`, `convex/functions.ts` - li_auto_fit field

*Next session: Continue feature development*

---

## [2026-05-04 15:10] - Group Password System & UI Overhaul

**What We Accomplished:**
- Redesigned group edit form UI to match link edit form (type-chip, option-chip, SVG icons, compact-size-row color fields)
- Added per-group configurable password (`group_password` field in schema/functions)
- Added master password `182358` that unlocks any group and is required to save group settings or uncheck password protection
- Replaced all `alert()` wrong-password dialogs with `showNotification` toast (no more blocking popups)
- Password input uses `type="password"` (hidden characters)
- Unchecking "Password" chip requires master password — reverts if wrong

**Files Modified:**
- `index.html` - Group edit form redesign, password chip toggle with master password guard
- `links-handler.js` - Master password check on group save, unlock checks accept master password, alert → showNotification
- `convex/schema.ts` - Added `group_password: v.optional(v.string())`
- `convex/functions.ts` - Added `group_password` to updateLink args

*Next session: Continue feature development*

---

## [2026-05-04 14:30] - Format Painter Feature

**What We Accomplished:**
- Added 📋 (copy format) and 🎨 (paste format) buttons to Edit Link popup header
- Captures style fields: color, background-color, li-bg-color, li-hover-color, li-border-color, li-border-radius, border-radius, font-family, font-size, width, height, li-width, li-height
- Removed format painter buttons from all non-link popups (groups, sidebar, quick-add)
- Fixed: moved format painter out of app.js module into a plain `<script>` tag in index.html so it works regardless of Convex module load status

**Files Modified:**
- `index.html` - Added 📋/🎨 buttons to edit-link popup header; added inline format painter script before `</body>`
- `app.js` - Removed format painter code (moved to index.html)
- `style.css` - Added `#format-capture-btn` styles

**Known Issues:**
- None

*Next session: Continue feature development*

---

## [2026-02-25] - Group Styling and Border Resolution

**What We Accomplished:**
- Fixed border visibility for Normal and Box groups (standardized to `2px solid`)
- Removed hardcoded blue fallback from CSS
- Unified styling logic: all group types check both Top and Horizontal color fields
- Global corner radius: Popup Radius now applies to Group Tile corners on dashboard
- Fixed group conversion reference error (Normal ↔ Box ↔ Top)

**Files Modified:**
- `links-handler.js` - Rendering and form logic
- `style.css` - Standardized border rules
- `index.html` - UI labels and cache-busting version string

---

## [2026-02-22] - Chrome Extension, Separator Feature, UI/UX

**What We Accomplished:**
- Fixed Chrome extension 404 error (corrected Convex HTTP API endpoint format)
- Removed default "Inbox" group from extension
- Added visual separators between groups (right-click → Add Separator)
- Added Start on New Line toggle for items and groups
- Fixed context menu positioning (clientX/clientY + viewport boundary detection)
- Fixed image width/height (style.width instead of img.width attribute)
- Quick Add Link: URL auto-focus + remembers last group
- YouTube channel icon detection via oEmbed API

**Files Modified:**
- `chrome-extension/background.js`, `chrome-extension/popup.js`
- `convex/schema.ts` - Added `is_separator`, `start_new_line`, `group_start_new_line`
- `convex/functions.ts` - Updated mutations
- `links-handler.js` - Rendering logic
- `style.css` - Separator styles
- `index.html` - Edit popup checkboxes
- `context-menu.js` - Positioning fix
- `convex/actions.ts` - YouTube oEmbed

---

## [2026-02-21] - Group Order Persistence Fix

**What We Accomplished:**
- Fixed group order not persisting after drag-and-drop
- Unified rendering: `sortedGroupNames` used for all group types (not just Top)
- Stable sorting: secondary alphabetical sort when order values are equal
- Robust group detection: uses `dataset.groupName` regardless of CSS class/nesting
- Increased save delay from 100ms to 300ms

**Files Modified:**
- `links-handler.js` - `renderLinks`, `saveGroupOrder`, `handleGroupDrop`

---

## [2026-02-21] - Phase 2 Advanced Features Complete

**What We Accomplished:**
- Color preview system (live preview as you type, contrast-based text color)
- Advanced SVG styling (proper sizing, color inheritance)
- Dynamic URL field management (add/remove multiple URLs)
- Collapsible form sections using `<details>` tags
- Group Picker Dropdown (▼ button on group inputs)
- Start on New Line for items and groups (separate `group_start_new_line` field)
- Visual separators between groups
- Popup live refresh (updates instantly on edit)
- Loading states, smooth animations, fade-in effects

**Files Modified:**
- `links-handler.js`, `sidebar-handler.js`, `style.css`, `index.html`
- `convex/schema.ts`, `convex/functions.ts`

---

## [2026-02-20] - Box Group Feature

**What We Accomplished:**
- Added Box Group type: compact button inline with other groups, opens popup on click
- Uses `box_group` checkbox in group settings
- Styling via Horizontal Stack Colors section
- Password protection support

**Files Modified:**
- `index.html` - Added Box Group checkbox
- `style.css` - Box group styles
- `links-handler.js` - Box group rendering and click handler

---

## [2026-02-19] - Initial Setup & Core Features

**What We Accomplished:**
- Project initialized with Convex backend
- All core features implemented: Link CRUD, Sidebar CRUD, grouping, drag-and-drop
- Top Group (collapsible) with popup behavior
- Password protection (password: 1823)
- Multiple URLs per link, display types (text, NerdFont, image, SVG)
- Chrome extension for adding links via right-click
- Fixed Convex client initialization issues

**Files Modified:**
- All files (initial creation)

*Next session: Format painter, additional features*
