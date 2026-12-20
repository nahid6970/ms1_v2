#!/usr/bin/env python3
"""Stdio MCP server exposing Gemini CLI automation, vision, browser, and memory tools to Codex CLI."""
from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


SUPPORTED_PROTOCOL_VERSIONS = (
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
)
SERVER_NAME = "gemini_cli_tools"
SERVER_VERSION = "1.0.0"

# Always import sibling gemini_cli without polluting MCP stdout.
_SCRIPT_DIR = Path(__file__).resolve().parent
if str(_SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPT_DIR))

with contextlib.redirect_stdout(io.StringIO()):
    import gemini_cli as gcli


_JSON_TYPE_MAP = {
    "OBJECT": "object",
    "STRING": "string",
    "INTEGER": "integer",
    "NUMBER": "number",
    "BOOLEAN": "boolean",
    "ARRAY": "array",
}


def _convert_schema(node: Any) -> Any:
    """Convert Gemini FunctionDeclaration schema (UPPERCASE types) to standard JSON Schema."""
    if isinstance(node, list):
        return [_convert_schema(item) for item in node]
    if not isinstance(node, dict):
        return node
    out: Dict[str, Any] = {}
    for key, value in node.items():
        if key == "type" and isinstance(value, str):
            out[key] = _JSON_TYPE_MAP.get(value.upper(), value.lower())
        elif key == "properties" and isinstance(value, dict):
            out[key] = {str(prop): _convert_schema(prop_schema) for prop, prop_schema in value.items()}
        elif key == "items":
            out[key] = _convert_schema(value)
        else:
            out[key] = value
    return out


_NATIVE_OVERLAP_TOOLS = {
    "read_file",
    "write_file",
    "replace_file",
    "delete_file",
    "list_directory",
    "search_file",
    "replace_block",
    "insert_after",
    "delete_block",
    "apply_patch",
    "fuzzy_apply_patch",
    "replace_lines",
    "smart_replace_block",
    "verify_file_content",
    "run_shell_command",
    "run_powershell",
}


def _active_cwd() -> Path:
    raw = os.environ.get("GEMINI_CLI_PROJECT_ROOT", "").strip()
    if raw:
        candidate = Path(raw).expanduser()
        if candidate.exists() and candidate.is_dir():
            return candidate.resolve()
    return Path.cwd().resolve()


def _disabled_tools_set() -> set[str]:
    prefs = gcli.load_model_prefs()
    disabled = {str(item) for item in prefs.get("disabled_tools", [])}
    if os.environ.get("CODEX_MCP_NO_MEMORY", "").strip() in {"1", "true", "yes"}:
        disabled.update({"save_memory", "read_memory", "list_memories", "delete_memory"})
    # Keep tools that are useful for automation/vision/browser/memory/search;
    # avoid duplicating Codex's own native shell/patch loop unless requested.
    if os.environ.get("CODEX_MCP_ALL_TOOLS", "").strip() not in {"1", "true", "yes"}:
        disabled.update(_NATIVE_OVERLAP_TOOLS)
    return disabled


def _list_mcp_tools() -> List[Dict[str, Any]]:
    disabled = _disabled_tools_set()
    tools: List[Dict[str, Any]] = []
    for name, decl in gcli.FUNCTIONS.items():
        if name in disabled or name == "request_follow_up":
            continue
        raw_params = decl.get("parameters") or {"type": "object", "properties": {}}
        schema = _convert_schema(raw_params)
        if not isinstance(schema, dict):
            schema = {"type": "object", "properties": {}}
        schema.setdefault("type", "object")
        schema.setdefault("properties", {})
        tools.append(
            {
                "name": name,
                "description": str(decl.get("description") or name),
                "inputSchema": schema,
            }
        )
    return tools


def _extract_image_content(image_path: Path) -> Optional[Dict[str, Any]]:
    if not image_path.exists() or not image_path.is_file():
        return None
    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".bmp": "image/bmp",
    }
    mime_type = mime_map.get(image_path.suffix.lower(), "image/png")
    try:
        data = base64.b64encode(image_path.read_bytes()).decode("ascii")
        return {
            "type": "image",
            "data": data,
            "mimeType": mime_type,
        }
    except Exception as exc:
        sys.stderr.write(f"[{SERVER_NAME}] failed to encode image {image_path}: {exc}\n")
        return None


