"""Fast PyQt6 region screenshot tool with lazy OCR integrations."""
from __future__ import annotations

# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "Pillow",
#     "PyQt6",
#     "pywin32",
#     "pytesseract",
#     "numpy",
#     "easyocr",
# ]
# ///

import importlib.util
import io, json, os, struct, subprocess, sys, tempfile, time
import shutil
from collections import deque
from datetime import datetime
from pathlib import Path


# Keep this launcher self-contained so `python region_screenshot.py` works.
# Package names are declared explicitly because import names and PyPI names
# are not always the same (for example, PIL is provided by Pillow).
_T0 = time.perf_counter()

CORE_DEPENDENCIES = (
    ("PIL", "Pillow"),
    ("PyQt6", "PyQt6"),
    ("win32clipboard", "pywin32"),
)
OCR_DEPENDENCIES = (
    ("pytesseract", "pytesseract"),
    ("numpy", "numpy"),
    ("easyocr", "easyocr"),
)


def _dbg_time(label):
    if os.environ.get("SCREENSHOT_DEBUG") == "1":
        print(f"[startup +{(time.perf_counter() - _T0) * 1000:6.1f} ms] {label}", flush=True)


def ensure_dependencies(deps=CORE_DEPENDENCIES):
    missing = [
        package
        for module, package in deps
        if importlib.util.find_spec(module) is None
    ]
    if not missing:
        return

    print("Missing dependencies detected:")
    for package in missing:
        print(f"  - {package}")
    uv = shutil.which("uv")
    if uv:
        command = [uv, "pip", "install", "--python", sys.executable, *missing]
        print(f"Installing with uv into: {sys.executable}")
    else:
        command = [sys.executable, "-m", "pip", "install", *missing]
        print(f"uv was not found; installing with pip into: {sys.executable}")
    subprocess.check_call(command)


ensure_dependencies()
_dbg_time("core deps checked")

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageGrab, ImageOps
from PyQt6.QtCore import QByteArray, QPoint, QPointF, QRect, QSize, Qt, QThread, QTimer, pyqtSignal
from PyQt6.QtGui import QColor, QFont, QIcon, QImage, QPainter, QPainterPath, QPen, QPixmap, QPolygon, QPolygonF
from PyQt6.QtSvg import QSvgRenderer
from PyQt6.QtWidgets import (QApplication, QDialog, QFileDialog, QFrame, QGraphicsDropShadowEffect,
    QGridLayout, QHBoxLayout, QLabel, QMessageBox, QPushButton, QScrollArea, QSlider, QTextEdit,
    QToolButton, QVBoxLayout, QWidget, QInputDialog, QMenu, QStyle, QColorDialog)

# CYBERPUNK THEME PALETTE (THEME_GUIDE.md)
CP_BG="#050505"; CP_PANEL="#111111"; CP_YELLOW="#FCEE0A"; CP_CYAN="#00F0FF"; CP_RED="#FF003C"; CP_GREEN="#00ff21"; CP_ORANGE="#ff934b"; CP_DIM="#3a3a3a"; CP_TEXT="#E0E0E0"; CP_SUBTEXT="#808080"
UI_FONT="JetBrainsMono NFP"
BASE_DIR=Path(__file__).resolve().parent; CONFIG_FILE=BASE_DIR / "folders.json"; SETTINGS_FILE=BASE_DIR / "setting.json"; TEMP_SETTINGS_FILE=BASE_DIR / "temp.json"
CLAUDE_CHAT_URL="https://claude.ai/new"
ACTION_LABELS={"BROWSER":"OPEN IN CHROME","CLAUDE":"OPEN IN CLAUDE","GOOGLE_IMG":"GOOGLE LENS","OCR":"EXTRACT TEXT"}
ACTION_GLYPHS={"BROWSER":"🌏","CLAUDE":"🤖","GOOGLE_IMG":"🔍","OCR":"📝"}

def load_settings():
    settings={}
    for path in (SETTINGS_FILE,TEMP_SETTINGS_FILE):
        try:
            data=json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data,dict): settings.update(data)
        except (OSError,ValueError):
            pass
    return settings

def save_settings(settings):
    try: TEMP_SETTINGS_FILE.write_text(json.dumps(settings,indent=2),encoding="utf-8")
    except OSError as exc: QMessageBox.critical(None,"Settings error",str(exc))

def svg_icon(svg):
    if not svg: return QIcon()
    renderer=QSvgRenderer(QByteArray(svg.encode("utf-8")))
    if not renderer.isValid(): return QIcon()
    pixmap=QPixmap(32,32); pixmap.fill(Qt.GlobalColor.transparent)
    painter=QPainter(pixmap); renderer.render(painter); painter.end()
    return QIcon(pixmap)

def load_folders():
    try:
        data=json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        if isinstance(data,list) and (not data or isinstance(data[0],str)): return [{"path":p,"color":CP_GREEN} for p in data]
        return data if isinstance(data,list) else []
    except (OSError,ValueError): return []

def save_folders(folders):
    try: CONFIG_FILE.write_text(json.dumps(folders,indent=4),encoding="utf-8")
    except OSError as exc: QMessageBox.critical(None,"Save error",str(exc))

def capture_screen():
    try: return ImageGrab.grab(all_screens=True,include_layered_windows=True)
    except TypeError: return ImageGrab.grab(all_screens=True)

def pil_to_qimage(image):
    if image.mode=="RGB":
        data=image.tobytes("raw","RGB")
        return QImage(data,image.width,image.height,image.width*3,QImage.Format.Format_RGB888).copy()
    rgba=image if image.mode=="RGBA" else image.convert("RGBA")
    data=rgba.tobytes("raw","RGBA")
    return QImage(data,rgba.width,rgba.height,rgba.width*4,QImage.Format.Format_RGBA8888).copy()

def pil_to_pixmap(image):
    if image.mode=="RGB":
        data=image.tobytes("raw","RGB")
        return QPixmap.fromImage(QImage(data,image.width,image.height,image.width*3,QImage.Format.Format_RGB888))
    rgba=image if image.mode=="RGBA" else image.convert("RGBA")
    data=rgba.tobytes("raw","RGBA")
    return QPixmap.fromImage(QImage(data,rgba.width,rgba.height,rgba.width*4,QImage.Format.Format_RGBA8888))

def send_to_clipboard(image,text_path=None):
    """Copy both an image and a file item for editors and Windows Explorer."""
    try:
        import win32clipboard
        if text_path:
            file_path=Path(text_path)
        else:
            temp_dir=Path(tempfile.gettempdir())/"screenshot_temp"; temp_dir.mkdir(exist_ok=True)
            file_path=temp_dir/f"clipboard_{datetime.now():%Y%m%d_%H%M%S_%f}.png"; image.save(file_path)
        output=io.BytesIO(); image.convert("RGB").save(output,"BMP"); dib=output.getvalue()[14:]
        dropfiles=struct.pack("IiiII",20,0,0,0,1)+(str(file_path)+"\0\0").encode("utf-16le")
        win32clipboard.OpenClipboard()
        try:
            win32clipboard.EmptyClipboard()
            win32clipboard.SetClipboardData(win32clipboard.CF_DIB,dib)
            win32clipboard.SetClipboardData(win32clipboard.CF_HDROP,dropfiles)
            if text_path: win32clipboard.SetClipboardData(win32clipboard.CF_UNICODETEXT,str(file_path))
        finally: win32clipboard.CloseClipboard()
        return True
    except Exception:
        app=QApplication.instance()
        if not app: return False
        app.clipboard().setImage(pil_to_qimage(image))
        if text_path: app.clipboard().setText(str(text_path))
        return True

def copy_image_for_browser(image):
    """Put a durable Windows bitmap on the clipboard before opening Chrome."""
    return send_to_clipboard(image)

def save_temp_images(images,prefix="shot"):
    temp_dir=Path(tempfile.gettempdir())/"screenshot_temp"
    temp_dir.mkdir(exist_ok=True)
    stamp=datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    paths=[]
    for i,img in enumerate(images,1):
        p=temp_dir/f"{prefix}_{stamp}_{i:02d}.png"
        img.save(p,"PNG")
        paths.append(p)
    return paths

def send_multi_to_clipboard(images,include_paths_text=False):
    """Copy multiple screenshots to the Windows clipboard as a multi-file CF_HDROP list.

    Intentionally omits CF_DIB when len(images) > 1 so apps like Claude, Discord,
    Slack, and Explorer attach ALL files instead of pasting only a single bitmap.
    """
    if not images: return []
    if len(images)==1 and not include_paths_text:
        p=save_temp_images(images)[0]
        send_to_clipboard(images[0],p)
        return [p]
    paths=save_temp_images(images)
    try:
        import win32clipboard
        files_block="\0".join(str(p) for p in paths)+"\0\0"
        dropfiles=struct.pack("IiiII",20,0,0,0,1)+files_block.encode("utf-16le")
        win32clipboard.OpenClipboard()
        try:
            win32clipboard.EmptyClipboard()
            win32clipboard.SetClipboardData(win32clipboard.CF_HDROP,dropfiles)
            if include_paths_text:
                win32clipboard.SetClipboardData(win32clipboard.CF_UNICODETEXT,"\n".join(str(p) for p in paths))
        finally:
            win32clipboard.CloseClipboard()
        return paths
    except Exception:
        app=QApplication.instance()
        if app and include_paths_text:
            app.clipboard().setText("\n".join(str(p) for p in paths))
        elif app:
            app.clipboard().setImage(pil_to_qimage(images[0]))
        return paths

def stitch_images_vertical(images,gap=10,pad=8,bg=(16,18,24)):
    """Combine multiple images vertically into a single image for 1-bitmap apps."""
    if not images: return None
    if len(images)==1: return images[0].copy()
    use_rgba=any(has_transparency(im) for im in images)
    max_w=max(im.width for im in images)+pad*2
    total_h=sum(im.height for im in images)+gap*(len(images)-1)+pad*2
    if use_rgba:
        canvas=Image.new("RGBA",(max_w,total_h),(*bg,255))
    else:
        canvas=Image.new("RGB",(max_w,total_h),bg)
    y=pad
    for im in images:
        if use_rgba:
            rgba=im if im.mode=="RGBA" else im.convert("RGBA")
            canvas.paste(rgba,(pad,y),rgba)
        else:
            canvas.paste(im.convert("RGB"),(pad,y))
        y+=im.height+gap
    return canvas

def paste_image_into_browser():
    """Focus the Claude browser window and paste the clipboard screenshot.

    Uses SendInput instead of keybd_event so the keystrokes are attributed to
    the correct window and cannot accidentally fire Ctrl+W or close a tab.
    """
    log_file = Path(tempfile.gettempdir()) / "claude_paste_debug.txt"
    try:
        import ctypes, ctypes.wintypes
        import win32gui

        # Find a visible Chrome window (which should have Claude loaded)
        windows: list[tuple[int, str]] = []
        def collect(hwnd: int, _: object) -> None:
            if win32gui.IsWindowVisible(hwnd):
                title = win32gui.GetWindowText(hwnd)
                if "chrome" in title.lower():
                    windows.append((hwnd, title))
        win32gui.EnumWindows(collect, None)
        
        log_file.write_text(f"Found Chrome windows: {windows}\n", encoding="utf-8")
        
        if not windows:
            log_file.write_text("No Chrome window found\n", encoding="utf-8")
            return False

        # Pick the first Chrome window
        hwnd, title = windows[0]
        log_file.write_text(f"Using window {hwnd}: {title}\n", encoding="utf-8")
        
        win32gui.ShowWindow(hwnd, 5)       # SW_SHOW
        win32gui.SetForegroundWindow(hwnd)
        time.sleep(0.8)                    # let the window come to the front

        # Confirm the right window is now in the foreground
        fg = win32gui.GetForegroundWindow()
        fg_title = win32gui.GetWindowText(fg)
        log_file.write_text(f"Foreground window: {fg}: {fg_title}\n", encoding="utf-8")
        
        if "chrome" not in fg_title.lower():
            log_file.write_text("Chrome not in foreground\n", encoding="utf-8")
            return False

        # Build a SendInput sequence: Ctrl down, V down, V up, Ctrl up
        # Using SendInput avoids the race conditions keybd_event has.
        user32 = ctypes.windll.user32
        INPUT_KEYBOARD = 1
        KEYEVENTF_KEYUP = 0x0002

        class KEYBDINPUT(ctypes.Structure):
            _fields_ = [
                ("wVk",         ctypes.wintypes.WORD),
                ("wScan",       ctypes.wintypes.WORD),
                ("dwFlags",     ctypes.wintypes.DWORD),
                ("time",        ctypes.wintypes.DWORD),
                ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
            ]

        class INPUT(ctypes.Structure):
            class _I(ctypes.Union):
                _fields_ = [("ki", KEYBDINPUT)]
            _anonymous_ = ("_i",)
            _fields_ = [("type", ctypes.wintypes.DWORD), ("_i", _I)]

        def make_key(vk: int, flags: int = 0) -> INPUT:
            inp = INPUT()
            inp.type = INPUT_KEYBOARD
            inp.ki.wVk = vk
            inp.ki.dwFlags = flags
            return inp

        VK_CTRL = 0x11
        VK_V    = 0x56
        seq = (INPUT * 4)(
            make_key(VK_CTRL),
            make_key(VK_V),
            make_key(VK_V,    KEYEVENTF_KEYUP),
            make_key(VK_CTRL, KEYEVENTF_KEYUP),
        )
        result = user32.SendInput(4, seq, ctypes.sizeof(INPUT))
        log_file.write_text(f"SendInput result: {result}\n", encoding="utf-8")
        return True
    except Exception as exc:
        log_file.write_text(f"Exception: {exc}\n", encoding="utf-8")
        print(f"Could not paste screenshot into Claude: {exc}")
        return False

UI_SURFACE="#0b0d12"; UI_CARD="#13161e"; UI_CARD_HOVER="#1b1f2a"; UI_BORDER="#232834"; UI_MUTED="#6f7787"

UI_SVGS={
    "copy":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    "copy_path":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    "save":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    "folder":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="{c}" fill-opacity="0.22" stroke="{c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
    "folder_open":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v1"/><path d="M2 10h20l-2 9"/></svg>',
    "folder_plus":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
    "settings":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    "restart":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    "close":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2.1" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    "chrome":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="21.17" y1="8" x2="12" y2="8"/><line x1="3.95" y1="6.06" x2="8.54" y2="14"/><line x1="10.88" y1="21.94" x2="15.46" y2="14"/></svg>',
    "claude":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>',
    "lens":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><circle cx="12" cy="12" r="3.5"/></svg>',
    "ocr":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
}

VALID_CAPTURE_MODES=("rect","window","element","fullscreen","freeform","color","ruler")

def ui_icon(name,color=CP_TEXT):
    return svg_icon(UI_SVGS[name].format(c=color))

def color_rgba(hex_color,alpha):
    c=QColor(hex_color)
    if not c.isValid(): c=QColor(CP_GREEN)
    return f"rgba({c.red()},{c.green()},{c.blue()},{alpha})"

def safe_color(hex_color,fallback=CP_GREEN):
    c=QColor(hex_color)
    return c.name() if c.isValid() else fallback

def short_path(path_str):
    p=Path(path_str)
    parts=p.parts
    if len(parts)>=2: return f"{parts[-2]}/{parts[-1]}"
    return str(path_str)

def has_transparency(image):
    if image.mode!="RGBA": return False
    ext=image.getextrema()
    return len(ext)>=4 and ext[3][0]<255

def load_last_capture_mode():
    mode=load_settings().get("last_capture_mode","rect")
    return mode if mode in VALID_CAPTURE_MODES else "rect"

def save_last_capture_mode(mode):
    if mode not in VALID_CAPTURE_MODES: return
    settings=load_settings()
    if settings.get("last_capture_mode")!=mode:
        settings["last_capture_mode"]=mode
        save_settings(settings)

GLOBAL_QSS=f"""QMainWindow,QDialog{{background:{UI_SURFACE};}}
QWidget{{color:{CP_TEXT};font-family:'{UI_FONT}';font-size:9.5pt;}}
QPushButton,QToolButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_TEXT};padding:7px 14px;font-weight:bold;}}
QPushButton:hover,QToolButton:hover{{background:{UI_CARD_HOVER};border-color:{CP_CYAN};color:{CP_CYAN};}}
QPushButton:pressed,QToolButton:pressed{{background:#222836;}}
QTextEdit{{background:#0e1016;color:{CP_CYAN};border:1px solid {UI_BORDER};border-radius:8px;padding:8px;selection-background-color:{CP_CYAN};selection-color:#000;}}
QScrollArea{{background:transparent;border:none;}}
QScrollBar:vertical{{background:transparent;width:6px;margin:2px 0;}}
QScrollBar::handle:vertical{{background:#2e3444;min-height:24px;border-radius:3px;}}
QScrollBar::handle:vertical:hover{{background:{CP_CYAN};}}
QScrollBar::add-line:vertical,QScrollBar::sub-line:vertical{{height:0;}}
QToolTip{{background:#141821;color:{CP_TEXT};border:1px solid {UI_BORDER};border-radius:6px;padding:4px 8px;font-family:'{UI_FONT}';font-size:8.5pt;}}"""

CAPTURE_MODE_SVGS={
    "rect":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="16" height="14" rx="2"/><path d="M19 15v6M16 18h6"/></svg>',
    "window":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><circle cx="6.5" cy="6.5" r="0.8" fill="{c}" stroke="none"/><circle cx="9.5" cy="6.5" r="0.8" fill="{c}" stroke="none"/></svg>',
    "element":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M4 15v3a2 2 0 0 0 2 2h4"/><path d="M13 13l7 3-3 1-1 3-3-7z"/></svg>',
    "fullscreen":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/><rect x="8" y="8" width="8" height="8" rx="1"/></svg>',
    "freeform":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4c4.5 0 7 2.8 7 6.5 0 2.5-1.4 3.5-3.2 3.5-1.2 0-2 .6-2 1.8 0 2.3-1.8 4.2-5 4.2C6 20 3.5 17 3.5 12.5 3.5 7.2 7.5 4 13 4z"/></svg>',
    "color":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/></svg>',
    "ruler":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3H3a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1zM8 3v18M13 3v18M18 3v18"/></svg>',
    "multi":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="13" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/></svg>',
    "close":'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{c}" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
}

def _flood_mask_bytes(mask_bytes,w,h,seeds):
    """Fast scanline flood fill returning bytes(w*h) connected to any seed."""
    out=bytearray(w*h)
    stack=[]
    for sx,sy in seeds:
        if 0<=sx<w and 0<=sy<h:
            idx=sy*w+sx
            if mask_bytes[idx] and not out[idx]:
                stack.append((sx,sy))
    while stack:
        x,y=stack.pop()
        row=y*w
        if not mask_bytes[row+x] or out[row+x]:
            continue
        lx=x
        while lx>0 and mask_bytes[row+lx-1] and not out[row+lx-1]:
            lx-=1
        rx=x
        while rx+1<w and mask_bytes[row+rx+1] and not out[row+rx+1]:
            rx+=1
        out[row+lx:row+rx+1]=b"\xff"*(rx-lx+1)
        if y>0:
            prow=(y-1)*w
            in_span=False
            for nx in range(lx,rx+1):
                ok=mask_bytes[prow+nx] and not out[prow+nx]
                if ok and not in_span:
                    stack.append((nx,y-1)); in_span=True
                elif not ok:
                    in_span=False
        if y+1<h:
            nrow=(y+1)*w
            in_span=False
            for nx in range(lx,rx+1):
                ok=mask_bytes[nrow+nx] and not out[nrow+nx]
                if ok and not in_span:
                    stack.append((nx,y+1)); in_span=True
                elif not ok:
                    in_span=False
    return bytes(out)

def _box_iou(a,b):
    ix1=max(a[0],b[0]); iy1=max(a[1],b[1])
    ix2=min(a[2],b[2]); iy2=min(a[3],b[3])
    iw=max(0,ix2-ix1); ih=max(0,iy2-iy1)
    inter=iw*ih
    if inter==0: return 0.0
    aa=max(1,(a[2]-a[0])*(a[3]-a[1])); ba=max(1,(b[2]-b[0])*(b[3]-b[1]))
    return inter/float(aa+ba-inter)

def _run_span_1d(arr,pos,max_gap=2):
    if hasattr(arr,"tobytes"):
        arr=arr.tobytes()
    n=len(arr)
    if n==0: return (0,0)
    pos=max(0,min(n-1,pos))
    if not arr[pos]:
        if pos>0 and arr[pos-1]: pos-=1
        elif pos+1<n and arr[pos+1]: pos+=1
        else: return (pos,pos)
    l=pos; gap=0
    while l>0:
        if arr[l-1]: l-=1; gap=0
        elif gap<max_gap: l-=1; gap+=1
        else: break
    l+=gap
    r=pos; gap=0
    while r<n-1:
        if arr[r+1]: r+=1; gap=0
        elif gap<max_gap: r+=1; gap+=1
        else: break
    r-=gap
    return (l,r)

def _box_inter_small_ratio(a,b):
    ix1=max(a[0],b[0]); iy1=max(a[1],b[1])
    ix2=min(a[2],b[2]); iy2=min(a[3],b[3])
    iw=max(0,ix2-ix1); ih=max(0,iy2-iy1)
    inter=iw*ih
    if inter==0: return 0.0
    sa=max(1,min((a[2]-a[0])*(a[3]-a[1]),(b[2]-b[0])*(b[3]-b[1])))
    return inter/float(sa)

