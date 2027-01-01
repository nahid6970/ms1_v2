"""Shared live Chromium (CDP) browser backend for Terminal TUI.

Provides a single persistent Chrome/Edge/Chromium instance controlled over
Chrome DevTools Protocol (using a tiny pure-stdlib RFC 6455 WebSocket client
so no extra pip packages like playwright or websocket-client are required).

Both the integrated Chat right-side browser pane AND all AI agents (Gemini,
Codex, Pi, Kiro, or terminal shells via `tui_browser.py`) share the exact
same live browser tabs, cookies, console logs, and network error buffer.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import os
import queue
import re
import shutil
import socket
import struct
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional, Tuple
from urllib.parse import quote, urlparse

import requests
from flask import Blueprint, Response, jsonify, request, stream_with_context

browser_bp = Blueprint("tui_browser", __name__)

_BROWSER_DEPS: Dict[str, Any] = {}


def init_browser_module(**deps: Any) -> None:
    """Inject workspace & Gemini_CLI tool helpers from app.py."""
    _BROWSER_DEPS.clear()
    _BROWSER_DEPS.update(deps)


BASE_DIR = Path(__file__).resolve().parent
BROWSER_PROFILE_DIR = BASE_DIR / "Project_data" / "_browser_profile"
CHAT_UPLOADS_DIR = BASE_DIR / "chat_uploads"

CDP_HOST = "127.0.0.1"
CDP_PORT = int(os.environ.get("TUI_BROWSER_CDP_PORT", "9222"))
_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0
_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

CHAT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Pure-stdlib loopback RFC 6455 WebSocket client for CDP
# ---------------------------------------------------------------------------

class _CDPWebSocket:
    """Minimal thread-safe WebSocket client for local Chrome DevTools Protocol."""

    def __init__(self, ws_url: str, on_event: Any = None, timeout: float = 10.0) -> None:
        parsed = urlparse(ws_url)
        host = parsed.hostname or CDP_HOST
        port = parsed.port or CDP_PORT
        path = parsed.path or "/"
        if parsed.query:
            path += f"?{parsed.query}"

        self._sock = socket.create_connection((host, port), timeout=timeout)
        self._sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        handshake = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self._sock.sendall(handshake.encode("ascii"))

        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                self._sock.close()
                raise RuntimeError("CDP WebSocket closed during handshake.")
            buf += chunk
        header_bytes, leftover = buf.split(b"\r\n\r\n", 1)
        status_line = header_bytes.split(b"\r\n", 1)[0].decode("latin-1", errors="replace")
        if " 101 " not in status_line and not status_line.endswith(" 101"):
            self._sock.close()
            raise RuntimeError(f"CDP WebSocket handshake failed: {status_line}")

        expected_accept = base64.b64encode(
            hashlib.sha1((key + _WS_GUID).encode("ascii")).digest()
        ).decode("ascii")
        header_text = header_bytes.decode("latin-1", errors="replace").lower()
        if expected_accept.lower() not in header_text:
            self._sock.close()
            raise RuntimeError("CDP WebSocket accept key mismatch.")

        self._sock.settimeout(0.5)
        self._buf = bytearray(leftover)
        self._send_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._pending: Dict[int, "queue.Queue[Dict[str, Any]]"] = {}
        self._next_id = 1
        self._closed = False
        self._on_event = on_event
        self._reader = threading.Thread(target=self._read_loop, daemon=True, name="cdp-ws-reader")
        self._reader.start()

    @property
    def closed(self) -> bool:
        return self._closed

    def _recv_exact(self, n: int) -> Optional[bytes]:
        while len(self._buf) < n:
            if self._closed:
                return None
            try:
                chunk = self._sock.recv(65536)
            except socket.timeout:
                continue
            except OSError:
                return None
            if not chunk:
                return None
            self._buf.extend(chunk)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        if self._closed:
            raise RuntimeError("CDP WebSocket is closed.")
        mask = os.urandom(4)
        length = len(payload)
        header = bytearray([0x80 | (opcode & 0x0F)])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        with self._send_lock:
            self._sock.sendall(bytes(header) + masked)

    def _read_loop(self) -> None:
        fragments: List[bytes] = []
        try:
            while not self._closed:
                hdr = self._recv_exact(2)
                if hdr is None:
                    break
                b0, b1 = hdr[0], hdr[1]
                fin = bool(b0 & 0x80)
                opcode = b0 & 0x0F
                masked = bool(b1 & 0x80)
                length = b1 & 0x7F
                if length == 126:
                    ext = self._recv_exact(2)
                    if ext is None:
                        break
                    length = struct.unpack("!H", ext)[0]
                elif length == 127:
                    ext = self._recv_exact(8)
                    if ext is None:
                        break
                    length = struct.unpack("!Q", ext)[0]
                mask_key = self._recv_exact(4) if masked else b""
                if masked and mask_key is None:
                    break
                payload = self._recv_exact(length) if length else b""
                if payload is None:
                    break
                if masked:
                    payload = bytes(b ^ mask_key[i & 3] for i, b in enumerate(payload))

                if opcode == 0x8:  # close
                    break
                if opcode == 0x9:  # ping
                    try:
                        self._send_frame(0xA, payload)
                    except Exception:
                        break
                    continue
                if opcode == 0xA:  # pong
                    continue

                if opcode in (0x1, 0x0):
                    if opcode == 0x1:
                        fragments = [payload]
                    else:
                        fragments.append(payload)
                    if fin:
                        raw = b"".join(fragments)
                        fragments = []
                        try:
                            msg = json.loads(raw.decode("utf-8", errors="replace"))
                        except json.JSONDecodeError:
                            continue
                        if "id" in msg and "method" not in msg:
                            with self._pending_lock:
                                q = self._pending.pop(int(msg["id"]), None)
                            if q is not None:
                                q.put(msg)
                        elif "method" in msg and self._on_event:
                            try:
                                self._on_event(msg["method"], msg.get("params") or {})
                            except Exception:
                                pass
        finally:
            self.close()

    def call(self, method: str, params: Optional[Dict[str, Any]] = None, timeout: float = 15.0) -> Dict[str, Any]:
        if self._closed:
            raise RuntimeError("CDP WebSocket is closed.")
        with self._pending_lock:
            msg_id = self._next_id
            self._next_id += 1
            resp_q: "queue.Queue[Dict[str, Any]]" = queue.Queue(maxsize=1)
            self._pending[msg_id] = resp_q
        payload = json.dumps({"id": msg_id, "method": method, "params": params or {}}, separators=(",", ":")).encode("utf-8")
        try:
            self._send_frame(0x1, payload)
        except Exception:
            with self._pending_lock:
                self._pending.pop(msg_id, None)
            raise
        try:
            msg = resp_q.get(timeout=timeout)
        except queue.Empty as exc:
            with self._pending_lock:
                self._pending.pop(msg_id, None)
            raise TimeoutError(f"CDP call timed out: {method}") from exc
        if msg.get("_closed"):
            raise RuntimeError(f"CDP connection closed during {method}")
        if msg.get("error"):
            err = msg["error"]
            raise RuntimeError(str((err or {}).get("message") or err))
        return msg.get("result") or {}

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            self._sock.close()
        except OSError:
            pass
        with self._pending_lock:
            pending = list(self._pending.values())
            self._pending.clear()
        for q in pending:
            try:
                q.put_nowait({"_closed": True})
            except Exception:
                pass


# ---------------------------------------------------------------------------
# Browser discovery & URL normalization
# ---------------------------------------------------------------------------

def _find_chromium_binary() -> Optional[str]:
    env_bin = str(os.environ.get("TUI_BROWSER_BIN") or "").strip()
    if env_bin and os.path.isfile(env_bin):
        return env_bin
    for name in ("chrome", "google-chrome", "chromium", "chromium-browser", "msedge", "brave"):
        found = shutil.which(name)
        if found:
            return found
    if os.name == "nt":
        candidates = [
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", ""), "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ]
        for path in candidates:
            if path and os.path.isfile(path):
                return path
    return None


def _normalize_url(raw: str) -> str:
    url = str(raw or "").strip()
    if not url:
        return "about:blank"
    if url == "about:blank":
        return url
    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", url):
        return url
    if re.match(r"^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#].*)?$", url, re.IGNORECASE):
        return "http://" + url
    if re.match(r"^:\d+(?:[/?#].*)?$", url):
        return "http://127.0.0.1" + url
    if " " in url or ("." not in url and not url.startswith("http")):
        return f"https://www.google.com/search?q={quote(url)}"
    return "https://" + url


def _detect_local_dev_ports() -> List[Dict[str, Any]]:
    """Find listening localhost ports so the empty browser tab offers quick dev-server links."""
    ports: Dict[int, str] = {}
    try:
        import psutil
        for conn in psutil.net_connections(kind="tcp"):
            if conn.status != psutil.CONN_LISTEN or not conn.laddr:
                continue
            port = int(conn.laddr.port)
            if port < 80 or port in {135, 139, 445, 5040, CDP_PORT}:
                continue
            name = ""
            if conn.pid:
                try:
                    name = psutil.Process(conn.pid).name()
                except Exception:
                    name = ""
            # Skip obvious Windows system services and unprivileged ephemeral RPC ports
            lname = name.lower()
            if lname in {"svchost.exe", "services.exe", "lsass.exe", "wininit.exe", "spoolsv.exe", "system"}:
                continue
            if port >= 49152 and lname not in {"node.exe", "python.exe", "pythonw.exe", "deno.exe", "bun.exe", "vite.exe"}:
                continue
            ports.setdefault(port, name)
    except Exception:
        if os.name == "nt":
            try:
                res = subprocess.run(
                    ["netstat", "-ano", "-p", "TCP"],
                    capture_output=True, text=True, timeout=4, creationflags=_CREATE_NO_WINDOW,
                )
                for line in (res.stdout or "").splitlines():
                    m = re.match(r"\s*TCP\s+[\d.\[\]:*]+:(\d+)\s+\S+\s+LISTENING\s+(\d+)", line)
                    if m:
                        port = int(m.group(1))
                        if 1000 <= port < 49152 and port != CDP_PORT:
                            ports.setdefault(port, "")
            except Exception:
                pass
    preferred = {5577: "Terminal TUI", 5173: "Vite", 5174: "Vite", 3000: "Dev Server", 3001: "Dev Server", 4321: "Astro", 8080: "HTTP"}
    dev_procs = {
        "python.exe", "pythonw.exe", "python", "python3",
        "node.exe", "node", "deno.exe", "bun.exe", "vite.exe",
        "go.exe", "java.exe", "ruby.exe", "php.exe", "nginx.exe",
        "caddy.exe", "uvicorn.exe", "flask.exe", "dotnet.exe",
        "radarr.console.exe", "sonarr.console.exe", "prowlarr.console.exe",
        "jackettconsole.exe", "lidarr.console.exe", "readarr.console.exe",
        "qbittorrent.exe", "jellyfin.exe", "plex.exe",
    }
    system_procs = {
        "tailscaled.exe", "asus_framework.exe", "armourysocketserver.exe",
        "armouryhtmldebugserver.exe", "rogliveservice.exe", "kdeconnectd.exe",
        "acpowernotification.exe", "lightingservice.exe", "asuscertservice.exe",
        "nvidia web helper.exe", "nvcontainer.exe", "steam.exe", "steamservice.exe",
        "spotify.exe", "discord.exe", "syncthing.exe", "ollama.exe",
    }
    out = []
    for port in sorted(ports):
        proc_name = ports[port] or ""
        lname = proc_name.lower()
        if port in preferred or lname in dev_procs:
            group = "apps"
        elif lname in system_procs:
            group = "system"
        else:
            group = "system" if port >= 32768 else "apps"
        out.append({
            "port": port,
            "url": f"http://127.0.0.1:{port}",
            "label": preferred.get(port) or proc_name or f"Port {port}",
            "group": group,
        })
    out.sort(key=lambda item: (0 if item["group"] == "apps" else 1, item["port"]))
    return out[:28]


# ---------------------------------------------------------------------------
# Snapshot & Element Inspection JS payloads
# ---------------------------------------------------------------------------

_SNAPSHOT_JS = r"""(() => {
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) return false;
    return true;
  };
  const labelFor = (el) => {
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (aria) return aria;
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl && lbl.innerText.trim()) return lbl.innerText.trim();
    }
    const ph = (el.getAttribute('placeholder') || '').trim();
    const title = (el.getAttribute('title') || '').trim();
    const txt = (el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
    return (txt || ph || title || el.getAttribute('name') || '').slice(0, 110);
  };
  const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="combobox"], [contenteditable="true"]';
  const nodes = [...document.querySelectorAll(selector)];
  const elements = [];
  let idx = 1;
  for (const el of nodes) {
    if (elements.length >= 140) break;
    if (!isVisible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && type === 'hidden') continue;
    const ref = 'e' + idx++;
    el.setAttribute('data-tui-ref', ref);
    const r = el.getBoundingClientRect();
    const role = (el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'textarea' ? 'textbox' : tag === 'select' ? 'combobox' : tag === 'input' ? (type || 'textbox') : tag)).toLowerCase();
    const rec = {
      ref,
      tag,
      role,
      name: labelFor(el),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    };
    if (tag === 'a' && el.getAttribute('href')) rec.href = el.href.slice(0, 180);
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && el.value) rec.value = String(el.value).slice(0, 120);
    if (el.getAttribute('placeholder')) rec.placeholder = el.getAttribute('placeholder').slice(0, 80);
    elements.push(rec);
  }
  const text = (document.body ? document.body.innerText : '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
  return {
    url: location.href,
    title: document.title || '',
    scrollX: Math.round(window.scrollX),
    scrollY: Math.round(window.scrollY),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    elements,
    text,
  };
})()"""

_INSPECT_POINT_JS_TMPL = r"""(() => {
  const x = __X__, y = __Y__;
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const cssPath = (node) => {
    if (!node || node.nodeType !== 1) return '';
    if (node.id) return '#' + CSS.escape(node.id);
    const parts = [];
    let cur = node;
    while (cur && cur.nodeType === 1 && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      const cls = [...cur.classList].filter(c => c && !/^\d/.test(c) && c.length < 40).slice(0, 2);
      if (cls.length) part += '.' + cls.map(c => CSS.escape(c)).join('.');
      const parent = cur.parentElement;
      if (parent) {
        const sibs = [...parent.children].filter(c => c.tagName === cur.tagName);
        if (sibs.length > 1) part += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(' > ');
  };
  const r = el.getBoundingClientRect();
  const st = getComputedStyle(el);
  return {
    url: location.href,
    title: document.title || '',
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute('role') || '',
    selector: cssPath(el),
    text: (el.innerText || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 260),
    outerHTML: String(el.outerHTML || '').slice(0, 900),
    rect: { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.round(r.width), height: Math.round(r.height) },
    styles: {
      display: st.display,
      color: st.color,
      background: st.backgroundColor,
      fontSize: st.fontSize,
    },
  };
})()"""

_HOVER_POINT_JS_TMPL = r"""(() => {
  const el = document.elementFromPoint(__X__, __Y__);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cls = [...el.classList].filter(c => c && !/^\d/.test(c) && c.length < 30).slice(0, 2);
  const label = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls.length ? '.' + cls.join('.') : '');
  return {
    label,
    rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
})()"""


# ---------------------------------------------------------------------------
# BrowserManager
# ---------------------------------------------------------------------------

class BrowserManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._proc: Optional[subprocess.Popen] = None
        self._headless: bool = True
        self._active_target_id: str = ""
        self._cdp: Optional[_CDPWebSocket] = None
        self._cdp_target_id: str = ""
        self._viewport: Tuple[int, int, bool] = (1280, 820, False)
        self._console_logs: Dict[str, List[Dict[str, Any]]] = {}
        self._network_logs: Dict[str, List[Dict[str, Any]]] = {}
        self._screencast_cond = threading.Condition()
        self._screencast_subscribers = 0
        self._screencast_active = False
        self._latest_frame: Optional[Dict[str, Any]] = None
        self._frame_seq = 0
        self._last_error = ""

    def _cdp_http(self, path: str, method: str = "GET", timeout: float = 3.0) -> Any:
        url = f"http://{CDP_HOST}:{CDP_PORT}{path}"
        if method == "PUT":
            res = requests.put(url, timeout=timeout)
            if res.status_code == 405:
                res = requests.get(url, timeout=timeout)
        elif method == "DELETE":
            res = requests.delete(url, timeout=timeout)
        else:
            res = requests.get(url, timeout=timeout)
        res.raise_for_status()
        if res.headers.get("content-type", "").startswith("application/json"):
            return res.json()
        return res.text

    def is_reachable(self) -> bool:
        try:
            self._cdp_http("/json/version", timeout=0.9)
            return True
        except Exception:
            return False

    def _list_raw_targets(self) -> List[Dict[str, Any]]:
        try:
            raw = self._cdp_http("/json/list", timeout=2.5)
        except Exception:
            return []
        if not isinstance(raw, list):
            return []
        out = []
        for t in raw:
            if not isinstance(t, dict) or t.get("type") != "page":
                continue
            url = str(t.get("url") or "")
            if url.startswith(("devtools://", "chrome-extension://", "chrome://omnibox")):
                continue
            out.append(t)
        return out

    def launch(self, headless: bool = True, url: str = "about:blank") -> Dict[str, Any]:
        with self._lock:
            norm_url = _normalize_url(url)
            if self.is_reachable():
                # If caller explicitly switches headless <-> visible window for our managed process, restart it
                if self._proc is not None and self._proc.poll() is None and self._headless != bool(headless):
                    self.stop()
                    time.sleep(0.35)
                else:
                    if norm_url and norm_url != "about:blank":
                        self.navigate(norm_url)
                    return self.status()

            binary = _find_chromium_binary()
            if not binary:
                raise RuntimeError("No Chrome, Edge, or Brave executable found. Set TUI_BROWSER_BIN to your browser path.")

            BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
            args = [
                binary,
                f"--remote-debugging-port={CDP_PORT}",
                f"--remote-debugging-address={CDP_HOST}",
                f"--user-data-dir={BROWSER_PROFILE_DIR}",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-session-crashed-bubble",
                "--disable-background-timer-throttling",
                "--disable-renderer-backgrounding",
                f"--window-size={self._viewport[0]},{self._viewport[1]}",
            ]
            if headless:
                args.append("--headless=new")
            args.append(norm_url)

            kwargs: Dict[str, Any] = {
                "stdin": subprocess.DEVNULL,
                "stdout": subprocess.DEVNULL,
                "stderr": subprocess.DEVNULL,
            }
            if headless and os.name == "nt":
                kwargs["creationflags"] = _CREATE_NO_WINDOW
            elif os.name != "nt":
                kwargs["start_new_session"] = True

            self._proc = subprocess.Popen(args, **kwargs)
            self._headless = bool(headless)
            self._last_error = ""

            deadline = time.monotonic() + 12.0
            while time.monotonic() < deadline:
                if self._proc.poll() is not None:
                    raise RuntimeError(f"Browser exited prematurely with code {self._proc.returncode}.")
                if self.is_reachable():
                    break
                time.sleep(0.2)
            else:
                raise TimeoutError("Timed out waiting for Chrome DevTools Protocol port.")

            targets = self._list_raw_targets()
            if targets:
                self._active_target_id = str(targets[0]["id"])
                self._ensure_cdp(self._active_target_id)
            return self.status()

    def stop(self) -> None:
        with self._lock:
            self._detach_cdp()
            if self._proc is not None:
                if self._proc.poll() is None:
                    if os.name == "nt":
                        try:
                            subprocess.run(
                                ["taskkill", "/T", "/F", "/PID", str(self._proc.pid)],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=_CREATE_NO_WINDOW, timeout=5,
                            )
                        except Exception:
                            pass
                    if self._proc.poll() is None:
                        try:
                            self._proc.terminate()
                            self._proc.wait(timeout=2)
                        except Exception:
                            try:
                                self._proc.kill()
                            except Exception:
                                pass
                self._proc = None
            self._active_target_id = ""
            self._screencast_active = False

    def _detach_cdp(self) -> None:
        if self._cdp is not None:
            try:
                self._cdp.close()
            except Exception:
                pass
        self._cdp = None
        self._cdp_target_id = ""
        self._screencast_active = False

    def _on_cdp_event(self, target_id: str, method: str, params: Dict[str, Any]) -> None:
        if method == "Runtime.consoleAPICalled":
            level = str(params.get("type") or "log")
            args = params.get("args") or []
            parts = []
            for a in args[:6]:
                if not isinstance(a, dict):
                    continue
                if "value" in a:
                    parts.append(str(a["value"]))
                elif a.get("description"):
                    parts.append(str(a["description"]))
                elif a.get("type"):
                    parts.append(f"[{a['type']}]")
            text = " ".join(parts).strip()[:600]
            if text:
                logs = self._console_logs.setdefault(target_id, [])
                logs.append({"ts": time.time(), "level": level, "text": text})
                if len(logs) > 200:
                    del logs[:-200]
        elif method == "Runtime.exceptionThrown":
            details = params.get("exceptionDetails") or {}
            exc = details.get("exception") or {}
            text = str(exc.get("description") or details.get("text") or "Uncaught exception")[:600]
            logs = self._console_logs.setdefault(target_id, [])
            logs.append({"ts": time.time(), "level": "error", "text": text})
            if len(logs) > 200:
                del logs[:-200]
        elif method == "Network.responseReceived":
            resp = params.get("response") or {}
            status = int(resp.get("status") or 0)
            if status >= 400:
                logs = self._network_logs.setdefault(target_id, [])
                logs.append({
                    "ts": time.time(),
                    "status": status,
                    "url": str(resp.get("url") or "")[:300],
                    "statusText": str(resp.get("statusText") or ""),
                    "resourceType": str(params.get("type") or ""),
                })
                if len(logs) > 150:
                    del logs[:-150]
        elif method == "Network.loadingFailed":
            err_text = str(params.get("errorText") or "Failed")
            if params.get("canceled"):
                return
            logs = self._network_logs.setdefault(target_id, [])
            logs.append({
                "ts": time.time(),
                "status": 0,
                "url": "",
                "statusText": err_text[:200],
                "resourceType": str(params.get("type") or ""),
            })
            if len(logs) > 150:
                del logs[:-150]
        elif method == "Page.screencastFrame":
            session_id = params.get("sessionId")
            data = str(params.get("data") or "")
            meta = params.get("metadata") or {}
            if data and target_id == self._cdp_target_id:
                with self._screencast_cond:
                    self._frame_seq += 1
                    self._latest_frame = {
                        "seq": self._frame_seq,
                        "data": data,
                        "width": int(meta.get("deviceWidth") or self._viewport[0]),
                        "height": int(meta.get("deviceHeight") or self._viewport[1]),
                        "target_id": target_id,
                    }
                    self._screencast_cond.notify_all()
            if session_id is not None and self._cdp is not None and not self._cdp.closed:
                # Ack in a lightweight helper so the WS reader loop never blocks on its own response
                cdp_ref = self._cdp
                def _ack() -> None:
                    try:
                        cdp_ref.call("Page.screencastFrameAck", {"sessionId": session_id}, timeout=2.0)
                    except Exception:
                        pass
                threading.Thread(target=_ack, daemon=True).start()

    def _ensure_cdp(self, target_id: Optional[str] = None) -> Tuple[_CDPWebSocket, str]:
        with self._lock:
            if not self.is_reachable():
                self.launch(headless=self._headless)
            targets = self._list_raw_targets()
            if not targets:
                new_t = self._cdp_http("/json/new?about:blank", method="PUT")
                targets = [new_t] if isinstance(new_t, dict) else []
            if not targets:
                raise RuntimeError("No browser page targets available.")

            wanted = str(target_id or self._active_target_id or "")
            target = next((t for t in targets if str(t.get("id")) == wanted), None) or targets[0]
            tid = str(target["id"])
            self._active_target_id = tid

            if self._cdp is not None and not self._cdp.closed and self._cdp_target_id == tid:
                return self._cdp, tid

            self._detach_cdp()
            ws_url = str(target.get("webSocketDebuggerUrl") or "")
            if not ws_url:
                raise RuntimeError("Target does not expose a WebSocket debugger URL.")
            conn = _CDPWebSocket(ws_url, on_event=lambda m, p: self._on_cdp_event(tid, m, p))
            self._cdp = conn
            self._cdp_target_id = tid
            for domain in ("Page", "Runtime", "Network"):
                try:
                    conn.call(f"{domain}.enable", timeout=5.0)
                except Exception:
                    pass
            try:
                w, h, mob = self._viewport
                conn.call("Emulation.setDeviceMetricsOverride", {
                    "width": w, "height": h, "deviceScaleFactor": 1, "mobile": mob,
                }, timeout=4.0)
            except Exception:
                pass
            if self._screencast_subscribers > 0:
                self._start_screencast_locked()
            return conn, tid

    def _start_screencast_locked(self) -> None:
        if self._cdp is None or self._cdp.closed or self._screencast_active:
            return
        try:
            self._cdp.call("Page.startScreencast", {
                "format": "jpeg",
                "quality": 72,
                "maxWidth": self._viewport[0],
                "maxHeight": self._viewport[1],
                "everyNthFrame": 1,
            }, timeout=4.0)
            self._screencast_active = True
        except Exception:
            self._screencast_active = False

    def _stop_screencast_locked(self) -> None:
        if self._cdp is None or self._cdp.closed or not self._screencast_active:
            self._screencast_active = False
            return
        try:
            self._cdp.call("Page.stopScreencast", timeout=2.0)
        except Exception:
            pass
        self._screencast_active = False

    def _error_count(self, target_id: str) -> int:
        c_errs = sum(1 for item in self._console_logs.get(target_id, []) if item.get("level") == "error")
        n_errs = len(self._network_logs.get(target_id, []))
        return c_errs + n_errs

    def tabs(self) -> List[Dict[str, Any]]:
        if not self.is_reachable():
            return []
        raw = self._list_raw_targets()
        if raw and not any(str(t.get("id")) == self._active_target_id for t in raw):
            self._active_target_id = str(raw[0]["id"])
        return [
            {
                "id": str(t.get("id") or ""),
                "title": str(t.get("title") or t.get("url") or "New Tab"),
                "url": str(t.get("url") or "about:blank"),
                "active": str(t.get("id") or "") == self._active_target_id,
                "error_count": self._error_count(str(t.get("id") or "")),
            }
            for t in raw
        ]

    def status(self) -> Dict[str, Any]:
        reachable = self.is_reachable()
        tab_list = self.tabs() if reachable else []
        active = next((t for t in tab_list if t["active"]), tab_list[0] if tab_list else None)
        return {
            "running": reachable,
            "managed": bool(self._proc is not None and self._proc.poll() is None),
            "headless": self._headless,
            "cdp_port": CDP_PORT,
            "binary": _find_chromium_binary() or "",
            "viewport": {"width": self._viewport[0], "height": self._viewport[1], "mobile": self._viewport[2]},
            "active_tab": active,
            "tab_count": len(tab_list),
            "error_count": active["error_count"] if active else 0,
            "last_error": self._last_error,
        }

    def new_tab(self, url: str = "about:blank") -> Dict[str, Any]:
        with self._lock:
            if not self.is_reachable():
                self.launch(headless=self._headless, url=url)
                return self.status()
            norm = _normalize_url(url)
            created = self._cdp_http(f"/json/new?{quote(norm, safe=':/?&=+#%')}", method="PUT")
            tid = str((created or {}).get("id") or "")
            if tid:
                self._active_target_id = tid
                self._ensure_cdp(tid)
            return self.status()

    def activate_tab(self, target_id: str) -> Dict[str, Any]:
        with self._lock:
            try:
                self._cdp_http(f"/json/activate/{quote(target_id, safe='')}", method="GET", timeout=2.0)
            except Exception:
                pass
            self._ensure_cdp(target_id)
            return self.status()

    def close_tab(self, target_id: str) -> Dict[str, Any]:
        with self._lock:
            if target_id == self._cdp_target_id:
                self._detach_cdp()
            self._console_logs.pop(target_id, None)
            self._network_logs.pop(target_id, None)
            try:
                self._cdp_http(f"/json/close/{quote(target_id, safe='')}", method="GET", timeout=2.0)
            except Exception:
                pass
            remaining = self._list_raw_targets()
            if remaining:
                self._active_target_id = str(remaining[0]["id"])
                if self._screencast_subscribers > 0:
                    self._ensure_cdp(self._active_target_id)
            else:
                self._active_target_id = ""
            return self.status()

    def navigate(self, url: str, target_id: Optional[str] = None) -> Dict[str, Any]:
        norm = _normalize_url(url)
        conn, tid = self._ensure_cdp(target_id)
        conn.call("Page.navigate", {"url": norm}, timeout=15.0)
        return {"ok": True, "url": norm, "target_id": tid}

    def history(self, action: str, target_id: Optional[str] = None) -> Dict[str, Any]:
        conn, tid = self._ensure_cdp(target_id)
        if action == "reload":
            conn.call("Page.reload", {"ignoreCache": False}, timeout=10.0)
            return {"ok": True, "action": action, "target_id": tid}
        hist = conn.call("Page.getNavigationHistory", timeout=5.0)
        idx = int(hist.get("currentIndex") or 0)
        entries = hist.get("entries") or []
        next_idx = idx - 1 if action == "back" else idx + 1
        if 0 <= next_idx < len(entries):
            conn.call("Page.navigateToHistoryEntry", {"entryId": entries[next_idx]["id"]}, timeout=10.0)
        return {"ok": True, "action": action, "target_id": tid}

    def set_viewport(self, width: int, height: int, mobile: bool = False, target_id: Optional[str] = None) -> Dict[str, Any]:
        w = max(320, min(2560, int(width)))
        h = max(320, min(1600, int(height)))
        with self._lock:
            self._viewport = (w, h, bool(mobile))
            conn, tid = self._ensure_cdp(target_id)
            conn.call("Emulation.setDeviceMetricsOverride", {
                "width": w, "height": h, "deviceScaleFactor": 1, "mobile": bool(mobile),
            }, timeout=5.0)
            if self._screencast_active:
                self._stop_screencast_locked()
                self._start_screencast_locked()
        return {"ok": True, "width": w, "height": h, "mobile": bool(mobile), "target_id": tid}

    def eval_js(self, expression: str, target_id: Optional[str] = None) -> Any:
        conn, _tid = self._ensure_cdp(target_id)
        res = conn.call("Runtime.evaluate", {
            "expression": expression,
            "returnByValue": True,
            "awaitPromise": True,
        }, timeout=15.0)
        if res.get("exceptionDetails"):
            detail = (res["exceptionDetails"].get("exception") or {}).get("description") or res["exceptionDetails"].get("text")
            raise RuntimeError(str(detail or "JavaScript evaluation error"))
        return (res.get("result") or {}).get("value")

    def snapshot(self, target_id: Optional[str] = None) -> Dict[str, Any]:
        data = self.eval_js(_SNAPSHOT_JS, target_id) or {}
        elems = data.get("elements") or []
        lines = [f"Page: {data.get('title') or '(untitled)'} — {data.get('url') or ''}"]
        if elems:
            lines.append("Interactive elements:")
            for el in elems:
                label = el.get("name") or ""
                extra = f' value="{el["value"]}"' if el.get("value") else ""
                href = f' -> {el["href"]}' if el.get("href") else ""
                dis = " [disabled]" if el.get("disabled") else ""
                lines.append(f'[@{el["ref"]}] {el["role"]} "{label}"{extra}{href}{dis}')
        else:
            lines.append("(No visible interactive elements found.)")
        text = str(data.get("text") or "").strip()
        if text:
            lines.append("\nVisible text:\n" + text[:2500])
        data["formatted"] = "\n".join(lines)
        return data

    def _resolve_element_center(self, ref: str = "", selector: str = "", target_id: Optional[str] = None) -> Tuple[float, float, Dict[str, Any]]:
        clean_ref = str(ref or "").strip().lstrip("@")
        if clean_ref:
            js_sel = f'[data-tui-ref="{clean_ref}"]'
        elif selector:
            js_sel = str(selector)
        else:
            raise ValueError("Provide a ref (e.g. @e1) or CSS selector.")
        expr = f"""(() => {{
          const el = document.querySelector({json.dumps(js_sel)});
          if (!el) return null;
          el.scrollIntoView({{ block: 'center', inline: 'center' }});
          const r = el.getBoundingClientRect();
          return {{ x: r.x + r.width / 2, y: r.y + r.height / 2, tag: el.tagName.toLowerCase(), selector: {json.dumps(js_sel)} }};
        }})()"""
        info = self.eval_js(expr, target_id)
        if not info:
            raise LookupError(f"Element not found: {ref or selector}")
        return float(info["x"]), float(info["y"]), info

    def click(self, ref: str = "", selector: str = "", x: Optional[float] = None, y: Optional[float] = None, target_id: Optional[str] = None) -> Dict[str, Any]:
        conn, tid = self._ensure_cdp(target_id)
        if x is not None and y is not None and not ref and not selector:
            cx, cy, info = float(x), float(y), {"x": float(x), "y": float(y)}
        else:
            cx, cy, info = self._resolve_element_center(ref=ref, selector=selector, target_id=tid)
        for ev_type in ("mousePressed", "mouseReleased"):
            conn.call("Input.dispatchMouseEvent", {
                "type": ev_type, "x": cx, "y": cy, "button": "left", "clickCount": 1,
            }, timeout=5.0)
        return {"ok": True, "clicked": info, "target_id": tid}

    def type_text(self, text: str, ref: str = "", selector: str = "", clear: bool = False, submit: bool = False, target_id: Optional[str] = None) -> Dict[str, Any]:
        conn, tid = self._ensure_cdp(target_id)
        if ref or selector:
            clean_ref = str(ref or "").strip().lstrip("@")
            js_sel = f'[data-tui-ref="{clean_ref}"]' if clean_ref else str(selector)
            ok = self.eval_js(f"""(() => {{
              const el = document.querySelector({json.dumps(js_sel)});
              if (!el) return false;
              el.scrollIntoView({{ block: 'center' }});
              el.focus();
              if ({'true' if clear else 'false'} && 'value' in el) {{
                el.value = '';
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
              }}
              return true;
            }})()""", tid)
            if not ok:
                raise LookupError(f"Element not found: {ref or selector}")
        if text:
            conn.call("Input.insertText", {"text": str(text)}, timeout=8.0)
        if submit:
            for ev_type in ("keyDown", "keyUp"):
                conn.call("Input.dispatchKeyEvent", {
                    "type": ev_type, "key": "Enter", "code": "Enter",
                    "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13,
                    **({"text": "\r"} if ev_type == "keyDown" else {}),
                }, timeout=5.0)
        return {"ok": True, "target_id": tid}

    def select_option(self, value: str, ref: str = "", selector: str = "", target_id: Optional[str] = None) -> Dict[str, Any]:
        clean_ref = str(ref or "").strip().lstrip("@")
        js_sel = f'[data-tui-ref="{clean_ref}"]' if clean_ref else str(selector)
        if not js_sel:
            raise ValueError("Provide a ref or CSS selector.")
        ok = self.eval_js(f"""(() => {{
          const el = document.querySelector({json.dumps(js_sel)});
          if (!el || el.tagName.toLowerCase() !== 'select') return false;
          const wanted = {json.dumps(str(value))};
          const opt = [...el.options].find(o => o.value === wanted || o.text.trim().toLowerCase() === wanted.toLowerCase());
          el.value = opt ? opt.value : wanted;
          el.dispatchEvent(new Event('input', {{ bubbles: true }}));
          el.dispatchEvent(new Event('change', {{ bubbles: true }}));
          return true;
        }})()""", target_id)
        if not ok:
            raise LookupError(f"Select element not found: {ref or selector}")
        return {"ok": True}

    def dispatch_mouse(self, payload: Dict[str, Any], target_id: Optional[str] = None) -> None:
        conn, _tid = self._ensure_cdp(target_id)
        ev_type = str(payload.get("type") or "mousePressed")
        params: Dict[str, Any] = {
            "type": ev_type,
            "x": float(payload.get("x") or 0),
            "y": float(payload.get("y") or 0),
        }
        if ev_type == "mouseWheel":
            params["deltaX"] = float(payload.get("deltaX") or 0)
            params["deltaY"] = float(payload.get("deltaY") or 0)
        else:
            params["button"] = str(payload.get("button") or "left")
            params["clickCount"] = int(payload.get("clickCount") or 1)
            params["modifiers"] = int(payload.get("modifiers") or 0)
        conn.call("Input.dispatchMouseEvent", params, timeout=4.0)

    def dispatch_key(self, payload: Dict[str, Any], target_id: Optional[str] = None) -> None:
        conn, _tid = self._ensure_cdp(target_id)
        if payload.get("insertText"):
            conn.call("Input.insertText", {"text": str(payload["insertText"])}, timeout=4.0)
            return
        ev_type = str(payload.get("type") or "keyDown")
        params: Dict[str, Any] = {"type": ev_type}
        for k in ("key", "code", "text"):
            if payload.get(k) is not None:
                params[k] = str(payload[k])
        if payload.get("keyCode"):
            kc = int(payload["keyCode"])
            params["windowsVirtualKeyCode"] = kc
            params["nativeVirtualKeyCode"] = kc
        if payload.get("modifiers"):
            params["modifiers"] = int(payload["modifiers"])
        conn.call("Input.dispatchKeyEvent", params, timeout=4.0)

    def screenshot(
        self,
        target_id: Optional[str] = None,
        fmt: str = "png",
        clip: Optional[Dict[str, Any]] = None,
        save: bool = False,
        label: str = "browser",
    ) -> Dict[str, Any]:
        conn, tid = self._ensure_cdp(target_id)
        clean_fmt = "jpeg" if fmt == "jpeg" else "png"
        params: Dict[str, Any] = {"format": clean_fmt}
        if clean_fmt == "jpeg":
            params["quality"] = 85
        if isinstance(clip, dict) and clip.get("width", 0) > 2 and clip.get("height", 0) > 2:
            params["clip"] = {
                "x": max(0, float(clip.get("x") or 0)),
                "y": max(0, float(clip.get("y") or 0)),
                "width": float(clip["width"]),
                "height": float(clip["height"]),
                "scale": 1,
            }
        res = conn.call("Page.captureScreenshot", params, timeout=12.0)
        b64 = str(res.get("data") or "")
        if save and b64:
            CHAT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
            safe_lbl = re.sub(r"[^A-Za-z0-9._-]+", "_", label).strip("_") or "browser"
            fname = f"{int(time.time())}_{uuid.uuid4().hex[:6]}_{safe_lbl}.{clean_fmt}"
            dest = CHAT_UPLOADS_DIR / fname
            raw = base64.b64decode(b64)
            dest.write_bytes(raw)
            return {
                "target_id": tid,
                "attachment": {
                    "type": "image",
                    "name": f"{safe_lbl}.{clean_fmt}",
                    "url": f"/api/chat/uploads/{fname}",
                    "path": str(dest),
                    "mime": f"image/{clean_fmt}",
                    "size": len(raw),
                },
            }
        return {"target_id": tid, "format": clean_fmt, "mime": f"image/{clean_fmt}", "data": b64}

    def inspect_point(self, x: float, y: float, target_id: Optional[str] = None) -> Dict[str, Any]:
        expr = _INSPECT_POINT_JS_TMPL.replace("__X__", repr(float(x))).replace("__Y__", repr(float(y)))
        info = self.eval_js(expr, target_id)
        if not info:
            raise LookupError("No element found at that position.")
        att = None
        rect = info.get("rect") or {}
        if rect.get("width", 0) >= 8 and rect.get("height", 0) >= 8:
            try:
                clip = {
                    "x": max(0, rect["x"] - 8),
                    "y": max(0, rect["y"] - 8),
                    "width": min(self._viewport[0], rect["width"] + 16),
                    "height": min(self._viewport[1], rect["height"] + 16),
                }
                shot = self.screenshot(target_id=target_id, fmt="png", clip=clip, save=True, label="element")
                att = shot.get("attachment")
            except Exception:
                att = None
        tid = target_id or self._active_target_id
        recent_errors = [l for l in self._console_logs.get(tid, []) if l.get("level") == "error"][-5:]
        return {"element": info, "attachment": att, "recent_errors": recent_errors}

    def hover_point(self, x: float, y: float, target_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        expr = _HOVER_POINT_JS_TMPL.replace("__X__", repr(float(x))).replace("__Y__", repr(float(y)))
        return self.eval_js(expr, target_id)

    def get_console(self, target_id: Optional[str] = None, clear: bool = False) -> List[Dict[str, Any]]:
        tid = target_id or self._active_target_id
        items = list(self._console_logs.get(tid, []))
        if clear and tid in self._console_logs:
            self._console_logs[tid] = []
        return items

    def get_network(self, target_id: Optional[str] = None, clear: bool = False) -> List[Dict[str, Any]]:
        tid = target_id or self._active_target_id
        items = list(self._network_logs.get(tid, []))
        if clear and tid in self._network_logs:
            self._network_logs[tid] = []
        return items

    def stream_screencast(self, target_id: Optional[str] = None) -> Generator[str, None, None]:
        with self._lock:
            self._screencast_subscribers += 1
            try:
                self._ensure_cdp(target_id)
                self._start_screencast_locked()
            except Exception as exc:
                self._screencast_subscribers = max(0, self._screencast_subscribers - 1)
                yield f"event: error\ndata: {json.dumps({'message': str(exc)})}\n\n"
                return

        last_seq = 0
        last_meta_at = 0.0
        try:
            # Push one initial frame immediately so the canvas isn't blank while waiting for DOM repaint
            try:
                shot = self.screenshot(target_id=target_id, fmt="jpeg")
                init_payload = {
                    "data": shot["data"],
                    "width": self._viewport[0],
                    "height": self._viewport[1],
                    "target_id": shot["target_id"],
                }
                yield f"event: frame\ndata: {json.dumps(init_payload)}\n\n"
            except Exception:
                pass

            while True:
                now = time.monotonic()
                if now - last_meta_at >= 1.2:
                    st = self.status()
                    yield f"event: state\ndata: {json.dumps({'status': st, 'tabs': self.tabs()})}\n\n"
                    last_meta_at = now
                with self._screencast_cond:
                    if self._latest_frame and self._latest_frame["seq"] > last_seq:
                        frame = self._latest_frame
                        last_seq = frame["seq"]
                    else:
                        self._screencast_cond.wait(timeout=0.8)
                        frame = self._latest_frame if (self._latest_frame and self._latest_frame["seq"] > last_seq) else None
                        if frame:
                            last_seq = frame["seq"]
                if frame:
                    yield f"event: frame\ndata: {json.dumps(frame)}\n\n"
        finally:
            with self._lock:
                self._screencast_subscribers = max(0, self._screencast_subscribers - 1)
                if self._screencast_subscribers == 0:
                    self._stop_screencast_locked()


_MANAGER = BrowserManager()


# ---------------------------------------------------------------------------
# Flask routes (/api/browser/*)
# ---------------------------------------------------------------------------

def _err(exc: Exception, code: int = 500):
    return jsonify({"error": str(exc)}), code


@browser_bp.route("/api/browser/status", methods=["GET"])
def api_browser_status():
    return jsonify({"status": _MANAGER.status(), "tabs": _MANAGER.tabs()})


@browser_bp.route("/api/browser/launch", methods=["POST"])
def api_browser_launch():
    data = request.get_json(silent=True) or {}
    try:
        st = _MANAGER.launch(headless=bool(data.get("headless", True)), url=str(data.get("url") or "about:blank"))
        return jsonify({"status": st, "tabs": _MANAGER.tabs()})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/stop", methods=["POST"])
def api_browser_stop():
    _MANAGER.stop()
    return jsonify({"ok": True, "status": _MANAGER.status()})


@browser_bp.route("/api/browser/tabs", methods=["GET"])
def api_browser_tabs():
    return jsonify({"tabs": _MANAGER.tabs(), "status": _MANAGER.status()})


@browser_bp.route("/api/browser/tabs/new", methods=["POST"])
def api_browser_tab_new():
    data = request.get_json(silent=True) or {}
    try:
        st = _MANAGER.new_tab(str(data.get("url") or "about:blank"))
        return jsonify({"status": st, "tabs": _MANAGER.tabs()})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/tabs/<target_id>/activate", methods=["POST"])
def api_browser_tab_activate(target_id: str):
    try:
        st = _MANAGER.activate_tab(target_id)
        return jsonify({"status": st, "tabs": _MANAGER.tabs()})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/tabs/<target_id>", methods=["DELETE"])
def api_browser_tab_close(target_id: str):
    try:
        st = _MANAGER.close_tab(target_id)
        return jsonify({"status": st, "tabs": _MANAGER.tabs()})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/navigate", methods=["POST"])
def api_browser_navigate():
    data = request.get_json(silent=True) or {}
    try:
        res = _MANAGER.navigate(str(data.get("url") or "about:blank"), data.get("target_id"))
        return jsonify({**res, "tabs": _MANAGER.tabs(), "status": _MANAGER.status()})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/history", methods=["POST"])
def api_browser_history():
    data = request.get_json(silent=True) or {}
    action = str(data.get("action") or "reload")
    if action not in {"back", "forward", "reload"}:
        return jsonify({"error": "Invalid action"}), 400
    try:
        return jsonify(_MANAGER.history(action, data.get("target_id")))
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/viewport", methods=["POST"])
def api_browser_viewport():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(_MANAGER.set_viewport(
            width=int(data.get("width") or 1280),
            height=int(data.get("height") or 820),
            mobile=bool(data.get("mobile", False)),
            target_id=data.get("target_id"),
        ))
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/snapshot", methods=["GET"])
def api_browser_snapshot():
    try:
        return jsonify(_MANAGER.snapshot(request.args.get("target_id") or None))
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/click", methods=["POST"])
def api_browser_click():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(_MANAGER.click(
            ref=str(data.get("ref") or ""),
            selector=str(data.get("selector") or ""),
            x=data.get("x"),
            y=data.get("y"),
            target_id=data.get("target_id"),
        ))
    except LookupError as exc:
        return _err(exc, 404)
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/type", methods=["POST"])
def api_browser_type():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(_MANAGER.type_text(
            text=str(data.get("text") or ""),
            ref=str(data.get("ref") or ""),
            selector=str(data.get("selector") or ""),
            clear=bool(data.get("clear", False)),
            submit=bool(data.get("submit", False)),
            target_id=data.get("target_id"),
        ))
    except LookupError as exc:
        return _err(exc, 404)
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/select", methods=["POST"])
def api_browser_select():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(_MANAGER.select_option(
            value=str(data.get("value") or ""),
            ref=str(data.get("ref") or ""),
            selector=str(data.get("selector") or ""),
            target_id=data.get("target_id"),
        ))
    except LookupError as exc:
        return _err(exc, 404)
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/eval", methods=["POST"])
def api_browser_eval():
    data = request.get_json(silent=True) or {}
    expr = str(data.get("expression") or "").strip()
    if not expr:
        return jsonify({"error": "expression is required"}), 400
    try:
        return jsonify({"ok": True, "result": _MANAGER.eval_js(expr, data.get("target_id"))})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/screenshot", methods=["GET", "POST"])
def api_browser_screenshot():
    data = request.get_json(silent=True) or {} if request.method == "POST" else {}
    target_id = data.get("target_id") or request.args.get("target_id") or None
    fmt = str(data.get("format") or request.args.get("format") or "png")
    save = bool(data.get("save")) or request.args.get("save") in {"1", "true"}
    label = str(data.get("label") or request.args.get("label") or "browser")
    try:
        return jsonify(_MANAGER.screenshot(target_id=target_id, fmt=fmt, clip=data.get("clip"), save=save, label=label))
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/inspect-point", methods=["POST"])
def api_browser_inspect_point():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify(_MANAGER.inspect_point(
            x=float(data.get("x") or 0),
            y=float(data.get("y") or 0),
            target_id=data.get("target_id"),
        ))
    except LookupError as exc:
        return _err(exc, 404)
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/inspect-hover", methods=["POST"])
def api_browser_inspect_hover():
    data = request.get_json(silent=True) or {}
    try:
        return jsonify({"element": _MANAGER.hover_point(
            x=float(data.get("x") or 0),
            y=float(data.get("y") or 0),
            target_id=data.get("target_id"),
        )})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/console", methods=["GET"])
def api_browser_console():
    clear = request.args.get("clear") in {"1", "true"}
    return jsonify({"logs": _MANAGER.get_console(request.args.get("target_id") or None, clear=clear)})


@browser_bp.route("/api/browser/network", methods=["GET"])
def api_browser_network():
    clear = request.args.get("clear") in {"1", "true"}
    return jsonify({"errors": _MANAGER.get_network(request.args.get("target_id") or None, clear=clear)})


@browser_bp.route("/api/browser/input/mouse", methods=["POST"])
def api_browser_input_mouse():
    data = request.get_json(silent=True) or {}
    try:
        _MANAGER.dispatch_mouse(data, data.get("target_id"))
        return jsonify({"ok": True})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/input/key", methods=["POST"])
def api_browser_input_key():
    data = request.get_json(silent=True) or {}
    try:
        _MANAGER.dispatch_key(data, data.get("target_id"))
        return jsonify({"ok": True})
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/dev-ports", methods=["GET"])
def api_browser_dev_ports():
    return jsonify({"ports": _detect_local_dev_ports()})


@browser_bp.route("/api/browser/stream", methods=["GET"])
def api_browser_stream():
    target_id = request.args.get("target_id") or None
    return Response(
        stream_with_context(_MANAGER.stream_screencast(target_id=target_id)),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


# ---------------------------------------------------------------------------
# Google AI Studio Web <-> Local Workspace Bridge (over shared CDP tab)
# ---------------------------------------------------------------------------

_AISTUDIO_MUTATING_TOOLS = {
    "write_file", "replace_file", "delete_file", "fuzzy_apply_patch",
    "smart_replace_block", "replace_lines", "replace_block", "apply_patch",
    "insert_after", "delete_block", "run_shell_command", "run_powershell",
    "delete_memory",
}

_AISTUDIO_READONLY_TOOLS = {
    "read_file", "read_file_lines", "list_directory", "search_file",
    "verify_file_content", "get_system_info", "search_web", "search_tavily",
    "read_memory", "list_memories", "inspect_image",
}

_AISTUDIO_TOOL_NAMES = [
    "list_directory",
    "search_file",
    "read_file_lines",
    "read_file",
    "smart_replace_block",
    "replace_lines",
    "insert_after",
    "delete_block",
    "write_file",
    "verify_file_content",
    "run_powershell",
    "run_shell_command",
    "get_system_info",
    "search_tavily",
]


def _aistudio_resolve_project(project_name: str) -> Tuple[str, str]:
    target = str(project_name or "").strip()
    loader = _BROWSER_DEPS.get("load_projects_config")
    temp_loader = _BROWSER_DEPS.get("load_temporary_workspaces")
    path_fn = _BROWSER_DEPS.get("project_path_for_runtime")
    candidates = []
    if loader:
        candidates.extend(loader() or [])
    if temp_loader:
        candidates.extend(temp_loader() or [])
    if candidates and target:
        low = target.casefold()
        for p in candidates:
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "").strip()
            if name == target or name.casefold() == low:
                raw_path = path_fn(p) if path_fn else str(p.get("path") or "")
                resolved = os.path.expanduser(str(raw_path or ""))
                if resolved and os.path.isdir(resolved):
                    return name, os.path.abspath(resolved)
                return name, str(BASE_DIR)
    return target or "Terminal TUI", str(BASE_DIR)


def _aistudio_tool_schemas(access_mode: str = "full") -> List[Dict[str, Any]]:
    loader = _BROWSER_DEPS.get("load_gemini_cli_tools")
    if not loader:
        return []
    try:
        gcli = loader()
    except Exception:
        return []
    funcs = getattr(gcli, "FUNCTIONS", {}) or {}
    out: List[Dict[str, Any]] = []
    for name in _AISTUDIO_TOOL_NAMES:
        decl = funcs.get(name)
        if not isinstance(decl, dict):
            continue
        if access_mode == "read" and name in _AISTUDIO_MUTATING_TOOLS:
            continue
        out.append(decl)
    return out


def _aistudio_build_protocol(project_name: str, project_path: str, access_mode: str = "full") -> str:
    decls = _aistudio_tool_schemas(access_mode)
    tool_lines = []
    for d in decls:
        name = str(d.get("name") or "")
        desc = str(d.get("description") or "").strip().splitlines()[0][:140]
        props = list(((d.get("parameters") or {}).get("properties") or {}).keys())
        req = list((d.get("parameters") or {}).get("required") or [])
        sig = ", ".join(f"{p}{'*' if p in req else ''}" for p in props)
        tool_lines.append(f"- `{name}({sig})`: {desc}")

    mode_note = (
        "READ-ONLY MODE: You may only call read/search tools; file edits and shell commands are blocked."
        if access_mode == "read"
        else "Workspace tools execute locally on the user's machine (with approval in Ask mode)."
    )
    return (
        f"[Terminal TUI Workspace Bridge]\n"
        f"Active project: {project_name}\n"
        f"Workspace root: {project_path}\n"
        f"OS: {'Windows' if os.name == 'nt' else os.name}\n"
        f"{mode_note}\n\n"
        f"Whenever you need to read files, search code, edit files, or run commands in this local workspace, "
        f"emit one or more tool blocks using this EXACT format and then END your message so the local bridge executes them and replies with the output:\n\n"
        f"[[TUI_TOOL]]\n"
        f'{{"name": "list_directory", "args": {{"path": "."}}}}\n'
        f"[[/TUI_TOOL]]\n\n"
        f"Available workspace tools (* = required arg):\n"
        + "\n".join(tool_lines)
        + "\n\nRules:\n"
        "- Inspect relevant files before editing.\n"
        "- Do not claim files were read or modified until you receive `[Workspace Tool Results]`.\n"
        "- Use relative paths from the workspace root whenever possible.\n"
        "- Keep tool calls concise; end your turn immediately after emitting `[[TUI_TOOL]]` blocks."
    )


_AISTUDIO_POLL_JS = r"""(() => {
  const host = (location.hostname || '').toLowerCase();
  const isAiStudio = host.includes('aistudio.google.com');
  if (!isAiStudio) {
    return { is_ai_studio: false, url: location.href };
  }

  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden';
  };

  const stopBtn = [...document.querySelectorAll('button')].find(btn => {
    if (!isVisible(btn)) return false;
    const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
    const txt = (btn.innerText || '').trim().toLowerCase();
    if (aria.includes('stop') && !aria.includes('recording')) return true;
    if (txt === 'stop' || txt === 'stop generating') return true;
    const icon = btn.querySelector('mat-icon, .material-symbols-outlined, .material-icons');
    const iconTxt = (icon?.textContent || '').trim().toLowerCase();
    return (iconTxt === 'stop' || iconTxt === 'stop_circle') && !!btn.closest('ms-run-button, .run-button, footer, [class*="prompt"]');
  });

  const allTurns = [...document.querySelectorAll('ms-chat-turn, .chat-turn-container')];
  const modelTurns = allTurns.filter(t => {
    const role = (t.getAttribute('data-turn-role') || '').toLowerCase();
    if (role === 'user') return false;
    if (role === 'model') return true;
    if (t.querySelector('[data-turn-role="Model"], .model-prompt-container, .turn-content.model')) return true;
    if (t.querySelector('[data-turn-role="User"], .user-prompt-container')) return false;
    return Boolean(t.querySelector('ms-cmark-node, .model-response-text'));
  });

  let turnText = '';
  let turnIndex = modelTurns.length;
  const lastTurn = modelTurns.length ? modelTurns[modelTurns.length - 1] : null;
  if (lastTurn) {
    const clone = lastTurn.cloneNode(true);
    clone.querySelectorAll('ms-thought-chunk, .thought-chunk, .thinking-container, [class*="thought-accordion"], [aria-label*="Thought" i]').forEach(n => n.remove());
    turnText = (clone.innerText || clone.textContent || '').trim();
  }

  return {
    is_ai_studio: true,
    url: location.href,
    is_generating: Boolean(stopBtn),
    turn_index: turnIndex,
    turn_text: turnText.slice(-30000),
  };
})()"""


def _parse_aistudio_tool_blocks(text: str) -> List[Dict[str, Any]]:
    """Extract [[TUI_TOOL]] ... [[/TUI_TOOL]] (or ```tui-tool ... ```) blocks from model output."""
    if not text:
        return []
    calls: List[Dict[str, Any]] = []
    patterns = [
        re.compile(r"\[\[TUI_TOOL\]\]\s*([\s\S]*?)\s*\[\[/TUI_TOOL\]\]"),
        re.compile(r"```tui-tool\s*([\s\S]*?)\s*```", re.IGNORECASE),
    ]
    seen_spans: List[Tuple[int, int]] = []
    for pat in patterns:
        for m in pat.finditer(text):
            span = m.span()
            if any(not (span[1] <= s[0] or span[0] >= s[1]) for s in seen_spans):
                continue
            seen_spans.append(span)
            raw = m.group(1).strip()
            if raw.startswith("```"):
                lines = raw.splitlines()
                if lines and lines[0].startswith("```"):
                    lines = lines[1:]
                if lines and lines[-1].strip() == "```":
                    lines = lines[:-1]
                raw = "\n".join(lines).strip()
            try:
                parsed = json.loads(raw)
            except ValueError:
                continue
            items = parsed if isinstance(parsed, list) else [parsed]
            for item in items:
                if not isinstance(item, dict):
                    continue
                name = str(item.get("name") or item.get("tool") or "").strip()
                if not name:
                    continue
                args = item.get("args") if isinstance(item.get("args"), dict) else (
                    item.get("arguments") if isinstance(item.get("arguments"), dict) else {}
                )
                calls.append({
                    "id": f"ais_{len(calls) + 1}_{uuid.uuid4().hex[:6]}",
                    "kind": "tui_tool",
                    "name": name,
                    "args": args,
                    "mutating": name in _AISTUDIO_MUTATING_TOOLS,
                })
    return calls


def _aistudio_focus_input_and_send(
    text: str,
    target: str = "prompt",
    submit: bool = False,
    target_id: Optional[str] = None,
) -> Dict[str, Any]:
    conn, tid = _MANAGER._ensure_cdp(target_id)
    focus_js = f"""(() => {{
      const isVisible = (el) => {{
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden';
      }};
      const wantSystem = {json.dumps(target)} === 'system';
      if (wantSystem) {{
        let sysEl = [...document.querySelectorAll('ms-system-instructions textarea, textarea[aria-label*="system instruction" i], textarea[placeholder*="system instruction" i]')].find(isVisible);
        if (!sysEl) {{
          const toggle = [...document.querySelectorAll('button')].find(b => isVisible(b) && /system instruction/i.test((b.getAttribute('aria-label') || b.innerText || '')));
          if (toggle) toggle.click();
          sysEl = [...document.querySelectorAll('ms-system-instructions textarea, textarea[aria-label*="system instruction" i], textarea[placeholder*="system instruction" i]')].find(isVisible);
        }}
        if (sysEl) {{
          sysEl.focus();
          sysEl.select?.();
          return {{ ok: true, target: 'system' }};
        }}
      }}
      const candidates = [
        'ms-autosize-textarea textarea',
        'textarea[aria-label*="Type something" i]',
        'textarea[aria-label*="Enter a prompt" i]',
        'textarea[placeholder*="Type something" i]',
        'footer textarea',
        '.prompt-input-wrapper textarea',
        'textarea',
      ];
      let promptEl = null;
      for (const sel of candidates) {{
        const found = [...document.querySelectorAll(sel)].filter(el => isVisible(el) && !el.disabled && !el.readOnly && !el.closest('ms-system-instructions'));
        if (found.length) {{ promptEl = found[found.length - 1]; break; }}
      }}
      if (!promptEl) {{
        const ce = [...document.querySelectorAll('[contenteditable="true"]')].filter(el => isVisible(el) && !el.closest('ms-system-instructions'));
        if (ce.length) promptEl = ce[ce.length - 1];
      }}
      if (!promptEl) return {{ ok: false, error: 'Could not find AI Studio prompt input box.' }};
      promptEl.focus();
      if ('value' in promptEl && {json.dumps(submit)}) {{
        promptEl.select?.();
      }}
      return {{ ok: true, target: 'prompt' }};
    }})()"""
    res = _MANAGER.eval_js(focus_js, tid) or {}
    if not res.get("ok"):
        raise LookupError(str(res.get("error") or "AI Studio input not found."))

    conn.call("Input.insertText", {"text": str(text)}, timeout=10.0)
    if submit:
        time.sleep(0.15)
        clicked = _MANAGER.eval_js("""(() => {
          const isVisible = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden';
          };
          const btn = [...document.querySelectorAll('ms-run-button button, button.run-button, button[aria-label="Run"], button[type="submit"]')].find(b => isVisible(b) && !b.disabled);
          if (btn) { btn.click(); return true; }
          return false;
        })()""", tid)
        if not clicked:
            for ev_type in ("keyDown", "keyUp"):
                conn.call("Input.dispatchKeyEvent", {
                    "type": ev_type, "key": "Enter", "code": "Enter",
                    "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13,
                    "modifiers": 2,
                    **({"text": "\r"} if ev_type == "keyDown" else {}),
                }, timeout=5.0)
    return {"ok": True, "target": res.get("target") or "prompt", "submitted": bool(submit)}


_AISTUDIO_ALLOWED_ORIGIN_RE = re.compile(
    r"^(?:chrome-extension://[a-p]{32}|https://aistudio\.google\.com|http://(?:127\.0\.0\.1|localhost)(?::\d+)?)$",
    re.IGNORECASE,
)


@browser_bp.after_request
def _aistudio_cors_headers(resp: Response) -> Response:
    if request.path.startswith("/api/browser/aistudio/"):
        origin = str(request.headers.get("Origin") or "").strip()
        if origin and _AISTUDIO_ALLOWED_ORIGIN_RE.match(origin):
            resp.headers["Access-Control-Allow-Origin"] = origin
            resp.headers["Vary"] = "Origin"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


@browser_bp.route("/api/browser/aistudio/projects", methods=["GET", "OPTIONS"])
def api_browser_aistudio_projects():
    if request.method == "OPTIONS":
        return ("", 204)
    loader = _BROWSER_DEPS.get("load_projects_config")
    temp_loader = _BROWSER_DEPS.get("load_temporary_workspaces")
    path_fn = _BROWSER_DEPS.get("project_path_for_runtime")
    items: List[Dict[str, Any]] = []
    seen = set()
    sources = []
    if loader:
        sources.append((loader() or [], False))
    if temp_loader:
        sources.append((temp_loader() or [], True))
    for group, is_temp in sources:
        for p in group:
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or "").strip()
            if not name or name.casefold() in seen:
                continue
            seen.add(name.casefold())
            raw_path = path_fn(p) if path_fn else str(p.get("path") or "")
            items.append({
                "name": name,
                "path": os.path.expanduser(str(raw_path or "")),
                "pinned": bool(p.get("pinned", False)),
                "temporary": bool(is_temp or p.get("temporary")),
            })
    items.sort(key=lambda x: (not x["pinned"], not x["temporary"]))
    return jsonify({"projects": items})


def _aistudio_system_fonts() -> List[str]:
    presets = [
        "Inter", "Segoe UI", "Roboto", "Outfit", "Consolas",
        "Cascadia Mono", "Cascadia Code", "Fira Code", "JetBrains Mono",
        "Source Code Pro", "Hack", "Monaco", "SF Mono", "monospace",
    ]
    fonts = set(presets)
    if os.name == "nt":
        try:
            import winreg
            for hive, subkey in (
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"),
                (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"),
            ):
                try:
                    with winreg.OpenKey(hive, subkey) as key:
                        count = winreg.QueryInfoKey(key)[1]
                        for idx in range(count):
                            raw_name, _, _ = winreg.EnumValue(key, idx)
                            clean = str(raw_name).split(" (")[0].strip()
                            if clean:
                                fonts.add(clean)
                except OSError:
                    continue
        except ImportError:
            pass
    return sorted(fonts, key=lambda s: s.lower())


@browser_bp.route("/api/browser/aistudio/fonts", methods=["GET", "OPTIONS"])
def api_browser_aistudio_fonts():
    if request.method == "OPTIONS":
        return ("", 204)
    return jsonify({"fonts": _aistudio_system_fonts()})


_AISTUDIO_ACTIVE_PROJECT: Dict[str, Any] = {"name": "", "updated_at": 0.0}


@browser_bp.route("/api/browser/aistudio/active-project", methods=["GET", "POST", "OPTIONS"])
def api_browser_aistudio_active_project():
    if request.method == "OPTIONS":
        return ("", 204)
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        name = str(data.get("project") or "").strip()
        _AISTUDIO_ACTIVE_PROJECT["name"] = name
        _AISTUDIO_ACTIVE_PROJECT["updated_at"] = time.time()
        return jsonify({"ok": True, "project": name, "updated_at": _AISTUDIO_ACTIVE_PROJECT["updated_at"]})
    return jsonify({
        "project": _AISTUDIO_ACTIVE_PROJECT["name"],
        "updated_at": _AISTUDIO_ACTIVE_PROJECT["updated_at"],
    })


_BOOKMARKED_MODELS_LOCK = threading.Lock()
_BOOKMARKED_MODELS_FILE = BASE_DIR / "Project_data" / "_bookmarked_models.json"


def _load_bookmarked_models_store() -> Dict[str, List[str]]:
    if not _BOOKMARKED_MODELS_FILE.is_file():
        return {"copilot": [], "chat": []}
    try:
        raw = json.loads(_BOOKMARKED_MODELS_FILE.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {"copilot": [], "chat": []}
        return {
            "copilot": [str(x).strip() for x in (raw.get("copilot") or []) if str(x).strip()],
            "chat": [str(x).strip() for x in (raw.get("chat") or []) if str(x).strip()],
        }
    except Exception:
        return {"copilot": [], "chat": []}


def _merged_bookmarked_models(store: Dict[str, List[str]]) -> List[str]:
    seen = set()
    merged: List[str] = []
    for key in ("chat", "copilot"):
        for item in store.get(key) or []:
            if item not in seen:
                seen.add(item)
                merged.append(item)
    return merged


@browser_bp.route("/api/browser/aistudio/bookmarked-models", methods=["GET", "POST", "OPTIONS"])
def api_browser_aistudio_bookmarked_models():
    if request.method == "OPTIONS":
        return ("", 204)
    with _BOOKMARKED_MODELS_LOCK:
        store = _load_bookmarked_models_store()
        if request.method == "POST":
            data = request.get_json(silent=True) or {}
            changed = False
            for key in ("copilot", "chat"):
                if isinstance(data.get(key), list):
                    cleaned = []
                    seen = set()
                    for item in data[key]:
                        val = str(item or "").strip()
                        if val and val not in seen:
                            seen.add(val)
                            cleaned.append(val)
                    if store.get(key) != cleaned:
                        store[key] = cleaned
                        changed = True
            if changed:
                _BOOKMARKED_MODELS_FILE.parent.mkdir(parents=True, exist_ok=True)
                tmp = _BOOKMARKED_MODELS_FILE.with_name(f"_bookmarked_models.{os.getpid()}.tmp")
                tmp.write_text(json.dumps(store, indent=2, ensure_ascii=False), encoding="utf-8")
                os.replace(tmp, _BOOKMARKED_MODELS_FILE)
        return jsonify({
            "copilot": store["copilot"],
            "chat": store["chat"],
            "models": _merged_bookmarked_models(store),
        })


@browser_bp.route("/api/browser/aistudio/protocol", methods=["GET", "OPTIONS"])
def api_browser_aistudio_protocol():
    if request.method == "OPTIONS":
        return ("", 204)
    project_name, project_path = _aistudio_resolve_project(request.args.get("project") or "")
    access_mode = str(request.args.get("access_mode") or "full").lower()
    if access_mode not in ("full", "ask", "read"):
        access_mode = "full"
    return jsonify({
        "project": {"name": project_name, "path": project_path},
        "access_mode": access_mode,
        "prompt": _aistudio_build_protocol(project_name, project_path, access_mode),
        "function_declarations": _aistudio_tool_schemas(access_mode),
    })


@browser_bp.route("/api/browser/aistudio/inject", methods=["POST"])
def api_browser_aistudio_inject():
    data = request.get_json(silent=True) or {}
    project_name, project_path = _aistudio_resolve_project(data.get("project") or "")
    access_mode = str(data.get("access_mode") or "full").lower()
    if access_mode not in ("full", "ask", "read"):
        access_mode = "full"
    target = str(data.get("target") or "system").lower()
    protocol = _aistudio_build_protocol(project_name, project_path, access_mode)
    try:
        res = _aistudio_focus_input_and_send(protocol + "\n\n", target=target, submit=False, target_id=data.get("target_id"))
        return jsonify({**res, "project": project_name})
    except LookupError as exc:
        return _err(exc, 404)
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/aistudio/poll", methods=["POST"])
def api_browser_aistudio_poll():
    data = request.get_json(silent=True) or {}
    if not _MANAGER.is_reachable():
        return jsonify({"is_ai_studio": False, "running": False, "calls": []})
    try:
        st = _MANAGER.status()
        active_tab = st.get("active_tab") or {}
        tab_id = data.get("target_id") or (active_tab.get("id") if active_tab else None)
        tab_url = str((active_tab or {}).get("url") or "")
        if "aistudio.google.com" not in tab_url.lower():
            return jsonify({"is_ai_studio": False, "url": tab_url, "tab_id": tab_id or "", "calls": []})

        snap = _MANAGER.eval_js(_AISTUDIO_POLL_JS, tab_id) or {}
        if not snap.get("is_ai_studio"):
            return jsonify({"is_ai_studio": False, "url": snap.get("url") or tab_url, "tab_id": tab_id or "", "calls": []})

        is_generating = bool(snap.get("is_generating"))
        turn_text = str(snap.get("turn_text") or "")
        turn_index = int(snap.get("turn_index") or 0)
        calls = [] if is_generating else _parse_aistudio_tool_blocks(turn_text)
        turn_hash = hashlib.sha1(f"{turn_index}:{turn_text}".encode("utf-8", errors="ignore")).hexdigest()[:16] if calls else ""
        return jsonify({
            "is_ai_studio": True,
            "url": snap.get("url") or tab_url,
            "tab_id": tab_id or "",
            "is_generating": is_generating,
            "turn_index": turn_index,
            "turn_hash": turn_hash,
            "calls": calls,
        })
    except Exception as exc:
        return _err(exc, 500)


@browser_bp.route("/api/browser/aistudio/execute", methods=["POST", "OPTIONS"])
def api_browser_aistudio_execute():
    if request.method == "OPTIONS":
        return ("", 204)
    data = request.get_json(silent=True) or {}
    project_name, project_path = _aistudio_resolve_project(data.get("project") or "")
    access_mode = str(data.get("access_mode") or "full").lower()
    if access_mode not in ("full", "ask", "read"):
        access_mode = "full"
    calls = data.get("calls") if isinstance(data.get("calls"), list) else []
    denied_by_user = bool(data.get("denied", False))
    send_to_page = bool(data.get("send_to_page", True))
    target_id = data.get("target_id")

    if not calls:
        return jsonify({"error": "No tool calls provided."}), 400

    loader = _BROWSER_DEPS.get("load_gemini_cli_tools")
    gcli = None
    if loader and not denied_by_user:
        try:
            gcli = loader()
        except Exception as exc:
            return jsonify({"error": f"Could not load Gemini CLI tools: {exc}"}), 500

    tavily_accounts: Dict[str, str] = {}
    if gcli is not None and any(str(c.get("name") or "") == "search_tavily" for c in calls if isinstance(c, dict)):
        try:
            get_pw = _BROWSER_DEPS.get("resolve_gemini_proxy_password")
            pw = get_pw() if get_pw else os.environ.get("GEMINI_ACCOUNTS_PASSWORD")
            stored = gcli.load_api_accounts(password=pw)
            raw_acc = stored.get("tavily_accounts", {}) if isinstance(stored, dict) else {}
            if isinstance(raw_acc, dict):
                tavily_accounts = {str(k): str(v) for k, v in raw_acc.items() if v}
        except Exception:
            pass

    results: List[Dict[str, Any]] = []
    md_sections: List[str] = [f"[Workspace Tool Results — Project: {project_name} ({project_path})]"]
    target_cwd = Path(project_path) if os.path.isdir(project_path) else BASE_DIR

    for idx, call in enumerate(calls, start=1):
        if not isinstance(call, dict):
            continue
        t_name = str(call.get("name") or "").strip()
        t_args = call.get("args") if isinstance(call.get("args"), dict) else {}
        t0 = time.monotonic()

        if denied_by_user:
            status = "denied"
            out_str = "Denied by user in Terminal TUI."
        elif access_mode == "read" and t_name in _AISTUDIO_MUTATING_TOOLS:
            status = "denied"
            out_str = f"Blocked in Read-only mode: {t_name}"
        elif not gcli or t_name not in getattr(gcli, "FUNCTIONS", {}):
            status = "error"
            out_str = f"Unknown or unavailable tool: {t_name}"
        else:
            try:
                norm_args = dict(t_args)
                if t_name in ("run_powershell", "run_shell_command", "shell", "exec"):
                    if not norm_args.get("cmd") and (norm_args.get("command") or norm_args.get("script") or norm_args.get("query")):
                        norm_args["cmd"] = str(norm_args.get("command") or norm_args.get("script") or norm_args.get("query"))
                out_str = str(gcli.execute_tool(t_name, norm_args, cwd=target_cwd, tavily_accounts=tavily_accounts or None))
                status = "done"
            except Exception as exc:
                status = "error"
                out_str = f"Error executing {t_name}: {exc}"

        elapsed_ms = max(0, int((time.monotonic() - t0) * 1000))
        clipped = out_str[:16000]
        if len(out_str) > 16000:
            clipped += "\n...[truncated]..."
        results.append({
            "id": str(call.get("id") or f"ais_{idx}"),
            "name": t_name,
            "args": t_args,
            "status": status,
            "elapsed_ms": elapsed_ms,
            "result": clipped,
        })
        md_sections.append(f"### {idx}. {t_name} ({status} · {elapsed_ms}ms)\n```\n{clipped}\n```")

    md_sections.append("Continue using these results. Emit another [[TUI_TOOL]] block if more workspace actions are needed, or provide your final answer.")
    reply_text = "\n\n".join(md_sections)

    sent_info = None
    if send_to_page:
        try:
            sent_info = _aistudio_focus_input_and_send(reply_text, target="prompt", submit=True, target_id=target_id)
        except Exception as exc:
            return jsonify({"ok": False, "results": results, "reply_text": reply_text, "error": str(exc)}), 502

    return jsonify({"ok": True, "results": results, "reply_text": reply_text, "sent": sent_info})


_AISTUDIO_USAGE_LOCK = threading.Lock()
_AISTUDIO_USAGE_FILE = BASE_DIR / "Project_data" / "_aistudio_web_usage.json"


def _aistudio_pt_day_info() -> Tuple[str, int]:
    """Return (pt_date_iso, next_midnight_pt_unix_ts) using America/Los_Angeles."""
    try:
        from zoneinfo import ZoneInfo

        tz = ZoneInfo("America/Los_Angeles")
        now_pt = dt.datetime.now(tz)
        next_mid = dt.datetime.combine(
            now_pt.date() + dt.timedelta(days=1),
            dt.time(0, 0, 0),
            tzinfo=tz,
        )
        return now_pt.date().isoformat(), int(next_mid.timestamp())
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
        tz = dt.timezone(pacific_offset)
        now_pt = now_utc.astimezone(tz)
        next_mid = dt.datetime.combine(
            now_pt.date() + dt.timedelta(days=1),
            dt.time(0, 0, 0),
            tzinfo=tz,
        )
        return now_pt.date().isoformat(), int(next_mid.timestamp())


def _load_aistudio_usage_store(pt_date: str) -> Tuple[Dict[str, Any], bool]:
    """Load persisted AI Studio web usage and roll over stale PT days."""
    store: Dict[str, Any] = {"accounts": {}, "caps": {}, "learned_caps": {}}
    dirty = False
    if _AISTUDIO_USAGE_FILE.is_file():
        try:
            raw = json.loads(_AISTUDIO_USAGE_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("accounts"), dict):
                    store["accounts"] = raw["accounts"]
                if isinstance(raw.get("caps"), dict):
                    store["caps"] = {
                        str(k).strip().lower(): max(1, int(v))
                        for k, v in raw["caps"].items()
                        if str(k).strip() and str(v).isdigit() and int(v) > 0
                    }
                if isinstance(raw.get("learned_caps"), dict):
                    store["learned_caps"] = {
                        str(k).strip().lower(): max(1, int(v))
                        for k, v in raw["learned_caps"].items()
                        if str(k).strip() and str(v).isdigit() and int(v) > 0
                    }
        except Exception:
            pass

    for acc_key, acc_obj in list(store["accounts"].items()):
        if not isinstance(acc_obj, dict):
            store["accounts"].pop(acc_key, None)
            dirty = True
            continue
        models = acc_obj.get("models")
        if not isinstance(models, dict):
            models = {}
            acc_obj["models"] = models
            dirty = True
        if str(acc_obj.get("date") or "") != pt_date:
            acc_obj["date"] = pt_date
            for m_entry in models.values():
                if isinstance(m_entry, dict):
                    m_entry["today_reqs"] = 0
                    m_entry["today_in_tokens"] = 0
                    m_entry["today_out_tokens"] = 0
                    m_entry["exhausted"] = False
            dirty = True
    return store, dirty


def _save_aistudio_usage_store(store: Dict[str, Any]) -> None:
    _AISTUDIO_USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = _AISTUDIO_USAGE_FILE.with_name(f"_aistudio_web_usage.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(store, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, _AISTUDIO_USAGE_FILE)
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def _ensure_aistudio_model_entry(
    store: Dict[str, Any],
    pt_date: str,
    account: str,
    model_id: str,
    model_label: str = "",
) -> Tuple[str, str, Dict[str, Any]]:
    acc_key = (str(account or "").strip().lower() or "default")[:120]
    mid = re.sub(r"[^a-z0-9._-]+", "-", str(model_id or "").strip().lower()).strip("-") or "unknown"
    acc_obj = store["accounts"].setdefault(acc_key, {"date": pt_date, "models": {}})
    acc_obj["date"] = pt_date
    models = acc_obj.setdefault("models", {})
    entry = models.get(mid)
    if not isinstance(entry, dict):
        entry = {
            "label": model_label or mid,
            "today_reqs": 0,
            "today_in_tokens": 0,
            "today_out_tokens": 0,
            "total_reqs": 0,
            "exhausted": False,
            "last_used_at": 0,
        }
        models[mid] = entry
    elif model_label:
        entry["label"] = model_label
    return acc_key, mid, entry


@browser_bp.route("/api/browser/aistudio/usage", methods=["GET", "POST", "OPTIONS"])
def api_browser_aistudio_usage():
    if request.method == "OPTIONS":
        return ("", 204)

    pt_date, reset_at = _aistudio_pt_day_info()
    with _AISTUDIO_USAGE_LOCK:
        store, dirty = _load_aistudio_usage_store(pt_date)
        if request.method == "GET":
            if dirty:
                _save_aistudio_usage_store(store)
            return jsonify({
                "ok": True,
                "date": pt_date,
                "reset_at": reset_at,
                "accounts": store["accounts"],
                "caps": store["caps"],
                "learned_caps": store["learned_caps"],
            })

        data = request.get_json(silent=True) or {}
        action = str(data.get("action") or "record").strip().lower()
        account = str(data.get("account") or "default").strip().lower() or "default"
        model_id = str(data.get("model_id") or "").strip()
        model_label = str(data.get("model_label") or "").strip()[:120]

        if action == "set_cap":
            mid = re.sub(r"[^a-z0-9._-]+", "-", model_id.lower()).strip("-")
            if mid:
                raw_cap = data.get("cap")
                if raw_cap in (None, "", 0, "0"):
                    store["caps"].pop(mid, None)
                else:
                    try:
                        store["caps"][mid] = max(1, min(10000, int(raw_cap)))
                    except (TypeError, ValueError):
                        pass
                _save_aistudio_usage_store(store)
        elif model_id:
            _acc_key, mid, entry = _ensure_aistudio_model_entry(store, pt_date, account, model_id, model_label)
            if action == "record":
                try:
                    delta_reqs = int(data.get("delta_reqs", 1))
                except (TypeError, ValueError):
                    delta_reqs = 1
                try:
                    in_tok = int(data.get("in_tokens") or 0)
                except (TypeError, ValueError):
                    in_tok = 0
                try:
                    out_tok = int(data.get("out_tokens") or 0)
                except (TypeError, ValueError):
                    out_tok = 0
                entry["today_reqs"] = max(0, int(entry.get("today_reqs") or 0) + delta_reqs)
                if delta_reqs > 0:
                    entry["total_reqs"] = max(0, int(entry.get("total_reqs") or 0) + delta_reqs)
                    entry["exhausted"] = False
                entry["today_in_tokens"] = max(0, int(entry.get("today_in_tokens") or 0) + in_tok)
                entry["today_out_tokens"] = max(0, int(entry.get("today_out_tokens") or 0) + out_tok)
                entry["last_used_at"] = int(time.time())
                _save_aistudio_usage_store(store)
            elif action == "adjust":
                if data.get("reset"):
                    entry["today_reqs"] = 0
                    entry["today_in_tokens"] = 0
                    entry["today_out_tokens"] = 0
                    entry["exhausted"] = False
                elif data.get("set_count") is not None:
                    try:
                        entry["today_reqs"] = max(0, int(data["set_count"]))
                    except (TypeError, ValueError):
                        pass
                else:
                    try:
                        delta = int(data.get("delta", 0))
                    except (TypeError, ValueError):
                        delta = 0
                    entry["today_reqs"] = max(0, int(entry.get("today_reqs") or 0) + delta)
                    if delta < 0 and entry["today_reqs"] == 0:
                        entry["exhausted"] = False
                entry["last_used_at"] = int(time.time())
                _save_aistudio_usage_store(store)
            elif action == "limit_hit":
                undo_last = bool(data.get("undo_last", True))
                learn_cap = bool(data.get("learn_cap", True))
                try:
                    undo_in_tok = max(0, int(data.get("undo_in_tokens") or 0))
                except (TypeError, ValueError):
                    undo_in_tok = 0
                if undo_last and int(entry.get("today_reqs") or 0) > 0:
                    entry["today_reqs"] = max(0, int(entry.get("today_reqs") or 0) - 1)
                    entry["total_reqs"] = max(0, int(entry.get("total_reqs") or 0) - 1)
                    entry["today_in_tokens"] = max(0, int(entry.get("today_in_tokens") or 0) - undo_in_tok)
                entry["exhausted"] = True
                entry["last_used_at"] = int(time.time())
                if learn_cap and int(entry.get("today_reqs") or 0) > 0:
                    prev_learned = int(store["learned_caps"].get(mid) or 0)
                    store["learned_caps"][mid] = max(prev_learned, int(entry["today_reqs"]))
                _save_aistudio_usage_store(store)
            elif action == "clear_exhausted":
                entry["exhausted"] = False
                _save_aistudio_usage_store(store)
            elif action == "delete_model":
                acc_key = (str(account or "").strip().lower() or "default")[:120]
                acc_obj = store["accounts"].get(acc_key)
                if isinstance(acc_obj, dict) and isinstance(acc_obj.get("models"), dict):
                    raw_mid = str(model_id or "").strip().lower()
                    norm_mid = re.sub(r"[^a-z0-9._-]+", "-", raw_mid).strip("-")
                    if acc_obj["models"].pop(raw_mid, None) is not None or acc_obj["models"].pop(norm_mid, None) is not None:
                        _save_aistudio_usage_store(store)
        elif dirty:
            _save_aistudio_usage_store(store)

        return jsonify({
            "ok": True,
            "date": pt_date,
            "reset_at": reset_at,
            "accounts": store["accounts"],
            "caps": store["caps"],
            "learned_caps": store["learned_caps"],
        })