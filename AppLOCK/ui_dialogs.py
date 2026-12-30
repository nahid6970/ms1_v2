import os
from typing import Any

import psutil
from PyQt6.QtCore import (
    QEasingCurve,
    QFileInfo,
    QPoint,
    QPropertyAnimation,
    QSize,
    Qt,
    QTimer,
)
from PyQt6.QtGui import QColor, QIcon, QMouseEvent
from PyQt6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QFileIconProvider,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QSpinBox,
    QVBoxLayout,
)

from config import ConfigManager, normalize_exe_path
from styles import create_shield_icon
from win_utils import bring_window_to_front, is_autostart_enabled, set_autostart


def get_exe_icon(exe_path: str) -> QIcon:
    if exe_path and os.path.exists(exe_path):
        provider = QFileIconProvider()
        icon = provider.icon(QFileInfo(exe_path))
        if not icon.isNull():
            return icon
    return create_shield_icon(48, True)


class SecretInputRow(QHBoxLayout):
    def __init__(self, placeholder: str = "Enter PIN or password") -> None:
        super().__init__()
        self.setSpacing(6)
        self.edit = QLineEdit()
        self.edit.setEchoMode(QLineEdit.EchoMode.Password)
        self.edit.setPlaceholderText(placeholder)

        self.toggle_btn = QPushButton("Show")
        self.toggle_btn.setObjectName("iconBtn")
        self.toggle_btn.setCheckable(True)
        self.toggle_btn.setFixedWidth(64)
        self.toggle_btn.toggled.connect(self._on_toggle)

        self.addWidget(self.edit, 1)
        self.addWidget(self.toggle_btn)

    def _on_toggle(self, checked: bool) -> None:
        self.edit.setEchoMode(
            QLineEdit.EchoMode.Normal if checked else QLineEdit.EchoMode.Password
        )
        self.toggle_btn.setText("Hide" if checked else "Show")


