"""Unified global AGENTS.md manager & multi-agent sync backend for Terminal TUI.

Stores a single master instruction file at:
    Project_data/_shared/AGENTS.md

Automatically syncs that master file to:
  - Every Codex account home (configured accounts + discovered ~/.codex* dirs)
  - Pi Agent (~/.pi/agent/AGENTS.md)
  - Kiro CLI (~/.kiro/steering/AGENTS.md)

Also exposes `get_agents_md_for_prompt()` so integrated chat providers that do
not automatically load global AGENTS.md (Gemini, Live, Ollama, etc.) receive
the exact same instructions by default.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import os
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from flask import Blueprint, jsonify, request

BASE_DIR = Path(__file__).resolve().parent
PROJECT_DATA_DIR = BASE_DIR / "Project_data"
MASTER_DIR = PROJECT_DATA_DIR / "_shared"
MASTER_PATH = MASTER_DIR / "AGENTS.md"

agents_md_bp = Blueprint("tui_agents_md", __name__)

_DEPS: Dict[str, Any] = {}
_LOCK = threading.Lock()


def init_agents_md_module(**deps: Any) -> None:
    """Inject Codex account & Socket.IO helpers from app.py."""
    _DEPS.clear()
    _DEPS.update(deps)


def _now_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _norm_key(path: Path) -> str:
    try:
        return os.path.normcase(os.path.realpath(str(path)))
    except Exception:
        return os.path.normcase(str(path))


def _sha1_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()[:12]


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.stem}.",
        suffix=".tmp",
        dir=str(path.parent),
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        for attempt in range(5):
            try:
                os.replace(tmp_name, path)
                return
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.05 * (attempt + 1))
    finally:
        if os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


def _discover_targets() -> List[Dict[str, str]]:
    """Return all deduplicated global AGENTS.md sync targets."""
    home = Path.home()
    targets: List[Dict[str, str]] = []
    seen_keys: set[str] = set()

    def _add(target_id: str, label: str, kind: str, path: Path) -> None:
        key = _norm_key(path)
        if key in seen_keys:
            return
        seen_keys.add(key)
        targets.append({
            "id": target_id,
            "label": label,
            "kind": kind,
            "path": str(path),
        })

    # 1. Configured Codex accounts from app.py
    codex_fn = _DEPS.get("get_codex_profile_entries")
    if callable(codex_fn):
        try:
            for entry in codex_fn(str(home)) or []:
                codex_home = Path(str(entry.get("home") or "")).expanduser()
                if not str(codex_home):
                    continue
                name = str(entry.get("name") or codex_home.name).strip() or codex_home.name
                entry_id = str(entry.get("id") or "default").strip() or "default"
                _add(f"codex:{entry_id}", f"Codex ({name})", "codex", codex_home / "AGENTS.md")
        except Exception:
            pass

    # 2. Any CODEX_HOME env var not already listed
    env_codex = os.environ.get("CODEX_HOME")
    if env_codex:
        p = Path(os.path.expandvars(os.path.expanduser(env_codex)))
        _add(f"codex:env-{p.name}", f"Codex ({p.name})", "codex", p / "AGENTS.md")

    # 3. Any ~/.codex* directories on disk
    try:
        for d in sorted(home.glob(".codex*")):
            if d.is_dir():
                label = "Codex (Default)" if d.name == ".codex" else f"Codex ({d.name})"
                _add(f"codex:dir-{d.name}", label, "codex", d / "AGENTS.md")
    except Exception:
        pass

    # 4. Pi Agent global instructions
    _add("pi:global", "Pi Agent", "pi", home / ".pi" / "agent" / "AGENTS.md")

    # 5. Kiro CLI global steering instructions
    _add("kiro:global", "Kiro CLI", "kiro", home / ".kiro" / "steering" / "AGENTS.md")

    return targets


def _read_text_safe(path: Path) -> Optional[str]:
    try:
        if path.is_file():
            return path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
    except Exception:
        pass
    return None


def _ensure_master_seeded() -> str:
    """Ensure MASTER_PATH exists; seed from the best existing target if missing."""
    existing = _read_text_safe(MASTER_PATH)
    if existing is not None:
        return existing

    best_content = ""
    best_size = -1
    for t in _discover_targets():
        txt = _read_text_safe(Path(t["path"]))
        if txt is not None and len(txt.strip()) > best_size:
            best_size = len(txt.strip())
            best_content = txt

    if best_content:
        try:
            _atomic_write_text(MASTER_PATH, best_content)
        except Exception:
            pass
    return best_content


def _build_status_payload(content: str, sync_errors: Optional[List[Dict[str, str]]] = None) -> Dict[str, Any]:
    master_hash = _sha1_text(content)
    targets_out: List[Dict[str, Any]] = []
    synced_count = 0
    for t in _discover_targets():
        p = Path(t["path"])
        exists = p.is_file()
        size = 0
        mtime = ""
        synced = False
        if exists:
            try:
                st = p.stat()
                size = st.st_size
                mtime = dt.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds")
            except OSError:
                pass
            txt = _read_text_safe(p)
            if txt is not None and _sha1_text(txt) == master_hash:
                synced = True
                synced_count += 1
        targets_out.append({
            "id": t["id"],
            "label": t["label"],
            "kind": t["kind"],
            "path": t["path"],
            "exists": exists,
            "synced": synced,
            "size": size,
            "mtime": mtime,
        })

    updated_at = ""
    if MASTER_PATH.is_file():
        try:
            updated_at = dt.datetime.fromtimestamp(MASTER_PATH.stat().st_mtime).isoformat(timespec="seconds")
        except OSError:
            pass

    return {
        "content": content,
        "path": str(MASTER_PATH),
        "updatedAt": updated_at,
        "size": len(content.encode("utf-8")),
        "targets": targets_out,
        "syncedCount": synced_count,
        "totalTargets": len(targets_out),
        "syncErrors": sync_errors or [],
    }


def _sync_content_to_targets(content: str) -> List[Dict[str, str]]:
    errors: List[Dict[str, str]] = []
    normalized = content.replace("\r\n", "\n")
    for t in _discover_targets():
        p = Path(t["path"])
        try:
            _atomic_write_text(p, normalized)
        except Exception as exc:
            errors.append({"id": t["id"], "label": t["label"], "path": str(p), "error": str(exc)})
    return errors


def _emit_updated(payload: Dict[str, Any]) -> None:
    sio = _DEPS.get("socketio")
    if sio is None:
        return
    try:
        sio.emit("agents_md_updated", {
            "updatedAt": payload.get("updatedAt"),
            "syncedCount": payload.get("syncedCount"),
            "totalTargets": payload.get("totalTargets"),
        })
    except Exception:
        pass


def get_agents_md_for_prompt(max_chars: int = 12000) -> str:
    """Return the master AGENTS.md block for injection into integrated AI agents."""
    try:
        with _LOCK:
            content = _ensure_master_seeded().strip()
        if not content:
            return ""
        if len(content) > max_chars:
            content = content[:max_chars].rstrip() + "\n... [truncated]"
        return (
            f"Shared Global Instructions (from {MASTER_PATH}):\n"
            f"{content}"
        )
    except Exception:
        return ""


@agents_md_bp.route("/api/agents-md", methods=["GET"])
def api_get_agents_md():
    with _LOCK:
        content = _ensure_master_seeded()
        payload = _build_status_payload(content)
    return jsonify(payload)


@agents_md_bp.route("/api/agents-md", methods=["PUT"])
def api_save_agents_md():
    data = request.get_json(silent=True) or {}
    content = str(data.get("content") if data.get("content") is not None else "")
    normalized = content.replace("\r\n", "\n")
    sync = bool(data.get("sync", True))
    with _LOCK:
        _atomic_write_text(MASTER_PATH, normalized)
        errors = _sync_content_to_targets(normalized) if sync else []
        payload = _build_status_payload(normalized, sync_errors=errors)
    _emit_updated(payload)
    return jsonify(payload)


@agents_md_bp.route("/api/agents-md/sync", methods=["POST"])
def api_sync_agents_md():
    with _LOCK:
        content = _ensure_master_seeded()
        errors = _sync_content_to_targets(content)
        payload = _build_status_payload(content, sync_errors=errors)
    _emit_updated(payload)
    return jsonify(payload)


@agents_md_bp.route("/api/agents-md/import", methods=["POST"])
def api_import_agents_md():
    data = request.get_json(silent=True) or {}
    target_id = str(data.get("targetId") or "").strip()
    target_path = str(data.get("path") or "").strip()
    chosen: Optional[Path] = None
    for t in _discover_targets():
        if (target_id and t["id"] == target_id) or (target_path and _norm_key(Path(t["path"])) == _norm_key(Path(target_path))):
            chosen = Path(t["path"])
            break
    if chosen is None or not chosen.is_file():
        return jsonify({"error": "Selected AGENTS.md target file was not found."}), 404
    txt = _read_text_safe(chosen)
    if txt is None:
        return jsonify({"error": "Could not read selected target file."}), 500
    with _LOCK:
        _atomic_write_text(MASTER_PATH, txt)
        payload = _build_status_payload(txt)
    _emit_updated(payload)
    return jsonify(payload)
