# Compact Dark Popover & Tool-Panel UI/UX Pattern

A reusable, framework-agnostic design and CSS/HTML pattern for compact dark-mode floating popovers and tool panels (e.g., prompt builders, batch processors, quick inspectors, or multi-step utility drawers).

---

## Visual Hierarchy & Anatomy

```
┌───────────────────────────────────────────────────────────┐
│ [Badge] Title  (context-pill)     [ Mode A | Mode B ]  ✕  │  ← Unified Header
├───────────────────────────────────────────────────────────┤
│ [🔍 Filter items…          ] [All] [None] [Filter] [↻]   │  ← Search + Chip Toolbar
├───────────────────────────────────────────────────────────┤
│ 12 / 48 selected · 4 shown                  3 excluded    │  ← Summary Row
│ ☑ src/components/Panel.tsx                       [TSX]    │  ← Checked Row (highlighted)
│ ☑ src/styles/tokens.css                          [CSS]    │
│ ☐ src/utils/format.ts                            [TS]     │  ← Unchecked Row
├───────────────────────────────────────────────────────────┤
│ ┌───────────────────────────────────────────────────────┐ │
│ │ TASK / INSTRUCTIONS                          Optional │ │  ← Section Card
│ │ Describe what should happen…                          │ │
│ └───────────────────────────────────────────────────────┘ │
├───────────────────────────────────────────────────────────┤
│ [ ⚡ Primary Action      ] [ 📋 Secondary ] [ Model ▾ ]   │  ← Action Footer
└───────────────────────────────────────────────────────────┘
```

---

## Design Principles

1. **Single-row unified header** — Combine the title, context badge (e.g., active project/branch), segmented mode toggle, and close button on one line instead of stacking a title bar above full-width tabs.
2. **Dark surface layering** — Use subtle luminance steps (`#020617` recessed cards → `#0f172a` header → `#111827` panel body) with `rgba(255,255,255,0.06–0.12)` hairlines instead of heavy opaque borders.
3. **Checked-first sorting & state tinting** — In multi-select lists, keep selected items pinned to the top and give them a faint accent fill (`rgba(34,211,238,0.06)`) and border (`rgba(34,211,238,0.14)`).
4. **Compact chip controls** — Keep secondary list actions (All, None, Exclude, Refresh) as `24px` pill/chip buttons inline with the search box.
5. **Icon + label consistency** — Pair primary and ghost footer buttons (`31px` height) with crisp `12px` inline SVGs (`stroke="currentColor"`), and preserve `innerHTML` when temporarily swapping to a loading label.
6. **Table/code wrapping discipline** — For any adjacent code/diff viewer inside a modal or panel, use `table-layout: fixed` with fixed-width line-number columns and `white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;` when wrapping is toggled on.

---

## Reusable CSS