def _extract_screenshot_path(result_text: str) -> Optional[Path]:
    match = re.search(r"Screenshot captured:\s*(.+?)\s*\(Resolution:", result_text)
    if not match:
        match = re.search(r"Screenshot captured:\s*([^\s(]+)", result_text)
    if not match:
        return None
    return Path(match.group(1).strip())


def _load_tavily_accounts() -> Dict[str, str]:
    password = os.environ.get("GEMINI_ACCOUNTS_PASSWORD") or None
    if not password:
        return {}
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            data = gcli.load_api_accounts(password=password)
        return dict(data.get("tavily_accounts", {}))
    except Exception:
        return {}


def _call_tool(name: str, arguments: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], bool]:
    if name not in gcli.FUNCTIONS:
        return ([{"type": "text", "text": f"Error: unknown tool '{name}'"}], True)

    cwd = _active_cwd()
    tavily_accounts = _load_tavily_accounts() if name == "search_tavily" else {}

    # Capture any stray prints from underlying helpers so stdout stays valid JSON-RPC.
    captured_out = io.StringIO()
    try:
        with contextlib.redirect_stdout(captured_out):
            result_text = str(
                gcli.execute_tool(
                    name,
                    arguments or {},
                    cwd,
                    tavily_accounts=tavily_accounts,
                    current_turn_idx=0,
                )
            )
    except Exception as exc:
        return ([{"type": "text", "text": f"Error executing {name}: {exc}"}], True)

    content: List[Dict[str, Any]] = [{"type": "text", "text": result_text}]
    is_error = result_text.startswith("Error:") or result_text.startswith("Error ")

    if name == "take_screenshot" and not is_error:
        sc_path = _extract_screenshot_path(result_text)
        if sc_path is not None:
            img_block = _extract_image_content(sc_path)
            if img_block is not None:
                content.append(img_block)
    elif name == "inspect_image" and not is_error:
        raw_fp = str((arguments or {}).get("filepath", "")).strip()
        if raw_fp:
            img_block = _extract_image_content(gcli.resolve_path(raw_fp, cwd))
            if img_block is not None:
                content.append(img_block)

    return content, is_error


def _send_message(payload: Dict[str, Any]) -> None:
    line = json.dumps(payload, ensure_ascii=False)
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def _send_result(msg_id: Any, result: Dict[str, Any]) -> None:
    _send_message({"jsonrpc": "2.0", "id": msg_id, "result": result})


def _send_error(msg_id: Any, code: int, message: str) -> None:
    _send_message(
        {
            "jsonrpc": "2.0",
            "id": msg_id,
            "error": {"code": code, "message": message},
        }
    )


def _handle_request(req: Dict[str, Any]) -> None:
    method = str(req.get("method", ""))
    msg_id = req.get("id")
    params = req.get("params") if isinstance(req.get("params"), dict) else {}

    # Notifications have no id and expect no response.
    if msg_id is None:
        return

    if method == "initialize":
        requested = str(params.get("protocolVersion", ""))
        version = requested if requested in SUPPORTED_PROTOCOL_VERSIONS else SUPPORTED_PROTOCOL_VERSIONS[0]
        _send_result(
            msg_id,
            {
                "protocolVersion": version,
                "capabilities": {
                    "tools": {"listChanged": False},
                },
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": SERVER_VERSION,
                },
            },
        )
        return

    if method == "ping":
        _send_result(msg_id, {})
        return

    if method == "tools/list":
        _send_result(msg_id, {"tools": _list_mcp_tools()})
        return

    if method == "tools/call":
        name = str(params.get("name", ""))
        arguments = params.get("arguments")
        if not isinstance(arguments, dict):
            arguments = {}
        content, is_error = _call_tool(name, arguments)
        _send_result(msg_id, {"content": content, "isError": is_error})
        return

    _send_error(msg_id, -32601, f"Method not found: {method}")


def main() -> int:
    # Ensure UTF-8 stdio on Windows.
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            _send_error(None, -32700, f"Parse error: {exc}")
            continue
        if isinstance(req, dict):
            _handle_request(req)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
