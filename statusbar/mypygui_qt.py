"""Voice-enabled status-bar GUI."""
from __future__ import annotations

# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "PyAudio",
#     "PyQt6",
#     "psutil",
#     "pyperclip",
#     "pynput",
#     "pywin32",
#     "SpeechRecognition",
# ]
# ///

import importlib.util
import ctypes
import json
import os
import subprocess
import sys
import winreg
import math
import time
import threading
import shutil
import re
import shlex
import logging
from functools import partial
from datetime import datetime
from queue import Queue, Empty


DEPENDENCIES = (
    ("pyaudio", "PyAudio"),
    ("PyQt6", "PyQt6"),
    ("psutil", "psutil"),
    ("pyperclip", "pyperclip"),
    ("pynput", "pynput"),
    ("speech_recognition", "SpeechRecognition"),
    ("win32api", "pywin32"),
    ("win32file", "pywin32"),
    ("win32gui", "pywin32"),
    ("win32pipe", "pywin32"),
    ("pywintypes", "pywin32"),
)


def ensure_dependencies() -> None:
    """Install missing packages into the interpreter running this script."""
    missing = sorted({
        package
        for module, package in DEPENDENCIES
        if importlib.util.find_spec(module) is None
    })
    if not missing:
        return

    uv = shutil.which("uv")
    if uv:
        command = [uv, "pip", "install", "--python", sys.executable, *missing]
    else:
        command = [sys.executable, "-m", "pip", "install", *missing]

    try:
        subprocess.check_call(command)
    except (OSError, subprocess.CalledProcessError) as exc:
        packages = ", ".join(missing)
        raise RuntimeError(
            f"Dependency installation failed for {packages} "
            f"using interpreter {sys.executable}."
        ) from exc


ensure_dependencies()


import psutil
import pyaudio
import speech_recognition
import pynput
import pyperclip

try:
    from pyadl import ADLManager
    _HAS_ADL = True
except Exception:
    _HAS_ADL = False

# ─── Helpers ──────────────────────────────────────────────────────────────────
def run_detached(cmd, cwd=None, shell=False):
    """Helper to launch processes detached from the GUI."""
    # 0x08000000 = DETACHED_PROCESS
    # 0x00000008 = CREATE_NO_WINDOW
    # 0x08000000 | 0x00000008 = DETACHED_PROCESS | CREATE_NO_WINDOW
    flags = 0x08000000 | 0x00000008
    if shell:
        subprocess.Popen(cmd, cwd=cwd, shell=True, creationflags=flags)
    else:
        subprocess.Popen(cmd, cwd=cwd, creationflags=flags)

# ─── Logging Setup ────────────────────────────────────────────────────────────
LOG_FILE = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "output", "mypygui", "mypygui_log.log"))
os.makedirs(os.path.dirname(LOG_FILE), exist_ok=True)

_log_handlers = [logging.FileHandler(LOG_FILE, encoding='utf-8')]
if sys.__stdout__ is not None:
    _log_handlers.append(logging.StreamHandler(sys.__stdout__))
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    handlers=_log_handlers
)

def handle_exception(exc_type, exc_value, exc_traceback):
    if issubclass(exc_type, KeyboardInterrupt):
        sys.__excepthook__(exc_type, exc_value, exc_traceback)
        return
    logging.critical("Uncaught exception", exc_info=(exc_type, exc_value, exc_traceback))

sys.excepthook = handle_exception

class StreamToLogger:
    def __init__(self, log_level):
        self.log_level = log_level
    def write(self, buf):
        for line in buf.rstrip().splitlines():
            logging.log(self.log_level, line.rstrip())
    def flush(self):
        pass

sys.stdout = StreamToLogger(logging.INFO)
# stderr redirected after imports so import failures still reach the log file

from PyQt6.QtWidgets import (
    QApplication, QMainWindow, QWidget, QHBoxLayout, QVBoxLayout,
    QLabel, QPushButton, QDialog, QLineEdit, QComboBox, QCheckBox,
    QGroupBox, QFormLayout, QScrollArea, QMessageBox, QInputDialog,
    QFrame, QSizePolicy, QPlainTextEdit, QColorDialog, QFileDialog, QDialogButtonBox,
    QStyle, QStyleOption, QGridLayout, QMenu, QWidgetAction, QTableWidget,
    QTableWidgetItem, QHeaderView, QListWidget, QSpinBox,
)
from PyQt6.QtCore import Qt, QTimer, pyqtSignal, QObject, QByteArray, QSize, QPoint, QEvent
from PyQt6.QtGui import QFont, QFontMetrics, QPainter, QColor, QPen, QPixmap, QTextDocument, QIcon, QFontDatabase, QAction, QCursor
from PyQt6.QtSvg import QSvgRenderer

sys.stderr = StreamToLogger(logging.ERROR)

CTRL_COMMAND_MODULES = [
    {"name": "Explorer (Open Folder)", "cmd": 'explorer "{dir}"'},
    {"name": "File Pilot", "cmd": 'filepilot "{dir}"'},
]

start_time = time.time()

class _RcloneSignal(QObject):
    update = pyqtSignal(object, str)  # (toggle_lbl, color)
    run_next = pyqtSignal(dict, object) # (cfg, toggle_lbl)
_rclone_sig = None  # initialized after QApplication exists

from ctypes import wintypes

# AppBar Constants
ABM_NEW = 0x00000000
ABM_REMOVE = 0x00000001
ABM_QUERYPOS = 0x00000002
ABM_SETPOS = 0x00000003
ABE_TOP = 1
WM_USER = 0x0400

class APPBARDATA(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("hWnd", wintypes.HWND),
        ("uCallbackMessage", wintypes.UINT),
        ("uEdge", wintypes.UINT),
        ("rc", wintypes.RECT),
        ("lParam", wintypes.LPARAM),
    ]

def register_appbar(hwnd):
    abd = APPBARDATA()
    abd.cbSize = ctypes.sizeof(APPBARDATA)
    abd.hWnd = hwnd
    abd.uCallbackMessage = WM_USER + 42
    ctypes.windll.shell32.SHAppBarMessage(ABM_NEW, ctypes.byref(abd))

def unregister_appbar(hwnd):
    abd = APPBARDATA()
    abd.cbSize = ctypes.sizeof(APPBARDATA)
    abd.hWnd = hwnd
    ctypes.windll.shell32.SHAppBarMessage(ABM_REMOVE, ctypes.byref(abd))

def set_appbar_position(hwnd, width, height):
    screen_geo = QApplication.primaryScreen().geometry()
    sw, sh = screen_geo.width(), screen_geo.height()
    abd = APPBARDATA()
    abd.cbSize = ctypes.sizeof(APPBARDATA)
    abd.hWnd = hwnd
    abd.uEdge = ABE_TOP
    abd.rc.top = 0
    abd.rc.left = 0
    abd.rc.right = sw
    abd.rc.bottom = height
    ctypes.windll.shell32.SHAppBarMessage(ABM_QUERYPOS, ctypes.byref(abd))
    ctypes.windll.shell32.SHAppBarMessage(ABM_SETPOS, ctypes.byref(abd))

# ─── Theme ────────────────────────────────────────────────────────────────────
CP_BG     = "#050505"
CP_PANEL  = "#111111"
CP_YELLOW = "#FCEE0A"
CP_CYAN   = "#00F0FF"
CP_RED    = "#FF003C"
CP_GREEN  = "#00ff21"
CP_ORANGE = "#ff934b"
CP_DIM    = "#3a3a3a"
CP_TEXT   = "#E0E0E0"

GLOBAL_QSS = f"""
QMainWindow, QWidget {{
    background-color: {CP_BG};
    color: {CP_TEXT};
    font-family: "JetBrainsMono NFP";
    font-size: 10pt;
}}
QPushButton {{
    background-color: {CP_DIM};
    color: {CP_TEXT};
    border: none;
    padding: 2px 6px;
}}
QPushButton:hover {{
    border: 1px solid {CP_YELLOW};
    color: {CP_YELLOW};
}}
QPushButton:pressed {{
    background-color: {CP_YELLOW};
    color: black;
}}
QLabel {{
    background: transparent;
    color: {CP_TEXT};
    margin: 0px;
    padding: 0px;
}}
"""

DIALOG_QSS = f"""
    QDialog, QWidget {{ background-color: {CP_BG}; color: {CP_TEXT}; font-family: Consolas; font-size: 10pt; }}
    QLineEdit, QComboBox, QSpinBox, QPlainTextEdit, QTextEdit {{
        background-color: {CP_PANEL}; color: {CP_CYAN}; border: 1px solid {CP_DIM}; padding: 4px;
    }}
    QLineEdit:focus, QComboBox:focus, QSpinBox:focus, QPlainTextEdit:focus, QTextEdit:focus {{ border: 1px solid {CP_CYAN}; }}
    QSpinBox::up-button {{
        subcontrol-origin: border;
        subcontrol-position: top right;
        width: 16px;
        border-left: 1px solid {CP_DIM};
        background: {CP_PANEL};
    }}
    QSpinBox::up-button:hover {{ background: {CP_DIM}; }}
    QSpinBox::down-button {{
        subcontrol-origin: border;
        subcontrol-position: bottom right;
        width: 16px;
        border-left: 1px solid {CP_DIM};
        border-top: 1px solid {CP_DIM};
        background: {CP_PANEL};
    }}
    QSpinBox::down-button:hover {{ background: {CP_DIM}; }}
    QSpinBox::up-arrow {{
        width: 0px; height: 0px;
        border-left: 4px solid transparent;
        border-right: 4px solid transparent;
        border-bottom: 5px solid {CP_CYAN};
    }}
    QSpinBox::down-arrow {{
        width: 0px; height: 0px;
        border-left: 4px solid transparent;
        border-right: 4px solid transparent;
        border-top: 5px solid {CP_CYAN};
    }}
    QComboBox QAbstractItemView {{ background: {CP_PANEL}; color: {CP_CYAN}; selection-background-color: {CP_CYAN}; selection-color: {CP_BG}; }}
    QPushButton {{
        background-color: {CP_DIM}; border: 1px solid {CP_DIM}; color: white; padding: 6px 14px; font-weight: bold;
    }}
    QPushButton:hover {{ background-color: #2a2a2a; border: 1px solid {CP_YELLOW}; color: {CP_YELLOW}; }}
    QPushButton:pressed {{ background-color: {CP_YELLOW}; color: black; }}
    QPushButton#btn_save {{ border-color: {CP_GREEN}; color: {CP_GREEN}; }}
    QPushButton#btn_save:hover {{ background-color: {CP_GREEN}; color: black; }}
    QPushButton#btn_delete {{ border-color: {CP_RED}; color: {CP_RED}; }}
    QPushButton#btn_delete:hover {{ background-color: {CP_RED}; color: white; }}
    QGroupBox {{
        border: 1px solid {CP_DIM}; margin-top: 10px; padding-top: 8px; font-weight: bold; color: {CP_YELLOW};
    }}
    QGroupBox::title {{ subcontrol-origin: margin; subcontrol-position: top left; padding: 0 5px; }}
    QCheckBox {{ spacing: 8px; color: {CP_TEXT}; }}
    QCheckBox::indicator {{ width: 13px; height: 13px; border: 1px solid {CP_DIM}; background: {CP_PANEL}; }}
    QCheckBox::indicator:checked {{ background: {CP_YELLOW}; border-color: {CP_YELLOW}; }}
    QScrollArea {{ background: transparent; border: none; }}
    QScrollBar:vertical {{ background: {CP_BG}; width: 8px; margin: 0; }}
    QScrollBar::handle:vertical {{ background: {CP_CYAN}; min-height: 20px; border-radius: 4px; }}
    QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; background: none; }}
    QLabel#section_label {{ color: {CP_YELLOW}; font-weight: bold; font-size: 9pt; }}
"""

DEFAULT_FONT_FALLBACK = ["JetBrainsMono NFP", 16, "bold"]

# ─── Config ───────────────────────────────────────────────────────────────────
CONFIG_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mypygui_config.json")

def load_config():
    try:
        with open(CONFIG_FILE, "r", encoding="utf-8") as f:
            content = f.read()
            user_profile = os.environ.get("USERPROFILE", "").replace("\\", "/")
            if user_profile:
                content = content.replace("C:/Users/nahid", user_profile)
                content = content.replace("C:\\\\Users\\\\nahid", user_profile.replace("/", "\\\\"))
                content = content.replace("C:\\Users\\nahid", user_profile.replace("/", "\\"))
            return json.loads(content)
    except Exception as e:
        print(f"Error loading config: {e}")
        return {}

def save_config(config):
    try:
        with open(CONFIG_FILE, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=4, ensure_ascii=False)
    except Exception as e:
        print(f"Error saving config: {e}")

def get_default_font():
    return load_config().get("default_font", DEFAULT_FONT_FALLBACK)

# ─── SVG / Icon Widgets ────────────────────────────────────────────────────────
class SvgInputDialog(QDialog):
    def __init__(self, current_svg="", hover_map=None, parent=None):
        super().__init__(parent)
        self.setWindowTitle("PASTE SVG CODE")
        self.resize(600, 580)
        self.svg_code = current_svg
        self.hover_map = hover_map or {}
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, True)
        self.setModal(True)
        self.setStyleSheet(f"""
            QDialog {{ background-color: {CP_BG}; border: 2px solid {CP_CYAN}; }}
            QPlainTextEdit {{ background-color: {CP_PANEL}; color: {CP_TEXT}; font-family: 'Consolas'; border: 1px solid {CP_DIM}; }}
            QPushButton {{ background-color: {CP_DIM}; color: white; padding: 8px; border: 1px solid {CP_DIM}; }}
            QPushButton:hover {{ border: 1px solid {CP_CYAN}; }}
            QLabel {{ color: {CP_YELLOW}; font-family: 'Consolas'; font-weight: bold; font-size: 9pt; }}
            QScrollArea {{ border: 1px solid {CP_DIM}; background: {CP_PANEL}; }}
        """)
        layout = QVBoxLayout(self)
        
        # Base and hover previews side by side
        preview_row = QHBoxLayout()
        preview_row.addStretch()
        self.preview_label = QLabel()
        self.preview_label.setFixedSize(64, 64)
        self.preview_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.preview_label.setStyleSheet(f"border: 1px solid {CP_DIM}; background: {CP_PANEL};")
        self.hover_preview_label = QLabel()
        self.hover_preview_label.setFixedSize(64, 64)
        self.hover_preview_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.hover_preview_label.setStyleSheet(f"border: 1px solid {CP_DIM}; background: {CP_PANEL};")
        base_preview_box = QVBoxLayout()
        base_preview_box.addWidget(QLabel("LIVE PREVIEW:"), alignment=Qt.AlignmentFlag.AlignCenter)
        base_preview_box.addWidget(self.preview_label)
        hover_preview_box = QVBoxLayout()
        hover_preview_box.addWidget(QLabel("HOVER PREVIEW:"), alignment=Qt.AlignmentFlag.AlignCenter)
        hover_preview_box.addWidget(self.hover_preview_label)
        preview_row.addLayout(base_preview_box)
        preview_row.addSpacing(24)
        preview_row.addLayout(hover_preview_box)
        preview_row.addStretch()
        layout.addLayout(preview_row)

        layout.addWidget(QLabel("SVG CODE:"))
        self.txt_input = QPlainTextEdit()
        self.txt_input.setPlaceholderText("<svg>...</svg>")
        self.txt_input.setPlainText(self.svg_code)
        layout.addWidget(self.txt_input, stretch=2)
        layout.addWidget(QLabel("BASE COLORS (CLICK TO REPLACE IN CODE):"))
        self.color_scroll = QScrollArea(); self.color_scroll.setWidgetResizable(True); self.color_scroll.setFixedHeight(60)
        self.color_widget = QWidget(); self.color_layout = QHBoxLayout(self.color_widget); self.color_layout.setAlignment(Qt.AlignmentFlag.AlignLeft)
        self.color_scroll.setWidget(self.color_widget); layout.addWidget(self.color_scroll)
        layout.addWidget(QLabel("HOVER OVERRIDES (CLICK TO SET HOVER COLOR):"))
        self.hover_scroll = QScrollArea(); self.hover_scroll.setWidgetResizable(True); self.hover_scroll.setFixedHeight(60)
        self.hover_widget = QWidget(); self.hover_layout = QHBoxLayout(self.hover_widget); self.hover_layout.setAlignment(Qt.AlignmentFlag.AlignLeft)
        self.hover_scroll.setWidget(self.hover_widget); layout.addWidget(self.hover_scroll)
        
        self.color_timer = QTimer(); self.color_timer.setSingleShot(True)
        self.color_timer.timeout.connect(self.update_color_panel)
        self.color_timer.timeout.connect(self.update_preview)
        
        self.txt_input.textChanged.connect(lambda: self.color_timer.start(500))
        btn_box = QHBoxLayout()
        btn_save = QPushButton("SAVE SVG"); btn_save.setStyleSheet(f"background-color: {CP_GREEN}; color: black; font-weight: bold;"); btn_save.clicked.connect(self.save_and_close)
        btn_clear = QPushButton("CLEAR"); btn_clear.clicked.connect(lambda: self.txt_input.clear())
        btn_cancel = QPushButton("CANCEL"); btn_cancel.clicked.connect(self.reject)
        btn_box.addWidget(btn_save); btn_box.addWidget(btn_clear); btn_box.addWidget(btn_cancel)
        layout.addLayout(btn_box)
        self.update_color_panel()
        self.update_preview()

    def update_preview(self):
        code = self.txt_input.toPlainText().strip()
        if not code:
            self.preview_label.clear()
            self.hover_preview_label.clear()
            return
        try:
            hover_map = {str(base).upper(): str(hover) for base, hover in self.hover_map.items()}
            hover_code = re.sub(
                r'#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}',
                lambda match: hover_map.get(match.group(0).upper(), match.group(0)),
                code,
            )
            for label, svg_code in ((self.preview_label, code), (self.hover_preview_label, hover_code)):
                pix = QPixmap(64, 64)
                pix.fill(Qt.GlobalColor.transparent)
                p = QPainter(pix)
                renderer = QSvgRenderer(QByteArray(svg_code.encode('utf-8')))
                if renderer.isValid():
                    renderer.render(p)
                    label.setPixmap(pix)
                else:
                    label.clear()
                p.end()
        except Exception as e:
            print(f"SVG preview error: {e}")
            self.preview_label.setText("ERR")

    def update_color_panel(self):
        try:
            for lay in [self.color_layout, self.hover_layout]:
                while lay.count():
                    item = lay.takeAt(0)
                    if item.widget(): 
                        item.widget().deleteLater()
            
            svg = self.txt_input.toPlainText()
            colors = sorted(list(set(re.findall(r'#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}', svg))), key=len, reverse=True)
            
            if not colors:
                for lay in [self.color_layout, self.hover_layout]:
                    lay.addWidget(QLabel("None"))
            else:
                for c in colors:
                    btn = QPushButton()
                    btn.setFixedSize(30, 30)
                    btn.setStyleSheet(f"background-color: {c}; border: 1px solid {CP_DIM}; border-radius: 4px;")
                    btn.clicked.connect(partial(self.pick_replacement_color, c))
                    self.color_layout.addWidget(btn)
                    
                    h_btn = QPushButton()
                    h_btn.setFixedSize(30, 30)
                    hover_c = self.hover_map.get(c, c)
                    h_btn.setStyleSheet(f"background-color: {hover_c}; border: 2px solid {CP_YELLOW if c in self.hover_map else CP_DIM}; border-radius: 4px;")
                    h_btn.clicked.connect(partial(self.pick_hover_color, c))
                    self.hover_layout.addWidget(h_btn)
            
            self.color_layout.addStretch()
            self.hover_layout.addStretch()
        except Exception as e:
            print(f"Color panel update error: {e}")

    def pick_hover_color(self, base_color):
        try:
            curr = self.hover_map.get(base_color, base_color)
            c = QColorDialog.getColor(QColor(curr), self, f"Select Hover Color for {base_color}")
            if c.isValid():
                self.hover_map[base_color] = c.name().upper()
                self.update_color_panel()
                self.update_preview()
        except Exception as e:
            print(f"Hover color picker error: {e}")

    def pick_replacement_color(self, old_color):
        try:
            c = QColorDialog.getColor(QColor(old_color), self, "Select New Color")
            if c.isValid():
                new_color = c.name().upper()
                if old_color in self.hover_map:
                    self.hover_map[new_color] = self.hover_map.pop(old_color)
                svg = self.txt_input.toPlainText()
                pattern = re.compile(re.escape(old_color), re.IGNORECASE)
                self.txt_input.setPlainText(pattern.sub(new_color, svg))
                self.update_color_panel()
        except Exception as e:
            print(f"Replacement color picker error: {e}")

    def save_and_close(self):
        try:
            self.svg_code = self.txt_input.toPlainText()
            self.accept()
        except Exception as e:
            print(f"SVG save error: {e}")
            self.reject()

class IconLabel(QLabel):
    def __init__(self, text, btn_cfg, parent=None):
        super().__init__(None, parent)
        self.btn_cfg = btn_cfg or {}
        self._original_text = text
        self.setAttribute(Qt.WidgetAttribute.WA_Hover)
        self._is_hovered = False
        self.setCursor(Qt.CursorShape.PointingHandCursor)

    def text(self):
        return self._original_text

    def setText(self, t):
        self._original_text = t
        self.update()

    def sizeHint(self):
        try:
            cfg = self.btn_cfg
            has_icon = cfg.get("icon_path") and os.path.exists(cfg.get("icon_path"))
            has_svg = bool(cfg.get("svg_content", "").strip())
            has_nf = bool(cfg.get("nf_char", ""))
            
            if has_icon or has_svg or has_nf:
                w = cfg.get("icon_width", 0) or 24
                h = cfg.get("icon_height", 0) or 24
                m = self.contentsMargins()
                return QSize(w + m.left() + m.right(), h + m.top() + m.bottom())
            
            doc = QTextDocument()
            f = self.font()
            if "font" in cfg:
                font_cfg = cfg["font"]
                f = QFont(font_cfg[0], font_cfg[1])
                if len(font_cfg) > 2 and font_cfg[2] == "bold": f.setBold(True)
            doc.setDefaultFont(f)
            doc.setHtml(f"<div style='white-space: pre;'>{self._original_text}</div>")
            m = self.contentsMargins()
            return QSize(int(doc.idealWidth()) + m.left() + m.right(), int(doc.size().height()) + m.top() + m.bottom())
        except Exception as e:
            logging.error(f"sizeHint error: {e}")
            return QSize(24, 24)

    def minimumSizeHint(self):
        return self.sizeHint()

    def enterEvent(self, event):
        self._is_hovered = True; self.update(); super().enterEvent(event)
    def leaveEvent(self, event):
        self._is_hovered = False; self.update(); super().leaveEvent(event)

    def paintEvent(self, event):
        try:
            painter = QPainter(self)
            painter.setRenderHint(QPainter.RenderHint.Antialiasing)
            
            opt = QStyleOption()
            opt.initFrom(self)
            self.style().drawPrimitive(QStyle.PrimitiveElement.PE_Widget, opt, painter, self)
            
            rect = self.contentsRect()
            if rect.isEmpty(): return

            fg = self.palette().windowText().color().name()

            cfg = self.btn_cfg
            icon_pixmap = None
            draw_mode = 'text'

            icon_path = cfg.get("icon_path", "")
            svg_content = cfg.get("svg_content", "")
            nf_char = cfg.get("nf_char", "")

            if icon_path and os.path.exists(icon_path):
                icon_pixmap = QPixmap(icon_path)
                draw_mode = 'icon'
            elif svg_content and svg_content.strip():
                gen_w = cfg.get("icon_width", 0) or 64
                gen_h = cfg.get("icon_height", 0) or 64
                icon_pixmap = QPixmap(gen_w, gen_h)
                icon_pixmap.fill(Qt.GlobalColor.transparent)
                actual_svg = svg_content
                if self._is_hovered:
                    hmap = cfg.get("svg_hover_map", {})
                    for base_c, hover_c in hmap.items():
                        pattern = re.compile(re.escape(base_c), re.IGNORECASE)
                        actual_svg = pattern.sub(hover_c, actual_svg)
                p_svg = QPainter(icon_pixmap)
                try:
                    renderer = QSvgRenderer(QByteArray(actual_svg.encode('utf-8')))
                    if renderer.isValid():
                        renderer.render(p_svg)
                    draw_mode = 'icon'
                except Exception as e:
                    logging.error(f"SVG render error: {e}")
                    draw_mode = 'text'
                finally:
                    p_svg.end()
            elif nf_char:
                gen_w = cfg.get("icon_width", 0) or 64
                gen_h = cfg.get("icon_height", 0) or 64
                icon_pixmap = QPixmap(gen_w, gen_h); icon_pixmap.fill(Qt.GlobalColor.transparent)
                p = QPainter(icon_pixmap); p.setRenderHint(QPainter.RenderHint.TextAntialiasing)
                f = self.font()
                f.setPixelSize(int(min(gen_w, gen_h) * 0.8))
                p.setFont(f); p.setPen(QColor(fg)); p.drawText(icon_pixmap.rect(), Qt.AlignmentFlag.AlignCenter, nf_char); p.end()
                draw_mode = 'icon'

            if draw_mode == 'icon' and icon_pixmap and not icon_pixmap.isNull():
                custom_w = cfg.get("icon_width", 0)
                custom_h = cfg.get("icon_height", 0)
                if custom_w > 0 and custom_h > 0:
                    icon_pixmap = icon_pixmap.scaled(custom_w, custom_h, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
                elif custom_w > 0: icon_pixmap = icon_pixmap.scaledToWidth(custom_w, Qt.TransformationMode.SmoothTransformation)
                elif custom_h > 0: icon_pixmap = icon_pixmap.scaledToHeight(custom_h, Qt.TransformationMode.SmoothTransformation)
                else:
                    max_h = rect.height() - 4
                    if max_h > 0:
                        icon_pixmap = icon_pixmap.scaledToHeight(max_h, Qt.TransformationMode.SmoothTransformation)
                
                align = cfg.get("icon_position", "center").lower()
                # Horizontal
                if align == "left": x = rect.left()
                elif align == "right": x = rect.right() - icon_pixmap.width()
                else: x = rect.left() + (rect.width() - icon_pixmap.width()) // 2
                
                # Vertical
                if align == "top": y = rect.top()
                elif align == "bottom": y = rect.bottom() - icon_pixmap.height()
                else: y = rect.top() + (rect.height() - icon_pixmap.height()) // 2
                
                painter.drawPixmap(int(x), int(y), icon_pixmap)
            else:
                text = self._original_text
                if not text: return
                doc = QTextDocument()
                f = self.font()
                if "font" in cfg:
                    font_cfg = cfg["font"]
                    f = QFont(font_cfg[0], font_cfg[1])
                    if len(font_cfg) > 2 and font_cfg[2] == "bold": f.setBold(True)
                doc.setDefaultFont(f)
                doc.setHtml(f"<div style='color: {fg}; white-space: pre;'>{text}</div>")
                
                text_w = doc.idealWidth()
                text_h = doc.size().height()
                
                align = cfg.get("icon_position", "center").lower()
                # Horizontal
                if align == "left": x = rect.left()
                elif align == "right": x = rect.right() - text_w
                else: x = rect.left() + (rect.width() - text_w) / 2
                
                # Vertical
                if align == "top": y = rect.top()
                elif align == "bottom": y = rect.bottom() - text_h
                else: y = rect.top() + (rect.height() - text_h) / 2

                painter.translate(x, y)
                doc.drawContents(painter)
            painter.end()
        except Exception as e:
            logging.error(f"IconLabel paintEvent error: {e}")


# ─── Helpers ──────────────────────────────────────────────────────────────────
def run_command(command, admin=False, hide=False, no_exit=True):
    executable = "pwsh"
    if admin:
        try:
            args = f"{'-NoExit ' if no_exit else ''}-Command \"{command}\""
            ctypes.windll.shell32.ShellExecuteW(None, "runas", executable, args, None, 1 if not hide else 0)
        except Exception as e:
            print(f"Admin run_command failed: {e}")
        return

    cmd_args = [executable]
    if no_exit:
        cmd_args.append("-NoExit")
    cmd_args.extend(["-Command", command])

    flags = 0
    if hide:
        flags |= subprocess.CREATE_NO_WINDOW
    else:
        flags |= subprocess.CREATE_NEW_CONSOLE

    try:
        subprocess.Popen(cmd_args, creationflags=flags)
    except Exception as e:
        print(f"run_command failed: {e}")

def handle_action(action_cfg, btn_cfg=None, bkey=None):
    if not action_cfg:
        return
    atype  = action_cfg.get("type")
    cmd    = action_cfg.get("cmd", "")
    cwd    = action_cfg.get("cwd")
    admin  = action_cfg.get("admin", False)
    hide   = action_cfg.get("hide", False)
    new_t  = action_cfg.get("new_terminal", False)

    if btn_cfg and cmd:
        target_path = btn_cfg.get("path", "") or btn_cfg.get("icon_path", "")
        if not target_path:
            fb_key = "Button-3" if bkey in ["Control-Button-3", "Button-3"] else "Button-1"
            b1_cmd = btn_cfg.get("bindings", {}).get(fb_key, {}).get("cmd", "")
            if not b1_cmd:
                b1_cmd = btn_cfg.get("bindings", {}).get("Button-1", {}).get("cmd", "")
            if b1_cmd:
                clean_b1 = b1_cmd
                for prefix in ["cmd /c start ", "cmd /c code ", "cmd /c ", "python ", "code ", "start "]:
                    if clean_b1.lower().startswith(prefix):
                        clean_b1 = clean_b1[len(prefix):]
                target_path = clean_b1.strip('"').strip("'").strip()

        if target_path:
            abs_path = os.path.abspath(os.path.expandvars(target_path))
            script_dir = os.path.dirname(abs_path)
            cmd = cmd.replace("{path}", abs_path).replace("{dir}", script_dir)
        else:
            cmd = cmd.replace("{path}", "").replace("{dir}", os.path.dirname(os.path.abspath(__file__)))
            script_dir = os.path.dirname(os.path.abspath(__file__))
        cmd_lower = cmd.lower().strip()
        if cmd_lower.startswith("explorer ") or cmd_lower == "explorer":
            path_clean = cmd[9:].strip() if cmd_lower.startswith("explorer ") else ""
            path_clean = path_clean.strip('"').strip("'")
            if not path_clean:
                path_clean = script_dir
            if os.path.isfile(path_clean):
                subprocess.Popen(f'explorer /select,"{path_clean}"')
                return
            elif os.path.isdir(path_clean):
                subprocess.Popen(f'explorer "{path_clean}"')
                return
            else:
                subprocess.Popen(f'explorer "{path_clean}"' if " " in path_clean else f'explorer {path_clean}')
                return
    
    # If admin and not already handled by run_command, handle here
    if admin and atype not in ["run_command"]:
        try:
            ctypes.windll.shell32.ShellExecuteW(
                None, "runas",
                sys.executable if atype == "python" else "cmd.exe",
                f"/c {cmd}" if atype != "python" else cmd,
                cwd, 0 if hide else 1
            )
        except Exception as e:
            print(f"Admin launch failed: {e}")
        return

    flags = 0
    if hide:
        flags |= subprocess.CREATE_NO_WINDOW
    elif new_t:
        flags |= subprocess.CREATE_NEW_CONSOLE

    if atype == "url":
        import webbrowser; webbrowser.open(cmd); return
    if atype == "subprocess":
        subprocess.Popen(cmd, cwd=cwd, shell=True, creationflags=flags)
    elif atype == "run_command":
        run_command(cmd, admin=admin, hide=hide)
    elif atype == "python":
        subprocess.Popen([sys.executable, cmd], cwd=cwd, creationflags=flags)
    elif atype == "function":
        func_name = action_cfg.get("func")
        if func_name == "restart":      _app_restart()
        elif func_name == "close_window": _app_close()
        elif func_name == "force_shutdown": force_shutdown()
        elif func_name == "force_restart":  force_restart()

def _app_close():
    QApplication.instance().quit()

def _app_restart():
    subprocess.Popen([sys.executable] + sys.argv)
    QApplication.instance().quit()

def force_shutdown():
    r = QMessageBox.question(None, "Shutdown", "Are you sure you want to shutdown?")
    if r == QMessageBox.StandardButton.Yes:
        subprocess.run(["shutdown", "/s", "/f", "/t", "0"])

def force_restart():
    r = QMessageBox.question(None, "Restart", "Are you sure you want to restart?")
    if r == QMessageBox.StandardButton.Yes:
        subprocess.run(["shutdown", "/r", "/f", "/t", "0"])

def calculate_time_to_appear(t0):
    print(f"Time taken to appear: {time.time() - t0:.2f} seconds")

# ─── System info ──────────────────────────────────────────────────────────────
def get_cpu_ram_info():
    return psutil.cpu_percent(interval=None), psutil.virtual_memory().percent

def get_gpu_usage():
    if not _HAS_ADL:
        return 0
    try:
        return ADLManager.getInstance().getDevices()[0].getCurrentUsage()
    except Exception:
        return 0

_drive_cache = {"drives": [], "last_check": 0.0}

def get_active_drives():
    now = time.time()
    if now - _drive_cache["last_check"] > 10.0 or not _drive_cache["drives"]:
        drives = []
        try:
            for p in psutil.disk_partitions(all=False):
                if not p.mountpoint:
                    continue
                opts = p.opts.lower()
                if 'fixed' in opts or 'removable' in opts:
                    try:
                        psutil.disk_usage(p.mountpoint)
                        drives.append(p.mountpoint)
                    except Exception:
                        continue
        except Exception:
            pass
        if not drives:
            drives = ['C:\\']
        _drive_cache["drives"] = drives
        _drive_cache["last_check"] = now
    return _drive_cache["drives"]

def get_disk_info():
    drives = get_active_drives()
    dc = psutil.disk_usage(drives[0]).percent if len(drives) > 0 else 0.0
    dd = psutil.disk_usage(drives[1]).percent if len(drives) > 1 else 0.0
    return dc, dd

_net_last = {"sent": 0, "recv": 0}

_disk_io_speed_last = {"read": 0, "write": 0, "time": 0.0}

def get_disk_io_speed():
    """Return system-wide disk read/write rates in MiB/s."""
    try:
        io = psutil.disk_io_counters()
        now = time.time()
        previous = _disk_io_speed_last
        elapsed = now - previous["time"] if previous["time"] else 0.0
        read_speed = max(0.0, io.read_bytes - previous["read"]) / elapsed / (1024 * 1024) if elapsed > 0 else 0.0
        write_speed = max(0.0, io.write_bytes - previous["write"]) / elapsed / (1024 * 1024) if elapsed > 0 else 0.0
        previous.update(read=io.read_bytes, write=io.write_bytes, time=now)
        return read_speed, write_speed
    except Exception:
        return 0.0, 0.0

def get_net_speed():
    io = psutil.net_io_counters()
    up   = (io.bytes_sent - _net_last["sent"]) / (1024 * 1024)
    down = (io.bytes_recv - _net_last["recv"]) / (1024 * 1024)
    _net_last["sent"] = io.bytes_sent
    _net_last["recv"] = io.bytes_recv
    return f"{up:.2f}", f"{down:.2f}"

def get_system_uptime():
    uptime = datetime.now().timestamp() - psutil.boot_time()
    h, rem = divmod(uptime, 3600)
    m, s   = divmod(rem, 60)
    return int(h), int(m), int(s)

def format_uptime():
    h, m, s = get_system_uptime()
    return f"\udb81\udf8c {h:02d}:{m:02d}:{s:02d}"


# ─── Edit GUI dialog ──────────────────────────────────────────────────────────
def open_edit_gui(item_cfg, category, index=None):
    config_now = load_config()
    dlg = QDialog()
    dlg.setWindowTitle(f"Edit — {item_cfg.get('id', 'Item')}")
    ew = config_now.get("edit_panel_width", 1000)
    eh = config_now.get("edit_panel_height", 700)
    dlg.setFixedSize(ew, eh)
    dlg.setStyleSheet(DIALOG_QSS)
    dlg.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose, False)
    
    screen_geo = QApplication.primaryScreen().availableGeometry()
    dlg.move(screen_geo.center().x() - ew // 2, screen_geo.center().y() - eh // 2)

    root_layout = QVBoxLayout(dlg)
    root_layout.setContentsMargins(10, 10, 10, 10)
    root_layout.setSpacing(8)

    title = QLabel(f"// EDIT :: {item_cfg.get('id', 'ITEM').upper()}")
    title.setStyleSheet(f"color: {CP_CYAN}; font-size: 13pt; font-weight: bold; padding: 4px 0;")
    root_layout.addWidget(title)

    panels = QHBoxLayout()
    panels.setSpacing(10)
    root_layout.addLayout(panels)

    # Left panel
    left_scroll = QScrollArea(); left_scroll.setWidgetResizable(True)
    left_w = QWidget(); left_layout = QVBoxLayout(left_w)
    left_layout.setSpacing(6); left_layout.setContentsMargins(6, 6, 6, 6)
    left_scroll.setWidget(left_w)
    l_weight = config_now.get("edit_left_weight", 1)
    panels.addWidget(left_scroll, l_weight)

    # 1. CORE SECTION (Top Section)
    grp_core = QGroupBox("CORE SETTINGS"); form_core = QVBoxLayout(); grp_core.setLayout(form_core)
    
    # Row 1: Text, Path, NF, SVG
    row1 = QWidget(); lay1 = QHBoxLayout(row1); lay1.setContentsMargins(0,0,0,0); lay1.setSpacing(10)
    text_le = QLineEdit(str(item_cfg.get("text", ""))); lay1.addWidget(QLabel("TEXT")); lay1.addWidget(text_le, 2)
    icon_path_le = QLineEdit(str(item_cfg.get("icon_path", ""))); lay1.addWidget(QLabel("PATH")); lay1.addWidget(icon_path_le, 3)
    nf_char_le = QLineEdit(str(item_cfg.get("nf_char", ""))); nf_char_le.setFixedWidth(40)
    lay1.addWidget(QLabel("NF")); lay1.addWidget(nf_char_le)

    svg_btn = QPushButton("SVG"); svg_btn.setFixedSize(50, 26)
    svg_btn.setStyleSheet("QPushButton { padding: 0px; }") # Remove large padding for this small button
    def _update_svg_preview(code):
        if not code:
            svg_btn.setText("SVG")
            svg_btn.setIcon(QIcon())
            return
        try:
            pix = QPixmap(24, 24)
            pix.fill(Qt.GlobalColor.transparent)
            p = QPainter(pix)
            renderer = QSvgRenderer(QByteArray(code.encode('utf-8')))
            if renderer.isValid():
                renderer.render(p)
                svg_btn.setText("")
                svg_btn.setIcon(QIcon(pix))
                svg_btn.setIconSize(QSize(20, 20))
            else:
                svg_btn.setText("ERR")
                svg_btn.setIcon(QIcon())
            p.end()
        except Exception as e:
            print(f"SVG preview update error: {e}")
            svg_btn.setText("ERR")
            svg_btn.setIcon(QIcon())
    _update_svg_preview(item_cfg.get("svg_content", ""))

    def _open_svg_dlg():
        try:
            dlg_svg = SvgInputDialog(item_cfg.get("svg_content", ""), item_cfg.get("svg_hover_map", {}), dlg)
            if dlg_svg.exec():
                item_cfg["svg_content"] = dlg_svg.svg_code
                item_cfg["svg_hover_map"] = dlg_svg.hover_map
                _update_svg_preview(dlg_svg.svg_code)
        except Exception as e:
            print(f"SVG dialog error: {e}")
    svg_btn.clicked.connect(_open_svg_dlg)
    lay1.addWidget(svg_btn)
    form_core.addWidget(row1)

    # Row 2: W, H, GAP
    row2 = QWidget(); lay2 = QHBoxLayout(row2); lay2.setContentsMargins(0,0,0,0); lay2.setSpacing(10)
    icon_w_le = QLineEdit(str(item_cfg.get("icon_width", 0))); icon_w_le.setFixedWidth(40)
    icon_h_le = QLineEdit(str(item_cfg.get("icon_height", 0))); icon_h_le.setFixedWidth(40)
    icon_gap_le = QLineEdit(str(item_cfg.get("icon_gap", 4))); icon_gap_le.setFixedWidth(40)

    lay2.addWidget(QLabel("ICON SCALING:  W"));  lay2.addWidget(icon_w_le)
    lay2.addWidget(QLabel("H"));  lay2.addWidget(icon_h_le)
    lay2.addWidget(QLabel("GAP")); lay2.addWidget(icon_gap_le)
    
    icon_pos_cb = QComboBox(); icon_pos_cb.addItems(["left", "right", "top", "bottom", "center"])
    icon_pos_cb.setCurrentText(item_cfg.get("icon_position", "left"))
    lay2.addWidget(QLabel(" ALIGN")); lay2.addWidget(icon_pos_cb); lay2.addStretch()
    form_core.addWidget(row2)

    left_layout.addWidget(grp_core)

    click_types = [("LEFT CLICK", "Button-1"), ("RIGHT CLICK", "Button-3"),
                   ("CTRL + LEFT", "Control-Button-1"), ("CTRL + RIGHT", "Control-Button-3")]
    
    first_bcfg = {}
    for _, bkey in click_types:
        bc = item_cfg.get("bindings", {}).get(bkey, {})
        if bc.get("type") == "popup":
            first_bcfg = bc; break

    _temp_colors = {
        "fg": item_cfg.get("fg", ""),
        "bg": item_cfg.get("bg", ""),
        "border_color": item_cfg.get("border_color", ""),
        "pop_bg": first_bcfg.get("bg_color", ""),
        "pop_border": first_bcfg.get("border_color", "")
    }

    def _set_color_btn(btn, col):
        if not col or col.lower() == "transparent":
            btn.setStyleSheet(f"background: transparent; color: {CP_TEXT}; border: 1px solid {CP_DIM};")
            return
        try:
            qcol = QColor(col)
            if qcol.alpha() == 0:
                btn.setStyleSheet(f"background: transparent; color: {CP_TEXT}; border: 1px solid {CP_DIM};")
            else:
                lc = qcol.lightness()
                btn.setStyleSheet(f"background: {col}; color: {'black' if lc > 128 else 'white'}; border: 1px solid {CP_DIM}; font-weight: bold;")
        except:
            btn.setStyleSheet(f"background: transparent; color: {CP_RED}; border: 1px solid {CP_RED};")

    def _pick_color(btn, temp_key):
        curr = _temp_colors[temp_key] or "#000000"
        qcurr = QColor(curr) if curr and curr != "transparent" else QColor(0,0,0,0)
        c = QColorDialog.getColor(qcurr, dlg, "Select Color", QColorDialog.ColorDialogOption.ShowAlphaChannel)
        if c.isValid():
            # Use HexArgb if it has transparency, else standard Hex
            hex_val = c.name(QColor.NameFormat.HexArgb).upper() if c.alpha() < 255 else c.name().upper()
            if c.alpha() == 0: hex_val = "transparent"
            _temp_colors[temp_key] = hex_val
            _set_color_btn(btn, hex_val)

    def _add_color_context(btn, temp_key):
        def show_menu(pos):
            menu = QMenu(); menu.setStyleSheet(DIALOG_QSS)
            act = menu.addAction("SET TRANSPARENT")
            if menu.exec(btn.mapToGlobal(pos)):
                _temp_colors[temp_key] = "transparent"
                _set_color_btn(btn, "transparent")
        btn.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        btn.customContextMenuRequested.connect(show_menu)
        btn.setToolTip("Left Click: Pick Color | Right Click: Set Transparent")

    # 2. APPEARANCE (Colors & Borders)
    grp_appear = QGroupBox("APPEARANCE"); form_appear = QFormLayout(); form_appear.setSpacing(6); grp_appear.setLayout(form_appear)
    
    
    fg_btn = QPushButton("FG"); fg_btn.setFixedWidth(60); _set_color_btn(fg_btn, _temp_colors["fg"])
    fg_btn.clicked.connect(lambda: _pick_color(fg_btn, "fg")); _add_color_context(fg_btn, "fg")
    
    bg_btn = QPushButton("BG"); bg_btn.setFixedWidth(60); _set_color_btn(bg_btn, _temp_colors["bg"])
    bg_btn.clicked.connect(lambda: _pick_color(bg_btn, "bg")); _add_color_context(bg_btn, "bg")
    
    col_row = QWidget(); col_lay = QHBoxLayout(col_row); col_lay.setContentsMargins(0,0,0,0); col_lay.setSpacing(10)
    col_lay.addWidget(fg_btn)
    col_lay.addWidget(bg_btn); col_lay.addStretch()
    form_appear.addRow("COLORS", col_row)

    id_le = QLineEdit(str(item_cfg.get("id", "")))
    form_appear.addRow("ID", id_le)
    
    border_px_le = QLineEdit(str(item_cfg.get("border", 0))); border_px_le.setFixedWidth(40)
    border_radius_le = QLineEdit(str(item_cfg.get("border_radius", 0))); border_radius_le.setFixedWidth(40)
    
    border_color_btn = QPushButton("BRD"); border_color_btn.setFixedWidth(60); _set_color_btn(border_color_btn, _temp_colors["border_color"])
    border_color_btn.clicked.connect(lambda: _pick_color(border_color_btn, "border_color")); _add_color_context(border_color_btn, "border_color")
    
    b_row = QWidget(); b_lay = QHBoxLayout(b_row); b_lay.setContentsMargins(0,0,0,0); b_lay.setSpacing(10)
    b_lay.addWidget(border_px_le); b_lay.addWidget(QLabel("RADIUS")); b_lay.addWidget(border_radius_le)
    b_lay.addWidget(QLabel("COLOR")); b_lay.addWidget(border_color_btn); b_lay.addStretch()
    
    form_appear.addRow("BORDER PX", b_row)

    width_le  = QLineEdit(str(item_cfg.get("width", 0)));  width_le.setFixedWidth(50)
    height_le = QLineEdit(str(item_cfg.get("height", 0))); height_le.setFixedWidth(50)
    dim_btn_row = QWidget(); dim_btn_lay = QHBoxLayout(dim_btn_row); dim_btn_lay.setContentsMargins(0,0,0,0); dim_btn_lay.setSpacing(10)
    dim_btn_lay.addWidget(width_le); dim_btn_lay.addWidget(QLabel("HEIGHT")); dim_btn_lay.addWidget(height_le); dim_btn_lay.addStretch()
    form_appear.addRow("WIDTH", dim_btn_row)

    left_layout.addWidget(grp_appear)

    # 3. FONT
    grp_font = QGroupBox("FONT"); form_font = QFormLayout(); form_font.setSpacing(6); grp_font.setLayout(form_font)
    
    # Load defaults from config if font not in item_cfg
    def_font = config_now.get("default_font", ["JetBrainsMono NFP", 16, "bold"])
    cur_font = item_cfg.get("font", def_font)
    
    font_family_cb = QComboBox(); font_family_cb.addItems(QFontDatabase.families())
    font_family_cb.setCurrentText(cur_font[0] if cur_font else "JetBrainsMono NFP")
    font_size_le = QLineEdit(str(cur_font[1]) if len(cur_font) > 1 else "16"); font_size_le.setFixedWidth(60)
    font_weight_cb = QComboBox(); font_weight_cb.addItems(["bold", "normal"])
    font_weight_cb.setCurrentText(cur_font[2] if len(cur_font) > 2 else "bold")
    font_override_chk = QCheckBox("OVERRIDE POPUP FONT")
    font_override_chk.setChecked(item_cfg.get("font_override", False))
    # Editing any font control opts this child out of the popup-wide font.
    font_family_cb.currentTextChanged.connect(lambda _value: font_override_chk.setChecked(True))
    font_size_le.textChanged.connect(lambda _value: font_override_chk.setChecked(True))
    font_weight_cb.currentTextChanged.connect(lambda _value: font_override_chk.setChecked(True))

    f_row = QWidget(); f_lay = QHBoxLayout(f_row); f_lay.setContentsMargins(0,0,0,0); f_lay.setSpacing(10)
    f_lay.addWidget(font_size_le); f_lay.addWidget(QLabel("WEIGHT")); f_lay.addWidget(font_weight_cb); f_lay.addStretch()

    form_font.addRow("FAMILY", font_family_cb); form_font.addRow("SIZE", f_row)
    form_font.addRow("", font_override_chk)
    left_layout.addWidget(grp_font)

    grp_pad = QGroupBox("SPACING"); form_pad = QFormLayout(); form_pad.setSpacing(6); grp_pad.setLayout(form_pad)
    padx_left_le  = QLineEdit(str(item_cfg.get("padx_left", 1))); padx_left_le.setFixedWidth(40)
    padx_right_le = QLineEdit(str(item_cfg.get("padx_right", 1))); padx_right_le.setFixedWidth(40)
    pady_top_le   = QLineEdit(str(item_cfg.get("pady_top", 0))); pady_top_le.setFixedWidth(40)
    pady_bottom_le = QLineEdit(str(item_cfg.get("pady_bottom", 0))); pady_bottom_le.setFixedWidth(40)
    
    margin_left_le  = QLineEdit(str(item_cfg.get("margin_left", 0))); margin_left_le.setFixedWidth(40)
    margin_right_le = QLineEdit(str(item_cfg.get("margin_right", 0))); margin_right_le.setFixedWidth(40)
    margin_top_le   = QLineEdit(str(item_cfg.get("margin_top", 0))); margin_top_le.setFixedWidth(40)
    margin_bottom_le = QLineEdit(str(item_cfg.get("margin_bottom", 0))); margin_bottom_le.setFixedWidth(40)

    p_row = QWidget(); p_lay = QHBoxLayout(p_row); p_lay.setContentsMargins(0,0,0,0); p_lay.setSpacing(8)
    p_lay.addWidget(QLabel("L")); p_lay.addWidget(padx_left_le)
    p_lay.addWidget(QLabel("R")); p_lay.addWidget(padx_right_le)
    p_lay.addWidget(QLabel("T")); p_lay.addWidget(pady_top_le)
    p_lay.addWidget(QLabel("B")); p_lay.addWidget(pady_bottom_le); p_lay.addStretch()
    form_pad.addRow("PADDING", p_row)

    m_row = QWidget(); m_lay = QHBoxLayout(m_row); m_lay.setContentsMargins(0,0,0,0); m_lay.setSpacing(8)
    m_lay.addWidget(QLabel("L")); m_lay.addWidget(margin_left_le)
    m_lay.addWidget(QLabel("R")); m_lay.addWidget(margin_right_le)
    m_lay.addWidget(QLabel("T")); m_lay.addWidget(margin_top_le)
    m_lay.addWidget(QLabel("B")); m_lay.addWidget(margin_bottom_le); m_lay.addStretch()
    form_pad.addRow("MARGINS", m_row)
    
    left_layout.addWidget(grp_pad)

    grp_place = QGroupBox("PLACEMENT"); form_place = QFormLayout(); form_place.setSpacing(6); grp_place.setLayout(form_place)
    group_le = QLineEdit(category or "buttons_left")
    
    initial_idx = index
    if initial_idx is None:
        initial_idx = len(config_now.get(group_le.text(), []))
    # Show 1-based index to user
    index_le = QLineEdit(str(initial_idx + 1)); index_le.setFixedWidth(60)
    
    def _on_group_txt_changed(text):
        if index is None:
            c = load_config()
            lst = c.get(text, [])
            if isinstance(lst, list): index_le.setText(str(len(lst) + 1))
            else: index_le.setText("1")
    group_le.textChanged.connect(_on_group_txt_changed)
    
    p_row = QWidget(); p_lay = QHBoxLayout(p_row); p_lay.setContentsMargins(0,0,0,0); p_lay.setSpacing(10)
    p_lay.addWidget(group_le); p_lay.addWidget(QLabel("INDEX")); p_lay.addWidget(index_le); p_lay.addStretch()
    form_place.addRow("GROUP/CATEGORY", p_row)
    left_layout.addWidget(grp_place)
    left_layout.addStretch()

    # Right panel
    right_scroll = QScrollArea(); right_scroll.setWidgetResizable(True)
    right_w = QWidget(); right_layout = QVBoxLayout(right_w)
    right_layout.setSpacing(6); right_layout.setContentsMargins(6, 6, 6, 6)
    right_scroll.setWidget(right_w)
    r_weight = config_now.get("edit_right_weight", 2)
    panels.addWidget(right_scroll, r_weight)
    _ctrl_lbl = QLabel("CONTROLS"); _ctrl_lbl.setObjectName("section_label"); right_layout.addWidget(_ctrl_lbl)

    click_types = [
        ("LEFT CLICK", "Button-1"),
        ("CTRL + LEFT", "Control-Button-1"),
        ("RIGHT CLICK", "Button-3"),
        ("CTRL + RIGHT", "Control-Button-3")
    ]
    binding_inputs = {}
    
    first_bcfg = {}
    for _, bkey in click_types:
        bc = item_cfg.get("bindings", {}).get(bkey, {})
        if bc.get("type") == "popup":
            first_bcfg = bc; break

    left_sec_frame = QFrame()
    left_sec_frame.setObjectName("left_sec_frame")
    left_sec_frame.setStyleSheet(f"QFrame#left_sec_frame {{ border: 1px solid {CP_CYAN}; border-radius: 4px; padding: 4px; margin-bottom: 8px; }}")
    left_sec_lay = QVBoxLayout(left_sec_frame)
    left_sec_lay.setContentsMargins(4, 4, 4, 4)
    left_sec_lay.setSpacing(6)

    right_sec_frame = QFrame()
    right_sec_frame.setObjectName("right_sec_frame")
    right_sec_frame.setStyleSheet(f"QFrame#right_sec_frame {{ border: 1px solid {CP_YELLOW}; border-radius: 4px; padding: 4px; margin-bottom: 8px; }}")
    right_sec_lay = QVBoxLayout(right_sec_frame)
    right_sec_lay.setContentsMargins(4, 4, 4, 4)
    right_sec_lay.setSpacing(6)

    right_layout.addWidget(left_sec_frame)
    right_layout.addWidget(right_sec_frame)

    for label_text, bkey in click_types:
        grp = QGroupBox(label_text); form = QFormLayout(); form.setSpacing(4); grp.setLayout(form)
        bcfg = item_cfg.get("bindings", {}).get(bkey, {})
        cmd_le   = QLineEdit(bcfg.get("cmd", bcfg.get("func", "")))
        
        cmd_row = QWidget(); cmd_lay = QHBoxLayout(cmd_row); cmd_lay.setContentsMargins(0,0,0,0); cmd_lay.setSpacing(4)
        cmd_lay.addWidget(cmd_le)
        if bkey in ["Control-Button-1", "Control-Button-3"]:
            btn_preset = QPushButton("▼")
            btn_preset.setFixedWidth(28)
            btn_preset.setStyleSheet(f"background-color: {CP_PANEL}; border: 1px solid {CP_DIM}; color: {CP_CYAN};")
            menu_preset = QMenu(dlg)
            menu_preset.setStyleSheet(f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; }} QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}")
            for module in CTRL_COMMAND_MODULES:
                act = QAction(module["name"], dlg)
                act.triggered.connect(lambda checked, c=module["cmd"], le=cmd_le: le.setText(c))
                menu_preset.addAction(act)
            btn_preset.setMenu(menu_preset)
            cmd_lay.addWidget(btn_preset)
            
        type_cb  = QComboBox(); type_cb.addItems(["subprocess", "run_command", "python", "function", "url", "popup"])
        type_cb.setCurrentText(bcfg.get("type", "subprocess"))
        hide_chk  = QCheckBox("Hide"); hide_chk.setChecked(bcfg.get("hide", False))
        admin_chk = QCheckBox("Admin");  admin_chk.setChecked(bcfg.get("admin", False))
        new_term_chk = QCheckBox("New Term"); new_term_chk.setChecked(bcfg.get("new_terminal", False))
        chk_row = QWidget(); chk_layout = QHBoxLayout(chk_row); chk_layout.setContentsMargins(0,0,0,0)
        chk_layout.addWidget(hide_chk); chk_layout.addWidget(admin_chk); chk_layout.addWidget(new_term_chk); chk_layout.addStretch()
        form.addRow("CMD", cmd_row); form.addRow("TYPE", type_cb); form.addRow("", chk_row)
        
        target_lay = left_sec_lay if bkey in ["Button-1", "Control-Button-1"] else right_sec_lay
        target_lay.addWidget(grp)
        binding_inputs[bkey] = {"cmd": cmd_le, "type": type_cb, "hide": hide_chk, "admin": admin_chk, "new_terminal": new_term_chk}

    # Dedicated POPUP SETTINGS section
    grp_pop = QGroupBox("POPUP SETTINGS"); pop_lay = QVBoxLayout(); pop_lay.setSpacing(8); grp_pop.setLayout(pop_lay)
    row_limit_le = QLineEdit(str(first_bcfg.get("row_limit", 10))); row_limit_le.setFixedWidth(40)
    item_spacing_le = QLineEdit(str(first_bcfg.get("item_spacing", 4))); item_spacing_le.setFixedWidth(40)
    compact_rows_chk = QCheckBox("COMPACT"); compact_rows_chk.setChecked(first_bcfg.get("compact_rows", False))

    pop_bg_btn = QPushButton("BG"); pop_bg_btn.setFixedWidth(60); _set_color_btn(pop_bg_btn, _temp_colors["pop_bg"])
    pop_bg_btn.clicked.connect(lambda: _pick_color(pop_bg_btn, "pop_bg"))

    pop_border_btn = QPushButton("BRD"); pop_border_btn.setFixedWidth(60); _set_color_btn(pop_border_btn, _temp_colors["pop_border"])
    pop_border_btn.clicked.connect(lambda: _pick_color(pop_border_btn, "pop_border"))

    pop_border_px_le = QLineEdit(str(first_bcfg.get("border_px", 1))); pop_border_px_le.setFixedWidth(40)
    pop_trans_chk = QCheckBox("TRANS"); pop_trans_chk.setChecked(first_bcfg.get("transparent_bg", False))

    # Popup-wide child font is applied to all children. Individual child font
    # settings can be changed afterward from that child's own settings.
    popup_child_font = first_bcfg.get("child_font", get_default_font())
    child_font_family_cb = QComboBox(); child_font_family_cb.addItems(QFontDatabase.families())
    child_font_family_cb.setCurrentText(popup_child_font[0] if popup_child_font else "JetBrainsMono NFP")
    child_font_size_le = QLineEdit(str(popup_child_font[1] if len(popup_child_font) > 1 else 16)); child_font_size_le.setFixedWidth(40)
    child_font_weight_cb = QComboBox(); child_font_weight_cb.addItems(["bold", "normal"])
    child_font_weight_cb.setCurrentText(popup_child_font[2] if len(popup_child_font) > 2 else "bold")

    row_pop = QWidget(); lay_p = QHBoxLayout(row_pop); lay_p.setContentsMargins(0,0,0,0); lay_p.setSpacing(10)
    lay_p.addWidget(QLabel("LIMIT")); lay_p.addWidget(row_limit_le)
    lay_p.addWidget(QLabel("GAP")); lay_p.addWidget(item_spacing_le)
    lay_p.addWidget(compact_rows_chk)
    lay_p.addWidget(pop_bg_btn); lay_p.addWidget(pop_border_btn)
    lay_p.addWidget(QLabel("PX")); lay_p.addWidget(pop_border_px_le)
    lay_p.addWidget(pop_trans_chk); lay_p.addStretch()
    pop_lay.addWidget(row_pop)
    child_font_row = QWidget(); child_font_lay = QHBoxLayout(child_font_row)
    child_font_lay.setContentsMargins(0, 0, 0, 0); child_font_lay.setSpacing(6)
    child_font_lay.addWidget(QLabel("CHILD FONT")); child_font_lay.addWidget(child_font_family_cb, 1)
    child_font_lay.addWidget(QLabel("SIZE")); child_font_lay.addWidget(child_font_size_le)
    child_font_lay.addWidget(child_font_weight_cb)
    pop_lay.addWidget(child_font_row)

    right_layout.addWidget(grp_pop)


    def _check_popup_visibility():
        any_popup = False
        for bkey in binding_inputs:
            if binding_inputs[bkey]["type"].currentText() == "popup":
                any_popup = True; break
        grp_pop.setEnabled(any_popup)

    for bkey in binding_inputs:
        binding_inputs[bkey]["type"].currentTextChanged.connect(_check_popup_visibility)
    _check_popup_visibility()
    right_layout.addStretch()

    btn_row = QHBoxLayout()
    btn_save = QPushButton("SAVE"); btn_save.setObjectName("btn_save")
    btn_delete = QPushButton("DELETE"); btn_delete.setObjectName("btn_delete")
    btn_save.setCursor(Qt.CursorShape.PointingHandCursor)
    btn_delete.setCursor(Qt.CursorShape.PointingHandCursor)
    btn_row.addWidget(btn_save); btn_row.addWidget(btn_delete)
    root_layout.addLayout(btn_row)

    def save():
        item_cfg["id"] = id_le.text()
        item_cfg["fg"] = _temp_colors["fg"]
        item_cfg["bg"] = _temp_colors["bg"]
        item_cfg["border_color"] = _temp_colors["border_color"]
        item_cfg["text"] = text_le.text()
        try:
            item_cfg["font"] = [font_family_cb.currentText(), int(font_size_le.text()), font_weight_cb.currentText()]
        except ValueError: pass
        item_cfg["font_override"] = font_override_chk.isChecked()
        try: item_cfg["border"] = int(border_px_le.text())
        except ValueError: pass
        try: item_cfg["border_radius"] = int(border_radius_le.text())
        except ValueError: pass
        try: item_cfg["width"]  = int(width_le.text())
        except ValueError: pass
        try: item_cfg["height"] = int(height_le.text())
        except ValueError: pass
        try: item_cfg["padx_left"]  = int(padx_left_le.text())
        except ValueError: pass
        try: item_cfg["padx_right"] = int(padx_right_le.text())
        except ValueError: pass
        try: item_cfg["pady_top"]  = int(pady_top_le.text())
        except ValueError: pass
        try: item_cfg["pady_bottom"] = int(pady_bottom_le.text())
        except ValueError: pass
        try: item_cfg["margin_left"]  = int(margin_left_le.text())
        except ValueError: pass
        try: item_cfg["margin_right"] = int(margin_right_le.text())
        except ValueError: pass
        try: item_cfg["margin_top"]  = int(margin_top_le.text())
        except ValueError: pass
        try: item_cfg["margin_bottom"] = int(margin_bottom_le.text())
        except ValueError: pass

        item_cfg["icon_path"] = icon_path_le.text()
        item_cfg["nf_char"]   = nf_char_le.text()
        try: item_cfg["icon_width"]  = int(icon_w_le.text())
        except ValueError: pass
        try: item_cfg["icon_height"] = int(icon_h_le.text())
        except ValueError: pass
        try: item_cfg["icon_gap"]    = int(icon_gap_le.text())
        except ValueError: pass
        item_cfg["icon_position"] = icon_pos_cb.currentText()

        new_bindings = {}
        for bkey, inputs in binding_inputs.items():
            cmd = inputs["cmd"].text()
            if not cmd: continue
            b_type = inputs["type"].currentText()
            new_bindings[bkey] = {
                "type": b_type, 
                "hide": inputs["hide"].isChecked(), 
                "admin": inputs["admin"].isChecked(),
                "new_terminal": inputs["new_terminal"].isChecked()
            }
            if b_type == "function": new_bindings[bkey]["func"] = cmd
            else:                    new_bindings[bkey]["cmd"]  = cmd
            if b_type == "popup":
                try: new_bindings[bkey]["row_limit"] = int(row_limit_le.text())
                except: new_bindings[bkey]["row_limit"] = 10
                try: new_bindings[bkey]["item_spacing"] = max(0, int(item_spacing_le.text()))
                except: new_bindings[bkey]["item_spacing"] = 4
                new_bindings[bkey]["compact_rows"] = compact_rows_chk.isChecked()
                try:
                    new_bindings[bkey]["child_font"] = [child_font_family_cb.currentText(), int(child_font_size_le.text()), child_font_weight_cb.currentText()]
                except ValueError:
                    new_bindings[bkey]["child_font"] = popup_child_font
                new_bindings[bkey]["bg_color"] = _temp_colors["pop_bg"]
                new_bindings[bkey]["transparent_bg"] = pop_trans_chk.isChecked()
                new_bindings[bkey]["border_color"] = _temp_colors["pop_border"]
                try: new_bindings[bkey]["border_px"] = int(pop_border_px_le.text())
                except: new_bindings[bkey]["border_px"] = 1
        item_cfg["bindings"] = new_bindings
        new_category = group_le.text()
        try:
            # Convert 1-based GUI index back to 0-based list index
            new_index = max(0, int(index_le.text()) - 1)
        except ValueError:
            new_index = None
        
        config = load_config()
        # 1. Remove from old category/position first
        if category != new_category and category in config and isinstance(config[category], list) and index is not None:
            if 0 <= index < len(config[category]): config[category].pop(index)
        
        target = config.get(new_category, [])
        if not isinstance(target, list) and new_category not in ["static_bindings"]: target = []
        
        if isinstance(target, list):
            # 2. If moving within same category, remove old position first
            if category == new_category and index is not None and 0 <= index < len(target):
                target.pop(index)
            
            # 3. Insert at new 0-based position
            if new_index is not None:
                # Clamp to list bounds
                insert_pos = min(new_index, len(target))
                target.insert(insert_pos, item_cfg)
            else:
                target.append(item_cfg)
            config[new_category] = target
        else:
            if new_category == "static_bindings":
                flat = {k: v for k, v in item_cfg.items() if k != "bindings"}
                flat.update(item_cfg.get("bindings", {}))
                config[new_category][item_cfg["id"]] = flat
            else: config[new_category][item_cfg["id"]] = item_cfg
        save_config(config)
        dlg.accept()
        if _main_window is not None:
            _main_window.reload_config()

    def delete():
        r = QMessageBox.question(dlg, "Delete", f"Delete '{item_cfg.get('id', 'this item')}'?",
                                 QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
        if r != QMessageBox.StandardButton.Yes: return
        config = load_config()
        if category in config:
            if isinstance(config[category], list):
                if index is not None and 0 <= index < len(config[category]): config[category].pop(index)
                else:
                    item_id = item_cfg.get("id")
                    config[category] = [i for i in config[category] if i.get("id") != item_id]
            else:
                item_id = item_cfg.get("id")
                if item_id in config[category]: del config[category][item_id]
        save_config(config)
        dlg.accept()
        if _main_window is not None:
            _main_window.reload_config()

    btn_save.clicked.connect(save); btn_delete.clicked.connect(delete); dlg.exec()


# ─── Rclone settings dialog ───────────────────────────────────────────────────
def open_rclone_settings():
    dlg = QDialog()
    dlg.setWindowTitle("Rclone Settings")
    dlg.resize(380, 200)
    dlg.setStyleSheet(DIALOG_QSS)
    layout = QVBoxLayout(dlg); layout.setContentsMargins(14, 14, 14, 14); layout.setSpacing(10)
    title = QLabel("// RCLONE SETTINGS")
    title.setStyleSheet(f"color: {CP_CYAN}; font-size: 15pt; font-weight: bold;")
    layout.addWidget(title)
    grp = QGroupBox("CHECK BEHAVIOUR"); form = QFormLayout(); form.setSpacing(8); grp.setLayout(form)
    cfg_now = load_config().get("rclone_settings", {"interval_min": 10, "simultaneous": True})
    interval_le = QLineEdit(str(cfg_now.get("interval_min", 10)))
    simul_chk = QCheckBox("Run simultaneously"); simul_chk.setChecked(bool(cfg_now.get("simultaneous", True)))
    form.addRow("INTERVAL (min)", interval_le); form.addRow("", simul_chk)
    layout.addWidget(grp)
    btn_save = QPushButton("SAVE"); btn_save.setObjectName("btn_save")
    btn_save.setCursor(Qt.CursorShape.PointingHandCursor); layout.addWidget(btn_save)
    def save():
        try: mins = int(interval_le.text())
        except ValueError: mins = 10
        config = load_config()
        config["rclone_settings"] = {"interval_min": mins, "simultaneous": simul_chk.isChecked()}
        save_config(config)
        dlg.accept()
    btn_save.clicked.connect(save); dlg.show()


# ─── Generic Popup Bar ────────────────────────────────────────────────────────
_active_popups = []

def close_all_popups():
    global _active_popups
    while _active_popups:
        p = _active_popups.pop()
        try:
            p.hide()
            p.deleteLater()
        except: pass

class AppEventFilter(QObject):
    def eventFilter(self, obj, event):
        try:
            if event.type() == QEvent.Type.MouseButtonPress:
                if _active_popups:
                    pos = event.globalPosition().toPoint()
                    # 1. If click is inside any active popup window, keep them open
                    in_popup = any(p.isVisible() and p.frameGeometry().contains(pos) for p in _active_popups)
                    if not in_popup:
                        # 2. Check if click is on any specific button that opened any popup in the chain
                        all_anchors = [p.anchor_widget for p in _active_popups]
                        w = QApplication.widgetAt(pos)
                        # If click is NOT on any trigger button in the chain, close everything
                        if w not in all_anchors:
                            close_all_popups()
            elif event.type() == QEvent.Type.ApplicationDeactivate:
                # Use QTimer to defer closing to avoid race conditions during focus loss
                QTimer.singleShot(100, close_all_popups)
        except Exception as e:
            logging.error(f"EventFilter error: {e}")
        return False

class GenericPopup(QFrame):
    def __init__(self, parent, category, anchor_widget, row_limit=10, border_color=None, border_px=1, bg_color=None, transparent_bg=False, item_spacing=4, compact_rows=False, child_font=None):
        super().__init__(parent, Qt.WindowType.Tool | Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint)
        self.setAttribute(Qt.WidgetAttribute.WA_StyledBackground)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        if transparent_bg:
            self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.category = category
        self.anchor_widget = anchor_widget
        self.row_limit = max(1, row_limit)
        self.compact_rows = compact_rows
        self.child_font = child_font
        bc = border_color or CP_RED
        bg = "transparent" if transparent_bg else (bg_color or "#1d2027")
        bpx = int(border_px)
        self.setStyleSheet(f"QFrame {{ background: {bg}; border: {bpx}px solid {bc}; }} QLabel {{ border: none; background: transparent; }}")
        self.layout = QGridLayout(self)
        self.layout.setContentsMargins(4, 2, 4, 2)
        self.layout.setHorizontalSpacing(max(0, int(item_spacing)))
        self.layout.setVerticalSpacing(max(0, int(item_spacing)))
        _active_popups.append(self)
        self.render_items()

    def paintEvent(self, event):
        opt = QStyleOption()
        opt.initFrom(self)
        painter = QPainter(self)
        self.style().drawPrimitive(QStyle.PrimitiveElement.PE_Widget, opt, painter, self)
        super().paintEvent(event)

    def closeEvent(self, event):
        if self in _active_popups:
            _active_popups.remove(self)
        super().closeEvent(event)

    def render_items(self):
        while self.layout.count():
            item = self.layout.takeAt(0)
            if item.widget(): item.widget().deleteLater()
        config = load_config()
        items = config.get(self.category, [])
        row, col = 0, 0
        for idx, cfg in enumerate(items):
            child_cfg = dict(cfg)
            if self.child_font and len(self.child_font) >= 2 and not child_cfg.get("font_override", False):
                child_cfg["font"] = self.child_font
            w = create_dynamic_button(None, child_cfg, self.category, idx, compact=self.compact_rows)
            self.layout.addWidget(w, row, col)
            col += 1
            if col >= self.row_limit: col = 0; row += 1
        _add_st_cfg = config.get("static_bindings", {}).get("add_button", {})
        add_bt = IconLabel(_add_st_cfg.get("text", "+"), _add_st_cfg)
        if _add_st_cfg: _apply_static_style(add_bt, "add_button")
        else: add_bt.setStyleSheet(f"color: {CP_GREEN}; font-family: 'JetBrainsMono NFP'; font-size: 18pt; font-weight: bold; padding: 0 5px;")
        add_bt.setCursor(Qt.CursorShape.PointingHandCursor)
        _new_cfg = {"text": "SUB", "fg": "#ffffff", "bg": CP_BG, "id": f"sub_{int(time.time())}", "bindings": {}}
        def _add_click(e, cat=self.category, cfg=_new_cfg):
            if e.modifiers() & Qt.KeyboardModifier.ShiftModifier: _open_static_edit("add_button")
            else: open_edit_gui(cfg, cat)
        add_bt.mousePressEvent = _add_click
        self.layout.addWidget(add_bt, row, col)
        self.adjustSize()

def open_popup_bar(category, anchor_widget, row_limit=10, border_color=None, border_px=1, bg_color=None, transparent_bg=False, item_spacing=4, compact_rows=False, child_font=None):
    # Identify which popup this button belongs to
    parent_popup = None
    curr = anchor_widget.parent()
    while curr:
        if isinstance(curr, GenericPopup):
            parent_popup = curr; break
        curr = curr.parent()

    # Toggle Check: If this exact popup is already active in the chain
    for i, p in enumerate(_active_popups):
        if p.category == category and p.anchor_widget == anchor_widget:
            # Close this popup and all its children
            while len(_active_popups) > i:
                _active_popups.pop().close()
            return

    # Sibling switching / Hierarchy management
    if not parent_popup:
        close_all_popups() # Fresh start from StatusBar trigger
    else:
        # Close everything opened AFTER the popup that contains this button
        # This ensures that clicking "Radarr" closes "Sonarr" if they share the same parent
        try:
            idx = _active_popups.index(parent_popup)
            while len(_active_popups) > idx + 1:
                _active_popups.pop().close()
        except ValueError:
            close_all_popups()

    config = load_config()
    offset = int(config.get("popup_y_offset", 2))
    popup = GenericPopup(_main_window, category, anchor_widget, row_limit, border_color, border_px=border_px, bg_color=bg_color, transparent_bg=transparent_bg, item_spacing=item_spacing, compact_rows=compact_rows, child_font=child_font)
    gpos = anchor_widget.mapToGlobal(anchor_widget.rect().topLeft())
    cx = gpos.x() + anchor_widget.width() // 2 - popup.width() // 2
    
    # Check if we are docked at the top
    is_docked = config.get("statusbar", {}).get("docked", False)
    if is_docked:
        # Move BELOW status bar
        popup.move(cx, gpos.y() + anchor_widget.height() + offset)
    else:
        # Move ABOVE status bar
        popup.move(cx, gpos.y() - popup.height() - offset)
        
    popup.show()
    popup.setFocus()

# ─── Dynamic button factory ───────────────────────────────────────────────────
def create_dynamic_button(parent_layout, btn_cfg, category, index=None, compact=False):
    _fg   = btn_cfg.get("fg", "") or "white"
    _bg   = btn_cfg.get("bg", "") or CP_BG
    text  = btn_cfg.get("text", "")
    font_cfg = btn_cfg.get("font", get_default_font())
    px_l  = int(btn_cfg.get("padx_left", 1))
    px_r  = int(btn_cfg.get("padx_right", 1))
    py_t  = int(btn_cfg.get("pady_top", 0))
    py_b  = int(btn_cfg.get("pady_bottom", 0))
    m_l   = int(btn_cfg.get("margin_left", 0))
    m_r   = int(btn_cfg.get("margin_right", 0))
    m_t   = int(btn_cfg.get("margin_top", 0))
    m_b   = int(btn_cfg.get("margin_bottom", 0))
    
    lbl = IconLabel(text, btn_cfg)
    bw, bh = btn_cfg.get("width", 0), btn_cfg.get("height", 0)
    if bw > 0: lbl.setFixedWidth(bw)
    if bh > 0: lbl.setFixedHeight(bh)
    fsize, fweight = font_cfg[1] if len(font_cfg) > 1 else 16, font_cfg[2] if len(font_cfg) > 2 else "bold"
    _border_px = int(btn_cfg.get("border", 0))
    _border_col = btn_cfg.get("border_color", "") or _bg
    _border_radius = int(btn_cfg.get("border_radius", 0))
    _border_css = f"border: {_border_px}px solid {_border_col};" if _border_px else "border: none;"
    lbl.setStyleSheet(f"color: {_fg}; background: {_bg}; font-family: '{font_cfg[0]}'; font-size: {fsize}pt; font-weight: {fweight}; {_border_css} border-radius: {_border_radius}px; margin-left: {m_l}px; margin-right: {m_r}px; margin-top: {m_t}px; margin-bottom: {m_b}px;")
    lbl.setContentsMargins(px_l, py_t, px_r, py_b)
    if compact:
        icon_height = int(btn_cfg.get("icon_height", 0))
        # Leave a few pixels beyond the font metrics for glyphs with taller
        # ascenders/descenders and platform-specific font rendering.
        lbl.setFixedHeight(max(lbl.fontMetrics().height(), icon_height) + py_t + py_b + 4)
    bindings = btn_cfg.get("bindings", {})
    
    def mousePressEvent(event):
        event.accept()

    def mouseReleaseEvent(event, _bindings=bindings, _cfg=btn_cfg, _cat=category, _idx=index, _lbl=lbl):
        if not _lbl.rect().contains(event.pos()): return
        mods, btn = event.modifiers(), event.button()
        if mods & Qt.KeyboardModifier.ShiftModifier: open_edit_gui(_cfg, _cat, _idx); return
        bkey = None
        if btn == Qt.MouseButton.LeftButton: bkey = "Control-Button-1" if mods & Qt.KeyboardModifier.ControlModifier else "Button-1"
        elif btn == Qt.MouseButton.RightButton: bkey = "Control-Button-3" if mods & Qt.KeyboardModifier.ControlModifier else "Button-3"
        if bkey and bkey in _bindings:
            action = _bindings[bkey]
            if action.get("type") == "popup": open_popup_bar(action.get("cmd", "popup_bar"), _lbl, action.get("row_limit", 10), action.get("border_color"), action.get("border_px", 1), action.get("bg_color"), action.get("transparent_bg", False), action.get("item_spacing", 4), action.get("compact_rows", False), action.get("child_font", get_default_font()))
            else: handle_action(action, _cfg, bkey)
    
    lbl.mousePressEvent = mousePressEvent
    lbl.mouseReleaseEvent = mouseReleaseEvent
    if parent_layout is not None: parent_layout.addWidget(lbl)
    return lbl


# ─── Static binding helpers ───────────────────────────────────────────────────
def _open_static_edit(key):
    cfg = load_config()
    sb = cfg.get("static_bindings", {})
    entry = sb.get(key, {})
    _binding_keys = {k: v for k, v in entry.items() if "Button" in k}
    item = {"id": key, "text": key, "fg": entry.get("fg", ""), "bg": entry.get("bg", ""), "font": entry.get("font", get_default_font()), "border": entry.get("border", 0), "border_color": entry.get("border_color", ""), "border_radius": entry.get("border_radius", 0), "width": entry.get("width", 0), "height": entry.get("height", 0), "padx_left": entry.get("padx_left", 0), "padx_right": entry.get("padx_right", 0), "pady_top": entry.get("pady_top", 0), "pady_bottom": entry.get("pady_bottom", 0), "margin_left": entry.get("margin_left", 0), "margin_right": entry.get("margin_right", 0), "margin_top": entry.get("margin_top", 0), "margin_bottom": entry.get("margin_bottom", 0), "icon_path": entry.get("icon_path", ""), "nf_char": entry.get("nf_char", ""), "svg_content": entry.get("svg_content", ""), "svg_hover_map": entry.get("svg_hover_map", {}), "icon_width": entry.get("icon_width", 0), "icon_height": entry.get("icon_height", 0), "icon_gap": entry.get("icon_gap", 4), "icon_position": entry.get("icon_position", "left"), "bindings": _binding_keys}
    open_edit_gui(item, "static_bindings")

def _apply_static_style(widget, key):
    cfg = load_config().get("static_bindings", {}).get(key, {})
    if not cfg: return
    if isinstance(widget, IconLabel): widget.btn_cfg = cfg
    fg, bg = cfg.get("fg", "") or "white", cfg.get("bg", "") or "transparent"
    font = cfg.get("font", get_default_font())
    border_px, border_radius = int(cfg.get("border", 0)), int(cfg.get("border_radius", 0))
    border_col = cfg.get("border_color", "") or bg
    border_css = f"border: {border_px}px solid {border_col};" if border_px else "border: none;"
    px_l, px_r = int(cfg.get("padx_left", 0)), int(cfg.get("padx_right", 0))
    py_t, py_b = int(cfg.get("pady_top", 0)), int(cfg.get("pady_bottom", 0))
    m_l, m_r = int(cfg.get("margin_left", 0)), int(cfg.get("margin_right", 0))
    m_t, m_b = int(cfg.get("margin_top", 0)), int(cfg.get("margin_bottom", 0))
    bw, bh = cfg.get("width", 0), cfg.get("height", 0)
    if bw > 0:
        widget.setFixedWidth(bw)
    else:
        widget.setMinimumWidth(0)
        widget.setMaximumWidth(16777215)
    if bh > 0:
        widget.setFixedHeight(bh)
    else:
        widget.setMinimumHeight(0)
        widget.setMaximumHeight(16777215)
    fw = font[2] if len(font) > 2 else "bold"
    widget.setStyleSheet(f"color: {fg}; background: {bg}; font-family: '{font[0]}'; font-size: {font[1] if len(font)>1 else 16}pt; font-weight: {fw}; {border_css} border-radius: {border_radius}px; padding-left: {px_l}px; padding-right: {px_r}px; padding-top: {py_t}px; padding-bottom: {py_b}px; margin-left: {m_l}px; margin-right: {m_r}px; margin-top: {m_t}px; margin-bottom: {m_b}px;")

def _bind_static(lbl, key, default_cmd):
    cfg = load_config().get("static_bindings", {}).get(key, {"Button-1": {"type": "subprocess", "cmd": default_cmd}})
    
    def mousePressEvent(event):
        event.accept()

    def mouseReleaseEvent(event, _cfg=cfg, _key=key, _lbl=lbl):
        if not _lbl.rect().contains(event.pos()): return
        mods, btn = event.modifiers(), event.button()
        if mods & Qt.KeyboardModifier.ShiftModifier: _open_static_edit(_key); return
        bkey = None
        if btn == Qt.MouseButton.LeftButton: bkey = "Control-Button-1" if mods & Qt.KeyboardModifier.ControlModifier else "Button-1"
        elif btn == Qt.MouseButton.RightButton: bkey = "Control-Button-3" if mods & Qt.KeyboardModifier.ControlModifier else "Button-3"
        if bkey and bkey in _cfg: handle_action(_cfg[bkey], _cfg, bkey)
    
    lbl.mousePressEvent = mousePressEvent
    lbl.mouseReleaseEvent = mouseReleaseEvent
    lbl.setCursor(Qt.CursorShape.PointingHandCursor); _apply_static_style(lbl, key)

def _bind_drive(lbl, key, drive_index):
    def mousePressEvent(event):
        event.accept()

    def mouseReleaseEvent(event, _key=key, _lbl=lbl, _idx=drive_index):
        if not _lbl.rect().contains(event.pos()): return
        mods, btn = event.modifiers(), event.button()
        if mods & Qt.KeyboardModifier.ShiftModifier:
            _open_static_edit(_key)
            return
        
        drives = get_active_drives()
        if len(drives) <= _idx:
            return
        drive_path = drives[_idx]
        
        cfg = load_config().get("static_bindings", {}).get(_key, {})
        bkey = None
        if btn == Qt.MouseButton.LeftButton:
            bkey = "Control-Button-1" if mods & Qt.KeyboardModifier.ControlModifier else "Button-1"
        elif btn == Qt.MouseButton.RightButton:
            bkey = "Control-Button-3" if mods & Qt.KeyboardModifier.ControlModifier else "Button-3"
            
        if bkey and bkey in cfg:
            handle_action(cfg[bkey], cfg, bkey)
        else:
            if btn == Qt.MouseButton.LeftButton and not (mods & Qt.KeyboardModifier.ControlModifier):
                import subprocess
                subprocess.Popen(f'explorer "{drive_path}"', shell=True)
                
    lbl.mousePressEvent = mousePressEvent
    lbl.mouseReleaseEvent = mouseReleaseEvent
    lbl.setCursor(Qt.CursorShape.PointingHandCursor)
    _apply_static_style(lbl, key)


# ─── CPU core bar widget ──────────────────────────────────────────────────────
BAR_WIDTH, BAR_HEIGHT = 8, 25
def _determine_bar_color(usage):
    if usage >= 90: return QColor("#8B0000")
    if usage >= 80: return QColor("#f12c2f")
    if usage >= 50: return QColor("#ff9282")
    return QColor("#14bcff")

class CpuCoreFrame(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        self._usages = psutil.cpu_percent(percpu=True)
        self.setFixedSize(len(self._usages) * (BAR_WIDTH + 2) + 4, BAR_HEIGHT + 4)
    def update_usages(self, usages): self._usages = usages; self.update()
    def paintEvent(self, event):
        painter = QPainter(self); painter.fillRect(self.rect(), QColor("#333333"))
        for i, usage in enumerate(self._usages):
            bar_h, color = int((usage / 100) * (BAR_HEIGHT / 2)), _determine_bar_color(usage)
            painter.fillRect(2 + i * (BAR_WIDTH + 2), 2 + (BAR_HEIGHT // 2) - bar_h, BAR_WIDTH, bar_h * 2, color)


class GpuGraph(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedSize(50, 20)
        self._history = [0] * 10
    def update_usage(self, usage):
        self._history.append(usage)
        self._history.pop(0)
        self.update()
    def paintEvent(self, event):
        painter = QPainter(self)
        painter.fillRect(self.rect(), QColor("#111111"))
        w, h = self.width(), self.height()
        bar_w = w // 10
        for i, val in enumerate(self._history):
            bar_h = int((val / 100) * h)
            # Determine color based on usage
            if val < 50: color = QColor(CP_GREEN)
            elif val < 80: color = QColor(CP_YELLOW)
            else: color = QColor(CP_RED)
            painter.fillRect(i * bar_w, h - bar_h, bar_w - 1, bar_h, color)
_git_queue = Queue()
_git_loop_started = False

def check_git_status(repo, q):
    if not os.path.exists(repo["path"]):
        q.put({"name": repo["name"], "text": repo["label"], "color": "#000000", "tooltip": "Path not found"})
        return
    try:
        # Single command: disable auto-gc/locks, fetch status + branch + upstream info
        # Use shell=False and ensure we don't spawn extra shells
        result = subprocess.run(
            ["git", "-c", "gc.auto=0", "--no-optional-locks", "status", "--porcelain=v1", "-b"],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            cwd=repo["path"], 
            creationflags=subprocess.CREATE_NO_WINDOW | 0x08000000, # CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB
            timeout=3
        )
    except Exception:
        return

    raw_lines = result.stdout.strip().splitlines()
    if not raw_lines:
        return

    header = raw_lines[0][3:].strip() if raw_lines[0].startswith("## ") else ""
    lines = raw_lines[1:] if raw_lines[0].startswith("## ") else raw_lines

    config = load_config()

    # Filter out files matching git_exclude_patterns
    exclude_patterns = config.get("git_exclude_patterns", [])
    if exclude_patterns:
        def _excluded(porcelain_line):
            fname = porcelain_line[3:].strip().replace("\\", "/")
            basename = fname.split("/")[-1]
            for pat in exclude_patterns:
                pat = pat.strip()
                if not pat:
                    continue
                if pat.startswith("*."):
                    if basename.endswith(pat[1:]):
                        return True
                else:
                    if basename == pat or fname.endswith(pat):
                        return True
            return False
        lines = [ln for ln in lines if not _excluded(ln)]
    git_cfg = config.get("git_status_colors", {"rules": ".json:#ff55ff", "default": "#fe1616"})
    default_color = git_cfg.get("default", "#fe1616")

    # Parse rules string: ".ext:color, .ext2:color"
    rules = {}
    for rule in git_cfg.get("rules", "").split(","):
        if ":" in rule:
            ext, col = rule.strip().split(":", 1)
            rules[ext.lower().strip()] = col.strip()

    if not lines:
        color = "#00ff21"  # Clean
    else:
        # Get all changed extensions
        changed_exts = set()
        for line in lines:
            fname = line[3:].strip().lower()
            _, ext = os.path.splitext(fname)
            changed_exts.add(ext)

        # If ALL changed files match a single rule, use that rule's color
        if len(changed_exts) == 1:
            ext = list(changed_exts)[0]
            color = rules.get(ext, default_color)
        elif changed_exts.issubset(rules.keys()):
            color = default_color
        else:
            color = default_color

    # Parse branch name and ahead/behind directly from porcelain header
    branch = ""
    ahead = behind = 0
    if header:
        if header.startswith("HEAD (no branch)") or header.startswith("No commits yet on ") or header.startswith("Initial commit on "):
            if " on " in header:
                branch = header.split(" on ", 1)[1].strip()
            else:
                branch = ""
        else:
            m_branch = re.match(r"^([^.\s\[]+|\S+?)(?:\.\.\.|\s|$)", header)
            if m_branch:
                branch = m_branch.group(1).strip()
            m_ahead = re.search(r"ahead (\d+)", header)
            if m_ahead:
                ahead = int(m_ahead.group(1))
            m_behind = re.search(r"behind (\d+)", header)
            if m_behind:
                behind = int(m_behind.group(1))

    text = repo["label"]
    tip = []
    if branch:
        bcol = branch_color(branch)
        tip.append(f'<span style="color:{bcol}; font-weight:bold;">\u25cf {_tip_esc(branch)}</span>')
    else:
        tip.append('<span style="color:#888888;">(detached / no branch)</span>')
    if ahead > 0 or behind > 0:
        tip.append(f"Upstream: {ahead} ahead, {behind} behind")
    if lines:
        for ln in lines[:15]:
            fcol = _git_file_color(ln)
            shown = _tip_esc(ln[:90])
            tip.append(f'<span style="color:{fcol};">{shown}</span>' if fcol else shown)
        if len(lines) > 15:
            tip.append(f"... and {len(lines) - 15} more")
    else:
        tip.append('<span style="color:#00ff21;">\u2713 Clean</span>')

    q.put({"name": repo["name"], "text": text, "color": color, "branch": branch, "has_changes": bool(lines), "indicator_style": config.get("git_indicator_style", "dot"), "tooltip": "<br/>".join(tip)})

def _git_status_loop(repos, q):
    while True:
        for repo in repos:
            check_git_status(repo, q)
        time.sleep(5)


# ─── Komorebi status ──────────────────────────────────────────────────────────
_komorebi_queue = Queue()

def _komorebi_parse_state(data):
    """Turn a parsed komorebi state dict into the compact snapshot dict pushed
    to the GUI. Shared by the poll loop and the event-pipe listener. Returns
    None when the state looks unusable (e.g. no monitors)."""
    try:
        monitors = data.get("monitors", {}).get("elements", [])
        if not monitors:
            return None
        screen = monitors[0]
        wss = screen.get("workspaces", {}).get("elements", [])
        focused = screen.get("workspaces", {}).get("focused", 0)
        workspaces = []
        focused_layout = ""
        apps = []  # every window on EVERY workspace: {hwnd, title, exe, ws_index, ws_name}
        for i, ws in enumerate(wss):
            windows = 0
            for cont in ws.get("containers", {}).get("elements", []):
                for w in cont.get("windows", {}).get("elements", []):
                    if isinstance(w, dict):
                        windows += 1
                        # apps are collected from ALL workspaces (dots below cap at 3)
                        apps.append({"hwnd": w.get("hwnd"), "title": w.get("title") or "",
                                     "exe": w.get("exe") or "", "ws": i,
                                     "ws_name": _komorebi_ws_name(ws, i)})
            # Only count tiled windows; floating ones are excluded from the count
            if i >= 3:
                continue
            layout = (ws.get("layout") or {}).get("Default", "BSP")
            if i == focused:
                focused_layout = layout
            workspaces.append({
                "index": i,
                "name": _komorebi_ws_name(ws, i),
                "layout": layout,
                "windows": windows,
                "tile": ws.get("tile", True),
                "monocle": bool(ws.get("monocle_container")),
                "maximized": bool(ws.get("maximized_window")),
            })
        if not focused_layout and 0 <= focused < len(wss):
            focused_layout = (wss[focused].get("layout") or {}).get("Default", "")
        return {"ok": True, "workspaces": workspaces, "focused": focused,
                "focused_layout": focused_layout, "apps": apps,
                "paused": bool(data.get("is_paused", False))}
    except Exception:
        return None


def _komorebi_put(q, item):
    """Timestamp a snapshot so the GUI drain can always pick the freshest one.
    Events, the poll, and one-shot refreshes race with each other, so
    last-pushed is not necessarily newest-data."""
    item["t"] = time.time()
    q.put(item)


def check_komorebi_status(q):
    """Poll komorebic state, push a compact dict into q. Never raises."""
    fail = {"ok": False, "workspaces": [], "focused": -1, "paused": False}
    try:
        result = subprocess.run(["komorebic", "state"], capture_output=True, text=True,
                                encoding="utf-8", errors="replace",
                                creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
        if result.returncode != 0:
            _komorebi_put(q, dict(fail))
            return
        data = json.loads(result.stdout)
        item = _komorebi_parse_state(data)
        _komorebi_put(q, item if item is not None else dict(fail))
    except Exception as e:
        logging.error(f"check_komorebi_status error: {e}")
        _komorebi_put(q, dict(fail))

_komorebi_fast_until = 0.0  # when > now, the poll loop ticks every 0.3s

def _kick_komorebi_refresh(seconds=8):
    """Speed up the poll loop briefly after a user action (focus/change layout)
    so the status bar reflects the new komorebi state almost instantly."""
    global _komorebi_fast_until
    _komorebi_fast_until = time.time() + seconds


def _komorebi_refresh_once(delay=0.2):
    """After a user action, wait briefly for komorebi to apply the command,
    then push a fresh state snapshot right away in a background thread.
    Bypasses the poll loop's sleep so the status bar updates almost instantly
    even if the loop is mid-sleep or mid-poll.

    When the event pipe is active it already delivers the change within
    milliseconds, so the manual push is skipped whenever an event has arrived
    since the action — this stops stale delayed snapshots from fighting the
    event stream (the rapid-click workspace jiggle)."""
    _kick_komorebi_refresh()
    event_time = _komorebi_last_event_time
    def _do():
        time.sleep(delay)
        if _komorebi_events_ok and _komorebi_last_event_time > event_time:
            return  # events already delivered the fresh state
        check_komorebi_status(_komorebi_queue)
    threading.Thread(target=_do, daemon=True).start()

def _komorebi_status_loop(q):
    while True:
        if _komorebi_events_ok:
            # The event pipe drives instant updates; skip polling entirely
            # while events are flowing, so a poll can never inject a stale
            # snapshot into a rapid-click burst. Only poll as a watchdog when
            # events have been quiet for 15s (missed-event safety net).
            if time.time() - _komorebi_last_event_time < 15.0:
                time.sleep(0.5)
                continue
        check_komorebi_status(q)
        if time.time() < _komorebi_fast_until:
            time.sleep(0.3)
        else:
            # Fallback cadence when events are not active: 2s. Chunked so a
            # kick mid-sleep is noticed promptly.
            chunks = 4 if not _komorebi_events_ok else 10
            for _ in range(chunks):
                if time.time() >= _komorebi_fast_until:
                    break
                time.sleep(0.5)


# ─── Komorebi event subscription (instant updates) ───────────────────────────
# komorebi pushes every state change over a named pipe (`komorebic subscribe`).
# Each message is one JSON line: {"event": {...}, "state": <full komorebi state>}.
# We parse the embedded state directly, so the status bar updates the moment
# anything changes — no subprocess, no polling. If komorebi or pywin32 is
# unavailable, the slow poll loop above stays as the safety net.
_komorebi_events_ok = False
_komorebi_listener_warned = False
_komorebi_last_sig = None
_komorebi_last_event_time = 0.0  # time of the last event received from the pipe


def _komorebi_item_sig(item):
    """Cheap signature of a snapshot, used to drop duplicate event pushes
    (e.g. every single resize event while dragging a window)."""
    try:
        return (
            item.get("focused"), bool(item.get("paused")),
            tuple((w["name"], w["layout"], w["windows"], bool(w["tile"]),
                   bool(w["monocle"]), bool(w["maximized"]))
                  for w in item.get("workspaces", [])),
            tuple(sorted((a.get("hwnd"), a.get("ws"), a.get("title"))
                         for a in item.get("apps", []))),
        )
    except Exception:
        return None


_KOMOREBI_RESIZE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "komorebi_resizes")
_komorebi_resize_lock = threading.Lock()
_komorebi_resize_last_applied = {}  # {(ws_idx, rule_idx): timestamp}
_komorebi_resize_active_keys = set()  # {(ws_idx, rule_idx)} currently matched on workspace
_komorebi_move_last_applied = {}  # {(hwnd, rule_idx): timestamp}


def _komorebi_get_resize_rules():
    cfg = load_config()
    enabled = bool(cfg.get("komorebi_auto_resize_enabled", True))
    rules = cfg.get("komorebi_resize_rules", [])
    if not isinstance(rules, list):
        rules = []
    return enabled, rules


def _komorebi_match_rule(rule, win):
    """Match a komorebi window dict {exe, title, class} against a resize rule."""
    kind = (rule.get("kind") or "Title").lower()
    if kind == "exe":
        target = win.get("exe") or ""
    elif kind == "class":
        target = win.get("class") or ""
    else:
        target = win.get("title") or ""
    pattern = rule.get("id") or ""
    if not pattern or not target:
        return False
    strat = (rule.get("matching_strategy") or "Contains").lower()
    if strat == "equals":
        return target.lower() == pattern.lower()
    if strat == "startswith":
        return target.lower().startswith(pattern.lower())
    if strat == "endswith":
        return target.lower().endswith(pattern.lower())
    if strat == "regex":
        try:
            return bool(re.search(pattern, target, re.IGNORECASE))
        except re.error:
            return False
    return pattern.lower() in target.lower()


def _komorebi_workspace_names_from_state(state):
    """Return list of workspace display names on monitor 0."""
    try:
        monitors = state.get("monitors", {}).get("elements", [])
        if not monitors:
            return []
        wss = monitors[0].get("workspaces", {}).get("elements", [])
        return [_komorebi_ws_name(ws, i) for i, ws in enumerate(wss)]
    except Exception:
        return []


def _komorebi_check_auto_resize(state):
    """Inspect focused workspace windows in komorebi state and auto-apply:
    1) move-to-named-workspace / move-to-workspace if rule has `target_workspace`
    2) load-resize / quick-load-resize when an enabled rule newly matches."""
    try:
        enabled, rules = _komorebi_get_resize_rules()
        if not enabled or not rules or not isinstance(state, dict):
            return
        if state.get("is_paused"):
            # A pause/restart can hide the window-removal events that normally
            # clear these keys. Reset them so a matching window after resume
            # is treated as a fresh match.
            with _komorebi_resize_lock:
                _komorebi_resize_active_keys.clear()
            return
        monitors = state.get("monitors", {}).get("elements", [])
        if not monitors:
            return
        screen = monitors[0]
        wss = screen.get("workspaces", {}).get("elements", [])
        focused_ws = screen.get("workspaces", {}).get("focused", 0)
        if not (0 <= focused_ws < len(wss)):
            return
        ws = wss[focused_ws]
        cur_ws_name = _komorebi_ws_name(ws, focused_ws)
        conts = ws.get("containers", {})
        c_elems = conts.get("elements", [])
        fc_idx = conts.get("focused", 0)
        focused_hwnd = None
        wins = []
        for ci, cont in enumerate(c_elems):
            c_wins = cont.get("windows", {})
            fw_idx = c_wins.get("focused", 0)
            for wi, w in enumerate(c_wins.get("elements", [])):
                if isinstance(w, dict):
                    hwnd = w.get("hwnd")
                    if ci == fc_idx and wi == fw_idx:
                        focused_hwnd = hwnd
                    wins.append({
                        "hwnd": hwnd,
                        "exe": w.get("exe") or "",
                        "title": w.get("title") or "",
                        "class": w.get("class") or "",
                    })
        if not wins:
            with _komorebi_resize_lock:
                for k in list(_komorebi_resize_active_keys):
                    if k[0] == focused_ws:
                        _komorebi_resize_active_keys.discard(k)
            return

        now = time.time()
        # 1) Check workspace-move rules on the focused window first
        if focused_hwnd is not None:
            focused_win = next((w for w in wins if w.get("hwnd") == focused_hwnd), None)
            if focused_win is not None:
                for idx, rule in enumerate(rules):
                    if not rule.get("enabled", True):
                        continue
                    target_ws = (rule.get("target_workspace") or "").strip()
                    if not target_ws:
                        continue
                    if target_ws.lower() == cur_ws_name.lower():
                        continue
                    if _komorebi_match_rule(rule, focused_win):
                        mkey = (focused_hwnd, idx)
                        with _komorebi_resize_lock:
                            last_m = _komorebi_move_last_applied.get(mkey, 0.0)
                            if now - last_m < 2.0:
                                continue
                            _komorebi_move_last_applied[mkey] = now
                        follow = bool(rule.get("follow_workspace", True))
                        subcmd = "move-to-named-workspace" if follow else "send-to-named-workspace"
                        subprocess.Popen(["komorebic", subcmd, target_ws],
                                         creationflags=subprocess.CREATE_NO_WINDOW)
                        logging.info(f"komorebi auto-move applied: {rule.get('kind')}={rule.get('id')} -> {subcmd} {target_ws}")
                        if follow:
                            # After moving & following, resize will trigger on the target workspace event
                            return
                        break

        # 2) Check resize rules on the focused workspace
        to_run = []
        with _komorebi_resize_lock:
            for idx, rule in enumerate(rules):
                if not rule.get("enabled", True):
                    _komorebi_resize_active_keys.discard((focused_ws, idx))
                    continue
                target_ws = (rule.get("target_workspace") or "").strip()
                if target_ws and target_ws.lower() != cur_ws_name.lower():
                    continue
                matched = any(_komorebi_match_rule(rule, w) for w in wins)
                key = (focused_ws, idx)
                if matched:
                    if key not in _komorebi_resize_active_keys:
                        _komorebi_resize_active_keys.add(key)
                        last_t = _komorebi_resize_last_applied.get(key, 0.0)
                        if now - last_t >= 1.5:
                            _komorebi_resize_last_applied[key] = now
                            to_run.append(rule)
                else:
                    _komorebi_resize_active_keys.discard(key)

        for rule in to_run:
            resize_file = (rule.get("resize_file") or "").strip()
            if resize_file and os.path.isfile(resize_file):
                cmd = ["komorebic", "load-resize", resize_file]
            elif not resize_file:
                if rule.get("target_workspace") and not rule.get("resize_file"):
                    # Move-only rule with no resize file specified -> skip quick-load-resize
                    continue
                cmd = ["komorebic", "quick-load-resize"]
            else:
                logging.warning(f"komorebi auto-resize file missing: {resize_file}")
                continue
            subprocess.Popen(cmd, creationflags=subprocess.CREATE_NO_WINDOW)
            logging.info(f"komorebi auto-resize applied: {rule.get('kind')}={rule.get('id')} -> {cmd}")
            break  # apply at most one resize per event tick
    except Exception as e:
        logging.debug(f"komorebi auto-resize check error: {e}")


def _komorebi_handle_event_line(line):
    """Called from the listener thread for every komorebi event line.
    Pushes a parsed snapshot into the queue only when something actually
    changed on screen."""
    global _komorebi_last_sig, _komorebi_last_event_time
    try:
        msg = json.loads(line)
        state = msg.get("state")
        if not isinstance(state, dict):
            # Unknown/older message shape — fall back to a fresh state fetch
            check_komorebi_status(_komorebi_queue)
            return
        _komorebi_check_auto_resize(state)
        item = _komorebi_parse_state(state)
        if item is None:
            check_komorebi_status(_komorebi_queue)
            return
        _komorebi_last_event_time = time.time()
        sig = _komorebi_item_sig(item)
        if sig is None or sig != _komorebi_last_sig:
            _komorebi_last_sig = sig
            _komorebi_put(_komorebi_queue, item)
    except Exception:
        pass


def _komorebi_event_listener():
    """Create a named pipe, subscribe komorebi to it, and push parsed state on
    every event. Retries forever in the background; never touches the GUI."""
    global _komorebi_events_ok, _komorebi_listener_warned
    try:
        import win32pipe, win32file, pywintypes
        import uuid
    except ImportError:
        if not _komorebi_listener_warned:
            _komorebi_listener_warned = True
            logging.warning("pywin32 not installed — komorebi stays on 2s polling")
        return
    while True:
        handle = None
        proc = None
        try:
            pipe_name = "mypygui-komorebi-" + uuid.uuid4().hex[:8]
            # No FILE_FLAG_OVERLAPPED — PeekNamedPipe requires a synchronous pipe.
            # The overlapped flag caused error 230 ("pipe state is invalid") on every
            # PeekNamedPipe call, causing the listener to immediately crash and retry.
            handle = win32pipe.CreateNamedPipe(
                "\\\\.\\pipe\\" + pipe_name,
                win32pipe.PIPE_ACCESS_DUPLEX,
                win32pipe.PIPE_TYPE_BYTE | win32pipe.PIPE_READMODE_BYTE | win32pipe.PIPE_WAIT,
                1, 1024 * 1024, 1024 * 1024, 0, None)
            proc = subprocess.Popen(
                ["komorebic", "subscribe", pipe_name],
                creationflags=subprocess.CREATE_NO_WINDOW,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            # ConnectNamedPipe blocks until a client connects. Run it in a
            # thread so we can apply a hard timeout without overlapped I/O.
            connect_result = [None]
            def _do_connect():
                try:
                    win32pipe.ConnectNamedPipe(handle, None)
                    connect_result[0] = True
                except pywintypes.error as ce:
                    connect_result[0] = ce
            ct = threading.Thread(target=_do_connect, daemon=True)
            ct.start()
            ct.join(timeout=5.0)
            if ct.is_alive():
                raise RuntimeError("komorebi never connected to the event pipe")
            if isinstance(connect_result[0], pywintypes.error):
                err = connect_result[0]
                if err.winerror != 535:  # ERROR_PIPE_CONNECTED → already connected, OK
                    raise err
            if not _komorebi_events_ok:
                _komorebi_events_ok = True
                _komorebi_listener_warned = False
                logging.info(f"komorebi event pipe active ({pipe_name})")
                # Reconcile rules against the current state after every fresh
                # subscription. Events during pause/restart may have been lost.
                try:
                    result = subprocess.run(
                        ["komorebic", "state"], capture_output=True, text=True,
                        encoding="utf-8", errors="replace",
                        creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
                    if result.returncode == 0:
                        _komorebi_check_auto_resize(json.loads(result.stdout))
                except Exception as state_error:
                    logging.debug(f"komorebi reconnect rule refresh failed: {state_error}")
            buf = b""
            while True:
                if proc is not None and proc.poll() is not None:
                    raise RuntimeError("komorebi event subscription exited")
                try:
                    avail = win32pipe.PeekNamedPipe(handle, 1024)[1]
                except pywintypes.error:
                    raise
                if avail:
                    _, data = win32file.ReadFile(handle, avail)
                    buf += data
                    while b"\n" in buf:
                        line, buf = buf.split(b"\n", 1)
                        line = line.strip()
                        if line:
                            _komorebi_handle_event_line(line)
                else:
                    time.sleep(0.02)
        except Exception as e:
            if _komorebi_events_ok:
                _komorebi_events_ok = False
                logging.error(f"komorebi event listener stopped: {e}")
            elif not _komorebi_listener_warned:
                _komorebi_listener_warned = True
                logging.warning(f"komorebi event listener unavailable: {e}")
            if proc is not None:
                try:
                    proc.kill()
                except Exception:
                    pass
            if handle is not None:
                try:
                    win32file.CloseHandle(handle)
                except Exception:
                    pass
            time.sleep(5)

_KOMOREBI_LAYOUTS = ["bsp", "columns", "rows", "vertical-stack", "horizontal-stack",
                     "ultrawide-vertical-stack", "grid", "right-main-vertical-stack"]

def _komorebi_layout_short(name):
    """Map komorebi layout name (e.g. 'VerticalStack') to a compact label."""
    if not name:
        return "—"
    m = {
        "BSP": "BSP", "Columns": "COL", "Rows": "ROW",
        "VerticalStack": "VSTK", "HorizontalStack": "HSTK",
        "UltrawideVerticalStack": "ULTW", "Grid": "GRID",
        "RightMainVerticalStack": "RMAIN",
    }
    return m.get(name, name[:4].upper())


_ROMAN_WS = ("I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X")


def _komorebi_ws_name(ws, i):
    """Workspace display name: use komorebi's name, else roman numeral."""
    n = ws.get("name") if isinstance(ws, dict) else None
    if n:
        return n
    return _ROMAN_WS[i] if i < len(_ROMAN_WS) else f"WS{i + 1}"


# ─── komorebi.json workspace app rules ────────────────────────────────────────
# Apps can be pinned to a workspace via `workspace_rules` on that workspace in
# komorebi.json (same {kind, id, matching_strategy} shape as ignore_rules).
_KOMOREBI_CFG_CANDIDATES = (
    os.path.join(os.path.expanduser("~"), ".config", "komorebi", "komorebi.json"),
    os.path.join(os.path.expanduser("~"), "komorebi.json"),
    os.path.join(os.environ.get("LOCALAPPDATA", ""), "komorebi", "komorebi.json"),
)


def _komorebi_config_path():
    """Path of the active komorebi.json (first existing candidate, or the
    default komorebi location if none exists yet)."""
    for p in _KOMOREBI_CFG_CANDIDATES:
        if p and os.path.exists(p):
            return p
    return _KOMOREBI_CFG_CANDIDATES[0]


def _komorebi_find_workspaces(cfg, name):
    """Yield every workspace dict named `name` across all monitors."""
    for mon in cfg.get("monitors") or []:
        for ws in mon.get("workspaces") or []:
            if (ws.get("name") or "") == name:
                yield ws


def _komorebi_get_workspace_rules(name):
    """Existing {kind, id, matching_strategy} rules pinned to a workspace."""
    try:
        with open(_komorebi_config_path(), encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception:
        return []
    out = []
    for ws in _komorebi_find_workspaces(cfg, name):
        out.extend(ws.get("workspace_rules") or [])
    seen, dedup = set(), []
    for r in out:
        key = (r.get("kind"), r.get("id"))
        if key not in seen:
            seen.add(key)
            dedup.append(r)
    return dedup


def _komorebi_save_workspace_rule(name, kind, ident, strategy, remove=False):
    """Add (or with remove=True remove) an app→workspace rule in komorebi.json,
    then reload komorebi so it takes effect immediately. True on success.
    Preserves the file's original indentation and line endings so the whole
    config is not reformatted."""
    path = _komorebi_config_path()
    try:
        with open(path, encoding="utf-8", newline="") as f:
            raw = f.read()
        cfg = json.loads(raw)
    except Exception:
        return False
    ws_list = list(_komorebi_find_workspaces(cfg, name))
    if not ws_list:
        return False
    for ws in ws_list:
        rules = ws.setdefault("workspace_rules", [])
        rules[:] = [r for r in rules
                    if not (r.get("kind") == kind and r.get("id") == ident)]
        if remove:
            if not rules:
                ws.pop("workspace_rules", None)
        else:
            rules.append({"kind": kind, "id": ident,
                          "matching_strategy": strategy})
    indent = 4
    m = re.search(r"\n( +)\"", raw)
    if m:
        indent = len(m.group(1))
    newline = "\r\n" if "\r\n" in raw else "\n"
    try:
        text = json.dumps(cfg, indent=indent, ensure_ascii=False)
        text = text.replace("\n", newline)
        if raw.endswith(("\r\n", "\n")):
            text += newline
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(text)
    except Exception:
        return False
    subprocess.Popen(["komorebic", "reload-configuration"],
                     creationflags=subprocess.CREATE_NO_WINDOW)
    return True


# Menus can't render HTML in plain actions, so komorebi menus use
# QWidgetAction + rich-text QLabels (transparent so hover highlight shows).
_KOMOREBI_MENU_QSS = (
    f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; padding: 4px; }}"
    f"QMenu::item {{ padding: 4px 8px; }}"
    f"QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}"
    f"QMenu::item:disabled {{ color: {CP_DIM}; }}"
    f"QMenu::separator {{ height: 1px; background: {CP_DIM}; margin: 4px 6px; }}"
)


def _menu_gpos(anchor_widget, menu, cursor_pos=None):
    """Return a global QPoint for menu.exec() so the menu pops BELOW the
    statusbar when it is docked (bar pinned top) and ABOVE it when not docked
    (like the popup windows). x follows the cursor (clamped to screen),
    anchor_widget can be None (falls back to the main window)."""
    if anchor_widget is None:
        anchor_widget = _main_window
    try:
        docked = load_config().get("statusbar", {}).get("docked", False)
    except Exception:
        docked = False
    win = anchor_widget.window()
    gw = win.geometry()
    mh = menu.sizeHint().height()
    if cursor_pos is not None:
        x = cursor_pos.x()
    else:
        x = anchor_widget.mapToGlobal(anchor_widget.rect().topLeft()).x()
    if docked:
        y = gw.y() + gw.height() + 2       # below the top-docked bar
    else:
        y = gw.y() - mh - 2                # above the (bottom) bar
    try:
        scr = QApplication.screenAt(gw.center()) or QApplication.primaryScreen()
        avail = scr.availableGeometry()
        x = max(avail.left() + 2, min(x, avail.right() - 400))
    except Exception:
        pass
    return QPoint(x, y)


# ─── Process Hover Popup ──────────────────────────────────────────────────────
class ProcessPopup(QFrame):
    """Frameless popup that shows top N processes by CPU or RAM usage.
    Appears on hover over the CPU / RAM status-bar buttons; each row has a
    ✕ kill button so you can terminate the process directly from the bar.
    """

    # Default process count (overridden by config key "proc_top_n")
    TOP_N = 8
    # Distinct color for rank numbers (#1, #2, …) — purple, different from
    # cyan/orange accents, dim-gray PID, and white process names
    RANK_COLOR = "#A78BFA"
    # Min ms the cursor must dwell on the button before the popup appears
    HOVER_DELAY_MS = 250
    # ms between auto-refreshes while the popup is visible
    REFRESH_MS = 2000

    def __init__(self, mode: str, parent=None):
        """mode: 'cpu' or 'ram'"""
        super().__init__(parent, Qt.WindowType.Tool | Qt.WindowType.FramelessWindowHint
                         | Qt.WindowType.WindowStaysOnTopHint)
        self.mode = mode  # 'cpu' or 'ram'
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, False)
        self._anchor_btn = None   # the IconLabel that opened us
        self._rows = []           # list of (row_w, name_lbl, pid_lbl, use_lbl, kill_btn)
        # Read configurable top-N (falls back to class default 8)
        self._top_n = load_config().get("proc_top_n", self.TOP_N)

        # ── outer border frame ────────────────────────────────────────────
        accent = CP_CYAN if mode == "cpu" else CP_ORANGE
        self.setStyleSheet(
            f"ProcessPopup {{ background: {CP_BG}; border: 1px solid {accent}; }}"
        )

        outer = QVBoxLayout(self)
        outer.setContentsMargins(1, 1, 1, 1)
        outer.setSpacing(0)

        # ── inner content widget ──────────────────────────────────────────
        inner = QWidget()
        inner.setStyleSheet(f"background: {CP_BG};")
        outer.addWidget(inner)

        self._vbox = QVBoxLayout(inner)
        self._vbox.setContentsMargins(6, 4, 6, 6)
        self._vbox.setSpacing(0)

        # ── header row ────────────────────────────────────────────────────
        hdr_row = QHBoxLayout()
        hdr_row.setContentsMargins(0, 0, 0, 4)
        hdr_row.setSpacing(4)

        icon = "🖥" if mode == "cpu" else "🧠"
        label_text = "CPU  TOP PROCESSES" if mode == "cpu" else "RAM  TOP PROCESSES"
        hdr = QLabel(f"  {icon}  {label_text}")
        hdr.setStyleSheet(
            f"color: {accent}; font-family: 'JetBrainsMono NFP', Consolas; "
            f"font-size: 9pt; font-weight: bold; background: transparent; border: none;"
        )
        hdr_row.addWidget(hdr)
        hdr_row.addStretch()

        # close button ✕
        close_btn = QPushButton("✕")
        close_btn.setFixedSize(18, 18)
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.setStyleSheet(
            f"QPushButton {{ background: transparent; color: {CP_DIM}; border: none; "
            f"font-size: 9pt; font-weight: bold; padding: 0; }}"
            f"QPushButton:hover {{ color: {CP_RED}; }}"
        )
        close_btn.clicked.connect(self.hide)
        hdr_row.addWidget(close_btn)
        self._vbox.addLayout(hdr_row)

        # ── separator ─────────────────────────────────────────────────────
        sep = QFrame()
        sep.setFrameShape(QFrame.Shape.HLine)
        sep.setStyleSheet(f"color: {CP_DIM}; background: {CP_DIM}; border: none; max-height: 1px;")
        self._vbox.addWidget(sep)

        # ── col header ────────────────────────────────────────────────────
        col_w = QWidget()
        col_w.setStyleSheet("background: transparent; border: none;")
        col_row = QHBoxLayout(col_w)
        col_row.setContentsMargins(2, 2, 2, 0)
        col_row.setSpacing(0)
        col_style = (
            f"color: #aaaaaa; font-family: 'JetBrainsMono NFP', Consolas; "
            f"font-size: 8pt; background: transparent; border: none;"
        )
        c_name = QLabel("PROCESS"); c_name.setStyleSheet(col_style)
        c_pid  = QLabel("PID");     c_pid.setFixedWidth(52); c_pid.setStyleSheet(col_style)
        c_use  = QLabel("USAGE");   c_use.setFixedWidth(52); c_use.setStyleSheet(col_style); c_use.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        c_kill = QLabel("");        c_kill.setFixedWidth(24); c_kill.setStyleSheet(col_style)
        col_row.addWidget(c_name); col_row.addStretch()
        col_row.addWidget(c_pid); col_row.addWidget(c_use); col_row.addWidget(c_kill)
        self._vbox.addWidget(col_w)

        # ── process rows (pre-built, updated in _refresh) ─────────────────
        self._proc_container = QWidget()
        self._proc_container.setStyleSheet("background: transparent; border: none;")
        self._proc_vbox = QVBoxLayout(self._proc_container)
        self._proc_vbox.setContentsMargins(0, 2, 0, 0)
        self._proc_vbox.setSpacing(1)
        self._vbox.addWidget(self._proc_container)
        self._build_rows()

        # ── auto-refresh timer ────────────────────────────────────────────
        self._refresh_timer = QTimer(self)
        self._refresh_timer.setInterval(self.REFRESH_MS)
        self._refresh_timer.timeout.connect(self._refresh)

        # ── hover-delay timer (show only after dwell) ─────────────────────
        self._show_timer = QTimer(self)
        self._show_timer.setSingleShot(True)
        self._show_timer.setInterval(self.HOVER_DELAY_MS)
        self._show_timer.timeout.connect(self._do_show)

        # track whether cursor is inside *us* (to avoid hiding when moving
        # from the button into the popup)
        self._cursor_inside = False

    # ── row building ──────────────────────────────────────────────────────

    def _build_rows(self):
        """Create _top_n row widgets (hidden initially).
        If rows already exist and the count changed, they are destroyed first.
        """
        # Clear any existing rows
        for row_w, *_ in self._rows:
            row_w.setParent(None)
        self._rows.clear()

        base_style = (
            f"font-family: 'JetBrainsMono NFP', Consolas; font-size: 9pt; "
            f"background: transparent; border: none;"
        )
        for i in range(self._top_n):
            row_w = QWidget()
            row_w.setStyleSheet(
                f"QWidget {{ background: transparent; border: none; }}"
                f"QWidget:hover {{ background: {CP_PANEL}; }}"
            )
            row_h = QHBoxLayout(row_w)
            row_h.setContentsMargins(2, 1, 2, 1)
            row_h.setSpacing(0)

            # rank — distinct purple color so it reads separately from names/PIDs
            rank_lbl = QLabel(f"#{i+1}")
            rank_lbl.setFixedWidth(30)
            rank_lbl.setStyleSheet(f"color: {self.RANK_COLOR}; " + base_style)

            # process name
            name_lbl = QLabel("—")
            name_lbl.setFixedWidth(162)
            name_lbl.setStyleSheet(f"color: {CP_TEXT}; " + base_style)

            # pid
            pid_lbl = QLabel("—")
            pid_lbl.setFixedWidth(52)
            pid_lbl.setStyleSheet(f"color: #aaaaaa; " + base_style)

            # usage
            use_lbl = QLabel("—")
            use_lbl.setFixedWidth(52)
            use_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            accent = CP_CYAN if self.mode == "cpu" else CP_ORANGE
            use_lbl.setStyleSheet(f"color: {accent}; font-weight: bold; " + base_style)

            # kill button
            kill_btn = QPushButton("✕")
            kill_btn.setFixedSize(22, 18)
            kill_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            kill_btn.setStyleSheet(
                f"QPushButton {{ background: transparent; color: #aaaaaa; border: none; "
                f"font-size: 9pt; font-weight: bold; padding: 0; }}"
                f"QPushButton:hover {{ background: transparent; color: {CP_RED}; }}"
            )
            kill_btn.setProperty("proc_pid", -1)
            kill_btn.setProperty("proc_name", "")
            kill_btn.clicked.connect(self._make_kill_handler(kill_btn))

            row_h.addWidget(rank_lbl)
            row_h.addWidget(name_lbl)
            row_h.addWidget(pid_lbl)
            row_h.addWidget(use_lbl)
            row_h.addWidget(kill_btn)

            self._proc_vbox.addWidget(row_w)
            self._rows.append((row_w, name_lbl, pid_lbl, use_lbl, kill_btn))

    def _make_kill_handler(self, btn):
        def _kill():
            pid = btn.property("proc_pid")
            name = btn.property("proc_name")
            if pid and pid > 0:
                try:
                    import psutil as _ps
                    proc = _ps.Process(pid)
                    proc.kill()
                    # small delay then refresh
                    QTimer.singleShot(400, self._refresh)
                except Exception as e:
                    logging.warning(f"ProcessPopup kill pid={pid} ({name}): {e}")
        return _kill

    # ── data fetch ────────────────────────────────────────────────────────

    def _get_top_procs(self):
        """Return list of (name, pid, value_pct) sorted desc, top _top_n."""
        try:
            import psutil as _ps
            procs = []
            if self.mode == "cpu":
                # cpu_percent is per-core (can exceed 100% on multi-core);
                # divide by cpu_count to normalise to 0–100% of total CPU.
                _ncpu = _ps.cpu_count() or 1
                for p in _ps.process_iter(["pid", "name", "cpu_percent"]):
                    try:
                        raw = p.info["cpu_percent"] or 0.0
                        procs.append((p.info["name"] or "?", p.info["pid"],
                                      raw / _ncpu))
                    except (_ps.NoSuchProcess, _ps.AccessDenied):
                        pass
            else:
                mem_total = _ps.virtual_memory().total
                for p in _ps.process_iter(["pid", "name", "memory_info"]):
                    try:
                        mi = p.info["memory_info"]
                        pct = (mi.rss / mem_total * 100.0) if mi else 0.0
                        procs.append((p.info["name"] or "?", p.info["pid"], pct))
                    except (_ps.NoSuchProcess, _ps.AccessDenied):
                        pass
            procs.sort(key=lambda x: x[2], reverse=True)
            return procs[:self._top_n]
        except Exception as e:
            logging.warning(f"ProcessPopup get_top_procs: {e}")
            return []

    def _refresh(self):
        """Fetch fresh data and update the row widgets."""
        procs = self._get_top_procs()
        accent = CP_CYAN if self.mode == "cpu" else CP_ORANGE
        for i, (row_w, name_lbl, pid_lbl, use_lbl, kill_btn) in enumerate(self._rows):
            if i < len(procs):
                name, pid, pct = procs[i]
                # truncate long names
                display = name if len(name) <= 22 else name[:20] + "…"
                name_lbl.setText(display)
                name_lbl.setToolTip(f"{name}  (PID {pid})")
                pid_lbl.setText(str(pid))
                use_lbl.setText(f"{pct:.1f}%")
                # heat colour: green < 20, yellow 20–60, red > 60
                if pct >= 60:
                    c = CP_RED
                elif pct >= 20:
                    c = CP_YELLOW
                else:
                    c = accent
                use_lbl.setStyleSheet(
                    f"color: {c}; font-weight: bold; font-family: 'JetBrainsMono NFP', Consolas; "
                    f"font-size: 9pt; background: transparent; border: none;"
                )
                kill_btn.setProperty("proc_pid", pid)
                kill_btn.setProperty("proc_name", name)
                row_w.show()
            else:
                row_w.hide()
        self.adjustSize()

    # ── show / hide logic ─────────────────────────────────────────────────

    def schedule_show(self, anchor_btn):
        """Called from the button's enterEvent. Starts the dwell timer."""
        self._anchor_btn = anchor_btn
        if not self.isVisible():
            self._show_timer.start()

    def cancel_show(self):
        """Called from the button's leaveEvent."""
        self._show_timer.stop()
        # give a tiny grace period — if cursor entered the popup itself, stay
        QTimer.singleShot(120, self._check_hide)

    def _do_show(self):
        """Actually show the popup after dwell delay."""
        # Re-read configurable top-N — rebuild rows if it changed
        new_n = load_config().get("proc_top_n", self.TOP_N)
        if new_n != self._top_n:
            self._top_n = new_n
            self._build_rows()
        self._refresh()
        self._position_popup()
        self.show()
        self.raise_()
        self._refresh_timer.start()

    def _position_popup(self):
        """Position above/below the statusbar next to the anchor button."""
        if self._anchor_btn is None:
            return
        try:
            docked = load_config().get("statusbar", {}).get("docked", False)
        except Exception:
            docked = False
        try:
            btn_gpos = self._anchor_btn.mapToGlobal(QPoint(0, 0))
            btn_h = self._anchor_btn.height()
            self.adjustSize()
            ph = self.height()
            pw = self.width()
            if docked:
                # bar is at top → popup goes below
                y = btn_gpos.y() + btn_h + 2
            else:
                # bar is at bottom → popup goes above
                y = btn_gpos.y() - ph - 2
            # x: align left edge to button, clamped to screen
            x = btn_gpos.x()
            try:
                scr = QApplication.screenAt(btn_gpos) or QApplication.primaryScreen()
                avail = scr.availableGeometry()
                x = max(avail.left() + 2, min(x, avail.right() - pw - 4))
                if docked:
                    y = max(avail.top() + 2, y)
                else:
                    y = min(avail.bottom() - ph - 4, y)
            except Exception:
                pass
            self.move(x, y)
        except Exception as e:
            logging.warning(f"ProcessPopup position: {e}")

    def _check_hide(self):
        if not self._cursor_inside and self.isVisible():
            self.hide()
            self._refresh_timer.stop()

    # ── Qt events ─────────────────────────────────────────────────────────

    def enterEvent(self, event):
        self._cursor_inside = True
        super().enterEvent(event)

    def leaveEvent(self, event):
        self._cursor_inside = False
        QTimer.singleShot(120, self._check_hide)
        super().leaveEvent(event)


# ─── Disk Hover Popup ─────────────────────────────────────────────────────────
class DiskPopup(QFrame):
    """Frameless popup showing per-drive usage + read/write I/O speed.
    Appears on hover over either disk button; auto-refreshes every 2s.
    """
    HOVER_DELAY_MS = 250
    REFRESH_MS     = 2000
    ACCENT         = CP_GREEN   # green border/accent — distinct from cyan/orange

    def __init__(self, parent=None):
        super().__init__(parent, Qt.WindowType.Tool | Qt.WindowType.FramelessWindowHint
                         | Qt.WindowType.WindowStaysOnTopHint)
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, False)
        self._anchor_btn   = None
        self._cursor_inside = False
        # per-drive I/O baseline for delta read/write speed
        self._io_last: dict = {}   # {mountpoint: (read_bytes, write_bytes)}

        self.setStyleSheet(
            f"DiskPopup {{ background: {CP_BG}; border: 1px solid {self.ACCENT}; }}"
        )

        outer = QVBoxLayout(self)
        outer.setContentsMargins(1, 1, 1, 1)
        outer.setSpacing(0)

        inner = QWidget()
        inner.setStyleSheet(f"background: {CP_BG};")
        outer.addWidget(inner)

        self._vbox = QVBoxLayout(inner)
        self._vbox.setContentsMargins(6, 4, 6, 6)
        self._vbox.setSpacing(0)

        # ── header ───────────────────────────────────────────────────────
        hdr_row = QHBoxLayout()
        hdr_row.setContentsMargins(0, 0, 0, 4)
        hdr_row.setSpacing(4)
        hdr = QLabel("  💾  DISK DRIVES")
        hdr.setStyleSheet(
            f"color: {self.ACCENT}; font-family: 'JetBrainsMono NFP', Consolas; "
            f"font-size: 9pt; font-weight: bold; background: transparent; border: none;"
        )
        hdr_row.addWidget(hdr)
        hdr_row.addStretch()
        close_btn = QPushButton("✕")
        close_btn.setFixedSize(18, 18)
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.setStyleSheet(
            f"QPushButton {{ background: transparent; color: {CP_DIM}; border: none; "
            f"font-size: 9pt; font-weight: bold; padding: 0; }}"
            f"QPushButton:hover {{ color: {CP_RED}; }}"
        )
        close_btn.clicked.connect(self.hide)
        hdr_row.addWidget(close_btn)
        self._vbox.addLayout(hdr_row)

        # ── separator ────────────────────────────────────────────────────
        sep = QFrame()
        sep.setFrameShape(QFrame.Shape.HLine)
        sep.setStyleSheet(f"color: {CP_DIM}; background: {CP_DIM}; border: none; max-height: 1px;")
        self._vbox.addWidget(sep)

        # ── column header ────────────────────────────────────────────────
        col_w = QWidget()
        col_w.setStyleSheet("background: transparent; border: none;")
        col_row = QHBoxLayout(col_w)
        col_row.setContentsMargins(2, 2, 2, 0)
        col_row.setSpacing(0)
        col_style = (
            f"color: #aaaaaa; font-family: 'JetBrainsMono NFP', Consolas; "
            f"font-size: 8pt; background: transparent; border: none;"
        )
        c_drv  = QLabel("DRIVE");  c_drv.setFixedWidth(50);  c_drv.setStyleSheet(col_style)
        c_used = QLabel("USED / TOTAL G"); c_used.setFixedWidth(110); c_used.setStyleSheet(col_style)
        c_pct  = QLabel("USE%");   c_pct.setFixedWidth(46);  c_pct.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter); c_pct.setStyleSheet(col_style)
        c_rd   = QLabel("R MB/s"); c_rd.setFixedWidth(62);   c_rd.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter); c_rd.setStyleSheet(col_style)
        c_wr   = QLabel("W MB/s"); c_wr.setFixedWidth(62);   c_wr.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter); c_wr.setStyleSheet(col_style)
        col_row.addWidget(c_drv)
        col_row.addWidget(c_used); col_row.addWidget(c_pct)
        col_row.addWidget(c_rd);  col_row.addWidget(c_wr)
        col_row.addStretch()
        self._vbox.addWidget(col_w)

        # ── drive rows container (rebuilt on refresh) ─────────────────────
        self._rows_widget = QWidget()
        self._rows_widget.setStyleSheet("background: transparent; border: none;")
        self._rows_vbox = QVBoxLayout(self._rows_widget)
        self._rows_vbox.setContentsMargins(0, 2, 0, 0)
        self._rows_vbox.setSpacing(1)
        self._vbox.addWidget(self._rows_widget)

        # ── timers ────────────────────────────────────────────────────────
        self._refresh_timer = QTimer(self)
        self._refresh_timer.setInterval(self.REFRESH_MS)
        self._refresh_timer.timeout.connect(self._refresh)

        self._show_timer = QTimer(self)
        self._show_timer.setSingleShot(True)
        self._show_timer.setInterval(self.HOVER_DELAY_MS)
        self._show_timer.timeout.connect(self._do_show)

    # ── data ──────────────────────────────────────────────────────────────

    def _get_drive_data(self):
        """Return list of dicts with usage + I/O delta for each active drive."""
        drives = get_active_drives()
        result = []
        try:
            io_all = psutil.disk_io_counters(perdisk=True)
        except Exception:
            io_all = {}

        # psutil perdisk keys on Windows are like "PhysicalDrive0" — map via
        # partition device path when possible; fall back to no-speed display
        # Build a mountpoint→(read,write) map using partition device names
        part_map: dict = {}
        try:
            for p in psutil.disk_partitions(all=False):
                dev = p.device.replace("\\", "").replace("/", "").upper()  # e.g. "C:"
                # find matching io key heuristically (same drive letter in key)
                for k, v in io_all.items():
                    if dev.rstrip(":") in k.upper():
                        part_map[p.mountpoint] = (v.read_bytes, v.write_bytes)
                        break
        except Exception:
            pass

        now = time.time()
        elapsed = max(self._io_last.get("_t", now - self.REFRESH_MS / 1000.0 - 0.001),
                      now - 60)  # cap at 60s
        dt = now - elapsed if now > elapsed else self.REFRESH_MS / 1000.0

        for mp in drives:
            try:
                usage = psutil.disk_usage(mp)
                used_gb  = usage.used  / (1024**3)
                total_gb = usage.total / (1024**3)
                pct      = usage.percent

                # I/O speed MB/s
                r_speed = w_speed = None
                if mp in part_map:
                    r_now, w_now = part_map[mp]
                    if mp in self._io_last:
                        r_prev, w_prev = self._io_last[mp]
                        r_speed = max(0.0, (r_now - r_prev) / dt / (1024**2))
                        w_speed = max(0.0, (w_now - w_prev) / dt / (1024**2))
                    self._io_last[mp] = (r_now, w_now)

                result.append({
                    "mp": mp,
                    "used_gb": used_gb,
                    "total_gb": total_gb,
                    "pct": pct,
                    "r_speed": r_speed,
                    "w_speed": w_speed,
                })
            except Exception:
                pass

        self._io_last["_t"] = now
        return result

    def _refresh(self):
        """Rebuild drive rows with fresh data."""
        # clear old rows
        while self._rows_vbox.count():
            item = self._rows_vbox.takeAt(0)
            if item.widget():
                item.widget().setParent(None)

        base = (
            f"font-family: 'JetBrainsMono NFP', Consolas; font-size: 9pt; "
            f"background: transparent; border: none;"
        )
        drives = self._get_drive_data()

        for d in drives:
            mp       = d["mp"].rstrip("\\")   # "C:" / "D:"
            used_gb  = d["used_gb"]
            total_gb = d["total_gb"]
            pct      = d["pct"]
            r_speed  = d["r_speed"]
            w_speed  = d["w_speed"]

            # heat color for usage %
            if pct >= 90:
                pct_color = CP_RED
            elif pct >= 70:
                pct_color = CP_YELLOW
            else:
                pct_color = self.ACCENT

            row_w = QWidget()
            row_w.setStyleSheet(
                f"QWidget {{ background: transparent; border: none; }}"
                f"QWidget:hover {{ background: {CP_PANEL}; }}"
            )
            row_h = QHBoxLayout(row_w)
            row_h.setContentsMargins(2, 2, 2, 2)
            row_h.setSpacing(0)

            # drive letter label
            drv_lbl = QLabel(mp)
            drv_lbl.setFixedWidth(50)
            drv_lbl.setStyleSheet(f"color: {self.ACCENT}; font-weight: bold; " + base)

            # used / total
            used_lbl = QLabel(f"{used_gb:.1f} / {total_gb:.1f} G")
            used_lbl.setFixedWidth(110)
            used_lbl.setStyleSheet(f"color: {CP_TEXT}; " + base)

            # usage %
            pct_lbl = QLabel(f"{pct:.1f}%")
            pct_lbl.setFixedWidth(46)
            pct_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            pct_lbl.setStyleSheet(f"color: {pct_color}; font-weight: bold; " + base)

            # read speed
            r_txt = f"{r_speed:.1f}" if r_speed is not None else "—"
            r_lbl = QLabel(r_txt)
            r_lbl.setFixedWidth(62)
            r_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            r_lbl.setStyleSheet(f"color: #aaaaaa; " + base)

            # write speed
            w_txt = f"{w_speed:.1f}" if w_speed is not None else "—"
            w_lbl = QLabel(w_txt)
            w_lbl.setFixedWidth(62)
            w_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            w_lbl.setStyleSheet(f"color: #aaaaaa; " + base)

            row_h.addWidget(drv_lbl)
            row_h.addWidget(used_lbl)
            row_h.addWidget(pct_lbl)
            row_h.addWidget(r_lbl)
            row_h.addWidget(w_lbl)
            self._rows_vbox.addWidget(row_w)

        self.adjustSize()

    # ── show / hide ───────────────────────────────────────────────────────

    def schedule_show(self, anchor_btn):
        self._anchor_btn = anchor_btn
        if not self.isVisible():
            self._show_timer.start()

    def cancel_show(self):
        self._show_timer.stop()
        QTimer.singleShot(120, self._check_hide)

    def _do_show(self):
        self._refresh()
        self._position_popup()
        self.show()
        self.raise_()
        self._refresh_timer.start()

    def _position_popup(self):
        if self._anchor_btn is None:
            return
        try:
            docked = load_config().get("statusbar", {}).get("docked", False)
            btn_gpos = self._anchor_btn.mapToGlobal(QPoint(0, 0))
            btn_h    = self._anchor_btn.height()
            self.adjustSize()
            ph, pw = self.height(), self.width()
            y = (btn_gpos.y() + btn_h + 2) if docked else (btn_gpos.y() - ph - 2)
            x = btn_gpos.x()
            try:
                scr   = QApplication.screenAt(btn_gpos) or QApplication.primaryScreen()
                avail = scr.availableGeometry()
                x = max(avail.left() + 2, min(x, avail.right() - pw - 4))
                y = max(avail.top() + 2, y) if docked else min(avail.bottom() - ph - 4, y)
            except Exception:
                pass
            self.move(x, y)
        except Exception as e:
            logging.warning(f"DiskPopup position: {e}")

    def _check_hide(self):
        if not self._cursor_inside and self.isVisible():
            self.hide()
            self._refresh_timer.stop()

    def enterEvent(self, event):
        self._cursor_inside = True
        super().enterEvent(event)

    def leaveEvent(self, event):
        self._cursor_inside = False
        QTimer.singleShot(120, self._check_hide)
        super().leaveEvent(event)





def _menu_rich_action(menu, html, callback=None, disabled=False, indent=False):
    """Add a menu item rendered as rich colored HTML (matches tooltip style).
    QMenu actions cannot render HTML, so each item is a QWidgetAction hosting
    a transparent rich-text QLabel; the menu's hover highlight shows through.
    """
    act = QWidgetAction(menu)
    lbl = QLabel(html)
    lbl.setTextFormat(Qt.TextFormat.RichText)
    lbl.setWordWrap(False)
    lbl.setFixedHeight(22)
    lbl.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
    try:
        indent_px = int(load_config().get("komorebi_item_indent", 20))
    except Exception:
        indent_px = 20
    pad_left = f"{indent_px}px" if indent else "6px"
    lbl.setStyleSheet(
        f"background: transparent; padding: 0px 8px 0px {pad_left};"
        " font-family: 'JetBrainsMono NFP', 'Consolas', 'Segoe UI', 'Kalpurush', 'Vrinda', sans-serif; font-size: 9pt;")
    lbl.setCursor(Qt.CursorShape.PointingHandCursor if not disabled
                   else Qt.CursorShape.ArrowCursor)
    act.setDefaultWidget(lbl)
    if disabled:
        act.setEnabled(False)
    elif callback is not None:
        act.triggered.connect(callback)
    menu.addAction(act)
    return act


def delete_git_lock_files(path):
    """Remove .git/index.lock for the repo at `path` (a stuck lock causes
    'Unable to create index.lock' errors when committing/pulling)."""
    lock_file = os.path.join(path, ".git", "index.lock")
    try:
        if os.path.exists(lock_file):
            os.remove(lock_file)
            QMessageBox.information(None, "Git Lock", f"Deleted lock file:\n{lock_file}")
        else:
            QMessageBox.information(None, "Git Lock", "No lock file found - nothing to delete.")
    except Exception as e:
        QMessageBox.warning(None, "Git Lock", f"Error deleting lock file:\n{e}")

def apply_git_style(lbl, cfg):
    fg, bg = cfg.get("fg", "") or "white", cfg.get("bg", "") or "transparent"
    font = cfg.get("font", get_default_font())
    bw, bh = cfg.get("width", 0), cfg.get("height", 0)
    if bw > 0: lbl.setFixedWidth(bw)
    if bh > 0: lbl.setFixedHeight(bh)
    fw = font[2] if len(font) > 2 else "bold"
    lbl.setStyleSheet(f"color: {fg}; background: {bg}; font-family: '{font[0]}'; font-size: {font[1] if len(font)>1 else 15}pt; font-weight: {fw}; border: none; background: transparent;")

# ─── Branch dot + hover tooltip for git labels ────────────────────────────────
_BRANCH_FIXED_COLORS = {
    "main":    "#FF003C",
    "master":  "#FF934B",
    "dev":     "#00ff21",
    "develop": "#00ff21",
    "staging": "#00F0FF",
    "release": "#B388FF",
    "hotfix":  "#FF4081",
    "feature": "#FFD740",
}

def branch_color(name):
    """Stable color per branch: user override from config first, then fixed
    palette for common branches, deterministic hue for anything else."""
    if not name:
        return "#666666"
    try:
        overrides = load_config().get("branch_colors") or {}
        if isinstance(overrides, dict) and overrides.get(name):
            return overrides[name]
    except Exception:
        pass
    nl = name.lower()
    for key, col in _BRANCH_FIXED_COLORS.items():
        if nl == key or nl.startswith(key + "/") or nl.startswith(key + "-") or nl.startswith(key + "_"):
            return col
    h = 0
    for ch in name:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    qc = QColor()
    qc.setHslF((h % 360) / 360.0, 0.85, 0.62)
    return qc.name()


def _tip_esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _git_file_color(line):
    """Color a porcelain status line: A=added(green) M=modified(yellow)
    D=deleted(pink) R/C=renamed(cyan) ??=untracked(red) U=unmerged(magenta)."""
    code = (line[:2] or "").strip()
    if code == "??":
        return "#FF003C"
    for ch in code:
        if ch == "A": return "#00ff21"
        if ch == "M": return "#FFD740"
        if ch == "D": return "#FF6B6B"
        if ch in "RC": return "#00F0FF"
        if ch == "U": return "#FF4081"
    return ""


class GitIconLabel(IconLabel):
    """IconLabel with a branch-color indicator (dot or underline) at the bottom,
    configurable from the settings dialog."""

    def __init__(self, text, btn_cfg, parent=None):
        super().__init__(text, btn_cfg, parent)
        self._branch_color = None
        self._indicator_style = "dot"

    def set_branch_color(self, color):
        self._branch_color = color
        self.update()

    def set_indicator_style(self, style):
        self._indicator_style = style if style in ("dot", "underline") else "dot"
        self.update()

    def paintEvent(self, event):
        super().paintEvent(event)
        if not self._branch_color:
            return
        try:
            p = QPainter(self)
            p.setRenderHint(QPainter.RenderHint.Antialiasing)
            p.setBrush(QColor(self._branch_color))
            if self._indicator_style == "underline":
                p.setPen(Qt.PenStyle.NoPen)
                bar_w = min(self.width() - 2, 48)
                bx = (self.width() - bar_w) // 2
                p.drawRect(bx, self.height() - 4, bar_w, 3)
            else:
                p.setPen(QPen(QColor("#111111"), 1))
                r = 3
                cx = self.width() - r - 2
                cy = self.height() - r - 2
                p.drawEllipse(cx - r, cy - r, r * 2, r * 2)
            p.end()
        except Exception as e:
            logging.error(f"GitIconLabel indicator error: {e}")


# ─── app→workspace window capture (mirrors asset/komorebi/komorebi_gui_custom.py) ──
def _komorebi_capture_timeout():
    """Capture timeout (s) from komorebi.json gui_settings, default 3 — the
    same setting the komorebi GUI tool uses."""
    try:
        with open(_komorebi_config_path(), encoding="utf-8") as f:
            cfg = json.load(f)
        return max(1, int(cfg.get("gui_settings", {}).get("capture_timeout") or 3))
    except Exception:
        return 3


class _WindowCaptureDialog(QDialog):
    """Wait for the user to target a window: CLICK mode polls for a fresh
    mouse press on the target window; TIMEOUT mode counts down while the user
    hovers it (capture happens at the cursor). Mirrors the komorebi GUI tool."""
    def __init__(self, mode, seconds=3, parent=None):
        super().__init__(parent)
        self.mode = mode
        self.remaining = seconds
        self.captured = False
        self.setWindowTitle("Capture Window")
        self.setStyleSheet(DIALOG_QSS)
        self.setFixedWidth(380)
        v = QVBoxLayout(self)
        self.lbl = QLabel("")
        self.lbl.setWordWrap(True)
        self.lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        v.addWidget(self.lbl)
        cancel = QPushButton("Cancel")
        cancel.clicked.connect(self.reject)
        v.addWidget(cancel)
        try:  # center of the primary screen
            scr = QApplication.primaryScreen()
            g = scr.availableGeometry()
            self.move(g.center().x() - self.width() // 2,
                      g.center().y() - self.height() // 2)
        except Exception:
            pass
        if mode == "click":
            self.lbl.setText("Click the target window now.\nThe captured "
                             "info will be used for this workspace's rule.")
            self.waiting_for_release = True
            self.timer = QTimer(self)
            self.timer.timeout.connect(self._poll_click)
            self.timer.start(50)
        else:
            self._update_timeout()
            self.timer = QTimer(self)
            self.timer.timeout.connect(self._tick_timeout)
            self.timer.start(1000)

    def _poll_click(self):
        try:
            import win32api, win32gui, win32process
        except ImportError:
            self.reject()
            return
        lb = win32api.GetAsyncKeyState(0x01)
        if self.waiting_for_release:
            if lb == 0:
                self.waiting_for_release = False
            return
        if lb < 0:
            # Ignore presses that land on our own dialog (e.g. the Cancel
            # button) so a cancel click can't be mistaken for a target press.
            try:
                pos = win32api.GetCursorPos()
                hwnd = win32gui.WindowFromPoint(pos)
                _, pid = win32process.GetWindowThreadProcessId(hwnd)
            except Exception:
                pid = -1
            if pid == os.getpid():
                return
            self.timer.stop()
            self.captured = True
            self.accept()

    def _update_timeout(self):
        self.lbl.setText("Position the cursor over the target window.\n"
                         f"Capturing in {self.remaining} s…")

    def _tick_timeout(self):
        self.remaining -= 1
        if self.remaining <= 0:
            self.timer.stop()
            self.captured = True
            self.accept()
        else:
            self._update_timeout()


class _WindowAttributePicker(QDialog):
    """Pick which captured attribute (Exe/Title/Class/Path) becomes the
    workspace-rule identifier — the same choice the komorebi GUI tool offers."""
    def __init__(self, parent, info):
        super().__init__(parent)
        self.setWindowTitle("Window Captured")
        self.setStyleSheet(DIALOG_QSS)
        self.setFixedWidth(460)
        self.choice = None
        v = QVBoxLayout(self)
        head = QLabel(f"Captured: <b>{_tip_esc(info.get('Title') or '?')}</b>\n"
                      "Match this window to the workspace by:")
        head.setWordWrap(True)
        v.addWidget(head)
        added = False
        for kind in ("Exe", "Title", "Class", "Path"):
            val = (info.get(kind) or "").strip()
            if not val or val.lower() == "unknown":
                continue
            b = QPushButton(f"{kind.upper()}: {val}")
            b.setStyleSheet("text-align: left; padding: 6px 10px;")
            b.clicked.connect(lambda ch, k=kind, v=val: self._pick(k, v))
            v.addWidget(b)
            added = True
        if not added:
            warn = QLabel("No usable window info was captured.\n"
                          "You can still add the rule manually.")
            warn.setWordWrap(True)
            v.addWidget(warn)
        cancel = QPushButton("Cancel")
        cancel.clicked.connect(self.reject)
        v.addWidget(cancel)

    def _pick(self, kind, val):
        self.choice = (kind, val)
        self.accept()


class _KomorebiAutoResizeDialog(QDialog):
    """Manage auto-load-resize rules by window Title / Exe / Class.
    Each rule can be toggled on/off independently and optionally points to
    a saved resize JSON file (via `komorebic save-resize`); if blank, falls
    back to `komorebic quick-load-resize`."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Komorebi Window Rules")
        self.setStyleSheet(DIALOG_QSS)
        self.resize(820, 440)
        v = QVBoxLayout(self)
        v.setSpacing(8)

        cfg = load_config()
        self._rules = [dict(r) for r in (cfg.get("komorebi_resize_rules") or []) if isinstance(r, dict)]

        top = QHBoxLayout()
        self._global_chk = QCheckBox("Enable Window Rules globally")
        self._global_chk.setChecked(bool(cfg.get("komorebi_auto_resize_enabled", True)))
        top.addWidget(self._global_chk)
        top.addStretch()
        hint = QLabel("Matches focused workspace windows on Komorebi events")
        hint.setStyleSheet("color: #8f9bae; font-size: 8pt;")
        top.addWidget(hint)
        v.addLayout(top)

        self._table = QTableWidget(0, 6)
        self._table.setHorizontalHeaderLabels(["ON", "KIND", "MATCH", "IDENTIFIER", "WORKSPACE", "RESIZE FILE"])
        self._table.horizontalHeader().setStretchLastSection(True)
        self._table.setColumnWidth(0, 42)
        self._table.setColumnWidth(1, 65)
        self._table.setColumnWidth(2, 90)
        self._table.setColumnWidth(3, 210)
        self._table.setColumnWidth(4, 95)
        self._table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self._table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self._table.verticalHeader().setVisible(False)
        v.addWidget(self._table, stretch=1)

        row_btns = QHBoxLayout()
        row_btns.setSpacing(6)
        btn_pick = QPushButton("Pick Window...")
        btn_add = QPushButton("+ Add Rule")
        btn_edit = QPushButton("Edit")
        btn_save_cur = QPushButton("Save Current Layout")
        btn_del = QPushButton("Delete")
        btn_del.setObjectName("btn_delete")
        btn_pick.clicked.connect(self._pick_window)
        btn_add.clicked.connect(self._add_rule)
        btn_edit.clicked.connect(self._edit_selected)
        btn_save_cur.clicked.connect(self._save_current_for_selected)
        btn_del.clicked.connect(self._delete_selected)
        self._table.doubleClicked.connect(lambda _: self._edit_selected())
        row_btns.addWidget(btn_pick)
        row_btns.addWidget(btn_add)
        row_btns.addWidget(btn_edit)
        row_btns.addWidget(btn_save_cur)
        row_btns.addWidget(btn_del)
        row_btns.addStretch()

        btn_cancel = QPushButton("Cancel")
        btn_save = QPushButton("Save")
        btn_save.setObjectName("btn_save")
        btn_save.setDefault(True)
        btn_cancel.clicked.connect(self.reject)
        btn_save.clicked.connect(self._save_and_close)
        row_btns.addWidget(btn_cancel)
        row_btns.addWidget(btn_save)
        v.addLayout(row_btns)

        self._refresh_table()

    def _refresh_table(self):
        self._table.setRowCount(0)
        for idx, r in enumerate(self._rules):
            self._table.insertRow(idx)
            chk = QCheckBox()
            chk.setChecked(bool(r.get("enabled", True)))
            chk.stateChanged.connect(lambda state, i=idx: self._toggle_row(i, state))
            cell_w = QWidget()
            cl = QHBoxLayout(cell_w)
            cl.setContentsMargins(0, 0, 0, 0)
            cl.setAlignment(Qt.AlignmentFlag.AlignCenter)
            cl.addWidget(chk)
            self._table.setCellWidget(idx, 0, cell_w)
            self._table.setItem(idx, 1, QTableWidgetItem(r.get("kind", "Title")))
            self._table.setItem(idx, 2, QTableWidgetItem(r.get("matching_strategy", "Contains")))
            self._table.setItem(idx, 3, QTableWidgetItem(r.get("id", "")))
            tws = (r.get("target_workspace") or "").strip()
            ws_lbl = f"{tws} ({'follow' if r.get('follow_workspace', True) else 'send'})" if tws else "(stay)"
            self._table.setItem(idx, 4, QTableWidgetItem(ws_lbl))
            rf = r.get("resize_file", "") or ("(move only)" if tws else "(quick-load-resize)")
            self._table.setItem(idx, 5, QTableWidgetItem(rf))

    def _toggle_row(self, idx, state):
        if 0 <= idx < len(self._rules):
            self._rules[idx]["enabled"] = (state == Qt.CheckState.Checked.value)

    def _pick_window(self):
        parent = self.parent()
        if not hasattr(parent, "_capture_window_info"):
            return
        try:
            import win32api  # noqa: F401
        except ImportError:
            QMessageBox.warning(self, "Pick Window", "pywin32 is not installed.")
            return
        timeout = _komorebi_capture_timeout()
        msg = QMessageBox(self)
        msg.setWindowTitle("Capture Window")
        msg.setStyleSheet(DIALOG_QSS)
        msg.setText("Capture a window's Title / Exe / Class for an auto-resize rule:")
        click_btn = msg.addButton("CLICK MODE", QMessageBox.ButtonRole.ActionRole)
        time_btn = msg.addButton(f"TIMEOUT ({timeout}s)", QMessageBox.ButtonRole.ActionRole)
        msg.addButton("CANCEL", QMessageBox.ButtonRole.RejectRole)
        msg.exec()
        if msg.clickedButton() not in (click_btn, time_btn):
            return
        dlg = _WindowCaptureDialog(
            "click" if msg.clickedButton() is click_btn else "timeout",
            timeout, self)
        if not dlg.exec() or not dlg.captured:
            return
        info = parent._capture_window_info()
        if not info:
            QMessageBox.warning(self, "Capture Window", "Could not read target window.")
            return
        pick = _WindowAttributePicker(self, info)
        if not pick.exec() or not pick.choice:
            return
        kind, val = pick.choice
        if kind == "Path":
            kind = "Exe"
            val = info.get("Exe") or os.path.basename(val)
        self._open_rule_editor(preset={"kind": kind, "id": val,
                                       "matching_strategy": "Contains" if kind == "Title" else "Equals",
                                       "enabled": True, "resize_file": ""})

    def _add_rule(self):
        self._open_rule_editor()

    def _edit_selected(self):
        row = self._table.currentRow()
        if row < 0 or row >= len(self._rules):
            return
        self._open_rule_editor(edit_idx=row)

    def _delete_selected(self):
        row = self._table.currentRow()
        if 0 <= row < len(self._rules):
            self._rules.pop(row)
            self._refresh_table()

    def _save_current_for_selected(self):
        row = self._table.currentRow()
        if row < 0 or row >= len(self._rules):
            QMessageBox.information(self, "Save Resize", "Select a rule row first.")
            return
        os.makedirs(_KOMOREBI_RESIZE_DIR, exist_ok=True)
        rule = self._rules[row]
        slug = re.sub(r"[^A-Za-z0-9_-]+", "_", (rule.get("id") or "layout")).strip("_")[:40] or "layout"
        default_path = rule.get("resize_file") or os.path.join(_KOMOREBI_RESIZE_DIR, f"{slug}.json")
        path, _ = QFileDialog.getSaveFileName(
            self, "Save Current Komorebi Resize Layout", default_path, "JSON Files (*.json)")
        if not path:
            return
        try:
            r = subprocess.run(["komorebic", "save-resize", path],
                               capture_output=True, text=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=5)
            if r.returncode != 0:
                QMessageBox.warning(self, "Save Resize", r.stderr or "komorebic save-resize failed.")
                return
            self._rules[row]["resize_file"] = path
            self._refresh_table()
        except Exception as e:
            QMessageBox.warning(self, "Save Resize", str(e))

    def _open_rule_editor(self, edit_idx=None, preset=None):
        rule = dict(self._rules[edit_idx]) if edit_idx is not None else dict(preset or {
            "enabled": True, "kind": "Title", "matching_strategy": "Contains",
            "id": "", "resize_file": ""
        })
        dlg = QDialog(self)
        dlg.setWindowTitle("Edit Window Rule" if edit_idx is not None else "Add Window Rule")
        dlg.setStyleSheet(DIALOG_QSS)
        dlg.setMinimumWidth(480)
        form = QFormLayout(dlg)
        form.setSpacing(8)

        en_chk = QCheckBox("Rule enabled")
        en_chk.setChecked(bool(rule.get("enabled", True)))
        kind_cb = QComboBox()
        kind_cb.addItems(["Title", "Exe", "Class"])
        kind_cb.setCurrentText(rule.get("kind", "Title"))
        strat_cb = QComboBox()
        strat_cb.addItems(["Contains", "Equals", "StartsWith", "EndsWith", "Regex"])
        strat_cb.setCurrentText(rule.get("matching_strategy", "Contains"))
        id_le = QLineEdit(rule.get("id", ""))
        id_le.setPlaceholderText("e.g. Messenger | Facebook  or  chrome.exe")

        def _on_kind_changed(k):
            if edit_idx is None and preset is None:
                strat_cb.setCurrentText("Contains" if k == "Title" else "Equals")
        kind_cb.currentTextChanged.connect(_on_kind_changed)

        rf_row = QHBoxLayout()
        rf_le = QLineEdit(rule.get("resize_file", ""))
        rf_le.setPlaceholderText("Blank = quick-load-resize, or pick/save a .json file")
        btn_browse = QPushButton("Browse...")
        btn_snap = QPushButton("Save Current")

        def _browse():
            os.makedirs(_KOMOREBI_RESIZE_DIR, exist_ok=True)
            p, _ = QFileDialog.getOpenFileName(dlg, "Select Resize JSON", rf_le.text() or _KOMOREBI_RESIZE_DIR, "JSON Files (*.json)")
            if p:
                rf_le.setText(p)

        def _snap():
            os.makedirs(_KOMOREBI_RESIZE_DIR, exist_ok=True)
            slug = re.sub(r"[^A-Za-z0-9_-]+", "_", (id_le.text().strip() or "layout")).strip("_")[:40] or "layout"
            default_p = rf_le.text().strip() or os.path.join(_KOMOREBI_RESIZE_DIR, f"{slug}.json")
            p, _ = QFileDialog.getSaveFileName(dlg, "Save Current Resize Layout", default_p, "JSON Files (*.json)")
            if not p:
                return
            r = subprocess.run(["komorebic", "save-resize", p], capture_output=True, text=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=5)
            if r.returncode == 0:
                rf_le.setText(p)
            else:
                QMessageBox.warning(dlg, "Save Current", r.stderr or "komorebic save-resize failed.")

        btn_browse.clicked.connect(_browse)
        btn_snap.clicked.connect(_snap)
        rf_row.addWidget(rf_le, stretch=1)
        rf_row.addWidget(btn_browse)
        rf_row.addWidget(btn_snap)

        form.addRow("", en_chk)
        form.addRow("KIND", kind_cb)
        form.addRow("MATCH", strat_cb)
        form.addRow("IDENTIFIER", id_le)

        ws_row = QHBoxLayout()
        ws_cb = QComboBox()
        ws_cb.setEditable(True)
        ws_names = []
        try:
            with open(_komorebi_config_path(), encoding="utf-8") as f:
                kcfg = json.load(f)
            for m in kcfg.get("monitors", []):
                for i, w in enumerate(m.get("workspaces", [])):
                    ws_names.append(_komorebi_ws_name(w, i))
        except Exception:
            ws_names = ["I", "II", "III"]
        ws_cb.addItem("")
        for wn in ws_names:
            if wn and ws_cb.findText(wn) < 0:
                ws_cb.addItem(wn)
        ws_cb.setCurrentText((rule.get("target_workspace") or "").strip())
        ws_cb.setPlaceholderText("(stay on current workspace)")
        follow_chk = QCheckBox("Follow")
        follow_chk.setChecked(bool(rule.get("follow_workspace", True)))
        follow_chk.setToolTip("Checked: switch focus to target workspace (move-to-named-workspace).\nUnchecked: send in background (send-to-named-workspace).")
        ws_row.addWidget(ws_cb, stretch=1)
        ws_row.addWidget(follow_chk)
        form.addRow("WORKSPACE", ws_row)

        form.addRow("RESIZE FILE", rf_row)

        btns = QHBoxLayout()
        btns.addStretch()
        cancel_b = QPushButton("Cancel")
        ok_b = QPushButton("OK")
        ok_b.setDefault(True)
        cancel_b.clicked.connect(dlg.reject)

        def _ok():
            ident = id_le.text().strip()
            if not ident:
                return
            updated = {
                "enabled": en_chk.isChecked(),
                "kind": kind_cb.currentText(),
                "matching_strategy": strat_cb.currentText(),
                "id": ident,
                "target_workspace": ws_cb.currentText().strip(),
                "follow_workspace": follow_chk.isChecked(),
                "resize_file": rf_le.text().strip(),
            }
            if edit_idx is not None:
                self._rules[edit_idx] = updated
            else:
                self._rules.append(updated)
            self._refresh_table()
            dlg.accept()

        ok_b.clicked.connect(_ok)
        btns.addWidget(cancel_b)
        btns.addWidget(ok_b)
        form.addRow(btns)
        dlg.exec()

    def _save_and_close(self):
        cfg = load_config()
        cfg["komorebi_auto_resize_enabled"] = self._global_chk.isChecked()
        cfg["komorebi_resize_rules"] = self._rules
        save_config(cfg)
        with _komorebi_resize_lock:
            _komorebi_resize_active_keys.clear()
            _komorebi_move_last_applied.clear()
        self.accept()


class KomorebiWidget(QWidget):
    """Up to 3 clickable komorebi workspace dots + active layout label.

    Left-click a dot -> focus that workspace.
    Left-click the layout label (or right-click the dots) -> menu to change
    the workspace layout (BSP, Columns, Rows, Stacks, Grid, ...). Hovering the
    dots shows each workspace's window count and layout; hovering the layout
    label shows just the active layout. Styled to match the status bar.
    """

    def __init__(self, parent=None):
        super().__init__(parent)
        self._buttons = []
        self._ws_names = []
        self._layout_lbl = None
        self._tip_text = ""
        self._focused_layout = ""
        lay = QHBoxLayout(self)
        lay.setContentsMargins(10, 0, 1, 0)  # match pagination arrows' padx
        lay.setSpacing(2)
        for i in range(3):
            b = QPushButton()
            self._set_dot(b, "#333333")
            b.setCursor(Qt.CursorShape.PointingHandCursor)
            b.clicked.connect(partial(self._focus_ws, i))
            b.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
            b.customContextMenuRequested.connect(
                lambda pos, i=i: self._show_ws_menu(i, pos))
            lay.addWidget(b)
            self._buttons.append(b)
        self._layout_lbl = QLabel("—")
        self._layout_lbl.setStyleSheet("color: #8f9bae; background: transparent; font-family: 'JetBrainsMono NFP'; font-size: 8pt; font-weight: bold; padding-left: 3px;")
        self._layout_lbl.setCursor(Qt.CursorShape.PointingHandCursor)
        self._layout_lbl.setContextMenuPolicy(Qt.ContextMenuPolicy.PreventContextMenu)
        self._layout_lbl.mouseReleaseEvent = self._layout_lbl_left_click
        lay.addWidget(self._layout_lbl)
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.customContextMenuRequested.connect(
            lambda pos: self._show_layout_menu(self.mapToGlobal(pos)))
        self._install_self_tip()

    def _install_self_tip(self):
        _install_tip_filter(self)
        _install_tip_filter(self._layout_lbl)
        for b in self._buttons:
            _install_tip_filter(b)

    @staticmethod
    def _dot_css(color):
        return (f"QPushButton {{ background: {color}; border: 1px solid #666666; "
                f"border-radius: 5px; padding: 0px; }}")

    def _set_dot(self, b, color, active=False):
        """Style a workspace dot; the active one is a slightly wider pill."""
        if active:
            b.setFixedSize(15, 11)
        else:
            b.setFixedSize(11, 11)
        b.setStyleSheet(self._dot_css(color))

    def _focus_ws(self, idx):
        subprocess.Popen(["komorebic", "focus-workspace", str(idx)],
                         creationflags=subprocess.CREATE_NO_WINDOW)
        _komorebi_refresh_once()

    def _change_layout(self, layout):
        subprocess.Popen(["komorebic", "change-layout", layout],
                         creationflags=subprocess.CREATE_NO_WINDOW)
        _komorebi_refresh_once()

    def _toggle(self, arg):
        subprocess.Popen(["komorebic", "toggle-" + arg],
                         creationflags=subprocess.CREATE_NO_WINDOW)
        _komorebi_refresh_once()

    def _layout_lbl_left_click(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self._show_layout_menu(event.globalPosition().toPoint())

    # ── workspace app rules (right-click a dot) ────────────────────────────────
    def _show_ws_menu(self, i, pos):
        name = self._ws_names[i] if i < len(self._ws_names) else \
            (_ROMAN_WS[i] if i < len(_ROMAN_WS) else f"WS{i + 1}")
        menu = QMenu(self)
        menu.setStyleSheet(_KOMOREBI_MENU_QSS)
        _menu_rich_action(
            menu,
            f'<span style="color:#00F0FF; font-weight:bold;">● {_tip_esc(name)}</span> '
            f'<span style="color:#8f9bae;">app rules</span>',
            disabled=True)
        _menu_rich_action(
            menu,
            '<span style="color:#E0E0E0;">🎯 Pick App Window...</span>',
            partial(self._pick_app_for_ws, name, menu))
        _menu_rich_action(
            menu,
            '<span style="color:#8f9bae;">＋ Assign App Manually...</span>',
            partial(self._assign_app, name))
        rules = _komorebi_get_workspace_rules(name)
        if rules:
            menu.addSeparator()
            for r in rules:
                label = f"{r.get('kind') or '?'} · {r.get('id') or '?'}"
                _menu_rich_action(
                    menu,
                    f'<span style="color:#8f9bae;">✕ {_tip_esc(label)}</span>',
                    partial(self._remove_rule, name,
                            r.get("kind", ""), r.get("id", "")))
        menu.exec(_menu_gpos(self, menu, self.mapToGlobal(pos)))

    # ── capture an app window to auto-fill the workspace rule ────────────────
    def _pick_app_for_ws(self, name, menu=None):
        """Capture flow like the komorebi GUI tool: choose CLICK or TIMEOUT,
        target a window, pick which attribute to match, then pre-fill the
        assign dialog (which saves the rule + reloads komorebi)."""
        if menu is not None:
            menu.close()  # hide the context menu so the target click lands
        try:
            import win32api  # noqa: F401
        except ImportError:
            QMessageBox.warning(
                self, "Capture Window",
                "pywin32 is not installed — cannot capture window info. "
                "Use 'Assign App Manually' instead.")
            return
        timeout = _komorebi_capture_timeout()
        msg = QMessageBox(self)
        msg.setWindowTitle("Capture App Window")
        msg.setStyleSheet(DIALOG_QSS)
        msg.setText(f"Assign a window's app info to workspace {name}.\n"
                    "Choose how to capture it:")
        click_btn = msg.addButton("CLICK MODE",
                                  QMessageBox.ButtonRole.ActionRole)
        time_btn = msg.addButton(f"TIMEOUT ({timeout}s)",
                                 QMessageBox.ButtonRole.ActionRole)
        msg.addButton("CANCEL", QMessageBox.ButtonRole.RejectRole)
        msg.exec()
        if msg.clickedButton() not in (click_btn, time_btn):
            return
        dlg = _WindowCaptureDialog(
            "click" if msg.clickedButton() is click_btn else "timeout",
            timeout, self)
        if not dlg.exec() or not dlg.captured:
            return
        info = self._capture_window_info()
        if not info:
            QMessageBox.warning(
                self, "Capture Window",
                "Could not read the targeted window — it may have closed, or "
                "you targeted the statusbar itself. Try again.")
            return
        pick = _WindowAttributePicker(self, info)
        if not pick.exec() or not pick.choice:
            return
        kind, val = pick.choice
        self._assign_app(name, preset_kind=kind, preset_id=val)

    def _capture_window_info(self):
        """Capture Exe/Title/Class/Path of the window under the cursor
        (hover strategy), mirroring the komorebi GUI tool's capture."""
        try:
            import win32api, win32gui, win32process
        except ImportError:
            return None
        try:
            pos = win32api.GetCursorPos()
            hwnd = win32gui.WindowFromPoint(pos)
            if not hwnd:
                return None
            hwnd = win32gui.GetAncestor(hwnd, 2)  # GA_ROOT
            title = win32gui.GetWindowText(hwnd)
            cls = win32gui.GetClassName(hwnd)
            try:
                _, pid = win32process.GetWindowThreadProcessId(hwnd)
            except Exception:
                pid = 0
            if pid == os.getpid():  # targeted our own dialog/statusbar
                return None
            try:
                h = win32api.OpenProcess(0x0400 | 0x0010, False, pid)
                try:
                    path = win32process.GetModuleFileNameEx(h, 0)
                finally:
                    win32api.CloseHandle(h)
                exe = os.path.basename(path)
            except Exception:
                path, exe = "Unknown", "Unknown"
            if not title and not cls:
                return None
            return {"Exe": exe, "Title": title, "Class": cls, "Path": path}
        except Exception as e:
            logging.warning(f"window capture failed: {e}")
            return None

    def _assign_app(self, name, preset_kind=None, preset_id=None):
        dlg = QDialog(self)
        dlg.setWindowTitle(f"Assign App → Workspace {name}")
        dlg.setStyleSheet(DIALOG_QSS)
        form = QFormLayout(dlg)
        form.setSpacing(8)
        kind_cb = QComboBox()
        kind_cb.addItems(["Exe", "Class", "Title", "Path"])
        id_le = QLineEdit()
        id_le.setPlaceholderText("e.g. chrome.exe, Calculator, or a window title")
        strat_cb = QComboBox()
        strat_cb.addItems(["Equals", "Contains", "StartsWith", "EndsWith", "Regex"])

        def _on_kind_changed(kind):
            # Titles usually contain app + page name → Contains is the
            # common case; Exe/Class are exact process/class matches.
            if kind == "Title":
                strat_cb.setCurrentText("Contains")
            elif strat_cb.currentText() == "Contains":
                strat_cb.setCurrentText("Equals")
        kind_cb.currentTextChanged.connect(_on_kind_changed)
        if preset_kind:
            kind_cb.setCurrentText(preset_kind)  # triggers strategy auto-switch
        if preset_id:
            id_le.setText(preset_id)
        form.addRow("KIND", kind_cb)
        form.addRow("IDENTIFIER", id_le)
        form.addRow("MATCH", strat_cb)
        hint = QLabel(f'Apps matching this rule will open on workspace '
                      f'<b>{_tip_esc(name)}</b>.')
        hint.setWordWrap(True)
        form.addRow(hint)
        btns = QHBoxLayout()
        ok_btn = QPushButton("Assign")
        ok_btn.setDefault(True)
        cancel_btn = QPushButton("Cancel")
        btns.addStretch()
        btns.addWidget(cancel_btn)
        btns.addWidget(ok_btn)
        form.addRow(btns)

        def _go():
            ident = id_le.text().strip()
            if not ident:
                return
            if _komorebi_save_workspace_rule(
                    name, kind_cb.currentText(), ident, strat_cb.currentText()):
                dlg.accept()
            else:
                QMessageBox.warning(
                    dlg, "Assign App",
                    f"Could not write komorebi.json, or workspace "
                    f"'{name}' was not found in it.")

        ok_btn.clicked.connect(_go)
        cancel_btn.clicked.connect(dlg.reject)
        dlg.exec()

    def _remove_rule(self, name, kind, ident):
        r = QMessageBox.question(
            self, "Remove App Rule",
            f"Stop sending '{ident}' to workspace {name}?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
        if r != QMessageBox.StandardButton.Yes:
            return
        _komorebi_save_workspace_rule(name, kind, ident, "", remove=True)

    def _show_layout_menu(self, cursor_pos=None):
        menu = QMenu(self)
        menu.setStyleSheet(_KOMOREBI_MENU_QSS)
        current = (self._focused_layout or "").lower()
        for layout in _KOMOREBI_LAYOUTS:
            label = layout.replace("-", " ").title()
            if layout.replace("-", "") == current:
                html = f'<span style="color:#00F0FF; font-weight:bold;">{_tip_esc(label)}</span>'
            else:
                html = f'<span style="color:#E0E0E0;">{_tip_esc(label)}</span>'
            _menu_rich_action(menu, html, partial(self._change_layout, layout))
        menu.addSeparator()
        _menu_rich_action(
            menu, '<span style="color:#8f9bae;">⇄ Flip Layout</span>',
            lambda: (subprocess.Popen(["komorebic", "flip-layout"], creationflags=subprocess.CREATE_NO_WINDOW),
                     _komorebi_refresh_once()))
        _menu_rich_action(menu, '<span style="color:#8f9bae;">⊞ Toggle Floating</span>',
                          lambda: self._toggle("float"))
        _menu_rich_action(menu, '<span style="color:#8f9bae;">▣ Toggle Monocle</span>',
                          lambda: self._toggle("monocle"))
        _menu_rich_action(menu, '<span style="color:#8f9bae;">⏸ Toggle Pause</span>',
                          lambda: self._toggle("pause"))
        menu.addSeparator()
        # quick-save-resize / quick-load-resize snapshot the focused workspace's
        # layout proportions so you can restore them later (whkd: Alt+F5 / Alt+F6)
        _menu_rich_action(
            menu, '<span style="color:#8f9bae;">💾 Save Layout Resize</span> '
                  '<span style="color:#555555;">Alt+F5</span>',
            lambda: (subprocess.Popen(["komorebic", "quick-save-resize"],
                                      creationflags=subprocess.CREATE_NO_WINDOW),
                     _komorebi_refresh_once()))
        _menu_rich_action(
            menu, '<span style="color:#8f9bae;">📂 Load Layout Resize</span> '
                  '<span style="color:#555555;">Alt+F6</span>',
            lambda: (subprocess.Popen(["komorebic", "quick-load-resize"],
                                      creationflags=subprocess.CREATE_NO_WINDOW),
                     _komorebi_refresh_once()))
        menu.addSeparator()
        auto_enabled, resize_rules = _komorebi_get_resize_rules()
        active_cnt = sum(1 for r in resize_rules if r.get("enabled", True))
        toggle_icon = "●" if auto_enabled else "○"
        toggle_color = "#00F0FF" if auto_enabled else "#666666"
        _menu_rich_action(
            menu,
            f'<span style="color:{toggle_color};">{toggle_icon} Auto Window Rules</span> '
            f'<span style="color:#555555;">({"ON" if auto_enabled else "OFF"} · {active_cnt}/{len(resize_rules)})</span>',
            self._toggle_auto_resize_global)
        _menu_rich_action(
            menu,
            '<span style="color:#E0E0E0;">⚙ Window Rules...</span>',
            self._open_auto_resize_dialog)
        menu.exec(_menu_gpos(self, menu, cursor_pos))

    def _toggle_auto_resize_global(self):
        cfg = load_config()
        cur = bool(cfg.get("komorebi_auto_resize_enabled", True))
        cfg["komorebi_auto_resize_enabled"] = not cur
        save_config(cfg)
        with _komorebi_resize_lock:
            _komorebi_resize_active_keys.clear()

    def _open_auto_resize_dialog(self):
        dlg = _KomorebiAutoResizeDialog(self)
        dlg.exec()

    def apply_state(self, item):
        """Called on the GUI thread from _drain_komorebi_queue."""
        if not item.get("ok"):
            self._ws_names = []
            for b in self._buttons:
                self._set_dot(b, "#222222")
            self._layout_lbl.setText("—")
            self._focused_layout = ""
            tip = '<span style="color:#666666;">komorebi not running</span>'
            self._tip_text = tip
            self._layout_lbl._tip_text = tip
            return
        workspaces = item.get("workspaces", [])
        focused = item.get("focused", -1)
        paused = item.get("paused", False)
        self._focused_layout = item.get("focused_layout", "")
        self._ws_names = [_komorebi_ws_name(w, i)
                          for i, w in enumerate(workspaces)]
        tip = []
        for i, b in enumerate(self._buttons):
            if i < len(workspaces):
                ws = workspaces[i]
                active = (i == focused)
                if active:
                    color = "#FFFFFF"          # active workspace: white
                elif ws["windows"] > 0:
                    color = "#8a8a8a"          # idle with windows: gray
                else:
                    color = "#333333"          # idle empty: unchanged
                self._set_dot(b, color, active=active)
                name = _tip_esc(ws["name"])
                layout = _tip_esc(ws["layout"])
                win = ws["windows"]
                state = "ACTIVE" if active else "idle"
                tip.append(f'<span style="color:{color}; font-weight:bold;">● {name}</span> '
                           f'({win} win) <span style="color:#8f9bae;">{layout} · {state}</span>')
            else:
                self._set_dot(b, "#1a1a1a")
        if paused:
            tip.insert(0, '<span style="color:#FFD740;">⏸ komorebi paused</span>')
        elif not tip:
            tip.append('<span style="color:#666666;">no workspaces</span>')
        tip_html = "<br/>".join(tip)
        self._tip_text = tip_html
        # Layout label tooltip: layout info only (no workspace list).
        focused_layout = item.get("focused_layout", "")
        self._layout_lbl._tip_text = (
            f'<span style="color:#8f9bae;">Layout: {_tip_esc(focused_layout) or "—"}</span>'
            if focused_layout else '<span style="color:#666666;">Layout: —</span>'
        )
        # Layout label: active workspace layout (even if focused is beyond the
        # first 3 dots, we still know it from state), or paused
        if paused:
            self._layout_lbl.setText("⏸")
            self._layout_lbl._tip_text = '<span style="color:#FFD740;">⏸ komorebi paused</span>'
        else:
            self._layout_lbl.setText(_komorebi_layout_short(item.get("focused_layout", "")))


class KomorebiAppsWidget(QWidget):
    """Shows the total number of open windows across ALL komorebi workspaces.

    Left-click opens a menu listing every window grouped by workspace (with the
    workspace's dot color); clicking an entry jumps to that workspace and
    focuses the window. Hover shows the same list read-only. This solves the
    'I can't tell Chrome is already open on another workspace' duplicate-launch
    problem — every instance is visible here even though the taskbar only shows
    the active workspace.
    """

    def __init__(self, parent=None):
        super().__init__(parent)
        self._apps = []          # [{hwnd, title, exe, ws, ws_name}]
        self._focused = -1
        self._tip_text = ""
        lay = QHBoxLayout(self)
        lay.setContentsMargins(1, 0, 1, 0)
        lay.setSpacing(3)
        self._icon_lbl = QLabel("🖥")  # 🖥
        self._icon_lbl.setStyleSheet("color: #00F0FF; background: transparent; font-size: 9pt;")
        self._count_lbl = QLabel("0")
        self._count_lbl.setStyleSheet("color: #8f9bae; background: transparent; font-family: 'JetBrainsMono NFP'; font-size: 8pt; font-weight: bold;")
        lay.addWidget(self._icon_lbl)
        lay.addWidget(self._count_lbl)
        # clicks anywhere on the widget (including over the labels) must reach
        # this widget's mousePressEvent handler
        self._icon_lbl.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        self._count_lbl.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self._install_self_tip()

    def _install_self_tip(self):
        _install_tip_filter(self)
        _install_tip_filter(self._icon_lbl)
        _install_tip_filter(self._count_lbl)

    def mousePressEvent(self, event):
        event.accept()
        if event.button() == Qt.MouseButton.LeftButton:
            self._show_apps_menu()
        elif event.button() == Qt.MouseButton.RightButton:
            self._show_apps_menu()

    def _show_apps_menu(self):
        menu = QMenu(self)
        menu.setStyleSheet(_KOMOREBI_MENU_QSS)
        if not self._apps:
            _menu_rich_action(menu, '<span style="color:#666666;">No apps running</span>',
                              disabled=True)
        else:
            # group by workspace, rich text matching the hover tooltip
            by_ws = {}
            for ap in self._apps:
                by_ws.setdefault(ap["ws"], []).append(ap)
            for ws_idx in sorted(by_ws):
                group = by_ws[ws_idx]
                ws_name = group[0]["ws_name"]
                active = (ws_idx == self._focused)
                color = "#00ff21" if active else "#8f9bae"
                tag = "ACTIVE" if active else "idle"
                _menu_rich_action(
                    menu,
                    f'<span style="color:{color}; font-weight:bold;">● {_tip_esc(ws_name)}</span> '
                    f'<span style="color:#8f9bae;">({len(group)}) {tag}</span>',
                    disabled=True)
                for ap in group:
                    title = ap["title"] or ap["exe"]
                    if len(title) > 60:
                        title = title[:57] + "..."
                    _menu_rich_action(
                        menu,
                        f'<span style="color:#E0E0E0;">{_tip_esc(ap["exe"])} — {_tip_esc(title)}</span>',
                        partial(self._jump_to_app, ap["hwnd"], ws_idx),
                        indent=True)
                menu.addSeparator()
        menu.exec(_menu_gpos(self, menu))

    def _jump_to_app(self, hwnd, ws_idx):
        # 1) switch komorebi to that workspace (async), 2) after komorebi has
        # uncloaked the window, restore + focus it so SetForegroundWindow works
        subprocess.Popen(["komorebic", "focus-workspace", str(ws_idx)],
                         creationflags=subprocess.CREATE_NO_WINDOW)
        _komorebi_refresh_once()
        if hwnd:
            def _focus_later():
                try:
                    h = int(hwnd)
                    user32 = ctypes.windll.user32
                    user32.ShowWindow(h, 9)  # SW_RESTORE (de-minimize)
                    user32.SetForegroundWindow(h)
                except Exception as e:
                    logging.error(f"komorebi apps focus error: {e}")
            QTimer.singleShot(250, _focus_later)

    def apply_state(self, item):
        self._focused = item.get("focused", -1)
        self._apps = item.get("apps", []) or []
        if not item.get("ok"):
            self._count_lbl.setText("—")
            tip = '<span style="color:#666666;">komorebi not running</span>'
            self._tip_text = tip
            self._count_lbl._tip_text = tip
            self._icon_lbl._tip_text = tip
            return
        self._count_lbl.setText(str(len(self._apps)))
        if not self._apps:
            tip_html = '<span style="color:#666666;">no windows open</span>'
        else:
            lines = []
            by_ws = {}
            for ap in self._apps:
                by_ws.setdefault(ap["ws"], []).append(ap)
            try:
                indent_px = int(load_config().get("komorebi_item_indent", 20))
            except Exception:
                indent_px = 20
            for ws_idx in sorted(by_ws):
                group = by_ws[ws_idx]
                ws_name = group[0]["ws_name"]
                active = (ws_idx == self._focused)
                color = "#00ff21" if active else "#8f9bae"
                tag = "ACTIVE" if active else "idle"
                lines.append(
                    f'<div><span style="color:{color}; font-weight:bold;">● {_tip_esc(ws_name)}</span> '
                    f'<span style="color:#8f9bae;">({len(group)}) {tag}</span></div>'
                )
                for ap in group:
                    title = ap["title"] or ap["exe"]
                    if len(title) > 60:
                        title = title[:57] + "..."
                    lines.append(
                        f'<div style="margin-left: {indent_px}px;"><span style="color:#E0E0E0;">'
                        f'{_tip_esc(ap["exe"])} — {_tip_esc(title)}</span></div>'
                    )
            lines.append('<div><span style="color:#555555;">click to jump to an app</span></div>')
            tip_html = "".join(lines)
        self._tip_text = tip_html
        self._count_lbl._tip_text = tip_html
        self._icon_lbl._tip_text = tip_html


_tip_label = None

def _get_tip_label():
    global _tip_label
    if _tip_label is None:
        _tip_label = QLabel()
        _tip_label.setWindowFlags(Qt.WindowType.ToolTip | Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint)
        _tip_label.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        _tip_label.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
        _tip_label.setStyleSheet(
            f"QLabel {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_CYAN};"
            f" padding: 6px 8px; font-family: 'JetBrainsMono NFP', 'Consolas', 'Segoe UI', 'Kalpurush', 'Vrinda', sans-serif; font-size: 9pt; }}"
        )
        _tip_label.setTextFormat(Qt.TextFormat.RichText)
        _tip_label.hide()
    return _tip_label


class _TipFilter(QObject):
    """Shows a custom always-on-top tooltip on hover, independent of window
    focus (native tooltips require focus on this setup)."""
    def __init__(self, parent=None):
        super().__init__(parent)
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(350)
        self._timer.timeout.connect(self._show)
        self._obj = None

    def eventFilter(self, obj, event):
        t = event.type()
        if t == QEvent.Type.Enter:
            self._obj = obj
            self._timer.start()
        elif t in (QEvent.Type.Leave, QEvent.Type.MouseButtonPress, QEvent.Type.MouseButtonRelease, QEvent.Type.ApplicationDeactivate):
            self._timer.stop()
            _get_tip_label().hide()
        return False

    def _show(self):
        obj = self._obj
        try:
            if obj is None or not obj.isVisible():
                return
            text = getattr(obj, "_tip_text", "") or ""
            if not text.strip():
                return
            lbl = _get_tip_label()
            lbl.setText(text)
            lbl.adjustSize()
            pos = QCursor.pos() + QPoint(16, 20)
            # Position tooltip relative to the statusbar: below when docked
            # (bar at top), above when undocked (bar near screen bottom).
            try:
                is_docked = load_config().get("statusbar", {}).get("docked", False)
            except Exception:
                is_docked = False
            if not is_docked:
                pos.setY(QCursor.pos().y() - lbl.height() - 8)
            scr = QApplication.screenAt(QCursor.pos()) or QApplication.primaryScreen()
            avail = scr.availableGeometry()
            pos.setX(max(avail.left() + 4, min(pos.x(), avail.right() - lbl.width() - 4)))
            pos.setY(max(avail.top() + 4, min(pos.y(), avail.bottom() - lbl.height() - 4)))
            lbl.move(pos)
            lbl.show()
            lbl.raise_()
        except RuntimeError:
            pass  # hovered label was destroyed while the timer was pending
        except Exception as e:
            logging.error(f"Hover tooltip error: {e}")


_tip_filter = None

def _install_tip_filter(lbl):
    global _tip_filter
    lbl._tip_text = ""
    if _tip_filter is None:
        _tip_filter = _TipFilter()
    lbl.installEventFilter(_tip_filter)



_GIT_SYNC_PS = (
    "& {$host.UI.RawUI.WindowTitle='GiTSync';"
    "Set-Location -Path '{path}';"
    "if (-not (Test-Path '.git')) { Write-Host 'This is not a Git repository.' -ForegroundColor Red; return };"
    "$Branch = git branch --show-current;"
    "if (-not $Branch) {"
    "  $Short = git rev-parse --short HEAD 2>$null;"
    "  if ($LASTEXITCODE -eq 0 -and $Short) { $Branch = 'DETACHED @ ' + $Short } else { $Branch = 'UNBORN (no commits yet)' }"
    "};"
    "Write-Host '';"
    'Write-Host "On branch: $Branch" -ForegroundColor Cyan;'
    "Write-Host '--------------------------------------------' -ForegroundColor DarkGray;"
    "git status;"
    "git add .;"
    "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git add. Window will remain open.' -ForegroundColor Red; return };"
    "$UserInput = Read-Host 'Enter commit message (press Enter to use Auto-commit)';"
    "if ([string]::IsNullOrWhiteSpace($UserInput)) { $CommitMessage = 'Auto-commit' } else { $CommitMessage = $UserInput };"
    "while ($true) {"
    "  git commit -m $CommitMessage;"
    "  if ($LASTEXITCODE -eq 0) { break };"
    "  git diff --cached --quiet;"
    "  if ($LASTEXITCODE -eq 0) { Write-Host 'Nothing to commit - working tree clean.' -ForegroundColor Yellow; break };"
    "  Write-Host 'Commit failed. Press Enter to retry or type a new message:' -ForegroundColor Yellow;"
    '  $Retry = Read-Host "[$CommitMessage]";'
    "  if (-not [string]::IsNullOrWhiteSpace($Retry)) { $CommitMessage = $Retry }"
    "};"
    "git pull --rebase --autostash;"
    "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git pull --rebase. Resolve conflicts (or push manually). Window will remain open.' -ForegroundColor Red; return };"
    "git push;"
    "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git push. Window will remain open.' -ForegroundColor Red; return };"
    "Write-Host '============================================' -ForegroundColor Green;"
    "Write-Host '  >>  COMMIT & PUSH COMPLETE' -ForegroundColor Green;"
    'Write-Host "       Branch: $Branch" -ForegroundColor Cyan;'
    "Write-Host '============================================' -ForegroundColor Green;"
    "exit}"
)

def git_sync(path):
    """Open a GiTSync window that stages, commits & pushes the repo at `path`.

    Embedded copy of the old `gitter` PowerShell-profile function so the GUI
    no longer depends on the user's profile being loaded. Prints the current
    branch before committing. Respects git_exclude_patterns from config.
    """
    cfg = load_config()
    exclude_patterns = cfg.get("git_exclude_patterns", [])

    # Build a PowerShell snippet that unstages excluded files after git add .
    unstage_lines = ""
    if exclude_patterns:
        # Use git restore --staged with pathspec for each pattern directly
        # This is reliable — git handles the glob matching natively
        restore_cmds = []
        for pat in exclude_patterns:
            pat = pat.strip()
            if not pat:
                continue
            if pat.startswith("*."):
                # glob: pass as pathspec glob
                restore_cmds.append(
                    f"git restore --staged -- ':(glob)**/{pat}' 2>$null; "
                    f"Write-Host '  [excluded] {pat}' -ForegroundColor DarkGray;"
                )
            else:
                # exact filename: find all staged files with that basename and unstage them
                restore_cmds.append(
                    f"git diff --cached --name-only | Where-Object {{ ($_ -split '[/\\\\]')[-1] -eq '{pat}' }} | ForEach-Object {{ git restore --staged -- $_ 2>$null; Write-Host \"  [excluded] $_\" -ForegroundColor DarkGray }};"
                )
        unstage_lines = "".join(restore_cmds)

    script = (
        "& {$host.UI.RawUI.WindowTitle='GiTSync';"
        f"Set-Location -Path '{path}';"
        "if (-not (Test-Path '.git')) { Write-Host 'This is not a Git repository.' -ForegroundColor Red; return };"
        "$Branch = git branch --show-current;"
        "if (-not $Branch) {"
        "  $Short = git rev-parse --short HEAD 2>$null;"
        "  if ($LASTEXITCODE -eq 0 -and $Short) { $Branch = 'DETACHED @ ' + $Short } else { $Branch = 'UNBORN (no commits yet)' }"
        "};"
        "Write-Host '';"
        'Write-Host "On branch: $Branch" -ForegroundColor Cyan;'
        "Write-Host '--------------------------------------------' -ForegroundColor DarkGray;"
        "git status;"
        "git add .;"
        "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git add. Window will remain open.' -ForegroundColor Red; return };"
        + unstage_lines +
        "$UserInput = Read-Host 'Enter commit message (press Enter to use Auto-commit)';"
        "if ([string]::IsNullOrWhiteSpace($UserInput)) { $CommitMessage = 'Auto-commit' } else { $CommitMessage = $UserInput };"
        "while ($true) {"
        "  git commit -m $CommitMessage;"
        "  if ($LASTEXITCODE -eq 0) { break };"
        "  git diff --cached --quiet;"
        "  if ($LASTEXITCODE -eq 0) { Write-Host 'Nothing to commit - working tree clean.' -ForegroundColor Yellow; break };"
        "  Write-Host 'Commit failed. Press Enter to retry or type a new message:' -ForegroundColor Yellow;"
        '  $Retry = Read-Host "[$CommitMessage]";'
        "  if (-not [string]::IsNullOrWhiteSpace($Retry)) { $CommitMessage = $Retry }"
        "};"
        "git pull --rebase --autostash;"
        "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git pull --rebase. Resolve conflicts (or push manually). Window will remain open.' -ForegroundColor Red; return };"
        "git push;"
        "if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git push. Window will remain open.' -ForegroundColor Red; return };"
        "Write-Host '============================================' -ForegroundColor Green;"
        "Write-Host '  >>  COMMIT & PUSH COMPLETE' -ForegroundColor Green;"
        'Write-Host "       Branch: $Branch" -ForegroundColor Cyan;'
        "Write-Host '============================================' -ForegroundColor Green;"
        "exit}"
    )
    subprocess.Popen(["Start", "pwsh", "-NoExit", "-Command", script], shell=True)


def open_git_cmd(path, title, command):
    """Open a pwsh window running `command` inside the repo at `path`."""
    ps = f"& {{$host.UI.RawUI.WindowTitle='{title}' ; Set-Location -Path '{path}' ; {command}}}"
    subprocess.Popen(["Start", "pwsh", "-NoExit", "-Command", ps], shell=True)


def open_github(path):
    import webbrowser
    try:
        r = subprocess.run(["git", "remote", "get-url", "origin"], capture_output=True, text=True, cwd=path, creationflags=subprocess.CREATE_NO_WINDOW)
        url = (r.stdout or "").strip()
    except Exception:
        url = ""
    if not url:
        QMessageBox.information(None, "Open on GitHub", "No 'origin' remote configured for this repo.")
        return
    url = re.sub(r"^git@([^:]+):", r"https://\1/", url)
    url = re.sub(r"^ssh://git@", "https://", url)
    url = re.sub(r"^git://", "https://", url)
    url = re.sub(r"\.git$", "", url)
    if not url.lower().startswith("http"):
        url = "https://" + url
    webbrowser.open(url)


def _get_current_branch(path):
    try:
        r = subprocess.run(["git", "-c", "gc.auto=0", "--no-optional-locks", "branch", "--show-current"], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=path, creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
        return r.stdout.strip()
    except Exception:
        return ""


def _get_branches(path):
    """Return (local_branches, remote_branches) for the repo at `path`."""
    local = []
    remote = []
    try:
        r = subprocess.run(["git", "-c", "gc.auto=0", "--no-optional-locks", "branch", "--format=%(refname:short)"], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=path, creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
        local = [ln.strip() for ln in r.stdout.splitlines() if ln.strip()]
    except Exception:
        pass
    try:
        r = subprocess.run(["git", "-c", "gc.auto=0", "--no-optional-locks", "branch", "-r", "--format=%(refname:short)"], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=path, creationflags=subprocess.CREATE_NO_WINDOW, timeout=3)
        remote = [ln.strip() for ln in r.stdout.splitlines() if ln.strip() and not ln.strip().endswith("/HEAD")]
    except Exception:
        pass
    return local, remote


def _new_branch(path):
    name, ok = QInputDialog.getText(None, "New Branch", "Branch name (created from current HEAD):")
    if ok and name.strip():
        name = name.strip().replace(" ", "-")
        open_git_cmd(path, "Git Switch", f"git switch -c '{name}'")


def _show_git_menu(path, lbl=None):
    """Right-click power menu for a git repo button."""
    menu = QMenu()
    menu.setStyleSheet(
        f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; padding: 4px; }}"
        f"QMenu::item {{ padding: 4px 20px; }}"
        f"QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}"
        f"QMenu::item:disabled {{ color: {CP_DIM}; }}"
        f"QMenu::separator {{ height: 1px; background: {CP_DIM}; margin: 4px 6px; }}"
    )
    header = menu.addAction(f"// {os.path.basename(path)}")
    header.setEnabled(False)
    menu.addSeparator()

    switch_menu = menu.addMenu("Switch Branch")
    switch_menu.setStyleSheet(
        f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; padding: 4px; }}"
        f"QMenu::item {{ padding: 4px 18px; }}"
        f"QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}"
        f"QMenu::item:disabled {{ color: {CP_DIM}; }}"
        f"QMenu::separator {{ height: 1px; background: {CP_DIM}; margin: 4px 6px; }}"
    )
    cur_branch = _get_current_branch(path)
    branches, remotes = _get_branches(path)
    for b in branches:
        act = switch_menu.addAction(("\u2713 " if b == cur_branch else "    ") + b)
        act.triggered.connect(lambda checked=False, name=b: open_git_cmd(path, "Git Switch", f"git switch '{name}'"))
    if remotes:
        switch_menu.addSeparator()
        local_short = {b.split("/", 1)[1] if "/" in b else b for b in branches}
        for b in remotes:
            short = b.split("/", 1)[1] if "/" in b else b
            if short in local_short:
                continue
            act = switch_menu.addAction(b)
            act.triggered.connect(lambda checked=False, name=short, full=b: open_git_cmd(path, "Git Switch", f"git switch -c '{name}' '{full}'"))
    switch_menu.addSeparator()
    switch_menu.addAction("New Branch...").triggered.connect(lambda: _new_branch(path))

    def _force_checkout(name, track_ref=None):
        if track_ref:
            cmd = f"git checkout -f -b '{name}' --track '{track_ref}'"
        else:
            cmd = f"git checkout -f '{name}'"
        if QMessageBox.question(None, "Force Checkout",
            f"Discard uncommitted edits and switch to '{name}'?\n\n"
            "Your commits and untracked files are KEPT.\n"
            "Only unsaved edits to tracked files will be lost.\n\n"
            "Continue?") == QMessageBox.StandardButton.Yes:
            open_git_cmd(path, "Git Force Checkout", cmd)

    force_menu = menu.addMenu("Force Checkout (discard edits)")
    force_menu.setStyleSheet(
        f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; padding: 4px; }}"
        f"QMenu::item {{ padding: 4px 18px; }}"
        f"QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}"
        f"QMenu::item:disabled {{ color: {CP_DIM}; }}"
        f"QMenu::separator {{ height: 1px; background: {CP_DIM}; margin: 4px 6px; }}"
    )
    local_short = {b.split("/", 1)[1] if "/" in b else b for b in branches}
    for b in branches:
        act = force_menu.addAction(("\u2713 " if b == cur_branch else "    ") + b)
        act.triggered.connect(lambda checked=False, name=b: _force_checkout(name))
    if remotes:
        force_menu.addSeparator()
        for b in remotes:
            short = b.split("/", 1)[1] if "/" in b else b
            if short in local_short:
                continue
            act = force_menu.addAction(b)
            act.triggered.connect(lambda checked=False, name=short, full=b: _force_checkout(name, full))

    menu.addAction("Commit & Push").triggered.connect(lambda: git_sync(path))
    menu.addAction("Pull (rebase)").triggered.connect(lambda: open_git_cmd(path, "Git Pull", "git pull --rebase --autostash"))
    menu.addAction("Push").triggered.connect(lambda: open_git_cmd(path, "Git Push", "git push"))

    def _force_push():
        if QMessageBox.question(None, "Force Push",
            "Overwrite the REMOTE branch with your local state?\n\n"
            "All local changes (committed or not) will be committed and pushed, "
            "replacing the remote. Remote-only commits from other machines will be lost.\n\n"
            "Continue?") == QMessageBox.StandardButton.Yes:
            open_git_cmd(path, "Git Force Push",
                "git add -A; if ($LASTEXITCODE -ne 0) { Write-Host 'Error during git add.' -ForegroundColor Red; return }; "
                "git commit -m 'Force push - Auto-commit' 2>$null; "
                "if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1) { Write-Host 'Commit failed - aborting force push.' -ForegroundColor Red; return }; "
                "git fetch origin; "
                "git push --force-with-lease origin HEAD; "
                "if ($LASTEXITCODE -ne 0) { Write-Host 'Force push failed (remote may have moved again - run it again). Window will remain open.' -ForegroundColor Red; return }; "
                "Write-Host 'FORCE PUSH COMPLETE - remote replaced with local' -ForegroundColor Green")

    def _force_pull():
        if QMessageBox.question(None, "Force Pull",
            "Replace ALL local files with the remote version?\n\n"
            "Local commits, uncommitted changes AND untracked files will be "
            "permanently discarded. This cannot be undone.\n\n"
            "Continue?") == QMessageBox.StandardButton.Yes:
            open_git_cmd(path, "Git Force Pull",
                "git fetch origin --prune; "
                "if ($LASTEXITCODE -ne 0) { Write-Host 'Fetch failed.' -ForegroundColor Red; return }; "
                "git reset --hard '@{u}'; "
                "if ($LASTEXITCODE -ne 0) { Write-Host 'Reset failed (no upstream?).' -ForegroundColor Red; return }; "
                "git clean -fd; "
                "if ($LASTEXITCODE -ne 0) { Write-Host 'Warning: some untracked files could not be removed.' -ForegroundColor Yellow }; "
                "Write-Host 'FORCE PULL COMPLETE - local replaced with remote' -ForegroundColor Green")

    menu.addAction("Force Push (overwrite remote)").triggered.connect(lambda: _force_push())
    menu.addAction("Force Pull (overwrite local)").triggered.connect(lambda: _force_pull())
    menu.addSeparator()
    menu.addAction("Stash (incl. untracked)").triggered.connect(lambda: open_git_cmd(path, "Git Stash", "git stash push -u"))
    menu.addAction("Pop Stash").triggered.connect(lambda: open_git_cmd(path, "Git Pop Stash", "git stash pop"))
    menu.addAction("Discard Changes").triggered.connect(lambda: open_git_cmd(path, "Git Restore", "git restore ."))
    menu.addAction("Delete Lock Files").triggered.connect(lambda: delete_git_lock_files(path))
    menu.addSeparator()
    menu.addAction("Status & Diff").triggered.connect(lambda: open_git_cmd(path, "Git Status", "git status; Write-Host '----------------------------' -ForegroundColor DarkGray; git diff --stat"))
    menu.addAction("lazygit").triggered.connect(lambda: subprocess.Popen('start pwsh -NoExit -Command "lazygit"', cwd=path, shell=True))
    menu.addAction("Open on GitHub").triggered.connect(lambda: open_github(path))
    menu.addSeparator()

    def _set_dot_color():
        branch = _get_current_branch(path)
        if not branch:
            QMessageBox.information(None, "Branch Dot Color", "No branch to color (detached HEAD / no commits).")
            return
        curr = branch_color(branch)
        c = QColorDialog.getColor(QColor(curr), None, f"Dot color for branch: {branch}")
        if c.isValid():
            col = c.name().upper()
            cfg = load_config()
            overrides = cfg.get("branch_colors")
            if not isinstance(overrides, dict):
                overrides = {}
            overrides[branch] = col
            cfg["branch_colors"] = overrides
            save_config(cfg)
            if lbl is not None:
                lbl.set_branch_color(col)

    def _reset_dot_color():
        branch = _get_current_branch(path)
        if not branch:
            return
        cfg = load_config()
        overrides = cfg.get("branch_colors")
        if isinstance(overrides, dict) and branch in overrides:
            del overrides[branch]
            cfg["branch_colors"] = overrides
            save_config(cfg)
        if lbl is not None:
            lbl.set_branch_color(branch_color(branch))

    menu.addAction("Set Branch Dot Color...").triggered.connect(_set_dot_color)
    menu.addAction("Reset Branch Dot Color").triggered.connect(_reset_dot_color)
    menu.exec(_menu_gpos(lbl, menu, QCursor.pos()) if lbl else QCursor.pos())


# ─── Rclone ───────────────────────────────────────────────────────────────────
LOG_DIR = r"C:\Users\nahid\script_output\rclone"
try:
    os.makedirs(LOG_DIR, exist_ok=True)
except Exception:
    pass
rclone_status = {}
def _update_toggle_color_cb(toggle_lbl):
    if not rclone_status: return
    agg = CP_GREEN if all(c == CP_GREEN for c in rclone_status.values()) else CP_RED
    ss = toggle_lbl.styleSheet()
    if ss:
        new_ss = re.sub(r'color\s*:[^;]+;', f'color: {agg};', ss)
        if new_ss == ss: new_ss = ss.rstrip(';') + f'; color: {agg};'
        toggle_lbl.setStyleSheet(new_ss)
    else: toggle_lbl.setStyleSheet(f"color: {agg}; font-family: 'JetBrainsMono NFP'; font-size: 20pt; font-weight: bold;")

_rclone_checks_started = False

def check_and_update_rclone(cfg, toggle_lbl):
    rclone_cfg = load_config().get("rclone_settings", {})
    if not rclone_cfg.get("enabled", True):
        global _rclone_checks_started
        _rclone_checks_started = False
        return

    def run():
        try:
            actual_cmd = cfg["cmd"].replace("src", cfg["src"]).replace("dst", cfg["dst"])
            log_file = cfg.get("log")
            if log_file:
                log_dir = os.path.dirname(log_file)
                if log_dir:
                    os.makedirs(log_dir, exist_ok=True)
            with open(cfg["log"], "w") as f: subprocess.run(actual_cmd, shell=True, stdout=f, stderr=f, creationflags=subprocess.CREATE_NO_WINDOW)
            with open(cfg["log"], "r", encoding="utf-8", errors="ignore") as f: content = f.read()
            rclone_status[cfg.get("id", cfg["label"])] = CP_GREEN if "ERROR" not in content else CP_RED
            if _rclone_sig: 
                _rclone_sig.update.emit(toggle_lbl, "")
                _rclone_sig.run_next.emit(cfg, toggle_lbl)
        except Exception as e:
            logging.error(f"Rclone check thread error: {e}")
    threading.Thread(target=run, daemon=True).start()

def _schedule_rclone_check(cfg, toggle_lbl):
    rclone_cfg = load_config().get("rclone_settings", {})
    if not rclone_cfg.get("enabled", True):
        global _rclone_checks_started
        _rclone_checks_started = False
        return
    interval_ms = int(rclone_cfg.get("interval_min", 10)) * 60000
    QTimer.singleShot(interval_ms, lambda: check_and_update_rclone(cfg, toggle_lbl))


# ─── Alarm / Timer ────────────────────────────────────────────────────────────
class TimerInputDialog(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent, Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint | Qt.WindowType.Tool)
        self.setStyleSheet(DIALOG_QSS)
        self.setFixedWidth(200)
        lay = QVBoxLayout(self)
        lay.setContentsMargins(8,8,8,8)
        lbl = QLabel("// SET MINUTES")
        lbl.setStyleSheet(f"color: {CP_CYAN}; font-weight: bold;")
        lay.addWidget(lbl)
        self.le = QLineEdit("1")
        self.le.setFocus()
        lay.addWidget(self.le)
        btn = QPushButton("START")
        btn.clicked.connect(self.accept)
        lay.addWidget(btn)
        self.le.returnPressed.connect(self.accept)

    def value(self):
        try: return float(self.le.text())
        except: return 0

class AlarmNotification(QDialog):
    def __init__(self, message="ALARM! TIME'S UP!"):
        super().__init__(None, Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint)
        self.setStyleSheet(f"background-color: {CP_BG}; border: 5px solid {CP_RED};")
        self.resize(600, 300)
        layout = QVBoxLayout(self)
        self.lbl = QLabel(message)
        self.lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl.setStyleSheet(f"color: {CP_RED}; font-size: 36pt; font-weight: bold; border: none;")
        layout.addWidget(self.lbl)
        
        self.blink_timer = QTimer(self); self.blink_timer.timeout.connect(self._blink); self.blink_timer.start(500)
        self.state = True
        
        # Center on screen
        geo = QApplication.primaryScreen().geometry()
        self.move((geo.width() - 600) // 2, (geo.height() - 300) // 2)

    def _blink(self):
        self.state = not self.state
        color = CP_RED if self.state else CP_CYAN
        self.lbl.setStyleSheet(f"color: {color}; font-size: 36pt; font-weight: bold; border: none;")
        self.setStyleSheet(f"background-color: {CP_BG}; border: 5px solid {color};")

    def mousePressEvent(self, event):
        self.accept()

# ─── Script Monitor ───────────────────────────────────────────────────────────
DEFAULT_SCRIPT_MONITOR_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <polyline points="4 17 10 11 4 5"/>
  <line x1="12" y1="19" x2="20" y2="19"/>
</svg>"""

ARGS_PRESENT_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="2" y="4" width="20" height="16" rx="3"/>
  <polyline points="6 9 9.5 12 6 15"/>
  <line x1="12.5" y1="15" x2="18" y2="15"/>
</svg>"""

ARGS_NONE_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3"/>
  <line x1="8.5" y1="12" x2="15.5" y2="12"/>
</svg>"""

ACTION_RUN_SVG = """<svg viewBox="0 0 24 24" fill="{color}" stroke="{color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <polygon points="7 4 20 12 7 20 7 4"/>
</svg>"""

ACTION_RERUN_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
  <polyline points="21 3 21 9 15 9"/>
</svg>"""

ACTION_KILL_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="6" y="6" width="12" height="12" rx="2" fill="{color}" fill-opacity="0.22"/>
</svg>"""

ACTION_EDIT_SVG = """<svg viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M12 20h9"/>
  <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>
</svg>"""


def _render_svg_pixmap(svg_str, size=18):
    renderer = QSvgRenderer(QByteArray(svg_str.encode("utf-8")))
    pm = QPixmap(size, size)
    pm.fill(Qt.GlobalColor.transparent)
    painter = QPainter(pm)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    renderer.render(painter)
    painter.end()
    return pm


def _split_script_and_args(entry):
    s = (entry or "").strip()
    if not s:
        return "", ""
    if s[0] in ('"', "'"):
        quote = s[0]
        end = s.find(quote, 1)
        if end != -1:
            return s[1:end], s[end + 1:].strip()
    m = re.match(r'^(.*?\.(?:pyw?|bat|cmd|ps1|exe|js|mjs|cjs))(?:\s+(.*))?$', s, re.IGNORECASE)
    if m:
        return m.group(1), (m.group(2) or "").strip()
    return s, ""


def _resolve_script_target_and_args(item, args_config=None):
    script_target, inline_args = _split_script_and_args(item)
    if args_config and item in args_config:
        args = (args_config.get(item) or "").strip()
    else:
        args = inline_args
    return script_target, args


def _tokenize_args(args_str):
    s = (args_str or "").strip()
    if not s:
        return []
    try:
        tokens = shlex.split(s, posix=False)
    except ValueError:
        tokens = s.split()
    cleaned = []
    for tok in tokens:
        if len(tok) >= 2 and tok[0] == tok[-1] and tok[0] in ('"', "'"):
            tok = tok[1:-1]
        if tok:
            cleaned.append(tok.lower())
    return cleaned


def _find_matching_pids(item, running_procs=None, args_config=None):
    script_target, args = _resolve_script_target_and_args(item, args_config)
    target_lower = script_target.lower()
    if not target_lower:
        return []
    arg_tokens = _tokenize_args(args)
    if running_procs is None:
        running_procs = []
        for proc in psutil.process_iter(['pid', 'name', 'exe', 'cmdline']):
            try:
                pid = proc.info['pid']
                name = (proc.info['name'] or "").lower()
                exe = (proc.info['exe'] or "").lower()
                cmdline_list = proc.info['cmdline'] or []
                cmdline = ' '.join(cmdline_list).lower()
                running_procs.append((pid, name, exe, cmdline))
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                pass
    matched = []
    for entry in running_procs:
        if len(entry) == 4:
            pid, name, exe, cmdline = entry
        else:
            pid = None
            name, exe, cmdline = entry
        if (target_lower in name or target_lower in exe or target_lower in cmdline) and (
            not arg_tokens or all(tok in cmdline for tok in arg_tokens)
        ):
            matched.append(pid)
    return matched


def _is_script_running(item, running_procs, args_config=None):
    return bool(_find_matching_pids(item, running_procs, args_config))

class RunningScriptScannerDialog(QDialog):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Scan Running Processes")
        self.resize(750, 450)
        self.setStyleSheet(DIALOG_QSS)
        self.selected_item = None
        
        lay = QVBoxLayout(self)
        
        search_lay = QHBoxLayout()
        search_lay.addWidget(QLabel("Search:"))
        self.search_bar = QLineEdit()
        self.search_bar.setPlaceholderText("Filter by process name or command line...")
        self.search_bar.textChanged.connect(self.filter_table)
        search_lay.addWidget(self.search_bar)
        lay.addLayout(search_lay)
        
        self.table = QTableWidget()
        self.table.setColumnCount(3)
        self.table.setHorizontalHeaderLabels(['Name', 'PID', 'Command Path / Args'])
        self.table.verticalHeader().hide()
        self.table.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        self.table.horizontalHeader().setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        self.table.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.itemDoubleClicked.connect(self.on_double_click)
        lay.addWidget(self.table)
        
        btn_lay = QHBoxLayout()
        ref_btn = QPushButton("Refresh")
        ref_btn.clicked.connect(self.scan_processes)
        add_btn = QPushButton("Add Selected")
        add_btn.clicked.connect(self.on_add_selected)
        cancel_btn = QPushButton("Cancel")
        cancel_btn.clicked.connect(self.reject)
        btn_lay.addWidget(ref_btn)
        btn_lay.addStretch()
        btn_lay.addWidget(add_btn)
        btn_lay.addWidget(cancel_btn)
        lay.addLayout(btn_lay)
        
        self.processes = []
        self.scan_processes()

    def scan_processes(self):
        self.processes = []
        for proc in psutil.process_iter(['pid', 'name', 'exe', 'cmdline']):
            try:
                pid = proc.info['pid']
                name = proc.info['name'] or ""
                cmdline_list = proc.info['cmdline'] or []
                cmdline = ' '.join(cmdline_list) if cmdline_list else (proc.info['exe'] or name)
                
                self.processes.append({
                    'pid': str(pid),
                    'name': name,
                    'cmdline': cmdline
                })
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                pass
        self.filter_table()

    def filter_table(self):
        search_text = self.search_bar.text().strip().lower()
        search_terms = search_text.split()
        
        self.table.setRowCount(0)
        for proc in self.processes:
            name_lower = proc['name'].lower()
            cmd_lower = proc['cmdline'].lower()
            
            if search_terms:
                if not all(term in name_lower or term in cmd_lower for term in search_terms):
                    continue
                    
            row = self.table.rowCount()
            self.table.insertRow(row)
            
            name_item = QTableWidgetItem(proc['name'])
            if "python" in name_lower or ".py" in cmd_lower or ".bat" in cmd_lower or ".ps1" in cmd_lower:
                name_item.setForeground(QColor(CP_CYAN))
                
            self.table.setItem(row, 0, name_item)
            self.table.setItem(row, 1, QTableWidgetItem(proc['pid']))
            self.table.setItem(row, 2, QTableWidgetItem(proc['cmdline']))

    def on_double_click(self, item):
        self.on_add_selected()

    def on_add_selected(self):
        row = self.table.currentRow()
        if row >= 0:
            name = self.table.item(row, 0).text()
            cmdline = self.table.item(row, 2).text()
            
            target = ""
            if "python" in name.lower() and ".py" in cmdline.lower():
                parts = cmdline.split()
                for p in parts:
                    if p.endswith(".py"):
                        target = os.path.basename(p)
                        break
            if not target:
                target = name if name else cmdline
                
            self.selected_item = target
            self.accept()

class ScriptMonitorSettingsDialog(QDialog):
    def __init__(self, config, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Script Monitor Settings")
        self.resize(580, 520)
        self.setStyleSheet(DIALOG_QSS)
        self.config = config
        
        lay = QVBoxLayout(self)
        
        lbl_list = QLabel("Monitored Scripts / Process Names / Keywords:")
        lbl_list.setStyleSheet(f"color: {CP_CYAN}; font-weight: bold;")
        lay.addWidget(lbl_list)
        
        self.script_list = QListWidget()
        items = self.config.get("script_monitor_items", [])
        for item in items:
            self.script_list.addItem(item)
        lay.addWidget(self.script_list)
        
        btn_box = QHBoxLayout()
        add_manual_btn = QPushButton("+ Add Name/Path")
        add_manual_btn.clicked.connect(self.add_manual)
        scan_btn = QPushButton("🔍 Scan Running Processes...")
        scan_btn.clicked.connect(self.scan_and_add)
        remove_btn = QPushButton("❌ Remove Selected")
        remove_btn.clicked.connect(self.remove_selected)
        
        btn_box.addWidget(add_manual_btn)
        btn_box.addWidget(scan_btn)
        btn_box.addWidget(remove_btn)
        lay.addLayout(btn_box)
        
        int_lay = QHBoxLayout()
        int_lay.addWidget(QLabel("Check Interval (seconds):"))
        self.interval_spin = QSpinBox()
        self.interval_spin.setRange(1, 60)
        self.interval_spin.setValue(int(self.config.get("script_monitor_interval", 3)))
        int_lay.addWidget(self.interval_spin)
        int_lay.addStretch()
        lay.addLayout(int_lay)
        
        color_lay = QHBoxLayout()
        color_lay.addWidget(QLabel("Status Colors:"))
        
        self._c_run_val = self.config.get("script_monitor_color_running", CP_GREEN)
        self._c1_val = self.config.get("script_monitor_color1", CP_RED)
        self._c2_val = self.config.get("script_monitor_color2", "#FFAA00")
        
        def get_contrast_col(h):
            c = QColor(h)
            lum = (0.299 * c.red() + 0.587 * c.green() + 0.114 * c.blue()) / 255.0
            return "#000000" if lum > 0.5 else "#FFFFFF"

        self.c_run_btn = QPushButton(" Running ")
        self.c_run_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        def _update_run_ui():
            fg = get_contrast_col(self._c_run_val)
            self.c_run_btn.setStyleSheet(f"background-color: {self._c_run_val}; color: {fg}; font-weight: bold; border: 1px solid #777; border-radius: 4px; padding: 6px 14px;")
        _update_run_ui()
        
        def _pick_run():
            col = QColorDialog.getColor(QColor(self._c_run_val), self)
            if col.isValid():
                self._c_run_val = col.name().upper()
                _update_run_ui()
        self.c_run_btn.clicked.connect(_pick_run)

        self.c1_btn = QPushButton(" Stopped 1 ")
        self.c1_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        def _update_c1_ui():
            fg = get_contrast_col(self._c1_val)
            self.c1_btn.setStyleSheet(f"background-color: {self._c1_val}; color: {fg}; font-weight: bold; border: 1px solid #777; border-radius: 4px; padding: 6px 14px;")
        _update_c1_ui()
        
        def _pick_c1():
            col = QColorDialog.getColor(QColor(self._c1_val), self)
            if col.isValid():
                self._c1_val = col.name().upper()
                _update_c1_ui()
        self.c1_btn.clicked.connect(_pick_c1)
        
        self.c2_btn = QPushButton(" Stopped 2 ")
        self.c2_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        def _update_c2_ui():
            fg = get_contrast_col(self._c2_val)
            self.c2_btn.setStyleSheet(f"background-color: {self._c2_val}; color: {fg}; font-weight: bold; border: 1px solid #777; border-radius: 4px; padding: 6px 14px;")
        _update_c2_ui()
        
        def _pick_c2():
            col = QColorDialog.getColor(QColor(self._c2_val), self)
            if col.isValid():
                self._c2_val = col.name().upper()
                _update_c2_ui()
        self.c2_btn.clicked.connect(_pick_c2)
        
        color_lay.addWidget(self.c_run_btn)
        color_lay.addWidget(self.c1_btn)
        color_lay.addWidget(self.c2_btn)
        color_lay.addStretch()
        lay.addLayout(color_lay)
        
        lay.addWidget(QLabel("Custom SVG Icon code (use currentColor for status color):"))
        self.svg_edit = QPlainTextEdit()
        self.svg_edit.setPlaceholderText("<svg>...</svg>")
        self.svg_edit.setPlainText(self.config.get("script_monitor_svg", DEFAULT_SCRIPT_MONITOR_SVG))
        self.svg_edit.setMaximumHeight(90)
        lay.addWidget(self.svg_edit)
        
        bottom_box = QHBoxLayout()
        save_btn = QPushButton("Save & Apply")
        save_btn.clicked.connect(self.save_and_accept)
        cancel_btn = QPushButton("Cancel")
        cancel_btn.clicked.connect(self.reject)
        bottom_box.addStretch()
        bottom_box.addWidget(save_btn)
        bottom_box.addWidget(cancel_btn)
        lay.addLayout(bottom_box)
        
        self.adjustSize()
        screen_geo = QApplication.primaryScreen().availableGeometry()
        self.move(screen_geo.center().x() - self.width() // 2, screen_geo.center().y() - self.height() // 2)

    def add_manual(self):
        text, ok = QInputDialog.getText(self, "Add Script/Process", "Enter script path (optional args), filename, or process name:")
        if ok and text.strip():
            self.script_list.addItem(text.strip())

    def scan_and_add(self):
        dlg = RunningScriptScannerDialog(self)
        if dlg.exec() and dlg.selected_item:
            self.script_list.addItem(dlg.selected_item)

    def remove_selected(self):
        for item in self.script_list.selectedItems():
            self.script_list.takeItem(self.script_list.row(item))

    def save_and_accept(self):
        items = []
        for i in range(self.script_list.count()):
            items.append(self.script_list.item(i).text())
        self.config["script_monitor_items"] = items
        self.config["script_monitor_interval"] = self.interval_spin.value()
        self.config["script_monitor_color_running"] = self._c_run_val
        self.config["script_monitor_color1"] = self._c1_val
        self.config["script_monitor_color2"] = self._c2_val
        self.config["script_monitor_svg"] = self.svg_edit.toPlainText().strip() or DEFAULT_SCRIPT_MONITOR_SVG
        self.accept()

class ScriptEntryEditDialog(QDialog):
    def __init__(self, item, name, path, args, runner, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Edit Script Entry")
        self.setMinimumWidth(520)
        self.setStyleSheet(DIALOG_QSS + f"""
            QDialog {{ background-color: {CP_BG}; border: 1px solid {CP_CYAN}; }}
            QLabel.field-lbl {{ color: {CP_CYAN}; font-weight: bold; font-size: 9pt; }}
            QLineEdit, QComboBox {{
                background-color: {CP_PANEL};
                color: {CP_TEXT};
                border: 1px solid {CP_DIM};
                border-radius: 4px;
                padding: 6px 8px;
            }}
            QLineEdit:focus, QComboBox:focus {{ border: 1px solid {CP_CYAN}; }}
        """)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(16, 14, 16, 14)
        lay.setSpacing(10)

        hdr = QLabel("Edit Monitored Script")
        hdr.setStyleSheet(f"color: {CP_CYAN}; font-size: 12pt; font-weight: bold;")
        lay.addWidget(hdr)

        form = QFormLayout()
        form.setLabelAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        form.setHorizontalSpacing(12)
        form.setVerticalSpacing(10)

        lbl_name = QLabel("Display Name:")
        lbl_name.setProperty("class", "field-lbl")
        self.name_edit = QLineEdit(name)
        self.name_edit.setPlaceholderText("Friendly label (e.g. Status Server, Proxy Watcher...)")
        form.addRow(lbl_name, self.name_edit)

        lbl_path = QLabel("Script Path:")
        lbl_path.setProperty("class", "field-lbl")
        path_row = QHBoxLayout()
        path_row.setSpacing(6)
        self.path_edit = QLineEdit(path)
        self.path_edit.setPlaceholderText("Full path, filename, or process name")
        browse_btn = QPushButton("Browse...")
        browse_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        browse_btn.clicked.connect(self._browse_path)
        path_row.addWidget(self.path_edit, 1)
        path_row.addWidget(browse_btn)
        form.addRow(lbl_path, path_row)

        lbl_args = QLabel("Arguments:")
        lbl_args.setProperty("class", "field-lbl")
        self.args_edit = QLineEdit(args)
        self.args_edit.setPlaceholderText("Optional CLI args (e.g. --proxy --port 8765)")
        form.addRow(lbl_args, self.args_edit)

        lbl_runner = QLabel("Runner:")
        lbl_runner.setProperty("class", "field-lbl")
        self.runner_combo = QComboBox()
        self.runner_combo.setEditable(True)
        default_runners = ["python", "pythonw", "pwsh -NoExit -Command", "cmd /c"]
        for r in default_runners:
            self.runner_combo.addItem(r)
        if runner and runner not in default_runners:
            self.runner_combo.insertItem(0, runner)
        self.runner_combo.setCurrentText(runner or "pythonw")
        form.addRow(lbl_runner, self.runner_combo)

        lay.addLayout(form)

        if item and item != path:
            note = QLabel(f"Original entry: {item}")
            note.setStyleSheet("color: #777; font-size: 8pt;")
            note.setWordWrap(True)
            lay.addWidget(note)

        lay.addSpacing(4)
        btn_row = QHBoxLayout()
        btn_row.addStretch()
        cancel_btn = QPushButton("Cancel")
        cancel_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        cancel_btn.clicked.connect(self.reject)
        save_btn = QPushButton("Save Changes")
        save_btn.setObjectName("btn_save")
        save_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        save_btn.clicked.connect(self._on_save)
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(save_btn)
        lay.addLayout(btn_row)

    def _browse_path(self):
        current = self.path_edit.text().strip()
        start_dir = os.path.dirname(current) if current and os.path.exists(current) else ""
        file_path, _ = QFileDialog.getOpenFileName(
            self,
            "Select Script or Executable",
            start_dir,
            "Scripts & Executables (*.py *.pyw *.bat *.cmd *.ps1 *.exe *.js *.mjs *.cjs);;All Files (*)",
        )
        if file_path:
            self.path_edit.setText(file_path)

    def _on_save(self):
        if not self.path_edit.text().strip():
            QMessageBox.warning(self, "Missing Path", "Script path cannot be empty.")
            return
        self.accept()

    def values(self):
        return (
            self.name_edit.text().strip(),
            self.path_edit.text().strip(),
            self.args_edit.text().strip(),
            self.runner_combo.currentText().strip() or "pythonw",
        )


class ScriptMonitorListDialog(QDialog):
    def __init__(self, config, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Script Monitor - Status & Rerun")
        self.setStyleSheet(DIALOG_QSS + f"""
            QDialog {{ background-color: {CP_BG}; }}
            QTableWidget {{
                background-color: #0b0b0b;
                alternate-background-color: #111111;
                gridline-color: #1e1e1e;
                border: 1px solid #262626;
                border-radius: 6px;
                selection-background-color: rgba(0, 240, 255, 0.14);
                selection-color: {CP_TEXT};
                outline: 0;
            }}
            QTableWidget::item {{
                padding: 4px 8px;
                border-bottom: 1px solid #191919;
            }}
            QTableWidget::item:focus {{
                outline: 0;
                border: none;
                border-bottom: 1px solid #191919;
            }}
            QHeaderView::section {{
                background-color: #141414;
                color: {CP_CYAN};
                font-weight: bold;
                font-size: 9pt;
                padding: 8px 10px;
                border: none;
                border-bottom: 2px solid {CP_CYAN};
                border-right: 1px solid #222;
            }}
            QHeaderView::section:last {{ border-right: none; }}
        """)
        self.config = config

        lay = QVBoxLayout(self)
        lay.setContentsMargins(16, 14, 16, 14)
        lay.setSpacing(12)

        # Header bar with title and live summary badge
        hdr_lay = QHBoxLayout()
        hdr_lay.setSpacing(10)
        title_col = QVBoxLayout()
        title_col.setSpacing(2)
        title_lbl = QLabel("Monitored Scripts Control Panel")
        title_lbl.setStyleSheet(f"color: {CP_CYAN}; font-size: 14pt; font-weight: bold;")
        subtitle_lbl = QLabel("Monitor status, manage arguments, launch, terminate, or edit entries")
        subtitle_lbl.setStyleSheet("color: #777; font-size: 8.5pt;")
        title_col.addWidget(title_lbl)
        title_col.addWidget(subtitle_lbl)
        hdr_lay.addLayout(title_col)
        hdr_lay.addStretch()

        self.summary_lbl = QLabel("")
        self.summary_lbl.setStyleSheet(
            f"background-color: #141414; color: {CP_TEXT}; border: 1px solid #2b2b2b; "
            f"border-radius: 12px; padding: 5px 12px; font-weight: bold; font-size: 9pt;"
        )
        hdr_lay.addWidget(self.summary_lbl, 0, Qt.AlignmentFlag.AlignVCenter)
        lay.addLayout(hdr_lay)

        self.table = QTableWidget()
        self.table.setColumnCount(6)
        self.table.setHorizontalHeaderLabels(['Status', 'Name', 'Script / Process Path', 'Args', 'Runner', 'Actions'])
        self.table.verticalHeader().hide()
        self.table.verticalHeader().setDefaultSectionSize(44)
        self.table.setAlternatingRowColors(True)
        self.table.setShowGrid(False)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.table.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        self.table.setColumnWidth(0, 62)
        self.table.horizontalHeader().setSectionResizeMode(1, QHeaderView.ResizeMode.Interactive)
        self.table.setColumnWidth(1, 160)
        self.table.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        self.table.horizontalHeader().setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        self.table.setColumnWidth(3, 56)
        self.table.horizontalHeader().setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        self.table.horizontalHeader().setSectionResizeMode(5, QHeaderView.ResizeMode.Fixed)
        self.table.setColumnWidth(5, 124)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        lay.addWidget(self.table)

        btn_lay = QHBoxLayout()
        btn_lay.setSpacing(8)
        ref_btn = QPushButton("🔄 Refresh Status")
        ref_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        ref_btn.setStyleSheet(
            f"background-color: #1a1a1a; color: {CP_CYAN}; border: 1px solid {CP_CYAN}; "
            f"border-radius: 4px; padding: 6px 14px; font-weight: bold;"
        )
        ref_btn.clicked.connect(self.populate_table)

        run_all_btn = QPushButton("▶ Run All Stopped")
        run_all_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        run_all_btn.setStyleSheet(
            f"background-color: #1a1a1a; color: {CP_GREEN}; border: 1px solid {CP_GREEN}; "
            f"border-radius: 4px; padding: 6px 14px; font-weight: bold;"
        )
        run_all_btn.clicked.connect(self.run_all_stopped)

        close_btn = QPushButton("Close")
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.setStyleSheet(
            f"background-color: #1a1a1a; color: {CP_TEXT}; border: 1px solid #444; "
            f"border-radius: 4px; padding: 6px 16px; font-weight: bold;"
        )
        close_btn.clicked.connect(self.accept)

        btn_lay.addWidget(ref_btn)
        btn_lay.addWidget(run_all_btn)
        btn_lay.addStretch()
        btn_lay.addWidget(close_btn)
        lay.addLayout(btn_lay)

        self._initialized_size = False
        self.populate_table()

    def populate_table(self):
        items = self.config.get("script_monitor_items", [])
        runners_config = self.config.get("script_runners", {})
        args_config = self.config.get("script_args", {})
        names_config = self.config.get("script_names", {})

        running_procs = []
        for proc in psutil.process_iter(['pid', 'name', 'exe', 'cmdline']):
            try:
                pid = proc.info['pid']
                name = (proc.info['name'] or "").lower()
                exe = (proc.info['exe'] or "").lower()
                cmdline_list = proc.info['cmdline'] or []
                cmdline = ' '.join(cmdline_list).lower()
                running_procs.append((pid, name, exe, cmdline))
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                pass

        self.table.setUpdatesEnabled(False)
        self.table.setRowCount(0)
        self.script_widgets = []

        default_runners = ["python", "pythonw", "pwsh -NoExit -Command", "cmd /c"]
        pm_has_args = _render_svg_pixmap(ARGS_PRESENT_SVG.format(color=CP_CYAN), 18)
        pm_no_args = _render_svg_pixmap(ARGS_NONE_SVG.format(color="#555555"), 18)
        icon_run = QIcon(_render_svg_pixmap(ACTION_RUN_SVG.format(color=CP_CYAN), 18))
        icon_rerun = QIcon(_render_svg_pixmap(ACTION_RERUN_SVG.format(color=CP_CYAN), 18))
        icon_kill_on = QIcon(_render_svg_pixmap(ACTION_KILL_SVG.format(color=CP_RED), 18))
        icon_kill_off = QIcon(_render_svg_pixmap(ACTION_KILL_SVG.format(color="#555555"), 18))
        icon_edit = QIcon(_render_svg_pixmap(ACTION_EDIT_SVG.format(color=CP_YELLOW), 18))

        running_count = 0
        for item in items:
            script_target, saved_args = _resolve_script_target_and_args(item, args_config)
            display_name = (names_config.get(item) or "").strip()
            matched_pids = [p for p in _find_matching_pids(item, running_procs, args_config) if p is not None]
            is_running = bool(matched_pids)
            if is_running:
                running_count += 1

            row = self.table.rowCount()
            self.table.insertRow(row)

            # Col 0: Status dot indicator
            status_container = QWidget()
            status_container.setStyleSheet("background: transparent;")
            status_lay = QHBoxLayout(status_container)
            status_lay.setContentsMargins(0, 0, 0, 0)
            status_lay.setAlignment(Qt.AlignmentFlag.AlignCenter)
            dot = QLabel()
            dot.setFixedSize(12, 12)
            if is_running:
                dot.setStyleSheet(
                    f"background-color: {CP_GREEN}; border: none; border-radius: 6px;"
                )
                dot.setToolTip(f"Running — PID(s): {', '.join(str(p) for p in matched_pids)}")
            else:
                dot.setStyleSheet(
                    f"background-color: {CP_RED}; border: none; border-radius: 6px;"
                )
                dot.setToolTip("Stopped")
            status_lay.addWidget(dot)
            self.table.setCellWidget(row, 0, status_container)

            # Col 1: Name
            name_item = QTableWidgetItem(display_name if display_name else "—")
            if display_name:
                name_item.setForeground(QColor(CP_YELLOW))
                name_item.setFont(QFont("Consolas", 10, QFont.Weight.Bold))
                name_item.setToolTip(display_name)
            else:
                name_item.setForeground(QColor("#555555"))
                name_item.setToolTip("No custom name set — click Edit to add one")
            self.table.setItem(row, 1, name_item)

            # Col 2: Script / Process Path
            path_text = script_target if script_target else item
            script_item = QTableWidgetItem(path_text)
            script_item.setForeground(QColor(CP_TEXT))
            script_item.setToolTip(item if script_target != item else path_text)
            self.table.setItem(row, 2, script_item)

            # Col 3: Args SVG icon indicator
            args_container = QWidget()
            args_container.setStyleSheet("background: transparent;")
            args_lay = QHBoxLayout(args_container)
            args_lay.setContentsMargins(0, 0, 0, 0)
            args_lay.setAlignment(Qt.AlignmentFlag.AlignCenter)
            args_icon = QLabel()
            args_icon.setAlignment(Qt.AlignmentFlag.AlignCenter)
            args_icon.setStyleSheet("background: transparent;")
            if saved_args:
                args_icon.setPixmap(pm_has_args)
                args_icon.setToolTip(f"Arguments:\n{saved_args}")
            else:
                args_icon.setPixmap(pm_no_args)
                args_icon.setToolTip("No arguments configured")
            args_lay.addWidget(args_icon)
            self.table.setCellWidget(row, 3, args_container)

            # Col 4: Runner
            runner_combo = QComboBox()
            runner_combo.setToolTip("Type or select runner (e.g. python, pythonw, pwsh, cmd)")
            runner_combo.setEditable(True)
            runner_combo.setStyleSheet(
                f"background-color: #161616; color: {CP_CYAN}; border: 1px solid #303030; "
                f"border-radius: 4px; padding: 3px 6px;"
            )
            saved_runner = runners_config.get(item, "pythonw")
            for r in default_runners:
                runner_combo.addItem(r)
            if saved_runner not in default_runners:
                runner_combo.insertItem(0, saved_runner)
            runner_combo.setCurrentText(saved_runner)

            def _make_runner_change(script_name, combo_box):
                def _on_change(val):
                    runners = self.config.get("script_runners", {})
                    runners[script_name] = combo_box.currentText().strip()
                    self.config["script_runners"] = runners
                    save_config(self.config)
                return _on_change

            runner_combo.currentTextChanged.connect(_make_runner_change(item, runner_combo))
            runner_wrap = QWidget()
            runner_wrap.setStyleSheet("background: transparent;")
            runner_lay = QHBoxLayout(runner_wrap)
            runner_lay.setContentsMargins(4, 4, 4, 4)
            runner_lay.addWidget(runner_combo)
            self.table.setCellWidget(row, 4, runner_wrap)

            # Col 5: Actions (icon-only SVG buttons: Run/Rerun | Kill | Edit)
            action_widget = QWidget()
            action_widget.setStyleSheet("background: transparent;")
            action_lay = QHBoxLayout(action_widget)
            action_lay.setContentsMargins(6, 4, 6, 4)
            action_lay.setSpacing(6)
            action_lay.setAlignment(Qt.AlignmentFlag.AlignCenter)

            run_btn = QPushButton()
            run_btn.setFixedSize(30, 30)
            run_btn.setIcon(icon_rerun if is_running else icon_run)
            run_btn.setIconSize(QSize(16, 16))
            run_btn.setToolTip("Rerun script" if is_running else "Run script")
            run_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            run_btn.setStyleSheet(
                f"QPushButton {{ background-color: #181818; border: 1px solid rgba(0, 240, 255, 0.65); "
                f"border-radius: 0px; padding: 0; }}"
                f"QPushButton:hover {{ background-color: rgba(0, 240, 255, 0.2); border-color: {CP_CYAN}; }}"
            )

            def _make_run_click(script_name, combo_box):
                def _on_click():
                    runner = combo_box.currentText().strip() or "python"
                    _, args = _resolve_script_target_and_args(script_name, self.config.get("script_args", {}))
                    self.run_script(script_name, runner, args)
                    QTimer.singleShot(1000, self.populate_table)
                return _on_click

            run_btn.clicked.connect(_make_run_click(item, runner_combo))
            action_lay.addWidget(run_btn)

            kill_btn = QPushButton()
            kill_btn.setFixedSize(30, 30)
            kill_btn.setIcon(icon_kill_on if is_running else icon_kill_off)
            kill_btn.setIconSize(QSize(16, 16))
            kill_btn.setEnabled(is_running)
            if is_running:
                kill_btn.setCursor(Qt.CursorShape.PointingHandCursor)
                kill_btn.setToolTip(f"Kill running process (PID: {', '.join(str(p) for p in matched_pids)})")
                kill_btn.setStyleSheet(
                    f"QPushButton {{ background-color: #181818; border: 1px solid rgba(255, 0, 60, 0.7); "
                    f"border-radius: 0px; padding: 0; }}"
                    f"QPushButton:hover {{ background-color: rgba(255, 0, 60, 0.25); border-color: {CP_RED}; }}"
                )
            else:
                kill_btn.setToolTip("Process is not running")
                kill_btn.setStyleSheet(
                    "QPushButton { background-color: #121212; border: 1px solid #2b2b2b; "
                    "border-radius: 0px; padding: 0; }"
                )

            def _make_kill_click(script_name, pids):
                def _on_click():
                    self.kill_script(script_name, pids)
                    QTimer.singleShot(500, self.populate_table)
                return _on_click

            kill_btn.clicked.connect(_make_kill_click(item, matched_pids))
            action_lay.addWidget(kill_btn)

            edit_btn = QPushButton()
            edit_btn.setFixedSize(30, 30)
            edit_btn.setIcon(icon_edit)
            edit_btn.setIconSize(QSize(16, 16))
            edit_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            edit_btn.setToolTip("Edit display name, script path, arguments, and runner")
            edit_btn.setStyleSheet(
                f"QPushButton {{ background-color: #181818; border: 1px solid rgba(252, 238, 10, 0.6); "
                f"border-radius: 0px; padding: 0; }}"
                f"QPushButton:hover {{ background-color: rgba(252, 238, 10, 0.18); border-color: {CP_YELLOW}; }}"
            )

            def _make_edit_click(script_name):
                def _on_click():
                    self.edit_script(script_name)
                return _on_click

            edit_btn.clicked.connect(_make_edit_click(item))
            action_lay.addWidget(edit_btn)

            self.table.setCellWidget(row, 5, action_widget)

            self.script_widgets.append({
                'item': item,
                'is_running': is_running,
                'args': saved_args,
                'runner_combo': runner_combo,
                'pids': matched_pids
            })

        total = len(items)
        stopped_count = total - running_count
        if total == 0:
            self.summary_lbl.setText("No scripts configured")
        else:
            color = CP_GREEN if stopped_count == 0 else CP_YELLOW if running_count > 0 else CP_RED
            self.summary_lbl.setText(f"{running_count}/{total} running  •  {stopped_count} stopped")
            self.summary_lbl.setStyleSheet(
                f"background-color: #141414; color: {color}; border: 1px solid #2b2b2b; "
                f"border-radius: 12px; padding: 5px 12px; font-weight: bold; font-size: 9pt;"
            )

        self.table.setUpdatesEnabled(True)

        if not getattr(self, "_initialized_size", False):
            fm = self.fontMetrics()
            max_script_w = max([fm.horizontalAdvance(_split_script_and_args(it)[0] or it) for it in items] + [300])
            needed_w = 62 + 180 + max_script_w + 56 + 190 + 124 + 180
            screen_geo = QApplication.primaryScreen().availableGeometry()
            target_w = min(max(needed_w, 1200), screen_geo.width() - 60)
            target_h = min(max(200 + len(items) * 46, 380), screen_geo.height() - 80)
            self.resize(target_w, target_h)
            self.move(screen_geo.center().x() - target_w // 2, screen_geo.center().y() - target_h // 2)
            self._initialized_size = True

    def edit_script(self, old_item):
        runners_map = self.config.get("script_runners", {})
        args_map = self.config.get("script_args", {})
        names_map = self.config.get("script_names", {})

        script_target, saved_args = _resolve_script_target_and_args(old_item, args_map)
        current_name = names_map.get(old_item, "")
        current_runner = runners_map.get(old_item, "pythonw")

        dlg = ScriptEntryEditDialog(
            old_item, current_name, script_target or old_item, saved_args, current_runner, self
        )
        if not dlg.exec():
            return

        new_name, new_path, new_args, new_runner = dlg.values()
        new_item = new_path

        items = list(self.config.get("script_monitor_items", []))
        if old_item in items:
            idx = items.index(old_item)
            items[idx] = new_item
        self.config["script_monitor_items"] = items

        if new_item != old_item:
            names_map.pop(old_item, None)
            args_map.pop(old_item, None)
            runners_map.pop(old_item, None)

        if new_name:
            names_map[new_item] = new_name
        else:
            names_map.pop(new_item, None)
        args_map[new_item] = new_args
        runners_map[new_item] = new_runner

        self.config["script_names"] = names_map
        self.config["script_args"] = args_map
        self.config["script_runners"] = runners_map
        save_config(self.config)
        self.populate_table()

    def kill_script(self, script_path, pids=None):
        args_config = self.config.get("script_args", {})
        target_pids = [p for p in (pids if pids is not None else _find_matching_pids(script_path, args_config=args_config)) if p is not None]
        if not target_pids:
            return
        procs = []
        for pid in target_pids:
            try:
                proc = psutil.Process(pid)
                proc.terminate()
                procs.append(proc)
                logging.info(f"Sent terminate to PID {pid} for script: {script_path}")
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess) as e:
                logging.warning(f"Could not terminate PID {pid} for {script_path}: {e}")
        _, alive = psutil.wait_procs(procs, timeout=0.3)
        for proc in alive:
            try:
                proc.kill()
                logging.info(f"Force killed PID {proc.pid} for script: {script_path}")
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess) as e:
                logging.warning(f"Could not force kill PID {proc.pid} for {script_path}: {e}")

    def run_script(self, script_path, runner, args=""):
        try:
            script_target, _ = _split_script_and_args(script_path)
            cmd = f'{runner} "{script_target}"'
            if args:
                cmd = f'{cmd} {args}'
            runner_tokens = _tokenize_args(runner)
            runner_exe = os.path.basename(runner_tokens[0]).lower() if runner_tokens else ""
            is_windowless = runner_exe in ("pythonw", "pythonw.exe")
            is_direct_python = runner_exe in ("python", "python.exe", "pythonw", "pythonw.exe", "py", "py.exe")
            popen_kwargs = {}
            if sys.platform == "win32":
                if is_windowless:
                    popen_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
                else:
                    si = subprocess.STARTUPINFO()
                    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                    si.wShowWindow = 1  # SW_SHOWNORMAL
                    popen_kwargs["creationflags"] = subprocess.CREATE_NEW_CONSOLE
                    popen_kwargs["startupinfo"] = si
            use_shell = not (sys.platform == "win32" and is_direct_python)
            subprocess.Popen(cmd, shell=use_shell, **popen_kwargs)
            logging.info(f"Launched script monitor action: {cmd}")
        except Exception as e:
            logging.error(f"Failed to launch script {script_path}: {e}")

    def run_all_stopped(self):
        args_map = self.config.get("script_args", {})
        for entry in self.script_widgets:
            if not entry['is_running']:
                script_name = entry['item']
                runner = entry['runner_combo'].currentText().strip() or "python"
                args = entry.get('args', '').strip()
                args_map[script_name] = args
                self.run_script(script_name, runner, args)
        self.config["script_args"] = args_map
        save_config(self.config)
        QTimer.singleShot(1500, self.populate_table)

def get_http_progid():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice") as key:
            prog_id, _ = winreg.QueryValueEx(key, "ProgId")
            return prog_id
    except OSError:
        return None

def get_progid_command(prog_id):
    try:
        path = fr"Software\Classes\{prog_id}\shell\open\command"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as key:
            value, _ = winreg.QueryValueEx(key, "")
            return value
    except OSError:
        try:
            with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, fr"{prog_id}\shell\open\command") as key:
                value, _ = winreg.QueryValueEx(key, "")
                return value
        except OSError:
            return None

def get_chrome_progid():
    """Find Chrome's registered protocol ProgID, independent of Windows default browser."""
    candidates = ["ChromeHTML"]
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, r"SOFTWARE\Clients\StartMenuInternet") as clients:
                count = winreg.QueryInfoKey(clients)[0]
                for i in range(count):
                    client = winreg.EnumKey(clients, i)
                    if "chrome" not in client.lower():
                        continue
                    try:
                        with winreg.OpenKey(root, fr"SOFTWARE\Clients\StartMenuInternet\{client}\Capabilities\URLAssociations") as key:
                            prog_id, _ = winreg.QueryValueEx(key, "http")
                            candidates.insert(0, prog_id)
                    except OSError:
                        continue
        except OSError:
            continue
    for prog_id in dict.fromkeys(candidates):
        command = get_progid_command(prog_id)
        if command:
            exe, _ = parse_command(command)
            if "chrome" in os.path.basename(exe).lower():
                return prog_id
    return None

def parse_command(cmd_str):
    cmd_str = cmd_str.strip()
    if cmd_str.startswith('"'):
        end_quote_idx = cmd_str.find('"', 1)
        if end_quote_idx != -1:
            exe = cmd_str[1:end_quote_idx]
            args = cmd_str[end_quote_idx+1:].strip()
            return exe, args
    parts = cmd_str.split(' ', 1)
    if len(parts) > 1:
        return parts[0], parts[1]
    return parts[0], ""

def get_private_flag(exe_path):
    exe_name = os.path.basename(exe_path).lower()
    if "chrome" in exe_name or "brave" in exe_name:
        return "--incognito"
    elif "edge" in exe_name or "msedge" in exe_name:
        return "-inprivate"
    elif "firefox" in exe_name or "librewolf" in exe_name or "waterfox" in exe_name:
        return "-private-window"
    elif "opera" in exe_name:
        return "--private"
    else:
        return "--incognito"

def write_registry_value(prog_id, value):
    path = fr"Software\Classes\{prog_id}\shell\open\command"
    try:
        key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, path)
        with key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, value)
        return True
    except OSError:
        return False

def is_incognito_active(prog_id=None):
    prog_id = prog_id or get_chrome_progid()
    if not prog_id:
        return False
    cmd_str = get_progid_command(prog_id)
    if not cmd_str:
        return False
    exe, args = parse_command(cmd_str)
    arg_tokens = args.lower().split()
    all_flags = {"--incognito", "-inprivate", "--inprivate", "-private-window", "--private-window", "--private", "-private"}
    return any(f in arg_tokens for f in all_flags)

def toggle_incognito():
    prog_id = get_chrome_progid()
    if not prog_id:
        return False
    cmd_str = get_progid_command(prog_id)
    if not cmd_str:
        return False
    exe, args = parse_command(cmd_str)
    arg_tokens = args.split()
    flag = get_private_flag(exe)
    all_flags = {"--incognito", "-inprivate", "--inprivate", "-private-window", "--private-window", "--private", "-private"}
    is_active = any(token.lower() in all_flags for token in arg_tokens)

    arg_tokens = [t for t in arg_tokens if t.lower() not in all_flags]
    if not is_active:
        arg_tokens.insert(0, flag)

    new_args = " ".join(arg_tokens)
    new_value = f'"{exe}" {new_args}'.rstrip()
    if not write_registry_value(prog_id, new_value):
        return False
    # Read back the merged HKCR value; the toolbar should only report success
    # when Windows sees the requested state for the selected HTTP handler.
    return is_incognito_active(prog_id) == (not is_active)

# ─── Main window ──────────────────────────────────────────────────────────────
class StatusBar(QMainWindow):
    def __init__(self):
        super().__init__()
        self._timer_active = False
        self._timer_seconds = 0
        self._last_timer_type = None # "alarm" or "shutdown"
        self._last_timer_mins = 0
        self._clock_overrides = {}   # temporary in-memory clock overrides (not saved to config)
        self._clock_hour_scroll = 0  # cumulative ±hour offset from scroll wheel on uptime label
        
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint | Qt.WindowType.Tool)
        self._config = load_config()
        self._apply_geometry()
        border_frame = QFrame(); border_frame.setStyleSheet(f"QFrame {{ background: {CP_BG}; border: 1px solid {CP_RED}; }}")
        self.setCentralWidget(border_frame)
        inner = QWidget(border_frame); inner.setStyleSheet(f"background: {CP_BG}; border: none;")
        border_layout = QVBoxLayout(border_frame); border_layout.setContentsMargins(1, 1, 1, 1); border_layout.addWidget(inner)
        main_layout = QHBoxLayout(inner); main_layout.setContentsMargins(2, 1, 2, 1); main_layout.setSpacing(0)
        self._left_widget = QWidget(); self._left_layout = QHBoxLayout(self._left_widget); self._left_layout.setContentsMargins(0, 0, 0, 0); self._left_layout.setSpacing(0); self._left_layout.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        main_layout.addWidget(self._left_widget, 1)
        self._right_widget = QWidget(); self._right_layout = QHBoxLayout(self._right_widget); self._right_layout.setContentsMargins(0, 0, 0, 0); self._right_layout.setSpacing(2); self._right_layout.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        main_layout.addWidget(self._right_widget)
        self._build_left(); self._build_right(); self._apply_statusbar_style(); self._start_timers()

    def _apply_geometry(self):
        sb = self._config.get("statusbar", {})
        is_docked = sb.get("docked", False)
        always_on_top = sb.get("always_on_top", True)
        hwnd = int(self.winId())

        # Apply always-on-top flag only when changed to avoid flicker on live reload
        flags = Qt.WindowType.FramelessWindowHint | Qt.WindowType.Tool
        if always_on_top:
            flags |= Qt.WindowType.WindowStaysOnTopHint
        if self.windowFlags() != flags:
            self.setWindowFlags(flags)
            self.show()  # setWindowFlags hides the window; re-show it
        
        screen_geo = QApplication.primaryScreen().geometry()
        sw = screen_geo.width()
        
        if is_docked:
            # AppBar docking (forced to top for stability)
            w, h = sw, int(sb.get("height", 39))
            self.setFixedSize(w, h)
            self.move(0, 0)
            register_appbar(hwnd)
            set_appbar_position(hwnd, w, h)
        else:
            unregister_appbar(hwnd)
            w, h = int(sb.get("width", 1920)), int(sb.get("height", 39))
            self.setFixedSize(w, h)
            x = sb.get("x", "center")
            if str(x).lower() == "center": x = (sw - w) // 2
            else: x = int(x)
            y = int(sb.get("y", 990))
            self.move(x, y)

    def closeEvent(self, event):
        unregister_appbar(int(self.winId()))
        super().closeEvent(event)

    def _build_left(self):
        ll = self._left_layout
        _uc = load_config().get("static_bindings", {}).get("uptime", {})
        self.uptime_label = IconLabel(format_uptime(), _uc)
        _ufg, _ufont_list = _uc.get("fg", "") or "#6bc0f8", _uc.get("font", get_default_font())
        self.uptime_label.setStyleSheet(f"color: {_ufg}; font-family: '{_ufont_list[0]}'; font-size: {_ufont_list[1]}pt; font-weight: {_ufont_list[2]};")
        
        def _uptime_release(event):
            if not self.uptime_label.rect().contains(event.pos()): return
            mods, btn = event.modifiers(), event.button()
            if mods & Qt.KeyboardModifier.ShiftModifier: _open_static_edit("uptime"); return
            
            if btn == Qt.MouseButton.LeftButton:
                self._show_clock_menu()
            elif btn == Qt.MouseButton.RightButton:
                self._show_timer_menu()
                
        def _uptime_wheel(event):
            """Scroll up = +1h, scroll down = -1h on both clock displays."""
            delta = event.angleDelta().y()
            if delta > 0:
                self._clock_hour_scroll += 1
            elif delta < 0:
                self._clock_hour_scroll -= 1
            else:
                return
            self._update_clock_tip()
            # Refresh the visible floating tip label immediately
            tip = _get_tip_label()
            if tip.isVisible():
                tip.setText(self.uptime_label._tip_text)
                tip.adjustSize()
            event.accept()

        self.uptime_label.mousePressEvent = lambda e: e.accept()
        self.uptime_label.mouseReleaseEvent = _uptime_release
        self.uptime_label.wheelEvent = _uptime_wheel
        _install_tip_filter(self.uptime_label)
        ll.addWidget(self.uptime_label)
        ll.addSpacing(10)
        
        # Komorebi control
        def _get_komorebi_svg(running):
            if running:
                return '<svg viewBox="0 0 24 24" fill="none" stroke="#FF003C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16"></rect></svg>'
            return '<svg viewBox="0 0 24 24" fill="none" stroke="#00ff21" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>'

        is_running = any("komorebi.exe" in p.name().lower() for p in psutil.process_iter(['name']))
        self.komorebi_toggle = IconLabel("", {
            "svg_content": _get_komorebi_svg(is_running),
            "icon_width": 20, "icon_height": 20
        })
        self.komorebi_toggle.setCursor(Qt.CursorShape.PointingHandCursor)
        def _toggle_komorebi():
            is_running = any("komorebi.exe" in p.name().lower() for p in psutil.process_iter(['name']))
            if is_running:
                subprocess.run(["komorebic", "stop"], creationflags=0x08000000)
                self.komorebi_toggle.btn_cfg["svg_content"] = _get_komorebi_svg(False)
            else:
                subprocess.Popen(["komorebi"], creationflags=0x08000000)
                self.komorebi_toggle.btn_cfg["svg_content"] = _get_komorebi_svg(True)
            self.komorebi_toggle.update()
        self.komorebi_toggle.mousePressEvent = lambda e: _toggle_komorebi()
        
        self.komorebi_widget = KomorebiWidget()
        ll.addWidget(self.komorebi_toggle)
        ll.addWidget(self.komorebi_widget)
        self.komorebi_apps = KomorebiAppsWidget()
        ll.addWidget(self.komorebi_apps)
        
        self._bl_page_size, self._bl_offset, self._bl_widgets = self._config.get("buttons_left_page_size", 10), 0, []
        prev_bt = IconLabel("«", {}); _apply_static_style(prev_bt, "pagination_prev"); prev_bt.mousePressEvent = lambda e: (_open_static_edit("pagination_prev") if e.modifiers() & Qt.KeyboardModifier.ShiftModifier else self._bl_prev()); ll.addWidget(prev_bt); self._bl_prev_bt = prev_bt
        self._bl_container = QWidget(); self._bl_container_layout = QHBoxLayout(self._bl_container); self._bl_container_layout.setContentsMargins(0, 0, 0, 0); self._bl_container_layout.setSpacing(0); ll.addWidget(self._bl_container)
        next_bt = IconLabel("»", {}); _apply_static_style(next_bt, "pagination_next"); next_bt.mousePressEvent = lambda e: (_open_static_edit("pagination_next") if e.modifiers() & Qt.KeyboardModifier.ShiftModifier else self._bl_next()); ll.addWidget(next_bt); self._bl_next_bt = next_bt
        self._bl_render()
        add_bt = IconLabel("+", {}); _apply_static_style(add_bt, "add_button"); add_bt.mousePressEvent = lambda e: (_open_static_edit("add_button") if e.modifiers() & Qt.KeyboardModifier.ShiftModifier else open_edit_gui({"text": "NEW", "fg": "#ffffff", "bg": CP_BG, "id": f"btn_{int(time.time())}", "bindings": {}}, "buttons_left")); ll.addWidget(add_bt); self._add_bt = add_bt
        
        self._countdown_timer = QTimer(self); self._countdown_timer.timeout.connect(self._timer_tick)

    def _show_clock_menu(self):
        # Defaults from config
        cs          = load_config().get("clock_settings", {})
        DEF_BD_OFF  = cs.get("bd_offset",  6)
        DEF_CA_OFF  = cs.get("ca_offset", -4)
        DEF_BD_LBL  = cs.get("bd_label",  "BANGLADESH")
        DEF_CA_LBL  = cs.get("ca_label",  "CANADA")
        DEF_FMT     = cs.get("format",    "12h")

        # Current values (override takes priority)
        ov         = self._clock_overrides
        bd_offset  = ov.get("bd_offset", DEF_BD_OFF)
        ca_offset  = ov.get("ca_offset", DEF_CA_OFF)
        bd_label   = ov.get("bd_label",  DEF_BD_LBL)
        ca_label   = ov.get("ca_label",  DEF_CA_LBL)
        fmt        = ov.get("format",    DEF_FMT)
        has_ov     = bool(ov) or self._clock_hour_scroll != 0

        def _apply(**kwargs):
            self._clock_overrides.update(kwargs)
            self._update_clock_tip()

        def _off_str(v):
            sign = "+" if v >= 0 else ""
            return f"UTC {sign}{v}"

        def _edit_clock(title, lbl_default, off_default):
            """Small dialog: one text field for label + one spinbox for UTC offset."""
            dlg = QDialog(self)
            dlg.setWindowTitle(title)
            dlg.setStyleSheet(DIALOG_QSS)
            lay = QFormLayout(dlg)
            lay.setContentsMargins(14, 12, 14, 12)
            lay.setSpacing(8)
            lbl_edit = QLineEdit(lbl_default)
            off_spin = QSpinBox(); off_spin.setRange(-12, 14); off_spin.setValue(off_default)
            lay.addRow("Label:", lbl_edit)
            lay.addRow("UTC offset:", off_spin)
            btns = QHBoxLayout()
            ok_btn = QPushButton("OK"); ok_btn.setDefault(True)
            cancel_btn = QPushButton("Cancel")
            btns.addStretch(); btns.addWidget(cancel_btn); btns.addWidget(ok_btn)
            lay.addRow(btns)
            ok_btn.clicked.connect(dlg.accept)
            cancel_btn.clicked.connect(dlg.reject)
            # Center on screen
            dlg.adjustSize()
            scr = QApplication.primaryScreen().availableGeometry()
            dlg.move(scr.center().x() - dlg.width() // 2, scr.center().y() - dlg.height() // 2)
            if dlg.exec() == QDialog.DialogCode.Accepted:
                return lbl_edit.text().strip() or lbl_default, off_spin.value()
            return None, None

        def _color_icon(hex_color):
            """12×12 filled square QIcon for menu alignment."""
            pix = QPixmap(12, 12); pix.fill(QColor(hex_color))
            return QIcon(pix)

        _CLOCK_MENU_QSS = (
            f"QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; padding: 4px; }}"
            f"QMenu::item {{ padding: 5px 18px 5px 8px; }}"
            f"QMenu::item:selected {{ background-color: {CP_CYAN}; color: black; }}"
            f"QMenu::item:disabled {{ color: {CP_DIM}; }}"
            f"QMenu::separator {{ height: 1px; background: {CP_DIM}; margin: 3px 6px; }}"
        )

        menu = QMenu(self); menu.setStyleSheet(_CLOCK_MENU_QSS)

        fmt_act  = menu.addAction(f"{fmt}  →  {'12h' if fmt == '24h' else '24h'}")
        menu.addSeparator()
        clk1_act = menu.addAction(_color_icon("#FCEE0A"), f"{bd_label}  {_off_str(bd_offset)}")
        clk2_act = menu.addAction(_color_icon("#00F0FF"), f"{ca_label}  {_off_str(ca_offset)}")
        menu.addSeparator()
        reset_act = menu.addAction(f"Reset{'  ●' if has_ov else ''}")
        if not has_ov:
            reset_act.setEnabled(False)

        gpos = self.uptime_label.mapToGlobal(QPoint(0, 0))
        mh   = menu.sizeHint().height()
        my   = (gpos.y() + self.uptime_label.height()) if gpos.y() < 150 else (gpos.y() - mh)
        action = menu.exec(QPoint(gpos.x(), my))
        if not action: return

        if action == fmt_act:
            _apply(format="24h" if fmt == "12h" else "12h")

        elif action == clk1_act:
            new_lbl, new_off = _edit_clock(f"Clock 1 — {bd_label}", bd_label, bd_offset)
            if new_lbl is not None: _apply(bd_label=new_lbl, bd_offset=new_off)

        elif action == clk2_act:
            new_lbl, new_off = _edit_clock(f"Clock 2 — {ca_label}", ca_label, ca_offset)
            if new_lbl is not None: _apply(ca_label=new_lbl, ca_offset=new_off)

        elif action == reset_act:
            self._clock_overrides.clear()
            self._clock_hour_scroll = 0
            self._update_clock_tip()



    def _open_unified_settings(self):
        dlg = QDialog(self); dlg.setWindowTitle("Settings")
        sw, sh = self._config.get("settings_panel_width", 750), self._config.get("settings_panel_height", 500)
        dlg.resize(sw, sh)
        dlg.setStyleSheet(DIALOG_QSS)
        lay = QVBoxLayout(dlg); lay.setContentsMargins(12,12,12,12); lay.setSpacing(10); title = QLabel("// SETTINGS"); title.setStyleSheet(f"color: {CP_CYAN}; font-size: 15pt; font-weight: bold;"); lay.addWidget(title)
        
        # Scroll area for settings
        scroll = QScrollArea(); scroll.setWidgetResizable(True); scroll.setStyleSheet("QScrollArea { border: none; }")
        scroll_w = QWidget(); scroll_lay = QVBoxLayout(scroll_w); scroll_lay.setContentsMargins(0,0,0,0); scroll_lay.setSpacing(10)
        scroll.setWidget(scroll_w); lay.addWidget(scroll)

        # Dual Panel Layout
        panels = QHBoxLayout(); panels.setSpacing(15); scroll_lay.addLayout(panels)
        left_col = QVBoxLayout(); left_col.setSpacing(10); panels.addLayout(left_col, 1)
        right_col = QVBoxLayout(); right_col.setSpacing(10); panels.addLayout(right_col, 1)

        # --- LEFT COLUMN ---
        grp1 = QGroupBox("BUTTON BAR"); form1 = QFormLayout(); grp1.setLayout(form1); size_le = QLineEdit(str(self._bl_page_size)); size_le.setFixedWidth(60); form1.addRow("VISIBLE BUTTONS", size_le); left_col.addWidget(grp1)

        grp_def = QGroupBox("NEW ITEM DEFAULTS"); form_def = QFormLayout(); grp_def.setLayout(form_def)
        dfont = self._config.get("default_font", ["JetBrainsMono NFP", 16, "bold"])
        df_family = QComboBox(); df_family.addItems(QFontDatabase.families()); df_family.setCurrentText(dfont[0])
        df_size = QLineEdit(str(dfont[1])); df_size.setFixedWidth(40)
        df_weight = QComboBox(); df_weight.addItems(["bold", "normal"]); df_weight.setCurrentText(dfont[2])
        form_def.addRow("FONT FAMILY", df_family)
        df_row = QWidget(); df_lay = QHBoxLayout(df_row); df_lay.setContentsMargins(0,0,0,0)
        df_lay.addWidget(df_size); df_lay.addWidget(QLabel("WT")); df_lay.addWidget(df_weight); df_lay.addStretch()
        form_def.addRow("SIZE / WT", df_row)
        left_col.addWidget(grp_def)
        
        grp2 = QGroupBox("RCLONE CHECKS"); form2 = QFormLayout(); grp2.setLayout(form2)
        rc = load_config().get("rclone_settings", {"interval_min": 10, "simultaneous": True, "enabled": True})
        rclone_enabled_chk = QCheckBox("Enable Rclone Checks")
        rclone_enabled_chk.setChecked(bool(rc.get("enabled", True)))
        interval_le = QLineEdit(str(rc.get("interval_min", 10)))
        interval_le.setFixedWidth(60)
        simul_chk = QCheckBox("Run simultaneously")
        simul_chk.setChecked(bool(rc.get("simultaneous", True)))
        form2.addRow("", rclone_enabled_chk)
        form2.addRow("INTERVAL (min)", interval_le)
        form2.addRow("", simul_chk)
        left_col.addWidget(grp2)

        grp_sw = QGroupBox("SETTINGS PANEL SIZE"); form_sw = QFormLayout(); grp_sw.setLayout(form_sw)
        sw_le, sh_le = QLineEdit(str(sw)), QLineEdit(str(sh))
        sw_le.setFixedWidth(60); sh_le.setFixedWidth(60)
        form_sw.addRow("WIDTH", sw_le)
        form_sw.addRow("HEIGHT", sh_le)
        left_col.addWidget(grp_sw)

        grp_git = QGroupBox("GIT STATUS COLORS"); form_git = QFormLayout(); grp_git.setLayout(form_git)
        git_cfg = self._config.get("git_status_colors", {"rules": ".json:#ff55ff", "default": "#fe1616"})
        git_def_btn = QPushButton("OTHER"); git_def_btn.setFixedWidth(80)
        
        # Temp state for the color picker button
        self._temp_git_def = git_cfg.get("default", "#fe1616")
        def _set_git_btn(col):
            qcol = QColor(col); lc = qcol.lightness()
            git_def_btn.setStyleSheet(f"background: {col}; color: {'black' if lc > 128 else 'white'}; border: 1px solid {CP_DIM}; font-weight: bold;")
        _set_git_btn(self._temp_git_def)
        
        def _pick_git_def():
            c = QColorDialog.getColor(QColor(self._temp_git_def), dlg)
            if c.isValid(): self._temp_git_def = c.name().upper(); _set_git_btn(self._temp_git_def)
        git_def_btn.clicked.connect(_pick_git_def)
        
        git_rules_le = QLineEdit(git_cfg.get("rules", ".json:#ff55ff"))
        git_ind_cb = QComboBox()
        git_ind_cb.addItems(["Dot", "Underline"])
        git_ind_cb.setCurrentText(str(self._config.get("git_indicator_style", "dot")).title())
        git_ind_cb.setToolTip("Dot = small colored dot, Underline = colored bar at the bottom")
        form_git.addRow("DEFAULT", git_def_btn)
        form_git.addRow("RULES", git_rules_le)
        git_rules_le.setToolTip("Format: .ext:color, .ext2:color (e.g. .json:#ff55ff, .md:#00ffff)")
        form_git.addRow("BRANCH INDICATOR", git_ind_cb)
        git_rc_cb = QComboBox()
        git_rc_cb.addItems(["Context Menu", "Lazygit"])
        git_rc_cb.setCurrentText("Lazygit" if str(self._config.get("git_right_click", "menu")).lower() == "lazygit" else "Context Menu")
        git_rc_cb.setToolTip("Right-click a repo label:\nContext Menu = full git power menu\nLazygit = open lazygit directly")
        form_git.addRow("RIGHT CLICK", git_rc_cb)
        left_col.addWidget(grp_git)

        # ── GIT EXCLUDE PATTERNS ──────────────────────────────────────────────
        grp_git_ex = QGroupBox("GIT COMMIT EXCLUDE")
        form_git_ex = QVBoxLayout(); grp_git_ex.setLayout(form_git_ex)

        _ex_note = QLabel("Files / extensions that start unchecked in git commit.\nExamples: *.json  yarn.lock  tui_config.json")
        _ex_note.setStyleSheet(f"color: {CP_DIM}; font-size: 11px;")
        _ex_note.setWordWrap(True)
        form_git_ex.addWidget(_ex_note)

        git_ex_list = QListWidget()
        git_ex_list.setFixedHeight(90)
        git_ex_list.setSpacing(1)
        for pat in self._config.get("git_exclude_patterns", []):
            git_ex_list.addItem(pat)
        form_git_ex.addWidget(git_ex_list)

        _ex_input_row = QHBoxLayout()
        git_ex_le = QLineEdit(); git_ex_le.setPlaceholderText("*.json or filename.ext")
        git_ex_le.setFixedHeight(26)
        _ex_add_btn = QPushButton("Add"); _ex_add_btn.setFixedWidth(50); _ex_add_btn.setFixedHeight(26)
        _ex_add_btn.setObjectName("btn_save")
        _ex_rm_btn = QPushButton("Remove"); _ex_rm_btn.setFixedWidth(65); _ex_rm_btn.setFixedHeight(26)
        _ex_rm_btn.setStyleSheet(f"border-color: {CP_RED}; color: {CP_RED};")
        _ex_input_row.addWidget(git_ex_le); _ex_input_row.addWidget(_ex_add_btn); _ex_input_row.addWidget(_ex_rm_btn)
        form_git_ex.addLayout(_ex_input_row)

        def _ex_add():
            val = git_ex_le.text().strip()
            if not val: return
            existing = [git_ex_list.item(i).text() for i in range(git_ex_list.count())]
            if val not in existing:
                git_ex_list.addItem(val)
            git_ex_le.clear()

        def _ex_remove():
            for item in git_ex_list.selectedItems():
                git_ex_list.takeItem(git_ex_list.row(item))

        _ex_add_btn.clicked.connect(_ex_add)
        _ex_rm_btn.clicked.connect(_ex_remove)
        git_ex_le.returnPressed.connect(_ex_add)

        left_col.addWidget(grp_git_ex)

        grp_kom = QGroupBox("KOMOREBI"); form_kom = QFormLayout(); grp_kom.setLayout(form_kom)
        komorebi_indent_le = QLineEdit(str(self._config.get("komorebi_item_indent", 20)))
        komorebi_indent_le.setFixedWidth(60)
        komorebi_indent_le.setToolTip("Indentation in pixels for workspace app items in menus and hover tooltips")
        form_kom.addRow("ITEM INDENT (PX)", komorebi_indent_le)
        left_col.addWidget(grp_kom)

        grp_voice = QGroupBox("VOICE INPUT"); form_voice = QFormLayout(); grp_voice.setLayout(form_voice)
        v_cfg_file = Path(r"C:\@delta\ms1\tools\Voice\voice_config.json")
        v_cfg = {}
        if v_cfg_file.exists():
            try:
                with open(v_cfg_file, "r") as vf: v_cfg = json.load(vf)
            except: pass

        voice_mode_cb = QComboBox()
        voice_mode_cb.addItems(["Search", "Clipboard", "GG"])
        voice_mode_cb.setCurrentText(str(v_cfg.get("output_mode", "search")).title())
        form_voice.addRow("ACTION MODE", voice_mode_cb)

        voice_lang_cb = QComboBox()
        voice_lang_cb.addItem("English", "en-US")
        voice_lang_cb.addItem("Bangla", "bn-BD")
        voice_lang_cb.setCurrentIndex(0 if v_cfg.get("shortcut_language", "en-US") == "en-US" else 1)
        form_voice.addRow("SHORTCUT LANGUAGE", voice_lang_cb)

        voice_spc_chk = QCheckBox("STOP ON SPACE (SPC)")
        voice_spc_chk.setChecked(v_cfg.get("stop_mode", "auto") == "space")
        form_voice.addRow("", voice_spc_chk)

        voice_time_le = QLineEdit(str(v_cfg.get("phrase_time_limit", 10)))
        voice_time_le.setFixedWidth(60)
        form_voice.addRow("MAX SPEAK (SEC)", voice_time_le)

        voice_hk_cb = QComboBox()
        voice_hk_cb.addItems(["RightAlt+Space", "RightAlt+H", "Ctrl+Space", "RightCtrl+Space", "RightCtrl+H", "Alt+H"])
        voice_hk_cb.setCurrentText(v_cfg.get("hotkey", "Ctrl+Space"))
        form_voice.addRow("HOTKEY", voice_hk_cb)
        left_col.addWidget(grp_voice)

        grp_gemini = QGroupBox("GEMINI LIVE"); form_gemini = QFormLayout(); grp_gemini.setLayout(form_gemini)
        gemini_cfg_file = Path(__file__).with_name("gemini_live_config.json")
        try:
            gemini_cfg = json.loads(gemini_cfg_file.read_text(encoding="utf-8")) if gemini_cfg_file.exists() else {}
        except Exception:
            gemini_cfg = {}
        gemini_key_le = QLineEdit(str(gemini_cfg.get("api_key", "")))
        gemini_key_le.setEchoMode(QLineEdit.EchoMode.Password)
        gemini_key_le.setPlaceholderText("Paste Gemini API key")
        gemini_key_le.setMinimumWidth(210)
        form_gemini.addRow("API KEY", gemini_key_le)
        gemini_model_le = QLineEdit(str(gemini_cfg.get("model", "gemini-4-live")))
        gemini_model_le.setPlaceholderText("Live API model")
        form_gemini.addRow("LIVE MODEL", gemini_model_le)
        gemini_note = QLabel("Stored separately in gemini_live_config.json (ignored by Git).")
        gemini_note.setWordWrap(True)
        gemini_note.setStyleSheet("color:#8f9bae; font-size:9pt;")
        form_gemini.addRow("", gemini_note)
        left_col.addWidget(grp_gemini)
        
        left_col.addStretch()

        # --- RIGHT COLUMN ---
        grp_edit = QGroupBox("EDIT PANEL SIZE"); form_edit = QFormLayout(); grp_edit.setLayout(form_edit)
        ew, eh = self._config.get("edit_panel_width", 1000), self._config.get("edit_panel_height", 700)
        ew_le, eh_le = QLineEdit(str(ew)), QLineEdit(str(eh))
        ew_le.setFixedWidth(60); eh_le.setFixedWidth(60)
        form_edit.addRow("WIDTH", ew_le)
        form_edit.addRow("HEIGHT", eh_le)
        
        lw = self._config.get("edit_left_weight", 1)
        rw = self._config.get("edit_right_weight", 2)
        lw_le, rw_le = QLineEdit(str(lw)), QLineEdit(str(rw))
        lw_le.setFixedWidth(40); rw_le.setFixedWidth(40)
        form_edit.addRow("LEFT WEIGHT", lw_le)
        form_edit.addRow("RIGHT WEIGHT", rw_le)
        right_col.addWidget(grp_edit)

        grp_sb = QGroupBox("STATUSBAR"); form_sb = QFormLayout(); grp_sb.setLayout(form_sb)
        _sb_cfg = self._config.get("statusbar", {})
        sb_bg_le, sb_border_le, sb_bpx_le = QLineEdit(_sb_cfg.get("bg", CP_BG)), QLineEdit(_sb_cfg.get("border_color", CP_RED)), QLineEdit(str(_sb_cfg.get("border_px", 1)))
        sb_w_le, sb_h_le = QLineEdit(str(_sb_cfg.get("width", 1920))), QLineEdit(str(_sb_cfg.get("height", 39)))
        sb_x_le, sb_y_le = QLineEdit(str(_sb_cfg.get("x", "center"))), QLineEdit(str(_sb_cfg.get("y", 990)))
        popup_y_le = QLineEdit(str(self._config.get("popup_y_offset", 2)))
        dock_chk = QCheckBox("DOCK (APPBAR)"); dock_chk.setChecked(_sb_cfg.get("docked", False))
        aot_chk = QCheckBox("ALWAYS ON TOP"); aot_chk.setChecked(_sb_cfg.get("always_on_top", True))
        
        for le in [sb_bg_le, sb_border_le]: le.setFixedWidth(90)
        for le in [sb_bpx_le, sb_w_le, sb_h_le, sb_x_le, sb_y_le, popup_y_le]: le.setFixedWidth(70)

        form_sb.addRow("BG COLOR", sb_bg_le)
        form_sb.addRow("BORDER COLOR", sb_border_le)
        form_sb.addRow("BORDER PX", sb_bpx_le)
        
        geo_row = QWidget(); geo_lay = QHBoxLayout(geo_row); geo_lay.setContentsMargins(0,0,0,0)
        geo_lay.addWidget(QLabel("W")); geo_lay.addWidget(sb_w_le)
        geo_lay.addWidget(QLabel("H")); geo_lay.addWidget(sb_h_le); geo_lay.addStretch()
        form_sb.addRow("SIZE", geo_row)

        pos_row = QWidget(); pos_lay = QHBoxLayout(pos_row); pos_lay.setContentsMargins(0,0,0,0)
        pos_lay.addWidget(QLabel("X")); pos_lay.addWidget(sb_x_le)
        pos_lay.addWidget(QLabel("Y")); pos_lay.addWidget(sb_y_le); pos_lay.addStretch()
        form_sb.addRow("POSITION", pos_row)
        
        form_sb.addRow("POPUP Y OFFSET", popup_y_le)
        form_sb.addRow("", dock_chk)
        form_sb.addRow("", aot_chk)
        disk_speed_chk = QCheckBox("SHOW DISK WRITE SPEED")
        disk_speed_chk.setChecked(bool(self._config.get("show_disk_io_speed", False)))
        form_sb.addRow("", disk_speed_chk)
        right_col.addWidget(grp_sb)
        grp_proc = QGroupBox("PROCESS MONITOR"); form_proc = QFormLayout(); grp_proc.setLayout(form_proc)
        proc_top_n_spin = QSpinBox(); proc_top_n_spin.setRange(1, 30); proc_top_n_spin.setValue(self._config.get("proc_top_n", 8))
        proc_top_n_spin.setFixedWidth(60); proc_top_n_spin.setToolTip("How many processes to show in the CPU / RAM hover popup (1–30)")
        form_proc.addRow("TOP N PROCESSES", proc_top_n_spin)
        right_col.addWidget(grp_proc)

        right_col.addStretch()

        btn = QPushButton("SAVE"); btn.setObjectName("btn_save"); btn.setCursor(Qt.CursorShape.PointingHandCursor); lay.addWidget(btn)
        
        def _save():
            try:
                cfg = load_config()
                cfg["buttons_left_page_size"] = int(size_le.text())
                cfg["edit_panel_width"] = int(ew_le.text())
                cfg["edit_panel_height"] = int(eh_le.text())
                cfg["edit_left_weight"] = int(lw_le.text())
                cfg["edit_right_weight"] = int(rw_le.text())
                cfg["settings_panel_width"] = int(sw_le.text())
                cfg["settings_panel_height"] = int(sh_le.text())
                cfg["default_font"] = [df_family.currentText(), int(df_size.text()), df_weight.currentText()]
                cfg["rclone_settings"] = {
                    "interval_min": int(interval_le.text()),
                    "simultaneous": simul_chk.isChecked(),
                    "enabled": rclone_enabled_chk.isChecked()
                }
                cfg["popup_y_offset"] = int(popup_y_offset_le.text()) if "popup_y_offset_le" in locals() else int(popup_y_le.text())
                cfg["show_disk_io_speed"] = disk_speed_chk.isChecked()
                
                # Statusbar Geo
                x_val = sb_x_le.text().strip()
                if x_val.lower() != "center":
                    try: x_val = int(x_val)
                    except: x_val = "center"
                
                cfg["statusbar"] = {
                    "bg": sb_bg_le.text() or CP_BG,
                    "border_color": sb_border_le.text() or CP_RED,
                    "border_px": int(sb_bpx_le.text()),
                    "width": int(sb_w_le.text()),
                    "height": int(sb_h_le.text()),
                    "x": x_val,
                    "y": int(sb_y_le.text()),
                    "docked": dock_chk.isChecked(),
                    "always_on_top": aot_chk.isChecked()
                }
                
                cfg["git_status_colors"] = {
                    "rules": git_rules_le.text(),
                    "default": self._temp_git_def
                }
                cfg["git_indicator_style"] = git_ind_cb.currentText().lower()
                cfg["git_right_click"] = "lazygit" if git_rc_cb.currentText().lower() == "lazygit" else "menu"
                cfg["git_exclude_patterns"] = [git_ex_list.item(i).text() for i in range(git_ex_list.count())]
                cfg["komorebi_item_indent"] = int(komorebi_indent_le.text())
                cfg["proc_top_n"] = proc_top_n_spin.value()

                # Keep Gemini credentials in a dedicated local-only config file.
                gemini_cfg_file = Path(__file__).with_name("gemini_live_config.json")
                gemini_cfg_file.write_text(json.dumps({
                    "api_key": gemini_key_le.text().strip(),
                    "model": gemini_model_le.text().strip() or "gemini-4-live",
                }, indent=2) + "\n", encoding="utf-8")

                # Save Voice config
                v_cfg_file = Path(r"C:\@delta\ms1\tools\Voice\voice_config.json")
                if v_cfg_file.exists():
                    try:
                        with open(v_cfg_file, "r") as vf: v_data = json.load(vf)
                        v_data["output_mode"] = voice_mode_cb.currentText().lower()
                        v_data["shortcut_language"] = voice_lang_cb.currentData()
                        v_data["stop_mode"] = "space" if voice_spc_chk.isChecked() else "auto"
                        v_data["phrase_time_limit"] = int(voice_time_le.text())
                        v_data["hotkey"] = voice_hk_cb.currentText()
                        with open(v_cfg_file, "w") as vf: json.dump(v_data, vf, indent=2)
                        if hasattr(self, "_voice_app") and self._voice_app:
                            self._voice_app.config.update(v_data)
                            self._voice_app._update_status_tooltip()
                    except Exception as ve:
                        logging.error(f"Failed to save voice config: {ve}")

                
                save_config(cfg)
                dlg.accept()
                self.reload_config()
            except ValueError as e:
                QMessageBox.warning(dlg, "Error", f"Invalid input: {e}")
        
        btn.clicked.connect(_save)
        
        # Center on screen
        screen_geo = QApplication.primaryScreen().availableGeometry()
        dlg.move(screen_geo.center().x() - dlg.width() // 2, screen_geo.center().y() - dlg.height() // 2)
        dlg.show()

    def _apply_statusbar_style(self):
        sb = self._config.get("statusbar", {}); bg, border_color, border_px = sb.get("bg", CP_BG) or CP_BG, sb.get("border_color", CP_RED) or CP_RED, int(sb.get("border_px", 1))
        self.setStyleSheet(GLOBAL_QSS + f"QMainWindow {{ border: {border_px}px solid {border_color}; }}")
        cf = self.centralWidget()
        if cf:
            cf.setStyleSheet(f"QFrame {{ background: {bg}; border: {border_px}px solid {border_color}; }}")
            inner = cf.layout().itemAt(0).widget() if cf.layout() and cf.layout().count() else None
            if inner: inner.setStyleSheet(f"background: {bg}; border: none;")
        for w in [self._left_widget, self._right_widget, self._bl_container]:
            if hasattr(w, "setStyleSheet"): w.setStyleSheet(f"background: {bg};")

    def _bl_render(self):
        while self._bl_container_layout.count():
            item = self._bl_container_layout.takeAt(0)
            w = item.widget()
            if w:
                w.setParent(None)
                w.deleteLater()
        self._bl_widgets.clear()
        items = load_config().get("buttons_left", [])
        page_size = max(1, int(self._bl_page_size or 10))
        max_offset = ((max(1, len(items)) - 1) // page_size) * page_size
        self._bl_offset = max(0, min(self._bl_offset, max_offset))
        start, end = self._bl_offset, min(self._bl_offset + page_size, len(items))
        for idx in range(start, end):
            w = create_dynamic_button(self._bl_container_layout, items[idx], "buttons_left", idx)
            w.setParent(self._bl_container); self._bl_widgets.append(w)
        _apply_static_style(self._bl_prev_bt, "pagination_prev"); _apply_static_style(self._bl_next_bt, "pagination_next")
        if self._bl_offset <= 0: self._bl_prev_bt.setStyleSheet(self._bl_prev_bt.styleSheet() + f" color: {CP_DIM};")
        if end >= len(items): self._bl_next_bt.setStyleSheet(self._bl_next_bt.styleSheet() + f" color: {CP_DIM};")

    def _br_render(self):
        if not hasattr(self, "_br_container_layout"):
            return
        while self._br_container_layout.count():
            item = self._br_container_layout.takeAt(0)
            w = item.widget()
            if w:
                w.setParent(None)
                w.deleteLater()
        for idx, btn_cfg in enumerate(load_config().get("buttons_right", [])):
            create_dynamic_button(self._br_container_layout, btn_cfg, "buttons_right", idx)

    def _rebuild_git_labels(self):
        if not hasattr(self, "_git_row"):
            return
        global _git_loop_started
        while self._git_row.count() > 1:
            take = self._git_row.takeAt(1)
            w = take.widget()
            if w:
                w.setParent(None)
                w.deleteLater()
        self._git_labels.clear()
        repos = self._git_repos
        for idx, repo in enumerate(repos):
            lbl = GitIconLabel(repo["label"], repo)
            apply_git_style(lbl, repo)
            lbl.setContentsMargins(2, 0, 2, 0)
            _install_tip_filter(lbl)
            p = repo["path"]
            def _make_click(path, _cfg, _idx, lbl):
                def click(event):
                    mods, btn = event.modifiers(), event.button()
                    if mods & Qt.KeyboardModifier.ShiftModifier and btn == Qt.MouseButton.LeftButton:
                        open_edit_gui(_cfg, "git_repos", _idx)
                        return
                    if btn == Qt.MouseButton.LeftButton:
                        if mods & Qt.KeyboardModifier.ControlModifier:
                            subprocess.Popen(f'explorer "{path}"', shell=True)
                        else:
                            git_sync(path)
                    elif btn == Qt.MouseButton.RightButton:
                        if mods & Qt.KeyboardModifier.ControlModifier:
                            subprocess.Popen(["Start", "pwsh", "-NoExit", "-Command", f"& {{$host.UI.RawUI.WindowTitle='Git Restore' ; cd '{path}' ; git restore . }}"], shell=True)
                        elif load_config().get("git_right_click", "menu") == "lazygit":
                            subprocess.Popen('start pwsh -NoExit -Command "lazygit"', cwd=path, shell=True)
                        else:
                            _show_git_menu(path, lbl)
                return click
            lbl.mousePressEvent = _make_click(p, repo, idx, lbl)
            self._git_row.addWidget(lbl)
            self._git_labels[repo["name"]] = lbl
        if repos and not _git_loop_started:
            _git_loop_started = True
            threading.Thread(target=_git_status_loop, args=(repos, _git_queue), daemon=True).start()
        if hasattr(self, "_apply_git_project_display"):
            self._apply_git_project_display()

    def reload_config(self):
        """Hot-reload mypygui_config.json into the running status bar without restarting."""
        cfg = load_config()
        self._config = cfg
        self._bl_page_size = cfg.get("buttons_left_page_size", 10)
        self._apply_statusbar_style()
        self._apply_geometry()

        sb = cfg.get("static_bindings", {})

        # Uptime / clock label
        if hasattr(self, "uptime_label"):
            self.uptime_label.btn_cfg = sb.get("uptime", {})
            self._apply_uptime_style()
            self._update_clock_tip()

        # Left buttons + pagination + add button
        self._bl_render()
        if hasattr(self, "_add_bt"):
            _apply_static_style(self._add_bt, "add_button")

        # Rclone toggle
        if hasattr(self, "_rclone_toggle"):
            _rc_cfg = sb.get("rclone_toggle", {})
            if _rc_cfg:
                _apply_static_style(self._rclone_toggle, "rclone_toggle")
            else:
                self._rclone_toggle.btn_cfg = {}
                self._rclone_toggle.setStyleSheet("color: white; font-family: 'JetBrainsMono NFP'; font-size: 20pt; font-weight: bold;")
            if cfg.get("rclone_settings", {}).get("enabled", True):
                self._rclone_toggle.show()
                self._trigger_rclone_checks_if_enabled()
            else:
                self._rclone_toggle.hide()

        # Git repos (mutate shared list in-place so background status thread sees updates)
        if hasattr(self, "_git_repos"):
            self._git_repos[:] = cfg.get("git_repos", [])
            self._rebuild_git_labels()
            ind_style = cfg.get("git_indicator_style", "dot")
            for _lbl in self._git_labels.values():
                if hasattr(_lbl, "set_indicator_style"):
                    _lbl.set_indicator_style(ind_style)
            if hasattr(self, "_update_git_mode_button"):
                self._update_git_mode_button(cfg.get("git_right_click", "menu"))

        # Script monitor
        if hasattr(self, "_script_monitor_timer"):
            interval = int(cfg.get("script_monitor_interval", 3))
            self._script_monitor_timer.setInterval(max(1, interval) * 1000)
            self._check_script_status()

        # Static right-side widgets (rebind actions & reapply styles)
        if hasattr(self, "download_lb"):
            _bind_static(self.download_lb, "download", "sniffnet")
        if hasattr(self, "upload_lb"):
            _bind_static(self.upload_lb, "upload", "sniffnet")
        if hasattr(self, "lb_cpu"):
            _bind_static(self.lb_cpu, "cpu", r"C:\@delta\ms1\scripts\process\process_viewer.py")
        if hasattr(self, "lb_ram"):
            _bind_static(self.lb_ram, "ram", "taskmgr")
        if hasattr(self, "lb_duc"):
            _apply_static_style(self.lb_duc, "drive_c")
        if hasattr(self, "lb_dud"):
            _apply_static_style(self.lb_dud, "drive_d")
        if hasattr(self, "_settings_bt"):
            _st_cfg = sb.get("settings", {})
            if _st_cfg:
                _apply_static_style(self._settings_bt, "settings")
            else:
                self._settings_bt.btn_cfg = {}
                self._settings_bt.setStyleSheet(f"color: {CP_DIM}; font-size: 12pt; background: transparent;")

        # Dynamic right buttons
        self._br_render()

        # Refresh system stats & disk speed visibility immediately
        self._update_info()

        # Refresh any open popup bars
        for popup in list(_active_popups):
            try:
                if popup.isVisible():
                    popup.render_items()
            except RuntimeError:
                pass

    def _bl_prev(self):
        if self._bl_offset > 0: self._bl_offset = max(0, self._bl_offset - self._bl_page_size); self._bl_render()
    def _bl_next(self):
        if self._bl_offset + self._bl_page_size < len(load_config().get("buttons_left", [])): self._bl_offset += self._bl_page_size; self._bl_render()

    def _build_git(self, ll):
        self._config = load_config(); repos = self._config.get("git_repos", []); self._git_repos = repos; self._git_labels = {}
        

        # Voice Input integration
        try:
            self._voice_app = VoiceApp()
            self._voice_app.status_btn.show()
            ll.addWidget(self._voice_app.status_btn)
        except Exception as e:
            logging.error(f"Failed to integrate Voice input: {e}")

        helium_toggle = QLabel()
        helium_toggle.setCursor(Qt.CursorShape.PointingHandCursor)
        
        def update_helium_style():
            active = is_incognito_active()
            # Reversed: Red when active, Cyan when inactive
            color = CP_RED if active else CP_CYAN
            text = "\udb81\udd62"
            helium_toggle.setText(text)
            helium_toggle.setStyleSheet(f"color: {color}; font-family: 'JetBrainsMono NFP'; font-size: 18pt; font-weight: bold; margin-left: 2px; margin-right: 1px;")
            helium_toggle.setToolTip(f"Chrome launch mode: {'INCOGNITO' if active else 'NORMAL'}\nLeft Click to toggle\nRight Click to inspect browser settings")
            
        update_helium_style()
        
        def helium_click(event):
            if event.button() == Qt.MouseButton.LeftButton:
                if not toggle_incognito():
                    QMessageBox.warning(self, "Helium Incognito", "Could not change Chrome's registered incognito launch setting. Check that Chrome is installed and try again.")
                update_helium_style()
            elif event.button() == Qt.MouseButton.RightButton:
                script_path = r"C:\@delta\ms1\tools\terminal_link\helium_incognito_setup.py"
                subprocess.Popen([sys.executable, script_path])
                
        helium_toggle.mousePressEvent = helium_click
        ll.addWidget(helium_toggle)

        # Script Monitor Integration
        try:
            self._init_script_monitor(ll)
        except Exception as e:
            logging.error(f"Failed to integrate Script Monitor: {e}")

        git_frame = QFrame(); git_frame.setStyleSheet(f"QFrame {{ border: 1px solid #888888; border-radius: 0px; background: transparent; }} QLabel {{ border: none; }}")
        git_row = QHBoxLayout(git_frame); git_row.setContentsMargins(4, 0, 4, 0); git_row.setSpacing(2); ll.addWidget(git_frame); self._git_row = git_row
        bkup = QLabel("\udb80\udea2")
        bkup.setCursor(Qt.CursorShape.PointingHandCursor)
        git_row.addWidget(bkup)
        self._git_mode_btn = bkup
        def update_git_mode_button(mode=None):
            mode = mode or str(load_config().get("git_right_click", "menu")).lower()
            is_menu = mode != "lazygit"
            bkup.setStyleSheet(f"color: {'#00ff21' if is_menu else CP_CYAN}; font-family: 'JetBrainsMono NFP'; font-size: 18pt; font-weight: bold;")
            bkup.setToolTip(f"Git right-click: {'Context Menu' if is_menu else 'Lazygit'}\nClick to switch mode")
        self._update_git_mode_button = update_git_mode_button
        def toggle_git_mode(event):
            if event.button() == Qt.MouseButton.RightButton:
                menu = QMenu(bkup)
                menu.setStyleSheet("QMenu { font-family: 'Segoe UI'; font-size: 9pt; padding: 3px; } QMenu::item { padding: 5px 14px; }")
                menu.addAction("Manage Git Projects…", manage_git_repos)
                menu.exec(bkup.mapToGlobal(bkup.rect().bottomLeft()))
                return
            if event.button() != Qt.MouseButton.LeftButton:
                return
            cfg = load_config()
            mode = "menu" if str(cfg.get("git_right_click", "menu")).lower() == "lazygit" else "lazygit"
            cfg["git_right_click"] = mode
            save_config(cfg)
            self._config = cfg
            update_git_mode_button(mode)
        bkup.mousePressEvent = toggle_git_mode
        update_git_mode_button()
        self._git_project_changed = set()

        def apply_git_project_display():
            cfg = load_config()
            limit = max(1, int(cfg.get("git_projects_visible", max(1, len(self._git_repos)))))
            changed_first = bool(cfg.get("git_changed_first", False))
            ordered = list(self._git_repos)
            if changed_first:
                ordered.sort(key=lambda repo: repo.get("name") not in self._git_project_changed)
            for idx, repo in enumerate(ordered):
                lbl = self._git_labels.get(repo.get("name"))
                if lbl:
                    git_row.removeWidget(lbl)
                    git_row.insertWidget(idx + 1, lbl)
                    lbl.setVisible(idx < limit)

        self._apply_git_project_display = apply_git_project_display

        def manage_git_repos():
            global _git_loop_started
            dlg = QDialog(self)
            dlg.setWindowTitle("Git Projects")
            dlg.setStyleSheet(f"""
                QDialog {{ background: {CP_BG}; color: {CP_TEXT}; border: none; }}
                QLabel {{ color: {CP_DIM}; font-size: 9pt; }}
                QLineEdit {{ background: #101010; color: {CP_CYAN}; border: 1px solid #454545; padding: 6px 8px; min-height: 22px; selection-background-color: {CP_CYAN}; selection-color: #000; }}
                QLineEdit:focus {{ border: 1px solid {CP_CYAN}; }}
                QPushButton {{ background: #202020; color: {CP_TEXT}; border: 1px solid #4a4a4a; padding: 6px 12px; min-height: 22px; }}
                QPushButton:hover {{ background: #303030; border-color: {CP_CYAN}; }}
                QDialogButtonBox QPushButton {{ min-width: 76px; }}
            """)
            dlg.resize(760, 300)
            root = QVBoxLayout(dlg)
            root.setContentsMargins(16, 16, 16, 12)
            root.setSpacing(10)
            heading = QLabel("Manage the projects shown in the status bar")
            heading.setStyleSheet(f"color: {CP_TEXT}; font-size: 10pt; padding-bottom: 2px;")
            root.addWidget(heading)
            columns = QHBoxLayout()
            columns.setContentsMargins(0, 0, 0, 0)
            columns.addSpacing(28)
            for title, stretch in (("KEY", 1), ("LABEL", 1), ("FOLDER", 3), ("", 0), ("", 0)):
                caption = QLabel(title)
                columns.addWidget(caption, stretch)
            root.addLayout(columns)
            rows = QVBoxLayout()
            rows.setSpacing(8)
            root.addLayout(rows)
            repo_rows = []

            class _RepoDragHandle(QLabel):
                def __init__(self, move_callback, parent=None):
                    super().__init__("⠿", parent)
                    self._move_callback = move_callback
                    self._press_pos = None
                    self.setAlignment(Qt.AlignmentFlag.AlignCenter)
                    self.setFixedWidth(20)
                    self.setCursor(Qt.CursorShape.SizeVerCursor)
                    self.setToolTip("Drag to reorder")
                    self.setStyleSheet(f"color: {CP_DIM}; font-size: 14pt;")

                def mousePressEvent(self, event):
                    if event.button() == Qt.MouseButton.LeftButton:
                        self._press_pos = event.globalPosition().toPoint()
                    super().mousePressEvent(event)

                def mouseMoveEvent(self, event):
                    if self._press_pos is not None and event.buttons() & Qt.MouseButton.LeftButton:
                        pos = event.globalPosition().toPoint()
                        if (pos - self._press_pos).manhattanLength() >= 6:
                            self._move_callback(self, pos)
                    super().mouseMoveEvent(event)

                def mouseReleaseEvent(self, event):
                    self._press_pos = None
                    super().mouseReleaseEvent(event)

            def add_repo_row(repo=None):
                repo = repo or {"name": "", "label": "", "path": ""}
                row = QWidget(dlg)
                layout = QHBoxLayout(row)
                layout.setContentsMargins(0, 0, 0, 0)
                layout.setSpacing(8)
                handle = _RepoDragHandle(None)
                name_edit = QLineEdit(str(repo.get("name", "")))
                name_edit.setPlaceholderText("Project key")
                label_edit = QLineEdit(str(repo.get("label", "")))
                label_edit.setPlaceholderText("Status bar label")
                path_edit = QLineEdit(str(repo.get("path", "")))
                path_edit.setPlaceholderText("Git repository folder")
                browse = QPushButton("…")
                browse.setText("Browse")
                browse.setFixedWidth(76)
                browse.setToolTip("Choose the repository folder")
                browse.clicked.connect(lambda checked=False, edit=path_edit: edit.setText(QFileDialog.getExistingDirectory(dlg, "Select Git project", edit.text())))
                remove = QPushButton("−")
                remove.setText("Remove")
                remove.setFixedWidth(76)
                remove.setToolTip("Remove this project from the status bar")
                remove.clicked.connect(lambda checked=False, r=row: (rows.removeWidget(r), r.deleteLater(), repo_rows.remove(next(item for item in repo_rows if item["row"] is r))))
                layout.addWidget(handle)
                layout.addWidget(name_edit, 1)
                layout.addWidget(label_edit, 1)
                layout.addWidget(path_edit, 3)
                layout.addWidget(browse)
                layout.addWidget(remove)
                rows.addWidget(row)
                entry = {"row": row, "handle": handle, "name": name_edit, "label": label_edit, "path": path_edit}
                repo_rows.append(entry)
                handle._move_callback = lambda h, pos, entry=entry: reorder_repo_row(h, pos, entry)

            def reorder_repo_row(handle, global_pos, entry):
                if entry not in repo_rows:
                    return
                current = repo_rows.index(entry)
                y = dlg.mapFromGlobal(global_pos).y()
                remaining = [item for item in repo_rows if item is not entry]
                target = next((i for i, item in enumerate(remaining) if y < item["row"].geometry().center().y()), len(remaining))
                if target == current:
                    return
                repo_rows.pop(current)
                repo_rows.insert(target, entry)
                rows.removeWidget(entry["row"])
                rows.insertWidget(target, entry["row"])

            for repo in repos:
                add_repo_row(repo)
            add_btn = QPushButton("＋   Add project")
            add_btn.setStyleSheet(f"QPushButton {{ color: {CP_CYAN}; border: 1px dashed #555; background: transparent; }} QPushButton:hover {{ background: #202020; border-color: {CP_CYAN}; }}")
            add_btn.clicked.connect(lambda: add_repo_row())
            root.addWidget(add_btn)
            display_options = QHBoxLayout()
            changed_first_cb = QCheckBox("Show projects with changes first")
            changed_first_cb.setChecked(bool(load_config().get("git_changed_first", False)))
            display_options.addWidget(changed_first_cb)
            display_options.addStretch()
            display_options.addWidget(QLabel("Projects to show"))
            visible_spin = QSpinBox()
            visible_spin.setRange(1, 30)
            visible_spin.setValue(max(1, min(30, int(load_config().get("git_projects_visible", max(1, len(repos)))))))
            visible_spin.setFixedWidth(72)
            display_options.addWidget(visible_spin)
            root.addLayout(display_options)
            buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel)
            buttons.button(QDialogButtonBox.StandardButton.Save).setText("Save")
            buttons.button(QDialogButtonBox.StandardButton.Save).setStyleSheet(f"QPushButton {{ background: {CP_CYAN}; color: #050505; border: 1px solid {CP_CYAN}; font-weight: bold; }} QPushButton:hover {{ background: #64ffff; }}")
            buttons.accepted.connect(dlg.accept)
            buttons.rejected.connect(dlg.reject)
            root.addWidget(buttons)
            if dlg.exec() != QDialog.DialogCode.Accepted:
                return
            updated = []
            for item in repo_rows:
                name, label, path = item["name"].text().strip(), item["label"].text().strip(), item["path"].text().strip()
                if not (name and label and path):
                    continue
                old = next((r for r in repos if r.get("name") == name), {})
                updated.append({**old, "name": name, "label": label, "path": path})
            cfg = load_config()
            cfg["git_repos"] = updated
            cfg["git_changed_first"] = changed_first_cb.isChecked()
            cfg["git_projects_visible"] = visible_spin.value()
            save_config(cfg)
            self._git_repos[:] = updated
            self._rebuild_git_labels()
        bkup.setToolTip("Left-click: switch Git right-click mode\nRight-click: manage Git projects")
        self._rebuild_git_labels()

    def _init_script_monitor(self, ll):
        self._script_monitor_btn = IconLabel("⚡", {
            "font": ["JetBrainsMono NFP", 18, "bold"],
            "svg_content": self._config.get("script_monitor_svg", DEFAULT_SCRIPT_MONITOR_SVG),
            "icon_width": 18,
            "icon_height": 20
        })
        self._script_monitor_btn.setFixedSize(18, 20)
        self._script_monitor_btn.setStyleSheet("margin-left: 1px; margin-right: 5px;")
        self._script_monitor_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        
        def monitor_click(event):
            if event.button() == Qt.MouseButton.LeftButton:
                dlg = ScriptMonitorListDialog(self._config, self)
                dlg.exec()
                self._check_script_status()
            elif event.button() == Qt.MouseButton.RightButton:
                dlg = ScriptMonitorSettingsDialog(self._config, self)
                if dlg.exec():
                    save_config(self._config)
                    interval = int(self._config.get("script_monitor_interval", 3))
                    self._script_monitor_timer.setInterval(interval * 1000)
                    self._check_script_status()
                    
        self._script_monitor_btn.mousePressEvent = monitor_click
        ll.addWidget(self._script_monitor_btn)
        
        self._script_monitor_timer = QTimer(self)
        self._script_monitor_timer.timeout.connect(self._check_script_status)
        interval = int(self._config.get("script_monitor_interval", 3))
        self._script_monitor_timer.start(interval * 1000)
        
        self._script_blink_timer = QTimer(self)
        self._script_blink_timer.setInterval(40)
        self._script_blink_timer.timeout.connect(self._on_script_blink_tick)
        self._script_monitor_tooltip = ""

        self._check_script_status()

    def _on_script_blink_tick(self):
        c1 = QColor(self._config.get("script_monitor_color1", CP_RED))
        c2 = QColor(self._config.get("script_monitor_color2", "#FFAA00"))
        
        t = time.time() % 1.2
        factor = (math.sin((t / 1.2) * 2 * math.pi) + 1.0) / 2.0
        
        r = int(c1.red() + (c2.red() - c1.red()) * factor)
        g = int(c1.green() + (c2.green() - c1.green()) * factor)
        b = int(c1.blue() + (c2.blue() - c1.blue()) * factor)
        
        col = QColor(r, g, b).name()
        self._update_script_monitor_color(col, getattr(self, '_script_monitor_tooltip', ''))

    def _check_script_status(self):
        if not hasattr(self, '_script_monitor_btn') or not self._script_monitor_btn:
            return
            
        items = self._config.get("script_monitor_items", [])
        if not items:
            if hasattr(self, '_script_blink_timer'):
                self._script_blink_timer.stop()
            self._update_script_monitor_color(CP_DIM, "Script Monitor: No scripts configured\nRight-click to add scripts.")
            return

        running_procs = []
        for proc in psutil.process_iter(['name', 'exe', 'cmdline']):
            try:
                name = (proc.info['name'] or "").lower()
                exe = (proc.info['exe'] or "").lower()
                cmdline_list = proc.info['cmdline'] or []
                cmdline = ' '.join(cmdline_list).lower()
                running_procs.append((name, exe, cmdline))
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                pass

        args_config = self._config.get("script_args", {})
        names_config = self._config.get("script_names", {})
        statuses = []
        all_running = True
        for item in items:
            script_target, args = _resolve_script_target_and_args(item, args_config)
            custom_name = (names_config.get(item) or "").strip()
            display = custom_name if custom_name else (f"{script_target} {args}".strip() if args else item)
            is_running = _is_script_running(item, running_procs, args_config)
            if is_running:
                statuses.append(f"[✓] {display}")
            else:
                statuses.append(f"[✗] {display}")
                all_running = False

        status_text = "ALL RUNNING" if all_running else "SOME STOPPED"
        tooltip_lines = [f"Script Monitor: {status_text} ({sum(1 for s in statuses if '[✓]' in s)}/{len(items)})"]
        tooltip_lines.extend(statuses)
        tooltip_lines.append("(Left Click: Control Panel | Right Click: Settings)")
        
        self._script_monitor_tooltip = '\n'.join(tooltip_lines)

        if all_running:
            if hasattr(self, '_script_blink_timer'):
                self._script_blink_timer.stop()
            running_col = self._config.get("script_monitor_color_running", CP_GREEN)
            self._update_script_monitor_color(running_col, self._script_monitor_tooltip)
        else:
            if hasattr(self, '_script_blink_timer') and not self._script_blink_timer.isActive():
                self._script_blink_timer.start(40)
            self._on_script_blink_tick()

    def _update_script_monitor_color(self, color, tooltip_text=""):
        svg_tpl = self._config.get("script_monitor_svg", DEFAULT_SCRIPT_MONITOR_SVG)
        if not svg_tpl:
            svg_tpl = DEFAULT_SCRIPT_MONITOR_SVG
            
        svg_content = svg_tpl
        if "currentColor" in svg_content:
            svg_content = svg_content.replace("currentColor", color)
        else:
            svg_content = re.sub(r'fill="[^"]+"', f'fill="{color}"', svg_content)
            svg_content = re.sub(r'stroke="[^"]+"', f'stroke="{color}"', svg_content)
            
        self._script_monitor_btn.btn_cfg["svg_content"] = svg_content
        self._script_monitor_btn.setToolTip(tooltip_text)
        self._script_monitor_btn.update()
        self._script_monitor_btn.repaint()

    def _toggle_rclone_popup(self):
        if self._rclone_popup and self._rclone_popup.isVisible(): self._rclone_popup.hide(); self._rclone_popup = None; return
        commands, popup = load_config().get("rclone_commands", {}), QFrame(self, Qt.WindowType.Popup | Qt.WindowType.FramelessWindowHint)
        popup.setStyleSheet(f"QFrame {{ background: #1d2027; border: 1px solid {CP_RED}; }} QLabel {{ border: none; background: transparent; }}")
        row = QHBoxLayout(popup); row.setContentsMargins(4, 2, 4, 2); row.setSpacing(4)
        for key, cfg in commands.items():
            if "id" not in cfg: cfg["id"] = key
            lbl = IconLabel(cfg["label"], cfg); _rid = cfg.get("id", cfg.get("label", key))
            cached = rclone_status.get(_rid); color = cached if cached else "white"
            lbl.setStyleSheet(f"color: {color}; font-family: 'JetBrainsMono NFP'; font-size: 16pt; font-weight: bold;")
            def _make_rclone_click(c):
                def click(event):
                    mods = event.modifiers()
                    if mods & Qt.KeyboardModifier.ShiftModifier: open_edit_gui(c, "rclone_commands")
                    elif mods & Qt.KeyboardModifier.ControlModifier:
                        if event.button() == Qt.MouseButton.LeftButton:
                            action = c.get("bindings", {}).get("Control-Button-1", {"type": "run_command", "cmd": c.get("left_click_cmd", "")}).copy()
                            if "cmd" in action: action["cmd"] = action["cmd"].replace("src", f'"{c.get("src", "")}"').replace("dst", f'"{c.get("dst", "")}"')
                            handle_action(action, c, "Control-Button-1")
                        elif event.button() == Qt.MouseButton.RightButton:
                            action = c.get("bindings", {}).get("Control-Button-3", {"type": "run_command", "cmd": c.get("right_click_cmd", "")}).copy()
                            if "cmd" in action: action["cmd"] = action["cmd"].replace("src", f'"{c.get("src", "")}"').replace("dst", f'"{c.get("dst", "")}"')
                            handle_action(action, c, "Control-Button-3")
                    else:
                        try: subprocess.Popen(["powershell", "-NoExit", "-Command", f'edit "{c["log"]}"'], creationflags=subprocess.CREATE_NEW_CONSOLE)
                        except Exception as ex: print(f"Error opening log: {ex}")
                return click
            lbl.mousePressEvent = _make_rclone_click(cfg); row.addWidget(lbl)
        
        popup.adjustSize()
        gpos = self._rclone_toggle.mapToGlobal(self._rclone_toggle.rect().topLeft())
        cx = gpos.x() + self._rclone_toggle.width() // 2 - popup.width() // 2
        
        config = load_config()
        offset = int(config.get("popup_y_offset", 2))
        is_docked = config.get("statusbar", {}).get("docked", False)
        
        if is_docked:
            popup.move(cx, gpos.y() + self._rclone_toggle.height() + offset)
        else:
            popup.move(cx, gpos.y() - popup.height() - offset)
            
        popup.show(); self._rclone_popup = popup

    def _build_right(self):
        rl = self._right_layout
        self._rclone_popup = None; _rc_cfg = load_config().get("static_bindings", {}).get("rclone_toggle", {})
        self._rclone_toggle = IconLabel("\uef2c", _rc_cfg); _apply_static_style(self._rclone_toggle, "rclone_toggle")
        if not _rc_cfg: self._rclone_toggle.setStyleSheet("color: white; font-family: 'JetBrainsMono NFP'; font-size: 20pt; font-weight: bold;")
        self._rclone_toggle.mousePressEvent = lambda e: (self._toggle_rclone_popup() if not e.modifiers() & Qt.KeyboardModifier.ShiftModifier else _open_static_edit("rclone_toggle"))
        rclone_enabled = load_config().get("rclone_settings", {}).get("enabled", True)
        if not rclone_enabled:
            self._rclone_toggle.hide()
        rl.addWidget(self._rclone_toggle); self._build_git(rl)
        
        self.download_lb = IconLabel("", load_config().get("static_bindings", {}).get("download", {})); _bind_static(self.download_lb, "download", "sniffnet"); rl.addWidget(self.download_lb)
        self.upload_lb = IconLabel("", load_config().get("static_bindings", {}).get("upload", {})); _bind_static(self.upload_lb, "upload", "sniffnet"); rl.addWidget(self.upload_lb)
        # ── Network hover popup (shared by upload + download buttons) ──────
        # Removed _attach_net_popup and NetPopup class usage.
        # _attach_net_popup(self.download_lb, "dl")
        # _attach_net_popup(self.upload_lb, "ul")
        self.lb_cpu = IconLabel("", load_config().get("static_bindings", {}).get("cpu", {})); _bind_static(self.lb_cpu, "cpu", r"C:\@delta\ms1\scripts\process\process_viewer.py"); rl.addWidget(self.lb_cpu)
        self.cpu_core_frame = CpuCoreFrame(); rl.addWidget(self.cpu_core_frame)
        self.lb_gpu = GpuGraph(); rl.addWidget(self.lb_gpu)
        self.lb_ram = IconLabel("", load_config().get("static_bindings", {}).get("ram", {})); _bind_static(self.lb_ram, "ram", "taskmgr"); rl.addWidget(self.lb_ram)
        # ── Process hover popups ───────────────────────────────────────────
        self._cpu_popup = ProcessPopup("cpu")
        self._ram_popup = ProcessPopup("ram")
        def _attach_proc_popup(btn, popup):
            _orig_enter = btn.enterEvent
            _orig_leave = btn.leaveEvent
            def _enter(ev):
                popup.schedule_show(btn)
                _orig_enter(ev)
            def _leave(ev):
                popup.cancel_show()
                _orig_leave(ev)
            btn.enterEvent = _enter
            btn.leaveEvent = _leave
        _attach_proc_popup(self.lb_cpu, self._cpu_popup)
        _attach_proc_popup(self.lb_ram, self._ram_popup)
        self.lb_duc = IconLabel("", load_config().get("static_bindings", {}).get("drive_c", {})); _bind_drive(self.lb_duc, "drive_c", 0); rl.addWidget(self.lb_duc)
        self.lb_dud = IconLabel("", load_config().get("static_bindings", {}).get("drive_d", {})); _bind_drive(self.lb_dud, "drive_d", 1); rl.addWidget(self.lb_dud)
        self.disk_speed_lb = QLabel("")
        self.disk_speed_lb.setAlignment(Qt.AlignmentFlag.AlignCenter)
        rl.addWidget(self.disk_speed_lb)
        # ── Disk hover popup (shared by both drive buttons) ────────────────
        self._disk_popup = DiskPopup()
        def _attach_disk_popup(btn):
            _oe, _ol = btn.enterEvent, btn.leaveEvent
            def _enter(ev): self._disk_popup.schedule_show(btn); _oe(ev)
            def _leave(ev): self._disk_popup.cancel_show(); _ol(ev)
            btn.enterEvent = _enter; btn.leaveEvent = _leave
        _attach_disk_popup(self.lb_duc)
        _attach_disk_popup(self.lb_dud)
        _st_cfg = load_config().get("static_bindings", {}).get("settings", {}); settings_bt = IconLabel("⚙", _st_cfg); _apply_static_style(settings_bt, "settings")
        if not _st_cfg: settings_bt.setStyleSheet(f"color: {CP_DIM}; font-size: 12pt; background: transparent;")
        settings_bt.mousePressEvent = lambda e: (self._open_unified_settings() if not e.modifiers() & Qt.KeyboardModifier.ShiftModifier else _open_static_edit("settings")); rl.addWidget(settings_bt); self._settings_bt = settings_bt
        self._br_container = QWidget(); self._br_container_layout = QHBoxLayout(self._br_container); self._br_container_layout.setContentsMargins(0, 0, 0, 0); self._br_container_layout.setSpacing(2); rl.addWidget(self._br_container)
        self._br_render()

    def _apply_uptime_style(self, color=None):
        _uc = load_config().get("static_bindings", {}).get("uptime", {})
        _ufg = color if color else (_uc.get("fg", "") or "#6bc0f8")
        _ufont_list = _uc.get("font", get_default_font())
        self.uptime_label.setStyleSheet(f"color: {_ufg}; font-family: '{_ufont_list[0]}'; font-size: {_ufont_list[1]}pt; font-weight: {_ufont_list[2]};")

    def _show_timer_menu(self):
        if self._timer_active:
            self._timer_active = False; self._countdown_timer.stop()
            self.uptime_label.setText(format_uptime()); self._apply_uptime_style(); return
            
        menu = QMenu(self); menu.setStyleSheet(DIALOG_QSS)
        a1 = menu.addAction("Countdown Alarm"); a2 = menu.addAction("Countdown Shutdown")
        if self._last_timer_type and self._last_timer_mins > 0:
            menu.addSeparator()
            a3 = menu.addAction(f"Rerun Last ({self._last_timer_mins}m {self._last_timer_type})")
        else: a3 = None
        
        menu_height = menu.sizeHint().height()
        gpos = self.uptime_label.mapToGlobal(QPoint(0, 0))
        if gpos.y() < 150:
            menu_y = gpos.y() + self.uptime_label.height()
        else:
            menu_y = gpos.y() - menu_height
        action = menu.exec(QPoint(gpos.x(), menu_y))
        if not action: return
        
        if action == a3:
            self._start_countdown(self._last_timer_type, self._last_timer_mins)
        else:
            dlg = TimerInputDialog(self)
            dlg.adjustSize()
            screen_geo = QApplication.primaryScreen().availableGeometry()
            dlg.move(screen_geo.center().x() - dlg.width() // 2, screen_geo.center().y() - dlg.height() // 2)
            if dlg.exec():
                mins = dlg.value()
                if mins > 0: self._start_countdown("alarm" if action == a1 else "shutdown", mins)

    def _start_countdown(self, ttype, mins):
        self._timer_active = True; self._last_timer_type = ttype; self._last_timer_mins = mins
        self._timer_seconds = int(mins * 60)
        self._countdown_timer.start(1000); self._timer_tick()

    def _timer_tick(self):
        if not self._timer_active: return
        if self._timer_seconds <= 0:
            self._timer_active = False; self._countdown_timer.stop()
            self.uptime_label.setText(format_uptime()); self._apply_uptime_style()
            if self._last_timer_type == "alarm": AlarmNotification().exec()
            else: os.system("shutdown /s /f /t 1")
            return
        m, s = divmod(self._timer_seconds, 60)
        self.uptime_label.setText(f"\udb86\udee1 {m:02}:{s:02}")
        color = CP_YELLOW if self._last_timer_type == "alarm" else CP_RED
        self._apply_uptime_style(color)
        self._timer_seconds -= 1

    def _trigger_rclone_checks_if_enabled(self):
        global _rclone_checks_started
        rclone_cfg = self._config.get("rclone_settings", {})
        if rclone_cfg.get("enabled", True) and not _rclone_checks_started:
            _rclone_checks_started = True
            commands = self._config.get("rclone_commands", {})
            if rclone_cfg.get("simultaneous", True):
                for key, cfg in commands.items():
                    if "id" not in cfg: cfg["id"] = key
                    check_and_update_rclone(cfg, self._rclone_toggle)
            else:
                def _seq(rem):
                    if not rem: return
                    k, c = rem[0]
                    if "id" not in c: c["id"] = k
                    check_and_update_rclone(c, self._rclone_toggle); QTimer.singleShot(100, lambda: _seq(rem[1:]))
                _seq(list(commands.items()))

    def _start_timers(self):
        self._uptime_timer = QTimer(self); self._uptime_timer.timeout.connect(self._update_uptime); self._uptime_timer.start(1000)
        self._info_timer = QTimer(self); self._info_timer.timeout.connect(self._update_info); self._info_timer.start(1000)
        self._core_timer = QTimer(self); self._core_timer.timeout.connect(self._update_cores); self._core_timer.start(1000)
        self._git_timer = QTimer(self); self._git_timer.timeout.connect(self._drain_git_queue); self._git_timer.start(1000)
        self._komorebi_timer = QTimer(self); self._komorebi_timer.timeout.connect(self._drain_komorebi_queue); self._komorebi_timer.start(100)
        self._clock_tip_timer = QTimer(self); self._clock_tip_timer.timeout.connect(self._update_clock_tip); self._clock_tip_timer.start(1000)
        threading.Thread(target=_komorebi_status_loop, args=(_komorebi_queue,), daemon=True).start()
        threading.Thread(target=_komorebi_event_listener, daemon=True).start()
        self._trigger_rclone_checks_if_enabled()
        self._update_clock_tip()  # seed tip immediately on startup

    def _update_uptime(self):
        if not self._timer_active: self.uptime_label.setText(format_uptime())

    def _update_clock_tip(self):
        """Regenerate the dual clock tooltip using current clock_settings from config."""
        from datetime import timezone, timedelta
        cs = load_config().get("clock_settings", {})
        ov = self._clock_overrides
        bd_offset  = ov.get("bd_offset",  cs.get("bd_offset",  6))
        ca_offset  = ov.get("ca_offset",  cs.get("ca_offset", -4))
        bd_label   = ov.get("bd_label",   cs.get("bd_label",  "BANGLADESH"))
        ca_label   = ov.get("ca_label",   cs.get("ca_label",  "CANADA"))
        fmt24      = ov.get("format",     cs.get("format",    "12h")) == "24h"
        swap       = ov.get("swap",       cs.get("swap",      False))
        # Apply scroll-wheel hour shift to both clocks (no clamp — wrap is fine for display)
        bd_offset  = bd_offset + self._clock_hour_scroll
        ca_offset  = ca_offset + self._clock_hour_scroll

        now_utc = datetime.utcnow().replace(tzinfo=timezone.utc)
        t1 = now_utc.astimezone(timezone(timedelta(hours=bd_offset)))
        t2 = now_utc.astimezone(timezone(timedelta(hours=ca_offset)))

        def _tz_str(offset):
            sign = "+" if offset >= 0 else "−"
            return f"UTC{sign}{abs(offset)}"

        def _clock_block(label, time_obj, accent, offset):
            hh24 = time_obj.hour
            if fmt24:
                hh = f"{hh24:02d}"
                ampm_span = ""
            else:
                hh = f"{(hh24 % 12) or 12:02d}"
                ampm = "AM" if hh24 < 12 else "PM"
                ampm_color = "#a08020" if accent == "#FCEE0A" else "#009aaa"
                ampm_span = f'<span style="color:{ampm_color}; font-size:8pt; font-weight:bold; vertical-align:middle; margin-left:4px;">{ampm}</span>'
            mm = time_obj.strftime("%M")
            ss = time_obj.strftime("%S")
            date_str = time_obj.strftime("%a %d %b %Y")
            dstyle = (
                f"display:inline-block; font-family:'JetBrainsMono NFP','Consolas',monospace; "
                f"font-size:22pt; font-weight:bold; color:{accent}; letter-spacing:2px;"
            )
            sep_color  = "#907010" if accent == "#FCEE0A" else "#007888"
            tz_color   = "#706010" if accent == "#FCEE0A" else "#006070"
            sep        = f'<span style="color:{sep_color}; font-size:20pt; font-weight:bold; margin:0 1px;">:</span>'
            date_span  = f'<span style="color:#888888; font-size:8pt;">{date_str}</span>'
            tz_span    = f'<span style="color:{tz_color}; font-size:7.5pt;">{_tz_str(offset)}</span>'
            header = (
                f'<div style="margin-bottom:2px;">'
                f'<span style="color:{accent}; font-size:9pt; font-weight:bold; letter-spacing:1px;">{label}</span>'
                f'<span style="margin-left:6px;">&nbsp;{tz_span}</span>'
                f'</div>'
            )
            digits = (
                f'<div style="margin-bottom:2px;">'
                f'<span style="{dstyle}">{hh}</span>{sep}'
                f'<span style="{dstyle}">{mm}</span>{sep}'
                f'<span style="{dstyle}">{ss}</span>{ampm_span}'
                f'</div>'
            )
            return (
                f'<div style="background:#111; border:1px solid {accent}44; border-radius:4px; '
                f'padding:8px 12px;">'
                f'{header}{digits}'
                f'<div style="margin-top:4px;">{date_span}</div>'
                f'</div>'
            )

        blk1 = _clock_block(bd_label, t1, "#FCEE0A", bd_offset)
        blk2 = _clock_block(ca_label, t2, "#00F0FF", ca_offset)
        if swap:
            blk1, blk2 = blk2, blk1
        self.uptime_label._tip_text = (
            f'<div style="min-width:220px;">{blk1}'
            f'<table><tr><td height="6"></td></tr></table>'
            f'{blk2}</div>'
        )

    def _update_info(self):
        cpu, ram = get_cpu_ram_info(); gpu = get_gpu_usage(); dc, dd = get_disk_info(); up, down = get_net_speed()
        disk_read, disk_write = get_disk_io_speed()
        self.lb_cpu.setText(f"{cpu}%"); self.lb_ram.setText(f"{ram}%"); self.lb_gpu.update_usage(gpu)
        self.upload_lb.setText(f" ▲ {up} "); self.download_lb.setText(f" ▼ {down} ")
        
        drives = get_active_drives()
        num_drives = len(drives)
        
        if num_drives >= 1:
            self.lb_duc.setText(f"\uf0a0  {dc}%")
            self.lb_duc.setToolTip(f"Drive {drives[0]} ({dc}%)")
            self.lb_duc.show()
        else:
            self.lb_duc.hide()
            
        if num_drives >= 2:
            self.lb_dud.setText(f"\uf0a0  {dd}%")
            self.lb_dud.setToolTip(f"Drive {drives[1]} ({dd}%)")
            self.lb_dud.show()
        else:
            self.lb_dud.hide()
            
        cpu_f, ram_f, dc_f, dd_f, up_f, dn_f = float(cpu), float(ram), float(dc), float(dd), float(up), float(down)
        self.lb_cpu.setStyleSheet(f"color: {'black' if cpu_f > 80 else '#1b8af1'}; background: {'#14bcff' if cpu_f > 80 else CP_BG}; font-family: 'JetBrainsMono NFP'; font-size: 10pt; font-weight: bold; border: 1px solid #1b8af1;")
        self.lb_ram.setStyleSheet(f"color: {'black' if ram_f > 80 else '#f08d0c'}; background: {'#ff934b' if ram_f > 80 else CP_BG}; font-family: 'JetBrainsMono NFP'; font-size: 10pt; font-weight: bold; border: 1px solid #f08d0c;")
        self.lb_duc.setStyleSheet(f"color: white; background: {'#f12c2f' if dc_f > 90 else '#044568'}; font-family: 'JetBrainsMono NFP'; font-size: 10pt; font-weight: bold; border: 1px solid #1b8af1;")
        self.lb_dud.setStyleSheet(f"color: white; background: {'#f12c2f' if dd_f > 90 else '#044568'}; font-family: 'JetBrainsMono NFP'; font-size: 10pt; font-weight: bold; border: 1px solid #1b8af1;")
        def _ns(v): return f"color: {'black' if v>=0.1 else 'white'}; background: {'#32AB32' if v>=1.0 else ('#67D567' if v>=0.5 else ('#A8E4A8' if v>=0.1 else 'black'))};"
        base = "font-family: 'JetBrainsMono NFP'; font-size: 10pt; font-weight: bold;"
        self.upload_lb.setStyleSheet(_ns(up_f) + base); self.download_lb.setStyleSheet(_ns(dn_f) + base)
        self.disk_speed_lb.setText(f"{disk_write:04.1f} MB/s")
        if disk_write >= 10.0:
            disk_speed_style = "color: white; background: #F00000; font-weight: 900;"
        elif disk_write >= 5.0:
            disk_speed_style = "color: white; background: #E34226;"
        elif disk_write >= 1.0:
            disk_speed_style = "color: white; background: #A8550A;"
        else:
            disk_speed_style = f"color: {CP_DIM}; background: {CP_BG};"
        self.disk_speed_lb.setStyleSheet(disk_speed_style + base + " padding: 0 7px;")
        self.disk_speed_lb.setToolTip("Disk write speed")
        self.disk_speed_lb.setVisible(bool(self._config.get("show_disk_io_speed", False)))

    def _update_cores(self): self.cpu_core_frame.update_usages(psutil.cpu_percent(percpu=True))
    def _drain_komorebi_queue(self):
        # Drain all pending snapshots but apply the one with the newest
        # timestamp, so a stale snapshot (event vs poll vs one-shot refresh)
        # can never land on screen after a fresher one — even when several are
        # queued during a rapid-click burst.
        items = []
        while True:
            try:
                items.append(_komorebi_queue.get_nowait())
            except Empty:
                break
        if items:
            item = max(items, key=lambda it: it.get("t", 0.0))
            if hasattr(self, "komorebi_widget"):
                self.komorebi_widget.apply_state(item)
            if hasattr(self, "komorebi_apps"):
                self.komorebi_apps.apply_state(item)

    def _drain_git_queue(self):
        try:
            while True:
                item = _git_queue.get_nowait()
                name = item.get("name")
                if name in self._git_labels:
                    if item.get("has_changes"):
                        self._git_project_changed.add(name)
                    else:
                        self._git_project_changed.discard(name)
                    lbl = self._git_labels[name]
                    lbl.setText(item.get("text", lbl.text()))
                    lbl._tip_text = item.get("tooltip", "")
                    lbl.set_indicator_style(item.get("indicator_style") or getattr(lbl, "_indicator_style", "dot"))
                    lbl.set_branch_color(branch_color(item.get("branch", "")))
                    font = get_default_font()
                    lbl.setStyleSheet(f"color: {item.get('color')}; font-family: '{font[0]}'; font-size: {font[1]}pt; font-weight: {font[2]};")
        except Empty: pass
        if hasattr(self, "_apply_git_project_display"):
            self._apply_git_project_display()

from pathlib import Path
import speech_recognition as sr
from pynput import keyboard as pynput_keyboard
import webbrowser
from PyQt6.QtCore import Qt, pyqtSignal, QThread, QEvent, QTimer
from PyQt6.QtWidgets import (QMainWindow, QWidget, QHBoxLayout, QPushButton, QVBoxLayout,
                             QSizePolicy, QComboBox, QCheckBox, QMessageBox, QDialog,
                             QSpinBox, QFormLayout, QDialogButtonBox, QLineEdit,
                             QGridLayout, QGroupBox, QTabWidget)









import concurrent.futures

def recognize_cloud_auto(recognizer, audio_data, target_lang=None):
    """
    Sends audio to Google Cloud for both English ('en-US') and Bengali ('bn-BD') concurrently
    if target_lang is 'auto' or not specified, otherwise uses the specified language.
    """
    if target_lang and target_lang not in ("auto", "AUTO"):
        return recognizer.recognize_google(audio_data, language=target_lang)

    def _query(lang_code):
        try:
            res = recognizer.recognize_google(audio_data, language=lang_code, show_all=True)
            if not res or not isinstance(res, dict) or 'alternative' not in res or not res['alternative']:
                return None
            alt = res['alternative'][0]
            confidence = alt.get('confidence', 0.8)
            text = alt.get('transcript', '').strip()
            if not text:
                return None
            return {"lang": lang_code, "text": text, "confidence": confidence}
        except Exception:
            return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        f_en = executor.submit(_query, 'en-US')
        f_bn = executor.submit(_query, 'bn-BD')
        res_en = f_en.result()
        res_bn = f_bn.result()

    if res_en and not res_bn:
        return res_en["text"]
    if res_bn and not res_en:
        return res_bn["text"]
    if not res_en and not res_bn:
        return recognizer.recognize_google(audio_data, language='en-US')

    # Both returned results:
    conf_en = res_en.get("confidence", 0.0)
    conf_bn = res_bn.get("confidence", 0.0)

    # Google Speech API often assigns default/high confidence to phonetic Bengali transliterations
    # of English phrases (e.g. "What's up bro" -> "হোয়াটস আপ ব্রো").
    # If English confidence is substantial (>= 0.7) or higher, prefer English.
    if conf_en > conf_bn:
        return res_en["text"]
    if conf_bn > conf_en + 0.15:
        return res_bn["text"]
    
    # When close or equal confidence, default to English unless Bengali has significantly higher confidence
    return res_en["text"]

def paste_text(text, preserve_clipboard=False):
    try:
        import pyperclip
        previous_clipboard = pyperclip.paste() if preserve_clipboard else None
        pyperclip.copy(text)
        import time; time.sleep(0.05)
        from pynput.keyboard import Controller, Key
        keyboard = Controller()
        with keyboard.pressed(Key.ctrl):
            keyboard.press('v')
            keyboard.release('v')
        if preserve_clipboard and previous_clipboard is not None:
            time.sleep(0.05)
            pyperclip.copy(previous_clipboard)
    except Exception as e:
        logging.error(f"paste_text error: {e}")


class TranscriptionDialog(QDialog):
    """Independent editable transcription window for one language — redesigned UI."""
    closed = pyqtSignal()

    def __init__(self, language, text, error, action_callback, parent=None):
        super().__init__(parent)
        self.language = language
        self._drag_pos = None
        self.setWindowTitle(f"{language} Transcription")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint |
            Qt.WindowType.WindowStaysOnTopHint |
            Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, False)

        # Accent colour: cyan for English, green for Bengali/other
        is_bn = "বাংলা" in language or "bn" in language.lower()
        accent = CP_GREEN if is_bn else CP_CYAN
        accent_dim = "#006644" if is_bn else "#004d55"
        lang_label_text = language
        editor_font_family = "'Vrinda', 'Nirmala UI', sans-serif" if is_bn else "'JetBrainsMono NFP', 'Consolas', sans-serif"
        measure_font_family = "Vrinda" if is_bn else "JetBrainsMono NFP"

        self.setStyleSheet(f"""
            QDialog {{
                background-color: #0d0d0d;
                border: 1px solid {accent};
            }}
            QLabel#header_lang {{
                color: {accent};
                font-family: 'JetBrainsMono NFP', 'Consolas', 'Segoe UI', sans-serif;
                font-size: 9pt;
                font-weight: bold;
                letter-spacing: 1px;
            }}
            QLabel#header_icon {{
                color: {CP_TEXT};
                font-size: 10pt;
            }}
            QPlainTextEdit {{
                background: #161616;
                color: {CP_TEXT};
                border: 1px solid #2a2a2a;
                border-left: 2px solid {accent};
                padding: 8px 10px;
                font-family: {editor_font_family};
                font-size: 10pt;
                selection-background-color: {accent_dim};
                selection-color: white;
            }}
            QPlainTextEdit QScrollBar:vertical {{
                background: #111111;
                width: 6px;
                margin: 0px;
                border: none;
                border-radius: 3px;
            }}
            QPlainTextEdit QScrollBar::handle:vertical {{
                background: {accent};
                min-height: 20px;
                border-radius: 3px;
            }}
            QPlainTextEdit QScrollBar::handle:vertical:hover {{
                background: white;
            }}
            QPlainTextEdit QScrollBar::add-line:vertical,
            QPlainTextEdit QScrollBar::sub-line:vertical {{
                height: 0px;
            }}
            QPlainTextEdit QScrollBar::add-page:vertical,
            QPlainTextEdit QScrollBar::sub-page:vertical {{
                background: none;
            }}
            QPushButton#close_btn {{
                background: transparent;
                color: #555555;
                border: none;
                font-size: 10pt;
                padding: 0px;
            }}
            QPushButton#close_btn:hover {{
                color: {CP_RED};
            }}
            QPushButton#action_btn {{
                background: #181818;
                color: #aaaaaa;
                border: 1px solid #2e2e2e;
                border-radius: 3px;
                padding: 0px;
            }}
            QPushButton#action_btn:hover {{
                background: {accent_dim};
                border-color: {accent};
                color: {accent};
            }}
            QPushButton#action_btn:pressed {{
                background: {accent};
                color: #000000;
            }}
        """)

        # ── Outer layout (no margin — border IS the chrome) ──────────────────
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        # ── Accent top stripe ─────────────────────────────────────────────────
        stripe = QWidget()
        stripe.setFixedHeight(3)
        stripe.setStyleSheet(f"background: {accent}; border: none;")
        outer.addWidget(stripe)

        # ── Header row ────────────────────────────────────────────────────────
        header_widget = QWidget()
        header_widget.setStyleSheet("background: #111111; border: none;")
        header_row = QHBoxLayout(header_widget)
        header_row.setContentsMargins(10, 5, 8, 5)
        header_row.setSpacing(6)

        lang_lbl = QLabel(lang_label_text.upper())
        lang_lbl.setObjectName("header_lang")
        header_row.addWidget(lang_lbl)
        header_row.addStretch()

        close_btn = QPushButton("✕")
        close_btn.setObjectName("close_btn")
        close_btn.setFixedSize(22, 22)
        close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        close_btn.clicked.connect(self.close)
        header_row.addWidget(close_btn)

        outer.addWidget(header_widget)

        # ── Divider ───────────────────────────────────────────────────────────
        divider = QWidget()
        divider.setFixedHeight(1)
        divider.setStyleSheet(f"background: #1e1e1e; border: none;")
        outer.addWidget(divider)

        # ── Text editor ───────────────────────────────────────────────────────
        body = QWidget()
        body.setStyleSheet("background: #0d0d0d; border: none;")
        body_layout = QVBoxLayout(body)
        body_layout.setContentsMargins(10, 10, 10, 6)
        body_layout.setSpacing(0)

        editor = QPlainTextEdit(text or (f"⚠  {error}" if error else ""))
        editor.setFixedWidth(360)
        editor.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)
        editor.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        editor.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)

        # Fit height to content using QTextDocument with the correct font.
        # We must use a font that matches the stylesheet (10pt Consolas/Segoe UI)
        # and measure at the actual available text width, then add generous padding
        # so neither English nor Bengali gets cut off.
        content = editor.toPlainText()
        measure_font = QFont(measure_font_family, 10)
        measure_doc = QTextDocument()
        measure_doc.setDefaultFont(measure_font)
        measure_doc.setPlainText(content)
        # Available text width: 360 (fixed editor width) - 20 (padding 10+10) - 2 (border) - 10 (safety)
        measure_doc.setTextWidth(328)
        doc_h = measure_doc.documentLayout().documentSize().height()
        # QTextDocument already measures the wrapped lines with this language's
        # font. Add only the editor's vertical padding and border.
        height = max(40, min(600, int(doc_h) + 20))
        editor.setFixedHeight(height)
        self.editor = editor
        body_layout.addWidget(editor)
        outer.addWidget(body)

        # ── Action buttons row ────────────────────────────────────────────────
        footer = QWidget()
        footer.setStyleSheet("background: #0d0d0d; border: none;")
        footer_layout = QHBoxLayout(footer)
        footer_layout.setContentsMargins(10, 4, 10, 10)
        footer_layout.setSpacing(6)

        action_icons = {
            "search": '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m15.5 15.5 4.2 4.2"/>',
            "clipboard": '<rect x="6" y="4.5" width="12" height="16" rx="1.5"/><path d="M9 4.5v-2h6v2M9 9h6M9 12h6M9 15h4"/>',
            "gg": '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="m7.5 9 3 3-3 3M13 15h4"/>',
        }
        for mode, label, tip in (
            ("search",    "Search", "Google search"),
            ("clipboard", "Paste",  "Copy/paste to active window"),
            ("gg",        "GG",     "Run GG"),
        ):
            svg = (
                f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" '
                f'viewBox="0 0 24 24" fill="none" stroke="{accent}" stroke-width="1.8" '
                f'stroke-linecap="round" stroke-linejoin="round">{action_icons[mode]}</svg>'
            )
            icon_pixmap = QPixmap(24, 24)
            icon_pixmap.fill(Qt.GlobalColor.transparent)
            painter = QPainter(icon_pixmap)
            renderer = QSvgRenderer(QByteArray(svg.encode("utf-8")))
            if renderer.isValid():
                renderer.render(painter)
            painter.end()
            btn = QPushButton()
            btn.setObjectName("action_btn")
            btn.setFixedSize(34, 30)
            btn.setIcon(QIcon(icon_pixmap))
            btn.setIconSize(QSize(18, 18))
            btn.setAccessibleName(label)
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setToolTip(tip)
            btn.clicked.connect(
                lambda checked=False, m=mode: action_callback(m, self.editor.toPlainText())
            )
            footer_layout.addWidget(btn)

        footer_layout.addStretch()
        outer.addWidget(footer)

        self.adjustSize()
        # Drag support for frameless window
        header_widget.mousePressEvent   = self._hdr_press
        header_widget.mouseMoveEvent    = self._hdr_move
        header_widget.mouseReleaseEvent = self._hdr_release

    def _hdr_press(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()

    def _hdr_move(self, event):
        if self._drag_pos is not None and event.buttons() == Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)

    def _hdr_release(self, event):
        self._drag_pos = None

    def closeEvent(self, event):
        super().closeEvent(event)
        QTimer.singleShot(0, self.closed.emit)


class LanguageChoiceDialog(QDialog):
    """
    Sleek, centered popup to choose transcription language (EN / BN) with keyboard shortcuts.
    """
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Select Language")
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.WindowStaysOnTopHint | Qt.WindowType.Tool)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, False)
        self.selected_lang = "en-US"
        self._init_ui()

    def _init_ui(self):
        self.setStyleSheet(f"""
            QDialog {{
                background-color: {CP_BG};
                border: 2px solid {CP_CYAN};
                border-radius: 0px;
            }}
            QLabel {{
                color: {CP_TEXT};
                font-family: 'JetBrainsMono NFP', 'Consolas', sans-serif;
                font-size: 11pt;
                font-weight: bold;
            }}
            QPushButton {{
                background-color: {CP_PANEL};
                border: 1px solid {CP_DIM};
                border-radius: 0px;
                color: white;
                font-family: 'JetBrainsMono NFP', 'Consolas', sans-serif;
                font-size: 10pt;
                font-weight: bold;
                padding: 8px 16px;
                min-width: 90px;
            }}
            QPushButton#btn_en {{
                background-color: {CP_RED};
                border: 1px solid {CP_RED};
                color: white;
            }}
            QPushButton#btn_en:hover, QPushButton#btn_en:focus {{
                background-color: #ff5555;
                border: 1px solid #ff5555;
                color: white;
            }}
            QPushButton#btn_bn {{
                background-color: {CP_GREEN};
                border: 1px solid {CP_GREEN};
                color: black;
            }}
            QPushButton#btn_bn:hover, QPushButton#btn_bn:focus {{
                background-color: #55ff55;
                border: 1px solid #55ff55;
                color: black;
            }}
            QPushButton#btn_cancel:hover, QPushButton#btn_cancel:focus {{
                background-color: {CP_DIM};
                border: 1px solid {CP_YELLOW};
                color: {CP_YELLOW};
            }}
        """)
        vbox = QVBoxLayout(self)
        vbox.setContentsMargins(18, 14, 18, 14)
        vbox.setSpacing(12)

        lbl = QLabel("🎙️ Transcribe Language", self)
        lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        vbox.addWidget(lbl)

        btn_row = QHBoxLayout()
        btn_row.setSpacing(10)

        self.btn_en = QPushButton("ENGLISH", self)
        self.btn_en.setObjectName("btn_en")
        self.btn_en.clicked.connect(lambda: self._choose("en-US"))
        btn_row.addWidget(self.btn_en)

        self.btn_bn = QPushButton("বাংলা", self)
        self.btn_bn.setObjectName("btn_bn")
        self.btn_bn.clicked.connect(lambda: self._choose("bn-BD"))
        btn_row.addWidget(self.btn_bn)

        self.btn_cancel = QPushButton("✕ Cancel", self)
        self.btn_cancel.setObjectName("btn_cancel")
        self.btn_cancel.clicked.connect(self.reject)
        btn_row.addWidget(self.btn_cancel)

        vbox.addLayout(btn_row)
        self.adjustSize()
        self._center_on_screen()

    def _center_on_screen(self):
        screen = QApplication.primaryScreen().geometry()
        x = (screen.width() - self.width()) // 2
        y = (screen.height() - self.height()) // 2
        self.move(x, y)

    def _choose(self, lang):
        self.selected_lang = lang
        self.accept()

    def keyPressEvent(self, event):
        k = event.key()
        if k == Qt.Key.Key_E:
            self._choose("en-US")
        elif k == Qt.Key.Key_B:
            self._choose("bn-BD")
        elif k == Qt.Key.Key_Escape:
            self.reject()
        else:
            super().keyPressEvent(event)


class VoiceThread(QThread):
    result = pyqtSignal(str)
    error  = pyqtSignal(str)
    audio_ready = pyqtSignal(object) # emits (audio_data, recognizer)

    def __init__(self, lang, phrase_time_limit):
        super().__init__()
        self.lang = lang
        self.phrase_time_limit = phrase_time_limit
        self.running = False

    def run(self):
        try:
            import speech_recognition as sr
            recognizer = sr.Recognizer()
            with sr.Microphone() as source:
                self.running = True
                audio = recognizer.listen(source, timeout=5, phrase_time_limit=self.phrase_time_limit)
                self.running = False
                self.audio_ready.emit((audio, recognizer))
        except Exception as e:
            self.running = False
            self.error.emit(str(e))

    def stop(self):
        self.running = False


class SpaceStopThread(QThread):
    result = pyqtSignal(str)
    error  = pyqtSignal(str)
    audio_ready = pyqtSignal(object) # emits (audio_data, recognizer)

    def __init__(self, lang_getter):
        super().__init__()
        self.lang_getter = lang_getter
        self.running = False
        self._stop = False

    def run(self):
        stream = None
        audio_interface = None
        try:
            import speech_recognition as sr
            import io, wave, pyaudio
            CHUNK, FORMAT, CHANNELS, RATE = 1024, pyaudio.paInt16, 1, 16000
            audio_interface = pyaudio.PyAudio()
            stream = audio_interface.open(
                format=FORMAT,
                channels=CHANNELS,
                rate=RATE,
                input=True,
                frames_per_buffer=CHUNK,
            )
            self.running = True
            current_frames = []
            while not self._stop:
                chunk = stream.read(CHUNK, exception_on_overflow=False)
                current_frames.append(chunk)
            if stream.is_active():
                stream.stop_stream()
            sample_width = audio_interface.get_sample_size(FORMAT)
            self.running = False
            recognizer = sr.Recognizer()
            if current_frames:
                raw_bytes = b''.join(current_frames)
                audio_data = sr.AudioData(raw_bytes, RATE, sample_width)
                self.audio_ready.emit((audio_data, recognizer))
        except Exception as e:
            self.running = False
            self.error.emit(str(e))
        finally:
            try:
                if stream is not None:
                    stream.close()
            except Exception:
                pass
            try:
                if audio_interface is not None:
                    audio_interface.terminate()
            except Exception:
                pass

    def stop(self):
        self._stop = True


class ContinuousThread(QThread):
    result = pyqtSignal(str)
    error  = pyqtSignal(str)

    def __init__(self, lang_getter, phrase_time_limit):
        super().__init__()
        self.lang_getter = lang_getter
        self.phrase_time_limit = phrase_time_limit
        self._stop = False

    def run(self):
        import speech_recognition as sr
        recognizer = sr.Recognizer()
        while not self._stop:
            try:
                with sr.Microphone() as source:
                    audio = recognizer.listen(source, timeout=1, phrase_time_limit=self.phrase_time_limit)
                if self._stop:
                    break
                text = recognize_cloud_auto(recognizer, audio, self.lang_getter())
                if text:
                    self.result.emit(text)
            except sr.WaitTimeoutError:
                continue
            except Exception as e:
                if not self._stop:
                    self.error.emit(str(e))
                break

    def stop(self):
        self._stop = True


DEFAULT_VOICE_STATUS_SVG = '''<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"><path fill-rule="evenodd" clip-rule="evenodd" d="M14.5 10.5V5.5C14.5 4.11929 13.3807 3 12 3C10.6193 3 9.5 4.11929 9.5 5.5V10.5C9.5 11.8807 10.6193 13 12 13C13.3807 13 14.5 11.8807 14.5 10.5ZM12 1C9.51472 1 7.5 3.01472 7.5 5.5V10.5C7.5 12.9853 9.51472 15 12 15C14.4853 15 16.5 12.9853 16.5 10.5V5.5C16.5 3.01472 14.4853 1 12 1Z" fill="currentColor"/><path d="M12 17C5.49999 17 5.99999 12 5.99999 12C5.99999 12 6.00001 11 5.00001 11C4.00001 11 3.99999 12 3.99999 12C3.99999 12 3.54013 18.4382 11 18.9657V22C11 22.5523 11.4477 23 12 23C12.5523 23 13 22.5523 13 22V18.9657C20.4599 18.4382 20 12 20 12C20 12 20 11 19 11C18 11 18 12 18 12C18 12 18.5 17 12 17Z" fill="currentColor"/></g></svg>'''


class GeminiLiveWorker(QThread):
    status = pyqtSignal(str)
    transcript = pyqtSignal(str, str, bool)
    error = pyqtSignal(str)

    def __init__(self, api_key, model, parent=None):
        super().__init__(parent)
        self.api_key, self.model = api_key, model
        self._stop_event = threading.Event()
        self._text_queue = Queue()

    def stop(self):
        self._stop_event.set()
        self._text_queue.put(None)

    def send_text(self, text):
        self._text_queue.put(text)

    def run(self):
        import asyncio
        try:
            asyncio.run(self._run_session())
        except Exception as exc:
            self.error.emit(str(exc))

    async def _run_session(self):
        from google import genai
        import pyaudio
        from google.genai import types
        client = genai.Client(api_key=self.api_key, http_options={"api_version": "v1beta"})
        audio = pyaudio.PyAudio()
        stream_in = stream_out = None
        self.status.emit("Connecting to Gemini Live…")
        try:
            stream_in = audio.open(format=pyaudio.paInt16, channels=1, rate=16000, input=True, frames_per_buffer=1024)
            stream_out = audio.open(format=pyaudio.paInt16, channels=1, rate=24000, output=True, frames_per_buffer=2048)
            config = {
                "response_modalities": ["AUDIO"],
                "input_audio_transcription": {},
                "output_audio_transcription": {},
                "system_instruction": "You are a helpful voice assistant. Understand and respond naturally in the language the user speaks, including English and Bangla. Keep replies concise.",
            }
            async with client.aio.live.connect(model=self.model, config=config) as session:
                self.status.emit("Connected · Listening")
                async def send_audio():
                    while not self._stop_event.is_set():
                        data = await asyncio.to_thread(stream_in.read, 1024, False)
                        await session.send_realtime_input(audio=types.Blob(data=data, mime_type="audio/pcm;rate=16000"))
                async def send_text():
                    while not self._stop_event.is_set():
                        try:
                            text = await asyncio.to_thread(self._text_queue.get, True, 0.1)
                        except Exception:
                            continue
                        if text is None: break
                        await session.send_realtime_input(text=text)
                async def receive():
                    async for response in session.receive():
                        content = response.server_content
                        if not content: continue
                        if content.input_transcription and content.input_transcription.text:
                            self.transcript.emit("You", content.input_transcription.text, True)
                        if content.output_transcription and content.output_transcription.text:
                            self.transcript.emit("Gemini", content.output_transcription.text, False)
                        if content.model_turn:
                            for part in content.model_turn.parts:
                                if part.inline_data and part.inline_data.data:
                                    await asyncio.to_thread(stream_out.write, part.inline_data.data)
                        if self._stop_event.is_set(): break
                tasks = [asyncio.create_task(send_audio()), asyncio.create_task(send_text()), asyncio.create_task(receive())]
                done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
                for task in pending: task.cancel()
                await asyncio.gather(*pending, return_exceptions=True)
                for task in done: task.result()
        finally:
            self.status.emit("Disconnected")
            if stream_in:
                stream_in.stop_stream(); stream_in.close()
            if stream_out:
                stream_out.stop_stream(); stream_out.close()
            audio.terminate()
            client.close()


class GeminiLiveWindow(QDialog):
    """Native PyQt conversation window connected to Gemini Live."""
    def __init__(self, api_key, model, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Gemini Live")
        self.setMinimumWidth(480); self.resize(540, 500)
        self.setStyleSheet("""
            QDialog { background:#101512; color:#edf5ef; }
            QLabel#header { background:#151b17; border-bottom:1px solid #29342e; padding:14px 16px; color:#e8f2eb; font-weight:600; }
            QScrollArea { border:0; background:#101512; }
            QLabel#bubble { background:#171e19; border:1px solid #29352e; border-radius:12px; padding:10px 12px; color:#e5eee8; }
            QLabel#hint { color:#89958c; padding:8px; }
            QLineEdit { background:#121814; border:1px solid #2c3831; border-radius:8px; padding:10px; color:#edf5ef; }
            QPushButton { background:#27ee85; color:#082012; border:0; border-radius:18px; padding:8px 14px; font-weight:600; }
            QPushButton#stop { background:#ef7474; }
        """)
        root=QVBoxLayout(self); root.setContentsMargins(0,0,0,0); root.setSpacing(0)
        header=QLabel("✳   Gemini Live"); header.setObjectName("header"); root.addWidget(header)
        scroll=QScrollArea(); scroll.setWidgetResizable(True); root.addWidget(scroll,1)
        body=QWidget(); self.messages=QVBoxLayout(body); self.messages.setContentsMargins(16,16,16,16); self.messages.setSpacing(12); self.messages.addStretch(); scroll.setWidget(body)
        row=QHBoxLayout(); row.setContentsMargins(14,12,14,6)
        self.input=QLineEdit(); self.input.setPlaceholderText("Type a message…"); self.input.returnPressed.connect(self._send)
        self.send_button=QPushButton("Send"); self.send_button.clicked.connect(self._send)
        row.addWidget(self.input,1); row.addWidget(self.send_button); root.addLayout(row)
        controls=QHBoxLayout(); controls.setContentsMargins(14,2,14,2)
        self.status_label=QLabel("Starting…"); self.mic_button=QPushButton("End conversation"); self.mic_button.setObjectName("stop"); self.mic_button.clicked.connect(self.close)
        controls.addWidget(self.status_label,1); controls.addWidget(self.mic_button); root.addLayout(controls)
        self.hint=QLabel("Speak naturally in your language"); self.hint.setObjectName("hint"); root.addWidget(self.hint)
        self.worker=GeminiLiveWorker(api_key,model,self)
        self.worker.status.connect(self.status_label.setText)
        self.worker.error.connect(self._show_error)
        self.worker.transcript.connect(self._on_transcript)
        self.worker.start()

    def _add_message(self, who, text, is_user):
        label=QLabel(f"{who}\n{text}"); label.setObjectName("bubble"); label.setWordWrap(True); label.setMaximumWidth(410)
        if is_user: label.setStyleSheet("QLabel#bubble { background:#143421; border:1px solid #245439; }")
        self.messages.insertWidget(self.messages.count()-1,label,0,Qt.AlignmentFlag.AlignRight if is_user else Qt.AlignmentFlag.AlignLeft)
        QTimer.singleShot(0, lambda: self.findChild(QScrollArea).verticalScrollBar().setValue(self.findChild(QScrollArea).verticalScrollBar().maximum()))

    def _on_transcript(self, who, text, is_user):
        self._add_message(who,text,is_user)

    def _send(self):
        text=self.input.text().strip()
        if text and self.worker.isRunning():
            self.worker.send_text(text); self.input.clear()

    def _show_error(self, message):
        self.status_label.setText("Connection error")
        self._add_message("Gemini Live",message,False)

    def closeEvent(self,event):
        if self.worker.isRunning():
            self.worker.stop(); self.worker.wait(2500)
        super().closeEvent(event)


class VoiceApp(QMainWindow):
    toggle_record_requested = pyqtSignal()
    space_press_requested = pyqtSignal()
    transcription_ready = pyqtSignal(int, str, str, str, str)
    transcription_error = pyqtSignal(int, str)

    def __init__(self):
        super().__init__()
        self.script_dir  = Path(r"C:\@delta\ms1\tools\Voice")
        self.config_file = self.script_dir / "voice_config.json"
        self.voice_thread = None
        self._continuous_thread = None
        self._live_recording = False
        self._recording_active = False
        self._stop_requested = False
        self._session_id = 0
        self._shortcut_sessions = set()
        self._shortcut_next_recording = False
        self.load_config()
        self._compact_view = self.config.get("compact_view", False)
        self._active_language = self.config.get("language", "en-US")
        self.init_ui()
        self.toggle_record_requested.connect(self._toggle_record_from_hotkey)
        self.space_press_requested.connect(self._handle_space_press)
        self.transcription_ready.connect(self.on_dual_transcription)
        self.transcription_error.connect(self.on_error)
        self.setup_global_hotkey()

    def load_config(self):
        if self.config_file.exists():
            with open(self.config_file) as f:
                self.config = json.load(f)
        else:
            self.config = {
                "language": "en-US", 
                "always_on_top": False,
                "hide_from_taskbar": True,
                "x": 100,
                "y": 100,
                "border_color": CP_RED,
                "open_google": False,
                "copy_to_clipboard": True,
                "compact_view": False,
                "status_btn_width": 8,
                "status_btn_height": 18,
                "status_lang_gap": 2,
                "output_mode": "search",
                "compact_left_padding": 0,
                "compact_right_padding": 0,
                "expanded_left_padding": 0,
                "expanded_right_padding": 0,
                "compact_top_padding": 0,
                "compact_bottom_padding": 0,
                "expanded_top_padding": 0,
                "expanded_bottom_padding": 0,
                "status_svg": DEFAULT_VOICE_STATUS_SVG,
                "hotkey": "Ctrl+Space"
            }
            self.save_config()
        if not self.config.get("status_svg"):
            self.config["status_svg"] = DEFAULT_VOICE_STATUS_SVG
            self.save_config()
        if "copy_to_clipboard" not in self.config:
            self.config["copy_to_clipboard"] = True
            self.save_config()
        if "hide_from_taskbar" not in self.config:
            self.config["hide_from_taskbar"] = True
            self.save_config()
        if "compact_view" not in self.config:
            self.config["compact_view"] = False
            self.save_config()
        if "status_btn_width" not in self.config:
            self.config["status_btn_width"] = 8
            self.save_config()
        if "status_btn_height" not in self.config:
            self.config["status_btn_height"] = 18
            self.save_config()
        if "status_lang_gap" not in self.config:
            self.config["status_lang_gap"] = 2
            self.save_config()
        if "compact_left_padding" not in self.config:
            self.config["compact_left_padding"] = 0
            self.save_config()
        if "compact_right_padding" not in self.config:
            self.config["compact_right_padding"] = 0
            self.save_config()
        if "expanded_left_padding" not in self.config:
            self.config["expanded_left_padding"] = 0
            self.save_config()
        if "expanded_right_padding" not in self.config:
            self.config["expanded_right_padding"] = 0
            self.save_config()
        if "compact_top_padding" not in self.config:
            self.config["compact_top_padding"] = 0
            self.save_config()
        if "compact_bottom_padding" not in self.config:
            self.config["compact_bottom_padding"] = 0
            self.save_config()
        if "expanded_top_padding" not in self.config:
            self.config["expanded_top_padding"] = 0
            self.save_config()
        if "expanded_bottom_padding" not in self.config:
            self.config["expanded_bottom_padding"] = 0
            self.save_config()
        if "hotkey" not in self.config:
            self.config["hotkey"] = "Ctrl+Space"
            self.save_config()

    def save_config(self):
        with open(self.config_file, 'w') as f:
            json.dump(self.config, f, indent=2)

    def init_ui(self):
        self.setWindowTitle("Voice Input")
        self._apply_window_flags()
        self.update_style()

        central = QWidget()
        self.setCentralWidget(central)
        layout = QHBoxLayout(central)
        layout.setSpacing(0)
        layout.setContentsMargins(0, 0, 0, 0)
        self.toolbar_layout = layout

        # Use IconLabel for rock-solid size (no Qt button metrics issues)
        self.status_btn = IconLabel("", {
            "font": ["JetBrainsMono NFP", 18, "bold"],
            "svg_content": self.config.get("status_svg") or DEFAULT_VOICE_STATUS_SVG,
            "icon_width": 18,
            "icon_height": 20
        })
        self.status_btn.setFixedSize(18, 20)
        self.status_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.status_btn.setStyleSheet("""
            QLabel {
                color: #00ff21;
                background: transparent;
                padding: 0px;
                margin: 1px 7px 1px 1px;  /* compensate for any press shift */
                font-size: 18px;
                font-weight: bold;
                min-width: 18px;
                max-width: 18px;
                text-align: center;
            }
        """)
        self.status_btn.mousePressEvent = lambda e: e.accept()
        self.status_btn.mouseReleaseEvent = lambda e: self.toggle_record() if e.button() == Qt.MouseButton.LeftButton else None
        self.status_btn.installEventFilter(self)
        self._set_status(CP_GREEN)
        layout.addWidget(self.status_btn)
        layout.addSpacing(5)

        self.lang_btn = QPushButton()
        self.lang_btn.setObjectName("lang")
        self.lang_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.lang_btn.clicked.connect(self.toggle_language)
        self.lang_btn.installEventFilter(self)
        self.lang_btn.setFixedSize(26, 18)
        self.lang_btn.setMinimumSize(26, 18)
        self.lang_btn.setMaximumSize(26, 18)
        self._update_lang_btn()
        layout.addWidget(self.lang_btn)

        self.google_btn = QPushButton()
        self.google_btn.setObjectName("toggle")
        self.google_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.google_btn.clicked.connect(self.toggle_google_search)
        self._update_google_btn()
        layout.addWidget(self.google_btn)

        self.copy_btn = QPushButton()
        self.copy_btn.setObjectName("toggle")
        self.copy_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.copy_btn.clicked.connect(self.toggle_copy_to_clipboard)
        self._update_copy_btn()
        layout.addWidget(self.copy_btn)

        self.record_btn = QPushButton("🎤 REC")
        self.record_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.record_btn.clicked.connect(self.toggle_record)
        layout.addWidget(self.record_btn)

        self.help_btn = QPushButton("?")
        self.help_btn.setObjectName("help")
        self.help_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.help_btn.clicked.connect(self.show_help)
        layout.addWidget(self.help_btn)

        self.settings_btn = QPushButton("⚙")
        self.settings_btn.setObjectName("help")
        self.settings_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.settings_btn.clicked.connect(self.show_settings)
        layout.addWidget(self.settings_btn)

        self.close_btn = QPushButton("✕")
        self.close_btn.setObjectName("help")
        self.close_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.close_btn.clicked.connect(self.close)
        layout.addWidget(self.close_btn)

        self._apply_button_geometry()
        self._apply_window_layout(preserve_right_edge=False)
        if "right_edge" in self.config:
            self.move(self.config["right_edge"] - self.width(), self.config.get("y", 100))
        else:
            self.move(self.config.get("x", 100), self.config.get("y", 100))
        self._update_status_icon_mode()
        self._update_status_tooltip()

    def update_style(self):
        border_color = self.config.get("border_color", CP_RED)
        self.setStyleSheet(f"""
            QMainWindow {{ 
                background-color: {CP_BG}; 
                border: 2px solid {border_color};
            }}
            QWidget {{ color: {CP_TEXT}; font-family: 'Consolas'; font-size: 9pt; }}
            QPushButton {{ 
                background-color: {CP_DIM}; 
                border: 1px solid {CP_DIM}; 
                color: white; 
                padding: 0px 4px; 
                margin: 0px; 
                font-weight: bold; 
                min-height: 18px; 
                max-height: 18px;
            }}
            QPushButton:hover {{ background-color: #2a2a2a; border: 1px solid {CP_YELLOW}; color: {CP_YELLOW}; }}
            QPushButton:pressed {{ background-color: {CP_YELLOW}; color: black; }}
            QPushButton:focus {{ outline: none; }}
            QPushButton#lang {{ 
                background-color: {CP_PANEL}; 
                border: 2px solid #FF8C00; 
                color: {CP_TEXT}; 
                padding: 0px 2px; 
                margin: 0px;
            }}
            QPushButton#toggle {{ background-color: {CP_PANEL}; padding: 0px 2px; font-weight: bold; }}
            QPushButton#help {{ background-color: {CP_PANEL}; border: 1px solid {CP_DIM}; color: {CP_CYAN}; font-weight: bold; padding: 0px 2px; }}
            QPushButton#status {{ 
                background-color: {CP_GREEN}; 
                border: 1px solid {CP_GREEN}; 
                padding: 0px !important; 
                margin: 0px !important; 
                min-width: 8px !important; 
                max-width: 8px !important; 
                width: 8px !important;
                min-height: 18px !important; 
                max-height: 18px !important; 
            }}
            QCheckBox {{ spacing: 6px; color: {CP_TEXT}; }}
            QCheckBox::indicator {{ width: 12px; height: 12px; border: 1px solid {CP_DIM}; background: {CP_PANEL}; }}
            QCheckBox::indicator:checked {{ background: {CP_YELLOW}; border-color: {CP_YELLOW}; }}
            QLineEdit {{ background-color: {CP_PANEL}; border: 1px solid {CP_DIM}; color: {CP_TEXT}; padding: 4px; }}
        """)

    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event):
        if event.buttons() == Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self.drag_pos)
            event.accept()
            self.config["x"] = self.x()
            self.config["y"] = self.y()
            self.config["right_edge"] = self.x() + self.width()

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.save_config()
            event.accept()

    def eventFilter(self, obj, event):
        if obj is self.status_btn and event.type() == QEvent.Type.MouseButtonPress:
            if event.button() == Qt.MouseButton.RightButton:
                self._show_voice_popup_menu()
                return True
        return super().eventFilter(obj, event)

    def _show_voice_popup_menu(self):
        menu = QMenu(self)
        menu.setStyleSheet(_KOMOREBI_MENU_QSS)

        _menu_rich_action(
            menu,
            f'<span style="color:{CP_CYAN}; font-weight:bold;">🎙️ VOICE INPUT</span> '
            f'<span style="color:#8f9bae;">mode & options</span>',
            disabled=True)
        menu.addSeparator()

        current_mode = self.config.get("output_mode", "search")

        modes = [
            ("search", "🔍 Google Search", "#FF8C00"),
            ("clipboard", "📋 Clipboard / Paste", "#00BFFF"),
            ("gg", "⚡ GG (AI / Terminal)", "#39FF14"),
        ]

        for m_key, m_label, m_color in modes:
            is_active = (current_mode == m_key)
            if is_active:
                html = f'<span style="color:{m_color}; font-weight:bold;">● {_tip_esc(m_label)}</span>'
            else:
                html = f'<span style="color:#8f9bae;">○ {_tip_esc(m_label)}</span>'
            _menu_rich_action(menu, html, partial(self._set_output_mode, m_key))

        gemini_selected = current_mode == "gemini_live"
        gemini_color = CP_GREEN if gemini_selected else "#8f9bae"
        gemini_mark = "●" if gemini_selected else "○"
        _menu_rich_action(
            menu,
            f'<span style="color:{gemini_color};">{gemini_mark} ✳ Gemini Live</span>',
            partial(self._set_output_mode, "gemini_live"))

        menu.addSeparator()

        spc_active = self.config.get("stop_mode", "auto") == "space"
        spc_html = (
            f'<span style="color:{"#00ff21" if spc_active else "#8f9bae"};">'
            f'{"✓" if spc_active else " "} Stop on Space (SPC)</span>'
        )
        _menu_rich_action(menu, spc_html, self._toggle_stop_on_space)

        live_active = self.config.get("engine", "local") == "browser"
        live_html = (
            f'<span style="color:{"#00ff21" if live_active else "#8f9bae"};">'
            f'{"✓" if live_active else " "} Continuous Live Mode</span>'
        )
        _menu_rich_action(menu, live_html, self._toggle_continuous_engine)

        menu.addSeparator()
        _menu_rich_action(menu, '<span style="color:#8f9bae;">⚙ Voice Settings...</span>', self.show_settings)

        menu.exec(_menu_gpos(self.status_btn, menu))

    def _open_gemini_live(self):
        app_dir = Path(__file__).with_name("gemini-live-app")
        packaged = app_dir / "release" / "win-unpacked" / "Gemini Live.exe"
        if packaged.exists():
            subprocess.Popen([str(packaged)], cwd=str(app_dir))
            return
        if not (app_dir / "node_modules" / "electron").exists():
            QMessageBox.warning(self, "Gemini Live", "Electron dependencies are missing. Run npm install in gemini-live-app.")
            return
        try:
            subprocess.Popen(["powershell.exe", "-NoExit", "-Command", f"Set-Location -LiteralPath '{str(app_dir)}'; npm run desktop"], cwd=str(app_dir))
        except Exception as exc:
            QMessageBox.warning(self, "Gemini Live", f"Could not start Gemini Live:\n{exc}")

    def _set_output_mode(self, mode):
        self.config["output_mode"] = mode
        self.config["open_google"] = (mode == "search")
        self.config["copy_to_clipboard"] = (mode == "clipboard")
        self.save_config()
        self._update_status_icon_mode()
        self._update_status_tooltip()
        if hasattr(self, 'lang_btn'): self._update_lang_btn()
        if hasattr(self, 'google_btn'): self._update_google_btn()
        if hasattr(self, 'copy_btn'): self._update_copy_btn()

    def _toggle_stop_on_space(self):
        curr = self.config.get("stop_mode", "auto")
        self.config["stop_mode"] = "auto" if curr == "space" else "space"
        self.save_config()

    def _toggle_continuous_engine(self):
        curr = self.config.get("engine", "local")
        self.config["engine"] = "local" if curr == "browser" else "browser"
        self.save_config()

    def _update_status_tooltip(self):
        mode = self.config.get("output_mode", "search")
        labels = {"search": "🔍 Search", "clipboard": "📋 Clipboard", "gg": "⚡ GG", "gemini_live": "✳ Gemini Live"}
        self.status_btn.setToolTip(f"Voice Input\nLeft Click: Record\nRight Click: Mode Menu\nCurrent: {labels.get(mode, mode)}")

    def show_help(self):
        hotkey = self.config.get("hotkey", "Ctrl+Space")
        QMessageBox.information(self, "Shortcut",
            f"Global Hotkey: {hotkey}\n"
            "SPC mode: Space stops recording\n"
            "Live mode: keeps recording until stopped")

    def show_settings(self):
        from PyQt6.QtWidgets import QTabWidget, QVBoxLayout, QFileDialog, QGroupBox, QPlainTextEdit
        dialog = QDialog(self)
        dialog.setWindowTitle("Settings")
        dialog.setStyleSheet(self.styleSheet() + "\nQTabWidget::pane { border: 1px solid " + CP_DIM + "; } QTabBar::tab { background: " + CP_PANEL + "; border: 1px solid " + CP_DIM + "; padding: 4px; } QTabBar::tab:selected { background: " + CP_DIM + "; font-weight: bold; }")
        
        main_layout = QVBoxLayout(dialog)
        tabs = QTabWidget()
        main_layout.addWidget(tabs)
        
        general_tab = QWidget()
        gen_layout = QGridLayout(general_tab)
        gen_layout.setHorizontalSpacing(12)
        gen_layout.setVerticalSpacing(8)
        gen_layout.setColumnStretch(0, 1)
        gen_layout.setColumnStretch(1, 1)
        
        spin = QSpinBox(); spin.setRange(1, 300)
        spin.setValue(self.config.get("phrase_time_limit", 10)); spin.setSuffix(" sec")
        gen_layout.addWidget(QLabel("Max speak time:"), 0, 0)
        gen_layout.addWidget(spin, 0, 1)

        spc_check = QCheckBox()
        spc_check.setChecked(self.config.get("stop_mode", "auto") == "space")
        gen_layout.addWidget(QLabel("Stop on Space (SPC mode):"), 1, 0)
        gen_layout.addWidget(spc_check, 1, 1)

        engine_combo = QComboBox()
        engine_combo.addItems(["Local (one phrase)", "Local (continuous live)"])
        idx = {"local": 0, "browser": 1}.get(self.config.get("engine", "local"), 0)
        engine_combo.setCurrentIndex(idx)
        gen_layout.addWidget(QLabel("Mode:"), 2, 0)
        gen_layout.addWidget(engine_combo, 2, 1)

        hotkey_combo = QComboBox()
        hotkey_combo.addItems(list(self.HOTKEY_OPTIONS.keys()))
        hotkey_combo.setCurrentText(self.config.get("hotkey", "Ctrl+Space"))
        gen_layout.addWidget(QLabel("Global hotkey:"), 3, 0)
        gen_layout.addWidget(hotkey_combo, 3, 1)
        
        gen_layout.setRowStretch(4, 1)
        tabs.addTab(general_tab, "General")
        
        app_tab = QWidget()
        app_layout = QGridLayout(app_tab)
        app_layout.setHorizontalSpacing(12)
        app_layout.setVerticalSpacing(8)
        
        x_spin = QSpinBox(); x_spin.setRange(0, 10000)
        x_spin.setValue(self.config.get("x", 100))
        app_layout.addWidget(QLabel("Window X:"), 0, 0)
        app_layout.addWidget(x_spin, 0, 1)

        y_spin = QSpinBox(); y_spin.setRange(0, 10000)
        y_spin.setValue(self.config.get("y", 100))
        app_layout.addWidget(QLabel("Window Y:"), 1, 0)
        app_layout.addWidget(y_spin, 1, 1)
        
        color_edit = QLineEdit()
        color_edit.setText(self.config.get("border_color", CP_RED))
        app_layout.addWidget(QLabel("Border Color (Hex):"), 2, 0)
        app_layout.addWidget(color_edit, 2, 1)
        
        pin_check = QCheckBox()
        pin_check.setChecked(self.config.get("always_on_top", False))
        app_layout.addWidget(QLabel("Always on top:"), 3, 0)
        app_layout.addWidget(pin_check, 3, 1)

        taskbar_check = QCheckBox()
        taskbar_check.setChecked(self.config.get("hide_from_taskbar", True))
        app_layout.addWidget(QLabel("Hide from taskbar:"), 4, 0)
        app_layout.addWidget(taskbar_check, 4, 1)
        
        hide_rec_check = QCheckBox()
        hide_rec_check.setChecked(self.config.get("hide_record_btn", False))
        app_layout.addWidget(QLabel("Hide record button:"), 5, 0)
        app_layout.addWidget(hide_rec_check, 5, 1)
        
        status_lang_gap = QSpinBox()
        status_lang_gap.setRange(0, 20)
        status_lang_gap.setValue(self.config.get("status_lang_gap", 2))
        app_layout.addWidget(QLabel("Status/lang gap:"), 6, 0)
        app_layout.addWidget(status_lang_gap, 6, 1)
        
        svg_edit = QPlainTextEdit()
        svg_edit.setPlaceholderText("<svg>...</svg> (use currentColor for status color)")
        svg_edit.setPlainText(self.config.get("status_svg") or DEFAULT_VOICE_STATUS_SVG)
        svg_edit.setMaximumHeight(80)
        app_layout.addWidget(QLabel("Status SVG code:"), 7, 0)
        app_layout.addWidget(svg_edit, 7, 1)
        
        app_layout.setRowStretch(8, 1)
        tabs.addTab(app_tab, "Appearance")
        
        btn_layout = QHBoxLayout()
        import_btn = QPushButton("Import")
        export_btn = QPushButton("Export")
        import_btn.clicked.connect(lambda: self.import_settings(dialog))
        export_btn.clicked.connect(self.export_settings)
        btn_layout.addWidget(import_btn)
        btn_layout.addWidget(export_btn)
        
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(dialog.accept); buttons.rejected.connect(dialog.reject)
        
        bottom_layout = QHBoxLayout()
        bottom_layout.addLayout(btn_layout)
        bottom_layout.addStretch()
        bottom_layout.addWidget(buttons)
        main_layout.addLayout(bottom_layout)

        # Center on screen
        from PyQt6.QtWidgets import QApplication
        screen_geo = QApplication.primaryScreen().availableGeometry()
        dialog.adjustSize()
        dialog.move(screen_geo.center().x() - dialog.width() // 2, screen_geo.center().y() - dialog.height() // 2)

        if dialog.exec():
            self.config["phrase_time_limit"] = spin.value()
            self.config["x"] = x_spin.value()
            self.config["y"] = y_spin.value()
            self.move(self.config["x"], self.config["y"])
            self.config["border_color"] = color_edit.text()
            self.update_style()
            new_pin = pin_check.isChecked()
            if new_pin != self.config.get("always_on_top", False):
                self.config["always_on_top"] = new_pin
                self._apply_window_flags()
                self.show()
            new_taskbar = taskbar_check.isChecked()
            if new_taskbar != self.config.get("hide_from_taskbar", True):
                self.config["hide_from_taskbar"] = new_taskbar
                self._apply_window_flags()
                self.show()
            self.config["stop_mode"] = "space" if spc_check.isChecked() else "auto"
            self.config["engine"] = ["local", "browser"][engine_combo.currentIndex()]
            self.config["status_lang_gap"] = status_lang_gap.value()
            self.config["status_svg"] = svg_edit.toPlainText().strip()
            self._set_status(CP_GREEN)
            new_hide = hide_rec_check.isChecked()
            if new_hide != self.config.get("hide_record_btn", False):
                self.config["hide_record_btn"] = new_hide
            new_hotkey = hotkey_combo.currentText()
            if new_hotkey != self.config.get("hotkey", "Ctrl+Space"):
                self.config["hotkey"] = new_hotkey
                self.restart_hotkey_listener()
            self._apply_window_layout(preserve_right_edge=True)
            self.save_config()

    def import_settings(self, parent_dialog):
        backup_file = self.script_dir / "backup_commited.json"
        if backup_file.exists():
            try:
                with open(backup_file, 'r') as f:
                     new_config = json.load(f)
                self.config.update(new_config)
                self.save_config()
                QMessageBox.information(parent_dialog, "Import Successful", "Settings imported successfully from backup_commited.json.")
                parent_dialog.accept()
                self.update_style()
                self._apply_window_flags()
                self._apply_window_layout()
                if "x" in self.config and "y" in self.config:
                    self.move(self.config["x"], self.config["y"])
                self.show()
                if hasattr(self, 'restart_hotkey_listener'):
                    self.restart_hotkey_listener()
            except Exception as e:
                QMessageBox.critical(parent_dialog, "Import Error", f"Failed to import settings:\n{e}")
        else:
            QMessageBox.warning(parent_dialog, "Import Error", "backup_commited.json not found in the script directory.")

    def export_settings(self):
        backup_file = self.script_dir / "backup_commited.json"
        try:
            with open(backup_file, 'w') as f:
                json.dump(self.config, f, indent=2)
            QMessageBox.information(self, "Export Successful", "Settings exported successfully to backup_commited.json.")
        except Exception as e:
            QMessageBox.critical(self, "Export Error", f"Failed to export settings:\n{e}")

    def _apply_window_flags(self):
        flags = Qt.WindowType.FramelessWindowHint
        if self.config.get("always_on_top"):
            flags |= Qt.WindowType.WindowStaysOnTopHint
        if self.config.get("hide_from_taskbar", True):
            flags |= Qt.WindowType.Tool
        self.setWindowFlags(flags)

    def _base_window_width(self):
        return self._expanded_window_width()

    def _compact_window_width(self):
        return (
            self.config.get("compact_left_padding", 0)
            + 18
            + self.config.get("status_lang_gap", 2)
            + 26
            + self.config.get("compact_right_padding", 0)
        )

    def _compact_window_height(self):
        return 20 + self.config.get("compact_top_padding", 0) + self.config.get("compact_bottom_padding", 0)

    def _expanded_window_width(self):
        width = (
            self.config.get("expanded_left_padding", 0)
            + 18
            + self.config.get("status_lang_gap", 2)
            + 28
            + 18
            + 18
            + 18
            + 18
            + 18
            + 18
            + self.config.get("expanded_right_padding", 0)
        )
        if not self.config.get("hide_record_btn", False):
            width += 58
        return width

    def _expanded_window_height(self):
        return 20 + self.config.get("expanded_top_padding", 0) + self.config.get("expanded_bottom_padding", 0)

    def _apply_button_geometry(self):
        compact = self._compact_view
        self.status_btn.setFixedSize(18, 20)
        self.lang_btn.setFixedSize(26 if compact else 28, 20)
        if hasattr(self, '_script_monitor_btn') and self._script_monitor_btn:
            self._script_monitor_btn.setFixedSize(18, 20)
        self.google_btn.setFixedSize(18, 18)
        self.copy_btn.setFixedSize(18, 18)
        self.help_btn.setFixedSize(18, 18)
        self.settings_btn.setFixedSize(18, 18)
        self.close_btn.setFixedSize(18, 18)
        if compact:
            self.record_btn.setFixedSize(0, 0)
        else:
            self.record_btn.setFixedSize(58, 18)

    def _visible_toolbar_width(self, compact=None):
        if compact is None:
            compact = self._compact_view
        if compact:
            return self._compact_window_width()
        return self._expanded_window_width()

    def _apply_window_layout(self, preserve_right_edge=True):
        compact = self._compact_view
        self._apply_button_geometry()
        left = self.config.get("compact_left_padding", 0) if compact else self.config.get("expanded_left_padding", 0)
        right = self.config.get("compact_right_padding", 0) if compact else self.config.get("expanded_right_padding", 0)
        top = self.config.get("compact_top_padding", 0) if compact else self.config.get("expanded_top_padding", 0)
        bottom = self.config.get("compact_bottom_padding", 0) if compact else self.config.get("expanded_bottom_padding", 0)
        self.toolbar_layout.setContentsMargins(left, top, right, bottom)
        self.record_btn.setVisible(not compact and not self.config.get("hide_record_btn", False))
        for btn in (self.google_btn, self.copy_btn, self.help_btn, self.settings_btn, self.close_btn):
            btn.setVisible(not compact)
        new_width = self._visible_toolbar_width(compact)
        new_height = self._compact_window_height() if compact else self._expanded_window_height()
        if preserve_right_edge:
            geo = self.frameGeometry()
            right_edge = geo.x() + geo.width()
            y_pos = geo.y()
            self.setFixedSize(new_width, new_height)
            self.move(right_edge - new_width, y_pos)
        else:
            self.setFixedSize(new_width, new_height)

    def toggle_compact_view(self):
        self._compact_view = not self._compact_view
        self.config["compact_view"] = self._compact_view
        self.save_config()
        self._apply_window_layout(preserve_right_edge=True)

    def showEvent(self, event):
        super().showEvent(event)
        QTimer.singleShot(0, self._apply_button_geometry)

    def closeEvent(self, event):
        self.config["compact_view"] = self._compact_view
        self.config["right_edge"] = self.x() + self.width()
        self.config["y"] = self.y()
        self.save_config()
        super().closeEvent(event)

    HOTKEY_OPTIONS = {
        "RightAlt+Space": (165, 32),
        "RightAlt+H":     (165, ord('h')),
        "Ctrl+Space":     (162, 32),
        "RightCtrl+Space":(163, 32),
        "RightCtrl+H":    (163, ord('h')),
        "Alt+H":          (None, ord('h')),
    }

    def setup_global_hotkey(self):
        hotkey_name = self.config.get("hotkey", "Ctrl+Space")
        mod_vk, trig_vk = self.HOTKEY_OPTIONS.get(hotkey_name, self.HOTKEY_OPTIONS["Ctrl+Space"])
        self._hotkey_mod_pressed = False

        def _vk(key):
            try:
                return key.vk
            except AttributeError:
                try:
                    return key.value.vk
                except AttributeError:
                    return None

        def on_press(key):
            import os
            if os.name != 'nt':
                from pynput.keyboard import Key
                if hotkey_name.startswith("RightAlt") and (key == Key.alt_gr or key == Key.alt_r):
                    self._hotkey_mod_pressed = True
                elif hotkey_name.startswith("RightCtrl") and key == Key.ctrl_r:
                    self._hotkey_mod_pressed = True
                elif hotkey_name.startswith("Alt") and key in (Key.alt, Key.alt_l, Key.alt_r, Key.alt_gr):
                    self._hotkey_mod_pressed = True

                if self._hotkey_mod_pressed:
                    if "Space" in hotkey_name and key == Key.space:
                        self.toggle_record_requested.emit()
                    elif "H" in hotkey_name and hasattr(key, 'char') and key.char == 'h':
                        self.toggle_record_requested.emit()

                if key == Key.space:
                    self.space_press_requested.emit()
                return

            kv = _vk(key)
            if mod_vk is not None and kv == mod_vk:
                self._hotkey_mod_pressed = True
            elif self._hotkey_mod_pressed and kv == trig_vk:
                self.toggle_record_requested.emit()
            elif kv == 32:
                self.space_press_requested.emit()

        def on_release(key):
            import os
            if os.name != 'nt':
                from pynput.keyboard import Key
                if hotkey_name.startswith("RightAlt") and (key == Key.alt_gr or key == Key.alt_r):
                    self._hotkey_mod_pressed = False
                elif hotkey_name.startswith("RightCtrl") and key == Key.ctrl_r:
                    self._hotkey_mod_pressed = False
                elif hotkey_name.startswith("Alt") and key in (Key.alt, Key.alt_l, Key.alt_r, Key.alt_gr):
                    self._hotkey_mod_pressed = False
                return

            if mod_vk is not None and _vk(key) == mod_vk:
                self._hotkey_mod_pressed = False

        listener = pynput_keyboard.Listener(on_press=on_press, on_release=on_release)
        listener.start()
        self._hotkey_listener = listener

    def restart_hotkey_listener(self):
        if hasattr(self, '_hotkey_listener'):
            self._hotkey_listener.stop()
        self.setup_global_hotkey()

    def toggle_language(self):
        order = ["auto", "en-US", "bn-BD"]
        curr = self.config.get("language", "auto")
        next_idx = (order.index(curr) + 1) % len(order) if curr in order else 0
        self.change_language(order[next_idx])

    def change_language(self, lang):
        self.config["language"] = lang
        self._active_language = lang
        self.save_config()
        self._update_lang_btn()

    def _update_lang_btn(self):
        lang = self.config.get("language", "auto")
        if lang == "auto":
            lbl = "AU"
            text_color = CP_CYAN
        elif lang == "en-US":
            lbl = "EN"
            text_color = CP_RED
        else:
            lbl = "BN"
            text_color = CP_GREEN

        mode = self.config.get("output_mode", "search")
        border_color = {"search": "#FF8C00", "clipboard": "#00BFFF", "gg": "#39FF14", "gemini_live": CP_GREEN}.get(mode, "#FF8C00")
        self.lang_btn.setText(lbl)
        self.lang_btn.setStyleSheet(f"""
            QPushButton#lang {{
                border: 2px solid {border_color};
                color: {text_color};
                font-weight: bold;
                margin: 0px;
                padding: 0px 2px;
                min-height: 18px;
                max-height: 18px;
                min-width: 26px;
                max-width: 26px;
            }}
            QPushButton#lang:hover, QPushButton#lang:pressed, QPushButton#lang:focus {{
                border: 2px solid {border_color};
                color: {text_color};
                margin: 0px;
                padding: 0px 2px;
            }}
        """)

    def _toggle_output_mode(self):
        cycle = {"search": "clipboard", "clipboard": "gg", "gg": "search"}
        current = self.config.get("output_mode", "search")
        self.config["output_mode"] = cycle.get(current, "clipboard")
        self.config["open_google"] = self.config["output_mode"] == "search"
        self.config["copy_to_clipboard"] = self.config["output_mode"] == "clipboard"
        self.save_config()
        self._update_status_icon_mode()
        self._update_status_tooltip()
        if hasattr(self, 'lang_btn'): self._update_lang_btn()
        if hasattr(self, 'google_btn'): self._update_google_btn()
        if hasattr(self, 'copy_btn'): self._update_copy_btn()

    def _update_status_icon_mode(self):
        """Update the mic icon color to reflect current output mode."""
        import re
        mode = self.config.get("output_mode", "search")
        color = {"search": "#FF8C00", "clipboard": "#00BFFF", "gg": "#39FF14"}.get(mode, CP_GREEN)
        svg_tpl = self.config.get("status_svg") or DEFAULT_VOICE_STATUS_SVG
        if svg_tpl:
            svg_content = svg_tpl
            if "currentColor" in svg_content:
                svg_content = svg_content.replace("currentColor", color)
            else:
                svg_content = re.sub(r'fill="[^"]+"', f'fill="{color}"', svg_content)
                svg_content = re.sub(r'stroke="[^"]+"', f'stroke="{color}"', svg_content)
            self.status_btn.btn_cfg["svg_content"] = svg_content
            self.status_btn.update()
        self.status_btn.setStyleSheet(f"""
            QLabel {{
                color: {color};
                background: transparent;
                padding: 0px;
                margin: 1px 7px 1px 1px;
                font-size: 18px;
                font-weight: bold;
                min-width: 18px;
                max-width: 18px;
                text-align: center;
            }}
        """)

    def _set_toggle_btn(self, btn, label, enabled):
        color = CP_GREEN if enabled else CP_DIM
        btn.setText(label)
        btn.setStyleSheet(
            f"border: 2px solid {color}; color: {color}; font-weight: bold; padding: 0; min-height: 18px; max-height: 18px;"
        )
        btn.setFixedSize(btn.width(), 18)

    def _update_google_btn(self):
        self._set_toggle_btn(self.google_btn, "G", self.config.get("open_google", False))

    def _update_copy_btn(self):
        self._set_toggle_btn(self.copy_btn, "C", self.config.get("copy_to_clipboard", True))

    def toggle_google_search(self):
        self.config["open_google"] = not self.config.get("open_google", False)
        self.save_config()
        self._update_google_btn()

    def toggle_copy_to_clipboard(self):
        self.config["copy_to_clipboard"] = not self.config.get("copy_to_clipboard", True)
        self.save_config()
        self._update_copy_btn()

    def get_active_language(self):
        return self._active_language

    def toggle_record(self):
        if self.config.get("output_mode") == "gemini_live":
            self._open_gemini_live()
            return
        if self.config.get("engine", "local") == "browser":
            if self._live_recording:
                self._stop_continuous()
            else:
                self._start_continuous()
            return

        if self._recording_active:
            if self.config.get("stop_mode", "auto") == "space":
                self._finish_space_recording()
            else:
                self._stop_single()
        else:
            self._start_single()

    def _toggle_record_from_hotkey(self):
        self._shortcut_next_recording = not self._recording_active and not self._live_recording
        self.toggle_record()

    def _handle_space_press(self):
        handled = False
        if self._recording_active and self.config.get("stop_mode", "auto") == "space":
            self._finish_space_recording()
            handled = True
        elif self._live_recording:
            self._stop_continuous()
            handled = True

        if handled:
            QTimer.singleShot(25, self._erase_stop_space)

    def _erase_stop_space(self):
        try:
            from pynput.keyboard import Controller, Key
            keyboard = Controller()
            keyboard.press(Key.backspace)
            keyboard.release(Key.backspace)
        except Exception:
            pass

    def _start_single(self):
        self._session_id += 1
        session_id = self._session_id
        if self._shortcut_next_recording:
            self._shortcut_sessions.add(session_id)
            self._shortcut_next_recording = False
        self._recording_active = True
        self._stop_requested = False
        self._set_status(CP_RED)
        if self.config.get("stop_mode", "auto") == "space":
            self.record_btn.setText("⏹️ SPC")
            self.voice_thread = SpaceStopThread(self.get_active_language)
        else:
            self.record_btn.setText("⏹️ STOP")
            self.voice_thread = VoiceThread(self.config["language"], self.config.get("phrase_time_limit", 10))
        self.record_btn.setStyleSheet(f"background-color: {CP_RED}; color: white; border: 1px solid {CP_RED};")
        self.voice_thread.audio_ready.connect(lambda data, sid=session_id: self._on_audio_recorded(sid, data))
        self.voice_thread.error.connect(lambda error, sid=session_id: self.on_error(sid, error))
        self.voice_thread.finished.connect(lambda sid=session_id: self._on_local_finished(sid))
        self.voice_thread.start()

    def _on_audio_recorded(self, session_id, data):
        if session_id != self._session_id:
            return
        audio, recognizer = data
        self._set_status(CP_YELLOW)
        self._reset_record_btn()

        self._set_status(CP_YELLOW)
        threading.Thread(
            target=self._run_transcription_worker,
            args=(session_id, recognizer, audio),
            daemon=True
        ).start()

    def _run_transcription_worker(self, session_id, recognizer, audio):
        try:
            logging.info("Transcribing audio in English and Bengali...")
            results = {}
            errors = {}

            def transcribe(lang):
                try:
                    # Each request gets its own recognizer so a failed request
                    # cannot interfere with the other language.
                    return recognizer.__class__().recognize_google(audio, language=lang), ""
                except Exception as exc:
                    logging.warning("%s transcription failed: %s", lang, exc)
                    return "", str(exc)

            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                futures = {lang: pool.submit(transcribe, lang) for lang in ("en-US", "bn-BD")}
                for lang, future in futures.items():
                    results[lang], errors[lang] = future.result()
            self.transcription_ready.emit(
                session_id,
                results.get("en-US", ""),
                results.get("bn-BD", ""),
                errors.get("en-US", ""),
                errors.get("bn-BD", ""),
            )
        except Exception as e:
            logging.error(f"Transcription error: {e}")
            self.transcription_error.emit(session_id, str(e))

    def _run_voice_action(self, mode, text):
        text = (text or "").strip()
        if not text:
            return
        if mode == "search":
            from urllib.parse import quote_plus
            webbrowser.open(f"https://www.google.com/search?q={quote_plus(text)}")
        elif mode == "gg":
            safe_text = text.replace("'", "''")
            subprocess.Popen(
                ["pwsh", "-NoExit", "-Command", f"gg -gui '{safe_text}'"],
                creationflags=subprocess.CREATE_NEW_CONSOLE,
                cwd=os.path.expanduser("~")
            )
        else:
            paste_text(text, preserve_clipboard=False)

    def on_dual_transcription(self, session_id, english, bangla, english_error, bangla_error):
        if session_id != self._session_id:
            return
        if session_id in self._shortcut_sessions:
            self._shortcut_sessions.discard(session_id)
            language = self.config.get("shortcut_language", "en-US")
            text = english if language == "en-US" else bangla
            error = english_error if language == "en-US" else bangla_error
            if text and text.strip():
                paste_text(text.strip(), preserve_clipboard=False)
                self._set_status(CP_GREEN)
                self._update_status_icon_mode()
                self._reset_record_btn()
                self._recording_active = False
            else:
                self.on_error(session_id, error or "No speech recognized")
            return
        self._set_status(CP_GREEN)
        self._update_status_icon_mode()
        self._reset_record_btn()
        self._recording_active = False
        self._transcription_dialogs = [
            TranscriptionDialog("ENGLISH", english, english_error, self._run_voice_action, self),
            TranscriptionDialog("বাংলা", bangla, bangla_error, self._run_voice_action, self),
        ]
        for dlg in self._transcription_dialogs:
            dlg.closed.connect(self._reposition_transcription_dialogs)
            dlg.show()
        self._reposition_transcription_dialogs()

    def _reposition_transcription_dialogs(self):
        dialogs = [dlg for dlg in getattr(self, "_transcription_dialogs", []) if dlg.isVisible()]
        if not dialogs:
            return
        screen = QApplication.primaryScreen().availableGeometry()
        anchor = self.status_btn.mapToGlobal(QPoint(0, self.status_btn.height() + 4))
        gap = 8
        total_width = max(dlg.width() for dlg in dialogs)
        total_height = sum(dlg.height() for dlg in dialogs) + gap * (len(dialogs) - 1)
        start_x = max(screen.left() + 4, min(anchor.x(), screen.right() - total_width - 4))
        start_y = min(anchor.y(), screen.bottom() - total_height - 4)
        current_y = start_y
        for dlg in dialogs:
            dlg.move(start_x, current_y)
            current_y += dlg.height() + gap

    def _start_continuous(self):
        self._session_id += 1
        session_id = self._session_id
        self._live_recording = True
        self._stop_requested = False
        self._set_status(CP_RED)
        self.record_btn.setText("⏹️ LIVE")
        self.record_btn.setStyleSheet(f"background-color: {CP_RED}; color: white; border: 1px solid {CP_RED};")
        self._continuous_thread = ContinuousThread(
            self.get_active_language, self.config.get("phrase_time_limit", 10))
        self._continuous_thread.result.connect(lambda text, sid=session_id: self.on_result(sid, text))
        self._continuous_thread.error.connect(lambda error, sid=session_id: self.on_error(sid, error))
        self._continuous_thread.finished.connect(self._on_continuous_finished)
        self._continuous_thread.start()

    def _stop_continuous(self):
        if self._continuous_thread and self._continuous_thread.isRunning():
            self._continuous_thread.stop()
        self._live_recording = False
        self._set_status(CP_YELLOW)
        self._reset_record_btn()

    def _on_continuous_finished(self):
        self._live_recording = False
        self._set_status(CP_GREEN)
        self._update_status_icon_mode()
        self._reset_record_btn()

    def _stop_single(self):
        if self.voice_thread:
            self.voice_thread.stop()
        self._recording_active = False
        self._reset_record_btn()

    def _on_local_finished(self, session_id):
        if session_id != self._session_id:
            return
        self.voice_thread = None

    def _reset_record_btn(self):
        self.record_btn.setText("🎤 REC")
        self.record_btn.setStyleSheet(f"background-color: {CP_DIM}; border: 1px solid {CP_DIM}; color: white;")

    def _set_status(self, color):
        """Update SVG circle color"""
        import re
        svg_tpl = self.config.get("status_svg") or DEFAULT_VOICE_STATUS_SVG
        if svg_tpl:
            svg_content = svg_tpl
            if "currentColor" in svg_content:
                svg_content = svg_content.replace("currentColor", color)
            else:
                svg_content = re.sub(r'fill="[^"]+"', f'fill="{color}"', svg_content)
                svg_content = re.sub(r'stroke="[^"]+"', f'stroke="{color}"', svg_content)
            self.status_btn.btn_cfg["svg_content"] = svg_content
            self.status_btn.update()
        else:
            self.status_btn.btn_cfg["svg_content"] = ""
            try:
                self.status_btn.setStyleSheet(f"color: {color};")
            except:
                pass

    def _finish_space_recording(self):
        if not self._recording_active:
            return
        if isinstance(self.voice_thread, SpaceStopThread):
            self.voice_thread.stop()
        self._recording_active = False
        self._reset_record_btn()

    def on_result(self, session_id, text):
        logging.info(f"on_result triggered: session={session_id}, current_session={self._session_id}, text='{text}'")
        if not text or not text.strip():
            self._set_status(CP_GREEN)
            self._update_status_icon_mode()
            self._reset_record_btn()
            self._recording_active = False
            self._live_recording = False
            return

        text = text.strip()
        mode = self.config.get("output_mode", "search")
        logging.info(f"Executing voice action for mode='{mode}' with text: '{text}'")

        if self._live_recording:
            paste_text(text, preserve_clipboard=not self.config.get("copy_to_clipboard", True))
            self._set_status(CP_GREEN)
            self._update_status_icon_mode()
            QTimer.singleShot(400, lambda: self._set_status(CP_RED) if self._live_recording else None)
        else:
            self._set_status(CP_GREEN)
            self._update_status_icon_mode()
            self._reset_record_btn()
            self._recording_active = False

            if mode == "search" or self.config.get("open_google"):
                logging.info(f"Opening Google search for: {text}")
                webbrowser.open(f"https://www.google.com/search?q={text}")
            elif mode == "gg":
                logging.info(f"Running gg -gui for: {text}")
                subprocess.Popen(
                    ["pwsh", "-NoExit", "-Command", f'gg -gui "{text}"'],
                    creationflags=subprocess.CREATE_NEW_CONSOLE,
                    cwd=os.path.expanduser("~")
                )
            elif mode == "clipboard" or self.config.get("copy_to_clipboard", True):
                logging.info(f"Pasting text to clipboard/active window: {text}")
                paste_text(text, preserve_clipboard=False)

    def on_error(self, session_id, error):
        self._shortcut_sessions.discard(session_id)
        if session_id != self._session_id:
            return
        if self._stop_requested:
            self._stop_requested = False
            self._set_status(CP_GREEN)
            self._update_status_icon_mode()
            self._reset_record_btn()
            self._live_recording = False
            self._recording_active = False
            return
        logging.warning(f"Voice error: {error}")
        self._set_status(CP_RED)
        self._reset_record_btn()
        self._live_recording = False
        self._recording_active = False
        # Flash red briefly then restore mode color
        QTimer.singleShot(800, self._update_status_icon_mode)

# ─── Entry point ──────────────────────────────────────────────────────────────
_main_window = None
if __name__ == "__main__":
    app = QApplication(sys.argv); app.setQuitOnLastWindowClosed(False); _rclone_sig = _RcloneSignal()
    _rclone_sig.update.connect(lambda lbl, _: _update_toggle_color_cb(lbl))
    _rclone_sig.run_next.connect(_schedule_rclone_check)
    app.setStyleSheet(GLOBAL_QSS)
    _filter = AppEventFilter(); app.installEventFilter(_filter)
    window = StatusBar(); _main_window = window; window.show(); calculate_time_to_appear(start_time); sys.exit(app.exec())


