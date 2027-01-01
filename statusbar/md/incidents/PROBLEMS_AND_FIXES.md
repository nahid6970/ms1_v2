# Problems & Fixes

## [2027-01-01] Mini-mode window sizing and model prompt
**Problem:** The compact window had less room for its controls and used the regular-mode message prompt. **Fix:** Set the mini window to `400×92px` with minimum `340×88px`, clamp content-driven height to `88–260px`, tighten the mini layout, and use `Ask <model>…` while removing a trailing `(Tools)` suffix. Long composer drafts remain internally scrollable. **Files:** `gemini-live-app/electron/main.cjs`, `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`.

## [2026-12-18] Vite assets and Electron blank window
**Problem:** Packaged window was blank/disappeared. **Cause:** Root-relative assets and an unretained BrowserWindow reference. **Fix:** Vite `base: './'`; retain window reference. **Files:** `vite.config.js`, `electron/main.cjs`.

## [2026-12-18] Bridge unavailable
**Problem:** UI loaded without the Gemini bridge. **Cause:** Vite and bridge health were treated as one service; port 8765 was occupied. **Fix:** Bridge moved to 18765 and startup checks each service independently. **Files:** `dev.js`, `server.js`, `src/main.jsx`.

## [2026-12-18] Mic stopped sending audio
**Problem:** Mic appeared active but Gemini stopped responding. **Cause:** Stale call to removed `setSpeaking` threw in the audio callback before sending PCM chunks. **Fix:** Removed stale call and rebuilt. **Files:** `src/main.jsx`.

## [2026-12-18] Borderless window
**Problem:** Native titlebar/edges conflicted with design. **Fix:** Electron `frame:false`, draggable React header, custom close IPC control and edge-to-edge layout. **Files:** `electron/main.cjs`, `electron/preload.cjs`, `src/main.jsx`, `src/style.css`.

## [2026-12-19] Markdown `<br>` text and vertical spacing
**Problem:** Literal `<br>` / `` `<br>` `` appeared in table cells and list items, and headings/lists had large vertical gaps. **Cause:** Bare `<br>` tags parsed as `html` nodes (with raw HTML disabled) and backtick-wrapped `` `<br>` `` parsed as `inlineCode` nodes; `.bubble { white-space: pre-wrap; }` was inherited by `.markdown-content`, turning `remark-rehype` inter-element newlines into blank lines. **Fix:** Added a `remarkBrTags` plugin converting `html`/`inlineCode`/`text` `<br>` tags to `{ type: 'break' }` nodes (skipping fenced code blocks), reset `.markdown-content` to `white-space: normal; line-height: 1.45`, and tuned compact heading/list/table margins (`h1`–`h6`: `18px 0 6px`, tables: `10px 0`). **Files:** `gemini-live-app/src/Markdown.jsx`, `gemini-live-app/src/style.css`.

## [2026-12-19] Corrupted UTF-8 icons and punctuation in UI
**Problem:** Header spark icon (`âœ³`), input placeholder ellipsis (`â€¦`), status dots (`Â·`), font toggle minus (`âˆ’`), and checkmark (`âœ“`) rendered as mojibake. **Cause:** UTF-8 bytes in `src/main.jsx` had been saved as Windows-1252 mojibake. **Fix:** Replaced all 12 mojibake occurrences with proper UTF-8 characters (`✳`, `…`, `·`, `−`, `✓`) and rebuilt. **Files:** `gemini-live-app/src/main.jsx`.

## [2026-12-19] Voice-mode auto-scroll skipped
**Problem:** Chat sometimes stopped auto-scrolling during voice responses. **Cause:** Spoken user transcripts did not reset `shouldAutoScrollRef`, synchronous scrolling ran before KaTeX/table reflow, and the `80px` threshold was tight for large chunks. **Fix:** Reset `shouldAutoScrollRef` on spoken user transcripts, follow up with `requestAnimationFrame`, and widened the threshold to `120px`. **Files:** `gemini-live-app/src/main.jsx`.

## [2026-12-19] Wake-word mode bypassed or failed on non-ASCII words
**Problem:** Wake mode let the first utterance through without the wake word, re-armed incorrectly on mode switch, and failed for non-ASCII wake words. **Cause:** `wakeArmedRef` started as `true`, clicking the Wake button set it to `true`, and the regex used ASCII-only `\b`. **Fix:** Initialized `wakeArmedRef` to `micMode !== 'wake'`, disarmed on switching to Wake mode, and replaced `\b` with Unicode-aware `(?:^|[^\p{L}\p{N}])...(?:$|[^\p{L}\p{N}])` (`iu`). **Files:** `gemini-live-app/src/main.jsx`.

## [2026-12-19] Loading status scrolled out of view
**Problem:** `#tool-loading-status` stopped showing once the conversation grew past the viewport height. **Cause:** It was rendered at the top of the scrollable `#conversation-view` container before all messages. **Fix:** Moved `#tool-loading-status` outside `#conversation-view` directly above `<footer>` with `flex: none` and `role="status"`. **Files:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`.

## [2026-12-19] CLI/Text auto-scroll stopped partway on tall replies
**Problem:** After a long CLI/Text reply arrived, the chat sometimes stopped partway down instead of scrolling to the bottom. **Cause:** Checking only `scrollHeight - scrollTop - clientHeight < 120` flipped `shouldAutoScrollRef` to `false` when a tall `textReply` jumped `scrollHeight` or when `toolStatus` resized `.chat`. **Fix:** Tracked `lastScrollTopRef` so auto-scroll only disables when the user actually scrolls up (`el.scrollTop < lastScrollTopRef.current - 2`), ran scroll in `useEffect([messages, toolStatus])`, and used double `requestAnimationFrame` + a `120ms` follow-up. **Files:** `gemini-live-app/src/main.jsx`.

## [2026-12-21] Composer model label, end-wake draft, and typing responsiveness
**Problem:** The composer placeholder always said “Message Gemini”; recovered end-wake speech could appear in the textarea but Send read a stale ref; fast typing lagged as every keystroke rerendered the entire chat; and the textarea resize observer watched the `value` attribute, which does not change for normal textarea edits. **Fix:** Show the selected model in the placeholder; synchronize the end-wake draft into both the DOM draft ref and React draft state; use native textarea input updates for ordinary typing and reserve React state updates for external draft changes (history/end-wake); resize after draft or mini-mode changes. The end-wake-to-input option deliberately stages recovered text for review and manual send. **Files:** `gemini-live-app/src/main.jsx`.

## [2026-12-21] Mini-mode long draft clipping
**Problem:** A long draft made the compact window awkward and could crowd the send/mic controls. **Fix:** Cap the mini textarea at `80px`, allow internal vertical scrolling, and recalculate mini window height as the draft changes. Full mode retains its `160px` cap. **Files:** `gemini-live-app/src/main.jsx`, `gemini-live-app/src/style.css`.
