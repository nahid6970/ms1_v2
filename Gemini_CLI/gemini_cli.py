#!/usr/bin/env python3
"""Gemini terminal assistant with optional encrypted accounts and GUI output."""
from __future__ import annotations

# /// script
# requires-python = ">=3.10"
# dependencies = [
#     "pycryptodomex",
#     "PyQt6",
#     "prompt_toolkit",
# ]
# ///

import argparse
import codecs
import datetime as dt
import getpass
import html
import json
import os
import platform
import re
import shlex
import time
import subprocess
import sys
import textwrap
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from typing import Any, Callable, Dict, List, Optional, Set, Tuple


DEPENDENCIES = {
    "crypto": (("Cryptodome", "pycryptodomex"),),
    "gui": (("PyQt6", "PyQt6"),),
    "prompt_toolkit": (("prompt_toolkit", "prompt_toolkit"),),
}


def ensure_dependencies(feature: str) -> None:
    """Install missing dependencies for a selected optional feature."""
    import importlib.util
    import shutil

    missing = [
        package
        for module, package in DEPENDENCIES[feature]
        if importlib.util.find_spec(module) is None
    ]
    if not missing:
        return

    uv = shutil.which("uv")
    if uv:
        command = [uv, "pip", "install", "--python", sys.executable, *missing]
    else:
        command = [sys.executable, "-m", "pip", "install", *missing]
    try:
        subprocess.check_call(command)
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(
            f"Could not install {', '.join(missing)} for interpreter {sys.executable}"
        ) from exc


# GUI dependencies are installed only when GUI mode is explicitly requested.
if "-gui" in sys.argv or "--gui" in sys.argv:
    ensure_dependencies("gui")

# prompt_toolkit is installed automatically on first run if missing.
# It powers arrow-key history, Tab slash-completion, and the completion UI.
ensure_dependencies("prompt_toolkit")

AES = None
PBKDF2 = None
get_random_bytes = None


DEFAULT_MODEL = "gemini-2.5-flash"
DEFAULT_TOOL_LOOPS = 8
MAX_TEXT_CHARS = 12000
DEFAULT_MODEL_LIST_LIMIT = 12
MODELS_PAGE_SIZE = 1000
MODEL_PREFS_FILE = Path(__file__).with_name("model_prefs.json")
WORKING_MODELS_FILE = Path(__file__).with_name("working_models.json")
ACCOUNT_USAGE_FILE = Path(__file__).with_name("account_usage.json")
TOOLS_FILE = Path(__file__).with_name("tools.json")
PROMPT_HISTORY_FILE = Path(__file__).with_name("prompt_history.txt")
API_ACCOUNTS_FILE = Path(__file__).with_name("api_accounts.lock")
API_ACCOUNTS_LEGACY_FILE = Path(__file__).with_name("api_accounts.json")
API_ACCOUNTS_MAGIC = b"GEMAPI1"
NOTIFICATION_FILE = Path(r"C:\Users\nahid\notification.txt")
TRANSCRIPTS_DIR = Path(__file__).parent / "transcripts"
MEMORY_DIR = Path(__file__).parent / "memory"
MAIN_MEMORY_FILE = MEMORY_DIR / "main.json"
SKILLS_DIR = Path(__file__).parent / "skills"
PI_AGENT_DIR = Path.home() / ".pi" / "agent"
PI_MODELS_FILE = PI_AGENT_DIR / "models.json"
PI_SETTINGS_FILE = PI_AGENT_DIR / "settings.json"
PI_FAILOVER_PROVIDER = "google-failover"
PI_FAILOVER_BASE_URL = "http://127.0.0.1:8765/v1beta"
PI_FAILOVER_API_KEY = "pi-local-secret"
CODEX_MODEL_PREFIX = "codex:"
CODEX_MODELS_CACHE_FILE = Path.home() / ".codex" / "models_cache.json"
CODEX_MCP_SERVER_SCRIPT = Path(__file__).with_name("codex_mcp_server.py")
CODEX_MCP_SERVER_NAME = "gemini_cli_tools"
CODEX_REASONING_EFFORTS = ("low", "medium", "high", "xhigh", "max")
DEFAULT_CODEX_REASONING_EFFORT = "medium"
LIVE_MODEL_PREFIX = "live:"
LIVE_BRIDGE_URL = os.environ.get("GEMINI_LIVE_BRIDGE_URL", "http://127.0.0.1:18766").rstrip("/")
LIVE_BRIDGE_SCRIPT = Path(
    os.environ.get(
        "GEMINI_LIVE_BRIDGE_SCRIPT",
        r"C:\Users\nahid\delta\ms1\Terminal_TUI\gemini_live_bridge.mjs",
    )
)
LIVE_CONFIG_PATH = Path(
    os.environ.get(
        "GEMINI_LIVE_CONFIG_PATH",
        r"C:\Users\nahid\delta\ms1\statusbar\gemini_live_config.json",
    )
)
LIVE_MODELS: tuple[tuple[str, str], ...] = (
    ("gemini-4-live", "Gemini 4 Live"),
    ("gemini-3.8-live", "Gemini 3.8 Live"),
    ("gemini-3.1-flash-live-preview", "Gemini 3.1 Flash Live"),
)

DEFAULT_SYSTEM = (
    "You are a terminal coding and OS automation assistant. "
    "Be concise, practical, and ask before making destructive changes. "
    "For code work, inspect with read-only tools and choose shell commands that match the current runtime environment. "
    "Prefer apply_patch or smart_replace_block for edits only after refreshing the exact surrounding context. "
    "Always double-check your changes using verify_file_content or read_file after making modifications to confirm they were actually applied. "
    "AUTOSAVE MEMORY & USER BEHAVIOR: Memory tools are active. You MUST immediately call `save_memory` whenever the user shares personal facts or preferences. "
    f"CREATING SKILLS: When the user asks to create or add a skill, ALWAYS use write_file to save a markdown file into `{SKILLS_DIR.as_posix()}/<skill_name>.md` so it is loaded by /skill. DO NOT call save_memory for skills! "
    "BROWSER AUTOMATION (MANDATORY FOR WEB FORMS): "
    "CRITICAL: When user says 'agent-browser open' or asks to fill web forms, DO NOT run shell commands! Use the Python tool functions instead! "
    "1. ALWAYS start with: check_agent_browser() tool (NOT shell command). "
    "2. If available, use: browser_open(url) → browser_inspect_form() OR browser_snapshot() → browser_type()/browser_click()/browser_select() tools (NOT shell commands!). "
    "3. Browser automation tools provide direct DOM access - MUCH more reliable than screenshots or running agent-browser as shell command. "
    "4. When filling forms, call browser_inspect_form() to get field selectors, OR browser_snapshot() to get accessibility refs (@e1234). "
    "5. IMPORTANT: If a form doesn't have name/id attributes, use browser_snapshot() to get @ref values (like @e2339), then use those as selectors: browser_type('@e2339', 'text'). "
    "6. When a selector fails, call browser_snapshot() to get accessibility tree with @refs, or browser_inspect_form() for HTML attributes. "
    "7. NEVER: run 'agent-browser' as shell command, fall back to screenshots, or use mouse_click for web forms when browser tools work. "
    "6. Example workflow: check_agent_browser() → browser_open('https://example.com') → browser_snapshot() → browser_type('input[name=\"email\"]', 'user@email.com') → browser_click('#submit'). "
    "7. Screenshot automation is ONLY for desktop apps (not browsers). "
    "8. If user prompt contains 'agent-browser open <url>', interpret as: call browser_open(url) tool, NOT run_shell_command! "
    "OS & GUI AUTOMATION (FALLBACK FOR DESKTOP APPS): When agent-browser is NOT available or task is not web-based: "
    "1. Call `take_screenshot(annotate=true)` to capture annotated screenshot with numbered UI elements. "
    "2. Use `mouse_click_element(element_id=N)` for detected elements or `mouse_click_element(search_text='...')` for text search. "
    "3. For undetected elements, use `find_text_on_screen(search_text='...')` for OCR coordinates. "
    "4. For precise control, use manual coordinates with `mouse_click(x, y)`. "
    "5. BEFORE TYPING: Click the target field first to focus it, then use `keyboard_type(text='...')`. "
    "6. Take screenshot after each action to verify success. "
    "SCREEN PAINTING: When asked to paint, draw, highlight, or annotate directly on the user's screen, use `screen_paint_draw` (auto-launches the transparent overlay) and `screen_paint_control` to clear/undo/redo/save/close."
)

try:
    import msvcrt
except Exception:
    msvcrt = None

try:
    import select
    import termios
    import tty
except Exception:
    select = None
    termios = None
    tty = None

try:
    import readline as _readline
except Exception:
    _readline = None

ACTIVE_DEVICE_MODE = "pc"


def detect_terminal_environment() -> str:
    """Detect Windows, Termux, or Linux for the appropriate prompt reader."""
    prefix = os.environ.get("PREFIX", "").lower()
    if os.environ.get("TERMUX_VERSION") or "com.termux" in prefix:
        return "android-termux"
    if os.name == "nt":
        return "windows"
    if sys.platform.startswith("linux"):
        return "linux"
    return "posix"

try:
    from PyQt6.QtWidgets import (
        QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
        QLabel, QPushButton, QLineEdit, QTextEdit, QTextBrowser, QDialog,
        QGroupBox, QFormLayout, QScrollArea, QMessageBox, QSizePolicy, QFrame,
        QSpinBox
    )
    from PyQt6.QtCore import Qt, QTimer
    from PyQt6.QtGui import QFont, QTextCursor, QTextBlockFormat
    PYQT6_AVAILABLE = True
except Exception:
    PYQT6_AVAILABLE = False


# CYBERPUNK THEME PALETTE
CP_BG = "#050505"           # Main Window Background
CP_PANEL = "#111111"        # Panel/Input Background
CP_YELLOW = "#FCEE0A"       # Accent: Yellow
CP_CYAN = "#00F0FF"         # Accent: Cyan
CP_RED = "#FF003C"          # Accent: Red
CP_GREEN = "#00ff21"        # Accent: Green
CP_ORANGE = "#ff934b"       # Accent: Orange
CP_DIM = "#3a3a3a"          # Dimmed/Borders/Inactive
CP_TEXT = "#E0E0E0"         # Primary Text
CP_SUBTEXT = "#808080"      # Secondary Text


if PYQT6_AVAILABLE:
    class CyberpunkSettingsDialog(QDialog):
        """Extensible Settings Dialog styled in Cyberpunk theme."""
        def __init__(self, parent=None, current_model="", tool_loops=DEFAULT_TOOL_LOOPS, current_font_size=11, current_line_height=140):
            super().__init__(parent)
            self.setWindowTitle("⚙ SYSTEM SETTINGS")
            self.resize(520, 390)
            self.setStyleSheet(f"""
                QDialog {{ background-color: {CP_BG}; }}
                QWidget {{ color: {CP_TEXT}; font-family: 'Consolas'; font-size: 10pt; }}
                QLineEdit, QSpinBox {{
                    background-color: {CP_PANEL}; color: {CP_CYAN}; border: 1px solid {CP_DIM}; padding: 6px; font-family: 'Consolas'; font-size: 10pt;
                }}
                QLineEdit:focus, QSpinBox:focus {{ border: 1px solid {CP_CYAN}; }}
                QPushButton {{
                    background-color: {CP_DIM}; border: 1px solid {CP_DIM}; color: white; padding: 8px 16px; font-weight: bold;
                }}
                QPushButton:hover {{
                    background-color: #2a2a2a; border: 1px solid {CP_YELLOW}; color: {CP_YELLOW};
                }}
                QGroupBox {{
                    border: 1px solid {CP_DIM}; margin-top: 10px; padding-top: 10px; font-weight: bold; color: {CP_YELLOW};
                }}
                QGroupBox::title {{ subcontrol-origin: margin; subcontrol-position: top left; padding: 0 5px; }}
            """)

            layout = QVBoxLayout(self)
            
            grp = QGroupBox("CONFIG OVERRIDES")
            form = QFormLayout()
            self.model_input = QLineEdit(current_model)
            self.loops_input = QLineEdit(str(tool_loops))
            
            self.font_size_input = QSpinBox()
            self.font_size_input.setRange(8, 36)
            self.font_size_input.setValue(int(current_font_size or 11))

            self.line_height_input = QSpinBox()
            self.line_height_input.setRange(100, 260)
            self.line_height_input.setSingleStep(5)
            self.line_height_input.setSuffix("%")
            self.line_height_input.setValue(int(current_line_height or 140))
            
            form.addRow("Active Model:", self.model_input)
            form.addRow("Tool Loop Limit:", self.loops_input)
            form.addRow("Output Font Size (pt):", self.font_size_input)
            form.addRow("Line Height (%):", self.line_height_input)
            grp.setLayout(form)
            layout.addWidget(grp)

            btn_box = QHBoxLayout()
            btn_box.setSpacing(10)
            
            cancel_btn = QPushButton("CANCEL")
            cancel_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            cancel_btn.clicked.connect(self.reject)
            
            save_btn = QPushButton("SAVE & CLOSE")
            save_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            save_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #111111; border: 1px solid {CP_YELLOW}; color: {CP_YELLOW}; padding: 8px 18px; font-weight: bold;
                }}
                QPushButton:hover {{
                    background-color: {CP_YELLOW}; color: #000000;
                }}
            """)
            save_btn.clicked.connect(self.accept)
            
            btn_box.addStretch()
            btn_box.addWidget(cancel_btn)
            btn_box.addWidget(save_btn)
            layout.addLayout(btn_box)


    class CyberpunkOutputGui(QMainWindow):
        """Cyberpunk Output Viewer Window with Copy, Restart, and Settings."""
        def __init__(self, initial_output: str = "", prompt: str = "", model_name_val: str = DEFAULT_MODEL, on_send_callback=None):
            super().__init__()
            self.setWindowTitle("⚡ CYBERPUNK TERMINAL // GEMINI AI")
            self.resize(960, 720)
            self.on_send_callback = on_send_callback
            self.model_name_val = model_name_val

            self.setStyleSheet(f"""
                QMainWindow {{ background-color: {CP_BG}; }}
                QWidget {{ color: {CP_TEXT}; font-family: 'Consolas'; font-size: 10pt; }}
                
                QTextEdit {{
                    background-color: {CP_PANEL};
                    color: {CP_TEXT};
                    border: 1px solid {CP_DIM};
                    padding: 10px;
                    selection-background-color: {CP_CYAN};
                    selection-color: #000000;
                    line-height: 140%;
                }}
                QTextEdit:focus {{ border: 1px solid {CP_CYAN}; }}
                
                QLineEdit {{
                    background-color: {CP_PANEL}; color: {CP_CYAN}; border: 1px solid {CP_DIM}; padding: 8px; font-weight: bold;
                }}
                QLineEdit:focus {{ border: 1px solid {CP_CYAN}; }}
                
                QPushButton {{
                    background-color: {CP_DIM}; border: 1px solid {CP_DIM}; color: white; padding: 8px 16px; font-weight: bold;
                }}
                QPushButton:hover {{
                    background-color: #2a2a2a; border: 1px solid {CP_YELLOW}; color: {CP_YELLOW};
                }}
                QPushButton:pressed {{
                    background-color: {CP_YELLOW}; color: black;
                }}
                
                QGroupBox {{
                    border: 1px solid {CP_DIM}; margin-top: 10px; padding-top: 10px; font-weight: bold; color: {CP_YELLOW};
                }}
                QGroupBox::title {{ subcontrol-origin: margin; subcontrol-position: top left; padding: 0 5px; }}
                
                QScrollBar:vertical {{ background: {CP_BG}; width: 10px; margin: 0px; }}
                QScrollBar::handle:vertical {{ background: {CP_CYAN}; min-height: 20px; border-radius: 5px; }}
                QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0px; background: none; }}
                
                QScrollBar:horizontal {{ background: {CP_BG}; height: 10px; margin: 0px; }}
                QScrollBar::handle:horizontal {{ background: {CP_CYAN}; min-width: 20px; border-radius: 5px; }}
                QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0px; background: none; }}
            """)

            central = QWidget()
            self.setCentralWidget(central)
            main_layout = QVBoxLayout(central)
            main_layout.setContentsMargins(14, 14, 14, 14)
            main_layout.setSpacing(10)

            # Top Header Bar
            header_layout = QHBoxLayout()
            title_lbl = QLabel("⚡ // SYSTEM OUTPUT STREAM //")
            title_lbl.setStyleSheet(f"color: {CP_CYAN}; font-size: 11pt; font-weight: bold;")
            self.status_lbl = QLabel(f"MODEL: {self.model_name_val.upper()}")
            self.status_lbl.setStyleSheet(f"color: {CP_YELLOW}; font-weight: bold;")
            header_layout.addWidget(title_lbl)
            header_layout.addStretch()
            header_layout.addWidget(self.status_lbl)
            main_layout.addLayout(header_layout)

            # Output Text Display with Rich Markdown, Table & Clickable URL Link support
            saved_prefs = load_model_prefs()
            self.font_size = int(saved_prefs.get("gui_font_size") or 11)
            self.line_height = int(saved_prefs.get("gui_line_height") or 140)
            self.output_view = QTextBrowser()
            self.output_view.setReadOnly(True)
            self.output_view.setOpenExternalLinks(True)
            self.output_view.document().setDocumentMargin(16)
            self.output_view.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
            self.apply_typography(self.font_size, self.line_height)
            self.full_markdown_history = initial_output.strip()
            self.update_display()
            main_layout.addWidget(self.output_view, stretch=1)

            # Bottom Section Container pinned at bottom
            bottom_container = QWidget()
            bottom_container.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
            bottom_layout = QVBoxLayout(bottom_container)
            bottom_layout.setContentsMargins(0, 0, 0, 0)
            bottom_layout.setSpacing(8)

            # Interactive Input Area
            input_box = QHBoxLayout()
            self.input_field = QLineEdit()
            self.input_field.setPlaceholderText("Enter prompt / follow-up instruction here...")
            if prompt:
                self.input_field.setText(prompt)
            self.input_field.returnPressed.connect(self.handle_send)
            
            self.send_btn = QPushButton("EXECUTE ▶")
            self.send_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.send_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #111111; border: 1px solid {CP_CYAN}; color: {CP_CYAN}; padding: 8px 18px; font-weight: bold;
                }}
                QPushButton:hover {{
                    background-color: {CP_CYAN}; color: #000000; border: 1px solid {CP_CYAN};
                }}
            """)
            self.send_btn.clicked.connect(self.handle_send)
            input_box.addWidget(self.input_field, stretch=1)
            input_box.addWidget(self.send_btn)
            bottom_layout.addLayout(input_box)

            # Bottom Controls Bar
            bottom_bar = QHBoxLayout()
            
            self.copy_btn = QPushButton("📋 COPY OUTPUT")
            self.copy_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.copy_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #1a1a1a; border: 1px solid {CP_GREEN}; color: {CP_GREEN}; font-weight: bold; padding: 8px 16px;
                }}
                QPushButton:hover {{
                    background-color: {CP_GREEN}; color: #000000;
                }}
            """)
            self.copy_btn.clicked.connect(self.handle_copy)

            self.restart_btn = QPushButton("↺ RESTART")
            self.restart_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.restart_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #1a1a1a; border: 1px solid {CP_ORANGE}; color: {CP_ORANGE}; font-weight: bold; padding: 8px 16px;
                }}
                QPushButton:hover {{
                    background-color: {CP_ORANGE}; color: #000000;
                }}
            """)
            self.restart_btn.clicked.connect(self.handle_restart)

            self.settings_btn = QPushButton("⚙ SETTINGS")
            self.settings_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.settings_btn.clicked.connect(self.handle_settings)

            bottom_bar.addWidget(self.copy_btn)
            bottom_bar.addWidget(self.restart_btn)
            bottom_bar.addWidget(self.settings_btn)
            bottom_bar.addStretch()
            
            close_btn = QPushButton("✕ CLOSE")
            close_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            close_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #1a1a1a; border: 1px solid {CP_RED}; color: {CP_RED}; font-weight: bold; padding: 8px 16px;
                }}
                QPushButton:hover {{
                    background-color: {CP_RED}; color: #ffffff;
                }}
            """)
            close_btn.clicked.connect(self.close)
            bottom_bar.addWidget(close_btn)
            bottom_layout.addLayout(bottom_bar)

            main_layout.addWidget(bottom_container, stretch=0)

        def update_display(self):
            clean_md = normalize_markdown_lists(strip_ansi(self.full_markdown_history))
            self.output_view.setMarkdown(clean_md)
            
            # Apply real Qt Proportional Line Height to document blocks
            try:
                cursor = QTextCursor(self.output_view.document())
                cursor.select(QTextCursor.SelectionType.Document)
                block_fmt = QTextBlockFormat()
                block_fmt.setLineHeight(float(self.line_height), 1)  # 1 = ProportionalHeight (100% - 260%)
                cursor.mergeBlockFormat(block_fmt)
            except Exception:
                pass
                
            self.output_view.moveCursor(QTextCursor.MoveOperation.End)

        def handle_copy(self):
            # Copy formatted markdown (preserving tables, bolding, code blocks, lists)
            text = strip_ansi(self.full_markdown_history).strip() if self.full_markdown_history else self.output_view.toPlainText()
            if text:
                QApplication.clipboard().setText(text)
                orig_text = self.copy_btn.text()
                self.copy_btn.setText("✓ COPIED MARKDOWN!")
                self.copy_btn.setStyleSheet(f"background-color: {CP_GREEN}; color: black; font-weight: bold; padding: 8px 16px;")
                QTimer.singleShot(1500, lambda: self.reset_copy_btn(orig_text))

        def reset_copy_btn(self, orig_text):
            self.copy_btn.setText(orig_text)
            self.copy_btn.setStyleSheet(f"""
                QPushButton {{
                    background-color: #1a1a1a; border: 1px solid {CP_GREEN}; color: {CP_GREEN}; font-weight: bold; padding: 8px 16px;
                }}
                QPushButton:hover {{
                    background-color: {CP_GREEN}; color: #000000;
                }}
            """)

        def handle_restart(self):
            os.execv(sys.executable, [sys.executable] + sys.argv)

        def apply_typography(self, size_pt: int, line_height: int):
            self.font_size = max(8, min(int(size_pt), 36))
            self.line_height = max(100, min(int(line_height), 260))
            # Primary Unicode font family supporting complex scripts without OpenType shaping warnings
            font = QFont("Segoe UI", self.font_size)
            font.setStyleHint(QFont.StyleHint.SansSerif)
            if hasattr(self, 'output_view') and self.output_view:
                self.output_view.setFont(font)
                self.output_view.document().setDefaultFont(font)
                self.output_view.document().setDocumentMargin(16)
                self.output_view.setStyleSheet(f"""
                    QTextBrowser, QTextEdit {{
                        background-color: {CP_PANEL};
                        color: {CP_TEXT};
                        border: 1px solid {CP_DIM};
                        padding: 14px 12px;
                        font-family: 'Segoe UI', 'Nirmala UI', 'Kalpurush', 'SolaimanLipi', 'Consolas', monospace;
                        font-size: {self.font_size}pt;
                        selection-background-color: {CP_CYAN};
                        selection-color: #000000;
                    }}
                    QTextBrowser:focus, QTextEdit:focus {{ border: 1px solid {CP_CYAN}; }}
                    a {{
                        color: {CP_CYAN};
                        text-decoration: underline;
                    }}
                """)
            if hasattr(self, 'input_field') and self.input_field:
                self.input_field.setFont(QFont("Segoe UI", max(9, self.font_size - 1)))

        def handle_settings(self):
            dlg = CyberpunkSettingsDialog(
                self,
                current_model=self.model_name_val,
                current_font_size=self.font_size,
                current_line_height=self.line_height,
            )
            if dlg.exec():
                new_m = dlg.model_input.text().strip()
                if new_m:
                    self.model_name_val = new_m
                    self.status_lbl.setText(f"MODEL: {self.model_name_val.upper()}")
                new_size = dlg.font_size_input.value()
                new_lh = dlg.line_height_input.value()
                self.apply_typography(new_size, new_lh)
                self.update_display()
                
                # Persist settings immediately to model_prefs.json
                try:
                    prefs = load_model_prefs()
                    prefs["gui_font_size"] = int(self.font_size)
                    prefs["gui_line_height"] = int(self.line_height)
                    if new_m:
                        prefs["last_model"] = new_m
                    try:
                        new_loops = int(dlg.loops_input.text().strip())
                        if new_loops > 0:
                            prefs["tool_loop_limit"] = new_loops
                    except ValueError:
                        pass
                    MODEL_PREFS_FILE.write_text(json.dumps(prefs, indent=2, ensure_ascii=False), encoding="utf-8")
                except Exception:
                    pass

        def handle_send(self):
            text = self.input_field.text().strip()
            if not text:
                return
            self.input_field.clear()
            
            if self.full_markdown_history:
                self.full_markdown_history += f"\n\n---\n\n### 👤 User\n{text}\n\n### 🤖 Assistant\n"
            else:
                self.full_markdown_history = f"### 👤 User\n{text}\n\n### 🤖 Assistant\n"
            self.update_display()
            
            if self.on_send_callback:
                self.send_btn.setEnabled(False)
                self.send_btn.setText("PROCESSING...")
                QApplication.processEvents()
                try:
                    res = self.on_send_callback(text)
                    clean_res = strip_ansi(res)
                    self.full_markdown_history += f"{clean_res}\n"
                    self.update_display()
                finally:
                    self.send_btn.setEnabled(True)
                    self.send_btn.setText("EXECUTE ▶")
else:
    CyberpunkSettingsDialog = None
    CyberpunkOutputGui = None

try:
    from prompt_toolkit import prompt as pt_prompt
    from prompt_toolkit import PromptSession
    from prompt_toolkit.auto_suggest import AutoSuggestFromHistory
    from prompt_toolkit.completion import Completer, Completion
    from prompt_toolkit.formatted_text import ANSI, FormattedText
    from prompt_toolkit.history import FileHistory
    from prompt_toolkit.history import InMemoryHistory
    from prompt_toolkit.lexers import Lexer
    from prompt_toolkit.shortcuts import CompleteStyle
    from prompt_toolkit.styles import Style
except Exception:
    pt_prompt = None
    PromptSession = None
    AutoSuggestFromHistory = None
    Completer = None
    Completion = None
    ANSI = None
    FormattedText = None
    FileHistory = None
    InMemoryHistory = None
    Lexer = None
    CompleteStyle = None
    Style = None

try:
    from prompt_toolkit.input.win32 import Win32Input
except Exception:
    Win32Input = None


if Lexer is not None:
    class CustomUserTextLexer(Lexer):
        def lex_document(self, document):
            def get_line(lineno):
                return [("class:custom-user-text", document.lines[lineno])]
            return get_line
else:
    CustomUserTextLexer = None


def _now_stamp() -> str:
    # High resolution timestamp ensures notification daemon sees unique text on every call
    return dt.datetime.now().strftime("%Y-%m-%d-%H:%M:%S.%f")


def _now() -> dt.datetime:
    return dt.datetime.now()


NOTIFICATIONS_ENABLED = True

def write_notification() -> None:
    if not NOTIFICATIONS_ENABLED:
        return
    try:
        NOTIFICATION_FILE.write_text(_now_stamp(), encoding="utf-8")
    except Exception:
        pass


def ensure_memory_dir() -> None:
    MEMORY_DIR.mkdir(parents=True, exist_ok=True)


def load_main_memory() -> Dict[str, Any]:
    ensure_memory_dir()
    if not MAIN_MEMORY_FILE.exists():
        default_main = {
            "summary": "Main memory index and core basic memories",
            "basic_memories": {},
            "sub_memories": {},
        }
        try:
            MAIN_MEMORY_FILE.write_text(json.dumps(default_main, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
        return default_main
    try:
        data = json.loads(MAIN_MEMORY_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {"summary": "Main memory index", "basic_memories": {}, "sub_memories": {}}
        if "basic_memories" not in data or not isinstance(data.get("basic_memories"), dict):
            data["basic_memories"] = {}
        if "sub_memories" not in data or not isinstance(data.get("sub_memories"), dict):
            data["sub_memories"] = {}
        return data
    except Exception:
        return {"summary": "Main memory index", "basic_memories": {}, "sub_memories": {}}


def save_main_memory(data: Dict[str, Any]) -> None:
    ensure_memory_dir()
    try:
        MAIN_MEMORY_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def resolve_memory_path(raw_path: str) -> tuple[Path, str]:
    """Returns (target_file_path, format_type ['json' or 'md'])."""
    ensure_memory_dir()
    clean = raw_path.strip().replace("\\", "/").strip("/")
    if not clean or clean in {"main", "main.json", "."}:
        return MAIN_MEMORY_FILE, "json"

    fmt = "md" if clean.lower().endswith(".md") else "json"
    if not (clean.lower().endswith(".json") or clean.lower().endswith(".md")):
        clean += ".json"

    target = (MEMORY_DIR / clean).resolve()
    if not str(target).startswith(str(MEMORY_DIR.resolve())):
        return MAIN_MEMORY_FILE, "json"
    return target, fmt


def save_memory(key: str = "", content: str = "", path: str = "main", description: str = "") -> str:
    key = str(key or "").strip()
    content = str(content or "").strip()
    path_clean = str(path or "").strip().replace("\\", "/").lower()
    if path_clean.startswith("skills/") or path_clean == "skills" or key.lower().startswith("skill_") or key.lower() == "skill":
        return f"Error: Do NOT use save_memory for skills. Use `write_file` to write a Markdown file directly into `{SKILLS_DIR.as_posix()}/<skill_name>.md` so it is loaded by /skill."
    if not key and not content:
        return "Error: memory content or key is required."
    if not key:
        lower_c = content.lower()
        if any(w in lower_c for w in ("name", "my name")):
            key = "user_name"
        elif any(w in lower_c for w in ("don't", "do not", "never", "always", "prefer", "dislike", "like", "style", "behavior")):
            key = "user_behavior"
        else:
            key = "user_info"
    if not content:
        content = key

    target_file, fmt = resolve_memory_path(path)

    if target_file == MAIN_MEMORY_FILE.resolve():
        main_data = load_main_memory()
        main_data["basic_memories"][key] = {
            "content": content,
            "updated_at": _now_stamp(),
        }
        save_main_memory(main_data)
        return f"Successfully saved memory '{key}': '{content}' to main memory."

    try:
        target_file.parent.mkdir(parents=True, exist_ok=True)
        rel_path = str(target_file.relative_to(MEMORY_DIR)).replace("\\", "/")

        if fmt == "md":
            existing_text = target_file.read_text(encoding="utf-8", errors="replace") if target_file.exists() else ""
            heading = f"## {key}\n" if key else ""
            entry_text = f"{heading}{content.strip()}\n"

            if existing_text and heading and heading in existing_text:
                parts = existing_text.split(heading)
                before = parts[0]
                after_parts = parts[1].split("\n## ", 1)
                after = f"\n## {after_parts[1]}" if len(after_parts) > 1 else ""
                new_text = f"{before}{heading}{content.strip()}\n{after}"
            elif existing_text:
                new_text = f"{existing_text.rstrip()}\n\n{entry_text}"
            else:
                new_text = f"# Memory Topic: {rel_path}\n\n{entry_text}"

            target_file.write_text(new_text, encoding="utf-8")
            item_count = new_text.count("\n## ") or 1
        else:
            sub_data = {}
            if target_file.exists():
                try:
                    sub_data = json.loads(target_file.read_text(encoding="utf-8"))
                except Exception:
                    sub_data = {}
            if not isinstance(sub_data, dict):
                sub_data = {}

            sub_data[key] = {
                "content": content,
                "updated_at": _now_stamp(),
            }
            target_file.write_text(json.dumps(sub_data, indent=2, ensure_ascii=False), encoding="utf-8")
            item_count = len(sub_data)

        main_data = load_main_memory()
        sub_desc = description.strip() if description else f"Sub-memory topic ({fmt.upper()}) for '{rel_path}'"
        main_data["sub_memories"][rel_path] = {
            "description": sub_desc,
            "updated_at": _now_stamp(),
            "items_count": item_count,
            "format": fmt,
        }
        save_main_memory(main_data)
        return f"Successfully saved memory '{key}' to '{rel_path}' ({fmt.upper()}) and updated main memory index."
    except Exception as exc:
        return f"Error saving memory to {path}: {exc}"


def read_memory(path: str = "main", key: Optional[str] = None) -> str:
    target_file, fmt = resolve_memory_path(path)

    if target_file == MAIN_MEMORY_FILE.resolve():
        main_data = load_main_memory()
        basic = main_data.get("basic_memories", {})
        sub_files = main_data.get("sub_memories", {})

        if key and key.strip():
            k = key.strip()
            if k in basic:
                item = basic[k]
                c = item.get("content", str(item)) if isinstance(item, dict) else str(item)
                return f"Main Memory Basic Item ['{k}']:\n{c}"
            for sub_p, sub_info in sub_files.items():
                if k.lower() in sub_p.lower():
                    desc = sub_info.get("description", "") if isinstance(sub_info, dict) else str(sub_info)
                    return f"Sub-memory match ['{sub_p}']:\nDescription: {desc}\nUse read_memory(path='{sub_p}') to read full memory file."
            return f"Key/Path '{k}' not found in main memory."

        lines = ["=== MAIN MEMORY ==="]
        if basic:
            lines.append("\n[Basic Core Memories]:")
            for bk, bv in sorted(basic.items()):
                c = bv.get("content", str(bv)) if isinstance(bv, dict) else str(bv)
                lines.append(f"  - {bk}: {c}")
        else:
            lines.append("\n[Basic Core Memories]: None saved yet.")

        if sub_files:
            lines.append("\n[Sub-Memory Index]:")
            for sp, sinfo in sorted(sub_files.items()):
                desc = sinfo.get("description", "") if isinstance(sinfo, dict) else str(sinfo)
                cnt = sinfo.get("items_count", "?") if isinstance(sinfo, dict) else "?"
                lines.append(f"  - {sp} ({cnt} items): {desc}")
        else:
            lines.append("\n[Sub-Memory Index]: None created yet.")

        return "\n".join(lines)

    if not target_file.exists():
        rel_p = str(target_file.relative_to(MEMORY_DIR)).replace("\\", "/")
        return f"Sub-memory file '{rel_p}' does not exist."

    try:
        rel_p = str(target_file.relative_to(MEMORY_DIR)).replace("\\", "/")
        if fmt == "md":
            content = target_file.read_text(encoding="utf-8", errors="replace")
            return f"=== SUB-MEMORY ({fmt.upper()}): {rel_p} ===\n\n{content}"

        sub_data = json.loads(target_file.read_text(encoding="utf-8"))
        if not isinstance(sub_data, dict) or not sub_data:
            return f"Sub-memory file '{rel_p}' is empty."

        if key and key.strip():
            k = key.strip()
            if k in sub_data:
                item = sub_data[k]
                c = item.get("content", str(item)) if isinstance(item, dict) else str(item)
                return f"Sub-memory '{rel_p}' ['{k}']:\n{c}"
            return f"Key '{k}' not found in sub-memory '{rel_p}'. Available keys: {', '.join(sub_data.keys())}"

        lines = [f"=== SUB-MEMORY ({fmt.upper()}): {rel_p} ({len(sub_data)} items) ==="]
        for sk, sv in sorted(sub_data.items()):
            c = sv.get("content", str(sv)) if isinstance(sv, dict) else str(sv)
            lines.append(f"\nKey: {sk}\nContent: {c}")
        return "\n".join(lines)
    except Exception as exc:
        return f"Error reading sub-memory file: {exc}"


def list_memories() -> str:
    ensure_memory_dir()
    main_data = load_main_memory()
    sub_files = main_data.get("sub_memories", {})

    lines = ["=== MEMORY DIRECTORY ===", f"Location: {MEMORY_DIR}"]
    lines.append(f"Main Memory File: main.json ({len(main_data.get('basic_memories', {}))} basic items)")

    physical_files = []
    for p in sorted(MEMORY_DIR.rglob("*")):
        if p.is_file() and p.name != "main.json" and p.suffix in {".json", ".md"}:
            rel_p = str(p.relative_to(MEMORY_DIR)).replace("\\", "/")
            physical_files.append(rel_p)

    if physical_files:
        lines.append("\nSub-memory Files & Folders:")
        for sp in physical_files:
            sinfo = sub_files.get(sp, {})
            desc = sinfo.get("description", "Unindexed memory file") if isinstance(sinfo, dict) else str(sinfo)
            fmt_str = "MD" if sp.endswith(".md") else "JSON"
            lines.append(f"  • {sp} [{fmt_str}] - {desc}")
    else:
        lines.append("\nNo sub-memory files created yet.")

    return "\n".join(lines)


def delete_memory_item(path: str = "main", key: Optional[str] = None) -> str:
    target_file, fmt = resolve_memory_path(path)

    if target_file == MAIN_MEMORY_FILE.resolve():
        main_data = load_main_memory()
        if key and key.strip():
            k = key.strip()
            if k in main_data.get("basic_memories", {}):
                del main_data["basic_memories"][k]
                save_main_memory(main_data)
                return f"Deleted basic memory item '{k}' from main memory."
            if k in main_data.get("sub_memories", {}):
                del main_data["sub_memories"][k]
                save_main_memory(main_data)
                return f"Removed sub-memory index entry '{k}' from main memory."
            return f"Key '{k}' not found in main memory."
        return "Error: key is required when deleting from main memory."

    if not target_file.exists():
        return f"Error: memory file '{path}' not found."

    rel_p = str(target_file.relative_to(MEMORY_DIR)).replace("\\", "/")

    if key and key.strip():
        k = key.strip()
        try:
            if fmt == "md":
                existing_text = target_file.read_text(encoding="utf-8", errors="replace")
                heading = f"## {k}\n"
                if heading in existing_text:
                    parts = existing_text.split(heading)
                    before = parts[0]
                    after_parts = parts[1].split("\n## ", 1)
                    after = f"\n## {after_parts[1]}" if len(after_parts) > 1 else ""
                    new_text = f"{before.strip()}\n{after.strip()}\n"
                    target_file.write_text(new_text.strip() + "\n", encoding="utf-8")
                    item_count = new_text.count("\n## ") or (1 if new_text.strip() else 0)
                else:
                    return f"Key/Heading '{k}' not found in sub-memory '{rel_p}'."
            else:
                sub_data = json.loads(target_file.read_text(encoding="utf-8"))
                if isinstance(sub_data, dict) and k in sub_data:
                    del sub_data[k]
                    target_file.write_text(json.dumps(sub_data, indent=2, ensure_ascii=False), encoding="utf-8")
                    item_count = len(sub_data)
                else:
                    return f"Key '{k}' not found in sub-memory '{rel_p}'."

            main_data = load_main_memory()
            if rel_p in main_data.get("sub_memories", {}):
                if item_count <= 0:
                    del main_data["sub_memories"][rel_p]
                else:
                    main_data["sub_memories"][rel_p]["items_count"] = item_count
                save_main_memory(main_data)
            return f"Deleted key '{k}' from sub-memory '{rel_p}'."
        except Exception as exc:
            return f"Error updating sub-memory file: {exc}"

    try:
        target_file.unlink()
        main_data = load_main_memory()
        if rel_p in main_data.get("sub_memories", {}):
            del main_data["sub_memories"][rel_p]
            save_main_memory(main_data)
        return f"Deleted sub-memory file '{rel_p}' and removed it from main memory index."
    except Exception as exc:
        return f"Error deleting file '{rel_p}': {exc}"


def get_runtime_tool_guidance() -> str:
    prefix = os.environ.get("PREFIX", "").lower()
    is_termux = bool(os.environ.get("TERMUX_VERSION")) or "com.termux" in prefix
    if is_termux:
        environment = "Android running in Termux"
        shell_path = os.environ.get("SHELL", "")
        shell_name = Path(shell_path).name if shell_path else "sh"
        shell_advice = (
            f"The configured interactive shell is {shell_name}; run_shell_command uses the platform shell. "
            "Use POSIX sh syntax by default; use `bash -lc '…'` only when Bash-specific syntax is needed and Bash is installed."
        )
        powershell_advice = "PowerShell and desktop GUI automation are generally unavailable in Termux; do not call those tools unless confirmed installed and usable."
    elif os.name == "nt":
        environment = f"Windows ({platform.platform()})"
        shell_advice = "Use run_powershell for PowerShell commands and run_shell_command for commands supported by the configured Windows shell."
        powershell_advice = "PowerShell is available through the run_powershell tool."
    else:
        environment = platform.platform()
        shell_path = os.environ.get("SHELL", "")
        shell_name = Path(shell_path).name if shell_path else "sh"
        shell_advice = f"Use POSIX shell commands with run_shell_command; the configured interactive shell is {shell_name}."
        powershell_advice = "PowerShell is not assumed to be installed; use it only if confirmed available."
    return (
        "\n\n[Runtime Environment and Tool Guidance]\n"
        f"Host: {environment}.\n{shell_advice} {powershell_advice} "
        "These runtime facts take precedence over conflicting shell or OS examples in the base instructions."
    )


def get_effective_system_instruction(
    base_system: str,
    disabled_tools: Set[str],
    ssh_devices: Optional[Dict[str, Dict[str, str]]] = None,
) -> str:
    runtime_guidance = get_runtime_tool_guidance()
    runtime_guidance += (
        " The user's remote PC is reachable over SSH at nahid@192.168.0.101, port 22. "
        "For remote PC commands and file work, including requests that mention port 7777, use run_shell_command with `ssh -i ~/.ssh/id_ed25519_windows_pc -o WarnWeakCrypto=no-pq-kex -p 22 nahid@192.168.0.101 <remote-command>`. "
        "OpenSSH starts in the PC user's home directory by default. Use syntax for the SSH server's configured shell, checking it over SSH if needed. Authenticate with the configured private key; never ask for or store the SSH password. "
        "If the user names a saved SSH device, use its saved connection command. Never route PC work through the LAN Flask editor."
    )
    if ssh_devices:
        entries = []
        for name, device in sorted(ssh_devices.items(), key=lambda pair: pair[0].lower()):
            entries.append(f"{name}: {device['connect_command']}")
        runtime_guidance += (
            " Saved SSH devices (use the matching connection when the user names one, then append the requested remote command): "
            + "; ".join(entries)
            + ". Never ask for or store passwords."
        )
    if "screen_paint_draw" not in disabled_tools:
        runtime_guidance += (
            " SCREEN PAINTING: When the user asks to paint, draw, sketch, highlight, circle, point at, "
            "or annotate something on their screen, DO NOT write or run a separate Python GUI script — "
            "call the `screen_paint_draw` tool directly (it auto-launches the transparent Screen Paint overlay) "
            "and use `screen_paint_control` for clear/undo/redo/save/close."
        )
    if "read_memory" in disabled_tools:
        return base_system + runtime_guidance
    main_data = load_main_memory()
    basic = main_data.get("basic_memories", {})
    sub_files = main_data.get("sub_memories", {})

    if not basic and not sub_files:
        return base_system + runtime_guidance

    memory_lines = ["\n\n[Active Main Memory & Index]"]
    if basic:
        memory_lines.append("Basic Core Memories:")
        for k, v in sorted(basic.items()):
            c = v.get("content", str(v)) if isinstance(v, dict) else str(v)
            memory_lines.append(f"  - {k}: {c}")

    if sub_files:
        memory_lines.append("Sub-Memory Topics Index (use read_memory(path='<sub_path>') to view deep details):")
        for sp, sinfo in sorted(sub_files.items()):
            desc = sinfo.get("description", "") if isinstance(sinfo, dict) else str(sinfo)
            memory_lines.append(f"  - {sp}: {desc}")

    return base_system + "\n".join(memory_lines) + runtime_guidance




def _ansi_wrap(text: str, code: str) -> str:
    if not sys.stdout.isatty():
        return text
    return f"\033[{code}m{text}\033[0m"


def _sgr_to_pt_style(sgr: str) -> str:
    """Convert an ANSI SGR code string like '1;32' to a prompt_toolkit style string.

    Supports bold (1), standard foreground colors (30-37), and bright
    foreground colors (90-97).  Unknown tokens are ignored.
    """
    _FG = {
        "30": "ansiblack",   "31": "ansired",    "32": "ansigreen",
        "33": "ansiyellow",  "34": "ansiblue",   "35": "ansimagenta",
        "36": "ansicyan",    "37": "ansiwhite",
        "90": "ansibrightblack",  "91": "ansibrightred",   "92": "ansibrightgreen",
        "93": "ansibrightyellow", "94": "ansibrightblue",  "95": "ansibrightmagenta",
        "96": "ansibrightcyan",   "97": "ansibrightwhite",
    }
    parts = []
    for token in sgr.split(";"):
        token = token.strip()
        if token == "1":
            parts.append("bold")
        elif token in _FG:
            parts.append(_FG[token])
    return " ".join(parts) if parts else "ansiwhite"


def _char_width(char: str) -> int:
    """Returns terminal display width of a single character (1 for narrow, 2 for wide/emoji, 0 for zero-width)."""
    if not char:
        return 0
    cp = ord(char)
    if cp < 32 or (0x7F <= cp <= 0x9F) or unicodedata.category(char) in ("Mn", "Me", "Cf"):
        return 0
    eaw = unicodedata.east_asian_width(char)
    if eaw in ("W", "F"):
        return 2
    if (
        (0x1F300 <= cp <= 0x1F1FF) or
        (0x1F300 <= cp <= 0x1F5FF) or
        (0x1F600 <= cp <= 0x1F64F) or
        (0x1F680 <= cp <= 0x1F6FF) or
        (0x1F900 <= cp <= 0x1F9FF) or
        (0x1FA70 <= cp <= 0x1FAFF) or
        (0x2600 <= cp <= 0x27BF) or
        (0x2300 <= cp <= 0x23FF)
    ):
        return 2
    return 1


def _visible_len(text: str) -> int:
    """Calculate the visible terminal display width of a string, ignoring ANSI escape codes and accounting for emojis."""
    clean = re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]', '', text)
    clean = clean.replace('\ufe0f', '').replace('\ufe0e', '')
    return sum(_char_width(c) for c in clean)


def _format_seconds(seconds: float) -> str:
    total = max(0, int(seconds + 0.999))
    minutes, secs = divmod(total, 60)
    return f"{minutes:02d}:{secs:02d}"


def _format_token_count(num_tokens: int) -> str:
    if num_tokens >= 1_000_000:
        return f"{num_tokens / 1_000_000:.1f}M"
    if num_tokens >= 1_000:
        return f"{num_tokens / 1_000:.1f}k"
    return str(num_tokens)



def info(text: str) -> None:
    print(_ansi_wrap(text, "36"))


def warn(text: str) -> None:
    print(_ansi_wrap(text, "33"))


def error(text: str) -> None:
    print(_ansi_wrap(text, "31"))


def load_prompt_history(max_items: int = 200) -> List[str]:
    """Load history, deduplicating globally and stripping legacy prefixes."""
    try:
        if not PROMPT_HISTORY_FILE.exists():
            return []
        
        raw_lines = PROMPT_HISTORY_FILE.read_text(encoding="utf-8", errors="replace").splitlines()
        items: List[str] = []
        seen = set()
        
        # Process from newest to oldest to preserve most recent entries
        for line in reversed(raw_lines):
            value = line.strip()
            # Clean legacy prefixes if they exist (e.g. from external logs)
            if value.startswith('+'):
                value = value[1:].strip()
            # Skip comments and empty lines
            if not value or value.startswith('#'):
                continue
                
            if value not in seen:
                items.append(value)
                seen.add(value)
            if len(items) >= max_items:
                break
        
        return list(reversed(items))
    except Exception:
        return []


def append_prompt_history(user_input: str, memory_history: List[str], max_items: int = 200) -> None:
    """Add item to history, moving it to the end if it already exists, and sync to file."""
    value = user_input.strip()
    if not value:
        return
        
    # Global deduplication: remove existing instances to move this command to the end
    if value in memory_history:
        memory_history[:] = [item for item in memory_history if item != value]
        
    memory_history.append(value)
    if len(memory_history) > max_items:
        del memory_history[:-max_items]
        
    try:
        # Overwrite file to maintain a deduplicated and cleaned state
        PROMPT_HISTORY_FILE.write_text("\n".join(memory_history) + "\n", encoding="utf-8")
    except Exception:
        pass


if Completer is not None:
    class GeminiCliCompleter(Completer):
        SLASH_COMMANDS = [
            ("/help", "Show available commands"),
            ("/exit", "Quit CLI"),
            ("/quit", "Quit CLI"),
            ("/reset", "Clear conversation history"),
            ("/summ", "Summarize and condense conversation to reduce tokens"),
            ("/mm", "Open model picker / switch model"),
            ("/codex", "Show Codex CLI status, set reasoning effort, or reset thread"),
            ("/effort", "Pick or set Codex reasoning effort (low/medium/high/xhigh/max)"),
            ("/live", "Toggle Gemini Live text-only mode (/live text|voice|status)"),
            ("/paint", "Launch transparent screen paint/annotation overlay"),
            ("/test", "Test Gemini models; hide only unsupported models"),
            ("/testapi", "Test saved API accounts with the selected model"),
            ("/api", "Open API account picker"),
            ("/usage", "Open interactive per-account model usage viewer"),
            ("/settings", "Open interactive CLI settings"),
            ("/device", "Show automatically detected terminal OS"),
            ("/add_device", "Save or list named SSH devices"),
            ("/loops", "Set max tool-call loops"),
            ("/failover", "Open auto-failover picker"),
            ("/tool", "Open tool manager"),
            ("/system", "Replace or load system instruction"),
            ("/skill", "Browse and apply saved skill instructions"),
            ("/resume", "Resume a recent conversation session"),
            ("/r", "Resume a recent conversation session"),
            ("/revert", "Revert conversation and code changes to a previous turn"),
            ("/undo", "Revert conversation and code changes to a previous turn"),
            ("/save", "Save transcript JSON"),
            ("/load", "Load transcript JSON"),
            ("/tokens", "Show estimated conversation token usage"),
            ("/run", "Execute code blocks from the last AI response"),
            ("/alias", "Manage custom prompt macros"),
        ]


        def _get_skill_completions(self, search_part: str) -> List[tuple[str, str, str]]:
            skills = list_skills(cwd=self.cwd)
            results = []
            for title_str, desc_str, path in skills:
                name = path.stem
                if not search_part or search_part.lower() in name.lower() or search_part.lower() in title_str.lower():
                    results.append((name, name, title_str))
            return results

        def _get_alias_completions(self, aliases: Dict[str, str], search_part: str) -> List[tuple[str, str, str]]:
            results = []
            for name, prompt in sorted(aliases.items()):
                if not search_part or search_part.lower() in name.lower() or search_part.lower() in prompt.lower():
                    results.append((name, name, prompt[:40]))
            return results

        def __init__(self, cwd: Optional[Path] = None):
            self.cwd = Path(cwd) if cwd else Path.cwd()

        def _get_path_completions(self, raw_path: str) -> List[tuple[str, str, str]]:
            raw_path = raw_path.replace("\\", "/")
            if "/" in raw_path:
                dir_part, _, search_part = raw_path.rpartition("/")
            else:
                dir_part, search_part = "", raw_path

            if dir_part:
                if dir_part == "~" or dir_part.startswith("~/"):
                    target_dir = Path(dir_part).expanduser()
                else:
                    target_dir = self.cwd / dir_part
            else:
                target_dir = self.cwd

            if not target_dir.exists() or not target_dir.is_dir():
                return []

            results: List[tuple[str, str, str]] = []
            search_lower = search_part.lower()
            try:
                for entry in sorted(target_dir.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
                    name = entry.name
                    if name.startswith(".") and not search_lower.startswith("."):
                        continue
                    if name == "__pycache__" and not search_lower.startswith("__"):
                        continue
                    
                    name_lower = name.lower()
                    # Match if substring is anywhere or matches subsequence (e.g. "ss" matches "RcloneSS")
                    matched = False
                    if not search_lower or search_lower in name_lower:
                        matched = True
                    else:
                        # Subsequence match check
                        s_idx = 0
                        for char in name_lower:
                            if s_idx < len(search_lower) and char == search_lower[s_idx]:
                                s_idx += 1
                        if s_idx == len(search_lower):
                            matched = True

                    if matched:
                        is_dir = entry.is_dir()
                        item_name = name + ("/" if is_dir else "")
                        full_rel = f"{dir_part}/{item_name}" if dir_part else item_name
                        meta = "Directory" if is_dir else "File"
                        results.append((full_rel, item_name, meta))
            except Exception:
                pass
            return results

        def get_completions(self, document, complete_event):
            text = document.text_before_cursor

            # 1. Slash commands at start of line
            if text.startswith("/"):
                if " " not in text:
                    for cmd, desc in self.SLASH_COMMANDS:
                        if cmd.lower().startswith(text.lower()) or text.lower() in cmd.lower():
                            yield Completion(
                                cmd,
                                start_position=-len(text),
                                display=cmd,
                                display_meta=desc,
                            )
                    return
                else:
                    cmd_part, _, arg_part = text.partition(" ")
                    cmd_lower = cmd_part.lower()
                    if cmd_lower in {"/save", "/load", "/system", "/resume", "/r"}:
                        for full_rel, display_name, meta in self._get_path_completions(arg_part):
                            yield Completion(
                                full_rel,
                                start_position=-len(arg_part),
                                display=display_name,
                                display_meta=meta,
                            )
                        return
                    if cmd_lower == "/skill":
                        for full_rel, display_name, meta in self._get_skill_completions(arg_part):
                            yield Completion(
                                full_rel,
                                start_position=-len(arg_part),
                                display=display_name,
                                display_meta=meta,
                            )
                        return
                    if cmd_lower == "/effort":
                        effort_choices = [
                            ("low", "Fastest, minimal reasoning"),
                            ("medium", "Balanced speed and reasoning (default)"),
                            ("high", "Deeper reasoning for harder tasks"),
                            ("xhigh", "Extra-high reasoning depth"),
                            ("max", "Maximum reasoning effort"),
                        ]
                        for eff, desc in effort_choices:
                            if not arg_part or arg_part.lower() in eff:
                                yield Completion(eff, start_position=-len(arg_part), display=eff, display_meta=desc)
                        return
                    if cmd_lower == "/codex":
                        arg_lower = arg_part.lower()
                        if arg_lower.startswith("effort "):
                            eff_part = arg_part[7:].strip().lower()
                            effort_choices = [
                                ("low", "Fastest, minimal reasoning"),
                                ("medium", "Balanced speed and reasoning (default)"),
                                ("high", "Deeper reasoning for harder tasks"),
                                ("xhigh", "Extra-high reasoning depth"),
                                ("max", "Maximum reasoning effort"),
                            ]
                            for eff, desc in effort_choices:
                                if not eff_part or eff_part in eff:
                                    yield Completion(eff, start_position=-len(arg_part[7:]), display=eff, display_meta=desc)
                            return
                        sub_choices = [
                            ("status", "Show Codex CLI binary, version, effort, and thread ID"),
                            ("effort", "Pick or set reasoning effort (low/medium/high/xhigh/max)"),
                            ("reset", "Start a fresh Codex thread on next turn"),
                        ]
                        for sc, desc in sub_choices:
                            if not arg_part or arg_lower in sc:
                                yield Completion(sc, start_position=-len(arg_part), display=sc, display_meta=desc)
                        return
                    if cmd_lower == "/alias":
                        # Suggest existing aliases or subcommands
                        sub_choices = [("list", "List all aliases"), ("add", "Add alias"), ("remove", "Remove alias")]
                        for sc, desc in sub_choices:
                            if not arg_part or arg_part.lower() in sc:
                                yield Completion(sc, start_position=-len(arg_part), display=sc, display_meta=desc)
                        # Also suggest alias names for running
                        for full_rel, display_name, meta in self._get_alias_completions(load_model_prefs().get("aliases", {}), arg_part):
                            yield Completion(full_rel, start_position=-len(arg_part), display=display_name, display_meta=meta)
                        return

            # 2. @ file and folder completions anywhere in the line
            last_at = text.rfind("@")
            if last_at != -1:
                after_at = text[last_at + 1 :]
                if " " not in after_at and "\t" not in after_at:
                    for full_rel, display_name, meta in self._get_path_completions(after_at):
                        yield Completion(
                            full_rel,
                            start_position=-len(after_at),
                            display=display_name,
                            display_meta=meta,
                        )
else:
    GeminiCliCompleter = None


def read_posix_prompt(prompt: str) -> str:
    """Read one POSIX prompt, preserving newlines inside bracketed pastes.

    Arrow keys and other escape sequences are silently discarded instead of
    printing raw escape bytes.  Use read_dynamic_prompt (which uses
    prompt_toolkit when available) for full arrow-key history navigation.
    """
    if not (sys.stdin.isatty() and termios is not None and tty is not None):
        return input(prompt)

    fd = sys.stdin.fileno()
    old_settings = termios.tcgetattr(fd)
    text: List[str] = []
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    paste_bytes = bytearray()
    # Accumulates bytes starting with ESC until the sequence is identified.
    esc_buffer = bytearray()
    in_paste = False
    in_csi = False   # True after we've seen ESC [ (a CSI sequence)
    paste_start = b"\x1b[200~"
    paste_end = b"\x1b[201~"

    def add_paste() -> None:
        value = paste_bytes.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")
        value = "".join(char for char in value if char in "\n\t" or (ord(char) >= 32 and ord(char) != 127))
        text.append(value)
        if value:
            sys.stdout.write(value)
            sys.stdout.flush()
        paste_bytes.clear()

    def handle_typed_char(char: str) -> Optional[str]:
        if char in {"\r", "\n"}:
            return "submit"
        if char in {"\x03", "\x04"}:
            if char == "\x03":
                raise KeyboardInterrupt
            if not text:
                raise EOFError
            return None
        if char in {"\x08", "\x7f"}:
            if text:
                text.pop()
                sys.stdout.write("\b \b")
                sys.stdout.flush()
            return None
        if char == "\t" or (ord(char) >= 32 and ord(char) != 127):
            text.append(char)
            sys.stdout.write(char)
            sys.stdout.flush()
        return None

    try:
        tty.setraw(fd)
        sys.stdout.write("\x1b[?2004h" + prompt)
        sys.stdout.flush()
        while True:
            data = os.read(fd, 1)
            if not data:
                raise EOFError
            byte = data[0]

            # ── ESC sequence accumulator ─────────────────────────────────────
            if esc_buffer:
                esc_buffer.append(byte)
                cur = bytes(esc_buffer)

                # Exact match: bracketed-paste start / end
                if cur == paste_start:
                    in_paste = True
                    paste_bytes.clear()
                    esc_buffer.clear()
                    in_csi = False
                    continue
                if cur == paste_end:
                    if in_paste:
                        add_paste()
                    in_paste = False
                    esc_buffer.clear()
                    in_csi = False
                    continue

                # Still a valid prefix of a paste marker → keep accumulating
                if paste_start.startswith(cur) or paste_end.startswith(cur):
                    continue

                # Not a paste marker.  Decide how to drain the sequence.
                # After ESC, the next byte determines the sequence type:
                #   ESC [  → CSI sequence, ends on byte in 0x40–0x7E
                #   ESC O  → SS3 (F1-F4), one final byte follows
                #   ESC anything_else → two-byte sequence, already complete
                if len(esc_buffer) == 2:
                    second = esc_buffer[1]
                    if second == ord('['):
                        in_csi = True
                        continue   # Keep reading CSI parameter/final bytes
                    if second == ord('O'):
                        # SS3: one more byte and we're done — keep reading
                        continue
                    # Two-byte ESC sequence (e.g., ESC A) — discard and move on
                    esc_buffer.clear()
                    in_csi = False
                    continue

                if in_csi:
                    # CSI final byte is in range 0x40–0x7E (@ through ~)
                    if 0x40 <= byte <= 0x7E:
                        esc_buffer.clear()
                        in_csi = False
                    # Otherwise it's a parameter/intermediate byte — keep accumulating
                    continue

                # SS3 final byte — one byte after ESC O
                if len(esc_buffer) == 3 and esc_buffer[1] == ord('O'):
                    esc_buffer.clear()
                    continue

                # Fallback: byte is not a recognised continuation — discard buffer
                esc_buffer.clear()
                in_csi = False
                continue
            # ── End ESC sequence accumulator ─────────────────────────────────

            if byte == 0x1B:
                # Start of a new escape sequence
                esc_buffer.append(byte)
                in_csi = False
                continue

            if in_paste:
                paste_bytes.append(byte)
                continue

            char_text = decoder.decode(data, final=False)
            for char in char_text:
                if handle_typed_char(char) == "submit":
                    sys.stdout.write("\r\n\x1b[?2004l")
                    sys.stdout.flush()
                    return "".join(text)
    finally:
        try:
            sys.stdout.write("\x1b[?2004l")
            sys.stdout.flush()
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old_settings)


def collect_windows_prompt_tail(input_object: Any) -> str:
    """Drain multiline paste events queued just after Windows accepted Enter."""
    try:
        from prompt_toolkit.input.typeahead import get_typeahead

        pending = list(get_typeahead(input_object))
    except Exception:
        pending = []

    parts: List[str] = []

    def append_events(events: List[Any]) -> None:
        for keypress in events:
            data = str(getattr(keypress, "data", "") or "")
            if data:
                parts.append(data)

    append_events(pending)
    start_time = time.monotonic()
    last_event_time = start_time
    initial_wait = 0.08
    quiet_window = 0.12
    max_wait = 0.45
    while time.monotonic() - start_time < max_wait:
        now = time.monotonic()
        if now - start_time >= initial_wait and now - last_event_time >= quiet_window:
            break
        try:
            events = list(input_object.read())
        except Exception:
            break
        if events:
            append_events(events)
            last_event_time = time.monotonic()
        else:
            time.sleep(0.01)

    tail = "".join(parts).replace("\r\n", "\n").replace("\r", "\n")
    if any(char not in "\n\t" and (ord(char) < 32 or ord(char) == 127) for char in tail):
        return ""
    return tail


def read_dynamic_prompt(
    prompt_provider: Callable[[], str],
    history: Optional[List[str]] = None,
    cwd: Optional[Path] = None,
    prompt_fg: str = "ansired",
    prompt_bg: str = "",
    device_mode: str = "pc",
    pt_history: Any = None,
    pt_session: Any = None,
    prompt_prefix_color: str = "1;32",
) -> str:
    """Read a line while allowing a time-sensitive prompt to refresh.

    pt_history: a shared InMemoryHistory instance created once before the REPL
        loop (pre-seeded from prompt_history.txt).  Pass the same object on
        every call so Up/Down arrow navigation accumulates across the session.
    pt_session: a shared PromptSession instance created once before the REPL
        loop.  Reusing the session is more stable than recreating it each turn,
        especially on POSIX/Termux terminals.  If None a fresh session is built
        for this call (backwards-compatible).
    """
    is_posix_device = device_mode in {"android-termux", "linux", "posix"}

    if pt_prompt is not None and ANSI is not None and InMemoryHistory is not None and CompleteStyle is not None and Style is not None and PromptSession is not None:
        # ── Use the pre-built session when the caller supplies one ────────────
        if pt_session is not None:
            # The session already has history/completer/style baked in.
            # Just update the message so the dynamic prompt (timestamp, model
            # name, token count, etc.) stays current on each call.
            try:
                pt_session.message = lambda: FormattedText([("class:prompt-prefix", strip_ansi(prompt_provider()))]) if FormattedText is not None else ANSI(prompt_provider())
            except Exception:
                pass
            if os.name == "nt" and hasattr(pt_session, "_win32_input") and pt_session._win32_input is not None:
                response = pt_session.prompt()
                return response + collect_windows_prompt_tail(pt_session._win32_input)
            return pt_session.prompt()

        # ── No pre-built session: build a fresh one for this call ────────────
        # (Backwards-compatible path; the REPL loop now always supplies one.)
        session_history = pt_history if pt_history is not None else InMemoryHistory()
        completer = GeminiCliCompleter(cwd=cwd) if GeminiCliCompleter is not None else None

        bg_str = prompt_bg.strip()
        fg_str = prompt_fg.strip() or "ansired"
        if bg_str and bg_str != "none":
            if not bg_str.startswith("bg:"):
                bg_str = f"bg:{bg_str}"
            text_style_spec = f"{bg_str} {fg_str}"
        else:
            text_style_spec = fg_str

        user_style = Style.from_dict({
            'prompt-prefix': _sgr_to_pt_style(prompt_prefix_color),
            'custom-user-text': text_style_spec,
            '': fg_str,
            # Sleek dark-mode completion popup theme
            'completion-menu': 'bg:#181825 #cdd6f4',
            'completion-menu.completion': 'bg:#181825 #89dceb',
            'completion-menu.completion.current': 'bg:#005f87 #ffffff bold',
            'completion-menu.meta.completion': 'bg:#181825 #9399b2',
            'completion-menu.meta.completion.current': 'bg:#005f87 #e0e0e0',
            'scrollbar.background': 'bg:#11111b',
            'scrollbar.button': 'bg:#313244',
        })

        lexer = CustomUserTextLexer() if CustomUserTextLexer is not None else None

        prompt_options = {
            "message": lambda: FormattedText([("class:prompt-prefix", strip_ansi(prompt_provider()))]) if FormattedText is not None else ANSI(prompt_provider()),
            "history": session_history,
            "auto_suggest": AutoSuggestFromHistory() if AutoSuggestFromHistory is not None else None,
            "completer": completer,
            "lexer": lexer,
            "complete_while_typing": True,
            "complete_style": CompleteStyle.COLUMN,
            "mouse_support": False,
            "wrap_lines": True,
            "refresh_interval": 0,
            "style": user_style,
        }

        if os.name == "nt" and Win32Input is not None:
            win_input = Win32Input()
            if hasattr(win_input, "recognize_paste"):
                win_input.recognize_paste = True
            session = PromptSession(input=win_input, **prompt_options)
            response = session.prompt()
            return response + collect_windows_prompt_tail(win_input)

        session = PromptSession(**prompt_options)
        return session.prompt()

    # ── prompt_toolkit not available ─────────────────────────────────────────
    if is_posix_device:
        # Try readline first: gives Up/Down arrow history and Tab completion
        # via the standard library, no extra install required.
        if _readline is not None:
            return _readline_prompt(prompt_provider(), history or [])
        # Last resort: raw bracketed-paste reader (no history, no completion).
        return read_posix_prompt(prompt_provider())

    return input(prompt_provider())


def _readline_prompt(prompt: str, history: List[str]) -> str:
    """Use Python's readline module for a POSIX input line with history.

    Loads *history* entries so Up/Down arrow navigation works immediately.
    Also registers a simple slash-command Tab completer.
    """
    assert _readline is not None  # guarded by caller

    # Populate readline history for this call.  readline keeps a global
    # history; we replace it with the current in-memory list each time so it
    # stays in sync with append_prompt_history.
    try:
        _readline.clear_history()
    except AttributeError:
        pass
    for entry in history:
        try:
            _readline.add_history(entry)
        except Exception:
            pass

    # Tab completer: slash commands when line starts with '/', else nothing.
    slash_names = [cmd for cmd, _ in GeminiCliCompleter.SLASH_COMMANDS] if GeminiCliCompleter is not None else []

    def _completer(text: str, state: int) -> Optional[str]:
        try:
            line = _readline.get_line_buffer()
            if line.startswith("/") and " " not in line:
                matches = [c for c in slash_names if c.startswith(line)]
                if state < len(matches):
                    return matches[state]
        except Exception:
            pass
        return None

    try:
        _readline.set_completer(_completer)
        _readline.parse_and_bind("tab: complete")
    except Exception:
        pass

    try:
        return input(prompt)
    finally:
        # Remove completer so it doesn't bleed into other input() calls.
        try:
            _readline.set_completer(None)
        except Exception:
            pass


def build_repl_prompt_session(
    prompt_provider: Callable[[], str],
    pt_history: Any,
    cwd: Optional[Path] = None,
    prompt_fg: str = "ansired",
    prompt_bg: str = "",
    prompt_prefix_color: str = "1;32",
) -> Any:
    """Build a single PromptSession to be reused for every REPL turn.

    Returns None when prompt_toolkit is not available.  The session's
    ``message`` attribute is a lambda so it calls prompt_provider() live on
    each prompt, keeping the dynamic prefix (model name, token count, etc.)
    up to date without recreating the session.
    """
    if PromptSession is None or ANSI is None or Style is None or CompleteStyle is None:
        return None

    completer = GeminiCliCompleter(cwd=cwd) if GeminiCliCompleter is not None else None
    lexer = CustomUserTextLexer() if CustomUserTextLexer is not None else None

    bg_str = (prompt_bg or "").strip()
    fg_str = (prompt_fg or "").strip() or "ansired"
    if bg_str and bg_str != "none":
        if not bg_str.startswith("bg:"):
            bg_str = f"bg:{bg_str}"
        text_style_spec = f"{bg_str} {fg_str}"
    else:
        text_style_spec = fg_str

    user_style = Style.from_dict({
        'prompt-prefix': _sgr_to_pt_style(prompt_prefix_color),
        'custom-user-text': text_style_spec,
        '': fg_str,
        'completion-menu': 'bg:#181825 #cdd6f4',
        'completion-menu.completion': 'bg:#181825 #89dceb',
        'completion-menu.completion.current': 'bg:#005f87 #ffffff bold',
        'completion-menu.meta.completion': 'bg:#181825 #9399b2',
        'completion-menu.meta.completion.current': 'bg:#005f87 #e0e0e0',
        'scrollbar.background': 'bg:#11111b',
        'scrollbar.button': 'bg:#313244',
    })

    opts: Dict[str, Any] = {
        "message": lambda: FormattedText([("class:prompt-prefix", strip_ansi(prompt_provider()))]) if FormattedText is not None else ANSI(prompt_provider()),
        "history": pt_history,
        "auto_suggest": AutoSuggestFromHistory() if AutoSuggestFromHistory is not None else None,
        "completer": completer,
        "lexer": lexer,
        "complete_while_typing": True,
        "complete_style": CompleteStyle.COLUMN,
        "mouse_support": False,
        "wrap_lines": True,
        "refresh_interval": 0,
        "style": user_style,
    }

    try:
        if os.name == "nt" and Win32Input is not None:
            win_input = Win32Input()
            if hasattr(win_input, "recognize_paste"):
                win_input.recognize_paste = True
            session = PromptSession(input=win_input, **opts)
            # Stash the Win32Input so read_dynamic_prompt can drain paste tail.
            session._win32_input = win_input  # type: ignore[attr-defined]
            return session
        return PromptSession(**opts)
    except Exception:
        return None


def title(text: str) -> None:
    print(_ansi_wrap(text, "1;35"))


def resolve_path(raw: str, cwd: Path) -> Path:
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        candidate = cwd / candidate
    return candidate.resolve()


def read_file(path: Path) -> str:
    if not path.exists():
        return f"Error: file not found: {path}"
    if path.is_dir():
        return f"Error: {path} is a directory."
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
        if len(content) > MAX_TEXT_CHARS:
            return content[:MAX_TEXT_CHARS] + "\n\n... (truncated)"
        return content
    except Exception as exc:
        return f"Error reading file: {exc}"


def read_file_lines(path: Path, start_line: int = 1, end_line: int = 200) -> str:
    """Read a bounded, one-based line range from a text file."""
    if not path.exists():
        return f"Error: file not found: {path}"
    if path.is_dir():
        return f"Error: {path} is a directory."
    start_line = max(1, int(start_line or 1))
    end_line = max(start_line, int(end_line or start_line + 199))
    end_line = min(end_line, start_line + 499)
    try:
        with path.open("r", encoding="utf-8", errors="replace") as stream:
            selected = []
            for line_no, line in enumerate(stream, start=1):
                if line_no < start_line:
                    continue
                if line_no > end_line:
                    break
                selected.append(f"{line_no}: {line.rstrip()}" )
        return "\n".join(selected) if selected else f"No lines found in range {start_line}-{end_line}."
    except Exception as exc:
        return f"Error reading file lines: {exc}"


def write_file(path: Path, content: str) -> str:
    try:
        if path.parent:
            path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return f"Successfully wrote to {path}"
    except Exception as exc:
        return f"Error writing file: {exc}"


def replace_file(path: Path, content: str) -> str:
    return write_file(path, content)


def delete_path(path: Path) -> str:
    try:
        if not path.exists():
            return f"Error: path not found: {path}"
        if path.is_dir():
            import shutil

            shutil.rmtree(path)
            return f"Deleted directory: {path}"
        path.unlink()
        return f"Deleted file: {path}"
    except Exception as exc:
        return f"Error deleting path: {exc}"


_SEARCH_IGNORE_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "dist",
    "build",
    ".next",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
}
_SEARCH_BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svgz",
    ".pdf", ".zip", ".tar", ".gz", ".bz2", ".xz", ".7z", ".rar",
    ".exe", ".dll", ".pyd", ".so", ".dylib", ".bin", ".obj", ".pyc", ".pyo",
    ".sqlite", ".sqlite3", ".db", ".woff", ".woff2", ".ttf", ".otf",
    ".mp3", ".mp4", ".wav", ".avi", ".mov", ".mkv", ".webm",
}
_SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024
_SEARCH_MAX_LINE_CHARS = 300


def _clip_search_line(line: str, max_chars: int = _SEARCH_MAX_LINE_CHARS) -> str:
    clean = line.rstrip("\r\n")
    if len(clean) > max_chars:
        return clean[:max_chars] + "..."
    return clean


def _parse_file_globs(file_glob: str) -> List[str]:
    return [part.strip() for part in str(file_glob or "").split(",") if part.strip()]


def _is_probably_binary(file_path: Path) -> bool:
    if file_path.suffix.lower() in _SEARCH_BINARY_EXTS:
        return True
    try:
        if file_path.stat().st_size > _SEARCH_MAX_FILE_BYTES:
            return True
        with file_path.open("rb") as fh:
            return b"\x00" in fh.read(4096)
    except Exception:
        return True


def _format_search_results(results: List[str], max_results: int, truncated: bool) -> str:
    if not results:
        return "No matches."
    output = "\n".join(results)
    if truncated:
        output += f"\n... (truncated at max_results={max_results}; refine query, set file_glob, or raise max_results)"
    return output


def search_file(
    path: Path,
    query: str,
    recursive: bool = False,
    max_results: int = 20,
    regex: bool = False,
    case_sensitive: bool = False,
    file_glob: str = "",
) -> str:
    import fnmatch
    import shutil

    if not query.strip():
        return "Error: query is required."
    if not path.exists():
        return f"Error: path not found: {path}"

    max_results = max(1, min(int(max_results or 20), 200))
    globs = _parse_file_globs(file_glob) if path.is_dir() else []

    compiled_re: Optional[re.Pattern[str]] = None
    if regex:
        try:
            compiled_re = re.compile(query, 0 if case_sensitive else re.IGNORECASE)
        except re.error as exc:
            return f"Error: invalid regex pattern '{query}': {exc}"

    # 1. Fast path: use ripgrep (rg) when available (respects .gitignore, skips binaries)
    rg_exe = shutil.which("rg")
    if rg_exe:
        cmd: List[str] = [
            rg_exe,
            "--line-number",
            "--no-heading",
            "--with-filename",
            "--color=never",
            "--max-filesize", "2M",
            "--max-count", str(max_results + 1),
            "--glob", "!.git",
        ]
        if not regex:
            cmd.append("--fixed-strings")
        cmd.append("--case-sensitive" if case_sensitive else "--ignore-case")
        if path.is_dir() and not recursive:
            cmd.extend(["--max-depth", "1"])
        for pattern in globs:
            cmd.extend(["--glob", pattern])
        cmd.extend(["--", query, str(path)])

        proc: Optional[subprocess.Popen[str]] = None
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            results: List[str] = []
            truncated = False
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                if len(results) >= max_results:
                    truncated = True
                    break
                results.append(_clip_search_line(raw_line))

            if truncated:
                proc.stdout.close()
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except Exception:
                    proc.kill()
                return _format_search_results(results, max_results, True)

            stderr_text = ""
            if proc.stderr is not None:
                try:
                    stderr_text = proc.stderr.read().strip()
                except Exception:
                    stderr_text = ""
            rc = proc.wait(timeout=15)
            # rc==2 can happen for regex features rg doesn't support without -P (e.g., lookarounds)
            if rc != 2 or results:
                return _format_search_results(results, max_results, False)
            if not regex and stderr_text:
                return f"Error searching with rg: {stderr_text}"
        except subprocess.TimeoutExpired:
            if proc is not None:
                proc.kill()
            return "Error: search timed out."
        except Exception:
            if proc is not None:
                try:
                    proc.kill()
                except Exception:
                    pass
            # Fall through to pure-Python fallback

    # 2. Fallback: pure-Python search with ignored dirs, binary skipping, and glob/regex support
    results = []
    truncated = False
    needle = query if case_sensitive else query.lower()

    def matches_glob(file_path: Path) -> bool:
        if not globs:
            return True
        name = file_path.name
        rel = name
        if path.is_dir():
            try:
                rel = file_path.relative_to(path).as_posix()
            except ValueError:
                rel = name
        return any(
            fnmatch.fnmatch(name, pat) or fnmatch.fnmatch(rel, pat)
            for pat in globs
        )

    def scan_file(file_path: Path) -> None:
        nonlocal truncated
        if _is_probably_binary(file_path):
            return
        try:
            text = file_path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            return
        for lineno, line in enumerate(text.splitlines(), start=1):
            if compiled_re is not None:
                hit = bool(compiled_re.search(line))
            elif case_sensitive:
                hit = needle in line
            else:
                hit = needle in line.lower()
            if hit:
                if len(results) >= max_results:
                    truncated = True
                    return
                results.append(f"{file_path}:{lineno}: {_clip_search_line(line)}")

    if path.is_file():
        scan_file(path)
    else:
        for root, dirnames, filenames in os.walk(path):
            if truncated:
                break
            if recursive:
                dirnames[:] = sorted(d for d in dirnames if d not in _SEARCH_IGNORE_DIRS)
            else:
                dirnames[:] = []
            for filename in sorted(filenames):
                if truncated:
                    break
                file_path = Path(root) / filename
                if not matches_glob(file_path):
                    continue
                scan_file(file_path)

    return _format_search_results(results, max_results, truncated)


def search_web(query: str, max_results: int = 5) -> str:
    if not query.strip():
        return "Error: query is required."
    max_results = max(1, min(int(max_results or 5), 10))
    url = "https://duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query})
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read().decode("utf-8", errors="replace")
    except Exception as exc:
        return f"Error searching web: {exc}"

    results: List[str] = []
    pattern = re.compile(
        r'<a[^>]+class="result__a"[^>]+href="(?P<href>[^"]+)"[^>]*>(?P<title>.*?)</a>',
        re.IGNORECASE | re.DOTALL,
    )
    for match in pattern.finditer(raw):
        href = html.unescape(match.group("href"))
        title = re.sub(r"<[^>]+>", "", match.group("title"))
        title = html.unescape(title).strip()
        parsed = urllib.parse.urlparse(href)
        params = urllib.parse.parse_qs(parsed.query)
        if "uddg" in params:
            href = params["uddg"][0]
        if title and href:
            results.append(f"{len(results) + 1}. {title}\n   {href}")
        if len(results) >= max_results:
            break
    return "\n".join(results) if results else "No web results found."


def inspect_image_file(filepath: Path) -> tuple[str, Optional[Dict[str, Any]]]:
    """Inspects an image file and returns metadata and inlineData dict for Gemini multimodal vision."""
    if not filepath.exists():
        return f"Error: file not found: {filepath}", None
    if filepath.is_dir():
        return f"Error: {filepath} is a directory.", None

    ext = filepath.suffix.lower()
    mime_types = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".bmp": "image/bmp",
    }
    mime_type = mime_types.get(ext, "image/png")

    try:
        data = filepath.read_bytes()
        import base64
        b64_str = base64.b64encode(data).decode("utf-8")
        
        info_str = f"Loaded image '{filepath.name}' ({len(data) / 1024:.1f} KB, {mime_type})."
        
        try:
            from PIL import Image
            import io
            with Image.open(io.BytesIO(data)) as img:
                info_str += f" Resolution: {img.width}x{img.height}, Mode: {img.mode}."
        except Exception:
            pass

        inline_part = {
            "inlineData": {
                "mimeType": mime_type,
                "data": b64_str
            }
        }
        return info_str, inline_part
    except Exception as exc:
        return f"Error inspecting image: {exc}", None


def _ensure_dpi_awareness() -> None:
    """Enable per-monitor DPI awareness on Windows so screenshots, UIA rects, and mouse coords match."""
    try:
        import ctypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
        except Exception:
            ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


def _get_virtual_screen_origin() -> tuple[int, int]:
    """Return (left, top) origin of the virtual desktop (non-zero when secondary monitors are left/above)."""
    try:
        import ctypes
        _ensure_dpi_awareness()
        user32 = ctypes.windll.user32
        return int(user32.GetSystemMetrics(76)), int(user32.GetSystemMetrics(77))
    except Exception:
        return 0, 0


SCREENSHOTS_DIR = Path(__file__).parent / "screenshots"


SCREENSHOT_ELEMENTS_CACHE_FILE = Path(__file__).parent / "screenshots" / ".last_elements.json"


_MAX_AUTO_SCREENSHOTS = 30


def _get_foreground_hwnd() -> int:
    try:
        import ctypes
        return int(ctypes.windll.user32.GetForegroundWindow() or 0)
    except Exception:
        return 0


def _get_monitor_rects() -> List[Tuple[int, int, int, int]]:
    """Return list of (left, top, right, bottom) rects for all monitors (primary first)."""
    try:
        import ctypes
        from ctypes import wintypes

        _ensure_dpi_awareness()
        user32 = ctypes.windll.user32
        primary: List[Tuple[int, int, int, int]] = []
        others: List[Tuple[int, int, int, int]] = []

        class MONITORINFO(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("rcMonitor", wintypes.RECT),
                ("rcWork", wintypes.RECT),
                ("dwFlags", wintypes.DWORD),
            ]

        MONITORENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_int,
            wintypes.HMONITOR,
            wintypes.HDC,
            ctypes.POINTER(wintypes.RECT),
            wintypes.LPARAM,
        )

        def _cb(hmon, _hdc, lprect, _lparam) -> int:
            r = lprect.contents
            box = (int(r.left), int(r.top), int(r.right), int(r.bottom))
            mi = MONITORINFO()
            mi.cbSize = ctypes.sizeof(MONITORINFO)
            if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)) and (mi.dwFlags & 1):
                primary.append(box)
            else:
                others.append(box)
            return 1

        user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(_cb), 0)
        return primary + others
    except Exception:
        return []


def _prune_old_screenshots(keep: int = _MAX_AUTO_SCREENSHOTS) -> None:
    """Keep only the most recent auto-generated screenshots and click-debug images."""
    try:
        if not SCREENSHOTS_DIR.exists():
            return
        auto_files = [
            p for p in SCREENSHOTS_DIR.iterdir()
            if p.is_file() and (
                re.fullmatch(r"screenshot_\d{8}_\d{6}(?:_\d+)?\.(?:png|jpg|jpeg|webp)", p.name, re.IGNORECASE)
                or re.fullmatch(r"click_debug_\d{6}\.png", p.name, re.IGNORECASE)
            )
        ]
        if len(auto_files) <= keep:
            return
        auto_files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        for old_p in auto_files[keep:]:
            try:
                old_p.unlink()
            except Exception:
                pass
    except Exception:
        pass


def _save_screenshot_elements_cache(elements: List[Dict[str, Any]], fg_hwnd: int = 0) -> None:
    try:
        SCREENSHOT_ELEMENTS_CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "hwnd": int(fg_hwnd or 0),
            "captured_at": time.time(),
            "elements": elements,
        }
        SCREENSHOT_ELEMENTS_CACHE_FILE.write_text(
            json.dumps(payload, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception:
        pass


def _load_screenshot_elements_meta() -> Dict[str, Any]:
    try:
        if SCREENSHOT_ELEMENTS_CACHE_FILE.exists():
            data = json.loads(SCREENSHOT_ELEMENTS_CACHE_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("elements"), list):
                return data
            if isinstance(data, list):
                return {"hwnd": 0, "captured_at": 0.0, "elements": data}
    except Exception:
        pass
    return {"hwnd": 0, "captured_at": 0.0, "elements": []}


def _load_screenshot_elements_cache() -> List[Dict[str, Any]]:
    return list(_load_screenshot_elements_meta().get("elements") or [])


def os_take_screenshot(
    save_path: Optional[str] = None,
    annotate: bool = True,
    show_grid: bool = True,
    region: Optional[List[int]] = None,
    monitor: Optional[int] = None,
    max_width: Optional[int] = None,
    img_format: str = "png",
    quality: int = 85,
) -> str:
    """Capture a screenshot with optional UI element annotations, grid, crop, monitor select, and compression."""
    try:
        from PIL import Image, ImageGrab, ImageDraw, ImageFont
        _ensure_dpi_awareness()
        SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)

        fmt = str(img_format or "png").strip().lower().lstrip(".")
        if fmt == "jpg":
            fmt = "jpeg"
        if fmt not in {"png", "jpeg", "webp"}:
            fmt = "png"
        ext = "jpg" if fmt == "jpeg" else fmt
        quality = max(30, min(95, int(quality or 85)))

        is_auto_path = not (save_path and save_path.strip())
        if not is_auto_path:
            target_p = Path(save_path.strip())
            suf = target_p.suffix.lower().lstrip(".")
            if suf in {"jpg", "jpeg"}:
                fmt = "jpeg"
            elif suf == "webp":
                fmt = "webp"
            elif suf == "png":
                fmt = "png"
        else:
            stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
            target_p = SCREENSHOTS_DIR / f"screenshot_{stamp}.{ext}"
            if target_p.exists():
                target_p = SCREENSHOTS_DIR / f"screenshot_{stamp}_{int(time.time() * 1000) % 1000:03d}.{ext}"

        target_p.parent.mkdir(parents=True, exist_ok=True)
        virt_origin_x, virt_origin_y = _get_virtual_screen_origin()
        crop_rect: Optional[Tuple[int, int, int, int]] = None

        if region is not None and isinstance(region, (list, tuple)) and len(region) == 4:
            rx, ry, rw, rh = (int(v) for v in region)
            if rw <= 0 or rh <= 0:
                return "Error: region width and height must be positive integers [x, y, width, height]."
            crop_rect = (rx, ry, rx + rw, ry + rh)
        elif monitor is not None:
            mon_idx = int(monitor)
            monitors = _get_monitor_rects()
            if not monitors:
                return "Error: could not enumerate display monitors."
            if mon_idx < 1 or mon_idx > len(monitors):
                return f"Error: monitor must be between 1 and {len(monitors)}."
            crop_rect = monitors[mon_idx - 1]

        if crop_rect is not None:
            origin_x, origin_y = crop_rect[0], crop_rect[1]
            try:
                img = ImageGrab.grab(bbox=crop_rect, all_screens=True)
            except TypeError:
                full = ImageGrab.grab(all_screens=True)
                img = full.crop((
                    max(0, crop_rect[0] - virt_origin_x),
                    max(0, crop_rect[1] - virt_origin_y),
                    min(full.width, crop_rect[2] - virt_origin_x),
                    min(full.height, crop_rect[3] - virt_origin_y),
                ))
        else:
            origin_x, origin_y = virt_origin_x, virt_origin_y
            img = ImageGrab.grab(all_screens=True)

        phys_w, phys_h = img.width, img.height
        elements_info: List[str] = []
        detect_timed_out = False

        if annotate or show_grid:
            try:
                draw = ImageDraw.Draw(img)
                try:
                    font = ImageFont.truetype("arial.ttf", 14)
                    small_font = ImageFont.truetype("arial.ttf", 11)
                except Exception:
                    font = ImageFont.load_default()
                    small_font = font

                # Optional pixel coordinate grid & edge rulers (drawn BEFORE any downscaling)
                if show_grid:
                    grid_step = 100
                    for gx in range(0, img.width, 50):
                        if gx % grid_step == 0:
                            draw.line([(gx, 0), (gx, img.height)], fill=(0, 255, 255), width=1)
                            label = str(origin_x + gx)
                            draw.rectangle([gx + 2, 2, gx + 42, 16], fill=(0, 0, 0))
                            draw.text((gx + 4, 2), label, fill=(0, 255, 255), font=small_font)
                            draw.rectangle([gx + 2, img.height - 18, gx + 42, img.height - 2], fill=(0, 0, 0))
                            draw.text((gx + 4, img.height - 16), label, fill=(0, 255, 255), font=small_font)
                        else:
                            for dy in range(0, img.height, 20):
                                draw.line([(gx, dy), (gx, min(dy + 6, img.height))], fill=(0, 180, 180), width=1)
                    for gy in range(50, img.height, 50):
                        if gy % grid_step == 0:
                            draw.line([(0, gy), (img.width, gy)], fill=(0, 255, 255), width=1)
                            label = str(origin_y + gy)
                            draw.rectangle([2, gy + 2, 42, gy + 16], fill=(0, 0, 0))
                            draw.text((4, gy + 2), label, fill=(0, 255, 255), font=small_font)
                        else:
                            for dx in range(0, img.width, 20):
                                draw.line([(dx, gy), (min(dx + 6, img.width), gy)], fill=(0, 180, 180), width=1)

                if annotate:
                    fg_hwnd = _get_foreground_hwnd()
                    t0 = time.monotonic()
                    elements = detect_ui_elements(timeout_seconds=1.5, region=crop_rect)
                    if time.monotonic() - t0 >= 1.48:
                        detect_timed_out = True
                    _save_screenshot_elements_cache(elements, fg_hwnd=fg_hwnd)
                    for idx, elem in enumerate(elements, 1):
                        x, y, w, h = elem['rect']
                        ix, iy = x - origin_x, y - origin_y
                        label = f"[{idx}]"

                        draw.rectangle([ix, iy, ix + w, iy + h], outline='#00FF00', width=2)
                        try:
                            bbox = draw.textbbox((ix, max(0, iy - 18)), label, font=font)
                        except Exception:
                            bbox = (ix, max(0, iy - 18), ix + 30, max(16, iy))
                        draw.rectangle([bbox[0] - 2, bbox[1] - 2, bbox[2] + 2, bbox[3] + 2], fill='#00FF00')
                        draw.text((ix, max(0, iy - 18)), label, fill='black', font=font)

                        elem_desc = f"[{idx}] {elem['type']}"
                        if elem.get('name'):
                            elem_desc += f" '{elem['name']}'"
                        elem_desc += f" at ({x + w // 2}, {y + h // 2})"
                        elements_info.append(elem_desc)
            except Exception:
                pass

        # Optional resize after drawing rulers/boxes so ruler numbers stay in real physical pixels
        resized_note = ""
        if max_width is not None and int(max_width) > 0 and img.width > int(max_width):
            target_w = max(320, int(max_width))
            target_h = max(1, int(round(img.height * (target_w / img.width))))
            resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
            img = img.resize((target_w, target_h), resample)
            resized_note = f", Saved image resized to: {target_w}x{target_h}"

        save_kwargs: Dict[str, Any] = {}
        if fmt == "jpeg":
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            save_kwargs = {"quality": quality, "optimize": True}
        elif fmt == "webp":
            save_kwargs = {"quality": quality}
        else:
            save_kwargs = {"optimize": True}

        img.save(str(target_p), format=fmt.upper(), **save_kwargs)
        if is_auto_path:
            _prune_old_screenshots()

        origin_note = f", Virtual origin: ({origin_x}, {origin_y})" if (origin_x or origin_y) else ""
        result = f"Screenshot captured: {target_p} (Resolution: {phys_w}x{phys_h}{origin_note}{resized_note})."
        if annotate or show_grid:
            result += (
                f"\nIMPORTANT: Use exact screen PIXEL coordinates ({origin_x}..{origin_x + phys_w} x {origin_y}..{origin_y + phys_h}, "
                "from the element list or cyan ruler labels), NOT normalized 0-1000 coordinates."
            )
        if detect_timed_out:
            result += "\nNote: UI element scan hit the 1.5s deadline (partial element list returned)."
        if elements_info:
            shown = min(len(elements_info), 80)
            result += f"\n\nDetected UI Elements ({len(elements_info)} items):\n" + "\n".join(elements_info[:shown])
            if len(elements_info) > shown:
                result += f"\n... and {len(elements_info) - shown} more elements"
            result += "\n\nPREFERRED: Use mouse_click_element(element_id=N) or mouse_click_element(search_text='name') for EXACT clicks. Only use mouse_click(x, y) if the target is not listed."
        else:
            result += " Gemini can inspect it via inspect_image."

        return result
    except Exception as exc:
        return f"Error taking screenshot: {exc}"


def detect_ui_elements(
    timeout_seconds: float = 1.5,
    region: Optional[Tuple[int, int, int, int]] = None,
) -> List[Dict[str, Any]]:
    """Detect clickable UI elements (including Desktop icons) using Windows UI Automation API."""
    _ensure_dpi_awareness()
    deadline = time.monotonic() + max(0.2, float(timeout_seconds or 1.5))
    elements: List[Dict[str, Any]] = []

    def _in_region(rect: Tuple[int, int, int, int]) -> bool:
        if region is None:
            return True
        x, y, w, h = rect
        cx, cy = x + w // 2, y + h // 2
        return region[0] <= cx <= region[2] and region[1] <= cy <= region[3]

    # 1. Primary: uiautomation (fast, exact bounding boxes for desktop icons + active window controls)
    try:
        import uiautomation as auto

        # Desktop icons (SysListView32) - only include icons actually visible (not covered by windows)
        try:
            import ctypes
            from ctypes.wintypes import POINT

            user32 = ctypes.windll.user32
            GA_ROOT = 2

            def _get_win_class(hwnd) -> str:
                if not hwnd:
                    return ""
                buf = ctypes.create_unicode_buffer(256)
                user32.GetClassNameW(hwnd, buf, 256)
                return buf.value or ""

            def _is_desktop_hwnd(hwnd) -> bool:
                if not hwnd:
                    return False
                cls = _get_win_class(hwnd)
                if cls in ("Progman", "WorkerW", "SHELLDLL_DefView"):
                    return True
                root = user32.GetAncestor(hwnd, GA_ROOT)
                return _get_win_class(root) in ("Progman", "WorkerW")

            fg_hwnd = user32.GetForegroundWindow()
            fg_maximized = bool(fg_hwnd and not _is_desktop_hwnd(fg_hwnd) and user32.IsZoomed(fg_hwnd))

            if not fg_maximized and time.monotonic() < deadline:
                desktop = auto.Control(searchDepth=2, ClassName='SysListView32', Name='Desktop')
                if not desktop.Exists(0.3, 0.05):
                    desktop = auto.PaneControl(Name='Program Manager').ListControl(ClassName='SysListView32')
                if desktop.Exists(0.3, 0.05):
                    for icon in desktop.GetChildren():
                        if time.monotonic() >= deadline:
                            break
                        try:
                            name = (icon.Name or "").strip()
                            r = icon.BoundingRectangle
                            w, h = r.width(), r.height()
                            if name and w > 0 and h > 0:
                                rect = (int(r.left), int(r.top), int(w), int(h))
                                if not _in_region(rect):
                                    continue
                                cx = int(r.left + w // 2)
                                cy = int(r.top + h // 2)
                                hit_hwnd = user32.WindowFromPoint(POINT(cx, cy))
                                if not _is_desktop_hwnd(hit_hwnd):
                                    continue
                                elements.append({
                                    'type': 'DesktopIcon',
                                    'name': name,
                                    'rect': rect,
                                })
                        except Exception:
                            continue
        except Exception:
            pass

        # Active foreground window interactive controls (deep walk with time budget)
        try:
            if time.monotonic() < deadline:
                fg = auto.GetForegroundControl()
                if fg and fg.Exists(0.3, 0.05):
                    interactive_types = {
                        'ButtonControl', 'ListItemControl', 'MenuItemControl',
                        'TabItemControl', 'HyperlinkControl', 'EditControl',
                        'ComboBoxControl', 'CheckBoxControl', 'RadioButtonControl',
                        'SplitButtonControl', 'TreeItemControl',
                    }
                    count = 0
                    for ctrl, _depth in auto.WalkControl(fg, maxDepth=14):
                        if count >= 80 or time.monotonic() >= deadline:
                            break
                        try:
                            if ctrl.ControlTypeName in interactive_types:
                                name = (ctrl.Name or "").strip()
                                r = ctrl.BoundingRectangle
                                w, h = r.width(), r.height()
                                if name and w > 5 and h > 5:
                                    rect = (int(r.left), int(r.top), int(w), int(h))
                                    if not _in_region(rect):
                                        continue
                                    elements.append({
                                        'type': ctrl.ControlTypeName.replace('Control', ''),
                                        'name': name,
                                        'rect': rect,
                                    })
                                    count += 1
                        except Exception:
                            continue
        except Exception:
            pass

        if elements:
            return elements[:180]
    except Exception:
        pass

    # 2. Fallback: pywinauto (UIA backend)
    try:
        from pywinauto import Desktop
        desktop = Desktop(backend="uia")
        for win in desktop.windows()[:5]:
            if time.monotonic() >= deadline:
                break
            try:
                if not win.is_visible() or not win.is_enabled():
                    continue
                r = win.rectangle()
                rect = (int(r.left), int(r.top), int(r.width()), int(r.height()))
                if _in_region(rect):
                    elements.append({
                        'type': 'Window',
                        'name': win.window_text(),
                        'rect': rect,
                    })
                for child in win.descendants()[:20]:
                    if time.monotonic() >= deadline:
                        break
                    try:
                        if child.is_visible() and child.is_enabled():
                            cr = child.rectangle()
                            crect = (int(cr.left), int(cr.top), int(cr.width()), int(cr.height()))
                            if _in_region(crect):
                                elements.append({
                                    'type': child.friendly_class_name(),
                                    'name': child.window_text(),
                                    'rect': crect,
                                })
                    except Exception:
                        continue
            except Exception:
                continue
        if elements:
            return elements[:50]
    except Exception:
        pass

    # 3. Fallback: enumerate visible top-level windows using Win32 API
    try:
        import ctypes
        from ctypes import byref
        from ctypes.wintypes import HWND, RECT

        user32 = ctypes.windll.user32

        def enum_window_callback(hwnd, _):
            if user32.IsWindowVisible(hwnd) and user32.IsWindowEnabled(hwnd):
                rect = RECT()
                if user32.GetWindowRect(hwnd, byref(rect)):
                    width = rect.right - rect.left
                    height = rect.bottom - rect.top
                    if width > 50 and height > 30:
                        length = user32.GetWindowTextLengthW(hwnd)
                        buffer = ctypes.create_unicode_buffer(length + 1)
                        user32.GetWindowTextW(hwnd, buffer, length + 1)
                        win_title = buffer.value
                        if win_title:
                            box = (int(rect.left), int(rect.top), int(width), int(height))
                            if _in_region(box):
                                elements.append({
                                    'type': 'Window',
                                    'name': win_title,
                                    'rect': box,
                                })
            return True

        EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, HWND, ctypes.c_void_p)
        user32.EnumWindows(EnumWindowsProc(enum_window_callback), 0)
        return elements[:30]
    except Exception:
        return []


def os_get_cursor_pos() -> tuple[int, int]:
    try:
        import ctypes
        _ensure_dpi_awareness()
        class POINT(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
        pt = POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        return pt.x, pt.y
    except Exception:
        return 0, 0


def os_set_cursor_pos(x: int, y: int) -> None:
    try:
        import ctypes
        _ensure_dpi_awareness()
        ctypes.windll.user32.SetCursorPos(int(x), int(y))
    except Exception:
        pass


def os_mouse_click(x: Optional[int] = None, y: Optional[int] = None, button: str = "left", modifiers: str = "", show_target: bool = False) -> str:
    """Click the mouse at specified coordinates with optional visual feedback.
    
    Args:
        x, y: Screen coordinates (None to use current position)
        button: 'left', 'right', 'middle', or 'double'
        modifiers: Key modifiers like 'ctrl', 'shift', 'alt'
        show_target: If True, briefly show a visual indicator at target position
    """
    try:
        import ctypes
        import time

        btn = button.lower().strip() or "left"
        cur_x, cur_y = os_get_cursor_pos()
        target_x = int(x) if x is not None else cur_x
        target_y = int(y) if y is not None else cur_y
        
        # Visual debugging: show where we're clicking
        if show_target:
            try:
                from PIL import ImageGrab, ImageDraw
                import tempfile
                # Take screenshot
                img = ImageGrab.grab(all_screens=True)
                draw = ImageDraw.Draw(img)
                # Draw red crosshair at click position
                size = 20
                draw.line([target_x - size, target_y, target_x + size, target_y], fill='red', width=3)
                draw.line([target_x, target_y - size, target_x, target_y + size], fill='red', width=3)
                draw.ellipse([target_x - 5, target_y - 5, target_x + 5, target_y + 5], outline='red', width=2)
                # Save debug image
                debug_path = Path(tempfile.gettempdir()) / f"click_debug_{time.strftime('%H%M%S')}.png"
                img.save(str(debug_path))
                print(f"DEBUG: Click target visualized at {debug_path}")
            except Exception:
                pass
        
        os_set_cursor_pos(target_x, target_y)
        time.sleep(0.05)

        VK_CODES = {"ctrl": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B}
        pressed_mods = []
        if modifiers:
            for mod in modifiers.lower().replace("+", " ").split():
                if mod in VK_CODES:
                    ctypes.windll.user32.keybd_event(VK_CODES[mod], 0, 0, 0)
                    pressed_mods.append(VK_CODES[mod])

        down_flag, up_flag = 0x0002, 0x0004  # Left
        if btn == "right":
            down_flag, up_flag = 0x0008, 0x0010
        elif btn == "middle":
            down_flag, up_flag = 0x0020, 0x0040

        clicks = 2 if btn == "double" else 1
        for _ in range(clicks):
            ctypes.windll.user32.mouse_event(down_flag, 0, 0, 0, 0)
            time.sleep(0.05)
            ctypes.windll.user32.mouse_event(up_flag, 0, 0, 0, 0)
            if clicks > 1:
                time.sleep(0.08)

        for vk in reversed(pressed_mods):
            ctypes.windll.user32.keybd_event(vk, 0, 2, 0)

        return f"Clicked {btn} at ({target_x}, {target_y})" + (f" with {modifiers}" if modifiers else "")
    except Exception as exc:
        return f"Error executing mouse click: {exc}"


def os_mouse_click_element(element_id: Optional[int] = None, search_text: Optional[str] = None, button: str = "left") -> str:
    """Click a UI element by ID from annotated screenshot or by searching for text."""
    try:
        if element_id is not None:
            # Prefer exact elements captured by the last annotated screenshot so [N] never drifts.
            meta = _load_screenshot_elements_meta()
            cached_elements = list(meta.get("elements") or [])
            elements = cached_elements or detect_ui_elements()
            idx = int(element_id) - 1
            if 0 <= idx < len(elements):
                elem = elements[idx]
                x, y, w, h = elem['rect']
                center_x = x + w // 2
                center_y = y + h // 2
                result = os_mouse_click(center_x, center_y, button)
                stale_note = ""
                if cached_elements:
                    saved_hwnd = int(meta.get("hwnd") or 0)
                    captured_at = float(meta.get("captured_at") or 0.0)
                    cur_hwnd = _get_foreground_hwnd()
                    if saved_hwnd and cur_hwnd and saved_hwnd != cur_hwnd:
                        stale_note = " (Note: active window changed since last screenshot — verify position.)"
                    elif captured_at and (time.time() - captured_at) > 120:
                        stale_note = " (Note: screenshot cache is >2 min old — re-capture if layout changed.)"
                return f"Clicked element [{element_id}] {elem['type']} '{elem.get('name', '')}' at ({center_x}, {center_y}). {result}{stale_note}"
            else:
                return f"Error: Element ID {element_id} not found. Available: 1-{len(elements)}"

        elements = detect_ui_elements()

        if search_text:
            # Search for element by text
            search_lower = search_text.lower()
            matches = []
            for idx, elem in enumerate(elements, 1):
                name = elem.get('name', '').lower()
                if search_lower in name:
                    matches.append((idx, elem))
            
            if not matches:
                # Deep UIA fallback search on active foreground window (for HTML/browser controls)
                try:
                    import uiautomation as auto
                    fg = auto.GetForegroundControl()
                    if fg and fg.Exists(0.3, 0.05):
                        for ctrl, _depth in auto.WalkControl(fg, maxDepth=20):
                            try:
                                name = (ctrl.Name or "").strip()
                                if name and search_lower in name.lower():
                                    r = ctrl.BoundingRectangle
                                    w, h = r.width(), r.height()
                                    if w > 5 and h > 5:
                                        cx = int(r.left + w // 2)
                                        cy = int(r.top + h // 2)
                                        res = os_mouse_click(cx, cy, button)
                                        return f"{res}\nClicked deep UIA element {ctrl.ControlTypeName.replace('Control', '')} '{name}'"
                            except Exception:
                                continue
                except Exception:
                    pass
                return f"Error: No UI element found containing text '{search_text}'. Try take_screenshot() to see available elements."
            
            # Click first match
            idx, elem = matches[0]
            x, y, w, h = elem['rect']
            center_x = x + w // 2
            center_y = y + h // 2
            result = os_mouse_click(center_x, center_y, button)
            
            if len(matches) > 1:
                result += f"\nNote: {len(matches)} matches found, clicked first: [{idx}] {elem['type']} '{elem.get('name', '')}'"
            else:
                result += f"\nClicked element [{idx}] {elem['type']} '{elem.get('name', '')}'"
            
            return result
        else:
            return "Error: Either element_id or search_text is required."
            
    except Exception as exc:
        return f"Error clicking element: {exc}"


def os_find_text_on_screen(search_text: str) -> str:
    """Find text on screen using OCR (requires pytesseract and Tesseract-OCR installed)."""
    try:
        try:
            import pytesseract
            from PIL import ImageGrab, ImageDraw
        except ImportError:
            return "Error: pytesseract not installed. Install with: pip install pytesseract. Also install Tesseract-OCR from: https://github.com/UB-Mannheim/tesseract/wiki"
        
        # Take screenshot
        _ensure_dpi_awareness()
        origin_x, origin_y = _get_virtual_screen_origin()
        img = ImageGrab.grab(all_screens=True)
        
        # Perform OCR with bounding box data
        try:
            data = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT)
        except Exception as e:
            return f"Error: Tesseract-OCR not properly installed or configured. {str(e)}"
        
        # Find matching text
        search_lower = search_text.lower()
        matches = []
        
        n_boxes = len(data['text'])
        for i in range(n_boxes):
            text = data['text'][i].strip()
            if text and search_lower in text.lower():
                x, y, w, h = data['left'][i], data['top'][i], data['width'][i], data['height'][i]
                conf = data['conf'][i]
                if conf > 30:  # Filter low confidence
                    center_x = origin_x + x + w // 2
                    center_y = origin_y + y + h // 2
                    matches.append({
                        'text': text,
                        'position': (center_x, center_y),
                        'bounds': (origin_x + x, origin_y + y, w, h),
                        'confidence': conf
                    })
        
        if not matches:
            return f"Text '{search_text}' not found on screen. Try taking a screenshot to visually verify the text."
        
        # Return matches
        result = f"Found {len(matches)} occurrence(s) of text containing '{search_text}':\n"
        for idx, match in enumerate(matches[:10], 1):
            result += f"{idx}. '{match['text']}' at center ({match['position'][0]}, {match['position'][1]}) [confidence: {match['confidence']}%]\n"
        
        if len(matches) > 10:
            result += f"... and {len(matches) - 10} more matches\n"
        
        result += f"\nTo click the first match, use: mouse_click({matches[0]['position'][0]}, {matches[0]['position'][1]})"
        
        return result
        
    except Exception as exc:
        return f"Error finding text: {exc}"


def os_click_input_field(label_text: str, offset_x: int = 50) -> str:
    """Find label text via OCR and click input field next to it.

    Args:
        label_text: Partial or multi-word label text (e.g., "Name", "Father's Name", "Mobile")
        offset_x: Pixels right from label (default: 50px for web forms)
    """
    try:
        search = str(label_text or "").strip().lower()
        if not search:
            return "Error: label_text is required."

        # First check if pytesseract is available
        try:
            import pytesseract
            from PIL import ImageGrab, ImageDraw
            import time
        except ImportError:
            return "Error: pytesseract not installed. Install with: pip install pytesseract\nOR use manual click: mouse_click(x, y)"

        # Match screenshot, OCR bounds, and mouse coords in physical screen pixels
        _ensure_dpi_awareness()
        origin_x, origin_y = _get_virtual_screen_origin()
        img = ImageGrab.grab(all_screens=True)

        # Try OCR
        try:
            data = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT)
        except Exception as e:
            return f"Error: Tesseract-OCR not installed or not configured properly.\nError: {str(e)}\n\nINSTALL GUIDE:\n1. Download from: https://github.com/UB-Mannheim/tesseract/wiki\n2. Install Tesseract-OCR\n3. Add to PATH or set pytesseract.pytesseract.tesseract_cmd\n\nFallback: Use manual coordinates with mouse_click(x, y)"

        def _safe_conf(raw_conf: Any) -> float:
            try:
                return float(raw_conf)
            except (TypeError, ValueError):
                return -1.0

        # Collect valid OCR words (image-space coordinates)
        n = len(data.get('text', []))
        words: List[Dict[str, Any]] = []
        lines: Dict[Tuple[int, int, int], List[Dict[str, Any]]] = {}
        search_norm = " ".join(search.split())
        search_tokens = search_norm.split()

        for i in range(n):
            txt = str(data['text'][i] or "").strip()
            conf = _safe_conf(data['conf'][i])
            if not txt or conf <= 30:
                continue
            word = {
                'text': txt,
                'x': int(data['left'][i]),
                'y': int(data['top'][i]),
                'w': int(data['width'][i]),
                'h': int(data['height'][i]),
                'conf': int(round(conf)),
            }
            words.append(word)
            line_key = (
                int(data.get('block_num', [0] * n)[i]),
                int(data.get('par_num', [0] * n)[i]),
                int(data.get('line_num', [0] * n)[i]),
            )
            lines.setdefault(line_key, []).append(word)

        # Match single words or contiguous multi-word label phrases on the same OCR line
        matches: List[Dict[str, Any]] = []
        if len(search_tokens) == 1:
            for word in words:
                if search_norm in word['text'].lower():
                    matches.append(word)
        else:
            for line_words in lines.values():
                if len(line_words) < len(search_tokens):
                    continue
                for start in range(len(line_words) - len(search_tokens) + 1):
                    window = line_words[start:start + len(search_tokens)]
                    joined = " ".join(w['text'] for w in window)
                    if search_norm in joined.lower():
                        min_x = min(w['x'] for w in window)
                        min_y = min(w['y'] for w in window)
                        max_x = max(w['x'] + w['w'] for w in window)
                        max_y = max(w['y'] + w['h'] for w in window)
                        avg_conf = int(round(sum(w['conf'] for w in window) / len(window)))
                        matches.append({
                            'text': joined,
                            'x': min_x,
                            'y': min_y,
                            'w': max_x - min_x,
                            'h': max_y - min_y,
                            'conf': avg_conf,
                        })
                # Fallback: substring match across the entire line (handles split punctuation/words)
                if not matches:
                    full_line = " ".join(w['text'] for w in line_words)
                    if search_norm in full_line.lower():
                        min_x = min(w['x'] for w in line_words)
                        min_y = min(w['y'] for w in line_words)
                        max_x = max(w['x'] + w['w'] for w in line_words)
                        max_y = max(w['y'] + w['h'] for w in line_words)
                        avg_conf = int(round(sum(w['conf'] for w in line_words) / len(line_words)))
                        matches.append({
                            'text': full_line,
                            'x': min_x,
                            'y': min_y,
                            'w': max_x - min_x,
                            'h': max_y - min_y,
                            'conf': avg_conf,
                        })

        if not matches:
            all_text = [w['text'] for w in words if w['conf'] > 40][:15]
            return f"Text '{label_text}' not found via OCR.\n\nTop text found on screen:\n" + "\n".join(all_text) + "\n\nTry:\n1. Use exact visible text\n2. Use find_text_on_screen() to verify\n3. Use manual mouse_click(x, y) with coordinates from screenshot"

        # Use best match (highest confidence, preferring tighter matches on tie)
        best = max(matches, key=lambda m: (m['conf'], -len(m['text'])))
        x, y, w, h = best['x'], best['y'], best['w'], best['h']

        # Calculate image-space click position (for debug overlay) and real screen-space coordinates
        img_click_x = x + w + int(offset_x)
        img_click_y = y + (h // 2)
        screen_x = origin_x + x
        screen_y = origin_y + y
        screen_click_x = origin_x + img_click_x
        screen_click_y = origin_y + img_click_y

        # Create debug visualization using image-space coordinates
        try:
            debug_img = img.copy()
            draw = ImageDraw.Draw(debug_img)

            # Draw all matches in yellow
            for m in matches:
                draw.rectangle([m['x'], m['y'], m['x'] + m['w'], m['y'] + m['h']],
                               outline='yellow', width=2)

            # Draw best match in blue
            draw.rectangle([x, y, x + w, y + h], outline='blue', width=4)
            draw.text((x, max(0, y - 25)), f"Label: '{best['text']}' ({best['conf']}%)", fill='blue')

            # Draw click target in RED with large crosshair
            size = 40
            draw.line([img_click_x - size, img_click_y, img_click_x + size, img_click_y], fill='red', width=5)
            draw.line([img_click_x, img_click_y - size, img_click_x, img_click_y + size], fill='red', width=5)
            draw.ellipse([img_click_x - 10, img_click_y - 10, img_click_x + 10, img_click_y + 10], outline='red', width=4)
            draw.text((min(img.width - 180, img_click_x + 20), max(0, img_click_y - 30)),
                      f"CLICK HERE ({screen_click_x},{screen_click_y})", fill='red')

            # Save debug image
            SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
            debug_path = SCREENSHOTS_DIR / f"click_debug_{time.strftime('%H%M%S')}.png"
            debug_img.save(str(debug_path))
            debug_note = f"\n\n📸 Debug image saved: {debug_path}\n   Blue box = found label, Red crosshair = click target"
        except Exception:
            debug_note = ""

        # Execute click at physical virtual-screen coordinates
        result = os_mouse_click(screen_click_x, screen_click_y)

        return (f"✓ Found '{best['text']}' (conf {best['conf']}%) at screen position ({screen_x},{screen_y})\n"
                f"✓ Label size: {w}x{h}px\n"
                f"✓ Calculated click position: ({screen_click_x},{screen_click_y}) [+{offset_x}px offset]\n"
                f"✓ {result}{debug_note}")

    except Exception as exc:
        import traceback
        return f"ERROR in click_input_field:\n{exc}\n\nStack trace:\n{traceback.format_exc()}\n\nFallback: Use mouse_click(x, y) with manual coordinates."


def os_mouse_move(x: int, y: int) -> str:
    try:
        os_set_cursor_pos(x, y)
        return f"Moved cursor to ({x}, {y})"
    except Exception as exc:
        return f"Error moving cursor: {exc}"


def os_mouse_hold(
    x: Optional[int] = None,
    y: Optional[int] = None,
    duration_ms: int = 3000,
    button: str = "left",
    modifiers: str = "",
) -> str:
    """Press and hold a mouse button at (x, y) or current cursor position for duration_ms milliseconds."""
    try:
        import ctypes
        import time

        user32 = ctypes.windll.user32
        btn = button.lower().strip() or "left"
        btn_flags = {
            "left": (0x0002, 0x0004),
            "right": (0x0008, 0x0010),
            "middle": (0x0020, 0x0040),
        }
        if btn not in btn_flags:
            return f"Error: unsupported mouse button {button!r}. Use 'left', 'right', or 'middle'."

        hold_ms = max(50, min(30000, int(duration_ms)))
        down_flag, up_flag = btn_flags[btn]

        if x is not None and y is not None:
            os_set_cursor_pos(int(x), int(y))
            time.sleep(0.05)

        mod_keys: List[int] = []
        VK_MODS = {"ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B}
        if modifiers:
            for m in modifiers.lower().replace("+", " ").split():
                if m in VK_MODS and VK_MODS[m] not in mod_keys:
                    mod_keys.append(VK_MODS[m])

        for vk in mod_keys:
            user32.keybd_event(vk, 0, 0, 0)
        if mod_keys:
            time.sleep(0.02)

        user32.mouse_event(down_flag, 0, 0, 0, 0)
        try:
            time.sleep(hold_ms / 1000.0)
        finally:
            user32.mouse_event(up_flag, 0, 0, 0, 0)
            for vk in reversed(mod_keys):
                user32.keybd_event(vk, 0, 0x0002, 0)

        pos_txt = f"({int(x)}, {int(y)})" if x is not None and y is not None else "current cursor position"
        mod_txt = f" with {modifiers}" if mod_keys else ""
        return f"Held {btn} mouse button at {pos_txt}{mod_txt} for {hold_ms} ms."
    except Exception as exc:
        return f"Error holding mouse button: {exc}"


def os_mouse_drag(x1: int, y1: int, x2: int, y2: int, button: str = "left") -> str:
    try:
        import ctypes
        import time
        btn = button.lower().strip() or "left"
        down_flag, up_flag = (0x0002, 0x0004) if btn != "right" else (0x0008, 0x0010)

        os_set_cursor_pos(x1, y1)
        time.sleep(0.05)
        ctypes.windll.user32.mouse_event(down_flag, 0, 0, 0, 0)
        time.sleep(0.05)

        # Smooth drag interpolation in 10 steps
        steps = 10
        for step in range(1, steps + 1):
            curr_x = int(x1 + (x2 - x1) * (step / steps))
            curr_y = int(y1 + (y2 - y1) * (step / steps))
            os_set_cursor_pos(curr_x, curr_y)
            time.sleep(0.01)

        time.sleep(0.05)
        ctypes.windll.user32.mouse_event(up_flag, 0, 0, 0, 0)
        return f"Dragged from ({x1}, {y1}) to ({x2}, {y2})"
    except Exception as exc:
        return f"Error executing drag: {exc}"


_EXTENDED_VKS = {
    0x21, 0x22, 0x23, 0x24,  # pageup, pagedown, end, home
    0x25, 0x26, 0x27, 0x28,  # arrow keys
    0x2C, 0x2D, 0x2E,        # printscreen, insert, delete
    0x5B, 0x5C, 0x5D,        # lwin, rwin, apps
    0x90,                    # numlock
    0xA3, 0xA5,              # rctrl, ralt
}


def _win32_send_keyboard_events(events: List[Tuple[int, int, int]]) -> int:
    """Send a batch of (wVk, wScan, dwFlags) keyboard events via Win32 SendInput."""
    import ctypes

    if not events:
        return 0
    user32 = ctypes.windll.user32
    ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ("wVk", ctypes.c_ushort),
            ("wScan", ctypes.c_ushort),
            ("dwFlags", ctypes.c_ulong),
            ("time", ctypes.c_ulong),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ("dx", ctypes.c_long),
            ("dy", ctypes.c_long),
            ("mouseData", ctypes.c_ulong),
            ("dwFlags", ctypes.c_ulong),
            ("time", ctypes.c_ulong),
            ("dwExtraInfo", ULONG_PTR),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ("uMsg", ctypes.c_ulong),
            ("wParamL", ctypes.c_ushort),
            ("wParamH", ctypes.c_ushort),
        ]

    class INPUT(ctypes.Structure):
        class _INPUT(ctypes.Union):
            _fields_ = [
                ("ki", KEYBDINPUT),
                ("mi", MOUSEINPUT),
                ("hi", HARDWAREINPUT),
            ]
        _fields_ = [
            ("type", ctypes.c_ulong),
            ("_input", _INPUT),
        ]

    INPUT_KEYBOARD = 1
    arr = (INPUT * len(events))()
    for i, (vk, scan, flags) in enumerate(events):
        arr[i].type = INPUT_KEYBOARD
        arr[i]._input.ki.wVk = vk
        arr[i]._input.ki.wScan = scan
        arr[i]._input.ki.dwFlags = flags
        arr[i]._input.ki.time = 0
        arr[i]._input.ki.dwExtraInfo = 0
    return int(user32.SendInput(len(events), arr, ctypes.sizeof(INPUT)))


def _parse_hotkey_tokens(hotkey: str) -> List[str]:
    """Parse hotkey strings while preserving literal '+' (e.g. 'ctrl++', '+')."""
    s = str(hotkey or "").strip().lower()
    if not s:
        return []
    if "+" not in s:
        return s.split()
    parts = s.split("+")
    tokens: List[str] = []
    i = 0
    while i < len(parts):
        p = parts[i].strip()
        if p:
            tokens.extend(p.split())
        elif i + 1 < len(parts) and parts[i + 1].strip() == "":
            tokens.append("+")
            i += 1
        elif i == len(parts) - 1 and tokens:
            tokens.append("+")
        i += 1
    return tokens


def os_keyboard_type(text: str, delay_ms: int = 20) -> str:
    """Type text via Win32 SendInput with UTF-16 surrogate pairs and Enter/Tab handling."""
    try:
        import ctypes

        if not text:
            return "Error: text is required."

        user32 = ctypes.windll.user32
        KEYEVENTF_UNICODE = 0x0004
        KEYEVENTF_KEYUP = 0x0002

        normalized = text.replace("\r\n", "\n").replace("\r", "\n")
        delay_sec = max(0, min(int(delay_ms), 200)) / 1000.0
        vk_return_scan = int(user32.MapVirtualKeyW(0x0D, 0))
        vk_tab_scan = int(user32.MapVirtualKeyW(0x09, 0))

        # Give the target window a moment to be ready
        time.sleep(0.08)

        char_count = 0
        total_chars = len(normalized)
        for char in normalized:
            if char == "\n":
                sent = _win32_send_keyboard_events([
                    (0x0D, vk_return_scan, 0),
                    (0x0D, vk_return_scan, KEYEVENTF_KEYUP),
                ])
                expected = 2
            elif char == "\t":
                sent = _win32_send_keyboard_events([
                    (0x09, vk_tab_scan, 0),
                    (0x09, vk_tab_scan, KEYEVENTF_KEYUP),
                ])
                expected = 2
            else:
                # Encode to UTF-16-LE so non-BMP chars (emojis > U+FFFF) emit surrogate pairs properly
                raw_u16 = char.encode("utf-16-le")
                units = [
                    int.from_bytes(raw_u16[i:i + 2], "little")
                    for i in range(0, len(raw_u16), 2)
                ]
                events: List[Tuple[int, int, int]] = []
                for unit in units:
                    events.append((0, unit, KEYEVENTF_UNICODE))
                    events.append((0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP))
                sent = _win32_send_keyboard_events(events)
                expected = len(events)

            if sent < expected:
                return (
                    f"Error: SendInput failed at character {char_count + 1} ({char!r}). "
                    "Ensure a text field is focused and not running elevated (admin) relative to this process."
                )

            char_count += 1
            if delay_sec > 0 and char_count < total_chars:
                time.sleep(delay_sec)

        preview = normalized[:50] + ("..." if len(normalized) > 50 else "")
        return f'Successfully typed {char_count} character(s) into active window: "{preview}"'
    except Exception as exc:
        import traceback
        return f"Error typing text: {exc}\n{traceback.format_exc()}"


def os_keyboard_hotkey(hotkey: str) -> str:
    """Send a key or key combination via Win32 SendInput (supports literal '+', punctuation, extended keys)."""
    try:
        import ctypes

        user32 = ctypes.windll.user32
        KEYEVENTF_EXTENDEDKEY = 0x0001
        KEYEVENTF_KEYUP = 0x0002

        VK_MAP = {
            "ctrl": 0x11, "control": 0x11, "lctrl": 0xA2, "rctrl": 0xA3,
            "shift": 0x10, "lshift": 0xA0, "rshift": 0xA1,
            "alt": 0x12, "lalt": 0xA4, "ralt": 0xA5,
            "win": 0x5B, "super": 0x5B, "meta": 0x5B, "lwin": 0x5B, "rwin": 0x5C,
            "apps": 0x5D, "menu": 0x5D,
            "enter": 0x0D, "return": 0x0D,
            "tab": 0x09,
            "esc": 0x1B, "escape": 0x1B,
            "backspace": 0x08, "bs": 0x08,
            "space": 0x20,
            "delete": 0x2E, "del": 0x2E,
            "insert": 0x2D, "ins": 0x2D,
            "capslock": 0x14, "numlock": 0x90, "scrolllock": 0x91,
            "printscreen": 0x2C, "prtsc": 0x2C, "pause": 0x13,
            "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
            "pageup": 0x21, "pgup": 0x21, "pagedown": 0x22, "pgdn": 0x22,
            "home": 0x24, "end": 0x23,
            "plus": 0xBB, "equal": 0xBB, "minus": 0xBD,
            "comma": 0xBC, "period": 0xBE, "slash": 0xBF,
            "backslash": 0xDC, "semicolon": 0xBA, "quote": 0xDE,
            "bracketleft": 0xDB, "bracketright": 0xDD, "backtick": 0xC0,
        }
        for fn in range(1, 25):
            VK_MAP[f"f{fn}"] = 0x6F + fn

        keys = _parse_hotkey_tokens(hotkey)
        if not keys:
            return "Error: hotkey is required."

        vk_keys: List[int] = []
        for k in keys:
            if k in VK_MAP:
                vk_keys.append(VK_MAP[k])
            elif len(k) == 1:
                ch_upper = k.upper()
                if "A" <= ch_upper <= "Z" or "0" <= ch_upper <= "9":
                    vk_keys.append(ord(ch_upper))
                else:
                    vk_scan = int(user32.VkKeyScanW(ord(k)))
                    if vk_scan == -1:
                        return f"Error: unknown key {k!r} in hotkey {hotkey!r}."
                    vk_keys.append(vk_scan & 0xFF)
            else:
                return f"Error: unknown key {k!r} in hotkey {hotkey!r}."

        down_events: List[Tuple[int, int, int]] = []
        up_events: List[Tuple[int, int, int]] = []
        for vk in vk_keys:
            scan = int(user32.MapVirtualKeyW(vk, 0))
            ext = KEYEVENTF_EXTENDEDKEY if vk in _EXTENDED_VKS else 0
            down_events.append((vk, scan, ext))
        for vk in reversed(vk_keys):
            scan = int(user32.MapVirtualKeyW(vk, 0))
            ext = KEYEVENTF_EXTENDEDKEY if vk in _EXTENDED_VKS else 0
            up_events.append((vk, scan, ext | KEYEVENTF_KEYUP))

        sent_down = _win32_send_keyboard_events(down_events)
        time.sleep(0.04)
        sent_up = _win32_send_keyboard_events(up_events)
        if sent_down < len(down_events) or sent_up < len(up_events):
            return f"Error: SendInput failed for hotkey {hotkey!r} (target window may be elevated)."
        return f"Sent key combo: {hotkey}"
    except Exception as exc:
        return f"Error executing hotkey: {exc}"


def os_keyboard_hold(key: str, duration_ms: int = 3000) -> str:
    """Press and hold a single key or key combo for duration_ms milliseconds via Win32 SendInput."""
    try:
        import ctypes

        user32 = ctypes.windll.user32
        KEYEVENTF_EXTENDEDKEY = 0x0001
        KEYEVENTF_KEYUP = 0x0002

        VK_MAP = {
            "ctrl": 0x11, "control": 0x11, "lctrl": 0xA2, "rctrl": 0xA3,
            "shift": 0x10, "lshift": 0xA0, "rshift": 0xA1,
            "alt": 0x12, "lalt": 0xA4, "ralt": 0xA5,
            "win": 0x5B, "super": 0x5B, "meta": 0x5B, "lwin": 0x5B, "rwin": 0x5C,
            "apps": 0x5D, "menu": 0x5D,
            "enter": 0x0D, "return": 0x0D,
            "tab": 0x09,
            "esc": 0x1B, "escape": 0x1B,
            "backspace": 0x08, "bs": 0x08,
            "space": 0x20,
            "delete": 0x2E, "del": 0x2E,
            "insert": 0x2D, "ins": 0x2D,
            "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
            "pageup": 0x21, "pgup": 0x21, "pagedown": 0x22, "pgdn": 0x22,
            "home": 0x24, "end": 0x23,
            "plus": 0xBB, "equal": 0xBB, "minus": 0xBD,
            "comma": 0xBC, "period": 0xBE, "slash": 0xBF,
            "backslash": 0xDC, "semicolon": 0xBA, "quote": 0xDE,
            "bracketleft": 0xDB, "bracketright": 0xDD, "backtick": 0xC0,
        }
        for fn in range(1, 25):
            VK_MAP[f"f{fn}"] = 0x6F + fn

        keys = _parse_hotkey_tokens(key)
        if not keys:
            return "Error: key is required."

        vk_keys: List[int] = []
        for k in keys:
            if k in VK_MAP:
                vk_keys.append(VK_MAP[k])
            elif len(k) == 1:
                ch_upper = k.upper()
                if "A" <= ch_upper <= "Z" or "0" <= ch_upper <= "9":
                    vk_keys.append(ord(ch_upper))
                else:
                    vk_scan = int(user32.VkKeyScanW(ord(k)))
                    if vk_scan == -1:
                        return f"Error: unknown key {k!r} in {key!r}."
                    vk_keys.append(vk_scan & 0xFF)
            else:
                return f"Error: unknown key {k!r} in {key!r}."

        hold_ms = max(50, min(30000, int(duration_ms)))
        down_events: List[Tuple[int, int, int]] = []
        up_events: List[Tuple[int, int, int]] = []
        for vk in vk_keys:
            scan = int(user32.MapVirtualKeyW(vk, 0))
            ext = KEYEVENTF_EXTENDEDKEY if vk in _EXTENDED_VKS else 0
            down_events.append((vk, scan, ext))
        for vk in reversed(vk_keys):
            scan = int(user32.MapVirtualKeyW(vk, 0))
            ext = KEYEVENTF_EXTENDEDKEY if vk in _EXTENDED_VKS else 0
            up_events.append((vk, scan, ext | KEYEVENTF_KEYUP))

        sent_down = _win32_send_keyboard_events(down_events)
        if sent_down < len(down_events):
            _win32_send_keyboard_events(up_events)
            return f"Error: SendInput failed pressing {key!r} (target window may be elevated)."
        try:
            time.sleep(hold_ms / 1000.0)
        finally:
            sent_up = _win32_send_keyboard_events(up_events)
        if sent_up < len(up_events):
            return f"Error: SendInput failed releasing {key!r} (target window may be elevated)."
        return f"Held key {key!r} for {hold_ms} ms."
    except Exception as exc:
        return f"Error holding key: {exc}"


def os_mouse_scroll(amount: int) -> str:
    try:
        import ctypes
        # WHEEL_DELTA is 120
        ticks = int(amount) * 120
        ctypes.windll.user32.mouse_event(0x0800, 0, 0, ticks, 0)
        return f"Scrolled mouse wheel by {amount} units."
    except Exception as exc:
        return f"Error scrolling mouse: {exc}"


def os_list_windows(filter_text: str = "") -> str:
    """List visible top-level Windows application windows."""
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        windows: List[str] = []
        needle = filter_text.strip().lower()

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

        def _enum_cb(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title_text = buf.value.strip()
            if not title_text:
                return True
            if needle and needle not in title_text.lower():
                return True
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            windows.append(f"[{len(windows) + 1}] hwnd={hwnd} pid={pid.value} title='{title_text}'")
            return True

        user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
        if not windows:
            return f"No visible windows found{f' matching {filter_text!r}' if needle else ''}."
        return f"Visible Windows ({len(windows)}):\n" + "\n".join(windows)
    except Exception as exc:
        return f"Error listing windows: {exc}"


def os_focus_window(title_query: str) -> str:
    """Restore (if minimized) and reliably bring a matching top-level window to the foreground."""
    try:
        import ctypes
        from ctypes import wintypes

        needle = title_query.strip().lower()
        if not needle:
            return "Error: title_query is required."

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
        user32.AttachThreadInput.restype = wintypes.BOOL
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.SetForegroundWindow.restype = wintypes.BOOL
        user32.BringWindowToTop.argtypes = [wintypes.HWND]
        user32.BringWindowToTop.restype = wintypes.BOOL
        user32.GetForegroundWindow.restype = wintypes.HWND

        matches: List[Tuple[int, int, str]] = []
        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

        def _enum_cb(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title_text = buf.value.strip()
            tl = title_text.lower()
            if title_text and needle in tl:
                # Prefer exact match (0), then prefix (1), then substring (2)
                rank = 0 if tl == needle else (1 if tl.startswith(needle) else 2)
                matches.append((rank, int(hwnd), title_text))
            return True

        user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
        if not matches:
            return f"Error: no visible window matching '{title_query}'."

        matches.sort(key=lambda item: item[0])
        _rank, hwnd, matched_title = matches[0]
        SW_RESTORE = 9
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)

        # Attempt 1: direct SetForegroundWindow
        user32.SetForegroundWindow(hwnd)
        if int(user32.GetForegroundWindow() or 0) != hwnd:
            # Attempt 2: AttachThreadInput bypass for Windows foreground lock
            cur_tid = int(kernel32.GetCurrentThreadId())
            fg_hwnd = user32.GetForegroundWindow()
            fg_tid = int(user32.GetWindowThreadProcessId(fg_hwnd, None)) if fg_hwnd else 0
            tgt_tid = int(user32.GetWindowThreadProcessId(hwnd, None))
            attached_fg = False
            attached_tgt = False
            try:
                if fg_tid and fg_tid != cur_tid:
                    attached_fg = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
                if tgt_tid and tgt_tid != cur_tid and tgt_tid != fg_tid:
                    attached_tgt = bool(user32.AttachThreadInput(cur_tid, tgt_tid, True))
                user32.BringWindowToTop(hwnd)
                user32.SetForegroundWindow(hwnd)
            finally:
                if attached_tgt:
                    user32.AttachThreadInput(cur_tid, tgt_tid, False)
                if attached_fg:
                    user32.AttachThreadInput(cur_tid, fg_tid, False)

        if int(user32.GetForegroundWindow() or 0) != hwnd:
            # Attempt 3: harmless Alt key tap unlocks SetForegroundWindow on restricted desktops
            _win32_send_keyboard_events([(0x12, 0x38, 0), (0x12, 0x38, 0x0002)])
            time.sleep(0.03)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)

        if int(user32.GetForegroundWindow() or 0) == hwnd:
            return f"Focused window '{matched_title}' (hwnd={hwnd})."
        return (
            f"Warning: requested focus for '{matched_title}' (hwnd={hwnd}), "
            "but Windows kept another window in the foreground (it may be elevated/admin)."
        )
    except Exception as exc:
        return f"Error focusing window: {exc}"


def _open_clipboard_with_retry(user32: Any, retries: int = 5) -> bool:
    for attempt in range(retries):
        if user32.OpenClipboard(None):
            return True
        if attempt < retries - 1:
            time.sleep(0.02)
    return False


def _configure_win32_clipboard(kernel32: Any, user32: Any) -> None:
    import ctypes
    from ctypes import wintypes

    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = wintypes.LPVOID
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalFree.restype = wintypes.HGLOBAL
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE


def os_get_clipboard() -> str:
    """Read Unicode plain text directly from the Windows clipboard via ctypes (~1ms)."""
    try:
        import ctypes

        CF_UNICODETEXT = 13
        kernel32 = ctypes.windll.kernel32
        user32 = ctypes.windll.user32
        _configure_win32_clipboard(kernel32, user32)

        if not _open_clipboard_with_retry(user32):
            return "Error reading clipboard: clipboard is locked by another application."
        try:
            if not user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
                return "Clipboard is empty (or contains non-text data)."
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if not handle:
                return "Clipboard is empty."
            ptr = kernel32.GlobalLock(handle)
            if not ptr:
                return "Error reading clipboard: could not lock clipboard memory."
            try:
                text = ctypes.wstring_at(ptr)
            finally:
                kernel32.GlobalUnlock(handle)
        finally:
            user32.CloseClipboard()

        if not text:
            return "Clipboard is empty."
        return text
    except Exception as exc:
        return f"Error reading clipboard: {exc}"


def os_set_clipboard(text: str) -> str:
    """Write Unicode text directly to the Windows clipboard via ctypes (~1ms)."""
    try:
        import ctypes

        CF_UNICODETEXT = 13
        GMEM_MOVEABLE = 0x0002
        kernel32 = ctypes.windll.kernel32
        user32 = ctypes.windll.user32
        _configure_win32_clipboard(kernel32, user32)

        if not _open_clipboard_with_retry(user32):
            return "Error setting clipboard: clipboard is locked by another application."
        try:
            if not user32.EmptyClipboard():
                return "Error setting clipboard: EmptyClipboard failed."
            if not text:
                return "Cleared clipboard."
            raw = text.encode("utf-16-le") + b"\x00\x00"
            hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(raw))
            if not hmem:
                return "Error setting clipboard: GlobalAlloc failed."
            ptr = kernel32.GlobalLock(hmem)
            if not ptr:
                kernel32.GlobalFree(hmem)
                return "Error setting clipboard: GlobalLock failed."
            try:
                ctypes.memmove(ptr, raw, len(raw))
            finally:
                kernel32.GlobalUnlock(hmem)
            if not user32.SetClipboardData(CF_UNICODETEXT, hmem):
                kernel32.GlobalFree(hmem)
                return "Error setting clipboard: SetClipboardData failed."
        finally:
            user32.CloseClipboard()

        return f"Copied {len(text)} character(s) to clipboard."
    except Exception as exc:
        return f"Error setting clipboard: {exc}"


def os_wait_ms(ms: int) -> str:
    """Pause execution for the requested number of milliseconds (clamped 0..30000)."""
    clamped = max(0, min(30000, int(ms)))
    time.sleep(clamped / 1000.0)
    return f"Waited {clamped} ms."


def _paint_overlay_running() -> bool:
    pid_file = SCREENSHOTS_DIR / ".paint_overlay.pid"
    if not pid_file.exists():
        return False
    try:
        pid = int(pid_file.read_text(encoding="utf-8").strip())
        if pid <= 0:
            return False
        if os.name == "nt":
            proc = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            return str(pid) in (proc.stdout or "")
        os.kill(pid, 0)
        return True
    except Exception:
        return False


def os_launch_screen_paint() -> str:
    """Launch the transparent PyQt6 screen paint overlay in a fully detached process.

    On Windows, spawns outside any parent Job Object (e.g. `codex exec` MCP child tree)
    so the overlay and its drawings stay visible after the AI response finishes.
    """
    if _paint_overlay_running():
        return "Screen Paint overlay is already running (Esc to exit, 1-9 tools, Ctrl+Z undo, Ctrl+S save)."
    script_path = Path(__file__).with_name("screen_paint.py")
    if not script_path.exists():
        return f"Error: {script_path.name} not found."
    try:
        SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
        py_exe = sys.executable
        if os.name == "nt":
            # Prefer pythonw.exe if present so no console flashes.
            pyw = Path(py_exe).with_name("pythonw.exe")
            if pyw.exists():
                py_exe = str(pyw)
            cmd_args = [py_exe, str(script_path), str(SCREENSHOTS_DIR)]
            cmd_line = subprocess.list2cmdline(cmd_args)
            CREATE_BREAKAWAY_FROM_JOB = 0x01000000
            DETACHED_PROCESS = 0x00000008
            CREATE_NEW_PROCESS_GROUP = 0x00000200
            launched = False
            # 1. Try CIM Win32_Process.Create first — always escapes parent Job Objects.
            try:
                ps_cmd = (
                    "Invoke-CimMethod -ClassName Win32_Process -MethodName Create "
                    f"-Arguments @{{CommandLine='{cmd_line.replace(chr(39), chr(39)*2)}'}} | Out-Null"
                )
                proc = subprocess.run(
                    ["powershell.exe", "-NoProfile", "-Command", ps_cmd],
                    capture_output=True,
                    text=True,
                    timeout=8,
                )
                if proc.returncode == 0:
                    launched = True
            except Exception:
                launched = False
            # 2. Fallback: direct Popen with breakaway flags.
            if not launched:
                try:
                    subprocess.Popen(
                        cmd_args,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB,
                        close_fds=True,
                    )
                except OSError:
                    subprocess.Popen(
                        cmd_args,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP,
                        close_fds=True,
                    )
        else:
            subprocess.Popen(
                [py_exe, str(script_path), str(SCREENSHOTS_DIR)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
                close_fds=True,
            )
        return "Launched Screen Paint overlay (Esc exit, F8 click-through, 1-9 tools, Ctrl+Z undo, Ctrl+S save, Tab hide toolbar, Scroll width)."
    except Exception as exc:
        return f"Error launching Screen Paint overlay: {exc}"


def _send_paint_command(cmd: Dict[str, Any], auto_launch: bool = True) -> str:
    was_running = _paint_overlay_running()
    if not was_running:
        if not auto_launch:
            return "Error: Screen Paint overlay is not running. Call screen_paint first."
        launch_msg = os_launch_screen_paint()
        if launch_msg.startswith("Error"):
            return launch_msg
        # Give the overlay a moment to initialize its IPC timer before appending.
        deadline = time.time() + 3.0
        while time.time() < deadline:
            if _paint_overlay_running():
                break
            time.sleep(0.1)
        time.sleep(0.15)
    try:
        SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
        cmd_file = SCREENSHOTS_DIR / ".paint_commands.jsonl"
        with cmd_file.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(cmd, ensure_ascii=False) + "\n")
        return f"Sent paint command: {cmd.get('action') or cmd.get('tool')}" + ("" if was_running else " (launched overlay)")
    except Exception as exc:
        return f"Error sending paint command: {exc}"


def os_screen_paint_draw(
    tool: str,
    color: str = "#FF3B30",
    width: int = 4,
    x1: Optional[float] = None,
    y1: Optional[float] = None,
    x2: Optional[float] = None,
    y2: Optional[float] = None,
    x: Optional[float] = None,
    y: Optional[float] = None,
    text: str = "",
    points: Optional[List[Any]] = None,
    coord_space: str = "physical",
) -> str:
    t = str(tool or "").strip().lower()
    if t not in {"pen", "pencil", "marker", "line", "arrow", "rect", "ellipse", "text", "eraser"}:
        return "Error: tool must be one of pen, pencil, marker, line, arrow, rect, ellipse, text, eraser."
    cs = str(coord_space or "physical").strip().lower()
    if cs not in {"physical", "logical"}:
        return "Error: coord_space must be 'physical' or 'logical'."
    payload: Dict[str, Any] = {
        "action": t,
        "color": str(color or "#FF3B30"),
        "width": max(1, min(40, int(width or 4))),
        "coord_space": cs,
    }
    if t in {"pen", "pencil", "marker", "eraser"}:
        if not isinstance(points, list) or len(points) < 2:
            return f"Error: tool '{t}' requires points as a list of at least two [x, y] pairs."
        clean_points: List[List[float]] = []
        for pt in points:
            if not isinstance(pt, (list, tuple)) or len(pt) < 2:
                return f"Error: each point for '{t}' must be a numeric [x, y] pair."
            try:
                clean_points.append([float(pt[0]), float(pt[1])])
            except (TypeError, ValueError):
                return f"Error: invalid numeric coordinate in points: {pt!r}"
        payload["points"] = clean_points
    elif t == "text":
        if not str(text or "").strip():
            return "Error: tool 'text' requires non-empty text."
        payload["x"] = float(x if x is not None else (x1 if x1 is not None else 100))
        payload["y"] = float(y if y is not None else (y1 if y1 is not None else 100))
        payload["text"] = str(text)
    else:
        if None in (x1, y1, x2, y2):
            return f"Error: tool '{t}' requires x1, y1, x2, y2 coordinates."
        payload["x1"] = float(x1)
        payload["y1"] = float(y1)
        payload["x2"] = float(x2)
        payload["y2"] = float(y2)
    return _send_paint_command(payload, auto_launch=True)


def os_screen_paint_control(action: str) -> str:
    a = str(action or "").strip().lower()
    if a == "passthrough":
        a = "clickthrough"
    if a not in {"clear", "undo", "redo", "save", "close", "clickthrough", "draw"}:
        return "Error: action must be one of clear, undo, redo, save, close, clickthrough, draw."
    return _send_paint_command({"action": a}, auto_launch=False)


def check_agent_browser() -> str:
    """Check if agent-browser command is available on the system."""
    try:
        import subprocess
        result = subprocess.run(
            "agent-browser --help",
            capture_output=True,
            text=True,
            timeout=5,
            shell=True
        )
        if result.returncode == 0:
            return "[OK] agent-browser is AVAILABLE. Use browser automation tools (browser_open, browser_click, browser_type) for web forms instead of screenshots."
        else:
            return "[ERROR] agent-browser command found but returned error. Install or configure agent-browser."
    except FileNotFoundError:
        return "[NOT FOUND] agent-browser NOT FOUND. Install agent-browser for web automation, or use screenshot-based automation as fallback."
    except subprocess.TimeoutExpired:
        return "[WARN] agent-browser check timed out."
    except Exception as exc:
        return f"[WARN] Error checking agent-browser: {exc}"


def browser_open(url: str, headed: bool = True) -> str:
    """Open URL in agent-browser controlled browser instance."""
    try:
        import subprocess
        mode = "--headed" if headed else "--headless"
        cmd = f'agent-browser open {mode} "{url}"'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=30,
            shell=True
        )
        if result.returncode == 0:
            return f"[OK] Opened {url} in agent-browser ({'visible' if headed else 'headless'} mode).\nOutput: {result.stdout.strip()}"
        else:
            return f"[ERROR] Error opening browser:\n{result.stderr.strip()}"
    except Exception as exc:
        return f"[ERROR] {exc}\n\nFallback: Use screenshot-based automation instead."


def browser_click(selector: str) -> str:
    """Click element by CSS selector in agent-browser."""
    try:
        import subprocess
        cmd = f'agent-browser click "{selector}"'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            shell=True
        )
        if result.returncode == 0:
            return f"[OK] Clicked element: {selector}\nOutput: {result.stdout.strip()}"
        else:
            return f"[ERROR] Error clicking {selector}:\n{result.stderr.strip()}"
    except Exception as exc:
        return f"[ERROR] {exc}"


def browser_type(selector: str, text: str) -> str:
    """Type text into element by CSS selector in agent-browser."""
    try:
        import subprocess
        # Escape double quotes in text for shell command
        escaped_text = text.replace('"', '\\"')
        cmd = f'agent-browser type "{selector}" "{escaped_text}"'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            shell=True
        )
        if result.returncode == 0:
            return f"[OK] Typed into {selector}: \"{text[:50]}{'...' if len(text) > 50 else ''}\"\nOutput: {result.stdout.strip()}"
        else:
            return f"[ERROR] Error typing into {selector}:\n{result.stderr.strip()}"
    except Exception as exc:
        return f"[ERROR] {exc}"


def browser_select(selector: str, value: str) -> str:
    """Select option from dropdown by CSS selector in agent-browser."""
    try:
        import subprocess
        cmd = f'agent-browser select "{selector}" "{value}"'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            shell=True
        )
        if result.returncode == 0:
            return f"[OK] Selected '{value}' in dropdown: {selector}\nOutput: {result.stdout.strip()}"
        else:
            return f"[ERROR] Error selecting option in {selector}:\n{result.stderr.strip()}"
    except Exception as exc:
        return f"[ERROR] {exc}"


def browser_get_text(selector: str) -> str:
    """Get text content of element by CSS selector in agent-browser."""
    try:
        import subprocess
        cmd = f'agent-browser get-text "{selector}"'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=10,
            shell=True
        )
        if result.returncode == 0:
            return f"Text from {selector}:\n{result.stdout.strip()}"
        else:
            return f"[ERROR] Error getting text from {selector}:\n{result.stderr.strip()}"
    except Exception as exc:
        return f"[ERROR] {exc}"


def browser_wait(selector: str, timeout: int = 10) -> str:
    """Wait for element to appear by CSS selector in agent-browser."""
    try:
        import subprocess
        cmd = f'agent-browser wait "{selector}" {timeout}'
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout + 5,
            shell=True
        )
        if result.returncode == 0:
            return f"[OK] Element appeared: {selector}"
        else:
            return f"[TIMEOUT] Timeout waiting for {selector}"
    except Exception as exc:
        return f"[ERROR] {exc}"


def browser_snapshot() -> str:
    """Get HTML snapshot of current page from agent-browser for debugging selectors."""
    try:
        import subprocess
        result = subprocess.run(
            "agent-browser snapshot",
            capture_output=True,
            timeout=10,
            shell=True
        )
        if result.returncode == 0:
            # Handle encoding properly for Unicode content
            try:
                html = result.stdout.decode('utf-8', errors='replace')
            except (UnicodeDecodeError, AttributeError):
                try:
                    html = result.stdout.decode('latin-1', errors='replace')
                except:
                    html = str(result.stdout)
            
            html = html.strip()
            
            # Truncate if too long, focus on form elements
            if len(html) > 10000:
                # Try to extract just form/input elements
                lines = html.split('\n')
                form_lines = [line for line in lines if any(tag in line.lower() for tag in ['<input', '<select', '<textarea', '<button', '<form', 'name=', 'id='])]
                if form_lines:
                    return f"[SNAPSHOT] Page snapshot (form elements only):\n" + '\n'.join(form_lines[:200])
                else:
                    return f"[SNAPSHOT] Page snapshot (truncated):\n{html[:10000]}\n\n... (truncated)"
            return f"[SNAPSHOT] Page snapshot:\n{html}"
        else:
            try:
                stderr = result.stderr.decode('utf-8', errors='replace') if hasattr(result.stderr, 'decode') else str(result.stderr)
            except:
                stderr = "Unknown error"
            return f"[ERROR] Error getting snapshot:\n{stderr}"
    except Exception as exc:
        return f"[ERROR] {exc}"



def browser_inspect_form() -> str:
    """
    Inspect all form fields on the current page via agent-browser.
    Returns structured data with field names, IDs, types, labels, and placeholders.
    Use this BEFORE filling forms to get correct selectors.
    """
    try:
        import subprocess
        import re
        from html.parser import HTMLParser
        
        # Get actual HTML (not accessibility tree) using agent-browser
        result = subprocess.run(
            "agent-browser get html body",
            capture_output=True,
            timeout=10,
            shell=True
        )
        
        if result.returncode != 0:
            return "[ERROR] Could not get page HTML. Make sure agent-browser has a page open."
        
        # Decode with error handling for special characters
        try:
            html = result.stdout.decode('utf-8', errors='replace')
        except:
            html = result.stdout.decode('latin-1', errors='replace')
        
        if not html or len(html) < 10:
            return "[ERROR] Empty HTML received from agent-browser."
        
        # Parse HTML to extract form fields
        class FormFieldParser(HTMLParser):
            def __init__(self):
                super().__init__()
                self.fields = []
                self.current_label = None
                self.label_for = None
                self.in_label = False
                
            def handle_starttag(self, tag, attrs):
                attrs_dict = dict(attrs)
                
                if tag == 'label':
                    self.in_label = True
                    self.label_for = attrs_dict.get('for')
                    self.current_label = ''
                    
                elif tag in ['input', 'select', 'textarea']:
                    field = {
                        'tag': tag,
                        'name': attrs_dict.get('name', ''),
                        'id': attrs_dict.get('id', ''),
                        'type': attrs_dict.get('type', 'text' if tag == 'input' else tag),
                        'placeholder': attrs_dict.get('placeholder', ''),
                        'required': 'required' in attrs_dict,
                        'label': '',
                        'class': attrs_dict.get('class', ''),
                    }
                    
                    # Match label if IDs match
                    if field['id'] and field['id'] == self.label_for and self.current_label:
                        field['label'] = self.current_label.strip()
                    
                    # Build selector preferences
                    selectors = []
                    if field['name']:
                        selectors.append(f"[name=\"{field['name']}\"]")
                    if field['id']:
                        selectors.append(f"#{field['id']}")
                    if field['type'] and field['type'] not in ['text', 'submit', 'button']:
                        selectors.append(f"[type=\"{field['type']}\"]")
                    if field['placeholder']:
                        selectors.append(f"[placeholder=\"{field['placeholder']}\"]")
                    
                    field['selectors'] = selectors
                    
                    # Only include fields with name or id
                    if field['name'] or field['id']:
                        self.fields.append(field)
                        
            def handle_data(self, data):
                if self.in_label:
                    self.current_label += data
                    
            def handle_endtag(self, tag):
                if tag == 'label':
                    self.in_label = False
        
        # Parse the HTML
        parser = FormFieldParser()
        try:
            parser.feed(html)
        except Exception as parse_err:
            return f"[ERROR] Failed to parse HTML: {parse_err}\n\nTry browser_snapshot() to see accessibility tree."
        
        if not parser.fields:
            return "[WARN] No form fields found with name or id attributes. The form may use dynamic IDs or accessibility refs. Use browser_snapshot() to see the accessibility tree."
        
        # Format output nicely
        output_lines = [f"[FORM INSPECTION] Found {len(parser.fields)} form fields:\n"]
        
        for i, field in enumerate(parser.fields, 1):
            if field.get('label'):
                output_lines.append(f"{i}. Label: {field['label']}")
            else:
                output_lines.append(f"{i}. {field['tag'].upper()} field")
                
            if field.get('name'):
                output_lines.append(f"   name=\"{field['name']}\"")
            if field.get('id'):
                output_lines.append(f"   id=\"{field['id']}\"")
            if field.get('type'):
                output_lines.append(f"   type=\"{field['type']}\"")
            if field.get('placeholder'):
                output_lines.append(f"   placeholder=\"{field['placeholder']}\"")
            if field.get('class'):
                output_lines.append(f"   class=\"{field['class']}\"")
            if field.get('required'):
                output_lines.append(f"   [REQUIRED]")
            
            if field['selectors']:
                output_lines.append(f"   ✓ Best selector: {field['selectors'][0]}")
            else:
                output_lines.append(f"   ⚠ No good selector available")
            output_lines.append("")
        
        return "\n".join(output_lines)
        
    except subprocess.TimeoutExpired:
        return "[ERROR] Timeout getting page HTML. Browser may be unresponsive."
    except Exception as exc:
        return f"[ERROR] {exc}\n\nFallback: Use browser_snapshot() to see accessibility tree and use @ref selectors."


def search_tavily(query: str, tavily_accounts: Dict[str, str], max_results: int = 5) -> str:
    if not query.strip():
        return "Error: query is required."
    if not tavily_accounts:
        return "Error: no Tavily API accounts saved. Use /api to add one."
    max_results = max(1, min(int(max_results or 5), 10))
    errors: List[str] = []
    for account_name, api_key in sorted(tavily_accounts.items(), key=lambda item: item[0].lower()):
        payload = {
            "api_key": api_key,
            "query": query,
            "search_depth": "basic",
            "max_results": max_results,
            "include_answer": False,
            "include_raw_content": False,
        }
        request = urllib.request.Request(
            "https://api.tavily.com/search",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                raw = response.read().decode("utf-8", errors="replace")
                body = json.loads(raw)
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            errors.append(f"{account_name}: HTTP {exc.code} {raw[:160]}")
            if exc.code in {401, 402, 403, 429}:
                continue
            continue
        except Exception as exc:
            errors.append(f"{account_name}: {exc}")
            continue

        results = body.get("results", [])
        if not isinstance(results, list):
            results = []
        lines = [f"Tavily account: {account_name}"]
        for idx, result in enumerate(results[:max_results], start=1):
            if not isinstance(result, dict):
                continue
            title = str(result.get("title") or "Untitled").strip()
            url = str(result.get("url") or "").strip()
            content = str(result.get("content") or "").strip()
            lines.append(f"{idx}. {title}\n   {url}\n   {content}".rstrip())
        return "\n".join(lines) if len(lines) > 1 else f"Tavily account: {account_name}\nNo results."
    return "Error: all Tavily API accounts failed.\n" + "\n".join(errors)


def _replace_nth(text: str, old: str, new: str, occurrence: int = 1) -> tuple[str, bool]:
    if occurrence < 1:
        occurrence = 1
    idx = -1
    start = 0
    for _ in range(occurrence):
        idx = text.find(old, start)
        if idx < 0:
            return text, False
        start = idx + len(old)
    return text[:idx] + new + text[idx + len(old):], True


def replace_block_in_file(path: Path, old_text: str, new_text: str, occurrence: int = 1) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    # Prevent infinite loop when AI attempts no-op replacement where old_text == new_text
    if old_text == new_text:
        return f"Error: old_text and new_text are identical. No changes made to {path}."
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
        updated, found = _replace_nth(content, old_text, new_text, occurrence=occurrence)
        if not found:
            return f"Error: block not found in {path}"
        path.write_text(updated, encoding="utf-8")
        return f"Replaced block in {path}"
    except Exception as exc:
        return f"Error replacing block: {exc}"


def insert_after_in_file(path: Path, anchor_text: str, insert_text: str, occurrence: int = 1) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    if not anchor_text:
        return "Error: anchor_text is required."
    if not insert_text:
        return f"Error: insert_text is empty. No changes made to {path}."
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
        anchor_index = -1
        start = 0
        if occurrence < 1:
            occurrence = 1
        for _ in range(occurrence):
            anchor_index = content.find(anchor_text, start)
            if anchor_index < 0:
                break
            start = anchor_index + len(anchor_text)
        if anchor_index < 0:
            return f"Error: anchor not found in {path}"
        insert_at = anchor_index + len(anchor_text)
        updated = content[:insert_at] + insert_text + content[insert_at:]
        path.write_text(updated, encoding="utf-8")
        return f"Inserted text in {path}"
    except Exception as exc:
        return f"Error inserting text: {exc}"


def delete_block_in_file(path: Path, block_text: str, occurrence: int = 1) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    if not block_text:
        return "Error: block_text is required."
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
        updated, found = _replace_nth(content, block_text, "", occurrence=occurrence)
        if not found:
            return f"Error: block not found in {path}"
        path.write_text(updated, encoding="utf-8")
        return f"Deleted block in {path}"
    except Exception as exc:
        return f"Error deleting block: {exc}"


def _patch_path(raw: str, cwd: Path) -> Optional[Path]:
    raw = raw.strip()
    if raw == "/dev/null":
        return None
    if "\t" in raw:
        raw = raw.split("\t", 1)[0]
    if " " in raw:
        raw = raw.split(" ", 1)[0]
    if raw.startswith("a/") or raw.startswith("b/"):
        raw = raw[2:]
    return resolve_path(raw, cwd)


def _parse_hunk_header(line: str) -> Optional[tuple[int, int, int, int]]:
    match = re.match(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", line)
    if not match:
        return None
    old_start = int(match.group(1))
    old_count = int(match.group(2) or "1")
    new_start = int(match.group(3))
    new_count = int(match.group(4) or "1")
    return old_start, old_count, new_start, new_count


def apply_unified_patch(patch_text: str, cwd: Path) -> str:
    if not patch_text.strip():
        return "Error: patch is required."

    lines = patch_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    file_patches: List[Dict[str, Any]] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        if line.startswith("diff --git "):
            index += 1
            continue
        if not line.startswith("--- "):
            index += 1
            continue

        old_path = _patch_path(line[4:].strip(), cwd)
        index += 1
        if index >= len(lines) or not lines[index].startswith("+++ "):
            return "Error: malformed patch; expected +++ after ---."
        new_path = _patch_path(lines[index][4:].strip(), cwd)
        index += 1

        hunks: List[List[str]] = []
        while index < len(lines):
            if lines[index].startswith("--- ") or lines[index].startswith("diff --git "):
                break
            if not lines[index].startswith("@@ "):
                index += 1
                continue
            hunk: List[str] = [lines[index]]
            index += 1
            while index < len(lines):
                current = lines[index]
                if current.startswith("@@ ") or current.startswith("--- ") or current.startswith("diff --git "):
                    break
                if current.startswith("\\ No newline at end of file"):
                    index += 1
                    continue
                if current and current[0] not in {" ", "+", "-"}:
                    return f"Error: malformed patch line: {current[:80]}"
                hunk.append(current)
                index += 1
            hunks.append(hunk)

        if not hunks:
            return "Error: patch contains a file header without hunks."
        file_patches.append({"old_path": old_path, "new_path": new_path, "hunks": hunks})

    if not file_patches:
        return "Error: no unified diff file patches found."

    updates: Dict[Path, Optional[str]] = {}
    touched: List[Path] = []
    for file_patch in file_patches:
        target_path = file_patch["new_path"] or file_patch["old_path"]
        if target_path is None:
            return "Error: patch cannot use /dev/null for both old and new paths."

        old_path = file_patch["old_path"]
        new_path = file_patch["new_path"]
        is_new_file = old_path is None
        is_delete = new_path is None

        if is_new_file:
            if target_path.exists():
                return f"Error: target file already exists: {target_path}"
            original_lines: List[str] = []
        else:
            if not target_path.exists():
                return f"Error: path not found: {target_path}"
            if target_path.is_dir():
                return f"Error: {target_path} is a directory."
            try:
                original_lines = target_path.read_text(encoding="utf-8", errors="replace").splitlines()
            except Exception as exc:
                return f"Error reading {target_path}: {exc}"

        result_lines = list(original_lines)
        offset = 0
        for hunk in file_patch["hunks"]:
            parsed = _parse_hunk_header(hunk[0])
            if parsed is None:
                return f"Error: malformed hunk header: {hunk[0]}"
            old_start, _old_count, _new_start, _new_count = parsed
            pos = max(old_start - 1 + offset, 0)

            old_segment: List[str] = []
            new_segment: List[str] = []
            for hunk_line in hunk[1:]:
                marker = hunk_line[:1]
                text = hunk_line[1:]
                if marker == " ":
                    old_segment.append(text)
                    new_segment.append(text)
                elif marker == "-":
                    old_segment.append(text)
                elif marker == "+":
                    new_segment.append(text)

            current_segment = result_lines[pos:pos + len(old_segment)]
            if current_segment != old_segment:
                return f"Error: patch context did not match {target_path} near line {old_start}."

            result_lines[pos:pos + len(old_segment)] = new_segment
            offset += len(new_segment) - len(old_segment)

        if is_delete:
            if result_lines:
                return f"Error: delete patch did not remove all content from {target_path}."
            updates[target_path] = None
        else:
            updates[target_path] = "\n".join(result_lines) + ("\n" if result_lines else "")
        touched.append(target_path)

    try:
        for path, content in updates.items():
            if content is None:
                path.unlink()
            else:
                if path.parent:
                    path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
    except Exception as exc:
        return f"Error applying patch: {exc}"

    return "Applied patch:\n" + "\n".join(str(path) for path in touched)


def _detect_line_ending(text: str) -> str:
    crlf = text.count("\r\n")
    lf_only = text.count("\n") - crlf
    return "\r\n" if crlf > 0 and crlf >= lf_only else "\n"


def _read_text_preserve_eol(path: Path) -> str:
    with path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
        return fh.read()


def _write_text_preserve_eol(path: Path, text: str) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        fh.write(text)


def apply_fuzzy_unified_patch(patch_text: str, cwd: Path) -> str:
    if not patch_text.strip():
        return "Error: patch is required."

    lines = patch_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    file_patches: List[Dict[str, Any]] = []
    index = 0
    while index < len(lines):
        line = lines[index]
        if line.startswith("diff --git "):
            index += 1
            continue
        if not line.startswith("--- "):
            index += 1
            continue

        old_path = _patch_path(line[4:].strip(), cwd)
        index += 1
        if index >= len(lines) or not lines[index].startswith("+++ "):
            return "Error: malformed patch; expected +++ after ---."
        new_path = _patch_path(lines[index][4:].strip(), cwd)
        index += 1

        hunks: List[List[str]] = []
        while index < len(lines):
            if lines[index].startswith("--- ") or lines[index].startswith("diff --git "):
                break
            if not lines[index].startswith("@@ "):
                index += 1
                continue
            hunk: List[str] = [lines[index]]
            index += 1
            while index < len(lines):
                current = lines[index]
                if current.startswith("@@ ") or current.startswith("--- ") or current.startswith("diff --git "):
                    break
                if current.startswith("\\ No newline at end of file"):
                    index += 1
                    continue
                if current and current[0] not in {" ", "+", "-"}:
                    return f"Error: malformed patch line: {current[:80]}"
                hunk.append(current)
                index += 1
            hunks.append(hunk)

        if not hunks:
            return "Error: patch contains a file header without hunks."
        file_patches.append({"old_path": old_path, "new_path": new_path, "hunks": hunks})

    if not file_patches:
        return "Error: no unified diff file patches found."

    updates: Dict[Path, Optional[str]] = {}
    touched: List[str] = []
    for file_patch in file_patches:
        target_path = file_patch["new_path"] or file_patch["old_path"]
        if target_path is None:
            return "Error: patch cannot use /dev/null for both old and new paths."

        old_path = file_patch["old_path"]
        new_path = file_patch["new_path"]
        is_new_file = old_path is None
        is_delete = new_path is None

        if is_new_file:
            if target_path.exists():
                return f"Error: target file already exists: {target_path}"
            eol = "\n"
            had_trailing_nl = True
            original_lines: List[str] = []
        else:
            if not target_path.exists():
                return f"Error: path not found: {target_path}"
            if target_path.is_dir():
                return f"Error: {target_path} is a directory."
            try:
                raw_text = _read_text_preserve_eol(target_path)
                eol = _detect_line_ending(raw_text)
                had_trailing_nl = raw_text.endswith(("\r\n", "\n"))
                original_lines = raw_text.splitlines()
            except Exception as exc:
                return f"Error reading {target_path}: {exc}"

        result_lines = list(original_lines)
        offset = 0
        hunk_notes: List[str] = []
        for hunk in file_patch["hunks"]:
            parsed = _parse_hunk_header(hunk[0])
            if parsed is None:
                return f"Error: malformed hunk header: {hunk[0]}"
            old_start, old_count, _new_start, new_count = parsed
            expected_pos = max(old_start - 1 + offset, 0)
            pos = expected_pos

            # Drop only phantom trailing empty lines beyond the header counts
            hunk_body = list(hunk[1:])
            while hunk_body and hunk_body[-1] == "":
                old_c = sum(1 for hl in hunk_body if hl == "" or hl[:1] in {" ", "-"})
                new_c = sum(1 for hl in hunk_body if hl == "" or hl[:1] in {" ", "+"})
                if old_c > old_count or new_c > new_count:
                    hunk_body.pop()
                else:
                    break

            old_segment: List[str] = []
            new_segment: List[str] = []
            for hunk_line in hunk_body:
                if hunk_line == "":
                    # Treat missing leading space on blank context lines as context
                    old_segment.append("")
                    new_segment.append("")
                    continue
                marker = hunk_line[:1]
                text = hunk_line[1:]
                if marker == " ":
                    old_segment.append(text)
                    new_segment.append(text)
                elif marker == "-":
                    old_segment.append(text)
                elif marker == "+":
                    new_segment.append(text)

            match_note = ""
            if old_segment:
                current_segment = result_lines[pos:pos + len(old_segment)]
                norm_old = [l.rstrip() for l in old_segment]
                if current_segment != old_segment:
                    # Try trailing-whitespace-ignored match right at expected position first
                    if len(current_segment) == len(old_segment) and [l.rstrip() for l in current_segment] == norm_old:
                        match_note = "ws-normalized"
                    else:
                        # Fuzzy window search (±50 lines around expected pos)
                        found_pos = -1
                        search_radius = 50
                        min_idx = max(0, pos - search_radius)
                        max_idx = min(len(result_lines) - len(old_segment), pos + search_radius)

                        # Pass 1: exact match within window (nearest to expected pos)
                        exact_hits = [
                            cand for cand in range(min_idx, max_idx + 1)
                            if result_lines[cand:cand + len(old_segment)] == old_segment
                        ]
                        if exact_hits:
                            found_pos = min(exact_hits, key=lambda c: abs(c - pos))
                            match_note = f"shifted {found_pos - pos:+d} line(s)"
                        else:
                            # Pass 2: trailing-whitespace-ignored match within window
                            ws_hits = [
                                cand for cand in range(min_idx, max_idx + 1)
                                if [l.rstrip() for l in result_lines[cand:cand + len(old_segment)]] == norm_old
                            ]
                            if ws_hits:
                                found_pos = min(ws_hits, key=lambda c: abs(c - pos))
                                match_note = f"shifted {found_pos - pos:+d} line(s), ws-normalized"

                        if found_pos != -1:
                            pos = found_pos
                        else:
                            ctx_start = max(0, expected_pos - 2)
                            ctx_end = min(len(result_lines), expected_pos + len(old_segment) + 2)
                            snippet = "\n".join(
                                f"  {ln + 1}: {result_lines[ln]}"
                                for ln in range(ctx_start, ctx_end)
                            )
                            return (
                                f"Error: patch context did not match {target_path} near line {old_start} "
                                f"(searched ±50 lines).\nActual lines near {expected_pos + 1}:\n{snippet}"
                            )

            result_lines[pos:pos + len(old_segment)] = new_segment
            # Track actual drift so subsequent hunks stay aligned even after a shifted match
            offset = (pos + len(new_segment)) - (max(old_start - 1, 0) + len(old_segment))
            if match_note:
                hunk_notes.append(f"L{pos + 1} ({match_note})")

        if is_delete:
            if result_lines:
                return f"Error: delete patch did not remove all content from {target_path}."
            updates[target_path] = None
        else:
            joined = eol.join(result_lines)
            if result_lines and had_trailing_nl:
                joined += eol
            updates[target_path] = joined
        note_suffix = f" [{', '.join(hunk_notes)}]" if hunk_notes else ""
        touched.append(f"{target_path}{note_suffix}")

    try:
        for path, content in updates.items():
            if content is None:
                path.unlink()
            else:
                if path.parent:
                    path.parent.mkdir(parents=True, exist_ok=True)
                _write_text_preserve_eol(path, content)
    except Exception as exc:
        return f"Error applying patch: {exc}"

    return "Applied patch:\n" + "\n".join(touched)


def replace_lines_in_file(path: Path, start_line: int, end_line: int, new_text: str) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    if start_line < 1:
        return "Error: start_line must be >= 1."
    if end_line < start_line:
        return "Error: end_line must be >= start_line."
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        if start_line > len(lines):
            return f"Error: start_line ({start_line}) exceeds file line count ({len(lines)})."
        
        # 1-indexed to 0-indexed bounds
        idx_start = start_line - 1
        idx_end = min(end_line, len(lines))
        
        new_lines = new_text.splitlines() if new_text else []
        if lines[idx_start:idx_end] == new_lines:
            return f"Error: lines {start_line}-{end_line} in {path} already match new_text. No changes made."
        lines[idx_start:idx_end] = new_lines
        path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        return f"Replaced lines {start_line}-{end_line} in {path}"
    except Exception as exc:
        return f"Error replacing lines: {exc}"


def _find_all_occurrences(text: str, sub: str) -> List[int]:
    if not sub:
        return []
    hits: List[int] = []
    start = 0
    while True:
        idx = text.find(sub, start)
        if idx < 0:
            break
        hits.append(idx)
        start = idx + len(sub)
    return hits


def smart_replace_block_in_file(
    path: Path,
    old_text: str,
    new_text: str,
    occurrence: Optional[int] = None,
    replace_all: bool = False,
) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    if path.is_dir():
        return f"Error: {path} is a directory."
    if not old_text:
        return "Error: old_text is required."
    # Prevent infinite loop when AI attempts no-op replacement where old_text == new_text
    if old_text == new_text:
        return f"Error: old_text and new_text are identical. No changes made to {path}."
    norm_old = old_text.replace("\r\n", "\n").replace("\r", "\n")
    norm_new = new_text.replace("\r\n", "\n").replace("\r", "\n")
    if norm_old == norm_new:
        return f"Error: old_text and new_text are identical after line-ending normalization. No changes made to {path}."
    if occurrence is not None and occurrence < 1:
        return "Error: occurrence must be >= 1."

    try:
        raw_content = _read_text_preserve_eol(path)
        eol = _detect_line_ending(raw_content)

        # Helper to format ambiguous-match errors with exact 1-based line numbers
        def _ambiguous_msg(line_nums: List[int], label: str = "") -> str:
            preview = ", ".join(str(ln) for ln in line_nums[:10])
            more = f" (+{len(line_nums) - 10} more)" if len(line_nums) > 10 else ""
            tier = f" ({label})" if label else ""
            return (
                f"Error: old_text matched {len(line_nums)} locations in {path}{tier} "
                f"at line(s): {preview}{more}. Add more surrounding context to make it unique, "
                "specify occurrence (1-based), or set replace_all=true."
            )

        # Tier 1: Exact raw match (preserves everything verbatim)
        exact_hits = _find_all_occurrences(raw_content, old_text)
        if exact_hits:
            if replace_all:
                updated = raw_content.replace(old_text, new_text)
                _write_text_preserve_eol(path, updated)
                return f"Replaced {len(exact_hits)} occurrence(s) in {path}"
            if occurrence is None and len(exact_hits) > 1:
                line_nums = [raw_content[:idx].count("\n") + 1 for idx in exact_hits]
                return _ambiguous_msg(line_nums)
            target_occ = occurrence if occurrence is not None else 1
            if target_occ > len(exact_hits):
                return f"Error: requested occurrence {target_occ}, but old_text matched only {len(exact_hits)} time(s) in {path}."
            hit_idx = exact_hits[target_occ - 1]
            hit_line = raw_content[:hit_idx].count("\n") + 1
            updated = raw_content[:hit_idx] + new_text + raw_content[hit_idx + len(old_text):]
            _write_text_preserve_eol(path, updated)
            return f"Replaced block in {path} (line {hit_line})"

        # Tier 2: Normalized line endings (\r\n vs \n), restoring original file EOL on write
        norm_content = raw_content.replace("\r\n", "\n").replace("\r", "\n")
        norm_hits = _find_all_occurrences(norm_content, norm_old)
        if norm_hits:
            if replace_all:
                updated_norm = norm_content.replace(norm_old, norm_new)
                _write_text_preserve_eol(path, updated_norm.replace("\n", eol))
                return f"Replaced {len(norm_hits)} occurrence(s) in {path} (matched normalized line endings)"
            if occurrence is None and len(norm_hits) > 1:
                line_nums = [norm_content[:idx].count("\n") + 1 for idx in norm_hits]
                return _ambiguous_msg(line_nums, "normalized line endings")
            target_occ = occurrence if occurrence is not None else 1
            if target_occ > len(norm_hits):
                return f"Error: requested occurrence {target_occ}, but old_text matched only {len(norm_hits)} time(s) in {path}."
            hit_idx = norm_hits[target_occ - 1]
            hit_line = norm_content[:hit_idx].count("\n") + 1
            updated_norm = norm_content[:hit_idx] + norm_new + norm_content[hit_idx + len(norm_old):]
            _write_text_preserve_eol(path, updated_norm.replace("\n", eol))
            return f"Replaced block in {path} (line {hit_line}, matched normalized line endings)"

        # Tier 3: Trailing whitespace ignored per line, preserving original EOL and trailing newline
        content_lines = norm_content.split("\n")
        old_lines = norm_old.split("\n")
        new_lines = norm_new.split("\n")
        target_norm_old = [l.rstrip() for l in old_lines]

        ws_hits: List[int] = []
        scan_idx = 0
        limit = len(content_lines) - len(old_lines)
        while scan_idx <= limit:
            if [l.rstrip() for l in content_lines[scan_idx:scan_idx + len(old_lines)]] == target_norm_old:
                ws_hits.append(scan_idx)
                scan_idx += max(1, len(old_lines))
            else:
                scan_idx += 1

        if ws_hits:
            if replace_all:
                for start_idx in reversed(ws_hits):
                    content_lines[start_idx:start_idx + len(old_lines)] = new_lines
                _write_text_preserve_eol(path, eol.join(content_lines))
                return f"Replaced {len(ws_hits)} occurrence(s) in {path} (matched with trailing whitespace ignored)"
            if occurrence is None and len(ws_hits) > 1:
                line_nums = [idx + 1 for idx in ws_hits]
                return _ambiguous_msg(line_nums, "trailing whitespace ignored")
            target_occ = occurrence if occurrence is not None else 1
            if target_occ > len(ws_hits):
                return f"Error: requested occurrence {target_occ}, but old_text matched only {len(ws_hits)} time(s) in {path}."
            start_idx = ws_hits[target_occ - 1]
            content_lines[start_idx:start_idx + len(old_lines)] = new_lines
            _write_text_preserve_eol(path, eol.join(content_lines))
            return f"Replaced block in {path} (line {start_idx + 1}, matched with trailing whitespace ignored)"

        return f"Error: block not found in {path}"
    except Exception as exc:
        return f"Error replacing smart block: {exc}"


def verify_file_content(
    path: Path,
    expected_text: Optional[str] = None,
    unexpected_text: Optional[str] = None,
) -> str:
    if not path.exists():
        return f"Error: path not found: {path}"
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
        failures = []
        if expected_text:
            norm_content = content.replace("\r\n", "\n")
            norm_exp = expected_text.replace("\r\n", "\n")
            if norm_exp not in norm_content:
                failures.append("expected_text was NOT found in file")
        if unexpected_text:
            norm_content = content.replace("\r\n", "\n")
            norm_unexp = unexpected_text.replace("\r\n", "\n")
            if norm_unexp in norm_content:
                failures.append("unexpected_text is STILL PRESENT in file")

        if failures:
            return f"VERIFICATION FAILED for {path}:\n" + "\n".join(f"- {f}" for f in failures)
        return f"VERIFICATION SUCCESSFUL: {path} matches expected state."
    except Exception as exc:
        return f"Error verifying file content: {exc}"



def list_directory(path: Path) -> str:
    try:
        if not path.exists():
            return f"Error: directory not found: {path}"
        if not path.is_dir():
            return f"Error: {path} is not a directory."
        entries = []
        for item in sorted(path.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            suffix = "/" if item.is_dir() else ""
            entries.append(f"{item.name}{suffix}")
        return "\n".join(entries) if entries else "Directory is empty."
    except Exception as exc:
        return f"Error listing directory: {exc}"


def get_system_info(cwd: Path) -> str:
    lines = [
        f"OS: {platform.system()} {platform.release()}",
        f"Python: {sys.version.split()[0]}",
        f"Time: {_now_stamp()}",
        f"CWD: {cwd}",
    ]
    return "\n".join(lines)


_AGENT_BROWSER_CMD_RE = re.compile(
    r'(?:^|[;&|\n])\s*(?:&\s*)?(?:["\']?(?:[^\s"\';&|]*[/\\])?)agent-browser(?:\.(?:exe|cmd|bat|ps1))?["\']?(?=\s|$)([^\n;&|]*)',
    re.IGNORECASE,
)


def _is_agent_browser_invocation(command: str) -> bool:
    """Return True when agent-browser is invoked directly (not inspected or echoed)."""
    for match in _AGENT_BROWSER_CMD_RE.finditer(command):
        tail = (match.group(1) or "").strip().lower()
        if tail in {"--version", "-v", "--help", "-h"}:
            continue
        return True
    return False


def _decode_partial_output(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return str(value)


def _format_subprocess_output(
    stdout: Any,
    stderr: Any,
    returncode: int,
    max_chars: int = MAX_TEXT_CHARS,
) -> str:
    stdout_text = _decode_partial_output(stdout).strip()
    stderr_text = _decode_partial_output(stderr).strip()
    if stdout_text and stderr_text:
        combined = f"{stdout_text}\n[stderr]\n{stderr_text}"
    else:
        combined = stdout_text or stderr_text

    if len(combined) > max_chars:
        omitted = len(combined) - max_chars
        head_len = int(max_chars * 0.65)
        tail_len = max_chars - head_len
        combined = (
            f"{combined[:head_len]}\n\n"
            f"... ({omitted:,} chars truncated) ...\n\n"
            f"{combined[-tail_len:]}"
        )

    if not combined:
        return f"Done (exit code {returncode})"
    if returncode != 0:
        return f"[exit code: {returncode}]\n{combined}"
    return combined


def _agent_browser_redirect_message(shell_label: str) -> str:
    return (
        f"[REDIRECT] Do NOT run agent-browser as a {shell_label} command! "
        "Use browser automation tools instead:\n"
        "1. check_agent_browser() - check if available\n"
        "2. browser_open(url) - open URL\n"
        "3. browser_inspect_form() / browser_snapshot() - inspect fields or @refs\n"
        "4. browser_type(selector, text) - fill input field\n"
        "5. browser_click(selector) - click element\n"
        "6. browser_select(selector, value) - select dropdown option\n"
        "These tools provide better error handling and DOM access than raw shell commands."
    )


def run_shell_command(command: str, cwd: Path, timeout_seconds: int = 60) -> str:
    if not command.strip():
        return "Error: no command provided."

    if _is_agent_browser_invocation(command):
        return _agent_browser_redirect_message("shell")

    if not cwd.exists() or not cwd.is_dir():
        return f"Error: working directory not found: {cwd}"

    timeout_seconds = max(1, min(int(timeout_seconds or 60), 300))
    try:
        result = subprocess.run(
            command,
            shell=True,
            cwd=str(cwd),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_seconds,
        )
        return _format_subprocess_output(result.stdout, result.stderr, result.returncode)
    except subprocess.TimeoutExpired as exc:
        partial = _format_subprocess_output(exc.stdout, exc.stderr, -1)
        if partial == "Done (exit code -1)":
            return f"Error: command timed out after {timeout_seconds}s."
        return f"Error: command timed out after {timeout_seconds}s.\n{partial}"
    except Exception as exc:
        return f"Error running shell command: {exc}"


def run_powershell_command(command: str, cwd: Path, timeout_seconds: int = 60) -> str:
    if not command.strip():
        return "Error: no command provided."

    if _is_agent_browser_invocation(command):
        return _agent_browser_redirect_message("PowerShell")

    if not cwd.exists() or not cwd.is_dir():
        return f"Error: working directory not found: {cwd}"

    timeout_seconds = max(1, min(int(timeout_seconds or 60), 300))
    try:
        result = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                command,
            ],
            cwd=str(cwd),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_seconds,
        )
        return _format_subprocess_output(result.stdout, result.stderr, result.returncode)
    except subprocess.TimeoutExpired as exc:
        partial = _format_subprocess_output(exc.stdout, exc.stderr, -1)
        if partial == "Done (exit code -1)":
            return f"Error: PowerShell command timed out after {timeout_seconds}s."
        return f"Error: PowerShell command timed out after {timeout_seconds}s.\n{partial}"
    except Exception as exc:
        return f"Error running PowerShell command: {exc}"


FUNCTIONS = {
    "read_file": {
        "name": "read_file",
        "description": "Read a local file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {"filepath": {"type": "STRING"}},
            "required": ["filepath"],
        },
    },
    "read_file_lines": {
        "name": "read_file_lines",
        "description": "Read a specific bounded range of lines from a local text file. Prefer this for inspecting relevant sections instead of reading a whole large file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "start_line": {"type": "INTEGER", "description": "One-based first line (default 1)."},
                "end_line": {"type": "INTEGER", "description": "One-based last line; at most 500 lines are returned."},
            },
            "required": ["filepath"],
        },
    },
    "write_file": {
        "name": "write_file",
        "description": "Write content to a local file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "content": {"type": "STRING"},
            },
            "required": ["filepath", "content"],
        },
    },
    "replace_file": {
        "name": "replace_file",
        "description": "Replace the full contents of a file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "content": {"type": "STRING"},
            },
            "required": ["filepath", "content"],
        },
    },
    "delete_file": {
        "name": "delete_file",
        "description": "Delete a local file or directory.",
        "parameters": {
            "type": "OBJECT",
            "properties": {"filepath": {"type": "STRING"}},
            "required": ["filepath"],
        },
    },
    "list_directory": {
        "name": "list_directory",
        "description": "List directory contents.",
        "parameters": {
            "type": "OBJECT",
            "properties": {"path": {"type": "STRING"}},
            "required": ["path"],
        },
    },
    "get_system_info": {
        "name": "get_system_info",
        "description": "Get system information.",
        "parameters": {"type": "OBJECT", "properties": {}},
    },
    "search_file": {
        "name": "search_file",
        "description": "Search text or regex within a file or directory and return matching file:line results. Uses ripgrep (rg) when installed (respecting .gitignore) with a Python fallback that skips ignored/binary files.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "path": {"type": "STRING"},
                "query": {"type": "STRING"},
                "recursive": {"type": "BOOLEAN"},
                "max_results": {"type": "INTEGER", "description": "Maximum matches to return (1-200, default 20)."},
                "regex": {"type": "BOOLEAN", "description": "Treat query as a regular expression (default: false)."},
                "case_sensitive": {"type": "BOOLEAN", "description": "Perform case-sensitive matching (default: false)."},
                "file_glob": {"type": "STRING", "description": "Optional filename/path glob filter(s), comma-separated (e.g. '*.py' or '*.ts,*.tsx')."},
            },
            "required": ["path", "query"],
        },
    },
    "search_web": {
        "name": "search_web",
        "description": "Search the web using the built-in no-key search provider.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {"type": "STRING"},
                "max_results": {"type": "INTEGER"},
            },
            "required": ["query"],
        },
    },
    "search_tavily": {
        "name": "search_tavily",
        "description": "Search the web using saved Tavily API keys, trying the next key if one is limited.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "query": {"type": "STRING"},
                "max_results": {"type": "INTEGER"},
            },
            "required": ["query"],
        },
    },
    "inspect_image": {
        "name": "inspect_image",
        "description": "Inspect and load a local image file (PNG, JPG, WEBP, GIF, BMP) so Gemini can see and analyze its visual content in full resolution.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING", "description": "Local file path to the image file."}
            },
            "required": ["filepath"],
        },
    },
    "replace_block": {
        "name": "replace_block",
        "description": "Replace an exact block of text in a file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "old_text": {"type": "STRING"},
                "new_text": {"type": "STRING"},
                "occurrence": {"type": "INTEGER"},
            },
            "required": ["filepath", "old_text", "new_text"],
        },
    },
    "insert_after": {
        "name": "insert_after",
        "description": "Insert text after an exact anchor in a file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "anchor_text": {"type": "STRING"},
                "insert_text": {"type": "STRING"},
                "occurrence": {"type": "INTEGER"},
            },
            "required": ["filepath", "anchor_text", "insert_text"],
        },
    },
    "delete_block": {
        "name": "delete_block",
        "description": "Delete an exact block of text from a file.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "block_text": {"type": "STRING"},
                "occurrence": {"type": "INTEGER"},
            },
            "required": ["filepath", "block_text"],
        },
    },
    "apply_patch": {
        "name": "apply_patch",
        "description": "Apply a unified diff patch across one or more local files.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "patch": {
                    "type": "STRING",
                    "description": "A unified diff with ---/+++ file headers and @@ hunks.",
                },
            },
            "required": ["patch"],
        },
    },
    "fuzzy_apply_patch": {
        "name": "fuzzy_apply_patch",
        "description": "Apply a unified diff patch with +-50 line sliding window, whitespace fallback, blank-context handling, and exact CRLF/LF and trailing-newline preservation.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "patch": {
                    "type": "STRING",
                    "description": "A unified diff with ---/+++ file headers and @@ hunks.",
                },
            },
            "required": ["patch"],
        },
    },
    "run_shell_command": {
        "name": "run_shell_command",
        "description": "Run a command through the host platform shell. On Android Termux, use POSIX sh syntax by default; invoke `bash -lc '…'` for Bash-only syntax only when Bash is installed. Truncates very large output and reports non-zero exit codes.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "command": {"type": "STRING"},
                "cwd": {"type": "STRING", "description": "Optional working directory (defaults to project root)."},
                "timeout_seconds": {"type": "INTEGER", "description": "Optional timeout in seconds (1-300, default 60)."},
            },
            "required": ["command"],
        },
    },
    "run_powershell": {
        "name": "run_powershell",
        "description": "Run a PowerShell command on hosts where powershell.exe is installed (usually Windows). Do not use on Android Termux unless PowerShell availability is confirmed. Truncates very large output and reports non-zero exit codes.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "command": {"type": "STRING"},
                "cwd": {"type": "STRING", "description": "Optional working directory (defaults to project root)."},
                "timeout_seconds": {"type": "INTEGER", "description": "Optional timeout in seconds (1-300, default 60)."},
            },
            "required": ["command"],
        },
    },
    "request_follow_up": {
        "name": "request_follow_up",
        "description": "Request another turn for multi-step work.",
        "parameters": {
            "type": "OBJECT",
            "properties": {"reason": {"type": "STRING"}},
        },
    },
    "replace_lines": {
        "name": "replace_lines",
        "description": "Replace a specific range of 1-indexed line numbers in a file with new text.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "start_line": {"type": "INTEGER"},
                "end_line": {"type": "INTEGER"},
                "new_text": {"type": "STRING"},
            },
            "required": ["filepath", "start_line", "end_line", "new_text"],
        },
    },
    "smart_replace_block": {
        "name": "smart_replace_block",
        "description": "Replace a block of text in a file with 3-tier matching (exact, normalized line endings, trailing whitespace ignored), ambiguity detection, and exact CRLF/LF & trailing-newline preservation.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "old_text": {"type": "STRING"},
                "new_text": {"type": "STRING"},
                "occurrence": {"type": "INTEGER", "description": "Optional 1-based match index when old_text appears multiple times."},
                "replace_all": {"type": "BOOLEAN", "description": "Replace all occurrences of old_text instead of requiring a unique match (default: false)."},
            },
            "required": ["filepath", "old_text", "new_text"],
        },
    },
    "verify_file_content": {
        "name": "verify_file_content",
        "description": "Verify that a file contains expected_text and/or does not contain unexpected_text after making edits to confirm changes were successfully applied.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filepath": {"type": "STRING"},
                "expected_text": {"type": "STRING", "description": "Snippet that must exist in the file."},
                "unexpected_text": {"type": "STRING", "description": "Snippet that must NOT exist in the file (e.g. old code removed)."},
            },
            "required": ["filepath"],
        },
    },
    "save_memory": {
        "name": "save_memory",
        "description": f"Save important notes, user profile details (e.g. name, preferences), or project facts into memory. You MUST call this immediately when the user shares personal details (like name) or preferences. Default path='main'. DO NOT use save_memory for creating/saving skills; skills MUST be saved using write_file into '{SKILLS_DIR.as_posix()}/<skill_name>.md'.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "key": {"type": "STRING", "description": "Unique key/label for the memory item (e.g., 'user_name', 'preferred_language', 'coding_style')."},
                "content": {"type": "STRING", "description": "The memory content or fact text to save."},
                "path": {"type": "STRING", "description": "Memory path inside 'memory/' (default: 'main'). E.g., 'main', 'user/profile.md', 'database/schema.json'."},
                "description": {"type": "STRING", "description": "Short summary of what this sub-memory file/folder contains."},
            },
            "required": ["key", "content"],
        },
    },
    "read_memory": {
        "name": "read_memory",
        "description": "Retrieve saved memories. Specify path='main' (or omit) to read main memory & sub-memory index, or specify a sub-memory path like 'database/schema' to read deep topic memory.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "path": {"type": "STRING", "description": "Memory path inside 'memory/' (e.g., 'main', 'database/schema'). Defaults to 'main'."},
                "key": {"type": "STRING", "description": "Optional specific key to query within that memory file."},
            },
        },
    },
    "list_memories": {
        "name": "list_memories",
        "description": "List all memory files, subfolders, and items in the memory directory structure.",
        "parameters": {"type": "OBJECT", "properties": {}},
    },
    "delete_memory": {
        "name": "delete_memory",
        "description": "Delete a specific memory key or an entire sub-memory file/folder.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "path": {"type": "STRING", "description": "Memory path inside 'memory/' (e.g., 'main', 'database/schema'). Defaults to 'main'."},
                "key": {"type": "STRING", "description": "Key to delete. If omitted for a sub-memory path, deletes the entire sub-memory file."},
            },
        },
    },
    "take_screenshot": {
        "name": "take_screenshot",
        "description": "Take a screenshot with optional UI element annotations, pixel grid, region/monitor crop, and JPEG/WebP/resize compression.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "save_path": {"type": "STRING", "description": "Optional file path to save screenshot (default: screenshots/screenshot_<timestamp>.<ext>)."},
                "annotate": {"type": "BOOLEAN", "description": "Whether to detect and label clickable UI elements (default: true)."},
                "show_grid": {"type": "BOOLEAN", "description": "Draw cyan pixel coordinate grid & edge rulers (default: true). Set false for cleaner OCR/small-text reading."},
                "region": {
                    "type": "ARRAY",
                    "description": "Optional capture crop [x, y, width, height] in virtual screen physical pixels.",
                    "items": {"type": "INTEGER"},
                },
                "monitor": {"type": "INTEGER", "description": "Optional 1-based monitor index (1 = primary) to capture a single monitor."},
                "max_width": {"type": "INTEGER", "description": "Optional max saved image width in pixels (e.g. 1280) to save tokens; rulers/coords stay in real physical pixels."},
                "img_format": {"type": "STRING", "description": "Output format: 'png' (default), 'jpeg', or 'webp'."},
                "quality": {"type": "INTEGER", "description": "Compression quality 30-95 for jpeg/webp (default: 85)."},
            },
        },
    },
    "mouse_click": {
        "name": "mouse_click",
        "description": "Click the mouse at specific (x, y) coordinates or at the current cursor position with optional button and modifier keys.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x": {"type": "INTEGER", "description": "X pixel coordinate on screen (omit to use current cursor position)."},
                "y": {"type": "INTEGER", "description": "Y pixel coordinate on screen (omit to use current cursor position)."},
                "button": {"type": "STRING", "description": "'left', 'right', 'middle', or 'double' (default: 'left')."},
                "modifiers": {"type": "STRING", "description": "Optional key modifiers like 'ctrl', 'shift', 'alt', 'ctrl+shift'."},
            },
        },
    },
    "double_click": {
        "name": "double_click",
        "description": "Double-click the left mouse button at the supplied screen coordinates. Use this tool for opening desktop icons, files, and folders; it always performs exactly two left clicks.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x": {"type": "INTEGER", "description": "Target screen X coordinate."},
                "y": {"type": "INTEGER", "description": "Target screen Y coordinate."},
            },
            "required": ["x", "y"],
        },
    },
    "right_click": {
        "name": "right_click",
        "description": "Right-click at the supplied screen coordinates to open a context menu. Always performs a right mouse button click.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x": {"type": "INTEGER", "description": "Target screen X coordinate."},
                "y": {"type": "INTEGER", "description": "Target screen Y coordinate."},
            },
            "required": ["x", "y"],
        },
    },
    "mouse_move": {
        "name": "mouse_move",
        "description": "Move the mouse cursor to specific (x, y) pixel coordinates on screen.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x": {"type": "INTEGER", "description": "X pixel coordinate."},
                "y": {"type": "INTEGER", "description": "Y pixel coordinate."},
            },
            "required": ["x", "y"],
        },
    },
    "mouse_hold": {
        "name": "mouse_hold",
        "description": "Press and hold a mouse button at (x, y) or the current cursor position for a duration (long-press, e.g., reaction pickers, press-and-hold buttons, recording buttons).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x": {"type": "INTEGER", "description": "Optional X pixel coordinate on screen (omit to hold at current cursor position)."},
                "y": {"type": "INTEGER", "description": "Optional Y pixel coordinate on screen (omit to hold at current cursor position)."},
                "duration_ms": {"type": "INTEGER", "description": "Hold duration in milliseconds, 50-30000 (default: 3000)."},
                "button": {"type": "STRING", "description": "'left', 'right', or 'middle' (default: 'left')."},
                "modifiers": {"type": "STRING", "description": "Optional key modifiers like 'ctrl', 'shift', 'alt'."},
            },
        },
    },
    "mouse_drag": {
        "name": "mouse_drag",
        "description": "Click and drag from start coordinates (x1, y1) to end coordinates (x2, y2).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "x1": {"type": "INTEGER", "description": "Start X coordinate."},
                "y1": {"type": "INTEGER", "description": "Start Y coordinate."},
                "x2": {"type": "INTEGER", "description": "End X coordinate."},
                "y2": {"type": "INTEGER", "description": "End Y coordinate."},
                "button": {"type": "STRING", "description": "'left' or 'right' (default: 'left')."},
            },
            "required": ["x1", "y1", "x2", "y2"],
        },
    },
    "keyboard_type": {
        "name": "keyboard_type",
        "description": "Type a string of text into the active focused window or input field. Ensure the target field is focused first (click it if needed). Optionally clear existing text first (Ctrl+A + Backspace) and/or press Enter afterwards.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "text": {"type": "STRING", "description": "The exact text string to type."},
                "delay_ms": {"type": "INTEGER", "description": "Optional delay in milliseconds between keystrokes (default: 20ms, range: 10-200ms)."},
                "clear_first": {"type": "BOOLEAN", "description": "If true, send Ctrl+A then Backspace before typing (default: false)."},
                "press_enter": {"type": "BOOLEAN", "description": "If true, press Enter after typing (default: false)."},
            },
            "required": ["text"],
        },
    },
    "keyboard_hold": {
        "name": "keyboard_hold",
        "description": "Press and hold a keyboard key or key combination (e.g. 'space', 'shift', 'w', 'ctrl+shift') for a specified duration in milliseconds.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "key": {"type": "STRING", "description": "Key or key combo to hold (e.g. 'space', 'w', 'enter', 'ctrl+shift')."},
                "duration_ms": {"type": "INTEGER", "description": "Hold duration in milliseconds, 50-30000 (default: 3000)."},
            },
            "required": ["key"],
        },
    },
    "keyboard_hotkey": {
        "name": "keyboard_hotkey",
        "description": "Press a key or key combination (e.g. 'ctrl+s', 'alt+f4', 'enter', 'tab', 'win+r', 'ctrl+c', 'ctrl+v').",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "hotkey": {"type": "STRING", "description": "Key combination (e.g. 'ctrl+s', 'enter', 'alt+tab', 'win+r')."},
            },
            "required": ["hotkey"],
        },
    },
    "mouse_scroll": {
        "name": "mouse_scroll",
        "description": "Scroll the mouse wheel up or down by amount (positive for up, negative for down).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "amount": {"type": "INTEGER", "description": "Number of scroll ticks (e.g., 3 for scroll up, -3 for scroll down)."},
            },
            "required": ["amount"],
        },
    },
    "mouse_click_element": {
        "name": "mouse_click_element",
        "description": "Click a UI element by its numbered ID from an annotated screenshot, or search for text in UI elements. This is easier than manually specifying coordinates.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "element_id": {"type": "INTEGER", "description": "The numbered element ID from the annotated screenshot (e.g., [1], [2], etc)."},
                "search_text": {"type": "STRING", "description": "Alternative to element_id: search for UI element containing this text."},
                "button": {"type": "STRING", "description": "'left', 'right', or 'middle' (default: 'left')."},
            },
        },
    },
    "double_click_element": {
        "name": "double_click_element",
        "description": "Double-click a UI element by its ID from the last annotated screenshot or by matching visible text. Use this to open desktop icons, files, and folders; always performs exactly two left clicks.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "element_id": {"type": "INTEGER", "description": "Number shown on the most recent annotated screenshot."},
                "search_text": {"type": "STRING", "description": "Visible element text to locate and double-click."},
            },
        },
    },
    "right_click_element": {
        "name": "right_click_element",
        "description": "Right-click a UI element by its ID from the last annotated screenshot or by matching visible text to open its context menu.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "element_id": {"type": "INTEGER", "description": "Number shown on the most recent annotated screenshot."},
                "search_text": {"type": "STRING", "description": "Visible element text to locate and right-click."},
            },
        },
    },
    "list_windows": {
        "name": "list_windows",
        "description": "List visible top-level Windows application windows with their titles, HWND, and PID. Useful before calling focus_window.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "filter_text": {"type": "STRING", "description": "Optional case-insensitive substring to filter window titles."},
            },
        },
    },
    "focus_window": {
        "name": "focus_window",
        "description": "Restore (if minimized) and bring a visible Windows application window matching title_query to the foreground.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "title_query": {"type": "STRING", "description": "Case-insensitive substring of the target window title."},
            },
            "required": ["title_query"],
        },
    },
    "get_clipboard": {
        "name": "get_clipboard",
        "description": "Read plain text from the Windows clipboard.",
        "parameters": {"type": "OBJECT", "properties": {}},
    },
    "set_clipboard": {
        "name": "set_clipboard",
        "description": "Write Unicode text to the Windows clipboard (fast lossless alternative to keyboard_type for long text, URLs, or Unicode like Bangla; follow with keyboard_hotkey('ctrl+v')).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "text": {"type": "STRING", "description": "Exact Unicode text to copy to the clipboard."},
            },
            "required": ["text"],
        },
    },
    "wait_ms": {
        "name": "wait_ms",
        "description": "Wait for a short duration in milliseconds (0-30000) so an app or UI animation finishes rendering before the next screenshot or action.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "ms": {"type": "INTEGER", "description": "Milliseconds to wait (0-30000)."},
            },
            "required": ["ms"],
        },
    },
    "screen_paint": {
        "name": "screen_paint",
        "description": "Launch the transparent on-screen painting and annotation overlay (pen, pencil, marker, line, arrow, rect, ellipse, text, eraser, colors, width slider, undo/redo, save PNG). Call screen_paint_draw to actually draw shapes/strokes/text on the screen.",
        "parameters": {"type": "OBJECT", "properties": {}},
    },
    "screen_paint_draw": {
        "name": "screen_paint_draw",
        "description": "Draw directly on the user's screen using the transparent Screen Paint overlay (auto-launches it if not open). Coordinates default to physical screen pixels (matching take_screenshot/UIA) and are DPI-mapped automatically. Supports pen, pencil, marker, eraser, line/arrow/rect/ellipse, and text.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "tool": {"type": "STRING", "description": "One of: pen, pencil, marker, line, arrow, rect, ellipse, text, eraser."},
                "color": {"type": "STRING", "description": "Hex color like '#FF3B30', '#00D1FF', '#30D158', '#FFD60A' (default: '#FF3B30')."},
                "width": {"type": "INTEGER", "description": "Stroke width 1-40 (default: 4)."},
                "x1": {"type": "NUMBER", "description": "Start X for line/arrow/rect/ellipse."},
                "y1": {"type": "NUMBER", "description": "Start Y for line/arrow/rect/ellipse."},
                "x2": {"type": "NUMBER", "description": "End X for line/arrow/rect/ellipse."},
                "y2": {"type": "NUMBER", "description": "End Y for line/arrow/rect/ellipse."},
                "x": {"type": "NUMBER", "description": "X coordinate for text."},
                "y": {"type": "NUMBER", "description": "Y coordinate for text."},
                "text": {"type": "STRING", "description": "Text string to draw when tool='text'."},
                "points": {
                    "type": "ARRAY",
                    "description": "List of [x, y] coordinate pairs for pen/pencil/marker/eraser.",
                    "items": {"type": "ARRAY", "items": {"type": "NUMBER"}},
                },
                "coord_space": {"type": "STRING", "description": "Coordinate space: 'physical' (default, matches take_screenshot) or 'logical'."},
            },
            "required": ["tool"],
        },
    },
    "screen_paint_control": {
        "name": "screen_paint_control",
        "description": "Control the open Screen Paint overlay: clear, undo, redo, save (full multi-monitor PNG), close, clickthrough (let clicks pass through drawings), or draw (re-enable drawing).",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "action": {"type": "STRING", "description": "One of: clear, undo, redo, save, close, clickthrough, draw."},
            },
            "required": ["action"],
        },
    },
    "find_text_on_screen": {
        "name": "find_text_on_screen",
        "description": "Find text on screen using OCR. Requires pytesseract and Tesseract-OCR to be installed. Returns coordinates of text locations.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "search_text": {"type": "STRING", "description": "The text to search for on the screen."},
            },
            "required": ["search_text"],
        },
    },
    "click_input_field": {
        "name": "click_input_field",
        "description": "BEST FOR WEB FORMS: Find label text using OCR and click the input field next to it (default 50px right). Much more reliable than UI element detection for browser forms.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "label_text": {"type": "STRING", "description": "Label text to find (e.g., 'Name', 'Father', 'Mobile'). Partial text works."},
                "offset_x": {"type": "INTEGER", "description": "Pixels right from end of label text (default: 50px, increase to 100-150 if field is further)."},
            },
            "required": ["label_text"],
        },
    },
    "check_agent_browser": {
        "name": "check_agent_browser",
        "description": "Check if agent-browser is available for web browser automation. If available, USE browser tools instead of screenshots for web forms!",
        "parameters": {"type": "OBJECT", "properties": {}}
    },
    "browser_open": {
        "name": "browser_open",
        "description": "Open URL in agent-browser controlled browser. PREFERRED METHOD for web forms - much better than screenshots!",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "url": {"type": "STRING", "description": "URL to open"},
                "headed": {"type": "BOOLEAN", "description": "Show browser window (default: true)"}
            },
            "required": ["url"]
        }
    },
    "browser_click": {
        "name": "browser_click",
        "description": "Click element in agent-browser by CSS selector OR accessibility @ref from browser_snapshot(). Examples: '#submit-button', 'input[name=\"email\"]', '@e1234'.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "selector": {"type": "STRING", "description": "CSS selector or @ref from browser_snapshot() (e.g. '@e1234')."}
            },
            "required": ["selector"]
        }
    },
    "browser_type": {
        "name": "browser_type",
        "description": "Type text into input field in agent-browser by CSS selector OR accessibility @ref from browser_snapshot(). Examples: '[name=\"email\"]', '@e2339'.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "selector": {"type": "STRING", "description": "CSS selector or @ref from browser_snapshot() (e.g. '@e2339')."},
                "text": {"type": "STRING", "description": "Text to type"}
            },
            "required": ["selector", "text"]
        }
    },
    "browser_select": {
        "name": "browser_select",
        "description": "Select option from dropdown in agent-browser by CSS selector OR accessibility @ref from browser_snapshot(). Examples: '[name=\"country\"]', '@e5678'.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "selector": {"type": "STRING", "description": "CSS selector or @ref from browser_snapshot() (e.g. '@e5678')."},
                "value": {"type": "STRING", "description": "Option value or visible text to select"}
            },
            "required": ["selector", "value"]
        }
    },
    "browser_get_text": {
        "name": "browser_get_text",
        "description": "Get text content from element in agent-browser by CSS selector OR accessibility @ref from browser_snapshot().",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "selector": {"type": "STRING", "description": "CSS selector or @ref from browser_snapshot()."}
            },
            "required": ["selector"]
        }
    },
    "browser_wait": {
        "name": "browser_wait",
        "description": "Wait for element to appear in agent-browser by CSS selector OR accessibility @ref.",
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "selector": {"type": "STRING", "description": "CSS selector or @ref to wait for"},
                "timeout": {"type": "INTEGER", "description": "Seconds to wait (default: 10)"}
            },
            "required": ["selector"]
        }
    },
    "browser_snapshot": {
        "name": "browser_snapshot",
        "description": "Get accessibility tree snapshot of current page in agent-browser with @ref values (like @e2339). Use these @refs as selectors in browser_click/browser_type/browser_select when elements lack name/id attributes.",
        "parameters": {"type": "OBJECT", "properties": {}}
    },
    "browser_inspect_form": {
        "name": "browser_inspect_form",
        "description": "Inspect ALL form fields on current page via agent-browser and return structured data: field names, IDs, types, labels, placeholders, and best selectors. ALWAYS call this BEFORE filling forms to discover correct field selectors! This is T3-Code's approach: inspect first, then fill.",
        "parameters": {"type": "OBJECT", "properties": {}}
    },
}


FILE_UNDO_HISTORY: List[Dict[str, Any]] = []


def record_file_snapshot(filepath: Path, current_turn_idx: int = 0) -> None:
    try:
        rel_p = str(filepath.resolve())
        if not any(snap["turn"] == current_turn_idx and snap["path"] == rel_p for snap in FILE_UNDO_HISTORY):
            existed = filepath.exists()
            content = filepath.read_text(encoding="utf-8", errors="replace") if existed else None
            FILE_UNDO_HISTORY.append({
                "turn": current_turn_idx,
                "path": rel_p,
                "existed": existed,
                "content": content,
            })
    except Exception:
        pass


def execute_tool(name: str, args: Dict[str, Any], cwd: Path, tavily_accounts: Optional[Dict[str, str]] = None, current_turn_idx: int = 0) -> str:
    if name in {"write_file", "replace_file", "smart_replace_block", "replace_block", "replace_lines", "insert_after", "delete_block", "delete_file"}:
        fp_raw = args.get("filepath") or args.get("path")
        if fp_raw:
            record_file_snapshot(resolve_path(str(fp_raw), cwd), current_turn_idx)
    elif name in {"apply_patch", "fuzzy_apply_patch"}:
        patch_str = str(args.get("patch", ""))
        for line in patch_str.splitlines():
            if line.startswith("+++ "):
                target_p = _patch_path(line[4:].strip(), cwd)
                if target_p:
                    record_file_snapshot(target_p, current_turn_idx)

    if name == "read_file":
        filepath = args.get("filepath", "")
        return read_file(resolve_path(filepath, cwd))
    if name == "read_file_lines":
        filepath = args.get("filepath", "")
        return read_file_lines(resolve_path(filepath, cwd), args.get("start_line", 1), args.get("end_line", 200))
    if name == "write_file":
        filepath = args.get("filepath", "")
        content = args.get("content", "")
        return write_file(resolve_path(filepath, cwd), content)
    if name == "replace_file":
        filepath = args.get("filepath", "")
        content = args.get("content", "")
        return replace_file(resolve_path(filepath, cwd), content)
    if name == "delete_file":
        filepath = args.get("filepath", "")
        return delete_path(resolve_path(filepath, cwd))
    if name == "list_directory":
        path = args.get("path", ".")
        return list_directory(resolve_path(path, cwd))
    if name == "get_system_info":
        return get_system_info(cwd)
    if name == "search_file":
        path = resolve_path(args.get("path", "."), cwd)
        query = str(args.get("query", ""))
        recursive = bool(args.get("recursive", False))
        max_results = int(args.get("max_results", 20) or 20)
        regex = bool(args.get("regex", False))
        case_sensitive = bool(args.get("case_sensitive", False))
        file_glob = str(args.get("file_glob", "") or "")
        return search_file(
            path,
            query,
            recursive=recursive,
            max_results=max_results,
            regex=regex,
            case_sensitive=case_sensitive,
            file_glob=file_glob,
        )
    if name == "search_web":
        return search_web(str(args.get("query", "")), max_results=int(args.get("max_results", 5) or 5))
    if name == "search_tavily":
        return search_tavily(
            str(args.get("query", "")),
            tavily_accounts or {},
            max_results=int(args.get("max_results", 5) or 5),
        )
    if name == "inspect_image":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        info_str, _ = inspect_image_file(filepath)
        return info_str
    if name == "replace_block":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        old_text = str(args.get("old_text", ""))
        new_text = str(args.get("new_text", ""))
        occurrence = int(args.get("occurrence", 1) or 1)
        return replace_block_in_file(filepath, old_text, new_text, occurrence=occurrence)
    if name == "smart_replace_block":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        old_text = str(args.get("old_text", ""))
        new_text = str(args.get("new_text", ""))
        raw_occ = args.get("occurrence")
        occurrence = int(raw_occ) if raw_occ not in (None, "", 0) else None
        replace_all = bool(args.get("replace_all", False))
        return smart_replace_block_in_file(
            filepath,
            old_text,
            new_text,
            occurrence=occurrence,
            replace_all=replace_all,
        )
    if name == "verify_file_content":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        expected_text = args.get("expected_text")
        unexpected_text = args.get("unexpected_text")
        return verify_file_content(filepath, expected_text, unexpected_text)
    if name == "save_memory":
        key = str(args.get("key", ""))
        content = str(args.get("content", ""))
        path = str(args.get("path", "main"))
        description = str(args.get("description", ""))
        return save_memory(key, content, path=path, description=description)
    if name == "read_memory":
        path = str(args.get("path", "main"))
        key = args.get("key")
        return read_memory(path=path, key=str(key) if key is not None else None)
    if name == "list_memories":
        return list_memories()
    if name == "delete_memory":
        path = str(args.get("path", "main"))
        key = args.get("key")
        return delete_memory_item(path=path, key=str(key) if key is not None else None)
    if name == "take_screenshot":
        save_path = args.get("save_path")
        annotate = bool(args.get("annotate", True))
        show_grid = bool(args.get("show_grid", True))
        region = args.get("region")
        monitor = args.get("monitor")
        max_width = args.get("max_width")
        img_format = str(args.get("img_format", "png") or "png")
        quality = int(args.get("quality", 85) or 85)
        return os_take_screenshot(
            save_path=save_path,
            annotate=annotate,
            show_grid=show_grid,
            region=region if isinstance(region, list) else None,
            monitor=int(monitor) if monitor not in (None, "", 0) else None,
            max_width=int(max_width) if max_width not in (None, "", 0) else None,
            img_format=img_format,
            quality=quality,
        )
    if name == "mouse_click":
        x = args.get("x")
        y = args.get("y")
        button = str(args.get("button", "left"))
        modifiers = str(args.get("modifiers", ""))
        return os_mouse_click(int(x) if x is not None else None, int(y) if y is not None else None, button=button, modifiers=modifiers)
    if name == "double_click":
        return os_mouse_click(int(args["x"]), int(args["y"]), button="double")
    if name == "right_click":
        return os_mouse_click(int(args["x"]), int(args["y"]), button="right")
    if name == "mouse_click_element":
        element_id = args.get("element_id")
        search_text = args.get("search_text")
        button = str(args.get("button", "left"))
        return os_mouse_click_element(int(element_id) if element_id is not None else None, str(search_text) if search_text else None, button=button)
    if name == "double_click_element":
        element_id = args.get("element_id")
        search_text = args.get("search_text")
        return os_mouse_click_element(
            int(element_id) if element_id is not None else None,
            str(search_text) if search_text else None,
            button="double",
        )
    if name == "right_click_element":
        element_id = args.get("element_id")
        search_text = args.get("search_text")
        return os_mouse_click_element(
            int(element_id) if element_id is not None else None,
            str(search_text) if search_text else None,
            button="right",
        )
    if name == "list_windows":
        return os_list_windows(str(args.get("filter_text", "")))
    if name == "focus_window":
        return os_focus_window(str(args.get("title_query", "")))
    if name == "get_clipboard":
        return os_get_clipboard()
    if name == "set_clipboard":
        return os_set_clipboard(str(args.get("text", "")))
    if name == "wait_ms":
        return os_wait_ms(int(args.get("ms", 0)))
    if name == "screen_paint":
        return os_launch_screen_paint()
    if name == "screen_paint_draw":
        return os_screen_paint_draw(
            tool=str(args.get("tool", "")),
            color=str(args.get("color", "#FF3B30")),
            width=int(args.get("width", 4) or 4),
            x1=args.get("x1"),
            y1=args.get("y1"),
            x2=args.get("x2"),
            y2=args.get("y2"),
            x=args.get("x"),
            y=args.get("y"),
            text=str(args.get("text", "")),
            points=args.get("points"),
            coord_space=str(args.get("coord_space", "physical") or "physical"),
        )
    if name == "screen_paint_control":
        return os_screen_paint_control(str(args.get("action", "")))
    if name == "find_text_on_screen":
        search_text = str(args.get("search_text", ""))
        return os_find_text_on_screen(search_text)
    if name == "click_input_field":
        label_text = str(args.get("label_text", ""))
        offset_x = int(args.get("offset_x", 50))
        return os_click_input_field(label_text, offset_x)
    if name == "check_agent_browser":
        return check_agent_browser()
    if name == "browser_open":
        url = str(args.get("url", ""))
        headed = bool(args.get("headed", True))
        return browser_open(url, headed)
    if name == "browser_click":
        selector = str(args.get("selector", ""))
        return browser_click(selector)
    if name == "browser_type":
        selector = str(args.get("selector", ""))
        text = str(args.get("text", ""))
        return browser_type(selector, text)
    if name == "browser_select":
        selector = str(args.get("selector", ""))
        value = str(args.get("value", ""))
        return browser_select(selector, value)
    if name == "browser_get_text":
        selector = str(args.get("selector", ""))
        return browser_get_text(selector)
    if name == "browser_wait":
        selector = str(args.get("selector", ""))
        timeout = int(args.get("timeout", 10))
        return browser_wait(selector, timeout)
    if name == "browser_snapshot":
        return browser_snapshot()
    if name == "browser_inspect_form":
        return browser_inspect_form()
    if name == "mouse_move":
        x = int(args.get("x", 0))
        y = int(args.get("y", 0))
        return os_mouse_move(x, y)
    if name == "mouse_hold":
        x = args.get("x")
        y = args.get("y")
        duration_ms = int(args.get("duration_ms", 3000))
        button = str(args.get("button", "left"))
        modifiers = str(args.get("modifiers", ""))
        return os_mouse_hold(
            int(x) if x is not None else None,
            int(y) if y is not None else None,
            duration_ms=duration_ms,
            button=button,
            modifiers=modifiers,
        )
    if name == "mouse_drag":
        x1 = int(args.get("x1", 0))
        y1 = int(args.get("y1", 0))
        x2 = int(args.get("x2", 0))
        y2 = int(args.get("y2", 0))
        button = str(args.get("button", "left"))
        return os_mouse_drag(x1, y1, x2, y2, button=button)
    if name == "keyboard_type":
        text = str(args.get("text", ""))
        delay_ms = int(args.get("delay_ms", 20))
        clear_first = bool(args.get("clear_first", False))
        press_enter = bool(args.get("press_enter", False))
        parts: List[str] = []
        if clear_first:
            parts.append(os_keyboard_hotkey("ctrl+a"))
            parts.append(os_keyboard_hotkey("backspace"))
            time.sleep(0.05)
        parts.append(os_keyboard_type(text, delay_ms))
        if press_enter:
            time.sleep(0.05)
            parts.append(os_keyboard_hotkey("enter"))
        return " | ".join(parts)
    if name == "keyboard_hold":
        key = str(args.get("key", ""))
        duration_ms = int(args.get("duration_ms", 3000))
        return os_keyboard_hold(key, duration_ms=duration_ms)
    if name == "keyboard_hotkey":
        hotkey = str(args.get("hotkey", ""))
        return os_keyboard_hotkey(hotkey)
    if name == "mouse_scroll":
        amount = int(args.get("amount", 1))
        return os_mouse_scroll(amount)


    if name == "replace_lines":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        start_line = int(args.get("start_line", 1) or 1)
        end_line = int(args.get("end_line", 1) or 1)
        new_text = str(args.get("new_text", ""))
        return replace_lines_in_file(filepath, start_line, end_line, new_text)
    if name == "insert_after":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        anchor_text = str(args.get("anchor_text", ""))
        insert_text = str(args.get("insert_text", ""))
        occurrence = int(args.get("occurrence", 1) or 1)
        return insert_after_in_file(filepath, anchor_text, insert_text, occurrence=occurrence)
    if name == "delete_block":
        filepath = resolve_path(args.get("filepath", ""), cwd)
        block_text = str(args.get("block_text", ""))
        occurrence = int(args.get("occurrence", 1) or 1)
        return delete_block_in_file(filepath, block_text, occurrence=occurrence)
    if name == "apply_patch":
        return apply_unified_patch(str(args.get("patch", "")), cwd)
    if name == "fuzzy_apply_patch":
        return apply_fuzzy_unified_patch(str(args.get("patch", "")), cwd)
    if name == "run_shell_command":
        target_cwd = resolve_path(str(args["cwd"]), cwd) if args.get("cwd") else cwd
        return run_shell_command(
            str(args.get("command", "")),
            target_cwd,
            timeout_seconds=int(args.get("timeout_seconds", 60) or 60),
        )
    if name == "run_powershell":
        target_cwd = resolve_path(str(args["cwd"]), cwd) if args.get("cwd") else cwd
        return run_powershell_command(
            str(args.get("command", "")),
            target_cwd,
            timeout_seconds=int(args.get("timeout_seconds", 60) or 60),
        )
    if name == "request_follow_up":
        reason = args.get("reason") or "Continuing..."
        return f"Follow-up turn granted: {reason}"
    return f"Unknown tool: {name}"


_TOOLS_CACHE: Optional[List[Dict[str, str]]] = None


def list_tool_catalog() -> List[Dict[str, str]]:
    """Load tool catalog from tools.json. Falls back to hardcoded defaults if missing."""
    global _TOOLS_CACHE
    if _TOOLS_CACHE is not None:
        return _TOOLS_CACHE
    try:
        if TOOLS_FILE.exists():
            data = json.loads(TOOLS_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list) and len(data) > 0:
                _TOOLS_CACHE = data
                return _TOOLS_CACHE
    except Exception:
        pass
    # Hardcoded fallback (should not be reached if tools.json exists)
    _TOOLS_CACHE = [
        {"name": "read_file", "category": "Inspection & File System", "rating": "Best (Essential)", "description": "Read a local file."},
        {"name": "write_file", "category": "Code Modifications", "rating": "Use with caution (Overwrites)", "description": "Write content to a local file."},
        {"name": "replace_file", "category": "Code Modifications", "rating": "Use with caution (Overwrites full file)", "description": "[Code-Merge] Replace full contents of a file."},
        {"name": "delete_file", "category": "Inspection & File System", "rating": "Destructive", "description": "Delete a local file or directory."},
        {"name": "list_directory", "category": "Inspection & File System", "rating": "Best (Safe)", "description": "List directory contents."},
        {"name": "get_system_info", "category": "Inspection & File System", "rating": "Best (Safe)", "description": "Get system information."},
        {"name": "search_file", "category": "Inspection & File System", "rating": "Best (Safe)", "description": "Search text within a file or directory."},
        {"name": "search_web", "category": "Inspection & File System", "rating": "Safe", "description": "Search the web without a saved API key."},
        {"name": "search_tavily", "category": "Inspection & File System", "rating": "Safe", "description": "Search the web with saved Tavily API keys."},
        {"name": "fuzzy_apply_patch", "category": "Code Modifications", "rating": "Best for multi-file changes (Resilient)", "description": "[Code-Merge] Unified diff with fuzzy window fallback."},
        {"name": "smart_replace_block", "category": "Code Modifications", "rating": "Best for targeted edits (High accuracy)", "description": "[Code-Merge] Replace block with fuzzy fallback."},
        {"name": "verify_file_content", "category": "Code Modifications", "rating": "Best for post-edit verification", "description": "Verify that expected_text exists and/or unexpected_text is absent after modifications."},

        {"name": "replace_lines", "category": "Code Modifications", "rating": "Best for exact line ranges (Low token)", "description": "[Code-Merge] Replace 1-indexed line range."},
        {"name": "replace_block", "category": "Code Modifications", "rating": "Good (Requires exact text match)", "description": "[Code-Merge] Replace an exact block of text in a file."},
        {"name": "apply_patch", "category": "Code Modifications", "rating": "Strict (Fails on small line drifts)", "description": "[Code-Merge] Apply a strict unified diff across files."},
        {"name": "insert_after", "category": "Code Modifications", "rating": "Good (Targeted insertion)", "description": "[Code-Merge] Insert text after an exact anchor."},
        {"name": "delete_block", "category": "Code Modifications", "rating": "Good (Targeted removal)", "description": "[Code-Merge] Delete an exact block of text from a file."},
        {"name": "run_shell_command", "category": "Execution & Shell", "rating": "Powerful (Command execution)", "description": "Run a shell command."},
        {"name": "run_powershell", "category": "Execution & Shell", "rating": "Best for Windows inspection & tests", "description": "Run a PowerShell command."},
        {"name": "request_follow_up", "category": "Control Flow", "rating": "Safe", "description": "Request another turn for multi-step work."},
    ]
    return _TOOLS_CACHE


def tool_name_set() -> Set[str]:
    return {tool["name"] for tool in list_tool_catalog()}


def enabled_tool_names(disabled_tools: Set[str], no_memory: bool = False) -> List[str]:
    disabled = set(disabled_tools)
    if no_memory:
        disabled.update({"save_memory", "read_memory", "list_memories", "delete_memory"})
    return [tool["name"] for tool in list_tool_catalog() if tool["name"] not in disabled]


def format_cooldown_until(until: Optional[dt.datetime]) -> str:
    if until is None:
        return ""
    remaining = int((until - _now()).total_seconds() + 0.999)
    if remaining <= 0:
        return ""
    return _format_seconds(remaining)


class GeminiClient:
    def __init__(self, api_key: str, model: str) -> None:
        self.api_key = api_key
        self.model = model

    def count_tokens(
        self,
        contents: List[Dict[str, Any]],
        system_instruction: Optional[str] = None,
    ) -> int:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(self.model, safe='')}:countTokens?key={urllib.parse.quote(self.api_key)}"
        )
        payload: Dict[str, Any] = {"contents": contents}
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read().decode("utf-8", errors="replace")
                body = json.loads(raw)
                return int(body.get("totalTokens", 0))
        except Exception:
            return 0

    def generate(
        self,
        contents: List[Dict[str, Any]],
        system_instruction: Optional[str] = None,
        tool_names: Optional[List[str]] = None,
        temperature: float = 0.2,
        max_output_tokens: int = 2048,
    ) -> Dict[str, Any]:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(self.model, safe='')}:generateContent?key={urllib.parse.quote(self.api_key)}"
        )
        payload: Dict[str, Any] = {"contents": contents}
        if tool_names is None:
            payload["tools"] = [{"functionDeclarations": list(FUNCTIONS.values())}]
        else:
            declarations = [FUNCTIONS[name] for name in tool_names if name in FUNCTIONS]
            if declarations:
                payload["tools"] = [{"functionDeclarations": declarations}]
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}
        payload["generationConfig"] = {
            "temperature": temperature,
            "maxOutputTokens": max_output_tokens,
        }

        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                raw = response.read().decode("utf-8", errors="replace")
                return json.loads(raw)
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except Exception:
                body = {"error": {"message": raw or str(exc)}}
            raise RuntimeError(body.get("error", {}).get("message", str(exc))) from exc
        except Exception as exc:
            raise RuntimeError(str(exc)) from exc

    def generate_raw(self, payload: Dict[str, Any], model: Optional[str] = None) -> Dict[str, Any]:
        """Forward an already-formed Gemini generateContent payload unchanged."""
        model_name = model or self.model
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model_name, safe='')}:generateContent?key={urllib.parse.quote(self.api_key)}"
        )
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                return json.loads(response.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except Exception:
                body = {"error": {"message": raw or str(exc)}}
            raise GeminiUpstreamError(exc.code, body) from exc
        except Exception as exc:
            raise GeminiUpstreamError(502, {"error": {"message": str(exc)}}) from exc

    def open_stream(self, payload: Dict[str, Any], model: Optional[str] = None):
        """Open Google's SSE stream while preserving the upstream response body."""
        model_name = model or self.model
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(model_name, safe='')}:streamGenerateContent"
            f"?alt=sse&key={urllib.parse.quote(self.api_key)}"
        )
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            return urllib.request.urlopen(request, timeout=120)
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except Exception:
                body = {"error": {"message": raw or str(exc)}}
            raise GeminiUpstreamError(exc.code, body) from exc
        except Exception as exc:
            raise GeminiUpstreamError(502, {"error": {"message": str(exc)}}) from exc

    def list_models(self) -> List[Dict[str, Any]]:
        models: List[Dict[str, Any]] = []
        page_token: Optional[str] = None

        while True:
            query = {"pageSize": str(MODELS_PAGE_SIZE)}
            if page_token:
                query["pageToken"] = page_token

            url = (
                "https://generativelanguage.googleapis.com/v1beta/models"
                f"?{urllib.parse.urlencode(query)}&key={urllib.parse.quote(self.api_key)}"
            )
            request = urllib.request.Request(url, method="GET")
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    raw = response.read().decode("utf-8", errors="replace")
                    body = json.loads(raw)
            except urllib.error.HTTPError as exc:
                raw = exc.read().decode("utf-8", errors="replace")
                try:
                    body = json.loads(raw)
                except Exception:
                    body = {"error": {"message": raw or str(exc)}}
                raise RuntimeError(body.get("error", {}).get("message", str(exc))) from exc
            except Exception as exc:
                raise RuntimeError(str(exc)) from exc

            models.extend(body.get("models", []))
            page_token = body.get("nextPageToken")
            if not page_token:
                break

        return models


class GeminiUpstreamError(RuntimeError):
    def __init__(self, status: int, body: Dict[str, Any]) -> None:
        self.status = int(status)
        self.body = body
        message = body.get("error", {}).get("message", "Gemini request failed")
        super().__init__(str(message))


def is_live_model(model_name_value: str) -> bool:
    return str(model_name_value or "").removeprefix("models/").lower().startswith(LIVE_MODEL_PREFIX)


def strip_live_model_prefix(model_name_value: str) -> str:
    raw = str(model_name_value or "").removeprefix("models/")
    if raw.lower().startswith(LIVE_MODEL_PREFIX):
        return raw[len(LIVE_MODEL_PREFIX):]
    return raw


def list_live_models() -> List[Dict[str, Any]]:
    """Return configured Gemini Live models routed through the local Node live bridge."""
    if not LIVE_BRIDGE_SCRIPT.exists() and not os.environ.get("GEMINI_LIVE_BRIDGE_URL"):
        return []
    return [
        {
            "name": f"models/{LIVE_MODEL_PREFIX}{slug}",
            "displayName": f"{display} (Live)",
            "_provider": "live",
            "_live_slug": slug,
        }
        for slug, display in LIVE_MODELS
    ]


def _check_live_bridge_health(timeout: float = 1.0) -> bool:
    try:
        req = urllib.request.Request(f"{LIVE_BRIDGE_URL}/health", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
            return bool(isinstance(data, dict) and data.get("ok") and "/live-turn" in (data.get("routes") or []))
    except Exception:
        return False


def _ensure_live_bridge_running(timeout_s: float = 8.0) -> None:
    if _check_live_bridge_health(timeout=0.8):
        return
    if not LIVE_BRIDGE_SCRIPT.exists():
        raise RuntimeError(
            f"Gemini Live bridge is not reachable at {LIVE_BRIDGE_URL} and script was not found: {LIVE_BRIDGE_SCRIPT}"
        )
    env = os.environ.copy()
    env.setdefault("GEMINI_LIVE_CONFIG_PATH", str(LIVE_CONFIG_PATH))
    creationflags = 0
    if os.name == "nt":
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    try:
        subprocess.Popen(
            ["node", str(LIVE_BRIDGE_SCRIPT)],
            cwd=str(LIVE_BRIDGE_SCRIPT.parent),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )
    except Exception as exc:
        raise RuntimeError(f"Could not start Gemini Live bridge ({LIVE_BRIDGE_SCRIPT}): {exc}") from exc

    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if _check_live_bridge_health(timeout=0.8):
            return
        time.sleep(0.25)
    raise RuntimeError(f"Gemini Live bridge failed to start at {LIVE_BRIDGE_URL} within {timeout_s:.0f}s.")


class GeminiLiveClient:
    """Runs Gemini Live models via Terminal TUI's local Node bridge with full CLI tool + screenshot support."""

    def __init__(self, bridge_url: str = LIVE_BRIDGE_URL) -> None:
        self.bridge_url = bridge_url.rstrip("/")

    def _contents_to_live_turns(self, contents: List[Dict[str, Any]], max_turns: int = 16) -> List[Dict[str, Any]]:
        turns: List[Dict[str, Any]] = []
        for item in contents[-max_turns:]:
            role = str(item.get("role") or "user")
            if role not in ("user", "model"):
                continue
            parts_out: List[Dict[str, Any]] = []
            for part in item.get("parts") or []:
                if isinstance(part, dict) and isinstance(part.get("text"), str) and part["text"].strip():
                    parts_out.append({"text": part["text"]})
            if parts_out:
                turns.append({"role": role, "parts": parts_out})
        return turns

    def run_turn(
        self,
        *,
        model: str,
        contents: List[Dict[str, Any]],
        cwd: Path,
        system_instruction: Optional[str] = None,
        tool_names: Optional[List[str]] = None,
        tavily_accounts: Optional[Dict[str, str]] = None,
        max_tool_loops: int = 8,
        text_only: bool = False,
        on_event: Optional[Callable[[str], None]] = None,
        on_error: Optional[Callable[[str], None]] = None,
    ) -> Dict[str, Any]:
        _ensure_live_bridge_running()
        slug = strip_live_model_prefix(model)
        turn_id = f"gcli_{int(time.time() * 1000)}_{os.getpid()}"
        if tool_names is None:
            decls = list(FUNCTIONS.values())
        else:
            decls = [FUNCTIONS[n] for n in tool_names if n in FUNCTIONS]

        eff_sys = system_instruction or ""
        turns = self._contents_to_live_turns(contents)
        if text_only:
            text_only_block = (
                "\n\n=== CRITICAL OVERRIDE: STRICT TEXT-ONLY MODE ===\n"
                "- Audio playback is DISABLED. You are communicating purely as a text/data API.\n"
                "- DO NOT speak, narrate, greet, acknowledge, or use conversational/spoken-style sentences.\n"
                "- DO NOT write filler like 'Sure!', 'Here is...', 'Let me check...', or 'Got it'.\n"
                "- Output ONLY direct, compact, structured text: bullet lists, key-value pairs, valid Markdown tables, or code blocks.\n"
                "- Write immediately to the point with maximum density and zero small talk."
            )
            eff_sys = f"{eff_sys}{text_only_block}".strip()
            if turns:
                handshake = [
                    {
                        "role": "user",
                        "parts": [{
                            "text": "From now on you don't have to talk. Just give me in text format or with code or table like that, okay?"
                        }],
                    },
                    {
                        "role": "model",
                        "parts": [{
                            "text": "Understood. Pure data format from now on."
                        }],
                    },
                ]
                insert_at = max(0, len(turns) - 1)
                turns[insert_at:insert_at] = handshake
                last_turn = turns[-1]
                if isinstance(last_turn, dict) and last_turn.get("role") == "user":
                    last_turn.setdefault("parts", []).append({
                        "text": "\n\n(Remember: don't talk, pure text/code/table/data format only.)"
                    })

        payload: Dict[str, Any] = {
            "turn_id": turn_id,
            "model": slug,
            "turns": turns,
            "system_instruction": eff_sys,
            "function_declarations": decls,
            "text_only": bool(text_only),
        }

        req = urllib.request.Request(
            f"{self.bridge_url}/live-turn",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        chunks: List[str] = []
        tool_loop_count = 0
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        ev = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    etype = str(ev.get("type") or "")
                    if etype == "status":
                        if on_event and ev.get("text"):
                            on_event(str(ev["text"]))
                    elif etype == "token":
                        tok = str(ev.get("text") or "")
                        if tok:
                            chunks.append(tok)
                    elif etype == "tool_calls":
                        tool_loop_count += 1
                        batch_id = str(ev.get("batch_id") or "")
                        calls = ev.get("calls") or []
                        function_responses: List[Dict[str, Any]] = []
                        images: List[Dict[str, str]] = []
                        for fc in calls:
                            t_name = str(fc.get("name") or "")
                            t_args = fc.get("args") if isinstance(fc.get("args"), dict) else {}
                            if tool_loop_count > max_tool_loops:
                                result_str = f"Error: Reached max tool-call loop depth ({max_tool_loops})."
                            else:
                                if on_event:
                                    on_event(format_tool_call(t_name, t_args))
                                try:
                                    result_str = str(
                                        execute_tool(
                                            t_name,
                                            dict(t_args),
                                            cwd,
                                            tavily_accounts,
                                            current_turn_idx=len(contents),
                                        )
                                    )
                                except Exception as exc:
                                    result_str = f"Error executing {t_name}: {exc}"
                                formatted_res = format_tool_result(result_str)
                                if result_str.lower().startswith("error") or "error:" in result_str.lower():
                                    if on_error:
                                        on_error(formatted_res)
                                elif on_event:
                                    on_event(formatted_res)

                                # Attach screenshot/image bytes so Live models can visually see the screen.
                                inline_part = None
                                if t_name == "take_screenshot":
                                    match = re.search(r"Screenshot captured:\s*(.+?)\s*\(Resolution:", result_str)
                                    if not match:
                                        match = re.search(r"Screenshot captured:\s*([^\s(]+)", result_str)
                                    if match:
                                        sc_file = Path(match.group(1).strip())
                                        if sc_file.exists():
                                            _, inline_part = inspect_image_file(sc_file)
                                elif t_name == "inspect_image":
                                    fp_raw = t_args.get("filepath", "")
                                    if fp_raw:
                                        _, inline_part = inspect_image_file(resolve_path(str(fp_raw), cwd))
                                if isinstance(inline_part, dict):
                                    idata = inline_part.get("inlineData") or {}
                                    if idata.get("data"):
                                        images.append({
                                            "data": str(idata["data"]),
                                            "mimeType": str(idata.get("mimeType") or "image/jpeg"),
                                        })

                            function_responses.append({
                                "id": fc.get("id"),
                                "name": t_name,
                                "response": {"result": result_str[:16000]},
                            })

                        if batch_id:
                            tool_req = urllib.request.Request(
                                f"{self.bridge_url}/live-tool-result",
                                data=json.dumps({
                                    "turn_id": turn_id,
                                    "batch_id": batch_id,
                                    "function_responses": function_responses,
                                    "images": images,
                                }).encode("utf-8"),
                                headers={"Content-Type": "application/json"},
                                method="POST",
                            )
                            with urllib.request.urlopen(tool_req, timeout=15) as tool_resp:
                                tool_resp.read()
                        if chunks and not chunks[-1].endswith("\n"):
                            chunks.append("\n\n")
                    elif etype == "error":
                        raise RuntimeError(str(ev.get("message") or "Gemini Live error"))
                    elif etype == "done":
                        break
        except KeyboardInterrupt:
            try:
                stop_req = urllib.request.Request(
                    f"{self.bridge_url}/live-turn-stop",
                    data=json.dumps({"turn_id": turn_id}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(stop_req, timeout=3):
                    pass
            except Exception:
                pass
            raise
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
            raise RuntimeError(f"Gemini Live bridge HTTP {exc.code}: {body or exc.reason}") from exc

        return {"text": "".join(chunks).strip(), "tool_loops": tool_loop_count}


def is_codex_model(model_name_value: str) -> bool:
    return str(model_name_value or "").removeprefix("models/").lower().startswith(CODEX_MODEL_PREFIX)


def strip_codex_model_prefix(model_name_value: str) -> str:
    raw = str(model_name_value or "").removeprefix("models/")
    if raw.lower().startswith(CODEX_MODEL_PREFIX):
        return raw[len(CODEX_MODEL_PREFIX):]
    return raw


def find_codex_binary() -> Optional[str]:
    import shutil

    found = shutil.which("codex")
    if found:
        return found
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.cmd",
        Path.home() / "AppData" / "Local" / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
        Path.home() / "AppData" / "Local" / "Programs" / "OpenAI" / "Codex" / "bin" / "codex",
    ]
    for candidate in candidates:
        if candidate.exists() and candidate.is_file():
            return str(candidate)
    return None


def get_codex_version(codex_bin: Optional[str] = None) -> str:
    binary = codex_bin or find_codex_binary()
    if not binary:
        return "not found"
    try:
        proc = subprocess.run(
            [binary, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
        out = (proc.stdout or proc.stderr or "").strip()
        return out.splitlines()[0] if out else "unknown"
    except Exception as exc:
        return f"error: {exc}"


def list_codex_models() -> List[Dict[str, Any]]:
    """Discover Codex CLI models from local models_cache.json if Codex is installed."""
    if not find_codex_binary():
        return []
    models: List[Dict[str, Any]] = []
    if CODEX_MODELS_CACHE_FILE.exists():
        try:
            raw = json.loads(CODEX_MODELS_CACHE_FILE.read_text(encoding="utf-8"))
            items = raw.get("models", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
            visible: List[Dict[str, Any]] = []
            fallback: List[Dict[str, Any]] = []
            for item in items:
                if not isinstance(item, dict):
                    continue
                slug = str(item.get("slug") or item.get("id") or "").strip()
                if not slug:
                    continue
                display = str(item.get("display_name") or item.get("name") or slug).strip()
                entry = {
                    "name": f"models/{CODEX_MODEL_PREFIX}{slug}",
                    "displayName": f"{display} (Codex)",
                    "_provider": "codex",
                    "_codex_slug": slug,
                }
                fallback.append(entry)
                if str(item.get("visibility") or "").lower() == "list":
                    visible.append(entry)
            models = visible or fallback
        except Exception:
            models = []
    if not models:
        for slug, display in (("gpt-6-luna", "GPT-6-Luna"), ("gpt-5.6-luna", "GPT-5.6-Luna")):
            models.append(
                {
                    "name": f"models/{CODEX_MODEL_PREFIX}{slug}",
                    "displayName": f"{display} (Codex)",
                    "_provider": "codex",
                    "_codex_slug": slug,
                }
            )
    models.sort(key=lambda m: str(m.get("_codex_slug") or m.get("name") or "").lower())
    return models


def _build_codex_mcp_config_args(
    cwd: Path,
    *,
    no_memory: bool = False,
    enable_mcp: bool = True,
) -> List[str]:
    if not enable_mcp or not CODEX_MCP_SERVER_SCRIPT.exists():
        return []
    py_exe = sys.executable
    script_path = str(CODEX_MCP_SERVER_SCRIPT.resolve())
    prefix = f"mcp_servers.{CODEX_MCP_SERVER_NAME}"
    env_parts = [f"GEMINI_CLI_PROJECT_ROOT = {json.dumps(str(cwd.resolve()))}"]
    if no_memory:
        env_parts.append('CODEX_MCP_NO_MEMORY = "1"')
    env_toml = "{" + ", ".join(env_parts) + "}"
    return [
        "-c", f"{prefix}.command={json.dumps(py_exe)}",
        "-c", f"{prefix}.args=[{json.dumps(script_path)}]",
        "-c", f"{prefix}.env={env_toml}",
    ]


class CodexExecClient:
    """Runs Codex CLI via `codex exec --json` with dangerous full-access and MCP tools."""

    def __init__(self, codex_bin: Optional[str] = None) -> None:
        self.codex_bin = codex_bin or find_codex_binary()

    def run_turn(
        self,
        *,
        model: str,
        prompt: str,
        cwd: Path,
        system_instruction: Optional[str] = None,
        thread_id: Optional[str] = None,
        reasoning_effort: Optional[str] = None,
        enable_mcp: bool = True,
        no_memory: bool = False,
        raw_output: bool = False,
        sandbox_mode: Optional[str] = None,
        ephemeral: bool = False,
        on_event: Optional[Callable[[str], None]] = None,
    ) -> Dict[str, Any]:
        import tempfile

        if not self.codex_bin:
            raise RuntimeError("Codex CLI binary ('codex') was not found on PATH or standard install locations.")

        slug = strip_codex_model_prefix(model)
        eff = str(reasoning_effort or "").strip().lower()
        tmp_fd, tmp_last_path = tempfile.mkstemp(prefix="codex_last_", suffix=".txt")
        os.close(tmp_fd)
        last_msg_file = Path(tmp_last_path)

        try:
            cmd: List[str] = [self.codex_bin, "--no-daemon", "exec"]
            if thread_id:
                cmd.append("resume")
            cmd.append("--json")
            if sandbox_mode:
                cmd.extend(["--sandbox", sandbox_mode])
            else:
                cmd.append("--dangerously-bypass-approvals-and-sandbox")
            if ephemeral:
                cmd.append("--ephemeral")
            cmd.extend([
                "--skip-git-repo-check",
                "-m", slug,
                "-o", str(last_msg_file),
            ])
            if not thread_id:
                cmd.extend(["-C", str(cwd)])
            if eff in CODEX_REASONING_EFFORTS:
                cmd.extend(["-c", f"model_reasoning_effort={json.dumps(eff)}"])
            cmd.extend(
                _build_codex_mcp_config_args(
                    cwd,
                    no_memory=no_memory,
                    enable_mcp=enable_mcp,
                )
            )
            if thread_id:
                cmd.extend([thread_id, "-"])
            else:
                cmd.append("-")

            # On the first turn of a Codex thread, include system guidance + MCP hint.
            full_prompt = prompt
            if not thread_id and system_instruction and system_instruction.strip():
                mcp_note = ""
                if enable_mcp and CODEX_MCP_SERVER_SCRIPT.exists():
                    mcp_note = (
                        f"\n\n[MCP TOOLS AVAILABLE via {CODEX_MCP_SERVER_NAME}]\n"
                        "You have access to Gemini CLI's desktop, vision, browser, screen-paint, and memory tools "
                        "through MCP (`take_screenshot`, `inspect_image`, `mouse_click_element`, "
                        "`double_click`, `double_click_element`, `right_click`, `right_click_element`, "
                        "`mouse_click`, `mouse_hold`, `click_input_field`, `find_text_on_screen`, `mouse_move`, "
                        "`mouse_drag`, `keyboard_type`, `keyboard_hold`, `keyboard_hotkey`, `mouse_scroll`, "
                        "`list_windows`, `focus_window`, `get_clipboard`, `set_clipboard`, `wait_ms`, "
                        "`screen_paint`, `screen_paint_draw`, `screen_paint_control`, "
                        "`check_agent_browser`, `browser_open`, `browser_inspect_form`, "
                        "`browser_snapshot`, `browser_type`, `browser_click`, `browser_select`, "
                        "`browser_get_text`, `browser_wait`, `save_memory`, `read_memory`, "
                        "`list_memories`, `delete_memory`, `search_web`). "
                        "When asked to paint/draw/annotate on the screen, use `screen_paint_draw` (it auto-launches the overlay) and `screen_paint_control` to clear/undo/redo/save/close. "
                        "When you call `take_screenshot` or `inspect_image`, the image is returned "
                        "directly in the MCP tool response for visual inspection."
                    )
                full_prompt = (
                    f"[SYSTEM INSTRUCTIONS]\n{system_instruction.strip()}{mcp_note}\n\n"
                    f"[USER REQUEST]\n{prompt}"
                )

            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            env["PYTHONUTF8"] = "1"
            # Re-read ~/.terminal_tui/codex_profile.ps1 on every turn so switching Codex
            # accounts in Terminal TUI takes effect immediately without restarting the proxy.
            try:
                _profile_ps1 = Path(os.environ.get("USERPROFILE") or str(Path.home())) / ".terminal_tui" / "codex_profile.ps1"
                if _profile_ps1.is_file():
                    _ps_txt = _profile_ps1.read_text(encoding="utf-8", errors="replace")
                    _m = re.search(r"\$env:CODEX_HOME\s*=\s*['\"]([^'\"]+)['\"]", _ps_txt)
                    if _m and Path(_m.group(1)).is_dir():
                        env["CODEX_HOME"] = _m.group(1)
            except Exception:
                pass

            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                cwd=str(cwd),
                env=env,
            )

            try:
                assert proc.stdin is not None
                proc.stdin.write(full_prompt)
                proc.stdin.close()
            except BrokenPipeError:
                pass

            captured_thread_id: Optional[str] = thread_id
            last_agent_message = ""
            total_tokens: Optional[int] = None
            stream_errors: List[str] = []

            assert proc.stdout is not None
            try:
                for raw_line in proc.stdout:
                    line = raw_line.strip()
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(event, dict):
                        continue

                    evt_type = str(event.get("type") or "")
                    if event.get("thread_id"):
                        captured_thread_id = str(event["thread_id"])
                    if evt_type == "error":
                        msg = str(event.get("message") or event.get("error") or "").strip()
                        if msg:
                            stream_errors.append(msg)
                    elif evt_type == "turn.failed":
                        err_obj = event.get("error") or {}
                        msg = str(err_obj.get("message") if isinstance(err_obj, dict) else err_obj).strip()
                        if msg:
                            stream_errors.append(msg)
                    elif evt_type == "turn.completed":
                        usage = event.get("usage")
                        if isinstance(usage, dict):
                            in_tok = int(usage.get("input_tokens") or 0)
                            out_tok = int(usage.get("output_tokens") or 0)
                            if in_tok or out_tok:
                                total_tokens = in_tok + out_tok
                    elif evt_type in {"item.started", "item.completed"}:
                        item = event.get("item")
                        if not isinstance(item, dict):
                            continue
                        item_type = str(item.get("type") or "")
                        if item_type == "agent_message" and evt_type == "item.completed":
                            text_val = str(item.get("text") or "").strip()
                            if text_val:
                                last_agent_message = text_val
                        elif on_event and not raw_output:
                            if item_type == "mcp_tool_call" and evt_type == "item.started":
                                srv = str(item.get("server") or "mcp")
                                tname = str(item.get("tool") or "tool")
                                on_event(f"[codex mcp] {srv}.{tname}")
                            elif item_type == "command_execution" and evt_type == "item.started":
                                ctext = str(item.get("command") or "").strip().replace("\n", " ")
                                if ctext:
                                    on_event(f"[codex cmd] {ctext[:120]}")
            except KeyboardInterrupt:
                try:
                    proc.terminate()
                    proc.wait(timeout=5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                raise

            stderr_text = ""
            if proc.stderr is not None:
                try:
                    stderr_text = proc.stderr.read().strip()
                except Exception:
                    stderr_text = ""
            return_code = proc.wait()

            final_text = ""
            if last_msg_file.exists():
                try:
                    file_text = last_msg_file.read_text(encoding="utf-8", errors="replace").strip()
                    if file_text:
                        final_text = file_text
                except Exception:
                    pass
            if not final_text:
                final_text = last_agent_message

            if return_code != 0 and not final_text:
                detail = "; ".join(stream_errors) or stderr_text or f"exit code {return_code}"
                raise RuntimeError(f"Codex exec failed ({detail[:500]})")
            if not final_text and stream_errors:
                raise RuntimeError(f"Codex exec failed ({'; '.join(stream_errors)[:500]})")

            return {
                "thread_id": captured_thread_id,
                "text": final_text,
                "tokens": total_tokens,
                "errors": stream_errors,
            }
        finally:
            try:
                if last_msg_file.exists():
                    last_msg_file.unlink()
            except Exception:
                pass


_PROXY_LOG_LOCK = Lock()


def _stderr_ansi_wrap(text: str, code: str) -> str:
    if os.environ.get("NO_COLOR") or not sys.stderr.isatty():
        return text
    return f"\033[{code}m{text}\033[0m"


def _shorten_proxy_error_reason(status: str, reason: str) -> str:
    """Turn verbose Google/upstream error text into a concise, scannable summary."""
    clean = re.sub(r"\s+", " ", str(reason or "")).strip()
    lower = clean.lower()
    if status == "429" or "exceeded your current quota" in lower or "quota" in lower and "billing" in lower:
        if "retry in" in lower:
            m = re.search(r"retry in ([0-9.]+s)", clean, flags=re.IGNORECASE)
            if m:
                return f"quota exceeded (retry in {m.group(1)})"
        return "quota exceeded"
    if status == "429" or "rate limit" in lower or "too many requests" in lower:
        return "rate limited"
    if status == "503" and "high demand" in lower:
        return "high demand (temporary)"
    if status == "503" and "overloaded" in lower:
        return "model overloaded (temporary)"
    if status == "404":
        return "model/endpoint not found"
    if status == "401" or status == "403":
        return "auth/permission error"
    # Strip trailing docs URL noise and cap length so rows stay readable.
    clean = re.sub(r"\s*For more information on this error,.*$", "", clean, flags=re.IGNORECASE).strip()
    clean = re.sub(r"https?://\S+", "", clean).strip()
    clean = re.sub(r"\s+", " ", clean)
    if len(clean) > 84:
        clean = clean[:81].rstrip() + "..."
    return clean or "upstream error"


def _format_proxy_kv(message: str) -> Dict[str, str]:
    """Parse simple event=foo key=val fields from proxy_log messages."""
    parsed: Dict[str, str] = {}
    if not message.startswith("event="):
        return parsed
    if " reason=" in message:
        head, reason = message.split(" reason=", 1)
        parsed["reason"] = reason.strip()
    else:
        head = message
    for tok in head.split():
        if "=" in tok:
            k, v = tok.split("=", 1)
            parsed[k.strip()] = v.strip()
    return parsed


def _write_proxy_line(line: str) -> None:
    with _PROXY_LOG_LOCK:
        sys.stderr.write(line + "\n")
        sys.stderr.flush()


def proxy_log(message: str, account: Optional[str] = None, model: Optional[str] = None) -> None:
    """Write color-coded, compact proxy diagnostics without credentials or request contents."""
    ts_str = dt.datetime.now().strftime("%H:%M:%S")
    ts_col = _stderr_ansi_wrap(ts_str, "90")
    kv = _format_proxy_kv(message)
    event = kv.get("event", "")
    utf8 = "utf" in (getattr(sys.stderr, "encoding", "") or "").lower()
    arrow = "→" if utf8 else "->"

    # Account badge (fixed width so columns line up cleanly)
    acc_raw = str(account or "").strip()
    if acc_raw:
        acc_text = f"[{acc_raw}]"
        acc_padded = f"{acc_text:<11}"
        acc_color = "35" if acc_raw == "codex-cli" else "36"
        acc_col = _stderr_ansi_wrap(acc_padded, acc_color)
    else:
        acc_col = " " * 11

    # Model column
    mod_raw = str(model or "").strip().removeprefix("models/")
    mod_disp = mod_raw[:24] if mod_raw else ""
    mod_col = _stderr_ansi_wrap(f"{mod_disp:<24}", "97") if mod_disp else (" " * 24)

    if event == "attempt":
        badge = _stderr_ansi_wrap(f"{'TRY':<5}", "1;36")
        mode = kv.get("mode", "")
        extra = f"sandbox={kv['sandbox']}" if kv.get("sandbox") else ""
        detail = _stderr_ansi_wrap(" ".join(x for x in (mode, extra) if x), "90")
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {detail}")
        return

    if event == "success":
        badge = _stderr_ansi_wrap(f"{'OK':<5}", "1;32")
        mode = kv.get("mode", "")
        detail = _stderr_ansi_wrap(mode, "32")
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {detail}")
        return

    if event == "failover":
        badge = _stderr_ansi_wrap(f"{'SWAP':<5}", "1;33")
        src = kv.get("from", "?")
        dst = kv.get("to", "?")
        mode = kv.get("mode", "")
        detail = _stderr_ansi_wrap(f"{src} {arrow} {dst}", "33")
        if mode:
            detail += _stderr_ansi_wrap(f"  ({mode})", "90")
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {detail}")
        return

    if event == "upstream_error":
        status = kv.get("status", "ERR")
        reason = _shorten_proxy_error_reason(status, kv.get("reason", ""))
        badge_color = "1;33" if status in {"429", "503"} else "1;31"
        badge = _stderr_ansi_wrap(f"{'ERR':<5}", badge_color)
        status_col = _stderr_ansi_wrap(status, badge_color)
        reason_col = _stderr_ansi_wrap(reason, "33" if status in {"429", "503"} else "31")
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {status_col} {reason_col}")
        return

    if event == "client_disconnected":
        badge = _stderr_ansi_wrap(f"{'DROP':<5}", "90")
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {_stderr_ansi_wrap('client closed stream', '90')}")
        return

    if event.endswith("_error"):
        badge = _stderr_ansi_wrap(f"{'WARN':<5}", "1;31")
        label = event.replace("_", " ")
        reason = _shorten_proxy_error_reason("", kv.get("reason", ""))
        _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {_stderr_ansi_wrap(label + ': ' + reason, '31')}")
        return

    badge = _stderr_ansi_wrap(f"{'INFO':<5}", "94")
    _write_proxy_line(f"{ts_col}  {badge}  {acc_col} {mod_col}  {message}")


_MODEL_PREFS_LOCK = Lock()
_ACCOUNT_USAGE_LOCK = Lock()


_BDT_TZ = dt.timezone(dt.timedelta(hours=6), name="BDT")


def _us_pacific_offset(utc_now: dt.datetime) -> Tuple[dt.timedelta, str, bool]:
    """Fallback US Pacific DST rule (2nd Sun Mar 02:00 PST -> 1st Sun Nov 02:00 PDT)."""
    y = utc_now.year
    mar1 = dt.datetime(y, 3, 1, tzinfo=dt.timezone.utc)
    # 2nd Sunday in March: 02:00 PST == 10:00 UTC
    first_sun_mar = 1 + ((6 - mar1.weekday()) % 7)
    dst_start = dt.datetime(y, 3, first_sun_mar + 7, 10, 0, tzinfo=dt.timezone.utc)
    nov1 = dt.datetime(y, 11, 1, tzinfo=dt.timezone.utc)
    # 1st Sunday in November: 02:00 PDT == 09:00 UTC
    first_sun_nov = 1 + ((6 - nov1.weekday()) % 7)
    dst_end = dt.datetime(y, 11, first_sun_nov, 9, 0, tzinfo=dt.timezone.utc)
    if dst_start <= utc_now < dst_end:
        return dt.timedelta(hours=-7), "PDT", True
    return dt.timedelta(hours=-8), "PST", False


def _pacific_now(utc_now: Optional[dt.datetime] = None) -> dt.datetime:
    """Return current datetime in America/Los_Angeles (with pure-Python US DST fallback)."""
    now_utc = utc_now.astimezone(dt.timezone.utc) if utc_now else dt.datetime.now(dt.timezone.utc)
    try:
        from zoneinfo import ZoneInfo

        return now_utc.astimezone(ZoneInfo("America/Los_Angeles"))
    except Exception:
        offset, label, _ = _us_pacific_offset(now_utc)
        return now_utc.astimezone(dt.timezone(offset, name=label))


def _get_quota_reset_info(utc_now: Optional[dt.datetime] = None) -> Dict[str, Any]:
    """Compute Google AI Studio daily quota day (midnight PT) and BDT reset timetable."""
    now_utc = utc_now.astimezone(dt.timezone.utc) if utc_now else dt.datetime.now(dt.timezone.utc)
    pt_now = _pacific_now(now_utc)
    next_pt_date = pt_now.date() + dt.timedelta(days=1)
    try:
        from zoneinfo import ZoneInfo

        pt_tz = ZoneInfo("America/Los_Angeles")
        next_reset_pt = dt.datetime(next_pt_date.year, next_pt_date.month, next_pt_date.day, 0, 0, tzinfo=pt_tz)
        tz_label = pt_now.tzname() or ("PDT" if bool(pt_now.dst()) else "PST")
        is_dst = bool(pt_now.dst())
    except Exception:
        next_approx_utc = dt.datetime(next_pt_date.year, next_pt_date.month, next_pt_date.day, 8, 0, tzinfo=dt.timezone.utc)
        next_off, _, _ = _us_pacific_offset(next_approx_utc)
        next_reset_pt = dt.datetime(
            next_pt_date.year, next_pt_date.month, next_pt_date.day, 0, 0, tzinfo=dt.timezone(next_off)
        )
        _, tz_label, is_dst = _us_pacific_offset(now_utc)

    next_reset_bdt = next_reset_pt.astimezone(_BDT_TZ)
    remaining_secs = max(0, int((next_reset_pt.astimezone(dt.timezone.utc) - now_utc).total_seconds()))
    rem_h, rem_m = divmod(remaining_secs // 60, 60)
    countdown = f"{rem_h}h {rem_m:02d}m"
    # Display reset time in BDT based on the *next* reset (and current PT label)
    reset_hour_12 = next_reset_bdt.strftime("%I:%M %p").lstrip("0")
    reset_bdt_label = f"{reset_hour_12} BDT"
    return {
        "pt_date": pt_now.strftime("%Y-%m-%d"),
        "tz_label": tz_label,
        "is_dst": is_dst,
        "reset_bdt": reset_bdt_label,
        "next_reset_bdt": next_reset_bdt,
        "countdown": countdown,
    }


def _today_iso_date() -> str:
    """Return active quota day in Pacific Time (resets midnight PT / 1 PM PDT or 2 PM PST BDT)."""
    return _pacific_now().strftime("%Y-%m-%d")


def record_account_model_usage(account_name: str, model_name_value: str, amount: int = 1) -> None:
    """Thread-safely record per-account today & overall model usage in account_usage.json."""
    acc = str(account_name or "").strip()
    mod = str(model_name_value or "").strip().removeprefix("models/")
    if not acc or not mod or amount <= 0:
        return
    today_str = _today_iso_date()
    with _ACCOUNT_USAGE_LOCK:
        try:
            data: Dict[str, Any] = {}
            if ACCOUNT_USAGE_FILE.exists():
                raw = json.loads(ACCOUNT_USAGE_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    data = raw
            accounts_map = data.get("accounts")
            if not isinstance(accounts_map, dict):
                accounts_map = {}

            entry = accounts_map.get(acc)
            if not isinstance(entry, dict):
                entry = {}
            if entry.get("today_date") != today_str:
                entry["today_date"] = today_str
                entry["today"] = {}
            today_map = entry.get("today")
            if not isinstance(today_map, dict):
                today_map = {}
            models_map = entry.get("models")
            if not isinstance(models_map, dict):
                models_map = {}

            today_map[mod] = int(today_map.get(mod, 0) or 0) + amount
            models_map[mod] = int(models_map.get(mod, 0) or 0) + amount
            entry["today"] = dict(sorted((str(k), int(v)) for k, v in today_map.items()))
            entry["models"] = dict(sorted((str(k), int(v)) for k, v in models_map.items()))
            entry["total"] = sum(entry["models"].values())
            accounts_map[acc] = entry

            payload = {
                "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "accounts": dict(sorted(accounts_map.items(), key=lambda kv: kv[0].lower())),
            }
            tmp_path = ACCOUNT_USAGE_FILE.with_suffix(ACCOUNT_USAGE_FILE.suffix + ".tmp")
            tmp_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            os.replace(tmp_path, ACCOUNT_USAGE_FILE)
        except Exception as exc:
            proxy_log(f"event=account_usage_error reason={str(exc)[:120]}", account=acc, model=mod)


def load_account_usage() -> Dict[str, Any]:
    """Load per-account usage stats from account_usage.json."""
    with _ACCOUNT_USAGE_LOCK:
        if not ACCOUNT_USAGE_FILE.exists():
            return {"accounts": {}}
        try:
            raw = json.loads(ACCOUNT_USAGE_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("accounts"), dict):
                return raw
        except Exception:
            pass
        return {"accounts": {}}


def _stdout_supports_utf8() -> bool:
    enc = (getattr(sys.stdout, "encoding", "") or "").lower()
    return "utf" in enc


def _usage_bar(value: int, max_value: int, width: int = 12) -> str:
    """Render a compact proportional progress bar."""
    fill_ch, empty_ch = ("█", "░") if _stdout_supports_utf8() else ("#", "-")
    if max_value <= 0 or value <= 0:
        return empty_ch * width
    filled = max(1, min(width, int(round((value / max_value) * width))))
    return (fill_ch * filled) + (empty_ch * (width - filled))


def _build_usage_account_rows(
    data: Dict[str, Any],
    *,
    filter_account: str = "",
    sort_mode: str = "today",
) -> Tuple[List[Dict[str, Any]], int, int, str]:
    """Build rows for the /usage interactive account overview."""
    accounts_map = data.get("accounts") or {}
    today_str = _today_iso_date()
    filt = filter_account.strip().lower()

    account_rows: List[Dict[str, Any]] = []
    combined_today: Dict[str, int] = {}
    combined_overall: Dict[str, int] = {}

    for acc_name, entry in accounts_map.items():
        if not isinstance(entry, dict):
            continue
        if filt and filt not in str(acc_name).lower():
            continue
        models_map = entry.get("models") if isinstance(entry.get("models"), dict) else {}
        today_map = (
            entry.get("today")
            if (entry.get("today_date") == today_str and isinstance(entry.get("today"), dict))
            else {}
        )
        t_clean = {str(k): int(v or 0) for k, v in today_map.items()}
        o_clean = {str(k): int(v or 0) for k, v in models_map.items()}
        for k, v in t_clean.items():
            combined_today[k] = combined_today.get(k, 0) + v
        for k, v in o_clean.items():
            combined_overall[k] = combined_overall.get(k, 0) + v
        today_total = sum(t_clean.values())
        overall_total = sum(o_clean.values())
        all_models = sorted(
            set(o_clean.keys()) | set(t_clean.keys()),
            key=lambda m: (-t_clean.get(m, 0), -o_clean.get(m, 0), m.lower()),
        )
        top_model = all_models[0] if all_models else "-"
        account_rows.append({
            "name": str(acc_name),
            "today_total": today_total,
            "overall_total": overall_total,
            "today_map": t_clean,
            "models_map": o_clean,
            "top_model": top_model,
            "model_count": len(all_models),
            "is_all": False,
        })

    if sort_mode == "overall":
        account_rows.sort(key=lambda r: (-r["overall_total"], -r["today_total"], r["name"].lower()))
    elif sort_mode == "name":
        account_rows.sort(key=lambda r: r["name"].lower())
    else:
        account_rows.sort(key=lambda r: (-r["today_total"], -r["overall_total"], r["name"].lower()))

    grand_today = sum(combined_today.values())
    grand_overall = sum(combined_overall.values())
    if len(account_rows) > 1:
        all_models_combined = sorted(
            set(combined_overall.keys()) | set(combined_today.keys()),
            key=lambda m: (-combined_today.get(m, 0), -combined_overall.get(m, 0), m.lower()),
        )
        summary_row = {
            "name": "ALL ACCOUNTS",
            "today_total": grand_today,
            "overall_total": grand_overall,
            "today_map": combined_today,
            "models_map": combined_overall,
            "top_model": all_models_combined[0] if all_models_combined else "-",
            "model_count": len(all_models_combined),
            "is_all": True,
        }
        rows = [summary_row, *account_rows]
    else:
        rows = account_rows
    return rows, grand_today, grand_overall, today_str


def _build_usage_model_rows(
    row: Dict[str, Any],
    *,
    sort_mode: str = "today",
) -> List[Dict[str, Any]]:
    """Build per-model rows for the /usage account detail view."""
    today_map = row.get("today_map") or {}
    models_map = row.get("models_map") or {}
    model_rows: List[Dict[str, Any]] = []
    for m in set(models_map.keys()) | set(today_map.keys()):
        model_rows.append({
            "model": m,
            "today": int(today_map.get(m, 0) or 0),
            "overall": int(models_map.get(m, 0) or 0),
        })
    if sort_mode == "overall":
        model_rows.sort(key=lambda r: (-r["overall"], -r["today"], r["model"].lower()))
    elif sort_mode == "name":
        model_rows.sort(key=lambda r: r["model"].lower())
    else:
        model_rows.sort(key=lambda r: (-r["today"], -r["overall"], r["model"].lower()))
    return model_rows


def _show_usage_account_detail(
    account_name: str,
    *,
    filter_account: str = "",
    is_all: bool = False,
    sort_mode: str = "today",
) -> str:
    """Open interactive per-model breakdown table for one account (or ALL ACCOUNTS)."""
    cur_sort = sort_mode
    sort_labels = {"today": "Today", "overall": "Overall", "name": "Name"}

    def load_detail() -> Tuple[List[Dict[str, Any]], int, int, str]:
        data = load_account_usage()
        rows, _, _, today_str = _build_usage_account_rows(
            data,
            filter_account=filter_account if is_all else "",
            sort_mode=cur_sort,
        )
        target = next(
            (r for r in rows if (r.get("is_all") if is_all else (not r.get("is_all") and r["name"] == account_name))),
            None,
        )
        if not target:
            return [], 0, 0, today_str
        return _build_usage_model_rows(target, sort_mode=cur_sort), target["today_total"], target["overall_total"], today_str

    model_rows, today_total, overall_total, today_str = load_detail()
    if not model_rows:
        warn(f"No model usage recorded for '{account_name}'.")
        return cur_sort

    bar_w = 14

    def get_widths(rows: List[Dict[str, Any]]) -> Dict[str, int]:
        m_w = max((len(str(r["model"])) for r in rows), default=12)
        return {"model": min(max(m_w, 12), 38)}

    def get_header(rows: List[Dict[str, Any]]) -> List[str]:
        w = get_widths(rows)
        reset_info = _get_quota_reset_info()
        summary = (
            f"  {_ansi_wrap('Account:', '1;36')} {account_name}  "
            f"{_ansi_wrap('Today:', '1;36')} {today_total}  "
            f"{_ansi_wrap('All:', '1;36')} {overall_total}  "
            f"{_ansi_wrap('Day:', '1;36')} {today_str} ({reset_info['tz_label']})  "
            f"{_ansi_wrap('Sort:', '1;36')} {sort_labels.get(cur_sort, 'Today')}"
        )
        reset_line = (
            f"  Reset: {reset_info['reset_bdt']} ({reset_info['tz_label']}) "
            f"in {reset_info['countdown']}  |  PDT 1 PM / PST 2 PM"
        )
        h_idx = _ansi_wrap(f"{'#':>2}", "1;36")
        h_mod = _ansi_wrap(f"{'Model':<{w['model']}}", "1;36")
        h_tod = _ansi_wrap(f"{'Today':>5}", "1;36")
        h_all = _ansi_wrap(f"{'Overall':>7}", "1;36")
        h_pct = _ansi_wrap(f"{'Share':>6}", "1;36")
        h_bar = _ansi_wrap(f"{'Bar':<{bar_w}}", "1;36")
        return [summary, _ansi_wrap(reset_line, "90"), "", f"  {h_idx}  {h_mod}  {h_tod}  {h_all}  {h_pct}  {h_bar}"]

    while True:
        widths = get_widths(model_rows)
        metric_key = "overall" if cur_sort == "overall" else "today"
        max_val = max((int(r[metric_key]) for r in model_rows), default=0) or max(
            (int(r["overall"]) for r in model_rows), default=1
        )
        denom = overall_total if cur_sort == "overall" else (today_total or overall_total or 1)

        def render_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
            nonlocal widths
            m_name = str(item["model"])
            if len(m_name) > widths["model"]:
                ell = "…" if _stdout_supports_utf8() else "..."
                m_name = m_name[: widths["model"] - len(ell)] + ell
            t_cnt = int(item["today"])
            o_cnt = int(item["overall"])
            val = int(item[metric_key]) if (cur_sort == "overall" or today_total > 0) else o_cnt
            pct = (100.0 * val / denom) if denom > 0 else 0.0
            bar = _usage_bar(val, max_val, width=bar_w)
            marker = ">" if selected else " "
            row_str = (
                f"{marker} {index + 1:>2}  "
                f"{m_name:<{widths['model']}}  "
                f"{t_cnt:>5}  "
                f"{o_cnt:>7}  "
                f"{pct:>5.1f}%  "
                f"{bar}"
            )
            if selected:
                return _ansi_wrap(row_str, "48;5;24;97")
            if t_cnt > 0:
                return row_str
            return _ansi_wrap(row_str, "2")

        def handle_key(key: str, items: List[Dict[str, Any]], index: int) -> Optional[str]:
            nonlocal cur_sort, model_rows, today_total, overall_total, today_str
            kl = key.lower()
            if kl == "r":
                fresh, tt, ot, ts = load_detail()
                model_rows, today_total, overall_total, today_str = fresh, tt, ot, ts
                return "reload"
            if kl == "s":
                order = ("today", "overall", "name")
                cur_sort = order[(order.index(cur_sort) + 1) % len(order)]
                fresh, tt, ot, ts = load_detail()
                model_rows, today_total, overall_total, today_str = fresh, tt, ot, ts
                return "reload"
            return None

        chosen = interactive_select(
            title_text="",
            items=model_rows,
            render_item=render_item,
            header_lines=get_header(model_rows),
            footer_lines=[
                _ansi_wrap(
                    "  Up/Down to browse, S to cycle sort (Today/Overall/Name), R to refresh, Esc/Q/Enter to go back.",
                    "90",
                )
            ],
            instructions="",
            on_key=handle_key,
        )
        if isinstance(chosen, dict) and chosen.get("_reload"):
            continue
        return cur_sort


def show_usage_interactive(filter_account: str = "", active_account: str = "") -> None:
    """Interactive /usage viewer matching the /mm and /tool window style."""
    if not (sys.stdout.isatty() and sys.stdin.isatty()):
        print_account_usage_overview(filter_account, active_account=active_account)
        return

    sort_mode = "today"
    sort_labels = {"today": "Today", "overall": "Overall", "name": "Name"}
    bar_w = 12

    data = load_account_usage()
    rows, grand_today, grand_overall, today_str = _build_usage_account_rows(
        data, filter_account=filter_account, sort_mode=sort_mode
    )
    if not rows:
        if filter_account:
            warn(f"No usage found matching account '{filter_account}'.")
        else:
            warn("No per-account model usage recorded yet. Make a request via CLI or --proxy first.")
        return

    # If user explicitly filtered to a single account, open its detail view right away.
    non_all = [r for r in rows if not r.get("is_all")]
    if filter_account and len(non_all) == 1:
        _show_usage_account_detail(non_all[0]["name"], filter_account=filter_account, sort_mode=sort_mode)
        return

    while True:
        data = load_account_usage()
        rows, grand_today, grand_overall, today_str = _build_usage_account_rows(
            data, filter_account=filter_account, sort_mode=sort_mode
        )
        if not rows:
            warn("No per-account model usage recorded yet.")
            return

        non_all_rows = [r for r in rows if not r.get("is_all")]
        name_w = min(max(max((len(r["name"]) for r in rows), default=10), 12), 20)
        top_w = min(max(max((len(r["top_model"]) for r in rows), default=10), 12), 24)
        updated_at = str(data.get("updated_at") or "").replace("T", " ")

        metric_key = "overall_total" if sort_mode == "overall" else "today_total"
        max_bar_val = max((int(r[metric_key]) for r in non_all_rows), default=0) or max(
            (int(r["overall_total"]) for r in non_all_rows), default=1
        )

        reset_info = _get_quota_reset_info()
        updated_short = updated_at.split(" ", 1)[1] if " " in updated_at else updated_at
        filter_badge = f"  {_ansi_wrap('Filter:', '1;36')} {filter_account}" if filter_account else ""
        updated_badge = f" | Upd {updated_short}" if updated_short else ""
        summary_line = (
            f"  {_ansi_wrap('Usage', '1;36')}  "
            f"{_ansi_wrap('Today:', '1;36')} {grand_today}  "
            f"{_ansi_wrap('All:', '1;36')} {grand_overall}  "
            f"{_ansi_wrap('Accts:', '1;36')} {len(non_all_rows)}  "
            f"{_ansi_wrap('Day:', '1;36')} {today_str} ({reset_info['tz_label']})  "
            f"{_ansi_wrap('Sort:', '1;36')} {sort_labels.get(sort_mode, 'Today')}"
            f"{filter_badge}"
        )
        reset_line = _ansi_wrap(
            f"  Reset: {reset_info['reset_bdt']} ({reset_info['tz_label']}) in {reset_info['countdown']}"
            f" | PDT 1 PM / PST 2 PM{updated_badge}",
            "90",
        )

        h_idx = _ansi_wrap(f"{'#':>2}", "1;36")
        h_acc = _ansi_wrap(f"{'Account':<{name_w}}", "1;36")
        h_tod = _ansi_wrap(f"{'Today':>5}", "1;36")
        h_all = _ansi_wrap(f"{'Overall':>7}", "1;36")
        h_top = _ansi_wrap(f"{'Top Model':<{top_w}}", "1;36")
        h_bar = _ansi_wrap(f"{'Bar':<{bar_w}}", "1;36")
        h_cur = _ansi_wrap("Cur", "1;36")
        header_lines = [
            summary_line,
            reset_line,
            "",
            f"  {h_idx}  {h_acc}  {h_tod}  {h_all}  {h_top}  {h_bar}  {h_cur}",
        ]

        def render_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
            acc = str(item["name"])
            ell = "…" if _stdout_supports_utf8() else "..."
            if len(acc) > name_w:
                acc = acc[: name_w - len(ell)] + ell
            top_m = str(item["top_model"])
            if len(top_m) > top_w:
                top_m = top_m[: top_w - len(ell)] + ell
            t_cnt = int(item["today_total"])
            o_cnt = int(item["overall_total"])
            is_all = bool(item.get("is_all"))
            is_active = (not is_all) and bool(active_account) and item["name"].lower() == active_account.lower()
            cur = "*" if is_active else " "
            if is_all:
                bar = ("─" if _stdout_supports_utf8() else "-") * bar_w
            else:
                bar_val = int(item[metric_key]) if (sort_mode == "overall" or grand_today > 0) else o_cnt
                bar = _usage_bar(bar_val, max_bar_val, width=bar_w)
            marker = ">" if selected else " "
            row_str = (
                f"{marker} {index + 1:>2}  "
                f"{acc:<{name_w}}  "
                f"{t_cnt:>5}  "
                f"{o_cnt:>7}  "
                f"{top_m:<{top_w}}  "
                f"{bar}  "
                f"{cur}"
            )
            if selected:
                return _ansi_wrap(row_str, "48;5;24;97")
            if is_all:
                return _ansi_wrap(row_str, "1;36")
            if is_active:
                return _ansi_wrap(row_str, "32")
            if t_cnt == 0:
                return _ansi_wrap(row_str, "2")
            return row_str

        def render_footer(current: Dict[str, Any]) -> List[str]:
            today_map = current.get("today_map") or {}
            models_map = current.get("models_map") or {}
            m_list = sorted(
                set(models_map.keys()) | set(today_map.keys()),
                key=lambda m: (-int(today_map.get(m, 0)), -int(models_map.get(m, 0)), m.lower()),
            )
            acc_label = str(current["name"])
            rule = ("─" if _stdout_supports_utf8() else "-") * 78
            preview_lines = [
                _ansi_wrap("  " + rule, "90"),
                f"  {_ansi_wrap(acc_label, '1;36')}  "
                f"(Today: {current['today_total']}  |  Overall: {current['overall_total']}  |  Models: {len(m_list)})",
            ]
            if not m_list:
                preview_lines.append("    (no models)")
            else:
                preview = m_list[:4]
                mw = max(len(m) for m in preview)
                m_max = max(
                    (int(today_map.get(m, 0)) if current["today_total"] > 0 else int(models_map.get(m, 0)) for m in preview),
                    default=1,
                )
                for m in preview:
                    tc = int(today_map.get(m, 0))
                    oc = int(models_map.get(m, 0))
                    bv = tc if current["today_total"] > 0 else oc
                    mb = _usage_bar(bv, m_max, width=10)
                    preview_lines.append(f"    {m:<{mw}}   today: {tc:>4}   overall: {oc:>5}   {mb}")
                if len(m_list) > 4:
                    preview_lines.append(_ansi_wrap(f"    ... +{len(m_list) - 4} more (press Enter to view all)", "90"))
            preview_lines.append(
                _ansi_wrap(
                    "  Up/Down to browse, Enter for full breakdown, S to cycle sort (Today/Overall/Name), R to refresh, Esc/Q to close.",
                    "90",
                )
            )
            return preview_lines

        def handle_key(key: str, items: List[Dict[str, Any]], index: int) -> Optional[str]:
            nonlocal sort_mode
            kl = key.lower()
            if kl == "r":
                return "reload"
            if kl == "s":
                order = ("today", "overall", "name")
                sort_mode = order[(order.index(sort_mode) + 1) % len(order)]
                return "reload"
            return None

        chosen = interactive_select(
            title_text="",
            items=rows,
            render_item=render_item,
            header_lines=header_lines,
            dynamic_footer=render_footer,
            instructions="",
            on_key=handle_key,
        )
        if chosen is None:
            break
        if chosen.get("_reload"):
            continue
        sort_mode = _show_usage_account_detail(
            chosen["name"],
            filter_account=filter_account,
            is_all=bool(chosen.get("is_all")),
            sort_mode=sort_mode,
        )


def print_account_usage_overview(filter_account: str = "", active_account: str = "") -> None:
    """Print per-account today & overall model usage overview."""
    data = load_account_usage()
    accounts_map = data.get("accounts") or {}
    if not accounts_map:
        warn("No per-account model usage recorded yet. Make a request via CLI or --proxy first.")
        return
    today_str = _today_iso_date()
    filt = filter_account.strip().lower()
    matched = [
        (name, entry)
        for name, entry in sorted(accounts_map.items(), key=lambda kv: kv[0].lower())
        if not filt or filt in name.lower()
    ]
    if not matched:
        warn(f"No usage found matching account '{filter_account}'.")
        return

    reset_info = _get_quota_reset_info()
    print()
    title(f"Model Usage Per Account (Quota Day: {today_str} {reset_info['tz_label']})")
    print(
        f"Reset schedule: daily {reset_info['reset_bdt']} (midnight {reset_info['tz_label']}) "
        f"| next in {reset_info['countdown']} (PDT: 1:00 PM BDT / PST: 2:00 PM BDT)"
    )
    for acc_name, entry in matched:
        if not isinstance(entry, dict):
            continue
        models_map = entry.get("models") if isinstance(entry.get("models"), dict) else {}
        today_map = entry.get("today") if (entry.get("today_date") == today_str and isinstance(entry.get("today"), dict)) else {}
        today_total = sum(int(v or 0) for v in today_map.values())
        overall_total = sum(int(v or 0) for v in models_map.values())
        active_tag = " [active]" if active_account and acc_name.lower() == active_account.lower() else ""
        print(f"\nAccount: {acc_name}{active_tag}  (Today: {today_total} | Overall: {overall_total})")
        all_models = sorted(
            set(models_map.keys()) | set(today_map.keys()),
            key=lambda m: (-(int(today_map.get(m, 0) or 0)), -(int(models_map.get(m, 0) or 0)), m.lower()),
        )
        if not all_models:
            print("  (no models)")
            continue
        name_w = max(len(m) for m in all_models)
        for m in all_models:
            t_cnt = int(today_map.get(m, 0) or 0)
            o_cnt = int(models_map.get(m, 0) or 0)
            print(f"  {m:<{name_w}}   today: {t_cnt:<4}  overall: {o_cnt}")
    print()


def record_proxy_model_usage(model_name_value: str, amount: int = 1) -> None:
    """Thread-safely increment model_usage_counts in model_prefs.json."""
    if not model_name_value or amount <= 0:
        return
    with _MODEL_PREFS_LOCK:
        try:
            data: Dict[str, Any] = {}
            if MODEL_PREFS_FILE.exists():
                raw = json.loads(MODEL_PREFS_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    data = raw
            usage = data.get("model_usage_counts")
            if not isinstance(usage, dict):
                usage = {}
            key = str(model_name_value)
            usage[key] = int(usage.get(key, 0) or 0) + amount
            data["model_usage_counts"] = dict(sorted((str(k), int(v)) for k, v in usage.items()))
            tmp_path = MODEL_PREFS_FILE.with_suffix(MODEL_PREFS_FILE.suffix + ".tmp")
            tmp_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp_path, MODEL_PREFS_FILE)
        except Exception as exc:
            proxy_log(f"event=usage_update_error reason={str(exc)[:120]}", model=model_name_value)


def record_proxy_failover_use(account_name: str, amount: int = 1) -> None:
    """Thread-safely increment api_accounts[account_name].failover_uses in model_prefs.json."""
    if not account_name or amount <= 0:
        return
    with _MODEL_PREFS_LOCK:
        try:
            data: Dict[str, Any] = {}
            if MODEL_PREFS_FILE.exists():
                raw = json.loads(MODEL_PREFS_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    data = raw
            api_accounts = data.get("api_accounts")
            if not isinstance(api_accounts, dict):
                api_accounts = {}
            entry = api_accounts.get(account_name)
            if not isinstance(entry, dict):
                entry = {}
            entry["failover_uses"] = max(0, int(entry.get("failover_uses", 0) or 0)) + amount
            api_accounts[account_name] = entry
            data["api_accounts"] = api_accounts
            tmp_path = MODEL_PREFS_FILE.with_suffix(MODEL_PREFS_FILE.suffix + ".tmp")
            tmp_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp_path, MODEL_PREFS_FILE)
        except Exception as exc:
            proxy_log(f"event=failover_update_error reason={str(exc)[:120]}", account=account_name)


class GeminiFailoverRouter:
    """Thread-safe router backed by this CLI's encrypted API accounts."""

    RETRYABLE_MARKERS = (
        "quota", "429", "rate limit", "too many requests", "resource exhausted",
        "resource has been exhausted", "limit exceeded", "exceeded your current quota",
        "high demand", "503", "service unavailable", "overloaded", "temporarily unavailable",
    )

    def __init__(self, accounts: Dict[str, str]) -> None:
        self.accounts = dict(sorted(accounts.items(), key=lambda item: item[0].lower()))
        if not self.accounts:
            raise RuntimeError("No saved Gemini API accounts were found.")
        self.names = list(self.accounts)
        self.index = 0
        self.lock = Lock()

    @classmethod
    def is_retryable(cls, message: str) -> bool:
        lowered = message.lower()
        return any(marker in lowered for marker in cls.RETRYABLE_MARKERS)

    def generate(self, model: str, payload: Dict[str, Any]) -> Tuple[Dict[str, Any], str]:
        with self.lock:
            start = self.index
            ordered = self.names[start:] + self.names[:start]

        last_error: Optional[GeminiUpstreamError] = None
        for offset, name in enumerate(ordered):
            if offset:
                proxy_log(f"event=failover from={ordered[offset - 1]} to={name} mode=json", account=name, model=model)
            else:
                proxy_log("event=attempt mode=json", account=name, model=model)
            client = GeminiClient(self.accounts[name], model)
            try:
                response = client.generate_raw(payload, model=model)
                with self.lock:
                    self.index = self.names.index(name)
                record_proxy_model_usage(model)
                record_account_model_usage(name, model)
                if offset:
                    record_proxy_failover_use(name)
                proxy_log("event=success mode=json", account=name, model=model)
                return response, name
            except GeminiUpstreamError as exc:
                last_error = exc
                proxy_log(f"event=upstream_error status={exc.status} reason={str(exc)[:160]}", account=name, model=model)
                if not self.is_retryable(str(exc)) or offset == len(ordered) - 1:
                    raise

        if last_error is not None:
            raise last_error
        raise RuntimeError("No Gemini account was available.")

    def open_stream(self, model: str, payload: Dict[str, Any]):
        with self.lock:
            start = self.index
            ordered = self.names[start:] + self.names[:start]

        for offset, name in enumerate(ordered):
            if offset:
                proxy_log(f"event=failover from={ordered[offset - 1]} to={name} mode=stream", account=name, model=model)
            else:
                proxy_log("event=attempt mode=stream", account=name, model=model)
            client = GeminiClient(self.accounts[name], model)
            try:
                response = client.open_stream(payload, model=model)
                with self.lock:
                    self.index = self.names.index(name)
                record_proxy_model_usage(model)
                record_account_model_usage(name, model)
                if offset:
                    record_proxy_failover_use(name)
                proxy_log("event=success mode=stream", account=name, model=model)
                return response, name
            except GeminiUpstreamError as exc:
                proxy_log(f"event=upstream_error status={exc.status} reason={str(exc)[:160]}", account=name, model=model)
                if not self.is_retryable(str(exc)) or offset == len(ordered) - 1:
                    raise
        raise RuntimeError("No Gemini account was available.")


def _extract_gemini_payload_prompt(payload: Dict[str, Any]) -> Tuple[Optional[str], str]:
    """Extract (system_instruction, user_prompt) from a Gemini generateContent JSON payload."""
    system_parts: List[str] = []
    sys_obj = payload.get("systemInstruction")
    if isinstance(sys_obj, dict):
        for part in sys_obj.get("parts", []) or []:
            if isinstance(part, dict) and isinstance(part.get("text"), str) and part["text"].strip():
                system_parts.append(part["text"].strip())
    system_instruction = "\n\n".join(system_parts) if system_parts else None

    transcript_lines: List[str] = []
    contents = payload.get("contents")
    if isinstance(contents, list):
        for item in contents:
            if not isinstance(item, dict):
                continue
            role = str(item.get("role") or "user").strip().lower()
            parts_text: List[str] = []
            for part in item.get("parts", []) or []:
                if isinstance(part, dict) and isinstance(part.get("text"), str) and part["text"]:
                    parts_text.append(part["text"])
            if not parts_text:
                continue
            joined = "\n".join(parts_text)
            if len(contents) == 1 and role == "user":
                transcript_lines.append(joined)
            else:
                label = "ASSISTANT" if role in {"model", "assistant"} else "USER"
                transcript_lines.append(f"[{label}]\n{joined}")
    prompt_text = "\n\n".join(transcript_lines).strip()
    return system_instruction, prompt_text


def _run_codex_proxy_request(model_name: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Run an ephemeral Codex turn and wrap it as a Gemini generateContent response.

    Optional `_codex_cwd` (and `_codex_sandbox` in {'read-only', 'workspace-write'})
    in the payload allows trusted local callers such as Terminal_TUI to run Codex
    in a specific workspace directory. Defaults to a temp folder with read-only sandbox.
    """
    import tempfile

    system_instruction, prompt_text = _extract_gemini_payload_prompt(payload)
    if not prompt_text:
        raise ValueError("Request payload did not contain any prompt text.")

    req_cwd = str(payload.get("_codex_cwd") or "").strip()
    req_sandbox = str(payload.get("_codex_sandbox") or "read-only").strip().lower()
    if req_sandbox not in {"read-only", "workspace-write"}:
        req_sandbox = "read-only"

    proxy_log(f"event=attempt mode=codex sandbox={req_sandbox}", account="codex-cli", model=model_name)
    client = CodexExecClient()
    if req_cwd and Path(req_cwd).is_dir():
        result = client.run_turn(
            model=model_name,
            prompt=prompt_text,
            cwd=Path(req_cwd).resolve(),
            system_instruction=system_instruction,
            enable_mcp=False,
            no_memory=True,
            raw_output=True,
            sandbox_mode=req_sandbox,
            ephemeral=True,
        )
    else:
        with tempfile.TemporaryDirectory(prefix="codex_proxy_") as tmp_dir:
            result = client.run_turn(
                model=model_name,
                prompt=prompt_text,
                cwd=Path(tmp_dir),
                system_instruction=system_instruction,
                enable_mcp=False,
                no_memory=True,
                raw_output=True,
                sandbox_mode="read-only",
                ephemeral=True,
            )
    reply_text = str(result.get("text") or "")
    record_proxy_model_usage(model_name)
    record_account_model_usage("codex-cli", model_name)
    proxy_log("event=success mode=codex", account="codex-cli", model=model_name)
    return {
        "candidates": [
            {
                "content": {
                    "role": "model",
                    "parts": [{"text": reply_text}],
                },
                "finishReason": "STOP",
            }
        ],
        "modelVersion": model_name,
    }


def load_working_models() -> List[Dict[str, Any]]:
    """Read working_models.json written by /test (returns [] if missing/invalid)."""
    if not WORKING_MODELS_FILE.exists():
        return []
    try:
        raw = json.loads(WORKING_MODELS_FILE.read_text(encoding="utf-8"))
        items = raw.get("models", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for item in items:
            if not isinstance(item, dict):
                continue
            slug = str(item.get("id") or item.get("name") or "").strip().removeprefix("models/")
            if not slug or slug in seen:
                continue
            seen.add(slug)
            is_codex = is_codex_model(slug)
            out.append({
                "id": slug,
                "name": f"models/{slug}",
                "displayName": str(item.get("displayName") or (f"{strip_codex_model_prefix(slug)} (Codex)" if is_codex else slug)),
                "supportedGenerationMethods": ["generateContent"],
                "provider": str(item.get("provider") or ("codex" if is_codex else "gemini")).lower(),
                "uses": int(item.get("uses") or 0),
            })
        return out
    except Exception:
        return []


def write_working_models(
    passed_models: List[Dict[str, Any]],
    model_usage_counts: Dict[str, int],
) -> str:
    """Write working_models.json with passing Gemini models from /test plus discovered codex:* models."""
    try:
        entries: List[Dict[str, Any]] = []
        seen: set[str] = set()
        for m in passed_models:
            slug = model_name(m).strip().removeprefix("models/")
            if not slug or is_codex_model(slug) or slug in seen:
                continue
            seen.add(slug)
            entries.append({
                "id": slug,
                "displayName": str(m.get("displayName") or slug),
                "provider": "gemini",
                "uses": int(model_usage_counts.get(slug, 0) or 0),
            })
        for m in list_codex_models():
            slug = str(m.get("name") or "").strip().removeprefix("models/")
            if not slug or slug in seen:
                continue
            seen.add(slug)
            entries.append({
                "id": slug,
                "displayName": str(m.get("displayName") or f"{strip_codex_model_prefix(slug)} (Codex)"),
                "provider": "codex",
                "uses": int(model_usage_counts.get(slug, 0) or 0),
            })
        entries.sort(key=lambda item: (-int(item.get("uses") or 0), str(item.get("id") or "").lower()))
        payload = {
            "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "models": entries,
        }
        tmp_path = WORKING_MODELS_FILE.with_suffix(WORKING_MODELS_FILE.suffix + ".tmp")
        tmp_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp_path, WORKING_MODELS_FILE)
        return f"Updated {WORKING_MODELS_FILE.name} with {len(entries)} working model(s)."
    except Exception as exc:
        return f"Could not write {WORKING_MODELS_FILE.name}: {exc}"


class GeminiProxyHandler(BaseHTTPRequestHandler):
    router: GeminiFailoverRouter
    proxy_key: str

    def log_message(self, format: str, *args: Any) -> None:
        raw = (format % args).strip()
        ts_col = _stderr_ansi_wrap(dt.datetime.now().strftime("%H:%M:%S"), "90")
        m = re.match(r'^"(\S+)\s+(\S+)\s+HTTP/[^"]+"\s+(\d{3})\s+.*$', raw)
        if m:
            method, path, status = m.group(1), m.group(2), m.group(3)
            if status.startswith("2"):
                st_col = _stderr_ansi_wrap(status, "1;32")
            elif status.startswith("4"):
                st_col = _stderr_ansi_wrap(status, "1;33")
            elif status.startswith("5"):
                st_col = _stderr_ansi_wrap(status, "1;31")
            else:
                st_col = _stderr_ansi_wrap(status, "97")
            badge = _stderr_ansi_wrap(f"{'HTTP':<5}", "90")
            meth_col = _stderr_ansi_wrap(f"{method:<4}", "36")
            # Strip noisy ?key=... if ever present and shorten query for readability
            safe_path = re.sub(r"([?&]key=)[^&]+", r"\1***", path)
            path_col = _stderr_ansi_wrap(safe_path, "90")
            _write_proxy_line(f"{ts_col}  {badge}  {st_col}  {meth_col}  {path_col}")
            return
        badge = _stderr_ansi_wrap(f"{'HTTP':<5}", "90")
        _write_proxy_line(f"{ts_col}  {badge}  {_stderr_ansi_wrap(raw, '90')}")

    def _send_json(self, status: int, body: Dict[str, Any], model: Optional[str] = None) -> None:
        encoded = json.dumps(body).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            proxy_log("event=client_disconnected", model=model)
            self.close_connection = True

    def _check_auth(self, parsed: urllib.parse.ParseResult) -> bool:
        query = urllib.parse.parse_qs(parsed.query)
        supplied_key = query.get("key", [""])[0] or self.headers.get("x-goog-api-key", "")
        if supplied_key != self.proxy_key:
            self._send_json(401, {"error": {"message": "Invalid local proxy key", "status": "UNAUTHENTICATED"}})
            return False
        return True

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not self._check_auth(parsed):
            return
        if not re.fullmatch(r"/v1(?:beta)?/models/?", parsed.path):
            self._send_json(404, {"error": {"message": "Unsupported Gemini proxy path"}})
            return

        models: List[Dict[str, Any]] = []
        seen: set[str] = set()

        # 1. Primary source: working_models.json written by /test
        for item in load_working_models():
            slug = str(item.get("id") or "").strip()
            if not slug or slug in seen:
                continue
            seen.add(slug)
            models.append({
                "name": f"models/{slug}",
                "displayName": str(item.get("displayName") or slug),
                "supportedGenerationMethods": ["generateContent"],
                "provider": str(item.get("provider") or "gemini"),
            })

        # 2. Fallback if working_models.json does not exist yet: model_usage_counts minus hidden_models
        if not models:
            try:
                prefs = load_model_prefs()
                usage_counts = prefs.get("model_usage_counts") or {}
                hidden = {
                    str(m).strip().removeprefix("models/")
                    for m in (prefs.get("hidden_models") or [])
                    if str(m).strip()
                }
                if isinstance(usage_counts, dict):
                    sorted_usage = sorted(
                        usage_counts.items(),
                        key=lambda kv: (-(int(kv[1] or 0)), str(kv[0]).lower()),
                    )
                    for key, _count in sorted_usage:
                        slug = str(key).strip().removeprefix("models/")
                        if not slug or slug in seen or slug in hidden:
                            continue
                        seen.add(slug)
                        is_codex = is_codex_model(slug)
                        models.append({
                            "name": f"models/{slug}",
                            "displayName": f"{strip_codex_model_prefix(slug)} (Codex)" if is_codex else slug,
                            "supportedGenerationMethods": ["generateContent"],
                            "provider": "codex" if is_codex else "gemini",
                        })
            except Exception as exc:
                proxy_log(f"event=list_models_error reason={str(exc)[:120]}")

        # 2. Also append any newly discovered Codex CLI models not yet in model_usage_counts
        try:
            for m in list_codex_models():
                raw_name = str(m.get("name") or "").strip()
                slug = raw_name.removeprefix("models/")
                if not slug or slug in seen:
                    continue
                seen.add(slug)
                models.append({
                    "name": f"models/{slug}",
                    "displayName": str(m.get("displayName") or slug),
                    "supportedGenerationMethods": ["generateContent"],
                    "provider": "codex",
                })
        except Exception as exc:
            proxy_log(f"event=list_codex_models_error reason={str(exc)[:120]}")

        self._send_json(200, {"models": models})

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if not self._check_auth(parsed):
            return

        match = re.fullmatch(r"/v1(?:beta)?/models/([^/:]+):(generateContent|streamGenerateContent)", parsed.path)
        if not match:
            self._send_json(404, {"error": {"message": "Unsupported Gemini proxy path"}})
            return

        headers_sent = False
        model_name: Optional[str] = None
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 20 * 1024 * 1024:
                raise ValueError("Request body must be between 1 byte and 20 MB.")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("Request body must be a JSON object.")
            model_name, action = urllib.parse.unquote(match.group(1)).strip(), match.group(2)
            if is_codex_model(model_name):
                response = _run_codex_proxy_request(model_name, payload)
                if action == "streamGenerateContent":
                    sse = f"data: {json.dumps(response, ensure_ascii=False)}\n\n".encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    headers_sent = True
                    self.close_connection = True
                    self.wfile.write(sse)
                    self.wfile.flush()
                    return
                self._send_json(200, response)
                return

            if action == "streamGenerateContent":
                upstream, _account = self.router.open_stream(model_name, payload)
                content_type = upstream.headers.get("Content-Type", "text/event-stream")
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.end_headers()
                headers_sent = True
                self.close_connection = True
                try:
                    while True:
                        chunk = upstream.read(8192)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
                finally:
                    upstream.close()
                return

            response, _account = self.router.generate(model_name, payload)
            self._send_json(200, response)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            proxy_log("event=client_disconnected", model=model_name)
            self.close_connection = True
        except GeminiUpstreamError as exc:
            if not headers_sent:
                self._send_json(exc.status, exc.body, model=model_name)
        except ValueError as exc:
            if not headers_sent:
                self._send_json(400, {"error": {"message": str(exc), "status": "INVALID_ARGUMENT"}}, model=model_name)
        except Exception as exc:
            if not headers_sent:
                self._send_json(500, {"error": {"message": str(exc), "status": "INTERNAL"}}, model=model_name)
            else:
                proxy_log(f"event=stream_error reason={str(exc)[:120]}", model=model_name)
                self.close_connection = True


def run_gemini_proxy(host: str, port: int, proxy_key: str, password: Optional[str]) -> int:
    if not proxy_key:
        print("Proxy key is required. Pass --proxy-key or set GEMINI_PROXY_KEY.", file=sys.stderr)
        return 2
    try:
        stored = load_api_accounts(password=password)
        router = GeminiFailoverRouter(dict(stored.get("accounts", {})))
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    handler = type("ConfiguredGeminiProxyHandler", (GeminiProxyHandler,), {})
    handler.router = router
    handler.proxy_key = proxy_key
    try:
        server = ThreadingHTTPServer((host, port), handler)
    except OSError as exc:
        print(f"Could not start Gemini proxy on {host}:{port}: {exc}", file=sys.stderr)
        return 1

    utf8 = _stdout_supports_utf8()
    tl, tr, bl, br, hz, vt = ("╭", "╮", "╰", "╯", "─", "│") if utf8 else ("+", "+", "+", "+", "-", "|")
    url = f"http://{host}:{port}"
    acc_list = ", ".join(router.names)
    box_rows = [
        ("Title", "Gemini Failover Proxy"),
        ("URL", url),
        ("Accounts", f"{len(router.names)} loaded  [{acc_list}]"),
        ("Legend", "TRY attempt  |  SWAP failover  |  OK success  |  ERR upstream  |  HTTP response"),
        ("Stop", "Press Ctrl+C"),
    ]
    inner_w = max(
        60,
        len(box_rows[0][1]) + 4,
        *(len(f"  {k:<9} {v}  ") for k, v in box_rows[1:]),
    )
    print(_ansi_wrap(f"{tl}{hz * inner_w}{tr}", "36"))
    title_pad = inner_w - 2 - len(box_rows[0][1])
    print(f"{_ansi_wrap(vt, '36')}  {_ansi_wrap(box_rows[0][1], '1;36')}{' ' * title_pad}{_ansi_wrap(vt, '36')}")
    print(_ansi_wrap(f"{vt}{' ' * inner_w}{vt}", "36"))
    for label, value in box_rows[1:]:
        raw_len = 2 + 9 + 1 + len(value)
        pad = max(0, inner_w - raw_len)
        label_col = _ansi_wrap(f"{label:<9}", "1;90")
        if label == "URL":
            val_col = _ansi_wrap(value, "1;97")
        elif label == "Accounts":
            val_col = _ansi_wrap(value, "32")
        elif label == "Legend":
            val_col = _ansi_wrap(value, "90")
        else:
            val_col = _ansi_wrap(value, "90")
        print(f"{_ansi_wrap(vt, '36')}  {label_col} {val_col}{' ' * pad}{_ansi_wrap(vt, '36')}")
    print(_ansi_wrap(f"{bl}{hz * inner_w}{br}", "36"))
    print()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Gemini failover proxy.")
    finally:
        server.server_close()
    return 0


def normalize_text(text: str) -> str:
    text = text.replace("\r\n", "\n").strip()
    return text


def _style_text(text: str, code: str) -> str:
    if not sys.stdout.isatty():
        return text
    return f"\033[{code}m{text}\033[0m"


def _render_inline_markdown(text: str) -> str:
    if not text:
        return text

    def replace_link(match: re.Match[str]) -> str:
        label = match.group(1)
        url = match.group(2)
        if sys.stdout.isatty():
            return f"{_style_text(label, '4;36')} ({url})"
        return f"{label} ({url})"

    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", replace_link, text)
    # Handle bold tags robustly, stripping leftover dangling asterisks if markdown is malformed
    # Match bold and italic cleanly, handling single or double asterisks robustly
    text = re.sub(r"\*\*(.+?)\*\*", lambda m: _style_text(m.group(1), "1"), text)
    text = re.sub(r"__(.+?)__", lambda m: _style_text(m.group(1), "1"), text)
    text = re.sub(r"\*(?!\s)(.+?)(?<!\s)\*", lambda m: _style_text(m.group(1), "3"), text)
    text = re.sub(r"_(?!\s)(.+?)(?<!\s)_", lambda m: _style_text(m.group(1), "3"), text)
    text = re.sub(r"`([^`]+)`", lambda m: _style_text(m.group(1), "38;5;214"), text)
    # Remove any remaining stray single or double asterisks that didn't form a closed pair
    text = re.sub(r"(?<!\w)\*{1,2}|\*{1,2}(?!\w)", "", text)
    return text


def _wrap_visible(text: str, max_width: int) -> List[str]:
    """Wraps text containing ANSI codes into multiple lines based on visible width."""
    max_width = max(1, max_width)
    if _visible_len(text) <= max_width:
        return [text]

    ansi_pattern = re.compile(r'(\x1b\[[0-9;?]*[a-zA-Z])')
    parts = ansi_pattern.split(text)

    items = []
    for i, part in enumerate(parts):
        if not part:
            continue
        if i % 2 == 1:
            items.append((part, True))
        else:
            for char in part:
                if char in ('\ufe0f', '\ufe0e'):
                    continue
                items.append((char, False))

    words = []
    current_word = []

    for item in items:
        content, is_ansi = item
        if not is_ansi and content == ' ':
            if current_word:
                words.append(current_word)
                current_word = []
            words.append([(content, False)])
        else:
            current_word.append(item)
    if current_word:
        words.append(current_word)

    def word_vis_len(w):
        return sum(_char_width(c) for c, is_ansi in w if not is_ansi)

    split_words = []
    for w in words:
        v_len = word_vis_len(w)
        if v_len <= max_width or (len(w) == 1 and not w[0][1] and w[0][0] == ' '):
            split_words.append(w)
        else:
            chunk = []
            chunk_vis = 0
            for item in w:
                c, is_ansi = item
                if is_ansi:
                    chunk.append(item)
                else:
                    cw = _char_width(c)
                    if chunk_vis + cw > max_width and chunk:
                        split_words.append(chunk)
                        chunk = []
                        chunk_vis = 0
                    chunk.append(item)
                    chunk_vis += cw
            if chunk:
                split_words.append(chunk)

    lines = []
    cur_line_items = []
    cur_line_vis = 0
    active_ansi = []

    for w in split_words:
        w_vis = word_vis_len(w)
        is_space = (len(w) == 1 and not w[0][1] and w[0][0] == ' ')

        if is_space:
            if cur_line_vis > 0 and cur_line_vis + 1 <= max_width:
                cur_line_items.extend(w)
                cur_line_vis += 1
            continue

        if cur_line_vis > 0 and cur_line_vis + w_vis > max_width:
            line_str = "".join(c for c, _ in cur_line_items)
            if active_ansi:
                line_str += "\033[0m"
            lines.append(line_str)

            cur_line_items = []
            if active_ansi:
                for code in active_ansi:
                    cur_line_items.append((code, True))
            cur_line_vis = 0

        for c, is_ansi in w:
            cur_line_items.append((c, is_ansi))
            if is_ansi:
                if c in ("\033[0m", "\x1b[0m", "\x1b[m"):
                    active_ansi.clear()
                else:
                    active_ansi.append(c)
            else:
                cur_line_vis += _char_width(c)

    if cur_line_items:
        line_str = "".join(c for c, _ in cur_line_items)
        if active_ansi:
            line_str += "\033[0m"
        lines.append(line_str)

    return lines if lines else [text]

def render_markdown_text(text: str) -> str:
    lines: List[str] = []
    in_code_block = False
    raw_lines = text.splitlines()
    idx = 0
    
    # Get terminal width for intelligent table wrapping
    try:
        term_width = os.get_terminal_size().columns
    except Exception:
        term_width = 100

    while idx < len(raw_lines):
        line = raw_lines[idx]
        stripped_line = line.strip()
        
        # 1. Code Block Handling
        fence = re.match(r"^\s*```(\w+)?\s*$", line)
        if fence:
            in_code_block = not in_code_block
            lines.append(_style_text(line, "90"))
            idx += 1
            continue
        if in_code_block:
            lines.append(f"  {line}")
            idx += 1
            continue

        # 2. Table Handling
        if not in_code_block and "|" in stripped_line:
            table_rows = []
            while idx < len(raw_lines) and "|" in raw_lines[idx]:
                table_rows.append(raw_lines[idx])
                idx += 1
            
            if len(table_rows) >= 2:
                # Parse
                grid = []
                for row in table_rows:
                    row_content = row.strip()
                    if row_content.startswith("|"): row_content = row_content[1:]
                    if row_content.endswith("|"): row_content = row_content[:-1]
                    row_content = row_content.replace(r"\|", "\x00PIPE\x00")
                    cells = [c.strip().replace("\x00PIPE\x00", "|") for c in row_content.split("|")]
                    is_sep = all(set(c.replace(" ", "")) <= {"-", ":"} and "-" in c for c in cells) if cells else False
                    rendered = [_render_inline_markdown(c) for c in cells] if not is_sep else []
                    grid.append({"rendered": rendered, "is_sep": is_sep})
                
                non_sep_rows = [r for r in grid if not r["is_sep"]]
                col_count = max((len(r["rendered"]) for r in non_sep_rows), default=0)

                if col_count > 0:
                    # Calculate basic widths
                    col_widths = [0] * col_count
                    for row in grid:
                        if row["is_sep"]: continue
                        for c_idx, cell in enumerate(row["rendered"]):
                            if c_idx < col_count:
                                col_widths[c_idx] = max(col_widths[c_idx], _visible_len(cell))
                    
                    col_widths = [max(1, w) for w in col_widths]

                    # Constrain width if table exceeds terminal
                    total_w = sum(col_widths) + (col_count * 3) + 1
                    if total_w > term_width:
                        avail_w = max(col_count * 4, term_width - (col_count * 3 + 1))
                        min_w = max(4, avail_w // (col_count * 2))
                        curr_sum = sum(col_widths)
                        if curr_sum > 0:
                            col_widths = [
                                max(min_w, int(w * avail_w / curr_sum))
                                for w in col_widths
                            ]
                        while sum(col_widths) > avail_w:
                            max_idx = max(range(col_count), key=lambda i: col_widths[i])
                            if col_widths[max_idx] <= min_w:
                                break
                            col_widths[max_idx] -= 1

                    border_color = "36"
                    def get_sep_line(left, mid, right):
                        return _style_text(left + mid.join("─" * (w + 2) for w in col_widths) + right, border_color)

                    lines.append(get_sep_line("┌", "┬", "┐"))
                    v_bar = _style_text("│", border_color)

                    for r_idx, row in enumerate(grid):
                        if row["is_sep"]:
                            lines.append(get_sep_line("├", "┼", "┤"))
                            continue
                        
                        # Multi-line cell wrapping (handles <br> and \n)
                        wrapped_cells = []
                        for c_idx in range(col_count):
                            content = row["rendered"][c_idx] if c_idx < len(row["rendered"]) else ""
                            content = re.sub(r'<br\s*/?>', '\n', content, flags=re.IGNORECASE)
                            cell_lines = []
                            for paragraph in content.split('\n'):
                                cell_lines.extend(_wrap_visible(paragraph, col_widths[c_idx]))
                            wrapped_cells.append(cell_lines if cell_lines else [""])
                        
                        row_height = max((len(c) for c in wrapped_cells), default=1)
                        
                        # Render all lines of this row
                        for sub_idx in range(row_height):
                            line_parts = []
                            for c_idx in range(col_count):
                                cell_lines = wrapped_cells[c_idx]
                                cell_line = cell_lines[sub_idx] if sub_idx < len(cell_lines) else ""
                                pad_len = max(0, col_widths[c_idx] - _visible_len(cell_line))
                                pad = " " * pad_len
                                line_parts.append(f" {cell_line}{pad} ")
                            lines.append(f"{v_bar}{v_bar.join(line_parts)}{v_bar}")

                        # Separator between content rows
                        if r_idx < len(grid) - 1 and not grid[r_idx+1]["is_sep"]:
                            lines.append(get_sep_line("├", "┼", "┤"))

                    lines.append(get_sep_line("└", "┴", "┘"))
                    continue
            else:
                line = table_rows[0]
                stripped_line = line.strip()

        # 3. Standard Markdown Elements
        if not stripped_line:
            lines.append("")
        elif stripped_line.startswith("#"):
            heading = re.match(r"^(#{1,6})\s+(.*)$", stripped_line)
            if heading:
                level = len(heading.group(1))
                content = _render_inline_markdown(heading.group(2))
                color = "1;35" if level <= 2 else ("1;36" if level == 3 else "1")
                lines.append(_style_text(content, color))
            else:
                lines.append(_render_inline_markdown(line))
        elif re.match(r"^\s*[-*+]\s+", line):
            bullet_content = _render_inline_markdown(stripped_line.lstrip('-*+ '))
            bullet_rendered = f"• {bullet_content}"
            visible = strip_ansi(bullet_rendered)
            if term_width > 0 and len(visible) > term_width:
                plain_content = strip_ansi(bullet_content)
                plain_wrapped = textwrap.wrap(plain_content, width=term_width - 2, break_long_words=False, break_on_hyphens=False)
                for i, segment in enumerate(plain_wrapped):
                    prefix = "• " if i == 0 else "  "
                    lines.append(f"{prefix}{_render_inline_markdown(segment)}")
            else:
                lines.append(bullet_rendered)
        elif re.match(r"^\s*\d+\.\s+", line):
            num_rendered = _render_inline_markdown(line)
            visible = strip_ansi(num_rendered)
            if term_width > 0 and len(visible) > term_width:
                m = re.match(r"^(\s*\d+\.\s+)(.*)", line)
                if m:
                    prefix_str, rest = m.group(1), m.group(2)
                    indent = " " * len(prefix_str)
                    plain_wrapped = textwrap.wrap(strip_ansi(_render_inline_markdown(rest)), width=term_width - len(prefix_str), break_long_words=False, break_on_hyphens=False)
                    for i, segment in enumerate(plain_wrapped):
                        p = prefix_str if i == 0 else indent
                        lines.append(f"{p}{_render_inline_markdown(segment)}")
                else:
                    lines.append(num_rendered)
            else:
                lines.append(num_rendered)
        elif stripped_line.startswith(">"):
            lines.append(f"{_style_text('> ', '90')}{_render_inline_markdown(stripped_line[1:].strip())}")
        elif re.match(r"^\s*(?:-{3,}|\*{3,}|_{3,})\s*$", stripped_line):
            lines.append(_style_text("─" * 32, "90"))
        else:
            rendered = _render_inline_markdown(line)
            # Wrap long paragraph lines to the terminal width so words are
            # never split mid-word by the terminal's own hard wrap.
            # _visible_len strips ANSI codes when measuring, but textwrap
            # doesn't know about them, so we wrap the plain text and re-apply
            # inline styling to each wrapped segment.
            visible = strip_ansi(rendered)
            if term_width > 0 and len(visible) > term_width:
                plain_wrapped = textwrap.wrap(visible, width=term_width, break_long_words=False, break_on_hyphens=False)
                for segment in plain_wrapped:
                    lines.append(_render_inline_markdown(segment))
            else:
                lines.append(rendered)
        
        idx += 1

    return "\n".join(lines).strip()


def _format_tool_value(value: Any) -> str:
    if isinstance(value, str):
        text = value.rstrip()
        if "\n" in text or len(text) > 120:
            return "\n".join(f"    {line}" for line in text.splitlines())
        return text
    if isinstance(value, (dict, list)):
        return textwrap.indent(json.dumps(value, indent=2, ensure_ascii=False), "    ")
    return str(value)


def _format_patch_preview(patch_text: str) -> List[str]:
    lines: List[str] = []
    for raw_line in patch_text.rstrip().splitlines():
        if raw_line.startswith(("--- ", "+++ ")):
            styled = _ansi_wrap(raw_line, "1")
        elif raw_line.startswith("@@ "):
            styled = _ansi_wrap(raw_line, "36")
        elif raw_line.startswith("+"):
            styled = _ansi_wrap(raw_line, "32")
        elif raw_line.startswith("-"):
            styled = _ansi_wrap(raw_line, "31")
        else:
            styled = raw_line
        lines.append(f"    {styled}")
    return lines


def format_tool_call(name: str, args: Dict[str, Any]) -> str:
    if name in {"run_shell_command", "run_powershell"}:
        command = str(args.get("command", "")).rstrip()
        label = "PowerShell" if name == "run_powershell" else "shell"
        if "\n" in command:
            return "Ran " + label + " script:\n" + "\n".join(f"  {line}" for line in command.splitlines())
        if command:
            return f"Ran {command}"

    if name in {"apply_patch", "fuzzy_apply_patch"} and isinstance(args.get("patch"), str):
        lines = [f"[tool] {name}", "  patch:"]
        lines.extend(_format_patch_preview(str(args.get("patch", ""))))
        return "\n".join(lines)

    if name in {"smart_replace_block", "replace_block"}:
        filepath = args.get("filepath", "")
        old_text = str(args.get("old_text", ""))
        new_text = str(args.get("new_text", ""))
        occ = args.get("occurrence")
        lines = [f"[tool] {name}", f"  filepath: {filepath}"]
        if occ and int(occ) > 1:
            lines.append(f"  occurrence: {occ}")
        lines.append("  old_text (removed):")
        for l in old_text.rstrip().splitlines():
            lines.append(f"    {_ansi_wrap('- ' + l, '31')}")
        lines.append("  new_text (added):")
        for l in new_text.rstrip().splitlines():
            lines.append(f"    {_ansi_wrap('+ ' + l, '32')}")
        return "\n".join(lines)

    if name == "replace_lines":
        filepath = args.get("filepath", "")
        start_line = args.get("start_line", "")
        end_line = args.get("end_line", "")
        new_text = str(args.get("new_text", ""))
        lines = [f"[tool] {name}", f"  filepath: {filepath}", f"  lines: {start_line}-{end_line}", "  new_text (added):"]
        for l in new_text.rstrip().splitlines():
            lines.append(f"    {_ansi_wrap('+ ' + l, '32')}")
        return "\n".join(lines)

    if name == "insert_after":
        filepath = args.get("filepath", "")
        anchor_text = str(args.get("anchor_text", ""))
        insert_text = str(args.get("insert_text", ""))
        lines = [f"[tool] {name}", f"  filepath: {filepath}", f"  after anchor: {anchor_text}", "  insert_text (added):"]
        for l in insert_text.rstrip().splitlines():
            lines.append(f"    {_ansi_wrap('+ ' + l, '32')}")
        return "\n".join(lines)

    if name == "delete_block":
        filepath = args.get("filepath", "")
        block_text = str(args.get("block_text", ""))
        lines = [f"[tool] {name}", f"  filepath: {filepath}", "  block_text (removed):"]
        for l in block_text.rstrip().splitlines():
            lines.append(f"    {_ansi_wrap('- ' + l, '31')}")
        return "\n".join(lines)

    lines = [f"[tool] {name}"]
    if not args:
        return "\n".join(lines)
    for key in sorted(args):
        value = args[key]
        if isinstance(value, str) and ("\n" in value.rstrip() or len(value) > 120):
            lines.append(f"  {key}:")
            lines.extend(_format_tool_value(value).splitlines())
        else:
            lines.append(f"  {key}: {json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else value}")
    return "\n".join(lines)


def format_tool_result(result: str) -> str:
    text = result[:4000].rstrip()
    is_err = text.lower().startswith("error") or "error:" in text.lower()
    header = _ansi_wrap("[tool-result: ERROR]", "31") if is_err else "[tool-result]"
    lines = [header]
    if text:
        for line in text.splitlines():
            lines.append(f"  {_ansi_wrap(line, '31')}" if is_err else f"  {line}")
    else:
        lines.append("  <empty>")
    if len(result) > 4000:
        lines.append("  ... (truncated)")
    return "\n".join(lines)


def extract_model_raw_text(parts: List[Dict[str, Any]]) -> str:
    chunks: List[str] = []
    for part in parts:
        if "text" in part:
            chunk = normalize_text(str(part["text"]))
            if chunk:
                chunks.append(chunk)
    return "\n\n".join(chunks).strip()


def strip_ansi(text: str) -> str:
    return re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]', '', text)


def normalize_markdown_lists(text: str) -> str:
    """Ensure non-ASCII numerals (e.g. Bengali/Devanagari lists) maintain line breaks in Markdown."""
    lines = text.splitlines()
    formatted = []
    for line in lines:
        stripped = line.strip()
        # Matches Bengali, Hindi, Arabic, or ASCII numbered lists e.g. "১. ", "২) ", "1. "
        if re.match(r"^[\u09E6-\u09EF\u0660-\u0669\u0966-\u096F\d]+[\.\)]\s+", stripped):
            formatted.append(f"{line}  ")
        elif stripped.startswith(("•", "-", "*", "+")):
            formatted.append(f"{line}  ")
        else:
            formatted.append(line)
    return "\n".join(formatted)


def render_model_parts(parts: List[Dict[str, Any]]) -> str:
    raw = extract_model_raw_text(parts)
    return render_markdown_text(raw)


def extract_function_calls(parts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    calls: List[Dict[str, Any]] = []
    for part in parts:
        if "functionCall" in part:
            calls.append(part["functionCall"])
    return calls


def load_transcript(path: Path) -> Dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Transcript must be a JSON object.")
    return data


def save_transcript(path: Path, state: Dict[str, Any]) -> str:
    if path.parent:
        path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    return f"Transcript saved to {path}"


def _require_api_crypto() -> None:
    global AES, PBKDF2, get_random_bytes
    if AES is None or PBKDF2 is None or get_random_bytes is None:
        ensure_dependencies("crypto")
        from Cryptodome.Cipher import AES as aes_module
        from Cryptodome.Protocol.KDF import PBKDF2 as pbkdf2_function
        from Cryptodome.Random import get_random_bytes as random_bytes_function

        AES = aes_module
        PBKDF2 = pbkdf2_function
        get_random_bytes = random_bytes_function


def _prompt_password(action: str) -> str:
    prompt = f"{action} password: "
    try:
        return getpass.getpass(prompt).strip()
    except (EOFError, KeyboardInterrupt):
        return ""
    except Exception:
        return input(prompt).strip()


def _pack_locked_part(part: bytes) -> bytes:
    return len(part).to_bytes(4, "big") + part


def _unpack_locked_part(data: bytes, offset: int) -> tuple[bytes, int]:
    if offset + 4 > len(data):
        raise ValueError("Locked API account file is truncated.")
    size = int.from_bytes(data[offset:offset + 4], "big")
    offset += 4
    if offset + size > len(data):
        raise ValueError("Locked API account file is truncated.")
    return data[offset:offset + size], offset + size


def normalize_api_account_payload(data: Any) -> Dict[str, Dict[str, str]]:
    if not isinstance(data, dict):
        return {"accounts": {}, "tavily_accounts": {}}
    accounts = data.get("accounts", {})
    tavily_accounts = data.get("tavily_accounts", {})
    if not isinstance(accounts, dict):
        accounts = {}
    if not isinstance(tavily_accounts, dict):
        tavily_accounts = {}
    return {
        "accounts": {str(name): str(key) for name, key in accounts.items()},
        "tavily_accounts": {str(name): str(key) for name, key in tavily_accounts.items()},
    }


def _encrypt_api_accounts(
    accounts: Dict[str, str],
    password: str,
    tavily_accounts: Optional[Dict[str, str]] = None,
) -> bytes:
    _require_api_crypto()
    payload = json.dumps(
        {
            "accounts": dict(sorted(accounts.items())),
            "tavily_accounts": dict(sorted((tavily_accounts or {}).items())),
        },
        indent=2,
        ensure_ascii=False,
    ).encode("utf-8")
    salt = get_random_bytes(16)
    key = PBKDF2(password.encode("utf-8"), salt, dkLen=32, count=200_000)
    cipher = AES.new(key, AES.MODE_EAX)
    ciphertext, tag = cipher.encrypt_and_digest(payload)
    parts = [
        API_ACCOUNTS_MAGIC,
        _pack_locked_part(salt),
        _pack_locked_part(cipher.nonce),
        _pack_locked_part(tag),
        _pack_locked_part(ciphertext),
    ]
    return b"".join(parts)


def _decrypt_api_accounts(blob: bytes, password: str) -> Dict[str, Any]:
    _require_api_crypto()
    if not blob.startswith(API_ACCOUNTS_MAGIC):
        raise ValueError("Invalid locked API account file.")
    offset = len(API_ACCOUNTS_MAGIC)
    salt, offset = _unpack_locked_part(blob, offset)
    nonce, offset = _unpack_locked_part(blob, offset)
    tag, offset = _unpack_locked_part(blob, offset)
    ciphertext, offset = _unpack_locked_part(blob, offset)
    if offset != len(blob):
        raise ValueError("Invalid locked API account file.")
    key = PBKDF2(password.encode("utf-8"), salt, dkLen=32, count=200_000)
    cipher = AES.new(key, AES.MODE_EAX, nonce=nonce)
    plaintext = cipher.decrypt_and_verify(ciphertext, tag)
    data = json.loads(plaintext.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Locked API account file is invalid.")
    return normalize_api_account_payload(data)


def empty_account_model_prefs() -> Dict[str, Any]:
    return {
        "hidden_models": [],
        "speed_tags": {},
        "model_usage_counts": {},
        "failover_uses": 0,
    }


def normalize_account_model_prefs(data: Any) -> Dict[str, Any]:
    if not isinstance(data, dict):
        return empty_account_model_prefs()
    hidden = data.get("hidden_models", [])
    if not isinstance(hidden, list):
        hidden = []
    speed_tags = data.get("speed_tags", {})
    if not isinstance(speed_tags, dict):
        speed_tags = {}
    usage_counts = data.get("model_usage_counts", {})
    if not isinstance(usage_counts, dict):
        usage_counts = {}
    failover_uses = data.get("failover_uses", 0)
    try:
        failover_uses = int(failover_uses)
    except Exception:
        failover_uses = 0
    return {
        "hidden_models": [str(item) for item in hidden],
        "speed_tags": {str(k): str(v) for k, v in speed_tags.items()},
        "model_usage_counts": {str(k): int(v) for k, v in usage_counts.items()},
        "failover_uses": max(0, int(failover_uses)),
    }


def normalize_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on", "enabled"}
    return bool(value)


def validate_ssh_connect_command(value: Any) -> str:
    command = str(value or "").strip()
    if not command or len(command) > 1200 or any(ord(char) < 32 for char in command):
        raise ValueError("Enter a single SSH connection command.")
    if any(char in command for char in ";|&<>`$"):
        raise ValueError("Connection command cannot contain shell operators or expansions.")
    if re.search(r"password|passphrase|sshpass", command, re.IGNORECASE):
        raise ValueError("Do not include passwords; use SSH key authentication.")
    try:
        parts = shlex.split(command, posix=True)
    except ValueError as exc:
        raise ValueError(f"Invalid SSH command quoting: {exc}") from exc
    if len(parts) < 2 or Path(parts[0].replace("\\", "/")).name.lower() not in {"ssh", "ssh.exe"}:
        raise ValueError("Command must start with ssh and end with a host, for example: ssh -p 22 user@host")
    if not re.fullmatch(r"(?:[A-Za-z0-9._-]+@)?(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])", parts[-1]):
        raise ValueError("The final SSH command argument must be the device host (optionally user@host).")
    return command


def normalize_ssh_devices(value: Any) -> Dict[str, Dict[str, str]]:
    if not isinstance(value, dict):
        return {}
    devices: Dict[str, Dict[str, str]] = {}
    for name, raw in value.items():
        if not isinstance(raw, dict):
            continue
        if raw.get("connect_command"):
            command = raw.get("connect_command")
        elif raw.get("type") == "ssh" and raw.get("host") and raw.get("user"):
            identity = f" -i {shlex.quote(str(raw['identity_file']))}" if raw.get("identity_file") else ""
            command = f"ssh{identity} -p {str(raw.get('port') or '22')} {raw['user']}@{raw['host']}"
        else:
            continue
        try:
            devices[str(name)] = {"connect_command": validate_ssh_connect_command(command)}
        except ValueError:
            continue
    return devices


def default_model_prefs() -> Dict[str, Any]:
    return {
        **empty_account_model_prefs(),
        "api_accounts": {},
        "disabled_tools": [],
        "aliases": {},
        "last_model": DEFAULT_MODEL,
        "last_api_account": "",
        "system_instruction": DEFAULT_SYSTEM,
        "tool_loop_limit": DEFAULT_TOOL_LOOPS,
        "auto_failover_default": False,
        "auto_failover_projects": {},
        "prompt_fg": "ansired",
        "prompt_bg": "",
        "prompt_prefix_color": "1;32",
        "gui_font_size": 11,
        "gui_line_height": 140,
        "device_mode": "pc",
        "ssh_devices": {},
        "codex_reasoning_effort": DEFAULT_CODEX_REASONING_EFFORT,
        "live_text_only": False,
    }


def load_model_prefs() -> Dict[str, Any]:
    if not MODEL_PREFS_FILE.exists():
        return default_model_prefs()
    try:
        data = json.loads(MODEL_PREFS_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return default_model_prefs()
        account_model_prefs = normalize_account_model_prefs(data)
        api_accounts = data.get("api_accounts", {})
        if not isinstance(api_accounts, dict):
            api_accounts = {}
        normalized_api_accounts = {
            str(account_name): normalize_account_model_prefs(account_prefs)
            for account_name, account_prefs in api_accounts.items()
        }
        last_api_account = str(data.get("last_api_account") or "")
        if last_api_account and last_api_account not in normalized_api_accounts:
            normalized_api_accounts[last_api_account] = account_model_prefs
        account_usage_sources = list(normalized_api_accounts.values())
        if account_usage_sources:
            merged_hidden = set(account_model_prefs.get("hidden_models", []))
            merged_speed_tags = dict(account_model_prefs.get("speed_tags", {}))
            merged_usage_counts: Dict[str, int] = {
                str(model): int(count)
                for model, count in dict(account_model_prefs.get("model_usage_counts", {})).items()
            }
            for account_prefs in account_usage_sources:
                merged_hidden.update(str(item) for item in account_prefs.get("hidden_models", []))
                merged_speed_tags.update({str(k): str(v) for k, v in dict(account_prefs.get("speed_tags", {})).items()})
                for model, count in dict(account_prefs.get("model_usage_counts", {})).items():
                    model_key = str(model)
                    merged_usage_counts[model_key] = int(merged_usage_counts.get(model_key, 0) or 0) + int(count)
            account_model_prefs["hidden_models"] = sorted(merged_hidden)
            account_model_prefs["speed_tags"] = merged_speed_tags
            account_model_prefs["model_usage_counts"] = merged_usage_counts
        disabled_tools = data.get("disabled_tools", [])
        if not isinstance(disabled_tools, list):
            disabled_tools = []
        aliases = data.get("aliases", {})
        if not isinstance(aliases, dict):
            aliases = {}
        auto_failover_projects = data.get("auto_failover_projects", {})
        if not isinstance(auto_failover_projects, dict):
            auto_failover_projects = {}
        prefs = dict(account_model_prefs)
        prefs.update({
            "api_accounts": normalized_api_accounts,
            "disabled_tools": [str(item) for item in disabled_tools],
            "aliases": {str(k): str(v) for k, v in aliases.items()},
            "last_model": str(data.get("last_model") or DEFAULT_MODEL),
            "last_api_account": last_api_account,
            "system_instruction": str(data.get("system_instruction") or DEFAULT_SYSTEM),
            "tool_loop_limit": int(data.get("tool_loop_limit") or DEFAULT_TOOL_LOOPS),
            "auto_failover_default": normalize_bool(data.get("auto_failover_default", False)),
            "auto_failover_projects": {
                str(project_root): normalize_bool(enabled)
                for project_root, enabled in auto_failover_projects.items()
            },
            "prompt_fg": str(data.get("prompt_fg") or "ansired"),
            "prompt_bg": str(data.get("prompt_bg") or ""),
            "prompt_prefix_color": str(data.get("prompt_prefix_color") or "1;32"),
            "gui_font_size": int(data.get("gui_font_size") or 11),
            "gui_line_height": int(data.get("gui_line_height") or 140),
            "device_mode": str(data.get("device_mode") or "pc").lower(),
            "ssh_devices": normalize_ssh_devices(data.get("ssh_devices", {})),
            "codex_reasoning_effort": (
                str(data.get("codex_reasoning_effort") or DEFAULT_CODEX_REASONING_EFFORT).lower()
                if str(data.get("codex_reasoning_effort") or DEFAULT_CODEX_REASONING_EFFORT).lower() in CODEX_REASONING_EFFORTS
                else DEFAULT_CODEX_REASONING_EFFORT
            ),
            "live_text_only": normalize_bool(data.get("live_text_only", False)),
        })
        return prefs
    except Exception:
        return default_model_prefs()


def serialize_model_prefs(
    hidden_models: List[str],
    speed_tags: Dict[str, str],
    model_usage_counts: Dict[str, int],
    failover_uses: int = 0,
) -> Dict[str, Any]:
    return {
        "hidden_models": sorted(set(hidden_models)),
        "speed_tags": dict(sorted(speed_tags.items())),
        "model_usage_counts": dict(sorted((str(k), int(v)) for k, v in model_usage_counts.items())),
        "failover_uses": max(0, int(failover_uses)),
    }


def save_model_prefs(
    hidden_models: List[str],
    speed_tags: Dict[str, str],
    model_usage_counts: Dict[str, int],
    failover_uses: int,
    disabled_tools: List[str],
    aliases: Dict[str, str],
    last_model: str,
    last_api_account: str,
    system_instruction: str,
    tool_loop_limit: int,
    auto_failover_default: bool = False,
    auto_failover_projects: Optional[Dict[str, bool]] = None,
    api_account_model_prefs: Optional[Dict[str, Dict[str, Any]]] = None,
    prompt_fg: str = "ansired",
    prompt_bg: str = "",
    prompt_prefix_color: str = "1;32",
    gui_font_size: int = 11,
    gui_line_height: int = 140,
    device_mode: str = "pc",
    ssh_devices: Optional[Dict[str, Dict[str, str]]] = None,
    codex_reasoning_effort: str = DEFAULT_CODEX_REASONING_EFFORT,
    live_text_only: bool = False,
) -> str:
    account_model_prefs = serialize_model_prefs(hidden_models, speed_tags, model_usage_counts, failover_uses)
    api_accounts = {
        str(account_name): {"failover_uses": max(0, int(account_prefs.get("failover_uses", 0) or 0))}
        for account_name, account_prefs in (api_account_model_prefs or {}).items()
    }
    if last_api_account:
        api_accounts[last_api_account] = {"failover_uses": max(0, int(failover_uses))}
    payload = {
        **account_model_prefs,
        "api_accounts": dict(sorted(api_accounts.items())),
        "disabled_tools": sorted(set(disabled_tools)),
        "aliases": dict(sorted(aliases.items())),
        "last_model": last_model,
        "last_api_account": last_api_account,
        "system_instruction": system_instruction,
        "tool_loop_limit": int(tool_loop_limit),
        "auto_failover_default": bool(auto_failover_default),
        "auto_failover_projects": dict(sorted((str(k), bool(v)) for k, v in (auto_failover_projects or {}).items())),
        "prompt_fg": prompt_fg,
        "prompt_bg": prompt_bg,
        "prompt_prefix_color": prompt_prefix_color,
        "gui_font_size": int(gui_font_size),
        "gui_line_height": int(gui_line_height),
        "device_mode": device_mode,
        "ssh_devices": normalize_ssh_devices(ssh_devices or {}),
        "codex_reasoning_effort": (
            str(codex_reasoning_effort).lower()
            if str(codex_reasoning_effort).lower() in CODEX_REASONING_EFFORTS
            else DEFAULT_CODEX_REASONING_EFFORT
        ),
        "live_text_only": bool(live_text_only),
    }
    MODEL_PREFS_FILE.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return f"Saved model preferences to {MODEL_PREFS_FILE}"


def load_api_accounts(password: Optional[str] = None) -> Dict[str, Any]:
    if API_ACCOUNTS_FILE.exists():
        if password is None:
            password = _prompt_password("Load API accounts")
        if not password:
            raise RuntimeError("Password is required to load API accounts.")
        try:
            return _decrypt_api_accounts(API_ACCOUNTS_FILE.read_bytes(), password)
        except Exception as exc:
            raise RuntimeError(f"Could not load locked API accounts: {exc}") from exc

    if API_ACCOUNTS_LEGACY_FILE.exists():
        try:
            data = json.loads(API_ACCOUNTS_LEGACY_FILE.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Legacy API account file is invalid.")
            accounts = data.get("accounts", {})
            if not isinstance(accounts, dict):
                accounts = {}
            tavily_accounts = data.get("tavily_accounts", {})
            if not isinstance(tavily_accounts, dict):
                tavily_accounts = {}
            normalized = {str(name): str(key) for name, key in accounts.items()}
            normalized_tavily = {str(name): str(key) for name, key in tavily_accounts.items()}
        except Exception as exc:
            raise RuntimeError(f"Could not read legacy API accounts: {exc}") from exc
        if password is None:
            password = _prompt_password("Lock API accounts")
        if not password:
            raise RuntimeError("Password is required to lock API accounts.")
        API_ACCOUNTS_FILE.write_bytes(_encrypt_api_accounts(normalized, password, normalized_tavily))
        try:
            API_ACCOUNTS_LEGACY_FILE.unlink()
        except FileNotFoundError:
            pass
        except Exception:
            pass
        return {"accounts": normalized, "tavily_accounts": normalized_tavily}

    return {"accounts": {}, "tavily_accounts": {}}


def save_api_accounts(
    accounts: Dict[str, str],
    password: Optional[str] = None,
    tavily_accounts: Optional[Dict[str, str]] = None,
) -> str:
    if password is None:
        password = _prompt_password("Save API accounts")
    if not password:
        return "Error: password is required."
    try:
        API_ACCOUNTS_FILE.write_bytes(_encrypt_api_accounts(accounts, password, tavily_accounts or {}))
        try:
            API_ACCOUNTS_LEGACY_FILE.unlink()
        except FileNotFoundError:
            pass
        except Exception:
            pass
    except Exception as exc:
        return f"Error saving locked API accounts: {exc}"
    return f"Saved locked API accounts to {API_ACCOUNTS_FILE}"


def clear_screen() -> None:
    if sys.stdout.isatty():
        if os.name == "nt":
            os.system("cls")
        else:
            # CSI 3 J erases terminal scrollback (not just the active screen),
            # which is especially disruptive in Termux.
            sys.stdout.write("\033[2J\033[H")
            sys.stdout.flush()


def read_key() -> str:
    if msvcrt is not None:
        ch = msvcrt.getwch()
        if ch in ("\x00", "\xe0"):
            ch2 = msvcrt.getwch()
            return ch + ch2
        return ch
    if sys.stdin.isatty() and select is not None and termios is not None and tty is not None:
        fd = sys.stdin.fileno()
        old_settings = termios.tcgetattr(fd)
        try:
            tty.setraw(fd)
            ch = os.read(fd, 1).decode("utf-8", errors="ignore")
            if ch == "\x1b":
                sequence = ch
                # Bluetooth/mobile keyboards can split an escape sequence
                # across writes; collect it before returning to cooked mode.
                while select.select([fd], [], [], 0.5)[0] and len(sequence) < 16:
                    sequence += os.read(fd, 1).decode("utf-8", errors="ignore")
                    if len(sequence) >= 3 and sequence[-1].isalpha():
                        break
                return {
                    "\x1b[A": "UP",
                    "\x1b[B": "DOWN",
                    "\x1b[C": "RIGHT",
                    "\x1b[D": "LEFT",
                    "\x1b[5~": "PAGEUP",
                    "\x1b[6~": "PAGEDOWN",
                    "\x1bOA": "UP",
                    "\x1bOB": "DOWN",
                    "\x1bOC": "RIGHT",
                    "\x1bOD": "LEFT",
                }.get(sequence, sequence)
            return ch
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old_settings)
    return input().strip()


def _get_term_height() -> int:
    try:
        return os.get_terminal_size().lines
    except Exception:
        return 24


def interactive_select(
    title_text: str,
    items: List[Dict[str, Any]],
    render_item,
    header_lines: Optional[List[str]] = None,
    footer_lines: Optional[List[str]] = None,
    dynamic_footer: Optional[Callable[[Dict[str, Any]], List[str]]] = None,
    instructions: str = "Use Up/Down to choose, Enter to select, Esc to cancel.",
    on_space: Optional[Callable[[Dict[str, Any], int], None]] = None,
    on_key: Optional[Callable[[str, List[Dict[str, Any]], int], Optional[str]]] = None,
) -> Optional[Dict[str, Any]]:
    if not items:
        return None
    index = 0
    top_index = 0
    footer_lines = footer_lines or []

    while True:
        if not items:
            return None
        index = max(0, min(index, len(items) - 1))

        term_h = _get_term_height()
        title_count = 1 if title_text else 0
        inst_count = 2 if instructions else 0
        header_count = len(header_lines) if header_lines else 0
        sample_footer = dynamic_footer(items[index]) if dynamic_footer else footer_lines
        footer_count = (len(sample_footer) + 1) if sample_footer else 0

        fixed_overhead = title_count + inst_count + header_count + footer_count + 2
        max_visible = max(3, term_h - fixed_overhead)

        if index < top_index:
            top_index = index
        elif index >= top_index + max_visible:
            top_index = index - max_visible + 1

        top_index = max(0, min(top_index, max(0, len(items) - max_visible)))
        visible_slice = items[top_index : top_index + max_visible]

        clear_screen()
        if title_text:
            title(title_text)
        if instructions:
            print(instructions)
            print()

        if header_lines:
            for line in header_lines:
                print(line)

        for relative_i, item in enumerate(visible_slice):
            actual_i = top_index + relative_i
            try:
                line = render_item(item, actual_i, actual_i == index, index)
            except TypeError:
                line = render_item(item, actual_i, actual_i == index)
            print(line)

        if len(items) > max_visible:
            more_above = top_index
            more_below = len(items) - (top_index + len(visible_slice))
            scroll_info = []
            if more_above > 0:
                scroll_info.append(f"▲ {more_above} above")
            if more_below > 0:
                scroll_info.append(f"▼ {more_below} below")
            scroll_str = f"  [{index + 1}/{len(items)}]"
            if scroll_info:
                scroll_str += "  (" + ", ".join(scroll_info) + ")"
            print(_ansi_wrap(scroll_str, "90"))

        current_footer = dynamic_footer(items[index]) if dynamic_footer else footer_lines
        if current_footer:
            print()
            for line in current_footer:
                print(line)

        key = read_key()
        if key in ("\r", "\n"):
            return items[index]
        if key == "\x1b" or key.lower() == "q":
            return None
        if key in ("\xe0H", "\x00H", "UP"):
            index = (index - 1) % len(items)
        elif key in ("\xe0P", "\x00P", "DOWN"):
            index = (index + 1) % len(items)
        elif key in ("\xe0I", "\x00I", "PAGEUP"):
            index = max(0, index - max_visible)
        elif key in ("\xe0Q", "\x00Q", "PAGEDOWN"):
            index = min(len(items) - 1, index + max_visible)
        elif key == " " and on_space is not None:
            on_space(items[index], index)
        elif on_key is not None:
            res = on_key(key, items, index)
            if res == "reload":
                return {"_reload": True}
            if res == "deleted":
                if not items:
                    return None
                index = max(0, min(index, len(items) - 1))


def pick_model_interactive(
    models: List[Dict[str, Any]],
    current_model: str,
    title_text: str = "Select Model",
    model_cooldowns: Optional[Dict[str, dt.datetime]] = None,
    model_usage_counts_ref: Optional[Dict[str, int]] = None,  # Reference to live usage counts
    speed_tags_ref: Optional[Dict[str, str]] = None,  # Reference to speed tags for re-tagging
) -> Optional[str]:
    model_cooldowns = model_cooldowns or {}
    
    def rebuild_models():
        # Re-apply tags if refresh is enabled
        if model_usage_counts_ref is not None and speed_tags_ref is not None:
            # Apply usage count tags
            tagged = apply_model_tags(models, speed_tags_ref, model_usage_counts_ref)
        else:
            tagged = models
        
        # Add state decoration (cooldown/hidden markers)
        decorated_models: List[Dict[str, Any]] = []
        for model in tagged:
            copy_model = dict(model)
            name = model_name(model)
            cooldown_text = format_cooldown_until(model_cooldowns.get(name))
            if cooldown_text:
                copy_model["_state"] = cooldown_text
            elif copy_model.get("_hidden"):
                copy_model["_state"] = "hidden"
            else:
                copy_model["_state"] = ""
            decorated_models.append(copy_model)
        return decorated_models
    
    decorated_models = rebuild_models()
    widths = build_model_table_widths(decorated_models)

    def render_item(model: Dict[str, Any], index: int, selected: bool = False) -> str:
        return format_model_entry(
            index + 1,
            model,
            current_model,
            widths=widths,
            selected=selected,
        )
    
    # Handler for 'r' key to refresh usage counts
    def handle_refresh_key(key: str, items: List[Dict[str, Any]], index: int) -> Optional[str]:
        if key.lower() == 'r' and model_usage_counts_ref is not None:
            try:
                # Reload usage counts from file
                fresh_prefs = load_model_prefs()
                model_usage_counts_ref.clear()
                model_usage_counts_ref.update(fresh_prefs.get("model_usage_counts", {}))
                # Rebuild the decorated models with fresh usage counts
                items.clear()
                items.extend(rebuild_models())
            except Exception:
                pass
        return None

    footer = ["  Use Up/Down to choose, Enter to select, Esc/Q to cancel."]
    if model_usage_counts_ref is not None:
        footer[0] += " Press R to refresh usage."
    
    chosen = interactive_select(
        title_text="",
        items=decorated_models,
        render_item=render_item,
        header_lines=build_model_table_header(widths),
        dynamic_footer=None,
        footer_lines=footer,
        instructions="",
        on_key=handle_refresh_key if model_usage_counts_ref else None,
    )
    if not chosen:
        return None
    return model_name(chosen)


def build_tool_table_widths(tools: List[Dict[str, Any]]) -> Dict[str, int]:
    name_width = 0
    for tool in tools:
        name_width = max(name_width, len(str(tool.get("name", ""))))
    return {
        "name": min(max(name_width, 10), 30),
    }


def build_tool_table_header(widths: Dict[str, int]) -> List[str]:
    return [
        f"  {'Id':>2}  {'Tool':<{widths['name']}}  State",
        f"  {'--':>2}  {'-' * widths['name']}  -----",
    ]


def format_tool_entry(
    index: int,
    tool: Dict[str, Any],
    widths: Dict[str, int],
    selected: bool = False,
) -> str:
    if tool.get("_is_category"):
        marker = ">" if selected else " "
        title_str = f"=== {tool['category']} ({tool['enabled_count']}/{tool['total_count']} active) ==="
        row = f"{marker} {index:>2}  {title_str}"
        if selected:
            return _ansi_wrap(row, "48;5;24;97")
        return _ansi_wrap(row, "1;36")

    name = str(tool.get("name", ""))
    enabled = bool(tool.get("enabled", True))
    marker = ">" if selected else " "
    state = "on" if enabled else "off"
    state_text = _ansi_wrap(state, "31") if not enabled else _ansi_wrap(state, "32")

    row = (
        f"{marker} {index:>2}  "
        f"{name:<{widths['name']}}  "
        f"{state_text}"
    ).rstrip()
    if selected:
        return _ansi_wrap(row, "48;5;24;97")
    if not enabled:
        return _ansi_wrap(row, "31")
    return row


def pick_tool_interactive(disabled_tools: Set[str], title_text: str = "Manage Tools") -> bool:
    disabled = set(disabled_tools)

    def open_category_picker(cat_name: str) -> bool:
        cat_tools: List[Dict[str, Any]] = []
        for tool in list_tool_catalog():
            if tool.get("category") == cat_name:
                tool_copy = dict(tool)
                tool_copy["enabled"] = tool_copy["name"] not in disabled
                cat_tools.append(tool_copy)

        if not cat_tools:
            return False

        widths = build_tool_table_widths(cat_tools)
        cat_changed = False

        def render_cat_item(tool: Dict[str, Any], index: int, selected: bool = False) -> str:
            return format_tool_entry(index + 1, tool, widths, selected=selected)

        def toggle_cat_tool(tool: Dict[str, Any], _: int) -> None:
            nonlocal cat_changed
            name = str(tool.get("name", ""))
            if bool(tool.get("enabled", True)):
                disabled.add(name)
                tool["enabled"] = False
            else:
                disabled.discard(name)
                tool["enabled"] = True
            cat_changed = True

        def render_footer_info(current_item: Dict[str, Any]) -> List[str]:
            desc = str(current_item.get("description", ""))
            rating = str(current_item.get("rating", ""))
            lines = [
                "----------------------------------------------------------------",
                f"Info: {desc}",
            ]
            if rating:
                lines.append(f"Advice: {rating}")
            lines.append("Press Space to toggle | Enter/Esc to return to Category Menu")
            return lines

        interactive_select(
            title_text=f"Manage Tools -> {cat_name}",
            items=cat_tools,
            render_item=render_cat_item,
            header_lines=build_tool_table_header(widths),
            dynamic_footer=render_footer_info,
            instructions="Use Up/Down to navigate tools, Space to toggle on/off.",
            on_space=toggle_cat_tool,
        )
        return cat_changed

    overall_changed = False
    while True:
        categories_order = ["Code Modifications", "Inspection & File System", "Execution & Shell", "Control Flow"]
        seen = set(categories_order)
        for tool in list_tool_catalog():
            cat = str(tool.get("category", ""))
            if cat and cat not in seen:
                categories_order.append(cat)
                seen.add(cat)
        categories = categories_order
        category_items: List[Dict[str, Any]] = []
        for cat in categories:
            cat_all = [t for t in list_tool_catalog() if t.get("category") == cat]
            enabled_count = sum(1 for t in cat_all if t["name"] not in disabled)
            category_items.append({
                "_is_category": True,
                "category": cat,
                "enabled_count": enabled_count,
                "total_count": len(cat_all),
            })

        def render_main_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
            return format_tool_entry(index + 1, item, {}, selected=selected)

        chosen_cat = interactive_select(
            title_text=title_text,
            items=category_items,
            render_item=render_main_item,
            header_lines=["  Select a Category to manage its tools:"],
            footer_lines=["Press Enter to open category. Press Esc or Q to finish."],
            instructions="Use Up/Down, Enter to select category, Esc to close.",
        )
        if not chosen_cat:
            break

        cat_name = str(chosen_cat.get("category", ""))
        if cat_name:
            if open_category_picker(cat_name):
                overall_changed = True

    disabled_tools.clear()
    disabled_tools.update(disabled)
    return overall_changed


def test_all_models(client: GeminiClient, models: List[Dict[str, Any]]) -> List[str]:
    from concurrent.futures import ThreadPoolExecutor, as_completed

    speed_tags: Dict[str, str] = {}
    failed_models: List[str] = []
    passed_models: List[str] = []
    hide_candidates: List[str] = []
    passed = 0
    failed = 0
    print()
    title("Testing Models")
    skipped_codex = 0
    gemini_models: List[Dict[str, Any]] = []
    for model in models:
        name = model_name(model)
        if is_codex_model(name):
            skipped_codex += 1
            print(f"- {short_model_name(model)} [{name}] ... SKIP (Codex CLI model)")
            continue
        gemini_models.append(model)

    def run_test(model: Dict[str, Any]) -> Dict[str, Any]:
        name = model_name(model)
        started = time.perf_counter()
        try:
            result = test_model(client, name, temperature=0.0)
            if normalize_text(result).strip() != "OK":
                raise RuntimeError(f"Unexpected response: {result}")
            return {"name": name, "ok": True, "result": result, "elapsed": time.perf_counter() - started}
        except Exception as exc:
            return {"name": name, "ok": False, "error": str(exc), "elapsed": time.perf_counter() - started}

    print(f"Checking {len(gemini_models)} Gemini models with up to 5 requests at once...")
    results: Dict[str, Dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=5, thread_name_prefix="gemini-model-test") as pool:
        futures = {pool.submit(run_test, model): model_name(model) for model in gemini_models}
        for future in as_completed(futures):
            result = future.result()
            results[result["name"]] = result

    for model in gemini_models:
        name = model_name(model)
        result = results[name]
        speed_tag = classify_test_speed(float(result["elapsed"]))
        speed_tags[name] = speed_tag
        if result["ok"]:
            passed += 1
            passed_models.append(name)
            print(f"- {short_model_name(model)} [{name}] ... OK [{speed_tag}] ({str(result['result'])[:60]})")
            continue
        failed += 1
        failed_models.append(name)
        error_text = str(result["error"])
        lowered_error = error_text.lower()
        hide_candidates.append(name)
        print(f"- {short_model_name(model)} [{name}] ... FAIL [{speed_tag}] ({error_text})")
    print()
    info(f"Test summary: {passed} passed, {failed} failed" + (f", {skipped_codex} Codex skipped." if skipped_codex else "."))
    test_all_models.last_speed_tags = speed_tags
    test_all_models.last_passed_models = passed_models
    test_all_models.last_hide_candidates = hide_candidates
    return failed_models


def build_api_account_table_widths(items: List[Dict[str, Any]]) -> Dict[str, int]:
    provider_width = 0
    name_width = 0
    key_width = 0
    failover_width = 0
    for item in items:
        provider_width = max(provider_width, len(str(item.get("provider", ""))))
        name_width = max(name_width, len(str(item.get("name", ""))))
        key_width = max(key_width, len(str(item.get("masked_key", ""))))
        failover_width = max(failover_width, len(str(item.get("failover_uses", ""))))
    return {
        "provider": min(max(provider_width, 8), 12),
        "name": min(max(name_width, 10), 28),
        "key": min(max(key_width, 10), 24),
        "failover": min(max(failover_width, 8), 10),
    }


def build_api_account_table_header(widths: Dict[str, int]) -> List[str]:
    return [
        f"  {'Id':>2}  {'Provider':<{widths['provider']}}  {'Account':<{widths['name']}}  {'Key':<{widths['key']}}  {'Failovers':<{widths['failover']}}  State",
        f"  {'--':>2}  {'-' * widths['provider']}  {'-' * widths['name']}  {'-' * widths['key']}  {'-' * widths['failover']}  -----",
    ]


def format_api_account_entry(
    index: int,
    item: Dict[str, Any],
    widths: Dict[str, int],
    selected: bool = False,
) -> str:
    action = str(item.get("action", "load"))
    provider = str(item.get("provider", ""))
    name = str(item.get("name", ""))
    key = str(item.get("masked_key", ""))
    failover_uses = item.get("failover_uses", "")
    failover_text = f"{int(failover_uses)}x" if str(failover_uses).strip() != "" else ""
    state = str(item.get("state", ""))
    marker = ">" if selected else " "
    row = (
        f"{marker} {index:>2}  "
        f"{provider:<{widths['provider']}}  "
        f"{name:<{widths['name']}}  "
        f"{key:<{widths['key']}}  "
        f"{failover_text:<{widths['failover']}}  "
        f"{state}"
    ).rstrip()
    if selected:
        return _ansi_wrap(row, "48;5;24;97")
    if action == "add":
        return _ansi_wrap(row, "32")
    return row


def pick_api_account_interactive(
    accounts: Dict[str, str],
    tavily_accounts: Optional[Dict[str, str]] = None,
    active_api_account: str = "",
    api_account_model_prefs: Optional[Dict[str, Dict[str, Any]]] = None,
    title_text: str = "Manage API Accounts",
) -> Optional[Dict[str, str]]:
    tavily_accounts = tavily_accounts or {}
    api_account_model_prefs = api_account_model_prefs or {}
    items: List[Dict[str, str]] = [{
        "action": "add",
        "provider": "gemini",
        "name": "Add Gemini API",
        "masked_key": "",
        "failover_uses": "",
        "state": "new",
    }, {
        "action": "add",
        "provider": "tavily",
        "name": "Add Tavily API",
        "masked_key": "",
        "failover_uses": "",
        "state": "new",
    }]
    for name, key in sorted(accounts.items(), key=lambda item: item[0].lower()):
        masked = f"{key[:4]}...{key[-4:]}" if len(key) > 8 else "***"
        state = "active" if name == active_api_account else ""
        items.append({
            "action": "load",
            "provider": "gemini",
            "name": name,
            "masked_key": masked,
            "failover_uses": int(normalize_account_model_prefs(api_account_model_prefs.get(name, {})).get("failover_uses", 0) or 0),
            "state": state,
        })
    for name, key in sorted(tavily_accounts.items(), key=lambda item: item[0].lower()):
        masked = f"{key[:4]}...{key[-4:]}" if len(key) > 8 else "***"
        items.append({
            "action": "load",
            "provider": "tavily",
            "name": name,
            "masked_key": masked,
            "failover_uses": "",
            "state": "saved",
        })
    widths = build_api_account_table_widths(items)

    def render_item(item: Dict[str, Any], _: int, selected: bool = False) -> str:
        return format_api_account_entry(_ + 1, item, widths, selected=selected)

    chosen = interactive_select(
        title_text=title_text,
        items=items,
        render_item=render_item,
        header_lines=build_api_account_table_header(widths),
        footer_lines=["Press Q or Esc to cancel."],
    )
    if not chosen:
        return None
    return {
        "action": str(chosen["action"]),
        "provider": str(chosen["provider"]),
        "name": str(chosen["name"]),
    }


def build_failover_table_widths(items: List[Dict[str, Any]]) -> Dict[str, int]:
    scope_width = 0
    state_width = 0
    desc_width = 0
    for item in items:
        scope_width = max(scope_width, len(str(item.get("scope", ""))))
        state_width = max(state_width, len(str(item.get("state", ""))))
        desc_width = max(desc_width, len(str(item.get("description", ""))))
    return {
        "scope": min(max(scope_width, 14), 28),
        "state": min(max(state_width, 7), 12),
        "description": min(max(desc_width, 28), 60),
    }


def build_failover_table_header(widths: Dict[str, int]) -> List[str]:
    return [
        f"  {'Id':>2}  {'Scope':<{widths['scope']}}  {'State':<{widths['state']}}  Description",
        f"  {'--':>2}  {'-' * widths['scope']}  {'-' * widths['state']}  {'-' * 11}",
    ]


def format_failover_entry(
    index: int,
    item: Dict[str, Any],
    widths: Dict[str, int],
    selected: bool = False,
) -> str:
    scope = str(item.get("scope", ""))
    state = str(item.get("state", ""))
    description = str(item.get("description", ""))
    marker = ">" if selected else " "
    state_text = state
    if state == "on":
        state_text = _ansi_wrap(state, "32")
    elif state == "off":
        state_text = _ansi_wrap(state, "31")
    elif state in {"inherit", "none"}:
        state_text = _ansi_wrap(state, "33")
    row = (
        f"{marker} {index:>2}  "
        f"{scope:<{widths['scope']}}  "
        f"{state_text:<{widths['state']}}  "
        f"{description}"
    ).rstrip()
    if selected:
        return _ansi_wrap(row, "48;5;24;97")
    return row


def pick_failover_interactive(
    current_project_state: Optional[bool],
    session_state: Optional[bool],
    global_default_state: bool,
    title_text: str = "Auto Failover",
) -> Optional[Dict[str, Any]]:
    items: List[Dict[str, Any]] = [
        {
            "kind": "project",
            "scope": "Current project",
            "state": "inherit" if current_project_state is None else ("on" if current_project_state else "off"),
            "description": "Persistent override for the current project root.",
        },
        {
            "kind": "session",
            "scope": "This session",
            "state": "none" if session_state is None else ("on" if session_state else "off"),
            "description": "Temporary override until the CLI exits.",
        },
        {
            "kind": "default",
            "scope": "Global default",
            "state": "on" if global_default_state else "off",
            "description": "Fallback when no project override exists.",
        },
    ]
    widths = build_failover_table_widths(items)
    changed = False

    def render_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
        return format_failover_entry(index + 1, item, widths, selected=selected)

    def toggle_item(item: Dict[str, Any], _: int) -> None:
        nonlocal changed
        kind = str(item.get("kind", ""))
        if kind in {"project", "session", "default"}:
            item["state"] = "on" if str(item.get("state", "")) != "on" else "off"
            changed = True

    chosen = interactive_select(
        title_text=title_text,
        items=items,
        render_item=render_item,
        header_lines=build_failover_table_header(widths),
        footer_lines=[
            "Press Space to toggle the highlighted scope.",
            "Press Enter or Esc to close.",
        ],
        instructions="Use Up/Down, Space to toggle, Enter to close, Esc to cancel.",
        on_space=toggle_item,
    )
    if chosen is None and not changed:
        return None

    result = {
        "project": "inherit" if current_project_state is None else ("on" if current_project_state else "off"),
        "session": "none" if session_state is None else ("on" if session_state else "off"),
        "default": "on" if global_default_state else "off",
    }
    for item in items:
        kind = str(item.get("kind", ""))
        state = str(item.get("state", ""))
        if kind in {"project", "session", "default"}:
            result[kind] = state
    return result


def first_api_account_name(accounts: Dict[str, str]) -> Optional[str]:
    if not accounts:
        return None
    return next(iter(sorted(accounts.keys(), key=str.lower)))


def parse_model_index(text: str) -> Optional[int]:
    try:
        idx = int(text.strip())
    except ValueError:
        return None
    return idx if idx > 0 else None


def model_name(model: Dict[str, Any]) -> str:
    return str(model.get("name", "")).removeprefix("models/")


def short_model_name(model: Dict[str, Any]) -> str:
    name = model_name(model)
    if is_codex_model(name):
        return f"codex {strip_codex_model_prefix(name).replace('-', ' ')}"
    if is_live_model(name):
        return f"live {strip_live_model_prefix(name).replace('-', ' ')}"
    short = name
    for prefix in ("gemini-", "gemma-"):
        if short.startswith(prefix):
            short = short[len(prefix):]
            break
    short = short.replace("-flash-lite", " flash lite")
    short = short.replace("-flash", " flash")
    short = short.replace("-pro", " pro")
    short = short.replace("-", " ")
    return short


def short_model_label(model_name_value: str) -> str:
    short = str(model_name_value or "")
    if is_codex_model(short):
        return f"codex {strip_codex_model_prefix(short).replace('-', ' ')}"
    if is_live_model(short):
        return f"live {strip_live_model_prefix(short).replace('-', ' ')}"
    for prefix in ("gemini-", "gemma-"):
        if short.startswith(prefix):
            short = short[len(prefix):]
            break
    short = short.replace("-flash-lite", " flash lite")
    short = short.replace("-flash", " flash")
    short = short.replace("-pro", " pro")
    short = short.replace("-", " ")
    return short


def model_group(model: Dict[str, Any]) -> str:
    name = model_name(model).lower()
    display_name = str(model.get("displayName") or "").lower()
    if is_codex_model(name) or model.get("_provider") == "codex":
        return "Codex"
    if is_live_model(name) or model.get("_provider") == "live":
        return "Live"
    if "preview" in name or "preview" in display_name:
        return "Preview"
    if "latest" in name or "latest" in display_name:
        return "Aliases"
    if "gemma" in name or "gemma" in display_name:
        return "Gemma"
    if "image" in name or "banana" in display_name:
        return "Image"
    return "Stable"


def model_is_recommended(model: Dict[str, Any]) -> bool:
    name = model_name(model).lower()
    display_name = str(model.get("displayName") or "").lower()
    if is_codex_model(name) or model.get("_provider") == "codex":
        return True
    if is_live_model(name) or model.get("_provider") == "live":
        return True
    if not name.startswith("gemini-"):
        return False
    blocked = (
        "preview",
        "image",
        "tts",
        "robot",
        "computer-use",
        "customtools",
        "omni",
        "gemma",
    )
    if any(token in name or token in display_name for token in blocked):
        return False
    return any(token in name for token in ("flash", "pro"))


def build_model_table_widths(models: List[Dict[str, Any]]) -> Dict[str, int]:
    short_width = 0
    name_width = 0
    tag_width = 0
    state_width = 0
    for model in models:
        short_width = max(short_width, len(short_model_name(model)))
        name_width = max(name_width, len(model_name(model)))
        tag_width = max(tag_width, len(str(model.get("_tag") or "")))
        state_width = max(state_width, len(str(model.get("_state") or "")))
    return {
        "short": min(max(short_width, 12), 28),
        "name": min(max(name_width, 18), 42),
        "tag": min(max(tag_width, 4), 12),
        "state": min(max(state_width, 5), 16),
    }


def build_model_table_header(widths: Dict[str, int]) -> List[str]:
    w_short = widths.get("short", 12)
    w_name = widths.get("name", 18)
    w_tag = widths.get("tag", 4)
    w_state = widths.get("state", 5)

    h_idx = _ansi_wrap(f"{'#':>2}", "1;36")
    h_short = _ansi_wrap(f"{'Model':<{w_short}}", "1;36")
    h_name = _ansi_wrap(f"{'Full Name':<{w_name}}", "1;36")
    h_uses = _ansi_wrap(f"{'Uses':>4}", "1;36")
    h_tag = _ansi_wrap(f"{'Tag':<{w_tag}}", "1;36")
    h_cur = _ansi_wrap("Cur", "1;36")
    h_state = _ansi_wrap(f"{'State':<{w_state}}", "1;36")

    header_str = (
        f"  {h_idx}  "
        f"{h_short}  "
        f"{h_name}  "
        f"{h_uses}  "
        f"{h_tag}  "
        f"{h_cur}  "
        f"{h_state}"
    )

    return [header_str]


def format_model_entry(
    index: int,
    model: Dict[str, Any],
    current_model: str,
    widths: Optional[Dict[str, int]] = None,
    selected: bool = False,
) -> str:
    name = model_name(model)
    display_name = short_model_name(model)
    widths = widths or build_model_table_widths([model])
    active = "*" if name == current_model else " "
    hidden = "hidden" if model.get("_hidden") else ""
    tag = str(model.get("_tag") or "")
    usage = int(model.get("_uses") or 0)
    state = str(model.get("_state") or hidden)
    if state and state != "hidden":
        state = _ansi_wrap(state, "31")
    marker = ">" if selected else " "
    row = (
        f"{marker} {index:>2}  "
        f"{display_name:<{widths['short']}}  "
        f"{name:<{widths['name']}}  "
        f"{usage:>4}  "
        f"{tag:<{widths['tag']}}  "
        f"{active}  "
        f"{state:<{widths['state']}}"
    ).rstrip()
    if selected:
        return _ansi_wrap(row, "48;5;24;97")
    if name == current_model:
        return _ansi_wrap(row, "32")
    if model.get("_hidden"):
        return _ansi_wrap(row, "2")
    return row


def apply_model_tags(
    models: List[Dict[str, Any]],
    speed_tags: Dict[str, str],
    usage_counts: Optional[Dict[str, int]] = None,
) -> List[Dict[str, Any]]:
    tagged_models: List[Dict[str, Any]] = []
    for model in models:
        copy_model = dict(model)
        tag = speed_tags.get(model_name(model))
        if tag:
            copy_model["_tag"] = tag
        if usage_counts is not None:
            uses = int(usage_counts.get(model_name(model), 0) or 0)
            copy_model["_uses"] = uses
        tagged_models.append(copy_model)
    return tagged_models


def classify_test_speed(elapsed_seconds: float) -> str:
    if elapsed_seconds <= 0.5:
        return "fast"
    if 3.0 <= elapsed_seconds <= 5.0:
        return "medium"
    if elapsed_seconds > 6.0:
        return "slow"
    return "normal"


def choose_model_from_list(models: List[Dict[str, Any]], selection: str) -> Optional[str]:
    idx = parse_model_index(selection)
    if idx is not None:
        if 1 <= idx <= len(models):
            return model_name(models[idx - 1])
        return None

    target = selection.strip()
    if not target:
        return None

    for model in models:
        name = model_name(model)
        display_name = str(model.get("displayName", ""))
        if target == name or target == display_name or target == short_model_name(model):
            return name
    return target


def list_chat_models(client: GeminiClient) -> List[Dict[str, Any]]:
    raw_models = client.list_models()
    chat_models: List[Dict[str, Any]] = []
    for model in raw_models:
        name = str(model.get("name", ""))
        methods = model.get("supportedGenerationMethods") or []
        if methods and "generateContent" not in methods:
            continue
        if name and not (name.startswith("models/gemini") or name.startswith("models/gemma")):
            continue
        chat_models.append(model)
    chat_models.sort(key=lambda m: (model_group(m), str(m.get("displayName") or m.get("name") or "").lower()))
    return chat_models


def sync_pi_failover_models(passed_models: List[Dict[str, Any]]) -> str:
    """Publish /test's passing Gemini models to Pi's local failover provider."""
    if not passed_models:
        return "Pi failover catalog unchanged: no models passed testing."
    try:
        models_config = json.loads(PI_MODELS_FILE.read_text(encoding="utf-8"))
        settings_config = json.loads(PI_SETTINGS_FILE.read_text(encoding="utf-8"))
        providers = models_config.setdefault("providers", {})
        provider = providers.setdefault(PI_FAILOVER_PROVIDER, {
            "api": "google-generative-ai",
            "baseUrl": PI_FAILOVER_BASE_URL,
            "apiKey": PI_FAILOVER_API_KEY,
            "models": [],
        })

        synced: List[Dict[str, Any]] = []
        for source in passed_models:
            model_id = model_name(source)
            if not model_id or is_codex_model(model_id) or is_live_model(model_id):
                continue
            synced.append({
                "id": model_id,
                "name": str(source.get("displayName") or source.get("name") or model_id).removeprefix("models/"),
                "api": "google-generative-ai",
                "provider": PI_FAILOVER_PROVIDER,
                "baseUrl": PI_FAILOVER_BASE_URL,
                "reasoning": True,
                "input": ["text", "image"],
                "contextWindow": int(source.get("inputTokenLimit") or 131072),
                "maxTokens": int(source.get("outputTokenLimit") or 8192),
            })
        if not synced:
            return "Pi failover catalog unchanged: passing models had no valid IDs."

        provider["api"] = "google-generative-ai"
        provider["baseUrl"] = PI_FAILOVER_BASE_URL
        provider["apiKey"] = PI_FAILOVER_API_KEY
        provider["models"] = synced

        enabled = list(settings_config.get("enabledModels", []))
        enabled = [item for item in enabled if not str(item).startswith(f"{PI_FAILOVER_PROVIDER}/")]
        enabled.extend(f"{PI_FAILOVER_PROVIDER}/{model['id']}" for model in synced)
        settings_config["enabledModels"] = list(dict.fromkeys(enabled))

        PI_MODELS_FILE.write_text(json.dumps(models_config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        PI_SETTINGS_FILE.write_text(json.dumps(settings_config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return f"Synced {len(synced)} passing model(s) to Pi's {PI_FAILOVER_PROVIDER} provider. Run /reload in Pi."
    except Exception as exc:
        return f"Could not sync Pi failover catalog: {exc}"


def filter_models_for_display(
    models: List[Dict[str, Any]],
    hidden_models: List[str],
    show_all: bool = False,
) -> List[Dict[str, Any]]:
    hidden = set(hidden_models)
    if show_all:
        shown = []
        for model in models:
            copy_model = dict(model)
            copy_model["_hidden"] = model_name(model) in hidden
            shown.append(copy_model)
        return shown
    return [model for model in models if model_is_recommended(model) and model_name(model) not in hidden]


def test_model(client: GeminiClient, model_name_value: str, temperature: float = 0.0) -> str:
    test_client = GeminiClient(client.api_key, model_name_value)
    response = test_client.generate(
        contents=[make_user_content("Reply with exactly: OK")],
        system_instruction="Reply with exactly OK.",
        tool_names=[],
        temperature=temperature,
        max_output_tokens=16,
    )
    candidates = response.get("candidates", [])
    if not candidates:
        return "Error: model returned no candidates."
    parts = candidates[0].get("content", {}).get("parts", [])
    text = render_model_parts(parts)
    return text or "OK"


def print_help() -> None:
    print(
        textwrap.dedent(
            """
            Commands:
              /help                 Show this message
              /exit                 Quit
              /reset                Clear conversation history
              /summ                 Summarize & compress conversation into compact context
              /mm                   Open the model picker
              /codex                Codex CLI status, reasoning effort, or thread reset
              /effort [level]       Pick or set Codex reasoning effort (low/medium/high/xhigh/max)
              /test                 Test Gemini models; hide only unsupported models
              /testapi              Test saved API accounts with the selected model
              /api                  Open the API account picker
              /usage [account]      Open interactive per-account usage viewer (R refresh, S sort)
              /device               Show detected terminal OS and input mode
              /add_device          List/add/remove named SSH devices
              /loops <n>            Set max tool-call loops
              /failover             Open the auto-failover picker
              /tool                 Open the tool manager and toggle tools with Space
              /system <text|file>   Replace system instruction or load it from a file
              /skill                Browse and apply saved skill instructions
              /resume, /r [file]    Resume a recent conversation session
              /tokens               Show estimated conversation token count
              /run                  Execute code blocks from last AI response
              /alias                Manage custom prompt macros/shortcuts
              /save <file>          Save transcript JSON
              /load <file>          Load transcript JSON
            """
        ).strip()
    )


def _get_term_width() -> int:
    try:
        return os.get_terminal_size().columns
    except Exception:
        return 90


def format_relative_time(mtime: float) -> str:
    diff = max(0, int(time.time() - mtime))
    if diff < 60:
        return f"{diff}s ago"
    minutes = diff // 60
    if minutes < 60:
        return f"{minutes}m ago"
    hours = minutes // 60
    rem_m = minutes % 60
    if hours < 24:
        return f"{hours}h {rem_m}m" if rem_m > 0 else f"{hours}h ago"
    days = hours // 24
    rem_h = hours % 24
    if days < 30:
        return f"{days}d {rem_h}h" if rem_h > 0 else f"{days}d ago"
    months = days // 30
    if months < 12:
        return f"{months}mo ago"
    years = days // 365
    return f"{years}y ago"


def list_recent_transcripts(limit: int = 100) -> List[Dict[str, Any]]:
    """Scan transcripts directory and return a list of metadata for recent sessions."""
    if not TRANSCRIPTS_DIR.exists():
        return []

    transcripts: List[Dict[str, Any]] = []
    for path in TRANSCRIPTS_DIR.glob("*.json"):
        try:
            mtime = path.stat().st_mtime
            data = json.loads(path.read_text(encoding="utf-8", errors="replace"))
            if not isinstance(data, dict) or "contents" not in data:
                continue
            contents = data.get("contents", [])
            if not contents:
                continue

            first_prompt = ""
            user_msg_count = 0
            for msg in contents:
                if msg.get("role") == "user":
                    parts = msg.get("parts", [])
                    is_user_text = False
                    for p in parts:
                        if "text" in p:
                            is_user_text = True
                            if not first_prompt:
                                raw = str(p["text"]).strip()
                                first_prompt = re.sub(r"\s+", " ", raw)
                    if is_user_text:
                        user_msg_count += 1

            if not first_prompt:
                first_prompt = "<No user text>"

            tool_call_count = 0
            for msg in contents:
                for p in msg.get("parts", []):
                    if isinstance(p, dict) and "functionCall" in p:
                        tool_call_count += 1

            model = str(data.get("model", "unknown"))
            project_root = str(data.get("project_root", ""))
            rel_time = format_relative_time(mtime)
            full_dt = dt.datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M")

            custom_title = data.get("custom_title")
            display_title = str(custom_title).strip() if custom_title else first_prompt

            transcripts.append({
                "path": path,
                "mtime": mtime,
                "date_str": rel_time,
                "full_date": full_dt,
                "model": model,
                "project_root": project_root,
                "msg_count": max(1, user_msg_count),
                "tool_count": tool_call_count,
                "first_prompt": display_title[:150],
                "data": data,
            })
        except Exception:
            continue

    transcripts.sort(key=lambda x: x["mtime"], reverse=True)
    return transcripts[:limit]


def build_transcript_table_widths(transcripts: List[Dict[str, Any]]) -> Dict[str, int]:
    folder_width = 0
    msg_width = 0
    tool_width = 0
    for item in transcripts:
        p_root = item.get("project_root", "")
        folder_s = Path(p_root).name if p_root else ""
        folder_width = max(folder_width, len(folder_s))
        msg_s = str(item["msg_count"])
        msg_width = max(msg_width, len(msg_s))
        tool_s = str(item.get("tool_count", 0))
        tool_width = max(tool_width, len(tool_s))
    return {
        "folder": min(max(folder_width, 6), 16),
        "msg": min(max(msg_width, 4), 6),
        "tool": min(max(tool_width, 5), 6),
    }


def build_transcript_table_header(widths: Dict[str, int]) -> List[str]:
    w_folder = widths.get("folder", 12)
    w_msg = widths.get("msg", 4)
    w_tool = widths.get("tool", 5)

    h_idx = _ansi_wrap(f"{'#':>2}.", "1;36")
    h_age = _ansi_wrap(f"{'Age':<10}", "1;36")
    h_folder = _ansi_wrap(f"{'Folder':<{w_folder}}", "1;36")
    h_msg = _ansi_wrap(f"{'Msgs':>{w_msg}}", "1;36")
    h_tool = _ansi_wrap(f"{'Tools':>{w_tool}}", "1;36")
    h_prompt = _ansi_wrap("First Prompt", "1;36")

    header_str = (
        f"  {h_idx} "
        f"{h_age}  "
        f"{h_folder}  "
        f"{h_msg}  "
        f"{h_tool}  "
        f"{h_prompt}"
    )

    return [header_str]


def format_transcript_entry(
    index: int,
    item: Dict[str, Any],
    widths: Dict[str, int],
    selected: bool = False,
) -> str:
    date_s = item["date_str"][:10]
    p_root = item.get("project_root", "")
    folder_s = Path(p_root).name if p_root else ""
    msg_s = str(item["msg_count"])
    tools_s = str(item.get("tool_count", 0))
    prompt_s = item["first_prompt"]

    w_folder = widths["folder"]
    w_msg = widths["msg"]
    w_tool = widths["tool"]

    folder_s = folder_s[:w_folder]
    msg_s = msg_s[:w_msg]
    tools_s = tools_s[:w_tool]

    marker = ">" if selected else " "

    term_w = _get_term_width()
    prefix_len = 6 + 10 + 2 + w_folder + 2 + w_msg + 2 + w_tool + 2
    avail_prompt_len = term_w - prefix_len - 1

    if avail_prompt_len < 10:
        avail_prompt_len = 10

    if len(prompt_s) > avail_prompt_len:
        if avail_prompt_len > 3:
            prompt_s = prompt_s[:avail_prompt_len - 3] + ".."
        else:
            prompt_s = prompt_s[:avail_prompt_len]

    row = (
        f"{marker} {index:>2}. "
        f"{date_s:<10}  "
        f"{folder_s:<{w_folder}}  "
        f"{msg_s:>{w_msg}}  "
        f"{tools_s:>{w_tool}}  "
        f"{prompt_s}"
    )

    if selected:
        return _ansi_wrap(row, "48;5;24;97")
    return row


def pick_transcript_interactive(client: Optional[GeminiClient] = None) -> Optional[Dict[str, Any]]:
    items = list_recent_transcripts()
    if not items:
        warn("No recent transcripts found in 'transcripts/' directory.")
        return None

    widths = build_transcript_table_widths(items)

    def render_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
        return format_transcript_entry(index + 1, item, widths, selected=selected)

    def render_footer_info(current_item: Dict[str, Any]) -> List[str]:
        p_root = current_item.get("project_root") or "Not set"
        term_w = _get_term_width()
        divider_len = min(term_w - 2, 80)
        divider = _ansi_wrap("─" * divider_len, "90")

        prompt = current_item["first_prompt"]
        max_p_len = max(10, term_w - 14)
        if len(prompt) > max_p_len:
            prompt = prompt[:max_p_len - 3] + "..."

        saved_date = current_item.get("full_date", current_item["date_str"])
        model_s = short_model_label(current_item["model"])[:18]
        file_name = current_item["path"].name[:28]
        msgs_str = str(current_item["msg_count"])[:3]
        tools_str = str(current_item.get("tool_count", 0))[:3]
        p_root_fixed = p_root[:35]

        lbl_file = _ansi_wrap("📁 File:", "1;36")
        val_file = _ansi_wrap(f"{file_name:<28}", "97")

        lbl_root = _ansi_wrap("📍 Root:", "1;36")
        val_root = _ansi_wrap(f"{p_root_fixed:<35}", "90")

        lbl_model = _ansi_wrap("🤖 Model:", "1;35")
        val_model = _ansi_wrap(f"{model_s:<18}", "1;37")

        lbl_turns = _ansi_wrap("💬 Turns:", "1;33")
        val_turns = _ansi_wrap(f"{msgs_str:>3}", "97")

        lbl_tools = _ansi_wrap("🛠️ Tools:", "1;32")
        val_tools = _ansi_wrap(f"{tools_str:>3}", "97")

        lbl_saved = _ansi_wrap("🕒 Saved:", "1;34")
        val_saved = _ansi_wrap(f"{saved_date:<16}", "90")

        lbl_prompt = _ansi_wrap("💡 Prompt:", "1;36")
        val_prompt = _ansi_wrap(prompt, "38;5;214")

        sep = _ansi_wrap("•", "36")

        b_enter = f"\033[48;5;24;97m [Enter] \033[0m {_ansi_wrap('Resume & cd', '1;36')}"
        b_del = f"\033[48;5;52;97m [d] \033[0m {_ansi_wrap('Delete', '1;31')}"
        b_ren = f"\033[48;5;240;97m [r] \033[0m {_ansi_wrap('Rename', '1;33')}"
        b_gen = f"\033[48;5;28;97m [g] \033[0m {_ansi_wrap('AI Title', '1;32')}"
        b_esc = f"\033[48;5;238;97m [Esc/Q] \033[0m {_ansi_wrap('Cancel', '90')}"

        return [
            divider,
            f"  {lbl_file} {val_file}  {sep}  {lbl_root} {val_root}",
            f"  {lbl_model} {val_model}  {sep}  {lbl_turns} {val_turns}  {sep}  {lbl_tools} {val_tools}  {sep}  {lbl_saved} {val_saved}",
            f"  {lbl_prompt} {val_prompt}",
            f"  {b_enter}  {sep}  {b_del}  {sep}  {b_ren}  {sep}  {b_gen}  {sep}  {b_esc}",
        ]

    def handle_key(key: str, items_list: List[Dict[str, Any]], idx: int) -> Optional[str]:
        if key.lower() == "d":
            if 0 <= idx < len(items_list):
                item = items_list[idx]
                try:
                    path = item["path"]
                    if path.exists():
                        path.unlink()
                except Exception:
                    pass
                items_list.pop(idx)
                return "deleted"

        if key.lower() == "r":
            if 0 <= idx < len(items_list):
                item = items_list[idx]
                print()
                curr_t = item.get("data", {}).get("custom_title") or item["first_prompt"]
                new_t = input(f"Enter custom title for {item['path'].name} (current: '{curr_t}'): ").strip()
                if new_t:
                    item["data"]["custom_title"] = new_t
                    item["first_prompt"] = new_t
                    try:
                        save_transcript(item["path"], item["data"])
                        info(f"Updated title to: '{new_t}'")
                    except Exception as exc:
                        error(f"Error saving title: {exc}")
                return "renamed"

        if key.lower() == "g":
            if 0 <= idx < len(items_list):
                item = items_list[idx]
                target_client = client

                if target_client is None:
                    m_prefs = load_model_prefs()
                    cur_m = str(item.get("model") or m_prefs.get("last_model") or DEFAULT_MODEL)
                    
                    # Use active in-memory API key without triggering file decryption password prompt
                    k = globals().get("api_key", "") or os.environ.get("GEMINI_API_KEY", "")
                    if k:
                        target_client = GeminiClient(k, cur_m)

                if target_client is None or not target_client.api_key:
                    print(_ansi_wrap("\n  [Error] No active API key found in memory.", "31"))
                    time.sleep(2)
                    return "error"

                print(_ansi_wrap(f"\n  [AI Title] Generating summary using {target_client.model}...", "36"))

                conv_text = []
                for msg in item.get("data", {}).get("contents", []):
                    role = msg.get("role", "user")
                    parts = msg.get("parts", [])
                    txt_parts = [p["text"] for p in parts if isinstance(p, dict) and "text" in p]
                    if txt_parts:
                        text_str = ' '.join(txt_parts).strip()
                        if text_str:
                            conv_text.append(f"{role}: {text_str}")

                full_conv_summary = "\n".join(conv_text)
                if not full_conv_summary.strip():
                    print(_ansi_wrap("\n  [Warning] Conversation transcript has no text content.", "33"))
                    time.sleep(1.5)
                    return "empty"

                if len(full_conv_summary) > 12000:
                    full_conv_summary = full_conv_summary[:6000] + "\n... [middle omitted] ...\n" + full_conv_summary[-6000:]

                try:
                    title_gen_client = GeminiClient(target_client.api_key, target_client.model)
                    res = title_gen_client.generate(
                        contents=[make_user_content(f"Summarize this conversation into a short title (3 to 6 words). Return ONLY the title text:\n\n{full_conv_summary}")],
                        system_instruction="Reply with ONLY a concise title (3 to 6 words). No quotes, no markdown, no punctuation.",
                        tool_names=[],
                        temperature=0.2,
                        max_output_tokens=25,
                    )
                    cands = res.get("candidates", [])
                    if cands:
                        raw_title = render_model_parts(cands[0].get("content", {}).get("parts", [])).strip()
                        raw_title = re.sub(r'["\'`\.]', '', raw_title).strip()
                        if raw_title:
                            item["data"]["custom_title"] = raw_title
                            item["first_prompt"] = raw_title
                            save_transcript(item["path"], item["data"])
                            print(_ansi_wrap(f"\n  [Success] AI Title generated: '{raw_title}'", "32"))
                            time.sleep(1)
                    else:
                        print(_ansi_wrap("\n  [Warning] Gemini API returned no title candidate.", "33"))
                        time.sleep(2)
                except Exception as exc:
                    print(_ansi_wrap(f"\n  [API Error] Could not generate title: {exc}", "31"))
                    time.sleep(2.5)
                return "generated"

        return None

    chosen = interactive_select(
        title_text="",
        items=items,
        render_item=render_item,
        header_lines=build_transcript_table_header(widths),
        dynamic_footer=render_footer_info,
        instructions="",
        on_key=handle_key,
    )
    if not chosen:
        return None
    return chosen
def list_skills(cwd: Optional[Path] = None) -> List[tuple[str, str, Path]]:
    """Scan CLI skills directory and optional cwd skills directory, returning a list of (title, description, path)."""
    skills_dirs = [SKILLS_DIR]
    if cwd and (cwd / "skills").exists() and (cwd / "skills").resolve() != SKILLS_DIR.resolve():
        skills_dirs.append(cwd / "skills")

    found_skills = []
    seen_names = set()
    for s_dir in skills_dirs:
        if not s_dir.exists() or not s_dir.is_dir():
            continue
        for path in sorted(s_dir.glob("*.md")):
            if path.stem in seen_names:
                continue
            seen_names.add(path.stem)
            try:
                content = path.read_text(encoding="utf-8", errors="replace")
                lines = content.splitlines()
                title = path.stem.replace("_", " ").title()
                desc = "Custom skill instruction file."
                
                for line in lines:
                    if line.startswith("# "):
                        title = line[2:].strip()
                        break
                
                for line in lines:
                    if line.startswith("## Goal") or line.startswith("## Description") or line.startswith("Description:"):
                        idx = lines.index(line)
                        if idx + 1 < len(lines):
                            desc = lines[idx + 1].strip()
                        break
                found_skills.append((title, desc, path))
            except Exception:
                continue
    return found_skills


def pick_skill_interactive(cwd: Optional[Path] = None) -> Optional[str]:
    skills = list_skills(cwd=cwd)
    if not skills:
        warn("No skills found in 'skills/' directory.")
        return None
    
    items = []
    for title_str, desc_str, path in skills:
        items.append({
            "name": title_str,
            "description": desc_str,
            "path": path,
        })
    
    def render_skill_item(item: Dict[str, Any], index: int, selected: bool = False) -> str:
        marker = ">" if selected else " "
        title_styled = _ansi_wrap(item["name"], "1;36") if selected else item["name"]
        row = f"{marker} {title_styled}"
        if selected:
            return _ansi_wrap(row, "48;5;24;97")
        return row

    def render_footer_info(current_item: Dict[str, Any]) -> List[str]:
        return [
            "----------------------------------------------------------------",
            f"Skill: {current_item['name']}",
            f"File: {current_item['path'].name}",
            f"Description: {current_item['description']}",
            "Press Enter to load skill instruction into current conversation | Esc to cancel"
        ]

    chosen = interactive_select(
        title_text="Select Skill Instruction",
        items=items,
        render_item=render_skill_item,
        header_lines=["  Choose a skill to load into conversation:"],
        dynamic_footer=render_footer_info,
        instructions="Use Up/Down, Enter to apply skill, Esc to cancel.",
    )
    if not chosen:
        return None
    
    try:
        return chosen["path"].read_text(encoding="utf-8", errors="replace")
    except Exception as exc:
        error(f"Error reading skill file: {exc}")
        return None



def make_user_content(text: str) -> Dict[str, Any]:
    return {"role": "user", "parts": [{"text": text}]}


def make_user_content_from_input(user_text: str, cwd: Path) -> Dict[str, Any]:
    stripped = user_text.strip()
    img_exts = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}

    if stripped.startswith("@"):
        head, _, tail = stripped[1:].partition(" ")
        file_path = resolve_path(head, cwd)
        if file_path.exists() and file_path.is_file() and file_path.suffix.lower() in img_exts:
            info_msg, inline_part = inspect_image_file(file_path)
            if inline_part:
                req_text = tail.strip() or "Please describe and analyze this image."
                return {
                    "role": "user",
                    "parts": [
                        inline_part,
                        {"text": f"Image: {file_path}\n{info_msg}\n\nUser request: {req_text}"}
                    ]
                }

    # Detect image path anywhere in prompt (e.g. "C:\path\image.png what is this?")
    tokens = stripped.split()
    found_img_path = None
    remaining_tokens = []
    for token in tokens:
        clean_tok = token.strip("\"'")
        if any(clean_tok.lower().endswith(ext) for ext in img_exts):
            cand = resolve_path(clean_tok, cwd)
            if cand.exists() and cand.is_file() and cand.suffix.lower() in img_exts:
                found_img_path = cand
                continue
        remaining_tokens.append(token)

    if found_img_path:
        info_msg, inline_part = inspect_image_file(found_img_path)
        if inline_part:
            req_text = " ".join(remaining_tokens).strip() or "Please describe and analyze this image in detail."
            return {
                "role": "user",
                "parts": [
                    inline_part,
                    {"text": f"Image: {found_img_path}\n{info_msg}\n\nUser request: {req_text}"}
                ]
            }

    expanded = expand_at_file_prompt(user_text, cwd)
    return {"role": "user", "parts": [{"text": expanded}]}


def expand_at_file_prompt(user_text: str, cwd: Path) -> str:
    stripped = user_text.strip()
    if not stripped.startswith("@"):
        return user_text

    head, _, tail = stripped[1:].partition(" ")
    file_path = resolve_path(head, cwd)
    file_text = read_file(file_path)
    if tail.strip():
        request_text = tail.strip()
    else:
        request_text = "Review the file above."

    return (
        f"File: {file_path}\n\n"
        f"Content:\n{file_text}\n\n"
        f"User request: {request_text}"
    )


def resolve_system_instruction_input(text: str, cwd: Path) -> tuple[str, bool]:
    """Returns (content, was_file_found)."""
    # Detect if user is likely trying to provide a path
    is_path_like = any(c in text for c in "/\\") or text.endswith((".md", ".txt"))
    candidate = resolve_path(text, cwd)
    
    if candidate.exists() and candidate.is_file():
        content = read_file(candidate)
        if not content.startswith("Error:"):
            return content, True
            
    return text, not is_path_like


def main() -> int:
    global ACTIVE_DEVICE_MODE
    parser = argparse.ArgumentParser(description="Gemini terminal CLI")
    parser.add_argument("startup_args", nargs="*", help="Optional startup command such as /api 09")
    parser.add_argument("-p", "--prompt", help="Run one prompt and exit")
    parser.add_argument("--raw-output", action="store_true", help="Emit raw Markdown response markers for app integrations")
    parser.add_argument("-gui", "--gui", action="store_true", help="Display output in Cyberpunk PyQt6 GUI window")
    parser.add_argument("--api-key", default=None, help="Gemini API key")
    parser.add_argument("--password", "--api-password", dest="api_password", default=None, help="Password for locked API accounts")
    parser.add_argument("--model", default=None, help="Gemini model")
    parser.add_argument("--system", default=DEFAULT_SYSTEM, help="System instruction")
    parser.add_argument("--project-root", default=os.getcwd(), help="Working directory for local tools")
    parser.add_argument("--temperature", type=float, default=0.2, help="Generation temperature")
    parser.add_argument("--max-output-tokens", type=int, default=2048, help="Max output tokens")
    parser.add_argument("--max-tool-loops", type=int, default=None, help="Max tool-call loops per turn")
    parser.add_argument("--no-tools", action="store_true", help="Disable local tool calling")
    parser.add_argument("-r", "--resume", nargs="?", const="interactive", help="Resume a recent conversation session")
    parser.add_argument("--load-transcript", help="Load transcript JSON at startup")
    parser.add_argument("--save-transcript", help="Auto-save transcript on exit")
    parser.add_argument("--proxy", action="store_true", help="Run a local Gemini-compatible failover proxy")
    parser.add_argument("--proxy-host", default="127.0.0.1", help="Proxy bind address (default: loopback only)")
    parser.add_argument("--proxy-port", type=int, default=8765, help="Proxy port (default: 8765)")
    parser.add_argument("--proxy-key", default=None, help="Local key required by proxy clients")
    parser.add_argument("--no-notify", action="store_true", help="Disable desktop notifications")
    parser.add_argument("--no-memory", action="store_true", help="Disable memory tools for this run")
    parser.add_argument("--reasoning-effort", choices=list(CODEX_REASONING_EFFORTS), default=None, help="Reasoning effort for Codex CLI models")
    parser.add_argument("--live-text-only", action="store_true", help="Force Gemini Live (live:*) models into strict text/data-only mode")
    args = parser.parse_args()
    global NOTIFICATIONS_ENABLED
    NOTIFICATIONS_ENABLED = not args.no_notify

    if args.proxy:
        proxy_password = args.api_password or os.environ.get("GEMINI_ACCOUNTS_PASSWORD")
        proxy_key = args.proxy_key or os.environ.get("GEMINI_PROXY_KEY", "")
        return run_gemini_proxy(args.proxy_host, args.proxy_port, proxy_key, proxy_password)

    cwd = resolve_path(args.project_root, Path.cwd())
    if not cwd.exists():
        error(f"Project root does not exist: {cwd}")
        return 1

    model_prefs = load_model_prefs()
    api_account_model_prefs: Dict[str, Dict[str, Any]] = dict(model_prefs.get("api_accounts", {}))
    hidden_models: List[str] = list(model_prefs.get("hidden_models", []))
    speed_tags: Dict[str, str] = dict(model_prefs.get("speed_tags", {}))
    model_usage_counts: Dict[str, int] = dict(model_prefs.get("model_usage_counts", {}))
    disabled_tools: Set[str] = set(str(item) for item in model_prefs.get("disabled_tools", []))
    aliases: Dict[str, str] = dict(model_prefs.get("aliases", {}))
    prompt_fg = str(model_prefs.get("prompt_fg") or "ansired")
    prompt_bg = str(model_prefs.get("prompt_bg") or "")
    prompt_prefix_color = str(model_prefs.get("prompt_prefix_color") or "1;32")
    gui_font_size = int(model_prefs.get("gui_font_size") or 11)
    gui_line_height = int(model_prefs.get("gui_line_height") or 140)
    device_mode = detect_terminal_environment()
    ACTIVE_DEVICE_MODE = device_mode
    ssh_devices: Dict[str, Dict[str, str]] = normalize_ssh_devices(model_prefs.get("ssh_devices", {}))
    codex_reasoning_effort = str(args.reasoning_effort or model_prefs.get("codex_reasoning_effort") or DEFAULT_CODEX_REASONING_EFFORT).lower()
    if codex_reasoning_effort not in CODEX_REASONING_EFFORTS:
        codex_reasoning_effort = DEFAULT_CODEX_REASONING_EFFORT
    live_text_only = bool(args.live_text_only or model_prefs.get("live_text_only", False))
    codex_client = CodexExecClient()
    codex_thread_id: Optional[str] = None
    last_assistant_response_text = ""
    last_assistant_raw_markdown = ""
    last_turn_tokens: Optional[int] = None
    saved_last_model = str(model_prefs.get("last_model") or DEFAULT_MODEL)
    saved_last_api_account = str(model_prefs.get("last_api_account") or "")
    saved_system_instruction = str(model_prefs.get("system_instruction") or DEFAULT_SYSTEM)
    tool_loop_limit = int(model_prefs.get("tool_loop_limit") or DEFAULT_TOOL_LOOPS)
    auto_failover_default = normalize_bool(model_prefs.get("auto_failover_default", False))
    auto_failover_projects_raw = model_prefs.get("auto_failover_projects", {})
    if not isinstance(auto_failover_projects_raw, dict):
        auto_failover_projects_raw = {}
    auto_failover_projects: Dict[str, bool] = {
        str(project_root): normalize_bool(enabled)
        for project_root, enabled in auto_failover_projects_raw.items()
    }
    if args.max_tool_loops is not None:
        tool_loop_limit = max(1, int(args.max_tool_loops))

    api_accounts: Dict[str, str] = {}
    tavily_accounts: Dict[str, str] = {}
    api_accounts_loaded = False

    def ensure_api_accounts_loaded() -> Dict[str, str]:
        nonlocal api_accounts, tavily_accounts, api_accounts_loaded
        if not api_accounts_loaded:
            try:
                loaded_api_accounts = load_api_accounts(password=args.api_password)
                api_accounts = dict(loaded_api_accounts.get("accounts", {}))
                tavily_accounts = dict(loaded_api_accounts.get("tavily_accounts", {}))
            except RuntimeError as exc:
                error(str(exc))
                api_accounts = {}
                tavily_accounts = {}
                return api_accounts
            api_accounts_loaded = True
        return api_accounts

    def ensure_tavily_accounts_loaded() -> Dict[str, str]:
        ensure_api_accounts_loaded()
        return tavily_accounts

    api_key = args.api_key or os.environ.get("GEMINI_API_KEY", "")
    active_api_account = ""
    active_model = args.model or saved_last_model or DEFAULT_MODEL
    failover_uses = int(model_prefs.get("failover_uses") or 0)
    auto_failover_session_override: Optional[bool] = None
    all_tool_names = tool_name_set()

    def snapshot_active_account_model_prefs() -> None:
        if active_api_account:
            api_account_model_prefs[active_api_account] = {"failover_uses": max(0, int(failover_uses))}

    def load_account_model_prefs(account_name: str) -> None:
        nonlocal failover_uses
        account_prefs = normalize_account_model_prefs(api_account_model_prefs.get(account_name, {}))
        failover_uses = int(account_prefs.get("failover_uses", 0) or 0)

    def switch_api_account(account_name: str, key: str) -> None:
        nonlocal active_api_account, api_key
        snapshot_active_account_model_prefs()
        active_api_account = account_name
        api_key = key
        globals()["api_key"] = key
        load_account_model_prefs(account_name)

    def current_project_key() -> str:
        return str(cwd.resolve())

    def project_auto_failover_enabled() -> bool:
        return auto_failover_projects.get(current_project_key(), auto_failover_default)

    def current_project_auto_failover_state() -> Optional[bool]:
        return auto_failover_projects.get(current_project_key())

    def effective_auto_failover_enabled() -> bool:
        if auto_failover_session_override is not None:
            return auto_failover_session_override
        return project_auto_failover_enabled()

    def auto_failover_source() -> str:
        if auto_failover_session_override is not None:
            return "session"
        if current_project_key() in auto_failover_projects:
            return "project"
        return "default"

    def set_project_auto_failover(enabled: bool) -> None:
        nonlocal auto_failover_session_override
        auto_failover_projects[current_project_key()] = enabled
        auto_failover_session_override = None
        persist_selection()

    def clear_project_auto_failover() -> None:
        nonlocal auto_failover_session_override
        auto_failover_projects.pop(current_project_key(), None)
        auto_failover_session_override = None
        persist_selection()

    def set_session_auto_failover(enabled: Optional[bool]) -> None:
        nonlocal auto_failover_session_override
        auto_failover_session_override = enabled

    def apply_failover_picker_state(selection: Dict[str, str]) -> None:
        nonlocal auto_failover_default
        project_state = str(selection.get("project", "inherit"))
        session_state = str(selection.get("session", "none"))
        default_state = str(selection.get("default", "on"))

        if project_state == "inherit":
            auto_failover_projects.pop(current_project_key(), None)
        elif project_state in {"on", "off"}:
            auto_failover_projects[current_project_key()] = project_state == "on"

        if session_state == "none":
            set_session_auto_failover(None)
        elif session_state in {"on", "off"}:
            set_session_auto_failover(session_state == "on")

        if default_state in {"on", "off"}:
            auto_failover_default = default_state == "on"

        persist_selection()

    def format_auto_failover_status() -> str:
        return "on" if effective_auto_failover_enabled() else "off"

    def failover_status_line() -> str:
        source = auto_failover_source()
        if source == "session":
            scope = "session override"
        elif source == "project":
            scope = "project setting"
        else:
            scope = "global default"
        
        status = format_auto_failover_status()
        if status == "off":
            status = _ansi_wrap(status, "31") # Red
            
        return f"Auto failover: {status} ({scope})"

    if args.no_tools:
        disabled_tools = set(all_tool_names)

    if args.startup_args:
        if args.startup_args[0].startswith("/"):
            startup_command = args.startup_args[0].lower()
            startup_remainder = " ".join(args.startup_args[1:]).strip()
            if startup_command == "/api":
                accounts = ensure_api_accounts_loaded()
                if not accounts:
                    error("No saved API accounts. Use /api first.")
                    return 1
                chosen_name = startup_remainder or first_api_account_name(accounts)
                if not chosen_name or chosen_name not in accounts:
                    error("Unknown API account name.")
                    return 1
                switch_api_account(chosen_name, accounts[chosen_name])
            else:
                warn(f"Ignoring unknown startup command: {' '.join(args.startup_args)}")
        elif not args.prompt:
            args.prompt = " ".join(args.startup_args)

    if not api_key and not is_codex_model(active_model) and not is_live_model(active_model):
        accounts = ensure_api_accounts_loaded()
        if accounts:
            chosen_name = saved_last_api_account if saved_last_api_account in accounts else first_api_account_name(accounts)
            if chosen_name:
                switch_api_account(chosen_name, accounts[chosen_name])

    if not api_key and not is_codex_model(active_model) and not is_live_model(active_model):
        error("Missing Gemini API key. Use /api to add one, or pass --api-key / GEMINI_API_KEY.")
        return 1

    client = GeminiClient(api_key, active_model)
    live_client = GeminiLiveClient()
    system_instruction = saved_system_instruction if args.system == DEFAULT_SYSTEM else args.system
    contents: List[Dict[str, Any]] = []
    model_cooldowns: Dict[str, dt.datetime] = {}
    current_session_path: Optional[Path] = None

    def auto_save_session() -> None:
        nonlocal current_session_path
        if not contents:
            return
        if current_session_path is None:
            TRANSCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
            current_session_path = TRANSCRIPTS_DIR / f"session_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        state = {
            "model": client.model,
            "system_instruction": system_instruction,
            "project_root": str(cwd),
            "disabled_tools": sorted(disabled_tools),
            "contents": contents,
            "tool_loop_limit": tool_loop_limit,
            "codex_thread_id": codex_thread_id,
        }
        save_transcript(current_session_path, state)

    if args.resume:
        target_file = args.resume.strip() if isinstance(args.resume, str) else "interactive"
        chosen_transcript = None
        if target_file == "interactive":
            if sys.stdout.isatty():
                chosen_transcript = pick_transcript_interactive()
            else:
                recent = list_recent_transcripts()
                if recent:
                    chosen_transcript = recent[0]
        else:
            cand = resolve_path(target_file, Path.cwd())
            if not cand.exists() and TRANSCRIPTS_DIR.exists():
                cand = TRANSCRIPTS_DIR / target_file
            if cand.exists():
                try:
                    data = load_transcript(cand)
                    chosen_transcript = {"path": cand, "data": data}
                except Exception as exc:
                    error(f"Error loading transcript '{target_file}': {exc}")
            else:
                error(f"Transcript file not found: {target_file}")

        if chosen_transcript:
            t_data = chosen_transcript["data"]
            t_path = chosen_transcript["path"]
            system_instruction = t_data.get("system_instruction", system_instruction)
            client.model = t_data.get("model", client.model)
            p_root = t_data.get("project_root")
            if p_root:
                new_cwd = resolve_path(p_root, Path.cwd())
                if new_cwd.exists() and new_cwd.is_dir():
                    try:
                        os.chdir(new_cwd)
                        cwd = new_cwd
                        info(f"Changed working directory to: {cwd}")
                    except Exception as exc:
                        warn(f"Could not cd to project root '{new_cwd}': {exc}")
            contents = list(t_data.get("contents", []))
            codex_thread_id = str(t_data.get("codex_thread_id") or "") or None
            tool_loop_limit = int(t_data.get("tool_loop_limit", tool_loop_limit) or tool_loop_limit)
            loaded_disabled_tools = t_data.get("disabled_tools")
            if isinstance(loaded_disabled_tools, list):
                disabled_tools = set(str(item) for item in loaded_disabled_tools)
            current_session_path = t_path
            info(f"Resumed session from {t_path.name} ({len(contents)} messages).")

    if args.load_transcript:
        transcript_path = resolve_path(args.load_transcript, Path.cwd())
        loaded = load_transcript(transcript_path)
        system_instruction = loaded.get("system_instruction", system_instruction)
        client.model = loaded.get("model", client.model)
        cwd = resolve_path(loaded.get("project_root", str(cwd)), Path.cwd())
        contents = list(loaded.get("contents", []))
        codex_thread_id = str(loaded.get("codex_thread_id") or "") or None
        tool_loop_limit = int(loaded.get("tool_loop_limit", tool_loop_limit) or tool_loop_limit)
        loaded_disabled_tools = loaded.get("disabled_tools")
        if isinstance(loaded_disabled_tools, list):
            disabled_tools = set(str(item) for item in loaded_disabled_tools)
        elif "tools_enabled" in loaded and not bool(loaded.get("tools_enabled")):
            disabled_tools = set(all_tool_names)
        current_session_path = transcript_path
        if args.model:
            client.model = args.model

    title("Gemini Terminal CLI")
    info(f"Project root: {cwd}")
    info(f"Terminal environment: {device_mode} (auto-detected)")
    info(failover_status_line())

    model_cache: List[Dict[str, Any]] = []

    def refresh_model_cache() -> List[Dict[str, Any]]:
        nonlocal model_cache
        combined: List[Dict[str, Any]] = []
        if client.api_key:
            try:
                combined.extend(list_chat_models(client))
            except Exception as exc:
                warn(f"Could not load Gemini model list: {exc}")
        codex_models = list_codex_models()
        if codex_models:
            combined.extend(codex_models)
        live_models = list_live_models()
        if live_models:
            combined.extend(live_models)
        model_cache = combined
        return model_cache

    def print_model_list(show_all: bool = False) -> None:
        models = refresh_model_cache()
        if not models:
            warn("No chat models found.")
            return
        shown_models = apply_cooldown_state(apply_model_tags(
            filter_models_for_display(models, hidden_models, show_all=show_all),
            speed_tags,
            model_usage_counts,
        ))
        print()
        title("Available Models")
        current_uses = int(model_usage_counts.get(client.model, 0) or 0)
        if show_all:
            print(f"Showing full catalog: {len(shown_models)} models. Current model: {client.model} [uses: {current_uses}]")
        else:
            print(f"Showing recommended models: {len(shown_models)} models. Current model: {client.model} [uses: {current_uses}]")
        print()
        widths = build_model_table_widths(shown_models)
        for line in build_model_table_header(widths):
            print(line)
        if show_all:
            index = 1
            for group in ("Codex", "Live", "Stable", "Aliases", "Preview", "Gemma", "Image"):
                grouped_models = [m for m in shown_models if model_group(m) == group]
                if not grouped_models:
                    continue
                print(f"[{group}]")
                for model in grouped_models:
                    print(format_model_entry(index, model, client.model, widths=widths))
                    index += 1
                print()
        else:
            for index, model in enumerate(shown_models[:DEFAULT_MODEL_LIST_LIMIT], start=1):
                print(format_model_entry(index, model, client.model, widths=widths))
            if len(shown_models) > DEFAULT_MODEL_LIST_LIMIT:
                print()
                print("Tip: use /models all for the full catalog.")
        print()

    def get_recommended_models() -> List[Dict[str, Any]]:
        models = model_cache or refresh_model_cache()
        return apply_model_tags(
            filter_models_for_display(models, hidden_models, show_all=False),
            speed_tags,
            model_usage_counts,
        )

    def prune_model_cooldowns() -> None:
        expired = [name for name, until in model_cooldowns.items() if until <= _now()]
        for name in expired:
            model_cooldowns.pop(name, None)
            write_notification()

    def apply_cooldown_state(models: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        prune_model_cooldowns()
        decorated: List[Dict[str, Any]] = []
        for model in models:
            copy_model = dict(model)
            name = model_name(model)
            cooldown_text = format_cooldown_until(model_cooldowns.get(name))
            if cooldown_text:
                copy_model["_state"] = cooldown_text
            elif copy_model.get("_hidden"):
                copy_model["_state"] = "hidden"
            else:
                copy_model["_state"] = ""
            decorated.append(copy_model)
        return decorated

    def get_token_estimate() -> int:
        total_chars = len(system_instruction) if system_instruction else 0
        for msg in contents:
            for part in msg.get("parts", []):
                if "text" in part:
                    total_chars += len(str(part["text"]))
                elif "functionCall" in part:
                    total_chars += len(json.dumps(part["functionCall"]))
                elif "functionResponse" in part:
                    total_chars += len(json.dumps(part["functionResponse"]))
        return total_chars // 4

    def prompt_text() -> str:
        prune_model_cooldowns()
        acc = active_api_account if active_api_account else "api"
        prefix = f"{acc} -> {client.model}"
        cooldown_text = format_cooldown_until(model_cooldowns.get(client.model))
        if cooldown_text:
            prefix += f" [{cooldown_text}]"
        
        tok_count = last_turn_tokens if last_turn_tokens is not None else (get_token_estimate() if contents else 0)
        if tok_count > 0:
            prefix += f" [{_format_token_count(tok_count)}]"

        return _ansi_wrap(f"{prefix}> ", prompt_prefix_color)

    def persist_selection() -> None:
        nonlocal gui_font_size, gui_line_height
        account_name = active_api_account or saved_last_api_account
        if account_name:
            api_account_model_prefs[account_name] = {"failover_uses": max(0, int(failover_uses))}
        save_model_prefs(
            hidden_models,
            speed_tags,
            model_usage_counts,
            failover_uses,
            sorted(disabled_tools),
            aliases,
            client.model,
            account_name,
            system_instruction,
            tool_loop_limit,
            auto_failover_default,
            auto_failover_projects,
            api_account_model_prefs,
            prompt_fg,
            prompt_bg,
            prompt_prefix_color,
            gui_font_size,
            gui_line_height,
            device_mode,
            ssh_devices,
            codex_reasoning_effort,
            live_text_only,
        )

    def add_or_edit_ssh_device(existing_name: str = "") -> None:
        current = ssh_devices.get(existing_name, {})
        name = input(f"Device name [{existing_name or 'new'}]: ").strip() or existing_name
        connect_command = input(f"SSH command [{current.get('connect_command', '')}]: ").strip()
        connect_command = connect_command or str(current.get("connect_command") or "")

        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,31}", name):
            warn("Device name must be 1-32 letters, numbers, underscores, or hyphens, and start with a letter or number.")
            return
        try:
            connect_command = validate_ssh_connect_command(connect_command)
        except ValueError as exc:
            warn(str(exc))
            return
        ssh_devices[name] = {"connect_command": connect_command}
        if existing_name and existing_name != name:
            ssh_devices.pop(existing_name, None)
        persist_selection()
        info(f"Saved SSH device '{name}'.")

    def manage_ssh_devices() -> None:
        items: List[Dict[str, str]] = [{"action": "add", "name": "Add SSH device", "details": "Create a named connection"}]
        for name, device in sorted(ssh_devices.items(), key=lambda pair: pair[0].lower()):
            items.append({
                "action": "manage",
                "name": name,
                "details": device["connect_command"],
            })

        chosen = interactive_select(
            title_text="Manage SSH Devices",
            items=items,
            render_item=lambda item, index, selected=False: _ansi_wrap(
                f"{'>' if selected else ' '} {index + 1:>2}  {item['name']:<20} {item['details']}",
                "48;5;24;97" if selected else ("32" if item["action"] == "add" else "39"),
            ),
            footer_lines=["Select a device to view or modify it; Esc/Q cancels."],
        )
        if not chosen:
            return
        if chosen["action"] == "add":
            add_or_edit_ssh_device()
            return

        device_name = chosen["name"]
        device = ssh_devices.get(device_name, {})
        details = device.get("connect_command", "")
        actions = [
            {"action": "edit", "name": "Modify device", "details": details},
            {"action": "remove", "name": "Remove device", "details": "Delete saved connection"},
            {"action": "cancel", "name": "Back", "details": "Return to prompt"},
        ]
        action = interactive_select(
            title_text=f"SSH Device: {device_name}",
            items=actions,
            render_item=lambda item, index, selected=False: _ansi_wrap(
                f"{'>' if selected else ' '} {index + 1}. {item['name']}  {item['details']}",
                "48;5;24;97" if selected else "39",
            ),
            footer_lines=["Enter to select; Esc/Q to go back."],
        )
        if not action or action["action"] == "cancel":
            return
        if action["action"] == "edit":
            add_or_edit_ssh_device(device_name)
            return
        if input(f"Remove '{device_name}'? [y/N]: ").strip().lower() == "y":
            ssh_devices.pop(device_name, None)
            persist_selection()
            info(f"Removed SSH device '{device_name}'.")

    def add_api_account_interactive(provider: str = "gemini") -> None:
        nonlocal api_accounts, tavily_accounts, api_accounts_loaded, model_cache
        provider = provider.lower().strip() or "gemini"
        label = "Tavily" if provider == "tavily" else "Gemini"
        name = input(f"{label} API name: ").strip()
        if not name:
            warn("API name is required.")
            return
        key = input(f"{label} API key: ").strip()
        if not key:
            warn("API key is required.")
            return
        accounts = ensure_api_accounts_loaded()
        api_accounts = accounts
        if provider == "tavily":
            tavily_accounts[name] = key
            print(save_api_accounts(api_accounts, password=args.api_password, tavily_accounts=tavily_accounts))
            api_accounts_loaded = True
            info(f"Saved Tavily API account: {name}")
            return
        api_accounts[name] = key
        switch_api_account(name, key)
        client.api_key = api_key
        model_cache = []
        print(save_api_accounts(api_accounts, password=args.api_password, tavily_accounts=tavily_accounts))
        api_accounts_loaded = True
        persist_selection()
        info(f"Loaded Gemini API account: {name}")

    def load_api_account_by_name(chosen_name: str) -> None:
        nonlocal model_cache
        accounts = ensure_api_accounts_loaded()
        if not accounts:
            warn("No saved API accounts. Use /api to add one.")
            return
        if not chosen_name or chosen_name not in accounts:
            warn("Unknown API account name.")
            return
        switch_api_account(chosen_name, accounts[chosen_name])
        client.api_key = api_key
        model_cache = []
        persist_selection()
        info(f"Loaded Gemini API account: {chosen_name}")

    def record_model_usage(model_name_value: str, amount: int = 1) -> None:
        if not model_name_value or amount <= 0:
            return
        model_usage_counts[model_name_value] = int(model_usage_counts.get(model_name_value, 0) or 0) + amount
        persist_selection()
        acc_label = (
            "codex-cli"
            if is_codex_model(model_name_value)
            else ("gemini-live" if is_live_model(model_name_value) else (active_api_account or saved_last_api_account or "env"))
        )
        record_account_model_usage(acc_label, model_name_value, amount=amount)
        # Debug logging for usage tracking
        try:
            debug_log = Path(__file__).parent / "usage_debug.log"
            with open(debug_log, "a", encoding="utf-8") as f:
                import datetime
                f.write(f"{datetime.datetime.now()} | Model: {model_name_value} | Count: {model_usage_counts.get(model_name_value)} | From: CLI\n")
        except Exception:
            pass

    def retryable_account_error(message: str) -> bool:
        lowered = message.lower()
        return any(
            token in lowered
            for token in (
                "quota",
                "429",
                "rate limit",
                "too many requests",
                "resource exhausted",
                "resource has been exhausted",
                "limit exceeded",
                "exceeded your current quota",
                "high demand",
                "503",
                "service unavailable",
                "overloaded",
                "temporarily unavailable",
            )
        )

    def attempt_account_failover(failed_accounts: Set[str]) -> bool:
        nonlocal model_cache, failover_uses
        if not effective_auto_failover_enabled():
            return False
        accounts = ensure_api_accounts_loaded()
        if len(accounts) < 2:
            return False
        ordered_names = sorted(accounts.keys(), key=str.lower)
        current_name = active_api_account
        if current_name and current_name in ordered_names:
            start_index = ordered_names.index(current_name) + 1
            candidates = ordered_names[start_index:] + ordered_names[:start_index]
        else:
            candidates = ordered_names
        for candidate in candidates:
            if candidate == current_name or candidate in failed_accounts:
                continue
            prev_acc = current_name or "api"
            switch_api_account(candidate, accounts[candidate])
            client.api_key = api_key
            failover_uses += 1
            model_cache = []
            persist_selection()
            info(f"⚡ [Failover] Seamlessly switched API account: {prev_acc} ➔ {candidate}")
            return True
        return False

    def run_turn(user_text: str) -> None:
        nonlocal contents, codex_thread_id, last_turn_tokens, last_assistant_response_text, last_assistant_raw_markdown
        if is_live_model(client.model):
            contents.append(make_user_content_from_input(user_text, cwd))
            eff_system = get_effective_system_instruction(system_instruction, disabled_tools, ssh_devices)
            try:
                result = live_client.run_turn(
                    model=client.model,
                    contents=contents,
                    cwd=cwd,
                    system_instruction=eff_system,
                    tool_names=enabled_tool_names(disabled_tools, no_memory=args.no_memory),
                    tavily_accounts=ensure_tavily_accounts_loaded(),
                    max_tool_loops=tool_loop_limit,
                    text_only=live_text_only,
                    on_event=info,
                    on_error=error,
                )
                record_model_usage(client.model)
                raw_txt = str(result.get("text") or "").strip()
                rendered = render_markdown_text(raw_txt) if raw_txt else ""
                if raw_txt:
                    last_assistant_raw_markdown = raw_txt
                    last_assistant_response_text = rendered
                    print()
                    if args.raw_output:
                        print("\n__APP_RESPONSE_BEGIN__")
                        print(raw_txt)
                        print("__APP_RESPONSE_END__\n")
                    else:
                        print(rendered)
                    print()
                    contents.append({"role": "model", "parts": [{"text": raw_txt}]})
            except KeyboardInterrupt:
                print()
                warn("Interrupted by user.")
            except RuntimeError as exc:
                error(str(exc))
            finally:
                auto_save_session()
                write_notification()
            return

        if is_codex_model(client.model):
            expanded_prompt = expand_at_file_prompt(user_text, cwd)
            contents.append(make_user_content(user_text))
            eff_system = get_effective_system_instruction(system_instruction, disabled_tools, ssh_devices)
            try:
                result = codex_client.run_turn(
                    model=client.model,
                    prompt=expanded_prompt,
                    cwd=cwd,
                    system_instruction=eff_system,
                    thread_id=codex_thread_id,
                    reasoning_effort=codex_reasoning_effort,
                    enable_mcp=not args.no_tools,
                    no_memory=args.no_memory,
                    raw_output=args.raw_output,
                    on_event=info,
                )
                record_model_usage(client.model)
                if result.get("thread_id"):
                    codex_thread_id = str(result["thread_id"])
                if result.get("tokens"):
                    last_turn_tokens = int(result["tokens"])
                raw_txt = str(result.get("text") or "").strip()
                rendered = render_markdown_text(raw_txt) if raw_txt else ""
                if raw_txt:
                    last_assistant_raw_markdown = raw_txt
                    last_assistant_response_text = rendered
                    print()
                    if args.raw_output:
                        print("\n__APP_RESPONSE_BEGIN__")
                        print(raw_txt)
                        print("__APP_RESPONSE_END__\n")
                    else:
                        print(rendered)
                    print()
                    contents.append({"role": "model", "parts": [{"text": raw_txt}]})
            except KeyboardInterrupt:
                print()
                warn("Interrupted by user.")
            except RuntimeError as exc:
                error(str(exc))
            finally:
                auto_save_session()
                write_notification()
            return

        contents.append(make_user_content_from_input(user_text, cwd))
        failed_accounts: Set[str] = set()

        try:
            for _ in range(tool_loop_limit):
                eff_system = get_effective_system_instruction(system_instruction, disabled_tools, ssh_devices)
                try:
                    response = client.generate(
                        contents=contents,
                        system_instruction=eff_system,
                        tool_names=enabled_tool_names(disabled_tools, no_memory=args.no_memory),
                        temperature=args.temperature,
                        max_output_tokens=args.max_output_tokens,
                    )
                    record_model_usage(client.model)
                    usage = response.get("usageMetadata", {})
                    if isinstance(usage, dict) and "totalTokenCount" in usage:
                        last_turn_tokens = int(usage["totalTokenCount"])
                except RuntimeError as exc:
                    msg = str(exc).strip()
                    if active_api_account:
                        failed_accounts.add(active_api_account)
                    
                    # Seamless failover: silently transition to the next account without error dumps
                    if retryable_account_error(msg) and attempt_account_failover(failed_accounts):
                        continue

                    # Only show error if failover was disabled, exhausted, or error is not retryable
                    error(msg)
                    retry_match = re.search(r"Please retry in ([0-9]+(?:\.[0-9]+)?)s", msg, re.IGNORECASE)
                    if retry_match:
                        model_cooldowns[client.model] = _now() + dt.timedelta(minutes=1)
                        warn(f"Cooldown set for {client.model}: {format_cooldown_until(model_cooldowns.get(client.model))}")
                    if retryable_account_error(msg):
                        warn("All available API accounts failed or were rate-limited. Try /mm to pick another model or /api to check accounts.")
                    return
                candidates = response.get("candidates", [])
                if not candidates:
                    error("Gemini returned no candidates.")
                    return

                content_obj = candidates[0].get("content", {})
                parts = content_obj.get("parts", [])
                raw_txt = extract_model_raw_text(parts)
                text = render_model_parts(parts)
                if text:
                    last_assistant_response_text = text
                    last_assistant_raw_markdown = raw_txt
                    print()
                    if args.raw_output:
                        print("\n__APP_RESPONSE_BEGIN__")
                        print(raw_txt)
                        print("__APP_RESPONSE_END__\n")
                    else:
                        print(text)
                    print()

                function_calls = extract_function_calls(parts)
                if not function_calls:
                    contents.append(content_obj)
                    return

                contents.append(content_obj)
                responses: List[Dict[str, Any]] = []
                extra_vision_parts: List[Dict[str, Any]] = []

                for function_call in function_calls:
                    name = function_call.get("name", "")
                    call_args = function_call.get("args", {}) or {}
                    info(format_tool_call(name, call_args))
                    result = execute_tool(
                        name,
                        call_args,
                        cwd,
                        ensure_tavily_accounts_loaded(),
                        current_turn_idx=len(contents),
                    )
                    responses.append(
                        {
                            "functionResponse": {
                                "name": name,
                                "response": {"result": result},
                            }
                        }
                    )

                    # Automatically attach screenshot image to turn so Gemini instantly sees the screen
                    if name == "take_screenshot":
                        match = re.search(r"Screenshot captured:\s*(.+?)\s*\(Resolution:", result)
                        if not match:
                            match = re.search(r"Screenshot captured:\s*([^\s(]+)", result)
                        if match:
                            sc_file = Path(match.group(1).strip())
                            if sc_file.exists():
                                _, inline_part = inspect_image_file(sc_file)
                                if inline_part:
                                    extra_vision_parts.append(inline_part)
                    elif name == "inspect_image":
                        fp_raw = call_args.get("filepath", "")
                        if fp_raw:
                            _, inline_part = inspect_image_file(resolve_path(str(fp_raw), cwd))
                            if inline_part:
                                extra_vision_parts.append(inline_part)

                    formatted_res = format_tool_result(result)
                    if result.lower().startswith("error") or "error:" in result.lower():
                        error(formatted_res)
                    else:
                        info(formatted_res)

                contents.append({"role": "user", "parts": responses + extra_vision_parts})

            warn(f"Reached the maximum tool-call loop depth ({tool_loop_limit}).")
        except KeyboardInterrupt:
            print()
            warn("Interrupted by user.")
        finally:
            auto_save_session()
            write_notification()

    if args.gui:
        if not PYQT6_AVAILABLE:
            error("PyQt6 is required for GUI mode. Please run: pip install PyQt6")
            return 1

        initial_prompt = args.prompt or (" ".join(args.startup_args).strip() if args.startup_args else "")
        initial_output = ""
        
        if initial_prompt:
            info(f"Running query for GUI output: {initial_prompt}")
            run_turn(initial_prompt)
            initial_output = last_assistant_raw_markdown or strip_ansi(last_assistant_response_text) or "No text output generated."

        def gui_query_handler(prompt_text_in: str) -> str:
            nonlocal last_assistant_response_text, last_assistant_raw_markdown, tool_loop_limit
            # Sync active model from GUI settings to client before running turn
            if gui_window and hasattr(gui_window, "model_name_val") and gui_window.model_name_val:
                client.model = gui_window.model_name_val
            last_assistant_response_text = ""
            last_assistant_raw_markdown = ""
            run_turn(prompt_text_in)
            return last_assistant_raw_markdown or strip_ansi(last_assistant_response_text) or "Done."

        app = QApplication.instance() or QApplication(sys.argv)
        gui_window = CyberpunkOutputGui(
            initial_output=initial_output,
            prompt="",
            model_name_val=client.model,
            on_send_callback=gui_query_handler,
        )
        gui_window.show()
        try:
            app.exec()
        except (KeyboardInterrupt, SystemExit):
            pass
        return 0
    elif args.prompt:
        run_turn(args.prompt)
    else:
        command_history: List[str] = load_prompt_history()
        # Create one InMemoryHistory pre-seeded with saved entries so arrow-key
        # navigation works immediately and accumulates across the whole session.
        repl_pt_history = InMemoryHistory(list(command_history)) if InMemoryHistory is not None else None
        # Create one PromptSession reused every turn so the terminal stays
        # stable and the completer/history are not rebuilt on each prompt.
        repl_pt_session = build_repl_prompt_session(
            prompt_text,
            repl_pt_history,
            cwd=cwd,
            prompt_fg=prompt_fg,
            prompt_bg=prompt_bg,
            prompt_prefix_color=prompt_prefix_color,
        )
        while True:
            try:
                user_input = read_dynamic_prompt(
                    prompt_text,
                    command_history,
                    cwd=cwd,
                    prompt_fg=prompt_fg,
                    prompt_bg=prompt_bg,
                    device_mode=device_mode,
                    pt_history=repl_pt_history,
                    pt_session=repl_pt_session,
                ).strip()
            except (EOFError, KeyboardInterrupt):
                print()
                break

            if not user_input:
                user_input = "continue"
                info("continue")
            append_prompt_history(user_input, command_history)
            # Keep the prompt_toolkit history object in sync so newly submitted
            # prompts are immediately available via Up arrow in the same session.
            if repl_pt_history is not None:
                repl_pt_history.append_string(user_input)
            if user_input.startswith("/"):
                command, _, remainder = user_input.partition(" ")
                command = command.lower()
                remainder = remainder.strip()

                if command in {"/exit", "/quit"}:
                    break
                if command == "/help":
                    print_help()
                    continue
                if command == "/device":
                    if not remainder:
                        info(f"Detected terminal environment: {device_mode} (automatic at startup).")
                    else:
                        warn("Terminal environment is detected automatically; use /device to view it.")
                    continue
                if command == "/add_device":
                    try:
                        device_args = shlex.split(remainder, posix=True)
                    except ValueError as exc:
                        warn(f"Could not parse device details: {exc}")
                        continue
                    if not device_args:
                        manage_ssh_devices()
                        continue
                    subcommand = device_args[0].lower()
                    if subcommand == "list":
                        if not ssh_devices:
                            info("No named SSH devices saved yet.")
                        for device_name, device in sorted(ssh_devices.items(), key=lambda pair: pair[0].lower()):
                            info(f"{device_name}: {device['connect_command']}")
                        continue
                    if subcommand == "edit":
                        if len(device_args) != 2 or device_args[1] not in ssh_devices:
                            warn("Usage: /add_device edit <saved-name>")
                        else:
                            add_or_edit_ssh_device(device_args[1])
                        continue
                    if subcommand == "remove":
                        if len(device_args) != 2:
                            warn("Usage: /add_device remove <name>")
                        elif device_args[1] not in ssh_devices:
                            warn(f"No saved device named '{device_args[1]}'.")
                        elif input(f"Remove '{device_args[1]}'? [y/N]: ").strip().lower() == "y":
                            del ssh_devices[device_args[1]]
                            persist_selection()
                            info(f"Removed SSH device '{device_args[1]}'.")
                        continue
                    if subcommand == "add":
                        if len(device_args) != 1:
                            warn("Use /add_device add, then enter the device name and SSH connection command.")
                        else:
                            add_or_edit_ssh_device()
                        continue
                    warn("Usage: /add_device [list|add|edit <name>|remove <name>]")
                    continue
                if command in {"/setting", "/settings"}:
                    presets = [
                        {"name": "Classic Red", "fg": "ansired", "bg": ""},
                        {"name": "Matrix Green", "fg": "ansibrightgreen", "bg": ""},
                        {"name": "Cyber Cyan", "fg": "ansibrightcyan", "bg": ""},
                        {"name": "Solar Yellow", "fg": "ansibrightyellow", "bg": ""},
                        {"name": "Royal Purple", "fg": "ansimagenta", "bg": ""},
                        {"name": "Ocean Bar", "fg": "#ffffff", "bg": "#005f87"},
                        {"name": "Fire Bar", "fg": "#ffffff", "bg": "#870000"},
                        {"name": "Neon Dark Bar", "fg": "#00ffaf", "bg": "#262626"},
                    ]
                    fg_colors = [
                        {"name": "Red", "value": "ansired"},
                        {"name": "Bright Red", "value": "ansibrightred"},
                        {"name": "Green", "value": "ansigreen"},
                        {"name": "Bright Green", "value": "ansibrightgreen"},
                        {"name": "Cyan", "value": "ansibrightcyan"},
                        {"name": "Yellow", "value": "ansibrightyellow"},
                        {"name": "Magenta", "value": "ansimagenta"},
                        {"name": "White", "value": "ansiwhite"},
                        {"name": "Custom Hex / Name", "value": "custom"},
                    ]
                    bg_colors = [
                        {"name": "None (Transparent)", "value": ""},
                        {"name": "Dark Gray Bar", "value": "#262626"},
                        {"name": "Navy Blue Bar", "value": "#005f87"},
                        {"name": "Dark Red Bar", "value": "#5f0000"},
                        {"name": "Dark Green Bar", "value": "#005f00"},
                        {"name": "Dark Purple Bar", "value": "#3a005f"},
                        {"name": "Custom Hex / Name", "value": "custom"},
                    ]
                    while True:
                        s_items = [
                            {"key": "preset", "title": "Preset Color Themes", "desc": "1-click ready-made themes"},
                            {"key": "fg", "title": "Prompt Foreground Color (FG)", "desc": f"Current: {prompt_fg}"},
                            {"key": "bg", "title": "Prompt Background Color (BG)", "desc": f"Current: {prompt_bg or 'none'}"},
                            {"key": "loops", "title": "Tool Loop Limit", "desc": f"Current: {tool_loop_limit}"},
                            {"key": "failover", "title": "Auto Failover Settings", "desc": f"Current: {format_auto_failover_status()}"},
                        ]
                        def render_settings_item(item: Dict[str, Any], idx: int, sel: bool = False) -> str:
                            marker = ">" if sel else " "
                            row = f"{marker} {idx + 1:>2}. {item['title']:<32}  {item['desc']}"
                            if sel:
                                return _ansi_wrap(row, "48;5;24;97")
                            return row

                        c_setting = interactive_select(
                            title_text="",
                            items=s_items,
                            render_item=render_settings_item,
                            header_lines=None,
                            dynamic_footer=None,
                            footer_lines=["  Use Up/Down to navigate, Enter to select, Esc/Q to exit."],
                            instructions="",
                        )
                        if not c_setting:
                            break
                        sk = c_setting["key"]
                        if sk == "preset":
                            def render_preset(p_item: Dict[str, Any], idx: int, sel: bool = False) -> str:
                                marker = ">" if sel else " "
                                bg_d = f"bg:{p_item['bg']}" if p_item['bg'] else "transparent"
                                row = f"{marker} {idx + 1:>2}. {p_item['name']:<20}  (FG: {p_item['fg']}, BG: {bg_d})"
                                if sel:
                                    return _ansi_wrap(row, "48;5;24;97")
                                return row
                            c_p = interactive_select(
                                title_text="",
                                items=presets,
                                render_item=render_preset,
                                header_lines=None,
                                footer_lines=["  Press Enter to apply preset theme, Esc to cancel."],
                                instructions="",
                            )
                            if c_p:
                                prompt_fg = c_p["fg"]
                                prompt_bg = c_p["bg"]
                                persist_selection()
                                info(f"Applied theme '{c_p['name']}' (FG: {prompt_fg}, BG: {prompt_bg or 'none'})")
                        elif sk == "fg":
                            def render_fg(f_item: Dict[str, Any], idx: int, sel: bool = False) -> str:
                                marker = ">" if sel else " "
                                row = f"{marker} {idx + 1:>2}. {f_item['name']:<20}  ({f_item['value']})"
                                if sel:
                                    return _ansi_wrap(row, "48;5;24;97")
                                return row
                            c_f = interactive_select(
                                title_text="",
                                items=fg_colors,
                                render_item=render_fg,
                                header_lines=None,
                                footer_lines=["  Press Enter to select color, Esc to cancel."],
                                instructions="",
                            )
                            if c_f:
                                if c_f["value"] == "custom":
                                    val = input("Enter custom color (e.g. #ff0055, ansigreen, ansicyan): ").strip()
                                    if val:
                                        prompt_fg = val
                                        persist_selection()
                                        info(f"Set prompt text color to '{val}'")
                                else:
                                    prompt_fg = c_f["value"]
                                    persist_selection()
                                    info(f"Set prompt text color to '{prompt_fg}'")
                        elif sk == "bg":
                            def render_bg(b_item: Dict[str, Any], idx: int, sel: bool = False) -> str:
                                marker = ">" if sel else " "
                                val_s = b_item['value'] or "none"
                                row = f"{marker} {idx + 1:>2}. {b_item['name']:<22}  ({val_s})"
                                if sel:
                                    return _ansi_wrap(row, "48;5;24;97")
                                return row
                            c_b = interactive_select(
                                title_text="",
                                items=bg_colors,
                                render_item=render_bg,
                                header_lines=None,
                                footer_lines=["  Press Enter to select background color, Esc to cancel."],
                                instructions="",
                            )
                            if c_b:
                                if c_b["value"] == "custom":
                                    val = input("Enter custom background (e.g. #262626, ansiblue): ").strip()
                                    prompt_bg = val
                                    persist_selection()
                                    info(f"Set prompt background color to '{val or 'none'}'")
                                else:
                                    prompt_bg = c_b["value"]
                                    persist_selection()
                                    info(f"Set prompt background color to '{prompt_bg or 'none'}'")
                        elif sk == "loops":
                            val = input(f"Enter tool loop limit (current: {tool_loop_limit}): ").strip()
                            if val:
                                try:
                                    n = int(val)
                                    if n > 0:
                                        tool_loop_limit = n
                                        persist_selection()
                                        info(f"Tool loop limit updated to {tool_loop_limit}")
                                except ValueError:
                                    warn("Invalid number.")
                        elif sk == "failover":
                            f_items = [
                                {
                                    "key": "global",
                                    "title": "Global Default (All New Projects)",
                                    "desc": f"Current: {'ON' if auto_failover_default else 'OFF'} (Applies to all new projects)",
                                },
                                {
                                    "key": "project",
                                    "title": "Current Project Setting",
                                    "desc": f"Current: {'INHERIT' if current_project_auto_failover_state() is None else ('ON' if current_project_auto_failover_state() else 'OFF')}",
                                },
                                {
                                    "key": "picker",
                                    "title": "Full Failover Scope Manager",
                                    "desc": "Manage Project, Session, and Global scopes together",
                                },
                            ]
                            c_f = interactive_select(
                                title_text="",
                                items=f_items,
                                render_item=render_settings_item,
                                header_lines=None,
                                dynamic_footer=None,
                                footer_lines=["  Use Up/Down to navigate, Enter to select, Esc to return."],
                                instructions="",
                            )
                            if c_f:
                                if c_f["key"] == "global":
                                    auto_failover_default = not auto_failover_default
                                    persist_selection()
                                    info(f"Global failover default set to {'ON' if auto_failover_default else 'OFF'} for all new projects.")
                                elif c_f["key"] == "project":
                                    curr = current_project_auto_failover_state()
                                    if curr is None:
                                        set_project_auto_failover(True)
                                    elif curr is True:
                                        set_project_auto_failover(False)
                                    else:
                                        clear_project_auto_failover()
                                    info(failover_status_line())
                                elif c_f["key"] == "picker":
                                    chosen_f = pick_failover_interactive(
                                        current_project_auto_failover_state(),
                                        auto_failover_session_override,
                                        auto_failover_default,
                                    )
                                    if chosen_f is not None:
                                        apply_failover_picker_state(chosen_f)
                                        info(failover_status_line())
                    continue
                if command == "/reset":
                    contents = []
                    codex_thread_id = None
                    last_turn_tokens = None
                    info("Conversation cleared.")
                    continue
                if command in {"/summ", "/summarize", "/compact"}:
                    if is_codex_model(client.model):
                        warn("Codex CLI manages its own thread context. Use /reset or /codex reset to start a fresh thread.")
                        continue
                    if not contents:
                        warn("No conversation history to summarize.")
                        continue

                    old_tokens = last_turn_tokens if last_turn_tokens is not None else get_token_estimate()
                    old_msg_count = len(contents)

                    # Build transcript summary from contents
                    conv_lines: List[str] = []
                    for msg in contents:
                        role = msg.get("role", "unknown")
                        for part in msg.get("parts", []):
                            if isinstance(part, dict):
                                if "text" in part:
                                    t = str(part["text"]).strip()
                                    if t:
                                        conv_lines.append(f"{role.upper()}: {t}")
                                elif "functionCall" in part:
                                    fc = part["functionCall"]
                                    fname = fc.get("name", "tool")
                                    conv_lines.append(f"TOOL_CALL [{fname}]")
                                elif "functionResponse" in part:
                                    fr = part["functionResponse"]
                                    fname = fr.get("name", "tool")
                                    res_str = str(fr.get("response", {}).get("result", ""))[:300]
                                    conv_lines.append(f"TOOL_RESULT [{fname}]: {res_str}")

                    full_history_text = "\n".join(conv_lines)
                    if not full_history_text.strip():
                        warn("Conversation history has no text or tool data to summarize.")
                        continue

                    info(f"Summarizing conversation ({old_msg_count} messages, ~{_format_token_count(old_tokens)} tokens)...")

                    summarizer_prompt = (
                        "You are an expert context compression assistant. "
                        "Summarize the preceding conversation and tool executions into a comprehensive, structured briefing. "
                        "Retain all critical information: "
                        "1. Key user goals, requirements, preferences, and decisions made. "
                        "2. Files modified, created, or read, along with key code changes or findings. "
                        "3. Current task state, ongoing work, unresolved questions, and next steps. "
                        "Write concisely using bullet points and Markdown headings. "
                        "Do NOT lose essential technical facts or context needed for future turns.\n\n"
                        f"CONVERSATION HISTORY TO COMPACT:\n\n{full_history_text}"
                    )

                    try:
                        sum_client = GeminiClient(client.api_key, client.model)
                        sum_res = sum_client.generate(
                            contents=[make_user_content(summarizer_prompt)],
                            system_instruction="You are a precise technical summarizer. Output only the structured markdown summary.",
                            tool_names=[],
                            temperature=0.2,
                            max_output_tokens=2048,
                        )
                        cands = sum_res.get("candidates", [])
                        if not cands:
                            error("Failed to generate summary: model returned no candidates.")
                            continue

                        summary_markdown = extract_model_raw_text(cands[0].get("content", {}).get("parts", []))
                        if not summary_markdown.strip():
                            error("Failed to generate summary: received empty response.")
                            continue

                        # 1. Force flush & archive the full uncompacted transcript to disk first
                        TRANSCRIPTS_DIR.mkdir(parents=True, exist_ok=True)
                        if current_session_path is None:
                            current_session_path = TRANSCRIPTS_DIR / f"session_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}.json"

                        pre_summary_state = {
                            "model": client.model,
                            "system_instruction": system_instruction,
                            "project_root": str(cwd),
                            "disabled_tools": sorted(disabled_tools),
                            "contents": list(contents),
                            "tool_loop_limit": tool_loop_limit,
                            "custom_title": f"Pre-Summary ({old_msg_count} msgs, ~{_format_token_count(old_tokens)} tokens)",
                        }
                        save_transcript(current_session_path, pre_summary_state)
                        old_session_file = current_session_path.name

                        # 2. Reset session path so summary starts in its own new separate transcript file
                        current_session_path = TRANSCRIPTS_DIR / f"session_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}_compact.json"

                        # 3. Replace active conversation contents with the compressed summary turn
                        contents = [
                            make_user_content(
                                "[SYSTEM CONTEXT / CONVERSATION SUMMARY]\n\n"
                                "The previous conversation has been compacted to save tokens. "
                                "Here is the comprehensive context and history summary of all work done so far:\n\n"
                                f"{summary_markdown}\n\n"
                                "---\nUse the summary above as full context for all subsequent questions and instructions."
                            ),
                            {
                                "role": "model",
                                "parts": [
                                    {"text": "Understood. I have loaded the conversation summary into working memory and am ready to proceed with full context."}
                                ]
                            }
                        ]

                        last_turn_tokens = None
                        new_tokens = get_token_estimate()
                        saved_tokens = max(0, old_tokens - new_tokens)
                        pct = int((saved_tokens / old_tokens * 100)) if old_tokens > 0 else 0

                        info("=" * 60)
                        info(f"✓ CONVERSATION COMPACTED SUCCESSFULLY")
                        info(f"  Archived Full Session : {old_session_file}")
                        info(f"  New Compact Session   : {current_session_path.name}")
                        info(f"  Messages              : {old_msg_count} -> {len(contents)}")
                        info(f"  Tokens                : ~{_format_token_count(old_tokens)} -> ~{_format_token_count(new_tokens)} (~{pct}% saved)")
                        info("=" * 60)
                        auto_save_session()
                        persist_selection()
                    except Exception as exc:
                        error(f"Error during summarization: {exc}")
                    continue
                if command in {"/mm", "/test"}:
                    # Reload model_usage_counts from file to pick up external updates (e.g., from Gemini Live app)
                    try:
                        fresh_prefs = load_model_prefs()
                        model_usage_counts.clear()
                        model_usage_counts.update(fresh_prefs.get("model_usage_counts", {}))
                    except Exception:
                        pass  # If reload fails, continue with cached values
                    # A session started directly on Codex intentionally skips Gemini
                    # account loading at startup. Load the saved account lazily when
                    # the user asks for the shared Gemini/Codex picker or Gemini tests.
                    if not client.api_key:
                        accounts = ensure_api_accounts_loaded()
                        if accounts:
                            account_name = (
                                saved_last_api_account
                                if saved_last_api_account in accounts
                                else first_api_account_name(accounts)
                            )
                            if account_name:
                                switch_api_account(account_name, accounts[account_name])
                                client.api_key = api_key
                    if not model_cache:
                        refresh_model_cache()
                    if command == "/test" or remainder.lower() in {"test", "test all"}:
                        if not client.api_key:
                            warn("Gemini models cannot be tested until a Gemini API account is loaded. Use /api to load one.")
                            continue
                        failed_models = test_all_models(client, model_cache)
                        speed_tags.update(getattr(test_all_models, "last_speed_tags", {}))
                        passed_models = list(getattr(test_all_models, "last_passed_models", []))
                        for model_name_value in passed_models:
                            model_usage_counts[model_name_value] = int(model_usage_counts.get(model_name_value, 0) or 0) + 1
                        passed_set = set(passed_models)
                        passing_model_defs = [m for m in model_cache if model_name(m) in passed_set]
                        info(sync_pi_failover_models(passing_model_defs))
                        info(write_working_models(passing_model_defs, model_usage_counts))
                        unhidden_count = sum(1 for m in hidden_models if m in passed_set)
                        if unhidden_count:
                            hidden_models = [m for m in hidden_models if m not in passed_set]
                        hide_candidates = list(getattr(test_all_models, "last_hide_candidates", []))
                        hide_candidate_set = set(hide_candidates)
                        keep_visible = set(failed_models) - hide_candidate_set
                        hidden_models = [m for m in hidden_models if m not in keep_visible]
                        hidden_set = set(hidden_models)
                        new_hidden = [m for m in hide_candidates if m not in hidden_set]
                        if new_hidden:
                            hidden_models.extend(new_hidden)
                        persist_selection()
                        if unhidden_count:
                            info(f"Restored {unhidden_count} passing model(s).")
                        if new_hidden:
                            info(f"Auto-hidden {len(new_hidden)} unsupported model(s).")
                        if keep_visible:
                            info(f"Kept {len(keep_visible)} model(s) visible because failures may be temporary or account-related.")
                        continue
                    if remainder:
                        chosen = choose_model_from_list(model_cache, remainder)
                        if chosen:
                            client.model = chosen
                            info(f"Model set to {client.model}")
                            persist_selection()
                        else:
                            warn("Unknown model selection. Use /mm to pick from the list or /test.")
                    else:
                        # Get raw models without tags applied yet
                        raw_models = [
                            m for m in filter_models_for_display(model_cache, hidden_models, show_all=True)
                            if not m.get("_hidden")
                        ]
                        
                        chosen = pick_model_interactive(
                            raw_models,
                            client.model,
                            title_text="Select Model",
                            model_cooldowns=model_cooldowns,
                            model_usage_counts_ref=model_usage_counts,  # Pass reference for live refresh
                            speed_tags_ref=speed_tags,  # Pass speed tags for re-tagging on refresh
                        )
                        if chosen:
                            client.model = chosen
                            info(f"Model set to {client.model}")
                            persist_selection()
                    continue
                if command == "/paint":
                    msg = os_launch_screen_paint()
                    if msg.startswith("Error"):
                        error(msg)
                    else:
                        info(msg)
                    continue
                if command == "/live":
                    arg_val = remainder.strip().lower()
                    if arg_val in {"text", "text-only", "text_only", "on"}:
                        live_text_only = True
                        persist_selection()
                        info("Gemini Live mode set to: text-only (strict pure data/text output).")
                    elif arg_val in {"voice", "audio", "normal", "off"}:
                        live_text_only = False
                        persist_selection()
                        info("Gemini Live mode set to: voice/conversational.")
                    elif arg_val == "toggle":
                        live_text_only = not live_text_only
                        persist_selection()
                        info(f"Gemini Live mode set to: {'text-only' if live_text_only else 'voice/conversational'}.")
                    else:
                        mode_label = "text-only" if live_text_only else "voice/conversational"
                        info(f"Gemini Live mode: {mode_label} (usage: /live text | voice | toggle)")
                    continue
                if command in {"/codex", "/effort"}:
                    def _pick_or_set_codex_effort(raw_level: str) -> None:
                        nonlocal codex_reasoning_effort
                        level = raw_level.strip().lower()
                        if level:
                            if level in CODEX_REASONING_EFFORTS:
                                codex_reasoning_effort = level
                                persist_selection()
                                info(f"Codex reasoning effort set to: {codex_reasoning_effort}")
                            else:
                                warn(f"Usage: /effort <{'|'.join(CODEX_REASONING_EFFORTS)}> (current: {codex_reasoning_effort})")
                            return
                        effort_items = [
                            {"id": "low", "desc": "Fastest, minimal reasoning"},
                            {"id": "medium", "desc": "Balanced speed and reasoning (default)"},
                            {"id": "high", "desc": "Deeper reasoning for harder tasks"},
                            {"id": "xhigh", "desc": "Extra-high reasoning depth"},
                            {"id": "max", "desc": "Maximum reasoning effort"},
                        ]
                        def _render_effort(item: Dict[str, Any], _idx: int, selected: bool = False) -> str:
                            eid = item["id"]
                            active = "*" if eid == codex_reasoning_effort else " "
                            marker = ">" if selected else " "
                            row = f"{marker} {active} {eid:<8}  {item['desc']}"
                            if selected:
                                return _ansi_wrap(row, "48;5;24;97")
                            if eid == codex_reasoning_effort:
                                return _ansi_wrap(row, "32")
                            return row
                        chosen_eff = interactive_select(
                            title_text="Select Codex Reasoning Effort",
                            items=effort_items,
                            render_item=_render_effort,
                            header_lines=["    Effort    Description"],
                            dynamic_footer=None,
                            footer_lines=[f"  Current: {codex_reasoning_effort} | Up/Down to choose, Enter to save, Esc/Q to cancel."],
                            instructions="",
                        )
                        if chosen_eff:
                            codex_reasoning_effort = chosen_eff["id"]
                            persist_selection()
                            info(f"Codex reasoning effort set to: {codex_reasoning_effort}")

                    if command == "/effort":
                        _pick_or_set_codex_effort(remainder)
                        continue

                    sub_parts = remainder.split(maxsplit=1)
                    sub = sub_parts[0].lower() if sub_parts else "status"
                    sub_arg = sub_parts[1].strip().lower() if len(sub_parts) > 1 else ""
                    if sub == "reset":
                        codex_thread_id = None
                        info("Codex thread reset. Next Codex turn will start a fresh thread.")
                    elif sub == "effort":
                        _pick_or_set_codex_effort(sub_arg)
                    else:
                        bin_path = codex_client.codex_bin or find_codex_binary()
                        info(f"Codex binary: {bin_path or 'not found'}")
                        info(f"Codex version: {get_codex_version(bin_path)}")
                        info(f"Reasoning effort: {codex_reasoning_effort}")
                        info(f"MCP bridge: {CODEX_MCP_SERVER_SCRIPT} ({'ready' if CODEX_MCP_SERVER_SCRIPT.exists() else 'missing'})")
                        info(f"Active thread ID: {codex_thread_id or '(new on next turn)'}")
                        info("Mode: --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check")
                    continue
                if command == "/testapi":
                    if is_codex_model(client.model):
                        warn("Currently on a Codex CLI model. Switch to a Gemini model with /mm before running /testapi.")
                        continue
                    if is_live_model(client.model):
                        warn("Currently on a Gemini Live model. Switch to a standard Gemini model with /mm before running /testapi.")
                        continue
                    accounts = ensure_api_accounts_loaded()
                    print(f"Testing API accounts with selected model: {client.model}")
                    if not accounts:
                        warn("No saved API accounts found. Add one with /addapi.")
                        continue
                    passed = 0
                    for account_name, account_key in accounts.items():
                        try:
                            result = test_model(GeminiClient(account_key, client.model), client.model)
                            print(f"  PASS  {account_name} ({result.strip()[:80]})")
                            passed += 1
                        except Exception as exc:
                            print(f"  FAIL  {account_name}: {str(exc).replace(chr(10), ' ')[:160]}")
                    print(f"API check complete: {passed}/{len(accounts)} accounts passed for {client.model}.")
                    continue
                if command == "/usage":
                    show_usage_interactive(remainder, active_account=active_api_account)
                    continue
                if command == "/api":
                    accounts = ensure_api_accounts_loaded()
                    if remainder:
                        load_api_account_by_name(remainder)
                        continue
                    chosen_api = pick_api_account_interactive(
                        accounts,
                        ensure_tavily_accounts_loaded(),
                        active_api_account,
                        api_account_model_prefs,
                    )
                    if not chosen_api:
                        continue
                    if chosen_api["action"] == "add":
                        add_api_account_interactive(chosen_api["provider"])
                    elif chosen_api["provider"] == "tavily":
                        info(f"Tavily API account saved: {chosen_api['name']}")
                    else:
                        load_api_account_by_name(chosen_api["name"])
                    continue
                if command == "/loops":
                    if not remainder:
                        info(f"Current tool loop limit: {tool_loop_limit}")
                    else:
                        try:
                            new_limit = int(remainder)
                            if new_limit < 1:
                                raise ValueError
                        except ValueError:
                            warn("Usage: /loops <positive number>")
                            continue
                        tool_loop_limit = new_limit
                        persist_selection()
                        info(f"Tool loop limit set to {tool_loop_limit}")
                    continue
                if command == "/failover":
                    parts = remainder.lower().split()
                    if not parts:
                        chosen = pick_failover_interactive(
                            current_project_auto_failover_state(),
                            auto_failover_session_override,
                            auto_failover_default,
                        )
                        if chosen is None:
                            continue
                        apply_failover_picker_state(chosen)
                        info(failover_status_line())
                        continue
                    if len(parts) == 1 and parts[0] in {"status", "show"}:
                        info(failover_status_line())
                        info(f"Global default: {'on' if auto_failover_default else 'off'}")
                        project_setting = current_project_auto_failover_state()
                        info(
                            "Project override: "
                            + ("none" if project_setting is None else ("on" if project_setting else "off"))
                        )
                        info(
                            "Session override: "
                            + (
                                "none"
                                if auto_failover_session_override is None
                                else ("on" if auto_failover_session_override else "off")
                            )
                        )
                        continue
                    if len(parts) == 1 and parts[0] in {"on", "off"}:
                        set_project_auto_failover(parts[0] == "on")
                        info(f"Auto failover set to {'on' if effective_auto_failover_enabled() else 'off'} for this project.")
                        continue
                    if len(parts) == 1 and parts[0] in {"clear", "reset"}:
                        clear_project_auto_failover()
                        info(f"Auto failover reset to {'on' if effective_auto_failover_enabled() else 'off'} from the global default.")
                        continue
                    if len(parts) == 2 and parts[0] == "session" and parts[1] in {"on", "off"}:
                        set_session_auto_failover(parts[1] == "on")
                        info(f"Auto failover session override set to {'on' if effective_auto_failover_enabled() else 'off'}.")
                        continue
                    if len(parts) == 2 and parts[0] in {"default", "global"} and parts[1] in {"on", "off"}:
                        auto_failover_default = parts[1] == "on"
                        set_session_auto_failover(None)
                        persist_selection()
                        info(f"Auto failover global default set to {'on' if auto_failover_default else 'off'}.")
                        continue
                    warn("Usage: /failover [status|on|off|clear|reset|session on|session off|default on|default off]")
                    continue
                if command == "/tool":
                    changed = pick_tool_interactive(disabled_tools)
                    if changed:
                        persist_selection()
                        info(f"Tool settings updated. Enabled: {len(enabled_tool_names(disabled_tools))}/{len(all_tool_names)}")
                    continue
                if command == "/system":
                    if remainder:
                        content, found = resolve_system_instruction_input(remainder, cwd)
                        if not found:
                            warn(f"Warning: File not found or path invalid: {remainder}")
                            warn("The system instruction has been set to that literal text instead.")
                        
                        system_instruction = content
                        persist_selection()
                        
                        if found:
                            info(f"System instruction loaded from file.")
                        else:
                            info("System instruction updated with provided text.")
                    else:
                        info("Current System Instruction:")
                        print(_ansi_wrap("-" * 40, "90"))
                        print(system_instruction)
                        print(_ansi_wrap("-" * 40, "90"))
                        print("Usage: /system <text|file> to update.")
                    continue
                if command == "/skill":
                    skills = list_skills(cwd=cwd)
                    if not skills:
                        warn("No skills found in 'skills/' directory.")
                        continue
                    if remainder:
                        matched_path = None
                        for _, _, path in skills:
                            if path.stem.lower() == remainder.lower() or path.name.lower() == remainder.lower():
                                matched_path = path
                                break
                        if not matched_path:
                            for _, _, path in skills:
                                if remainder.lower() in path.stem.lower():
                                    matched_path = path
                                    break
                        if matched_path:
                            try:
                                skill_content = matched_path.read_text(encoding="utf-8", errors="replace")
                                contents.append(make_user_content(f"Skill instructions loaded:\n\n{skill_content}"))
                                info(f"Skill instructions loaded from {matched_path.name}.")
                            except Exception as exc:
                                error(f"Error reading skill: {exc}")
                        else:
                            warn(f"Skill not found: {remainder}. Available skills: {', '.join(p.stem for _, _, p in skills)}")
                    else:
                        chosen_skill = pick_skill_interactive(cwd=cwd)
                        if chosen_skill:
                            contents.append(make_user_content(f"Skill instructions loaded:\n\n{chosen_skill}"))
                            info("Skill instructions loaded.")
                    continue
                if command in {"/revert", "/undo"}:
                    if not contents:
                        warn("No conversation history to revert.")
                        continue

                    user_turn_positions: List[tuple[int, str]] = []
                    for i, msg in enumerate(contents):
                        if msg.get("role") == "user":
                            parts = msg.get("parts", [])
                            txts = [p["text"] for p in parts if isinstance(p, dict) and "text" in p]
                            if txts:
                                prompt_summary = re.sub(r"\s+", " ", txts[0].strip())[:60]
                                user_turn_positions.append((i, prompt_summary))

                    if not user_turn_positions:
                        warn("No user turns found to revert.")
                        continue

                    target_pos = None
                    if remainder:
                        try:
                            n_turns = int(remainder)
                            if 1 <= n_turns <= len(user_turn_positions):
                                target_pos = user_turn_positions[-n_turns][0]
                            else:
                                warn(f"Invalid turn count. Max turns available: {len(user_turn_positions)}")
                                continue
                        except ValueError:
                            warn("Usage: /revert [number of turns] or /revert without args for interactive picker.")
                            continue
                    else:
                        items = []
                        for idx_num, (pos, p_text) in enumerate(reversed(user_turn_positions), start=1):
                            items.append({
                                "pos": pos,
                                "prompt": p_text,
                                "turn_num": len(user_turn_positions) - idx_num + 1,
                            })

                        def render_revert_item(r_item: Dict[str, Any], idx: int, sel: bool = False, current_idx: int = 0) -> str:
                            will_delete = (idx <= current_idx)
                            term_w = _get_term_width()
                            prefix_header = f"Turn {r_item['turn_num']:>2}: "
                            prefix_vis_len = 2 + 8 + 2 + len(prefix_header)
                            avail_prompt = max(10, term_w - prefix_vis_len - 2)
                            
                            prompt = r_item['prompt']
                            if len(prompt) > avail_prompt:
                                prompt = prompt[:avail_prompt - 3] + "..."
                            
                            if sel:
                                # Preserve selection background across the entire row without reset cutoffs
                                tag = "\033[1;91m🗑️ [del]\033[0;48;5;24;97m" if will_delete else "\033[92m  [keep]\033[0;48;5;24;97m"
                                return f"\033[48;5;24;97m> {tag}  {prefix_header}{prompt}\033[0m"
                            
                            tag = _ansi_wrap("🗑️ [del]", "1;31") if will_delete else _ansi_wrap("  [keep]", "90")
                            if not will_delete:
                                return _ansi_wrap(f"    [keep]  {prefix_header}{prompt}", "90")
                            return f"  {tag}  {prefix_header}{prompt}"

                        def render_revert_footer(current_item: Dict[str, Any]) -> List[str]:
                            turn_num = current_item["turn_num"]
                            del_count = len(user_turn_positions) - turn_num + 1
                            turns_str = f"Turn {turn_num}" if del_count == 1 else f"Turns {turn_num}..{len(user_turn_positions)} ({del_count} turns)"
                            return [
                                _ansi_wrap("─" * min(_get_term_width() - 2, 70), "90"),
                                f"  {_ansi_wrap('Target:', '1;36')} Revert state back to before Turn {turn_num}",
                                f"  {_ansi_wrap('Impact:', '1;31')} Discards {turns_str} 🗑️ and restores modified files to that state.",
                                f"  Press {_ansi_wrap('[Enter]', '1;32')} to confirm revert | {_ansi_wrap('[Esc/Q]', '90')} to cancel",
                            ]

                        chosen_revert = interactive_select(
                            title_text="Revert Conversation & Code Changes",
                            items=items,
                            render_item=render_revert_item,
                            header_lines=["  Select a turn to roll back to:"],
                            dynamic_footer=render_revert_footer,
                            instructions="Use Up/Down to preview rollback range, Enter to execute revert, Esc to cancel.",
                        )
                        if not chosen_revert:
                            continue
                        target_pos = chosen_revert["pos"]

                    if target_pos is not None:
                        reverted_files = set()
                        affected_snaps = [s for s in FILE_UNDO_HISTORY if s["turn"] >= target_pos]
                        for snap in reversed(affected_snaps):
                            f_path = Path(snap["path"])
                            try:
                                if snap["existed"]:
                                    if snap["content"] is not None:
                                        f_path.parent.mkdir(parents=True, exist_ok=True)
                                        f_path.write_text(snap["content"], encoding="utf-8")
                                        reverted_files.add(f_path.name)
                                else:
                                    if f_path.exists():
                                        f_path.unlink()
                                        reverted_files.add(f_path.name)
                            except Exception as exc:
                                warn(f"Could not restore {f_path.name}: {exc}")

                        git_restored = False
                        try:
                            git_res = subprocess.run(
                                ["git", "status", "--porcelain"],
                                cwd=str(cwd),
                                capture_output=True,
                                text=True,
                            )
                            if git_res.returncode == 0 and git_res.stdout.strip():
                                sub_res = subprocess.run(
                                    ["git", "restore", "."],
                                    cwd=str(cwd),
                                    capture_output=True,
                                    text=True,
                                )
                                if sub_res.returncode == 0:
                                    git_restored = True
                        except Exception:
                            pass

                        contents = contents[:target_pos]
                        FILE_UNDO_HISTORY[:] = [s for s in FILE_UNDO_HISTORY if s["turn"] < target_pos]
                        last_turn_tokens = None

                        info("Reverted successfully!")
                        if reverted_files:
                            info(f"Undone file changes ({len(reverted_files)} file(s)): {', '.join(sorted(reverted_files))}")
                        elif git_restored:
                            info("Restored file changes via git repository checkout.")
                        info(f"Conversation rolled back. Remaining history: {len(contents)} messages.")
                    continue

                if command in {"/resume", "/r"}:
                    chosen_transcript = None
                    if remainder:
                        cand = resolve_path(remainder, Path.cwd())
                        if not cand.exists() and TRANSCRIPTS_DIR.exists():
                            cand = TRANSCRIPTS_DIR / remainder
                        if cand.exists():
                            try:
                                data = load_transcript(cand)
                                chosen_transcript = {"path": cand, "data": data}
                            except Exception as exc:
                                error(f"Error loading transcript '{remainder}': {exc}")
                        else:
                            warn(f"Transcript file not found: {remainder}")
                    else:
                        chosen_transcript = pick_transcript_interactive(client=client)

                    if chosen_transcript:
                        t_data = chosen_transcript["data"]
                        t_path = chosen_transcript["path"]
                        system_instruction = t_data.get("system_instruction", system_instruction)
                        client.model = t_data.get("model", client.model)
                        p_root = t_data.get("project_root")
                        if p_root:
                            new_cwd = resolve_path(p_root, Path.cwd())
                            if new_cwd.exists() and new_cwd.is_dir():
                                try:
                                    os.chdir(new_cwd)
                                    cwd = new_cwd
                                    info(f"Changed working directory to: {cwd}")
                                except Exception as exc:
                                    warn(f"Could not cd to project root '{new_cwd}': {exc}")
                        contents = list(t_data.get("contents", []))
                        codex_thread_id = str(t_data.get("codex_thread_id") or "") or None
                        tool_loop_limit = int(t_data.get("tool_loop_limit", tool_loop_limit) or tool_loop_limit)
                        loaded_disabled_tools = t_data.get("disabled_tools")
                        if isinstance(loaded_disabled_tools, list):
                            disabled_tools = set(str(item) for item in loaded_disabled_tools)
                        current_session_path = t_path
                        last_turn_tokens = None
                        info(f"Resumed session from {t_path.name} ({len(contents)} messages).")
                    continue
                if command == "/tokens":
                    # Calculate total character count including text, function calls, responses, and system instruction
                    eff_sys = get_effective_system_instruction(system_instruction, disabled_tools, ssh_devices)
                    total_chars = len(eff_sys) if eff_sys else 0
                    for msg in contents:
                        for part in msg.get("parts", []):
                            if "text" in part:
                                total_chars += len(str(part["text"]))
                            elif "functionCall" in part:
                                total_chars += len(json.dumps(part["functionCall"]))
                            elif "functionResponse" in part:
                                total_chars += len(json.dumps(part["functionResponse"]))

                    actual_tokens = None
                    if contents and api_key and not is_codex_model(client.model) and not is_live_model(client.model):
                        try:
                            actual_tokens = client.count_tokens(contents, system_instruction=eff_sys)
                        except Exception:
                            actual_tokens = None

                    est_tokens = total_chars // 4
                    if is_codex_model(client.model) and last_turn_tokens:
                        info(f"Last Codex turn tokens ({client.model}): {last_turn_tokens:,} tokens (thread: {codex_thread_id or 'none'})")
                    elif actual_tokens is not None and actual_tokens > 0:
                        info(f"Conversation tokens ({client.model}): {actual_tokens:,} tokens ({total_chars:,} chars across {len(contents)} messages)")
                    else:
                        info(f"Estimated conversation tokens (~4 chars/token): ~{est_tokens:,} tokens ({total_chars:,} chars across {len(contents)} messages)")
                    continue

                if command == "/run":
                    if not last_assistant_response_text:
                        warn("No recent assistant response with code blocks found.")
                        continue
                    # Extract code blocks from markdown text
                    code_block_pattern = re.compile(r"```(?:\w+)?\s*\n(.*?)```", re.DOTALL)
                    blocks = code_block_pattern.findall(last_assistant_response_text)
                    if not blocks:
                        warn("No code blocks found in the last assistant response.")
                        continue
                    
                    for idx, block in enumerate(blocks, start=1):
                        code = block.strip()
                        info(f"--- Executing Code Block {idx} ---")
                        print(_ansi_wrap(code, "90"))
                        res = run_powershell_command(code, cwd)
                        print(res)
                        info("------------------------------------")
                    continue

                if command == "/alias":
                    parts = remainder.split(maxsplit=1)
                    sub = parts[0].lower() if parts else "list"
                    arg = parts[1].strip() if len(parts) > 1 else ""

                    if sub == "list":
                        if not aliases:
                            info("No custom aliases saved. Use /alias add <name> <prompt>.")
                        else:
                            info("Saved Aliases:")
                            for name, prompt in sorted(aliases.items()):
                                print(f"  {name} -> {prompt}")
                        continue
                    elif sub == "add":
                        name_prompt = arg.split(maxsplit=1)
                        if len(name_prompt) < 2:
                            warn("Usage: /alias add <name> <prompt text>")
                            continue
                        a_name, a_text = name_prompt[0], name_prompt[1]
                        aliases[a_name] = a_text
                        persist_selection()
                        info(f"Added alias '{a_name}' -> {a_text}")
                        continue
                    elif sub == "remove" or sub == "rm":
                        if not arg:
                            warn("Usage: /alias remove <name>")
                            continue
                        if arg in aliases:
                            aliases.pop(arg)
                            persist_selection()
                            info(f"Removed alias '{arg}'")
                        else:
                            warn(f"Alias not found: {arg}")
                        continue
                    else:
                        warn("Usage: /alias [list|add <name> <prompt>|remove <name>]")
                        continue


                if command == "/save":
                    if remainder:
                        transcript_path = resolve_path(remainder, Path.cwd())
                        state = {
                            "model": client.model,
                            "system_instruction": system_instruction,
                            "project_root": str(cwd),
                            "disabled_tools": sorted(disabled_tools),
                            "contents": contents,
                            "tool_loop_limit": tool_loop_limit,
                            "codex_thread_id": codex_thread_id,
                        }
                        print(save_transcript(transcript_path, state))
                    else:
                        warn("Usage: /save <file>")
                    continue
                if command == "/load":
                    if remainder:
                        transcript_path = resolve_path(remainder, Path.cwd())
                        loaded = load_transcript(transcript_path)
                        client.model = loaded.get("model", client.model)
                        system_instruction = loaded.get("system_instruction", system_instruction)
                        cwd = resolve_path(loaded.get("project_root", str(cwd)), Path.cwd())
                        loaded_disabled_tools = loaded.get("disabled_tools")
                        if isinstance(loaded_disabled_tools, list):
                            disabled_tools = set(str(item) for item in loaded_disabled_tools)
                        elif "tools_enabled" in loaded and not bool(loaded.get("tools_enabled")):
                            disabled_tools = set(all_tool_names)
                        contents = list(loaded.get("contents", []))
                        codex_thread_id = str(loaded.get("codex_thread_id") or "") or None
                        info(f"Loaded transcript from {transcript_path}")
                    else:
                        warn("Usage: /load <file>")
                    continue

                warn(f"Unknown command: {command}")
                continue

            run_turn(user_input)

    if args.save_transcript:
        transcript_path = resolve_path(args.save_transcript, Path.cwd())
        state = {
            "model": client.model,
            "system_instruction": system_instruction,
            "project_root": str(cwd),
            "disabled_tools": sorted(disabled_tools),
            "contents": contents,
            "tool_loop_limit": tool_loop_limit,
            "codex_thread_id": codex_thread_id,
        }
        print(save_transcript(transcript_path, state))

    auto_save_session()
    persist_selection()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
