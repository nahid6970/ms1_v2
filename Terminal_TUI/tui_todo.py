"""Zero-dependency CLI bridge for Terminal TUI's per-workspace JSON Todo & Notes.

Lets Codex, Pi, Kiro, Gemini, Freebuff, Antigravity, or any terminal shell read
and update the exact same `Project_data/<project>/todo.json` shown in Terminal
TUI's right-side Workspace Todo panel.

Examples:
    python tui_todo.py list --project "Terminal TUI"
    python tui_todo.py add "Dark mode toggle" --project "Terminal TUI" --section "Features"
    python tui_todo.py add "Item A" "Item B" --project "Terminal TUI" --section "Next"
    python tui_todo.py done t_12ab34cd --project "Terminal TUI"
    python tui_todo.py done "Dark mode" --project "Terminal TUI"
    python tui_todo.py undone t_12ab34cd --project "Terminal TUI"
    python tui_todo.py rm t_12ab34cd --project "Terminal TUI"
    python tui_todo.py md --project "Terminal TUI"
    python tui_todo.py notes --project "Terminal TUI" --set "Remember to run tests"
    python tui_todo.py import --project "Terminal TUI" --text "- [ ] One\\n- [ ] Two"
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("TUI_TODO_API", "http://127.0.0.1:5577/api/todo").rstrip("/")


def _req(path: str, method: str = "GET", payload: dict | None = None) -> dict:
    url = f"{BASE}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            err = json.loads(body).get("error") or body
        except Exception:
            err = body
        raise SystemExit(f"Todo API error ({exc.code}): {err}")
    except urllib.error.URLError as exc:
        raise SystemExit(f"Could not reach Terminal TUI todo API at {BASE}: {exc}")


def _enc(value: str) -> str:
    return urllib.parse.quote(value, safe="")


def _print_list(data: dict, pending_only: bool = False, done_only: bool = False) -> None:
    counts = data.get("counts") or {}
    items = data.get("items") or []
    print(f"Project: {data.get('project')} ({counts.get('pending', 0)} pending, {counts.get('done', 0)} done)")
    print(f"File: {data.get('path')}")
    if pending_only:
        items = [it for it in items if not it.get("done")]
    elif done_only:
        items = [it for it in items if it.get("done")]
    if not items:
        print("(no items)")
    else:
        for it in items:
            mark = "x" if it.get("done") else " "
            sec = f" [{it['section']}]" if it.get("section") else ""
            print(f"- [{mark}] {it.get('id')}{sec}: {it.get('text')}")
    notes = str(data.get("notes") or "").strip()
    if notes and not pending_only and not done_only:
        print("\nNotes:")
        print(notes)


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage Terminal TUI's per-workspace JSON Todo list.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    def add_project_arg(p: argparse.ArgumentParser) -> None:
        p.add_argument("--project", "-p", required=True, help="Workspace name in Terminal TUI")

    p_list = sub.add_parser("list", help="List todo items and notes")
    add_project_arg(p_list)
    p_list.add_argument("--pending", action="store_true", help="Show only pending items")
    p_list.add_argument("--done", action="store_true", help="Show only completed items")
    p_list.add_argument("--json", action="store_true", help="Output raw JSON")

    p_md = sub.add_parser("md", help="Print todo list rendered as Markdown")
    add_project_arg(p_md)

    p_add = sub.add_parser("add", help="Add one or more todo items")
    add_project_arg(p_add)
    p_add.add_argument("items", nargs="+", help="Todo item text (Markdown supported)")
    p_add.add_argument("--section", "-s", default="", help="Optional section heading")
    p_add.add_argument("--done", action="store_true", help="Mark newly added items as completed")

    p_done = sub.add_parser("done", help="Mark an item as completed (by id or unique text match)")
    add_project_arg(p_done)
    p_done.add_argument("target", help="Item id or text substring")

    p_undone = sub.add_parser("undone", help="Mark an item as pending (by id or unique text match)")
    add_project_arg(p_undone)
    p_undone.add_argument("target", help="Item id or text substring")

    p_rm = sub.add_parser("rm", help="Delete an item (by id or unique text match)")
    add_project_arg(p_rm)
    p_rm.add_argument("target", help="Item id or text substring")

    p_clear = sub.add_parser("clear-done", help="Remove all completed items")
    add_project_arg(p_clear)

    p_notes = sub.add_parser("notes", help="View, set, or append workspace Markdown notes")
    add_project_arg(p_notes)
    p_notes.add_argument("--set", dest="set_text", default=None, help="Replace notes with this text")
    p_notes.add_argument("--append", dest="append_text", default=None, help="Append text to notes")

    p_imp = sub.add_parser("import", help="Import Markdown checklist/bullets into the todo list")
    add_project_arg(p_imp)
    p_imp.add_argument("--text", default=None, help="Markdown text to import (reads stdin if omitted)")
    p_imp.add_argument("--file", default=None, help="Read Markdown from a file")
    p_imp.add_argument("--section", "-s", default="", help="Default section heading")
    p_imp.add_argument("--replace", action="store_true", help="Replace existing items instead of appending")
    p_imp.add_argument("--checkboxes-only", action="store_true", help="Only import [ ] / [x] lines")

    args = parser.parse_args()
    proj = _enc(args.project)

    if args.cmd == "list":
        data = _req(f"/{proj}")
        if args.json:
            print(json.dumps(data, ensure_ascii=False, indent=2))
        else:
            _print_list(data, pending_only=args.pending, done_only=args.done)
    elif args.cmd == "md":
        data = _req(f"/{proj}/markdown")
        print(data.get("markdown") or "")
    elif args.cmd == "add":
        data = _req(
            f"/{proj}/items",
            method="POST",
            payload={
                "items": args.items,
                "section": args.section,
                "done": bool(args.done),
            },
        )
        added = data.get("added") or []
        print(f"Added {len(added)} item(s) to {data.get('project')}:")
        for it in added:
            mark = "x" if it.get("done") else " "
            sec = f" [{it['section']}]" if it.get("section") else ""
            print(f"- [{mark}] {it.get('id')}{sec}: {it.get('text')}")
    elif args.cmd == "done":
        data = _req(f"/{proj}/items/{_enc(args.target)}", method="PATCH", payload={"done": True})
        it = data.get("item") or {}
        print(f"Checked off {it.get('id')}: {it.get('text')}")
    elif args.cmd == "undone":
        data = _req(f"/{proj}/items/{_enc(args.target)}", method="PATCH", payload={"done": False})
        it = data.get("item") or {}
        print(f"Marked pending {it.get('id')}: {it.get('text')}")
    elif args.cmd == "rm":
        data = _req(f"/{proj}/items/{_enc(args.target)}", method="DELETE")
        it = data.get("removed") or {}
        print(f"Removed {it.get('id')}: {it.get('text')}")
    elif args.cmd == "clear-done":
        data = _req(f"/{proj}/items/completed", method="DELETE")
        print(f"Removed {data.get('removed', 0)} completed item(s).")
    elif args.cmd == "notes":
        if args.set_text is not None:
            data = _req(f"/{proj}", method="PATCH", payload={"notes": args.set_text})
            print("Updated notes.")
        elif args.append_text is not None:
            cur = _req(f"/{proj}")
            existing = str(cur.get("notes") or "").strip()
            new_notes = f"{existing}\n\n{args.append_text}".strip() if existing else args.append_text
            _req(f"/{proj}", method="PATCH", payload={"notes": new_notes})
            print("Appended to notes.")
        else:
            cur = _req(f"/{proj}")
            print(str(cur.get("notes") or ""))
    elif args.cmd == "import":
        if args.file:
            with open(args.file, "r", encoding="utf-8") as f:
                md_text = f.read()
        elif args.text is not None:
            md_text = args.text.replace("\\n", "\n")
        else:
            md_text = sys.stdin.read()
        data = _req(
            f"/{proj}/import-markdown",
            method="POST",
            payload={
                "markdown": md_text,
                "section": args.section,
                "replace": bool(args.replace),
                "bullets_as_items": not bool(args.checkboxes_only),
            },
        )
        print(f"Imported {data.get('imported_count', 0)} item(s) into {data.get('project')}.")


if __name__ == "__main__":
    main()