```css
/* ── Container ── */
.tool-popover {
    position: fixed;
    bottom: 36px;
    right: 24px;
    width: 480px;
    max-width: 96vw;
    max-height: min(600px, calc(100dvh - 50px));
    display: none;
    flex-direction: column;
    overflow: hidden;
    border-radius: 12px;
    background: linear-gradient(180deg, rgba(17, 24, 39, 0.98) 0%, rgba(11, 16, 28, 0.99) 100%);
    border: 1px solid rgba(56, 189, 248, 0.22);
    box-shadow: 0 -10px 36px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.03) inset;
    z-index: 600;
}
.tool-popover.show { display: flex; }

/* ── Unified Header ── */
.tp-header {
    padding: 10px 14px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    background: rgba(15, 23, 42, 0.75);
    flex-shrink: 0;
}
.tp-title-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}
.tp-title-badge {
    width: 24px;
    height: 24px;
    border-radius: 7px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: rgba(34, 211, 238, 0.12);
    border: 1px solid rgba(34, 211, 238, 0.28);
    color: #22d3ee;
    flex-shrink: 0;
}
.tp-context-pill {
    font-size: 0.68rem;
    font-family: 'Fira Code', monospace;
    color: #94a3b8;
    background: rgba(148, 163, 184, 0.09);
    border: 1px solid rgba(148, 163, 184, 0.18);
    padding: 1px 7px;
    border-radius: 999px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 190px;
}

/* ── Segmented Mode Switcher ── */
.tp-segmented {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: 7px;
    background: rgba(2, 6, 23, 0.65);
    border: 1px solid rgba(255, 255, 255, 0.08);
}
.tp-seg-btn {
    padding: 4px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: #64748b;
    font-size: 0.71rem;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: all 0.15s;
}
.tp-seg-btn:hover { color: #e2e8f0; }
.tp-seg-btn.active {
    background: rgba(34, 211, 238, 0.16);
    color: #22d3ee;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
}

/* ── Search + Chip Toolbar ── */
.tp-toolbar {
    padding: 8px 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: rgba(15, 23, 42, 0.35);
    flex-shrink: 0;
}
.tp-search-box {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    background: rgba(2, 6, 23, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 6px;
    padding: 0 8px;
    height: 26px;
    transition: border-color 0.15s;
}
.tp-search-box:focus-within { border-color: rgba(34, 211, 238, 0.6); }
.tp-search-box input {
    flex: 1;
    min-width: 0;
    background: none;
    border: none;
    outline: none;
    color: #f1f5f9;
    font-size: 0.72rem;
    font-family: inherit;
}
.tp-chip-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.1);
    color: #94a3b8;
    font-size: 0.67rem;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: all 0.15s;
    white-space: nowrap;
}
.tp-chip-btn:hover {
    border-color: rgba(34, 211, 238, 0.45);
    color: #f1f5f9;
    background: rgba(34, 211, 238, 0.08);
}
.tp-chip-btn.warn:hover,
.tp-chip-btn.warn.active {
    border-color: rgba(249, 115, 22, 0.55);
    color: #fb923c;
    background: rgba(249, 115, 22, 0.12);
}

/* ── Scrollable Checklist ── */
.tp-list-scroll {
    flex: 1;
    overflow-y: auto;
    max-height: 195px;
    min-height: 72px;
    padding: 6px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    scrollbar-width: thin;
    scrollbar-color: #334155 transparent;
}
.tp-list-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 7px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 0.74rem;
    color: #e2e8f0;
    border: 1px solid transparent;
    transition: background 0.12s, border-color 0.12s;
}
.tp-list-row:hover { background: rgba(255, 255, 255, 0.04); }
.tp-list-row.checked {
    background: rgba(34, 211, 238, 0.06);
    border-color: rgba(34, 211, 238, 0.14);
}
.tp-item-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: 'Fira Code', monospace;
    font-size: 0.72rem;
}
.tp-item-tag {
    font-size: 0.61rem;
    font-family: 'Fira Code', monospace;
    padding: 0 5px;
    border-radius: 4px;
    background: rgba(148, 163, 184, 0.1);
    color: #94a3b8;
    flex-shrink: 0;
    text-transform: uppercase;
}

/* ── Section Card & Footer ── */
.tp-section-card {
    margin: 8px 12px 0;
    padding: 8px 10px;
    background: rgba(2, 6, 23, 0.45);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 8px;
    flex-shrink: 0;
}
.tp-section-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.66rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #64748b;
    margin-bottom: 5px;
}
.tp-footer-bar {
    padding: 10px 12px 11px;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
}
.tp-primary-btn {
    flex: 1;
    height: 31px;
    padding: 0 12px;
    background: linear-gradient(135deg, #0891b2 0%, #0e7490 100%);
    border: 1px solid rgba(34, 211, 238, 0.35);
    border-radius: 7px;
    color: #fff;
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: filter 0.15s;
}
.tp-primary-btn:hover { filter: brightness(1.1); }
.tp-primary-btn:disabled { opacity: 0.6; cursor: wait; }
.tp-ghost-btn {
    height: 31px;
    padding: 0 11px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 7px;
    color: #94a3b8;
    font-size: 0.74rem;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    transition: all 0.15s;
    white-space: nowrap;
}
.tp-ghost-btn:hover {
    border-color: rgba(34, 211, 238, 0.5);
    color: #f1f5f9;
    background: rgba(34, 211, 238, 0.08);
}
```

