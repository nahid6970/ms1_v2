# Problems & Fixes

## Empty project placeholder — 2026-12-25

**Problem:** Empty expanded projects showed “No chats yet — click +”.

**Fix:** Removed the placeholder. The project row's plus button still creates the first chat.

**File:** `templates/index.html`.

## LaTeX displayed as plain text — 2026-12-24

**Problem:** Markdown responses did not typeset Gemini's common LaTeX delimiters.

**Fix:** Added pinned KaTeX assets, inline/display delimiters, Gemini formula normalization, and horizontally scrollable display equations. Code blocks remain literal.

**Files:** `templates/index.html`, `README.md`. **Limitation:** Requires jsDelivr access.