class SetupPinDialog(QDialog):
    def __init__(
        self,
        config: ConfigManager,
        first_run: bool = False,
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.config = config
        self.first_run = first_run
        self.setWindowTitle(
            "Create Master PIN / Password" if first_run else "Change Master PIN / Password"
        )
        self.setWindowIcon(create_shield_icon(48, True))
        self.setFixedWidth(420)
        self.setModal(True)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(14)

        title = QLabel(
            "Welcome to PyAppLocker" if first_run else "Update Master PIN / Password"
        )
        title.setObjectName("titleLabel")
        subtitle = QLabel(
            "Set a PIN or password to protect your locked apps and dashboard."
            if first_run
            else "Verify your current PIN/password and choose a new one."
        )
        subtitle.setObjectName("subtitleLabel")
        subtitle.setWordWrap(True)

        layout.addWidget(title)
        layout.addWidget(subtitle)

        self.current_row: SecretInputRow | None = None
        if not first_run and self.config.has_pin():
            layout.addWidget(QLabel("Current PIN / Password"))
            self.current_row = SecretInputRow("Current PIN or password")
            layout.addLayout(self.current_row)

        layout.addWidget(QLabel("New PIN / Password (min 4 characters)"))
        self.new_row = SecretInputRow("Enter new PIN or password")
        layout.addLayout(self.new_row)

        layout.addWidget(QLabel("Confirm PIN / Password"))
        self.confirm_row = SecretInputRow("Re-enter PIN or password")
        layout.addLayout(self.confirm_row)

        self.error_label = QLabel("")
        self.error_label.setObjectName("errorLabel")
        self.error_label.hide()
        layout.addWidget(self.error_label)

        btn_row = QHBoxLayout()
        btn_row.addStretch(1)
        if not first_run:
            cancel_btn = QPushButton("Cancel")
            cancel_btn.clicked.connect(self.reject)
            btn_row.addWidget(cancel_btn)

        save_btn = QPushButton("Save & Continue" if first_run else "Update")
        save_btn.setObjectName("primaryBtn")
        save_btn.setDefault(True)
        save_btn.clicked.connect(self._on_save)
        btn_row.addWidget(save_btn)
        layout.addLayout(btn_row)

        self.confirm_row.edit.returnPressed.connect(self._on_save)

    def _show_error(self, msg: str) -> None:
        self.error_label.setText(msg)
        self.error_label.show()

    def _on_save(self) -> None:
        if self.current_row is not None:
            if not self.config.check_pin(self.current_row.edit.text()):
                self._show_error("Current PIN / password is incorrect.")
                return

        new_secret = self.new_row.edit.text()
        confirm_secret = self.confirm_row.edit.text()

        if len(new_secret) < 4:
            self._show_error("PIN / password must be at least 4 characters long.")
            return
        if new_secret != confirm_secret:
            self._show_error("PIN / passwords do not match.")
            return

        self.config.set_pin(new_secret)
        self.accept()


class AuthDialog(QDialog):
    def __init__(
        self,
        config: ConfigManager,
        prompt_text: str = "Enter your master PIN or password to continue.",
        title_text: str = "PyAppLocker Authentication",
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.config = config
        self.setWindowTitle(title_text)
        self.setWindowIcon(create_shield_icon(48, True))
        self.setFixedWidth(390)
        self.setWindowFlags(self.windowFlags() | Qt.WindowType.WindowStaysOnTopHint)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(14)

        header = QHBoxLayout()
        icon_lbl = QLabel()
        icon_lbl.setPixmap(create_shield_icon(40, True).pixmap(40, 40))
        header.addWidget(icon_lbl)

        text_col = QVBoxLayout()
        text_col.setSpacing(2)
        title = QLabel(title_text)
        title.setObjectName("titleLabel")
        desc = QLabel(prompt_text)
        desc.setObjectName("subtitleLabel")
        desc.setWordWrap(True)
        text_col.addWidget(title)
        text_col.addWidget(desc)
        header.addLayout(text_col, 1)
        layout.addLayout(header)

        self.secret_row = SecretInputRow("Enter master PIN or password")
        self.secret_row.edit.returnPressed.connect(self._verify)
        layout.addLayout(self.secret_row)

        self.error_label = QLabel("")
        self.error_label.setObjectName("errorLabel")
        self.error_label.hide()
        layout.addWidget(self.error_label)

        btn_row = QHBoxLayout()
        btn_row.addStretch(1)
        cancel_btn = QPushButton("Cancel")
        cancel_btn.clicked.connect(self.reject)
        ok_btn = QPushButton("Verify")
        ok_btn.setObjectName("primaryBtn")
        ok_btn.setDefault(True)
        ok_btn.clicked.connect(self._verify)
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(ok_btn)
        layout.addLayout(btn_row)

    def showEvent(self, event) -> None:
        super().showEvent(event)
        QTimer.singleShot(40, self._focus_box)

    def _focus_box(self) -> None:
        bring_window_to_front(int(self.winId()))
        self.activateWindow()
        self.secret_row.edit.setFocus()

    def _verify(self) -> None:
        if self.config.check_pin(self.secret_row.edit.text()):
            self.accept()
        else:
            self.error_label.setText("Incorrect PIN or password.")
            self.error_label.show()
            self.secret_row.edit.clear()
            self.secret_row.edit.setFocus()


class UnlockPromptDialog(QDialog):
    """
    Frameless, always-on-top modern card shown whenever a locked app shortcut
    or executable is launched.
    """

    def __init__(
        self,
        config: ConfigManager,
        app_entry: dict[str, Any],
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.config = config
        self.app_entry = app_entry
        self._drag_pos: QPoint | None = None
        self._failed_attempts = 0
        self._cooldown_remaining = 0

        self.setWindowTitle(f"Unlock {app_entry['name']}")
        self.setWindowIcon(create_shield_icon(48, True))
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Dialog
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.setFixedWidth(450)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(18, 18, 18, 18)

        self.card = QFrame()
        self.card.setObjectName("unlockCard")
        shadow = QGraphicsDropShadowEffect(self.card)
        shadow.setBlurRadius(32)
        shadow.setOffset(0, 10)
        shadow.setColor(QColor(0, 0, 0, 175))
        self.card.setGraphicsEffect(shadow)
        outer.addWidget(self.card)

        layout = QVBoxLayout(self.card)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(14)

        # Top badge
        top_row = QHBoxLayout()
        shield_lbl = QLabel()
        shield_lbl.setPixmap(create_shield_icon(20, True).pixmap(20, 20))
        brand_lbl = QLabel("PyAppLocker Protection")
        brand_lbl.setObjectName("subtitleLabel")
        top_row.addWidget(shield_lbl)
        top_row.addWidget(brand_lbl)
        top_row.addStretch(1)
        layout.addLayout(top_row)

        # App identity
        app_row = QHBoxLayout()
        app_row.setSpacing(14)
        icon_lbl = QLabel()
        icon_lbl.setFixedSize(52, 52)
        icon_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        app_icon = get_exe_icon(app_entry["path"])
        icon_lbl.setPixmap(app_icon.pixmap(46, 46))
        app_row.addWidget(icon_lbl)

        info_col = QVBoxLayout()
        info_col.setSpacing(3)
        name_lbl = QLabel(f"Unlock {app_entry['name']}")
        name_lbl.setObjectName("titleLabel")
        path_lbl = QLabel(app_entry["path"])
        path_lbl.setObjectName("pathLabel")
        path_lbl.setWordWrap(True)
        info_col.addWidget(name_lbl)
        info_col.addWidget(path_lbl)
        app_row.addLayout(info_col, 1)
        layout.addLayout(app_row)

        prompt_lbl = QLabel("Enter your PIN or password to launch this application.")
        prompt_lbl.setObjectName("subtitleLabel")
        layout.addWidget(prompt_lbl)

        self.secret_row = SecretInputRow("Enter PIN or password")
        self.secret_row.edit.returnPressed.connect(self._on_unlock)
        layout.addLayout(self.secret_row)

        self.error_label = QLabel("")
        self.error_label.setObjectName("errorLabel")
        self.error_label.hide()
        layout.addWidget(self.error_label)

        btn_row = QHBoxLayout()
        btn_row.addStretch(1)
        self.cancel_btn = QPushButton("Cancel")
        self.cancel_btn.clicked.connect(self.reject)

        self.unlock_btn = QPushButton("Unlock & Launch")
        self.unlock_btn.setObjectName("primaryBtn")
        self.unlock_btn.setDefault(True)
        self.unlock_btn.clicked.connect(self._on_unlock)

        btn_row.addWidget(self.cancel_btn)
        btn_row.addWidget(self.unlock_btn)
        layout.addLayout(btn_row)

        self._cooldown_timer = QTimer(self)
        self._cooldown_timer.setInterval(1000)
        self._cooldown_timer.timeout.connect(self._on_cooldown_tick)

    def showEvent(self, event) -> None:
        super().showEvent(event)
        QTimer.singleShot(50, self._focus_input)

    def _focus_input(self) -> None:
        bring_window_to_front(int(self.winId()))
        self.raise_()
        self.activateWindow()
        self.secret_row.edit.setFocus()

    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        if self._drag_pos is not None and event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)
            event.accept()

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        self._drag_pos = None

    def _shake_card(self) -> None:
        orig = self.card.pos()
        anim = QPropertyAnimation(self.card, b"pos", self)
        anim.setDuration(260)
        anim.setEasingCurve(QEasingCurve.Type.OutQuad)
        anim.setKeyValueAt(0.0, orig)
        anim.setKeyValueAt(0.2, orig + QPoint(-10, 0))
        anim.setKeyValueAt(0.4, orig + QPoint(10, 0))
        anim.setKeyValueAt(0.6, orig + QPoint(-7, 0))
        anim.setKeyValueAt(0.8, orig + QPoint(7, 0))
        anim.setKeyValueAt(1.0, orig)
        anim.start()

    def _on_cooldown_tick(self) -> None:
        self._cooldown_remaining -= 1
        if self._cooldown_remaining <= 0:
            self._cooldown_timer.stop()
            self.secret_row.edit.setEnabled(True)
            self.unlock_btn.setEnabled(True)
            self.error_label.hide()
            self.secret_row.edit.setFocus()
        else:
            self.error_label.setText(
                f"Too many failed attempts. Try again in {self._cooldown_remaining}s."
            )

    def _on_unlock(self) -> None:
        if self._cooldown_remaining > 0:
            return

        if self.config.check_pin(self.secret_row.edit.text()):
            self.accept()
            return

        self._failed_attempts += 1
        self.secret_row.edit.clear()
        self._shake_card()

        max_attempts = int(self.config.get_setting("max_attempts", 5))
        cooldown_secs = int(self.config.get_setting("cooldown_seconds", 30))

        if self._failed_attempts >= max_attempts:
            self._failed_attempts = 0
            self._cooldown_remaining = cooldown_secs
            self.secret_row.edit.setEnabled(False)
            self.unlock_btn.setEnabled(False)
            self.error_label.setText(
                f"Too many failed attempts. Try again in {self._cooldown_remaining}s."
            )
            self.error_label.show()
            self._cooldown_timer.start()
        else:
            remaining = max_attempts - self._failed_attempts
            self.error_label.setText(
                f"Incorrect PIN or password ({remaining} attempts left)."
            )
            self.error_label.show()
            self.secret_row.edit.setFocus()


class RunningAppsDialog(QDialog):
    def __init__(self, already_locked: set[str], parent=None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Select Running Application")
        self.setWindowIcon(create_shield_icon(48, True))
        self.resize(560, 440)
        self.selected_app: tuple[str, str] | None = None

        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 20, 20, 20)
        layout.setSpacing(12)

        title = QLabel("Pick a Running Application")
        title.setObjectName("titleLabel")
        subtitle = QLabel(
            "Useful for apps like Discord, Spotify, or Store apps whose shortcuts point to launchers."
        )
        subtitle.setObjectName("subtitleLabel")
        subtitle.setWordWrap(True)
        layout.addWidget(title)
        layout.addWidget(subtitle)

        self.search_edit = QLineEdit()
        self.search_edit.setPlaceholderText("Filter running apps...")
        self.search_edit.textChanged.connect(self._filter_items)
        layout.addWidget(self.search_edit)

        self.list_widget = QListWidget()
        self.list_widget.setIconSize(QSize(24, 24))
        self.list_widget.itemDoubleClicked.connect(lambda _: self._accept_selected())
        layout.addWidget(self.list_widget, 1)

        self._populate(already_locked)

        btn_row = QHBoxLayout()
        refresh_btn = QPushButton("Refresh")
        refresh_btn.clicked.connect(lambda: self._populate(already_locked))
        btn_row.addWidget(refresh_btn)
        btn_row.addStretch(1)

        cancel_btn = QPushButton("Cancel")
        cancel_btn.clicked.connect(self.reject)
        select_btn = QPushButton("Lock Selected App")
        select_btn.setObjectName("primaryBtn")
        select_btn.clicked.connect(self._accept_selected)

        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(select_btn)
        layout.addLayout(btn_row)

    def _populate(self, already_locked: set[str]) -> None:
        self.list_widget.clear()
        seen: dict[str, tuple[str, str]] = {}

        for proc in psutil.process_iter(["name", "exe"]):
            try:
                exe = proc.info.get("exe")
                name = proc.info.get("name") or ""
                if not exe or not os.path.isfile(exe):
                    continue
                norm = normalize_exe_path(exe)
                if norm in already_locked or norm in seen:
                    continue
                # Skip Windows core system host processes for cleaner list
                lower_name = name.lower()
                if lower_name in {
                    "svchost.exe",
                    "conhost.exe",
                    "csrss.exe",
                    "lsass.exe",
                    "services.exe",
                    "wininit.exe",
                    "smss.exe",
                    "dwm.exe",
                    "fontdrvhost.exe",
                    "python.exe",
                    "pythonw.exe",
                }:
                    continue
                display_name = os.path.splitext(name)[0]
                seen[norm] = (display_name, exe)
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue

        for norm in sorted(seen, key=lambda k: seen[k][0].lower()):
            display_name, exe = seen[norm]
            item = QListWidgetItem(get_exe_icon(exe), f"{display_name}  —  {exe}")
            item.setData(Qt.ItemDataRole.UserRole, (display_name, exe))
            self.list_widget.addItem(item)

        self._filter_items(self.search_edit.text())

    def _filter_items(self, text: str) -> None:
        q = text.strip().lower()
        for i in range(self.list_widget.count()):
            item = self.list_widget.item(i)
            item.setHidden(q not in item.text().lower())

    def _accept_selected(self) -> None:
        item = self.list_widget.currentItem()
        if item is None:
            return
        self.selected_app = item.data(Qt.ItemDataRole.UserRole)
        self.accept()


class SettingsDialog(QDialog):
    def __init__(self, config: ConfigManager, parent=None) -> None:
        super().__init__(parent)
        self.config = config
        self.setWindowTitle("PyAppLocker Settings")
        self.setWindowIcon(create_shield_icon(48, True))
        self.setFixedWidth(460)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(14)

        title = QLabel("Settings")
        title.setObjectName("titleLabel")
        layout.addWidget(title)

        self.autostart_cb = QCheckBox("Start PyAppLocker automatically with Windows")
        self.autostart_cb.setChecked(is_autostart_enabled())
        layout.addWidget(self.autostart_cb)

        self.tray_cb = QCheckBox("Keep running in System Tray when window is closed")
        self.tray_cb.setChecked(bool(config.get_setting("minimize_to_tray", True)))
        layout.addWidget(self.tray_cb)

        self.protect_dash_cb = QCheckBox(
            "Require PIN / password to open dashboard, pause, or quit"
        )
        self.protect_dash_cb.setChecked(bool(config.get_setting("protect_dashboard", True)))
        layout.addWidget(self.protect_dash_cb)

        # Re-lock behavior
        relock_row = QHBoxLayout()
        relock_row.addWidget(QLabel("Re-lock unlocked app:"))
        self.relock_combo = QComboBox()
        self.relock_combo.addItem("Automatically when app closes", "until_closed")
        self.relock_combo.addItem("After timed duration (minutes)", "timed")
        current_mode = config.get_setting("relock_mode", "until_closed")
        idx = self.relock_combo.findData(current_mode)
        if idx >= 0:
            self.relock_combo.setCurrentIndex(idx)
        self.relock_combo.currentIndexChanged.connect(self._on_mode_changed)
        relock_row.addWidget(self.relock_combo, 1)
        layout.addLayout(relock_row)

        self.minutes_row = QHBoxLayout()
        self.minutes_lbl = QLabel("Unlock duration (minutes):")
        self.minutes_spin = QSpinBox()
        self.minutes_spin.setRange(1, 240)
        self.minutes_spin.setValue(int(config.get_setting("unlock_minutes", 15)))
        self.minutes_row.addWidget(self.minutes_lbl)
        self.minutes_row.addStretch(1)
        self.minutes_row.addWidget(self.minutes_spin)
        layout.addLayout(self.minutes_row)
        self._on_mode_changed()

        # Change PIN button
        pin_btn = QPushButton("Change Master PIN / Password...")
        pin_btn.clicked.connect(self._change_pin)
        layout.addWidget(pin_btn)

        self.status_lbl = QLabel("")
        self.status_lbl.setObjectName("errorLabel")
        self.status_lbl.hide()
        layout.addWidget(self.status_lbl)

        btn_row = QHBoxLayout()
        btn_row.addStretch(1)
        cancel_btn = QPushButton("Cancel")
        cancel_btn.clicked.connect(self.reject)
        save_btn = QPushButton("Save Settings")
        save_btn.setObjectName("primaryBtn")
        save_btn.clicked.connect(self._on_save)
        btn_row.addWidget(cancel_btn)
        btn_row.addWidget(save_btn)
        layout.addLayout(btn_row)

    def _on_mode_changed(self) -> None:
        is_timed = self.relock_combo.currentData() == "timed"
        self.minutes_lbl.setVisible(is_timed)
        self.minutes_spin.setVisible(is_timed)

    def _change_pin(self) -> None:
        dlg = SetupPinDialog(self.config, first_run=False, parent=self)
        dlg.exec()

    def _on_save(self) -> None:
        ok, msg = set_autostart(self.autostart_cb.isChecked())
        if not ok and self.autostart_cb.isChecked():
            self.status_lbl.setText(msg)
            self.status_lbl.show()
            return

        self.config.update_settings(
            {
                "minimize_to_tray": self.tray_cb.isChecked(),
                "protect_dashboard": self.protect_dash_cb.isChecked(),
                "relock_mode": self.relock_combo.currentData(),
                "unlock_minutes": self.minutes_spin.value(),
            }
        )
        self.accept()