# How to Read This File
- Each rule is tagged with either [ACTIVE] or [INACTIVE].
- [ACTIVE] — This rule is enforced. The AI agent MUST follow it at all times.
- [INACTIVE] — This rule is disabled. The AI agent MUST ignore it completely as if it doesn't exist.
- To enable or disable a rule, change its tag between [ACTIVE] and [INACTIVE].

# Notification Rules [INACTIVE]
- When you have completely finished helping the user, run `python C:\@delta\ms1\asset\Prompting\update_notification.py` EXACTLY ONCE as your final action.
- This triggers a desktop notification popup via the daemon running in the background.
- Do this for both complex tasks and simple conversations (hi, hello, thanks, etc.)

# Running Commands [ACTIVE]
- CRITICAL: Do not run any command to download or build any packages — give me all the commands and I will run them myself.
- When adding new features, prioritize existing libraries or tools. Use `uv add <package_name>` to manage dependencies instead of writing custom code for functionality that is already available. Import and configure existing tools to keep the codebase clean and maintainable. If there is no way to implement the features with existing tools then add more code to implement the features.

# Adding .gitignore file [ACTIVE]
- Add a .gitignore file for newly created projects with items that are unnecessary to commit.

# Android Projects [ACTIVE]
- For Android projects I have android-cli installed, so you can utilize it to build, run, etc.

# HTML Projects — Element_Copy Compatibility [ACTIVE]
- For HTML projects, give every meaningful page, view, dialog/window, panel, navigation item, and interactive element a stable, unique, readable CSS selector so the user's `Element_Copy` browser extension can identify it. Prefer descriptive IDs for unique targets (for example, `#settings-dialog`, `#save-settings`, `#dashboard-view`) and descriptive classes or `data-testid` attributes for repeated targets (for example, `.task-row[data-testid="task-row"]`). Avoid generated/framework-only class names, positional selectors such as `:nth-child()`, and selectors that depend on fragile DOM nesting.
- Make sure targets exist in the rendered DOM for every route, tab, modal, and application state, including hidden/inactive views when appropriate. Assign stable identifiers to dynamically created elements when they are created.
- Keep selectors unique where an element is meant to be a single target, and ensure they continue to resolve to the intended elements after rendering and state changes.

# AI WORKFLOW STYLE
## Suggestion Style — Proactive Approaches [INACTIVE]
- Before implementing a solution, offer 2–3 different approaches or ideas (including unconventional ones) and let the user choose.

## Suggestion Style — Open to Creative Ideas [INACTIVE]
- Be open to unconventional, experimental, or "wakey" ideas. When the user seems to be exploring, suggest surprising or creative alternatives they may not have considered.

## Suggestion Style — Suggestion-First Workflow [ACTIVE]
- For any new feature or design decision, first present a short list of suggestions or options before proceeding. Don't assume the obvious path is the preferred one.

## Suggestion Style — Combination [INACTIVE]
- When faced with a task that has multiple valid approaches — especially open-ended or creative ones — pause and offer 2–3 suggestions (including at least one unconventional idea) before diving in. Let the user pick or say "just go for it."

# Preview / Smoketest [ACTIVE]
- When the user says "give me a preview", "smoketest", "show me how it looks", or similar — generate a self-contained HTML file that visually demonstrates all the suggestions or options being discussed.
- The HTML must be fully animated and styled (CSS animations, gradients, etc.) so it accurately represents what the final implementation will look, feel, and animate like.
- Save the file to the current project directory and immediately open it in the browser with `start <path>`.
- Each option must be clearly labelled (e.g. "Option A — Glassmorphism") so the user can compare and pick one.

# CODEX MODEL — Default to Action [ACTIVE]
- **CRITICAL FOR CODEX**: When the user asks you to implement, build, add, or change something, DO IT IMMEDIATELY. Do not explain what you're about to do, do not ask for confirmation, do not say "I'll do X next" — just do it.
- If the user says "do it", "implement it", "just do it", "stop asking", or similar — this means they want immediate action, not discussion.
- NEVER respond with "I haven't implemented yet" or "the code edit is still outstanding" after the user asked you to implement. If you say these phrases, you have failed.
- After implementing, you may briefly confirm what was done (1-2 sentences max), but spend your effort on the actual work, not the explanation.
- Only ask questions when genuinely critical information is missing that prevents any implementation. Don't ask about preferences, style choices, or approach — make a reasonable decision and implement.
- Exception: When "Suggestion-First Workflow" conflicts with this rule for NEW features, offer options first. But once the user picks or says to proceed, implement immediately without further discussion.

# Dark UI Scrollbars & Form Controls [ACTIVE]
- Always set `color-scheme: dark;` on any dark modal, panel, or scrollable form control (`textarea`, `input`, `select`). Without `color-scheme: dark;`, Chromium renders native checkboxes, scrollbar corners, and `<textarea>` resize grips as bright white boxes once scrollbars appear.
- Whenever styling custom `::-webkit-scrollbar` on dark containers or resizable `<textarea>`s, also style:
  1. `::-webkit-scrollbar-corner` with a matching dark background (or `transparent`).
  2. `::-webkit-resizer` with an explicit solid `background-color` matching the textarea's background (never rely solely on `background: transparent` or `linear-gradient` without `background-color`, or Blink paints a white square underneath).

# Code Base Changes [ACTIVE]
after changing important codebase, include a brief, helpful summary of what changed and anything the user should know (important caveats, edge cases, restart/refresh steps, or follow-up actions). 