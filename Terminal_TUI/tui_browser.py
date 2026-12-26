"""Zero-dependency CLI bridge for Terminal TUI's shared live browser.

Lets Codex, Pi, Kiro, Gemini, or any terminal pane inspect and control the
exact same live Chromium tab shown in Terminal TUI's right-side browser pane.

Examples:
    python tui_browser.py status
    python tui_browser.py open http://127.0.0.1:5173
    python tui_browser.py snap
    python tui_browser.py click @e3
    python tui_browser.py type @e1 "hello" --submit
    python tui_browser.py logs
    python tui_browser.py net
    python tui_browser.py shot --save
    python tui_browser.py eval "document.title"
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("TUI_BROWSER_API", "http://127.0.0.1:5577/api/browser").rstrip("/")


def _req(path: str, method: str = "GET", payload: dict | None = None) -> dict:
    url = f"{BASE}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            err = json.loads(body).get("error") or body
        except Exception:
            err = body
        raise SystemExit(f"Browser API error ({exc.code}): {err}")
    except urllib.error.URLError as exc:
        raise SystemExit(f"Could not reach Terminal TUI browser API at {BASE}: {exc}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Control Terminal TUI's shared live browser.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status", help="Show browser and active tab status")
    sub.add_parser("tabs", help="List open tabs")

    p_open = sub.add_parser("open", help="Open/navigate to a URL (starts browser if needed)")
    p_open.add_argument("url")

    p_new = sub.add_parser("new", help="Open URL in a new tab")
    p_new.add_argument("url", nargs="?", default="about:blank")

    sub.add_parser("back", help="Go back")
    sub.add_parser("forward", help="Go forward")
    sub.add_parser("reload", help="Reload active tab")
    sub.add_parser("snap", help="Compact accessibility/element snapshot with @eN refs")

    p_click = sub.add_parser("click", help="Click element by @eN ref or CSS selector")
    p_click.add_argument("target")

    p_type = sub.add_parser("type", help="Type text into element by @eN ref or CSS selector")
    p_type.add_argument("target")
    p_type.add_argument("text")
    p_type.add_argument("--clear", action="store_true")
    p_type.add_argument("--submit", action="store_true")

    p_sel = sub.add_parser("select", help="Select option value in <select> element")
    p_sel.add_argument("target")
    p_sel.add_argument("value")

    p_eval = sub.add_parser("eval", help="Evaluate JavaScript in the active tab")
    p_eval.add_argument("expression")

    p_shot = sub.add_parser("shot", help="Capture screenshot (use --save to write file path)")
    p_shot.add_argument("--save", action="store_true")

    p_logs = sub.add_parser("logs", help="Show console logs/errors")
    p_logs.add_argument("--clear", action="store_true")

    p_net = sub.add_parser("net", help="Show failed network requests (HTTP >= 400)")
    p_net.add_argument("--clear", action="store_true")

    args = parser.parse_args()
    cmd = args.cmd

    if cmd == "status":
        print(json.dumps(_req("/status"), indent=2))
    elif cmd == "tabs":
        for t in _req("/tabs").get("tabs", []):
            mark = "*" if t.get("active") else " "
            errs = f" [{t['error_count']} errs]" if t.get("error_count") else ""
            print(f"{mark} {t['id']}  {t['title']}  —  {t['url']}{errs}")
    elif cmd == "open":
        res = _req("/navigate", "POST", {"url": args.url})
        print(f"Navigated to {res.get('url')}")
    elif cmd == "new":
        res = _req("/tabs/new", "POST", {"url": args.url})
        print(json.dumps(res.get("status", {}).get("active_tab") or res, indent=2))
    elif cmd in ("back", "forward", "reload"):
        _req("/history", "POST", {"action": cmd})
        print(f"OK: {cmd}")
    elif cmd == "snap":
        print(_req("/snapshot").get("formatted", ""))
    elif cmd == "click":
        payload = {"ref": args.target} if args.target.startswith("@") else {"selector": args.target}
        print(json.dumps(_req("/click", "POST", payload), indent=2))
    elif cmd == "type":
        payload = {"text": args.text, "clear": args.clear, "submit": args.submit}
        payload["ref" if args.target.startswith("@") else "selector"] = args.target
        print(json.dumps(_req("/type", "POST", payload), indent=2))
    elif cmd == "select":
        payload = {"value": args.value}
        payload["ref" if args.target.startswith("@") else "selector"] = args.target
        print(json.dumps(_req("/select", "POST", payload), indent=2))
    elif cmd == "eval":
        print(json.dumps(_req("/eval", "POST", {"expression": args.expression}).get("result"), indent=2))
    elif cmd == "shot":
        res = _req("/screenshot", "POST", {"save": True, "label": "agent_shot"})
        att = res.get("attachment") or {}
        print(att.get("path") or json.dumps(res))
    elif cmd == "logs":
        logs = _req(f"/console?clear={'1' if args.clear else '0'}").get("logs", [])
        if not logs:
            print("(No console logs captured.)")
        for l in logs:
            print(f"[{l.get('level', 'log').upper()}] {l.get('text', '')}")
    elif cmd == "net":
        errs = _req(f"/network?clear={'1' if args.clear else '0'}").get("errors", [])
        if not errs:
            print("(No failed network requests captured.)")
        for e in errs:
            print(f"[{e.get('status') or 'ERR'}] {e.get('statusText', '')} {e.get('url', '')}".strip())


if __name__ == "__main__":
    main()