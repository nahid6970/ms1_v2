import base64
import datetime as dt
import hashlib
import importlib.util
import json
import mimetypes
import os
import queue
import re
import socket
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional, Tuple
from urllib.parse import quote, urlparse

import requests
from flask import Flask, Response, jsonify, render_template, request, send_from_directory, stream_with_context

BASE_DIR = Path(__file__).resolve().parent
CHATS_DIR = BASE_DIR / "chats"
UPLOADS_DIR = BASE_DIR / "uploads"
CONFIG_FILE = BASE_DIR / "chatbox_config.json"

TERMINAL_TUI_DIR = Path(os.environ.get("TERMINAL_TUI_DIR", r"C:\Users\nahid\delta\ms1\Terminal_TUI"))
GEMINI_CLI_DIR = Path(os.environ.get("GEMINI_CLI_DIR", r"C:\Users\nahid\delta\ms1\Gemini_CLI"))

TERMINAL_TUI_CONFIG = TERMINAL_TUI_DIR / "tui_config.json"
TERMINAL_TUI_RUNTIME = TERMINAL_TUI_DIR / "tui_runtime_state.json"
TERMINAL_TUI_URL = os.environ.get("TERMINAL_TUI_URL", "http://127.0.0.1:5577").rstrip("/")
CODEX_PROFILE_PS1 = Path.home() / ".terminal_tui" / "codex_profile.ps1"
BACKUP_PROJECTS_JSON = Path(r"C:\@delta\msBackups\DataBase\Terminal_Tui_workspace\projects.json")
TERMINAL_TUI_HIDDEN_MODELS = TERMINAL_TUI_DIR / "hidden_models.json"

GEMINI_CLI_SCRIPT = Path(os.environ.get("GEMINI_CLI_SCRIPT", str(GEMINI_CLI_DIR / "gemini_cli.py")))
GEMINI_WORKING_MODELS = Path(os.environ.get("GEMINI_CLI_WORKING_MODELS_PATH", str(GEMINI_CLI_DIR / "working_models.json")))
GEMINI_MODEL_PREFS = Path(os.environ.get("GEMINI_CLI_MODEL_PREFS_PATH", str(GEMINI_CLI_DIR / "model_prefs.json")))
GEMINI_TOOLS_JSON = GEMINI_CLI_DIR / "tools.json"
GEMINI_SKILLS_DIR = GEMINI_CLI_DIR / "skills"
GEMINI_ACCOUNT_USAGE = GEMINI_CLI_DIR / "account_usage.json"
GEMINI_TRANSCRIPTS_DIR = GEMINI_CLI_DIR / "transcripts"

DEFAULT_PROXY_URL = os.environ.get("GEMINI_PROXY_URL", "http://127.0.0.1:8765").rstrip("/")
DEFAULT_PROXY_KEY = os.environ.get("GEMINI_PROXY_KEY", "pi-local-secret")

CHATS_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = Flask(__name__, template_folder=str(BASE_DIR / "templates"), static_folder=str(BASE_DIR / "static"))
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024  # 25 MB upload limit
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0
app.jinja_env.auto_reload = True

DEFAULT_CONFIG: Dict[str, Any] = {
    "proxy_url": DEFAULT_PROXY_URL,
    "proxy_key": DEFAULT_PROXY_KEY,
    "default_model": "gemini-4-hydrogen",
    "default_effort": "medium",
    "default_access_mode": "full",  # 'full' | 'ask' | 'read'
    "max_tool_loops": 15,
    "context_budget_tokens": 128000,
    "daily_request_soft_cap": 200,
    "auto_continue_truncated": False,
    "auto_continue_overload": False,
    "show_hidden_models": False,
    "ui_font": "",
    "mono_font": "Fira Code",
    "font_size": 14,
    "system_prompt": (
        "You are ChatBOX, a concise, capable coding and system assistant running inside the user's "
        "local project workspace. Use tools carefully to inspect before editing, make targeted edits, "
        "and verify results. Keep responses clear, well-structured, and direct."
    ),
    "default_enabled_tools": [
        "read_file",
        "list_directory",
        "search_file",
        "get_system_info",
        "search_web",
        "search_tavily",
        "inspect_image",
        "smart_replace_block",
        "fuzzy_apply_patch",
        "write_file",
        "verify_file_content",
        "replace_lines",
        "insert_after",
        "delete_block",
        "run_powershell",
        "run_shell_command",
        "read_memory",
        "save_memory",
        "list_memories",
    ],
}

MUTATING_OR_EXEC_TOOLS = {
    "write_file",
    "replace_file",
    "delete_file",
    "fuzzy_apply_patch",
    "smart_replace_block",
    "replace_lines",
    "replace_block",
    "apply_patch",
    "insert_after",
    "delete_block",
    "run_shell_command",
    "run_powershell",
    "mouse_click",
    "mouse_click_element",
    "click_input_field",
    "mouse_move",
    "mouse_drag",
    "keyboard_type",
    "keyboard_hotkey",
    "mouse_scroll",
    "double_click",
    "double_click_element",
    "right_click",
    "right_click_element",
    "focus_window",
    "set_clipboard",
    "screen_paint_draw",
    "screen_paint_control",
    "browser_open",
    "browser_type",
    "browser_click",
    "browser_select",
    "delete_memory",
}

READ_ONLY_SAFE_TOOLS = {
    "read_file",
    "list_directory",
    "get_system_info",
    "search_file",
    "search_web",
    "search_tavily",
    "inspect_image",
    "verify_file_content",
    "read_memory",
    "list_memories",
    "list_windows",
    "get_clipboard",
    "check_agent_browser",
    "browser_get_text",
    "browser_snapshot",
    "browser_inspect_form",
    "take_screenshot",
}

SKIP_DIRS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    "env",
    ".next",
    ".nuxt",
    "dist",
    "build",
    "out",
    "target",
    ".idea",
    ".vs",
    ".cache",
    ".gradle",
    "coverage",
    "release",
    "bin",
    "obj",
}

TEXT_EXTENSIONS = {
    ".py", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".json", ".jsonc",
    ".md", ".txt", ".html", ".htm", ".css", ".scss", ".sass", ".less",
    ".xml", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env",
    ".sh", ".bash", ".ps1", ".psm1", ".bat", ".cmd", ".sql", ".csv",
    ".tsv", ".log", ".c", ".h", ".cpp", ".hpp", ".cs", ".go", ".rs",
    ".java", ".kt", ".swift", ".rb", ".php", ".lua", ".r", ".dart",
    ".vue", ".svelte", ".astro", ".dockerfile", ".gitignore", ".editorconfig",
}

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}

_CONFIG_LOCK = threading.Lock()
_CHAT_LOCK = threading.Lock()
_GCLI_LOCK = threading.Lock()
_GCLI_MODULE = None
_PROJECTS_CACHE: Dict[str, Any] = {"sig": None, "projects": []}

_ACTIVE_RUNS_LOCK = threading.Lock()
_ACTIVE_RUNS: Dict[str, Dict[str, Any]] = {}


def _now_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{threading.get_ident()}")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)


def _read_json(path: Path, default: Any = None) -> Any:
    try:
        if not path.is_file():
            return default
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def load_config() -> Dict[str, Any]:
    with _CONFIG_LOCK:
        saved = _read_json(CONFIG_FILE, {})
        if not isinstance(saved, dict):
            saved = {}
        cfg = dict(DEFAULT_CONFIG)
        cfg.update(saved)
        if os.environ.get("GEMINI_PROXY_URL"):
            cfg["proxy_url"] = os.environ["GEMINI_PROXY_URL"].rstrip("/")
        if os.environ.get("GEMINI_PROXY_KEY"):
            cfg["proxy_key"] = os.environ["GEMINI_PROXY_KEY"]
        return cfg


def save_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    with _CONFIG_LOCK:
        saved = _read_json(CONFIG_FILE, {})
        if not isinstance(saved, dict):
            saved = {}
        allowed = set(DEFAULT_CONFIG.keys())
        for k, v in updates.items():
            if k in allowed:
                if k == "proxy_url" and isinstance(v, str):
                    saved[k] = v.strip().rstrip("/") or DEFAULT_PROXY_URL
                elif k == "max_tool_loops":
                    try:
                        saved[k] = max(1, min(40, int(v)))
                    except Exception:
                        pass
                elif k == "context_budget_tokens":
                    try:
                        saved[k] = max(16000, min(2000000, int(v)))
                    except Exception:
                        pass
                elif k == "daily_request_soft_cap":
                    try:
                        saved[k] = max(10, min(100000, int(v)))
                    except Exception:
                        pass
                elif k == "font_size":
                    try:
                        saved[k] = max(11, min(22, int(v)))
                    except Exception:
                        pass
                elif k in ("ui_font", "mono_font") and isinstance(v, str):
                    saved[k] = v.strip()[:120]
                elif k in ("auto_continue_truncated", "auto_continue_overload", "show_hidden_models"):
                    saved[k] = bool(v)
                elif k == "default_access_mode" and v in ("full", "ask", "read"):
                    saved[k] = v
                elif k == "default_effort" and v in ("low", "medium", "high", "xhigh"):
                    saved[k] = v
                else:
                    saved[k] = v
        _atomic_write_json(CONFIG_FILE, saved)
        cfg = dict(DEFAULT_CONFIG)
        cfg.update(saved)
        return cfg


