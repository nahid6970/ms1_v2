# FZF Project Implementation Guide

This document outlines the standard architecture, visual style, and shortcut conventions for the `@delta` script ecosystem. Follow these rules to ensure consistency and avoid common implementation pitfalls.

## 1. Directory & Data Standards
- **Database Location**: All JSON history, bookmarks, and settings must be stored in `C:\@delta\db\FZF_launcher`.
- **Script Location**: Place related scripts in their own subfolder under `C:\Users\nahid\delta\ms1\Runner`.
- **Bookmark Format**: Store as a list of dictionaries to support custom names:
  ```json
  [
    {"path": "C:\\path\\to\\file", "name": "Custom Name"},
    {"path": "C:\\another\\path", "name": ""}
  ]
  ```
- **Unicode**: Always include the following in Python feeders:
  ```python
  if hasattr(sys.stdout, "reconfigure"):
      sys.stdout.reconfigure(encoding="utf-8", errors="replace")
  ```

## 2. Visual Aesthetic (Cyberpunk)
- **FZF Colors**:
  ```bash
  --color=bg:#1e1e1e,fg:#d0d0d0,bg+:#2e2e2e,fg+:#ffffff,hl:#00d9ff,hl+:#00ff00,info:#afaf87,prompt:#d782ff,pointer:#d782ff,marker:#19d600,header:#888888,border:#d782ff
  ```
- **Item Colors (ANSI)**:
  - **Dynamic System**: Configuration is loaded from `config.json`. Defaults:
    - **Normal Folders**: Orange (Index 208)
    - **Bookmarked Folders**: Cyan (Index 51)
    - **Normal Files**: Grey (Index 250)
    - **Bookmarked Files**: Light Green (Index 121)
  - **Management**: Use the System Configurator (F7) to pick colors, manage **Search Roots** (which folders to crawl), and toggle **Folder Visibility** (which folders to hide).
  - **Aesthetics**: Use the **Randomize** button for quick aesthetic generation.
- **Markers**: 
  - Use `* ` (star + space) for bookmarked items.
  - Use `  ` (two spaces) for normal items to maintain alignment.
- **Layout**: Always use `--layout=reverse --border --header-first`.

## 3. Shortcut Conventions
To match existing tools, key bindings must be implemented as follows:

| Key | Action | Implementation Detail |
| :--- | :--- | :--- |
| **Enter** | Primary Action | Use `execute-silent(...) + reload(feeder)` to prevent terminal clearing AND maintain responsiveness on Windows. |
| **?** | Box Help Menu | Use `--no-header` + `--bind=start:toggle-header` + `--bind=?:toggle-header`. Displays the box-style shortcuts menu. |
| **F5** | Bookmark | Use `execute(...)` (not silent) to allow for an interactive custom name prompt. |
| **F6** | Rename | `execute(...)` (Interactive rename prompt) |
| **F7** | System Config | `execute(python configurator_gui.py) + reload(feeder)` |
| **Ctrl-H** | Help GUI | `execute(python configurator_gui.py --help) + reload(feeder)` |
| **Del** | Remove | `execute-silent(python remove_script.py {selection}) + reload(feeder)` |
| **Ctrl-R** | Refresh | `reload(python feeder.py)` |

> **Note**: Avoid using F1 popups. Consolidate all shortcut help into the box-style header toggled by `?`.

## 4. Interactive Console Input within FZF
When using `execute(...)` to prompt for input (e.g., custom bookmark names):
- **Problem**: `fzf` redirects `stdin`, causing `input()` to raise `EOFError`.
- **Solution**: Open the console device directly:
  ```python
  con_path = 'CON' if os.name == 'nt' else '/dev/tty'
  with open(con_path, 'r') as f_in:
      sys.stdout.write("Enter name: ")
      sys.stdout.flush()
      name = f_in.readline().strip()
  ```
- **Cancellation**: Wrap input logic in `try...except KeyboardInterrupt` to handle Ctrl-C gracefully.

## 5. Handling the "Black Window" Issue
When launching a PyQt6 GUI (like a chooser) from within `fzf`:
- **Problem**: `execute(...)` clears the terminal buffer, leaving the user looking at a black screen while the GUI is open.
- **Solution**: Use `execute-silent(...)`. This keeps the `fzf` interface visible in the background while the GUI pops up on top.

## 6. Header Toggling (The "Run.py" Style)
To start with the help header hidden but allow toggling:
1. Define your `help_header` string.
2. Add these flags to `fzf_args`:
   ```python
   "--header-first",
   "--no-header",
   f"--header={help_header}",
   "--bind=?:toggle-header",
   "--bind=start:toggle-header"
   ```

## 7. Multi-Argument Passing
When passing selections to helper scripts, always quote the placeholders to handle spaces:
`python script.py "{1}" "{q}" "{2}"`

## 8. PyQt6 GUI Standards
- **Style**: Use the `CP_` palette (Cyberpunk Yellow: `#FCEE0A`, Cyan: `#00F0FF`, Red: `#FF003C`).
- **Behavior**: Set `Qt.WindowType.WindowStaysOnTopHint` and close the window on `focusOutEvent` or `ActivationChange` for a "popup" feel.
- **Features**:
  - **Randomization**: Include a "🎲 RANDOMIZE" button for quick aesthetic generation.
  - **Hot-Reload**: Include a "↺ RESTART" button for code hot-reloading.
  - **Search Roots**: Use a checklist to manage root directories (crawl/skip).
  - **Folder Visibility**: Use a checklist to hide internal folder names (like `node_modules`).
  - **Shortcuts Table**: Include a searchable table of all terminal keybindings.
