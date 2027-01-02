import argparse
import os
import sys
from pathlib import Path
from typing import Any

from PyQt6.QtCore import QPoint, QRectF, Qt, QTimer
from PyQt6.QtGui import QAction, QColor, QPainter, QPen
from PyQt6.QtNetwork import QLocalServer, QLocalSocket
from PyQt6.QtWidgets import (
    QApplication,
    QCheckBox,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMenu,
    QMessageBox,
    QPushButton,
    QScrollArea,
    QSizePolicy,
    QSystemTrayIcon,
    QVBoxLayout,
    QWidget,
)

from config import ConfigManager, normalize_exe_path
from monitor import AppMonitor
from styles import DARK_QSS, create_shield_icon
from ui_dialogs import (
    AppUsageDialog,
    AuthDialog,
    RunningAppsDialog,
    SettingsDialog,
    SetupPinDialog,
    UnlockPromptDialog,
    get_exe_icon,
)
from usage_tracker import UsageTracker, format_duration
from win_utils import bring_window_to_front, is_admin, launch_process, resolve_shortcut


SINGLE_INSTANCE_KEY = "PyAppLockerSingleInstanceV1"


class ElidedLabel(QLabel):
    def __init__(
        self,
        text: str = "",
        elide_mode: Qt.TextElideMode = Qt.TextElideMode.ElideMiddle,
        parent=None,
    ) -> None:
        super().__init__(text, parent)
        self._full_text = text
        self._elide_mode = elide_mode
        self.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        self.setMinimumWidth(0)

    def setText(self, text: str) -> None:
        self._full_text = text
        self._update_elided()

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        self._update_elided()

    def _update_elided(self) -> None:
        avail = max(20, self.width())
        elided = self.fontMetrics().elidedText(self._full_text, self._elide_mode, avail)
        super().setText(elided)


