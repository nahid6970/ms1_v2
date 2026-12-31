# Development Log and Workflow

This file records development process context and points to the complete dated implementation history in [RECENT.md](RECENT.md). Current project behavior is documented in `../core/`; old entries below are retained source notes and should not be read as a current specification.

## Repository documentation workflow (retained from root dev.md)
# Developer Guide

## Project
Gemini CLI is a Python command-line interface for interacting with Gemini models, with integrations for browser automation, Gemini Live, and Pi.

## Development workflow
- Read [AI context](md/AI_CONTEXT.md) for the stable project overview.
- Use [documentation index](md/DOCUMENTATION_INDEX.md) to find feature guides, troubleshooting notes, and history.
- Record development sessions in [RECENT.md](md/RECENT.md) and bug fixes in [PROBLEMS_AND_FIXES.md](md/PROBLEMS_AND_FIXES.md).
- Keep feature behavior and implementation notes with the matching topic docs, summarized in [FEATURES.md](md/FEATURES.md).

## Documentation layout
- `md/`: project documentation, guides, fixes, and logs.
- `skills/`: prompt and workflow documents consumed as skills; retained in place.
- `pi/`: Pi integration documentation; retained alongside that integration.
- `README.md`: user-facing project introduction and usage.

## Retained terminal/input development notes

The full earlier engineering note is preserved below from `md/Recentfixes.md`.

---
# Terminal input and paste handling

## Implemented behavior

- Startup detects Windows, Android Termux, Linux, or another POSIX environment and selects the matching prompt input automatically. The banner and `/device` report the detected environment; old saved `device_mode` preferences do not override detection.
- All platforms use a prompt_toolkit `PromptSession` when prompt_toolkit is installed. This gives Up/Down arrow history navigation, Tab slash-completion, and bracketed-paste handling on Android Termux, Linux, and Windows.
- A single `InMemoryHistory` instance is created once before the REPL loop, pre-seeded with entries loaded from `prompt_history.txt`. The same object is passed to every `read_dynamic_prompt` call so arrow-key history accumulates across the whole session. After each submit, `append_string` adds the new entry so it is immediately available via Up arrow.
- A single `PromptSession` is built by `build_repl_prompt_session` before the REPL loop and passed to `read_dynamic_prompt` on every call. Reusing the session avoids recreating the terminal input object each turn, which was causing instability on some POSIX and SSH-connected terminals. The session's `message` is updated to a fresh lambda each call so the dynamic prompt prefix stays current.
- `append_prompt_history` writes back to `prompt_history.txt` after each submission, keeping the plain-text file as the persistent store across restarts. On next startup the file is read and used to seed a fresh `InMemoryHistory`.
- Windows additionally wraps a `Win32Input` instance (created once inside `build_repl_prompt_session`) and drains queued console events after Enter to combine multiline paste into a single request.
- When prompt_toolkit is **not** installed on POSIX/Termux, the fallback chain is:
  1. `_readline_prompt` — uses Python's built-in `readline` module (always available on Linux/macOS). Loads the current history list into readline so Up/Down arrow works via the standard line editor. Also registers a Tab completer for `/` slash commands.
  2. `read_posix_prompt` — raw bracketed-paste reader, used only when `readline` is also unavailable. Arrow keys and other CSI/SS3 escape sequences are now fully consumed and silently discarded instead of printing garbage bytes.

## What was broken and why

### Issue 1: Arrow keys printed garbage (`^[[A`, `^[[B`) on Android/Linux
`read_posix_prompt` operated in raw terminal mode and used a byte-level state machine to detect bracketed-paste markers (`\x1b[200~` / `\x1b[201~`). When an arrow key sequence arrived (`\x1b[A`), the old code accumulated `\x1b[` (which is a valid prefix of the paste markers), then on the final byte it found no match and called `marker_buffer.clear()` — but only *after* already having reached a branch that could forward the bytes to the display in some edge cases, and never consistently across all terminal multiplexers and SSH clients.

The new code uses a two-state ESC accumulator (`esc_buffer` + `in_csi` flag) that correctly identifies and drains:
- CSI sequences: `ESC [` … final byte in `0x40–0x7E` (covers all arrow/function/navigation keys)
- SS3 sequences: `ESC O` + one final byte (covers F1–F4)
- Plain two-byte ESC sequences
- Bracketed-paste markers (the only sequences actually forwarded)

