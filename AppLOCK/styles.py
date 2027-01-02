from PyQt6.QtCore import QPointF, QRectF, Qt
from PyQt6.QtGui import (
    QColor,
    QIcon,
    QLinearGradient,
    QPainter,
    QPainterPath,
    QPen,
    QPixmap,
)


DARK_QSS = """
* {
    font-family: "Segoe UI", "Inter", sans-serif;
    color: #F1F5F9;
}

QMainWindow, QDialog {
    background-color: #0B1120;
}

QWidget#centralContainer {
    background-color: #0B1120;
}

QFrame#headerBar {
    background-color: #111827;
    border-bottom: 1px solid #1E293B;
}

QFrame#card, QFrame#appRow {
    background-color: #151E32;
    border: 1px solid #23304A;
    border-radius: 12px;
}

QFrame#appRow:hover {
    border: 1px solid #3B4E75;
    background-color: #18233A;
}

QFrame#unlockCard {
    background-color: #111827;
    border: 1px solid #334155;
    border-radius: 16px;
}

QLabel#titleLabel {
    font-size: 18px;
    font-weight: 700;
    color: #F8FAFC;
}

QLabel#subtitleLabel {
    font-size: 12px;
    color: #94A3B8;
}

QLabel#sectionLabel {
    font-size: 13px;
    font-weight: 600;
    color: #CBD5E1;
}

QLabel#pathLabel {
    font-size: 11px;
    color: #64748B;
}

QLabel#statsLabel {
    font-size: 11px;
    color: #94A3B8;
}

QLabel#statsActiveLabel {
    font-size: 11px;
    color: #34D399;
    font-weight: 600;
}

QLabel#statValueLabel {
    font-size: 16px;
    font-weight: 700;
    color: #F8FAFC;
}

QLabel#statCaptionLabel {
    font-size: 11px;
    color: #94A3B8;
}

QTableWidget {
    background-color: #0F172A;
    border: 1px solid #23304A;
    border-radius: 10px;
    gridline-color: #1E293B;
    color: #E2E8F0;
    selection-background-color: rgba(99, 102, 241, 0.25);
    selection-color: #FFFFFF;
}

QHeaderView::section {
    background-color: #151E32;
    color: #94A3B8;
    border: none;
    border-bottom: 1px solid #23304A;
    padding: 7px 10px;
    font-size: 11px;
    font-weight: 600;
}

QTableWidget QTableCornerButton::section {
    background-color: #151E32;
    border: none;
}

QTableWidget, QAbstractItemView {
    color-scheme: dark;
}

QLabel#errorLabel {
    font-size: 12px;
    color: #F87171;
    font-weight: 600;
}

QLabel#statusActive {
    background-color: rgba(16, 185, 129, 0.14);
    color: #34D399;
    border: 1px solid rgba(16, 185, 129, 0.35);
    border-radius: 11px;
    padding: 3px 10px;
    font-size: 11px;
    font-weight: 600;
}

QLabel#statusPaused {
    background-color: rgba(245, 158, 11, 0.14);
    color: #FBBF24;
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: 11px;
    padding: 3px 10px;
    font-size: 11px;
    font-weight: 600;
}

QLabel#badgeLocked {
    background-color: rgba(99, 102, 241, 0.16);
    color: #A5B4FC;
    border: 1px solid rgba(99, 102, 241, 0.35);
    border-radius: 10px;
    padding: 2px 9px;
    font-size: 11px;
    font-weight: 600;
}

QLabel#badgeUnlocked {
    background-color: rgba(16, 185, 129, 0.15);
    color: #34D399;
    border: 1px solid rgba(16, 185, 129, 0.35);
    border-radius: 10px;
    padding: 2px 9px;
    font-size: 11px;
    font-weight: 600;
}

QLabel#badgeDisabled {
    background-color: rgba(100, 116, 139, 0.18);
    color: #94A3B8;
    border: 1px solid rgba(100, 116, 139, 0.35);
    border-radius: 10px;
    padding: 2px 9px;
    font-size: 11px;
    font-weight: 600;
}

QLineEdit, QComboBox, QSpinBox {
    background-color: #0F172A;
    border: 1px solid #293548;
    border-radius: 9px;
    padding: 8px 12px;
    font-size: 13px;
    color: #F8FAFC;
    selection-background-color: #6366F1;
}

QLineEdit:focus, QComboBox:focus, QSpinBox:focus {
    border: 1px solid #6366F1;
}

QComboBox::drop-down {
    border: none;
    width: 24px;
}

QComboBox QAbstractItemView {
    background-color: #151E32;
    border: 1px solid #334155;
    selection-background-color: #4F46E5;
}

QPushButton {
    background-color: #1E293B;
    border: 1px solid #334155;
    border-radius: 9px;
    padding: 8px 15px;
    font-size: 13px;
    font-weight: 600;
    color: #E2E8F0;
}

QPushButton:hover {
    background-color: #273549;
    border: 1px solid #475569;
}

QPushButton:pressed {
    background-color: #1A2436;
}

QPushButton#primaryBtn {
    background-color: #6366F1;
    border: 1px solid #818CF8;
    color: #FFFFFF;
}

QPushButton#primaryBtn:hover {
    background-color: #5558E6;
}

QPushButton#primaryBtn:pressed {
    background-color: #4F46E5;
}

QPushButton#primaryBtn:disabled {
    background-color: #334155;
    border: 1px solid #475569;
    color: #94A3B8;
}

QPushButton#dangerBtn {
    background-color: rgba(239, 68, 68, 0.14);
    border: 1px solid rgba(239, 68, 68, 0.35);
    color: #FCA5A5;
    padding: 6px 11px;
}

QPushButton#dangerBtn:hover {
    background-color: rgba(239, 68, 68, 0.25);
    border: 1px solid rgba(239, 68, 68, 0.6);
    color: #FEE2E2;
}

QPushButton#iconBtn {
    background-color: #0F172A;
    border: 1px solid #293548;
    border-radius: 8px;
    padding: 6px 10px;
    color: #94A3B8;
}

QPushButton#iconBtn:hover {
    color: #F8FAFC;
    border: 1px solid #475569;
}

QCheckBox {
    spacing: 10px;
    font-size: 13px;
    color: #E2E8F0;
}

QScrollArea, QWidget#listContainer {
    border: none;
    background-color: transparent;
}

QScrollArea > QWidget > QWidget {
    background-color: transparent;
}

QScrollBar:vertical {
    background: transparent;
    width: 8px;
    margin: 2px;
}

QScrollBar::handle:vertical {
    background: #334155;
    border-radius: 4px;
    min-height: 24px;
}

QScrollBar::handle:vertical:hover {
    background: #475569;
}

QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {
    height: 0px;
}

QScrollBar::corner {
    background: transparent;
}

QListWidget {
    background-color: #0F172A;
    border: 1px solid #23304A;
    border-radius: 10px;
    padding: 4px;
    outline: none;
}

QListWidget::item {
    padding: 8px 10px;
    border-radius: 7px;
    color: #E2E8F0;
}

QListWidget::item:selected {
    background-color: rgba(99, 102, 241, 0.25);
    border: 1px solid rgba(99, 102, 241, 0.5);
    color: #FFFFFF;
}

QListWidget::item:hover:!selected {
    background-color: #18233A;
}

QMenu {
    background-color: #151E32;
    border: 1px solid #334155;
    border-radius: 8px;
    padding: 5px;
}

QMenu::item {
    padding: 7px 20px;
    border-radius: 6px;
}

QMenu::item:selected {
    background-color: #4F46E5;
}
"""


