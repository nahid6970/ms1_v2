# AI Studio Usage Tracking & Extension Debugging Notes

**Date:** 2026-12-31  
**Workspace:** `Terminal_TUI` (`ai_studio_extension/` + `browser_backend.py`)

---

## 1. Current Remaining Issues

1. **Delayed / Missing Live UI Updates ("Only updates after refreshing, sometimes 2 refreshes"):**
   - Even after the fixes below, token/turn counts in the Usage UI often do not appear right after a reply finishes until refreshing the AI Studio page (sometimes twice).
2. **Intermittent Turn Skipping:**
   - Observed directly: **2 consecutive turns were skipped completely (neither request count nor tokens incremented), and then the very next turn was counted**.
   - This points to an intermittent gating/race bug in either network-hook matching (`CreateInteraction` / `GetInteractionStream` vs. other RPCs on follow-up turns) or the `pendingTurn` / DOM-fallback guards in `content.js`.

### What IS confirmed working on disk
- Data **is** being saved to `Project_data/_aistudio_web_usage.json` and served accurately by `GET /api/browser/aistudio/usage`:
  - `gemini-helium`: `reqs=29`, `in=4,495,537`, `out=996`
  - `gemini-4-hydrogen`: grew from `reqs=6, in=695,108, out=8,325` → `reqs=17, in=2,239,097, out=15,149` → `reqs=26, in=3,793,845, out=19,921`
- `CreateInteraction` + `GetInteractionStream` network hooks **did** fire in at least one run (`dataset.tuiAisGenCount="1"`, `tuiAisModel="gemini-4-hydrogen"`, `miniUsagePill="26/~4"` / `"27/~4"`).

### Likely Causes Still to Investigate Next Session
1. **Why the open `Usage` tab doesn't redraw live (or needs 2 refreshes):**
   - Check `refreshUsageUi()` (`ai_studio_extension/content.js:1138`), `syncUsageBackend()`, and `applyUsagePayload()` (`ai_studio_extension/content.js:614`).
   - Every `syncUsageBackend()` POST response calls `applyUsagePayload(res); refreshUsageUi();` which replaces `usageState.accounts = res.accounts`. Check for out-of-order async responses or `chrome.storage.local` vs backend hydration races on page load (`loadAiStudioUsage()` runs asynchronously *after* `render()` at startup).
   - Verify whether `render()` inside `refreshUsageUi()` is actually reached while `st.expanded && st.tab === 'usage'`, or whether `activeInp` / `st.enabled` / `aisTracker.pendingTurn` prevents live redraws until `F5`.
   - Note: When the user reloads the extension on `chrome://extensions`, the first `F5` on AI Studio is required to inject the new `aistudio_net_hook.js` + `content.js`; if a second `F5` is still needed *between normal prompts*, inspect `aisTracker.pendingTurn` lifecycle, `GetInteractionStream` `loadend` timing, and `detectLatestTurnFooterTokens()` timing (`.turn-token-label` may render *after* `schedulePendingTurnFinalize` already ran!).
2. **Timing of `.turn-token-label` (`Tokens: 188k IN | 536 OUT | 1.6k THINK`):**
   - AI Studio renders `<span class="turn-token-label">Tokens: ... IN | ... OUT | ... THINK</span>` inside `.author-label` after generation completes.
   - If `.turn-token-label` is inserted slightly *after* `GetInteractionStream` `loadend` + `850ms` stability settle, `detectLatestTurnFooterTokens()` returns `null` at finalize time and only catches up later (or on next turn). Adding a short delayed re-check (e.g. 1.5s–2.5s after finalize) or MutationObserver check for `.turn-token-label` on the finalized turn could catch late footer badges.
3. **Zone.js wrapping `XMLHttpRequest.prototype.send` & follow-up RPC names:**
   - `aistudio_net_hook.js` runs at `document_start` in `world: "MAIN"`. Angular/Zone.js wraps `XMLHttpRequest.prototype.send` afterward (so `XMLHttpRequest.prototype.send.toString()` does not show our hook text even though our wrapper still sits underneath).
   - Need to verify via `performance.getEntriesByType('resource')` whether skipped turns use a different RPC name (e.g. `UpdateInteraction`, `ResumeInteraction`, `GetInteractionStream` without `CreateInteraction`) or fail `extractModelFromBody` (e.g. `modelId` missing or `body` is a `ReadableStream`/unhandled type).
