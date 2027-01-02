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
    QAbstractItemView,
    QCheckBox,
    QComboBox,
    QDialog,
    QFileIconProvider,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMessageBox,
    QPushButton,
    QSpinBox,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
)

from config import ConfigManager, normalize_exe_path
from styles import create_shield_icon
from usage_tracker import UsageTracker, format_duration, format_timestamp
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


class AppUsageDialog(QDialog):
    """
    Shows live session stats, daily/total foreground focus time, and recent
    session history for a single app managed by PyAppLocker.
    """

    def __init__(
        self,
        app_entry: dict[str, Any],
        usage_tracker: UsageTracker,
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.app_entry = app_entry
        self.usage_tracker = usage_tracker
        self.norm_path = app_entry["norm_path"]

        self.setWindowTitle(f"Usage & Sessions — {app_entry['name']}")
        self.resize(740, 520)
        self.setMinimumSize(580, 400)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 18, 20, 18)
        layout.setSpacing(14)

        # Header
        header = QHBoxLayout()
        header.setSpacing(12)

        icon_lbl = QLabel()
        icon_lbl.setFixedSize(40, 40)
        icon_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        icon_lbl.setPixmap(get_exe_icon(app_entry["path"]).pixmap(36, 36))
        header.addWidget(icon_lbl)

        title_col = QVBoxLayout()
        title_col.setSpacing(2)
        name_lbl = QLabel(app_entry["name"])
        name_lbl.setObjectName("titleLabel")
        path_lbl = QLabel(app_entry["path"])
        path_lbl.setObjectName("pathLabel")
        path_lbl.setWordWrap(True)
        title_col.addWidget(name_lbl)
        title_col.addWidget(path_lbl)
        header.addLayout(title_col, 1)

        self.live_badge = QLabel("Stopped")
        self.live_badge.setObjectName("badgeDisabled")
        self.live_badge.setAlignment(Qt.AlignmentFlag.AlignCenter)
        header.addWidget(self.live_badge)

        layout.addLayout(header)

        # Summary stat cards
        cards_row = QHBoxLayout()
        cards_row.setSpacing(10)
        self.today_fg_val = self._make_stat_card(cards_row, "Today Foreground")
        self.total_fg_val = self._make_stat_card(cards_row, "All-Time Foreground")
        self.sessions_val = self._make_stat_card(cards_row, "Sessions")
        self.last_used_val = self._make_stat_card(cards_row, "Last Used")
        layout.addLayout(cards_row)

        # Current active session card
        self.current_card = QFrame()
        self.current_card.setObjectName("card")
        cur_layout = QVBoxLayout(self.current_card)
        cur_layout.setContentsMargins(14, 12, 14, 12)
        cur_layout.setSpacing(4)

        cur_heading = QLabel("Current Session")
        cur_heading.setObjectName("sectionLabel")
        self.cur_stats_lbl = QLabel("")
        self.cur_stats_lbl.setObjectName("subtitleLabel")
        self.cur_title_lbl = QLabel("")
        self.cur_title_lbl.setObjectName("pathLabel")
        self.cur_title_lbl.setWordWrap(True)

        cur_layout.addWidget(cur_heading)
        cur_layout.addWidget(self.cur_stats_lbl)
        cur_layout.addWidget(self.cur_title_lbl)
        layout.addWidget(self.current_card)

        # Session history table
        hist_lbl = QLabel("Recent Sessions")
        hist_lbl.setObjectName("sectionLabel")
        layout.addWidget(hist_lbl)

        self.table = QTableWidget(0, 6)
        self.table.setHorizontalHeaderLabels(
            ["Started", "Ended", "Foreground", "Total Open", "Switches", "Last Window Title"]
        )
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.verticalHeader().setVisible(False)
        self.table.setShowGrid(True)

        hdr = self.table.horizontalHeader()
        hdr.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(3, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(4, QHeaderView.ResizeMode.ResizeToContents)
        hdr.setSectionResizeMode(5, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.table, 1)

        # Footer actions
        btn_row = QHBoxLayout()
        clear_btn = QPushButton("Clear History")
        clear_btn.setObjectName("dangerBtn")
        clear_btn.clicked.connect(self._on_clear_history)
        btn_row.addWidget(clear_btn)
        btn_row.addStretch(1)

        close_btn = QPushButton("Close")
        close_btn.setObjectName("primaryBtn")
        close_btn.clicked.connect(self.accept)
        btn_row.addWidget(close_btn)
        layout.addLayout(btn_row)

        self._refresh()
        self._timer = QTimer(self)
        self._timer.setInterval(1000)
        self._timer.timeout.connect(self._refresh)
        self._timer.start()

    def _make_stat_card(self, parent_layout: QHBoxLayout, caption: str) -> QLabel:
        card = QFrame()
        card.setObjectName("card")
        box = QVBoxLayout(card)
        box.setContentsMargins(12, 10, 12, 10)
        box.setSpacing(2)

        cap_lbl = QLabel(caption)
        cap_lbl.setObjectName("statCaptionLabel")
        val_lbl = QLabel("—")
        val_lbl.setObjectName("statValueLabel")

        box.addWidget(cap_lbl)
        box.addWidget(val_lbl)
        parent_layout.addWidget(card, 1)
        return val_lbl

    def _refresh(self) -> None:
        summary = self.usage_tracker.get_app_summary(self.norm_path)

        if summary["is_foreground"]:
            self.live_badge.setText("In Foreground")
            self.live_badge.setObjectName("badgeUnlocked")
        elif summary["is_running"]:
            self.live_badge.setText("Running")
            self.live_badge.setObjectName("badgeLocked")
        else:
            self.live_badge.setText("Stopped")
            self.live_badge.setObjectName("badgeDisabled")
        self.live_badge.style().unpolish(self.live_badge)
        self.live_badge.style().polish(self.live_badge)

        self.today_fg_val.setText(format_duration(summary["today_fg_seconds"]))
        self.total_fg_val.setText(format_duration(summary["total_fg_seconds"]))
        self.sessions_val.setText(str(summary["session_count"]))
        self.last_used_val.setText(format_timestamp(summary["last_used"]))

        cur = summary["current_session"]
        if cur is not None:
            self.current_card.show()
            rss_txt = f"{cur['current_rss_mb']:.0f} MB RAM" if cur["current_rss_mb"] > 0 else "RAM n/a"
            self.cur_stats_lbl.setText(
                f"Foreground: {format_duration(cur['fg_seconds'])}   •   "
                f"Open: {format_duration(cur['total_seconds'])}   •   "
                f"Switches: {cur['fg_switches']}   •   "
                f"{cur['pid_count']} proc(s)   •   {rss_txt}"
            )
            title = cur.get("last_title", "")
            self.cur_title_lbl.setText(
                f"Active window: {title}" if title else "Active window: (none captured yet)"
            )
        else:
            self.current_card.hide()

        history = self.usage_tracker.get_app_history(self.norm_path)
        self.table.setRowCount(len(history))
        for row_idx, s in enumerate(history):
            items = [
                format_timestamp(s.get("started_at")),
                format_timestamp(s.get("ended_at")),
                format_duration(float(s.get("fg_seconds", 0.0))),
                format_duration(float(s.get("total_seconds", 0.0))),
                str(int(s.get("fg_switches", 0))),
                s.get("last_title", "") or "—",
            ]
            for col_idx, text in enumerate(items):
                item = QTableWidgetItem(text)
                if col_idx in (2, 3, 4):
                    item.setTextAlignment(
                        Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter
                    )
                self.table.setItem(row_idx, col_idx, item)

    def _on_clear_history(self) -> None:
        reply = QMessageBox.question(
            self,
            "Clear Usage History",
            f"Clear saved session history for '{self.app_entry['name']}'?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        self.usage_tracker.clear_app_history(self.norm_path)
        self._refresh()

    def closeEvent(self, event) -> None:
        self._timer.stop()
        super().closeEvent(event)