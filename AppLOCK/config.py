import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path
from typing import Any


APP_NAME = "PyAppLocker"
DEFAULT_CONFIG_DIR = Path(os.environ.get("APPDATA", str(Path.home()))) / APP_NAME
CONFIG_PATH = DEFAULT_CONFIG_DIR / "config.json"


def normalize_exe_path(path: str) -> str:
    return os.path.normcase(os.path.normpath(os.path.abspath(path.strip())))


def hash_secret(secret: str, salt_hex: str | None = None) -> tuple[str, str]:
    if salt_hex is None:
        salt = secrets.token_bytes(16)
        salt_hex = salt.hex()
    else:
        salt = bytes.fromhex(salt_hex)
    digest = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 200_000)
    return digest.hex(), salt_hex


def verify_secret(secret: str, expected_hash: str, salt_hex: str) -> bool:
    if not expected_hash or not salt_hex:
        return False
    computed, _ = hash_secret(secret, salt_hex)
    return hmac.compare_digest(computed, expected_hash)


def default_config() -> dict[str, Any]:
    return {
        "pin_hash": "",
        "pin_salt": "",
        "protection_enabled": True,
        "locked_apps": [],
        "settings": {
            "minimize_to_tray": True,
            "protect_dashboard": True,
            "relock_mode": "until_closed",  # "until_closed" or "timed"
            "unlock_minutes": 15,
            "max_attempts": 5,
            "cooldown_seconds": 30,
        },
    }


class ConfigManager:
    def __init__(self, path: Path = CONFIG_PATH) -> None:
        self.path = path
        self.data: dict[str, Any] = default_config()
        self.load()

    def load(self) -> None:
        if not self.path.exists():
            self.data = default_config()
            return
        try:
            with self.path.open("r", encoding="utf-8") as f:
                loaded = json.load(f)
            base = default_config()
            base.update({k: v for k, v in loaded.items() if k != "settings"})
            if isinstance(loaded.get("settings"), dict):
                base["settings"].update(loaded["settings"])
            # Ensure normalized paths on loaded apps
            cleaned_apps = []
            seen = set()
            for app in base.get("locked_apps", []):
                raw_path = app.get("path", "")
                if not raw_path:
                    continue
                norm = normalize_exe_path(raw_path)
                if norm in seen:
                    continue
                seen.add(norm)
                cleaned_apps.append(
                    {
                        "name": app.get("name") or Path(raw_path).stem,
                        "path": os.path.normpath(raw_path),
                        "norm_path": norm,
                        "enabled": bool(app.get("enabled", True)),
                    }
                )
            base["locked_apps"] = cleaned_apps
            self.data = base
        except (OSError, ValueError, TypeError):
            self.data = default_config()

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.path.with_suffix(".tmp")
        with tmp_path.open("w", encoding="utf-8") as f:
            json.dump(self.data, f, indent=2)
        os.replace(tmp_path, self.path)

    def has_pin(self) -> bool:
        return bool(self.data.get("pin_hash") and self.data.get("pin_salt"))

    def set_pin(self, secret: str) -> None:
        pin_hash, pin_salt = hash_secret(secret)
        self.data["pin_hash"] = pin_hash
        self.data["pin_salt"] = pin_salt
        self.save()

    def check_pin(self, secret: str) -> bool:
        return verify_secret(
            secret,
            self.data.get("pin_hash", ""),
            self.data.get("pin_salt", ""),
        )

    def get_locked_apps(self) -> list[dict[str, Any]]:
        return list(self.data.get("locked_apps", []))

    def add_app(self, exe_path: str, name: str | None = None) -> tuple[bool, str]:
        norm = normalize_exe_path(exe_path)
        for app in self.data["locked_apps"]:
            if app["norm_path"] == norm:
                return False, "This application is already in your locked list."
        entry = {
            "name": name or Path(exe_path).stem,
            "path": os.path.normpath(exe_path),
            "norm_path": norm,
            "enabled": True,
        }
        self.data["locked_apps"].append(entry)
        self.save()
        return True, "Application added."

    def remove_app(self, norm_path: str) -> None:
        self.data["locked_apps"] = [
            a for a in self.data["locked_apps"] if a["norm_path"] != norm_path
        ]
        self.save()

    def set_app_enabled(self, norm_path: str, enabled: bool) -> None:
        for app in self.data["locked_apps"]:
            if app["norm_path"] == norm_path:
                app["enabled"] = bool(enabled)
                break
        self.save()

    def is_protection_enabled(self) -> bool:
        return bool(self.data.get("protection_enabled", True))

    def set_protection_enabled(self, enabled: bool) -> None:
        self.data["protection_enabled"] = bool(enabled)
        self.save()

    def get_setting(self, key: str, default: Any = None) -> Any:
        return self.data.get("settings", {}).get(key, default)

    def update_settings(self, updates: dict[str, Any]) -> None:
        self.data.setdefault("settings", {}).update(updates)
        self.save()