4. **Strict `pendingTurn` & DOM-fallback gating causing skipped turns (`content.js`):**
   - In `net_generate_start` (`content.js:1340`): `(now - aisTracker.lastCountedAt) > 2500 || !aisTracker.pendingTurn || (now - aisTracker.pendingTurn.startedAt) > 15000` can **skip** counting a new `net_generate_start` if the previous `pendingTurn` hasn't finalized yet and is `< 15s` old (e.g. `GetInteractionStream` `loadend` missed or delayed, or quick back-to-back prompts within 2.5s–15s).
   - In `checkAiStudioPageActivity()` DOM fallback (`content.js:1252-1259`):
     - `turnCount === aisTracker.lastTurnCount + 1` requires an exact `+1` jump. If `turnCount` ever advances by `>= 2` (or a Thought/multi-part render happens), `turnCount === lastTurnCount + 1` fails forever and `aisTracker.lastTurnCount` is not caught up in that branch.
     - `inPostGenCooldown` (`(now - aisTracker.lastFinishedAt) < 6000`) and `!aisTracker.pendingTurn` also suppress fallback counting for 6s after any finished turn.

---

## 2. Root Causes Discovered & Fixes Already Applied

### A. Output (`out`) Tokens Stuck at `0`, `5`, `6`, `39`, `353`
1. **Premature finalization on `fetch` header arrival:**
   - `fetch()` resolves on HTTP headers (~200–500ms in), not stream completion. `net_generate_end` cleared `aisTracker.pendingTurn = null` before streaming finished.
   - Even after fixing that, `schedulePendingTurnFinalize()` had a logic bug where `p.lastObservedLen === undefined` + `noReplyAdded === false` (true on the very first character of a new turn) skipped both wait branches and finalized immediately at ~900ms with ~20 chars (`~5 out`).
   - **Fixed in `ai_studio_extension/content.js`**:
     - Added live incremental flushing via `flushPendingTurnTokens(p, { live: true })` inside `checkAiStudioPageActivity()`.
     - Fixed `schedulePendingTurnFinalize()` so `p.lastObservedLen === undefined` always baselines and schedules consecutive stability checks (`850ms` apart, `retries < 60`).
2. **Duplicate turn DOM matching:**
   - `ms-chat-turn` contains `.chat-turn-container`, so `querySelectorAll('ms-chat-turn, .chat-turn-container')` matched every turn twice (e.g. 46 instead of 23).
   - **Fixed in `ai_studio_extension/content.js`**: Prefer `ms-chat-turn` first, fall back to `.chat-turn-container` only if empty.
3. **Separate `Thought` turns & UI chrome in text length:**
   - AI Studio renders reasoning in a separate `<ms-chat-turn>` (`Model ... auto_awesome Thought ... 19.8s`, `hasThoughtChunk: false`) plus footer icons (`edit`, `content_copy`, `more_vert`, `thumb_up`, `thumb_down`, `Tokens: ...`).
   - **Fixed in `ai_studio_extension/content.js`**: Added dedicated `getUsageModelTurn()` that skips Thought-only / timing-only turns and strips buttons/icons/footer/token-badge chrome without affecting `getLatestModelTurn()` (`Grab & Apply` / `Grab & Run`).
4. **Native AI Studio `.turn-token-label` reconciliation:**
   - Added `getLatestModelTurnEl()`, `parseHumanTokenCount()`, and `detectLatestTurnFooterTokens()` in `ai_studio_extension/content.js` using `prevTurnFooterEl` reference identity so finalized turns reconcile to exact `OUT` tokens from `<span class="turn-token-label">`.
5. **Newer AI Studio models use Interactions API, not `GenerateContent`:**
   - Live `performance.getEntriesByType('resource')` probe revealed `gemini-4-hydrogen` calls:
     1. `MakerSuiteService/CreateInteraction`
     2. `MakerSuiteService/CountTokens`
     3. `MakerSuiteService/UpdatePrompt`
     4. `MakerSuiteService/GetInteractionStream`
   - Neither `CreateInteraction` nor `GetInteractionStream` matched `GEN_URL_RE`, so `net_generate_start`/`end` never fired for `gemini-4-hydrogen` (`genCount` stayed `""`).
   - **Fixed in `ai_studio_extension/aistudio_net_hook.js`**: Added `CreateInteraction` to `GEN_URL_RE` (`emitGenerateStart`) and wired `GetInteractionStream` completion to `emitGenerateEnd` (without double-counting turns).