class ElementDetector:
    """Fast screenshot-based visual element detector for web divs, cards, images, buttons, and panels.

    Filters out interior photo/text texture noise using one-sided smoothness & crisp 1D ridge checks,
    scores closed 4-side rectangular boundaries, and uses local container background sampling for
    borderless icons, avatars, and text blocks. Returns a clean nested hierarchy (child -> parent).
    """
    def __init__(self,image):
        self.image=image
        self._np=None
        try:
            import numpy as np
            self._np=np
        except ImportError:
            self._np=None
        self._win_cache={}

    def _get_win_data(self,wbox):
        cached=self._win_cache.get(wbox)
        if cached is not None: return cached
        crop=self.image.crop(wbox).convert("RGB")
        cw,ch=crop.size
        step=max(2,min(3,max(cw,ch)//560))
        small=crop.resize((max(1,cw//step),max(1,ch//step)),Image.Resampling.BILINEAR)
        sw,sh=small.size
        data={"wbox":wbox,"cw":cw,"ch":ch,"step":step,"sw":sw,"sh":sh}
        if self._np is not None and cw>=4 and ch>=4:
            np=self._np
            arr=np.asarray(crop,dtype=np.int16)
            dx=np.abs(arr[:,1:,:]-arr[:,:-1,:]).max(axis=2)
            dy=np.abs(arr[1:,:,:]-arr[:-1,:,:]).max(axis=2)
            v_edge=(dx>=9)
            h_edge=(dy>=9)
            h_band=h_edge.copy()
            if h_edge.shape[0]>1:
                h_band[1:]|=h_edge[:-1]
                h_band[:-1]|=h_edge[1:]
            v_band=v_edge.copy()
            if v_edge.shape[1]>1:
                v_band[:,1:]|=v_edge[:,:-1]
                v_band[:,:-1]|=v_edge[:,1:]
            grad_x=np.zeros((ch,cw),dtype=np.int16)
            grad_x[:,:-1]=dx
            grad_x[:,1:]=np.maximum(grad_x[:,1:],dx)
            grad_y=np.zeros((ch,cw),dtype=np.int16)
            grad_y[:-1,:]=dy
            grad_y[1:,:]=np.maximum(grad_y[1:,:],dy)
            data["dx"]=dx; data["dy"]=dy
            data["v_edge"]=v_edge; data["h_edge"]=h_edge
            data["v_band"]=v_band; data["h_band"]=h_band
            data["flat"]=(np.maximum(grad_x,grad_y)<=6)
            data["small"]=np.asarray(small,dtype=np.int16)
        else:
            data["v_edge"]=None; data["h_edge"]=None
            data["small_px"]=small.load()
        if len(self._win_cache)>6:
            self._win_cache.clear()
        self._win_cache[wbox]=data
        return data

    def _border_candidates(self,data,lx,ly):
        v_edge=data["v_edge"]; h_edge=data["h_edge"]
        if v_edge is None or h_edge is None: return []
        cw,ch=data["cw"],data["ch"]
        if cw<20 or ch<16 or lx<2 or lx>=cw-2 or ly<2 or ly>=ch-2: return []
        np=self._np
        dx=data["dx"]; dy=data["dy"]
        h_band=data["h_band"]; v_band=data["v_band"]; flat=data["flat"]

        def clean_h(y,s,e):
            if e-s<18: return False
            f_abv=float(flat[max(0,y-2),s:e+1].mean())
            f_blw=float(flat[min(ch-1,y+3),s:e+1].mean())
            if max(f_abv,f_blw)>=0.55: return True
            if e-s>=44:
                ec=float(dy[y,s:e+1].mean())
                ea=0.5*(float(dy[max(0,y-2),s:e+1].mean())+float(dy[min(ch-2,y+2),s:e+1].mean()))
                if ec>=16.0 and ec>=ea*1.85 and float(h_edge[y,s:e+1].mean())>=0.80:
                    return True
            return False

        def clean_v(x,s,e):
            if e-s<14: return False
            f_lft=float(flat[s:e+1,max(0,x-2)].mean())
            f_rgt=float(flat[s:e+1,min(cw-1,x+3)].mean())
            if max(f_lft,f_rgt)>=0.55: return True
            if e-s>=36:
                ec=float(dx[s:e+1,x].mean())
                ea=0.5*(float(dx[s:e+1,max(0,x-2)].mean())+float(dx[s:e+1,min(cw-2,x+2)].mean()))
                if ec>=16.0 and ec>=ea*1.85 and float(v_edge[s:e+1,x].mean())>=0.80:
                    return True
            return False

        def h_hits(ys_arr):
            out=[]; max_w=0
            for y in ys_arr:
                y=int(y)
                px=lx if h_edge[y,lx] else (lx-1 if lx>0 and h_edge[y,lx-1] else lx+1)
                s,e=_run_span_1d(h_edge[y],px,max_gap=2)
                if not clean_h(y,s,e): continue
                if out and abs(out[-1][0]-y)<=3 and abs(s-out[-1][1])<=12 and abs(e-out[-1][2])<=12:
                    continue
                if len(out)<10 or (e-s)>=max_w*1.15:
                    out.append((y,s,e))
                    if e-s>max_w: max_w=e-s
                    if len(out)>=16: break
            return out

        def v_hits(xs_arr):
            out=[]; max_h=0
            for x in xs_arr:
                x=int(x)
                py=ly if v_edge[ly,x] else (ly-1 if ly>0 and v_edge[ly-1,x] else ly+1)
                s,e=_run_span_1d(v_edge[:,x],py,max_gap=2)
                if not clean_v(x,s,e): continue
                if out and abs(out[-1][0]-x)<=3 and abs(s-out[-1][1])<=12 and abs(e-out[-1][2])<=12:
                    continue
                if len(out)<10 or (e-s)>=max_h*1.15:
                    out.append((x,s,e))
                    if e-s>max_h: max_h=e-s
                    if len(out)>=16: break
            return out

        x_lo,x_hi=max(0,lx-1),min(cw,lx+2)
        y_lo,y_hi=max(0,ly-1),min(ch,ly+2)
        ys_up=np.flatnonzero(h_edge[:max(0,ly-1),x_lo:x_hi].any(axis=1))[::-1]
        ys_dn=np.flatnonzero(h_edge[min(ch-1,ly+1):ch-1,x_lo:x_hi].any(axis=1))+min(ch-1,ly+1)
        xs_lf=np.flatnonzero(v_edge[y_lo:y_hi,:max(0,lx-1)].any(axis=0))[::-1]
        xs_rt=np.flatnonzero(v_edge[y_lo:y_hi,min(cw-1,lx+1):cw-1].any(axis=0))+min(cw-1,lx+1)

        # Include outer 1px border when a border has edges on both inner and outer side.
        tops=[]
        for y,s,e in h_hits(ys_up):
            if y>0 and h_edge[y-1,s:e+1].mean()>=0.72 and flat[max(0,y-2),s:e+1].mean()>=0.55:
                s2,e2=_run_span_1d(h_edge[y-1],min(max(s,lx),e),max_gap=2)
                if e2-s2>=0.85*(e-s): y,s,e=y-1,s2,e2
            tops.append((y,s,e))
        bots=[]
        for y,s,e in h_hits(ys_dn):
            if y+1<ch-1 and h_edge[y+1,s:e+1].mean()>=0.72 and flat[min(ch-1,y+3),s:e+1].mean()>=0.55:
                s2,e2=_run_span_1d(h_edge[y+1],min(max(s,lx),e),max_gap=2)
                if e2-s2>=0.85*(e-s): y,s,e=y+1,s2,e2
            bots.append((y,s,e))
        lefts=[]
        for x,s,e in v_hits(xs_lf):
            if x>0 and v_edge[s:e+1,x-1].mean()>=0.72 and flat[s:e+1,max(0,x-2)].mean()>=0.55:
                s2,e2=_run_span_1d(v_edge[:,x-1],min(max(s,ly),e),max_gap=2)
                if e2-s2>=0.85*(e-s): x,s,e=x-1,s2,e2
            lefts.append((x,s,e))
        rights=[]
        for x,s,e in v_hits(xs_rt):
            if x+1<cw-1 and v_edge[s:e+1,x+1].mean()>=0.72 and flat[s:e+1,min(cw-1,x+3)].mean()>=0.55:
                s2,e2=_run_span_1d(v_edge[:,x+1],min(max(s,ly),e),max_gap=2)
                if e2-s2>=0.85*(e-s): x,s,e=x+1,s2,e2
            rights.append((x,s,e))

        scored=[]
        for ty,ts,te in tops:
            for by,bs,be in bots:
                bh=by-ty
                if bh<14: continue
                if min(te,be)-max(ts,bs)<0.50*max(18,min(te-ts,be-bs)): continue
                v_l=[l for l in lefts if l[0]>=min(ts,bs)-14 and l[0]<lx and min(l[2],by)-max(l[1],ty)>=0.55*bh]
                v_r=[r for r in rights if r[0]<=max(te,be)+14 and r[0]>lx and min(r[2],by)-max(r[1],ty)>=0.55*bh]
                for l_x,ls,le in v_l:
                    for r_x,rs,re in v_r:
                        bw=r_x-l_x
                        if bw<18: continue
                        if min(te,r_x)-max(ts,l_x)<0.60*bw: continue
                        if min(be,r_x)-max(bs,l_x)<0.60*bw: continue
                        x1=max(0,l_x+1); y1=max(0,ty+1)
                        x2=min(cw,r_x+1); y2=min(ch,by+1)
                        if x2-x1<16 or y2-y1<12: continue
                        cx=min(8,max(2,(x2-x1)//6)); cy=min(8,max(2,(y2-y1)//6))
                        hx1,hx2=x1+cx,x2-cx
                        vy1,vy2=y1+cy,y2-cy
                        if hx2<=hx1 or vy2<=vy1: continue
                        top_cov=float(h_band[ty,hx1:hx2].mean())
                        bot_cov=float(h_band[by,hx1:hx2].mean())
                        left_cov=float(v_band[vy1:vy2,l_x].mean())
                        right_cov=float(v_band[vy1:vy2,r_x].mean())
                        min_cov=min(top_cov,bot_cov,left_cov,right_cov)
                        avg_cov=0.25*(top_cov+bot_cov+left_cov+right_cov)
                        if min_cov<0.72 or avg_cov<0.82: continue

                        ext_t=float(flat[max(0,y1-2),hx1:hx2].mean())
                        ext_b=float(flat[min(ch-1,y2+1),hx1:hx2].mean())
                        ext_l=float(flat[vy1:vy2,max(0,x1-2)].mean())
                        ext_r=float(flat[vy1:vy2,min(cw-1,x2+1)].mean())
                        ext_clean=0.25*(ext_t+ext_b+ext_l+ext_r)
                        ext_min=min(ext_t,ext_b,ext_l,ext_r)
                        sy_step=max(1,(y2-y1)//16); sx_step=max(1,(x2-x1)//16)
                        int_clean=float(flat[y1+1:max(y1+2,y2-1):sy_step,x1+1:max(x1+2,x2-1):sx_step].mean())

                        # Reject accidental rectangles inside noisy photos/textures unless perimeter is razor sharp.
                        if ext_min<0.35 and int_clean<0.45 and (min_cov<0.90 or avg_cov<0.94):
                            continue
                        score=avg_cov*0.45+min_cov*0.25+max(ext_clean,int_clean)*0.30
                        if ext_clean>=0.75: score+=0.08
                        scored.append(((x1,y1,x2,y2),min(1.0,score)))
        return scored

    def _fill_candidates(self,data,lx,ly,border_boxes):
        step=data["step"]; sw,sh=data["sw"],data["sh"]
        cw,ch=data["cw"],data["ch"]
        if sw<4 or sh<4: return []
        gx=max(0,min(sw-1,lx//step)); gy=max(0,min(sh-1,ly//step))
        total=sw*sh

        if self._np is not None and "small" in data:
            sarr=data["small"]
            def get_px(x,y):
                v=sarr[y,x]
                return (int(v[0]),int(v[1]),int(v[2]))
        else:
            spx=data["small_px"]
            def get_px(x,y):
                v=spx[x,y]
                return (v[0],v[1],v[2])

        def flood(seed_x,seed_y,ref_rgb,tol,invert=False,bounds=None,bridge_fg=False,limit=32000):
            bx1,by1,bx2,by2=bounds if bounds is not None else (0,0,sw-1,sh-1)
            if not (bx1<=seed_x<=bx2 and by1<=seed_y<=by2): return None
            visited=bytearray(total)
            q=deque([(seed_x,seed_y)])
            visited[seed_y*sw+seed_x]=1
            minx=maxx=seed_x; miny=maxy=seed_y; count=0
            rr,rg,rb=ref_rgb
            nbrs=((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(1,-1),(-1,1),(1,1),(-2,0),(2,0)) if bridge_fg else ((-1,0),(1,0),(0,-1),(0,1))
            while q and count<limit:
                x,y=q.popleft(); count+=1
                if x<minx: minx=x
                elif x>maxx: maxx=x
                if y<miny: miny=y
                elif y>maxy: maxy=y
                for dx,dy in nbrs:
                    nx,ny=x+dx,y+dy
                    if bx1<=nx<=bx2 and by1<=ny<=by2:
                        idx=ny*sw+nx
                        if visited[idx]: continue
                        pr,pg,pb=get_px(nx,ny)
                        d=max(abs(pr-rr),abs(pg-rg),abs(pb-rb))
                        ok=(d>tol) if invert else (d<=tol)
                        if ok:
                            visited[idx]=1
                            q.append((nx,ny))
            if count<6 or count>int(total*0.92): return None
            box=(max(0,minx*step),max(0,miny*step),min(cw,(maxx+1)*step),min(ch,(maxy+1)*step))
            fill_ratio=(count*step*step)/float(max(1,(box[2]-box[0])*(box[3]-box[1])))
            return (box,fill_ratio)

        out=[]
        c0=get_px(gx,gy)
        same_res=flood(gx,gy,c0,tol=10,invert=False)
        if same_res:
            b_same,fr=same_res
            bw,bh=b_same[2]-b_same[0],b_same[3]-b_same[1]
            if bw>=18 and bh>=14 and (fr>=0.52 or (bw>=72 and bh>=54 and fr>=0.35)):
                skip_noisy=False
                if self._np is not None and "flat" in data and bw<90 and bh<90 and fr<0.65:
                    flat=data["flat"]
                    x1,y1,x2,y2=b_same
                    ext_clean=0.25*(
                        float(flat[max(0,y1-2),x1:x2].mean())+float(flat[min(ch-1,y2+1),x1:x2].mean())+
                        float(flat[y1:y2,max(0,x1-2)].mean())+float(flat[y1:y2,min(cw-1,x2+1)].mean())
                    )
                    if ext_clean<0.32: skip_noisy=True
                if not skip_noisy:
                    out.append((b_same,0.74 if fr>=0.78 else 0.65))

        # Local content component (for borderless icons, avatars, headings inside uniform cards).
        parent_box=None
        cands=[(b,sc) for b,sc in border_boxes if sc>=0.72 and (b[2]-b[0])>=40 and (b[3]-b[1])>=30]
        if same_res:
            bs,fr=same_res
            if fr>=0.45 and (bs[2]-bs[0])>=48 and (bs[3]-bs[1])>=36:
                cands.append((bs,0.68))
        cands.sort(key=lambda item:(item[0][2]-item[0][0])*(item[0][3]-item[0][1]))
        if cands:
            parent_box=cands[0][0]
            px1=max(0,min(sw-1,parent_box[0]//step+1))
            py1=max(0,min(sh-1,parent_box[1]//step+1))
            px2=max(px1,min(sw-1,(parent_box[2]-1)//step-1))
            py2=max(py1,min(sh-1,(parent_box[3]-1)//step-1))
            samples=[]
            if px2-px1>=8 and py2-py1>=6:
                for sx in range(px1,px2+1,max(1,(px2-px1)//14)):
                    samples.append(get_px(sx,py1)); samples.append(get_px(sx,py2))
                for sy in range(py1,py2+1,max(1,(py2-py1)//14)):
                    samples.append(get_px(px1,sy)); samples.append(get_px(px2,sy))
        else:
            parent_box=(0,0,cw,ch)
            px1,py1,px2,py2=0,0,sw-1,sh-1
            samples=[]
            for dx,dy in ((-24,0),(24,0),(0,-24),(0,24),(-48,-24),(48,-24),(-48,24),(48,24),(-80,0),(80,0),(0,-80),(0,80)):
                sx=max(0,min(sw-1,gx+dx//step)); sy=max(0,min(sh-1,gy+dy//step))
                samples.append(get_px(sx,sy))

        if len(samples)>=6:
            counts={}
            for p in samples:
                q=(p[0]//10,p[1]//10,p[2]//10)
                counts[q]=counts.get(q,0)+1
            dom_q,dom_cnt=max(counts.items(),key=lambda kv:kv[1])
            if dom_cnt>=0.52*len(samples):
                bg_pts=[p for p in samples if (p[0]//10,p[1]//10,p[2]//10)==dom_q]
                bg=(sum(p[0] for p in bg_pts)//len(bg_pts),sum(p[1] for p in bg_pts)//len(bg_pts),sum(p[2] for p in bg_pts)//len(bg_pts))
                if max(abs(c0[0]-bg[0]),abs(c0[1]-bg[1]),abs(c0[2]-bg[2]))>14:
                    fg_res=flood(gx,gy,bg,tol=12,invert=True,bounds=(px1,py1,px2,py2),bridge_fg=True)
                    if fg_res:
                        b_fg,_=fg_res
                        fw,fh=b_fg[2]-b_fg[0],b_fg[3]-b_fg[1]
                        pa=(parent_box[2]-parent_box[0])*(parent_box[3]-parent_box[1])
                        if fw>=14 and fh>=12 and (fw*fh)<0.82*pa:
                            out.append((b_fg,0.85))
        return out

    def detect(self,ix,iy,window_box):
        wx1,wy1,wx2,wy2=window_box
        lx=max(0,min(wx2-wx1-1,ix-wx1))
        ly=max(0,min(wy2-wy1-1,iy-wy1))
        data=self._get_win_data(window_box)
        borders=self._border_candidates(data,lx,ly)
        fills=self._fill_candidates(data,lx,ly,borders)
        raw=[]
        for b,sc in borders+fills:
            if b[2]-b[0]>=16 and b[3]-b[1]>=12:
                gb=(wx1+b[0],wy1+b[1],wx1+b[2],wy1+b[3])
                if gb[0]-2<=ix<=gb[2]+2 and gb[1]-2<=iy<=gb[3]+2:
                    raw.append((gb,sc))

        raw.sort(key=lambda item:item[1],reverse=True)
        clustered=[]
        for b,sc in raw:
            if not any(_box_iou(b,k)>0.80 for k,_ in clustered):
                clustered.append((b,sc))

        nested=[]
        for b,sc in clustered:
            ba=(b[2]-b[0])*(b[3]-b[1])
            if not all(_box_inter_small_ratio(b,k)>=0.85 for k,_ in nested):
                continue
            if any(ba<0.85*((k[2]-k[0])*(k[3]-k[1])) for k,_ in nested) and sc<0.68:
                continue
            nested.append((b,sc))
            if len(nested)>=5:
                break

        dedup=[b for b,_ in sorted(nested,key=lambda item:(item[0][2]-item[0][0])*(item[0][3]-item[0][1]))]
        if not any(_box_iou(window_box,k)>0.88 for k in dedup):
            dedup.append(window_box)
        return dedup

def get_virtual_screen_origin(image):
    """Return physical (x, y, w, h) of the Windows virtual screen."""
    try:
        import ctypes
        u=ctypes.windll.user32
        x,y,w,h=u.GetSystemMetrics(76),u.GetSystemMetrics(77),u.GetSystemMetrics(78),u.GetSystemMetrics(79)
        if w>0 and h>0: return (x,y,w,h)
    except Exception: pass
    return (0,0,image.width,image.height)

def enumerate_windows(image,origin,exclude_hwnd=None):
    """Collect visible, non-cloaked top-level window bounds in z-order (image coords)."""
    windows=[]
    try:
        import ctypes, ctypes.wintypes
        import win32gui
        dwmapi=ctypes.windll.dwmapi
        ox,oy=origin[0],origin[1]
        iw,ih=image.width,image.height
        skip_classes={"Progman","WorkerW","ApplicationFrameInputSinkWindow"}
        def _cb(hwnd,_):
            if exclude_hwnd and hwnd==exclude_hwnd: return
            if not win32gui.IsWindowVisible(hwnd) or win32gui.IsIconic(hwnd): return
            cls_name=win32gui.GetClassName(hwnd)
            if cls_name in skip_classes: return
            cloaked=ctypes.c_int(0)
            try:
                if dwmapi.DwmGetWindowAttribute(ctypes.wintypes.HWND(hwnd),ctypes.wintypes.DWORD(14),ctypes.byref(cloaked),ctypes.sizeof(cloaked))==0 and cloaked.value!=0:
                    return
            except Exception: pass
            rect=ctypes.wintypes.RECT()
            bounds=None
            try:
                if dwmapi.DwmGetWindowAttribute(ctypes.wintypes.HWND(hwnd),ctypes.wintypes.DWORD(9),ctypes.byref(rect),ctypes.sizeof(rect))==0:
                    bounds=(rect.left,rect.top,rect.right,rect.bottom)
            except Exception: pass
            if bounds is None:
                bounds=win32gui.GetWindowRect(hwnd)
            x1=max(0,bounds[0]-ox); y1=max(0,bounds[1]-oy)
            x2=min(iw,bounds[2]-ox); y2=min(ih,bounds[3]-oy)
            if x2-x1<20 or y2-y1<20: return
            title=win32gui.GetWindowText(hwnd).strip()
            windows.append({"hwnd":hwnd,"title":title or cls_name,"box":(x1,y1,x2,y2)})
        win32gui.EnumWindows(_cb,None)
    except Exception: pass
    return windows

class RegionSelector(QDialog):
    def __init__(self,image,windows=None,mode=None):
        super().__init__(None,Qt.WindowType.FramelessWindowHint|Qt.WindowType.WindowStaysOnTopHint)
        self.image=image
        self.origin=get_virtual_screen_origin(image)
        self.windows=windows
        self.mode=mode if mode in VALID_CAPTURE_MODES else load_last_capture_mode()
        self.start=self.end=self.selection=None
        self.lasso_points=[]
        self.hover_window=None
        self.hover_monitor=None
        self.element_detector=None
        self.elem_candidates=[]
        self.elem_depth=0
        self.hover_element=None
        self._last_elem_pos=None
        self.color_ranges=[]
        self.color_active_idx=-1
        self.color_default_tol=28
        self.color_flood=False
        self.color_cutout=True
        self.color_invert=False
        self.color_sync_all=False
        self._color_full_rgb=None
        self._color_preview_rgb=None
        self._color_overlay_pix=None
        self._color_bbox=None
        self._color_hover_pos=None
        self._color_tol_labels=[]
        self.ruler_axis="both"
        self.ruler_tol=12
        self.ruler_pos=None
        self.ruler_span=None
        self._ruler_np=None
        self._ruler_drag_active=False
        self.multi_mode=False
        self.captured_images=[]
        self.captured_boxes=[]
        self.toast_text=""
        self._toast_timer=QTimer(self)
        self._toast_timer.setSingleShot(True)
        self._toast_timer.timeout.connect(self._clear_toast)
        self.result_image=None
        self._base_pixmap=pil_to_pixmap(self.image)
        self.pixmap=self._base_pixmap
        self.setMouseTracking(True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self.setCursor(Qt.CursorShape.CrossCursor)

        screens=QApplication.screens()
        self.virtual_rect=QRect()
        for s in screens: self.virtual_rect=self.virtual_rect.united(s.geometry())
        if self.virtual_rect.isEmpty():
            self.virtual_rect=QRect(0,0,image.width,image.height)
        self.monitors=[s.geometry().translated(-self.virtual_rect.topLeft()) for s in screens] or [QRect(0,0,self.virtual_rect.width(),self.virtual_rect.height())]
        primary=QApplication.primaryScreen()
        self.primary_local=primary.geometry().translated(-self.virtual_rect.topLeft()) if primary else QRect(0,0,self.virtual_rect.width(),self.virtual_rect.height())
        self.setGeometry(self.virtual_rect)

        self._build_toolbar()
        self._build_color_hud()
        self._build_ruler_hud()

    def _build_toolbar(self):
        self.toolbar=QFrame(self)
        self.toolbar.setObjectName("captureBar")
        self.toolbar.setAttribute(Qt.WidgetAttribute.WA_NoMousePropagation,True)
        self.toolbar.setCursor(Qt.CursorShape.ArrowCursor)
        self.toolbar.setStyleSheet(f"""
            QFrame#captureBar {{
                background: rgba(17, 17, 17, 238);
                border: 1px solid {CP_DIM};
                border-radius: 10px;
            }}
            QToolButton {{
                background: transparent;
                border: 1px solid transparent;
                border-radius: 7px;
                color: {CP_TEXT};
                font-family: '{UI_FONT}';
                font-size: 9pt;
                font-weight: bold;
                padding: 0;
            }}
            QToolButton:hover {{
                background: #252525;
                border-color: {CP_DIM};
                color: {CP_YELLOW};
            }}
            QToolButton:checked {{
                background: rgba(0, 240, 255, 36);
                border: 1px solid {CP_CYAN};
                color: {CP_CYAN};
            }}
            QToolButton#multiBtn:checked {{
                background: rgba(252, 238, 10, 38);
                border: 1px solid {CP_YELLOW};
                color: {CP_YELLOW};
            }}
            QToolButton#cancelBtn:hover {{
                background: rgba(255, 0, 60, 40);
                border-color: {CP_RED};
                color: {CP_RED};
            }}
        """)
        shadow=QGraphicsDropShadowEffect(self.toolbar)
        shadow.setBlurRadius(22); shadow.setOffset(0,6); shadow.setColor(QColor(0,0,0,180))
        self.toolbar.setGraphicsEffect(shadow)

        bar=QHBoxLayout(self.toolbar); bar.setContentsMargins(6,5,6,5); bar.setSpacing(4)
        self.mode_buttons={}
        for mode,tip in (
            ("rect","Rectangle snip (1 / R)"),
            ("window","Window snip (2 / W)"),
            ("element","Element snip (5 / E) — click div/img/card, scroll or ↑/↓ to expand"),
            ("fullscreen","Full screen snip (3 / F)"),
            ("freeform","Freeform snip (4 / L)"),
            ("color","Color range snip (6 / C) — click to add colors, scroll to adjust range"),
            ("ruler","Screen Ruler / Scale (7 / U) — measure distance between color edges"),
        ):
            btn=QToolButton(self.toolbar)
            btn.setToolTip(tip)
            btn.setCheckable(True); btn.setAutoExclusive(True)
            btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonIconOnly)
            btn.setIconSize(QSize(19,19))
            btn.setFixedSize(40,34)
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setChecked(mode==self.mode)
            btn.clicked.connect(lambda checked=False,m=mode:self.set_mode(m))
            self.mode_buttons[mode]=btn
            bar.addWidget(btn)

        sep0=QFrame(self.toolbar); sep0.setFixedSize(1,20); sep0.setStyleSheet(f"background:{CP_DIM};border:none;")
        bar.addWidget(sep0)

        self.multi_btn=QToolButton(self.toolbar)
        self.multi_btn.setObjectName("multiBtn")
        self.multi_btn.setToolTip("Multi-capture toggle (M) — ON to grab multiple shots, click again to open")
        self.multi_btn.setCheckable(True)
        self.multi_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.multi_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonIconOnly)
        self.multi_btn.setIconSize(QSize(19,19))
        self.multi_btn.setFixedSize(40,34)
        self.multi_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.multi_btn.clicked.connect(self.toggle_multi)
        bar.addWidget(self.multi_btn)

        self.multi_count_badge=QLabel("0",self.toolbar)
        self.multi_count_badge.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.multi_count_badge.setMinimumWidth(24)
        self.multi_count_badge.setFixedHeight(22)
        self.multi_count_badge.setVisible(False)
        bar.addWidget(self.multi_count_badge)

        sep=QFrame(self.toolbar); sep.setFixedSize(1,20); sep.setStyleSheet(f"background:{CP_DIM};border:none;")
        bar.addWidget(sep)

        cancel=QToolButton(self.toolbar)
        cancel.setObjectName("cancelBtn")
        cancel.setToolTip("Cancel (Esc)")
        cancel.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        cancel.setIcon(svg_icon(CAPTURE_MODE_SVGS["close"].format(c=CP_TEXT)))
        cancel.setIconSize(QSize(17,17))
        cancel.setFixedSize(36,34)
        cancel.setCursor(Qt.CursorShape.PointingHandCursor)
        cancel.clicked.connect(self.reject)
        bar.addWidget(cancel)

        self._refresh_mode_icons()
        self.toolbar.adjustSize()
        self._position_toolbar()

    def _refresh_mode_icons(self):
        for mode,btn in self.mode_buttons.items():
            color=CP_CYAN if mode==self.mode else CP_TEXT
            btn.setIcon(svg_icon(CAPTURE_MODE_SVGS[mode].format(c=color)))
        if hasattr(self,"multi_btn"):
            mc=CP_YELLOW if self.multi_mode else CP_TEXT
            self.multi_btn.setIcon(svg_icon(CAPTURE_MODE_SVGS["multi"].format(c=mc)))
            count=len(self.captured_images)
            if count>0:
                self.multi_btn.setToolTip(f"Finish & open {count} screenshot{'s' if count!=1 else ''} (M / Enter)")
            else:
                self.multi_btn.setToolTip("Multi-capture toggle (M) — ON to grab multiple shots, click again to open")
            if hasattr(self,"multi_count_badge"):
                show_badge=self.multi_mode or count>0
                self.multi_count_badge.setVisible(show_badge)
                self.multi_count_badge.setText(str(count))
                self.multi_count_badge.setToolTip(f"{count} screenshot{'s' if count!=1 else ''} captured")
                if count>0:
                    self.multi_count_badge.setStyleSheet(f"color:#05070a;background:{CP_YELLOW};border:none;border-radius:11px;font-family:'{UI_FONT}';font-size:8.5pt;font-weight:bold;padding:0 6px;")
                else:
                    self.multi_count_badge.setStyleSheet(f"color:{CP_YELLOW};background:rgba(252,238,10,0.12);border:1px solid rgba(252,238,10,0.35);border-radius:11px;font-family:'{UI_FONT}';font-size:8.5pt;font-weight:bold;padding:0 6px;")
            self.toolbar.adjustSize()
            self._position_toolbar()

    def _show_toast(self,text,ms=1700):
        self.toast_text=text
        self._toast_timer.start(ms)
        self.update()

    def _clear_toast(self):
        self.toast_text=""
        self.update()

    def toggle_multi(self):
        if self.multi_mode:
            # Toggling OFF after taking shots immediately opens the main GUI with all of them.
            if self.captured_images:
                self.result_image=self.captured_images[0]
                self.accept()
                return
            self.multi_mode=False
            self.multi_btn.setChecked(False)
            self._refresh_mode_icons()
            self._show_toast("Multi-capture OFF",1200)
        else:
            self.multi_mode=True
            self.multi_btn.setChecked(True)
            self._refresh_mode_icons()
            self._show_toast("Multi-capture ON  •  capture shots, then click toggle again to finish",2200)
        self.setFocus()
        self.update()

    def _record_capture(self,box,img):
        if self.multi_mode:
            self.captured_images.append(img)
            self.captured_boxes.append(box)
            self._refresh_mode_icons()
            n=len(self.captured_images)
            self._show_toast(f"✓ Shot #{n} captured  •  click toggle (M) when done  •  Ctrl+Z undo",2000)
            self.update()
        else:
            self.selection=box
            self.captured_images=[img]
            self.result_image=img
            self.accept()

    def _build_color_hud(self):
        self.color_hud=QFrame(self)
        self.color_hud.setObjectName("colorHud")
        self.color_hud.setAttribute(Qt.WidgetAttribute.WA_NoMousePropagation,True)
        self.color_hud.setCursor(Qt.CursorShape.ArrowCursor)
        self.color_hud.setMaximumWidth(min(780,max(420,self.primary_local.width()-40)))
        self.color_hud.setStyleSheet(f"""
            QFrame#colorHud {{
                background: rgba(14, 16, 22, 240);
                border: 1px solid {CP_DIM};
                border-radius: 10px;
            }}
            QLabel {{
                background: transparent;
                border: none;
                color: {CP_TEXT};
                font-family: '{UI_FONT}';
                font-size: 8.5pt;
            }}
            QToolButton {{
                background: #1a1e29;
                border: 1px solid {CP_DIM};
                border-radius: 6px;
                color: {CP_TEXT};
                font-family: '{UI_FONT}';
                font-size: 8pt;
                font-weight: bold;
                padding: 3px 8px;
            }}
            QToolButton:hover {{
                background: #252b3b;
                border-color: {CP_CYAN};
                color: {CP_CYAN};
            }}
            QToolButton:checked {{
                background: rgba(0, 240, 255, 36);
                border: 1px solid {CP_CYAN};
                color: {CP_CYAN};
            }}
            QToolButton#colorCaptureBtn {{
                background: rgba(0, 240, 255, 42);
                border: 1px solid {CP_CYAN};
                color: {CP_CYAN};
                padding: 3px 11px;
            }}
            QToolButton#colorCaptureBtn:hover {{
                background: {CP_CYAN};
                color: #050505;
            }}
            QToolButton#colorCaptureBtn:disabled {{
                background: #151820;
                border-color: #262b38;
                color: #5b6273;
            }}
            QToolButton#colorClearBtn:hover {{
                background: rgba(255, 0, 60, 36);
                border-color: {CP_RED};
                color: {CP_RED};
            }}
            QSlider::groove:horizontal {{
                background: #262b38;
                height: 5px;
                border-radius: 2px;
            }}
            QSlider::sub-page:horizontal {{
                background: {CP_CYAN};
                border-radius: 2px;
            }}
            QSlider::handle:horizontal {{
                background: {CP_YELLOW};
                border: 1px solid #050505;
                width: 13px;
                height: 13px;
                margin: -4px 0;
                border-radius: 6px;
            }}
        """)
        shadow=QGraphicsDropShadowEffect(self.color_hud)
        shadow.setBlurRadius(20); shadow.setOffset(0,6); shadow.setColor(QColor(0,0,0,180))
        self.color_hud.setGraphicsEffect(shadow)

        root=QVBoxLayout(self.color_hud); root.setContentsMargins(10,7,10,7); root.setSpacing(6)

        row1=QHBoxLayout(); row1.setSpacing(5)
        lbl=QLabel("RANGE")
        lbl.setStyleSheet(f"color:{CP_YELLOW};font-weight:bold;font-size:8pt;letter-spacing:0.8px;")
        row1.addWidget(lbl)

        self.color_minus_btn=QToolButton(self.color_hud)
        self.color_minus_btn.setText("-"); self.color_minus_btn.setFixedSize(24,24)
        self.color_minus_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_minus_btn.setToolTip("Decrease color range (- / ↓ / Scroll Down)")
        self.color_minus_btn.clicked.connect(lambda:self._adjust_color_tol(-5))
        row1.addWidget(self.color_minus_btn)

        self.color_slider=QSlider(Qt.Orientation.Horizontal,self.color_hud)
        self.color_slider.setRange(0,255); self.color_slider.setValue(self.color_default_tol)
        self.color_slider.setFixedWidth(120)
        self.color_slider.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_slider.setToolTip("Adjust color range tolerance on the fly (0-255)")
        self.color_slider.valueChanged.connect(self._on_color_slider)
        row1.addWidget(self.color_slider)

        self.color_plus_btn=QToolButton(self.color_hud)
        self.color_plus_btn.setText("+"); self.color_plus_btn.setFixedSize(24,24)
        self.color_plus_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_plus_btn.setToolTip("Increase color range (+ / ↑ / Scroll Up)")
        self.color_plus_btn.clicked.connect(lambda:self._adjust_color_tol(5))
        row1.addWidget(self.color_plus_btn)

        self.color_tol_lbl=QLabel(f"±{self.color_default_tol}")
        self.color_tol_lbl.setFixedWidth(40)
        self.color_tol_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.color_tol_lbl.setStyleSheet(f"color:{CP_CYAN};font-weight:bold;font-size:8.5pt;")
        row1.addWidget(self.color_tol_lbl)

        self.color_all_btn=QToolButton(self.color_hud)
        self.color_all_btn.setText("ALL"); self.color_all_btn.setCheckable(True); self.color_all_btn.setFixedHeight(24)
        self.color_all_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_all_btn.setToolTip("Sync slider/scroll across ALL added color ranges (or hold Shift+Scroll)")
        self.color_all_btn.toggled.connect(self._toggle_color_sync_all)
        row1.addWidget(self.color_all_btn)

        sep1=QFrame(self.color_hud); sep1.setFixedSize(1,16); sep1.setStyleSheet(f"background:{CP_DIM};border:none;")
        row1.addWidget(sep1)

        self.color_flood_btn=QToolButton(self.color_hud)
        self.color_flood_btn.setText("FLOOD"); self.color_flood_btn.setCheckable(True); self.color_flood_btn.setFixedHeight(24)
        self.color_flood_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_flood_btn.setToolTip("Contiguous flood fill from clicked points only (G)")
        self.color_flood_btn.toggled.connect(self._toggle_color_flood)
        row1.addWidget(self.color_flood_btn)

        self.color_cutout_btn=QToolButton(self.color_hud)
        self.color_cutout_btn.setText("CUTOUT"); self.color_cutout_btn.setCheckable(True); self.color_cutout_btn.setChecked(True); self.color_cutout_btn.setFixedHeight(24)
        self.color_cutout_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_cutout_btn.setToolTip("Transparent RGBA cutout vs solid bounding box crop (T)")
        self.color_cutout_btn.toggled.connect(self._toggle_color_cutout)
        row1.addWidget(self.color_cutout_btn)

        self.color_invert_btn=QToolButton(self.color_hud)
        self.color_invert_btn.setText("INVERT"); self.color_invert_btn.setCheckable(True); self.color_invert_btn.setFixedHeight(24)
        self.color_invert_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_invert_btn.setToolTip("Invert selection mask (I)")
        self.color_invert_btn.toggled.connect(self._toggle_color_invert)
        row1.addWidget(self.color_invert_btn)

        sep2=QFrame(self.color_hud); sep2.setFixedSize(1,16); sep2.setStyleSheet(f"background:{CP_DIM};border:none;")
        row1.addWidget(sep2)

        self.color_clear_btn=QToolButton(self.color_hud)
        self.color_clear_btn.setObjectName("colorClearBtn")
        self.color_clear_btn.setText("CLEAR"); self.color_clear_btn.setFixedHeight(24)
        self.color_clear_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_clear_btn.setToolTip("Clear all sampled color ranges")
        self.color_clear_btn.clicked.connect(self._clear_color_ranges)
        row1.addWidget(self.color_clear_btn)

        self.color_capture_btn=QToolButton(self.color_hud)
        self.color_capture_btn.setObjectName("colorCaptureBtn")
        self.color_capture_btn.setText("CAPTURE ✓"); self.color_capture_btn.setFixedHeight(24)
        self.color_capture_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.color_capture_btn.setEnabled(False)
        self.color_capture_btn.setToolTip("Capture selected color range(s) (Enter / Space)")
        self.color_capture_btn.clicked.connect(self._finish_color_range)
        row1.addWidget(self.color_capture_btn)
        root.addLayout(row1)

        self.color_swatch_scroll=QScrollArea(self.color_hud)
        self.color_swatch_scroll.setFixedHeight(28)
        self.color_swatch_scroll.setWidgetResizable(True)
        self.color_swatch_scroll.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.color_swatch_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        self.color_swatch_scroll.setStyleSheet(f"QScrollArea{{background:transparent;border:none;}} QScrollBar:horizontal{{background:transparent;height:4px;}} QScrollBar::handle:horizontal{{background:#2e3444;border-radius:2px;}} QScrollBar::add-line:horizontal,QScrollBar::sub-line:horizontal{{width:0;}}")
        self.color_swatch_host=QWidget(self.color_swatch_scroll)
        self.color_swatch_host.setStyleSheet("background:transparent;")
        self.color_swatch_layout=QHBoxLayout(self.color_swatch_host)
        self.color_swatch_layout.setContentsMargins(0,0,0,0); self.color_swatch_layout.setSpacing(6)
        self.color_swatch_scroll.setWidget(self.color_swatch_host)
        root.addWidget(self.color_swatch_scroll)

        self.color_hud.setVisible(False)

    def _position_color_hud(self):
        if not hasattr(self,"color_hud"): return
        self.color_hud.adjustSize()
        x=self.primary_local.center().x()-self.color_hud.width()//2
        y=self.toolbar.geometry().bottom()+8
        self.color_hud.move(x,y)
        self.color_hud.raise_()

    def _build_ruler_hud(self):
        self.ruler_hud=QFrame(self)
        self.ruler_hud.setObjectName("rulerHud")
        self.ruler_hud.setAttribute(Qt.WidgetAttribute.WA_NoMousePropagation,True)
        self.ruler_hud.setCursor(Qt.CursorShape.ArrowCursor)
        self.ruler_hud.setStyleSheet(f"""
            QFrame#rulerHud {{
                background: rgba(14, 16, 22, 240);
                border: 1px solid {CP_DIM};
                border-radius: 10px;
            }}
            QLabel {{
                background: transparent;
                border: none;
                color: {CP_TEXT};
                font-family: '{UI_FONT}';
                font-size: 8.5pt;
            }}
            QToolButton {{
                background: #1a1e29;
                border: 1px solid {CP_DIM};
                border-radius: 6px;
                color: {CP_TEXT};
                font-family: '{UI_FONT}';
                font-size: 8pt;
                font-weight: bold;
                padding: 3px 9px;
            }}
            QToolButton:hover {{
                background: #252b3b;
                border-color: {CP_CYAN};
                color: {CP_CYAN};
            }}
            QToolButton:checked {{
                background: rgba(0, 240, 255, 36);
                border: 1px solid {CP_CYAN};
                color: {CP_CYAN};
            }}
        """)
        shadow=QGraphicsDropShadowEffect(self.ruler_hud)
        shadow.setBlurRadius(20); shadow.setOffset(0,6); shadow.setColor(QColor(0,0,0,180))
        self.ruler_hud.setGraphicsEffect(shadow)

        row=QHBoxLayout(self.ruler_hud); row.setContentsMargins(10,6,10,6); row.setSpacing(6)
        lbl=QLabel("RULER")
        lbl.setStyleSheet(f"color:{CP_YELLOW};font-weight:bold;font-size:8pt;letter-spacing:0.8px;")
        row.addWidget(lbl)

        self.ruler_axis_btns={}
        for axis,text,tip in (
            ("both","H + V","Measure both horizontal and vertical color edges (Tab to cycle)"),
            ("h","H ↔","Measure horizontal color edges only (X)"),
            ("v","V ↕","Measure vertical color edges only (Y)"),
        ):
            btn=QToolButton(self.ruler_hud)
            btn.setText(text); btn.setToolTip(tip)
            btn.setCheckable(True); btn.setFixedHeight(24)
            btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            btn.setChecked(axis==self.ruler_axis)
            btn.clicked.connect(lambda checked=False,a=axis:self._set_ruler_axis(a))
            self.ruler_axis_btns[axis]=btn
            row.addWidget(btn)

        sep=QFrame(self.ruler_hud); sep.setFixedSize(1,16); sep.setStyleSheet(f"background:{CP_DIM};border:none;")
        row.addWidget(sep)

        tol_lbl=QLabel("COLOR TOL")
        tol_lbl.setStyleSheet(f"color:{CP_SUBTEXT};font-size:7.5pt;font-weight:bold;")
        row.addWidget(tol_lbl)

        self.ruler_tol_minus=QToolButton(self.ruler_hud)
        self.ruler_tol_minus.setText("−"); self.ruler_tol_minus.setFixedSize(24,24)
        self.ruler_tol_minus.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.ruler_tol_minus.setToolTip("Decrease color edge tolerance (- / Scroll down)")
        self.ruler_tol_minus.clicked.connect(lambda:self._adjust_ruler_tol(-3))
        row.addWidget(self.ruler_tol_minus)

        self.ruler_tol_val=QLabel(f"±{self.ruler_tol}")
        self.ruler_tol_val.setMinimumWidth(34)
        self.ruler_tol_val.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.ruler_tol_val.setStyleSheet(f"color:{CP_CYAN};font-weight:bold;")
        row.addWidget(self.ruler_tol_val)

        self.ruler_tol_plus=QToolButton(self.ruler_hud)
        self.ruler_tol_plus.setText("+"); self.ruler_tol_plus.setFixedSize(24,24)
        self.ruler_tol_plus.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        self.ruler_tol_plus.setToolTip("Increase color edge tolerance (+ / Scroll up)")
        self.ruler_tol_plus.clicked.connect(lambda:self._adjust_ruler_tol(3))
        row.addWidget(self.ruler_tol_plus)

        self.ruler_hud.setVisible(False)

    def _position_ruler_hud(self):
        if not hasattr(self,"ruler_hud"): return
        self.ruler_hud.adjustSize()
        x=self.primary_local.center().x()-self.ruler_hud.width()//2
        y=self.toolbar.geometry().bottom()+8
        self.ruler_hud.move(x,y)
        self.ruler_hud.raise_()

    def _position_toolbar(self):
        self.toolbar.adjustSize()
        x=self.primary_local.center().x()-self.toolbar.width()//2
        y=self.primary_local.top()+18
        self.toolbar.move(x,y)
        self.toolbar.raise_()
        self._position_color_hud()
        self._position_ruler_hud()

    def _ensure_color_buffers(self):
        if self._color_full_rgb is None:
            self._color_full_rgb=self.image.convert("RGB")
        if self._color_preview_rgb is None:
            iw,ih=self._color_full_rgb.size
            scale=min(1.0,1280.0/max(1,iw,ih))
            if scale<1.0:
                pw=max(1,int(round(iw*scale))); ph=max(1,int(round(ih*scale)))
                self._color_preview_rgb=self._color_full_rgb.resize((pw,ph),Image.Resampling.NEAREST)
            else:
                self._color_preview_rgb=self._color_full_rgb

    def _compute_color_mask(self,rgb_img,ranges,flood=False,invert=False,scale_from=None):
        if not ranges: return None
        total=None
        for item in ranges:
            r,g,b=item["rgb"]
            tol=max(0,min(255,int(item["tol"])))
            diff=ImageChops.difference(rgb_img,Image.new("RGB",rgb_img.size,(r,g,b)))
            dr,dg,db=diff.split()
            mx=ImageChops.lighter(ImageChops.lighter(dr,dg),db)
            lut=[255 if v<=tol else 0 for v in range(256)]
            m=mx.point(lut)
            total=m if total is None else ImageChops.lighter(total,m)
        if total is None: return None
        if flood:
            w,h=rgb_img.size
            buf=total.tobytes()
            seeds=[]
            for item in ranges:
                ix,iy=item["seed"]
                if scale_from is not None:
                    iw,ih=scale_from
                    sx=max(0,min(w-1,int(ix*w/max(1,iw))))
                    sy=max(0,min(h-1,int(iy*h/max(1,ih))))
                    if not buf[sy*w+sx]:
                        found=False
                        for dy in (-1,0,1):
                            for dx in (-1,0,1):
                                nx,ny=sx+dx,sy+dy
                                if 0<=nx<w and 0<=ny<h and buf[ny*w+nx]:
                                    sx,sy=nx,ny; found=True; break
                            if found: break
                else:
                    sx=max(0,min(w-1,ix)); sy=max(0,min(h-1,iy))
                seeds.append((sx,sy))
            total=Image.frombytes("L",(w,h),_flood_mask_bytes(buf,w,h,seeds))
        if invert:
            total=ImageChops.invert(total)
        return total

    def _rebuild_color_overlay(self):
        if self.mode!="color" or not self.color_ranges:
            self._color_overlay_pix=None
            self._color_bbox=None
            self._update_color_capture_btn()
            self.update()
            return
        self._ensure_color_buffers()
        iw,ih=self._color_full_rgb.size
        mask=self._compute_color_mask(self._color_preview_rgb,self.color_ranges,flood=self.color_flood,invert=self.color_invert,scale_from=(iw,ih))
        pw,ph=mask.size
        bbox=mask.getbbox()
        if not bbox:
            self._color_bbox=None
            rgba=Image.new("RGBA",(pw,ph),(5,7,12,165))
        else:
            sx=iw/pw; sy=ih/ph
            self._color_bbox=(int(round(bbox[0]*sx)),int(round(bbox[1]*sy)),int(round(bbox[2]*sx)),int(round(bbox[3]*sy)))
            edge=ImageChops.subtract(mask.filter(ImageFilter.MaxFilter(3)),mask)
            rgba=Image.new("RGBA",(pw,ph),(5,7,12,160))
            rgba.paste(Image.new("RGBA",(pw,ph),(0,240,255,24)),(0,0),mask)
            rgba.paste(Image.new("RGBA",(pw,ph),(0,240,255,235)),(0,0),edge)
        self._color_overlay_pix=pil_to_pixmap(rgba)
        self._update_color_capture_btn()
        self.update()

    def _update_color_capture_btn(self):
        if not hasattr(self,"color_capture_btn"): return
        has_sel=bool(self.color_ranges and self._color_bbox)
        self.color_capture_btn.setEnabled(has_sel)
        if has_sel:
            x1,y1,x2,y2=self._color_bbox
            self.color_capture_btn.setText(f"CAPTURE {x2-x1}×{y2-y1} ✓")
        else:
            self.color_capture_btn.setText("CAPTURE ✓")
        self.color_clear_btn.setEnabled(bool(self.color_ranges))

    def _refresh_color_hud(self):
        if not hasattr(self,"color_hud"): return
        if 0<=self.color_active_idx<len(self.color_ranges):
            tol=self.color_ranges[self.color_active_idx]["tol"]
        else:
            tol=self.color_default_tol
        self.color_slider.blockSignals(True)
        self.color_slider.setValue(tol)
        self.color_slider.blockSignals(False)
        self.color_tol_lbl.setText(f"±{tol}")
        self._refresh_color_swatches()
        self._update_color_capture_btn()
        self._position_color_hud()

    def _refresh_color_swatches(self):
        self._color_tol_labels=[]
        while self.color_swatch_layout.count():
            item=self.color_swatch_layout.takeAt(0)
            if item.widget(): item.widget().deleteLater()
        if not self.color_ranges:
            hint=QLabel("Click anywhere on screen to sample a color range  •  Click more points to add multiple ranges")
            hint.setStyleSheet(f"color:{UI_MUTED};font-size:8pt;")
            self.color_swatch_layout.addWidget(hint)
            self.color_swatch_layout.addStretch()
            return
        for i,item in enumerate(self.color_ranges):
            r,g,b=item["rgb"]; tol=item["tol"]
            active=(i==self.color_active_idx)
            chip=QFrame(self.color_swatch_host)
            border=CP_CYAN if active else CP_DIM
            bg="rgba(0, 240, 255, 22)" if active else "#171b24"
            chip.setStyleSheet(f"QFrame{{background:{bg};border:1px solid {border};border-radius:6px;}}")
            cl=QHBoxLayout(chip); cl.setContentsMargins(5,2,4,2); cl.setSpacing(4)

            sel_btn=QToolButton(chip)
            sel_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            sel_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            sel_btn.setStyleSheet("QToolButton{background:transparent;border:none;padding:0;}")
            sl=QHBoxLayout(sel_btn); sl.setContentsMargins(0,0,0,0); sl.setSpacing(4)
            dot=QLabel(sel_btn); dot.setFixedSize(12,12)
            dot.setStyleSheet(f"background:rgb({r},{g},{b});border:1px solid rgba(255,255,255,0.45);border-radius:3px;")
            tl=QLabel(f"±{tol}",sel_btn)
            tl.setStyleSheet(f"color:{CP_CYAN if active else CP_TEXT};font-size:7.5pt;font-weight:bold;")
            for w in (dot,tl): w.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
            sl.addWidget(dot); sl.addWidget(tl)
            sel_btn.setToolTip(f"Range #{i+1}: #{r:02X}{g:02X}{b:02X} (±{tol}) — click to adjust")
            sel_btn.clicked.connect(lambda checked=False,idx=i:self._select_color_range(idx))
            cl.addWidget(sel_btn)
            self._color_tol_labels.append(tl)

            del_btn=QToolButton(chip)
            del_btn.setText("×"); del_btn.setFixedSize(16,16)
            del_btn.setFocusPolicy(Qt.FocusPolicy.NoFocus)
            del_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            del_btn.setToolTip(f"Remove color range #{i+1}")
            del_btn.setStyleSheet(f"QToolButton{{background:transparent;border:none;color:{UI_MUTED};font-size:9pt;padding:0;}} QToolButton:hover{{color:{CP_RED};}}")
            del_btn.clicked.connect(lambda checked=False,idx=i:self._remove_color_range(idx))
            cl.addWidget(del_btn)

            self.color_swatch_layout.addWidget(chip)
        self.color_swatch_layout.addStretch()

    def _select_color_range(self,idx):
        if 0<=idx<len(self.color_ranges):
            self.color_active_idx=idx
            self._refresh_color_hud()

    def _add_color_sample(self,pos):
        self._ensure_color_buffers()
        ix,iy=self._widget_to_image(pos)
        ix=max(0,min(self._color_full_rgb.width-1,ix))
        iy=max(0,min(self._color_full_rgb.height-1,iy))
        rgb=self._color_full_rgb.getpixel((ix,iy))
        tol=self.color_ranges[self.color_active_idx]["tol"] if 0<=self.color_active_idx<len(self.color_ranges) else self.color_default_tol
        self.color_ranges.append({"rgb":rgb,"tol":tol,"seed":(ix,iy)})
        self.color_active_idx=len(self.color_ranges)-1
        self._refresh_color_hud()
        self._rebuild_color_overlay()

    def _remove_color_range(self,idx=None):
        if not self.color_ranges: return
        if idx is None:
            idx=self.color_active_idx if 0<=self.color_active_idx<len(self.color_ranges) else len(self.color_ranges)-1
        if 0<=idx<len(self.color_ranges):
            self.color_ranges.pop(idx)
            self.color_active_idx=min(idx,len(self.color_ranges)-1) if self.color_ranges else -1
            self._refresh_color_hud()
            self._rebuild_color_overlay()

    def _clear_color_ranges(self):
        if not self.color_ranges: return
        self.color_ranges=[]
        self.color_active_idx=-1
        self._refresh_color_hud()
        self._rebuild_color_overlay()

    def _set_color_tol(self,val,sync_all=False):
        val=max(0,min(255,int(val)))
        self.color_default_tol=val
        if self.color_ranges:
            if sync_all or self.color_sync_all:
                for idx,item in enumerate(self.color_ranges):
                    item["tol"]=val
                    if idx<len(self._color_tol_labels):
                        self._color_tol_labels[idx].setText(f"±{val}")
            else:
                idx=self.color_active_idx if 0<=self.color_active_idx<len(self.color_ranges) else len(self.color_ranges)-1
                self.color_active_idx=idx
                self.color_ranges[idx]["tol"]=val
                if idx<len(self._color_tol_labels):
                    self._color_tol_labels[idx].setText(f"±{val}")
        self.color_tol_lbl.setText(f"±{val}")
        self.color_slider.blockSignals(True)
        self.color_slider.setValue(val)
        self.color_slider.blockSignals(False)
        if self.color_ranges:
            self._rebuild_color_overlay()
        else:
            self.update()

    def _on_color_slider(self,val):
        self._set_color_tol(val,sync_all=self.color_sync_all)

    def _adjust_color_tol(self,delta,sync_all=False):
        if self.color_ranges and 0<=self.color_active_idx<len(self.color_ranges):
            cur=self.color_ranges[self.color_active_idx]["tol"]
        else:
            cur=self.color_default_tol
        self._set_color_tol(cur+delta,sync_all=sync_all or self.color_sync_all)

    def _toggle_color_sync_all(self,checked):
        self.color_sync_all=bool(checked)

    def _toggle_color_flood(self,checked):
        self.color_flood=bool(checked)
        self._rebuild_color_overlay()

    def _toggle_color_cutout(self,checked):
        self.color_cutout=bool(checked)

    def _toggle_color_invert(self,checked):
        self.color_invert=bool(checked)
        self._rebuild_color_overlay()

    def _finish_color_range(self):
        if not self.color_ranges:
            self._show_toast("Click at least one color on screen first",1600)
            return
        self._ensure_color_buffers()
        mask=self._compute_color_mask(self._color_full_rgb,self.color_ranges,flood=self.color_flood,invert=self.color_invert,scale_from=None)
        bbox=mask.getbbox() if mask else None
        if not bbox:
            self._show_toast("No pixels match the current color range",1800)
            return
        if self.color_cutout:
            crop=self.image.crop(bbox).convert("RGBA")
            crop.putalpha(mask.crop(bbox))
        else:
            crop=self.image.crop(bbox)
        self.color_ranges=[]
        self.color_active_idx=-1
        self._color_overlay_pix=None
        self._color_bbox=None
        self._refresh_color_hud()
        self._record_capture(bbox,crop)

    def _draw_color_loupe(self,p,pos):
        if self._color_full_rgb is None: return
        iw,ih=self._color_full_rgb.size
        ix,iy=self._widget_to_image(pos)
        ix=max(0,min(iw-1,ix)); iy=max(0,min(ih-1,iy))
        r,g,b=self._color_full_rgb.getpixel((ix,iy))

        patch=Image.new("RGB",(9,9),(17,17,17))
        sx1=max(0,ix-4); sy1=max(0,iy-4)
        sx2=min(iw,ix+5); sy2=min(ih,iy+5)
        if sx2>sx1 and sy2>sy1:
            patch.paste(self._color_full_rgb.crop((sx1,sy1,sx2,sy2)),(4-(ix-sx1),4-(iy-sy1)))
        lpix=pil_to_pixmap(patch).scaled(54,54,Qt.AspectRatioMode.IgnoreAspectRatio,Qt.TransformationMode.FastTransformation)

        cur_tol=self.color_ranges[self.color_active_idx]["tol"] if 0<=self.color_active_idx<len(self.color_ranges) else self.color_default_tol
        line1=f"#{r:02X}{g:02X}{b:02X}  ±{cur_tol}"
        line2=f"Click: +Add (#{len(self.color_ranges)+1}) • Scroll: Range"
        fm=p.fontMetrics()
        tw=max(fm.horizontalAdvance(line1)+22,fm.horizontalAdvance(line2))
        box_w=64+tw+16; box_h=68

        bx=pos.x()+20; by=pos.y()+20
        if bx+box_w>self.width()-8: bx=pos.x()-box_w-16
        if by+box_h>self.height()-8: by=pos.y()-box_h-16
        bx=max(8,bx); by=max(8,by)

        panel=QRect(bx,by,box_w,box_h)
        p.setPen(QPen(QColor(CP_CYAN),1))
        p.setBrush(QColor(14,16,22,235))
        p.drawRoundedRect(panel,8,8)

        lrect=QRect(bx+7,by+7,54,54)
        p.drawPixmap(lrect,lpix)
        p.setPen(QPen(QColor(CP_DIM),1)); p.setBrush(Qt.BrushStyle.NoBrush)
        p.drawRect(lrect)
        # Highlight the exact sampled center pixel (4, 4) inside the 9x9 loupe
        p.setPen(QPen(QColor(CP_YELLOW),1.5))
        p.drawRect(QRect(lrect.left()+24,lrect.top()+24,6,6))

        tx=lrect.right()+10
        sw=QRect(tx,by+11,14,14)
        p.setPen(QPen(QColor(255,255,255,140),1))
        p.setBrush(QColor(r,g,b))
        p.drawRoundedRect(sw,3,3)

        p.setPen(QColor(CP_TEXT))
        p.drawText(tx+20,by+22,line1)
        p.setPen(QColor(CP_YELLOW))
        p.drawText(tx,by+44,line2)

    def _ensure_ruler_buffer(self):
        if self._ruler_np is not None: return
        self._ensure_color_buffers()
        try:
            import numpy as np
            self._ruler_np=np.asarray(self._color_full_rgb,dtype=np.int16)
        except Exception:
            self._ruler_np=False

    def _set_ruler_axis(self,axis):
        if axis not in ("both","h","v"): return
        self.ruler_axis=axis
        if hasattr(self,"ruler_axis_btns"):
            for k,btn in self.ruler_axis_btns.items():
                btn.setChecked(k==axis)
        self._recompute_ruler_span()
        self.update()

    def _adjust_ruler_tol(self,delta):
        self.ruler_tol=max(0,min(120,self.ruler_tol+delta))
        if hasattr(self,"ruler_tol_val"):
            self.ruler_tol_val.setText(f"±{self.ruler_tol}")
        self._recompute_ruler_span()
        self.update()

    def _recompute_ruler_span(self):
        if self.mode!="ruler" or self.ruler_pos is None:
            self.ruler_span=None
            return
        self._ensure_ruler_buffer()
        ix,iy=self._widget_to_image(self.ruler_pos)
        iw,ih=self.image.width,self.image.height
        ix=max(0,min(iw-1,ix)); iy=max(0,min(ih-1,iy))
        tol=self.ruler_tol

        left=right=ix
        top=bottom=iy

        if self._ruler_np is not False:
            import numpy as np
            arr=self._ruler_np
            base=arr[iy,ix]
            if self.ruler_axis in ("both","h"):
                row=arr[iy,:,:]
                diff=np.max(np.abs(row-base),axis=1)>tol
                l_idx=np.nonzero(diff[:ix])[0]
                left=int(l_idx[-1])+1 if l_idx.size else 0
                r_idx=np.nonzero(diff[ix+1:])[0]
                right=ix+1+int(r_idx[0])-1 if r_idx.size else iw-1
            if self.ruler_axis in ("both","v"):
                col=arr[:,ix,:]
                diff=np.max(np.abs(col-base),axis=1)>tol
                t_idx=np.nonzero(diff[:iy])[0]
                top=int(t_idx[-1])+1 if t_idx.size else 0
                b_idx=np.nonzero(diff[iy+1:])[0]
                bottom=iy+1+int(b_idx[0])-1 if b_idx.size else ih-1
        else:
            rgb=self._color_full_rgb
            br,bg,bb=rgb.getpixel((ix,iy))
            if self.ruler_axis in ("both","h"):
                for x in range(ix-1,-1,-1):
                    r,g,b=rgb.getpixel((x,iy))
                    if max(abs(r-br),abs(g-bg),abs(b-bb))>tol:
                        left=x+1; break
                else: left=0
                for x in range(ix+1,iw):
                    r,g,b=rgb.getpixel((x,iy))
                    if max(abs(r-br),abs(g-bg),abs(b-bb))>tol:
                        right=x-1; break
                else: right=iw-1
            if self.ruler_axis in ("both","v"):
                for y in range(iy-1,-1,-1):
                    r,g,b=rgb.getpixel((ix,y))
                    if max(abs(r-br),abs(g-bg),abs(b-bb))>tol:
                        top=y+1; break
                else: top=0
                for y in range(iy+1,ih):
                    r,g,b=rgb.getpixel((ix,y))
                    if max(abs(r-br),abs(g-bg),abs(b-bb))>tol:
                        bottom=y-1; break
                else: bottom=ih-1

        self.ruler_span={
            "ix":ix,"iy":iy,
            "left":left,"right":right,
            "top":top,"bottom":bottom,
            "w":right-left+1,"h":bottom-top+1,
        }

    def _ruler_pill_size(self,p,text):
        p.save()
        f=p.font()
        f.setPointSizeF(7.2)
        f.setBold(True)
        p.setFont(f)
        fm=p.fontMetrics()
        tw=fm.horizontalAdvance(text)+10; th=fm.height()+4
        p.restore()
        return tw,th

    def _draw_ruler_pill_rect(self,p,text,rect,accent):
        p.save()
        f=p.font()
        f.setPointSizeF(7.2)
        f.setBold(True)
        p.setFont(f)
        p.setPen(QPen(QColor(accent),1))
        p.setBrush(QColor(14,16,22,248))
        p.drawRoundedRect(rect,4,4)
        p.setPen(QColor(accent))
        p.drawText(rect,Qt.AlignmentFlag.AlignCenter,text)
        p.restore()

    def _draw_ruler_pill(self,p,text,cx,cy,accent):
        tw,th=self._ruler_pill_size(p,text)
        rx=max(8,min(self.width()-tw-8,int(cx-tw//2)))
        ry=max(8,min(self.height()-th-8,int(cy-th//2)))
        pill=QRect(rx,ry,tw,th)
        self._draw_ruler_pill_rect(p,text,pill,accent)
        return pill

    def _draw_ruler_cross_pills(self,p,cx,cy,h_text,v_text):
        mon=self._monitor_at(QPoint(cx,cy))
        bounds=mon[1] if mon else self.rect()
        safe=bounds.adjusted(8,8,-8,-8)
        gap=10
        h_rect=v_rect=None

        if h_text:
            hw,hh=self._ruler_pill_size(p,h_text)
            hx=cx-gap-hw
            hy=cy-gap-hh
            if hx<safe.left(): hx=cx+gap
            if hy<safe.top(): hy=cy+gap
            hx=max(safe.left(),min(safe.right()-hw+1,hx))
            hy=max(safe.top(),min(safe.bottom()-hh+1,hy))
            h_rect=QRect(hx,hy,hw,hh)

        if v_text:
            vw,vh=self._ruler_pill_size(p,v_text)
            vx=cx+gap
            vy=cy+gap
            if vx+vw-1>safe.right(): vx=cx-gap-vw
            if vy+vh-1>safe.bottom(): vy=cy-gap-vh
            vx=max(safe.left(),min(safe.right()-vw+1,vx))
            vy=max(safe.top(),min(safe.bottom()-vh+1,vy))
            v_rect=QRect(vx,vy,vw,vh)

        if h_rect and v_rect and h_rect.adjusted(-4,-4,4,4).intersects(v_rect):
            if h_rect.bottom()+5+v_rect.height()<=safe.bottom():
                v_rect.moveTop(h_rect.bottom()+5)
            else:
                v_rect.moveTop(max(safe.top(),h_rect.top()-5-v_rect.height()))

        if h_rect: self._draw_ruler_pill_rect(p,h_text,h_rect,CP_CYAN)
        if v_rect: self._draw_ruler_pill_rect(p,v_text,v_rect,CP_YELLOW)

    def _copy_ruler_measurement(self):
        if self.start and self.end and (self.end-self.start).manhattanLength()>3:
            b=self._widget_rect_to_image_box(QRect(self.start,self.end).normalized())
            w=b[2]-b[0]; h=b[3]-b[1]
            txt=f"{w} x {h} px"
        elif self.ruler_span:
            sp=self.ruler_span
            if self.ruler_axis=="h": txt=f"{sp['w']} px"
            elif self.ruler_axis=="v": txt=f"{sp['h']} px"
            else: txt=f"{sp['w']} x {sp['h']} px"
        else:
            return
        QApplication.clipboard().setText(txt)
        self._show_toast(f"Copied measurement: {txt}",1600)

    def _refresh_pixmap(self):
        if self.width()<=0 or self.height()<=0 or self._base_pixmap.isNull(): return
        if self._base_pixmap.size()==self.size():
            self.pixmap=self._base_pixmap
        elif self.pixmap.size()!=self.size():
            self.pixmap=self._base_pixmap.scaled(self.size(),Qt.AspectRatioMode.IgnoreAspectRatio,Qt.TransformationMode.FastTransformation)

    def _ensure_windows(self):
        if self.windows is None:
            exclude=int(self.winId()) if self.isVisible() else None
            self.windows=enumerate_windows(self.image,self.origin,exclude_hwnd=exclude)

    def _ensure_element_detector(self):
        if self.element_detector is None:
            self.element_detector=ElementDetector(self.image)

    def _update_hover_element(self,pos,force=False):
        if not force and self._last_elem_pos is not None and (pos-self._last_elem_pos).manhattanLength()<3:
            return
        self._last_elem_pos=pos
        self._ensure_windows()
        self._ensure_element_detector()
        ix,iy=self._widget_to_image(pos)
        win=self._window_at(pos)
        wbox=win["box"] if win else (0,0,self.image.width,self.image.height)
        self.elem_candidates=self.element_detector.detect(ix,iy,wbox)
        self.elem_depth=0
        self.hover_element=self.elem_candidates[0] if self.elem_candidates else None
        self.update()

    def _widget_to_image(self,pt):
        if self.width()<=0 or self.height()<=0: return (0,0)
        ix=int(round(pt.x()*self.image.width/self.width()))
        iy=int(round(pt.y()*self.image.height/self.height()))
        return (max(0,min(self.image.width,ix)),max(0,min(self.image.height,iy)))

    def _widget_rect_to_image_box(self,r):
        x1,y1=self._widget_to_image(r.topLeft())
        x2,y2=self._widget_to_image(QPoint(r.right()+1,r.bottom()+1))
        return (min(x1,x2),min(y1,y2),max(x1,x2),max(y1,y2))

    def _image_box_to_widget_rect(self,box):
        if self.image.width<=0 or self.image.height<=0: return QRect()
        sx=self.width()/self.image.width; sy=self.height()/self.image.height
        x1=int(round(box[0]*sx)); y1=int(round(box[1]*sy))
        x2=int(round(box[2]*sx)); y2=int(round(box[3]*sy))
        return QRect(x1,y1,max(1,x2-x1),max(1,y2-y1))

    def _window_at(self,pos):
        if not self.windows: return None
        ix,iy=self._widget_to_image(pos)
        for win in self.windows:
            x1,y1,x2,y2=win["box"]
            if x1<=ix<x2 and y1<=iy<y2: return win
        return None

    def _monitor_at(self,pos):
        for i,m in enumerate(self.monitors):
            if m.contains(pos): return (i,m)
        return (0,self.monitors[0]) if self.monitors else None

    def _draw_badge(self,p,text,anchor_rect):
        metrics=p.fontMetrics()
        tw=metrics.horizontalAdvance(text); th=metrics.height()
        bw=tw+16; bh=th+8
        bx=max(8,min(self.width()-bw-8,anchor_rect.left()+8))
        by=anchor_rect.top()-bh-6
        if by<8 or (QRect(bx,by,bw,bh).intersects(self.toolbar.geometry())):
            by=min(self.height()-bh-8,max(anchor_rect.top()+10,self.toolbar.geometry().bottom()+8 if QRect(bx,anchor_rect.top()+10,bw,bh).intersects(self.toolbar.geometry()) else anchor_rect.top()+10))
        badge=QRect(bx,by,bw,bh)
        p.setPen(QPen(QColor(CP_CYAN),1))
        p.setBrush(QColor(17,17,17,230))
        p.drawRoundedRect(badge,5,5)
        p.setPen(QPen(QColor(CP_YELLOW),1))
        p.drawText(badge,Qt.AlignmentFlag.AlignCenter,text)

    def set_mode(self,mode,allow_instant=True,save=True):
        if mode not in VALID_CAPTURE_MODES: mode="rect"
        if save: save_last_capture_mode(mode)
        if allow_instant and mode=="fullscreen" and len(self.monitors)<=1:
            box=(0,0,self.image.width,self.image.height)
            self._record_capture(box,self.image.copy())
            return
        self.mode=mode
        self.start=self.end=None
        self.lasso_points=[]
        self.hover_window=None
        self.hover_monitor=None
        self.elem_candidates=[]
        self.elem_depth=0
        self.hover_element=None
        self._last_elem_pos=None
        for m,btn in self.mode_buttons.items(): btn.setChecked(m==mode)
        self._refresh_mode_icons()
        cursor=Qt.CursorShape.CrossCursor if mode in ("rect","freeform","color","ruler") else Qt.CursorShape.PointingHandCursor
        self.setCursor(cursor)
        if hasattr(self,"color_hud"):
            self.color_hud.setVisible(mode=="color")
        if hasattr(self,"ruler_hud"):
            self.ruler_hud.setVisible(mode=="ruler")
        pos=self.mapFromGlobal(self.cursor().pos())
        if mode=="window":
            self._ensure_windows()
            self.hover_window=self._window_at(pos)
        elif mode=="element":
            self._update_hover_element(pos,force=True)
            self._show_toast("Element mode  •  hover div/img/card  •  scroll or ↑/↓ to expand parent",2200)
        elif mode=="fullscreen":
            self.hover_monitor=self._monitor_at(pos)
        elif mode=="color":
            self._ensure_color_buffers()
            self._color_hover_pos=pos
            self._refresh_color_hud()
            self._rebuild_color_overlay()
            self._show_toast("Color range mode  •  click to add colors  •  scroll to adjust range  •  Enter to capture",2400)
        elif mode=="ruler":
            self._ensure_ruler_buffer()
            self.ruler_pos=pos
            self._ruler_drag_active=False
            self._recompute_ruler_span()
            self._position_ruler_hud()
            self._show_toast("Screen Ruler  •  hover to measure color edges  •  drag to measure manually  •  Click to copy",2400)
        self.setFocus()
        self.update()

    def _finish_box(self,box):
        x1,y1,x2,y2=box
        x1=max(0,min(self.image.width-1,x1)); y1=max(0,min(self.image.height-1,y1))
        x2=max(x1+1,min(self.image.width,x2)); y2=max(y1+1,min(self.image.height,y2))
        clamped=(x1,y1,x2,y2)
        self._record_capture(clamped,self.image.crop(clamped))

    def _finish_freeform(self):
        if len(self.lasso_points)<3:
            self.lasso_points=[]; self.update(); return
        img_pts=[self._widget_to_image(pt) for pt in self.lasso_points]
        self.lasso_points=[]
        xs=[pt[0] for pt in img_pts]; ys=[pt[1] for pt in img_pts]
        x1,y1,x2,y2=min(xs),min(ys),max(xs)+1,max(ys)+1
        x1=max(0,x1); y1=max(0,y1); x2=min(self.image.width,x2); y2=min(self.image.height,y2)
        if x2-x1<=2 or y2-y1<=2:
            self.update(); return
        crop=self.image.crop((x1,y1,x2,y2)).convert("RGBA")
        mask=Image.new("L",crop.size,0)
        shifted=[(px-x1,py-y1) for px,py in img_pts]
        ImageDraw.Draw(mask).polygon(shifted,fill=255)
        crop.putalpha(mask)
        self._record_capture((x1,y1,x2,y2),crop)

    def showEvent(self,event):
        self.setGeometry(self.virtual_rect)
        self._refresh_pixmap()
        self._position_toolbar()
        self.set_mode(self.mode,allow_instant=False,save=False)
        super().showEvent(event)

    def resizeEvent(self,event):
        self._refresh_pixmap()
        self._position_toolbar()
        super().resizeEvent(event)

    def paintEvent(self,event):
        if self.pixmap.isNull(): return
        p=QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing,True)
        p.drawPixmap(0,0,self.pixmap)
        p.fillRect(self.rect(),QColor(0,0,0,105))

        # Show subtle numbered outlines for screenshots already queued in multi-capture mode.
        if self.captured_boxes:
            for idx,box in enumerate(self.captured_boxes,1):
                cr=self._image_box_to_widget_rect(box)
                p.setPen(QPen(QColor(252,238,10,165),1.5,Qt.PenStyle.DashLine))
                p.setBrush(QColor(252,238,10,18))
                p.drawRect(cr)
                tag=f"#{idx}"
                fm=p.fontMetrics(); tw=fm.horizontalAdvance(tag)+12; th=fm.height()+4
                pill=QRect(cr.left()+4,cr.top()+4,tw,th)
                p.setPen(QPen(QColor(CP_YELLOW),1)); p.setBrush(QColor(17,17,17,220))
                p.drawRoundedRect(pill,4,4)
                p.drawText(pill,Qt.AlignmentFlag.AlignCenter,tag)
            p.setBrush(Qt.BrushStyle.NoBrush)

        if self.mode=="rect" and self.start and self.end:
            r=QRect(self.start,self.end).normalized()
            p.drawPixmap(r,self.pixmap,r)
            p.setPen(QPen(QColor(CP_CYAN),2)); p.drawRect(r)
            x1,y1,x2,y2=self._widget_rect_to_image_box(r)
            self._draw_badge(p,f"{x2-x1} x {y2-y1}",r)
        elif self.mode=="window" and self.hover_window:
            r=self._image_box_to_widget_rect(self.hover_window["box"])
            p.drawPixmap(r,self.pixmap,r)
            p.setPen(QPen(QColor(CP_CYAN),3)); p.drawRect(r.adjusted(1,1,-1,-1))
            bx1,by1,bx2,by2=self.hover_window["box"]
            title=self.hover_window["title"]
            if len(title)>40: title=title[:39]+"…"
            self._draw_badge(p,f"{title}  •  {bx2-bx1} x {by2-by1}",r)
        elif self.mode=="element" and self.hover_element:
            r=self._image_box_to_widget_rect(self.hover_element)
            p.drawPixmap(r,self.pixmap,r)
            p.setPen(QPen(QColor(CP_CYAN),2)); p.drawRect(r)
            # Crisp corner accent ticks (DevTools-style target frame)
            cl=min(10,max(4,min(r.width(),r.height())//5))
            p.setPen(QPen(QColor(CP_YELLOW),2.5))
            p.drawLine(r.left(),r.top(),r.left()+cl,r.top()); p.drawLine(r.left(),r.top(),r.left(),r.top()+cl)
            p.drawLine(r.right(),r.top(),r.right()-cl,r.top()); p.drawLine(r.right(),r.top(),r.right(),r.top()+cl)
            p.drawLine(r.left(),r.bottom(),r.left()+cl,r.bottom()); p.drawLine(r.left(),r.bottom(),r.left(),r.bottom()-cl)
            p.drawLine(r.right(),r.bottom(),r.right()-cl,r.bottom()); p.drawLine(r.right(),r.bottom(),r.right(),r.bottom()-cl)
            bx1,by1,bx2,by2=self.hover_element
            depth_txt=f"  •  {self.elem_depth+1}/{len(self.elem_candidates)} (Scroll/↑↓)" if len(self.elem_candidates)>1 else ""
            self._draw_badge(p,f"ELEMENT  •  {bx2-bx1} × {by2-by1}{depth_txt}",r)
        elif self.mode=="fullscreen" and self.hover_monitor:
            idx,r=self.hover_monitor
            p.drawPixmap(r,self.pixmap,r)
            p.setPen(QPen(QColor(CP_CYAN),3)); p.drawRect(r.adjusted(1,1,-1,-1))
            x1,y1,x2,y2=self._widget_rect_to_image_box(r)
            text=f"FULL SCREEN  •  {x2-x1} x {y2-y1}  (Click or Enter to capture)" if len(self.monitors)<=1 else f"MONITOR {idx+1}  •  {x2-x1} x {y2-y1}  (Click to capture • A = All)"
            metrics=p.fontMetrics(); bw=metrics.horizontalAdvance(text)+28; bh=metrics.height()+16
            badge=QRect(r.center().x()-bw//2,r.center().y()-bh//2,bw,bh)
            p.setPen(QPen(QColor(CP_CYAN),1)); p.setBrush(QColor(17,17,17,230))
            p.drawRoundedRect(badge,8,8)
            p.setPen(QPen(QColor(CP_YELLOW),1)); p.drawText(badge,Qt.AlignmentFlag.AlignCenter,text)
        elif self.mode=="freeform" and len(self.lasso_points)>=2:
            poly=QPolygon(self.lasso_points)
            path=QPainterPath(); path.addPolygon(QPolygonF([QPointF(pt.x(),pt.y()) for pt in self.lasso_points])); path.closeSubpath()
            p.save(); p.setClipPath(path); p.drawPixmap(0,0,self.pixmap); p.restore()
            pen=QPen(QColor(CP_CYAN),2,Qt.PenStyle.SolidLine,Qt.PenCapStyle.RoundCap,Qt.PenJoinStyle.RoundJoin)
            p.setPen(pen); p.drawPolyline(poly)
            dash=QPen(QColor(CP_YELLOW),1.5,Qt.PenStyle.DashLine)
            p.setPen(dash); p.drawLine(self.lasso_points[-1],self.lasso_points[0])
        elif self.mode=="color":
            if self._color_overlay_pix is not None:
                p.drawPixmap(0,0,self.pixmap)
                p.drawPixmap(self.rect(),self._color_overlay_pix)
                if self._color_bbox:
                    r=self._image_box_to_widget_rect(self._color_bbox)
                    p.setPen(QPen(QColor(CP_YELLOW),1,Qt.PenStyle.DashLine))
                    p.setBrush(Qt.BrushStyle.NoBrush)
                    p.drawRect(r)
            if self._color_hover_pos is not None and not self.toolbar.geometry().contains(self._color_hover_pos) and not (self.color_hud.isVisible() and self.color_hud.geometry().contains(self._color_hover_pos)):
                self._draw_color_loupe(p,self._color_hover_pos)
        elif self.mode=="ruler":
            p.save()
            # Keep original screen brightness in ruler mode so color boundaries are crisp and clear
            p.drawPixmap(0,0,self.pixmap)
            p.fillRect(self.rect(),QColor(0,0,0,55))

            if self.start and self.end and (self.end-self.start).manhattanLength()>3:
                r=QRect(self.start,self.end).normalized()
                p.drawPixmap(r,self.pixmap,r)
                p.setPen(QPen(QColor(CP_CYAN),2,Qt.PenStyle.SolidLine))
                p.drawRect(r)
                x1,y1,x2,y2=self._widget_rect_to_image_box(r)
                w_px,h_px=x2-x1,y2-y1
                if self.ruler_axis in ("both","h"):
                    self._draw_ruler_pill(p,f"↔ {w_px} px",r.center().x(),r.top()-16 if r.top()>34 else r.bottom()+16,CP_CYAN)
                if self.ruler_axis in ("both","v"):
                    self._draw_ruler_pill(p,f"↕ {h_px} px",r.left()-44 if r.left()>90 else r.right()+44,r.center().y(),CP_YELLOW)
            elif self.ruler_span:
                sp=self.ruler_span
                sx=self.width()/max(1,self.image.width)
                sy=self.height()/max(1,self.image.height)
                cx=int(round((sp["ix"]+0.5)*sx))
                cy=int(round((sp["iy"]+0.5)*sy))
                lx1=int(round(sp["left"]*sx))
                lx2=int(round((sp["right"]+1)*sx))
                ty1=int(round(sp["top"]*sy))
                ty2=int(round((sp["bottom"]+1)*sy))

                # 1. Draw all lines and guides first
                if self.ruler_axis in ("both","h"):
                    p.setPen(QPen(QColor(CP_CYAN),2.0,Qt.PenStyle.SolidLine))
                    p.drawLine(lx1,cy,lx2,cy)
                    p.drawLine(lx1,cy-7,lx1,cy+7)
                    p.drawLine(lx2,cy-7,lx2,cy+7)
                    p.setPen(QPen(QColor(0,240,255,60),1,Qt.PenStyle.DashLine))
                    p.drawLine(lx1,0,lx1,self.height())
                    p.drawLine(lx2,0,lx2,self.height())

                if self.ruler_axis in ("both","v"):
                    p.setPen(QPen(QColor(CP_YELLOW),2.0,Qt.PenStyle.SolidLine))
                    p.drawLine(cx,ty1,cx,ty2)
                    p.drawLine(cx-7,ty1,cx+7,ty1)
                    p.drawLine(cx-7,ty2,cx+7,ty2)
                    p.setPen(QPen(QColor(252,238,10,60),1,Qt.PenStyle.DashLine))
                    p.drawLine(0,ty1,self.width(),ty1)
                    p.drawLine(0,ty2,self.width(),ty2)

                # Center crosshair dot
                p.setPen(QPen(QColor("#ffffff"),1.5))
                p.setBrush(QColor(17,17,17,220))
                p.drawEllipse(QPointF(cx,cy),3.5,3.5)

                # 2. Draw value pills in balanced opposite quadrants around the crosshair
                h_txt=f"↔ {sp['w']}px" if self.ruler_axis in ("both","h") else None
                v_txt=f"↕ {sp['h']}px" if self.ruler_axis in ("both","v") else None
                self._draw_ruler_cross_pills(p,cx,cy,h_txt,v_txt)
            p.restore()

        if self.toast_text:
            fm=p.fontMetrics()
            tw=fm.horizontalAdvance(self.toast_text)+24; th=fm.height()+12
            tx=self.primary_local.center().x()-tw//2
            if hasattr(self,"color_hud") and self.color_hud.isVisible():
                anchor_bottom=self.color_hud.geometry().bottom()
            elif hasattr(self,"ruler_hud") and self.ruler_hud.isVisible():
                anchor_bottom=self.ruler_hud.geometry().bottom()
            else:
                anchor_bottom=self.toolbar.geometry().bottom()
            ty=anchor_bottom+10
            toast=QRect(tx,ty,tw,th)
            p.setPen(QPen(QColor(CP_YELLOW),1))
            p.setBrush(QColor(17,17,17,235))
            p.drawRoundedRect(toast,7,7)
            p.setPen(QColor(CP_YELLOW))
            p.drawText(toast,Qt.AlignmentFlag.AlignCenter,self.toast_text)

    def mousePressEvent(self,e):
        pos=e.position().toPoint()
        if e.button()==Qt.MouseButton.RightButton:
            if self.mode in ("rect","ruler") and self.start:
                self.start=self.end=None; self.update(); return
            if self.mode=="freeform" and self.lasso_points:
                self.lasso_points=[]; self.update(); return
            if self.mode=="color" and self.color_ranges:
                self._remove_color_range(); return
            self.reject(); return
        if e.button()!=Qt.MouseButton.LeftButton: return
        if self.toolbar.geometry().contains(pos): return
        if self.mode=="color" and self.color_hud.isVisible() and self.color_hud.geometry().contains(pos): return
        if self.mode=="ruler" and hasattr(self,"ruler_hud") and self.ruler_hud.isVisible() and self.ruler_hud.geometry().contains(pos): return
        if self.mode in ("rect","ruler"):
            self.start=self.end=pos
            if self.mode=="ruler":
                self._ruler_drag_active=True
            self.update()
        elif self.mode=="window":
            win=self._window_at(pos)
            if win: self._finish_box(win["box"])
        elif self.mode=="element":
            if self.hover_element:
                self._finish_box(self.hover_element)
            else:
                self._update_hover_element(pos,force=True)
                if self.hover_element: self._finish_box(self.hover_element)
        elif self.mode=="fullscreen":
            mon=self._monitor_at(pos)
            if mon: self._finish_box(self._widget_rect_to_image_box(mon[1]))
        elif self.mode=="freeform":
            self.lasso_points=[pos]; self.update()
        elif self.mode=="color":
            self._add_color_sample(pos)

    def mouseMoveEvent(self,e):
        pos=e.position().toPoint()
        if self.mode=="rect" and self.start:
            self.end=pos; self.update()
        elif self.mode=="freeform" and self.lasso_points:
            if (pos-self.lasso_points[-1]).manhattanLength()>=2:
                self.lasso_points.append(pos); self.update()
        elif self.mode=="window":
            if self.toolbar.geometry().contains(pos): return
            win=self._window_at(pos)
            if win is not self.hover_window:
                self.hover_window=win; self.update()
        elif self.mode=="element":
            if self.toolbar.geometry().contains(pos): return
            self._update_hover_element(pos)
        elif self.mode=="fullscreen":
            if self.toolbar.geometry().contains(pos): return
            mon=self._monitor_at(pos)
            if mon!=self.hover_monitor:
                self.hover_monitor=mon; self.update()
        elif self.mode=="color":
            self._color_hover_pos=pos
            self.update()
        elif self.mode=="ruler":
            self.ruler_pos=pos
            if self._ruler_drag_active:
                self.end=pos
            else:
                self._recompute_ruler_span()
            self.update()

    def mouseReleaseEvent(self,e):
        if e.button()!=Qt.MouseButton.LeftButton: return
        if self.mode=="rect" and self.start and self.end:
            r=QRect(self.start,self.end).normalized()
            self.start=self.end=None
            if r.width()>2 and r.height()>2:
                self._finish_box(self._widget_rect_to_image_box(r))
            else:
                self.update()
        elif self.mode=="freeform" and self.lasso_points:
            self._finish_freeform()
        elif self.mode=="ruler":
            self._ruler_drag_active=False
            if self.start and self.end and (self.end-self.start).manhattanLength()>3:
                self._copy_ruler_measurement()
            else:
                self.start=self.end=None
                self.ruler_pos=e.position().toPoint()
                self._recompute_ruler_span()
                self._copy_ruler_measurement()
            self.update()

    def wheelEvent(self,e):
        if self.mode=="color":
            delta=e.angleDelta().y()
            if delta!=0:
                mods=e.modifiers()
                step=1 if (mods&Qt.KeyboardModifier.ControlModifier) else 5
                self._adjust_color_tol(step if delta>0 else -step,sync_all=bool(mods&Qt.KeyboardModifier.ShiftModifier))
            e.accept()
            return
        if self.mode=="ruler":
            delta=e.angleDelta().y()
            if delta!=0:
                mods=e.modifiers()
                step=1 if (mods&Qt.KeyboardModifier.ControlModifier) else 3
                self._adjust_ruler_tol(step if delta>0 else -step)
            e.accept()
            return
        if self.mode=="element" and len(self.elem_candidates)>1:
            delta=e.angleDelta().y()
            if delta>0 and self.elem_depth<len(self.elem_candidates)-1:
                self.elem_depth+=1
                self.hover_element=self.elem_candidates[self.elem_depth]
                self.update()
            elif delta<0 and self.elem_depth>0:
                self.elem_depth-=1
                self.hover_element=self.elem_candidates[self.elem_depth]
                self.update()
            e.accept()
            return
        super().wheelEvent(e)

    def keyPressEvent(self,e):
        k=e.key(); mods=e.modifiers()
        if k==Qt.Key.Key_Escape: self.reject()
        elif k==Qt.Key.Key_M: self.toggle_multi()
        elif (mods&Qt.KeyboardModifier.ControlModifier) and k==Qt.Key.Key_Z:
            if self.mode=="color" and self.color_ranges:
                self._remove_color_range()
            elif self.multi_mode and self.captured_images:
                self.captured_images.pop(); self.captured_boxes.pop()
                self._refresh_mode_icons()
                self._show_toast("Undid last shot",1200)
        elif self.mode=="color" and self.color_ranges and k in (Qt.Key.Key_Return,Qt.Key.Key_Enter,Qt.Key.Key_Space):
            self._finish_color_range()
        elif self.mode=="ruler" and k in (Qt.Key.Key_Return,Qt.Key.Key_Enter,Qt.Key.Key_Space):
            if self.start and self.end and (self.end-self.start).manhattanLength()>3:
                r=QRect(self.start,self.end).normalized()
                if r.width()>2 and r.height()>2:
                    self._finish_box(self._widget_rect_to_image_box(r))
            else:
                self._copy_ruler_measurement()
        elif self.multi_mode and self.captured_images and k in (Qt.Key.Key_Return,Qt.Key.Key_Enter):
            self.result_image=self.captured_images[0]
            self.accept()
        elif k in (Qt.Key.Key_1,Qt.Key.Key_R): self.set_mode("rect")
        elif k in (Qt.Key.Key_2,Qt.Key.Key_W): self.set_mode("window")
        elif k in (Qt.Key.Key_5,Qt.Key.Key_E): self.set_mode("element")
        elif k in (Qt.Key.Key_3,Qt.Key.Key_F): self.set_mode("fullscreen")
        elif k in (Qt.Key.Key_4,Qt.Key.Key_L): self.set_mode("freeform")
        elif k in (Qt.Key.Key_6,Qt.Key.Key_C): self.set_mode("color")
        elif k in (Qt.Key.Key_7,Qt.Key.Key_U): self.set_mode("ruler")
        elif self.mode=="color":
            step=1 if (mods&Qt.KeyboardModifier.ShiftModifier) else 5
            if k in (Qt.Key.Key_Plus,Qt.Key.Key_Equal,Qt.Key.Key_Up):
                self._adjust_color_tol(step)
            elif k in (Qt.Key.Key_Minus,Qt.Key.Key_Underscore,Qt.Key.Key_Down):
                self._adjust_color_tol(-step)
            elif k==Qt.Key.Key_G:
                self.color_flood_btn.toggle()
            elif k==Qt.Key.Key_T:
                self.color_cutout_btn.toggle()
            elif k==Qt.Key.Key_I:
                self.color_invert_btn.toggle()
            elif k in (Qt.Key.Key_Backspace,Qt.Key.Key_Delete) and self.color_ranges:
                self._remove_color_range()
        elif self.mode=="ruler":
            step=1 if (mods&Qt.KeyboardModifier.ShiftModifier) else 3
            if k==Qt.Key.Key_Tab:
                order=("both","h","v")
                self._set_ruler_axis(order[(order.index(self.ruler_axis)+1)%3])
            elif k==Qt.Key.Key_X:
                self._set_ruler_axis("h")
            elif k==Qt.Key.Key_Y:
                self._set_ruler_axis("v")
            elif k==Qt.Key.Key_B:
                self._set_ruler_axis("both")
            elif k in (Qt.Key.Key_Plus,Qt.Key.Key_Equal,Qt.Key.Key_Up):
                self._adjust_ruler_tol(step)
            elif k in (Qt.Key.Key_Minus,Qt.Key.Key_Underscore,Qt.Key.Key_Down):
                self._adjust_ruler_tol(-step)
        elif self.mode=="element" and k==Qt.Key.Key_Up and len(self.elem_candidates)>1:
            if self.elem_depth<len(self.elem_candidates)-1:
                self.elem_depth+=1; self.hover_element=self.elem_candidates[self.elem_depth]; self.update()
        elif self.mode=="element" and k==Qt.Key.Key_Down and len(self.elem_candidates)>1:
            if self.elem_depth>0:
                self.elem_depth-=1; self.hover_element=self.elem_candidates[self.elem_depth]; self.update()
        elif self.mode=="fullscreen" and k in (Qt.Key.Key_A,Qt.Key.Key_Return,Qt.Key.Key_Enter,Qt.Key.Key_Space):
            self._finish_box((0,0,self.image.width,self.image.height))

    @classmethod
    def select(cls,image):
        mode=load_last_capture_mode()
        origin=get_virtual_screen_origin(image)
        windows=enumerate_windows(image,origin) if mode in ("window","element") else None
        _dbg_time(f"window enum (mode={mode})")
        d=cls(image,windows,mode=mode); _dbg_time("selector init")
        d.show(); d.raise_(); d.activateWindow(); _dbg_time("selector shown")
        if d.exec()==QDialog.DialogCode.Accepted:
            return d.captured_images if d.captured_images else ([d.result_image] if d.result_image is not None else None)
        return None

ACTION_FALLBACK_ICONS={"BROWSER":"chrome","CLAUDE":"claude","GOOGLE_IMG":"lens","OCR":"ocr"}
ACTION_SHORT_LABELS={"BROWSER":"CHROME","CLAUDE":"CLAUDE","GOOGLE_IMG":"LENS","OCR":"OCR"}
ACTION_COLORS={"BROWSER":CP_ORANGE,"CLAUDE":"#d97757","GOOGLE_IMG":"#4285f4","OCR":"#e040fb"}

class SettingsDialog(QDialog):
    def __init__(self,parent=None):
        super().__init__(parent)
        self.setWindowTitle("Action Icons Settings")
        self.resize(740,640)
        self.settings=load_settings()
        self.editors={}; self.status_labels={}; self.previews={}

        root=QVBoxLayout(self); root.setContentsMargins(20,18,20,18); root.setSpacing(12)
        title=QLabel("ACTION BUTTON ICONS")
        title.setStyleSheet(f"color:{CP_CYAN};font-size:12pt;font-weight:bold;letter-spacing:1px;")
        sub=QLabel("Paste custom SVG markup for quick-send buttons. Changes save automatically to setting.json.")
        sub.setStyleSheet(f"color:{UI_MUTED};font-size:8.5pt;")
        root.addWidget(title); root.addWidget(sub)

        scroll=QScrollArea(); scroll.setWidgetResizable(True)
        host=QWidget(); host.setStyleSheet("background:transparent;")
        cards=QVBoxLayout(host); cards.setContentsMargins(0,0,6,0); cards.setSpacing(10)

        for key,label in ACTION_LABELS.items():
            card=QFrame()
            card.setStyleSheet(f"QFrame{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:10px;}}")
            cl=QVBoxLayout(card); cl.setContentsMargins(14,12,14,12); cl.setSpacing(8)

            hdr=QHBoxLayout(); hdr.setSpacing(10)
            preview=QLabel(); preview.setFixedSize(36,36); preview.setAlignment(Qt.AlignmentFlag.AlignCenter)
            preview.setStyleSheet(f"background:#0e1016;border:1px solid {UI_BORDER};border-radius:8px;")
            hdr.addWidget(preview)

            name_lbl=QLabel(label); name_lbl.setStyleSheet("font-weight:bold;font-size:9.5pt;border:none;background:transparent;")
            hdr.addWidget(name_lbl); hdr.addStretch()

            status=QLabel(); status.setAlignment(Qt.AlignmentFlag.AlignCenter)
            hdr.addWidget(status)

            reset=QPushButton("RESET")
            reset.setFixedHeight(28)
            reset.setStyleSheet(f"QPushButton{{background:#1b1f2a;border:1px solid {UI_BORDER};border-radius:6px;padding:2px 12px;font-size:8pt;color:{CP_TEXT};}} QPushButton:hover{{border-color:{CP_RED};color:{CP_RED};}}")
            reset.clicked.connect(lambda checked=False,k=key:self.clear_svg(k))
            hdr.addWidget(reset)
            cl.addLayout(hdr)

            editor=QTextEdit()
            editor.setPlaceholderText('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">...</svg>')
            editor.setFixedHeight(84)
            editor.setStyleSheet(f"QTextEdit{{background:#0b0d12;color:{CP_CYAN};border:1px solid {UI_BORDER};border-radius:7px;padding:6px;font-size:8.5pt;}} QTextEdit:focus{{border-color:{CP_CYAN};}}")
            saved_svg=self.settings.get("action_icons",{}).get(key,"")
            editor.setPlainText(saved_svg)
            self.editors[key]=editor; self.status_labels[key]=status; self.previews[key]=preview
            self._update_preview_and_status(key,saved_svg,"custom" if saved_svg else "default")
            editor.textChanged.connect(lambda k=key:self.save_svg_code(k))
            cl.addWidget(editor)
            cards.addWidget(card)

        cards.addStretch()
        scroll.setWidget(host); root.addWidget(scroll,1)

        foot=QHBoxLayout(); foot.addStretch()
        close=QPushButton("DONE")
        close.setFixedSize(110,36)
        close.setStyleSheet(f"QPushButton{{background:{color_rgba(CP_CYAN,0.16)};border:1px solid {CP_CYAN};border-radius:8px;color:{CP_CYAN};}} QPushButton:hover{{background:{CP_CYAN};color:#000;}}")
        close.clicked.connect(self.accept)
        foot.addWidget(close); root.addLayout(foot)

    def _update_preview_and_status(self,key,svg,kind):
        preview=self.previews[key]; status=self.status_labels[key]
        if kind=="custom":
            icon=svg_icon(svg); preview.setPixmap(icon.pixmap(QSize(22,22)))
            status.setText("CUSTOM SVG")
            status.setStyleSheet(f"color:{CP_GREEN};background:{color_rgba(CP_GREEN,0.12)};border:1px solid {color_rgba(CP_GREEN,0.4)};border-radius:5px;padding:2px 8px;font-size:7.5pt;font-weight:bold;")
        elif kind=="invalid":
            icon=ui_icon(ACTION_FALLBACK_ICONS[key],CP_RED); preview.setPixmap(icon.pixmap(QSize(20,20)))
            status.setText("INVALID SVG")
            status.setStyleSheet(f"color:{CP_RED};background:{color_rgba(CP_RED,0.12)};border:1px solid {color_rgba(CP_RED,0.4)};border-radius:5px;padding:2px 8px;font-size:7.5pt;font-weight:bold;")
        else:
            icon=ui_icon(ACTION_FALLBACK_ICONS[key],ACTION_COLORS[key]); preview.setPixmap(icon.pixmap(QSize(20,20)))
            status.setText("DEFAULT")
            status.setStyleSheet(f"color:{UI_MUTED};background:#1b1f2a;border:1px solid {UI_BORDER};border-radius:5px;padding:2px 8px;font-size:7.5pt;font-weight:bold;")

    def save_svg_code(self,key):
        svg=self.editors[key].toPlainText().strip()
        icons=self.settings.setdefault("action_icons",{})
        if not svg:
            icons.pop(key,None); save_settings(self.settings)
            self._update_preview_and_status(key,"","default"); return
        if not QSvgRenderer(QByteArray(svg.encode("utf-8"))).isValid():
            self._update_preview_and_status(key,"","invalid"); return
        icons[key]=svg; save_settings(self.settings)
        self._update_preview_and_status(key,svg,"custom")

    def clear_svg(self,key):
        editor=self.editors[key]
        editor.blockSignals(True); editor.clear(); editor.blockSignals(False)
        self.settings.setdefault("action_icons",{}).pop(key,None)
        save_settings(self.settings)
        self._update_preview_and_status(key,"","default")

class CapturePreview(QWidget):
    def __init__(self,image,parent=None):
        super().__init__(parent)
        self.setMinimumHeight(188)
        self.set_image(image)

    def set_image(self,image):
        self.image=image
        self.transparent=has_transparency(image)
        self._pixmap=pil_to_pixmap(image)
        self.update()

    def paintEvent(self,event):
        p=QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing,True)
        p.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform,True)
        rect=self.rect().adjusted(1,1,-1,-1)
        path=QPainterPath(); path.addRoundedRect(rect.x(),rect.y(),rect.width(),rect.height(),10,10)
        p.save(); p.setClipPath(path)

        if self.transparent:
            cell=10
            c1,c2=QColor("#14171f"),QColor("#1c202b")
            p.fillRect(rect,c1)
            for y in range(rect.top(),rect.bottom(),cell):
                row=(y-rect.top())//cell
                for x in range(rect.left(),rect.right(),cell):
                    if (((x-rect.left())//cell)+row)%2==1:
                        p.fillRect(x,y,cell,cell,c2)
        else:
            p.fillRect(rect,QColor("#08090c"))

        avail=rect.adjusted(10,10,-10,-10)
        if not self._pixmap.isNull() and avail.width()>0 and avail.height()>0:
            if self._pixmap.width()<=avail.width() and self._pixmap.height()<=avail.height():
                draw_pix=self._pixmap
            else:
                draw_pix=self._pixmap.scaled(avail.size(),Qt.AspectRatioMode.KeepAspectRatio,Qt.TransformationMode.SmoothTransformation)
            px=avail.left()+(avail.width()-draw_pix.width())//2
            py=avail.top()+(avail.height()-draw_pix.height())//2
            p.drawPixmap(px,py,draw_pix)

        meta=f"{self.image.width} × {self.image.height}"+("  •  RGBA" if self.transparent else "")
        fm=p.fontMetrics(); bw=fm.horizontalAdvance(meta)+16; bh=fm.height()+6
        badge=QRect(rect.right()-bw-8,rect.bottom()-bh-8,bw,bh)
        p.setPen(QPen(QColor("#2c3242"),1))
        p.setBrush(QColor(11,13,18,220))
        p.drawRoundedRect(badge,6,6)
        p.setPen(QColor(CP_TEXT))
        p.drawText(badge,Qt.AlignmentFlag.AlignCenter,meta)
        p.restore()

        p.setPen(QPen(QColor(UI_BORDER),1))
        p.setBrush(Qt.BrushStyle.NoBrush)
        p.drawPath(path)

class HeaderBar(QFrame):
    def __init__(self,window,parent=None):
        super().__init__(parent); self._win=window; self._drag_pos=None
    def mousePressEvent(self,e):
        if e.button()==Qt.MouseButton.LeftButton:
            self._drag_pos=e.globalPosition().toPoint()-self._win.frameGeometry().topLeft()
            e.accept()
        else: super().mousePressEvent(e)
    def mouseMoveEvent(self,e):
        if self._drag_pos is not None and (e.buttons()&Qt.MouseButton.LeftButton):
            self._win.move(e.globalPosition().toPoint()-self._drag_pos); e.accept()
        else: super().mouseMoveEvent(e)
    def mouseReleaseEvent(self,e):
        self._drag_pos=None; super().mouseReleaseEvent(e)

class CaptureActionTile(QToolButton):
    def __init__(self,label,accent,parent=None):
        super().__init__(parent)
        self.accent=accent
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFixedHeight(64)
        self.setStyleSheet(f"""
            QToolButton {{
                background: {UI_CARD};
                border: 1px solid {UI_BORDER};
                border-radius: 9px;
            }}
            QToolButton:hover {{
                background: {color_rgba(accent,0.12)};
                border: 1px solid {accent};
            }}
            QToolButton:pressed {{
                background: {color_rgba(accent,0.22)};
            }}
        """)
        lay=QVBoxLayout(self); lay.setContentsMargins(4,8,4,7); lay.setSpacing(4)
        self.icon_label=QLabel(); self.icon_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.icon_label.setStyleSheet("background:transparent;border:none;")
        self.text_label=QLabel(label); self.text_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.text_label.setStyleSheet(f"color:{CP_TEXT};font-size:7.5pt;font-weight:bold;letter-spacing:0.6px;background:transparent;border:none;")
        for w in (self.icon_label,self.text_label): w.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        lay.addWidget(self.icon_label,1); lay.addWidget(self.text_label)
    def set_tile_icon(self,icon):
        self.icon_label.setPixmap(icon.pixmap(QSize(22,22)))

class FolderCardButton(QToolButton):
    def __init__(self,parent=None):
        super().__init__(parent); self.setProperty("cardHover",False)
    def _set_hover(self,value):
        self.setProperty("cardHover",value); self.style().unpolish(self); self.style().polish(self); self.update()
    def enterEvent(self,event):
        self._set_hover(True); super().enterEvent(event)
    def leaveEvent(self,event):
        self._set_hover(False); super().leaveEvent(event)

class FolderChooser(QDialog):
    def __init__(self,folders,images,parent=None):
        super().__init__(parent)
        self.folders=folders
        self.images=list(images) if isinstance(images,(list,tuple)) else [images]
        self.active_index=0
        self.image=self.images[0]
        self.copied_indices=set()
        self.is_multi=len(self.images)>1
        self.choice=None
        self.setWindowTitle("CAPTURE STUDIO")
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint|Qt.WindowType.WindowStaysOnTopHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground,True)
        self.resize(860,645 if self.is_multi else 560)

        outer=QVBoxLayout(self); outer.setContentsMargins(14,14,14,14)
        self.shell=QFrame(self); self.shell.setObjectName("appShell")
        self.shell.setStyleSheet(f"QFrame#appShell{{background:{UI_SURFACE};border:1px solid {UI_BORDER};border-radius:14px;}}")
        shadow=QGraphicsDropShadowEffect(self.shell)
        shadow.setBlurRadius(28); shadow.setOffset(0,8); shadow.setColor(QColor(0,0,0,190))
        self.shell.setGraphicsEffect(shadow)
        outer.addWidget(self.shell)

        root=QVBoxLayout(self.shell); root.setContentsMargins(18,14,18,14); root.setSpacing(12)

        # ── Header bar (draggable) ──────────────────────────────────────
        head=HeaderBar(self,self.shell); head.setStyleSheet("background:transparent;border:none;")
        hl=QHBoxLayout(head); hl.setContentsMargins(2,0,2,0); hl.setSpacing(8)

        dot=QLabel(); dot.setFixedSize(9,9)
        dot.setStyleSheet(f"background:{CP_CYAN};border-radius:4px;border:none;")
        hl.addWidget(dot)

        title=QLabel("CAPTURE STUDIO")
        title.setStyleSheet(f"color:{CP_TEXT};font-weight:bold;font-size:10.5pt;letter-spacing:1.2px;background:transparent;border:none;")
        hl.addWidget(title)

        self.dim_pill=QLabel()
        self.dim_pill.setStyleSheet(f"color:{CP_CYAN};background:{color_rgba(CP_CYAN,0.10)};border:1px solid {color_rgba(CP_CYAN,0.28)};border-radius:5px;padding:1px 7px;font-size:7.5pt;font-weight:bold;")
        hl.addWidget(self.dim_pill)
        self._update_dim_pill()
        hl.addStretch()

        ghost_qss=f"QToolButton{{background:transparent;border:1px solid transparent;border-radius:7px;padding:4px;}} QToolButton:hover{{background:{UI_CARD_HOVER};border-color:{UI_BORDER};}}"
        close_qss=f"QToolButton{{background:transparent;border:1px solid transparent;border-radius:7px;padding:4px;}} QToolButton:hover{{background:{color_rgba(CP_RED,0.16)};border-color:{CP_RED};}}"

        for icon_name,tip,cb,qss in (
            ("folder_open","Open temp screenshots folder",self.open_temp_folder,ghost_qss),
            ("settings","Customize action icons",self.open_settings,ghost_qss),
            ("restart","Restart app",self.restart,ghost_qss),
            ("close","Dismiss (Esc)",self.reject,close_qss),
        ):
            tb=QToolButton(); tb.setToolTip(tip); tb.setFixedSize(30,30)
            tb.setCursor(Qt.CursorShape.PointingHandCursor)
            tb.setIcon(ui_icon(icon_name,CP_TEXT)); tb.setIconSize(QSize(16,16))
            tb.setStyleSheet(qss); tb.clicked.connect(cb)
            hl.addWidget(tb)
        root.addWidget(head)

        # ── Hero section: Preview + Quick Actions ───────────────────────
        hero=QHBoxLayout(); hero.setSpacing(14)

        left_col=QVBoxLayout(); left_col.setSpacing(8)
        self.preview=CapturePreview(self.image,self.shell)
        left_col.addWidget(self.preview,1)

        self.thumb_scroll=QScrollArea()
        self.thumb_scroll.setFixedHeight(74)
        self.thumb_scroll.setWidgetResizable(True)
        self.thumb_scroll.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.thumb_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        self.thumb_scroll.setStyleSheet(f"QScrollArea{{background:transparent;border:none;}} QScrollBar:horizontal{{background:transparent;height:5px;}} QScrollBar::handle:horizontal{{background:#2e3444;border-radius:2px;}} QScrollBar::handle:horizontal:hover{{background:{CP_CYAN};}} QScrollBar::add-line:horizontal,QScrollBar::sub-line:horizontal{{width:0;}}")
        self.thumb_host=QWidget(); self.thumb_host.setStyleSheet("background:transparent;")
        self.thumb_row=QHBoxLayout(self.thumb_host); self.thumb_row.setContentsMargins(0,0,0,2); self.thumb_row.setSpacing(8)
        self.thumb_scroll.setWidget(self.thumb_host)
        self.thumb_scroll.setVisible(self.is_multi)
        left_col.addWidget(self.thumb_scroll)
        hero.addLayout(left_col,5)

        right=QVBoxLayout(); right.setSpacing(8)
        self.qa_lbl=QLabel("QUICK ACTIONS")
        self.qa_lbl.setStyleSheet(f"color:{UI_MUTED};font-size:7.5pt;font-weight:bold;letter-spacing:1.1px;")
        right.addWidget(self.qa_lbl)

        self.copy_primary_btn=QPushButton()
        self.copy_primary_btn.setFixedHeight(42); self.copy_primary_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.copy_primary_btn.setIcon(ui_icon("copy",CP_CYAN)); self.copy_primary_btn.setIconSize(QSize(16,16))
        self.copy_primary_btn.setStyleSheet(f"""
            QPushButton {{
                background: {color_rgba(CP_CYAN,0.14)};
                border: 1px solid {CP_CYAN};
                border-radius: 9px;
                color: {CP_CYAN};
                font-size: 9pt;
                font-weight: bold;
                letter-spacing: 0.6px;
            }}
            QPushButton:hover {{
                background: {CP_CYAN};
                color: #05070a;
            }}
            QPushButton:pressed {{
                background: #00c4d1;
                color: #05070a;
            }}
        """)
        self.copy_primary_btn.clicked.connect(self.on_primary_copy)
        right.addWidget(self.copy_primary_btn)

        if self.is_multi:
            multi_row=QHBoxLayout(); multi_row.setSpacing(8)
            self.copy_one_btn=QPushButton()
            self.copy_one_btn.setFixedHeight(34); self.copy_one_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.copy_one_btn.setIcon(ui_icon("copy",CP_TEXT)); self.copy_one_btn.setIconSize(QSize(14,14))
            self.copy_one_btn.setToolTip("Copy only the selected screenshot (stays open so you can copy others)")
            self.copy_one_btn.setStyleSheet(f"QPushButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_TEXT};font-size:8pt;}} QPushButton:hover{{border-color:{CP_CYAN};color:{CP_CYAN};background:{color_rgba(CP_CYAN,0.10)};}}")
            self.copy_one_btn.clicked.connect(self.copy_active_image)

            self.stitch_btn=QPushButton(" STITCH & COPY")
            self.stitch_btn.setFixedHeight(34); self.stitch_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            self.stitch_btn.setIcon(svg_icon(CAPTURE_MODE_SVGS["multi"].format(c=CP_YELLOW))); self.stitch_btn.setIconSize(QSize(14,14))
            self.stitch_btn.setToolTip("Merge all shots vertically into one image and copy to clipboard")
            self.stitch_btn.setStyleSheet(f"QPushButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_YELLOW};font-size:8pt;}} QPushButton:hover{{background:{color_rgba(CP_YELLOW,0.12)};border-color:{CP_YELLOW};}}")
            self.stitch_btn.clicked.connect(self.copy_stitched)
            multi_row.addWidget(self.copy_one_btn); multi_row.addWidget(self.stitch_btn)
            right.addLayout(multi_row)

        sec_row=QHBoxLayout(); sec_row.setSpacing(8)
        self.path_btn=QPushButton(" COPY PATHS" if self.is_multi else " COPY + PATH")
        self.path_btn.setFixedHeight(34 if self.is_multi else 36); self.path_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.path_btn.setIcon(ui_icon("copy_path",CP_GREEN)); self.path_btn.setIconSize(QSize(15,15))
        self.path_btn.setToolTip("Save temp PNGs and copy file paths (Ctrl+Shift+C)" if self.is_multi else "Save temp PNG and copy image + file path (Ctrl+Shift+C)")
        self.path_btn.setStyleSheet(f"QPushButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_GREEN};font-size:8pt;}} QPushButton:hover{{background:{color_rgba(CP_GREEN,0.12)};border-color:{CP_GREEN};}}")
        self.path_btn.clicked.connect(self.copy_paths_action)

        self.save_btn=QPushButton(" SAVE ALL AS…" if self.is_multi else " SAVE AS…")
        self.save_btn.setFixedHeight(34 if self.is_multi else 36); self.save_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.save_btn.setIcon(ui_icon("save",CP_YELLOW)); self.save_btn.setIconSize(QSize(15,15))
        self.save_btn.setToolTip("Choose any folder to save (Ctrl+S)")
        self.save_btn.setStyleSheet(f"QPushButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_YELLOW};font-size:8pt;}} QPushButton:hover{{background:{color_rgba(CP_YELLOW,0.12)};border-color:{CP_YELLOW};}}")
        self.save_btn.clicked.connect(self.move_to_folder)
        sec_row.addWidget(self.path_btn); sec_row.addWidget(self.save_btn)
        right.addLayout(sec_row)

        send_lbl=QLabel("SEND TO")
        send_lbl.setStyleSheet(f"color:{UI_MUTED};font-size:7.5pt;font-weight:bold;letter-spacing:1.1px;margin-top:4px;")
        right.addWidget(send_lbl)

        tiles_row=QHBoxLayout(); tiles_row.setSpacing(8)
        self.action_buttons={}
        saved_icons=load_settings().get("action_icons",{})
        for key,cb in (
            ("BROWSER",self.open_browser),
            ("CLAUDE",self.open_claude),
            ("GOOGLE_IMG",self.google_images),
            ("OCR",self.open_ocr),
        ):
            tile=CaptureActionTile(ACTION_SHORT_LABELS[key],ACTION_COLORS[key])
            tile.setToolTip(ACTION_LABELS[key])
            tile.clicked.connect(cb)
            self.action_buttons[key]=tile
            self.apply_action_icon(key,saved_icons.get(key))
            tiles_row.addWidget(tile,1)
        right.addLayout(tiles_row)
        hero.addLayout(right,4)
        root.addLayout(hero)

        # ── Divider ─────────────────────────────────────────────────────
        div=QFrame(); div.setFixedHeight(1); div.setStyleSheet(f"background:{UI_BORDER};border:none;")
        root.addWidget(div)

        # ── Destinations header ─────────────────────────────────────────
        dh=QHBoxLayout(); dh.setSpacing(8)
        dest_lbl=QLabel("SAVE TO FOLDER")
        dest_lbl.setStyleSheet(f"color:{UI_MUTED};font-size:7.5pt;font-weight:bold;letter-spacing:1.1px;")
        dh.addWidget(dest_lbl)
        hint=QLabel("•  right-click card to edit")
        hint.setStyleSheet(f"color:#4d5466;font-size:7.5pt;")
        dh.addWidget(hint)
        dh.addStretch()

        add_btn=QPushButton(" ADD FOLDER")
        add_btn.setFixedHeight(28); add_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        add_btn.setIcon(ui_icon("folder_plus",CP_TEXT)); add_btn.setIconSize(QSize(14,14))
        add_btn.setStyleSheet(f"QPushButton{{background:transparent;border:1px solid {UI_BORDER};border-radius:7px;color:{CP_TEXT};font-size:7.5pt;padding:2px 10px;}} QPushButton:hover{{background:{UI_CARD_HOVER};border-color:{CP_CYAN};color:{CP_CYAN};}}")
        add_btn.clicked.connect(self.add_folder)
        dh.addWidget(add_btn)
        root.addLayout(dh)

        # ── Folder grid ─────────────────────────────────────────────────
        self.scroll=QScrollArea(); self.scroll.setWidgetResizable(True)
        self.host=QWidget(); self.host.setStyleSheet("background:transparent;")
        self.grid=QGridLayout(self.host); self.grid.setContentsMargins(0,0,4,0); self.grid.setSpacing(10)
        self.scroll.setWidget(self.host)
        root.addWidget(self.scroll,1)

        # ── Footer shortcut hints ───────────────────────────────────────
        foot=QHBoxLayout(); foot.setSpacing(14)
        shortcuts=(("Enter","Copy All"),("←/→","Switch"),("Ctrl+S","Save All"),("Esc","Close")) if self.is_multi else (("Enter","Copy"),("Ctrl+Shift+C","Copy + Path"),("Ctrl+S","Save As"),("Esc","Close"))
        for key_txt,desc in shortcuts:
            chip=QLabel(f"<span style='color:{CP_TEXT};font-weight:bold;'>{key_txt}</span> <span style='color:{UI_MUTED};'>{desc}</span>")
            chip.setStyleSheet("font-size:7.5pt;")
            foot.addWidget(chip)
        foot.addStretch()
        drag_hint=QLabel("Drag header to move")
        drag_hint.setStyleSheet("color:#464d5e;font-size:7.5pt;")
        foot.addWidget(drag_hint)
        root.addLayout(foot)

        self._refresh_multi_ui()
        self.render()
        self._center_on_screen()

    def _update_dim_pill(self):
        if len(self.images)>1:
            self.dim_pill.setText(f"{len(self.images)} SHOTS  •  #{self.active_index+1}  {self.image.width}×{self.image.height}")
        else:
            self.dim_pill.setText(f"{self.image.width}×{self.image.height}")

    def _refresh_multi_ui(self):
        multi=len(self.images)>1
        self.is_multi=multi
        self.thumb_scroll.setVisible(multi)
        self._update_dim_pill()
        if multi:
            self.copy_primary_btn.setText(f"  COPY ALL ({len(self.images)})")
            self.copy_primary_btn.setToolTip("Copy all screenshots together as files (best for Explorer, Claude, Discord, Slack)")
            if hasattr(self,"copy_one_btn"):
                self.copy_one_btn.setText(f" COPY #{self.active_index+1}")
                self.copy_one_btn.setVisible(True)
            if hasattr(self,"stitch_btn"):
                self.stitch_btn.setVisible(True)
            self.path_btn.setText(" COPY PATHS")
            self.save_btn.setText(" SAVE ALL AS…")
            self._render_thumbnails()
        else:
            self.copy_primary_btn.setText("  COPY TO CLIPBOARD")
            self.copy_primary_btn.setToolTip("Copy image to clipboard (Enter / Ctrl+C)")
            if hasattr(self,"copy_one_btn"): self.copy_one_btn.setVisible(False)
            if hasattr(self,"stitch_btn"): self.stitch_btn.setVisible(False)
            self.path_btn.setText(" COPY + PATH")
            self.save_btn.setText(" SAVE AS…")

    def _render_thumbnails(self):
        while self.thumb_row.count():
            item=self.thumb_row.takeAt(0)
            if item.widget(): item.widget().deleteLater()
        for i,img in enumerate(self.images):
            active=(i==self.active_index)
            copied=(i in self.copied_indices)
            btn=QToolButton()
            btn.setFixedSize(96,62)
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            border=CP_CYAN if active else (CP_GREEN if copied else UI_BORDER)
            btn.setStyleSheet(f"QToolButton{{background:#08090c;border:{'2' if active else '1'}px solid {border};border-radius:8px;padding:0;}} QToolButton:hover{{border-color:{CP_CYAN};}}")
            lay=QVBoxLayout(btn); lay.setContentsMargins(2,2,2,2); lay.setSpacing(0)
            pic=QLabel(); pic.setAlignment(Qt.AlignmentFlag.AlignCenter)
            pix=pil_to_pixmap(img).scaled(QSize(90,46),Qt.AspectRatioMode.KeepAspectRatio,Qt.TransformationMode.SmoothTransformation)
            pic.setPixmap(pix)
            pic.setStyleSheet("background:transparent;border:none;")
            tag_txt=f"#{i+1} ✓" if copied else f"#{i+1}"
            tag_color=CP_GREEN if copied else (CP_CYAN if active else CP_TEXT)
            tag=QLabel(tag_txt); tag.setAlignment(Qt.AlignmentFlag.AlignCenter)
            tag.setFixedHeight(13)
            tag.setStyleSheet(f"color:{tag_color};font-size:7pt;font-weight:bold;background:transparent;border:none;")
            for w in (pic,tag): w.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
            lay.addWidget(pic,1); lay.addWidget(tag)
            btn.setToolTip(f"Shot #{i+1} ({img.width}×{img.height}) — click to preview, right-click to copy/remove")
            btn.clicked.connect(lambda checked=False,idx=i:self.select_shot(idx))
            btn.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
            btn.customContextMenuRequested.connect(lambda pos,idx=i,b=btn:self.thumb_menu(b.mapToGlobal(pos),idx))
            self.thumb_row.addWidget(btn)
        self.thumb_row.addStretch()

    def thumb_menu(self,global_pos,idx):
        menu=QMenu(self); menu.setMinimumWidth(150)
        menu.setStyleSheet(f"QMenu{{background:#141720;color:{CP_TEXT};border:1px solid {UI_BORDER};border-radius:8px;font-family:'{UI_FONT}';font-size:9pt;padding:5px;}} QMenu::item{{padding:7px 16px;border-radius:5px;}} QMenu::item:selected{{background:{color_rgba(CP_CYAN,0.18)};color:{CP_CYAN};}}")
        copy_act=menu.addAction(f"Copy #{idx+1}")
        rem_act=menu.addAction(f"Remove #{idx+1}") if len(self.images)>1 else None
        act=menu.exec(global_pos)
        if act==copy_act:
            self.select_shot(idx); self.copy_active_image()
        elif rem_act and act==rem_act:
            self.remove_shot(idx)

    def select_shot(self,idx):
        if 0<=idx<len(self.images):
            self.active_index=idx
            self.image=self.images[idx]
            self.preview.set_image(self.image)
            self._refresh_multi_ui()

    def remove_shot(self,idx):
        if len(self.images)<=1: return
        self.images.pop(idx)
        new_copied=set()
        for c in self.copied_indices:
            if c<idx: new_copied.add(c)
            elif c>idx: new_copied.add(c-1)
        self.copied_indices=new_copied
        self.active_index=min(self.active_index,len(self.images)-1)
        self.image=self.images[self.active_index]
        self.preview.set_image(self.image)
        self._refresh_multi_ui()

    def _flash_button(self,btn,temp_text,restore_fn,ms=1300):
        btn.setText(temp_text)
        QTimer.singleShot(ms,restore_fn)

    def on_primary_copy(self):
        if len(self.images)>1:
            self.copy_all_images()
        else:
            self.choose("CLIPBOARD")

    def copy_all_images(self):
        send_multi_to_clipboard(self.images,include_paths_text=False)
        self.copied_indices=set(range(len(self.images)))
        self._render_thumbnails()
        self._flash_button(self.copy_primary_btn,f"  ✓ COPIED ALL ({len(self.images)})!",lambda:self.copy_primary_btn.setText(f"  COPY ALL ({len(self.images)})"))

    def copy_active_image(self):
        send_to_clipboard(self.image)
        self.copied_indices.add(self.active_index)
        self._render_thumbnails()
        if hasattr(self,"copy_one_btn"):
            idx=self.active_index
            self._flash_button(self.copy_one_btn,f" ✓ COPIED #{idx+1}",lambda:self.copy_one_btn.setText(f" COPY #{self.active_index+1}"))

    def copy_stitched(self):
        stitched=stitch_images_vertical(self.images)
        if stitched is not None:
            send_to_clipboard(stitched)
            self._flash_button(self.stitch_btn," ✓ STITCHED COPIED",lambda:self.stitch_btn.setText(" STITCH & COPY"))

    def copy_paths_action(self):
        if len(self.images)>1:
            send_multi_to_clipboard(self.images,include_paths_text=True)
            self._flash_button(self.path_btn," ✓ PATHS COPIED",lambda:self.path_btn.setText(" COPY PATHS"))
        else:
            self.choose("CLIPBOARD_PATH")

    def _center_on_screen(self):
        screen=QApplication.primaryScreen()
        if screen:
            geo=screen.availableGeometry()
            self.move(geo.center().x()-self.width()//2,geo.center().y()-self.height()//2)

    def keyPressEvent(self,e):
        k=e.key(); mods=e.modifiers()
        if k==Qt.Key.Key_Escape: self.reject()
        elif k==Qt.Key.Key_Left and len(self.images)>1:
            self.select_shot((self.active_index-1)%len(self.images))
        elif k==Qt.Key.Key_Right and len(self.images)>1:
            self.select_shot((self.active_index+1)%len(self.images))
        elif k in (Qt.Key.Key_Return,Qt.Key.Key_Enter): self.on_primary_copy()
        elif (mods&Qt.KeyboardModifier.ControlModifier) and (mods&Qt.KeyboardModifier.ShiftModifier) and k==Qt.Key.Key_C:
            self.copy_paths_action()
        elif (mods&Qt.KeyboardModifier.ControlModifier) and k==Qt.Key.Key_C:
            self.on_primary_copy()
        elif (mods&Qt.KeyboardModifier.ControlModifier) and k==Qt.Key.Key_S:
            self.move_to_folder()
        elif (mods&Qt.KeyboardModifier.ControlModifier) and k==Qt.Key.Key_O:
            self.open_ocr()

    def open_settings(self):
        SettingsDialog(self).exec()
        icons=load_settings().get("action_icons",{})
        for key in self.action_buttons: self.apply_action_icon(key,icons.get(key))

    def apply_action_icon(self,key,svg):
        tile=self.action_buttons[key]
        icon=svg_icon(svg) if svg else QIcon()
        if icon.isNull():
            icon=ui_icon(ACTION_FALLBACK_ICONS[key],ACTION_COLORS[key])
        tile.set_tile_icon(icon)

    def restart(self): os.execv(sys.executable,[sys.executable]+sys.argv)
    def open_temp_folder(self):
        folder=Path(tempfile.gettempdir())/"screenshot_temp"; folder.mkdir(exist_ok=True); os.startfile(str(folder))

    def render(self):
        while self.grid.count():
            item=self.grid.takeAt(0)
            if item.widget(): item.widget().deleteLater()
        cols=3
        for c in range(cols): self.grid.setColumnStretch(c,1)
        if not self.folders:
            empty=QLabel("No destination folders yet — click  + ADD FOLDER  above to pin quick-save spots.")
            empty.setAlignment(Qt.AlignmentFlag.AlignCenter)
            empty.setStyleSheet(f"color:{UI_MUTED};padding:34px;border:1px dashed {UI_BORDER};border-radius:10px;background:transparent;")
            self.grid.addWidget(empty,0,0,1,cols)
            return
        for i,f in enumerate(self.folders):
            path=f["path"]
            name=f.get("name") or os.path.basename(path) or path
            color=safe_color(f.get("color",CP_GREEN),CP_GREEN)
            self.add_card(i//cols,i%cols,name,color,path)
        self.grid.setRowStretch((len(self.folders)-1)//cols+1,1)

    def add_card(self,row,col,label,color,path):
        b=FolderCardButton()
        b.setFixedHeight(66)
        b.setMinimumWidth(180)
        b.setCursor(Qt.CursorShape.PointingHandCursor)
        b.setToolTip(path)
        b.setStyleSheet(f"""
            QToolButton {{
                background: {UI_CARD};
                border: 1px solid {UI_BORDER};
                border-radius: 10px;
                padding: 0;
            }}
            QToolButton[cardHover="true"] {{
                background: {UI_CARD_HOVER};
                border: 1px solid {color};
            }}
            QToolButton:pressed {{
                background: {color_rgba(color,0.16)};
                border: 1px solid {color};
            }}
        """)
        lay=QHBoxLayout(b); lay.setContentsMargins(12,10,12,10); lay.setSpacing(11)

        badge=QLabel(); badge.setFixedSize(40,40); badge.setAlignment(Qt.AlignmentFlag.AlignCenter)
        badge.setPixmap(ui_icon("folder",color).pixmap(QSize(21,21)))
        badge.setStyleSheet(f"background:{color_rgba(color,0.13)};border:1px solid {color_rgba(color,0.28)};border-radius:9px;")
        lay.addWidget(badge)

        text_col=QVBoxLayout(); text_col.setSpacing(2); text_col.setContentsMargins(0,0,0,0)
        name_lbl=QLabel(label[:22]); name_lbl.setStyleSheet(f"color:{CP_TEXT};font-weight:bold;font-size:9.5pt;background:transparent;border:none;")
        path_lbl=QLabel(short_path(path)); path_lbl.setStyleSheet(f"color:{UI_MUTED};font-size:7.5pt;background:transparent;border:none;")
        text_col.addStretch(); text_col.addWidget(name_lbl); text_col.addWidget(path_lbl); text_col.addStretch()
        lay.addLayout(text_col,1)

        for w in (badge,name_lbl,path_lbl): w.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        b.clicked.connect(lambda checked=False,v=path:self.choose(v))
        b.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        b.customContextMenuRequested.connect(lambda pos,v=path,button=b:self.folder_menu(button.mapToGlobal(pos),v))
        self.grid.addWidget(b,row,col)

    def choose(self,value): self.choice=value; self.accept()
    def open_ocr(self):
        # Show OCRDialog BEFORE hiding FolderChooser so Windows never drops
        # foreground ownership between dialogs (common when launched via AHK).
        dlg=OCRDialog(self.image)
        scr=self.screen() or QApplication.primaryScreen()
        if scr:
            geo=scr.availableGeometry()
            dlg.move(geo.center().x()-dlg.width()//2,geo.center().y()-dlg.height()//2)
        dlg.show(); dlg.raise_(); dlg.activateWindow()
        force_window_visible(dlg)
        self.hide()
        dlg.exec()
        self.choice="OCR_DONE"
        self.accept()
    def move_to_folder(self):
        folder=QFileDialog.getExistingDirectory(self,"Save Screenshot To")
        if folder: self.choice=folder; self.accept()

    def folder_menu(self,global_pos,path):
        menu=QMenu(self); menu.setMinimumWidth(160)
        menu.setStyleSheet(f"""
            QMenu{{background:#141720;color:{CP_TEXT};border:1px solid {UI_BORDER};border-radius:8px;font-family:'{UI_FONT}';font-size:9pt;padding:5px;}}
            QMenu::item{{padding:7px 16px;border-radius:5px;}}
            QMenu::item:selected{{background:{color_rgba(CP_CYAN,0.18)};color:{CP_CYAN};}}
            QMenu::separator{{height:1px;background:{UI_BORDER};margin:4px 8px;}}
        """)
        rename=menu.addAction("Rename")
        color=menu.addAction("Change Color")
        open_dir=menu.addAction("Open Folder")
        menu.addSeparator()
        remove=menu.addAction("Remove")
        action=menu.exec(global_pos)
        if action==rename: self.rename_folder(path)
        elif action==color: self.color_folder(path)
        elif action==open_dir and os.path.isdir(path): os.startfile(path)
        elif action==remove: self.remove_folder(path)

    def folder_index(self,path): return next(i for i,f in enumerate(self.folders) if f["path"]==path)
    def rename_folder(self,path):
        i=self.folder_index(path); old=self.folders[i].get("name") or os.path.basename(path) or path
        name,ok=QInputDialog.getText(self,"Rename Folder","Display name:",text=old)
        if ok and name.strip(): self.folders[i]["name"]=name.strip(); save_folders(self.folders); self.render()
    def color_folder(self,path):
        i=self.folder_index(path); c=QColorDialog.getColor(QColor(safe_color(self.folders[i].get("color",CP_GREEN))),"Choose Folder Color" if False else self,"Choose Folder Color")
        if c.isValid(): self.folders[i]["color"]=c.name(); save_folders(self.folders); self.render()
    def remove_folder(self,path):
        i=self.folder_index(path)
        if QMessageBox.question(self,"Remove Folder","Remove this destination card?",QMessageBox.StandardButton.Yes|QMessageBox.StandardButton.No)==QMessageBox.StandardButton.Yes:
            self.folders.pop(i); save_folders(self.folders); self.render()
    def add_folder(self):
        path=QFileDialog.getExistingDirectory(self,"Select Folder to Add")
        if path:
            c=QColorDialog.getColor(QColor(CP_CYAN),self,"Choose Accent Color")
            self.folders.append({"path":path,"color":c.name() if c.isValid() else CP_CYAN})
            save_folders(self.folders); self.render()
    def open_browser(self):
        f=Path(tempfile.gettempdir())/f"screenshot_{datetime.now():%Y%m%d_%H%M%S}.png"; self.image.save(f); subprocess.Popen(["cmd","/c","start","","chrome",str(f)]); self.accept()
    def open_claude(self):
        if len(self.images)>1:
            ok=bool(send_multi_to_clipboard(self.images,include_paths_text=False))
        else:
            ok=copy_image_for_browser(self.image)
        if not ok:
            QMessageBox.warning(self,"Clipboard error","Could not copy the screenshot. Please try again.")
            return
        os.startfile(CLAUDE_CHAT_URL)
        self.choice="CLAUDE"
        self.accept()
        paste_script=BASE_DIR/"paste_to_claude.py"
        pythonw=Path(sys.executable).with_name("pythonw.exe")
        subprocess.Popen([str(pythonw),str(paste_script)],
                         creationflags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess,'CREATE_NO_WINDOW') else 0)
    def google_images(self):
        f=Path(tempfile.gettempdir())/"google_img_search.png"; self.image.save(f); copy_image_for_browser(self.image); self.accept(); subprocess.Popen(["cmd","/c","start","","chrome","https://lens.google.com/"])

VALID_OCR_MODES=("en","bn","mixed")
_ACTIVE_OCR_THREADS=set()

_WIN_OCR_PS=r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.FileAccessMode,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

$want = $env:OCR_LANG
$engine = $null
if ($want) {
    $match = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object {
        $_.LanguageTag.StartsWith($want, [System.StringComparison]::OrdinalIgnoreCase)
    } | Select-Object -First 1
    if ($match) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
    }
}
if (-not $engine) {
    if ($want -eq 'bn') {
        Write-Error 'LANG_NOT_INSTALLED'
        exit 3
    }
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if (-not $engine) {
    Write-Error 'NO_OCR_ENGINE'
    exit 4
}

$stream = $null
try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:OCR_IMG_PATH)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = $result.Lines | ForEach-Object { $_.Text }
    [Console]::Out.Write(($lines -join "`n"))
} finally {
    if ($stream) { $stream.Dispose() }
}
"""

def force_window_visible(widget):
    """Ensure a Qt window is actually shown, topmost, and focused even when launched via AHK/Hide."""
    try:
        import ctypes
        hwnd=int(widget.winId())
        user32=ctypes.windll.user32
        user32.ShowWindow(hwnd,5)  # SW_SHOW (overrides STARTUPINFO SW_HIDE)
        # HWND_TOPMOST (-1), SWP_NOSIZE (1) | SWP_NOMOVE (2) | SWP_SHOWWINDOW (0x40)
        user32.SetWindowPos(hwnd,-1,0,0,0,0,0x0043)
        user32.SetForegroundWindow(hwnd)
    except Exception:
        pass

def load_last_ocr_mode():
    mode=load_settings().get("last_ocr_mode","en")
    return mode if mode in VALID_OCR_MODES else "en"

def save_last_ocr_mode(mode):
    if mode not in VALID_OCR_MODES: return
    s=load_settings()
    if s.get("last_ocr_mode")!=mode:
        s["last_ocr_mode"]=mode
        save_settings(s)

def prepare_image_for_ocr(image,invert_dark=False,min_pad=18):
    """Flatten alpha, upscale small UI text, add padding, and optionally invert dark mode."""
    if image.mode=="RGBA":
        bg=Image.new("RGB",image.size,(255,255,255))
        bg.paste(image,mask=image.split()[3])
        img=bg
    else:
        img=image.convert("RGB")
    w,h=img.size
    if w<320 or h<70:
        scale=min(3.0,max(2.0,96.0/max(1,h)))
        img=img.resize((max(1,int(round(w*scale))),max(1,int(round(h*scale)))),Image.Resampling.LANCZOS)
    elif max(w,h)>4000:
        scale=4000.0/max(w,h)
        img=img.resize((max(1,int(round(w*scale))),max(1,int(round(h*scale)))),Image.Resampling.LANCZOS)
    if invert_dark:
        gray=img.convert("L")
        mean=sum(gray.histogram()[i]*i for i in range(256))/max(1,gray.width*gray.height)
        if mean<115:
            gray=ImageOps.invert(gray)
        return ImageOps.expand(gray,border=min_pad,fill=255)
    # Use sampled corner color for clean padding so Windows OCR sees natural contrast.
    corner=img.getpixel((0,0))
    return ImageOps.expand(img,border=min_pad,fill=corner)

def find_tesseract_cmd():
    cmd=shutil.which("tesseract")
    if cmd: return cmd
    candidates=(
        Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe"),
        Path(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"),
        Path.home()/"AppData"/"Local"/"Programs"/"Tesseract-OCR"/"tesseract.exe",
        Path.home()/"scoop"/"apps"/"tesseract"/"current"/"tesseract.exe",
    )
    for c in candidates:
        if c.is_file(): return str(c)
    return None

def run_windows_ocr(image,lang_prefix="en"):
    """PowerToys-equivalent offline Windows.Media.Ocr (uses winocr if installed, else built-in PowerShell)."""
    prep=prepare_image_for_ocr(image,invert_dark=False)
    # Fast path: winocr Python wrapper (~50-150 ms)
    if importlib.util.find_spec("winocr") is not None:
        import winocr
        res=winocr.recognize_pil_sync(prep,lang=lang_prefix)
        lines=res.get("lines") if isinstance(res,dict) else getattr(res,"lines",None)
        if lines:
            text="\n".join((ln.get("text","") if isinstance(ln,dict) else getattr(ln,"text","")) for ln in lines).strip()
        else:
            text=(res.get("text","") if isinstance(res,dict) else getattr(res,"text","")).strip()
        return text,"Windows OCR (winocr)"

    # Zero-install path: built-in Windows PowerShell WinRT bridge (~400-800 ms)
    tmp_path=None
    try:
        fd,tmp_path=tempfile.mkstemp(suffix=".png",prefix="ocr_win_")
        os.close(fd)
        prep.save(tmp_path,"PNG")
        env=os.environ.copy()
        env["OCR_IMG_PATH"]=tmp_path
        env["OCR_LANG"]=lang_prefix
        flags=subprocess.CREATE_NO_WINDOW if hasattr(subprocess,"CREATE_NO_WINDOW") else 0
        ps=shutil.which("powershell.exe") or "powershell.exe"
        proc=subprocess.run(
            [ps,"-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-Command",_WIN_OCR_PS],
            stdin=subprocess.DEVNULL,
            capture_output=True,text=True,encoding="utf-8",errors="replace",
            env=env,timeout=15,creationflags=flags
        )
        if proc.returncode!=0:
            err=(proc.stderr or "").strip()
            if "LANG_NOT_INSTALLED" in err:
                raise RuntimeError(f"Windows OCR language pack '{lang_prefix}' is not installed")
            raise RuntimeError(err or f"PowerShell exit {proc.returncode}")
        return proc.stdout.strip(),"Windows OCR (PowerToys engine)"
    finally:
        if tmp_path:
            try: os.unlink(tmp_path)
            except OSError: pass

def run_tesseract_ocr(image,lang_code):
    if importlib.util.find_spec("pytesseract") is None:
        raise RuntimeError("pytesseract is not installed")
    tess_cmd=find_tesseract_cmd()
    if not tess_cmd:
        raise RuntimeError("Tesseract executable not found")
    import pytesseract
    pytesseract.pytesseract.tesseract_cmd=tess_cmd
    avail=set(pytesseract.get_languages(config=""))
    missing=[l for l in lang_code.split("+") if l not in avail]
    if missing:
        raise RuntimeError(f"Tesseract missing language data: {', '.join(missing)}")
    prep=prepare_image_for_ocr(image,invert_dark=True,min_pad=16)
    psm=6 if prep.height<260 else 3
    text=pytesseract.image_to_string(prep,lang=lang_code,config=f"--oem 3 --psm {psm}").strip()
    return text,f"Tesseract ({lang_code})"

def run_easyocr(image,lang_list):
    if importlib.util.find_spec("easyocr") is None or importlib.util.find_spec("numpy") is None:
        raise RuntimeError("EasyOCR is not installed")
    import numpy as np, easyocr
    if not hasattr(OCRWorker,"_readers"): OCRWorker._readers={}
    key=tuple(lang_list)
    reader=OCRWorker._readers.get(key)
    if reader is None:
        reader=easyocr.Reader(lang_list,gpu=False)
        OCRWorker._readers[key]=reader
    prep=prepare_image_for_ocr(image,invert_dark=False,min_pad=12)
    lines=reader.readtext(np.array(prep),detail=0,paragraph=False)
    return "\n".join(lines).strip(),f"EasyOCR ({'+'.join(lang_list)})"

class OCRWorker(QThread):
    done=pyqtSignal(str,str,bool)
    def __init__(self,image,mode):
        super().__init__()
        self.image=image
        self.mode=mode
        self.elapsed_ms=0

    def run(self):
        t0=time.perf_counter()
        errors=[]
        try:
            if self.mode=="en":
                chain=(
                    lambda:run_windows_ocr(self.image,"en"),
                    lambda:run_tesseract_ocr(self.image,"eng"),
                    lambda:run_easyocr(self.image,["en"]),
                )
            elif self.mode=="bn":
                chain=(
                    lambda:run_windows_ocr(self.image,"bn"),
                    lambda:run_tesseract_ocr(self.image,"ben"),
                    lambda:run_easyocr(self.image,["bn"]),
                )
            else:
                chain=(
                    lambda:run_tesseract_ocr(self.image,"ben+eng"),
                    lambda:run_easyocr(self.image,["bn","en"]),
                    lambda:run_windows_ocr(self.image,"en"),
                )

            best_empty=None
            for fn in chain:
                try:
                    text,engine=fn()
                    self.elapsed_ms=int((time.perf_counter()-t0)*1000)
                    if text:
                        note="  (Bangla pack unavailable — used English)" if (self.mode=="mixed" and "Windows OCR" in engine) else ""
                        self.done.emit(f"{engine} • {self.elapsed_ms} ms{note}",text,True)
                        return
                    if best_empty is None:
                        best_empty=f"{engine} • {self.elapsed_ms} ms"
                except Exception as exc:
                    errors.append(str(exc))

            self.elapsed_ms=int((time.perf_counter()-t0)*1000)
            if best_empty:
                self.done.emit(f"{best_empty} • No text found","",True)
                return

            tips=(
                "No usable OCR engine succeeded for this mode.\n\n"
                "Details:\n- "+"\n- ".join(errors)+"\n\n"
                "Tips:\n"
                "• For fast PowerToys-style English OCR:  pip install winocr  (optional — built-in PowerShell fallback also works)\n"
                "• For Bangla / Mixed OCR: install Tesseract OCR with 'ben' traineddata, or install EasyOCR (pip install easyocr)"
            )
            self.done.emit("OCR unavailable",tips,False)
        except Exception as exc:
            self.elapsed_ms=int((time.perf_counter()-t0)*1000)
            self.done.emit("OCR error",f"{type(exc).__name__}: {exc}",False)

class OCRDialog(QDialog):
    def __init__(self,image,parent=None):
        super().__init__(parent)
        self.image=image
        self.current_mode=load_last_ocr_mode()
        self.worker=None
        self.setWindowTitle("OCR Text Extractor")
        self.setWindowFlags(self.windowFlags()|Qt.WindowType.WindowStaysOnTopHint)
        self.resize(700,520)

        root=QVBoxLayout(self); root.setContentsMargins(20,18,20,18); root.setSpacing(12)

        head=QHBoxLayout()
        self.title=QLabel("TEXT EXTRACTOR")
        self.title.setStyleSheet("color:#e040fb;font-weight:bold;font-size:11.5pt;letter-spacing:1px;")
        self.status=QLabel("Starting…")
        self.status.setStyleSheet(f"color:{CP_YELLOW};font-size:8.5pt;font-weight:bold;")
        head.addWidget(self.title); head.addStretch(); head.addWidget(self.status)
        root.addLayout(head)

        row=QHBoxLayout(); row.setSpacing(8)
        self.mode_btns={}
        for text,mode in (("ENGLISH","en"),("BANGLA","bn"),("MIXED  (EN + BN)","mixed")):
            b=QPushButton(text); b.setFixedHeight(36); b.setCheckable(True); b.setAutoExclusive(True)
            b.setCursor(Qt.CursorShape.PointingHandCursor)
            b.setStyleSheet(f"""
                QPushButton{{background:{UI_CARD};border:1px solid {UI_BORDER};border-radius:8px;color:{CP_TEXT};font-size:8.5pt;}}
                QPushButton:hover{{border-color:#e040fb;color:#e040fb;background:{color_rgba('#e040fb',0.10)};}}
                QPushButton:checked{{border-color:#e040fb;color:#e040fb;background:{color_rgba('#e040fb',0.18)};}}
            """)
            b.setChecked(mode==self.current_mode)
            b.clicked.connect(lambda checked=False,m=mode:self.start(m))
            self.mode_btns[mode]=b; row.addWidget(b,1)
        root.addLayout(row)

        self.text=QTextEdit()
        self.text.setPlaceholderText("Extracting text from screenshot…")
        self.text.setStyleSheet(f"QTextEdit{{background:#0b0d12;color:{CP_TEXT};border:1px solid {UI_BORDER};border-radius:8px;padding:10px;font-size:10pt;selection-background-color:{CP_CYAN};selection-color:#000;}}")
        root.addWidget(self.text,1)

        foot=QHBoxLayout(); foot.setSpacing(8)
        self.rerun_btn=QPushButton(" RE-RUN")
        self.rerun_btn.setFixedHeight(36)
        self.rerun_btn.setIcon(ui_icon("restart",CP_TEXT)); self.rerun_btn.setIconSize(QSize(14,14))
        self.rerun_btn.clicked.connect(lambda:self.start(self.current_mode))
        foot.addWidget(self.rerun_btn); foot.addStretch()

        self.copy_btn=QPushButton(" COPY TEXT")
        self.copy_btn.setFixedHeight(36); self.copy_btn.setEnabled(False)
        self.copy_btn.setIcon(ui_icon("copy",CP_CYAN)); self.copy_btn.setIconSize(QSize(15,15))
        self.copy_btn.setStyleSheet(f"QPushButton{{background:{color_rgba(CP_CYAN,0.14)};border:1px solid {CP_CYAN};border-radius:8px;color:{CP_CYAN};padding:0 16px;}} QPushButton:hover{{background:{CP_CYAN};color:#000;}} QPushButton:disabled{{background:{UI_CARD};border-color:{UI_BORDER};color:{UI_MUTED};}}")
        self.copy_btn.clicked.connect(self.copy_text)

        self.copy_close_btn=QPushButton("COPY & CLOSE")
        self.copy_close_btn.setFixedHeight(36); self.copy_close_btn.setEnabled(False)
        self.copy_close_btn.setStyleSheet(f"QPushButton{{background:{color_rgba(CP_GREEN,0.14)};border:1px solid {CP_GREEN};border-radius:8px;color:{CP_GREEN};padding:0 14px;}} QPushButton:hover{{background:{CP_GREEN};color:#000;}} QPushButton:disabled{{background:{UI_CARD};border-color:{UI_BORDER};color:{UI_MUTED};}}")
        self.copy_close_btn.clicked.connect(self.copy_and_close)

        close=QPushButton("CLOSE"); close.setFixedHeight(36)
        close.clicked.connect(self.accept)
        foot.addWidget(self.copy_btn); foot.addWidget(self.copy_close_btn); foot.addWidget(close)
        root.addLayout(foot)

        self._center_on_screen()
        QTimer.singleShot(0,lambda:self.start(self.current_mode))

    def _center_on_screen(self):
        scr=QApplication.primaryScreen()
        if scr:
            geo=scr.availableGeometry()
            self.move(geo.center().x()-self.width()//2,geo.center().y()-self.height()//2)

    def showEvent(self,event):
        super().showEvent(event)
        force_window_visible(self)

    def start(self,mode):
        self.current_mode=mode
        save_last_ocr_mode(mode)
        for m,b in self.mode_btns.items():
            b.setChecked(m==mode)
            b.setEnabled(False)
        self.rerun_btn.setEnabled(False)
        self.copy_btn.setEnabled(False)
        self.copy_close_btn.setEnabled(False)
        self.copy_btn.setText(" COPY TEXT")
        self.status.setText("Extracting…")
        self.status.setStyleSheet(f"color:{CP_YELLOW};font-size:8.5pt;font-weight:bold;")

        worker=OCRWorker(self.image,mode)
        self.worker=worker
        _ACTIVE_OCR_THREADS.add(worker)
        worker.finished.connect(lambda w=worker:_ACTIVE_OCR_THREADS.discard(w))
        worker.done.connect(lambda info,text,ok,w=worker:self.show_result(w,info,text,ok))
        worker.start()

    def show_result(self,worker,info,text,ok):
        if worker is not self.worker: return
        for b in self.mode_btns.values(): b.setEnabled(True)
        self.rerun_btn.setEnabled(True)
        self.status.setText(info)
        self.status.setStyleSheet(f"color:{CP_GREEN if ok else CP_RED};font-size:8.5pt;font-weight:bold;")
        self.text.setPlainText(text)
        has_text=ok and bool(text.strip())
        self.copy_btn.setEnabled(has_text)
        self.copy_close_btn.setEnabled(has_text)

    def copy_text(self):
        QApplication.clipboard().setText(self.text.toPlainText())
        self.copy_btn.setText(" COPIED!")

    def copy_and_close(self):
        QApplication.clipboard().setText(self.text.toPlainText())
        self.accept()

def main():
    _dbg_time("imports complete")
    app=QApplication.instance() or QApplication(sys.argv)
    app.setQuitOnLastWindowClosed(False)
    app.setStyleSheet(GLOBAL_QSS); app.setFont(QFont(UI_FONT,10))
    _dbg_time("QApplication ready")
    try:
        screen=capture_screen(); _dbg_time("capture_screen done")
        images=RegionSelector.select(screen)
        if not images: return 0
        chooser=FolderChooser(load_folders(),images)
        chooser.show(); chooser.raise_(); chooser.activateWindow()
        if chooser.exec()!=QDialog.DialogCode.Accepted or not chooser.choice: return 0
        target=chooser.choice
        active_img=chooser.image
        kept_images=chooser.images
        if target=="CLIPBOARD": send_to_clipboard(active_img)
        elif target=="CLAUDE": pass  # Clipboard and browser were handled by the chooser action.
        elif target=="CLIPBOARD_PATH":
            d=Path(tempfile.gettempdir())/"screenshot_temp"; d.mkdir(exist_ok=True); f=d/f"screenshot_{datetime.now():%Y%m%d_%H%M%S}.png"; active_img.save(f); send_to_clipboard(active_img,f)
        elif target=="OCR_DONE":
            pass
        elif target=="OCR":
            dlg=OCRDialog(active_img)
            dlg.show(); dlg.raise_(); dlg.activateWindow()
            force_window_visible(dlg)
            dlg.exec()
        else:
            folder=Path(target); folder.mkdir(parents=True,exist_ok=True)
            stamp=datetime.now().strftime("%Y%m%d_%H%M%S")
            if len(kept_images)==1:
                kept_images[0].save(folder/f"screenshot_{stamp}.png")
            else:
                for i,im in enumerate(kept_images,1):
                    im.save(folder/f"screenshot_{stamp}_{i:02d}.png")
        return 0
    except Exception as exc:
        QMessageBox.critical(None,"Screenshot error",f"{type(exc).__name__}: {exc}")
        return 1

if __name__=="__main__": sys.exit(main())
