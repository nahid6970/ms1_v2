"""Standalone helper: waits for Claude to open in Chrome and pastes clipboard."""
import time
import tempfile
from pathlib import Path

try:
    import win32gui, win32process, win32com.client

    log_file = Path(tempfile.gettempdir()) / "claude_paste_debug.txt"

    def enum_chrome_windows():
        result = []
        def _cb(hwnd, _):
            if win32gui.IsWindowVisible(hwnd):
                t = win32gui.GetWindowText(hwnd)
                if "google chrome" in t.lower():
                    result.append((hwnd, t))
        win32gui.EnumWindows(_cb, None)
        return result

    def ctrl_v_into(hwnd, title):
        """Focus hwnd and send Ctrl+V via WScript.Shell SendKeys."""
        win32gui.ShowWindow(hwnd, 9)       # SW_RESTORE
        win32gui.SetForegroundWindow(hwnd)
        time.sleep(1.2)                    # wait for focus to settle

        # Confirm Chrome is in the foreground
        fg = win32gui.GetForegroundWindow()
        fg_title = win32gui.GetWindowText(fg)
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(f"  fg after SetForeground: {repr(fg_title)}\n")
        if "google chrome" not in fg_title.lower():
            return False

        # WScript.Shell SendKeys: ^v = Ctrl+V
        # This goes through the full shell input pipeline and handles
        # modifier state correctly — no race between Ctrl and V.
        shell = win32com.client.Dispatch("WScript.Shell")
        shell.SendKeys("^v")
        return True

    with open(log_file, "w", encoding="utf-8") as f:
        f.write("paste_to_claude.py started\n")

    # Poll for up to 60 s for a Chrome window whose title contains "claude"
    # and whose title is NOT still the loading placeholder (just "Claude")
    # — wait for a title like "New chat - Claude - Google Chrome"
    target_hwnd  = None
    target_title = None
    for i in range(120):
        time.sleep(0.5)
        wins = enum_chrome_windows()
        claude_wins = [(h, t) for h, t in wins if "claude" in t.lower()]
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(f"[{i}] claude_chrome={[t for _,t in claude_wins]}\n")
        if claude_wins:
            # Prefer a window that has loaded beyond just "Claude - Google Chrome"
            # (the page title changes from "Claude" to "New chat - Claude" once ready)
            loaded = [(h, t) for h, t in claude_wins if "new chat" in t.lower() or "claude.ai" in t.lower()]
            best   = loaded[0] if loaded else claude_wins[0]
            # Accept as soon as we've seen a Claude window for 2 consecutive checks
            if target_hwnd == best[0]:
                # Same window confirmed twice — it's stable, paste now
                target_title = best[1]
                with open(log_file, "a", encoding="utf-8") as f:
                    f.write(f"Stable Claude window: hwnd={target_hwnd} title={repr(target_title)}\n")
                break
            target_hwnd = best[0]  # first sighting, wait one more tick

    # Fall back to any Chrome window if no Claude title ever appeared
    if target_hwnd is None:
        wins = enum_chrome_windows()
        if wins:
            target_hwnd  = wins[0][0]
            target_title = wins[0][1]
            with open(log_file, "a", encoding="utf-8") as f:
                f.write(f"Timeout: fell back to Chrome: {repr(target_title)}\n")

    if target_hwnd is None:
        with open(log_file, "a", encoding="utf-8") as f:
            f.write("No Chrome window found, giving up\n")
    else:
        # Extra wait to let the page settle after the title appears
        time.sleep(1.5)
        ok = ctrl_v_into(target_hwnd, target_title)
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(f"Paste attempted, Chrome was foreground: {ok}\n")

except Exception as exc:
    import traceback
    with open(Path(tempfile.gettempdir()) / "claude_paste_debug.txt", "a", encoding="utf-8") as f:
        f.write(f"ERROR: {exc}\n{traceback.format_exc()}")