def create_shield_icon(size: int = 64, active: bool = True) -> QIcon:
    pixmap = QPixmap(size, size)
    pixmap.fill(Qt.GlobalColor.transparent)

    painter = QPainter(pixmap)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)

    w = float(size)
    h = float(size)

    # Shield path
    shield = QPainterPath()
    shield.moveTo(w * 0.5, h * 0.08)
    shield.lineTo(w * 0.86, h * 0.22)
    shield.quadTo(w * 0.86, h * 0.64, w * 0.5, h * 0.92)
    shield.quadTo(w * 0.14, h * 0.64, w * 0.14, h * 0.22)
    shield.closeSubpath()

    grad = QLinearGradient(QPointF(0, 0), QPointF(w, h))
    if active:
        grad.setColorAt(0.0, QColor("#818CF8"))
        grad.setColorAt(1.0, QColor("#4338CA"))
    else:
        grad.setColorAt(0.0, QColor("#FBBF24"))
        grad.setColorAt(1.0, QColor("#B45309"))

    painter.setBrush(grad)
    painter.setPen(QPen(QColor("#E0E7FF" if active else "#FEF3C7"), max(1.5, w * 0.03)))
    painter.drawPath(shield)

    # Padlock shackle
    painter.setBrush(Qt.BrushStyle.NoBrush)
    painter.setPen(
        QPen(
            QColor("#FFFFFF"),
            max(2.0, w * 0.065),
            Qt.PenStyle.SolidLine,
            Qt.PenCapStyle.RoundCap,
        )
    )
    shackle_rect = QRectF(w * 0.37, h * 0.31, w * 0.26, h * 0.22)
    painter.drawArc(shackle_rect, 0, 180 * 16)

    # Padlock body
    painter.setPen(Qt.PenStyle.NoPen)
    painter.setBrush(QColor("#FFFFFF"))
    body_rect = QRectF(w * 0.33, h * 0.44, w * 0.34, h * 0.25)
    painter.drawRoundedRect(body_rect, w * 0.05, w * 0.05)

    # Keyhole
    painter.setBrush(QColor("#4338CA" if active else "#B45309"))
    painter.drawEllipse(QPointF(w * 0.5, h * 0.55), w * 0.038, w * 0.038)
    painter.drawRoundedRect(
        QRectF(w * 0.482, h * 0.56, w * 0.036, h * 0.075), w * 0.015, w * 0.015
    )

    painter.end()
    return QIcon(pixmap)