class ToggleSwitch(QCheckBox):
    def __init__(self, parent=None) -> None:
        super().__init__(parent)
        self.setFixedSize(44, 24)
        self.setCursor(Qt.CursorShape.PointingHandCursor)

    def hitButton(self, pos: QPoint) -> bool:
        return self.contentsRect().contains(pos)

    def paintEvent(self, event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        rect = QRectF(1.0, 1.0, self.width() - 2.0, self.height() - 2.0)
        checked = self.isChecked()

        track_color = QColor("#6366F1") if checked else QColor("#334155")
        border_color = QColor("#818CF8") if checked else QColor("#475569")

        painter.setBrush(track_color)
        painter.setPen(QPen(border_color, 1.2))
        painter.drawRoundedRect(rect, rect.height() / 2.0, rect.height() / 2.0)

        thumb_d = self.height() - 8.0
        thumb_x = (self.width() - thumb_d - 4.0) if checked else 4.0
        thumb_y = 4.0

        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(QColor("#FFFFFF"))
        painter.drawEllipse(QRectF(thumb_x, thumb_y, thumb_d, thumb_d))
        painter.end()


class AppRowWidget(QFrame):
    def __init__(
        self,
        app_entry: dict[str, Any],
        is_unlocked: bool,
        usage_summary: dict[str, Any],
        on_toggle,
        on_remove,
        on_info,
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.setObjectName("appRow")
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
        self.app_entry = app_entry
        norm_path = app_entry["norm_path"]

        layout = QHBoxLayout(self)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(12)

        icon_lbl = QLabel()
        icon_lbl.setFixedSize(38, 38)
        icon_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        icon_lbl.setPixmap(get_exe_icon(app_entry["path"]).pixmap(32, 32))
        layout.addWidget(icon_lbl)

        info_col = QVBoxLayout()
        info_col.setSpacing(2)
        name_lbl = ElidedLabel(app_entry["name"], Qt.TextElideMode.ElideRight)
        name_lbl.setObjectName("sectionLabel")
        path_lbl = ElidedLabel(app_entry["path"], Qt.TextElideMode.ElideMiddle)
        path_lbl.setObjectName("pathLabel")
        path_lbl.setToolTip(app_entry["path"])

        self.stats_lbl = ElidedLabel("", Qt.TextElideMode.ElideRight)
        self.stats_lbl.setObjectName("statsLabel")
        self.update_usage_summary(usage_summary)

        info_col.addWidget(name_lbl)
        info_col.addWidget(path_lbl)
        info_col.addWidget(self.stats_lbl)
        layout.addLayout(info_col, 1)

        enabled = bool(app_entry.get("enabled", True))
        status_badge = QLabel()
        status_badge.setFixedWidth(74)
        status_badge.setAlignment(Qt.AlignmentFlag.AlignCenter)
        if not enabled:
            status_badge.setText("Disabled")
            status_badge.setObjectName("badgeDisabled")
        elif is_unlocked:
            status_badge.setText("Unlocked")
            status_badge.setObjectName("badgeUnlocked")
        else:
            status_badge.setText("Locked")
            status_badge.setObjectName("badgeLocked")
        layout.addWidget(status_badge)

        info_btn = QPushButton("Info")
        info_btn.setObjectName("iconBtn")
        info_btn.setFixedWidth(56)
        info_btn.setToolTip("View foreground time and session history")
        info_btn.clicked.connect(lambda: on_info(app_entry))
        layout.addWidget(info_btn)

        toggle = ToggleSwitch()
        toggle.setChecked(enabled)
        toggle.setToolTip("Enable or disable lock for this app")
        toggle.toggled.connect(lambda checked: on_toggle(norm_path, checked))
        layout.addWidget(toggle)

        remove_btn = QPushButton("Remove")
        remove_btn.setObjectName("dangerBtn")
        remove_btn.setFixedWidth(78)
        remove_btn.clicked.connect(lambda: on_remove(norm_path, app_entry["name"]))
        layout.addWidget(remove_btn)

    def update_usage_summary(self, summary: dict[str, Any]) -> None:
        today_fg = format_duration(float(summary.get("today_fg_seconds", 0.0)))
        if summary.get("is_foreground"):
            cur_fg = format_duration(float(summary.get("current_fg_seconds", 0.0)))
            text = f"In focus • Session FG {cur_fg} • Today {today_fg}"
            obj_name = "statsActiveLabel"
        elif summary.get("is_running"):
            cur_fg = format_duration(float(summary.get("current_fg_seconds", 0.0)))
            cur_open = format_duration(float(summary.get("current_total_seconds", 0.0)))
            text = f"Running ({cur_open}) • Session FG {cur_fg} • Today {today_fg}"
            obj_name = "statsLabel"
        else:
            sessions = int(summary.get("session_count", 0))
            if sessions > 0:
                text = f"Today FG {today_fg} • {sessions} session(s)"
            else:
                text = "No usage recorded yet"
            obj_name = "statsLabel"

        if self.stats_lbl.objectName() != obj_name:
            self.stats_lbl.setObjectName(obj_name)
            self.stats_lbl.style().unpolish(self.stats_lbl)
            self.stats_lbl.style().polish(self.stats_lbl)
        self.stats_lbl.setText(text)


class MainWindow(QMainWindow):
    def __init__(
        self,
        config: ConfigManager,
        monitor: AppMonitor,
        usage_tracker: UsageTracker,
        start_minimized: bool = False,
    ) -> None:
        super().__init__()
        self.config = config
        self.monitor = monitor
        self.usage_tracker = usage_tracker
        self._force_quit = False
        self._dashboard_authenticated = False
        self._active_prompt_open = False
        self._row_widgets: dict[str, AppRowWidget] = {}

        self.setWindowTitle("PyAppLocker")
        self.setWindowIcon(create_shield_icon(64, True))
        self.resize(900, 600)
        self.setMinimumSize(660, 440)

        self._build_ui()
        self._build_tray()
        self._connect_monitor()
        self._sync_monitor_config()
        self._refresh_app_list()

        self._stats_timer = QTimer(self)
        self._stats_timer.setInterval(1000)
        self._stats_timer.timeout.connect(self._refresh_usage_labels)
        self._stats_timer.start()

        if start_minimized:
            self.hide()
            if self.tray.isVisible():
                self.tray.showMessage(
                    "PyAppLocker",
                    "Running in the background. Locked apps require your PIN/password.",
                    QSystemTrayIcon.MessageIcon.Information,
                    3000,
                )

    def _build_ui(self) -> None:
        central = QWidget()
        central.setObjectName("centralContainer")
        self.setCentralWidget(central)

        root = QVBoxLayout(central)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)

        # Header bar
        header = QFrame()
        header.setObjectName("headerBar")
        header_layout = QHBoxLayout(header)
        header_layout.setContentsMargins(20, 14, 20, 14)
        header_layout.setSpacing(12)

        logo = QLabel()
        logo.setPixmap(create_shield_icon(36, True).pixmap(36, 36))
        header_layout.addWidget(logo)

        brand_col = QVBoxLayout()
        brand_col.setSpacing(1)
        title = QLabel("PyAppLocker")
        title.setObjectName("titleLabel")
        subtitle = QLabel("Background application lock & shortcut guard")
        subtitle.setObjectName("subtitleLabel")
        brand_col.addWidget(title)
        brand_col.addWidget(subtitle)
        header_layout.addLayout(brand_col)

        header_layout.addStretch(1)

        self.status_pill = QLabel()
        header_layout.addWidget(self.status_pill)

        self.pause_btn = QPushButton()
        self.pause_btn.clicked.connect(self._toggle_global_protection)
        header_layout.addWidget(self.pause_btn)

        settings_btn = QPushButton("Settings")
        settings_btn.clicked.connect(self._open_settings)
        header_layout.addWidget(settings_btn)

        root.addWidget(header)

        # Main content area
        content = QVBoxLayout()
        content.setContentsMargins(20, 18, 20, 18)
        content.setSpacing(14)

        # Action toolbar
        toolbar = QHBoxLayout()
        toolbar.setSpacing(10)

        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText("Search locked apps by name or path...")
        self.search_input.textChanged.connect(self._refresh_app_list)
        toolbar.addWidget(self.search_input, 1)

        relock_btn = QPushButton("Re-lock All")
        relock_btn.setToolTip("Immediately clear all active unlocked app sessions")
        relock_btn.clicked.connect(self.monitor.relock_all)
        toolbar.addWidget(relock_btn)

        running_btn = QPushButton("Pick Running App")
        running_btn.clicked.connect(self._pick_running_app)
        toolbar.addWidget(running_btn)

        add_btn = QPushButton("+ Add App / Shortcut")
        add_btn.setObjectName("primaryBtn")
        add_btn.clicked.connect(self._browse_add_app)
        toolbar.addWidget(add_btn)

        content.addLayout(toolbar)

        # App list scroll area
        self.scroll_area = QScrollArea()
        self.scroll_area.setWidgetResizable(True)
        self.scroll_area.setHorizontalScrollBarPolicy(
            Qt.ScrollBarPolicy.ScrollBarAlwaysOff
        )

        self.list_container = QWidget()
        self.list_container.setObjectName("listContainer")
        self.list_layout = QVBoxLayout(self.list_container)
        self.list_layout.setContentsMargins(0, 0, 4, 0)
        self.list_layout.setSpacing(10)
        self.scroll_area.setWidget(self.list_container)

        content.addWidget(self.scroll_area, 1)

        # Footer info
        footer = QHBoxLayout()
        self.count_label = QLabel("")
        self.count_label.setObjectName("subtitleLabel")
        footer.addWidget(self.count_label)
        footer.addStretch(1)

        priv_text = (
            "Running as Administrator"
            if is_admin()
            else "Standard mode (tip: run as Admin to lock UAC-elevated apps)"
        )
        priv_lbl = QLabel(priv_text)
        priv_lbl.setObjectName("pathLabel")
        footer.addWidget(priv_lbl)
        content.addLayout(footer)

        root.addLayout(content, 1)
        self._update_protection_header()

    def _build_tray(self) -> None:
        self.tray = QSystemTrayIcon(self)
        self.tray.setIcon(create_shield_icon(64, self.config.is_protection_enabled()))
        self.tray.setToolTip("PyAppLocker — Background Protection")

        menu = QMenu()
        open_act = QAction("Open PyAppLocker", self)
        # Let the native tray menu close before opening a modal auth prompt.
        open_act.triggered.connect(self._open_from_tray)
        menu.addAction(open_act)

        self.tray_toggle_act = QAction(self)
        self.tray_toggle_act.triggered.connect(self._toggle_global_protection)
        menu.addAction(self.tray_toggle_act)

        relock_act = QAction("Re-lock All Sessions", self)
        relock_act.triggered.connect(self.monitor.relock_all)
        menu.addAction(relock_act)

        menu.addSeparator()
        quit_act = QAction("Quit PyAppLocker", self)
        quit_act.triggered.connect(self._quit_from_tray)
        menu.addAction(quit_act)

        self.tray.setContextMenu(menu)
        self.tray.activated.connect(self._on_tray_activated)
        self.tray.show()
        self._update_tray_labels()

    def _connect_monitor(self) -> None:
        self.monitor.app_intercepted.connect(self._on_app_intercepted)
        self.monitor.status_changed.connect(self._refresh_app_list)
        self.monitor.access_error.connect(self._on_access_error)

    def _sync_monitor_config(self) -> None:
        self.monitor.configure(
            apps=self.config.get_locked_apps(),
            protection_enabled=self.config.is_protection_enabled(),
            relock_mode=self.config.get_setting("relock_mode", "until_closed"),
            unlock_minutes=int(self.config.get_setting("unlock_minutes", 15)),
        )

    def _update_protection_header(self) -> None:
        active = self.config.is_protection_enabled()
        if active:
            self.status_pill.setText("● Protection Active")
            self.status_pill.setObjectName("statusActive")
            self.pause_btn.setText("Pause")
        else:
            self.status_pill.setText("● Protection Paused")
            self.status_pill.setObjectName("statusPaused")
            self.pause_btn.setText("Resume")
        # Force QSS refresh for dynamic objectName
        self.status_pill.style().unpolish(self.status_pill)
        self.status_pill.style().polish(self.status_pill)

        if hasattr(self, "tray"):
            self.tray.setIcon(create_shield_icon(64, active))
            self._update_tray_labels()

    def _update_tray_labels(self) -> None:
        active = self.config.is_protection_enabled()
        self.tray_toggle_act.setText(
            "Pause Protection" if active else "Resume Protection"
        )

    def _refresh_app_list(self) -> None:
        self._row_widgets.clear()
        while self.list_layout.count():
            item = self.list_layout.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()

        apps = self.config.get_locked_apps()
        query = self.search_input.text().strip().lower()
        filtered = [
            a
            for a in apps
            if not query
            or query in a["name"].lower()
            or query in a["path"].lower()
        ]

        if not filtered:
            empty_card = QFrame()
            empty_card.setObjectName("card")
            empty_layout = QVBoxLayout(empty_card)
            empty_layout.setContentsMargins(28, 36, 28, 36)
            empty_layout.setSpacing(6)
            empty_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

            msg = (
                "No locked apps yet."
                if not apps
                else "No locked apps match your search."
            )
            lbl = QLabel(msg)
            lbl.setObjectName("sectionLabel")
            lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)

            sub = QLabel(
                'Click "+ Add App / Shortcut" or "Pick Running App" to lock any desktop shortcut or executable.'
                if not apps
                else "Try a different filter term."
            )
            sub.setObjectName("subtitleLabel")
            sub.setAlignment(Qt.AlignmentFlag.AlignCenter)
            sub.setWordWrap(True)

            empty_layout.addWidget(lbl)
            empty_layout.addWidget(sub)
            self.list_layout.addWidget(empty_card)
        else:
            for app in filtered:
                unlocked = self.monitor.is_app_currently_unlocked(app["norm_path"])
                summary = self.usage_tracker.get_app_summary(app["norm_path"])
                row = AppRowWidget(
                    app_entry=app,
                    is_unlocked=unlocked,
                    usage_summary=summary,
                    on_toggle=self._on_toggle_app,
                    on_remove=self._on_remove_app,
                    on_info=self._open_app_info,
                )
                self._row_widgets[app["norm_path"]] = row
                self.list_layout.addWidget(row)

        self.list_layout.addStretch(1)
        enabled_count = sum(1 for a in apps if a.get("enabled", True))
        self.count_label.setText(
            f"{len(apps)} app(s) configured  •  {enabled_count} actively locked"
        )

    def _refresh_usage_labels(self) -> None:
        if not self.isVisible() or self.isMinimized():
            return
        for norm_path, row in self._row_widgets.items():
            row.update_usage_summary(self.usage_tracker.get_app_summary(norm_path))

    def _open_app_info(self, app_entry: dict[str, Any]) -> None:
        dlg = AppUsageDialog(app_entry, self.usage_tracker, parent=self)
        dlg.exec()
        self._refresh_usage_labels()

    def _require_auth_if_needed(self, prompt_text: str) -> bool:
        if not self.config.get_setting("protect_dashboard", True):
            return True
        dlg = AuthDialog(self.config, prompt_text=prompt_text, parent=self)
        return dlg.exec() == AuthDialog.DialogCode.Accepted

    def request_show_dashboard(self) -> None:
        if self.isVisible() and not self.isMinimized():
            self.raise_()
            self.activateWindow()
            bring_window_to_front(int(self.winId()))
            return

        if not self._dashboard_authenticated:
            if not self._require_auth_if_needed(
                "Enter your master PIN or password to open PyAppLocker."
            ):
                return
            self._dashboard_authenticated = True

        self.showNormal()
        self.raise_()
        self.activateWindow()
        bring_window_to_front(int(self.winId()))

    def _open_from_tray(self, _checked: bool = False) -> None:
        QTimer.singleShot(0, self.request_show_dashboard)

    def _on_tray_activated(self, reason: QSystemTrayIcon.ActivationReason) -> None:
        if reason in (
            QSystemTrayIcon.ActivationReason.DoubleClick,
            QSystemTrayIcon.ActivationReason.Trigger,
        ):
            self._open_from_tray()

    def _browse_add_app(self) -> None:
        desktop = str(Path.home() / "Desktop")
        start_dir = desktop if os.path.isdir(desktop) else str(Path.home())
        file_path, _ = QFileDialog.getOpenFileName(
            self,
            "Select Application or Desktop Shortcut",
            start_dir,
            "Applications & Shortcuts (*.exe *.lnk);;Executables (*.exe);;Shortcuts (*.lnk);;All Files (*.*)",
        )
        if not file_path:
            return

        display_name = Path(file_path).stem
        target_exe = file_path

        if file_path.lower().endswith(".lnk"):
            resolved_target, _ = resolve_shortcut(file_path)
            if not resolved_target or not os.path.isfile(resolved_target):
                QMessageBox.warning(
                    self,
                    "Could Not Resolve Shortcut",
                    "Could not resolve a valid executable from that shortcut. "
                    "Please select the .exe directly or use 'Pick Running App'.",
                )
                return
            target_exe = resolved_target

        self._add_locked_exe(target_exe, display_name)

    def _pick_running_app(self) -> None:
        already = {a["norm_path"] for a in self.config.get_locked_apps()}
        dlg = RunningAppsDialog(already, parent=self)
        if dlg.exec() == RunningAppsDialog.DialogCode.Accepted and dlg.selected_app:
            name, exe = dlg.selected_app
            self._add_locked_exe(exe, name)

    def _add_locked_exe(self, exe_path: str, name: str) -> None:
        norm = normalize_exe_path(exe_path)
        own_exe = normalize_exe_path(sys.executable)
        if norm == own_exe:
            QMessageBox.warning(
                self,
                "Cannot Lock Host Executable",
                "Locking the Python interpreter or PyAppLocker executable itself would lock you out.",
            )
            return

        if os.path.basename(norm) == "update.exe":
            QMessageBox.information(
                self,
                "Launcher Stub Selected",
                "Note: 'Update.exe' is a launcher used by apps like Discord.\n"
                "If launching from the app itself bypasses the lock, launch the app once "
                "and add its main executable via 'Pick Running App'.",
            )

        ok, msg = self.config.add_app(exe_path, name=name)
        if not ok:
            QMessageBox.information(self, "Already Locked", msg)
            return

        self._sync_monitor_config()
        self._refresh_app_list()

    def _on_toggle_app(self, norm_path: str, enabled: bool) -> None:
        self.config.set_app_enabled(norm_path, enabled)
        self._sync_monitor_config()
        self._refresh_app_list()

    def _on_remove_app(self, norm_path: str, name: str) -> None:
        reply = QMessageBox.question(
            self,
            "Remove Locked App",
            f"Remove '{name}' from your locked applications?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
        )
        if reply != QMessageBox.StandardButton.Yes:
            return
        self.config.remove_app(norm_path)
        self._sync_monitor_config()
        self._refresh_app_list()

    def _toggle_global_protection(self) -> None:
        currently_active = self.config.is_protection_enabled()
        if currently_active:
            if not self._require_auth_if_needed(
                "Enter your master PIN or password to pause protection."
            ):
                return
        self.config.set_protection_enabled(not currently_active)
        self._sync_monitor_config()
        self._update_protection_header()

    def _open_settings(self) -> None:
        dlg = SettingsDialog(self.config, parent=self)
        if dlg.exec() == SettingsDialog.DialogCode.Accepted:
            self._sync_monitor_config()
            self._refresh_app_list()

    def _on_access_error(self, app_name: str, msg: str) -> None:
        if self.tray.isVisible():
            self.tray.showMessage(
                f"PyAppLocker — {app_name}",
                msg,
                QSystemTrayIcon.MessageIcon.Warning,
                5000,
            )

    def _on_app_intercepted(
        self, app_entry: dict[str, Any], cmdline: list[str], cwd: str
    ) -> None:
        norm_path = app_entry["norm_path"]
        dlg = UnlockPromptDialog(self.config, app_entry, parent=None)
        result = dlg.exec()

        if result == UnlockPromptDialog.DialogCode.Accepted:
            self.monitor.grant_unlock(norm_path)
            self._refresh_app_list()
            ok, err = launch_process(cmdline, app_entry["path"], cwd)
            if not ok and err:
                QMessageBox.warning(
                    None,
                    f"Launch Failed — {app_entry['name']}",
                    f"Unlocked, but failed to relaunch application:\n{err}",
                )
        else:
            self.monitor.cancel_prompt(norm_path)

    def _quit_from_tray(self) -> None:
        if not self._require_auth_if_needed(
            "Enter your master PIN or password to quit PyAppLocker."
        ):
            return
        self._force_quit = True
        self.monitor.stop()
        self.tray.hide()
        QApplication.quit()

    def closeEvent(self, event) -> None:
        if (
            not self._force_quit
            and self.config.get_setting("minimize_to_tray", True)
            and self.tray.isVisible()
        ):
            event.ignore()
            self._dashboard_authenticated = False
            self.hide()
            self.tray.showMessage(
                "PyAppLocker",
                "Still protecting your apps in the background.",
                QSystemTrayIcon.MessageIcon.Information,
                2500,
            )
            return

        self.monitor.stop()
        self.tray.hide()
        super().closeEvent(event)