### B. Input (`in`) Tokens Stuck Low (`0` or `13,087` on a `360k+` chat)
- `detectAiStudioContextTokens()` returned the first match with `val >= 0`, so a hidden/placeholder `0` blocked reading the real `ms-token-count`.
- **Fixed in `ai_studio_extension/content.js`**: Switched `detectAiStudioContextTokens()` to take `Math.max` across positive token counters (`parseMaxFrom`), plus backfill at turn end if `p.inTokens === 0`.

### C. Model Flip-Flopping (`Gemini 4 Hydrogen` Reverting Back to `Gemini Helium`)
- **Cause 1:** `TRACK_URL_RE` in `aistudio_net_hook.js` matched `MakerSuiteService`, so background `UpdatePrompt` auto-saves containing old `"models/gemini-helium"` JSON bodies kept overwriting `dataset.tuiAisModel` and firing `net_model`.
- **Cause 2:** `detectAiStudioModel()` in `content.js` checked stale `aisTracker.lastNetModelId` *before* `dataset.tuiAisModel`, so 1s polling kept reverting `CountTokens` and `#usage-model-sel` dropdown changes back to `gemini-helium`.
- **Fixed in `aistudio_net_hook.js` & `content.js`**:
  - Removed `MakerSuiteService` from `TRACK_URL_RE`.
  - Flipped `detectAiStudioModel()` to prefer `dataset.tuiAisModel` over `lastNetModelId`.
  - Added `usageState.manualPinModelId` on `#usage-model-sel` selection and 6s generation protection in `applyDetectedModel()`.

### D. `learned_caps` Crushed to `1` & Undo Clamping (`browser_backend.py`)
- Hitting a limit after 1 turn on another account overwrote `learned_caps["gemini-helium"]` from `23` down to `1`, and `api_browser_aistudio_usage` clamped `in_tokens`/`out_tokens` deltas with `max(0, ...)` breaking negative undo deltas.
- **Fixed in `browser_backend.py`**: Allowed signed `in_tokens`/`out_tokens` deltas (clamped at `0` on totals), changed `learned_caps` updates to `max(prev_learned, today_reqs)`, and removed stale `"gemini-helium": 1` from `Project_data/_aistudio_web_usage.json`.

### E. Other Features Fixed / Added in Same Session
- **Browser JS (`@@RUN: js`) under Trusted Types**: Moved execution to `chrome.userScripts.execute()` (`world: 'MAIN'`) in `background.js` + `manifest.json` (`"userScripts"` permission + `"https://aistudio.google.com/*"`), using `'__tui_started__'` sentinel + `window.postMessage` and preserving `recentErrors` console hooks in `aistudio_net_hook.js`.
- **Minimal pill Copy Prompt button & empty workspaces**: Added `#mini-copy-btn` after Sync in `content.js`, added `@@RUN: js` documentation to `cmFormatGuide()`, and allowed zero-file / empty-workspace `Copy Prompt` and `Inject Prompt`.
- **Git Hub modal toolbar**: Centered and compacted `.git-hub-toolbar` / `.git-hub-tool-btn` in `static/app.css`.

---

## 3. Recommended First Diagnostic Commands for Next Session

Run these two checks in the next chat (wrap in `@@RUN: js` and `@@RUN: python` blocks) right after sending a prompt *without* refreshing:

1. **In Browser JS (`world: 'MAIN'`):**
   - Check `document.documentElement.dataset` (`tuiAisModel`, `tuiAisGenCount`, `tuiAisModelGenAt`).
   - Check `#tui-ais-bridge-host` Shadow DOM: is `.usage-hero` showing stale text compared to `GET /api/browser/aistudio/usage`?
   - Check whether `<span class="turn-token-label">` is already present on the latest `ms-chat-turn` vs when `GetInteractionStream` completed.
   - Check `performance.getEntriesByType('resource')` right after a **skipped** turn to see the exact RPC URL(s) fired on that turn.
   - Log/inspect `aisTracker` (`pendingTurn`, `lastCountedAt`, `lastNetCountedAt`, `lastTurnCount`, `lastFinishedAt`) when a turn skips.
2. **In Python (`browser_backend.py` / disk):**
   - Compare `Project_data/_aistudio_web_usage.json` (`last_used_at`, `today_reqs`, `today_in_tokens`, `today_out_tokens`) against `now_epoch` immediately after a turn finishes *before* refreshing the page—this immediately isolates whether the lag is in **network/DOM capture (`content.js`)** vs **UI re-rendering (`refreshUsageUi()` / `render()`)**.