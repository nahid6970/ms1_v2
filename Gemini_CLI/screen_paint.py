#!/usr/bin/env python3
"""Interactive transparent screen-annotation & painting overlay (PyQt6).

Features:
- Tools: Pen, Pencil, Marker (semi-transparent highlighter), Line, Arrow, Rect, Ellipse, Text, Eraser
- Color palette + custom color picker
- Adjustable stroke width (slider + presets + mouse wheel)
- Undo / Redo / Clear / Save screenshot with annotations (PNG)
- Toggle click-through mode (draw vs interact with desktop)
- Keyboard shortcuts: 1-9 tools, Ctrl+Z undo, Ctrl+Y redo, Ctrl+S save, C clear, Tab toggle toolbar, Esc quit
"""
from __future__ import annotations

import datetime as dt
import json
import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from PyQt6.QtCore import QPoint, QPointF, QRect, QRectF, Qt, QTimer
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
        self.last_point = QPointF()
        self.start_point = QPointF()
        self.current_point = QPointF()
        self.active_path: Optional[QPainterPath] = None
        self.strokes: List[Dict] = []
        self.redo_stack: List[Dict] = []

        # Full virtual desktop geometry so multi-monitor works.
        desktop_rect = QRect()
        for screen in QGuiApplication.screens():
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

        # Offscreen ARGB canvas for fast rendering.
        self.canvas = QImage(self.size(), QImage.Format.Format_ARGB32_Premultiplied)
        self.canvas.fill(Qt.GlobalColor.transparent)

        self._build_toolbar()
        self._bind_shortcuts()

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

    def closeEvent(self, event) -> None:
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
            with self.cmd_file.open("r", encoding="utf-8", errors="replace") as fh:
                fh.seek(self._cmd_offset)
                chunk = fh.read()
                self._cmd_offset = fh.tell()
            for raw in chunk.splitlines():
                line = raw.strip()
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

        color = str(cmd.get("color") or self.color.name())
        width = max(1, min(40, int(cmd.get("width") or self.brush_width)))
        ox, oy = self.x(), self.y()

        if action in {"line", "arrow", "rect", "ellipse"}:
            x1 = float(cmd.get("x1", 0)) - ox
            y1 = float(cmd.get("y1", 0)) - oy
            x2 = float(cmd.get("x2", 0)) - ox
            y2 = float(cmd.get("y2", 0)) - oy
            stroke = {
                "tool": action,
                "color": color,
                "width": width,
                "start": QPointF(x1, y1),
                "end": QPointF(x2, y2),
            }
        elif action == "text":
            x = float(cmd.get("x", cmd.get("x1", 100))) - ox
            y = float(cmd.get("y", cmd.get("y1", 100))) - oy
            text_val = str(cmd.get("text") or "").strip()
            if not text_val:
                return
            stroke = {
                "tool": "text",
                "color": color,
                "width": width,
                "start": QPointF(x, y),
                "text": text_val,
            }
        elif action in {"pen", "pencil", "marker", "path", "eraser"}:
            pts = cmd.get("points") or []
            if not isinstance(pts, list) or len(pts) < 2:
                return
            path = QPainterPath(QPointF(float(pts[0][0]) - ox, float(pts[0][1]) - oy))
            for pt in pts[1:]:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    path.lineTo(QPointF(float(pt[0]) - ox, float(pt[1]) - oy))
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
        self.toolbar = QWidget(self)
        self.toolbar.setObjectName("paintToolbar")
        self.toolbar.setStyleSheet(
            """
            QWidget#paintToolbar {
                background-color: rgba(18, 20, 28, 228);
                border: 1px solid rgba(255, 255, 255, 55);
                border-radius: 12px;
            }
            QPushButton {
                background-color: rgba(255, 255, 255, 22);
                color: #F2F4F8;
                border: 1px solid rgba(255, 255, 255, 25);
                border-radius: 6px;
                padding: 4px 8px;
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
        layout = QHBoxLayout(self.toolbar)
        layout.setContentsMargins(10, 6, 10, 6)
        layout.setSpacing(5)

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
            cb.setFixedSize(18, 18)
            cb.setToolTip(name)
            cb.setStyleSheet(
                f"background-color: {hex_col}; border-radius: 9px; border: 2px solid rgba(255,255,255,90);"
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
        self.width_label.setFixedWidth(34)
        layout.addWidget(self.width_label)

        self.width_slider = QSlider(Qt.Orientation.Horizontal)
        self.width_slider.setRange(1, 40)
        self.width_slider.setValue(self.brush_width)
        self.width_slider.setFixedWidth(90)
        self.width_slider.valueChanged.connect(self.set_width)
        layout.addWidget(self.width_slider)

        sep3 = QLabel("|")
        sep3.setStyleSheet("color: rgba(255,255,255,60); padding: 0 2px;")
        layout.addWidget(sep3)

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
            "background-color: rgba(255, 59, 48, 200); color: white; border-radius: 6px; padding: 4px 10px; font-weight: 700;"
        )
        close_btn.clicked.connect(self.close)
        layout.addWidget(close_btn)

        self.toolbar.adjustSize()
        self._position_toolbar()

        self.status_label = QLabel("Esc: exit | Ctrl+Z: undo | Ctrl+S: save | Tab: hide bar | Scroll: width", self)
        self.status_label.setStyleSheet(
            "background-color: rgba(18, 20, 28, 190); color: #E2E6EE; border-radius: 6px; padding: 3px 8px; font-size: 10px;"
        )
        self.status_label.adjustSize()
        self.status_label.move(14, self.height() - self.status_label.height() - 14)

    def _position_toolbar(self) -> None:
        tw = self.toolbar.width()
        x = max(12, (self.width() - tw) // 2)
        self.toolbar.move(x, 14)

    def _bind_shortcuts(self) -> None:
        for tid, _label, key in TOOL_DEFS:
            QShortcut(QKeySequence(key), self, activated=lambda t=tid: self.set_tool(t))
        QShortcut(QKeySequence("Ctrl+Z"), self, activated=self.undo)
        QShortcut(QKeySequence("Ctrl+Y"), self, activated=self.redo)
        QShortcut(QKeySequence("Ctrl+Shift+Z"), self, activated=self.redo)
        QShortcut(QKeySequence("Ctrl+S"), self, activated=self.save_snapshot)
        QShortcut(QKeySequence("C"), self, activated=self.clear_canvas)
        QShortcut(QKeySequence("Tab"), self, activated=self.toggle_toolbar)
        QShortcut(QKeySequence("Escape"), self, activated=self.close)

    def set_tool(self, tool_id: str) -> None:
        self.tool = tool_id
        for tid, btn in self.tool_buttons.items():
            btn.setChecked(tid == tool_id)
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
        chosen = QColorDialog.getColor(self.color, self, "Pick Brush Color")
        if chosen.isValid():
            self.set_color(chosen)

    def set_width(self, value: int) -> None:
        self.brush_width = max(1, min(40, int(value)))
        self.width_label.setText(f"{self.brush_width}px")
        if self.width_slider.value() != self.brush_width:
            self.width_slider.setValue(self.brush_width)

    def toggle_toolbar(self) -> None:
        vis = not self.toolbar.isVisible()
        self.toolbar.setVisible(vis)
        self.status_label.setVisible(vis)

    def _make_pen(self, tool_id: str, color: QColor, width: int) -> QPen:
        c = QColor(color)
        if tool_id == "marker":
            c.setAlpha(95)
            w = max(width * 3, 12)
            pen = QPen(c, w, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
            return pen
        if tool_id == "pencil":
            c.setAlpha(190)
            w = max(1, width // 2)
            pen = QPen(c, w, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
            return pen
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
            painter.drawText(stroke["start"], stroke["text"])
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
            was_tb = self.toolbar.isVisible()
            self.toolbar.setVisible(False)
            self.status_label.setVisible(False)
            QApplication.processEvents()

            screen = QGuiApplication.primaryScreen()
            if screen is not None:
                bg = screen.grabWindow(0, self.x(), self.y(), self.width(), self.height())
            else:
                bg = QPixmap(self.size())
                bg.fill(Qt.GlobalColor.black)

            painter = QPainter(bg)
            painter.drawImage(0, 0, self.canvas)
            painter.end()

            out_path = self.save_dir / f"paint_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}.png"
            bg.save(str(out_path), "PNG")

            self.toolbar.setVisible(was_tb)
            self.status_label.setVisible(was_tb)
            self.status_label.setText(f"Saved: {out_path.name}  |  Esc: exit | Ctrl+Z: undo | Ctrl+S: save")
            self.status_label.adjustSize()
        except Exception as exc:
            self.status_label.setText(f"Save error: {exc}")
            self.status_label.adjustSize()

    def wheelEvent(self, event) -> None:
        delta = event.angleDelta().y()
        if delta > 0:
            self.set_width(self.brush_width + 1)
        elif delta < 0:
            self.set_width(self.brush_width - 1)

    def mousePressEvent(self, event) -> None:
        if event.button() != Qt.MouseButton.LeftButton:
            return
        pos = event.position()
        if self.tool == "text":
            text, ok = QInputDialog.getText(self, "Add Text Annotation", "Text:")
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
        if not self.drawing:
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
        if event.button() != Qt.MouseButton.LeftButton or not self.drawing:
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
        # Almost-invisible tint so mouse events always hit the overlay across Windows.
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
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(launch_screen_paint(sys.argv[1] if len(sys.argv) > 1 else None))
