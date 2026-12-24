# UI/UX Design

## Layout

Dark, compact workspace: project/chat sidebar, message history, and composer. The visual style follows Terminal_TUI while keeping chat controls in the composer footer.

## Interaction details

- Empty projects show no instructional placeholder; use the project row's **+** action to start a chat.
- The project row's **+** action appears on hover or keyboard focus without taking space while hidden; category badges stay visible.
- The wrench and enabled tool count share a blue Tools control.
- Access mode is visually differentiated: red Full access, amber Ask approval, blue Read-only.
- Tool Manager search filters tool name, description, and category.
- Display math uses a styled panel with horizontal scrolling for wide equations.

## Accessibility and automation

Use native buttons, labels, and accessible names. Give meaningful interactive elements stable, descriptive IDs or data attributes; avoid positional selectors.