---

## Behavior Notes

- **Live search + checked-first ordering**: Filter the array with `filterQuery` before rendering, then concatenate `[...checked, ...unchecked]`. Update summary counts against the full list (`X / Y selected · Z shown`) so users don't lose track of off-filter selections.
- **Restoring icon buttons after async work**: Save `const origHtml = btn.innerHTML;` before setting `btn.textContent = 'Loading…'`, and restore with `btn.innerHTML = origHtml;` in `finally`.
- **Line-wrapping toggle in code/diff tables**: Store a boolean in `localStorage`, reflect it on an icon-only header button (`aria-pressed="true|false"` + accent border/tint), and set `table-layout: fixed` with fixed line-number column widths (`40px`) so `pre-wrap` + `overflow-wrap: anywhere` wraps inside the container rather than stretching the table.

---

## PyQt6 / PySide6 Equivalent (Desktop Python GUI)

You can implement the exact same compact dark tool-panel anatomy in **PyQt6** (or **PySide6**) using a frameless/rounded `QWidget` or `QDialog` with `Qt.WindowType.Popup` / `Tool`, a `QStackedWidget` driven by a segmented `QButtonGroup`, and QSS styling matching the same luminance layers and `#22d3ee` cyan accent.

### Widget Tree Mapping

| Web Pattern | PyQt6 / PySide6 Widget |
|---|---|
| `.tool-popover` | `QFrame` inside a translucent frameless `QDialog` / `QWidget` (`WA_TranslucentBackground`) |
| `.tp-header` + `.tp-segmented` | `QHBoxLayout` + `QButtonGroup(exclusive=True)` with checkable `QPushButton`s (`#tpSegBtn`) + `QStackedWidget` |
| `.tp-search-box` | `QLineEdit` with `setClearButtonEnabled(True)` + `QAction` search icon |
| `.tp-chip-btn` | Compact `QPushButton` (`fixedHeight=24`) with `setObjectName("tpChip")` |
| `.tp-list-scroll` + `.tp-list-row` | `QListWidget` (or `QScrollArea` + `QVBoxLayout` of `QFrame` rows with `QCheckBox` + `QLabel` tag) |
| `.tp-section-card` | `QFrame#tpCard` containing a `QLabel` header + `QPlainTextEdit` |
| `.tp-footer-bar` | `QHBoxLayout` with `#tpPrimaryBtn`, `#tpGhostBtn`, and `QComboBox` |
| Diff / code line-wrap toggle | `QPlainTextEdit.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)` vs `NoWrap` |

### Reusable PyQt6 QSS Stylesheet