def _project_slug(name: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "_", (name or "default").strip()).strip("._-") or "project"
    digest = hashlib.sha1((name or "default").encode("utf-8")).hexdigest()[:8]
    return f"{clean[:48]}-{digest}"


def _load_projects_raw() -> List[Dict[str, Any]]:
    source_path = TERMINAL_TUI_CONFIG if TERMINAL_TUI_CONFIG.is_file() else BACKUP_PROJECTS_JSON
    if not source_path.is_file():
        return []
    try:
        st = source_path.stat()
        sig = (str(source_path), st.st_mtime_ns, st.st_size)
    except OSError:
        return []
    if _PROJECTS_CACHE.get("sig") == sig:
        return _PROJECTS_CACHE["projects"]

    data = _read_json(source_path, {})
    raw_list = data.get("projects", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
    projects: List[Dict[str, Any]] = []
    for p in raw_list:
        if not isinstance(p, dict):
            continue
        name = str(p.get("name") or "").strip()
        path = str(p.get("path") or "").strip()
        if not name:
            continue
        card_theme = p.get("cardTheme") if isinstance(p.get("cardTheme"), dict) else {}
        rclone_cfg = p.get("rclone") if isinstance(p.get("rclone"), dict) else {}
        projects.append({
            "name": name,
            "slug": _project_slug(name),
            "path": path,
            "pathExists": bool(path and os.path.isdir(path)),
            "category": str(p.get("category") or "").strip(),
            "pinned": bool(p.get("pinned", False)),
            "gitRemote": str(p.get("gitRemote") or "").strip(),
            "hasRclone": bool(str(rclone_cfg.get("destination") or "").strip()),
            "accent": str(card_theme.get("accentColor") or "").strip(),
            "bgTint": str(card_theme.get("bgColor") or "").strip(),
            "textColor": str(card_theme.get("textColor") or "").strip(),
            "pathColor": str(card_theme.get("pathColor") or "").strip(),
            "cardTheme": card_theme,
        })
    # Match Terminal_TUI: pinned first, keep relative order within each group
    projects.sort(key=lambda item: (0 if item["pinned"] else 1))
    _PROJECTS_CACHE["sig"] = sig
    _PROJECTS_CACHE["projects"] = projects
    return projects


def find_project(identifier: str) -> Optional[Dict[str, Any]]:
    if not identifier:
        return None
    for p in _load_projects_raw():
        if p["name"] == identifier or p["slug"] == identifier:
            return p
    return None


def _project_chat_dir(project_name: str) -> Path:
    d = CHATS_DIR / _project_slug(project_name)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _safe_chat_path(project_name: str, chat_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{6,64}", chat_id or ""):
        return None
    base = _project_chat_dir(project_name).resolve()
    target = (base / f"{chat_id}.json").resolve()
    if not str(target).startswith(str(base) + os.sep):
        return None
    return target


def _estimate_tokens_from_text(text: str) -> int:
    if not text:
        return 0
    return max(1, len(text) // 4)


def _estimate_chat_tokens(chat: Dict[str, Any]) -> int:
    total = 0
    for msg in chat.get("messages", []):
        total += _estimate_tokens_from_text(str(msg.get("content") or ""))
        for tc in msg.get("tool_calls") or []:
            total += _estimate_tokens_from_text(json.dumps(tc.get("args") or {}, ensure_ascii=False))
            total += _estimate_tokens_from_text(str(tc.get("result") or ""))
        for att in msg.get("attachments") or []:
            if att.get("type") == "text":
                total += _estimate_tokens_from_text(str(att.get("content") or ""))
            elif att.get("type") == "image":
                total += 260
    if chat.get("summary"):
        total += _estimate_tokens_from_text(str(chat.get("summary")))
    return total


def _list_chats_for_project(project_name: str) -> List[Dict[str, Any]]:
    chat_dir = _project_chat_dir(project_name)
    items: List[Dict[str, Any]] = []
    for f in chat_dir.glob("*.json"):
        data = _read_json(f)
        if not isinstance(data, dict) or not data.get("id"):
            continue
        msgs = data.get("messages") or []
        last_preview = ""
        for m in reversed(msgs):
            c = str(m.get("content") or "").strip()
            if c:
                last_preview = c.replace("\n", " ")[:90]
                break
        items.append({
            "id": data["id"],
            "project": data.get("project") or project_name,
            "title": data.get("title") or "New chat",
            "created_at": data.get("created_at") or "",
            "updated_at": data.get("updated_at") or data.get("created_at") or "",
            "model": data.get("model") or "",
            "effort": data.get("effort") or "medium",
            "access_mode": data.get("access_mode") or "full",
            "pinned": bool(data.get("pinned", False)),
            "message_count": len(msgs),
            "preview": last_preview,
            "context_tokens": int(data.get("context_tokens") or 0),
        })
    items.sort(key=lambda x: (0 if x["pinned"] else 1, x["updated_at"]), reverse=False)
    # Sort pinned first, then newest updated_at descending
    pinned = sorted([x for x in items if x["pinned"]], key=lambda x: x["updated_at"], reverse=True)
    regular = sorted([x for x in items if not x["pinned"]], key=lambda x: x["updated_at"], reverse=True)
    return pinned + regular


def _create_chat(project_name: str, model: Optional[str] = None, title: str = "New chat") -> Dict[str, Any]:
    cfg = load_config()
    now = _now_iso()
    chat_id = f"c_{dt.datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    chat = {
        "id": chat_id,
        "project": project_name,
        "title": title,
        "created_at": now,
        "updated_at": now,
        "model": model or cfg["default_model"],
        "effort": cfg["default_effort"],
        "access_mode": cfg["default_access_mode"],
        "enabled_tools": list(cfg["default_enabled_tools"]),
        "pinned": False,
        "summary": "",
        "context_tokens": 0,
        "messages": [],
    }
    path = _safe_chat_path(project_name, chat_id)
    assert path is not None
    with _CHAT_LOCK:
        _atomic_write_json(path, chat)
    return chat


def _save_chat(chat: Dict[str, Any]) -> None:
    chat["updated_at"] = _now_iso()
    chat["context_tokens"] = _estimate_chat_tokens(chat)
    path = _safe_chat_path(chat["project"], chat["id"])
    if path is None:
        return
    with _CHAT_LOCK:
        _atomic_write_json(path, chat)


def _load_chat(project_name: str, chat_id: str) -> Optional[Dict[str, Any]]:
    path = _safe_chat_path(project_name, chat_id)
    if path is None or not path.is_file():
        return None
    data = _read_json(path)
    return data if isinstance(data, dict) else None


def _is_proxy_reachable(proxy_url: str, timeout: float = 0.5) -> bool:
    try:
        parsed = urlparse(proxy_url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def _load_gcli_module():
    global _GCLI_MODULE
    if _GCLI_MODULE is not None:
        return _GCLI_MODULE
    with _GCLI_LOCK:
        if _GCLI_MODULE is not None:
            return _GCLI_MODULE
        if not GEMINI_CLI_SCRIPT.is_file():
            raise RuntimeError(f"Gemini_CLI script not found at {GEMINI_CLI_SCRIPT}")
        spec = importlib.util.spec_from_file_location("gemini_cli_chatbox_shared", str(GEMINI_CLI_SCRIPT))
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Unable to load Gemini_CLI spec from {GEMINI_CLI_SCRIPT}")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _GCLI_MODULE = mod
        return mod


def _load_tools_catalog() -> List[Dict[str, Any]]:
    raw = _read_json(GEMINI_TOOLS_JSON, [])
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict) or not item.get("name"):
            continue
        name = str(item["name"]).strip()
        out.append({
            "name": name,
            "category": str(item.get("category") or "Other"),
            "rating": str(item.get("rating") or ""),
            "description": str(item.get("description") or ""),
            "mutating": name in MUTATING_OR_EXEC_TOOLS,
            "safe": name in READ_ONLY_SAFE_TOOLS,
        })
    return out


def _load_models(include_hidden: bool = False) -> Dict[str, Any]:
    cfg = load_config()
    prefs = _read_json(GEMINI_MODEL_PREFS, {}) or {}
    speed_tags = prefs.get("speed_tags") if isinstance(prefs.get("speed_tags"), dict) else {}
    hidden_set = set()
    if not include_hidden:
        for m in prefs.get("hidden_models") or []:
            hidden_set.add(str(m).strip().removeprefix("models/"))
        tui_hidden = _read_json(TERMINAL_TUI_HIDDEN_MODELS, {}) or {}
        if isinstance(tui_hidden, dict):
            for m in tui_hidden.get("gemini") or []:
                hidden_set.add(str(m).strip().removeprefix("models/"))

    models: List[Dict[str, Any]] = []
    seen = set()
    source = "working_models"

    wm = _read_json(GEMINI_WORKING_MODELS, {})
    items = wm.get("models", []) if isinstance(wm, dict) else (wm if isinstance(wm, list) else [])
    for item in items:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or item.get("name") or "").strip().removeprefix("models/")
        if not mid or mid in seen:
            continue
        seen.add(mid)
        is_codex = mid.lower().startswith("codex:")
        models.append({
            "id": mid,
            "displayName": str(item.get("displayName") or (f"{mid[6:]} (Codex)" if is_codex else mid)),
            "provider": str(item.get("provider") or ("codex" if is_codex else "gemini")).lower(),
            "uses": int(item.get("uses") or 0),
            "speed": str(speed_tags.get(mid) or ""),
            "hidden": mid in hidden_set,
        })

    if not models:
        source = "model_usage_counts"
        usage = prefs.get("model_usage_counts") or {}
        if isinstance(usage, dict):
            ordered = sorted(usage.items(), key=lambda kv: (-(int(kv[1] or 0)), str(kv[0]).lower()))
            for k, count in ordered:
                mid = str(k or "").strip().removeprefix("models/")
                if not mid or mid in seen:
                    continue
                if not include_hidden and mid in hidden_set:
                    continue
                seen.add(mid)
                is_codex = mid.lower().startswith("codex:")
                models.append({
                    "id": mid,
                    "displayName": f"{mid[6:]} (Codex)" if is_codex else mid,
                    "provider": "codex" if is_codex else "gemini",
                    "uses": int(count or 0),
                    "speed": str(speed_tags.get(mid) or ""),
                    "hidden": mid in hidden_set,
                })

    # Merge any live models advertised by the proxy (e.g. newly discovered codex:* models)
    proxy_url = cfg["proxy_url"]
    proxy_key = cfg["proxy_key"]
    proxy_online = _is_proxy_reachable(proxy_url, timeout=0.35)
    if proxy_online:
        try:
            r = requests.get(f"{proxy_url}/v1beta/models", params={"key": proxy_key}, timeout=1.5)
            if r.status_code == 200:
                for item in (r.json() or {}).get("models") or []:
                    mid = str(item.get("name") or item.get("id") or "").strip().removeprefix("models/")
                    if not mid or mid in seen:
                        continue
                    seen.add(mid)
                    is_codex = mid.lower().startswith("codex:")
                    models.append({
                        "id": mid,
                        "displayName": str(item.get("displayName") or mid),
                        "provider": str(item.get("provider") or ("codex" if is_codex else "gemini")).lower(),
                        "uses": 0,
                        "speed": str(speed_tags.get(mid) or ""),
                        "hidden": mid in hidden_set,
                    })
        except Exception:
            pass

    return {
        "models": models,
        "source": source,
        "proxy_online": proxy_online,
        "proxy_url": proxy_url,
    }


def _load_skills() -> List[Dict[str, Any]]:
    if not GEMINI_SKILLS_DIR.is_dir():
        return []
    skills = []
    for f in sorted(GEMINI_SKILLS_DIR.glob("*.md"), key=lambda p: p.name.lower()):
        try:
            text = f.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue
        first_line = ""
        for line in text.splitlines():
            clean = line.strip().lstrip("#").strip()
            if clean:
                first_line = clean[:120]
                break
        skills.append({
            "name": f.stem,
            "filename": f.name,
            "path": str(f),
            "description": first_line or f.stem,
            "size": len(text),
            "content": text,
        })
    return skills


def _load_usage_summary() -> Dict[str, Any]:
    cfg = load_config()
    raw = _read_json(GEMINI_ACCOUNT_USAGE, {}) or {}
    accounts = raw.get("accounts") if isinstance(raw.get("accounts"), dict) else {}
    today_str = dt.date.today().isoformat()

    today_total = 0
    overall_total = 0
    model_today: Dict[str, int] = {}
    model_total: Dict[str, int] = {}
    account_rows = []

    for acc_name, info in accounts.items():
        if not isinstance(info, dict):
            continue
        acc_today = 0
        if info.get("today_date") == today_str and isinstance(info.get("today"), dict):
            for m, c in info["today"].items():
                val = int(c or 0)
                acc_today += val
                model_today[m] = model_today.get(m, 0) + val
        acc_total = int(info.get("total") or 0)
        if isinstance(info.get("models"), dict):
            models_sum = 0
            for m, c in info["models"].items():
                val = int(c or 0)
                models_sum += val
                model_total[m] = model_total.get(m, 0) + val
            if acc_total == 0:
                acc_total = models_sum
        today_total += acc_today
        overall_total += acc_total
        account_rows.append({
            "name": acc_name,
            "today": acc_today,
            "total": acc_total,
        })

    account_rows.sort(key=lambda x: (-x["today"], -x["total"], x["name"]))
    top_models = sorted(
        [
            {"model": m, "today": model_today.get(m, 0), "total": tot}
            for m, tot in model_total.items()
        ],
        key=lambda x: (-x["today"], -x["total"], x["model"]),
    )[:30]

    soft_cap = max(1, int(cfg.get("daily_request_soft_cap") or 200))
    daily_pct = min(100, round((today_total / soft_cap) * 100))

    return {
        "updated_at": raw.get("updated_at") or "",
        "today_date": today_str,
        "today_total": today_total,
        "overall_total": overall_total,
        "daily_soft_cap": soft_cap,
        "daily_pct": daily_pct,
        "accounts_count": len(account_rows),
        "accounts": account_rows,
        "top_models": top_models,
    }


def _git_info_for_path(path_str: str) -> Dict[str, Any]:
    if not path_str or not os.path.isdir(path_str):
        return {"is_git": False}
    cflags = 0x08000000 if os.name == "nt" else 0
    try:
        r_branch = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=path_str,
            capture_output=True,
            text=True,
            timeout=2.5,
            creationflags=cflags,
        )
        if r_branch.returncode != 0:
            return {"is_git": False}
        branch = (r_branch.stdout or "").strip()
        r_status = subprocess.run(
            ["git", "status", "--porcelain", "--", "."],
            cwd=path_str,
            capture_output=True,
            text=True,
            timeout=2.5,
            creationflags=cflags,
        )
        lines = [ln for ln in (r_status.stdout or "").splitlines() if ln.strip()]
        return {
            "is_git": True,
            "branch": branch,
            "dirty": len(lines),
        }
    except Exception:
        return {"is_git": False}


