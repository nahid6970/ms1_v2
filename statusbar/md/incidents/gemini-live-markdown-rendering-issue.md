# Gemini Live Markdown rendering issue

**Status:** Resolved (2026-12-19) — rebuilt to `gemini-live-app/release/win-unpacked/Gemini Live.exe`.

## Symptoms

- Assistant responses sometimes displayed literal `<br>` text inside table cells and list items, including backtick-wrapped `` `<br>` ``.
- There was excessive vertical space between headings and following content, and between list items.
- Headings immediately following tables needed clearer top separation.

## Root Causes

1. **Literal `<br>` tags:** In the `remark-gfm` AST, bare `<br>` / `<br/>` tags are tokenized as `html` nodes (rendered literally because raw HTML is disabled in `react-markdown`), while backtick-wrapped `` `<br>` `` tags are tokenized as `inlineCode` nodes inside both `tableCell` and `listItem` paragraphs.
2. **Excessive vertical spacing:** `.bubble` in `gemini-live-app/src/style.css` sets `white-space: pre-wrap;`, which `.markdown-content` inherited. Because `remark-rehype` emits `"\n"` text nodes between block elements and after `<br>` tags, every newline rendered as an extra blank line. Headings (`h1`–`h6`), `ol`, and `li` also lacked margin overrides.

## Fixes Applied

1. **`gemini-live-app/src/Markdown.jsx`:** Added a `remarkBrTags` remark plugin (without enabling arbitrary raw HTML) that converts `html`, `inlineCode`, and `text` occurrences of `<br>` / `<br/>` / `<br />` into `{ type: 'break' }` nodes while skipping fenced `code` blocks.
2. **`gemini-live-app/src/style.css`:**
   - Added `.markdown-content { white-space: normal; line-height: 1.45; }` (`pre` retains `white-space: pre`).
   - Added compact margins for `h1`–`h6` (`margin: 18px 0 6px`, `:first-child { margin-top: 0 }`), `p` (`0 0 6px`), `ul`/`ol` (`0 0 6px`), `li` (`2px 0`), `li > p` (`0`), `hr` (`10px 0`), and `table` / `.md-table-wrap` (`10px 0`), with `:last-child { margin-bottom: 0 }`.
3. **Verification:** Verified the `remark-gfm` → `remark-rehype` AST with Node for tables, lists, `<br>`, `<br/>`, `` `<br>` ``, raw HTML (`<b>`), and fenced code blocks. Rebuilt with `npm run build:app`.

## Screenshot reference

The report showed a study-note table about gerunds and participles. Literal `<br>` text appeared in table cells and after list text. The 10-second summary heading and list had large vertical gaps. After the fix, `<br>` renders as actual line breaks, list spacing is compact, and headings after tables have clear `18px` top spacing.