```python
COMPACT_DARK_PANEL_QSS = """
QFrame#tpRoot {
    background-color: #0b101c;
    border: 1px solid rgba(56, 189, 248, 80);
    border-radius: 12px;
}
QFrame#tpHeader {
    background-color: rgba(15, 23, 42, 210);
    border-bottom: 1px solid rgba(255, 255, 255, 18);
    border-top-left-radius: 12px;
    border-top-right-radius: 12px;
}
QLabel#tpContextPill {
    color: #94a3b8;
    background-color: rgba(148, 163, 184, 24);
    border: 1px solid rgba(148, 163, 184, 48);
    border-radius: 9px;
    padding: 1px 8px;
    font-family: "Fira Code", "Consolas", monospace;
    font-size: 11px;
}
QFrame#tpSegmented {
    background-color: rgba(2, 6, 23, 170);
    border: 1px solid rgba(255, 255, 255, 20);
    border-radius: 7px;
}
QPushButton#tpSegBtn {
    background: transparent;
    border: none;
    border-radius: 5px;
    color: #64748b;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 10px;
}
QPushButton#tpSegBtn:hover { color: #e2e8f0; }
QPushButton#tpSegBtn:checked {
    background-color: rgba(34, 211, 238, 42);
    color: #22d3ee;
}
QLineEdit#tpSearch {
    background-color: rgba(2, 6, 23, 150);
    border: 1px solid rgba(255, 255, 255, 24);
    border-radius: 6px;
    color: #f1f5f9;
    padding: 3px 8px;
    font-size: 12px;
}
QLineEdit#tpSearch:focus { border-color: rgba(34, 211, 238, 160); }
QPushButton#tpChip {
    background-color: rgba(255, 255, 255, 8);
    border: 1px solid rgba(255, 255, 255, 26);
    border-radius: 5px;
    color: #94a3b8;
    font-size: 11px;
    padding: 2px 8px;
}
QPushButton#tpChip:hover {
    border-color: rgba(34, 211, 238, 120);
    color: #f1f5f9;
    background-color: rgba(34, 211, 238, 22);
}
QListWidget#tpList {
    background: transparent;
    border: none;
    outline: none;
    font-family: "Fira Code", "Consolas", monospace;
    font-size: 12px;
}
QListWidget#tpList::item {
    color: #e2e8f0;
    padding: 4px 6px;
    border-radius: 6px;
    border: 1px solid transparent;
}
QListWidget#tpList::item:hover { background-color: rgba(255, 255, 255, 10); }
QListWidget#tpList::item:selected {
    background-color: rgba(34, 211, 238, 18);
    border: 1px solid rgba(34, 211, 238, 40);
}
QFrame#tpCard {
    background-color: rgba(2, 6, 23, 120);
    border: 1px solid rgba(255, 255, 255, 18);
    border-radius: 8px;
}
QPlainTextEdit#tpText {
    background: transparent;
    border: none;
    color: #f1f5f9;
    font-size: 12px;
}
QPushButton#tpPrimaryBtn {
    background: qlineargradient(x1:0, y1:0, x2:1, y2:1, stop:0 #0891b2, stop:1 #0e7490);
    border: 1px solid rgba(34, 211, 238, 90);
    border-radius: 7px;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    padding: 6px 12px;
}
QPushButton#tpPrimaryBtn:hover { background: #0891b2; }
QPushButton#tpGhostBtn {
    background-color: rgba(255, 255, 255, 8);
    border: 1px solid rgba(255, 255, 255, 30);
    border-radius: 7px;
    color: #94a3b8;
    font-size: 12px;
    padding: 6px 11px;
}
QPushButton#tpGhostBtn:hover {
    border-color: rgba(34, 211, 238, 130);
    color: #f1f5f9;
    background-color: rgba(34, 211, 238, 22);
}
QScrollBar:vertical {
    background: transparent;
    width: 7px;
}
QScrollBar::handle:vertical {
    background: #334155;
    border-radius: 3px;
    min-height: 24px;
}
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical { height: 0; }
"""
```

### Other Python GUI Options

- **PySide6** — Drop-in equivalent to PyQt6 (same QSS and widget tree; LGPL-friendly).
- **CustomTkinter** — Good for quick modern dark cards (`CTkFrame`, `CTkSegmentedButton`, `CTkScrollableFrame`), though less pixel-precise for translucent borders/gradients than QSS.
- **Textual (TUI)** — If building a terminal-native Python app instead of a desktop window, the same layout maps directly to `Header` + `TabbedContent`/`ContentSwitcher` + `Input` + `SelectionList` + `TextArea` using `.tcss` with `#0b101c` / `#22d3ee`.

