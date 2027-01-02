import ctypes
import ctypes.wintypes
import os
import subprocess
import sys
from pathlib import Path

try:
    import winreg
except ImportError:
    winreg = None


RUN_KEY_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_VALUE_NAME = "PyAppLocker"


def is_windows() -> bool:
    return sys.platform == "win32"


def is_admin() -> bool:
    if not is_windows():
        return False
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def resolve_shortcut(lnk_path: str) -> tuple[str, str]:
    """
    Resolve a Windows .lnk shortcut to (target_path, arguments).
    Returns ("", "") if resolution fails.
    """
    if not is_windows() or not os.path.isfile(lnk_path):
        return "", ""

    env = os.environ.copy()
    env["APPLOCKER_LNK_PATH"] = os.path.abspath(lnk_path)
    ps_script = (
        "$sh = New-Object -ComObject WScript.Shell; "
        "$sc = $sh.CreateShortcut($env:APPLOCKER_LNK_PATH); "
        "Write-Output $sc.TargetPath; "
        "Write-Output $sc.Arguments"
    )
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            env=env,
            timeout=5,
            creationflags=creation_flags,
        )
        if res.returncode == 0:
            lines = res.stdout.splitlines()
            target = lines[0].strip() if len(lines) > 0 else ""
            args = lines[1].strip() if len(lines) > 1 else ""
            return target, args
    except Exception:
        pass
    return "", ""


def bring_window_to_front(hwnd: int) -> None:
    if not is_windows() or not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        hwnd_val = ctypes.wintypes.HWND(hwnd)
        fg_hwnd = user32.GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0

        attached = False
        if fg_tid and fg_tid != cur_tid:
            attached = bool(user32.AttachThreadInput(fg_tid, cur_tid, True))

        user32.ShowWindow(hwnd_val, 9)  # SW_RESTORE
        user32.SetForegroundWindow(hwnd_val)
        user32.BringWindowToTop(hwnd_val)

        if attached:
            user32.AttachThreadInput(fg_tid, cur_tid, False)
    except Exception:
        pass


def get_foreground_window_info() -> tuple[int, str]:
    """
    Return (pid, window_title) for the current foreground window on Windows.
    Returns (0, "") if unavailable.
    """
    if not is_windows():
        return 0, ""
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return 0, ""

        pid = ctypes.wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        pid_val = int(pid.value)

        title = ""
        length = user32.GetWindowTextLengthW(hwnd)
        if length > 0:
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()

        return pid_val, title
    except Exception:
        return 0, ""


def get_startup_command() -> str:
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}" --minimized'

    exe_dir = Path(sys.executable).parent
    pythonw = exe_dir / "pythonw.exe"
    interpreter = str(pythonw if pythonw.exists() else Path(sys.executable))
    main_script = str((Path(__file__).resolve().parent / "main.py").resolve())
    return f'"{interpreter}" "{main_script}" --minimized'


def is_autostart_enabled() -> bool:
    if not is_windows() or winreg is None:
        return False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY_PATH, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, RUN_VALUE_NAME)
            return bool(val)
    except OSError:
        return False


def set_autostart(enabled: bool) -> tuple[bool, str]:
    if not is_windows() or winreg is None:
        return False, "Startup registration is only supported on Windows."
    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, RUN_KEY_PATH, 0, winreg.KEY_SET_VALUE
        ) as key:
            if enabled:
                winreg.SetValueEx(
                    key, RUN_VALUE_NAME, 0, winreg.REG_SZ, get_startup_command()
                )
            else:
                try:
                    winreg.DeleteValue(key, RUN_VALUE_NAME)
                except FileNotFoundError:
                    pass
        return True, "Updated Windows startup setting."
    except OSError as exc:
        return False, f"Failed to update startup registry: {exc}"


def launch_process(cmdline: list[str], exe_path: str, cwd: str = "") -> tuple[bool, str]:
    args = cmdline if cmdline else [exe_path]
    work_dir = cwd if (cwd and os.path.isdir(cwd)) else os.path.dirname(exe_path) or None

    try:
        subprocess.Popen(args, cwd=work_dir)
        return True, ""
    except OSError as exc:
        # Error 740 = Requires elevation (UAC)
        if getattr(exc, "winerror", None) == 740 and is_windows():
            try:
                params = subprocess.list2cmdline(args[1:]) if len(args) > 1 else None
                ret = ctypes.windll.shell32.ShellExecuteW(
                    None, "runas", exe_path, params, work_dir, 1
                )
                if ret > 32:
                    return True, ""
                return False, f"Elevation declined or failed (code {ret})."
            except Exception as uac_exc:
                return False, str(uac_exc)
        return False, str(exc)