"""Integrated Chat backend blueprint for Terminal TUI.

Routes Gemini models through Gemini_CLI's local failover proxy and shared
FUNCTIONS/execute_tool() catalog, and routes Codex models directly through
the local `codex --no-daemon app-server --listen stdio://` JSON-RPC harness
(using the same protocol T3 Code uses), and Pi models through Pi's native RPC
mode and the user's existing Pi provider configuration.
"""
from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import copy
import datetime as dt
import difflib
import hashlib
import json
import logging
import mimetypes
import os
import queue
import re
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, Generator, List, Optional, Tuple
from urllib.parse import quote

import requests
from flask import Blueprint, Response, jsonify, request, send_file, send_from_directory, stream_with_context

chat_bp = Blueprint("tui_chat", __name__)

_incident_logger = logging.getLogger("terminal_tui.incidents")

# Dependencies injected by Terminal_TUI/app.py via init_chat_module(...)
_DEPS: Dict[str, Any] = {}

BASE_DIR = Path(__file__).resolve().parent
PROJECT_DATA_DIR = BASE_DIR / "Project_data"
CHAT_UPLOADS_DIR = BASE_DIR / "chat_uploads"
CHAT_CONFIG_FILE = BASE_DIR / "chat_config.json"
TELEMETRY_FILE = BASE_DIR / "chat_telemetry.json"
SNIPPETS_FILE = BASE_DIR / "json" / "snippets.json"
_TELEMETRY_LOCK = threading.RLock()
_TELEMETRY_MAX_EVENTS = 5000
_TELEMETRY_MAX_ARENA = 1000

GEMINI_CLI_DIR = Path(os.environ.get("GEMINI_CLI_DIR", r"C:\Users\nahid\delta\ms1\Gemini_CLI"))
GEMINI_TOOLS_JSON = GEMINI_CLI_DIR / "tools.json"
GEMINI_SKILLS_DIR = GEMINI_CLI_DIR / "skills"
GEMINI_ACCOUNT_USAGE = GEMINI_CLI_DIR / "account_usage.json"
CUSTOM_AGENTS_FILE = BASE_DIR / "custom_agents.json"
_AGENTS_LOCK = threading.RLock()

CHAT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


def _load_snippets() -> List[Dict[str, Any]]:
    """Load snippets from json/snippets.json with fallback to empty list."""
    try:
        if SNIPPETS_FILE.exists():
            with open(SNIPPETS_FILE, "r", encoding="utf-8") as f:
                snippets = json.load(f)
                if isinstance(snippets, list):
                    return snippets
    except Exception as e:
        _incident_logger.warning(f"Failed to load snippets from {SNIPPETS_FILE}: {e}")
    return []


DEFAULT_CHAT_CONFIG: Dict[str, Any] = {
    "default_model": "gemini-4-hydrogen",
    "default_provider": "gemini",  # Provider to use for new chats
    "inherit_model_from_active_chat": False,  # If True, inherit model from active chat; if False, use default_provider
    "default_effort": "medium",
    "default_access_mode": "full",  # 'full' | 'ask' | 'read'
    "enabled_providers": {"gemini": True, "codex": True, "pi": True, "kiro": True, "ollama": True, "live": True},
    "ollama_url": os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/"),
    "title_model": "",
    "summary_model": "",
    "pi_auto_continue_truncated": False,
    "pi_auto_continue_overload": False,
    "chat_notify_enabled": False,
    "chat_notify_inapp": True,
    "chat_notify_browser": False,
    "chat_notify_approval": True,
    "chat_notify_docs_toast": True,
    "quota_warn_threshold": 5,
    "quota_auto_switch": False,
    "active_codex_account_id": "__auto__",
    "active_kiro_account_id": "__auto__",
    "max_tool_loops": 15,
    "context_budget_tokens": 128000,
    "daily_request_soft_cap": 200,
    "orchestrate_scout_model": "",
    "orchestrate_impl_model": "codex:gpt-6-luna",
    "orchestrate_impl_count": 1,
    "orchestrate_impl_auto_agents": False,
    "orchestrate_review_model": "",
    "orchestrate_scout_fallback_model": "",
    "orchestrate_review_fallback_model": "",
    "orchestrate_scout_effort": "low",
    "orchestrate_impl_effort": "",
    "orchestrate_review_effort": "low",
    "orchestrate_auto_review": False,
    "orchestrate_auto_fix": False,
    "orchestrate_max_fixes": 2,
    "orchestrate_impl_use_selected": True,
    "orchestrate_approve_plan": False,
    "orchestrate_starred_only": False,
    "orchestrate_attach_browser_errors": False,
    "orchestrate_presets": [],
    "chat_snippets": [],  # Loaded from json/snippets.json via _load_snippets()
    "system_prompt": (
        "You are the integrated AI coding assistant inside Terminal TUI, working in the user's "
        "active project workspace. Inspect files before editing, make targeted changes, verify "
        "results, and keep answers concise and direct."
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
    "write_file", "replace_file", "delete_file", "fuzzy_apply_patch",
    "smart_replace_block", "replace_lines", "replace_block", "apply_patch",
    "insert_after", "delete_block", "run_shell_command", "run_powershell",
    "mouse_click", "mouse_click_element", "click_input_field", "mouse_move",
    "mouse_drag", "keyboard_type", "keyboard_hotkey", "mouse_scroll",
    "double_click", "double_click_element", "right_click", "right_click_element",
    "focus_window", "set_clipboard", "screen_paint_draw", "screen_paint_control",
    "browser_open", "browser_type", "browser_click", "browser_select", "delete_memory",
}

READ_ONLY_SAFE_TOOLS = {
    "read_file", "list_directory", "get_system_info", "search_file",
    "search_web", "search_tavily", "inspect_image", "verify_file_content",
    "read_memory", "list_memories", "list_windows", "get_clipboard",
    "check_agent_browser", "browser_get_text", "browser_snapshot",
    "browser_inspect_form", "take_screenshot",
}

SKIP_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", "env",
    ".next", ".nuxt", "dist", "build", "out", "target", ".idea", ".vs",
    ".cache", ".gradle", "coverage", "release", "bin", "obj",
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

BINARY_NON_TEXT_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".xlsm", ".ppt", ".pptx",
    ".odt", ".ods", ".odp", ".rtf",
    ".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz",
    ".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".wma",
    ".mp4", ".mkv", ".avi", ".mov", ".webm", ".wmv", ".flv",
    ".exe", ".msi", ".dll", ".so", ".dylib", ".bin", ".iso", ".dmg", ".apk",
    ".db", ".sqlite", ".sqlite3", ".parquet", ".pickle", ".pkl", ".whl",
    ".psd", ".ai", ".eps", ".sketch", ".fig",
    ".ttf", ".otf", ".woff", ".woff2", ".eot",
}


def _is_binary_file(path: Path) -> bool:
    """Return True if path appears to be a non-text/binary file (e.g. PDF, Office doc, archive, media)."""
    if path.suffix.lower() in BINARY_NON_TEXT_EXTENSIONS:
        return True
    try:
        with path.open("rb") as fh:
            head = fh.read(4096)
        if not head:
            return False
        if head.startswith((b"\xff\xfe", b"\xfe\xff")):
            return False
        if head.startswith(b"%PDF-") or b"\x00" in head:
            return True
        for trim in range(4):
            try:
                (head[:-trim] if trim else head).decode("utf-8")
                return False
            except UnicodeDecodeError:
                continue
        return True
    except OSError:
        return False

_CONFIG_LOCK = threading.Lock()


def _normalize_chat_snippets(raw_list: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw_list, list):
        return []
    out: List[Dict[str, Any]] = []
    seen_ids = set()
    for item in raw_list[:100]:
        if not isinstance(item, dict):
            continue
        label = str(item.get("label") or "").strip()[:60]
        prompt = str(item.get("prompt") or "").strip()[:20000]
        if not label or not prompt:
            continue
        sid = re.sub(r"[^A-Za-z0-9_-]", "", str(item.get("id") or ""))[:48] or f"snp_{uuid.uuid4().hex[:8]}"
        while sid in seen_ids:
            sid = f"snp_{uuid.uuid4().hex[:8]}"
        seen_ids.add(sid)
        out.append({
            "id": sid,
            "label": label,
            "prompt": prompt,
            "auto_send": bool(item.get("auto_send", False)),
        })
    return out


_CHAT_LOCK = threading.Lock()
_ACTIVE_RUNS_LOCK = threading.Lock()
_ACTIVE_RUNS: Dict[str, Dict[str, Any]] = {}
_ACTIVE_CHAT_RUNS: Dict[Tuple[str, str], str] = {}
_RECENT_FINISHED_RUNS: List[Dict[str, Any]] = []
_RECENT_FINISHED_MAX = 50
_LIVE_BRIDGE_LOCK = threading.Lock()
_LIVE_BRIDGE_URL = os.environ.get("TUI_LIVE_BRIDGE_URL", "http://127.0.0.1:18766").rstrip("/")
_LIVE_CFG_PATH = Path(os.environ.get("GEMINI_LIVE_CONFIG_PATH", r"C:\Users\nahid\delta\ms1\statusbar\gemini_live_config.json"))


def _finish_active_run(
    run_state: Dict[str, Any],
    chat_key: Tuple[str, str],
    status: str,
    elapsed_ms: int = 0,
    error: str = "",
) -> None:
    """Atomically remove a run from active registries and record its final status."""
    run_id = str(run_state.get("run_id") or "")
    label = "Completed" if status == "completed" else ("Stopped" if status == "stopped" else "Failed")
    with _ACTIVE_RUNS_LOCK:
        if run_state.get("finished"):
            return
        run_state["finished"] = True
        run_state["done"] = True
        run_state["status_text"] = label
        if _ACTIVE_CHAT_RUNS.get(chat_key) == run_id:
            _ACTIVE_CHAT_RUNS.pop(chat_key, None)
        _ACTIVE_RUNS.pop(run_id, None)
        entry = {
            "run_id": run_id,
            "project": str(run_state.get("project") or ""),
            "chat_id": str(run_state.get("chat_id") or ""),
            "title": str(run_state.get("title") or "New chat"),
            "model": str(run_state.get("model") or ""),
            "provider": str(run_state.get("provider") or _provider_for_model(run_state.get("model") or "")),
            "assistant_id": str(run_state.get("assistant_id") or ""),
            "status": status,
            "status_text": label,
            "elapsed_ms": max(0, int(elapsed_ms or 0)),
            "finished_at": time.time(),
            "error": str(error or "")[:200],
        }
        entry_proj = entry["project"].casefold()
        entry_chat = entry["chat_id"]
        _RECENT_FINISHED_RUNS[:] = [
            r for r in _RECENT_FINISHED_RUNS
            if r.get("run_id") != run_id
            and not (str(r.get("project") or "").casefold() == entry_proj and str(r.get("chat_id") or "") == entry_chat)
        ]
        _RECENT_FINISHED_RUNS.insert(0, entry)
        if len(_RECENT_FINISHED_RUNS) > _RECENT_FINISHED_MAX:
            del _RECENT_FINISHED_RUNS[_RECENT_FINISHED_MAX:]


def _get_active_run_state(project_name: str, chat_id: str) -> Optional[Dict[str, Any]]:
    with _ACTIVE_RUNS_LOCK:
        run_id = _ACTIVE_CHAT_RUNS.get((project_name, chat_id))
        if not run_id:
            return None
        st = _ACTIVE_RUNS.get(run_id)
        if not st or st.get("done"):
            return None
        return st


def _active_run_info(project_name: str, chat_id: str) -> Optional[Dict[str, Any]]:
    st = _get_active_run_state(project_name, chat_id)
    if not st:
        return None
    return {
        "run_id": st["run_id"],
        "assistant_id": st.get("assistant_id") or "",
        "status_text": st.get("status_text") or "",
        "started_at": st.get("started_at") or 0.0,
    }


def _mark_tool_start(tc: Dict[str, Any]) -> None:
    if isinstance(tc, dict) and not tc.get("started_at"):
        tc["started_at"] = time.time()


def _mark_tool_end(tc: Dict[str, Any]) -> None:
    if not isinstance(tc, dict):
        return
    if tc.get("elapsed_ms") is not None:
        return
    started = tc.get("started_at")
    if isinstance(started, (int, float)) and started > 0:
        tc["elapsed_ms"] = max(0, int((time.time() - started) * 1000))


def _finalize_open_tools(assistant_msg: Dict[str, Any]) -> None:
    for tc in assistant_msg.get("tool_calls") or []:
        if not isinstance(tc, dict):
            continue
        if tc.get("status") in ("running", "waiting_approval"):
            tc["status"] = "interrupted"
            _mark_tool_end(tc)


def _normalize_stale_in_progress(project_name: str, chat: Dict[str, Any]) -> bool:
    """Clear orphaned in_progress/status markers when no background run is active."""
    if _get_active_run_state(project_name, str(chat.get("id") or "")):
        return False
    changed = False
    for m in (chat.get("messages") or []):
        if not isinstance(m, dict) or m.get("role") != "assistant":
            continue
        if m.get("in_progress"):
            m.pop("in_progress", None)
            if not m.get("stopped") and not m.get("error"):
                m["interrupted"] = True
            changed = True
        if m.get("status_text"):
            m.pop("status_text", None)
            changed = True
        for tc in (m.get("tool_calls") or []):
            if isinstance(tc, dict) and tc.get("status") in ("running", "waiting_approval"):
                tc["status"] = "interrupted"
                changed = True
    if changed:
        _save_chat(chat)
    return changed


def _subscribe_run(run_state: Dict[str, Any], since: int = 0) -> Generator[str, None, None]:
    cond: threading.Condition = run_state["cond"]
    events: List[str] = run_state["events"]
    idx = max(0, int(since or 0))
    while True:
        with cond:
            while idx >= len(events) and not run_state["done"]:
                cond.wait(timeout=15.0)
                if idx >= len(events) and not run_state["done"]:
                    break
            batch = events[idx:]
            idx = len(events)
            is_done = bool(run_state["done"])
        if batch:
            for chunk in batch:
                yield chunk
        elif not is_done:
            yield ": ping\n\n"
        if is_done:
            break

CHAT_MODELS_CACHE_FILE = BASE_DIR / "chat_models_cache.json"
_MODELS_DISK_CACHE_LOCK = threading.Lock()
_MODELS_DISK_LOADED = False
_MODELS_BG_REFRESHING = False
_CODEX_MODELS_CACHE: Dict[str, Any] = {"fetched_at": 0.0, "models": []}
_CODEX_MODELS_LOCK = threading.Lock()
_CODEX_CLIENT_VERSION = "1.0.0"
_PI_MODELS_CACHE: Dict[str, Any] = {"fetched_at": 0.0, "models": []}
_PI_MODELS_LOCK = threading.Lock()
_KIRO_MODELS_CACHE: Dict[str, Any] = {"fetched_at": 0.0, "models": []}
_KIRO_MODELS_LOCK = threading.Lock()
_OLLAMA_MODELS_CACHE: Dict[str, Any] = {"fetched_at": 0.0, "url": "", "models": [], "offline_until": 0.0}
_OLLAMA_MODELS_LOCK = threading.Lock()


def _seed_models_from_disk_cache() -> bool:
    """Populate in-memory CLI model caches from disk on startup so Chat opens instantaneously."""
    global _MODELS_DISK_LOADED
    with _MODELS_DISK_CACHE_LOCK:
        if _MODELS_DISK_LOADED:
            return False
        _MODELS_DISK_LOADED = True
        raw = _read_json(CHAT_MODELS_CACHE_FILE, {})
    if not isinstance(raw, dict):
        return False
    saved_at = float(raw.get("saved_at") or 0.0)
    stale = (time.time() - saved_at) > 120.0
    # Mark fetched_at as just-loaded when not stale, or slightly aged so bg refresh triggers.
    seed_mono = time.monotonic() if not stale else max(0.0, time.monotonic() - 110.0)
    with _CODEX_MODELS_LOCK:
        if not _CODEX_MODELS_CACHE["models"] and isinstance(raw.get("codex"), list) and raw["codex"]:
            _CODEX_MODELS_CACHE["models"] = list(raw["codex"])
            _CODEX_MODELS_CACHE["fetched_at"] = seed_mono
    with _PI_MODELS_LOCK:
        if not _PI_MODELS_CACHE["models"] and isinstance(raw.get("pi"), list) and raw["pi"]:
            _PI_MODELS_CACHE["models"] = list(raw["pi"])
            _PI_MODELS_CACHE["fetched_at"] = seed_mono
    with _KIRO_MODELS_LOCK:
        if not _KIRO_MODELS_CACHE["models"] and isinstance(raw.get("kiro"), list) and raw["kiro"]:
            _KIRO_MODELS_CACHE["models"] = list(raw["kiro"])
            _KIRO_MODELS_CACHE["fetched_at"] = seed_mono
    return stale


def _save_models_disk_cache(codex: List[Dict[str, Any]], pi: List[Dict[str, Any]], kiro: List[Dict[str, Any]]) -> None:
    try:
        with _MODELS_DISK_CACHE_LOCK:
            _atomic_write_json(
                CHAT_MODELS_CACHE_FILE,
                {"saved_at": time.time(), "codex": codex, "pi": pi, "kiro": kiro},
                compact=True,
            )
    except OSError:
        pass
_KIRO_ACP_ARGS = ("acp", "--agent-engine=v3", "--auth-method=cli")
_KIRO_MODEL_EFFORT: Dict[str, Tuple[List[str], str]] = {
    "claude-fable-5.1": (["low", "medium", "high", "xhigh", "max"], "high"),
    "claude-opus-5.5": (["low", "medium", "high", "xhigh", "max"], "medium"),
    "claude-opus-5": (["low", "medium", "high", "xhigh", "max"], "high"),
    "claude-opus-4.8": (["low", "medium", "high", "xhigh", "max"], "high"),
    "claude-opus-4.7": (["low", "medium", "high", "xhigh", "max"], "xhigh"),
    "claude-opus-4.6": (["low", "medium", "high", "max"], "high"),
    "claude-sonnet-5.5": (["low", "medium", "high", "xhigh", "max"], "high"),
    "claude-sonnet-5": (["low", "medium", "high", "xhigh", "max"], "high"),
    "claude-sonnet-4.6": (["low", "medium", "high", "max"], "high"),
    "gpt-5.6-sol": (["off", "low", "medium", "high", "xhigh", "max"], "high"),
    "gpt-5.6-terra": (["off", "low", "medium", "high", "xhigh", "max"], "high"),
    "gpt-5.6-luna": (["off", "low", "medium", "high", "xhigh", "max"], "high"),
    "kimi-k3": (["low", "high", "max"], "max"),
}

_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0


def init_chat_module(**deps: Any) -> None:
    """Inject host helpers from Terminal_TUI/app.py to avoid circular imports."""
    _DEPS.clear()
    _DEPS.update(deps)


def _now_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _terminate_process_tree(proc: Optional[subprocess.Popen]) -> None:
    """Terminate a subprocess and any grandchild processes it spawned."""
    if proc is None:
        return
    if proc.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=_CREATE_NO_WINDOW,
                timeout=5,
            )
        except Exception:
            pass
        if proc.poll() is not None:
            return
    try:
        proc.terminate()
        proc.wait(timeout=1.5)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _atomic_write_json(path: Path, data: Any, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.{uuid.uuid4().hex[:6]}.tmp")
    if compact:
        payload = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    else:
        payload = json.dumps(data, indent=2, ensure_ascii=False)
    try:
        tmp.write_text(payload, encoding="utf-8")
        last_err: Optional[Exception] = None
        for attempt in range(5):
            try:
                os.replace(tmp, path)
                return
            except PermissionError as exc:
                last_err = exc
                time.sleep(0.03 * (attempt + 1))
        if last_err:
            raise last_err
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _read_json(path: Path, default: Any = None) -> Any:
    if not path.is_file():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _load_chat_config() -> Dict[str, Any]:
    with _CONFIG_LOCK:
        raw = _read_json(CHAT_CONFIG_FILE, {})
        if not isinstance(raw, dict):
            raw = {}
        merged = dict(DEFAULT_CHAT_CONFIG)
        merged.update(raw)
        
        # Always load snippets from json/snippets.json (overrides both DEFAULT and chat_config.json)
        merged["chat_snippets"] = _load_snippets()
        
        if not isinstance(merged.get("default_enabled_tools"), list):
            merged["default_enabled_tools"] = list(DEFAULT_CHAT_CONFIG["default_enabled_tools"])
        enabled = merged.get("enabled_providers")
        merged["enabled_providers"] = {
            provider: bool(enabled.get(provider, True)) if isinstance(enabled, dict) else True
            for provider in ("gemini", "codex", "pi", "kiro", "ollama", "live")
        }
        return merged


def _save_chat_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    with _CONFIG_LOCK:
        raw = _read_json(CHAT_CONFIG_FILE, {})
        if not isinstance(raw, dict):
            raw = {}
        allowed = set(DEFAULT_CHAT_CONFIG.keys())
        for k, v in updates.items():
            if k not in allowed:
                continue
            if k in ("max_tool_loops", "context_budget_tokens", "daily_request_soft_cap"):
                try:
                    raw[k] = max(1, int(v))
                except (TypeError, ValueError):
                    continue
            elif k in ("orchestrate_auto_review", "orchestrate_auto_fix", "orchestrate_impl_use_selected", "orchestrate_approve_plan", "orchestrate_starred_only", "orchestrate_attach_browser_errors", "orchestrate_impl_auto_agents"):
                raw[k] = bool(v)
            elif k == "orchestrate_max_fixes":
                try:
                    raw[k] = max(1, min(3, int(v)))
                except (TypeError, ValueError):
                    continue
            elif k == "orchestrate_impl_count":
                try:
                    raw[k] = max(1, min(5, int(v)))
                except (TypeError, ValueError):
                    continue
            elif k in ("orchestrate_scout_model", "orchestrate_impl_model", "orchestrate_review_model", "orchestrate_scout_fallback_model", "orchestrate_review_fallback_model"):
                raw[k] = str(v or "").strip()
            elif k in ("orchestrate_scout_effort", "orchestrate_impl_effort", "orchestrate_review_effort"):
                eff = str(v or "").strip().lower()
                if eff in ("", "off", "minimal", "low", "medium", "high", "xhigh", "max"):
                    raw[k] = eff
            elif k == "orchestrate_presets" and isinstance(v, list):
                cleaned_presets: List[Dict[str, Any]] = []
                valid_efforts = {"", "off", "minimal", "low", "medium", "high", "xhigh", "max"}
                for item in v[:20]:
                    if not isinstance(item, dict):
                        continue
                    pname = str(item.get("name") or "").strip()[:36]
                    pid = re.sub(r"[^A-Za-z0-9_-]", "", str(item.get("id") or ""))[:40] or f"p_{uuid.uuid4().hex[:8]}"
                    if not pname:
                        continue
                    se = str(item.get("scout_effort") or "low").strip().lower()
                    ie = str(item.get("impl_effort") or "").strip().lower()
                    re_ = str(item.get("review_effort") or "low").strip().lower()
                    cleaned_presets.append({
                        "id": pid,
                        "name": pname,
                        "scout_model": str(item.get("scout_model") or "").strip(),
                        "impl_model": str(item.get("impl_model") or "codex:gpt-6-luna").strip(),
                        "impl_count": max(1, min(5, int(item.get("impl_count") or 1))) if str(item.get("impl_count") or "").strip().isdigit() else 1,
                        "impl_auto_agents": bool(item.get("impl_auto_agents", False)),
                        "review_model": str(item.get("review_model") or "").strip(),
                        "scout_fallback_model": str(item.get("scout_fallback_model") or "").strip(),
                        "review_fallback_model": str(item.get("review_fallback_model") or "").strip(),
                        "scout_effort": se if se in valid_efforts else "low",
                        "impl_effort": ie if ie in valid_efforts else "",
                        "review_effort": re_ if re_ in valid_efforts else "low",
                        "approve_plan": bool(item.get("approve_plan", False)),
                        "auto_review": bool(item.get("auto_review", False)),
                        "auto_fix": bool(item.get("auto_fix", False)),
                        "adapt_selected": bool(item.get("adapt_selected", False)),
                        "attach_browser_errors": bool(item.get("attach_browser_errors", False)),
                    })
                raw[k] = cleaned_presets
            elif k == "default_enabled_tools" and isinstance(v, list):
                raw[k] = [str(x) for x in v if isinstance(x, str)]
            elif k == "default_access_mode" and str(v) in ("full", "ask", "read"):
                raw[k] = str(v)
            elif k == "enabled_providers" and isinstance(v, dict):
                current = raw.get("enabled_providers") if isinstance(raw.get("enabled_providers"), dict) else {}
                providers = {p: bool(v.get(p, current.get(p, True))) for p in ("gemini", "codex", "pi", "kiro", "ollama", "live")}
                if any(providers.values()):
                    raw[k] = providers
            elif k in ("pi_auto_continue_truncated", "pi_auto_continue_overload", "chat_notify_enabled", "chat_notify_inapp", "chat_notify_browser", "chat_notify_approval", "chat_notify_docs_toast", "inherit_model_from_active_chat", "quota_auto_switch"):
                raw[k] = bool(v)
            elif k == "quota_warn_threshold":
                try:
                    raw[k] = max(1, min(50, int(v)))
                except (TypeError, ValueError):
                    continue
            elif k in ("active_codex_account_id", "active_kiro_account_id"):
                raw[k] = str(v if v is not None else "__auto__").strip()[:64]
            elif k == "default_effort" and str(v).lower() in ("low", "medium", "high", "xhigh", "max"):
                raw[k] = str(v).lower()
            elif k == "ollama_url":
                raw[k] = str(v or "").strip().rstrip("/") or "http://127.0.0.1:11434"
            elif k in ("default_model", "default_provider", "system_prompt"):
                raw[k] = str(v)
            elif k == "title_model":
                raw[k] = str(v).strip()[:240]
            elif k == "summary_model":
                raw[k] = str(v).strip()[:240]
            elif k == "chat_snippets" and isinstance(v, list):
                raw[k] = _normalize_chat_snippets(v)
        _atomic_write_json(CHAT_CONFIG_FILE, raw)
    return _load_chat_config()


# ---------------------------------------------------------------------------
# Project / Storage Helpers
# ---------------------------------------------------------------------------

def _projects_list() -> List[Dict[str, Any]]:
    loader = _DEPS.get("load_projects_config")
    temp_loader = _DEPS.get("load_temporary_workspaces")
    path_fn = _DEPS.get("project_path_for_runtime")
    out: List[Dict[str, Any]] = []
    seen = set()
    sources = []
    if loader:
        sources.append((loader() or [], False))
    if temp_loader:
        sources.append((temp_loader() or [], True))
    for items, is_temp in sources:
        for p in items:
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "").strip()
            if not name or name.casefold() in seen:
                continue
            seen.add(name.casefold())
            raw_path = path_fn(p) if path_fn else str(p.get("path") or "")
            entry: Dict[str, Any] = {
                "name": name,
                "path": os.path.expanduser(str(raw_path or "")),
                "pinned": bool(p.get("pinned")),
                "category": str(p.get("category") or ""),
            }
            if is_temp or p.get("temporary"):
                entry["temporary"] = True
            out.append(entry)
    return out


def _find_project(identifier: str) -> Optional[Dict[str, Any]]:
    target = str(identifier or "").strip()
    if not target:
        return None
    low = target.casefold()
    for p in _projects_list():
        if p["name"] == target or p["name"].casefold() == low:
            return p
    return None


def _project_slug(name: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", name.strip()).strip("._") or "project"
    digest = hashlib.sha1(name.encode("utf-8", errors="ignore")).hexdigest()[:8]
    return f"{safe[:40]}-{digest}"


def _provider_for_model(model_id: str) -> str:
    model_id = str(model_id or "").lower()
    if model_id.startswith("codex:"):
        return "codex"
    if model_id.startswith("pi:"):
        return "pi"
    if model_id.startswith("kiro:"):
        return "kiro"
    if model_id.startswith("ollama:"):
        return "ollama"
    if model_id.startswith("live:"):
        return "live"
    return "gemini"


def _project_chat_dir(project_name: str) -> Path:
    if os.name == "nt" and re.search(r'[<>:"/\\|?*]', project_name):
        alt = PROJECT_DATA_DIR / _project_slug(project_name) / "chats"
        alt.mkdir(parents=True, exist_ok=True)
        return alt
    d = PROJECT_DATA_DIR / project_name / "chats"
    if not d.exists():
        # Fall back to safe slug if project name has characters invalid on Windows
        alt = PROJECT_DATA_DIR / _project_slug(project_name) / "chats"
        if alt.exists():
            return alt
    try:
        d.mkdir(parents=True, exist_ok=True)
        return d
    except OSError:
        alt = PROJECT_DATA_DIR / _project_slug(project_name) / "chats"
        alt.mkdir(parents=True, exist_ok=True)
        return alt


def _safe_chat_path(project_name: str, chat_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(chat_id or "")):
        return None
    base = _project_chat_dir(project_name).resolve()
    target = (base / f"{chat_id}.json").resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _settled_chat_dir(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "settled"


def _safe_settled_chat_path(project_name: str, chat_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(chat_id or "")):
        return None
    base = _settled_chat_dir(project_name).resolve()
    target = (base / f"{chat_id}.json").resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _settled_meta_path(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "_settled_meta.json"


def _recount_settled_chats(project_name: str) -> int:
    """Count settled JSON filenames without opening or parsing any settled chat."""
    sdir = _settled_chat_dir(project_name)
    count = 0
    if sdir.is_dir():
        try:
            with os.scandir(sdir) as entries:
                for entry in entries:
                    if entry.is_file(follow_symlinks=False) and entry.name.endswith(".json") and not entry.name.startswith("_"):
                        count += 1
        except OSError:
            pass
    with _CHAT_LOCK:
        _atomic_write_json(_settled_meta_path(project_name), {"count": count})
    return count


def _settled_count(project_name: str) -> int:
    meta_path = _settled_meta_path(project_name)
    if meta_path.is_file():
        data = _read_json(meta_path)
        if isinstance(data, dict) and isinstance(data.get("count"), int):
            return max(0, data["count"])
    return _recount_settled_chats(project_name)


def _locate_chat_path(project_name: str, chat_id: str) -> Tuple[Optional[Path], bool]:
    """Return (path, is_settled) for an existing chat, checking active then settled."""
    active_path = _safe_chat_path(project_name, chat_id)
    if active_path and active_path.is_file():
        return active_path, False
    settled_path = _safe_settled_chat_path(project_name, chat_id)
    if settled_path and settled_path.is_file():
        return settled_path, True
    return None, False


def _list_settled_chats(project_name: str, query: str = "") -> List[Dict[str, Any]]:
    """Lazy-load settled threads ONLY when the user explicitly opens the Settled drawer."""
    sdir = _settled_chat_dir(project_name)
    if not sdir.is_dir():
        return []
    query_low = str(query or "").strip().lower()
    items: List[Dict[str, Any]] = []
    for p in sdir.glob("*.json"):
        if p.name.startswith("_"):
            continue
        data = _read_json(p)
        if not isinstance(data, dict) or not data.get("id"):
            continue
        msgs = data.get("messages") or []
        last_preview = ""
        for m in reversed(msgs):
            body = str(m.get("content") or "").strip()
            if body:
                last_preview = body.replace("\n", " ")[:120]
                break
        model_id = str(data.get("model") or "")
        provider = _provider_for_model(model_id)
        if query_low and not _chat_matches_query(data, query_low, last_preview, model_id, provider):
            continue
        items.append({
            "id": data["id"],
            "project": project_name,
            "title": str(data.get("title") or "New chat"),
            "model": model_id,
            "provider": provider,
            "effort": str(data.get("effort") or "medium"),
            "access_mode": str(data.get("access_mode") or "full"),
            "order_locked": False,
            "needs_debug": bool(data.get("needs_debug", False)),
            "settled": True,
            "settled_at": str(data.get("settled_at") or data.get("updated_at") or ""),
            "created_at": str(data.get("created_at") or ""),
            "updated_at": str(data.get("updated_at") or data.get("created_at") or ""),
            "message_count": len(msgs),
            "context_tokens": int(data.get("context_tokens") or 0),
            "preview": last_preview,
            "is_running": False,
        })
    items.sort(key=lambda x: x.get("settled_at") or x.get("updated_at") or "", reverse=True)
    return items


def _trash_chat_dir(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "trash"


def _safe_trash_chat_path(project_name: str, chat_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(chat_id or "")):
        return None
    base = _trash_chat_dir(project_name).resolve()
    target = (base / f"{chat_id}.json").resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _trash_meta_path(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "_trash_meta.json"


def _recount_trash_chats(project_name: str) -> int:
    """Count trashed JSON filenames without opening or parsing any trashed chat."""
    tdir = _trash_chat_dir(project_name)
    count = 0
    if tdir.is_dir():
        try:
            with os.scandir(tdir) as entries:
                for entry in entries:
                    if entry.is_file(follow_symlinks=False) and entry.name.endswith(".json") and not entry.name.startswith("_"):
                        count += 1
        except OSError:
            pass
    with _CHAT_LOCK:
        _atomic_write_json(_trash_meta_path(project_name), {"count": count})
    return count


def _trash_count(project_name: str) -> int:
    meta_path = _trash_meta_path(project_name)
    if meta_path.is_file():
        data = _read_json(meta_path)
        if isinstance(data, dict) and isinstance(data.get("count"), int):
            return max(0, data["count"])
    return _recount_trash_chats(project_name)


def _locate_chat_any(project_name: str, chat_id: str) -> Tuple[Optional[Path], Optional[str]]:
    """Return (path, bucket) where bucket is 'active', 'settled', 'trash', or None."""
    active_path = _safe_chat_path(project_name, chat_id)
    if active_path and active_path.is_file():
        return active_path, "active"
    settled_path = _safe_settled_chat_path(project_name, chat_id)
    if settled_path and settled_path.is_file():
        return settled_path, "settled"
    trash_path = _safe_trash_chat_path(project_name, chat_id)
    if trash_path and trash_path.is_file():
        return trash_path, "trash"
    return None, None


def _list_trash_chats(project_name: str) -> List[Dict[str, Any]]:
    """Lazy-load trashed threads ONLY when the user explicitly opens the Trash drawer."""
    tdir = _trash_chat_dir(project_name)
    if not tdir.is_dir():
        return []
    items: List[Dict[str, Any]] = []
    for p in tdir.glob("*.json"):
        if p.name.startswith("_"):
            continue
        data = _read_json(p)
        if not isinstance(data, dict) or not data.get("id"):
            continue
        msgs = data.get("messages") or []
        model_id = str(data.get("model") or "")
        provider = _provider_for_model(model_id)
        items.append({
            "id": data["id"],
            "project": project_name,
            "title": str(data.get("title") or "New chat"),
            "model": model_id,
            "provider": provider,
            "trashed": True,
            "trashed_at": str(data.get("trashed_at") or data.get("updated_at") or ""),
            "created_at": str(data.get("created_at") or ""),
            "updated_at": str(data.get("updated_at") or data.get("created_at") or ""),
            "message_count": len(msgs),
            "is_running": False,
        })
    items.sort(key=lambda x: x.get("trashed_at") or x.get("updated_at") or "", reverse=True)
    return items


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4) if text else 0


_CHAT_INDEX_LOCK = threading.RLock()
_CHAT_INDEX_MEM: Dict[str, Dict[str, Dict[str, Any]]] = {}


def _estimate_message_tokens(m: Dict[str, Any]) -> int:
    if not isinstance(m, dict):
        return 0
    if not m.get("in_progress") and isinstance(m.get("_tokens"), int):
        return m["_tokens"]
    total = _estimate_tokens(str(m.get("content") or ""))
    for att in m.get("attachments") or []:
        if att.get("type") == "text":
            total += _estimate_tokens(str(att.get("content") or ""))
        elif att.get("type") == "image":
            total += 800
    for tc in m.get("tool_calls") or []:
        total += _estimate_tokens(json.dumps(tc.get("args") or {}, ensure_ascii=False))
        total += _estimate_tokens(str(tc.get("result") or "")[:4000])
    if not m.get("in_progress"):
        m["_tokens"] = total
    return total


def _estimate_chat_tokens(chat: Dict[str, Any]) -> int:
    total = _estimate_tokens(str(chat.get("summary") or ""))
    for m in chat.get("messages") or []:
        total += _estimate_message_tokens(m)
    return total


def _chat_index_path(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "_index.json"


def _build_chat_summary(project_name: str, data: Dict[str, Any]) -> Dict[str, Any]:
    msgs = data.get("messages") or []
    last_preview = ""
    for m in reversed(msgs):
        body = str(m.get("content") or "").strip()
        if body:
            last_preview = body.replace("\n", " ")[:120]
            break
    model_id = str(data.get("model") or "")
    provider = _provider_for_model(model_id)
    thread_kind = str(data.get("thread_kind") or "chat").strip().lower()
    if thread_kind not in ("chat", "compare", "dialogue", "game"):
        thread_kind = "chat"
    arena_state = data.get("arena_state") if isinstance(data.get("arena_state"), dict) else None
    arena_meta: Optional[Dict[str, Any]] = None
    msg_count = len(msgs)
    if thread_kind != "chat" and arena_state:
        model_a = str(arena_state.get("modelA") or model_id)
        model_b = str(arena_state.get("modelB") or "")
        providers = [_provider_for_model(m) for m in (model_a, model_b) if m]
        if thread_kind == "compare":
            slots = arena_state.get("slots") if isinstance(arena_state.get("slots"), dict) else {}
            ma = (slots.get("a") or {}).get("messages") or []
            mb = (slots.get("b") or {}).get("messages") or []
            msg_count = max(sum(1 for x in ma if x.get("role") == "user"), sum(1 for x in mb if x.get("role") == "user"), msg_count)
            arena_meta = {
                "mode": str(arena_state.get("mode") or "read"),
                "winner": str(arena_state.get("winner") or ""),
                "models": [model_a, model_b],
                "providers": providers,
            }
        elif thread_kind == "dialogue":
            dmsgs = arena_state.get("messages") or []
            msg_count = len(dmsgs) or msg_count
            if not last_preview and arena_state.get("topic"):
                last_preview = str(arena_state["topic"]).replace("\n", " ")[:120]
            arena_meta = {
                "topic": str(arena_state.get("topic") or "")[:120],
                "targetMet": bool(arena_state.get("targetMet")),
                "models": [model_a, model_b],
                "providers": providers,
            }
        elif thread_kind == "game":
            gmoves = arena_state.get("moves") or []
            msg_count = len(gmoves) or msg_count
            arena_meta = {
                "gameId": str(arena_state.get("gameId") or "tictactoe"),
                "winner": str(arena_state.get("winner") or ""),
                "draw": bool(arena_state.get("draw")),
                "models": [model_a, model_b],
                "providers": providers,
            }
    raw_fork = data.get("forked_from")
    forked_from = (
        {
            "chat_id": str(raw_fork.get("chat_id") or ""),
            "title": str(raw_fork.get("title") or ""),
            "message_id": str(raw_fork.get("message_id") or ""),
        }
        if isinstance(raw_fork, dict) and raw_fork.get("chat_id")
        else None
    )
    return {
        "id": str(data["id"]),
        "project": project_name,
        "title": str(data.get("title") or "New chat"),
        "thread_kind": thread_kind,
        "arena_meta": arena_meta,
        "model": model_id,
        "provider": provider,
        "effort": str(data.get("effort") or "medium"),
        "access_mode": str(data.get("access_mode") or "full"),
        "order_locked": bool(data.get("order_locked", False)),
        "needs_debug": bool(data.get("needs_debug", False)),
        "is_fork": bool(forked_from),
        "forked_from": forked_from,
        "created_at": str(data.get("created_at") or ""),
        "updated_at": str(data.get("updated_at") or data.get("created_at") or ""),
        "message_count": msg_count,
        "context_tokens": int(data.get("context_tokens") or 0),
        "codex_thread_id": str(data.get("codex_thread_id") or ""),
        "kiro_session_id": str(data.get("kiro_session_id") or ""),
        "preview": last_preview,
    }


def _load_chat_index(project_name: str) -> Dict[str, Dict[str, Any]]:
    with _CHAT_INDEX_LOCK:
        mem = _CHAT_INDEX_MEM.get(project_name)
        if mem is not None:
            return mem
        raw = _read_json(_chat_index_path(project_name), {})
        entries = raw if isinstance(raw, dict) else {}
        cleaned: Dict[str, Dict[str, Any]] = {
            k: v for k, v in entries.items()
            if isinstance(k, str) and isinstance(v, dict)
            and isinstance(v.get("sig"), list) and len(v["sig"]) == 2
            and isinstance(v.get("summary"), dict) and v["summary"].get("id")
        }
        _CHAT_INDEX_MEM[project_name] = cleaned
        return cleaned


def _persist_chat_index(project_name: str, entries: Dict[str, Dict[str, Any]]) -> None:
    try:
        with _CHAT_LOCK:
            _atomic_write_json(_chat_index_path(project_name), entries, compact=True)
    except OSError:
        pass


def _update_chat_index_entry(project_name: str, path: Path, chat: Dict[str, Any], persist: bool = False) -> None:
    if not chat.get("id") or chat.get("settled") or chat.get("trashed"):
        return
    try:
        st = path.stat()
        sig = [st.st_mtime_ns, st.st_size]
    except OSError:
        return
    summary = _build_chat_summary(project_name, chat)
    with _CHAT_INDEX_LOCK:
        entries = _load_chat_index(project_name)
        entries[path.name] = {"sig": sig, "summary": summary}
        snapshot = dict(entries) if persist else None
    if snapshot is not None:
        _persist_chat_index(project_name, snapshot)


def _remove_chat_index_entry(project_name: str, chat_id: str) -> None:
    fname = f"{chat_id}.json"
    with _CHAT_INDEX_LOCK:
        entries = _load_chat_index(project_name)
        if fname in entries:
            entries.pop(fname, None)
            snapshot = dict(entries)
        else:
            snapshot = None
    if snapshot is not None:
        _persist_chat_index(project_name, snapshot)


def _chat_order_path(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "_order.json"


def _load_chat_order(project_name: str) -> List[str]:
    data = _read_json(_chat_order_path(project_name))
    if isinstance(data, list):
        return [str(x) for x in data if isinstance(x, str) and x]
    if isinstance(data, dict) and isinstance(data.get("ids"), list):
        return [str(x) for x in data["ids"] if isinstance(x, str) and x]
    return []


def _save_chat_order(project_name: str, ids: List[str]) -> None:
    seen = set()
    clean: List[str] = []
    for cid in ids:
        s = str(cid or "").strip()
        if s and s not in seen:
            seen.add(s)
            clean.append(s)
    with _CHAT_LOCK:
        _atomic_write_json(_chat_order_path(project_name), {"ids": clean}, compact=True)


def _keep_locked_chat_slots(proposed_ids: List[str], current_items: List[Dict[str, Any]]) -> List[str]:
    current_ids = [str(item.get("id") or "") for item in current_items if item.get("id")]
    result = [str(x) for x in proposed_ids if x]
    for fixed_index, item in enumerate(current_items):
        if not item.get("order_locked"):
            continue
        cid = str(item.get("id") or "")
        if not cid or cid not in result:
            continue
        moved_index = result.index(cid)
        if fixed_index == moved_index:
            continue
        result.pop(moved_index)
        result.insert(min(fixed_index, len(result)), cid)
    # Append any current IDs missing from proposed_ids while preserving order.
    for cid in current_ids:
        if cid not in result:
            result.append(cid)
    return result


def _register_new_chat_in_order(project_name: str, chat_id: str) -> None:
    order_path = _chat_order_path(project_name)
    if not order_path.is_file():
        return
    saved_ids = _load_chat_order(project_name)
    if not saved_ids or chat_id in saved_ids:
        return
    # Read lock flags from the lightweight summary index instead of parsing full JSON files.
    by_id = {str(item["id"]): item for item in _list_chats(project_name) if item.get("id")}
    prior_items: List[Dict[str, Any]] = []
    for cid in saved_ids:
        item = by_id.get(cid)
        if item:
            prior_items.append({"id": cid, "order_locked": bool(item.get("order_locked", False))})
    prior_ids = [item["id"] for item in prior_items]
    proposed = [chat_id] + prior_ids
    final_ids = _keep_locked_chat_slots(proposed, prior_items)
    _save_chat_order(project_name, final_ids)


def _remove_chat_from_order(project_name: str, chat_id: str) -> None:
    _remove_chat_index_entry(project_name, chat_id)
    order_path = _chat_order_path(project_name)
    if not order_path.is_file():
        return
    saved = _load_chat_order(project_name)
    filtered = [cid for cid in saved if cid != chat_id]
    if len(filtered) != len(saved):
        _save_chat_order(project_name, filtered)


def _chat_matches_query(data: Dict[str, Any], query_low: str, preview: str, model_id: str, provider: str) -> bool:
    if not query_low:
        return True
    arena_state = data.get("arena_state") if isinstance(data.get("arena_state"), dict) else {}
    haystacks = (
        str(data.get("title") or ""),
        preview,
        model_id,
        provider,
        str(data.get("thread_kind") or ""),
        str(arena_state.get("modelA") or ""),
        str(arena_state.get("modelB") or ""),
        str(arena_state.get("topic") or ""),
        str(arena_state.get("gameId") or ""),
        str(data.get("summary") or ""),
    )
    if any(query_low in h.lower() for h in haystacks):
        return True
    for m in data.get("messages") or []:
        if query_low in str(m.get("content") or "").lower():
            return True
    return False


def _summary_matches_query(summary: Dict[str, Any], query_low: str) -> bool:
    haystacks = (
        str(summary.get("title") or ""),
        str(summary.get("preview") or ""),
        str(summary.get("model") or ""),
        str(summary.get("provider") or ""),
    )
    return any(query_low in h.lower() for h in haystacks)


def _list_chats(project_name: str, query: str = "") -> List[Dict[str, Any]]:
    d = _project_chat_dir(project_name)
    query_low = str(query or "").strip().lower()
    items: List[Dict[str, Any]] = []
    seen_files = set()
    dirty = False

    with _CHAT_INDEX_LOCK:
        index_entries = _load_chat_index(project_name)
        try:
            with os.scandir(d) as entries:
                for entry in entries:
                    if not entry.name.endswith(".json") or entry.name.startswith("_"):
                        continue
                    try:
                        if not entry.is_file(follow_symlinks=False):
                            continue
                        st = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    seen_files.add(entry.name)
                    sig = [st.st_mtime_ns, st.st_size]
                    cached = index_entries.get(entry.name)
                    data: Optional[Dict[str, Any]] = None
                    if cached and cached.get("sig") == sig and "is_fork" in cached.get("summary", {}) and "thread_kind" in cached.get("summary", {}):
                        summary = dict(cached["summary"])
                    else:
                        data = _read_json(Path(entry.path))
                        if not isinstance(data, dict) or not data.get("id"):
                            if entry.name in index_entries:
                                index_entries.pop(entry.name, None)
                                dirty = True
                            continue
                        summary = _build_chat_summary(project_name, data)
                        index_entries[entry.name] = {"sig": sig, "summary": dict(summary)}
                        dirty = True

                    if query_low and not _summary_matches_query(summary, query_low):
                        if data is None:
                            data = _read_json(Path(entry.path))
                        if not isinstance(data, dict) or not _chat_matches_query(
                            data, query_low, summary.get("preview", ""), summary.get("model", ""), summary.get("provider", "")
                        ):
                            continue

                    summary["is_running"] = bool(_get_active_run_state(project_name, str(summary["id"])))
                    items.append(summary)
        except OSError:
            pass

        stale_keys = [k for k in index_entries.keys() if k not in seen_files]
        if stale_keys:
            for k in stale_keys:
                index_entries.pop(k, None)
            dirty = True
        snapshot = dict(index_entries) if dirty else None

    if snapshot is not None:
        _persist_chat_index(project_name, snapshot)

    items.sort(key=lambda x: x.get("updated_at") or "", reverse=True)
    saved_order = _load_chat_order(project_name)
    if saved_order:
        rank = {cid: idx for idx, cid in enumerate(saved_order)}
        ordered_items = sorted(
            items,
            key=lambda x: (0, rank[x["id"]]) if x["id"] in rank else (1, 0),
        )
        # Keep unlisted chats grouped at the top only when no explicit lock would be displaced.
        unlisted = [x for x in items if x["id"] not in rank]
        listed = [x for x in ordered_items if x["id"] in rank]
        if unlisted and listed:
            merged = unlisted + listed
            # Preserve locked slots relative to the previously saved list.
            merged_ids = _keep_locked_chat_slots([x["id"] for x in merged], listed)
            by_id = {x["id"]: x for x in merged}
            items = [by_id[cid] for cid in merged_ids if cid in by_id]
        else:
            items = ordered_items
    return items


def _create_chat(project_name: str, model: Optional[str] = None, title: str = "New chat") -> Dict[str, Any]:
    cfg = _load_chat_config()
    now = _now_iso()
    chat_id = f"c_{int(time.time())}_{uuid.uuid4().hex[:6]}"
    
    # Determine the model to use without blocking on CLI subprocesses
    selected_model = str(model or "").strip() or None
    if not selected_model:
        default_provider = str(cfg.get("default_provider") or "gemini").lower()
        enabled = cfg["enabled_providers"]
        configured_default = str(cfg.get("default_model") or "").strip()

        # Fast path: use configured default_model directly when it matches default_provider
        if (
            configured_default
            and enabled.get(_provider_for_model(configured_default), True)
            and _provider_for_model(configured_default) == default_provider
        ):
            selected_model = configured_default
        elif enabled.get(default_provider):
            # Read warm in-memory/disk caches only so creating a thread never stalls 1-2s on CLI model/list
            _seed_models_from_disk_cache()
            try:
                if default_provider == "gemini":
                    loader = _DEPS.get("load_models_from_usage_counts")
                    if loader:
                        for m in loader():
                            val = str(m.get("val") or "").strip()
                            if val and not val.lower().startswith("codex:"):
                                selected_model = val
                                break
                elif default_provider == "codex":
                    with _CODEX_MODELS_LOCK:
                        codex_models = list(_CODEX_MODELS_CACHE["models"])
                    if codex_models:
                        selected_model = codex_models[0].get("val", "")
                elif default_provider == "pi":
                    with _PI_MODELS_LOCK:
                        pi_models = list(_PI_MODELS_CACHE["models"])
                    if pi_models:
                        selected_model = pi_models[0].get("val", "")
                elif default_provider == "kiro":
                    with _KIRO_MODELS_LOCK:
                        kiro_models = list(_KIRO_MODELS_CACHE["models"])
                    if kiro_models:
                        selected_model = kiro_models[0].get("val", "")
                elif default_provider == "ollama":
                    with _OLLAMA_MODELS_LOCK:
                        ollama_models = list(_OLLAMA_MODELS_CACHE["models"])
                    if ollama_models:
                        selected_model = ollama_models[0].get("val", "")
                elif default_provider == "live":
                    live_models = _list_live_models()
                    if live_models:
                        selected_model = live_models[0].get("val", "")
            except Exception:
                pass

        # Fallback to config default if cache was empty
        if not selected_model:
            selected_model = configured_default or cfg["default_model"]
    
    chat = {
        "id": chat_id,
        "project": project_name,
        "title": title.strip() or "New chat",
        "model": str(selected_model),
        "effort": str(cfg["default_effort"]),
        "access_mode": str(cfg["default_access_mode"]),
        "enabled_tools": list(cfg["default_enabled_tools"]),
        "order_locked": False,
        "needs_debug": False,
        "codex_thread_id": "",
        "pi_session_id": "",
        "kiro_session_id": "",
        "summary": "",
        "created_at": now,
        "updated_at": now,
        "context_tokens": 0,
        "messages": [],
    }
    _save_chat(chat)
    _register_new_chat_in_order(project_name, chat_id)
    return chat


def _save_chat(chat: Dict[str, Any], merge_external_meta: bool = False, persist_index: bool = False) -> None:
    chat["updated_at"] = _now_iso()
    chat["context_tokens"] = _estimate_chat_tokens(chat)
    if chat.get("trashed"):
        path = _safe_trash_chat_path(chat["project"], chat["id"])
    elif chat.get("settled"):
        path = _safe_settled_chat_path(chat["project"], chat["id"])
    else:
        existing_path, bucket = _locate_chat_any(chat["project"], chat["id"])
        path = existing_path if bucket in ("settled", "trash") else _safe_chat_path(chat["project"], chat["id"])
    if not path:
        raise ValueError("Invalid chat id")
    path.parent.mkdir(parents=True, exist_ok=True)
    with _CHAT_LOCK:
        if merge_external_meta and path.is_file():
            existing = _read_json(path)
            if isinstance(existing, dict):
                for key in ("order_locked", "needs_debug", "settled", "settled_at", "trashed", "trashed_at"):
                    if key in existing:
                        chat[key] = existing[key]
                if existing.get("title") and existing.get("title") != "New chat":
                    chat["title"] = existing["title"]
        _atomic_write_json(path, chat, compact=True)
    _update_chat_index_entry(chat["project"], path, chat, persist=persist_index)


def _load_chat(project_name: str, chat_id: str) -> Optional[Dict[str, Any]]:
    path, bucket = _locate_chat_any(project_name, chat_id)
    if not path:
        return None
    data = _read_json(path)
    if isinstance(data, dict):
        if bucket == "settled":
            data["settled"] = True
        elif bucket == "trash":
            data["trashed"] = True
    return data if isinstance(data, dict) else None


# ---------------------------------------------------------------------------
# Workspace Files, Tools, Skills, Usage
# ---------------------------------------------------------------------------

def _list_project_files(project_path: str, query: str = "", limit: int = 120) -> List[Dict[str, Any]]:
    if not project_path or not os.path.isdir(project_path):
        return []
    root = Path(project_path)
    q = (query or "").strip().lower()
    results: List[Tuple[int, str, int]] = []
    scanned = 0
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")]
        for fname in filenames:
            scanned += 1
            if scanned > 12000:
                break
            full = Path(dirpath) / fname
            try:
                rel = full.relative_to(root).as_posix()
            except ValueError:
                continue
            rel_low = rel.lower()
            name_low = fname.lower()
            if q:
                if q == name_low:
                    score = 0
                elif name_low.startswith(q):
                    score = 1
                elif q in name_low:
                    score = 2
                elif q in rel_low:
                    score = 3
                else:
                    continue
            else:
                score = rel.count("/")
            try:
                size = full.stat().st_size
            except OSError:
                size = 0
            results.append((score, rel, size))
        if scanned > 12000:
            break
    results.sort(key=lambda item: (item[0], len(item[1]), item[1].lower()))
    return [{"path": r, "size": s} for _, r, s in results[:limit]]


def _resolve_safe_project_file(project_path: str, rel_path: str) -> Optional[Path]:
    if not project_path or not rel_path:
        return None
    root = Path(project_path).resolve()
    candidate = (root / rel_path.lstrip("/\\")).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def _build_file_attachment(path: Path, display_name: Optional[str] = None) -> Optional[Dict[str, Any]]:
    name = display_name or path.name
    ext = path.suffix.lower()
    try:
        size = path.stat().st_size
    except OSError:
        return None
    if ext in IMAGE_EXTENSIONS and size <= 12 * 1024 * 1024:
        mime = mimetypes.guess_type(str(path))[0] or "image/png"
        b64 = base64.b64encode(path.read_bytes()).decode("ascii")
        return {
            "type": "image",
            "name": name,
            "path": str(path),
            "mime": mime,
            "size": size,
            "data": b64,
        }
    if ext in TEXT_EXTENSIONS or size <= 150 * 1024:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
            if "\x00" in text[:1024]:
                return None
            if len(text) > 120_000:
                text = text[:120_000] + "\n...[truncated]..."
            return {
                "type": "text",
                "name": name,
                "path": str(path),
                "size": size,
                "content": text,
            }
        except Exception:
            return None
    return None


def _load_tools_catalog() -> List[Dict[str, Any]]:
    raw = _read_json(GEMINI_TOOLS_JSON, [])
    tool_to_cat: Dict[str, str] = {}
    tool_to_desc: Dict[str, str] = {}
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict) and item.get("name"):
                t_name = str(item["name"])
                tool_to_cat[t_name] = str(item.get("category") or "Other")
                tool_to_desc[t_name] = str(item.get("description") or "").strip()
    elif isinstance(raw, dict):
        categories = raw.get("categories", {})
        if isinstance(categories, dict):
            for cat_name, cat_tools in categories.items():
                if isinstance(cat_tools, list):
                    for t in cat_tools:
                        if isinstance(t, str):
                            tool_to_cat[t] = str(cat_name)
    out: List[Dict[str, Any]] = []
    loader = _DEPS.get("load_gemini_cli_tools")
    try:
        gcli = loader() if loader else None
        funcs = getattr(gcli, "FUNCTIONS", {}) if gcli else {}
        if funcs:
            for name, decl in funcs.items():
                out.append({
                    "name": name,
                    "description": str(decl.get("description") or tool_to_desc.get(name) or "").strip(),
                    "category": tool_to_cat.get(name, "Other"),
                    "mutating": name in MUTATING_OR_EXEC_TOOLS,
                    "read_only": name in READ_ONLY_SAFE_TOOLS,
                })
    except Exception:
        pass
    if not out:
        for name, cat in tool_to_cat.items():
            out.append({
                "name": name,
                "description": tool_to_desc.get(name, ""),
                "category": cat,
                "mutating": name in MUTATING_OR_EXEC_TOOLS,
                "read_only": name in READ_ONLY_SAFE_TOOLS,
            })
    out.sort(key=lambda t: (t["category"].lower(), t["name"].lower()))
    return out


def _slugify_agent_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").strip().lower()).strip("-")
    return slug[:48] or f"agent-{uuid.uuid4().hex[:6]}"


def _normalize_custom_agent(raw: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    name = str(raw.get("name") or "").strip()[:60]
    instructions = str(raw.get("instructions") or "").strip()
    if not name or not instructions:
        return None
    agent_id = _slugify_agent_id(str(raw.get("id") or name))
    description = str(raw.get("description") or "").strip()[:160]
    model = str(raw.get("model") or "").strip()
    effort = str(raw.get("effort") or "").strip().lower()
    if effort not in ("", "low", "medium", "high", "xhigh", "max"):
        effort = ""
    thread_mode = str(raw.get("thread_mode") or "current").strip().lower()
    if thread_mode not in ("current", "fork", "new"):
        thread_mode = "current"
    now = _now_iso()
    return {
        "id": agent_id,
        "name": name,
        "description": description,
        "instructions": instructions,
        "model": model,
        "effort": effort,
        "thread_mode": thread_mode,
        "created_at": str(raw.get("created_at") or now),
        "updated_at": str(raw.get("updated_at") or now),
    }


def _load_custom_agents() -> List[Dict[str, Any]]:
    with _AGENTS_LOCK:
        raw = _read_json(CUSTOM_AGENTS_FILE, [])
        items = raw.get("agents") if isinstance(raw, dict) else raw
        if not isinstance(items, list):
            return []
        out: List[Dict[str, Any]] = []
        seen = set()
        for entry in items:
            norm = _normalize_custom_agent(entry)
            if norm and norm["id"] not in seen:
                seen.add(norm["id"])
                out.append(norm)
        return out


def _save_custom_agents(agents: List[Dict[str, Any]]) -> None:
    with _AGENTS_LOCK:
        _atomic_write_json(CUSTOM_AGENTS_FILE, {"version": 1, "agents": agents})


def _resolve_agent_skill_blocks(referenced_agents: Any) -> Tuple[List[Dict[str, str]], List[str]]:
    if not isinstance(referenced_agents, list) or not referenced_agents:
        return [], []
    all_agents = _load_custom_agents()
    by_key: Dict[str, Dict[str, Any]] = {}
    for ag in all_agents:
        by_key[ag["id"].lower()] = ag
        by_key[ag["name"].lower()] = ag
    blocks: List[Dict[str, str]] = []
    names: List[str] = []
    seen = set()
    for raw_ref in referenced_agents[:4]:
        key = str(raw_ref or "").strip().lstrip("/@").lower()
        ag = by_key.get(key)
        if not ag or ag["id"] in seen:
            continue
        seen.add(ag["id"])
        names.append(ag["name"])
        desc_line = f"Role: {ag['description']}\n\n" if ag.get("description") else ""
        blocks.append({
            "name": f"Agent: {ag['name']}",
            "content": f"{desc_line}{ag['instructions']}",
        })
    return blocks, names


def _load_skills() -> List[Dict[str, Any]]:
    skills: List[Dict[str, Any]] = []
    if not GEMINI_SKILLS_DIR.is_dir():
        return skills
    for md in sorted(GEMINI_SKILLS_DIR.glob("*.md"), key=lambda p: p.stem.lower()):
        try:
            content = md.read_text(encoding="utf-8", errors="replace").strip()
        except Exception:
            continue
        first_line = ""
        for line in content.splitlines():
            clean = line.strip().lstrip("#").strip()
            if clean:
                first_line = clean[:110]
                break
        skills.append({
            "name": md.stem,
            "filename": md.name,
            "description": first_line or md.stem,
            "content": content,
        })
    return skills


def _load_usage_summary() -> Dict[str, Any]:
    raw = _read_json(GEMINI_ACCOUNT_USAGE, {})

    # Gemini_CLI's account_usage.json uses the Google AI Studio quota day,
    # which rolls over at midnight America/Los_Angeles (including DST).
    try:
        from zoneinfo import ZoneInfo

        today = dt.datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
    except Exception:
        # Windows normally ships tzdata. This fallback keeps the reader usable
        # on minimal Python installs while following current US DST boundaries.
        now_utc = dt.datetime.now(dt.timezone.utc)
        year = now_utc.year
        march_first = dt.date(year, 3, 1)
        march_first_sunday = 1 + ((6 - march_first.weekday()) % 7)
        dst_start = dt.datetime(year, 3, march_first_sunday + 7, 10, tzinfo=dt.timezone.utc)
        november_first = dt.date(year, 11, 1)
        november_first_sunday = 1 + ((6 - november_first.weekday()) % 7)
        dst_end = dt.datetime(year, 11, november_first_sunday, 9, tzinfo=dt.timezone.utc)
        pacific_offset = dt.timedelta(hours=-7 if dst_start <= now_utc < dst_end else -8)
        today = now_utc.astimezone(dt.timezone(pacific_offset)).date().isoformat()
    
    accounts: List[Dict[str, Any]] = []
    today_total = 0
    all_total = 0
    
    if isinstance(raw, dict):
        # Supports both {accounts: {...}} and flat {<account>: {...}} shapes
        source = raw.get("accounts") if isinstance(raw.get("accounts"), dict) else raw
        for acc_name, entry in source.items():
            if not isinstance(entry, dict) or acc_name in ("updated_at", "date", "meta"):
                continue
            day_data = entry.get("today") if isinstance(entry.get("today"), dict) else {}
            entry_date = str(entry.get("today_date") or day_data.get("date") or entry.get("date") or "")
            
            # Normalize entry_date to ISO date format (YYYY-MM-DD) if it contains time/timezone
            if entry_date:
                try:
                    # Handle ISO 8601 timestamps with 'Z' or fractional seconds
                    if 'T' in entry_date:
                        entry_date = entry_date.split('T')[0]
                    # Handle datetime strings with time components
                    elif ' ' in entry_date:
                        entry_date = entry_date.split(' ')[0]
                except Exception:
                    pass
            
            if isinstance(day_data.get("models"), dict):
                models_today = day_data["models"]
            elif isinstance(day_data.get("counts"), dict):
                models_today = day_data["counts"]
            else:
                models_today = {k: v for k, v in day_data.items() if isinstance(v, (int, float))}
            
            if entry_date and entry_date != today:
                acc_today = 0
                models_today = {}
            else:
                acc_today = sum(int(v) for v in models_today.values() if isinstance(v, (int, float)))
                if not acc_today and isinstance(day_data.get("total"), (int, float)):
                    acc_today = int(day_data["total"])
            overall = entry.get("overall") if isinstance(entry.get("overall"), dict) else (entry.get("models") if isinstance(entry.get("models"), dict) else {})
            acc_all = int(entry["total"]) if isinstance(entry.get("total"), (int, float)) else sum(int(v) for v in overall.values() if isinstance(v, (int, float)))
            today_total += acc_today
            all_total += acc_all
            accounts.append({
                "name": str(acc_name),
                "today": acc_today,
                "total": acc_all,
                "models_today": models_today,
            })
    cfg = _load_chat_config()
    return {
        "date": today,
        "today_total": today_total,
        "all_total": all_total,
        "daily_soft_cap": int(cfg.get("daily_request_soft_cap") or 200),
        "accounts": accounts,
    }


# ---------------------------------------------------------------------------
# Codex App-Server Harness (direct JSON-RPC over stdio, like T3 Code)
# ---------------------------------------------------------------------------

def _resolve_codex_command() -> List[str]:
    codex_exe = shutil.which("codex")
    if not codex_exe:
        raise FileNotFoundError("Codex CLI (`codex`) was not found on PATH.")
    if os.name == "nt" and codex_exe.lower().endswith((".cmd", ".bat")):
        return [
            os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c",
            f'"{codex_exe}" --no-daemon app-server --listen stdio://',
        ]
    return [codex_exe, "--no-daemon", "app-server", "--listen", "stdio://"]


def _resolve_pi_command() -> str:
    pi_exe = shutil.which("pi")
    if not pi_exe:
        raise FileNotFoundError("Pi CLI (`pi`) was not found on PATH.")
    return pi_exe


def _list_pi_models(force: bool = False) -> List[Dict[str, Any]]:
    """Read the available model catalog from the installed Pi CLI."""
    now = time.monotonic()
    with _PI_MODELS_LOCK:
        if not force and _PI_MODELS_CACHE["models"] and now - _PI_MODELS_CACHE["fetched_at"] < 120:
            return list(_PI_MODELS_CACHE["models"])
    try:
        completed = subprocess.run(
            [_resolve_pi_command(), "--list-models"],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=25, creationflags=_CREATE_NO_WINDOW,
        )
        if completed.returncode != 0:
            raise RuntimeError((completed.stderr or completed.stdout or "Pi model listing failed.").strip()[-1200:])
        rows: List[Dict[str, Any]] = []
        for line in completed.stdout.splitlines():
            cols = line.split()
            if len(cols) < 6 or cols[0].lower() == "provider" or not cols[1]:
                continue
            provider_id, model_id = cols[0], cols[1]
            supports_thinking = cols[4].lower() in {"yes", "true", "✓"}
            rows.append({
                "val": f"pi:{provider_id}/{model_id}",
                "raw_id": model_id,
                "provider_id": provider_id,
                "label": f"{model_id} · {provider_id}",
                "provider": "pi",
                "context": cols[2],
                "efforts": ["minimal", "low", "medium", "high", "xhigh", "max"] if supports_thinking else ["off"],
            })
        with _PI_MODELS_LOCK:
            _PI_MODELS_CACHE["fetched_at"] = time.monotonic()
            _PI_MODELS_CACHE["models"] = list(rows)
        return rows
    except Exception:
        with _PI_MODELS_LOCK:
            return list(_PI_MODELS_CACHE["models"])


def _resolve_kiro_command() -> str:
    kiro_exe = shutil.which("kiro-cli")
    if not kiro_exe:
        raise FileNotFoundError("Kiro CLI (`kiro-cli`) was not found on PATH.")
    return kiro_exe


def _list_kiro_models(force: bool = False) -> List[Dict[str, Any]]:
    """Read the available model catalog from `kiro-cli chat --list-models --format json`."""
    now = time.monotonic()
    with _KIRO_MODELS_LOCK:
        if not force and _KIRO_MODELS_CACHE["models"] and (now - _KIRO_MODELS_CACHE["fetched_at"] < 120):
            return list(_KIRO_MODELS_CACHE["models"])
    try:
        completed = subprocess.run(
            [_resolve_kiro_command(), "chat", "--list-models", "--format", "json"],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=20, creationflags=_CREATE_NO_WINDOW,
        )
        if completed.returncode != 0:
            raise RuntimeError((completed.stderr or completed.stdout or "Kiro model listing failed.").strip()[-1200:])
        payload = json.loads((completed.stdout or "").strip())
        raw_models = payload.get("models") if isinstance(payload, dict) else []
        default_id = str(payload.get("default_model") or "auto") if isinstance(payload, dict) else "auto"
        out: List[Dict[str, Any]] = []
        for m in raw_models or []:
            if not isinstance(m, dict):
                continue
            mid = str(m.get("model_id") or "").strip()
            if not mid:
                continue
            label = str(m.get("model_name") or mid).strip()
            effort_meta = _KIRO_MODEL_EFFORT.get(mid)
            ctx = m.get("context_window_tokens")
            rate = m.get("rate_multiplier")
            out.append({
                "val": f"kiro:{mid}",
                "raw_id": mid,
                "label": label,
                "provider": "kiro",
                "is_default": mid == default_id,
                "description": str(m.get("description") or ""),
                "context": f"{int(ctx)//1000}k" if isinstance(ctx, (int, float)) and ctx > 0 else "",
                "rate": rate,
                "efforts": list(effort_meta[0]) if effort_meta else [],
                "default_effort": effort_meta[1] if effort_meta else "",
            })
        if out:
            with _KIRO_MODELS_LOCK:
                _KIRO_MODELS_CACHE["fetched_at"] = time.monotonic()
                _KIRO_MODELS_CACHE["models"] = list(out)
        return out
    except Exception:
        with _KIRO_MODELS_LOCK:
            return list(_KIRO_MODELS_CACHE["models"])


def _ollama_base_url() -> str:
    cfg = _load_chat_config()
    raw = str(cfg.get("ollama_url") or os.environ.get("OLLAMA_HOST") or "http://127.0.0.1:11434").strip()
    if raw and not re.match(r"^https?://", raw, re.IGNORECASE):
        raw = f"http://{raw}"
    return raw.rstrip("/")


def _format_bytes_compact(num_bytes: Any) -> str:
    try:
        n = float(num_bytes or 0)
    except (TypeError, ValueError):
        return ""
    if n <= 0:
        return ""
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024.0 or unit == "TB":
            return f"{n:.1f} {unit}" if unit in ("GB", "TB") else f"{int(round(n))} {unit}"
        n /= 1024.0
    return ""


def _list_ollama_models(force: bool = False) -> List[Dict[str, Any]]:
    """Query locally installed models from Ollama's GET /api/tags endpoint."""
    base_url = _ollama_base_url()
    now = time.monotonic()
    with _OLLAMA_MODELS_LOCK:
        if not force and _OLLAMA_MODELS_CACHE["url"] == base_url:
            if _OLLAMA_MODELS_CACHE["models"] and (now - _OLLAMA_MODELS_CACHE["fetched_at"] < 15):
                return list(_OLLAMA_MODELS_CACHE["models"])
            if now < _OLLAMA_MODELS_CACHE.get("offline_until", 0.0):
                return []
    req_timeout = 0.8 if _is_ollama_local_url(base_url) else 2.5
    try:
        resp = requests.get(f"{base_url}/api/tags", timeout=req_timeout)
        if not resp.ok:
            return []
        payload = resp.json() or {}
        raw_models = payload.get("models") if isinstance(payload, dict) else []
        out: List[Dict[str, Any]] = []
        seen = set()
        for m in raw_models or []:
            if not isinstance(m, dict):
                continue
            mid = str(m.get("name") or m.get("model") or "").strip()
            if not mid or mid in seen:
                continue
            seen.add(mid)
            details = m.get("details") if isinstance(m.get("details"), dict) else {}
            out.append({
                "val": f"ollama:{mid}",
                "raw_id": mid,
                "label": mid,
                "provider": "ollama",
                "size": _format_bytes_compact(m.get("size")),
                "parameter_size": str(details.get("parameter_size") or ""),
                "family": str(details.get("family") or ""),
                "quantization": str(details.get("quantization_level") or ""),
                "efforts": ["off", "low", "medium", "high"],
            })
        out.sort(key=lambda item: item["raw_id"].lower())
        with _OLLAMA_MODELS_LOCK:
            _OLLAMA_MODELS_CACHE["fetched_at"] = time.monotonic()
            _OLLAMA_MODELS_CACHE["url"] = base_url
            _OLLAMA_MODELS_CACHE["models"] = list(out)
            _OLLAMA_MODELS_CACHE["offline_until"] = 0.0
        return out
    except Exception:
        with _OLLAMA_MODELS_LOCK:
            _OLLAMA_MODELS_CACHE["fetched_at"] = 0.0
            _OLLAMA_MODELS_CACHE["url"] = base_url
            _OLLAMA_MODELS_CACHE["models"] = []
            _OLLAMA_MODELS_CACHE["offline_until"] = time.monotonic() + 15.0
        return []


def _list_ollama_loaded_models() -> List[Dict[str, Any]]:
    """Query models currently loaded in memory/VRAM via Ollama's GET /api/ps."""
    base_url = _ollama_base_url()
    try:
        resp = requests.get(f"{base_url}/api/ps", timeout=2.0)
        if not resp.ok:
            return []
        payload = resp.json() or {}
        raw_models = payload.get("models") if isinstance(payload, dict) else []
        out: List[Dict[str, Any]] = []
        for m in raw_models or []:
            if not isinstance(m, dict):
                continue
            name = str(m.get("name") or m.get("model") or "").strip()
            if not name:
                continue
            out.append({
                "name": name,
                "val": f"ollama:{name}",
                "size": _format_bytes_compact(m.get("size")),
                "size_vram": _format_bytes_compact(m.get("size_vram")),
                "expires_at": str(m.get("expires_at") or ""),
            })
        return out
    except Exception:
        return []


def _unload_ollama_model(model_name: str) -> None:
    """Ask Ollama to immediately unload a model from memory/VRAM using keep_alive=0."""
    base_url = _ollama_base_url()
    resp = requests.post(
        f"{base_url}/api/chat",
        json={"model": model_name, "messages": [], "keep_alive": 0},
        timeout=15,
    )
    if not resp.ok:
        detail = resp.text[:400]
        try:
            detail = str((resp.json() or {}).get("error") or detail)
        except Exception:
            pass
        raise RuntimeError(f"Ollama HTTP {resp.status_code}: {detail}")


def _list_live_models() -> List[Dict[str, Any]]:
    """Return supported Gemini Live coding models (using gemini_live_config.json if present)."""
    catalog: List[Dict[str, Any]] = [
        {"val": "live:gemini-4-live", "raw_id": "gemini-4-live", "label": "Gemini 4 Live", "provider": "live", "efforts": ["off", "low", "medium", "high"]},

        {"val": "live:gemini-3.8-live", "raw_id": "gemini-3.8-live", "label": "Gemini 3.8 Live", "provider": "live", "efforts": ["off"]},
        {"val": "live:gemini-3.1-flash-live-preview", "raw_id": "gemini-3.1-flash-live-preview", "label": "Gemini 3.1 Flash Live", "provider": "live", "efforts": ["off"]},
    ]
    cfg = _read_json(_LIVE_CFG_PATH, {})
    custom = str((cfg or {}).get("model") or "").strip() if isinstance(cfg, dict) else ""
    if custom and custom.lower() != "gemini-live-1" and not any(m["raw_id"] == custom for m in catalog):
        catalog.insert(0, {
            "val": f"live:{custom}",
            "raw_id": custom,
            "label": custom,
            "provider": "live",
            "efforts": ["off", "low", "medium", "high"],
        })
    return catalog


def _ensure_live_bridge_running() -> None:
    """Verify the local Gemini Live Node bridge is up and exposes /live-turn."""
    try:
        r = requests.get(f"{_LIVE_BRIDGE_URL}/health", timeout=1.2)
        if r.ok:
            return
        if r.status_code == 404:
            raise RuntimeError(
                "An older Gemini Live bridge is still running on port 18766. "
                "Stop the old node.exe process and restart Terminal TUI."
            )
    except requests.exceptions.RequestException:
        pass

    with _LIVE_BRIDGE_LOCK:
        try:
            r = requests.get(f"{_LIVE_BRIDGE_URL}/health", timeout=1.0)
            if r.ok:
                return
            if r.status_code == 404:
                raise RuntimeError(
                    "An older Gemini Live bridge is still running on port 18766. "
                    "Stop the old node.exe process and restart Terminal TUI."
                )
        except requests.exceptions.RequestException:
            pass

        node_bin = shutil.which("node")
        bridge_path = BASE_DIR / "gemini_live_bridge.mjs"
        if not node_bin or not bridge_path.is_file():
            raise RuntimeError("Node.js or gemini_live_bridge.mjs is missing.")
        try:
            subprocess.Popen(
                [node_bin, str(bridge_path)],
                cwd=str(BASE_DIR),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=_CREATE_NO_WINDOW,
            )
        except OSError as exc:
            raise RuntimeError(f"Could not start Gemini Live bridge: {exc}") from exc

        for _ in range(20):
            time.sleep(0.25)
            try:
                r = requests.get(f"{_LIVE_BRIDGE_URL}/health", timeout=0.8)
                if r.ok:
                    return
            except requests.exceptions.RequestException:
                continue
        raise RuntimeError("Timed out starting Gemini Live bridge on port 18766.")


def _run_live_turn(
    *,
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model_id: str,
    effort: str,
    access_mode: str,
    cwd: str,
    sys_inst: str,
    history_messages: List[Dict[str, Any]],
    enabled_tools: List[str],
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    on_before_mutating_tool: Optional[Callable[[], None]] = None,
    text_only: bool = False,
) -> Generator[str, None, None]:
    """Stream one turn from a Gemini Live model via the local Live bridge with shared tool calls."""
    _ensure_live_bridge_running()

    load_gcli = _DEPS.get("load_gemini_cli_tools")
    target_cwd = Path(cwd) if (cwd and os.path.isdir(cwd)) else BASE_DIR

    decls: List[Dict[str, Any]] = []
    gcli_mod = None
    if enabled_tools:
        try:
            tools_list = _get_gemini_tool_decls(enabled_tools, access_mode)
            if tools_list and isinstance(tools_list[0], dict):
                decls = list(tools_list[0].get("functionDeclarations") or [])
            gcli_mod = load_gcli() if load_gcli else None
        except Exception as exc:
            yield status_event(f"Tools unavailable: {exc}")

    tavily_accounts: Dict[str, str] = {}
    if gcli_mod is not None and "search_tavily" in enabled_tools:
        try:
            get_password = _DEPS.get("resolve_gemini_proxy_password")
            password = get_password() if get_password else os.environ.get("GEMINI_ACCOUNTS_PASSWORD")
            stored = gcli_mod.load_api_accounts(password=password)
            raw_accounts = stored.get("tavily_accounts", {}) if isinstance(stored, dict) else {}
            if isinstance(raw_accounts, dict):
                tavily_accounts = {str(k): str(v) for k, v in raw_accounts.items() if v}
        except Exception as exc:
            yield status_event(f"Tavily accounts unavailable: {exc}")

    thinking_map = {"low": "LOW", "medium": "MEDIUM", "high": "HIGH", "xhigh": "HIGH", "max": "HIGH"}
    thinking_level = thinking_map.get((effort or "").lower(), "")

    text_only_block = (
        "\n\n=== CRITICAL OVERRIDE: STRICT TEXT-ONLY MODE ===\n"
        "- Audio playback is DISABLED. You are communicating purely as a text/data API.\n"
        "- DO NOT speak, narrate, greet, acknowledge, or use conversational/spoken-style sentences.\n"
        "- DO NOT write filler like 'Sure!', 'Here is...', 'Let me check...', or 'Got it'.\n"
        "- Output ONLY direct, compact, structured text: bullet lists, key-value pairs, valid Markdown tables, or code blocks.\n"
        "- Write immediately to the point with maximum density and zero small talk."
        if text_only
        else ""
    )
    live_sys_inst = "\n\n".join([
        sys_inst,
        (
            "LIVE CODING RULES:\n"
            "- Always inspect, search, edit files, and run commands using your declared function tools.\n"
            "- For code discovery, prefer search_file and list_directory. Use read_file_lines for relevant sections; read_file only when the full file is needed.\n"
            "- For current or time-sensitive web questions, call search_tavily first when available, then cite the URLs returned by the tool.\n"
            "- Never read raw file contents, long code blocks, JSON, or diffs aloud; keep replies concise and summarize what you read, changed, or verified.\n"
            "- Whenever writing Markdown tables, ALWAYS put a pipe `|` between every separator cell on the second row matching the header column count (e.g. `| :--- | :--- |`, never `| :--- --- |`).\n"
            "- Whenever writing mathematics, equations, expressions, variables, or numeric sequences, format them in LaTeX/KaTeX ($...$ for inline, $$...$$ for display equations) rather than spelling them out in words."
            + text_only_block
        ),
    ]).strip()

    turns = _messages_to_gemini_contents(history_messages[-24:])
    if text_only and turns:
        # Seed a clean in-memory user/model handshake right before the latest turn
        # so Gemini Live reliably stays in fast pure-data/text mode without
        # cluttering the visible conversation history.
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
            parts = last_turn.setdefault("parts", [])
            parts.append({
                "text": "\n\n(Remember: don't talk, pure text/code/table/data format only.)"
            })
    turn_id = f"lt_{uuid.uuid4().hex[:12]}"
    done_flag = threading.Event()

    def _cancel_watcher() -> None:
        while not done_flag.wait(0.25):
            if cancel_event.is_set():
                try:
                    requests.post(f"{_LIVE_BRIDGE_URL}/live-turn-stop", json={"turn_id": turn_id}, timeout=2.0)
                except Exception:
                    pass
                break

    threading.Thread(target=_cancel_watcher, daemon=True).start()

    def _append_msg_text(text: str) -> None:
        if not text:
            return
        segs = assistant_msg.setdefault("segments", [])
        if segs and segs[-1].get("type") == "text":
            segs[-1]["text"] = segs[-1].get("text", "") + text
        else:
            segs.append({"type": "text", "text": text})

    def _append_msg_tool(tc_id: str) -> None:
        segs = assistant_msg.setdefault("segments", [])
        if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
            segs.append({"type": "tool", "id": tc_id})

    payload = {
        "turn_id": turn_id,
        "model": model_id,
        "system_instruction": live_sys_inst,
        "turns": turns,
        "function_declarations": decls,
        "thinking_level": thinking_level,
        "text_only": bool(text_only),
    }

    try:
        with requests.post(f"{_LIVE_BRIDGE_URL}/live-turn", json=payload, stream=True, timeout=(10, 600)) as resp:
            if resp.status_code != 200:
                raise RuntimeError(f"Live bridge HTTP {resp.status_code}: {resp.text[:400]}")
            for raw_line in resp.iter_lines(decode_unicode=True):
                if cancel_event.is_set():
                    break
                if not raw_line:
                    continue
                try:
                    ev = json.loads(raw_line)
                except json.JSONDecodeError:
                    continue

                etype = str(ev.get("type") or "")
                if etype == "status":
                    yield status_event(str(ev.get("text") or "Running…"))
                elif etype == "token":
                    txt = str(ev.get("text") or "")
                    if txt:
                        assistant_msg["content"] += txt
                        assistant_msg["status_text"] = ""
                        _append_msg_text(txt)
                        checkpoint()
                        yield _sse("token", {"text": txt})
                elif etype == "audio":
                    if ev.get("data"):
                        yield _sse("audio", {"data": ev["data"]})
                elif etype == "interrupted":
                    yield _sse("interrupted", {})
                elif etype == "tool_calls":
                    calls = ev.get("calls") if isinstance(ev.get("calls"), list) else []
                    batch_id = str(ev.get("batch_id") or "")
                    function_responses: List[Dict[str, Any]] = []
                    for fc in calls:
                        if cancel_event.is_set():
                            break
                        t_name = str(fc.get("name") or "")
                        t_args = fc.get("args") if isinstance(fc.get("args"), dict) else {}
                        tc_id = str(fc.get("id") or f"tc_{uuid.uuid4().hex[:8]}")
                        tc_record: Dict[str, Any] = {
                            "id": tc_id,
                            "name": t_name,
                            "args": t_args,
                            "status": "running",
                            "result": "",
                        }
                        assistant_msg["tool_calls"].append(tc_record)
                        _append_msg_tool(tc_id)
                        checkpoint(force=True)

                        if access_mode == "read" and t_name in MUTATING_OR_EXEC_TOOLS:
                            tc_record["status"] = "denied"
                            tc_record["result"] = f"Blocked in Read-only mode: {t_name}"
                            checkpoint(force=True)
                            yield _sse("tool_result", tc_record)
                            function_responses.append({"id": fc.get("id"), "name": t_name, "response": {"result": tc_record["result"]}})
                            continue

                        if access_mode == "ask" and t_name in MUTATING_OR_EXEC_TOOLS and not run_state["allow_all"]:
                            approval_id = f"ap_{uuid.uuid4().hex[:8]}"
                            ev_wait = threading.Event()
                            with _ACTIVE_RUNS_LOCK:
                                run_state["approvals"][approval_id] = {"event": ev_wait, "decision": "deny"}
                            tc_record["status"] = "waiting_approval"
                            tc_record["approval_id"] = approval_id
                            checkpoint(force=True)
                            yield _sse("approval_required", {
                                "run_id": run_id,
                                "approval_id": approval_id,
                                "tool_call": tc_record,
                            })
                            ev_wait.wait(timeout=300)
                            with _ACTIVE_RUNS_LOCK:
                                entry = run_state["approvals"].pop(approval_id, {"decision": "deny"})
                            if entry.get("decision") != "allow" or cancel_event.is_set():
                                tc_record["status"] = "denied"
                                tc_record["result"] = "Denied by user."
                                yield _sse("tool_result", tc_record)
                                function_responses.append({"id": fc.get("id"), "name": t_name, "response": {"result": tc_record["result"]}})
                                continue
                            tc_record["status"] = "running"

                        _mark_tool_start(tc_record)
                        yield _sse("tool_start", tc_record)
                        checkpoint(force=True)

                        if on_before_mutating_tool and t_name in MUTATING_OR_EXEC_TOOLS:
                            on_before_mutating_tool()

                        try:
                            if gcli_mod is None and load_gcli:
                                gcli_mod = load_gcli()
                            result_str = str(gcli_mod.execute_tool(
                                t_name, dict(t_args), cwd=target_cwd,
                                tavily_accounts=tavily_accounts,
                            ))
                            tc_record["status"] = "done"
                            tc_record["result"] = result_str[:24000]
                        except Exception as exc:
                            result_str = f"Error executing {t_name}: {exc}"
                            tc_record["status"] = "error"
                            tc_record["result"] = result_str
                        _mark_tool_end(tc_record)

                        checkpoint(force=True)
                        yield _sse("tool_result", tc_record)
                        function_responses.append({"id": fc.get("id"), "name": t_name, "response": {"result": result_str[:16000]}})

                    if not cancel_event.is_set() and batch_id:
                        r_tool = requests.post(
                            f"{_LIVE_BRIDGE_URL}/live-tool-result",
                            json={"turn_id": turn_id, "batch_id": batch_id, "function_responses": function_responses},
                            timeout=10.0,
                        )
                        if not r_tool.ok:
                            raise RuntimeError(f"Live bridge rejected tool response ({r_tool.status_code})")
                        if assistant_msg["content"] and not assistant_msg["content"].endswith("\n"):
                            assistant_msg["content"] += "\n\n"
                            _append_msg_text("\n\n")
                            yield _sse("token", {"text": "\n\n"})
                elif etype == "error":
                    raise RuntimeError(str(ev.get("message") or "Gemini Live error"))
                elif etype == "done":
                    break
    finally:
        done_flag.set()


def _is_ollama_local_url(base_url: str) -> bool:
    from urllib.parse import urlparse
    try:
        host = (urlparse(base_url).hostname or "").strip().lower()
    except Exception:
        return False
    return host in {"127.0.0.1", "localhost", "::1"}


def _is_ollama_running(force: bool = False) -> bool:
    base_url = _ollama_base_url()
    now = time.monotonic()
    with _OLLAMA_MODELS_LOCK:
        if not force and _OLLAMA_MODELS_CACHE["url"] == base_url and now < _OLLAMA_MODELS_CACHE.get("offline_until", 0.0):
            return False
    req_timeout = 0.7 if _is_ollama_local_url(base_url) else 1.2
    try:
        resp = requests.get(f"{base_url}/api/version", timeout=req_timeout)
        if resp.ok:
            with _OLLAMA_MODELS_LOCK:
                _OLLAMA_MODELS_CACHE["offline_until"] = 0.0
            return True
        return False
    except Exception:
        with _OLLAMA_MODELS_LOCK:
            _OLLAMA_MODELS_CACHE["url"] = base_url
            _OLLAMA_MODELS_CACHE["offline_until"] = time.monotonic() + 15.0
        return False


def _find_ollama_executables() -> Dict[str, Optional[str]]:
    cli_path = shutil.which("ollama")
    app_path: Optional[str] = None
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
        if not cli_path:
            cand_cli = os.path.join(local_app, "Programs", "Ollama", "ollama.exe")
            if os.path.isfile(cand_cli):
                cli_path = cand_cli
        app_candidates = [os.path.join(local_app, "Programs", "Ollama", "ollama app.exe")]
        if cli_path:
            app_candidates.insert(0, os.path.join(os.path.dirname(cli_path), "ollama app.exe"))
        for cand in app_candidates:
            if cand and os.path.isfile(cand):
                app_path = cand
                break
    return {"cli": cli_path, "app": app_path}


def _schema_to_json_schema(schema: Any) -> Any:
    """Convert Gemini uppercase schema types (OBJECT/STRING/...) to standard JSON Schema."""
    if isinstance(schema, dict):
        out: Dict[str, Any] = {}
        for k, v in schema.items():
            if k == "type" and isinstance(v, str):
                out[k] = v.lower()
            else:
                out[k] = _schema_to_json_schema(v)
        return out
    if isinstance(schema, list):
        return [_schema_to_json_schema(item) for item in schema]
    return schema


def _get_ollama_tools(enabled_tools: List[str], access_mode: str) -> List[Dict[str, Any]]:
    """Build OpenAI/Ollama tool definitions from Gemini_CLI.FUNCTIONS."""
    loader = _DEPS.get("load_gemini_cli_tools")
    if not loader or not enabled_tools:
        return []
    gcli = loader()
    enabled_set = set(enabled_tools)
    tools: List[Dict[str, Any]] = []
    for name, decl in getattr(gcli, "FUNCTIONS", {}).items():
        if name not in enabled_set:
            continue
        if access_mode == "read" and name in MUTATING_OR_EXEC_TOOLS:
            continue
        tools.append({
            "type": "function",
            "function": {
                "name": str(decl.get("name") or name),
                "description": str(decl.get("description") or ""),
                "parameters": _schema_to_json_schema(
                    decl.get("parameters") or {"type": "OBJECT", "properties": {}}
                ),
            },
        })
    return tools


def _load_image_b64_from_att(att: Dict[str, Any]) -> str:
    data = str(att.get("data") or "").strip()
    if data:
        if data.startswith("data:") and "," in data:
            return data.split(",", 1)[1].strip()
        return data
    path = str(att.get("path") or "").strip()
    if path and os.path.isfile(path):
        try:
            return base64.b64encode(Path(path).read_bytes()).decode("ascii")
        except OSError:
            return ""
    return ""


def _messages_to_ollama_messages(messages: List[Dict[str, Any]], sys_inst: str) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    if sys_inst:
        out.append({"role": "system", "content": sys_inst})
    for msg in messages:
        role = msg.get("role")
        if role == "user":
            text_chunks: List[str] = []
            images: List[str] = []
            atts = msg.get("attachments") or []
            segs = msg.get("segments") or []
            has_inline_imgs = bool(segs and any(isinstance(s, dict) and s.get("type") == "image" for s in segs))
            if has_inline_imgs:
                for att in atts:
                    if isinstance(att, dict) and att.get("type") == "text" and att.get("content"):
                        text_chunks.append(f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```")
                inline_parts: List[str] = []
                used_idxs = set()
                for seg in segs:
                    if not isinstance(seg, dict):
                        continue
                    if seg.get("type") == "text":
                        t = str(seg.get("text") or "")
                        if t:
                            inline_parts.append(t)
                    elif seg.get("type") == "image":
                        idx = seg.get("index")
                        if isinstance(idx, int) and 0 <= idx < len(atts):
                            used_idxs.add(idx)
                            b64 = _load_image_b64_from_att(atts[idx])
                            if b64:
                                images.append(b64)
                                inline_parts.append(f"[Image {len(images)}]")
                for idx, att in enumerate(atts):
                    if idx in used_idxs or not isinstance(att, dict) or att.get("type") != "image":
                        continue
                    b64 = _load_image_b64_from_att(att)
                    if b64:
                        images.append(b64)
                        inline_parts.append(f"[Image {len(images)}]")
                combined_inline = "".join(inline_parts).strip()
                if combined_inline:
                    text_chunks.append(combined_inline)
            else:
                for att in atts:
                    if not isinstance(att, dict):
                        continue
                    if att.get("type") == "text" and att.get("content"):
                        text_chunks.append(f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```")
                    elif att.get("type") == "image":
                        b64 = _load_image_b64_from_att(att)
                        if b64:
                            images.append(b64)
                body = str(msg.get("content") or "")
                if body:
                    text_chunks.append(body)
            content = "\n\n".join(text_chunks).strip()
            if content or images:
                entry: Dict[str, Any] = {"role": "user", "content": content}
                if images:
                    entry["images"] = images
                out.append(entry)
        elif role == "assistant":
            text_chunks = []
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
                out.append({"role": "assistant", "content": full_text})
    return out


def _call_ollama_generate(model_id: str, prompt: str, system_instruction: str = "", timeout: int = 120) -> str:
    """One-shot non-streaming Ollama /api/chat call for titles and summaries."""
    base_url = _ollama_base_url()
    msgs: List[Dict[str, str]] = []
    if system_instruction:
        msgs.append({"role": "system", "content": system_instruction})
    msgs.append({"role": "user", "content": prompt})
    resp = requests.post(
        f"{base_url}/api/chat",
        json={"model": model_id, "messages": msgs, "stream": False, "options": {"temperature": 0.3}},
        timeout=timeout,
    )
    if not resp.ok:
        detail = resp.text[:400]
        try:
            detail = str((resp.json() or {}).get("error") or detail)
        except Exception:
            pass
        raise RuntimeError(f"Ollama HTTP {resp.status_code}: {detail}")
    data = resp.json() or {}
    return str(((data.get("message") or {}).get("content")) or "").strip()


def _run_ollama_turn(
    *,
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model_id: str,
    access_mode: str,
    cwd: str,
    sys_inst: str,
    history_messages: List[Dict[str, Any]],
    enabled_tools: List[str],
    max_tool_loops: int,
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    on_before_mutating_tool: Optional[Callable[[], None]] = None,
) -> Generator[str, None, None]:
    """Stream one turn from a local Ollama server with optional shared tool execution."""
    base_url = _ollama_base_url()
    messages = _messages_to_ollama_messages(history_messages, sys_inst)
    load_gcli = _DEPS.get("load_gemini_cli_tools")
    target_cwd = Path(cwd) if (cwd and os.path.isdir(cwd)) else BASE_DIR

    ollama_tools: List[Dict[str, Any]] = []
    gcli_mod = None
    if enabled_tools:
        try:
            ollama_tools = _get_ollama_tools(enabled_tools, access_mode)
            gcli_mod = load_gcli() if load_gcli else None
        except Exception as exc:
            yield status_event(f"Tools unavailable: {exc}")

    def _append_msg_text(text: str) -> None:
        if not text:
            return
        segs = assistant_msg.setdefault("segments", [])
        if segs and segs[-1].get("type") == "text":
            segs[-1]["text"] = segs[-1].get("text", "") + text
        else:
            segs.append({"type": "text", "text": text})

    def _append_msg_tool(tc_id: str) -> None:
        segs = assistant_msg.setdefault("segments", [])
        if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
            segs.append({"type": "tool", "id": tc_id})

    tools_disabled_for_model = False
    for loop_idx in range(max_tool_loops):
        if cancel_event.is_set():
            break

        active_tools = [] if tools_disabled_for_model else ollama_tools
        yield status_event(f"Thinking with {model_id}…" if loop_idx == 0 else "Continuing with tool results…")

        turn_text = ""
        raw_tool_calls: List[Dict[str, Any]] = []
        last_think_emit = 0.0
        retry_without_tools = False

        payload: Dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "stream": True,
            "options": {"temperature": 0.4},
        }
        if active_tools:
            payload["tools"] = active_tools

        try:
            with requests.post(f"{base_url}/api/chat", json=payload, stream=True, timeout=(10, 600)) as resp:
                if resp.status_code != 200:
                    err_text = resp.text[:600]
                    try:
                        err_text = str((resp.json() or {}).get("error") or err_text)
                    except Exception:
                        pass
                    if (
                        resp.status_code == 400
                        and active_tools
                        and ("does not support tools" in err_text.lower() or "tools are not supported" in err_text.lower())
                    ):
                        tools_disabled_for_model = True
                        retry_without_tools = True
                    else:
                        raise RuntimeError(f"Ollama HTTP {resp.status_code}: {err_text}")
                else:
                    for raw_line in resp.iter_lines(decode_unicode=True):
                        if cancel_event.is_set():
                            break
                        if not raw_line:
                            continue
                        try:
                            chunk = json.loads(raw_line)
                        except json.JSONDecodeError:
                            continue
                        if chunk.get("error"):
                            raise RuntimeError(str(chunk["error"]))
                        msg = chunk.get("message") if isinstance(chunk.get("message"), dict) else {}
                        thinking = str(msg.get("thinking") or "").strip()
                        if thinking:
                            now = time.monotonic()
                            if now - last_think_emit >= 1.2:
                                last_think_emit = now
                                preview = thinking.replace("\n", " ")[-90:]
                                assistant_msg["status_text"] = f"Thinking: {preview}"
                                run_state["status_text"] = assistant_msg["status_text"]
                                yield _sse("status", {"text": assistant_msg["status_text"]})
                        content_delta = str(msg.get("content") or "")
                        if content_delta:
                            turn_text += content_delta
                            assistant_msg["content"] += content_delta
                            assistant_msg["status_text"] = ""
                            _append_msg_text(content_delta)
                            checkpoint()
                            yield _sse("token", {"text": content_delta})
                        tcs = msg.get("tool_calls")
                        if isinstance(tcs, list) and tcs:
                            raw_tool_calls.extend(tcs)
                        if chunk.get("done"):
                            break
        except requests.exceptions.ConnectionError as exc:
            raise RuntimeError(f"Could not connect to Ollama at {base_url}. Make sure Ollama is running.") from exc

        if retry_without_tools:
            yield status_event(f"{model_id} does not support tools — continuing in chat mode…")
            continue

        if cancel_event.is_set() or not raw_tool_calls:
            break

        messages.append({
            "role": "assistant",
            "content": turn_text,
            "tool_calls": raw_tool_calls,
        })

        for tc in raw_tool_calls:
            if cancel_event.is_set():
                break
            fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
            t_name = str(fn.get("name") or "").strip()
            raw_args = fn.get("arguments")
            if isinstance(raw_args, str):
                try:
                    t_args = json.loads(raw_args) if raw_args.strip() else {}
                except json.JSONDecodeError:
                    t_args = {}
            elif isinstance(raw_args, dict):
                t_args = dict(raw_args)
            else:
                t_args = {}
            if not t_name:
                continue

            tc_id = f"tc_{uuid.uuid4().hex[:8]}"
            tc_record: Dict[str, Any] = {
                "id": tc_id,
                "name": t_name,
                "args": t_args,
                "status": "running",
                "result": "",
            }
            assistant_msg["tool_calls"].append(tc_record)
            _append_msg_tool(tc_id)
            checkpoint(force=True)

            if access_mode == "read" and t_name in MUTATING_OR_EXEC_TOOLS:
                tc_record["status"] = "denied"
                tc_record["result"] = f"Blocked in Read-only mode: {t_name}"
                checkpoint(force=True)
                yield _sse("tool_result", tc_record)
                messages.append({"role": "tool", "tool_name": t_name, "content": tc_record["result"]})
                continue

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
                if entry.get("decision") != "allow" or cancel_event.is_set():
                    tc_record["status"] = "denied"
                    tc_record["result"] = "Denied by user."
                    yield _sse("tool_result", tc_record)
                    messages.append({"role": "tool", "tool_name": t_name, "content": tc_record["result"]})
                    continue
                tc_record["status"] = "running"

            _mark_tool_start(tc_record)
            yield _sse("tool_start", tc_record)
            checkpoint(force=True)

            if on_before_mutating_tool and t_name in MUTATING_OR_EXEC_TOOLS:
                on_before_mutating_tool()

            try:
                if gcli_mod is None and load_gcli:
                    gcli_mod = load_gcli()
                result_str = str(gcli_mod.execute_tool(t_name, dict(t_args), cwd=target_cwd))
                tc_record["status"] = "done"
                tc_record["result"] = result_str[:24000]
            except Exception as exc:
                result_str = f"Error executing {t_name}: {exc}"
                tc_record["status"] = "error"
                tc_record["result"] = result_str
            _mark_tool_end(tc_record)

            checkpoint(force=True)
            yield _sse("tool_result", tc_record)
            messages.append({"role": "tool", "tool_name": t_name, "content": result_str[:16000]})

        if turn_text and not assistant_msg["content"].endswith("\n"):
            assistant_msg["content"] += "\n\n"
            _append_msg_text("\n\n")
            yield _sse("token", {"text": "\n\n"})


def _resolve_codex_home(account_id: str = "") -> Optional[str]:
    if account_id:
        fn = _DEPS.get("codex_home_for_account_id")
        if fn:
            home = fn(account_id)
            if home:
                return str(home)
    # Respect ~/.terminal_tui/codex_profile.ps1 if it specifies CODEX_HOME
    ps1 = Path.home() / ".terminal_tui" / "codex_profile.ps1"
    if ps1.is_file():
        try:
            text = ps1.read_text(encoding="utf-8", errors="ignore")
            m = re.search(r"\$env:CODEX_HOME\s*=\s*['\"]([^'\"]+)['\"]", text)
            if m and os.path.isdir(m.group(1)):
                return m.group(1)
        except Exception:
            pass
    env_home = os.environ.get("CODEX_HOME")
    if env_home and os.path.isdir(env_home):
        return env_home
    return None


def _resolve_kiro_home(account_id: str = "") -> Optional[str]:
    if account_id:
        fn = _DEPS.get("kiro_home_for_account_id")
        if fn:
            home = fn(account_id)
            if home:
                return str(home)
    env_home = os.environ.get("KIRO_HOME")
    if env_home and os.path.isdir(env_home):
        return env_home
    return None


def _is_quota_rate_limit_error(err_text: str) -> bool:
    low = str(err_text or "").lower()
    if not low:
        return False
    return any(tok in low for tok in (
        "usage_limit_reached",
        "usage limit",
        "rate limit",
        "rate_limit",
        "too many requests",
        "429",
        "quota exceeded",
        "exceeded your current quota",
        "insufficient_quota",
        "limit_reached",
        "hit your limit",
        "weekly limit",
        "5-hour limit",
        "out of credits",
    ))


def _codex_profiles_list() -> List[Dict[str, str]]:
    profiles: List[Dict[str, str]] = []
    default_enabled_fn = _DEPS.get("ai_usage_default_cli_enabled")
    default_enabled = bool(default_enabled_fn("codex")) if default_enabled_fn else True
    profile_home = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    default_home = os.path.abspath(os.environ.get("CODEX_HOME") or os.path.join(profile_home, ".codex"))
    seen_homes = set()
    if default_enabled and os.path.isdir(default_home):
        seen_homes.add(os.path.normcase(os.path.realpath(default_home)))
        profiles.append({"id": "", "name": "Default", "home": default_home})
    accounts_fn = _DEPS.get("codex_usage_accounts")
    if accounts_fn:
        for acc in accounts_fn():
            home = os.path.abspath(os.path.expandvars(os.path.expanduser(str(acc.get("codexHome") or ""))))
            norm = os.path.normcase(os.path.realpath(home))
            if not os.path.isdir(home) or norm in seen_homes:
                continue
            seen_homes.add(norm)
            profiles.append({"id": str(acc["id"]), "name": str(acc["name"]), "home": home})
    return profiles


def _kiro_profiles_list() -> List[Dict[str, str]]:
    profiles: List[Dict[str, str]] = []
    default_enabled_fn = _DEPS.get("ai_usage_default_cli_enabled")
    default_enabled = bool(default_enabled_fn("kiro")) if default_enabled_fn else True
    profile_home = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    default_home = os.path.abspath(os.environ.get("KIRO_HOME") or os.path.join(profile_home, ".kiro"))
    seen_homes = set()
    if default_enabled:
        seen_homes.add(os.path.normcase(os.path.realpath(default_home)))
        profiles.append({"id": "", "name": "Default", "home": default_home})
    accounts_fn = _DEPS.get("kiro_usage_accounts")
    if accounts_fn:
        for acc in accounts_fn():
            home = os.path.abspath(os.path.expandvars(os.path.expanduser(str(acc.get("kiroHome") or ""))))
            norm = os.path.normcase(os.path.realpath(home))
            if not os.path.isdir(home) or norm in seen_homes:
                continue
            seen_homes.add(norm)
            profiles.append({"id": str(acc["id"]), "name": str(acc["name"]), "home": home})
    return profiles


def _resolve_active_codex_account_id(explicit_id: Optional[str] = None) -> str:
    profiles = _codex_profiles_list()
    valid_ids = {p["id"] for p in profiles}
    if explicit_id and explicit_id in valid_ids:
        return explicit_id
    cfg = _load_chat_config()
    configured = str(cfg.get("active_codex_account_id") if cfg.get("active_codex_account_id") is not None else "__auto__")
    if configured != "__auto__" and configured in valid_ids:
        return configured
    # Auto-detect from ~/.terminal_tui/codex_profile.ps1 or CODEX_HOME
    cur_home = _resolve_codex_home("")
    if cur_home:
        cur_norm = os.path.normcase(os.path.realpath(os.path.abspath(cur_home)))
        for p in profiles:
            if os.path.normcase(os.path.realpath(p["home"])) == cur_norm:
                return p["id"]
    if "" in valid_ids:
        return ""
    return profiles[0]["id"] if profiles else ""


def _resolve_active_kiro_account_id(explicit_id: Optional[str] = None) -> str:
    profiles = _kiro_profiles_list()
    valid_ids = {p["id"] for p in profiles}
    if explicit_id and explicit_id in valid_ids:
        return explicit_id
    cfg = _load_chat_config()
    configured = str(cfg.get("active_kiro_account_id") if cfg.get("active_kiro_account_id") is not None else "__auto__")
    if configured != "__auto__" and configured in valid_ids:
        return configured
    if "" in valid_ids:
        return ""
    return profiles[0]["id"] if profiles else ""


def _codex_account_label(account_id: str) -> str:
    for p in _codex_profiles_list():
        if p["id"] == account_id:
            return p["name"]
    return "Default" if not account_id else account_id[:8]


def _kiro_account_label(account_id: str) -> str:
    for p in _kiro_profiles_list():
        if p["id"] == account_id:
            return p["name"]
    return "Default" if not account_id else account_id[:8]


def _kiro_acp_session_transcript_count(kiro_home: Optional[str], session_id: str) -> Optional[int]:
    """Return message line count if a Kiro session transcript file is found on disk, else None."""
    if not session_id:
        return None
    profile_home = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    base_dir = Path(kiro_home or os.environ.get("KIRO_HOME") or os.path.join(profile_home, ".kiro")) / "sessions"
    if not base_dir.is_dir():
        return None
    try:
        candidates: List[Path] = [
            base_dir / "cli" / f"{session_id}.jsonl",
            base_dir / session_id / "messages.jsonl",
        ]
        for sub in base_dir.iterdir():
            if sub.is_dir():
                cand = sub / session_id / "messages.jsonl"
                if cand.is_file():
                    candidates.insert(0, cand)
                    break
        for cand in candidates:
            if cand.is_file():
                text = cand.read_text(encoding="utf-8", errors="replace")
                return sum(1 for ln in text.splitlines() if ln.strip())
    except OSError:
        pass
    return None


def _build_reseed_context_block(
    chat: Dict[str, Any],
    max_msgs: int = 18,
    max_chars: int = 24000,
) -> Tuple[str, int]:
    """Build a compact, tool-aware context briefing for a restarted/new provider session."""
    sections: List[str] = []
    if chat.get("summary"):
        sections.append(f"Conversation summary so far:\n{str(chat['summary']).strip()[:6000]}")

    msgs = (chat.get("messages") or [])[:-2]
    recent = msgs[-max_msgs:] if max_msgs > 0 else msgs
    turn_blocks: List[str] = []
    included_count = 0

    for pm in recent:
        if not isinstance(pm, dict):
            continue
        role_lbl = "User" if pm.get("role") == "user" else "Assistant"
        parts: List[str] = []
        atts = pm.get("attachments") or []
        if atts and pm.get("role") == "user":
            att_names = [str(a.get("name") or a.get("title") or a.get("type") or "file") for a in atts if isinstance(a, dict)]
            if att_names:
                parts.append(f"[Attachments: {', '.join(att_names[:6])}]")
        tcs = pm.get("tool_calls") or []
        if tcs and pm.get("role") == "assistant":
            tc_lines: List[str] = []
            for tc in tcs[-8:]:
                if not isinstance(tc, dict):
                    continue
                tname = str(tc.get("name") or "tool")
                tstatus = str(tc.get("status") or "done")
                targs = json.dumps(tc.get("args") or {}, ensure_ascii=False)
                if len(targs) > 160:
                    targs = targs[:157] + "..."
                tc_lines.append(f"- {tname}({targs}) -> {tstatus}")
            if tc_lines:
                parts.append("Tools run:\n" + "\n".join(tc_lines))
        body = str(pm.get("content") or "").strip()
        if body:
            parts.append(body[:3500] + ("\n...[truncated]" if len(body) > 3500 else ""))
        elif pm.get("stopped") or pm.get("interrupted") or pm.get("error"):
            parts.append(f"[{pm.get('error') or 'Turn was interrupted before finishing'}]")
        if parts:
            turn_blocks.append(f"{role_lbl}:\n" + "\n".join(parts))
            included_count += 1

    if not sections and not turn_blocks:
        return "", 0

    if turn_blocks:
        # Keep the newest turns if total size exceeds max_chars
        kept: List[str] = []
        used = sum(len(s) for s in sections)
        for blk in reversed(turn_blocks):
            if kept and used + len(blk) + 8 > max_chars:
                break
            kept.append(blk)
            used += len(blk) + 8
        kept.reverse()
        sections.append("Recent conversation history (in chronological order):\n\n" + "\n\n---\n\n".join(kept))

    return "\n\n".join(sections), included_count


def _extract_codex_quota_metrics(data: Dict[str, Any]) -> Dict[str, Any]:
    windows = data.get("windows") if isinstance(data.get("windows"), list) else []
    available = bool(data.get("available")) and bool(windows)
    lefts: List[float] = []
    primary_left: Optional[float] = None
    weekly_left: Optional[float] = None
    limit_reached = False
    for w in windows:
        if not isinstance(w, dict):
            continue
        if w.get("limitReached"):
            limit_reached = True
        lp = w.get("leftPercent")
        if not isinstance(lp, (int, float)):
            up = w.get("usedPercent")
            if isinstance(up, (int, float)):
                lp = max(0.0, min(100.0, 100.0 - float(up)))
        if isinstance(lp, (int, float)):
            val = round(max(0.0, min(100.0, float(lp))), 1)
            lefts.append(val)
            lbl = str(w.get("label") or "").lower()
            dur = w.get("windowDurationMins")
            if primary_left is None and ("5-hour" in lbl or (isinstance(dur, (int, float)) and dur <= 360)):
                primary_left = val
            elif weekly_left is None and ("week" in lbl or (isinstance(dur, (int, float)) and dur >= 24 * 60)):
                weekly_left = val
    if primary_left is None and lefts:
        primary_left = lefts[0]
    min_left = 0.0 if limit_reached else (min(lefts) if lefts else None)
    return {
        "available": available,
        "windows": windows,
        "primary_left": primary_left,
        "weekly_left": weekly_left,
        "min_left": min_left,
        "limit_reached": limit_reached,
    }


def _get_codex_account_quota_entry(
    profile: Dict[str, str],
    refresh: bool = False,
    cache_seconds: int = 120,
    fetch_if_missing: bool = True,
) -> Dict[str, Any]:
    acc_id = profile["id"]
    home = profile["home"]
    cache = _DEPS.get("codex_limits_cache")
    cache_lock = _DEPS.get("codex_limits_cache_lock")
    read_limits = _DEPS.get("read_codex_rate_limits")
    read_email = _DEPS.get("read_codex_account_email")
    cache_key = f'identity-v2:{acc_id or "default"}'

    data: Optional[Dict[str, Any]] = None
    now = time.monotonic()
    if cache is not None and cache_lock is not None and not refresh:
        with cache_lock:
            cached = cache.get(cache_key)
            if cached and (now - float(cached.get("fetched_at") or 0.0) < cache_seconds):
                data = dict(cached.get("data") or {})

    if data is None and fetch_if_missing and read_limits is not None:
        try:
            data = read_limits(home)
        except Exception as exc:
            data = {"available": False, "windows": [], "error": str(exc), "fetchedAt": int(time.time())}
        data["accountName"] = profile["name"]
        if not data.get("accountEmail") and read_email:
            data["accountEmail"] = read_email(home)
        if cache is not None and cache_lock is not None:
            with cache_lock:
                cache[cache_key] = {"fetched_at": time.monotonic(), "data": dict(data)}

    if data is None:
        email = read_email(home) if read_email else None
        return {
            "id": acc_id,
            "name": profile["name"],
            "email": email,
            "available": False,
            "cached": False,
            "windows": [],
            "primary_left": None,
            "weekly_left": None,
            "min_left": None,
            "limit_reached": False,
            "plan_type": "",
            "error": "",
            "fetched_at": None,
        }

    metrics = _extract_codex_quota_metrics(data)
    email = data.get("accountEmail") or (read_email(home) if read_email else None)
    return {
        "id": acc_id,
        "name": profile["name"],
        "email": email,
        "available": metrics["available"],
        "cached": True,
        "windows": metrics["windows"],
        "primary_left": metrics["primary_left"],
        "weekly_left": metrics["weekly_left"],
        "min_left": metrics["min_left"],
        "limit_reached": metrics["limit_reached"],
        "plan_type": str(data.get("planType") or ""),
        "error": str(data.get("error") or ""),
        "fetched_at": data.get("fetchedAt"),
    }


def _mark_codex_account_exhausted(account_id: str) -> None:
    cache = _DEPS.get("codex_limits_cache")
    cache_lock = _DEPS.get("codex_limits_cache_lock")
    if cache is None or cache_lock is None:
        return
    cache_key = f'identity-v2:{account_id or "default"}'
    with cache_lock:
        existing = cache.get(cache_key)
        data = dict((existing or {}).get("data") or {})
        windows = [dict(w) for w in (data.get("windows") or []) if isinstance(w, dict)]
        if windows:
            for w in windows:
                w["leftPercent"] = 0.0
                w["usedPercent"] = 100.0
                w["limitReached"] = True
        else:
            windows = [{"label": "5-hour", "usedPercent": 100.0, "leftPercent": 0.0, "limitReached": True}]
        data["available"] = True
        data["windows"] = windows
        data["fetchedAt"] = int(time.time())
        cache[cache_key] = {"fetched_at": time.monotonic(), "data": data}


def _get_codex_quota_summary(
    active_id: Optional[str] = None,
    refresh: bool = False,
    fetch_if_missing: bool = True,
) -> Dict[str, Any]:
    cfg = _load_chat_config()
    threshold = int(cfg.get("quota_warn_threshold") or 5)
    profiles = _codex_profiles_list()
    resolved_active = _resolve_active_codex_account_id(active_id)

    entries: List[Dict[str, Any]] = []
    if profiles:
        if fetch_if_missing:
            with ThreadPoolExecutor(max_workers=min(6, len(profiles))) as pool:
                entries = list(pool.map(
                    lambda p: _get_codex_account_quota_entry(p, refresh=refresh, fetch_if_missing=True),
                    profiles,
                ))
        else:
            entries = [_get_codex_account_quota_entry(p, refresh=False, fetch_if_missing=False) for p in profiles]

    best_alt: Optional[Dict[str, Any]] = None
    best_score = (-1.0, -1.0, -1.0)
    active_entry: Optional[Dict[str, Any]] = None

    for item in entries:
        ml = item.get("min_left")
        item["low"] = ml is not None and ml <= threshold
        item["exhausted"] = ml is not None and ml <= 0.0
        if item["id"] == resolved_active:
            active_entry = item
        elif ml is not None and ml > 0.0:
            score = (ml, float(item.get("primary_left") or 0.0), float(item.get("weekly_left") or 0.0))
            if score > best_score:
                best_score = score
                best_alt = {
                    "id": item["id"],
                    "name": item["name"],
                    "email": item.get("email"),
                    "min_left": ml,
                    "primary_left": item.get("primary_left"),
                    "weekly_left": item.get("weekly_left"),
                }

    return {
        "provider": "codex",
        "active_id": resolved_active,
        "active_name": active_entry["name"] if active_entry else _codex_account_label(resolved_active),
        "active_min_left": active_entry.get("min_left") if active_entry else None,
        "active_low": bool(active_entry and active_entry.get("low")),
        "active_exhausted": bool(active_entry and active_entry.get("exhausted")),
        "threshold": threshold,
        "auto_switch": bool(cfg.get("quota_auto_switch", False)),
        "explicit": str(cfg.get("active_codex_account_id") or "__auto__") != "__auto__",
        "accounts": entries,
        "best_alternative": best_alt,
    }


def _pick_best_codex_account(
    exclude_ids: Optional[set] = None,
    refresh: bool = True,
) -> Optional[Dict[str, Any]]:
    summary = _get_codex_quota_summary(refresh=refresh, fetch_if_missing=True)
    excluded = set(exclude_ids or set())
    best: Optional[Dict[str, Any]] = None
    best_score = (-1.0, -1.0, -1.0)
    for item in summary.get("accounts") or []:
        if item["id"] in excluded:
            continue
        ml = item.get("min_left")
        if ml is None or ml <= 0.0:
            continue
        score = (ml, float(item.get("primary_left") or 0.0), float(item.get("weekly_left") or 0.0))
        if score > best_score:
            best_score = score
            best = item
    return best


def _get_kiro_account_quota_entry(
    profile: Dict[str, str],
    refresh: bool = False,
    cache_seconds: int = 120,
    fetch_if_missing: bool = True,
) -> Dict[str, Any]:
    acc_id = profile["id"]
    home = profile["home"]
    cache = _DEPS.get("kiro_usage_cache")
    cache_lock = _DEPS.get("kiro_usage_cache_lock")
    read_usage = _DEPS.get("read_kiro_usage")
    read_email = _DEPS.get("read_kiro_account_email")
    cache_key = f'identity-v2:{acc_id or "__default__"}'

    data: Optional[Dict[str, Any]] = None
    now = time.monotonic()
    if cache is not None and cache_lock is not None and not refresh:
        with cache_lock:
            cached = cache.get(cache_key)
            if cached and cached.get("data") is not None and (now - float(cached.get("fetched_at") or 0.0) < cache_seconds):
                data = dict(cached.get("data") or {})

    if data is None and fetch_if_missing and read_usage is not None:
        try:
            data = read_usage(home)
        except Exception as exc:
            data = {"available": False, "error": str(exc), "fetchedAt": int(time.time())}
        data["accountName"] = profile["name"]
        if cache is not None and cache_lock is not None:
            with cache_lock:
                cache[cache_key] = {"fetched_at": time.monotonic(), "data": dict(data)}

    if data is None:
        email = read_email(home) if read_email else None
        return {
            "id": acc_id,
            "name": profile["name"],
            "email": email,
            "available": False,
            "cached": False,
            "min_left": None,
            "remaining_credits": None,
            "included_credits": None,
            "resets_on": None,
            "plan": "",
            "error": "",
            "fetched_at": None,
        }

    lp = data.get("leftPercent")
    min_left = round(max(0.0, min(100.0, float(lp))), 1) if isinstance(lp, (int, float)) else None
    return {
        "id": acc_id,
        "name": profile["name"],
        "email": data.get("accountEmail"),
        "available": bool(data.get("available")),
        "cached": True,
        "min_left": min_left,
        "remaining_credits": data.get("remainingCredits"),
        "included_credits": data.get("includedCredits"),
        "resets_on": data.get("resetsOn"),
        "plan": str(data.get("plan") or ""),
        "error": str(data.get("error") or ""),
        "fetched_at": data.get("fetchedAt"),
    }


def _get_kiro_quota_summary(
    active_id: Optional[str] = None,
    refresh: bool = False,
    fetch_if_missing: bool = True,
) -> Dict[str, Any]:
    cfg = _load_chat_config()
    threshold = int(cfg.get("quota_warn_threshold") or 5)
    profiles = _kiro_profiles_list()
    resolved_active = _resolve_active_kiro_account_id(active_id)

    entries: List[Dict[str, Any]] = []
    if profiles:
        if fetch_if_missing:
            with ThreadPoolExecutor(max_workers=min(4, len(profiles))) as pool:
                entries = list(pool.map(
                    lambda p: _get_kiro_account_quota_entry(p, refresh=refresh, fetch_if_missing=True),
                    profiles,
                ))
        else:
            entries = [_get_kiro_account_quota_entry(p, refresh=False, fetch_if_missing=False) for p in profiles]

    best_alt: Optional[Dict[str, Any]] = None
    best_left = -1.0
    active_entry: Optional[Dict[str, Any]] = None

    for item in entries:
        ml = item.get("min_left")
        item["low"] = ml is not None and ml <= threshold
        item["exhausted"] = ml is not None and ml <= 0.0
        if item["id"] == resolved_active:
            active_entry = item
        elif ml is not None and ml > 0.0 and ml > best_left:
            best_left = ml
            best_alt = {
                "id": item["id"],
                "name": item["name"],
                "email": item.get("email"),
                "min_left": ml,
            }

    return {
        "provider": "kiro",
        "active_id": resolved_active,
        "active_name": active_entry["name"] if active_entry else _kiro_account_label(resolved_active),
        "active_min_left": active_entry.get("min_left") if active_entry else None,
        "active_low": bool(active_entry and active_entry.get("low")),
        "active_exhausted": bool(active_entry and active_entry.get("exhausted")),
        "threshold": threshold,
        "auto_switch": bool(cfg.get("quota_auto_switch", False)),
        "accounts": entries,
        "best_alternative": best_alt,
    }


def _bg_refresh_account_quota(provider: str, account_id: str) -> None:
    def _run() -> None:
        try:
            if provider == "codex":
                for p in _codex_profiles_list():
                    if p["id"] == account_id:
                        _get_codex_account_quota_entry(p, refresh=True, fetch_if_missing=True)
                        break
            elif provider == "kiro":
                for p in _kiro_profiles_list():
                    if p["id"] == account_id:
                        _get_kiro_account_quota_entry(p, refresh=True, fetch_if_missing=True)
                        break
        except Exception:
            pass

    threading.Thread(target=_run, daemon=True, name=f"chat-quota-refresh-{provider}").start()


def _list_codex_app_server_models(force: bool = False, account_id: str = "") -> List[Dict[str, Any]]:
    """Query `model/list` directly from the local Codex app-server harness."""
    now = time.monotonic()
    with _CODEX_MODELS_LOCK:
        if not force and not account_id and _CODEX_MODELS_CACHE["models"] and (now - _CODEX_MODELS_CACHE["fetched_at"] < 120):
            return list(_CODEX_MODELS_CACHE["models"])

    proc = None
    try:
        cmd = _resolve_codex_command()
        env = os.environ.copy()
        codex_home = _resolve_codex_home(account_id)
        if codex_home:
            env["CODEX_HOME"] = codex_home
        proc = subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", errors="replace", bufsize=1, env=env,
            creationflags=_CREATE_NO_WINDOW,
        )
        lines: "queue.Queue[Optional[str]]" = queue.Queue()

        def reader() -> None:
            try:
                assert proc and proc.stdout
                for line in proc.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        threading.Thread(target=reader, daemon=True).start()

        def send(payload: Dict[str, Any]) -> None:
            assert proc and proc.stdin
            proc.stdin.write(json.dumps(payload) + "\n")
            proc.stdin.flush()

        def recv_id(expected: int, timeout: float = 12.0) -> Dict[str, Any]:
            deadline = time.monotonic() + timeout
            while True:
                rem = deadline - time.monotonic()
                if rem <= 0:
                    raise TimeoutError("Timed out querying Codex model/list.")
                line = lines.get(timeout=rem)
                if line is None:
                    raise RuntimeError("Codex app-server exited unexpectedly.")
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if msg.get("id") == expected:
                    if msg.get("error"):
                        raise RuntimeError(str((msg["error"] or {}).get("message") or "Codex error"))
                    return msg.get("result") or {}

        send({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "terminal-tui-chat", "title": "Terminal TUI Chat", "version": _CODEX_CLIENT_VERSION}
        }})
        recv_id(1)
        send({"method": "initialized", "params": {}})
        send({"id": 2, "method": "model/list", "params": {}})
        res = recv_id(2)
        raw_models = res.get("data") or []
        out: List[Dict[str, Any]] = []
        for m in raw_models:
            if not isinstance(m, dict):
                continue
            mid = str(m.get("id") or "").strip()
            if not mid:
                continue
            efforts = [
                str(e.get("reasoningEffort"))
                for e in (m.get("supportedReasoningEfforts") or [])
                if isinstance(e, dict) and e.get("reasoningEffort")
            ]
            out.append({
                "val": f"codex:{mid}",
                "raw_id": mid,
                "label": str(m.get("displayName") or mid),
                "provider": "codex",
                "is_default": bool(m.get("isDefault")),
                "default_effort": str(m.get("defaultReasoningEffort") or "medium"),
                "efforts": efforts or ["low", "medium", "high", "xhigh"],
            })
        if out and not account_id:
            with _CODEX_MODELS_LOCK:
                _CODEX_MODELS_CACHE["fetched_at"] = time.monotonic()
                _CODEX_MODELS_CACHE["models"] = list(out)
        return out
    except Exception:
        return list(_CODEX_MODELS_CACHE["models"])
    finally:
        _terminate_process_tree(proc)


def _codex_access_params(access_mode: str, cwd: str) -> Tuple[str, str, Dict[str, Any]]:
    """Map UI access_mode -> (approvalPolicy, sandboxMode, sandboxPolicy)."""
    if access_mode == "read":
        return "never", "read-only", {"type": "readOnly", "networkAccess": False}
    if access_mode == "ask":
        # For ask mode, use read-only sandbox so Codex must request approval for writes
        return "on-request", "read-only", {
            "type": "readOnly",
            "networkAccess": False,
        }
    return "never", "danger-full-access", {"type": "dangerFullAccess"}


def _run_codex_app_server_turn(
    *,
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model_id: str,
    effort: str,
    access_mode: str,
    cwd: str,
    user_text: str,
    attachments: List[Dict[str, Any]],
    skill_blocks: List[Dict[str, str]],
    codex_account_id: str,
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    save_chat_fn: Callable[[Dict[str, Any]], None],
    user_segments: Optional[List[Dict[str, Any]]] = None,
    enable_context_recovery: bool = False,
) -> Generator[str, None, None]:
    """Run one turn directly against `codex --no-daemon app-server --listen stdio://`."""
    cmd = _resolve_codex_command()
    env = os.environ.copy()
    codex_home = _resolve_codex_home(codex_account_id)
    if codex_home:
        env["CODEX_HOME"] = codex_home

    target_cwd = cwd if (cwd and os.path.isdir(cwd)) else str(BASE_DIR)
    approval_policy, sandbox_mode, sandbox_policy = _codex_access_params(access_mode, target_cwd)

    # Log Codex agent startup attempt
    _incident_logger.info(f"Starting Codex app-server: model={model_id}, cwd={target_cwd}, account={codex_account_id or 'default'}, access_mode={access_mode}, approval_policy={approval_policy}")
    
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            cwd=target_cwd,
            env=env,
            creationflags=_CREATE_NO_WINDOW,
        )
        _incident_logger.info(f"Codex app-server process spawned: pid={proc.pid}, run_id={run_id}")
    except Exception as spawn_exc:
        _incident_logger.error(f"Codex app-server spawn failed: {spawn_exc}")
        raise

    msg_queue: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
    stderr_buf: List[str] = []

    def read_stdout() -> None:
        try:
            assert proc.stdout
            _incident_logger.info(f"Codex stdout reader started for run_id={run_id}, pid={proc.pid}")
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg_queue.put(json.loads(line))
                except json.JSONDecodeError:
                    continue
        except Exception as reader_exc:
            _incident_logger.error(f"Codex stdout reader exception for run_id={run_id}: {reader_exc}")
        finally:
            msg_queue.put(None)
            _incident_logger.info(f"Codex stdout reader finished for run_id={run_id}")

    def read_stderr() -> None:
        try:
            assert proc.stderr
            for line in proc.stderr:
                if len(stderr_buf) < 40:
                    stderr_buf.append(line.rstrip())
        except Exception as stderr_exc:
            _incident_logger.error(f"Codex stderr reader exception for run_id={run_id}: {stderr_exc}")
            pass

    threading.Thread(target=read_stdout, daemon=True).start()
    threading.Thread(target=read_stderr, daemon=True).start()

    stdin_lock = threading.Lock()
    next_id = [1]

    def send(payload: Dict[str, Any]) -> None:
        with stdin_lock:
            assert proc.stdin
            proc.stdin.write(json.dumps(payload) + "\n")
            proc.stdin.flush()

    def alloc_id() -> int:
        val = next_id[0]
        next_id[0] += 1
        return val

    def wait_for_id(expected_id: int, timeout: float = 30.0) -> Dict[str, Any]:
        deadline = time.monotonic() + timeout
        while True:
            if cancel_event.is_set():
                raise RuntimeError("Cancelled by user.")
            rem = deadline - time.monotonic()
            if rem <= 0:
                raise TimeoutError("Timed out waiting for Codex app-server.")
            try:
                msg = msg_queue.get(timeout=min(0.4, rem))
            except queue.Empty:
                continue
            if msg is None:
                detail = "\n".join(stderr_buf[-6:])
                raise RuntimeError(f"Codex app-server closed unexpectedly. {detail}".strip())
            if msg.get("id") == expected_id and "method" not in msg:
                if msg.get("error"):
                    err = msg["error"]
                    raise RuntimeError(str((err or {}).get("message") or "Codex RPC error"))
                return msg.get("result") or {}
            # Ignore startup notifications before turn begins

    try:
        yield status_event("Starting Codex app-server…")
        init_id = alloc_id()
        send({
            "id": init_id,
            "method": "initialize",
            "params": {
                "clientInfo": {
                    "name": "terminal-tui-chat",
                    "title": "Terminal TUI Chat",
                    "version": _CODEX_CLIENT_VERSION,
                }
            },
        })
        wait_for_id(init_id, timeout=20.0)
        send({"method": "initialized", "params": {}})

        # Build developer instructions with active skills + shared browser bridge + workspace todo hint
        dev_parts: List[str] = []
        if access_mode != "read":
            dev_parts.append(
                f"Shared live browser CLI: `python \"{BASE_DIR / 'tui_browser.py'}\" "
                "<open URL|snap|click @eN|type @eN TEXT [--submit]|eval JS|shot|logs|net>`. "
                "It shares the exact live Chromium tab shown in Terminal TUI's Browser panel."
            )
        todo_block = _get_todo_prompt_block(str(chat.get("project") or ""))
        if todo_block:
            dev_parts.append(todo_block)
        agents_md_block = _get_agents_md_prompt_block()
        if agents_md_block:
            dev_parts.append(agents_md_block)
        if skill_blocks:
            for sk in skill_blocks:
                dev_parts.append(f"--- Active Skill: ${sk['name']} ---\n{sk['content']}")
        dev_inst = "\n\n".join(dev_parts) if dev_parts else None

        existing_tid = str(chat.get("codex_thread_id") or "").strip()
        thread_id = ""
        resumed_existing = False
        has_prior_turns = len(chat.get("messages") or []) > 2
        prev_assistant = next(
            (m for m in reversed((chat.get("messages") or [])[:-2]) if isinstance(m, dict) and m.get("role") == "assistant"),
            None,
        )
        prev_was_interrupted = bool(
            prev_assistant and (prev_assistant.get("stopped") or prev_assistant.get("interrupted") or prev_assistant.get("error"))
        )
        load_fail_reason = ""
        load_fail_detail = ""

        if existing_tid:
            yield status_event("Resuming Codex thread…")
            res_id = alloc_id()
            params: Dict[str, Any] = {
                "threadId": existing_tid,
                "cwd": target_cwd,
                "model": model_id,
                "approvalPolicy": approval_policy,
                "sandbox": sandbox_mode,
            }
            if dev_inst:
                params["developerInstructions"] = dev_inst
            send({"id": res_id, "method": "thread/resume", "params": params})
            try:
                res = wait_for_id(res_id, timeout=20.0)
                res_thread = res.get("thread") or {}
                returned_tid = str(res_thread.get("id") or existing_tid).strip()
                turns_list = res_thread.get("turns")
                if returned_tid != existing_tid:
                    load_fail_reason = "session_replaced"
                    load_fail_detail = f"Codex returned a new thread ({returned_tid}) instead of {existing_tid}."
                    thread_id = ""
                    chat["codex_thread_id"] = ""
                elif enable_context_recovery and has_prior_turns and isinstance(turns_list, list) and len(turns_list) == 0:
                    load_fail_reason = "empty_session_history"
                    load_fail_detail = f"Codex thread {existing_tid} resumed with 0 turns."
                    thread_id = ""
                    chat["codex_thread_id"] = ""
                else:
                    thread_id = returned_tid
                    resumed_existing = True
            except Exception as resume_exc:
                load_fail_reason = "thread_resume_failed"
                load_fail_detail = str(resume_exc)[:240]
                thread_id = ""
                chat["codex_thread_id"] = ""

        if not thread_id:
            yield status_event("Creating Codex thread…")
            start_id = alloc_id()
            params = {
                "cwd": target_cwd,
                "model": model_id,
                "approvalPolicy": approval_policy,
                "sandbox": sandbox_mode,
            }
            if dev_inst:
                params["developerInstructions"] = dev_inst
            send({"id": start_id, "method": "thread/start", "params": params})
            res = wait_for_id(start_id, timeout=25.0)
            thread_id = str((res.get("thread") or {}).get("id") or "")
            if not thread_id:
                raise RuntimeError("Codex app-server did not return a thread id.")
            chat["codex_thread_id"] = thread_id
            save_chat_fn(chat)

        context_prefix = ""
        if enable_context_recovery and has_prior_turns:
            if not resumed_existing:
                reseed_block, reseed_count = _build_reseed_context_block(chat)
                if reseed_block:
                    context_prefix = (
                        "[Session Context Recovery — your previous Codex thread was not active or could not be resumed. "
                        "Use the conversation history below to continue seamlessly without asking the user to repeat themselves.]\n\n"
                        + reseed_block
                    )
                reason = load_fail_reason or ("recovered_interrupted" if prev_was_interrupted else "new_session_reseeded")
                if load_fail_reason == "thread_resume_failed":
                    summary_msg = f"Codex thread restarted · re-injected {reseed_count} prior messages"
                elif load_fail_reason == "empty_session_history":
                    summary_msg = f"Codex thread was empty · re-injected {reseed_count} prior messages"
                elif load_fail_reason == "session_replaced":
                    summary_msg = f"Codex opened a new thread · re-injected {reseed_count} prior messages"
                else:
                    summary_msg = f"New Codex thread · re-injected {reseed_count} prior messages"
                notice = {
                    "status": "reseeded",
                    "provider": "codex",
                    "reason": reason,
                    "label": summary_msg,
                    "detail": load_fail_detail or summary_msg,
                    "reseeded_messages": reseed_count,
                    "old_session_id": existing_tid,
                    "new_session_id": thread_id,
                }
                assistant_msg["context_notice"] = notice
                checkpoint(force=True)
                yield _sse("context_notice", notice)
            elif prev_was_interrupted:
                reseed_block, reseed_count = _build_reseed_context_block(chat, max_msgs=4, max_chars=8000)
                if reseed_block:
                    context_prefix = (
                        "[Context Check — the previous turn in this chat was interrupted before finishing. "
                        "Ensure you still have full context from these recent turns:]\n\n"
                        + reseed_block
                    )
                    notice = {
                        "status": "recovered_interrupted",
                        "provider": "codex",
                        "reason": "prev_turn_interrupted",
                        "label": "Previous turn was interrupted · reinforced recent context",
                        "detail": "The previous Codex turn stopped or errored before completing, so recent turns were re-attached.",
                        "reseeded_messages": reseed_count,
                        "new_session_id": thread_id,
                    }
                    assistant_msg["context_notice"] = notice
                    checkpoint(force=True)
                    yield _sse("context_notice", notice)

        # Build UserInput array (native text + localImage for attached images)
        inputs: List[Dict[str, Any]] = []
        has_inline_imgs = bool(user_segments and any(isinstance(s, dict) and s.get("type") == "image" for s in user_segments))
        if has_inline_imgs:
            file_chunks: List[str] = []
            if context_prefix:
                file_chunks.append(context_prefix)
            for att in attachments:
                if att.get("type") == "text" and att.get("content"):
                    file_chunks.append(f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```")
            if file_chunks:
                inputs.append({"type": "text", "text": "\n\n".join(file_chunks)})
            used_att_idxs = set()
            for seg in user_segments or []:
                if not isinstance(seg, dict):
                    continue
                if seg.get("type") == "text":
                    t = str(seg.get("text") or "")
                    if t:
                        inputs.append({"type": "text", "text": t})
                elif seg.get("type") == "image":
                    idx = seg.get("index")
                    if isinstance(idx, int) and 0 <= idx < len(attachments):
                        att = attachments[idx]
                        used_att_idxs.add(idx)
                        img_path = str(att.get("path") or "")
                        if att.get("type") == "image" and img_path and os.path.isfile(img_path):
                            inputs.append({"type": "localImage", "path": img_path})
            for idx, att in enumerate(attachments):
                if idx in used_att_idxs or att.get("type") != "image":
                    continue
                img_path = str(att.get("path") or "")
                if img_path and os.path.isfile(img_path):
                    inputs.append({"type": "localImage", "path": img_path})
        else:
            text_chunks: List[str] = []
            if context_prefix:
                text_chunks.append(context_prefix)
            for att in attachments:
                if att.get("type") == "text" and att.get("content"):
                    text_chunks.append(f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```")
                elif att.get("type") == "image":
                    img_path = str(att.get("path") or "")
                    if img_path and os.path.isfile(img_path):
                        inputs.append({"type": "localImage", "path": img_path})
            if user_text:
                text_chunks.append(user_text)
            if text_chunks:
                inputs.insert(0, {"type": "text", "text": "\n\n".join(text_chunks)})
        if not inputs:
            inputs = [{"type": "text", "text": "Continue."}]

        turn_req_id = alloc_id()
        turn_params: Dict[str, Any] = {
            "threadId": thread_id,
            "input": inputs,
            "model": model_id,
            "cwd": target_cwd,
            "approvalPolicy": approval_policy,
            "sandboxPolicy": sandbox_policy,
        }
        if effort:
            turn_params["effort"] = effort
        send({"id": turn_req_id, "method": "turn/start", "params": turn_params})
        yield status_event(f"Running Codex ({model_id}, {sandbox_mode})…")

        active_turn_id = ""
        interrupt_sent = False
        tool_by_item_id: Dict[str, Dict[str, Any]] = {}
        streamed_text_by_item: Dict[str, str] = {}

        def _append_text_segment(text: str) -> None:
            if not text:
                return
            segs = assistant_msg.setdefault("segments", [])
            if segs and segs[-1].get("type") == "text":
                segs[-1]["text"] = segs[-1].get("text", "") + text
            else:
                segs.append({"type": "text", "text": text})

        def _append_tool_segment(tc_id: str) -> None:
            if not tc_id:
                return
            segs = assistant_msg.setdefault("segments", [])
            if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
                segs.append({"type": "tool", "id": tc_id})

        def _ensure_tool_record(item: Dict[str, Any]) -> Dict[str, Any]:
            item_id = str(item.get("id") or f"item_{uuid.uuid4().hex[:8]}")
            existing = tool_by_item_id.get(item_id)
            if existing:
                return existing
            itype = str(item.get("type") or "tool")
            if itype == "commandExecution":
                name = "codex_shell"
                args = {"command": item.get("command") or item.get("cmd") or "", "cwd": item.get("cwd") or target_cwd}
            elif itype == "fileChange":
                changes = item.get("changes") or []
                name = "codex_file_change"
                args = {"files": [c.get("path") for c in changes if isinstance(c, dict)]}
            elif itype == "mcpToolCall":
                name = f"mcp:{item.get('server', '')}.{item.get('tool', '')}".strip(".")
                args = item.get("arguments") or {}
            elif itype == "webSearch":
                name = "codex_web_search"
                args = {"query": item.get("query") or ""}
            else:
                name = f"codex:{itype}"
                args = {}
            rec: Dict[str, Any] = {
                "id": item_id,
                "name": name,
                "args": args,
                "status": "running",
                "result": "",
            }
            tool_by_item_id[item_id] = rec
            assistant_msg["tool_calls"].append(rec)
            _append_tool_segment(item_id)
            return rec

        turn_error_msg = ""
        last_activity = time.monotonic()
        codex_idle_timeout = 300.0
        while True:
            if cancel_event.is_set() and not interrupt_sent:
                interrupt_sent = True
                if active_turn_id:
                    try:
                        send({
                            "id": alloc_id(),
                            "method": "turn/interrupt",
                            "params": {"threadId": thread_id, "turnId": active_turn_id},
                        })
                    except Exception:
                        pass
                break

            try:
                msg = msg_queue.get(timeout=0.35)
            except queue.Empty:
                if time.monotonic() - last_activity >= codex_idle_timeout:
                    raise TimeoutError("Codex app-server stopped responding (no activity for 5 minutes).")
                continue

            last_activity = time.monotonic()
            if msg is None:
                if not cancel_event.is_set():
                    detail = "\n".join(stderr_buf[-6:])
                    if not assistant_msg["content"] and not turn_error_msg:
                        raise RuntimeError(f"Codex app-server closed before finishing. {detail}".strip())
                break

            # Response to turn/start
            if msg.get("id") == turn_req_id and "method" not in msg:
                if msg.get("error"):
                    raise RuntimeError(str((msg["error"] or {}).get("message") or "Codex turn/start failed."))
                turn_obj = (msg.get("result") or {}).get("turn") or {}
                active_turn_id = str(turn_obj.get("id") or active_turn_id)
                continue

            method = str(msg.get("method") or "")
            params = msg.get("params") or {}
            is_server_request = bool(method) and ("id" in msg)

            # Server -> client approval requests
            if is_server_request:
                req_id = msg["id"]
                if method in (
                    "item/commandExecution/requestApproval",
                    "item/fileChange/requestApproval",
                    "item/permissions/requestApproval",
                    "execCommandApproval",
                    "applyPatchApproval",
                ):
                    _incident_logger.info(f"Codex approval request: method={method}, access_mode={access_mode}, allow_all={run_state.get('allow_all')}")
                    # Full access: auto-approve all requests
                    if access_mode == "full" or run_state.get("allow_all"):
                        _incident_logger.info(f"Auto-approving Codex request (access_mode=full or allow_all)")
                        decision = "accept"
                        if method == "item/permissions/requestApproval":
                            send({"id": req_id, "result": {"permissions": params.get("permissions") or {}, "scope": "turn"}})
                        else:
                            send({"id": req_id, "result": {"decision": decision}})
                        continue
                    
                    # Read-only: auto-deny all requests
                    if access_mode == "read":
                        _incident_logger.info(f"Auto-denying Codex request (access_mode=read)")
                        if method == "item/permissions/requestApproval":
                            send({"id": req_id, "result": {"permissions": {}, "scope": "turn"}})
                        else:
                            send({"id": req_id, "result": {"decision": "decline"}})
                        continue

                    # Ask approval: show UI and wait for user decision (access_mode == "ask")
                    _incident_logger.info(f"Showing approval UI for Codex request (access_mode=ask)")
                    # Ask user inline in chat GUI
                    approval_id = f"ap_{uuid.uuid4().hex[:8]}"
                    ev = threading.Event()
                    with _ACTIVE_RUNS_LOCK:
                        run_state["approvals"][approval_id] = {"event": ev, "decision": "deny"}

                    if method in ("item/commandExecution/requestApproval", "execCommandApproval"):
                        tc_name = "codex_shell"
                        tc_args = {"command": params.get("command") or params.get("reason") or "", "cwd": params.get("cwd") or target_cwd}
                    elif method == "item/permissions/requestApproval":
                        tc_name = "codex_permissions"
                        tc_args = params.get("permissions") or {}
                    else:
                        tc_name = "codex_file_change"
                        tc_args = {"reason": params.get("reason") or "", "files": params.get("grantRoot") or ""}

                    tc_record = {
                        "id": approval_id,
                        "name": tc_name,
                        "args": tc_args,
                        "status": "waiting_approval",
                        "approval_id": approval_id,
                        "result": "",
                    }
                    assistant_msg["tool_calls"].append(tc_record)
                    _append_tool_segment(approval_id)
                    checkpoint(force=True)
                    yield _sse("approval_required", {
                        "run_id": run_id,
                        "approval_id": approval_id,
                        "tool_call": tc_record,
                    })
                    while not ev.wait(0.25):
                        if cancel_event.is_set():
                            break
                    with _ACTIVE_RUNS_LOCK:
                        entry = run_state["approvals"].pop(approval_id, {"decision": "deny"})
                    allowed = entry.get("decision") == "allow" and not cancel_event.is_set()
                    if method == "item/permissions/requestApproval":
                        send({"id": req_id, "result": {"permissions": (params.get("permissions") or {}) if allowed else {}, "scope": "turn"}})
                    else:
                        send({"id": req_id, "result": {"decision": "accept" if allowed else "decline"}})
                    tc_record["status"] = "running" if allowed else "denied"
                    tc_record.pop("approval_id", None)
                    if not allowed:
                        tc_record["result"] = "Denied by user."
                    yield _sse("tool_start" if allowed else "tool_result", tc_record)
                    checkpoint(force=True)
                    last_activity = time.monotonic()
                else:
                    # Unhandled server request (e.g. elicitation / user input): decline gracefully
                    send({"id": req_id, "error": {"code": -32601, "message": f"Unsupported client request: {method}"}})
                continue

            # Notifications
            if method == "turn/started":
                turn_obj = params.get("turn") or {}
                active_turn_id = str(turn_obj.get("id") or active_turn_id)
                continue

            if method == "item/agentMessage/delta":
                item_id = str(params.get("itemId") or "")
                delta = str(params.get("delta") or "")
                if delta:
                    streamed_text_by_item[item_id] = streamed_text_by_item.get(item_id, "") + delta
                    assistant_msg["content"] += delta
                    _append_text_segment(delta)
                    checkpoint()
                    yield _sse("token", {"text": delta})
                continue

            if method == "item/reasoning/summaryTextDelta" or method == "item/reasoning/textDelta":
                summary_delta = str(params.get("delta") or "").strip()
                if summary_delta:
                    yield status_event(f"Thinking: {summary_delta[:90]}")
                continue

            if method == "item/commandExecution/outputDelta":
                item_id = str(params.get("itemId") or "")
                delta = str(params.get("delta") or "")
                if item_id in tool_by_item_id and delta:
                    rec = tool_by_item_id[item_id]
                    if len(rec["result"]) < 24000:
                        rec["result"] += delta
                continue

            if method == "item/started":
                item = params.get("item") or {}
                itype = str(item.get("type") or "")
                if itype in ("commandExecution", "fileChange", "mcpToolCall", "webSearch"):
                    rec = _ensure_tool_record(item)
                    _mark_tool_start(rec)
                    checkpoint(force=True)
                    yield _sse("tool_start", rec)
                continue

            if method == "item/completed":
                item = params.get("item") or {}
                itype = str(item.get("type") or "")
                item_id = str(item.get("id") or "")
                if itype == "agentMessage":
                    if not streamed_text_by_item.get(item_id):
                        full_text = str(item.get("text") or "")
                        if full_text:
                            assistant_msg["content"] += full_text
                            _append_text_segment(full_text)
                            checkpoint()
                            yield _sse("token", {"text": full_text})
                elif itype in ("commandExecution", "fileChange", "mcpToolCall", "webSearch"):
                    rec = _ensure_tool_record(item)
                    status = str(item.get("status") or "completed").lower()
                    rec["status"] = "error" if status in ("failed", "declined", "error") else "done"
                    _mark_tool_end(rec)
                    if itype == "commandExecution":
                        out = str(item.get("aggregatedOutput") or rec.get("result") or "")
                        exit_code = item.get("exitCode")
                        if exit_code is not None and not out.endswith(f"exit {exit_code}"):
                            out = f"{out}\n[exit code: {exit_code}]".strip()
                        rec["result"] = out[:24000]
                    elif itype == "fileChange":
                        changes = item.get("changes") or []
                        lines = []
                        for c in changes:
                            if not isinstance(c, dict):
                                continue
                            lines.append(f"{c.get('kind', 'update')}: {c.get('path', '')}")
                            if c.get("diff"):
                                lines.append(str(c["diff"])[:4000])
                        rec["result"] = "\n".join(lines)[:24000]
                    elif itype == "mcpToolCall":
                        res_obj = item.get("result") or item.get("error") or ""
                        rec["result"] = json.dumps(res_obj, ensure_ascii=False)[:24000] if isinstance(res_obj, (dict, list)) else str(res_obj)[:24000]
                    elif itype == "webSearch":
                        rec["result"] = str(item.get("query") or "")[:2000]
                    checkpoint(force=True)
                    yield _sse("tool_result", rec)
                continue

            if method == "error":
                err = params.get("error") or {}
                em = str(err.get("message") or "")
                if em:
                    turn_error_msg = em
                    if not params.get("willRetry"):
                        yield status_event(f"Codex error: {em[:120]}")
                continue

            if method == "turn/completed":
                turn_obj = params.get("turn") or {}
                t_status = str(turn_obj.get("status") or "").lower()
                if t_status == "failed":
                    err_obj = turn_obj.get("error") or {}
                    err_text = str(err_obj.get("message") or turn_error_msg or "Codex turn failed.")
                    raise RuntimeError(err_text)
                break
    finally:
        _terminate_process_tree(proc)


def _pi_session_transcript_count(session_dir: Path, session_id: str) -> Optional[int]:
    """Return message count if a Pi JSONL session file exists on disk, else None."""
    if not session_id or not session_dir.is_dir():
        return None
    try:
        matches: List[Path] = []
        exact = session_dir / f"{session_id}.jsonl"
        if exact.is_file():
            matches.append(exact)
        for p in session_dir.glob(f"*{session_id}*.jsonl"):
            if p not in matches and p.is_file():
                matches.append(p)
        if not matches:
            return None
        msg_count = 0
        for cand in matches:
            for raw_ln in cand.read_text(encoding="utf-8", errors="replace").splitlines():
                ln = raw_ln.strip()
                if not ln:
                    continue
                try:
                    rec = json.loads(ln)
                    if isinstance(rec, dict) and rec.get("type") == "message":
                        msg_count += 1
                except Exception:
                    continue
        return msg_count
    except OSError:
        return None


def _run_pi_rpc_turn(
    *, chat: Dict[str, Any], assistant_msg: Dict[str, Any], model_ref: str,
    effort: str, access_mode: str, cwd: str, user_text: str,
    attachments: List[Dict[str, Any]], system_instruction: str,
    auto_continue_truncated: bool, auto_continue_overload: bool,
    run_id: str, run_state: Dict[str, Any], cancel_event: threading.Event,
    checkpoint: Callable[..., None], status_event: Callable[[str], str],
    user_segments: Optional[List[Dict[str, Any]]] = None,
    enable_context_recovery: bool = False,
) -> Generator[str, None, None]:
    """Run a persistent Pi agent session using its documented JSONL RPC protocol."""
    try:
        provider_id, model_id = model_ref.split("/", 1)
    except ValueError:
        raise RuntimeError(f"Invalid Pi model id: {model_ref}")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", provider_id) or not model_id:
        raise RuntimeError(f"Invalid Pi model id: {model_ref}")

    pi_exe = _resolve_pi_command()
    target_cwd = cwd if cwd and os.path.isdir(cwd) else str(BASE_DIR)
    session_dir = _project_chat_dir(str(chat.get("project") or "project")) / "pi_sessions"
    session_dir.mkdir(parents=True, exist_ok=True)
    existing_pi_sid = str(chat.get("pi_session_id") or "").strip()
    has_prior_turns = len(chat.get("messages") or []) > 2
    prev_assistant = next(
        (m for m in reversed((chat.get("messages") or [])[:-2]) if isinstance(m, dict) and m.get("role") == "assistant"),
        None,
    )
    prev_was_interrupted = bool(
        prev_assistant and (prev_assistant.get("stopped") or prev_assistant.get("interrupted") or prev_assistant.get("error"))
    )
    pi_fail_reason = ""
    pi_fail_detail = ""
    is_new_session = not existing_pi_sid
    if existing_pi_sid and enable_context_recovery and has_prior_turns:
        pi_count = _pi_session_transcript_count(session_dir, existing_pi_sid)
        if pi_count is None:
            pi_fail_reason = "missing_session_file"
            pi_fail_detail = f"Pi session file for {existing_pi_sid} was not found on disk."
            is_new_session = True
            chat["pi_session_id"] = ""
        elif pi_count == 0:
            pi_fail_reason = "empty_session_history"
            pi_fail_detail = f"Pi session {existing_pi_sid} had 0 saved messages on disk."
            is_new_session = True
            chat["pi_session_id"] = ""
    if not chat.get("pi_session_id"):
        chat["pi_session_id"] = f"tui_{chat['id']}_{uuid.uuid4().hex[:6]}"
    session_id = re.sub(r"[^A-Za-z0-9._-]", "_", str(chat["pi_session_id"]))[:80]

    temp_prompt_path = ""
    proc: Optional[subprocess.Popen] = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".md", delete=False) as prompt_file:
            prompt_file.write(system_instruction)
            temp_prompt_path = prompt_file.name
        cmd = [
            pi_exe, "--mode", "rpc", "--approve",
            "--session-dir", str(session_dir), "--session-id", session_id,
            "--append-system-prompt", temp_prompt_path,
        ]
        if access_mode == "read":
            cmd.extend(["--tools", "read,grep,find,ls", "--no-mcp"])
        elif access_mode == "ask":
            cmd.extend(["--extension", str(BASE_DIR / "static" / "pi_chat_approval.ts")])
        
        # Log Pi agent startup attempt
        _incident_logger.info(f"Starting Pi RPC: model={model_id}, provider={provider_id}, cwd={target_cwd}, session={session_id}")
        
        try:
            proc = subprocess.Popen(
                cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding="utf-8", errors="replace", bufsize=1,
                cwd=target_cwd, creationflags=_CREATE_NO_WINDOW,
            )
            _incident_logger.info(f"Pi RPC process spawned: pid={proc.pid}, session={session_id}, run_id={run_id}")
        except Exception as spawn_exc:
            _incident_logger.error(f"Pi RPC spawn failed: {spawn_exc}")
            raise
        records: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
        stderr_lines: List[str] = []

        def read_stdout() -> None:
            _incident_logger.info(f"Pi RPC stdout reader started for run_id={run_id}, session={session_id}, pid={proc.pid}")
            try:
                assert proc and proc.stdout
                for line in proc.stdout:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        records.put(json.loads(line))
                    except json.JSONDecodeError:
                        continue
            except Exception as e:
                _incident_logger.error(f"Pi RPC stdout reader exception for run_id={run_id}: {e}")
            finally:
                records.put(None)
                _incident_logger.info(f"Pi RPC stdout reader finished for run_id={run_id}")

        def read_stderr() -> None:
            _incident_logger.info(f"Pi RPC stderr reader started for run_id={run_id}, session={session_id}, pid={proc.pid}")
            try:
                assert proc and proc.stderr
                for line in proc.stderr:
                    if len(stderr_lines) < 40:
                        stderr_lines.append(line.rstrip())
            except Exception as e:
                _incident_logger.error(f"Pi RPC stderr reader exception for run_id={run_id}: {e}")
            finally:
                _incident_logger.info(f"Pi RPC stderr reader finished for run_id={run_id}")

        threading.Thread(target=read_stdout, daemon=True).start()
        threading.Thread(target=read_stderr, daemon=True).start()
        stdin_lock = threading.Lock()

        def send(payload: Dict[str, Any]) -> None:
            with stdin_lock:
                if not proc or not proc.stdin:
                    raise RuntimeError("Pi RPC process is not accepting commands.")
                proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
                proc.stdin.flush()

        def wait_response(req_id: str, timeout: float = 25.0) -> Dict[str, Any]:
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                if cancel_event.is_set():
                    raise RuntimeError("Cancelled by user.")
                try:
                    rec = records.get(timeout=min(0.35, max(0.05, deadline - time.monotonic())))
                except queue.Empty:
                    continue
                if rec is None:
                    detail = "\n".join(stderr_lines[-6:])
                    raise RuntimeError(f"Pi RPC closed unexpectedly. {detail}".strip())
                if rec.get("type") == "response" and rec.get("id") == req_id:
                    if not rec.get("success"):
                        raise RuntimeError(str(rec.get("error") or f"Pi {rec.get('command')} failed."))
                    return rec
            raise TimeoutError("Timed out waiting for Pi RPC response.")

        yield status_event(f"Starting Pi session ({provider_id}/{model_id})…")
        model_req = f"set_model_{uuid.uuid4().hex[:8]}"
        send({"id": model_req, "type": "set_model", "provider": provider_id, "modelId": model_id})
        wait_response(model_req)
        think_req = f"thinking_{uuid.uuid4().hex[:8]}"
        thinking_level = effort if effort in {"off", "minimal", "low", "medium", "high", "xhigh", "max"} else "medium"
        pi_model_info = next((
            item for item in _list_pi_models()
            if item.get("provider_id") == provider_id and item.get("raw_id") == model_id
        ), None)
        supported_efforts = pi_model_info.get("efforts") if isinstance(pi_model_info, dict) else None
        if isinstance(supported_efforts, list) and supported_efforts:
            if thinking_level not in supported_efforts:
                thinking_level = "medium" if "medium" in supported_efforts else supported_efforts[0]
        send({"id": think_req, "type": "set_thinking_level", "level": thinking_level})
        wait_response(think_req)

        prompt_parts: List[str] = []
        if is_new_session and has_prior_turns:
            reseed_block, reseed_count = _build_reseed_context_block(chat)
            if reseed_block:
                prompt_parts.append(
                    "[Session Context Recovery — your previous Pi session was not active or had no saved history. "
                    "Use the conversation history below to continue seamlessly without asking the user to repeat themselves.]\n\n"
                    + reseed_block
                )
            if enable_context_recovery:
                reason = pi_fail_reason or ("recovered_interrupted" if prev_was_interrupted else "new_session_reseeded")
                if pi_fail_reason == "missing_session_file":
                    summary_msg = f"Pi session file missing · re-injected {reseed_count} prior messages"
                elif pi_fail_reason == "empty_session_history":
                    summary_msg = f"Pi session history was empty · re-injected {reseed_count} prior messages"
                else:
                    summary_msg = f"New Pi session · re-injected {reseed_count} prior messages"
                notice = {
                    "status": "reseeded",
                    "provider": "pi",
                    "reason": reason,
                    "label": summary_msg,
                    "detail": pi_fail_detail or summary_msg,
                    "reseeded_messages": reseed_count,
                    "old_session_id": existing_pi_sid,
                    "new_session_id": session_id,
                }
                assistant_msg["context_notice"] = notice
                checkpoint(force=True)
                yield _sse("context_notice", notice)
        elif enable_context_recovery and not is_new_session and prev_was_interrupted and has_prior_turns:
            reseed_block, reseed_count = _build_reseed_context_block(chat, max_msgs=4, max_chars=8000)
            if reseed_block:
                prompt_parts.append(
                    "[Context Check — the previous turn in this chat was interrupted before finishing. "
                    "Ensure you still have full context from these recent turns:]\n\n"
                    + reseed_block
                )
                notice = {
                    "status": "recovered_interrupted",
                    "provider": "pi",
                    "reason": "prev_turn_interrupted",
                    "label": "Previous turn was interrupted · reinforced recent context",
                    "detail": "The previous Pi turn stopped or errored before completing, so recent turns were re-attached.",
                    "reseeded_messages": reseed_count,
                    "new_session_id": session_id,
                }
                assistant_msg["context_notice"] = notice
                checkpoint(force=True)
                yield _sse("context_notice", notice)
        for attachment in attachments:
            if attachment.get("type") == "text" and attachment.get("content"):
                prompt_parts.append(
                    f"[Attached file: {attachment.get('name', 'file')}]\n````\n"
                    f"{attachment['content']}\n````"
                )
        images: List[Dict[str, str]] = []
        has_inline_imgs = bool(user_segments and any(isinstance(s, dict) and s.get("type") == "image" for s in user_segments))
        if has_inline_imgs:
            def _load_pi_image(att: Dict[str, Any]) -> Optional[Dict[str, str]]:
                if att.get("type") != "image":
                    return None
                image_data = str(att.get("data") or "")
                image_path = str(att.get("path") or "")
                if not image_data and image_path and os.path.isfile(image_path):
                    try:
                        image_data = base64.b64encode(Path(image_path).read_bytes()).decode("ascii")
                    except OSError:
                        image_data = ""
                if not image_data:
                    return None
                return {
                    "type": "image", "data": image_data,
                    "mimeType": str(att.get("mime") or "image/png"),
                }

            used_att_idxs = set()
            inline_text_parts: List[str] = []
            for seg in user_segments or []:
                if not isinstance(seg, dict):
                    continue
                if seg.get("type") == "text":
                    t = str(seg.get("text") or "")
                    if t:
                        inline_text_parts.append(t)
                elif seg.get("type") == "image":
                    idx = seg.get("index")
                    if isinstance(idx, int) and 0 <= idx < len(attachments):
                        used_att_idxs.add(idx)
                        loaded = _load_pi_image(attachments[idx])
                        if loaded:
                            images.append(loaded)
                            inline_text_parts.append(f"[Image {len(images)}]")
            for idx, attachment in enumerate(attachments):
                if idx in used_att_idxs:
                    continue
                loaded = _load_pi_image(attachment)
                if loaded:
                    images.append(loaded)
                    inline_text_parts.append(f"[Image {len(images)}]")
            combined_inline = "".join(inline_text_parts).strip()
            if combined_inline:
                prompt_parts.append(combined_inline)
        else:
            if user_text:
                prompt_parts.append(user_text)
            for attachment in attachments:
                if attachment.get("type") != "image":
                    continue
                image_data = str(attachment.get("data") or "")
                image_path = str(attachment.get("path") or "")
                if not image_data and image_path and os.path.isfile(image_path):
                    try:
                        image_data = base64.b64encode(Path(image_path).read_bytes()).decode("ascii")
                    except OSError:
                        image_data = ""
                if image_data:
                    images.append({
                        "type": "image", "data": image_data,
                        "mimeType": str(attachment.get("mime") or "image/png"),
                    })
        prompt = "\n\n".join(prompt_parts).strip() or "Continue."

        prompt_req = f"prompt_{uuid.uuid4().hex[:8]}"
        send({"id": prompt_req, "type": "prompt", "message": prompt, **({"images": images} if images else {})})
        yield status_event(f"Pi is thinking with {model_id}…")
        tool_by_id: Dict[str, Dict[str, Any]] = {}

        def ensure_tool(tool_id: str, name: str, args: Any) -> Dict[str, Any]:
            record = tool_by_id.get(tool_id)
            if record:
                if isinstance(args, dict):
                    record["args"] = args
                return record
            record = {
                "id": tool_id or f"pi_{uuid.uuid4().hex[:8]}",
                "name": name or "Pi tool", "args": args if isinstance(args, dict) else {},
                "status": "running", "result": "",
            }
            tool_by_id[record["id"]] = record
            assistant_msg["tool_calls"].append(record)
            segments = assistant_msg.setdefault("segments", [])
            if not any(s.get("type") == "tool" and s.get("id") == record["id"] for s in segments):
                segments.append({"type": "tool", "id": record["id"]})
            return record

        saw_settled = False
        prompt_error = ""
        abort_sent = False
        retry_counts = {"truncated": 0, "overload": 0}
        while not saw_settled:
            if cancel_event.is_set() and not abort_sent:
                abort_sent = True
                try:
                    send({"type": "abort"})
                except Exception:
                    pass
            try:
                rec = records.get(timeout=0.35)
            except queue.Empty:
                continue
            if rec is None:
                if not cancel_event.is_set():
                    detail = "\n".join(stderr_lines[-6:])
                    raise RuntimeError(f"Pi RPC closed before completing the turn. {detail}".strip())
                break
            if rec.get("type") == "response":
                if rec.get("id") == prompt_req and not rec.get("success"):
                    raise RuntimeError(str(rec.get("error") or "Pi rejected the prompt."))
                if rec.get("id") == prompt_req and (rec.get("data") or {}).get("disposition") == "handled":
                    saw_settled = True
                continue
            if rec.get("type") == "extension_ui_request":
                ui_method = str(rec.get("method") or "")
                if ui_method == "confirm" and access_mode == "ask":
                    if run_state.get("allow_all"):
                        send({"type": "extension_ui_response", "id": rec.get("id"), "confirmed": True})
                        continue
                    approval_id = f"ap_{uuid.uuid4().hex[:8]}"
                    title = str(rec.get("title") or "Pi tool approval")
                    detail = str(rec.get("message") or "Pi requests permission to continue.")
                    tool_name = title.removeprefix("Allow Pi tool: ").strip()
                    tc = next((
                        existing for existing in reversed(list(tool_by_id.values()))
                        if existing.get("status") == "running" and existing.get("name") == tool_name
                    ), None)
                    if tc is None:
                        tc = ensure_tool(f"pi_approval_{approval_id}", tool_name or title, {"request": detail[:4000]})
                    tc["status"] = "waiting_approval"
                    tc["approval_id"] = approval_id
                    tc["args"] = {**(tc.get("args") or {}), "approval_request": detail[:4000]}
                    ev = threading.Event()
                    with _ACTIVE_RUNS_LOCK:
                        run_state["approvals"][approval_id] = {"event": ev, "decision": "deny"}
                    checkpoint(force=True)
                    yield _sse("approval_required", {"run_id": run_id, "approval_id": approval_id, "tool_call": tc})
                    while not ev.wait(0.25):
                        if cancel_event.is_set():
                            break
                    with _ACTIVE_RUNS_LOCK:
                        decision = run_state["approvals"].pop(approval_id, {"decision": "deny"}).get("decision")
                    send({"type": "extension_ui_response", "id": rec.get("id"), "confirmed": decision == "allow" and not cancel_event.is_set()})
                    allowed = decision == "allow" and not cancel_event.is_set()
                    tc["status"] = "running" if allowed else "denied"
                    tc["result"] = "" if allowed else "Denied by user."
                    tc.pop("approval_id", None)
                    checkpoint(force=True)
                    yield _sse("tool_start" if allowed else "tool_result", tc)
                elif ui_method in {"confirm", "select", "input", "editor"}:
                    send({"type": "extension_ui_response", "id": rec.get("id"), "cancelled": True})
                continue

            event_type = str(rec.get("type") or "")
            if event_type == "message_update":
                update = rec.get("assistantMessageEvent") or {}
                if update.get("type") == "text_delta":
                    delta = str(update.get("delta") or "")
                    if delta:
                        assistant_msg["content"] += delta
                        segments = assistant_msg.setdefault("segments", [])
                        if segments and segments[-1].get("type") == "text":
                            segments[-1]["text"] += delta
                        else:
                            segments.append({"type": "text", "text": delta})
                        assistant_msg["status_text"] = ""
                        checkpoint()
                        yield _sse("token", {"text": delta})
                continue
            if event_type == "tool_execution_start":
                tool_id = str(rec.get("toolCallId") or f"pi_{uuid.uuid4().hex[:8]}")
                tc = ensure_tool(tool_id, str(rec.get("toolName") or "Pi tool"), rec.get("args"))
                checkpoint(force=True)
                _mark_tool_start(tc)
                yield _sse("tool_start", tc)
                continue
            if event_type == "tool_execution_update":
                tool_id = str(rec.get("toolCallId") or "")
                tc = ensure_tool(tool_id, str(rec.get("toolName") or "Pi tool"), rec.get("args"))
                result = rec.get("partialResult") or {}
                content = result.get("content") if isinstance(result, dict) else None
                if isinstance(content, list):
                    tc["result"] = "\n".join(str(x.get("text") or "") for x in content if isinstance(x, dict))[:24000]
                    yield _sse("tool_result", tc)
                continue
            if event_type == "tool_execution_end":
                tool_id = str(rec.get("toolCallId") or "")
                tc = ensure_tool(tool_id, str(rec.get("toolName") or "Pi tool"), rec.get("args"))
                result = rec.get("result") or {}
                content = result.get("content") if isinstance(result, dict) else None
                if isinstance(content, list):
                    tc["result"] = "\n".join(str(x.get("text") or "") for x in content if isinstance(x, dict))[:24000]
                elif result:
                    tc["result"] = str(result)[:24000]
                if tc.get("status") != "denied":
                    tc["status"] = "error" if rec.get("isError") else "done"
                    _mark_tool_end(tc)
                if rec.get("isError") and tc["result"] and tc.get("status") != "denied":
                    prompt_error = tc["result"][:1200]
                checkpoint(force=True)
                yield _sse("tool_result", tc)
                continue
            if event_type == "message_end":
                ended = rec.get("message") or {}
                if ended.get("role") == "assistant" and str(ended.get("stopReason") or "").lower() == "error":
                    prompt_error = str(ended.get("errorMessage") or ended.get("content") or "Pi model request failed.")[:1200]
                continue
            if event_type == "agent_end":
                for ended in reversed(rec.get("messages") or []):
                    if not isinstance(ended, dict) or ended.get("role") != "assistant":
                        continue
                    reason = str(ended.get("stopReason") or "").lower()
                    if reason == "error":
                        content = ended.get("content") or ""
                        if isinstance(content, list):
                            content = " ".join(str(x.get("text") or x.get("thinking") or "") for x in content if isinstance(x, dict))
                        prompt_error = str(ended.get("errorMessage") or content or "Pi model request failed.")[:1200]
                    break
                continue
            if event_type == "agent_settled":
                error = prompt_error.lower()
                truncated = any(x in error for x in (
                    "incomplete json", "unexpected end of json", "json stream terminated",
                    "unterminated string", "malformed_response", "malformed_function_call", "truncated response",
                ))
                overload = any(x in error for x in (
                    "unavailable", "503", "high demand", "overloaded", "temporarily unavailable",
                    "service unavailable", "resource exhausted", "529",
                ))
                retry_kind = "truncated" if truncated and auto_continue_truncated else ("overload" if overload and auto_continue_overload else "")
                if retry_kind and retry_counts[retry_kind] < 3 and not cancel_event.is_set() and not rec.get("aborted"):
                    retry_counts[retry_kind] += 1
                    assistant_msg["retries"] = int(assistant_msg.get("retries") or 0) + 1
                    delay = 0.5 if retry_kind == "truncated" else (10, 20, 30)[retry_counts[retry_kind] - 1]
                    yield status_event(f"Provider retry: {retry_kind} response, attempt {retry_counts[retry_kind]}/3 in {delay:g}s…")
                    if cancel_event.wait(delay):
                        break
                    prompt_error = ""
                    prompt_req = f"continue_{uuid.uuid4().hex[:8]}"
                    send({"id": prompt_req, "type": "prompt", "message": "continue"})
                    continue
                saw_settled = True

        if not assistant_msg["content"] and prompt_error and not cancel_event.is_set():
            raise RuntimeError(prompt_error)
    finally:
        if proc is not None:
            if cancel_event.is_set():
                _terminate_process_tree(proc)
            else:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                    proc.wait(timeout=1.5)
                except Exception:
                    _terminate_process_tree(proc)
        if temp_prompt_path:
            try:
                os.unlink(temp_prompt_path)
            except OSError:
                pass


def _kiro_content_text(content: Any) -> str:
    """Extract displayable text from ACP tool_call content blocks."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, dict):
        ctype = str(content.get("type") or "")
        if ctype == "content" and isinstance(content.get("content"), dict):
            return _kiro_content_text(content["content"])
        if ctype == "diff":
            path = str(content.get("path") or "")
            old_t = str(content.get("oldText") or "")
            new_t = str(content.get("newText") or "")
            header = f"diff: {path}".strip()
            snippet = f"--- old\n{old_t[:2000]}\n+++ new\n{new_t[:2000]}" if (old_t or new_t) else ""
            return f"{header}\n{snippet}".strip()
        if ctype == "terminal":
            return f"[terminal: {content.get('terminalId', '')}]"
        if "text" in content:
            return str(content.get("text") or "")
        if "data" in content:
            return f"[{ctype or 'data'}]"
        return json.dumps(content, ensure_ascii=False)[:4000]
    if isinstance(content, list):
        parts = [_kiro_content_text(item) for item in content]
        return "\n".join(p for p in parts if p)
    return str(content)


def _kiro_permission_option_id(options: List[Dict[str, Any]], allow: bool) -> Optional[str]:
    """Select an ACP permission optionId, preferring allow_once to avoid persistent grants."""
    preferred = ("allow_once", "allow_always") if allow else ("reject_once", "reject_always")
    for kind in preferred:
        for opt in options:
            if not isinstance(opt, dict):
                continue
            oid = str(opt.get("optionId") or "").strip()
            if oid and str(opt.get("kind") or "") == kind:
                return oid
    return None


def _run_kiro_acp_turn(
    *, chat: Dict[str, Any], assistant_msg: Dict[str, Any], model_id: str,
    effort: str, access_mode: str, cwd: str, user_text: str,
    attachments: List[Dict[str, Any]], skill_blocks: List[Dict[str, str]],
    run_id: str, run_state: Dict[str, Any], cancel_event: threading.Event,
    checkpoint: Callable[..., None], status_event: Callable[[str], str],
    save_chat_fn: Callable[[Dict[str, Any]], None],
    user_segments: Optional[List[Dict[str, Any]]] = None,
    kiro_account_id: str = "",
) -> Generator[str, None, None]:
    """Run one turn against `kiro-cli acp --agent-engine=v3 --auth-method=cli`."""
    kiro_exe = _resolve_kiro_command()
    target_cwd = cwd if (cwd and os.path.isdir(cwd)) else str(BASE_DIR)
    cmd = [kiro_exe, *_KIRO_ACP_ARGS]
    env = os.environ.copy()
    kiro_home = _resolve_kiro_home(kiro_account_id)
    if kiro_home:
        env["KIRO_HOME"] = kiro_home

    # Log Kiro agent startup attempt
    _incident_logger.info(f"Starting Kiro ACP: model={model_id}, cwd={target_cwd}, account={kiro_account_id or 'default'}")
    
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            cwd=target_cwd,
            env=env,
            creationflags=_CREATE_NO_WINDOW,
        )
        _incident_logger.info(f"Kiro ACP process spawned: pid={proc.pid}, run_id={run_id}")
    except Exception as spawn_exc:
        _incident_logger.error(f"Kiro ACP spawn failed: {spawn_exc}")
        raise

    msg_queue: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()
    stderr_buf: List[str] = []

    def read_stdout() -> None:
        _incident_logger.info(f"Kiro ACP stdout reader started for run_id={run_id}, pid={proc.pid}")
        try:
            assert proc.stdout
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    msg_queue.put(json.loads(line))
                except json.JSONDecodeError:
                    continue
        except Exception as e:
            _incident_logger.error(f"Kiro ACP stdout reader exception for run_id={run_id}: {e}")
        finally:
            msg_queue.put(None)
            _incident_logger.info(f"Kiro ACP stdout reader finished for run_id={run_id}")

    def read_stderr() -> None:
        _incident_logger.info(f"Kiro ACP stderr reader started for run_id={run_id}, pid={proc.pid}")
        try:
            assert proc.stderr
            for line in proc.stderr:
                if len(stderr_buf) < 40:
                    stderr_buf.append(line.rstrip())
        except Exception as e:
            _incident_logger.error(f"Kiro ACP stderr reader exception for run_id={run_id}: {e}")
        finally:
            _incident_logger.info(f"Kiro ACP stderr reader finished for run_id={run_id}")

    threading.Thread(target=read_stdout, daemon=True).start()
    threading.Thread(target=read_stderr, daemon=True).start()

    stdin_lock = threading.Lock()
    next_id = [1]

    def send(payload: Dict[str, Any]) -> None:
        with stdin_lock:
            if not proc.stdin:
                raise RuntimeError("Kiro ACP stdin closed.")
            proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
            proc.stdin.flush()

    def rpc_send(method: str, params: Dict[str, Any]) -> int:
        rid = next_id[0]
        next_id[0] += 1
        send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
        return rid

    def wait_response(expected_id: int, timeout: float = 35.0) -> Dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if cancel_event.is_set():
                raise RuntimeError("Cancelled by user.")
            try:
                msg = msg_queue.get(timeout=min(0.35, max(0.05, deadline - time.monotonic())))
            except queue.Empty:
                continue
            if msg is None:
                detail = "\n".join(stderr_buf[-8:])
                raise RuntimeError(f"Kiro ACP exited unexpectedly. {detail}".strip())
            if "method" in msg and "id" in msg:
                # Unexpected server request during setup: cancel/decline cleanly.
                send({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "Busy initializing session"}})
                continue
            if msg.get("id") == expected_id and "method" not in msg:
                if msg.get("error"):
                    err = msg["error"]
                    raise RuntimeError(str((err or {}).get("message") or err or "Kiro ACP error"))
                return msg.get("result") or {}
        raise TimeoutError(f"Timed out waiting for Kiro ACP response (id={expected_id}).")

    def _append_text_segment(text: str) -> None:
        if not text:
            return
        segs = assistant_msg.setdefault("segments", [])
        if segs and segs[-1].get("type") == "text":
            segs[-1]["text"] = segs[-1].get("text", "") + text
        else:
            segs.append({"type": "text", "text": text})

    def _append_tool_segment(tc_id: str) -> None:
        segs = assistant_msg.setdefault("segments", [])
        if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
            segs.append({"type": "tool", "id": tc_id})

    tool_by_id: Dict[str, Dict[str, Any]] = {}

    def _ensure_tool(update: Dict[str, Any]) -> Dict[str, Any]:
        tid = str(update.get("toolCallId") or f"kiro_{uuid.uuid4().hex[:8]}")
        rec = tool_by_id.get(tid)
        title = str(update.get("title") or "").strip()
        kind = str(update.get("kind") or "").strip()
        raw_input = update.get("rawInput")
        if rec is None:
            rec = {
                "id": tid,
                "name": title or (f"kiro_{kind}" if kind else "Kiro tool"),
                "args": raw_input if isinstance(raw_input, dict) else ({"input": raw_input} if raw_input is not None else {}),
                "status": "running",
                "result": "",
            }
            tool_by_id[tid] = rec
            assistant_msg["tool_calls"].append(rec)
            _append_tool_segment(tid)
        else:
            if title:
                rec["name"] = title
            if isinstance(raw_input, dict) and raw_input:
                rec["args"] = raw_input
        return rec

    def _set_config(sid: str, config_id: str, value: str) -> List[Dict[str, Any]]:
        try:
            rid = rpc_send("session/set_config_option", {"sessionId": sid, "configId": config_id, "value": value})
            res = wait_response(rid, timeout=15.0)
            opts = res.get("configOptions")
            return opts if isinstance(opts, list) else []
        except Exception:
            return []

    def _find_opt(config_options: List[Dict[str, Any]], config_id: str) -> Optional[Dict[str, Any]]:
        for opt in config_options:
            if isinstance(opt, dict) and opt.get("id") == config_id:
                return opt
        return None

    try:
        yield status_event("Connecting to Kiro ACP…")
        init_id = rpc_send("initialize", {
            "protocolVersion": 1,
            "clientCapabilities": {},
            "clientInfo": {"name": "terminal-tui-chat", "version": "1.0.0"},
        })
        wait_response(init_id, timeout=25.0)

        existing_sid = str(chat.get("kiro_session_id") or "").strip()
        session_id = ""
        config_options: List[Dict[str, Any]] = []
        loaded_existing = False
        has_prior_turns = len(chat.get("messages") or []) > 2
        prev_assistant = next(
            (m for m in reversed((chat.get("messages") or [])[:-2]) if isinstance(m, dict) and m.get("role") == "assistant"),
            None,
        )
        prev_was_interrupted = bool(
            prev_assistant and (prev_assistant.get("stopped") or prev_assistant.get("interrupted") or prev_assistant.get("error"))
        )
        load_fail_reason = ""
        load_fail_detail = ""

        if existing_sid:
            yield status_event("Resuming Kiro session…")
            try:
                load_id = rpc_send("session/load", {"sessionId": existing_sid, "cwd": target_cwd, "mcpServers": []})
                load_res = wait_response(load_id, timeout=25.0)
                returned_sid = str(load_res.get("sessionId") or existing_sid).strip()
                disk_count = _kiro_acp_session_transcript_count(kiro_home, existing_sid)
                if returned_sid != existing_sid:
                    load_fail_reason = "session_replaced"
                    load_fail_detail = f"Kiro returned a new session ({returned_sid}) instead of {existing_sid}."
                    session_id = ""
                    chat["kiro_session_id"] = ""
                elif has_prior_turns and disk_count is not None and disk_count == 0:
                    load_fail_reason = "empty_session_history"
                    load_fail_detail = f"Kiro session {existing_sid} had no saved messages on disk."
                    session_id = ""
                    chat["kiro_session_id"] = ""
                else:
                    session_id = existing_sid
                    opts = load_res.get("configOptions")
                    if isinstance(opts, list):
                        config_options = opts
                    loaded_existing = True
            except Exception as load_exc:
                load_fail_reason = "session_load_failed"
                load_fail_detail = str(load_exc)[:240]
                session_id = ""
                chat["kiro_session_id"] = ""

        if not session_id:
            yield status_event("Starting Kiro session…")
            new_id = rpc_send("session/new", {"cwd": target_cwd, "mcpServers": []})
            new_res = wait_response(new_id, timeout=30.0)
            session_id = str(new_res.get("sessionId") or "").strip()
            if not session_id:
                raise RuntimeError("Kiro ACP did not return a sessionId.")
            chat["kiro_session_id"] = session_id
            opts = new_res.get("configOptions")
            if isinstance(opts, list):
                config_options = opts
            save_chat_fn(chat)

        # Configure access posture via Kiro's mode & autopilot options.
        if access_mode == "read":
            updated = _set_config(session_id, "mode", "plan")
            if updated:
                config_options = updated
            updated = _set_config(session_id, "autopilot", "off")
            if updated:
                config_options = updated
        else:
            mode_opt = _find_opt(config_options, "mode")
            if mode_opt and mode_opt.get("currentValue") == "plan":
                updated = _set_config(session_id, "mode", "vibe")
                if updated:
                    config_options = updated
            autopilot_val = "on" if access_mode == "full" else "off"
            updated = _set_config(session_id, "autopilot", autopilot_val)
            if updated:
                config_options = updated

        # Configure model (V3 applies model via session/set_config_option).
        requested_model = model_id.strip()
        if requested_model and requested_model != "default":
            model_opt = _find_opt(config_options, "model")
            current_model = str(model_opt.get("currentValue") or "") if model_opt else ""
            if requested_model != current_model:
                updated = _set_config(session_id, "model", requested_model)
                if updated:
                    config_options = updated

        # Apply effortLevel only if Kiro advertises it for the active model.
        effort_opt = _find_opt(config_options, "effortLevel")
        if effort_opt and effort_opt.get("type") == "select":
            desired = "none" if effort == "off" else effort
            available = [str(o.get("value")) for o in (effort_opt.get("options") or []) if isinstance(o, dict) and o.get("value")]
            if desired in available and desired != str(effort_opt.get("currentValue") or ""):
                _set_config(session_id, "effortLevel", desired)

        # Build ACP prompt content blocks.
        prompt_parts: List[str] = []
        if not loaded_existing and access_mode != "read":
            prompt_parts.append(
                f"[Shared live browser CLI: `python \"{BASE_DIR / 'tui_browser.py'}\" "
                "<open URL|snap|click @eN|type @eN TEXT [--submit]|eval JS|shot|logs|net>`]"
            )
        if not loaded_existing:
            todo_block = _get_todo_prompt_block(str(chat.get("project") or ""))
            if todo_block:
                prompt_parts.append(todo_block)
            agents_md_block = _get_agents_md_prompt_block()
            if agents_md_block:
                prompt_parts.append(agents_md_block)
        if not loaded_existing and has_prior_turns:
            reseed_block, reseed_count = _build_reseed_context_block(chat)
            if reseed_block:
                prompt_parts.append(
                    "[Session Context Recovery — your previous Kiro ACP session was not active or had no saved history. "
                    "Use the conversation history below to continue seamlessly without asking the user to repeat themselves.]\n\n"
                    + reseed_block
                )
            reason = load_fail_reason or ("recovered_interrupted" if prev_was_interrupted else "new_session_reseeded")
            if load_fail_reason == "session_load_failed":
                summary_msg = f"Kiro ACP session restarted · re-injected {reseed_count} prior messages"
            elif load_fail_reason == "empty_session_history":
                summary_msg = f"Kiro session history was empty on disk · re-injected {reseed_count} prior messages"
            elif load_fail_reason == "session_replaced":
                summary_msg = f"Kiro ACP opened a new session · re-injected {reseed_count} prior messages"
            else:
                summary_msg = f"New Kiro session · re-injected {reseed_count} prior messages"
            notice = {
                "status": "reseeded",
                "provider": "kiro",
                "reason": reason,
                "label": summary_msg,
                "detail": load_fail_detail or summary_msg,
                "reseeded_messages": reseed_count,
                "old_session_id": existing_sid,
                "new_session_id": session_id,
            }
            assistant_msg["context_notice"] = notice
            checkpoint(force=True)
            yield _sse("context_notice", notice)
        elif loaded_existing and prev_was_interrupted and has_prior_turns:
            reseed_block, reseed_count = _build_reseed_context_block(chat, max_msgs=4, max_chars=8000)
            if reseed_block:
                prompt_parts.append(
                    "[Context Check — the previous turn in this chat was interrupted before finishing. "
                    "Ensure you still have full context from these recent turns:]\n\n"
                    + reseed_block
                )
                notice = {
                    "status": "recovered_interrupted",
                    "provider": "kiro",
                    "reason": "prev_turn_interrupted",
                    "label": "Previous turn was interrupted · reinforced recent context",
                    "detail": "The previous Kiro turn stopped or errored before completing, so recent turns were re-attached to keep context intact.",
                    "reseeded_messages": reseed_count,
                    "new_session_id": session_id,
                }
                assistant_msg["context_notice"] = notice
                checkpoint(force=True)
                yield _sse("context_notice", notice)
        for sk in skill_blocks:
            prompt_parts.append(f"--- Active Skill: ${sk['name']} ---\n{sk['content']}")
        for att in attachments:
            if att.get("type") == "text" and att.get("content"):
                prompt_parts.append(
                    f"[Attached file: {att.get('name', 'file')}]\n````\n{att['content']}\n````"
                )
        prompt_blocks: List[Dict[str, Any]] = []
        has_inline_imgs = bool(user_segments and any(isinstance(s, dict) and s.get("type") == "image" for s in user_segments))
        def _load_kiro_image(att: Dict[str, Any]) -> Optional[Dict[str, Any]]:
            if att.get("type") != "image":
                return None
            img_data = str(att.get("data") or "")
            img_path = str(att.get("path") or "")
            if not img_data and img_path and os.path.isfile(img_path):
                try:
                    img_data = base64.b64encode(Path(img_path).read_bytes()).decode("ascii")
                except OSError:
                    img_data = ""
            if not img_data:
                return None
            return {
                "type": "image",
                "data": img_data,
                "mimeType": str(att.get("mime") or "image/png"),
            }

        if has_inline_imgs:
            prefix_text = "\n\n".join(prompt_parts).strip()
            if prefix_text:
                prompt_blocks.append({"type": "text", "text": prefix_text})
            used_att_idxs = set()
            for seg in user_segments or []:
                if not isinstance(seg, dict):
                    continue
                if seg.get("type") == "text":
                    t = str(seg.get("text") or "")
                    if t:
                        prompt_blocks.append({"type": "text", "text": t})
                elif seg.get("type") == "image":
                    idx = seg.get("index")
                    if isinstance(idx, int) and 0 <= idx < len(attachments):
                        used_att_idxs.add(idx)
                        loaded = _load_kiro_image(attachments[idx])
                        if loaded:
                            prompt_blocks.append(loaded)
            for idx, att in enumerate(attachments):
                if idx in used_att_idxs:
                    continue
                loaded = _load_kiro_image(att)
                if loaded:
                    prompt_blocks.append(loaded)
        else:
            if user_text:
                prompt_parts.append(user_text)
            combined_text = "\n\n".join(prompt_parts).strip()
            if combined_text:
                prompt_blocks.append({"type": "text", "text": combined_text})
            for att in attachments:
                loaded = _load_kiro_image(att)
                if loaded:
                    prompt_blocks.append(loaded)
        if not prompt_blocks:
            prompt_blocks.append({"type": "text", "text": "Continue."})

        prompt_id = rpc_send("session/prompt", {"sessionId": session_id, "prompt": prompt_blocks})
        yield status_event(f"Kiro is thinking with {requested_model or 'auto'}…")

        cancel_sent = False
        while True:
            if cancel_event.is_set() and not cancel_sent:
                cancel_sent = True
                try:
                    send({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": session_id}})
                except Exception:
                    pass
            try:
                msg = msg_queue.get(timeout=0.35)
            except queue.Empty:
                continue
            if msg is None:
                if not cancel_event.is_set():
                    detail = "\n".join(stderr_buf[-8:])
                    raise RuntimeError(f"Kiro ACP closed before finishing the turn. {detail}".strip())
                break

            method = str(msg.get("method") or "")
            params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

            # Final response to session/prompt
            if not method and msg.get("id") == prompt_id:
                if msg.get("error"):
                    err = msg["error"]
                    raise RuntimeError(str((err or {}).get("message") or err or "Kiro prompt failed."))
                break

            # Server -> client permission requests
            if method == "session/request_permission" and "id" in msg:
                req_id = msg["id"]
                options = params.get("options") if isinstance(params.get("options"), list) else []
                tc_info = params.get("toolCall") if isinstance(params.get("toolCall"), dict) else {}

                if access_mode == "full" or run_state.get("allow_all"):
                    oid = _kiro_permission_option_id(options, allow=True)
                    if oid:
                        send({"jsonrpc": "2.0", "id": req_id, "result": {"outcome": {"outcome": "selected", "optionId": oid}}})
                        continue
                if access_mode == "read":
                    oid = _kiro_permission_option_id(options, allow=False)
                    if oid:
                        send({"jsonrpc": "2.0", "id": req_id, "result": {"outcome": {"outcome": "selected", "optionId": oid}}})
                    else:
                        send({"jsonrpc": "2.0", "id": req_id, "result": {"outcome": {"outcome": "cancelled"}}})
                    continue

                # Ask mode (or full mode when Kiro only offered allow_always): ask user inline.
                rec = _ensure_tool(tc_info) if tc_info else {
                    "id": f"kiro_perm_{uuid.uuid4().hex[:8]}",
                    "name": "Kiro permission",
                    "args": {},
                    "status": "running",
                    "result": "",
                }
                if rec["id"] not in tool_by_id:
                    tool_by_id[rec["id"]] = rec
                    assistant_msg["tool_calls"].append(rec)
                    _append_tool_segment(rec["id"])
                approval_id = f"ap_{uuid.uuid4().hex[:8]}"
                ev = threading.Event()
                with _ACTIVE_RUNS_LOCK:
                    run_state["approvals"][approval_id] = {"event": ev, "decision": "deny"}
                rec["status"] = "waiting_approval"
                rec["approval_id"] = approval_id
                checkpoint(force=True)
                yield _sse("approval_required", {"run_id": run_id, "approval_id": approval_id, "tool_call": rec})
                while not ev.wait(0.25):
                    if cancel_event.is_set():
                        break
                with _ACTIVE_RUNS_LOCK:
                    decision = run_state["approvals"].pop(approval_id, {"decision": "deny"}).get("decision")
                allowed = decision == "allow" and not cancel_event.is_set()
                oid = _kiro_permission_option_id(options, allow=allowed)
                if cancel_event.is_set() or not oid:
                    send({"jsonrpc": "2.0", "id": req_id, "result": {"outcome": {"outcome": "cancelled"}}})
                else:
                    send({"jsonrpc": "2.0", "id": req_id, "result": {"outcome": {"outcome": "selected", "optionId": oid}}})
                rec["status"] = "running" if allowed else "denied"
                rec.pop("approval_id", None)
                if not allowed:
                    rec["result"] = rec.get("result") or "Denied by user."
                checkpoint(force=True)
                yield _sse("tool_start" if allowed else "tool_result", rec)
                continue

            # Other unexpected server -> client requests
            if method and "id" in msg:
                send({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": f"Unsupported client request: {method}"}})
                continue

            if method != "session/update":
                continue

            update = params.get("update") if isinstance(params.get("update"), dict) else {}
            kind = str(update.get("sessionUpdate") or "")
            if kind == "agent_message_chunk":
                content = update.get("content") if isinstance(update.get("content"), dict) else {}
                delta = str(content.get("text") or "") if content.get("type") == "text" else _kiro_content_text(content)
                if delta:
                    assistant_msg["content"] += delta
                    _append_text_segment(delta)
                    assistant_msg["status_text"] = ""
                    checkpoint()
                    yield _sse("token", {"text": delta})
            elif kind == "agent_thought_chunk":
                content = update.get("content") if isinstance(update.get("content"), dict) else {}
                thought = str(content.get("text") or "").strip()
                if thought:
                    yield status_event(f"Thinking: {thought[:90]}")
            elif kind in ("tool_call", "tool_call_update"):
                rec = _ensure_tool(update)
                status = str(update.get("status") or "").lower()
                raw_out = update.get("rawOutput")
                content_txt = _kiro_content_text(update.get("content"))
                if content_txt:
                    rec["result"] = content_txt[:24000]
                elif raw_out is not None and raw_out != "":
                    rec["result"] = (
                        json.dumps(raw_out, ensure_ascii=False)[:24000]
                        if isinstance(raw_out, (dict, list))
                        else str(raw_out)[:24000]
                    )
                if status in ("completed", "done"):
                    if rec.get("status") != "denied":
                        rec["status"] = "done"
                        _mark_tool_end(rec)
                    checkpoint(force=True)
                    yield _sse("tool_result", rec)
                elif status in ("failed", "error"):
                    if rec.get("status") != "denied":
                        rec["status"] = "error"
                        _mark_tool_end(rec)
                    checkpoint(force=True)
                    yield _sse("tool_result", rec)
                else:
                    if rec.get("status") != "waiting_approval":
                        rec["status"] = "running"
                        _mark_tool_start(rec)
                    checkpoint(force=True)
                    yield _sse("tool_start", rec)
    finally:
        if cancel_event.is_set():
            _terminate_process_tree(proc)
        else:
            try:
                if proc.stdin:
                    proc.stdin.close()
                proc.wait(timeout=1.5)
            except Exception:
                _terminate_process_tree(proc)


# ---------------------------------------------------------------------------
# Gemini CLI Proxy Streaming Helpers
# ---------------------------------------------------------------------------

def _sse(event: str, data: Dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _effort_to_thinking_budget(effort: str) -> Optional[int]:
    return {"low": 1024, "medium": 4096, "high": 12288, "xhigh": 24576, "max": 32768}.get((effort or "").lower())


def _get_todo_prompt_block(project_name: str) -> str:
    if not project_name:
        return ""
    try:
        from todo_backend import get_todo_summary_for_prompt
        return get_todo_summary_for_prompt(project_name)
    except Exception:
        return ""


def _get_agents_md_prompt_block() -> str:
    try:
        from agents_md_backend import get_agents_md_for_prompt
        return get_agents_md_for_prompt()
    except Exception:
        return ""


def _build_system_instruction(project: Dict[str, Any], chat: Dict[str, Any], skill_blocks: List[Dict[str, str]]) -> str:
    cfg = _load_chat_config()
    base = str(cfg.get("system_prompt") or DEFAULT_CHAT_CONFIG["system_prompt"]).strip()
    parts = [
        base,
        (
            f"Active project: {project['name']}\n"
            f"Workspace root: {project['path'] or '(no folder set)'}\n"
            f"OS: {os.name} ({'Windows' if os.name == 'nt' else 'POSIX'})\n"
            f"Current date/time: {dt.datetime.now().strftime('%Y-%m-%d %H:%M')}"
        ),
    ]
    if chat.get("access_mode") == "read":
        parts.append("Access mode: READ-ONLY. Do not modify files or execute destructive commands.")
    if chat.get("access_mode") != "read":
        parts.append(
            f"Shared live browser CLI: `python \"{BASE_DIR / 'tui_browser.py'}\" "
            "<open URL|snap|click @eN|type @eN TEXT [--submit]|eval JS|shot|logs|net>`. "
            "It controls the exact same browser tab shown in Terminal TUI's right-side Browser panel."
        )
    todo_block = _get_todo_prompt_block(str(project.get("name") or ""))
    if todo_block:
        parts.append(todo_block)
    agents_md_block = _get_agents_md_prompt_block()
    if agents_md_block:
        parts.append(agents_md_block)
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
            atts = msg.get("attachments") or []
            segs = msg.get("segments") or []
            has_inline_imgs = bool(segs and any(isinstance(s, dict) and s.get("type") == "image" for s in segs))
            if has_inline_imgs:
                for att in atts:
                    if att.get("type") == "text" and att.get("content"):
                        parts.append({
                            "text": f"[Attached file: {att.get('name', 'file')}]\n```\n{att['content']}\n```"
                        })
                used_idxs = set()
                for seg in segs:
                    if not isinstance(seg, dict):
                        continue
                    if seg.get("type") == "text":
                        t = str(seg.get("text") or "")
                        if t:
                            parts.append({"text": t})
                    elif seg.get("type") == "image":
                        idx = seg.get("index")
                        if isinstance(idx, int) and 0 <= idx < len(atts):
                            used_idxs.add(idx)
                            att = atts[idx]
                            if att.get("type") == "image" and att.get("data"):
                                parts.append({
                                    "inlineData": {
                                        "mimeType": att.get("mime") or "image/png",
                                        "data": att["data"],
                                    }
                                })
                for idx, att in enumerate(atts):
                    if idx in used_idxs:
                        continue
                    if att.get("type") == "image" and att.get("data"):
                        parts.append({
                            "inlineData": {
                                "mimeType": att.get("mime") or "image/png",
                                "data": att["data"],
                            }
                        })
            else:
                for att in atts:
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


def _get_gemini_tool_decls(enabled_tools: List[str], access_mode: str) -> List[Dict[str, Any]]:
    loader = _DEPS.get("load_gemini_cli_tools")
    if not loader:
        return []
    gcli = loader()
    enabled_set = set(enabled_tools)
    decls = []
    for name, decl in gcli.FUNCTIONS.items():
        if name not in enabled_set:
            continue
        if access_mode == "read" and name in MUTATING_OR_EXEC_TOOLS:
            continue
        decls.append(decl)
    return [{"functionDeclarations": decls}] if decls else []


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
                    yield json.loads(joined)
                continue
            if line.startswith("data:"):
                data_buf.append(line[5:].strip())
            elif line.startswith("{"):
                yield json.loads(line)
        if data_buf:
            joined = "\n".join(data_buf)
            if joined != "[DONE]":
                yield json.loads(joined)


def _extract_auto_title(text: str) -> str:
    clean = re.sub(r"\s+", " ", (text or "").strip())
    if not clean:
        return "New chat"
    return clean if len(clean) <= 46 else clean[:43].rstrip() + "..."


def _format_thread_context(
    project_name: str,
    chat: Dict[str, Any],
    path: Optional[Path] = None,
    max_chars: int = 80000,
) -> str:
    """Serialize another chat thread into readable Markdown context for any AI provider."""
    title = str(chat.get("title") or "Untitled chat")
    model = str(chat.get("model") or "")
    updated = str(chat.get("updated_at") or "")
    header_lines = [
        f"# Referenced Thread: {title}",
        f"- Project: {project_name}",
        f"- Thread ID: {chat.get('id') or ''}",
    ]
    if model:
        header_lines.append(f"- Model: {model}")
    if updated:
        header_lines.append(f"- Updated: {updated}")
    if path:
        header_lines.append(f"- Source JSON: {path}")
    header_lines.append(
        "\nThe transcript below was copied from another conversation thread for reference. "
        "If you have file tools and need full untruncated tool outputs, inspect the Source JSON path above."
    )
    parts = ["\n".join(header_lines)]
    if chat.get("summary"):
        parts.append(f"## Existing Summary\n{str(chat['summary']).strip()}")

    msg_blocks: List[str] = []
    for m in (chat.get("messages") or []):
        if not isinstance(m, dict):
            continue
        role = "User" if m.get("role") == "user" else "Assistant"
        body = str(m.get("content") or "").strip()
        tc_lines: List[str] = []
        for tc in (m.get("tool_calls") or []):
            if not isinstance(tc, dict):
                continue
            tname = str(tc.get("name") or "tool")
            tstatus = str(tc.get("status") or "done")
            targs = json.dumps(tc.get("args") or {}, ensure_ascii=False)
            if len(targs) > 300:
                targs = targs[:300] + "..."
            tres = str(tc.get("result") or "").strip()
            if len(tres) > 800:
                tres = tres[:800] + "\n...[truncated]"
            entry = f"- Tool `{tname}` ({tstatus}) args={targs}"
            if tres:
                entry += f"\n  result: {tres}"
            tc_lines.append(entry)
        block_parts = [f"### {role}"]
        if tc_lines:
            block_parts.append("\n".join(tc_lines))
        if body:
            block_parts.append(body)
        if len(block_parts) > 1:
            msg_blocks.append("\n".join(block_parts))

    if msg_blocks:
        transcript = "\n\n".join(msg_blocks)
        if len(transcript) > max_chars:
            head = max_chars // 4
            tail = max_chars - head - 140
            transcript = (
                transcript[:head]
                + "\n\n...[middle of transcript omitted for length — read Source JSON for full details]...\n\n"
                + transcript[-tail:]
            )
        parts.append("## Transcript\n" + transcript)
    else:
        parts.append("(This referenced thread has no messages yet.)")
    return "\n\n".join(parts)


def _format_element_context(el: Dict[str, Any]) -> str:
    """Format a compact picked DOM element descriptor into structured context for the AI."""
    tag = str(el.get("tag") or "element")
    role = str(el.get("role") or "")
    selector = str(el.get("selector") or tag)
    url = str(el.get("url") or "")
    lines = [f"# Picked Browser Element: <{tag}>"]
    if url:
        lines.append(f"- Page URL: {url}")
    if el.get("title"):
        lines.append(f"- Page Title: {el['title']}")
    lines.append(f"- Selector: `{selector}`" + (f' (role="{role}")' if role else ""))
    rect = el.get("rect") or {}
    if isinstance(rect, dict) and rect.get("width") and rect.get("height"):
        lines.append(f"- Bounds: {rect['width']}x{rect['height']} at ({rect.get('x', 0)}, {rect.get('y', 0)})")
    if el.get("text"):
        lines.append(f"- Text: {str(el['text'])[:300]}")
    styles = el.get("styles") or {}
    if isinstance(styles, dict) and styles:
        st_str = ", ".join(f"{k}: {v}" for k, v in styles.items() if v)
        if st_str:
            lines.append(f"- Computed styles: {st_str}")
    if el.get("outerHTML"):
        lines.append(f"- HTML:\n```html\n{str(el['outerHTML'])[:1200]}\n```")
    errs = el.get("recent_errors") or []
    if isinstance(errs, list) and errs:
        lines.append("- Recent console errors:")
        for er in errs[:5]:
            txt = er.get("text") if isinstance(er, dict) else str(er)
            if txt:
                lines.append(f"  - {str(txt)[:300]}")
    return "\n".join(lines)


def _normalize_element_descriptor(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Keep only lightweight JSON-safe fields when storing a picked element on a message."""
    img_raw = raw.get("image") if isinstance(raw.get("image"), dict) else None
    image_meta = None
    if img_raw and img_raw.get("url"):
        image_meta = {
            "name": str(img_raw.get("name") or "element.png"),
            "url": str(img_raw.get("url") or ""),
            "path": str(img_raw.get("path") or ""),
            "mime": str(img_raw.get("mime") or "image/png"),
            "size": int(img_raw.get("size") or 0),
        }
    selector = str(raw.get("selector") or raw.get("tag") or "element")[:240]
    tag = str(raw.get("tag") or "element")[:40]
    desc: Dict[str, Any] = {
        "type": "element",
        "id": str(raw.get("id") or f"el_{uuid.uuid4().hex[:8]}"),
        "tag": tag,
        "role": str(raw.get("role") or "")[:40],
        "selector": selector,
        "name": f"<{tag}> {selector}"[:120],
        "url": str(raw.get("url") or "")[:400],
        "title": str(raw.get("title") or "")[:160],
        "text": str(raw.get("text") or "")[:300],
        "outerHTML": str(raw.get("outerHTML") or "")[:1200],
        "rect": raw.get("rect") if isinstance(raw.get("rect"), dict) else {},
        "styles": raw.get("styles") if isinstance(raw.get("styles"), dict) else {},
        "recent_errors": [
            {"level": str(e.get("level") or "error"), "text": str(e.get("text") or "")[:300]}
            if isinstance(e, dict) else {"level": "error", "text": str(e)[:300]}
            for e in (raw.get("recent_errors") or [])[:5]
        ],
    }
    if image_meta:
        desc["image"] = image_meta
    return desc


def _hydrate_thread_attachments(
    atts: List[Dict[str, Any]],
    max_chars_per_thread: int = 40000,
) -> List[Dict[str, Any]]:
    """Expand compact saved thread and element reference descriptors for the model."""
    out: List[Dict[str, Any]] = []
    for att in atts:
        if not isinstance(att, dict):
            continue
        atype = att.get("type")
        if atype == "element":
            out.append({
                "type": "text",
                "name": str(att.get("name") or "Picked element"),
                "content": _format_element_context(att),
            })
            img = att.get("image") if isinstance(att.get("image"), dict) else None
            img_path = str(img.get("path") or "") if img else ""
            if img and img_path and os.path.isfile(img_path):
                try:
                    raw_b = Path(img_path).read_bytes()
                    out.append({
                        "type": "image",
                        "name": str(img.get("name") or "element.png"),
                        "path": img_path,
                        "mime": str(img.get("mime") or "image/png"),
                        "size": len(raw_b),
                        "data": base64.b64encode(raw_b).decode("ascii"),
                    })
                except OSError:
                    pass
            continue
        if atype != "thread":
            out.append(att)
            continue
        ref_proj_name = str(att.get("project") or "").strip()
        ref_chat_id = str(att.get("chat_id") or "").strip()
        proj = _find_project(ref_proj_name)
        if not proj or not ref_chat_id:
            continue
        ref_chat = _load_chat(proj["name"], ref_chat_id)
        if not ref_chat:
            continue
        ref_path = _safe_chat_path(proj["name"], ref_chat_id)
        title = str(ref_chat.get("title") or att.get("title") or ref_chat_id)
        out.append({
            "type": "text",
            "name": f"Referenced thread: {title}",
            "path": str(ref_path) if ref_path else "",
            "content": _format_thread_context(proj["name"], ref_chat, ref_path, max_chars=max_chars_per_thread),
        })
    return out


# ---------------------------------------------------------------------------
# Routes (mounted under /api/chat/*)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Per-Turn Workspace Checkpoints (content-addressed blobs + unified diff)
# ---------------------------------------------------------------------------

_CP_LOCK = threading.Lock()
_CP_STAT_CACHE: Dict[str, Tuple[int, int, str, bool]] = {}  # abs_path -> (mtime_ns, size, sha256, is_binary)
_CP_MAX_FILES = 6000
_CP_MAX_FILE_BYTES = 1024 * 1024  # 1 MB per file
_CP_TIME_BUDGET_SEC = 1.6
_CP_MAX_DIFF_CHARS = 60000
_CP_SKIP_NAMES = {
    "agent_session_index_cache.json",
    "tui_runtime_state.json",
    "app.log",
    "incident.log",
    "gemini_proxy.log",
    "ai_usage.json",
    "chat_config.json",
    "hidden_models.json",
    "thumbs.db",
    ".ds_store",
}


def _cp_root(project_name: str) -> Path:
    d = _project_chat_dir(project_name) / "checkpoints"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _cp_blob_path(project_name: str, digest: str) -> Path:
    return _cp_root(project_name) / "_blobs" / digest[:2] / digest


def _cp_turn_path(project_name: str, chat_id: str, turn_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(chat_id or "")):
        return None
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(turn_id or "")):
        return None
    base = _cp_root(project_name).resolve()
    target = (base / chat_id / f"{turn_id}.json").resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _cp_store_blob(project_name: str, digest: str, data: bytes) -> None:
    path = _cp_blob_path(project_name, digest)
    if path.is_file():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{digest}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _cp_read_blob(project_name: str, digest: Optional[str]) -> Optional[bytes]:
    if not digest or not re.fullmatch(r"[a-f0-9]{40,64}", str(digest)):
        return None
    path = _cp_blob_path(project_name, digest)
    try:
        return path.read_bytes() if path.is_file() else None
    except OSError:
        return None


def _turn_may_have_mutated(provider: str, assistant_msg: Dict[str, Any]) -> bool:
    """Return False when a turn made no tool calls that could modify workspace files."""
    tcs = [
        tc for tc in (assistant_msg.get("tool_calls") or [])
        if isinstance(tc, dict)
        and tc.get("status") != "denied"
        and tc.get("name") != "plan_approval"
    ]
    if not tcs:
        return False
    if assistant_msg.get("orchestrated") and isinstance(assistant_msg.get("orchestrate_models"), dict):
        impl_m = str(assistant_msg["orchestrate_models"].get("implement") or "")
        p = _provider_for_model(impl_m) if impl_m else str(provider or "").lower()
    else:
        p = str(provider or "").lower()
    if p in ("gemini", "ollama", "live"):
        return any(tc.get("name") in MUTATING_OR_EXEC_TOOLS for tc in tcs)
    if p == "codex":
        return any(
            tc.get("name") != "codex_web_search"
            and tc.get("name") not in READ_ONLY_SAFE_TOOLS
            for tc in tcs
        )
    if p == "pi":
        return any(str(tc.get("name") or "").lower() not in {"read", "grep", "find", "ls"} for tc in tcs)
    return any(tc.get("name") not in READ_ONLY_SAFE_TOOLS for tc in tcs)


def _cp_scan_manifest(
    project_name: str,
    project_path: str,
    store_blobs: bool = True,
) -> Optional[Dict[str, Dict[str, Any]]]:
    """Scan workspace files into {rel_path: {hash, size, binary}} within strict safety budgets.

    Uses os.scandir() to avoid extra per-file stat syscalls on Windows.
    Returns None if the folder is missing or exceeds the scan time/file budget (e.g. a user home dir).
    """
    if not project_path or not os.path.isdir(project_path):
        return None
    root_str = str(Path(project_path).resolve())
    is_tui_root = (root_str == str(BASE_DIR.resolve()))
    tui_skip_dirs = {"Project_data", "chat_uploads"}
    manifest: Dict[str, Dict[str, Any]] = {}
    deadline = time.monotonic() + _CP_TIME_BUDGET_SEC
    scanned = 0
    stack: List[Tuple[str, str]] = [(root_str, "")]

    while stack:
        if time.monotonic() > deadline:
            return None
        cur_dir, rel_prefix = stack.pop()
        is_root_dir = (cur_dir == root_str)
        try:
            with os.scandir(cur_dir) as entries:
                for entry in entries:
                    name = entry.name
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if name in SKIP_DIRS:
                                continue
                            if is_tui_root and is_root_dir and name in tui_skip_dirs:
                                continue
                            child_rel = f"{rel_prefix}/{name}" if rel_prefix else name
                            stack.append((entry.path, child_rel))
                            continue
                        if not entry.is_file(follow_symlinks=False):
                            continue
                    except OSError:
                        continue

                    if name.lower() in _CP_SKIP_NAMES or name.endswith(".tmp"):
                        continue
                    scanned += 1
                    if scanned > _CP_MAX_FILES or (scanned % 128 == 0 and time.monotonic() > deadline):
                        return None
                    try:
                        st = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if st.st_size > _CP_MAX_FILE_BYTES:
                        continue
                    abs_key = entry.path
                    rel = f"{rel_prefix}/{name}" if rel_prefix else name
                    with _CP_LOCK:
                        cached = _CP_STAT_CACHE.get(abs_key)
                    if cached and cached[0] == st.st_mtime_ns and cached[1] == st.st_size:
                        digest, is_bin = cached[2], cached[3]
                        if store_blobs and not _cp_blob_path(project_name, digest).is_file():
                            try:
                                data = Path(abs_key).read_bytes()
                            except OSError:
                                continue
                            _cp_store_blob(project_name, digest, data)
                    else:
                        try:
                            data = Path(abs_key).read_bytes()
                        except OSError:
                            continue
                        is_bin = b"\x00" in data[:4096]
                        digest = hashlib.sha256(data).hexdigest()
                        with _CP_LOCK:
                            if len(_CP_STAT_CACHE) > 40000:
                                evict_count = len(_CP_STAT_CACHE) // 4
                                for old_k in list(_CP_STAT_CACHE.keys())[:evict_count]:
                                    _CP_STAT_CACHE.pop(old_k, None)
                            _CP_STAT_CACHE[abs_key] = (st.st_mtime_ns, st.st_size, digest, is_bin)
                        if store_blobs:
                            _cp_store_blob(project_name, digest, data)
                    manifest[rel] = {"hash": digest, "size": st.st_size, "binary": is_bin}
        except OSError:
            continue
    return manifest


def _cp_line_stats(before_bytes: Optional[bytes], after_bytes: Optional[bytes], is_bin: bool) -> Tuple[int, int]:
    if is_bin:
        return 0, 0
    b_lines = before_bytes.decode("utf-8", errors="replace").splitlines() if before_bytes is not None else []
    a_lines = after_bytes.decode("utf-8", errors="replace").splitlines() if after_bytes is not None else []
    if before_bytes is None:
        return len(a_lines), 0
    if after_bytes is None:
        return 0, len(b_lines)
    ins = 0
    dels = 0
    for line in difflib.unified_diff(b_lines, a_lines, n=0):
        if line.startswith("+++") or line.startswith("---"):
            continue
        if line.startswith("+"):
            ins += 1
        elif line.startswith("-"):
            dels += 1
    return ins, dels


def _cp_finalize_turn(
    project_name: str,
    project_path: str,
    chat_id: str,
    turn_id: str,
    before_manifest: Optional[Dict[str, Dict[str, Any]]],
) -> Optional[Dict[str, Any]]:
    """Diff post-turn workspace against baseline; persist turn.json if files changed."""
    if before_manifest is None:
        return None
    after_manifest = _cp_scan_manifest(project_name, project_path, store_blobs=True)
    if after_manifest is None:
        return None

    all_paths = sorted(set(before_manifest.keys()) | set(after_manifest.keys()))
    changed_files: List[Dict[str, Any]] = []
    total_ins = 0
    total_dels = 0

    for rel in all_paths:
        b = before_manifest.get(rel)
        a = after_manifest.get(rel)
        if b and a and b["hash"] == a["hash"]:
            continue
        if b is None and a is not None:
            status = "added"
            is_bin = bool(a["binary"])
            b_bytes = None
            a_bytes = _cp_read_blob(project_name, a["hash"])
            b_hash, a_hash = None, a["hash"]
        elif b is not None and a is None:
            status = "deleted"
            is_bin = bool(b["binary"])
            b_bytes = _cp_read_blob(project_name, b["hash"])
            a_bytes = None
            b_hash, a_hash = b["hash"], None
        else:
            status = "modified"
            is_bin = bool((b and b["binary"]) or (a and a["binary"]))
            b_bytes = _cp_read_blob(project_name, b["hash"]) if b else None
            a_bytes = _cp_read_blob(project_name, a["hash"]) if a else None
            b_hash, a_hash = (b["hash"] if b else None), (a["hash"] if a else None)

        ins, dels = _cp_line_stats(b_bytes, a_bytes, is_bin)
        total_ins += ins
        total_dels += dels
        changed_files.append({
            "path": rel,
            "status": status,
            "before_hash": b_hash,
            "after_hash": a_hash,
            "insertions": ins,
            "deletions": dels,
            "binary": is_bin,
            "reverted": False,
        })

    if not changed_files:
        return None

    record = {
        "turn_id": turn_id,
        "project": project_name,
        "chat_id": chat_id,
        "created_at": _now_iso(),
        "reverted": False,
        "total_insertions": total_ins,
        "total_deletions": total_dels,
        "files": changed_files,
    }
    turn_path = _cp_turn_path(project_name, chat_id, turn_id)
    if turn_path:
        with _CP_LOCK:
            _atomic_write_json(turn_path, record, compact=True)
    return _cp_summary(record)


def _cp_summary(record: Dict[str, Any]) -> Dict[str, Any]:
    files = record.get("files") or []
    return {
        "turn_id": str(record.get("turn_id") or ""),
        "file_count": len(files),
        "insertions": int(record.get("total_insertions") or 0),
        "deletions": int(record.get("total_deletions") or 0),
        "reverted": bool(record.get("reverted", False)),
        "files": [
            {
                "path": str(f.get("path") or ""),
                "status": str(f.get("status") or "modified"),
                "insertions": int(f.get("insertions") or 0),
                "deletions": int(f.get("deletions") or 0),
                "binary": bool(f.get("binary", False)),
                "reverted": bool(f.get("reverted", False)),
            }
            for f in files
        ],
    }


def _cp_apply_state(
    project_name: str,
    project_path: str,
    chat_id: str,
    turn_id: str,
    mode: str,
    only_files: Optional[List[str]] = None,
) -> Tuple[Optional[Dict[str, Any]], List[str], List[str], List[str]]:
    """Undo ('undo') or redo ('redo') saved files for a turn without touching unrelated edits."""
    turn_path = _cp_turn_path(project_name, chat_id, turn_id)
    if not turn_path or not turn_path.is_file():
        return None, [], [], []
    record = _read_json(turn_path)
    if not isinstance(record, dict):
        return None, [], [], []

    root = Path(project_path).resolve()
    only_set = {str(p).replace("\\", "/") for p in only_files} if only_files else None
    restored: List[str] = []
    removed: List[str] = []
    skipped: List[str] = []

    for f in (record.get("files") or []):
        rel = str(f.get("path") or "").replace("\\", "/")
        if only_set is not None and rel not in only_set:
            continue
        target = (root / rel).resolve()
        try:
            target.relative_to(root)
        except ValueError:
            skipped.append(rel)
            continue

        status = str(f.get("status") or "modified")
        target_hash = f.get("before_hash") if mode == "undo" else f.get("after_hash")
        should_delete = (mode == "undo" and status == "added") or (mode == "redo" and status == "deleted")

        try:
            if should_delete:
                if target.is_file() or target.is_symlink():
                    target.unlink()
                removed.append(rel)
                f["reverted"] = (mode == "undo")
            else:
                blob = _cp_read_blob(project_name, target_hash)
                if blob is None:
                    skipped.append(rel)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(blob)
                restored.append(rel)
                f["reverted"] = (mode == "undo")
            with _CP_LOCK:
                _CP_STAT_CACHE.pop(str(target), None)
        except OSError:
            skipped.append(rel)

    all_files = record.get("files") or []
    record["reverted"] = bool(all_files) and all(bool(f.get("reverted")) for f in all_files)
    with _CP_LOCK:
        _atomic_write_json(turn_path, record, compact=True)

    summary = _cp_summary(record)
    chat = _load_chat(project_name, chat_id)
    if chat:
        for m in (chat.get("messages") or []):
            if m.get("id") == turn_id:
                m["checkpoint"] = summary
                _save_chat(chat, merge_external_meta=True)
                break
    return summary, restored, removed, skipped


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/turns/<turn_id>/diff", methods=["GET"])
def api_chat_turn_diff(project: str, chat_id: str, turn_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    turn_path = _cp_turn_path(proj["name"], chat_id, turn_id)
    if not turn_path or not turn_path.is_file():
        return jsonify({"error": "Checkpoint not found"}), 404
    record = _read_json(turn_path)
    if not isinstance(record, dict):
        return jsonify({"error": "Checkpoint data is unreadable"}), 500

    wanted_file = str(request.args.get("file") or "").replace("\\", "/").strip()
    out_files = []
    for f in (record.get("files") or []):
        rel = str(f.get("path") or "")
        if wanted_file and rel != wanted_file:
            continue
        is_bin = bool(f.get("binary"))
        diff_text = ""
        if not is_bin:
            b_bytes = _cp_read_blob(proj["name"], f.get("before_hash"))
            a_bytes = _cp_read_blob(proj["name"], f.get("after_hash"))
            b_lines = b_bytes.decode("utf-8", errors="replace").splitlines() if b_bytes is not None else []
            a_lines = a_bytes.decode("utf-8", errors="replace").splitlines() if a_bytes is not None else []
            from_lbl = "/dev/null" if f.get("status") == "added" else f"a/{rel}"
            to_lbl = "/dev/null" if f.get("status") == "deleted" else f"b/{rel}"
            diff_text = "\n".join(difflib.unified_diff(b_lines, a_lines, fromfile=from_lbl, tofile=to_lbl, lineterm="", n=3))
            if len(diff_text) > _CP_MAX_DIFF_CHARS:
                diff_text = diff_text[:_CP_MAX_DIFF_CHARS] + "\n... (diff truncated)"
        out_files.append({
            "path": rel,
            "status": str(f.get("status") or "modified"),
            "insertions": int(f.get("insertions") or 0),
            "deletions": int(f.get("deletions") or 0),
            "binary": is_bin,
            "reverted": bool(f.get("reverted", False)),
            "diff": diff_text,
        })
    return jsonify({
        "turn_id": turn_id,
        "reverted": bool(record.get("reverted", False)),
        "total_insertions": int(record.get("total_insertions") or 0),
        "total_deletions": int(record.get("total_deletions") or 0),
        "files": out_files,
    })


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/turns/<turn_id>/undo", methods=["POST"])
def api_chat_turn_undo(project: str, chat_id: str, turn_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    only_files = data.get("files") if isinstance(data.get("files"), list) else None
    summary, restored, removed, skipped = _cp_apply_state(
        proj["name"], proj["path"], chat_id, turn_id, "undo", only_files=only_files
    )
    if summary is None:
        return jsonify({"error": "Checkpoint not found"}), 404
    return jsonify({"ok": True, "checkpoint": summary, "restored": restored, "removed": removed, "skipped": skipped})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/turns/<turn_id>/redo", methods=["POST"])
def api_chat_turn_redo(project: str, chat_id: str, turn_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    only_files = data.get("files") if isinstance(data.get("files"), list) else None
    summary, restored, removed, skipped = _cp_apply_state(
        proj["name"], proj["path"], chat_id, turn_id, "redo", only_files=only_files
    )
    if summary is None:
        return jsonify({"error": "Checkpoint not found"}), 404
    return jsonify({"ok": True, "checkpoint": summary, "restored": restored, "removed": removed, "skipped": skipped})

@chat_bp.route("/api/chat/config", methods=["GET", "POST"])
def api_chat_config():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return jsonify({"error": "Invalid JSON body"}), 400
        return jsonify({"config": _save_chat_config(data)})
    return jsonify({"config": _load_chat_config()})


@chat_bp.route("/api/chat/snippets/reorder", methods=["POST"])
def api_chat_snippets_reorder():
    """Save reordered snippets to json/snippets.json"""
    data = request.get_json(silent=True) or {}
    snippets = data.get("snippets", [])
    
    if not isinstance(snippets, list):
        return jsonify({"error": "snippets must be a list"}), 400
    
    try:
        SNIPPETS_FILE.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write_json(SNIPPETS_FILE, snippets)
        return jsonify({"success": True})
    except Exception as e:
        _incident_logger.error(f"Failed to save snippet order: {e}")
        return jsonify({"error": str(e)}), 500


@chat_bp.route("/api/chat/snippets", methods=["GET", "POST"])
def api_chat_snippets():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        raw_snippets = data.get("snippets") if isinstance(data, dict) else None
        if not isinstance(raw_snippets, list):
            return jsonify({"error": "Expected a list of snippets"}), 400
        cleaned = _normalize_chat_snippets(raw_snippets)
        SNIPPETS_FILE.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write_json(SNIPPETS_FILE, cleaned)
        return jsonify({"ok": True, "snippets": cleaned})
    cfg = _load_chat_config()
    return jsonify({"snippets": _normalize_chat_snippets(cfg.get("chat_snippets"))})


_SAVED_ITEMS_LOCK = threading.RLock()


def _saved_items_path(project_name: str) -> Path:
    return _project_chat_dir(project_name) / "_saved_items.json"


def _load_saved_items(project_name: str) -> List[Dict[str, Any]]:
    with _SAVED_ITEMS_LOCK:
        raw = _read_json(_saved_items_path(project_name), [])
        items = raw.get("items") if isinstance(raw, dict) else raw
        if not isinstance(items, list):
            return []
        out: List[Dict[str, Any]] = []
        for it in items:
            if isinstance(it, dict) and it.get("id") and it.get("content") is not None:
                out.append(it)
        return out


def _save_saved_items(project_name: str, items: List[Dict[str, Any]]) -> None:
    with _SAVED_ITEMS_LOCK:
        _atomic_write_json(_saved_items_path(project_name), {"version": 1, "items": items})


def _auto_saved_title(kind: str, content: str, lang: str = "") -> str:
    lines = [ln.strip() for ln in str(content or "").splitlines() if ln.strip()]
    first = lines[0] if lines else ""
    if kind == "code":
        clean = re.sub(r"^(?://|#|--|/\*|\*)\s*", "", first).strip()
        if clean and len(clean) >= 4:
            return f"{lang}: {clean}"[:72] if lang else clean[:72]
        return f"{lang} snippet" if lang else "Code snippet"
    clean = re.sub(r"^#{1,6}\s+", "", first).replace("**", "").replace("`", "").strip()
    return (clean[:72].rstrip() + ("…" if len(clean) > 72 else "")) or "Saved message"


def _set_message_pinned_flag(project_name: str, chat_id: str, message_id: str, pinned: bool) -> None:
    if not project_name or not chat_id or not message_id:
        return
    src_path, bucket = _locate_chat_any(project_name, chat_id)
    if not src_path or bucket == "trash":
        return
    chat = _read_json(src_path)
    if not isinstance(chat, dict):
        return
    changed = False
    for m in chat.get("messages") or []:
        if isinstance(m, dict) and str(m.get("id") or "") == message_id:
            if pinned:
                if not m.get("pinned"):
                    m["pinned"] = True
                    changed = True
            else:
                if m.pop("pinned", None) is not None:
                    changed = True
            break
    if changed:
        _save_chat(chat, merge_external_meta=True)


@chat_bp.route("/api/chat/projects/<project>/saved", methods=["GET", "POST"])
def api_chat_saved_items(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404

    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        kind = str(data.get("kind") or "message").strip().lower()
        if kind not in ("message", "code"):
            kind = "message"
        content = str(data.get("content") or "")
        if not content.strip():
            return jsonify({"error": "Cannot save empty content"}), 400
        if len(content) > 200_000:
            content = content[:200_000] + "\n...[truncated]"
        lang = str(data.get("lang") or "").strip()[:32]
        chat_id = str(data.get("chat_id") or "").strip()
        chat_title = str(data.get("chat_title") or "Untitled chat").strip()[:120]
        message_id = str(data.get("message_id") or "").strip()
        model = str(data.get("model") or "").strip()[:120]
        provider = str(data.get("provider") or (_provider_for_model(model) if model else "")).strip()[:32]
        role = str(data.get("role") or "assistant").strip().lower()
        title = str(data.get("title") or "").strip()[:90] or _auto_saved_title(kind, content, lang)
        raw_tags = data.get("tags") if isinstance(data.get("tags"), list) else []
        tags = []
        for t in raw_tags[:10]:
            ts = re.sub(r"\s+", "-", str(t or "").strip().lstrip("#")).lower()[:28]
            if ts and ts not in tags:
                tags.append(ts)

        content_hash = hashlib.sha1(f"{kind}:{lang}:{content}".encode("utf-8", errors="replace")).hexdigest()[:16]
        with _SAVED_ITEMS_LOCK:
            items = _load_saved_items(proj["name"])
            existing = None
            if kind == "message" and chat_id and message_id:
                existing = next(
                    (it for it in items if it.get("kind") == "message" and it.get("chat_id") == chat_id and it.get("message_id") == message_id),
                    None,
                )
            elif kind == "code":
                existing = next(
                    (it for it in items if it.get("kind") == "code" and it.get("content_hash") == content_hash),
                    None,
                )
            if existing:
                return jsonify({
                    "ok": True,
                    "already_saved": True,
                    "item": existing,
                    "project_count": len(items),
                })

            item = {
                "id": f"sav_{uuid.uuid4().hex[:10]}",
                "kind": kind,
                "project": proj["name"],
                "chat_id": chat_id,
                "chat_title": chat_title,
                "message_id": message_id,
                "role": role,
                "model": model,
                "provider": provider,
                "lang": lang,
                "title": title,
                "content": content,
                "content_hash": content_hash,
                "tags": tags,
                "created_at": _now_iso(),
            }
            items.insert(0, item)
            _save_saved_items(proj["name"], items)

        if kind == "message" and chat_id and message_id:
            _set_message_pinned_flag(proj["name"], chat_id, message_id, True)

        return jsonify({
            "ok": True,
            "already_saved": False,
            "item": item,
            "project_count": len(items),
        }), 201

    scope = str(request.args.get("scope") or "project").strip().lower()
    kind_filter = str(request.args.get("kind") or "all").strip().lower()
    query = str(request.args.get("q") or "").strip().lower()

    project_items = _load_saved_items(proj["name"])
    if scope == "all":
        all_items: List[Dict[str, Any]] = []
        seen_dirs = set()
        for p in _projects_list():
            pname = p["name"]
            cdir = str(_project_chat_dir(pname).resolve()) if _project_chat_dir(pname).exists() else pname
            if cdir in seen_dirs:
                continue
            seen_dirs.add(cdir)
            all_items.extend(_load_saved_items(pname))
        all_items.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
        pool = all_items
    else:
        pool = project_items

    filtered: List[Dict[str, Any]] = []
    for it in pool:
        if kind_filter in ("message", "code") and it.get("kind") != kind_filter:
            continue
        if query:
            hay = " ".join([
                str(it.get("title") or ""),
                str(it.get("content") or ""),
                str(it.get("lang") or ""),
                str(it.get("chat_title") or ""),
                str(it.get("project") or ""),
                " ".join(str(t) for t in (it.get("tags") or [])),
            ]).lower()
            if query not in hay:
                continue
        filtered.append(it)

    return jsonify({
        "items": filtered,
        "project_count": len(project_items),
        "total": len(filtered),
    })


@chat_bp.route("/api/chat/projects/<project>/saved/<item_id>", methods=["PATCH", "DELETE"])
def api_chat_saved_item_detail(project: str, item_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404

    with _SAVED_ITEMS_LOCK:
        items = _load_saved_items(proj["name"])
        idx = next((i for i, it in enumerate(items) if str(it.get("id") or "") == item_id), -1)
        if idx < 0:
            return jsonify({"error": "Saved item not found"}), 404

        if request.method == "DELETE":
            removed = items.pop(idx)
            _save_saved_items(proj["name"], items)
            still_pinned = any(
                it.get("kind") == "message"
                and it.get("chat_id") == removed.get("chat_id")
                and it.get("message_id") == removed.get("message_id")
                for it in items
            )
            if removed.get("kind") == "message" and not still_pinned:
                _set_message_pinned_flag(
                    proj["name"],
                    str(removed.get("chat_id") or ""),
                    str(removed.get("message_id") or ""),
                    False,
                )
            return jsonify({"ok": True, "removed": removed, "project_count": len(items)})

        data = request.get_json(silent=True) or {}
        item = items[idx]
        if "title" in data:
            new_title = str(data.get("title") or "").strip()[:90]
            if new_title:
                item["title"] = new_title
        if "tags" in data and isinstance(data["tags"], list):
            clean_tags = []
            for t in data["tags"][:10]:
                ts = re.sub(r"\s+", "-", str(t or "").strip().lstrip("#")).lower()[:28]
                if ts and ts not in clean_tags:
                    clean_tags.append(ts)
            item["tags"] = clean_tags
        if "content" in data and isinstance(data["content"], str) and data["content"].strip():
            item["content"] = data["content"][:200_000]
        item["updated_at"] = _now_iso()
        _save_saved_items(proj["name"], items)
        return jsonify({"ok": True, "item": item, "project_count": len(items)})


def _refresh_cli_models_background(enabled: Dict[str, bool], account_id: str = "") -> None:
    global _MODELS_BG_REFRESHING
    try:
        tasks: Dict[str, Callable[[], List[Dict[str, Any]]]] = {}
        if enabled.get("codex"):
            tasks["codex"] = lambda: _list_codex_app_server_models(force=True, account_id=account_id)
        if enabled.get("pi"):
            tasks["pi"] = lambda: _list_pi_models(force=True)
        if enabled.get("kiro"):
            tasks["kiro"] = lambda: _list_kiro_models(force=True)
        if tasks:
            results: Dict[str, List[Dict[str, Any]]] = {}
            with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
                futures = {name: pool.submit(fn) for name, fn in tasks.items()}
                for name, fut in futures.items():
                    try:
                        results[name] = fut.result()
                    except Exception:
                        results[name] = []
            if not account_id:
                _save_models_disk_cache(
                    results.get("codex") or list(_CODEX_MODELS_CACHE["models"]),
                    results.get("pi") or list(_PI_MODELS_CACHE["models"]),
                    results.get("kiro") or list(_KIRO_MODELS_CACHE["models"]),
                )
    finally:
        _MODELS_BG_REFRESHING = False


@chat_bp.route("/api/chat/models", methods=["GET"])
def api_chat_models():
    """Return Gemini, Codex app-server, and Pi-native model catalogs."""
    global _MODELS_BG_REFRESHING
    force_refresh = request.args.get("refresh", "").lower() in {"1", "true", "yes"}
    account_id = str(request.args.get("codexAccountId") or "").strip()

    disk_stale = False
    if not force_refresh and not account_id:
        disk_stale = _seed_models_from_disk_cache()

    enabled = _load_chat_config()["enabled_providers"]
    gemini_models: List[Dict[str, Any]] = []
    if enabled["gemini"]:
        seen = set()
        loader = _DEPS.get("load_models_from_usage_counts")
        if loader:
            for m in loader():
                val = str(m.get("val") or "").strip()
                if not val or val in seen:
                    continue
                # Explicitly exclude Gemini_CLI's codex:* models; Codex comes from codex app-server.
                if val.lower().startswith("codex:") or str(m.get("provider") or "").lower() == "codex":
                    continue
                seen.add(val)
                gemini_models.append({
                    "val": val,
                    "label": str(m.get("label") or val),
                    "provider": "gemini",
                    "uses": int(m.get("uses") or 0),
                    "efforts": ["low", "medium", "high", "xhigh"],
                })

    provider_results: Dict[str, List[Dict[str, Any]]] = {"codex": [], "pi": [], "kiro": [], "ollama": []}
    tasks: Dict[str, Callable[[], List[Dict[str, Any]]]] = {}
    if enabled["codex"]:
        with _CODEX_MODELS_LOCK:
            has_codex = bool(_CODEX_MODELS_CACHE["models"]) and not force_refresh and not account_id
        if has_codex:
            provider_results["codex"] = list(_CODEX_MODELS_CACHE["models"])
        else:
            tasks["codex"] = lambda: _list_codex_app_server_models(force=force_refresh, account_id=account_id)
    if enabled["pi"]:
        with _PI_MODELS_LOCK:
            has_pi = bool(_PI_MODELS_CACHE["models"]) and not force_refresh
        if has_pi:
            provider_results["pi"] = list(_PI_MODELS_CACHE["models"])
        else:
            tasks["pi"] = lambda: _list_pi_models(force=force_refresh)
    if enabled["kiro"]:
        with _KIRO_MODELS_LOCK:
            has_kiro = bool(_KIRO_MODELS_CACHE["models"]) and not force_refresh
        if has_kiro:
            provider_results["kiro"] = list(_KIRO_MODELS_CACHE["models"])
        else:
            tasks["kiro"] = lambda: _list_kiro_models(force=force_refresh)
    if enabled["ollama"]:
        tasks["ollama"] = lambda: _list_ollama_models(force=force_refresh)
    if tasks:
        with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
            futures = {name: pool.submit(fn) for name, fn in tasks.items()}
            for name, fut in futures.items():
                try:
                    provider_results[name] = fut.result()
                except Exception:
                    provider_results[name] = []
    codex_models = provider_results["codex"]
    pi_models = provider_results["pi"]
    kiro_models = provider_results["kiro"]
    ollama_models = provider_results["ollama"]
    if not account_id and (force_refresh or any(k in tasks for k in ("codex", "pi", "kiro"))):
        _save_models_disk_cache(codex_models, pi_models, kiro_models)
    elif disk_stale and not account_id and not _MODELS_BG_REFRESHING:
        _MODELS_BG_REFRESHING = True
        threading.Thread(
            target=_refresh_cli_models_background,
            args=(dict(enabled), ""),
            daemon=True,
            name="chat-models-bg-refresh",
        ).start()

    live_models = _list_live_models() if enabled.get("live", True) else []
    ollama_running = False
    ollama_loaded: List[Dict[str, Any]] = []
    if enabled["ollama"]:
        ollama_running = bool(ollama_models) or _is_ollama_running(force=force_refresh)
        ollama_loaded = _list_ollama_loaded_models() if ollama_running else []
    return jsonify({
        "models": gemini_models + codex_models + pi_models + kiro_models + ollama_models + live_models,
        "gemini": gemini_models,
        "codex": codex_models,
        "pi": pi_models,
        "kiro": kiro_models,
        "ollama": ollama_models,
        "live": live_models,
        "ollama_loaded": ollama_loaded,
        "ollama_running": ollama_running,
        "ollama_local": _is_ollama_local_url(_ollama_base_url()),
        "enabled_providers": enabled,
        "codex_source": "app-server",
        "pi_source": "pi-cli",
        "kiro_source": "kiro-acp",
        "ollama_source": "ollama-local",
    })


@chat_bp.route("/api/chat/ollama/loaded", methods=["GET"])
def api_chat_ollama_loaded():
    base_url = _ollama_base_url()
    running = _is_ollama_running()
    return jsonify({
        "running": running,
        "local": _is_ollama_local_url(base_url),
        "loaded": _list_ollama_loaded_models() if running else [],
        "url": base_url,
    })


@chat_bp.route("/api/chat/ollama/start", methods=["POST"])
def api_chat_ollama_start():
    """Start the local Ollama desktop app or headless `ollama serve` process."""
    base_url = _ollama_base_url()
    if not _is_ollama_local_url(base_url):
        return jsonify({"error": f"Configured Ollama URL ({base_url}) is not local; start it on that host."}), 400
    with _OLLAMA_MODELS_LOCK:
        _OLLAMA_MODELS_CACHE["offline_until"] = 0.0
    if _is_ollama_running(force=True):
        return jsonify({
            "ok": True,
            "status": "already_running",
            "running": True,
            "models": _list_ollama_models(force=True),
            "loaded": _list_ollama_loaded_models(),
        })

    data = request.get_json(silent=True) or {}
    requested_mode = str(data.get("mode") or "").strip().lower()
    exes = _find_ollama_executables()
    if requested_mode not in {"app", "serve"}:
        requested_mode = "app" if exes["app"] else "serve"

    if requested_mode == "app" and exes["app"]:
        cmd = [exes["app"]]
        cflags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) if os.name == "nt" else 0
    elif exes["cli"]:
        requested_mode = "serve"
        cmd = [exes["cli"], "serve"]
        cflags = _CREATE_NO_WINDOW | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) if os.name == "nt" else 0
    else:
        return jsonify({"error": "Ollama executable was not found. Make sure Ollama is installed and on PATH."}), 404

    kwargs: Dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
    }
    if os.name == "nt":
        kwargs["creationflags"] = cflags
    else:
        kwargs["start_new_session"] = True

    try:
        subprocess.Popen(cmd, **kwargs)
    except OSError as exc:
        return jsonify({"error": f"Could not start Ollama ({requested_mode}): {exc}"}), 500

    running = False
    for _ in range(28):
        if _is_ollama_running():
            running = True
            break
        time.sleep(0.3)

    with _OLLAMA_MODELS_LOCK:
        _OLLAMA_MODELS_CACHE["fetched_at"] = 0.0
        _OLLAMA_MODELS_CACHE["models"] = []

    return jsonify({
        "ok": True,
        "status": "started" if running else "starting",
        "mode": requested_mode,
        "running": running,
        "models": _list_ollama_models(force=True) if running else [],
        "loaded": _list_ollama_loaded_models() if running else [],
    })


@chat_bp.route("/api/chat/ollama/kill", methods=["POST"])
def api_chat_ollama_kill():
    """Force-terminate Ollama app, server, and any lingering runner processes."""
    base_url = _ollama_base_url()
    if not _is_ollama_local_url(base_url):
        return jsonify({"error": f"Configured Ollama URL ({base_url}) is not local; cannot kill remote processes."}), 400

    killed: List[str] = []
    if os.name == "nt":
        for image_name in ("ollama app.exe", "ollama.exe", "ollama_llama_server.exe"):
            try:
                res = subprocess.run(
                    ["taskkill", "/F", "/T", "/IM", image_name],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=_CREATE_NO_WINDOW,
                    timeout=5,
                    check=False,
                )
                if res.returncode == 0:
                    killed.append(image_name)
            except Exception:
                continue
    else:
        try:
            res = subprocess.run(
                ["pkill", "-9", "-f", "ollama"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
            )
            if res.returncode == 0:
                killed.append("ollama")
        except Exception:
            pass

    with _OLLAMA_MODELS_LOCK:
        _OLLAMA_MODELS_CACHE["fetched_at"] = 0.0
        _OLLAMA_MODELS_CACHE["models"] = []

    time.sleep(0.4)
    running_after = _is_ollama_running()
    return jsonify({
        "ok": True,
        "killed": killed,
        "running": running_after,
        "loaded": _list_ollama_loaded_models() if running_after else [],
    })


@chat_bp.route("/api/chat/ollama/eject", methods=["POST"])
def api_chat_ollama_eject():
    """Unload one Ollama model (or all loaded models) from RAM/VRAM."""
    data = request.get_json(silent=True) or {}
    eject_all = bool(data.get("all"))
    raw_model = str(data.get("model") or "").strip()
    if raw_model.lower().startswith("ollama:"):
        raw_model = raw_model[7:].strip()

    try:
        targets: List[str] = []
        if eject_all or raw_model.lower() == "all":
            targets = [m["name"] for m in _list_ollama_loaded_models()]
        elif raw_model:
            targets = [raw_model]
        else:
            return jsonify({"error": "Specify an Ollama model name or set all=true."}), 400

        ejected: List[str] = []
        errors: List[str] = []
        for target in targets:
            try:
                _unload_ollama_model(target)
                ejected.append(target)
            except Exception as exc:
                errors.append(f"{target}: {exc}")

        if errors and not ejected:
            return jsonify({"error": "; ".join(errors), "loaded": _list_ollama_loaded_models()}), 502

        return jsonify({
            "ok": True,
            "ejected": ejected,
            "errors": errors,
            "loaded": _list_ollama_loaded_models(),
        })
    except requests.exceptions.ConnectionError:
        return jsonify({"error": f"Could not connect to Ollama at {_ollama_base_url()}."}), 502
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@chat_bp.route("/api/chat/tools", methods=["GET"])
def api_chat_tools():
    return jsonify({"tools": _load_tools_catalog()})


@chat_bp.route("/api/chat/skills", methods=["GET"])
def api_chat_skills():
    return jsonify({"skills": _load_skills()})


@chat_bp.route("/api/chat/agents", methods=["GET", "POST"])
def api_chat_agents():
    if request.method == "GET":
        return jsonify({"agents": _load_custom_agents()})
    data = request.get_json(silent=True) or {}
    norm = _normalize_custom_agent(data)
    if not norm:
        return jsonify({"error": "Agent name and instructions are required."}), 400
    with _AGENTS_LOCK:
        agents = _load_custom_agents()
        base_id = norm["id"]
        existing_ids = {a["id"] for a in agents}
        if base_id in existing_ids:
            suffix = 2
            while f"{base_id}-{suffix}" in existing_ids:
                suffix += 1
            norm["id"] = f"{base_id}-{suffix}"
        agents.append(norm)
        _save_custom_agents(agents)
    return jsonify({"ok": True, "agent": norm, "agents": agents}), 201


@chat_bp.route("/api/chat/agents/<agent_id>", methods=["PATCH", "PUT", "DELETE"])
def api_chat_agent_detail(agent_id: str):
    target_id = str(agent_id or "").strip().lower()
    with _AGENTS_LOCK:
        agents = _load_custom_agents()
        idx = next((i for i, a in enumerate(agents) if a["id"].lower() == target_id), -1)
        if idx < 0:
            return jsonify({"error": "Agent not found."}), 404
        if request.method == "DELETE":
            removed = agents.pop(idx)
            _save_custom_agents(agents)
            return jsonify({"ok": True, "removed": removed, "agents": agents})
        data = request.get_json(silent=True) or {}
        cur = dict(agents[idx])
        merged = {
            "id": cur["id"],
            "name": data.get("name", cur["name"]),
            "description": data.get("description", cur.get("description", "")),
            "instructions": data.get("instructions", cur["instructions"]),
            "model": data.get("model", cur.get("model", "")),
            "effort": data.get("effort", cur.get("effort", "")),
            "thread_mode": data.get("thread_mode", cur.get("thread_mode", "current")),
            "created_at": cur.get("created_at") or _now_iso(),
            "updated_at": _now_iso(),
        }
        norm = _normalize_custom_agent(merged)
        if not norm:
            return jsonify({"error": "Agent name and instructions are required."}), 400
        agents[idx] = norm
        _save_custom_agents(agents)
    return jsonify({"ok": True, "agent": norm, "agents": agents})


@chat_bp.route("/api/chat/usage", methods=["GET"])
def api_chat_usage():
    return jsonify(_load_usage_summary())


def _pt_now_date_str() -> str:
    try:
        from zoneinfo import ZoneInfo

        return dt.datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat()
    except Exception:
        now_utc = dt.datetime.now(dt.timezone.utc)
        year = now_utc.year
        march_first = dt.date(year, 3, 1)
        march_first_sunday = 1 + ((6 - march_first.weekday()) % 7)
        dst_start = dt.datetime(year, 3, march_first_sunday + 7, 10, tzinfo=dt.timezone.utc)
        november_first = dt.date(year, 11, 1)
        november_first_sunday = 1 + ((6 - november_first.weekday()) % 7)
        dst_end = dt.datetime(year, 11, november_first_sunday, 9, tzinfo=dt.timezone.utc)
        pacific_offset = dt.timedelta(hours=-7 if dst_start <= now_utc < dst_end else -8)
        return now_utc.astimezone(dt.timezone(pacific_offset)).date().isoformat()


def _load_telemetry_store() -> Dict[str, Any]:
    with _TELEMETRY_LOCK:
        raw = _read_json(TELEMETRY_FILE, {})
        if not isinstance(raw, dict):
            raw = {}
        events = raw.get("events")
        arena_wins = raw.get("arena_wins")
        return {
            "version": 1,
            "events": [e for e in events if isinstance(e, dict)] if isinstance(events, list) else [],
            "arena_wins": [w for w in arena_wins if isinstance(w, dict)] if isinstance(arena_wins, list) else [],
        }


def _save_telemetry_store(store: Dict[str, Any]) -> None:
    with _TELEMETRY_LOCK:
        events = store.get("events") or []
        arena_wins = store.get("arena_wins") or []
        if len(events) > _TELEMETRY_MAX_EVENTS:
            store["events"] = events[-_TELEMETRY_MAX_EVENTS:]
        if len(arena_wins) > _TELEMETRY_MAX_ARENA:
            store["arena_wins"] = arena_wins[-_TELEMETRY_MAX_ARENA:]
        _atomic_write_json(TELEMETRY_FILE, store, compact=True)


def _estimate_turn_io_tokens(
    user_msg: Optional[Dict[str, Any]],
    assistant_msg: Dict[str, Any],
) -> Tuple[int, int]:
    in_tok = _estimate_message_tokens(user_msg) if isinstance(user_msg, dict) else 0
    out_tok = _estimate_tokens(str(assistant_msg.get("content") or ""))
    for tc in (assistant_msg.get("tool_calls") or []):
        if not isinstance(tc, dict):
            continue
        out_tok += _estimate_tokens(json.dumps(tc.get("args") or {}, ensure_ascii=False))
        in_tok += _estimate_tokens(str(tc.get("result") or "")[:4000])
    return in_tok, out_tok


def _build_telemetry_event_dict(
    *,
    event_id: str,
    project_name: str,
    model: str,
    provider: str,
    source: str,
    user_msg: Optional[Dict[str, Any]],
    assistant_msg: Dict[str, Any],
    elapsed_ms: int = 0,
    retries: int = 0,
    is_retry: bool = False,
    error: bool = False,
    stopped: bool = False,
    ts_iso: str = "",
) -> Dict[str, Any]:
    ts_val = str(ts_iso or assistant_msg.get("finished_at") or assistant_msg.get("created_at") or _now_iso())
    date_val = ts_val[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", ts_val) else _pt_now_date_str()
    tcs = [tc for tc in (assistant_msg.get("tool_calls") or []) if isinstance(tc, dict)]
    tool_errors = sum(1 for tc in tcs if str(tc.get("status") or "").lower() in ("error", "failed", "denied"))
    in_tok, out_tok = _estimate_turn_io_tokens(user_msg, assistant_msg)
    clean_model = str(model or assistant_msg.get("model") or "").strip()
    clean_prov = str(provider or assistant_msg.get("provider") or _provider_for_model(clean_model)).strip().lower()
    return {
        "id": str(event_id or f"ev_{uuid.uuid4().hex[:12]}"),
        "ts": ts_val,
        "date": date_val,
        "project": str(project_name or ""),
        "provider": clean_prov or "gemini",
        "model": clean_model or clean_prov or "unknown",
        "source": str(source or "chat"),
        "elapsed_ms": max(0, int(elapsed_ms or assistant_msg.get("elapsed_ms") or 0)),
        "tool_calls": len(tcs),
        "tool_errors": tool_errors,
        "input_tokens": int(in_tok),
        "output_tokens": int(out_tok),
        "error": bool(error or assistant_msg.get("error")),
        "stopped": bool(stopped or assistant_msg.get("stopped") or assistant_msg.get("interrupted")),
        "retries": max(0, int(retries or assistant_msg.get("retries") or 0)),
        "is_retry": bool(is_retry),
    }


def _record_telemetry_event(**kwargs: Any) -> None:
    try:
        ev = _build_telemetry_event_dict(**kwargs)
        with _TELEMETRY_LOCK:
            store = _load_telemetry_store()
            ev_id = ev["id"]
            if ev_id and any(str(existing.get("id") or "") == ev_id for existing in store["events"][-400:]):
                return
            store["events"].append(ev)
            _save_telemetry_store(store)
    except Exception:
        pass


def _record_arena_winner(
    *,
    round_key: str,
    project_name: str,
    model_a: str,
    model_b: str,
    winner_slot: str,
) -> Dict[str, Any]:
    rk = str(round_key or "").strip()[:120]
    with _TELEMETRY_LOCK:
        store = _load_telemetry_store()
        wins = store["arena_wins"]
        if rk:
            wins = [w for w in wins if str(w.get("id") or "") != rk]
        if winner_slot in ("a", "b") and (model_a or model_b):
            winner_model = model_a if winner_slot == "a" else model_b
            loser_model = model_b if winner_slot == "a" else model_a
            now_iso = _now_iso()
            wins.append({
                "id": rk or f"aw_{uuid.uuid4().hex[:10]}",
                "ts": now_iso,
                "date": _pt_now_date_str(),
                "project": str(project_name or ""),
                "winner_model": str(winner_model or "").strip(),
                "winner_provider": _provider_for_model(winner_model),
                "loser_model": str(loser_model or "").strip(),
                "loser_provider": _provider_for_model(loser_model),
            })
        store["arena_wins"] = wins
        _save_telemetry_store(store)
    return {"ok": True, "recorded": winner_slot in ("a", "b"), "total_arena_wins": len(store["arena_wins"])}


def _backfill_telemetry_from_chats() -> Dict[str, int]:
    """Import historical turn metrics from saved active & settled chat JSON files."""
    with _TELEMETRY_LOCK:
        store = _load_telemetry_store()
        seen_ids = {str(e.get("id") or "") for e in store["events"] if e.get("id")}
        added = 0
        skipped = 0
        seen_dirs = set()
        new_events: List[Dict[str, Any]] = []

        for proj in _projects_list():
            pname = proj["name"]
            cdir = _project_chat_dir(pname)
            try:
                dir_key = str(cdir.resolve())
            except OSError:
                dir_key = str(cdir)
            if dir_key in seen_dirs:
                continue
            seen_dirs.add(dir_key)
            for scan_dir in (cdir, cdir / "settled"):
                if not scan_dir.is_dir():
                    continue
                for fp in scan_dir.glob("*.json"):
                    if fp.name.startswith("_"):
                        continue
                    chat = _read_json(fp)
                    if not isinstance(chat, dict) or not chat.get("id"):
                        continue
                    cid = str(chat["id"])
                    msgs = chat.get("messages") or []
                    last_user: Optional[Dict[str, Any]] = None
                    for m in msgs:
                        if not isinstance(m, dict):
                            continue
                        if m.get("role") == "user":
                            last_user = m
                            continue
                        if m.get("role") != "assistant" or m.get("in_progress"):
                            continue
                        mid = str(m.get("id") or "")
                        if not mid:
                            continue
                        ev_id = f"msg:{pname}:{cid}:{mid}"
                        if ev_id in seen_ids:
                            skipped += 1
                            continue
                        model_val = str(m.get("model") or chat.get("model") or "").strip()
                        if not model_val:
                            continue
                        ev = _build_telemetry_event_dict(
                            event_id=ev_id,
                            project_name=pname,
                            model=model_val,
                            provider=str(m.get("provider") or _provider_for_model(model_val)),
                            source="orchestrate" if m.get("orchestrated") else "chat",
                            user_msg=last_user,
                            assistant_msg=m,
                            elapsed_ms=int(m.get("elapsed_ms") or 0),
                            retries=int(m.get("retries") or 0),
                            is_retry=False,
                            error=bool(m.get("error")),
                            stopped=bool(m.get("stopped") or m.get("interrupted")),
                            ts_iso=str(m.get("finished_at") or m.get("created_at") or chat.get("updated_at") or _now_iso()),
                        )
                        seen_ids.add(ev_id)
                        new_events.append(ev)
                        added += 1

        if new_events:
            combined = store["events"] + new_events
            combined.sort(key=lambda e: str(e.get("ts") or ""))
            store["events"] = combined[-_TELEMETRY_MAX_EVENTS:]
            _save_telemetry_store(store)
        return {"added": added, "skipped": skipped, "total": len(store["events"])}


def _percentile(sorted_vals: List[int], pct: float) -> int:
    if not sorted_vals:
        return 0
    if len(sorted_vals) == 1:
        return int(sorted_vals[0])
    pos = (len(sorted_vals) - 1) * max(0.0, min(1.0, pct))
    low = int(pos)
    high = min(len(sorted_vals) - 1, low + 1)
    frac = pos - low
    return int(round(sorted_vals[low] * (1.0 - frac) + sorted_vals[high] * frac))


def _compute_telemetry_summary(project_filter: str = "", range_key: str = "all") -> Dict[str, Any]:
    store = _load_telemetry_store()
    all_events = store["events"]
    all_wins = store["arena_wins"]

    proj_norm = str(project_filter or "").strip().casefold()
    range_norm = str(range_key or "all").strip().lower()
    if range_norm not in ("today", "7d", "30d", "all"):
        range_norm = "all"

    today_pt = _pt_now_date_str()
    cutoff_ts = 0.0
    if range_norm == "7d":
        cutoff_ts = time.time() - 7 * 86400
    elif range_norm == "30d":
        cutoff_ts = time.time() - 30 * 86400

    def _in_range(entry: Dict[str, Any]) -> bool:
        if range_norm == "all":
            return True
        if range_norm == "today":
            return str(entry.get("date") or str(entry.get("ts") or "")[:10]) == today_pt
        entry_ts = _parse_iso_ts(str(entry.get("ts") or ""))
        return entry_ts >= cutoff_ts if entry_ts > 0 else False

    def _in_project(entry: Dict[str, Any]) -> bool:
        if not proj_norm:
            return True
        return str(entry.get("project") or "").strip().casefold() == proj_norm

    filtered_events = [e for e in all_events if _in_range(e) and _in_project(e)]
    filtered_wins = [w for w in all_wins if _in_range(w) and _in_project(w)]

    def _new_bucket() -> Dict[str, Any]:
        return {
            "runs": 0,
            "completed": 0,
            "errors": 0,
            "stopped": 0,
            "retries": 0,
            "retry_runs": 0,
            "tool_calls": 0,
            "tool_errors": 0,
            "input_tokens": 0,
            "output_tokens": 0,
            "total_ms": 0,
            "speed_ms": 0,
            "speed_out_tokens": 0,
            "durations": [],
            "arena_wins": 0,
            "arena_losses": 0,
        }

    def _add_ev(b: Dict[str, Any], ev: Dict[str, Any]) -> None:
        b["runs"] += 1
        err = bool(ev.get("error"))
        stp = bool(ev.get("stopped"))
        dur = max(0, int(ev.get("elapsed_ms") or 0))
        in_tok = max(0, int(ev.get("input_tokens") or 0))
        out_tok = max(0, int(ev.get("output_tokens") or 0))
        retries = max(0, int(ev.get("retries") or 0))
        is_retry = bool(ev.get("is_retry"))

        if err:
            b["errors"] += 1
        elif stp:
            b["stopped"] += 1
        else:
            b["completed"] += 1
            if dur > 0:
                b["durations"].append(dur)
                b["speed_ms"] += dur
                b["speed_out_tokens"] += out_tok

        b["total_ms"] += dur
        b["retries"] += retries
        if retries > 0 or is_retry:
            b["retry_runs"] += 1
        b["tool_calls"] += max(0, int(ev.get("tool_calls") or 0))
        b["tool_errors"] += max(0, int(ev.get("tool_errors") or 0))
        b["input_tokens"] += in_tok
        b["output_tokens"] += out_tok

    def _finalize_bucket(b: Dict[str, Any]) -> Dict[str, Any]:
        durs = sorted(b.pop("durations"))
        denom = b["completed"] + b["errors"]
        err_rate = round((b["errors"] / denom) * 100.0, 1) if denom > 0 else 0.0
        retry_rate = round((b["retry_runs"] / b["runs"]) * 100.0, 1) if b["runs"] > 0 else 0.0
        avg_ms = int(round(sum(durs) / len(durs))) if durs else 0
        med_ms = _percentile(durs, 0.5)
        p95_ms = _percentile(durs, 0.95)
        tok_per_sec = round(b["speed_out_tokens"] / (b["speed_ms"] / 1000.0), 1) if b["speed_ms"] >= 200 else 0.0
        arena_total = b["arena_wins"] + b["arena_losses"]
        win_rate = round((b["arena_wins"] / arena_total) * 100.0, 1) if arena_total > 0 else 0.0
        return {
            "runs": b["runs"],
            "completed": b["completed"],
            "errors": b["errors"],
            "stopped": b["stopped"],
            "retries": b["retries"],
            "retry_runs": b["retry_runs"],
            "error_rate": err_rate,
            "retry_rate": retry_rate,
            "tool_calls": b["tool_calls"],
            "tool_errors": b["tool_errors"],
            "input_tokens": b["input_tokens"],
            "output_tokens": b["output_tokens"],
            "total_tokens": b["input_tokens"] + b["output_tokens"],
            "total_ms": b["total_ms"],
            "avg_ms": avg_ms,
            "median_ms": med_ms,
            "p95_ms": p95_ms,
            "tok_per_sec": tok_per_sec,
            "arena_wins": b["arena_wins"],
            "arena_losses": b["arena_losses"],
            "win_rate": win_rate,
        }

    total_b = _new_bucket()
    prov_buckets: Dict[str, Dict[str, Any]] = {}
    model_buckets: Dict[str, Dict[str, Any]] = {}
    ws_buckets: Dict[str, Dict[str, Any]] = {}

    for ev in filtered_events:
        prov = str(ev.get("provider") or "gemini").lower()
        model = str(ev.get("model") or prov)
        ws = str(ev.get("project") or "Unknown")
        _add_ev(total_b, ev)
        _add_ev(prov_buckets.setdefault(prov, _new_bucket()), ev)
        mb = model_buckets.setdefault(model, {**_new_bucket(), "provider": prov})
        _add_ev(mb, ev)
        _add_ev(ws_buckets.setdefault(ws, _new_bucket()), ev)

    for w in filtered_wins:
        wp = str(w.get("winner_provider") or "").lower()
        wm = str(w.get("winner_model") or "")
        lp = str(w.get("loser_provider") or "").lower()
        lm = str(w.get("loser_model") or "")
        ws = str(w.get("project") or "Unknown")
        total_b["arena_wins"] += 1
        if wp:
            prov_buckets.setdefault(wp, _new_bucket())["arena_wins"] += 1
        if lp:
            prov_buckets.setdefault(lp, _new_bucket())["arena_losses"] += 1
        if wm:
            mb_w = model_buckets.setdefault(wm, {**_new_bucket(), "provider": wp or _provider_for_model(wm)})
            mb_w["arena_wins"] += 1
        if lm:
            mb_l = model_buckets.setdefault(lm, {**_new_bucket(), "provider": lp or _provider_for_model(lm)})
            mb_l["arena_losses"] += 1
        ws_buckets.setdefault(ws, _new_bucket())["arena_wins"] += 1

    totals = _finalize_bucket(total_b)
    totals["arena_matches"] = len(filtered_wins)

    provider_order = ("gemini", "codex", "pi", "kiro", "ollama", "live")
    providers_out = []
    for pname, pb in prov_buckets.items():
        providers_out.append({"provider": pname, **_finalize_bucket(pb)})
    providers_out.sort(key=lambda x: (-x["runs"], provider_order.index(x["provider"]) if x["provider"] in provider_order else 99))

    models_out = []
    for mname, mb in model_buckets.items():
        prov = mb.pop("provider", _provider_for_model(mname))
        models_out.append({"model": mname, "provider": prov, **_finalize_bucket(mb)})
    models_out.sort(key=lambda x: (-x["runs"], x["median_ms"] or 10**9))

    # Mark fastest & most reliable models (prefer models with >=2 completed runs when available)
    speed_pool = [m for m in models_out if m["completed"] >= 2 and m["median_ms"] > 0]
    if not speed_pool:
        speed_pool = [m for m in models_out if m["completed"] >= 1 and m["median_ms"] > 0]
    fastest_model = min(speed_pool, key=lambda m: m["median_ms"])["model"] if speed_pool else ""

    rel_pool = [m for m in models_out if (m["completed"] + m["errors"]) >= 2]
    if not rel_pool:
        rel_pool = [m for m in models_out if (m["completed"] + m["errors"]) >= 1]
    reliable_model = min(rel_pool, key=lambda m: (m["error_rate"], m["retry_rate"], -m["completed"]))["model"] if rel_pool else ""

    for m in models_out:
        m["is_fastest"] = bool(fastest_model and m["model"] == fastest_model)
        m["is_reliable"] = bool(reliable_model and m["model"] == reliable_model)

    workspaces_out = [{"project": ws, **_finalize_bucket(wb)} for ws, wb in ws_buckets.items()]
    workspaces_out.sort(key=lambda x: -x["runs"])

    known_projects = sorted(
        {p["name"] for p in _projects_list()} | {str(e.get("project") or "") for e in all_events if e.get("project")} | {str(w.get("project") or "") for w in all_wins if w.get("project")},
        key=str.lower,
    )

    return {
        "range": range_norm,
        "project": str(project_filter or ""),
        "projects": known_projects,
        "total_stored_events": len(all_events),
        "total_stored_arena_wins": len(all_wins),
        "totals": totals,
        "fastest_model": fastest_model,
        "reliable_model": reliable_model,
        "providers": providers_out,
        "models": models_out,
        "workspaces": workspaces_out,
    }


@chat_bp.route("/api/chat/telemetry", methods=["GET"])
def api_chat_telemetry():
    project_filter = str(request.args.get("project") or "").strip()
    range_key = str(request.args.get("range") or "all").strip().lower()
    return jsonify(_compute_telemetry_summary(project_filter=project_filter, range_key=range_key))


@chat_bp.route("/api/chat/telemetry/backfill", methods=["POST"])
def api_chat_telemetry_backfill():
    res = _backfill_telemetry_from_chats()
    return jsonify({"ok": True, **res})


@chat_bp.route("/api/chat/accounts/quota", methods=["GET"])
def api_chat_accounts_quota():
    """Return cached or refreshed quota summaries for Codex and Kiro accounts."""
    provider = str(request.args.get("provider") or "all").strip().lower()
    refresh = request.args.get("refresh", "").lower() in {"1", "true", "yes"}
    codex_acc_arg = request.args.get("codexAccountId")
    kiro_acc_arg = request.args.get("kiroAccountId")

    out: Dict[str, Any] = {}
    if provider in ("all", "codex"):
        out["codex"] = _get_codex_quota_summary(
            active_id=codex_acc_arg,
            refresh=refresh,
            fetch_if_missing=True,
        )
    if provider in ("all", "kiro"):
        out["kiro"] = _get_kiro_quota_summary(
            active_id=kiro_acc_arg,
            refresh=refresh,
            fetch_if_missing=(provider == "kiro" or refresh),
        )
    cfg = _load_chat_config()
    out["threshold"] = int(cfg.get("quota_warn_threshold") or 5)
    out["auto_switch"] = bool(cfg.get("quota_auto_switch", False))
    return jsonify(out)


@chat_bp.route("/api/chat/accounts/select", methods=["POST"])
def api_chat_accounts_select():
    """Switch the active Codex or Kiro account for Chat and clear stale provider thread IDs."""
    data = request.get_json(silent=True) or {}
    provider = str(data.get("provider") or "codex").strip().lower()
    account_id = str(data.get("account_id") if data.get("account_id") is not None else "").strip()
    proj_name = str(data.get("project") or "").strip()
    chat_id = str(data.get("chat_id") or "").strip()

    if provider == "codex":
        profiles = _codex_profiles_list()
        if not any(p["id"] == account_id for p in profiles):
            return jsonify({"error": "Selected Codex profile was not found."}), 404
        cfg = _save_chat_config({"active_codex_account_id": account_id})
        summary = _get_codex_quota_summary(active_id=account_id, refresh=False, fetch_if_missing=True)
    elif provider == "kiro":
        profiles = _kiro_profiles_list()
        if not any(p["id"] == account_id for p in profiles):
            return jsonify({"error": "Selected Kiro profile was not found."}), 404
        cfg = _save_chat_config({"active_kiro_account_id": account_id})
        summary = _get_kiro_quota_summary(active_id=account_id, refresh=False, fetch_if_missing=True)
    else:
        return jsonify({"error": "Unsupported provider for account switching."}), 400

    updated_chat = None
    if proj_name and chat_id:
        proj = _find_project(proj_name)
        if proj:
            chat = _load_chat(proj["name"], chat_id)
            if chat:
                if provider == "codex":
                    if str(chat.get("codex_account_id") or "") != account_id:
                        chat["codex_thread_id"] = ""
                    chat["codex_account_id"] = account_id
                else:
                    if str(chat.get("kiro_account_id") or "") != account_id:
                        chat["kiro_session_id"] = ""
                    chat["kiro_account_id"] = account_id
                _save_chat(chat, merge_external_meta=True)
                updated_chat = chat

    return jsonify({
        "ok": True,
        "provider": provider,
        "account_id": account_id,
        "quota": summary,
        "config": cfg,
        "chat": updated_chat,
    })


@chat_bp.route("/api/chat/projects/<project>/threads", methods=["GET", "POST"])
def api_chat_threads(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        chat = _create_chat(
            proj["name"],
            model=data.get("model"),
            title=str(data.get("title") or "New chat"),
        )
        return jsonify({"chat": chat})
    all_chats = _list_chats(proj["name"], query=request.args.get("q", ""))
    total = len(all_chats)
    raw_limit = request.args.get("limit", "").strip()
    raw_offset = request.args.get("offset", "0").strip()
    if raw_limit:
        try:
            limit = max(1, min(500, int(raw_limit)))
        except ValueError:
            limit = 40
        try:
            offset = max(0, int(raw_offset))
        except ValueError:
            offset = 0
        page_chats = all_chats[offset:offset + limit]
        has_more = (offset + len(page_chats)) < total
    else:
        offset = 0
        limit = total
        page_chats = all_chats
        has_more = False
    return jsonify({
        "project": proj,
        "chats": page_chats,
        "total": total,
        "offset": offset,
        "limit": limit,
        "has_more": has_more,
        "settled_count": _settled_count(proj["name"]),
        "trash_count": _trash_count(proj["name"]),
    })


def _sanitize_arena_payload(value: Any, depth: int = 0) -> Any:
    """Recursively strip inline base64 image payloads before persisting Arena threads."""
    if depth > 10:
        return None
    if isinstance(value, dict):
        out: Dict[str, Any] = {}
        has_url = bool(value.get("url") or value.get("path"))
        for k, v in value.items():
            if k == "data" and has_url and isinstance(v, str) and len(v) > 200:
                continue
            out[k] = _sanitize_arena_payload(v, depth + 1)
        return out
    if isinstance(value, list):
        return [_sanitize_arena_payload(item, depth + 1) for item in value]
    return value


@chat_bp.route("/api/chat/projects/<project>/arena-threads", methods=["POST"])
def api_chat_save_arena_thread(project: str):
    """Create or update a unified sidebar thread for Compare, Agent Chat, or Game Arena."""
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    thread_kind = str(data.get("thread_kind") or "").strip().lower()
    if thread_kind not in ("compare", "dialogue", "game"):
        return jsonify({"error": "Invalid arena thread_kind."}), 400
    arena_state = data.get("arena_state")
    if not isinstance(arena_state, dict):
        return jsonify({"error": "arena_state must be an object."}), 400

    requested_id = str(data.get("chat_id") or "").strip()
    existing_chat: Optional[Dict[str, Any]] = None
    if requested_id:
        loaded = _load_chat(proj["name"], requested_id)
        if isinstance(loaded, dict) and not loaded.get("trashed"):
            existing_chat = loaded

    now = _now_iso()
    clean_arena = _sanitize_arena_payload(arena_state)
    raw_messages = data.get("messages") if isinstance(data.get("messages"), list) else []
    clean_messages = _sanitize_arena_payload(raw_messages[:200])
    primary_model = str(data.get("model") or clean_arena.get("modelA") or "").strip()
    proposed_title = str(data.get("title") or "").strip()[:120]

    if existing_chat is not None:
        chat = existing_chat
        chat["thread_kind"] = thread_kind
        if primary_model:
            chat["model"] = primary_model
        if proposed_title and chat.get("title") in ("", "New chat"):
            chat["title"] = proposed_title
        elif proposed_title and not chat.get("_custom_title"):
            chat["title"] = proposed_title
        chat["arena_state"] = clean_arena
        chat["messages"] = clean_messages
        _save_chat(chat, merge_external_meta=True, persist_index=True)
    else:
        cfg = _load_chat_config()
        chat_id = f"c_{int(time.time())}_{uuid.uuid4().hex[:6]}"
        chat = {
            "id": chat_id,
            "project": proj["name"],
            "title": proposed_title or f"{thread_kind.title()} thread",
            "thread_kind": thread_kind,
            "model": primary_model or cfg["default_model"],
            "effort": str(clean_arena.get("effort") or cfg["default_effort"]),
            "access_mode": str(clean_arena.get("accessMode") or cfg["default_access_mode"]),
            "enabled_tools": [],
            "order_locked": False,
            "needs_debug": False,
            "codex_thread_id": "",
            "pi_session_id": "",
            "kiro_session_id": "",
            "summary": "",
            "arena_state": clean_arena,
            "created_at": now,
            "updated_at": now,
            "context_tokens": 0,
            "messages": clean_messages,
        }
        _save_chat(chat, persist_index=True)
        _register_new_chat_in_order(proj["name"], chat_id)

    return jsonify({"ok": True, "chat": chat, "summary": _build_chat_summary(proj["name"], chat)})


@chat_bp.route("/api/chat/threads/recent", methods=["GET"])
def api_chat_threads_recent():
    """Return recent conversations across all workspaces sorted by recency."""
    query = str(request.args.get("q") or "").strip().lower()
    try:
        limit = max(1, min(200, int(request.args.get("limit", "60"))))
    except (TypeError, ValueError):
        limit = 60

    candidates: List[Tuple[int, str, str]] = []
    seen_dirs = set()
    for p in _projects_list():
        pname = p["name"]
        cdir = _project_chat_dir(pname)
        try:
            key = str(cdir.resolve())
        except OSError:
            key = str(cdir)
        if key in seen_dirs:
            continue
        seen_dirs.add(key)
        try:
            with os.scandir(cdir) as entries:
                for entry in entries:
                    if not entry.name.endswith(".json") or entry.name.startswith("_"):
                        continue
                    try:
                        if not entry.is_file(follow_symlinks=False):
                            continue
                        st = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    candidates.append((st.st_mtime_ns, pname, entry.path))
        except OSError:
            continue

    candidates.sort(key=lambda item: item[0], reverse=True)
    scan_cap = max(200, limit * 3) if query else max(limit + 20, 100)
    results: List[Dict[str, Any]] = []
    for mtime_ns, pname, path_str in candidates[:scan_cap]:
        data = _read_json(Path(path_str))
        if not isinstance(data, dict):
            continue
        cid = str(data.get("id") or "").strip()
        if not cid:
            continue
        title = str(data.get("title") or "New chat").strip()
        model = str(data.get("model") or "").strip()
        provider = _provider_for_model(model) if model else ""
        if query:
            haystack = f"{title} {pname} {model} {provider}".lower()
            if query not in haystack:
                continue
        updated_at = str(data.get("updated_at") or data.get("created_at") or "").strip()
        msgs = data.get("messages")
        msg_count = len(msgs) if isinstance(msgs, list) else int(data.get("message_count") or 0)
        results.append({
            "chat_id": cid,
            "project": pname,
            "title": title,
            "model": model,
            "provider": provider,
            "updated_at": updated_at,
            "mtime": mtime_ns // 1_000_000_000,
            "message_count": msg_count,
        })

    results.sort(key=lambda r: (r.get("updated_at") or "", r.get("mtime") or 0), reverse=True)
    out = results[:limit]
    for r in out:
        r.pop("mtime", None)
    return jsonify({"ok": True, "threads": out, "total": len(results)})


_QUEUED_SEND_FILE = BASE_DIR / "json" / "queued_sends.json"
_QUEUED_SEND_LOCK = threading.Lock()


def _load_queued_sends() -> List[Dict[str, Any]]:
    with _QUEUED_SEND_LOCK:
        try:
            if _QUEUED_SEND_FILE.is_file():
                raw = json.loads(_QUEUED_SEND_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("items"), list):
                    return [x for x in raw["items"] if isinstance(x, dict)]
                if isinstance(raw, list):
                    return [x for x in raw if isinstance(x, dict)]
        except Exception:
            pass
    return []


def _save_queued_sends(items: List[Dict[str, Any]]) -> None:
    with _QUEUED_SEND_LOCK:
        _QUEUED_SEND_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = _QUEUED_SEND_FILE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"items": items}, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, _QUEUED_SEND_FILE)


@chat_bp.route("/api/chat/queued-sends", methods=["GET", "PUT"])
def api_chat_queued_sends():
    """Persist Ctrl+Enter queued/pending messages in json/queued_sends.json."""
    if request.method == "GET":
        return jsonify({"ok": True, "items": _load_queued_sends()})
    data = request.get_json(silent=True) or {}
    items = data.get("items")
    if not isinstance(items, list):
        return jsonify({"error": "items must be a list"}), 400
    clean = [x for x in items if isinstance(x, dict)]
    _save_queued_sends(clean)
    return jsonify({"ok": True, "count": len(clean)})


@chat_bp.route("/api/chat/client-incident", methods=["POST"])
def api_chat_client_incident():
    """Log browser-side JS errors, unhandled rejections, long tasks, and freeze breadcrumbs to incident.log."""
    data = request.get_json(silent=True)
    if data is None:
        try:
            raw = request.get_data(as_text=True) or ""
            data = json.loads(raw) if raw.strip() else {}
        except Exception:
            data = {}
    if not isinstance(data, dict):
        return jsonify({"ok": False}), 400
    kind = str(data.get("kind") or "unknown")[:40]
    msg = str(data.get("message") or "")[:600].replace("\n", " | ")
    detail = data.get("detail")
    if isinstance(detail, (dict, list)):
        try:
            detail_s = json.dumps(detail, ensure_ascii=False)[:1200]
        except Exception:
            detail_s = str(detail)[:1200]
    else:
        detail_s = str(detail or "")[:1200].replace("\n", " | ")
    _incident_logger.warning(f"[CLIENT:{kind}] {msg} | {detail_s}" if detail_s else f"[CLIENT:{kind}] {msg}")
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/prompt-history", methods=["GET"])
def api_chat_prompt_history():
    """Return recent user prompts across all workspaces and threads, newest first."""
    active_proj = str(request.args.get("project") or "").strip()
    exclude_chat_id = str(request.args.get("exclude_chat_id") or "").strip()
    try:
        limit = max(1, min(200, int(request.args.get("limit", "100"))))
    except (TypeError, ValueError):
        limit = 100

    candidates: List[Tuple[int, str, str, bool]] = []
    seen_dirs = set()
    for p in _projects_list():
        pname = p["name"]
        cdir = _project_chat_dir(pname)
        try:
            key = str(cdir.resolve())
        except OSError:
            key = str(cdir)
        if key in seen_dirs:
            continue
        seen_dirs.add(key)
        is_same = bool(active_proj and pname.casefold() == active_proj.casefold())
        try:
            with os.scandir(cdir) as entries:
                for entry in entries:
                    if not entry.name.endswith(".json") or entry.name.startswith("_"):
                        continue
                    try:
                        if not entry.is_file(follow_symlinks=False):
                            continue
                        st = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    candidates.append((st.st_mtime_ns, pname, entry.path, is_same))
        except OSError:
            continue

    candidates.sort(key=lambda item: item[0], reverse=True)
    # Scan the newest 80 chat files globally plus up to 25 from the active project
    selected_paths = set()
    scan_list: List[Tuple[int, str, str, bool]] = []
    for item in candidates[:80]:
        selected_paths.add(item[2])
        scan_list.append(item)
    if active_proj:
        active_added = 0
        for item in candidates:
            if not item[3] or item[2] in selected_paths:
                continue
            selected_paths.add(item[2])
            scan_list.append(item)
            active_added += 1
            if active_added >= 25:
                break

    collected: List[Dict[str, Any]] = []
    for mtime_ns, pname, fpath, is_same in scan_list:
        data = _read_json(Path(fpath))
        if not isinstance(data, dict) or not data.get("id"):
            continue
        cid = str(data.get("id") or "")
        if is_same and exclude_chat_id and cid == exclude_chat_id:
            continue
        ctitle = str(data.get("title") or "New chat")
        fallback_iso = str(data.get("updated_at") or "")
        if not fallback_iso:
            try:
                fallback_iso = dt.datetime.fromtimestamp(mtime_ns / 1_000_000_000).isoformat(timespec="seconds")
            except Exception:
                fallback_iso = ""
        for msg in (data.get("messages") or []):
            if not isinstance(msg, dict) or msg.get("role") != "user":
                continue
            txt = str(msg.get("content") or "").strip()
            raw_atts = msg.get("attachments") if isinstance(msg.get("attachments"), list) else []
            raw_segs = msg.get("segments") if isinstance(msg.get("segments"), list) else []
            raw_skills = msg.get("skills") if isinstance(msg.get("skills"), list) else []
            if not txt and not raw_atts:
                continue
            ts = str(msg.get("created_at") or fallback_iso)
            collected.append({
                "text": txt,
                "attachments": raw_atts,
                "segments": raw_segs,
                "skills": raw_skills,
                "project": pname,
                "chat_id": cid,
                "chat_title": ctitle,
                "created_at": ts,
                "same_project": is_same,
            })

    collected.sort(key=lambda item: item["created_at"], reverse=True)
    seen_keys = set()
    prompts: List[Dict[str, Any]] = []
    for item in collected:
        att_sig = ",".join(str(a.get("name") or a.get("path") or a.get("type") or "") for a in item["attachments"] if isinstance(a, dict))
        dedup_key = f"{item['text']}\n||{att_sig}"
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        prompts.append(item)
        if len(prompts) >= limit:
            break

    return jsonify({"prompts": prompts})


@chat_bp.route("/api/chat/projects/<project>/threads/trash", methods=["GET"])
def api_chat_trash_threads(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chats = _list_trash_chats(proj["name"])
    with _CHAT_LOCK:
        _atomic_write_json(_trash_meta_path(proj["name"]), {"count": len(chats)})
    return jsonify({"chats": chats, "trash_count": len(chats)})


@chat_bp.route("/api/chat/projects/<project>/threads/trash/empty", methods=["DELETE"])
def api_chat_empty_trash(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    tdir = _trash_chat_dir(proj["name"])
    removed = 0
    if tdir.is_dir():
        with _CHAT_LOCK:
            for p in list(tdir.glob("*.json")):
                if p.name.startswith("_"):
                    continue
                try:
                    p.unlink()
                    removed += 1
                except OSError:
                    continue
    count = _recount_trash_chats(proj["name"])
    return jsonify({"ok": True, "removed": removed, "trash_count": count})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/restore", methods=["POST"])
def api_chat_restore_trashed_thread(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    src_path = _safe_trash_chat_path(proj["name"], chat_id)
    if not src_path or not src_path.is_file():
        return jsonify({"error": "Trashed chat not found"}), 404
    chat = _read_json(src_path)
    if not isinstance(chat, dict):
        return jsonify({"error": "Chat data is unreadable"}), 500
    dst_path = _safe_chat_path(proj["name"], chat_id)
    if not dst_path:
        return jsonify({"error": "Invalid chat id"}), 400
    chat["trashed"] = False
    chat["settled"] = False
    chat.pop("trashed_at", None)
    chat.pop("settled_at", None)
    chat["updated_at"] = _now_iso()
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with _CHAT_LOCK:
        _atomic_write_json(dst_path, chat)
        try:
            src_path.unlink()
        except OSError:
            pass
    _register_new_chat_in_order(proj["name"], chat_id)
    return jsonify({
        "ok": True,
        "chat": chat,
        "trash_count": _recount_trash_chats(proj["name"]),
        "settled_count": _settled_count(proj["name"]),
        "chats": _list_chats(proj["name"]),
    })


@chat_bp.route("/api/chat/projects/<project>/threads/settled", methods=["GET"])
def api_chat_settled_threads(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chats = _list_settled_chats(proj["name"], query=request.args.get("q", ""))
    if not request.args.get("q", "").strip():
        with _CHAT_LOCK:
            _atomic_write_json(_settled_meta_path(proj["name"]), {"count": len(chats)})
    return jsonify({"chats": chats, "settled_count": len(chats)})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/settle", methods=["POST"])
def api_chat_thread_settle(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    want_settled = bool(data.get("settled", True))

    src_path, currently_settled = _locate_chat_path(proj["name"], chat_id)
    if not src_path:
        return jsonify({"error": "Chat not found"}), 404

    if want_settled and _get_active_run_state(proj["name"], chat_id):
        return jsonify({"error": "Stop the active response before settling this chat."}), 409

    chat = _read_json(src_path)
    if not isinstance(chat, dict):
        return jsonify({"error": "Chat data is unreadable"}), 500

    if want_settled:
        dst_path = _safe_settled_chat_path(proj["name"], chat_id)
        if not dst_path:
            return jsonify({"error": "Invalid chat id"}), 400
        chat["settled"] = True
        chat["settled_at"] = _now_iso()
        chat["order_locked"] = False
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        with _CHAT_LOCK:
            _atomic_write_json(dst_path, chat)
            if not currently_settled and src_path.is_file() and src_path != dst_path:
                try:
                    src_path.unlink()
                except OSError:
                    pass
        _remove_chat_from_order(proj["name"], chat_id)
    else:
        dst_path = _safe_chat_path(proj["name"], chat_id)
        if not dst_path:
            return jsonify({"error": "Invalid chat id"}), 400
        chat["settled"] = False
        chat.pop("settled_at", None)
        chat["updated_at"] = _now_iso()
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        with _CHAT_LOCK:
            _atomic_write_json(dst_path, chat)
            if currently_settled and src_path.is_file() and src_path != dst_path:
                try:
                    src_path.unlink()
                except OSError:
                    pass
        _register_new_chat_in_order(proj["name"], chat_id)

    count = _recount_settled_chats(proj["name"])
    return jsonify({
        "ok": True,
        "chat": chat,
        "settled": want_settled,
        "settled_count": count,
        "chats": _list_chats(proj["name"]),
    })


@chat_bp.route("/api/chat/projects/<project>/threads/reorder", methods=["POST"])
def api_chat_threads_reorder(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    ordered_ids = data.get("ids") if isinstance(data, dict) else None
    if not isinstance(ordered_ids, list) or not ordered_ids:
        return jsonify({"error": "Thread ids are required"}), 400
    current_items = _list_chats(proj["name"])
    current_id_set = {str(item.get("id") or "") for item in current_items if item.get("id")}
    proposed: List[str] = []
    seen = set()
    for raw_id in ordered_ids:
        cid = str(raw_id or "").strip()
        if cid and cid in current_id_set and cid not in seen:
            seen.add(cid)
            proposed.append(cid)
    for item in current_items:
        cid = str(item.get("id") or "")
        if cid and cid not in seen:
            seen.add(cid)
            proposed.append(cid)
    _save_chat_order(proj["name"], proposed)
    by_id = {str(item["id"]): item for item in current_items if item.get("id")}
    return jsonify({"chats": [by_id[cid] for cid in proposed if cid in by_id]})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/order-lock", methods=["POST"])
def api_chat_thread_order_lock(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict) or "locked" not in data:
        return jsonify({"error": "Lock state is required"}), 400
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    # Snapshot the current visible order before locking so the slot stays anchored.
    if not _chat_order_path(proj["name"]).is_file():
        _save_chat_order(proj["name"], [str(item["id"]) for item in _list_chats(proj["name"])])
    chat["order_locked"] = bool(data["locked"])
    path = _safe_chat_path(proj["name"], chat_id)
    if not path:
        return jsonify({"error": "Invalid chat id"}), 400
    with _CHAT_LOCK:
        _atomic_write_json(path, chat)
    return jsonify({"chat": chat, "chats": _list_chats(proj["name"])})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/debug-flag", methods=["POST"])
def api_chat_thread_debug_flag(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict) or "flagged" not in data:
        return jsonify({"error": "Debug flag state is required"}), 400
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    chat["needs_debug"] = bool(data["flagged"])
    path = _safe_chat_path(proj["name"], chat_id)
    if not path:
        return jsonify({"error": "Invalid chat id"}), 400
    with _CHAT_LOCK:
        _atomic_write_json(path, chat)
    return jsonify({"chat": chat, "chats": _list_chats(proj["name"])})


_MAX_EDIT_HISTORY = 20


def _sanitize_msg_for_history(msg: Dict[str, Any]) -> Dict[str, Any]:
    """Deep-copy a message for edit history without recursive history or inline image base64."""
    cloned = copy.deepcopy(msg)
    cloned.pop("edit_history", None)
    cloned.pop("in_progress", None)
    cloned.pop("status_text", None)
    atts = cloned.get("attachments")
    if isinstance(atts, list):
        cleaned_atts = []
        for att in atts:
            if isinstance(att, dict) and att.get("type") == "image" and att.get("url") and "data" in att:
                cleaned_atts.append({k: v for k, v in att.items() if k != "data"})
            else:
                cleaned_atts.append(att)
        cloned["attachments"] = cleaned_atts
    return cloned


def _build_edit_snapshot(
    old_msg: Dict[str, Any],
    trailing_msgs: List[Dict[str, Any]],
    kind: str = "resend",
) -> Dict[str, Any]:
    """Create a snapshot of a replaced/edited message and any trailing replies removed with it."""
    orig_copy = _sanitize_msg_for_history(old_msg)
    trailing_copies = [_sanitize_msg_for_history(m) for m in trailing_msgs if isinstance(m, dict)]
    return {
        "id": f"v_{uuid.uuid4().hex[:8]}",
        "saved_at": _now_iso(),
        "kind": kind,
        "original_message": orig_copy,
        "trailing_messages": trailing_copies,
        "trailing_count": len(trailing_copies),
    }


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/messages/<msg_id>/restore-version", methods=["POST"])
def api_chat_restore_message_version(project: str, chat_id: str, msg_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404

    data = request.get_json(silent=True) or {}
    version_id = str(data.get("version_id") or "").strip()
    mode = str(data.get("mode") or "restore").strip().lower()
    if mode not in ("restore", "fork"):
        return jsonify({"error": "Invalid mode"}), 400
    if mode == "restore" and _get_active_run_state(proj["name"], chat_id):
        return jsonify({"error": "Stop the active response before restoring a prior version."}), 409

    msgs = chat.get("messages") or []
    idx = next((i for i, m in enumerate(msgs) if str(m.get("id") or "") == msg_id), -1)
    if idx < 0:
        return jsonify({"error": "Message not found"}), 404

    target_msg = msgs[idx]
    history = list(target_msg.get("edit_history") or [])
    snap_idx = next((i for i, s in enumerate(history) if str(s.get("id") or "") == version_id), -1)
    if snap_idx < 0:
        return jsonify({"error": "Version not found"}), 404

    snap = history[snap_idx]
    orig = copy.deepcopy(snap.get("original_message") or {})
    trailing = copy.deepcopy(snap.get("trailing_messages") or [])
    if not isinstance(orig, dict):
        return jsonify({"error": "Invalid snapshot"}), 500

    if mode == "fork":
        prefix = [copy.deepcopy(m) for m in msgs[:idx]]
        restored_msgs = prefix + [orig] + [m for m in trailing if isinstance(m, dict)]
        for m in restored_msgs:
            if isinstance(m, dict):
                m["id"] = f"m_{uuid.uuid4().hex[:10]}"
                m.pop("in_progress", None)
                m.pop("status_text", None)
                m.pop("edit_history", None)
        base_title = re.sub(r"\s*\((?:fork|history)\)\s*$", "", str(chat.get("title") or "New chat").strip(), flags=re.IGNORECASE).strip() or "New chat"
        now = _now_iso()
        cfg = _load_chat_config()
        forked = {
            "id": f"c_{int(time.time())}_{uuid.uuid4().hex[:6]}",
            "project": proj["name"],
            "title": f"{base_title[:105]} (history)",
            "model": str(chat.get("model") or cfg["default_model"]),
            "effort": str(chat.get("effort") or cfg["default_effort"]),
            "access_mode": str(chat.get("access_mode") or cfg["default_access_mode"]),
            "enabled_tools": list(chat.get("enabled_tools") if isinstance(chat.get("enabled_tools"), list) else cfg["default_enabled_tools"]),
            "order_locked": False,
            "needs_debug": False,
            "codex_thread_id": "",
            "pi_session_id": "",
            "kiro_session_id": "",
            "summary": str(chat.get("summary") or ""),
            "forked_from": {
                "chat_id": str(chat.get("id") or chat_id),
                "title": str(chat.get("title") or ""),
                "message_id": msg_id,
            },
            "created_at": now,
            "updated_at": now,
            "context_tokens": 0,
            "messages": restored_msgs,
        }
        _save_chat(forked, persist_index=True)
        _register_new_chat_in_order(proj["name"], forked["id"])
        return jsonify({"ok": True, "forked": True, "chat": forked})

    # Restore in place while archiving the currently active branch so nothing is ever lost.
    remaining_history = [s for i, s in enumerate(history) if i != snap_idx]
    current_snap = _build_edit_snapshot(target_msg, msgs[idx + 1:], kind="restore_backup")
    next_history = (remaining_history + [current_snap])[-_MAX_EDIT_HISTORY:]
    orig["id"] = str(target_msg.get("id") or orig.get("id") or f"m_{uuid.uuid4().hex[:8]}")
    orig["edit_history"] = next_history
    orig.pop("_tokens", None)

    chat["messages"] = msgs[:idx] + [orig] + [m for m in trailing if isinstance(m, dict)]
    chat["codex_thread_id"] = ""
    chat["pi_session_id"] = ""
    chat["kiro_session_id"] = ""
    _save_chat(chat, persist_index=True)
    return jsonify({"ok": True, "forked": False, "chat": chat})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/messages/<msg_id>/versions/<version_id>", methods=["DELETE"])
def api_chat_delete_message_version(project: str, chat_id: str, msg_id: str, version_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    target = next((m for m in (chat.get("messages") or []) if str(m.get("id") or "") == msg_id), None)
    if not target:
        return jsonify({"error": "Message not found"}), 404
    history = list(target.get("edit_history") or [])
    filtered = [s for s in history if str(s.get("id") or "") != version_id]
    if len(filtered) == len(history):
        return jsonify({"error": "Version not found"}), 404
    if filtered:
        target["edit_history"] = filtered
    else:
        target.pop("edit_history", None)
    _save_chat(chat, persist_index=True)
    return jsonify({"ok": True, "chat": chat})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>", methods=["GET", "PATCH", "DELETE"])
def api_chat_thread_detail(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    if request.method == "DELETE":
        permanent = request.args.get("permanent", "").lower() in {"1", "true", "yes"}
        path, bucket = _locate_chat_any(proj["name"], chat_id)
        if not path or not path.is_file():
            return jsonify({"error": "Chat not found"}), 404

        active = _get_active_run_state(proj["name"], chat_id)
        if active:
            active["cancel"].set()
            with _ACTIVE_RUNS_LOCK:
                for pending in active["approvals"].values():
                    pending["decision"] = "deny"
                    pending["event"].set()

        if permanent or bucket == "trash":
            path.unlink()
            if bucket == "settled":
                settled_count = _recount_settled_chats(proj["name"])
                trash_count = _trash_count(proj["name"])
            elif bucket == "trash":
                settled_count = _settled_count(proj["name"])
                trash_count = _recount_trash_chats(proj["name"])
            else:
                _remove_chat_from_order(proj["name"], chat_id)
                settled_count = _settled_count(proj["name"])
                trash_count = _trash_count(proj["name"])
            return jsonify({
                "deleted": True,
                "permanent": True,
                "bucket": bucket,
                "settled_count": settled_count,
                "trash_count": trash_count,
            })

        # Soft-delete: move immediately into chats/trash/ without blocking confirmation
        dst_path = _safe_trash_chat_path(proj["name"], chat_id)
        if not dst_path:
            return jsonify({"error": "Invalid chat id"}), 400
        chat_data = _read_json(path)
        if not isinstance(chat_data, dict):
            chat_data = {"id": chat_id, "project": proj["name"], "title": chat_id, "messages": []}
        chat_data["trashed"] = True
        chat_data["trashed_at"] = _now_iso()
        chat_data["order_locked"] = False
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        with _CHAT_LOCK:
            _atomic_write_json(dst_path, chat_data)
            try:
                path.unlink()
            except OSError:
                pass
        if bucket == "settled":
            settled_count = _recount_settled_chats(proj["name"])
        else:
            _remove_chat_from_order(proj["name"], chat_id)
            settled_count = _settled_count(proj["name"])
        trash_count = _recount_trash_chats(proj["name"])
        return jsonify({
            "deleted": True,
            "trashed": True,
            "bucket": bucket,
            "settled": bucket == "settled",
            "title": str(chat_data.get("title") or "chat"),
            "settled_count": settled_count,
            "trash_count": trash_count,
        })

    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404

    if request.method == "PATCH":
        data = request.get_json(silent=True) or {}
        if "title" in data:
            chat["title"] = str(data["title"]).strip()[:120] or chat["title"]
            active_run = _get_active_run_state(proj["name"], chat_id)
            if active_run:
                active_run["title"] = chat["title"]
        if "model" in data:
            new_model = str(data["model"]).strip()
            old_model = str(chat.get("model") or "")
            if new_model.lower().startswith("codex:") != old_model.lower().startswith("codex:"):
                # Keep thread id when staying on Codex; clearing not needed when switching to Gemini
                pass
            if _provider_for_model(new_model) != _provider_for_model(old_model):
                if _provider_for_model(old_model) == "pi":
                    chat["pi_session_id"] = ""
                if _provider_for_model(old_model) == "kiro":
                    chat["kiro_session_id"] = ""
            chat["model"] = new_model
        if "effort" in data and str(data["effort"]).lower() in ("off", "minimal", "low", "medium", "high", "xhigh", "max"):
            chat["effort"] = str(data["effort"]).lower()
        if "access_mode" in data and str(data["access_mode"]) in ("full", "ask", "read"):
            chat["access_mode"] = str(data["access_mode"])
        if "orchestrate_enabled" in data:
            chat["orchestrate_enabled"] = bool(data["orchestrate_enabled"])
        if "enabled_tools" in data and isinstance(data["enabled_tools"], list):
            chat["enabled_tools"] = [str(x) for x in data["enabled_tools"] if isinstance(x, str)]
        if data.get("reset_provider_session"):
            chat["codex_thread_id"] = ""
            chat["pi_session_id"] = ""
            chat["kiro_session_id"] = ""
        if data.get("reset_messages"):
            chat["messages"] = []
            chat["summary"] = ""
            chat["codex_thread_id"] = ""
            chat["pi_session_id"] = ""
            chat["kiro_session_id"] = ""
            chat["context_tokens"] = 0
        if data.get("delete_message_id"):
            del_id = str(data["delete_message_id"])
            before = len(chat.get("messages") or [])
            chat["messages"] = [m for m in (chat.get("messages") or []) if m.get("id") != del_id]
            if len(chat["messages"]) != before:
                chat["codex_thread_id"] = ""
                chat["pi_session_id"] = ""
                chat["kiro_session_id"] = ""
        if data.get("truncate_from_id"):
            trunc_id = str(data["truncate_from_id"])
            msgs = chat.get("messages") or []
            idx = next((i for i, m in enumerate(msgs) if m.get("id") == trunc_id), -1)
            if idx >= 0:
                chat["messages"] = msgs[:idx]
                chat["codex_thread_id"] = ""
                chat["pi_session_id"] = ""
                chat["kiro_session_id"] = ""
        if isinstance(data.get("edit_message"), dict):
            em = data["edit_message"]
            em_id = str(em.get("id") or "")
            em_text = str(em.get("content") or "")
            for m in (chat.get("messages") or []):
                if m.get("id") == em_id:
                    prev_content = str(m.get("content") or "")
                    prev_atts = m.get("attachments") or []
                    prev_skills = m.get("skills") or []
                    prev_segs = m.get("segments") or []
                    new_atts = prev_atts
                    if "attachments" in em and isinstance(em["attachments"], list):
                        saved_atts = []
                        for att in em["attachments"]:
                            if not isinstance(att, dict):
                                continue
                            atype = att.get("type")
                            if atype == "image":
                                saved_atts.append({k: v for k, v in att.items() if k != "data"} if att.get("url") else att)
                            elif atype == "element":
                                saved_atts.append(_normalize_element_descriptor(att))
                            elif atype in ("text", "thread", "file"):
                                saved_atts.append(att)
                        new_atts = saved_atts
                    new_skills = [str(s) for s in em["skills"] if isinstance(s, str)] if ("skills" in em and isinstance(em["skills"], list)) else prev_skills
                    new_segs = (
                        [s for s in em["segments"] if isinstance(s, dict)]
                        if ("segments" in em and isinstance(em["segments"], list) and em["segments"])
                        else ([] if "segments" in em else prev_segs)
                    )
                    changed = (
                        em_text != prev_content
                        or new_atts != prev_atts
                        or new_skills != prev_skills
                        or new_segs != prev_segs
                    )
                    if changed:
                        prior_hist = list(m.get("edit_history") or [])
                        snap = _build_edit_snapshot(m, [], kind="save")
                        m["edit_history"] = (prior_hist + [snap])[-_MAX_EDIT_HISTORY:]
                    m["content"] = em_text
                    if "attachments" in em and isinstance(em["attachments"], list):
                        m["attachments"] = new_atts
                    if "skills" in em and isinstance(em["skills"], list):
                        m["skills"] = new_skills
                    if "segments" in em:
                        if new_segs:
                            m["segments"] = new_segs
                        else:
                            m.pop("segments", None)
                    m["edited_at"] = _now_iso()
                    m.pop("_tokens", None)
                    chat["codex_thread_id"] = ""
                    chat["pi_session_id"] = ""
                    chat["kiro_session_id"] = ""
                    break
        _save_chat(chat)

    if request.method == "GET":
        _normalize_stale_in_progress(proj["name"], chat)

    cfg = _load_chat_config()
    return jsonify({
        "chat": chat,
        "context_budget": cfg.get("context_budget_tokens", 128000),
        "active_run": _active_run_info(proj["name"], chat_id),
    })


def run_oneshot_model_prompt(
    project_name: str,
    model: str,
    prompt: str,
    system_instruction: str = "",
    cwd: str = "",
    timeout: int = 120,
) -> str:
    """Run a single read-only prompt against Pi, Kiro, Ollama, Live, or Codex."""
    model_id = str(model or "").strip()
    provider = _provider_for_model(model_id)
    target_cwd = cwd if (cwd and os.path.isdir(cwd)) else str(BASE_DIR)
    sys_inst = system_instruction or "Respond directly and follow the requested format exactly."

    if provider == "ollama":
        return _call_ollama_generate(
            model_id.split(":", 1)[1].strip(),
            prompt,
            system_instruction=sys_inst,
            timeout=timeout,
        )

    dummy_chat: Dict[str, Any] = {
        "id": f"oneshot_{uuid.uuid4().hex[:10]}",
        "project": project_name or "project",
        "model": model_id,
        "messages": [],
        "summary": "",
        "codex_thread_id": "",
        "pi_session_id": "",
        "kiro_session_id": "",
        "effort": "low",
        "access_mode": "read",
        "enabled_tools": [],
    }
    assistant_msg: Dict[str, Any] = {"content": "", "tool_calls": [], "segments": []}
    cancel_event = threading.Event()
    run_state: Dict[str, Any] = {"cancel": cancel_event, "approvals": {}, "allow_all": False}
    checkpoint = lambda force=False: None
    status_event = lambda text: ""

    if provider == "pi":
        generator = _run_pi_rpc_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_ref=model_id.split(":", 1)[1].strip(),
            effort="low",
            access_mode="read",
            cwd=target_cwd,
            user_text=prompt,
            attachments=[],
            system_instruction=sys_inst,
            auto_continue_truncated=False,
            auto_continue_overload=False,
            run_id=dummy_chat["id"],
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
        )
    elif provider == "kiro":
        generator = _run_kiro_acp_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=model_id.split(":", 1)[1].strip(),
            effort="low",
            access_mode="read",
            cwd=target_cwd,
            user_text=f"{sys_inst}\n\n{prompt}",
            attachments=[],
            skill_blocks=[],
            run_id=dummy_chat["id"],
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=lambda _chat: None,
        )
    elif provider == "live":
        generator = _run_live_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=model_id.split(":", 1)[1].strip(),
            effort="off",
            access_mode="read",
            cwd=target_cwd,
            sys_inst=sys_inst,
            history_messages=[{"role": "user", "content": prompt}],
            enabled_tools=[],
            run_id=dummy_chat["id"],
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
        )
    elif provider == "codex":
        generator = _run_codex_app_server_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=model_id.split(":", 1)[1].strip(),
            effort="low",
            access_mode="read",
            cwd=target_cwd,
            user_text=f"{sys_inst}\n\n{prompt}",
            attachments=[],
            skill_blocks=[],
            codex_account_id="",
            run_id=dummy_chat["id"],
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=lambda _chat: None,
        )
    else:
        raise RuntimeError(f"Unsupported oneshot provider: {provider}")

    for _ev in generator:
        pass
    return str(assistant_msg.get("content") or "").strip()


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/regenerate-title", methods=["POST"])
def api_chat_regenerate_title(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    messages = [m for m in (chat.get("messages") or []) if str(m.get("content") or "").strip()]
    if not messages:
        return jsonify({"error": "Nothing to title yet"}), 400

    cfg = _load_chat_config()
    data = request.get_json(silent=True) or {}
    model = str(data.get("model") or cfg.get("title_model") or cfg.get("default_model") or "gemini-4-hydrogen").strip()
    provider = _provider_for_model(model)
    if not cfg["enabled_providers"].get(provider, True):
        return jsonify({"error": f"{provider.title()} is disabled in Chat Providers settings."}), 400
    transcript = []
    if chat.get("summary"):
        transcript.append(f"Conversation summary: {str(chat['summary'])[:5000]}")
    for msg in messages[-30:]:
        role = "User" if msg.get("role") == "user" else "Assistant"
        transcript.append(f"{role}: {str(msg.get('content') or '').strip()[:1800]}")
    prompt = (
        "Create a concise, specific title for this conversation. Return only the title, with no quotes, "
        "markdown, or explanation. Use at most 8 words.\n\n" + "\n\n".join(transcript)
    )
    try:
        if provider == "gemini":
            get_proxy = _DEPS.get("get_gemini_proxy_config")
            ensure_proxy = _DEPS.get("ensure_gemini_proxy_running")
            if not get_proxy:
                raise RuntimeError("Gemini proxy configuration helper not available.")
            proxy_url, proxy_key, proxy_enabled = get_proxy()
            if not proxy_enabled:
                raise RuntimeError("Gemini CLI proxy is disabled in tui_config.json.")
            if ensure_proxy:
                running, status = ensure_proxy(on_use=True)
                if not running:
                    raise RuntimeError(f"Gemini CLI proxy could not be reached ({status}).")
            url = f"{proxy_url}/v1beta/models/{quote(model, safe='')}:generateContent"
            response = requests.post(
                url, params={"key": proxy_key},
                json={"contents": [{"role": "user", "parts": [{"text": prompt}]}],
                      "generationConfig": {"temperature": 0.3, "maxOutputTokens": 80}},
                timeout=90,
            )
            response.raise_for_status()
            parts = ((response.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
            generated = "".join(str(part.get("text") or "") for part in parts).strip()
        elif provider == "ollama":
            generated = _call_ollama_generate(
                model.split(":", 1)[1].strip(),
                prompt,
                system_instruction="Return only a concise chat title, with no quotes or markdown.",
                timeout=90,
            )
        elif provider == "live":
            dummy_chat: Dict[str, Any] = {
                "id": f"title_{uuid.uuid4().hex[:10]}", "project": proj["name"], "model": model,
                "messages": [], "summary": "", "codex_thread_id": "", "pi_session_id": "",
                "kiro_session_id": "", "effort": "off", "access_mode": "read", "enabled_tools": [],
            }
            assistant_msg: Dict[str, Any] = {"content": "", "tool_calls": [], "segments": []}
            cancel_event = threading.Event()
            run_state: Dict[str, Any] = {"cancel": cancel_event, "approvals": {}, "allow_all": False}
            generator = _run_live_turn(
                chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1].strip(),
                effort="off", access_mode="read", cwd=proj["path"],
                sys_inst="Return only a concise chat title, with no quotes or markdown.",
                history_messages=[{"role": "user", "content": prompt}], enabled_tools=[],
                run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event,
                checkpoint=lambda force=False: None, status_event=lambda text: "",
            )
            for _event in generator:
                pass
            generated = str(assistant_msg.get("content") or "").strip()
        else:
            dummy_chat: Dict[str, Any] = {
                "id": f"title_{uuid.uuid4().hex[:10]}", "project": proj["name"], "model": model,
                "messages": [], "summary": "", "codex_thread_id": "", "pi_session_id": "",
                "kiro_session_id": "", "effort": "low", "access_mode": "read", "enabled_tools": [],
            }
            assistant_msg: Dict[str, Any] = {"content": "", "tool_calls": [], "segments": []}
            cancel_event = threading.Event()
            run_state: Dict[str, Any] = {"cancel": cancel_event, "approvals": {}, "allow_all": False}
            checkpoint = lambda force=False: None
            status_event = lambda text: ""
            if provider == "codex":
                generator = _run_codex_app_server_turn(
                    chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1],
                    effort="low", access_mode="read", cwd=proj["path"], user_text=prompt,
                    attachments=[], skill_blocks=[], codex_account_id=str(data.get("codexAccountId") or ""),
                    run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event,
                    checkpoint=checkpoint, status_event=status_event, save_chat_fn=lambda _chat: None,
                )
            elif provider == "kiro":
                generator = _run_kiro_acp_turn(
                    chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1],
                    effort="low", access_mode="read", cwd=proj["path"], user_text=prompt,
                    attachments=[], skill_blocks=[], run_id=dummy_chat["id"], run_state=run_state,
                    cancel_event=cancel_event, checkpoint=checkpoint, status_event=status_event,
                    save_chat_fn=lambda _chat: None,
                )
            else:
                generator = _run_pi_rpc_turn(
                    chat=dummy_chat, assistant_msg=assistant_msg, model_ref=model.split(":", 1)[1],
                    effort="low", access_mode="read", cwd=proj["path"], user_text=prompt,
                    attachments=[], system_instruction="Return only a concise chat title, without tools.",
                    auto_continue_truncated=False, auto_continue_overload=False, run_id=dummy_chat["id"],
                    run_state=run_state, cancel_event=cancel_event, checkpoint=checkpoint,
                    status_event=status_event,
                )
            for _event in generator:
                pass
            generated = str(assistant_msg.get("content") or "").strip()

        title = re.sub(r"\s+", " ", generated).strip().strip("\"'`*_# ")[:120]
        if not title:
            raise RuntimeError("The selected model returned an empty title.")
        chat["title"] = title
        _save_chat(chat)
        return jsonify({"ok": True, "title": title})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


@chat_bp.route("/api/chat/projects/<project>/files", methods=["GET"])
def api_chat_project_files(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    query = request.args.get("q", "")
    return jsonify({"files": _list_project_files(proj["path"], query=query, limit=120)})


@chat_bp.route("/api/chat/projects/<project>/open-chats-folder", methods=["POST"])
def api_chat_open_chats_folder(project: str):
    """Open the project's chat conversations folder, selecting the active chat JSON if available."""
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    data = request.get_json(silent=True) or {}
    chat_id = str(data.get("chat_id") or "").strip()

    chats_dir = _project_chat_dir(proj["name"]).resolve()
    target_file: Optional[Path] = None
    if chat_id:
        located, _is_settled = _locate_chat_path(proj["name"], chat_id)
        if located and located.is_file():
            try:
                located.resolve().relative_to(chats_dir)
                target_file = located.resolve()
            except ValueError:
                target_file = None

    try:
        if os.name == "nt":
            # Windows explorer.exe breaks when Python quotes the entire "/select,<path>"
            # argument for paths containing spaces (e.g. "Terminal TUI"), causing it to
            # fall back to the Documents folder. Quote ONLY the path after /select,.
            if target_file and target_file.is_file():
                win_target = os.path.normpath(str(target_file)).replace('"', "")
                subprocess.Popen(f'explorer.exe /select,"{win_target}"', close_fds=True)
            else:
                chats_dir.mkdir(parents=True, exist_ok=True)
                os.startfile(os.path.normpath(str(chats_dir)))
        elif shutil.which("xdg-open"):
            subprocess.Popen(["xdg-open", str(target_file.parent if target_file else chats_dir)], close_fds=True)
        elif shutil.which("open"):
            subprocess.Popen(["open", str(target_file.parent if target_file else chats_dir)], close_fds=True)
        else:
            return jsonify({"error": "No file manager command available on this OS."}), 501
    except OSError as exc:
        return jsonify({"error": f"Could not open conversation folder: {exc}"}), 500

    return jsonify({"ok": True, "path": str(target_file or chats_dir)})


@chat_bp.route("/api/chat/projects/<project>/file", methods=["GET", "POST"])
def api_chat_open_project_file(project: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    requested_path = str(request.args.get("path") or "")
    if os.path.isabs(requested_path):
        candidate = Path(requested_path).resolve()
        try:
            candidate.relative_to(Path(proj["path"]).resolve())
            fp = candidate if candidate.is_file() else None
        except ValueError:
            fp = None
    else:
        fp = _resolve_safe_project_file(proj["path"], requested_path)
    if not fp:
        return jsonify({"error": "File is outside the active project or does not exist."}), 404

    if request.method == "POST":
        if fp.suffix.lower() not in {".html", ".htm"}:
            try:
                os.startfile(str(fp))
            except AttributeError:
                return jsonify({"error": "Opening files with their default app is supported on Windows only."}), 501
            except OSError as exc:
                return jsonify({"error": f"Could not open this file with its default app: {exc}"}), 500
            return jsonify({"ok": True, "openedWith": "default-app"})

        file_url = request.host_url.rstrip("/") + (
            f"/api/chat/projects/{quote(proj['name'], safe='')}/file?path={quote(str(fp), safe='')}"
        )
        chrome_candidates = [
            shutil.which("chrome.exe"),
            shutil.which("chrome"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
        ]
        chrome = next((candidate for candidate in chrome_candidates if candidate and os.path.isfile(candidate)), None)
        if not chrome:
            return jsonify({"error": "Google Chrome was not found. Install Chrome or add chrome.exe to PATH."}), 503
        try:
            subprocess.Popen([chrome, "--new-tab", file_url], close_fds=True, creationflags=_CREATE_NO_WINDOW)
        except OSError as exc:
            return jsonify({"error": f"Could not launch Chrome: {exc}"}), 500
        return jsonify({"ok": True})

    return send_file(fp, as_attachment=False, download_name=fp.name)


@chat_bp.route("/api/chat/open-url", methods=["POST"])
def api_chat_open_external_url():
    """Open an http/https link from chat in the host's default browser."""
    from urllib.parse import urlsplit
    import webbrowser

    data = request.get_json(silent=True) or {}
    raw_url = str(data.get("url") or "").strip()
    if not raw_url:
        return jsonify({"error": "Missing URL."}), 400
    parsed = urlsplit(raw_url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return jsonify({"error": "Only http and https URLs can be opened externally."}), 400

    # If accessed from another device on the LAN, let the browser handle opening it.
    remote = str(request.remote_addr or "")
    if remote not in {"127.0.0.1", "::1", "localhost"} and not remote.startswith("::ffff:127."):
        return jsonify({"ok": False, "openClient": True})

    opened = False
    try:
        opened = bool(webbrowser.open(raw_url, new=2, autoraise=True))
    except (OSError, webbrowser.Error):
        opened = False
    if not opened:
        try:
            os.startfile(raw_url)
            opened = True
        except (AttributeError, OSError) as exc:
            return jsonify({"error": f"Could not open URL in default browser: {exc}"}), 500
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/uploads", methods=["POST"])
def api_chat_upload():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify({"error": "No file provided"}), 400
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(f.filename).name) or "upload.bin"
    stored_name = f"{int(time.time())}_{uuid.uuid4().hex[:6]}_{safe_name}"
    dest = CHAT_UPLOADS_DIR / stored_name
    f.save(dest)
    ext = dest.suffix.lower()
    size = dest.stat().st_size
    if ext in IMAGE_EXTENSIONS:
        mime = mimetypes.guess_type(str(dest))[0] or "image/png"
        b64 = base64.b64encode(dest.read_bytes()).decode("ascii")
        return jsonify({
            "attachment": {
                "type": "image",
                "name": f.filename,
                "url": f"/api/chat/uploads/{stored_name}",
                "path": str(dest),
                "mime": mime,
                "size": size,
                "data": b64,
            }
        })
    if _is_binary_file(dest):
        mime = mimetypes.guess_type(str(dest))[0] or "application/octet-stream"
        return jsonify({
            "attachment": {
                "type": "file",
                "name": f.filename,
                "url": f"/api/chat/uploads/{stored_name}",
                "path": str(dest),
                "mime": mime,
                "size": size,
            }
        })
    try:
        text = dest.read_text(encoding="utf-8", errors="replace")
        if len(text) > 120_000:
            text = text[:120_000] + "\n...[truncated]..."
        return jsonify({
            "attachment": {
                "type": "text",
                "name": f.filename,
                "url": f"/api/chat/uploads/{stored_name}",
                "path": str(dest),
                "size": size,
                "content": text,
            }
        })
    except Exception as exc:
        return jsonify({"error": f"Could not read file: {exc}"}), 400


@chat_bp.route("/api/chat/uploads/<filename>", methods=["GET"])
def api_chat_get_upload(filename: str):
    if not re.fullmatch(r"[A-Za-z0-9._-]+", filename):
        return jsonify({"error": "Invalid filename"}), 400
    return send_from_directory(str(CHAT_UPLOADS_DIR), filename)


@chat_bp.route("/api/chat/open-file", methods=["POST"])
def api_chat_open_file():
    """Open an uploaded attachment or active-project file using the OS default application."""
    import sys

    data = request.get_json(silent=True) or {}
    raw_url = str(data.get("url") or "").strip()
    raw_path = str(data.get("path") or "").strip()
    proj_name = str(data.get("project") or "").strip()

    uploads_root = CHAT_UPLOADS_DIR.resolve()
    target: Optional[Path] = None

    if raw_url.startswith("/api/chat/uploads/"):
        fname = raw_url[len("/api/chat/uploads/"):].split("?", 1)[0].split("#", 1)[0]
        if re.fullmatch(r"[A-Za-z0-9._-]+", fname):
            cand = (uploads_root / fname).resolve()
            try:
                cand.relative_to(uploads_root)
                if cand.is_file():
                    target = cand
            except ValueError:
                target = None

    if target is None and raw_path:
        proj = _find_project(proj_name) if proj_name else None
        proj_root = Path(proj["path"]).resolve() if (proj and proj.get("path") and os.path.isdir(proj["path"])) else None
        if os.path.isabs(raw_path):
            cand = Path(raw_path).resolve()
            for allowed_root in (uploads_root, proj_root):
                if allowed_root is None:
                    continue
                try:
                    cand.relative_to(allowed_root)
                    if cand.is_file():
                        target = cand
                        break
                except ValueError:
                    continue
        elif proj_root is not None:
            cand = (proj_root / raw_path.lstrip("/\\")).resolve()
            try:
                cand.relative_to(proj_root)
                if cand.is_file():
                    target = cand
            except ValueError:
                target = None

    if target is None:
        return jsonify({"error": "File was not found or is outside allowed folders."}), 404

    try:
        if os.name == "nt":
            os.startfile(str(target))
        elif sys.platform == "darwin" and shutil.which("open"):
            subprocess.Popen(["open", str(target)], close_fds=True)
        elif shutil.which("xdg-open"):
            subprocess.Popen(["xdg-open", str(target)], close_fds=True)
        else:
            return jsonify({"error": "Opening files with their default app is not supported on this OS."}), 501
    except OSError as exc:
        return jsonify({"error": f"Could not open file in default app: {exc}"}), 500

    return jsonify({"ok": True, "openedWith": "default-app", "name": target.name})


@chat_bp.route("/api/chat/runs", methods=["GET"])
def api_chat_list_runs():
    """List all active chat runs and recently finished runs across all workspaces."""
    runs: List[Dict[str, Any]] = []
    with _ACTIVE_RUNS_LOCK:
        for st in _ACTIVE_RUNS.values():
            if st.get("done") or st.get("finished"):
                continue
            approval_count = len(st.get("approvals") or {})
            model_val = str(st.get("model") or "")
            runs.append({
                "run_id": str(st.get("run_id") or ""),
                "project": str(st.get("project") or ""),
                "chat_id": str(st.get("chat_id") or ""),
                "title": str(st.get("title") or "New chat"),
                "model": model_val,
                "provider": str(st.get("provider") or _provider_for_model(model_val)),
                "assistant_id": str(st.get("assistant_id") or ""),
                "status_text": str(st.get("status_text") or "Running…"),
                "started_at": float(st.get("started_at") or 0.0),
                "waiting_approval": approval_count > 0,
                "approval_count": approval_count,
            })
        recent = [dict(r) for r in _RECENT_FINISHED_RUNS]
    runs.sort(key=lambda r: (not r["waiting_approval"], r["started_at"]))
    return jsonify({"runs": runs, "recent": recent})


@chat_bp.route("/api/chat/runs/recent/<run_id>", methods=["DELETE"])
def api_chat_dismiss_recent_run(run_id: str):
    rid = str(run_id or "").strip()
    with _ACTIVE_RUNS_LOCK:
        _RECENT_FINISHED_RUNS[:] = [r for r in _RECENT_FINISHED_RUNS if str(r.get("run_id") or "") != rid]
        remaining = [dict(r) for r in _RECENT_FINISHED_RUNS]
    return jsonify({"ok": True, "recent": remaining})


@chat_bp.route("/api/chat/runs/clear-recent", methods=["POST"])
def api_chat_clear_recent_runs():
    with _ACTIVE_RUNS_LOCK:
        _RECENT_FINISHED_RUNS.clear()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/runs/<run_id>/events", methods=["GET"])
def api_chat_run_events(run_id: str):
    since_raw = request.args.get("since", "0")
    try:
        since = max(0, int(since_raw))
    except (TypeError, ValueError):
        since = 0
    with _ACTIVE_RUNS_LOCK:
        run_state = _ACTIVE_RUNS.get(run_id)
    if not run_state:
        return jsonify({"active": False, "error": "Run not active"}), 404
    return Response(
        stream_with_context(_subscribe_run(run_state, since=since)),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@chat_bp.route("/api/chat/stop", methods=["POST"])
def api_chat_stop():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    project_name = str(data.get("project") or "")
    chat_id = str(data.get("chat_id") or "")
    with _ACTIVE_RUNS_LOCK:
        if not run_id and project_name and chat_id:
            run_id = _ACTIVE_CHAT_RUNS.get((project_name, chat_id), "")
        state = _ACTIVE_RUNS.get(run_id)
        if not state:
            return jsonify({"ok": False, "error": "Run not active"}), 404
        state["cancel"].set()
        for pending in state["approvals"].values():
            pending["decision"] = "deny"
            pending["event"].set()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/approve", methods=["POST"])
def api_chat_approve():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    approval_id = str(data.get("approval_id") or "")
    decision = str(data.get("decision") or "deny").lower()
    comment = str(data.get("comment") or "").strip()
    with _ACTIVE_RUNS_LOCK:
        state = _ACTIVE_RUNS.get(run_id) or _ACTIVE_DIALOGUE_RUNS.get(run_id)
        if not state:
            return jsonify({"ok": False, "error": "Run not active"}), 404
        if decision == "allow_all":
            state["allow_all"] = True
            decision = "allow"
        entry = state["approvals"].get(approval_id)
        if not entry:
            return jsonify({"ok": False, "error": "Approval not found"}), 404
        if decision == "allow":
            entry["decision"] = "allow"
        elif decision == "replan":
            entry["decision"] = "replan"
        elif decision == "comment":
            entry["decision"] = "comment"
        elif decision == "edit_brief":
            entry["decision"] = "edit_brief"
        else:
            entry["decision"] = "deny"
        if comment:
            entry["comment"] = comment[:24000]
        entry["event"].set()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/fork", methods=["POST"])
def api_chat_fork(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    src = _load_chat(proj["name"], chat_id)
    if not src:
        return jsonify({"error": "Chat not found"}), 404

    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        data = {}
    msg_id = str(data.get("message_id") or "").strip()
    src_msgs = src.get("messages") or []
    if msg_id:
        idx = next((i for i, m in enumerate(src_msgs) if str(m.get("id") or "") == msg_id), -1)
        if idx < 0:
            return jsonify({"error": "Message not found"}), 404
        sliced_msgs = src_msgs[:idx + 1]
    else:
        sliced_msgs = src_msgs

    copied_msgs: List[Dict[str, Any]] = []
    for m in sliced_msgs:
        cloned = copy.deepcopy(m)
        if isinstance(cloned, dict):
            cloned["id"] = f"m_{uuid.uuid4().hex[:10]}"
            cloned.pop("in_progress", None)
            cloned.pop("status_text", None)
            copied_msgs.append(cloned)

    base_title = re.sub(r"\s*\(fork\)\s*$", "", str(src.get("title") or "New chat").strip()).strip() or "New chat"
    fork_title = f"{base_title[:113]} (fork)"
    now = _now_iso()
    cfg = _load_chat_config()
    forked = {
        "id": f"c_{int(time.time())}_{uuid.uuid4().hex[:6]}",
        "project": proj["name"],
        "title": fork_title,
        "model": str(src.get("model") or cfg["default_model"]),
        "effort": str(src.get("effort") or cfg["default_effort"]),
        "access_mode": str(src.get("access_mode") or cfg["default_access_mode"]),
        "enabled_tools": list(src.get("enabled_tools") if isinstance(src.get("enabled_tools"), list) else cfg["default_enabled_tools"]),
        "order_locked": False,
        "needs_debug": False,
        # Reset provider session/thread IDs so the branch starts its own history seeded from messages.
        "codex_thread_id": "",
        "pi_session_id": "",
        "kiro_session_id": "",
        "summary": str(src.get("summary") or ""),
        "forked_from": {
            "chat_id": str(src.get("id") or chat_id),
            "title": str(src.get("title") or ""),
            "message_id": msg_id,
        },
        "created_at": now,
        "updated_at": now,
        "context_tokens": 0,
        "messages": copied_msgs,
    }
    _save_chat(forked)
    _register_new_chat_in_order(proj["name"], forked["id"])
    return jsonify({"ok": True, "chat": forked})


def _parse_iso_ts(val: str) -> float:
    raw = str(val or "").strip()
    if not raw:
        return 0.0
    try:
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        return dt.datetime.fromisoformat(raw).timestamp()
    except Exception:
        return 0.0


def _chat_last_activity_iso(chat: Dict[str, Any]) -> str:
    msgs = chat.get("messages") or []
    best = ""
    best_ts = 0.0
    for m in reversed(msgs):
        if not isinstance(m, dict):
            continue
        ts_str = str(m.get("timestamp") or m.get("created_at") or "").strip()
        if ts_str:
            ts = _parse_iso_ts(ts_str)
            if ts > best_ts:
                best_ts = ts
                best = ts_str
            break
    if not best:
        best = str(chat.get("updated_at") or chat.get("created_at") or "").strip()
    return best


def _last_assistant_excerpt(chat: Dict[str, Any], max_len: int = 220) -> str:
    msgs = chat.get("messages") or []
    for m in reversed(msgs):
        if not isinstance(m, dict) or m.get("role") != "assistant":
            continue
        raw = str(m.get("content") or m.get("text") or "").strip()
        if not raw:
            continue
        one_line = re.sub(r"\s+", " ", raw).strip()
        if len(one_line) > max_len:
            return one_line[: max_len - 1].rstrip() + "…"
        return one_line
    return ""


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/other-changes", methods=["GET"])
def api_chat_other_changes(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    current_chat = _load_chat(proj["name"], chat_id)
    if not current_chat:
        return jsonify({"error": "Chat not found"}), 404

    include_all = str(request.args.get("all") or "").strip().lower() in {"1", "true", "yes"}
    since_iso = _chat_last_activity_iso(current_chat)
    since_ts = _parse_iso_ts(since_iso)

    cp_base = _cp_root(proj["name"])
    threads_out: List[Dict[str, Any]] = []
    newer_files_set = set()
    newer_thread_count = 0

    if cp_base.is_dir():
        for entry in cp_base.iterdir():
            if not entry.is_dir():
                continue
            other_id = entry.name
            if other_id.startswith("_") or other_id == chat_id:
                continue
            if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", other_id):
                continue

            file_map: Dict[str, Dict[str, Any]] = {}
            latest_change_iso = ""
            latest_change_ts = 0.0
            turn_count = 0
            total_ins = 0
            total_dels = 0
            has_newer_turn = False

            for tp in entry.glob("*.json"):
                try:
                    rec = json.loads(tp.read_text(encoding="utf-8", errors="replace"))
                except Exception:
                    continue
                if not isinstance(rec, dict) or rec.get("reverted"):
                    continue
                rec_iso = str(rec.get("created_at") or "").strip()
                rec_ts = _parse_iso_ts(rec_iso)
                is_turn_newer = (since_ts <= 0.0) or (rec_ts > since_ts)
                if not include_all and not is_turn_newer:
                    continue
                rec_files = rec.get("files") or []
                active_files = [f for f in rec_files if isinstance(f, dict) and not f.get("reverted") and f.get("path")]
                if not active_files:
                    continue

                turn_count += 1
                if is_turn_newer:
                    has_newer_turn = True
                if rec_ts >= latest_change_ts:
                    latest_change_ts = rec_ts
                    latest_change_iso = rec_iso

                for f in active_files:
                    rel = str(f.get("path") or "").strip()
                    ins = int(f.get("insertions") or 0)
                    dels = int(f.get("deletions") or 0)
                    total_ins += ins
                    total_dels += dels
                    prev = file_map.get(rel)
                    if prev is None:
                        file_map[rel] = {
                            "path": rel,
                            "status": str(f.get("status") or "modified"),
                            "insertions": ins,
                            "deletions": dels,
                            "binary": bool(f.get("binary")),
                            "latest_at": rec_iso,
                            "latest_ts": rec_ts,
                        }
                    else:
                        prev["insertions"] += ins
                        prev["deletions"] += dels
                        if rec_ts >= prev["latest_ts"]:
                            prev["status"] = str(f.get("status") or prev["status"])
                            prev["latest_at"] = rec_iso
                            prev["latest_ts"] = rec_ts

            if not file_map:
                continue

            other_chat = _load_chat(proj["name"], other_id) or {}
            forked_from = other_chat.get("forked_from") if isinstance(other_chat.get("forked_from"), dict) else None
            is_fork_of_current = bool(forked_from and str(forked_from.get("chat_id") or "") == chat_id)

            files_list = [
                {
                    "path": item["path"],
                    "status": item["status"],
                    "insertions": item["insertions"],
                    "deletions": item["deletions"],
                    "binary": item["binary"],
                }
                for item in sorted(file_map.values(), key=lambda x: x["path"])
            ]

            if has_newer_turn:
                newer_thread_count += 1
                for item in files_list:
                    newer_files_set.add(item["path"])

            threads_out.append({
                "chat_id": other_id,
                "title": str(other_chat.get("title") or other_id),
                "model": str(other_chat.get("model") or ""),
                "is_fork_of_current": is_fork_of_current,
                "forked_from": forked_from,
                "is_newer": has_newer_turn,
                "latest_change_at": latest_change_iso,
                "latest_change_ts": latest_change_ts,
                "turn_count": turn_count,
                "total_insertions": total_ins,
                "total_deletions": total_dels,
                "files": files_list,
                "last_assistant_excerpt": _last_assistant_excerpt(other_chat),
            })

    threads_out.sort(
        key=lambda t: (
            1 if t["is_fork_of_current"] else 0,
            1 if t["is_newer"] else 0,
            t["latest_change_ts"],
        ),
        reverse=True,
    )
    for t in threads_out:
        t.pop("latest_change_ts", None)

    return jsonify({
        "ok": True,
        "project": proj["name"],
        "chat_id": chat_id,
        "since_at": since_iso,
        "newer_thread_count": newer_thread_count,
        "newer_file_count": len(newer_files_set),
        "threads": threads_out,
    })


@chat_bp.route("/api/chat/projects/<project>/threads/<chat_id>/summarize", methods=["POST"])
def api_chat_summarize(project: str, chat_id: str):
    proj = _find_project(project)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404
    if not chat.get("messages"):
        return jsonify({"error": "Nothing to summarize yet"}), 400

    cfg = _load_chat_config()
    data = request.get_json(silent=True) or {}
    model = str(data.get("model") or cfg.get("summary_model") or cfg["default_model"]).strip()
    provider = _provider_for_model(model)
    if not cfg["enabled_providers"].get(provider, True):
        return jsonify({"error": f"{provider.title()} is disabled in Chat Providers settings."}), 400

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
    try:
        if provider == "gemini":
            get_proxy = _DEPS.get("get_gemini_proxy_config")
            ensure_proxy = _DEPS.get("ensure_gemini_proxy_running")
            if not get_proxy:
                raise RuntimeError("Gemini proxy helper not configured")
            proxy_url, proxy_key, proxy_enabled = get_proxy()
            if not proxy_enabled:
                raise RuntimeError("Gemini proxy is disabled")
            if ensure_proxy:
                running, proxy_status = ensure_proxy(on_use=True)
                if not running:
                    raise RuntimeError(f"Gemini proxy unavailable: {proxy_status}")
            url = f"{proxy_url}/v1beta/models/{quote(model, safe='')}:generateContent"
            resp = requests.post(url, params={"key": proxy_key}, json={"contents": [{"role": "user", "parts": [{"text": prompt}]}]}, timeout=35)
            resp.raise_for_status()
            parts = ((resp.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
            summary_text = "".join(str(p.get("text") or "") for p in parts).strip()
        elif provider == "ollama":
            summary_text = _call_ollama_generate(
                model.split(":", 1)[1].strip(),
                prompt,
                system_instruction="Return a concise technical summary only.",
                timeout=180,
            )
        elif provider == "live":
            dummy_chat = {"id": f"summary_{uuid.uuid4().hex[:10]}", "project": proj["name"], "model": model, "messages": [], "summary": "", "codex_thread_id": "", "pi_session_id": "", "kiro_session_id": "", "effort": "off", "access_mode": "read", "enabled_tools": []}
            assistant_msg = {"content": "", "tool_calls": [], "segments": []}
            cancel_event = threading.Event()
            run_state = {"cancel": cancel_event, "approvals": {}, "allow_all": False}
            generator = _run_live_turn(
                chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1].strip(),
                effort="off", access_mode="read", cwd=proj["path"],
                sys_inst="Return a concise technical summary only.",
                history_messages=[{"role": "user", "content": prompt}], enabled_tools=[],
                run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event,
                checkpoint=lambda force=False: None, status_event=lambda text: "",
            )
            for _event in generator:
                pass
            summary_text = str(assistant_msg.get("content") or "").strip()
        else:
            dummy_chat = {"id": f"summary_{uuid.uuid4().hex[:10]}", "project": proj["name"], "model": model, "messages": [], "summary": "", "codex_thread_id": "", "pi_session_id": "", "kiro_session_id": "", "effort": "low", "access_mode": "read", "enabled_tools": []}
            assistant_msg = {"content": "", "tool_calls": [], "segments": []}
            cancel_event = threading.Event()
            run_state = {"cancel": cancel_event, "approvals": {}, "allow_all": False}
            checkpoint = lambda force=False: None
            status_event = lambda text: ""
            if provider == "codex":
                generator = _run_codex_app_server_turn(chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1], effort="low", access_mode="read", cwd=proj["path"], user_text=prompt, attachments=[], skill_blocks=[], codex_account_id=str(data.get("codexAccountId") or ""), run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event, checkpoint=checkpoint, status_event=status_event, save_chat_fn=lambda _chat: None)
            elif provider == "kiro":
                generator = _run_kiro_acp_turn(chat=dummy_chat, assistant_msg=assistant_msg, model_id=model.split(":", 1)[1], effort="low", access_mode="read", cwd=proj["path"], user_text=prompt, attachments=[], skill_blocks=[], run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event, checkpoint=checkpoint, status_event=status_event, save_chat_fn=lambda _chat: None)
            else:
                generator = _run_pi_rpc_turn(chat=dummy_chat, assistant_msg=assistant_msg, model_ref=model.split(":", 1)[1], effort="low", access_mode="read", cwd=proj["path"], user_text=prompt, attachments=[], system_instruction="Return a concise technical summary only.", auto_continue_truncated=False, auto_continue_overload=False, run_id=dummy_chat["id"], run_state=run_state, cancel_event=cancel_event, checkpoint=checkpoint, status_event=status_event)
            for _event in generator:
                pass
            summary_text = str(assistant_msg.get("content") or "").strip()
        if not summary_text:
            return jsonify({"error": "Model returned empty summary"}), 502
        summary_chat = {
            "id": f"c_{int(time.time())}_{uuid.uuid4().hex[:6]}",
            "project": proj["name"],
            "title": f"Summary — {str(chat.get('title') or 'Conversation')[:90]}",
            "model": model,
            "effort": "low",
            "access_mode": "read",
            "enabled_tools": [],
            "order_locked": False,
            "codex_thread_id": "",
            "pi_session_id": "",
            "kiro_session_id": "",
            "summary": "",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
            "context_tokens": 0,
            "messages": [{"id": f"summary_{uuid.uuid4().hex[:8]}", "role": "assistant", "content": summary_text, "model": model, "provider": provider, "tool_calls": [], "segments": []}],
            "summarized_from": {"chat_id": chat["id"], "title": chat.get("title", "")},
        }
        _save_chat(summary_chat)
        _register_new_chat_in_order(proj["name"], summary_chat["id"])
        return jsonify({"ok": True, "summary": summary_text, "chat": summary_chat})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 502


def _review_needs_fixes(review_text: str) -> bool:
    text = str(review_text or "").strip()
    if not text:
        return False
    return bool(re.search(r"\bNEEDS\s+FIXES?\b", text, re.IGNORECASE))


def _pick_default_gemini_model() -> str:
    loader = _DEPS.get("load_models_from_usage_counts")
    if loader:
        for m in loader():
            val = str(m.get("val") or "").strip()
            if val and not val.lower().startswith(("codex:", "pi:", "kiro:", "ollama:", "live:")):
                return val
    return "gemini-2.5-flash"


def _get_workspace_git_diff(cwd: str, max_chars: int = 18000) -> str:
    if not cwd or not os.path.isdir(cwd):
        return ""
    try:
        status_proc = subprocess.run(
            ["git", "status", "--short"],
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=_CREATE_NO_WINDOW,
            timeout=10,
        )
        status_text = (status_proc.stdout or "").strip() if status_proc.returncode == 0 else ""

        proc = subprocess.run(
            ["git", "diff", "--stat"],
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=_CREATE_NO_WINDOW,
            timeout=10,
        )
        stat = (proc.stdout or "").strip() if proc.returncode == 0 else ""

        proc2 = subprocess.run(
            ["git", "diff", "--unified=3"],
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=_CREATE_NO_WINDOW,
            timeout=15,
        )
        diff = (proc2.stdout or "").strip() if proc2.returncode == 0 else ""

        untracked_sections: List[str] = []
        ls_proc = subprocess.run(
            ["git", "ls-files", "--others", "--exclude-standard", "-z"],
            cwd=cwd,
            capture_output=True,
            creationflags=_CREATE_NO_WINDOW,
            timeout=10,
        )
        if ls_proc.returncode == 0 and ls_proc.stdout:
            root = Path(cwd).resolve()
            untracked_paths = [
                p.decode("utf-8", errors="replace")
                for p in ls_proc.stdout.split(b"\x00")
                if p
            ]
            max_files = 12
            remaining_chars = 6000
            for rel in untracked_paths[:max_files]:
                rel_norm = rel.replace("\\", "/")
                target = (root / rel).resolve()
                try:
                    target.relative_to(root)
                except ValueError:
                    continue
                if not target.is_file():
                    continue
                try:
                    size = target.stat().st_size
                    if size > 64 * 1024:
                        untracked_sections.append(f"#### `{rel_norm}`\n_(new file, {size} bytes — preview skipped)_")
                        continue
                    raw = target.read_bytes()
                    if b"\x00" in raw[:4096]:
                        untracked_sections.append(f"#### `{rel_norm}`\n_(new binary file, {size} bytes — preview skipped)_")
                        continue
                    if remaining_chars <= 0:
                        untracked_sections.append(f"#### `{rel_norm}`\n_(new file, {size} bytes — preview budget reached)_")
                        continue
                    limit = min(2500, remaining_chars)
                    text = raw.decode("utf-8", errors="replace")
                    snippet = text[:limit]
                    remaining_chars -= len(snippet)
                    truncated_note = "\n...(truncated)" if len(text) > limit else ""
                    untracked_sections.append(f"#### `{rel_norm}` (new)\n```\n{snippet}{truncated_note}\n```")
                except OSError:
                    continue
            if len(untracked_paths) > max_files:
                untracked_sections.append(f"_(+{len(untracked_paths) - max_files} more untracked files omitted)_")

        if not diff and not untracked_sections:
            return ""

        parts: List[str] = []
        if status_text:
            parts.append(f"### Status\n```\n{status_text[:4000]}\n```")
        if stat:
            parts.append(f"### Diff Stat\n```\n{stat[:4000]}\n```")
        if diff:
            diff_block = f"### Diff\n```diff\n{diff[:max_chars]}\n```"
            if len(diff) > max_chars:
                diff_block += "\n\n_(diff truncated)_"
            parts.append(diff_block)
        if untracked_sections:
            parts.append("### New Untracked Files\n" + "\n\n".join(untracked_sections))
        return "\n\n".join(parts)
    except Exception:
        return ""


def _run_gemini_readonly_step(
    *,
    proj: Dict[str, Any],
    chat: Dict[str, Any],
    model: str,
    effort: str,
    sys_inst: str,
    user_prompt: str,
    enabled_tools: List[str],
    max_loops: int,
    cancel_event: threading.Event,
    status_event: Callable[[str], str],
    step_label: str,
    emit_token: Callable[[str], None],
    on_tool_start: Callable[[Dict[str, Any]], None],
    on_tool_result: Callable[[Dict[str, Any]], None],
    attachments: Optional[List[Dict[str, Any]]] = None,
    user_segments: Optional[List[Dict[str, Any]]] = None,
) -> Generator[str, None, str]:
    get_proxy = _DEPS.get("get_gemini_proxy_config")
    ensure_proxy = _DEPS.get("ensure_gemini_proxy_running")
    load_gcli = _DEPS.get("load_gemini_cli_tools")
    if not get_proxy:
        raise RuntimeError("Gemini proxy configuration helper not available.")
    proxy_url, proxy_key, proxy_enabled = get_proxy()
    if not proxy_enabled:
        raise RuntimeError("Gemini CLI proxy is disabled in tui_config.json.")
    if ensure_proxy:
        running, st = ensure_proxy(on_use=True)
        if not running:
            raise RuntimeError(f"Gemini CLI proxy could not be reached ({st}).")

    read_only_tools = [t for t in enabled_tools if t in READ_ONLY_SAFE_TOOLS and t not in MUTATING_OR_EXEC_TOOLS]
    tools_decl: List[Dict[str, Any]] = []
    gcli_mod = None
    if read_only_tools:
        try:
            tools_decl = _get_gemini_tool_decls(read_only_tools, "read")
            gcli_mod = load_gcli() if load_gcli else None
        except Exception as exc:
            yield status_event(f"{step_label}: tools unavailable ({exc})")

    if attachments:
        init_msg: Dict[str, Any] = {"role": "user", "content": user_prompt, "attachments": attachments}
        if user_segments:
            init_msg["segments"] = user_segments
        contents = _messages_to_gemini_contents([init_msg])
    else:
        contents = [{"role": "user", "parts": [{"text": user_prompt}]}]
    target_cwd = Path(proj["path"]) if (proj.get("path") and os.path.isdir(proj["path"])) else BASE_DIR
    collected_text = ""

    for _loop_idx in range(max(1, min(max_loops, 8))):
        if cancel_event.is_set():
            break
        gen_cfg: Dict[str, Any] = {"temperature": 0.25}
        budget = _effort_to_thinking_budget(effort)
        if budget:
            gen_cfg["thinkingConfig"] = {"thinkingBudget": budget}
        payload: Dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": sys_inst}]},
            "contents": contents,
            "generationConfig": gen_cfg,
        }
        if tools_decl:
            payload["tools"] = tools_decl

        function_calls: List[Dict[str, Any]] = []
        model_parts_raw: List[Dict[str, Any]] = []
        turn_text = ""

        yield status_event(f"{step_label}…" if _loop_idx == 0 else f"{step_label} (reading results)…")
        for chunk in _call_proxy_stream(proxy_url, proxy_key, model, payload, cancel_event, timeout=180):
            if cancel_event.is_set():
                break
            for cand in chunk.get("candidates") or []:
                for part in (cand.get("content") or {}).get("parts") or []:
                    if part.get("functionCall"):
                        function_calls.append(part["functionCall"])
                        model_parts_raw.append(part)
                    elif part.get("text"):
                        if part.get("thought"):
                            continue
                        txt = str(part["text"])
                        turn_text += txt
                        collected_text += txt
                        emit_token(txt)
                        yield _sse("token", {"text": txt})

        if cancel_event.is_set() or not function_calls:
            break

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
            on_tool_start(tc_record)
            if t_name in MUTATING_OR_EXEC_TOOLS or t_name not in READ_ONLY_SAFE_TOOLS:
                tc_record["status"] = "denied"
                tc_record["result"] = f"Blocked in read-only orchestration step: {t_name}"
                on_tool_result(tc_record)
                yield _sse("tool_result", tc_record)
                response_parts.append({"functionResponse": {"name": t_name, "response": {"result": tc_record["result"]}}})
                continue

            _mark_tool_start(tc_record)
            yield _sse("tool_start", tc_record)
            try:
                if gcli_mod is None and load_gcli:
                    gcli_mod = load_gcli()
                result_str = str(gcli_mod.execute_tool(t_name, dict(t_args), cwd=target_cwd))
                tc_record["status"] = "done"
                tc_record["result"] = result_str[:24000]
            except Exception as exc:
                result_str = f"Error executing {t_name}: {exc}"
                tc_record["status"] = "error"
                tc_record["result"] = result_str
            _mark_tool_end(tc_record)
            on_tool_result(tc_record)
            yield _sse("tool_result", tc_record)
            response_parts.append({"functionResponse": {"name": t_name, "response": {"result": result_str[:16000]}}})

        if response_parts:
            contents.append({"role": "user", "parts": response_parts})
            if turn_text and not collected_text.endswith("\n"):
                collected_text += "\n\n"
                emit_token("\n\n")
                yield _sse("token", {"text": "\n\n"})

    return collected_text.strip()


def _get_live_browser_errors_context(max_console: int = 15, max_network: int = 12) -> str:
    """Read captured console and network errors from the active shared browser tab."""
    try:
        from browser_backend import _MANAGER
    except Exception:
        return ""
    try:
        if not _MANAGER.is_reachable():
            return ""
        status = _MANAGER.status()
        active_tab = status.get("active_tab") or {}
        tab_id = str(active_tab.get("id") or "") or None
        tab_url = str(active_tab.get("url") or "")
        if not tab_url or tab_url == "about:blank":
            return ""
        all_console = _MANAGER.get_console(tab_id, clear=False) or []
        net_errors = _MANAGER.get_network(tab_id, clear=False) or []
        has_console_error = any(str(item.get("level") or "").lower() == "error" for item in all_console)
        if not has_console_error and not net_errors:
            return ""
        console_logs = [
            item for item in all_console
            if str(item.get("level") or "").lower() in ("error", "warning")
        ]
        lines = [f"## Live Browser Errors (Active Tab: {tab_url})"]
        if console_logs:
            lines.append("### Console Errors / Warnings")
            for item in console_logs[-max_console:]:
                lvl = str(item.get("level") or "error").upper()
                txt = str(item.get("text") or "").strip()[:500]
                if txt:
                    lines.append(f"- [{lvl}] {txt}")
        if net_errors:
            lines.append("### Failed Network Requests")
            for item in net_errors[-max_network:]:
                st = item.get("status")
                st_label = f"HTTP {st}" if st else "NET ERR"
                st_text = str(item.get("statusText") or "").strip()[:120]
                url = str(item.get("url") or "").strip()[:240]
                rtype = str(item.get("resourceType") or "").strip()
                parts = [f"[{st_label}]"]
                if rtype:
                    parts.append(f"({rtype})")
                if st_text:
                    parts.append(st_text)
                if url:
                    parts.append(url)
                lines.append("- " + " ".join(parts))
        return "\n".join(lines)
    except Exception:
        return ""


ORCH_ALLOWED_PROVIDERS = ("gemini", "codex", "pi", "kiro", "live")


def _pick_default_model_for_provider(provider: str, fallback: str = "") -> str:
    p = str(provider or "").lower()
    if p == "gemini":
        return _pick_default_gemini_model()
    if p == "codex":
        models = _list_codex_app_server_models(force=False)
        return str(models[0]["val"]) if models else (fallback or "codex:gpt-6-luna")
    if p == "pi":
        models = _list_pi_models(force=False)
        return str(models[0]["val"]) if models else fallback
    if p == "kiro":
        models = _list_kiro_models(force=False)
        return str(models[0]["val"]) if models else (fallback or "kiro:auto")
    if p == "live":
        models = _list_live_models()
        return str(models[0]["val"]) if models else (fallback or "live:gemini-4-live")
    return fallback


def _is_context_limit_error(err_text: str) -> bool:
    low = str(err_text or "").lower()
    if not low:
        return False
    return any(tok in low for tok in (
        "maximum number of tokens",
        "token count exceeds",
        "exceeds the maximum",
        "context length",
        "context_length_exceeded",
        "too many tokens",
        "input_token_limit",
        "payload too large",
    ))


def _trim_gemini_history(
    chat: Dict[str, Any],
    history_messages: List[Dict[str, Any]],
    sys_inst: str,
    budget_tokens: int,
) -> Tuple[List[Dict[str, Any]], int, int, int]:
    """Keep Gemini history within context budget while preserving a compact briefing of older turns."""
    sys_tok = _estimate_tokens(sys_inst)
    msg_toks = [_estimate_message_tokens(m) for m in history_messages]
    total_tok = sys_tok + sum(msg_toks)
    if total_tok <= int(budget_tokens * 0.92) or len(history_messages) <= 2:
        return history_messages, 0, total_tok, total_tok

    target_msg_budget = max(8000, int(budget_tokens * 0.72) - sys_tok)
    kept_rev: List[Dict[str, Any]] = []
    used = 0
    for m, tok in zip(reversed(history_messages), reversed(msg_toks)):
        if kept_rev and used + tok > target_msg_budget:
            break
        kept_rev.append(m)
        used += tok
    kept = list(reversed(kept_rev))
    dropped_count = len(history_messages) - len(kept)
    if dropped_count <= 0:
        return history_messages, 0, total_tok, total_tok

    dropped_msgs = history_messages[:dropped_count]
    recap_lines = []
    for dm in dropped_msgs[-12:]:
        role_lbl = "User" if dm.get("role") == "user" else "Assistant"
        body = str(dm.get("content") or "").strip()
        if body:
            recap_lines.append(f"{role_lbl}: {body[:400]}")
    if recap_lines:
        recap_msg = {
            "role": "user",
            "content": (
                f"[Context Trim Notice — {dropped_count} earlier message(s) were condensed to stay within the "
                "context budget. Highlights of earlier turns:]\n\n" + "\n".join(recap_lines)
            ),
        }
        kept = [recap_msg] + kept
    after_tok = sys_tok + sum(_estimate_message_tokens(m) for m in kept)
    return kept, dropped_count, total_tok, after_tok


def _run_gemini_turn(
    *,
    proj: Dict[str, Any],
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model: str,
    effort: str,
    access_mode: str,
    sys_inst: str,
    history_messages: List[Dict[str, Any]],
    enabled_tools: List[str],
    max_loops: int,
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    on_before_mutating_tool: Optional[Callable[[], None]] = None,
    enable_context_recovery: bool = False,
    force_reseed: bool = False,
) -> Generator[str, None, None]:
    get_proxy = _DEPS.get("get_gemini_proxy_config")
    ensure_proxy = _DEPS.get("ensure_gemini_proxy_running")
    load_gcli = _DEPS.get("load_gemini_cli_tools")
    if not get_proxy:
        raise RuntimeError("Gemini proxy configuration helper not available.")
    proxy_url, proxy_key, proxy_enabled = get_proxy()
    if not proxy_enabled:
        raise RuntimeError("Gemini CLI proxy is disabled in tui_config.json.")
    if ensure_proxy:
        running, st = ensure_proxy(on_use=True)
        if not running:
            raise RuntimeError(f"Gemini CLI proxy could not be reached ({st}).")

    def _append_text(text: str) -> None:
        if not text:
            return
        segs = assistant_msg.setdefault("segments", [])
        if segs and segs[-1].get("type") == "text":
            segs[-1]["text"] = segs[-1].get("text", "") + text
        else:
            segs.append({"type": "text", "text": text})

    def _append_tool(tc_id: str) -> None:
        if not tc_id:
            return
        segs = assistant_msg.setdefault("segments", [])
        if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
            segs.append({"type": "tool", "id": tc_id})

    cfg_now = _load_chat_config()
    ctx_budget = int(cfg_now.get("context_budget_tokens") or 128000)
    effective_history = history_messages
    if enable_context_recovery:
        effective_history, dropped_cnt, tok_before, tok_after = _trim_gemini_history(
            chat, history_messages, sys_inst, ctx_budget
        )
        if dropped_cnt > 0:
            notice = {
                "status": "reseeded",
                "provider": "gemini",
                "reason": "context_trimmed",
                "label": f"Context exceeded budget (~{tok_before // 1000}k tok) · trimmed {dropped_cnt} older messages (~{tok_after // 1000}k tok)",
                "detail": "Older messages were condensed to stay within the configured context budget. Use Summarize (/summ) to create a clean briefing.",
                "reseeded_messages": len(effective_history),
            }
            assistant_msg["context_notice"] = notice
            checkpoint(force=True)
            yield _sse("context_notice", notice)
        elif force_reseed and len(history_messages) > 1:
            reseed_block, reseed_count = _build_reseed_context_block(chat)
            if reseed_block:
                effective_history = [
                    {"role": "user", "content": "[Context Re-sync]\n\n" + reseed_block},
                    history_messages[-1],
                ]
            notice = {
                "status": "reseeded",
                "provider": "gemini",
                "reason": "force_reseed",
                "label": f"Re-synced Gemini context · {reseed_count} prior messages",
                "detail": "Rebuilt conversation context briefing for this turn.",
                "reseeded_messages": reseed_count,
            }
            assistant_msg["context_notice"] = notice
            checkpoint(force=True)
            yield _sse("context_notice", notice)

    contents = _messages_to_gemini_contents(effective_history)
    tools_decl: List[Dict[str, Any]] = []
    gcli_mod = None
    if enabled_tools:
        try:
            tools_decl = _get_gemini_tool_decls(enabled_tools, access_mode)
            gcli_mod = load_gcli() if load_gcli else None
        except Exception as exc:
            yield status_event(f"Tools unavailable: {exc}")

    target_cwd = Path(proj["path"]) if (proj.get("path") and os.path.isdir(proj["path"])) else BASE_DIR
    compacted_on_error = False

    for _loop_idx in range(max_loops):
        if cancel_event.is_set():
            break
        gen_cfg: Dict[str, Any] = {"temperature": 0.4}
        budget = _effort_to_thinking_budget(effort)
        if budget:
            gen_cfg["thinkingConfig"] = {"thinkingBudget": budget}
        payload: Dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": sys_inst}]},
            "contents": contents,
            "generationConfig": gen_cfg,
        }
        if tools_decl:
            payload["tools"] = tools_decl

        function_calls: List[Dict[str, Any]] = []
        model_parts_raw: List[Dict[str, Any]] = []
        turn_text = ""

        yield status_event("Thinking…" if _loop_idx == 0 else "Continuing with tool results…")
        try:
            for chunk in _call_proxy_stream(proxy_url, proxy_key, model, payload, cancel_event, timeout=240):
                if cancel_event.is_set():
                    break
                for cand in chunk.get("candidates") or []:
                    for part in (cand.get("content") or {}).get("parts") or []:
                        if part.get("functionCall"):
                            function_calls.append(part["functionCall"])
                            model_parts_raw.append(part)
                        elif part.get("text"):
                            if part.get("thought"):
                                continue
                            txt = str(part["text"])
                            turn_text += txt
                            assistant_msg["content"] += txt
                            _append_text(txt)
                            checkpoint()
                            yield _sse("token", {"text": txt})
        except Exception as gemini_exc:
            if (
                enable_context_recovery
                and not compacted_on_error
                and not turn_text
                and not assistant_msg["content"]
                and len(effective_history) > 1
                and _is_context_limit_error(str(gemini_exc))
            ):
                compacted_on_error = True
                reseed_block, reseed_count = _build_reseed_context_block(chat, max_msgs=8, max_chars=10000)
                compact_msgs = []
                if reseed_block:
                    compact_msgs.append({"role": "user", "content": "[Compacted Conversation Context]\n\n" + reseed_block})
                compact_msgs.append(effective_history[-1])
                contents = _messages_to_gemini_contents(compact_msgs)
                notice = {
                    "status": "reseeded",
                    "provider": "gemini",
                    "reason": "context_limit_compacted",
                    "label": f"Gemini token limit reached · compacted history to {reseed_count} recent turns",
                    "detail": str(gemini_exc)[:240],
                    "reseeded_messages": reseed_count,
                }
                assistant_msg["context_notice"] = notice
                checkpoint(force=True)
                yield _sse("context_notice", notice)
                yield status_event("Context limit hit — retrying with compacted history…")
                continue
            raise

        if cancel_event.is_set() or not function_calls:
            break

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
            _append_tool(tc_id)
            checkpoint(force=True)

            if access_mode == "read" and t_name in MUTATING_OR_EXEC_TOOLS:
                tc_record["status"] = "denied"
                tc_record["result"] = f"Blocked in Read-only mode: {t_name}"
                checkpoint(force=True)
                yield _sse("tool_result", tc_record)
                response_parts.append({"functionResponse": {"name": t_name, "response": {"result": tc_record["result"]}}})
                continue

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
                if entry.get("decision") != "allow" or cancel_event.is_set():
                    tc_record["status"] = "denied"
                    tc_record["result"] = "Denied by user."
                    yield _sse("tool_result", tc_record)
                    response_parts.append({"functionResponse": {"name": t_name, "response": {"result": tc_record["result"]}}})
                    continue
                tc_record["status"] = "running"

            _mark_tool_start(tc_record)
            yield _sse("tool_start", tc_record)
            checkpoint(force=True)

            if on_before_mutating_tool and t_name in MUTATING_OR_EXEC_TOOLS:
                on_before_mutating_tool()

            try:
                if gcli_mod is None and load_gcli:
                    gcli_mod = load_gcli()
                result_str = str(gcli_mod.execute_tool(t_name, dict(t_args), cwd=target_cwd))
                tc_record["status"] = "done"
                tc_record["result"] = result_str[:24000]
            except Exception as exc:
                result_str = f"Error executing {t_name}: {exc}"
                tc_record["status"] = "error"
                tc_record["result"] = result_str
            _mark_tool_end(tc_record)

            checkpoint(force=True)
            yield _sse("tool_result", tc_record)
            response_parts.append({"functionResponse": {"name": t_name, "response": {"result": result_str[:16000]}}})

        if response_parts:
            contents.append({"role": "user", "parts": response_parts})
            if turn_text and not assistant_msg["content"].endswith("\n"):
                assistant_msg["content"] += "\n\n"
                _append_text("\n\n")
                yield _sse("token", {"text": "\n\n"})


def _run_orch_readonly_step(
    *,
    proj: Dict[str, Any],
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model: str,
    effort: str = "low",
    sys_inst: str,
    user_prompt: str,
    enabled_tools: List[str],
    max_loops: int,
    codex_account_id: str,
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    step_label: str,
    emit_token: Callable[[str], None],
    on_tool_start: Callable[[Dict[str, Any]], None],
    on_tool_result: Callable[[Dict[str, Any]], None],
    attachments: Optional[List[Dict[str, Any]]] = None,
    skill_blocks: Optional[List[Dict[str, str]]] = None,
    user_segments: Optional[List[Dict[str, Any]]] = None,
) -> Generator[str, None, str]:
    """Run an orchestration Scout or Review step across Gemini, Codex, Pi, Kiro, or Live."""
    step_provider = _provider_for_model(model)
    step_effort = str(effort or "low").strip().lower() or "low"
    step_attachments = list(attachments or [])
    step_skills = list(skill_blocks or [])
    effective_sys_inst = sys_inst
    if step_skills and step_provider in ("gemini", "pi", "live"):
        skill_text = "\n\n".join(
            f"--- Active Skill: ${sk['name']} ---\n{sk['content']}"
            for sk in step_skills if isinstance(sk, dict) and sk.get("name")
        )
        if skill_text:
            effective_sys_inst = f"{sys_inst}\n\n{skill_text}"

    if step_provider == "gemini":
        return (yield from _run_gemini_readonly_step(
            proj=proj,
            chat=chat,
            model=model,
            effort=step_effort,
            sys_inst=effective_sys_inst,
            user_prompt=user_prompt,
            enabled_tools=enabled_tools,
            max_loops=max_loops,
            cancel_event=cancel_event,
            status_event=status_event,
            step_label=step_label,
            emit_token=emit_token,
            on_tool_start=on_tool_start,
            on_tool_result=on_tool_result,
            attachments=step_attachments,
            user_segments=user_segments,
        ))

    before_len = len(assistant_msg["content"])
    yield status_event(f"{step_label}…")
    dummy_chat: Dict[str, Any] = {
        "id": f"orch_{uuid.uuid4().hex[:8]}",
        "project": proj["name"],
        "codex_thread_id": "",
        "pi_session_id": "",
        "kiro_session_id": "",
        "messages": [],
    }
    raw_model_id = model.split(":", 1)[1].strip() if ":" in model else model
    combined_prompt = f"{sys_inst}\n\n{user_prompt}"

    if step_provider == "codex":
        yield from _run_codex_app_server_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=step_effort if step_effort != "off" else "low",
            access_mode="read",
            cwd=proj["path"],
            user_text=combined_prompt,
            attachments=step_attachments,
            skill_blocks=step_skills,
            codex_account_id=codex_account_id,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=lambda _c: None,
            user_segments=user_segments,
        )
    elif step_provider == "pi":
        yield from _run_pi_rpc_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_ref=raw_model_id,
            effort=step_effort,
            access_mode="read",
            cwd=proj["path"],
            user_text=user_prompt,
            attachments=step_attachments,
            system_instruction=effective_sys_inst,
            auto_continue_truncated=False,
            auto_continue_overload=False,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            user_segments=user_segments,
        )
    elif step_provider == "kiro":
        yield from _run_kiro_acp_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=step_effort,
            access_mode="read",
            cwd=proj["path"],
            user_text=combined_prompt,
            attachments=step_attachments,
            skill_blocks=step_skills,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=lambda _c: None,
            user_segments=user_segments,
        )
    elif step_provider == "live":
        read_only_tools = [t for t in enabled_tools if t in READ_ONLY_SAFE_TOOLS and t not in MUTATING_OR_EXEC_TOOLS]
        live_eff = "off" if read_only_tools else (step_effort if step_effort in ("off", "low", "medium", "high") else "off")
        live_msg: Dict[str, Any] = {"role": "user", "content": user_prompt, "attachments": step_attachments}
        if user_segments:
            live_msg["segments"] = user_segments
        yield from _run_live_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=live_eff,
            access_mode="read",
            cwd=proj["path"],
            sys_inst=effective_sys_inst,
            history_messages=[live_msg],
            enabled_tools=read_only_tools,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
        )
    else:
        raise RuntimeError(f"Unsupported orchestration provider: {step_provider}")

    return assistant_msg["content"][before_len:].strip()


def _parse_orch_agent_tasks(text: str, max_agents: int) -> List[Dict[str, str]]:
    """Parse `### Agent N: Title` blocks from Scout/Reviewer output for parallel implementers."""
    if not text or max_agents <= 1:
        return []
    pattern = re.compile(
        r"(?im)^(?:#{1,4}\s*|\*\*\s*)?Agent\s+(\d+)\s*[:\-–—]\s*([^\n*]+?)\s*(?:\*\*)?\s*$"
    )
    matches = list(pattern.finditer(text))
    if len(matches) < 2:
        return []
    tasks: List[Dict[str, str]] = []
    for i, m in enumerate(matches[:max_agents]):
        start = m.end()
        end = matches[i + 1].start() if (i + 1) < len(matches) else len(text)
        body = text[start:end].strip()
        title = m.group(2).strip()[:80]
        files_match = re.search(r"(?im)^\s*(?:-\s*)?(?:\*\*)?Files?\s*:?(?:\*\*)?\s*:?\s*(.+)$", body)
        files_str = files_match.group(1).strip().lstrip("*").strip() if files_match else ""
        tasks.append({
            "index": str(len(tasks) + 1),
            "title": title or f"Task {len(tasks) + 1}",
            "files": files_str,
            "task": body or title,
        })
    return tasks





def _run_orch_impl_step(
    *,
    proj: Dict[str, Any],
    chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model: str,
    effort: str,
    access_mode: str,
    impl_prompt: str,
    attachments: List[Dict[str, Any]],
    skill_blocks: List[Dict[str, str]],
    enabled_tools: List[str],
    max_loops: int,
    codex_account_id: str,
    run_id: str,
    run_state: Dict[str, Any],
    cancel_event: threading.Event,
    checkpoint: Callable[..., None],
    status_event: Callable[[str], str],
    save_chat_fn: Callable[[Dict[str, Any]], None],
    user_segments: Optional[List[Dict[str, Any]]] = None,
    on_before_mutating_tool: Optional[Callable[[], None]] = None,
    auto_continue_truncated: bool = False,
    auto_continue_overload: bool = False,
) -> Generator[str, None, None]:
    """Run an orchestration Implement step across Codex, Pi, Kiro, Gemini, or Live."""
    impl_provider = _provider_for_model(model)
    raw_model_id = model.split(":", 1)[1].strip() if ":" in model else model

    if impl_provider == "codex":
        yield from _run_codex_app_server_turn(
            chat=chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=impl_prompt,
            attachments=attachments,
            skill_blocks=skill_blocks,
            codex_account_id=codex_account_id,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=save_chat_fn,
            user_segments=user_segments,
        )
    elif impl_provider == "pi":
        pi_instruction = _build_system_instruction(proj, chat, skill_blocks)
        if access_mode == "ask":
            pi_instruction += (
                "\n\nAccess mode: Ask approval. The host will ask the user before every Pi tool call; "
                "run a tool only after the host confirms it."
            )
        yield from _run_pi_rpc_turn(
            chat=chat,
            assistant_msg=assistant_msg,
            model_ref=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=impl_prompt,
            attachments=attachments,
            system_instruction=pi_instruction,
            auto_continue_truncated=auto_continue_truncated,
            auto_continue_overload=auto_continue_overload,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            user_segments=user_segments,
        )
    elif impl_provider == "kiro":
        yield from _run_kiro_acp_turn(
            chat=chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=impl_prompt,
            attachments=attachments,
            skill_blocks=skill_blocks,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            save_chat_fn=save_chat_fn,
            user_segments=user_segments,
        )
    elif impl_provider == "live":
        sys_inst = _build_system_instruction(proj, chat, skill_blocks)
        impl_msg: Dict[str, Any] = {"role": "user", "content": impl_prompt, "attachments": attachments}
        if user_segments:
            impl_msg["segments"] = user_segments
        yield from _run_live_turn(
            chat=chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            sys_inst=sys_inst,
            history_messages=[impl_msg],
            enabled_tools=enabled_tools,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            on_before_mutating_tool=on_before_mutating_tool,
        )
    elif impl_provider == "gemini":
        sys_inst = _build_system_instruction(proj, chat, skill_blocks)
        impl_msg = {"role": "user", "content": impl_prompt, "attachments": attachments}
        if user_segments:
            impl_msg["segments"] = user_segments
        yield from _run_gemini_turn(
            proj=proj,
            chat=chat,
            assistant_msg=assistant_msg,
            model=model,
            effort=effort,
            access_mode=access_mode,
            sys_inst=sys_inst,
            history_messages=[impl_msg],
            enabled_tools=enabled_tools,
            max_loops=max_loops,
            run_id=run_id,
            run_state=run_state,
            cancel_event=cancel_event,
            checkpoint=checkpoint,
            status_event=status_event,
            on_before_mutating_tool=on_before_mutating_tool,
        )
    else:
        raise RuntimeError(f"Unsupported orchestration implementer provider: {impl_provider}")


@chat_bp.route("/api/chat/stream", methods=["POST"])
def api_chat_stream():
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "")
    chat_id = str(data.get("chat_id") or "")
    user_text = str(data.get("message") or "").strip()
    attachments_in = data.get("attachments") or []
    segments_in = data.get("segments") if isinstance(data.get("segments"), list) else []
    referenced_files = data.get("referenced_files") or []
    referenced_skills = data.get("referenced_skills") or []
    referenced_agents = data.get("referenced_agents") or []
    referenced_threads_in = data.get("referenced_threads") if isinstance(data.get("referenced_threads"), list) else []
    referenced_elements_in = data.get("referenced_elements") if isinstance(data.get("referenced_elements"), list) else []
    referenced_quotes_in = data.get("referenced_quotes") if isinstance(data.get("referenced_quotes"), list) else []
    req_codex_account_id = str(data.get("codexAccountId") or "").strip()
    req_kiro_account_id = str(data.get("kiroAccountId") or "").strip()
    replace_from_id = str(data.get("replace_from_id") or "").strip()
    replace_attachments = bool(data.get("replace_attachments", False))
    force_reseed = bool(data.get("force_reseed", False))
    orchestrate_enabled = bool(data.get("orchestrate", False))
    orchestrate_auto_review = bool(data.get("orchestrate_auto_review", False))
    orchestrate_auto_fix_req = data.get("orchestrate_auto_fix")
    orchestrate_approve_plan_req = data.get("orchestrate_approve_plan")
    orchestrate_skip_scout = bool(data.get("orchestrate_skip_scout", False))
    orchestrate_attach_browser_errors_req = data.get("orchestrate_attach_browser_errors")
    browser_pane_open = bool(data.get("browser_pane_open", False))
    live_text_only = bool(data.get("live_text_only", False))

    proj = _find_project(proj_name)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    chat = _load_chat(proj["name"], chat_id)
    if not chat:
        return jsonify({"error": "Chat not found"}), 404

    existing_run = _get_active_run_state(proj["name"], chat["id"])
    if existing_run:
        return jsonify({"error": "A response is already running for this chat.", "run_id": existing_run["run_id"]}), 409

    rewrote_history = False
    preserved_attachments: List[Dict[str, Any]] = []
    preserved_segments: List[Dict[str, Any]] = []
    archived_edit_history: List[Dict[str, Any]] = []
    if replace_from_id:
        msgs = chat.get("messages") or []
        idx = next((i for i, m in enumerate(msgs) if m.get("id") == replace_from_id), -1)
        if idx >= 0:
            old_msg = msgs[idx]
            prior_history = list(old_msg.get("edit_history") or [])
            trailing_msgs = msgs[idx + 1:]
            snap_kind = (
                "resend"
                if (replace_attachments or user_text != str(old_msg.get("content") or "").strip())
                else "retry"
            )
            snapshot = _build_edit_snapshot(old_msg, trailing_msgs, kind=snap_kind)
            archived_edit_history = (prior_history + [snapshot])[-_MAX_EDIT_HISTORY:]
            if old_msg.get("role") == "user" and not replace_attachments and not attachments_in:
                preserved_attachments = [a for a in (old_msg.get("attachments") or []) if isinstance(a, dict)]
                if not segments_in and isinstance(old_msg.get("segments"), list):
                    preserved_segments = [s for s in old_msg["segments"] if isinstance(s, dict)]
            chat["messages"] = msgs[:idx]
            chat["codex_thread_id"] = ""
            chat["pi_session_id"] = ""
            chat["kiro_session_id"] = ""
            rewrote_history = True

    if not user_text and not attachments_in and not referenced_files and not referenced_threads_in and not referenced_elements_in and not referenced_quotes_in and not preserved_attachments:
        return jsonify({"error": "Message is empty"}), 400

    cfg = _load_chat_config()
    codex_account_id = _resolve_active_codex_account_id(req_codex_account_id or None)
    kiro_account_id = _resolve_active_kiro_account_id(req_kiro_account_id or None)
    model = str(data.get("model") or chat.get("model") or cfg["default_model"]).strip()
    if not cfg["enabled_providers"].get(_provider_for_model(model), True):
        return jsonify({"error": f"{_provider_for_model(model).title()} is disabled in Chat Providers settings."}), 400
    effort = str(data.get("effort") or chat.get("effort") or cfg["default_effort"]).lower()
    access_mode = str(data.get("access_mode") or chat.get("access_mode") or cfg["default_access_mode"]).lower()
    if access_mode not in ("full", "ask", "read"):
        access_mode = "full"
    enabled_tools = data.get("enabled_tools")
    if not isinstance(enabled_tools, list):
        enabled_tools = list(chat.get("enabled_tools") or cfg["default_enabled_tools"])
    else:
        enabled_tools = [str(x) for x in enabled_tools if isinstance(x, str)]

    chat["model"] = model
    chat["effort"] = effort
    chat["access_mode"] = access_mode
    chat["enabled_tools"] = enabled_tools
    if force_reseed:
        chat["codex_thread_id"] = ""
        chat["pi_session_id"] = ""
        chat["kiro_session_id"] = ""
    if not orchestrate_enabled:
        if _provider_for_model(model) != "pi":
            chat["pi_session_id"] = ""
        if _provider_for_model(model) != "kiro":
            chat["kiro_session_id"] = ""

    attachments: List[Dict[str, Any]] = []
    for att in attachments_in:
        if isinstance(att, dict) and att.get("type") in ("text", "image", "file"):
            if att.get("type") == "image" and not att.get("data") and att.get("path") and os.path.isfile(str(att["path"])):
                try:
                    raw_b = Path(str(att["path"])).read_bytes()
                    attachments.append({**att, "data": base64.b64encode(raw_b).decode("ascii")})
                    continue
                except Exception:
                    pass
            attachments.append(att)

    # Restore preserved attachments when editing/regenerating a previous turn
    if preserved_attachments and not attachments:
        for pa in preserved_attachments:
            if pa.get("type") == "image" and pa.get("path") and os.path.isfile(str(pa["path"])):
                try:
                    raw_b = Path(str(pa["path"])).read_bytes()
                    attachments.append({**pa, "data": base64.b64encode(raw_b).decode("ascii")})
                except Exception:
                    attachments.append(pa)
            else:
                attachments.append(pa)

    for rel in referenced_files[:15]:
        fp = _resolve_safe_project_file(proj["path"], str(rel))
        if fp:
            built = _build_file_attachment(fp, display_name=f"@{rel}")
            if built:
                attachments.append(built)

    all_skills = {s["name"].lower(): s for s in _load_skills()}
    skill_blocks: List[Dict[str, str]] = []
    for sk_name in referenced_skills[:6]:
        sk = all_skills.get(str(sk_name).strip().lstrip("$").lower())
        if sk:
            skill_blocks.append({"name": sk["name"], "content": sk["content"]})

    agent_blocks, agent_names = _resolve_agent_skill_blocks(referenced_agents)
    if agent_blocks:
        skill_blocks = agent_blocks + skill_blocks

    user_segments: List[Dict[str, Any]] = []
    raw_segments = segments_in if segments_in else preserved_segments
    if raw_segments and any(isinstance(s, dict) and s.get("type") == "image" for s in raw_segments):
        for seg in raw_segments:
            if not isinstance(seg, dict):
                continue
            if seg.get("type") == "text":
                t = str(seg.get("text") or "")
                if t:
                    user_segments.append({"type": "text", "text": t})
            elif seg.get("type") == "image":
                s_idx = seg.get("index")
                if isinstance(s_idx, int) and 0 <= s_idx < len(attachments):
                    user_segments.append({"type": "image", "index": s_idx})

    # Resolve referenced threads (explicitly attached or preserved across edit/retry).
    # Keep compact descriptors in saved chat JSON, while passing hydrated transcripts
    # to the active AI turn so all four providers can read the referenced thread.
    thread_candidates: List[Dict[str, Any]] = []
    element_candidates: List[Dict[str, Any]] = []
    quote_candidates: List[Dict[str, Any]] = []
    base_saved_attachments: List[Dict[str, Any]] = []
    prompt_attachments: List[Dict[str, Any]] = []
    for a in attachments:
        if isinstance(a, dict) and a.get("type") == "thread":
            thread_candidates.append(a)
        elif isinstance(a, dict) and a.get("type") == "element":
            element_candidates.append(a)
        elif isinstance(a, dict) and a.get("type") == "quote":
            quote_candidates.append(a)
        elif isinstance(a, dict) and a.get("type") == "file":
            base_saved_attachments.append(a)
        else:
            prompt_attachments.append(a)
            base_saved_attachments.append(
                {k: v for k, v in a.items() if k != "data"} if a.get("type") == "image" else a
            )
    for t_ref in referenced_threads_in[:5]:
        if isinstance(t_ref, dict):
            thread_candidates.append(t_ref)
    for el_ref in referenced_elements_in[:6]:
        if isinstance(el_ref, dict):
            element_candidates.append(el_ref)
    for q_ref in referenced_quotes_in[:12]:
        if isinstance(q_ref, dict):
            quote_candidates.append(q_ref)

    seen_threads = set()
    thread_descriptors: List[Dict[str, Any]] = []
    for t_ref in thread_candidates:
        ref_proj_name = str(t_ref.get("project") or proj["name"]).strip()
        ref_chat_id = str(t_ref.get("chat_id") or "").strip()
        if not ref_chat_id:
            continue
        ref_proj = _find_project(ref_proj_name)
        if not ref_proj:
            continue
        key = (ref_proj["name"].casefold(), ref_chat_id)
        if key in seen_threads:
            continue
        if key == (proj["name"].casefold(), chat["id"]):
            continue
        ref_chat = _load_chat(ref_proj["name"], ref_chat_id)
        if not ref_chat:
            continue
        seen_threads.add(key)
        ref_path = _safe_chat_path(ref_proj["name"], ref_chat_id)
        ref_title = str(ref_chat.get("title") or t_ref.get("title") or ref_chat_id)
        ref_msg_count = len(ref_chat.get("messages") or [])
        thread_descriptors.append({
            "type": "thread",
            "project": ref_proj["name"],
            "chat_id": ref_chat_id,
            "name": f"Thread: {ref_title}",
            "title": ref_title,
            "message_count": ref_msg_count,
            "path": str(ref_path) if ref_path else "",
        })
        prompt_attachments.append({
            "type": "text",
            "name": f"Referenced thread: {ref_title}",
            "path": str(ref_path) if ref_path else "",
            "content": _format_thread_context(ref_proj["name"], ref_chat, ref_path),
        })
        if len(thread_descriptors) >= 5:
            break

    element_descriptors: List[Dict[str, Any]] = []
    seen_elements = set()
    for el_raw in element_candidates[:6]:
        desc = _normalize_element_descriptor(el_raw)
        ek = desc["id"]
        if ek in seen_elements:
            continue
        seen_elements.add(ek)
        element_descriptors.append(desc)
        prompt_attachments.append({
            "type": "text",
            "name": desc["name"],
            "content": _format_element_context(desc),
        })
        img = desc.get("image") if isinstance(desc.get("image"), dict) else None
        img_path = str(img.get("path") or "") if img else ""
        if img and img_path and os.path.isfile(img_path):
            try:
                raw_b = Path(img_path).read_bytes()
                prompt_attachments.append({
                    "type": "image",
                    "name": str(img.get("name") or "element.png"),
                    "path": img_path,
                    "mime": str(img.get("mime") or "image/png"),
                    "size": len(raw_b),
                    "data": base64.b64encode(raw_b).decode("ascii"),
                })
            except OSError:
                pass

    quote_descriptors: List[Dict[str, Any]] = []
    for q_raw in quote_candidates[:12]:
        q_text = str(q_raw.get("text") or "").strip()
        if not q_text:
            continue
        if len(q_text) > 4000:
            q_text = q_text[:4000].rstrip() + "…"
        q_msg_id = str(q_raw.get("msg_id") or "").strip()
        q_role = str(q_raw.get("role") or "assistant").strip().lower()
        if q_role not in ("assistant", "user"):
            q_role = "assistant"
        q_label = "AI response" if q_role == "assistant" else "Your message"
        q_id = str(q_raw.get("id") or f"q_{uuid.uuid4().hex[:8]}").strip()
        q_snippet = " ".join(q_text.split())
        q_name = (q_snippet[:64] + "…") if len(q_snippet) > 64 else q_snippet
        desc = {
            "type": "quote",
            "id": q_id,
            "msg_id": q_msg_id,
            "role": q_role,
            "name": q_name,
            "text": q_text,
        }
        quote_descriptors.append(desc)
        header = f"Quoted from an earlier {q_label}"
        if q_msg_id:
            header += f" (message id: {q_msg_id})"
        prompt_attachments.append({
            "type": "text",
            "name": f"Quote: {q_name[:40]}",
            "content": f"{header}:\n> " + "\n> ".join(q_text.splitlines()),
        })

    attachments = prompt_attachments
    user_msg = {
        "id": f"m_{uuid.uuid4().hex[:8]}",
        "role": "user",
        "content": user_text,
        "attachments": base_saved_attachments + thread_descriptors + element_descriptors + quote_descriptors,
        "skills": [s["name"] for s in skill_blocks],
        "agents": agent_names,
        "created_at": _now_iso(),
    }
    if user_segments:
        user_msg["segments"] = user_segments
    if archived_edit_history:
        user_msg["edit_history"] = archived_edit_history
    chat["messages"].append(user_msg)
    if chat.get("title") in ("", "New chat") and user_text:
        chat["title"] = _extract_auto_title(user_text)
    _save_chat(chat)

    run_id = f"r_{uuid.uuid4().hex[:10]}"
    chat_key = (proj["name"], chat["id"])
    cancel_event = threading.Event()
    assistant_msg_id = f"m_{uuid.uuid4().hex[:8]}"
    run_state: Dict[str, Any] = {
        "run_id": run_id,
        "project": proj["name"],
        "chat_id": chat["id"],
        "title": str(chat.get("title") or "New chat"),
        "model": model,
        "provider": _provider_for_model(model),
        "assistant_id": assistant_msg_id,
        "status_text": "Starting…",
        "started_at": time.time(),
        "cancel": cancel_event,
        "approvals": {},
        "allow_all": False,
        "events": [],
        "cond": threading.Condition(),
        "done": False,
    }
    with _ACTIVE_RUNS_LOCK:
        _ACTIVE_RUNS[run_id] = run_state
        _ACTIVE_CHAT_RUNS[chat_key] = run_id

    def generate() -> Generator[str, None, None]:
        started = time.time()
        is_codex = model.lower().startswith("codex:")
        is_pi = model.lower().startswith("pi:")
        is_kiro = model.lower().startswith("kiro:")
        is_ollama = model.lower().startswith("ollama:")
        is_live = model.lower().startswith("live:")
        use_orchestrate = bool(orchestrate_enabled)
        provider = _provider_for_model(model)
        assistant_msg: Dict[str, Any] = {
            "id": assistant_msg_id,
            "role": "assistant",
            "content": "",
            "tool_calls": [],
            "segments": [],
            "model": model,
            "provider": provider,
            "effort": effort,
            "created_at": _now_iso(),
            "elapsed_ms": 0,
            "in_progress": True,
            "status_text": "Starting…",
        }

        def _append_msg_text(text: str) -> None:
            if not text:
                return
            segs = assistant_msg.setdefault("segments", [])
            if segs and segs[-1].get("type") == "text":
                segs[-1]["text"] = segs[-1].get("text", "") + text
            else:
                segs.append({"type": "text", "text": text})

        def _append_msg_tool(tc_id: str) -> None:
            if not tc_id:
                return
            segs = assistant_msg.setdefault("segments", [])
            if not any(s.get("type") == "tool" and s.get("id") == tc_id for s in segs):
                segs.append({"type": "tool", "id": tc_id})
        chat["messages"].append(assistant_msg)
        last_checkpoint = [0.0]
        stream_retries = [0]
        is_retry_turn = bool(replace_from_id)
        telemetry_recorded = [False]

        def checkpoint(force: bool = False) -> None:
            now = time.monotonic()
            if force or now - last_checkpoint[0] >= 2.5:
                assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
                _save_chat(chat, merge_external_meta=True, persist_index=force)
                last_checkpoint[0] = now

        def status_event(text: str) -> str:
            assistant_msg["status_text"] = text
            run_state["status_text"] = text
            checkpoint()
            return _sse("status", {"text": text})

        turn_baseline: List[Optional[Dict[str, Dict[str, Any]]]] = [None]
        baseline_attempted = [False]

        def ensure_turn_baseline() -> None:
            if baseline_attempted[0] or access_mode == "read":
                return
            baseline_attempted[0] = True
            if proj.get("path") and os.path.isdir(proj["path"]):
                try:
                    turn_baseline[0] = _cp_scan_manifest(proj["name"], proj["path"], store_blobs=True)
                except Exception:
                    turn_baseline[0] = None

        # For native CLI agents (Codex/Pi/Kiro) or orchestration, take the baseline before starting the turn.
        # For Gemini/Ollama/Live, capture lazily only when a mutating tool actually executes.
        if use_orchestrate or is_codex or is_pi or is_kiro:
            ensure_turn_baseline()

        nonlocal codex_account_id, kiro_account_id
        try:
            checkpoint(force=True)
            yield _sse("meta", {
                "run_id": run_id,
                "chat_id": chat["id"],
                "title": chat["title"],
                "model": model,
                "provider": provider,
                "effort": effort,
                "access_mode": access_mode,
                "assistant_id": assistant_msg["id"],
            })

            uses_codex_flow = is_codex or (
                use_orchestrate and any(
                    _provider_for_model(str(m or "")) == "codex"
                    for m in (
                        model,
                        cfg.get("orchestrate_scout_model"),
                        cfg.get("orchestrate_impl_model"),
                        cfg.get("orchestrate_review_model"),
                    )
                )
            )

            # Pre-turn proactive quota auto-switch when active Codex account is low/exhausted
            if uses_codex_flow and cfg.get("quota_auto_switch"):
                codex_profiles = _codex_profiles_list()
                if len(codex_profiles) > 1:
                    cur_prof = next((p for p in codex_profiles if p["id"] == codex_account_id), None)
                    if cur_prof:
                        cur_q = _get_codex_account_quota_entry(cur_prof, refresh=False, fetch_if_missing=False)
                        cur_left = cur_q.get("min_left")
                        threshold = int(cfg.get("quota_warn_threshold") or 5)
                        if cur_left is not None and cur_left <= threshold:
                            best_acc = _pick_best_codex_account(exclude_ids={codex_account_id}, refresh=True)
                            if best_acc and (
                                (cur_left <= 0.0 and float(best_acc.get("min_left") or 0.0) > 0.0)
                                or float(best_acc.get("min_left") or 0.0) > max(float(cur_left) + 5.0, float(threshold))
                            ):
                                old_id = codex_account_id
                                old_name = cur_prof["name"]
                                codex_account_id = best_acc["id"]
                                chat["codex_thread_id"] = ""
                                chat["codex_account_id"] = codex_account_id
                                _save_chat_config({"active_codex_account_id": codex_account_id})
                                _save_chat(chat, merge_external_meta=True)
                                yield _sse("account_switched", {
                                    "provider": "codex",
                                    "from_id": old_id,
                                    "from_name": old_name,
                                    "from_left": cur_left,
                                    "to_id": codex_account_id,
                                    "to_name": best_acc["name"],
                                    "to_left": best_acc.get("min_left"),
                                    "reason": "low_quota",
                                    "reset_partial": False,
                                })
                                yield status_event(
                                    f"Low quota on {old_name} ({cur_left}%) — switched to {best_acc['name']} ({best_acc.get('min_left')}% left)…"
                                )

            # Clear old account's thread/session ID when switching accounts so conversation context carries over
            if is_codex or uses_codex_flow:
                prev_acc = chat.get("codex_account_id")
                if prev_acc is not None and str(prev_acc) != str(codex_account_id):
                    chat["codex_thread_id"] = ""
                chat["codex_account_id"] = codex_account_id
            if is_kiro:
                prev_kiro = chat.get("kiro_account_id")
                if prev_kiro is not None and str(prev_kiro) != str(kiro_account_id):
                    chat["kiro_session_id"] = ""
                chat["kiro_account_id"] = kiro_account_id

            if use_orchestrate:
                selected_provider = _provider_for_model(model)
                adapt_selected = bool(cfg.get("orchestrate_impl_use_selected", True))
                configured_scout = str(cfg.get("orchestrate_scout_model") or "").strip()
                configured_impl = str(cfg.get("orchestrate_impl_model") or "codex:gpt-6-luna").strip()
                configured_review = str(cfg.get("orchestrate_review_model") or "").strip()

                if configured_scout and _provider_for_model(configured_scout) in ORCH_ALLOWED_PROVIDERS:
                    scout_model = configured_scout
                elif adapt_selected and selected_provider == "gemini" and model:
                    scout_model = model
                elif cfg["enabled_providers"].get("gemini", True):
                    scout_model = _pick_default_model_for_provider("gemini")
                else:
                    fallback_p = next((p for p in ORCH_ALLOWED_PROVIDERS if cfg["enabled_providers"].get(p, True)), "gemini")
                    scout_model = _pick_default_model_for_provider(fallback_p)

                if adapt_selected and selected_provider in ("codex", "pi", "kiro", "live") and model:
                    impl_model = model
                elif configured_impl and _provider_for_model(configured_impl) in ORCH_ALLOWED_PROVIDERS:
                    impl_model = configured_impl
                else:
                    fallback_p = next((p for p in ("codex", "pi", "kiro", "live", "gemini") if cfg["enabled_providers"].get(p, True)), "codex")
                    impl_model = _pick_default_model_for_provider(fallback_p, "codex:gpt-6-luna")

                if configured_review and _provider_for_model(configured_review) in ORCH_ALLOWED_PROVIDERS:
                    review_model = configured_review
                else:
                    review_model = scout_model

                configured_scout_fb = str(cfg.get("orchestrate_scout_fallback_model") or "").strip()
                configured_review_fb = str(cfg.get("orchestrate_review_fallback_model") or "").strip()
                scout_fallback_model = (
                    configured_scout_fb
                    if configured_scout_fb
                    and _provider_for_model(configured_scout_fb) in ORCH_ALLOWED_PROVIDERS
                    and cfg["enabled_providers"].get(_provider_for_model(configured_scout_fb), True)
                    else ""
                )
                review_fallback_model = (
                    configured_review_fb
                    if configured_review_fb
                    and _provider_for_model(configured_review_fb) in ORCH_ALLOWED_PROVIDERS
                    and cfg["enabled_providers"].get(_provider_for_model(configured_review_fb), True)
                    else ""
                )
                attach_browser_errors = (
                    bool(orchestrate_attach_browser_errors_req)
                    if orchestrate_attach_browser_errors_req is not None
                    else bool(cfg.get("orchestrate_attach_browser_errors", False))
                )

                scout_effort = str(cfg.get("orchestrate_scout_effort") or "low").strip().lower() or "low"
                impl_effort = str(cfg.get("orchestrate_impl_effort") or "").strip().lower() or effort
                review_effort = str(cfg.get("orchestrate_review_effort") or "low").strip().lower() or "low"
                auto_impl_agents = (
                    bool(data.get("orchestrate_impl_auto_agents"))
                    if data.get("orchestrate_impl_auto_agents") is not None
                    else bool(cfg.get("orchestrate_impl_auto_agents", False))
                )
                impl_count = (
                    5
                    if auto_impl_agents
                    else max(1, min(5, int(data.get("orchestrate_impl_count") or cfg.get("orchestrate_impl_count") or 1)))
                )
                do_auto_review = bool(orchestrate_auto_review or cfg.get("orchestrate_auto_review"))
                do_auto_fix = (
                    bool(orchestrate_auto_fix_req)
                    if orchestrate_auto_fix_req is not None
                    else bool(cfg.get("orchestrate_auto_fix", False))
                )
                max_fixes = max(1, min(3, int(cfg.get("orchestrate_max_fixes") or 2)))

                role_checks = [("Implement", impl_model)]
                if not orchestrate_skip_scout:
                    role_checks.insert(0, ("Plan / Scout", scout_model))
                if do_auto_review:
                    role_checks.append(("Review", review_model))
                for role_name, role_model in role_checks:
                    rp = _provider_for_model(role_model)
                    if not cfg["enabled_providers"].get(rp, True):
                        raise RuntimeError(f"Orchestration {role_name} provider ({rp.title()}) is disabled in Chat Providers settings.")

                impl_provider = _provider_for_model(impl_model)
                if impl_provider != "pi":
                    chat["pi_session_id"] = ""
                if impl_provider != "kiro":
                    chat["kiro_session_id"] = ""

                orch_steps: List[Dict[str, Any]] = []
                assistant_msg["orchestrated"] = True
                assistant_msg["orchestrate_steps"] = orch_steps
                assistant_msg["orchestrate_models"] = {
                    "scout": scout_model,
                    "implement": impl_model,
                    "review": review_model,
                    **({"scout_fallback": scout_fallback_model} if scout_fallback_model else {}),
                    **({"review_fallback": review_fallback_model} if review_fallback_model else {}),
                }
                assistant_msg["orchestrate_efforts"] = {
                    "scout": scout_effort,
                    "implement": impl_effort,
                    "review": review_effort,
                }
                active_step_id_box = [""]

                def _tag_segments_since(start_idx: int, step_id: str) -> None:
                    if not step_id:
                        return
                    segs = assistant_msg.get("segments") or []
                    for seg in segs[start_idx:]:
                        if isinstance(seg, dict) and not seg.get("step_id"):
                            seg["step_id"] = step_id

                def _emit_orch_text(txt: str) -> None:
                    assistant_msg["content"] += txt
                    prev_len = len(assistant_msg.get("segments") or [])
                    _append_msg_text(txt)
                    if active_step_id_box[0]:
                        _tag_segments_since(max(0, prev_len - 1), active_step_id_box[0])
                    checkpoint()

                def _emit_orch_text_for_step(txt: str, step_id: str) -> None:
                    if not txt:
                        return
                    assistant_msg["content"] += txt
                    segs = assistant_msg.setdefault("segments", [])
                    if segs and segs[-1].get("type") == "text" and segs[-1].get("step_id") == step_id:
                        segs[-1]["text"] = segs[-1].get("text", "") + txt
                    else:
                        segs.append({"type": "text", "text": txt, "step_id": step_id})
                    checkpoint()

                def _orch_tool_start(tc_record: Dict[str, Any]) -> None:
                    assistant_msg["tool_calls"].append(tc_record)
                    segs = assistant_msg.setdefault("segments", [])
                    if not any(s.get("type") == "tool" and s.get("id") == tc_record["id"] for s in segs):
                        seg_entry: Dict[str, Any] = {"type": "tool", "id": tc_record["id"]}
                        if active_step_id_box[0] and tc_record.get("name") != "plan_approval":
                            seg_entry["step_id"] = active_step_id_box[0]
                        segs.append(seg_entry)
                    checkpoint(force=True)

                def _orch_tool_result(_tc_record: Dict[str, Any]) -> None:
                    checkpoint(force=True)

                def _begin_orch_step(kind: str, label: str, step_model: str, step_eff: str) -> Dict[str, Any]:
                    step_prov = _provider_for_model(step_model)
                    step_obj: Dict[str, Any] = {
                        "id": f"st_{uuid.uuid4().hex[:8]}",
                        "kind": kind,
                        "label": label,
                        "model": step_model,
                        "provider": step_prov,
                        "effort": step_eff,
                        "status": "running",
                        "started_at": time.time(),
                        "elapsed_ms": 0,
                    }
                    orch_steps.append(step_obj)
                    active_step_id_box[0] = step_obj["id"]
                    assistant_msg["active_model"] = step_model
                    assistant_msg["active_provider"] = step_prov
                    assistant_msg["active_step_label"] = label
                    run_state["model"] = step_model
                    run_state["provider"] = step_prov
                    run_state["status_text"] = label
                    checkpoint(force=True)
                    return step_obj

                def _step_sse(step_obj: Dict[str, Any]) -> str:
                    return _sse("orch_step", {
                        "step": dict(step_obj),
                        "steps": [dict(s) for s in orch_steps],
                        "active_model": assistant_msg.get("active_model") or "",
                        "active_provider": assistant_msg.get("active_provider") or "",
                        "active_step_label": assistant_msg.get("active_step_label") or "",
                    })

                def _end_orch_step(step_obj: Dict[str, Any], status: str = "done") -> str:
                    step_obj["status"] = status
                    step_obj["elapsed_ms"] = max(0, int((time.time() - float(step_obj.get("started_at") or time.time())) * 1000))
                    active_step_id_box[0] = ""
                    checkpoint(force=True)
                    return _step_sse(step_obj)

                def _tag_sse_event(ev: str, step_id: str) -> str:
                    if not step_id or not ev:
                        return ev
                    parsed = _parse_sse_chunk(ev)
                    if not parsed:
                        return ev
                    ev_name, ev_data = parsed
                    if ev_name not in ("token", "tool_start", "tool_result", "approval_required"):
                        return ev
                    if not isinstance(ev_data, dict):
                        return ev
                    if ev_name in ("tool_start", "tool_result", "approval_required"):
                        tc = ev_data.get("tool_call") if ev_name == "approval_required" else ev_data
                        if isinstance(tc, dict) and tc.get("name") == "plan_approval":
                            return ev
                    if ev_data.get("step_id"):
                        return ev
                    tagged = dict(ev_data)
                    tagged["step_id"] = step_id
                    return _sse(ev_name, tagged)

                def _run_step_tagged(step_id: str, gen: Generator[str, None, Any]) -> Generator[str, None, str]:
                    seg_start = len(assistant_msg.get("segments") or [])
                    result_val = ""
                    try:
                        while True:
                            try:
                                ev = next(gen)
                            except StopIteration as stop:
                                result_val = str(stop.value or "")
                                break
                            _tag_segments_since(seg_start, step_id)
                            yield _tag_sse_event(ev, step_id)
                    finally:
                        _tag_segments_since(seg_start, step_id)
                    return result_val

                # Step 1: Read-only Scout (supports Gemini, Codex, Pi, Kiro, Live), with optional approve/edit/replan loop
                if auto_impl_agents:
                    scout_sys = (
                        "You are the read-only Scout & Task Planner in an adaptive multi-agent coding pipeline (1 Scout -> 1 to 5 Implementers -> Reviewer).\n"
                        "Inspect the workspace using ONLY read-only tools (list_directory, search_file, read_file).\n"
                        "Do NOT propose long rewritten files. Decide how many implementer agents this task actually requires:\n"
                        "- Use **1** implementer (write a single concise **Plan**, no `### Agent N:` sections) when changes are small, sequential, tightly coupled, or touch overlapping files.\n"
                        "- Split into **2 to 5 parallel** agents ONLY when there are genuinely independent subtasks with strictly DISJOINT files (zero overlapping paths between agents).\n"
                        "Produce:\n"
                        "1. **Overview & Relevant files** (exact relative paths)\n"
                        "2. **Execution Plan** — either a single concise **Plan**, OR parallel agent assignments using this EXACT heading format:\n"
                        "### Agent 1: <short title>\n"
                        "- **Files:** `<path1>`, `<path2>`\n"
                        "- **Task:** <concrete edits to make>\n"
                        "### Agent 2: <short title>\n"
                        "...\n"
                        "(Maximum 5 agents. Keep every agent's file list strictly disjoint.)\n"
                        "3. **Risks / Verification command**"
                    )
                elif impl_count > 1:
                    scout_sys = (
                        f"You are the read-only Scout & Task Planner in a multi-agent coding pipeline (1 Scout -> {impl_count} parallel Implementers -> Reviewer).\n"
                        "Inspect the workspace using ONLY read-only tools (list_directory, search_file, read_file).\n"
                        "Do NOT propose long rewritten files. Produce:\n"
                        "1. **Overview & Relevant files** (exact relative paths)\n"
                        f"2. **Parallel Agent Assignments** — split the implementation into {impl_count} DISJOINT subtasks with NO overlapping files between agents so they can edit in parallel safely.\n"
                        "Use this EXACT heading format for each agent:\n"
                        "### Agent 1: <short title>\n"
                        "- **Files:** `<path1>`, `<path2>`\n"
                        "- **Task:** <concrete edits to make>\n"
                        "### Agent 2: <short title>\n"
                        "...\n"
                        "(Only create as many Agent sections as needed, up to "
                        f"{impl_count}, and keep each agent's file list strictly disjoint.)\n"
                        "3. **Risks / Verification command**"
                    )
                else:
                    scout_sys = (
                        "You are the read-only Scout in a 2-step coding pipeline (Scout -> Implementer).\n"
                        "Inspect the workspace using ONLY read-only tools (list_directory, search_file, read_file).\n"
                        "Do NOT propose long rewritten files. Produce a compact, accurate handoff brief containing:\n"
                        "- **Relevant files** (exact relative paths and line ranges if known)\n"
                        "- **Plan** (concrete minimal edits to make)\n"
                        "- **Risks / Edge cases**\n"
                        "- **Verification command** (if applicable)\n"
                        "Keep it concise and factual so the implementer saves quota."
                    )
                approve_plan = (
                    bool(orchestrate_approve_plan_req)
                    if orchestrate_approve_plan_req is not None
                    else bool(cfg.get("orchestrate_approve_plan", False))
                )
                scout_brief = ""
                plan_comment = ""
                replan_feedback = ""
                replan_round = 0
                max_replans = 5
                proceed_to_impl = not cancel_event.is_set()

                if not orchestrate_skip_scout:
                    while not cancel_event.is_set():
                        browser_err_block = (
                            _get_live_browser_errors_context()
                            if (attach_browser_errors and browser_pane_open)
                            else ""
                        )
                        if replan_round == 0:
                            scout_label = "1. Scout"
                            scout_header = f"### 1. Scout Brief (`{scout_model}`)\n\n"
                            scout_prompt = f"Workspace task:\n{user_text}"
                            step_label = f"Orchestrate 1/2: Scout ({scout_model})"
                        else:
                            scout_label = f"1.{replan_round} Re-plan"
                            scout_header = f"\n\n---\n\n### 1.{replan_round} Revised Scout Brief (`{scout_model}`)\n\n"
                            scout_prompt = (
                                f"Workspace task:\n{user_text}\n\n"
                                f"Previous Scout Brief:\n{scout_brief or '(none)'}\n\n"
                                f"User feedback to incorporate into the NEW revised plan:\n{replan_feedback}\n\n"
                                "Update the plan strictly according to the user's feedback."
                            )
                            step_label = f"Orchestrate 1.{replan_round}: Re-planning ({scout_model})"
                        if browser_err_block:
                            scout_prompt += f"\n\n{browser_err_block}"

                        st_scout = _begin_orch_step("scout", scout_label, scout_model, scout_effort)
                        yield _step_sse(st_scout)
                        _emit_orch_text_for_step(scout_header, st_scout["id"])
                        yield _sse("token", {"text": scout_header, "step_id": st_scout["id"]})
                        if browser_err_block:
                            yield status_event("Orchestrate: Attached live browser errors to Scout…")

                        try:
                            scout_brief = yield from _run_step_tagged(
                                st_scout["id"],
                                _run_orch_readonly_step(
                                    proj=proj,
                                    chat=chat,
                                    assistant_msg=assistant_msg,
                                    model=scout_model,
                                    effort=scout_effort,
                                    sys_inst=scout_sys,
                                    user_prompt=scout_prompt,
                                    enabled_tools=enabled_tools or list(READ_ONLY_SAFE_TOOLS),
                                    max_loops=6,
                                    codex_account_id=codex_account_id,
                                    run_id=run_id,
                                    run_state=run_state,
                                    cancel_event=cancel_event,
                                    checkpoint=checkpoint,
                                    status_event=status_event,
                                    step_label=step_label,
                                    emit_token=lambda t, _sid=st_scout["id"]: _emit_orch_text_for_step(t, _sid),
                                    on_tool_start=_orch_tool_start,
                                    on_tool_result=_orch_tool_result,
                                    attachments=attachments,
                                    skill_blocks=skill_blocks,
                                    user_segments=user_segments or None,
                                ),
                            )
                            yield _end_orch_step(st_scout, "stopped" if cancel_event.is_set() else "done")
                        except Exception as scout_exc:
                            if cancel_event.is_set():
                                yield _end_orch_step(st_scout, "stopped")
                                raise
                            for tc in assistant_msg.get("tool_calls") or []:
                                if isinstance(tc, dict) and tc.get("status") in ("running", "waiting_approval"):
                                    tc["status"] = "error"
                                    _mark_tool_end(tc)
                                    yield _sse("tool_result", tc)
                            yield _end_orch_step(st_scout, "warn")

                            if not (scout_fallback_model and scout_fallback_model != scout_model):
                                raise

                            yield status_event(f"Scout failed ({str(scout_exc)[:80]}) — retrying with fallback {scout_fallback_model}…")
                            stream_retries[0] += 1
                            fb_scout_label = f"{scout_label} (Fallback)"
                            st_scout_fb = _begin_orch_step("scout", fb_scout_label, scout_fallback_model, scout_effort)
                            yield _step_sse(st_scout_fb)
                            fb_scout_header = (
                                f"\n\n---\n\n### {fb_scout_label} (`{scout_fallback_model}`)\n"
                                f"_Primary `{scout_model}` failed: {str(scout_exc)[:180]}_\n\n"
                            )
                            _emit_orch_text_for_step(fb_scout_header, st_scout_fb["id"])
                            yield _sse("token", {"text": fb_scout_header, "step_id": st_scout_fb["id"]})
                            try:
                                scout_brief = yield from _run_step_tagged(
                                    st_scout_fb["id"],
                                    _run_orch_readonly_step(
                                        proj=proj,
                                        chat=chat,
                                        assistant_msg=assistant_msg,
                                        model=scout_fallback_model,
                                        effort=scout_effort,
                                        sys_inst=scout_sys,
                                        user_prompt=scout_prompt,
                                        enabled_tools=enabled_tools or list(READ_ONLY_SAFE_TOOLS),
                                        max_loops=6,
                                        codex_account_id=codex_account_id,
                                        run_id=run_id,
                                        run_state=run_state,
                                        cancel_event=cancel_event,
                                        checkpoint=checkpoint,
                                        status_event=status_event,
                                        step_label=f"Orchestrate: {fb_scout_label} ({scout_fallback_model})",
                                        emit_token=lambda t, _sid=st_scout_fb["id"]: _emit_orch_text_for_step(t, _sid),
                                        on_tool_start=_orch_tool_start,
                                        on_tool_result=_orch_tool_result,
                                        attachments=attachments,
                                        skill_blocks=skill_blocks,
                                        user_segments=user_segments or None,
                                    ),
                                )
                                yield _end_orch_step(st_scout_fb, "stopped" if cancel_event.is_set() else "done")
                            except Exception:
                                for tc in assistant_msg.get("tool_calls") or []:
                                    if isinstance(tc, dict) and tc.get("status") in ("running", "waiting_approval"):
                                        tc["status"] = "error"
                                        _mark_tool_end(tc)
                                        yield _sse("tool_result", tc)
                                yield _end_orch_step(st_scout_fb, "stopped" if cancel_event.is_set() else "warn")
                                raise

                        if cancel_event.is_set():
                            proceed_to_impl = False
                            break
                        if not approve_plan:
                            proceed_to_impl = True
                            break

                        approval_id = f"ap_plan_{uuid.uuid4().hex[:8]}"
                        ev_wait = threading.Event()
                        with _ACTIVE_RUNS_LOCK:
                            run_state["approvals"][approval_id] = {"event": ev_wait, "decision": "deny"}
                        plan_tc: Dict[str, Any] = {
                            "id": f"tc_plan_{uuid.uuid4().hex[:8]}",
                            "name": "plan_approval",
                            "args": {
                                "scout_model": scout_model,
                                "implement_model": impl_model,
                                "brief": scout_brief[:24000],
                            },
                            "status": "waiting_approval",
                            "approval_id": approval_id,
                            "result": "",
                        }
                        _orch_tool_start(plan_tc)
                        yield status_event("Waiting for plan approval…")
                        yield _sse("approval_required", {
                            "run_id": run_id,
                            "approval_id": approval_id,
                            "tool_call": plan_tc,
                        })
                        ev_wait.wait(timeout=600)
                        with _ACTIVE_RUNS_LOCK:
                            entry = run_state["approvals"].pop(approval_id, {"decision": "deny"})
                        decision = entry.get("decision")
                        feedback = str(entry.get("comment") or "").strip()

                        if decision == "replan" and not cancel_event.is_set():
                            if replan_round >= max_replans:
                                proceed_to_impl = False
                                plan_tc["status"] = "denied"
                                plan_tc["result"] = f"Reached max replan limit ({max_replans})."
                                checkpoint(force=True)
                                yield _sse("tool_result", plan_tc)
                                break
                            replan_round += 1
                            replan_feedback = feedback
                            plan_comment = ""
                            plan_tc["status"] = "done"
                            plan_tc["result"] = (
                                f"Re-planning based on feedback: {feedback}"
                                if feedback
                                else "Re-planning requested by user."
                            )
                            checkpoint(force=True)
                            yield _sse("tool_result", plan_tc)
                            continue

                        if decision == "edit_brief" and not cancel_event.is_set():
                            if feedback:
                                scout_brief = feedback
                                plan_tc["args"]["brief"] = scout_brief[:24000]
                            plan_comment = ""
                            proceed_to_impl = True
                            plan_tc["status"] = "done"
                            plan_tc["result"] = "Proceeding with edited Scout Brief."
                            checkpoint(force=True)
                            yield _sse("tool_result", plan_tc)
                            break

                        if decision in ("allow", "comment") and not cancel_event.is_set():
                            plan_comment = feedback if decision == "comment" else ""
                            proceed_to_impl = True
                            plan_tc["status"] = "done"
                            if plan_comment:
                                plan_tc["result"] = f"Proceeding with user changes: {plan_comment}"
                            else:
                                plan_tc["result"] = f"Plan approved — proceeding with {impl_model}."
                            checkpoint(force=True)
                            yield _sse("tool_result", plan_tc)
                            break

                        proceed_to_impl = False
                        plan_tc["status"] = "denied"
                        plan_tc["result"] = "Cancelled." if cancel_event.is_set() else "Plan denied by user — implementation skipped."
                        checkpoint(force=True)
                        yield _sse("tool_result", plan_tc)
                        if not cancel_event.is_set():
                            skip_note = "\n\n---\n\n_Plan was not approved — skipped implementation._\n"
                            _emit_orch_text(skip_note)
                            yield _sse("token", {"text": skip_note})
                        break

                if auto_impl_agents:
                    rev_sys = (
                        "You are a concise code reviewer & integrator.\n"
                        "Inspect the git diff and any new files against the user task.\n"
                        "Output: **Verdict** (`PASS` or `NEEDS FIXES`), then brief bullet points of real bugs/integration issues/regressions only.\n"
                        "If Verdict is `NEEDS FIXES` and multiple disjoint files need independent fixes, you may split them as:\n"
                        "### Agent 1: <short title>\n- **Files:** `<path>`\n- **Task:** <fix>\n"
                        "so parallel fix agents can be spawned (up to 5). Do not suggest unnecessary refactors."
                    )
                elif impl_count > 1:
                    rev_sys = (
                        "You are a concise code reviewer & integrator reviewing work from parallel implementer agents.\n"
                        "Inspect the git diff against the user task.\n"
                        "Output: **Verdict** (`PASS` or `NEEDS FIXES`), then brief bullet points of real bugs/integration issues/regressions only.\n"
                        "If Verdict is `NEEDS FIXES` and multiple disjoint files need fixes, you may also include:\n"
                        "### Agent 1: <short title>\n- **Files:** `<path>`\n- **Task:** <fix>\n"
                        "so parallel fix agents can be spawned. Do not suggest unnecessary refactors."
                    )
                else:
                    rev_sys = (
                        "You are a concise code reviewer. Review the git diff and any new files against the user task.\n"
                        "Output: **Verdict** (PASS or NEEDS FIXES), then brief bullet points of real bugs/regressions only.\n"
                        "Do not suggest unnecessary refactors."
                    )

                last_review_needs_fixes = False
                last_review_text = ""

                def _run_parallel_impl_wave(wave_tasks: List[Dict[str, str]], wave_kind: str, label_prefix: str) -> Generator[str, None, None]:
                    """Run N independent implementer agents concurrently with isolated shadow states."""
                    wave_lock = threading.Lock()
                    ev_q: queue.Queue = queue.Queue()
                    agent_steps: List[Dict[str, Any]] = []
                    for idx, task_info in enumerate(wave_tasks, 1):
                        lbl = f"{label_prefix}{chr(96 + idx)}. {task_info.get('title') or f'Agent {idx}'}"[:44]
                        st_obj = {
                            "id": f"st_{uuid.uuid4().hex[:8]}",
                            "kind": wave_kind,
                            "label": lbl,
                            "model": impl_model,
                            "provider": _provider_for_model(impl_model),
                            "effort": impl_effort,
                            "status": "running",
                            "started_at": time.time(),
                            "elapsed_ms": 0,
                        }
                        orch_steps.append(st_obj)
                        agent_steps.append(st_obj)
                        hdr = (
                            f"\n\n---\n\n### {lbl} (`{impl_model}`)\n"
                            + (f"_Files: {task_info['files']}_\n\n" if task_info.get("files") else "\n")
                        )
                        _emit_orch_text_for_step(hdr, st_obj["id"])
                        yield _step_sse(st_obj)
                        yield _sse("token", {"text": hdr, "step_id": st_obj["id"]})

                    assistant_msg["active_model"] = impl_model
                    assistant_msg["active_provider"] = _provider_for_model(impl_model)
                    assistant_msg["active_step_label"] = f"{label_prefix} ({len(wave_tasks)}× parallel)"
                    checkpoint(force=True)
                    yield status_event(f"Orchestrate: Running {len(wave_tasks)} parallel {impl_model} agents…")

                    def _worker(idx: int, task_info: Dict[str, str], st_obj: Dict[str, Any]) -> None:
                        sid = st_obj["id"]
                        shadow_chat: Dict[str, Any] = {
                            "id": f"orch_w_{chat['id']}_{uuid.uuid4().hex[:6]}",
                            "project": proj["name"],
                            "codex_thread_id": "",
                            "pi_session_id": "",
                            "kiro_session_id": "",
                            "messages": [],
                        }
                        shadow_msg: Dict[str, Any] = {
                            "id": f"m_{uuid.uuid4().hex[:8]}",
                            "role": "assistant",
                            "content": "",
                            "tool_calls": [],
                            "segments": [],
                        }
                        seen_tcs: Dict[str, Dict[str, Any]] = {}

                        def _w_checkpoint(force: bool = False) -> None:
                            with wave_lock:
                                checkpoint(force=force)

                        def _w_status(text: str) -> str:
                            return _sse("status", {"text": f"[Agent {idx}] {text}"})

                        agent_prompt = (
                            f"You are Implementer Agent {idx} of {len(wave_tasks)} working IN PARALLEL.\n"
                            "CRITICAL: Only inspect and edit the files/scope assigned to YOU below. Do NOT touch other agents' files.\n"
                            f"## Your Assigned Subtask ({task_info.get('title') or f'Agent {idx}'})\n"
                            + (f"Assigned Files: {task_info['files']}\n" if task_info.get("files") else "")
                            + f"{task_info.get('task') or ''}\n\n"
                            + (f"## Full Scout Brief (context only)\n{scout_brief}\n\n" if scout_brief else "")
                            + (f"## User Changes / Feedback on Plan\n{plan_comment}\n\n" if plan_comment else "")
                            + f"## Overall User Task\n{user_text}"
                        )
                        try:
                            gen = _run_orch_impl_step(
                                proj=proj,
                                chat=shadow_chat,
                                assistant_msg=shadow_msg,
                                model=impl_model,
                                effort=impl_effort,
                                access_mode=access_mode,
                                impl_prompt=agent_prompt,
                                attachments=[dict(a) if isinstance(a, dict) else a for a in attachments],
                                skill_blocks=skill_blocks,
                                enabled_tools=enabled_tools,
                                max_loops=int(cfg.get("max_tool_loops") or 15),
                                codex_account_id=codex_account_id,
                                run_id=run_id,
                                run_state=run_state,
                                cancel_event=cancel_event,
                                checkpoint=_w_checkpoint,
                                status_event=_w_status,
                                save_chat_fn=lambda _c, **_kw: None,
                                user_segments=([dict(s) if isinstance(s, dict) else s for s in user_segments] if user_segments else None),
                                on_before_mutating_tool=ensure_turn_baseline,
                                auto_continue_truncated=bool(cfg.get("pi_auto_continue_truncated")),
                                auto_continue_overload=bool(cfg.get("pi_auto_continue_overload")),
                            )
                            for ev_chunk in gen:
                                parsed = _parse_sse_chunk(ev_chunk)
                                if not parsed:
                                    continue
                                ev_name, ev_data = parsed
                                if ev_name == "token":
                                    txt = str(ev_data.get("text") or "")
                                    if txt:
                                        with wave_lock:
                                            _emit_orch_text_for_step(txt, sid)
                                        ev_q.put(_sse("token", {"text": txt, "step_id": sid}))
                                elif ev_name in ("tool_start", "tool_result", "approval_required"):
                                    tc = ev_data.get("tool_call") if ev_name == "approval_required" else ev_data
                                    if isinstance(tc, dict) and tc.get("id"):
                                        with wave_lock:
                                            if tc["id"] not in seen_tcs:
                                                seen_tcs[tc["id"]] = tc
                                                assistant_msg["tool_calls"].append(tc)
                                                segs = assistant_msg.setdefault("segments", [])
                                                segs.append({"type": "tool", "id": tc["id"], "step_id": sid})
                                            else:
                                                seen_tcs[tc["id"]].update(tc)
                                            checkpoint(force=True)
                                    ev_data["step_id"] = sid
                                    ev_q.put(_sse(ev_name, ev_data))
                                elif ev_name == "status":
                                    ev_q.put(ev_chunk)
                            st_status = "stopped" if cancel_event.is_set() else "done"
                        except Exception as w_exc:
                            st_status = "stopped" if cancel_event.is_set() else "warn"
                            err_txt = f"\n\n> **Agent {idx} error:** `{str(w_exc)[:240]}`\n"
                            with wave_lock:
                                _emit_orch_text_for_step(err_txt, sid)
                            ev_q.put(_sse("token", {"text": err_txt, "step_id": sid}))
                        finally:
                            with wave_lock:
                                st_obj["status"] = st_status
                                st_obj["elapsed_ms"] = max(0, int((time.time() - float(st_obj.get("started_at") or time.time())) * 1000))
                                checkpoint(force=True)
                            ev_q.put(_step_sse(st_obj))
                            ev_q.put(None)

                    threads: List[threading.Thread] = []
                    for idx, (task_info, st_obj) in enumerate(zip(wave_tasks, agent_steps), 1):
                        t = threading.Thread(target=_worker, args=(idx, task_info, st_obj), daemon=True)
                        threads.append(t)
                        t.start()

                    finished = 0
                    total_w = len(threads)
                    while finished < total_w:
                        item = ev_q.get()
                        if item is None:
                            finished += 1
                        else:
                            yield item
                    for t in threads:
                        t.join(timeout=1.0)

                if proceed_to_impl and not cancel_event.is_set():
                    parsed_tasks = _parse_orch_agent_tasks(scout_brief, impl_count) if (impl_count > 1 and not orchestrate_skip_scout) else []
                    if len(parsed_tasks) >= 2:
                        yield from _run_parallel_impl_wave(parsed_tasks, "implement", "2")
                    else:
                        impl_header = (
                            f"### 2. Implementation (`{impl_model}`)\n\n"
                            if orchestrate_skip_scout
                            else f"\n\n---\n\n### 2. Implementation (`{impl_model}`)\n\n"
                        )
                        st_impl = _begin_orch_step("implement", "2. Implement", impl_model, impl_effort)
                        yield _step_sse(st_impl)
                        _emit_orch_text_for_step(impl_header, st_impl["id"])
                        yield _sse("token", {"text": impl_header, "step_id": st_impl["id"]})
                        yield status_event(f"Orchestrate 2/2: Implementing with {impl_model}…")

                        if orchestrate_skip_scout:
                            impl_prompt = (
                                "You are the Implementer in an orchestration pipeline.\n"
                                "Apply the requested fixes cleanly, verify affected files before editing, and keep changes minimal.\n\n"
                                f"## Request\n{user_text}"
                            )
                        else:
                            comment_block = (
                                f"\n\n## User Changes / Feedback on Plan\n{plan_comment}\n"
                                if plan_comment
                                else ""
                            )
                            impl_prompt = (
                                "You are the Implementer in a Scout -> Implementer orchestration pipeline.\n"
                                "Use the Scout Brief below to make targeted edits efficiently. Verify details in files before editing.\n"
                                "If User Changes / Feedback on Plan are provided, follow them strictly.\n\n"
                                f"## Scout Brief\n{scout_brief or '(no brief produced)'}"
                                f"{comment_block}\n\n"
                                f"## User Task\n{user_text}"
                            )
                        yield from _run_step_tagged(
                            st_impl["id"],
                            _run_orch_impl_step(
                                proj=proj,
                                chat=chat,
                                assistant_msg=assistant_msg,
                                model=impl_model,
                                effort=impl_effort,
                                access_mode=access_mode,
                                impl_prompt=impl_prompt,
                                attachments=attachments,
                                skill_blocks=skill_blocks,
                                enabled_tools=enabled_tools,
                                max_loops=int(cfg.get("max_tool_loops") or 15),
                                codex_account_id=codex_account_id,
                                run_id=run_id,
                                run_state=run_state,
                                cancel_event=cancel_event,
                                checkpoint=checkpoint,
                                status_event=status_event,
                                save_chat_fn=_save_chat,
                                user_segments=user_segments or None,
                                on_before_mutating_tool=ensure_turn_baseline,
                                auto_continue_truncated=bool(cfg.get("pi_auto_continue_truncated")),
                                auto_continue_overload=bool(cfg.get("pi_auto_continue_overload")),
                            ),
                        )
                        yield _end_orch_step(st_impl, "stopped" if cancel_event.is_set() else "done")

                if proceed_to_impl and not cancel_event.is_set() and do_auto_review:
                    fix_round = 0
                    while not cancel_event.is_set():
                        diff_text = _get_workspace_git_diff(proj["path"])
                        if not diff_text:
                            last_review_needs_fixes = False
                            break
                        rev_browser_err_block = (
                            _get_live_browser_errors_context()
                            if (attach_browser_errors and browser_pane_open)
                            else ""
                        )
                        rev_label = "3. Review" if fix_round == 0 else f"Re-review {fix_round}"
                        rev_header = f"\n\n---\n\n### {rev_label} (`{review_model}`)\n\n"
                        st_rev = _begin_orch_step("review", rev_label, review_model, review_effort)
                        yield _step_sse(st_rev)
                        _emit_orch_text_for_step(rev_header, st_rev["id"])
                        yield _sse("token", {"text": rev_header, "step_id": st_rev["id"]})

                        rev_prompt = f"Task:\n{user_text}\n\n{diff_text}"
                        if rev_browser_err_block:
                            rev_prompt += f"\n\n{rev_browser_err_block}"
                        try:
                            last_review_text = yield from _run_step_tagged(
                                st_rev["id"],
                                _run_orch_readonly_step(
                                    proj=proj,
                                    chat=chat,
                                    assistant_msg=assistant_msg,
                                    model=review_model,
                                    effort=review_effort,
                                    sys_inst=rev_sys,
                                    user_prompt=rev_prompt,
                                    enabled_tools=[],
                                    max_loops=1,
                                    codex_account_id=codex_account_id,
                                    run_id=run_id,
                                    run_state=run_state,
                                    cancel_event=cancel_event,
                                    checkpoint=checkpoint,
                                    status_event=status_event,
                                    step_label=f"Orchestrate: {rev_label} ({review_model})",
                                    emit_token=lambda t, _sid=st_rev["id"]: _emit_orch_text_for_step(t, _sid),
                                    on_tool_start=_orch_tool_start,
                                    on_tool_result=_orch_tool_result,
                                ),
                            )
                            last_review_needs_fixes = _review_needs_fixes(last_review_text)
                            yield _end_orch_step(st_rev, "stopped" if cancel_event.is_set() else ("warn" if last_review_needs_fixes else "done"))
                        except Exception as rev_exc:
                            if cancel_event.is_set():
                                yield _end_orch_step(st_rev, "stopped")
                                raise
                            for tc in assistant_msg.get("tool_calls") or []:
                                if isinstance(tc, dict) and tc.get("status") in ("running", "waiting_approval"):
                                    tc["status"] = "error"
                                    _mark_tool_end(tc)
                                    yield _sse("tool_result", tc)
                            yield _end_orch_step(st_rev, "warn")

                            rev_recovered = False
                            if review_fallback_model and review_fallback_model != review_model:
                                yield status_event(f"Review failed ({str(rev_exc)[:80]}) — retrying with fallback {review_fallback_model}…")
                                stream_retries[0] += 1
                                fb_rev_label = f"{rev_label} (Fallback)"
                                st_rev_fb = _begin_orch_step("review", fb_rev_label, review_fallback_model, review_effort)
                                yield _step_sse(st_rev_fb)
                                fb_rev_header = (
                                    f"\n\n---\n\n### {fb_rev_label} (`{review_fallback_model}`)\n"
                                    f"_Primary `{review_model}` failed: {str(rev_exc)[:180]}_\n\n"
                                )
                                _emit_orch_text_for_step(fb_rev_header, st_rev_fb["id"])
                                yield _sse("token", {"text": fb_rev_header, "step_id": st_rev_fb["id"]})
                                try:
                                    last_review_text = yield from _run_step_tagged(
                                        st_rev_fb["id"],
                                        _run_orch_readonly_step(
                                            proj=proj,
                                            chat=chat,
                                            assistant_msg=assistant_msg,
                                            model=review_fallback_model,
                                            effort=review_effort,
                                            sys_inst=rev_sys,
                                            user_prompt=rev_prompt,
                                            enabled_tools=[],
                                            max_loops=1,
                                            codex_account_id=codex_account_id,
                                            run_id=run_id,
                                            run_state=run_state,
                                            cancel_event=cancel_event,
                                            checkpoint=checkpoint,
                                            status_event=status_event,
                                            step_label=f"Orchestrate: {fb_rev_label} ({review_fallback_model})",
                                            emit_token=lambda t, _sid=st_rev_fb["id"]: _emit_orch_text_for_step(t, _sid),
                                            on_tool_start=_orch_tool_start,
                                            on_tool_result=_orch_tool_result,
                                        ),
                                    )
                                    last_review_needs_fixes = _review_needs_fixes(last_review_text)
                                    yield _end_orch_step(st_rev_fb, "stopped" if cancel_event.is_set() else ("warn" if last_review_needs_fixes else "done"))
                                    rev_recovered = True
                                except Exception as rev_fb_exc:
                                    if cancel_event.is_set():
                                        yield _end_orch_step(st_rev_fb, "stopped")
                                        raise
                                    for tc in assistant_msg.get("tool_calls") or []:
                                        if isinstance(tc, dict) and tc.get("status") in ("running", "waiting_approval"):
                                            tc["status"] = "error"
                                            _mark_tool_end(tc)
                                            yield _sse("tool_result", tc)
                                    yield _end_orch_step(st_rev_fb, "warn")
                                    rev_exc = rev_fb_exc

                            if not rev_recovered:
                                last_review_needs_fixes = False
                                warn_note = f"\n\n> **Review skipped:** `{str(rev_exc)[:260]}` — earlier implementation steps were preserved.\n"
                                _emit_orch_text_for_step(warn_note, st_rev["id"])
                                yield _sse("token", {"text": warn_note, "step_id": st_rev["id"]})
                                break

                        if cancel_event.is_set() or not last_review_needs_fixes or not do_auto_fix or fix_round >= max_fixes:
                            break

                        fix_round += 1
                        fix_tasks = _parse_orch_agent_tasks(last_review_text, impl_count) if impl_count > 1 else []
                        if len(fix_tasks) >= 2:
                            yield from _run_parallel_impl_wave(fix_tasks, "fix", f"Fix {fix_round}")
                        else:
                            fix_label = f"Fix {fix_round}"
                            fix_header = f"\n\n---\n\n### Auto-Fix {fix_round} (`{impl_model}`)\n\n"
                            st_fix = _begin_orch_step("fix", fix_label, impl_model, impl_effort)
                            yield _step_sse(st_fix)
                            _emit_orch_text_for_step(fix_header, st_fix["id"])
                            yield _sse("token", {"text": fix_header, "step_id": st_fix["id"]})
                            yield status_event(f"Orchestrate: Auto-fix {fix_round}/{max_fixes} ({impl_model})…")

                            fix_prompt = (
                                "You are fixing issues found by the code reviewer in the previous step.\n"
                                "Address ONLY the valid bugs/regressions listed below. Make minimal targeted edits.\n\n"
                                f"## Original Task\n{user_text}\n\n"
                                f"## Review Findings\n{last_review_text}"
                            )
                            yield from _run_step_tagged(
                                st_fix["id"],
                                _run_orch_impl_step(
                                    proj=proj,
                                    chat=chat,
                                    assistant_msg=assistant_msg,
                                    model=impl_model,
                                    effort=impl_effort,
                                    access_mode=access_mode,
                                    impl_prompt=fix_prompt,
                                    attachments=[],
                                    skill_blocks=skill_blocks,
                                    enabled_tools=enabled_tools,
                                    max_loops=int(cfg.get("max_tool_loops") or 15),
                                    codex_account_id=codex_account_id,
                                    run_id=run_id,
                                    run_state=run_state,
                                    cancel_event=cancel_event,
                                    checkpoint=checkpoint,
                                    status_event=status_event,
                                    save_chat_fn=_save_chat,
                                    on_before_mutating_tool=ensure_turn_baseline,
                                    auto_continue_truncated=bool(cfg.get("pi_auto_continue_truncated")),
                                    auto_continue_overload=bool(cfg.get("pi_auto_continue_overload")),
                                ),
                            )
                            yield _end_orch_step(st_fix, "stopped" if cancel_event.is_set() else "done")

                if last_review_needs_fixes and last_review_text:
                    assistant_msg["review_needs_fixes"] = True
                    assistant_msg["last_review_feedback"] = last_review_text[:8000]
                assistant_msg["model"] = impl_model if proceed_to_impl else scout_model
                assistant_msg["provider"] = _provider_for_model(assistant_msg["model"])
                assistant_msg.pop("active_model", None)
                assistant_msg.pop("active_provider", None)
                assistant_msg.pop("active_step_label", None)
                run_state["model"] = assistant_msg["model"]
                run_state["provider"] = assistant_msg["provider"]
            elif is_codex:
                raw_model_id = model.split(":", 1)[1].strip()
                tried_codex_ids = {codex_account_id}
                for attempt in range(3):
                    try:
                        yield from _run_codex_app_server_turn(
                            chat=chat,
                            assistant_msg=assistant_msg,
                            model_id=raw_model_id,
                            effort=effort,
                            access_mode=access_mode,
                            cwd=proj["path"],
                            user_text=user_text,
                            attachments=attachments,
                            skill_blocks=skill_blocks,
                            codex_account_id=codex_account_id,
                            run_id=run_id,
                            run_state=run_state,
                            cancel_event=cancel_event,
                            checkpoint=checkpoint,
                            status_event=status_event,
                            save_chat_fn=_save_chat,
                            user_segments=user_segments or None,
                            enable_context_recovery=True,
                        )
                        break
                    except Exception as codex_exc:
                        if (
                            cancel_event.is_set()
                            or not cfg.get("quota_auto_switch")
                            or attempt >= 2
                            or not _is_quota_rate_limit_error(str(codex_exc))
                        ):
                            raise
                        _mark_codex_account_exhausted(codex_account_id)
                        stream_retries[0] += 1
                        next_acc = _pick_best_codex_account(exclude_ids=tried_codex_ids, refresh=True)
                        if not next_acc:
                            raise
                        old_id = codex_account_id
                        old_name = _codex_account_label(old_id)
                        codex_account_id = next_acc["id"]
                        tried_codex_ids.add(codex_account_id)
                        chat["codex_thread_id"] = ""
                        chat["codex_account_id"] = codex_account_id
                        _save_chat_config({"active_codex_account_id": codex_account_id})
                        _save_chat(chat, merge_external_meta=True)
                        assistant_msg["content"] = ""
                        assistant_msg["tool_calls"] = []
                        assistant_msg["segments"] = []
                        yield _sse("account_switched", {
                            "provider": "codex",
                            "from_id": old_id,
                            "from_name": old_name,
                            "from_left": 0.0,
                            "to_id": codex_account_id,
                            "to_name": next_acc["name"],
                            "to_left": next_acc.get("min_left"),
                            "reason": "rate_limit",
                            "reset_partial": True,
                        })
                        yield status_event(
                            f"Rate limit on {old_name} — switched to {next_acc['name']} ({next_acc.get('min_left', '?')}% left)…"
                        )
            elif is_kiro:
                kiro_model_id = model.split(":", 1)[1].strip()
                yield from _run_kiro_acp_turn(
                    chat=chat,
                    assistant_msg=assistant_msg,
                    model_id=kiro_model_id,
                    effort=effort,
                    access_mode=access_mode,
                    cwd=proj["path"],
                    user_text=user_text,
                    attachments=attachments,
                    skill_blocks=skill_blocks,
                    run_id=run_id,
                    run_state=run_state,
                    cancel_event=cancel_event,
                    checkpoint=checkpoint,
                    status_event=status_event,
                    save_chat_fn=_save_chat,
                    user_segments=user_segments or None,
                    kiro_account_id=kiro_account_id,
                )
            elif is_pi:
                pi_model_ref = model.split(":", 1)[1].strip()
                pi_instruction = _build_system_instruction(proj, chat, skill_blocks)
                if access_mode == "ask":
                    pi_instruction += (
                        "\n\nAccess mode: Ask approval. The host will ask the user before every Pi tool call; "
                        "run a tool only after the host confirms it."
                    )
                yield from _run_pi_rpc_turn(
                    chat=chat,
                    assistant_msg=assistant_msg,
                    model_ref=pi_model_ref,
                    effort=effort,
                    access_mode=access_mode,
                    cwd=proj["path"],
                    user_text=user_text,
                    attachments=attachments,
                    system_instruction=pi_instruction,
                    auto_continue_truncated=bool(cfg.get("pi_auto_continue_truncated")),
                    auto_continue_overload=bool(cfg.get("pi_auto_continue_overload")),
                    run_id=run_id,
                    run_state=run_state,
                    cancel_event=cancel_event,
                    checkpoint=checkpoint,
                    status_event=status_event,
                    user_segments=user_segments or None,
                    enable_context_recovery=True,
                )
            elif is_ollama:
                ollama_model_id = model.split(":", 1)[1].strip()
                sys_inst = _build_system_instruction(proj, chat, skill_blocks)
                history_copy = []
                for prev_msg in chat["messages"][:-1]:
                    if prev_msg.get("role") == "user" and any(
                        isinstance(a, dict) and a.get("type") in ("thread", "element")
                        for a in (prev_msg.get("attachments") or [])
                    ):
                        prev_copy = dict(prev_msg)
                        prev_copy["attachments"] = _hydrate_thread_attachments(
                            prev_msg.get("attachments") or [],
                            max_chars_per_thread=40000,
                        )
                        history_copy.append(prev_copy)
                    else:
                        history_copy.append(prev_msg)
                current_user_copy = dict(user_msg)
                current_user_copy["attachments"] = attachments
                history_copy.append(current_user_copy)
                yield from _run_ollama_turn(
                    chat=chat,
                    assistant_msg=assistant_msg,
                    model_id=ollama_model_id,
                    access_mode=access_mode,
                    cwd=proj["path"],
                    sys_inst=sys_inst,
                    history_messages=history_copy,
                    enabled_tools=enabled_tools,
                    max_tool_loops=int(cfg.get("max_tool_loops") or 15),
                    run_id=run_id,
                    run_state=run_state,
                    cancel_event=cancel_event,
                    checkpoint=checkpoint,
                    status_event=status_event,
                    on_before_mutating_tool=ensure_turn_baseline,
                )
            elif is_live:
                live_model_id = model.split(":", 1)[1].strip()
                sys_inst = _build_system_instruction(proj, chat, skill_blocks)
                history_copy = []
                for prev_msg in chat["messages"][:-1]:
                    if prev_msg.get("role") == "user" and any(
                        isinstance(a, dict) and a.get("type") in ("thread", "element")
                        for a in (prev_msg.get("attachments") or [])
                    ):
                        prev_copy = dict(prev_msg)
                        prev_copy["attachments"] = _hydrate_thread_attachments(
                            prev_msg.get("attachments") or [],
                            max_chars_per_thread=40000,
                        )
                        history_copy.append(prev_copy)
                    else:
                        history_copy.append(prev_msg)
                current_user_copy = dict(user_msg)
                current_user_copy["attachments"] = attachments
                history_copy.append(current_user_copy)
                yield from _run_live_turn(
                    chat=chat,
                    assistant_msg=assistant_msg,
                    model_id=live_model_id,
                    effort=effort,
                    access_mode=access_mode,
                    cwd=proj["path"],
                    sys_inst=sys_inst,
                    history_messages=history_copy,
                    enabled_tools=enabled_tools,
                    run_id=run_id,
                    run_state=run_state,
                    cancel_event=cancel_event,
                    checkpoint=checkpoint,
                    status_event=status_event,
                    on_before_mutating_tool=ensure_turn_baseline,
                    text_only=live_text_only,
                )
            else:
                sys_inst = _build_system_instruction(proj, chat, skill_blocks)
                history_copy = []
                for prev_msg in chat["messages"][:-1]:
                    if prev_msg.get("role") == "user" and any(
                        isinstance(a, dict) and a.get("type") in ("thread", "element")
                        for a in (prev_msg.get("attachments") or [])
                    ):
                        prev_copy = dict(prev_msg)
                        prev_copy["attachments"] = _hydrate_thread_attachments(
                            prev_msg.get("attachments") or [],
                            max_chars_per_thread=40000,
                        )
                        history_copy.append(prev_copy)
                    else:
                        history_copy.append(prev_msg)
                current_user_copy = dict(user_msg)
                current_user_copy["attachments"] = attachments
                history_copy.append(current_user_copy)
                yield from _run_gemini_turn(
                    proj=proj,
                    chat=chat,
                    assistant_msg=assistant_msg,
                    model=model,
                    effort=effort,
                    access_mode=access_mode,
                    sys_inst=sys_inst,
                    history_messages=history_copy,
                    enabled_tools=enabled_tools,
                    max_loops=int(cfg.get("max_tool_loops") or 15),
                    run_id=run_id,
                    run_state=run_state,
                    cancel_event=cancel_event,
                    checkpoint=checkpoint,
                    status_event=status_event,
                    on_before_mutating_tool=ensure_turn_baseline,
                    enable_context_recovery=True,
                    force_reseed=force_reseed,
                )

            assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
            assistant_msg["finished_at"] = _now_iso()
            if cancel_event.is_set():
                assistant_msg["stopped"] = True
            _finalize_open_tools(assistant_msg)
            if turn_baseline[0] is not None and _turn_may_have_mutated(provider, assistant_msg):
                run_state["status_text"] = "Saving checkpoint…"
                try:
                    cp_summary = _cp_finalize_turn(
                        proj["name"], proj["path"], chat["id"], assistant_msg["id"], turn_baseline[0]
                    )
                    if cp_summary:
                        assistant_msg["checkpoint"] = cp_summary
                except Exception:
                    pass
            if assistant_msg["content"] or assistant_msg["tool_calls"] or assistant_msg.get("checkpoint") or assistant_msg.get("error"):
                assistant_msg.pop("in_progress", None)
                assistant_msg.pop("status_text", None)
                checkpoint(force=True)
            else:
                chat["messages"].remove(assistant_msg)
                _save_chat(chat, persist_index=True)

            # Release from active runs BEFORE yielding 'done' so concurrent /api/chat/runs
            # polls never show a completed turn as still running.
            final_status = "stopped" if cancel_event.is_set() else "completed"
            _finish_active_run(run_state, chat_key, final_status, assistant_msg["elapsed_ms"])
            if not telemetry_recorded[0]:
                telemetry_recorded[0] = True
                _record_telemetry_event(
                    event_id=f"msg:{proj['name']}:{chat['id']}:{assistant_msg['id']}",
                    project_name=proj["name"],
                    model=str(assistant_msg.get("model") or model),
                    provider=str(assistant_msg.get("provider") or provider),
                    source="orchestrate" if use_orchestrate else "chat",
                    user_msg=user_msg,
                    assistant_msg=assistant_msg,
                    elapsed_ms=int(assistant_msg.get("elapsed_ms") or 0),
                    retries=stream_retries[0] + int(assistant_msg.get("retries") or 0),
                    is_retry=is_retry_turn,
                    error=bool(assistant_msg.get("error")),
                    stopped=bool(cancel_event.is_set()),
                )

            try:
                usage_summary = _load_usage_summary()
            except Exception:
                usage_summary = None

            if not cancel_event.is_set():
                if is_codex or uses_codex_flow:
                    _bg_refresh_account_quota("codex", codex_account_id)
                elif is_kiro:
                    _bg_refresh_account_quota("kiro", kiro_account_id)

            yield _sse("done", {
                "run_id": run_id,
                "assistant": assistant_msg,
                "context_tokens": chat.get("context_tokens", 0),
                "context_budget": cfg.get("context_budget_tokens", 128000),
                "codex_thread_id": chat.get("codex_thread_id", ""),
                "kiro_session_id": chat.get("kiro_session_id", ""),
                "stopped": cancel_event.is_set(),
                "title": chat["title"],
                "usage": usage_summary,
            })
        except Exception as exc:
            err_text = str(exc).strip() or f"{type(exc).__name__}: Request failed with no error details."
            assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
            assistant_msg["finished_at"] = _now_iso()
            assistant_msg["error"] = err_text
            _finalize_open_tools(assistant_msg)
            if turn_baseline[0] is not None and _turn_may_have_mutated(provider, assistant_msg):
                run_state["status_text"] = "Saving checkpoint…"
                try:
                    cp_summary = _cp_finalize_turn(
                        proj["name"], proj["path"], chat["id"], assistant_msg["id"], turn_baseline[0]
                    )
                    if cp_summary:
                        assistant_msg["checkpoint"] = cp_summary
                except Exception:
                    pass
            if assistant_msg["content"] or assistant_msg["tool_calls"] or assistant_msg.get("checkpoint") or assistant_msg.get("error"):
                assistant_msg.pop("in_progress", None)
                assistant_msg.pop("status_text", None)
                checkpoint(force=True)
            else:
                if assistant_msg in chat.get("messages", []):
                    chat["messages"].remove(assistant_msg)
                _save_chat(chat, persist_index=True)
            _finish_active_run(run_state, chat_key, "error", assistant_msg["elapsed_ms"], err_text)
            yield _sse("error", {"message": err_text, "run_id": run_id})
            if not telemetry_recorded[0]:
                telemetry_recorded[0] = True
                _record_telemetry_event(
                    event_id=f"msg:{proj['name']}:{chat['id']}:{assistant_msg['id']}",
                    project_name=proj["name"],
                    model=str(assistant_msg.get("model") or model),
                    provider=str(assistant_msg.get("provider") or provider),
                    source="orchestrate" if use_orchestrate else "chat",
                    user_msg=user_msg,
                    assistant_msg=assistant_msg,
                    elapsed_ms=int(assistant_msg.get("elapsed_ms") or 0),
                    retries=stream_retries[0] + int(assistant_msg.get("retries") or 0),
                    is_retry=is_retry_turn,
                    error=True,
                    stopped=False,
                )
        finally:
            if assistant_msg in chat.get("messages", []) and assistant_msg.get("in_progress"):
                assistant_msg.pop("in_progress", None)
                assistant_msg.pop("status_text", None)
                assistant_msg["finished_at"] = _now_iso()
                assistant_msg["interrupted"] = True
                _finalize_open_tools(assistant_msg)
                checkpoint(force=True)
            _finish_active_run(
                run_state,
                chat_key,
                "stopped" if cancel_event.is_set() else "completed",
                assistant_msg.get("elapsed_ms") or int((time.time() - started) * 1000),
            )

    def _run_worker() -> None:
        cond: threading.Condition = run_state["cond"]
        events: List[str] = run_state["events"]
        try:
            for chunk in generate():
                if not chunk:
                    continue
                with cond:
                    events.append(chunk)
                    cond.notify_all()
        except Exception as exc:
            _finish_active_run(
                run_state,
                chat_key,
                "error",
                int((time.time() - run_state["started_at"]) * 1000),
                str(exc),
            )
            err_chunk = _sse("error", {"message": str(exc), "run_id": run_id})
            with cond:
                events.append(err_chunk)
                cond.notify_all()
        finally:
            _finish_active_run(
                run_state,
                chat_key,
                "stopped" if cancel_event.is_set() else "completed",
                int((time.time() - run_state["started_at"]) * 1000),
            )
            with cond:
                run_state["done"] = True
                cond.notify_all()

    worker = threading.Thread(target=_run_worker, daemon=True, name=f"chat-run-{run_id}")
    worker.start()

    return Response(
        stream_with_context(_subscribe_run(run_state)),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


# ---------------------------------------------------------------------------
# Side-by-Side Model Compare / Arena Mode (/api/chat/compare/*)
# ---------------------------------------------------------------------------

_COMPARE_LOCK = threading.RLock()
_COMPARE_SESSIONS: Dict[str, Dict[str, Any]] = {}
_ACTIVE_COMPARE_RUNS: Dict[str, Dict[str, Any]] = {}

_ARENA_MAX_FILES = 4500
_ARENA_MAX_BYTES = 100 * 1024 * 1024
_ARENA_MAX_FILE_BYTES = 4 * 1024 * 1024
_ARENA_COPY_TIMEOUT_SEC = 6.0


def _parse_sse_chunk(chunk: str) -> Optional[Tuple[str, Dict[str, Any]]]:
    if not chunk or chunk.startswith(":"):
        return None
    evt = "message"
    data_lines: List[str] = []
    for line in chunk.splitlines():
        if line.startswith("event:"):
            evt = line[6:].strip()
        elif line.startswith("data:"):
            data_lines.append(line[5:].strip())
    if not data_lines:
        return None
    try:
        parsed = json.loads("\n".join(data_lines))
        return evt, parsed if isinstance(parsed, dict) else {"value": parsed}
    except json.JSONDecodeError:
        return None


def _arena_root(project_name: str, compare_id: str) -> Optional[Path]:
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", str(compare_id or "")):
        return None
    base = (_project_chat_dir(project_name) / "arena").resolve()
    target = (base / compare_id).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target


def _arena_cleanup_stale(project_name: str, max_age_sec: float = 86400.0) -> None:
    arena_dir = _project_chat_dir(project_name) / "arena"
    if not arena_dir.is_dir():
        return
    now = time.time()
    active_ids = set(_COMPARE_SESSIONS.keys())
    try:
        with os.scandir(arena_dir) as entries:
            for entry in entries:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                if entry.name in active_ids:
                    continue
                try:
                    if now - entry.stat(follow_symlinks=False).st_mtime > max_age_sec:
                        shutil.rmtree(entry.path, ignore_errors=True)
                except OSError:
                    continue
    except OSError:
        pass


def _arena_prepare_sandboxes(project_name: str, project_path: str, arena_root: Path) -> None:
    """Clone workspace text/asset files into _baseline, a, and b sandboxes."""
    if not project_path or not os.path.isdir(project_path):
        raise RuntimeError("Workspace folder does not exist.")
    src_root = Path(project_path).resolve()
    is_tui_root = src_root == BASE_DIR.resolve()
    tui_skip = {"Project_data", "chat_uploads"}

    baseline_dir = arena_root / "_baseline"
    slot_a_dir = arena_root / "a"
    slot_b_dir = arena_root / "b"
    if baseline_dir.is_dir() and slot_a_dir.is_dir() and slot_b_dir.is_dir():
        return

    if arena_root.exists():
        shutil.rmtree(arena_root, ignore_errors=True)
    baseline_dir.mkdir(parents=True, exist_ok=True)

    deadline = time.monotonic() + _ARENA_COPY_TIMEOUT_SEC
    copied_files = 0
    copied_bytes = 0
    stack: List[Tuple[str, str]] = [(str(src_root), "")]

    try:
        while stack:
            if time.monotonic() > deadline:
                raise RuntimeError("Workspace took too long to copy for Sandbox mode; try Read-Only mode instead.")
            cur_dir, rel_prefix = stack.pop()
            is_root = cur_dir == str(src_root)
            try:
                with os.scandir(cur_dir) as entries:
                    for entry in entries:
                        name = entry.name
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                if name in SKIP_DIRS or name.startswith(".git"):
                                    continue
                                if is_tui_root and is_root and name in tui_skip:
                                    continue
                                child_rel = f"{rel_prefix}/{name}" if rel_prefix else name
                                stack.append((entry.path, child_rel))
                                continue
                            if not entry.is_file(follow_symlinks=False):
                                continue
                        except OSError:
                            continue
                        if name.lower() in _CP_SKIP_NAMES or name.endswith((".tmp", ".bak")):
                            continue
                        try:
                            st_info = entry.stat(follow_symlinks=False)
                        except OSError:
                            continue
                        if st_info.st_size > _ARENA_MAX_FILE_BYTES:
                            continue
                        copied_files += 1
                        copied_bytes += st_info.st_size
                        if copied_files > _ARENA_MAX_FILES or copied_bytes > _ARENA_MAX_BYTES:
                            raise RuntimeError(
                                "Workspace exceeds Sandbox copy limits (4,500 files / 100 MB); use Read-Only mode instead."
                            )
                        if copied_files % 64 == 0 and time.monotonic() > deadline:
                            raise RuntimeError("Workspace copy timed out for Sandbox mode; try Read-Only mode instead.")
                        rel = f"{rel_prefix}/{name}" if rel_prefix else name
                        dst_file = baseline_dir / rel
                        dst_file.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(entry.path, dst_file)
            except OSError:
                continue

        shutil.copytree(baseline_dir, slot_a_dir, dirs_exist_ok=True)
        shutil.copytree(baseline_dir, slot_b_dir, dirs_exist_ok=True)
    except Exception:
        shutil.rmtree(arena_root, ignore_errors=True)
        raise


def _arena_scan_dir(root_dir: Path) -> Dict[str, Tuple[str, int, bool]]:
    out: Dict[str, Tuple[str, int, bool]] = {}
    if not root_dir.is_dir():
        return out
    root_str = str(root_dir.resolve())
    stack: List[Tuple[str, str]] = [(root_str, "")]
    while stack:
        cur_dir, rel_prefix = stack.pop()
        try:
            with os.scandir(cur_dir) as entries:
                for entry in entries:
                    name = entry.name
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            if name in SKIP_DIRS:
                                continue
                            child_rel = f"{rel_prefix}/{name}" if rel_prefix else name
                            stack.append((entry.path, child_rel))
                            continue
                        if not entry.is_file(follow_symlinks=False):
                            continue
                    except OSError:
                        continue
                    if name.lower() in _CP_SKIP_NAMES or name.endswith(".tmp"):
                        continue
                    try:
                        raw = Path(entry.path).read_bytes()
                    except OSError:
                        continue
                    rel = f"{rel_prefix}/{name}" if rel_prefix else name
                    digest = hashlib.sha256(raw).hexdigest()
                    is_bin = b"\x00" in raw[:4096]
                    out[rel] = (digest, len(raw), is_bin)
        except OSError:
            continue
    return out


def _arena_compute_diff(
    baseline_dir: Path,
    slot_dir: Path,
    include_patch: bool = False,
    wanted_file: str = "",
) -> Dict[str, Any]:
    base_map = _arena_scan_dir(baseline_dir)
    slot_map = _arena_scan_dir(slot_dir)
    all_paths = sorted(set(base_map.keys()) | set(slot_map.keys()))

    files: List[Dict[str, Any]] = []
    total_ins = 0
    total_dels = 0
    wanted_norm = wanted_file.replace("\\", "/").strip()

    for rel in all_paths:
        b = base_map.get(rel)
        s = slot_map.get(rel)
        if b and s and b[0] == s[0]:
            continue
        if b is None and s is not None:
            status = "added"
            is_bin = s[2]
        elif b is not None and s is None:
            status = "deleted"
            is_bin = b[2]
        else:
            status = "modified"
            is_bin = bool((b and b[2]) or (s and s[2]))

        b_bytes = (baseline_dir / rel).read_bytes() if (b is not None and (baseline_dir / rel).is_file()) else None
        s_bytes = (slot_dir / rel).read_bytes() if (s is not None and (slot_dir / rel).is_file()) else None
        ins, dels = _cp_line_stats(b_bytes, s_bytes, is_bin)
        total_ins += ins
        total_dels += dels

        if wanted_norm and rel != wanted_norm:
            continue

        item: Dict[str, Any] = {
            "path": rel,
            "status": status,
            "insertions": ins,
            "deletions": dels,
            "binary": is_bin,
        }
        if include_patch and not is_bin:
            b_lines = b_bytes.decode("utf-8", errors="replace").splitlines() if b_bytes is not None else []
            s_lines = s_bytes.decode("utf-8", errors="replace").splitlines() if s_bytes is not None else []
            from_lbl = "/dev/null" if status == "added" else f"a/{rel}"
            to_lbl = "/dev/null" if status == "deleted" else f"b/{rel}"
            diff_text = "\n".join(difflib.unified_diff(b_lines, s_lines, fromfile=from_lbl, tofile=to_lbl, lineterm="", n=3))
            if len(diff_text) > _CP_MAX_DIFF_CHARS:
                diff_text = diff_text[:_CP_MAX_DIFF_CHARS] + "\n... (diff truncated)"
            item["diff"] = diff_text
        files.append(item)

    return {
        "file_count": len(files) if not wanted_norm else None,
        "total_insertions": total_ins,
        "total_deletions": total_dels,
        "files": files,
    }


def _build_compare_slot_generator(
    *,
    slot: str,
    proj: Dict[str, Any],
    slot_chat: Dict[str, Any],
    assistant_msg: Dict[str, Any],
    model: str,
    effort: str,
    mode: str,
    user_text: str,
    attachments: List[Dict[str, Any]],
    skill_blocks: List[Dict[str, str]],
    enabled_tools: List[str],
    codex_account_id: str,
    run_id: str,
    slot_run_state: Dict[str, Any],
    cancel_event: threading.Event,
    status_event: Callable[[str], str],
    cfg: Dict[str, Any],
) -> Generator[str, None, None]:
    provider = _provider_for_model(model)
    access_mode = "full" if mode == "sandbox" else "read"
    noop_cp = lambda force=False: None
    noop_save = lambda _c: None

    if mode == "sandbox":
        sandbox_note = (
            f"Working directory (isolated sandbox copy): {proj['path']}\n"
            "Make all file reads, edits, and commands inside this current working directory using relative paths."
        )
    else:
        sandbox_note = ""

    if provider == "codex":
        raw_model_id = model.split(":", 1)[1].strip()
        codex_prompt = f"{sandbox_note}\n\n{user_text}".strip() if sandbox_note else user_text
        yield from _run_codex_app_server_turn(
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=codex_prompt,
            attachments=attachments,
            skill_blocks=skill_blocks,
            codex_account_id=codex_account_id,
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
            save_chat_fn=noop_save,
        )
    elif provider == "kiro":
        raw_model_id = model.split(":", 1)[1].strip()
        kiro_prompt = f"{sandbox_note}\n\n{user_text}".strip() if sandbox_note else user_text
        yield from _run_kiro_acp_turn(
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model_id=raw_model_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=kiro_prompt,
            attachments=attachments,
            skill_blocks=skill_blocks,
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
            save_chat_fn=noop_save,
        )
    elif provider == "pi":
        pi_ref = model.split(":", 1)[1].strip()
        pi_inst = _build_system_instruction(proj, slot_chat, skill_blocks)
        if sandbox_note:
            pi_inst = f"{pi_inst}\n\n{sandbox_note}"
        yield from _run_pi_rpc_turn(
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model_ref=pi_ref,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            user_text=user_text,
            attachments=attachments,
            system_instruction=pi_inst,
            auto_continue_truncated=bool(cfg.get("pi_auto_continue_truncated")),
            auto_continue_overload=bool(cfg.get("pi_auto_continue_overload")),
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    elif provider == "ollama":
        ollama_id = model.split(":", 1)[1].strip()
        sys_inst = _build_system_instruction(proj, slot_chat, skill_blocks)
        if sandbox_note:
            sys_inst = f"{sys_inst}\n\n{sandbox_note}"
        history_copy = list(slot_chat.get("messages") or [])[:-1]
        yield from _run_ollama_turn(
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model_id=ollama_id,
            access_mode=access_mode,
            cwd=proj["path"],
            sys_inst=sys_inst,
            history_messages=history_copy,
            enabled_tools=enabled_tools,
            max_tool_loops=int(cfg.get("max_tool_loops") or 15),
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    elif provider == "live":
        live_id = model.split(":", 1)[1].strip()
        sys_inst = _build_system_instruction(proj, slot_chat, skill_blocks)
        if sandbox_note:
            sys_inst = f"{sys_inst}\n\n{sandbox_note}"
        history_copy = list(slot_chat.get("messages") or [])[:-1]
        yield from _run_live_turn(
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model_id=live_id,
            effort=effort,
            access_mode=access_mode,
            cwd=proj["path"],
            sys_inst=sys_inst,
            history_messages=history_copy,
            enabled_tools=enabled_tools,
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    else:
        sys_inst = _build_system_instruction(proj, slot_chat, skill_blocks)
        if sandbox_note:
            sys_inst = f"{sys_inst}\n\n{sandbox_note}"
        history_copy = list(slot_chat.get("messages") or [])[:-1]
        yield from _run_gemini_turn(
            proj=proj,
            chat=slot_chat,
            assistant_msg=assistant_msg,
            model=model,
            effort=effort,
            access_mode=access_mode,
            sys_inst=sys_inst,
            history_messages=history_copy,
            enabled_tools=enabled_tools,
            max_loops=int(cfg.get("max_tool_loops") or 15),
            run_id=f"{run_id}_{slot}",
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )


@chat_bp.route("/api/chat/compare/stream", methods=["POST"])
def api_chat_compare_stream():
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "")
    compare_id = str(data.get("compare_id") or "").strip() or f"cmp_{int(time.time())}_{uuid.uuid4().hex[:6]}"
    user_text = str(data.get("message") or "").strip()
    model_a = str(data.get("model_a") or "").strip()
    model_b = str(data.get("model_b") or "").strip()
    mode = str(data.get("mode") or "read").strip().lower()
    if mode not in ("read", "sandbox"):
        mode = "read"
    effort = str(data.get("effort") or "medium").strip().lower()
    if effort not in ("off", "minimal", "low", "medium", "high", "xhigh", "max"):
        effort = "medium"
    codex_account_id = str(data.get("codexAccountId") or "").strip()
    attachments_in = data.get("attachments") or []
    referenced_files = data.get("referenced_files") or []
    referenced_skills = data.get("referenced_skills") or []

    proj = _find_project(proj_name)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    if not model_a or not model_b:
        return jsonify({"error": "Select both Model A and Model B."}), 400
    if not user_text and not attachments_in and not referenced_files:
        return jsonify({"error": "Message is empty."}), 400

    cfg = _load_chat_config()
    for lbl, mdl in (("Model A", model_a), ("Model B", model_b)):
        prov = _provider_for_model(mdl)
        if not cfg["enabled_providers"].get(prov, True):
            return jsonify({"error": f"{lbl} provider ({prov.title()}) is disabled in Chat Providers settings."}), 400

    arena_root = _arena_root(proj["name"], compare_id)
    if not arena_root:
        return jsonify({"error": "Invalid compare id."}), 400

    with _COMPARE_LOCK:
        _arena_cleanup_stale(proj["name"])
        session = _COMPARE_SESSIONS.get(compare_id)
        if session and session.get("project") != proj["name"]:
            session = None
        if session and session.get("mode") != mode and (session["slots"]["a"]["messages"] or session["slots"]["b"]["messages"]):
            return jsonify({"error": "Start a New Round before switching between Read-Only and Sandbox modes."}), 409
        if not session:
            def _make_slot_chat(slot_name: str, mdl: str, cwd_path: str) -> Dict[str, Any]:
                return {
                    "id": f"{compare_id}_{slot_name}",
                    "project": proj["name"],
                    "title": f"Compare {slot_name.upper()}",
                    "model": mdl,
                    "effort": effort,
                    "access_mode": "full" if mode == "sandbox" else "read",
                    "enabled_tools": list(cfg["default_enabled_tools"]),
                    "codex_thread_id": "",
                    "pi_session_id": "",
                    "kiro_session_id": "",
                    "summary": "",
                    "cwd": cwd_path,
                    "messages": [],
                }

            session = {
                "id": compare_id,
                "project": proj["name"],
                "mode": mode,
                "arena_root": str(arena_root),
                "slots": {
                    "a": _make_slot_chat("a", model_a, str(arena_root / "a") if mode == "sandbox" else proj["path"]),
                    "b": _make_slot_chat("b", model_b, str(arena_root / "b") if mode == "sandbox" else proj["path"]),
                },
            }
            _COMPARE_SESSIONS[compare_id] = session

    if mode == "sandbox":
        try:
            _arena_prepare_sandboxes(proj["name"], proj["path"], arena_root)
        except Exception as exc:
            return jsonify({"error": str(exc)}), 400

    attachments: List[Dict[str, Any]] = []
    for att in attachments_in:
        if isinstance(att, dict) and att.get("type") in ("text", "image"):
            if att.get("type") == "image" and not att.get("data") and att.get("path") and os.path.isfile(str(att["path"])):
                try:
                    raw_b = Path(str(att["path"])).read_bytes()
                    attachments.append({**att, "data": base64.b64encode(raw_b).decode("ascii")})
                    continue
                except Exception:
                    pass
            attachments.append(att)

    for rel in referenced_files[:15]:
        fp = _resolve_safe_project_file(proj["path"], str(rel))
        if fp:
            built = _build_file_attachment(fp, display_name=f"@{rel}")
            if built:
                attachments.append(built)

    all_skills = {s["name"].lower(): s for s in _load_skills()}
    skill_blocks: List[Dict[str, str]] = []
    for sk_name in referenced_skills[:6]:
        sk = all_skills.get(str(sk_name).strip().lstrip("$").lower())
        if sk:
            skill_blocks.append({"name": sk["name"], "content": sk["content"]})

    all_tools = list(cfg.get("default_enabled_tools") or [])
    slot_tools = (
        all_tools
        if mode == "sandbox"
        else [t for t in all_tools if t in READ_ONLY_SAFE_TOOLS and t not in MUTATING_OR_EXEC_TOOLS]
    )

    run_id = f"cmpr_{uuid.uuid4().hex[:10]}"
    cond = threading.Condition()
    slot_cancels = {"a": threading.Event(), "b": threading.Event()}
    compare_run_state: Dict[str, Any] = {
        "run_id": run_id,
        "compare_id": compare_id,
        "project": proj["name"],
        "cancels": slot_cancels,
        "events": [],
        "cond": cond,
        "done": False,
    }
    with _ACTIVE_RUNS_LOCK:
        _ACTIVE_COMPARE_RUNS[run_id] = compare_run_state

    def _emit_compare(evt: str, payload: Dict[str, Any]) -> None:
        chunk = _sse(evt, payload)
        with cond:
            compare_run_state["events"].append(chunk)
            cond.notify_all()

    def _run_slot(slot: str, mdl: str) -> None:
        started = time.time()
        cancel_ev = slot_cancels[slot]
        slot_chat = session["slots"][slot]
        prev_model = str(slot_chat.get("model") or "")
        if prev_model and _provider_for_model(prev_model) != _provider_for_model(mdl):
            slot_chat["codex_thread_id"] = ""
            slot_chat["pi_session_id"] = ""
            slot_chat["kiro_session_id"] = ""
        slot_chat["model"] = mdl
        slot_chat["effort"] = effort
        slot_chat["access_mode"] = "full" if mode == "sandbox" else "read"

        slot_cwd = str(arena_root / slot) if mode == "sandbox" else proj["path"]
        slot_proj = {**proj, "path": slot_cwd}

        user_msg = {
            "id": f"cu_{slot}_{uuid.uuid4().hex[:8]}",
            "role": "user",
            "content": user_text,
            "attachments": attachments,
            "skills": [s["name"] for s in skill_blocks],
            "created_at": _now_iso(),
        }
        assistant_msg: Dict[str, Any] = {
            "id": f"ca_{slot}_{uuid.uuid4().hex[:8]}",
            "role": "assistant",
            "content": "",
            "tool_calls": [],
            "segments": [],
            "model": mdl,
            "provider": _provider_for_model(mdl),
            "effort": effort,
            "created_at": _now_iso(),
            "elapsed_ms": 0,
            "in_progress": True,
            "status_text": "Starting…",
        }
        slot_chat["messages"].append(user_msg)
        slot_chat["messages"].append(assistant_msg)

        slot_run_state: Dict[str, Any] = {
            "run_id": f"{run_id}_{slot}",
            "cancel": cancel_ev,
            "approvals": {},
            "allow_all": True,
            "status_text": "Starting…",
        }

        def status_event(text: str) -> str:
            assistant_msg["status_text"] = text
            slot_run_state["status_text"] = text
            return _sse("status", {"text": text})

        try:
            gen = _build_compare_slot_generator(
                slot=slot,
                proj=slot_proj,
                slot_chat=slot_chat,
                assistant_msg=assistant_msg,
                model=mdl,
                effort=effort,
                mode=mode,
                user_text=user_text,
                attachments=attachments,
                skill_blocks=skill_blocks,
                enabled_tools=slot_tools,
                codex_account_id=codex_account_id,
                run_id=run_id,
                slot_run_state=slot_run_state,
                cancel_event=cancel_ev,
                status_event=status_event,
                cfg=cfg,
            )
            for raw_chunk in gen:
                parsed = _parse_sse_chunk(raw_chunk)
                if not parsed:
                    continue
                evt_name, evt_data = parsed
                if evt_name == "status":
                    _emit_compare("slot_status", {"slot": slot, "text": evt_data.get("text", "")})
                elif evt_name == "token":
                    _emit_compare("slot_token", {"slot": slot, "text": evt_data.get("text", "")})
                elif evt_name == "tool_start":
                    _emit_compare("slot_tool_start", {"slot": slot, "tool_call": evt_data})
                elif evt_name == "tool_result":
                    _emit_compare("slot_tool_result", {"slot": slot, "tool_call": evt_data})
                elif evt_name == "error":
                    raise RuntimeError(str(evt_data.get("message") or "Model error"))

            assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
            assistant_msg["finished_at"] = _now_iso()
            assistant_msg.pop("in_progress", None)
            assistant_msg.pop("status_text", None)
            if cancel_ev.is_set():
                assistant_msg["stopped"] = True
            _finalize_open_tools(assistant_msg)

            diff_summary = None
            if mode == "sandbox":
                try:
                    diff_summary = _arena_compute_diff(arena_root / "_baseline", arena_root / slot, include_patch=False)
                except Exception:
                    diff_summary = None

            _emit_compare("slot_done", {
                "slot": slot,
                "assistant": assistant_msg,
                "elapsed_ms": assistant_msg["elapsed_ms"],
                "stopped": cancel_ev.is_set(),
                "diff": diff_summary,
            })
            _record_telemetry_event(
                event_id=f"arena:{compare_id}:{slot}:{assistant_msg['id']}",
                project_name=proj["name"],
                model=mdl,
                provider=_provider_for_model(mdl),
                source="arena",
                user_msg=user_msg,
                assistant_msg=assistant_msg,
                elapsed_ms=int(assistant_msg.get("elapsed_ms") or 0),
                retries=int(assistant_msg.get("retries") or 0),
                error=False,
                stopped=bool(cancel_ev.is_set()),
            )
        except Exception as exc:
            assistant_msg["elapsed_ms"] = int((time.time() - started) * 1000)
            assistant_msg["finished_at"] = _now_iso()
            assistant_msg["error"] = str(exc)
            assistant_msg.pop("in_progress", None)
            assistant_msg.pop("status_text", None)
            _finalize_open_tools(assistant_msg)
            _emit_compare("slot_error", {
                "slot": slot,
                "message": str(exc),
                "elapsed_ms": assistant_msg["elapsed_ms"],
            })
            _record_telemetry_event(
                event_id=f"arena:{compare_id}:{slot}:{assistant_msg['id']}",
                project_name=proj["name"],
                model=mdl,
                provider=_provider_for_model(mdl),
                source="arena",
                user_msg=user_msg,
                assistant_msg=assistant_msg,
                elapsed_ms=int(assistant_msg.get("elapsed_ms") or 0),
                retries=int(assistant_msg.get("retries") or 0),
                error=True,
                stopped=False,
            )

    def _arena_coordinator() -> None:
        _emit_compare("compare_meta", {
            "run_id": run_id,
            "compare_id": compare_id,
            "mode": mode,
            "model_a": model_a,
            "model_b": model_b,
            "effort": effort,
        })
        t_a = threading.Thread(target=_run_slot, args=("a", model_a), daemon=True, name=f"arena-a-{run_id}")
        t_b = threading.Thread(target=_run_slot, args=("b", model_b), daemon=True, name=f"arena-b-{run_id}")
        t_a.start()
        t_b.start()
        join_deadline = time.monotonic() + 600.0
        for th in (t_a, t_b):
            while th.is_alive():
                remaining = join_deadline - time.monotonic()
                if remaining <= 0:
                    cancel_ev = compare_run_state.get("cancel_event")
                    if cancel_ev is not None and hasattr(cancel_ev, "set"):
                        cancel_ev.set()
                    break
                th.join(timeout=min(0.5, remaining))
        _emit_compare("compare_done", {"run_id": run_id, "compare_id": compare_id})
        with cond:
            compare_run_state["done"] = True
            cond.notify_all()
        with _ACTIVE_RUNS_LOCK:
            _ACTIVE_COMPARE_RUNS.pop(run_id, None)

    threading.Thread(target=_arena_coordinator, daemon=True, name=f"arena-coord-{run_id}").start()

    return Response(
        stream_with_context(_subscribe_run(compare_run_state)),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@chat_bp.route("/api/chat/compare/stop", methods=["POST"])
def api_chat_compare_stop():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "").strip()
    slot = str(data.get("slot") or "").strip().lower()
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_COMPARE_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Compare run not active"}), 404
        cancels = st.get("cancels") or {}
        if slot in ("a", "b") and slot in cancels:
            cancels[slot].set()
        else:
            for ev in cancels.values():
                ev.set()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/compare/winner", methods=["POST"])
def api_chat_compare_winner():
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "").strip()
    compare_id = str(data.get("compare_id") or "").strip()
    round_key = str(data.get("round_key") or compare_id or "").strip()
    model_a = str(data.get("model_a") or "").strip()
    model_b = str(data.get("model_b") or "").strip()
    winner_slot = str(data.get("winner_slot") or "").strip().lower()
    if winner_slot not in ("a", "b", ""):
        return jsonify({"error": "Invalid winner slot"}), 400
    proj = _find_project(proj_name) if proj_name else None
    canonical_proj = proj["name"] if proj else proj_name
    return jsonify(_record_arena_winner(
        round_key=round_key,
        project_name=canonical_proj,
        model_a=model_a,
        model_b=model_b,
        winner_slot=winner_slot,
    ))


@chat_bp.route("/api/chat/compare/<compare_id>/diff", methods=["GET"])
def api_chat_compare_diff(compare_id: str):
    proj_name = str(request.args.get("project") or "")
    slot = str(request.args.get("slot") or "a").strip().lower()
    wanted_file = str(request.args.get("file") or "")
    if slot not in ("a", "b"):
        return jsonify({"error": "Invalid slot"}), 400
    proj = _find_project(proj_name)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    arena_root = _arena_root(proj["name"], compare_id)
    if not arena_root or not (arena_root / "_baseline").is_dir() or not (arena_root / slot).is_dir():
        return jsonify({"error": "Compare sandbox not found"}), 404
    diff_data = _arena_compute_diff(arena_root / "_baseline", arena_root / slot, include_patch=True, wanted_file=wanted_file)
    return jsonify({"compare_id": compare_id, "slot": slot, **diff_data})


@chat_bp.route("/api/chat/compare/<compare_id>/apply", methods=["POST"])
def api_chat_compare_apply(compare_id: str):
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "")
    slot = str(data.get("slot") or "").strip().lower()
    if slot not in ("a", "b"):
        return jsonify({"error": "Invalid slot"}), 400
    proj = _find_project(proj_name)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    arena_root = _arena_root(proj["name"], compare_id)
    if not arena_root or not (arena_root / "_baseline").is_dir() or not (arena_root / slot).is_dir():
        return jsonify({"error": "Compare sandbox not found"}), 404

    baseline_dir = arena_root / "_baseline"
    slot_dir = arena_root / slot
    pre_apply_dir = arena_root / "_pre_apply"
    ws_root = Path(proj["path"]).resolve()

    diff_data = _arena_compute_diff(baseline_dir, slot_dir, include_patch=False)
    changes = diff_data.get("files") or []
    if not changes:
        return jsonify({"ok": True, "applied": 0, "removed": 0, "files": []})

    if pre_apply_dir.exists():
        shutil.rmtree(pre_apply_dir, ignore_errors=True)
    pre_apply_dir.mkdir(parents=True, exist_ok=True)
    added_paths: List[str] = []
    backed_up_paths: List[str] = []
    applied_files: List[str] = []
    removed_files: List[str] = []

    for item in changes:
        rel = str(item.get("path") or "").replace("\\", "/")
        status = str(item.get("status") or "modified")
        ws_file = (ws_root / rel).resolve()
        try:
            ws_file.relative_to(ws_root)
        except ValueError:
            continue

        if ws_file.is_file():
            bak_target = pre_apply_dir / "files" / rel
            bak_target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ws_file, bak_target)
            backed_up_paths.append(rel)
        else:
            added_paths.append(rel)

        if status == "deleted":
            if ws_file.is_file():
                ws_file.unlink()
                removed_files.append(rel)
        else:
            src_file = slot_dir / rel
            if src_file.is_file():
                ws_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, ws_file)
                applied_files.append(rel)
        with _CP_LOCK:
            _CP_STAT_CACHE.pop(str(ws_file), None)

    _atomic_write_json(
        pre_apply_dir / "_manifest.json",
        {"slot": slot, "backed_up": backed_up_paths, "added": added_paths},
        compact=True,
    )
    return jsonify({
        "ok": True,
        "slot": slot,
        "applied": len(applied_files),
        "removed": len(removed_files),
        "files": applied_files + removed_files,
        "can_undo": True,
    })


@chat_bp.route("/api/chat/compare/<compare_id>/undo-apply", methods=["POST"])
def api_chat_compare_undo_apply(compare_id: str):
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "")
    proj = _find_project(proj_name)
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    arena_root = _arena_root(proj["name"], compare_id)
    if not arena_root:
        return jsonify({"error": "Compare sandbox not found"}), 404
    pre_apply_dir = arena_root / "_pre_apply"
    manifest = _read_json(pre_apply_dir / "_manifest.json")
    if not isinstance(manifest, dict):
        return jsonify({"error": "No applied compare changes to undo."}), 404

    ws_root = Path(proj["path"]).resolve()
    restored = 0
    removed = 0
    for rel in manifest.get("backed_up") or []:
        src = pre_apply_dir / "files" / rel
        dst = (ws_root / rel).resolve()
        try:
            dst.relative_to(ws_root)
        except ValueError:
            continue
        if src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            restored += 1
        with _CP_LOCK:
            _CP_STAT_CACHE.pop(str(dst), None)

    for rel in manifest.get("added") or []:
        dst = (ws_root / rel).resolve()
        try:
            dst.relative_to(ws_root)
        except ValueError:
            continue
        if dst.is_file():
            dst.unlink()
            removed += 1
        with _CP_LOCK:
            _CP_STAT_CACHE.pop(str(dst), None)

    shutil.rmtree(pre_apply_dir, ignore_errors=True)
    return jsonify({"ok": True, "restored": restored, "removed": removed})


@chat_bp.route("/api/chat/compare/<compare_id>/cleanup", methods=["POST"])
def api_chat_compare_cleanup(compare_id: str):
    data = request.get_json(silent=True) or {}
    proj_name = str(data.get("project") or "")
    proj = _find_project(proj_name)
    with _COMPARE_LOCK:
        _COMPARE_SESSIONS.pop(compare_id, None)
    if proj:
        arena_root = _arena_root(proj["name"], compare_id)
        if arena_root and arena_root.is_dir():
            shutil.rmtree(arena_root, ignore_errors=True)
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Multi-Agent Dialogue (A <-> B) & Game Arena (A vs B)
# ---------------------------------------------------------------------------

_ACTIVE_DIALOGUE_RUNS: Dict[str, Dict[str, Any]] = {}
_ACTIVE_GAME_RUNS: Dict[str, Dict[str, Any]] = {}


def _extract_json_object(raw_text: str) -> Optional[Dict[str, Any]]:
    """Extract the first valid JSON object from raw LLM output (plain or fenced)."""
    text = str(raw_text or "").strip()
    if not text:
        return None
    # Direct parse first
    if text.startswith("{") and text.endswith("}"):
        try:
            obj = json.loads(text)
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
    # Fenced ```json ... ``` blocks
    for m in re.finditer(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE):
        cand = m.group(1).strip()
        try:
            obj = json.loads(cand)
            if isinstance(obj, dict):
                return obj
        except Exception:
            continue
    # Balanced brace scan from the last or first '{'
    starts = [i for i, ch in enumerate(text) if ch == "{"]
    for start in reversed(starts):
        depth = 0
        in_str = False
        esc = False
        for i in range(start, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        try:
                            obj = json.loads(text[start:i + 1])
                            if isinstance(obj, dict):
                                return obj
                        except Exception:
                            break
    return None


def _stream_persona_turn(
    *,
    proj: Dict[str, Any],
    model: str,
    effort: str,
    sys_inst: str,
    user_prompt: str,
    allow_tools: bool = False,
    access_mode: Optional[str] = None,
    codex_account_id: str,
    kiro_account_id: str,
    run_id: str,
    cancel_event: threading.Event,
    cfg: Dict[str, Any],
    shared_state: Optional[Dict[str, Any]] = None,
) -> Generator[Tuple[str, Any], None, str]:
    """Stream one turn from ANY configured provider with custom system persona.

    Yields `(kind, payload)` where kind is `'token'`, `'status'`, `'tool_start'`,
    `'tool_result'`, or `'approval_required'`, and returns full text.
    """
    if access_mode is None:
        effective_mode = "read" if allow_tools else "off"
    else:
        effective_mode = str(access_mode).strip().lower()
        if effective_mode not in ("off", "read", "ask", "full"):
            effective_mode = "read" if allow_tools else "off"
    tools_active = effective_mode in ("read", "ask", "full")
    provider_access = effective_mode if tools_active else "read"

    provider = _provider_for_model(model)
    raw_id = model.split(":", 1)[1].strip() if ":" in model else model
    target_cwd = proj["path"] if (proj.get("path") and os.path.isdir(proj["path"])) else str(BASE_DIR)

    cfg_tools = list(cfg.get("default_enabled_tools") or DEFAULT_CHAT_CONFIG["default_enabled_tools"])
    if effective_mode == "off":
        enabled_tools_for_turn: List[str] = []
    elif effective_mode == "read":
        enabled_tools_for_turn = [
            t for t in cfg_tools
            if t in READ_ONLY_SAFE_TOOLS and t not in MUTATING_OR_EXEC_TOOLS
        ]
    else:
        enabled_tools_for_turn = cfg_tools

    if effective_mode == "off":
        max_loops = 1
    elif effective_mode == "read":
        max_loops = 6
    else:
        max_loops = max(6, min(20, int(cfg.get("max_tool_loops") or 15)))

    dummy_chat: Dict[str, Any] = {
        "id": f"arena_{uuid.uuid4().hex[:10]}",
        "project": proj["name"],
        "model": model,
        "effort": effort,
        "access_mode": provider_access,
        "enabled_tools": enabled_tools_for_turn,
        "codex_thread_id": "",
        "pi_session_id": "",
        "kiro_session_id": "",
        "summary": "",
        "messages": [],
    }
    assistant_msg: Dict[str, Any] = {
        "id": f"m_{uuid.uuid4().hex[:8]}",
        "role": "assistant",
        "content": "",
        "tool_calls": [],
        "segments": [],
    }
    slot_run_state: Dict[str, Any] = shared_state if shared_state is not None else {
        "run_id": f"{run_id}_{uuid.uuid4().hex[:6]}",
        "cancel": cancel_event,
        "approvals": {},
        "allow_all": effective_mode == "full",
        "status_text": "",
    }
    if effective_mode == "full":
        slot_run_state["allow_all"] = True
    noop_cp = lambda force=False: None
    noop_save = lambda _c: None

    def status_event(text: str) -> str:
        return _sse("status", {"text": text})

    gen: Generator[str, None, Any]

    if provider == "gemini":
        gen = _run_gemini_turn(
            proj=proj,
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model=model,
            effort=effort if effort in ("low", "medium", "high", "xhigh", "max") else "medium",
            access_mode=provider_access,
            sys_inst=sys_inst,
            history_messages=[{"role": "user", "content": user_prompt}],
            enabled_tools=enabled_tools_for_turn,
            max_loops=max_loops,
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    elif provider == "ollama":
        gen = _run_ollama_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_id,
            access_mode=provider_access,
            cwd=target_cwd,
            sys_inst=sys_inst,
            history_messages=[{"role": "user", "content": user_prompt}],
            enabled_tools=enabled_tools_for_turn,
            max_tool_loops=max_loops,
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    elif provider == "live":
        gen = _run_live_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_id,
            effort="off" if tools_active else (effort if effort in ("off", "low", "medium", "high") else "off"),
            access_mode=provider_access,
            cwd=target_cwd,
            sys_inst=sys_inst,
            history_messages=[{"role": "user", "content": user_prompt}],
            enabled_tools=enabled_tools_for_turn,
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
            text_only=True,
        )
    elif provider == "codex":
        combined = f"[SYSTEM / CHARACTER INSTRUCTIONS]\n{sys_inst}\n\n[CURRENT INPUT]\n{user_prompt}"
        gen = _run_codex_app_server_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_id,
            effort=effort if effort in ("low", "medium", "high", "xhigh") else "medium",
            access_mode=provider_access,
            cwd=target_cwd,
            user_text=combined,
            attachments=[],
            skill_blocks=[],
            codex_account_id=codex_account_id,
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
            save_chat_fn=noop_save,
        )
    elif provider == "pi":
        pi_sys_inst = sys_inst
        if provider_access == "ask":
            pi_sys_inst += (
                "\n\nAccess mode: Ask approval. The host will ask the user before every Pi tool call; "
                "run a tool only after the host confirms it."
            )
        gen = _run_pi_rpc_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_ref=raw_id,
            effort=effort if effort in ("off", "minimal", "low", "medium", "high", "xhigh", "max") else "medium",
            access_mode=provider_access,
            cwd=target_cwd,
            user_text=user_prompt,
            attachments=[],
            system_instruction=pi_sys_inst,
            auto_continue_truncated=False,
            auto_continue_overload=False,
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
        )
    elif provider == "kiro":
        combined = f"[SYSTEM / CHARACTER INSTRUCTIONS]\n{sys_inst}\n\n[CURRENT INPUT]\n{user_prompt}"
        gen = _run_kiro_acp_turn(
            chat=dummy_chat,
            assistant_msg=assistant_msg,
            model_id=raw_id,
            effort=effort if effort in ("off", "low", "medium", "high", "xhigh", "max") else "medium",
            access_mode=provider_access,
            cwd=target_cwd,
            user_text=combined,
            attachments=[],
            skill_blocks=[],
            run_id=slot_run_state["run_id"],
            run_state=slot_run_state,
            cancel_event=cancel_event,
            checkpoint=noop_cp,
            status_event=status_event,
            save_chat_fn=noop_save,
            kiro_account_id=kiro_account_id,
        )
    else:
        raise RuntimeError(f"Unsupported provider: {provider}")

    for raw_chunk in gen:
        if cancel_event.is_set():
            break
        parsed = _parse_sse_chunk(raw_chunk)
        if not parsed:
            continue
        evt_name, evt_data = parsed
        if evt_name == "token":
            txt = str(evt_data.get("text") or "")
            if txt:
                yield ("token", txt)
        elif evt_name == "status":
            yield ("status", str(evt_data.get("text") or ""))
        elif evt_name == "tool_start":
            yield ("tool_start", evt_data)
        elif evt_name == "tool_result":
            yield ("tool_result", evt_data)
        elif evt_name == "approval_required":
            yield ("approval_required", evt_data)
        elif evt_name == "error":
            raise RuntimeError(str(evt_data.get("message") or "Model error"))

    return str(assistant_msg.get("content") or "").strip()


def _wait_paused_or_cancelled(cancel_event: threading.Event, pause_event: threading.Event, on_pause_emit: Callable[[bool], None]) -> bool:
    """Wait while paused; return True if cancelled."""
    announced = False
    while pause_event.is_set() and not cancel_event.is_set():
        if not announced:
            announced = True
            on_pause_emit(True)
        cancel_event.wait(0.2)
    if announced and not cancel_event.is_set():
        on_pause_emit(False)
    return cancel_event.is_set()


@chat_bp.route("/api/chat/dialogue/stream", methods=["POST"])
def api_chat_dialogue_stream():
    data = request.get_json(silent=True) or {}
    proj = _find_project(str(data.get("project") or ""))
    if not proj:
        return jsonify({"error": "Project not found"}), 404

    topic = str(data.get("topic") or "").strip()
    model_a = str(data.get("model_a") or "").strip()
    model_b = str(data.get("model_b") or "").strip()
    if not model_a or not model_b:
        return jsonify({"error": "Select both Agent A and Agent B models."}), 400

    history_in = data.get("history") if isinstance(data.get("history"), list) else []
    if not topic and not history_in:
        return jsonify({"error": "Enter a topic for the agents to discuss."}), 400

    cfg = _load_chat_config()
    for lbl, mdl in (("Agent A", model_a), ("Agent B", model_b)):
        prov = _provider_for_model(mdl)
        if not cfg["enabled_providers"].get(prov, True):
            return jsonify({"error": f"{lbl} provider ({prov.title()}) is disabled in Chat Providers settings."}), 400

    first_speaker = "b" if str(data.get("first_speaker") or "a").lower() == "b" else "a"
    run_mode = "continuous" if str(data.get("mode") or "turns").lower() == "continuous" else "turns"
    try:
        max_turns = max(1, min(100, int(data.get("max_turns") or 6)))
    except (TypeError, ValueError):
        max_turns = 6
    target_goal = str(data.get("target_goal") or "").strip()[:600]
    persona_a = str(data.get("persona_a") or "").strip()[:2000]
    persona_b = str(data.get("persona_b") or "").strip()[:2000]
    name_a = str(data.get("name_a") or "Agent A").strip()[:40] or "Agent A"
    name_b = str(data.get("name_b") or "Agent B").strip()[:40] or "Agent B"
    effort = str(data.get("effort") or "medium").lower()
    if effort not in ("off", "minimal", "low", "medium", "high", "xhigh", "max"):
        effort = "medium"
    raw_access_mode = str(data.get("access_mode") or "").strip().lower()
    if raw_access_mode in ("off", "read", "ask", "full"):
        access_mode = raw_access_mode
    else:
        access_mode = "read" if bool(data.get("allow_tools", False)) else "off"
    allow_tools = access_mode != "off"
    try:
        delay_ms = max(0, min(8000, int(data.get("delay_ms", 600))))
    except (TypeError, ValueError):
        delay_ms = 600
    codex_account_id = _resolve_active_codex_account_id(str(data.get("codexAccountId") or "").strip() or None)
    kiro_account_id = _resolve_active_kiro_account_id(str(data.get("kiroAccountId") or "").strip() or None)

    transcript: List[Dict[str, str]] = []
    for entry in history_in[-60:]:
        if not isinstance(entry, dict):
            continue
        spk = str(entry.get("speaker") or "").lower()
        txt = str(entry.get("text") or "").strip()
        t_summary = str(entry.get("tools") or "").strip()
        if not t_summary and isinstance(entry.get("tool_calls"), list) and entry["tool_calls"]:
            lines_tc = []
            for tc in entry["tool_calls"][-10:]:
                if not isinstance(tc, dict):
                    continue
                tname = str(tc.get("name") or "tool")
                tstat = str(tc.get("status") or "done")
                targs = json.dumps(tc.get("args") or {}, ensure_ascii=False)
                if len(targs) > 160:
                    targs = targs[:157] + "..."
                lines_tc.append(f"- `{tname}`({targs}) [{tstat}]")
            t_summary = "\n".join(lines_tc)
        if spk in ("a", "b", "mod") and (txt or t_summary):
            item_rec: Dict[str, str] = {
                "speaker": spk,
                "name": str(entry.get("name") or (name_a if spk == "a" else (name_b if spk == "b" else "Moderator"))),
                "text": (txt or "(performed tool actions)")[:6000],
            }
            if t_summary:
                item_rec["tools"] = t_summary[:2500]
            transcript.append(item_rec)

    run_id = f"dlg_{uuid.uuid4().hex[:10]}"
    cond = threading.Condition()
    cancel_ev = threading.Event()
    pause_ev = threading.Event()
    mod_queue: "queue.Queue[str]" = queue.Queue()
    dlg_state: Dict[str, Any] = {
        "run_id": run_id,
        "project": proj["name"],
        "cancel": cancel_ev,
        "pause": pause_ev,
        "mod_queue": mod_queue,
        "approvals": {},
        "allow_all": access_mode == "full",
        "status_text": "",
        "events": [],
        "cond": cond,
        "done": False,
    }
    with _ACTIVE_RUNS_LOCK:
        _ACTIVE_DIALOGUE_RUNS[run_id] = dlg_state

    def _emit(evt: str, payload: Dict[str, Any]) -> None:
        chunk = _sse(evt, payload)
        with cond:
            dlg_state["events"].append(chunk)
            cond.notify_all()

    def _format_transcript(for_speaker: str) -> str:
        if not transcript:
            return f"Topic: {topic}\n\nYou are speaking first. Open the discussion thoughtfully."
        lines = [f"Topic: {topic or '(open discussion)'}", "", "Conversation so far:"]
        for item in transcript[-24:]:
            if item["speaker"] == for_speaker:
                who = f"YOU ({item['name']})"
            elif item["speaker"] == "mod":
                who = "MODERATOR (User)"
            else:
                who = f"PARTNER ({item['name']})"
            t_note = f"\n[Tools used:\n{item['tools']}\n]" if item.get("tools") else ""
            lines.append(f"\n### {who}:{t_note}\n{item['text']}")
        tail = "\n---\nReply directly as yourself to the latest message(s). Stay in character. Do NOT prefix your message with your own name."
        if access_mode in ("full", "ask"):
            tail += (
                f"\nWorkspace root: {proj['path']}\n"
                "You DO have real tool access to this workspace. When the topic/task asks you to inspect, "
                "create, edit files, or run commands, ACTUALLY call your tools to perform the work on disk "
                "instead of only describing code or saying you lack access."
            )
        elif access_mode == "read":
            tail += (
                f"\nWorkspace root: {proj['path']}\n"
                "You DO have read-only tool access to this workspace. Call your read/search/list tools "
                "directly to inspect real files instead of guessing."
            )
        lines.append(tail)
        return "\n".join(lines)

    def _worker() -> None:
        _emit("dialogue_meta", {
            "run_id": run_id,
            "topic": topic,
            "mode": run_mode,
            "max_turns": max_turns,
            "first_speaker": first_speaker,
            "target_goal": target_goal,
            "access_mode": access_mode,
        })
        turn_num = 0
        # Continue naturally from the opposite of last agent message if resuming
        last_agent = next((x["speaker"] for x in reversed(transcript) if x["speaker"] in ("a", "b")), "")
        speaker = ("b" if last_agent == "a" else "a") if last_agent else first_speaker
        target_met = False

        try:
            while not cancel_ev.is_set():
                if run_mode == "turns" and turn_num >= max_turns:
                    break
                if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("dialogue_paused", {"paused": p})):
                    break

                # Drain any moderator interjections before the next agent speaks
                while True:
                    try:
                        mod_text = mod_queue.get_nowait()
                    except queue.Empty:
                        break
                    mod_text = str(mod_text or "").strip()
                    if mod_text:
                        transcript.append({"speaker": "mod", "name": "Moderator", "text": mod_text})
                        _emit("moderator_message", {"text": mod_text})

                turn_num += 1
                is_a = speaker == "a"
                cur_model = model_a if is_a else model_b
                cur_name = name_a if is_a else name_b
                other_name = name_b if is_a else name_a
                cur_persona = persona_a if is_a else persona_b

                sys_parts = [
                    f"You are {cur_name} (using model `{cur_model}`) collaborating in a live multi-agent session with {other_name}.",
                    f"Stay genuinely engaged with {other_name}'s points — agree, challenge, build on ideas, or ask sharp follow-ups.",
                    (
                        "Keep replies concise and direct, and prioritize actually doing the requested work with your tools."
                        if access_mode in ("full", "ask")
                        else "Keep each turn focused and conversational (usually 1–3 concise paragraphs unless the topic demands code/details)."
                    ),
                ]
                if cur_persona:
                    sys_parts.append(f"YOUR CHARACTER & BEHAVIOR:\n{cur_persona}")
                if target_goal:
                    sys_parts.append(
                        f"CONVERSATION TARGET / GOAL: {target_goal}\n"
                        "Once this target has genuinely been reached (or you and your partner agree it is complete), "
                        "put the exact marker `[[TARGET_MET]]` on its own line at the end of your message. "
                        "Do NOT emit `[[TARGET_MET]]` prematurely."
                    )
                if access_mode == "read":
                    sys_parts.append(
                        f"Active project: {proj['name']}\n"
                        f"Workspace root: {proj['path'] or '(no folder set)'}\n"
                        f"OS: {os.name} ({'Windows' if os.name == 'nt' else 'POSIX'})\n"
                        "TOOL ACCESS: READ-ONLY. You have working read/search/list tools in this workspace — "
                        "use them directly to inspect real files. Do NOT attempt to edit files or run destructive commands."
                    )
                elif access_mode == "ask":
                    sys_parts.append(
                        f"Active project: {proj['name']}\n"
                        f"Workspace root: {proj['path'] or '(no folder set)'}\n"
                        f"OS: {os.name} ({'Windows' if os.name == 'nt' else 'POSIX'})\n"
                        "TOOL ACCESS: ASK APPROVAL (read, write, edit, and run commands enabled; mutating/shell actions prompt the user first). "
                        f"Actually invoke your tools to inspect, create, edit files, and run checks directly in the workspace instead of only proposing code. "
                        f"Coordinate clearly with {other_name} so you do not overwrite each other's changes."
                    )
                elif access_mode == "full":
                    sys_parts.append(
                        f"Active project: {proj['name']}\n"
                        f"Workspace root: {proj['path'] or '(no folder set)'}\n"
                        f"OS: {os.name} ({'Windows' if os.name == 'nt' else 'POSIX'})\n"
                        "TOOL ACCESS: FULL ACCESS (read, write, edit, delete, and run shell commands WITHOUT prompting). "
                        f"Actually invoke your tools to inspect, create, edit files, and run/verify commands directly on disk instead of only describing changes or claiming you lack workspace access. "
                        f"Coordinate clearly with {other_name} so you do not overwrite each other's changes unnecessarily."
                    )
                else:
                    sys_parts.append("TOOL ACCESS: OFF. Do not attempt to read, modify, or execute files in the workspace.")
                sys_inst = "\n\n".join(sys_parts)
                prompt = _format_transcript(speaker)

                turn_id = f"dt_{turn_num}_{uuid.uuid4().hex[:6]}"
                started_at = time.time()
                _emit("turn_start", {
                    "turn_id": turn_id,
                    "turn": turn_num,
                    "max_turns": max_turns if run_mode == "turns" else 0,
                    "speaker": speaker,
                    "name": cur_name,
                    "model": cur_model,
                    "provider": _provider_for_model(cur_model),
                })

                collected = ""
                collected_tools: List[Dict[str, Any]] = []
                tool_by_id: Dict[str, Dict[str, Any]] = {}

                def _upsert_tool(tc: Dict[str, Any]) -> Dict[str, Any]:
                    tid = str(tc.get("id") or "")
                    if not tid:
                        return tc
                    if tid in tool_by_id:
                        tool_by_id[tid].update(tc)
                        return tool_by_id[tid]
                    copied = dict(tc)
                    tool_by_id[tid] = copied
                    collected_tools.append(copied)
                    return copied

                try:
                    gen = _stream_persona_turn(
                        proj=proj,
                        model=cur_model,
                        effort=effort,
                        sys_inst=sys_inst,
                        user_prompt=prompt,
                        allow_tools=allow_tools,
                        access_mode=access_mode,
                        codex_account_id=codex_account_id,
                        kiro_account_id=kiro_account_id,
                        run_id=run_id,
                        cancel_event=cancel_ev,
                        cfg=cfg,
                        shared_state=dlg_state,
                    )
                    for kind, payload in gen:
                        if cancel_ev.is_set():
                            break
                        if kind == "token":
                            collected += str(payload)
                            _emit("turn_token", {"turn_id": turn_id, "speaker": speaker, "text": str(payload)})
                        elif kind == "status":
                            _emit("turn_status", {"turn_id": turn_id, "speaker": speaker, "text": str(payload)})
                        elif kind == "tool_start" and isinstance(payload, dict):
                            rec = _upsert_tool(payload)
                            _emit("turn_tool_start", {"turn_id": turn_id, "speaker": speaker, "tool_call": rec})
                        elif kind == "tool_result" and isinstance(payload, dict):
                            rec = _upsert_tool(payload)
                            _emit("turn_tool_result", {"turn_id": turn_id, "speaker": speaker, "tool_call": rec})
                        elif kind == "approval_required" and isinstance(payload, dict):
                            tc_obj = payload.get("tool_call") if isinstance(payload.get("tool_call"), dict) else None
                            if tc_obj:
                                _upsert_tool(tc_obj)
                            _emit("turn_approval_required", {"turn_id": turn_id, "speaker": speaker, **payload})
                except Exception as exc:
                    elapsed_ms = int((time.time() - started_at) * 1000)
                    _emit("turn_error", {"turn_id": turn_id, "speaker": speaker, "message": str(exc), "elapsed_ms": elapsed_ms, "tool_calls": collected_tools})
                    break

                elapsed_ms = int((time.time() - started_at) * 1000)
                if cancel_ev.is_set() and not collected.strip() and not collected_tools:
                    _emit("turn_done", {"turn_id": turn_id, "speaker": speaker, "text": "", "elapsed_ms": elapsed_ms, "stopped": True, "target_met": False, "tool_calls": []})
                    break

                hit_target = bool(target_goal and "[[TARGET_MET]]" in collected)
                clean_text = collected.replace("[[TARGET_MET]]", "").strip()
                tool_summary = ""
                if collected_tools:
                    lines_tc = []
                    for tc in collected_tools[-10:]:
                        tname = str(tc.get("name") or "tool")
                        tstat = str(tc.get("status") or "done")
                        targs = json.dumps(tc.get("args") or {}, ensure_ascii=False)
                        if len(targs) > 160:
                            targs = targs[:157] + "..."
                        lines_tc.append(f"- `{tname}`({targs}) [{tstat}]")
                    tool_summary = "\n".join(lines_tc)
                if clean_text or tool_summary:
                    entry_rec: Dict[str, str] = {"speaker": speaker, "name": cur_name, "text": clean_text or "(performed tool actions)"}
                    if tool_summary:
                        entry_rec["tools"] = tool_summary
                    transcript.append(entry_rec)
                _incident_logger.info(
                    "dialogue_turn_done run_id=%s speaker=%s model=%s access_mode=%s tools=%d elapsed_ms=%d",
                    run_id, speaker, cur_model, access_mode, len(collected_tools), elapsed_ms,
                )
                _emit("turn_done", {
                    "turn_id": turn_id,
                    "speaker": speaker,
                    "text": clean_text,
                    "elapsed_ms": elapsed_ms,
                    "stopped": cancel_ev.is_set(),
                    "target_met": hit_target,
                    "tool_calls": collected_tools,
                })
                if hit_target:
                    target_met = True
                    break

                speaker = "b" if speaker == "a" else "a"
                if delay_ms > 0 and not cancel_ev.is_set() and (run_mode == "continuous" or turn_num < max_turns):
                    cancel_ev.wait(delay_ms / 1000.0)
        finally:
            reason = "target_met" if target_met else ("stopped" if cancel_ev.is_set() else "completed")
            _emit("dialogue_done", {"run_id": run_id, "turns": turn_num, "reason": reason, "target_met": target_met})
            with cond:
                dlg_state["done"] = True
                cond.notify_all()
            with _ACTIVE_RUNS_LOCK:
                _ACTIVE_DIALOGUE_RUNS.pop(run_id, None)

    threading.Thread(target=_worker, daemon=True, name=f"dialogue-{run_id}").start()
    return Response(
        stream_with_context(_subscribe_run(dlg_state)),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@chat_bp.route("/api/chat/dialogue/stop", methods=["POST"])
def api_chat_dialogue_stop():
    run_id = str((request.get_json(silent=True) or {}).get("run_id") or "")
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_DIALOGUE_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Dialogue not active"}), 404
        st["cancel"].set()
        st["pause"].clear()
        for pending in (st.get("approvals") or {}).values():
            pending["decision"] = "deny"
            pending["event"].set()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/dialogue/pause", methods=["POST"])
def api_chat_dialogue_pause():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    paused = bool(data.get("paused", True))
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_DIALOGUE_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Dialogue not active"}), 404
        if paused:
            st["pause"].set()
        else:
            st["pause"].clear()
    return jsonify({"ok": True, "paused": paused})


@chat_bp.route("/api/chat/dialogue/inject", methods=["POST"])
def api_chat_dialogue_inject():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    text = str(data.get("text") or "").strip()[:4000]
    if not text:
        return jsonify({"error": "Message is empty"}), 400
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_DIALOGUE_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Dialogue not active"}), 404
        st["mod_queue"].put(text)
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/dialogue/save", methods=["POST"])
def api_chat_dialogue_save():
    data = request.get_json(silent=True) or {}
    proj = _find_project(str(data.get("project") or ""))
    if not proj:
        return jsonify({"error": "Project not found"}), 404
    topic = str(data.get("topic") or "Agent Discussion").strip()[:90]
    model_a = str(data.get("model_a") or "")
    model_b = str(data.get("model_b") or "")
    name_a = str(data.get("name_a") or "Agent A")
    name_b = str(data.get("name_b") or "Agent B")
    entries = data.get("messages") if isinstance(data.get("messages"), list) else []
    if not entries:
        return jsonify({"error": "No transcript to save."}), 400

    chat = _create_chat(proj["name"], model=model_a or None, title=f"A↔B: {topic}"[:110])
    header_parts = [f"**Topic:** {topic}", f"**Agent A:** {name_a} (`{model_a}`)", f"**Agent B:** {name_b} (`{model_b}`)"]
    chat["messages"].append({
        "id": f"m_{uuid.uuid4().hex[:8]}",
        "role": "user",
        "content": "\n".join(header_parts),
        "attachments": [],
        "skills": [],
        "created_at": _now_iso(),
    })
    for m in entries:
        if not isinstance(m, dict) or not str(m.get("text") or "").strip():
            continue
        spk = str(m.get("speaker") or "a")
        who = str(m.get("name") or (name_a if spk == "a" else (name_b if spk == "b" else "Moderator")))
        mdl = model_a if spk == "a" else (model_b if spk == "b" else "")
        if spk == "mod":
            chat["messages"].append({
                "id": f"m_{uuid.uuid4().hex[:8]}",
                "role": "user",
                "content": f"[Moderator]: {str(m['text']).strip()}",
                "attachments": [],
                "skills": [],
                "created_at": _now_iso(),
            })
        else:
            saved_tcs = [tc for tc in (m.get("tool_calls") or []) if isinstance(tc, dict)]
            chat["messages"].append({
                "id": f"m_{uuid.uuid4().hex[:8]}",
                "role": "assistant",
                "content": f"**{who}:**\n\n{str(m['text']).strip()}",
                "tool_calls": saved_tcs,
                "segments": [],
                "model": mdl,
                "provider": _provider_for_model(mdl) if mdl else "gemini",
                "created_at": _now_iso(),
                "elapsed_ms": int(m.get("elapsed_ms") or 0),
            })
    _save_chat(chat, persist_index=True)
    return jsonify({"ok": True, "chat": chat})


# ---------------------------------------------------------------------------
# Game Arena Engines (Tic-Tac-Toe, Connect 4, Gomoku 9x9, RPS, Custom)
# ---------------------------------------------------------------------------

def _ttt_new() -> Dict[str, Any]:
    return {"game": "tictactoe", "board": [""] * 9, "winner": "", "win_line": [], "draw": False, "last_move": -1}


def _ttt_legal(st: Dict[str, Any]) -> List[str]:
    labels = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"]
    return [labels[i] for i, v in enumerate(st["board"]) if not v]


def _ttt_parse_move(raw_move: str) -> Optional[int]:
    s = str(raw_move or "").strip().upper().replace(" ", "")
    labels = {"A1": 0, "A2": 1, "A3": 2, "B1": 3, "B2": 4, "B3": 5, "C1": 6, "C2": 7, "C3": 8}
    if s in labels:
        return labels[s]
    if len(s) == 2 and s[0] in "123" and s[1] in "ABC":
        return labels.get(s[1] + s[0])
    if s.isdigit() and 1 <= int(s) <= 9:
        return int(s) - 1
    m = re.match(r"^\(?([0-2])[,:\s]([0-2])\)?$", s)
    if m:
        return int(m.group(1)) * 3 + int(m.group(2))
    return None


def _ttt_render_text(st: Dict[str, Any]) -> str:
    b = [v or "." for v in st["board"]]
    return (
        "    1   2   3\n"
        f"A   {b[0]} | {b[1]} | {b[2]}\n"
        "   ---+---+---\n"
        f"B   {b[3]} | {b[4]} | {b[5]}\n"
        "   ---+---+---\n"
        f"C   {b[6]} | {b[7]} | {b[8]}"
    )


def _ttt_apply(st: Dict[str, Any], player: str, raw_move: str) -> Tuple[bool, str, str]:
    idx = _ttt_parse_move(raw_move)
    labels = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"]
    if idx is None:
        return False, f"Invalid move '{raw_move}'. Use one of: {', '.join(_ttt_legal(st))}", ""
    if st["board"][idx]:
        return False, f"Cell {labels[idx]} is already occupied. Legal: {', '.join(_ttt_legal(st))}", ""
    mark = "X" if player == "a" else "O"
    st["board"][idx] = mark
    st["last_move"] = idx
    wins = [(0, 1, 2), (3, 4, 5), (6, 7, 8), (0, 3, 6), (1, 4, 7), (2, 5, 8), (0, 4, 8), (2, 4, 6)]
    for i, j, k in wins:
        if st["board"][i] == mark and st["board"][j] == mark and st["board"][k] == mark:
            st["winner"] = player
            st["win_line"] = [i, j, k]
            break
    if not st["winner"] and all(st["board"]):
        st["draw"] = True
    return True, "", labels[idx]


def _c4_new() -> Dict[str, Any]:
    return {"game": "connect4", "rows": 6, "cols": 7, "board": [[""] * 7 for _ in range(6)], "winner": "", "win_line": [], "draw": False, "last_move": None}


def _c4_legal(st: Dict[str, Any]) -> List[str]:
    return [str(c + 1) for c in range(7) if not st["board"][0][c]]


def _c4_render_text(st: Dict[str, Any]) -> str:
    lines = ["  1 2 3 4 5 6 7"]
    for r in st["board"]:
        lines.append("  " + " ".join(c or "." for c in r))
    return "\n".join(lines)


def _c4_apply(st: Dict[str, Any], player: str, raw_move: str) -> Tuple[bool, str, str]:
    m = re.search(r"([1-7])", str(raw_move or ""))
    if not m:
        return False, f"Invalid column '{raw_move}'. Pick one of: {', '.join(_c4_legal(st))}", ""
    col = int(m.group(1)) - 1
    if st["board"][0][col]:
        return False, f"Column {col + 1} is full. Legal: {', '.join(_c4_legal(st))}", ""
    mark = "X" if player == "a" else "O"
    row_placed = -1
    for r in range(5, -1, -1):
        if not st["board"][r][col]:
            st["board"][r][col] = mark
            row_placed = r
            break
    st["last_move"] = [row_placed, col]
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        line = [(row_placed, col)]
        for sign in (1, -1):
            rr, cc = row_placed + dr * sign, col + dc * sign
            while 0 <= rr < 6 and 0 <= cc < 7 and st["board"][rr][cc] == mark:
                line.append((rr, cc))
                rr += dr * sign
                cc += dc * sign
        if len(line) >= 4:
            st["winner"] = player
            st["win_line"] = [[r, c] for r, c in line]
            break
    if not st["winner"] and all(st["board"][0][c] for c in range(7)):
        st["draw"] = True
    return True, "", f"Col {col + 1}"


def _gomoku_new(size: int = 9) -> Dict[str, Any]:
    return {"game": "gomoku", "size": size, "board": [[""] * size for _ in range(size)], "winner": "", "win_line": [], "draw": False, "last_move": None}


def _gomoku_render_text(st: Dict[str, Any]) -> str:
    n = st["size"]
    cols = " ".join(str(i + 1) for i in range(n))
    lines = ["    " + cols]
    for r in range(n):
        label = chr(ord("A") + r)
        lines.append(f"  {label} " + " ".join(c or "." for c in st["board"][r]))
    return "\n".join(lines)


def _gomoku_apply(st: Dict[str, Any], player: str, raw_move: str) -> Tuple[bool, str, str]:
    n = st["size"]
    s = str(raw_move or "").strip().upper().replace(" ", "")
    m = re.match(r"^([A-I])(\d)$", s)
    if m:
        r = ord(m.group(1)) - ord("A")
        c = int(m.group(2)) - 1
    else:
        m2 = re.match(r"^(\d)[,:\s]([A-I])$", s)
        if not m2:
            return False, "Invalid move. Use format like E5 (row A-I, col 1-9).", ""
        r = ord(m2.group(2)) - ord("A")
        c = int(m2.group(1)) - 1
    if not (0 <= r < n and 0 <= c < n):
        return False, "Move out of bounds (A1–I9).", ""
    if st["board"][r][c]:
        return False, f"Cell {chr(ord('A') + r)}{c + 1} is occupied.", ""
    mark = "X" if player == "a" else "O"
    st["board"][r][c] = mark
    st["last_move"] = [r, c]
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        line = [(r, c)]
        for sign in (1, -1):
            rr, cc = r + dr * sign, c + dc * sign
            while 0 <= rr < n and 0 <= cc < n and st["board"][rr][cc] == mark:
                line.append((rr, cc))
                rr += dr * sign
                cc += dc * sign
        if len(line) >= 5:
            st["winner"] = player
            st["win_line"] = [[x, y] for x, y in line]
            break
    if not st["winner"] and all(st["board"][rr][cc] for rr in range(n) for cc in range(n)):
        st["draw"] = True
    return True, "", f"{chr(ord('A') + r)}{c + 1}"


def _rps_normalize(raw_move: str) -> Optional[str]:
    low = str(raw_move or "").strip().lower()
    if "rock" in low or low == "r":
        return "rock"
    if "paper" in low or low == "p":
        return "paper"
    if "scissor" in low or low == "s":
        return "scissors"
    return None


# ── Zero-dependency Chess Engine for Game Arena ─────────────────────────────
_CHESS_START_ROWS = [
    list("rnbqkbnr"),
    list("pppppppp"),
    list("........"),
    list("........"),
    list("........"),
    list("........"),
    list("PPPPPPPP"),
    list("RNBQKBNR"),
]
_CHESS_FILES = "abcdefgh"
_CHESS_PIECE_VAL = {"p": 1, "n": 3, "b": 3, "r": 5, "q": 9, "k": 0}


def _chess_is_white(p: str) -> bool:
    return p != "." and p.isupper()


def _chess_color(p: str) -> str:
    if p == ".":
        return ""
    return "w" if p.isupper() else "b"


def _chess_sq_name(r: int, c: int) -> str:
    return f"{_CHESS_FILES[c]}{8 - r}"


def _chess_parse_sq(s: str) -> Optional[Tuple[int, int]]:
    if len(s) != 2:
        return None
    f = _CHESS_FILES.find(s[0].lower())
    if f < 0 or s[1] not in "12345678":
        return None
    return 8 - int(s[1]), f


def _chess_board_fen_part(board: List[List[str]]) -> str:
    parts = []
    for r in range(8):
        empty = 0
        row_s = []
        for c in range(8):
            p = board[r][c]
            if p == ".":
                empty += 1
            else:
                if empty:
                    row_s.append(str(empty))
                    empty = 0
                row_s.append(p)
        if empty:
            row_s.append(str(empty))
        parts.append("".join(row_s))
    return "/".join(parts)


def _chess_fen(st: Dict[str, Any]) -> str:
    ep = _chess_sq_name(*st["ep"]) if st.get("ep") else "-"
    cast = st.get("castling") or "-"
    return f"{_chess_board_fen_part(st['board'])} {st['turn']} {cast} {ep} {st['halfmove']} {st['fullmove']}"


def _chess_pos_key(st: Dict[str, Any]) -> str:
    ep = _chess_sq_name(*st["ep"]) if st.get("ep") else "-"
    return f"{_chess_board_fen_part(st['board'])} {st['turn']} {st.get('castling') or '-'} {ep}"


def _chess_find_king(board: List[List[str]], side: str) -> Optional[Tuple[int, int]]:
    target = "K" if side == "w" else "k"
    for r in range(8):
        for c in range(8):
            if board[r][c] == target:
                return (r, c)
    return None


def _chess_is_attacked(board: List[List[str]], r: int, c: int, by_side: str) -> bool:
    # Pawn attacks
    if by_side == "w":
        for dc in (-1, 1):
            rr, cc = r + 1, c + dc
            if 0 <= rr < 8 and 0 <= cc < 8 and board[rr][cc] == "P":
                return True
    else:
        for dc in (-1, 1):
            rr, cc = r - 1, c + dc
            if 0 <= rr < 8 and 0 <= cc < 8 and board[rr][cc] == "p":
                return True
    # Knight attacks
    kn = "N" if by_side == "w" else "n"
    for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
        rr, cc = r + dr, c + dc
        if 0 <= rr < 8 and 0 <= cc < 8 and board[rr][cc] == kn:
            return True
    # King attacks
    kg = "K" if by_side == "w" else "k"
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            rr, cc = r + dr, c + dc
            if 0 <= rr < 8 and 0 <= cc < 8 and board[rr][cc] == kg:
                return True
    # Bishop/Queen diagonals
    diag = ("B", "Q") if by_side == "w" else ("b", "q")
    for dr, dc in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
        rr, cc = r + dr, c + dc
        while 0 <= rr < 8 and 0 <= cc < 8:
            p = board[rr][cc]
            if p != ".":
                if p in diag:
                    return True
                break
            rr += dr
            cc += dc
    # Rook/Queen orthogonals
    orth = ("R", "Q") if by_side == "w" else ("r", "q")
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        rr, cc = r + dr, c + dc
        while 0 <= rr < 8 and 0 <= cc < 8:
            p = board[rr][cc]
            if p != ".":
                if p in orth:
                    return True
                break
            rr += dr
            cc += dc
    return False


def _chess_in_check(board: List[List[str]], side: str) -> bool:
    kp = _chess_find_king(board, side)
    if not kp:
        return False
    opp = "b" if side == "w" else "w"
    return _chess_is_attacked(board, kp[0], kp[1], opp)


def _chess_apply_raw(board: List[List[str]], mv: Tuple[int, int, int, int, str], ep: Optional[Tuple[int, int]]) -> Tuple[List[List[str]], str]:
    r1, c1, r2, c2, promo = mv
    nb = [row[:] for row in board]
    p = nb[r1][c1]
    captured = nb[r2][c2]
    nb[r1][c1] = "."
    # En passant capture
    if p.lower() == "p" and ep and (r2, c2) == ep and captured == ".":
        cap_r = r1
        captured = nb[cap_r][c2]
        nb[cap_r][c2] = "."
    # Castling rook shift
    if p.lower() == "k" and abs(c2 - c1) == 2:
        if c2 == 6:
            nb[r1][5] = nb[r1][7]
            nb[r1][7] = "."
        elif c2 == 2:
            nb[r1][3] = nb[r1][0]
            nb[r1][0] = "."
    # Promotion
    if promo:
        p = promo.upper() if p.isupper() else promo.lower()
    nb[r2][c2] = p
    return nb, captured


def _chess_legal_moves(st: Dict[str, Any]) -> List[Tuple[int, int, int, int, str]]:
    board = st["board"]
    side = st["turn"]
    opp = "b" if side == "w" else "w"
    ep = st.get("ep")
    castling = st.get("castling") or ""
    pseudo: List[Tuple[int, int, int, int, str]] = []

    for r in range(8):
        for c in range(8):
            p = board[r][c]
            if _chess_color(p) != side:
                continue
            pt = p.lower()
            if pt == "p":
                dr = -1 if side == "w" else 1
                start_r = 6 if side == "w" else 1
                promo_r = 0 if side == "w" else 7
                nr = r + dr
                if 0 <= nr < 8:
                    # Single push
                    if board[nr][c] == ".":
                        if nr == promo_r:
                            for pr in ("q", "r", "b", "n"):
                                pseudo.append((r, c, nr, c, pr))
                        else:
                            pseudo.append((r, c, nr, c, ""))
                            # Double push
                            if r == start_r and board[r + 2 * dr][c] == ".":
                                pseudo.append((r, c, r + 2 * dr, c, ""))
                    # Captures & en passant
                    for dc in (-1, 1):
                        nc = c + dc
                        if 0 <= nc < 8:
                            target = board[nr][nc]
                            if (target != "." and _chess_color(target) == opp) or (ep and (nr, nc) == ep):
                                if nr == promo_r:
                                    for pr in ("q", "r", "b", "n"):
                                        pseudo.append((r, c, nr, nc, pr))
                                else:
                                    pseudo.append((r, c, nr, nc, ""))
            elif pt == "n":
                for dr, dc in ((-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)):
                    rr, cc = r + dr, c + dc
                    if 0 <= rr < 8 and 0 <= cc < 8 and _chess_color(board[rr][cc]) != side:
                        pseudo.append((r, c, rr, cc, ""))
            elif pt in ("b", "r", "q"):
                dirs = []
                if pt in ("b", "q"):
                    dirs.extend(((-1, -1), (-1, 1), (1, -1), (1, 1)))
                if pt in ("r", "q"):
                    dirs.extend(((-1, 0), (1, 0), (0, -1), (0, 1)))
                for dr, dc in dirs:
                    rr, cc = r + dr, c + dc
                    while 0 <= rr < 8 and 0 <= cc < 8:
                        t = board[rr][cc]
                        if t == ".":
                            pseudo.append((r, c, rr, cc, ""))
                        else:
                            if _chess_color(t) == opp:
                                pseudo.append((r, c, rr, cc, ""))
                            break
                        rr += dr
                        cc += dc
            elif pt == "k":
                for dr in (-1, 0, 1):
                    for dc in (-1, 0, 1):
                        if dr == 0 and dc == 0:
                            continue
                        rr, cc = r + dr, c + dc
                        if 0 <= rr < 8 and 0 <= cc < 8 and _chess_color(board[rr][cc]) != side:
                            pseudo.append((r, c, rr, cc, ""))
                # Castling
                home_r = 7 if side == "w" else 0
                if r == home_r and c == 4 and not _chess_is_attacked(board, home_r, 4, opp):
                    k_flag = "K" if side == "w" else "k"
                    q_flag = "Q" if side == "w" else "q"
                    if k_flag in castling and board[home_r][5] == "." and board[home_r][6] == "." and board[home_r][7].lower() == "r":
                        if not _chess_is_attacked(board, home_r, 5, opp) and not _chess_is_attacked(board, home_r, 6, opp):
                            pseudo.append((home_r, 4, home_r, 6, ""))
                    if q_flag in castling and board[home_r][3] == "." and board[home_r][2] == "." and board[home_r][1] == "." and board[home_r][0].lower() == "r":
                        if not _chess_is_attacked(board, home_r, 3, opp) and not _chess_is_attacked(board, home_r, 2, opp):
                            pseudo.append((home_r, 4, home_r, 2, ""))

    legal: List[Tuple[int, int, int, int, str]] = []
    for mv in pseudo:
        nb, _ = _chess_apply_raw(board, mv, ep)
        if not _chess_in_check(nb, side):
            legal.append(mv)
    return legal


def _chess_mv_uci(mv: Tuple[int, int, int, int, str]) -> str:
    r1, c1, r2, c2, promo = mv
    return f"{_chess_sq_name(r1, c1)}{_chess_sq_name(r2, c2)}{promo}"


def _chess_mv_san(st: Dict[str, Any], mv: Tuple[int, int, int, int, str], legal: List[Tuple[int, int, int, int, str]]) -> str:
    r1, c1, r2, c2, promo = mv
    board = st["board"]
    p = board[r1][c1]
    pt = p.lower()
    if pt == "k" and abs(c2 - c1) == 2:
        san = "O-O" if c2 == 6 else "O-O-O"
    else:
        is_cap = board[r2][c2] != "." or (pt == "p" and st.get("ep") == (r2, c2))
        if pt == "p":
            san = f"{_CHESS_FILES[c1]}x{_chess_sq_name(r2, c2)}" if is_cap else _chess_sq_name(r2, c2)
        else:
            disambig = ""
            others = [m for m in legal if m != mv and m[2] == r2 and m[3] == c2 and board[m[0]][m[1]] == p]
            if others:
                same_file = any(m[1] == c1 for m in others)
                same_rank = any(m[0] == r1 for m in others)
                if not same_file:
                    disambig = _CHESS_FILES[c1]
                elif not same_rank:
                    disambig = str(8 - r1)
                else:
                    disambig = _chess_sq_name(r1, c1)
            san = f"{pt.upper()}{disambig}{'x' if is_cap else ''}{_chess_sq_name(r2, c2)}"
        if promo:
            san += f"={promo.upper()}"
    # Check / mate suffix
    nb, _ = _chess_apply_raw(board, mv, st.get("ep"))
    opp = "b" if st["turn"] == "w" else "w"
    if _chess_in_check(nb, opp):
        tmp = dict(st, board=nb, turn=opp, ep=None)
        if not _chess_legal_moves(tmp):
            san += "#"
        else:
            san += "+"
    return san


def _chess_insufficient_material(board: List[List[str]]) -> bool:
    pieces: List[Tuple[str, int, int]] = []
    for r in range(8):
        for c in range(8):
            p = board[r][c]
            if p != "." and p.lower() != "k":
                pieces.append((p, r, c))
    if not pieces:
        return True
    if len(pieces) == 1 and pieces[0][0].lower() in ("b", "n"):
        return True
    if len(pieces) == 2 and all(p[0].lower() == "b" for p in pieces):
        return ((pieces[0][1] + pieces[0][2]) % 2) == ((pieces[1][1] + pieces[1][2]) % 2)
    return False


def _chess_material_score(board: List[List[str]]) -> int:
    score = 0
    for r in range(8):
        for c in range(8):
            p = board[r][c]
            if p != ".":
                val = _CHESS_PIECE_VAL.get(p.lower(), 0)
                score += val if p.isupper() else -val
    return score


def _chess_new(first_player: str = "a") -> Dict[str, Any]:
    st: Dict[str, Any] = {
        "game": "chess",
        "board": [row[:] for row in _CHESS_START_ROWS],
        "turn": "w",
        "white_player": first_player,
        "black_player": "b" if first_player == "a" else "a",
        "castling": "KQkq",
        "ep": None,
        "halfmove": 0,
        "fullmove": 1,
        "last_move": None,
        "in_check": False,
        "check_sq": None,
        "captured_w": [],  # black pieces captured by white
        "captured_b": [],  # white pieces captured by black
        "material_diff": 0,
        "positions": {},
        "winner": "",
        "draw": False,
        "draw_reason": "",
    }
    st["positions"][_chess_pos_key(st)] = 1
    st["fen"] = _chess_fen(st)
    return st


def _chess_render_text(st: Dict[str, Any]) -> str:
    lines = ["  a b c d e f g h"]
    for r in range(8):
        lines.append(f"{8 - r} " + " ".join(st["board"][r]) + f" {8 - r}")
    lines.append("  a b c d e f g h")
    lines.append(f"FEN: {st.get('fen') or _chess_fen(st)}")
    if st.get("in_check"):
        lines.append("CHECK!")
    return "\n".join(lines)


def _chess_parse_and_apply(st: Dict[str, Any], player: str, raw_move: str) -> Tuple[bool, str, str]:
    legal = _chess_legal_moves(st)
    if not legal:
        return False, "No legal moves available.", ""

    raw = str(raw_move or "").strip()
    if not raw:
        return False, "Empty move. Use UCI (e.g. e2e4) or SAN (e.g. Nf3).", ""

    cleaned = raw.replace("0", "O").replace("×", "x").replace("–", "-").replace("—", "-").strip()
    cleaned_no_chk = cleaned.rstrip("+#!? ")
    uci_cand = re.sub(r"[\s\-=]+", "", cleaned_no_chk).lower()

    chosen: Optional[Tuple[int, int, int, int, str]] = None
    # 1. Exact UCI match (e.g. e2e4, e7e8q)
    for mv in legal:
        if _chess_mv_uci(mv) == uci_cand:
            chosen = mv
            break
    # 2. UCI without promotion suffix -> default to queen if ambiguous
    if chosen is None and len(uci_cand) == 4:
        matches = [mv for mv in legal if _chess_mv_uci(mv)[:4] == uci_cand]
        if matches:
            chosen = next((m for m in matches if m[4] == "q"), matches[0])
    # 3. Exact SAN match
    if chosen is None:
        san_map = {_chess_mv_san(st, mv, legal).rstrip("+#"): mv for mv in legal}
        if cleaned_no_chk in san_map:
            chosen = san_map[cleaned_no_chk]
        else:
            low_target = cleaned_no_chk.lower()
            for k, mv in san_map.items():
                if k.lower() == low_target:
                    chosen = mv
                    break

    if chosen is None:
        return False, f"Illegal or unrecognized move '{raw}'.", ""

    san_str = _chess_mv_san(st, chosen, legal)
    r1, c1, r2, c2, promo = chosen
    p = st["board"][r1][c1]
    side = st["turn"]
    opp = "b" if side == "w" else "w"
    nb, captured = _chess_apply_raw(st["board"], chosen, st.get("ep"))

    # Update castling rights
    cast = set(st.get("castling") or "")
    if p == "K":
        cast.discard("K")
        cast.discard("Q")
    elif p == "k":
        cast.discard("k")
        cast.discard("q")
    for sq_r, sq_c, flag in ((7, 7, "K"), (7, 0, "Q"), (0, 7, "k"), (0, 0, "q")):
        if (r1, c1) == (sq_r, sq_c) or (r2, c2) == (sq_r, sq_c):
            cast.discard(flag)
    st["castling"] = "".join(ch for ch in "KQkq" if ch in cast)

    # Update en passant target
    if p.lower() == "p" and abs(r2 - r1) == 2:
        st["ep"] = ((r1 + r2) // 2, c1)
    else:
        st["ep"] = None

    # Update clocks
    if p.lower() == "p" or captured != ".":
        st["halfmove"] = 0
    else:
        st["halfmove"] = int(st.get("halfmove") or 0) + 1
    if side == "b":
        st["fullmove"] = int(st.get("fullmove") or 1) + 1

    # Captured pieces
    if captured != ".":
        if side == "w":
            st.setdefault("captured_w", []).append(captured)
        else:
            st.setdefault("captured_b", []).append(captured)

    st["board"] = nb
    st["turn"] = opp
    st["last_move"] = [_chess_sq_name(r1, c1), _chess_sq_name(r2, c2)]
    st["material_diff"] = _chess_material_score(nb)

    # Track repetition
    pk = _chess_pos_key(st)
    pos_map = st.setdefault("positions", {})
    pos_map[pk] = int(pos_map.get(pk) or 0) + 1

    # Check status & end conditions
    in_chk = _chess_in_check(nb, opp)
    st["in_check"] = in_chk
    if in_chk:
        kp = _chess_find_king(nb, opp)
        st["check_sq"] = _chess_sq_name(*kp) if kp else None
    else:
        st["check_sq"] = None

    next_legal = _chess_legal_moves(st)
    if not next_legal:
        if in_chk:
            st["winner"] = player
        else:
            st["draw"] = True
            st["draw_reason"] = "stalemate"
    elif st["halfmove"] >= 100:
        st["draw"] = True
        st["draw_reason"] = "50-move rule"
    elif pos_map[pk] >= 3:
        st["draw"] = True
        st["draw_reason"] = "threefold repetition"
    elif _chess_insufficient_material(nb):
        st["draw"] = True
        st["draw_reason"] = "insufficient material"

    st["fen"] = _chess_fen(st)
    return True, "", san_str


def _chess_public_state(st: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in st.items() if k != "positions"}


@chat_bp.route("/api/chat/game/stream", methods=["POST"])
def api_chat_game_stream():
    data = request.get_json(silent=True) or {}
    proj = _find_project(str(data.get("project") or ""))
    if not proj:
        return jsonify({"error": "Project not found"}), 404

    game_id = str(data.get("game_id") or "tictactoe").strip().lower()
    if game_id not in ("tictactoe", "connect4", "gomoku", "rps", "chess", "custom_rules", "custom_cli"):
        return jsonify({"error": "Unsupported game mode."}), 400

    model_a = str(data.get("model_a") or "").strip()
    model_b = str(data.get("model_b") or "").strip()
    if not model_a or not model_b:
        return jsonify({"error": "Select both Player A and Player B models."}), 400

    cfg = _load_chat_config()
    for lbl, mdl in (("Player A", model_a), ("Player B", model_b)):
        prov = _provider_for_model(mdl)
        if not cfg["enabled_providers"].get(prov, True):
            return jsonify({"error": f"{lbl} provider ({prov.title()}) is disabled in Chat Providers settings."}), 400

    first_pref = str(data.get("first_player") or "a").lower()
    if first_pref == "random":
        import random
        first_player = random.choice(("a", "b"))
    else:
        first_player = "b" if first_pref == "b" else "a"

    name_a = str(data.get("name_a") or "Player A").strip()[:40] or "Player A"
    name_b = str(data.get("name_b") or "Player B").strip()[:40] or "Player B"
    persona_a = str(data.get("persona_a") or "").strip()[:1500]
    persona_b = str(data.get("persona_b") or "").strip()[:1500]
    effort = str(data.get("effort") or "low").lower()
    if effort not in ("off", "minimal", "low", "medium", "high", "xhigh", "max"):
        effort = "low"
    custom_rules = str(data.get("custom_rules") or "").strip()[:8000]
    custom_init_state = str(data.get("custom_initial_state") or "").strip()[:4000]
    custom_cli_cmd = str(data.get("custom_cli_cmd") or "").strip()[:1000]
    referee_model = str(data.get("referee_model") or _pick_default_gemini_model() or model_a).strip()
    try:
        max_turns = max(2, min(100, int(data.get("max_turns") or 30)))
    except (TypeError, ValueError):
        max_turns = 30
    try:
        rps_target = max(1, min(11, int(data.get("rps_target") or 3)))
    except (TypeError, ValueError):
        rps_target = 3
    try:
        delay_ms = max(0, min(6000, int(data.get("delay_ms", 500))))
    except (TypeError, ValueError):
        delay_ms = 500
    codex_account_id = _resolve_active_codex_account_id(str(data.get("codexAccountId") or "").strip() or None)
    kiro_account_id = _resolve_active_kiro_account_id(str(data.get("kiroAccountId") or "").strip() or None)

    if game_id == "custom_rules" and not custom_rules:
        return jsonify({"error": "Describe the rules for your Custom Rules game first."}), 400
    if game_id == "custom_cli" and not custom_cli_cmd:
        return jsonify({"error": "Enter your workspace game adapter command first."}), 400

    run_id = f"gm_{uuid.uuid4().hex[:10]}"
    cond = threading.Condition()
    cancel_ev = threading.Event()
    pause_ev = threading.Event()
    game_run_state: Dict[str, Any] = {
        "run_id": run_id,
        "project": proj["name"],
        "cancel": cancel_ev,
        "pause": pause_ev,
        "events": [],
        "cond": cond,
        "done": False,
    }
    with _ACTIVE_RUNS_LOCK:
        _ACTIVE_GAME_RUNS[run_id] = game_run_state

    def _emit(evt: str, payload: Dict[str, Any]) -> None:
        chunk = _sse(evt, payload)
        with cond:
            game_run_state["events"].append(chunk)
            cond.notify_all()

    def _ask_player_move(player: str, board_desc: str, legal_hint: str, move_history_text: str, extra_error: str = "") -> Tuple[str, str, str]:
        is_a = player == "a"
        cur_model = model_a if is_a else model_b
        cur_name = name_a if is_a else name_b
        cur_persona = persona_a if is_a else persona_b
        mark = "X" if is_a else "O"
        sys_parts = [
            f"You are {cur_name} (playing as {mark} using `{cur_model}`) in a competitive head-to-head game match.",
            "Play smartly to win. Respond ONLY with a single JSON object (no prose outside JSON):",
            '{"move": "<your legal move>", "comment": "<optional short 1-sentence remark/trash talk>"}',
        ]
        if cur_persona:
            sys_parts.append(f"YOUR CHARACTER / PLAYSTYLE:\n{cur_persona}")
        prompt_parts = [board_desc]
        if legal_hint:
            prompt_parts.append(f"Legal moves: {legal_hint}")
        if move_history_text:
            prompt_parts.append(f"Recent moves:\n{move_history_text}")
        if extra_error:
            prompt_parts.append(f"PREVIOUS MOVE REJECTED: {extra_error}\nChoose a VALID legal move now.")
        prompt_parts.append("Output ONLY valid JSON with `move` and optional `comment`.")

        _emit("turn_start", {"player": player, "name": cur_name, "model": cur_model, "provider": _provider_for_model(cur_model)})
        gen = _stream_persona_turn(
            proj=proj,
            model=cur_model,
            effort=effort,
            sys_inst="\n\n".join(sys_parts),
            user_prompt="\n\n".join(prompt_parts),
            allow_tools=False,
            codex_account_id=codex_account_id,
            kiro_account_id=kiro_account_id,
            run_id=run_id,
            cancel_event=cancel_ev,
            cfg=cfg,
        )
        raw = ""
        for kind, chunk_txt in gen:
            if cancel_ev.is_set():
                break
            if kind == "token":
                raw += chunk_txt
                _emit("turn_token", {"player": player, "text": chunk_txt})
        parsed = _extract_json_object(raw)
        if parsed:
            return str(parsed.get("move") if parsed.get("move") is not None else "").strip(), str(parsed.get("comment") or "").strip()[:240], raw
        return raw.strip().splitlines()[0][:60] if raw.strip() else "", "", raw

    def _run_cli_adapter(proc: subprocess.Popen, payload: Dict[str, Any]) -> Dict[str, Any]:
        assert proc.stdin and proc.stdout
        proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        proc.stdin.flush()
        q: "queue.Queue[Optional[str]]" = queue.Queue(maxsize=1)
        def _rd() -> None:
            try:
                q.put(proc.stdout.readline())
            except Exception:
                q.put(None)
        threading.Thread(target=_rd, daemon=True).start()
        try:
            line = q.get(timeout=15.0)
        except queue.Empty as exc:
            raise TimeoutError("Custom game CLI timed out waiting for JSON response.") from exc
        if not line:
            raise RuntimeError("Custom game CLI closed stdout unexpectedly.")
        obj = json.loads(line.strip())
        if not isinstance(obj, dict):
            raise RuntimeError("Custom game CLI must output one JSON object per line.")
        return obj

    def _worker() -> None:
        _emit("game_meta", {
            "run_id": run_id,
            "game_id": game_id,
            "first_player": first_player,
            "model_a": model_a,
            "model_b": model_b,
            "name_a": name_a,
            "name_b": name_b,
        })
        winner = ""
        draw = False
        reason = "completed"
        cli_proc: Optional[subprocess.Popen] = None
        move_log: List[str] = []

        try:
            if game_id in ("tictactoe", "connect4", "gomoku"):
                if game_id == "tictactoe":
                    board_state = _ttt_new()
                elif game_id == "connect4":
                    board_state = _c4_new()
                else:
                    board_state = _gomoku_new(9)

                _emit("game_state", {"state": board_state})
                cur_player = first_player
                turn_no = 0
                while not cancel_ev.is_set() and not board_state["winner"] and not board_state["draw"]:
                    if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("game_paused", {"paused": p})):
                        break
                    turn_no += 1
                    if game_id == "tictactoe":
                        desc = f"Game: Tic-Tac-Toe (you are {'X' if cur_player == 'a' else 'O'})\n{_ttt_render_text(board_state)}"
                        legal = ", ".join(_ttt_legal(board_state))
                    elif game_id == "connect4":
                        desc = f"Game: Connect 4 (drop a disc in columns 1-7; you are {'X' if cur_player == 'a' else 'O'})\n{_c4_render_text(board_state)}"
                        legal = ", ".join(_c4_legal(board_state))
                    else:
                        desc = f"Game: Gomoku Five-in-a-Row (9x9, rows A-I, cols 1-9; you are {'X' if cur_player == 'a' else 'O'})\n{_gomoku_render_text(board_state)}"
                        legal = "Any empty cell A1..I9"

                    err_note = ""
                    valid = False
                    pretty_move = ""
                    comment = ""
                    for attempt in range(3):
                        if cancel_ev.is_set():
                            break
                        mv, comment, _raw = _ask_player_move(cur_player, desc, legal, "\n".join(move_log[-8:]), err_note)
                        if cancel_ev.is_set():
                            break
                        if game_id == "tictactoe":
                            ok, err_note, pretty_move = _ttt_apply(board_state, cur_player, mv)
                        elif game_id == "connect4":
                            ok, err_note, pretty_move = _c4_apply(board_state, cur_player, mv)
                        else:
                            ok, err_note, pretty_move = _gomoku_apply(board_state, cur_player, mv)
                        if ok:
                            valid = True
                            break
                        _emit("move_invalid", {"player": cur_player, "move": mv, "error": err_note, "attempt": attempt + 1})

                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    if not valid:
                        winner = "b" if cur_player == "a" else "a"
                        reason = "forfeit_invalid_move"
                        board_state["winner"] = winner
                        _emit("game_state", {"state": board_state})
                        break

                    who_lbl = name_a if cur_player == "a" else name_b
                    move_log.append(f"{turn_no}. {who_lbl} ({'X' if cur_player == 'a' else 'O'}): {pretty_move}")
                    _emit("move_made", {
                        "turn": turn_no,
                        "player": cur_player,
                        "name": who_lbl,
                        "model": model_a if cur_player == "a" else model_b,
                        "move": pretty_move,
                        "comment": comment,
                        "state": board_state,
                    })
                    if board_state["winner"] or board_state["draw"]:
                        winner = board_state["winner"]
                        draw = board_state["draw"]
                        break
                    cur_player = "b" if cur_player == "a" else "a"
                    if delay_ms > 0:
                        cancel_ev.wait(delay_ms / 1000.0)

            elif game_id == "chess":
                ch_state = _chess_new(first_player)
                _emit("game_state", {"state": _chess_public_state(ch_state)})
                cur_player = first_player
                turn_no = 0
                max_plies = 160
                while not cancel_ev.is_set() and not ch_state["winner"] and not ch_state["draw"] and turn_no < max_plies:
                    if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("game_paused", {"paused": p})):
                        reason = "stopped"
                        break
                    turn_no += 1
                    side_label = "White (uppercase pieces)" if ch_state["turn"] == "w" else "Black (lowercase pieces)"
                    legal_mvs = _chess_legal_moves(ch_state)
                    legal_uci = ", ".join(_chess_mv_uci(m) for m in legal_mvs)
                    mat_diff = int(ch_state.get("material_diff") or 0)
                    my_adv = mat_diff if ch_state["turn"] == "w" else -mat_diff
                    if my_adv >= 5:
                        strategy_tip = (
                            "Strategy: You are far ahead in material. Do NOT just shuffle the same 1-2 pieces back and forth. "
                            "Bring your inactive pieces (especially rooks, bishops, queen, and king) into the attack, push passed pawns to promote, "
                            "cut off the enemy king's escape squares, and force checkmate while avoiding stalemate or threefold repetition."
                        )
                    else:
                        strategy_tip = (
                            "Strategy: Develop and coordinate ALL your pieces (knights, bishops, rooks, queen, pawns) — avoid repeatedly moving only 1-2 pieces. "
                            "Control the center, castle early for king safety, win material, and convert advantages toward checkmate."
                        )
                    desc = (
                        f"Game: Chess — you are playing {side_label}.\n"
                        f"{strategy_tip}\n"
                        f"Respond with a single legal move in UCI (e.g. e2e4, g1f3, e1g1) or SAN (e.g. Nf3, O-O).\n"
                        f"{_chess_render_text(ch_state)}"
                    )
                    err_note = ""
                    valid = False
                    pretty_move = ""
                    comment = ""
                    for attempt in range(3):
                        if cancel_ev.is_set():
                            break
                        mv, comment, _raw = _ask_player_move(cur_player, desc, legal_uci, "\n".join(move_log[-10:]), err_note)
                        if cancel_ev.is_set():
                            break
                        ok, err_note, pretty_move = _chess_parse_and_apply(ch_state, cur_player, mv)
                        if ok:
                            valid = True
                            break
                        _emit("move_invalid", {"player": cur_player, "move": mv, "error": err_note, "attempt": attempt + 1})

                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    if not valid:
                        winner = "b" if cur_player == "a" else "a"
                        reason = "forfeit_invalid_move"
                        ch_state["winner"] = winner
                        _emit("game_state", {"state": _chess_public_state(ch_state)})
                        break

                    who_lbl = name_a if cur_player == "a" else name_b
                    move_num = (turn_no + 1) // 2
                    side_tag = "W" if (turn_no % 2 == 1) else "B"
                    move_log.append(f"{move_num}.{side_tag} {who_lbl}: {pretty_move}")
                    _emit("move_made", {
                        "turn": turn_no,
                        "player": cur_player,
                        "name": who_lbl,
                        "model": model_a if cur_player == "a" else model_b,
                        "move": pretty_move,
                        "comment": comment,
                        "state": _chess_public_state(ch_state),
                    })
                    winner = ch_state["winner"]
                    draw = ch_state["draw"]
                    if winner or draw:
                        break
                    cur_player = "b" if cur_player == "a" else "a"
                    if delay_ms > 0:
                        cancel_ev.wait(delay_ms / 1000.0)
                if not winner and not draw and not cancel_ev.is_set() and turn_no >= max_plies:
                    md = int(ch_state.get("material_diff") or 0)
                    if md > 0:
                        winner = ch_state["white_player"]
                        ch_state["winner"] = winner
                    elif md < 0:
                        winner = ch_state["black_player"]
                        ch_state["winner"] = winner
                    else:
                        draw = True
                        ch_state["draw"] = True
                        ch_state["draw_reason"] = "move limit"
                    reason = "max_plies"
                    _emit("game_state", {"state": _chess_public_state(ch_state)})

            elif game_id == "rps":
                rps_state: Dict[str, Any] = {
                    "game": "rps",
                    "target": rps_target,
                    "score_a": 0,
                    "score_b": 0,
                    "draws": 0,
                    "rounds": [],
                    "winner": "",
                    "draw": False,
                }
                _emit("game_state", {"state": rps_state})
                rnd = 0
                beats = {"rock": "scissors", "paper": "rock", "scissors": "paper"}
                while not cancel_ev.is_set() and rps_state["score_a"] < rps_target and rps_state["score_b"] < rps_target and rnd < rps_target * 5:
                    if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("game_paused", {"paused": p})):
                        reason = "stopped"
                        break
                    rnd += 1
                    hist_txt = "\n".join(
                        f"Round {x['round']}: A={x['move_a']} vs B={x['move_b']} -> {x['result']}"
                        for x in rps_state["rounds"][-8:]
                    )
                    desc = f"Game: Rock-Paper-Scissors (First to {rps_target} wins)\nScore: {name_a} {rps_state['score_a']} – {rps_state['score_b']} {name_b} (Draws: {rps_state['draws']})\nRound {rnd}. Pick secretly!"
                    # Ask both without revealing the other's choice
                    mv_a, c_a, _ = _ask_player_move("a", desc, "rock, paper, scissors", hist_txt)
                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    mv_b, c_b, _ = _ask_player_move("b", desc, "rock, paper, scissors", hist_txt)
                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    pick_a = _rps_normalize(mv_a) or "rock"
                    pick_b = _rps_normalize(mv_b) or "rock"
                    if pick_a == pick_b:
                        r_res = "draw"
                        rps_state["draws"] += 1
                    elif beats[pick_a] == pick_b:
                        r_res = "a"
                        rps_state["score_a"] += 1
                    else:
                        r_res = "b"
                        rps_state["score_b"] += 1
                    rec = {"round": rnd, "move_a": pick_a, "move_b": pick_b, "comment_a": c_a, "comment_b": c_b, "result": r_res}
                    rps_state["rounds"].append(rec)
                    if rps_state["score_a"] >= rps_target:
                        rps_state["winner"] = "a"
                        winner = "a"
                    elif rps_state["score_b"] >= rps_target:
                        rps_state["winner"] = "b"
                        winner = "b"
                    _emit("move_made", {"turn": rnd, "player": r_res, "name": "Round " + str(rnd), "move": f"{pick_a} vs {pick_b}", "comment": "", "round_detail": rec, "state": rps_state})
                    if delay_ms > 0 and not winner:
                        cancel_ev.wait(delay_ms / 1000.0)
                if not winner and not cancel_ev.is_set():
                    if rps_state["score_a"] > rps_state["score_b"]:
                        winner = "a"
                    elif rps_state["score_b"] > rps_state["score_a"]:
                        winner = "b"
                    else:
                        draw = True
                    rps_state["winner"] = winner
                    rps_state["draw"] = draw

            elif game_id == "custom_rules":
                cstate: Dict[str, Any] = {
                    "game": "custom_rules",
                    "rules": custom_rules,
                    "board_text": custom_init_state or "Game just started. Players decide moves according to the rules.",
                    "winner": "",
                    "draw": False,
                    "turn": 0,
                }
                _emit("game_state", {"state": cstate})
                cur_player = first_player
                turn_no = 0
                while not cancel_ev.is_set() and turn_no < max_turns:
                    if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("game_paused", {"paused": p})):
                        reason = "stopped"
                        break
                    turn_no += 1
                    desc = f"GAME RULES:\n{custom_rules}\n\nCURRENT STATE:\n{cstate['board_text']}"
                    mv, comment, _ = _ask_player_move(cur_player, desc, "Follow the game rules above", "\n".join(move_log[-8:]))
                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    # AI Referee validates move and updates state
                    ref_sys = (
                        "You are an impartial game referee. Enforce the rules strictly.\n"
                        "Respond ONLY with a single JSON object:\n"
                        '{"valid": true|false, "reason": "short note", "state_text": "updated concise game state", "winner": "a"|"b"|"" , "draw": true|false}'
                    )
                    ref_prompt = (
                        f"RULES:\n{custom_rules}\n\n"
                        f"PREVIOUS STATE:\n{cstate['board_text']}\n\n"
                        f"MOVE BY {name_a if cur_player == 'a' else name_b} (player '{cur_player}'): {mv}"
                    )
                    ref_raw = ""
                    for kind, chunk_txt in _stream_persona_turn(
                        proj=proj, model=referee_model, effort="low", sys_inst=ref_sys, user_prompt=ref_prompt,
                        allow_tools=False, codex_account_id=codex_account_id, kiro_account_id=kiro_account_id,
                        run_id=run_id, cancel_event=cancel_ev, cfg=cfg,
                    ):
                        if kind == "token":
                            ref_raw += chunk_txt
                    verdict = _extract_json_object(ref_raw) or {"valid": True, "state_text": cstate["board_text"] + f"\n{name_a if cur_player == 'a' else name_b}: {mv}", "winner": "", "draw": False}
                    if verdict.get("valid") is False:
                        _emit("move_invalid", {"player": cur_player, "move": mv, "error": str(verdict.get("reason") or "Illegal move"), "attempt": 1})
                    else:
                        cstate["board_text"] = str(verdict.get("state_text") or cstate["board_text"])
                    cstate["turn"] = turn_no
                    v_win = str(verdict.get("winner") or "").lower()
                    if v_win in ("a", "b"):
                        cstate["winner"] = v_win
                        winner = v_win
                    elif verdict.get("draw"):
                        cstate["draw"] = True
                        draw = True
                    who_lbl = name_a if cur_player == "a" else name_b
                    move_log.append(f"{turn_no}. {who_lbl}: {mv}")
                    _emit("move_made", {
                        "turn": turn_no,
                        "player": cur_player,
                        "name": who_lbl,
                        "model": model_a if cur_player == "a" else model_b,
                        "move": mv,
                        "comment": comment,
                        "ref_note": str(verdict.get("reason") or ""),
                        "state": cstate,
                    })
                    if winner or draw:
                        break
                    cur_player = "b" if cur_player == "a" else "a"
                    if delay_ms > 0:
                        cancel_ev.wait(delay_ms / 1000.0)
                if not winner and not draw and not cancel_ev.is_set():
                    reason = "max_turns"

            elif game_id == "custom_cli":
                target_cwd = proj["path"] if (proj.get("path") and os.path.isdir(proj["path"])) else str(BASE_DIR)
                cli_proc = subprocess.Popen(
                    custom_cli_cmd,
                    shell=True,
                    cwd=target_cwd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=_CREATE_NO_WINDOW,
                )
                gdata = _run_cli_adapter(cli_proc, {"action": "init", "first_player": first_player})
                cstate = {
                    "game": "custom_cli",
                    "board_text": str(gdata.get("state") or ""),
                    "legal_moves": gdata.get("legal_moves") or [],
                    "winner": str(gdata.get("winner") or "").lower(),
                    "draw": bool(gdata.get("draw", False)),
                    "done": bool(gdata.get("done", False)),
                }
                _emit("game_state", {"state": cstate})
                cur_player = str(gdata.get("turn") or first_player).lower()
                if cur_player not in ("a", "b"):
                    cur_player = first_player
                turn_no = 0
                while not cancel_ev.is_set() and not cstate["done"] and not cstate["winner"] and not cstate["draw"] and turn_no < max_turns:
                    if _wait_paused_or_cancelled(cancel_ev, pause_ev, lambda p: _emit("game_paused", {"paused": p})):
                        reason = "stopped"
                        break
                    turn_no += 1
                    legal_list = cstate.get("legal_moves") or []
                    legal_str = ", ".join(str(x) for x in legal_list[:40]) if isinstance(legal_list, list) else str(legal_list)
                    err_note = ""
                    accepted = False
                    pretty_move = ""
                    comment = ""
                    for attempt in range(3):
                        if cancel_ev.is_set():
                            break
                        mv, comment, _ = _ask_player_move(cur_player, cstate["board_text"], legal_str, "\n".join(move_log[-8:]), err_note)
                        if cancel_ev.is_set():
                            break
                        resp = _run_cli_adapter(cli_proc, {"action": "move", "player": cur_player, "move": mv})
                        if resp.get("valid", True) is False:
                            err_note = str(resp.get("error") or "Illegal move")
                            _emit("move_invalid", {"player": cur_player, "move": mv, "error": err_note, "attempt": attempt + 1})
                            continue
                        accepted = True
                        pretty_move = mv
                        cstate = {
                            "game": "custom_cli",
                            "board_text": str(resp.get("state") or cstate["board_text"]),
                            "legal_moves": resp.get("legal_moves") or [],
                            "winner": str(resp.get("winner") or "").lower(),
                            "draw": bool(resp.get("draw", False)),
                            "done": bool(resp.get("done", False)),
                        }
                        if resp.get("turn") in ("a", "b"):
                            cur_player_next = str(resp["turn"])
                        else:
                            cur_player_next = "b" if cur_player == "a" else "a"
                        break
                    if cancel_ev.is_set():
                        reason = "stopped"
                        break
                    if not accepted:
                        winner = "b" if cur_player == "a" else "a"
                        reason = "forfeit_invalid_move"
                        cstate["winner"] = winner
                        _emit("game_state", {"state": cstate})
                        break
                    who_lbl = name_a if cur_player == "a" else name_b
                    move_log.append(f"{turn_no}. {who_lbl}: {pretty_move}")
                    _emit("move_made", {
                        "turn": turn_no,
                        "player": cur_player,
                        "name": who_lbl,
                        "model": model_a if cur_player == "a" else model_b,
                        "move": pretty_move,
                        "comment": comment,
                        "state": cstate,
                    })
                    if cstate["winner"] in ("a", "b"):
                        winner = cstate["winner"]
                        break
                    if cstate["draw"] or cstate["done"]:
                        draw = bool(cstate["draw"]) or not winner
                        break
                    cur_player = cur_player_next
                    if delay_ms > 0:
                        cancel_ev.wait(delay_ms / 1000.0)

            if winner in ("a", "b"):
                _record_arena_winner(
                    round_key=f"game:{game_id}:{run_id}",
                    project_name=proj["name"],
                    model_a=model_a,
                    model_b=model_b,
                    winner_slot=winner,
                )
        except Exception as exc:
            reason = "error"
            _emit("game_error", {"message": str(exc)})
        finally:
            if cli_proc is not None:
                _terminate_process_tree(cli_proc)
            if cancel_ev.is_set() and reason == "completed":
                reason = "stopped"
            _emit("game_done", {"run_id": run_id, "winner": winner, "draw": draw, "reason": reason})
            with cond:
                game_run_state["done"] = True
                cond.notify_all()
            with _ACTIVE_RUNS_LOCK:
                _ACTIVE_GAME_RUNS.pop(run_id, None)

    threading.Thread(target=_worker, daemon=True, name=f"game-{run_id}").start()
    return Response(
        stream_with_context(_subscribe_run(game_run_state)),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@chat_bp.route("/api/chat/game/stop", methods=["POST"])
def api_chat_game_stop():
    run_id = str((request.get_json(silent=True) or {}).get("run_id") or "")
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_GAME_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Game not active"}), 404
        st["cancel"].set()
        st["pause"].clear()
    return jsonify({"ok": True})


@chat_bp.route("/api/chat/game/pause", methods=["POST"])
def api_chat_game_pause():
    data = request.get_json(silent=True) or {}
    run_id = str(data.get("run_id") or "")
    paused = bool(data.get("paused", True))
    with _ACTIVE_RUNS_LOCK:
        st = _ACTIVE_GAME_RUNS.get(run_id)
        if not st:
            return jsonify({"ok": False, "error": "Game not active"}), 404
        if paused:
            st["pause"].set()
        else:
            st["pause"].clear()
    return jsonify({"ok": True, "paused": paused})


