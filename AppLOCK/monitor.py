import os
import threading
import time
from typing import Any

import psutil
from PyQt6.QtCore import QObject, pyqtSignal

from config import normalize_exe_path
from usage_tracker import UsageTracker
from win_utils import get_foreground_window_info


class AppMonitor(QObject):
    """
    Lightweight background process monitor using PID diffing.
    Intercepts newly launched locked applications, terminates them before use,
    and emits `app_intercepted` so the GUI can prompt for the PIN/password.
    """

    app_intercepted = pyqtSignal(dict, list, str)  # (app_entry, cmdline, cwd)
    status_changed = pyqtSignal()
    access_error = pyqtSignal(str, str)  # (app_name, message)

    def __init__(
        self,
        parent: QObject | None = None,
        usage_tracker: UsageTracker | None = None,
    ) -> None:
        super().__init__(parent)
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._usage_tracker = usage_tracker

        self._protection_enabled = True
        self._relock_mode = "until_closed"
        self._unlock_minutes = 15

        self._locked_by_exe: dict[str, dict[str, Any]] = {}
        self._locked_names: set[str] = set()
        self._all_apps_by_exe: dict[str, dict[str, Any]] = {}
        self._all_app_names: set[str] = set()

        self._known_pids: set[int] = set()
        self._pending_prompts: set[str] = set()
        self._unlocked_sessions: dict[str, dict[str, Any]] = {}
        self._unlocked_pids: dict[str, set[int]] = {}
        self._own_pid = os.getpid()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        try:
            self._known_pids = set(psutil.pids())
        except Exception:
            self._known_pids = set()
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._run_loop, name="PyAppLockerMonitor", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        if self._usage_tracker is not None:
            self._usage_tracker.finalize_all_on_exit()

    def configure(
        self,
        apps: list[dict[str, Any]],
        protection_enabled: bool,
        relock_mode: str = "until_closed",
        unlock_minutes: int = 15,
    ) -> None:
        with self._lock:
            self._protection_enabled = bool(protection_enabled)
            self._relock_mode = relock_mode
            self._unlock_minutes = max(1, int(unlock_minutes))
            self._locked_by_exe.clear()
            self._locked_names.clear()
            self._all_apps_by_exe.clear()
            self._all_app_names.clear()
            for app in apps:
                norm = app["norm_path"]
                self._all_apps_by_exe[norm] = dict(app)
                self._all_app_names.add(os.path.basename(norm))
                if not app.get("enabled", True):
                    continue
                self._locked_by_exe[norm] = dict(app)
                self._locked_names.add(os.path.basename(norm))

    def grant_unlock(self, norm_path: str) -> None:
        with self._lock:
            self._pending_prompts.discard(norm_path)
            now = time.monotonic()
            expires_at = (
                now + (self._unlock_minutes * 60)
                if self._relock_mode == "timed"
                else None
            )
            self._unlocked_sessions[norm_path] = {
                "mode": self._relock_mode,
                "expires_at": expires_at,
                "grace_until": now + 8.0,
            }
            self._unlocked_pids.setdefault(norm_path, set())
        self.status_changed.emit()

    def cancel_prompt(self, norm_path: str) -> None:
        with self._lock:
            self._pending_prompts.discard(norm_path)

    def relock_all(self) -> None:
        with self._lock:
            self._unlocked_sessions.clear()
            self._unlocked_pids.clear()
        self.status_changed.emit()

    def is_app_currently_unlocked(self, norm_path: str) -> bool:
        with self._lock:
            return norm_path in self._unlocked_sessions

    def _cleanup_sessions_locked(self, current_pids: set[int]) -> bool:
        changed = False
        now = time.monotonic()
        expired_keys: list[str] = []

        for norm_path, session in self._unlocked_sessions.items():
            pids = self._unlocked_pids.get(norm_path, set())
            alive_pids = pids & current_pids
            self._unlocked_pids[norm_path] = alive_pids

            if session["expires_at"] is not None and now > session["expires_at"]:
                expired_keys.append(norm_path)
                continue

            if (
                session["mode"] == "until_closed"
                and not alive_pids
                and now > session["grace_until"]
            ):
                expired_keys.append(norm_path)

        for key in expired_keys:
            self._unlocked_sessions.pop(key, None)
            self._unlocked_pids.pop(key, None)
            changed = True

        return changed

    def _run_loop(self) -> None:
        tick_counter = 0
        while not self._stop_event.is_set():
            try:
                current_pids = set(psutil.pids())
                new_pids = current_pids - self._known_pids

                session_changed = False
                intercept_events: list[tuple[dict[str, Any], list[str], str]] = []
                access_warnings: list[tuple[str, str]] = []

                with self._lock:
                    if tick_counter % 10 == 0:
                        self._known_pids &= current_pids
                        session_changed = self._cleanup_sessions_locked(current_pids)

                    self._known_pids.update(new_pids)

                    if self._protection_enabled and new_pids and self._locked_by_exe:
                        matches_by_exe: dict[str, list[tuple[psutil.Process, int]]] = {}
                        for pid in new_pids:
                            if pid == self._own_pid or pid <= 4:
                                continue
                            try:
                                proc = psutil.Process(pid)
                                pname = proc.name().lower()
                                if pname not in self._locked_names:
                                    continue
                                exe = proc.exe()
                                if not exe:
                                    continue
                                norm = normalize_exe_path(exe)
                                if norm not in self._locked_by_exe:
                                    continue
                                matches_by_exe.setdefault(norm, []).append(
                                    (proc, proc.ppid())
                                )
                            except (psutil.NoSuchProcess, psutil.ZombieProcess):
                                continue
                            except psutil.AccessDenied:
                                continue

                        for norm, proc_items in matches_by_exe.items():
                            # Check if currently unlocked
                            session = self._unlocked_sessions.get(norm)
                            if session is not None:
                                now = time.monotonic()
                                expired = (
                                    session["expires_at"] is not None
                                    and now > session["expires_at"]
                                )
                                if not expired:
                                    for proc, _ in proc_items:
                                        self._unlocked_pids.setdefault(norm, set()).add(
                                            proc.pid
                                        )
                                    continue
                                else:
                                    self._unlocked_sessions.pop(norm, None)
                                    self._unlocked_pids.pop(norm, None)
                                    session_changed = True

                            # Capture cmdline/cwd from the root process in this batch
                            batch_pids = {p.pid for p, _ in proc_items}
                            ordered_procs = sorted(
                                proc_items,
                                key=lambda item: 0 if item[1] not in batch_pids else 1,
                            )

                            cmdline: list[str] = []
                            cwd = ""
                            for proc, _ in ordered_procs:
                                if not cmdline:
                                    try:
                                        cmdline = proc.cmdline()
                                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                                        pass
                                if not cwd:
                                    try:
                                        cwd = proc.cwd()
                                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                                        pass
                                if cmdline and cwd:
                                    break

                            # Terminate all newly spawned processes for this locked app
                            killed_any = False
                            denied = False
                            for proc, _ in ordered_procs:
                                try:
                                    proc.kill()
                                    killed_any = True
                                except psutil.NoSuchProcess:
                                    killed_any = True
                                except psutil.AccessDenied:
                                    denied = True

                            app_entry = self._locked_by_exe[norm]
                            if denied and not killed_any:
                                if norm not in self._pending_prompts:
                                    access_warnings.append(
                                        (
                                            app_entry["name"],
                                            "Access denied when stopping elevated app. Run PyAppLocker as Administrator to lock admin apps.",
                                        )
                                    )
                                continue

                            if norm not in self._pending_prompts:
                                self._pending_prompts.add(norm)
                                intercept_events.append((app_entry, cmdline, cwd))

                if session_changed:
                    self.status_changed.emit()

                for name, msg in access_warnings:
                    self.access_error.emit(name, msg)

                for app_entry, cmdline, cwd in intercept_events:
                    self.app_intercepted.emit(app_entry, cmdline, cwd)

                if self._usage_tracker is not None and tick_counter % 7 == 0:
                    self._sample_usage()

            except Exception:
                pass

            tick_counter += 1
            self._stop_event.wait(0.15)

    def _sample_usage(self) -> None:
        with self._lock:
            tracked_exes = set(self._all_apps_by_exe.keys())
            tracked_names = set(self._all_app_names)

        if not tracked_exes:
            self._usage_tracker.update_sample({}, None, "")
            return

        fg_pid, fg_title = get_foreground_window_info()
        fg_norm: str | None = None
        running_info: dict[str, dict[str, Any]] = {}

        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pid = proc.info.get("pid")
                if not pid or pid == self._own_pid or pid <= 4:
                    continue
                pname = (proc.info.get("name") or "").lower()
                if pname not in tracked_names:
                    continue
                exe = proc.exe()
                if not exe:
                    continue
                norm = normalize_exe_path(exe)
                if norm not in tracked_exes:
                    continue

                slot = running_info.setdefault(norm, {"pid_count": 0, "rss_mb": 0.0})
                slot["pid_count"] += 1
                try:
                    slot["rss_mb"] += proc.memory_info().rss / (1024.0 * 1024.0)
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    pass

                if fg_pid and pid == fg_pid:
                    fg_norm = norm
            except (psutil.NoSuchProcess, psutil.ZombieProcess, psutil.AccessDenied):
                continue

        self._usage_tracker.update_sample(running_info, fg_norm, fg_title)