def _list_project_files(project_path: str, query: str = "", limit: int = 120) -> List[Dict[str, Any]]:
    if not project_path or not os.path.isdir(project_path):
        return []
    root = Path(project_path).resolve()
    q = (query or "").strip().lower()
    results: List[Dict[str, Any]] = []
    scanned = 0
    max_scan = 6000

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted([d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")])
        rel_dir = Path(dirpath).resolve().relative_to(root)
        for fn in sorted(filenames):
            scanned += 1
            if scanned > max_scan:
                break
            rel = str((rel_dir / fn) if str(rel_dir) != "." else Path(fn)).replace("\\", "/")
            if q and q not in rel.lower():
                continue
            ext = Path(fn).suffix.lower()
            results.append({
                "path": rel,
                "name": fn,
                "ext": ext,
                "is_image": ext in IMAGE_EXTENSIONS,
            })
            if len(results) >= limit:
                return results
        if scanned > max_scan:
            break
    return results


def _resolve_safe_project_file(project_path: str, rel_path: str) -> Optional[Path]:
    if not project_path or not rel_path:
        return None
    root = Path(project_path).resolve()
    candidate = Path(rel_path)
    if not candidate.is_absolute():
        candidate = (root / candidate).resolve()
    else:
        candidate = candidate.resolve()
    if str(candidate) == str(root) or str(candidate).startswith(str(root) + os.sep):
        return candidate if candidate.is_file() else None
    return None


def _build_file_attachment(path: Path, display_name: Optional[str] = None) -> Optional[Dict[str, Any]]:
    ext = path.suffix.lower()
    name = display_name or path.name
    size = path.stat().st_size
    if ext in IMAGE_EXTENSIONS:
        if size > 10 * 1024 * 1024:
            return None
        mime = mimetypes.guess_type(str(path))[0] or "image/png"
        b64 = base64.b64encode(path.read_bytes()).decode("ascii")
        return {
            "type": "image",
            "name": name,
            "mime": mime,
            "size": size,
            "data": b64,
        }
    if size > 400_000:
        content = path.read_text(encoding="utf-8", errors="replace")[:120_000] + "\n...[truncated]..."
    else:
        content = path.read_text(encoding="utf-8", errors="replace")
    return {
        "type": "text",
        "name": name,
        "size": size,
        "content": content,
    }


def _effort_to_thinking_budget(effort: str) -> Optional[int]:
    mapping = {
        "low": 1024,
        "medium": 4096,
        "high": 12288,
        "xhigh": 24576,
    }
    return mapping.get((effort or "").lower())


def _build_system_instruction(project: Dict[str, Any], chat: Dict[str, Any], skill_blocks: List[Dict[str, str]]) -> str:
    cfg = load_config()
    base = str(cfg.get("system_prompt") or DEFAULT_CONFIG["system_prompt"]).strip()
    parts = [base]
    parts.append(
        f"Active project: {project['name']}\n"
        f"Workspace root: {project['path'] or '(no folder set)'}\n"
        f"OS: {os.name} ({'Windows' if os.name == 'nt' else 'POSIX'})\n"
        f"Current date/time: {dt.datetime.now().strftime('%Y-%m-%d %H:%M')}"
    )
    if chat.get("access_mode") == "read":
        parts.append("Access mode: READ-ONLY. Do not modify files or execute destructive commands.")
    if chat.get("summary"):
        parts.append(f"Conversation summary so far:\n{chat['summary']}")
    for sk in skill_blocks:
        parts.append(f"--- Active Skill: ${sk['name']} ---\n{sk['content']}")
    return "\n\n".join(parts)


def _messages_to_gemini_contents(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    contents: List[Dict[str, Any]] = []
    for msg in messages:
        role = msg.get("role")
        if role == "user":
            parts: List[Dict[str, Any]] = []
            text = str(msg.get("content") or "")
            for att in msg.get("attachments") or []:
                if att.get("type") == "text" and att.get("content"):
                    parts.append({
                        "text": f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```"
                    })
                elif att.get("type") == "image" and att.get("data"):
                    parts.append({
                        "inlineData": {
                            "mimeType": att.get("mime") or "image/png",
                            "data": att["data"],
                        }
                    })
            if text:
                parts.append({"text": text})
            if parts:
                contents.append({"role": "user", "parts": parts})
        elif role == "assistant":
            # Include concise tool trace so follow-up turns remember what was inspected/changed
            text_chunks: List[str] = []
            tcs = msg.get("tool_calls") or []
            if tcs:
                summary_lines = []
                for tc in tcs:
                    res_preview = str(tc.get("result") or "")
                    if len(res_preview) > 1200:
                        res_preview = res_preview[:1200] + "\n...[truncated]"
                    args_str = json.dumps(tc.get("args") or {}, ensure_ascii=False)
                    if len(args_str) > 400:
                        args_str = args_str[:400] + "..."
                    summary_lines.append(
                        f"[Tool `{tc.get('name')}` status={tc.get('status')} args={args_str}]\n{res_preview}"
                    )
                text_chunks.append("\n".join(summary_lines))
            if msg.get("content"):
                text_chunks.append(str(msg["content"]))
            full_text = "\n\n".join(text_chunks).strip()
            if full_text:
                contents.append({"role": "model", "parts": [{"text": full_text}]})
    return contents


def _build_codex_prompt(chat: Dict[str, Any], user_text: str, attachments: List[Dict[str, Any]]) -> str:
    lines: List[str] = []
    if chat.get("summary"):
        lines.append(f"Previous conversation summary:\n{chat['summary']}")
    history = chat.get("messages") or []
    # Include last 12 messages as context (excluding the just-appended user message)
    for m in history[-13:-1]:
        r = "User" if m.get("role") == "user" else "Assistant"
        body = str(m.get("content") or "").strip()
        if body:
            if len(body) > 4000:
                body = body[:4000] + "\n...[truncated]"
            lines.append(f"{r}:\n{body}")
    att_notes = []
    for att in attachments:
        if att.get("type") == "text" and att.get("content"):
            att_notes.append(f"[Attached file: {att.get('name')}]\n```\n{att['content']}\n```")
    if att_notes:
        lines.append("\n\n".join(att_notes))
    lines.append(f"User:\n{user_text}")
    return "\n\n---\n\n".join(lines)


def _describe_images_for_codex(
    proxy_url: str, proxy_key: str, model: str, attachments: List[Dict[str, Any]]
) -> List[str]:
    """Convert image attachments to grounded text context for Codex models."""
    image_parts: List[Dict[str, Any]] = []
    names: List[str] = []
    for att in attachments:
        if att.get("type") == "image" and att.get("data"):
            names.append(str(att.get("name") or f"image {len(names) + 1}"))
            image_parts.append({"text": f"Image attachment: {names[-1]}"})
            image_parts.append({
                "inlineData": {
                    "mimeType": str(att.get("mime") or "image/png"),
                    "data": att["data"],
                }
            })
    if not image_parts:
        return []

    vision_model = model if model and not model.lower().startswith("codex:") else "gemini-4-hydrogen"
    payload = {
        "contents": [{"role": "user", "parts": [
            {"text": "Describe each attached image accurately and in useful detail. Transcribe visible text when legible. Separate observations from uncertain interpretations."},
            *image_parts,
        ]}],
    }
    response = _call_proxy_generate(proxy_url, proxy_key, vision_model, payload, timeout=120)
    parts = ((response.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
    description = "\n".join(str(part.get("text") or "") for part in parts).strip()
    if not description:
        raise RuntimeError("The vision model returned no description for the attached image(s).")
    return [f"[Visual analysis of attached image(s): {', '.join(names)}]\n{description}"]


def _get_gemini_tool_decls(enabled_tools: List[str], access_mode: str) -> List[Dict[str, Any]]:
    if not enabled_tools:
        return []
    gcli = _load_gcli_module()
    enabled_set = set(enabled_tools)
    if access_mode == "read":
        enabled_set = enabled_set - MUTATING_OR_EXEC_TOOLS
    decls = [decl for name, decl in gcli.FUNCTIONS.items() if name in enabled_set]
    return [{"functionDeclarations": decls}] if decls else []


def _sse(event: str, data: Dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _call_proxy_generate(
    proxy_url: str,
    proxy_key: str,
    model: str,
    payload: Dict[str, Any],
    timeout: int = 180,
) -> Dict[str, Any]:
    encoded_model = quote(model, safe="")
    url = f"{proxy_url}/v1beta/models/{encoded_model}:generateContent"
    resp = requests.post(url, params={"key": proxy_key}, json=payload, timeout=timeout)
    if resp.status_code != 200:
        err_text = resp.text[:600]
        try:
            err_json = resp.json()
            err_msg = (err_json.get("error") or {}).get("message") or err_text
        except Exception:
            err_msg = err_text
        raise RuntimeError(f"Proxy HTTP {resp.status_code}: {err_msg}")
    return resp.json()


def _call_proxy_stream(
    proxy_url: str,
    proxy_key: str,
    model: str,
    payload: Dict[str, Any],
    cancel_event: threading.Event,
    timeout: int = 180,
) -> Generator[Dict[str, Any], None, None]:
    encoded_model = quote(model, safe="")
    url = f"{proxy_url}/v1beta/models/{encoded_model}:streamGenerateContent"
    with requests.post(
        url,
        params={"key": proxy_key, "alt": "sse"},
        json=payload,
        stream=True,
        timeout=timeout,
    ) as resp:
        if resp.status_code != 200:
            err_text = resp.text[:600]
            try:
                err_json = resp.json()
                err_msg = (err_json.get("error") or {}).get("message") or err_text
            except Exception:
                err_msg = err_text
            raise RuntimeError(f"Proxy HTTP {resp.status_code}: {err_msg}")
        data_buf: List[str] = []
        for raw_line in resp.iter_lines(decode_unicode=True):
            if cancel_event.is_set():
                return
            if raw_line is None:
                continue
            line = raw_line.strip()
            if not line:
                if data_buf:
                    joined = "\n".join(data_buf)
                    data_buf.clear()
                    if joined == "[DONE]":
                        return
                    try:
                        yield json.loads(joined)
                    except json.JSONDecodeError as exc:
                        raise RuntimeError(f"Incomplete JSON segment at the end ({exc.msg})") from exc
                continue
            if line.startswith("data:"):
                data_buf.append(line[5:].strip())
            elif line.startswith("{"):
                try:
                    yield json.loads(line)
                except json.JSONDecodeError as exc:
                    raise RuntimeError(f"Incomplete JSON segment at the end ({exc.msg})") from exc
        if data_buf:
            joined = "\n".join(data_buf)
            if joined != "[DONE]":
                try:
                    yield json.loads(joined)
                except json.JSONDecodeError as exc:
                    raise RuntimeError(f"Incomplete JSON segment at the end ({exc.msg})") from exc


TRUNCATED_ERROR_RE = re.compile(
    r"incomplete json segment at the end|unexpected end of json|json stream terminated|"
    r"unterminated string in json|malformed_response|malformed_function_call|"
    r"response ended prematurely|connection broken",
    re.IGNORECASE,
)
OVERLOAD_ERROR_RE = re.compile(
    r"\bunavailable\b|\bhttp 503\b|\bcode[\"']?\s*[:=]\s*503\b|\bstatus[\"']?\s*[:=]\s*503\b|"
    r"currently experiencing high demand|high demand|service unavailable|"
    r"temporarily unavailable|529|\boverloaded\b",
    re.IGNORECASE,
)
OVERLOAD_BACKOFF_SECS = (10, 20, 30)
TRUNCATED_RETRY_DELAY_SECS = 0.5
MAX_AUTO_CONTINUE_ATTEMPTS = 3


def _classify_auto_continue(err_msg: str, cfg: Dict[str, Any]) -> Optional[str]:
    """Return 'truncated' | 'overload' | None based on error text and user toggles."""
    text = str(err_msg or "")
    if cfg.get("auto_continue_truncated") and TRUNCATED_ERROR_RE.search(text):
        return "truncated"
    if cfg.get("auto_continue_overload") and OVERLOAD_ERROR_RE.search(text):
        return "overload"
    return None


def _extract_auto_title(text: str) -> str:
    clean = re.sub(r"\s+", " ", (text or "").strip())
    clean = re.sub(r"[@$][\w./\\:-]+", lambda m: m.group(0), clean)
    if not clean:
        return "New chat"
    if len(clean) <= 46:
        return clean
    return clean[:43].rstrip() + "..."


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/status", methods=["GET"])
def api_status():
    cfg = load_config()
    online = _is_proxy_reachable(cfg["proxy_url"], timeout=0.45)
    return jsonify({
        "ok": True,
        "proxy_url": cfg["proxy_url"],
        "proxy_online": online,
        "terminal_tui_config": str(TERMINAL_TUI_CONFIG),
        "terminal_tui_config_exists": TERMINAL_TUI_CONFIG.is_file(),
        "gemini_cli_dir": str(GEMINI_CLI_DIR),
        "gemini_cli_exists": GEMINI_CLI_SCRIPT.is_file(),
        "chats_dir": str(CHATS_DIR),
    })


@app.route("/api/config", methods=["GET", "POST"])
def api_config():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return jsonify({"error": "Invalid JSON body"}), 400
        cfg = save_config(data)
        return jsonify({"config": cfg})
    return jsonify({"config": load_config()})


@app.route("/api/projects", methods=["GET"])
def api_projects():
    projects = _load_projects_raw()
    out = []
    for p in projects:
        chats = _list_chats_for_project(p["name"])
        out.append({
            **p,
            "chat_count": len(chats),
            "last_chat_at": chats[0]["updated_at"] if chats else "",
        })
    return jsonify({"projects": out})


@app.route("/api/projects/<slug>/chats", methods=["GET", "POST"])
def api_project_chats(slug: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        chat = _create_chat(
            project["name"],
            model=data.get("model"),
            title=str(data.get("title") or "New chat"),
        )
        return jsonify({"chat": chat})
    return jsonify({
        "project": project,
        "chats": _list_chats_for_project(project["name"]),
    })


@app.route("/api/projects/<slug>/chats/<chat_id>", methods=["GET", "PATCH", "DELETE"])
def api_chat_detail(slug: str, chat_id: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    if request.method == "DELETE":
        path = _safe_chat_path(project["name"], chat_id)
        if path and path.is_file():
            path.unlink()
            return jsonify({"deleted": True})
        return jsonify({"error": "Chat not found"}), 404

    chat = _load_chat(project["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404

    if request.method == "PATCH":
        data = request.get_json(silent=True) or {}
        if "title" in data:
            title = str(data["title"]).strip()[:120]
            if title:
                chat["title"] = title
        if "model" in data and isinstance(data["model"], str) and data["model"].strip():
            chat["model"] = data["model"].strip()
        if "effort" in data and data["effort"] in ("low", "medium", "high", "xhigh"):
            chat["effort"] = data["effort"]
        if "access_mode" in data and data["access_mode"] in ("full", "ask", "read"):
            chat["access_mode"] = data["access_mode"]
        if "enabled_tools" in data and isinstance(data["enabled_tools"], list):
            chat["enabled_tools"] = [str(x) for x in data["enabled_tools"] if isinstance(x, str)]
        if "pinned" in data:
            chat["pinned"] = bool(data["pinned"])
        _save_chat(chat)

    return jsonify({"chat": chat})


@app.route("/api/projects/<slug>/files", methods=["GET"])
def api_project_files(slug: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    q = request.args.get("q", "")
    limit = min(200, max(10, int(request.args.get("limit", 80) or 80)))
    return jsonify({
        "files": _list_project_files(project["path"], query=q, limit=limit),
    })


@app.route("/api/projects/<slug>/git", methods=["GET"])
def api_project_git(slug: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    return jsonify(_git_info_for_path(project["path"]))


@app.route("/api/projects/<slug>/open", methods=["POST"])
def api_project_open(slug: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    p = project["path"]
    if not p or not os.path.isdir(p):
        return jsonify({"error": "Folder does not exist"}), 404
    try:
        if os.name == "nt":
            os.startfile(p)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", p])
        return jsonify({"ok": True})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/models", methods=["GET"])
def api_models():
    cfg = load_config()
    include_hidden = request.args.get("hidden") in ("1", "true") or bool(cfg.get("show_hidden_models"))
    return jsonify(_load_models(include_hidden=include_hidden))


@app.route("/api/fonts", methods=["GET"])
def api_fonts():
    """Return system installed fonts (Windows Registry) plus monospace presets, matching Terminal_TUI."""
    fonts = {
        "Fira Code",
        "Consolas",
        "Courier New",
        "Source Code Pro",
        "JetBrains Mono",
        "Cascadia Code",
        "Hack",
        "Monaco",
        "SF Mono",
        "Outfit",
        "Segoe UI",
        "Inter",
        "Nirmala UI",
        "monospace",
        "sans-serif",
    }
    if os.name == "nt":
        import winreg
        for root_key, subkey in (
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"),
            (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"),
        ):
            try:
                key = winreg.OpenKey(root_key, subkey)
                count = winreg.QueryInfoKey(key)[1]
                for i in range(count):
                    name, _, _ = winreg.EnumValue(key, i)
                    clean = name.split(" (")[0].strip()
                    clean = re.sub(
                        r"\s+(?:Thin|ExtraLight|Extra Light|Light|Regular|Medium|SemiBold|Semi Bold|Bold|ExtraBold|Extra Bold|Black|Heavy|Italic|Oblique)(?:\s+(?:Italic|Oblique))?$",
                        "",
                        clean,
                        flags=re.IGNORECASE,
                    ).strip()
                    if clean:
                        fonts.add(clean)
                winreg.CloseKey(key)
            except Exception:
                pass
    return jsonify({"fonts": sorted(fonts, key=lambda s: s.lower())})


@app.route("/api/tools", methods=["GET"])
def api_tools():
    return jsonify({"tools": _load_tools_catalog()})


@app.route("/api/skills", methods=["GET"])
def api_skills():
    return jsonify({"skills": _load_skills()})


_CODEX_QUOTA_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
_CODEX_QUOTA_LOCK = threading.Lock()


def _detect_active_codex_home() -> Optional[str]:
    if CODEX_PROFILE_PS1.is_file():
        try:
            text = CODEX_PROFILE_PS1.read_text(encoding="utf-8", errors="replace")
            m = re.search(r"\$env:CODEX_HOME\s*=\s*['\"]([^'\"]+)['\"]", text)
            if m:
                return os.path.normcase(os.path.abspath(m.group(1).strip()))
        except Exception:
            pass
    env_home = os.environ.get("CODEX_HOME")
    if env_home:
        return os.path.normcase(os.path.abspath(env_home))
    return None


def _get_codex_accounts_from_tui() -> List[Dict[str, Any]]:
    data = _read_json(TERMINAL_TUI_CONFIG, {}) or {}
    raw = data.get("codex_usage_accounts") or []
    out = []
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict) and item.get("id") and item.get("name"):
                out.append({
                    "id": str(item["id"]),
                    "name": str(item["name"]),
                    "codexHome": str(item.get("codexHome") or ""),
                })
    return out


def _fetch_single_codex_limit(account_id: Optional[str], force_refresh: bool = False) -> Optional[Dict[str, Any]]:
    try:
        params: Dict[str, str] = {
            "cacheSeconds": "0" if force_refresh else "120",
        }
        if account_id:
            params["accountId"] = account_id
        if force_refresh:
            params["refresh"] = "1"
        r = requests.get(
            f"{TERMINAL_TUI_URL}/api/codex/limits",
            params=params,
            timeout=25 if force_refresh else 15,
        )
        if r.status_code == 200:
            return r.json() or {}
    except Exception:
        pass
    return None


def _get_codex_limits_summary(force_refresh: bool = False) -> Dict[str, Any]:
    """Fetch live Codex quota for ALL accounts from Terminal_TUI's /api/codex/limits."""
    from concurrent.futures import ThreadPoolExecutor

    with _CODEX_QUOTA_LOCK:
        now = time.monotonic()
        if not force_refresh and _CODEX_QUOTA_CACHE["data"] is not None and (now - _CODEX_QUOTA_CACHE["ts"]) < 60:
            return _CODEX_QUOTA_CACHE["data"]

    accounts = _get_codex_accounts_from_tui()
    active_home = _detect_active_codex_home()
    active_acc = None
    for a in accounts:
        ah = os.path.normcase(os.path.abspath(a["codexHome"])) if a["codexHome"] else ""
        if active_home and ah == active_home:
            active_acc = a
            break
    if not active_acc and accounts:
        active_acc = accounts[0]

    # Fetch live quota for every saved account concurrently from Terminal_TUI (same source of truth)
    live_by_id: Dict[str, Dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=min(6, max(1, len(accounts)))) as pool:
        futures = {
            a["id"]: pool.submit(_fetch_single_codex_limit, a["id"], force_refresh)
            for a in accounts
        }
        for acc_id, fut in futures.items():
            try:
                res = fut.result(timeout=30)
                if isinstance(res, dict):
                    live_by_id[acc_id] = res
            except Exception:
                pass

    account_rows = []
    any_live = False
    for a in accounts:
        is_active = bool(active_acc and a["id"] == active_acc["id"])
        info = live_by_id.get(a["id"]) or {}
        avail = bool(info.get("available"))
        windows = info.get("windows") or []
        left_pct = None
        window_label = ""
        resets_at = None
        email = str(info.get("accountEmail") or "")
        err_msg = str(info.get("error") or "")

        if avail and windows:
            any_live = True
            w = windows[0]
            if w.get("leftPercent") is not None:
                left_pct = round(float(w["leftPercent"]), 1)
            window_label = str(w.get("label") or "")
            resets_at = w.get("resetsAt")

        account_rows.append({
            "id": a["id"],
            "name": a["name"],
            "email": email,
            "active": is_active,
            "available": avail,
            "left_percent": left_pct,
            "window": window_label,
            "resets_at": resets_at,
            "error": "" if avail else err_msg,
        })

    active_row = next((r for r in account_rows if r["active"]), None)
    active_left = active_row["left_percent"] if active_row else None
    active_window = active_row["window"] if active_row else ""
    active_resets_at = active_row["resets_at"] if active_row else None
    active_email = active_row["email"] if active_row else ""
    active_name = active_row["name"] if active_row else "Default"

    result = {
        "available": active_left is not None,
        "account_name": active_name,
        "account_id": active_acc["id"] if active_acc else "",
        "account_email": active_email,
        "left_percent": active_left,
        "used_percent": round(100.0 - active_left, 1) if active_left is not None else None,
        "window": active_window,
        "resets_at": active_resets_at,
        "source": "live" if any_live else "unavailable",
        "accounts": account_rows,
    }
    with _CODEX_QUOTA_LOCK:
        _CODEX_QUOTA_CACHE["ts"] = time.monotonic()
        _CODEX_QUOTA_CACHE["data"] = result
    return result


@app.route("/api/usage", methods=["GET"])
def api_usage():
    return jsonify(_load_usage_summary())


@app.route("/api/codex/limits", methods=["GET"])
def api_codex_limits():
    force = request.args.get("refresh") in ("1", "true", "yes")
    return jsonify(_get_codex_limits_summary(force_refresh=force))


@app.route("/api/codex/set-profile", methods=["POST"])
def api_codex_set_profile():
    data = request.get_json(silent=True) or {}
    account_id = str(data.get("accountId") or "")
    try:
        r = requests.post(
            f"{TERMINAL_TUI_URL}/api/codex/set-profile",
            json={"accountId": account_id},
            timeout=10,
        )
        # Invalidate cache so next read picks up the new active account immediately
        with _CODEX_QUOTA_LOCK:
            _CODEX_QUOTA_CACHE["ts"] = 0.0
            _CODEX_QUOTA_CACHE["data"] = None
        return (r.content, r.status_code, {"Content-Type": r.headers.get("Content-Type", "application/json")})
    except Exception as exc:
        return jsonify({"error": f"Could not reach Terminal_TUI: {exc}"}), 502


@app.route("/api/uploads", methods=["POST"])
def api_upload():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded"}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "Empty filename"}), 400
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(f.filename).name)
    stored_name = f"{uuid.uuid4().hex[:8]}_{safe_name}"
    dest = UPLOADS_DIR / stored_name
    f.save(str(dest))
    ext = dest.suffix.lower()
    size = dest.stat().st_size
    if ext in IMAGE_EXTENSIONS:
        mime = mimetypes.guess_type(str(dest))[0] or "image/png"
        b64 = base64.b64encode(dest.read_bytes()).decode("ascii")
        return jsonify({
            "attachment": {
                "type": "image",
                "name": Path(f.filename).name,
                "mime": mime,
                "size": size,
                "url": f"/api/uploads/{stored_name}",
                "data": b64,
            }
        })
    content = dest.read_text(encoding="utf-8", errors="replace")[:120_000]
    return jsonify({
        "attachment": {
            "type": "text",
            "name": Path(f.filename).name,
            "size": size,
            "url": f"/api/uploads/{stored_name}",
            "content": content,
        }
    })


@app.route("/api/uploads/<filename>", methods=["GET"])
def api_get_upload(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename:
        return jsonify({"error": "Invalid filename"}), 400
    return send_from_directory(str(UPLOADS_DIR), filename)


@app.route("/api/chat/stop", methods=["POST"])
def api_chat_stop():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    with _ACTIVE_RUNS_LOCK:
        run = _ACTIVE_RUNS.get(run_id)
        if not run:
            return jsonify({"ok": False, "error": "Run not found"}), 404
        run["cancel"].set()
        for entry in list(run["approvals"].values()):
            entry["decision"] = "deny"
            entry["event"].set()
    return jsonify({"ok": True})


@app.route("/api/chat/approve", methods=["POST"])
def api_chat_approve():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    approval_id = str(data.get("approval_id") or "")
    decision = str(data.get("decision") or "deny").lower()
    if decision not in ("allow", "allow_all", "deny"):
        decision = "deny"
    with _ACTIVE_RUNS_LOCK:
        run = _ACTIVE_RUNS.get(run_id)
        if not run:
            return jsonify({"ok": False, "error": "Run not found"}), 404
        entry = run["approvals"].get(approval_id)
        if not entry:
            return jsonify({"ok": False, "error": "Approval not found"}), 404
        if decision == "allow_all":
            run["allow_all"] = True
            entry["decision"] = "allow"
        else:
            entry["decision"] = decision
        entry["event"].set()
    return jsonify({"ok": True, "decision": decision})


@app.route("/api/projects/<slug>/chats/<chat_id>/summarize", methods=["POST"])
def api_chat_summarize(slug: str, chat_id: str):
    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(project["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    if not chat.get("messages"):
        return jsonify({"error": "Nothing to summarize yet"}), 400

    cfg = load_config()
    model = str((request.get_json(silent=True) or {}).get("model") or chat.get("model") or cfg["default_model"])
    transcript_parts = []
    if chat.get("summary"):
        transcript_parts.append(f"Existing summary:\n{chat['summary']}")
    for m in chat["messages"]:
        role = "User" if m.get("role") == "user" else "Assistant"
        body = str(m.get("content") or "").strip()
        if body:
            transcript_parts.append(f"{role}: {body[:2500]}")
    prompt = (
        "Summarize this conversation into a concise, structured technical briefing preserving "
        "key decisions, file paths changed, errors, and open next steps.\n\n"
        + "\n\n".join(transcript_parts)
    )
    payload = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
    }
    try:
        resp = _call_proxy_generate(cfg["proxy_url"], cfg["proxy_key"], model, payload, timeout=90)
        parts = ((resp.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        summary_text = "".join(str(p.get("text") or "") for p in parts).strip()
        if not summary_text:
            return jsonify({"error": "Model returned empty summary"}), 502
        chat["summary"] = summary_text
        # Keep the last 4 messages for immediate continuity while condensing earlier ones
        if len(chat["messages"]) > 6:
            chat["messages"] = chat["messages"][-4:]
        _save_chat(chat)
        return jsonify({"ok": True, "summary": summary_text, "chat": chat})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@app.route("/api/chat/stream", methods=["POST"])
def api_chat_stream():
    data = request.get_json(silent=True) or {}
    slug = str(data.get("project") or "")
    chat_id = str(data.get("chat_id") or "")
    user_text = str(data.get("message") or "").strip()
    attachments_in = data.get("attachments") or []
    referenced_files = data.get("referenced_files") or []
    referenced_skills = data.get("referenced_skills") or []

    project = find_project(slug)
    if not project:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(project["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    if not user_text and not attachments_in and not referenced_files:
        return jsonify({"error": "Message is empty"}), 400

    cfg = load_config()
    model = str(data.get("model") or chat.get("model") or cfg["default_model"]).strip()
    effort = str(data.get("effort") or chat.get("effort") or cfg["default_effort"]).lower()
    access_mode = str(data.get("access_mode") or chat.get("access_mode") or cfg["default_access_mode"]).lower()
    if access_mode not in ("full", "ask", "read"):
        access_mode = "full"
    enabled_tools = data.get("enabled_tools")
    if not isinstance(enabled_tools, list):
        enabled_tools = list(chat.get("enabled_tools") or cfg["default_enabled_tools"])
    else:
        enabled_tools = [str(x) for x in enabled_tools if isinstance(x, str)]

    # Persist current settings onto chat
    chat["model"] = model
    chat["effort"] = effort
    chat["access_mode"] = access_mode
    chat["enabled_tools"] = enabled_tools

    # Build attachments from uploaded files + @referenced project files
    attachments: List[Dict[str, Any]] = []
    for att in attachments_in:
        if isinstance(att, dict) and att.get("type") in ("text", "image"):
            attachments.append(att)

    for rel in referenced_files[:15]:
        fp = _resolve_safe_project_file(project["path"], str(rel))
        if fp:
            built = _build_file_attachment(fp, display_name=f"@{rel}")
            if built:
                attachments.append(built)

    # Resolve $skills referenced
    all_skills = {s["name"].lower(): s for s in _load_skills()}
    skill_blocks: List[Dict[str, str]] = []
    for sk_name in referenced_skills[:6]:
        sk = all_skills.get(str(sk_name).strip().lstrip("$").lower())
        if sk:
            skill_blocks.append({"name": sk["name"], "content": sk["content"]})

    # Record user message
    user_msg = {
        "id": f"m_{uuid.uuid4().hex[:8]}",
        "role": "user",
        "content": user_text,
        "attachments": [
            {k: v for k, v in a.items() if k != "data"} if a.get("type") == "image" else a
            for a in attachments
        ],
        "skills": [s["name"] for s in skill_blocks],
        "created_at": _now_iso(),
    }
    # Keep raw inline data separately in a copy for Gemini contents on this turn
    chat["messages"].append(user_msg)
    if chat.get("title") in ("", "New chat") and user_text:
        chat["title"] = _extract_auto_title(user_text)
    _save_chat(chat)

    run_id = f"r_{uuid.uuid4().hex[:10]}"
    cancel_event = threading.Event()
    run_state: Dict[str, Any] = {
        "cancel": cancel_event,
        "approvals": {},
        "allow_all": False,
    }
    with _ACTIVE_RUNS_LOCK:
        _ACTIVE_RUNS[run_id] = run_state

    def generate() -> Generator[str, None, None]:
        started = time.time()
        assistant_msg: Dict[str, Any] = {
            "id": f"m_{uuid.uuid4().hex[:8]}",
            "role": "assistant",
            "content": "",
            "tool_calls": [],
            "model": model,
            "effort": effort,
            "created_at": _now_iso(),
            "elapsed_ms": 0,
            "in_progress": True,
            "status_text": "Starting request…",
        }
        chat["messages"].append(assistant_msg)
        last_checkpoint = [0.0]

        def checkpoint(force: bool = False) -> None:
            now = time.monotonic()
            if force or now - last_checkpoint[0] >= 1.0:
                assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
                _save_chat(chat)
                last_checkpoint[0] = now

        def status_event(text: str) -> str:
            assistant_msg["status_text"] = text
            checkpoint(force=True)
            return _sse("status", {"text": text})
        try:
            # Persist the placeholder before waiting on the model so a refresh
            # can immediately restore the live message shell.
            checkpoint(force=True)
            yield _sse("meta", {
                "run_id": run_id,
                "chat_id": chat["id"],
                "title": chat["title"],
                "model": model,
                "effort": effort,
                "access_mode": access_mode,
                "assistant_id": assistant_msg["id"],
            })

            proxy_url = cfg["proxy_url"]
            proxy_key = cfg["proxy_key"]
            if not _is_proxy_reachable(proxy_url, timeout=0.6):
                raise RuntimeError(
                    f"Gemini_CLI proxy is not reachable at {proxy_url}. "
                    "Start it with: python C:\\Users\\nahid\\delta\\ms1\\Gemini_CLI\\gemini_cli.py --proxy"
                )

            sys_inst = _build_system_instruction(project, chat, skill_blocks)
            is_codex = model.lower().startswith("codex:")

            if is_codex:
                sandbox = "workspace-write" if access_mode == "full" else "read-only"
                prompt_text = _build_codex_prompt(chat, user_text, attachments)
                image_context = _describe_images_for_codex(
                    proxy_url, proxy_key, str(cfg.get("default_model") or "gemini-4-hydrogen"), attachments
                )
                if image_context:
                    prompt_text += "\n\n---\n\n" + "\n\n".join(image_context)
                payload: Dict[str, Any] = {
                    "systemInstruction": {"parts": [{"text": sys_inst}]},
                    "contents": [{"role": "user", "parts": [{"text": prompt_text}]}],
                    "_codex_sandbox": sandbox,
                }
                if project["path"] and os.path.isdir(project["path"]):
                    payload["_codex_cwd"] = project["path"]

                yield status_event(f"Running Codex ({sandbox})...")
                for chunk in _call_proxy_stream(proxy_url, proxy_key, model, payload, cancel_event, timeout=300):
                    if cancel_event.is_set():
                        break
                    for cand in chunk.get("candidates") or []:
                        for part in (cand.get("content") or {}).get("parts") or []:
                            txt = part.get("text")
                            if txt:
                                assistant_msg["content"] += txt
                                checkpoint()
                                yield _sse("token", {"text": txt})
            else:
                # Build contents with full inline images for current turn
                history_copy = list(chat["messages"][:-1])
                current_user_copy = dict(user_msg)
                current_user_copy["attachments"] = attachments
                history_copy.append(current_user_copy)
                contents = _messages_to_gemini_contents(history_copy)

                tools_decl: List[Dict[str, Any]] = []
                gcli_mod = None
                if enabled_tools:
                    try:
                        tools_decl = _get_gemini_tool_decls(enabled_tools, access_mode)
                        gcli_mod = _load_gcli_module()
                    except Exception as exc:
                        yield status_event(f"Tools unavailable: {exc}")

                max_loops = int(cfg.get("max_tool_loops") or 15)
                use_thinking = True
                trunc_attempts = 0
                overload_attempts = 0
                target_cwd = Path(project["path"]) if (project["path"] and os.path.isdir(project["path"])) else BASE_DIR

                for loop_idx in range(max_loops):
                    if cancel_event.is_set():
                        break

                    if loop_idx > 0:
                        yield status_event(f"Thinking (step {loop_idx + 1})...")

                    turn_text = ""
                    function_calls: List[Dict[str, Any]] = []
                    model_parts_raw: List[Dict[str, Any]] = []

                    # Bounded retry loop inside this turn for truncated/malformed & 503 overload errors
                    while True:
                        if cancel_event.is_set():
                            break
                        payload = {
                            "systemInstruction": {"parts": [{"text": sys_inst}]},
                            "contents": contents,
                        }
                        if tools_decl:
                            payload["tools"] = tools_decl
                        if use_thinking:
                            budget = _effort_to_thinking_budget(effort)
                            if budget:
                                payload["generationConfig"] = {"thinkingConfig": {"thinkingBudget": budget}}

                        attempt_text = ""
                        attempt_fcs: List[Dict[str, Any]] = []
                        attempt_parts_raw: List[Dict[str, Any]] = []
                        finish_reason = ""
                        retry_error: Optional[Exception] = None

                        try:
                            stream_iter = _call_proxy_stream(proxy_url, proxy_key, model, payload, cancel_event, timeout=180)
                            for chunk in stream_iter:
                                if cancel_event.is_set():
                                    break
                                cands = chunk.get("candidates") or []
                                if not cands:
                                    continue
                                cand0 = cands[0]
                                if cand0.get("finishReason"):
                                    finish_reason = str(cand0["finishReason"]).strip()
                                parts = ((cand0.get("content") or {}).get("parts")) or []
                                for part in parts:
                                    if not isinstance(part, dict):
                                        continue
                                    if "functionCall" in part:
                                        attempt_fcs.append(part["functionCall"])
                                        attempt_parts_raw.append(part)
                                    elif "text" in part and part.get("text"):
                                        if part.get("thought") is True:
                                            continue
                                        txt = str(part["text"])
                                        attempt_text += txt
                                        turn_text += txt
                                        assistant_msg["content"] += txt
                                        checkpoint()
                                        attempt_parts_raw.append({"text": txt})
                                        yield _sse("token", {"text": txt})
                            if not cancel_event.is_set() and finish_reason.upper() in ("MALFORMED_RESPONSE", "MALFORMED_FUNCTION_CALL"):
                                raise RuntimeError(f"Provider stopped with: {finish_reason}")
                        except Exception as exc:
                            if use_thinking and "thinking" in str(exc).lower():
                                use_thinking = False
                                continue
                            retry_error = exc

                        if cancel_event.is_set():
                            break

                        if retry_error is None:
                            function_calls = attempt_fcs
                            model_parts_raw = attempt_parts_raw
                            break

                        kind = _classify_auto_continue(str(retry_error), cfg)
                        if kind == "truncated" and trunc_attempts < MAX_AUTO_CONTINUE_ATTEMPTS:
                            trunc_attempts += 1
                            if attempt_text:
                                contents.append({"role": "model", "parts": [{"text": attempt_text}]})
                                contents.append({"role": "user", "parts": [{"text": "continue"}]})
                            yield status_event(f"Truncated response ({str(retry_error)[:80]}) — auto-continuing ({trunc_attempts}/{MAX_AUTO_CONTINUE_ATTEMPTS})...")
                            if cancel_event.wait(TRUNCATED_RETRY_DELAY_SECS):
                                break
                            continue

                        if kind == "overload" and overload_attempts < MAX_AUTO_CONTINUE_ATTEMPTS:
                            delay = OVERLOAD_BACKOFF_SECS[min(overload_attempts, len(OVERLOAD_BACKOFF_SECS) - 1)]
                            overload_attempts += 1
                            if attempt_text:
                                contents.append({"role": "model", "parts": [{"text": attempt_text}]})
                                contents.append({"role": "user", "parts": [{"text": "continue"}]})
                            for remaining in range(delay, 0, -1):
                                if cancel_event.is_set():
                                    break
                                yield status_event(f"Temporary overload (503) — retrying in {remaining}s ({overload_attempts}/{MAX_AUTO_CONTINUE_ATTEMPTS})...")
                                if cancel_event.wait(1.0):
                                    break
                            if cancel_event.is_set():
                                break
                            continue

                        raise retry_error

                    if cancel_event.is_set() or not function_calls:
                        break

                    # Record assistant's functionCall turn in contents
                    contents.append({"role": "model", "parts": model_parts_raw})
                    response_parts: List[Dict[str, Any]] = []

                    for fc in function_calls:
                        if cancel_event.is_set():
                            break
                        tc_id = f"tc_{uuid.uuid4().hex[:8]}"
                        t_name = str(fc.get("name") or "")
                        t_args = fc.get("args") if isinstance(fc.get("args"), dict) else {}

                        tc_record: Dict[str, Any] = {
                            "id": tc_id,
                            "name": t_name,
                            "args": t_args,
                            "status": "running",
                            "result": "",
                        }
                        assistant_msg["tool_calls"].append(tc_record)
                        checkpoint(force=True)

                        # Enforce read-only mode
                        if access_mode == "read" and t_name in MUTATING_OR_EXEC_TOOLS:
                            tc_record["status"] = "denied"
                            tc_record["result"] = f"Blocked in Read-only mode: {t_name}"
                            checkpoint(force=True)
                            yield _sse("tool_result", tc_record)
                            response_parts.append({
                                "functionResponse": {"name": t_name, "response": {"result": tc_record["result"]}}
                            })
                            continue

                        # Enforce Ask approval mode for mutating/exec tools
                        if access_mode == "ask" and t_name in MUTATING_OR_EXEC_TOOLS and not run_state["allow_all"]:
                            approval_id = f"ap_{uuid.uuid4().hex[:8]}"
                            ev = threading.Event()
                            with _ACTIVE_RUNS_LOCK:
                                run_state["approvals"][approval_id] = {"event": ev, "decision": "deny"}
                            tc_record["status"] = "waiting_approval"
                            tc_record["approval_id"] = approval_id
                            checkpoint(force=True)
                            yield _sse("approval_required", {
                                "run_id": run_id,
                                "approval_id": approval_id,
                                "tool_call": tc_record,
                            })
                            ev.wait(timeout=300)
                            with _ACTIVE_RUNS_LOCK:
                                entry = run_state["approvals"].pop(approval_id, {"decision": "deny"})
                            decision = entry.get("decision", "deny")
                            if decision != "allow" or cancel_event.is_set():
                                tc_record["status"] = "denied"
                                tc_record["result"] = "Denied by user."
                                yield _sse("tool_result", tc_record)
                                response_parts.append({
                                    "functionResponse": {"name": t_name, "response": {"result": tc_record["result"]}}
                                })
                                continue
                            tc_record["status"] = "running"

                        yield _sse("tool_start", tc_record)
                        checkpoint(force=True)

                        try:
                            if gcli_mod is None:
                                gcli_mod = _load_gcli_module()
                            result_str = str(gcli_mod.execute_tool(t_name, dict(t_args), cwd=target_cwd))
                            tc_record["status"] = "done"
                            # Cap stored result to keep chat JSON fast
                            tc_record["result"] = result_str[:24000]
                        except Exception as exc:
                            result_str = f"Error executing {t_name}: {exc}"
                            tc_record["status"] = "error"
                            tc_record["result"] = result_str

                        checkpoint(force=True)

                        yield _sse("tool_result", tc_record)
                        response_parts.append({
                            "functionResponse": {
                                "name": t_name,
                                "response": {"result": result_str[:16000]},
                            }
                        })

                    if response_parts:
                        contents.append({"role": "user", "parts": response_parts})
                        if turn_text and not assistant_msg["content"].endswith("\n"):
                            assistant_msg["content"] += "\n\n"
                            yield _sse("token", {"text": "\n\n"})

            elapsed_ms = int((time.time() - started) * 1000)
            assistant_msg["elapsed_ms"] = elapsed_ms
            if cancel_event.is_set():
                assistant_msg["stopped"] = True
            if assistant_msg["content"] or assistant_msg["tool_calls"]:
                assistant_msg.pop("in_progress", None)
                checkpoint(force=True)
            else:
                chat["messages"].remove(assistant_msg)

            yield _sse("done", {
                "run_id": run_id,
                "assistant": assistant_msg,
                "context_tokens": chat.get("context_tokens", 0),
                "context_budget": cfg.get("context_budget_tokens", 128000),
                "stopped": cancel_event.is_set(),
                "title": chat["title"],
                "usage": _load_usage_summary(),
            })
        except Exception as exc:
            elapsed_ms = int((time.time() - started) * 1000)
            assistant_msg["elapsed_ms"] = elapsed_ms
            assistant_msg["error"] = str(exc)
            if assistant_msg["content"] or assistant_msg["tool_calls"]:
                assistant_msg.pop("in_progress", None)
                checkpoint(force=True)
            else:
                chat["messages"].remove(assistant_msg)
            yield _sse("error", {"message": str(exc), "run_id": run_id})
        finally:
            if assistant_msg in chat.get("messages", []) and assistant_msg.get("in_progress"):
                assistant_msg.pop("in_progress", None)
                assistant_msg["interrupted"] = True
                for tc in assistant_msg.get("tool_calls", []):
                    if tc.get("status") in ("running", "waiting_approval"):
                        tc["status"] = "interrupted"
                checkpoint(force=True)
            with _ACTIVE_RUNS_LOCK:
                _ACTIVE_RUNS.pop(run_id, None)

    return Response(
        stream_with_context(generate()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    port = int(os.environ.get("CHATBOX_PORT", "5588"))
    host = os.environ.get("CHATBOX_HOST", "127.0.0.1")
    debug = os.environ.get("CHATBOX_DEBUG", "0") == "1"
    print(f"ChatBOX running at http://{host}:{port}")
    app.run(host=host, port=port, debug=debug, threaded=True)