def try_signal_existing_instance() -> bool:
    socket = QLocalSocket()
    socket.connectToServer(SINGLE_INSTANCE_KEY)
    if socket.waitForConnected(400):
        socket.write(b"SHOW")
        socket.flush()
        socket.waitForBytesWritten(300)
        socket.disconnectFromServer()
        return True
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="PyAppLocker")
    parser.add_argument(
        "--minimized",
        action="store_true",
        help="Start hidden in the system tray",
    )
    args, qt_args = parser.parse_known_args()

    app = QApplication([sys.argv[0]] + qt_args)
    app.setApplicationName("PyAppLocker")
    app.setQuitOnLastWindowClosed(False)
    app.setStyleSheet(DARK_QSS)

    if try_signal_existing_instance():
        return 0

    # Clean up any stale socket from an ungraceful crash
    QLocalServer.removeServer(SINGLE_INSTANCE_KEY)
    server = QLocalServer()
    server.listen(SINGLE_INSTANCE_KEY)

    config = ConfigManager()
    if not config.has_pin():
        setup = SetupPinDialog(config, first_run=True)
        if setup.exec() != SetupPinDialog.DialogCode.Accepted:
            return 0

    usage_tracker = UsageTracker()
    monitor = AppMonitor(usage_tracker=usage_tracker)
    window = MainWindow(config, monitor, usage_tracker, start_minimized=args.minimized)
    monitor.start()

    if not args.minimized:
        window._dashboard_authenticated = True
        window.show()

    def handle_new_connection() -> None:
        conn = server.nextPendingConnection()
        if conn is not None:
            conn.waitForReadyRead(200)
            conn.close()
            conn.deleteLater()
            QTimer.singleShot(0, window.request_show_dashboard)

    server.newConnection.connect(handle_new_connection)
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
