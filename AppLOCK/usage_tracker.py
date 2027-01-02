import datetime
import json
import os
import threading
import time
from pathlib import Path
from typing import Any

from config import DEFAULT_CONFIG_DIR

USAGE_PATH = DEFAULT_CONFIG_DIR / "usage.json"
MAX_SESSIONS_PER_APP = 50
MIN_SESSION_SECONDS_TO_RECORD = 2.0


def format_duration(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    if total < 60:
        return f"{total}s"
    minutes, secs = divmod(total, 60)
    if minutes < 60:
        return f"{minutes}m {secs:02d}s"
    hours, mins = divmod(minutes, 60)
    return f"{hours}h {mins:02d}m"


def format_timestamp(ts: float | None) -> str:
    if not ts:
        return "Never"
    dt = datetime.datetime.fromtimestamp(ts)
    today = datetime.date.today()
    if dt.date() == today:
        return dt.strftime("Today %H:%M")
    if dt.date() == today - datetime.timedelta(days=1):
        return dt.strftime("Yesterday %H:%M")
    return dt.strftime("%Y-%m-%d %H:%M")


def _today_key() -> str:
    return datetime.date.today().isoformat()


def _date_key_for_ts(ts: float) -> str:
    return datetime.datetime.fromtimestamp(ts).date().isoformat()


class UsageTracker:
    """
    Tracks live running sessions, foreground focus time, and session history
    for apps managed by PyAppLocker. Data is persisted separately from
    config.json in %APPDATA%/PyAppLocker/usage.json.
    """

    def __init__(self, path: Path = USAGE_PATH) -> None:
        self.path = path
        self._lock = threading.RLock()
        self._apps: dict[str, dict[str, Any]] = {}
        self._active: dict[str, dict[str, Any]] = {}
        self._last_sample_mono: float | None = None
        self._last_fg_norm: str | None = None
        self._dirty = False
        self._last_save_mono = time.monotonic()
        self.load()

    def load(self) -> None:
        with self._lock:
            if not self.path.exists():
                self._apps = {}
                return
            try:
                with self.path.open("r", encoding="utf-8") as f:
                    data = json.load(f)
                apps = data.get("apps", {})
                self._apps = apps if isinstance(apps, dict) else {}
            except (OSError, ValueError, TypeError):
                self._apps = {}

    def save(self) -> None:
        with self._lock:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                payload = {"version": 1, "apps": self._apps}
                tmp_path = self.path.with_suffix(".tmp")
                with tmp_path.open("w", encoding="utf-8") as f:
                    json.dump(payload, f, indent=2)
                os.replace(tmp_path, self.path)
                self._dirty = False
                self._last_save_mono = time.monotonic()
            except OSError:
                pass

    def flush(self) -> None:
        with self._lock:
            if self._dirty:
                self.save()

    def _ensure_app_record_locked(self, norm_path: str) -> dict[str, Any]:
        rec = self._apps.get(norm_path)
        if not isinstance(rec, dict):
            rec = {
                "total_fg_seconds": 0.0,
                "total_running_seconds": 0.0,
                "session_count": 0,
                "last_used": None,
                "daily_fg": {},
                "sessions": [],
            }
            self._apps[norm_path] = rec
        rec.setdefault("total_fg_seconds", 0.0)
        rec.setdefault("total_running_seconds", 0.0)
        rec.setdefault("session_count", 0)
        rec.setdefault("last_used", None)
        rec.setdefault("daily_fg", {})
        rec.setdefault("sessions", [])
        return rec

    def _finalize_session_locked(
        self, norm_path: str, session: dict[str, Any], end_wall: float
    ) -> None:
        total_sec = float(session.get("total_seconds", 0.0))
        fg_sec = float(session.get("fg_seconds", 0.0))
        if total_sec < MIN_SESSION_SECONDS_TO_RECORD and fg_sec <= 0.0:
            return

        rec = self._ensure_app_record_locked(norm_path)
        rec["total_fg_seconds"] = float(rec["total_fg_seconds"]) + fg_sec
        rec["total_running_seconds"] = float(rec["total_running_seconds"]) + total_sec
        rec["session_count"] = int(rec["session_count"]) + 1
        rec["last_used"] = end_wall

        # Attribute foreground seconds to the date the session ended (usually same day)
        day_map: dict[str, float] = rec["daily_fg"]
        if fg_sec > 0.0:
            dkey = _date_key_for_ts(end_wall)
            day_map[dkey] = float(day_map.get(dkey, 0.0)) + fg_sec
            # Keep last 30 days of daily totals
            if len(day_map) > 30:
                for old_key in sorted(day_map.keys())[:-30]:
                    day_map.pop(old_key, None)

        entry = {
            "started_at": session["started_at"],
            "ended_at": end_wall,
            "total_seconds": round(total_sec, 1),
            "fg_seconds": round(fg_sec, 1),
            "fg_switches": int(session.get("fg_switches", 0)),
            "peak_rss_mb": round(float(session.get("peak_rss_mb", 0.0)), 1),
            "last_title": session.get("last_title", ""),
        }
        sessions: list[dict[str, Any]] = rec["sessions"]
        sessions.insert(0, entry)
        if len(sessions) > MAX_SESSIONS_PER_APP:
            del sessions[MAX_SESSIONS_PER_APP:]

        self._dirty = True

    def update_sample(
        self,
        running_info: dict[str, dict[str, Any]],
        fg_norm_path: str | None,
        fg_title: str,
    ) -> None:
        """
        Called periodically by AppMonitor with currently running tracked apps.
        running_info maps norm_path -> {"pid_count": int, "rss_mb": float}.
        """
        now_mono = time.monotonic()
        now_wall = time.time()

        with self._lock:
            if self._last_sample_mono is None:
                dt = 0.0
            else:
                dt = max(0.0, min(5.0, now_mono - self._last_sample_mono))
            self._last_sample_mono = now_mono

            # Start or update active sessions for currently running apps
            for norm, info in running_info.items():
                pid_count = int(info.get("pid_count", 0))
                rss_mb = float(info.get("rss_mb", 0.0))

                session = self._active.get(norm)
                if session is None:
                    session = {
                        "started_at": now_wall,
                        "total_seconds": 0.0,
                        "fg_seconds": 0.0,
                        "fg_switches": 0,
                        "peak_rss_mb": rss_mb,
                        "current_rss_mb": rss_mb,
                        "pid_count": pid_count,
                        "last_title": "",
                        "is_foreground": False,
                    }
                    self._active[norm] = session
                else:
                    session["total_seconds"] = float(session["total_seconds"]) + dt
                    session["current_rss_mb"] = rss_mb
                    session["peak_rss_mb"] = max(
                        float(session.get("peak_rss_mb", 0.0)), rss_mb
                    )
                    session["pid_count"] = pid_count

                is_fg = fg_norm_path == norm
                if is_fg:
                    if self._last_fg_norm != norm:
                        session["fg_switches"] = int(session.get("fg_switches", 0)) + 1
                    session["fg_seconds"] = float(session["fg_seconds"]) + dt
                    if fg_title:
                        session["last_title"] = fg_title[:160]
                session["is_foreground"] = is_fg

            # Finalize apps that are no longer running
            ended_norms = [norm for norm in self._active if norm not in running_info]
            for norm in ended_norms:
                session = self._active.pop(norm)
                self._finalize_session_locked(norm, session, now_wall)

            self._last_fg_norm = fg_norm_path if fg_norm_path in running_info else None

            if self._dirty and (now_mono - self._last_save_mono) >= 15.0:
                self.save()

    def finalize_all_on_exit(self) -> None:
        now_wall = time.time()
        with self._lock:
            for norm, session in list(self._active.items()):
                self._finalize_session_locked(norm, session, now_wall)
            self._active.clear()
            self._last_fg_norm = None
            if self._dirty:
                self.save()

    def clear_app_history(self, norm_path: str) -> None:
        with self._lock:
            self._apps.pop(norm_path, None)
            self._dirty = True
            self.save()

    def get_app_summary(self, norm_path: str) -> dict[str, Any]:
        with self._lock:
            rec = self._apps.get(norm_path, {})
            active = self._active.get(norm_path)
            today_key = _today_key()

            saved_today_fg = float(rec.get("daily_fg", {}).get(today_key, 0.0))
            saved_total_fg = float(rec.get("total_fg_seconds", 0.0))
            saved_sessions = int(rec.get("session_count", 0))
            last_used = rec.get("last_used")

            if active is not None:
                cur_fg = float(active["fg_seconds"])
                cur_total = float(active["total_seconds"])
                today_fg = saved_today_fg + cur_fg
                total_fg = saved_total_fg + cur_fg
                cur_session = dict(active)
                last_used = time.time()
                return {
                    "is_running": True,
                    "is_foreground": bool(active.get("is_foreground", False)),
                    "current_fg_seconds": cur_fg,
                    "current_total_seconds": cur_total,
                    "today_fg_seconds": today_fg,
                    "total_fg_seconds": total_fg,
                    "session_count": saved_sessions + 1,
                    "last_used": last_used,
                    "last_title": active.get("last_title", ""),
                    "active_pid_count": int(active.get("pid_count", 0)),
                    "current_rss_mb": float(active.get("current_rss_mb", 0.0)),
                    "current_session": cur_session,
                }

            return {
                "is_running": False,
                "is_foreground": False,
                "current_fg_seconds": 0.0,
                "current_total_seconds": 0.0,
                "today_fg_seconds": saved_today_fg,
                "total_fg_seconds": saved_total_fg,
                "session_count": saved_sessions,
                "last_used": last_used,
                "last_title": (
                    rec.get("sessions", [{}])[0].get("last_title", "")
                    if rec.get("sessions")
                    else ""
                ),
                "active_pid_count": 0,
                "current_rss_mb": 0.0,
                "current_session": None,
            }

    def get_app_history(self, norm_path: str) -> list[dict[str, Any]]:
        with self._lock:
            rec = self._apps.get(norm_path, {})
            sessions = rec.get("sessions", [])
            return [dict(s) for s in sessions]
