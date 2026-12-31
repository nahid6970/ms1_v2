#!/usr/bin/env python3
"""Interactive transparent screen-annotation & painting overlay (PyQt6).

Features:
- Tools: Pen, Pencil, Marker (semi-transparent highlighter), Line, Arrow, Rect, Ellipse, Text, Eraser
- Color palette + custom color picker
- Adjustable stroke width (slider + presets + mouse wheel)
- Undo / Redo / Clear / Save full virtual-desktop screenshot with annotations (PNG)
- Real Win32 click-through mode (separate floating toolbar stays clickable!)
- Per-monitor physical-to-logical DPI coordinate mapping for AI drawing IPC
- Keyboard shortcuts: 1-9 tools, F8 click-through, Ctrl+Z undo, Ctrl+Y redo, Ctrl+S save, C clear, Tab toggle toolbar, Esc quit
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PyQt6.QtCore import QPointF, QRect, QRectF, Qt, QTimer
from PyQt6.QtGui import (
    QColor,
    QCursor,
    QFont,
    QGuiApplication,
    QImage,
    QKeySequence,
    QPainter,
    QPainterPath,
    QPen,
    QPixmap,
    QPolygonF,
    QShortcut,
)
from PyQt6.QtWidgets import (
    QApplication,
    QColorDialog,
    QHBoxLayout,
    QInputDialog,
    QLabel,
    QPushButton,
    QSlider,
    QWidget,
)


PRESET_COLORS = [
    ("#FF3B30", "Red"),
    ("#FF9500", "Orange"),
    ("#FFD60A", "Yellow"),
    ("#30D158", "Green"),
    ("#00D1FF", "Cyan"),
    ("#0A84FF", "Blue"),
    ("#BF5AF2", "Purple"),
    ("#FF2D55", "Pink"),
    ("#FFFFFF", "White"),
    ("#1C1C1E", "Black"),
]

TOOL_DEFS = [
    ("pen", "Pen", "1"),
    ("pencil", "Pencil", "2"),
    ("marker", "Marker", "3"),
    ("line", "Line", "4"),
    ("arrow", "Arrow", "5"),
    ("rect", "Rect", "6"),
    ("ellipse", "Ellipse", "7"),
    ("text", "Text", "8"),
    ("eraser", "Erase", "9"),
]


class ScreenPaintOverlay(QWidget):
    def __init__(self, save_dir: Optional[Path] = None) -> None:
        super().__init__()
        self.save_dir = Path(save_dir) if save_dir else Path(__file__).parent / "screenshots"
        self.tool = "pen"
        self.color = QColor("#FF3B30")
        self.brush_width = 4
        self.drawing = False
        self.click_through = False
        self._closing = False
        self._toolbar_visible = True
        self.last_point = QPointF()
        self.start_point = QPointF()
        self.current_point = QPointF()
        self.active_path: Optional[QPainterPath] = None
        self.strokes: List[Dict] = []
        self.redo_stack: List[Dict] = []

        # Full virtual desktop geometry so multi-monitor works.
        desktop_rect = QRect()
        screens = QGuiApplication.screens()
        for screen in screens:
            desktop_rect = desktop_rect.united(screen.geometry())
        if desktop_rect.isNull():
            desktop_rect = QRect(0, 0, 1920, 1080)
        self.setGeometry(desktop_rect)

        self.setWindowTitle("Screen Paint Overlay")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_NoSystemBackground, True)
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)

        # High-DPI offscreen ARGB canvas so strokes stay crisp on scaled displays.
        self._canvas_dpr = max((float(s.devicePixelRatio() or 1.0) for s in screens), default=1.0)
        self.canvas = QImage(
            max(1, int(round(self.width() * self._canvas_dpr))),
            max(1, int(round(self.height() * self._canvas_dpr))),
            QImage.Format.Format_ARGB32_Premultiplied,
        )
        self.canvas.setDevicePixelRatio(self._canvas_dpr)
        self.canvas.fill(Qt.GlobalColor.transparent)

        self._build_toolbar()
        self._bind_shortcuts(self)
        self._bind_shortcuts(self.toolbar_window)

        # Live IPC command queue so AI agents (Gemini/Codex) can draw directly on screen.
        self.cmd_file = self.save_dir / ".paint_commands.jsonl"
        self.pid_file = self.save_dir / ".paint_overlay.pid"
        self._cmd_offset = 0
        self._init_ipc()
        self._ipc_timer = QTimer(self)
        self._ipc_timer.timeout.connect(self._poll_commands)
        self._ipc_timer.start(80)

    def _init_ipc(self) -> None:
        try:
            self.save_dir.mkdir(parents=True, exist_ok=True)
            self.pid_file.write_text(str(os.getpid()), encoding="utf-8")
            if self.cmd_file.exists():
                self._cmd_offset = self.cmd_file.stat().st_size
        except Exception:
            pass

    def showEvent(self, event) -> None:
        super().showEvent(event)
        if self._toolbar_visible and not self.toolbar_window.isVisible():
            self.toolbar_window.show()
        self.toolbar_window.raise_()

    def closeEvent(self, event) -> None:
        if self._closing:
            super().closeEvent(event)
            return
        self._closing = True
        try:
            self.toolbar_window.close()
        except Exception:
            pass
        try:
            if self.pid_file.exists() and self.pid_file.read_text(encoding="utf-8").strip() == str(os.getpid()):
                self.pid_file.unlink()
        except Exception:
            pass
        super().closeEvent(event)

    def _poll_commands(self) -> None:
        try:
            if not self.cmd_file.exists():
                self._cmd_offset = 0
                return
            size = self.cmd_file.stat().st_size
            if size < self._cmd_offset:
                self._cmd_offset = 0
            if size == self._cmd_offset:
                return
            # Read in binary mode so byte offset strictly matches st_size with UTF-8 (e.g. Bangla)
            with self.cmd_file.open("rb") as fh:
                fh.seek(self._cmd_offset)
                raw_bytes = fh.read()
            if not raw_bytes:
                return
            last_nl = raw_bytes.rfind(b"\n")
            if last_nl == -1:
                return  # Wait for writer to finish the trailing newline
            complete = raw_bytes[:last_nl + 1]
            self._cmd_offset += len(complete)
            for raw_line in complete.decode("utf-8", errors="replace").splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    cmd = json.loads(line)
                except Exception:
                    continue
                if isinstance(cmd, dict):
                    self._apply_remote_command(cmd)
        except Exception:
            pass

    def _build_monitor_map(self) -> List[Tuple[Tuple[int, int, int, int], QRect]]:
        """Pair physical Win32 monitor rects with Qt logical QScreen geometries."""
        screens = QGuiApplication.screens()
        if not screens:
            return []

        if os.name == "nt":
            try:
                import ctypes
                from ctypes import wintypes

                user32 = ctypes.windll.user32

                class MONITORINFOEXW(ctypes.Structure):
                    _fields_ = [
                        ("cbSize", wintypes.DWORD),
                        ("rcMonitor", wintypes.RECT),
                        ("rcWork", wintypes.RECT),
                        ("dwFlags", wintypes.DWORD),
                        ("szDevice", wintypes.WCHAR * 32),
                    ]

                MONITORENUMPROC = ctypes.WINFUNCTYPE(
                    ctypes.c_int,
                    wintypes.HMONITOR,
                    wintypes.HDC,
                    ctypes.POINTER(wintypes.RECT),
                    wintypes.LPARAM,
                )

                win_monitors: Dict[str, Tuple[int, int, int, int]] = {}
                win_order: List[Tuple[int, int, int, int]] = []

                def _cb(hmon, _hdc, _lprect, _lparam) -> int:
                    mi = MONITORINFOEXW()
                    mi.cbSize = ctypes.sizeof(MONITORINFOEXW)
                    if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
                        r = mi.rcMonitor
                        box = (int(r.left), int(r.top), int(r.right), int(r.bottom))
                        win_monitors[str(mi.szDevice)] = box
                        win_order.append(box)
                    return 1

                user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(_cb), 0)

                mapping: List[Tuple[Tuple[int, int, int, int], QRect]] = []
                for screen in screens:
                    dev_name = str(screen.name() or "")
                    phys = win_monitors.get(dev_name)
                    if phys is not None:
                        mapping.append((phys, screen.geometry()))
                if len(mapping) == len(screens):
                    return mapping
                if len(win_order) == len(screens):
                    return list(zip(win_order, [s.geometry() for s in screens]))
            except Exception:
                pass

        # Fallback: compute approximate physical rects from each QScreen's DPR
        mapping = []
        for screen in screens:
            g = screen.geometry()
            dpr = float(screen.devicePixelRatio() or 1.0)
            phys = (
                int(round(g.x() * dpr)),
                int(round(g.y() * dpr)),
                int(round((g.x() + g.width()) * dpr)),
                int(round((g.y() + g.height()) * dpr)),
            )
            mapping.append((phys, g))
        return mapping

    def _to_local_point(self, x: float, y: float, coord_space: str = "physical") -> QPointF:
        """Convert global screen coordinates (physical pixels by default) to overlay-local logical pixels."""
        px, py = float(x), float(y)
        if str(coord_space or "physical").lower().strip() == "logical":
            return QPointF(px - self.x(), py - self.y())

        mon_map = self._build_monitor_map()
        if not mon_map:
            return QPointF(px - self.x(), py - self.y())

        chosen: Optional[Tuple[Tuple[int, int, int, int], QRect]] = None
        for phys, log_rect in mon_map:
            if phys[0] <= px <= phys[2] and phys[1] <= py <= phys[3]:
                chosen = (phys, log_rect)
                break
        if chosen is None:
            def _dist_sq(item: Tuple[Tuple[int, int, int, int], QRect]) -> float:
                pl, pt, pr, pb = item[0]
                cx = min(max(px, pl), pr)
                cy = min(max(py, pt), pb)
                return (px - cx) ** 2 + (py - cy) ** 2
            chosen = min(mon_map, key=_dist_sq)

        (pl, pt, pr, pb), log_rect = chosen
        phys_w = max(1, pr - pl)
        phys_h = max(1, pb - pt)
        gx = log_rect.x() + (px - pl) * (log_rect.width() / phys_w)
        gy = log_rect.y() + (py - pt) * (log_rect.height() / phys_h)
        return QPointF(gx - self.x(), gy - self.y())

    def _apply_remote_command(self, cmd: Dict) -> None:
        action = str(cmd.get("action") or cmd.get("tool") or "").lower().strip()
        if action == "clear":
            self.clear_canvas()
            return
        if action == "undo":
            self.undo()
            return
        if action == "redo":
            self.redo()
            return
        if action == "save":
            self.save_snapshot()
            return
        if action == "close":
            self.close()
            return
        if action in {"clickthrough", "passthrough"}:
            self.set_click_through(True)
            return
        if action == "draw":
            self.set_click_through(False)
            return

        color = str(cmd.get("color") or self.color.name())
        width = max(1, min(40, int(cmd.get("width") or self.brush_width)))
        coord_space = str(cmd.get("coord_space") or "physical").lower().strip()

        if action in {"line", "arrow", "rect", "ellipse"}:
            p1 = self._to_local_point(float(cmd.get("x1", 0)), float(cmd.get("y1", 0)), coord_space)
            p2 = self._to_local_point(float(cmd.get("x2", 0)), float(cmd.get("y2", 0)), coord_space)
            stroke = {
                "tool": action,
                "color": color,
                "width": width,
                "start": p1,
                "end": p2,
            }
        elif action == "text":
            p = self._to_local_point(
                float(cmd.get("x", cmd.get("x1", 100))),
                float(cmd.get("y", cmd.get("y1", 100))),
                coord_space,
            )
            text_val = str(cmd.get("text") or "").strip()
            if not text_val:
                return
            stroke = {
                "tool": "text",
                "color": color,
                "width": width,
                "start": p,
                "text": text_val,
            }
        elif action in {"pen", "pencil", "marker", "path", "eraser"}:
            pts = cmd.get("points") or []
            if not isinstance(pts, list) or len(pts) < 2:
                return
            first_pt = self._to_local_point(float(pts[0][0]), float(pts[0][1]), coord_space)
            path = QPainterPath(first_pt)
            for pt in pts[1:]:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    path.lineTo(self._to_local_point(float(pt[0]), float(pt[1]), coord_space))
            tool_id = "pen" if action == "path" else action
            stroke = {
                "tool": tool_id,
                "color": color,
                "width": width,
                "path": path,
            }
        else:
            return

        self.strokes.append(stroke)
        self.redo_stack.clear()
        painter = QPainter(self.canvas)
        self._draw_stroke(painter, stroke)
        painter.end()
        self.update()

    def _build_toolbar(self) -> None:
        # Separate top-level window so toolbar stays interactive even in click-through mode
        self.toolbar_window = QWidget(None)
        self.toolbar_window.setWindowTitle("Screen Paint Toolbar")
        self.toolbar_window.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.toolbar_window.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)

        outer = QHBoxLayout(self.toolbar_window)
        outer.setContentsMargins(0, 0, 0, 0)

        self.toolbar = QWidget(self.toolbar_window)
        self.toolbar.setObjectName("paintToolbar")
        self.toolbar.setStyleSheet(
            """
            QWidget#paintToolbar {
                background-color: rgba(18, 20, 28, 232);
                border: 1px solid rgba(255, 255, 255, 60);
                border-radius: 12px;
            }
            QPushButton {
                background-color: rgba(255, 255, 255, 22);
                color: #F2F4F8;
                border: 1px solid rgba(255, 255, 255, 25);
                border-radius: 6px;
                padding: 4px 7px;
                font-size: 11px;
                font-weight: 600;
            }
            QPushButton:hover {
                background-color: rgba(255, 255, 255, 42);
            }
            QPushButton:checked {
                background-color: #0A84FF;
                border-color: #64B5FF;
                color: #FFFFFF;
            }
            QLabel {
                color: #D7DCE6;
                font-size: 11px;
                font-weight: 600;
            }
            """
        )
        outer.addWidget(self.toolbar)

        layout = QHBoxLayout(self.toolbar)
        layout.setContentsMargins(10, 6, 10, 6)
        layout.setSpacing(4)

        self.tool_buttons: Dict[str, QPushButton] = {}
        for tid, label, key in TOOL_DEFS:
            btn = QPushButton(label)
            btn.setCheckable(True)
            btn.setChecked(tid == self.tool)
            btn.setToolTip(f"{label} ({key})")
            btn.clicked.connect(lambda _checked, t=tid: self.set_tool(t))
            self.tool_buttons[tid] = btn
            layout.addWidget(btn)

        sep1 = QLabel("|")
        sep1.setStyleSheet("color: rgba(255,255,255,60); padding: 0 2px;")
        layout.addWidget(sep1)

        self.color_buttons: List[QPushButton] = []
        for hex_col, name in PRESET_COLORS:
            cb = QPushButton("")
            cb.setFixedSize(16, 16)
            cb.setToolTip(name)
            cb.setStyleSheet(
                f"background-color: {hex_col}; border-radius: 8px; border: 2px solid rgba(255,255,255,90);"
            )
            cb.clicked.connect(lambda _checked, h=hex_col: self.set_color(QColor(h)))
            self.color_buttons.append(cb)
            layout.addWidget(cb)

        custom_btn = QPushButton("Color…")
        custom_btn.setToolTip("Pick any color")
        custom_btn.clicked.connect(self.pick_custom_color)
        layout.addWidget(custom_btn)

        sep2 = QLabel("|")
        sep2.setStyleSheet("color: rgba(255,255,255,60); padding: 0 2px;")
        layout.addWidget(sep2)

        self.width_label = QLabel(f"{self.brush_width}px")
        self.width_label.setFixedWidth(32)
        layout.addWidget(self.width_label)

        self.width_slider = QSlider(Qt.Orientation.Horizontal)
        self.width_slider.setRange(1, 40)
        self.width_slider.setValue(self.brush_width)
        self.width_slider.setFixedWidth(80)
        self.width_slider.valueChanged.connect(self.set_width)
        layout.addWidget(self.width_slider)

        sep3 = QLabel("|")
        sep3.setStyleSheet("color: rgba(255,255,255,60); padding: 0 2px;")
        layout.addWidget(sep3)

        self.click_through_btn = QPushButton("Pass")
        self.click_through_btn.setCheckable(True)
        self.click_through_btn.setToolTip("Toggle click-through mode (F8) to interact with desktop under drawings")
        self.click_through_btn.clicked.connect(self.toggle_click_through)
        layout.addWidget(self.click_through_btn)

        undo_btn = QPushButton("Undo")
        undo_btn.setToolTip("Ctrl+Z")
        undo_btn.clicked.connect(self.undo)
        layout.addWidget(undo_btn)

        redo_btn = QPushButton("Redo")
        redo_btn.setToolTip("Ctrl+Y")
        redo_btn.clicked.connect(self.redo)
        layout.addWidget(redo_btn)

        clear_btn = QPushButton("Clear")
        clear_btn.setToolTip("C")
        clear_btn.clicked.connect(self.clear_canvas)
        layout.addWidget(clear_btn)

        save_btn = QPushButton("Save")
        save_btn.setToolTip("Save annotated screenshot (Ctrl+S)")
        save_btn.clicked.connect(self.save_snapshot)
        layout.addWidget(save_btn)

        close_btn = QPushButton("Exit")
        close_btn.setToolTip("Close overlay (Esc)")
        close_btn.setStyleSheet(
            "background-color: rgba(255, 59, 48, 210); color: white; border-radius: 6px; padding: 4px 10px; font-weight: 700;"
        )
        close_btn.clicked.connect(self.close)
        layout.addWidget(close_btn)

        self.toolbar.adjustSize()
        self.toolbar_window.adjustSize()
        self._position_toolbar()

        self.status_label = QLabel(self._default_status_text(), self)
        self.status_label.setStyleSheet(
            "background-color: rgba(18, 20, 28, 195); color: #E2E6EE; border-radius: 6px; padding: 3px 8px; font-size: 10px;"
        )
        self._position_status_label()

    def _default_status_text(self) -> str:
        mode = "CLICK-THROUGH (desktop active)" if self.click_through else "DRAW MODE"
        return f"{mode} | F8: click-thru | Ctrl+Z: undo | Ctrl+S: save | Tab: hide bar | Esc: exit"

    def _set_status(self, text: str) -> None:
        self.status_label.setText(text)
        self._position_status_label()

    def _position_status_label(self) -> None:
        self.status_label.adjustSize()
        primary = QGuiApplication.primaryScreen()
        if primary is not None:
            pg = primary.geometry()
            lx = (pg.x() - self.x()) + 14
            ly = (pg.y() + pg.height() - self.y()) - self.status_label.height() - 14
        else:
            lx = 14
            ly = self.height() - self.status_label.height() - 14
        self.status_label.move(lx, ly)

    def _position_toolbar(self) -> None:
        tw = self.toolbar_window.width()
        primary = QGuiApplication.primaryScreen()
        if primary is not None:
            pg = primary.geometry()
            x = pg.x() + max(12, (pg.width() - tw) // 2)
            y = pg.y() + 14
        else:
            x = max(12, (self.width() - tw) // 2)
            y = 14
        self.toolbar_window.move(x, y)

    def _bind_shortcuts(self, widget: QWidget) -> None:
        for tid, _label, key in TOOL_DEFS:
            QShortcut(QKeySequence(key), widget, activated=lambda t=tid: self.set_tool(t))
        QShortcut(QKeySequence("F8"), widget, activated=self.toggle_click_through)
        QShortcut(QKeySequence("Ctrl+Z"), widget, activated=self.undo)
        QShortcut(QKeySequence("Ctrl+Y"), widget, activated=self.redo)
        QShortcut(QKeySequence("Ctrl+Shift+Z"), widget, activated=self.redo)
        QShortcut(QKeySequence("Ctrl+S"), widget, activated=self.save_snapshot)
        QShortcut(QKeySequence("C"), widget, activated=self.clear_canvas)
        QShortcut(QKeySequence("Tab"), widget, activated=self.toggle_toolbar)
        QShortcut(QKeySequence("Escape"), widget, activated=self.close)

    def set_click_through(self, enabled: bool) -> None:
        enabled = bool(enabled)
        self.click_through = enabled
        self.drawing = False
        self.active_path = None
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, enabled)
        if os.name == "nt":
            try:
                import ctypes
                from ctypes import wintypes

                hwnd = int(self.winId())
                GWL_EXSTYLE = -20
                WS_EX_LAYERED = 0x00080000
                WS_EX_TRANSPARENT = 0x00000020
                SWP_NOMOVE = 0x0002
                SWP_NOSIZE = 0x0001
                SWP_NOZORDER = 0x0004
                SWP_NOACTIVATE = 0x0010
                SWP_FRAMECHANGED = 0x0020

                user32 = ctypes.windll.user32
                get_long = getattr(user32, "GetWindowLongPtrW", user32.GetWindowLongW)
                set_long = getattr(user32, "SetWindowLongPtrW", user32.SetWindowLongW)
                get_long.argtypes = [wintypes.HWND, ctypes.c_int]
                get_long.restype = ctypes.c_ssize_t
                set_long.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
                set_long.restype = ctypes.c_ssize_t

                style = int(get_long(hwnd, GWL_EXSTYLE))
                if enabled:
                    new_style = style | WS_EX_LAYERED | WS_EX_TRANSPARENT
                else:
                    new_style = (style | WS_EX_LAYERED) & ~WS_EX_TRANSPARENT
                set_long(hwnd, GWL_EXSTYLE, new_style)
                user32.SetWindowPos(
                    wintypes.HWND(hwnd),
                    None,
                    0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                )
            except Exception:
                pass

        self.click_through_btn.setChecked(enabled)
        if enabled:
            self.click_through_btn.setText("Pass ●")
            self.click_through_btn.setStyleSheet(
                "background-color: #FF9500; color: #000000; border: 1px solid #FFD60A; border-radius: 6px; padding: 4px 7px; font-size: 11px; font-weight: 700;"
            )
            self.unsetCursor()
        else:
            self.click_through_btn.setText("Pass")
            self.click_through_btn.setStyleSheet("")
            self.set_tool(self.tool)
            self.raise_()
            if self._toolbar_visible:
                self.toolbar_window.raise_()
        self._set_status(self._default_status_text())
        self.update()

    def toggle_click_through(self) -> None:
        self.set_click_through(not self.click_through)

    def set_tool(self, tool_id: str) -> None:
        self.tool = tool_id
        for tid, btn in self.tool_buttons.items():
            btn.setChecked(tid == tool_id)
        if self.click_through:
            self.set_click_through(False)
            return
        if tool_id == "eraser":
            self.setCursor(QCursor(Qt.CursorShape.PointingHandCursor))
        elif tool_id == "text":
            self.setCursor(QCursor(Qt.CursorShape.IBeamCursor))
        else:
            self.setCursor(QCursor(Qt.CursorShape.CrossCursor))

    def set_color(self, color: QColor) -> None:
        if color.isValid():
            self.color = color
            if self.tool == "eraser":
                self.set_tool("pen")

    def pick_custom_color(self) -> None:
        chosen = QColorDialog.getColor(self.color, self.toolbar_window, "Pick Brush Color")
        if chosen.isValid():
            self.set_color(chosen)

    def set_width(self, value: int) -> None:
        self.brush_width = max(1, min(40, int(value)))
        self.width_label.setText(f"{self.brush_width}px")
        if self.width_slider.value() != self.brush_width:
            self.width_slider.setValue(self.brush_width)

    def toggle_toolbar(self) -> None:
        self._toolbar_visible = not self._toolbar_visible
        self.toolbar_window.setVisible(self._toolbar_visible)
        self.status_label.setVisible(self._toolbar_visible)
        if self._toolbar_visible:
            self.toolbar_window.raise_()

    def _make_pen(self, tool_id: str, color: QColor, width: int) -> QPen:
        c = QColor(color)
        if tool_id == "marker":
            c.setAlpha(95)
            w = max(width * 3, 12)
            return QPen(c, w, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
        if tool_id == "pencil":
            c.setAlpha(190)
            w = max(1, width // 2)
            return QPen(c, w, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
        if tool_id == "eraser":
            return QPen(Qt.GlobalColor.transparent, max(width * 3, 14), Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
        return QPen(c, width, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)

    def _draw_stroke(self, painter: QPainter, stroke: Dict) -> None:
        tool_id = stroke["tool"]
        color = QColor(stroke["color"])
        width = int(stroke["width"])
        pen = self._make_pen(tool_id, color, width)

        painter.save()
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        if tool_id == "eraser":
            painter.setCompositionMode(QPainter.CompositionMode.CompositionMode_Clear)
        painter.setPen(pen)

        if tool_id in {"pen", "pencil", "marker", "eraser"}:
            painter.drawPath(stroke["path"])
        elif tool_id == "line":
            painter.drawLine(stroke["start"], stroke["end"])
        elif tool_id == "arrow":
            p1: QPointF = stroke["start"]
            p2: QPointF = stroke["end"]
            painter.drawLine(p1, p2)
            angle = math.atan2(p2.y() - p1.y(), p2.x() - p1.x())
            head_len = max(12.0, width * 3.2)
            a1 = QPointF(p2.x() - head_len * math.cos(angle - math.pi / 6), p2.y() - head_len * math.sin(angle - math.pi / 6))
            a2 = QPointF(p2.x() - head_len * math.cos(angle + math.pi / 6), p2.y() - head_len * math.sin(angle + math.pi / 6))
            painter.setBrush(color)
            painter.drawPolygon(QPolygonF([p2, a1, a2]))
        elif tool_id == "rect":
            painter.setBrush(Qt.BrushStyle.NoBrush)
            painter.drawRect(QRectF(stroke["start"], stroke["end"]).normalized())
        elif tool_id == "ellipse":
            painter.setBrush(Qt.BrushStyle.NoBrush)
            painter.drawEllipse(QRectF(stroke["start"], stroke["end"]).normalized())
        elif tool_id == "text":
            font = QFont("Segoe UI", max(12, width * 3), QFont.Weight.Bold)
            painter.setFont(font)
            pos: QPointF = stroke["start"]
            text_val = stroke["text"]
            # Subtle dark shadow for readability over light or dark windows
            painter.setPen(QColor(0, 0, 0, 190))
            painter.drawText(pos + QPointF(1.5, 1.5), text_val)
            painter.setPen(color)
            painter.drawText(pos, text_val)
        painter.restore()

    def _rebuild_canvas(self) -> None:
        self.canvas.fill(Qt.GlobalColor.transparent)
        painter = QPainter(self.canvas)
        for stroke in self.strokes:
            self._draw_stroke(painter, stroke)
        painter.end()
        self.update()

    def undo(self) -> None:
        if not self.strokes:
            return
        self.redo_stack.append(self.strokes.pop())
        self._rebuild_canvas()

    def redo(self) -> None:
        if not self.redo_stack:
            return
        self.strokes.append(self.redo_stack.pop())
        self._rebuild_canvas()

    def clear_canvas(self) -> None:
        if not self.strokes:
            return
        self.strokes.clear()
        self.redo_stack.clear()
        self._rebuild_canvas()

    def save_snapshot(self) -> None:
        try:
            self.save_dir.mkdir(parents=True, exist_ok=True)
            was_tb = self.toolbar_window.isVisible()
            was_status = self.status_label.isVisible()
            self.toolbar_window.setVisible(False)
            self.status_label.setVisible(False)
            QApplication.processEvents()

            bg = QPixmap(
                max(1, int(round(self.width() * self._canvas_dpr))),
                max(1, int(round(self.height() * self._canvas_dpr))),
            )
            bg.setDevicePixelRatio(self._canvas_dpr)
            bg.fill(Qt.GlobalColor.black)

            bg_painter = QPainter(bg)
            for s in QGuiApplication.screens():
                g = s.geometry()
                pix = s.grabWindow(0)
                target = QRect(g.x() - self.x(), g.y() - self.y(), g.width(), g.height())
                bg_painter.drawPixmap(target, pix)
            bg_painter.drawImage(0, 0, self.canvas)
            bg_painter.end()

            out_path = self.save_dir / f"paint_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
            bg.save(str(out_path), "PNG")

            self.toolbar_window.setVisible(was_tb)
            self.status_label.setVisible(was_status)
            if was_tb:
                self.toolbar_window.raise_()
            self._set_status(f"Saved: {out_path.name}  |  {self._default_status_text()}")
        except Exception as exc:
            self._set_status(f"Save error: {exc}")

    def wheelEvent(self, event) -> None:
        if self.click_through:
            return
        delta = event.angleDelta().y()
        if delta > 0:
            self.set_width(self.brush_width + 1)
        elif delta < 0:
            self.set_width(self.brush_width - 1)

    def mousePressEvent(self, event) -> None:
        if self.click_through or event.button() != Qt.MouseButton.LeftButton:
            return
        pos = event.position()
        if self.tool == "text":
            text, ok = QInputDialog.getText(self.toolbar_window, "Add Text Annotation", "Text:")
            if ok and text.strip():
                stroke = {
                    "tool": "text",
                    "color": self.color.name(),
                    "width": self.brush_width,
                    "start": pos,
                    "text": text.strip(),
                }
                self.strokes.append(stroke)
                self.redo_stack.clear()
                self._rebuild_canvas()
            return

        self.drawing = True
        self.start_point = pos
        self.last_point = pos
        self.current_point = pos
        if self.tool in {"pen", "pencil", "marker", "eraser"}:
            self.active_path = QPainterPath(pos)
            self.active_path.lineTo(pos + QPointF(0.1, 0.1))
        self.update()

    def mouseMoveEvent(self, event) -> None:
        if self.click_through or not self.drawing:
            return
        pos = event.position()
        if self.tool in {"pen", "pencil", "marker", "eraser"} and self.active_path is not None:
            mid = (self.last_point + pos) / 2.0
            self.active_path.quadTo(self.last_point, mid)
            self.last_point = pos
        else:
            self.current_point = pos
        self.update()

    def mouseReleaseEvent(self, event) -> None:
        if self.click_through or event.button() != Qt.MouseButton.LeftButton or not self.drawing:
            return
        self.drawing = False
        pos = event.position()
        if self.tool in {"pen", "pencil", "marker", "eraser"} and self.active_path is not None:
            self.active_path.lineTo(pos)
            stroke = {
                "tool": self.tool,
                "color": self.color.name(),
                "width": self.brush_width,
                "path": self.active_path,
            }
            self.active_path = None
        else:
            stroke = {
                "tool": self.tool,
                "color": self.color.name(),
                "width": self.brush_width,
                "start": self.start_point,
                "end": pos,
            }
        self.strokes.append(stroke)
        self.redo_stack.clear()
        painter = QPainter(self.canvas)
        self._draw_stroke(painter, stroke)
        painter.end()
        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        if not self.click_through:
            # Almost-invisible tint so mouse events always hit the overlay in draw mode.
            painter.fillRect(self.rect(), QColor(0, 0, 0, 1))
        painter.drawImage(0, 0, self.canvas)
        if self.drawing:
            if self.tool in {"pen", "pencil", "marker", "eraser"} and self.active_path is not None:
                self._draw_stroke(
                    painter,
                    {
                        "tool": self.tool,
                        "color": self.color.name(),
                        "width": self.brush_width,
                        "path": self.active_path,
                    },
                )
            else:
                self._draw_stroke(
                    painter,
                    {
                        "tool": self.tool,
                        "color": self.color.name(),
                        "width": self.brush_width,
                        "start": self.start_point,
                        "end": self.current_point,
                    },
                )
        painter.end()


def launch_screen_paint(save_dir: Optional[str] = None) -> int:
    app = QApplication.instance() or QApplication(sys.argv)
    overlay = ScreenPaintOverlay(Path(save_dir) if save_dir else None)
    overlay.show()
    overlay.raise_()
    overlay.activateWindow()
    overlay.toolbar_window.show()
    overlay.toolbar_window.raise_()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(launch_screen_paint(sys.argv[1] if len(sys.argv) > 1 else None))