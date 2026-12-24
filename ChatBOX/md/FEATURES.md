# Feature Specifications

## Project-scoped chats

**Status:** Implemented. Projects follow Terminal_TUI ordering/pins; chats are stored by project. Empty projects have no placeholder text and retain a plus button for creating a chat. **Files:** `app.py`, `templates/index.html`.

## Models and tools

**Status:** Implemented. ChatBOX uses Gemini_CLI's local proxy for Gemini and Codex models, loads its tool catalog/executor, and supports per-chat enabled tools and Full access, Ask approval, and Read-only modes. Tools Manager supports search by name, description, or category. **Files:** `app.py`, `templates/index.html`.

## Composer

**Status:** Implemented. Supports `@` project-file attachments, `$` skills, slash commands, file uploads, image paste, model and effort selection, and a project folder action. **Files:** `templates/index.html`.

## Markdown and math

**Status:** Implemented. Markdown plus KaTeX supports `$...$` / `\(...\)` inline math and `$$...$$` / `\[...\]` display math, with common Gemini LaTeX normalization. Code remains literal. KaTeX 0.16.22 comes from jsDelivr. **File:** `templates/index.html`.
