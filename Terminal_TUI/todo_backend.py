"""Per-workspace JSON Todo & Markdown Notes backend for Terminal TUI.

Stores each workspace's todo checklist and Markdown notes server-side in:
    Project_data/<project>/todo.json

Both the slide-out Workspace Todo panel in the browser UI AND all AI agents
(Gemini, Codex, Pi, Kiro, Freebuff, Antigravity, or terminal shells via
`tui_todo.py`) read and write the exact same file.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from flask import Blueprint, jsonify, request

BASE_DIR = Path(__file__).resolve().parent
PROJECT_DATA_DIR = BASE_DIR / "Project_data"

todo_bp = Blueprint("tui_todo", __name__)

_TODO_DEPS: Dict[str, Any] = {}
_FILE_LOCKS: Dict[str, threading.Lock] = {}
_FILE_LOCKS_GUARD = threading.Lock()


def init_todo_module(**deps: Any) -> None:
    """Inject workspace & Socket.IO helpers from app.py."""
    _TODO_DEPS.clear()
    _TODO_DEPS.update(deps)


def _now_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _project_slug(name: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", str(name or "").strip()).strip("._") or "project"
    digest = hashlib.sha1(str(name or "").encode("utf-8", errors="ignore")).hexdigest()[:8]
    return f"{safe[:40]}-{digest}"


def _project_data_folder(project_name: str) -> Path:
    d = PROJECT_DATA_DIR / project_name
    if not d.exists():
        alt = PROJECT_DATA_DIR / _project_slug(project_name)
        if alt.exists():
            return alt
    try:
        d.mkdir(parents=True, exist_ok=True)
        return d
    except OSError:
        alt = PROJECT_DATA_DIR / _project_slug(project_name)
        alt.mkdir(parents=True, exist_ok=True)
        return alt


def get_todo_file_path(project_name: str) -> Path:
    """Return the path to Project_data/<project>/todo.json."""
    return _project_data_folder(project_name) / "todo.json"


def _get_lock(project_name: str) -> threading.Lock:
    key = str(project_name or "").strip().lower()
    with _FILE_LOCKS_GUARD:
        lock = _FILE_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _FILE_LOCKS[key] = lock
        return lock


def _resolve_project_name(name: str) -> Optional[str]:
    """Match requested project name against configured projects (case-insensitive)."""
    raw = str(name or "").strip()
    if not raw:
        return None
    loader = _TODO_DEPS.get("load_projects_config")
    if callable(loader):
        try:
            projects = loader() or []
            for p in projects:
                pname = str(p.get("name") or "")
                if pname == raw:
                    return pname
            low = raw.lower()
            for p in projects:
                pname = str(p.get("name") or "")
                if pname.lower() == low:
                    return pname
        except Exception:
            pass
    return raw


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.stem}.",
        suffix=".tmp",
        dir=str(path.parent),
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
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


def _new_item_id() -> str:
    return f"t_{uuid.uuid4().hex[:8]}"


def _normalize_item(raw: Dict[str, Any], default_section: str = "") -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    text = str(raw.get("text") or "").strip()
    if not text:
        return None
    now = _now_iso()
    item_id = str(raw.get("id") or "").strip() or _new_item_id()
    done = bool(raw.get("done", False))
    section = str(raw.get("section") if raw.get("section") is not None else default_section).strip()
    return {
        "id": item_id,
        "text": text,
        "done": done,
        "section": section,
        "created_at": str(raw.get("created_at") or now),
        "updated_at": str(raw.get("updated_at") or now),
    }


def _empty_doc(project_name: str) -> Dict[str, Any]:
    return {
        "version": 1,
        "project": project_name,
        "updated_at": _now_iso(),
        "notes": "",
        "items": [],
        "deleted_items": [],
    }


def _load_doc_unlocked(project_name: str) -> Dict[str, Any]:
    fp = get_todo_file_path(project_name)
    if not fp.is_file():
        return _empty_doc(project_name)
    try:
        data = json.loads(fp.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return _empty_doc(project_name)
        items: List[Dict[str, Any]] = []
        for raw_item in data.get("items") or []:
            norm = _normalize_item(raw_item)
            if norm:
                items.append(norm)
        deleted_items: List[Dict[str, Any]] = []
        for raw_item in data.get("deleted_items") or []:
            norm = _normalize_item(raw_item)
            if norm:
                norm["deleted_at"] = str(raw_item.get("deleted_at") or _now_iso())
                deleted_items.append(norm)
        return {
            "version": int(data.get("version") or 1),
            "project": str(data.get("project") or project_name),
            "updated_at": str(data.get("updated_at") or _now_iso()),
            "notes": str(data.get("notes") or ""),
            "items": items,
            "deleted_items": deleted_items,
        }
    except Exception:
        return _empty_doc(project_name)


def _save_doc_unlocked(project_name: str, doc: Dict[str, Any]) -> Dict[str, Any]:
    doc["version"] = 1
    doc["project"] = project_name
    doc["updated_at"] = _now_iso()
    fp = get_todo_file_path(project_name)
    _atomic_write_json(fp, doc)
    return doc


def _compute_counts(doc: Dict[str, Any]) -> Dict[str, int]:
    items = doc.get("items") or []
    total = len(items)
    done = sum(1 for it in items if it.get("done"))
    return {"total": total, "done": done, "pending": total - done}


def render_todo_markdown(doc: Dict[str, Any]) -> str:
    """Render a todo document as clean Markdown checklist + notes."""
    items = doc.get("items") or []
    lines: List[str] = []
    if items:
        grouped: Dict[str, List[Dict[str, Any]]] = {}
        order: List[str] = []
        for it in items:
            sec = str(it.get("section") or "").strip()
            if sec not in grouped:
                grouped[sec] = []
                order.append(sec)
            grouped[sec].append(it)
        for sec in order:
            if sec:
                if lines:
                    lines.append("")
                lines.append(f"## {sec}")
            for it in grouped[sec]:
                mark = "x" if it.get("done") else " "
                lines.append(f"- [{mark}] {it.get('text', '')}")
    notes = str(doc.get("notes") or "").strip()
    if notes:
        if lines:
            lines.append("")
            lines.append("## Notes")
        lines.append(notes)
    return "\n".join(lines).strip()


_CHECKBOX_RE = re.compile(r"^\s*(?:[-*+]|\d+\.)\s+\[([ xX✓✔])\]\s+(.*)$")
_BULLET_RE = re.compile(r"^\s*(?:[-*+]|\d+\.)\s+(.*)$")
_HEADING_RE = re.compile(r"^\s*#{1,4}\s+(.+?)\s*$")


def parse_markdown_to_todo(
    markdown_text: str,
    default_section: str = "",
    bullets_as_items: bool = True,
) -> Tuple[List[Dict[str, Any]], str]:
    """Parse Markdown checklists (and optionally bullets) into todo items + remaining notes."""
    section = default_section.strip()
    items: List[Dict[str, Any]] = []
    note_lines: List[str] = []

    for raw_line in str(markdown_text or "").splitlines():
        line = raw_line.rstrip()
        if not line.strip():
            if note_lines and note_lines[-1] != "":
                note_lines.append("")
            continue
        hm = _HEADING_RE.match(line)
        if hm:
            section = hm.group(1).strip()
            continue
        cm = _CHECKBOX_RE.match(line)
        if cm:
            done = cm.group(1).lower() in ("x", "✓", "✔")
            text = cm.group(2).strip()
            if text:
                now = _now_iso()
                items.append({
                    "id": _new_item_id(),
                    "text": text,
                    "done": done,
                    "section": section,
                    "created_at": now,
                    "updated_at": now,
                })
            continue
        if bullets_as_items:
            bm = _BULLET_RE.match(line)
            if bm:
                text = bm.group(1).strip()
                if text:
                    now = _now_iso()
                    items.append({
                        "id": _new_item_id(),
                        "text": text,
                        "done": False,
                        "section": section,
                        "created_at": now,
                        "updated_at": now,
                    })
                continue
        note_lines.append(line)

    notes = "\n".join(note_lines).strip()
    return items, notes


def _emit_todo_updated(project_name: str, doc: Dict[str, Any]) -> None:
    sio = _TODO_DEPS.get("socketio")
    if sio is None:
        return
    try:
        sio.emit(
            "todo-updated",
            {
                "project": project_name,
                "counts": _compute_counts(doc),
                "updated_at": doc.get("updated_at"),
            },
        )
    except Exception:
        pass


def _response_payload(project_name: str, doc: Dict[str, Any]) -> Dict[str, Any]:
    fp = get_todo_file_path(project_name)
    return {
        **doc,
        "counts": _compute_counts(doc),
        "path": str(fp),
        "markdown": render_todo_markdown(doc),
    }


def _find_item_index(items: List[Dict[str, Any]], query: str) -> Optional[int]:
    """Match an item by exact id, case-insensitive exact text, or unique substring."""
    q = str(query or "").strip()
    if not q:
        return None
    for idx, it in enumerate(items):
        if it.get("id") == q:
            return idx
    low = q.lower()
    for idx, it in enumerate(items):
        if str(it.get("text") or "").strip().lower() == low:
            return idx
    matches = [idx for idx, it in enumerate(items) if low in str(it.get("text") or "").lower()]
    if len(matches) == 1:
        return matches[0]
    return None


def get_todo_summary_for_prompt(project_name: str, max_items: int = 25) -> str:
    """Build a compact system-prompt snippet so AI agents know about the Workspace Todo list."""
    pname = _resolve_project_name(project_name)
    if not pname:
        return ""
    fp = get_todo_file_path(pname)
    cli_path = BASE_DIR / "tui_todo.py"
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
    counts = _compute_counts(doc)
    items = doc.get("items") or []
    lines = [
        f"Workspace Todo (stored in `{fp}`):",
        f"- CLI: `python \"{cli_path}\" <list|add|done|undone|rm|notes|import|md> --project \"{pname}\" ...`",
        f"- Use `tui_todo.py` when the user asks to add feature options/tasks to the todo list (e.g. `add \"...\" --section \"Features\"`), or to check off implemented items (`done <id_or_text>`). Items support Markdown syntax.",
        f"- Status: {counts['pending']} pending, {counts['done']} done ({counts['total']} total).",
    ]
    if items:
        lines.append("- Current items:")
        for it in items[:max_items]:
            mark = "x" if it.get("done") else " "
            sec = f" ({it['section']})" if it.get("section") else ""
            text = str(it.get("text") or "").replace("\n", " ")
            if len(text) > 120:
                text = text[:117] + "..."
            lines.append(f"  - [{mark}] `{it.get('id')}`{sec}: {text}")
        if len(items) > max_items:
            lines.append(f"  - ...and {len(items) - max_items} more (run `list` to view all).")
    return "\n".join(lines)


# ─────────────────────────────────────────────────────────────────────────────
# REST API routes
# ─────────────────────────────────────────────────────────────────────────────

@todo_bp.route("/api/todo/<project>", methods=["GET"])
def api_todo_get(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
    return jsonify(_response_payload(pname, doc))


@todo_bp.route("/api/todo/<project>/markdown", methods=["GET"])
def api_todo_markdown(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
    return jsonify({
        "project": pname,
        "markdown": render_todo_markdown(doc),
        "counts": _compute_counts(doc),
    })


@todo_bp.route("/api/todo/<project>", methods=["PUT", "PATCH"])
def api_todo_update(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    body = request.get_json(silent=True) or {}
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        if "notes" in body:
            doc["notes"] = str(body.get("notes") or "")
        if "items" in body and isinstance(body.get("items"), list):
            new_items: List[Dict[str, Any]] = []
            for raw in body["items"]:
                norm = _normalize_item(raw)
                if norm:
                    new_items.append(norm)
            doc["items"] = new_items
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    return jsonify(_response_payload(pname, doc))


@todo_bp.route("/api/todo/<project>/items", methods=["POST"])
def api_todo_add_items(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    body = request.get_json(silent=True) or {}
    default_section = str(body.get("section") or "").strip()
    default_done = bool(body.get("done", False))

    to_add: List[Dict[str, Any]] = []
    if isinstance(body.get("items"), list):
        for entry in body["items"]:
            if isinstance(entry, str):
                text = entry.strip()
                if text:
                    now = _now_iso()
                    to_add.append({
                        "id": _new_item_id(),
                        "text": text,
                        "done": default_done,
                        "section": default_section,
                        "created_at": now,
                        "updated_at": now,
                    })
            elif isinstance(entry, dict):
                norm = _normalize_item(entry, default_section=default_section)
                if norm:
                    if "done" not in entry:
                        norm["done"] = default_done
                    to_add.append(norm)
    else:
        text = str(body.get("text") or "").strip()
        if text:
            now = _now_iso()
            to_add.append({
                "id": _new_item_id(),
                "text": text,
                "done": default_done,
                "section": default_section,
                "created_at": now,
                "updated_at": now,
            })

    if not to_add:
        return jsonify({"error": "Provide non-empty 'text' or 'items'."}), 400

    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        doc["items"].extend(to_add)
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["added"] = to_add
    return jsonify(payload), 201


@todo_bp.route("/api/todo/<project>/items/<item_id>", methods=["PATCH"])
def api_todo_patch_item(project: str, item_id: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    body = request.get_json(silent=True) or {}
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        idx = _find_item_index(doc["items"], item_id)
        if idx is None:
            return jsonify({"error": f"Todo item not found or ambiguous: {item_id}"}), 404
        item = doc["items"][idx]
        if "done" in body:
            item["done"] = bool(body["done"])
        if "text" in body:
            new_text = str(body["text"] or "").strip()
            if not new_text:
                return jsonify({"error": "Item text cannot be empty."}), 400
            item["text"] = new_text
        if "section" in body:
            item["section"] = str(body["section"] or "").strip()
        item["updated_at"] = _now_iso()
        _save_doc_unlocked(pname, doc)
        updated_item = dict(item)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["item"] = updated_item
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/items/completed", methods=["DELETE"])
def api_todo_clear_completed(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        before = len(doc["items"])
        doc["items"] = [it for it in doc["items"] if not it.get("done")]
        removed = before - len(doc["items"])
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["removed"] = removed
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/items/<item_id>", methods=["DELETE"])
def api_todo_delete_item(project: str, item_id: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    permanent = str(request.args.get("permanent") or "").strip().lower() in {"1", "true", "yes"}
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        idx = _find_item_index(doc["items"], item_id)
        if idx is None:
            return jsonify({"error": f"Todo item not found or ambiguous: {item_id}"}), 404
        removed = doc["items"].pop(idx)
        if not permanent:
            removed["deleted_at"] = _now_iso()
            doc.setdefault("deleted_items", []).append(removed)
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["removed"] = removed
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/deleted/<item_id>/restore", methods=["POST"])
def api_todo_restore_deleted_item(project: str, item_id: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        deleted = doc.setdefault("deleted_items", [])
        idx = _find_item_index(deleted, item_id)
        if idx is None:
            return jsonify({"error": f"Deleted todo item not found: {item_id}"}), 404
        item = deleted.pop(idx)
        item.pop("deleted_at", None)
        item["updated_at"] = _now_iso()
        doc["items"].append(item)
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["restored"] = item
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/deleted/<item_id>", methods=["DELETE"])
def api_todo_permanently_delete_item(project: str, item_id: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        deleted = doc.setdefault("deleted_items", [])
        idx = _find_item_index(deleted, item_id)
        if idx is None:
            return jsonify({"error": f"Deleted todo item not found: {item_id}"}), 404
        removed = deleted.pop(idx)
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["removed"] = removed
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/deleted", methods=["DELETE"])
def api_todo_empty_deleted(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        removed_count = len(doc.get("deleted_items") or [])
        doc["deleted_items"] = []
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["removed"] = removed_count
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/import-markdown", methods=["POST"])
def api_todo_import_markdown(project: str):
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    body = request.get_json(silent=True) or {}
    md_text = str(body.get("markdown") or "")
    default_section = str(body.get("section") or "").strip()
    replace = bool(body.get("replace", False))
    bullets_as_items = bool(body.get("bullets_as_items", True))
    if not md_text.strip():
        return jsonify({"error": "No Markdown content provided."}), 400

    parsed_items, parsed_notes = parse_markdown_to_todo(
        md_text,
        default_section=default_section,
        bullets_as_items=bullets_as_items,
    )

    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        if replace:
            doc["items"] = parsed_items
            if parsed_notes:
                doc["notes"] = parsed_notes
        else:
            doc["items"].extend(parsed_items)
            if parsed_notes:
                existing = doc.get("notes", "").strip()
                doc["notes"] = f"{existing}\n\n{parsed_notes}".strip() if existing else parsed_notes
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["imported_count"] = len(parsed_items)
    return jsonify(payload)


@todo_bp.route("/api/todo/<project>/migrate", methods=["POST"])
def api_todo_migrate(project: str):
    """One-time migration from legacy localStorage scratchpad text."""
    pname = _resolve_project_name(project)
    if not pname:
        return jsonify({"error": "Project name is required."}), 400
    body = request.get_json(silent=True) or {}
    legacy_text = str(body.get("text") or "").strip()
    if not legacy_text:
        return jsonify({"migrated": False, "reason": "empty"})

    with _get_lock(pname):
        doc = _load_doc_unlocked(pname)
        if doc["items"] or doc["notes"].strip():
            # Do not overwrite existing server-side data
            payload = _response_payload(pname, doc)
            payload["migrated"] = False
            payload["reason"] = "already_populated"
            return jsonify(payload)
        parsed_items, parsed_notes = parse_markdown_to_todo(
            legacy_text,
            default_section="",
            bullets_as_items=False,
        )
        doc["items"] = parsed_items
        doc["notes"] = parsed_notes
        _save_doc_unlocked(pname, doc)
    _emit_todo_updated(pname, doc)
    payload = _response_payload(pname, doc)
    payload["migrated"] = True
    return jsonify(payload)