### Issue 2: No Up/Down history and no Tab completions on Android/Linux without prompt_toolkit
The old POSIX fallback went straight to `read_posix_prompt`, which is a custom raw reader that provides only basic bracketed-paste support. It has no history, no completion, and no line-editing beyond backspace.

The new fallback first tries `_readline_prompt`: it uses Python's built-in `readline` (present on every Linux/macOS Python), loads history, and wires up a Tab completer for `/` commands — all without any extra dependencies.

### Issue 3: `PromptSession` recreated on every REPL turn
The previous REPL loop created a fresh `PromptSession` (and, on Windows, a fresh `Win32Input`) on every single call to `read_dynamic_prompt`. On prompt_toolkit versions that hold internal terminal state, this caused the terminal to reset between turns, breaking keyboard input on some POSIX terminals and SSH sessions.

The fix creates one `PromptSession` via `build_repl_prompt_session` before entering the REPL loop and passes it through as `pt_session`. `read_dynamic_prompt` reuses it every turn, updating only the `message` lambda to keep the dynamic prompt prefix current.

## Verify interactively

Start the CLI. Send a few prompts. Press Up to cycle through them. Type `/` and confirm command completions appear. Paste a multiline block and confirm it appears as one request. Restart the CLI and press Up — previous session prompts should still be available. Check `/device` reports the correct environment.

## Notes on default behavior

- `Escape` key uses prompt_toolkit's default behavior: dismisses the completion menu but may require more than one press depending on the terminal and prompt_toolkit version. This is intentional — the default was preferred over a custom ESC binding.

---

## Input display fixes (prompt width & wrap)

### Issue 4: Words broken mid-word in the input line
`wrap_lines=True` told prompt_toolkit to wrap the input text at the terminal width. This conflicted with the terminal's own hard wrap, causing a double-wrap effect where a word appeared split across lines. Fixed by setting `wrap_lines=False` — the terminal handles its own wrapping naturally.

`ANSI(prompt_provider())` was used as the prompt message, passing a raw escape-code string. Even though `ANSI()` parses escape codes for display measurement, the periodic `refresh_interval=0.25` redraw could cause prompt_toolkit to recompute layout with a stale terminal width estimate mid-input. Fixed by:
- Switching `message` to `FormattedText([("class:prompt-prefix", plain_text)])` — prompt_toolkit knows the exact visual width of the plain text with no escape parsing needed.
- Setting `refresh_interval=0` — eliminates periodic mid-input redraws entirely. The prompt lambda still updates between turns.
- Added `_sgr_to_pt_style()` helper to convert the `prompt_prefix_color` SGR code (e.g. `"1;32"`) to a prompt_toolkit style string (e.g. `"bold ansigreen"`) for the `prompt-prefix` style class.

---

## Response output wrapping

### Issue 5: Words broken mid-word in AI response output
The response text was printed via `print(text)` after `render_markdown_text()` processed the markdown. `render_markdown_text` didn't wrap normal paragraph text — it passed lines through as-is. When the API returned a long paragraph as a single line (common), the terminal hard-wrapped it at its column boundary, splitting words mid-word.

Fixed in `render_markdown_text`:
- **Plain paragraphs** (`else` branch): if `strip_ansi(rendered)` exceeds `term_width`, the plain text is wrapped with `textwrap.wrap(width=term_width, break_long_words=False, break_on_hyphens=False)` and each segment is re-rendered through `_render_inline_markdown`.
- **Bullet points**: wrapped at `term_width - 2` with 2-space indent for continuation lines.
- **Numbered list items**: wrapped at `term_width - prefix_len` with matching indent for continuation lines.
- Code blocks, tables, headings, and blockquotes are left unchanged.
- `term_width` comes from `os.get_terminal_size()` already computed at the top of `render_markdown_text`, so it adapts to terminal resizes between responses.


## Gemini Live desktop app support
- Added `--raw-output` response markers for raw Markdown rendering in chat clients.
- Added `--no-notify` to suppress notification hooks and `--no-memory` to disable the four memory tools for a run.
- App sessions can resume and save the same JSON transcript between one-shot `-p` invocations. When loading a transcript, an explicitly selected `--model` remains active.

