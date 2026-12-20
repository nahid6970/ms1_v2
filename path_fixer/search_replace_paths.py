import sys
import os
import re
import json
import yaml
from pathlib import Path
from PyQt6.QtWidgets import (QApplication, QMainWindow, QWidget, QVBoxLayout, 
                             QHBoxLayout, QLabel, QLineEdit, QPushButton, 
                             QFileDialog, QMessageBox, QTextEdit, QGroupBox,
                             QProgressBar, QCheckBox, QListWidget, QListWidgetItem,
                             QSplitter, QMenu, QDialog, QTabWidget, QDialogButtonBox)
from PyQt6.QtCore import Qt, QThread, pyqtSignal
from PyQt6.QtGui import QFont, QIcon
from html import escape

# Application icon path
APP_DIR = os.path.dirname(os.path.abspath(__file__))
APP_ICON_FILE = os.path.join(APP_DIR, "icon.svg")

# CYBERPUNK THEME PALETTE
CP_BG = "#050505"           # Main Window Background
CP_PANEL = "#111111"        # Panel/Input Background
CP_YELLOW = "#FCEE0A"       # Accent: Yellow
CP_CYAN = "#00F0FF"         # Accent: Cyan
CP_RED = "#FF003C"          # Accent: Red
CP_GREEN = "#00ff21"        # Accent: Green
CP_ORANGE = "#ff934b"       # Accent: Orange
CP_DIM = "#3a3a3a"          # Dimmed/Borders/Inactive
CP_TEXT = "#E0E0E0"         # Primary Text
CP_SUBTEXT = "#808080"      # Secondary Text

class MatchInspectorDialog(QDialog):
    """Read-only context and replacement preview for a search result."""

    def __init__(self, file_path, match_type, count, search_text, replace_text, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Match Inspector")
        self.resize(900, 650)
        layout = QVBoxLayout(self)
        tabs = QTabWidget(self)
        layout.addWidget(tabs)
        context = QTextEdit(self)
        context.setReadOnly(True)
        diff = QTextEdit(self)
        diff.setReadOnly(True)
        tabs.addTab(context, "Match Context")
        tabs.addTab(diff, "Replacement Preview")
        self.setStyleSheet(f"""
            QDialog, QTabWidget::pane {{ background: {CP_BG}; color: {CP_TEXT}; }}
            QTextEdit {{ background: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM};
                         font-family: Consolas; font-size: 10pt; }}
            QTabBar::tab {{ background: {CP_PANEL}; color: {CP_TEXT}; padding: 7px 14px; }}
            QTabBar::tab:selected {{ color: {CP_YELLOW}; border-bottom: 2px solid {CP_YELLOW}; }}
            QScrollBar:vertical {{ background: {CP_PANEL}; width: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:vertical {{ background: {CP_DIM}; min-height: 28px; border-radius: 4px; }}
            QScrollBar::handle:vertical:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:vertical:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; background: none; }}
            QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {{ background: none; }}
            QScrollBar:horizontal {{ background: {CP_PANEL}; height: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:horizontal {{ background: {CP_DIM}; min-width: 28px; border-radius: 4px; }}
            QScrollBar::handle:horizontal:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:horizontal:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0; background: none; }}
            QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {{ background: none; }}
        """)

        header = (f"<h3 style='color:{CP_CYAN}'>{escape(match_type)} &mdash; {count} match(es)</h3>"
                  f"<p>{escape(file_path)}</p>")
        if match_type != "CONTENT":
            explanation = ("This result is a folder path match." if match_type == "DIRECTORY_PATH"
                           else "This result is a filename match.")
            context.setHtml(header + f"<p>{explanation}</p><p>There are no matching file-content lines to show.</p>")
            diff.setHtml(header + "<p>Replacement preview is available for CONTENT matches.</p>")
            return

        try:
            with open(file_path, "r", encoding="utf-8", errors="replace") as source:
                lines = source.readlines()
        except OSError as exc:
            error = escape(str(exc))
            context.setHtml(header + f"<p style='color:{CP_RED}'>Could not read this file: {error}</p>")
            diff.setHtml(header + f"<p style='color:{CP_RED}'>Could not read this file: {error}</p>")
            return

        if not search_text:
            context.setHtml(header + "<p>Search text is empty. Run a new preview to refresh the results.</p>")
            diff.setHtml(header + "<p>Search text is empty.</p>")
            return

        # Match the same slash/backslash forms used by SearchReplaceWorker.
        search_normalized = search_text.replace('\\\\', '/').replace('\\', '/').replace('//', '/')
        replace_normalized = replace_text.replace('\\\\', '/').replace('\\', '/').replace('//', '/')
        search_variants = [
            search_normalized,
            search_normalized.replace('/', '//'),
            search_normalized.replace('/', '\\'),
            search_normalized.replace('/', '\\\\'),
        ]
        replace_variants = [
            replace_normalized,
            replace_normalized.replace('/', '//'),
            replace_normalized.replace('/', '\\'),
            replace_normalized.replace('/', '\\\\'),
        ]
        # Longer alternatives first prevents a single-backslash match from
        # consuming the start of a double-backslash match.
        variant_replacements = {}
        for search_variant, replacement_variant in zip(search_variants, replace_variants):
            if search_variant:
                variant_replacements.setdefault(search_variant.casefold(), replacement_variant)
        ordered_variants = sorted(variant_replacements, key=len, reverse=True)
        matcher = re.compile("|".join(re.escape(variant) for variant in ordered_variants), re.IGNORECASE)
        context_rows, diff_rows = [], []
        found = 0
        for line_number, line in enumerate(lines, 1):
            if not matcher.search(line):
                continue
            found += len(matcher.findall(line))
            original = line.rstrip("\r\n")
            marked_parts = []
            last_end = 0
            for match in matcher.finditer(original):
                marked_parts.append(escape(original[last_end:match.start()]))
                marked_parts.append(
                    f"<mark style='background:{CP_YELLOW};color:{CP_BG}'>"
                    f"{escape(match.group(0))}</mark>")
                last_end = match.end()
            marked_parts.append(escape(original[last_end:]))
            marked = "".join(marked_parts)
            context_rows.append(
                f"<div><span style='color:{CP_ORANGE}'>{line_number:>6}</span> &nbsp; {marked or '&nbsp;'}</div>")
            replaced = matcher.sub(
                lambda match: variant_replacements.get(match.group(0).casefold(), replace_text), original)
            diff_rows.append(
                f"<div style='color:{CP_RED}'>- {line_number}: {escape(original)}</div>"
                f"<div style='color:{CP_GREEN}'>+ {line_number}: {escape(replaced)}</div>")

        if not context_rows:
            context_rows.append("<p>The file no longer contains this match. Run preview again to refresh the results.</p>")
            diff_rows.append("<p>No replacement preview is available.</p>")
        context.setHtml(header + f"<p>Showing {found} occurrence(s) on matching lines.</p>" + "".join(context_rows))
        diff.setHtml(header + "".join(diff_rows))


class SearchReplaceWorker(QThread):
    """Worker thread for search and replace operations"""
    progress = pyqtSignal(str)
    finished = pyqtSignal(dict)
    match_found = pyqtSignal(str, str, int)  # file_path, match_type, count

    def __init__(self, folder_paths, search_text, replace_text, file_extensions, ignore_folders=None, exclude_extensions=None, preview_only=False, search_in_paths=True):
        super().__init__()
        self.folder_paths = folder_paths  # Now a list of paths
        self.search_text = search_text
        self.replace_text = replace_text
        self.file_extensions = file_extensions
        self.ignore_folders = ignore_folders or []
        self.exclude_extensions = [ext.lower() for ext in (exclude_extensions or [])]
        self.preview_only = preview_only
        self.search_in_paths = search_in_paths
        
    def normalize_path(self, path):
        """Normalize path to forward slashes"""
        # Handle double backslashes first
        path = path.replace('\\\\', '/')
        # Then single backslashes
        path = path.replace('\\', '/')
        # Then double forward slashes
        path = path.replace('//', '/')
        return path
    
    def run(self):
        results = {
            'files_processed': 0,
            'files_modified': 0,
            'total_replacements': 0,
            'path_matches': 0,
            'content_matches': 0,
            'errors': []
        }
        
        try:
            # Normalize the search and replace paths to forward slashes as base
            search_normalized = self.normalize_path(self.search_text)
            replace_normalized = self.normalize_path(self.replace_text)

            # Create all 4 variations of search and replace
            search_variants = [
                search_normalized,  # /
                search_normalized.replace('/', '//'),  # //
                search_normalized.replace('/', '\\'),  # \
                search_normalized.replace('/', '\\\\')  # \\
            ]
            
            replace_variants = [
                replace_normalized,  # /
                replace_normalized.replace('/', '//'),  # //
                replace_normalized.replace('/', '\\'),  # \
                replace_normalized.replace('/', '\\\\')  # \\
            ]
            
            # Iterate through all provided folder paths
            for folder_path in self.folder_paths:
                if not os.path.exists(folder_path):
                    self.progress.emit(f"✗ Skipping non-existent path: {folder_path}")
                    continue
                    
                self.progress.emit(f"📂 Scanning base folder: {folder_path}")
                
                # Walk through all files in the current folder
                for root, dirs, files in os.walk(folder_path):
                    # Prune ignored directories in-place to prevent os.walk from entering them
                    if self.ignore_folders:
                        original_dirs = list(dirs)
                        for d in original_dirs:
                            if d in self.ignore_folders:
                                dirs.remove(d)
                                self.progress.emit(f"⏭ Ignoring folder: {os.path.join(root, d)}")

                    # Check if search text appears in directory path
                    if self.search_in_paths:
                        for search_variant in search_variants:
                            if search_variant.lower() in root.lower():
                                results['path_matches'] += 1
                                self.match_found.emit(root, "DIRECTORY_PATH", 1)
                                self.progress.emit(f"📁 Found in path: {root}")
                                break
                    
                    for filename in files:
                        file_path = os.path.join(root, filename)

                        if any(filename.lower().endswith(ext) for ext in self.exclude_extensions):
                            continue
                        
                        # Check if search text appears in filename
                        if self.search_in_paths:
                            for search_variant in search_variants:
                                if search_variant.lower() in filename.lower():
                                    results['path_matches'] += 1
                                    self.match_found.emit(file_path, "FILENAME", 1)
                                    self.progress.emit(f"📄 Found in filename: {file_path}")
                                    break
                        
                        # An empty extension list means scan all text files. This
                        # includes new framework extensions without needing an update.
                        extension_matches = not self.file_extensions or any(
                            filename.lower().endswith(ext.lower())
                            for ext in self.file_extensions
                        )
                        if extension_matches:
                            self.progress.emit(f"Scanning: {file_path}")
                            try:
                                # Read bytes first so arbitrary binary files are not
                                # decoded and accidentally rewritten as text.
                                with open(file_path, 'rb') as f:
                                    raw_content = f.read()
                                if b'\x00' in raw_content:
                                    continue
                                content = raw_content.decode('utf-8', errors='ignore')
                                
                                results['files_processed'] += 1
                                
                                # Check for matches in content
                                modified = False
                                new_content = content
                                replacements_in_file = 0
                                
                                # For case-insensitive search, work with lowercase version
                                content_lower = content.lower()
                                
                                # Search/Replace each variant
                                for search_variant, replace_variant in zip(search_variants, replace_variants):
                                    search_lower = search_variant.lower()
                                    
                                    # Case-insensitive search
                                    if search_lower in content_lower:
                                        # Count occurrences (case-insensitive)
                                        count = content_lower.count(search_lower)
                                        replacements_in_file += count
                                        
                                        if self.preview_only:
                                            # Preview mode - just report findings
                                            self.match_found.emit(file_path, "CONTENT", count)
                                            self.progress.emit(f"🔍 Found in content: {file_path} ({count} matches)")
                                        else:
                                            # Replace mode - case-insensitive replace
                                            temp_content = new_content
                                            start = 0
                                            while True:
                                                pos = temp_content.lower().find(search_lower, start)
                                                if pos == -1:
                                                    break
                                                # Replace the actual text (preserving what was there)
                                                new_content = new_content[:pos] + replace_variant + new_content[pos + len(search_variant):]
                                                temp_content = new_content
                                                start = pos + len(replace_variant)
                                            if content != new_content:
                                                modified = True
                                
                                # Write back if modified (only in replace mode)
                                if modified and not self.preview_only:
                                    with open(file_path, 'w', encoding='utf-8') as f:
                                        f.write(new_content)
                                    
                                    results['files_modified'] += 1
                                    results['total_replacements'] += replacements_in_file
                                    results['content_matches'] += 1
                                    self.progress.emit(f"✓ Modified: {file_path} ({replacements_in_file} replacements)")
                                elif replacements_in_file > 0:
                                    results['content_matches'] += 1
                                    results['total_replacements'] += replacements_in_file
                            
                            except Exception as e:
                                error_msg = f"Error processing {file_path}: {str(e)}"
                                results['errors'].append(error_msg)
                                self.progress.emit(f"✗ {error_msg}")

        except Exception as e:
            results['errors'].append(f"Fatal error: {str(e)}")

        self.finished.emit(results)


class SearchReplacePaths(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowIcon(QIcon(APP_ICON_FILE))
        self.setWindowTitle("SEARCH_REPLACE // CYBER_QT")
        self.setGeometry(100, 100, 1300, 560)
        self.config_file = r"C:\@delta\output\search_replace_path\search_replace_config.json"
        # YAML config next to this script holds the extensions/ignore defaults
        self.yml_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "search_replace_config.yml")

        # Apply cyberpunk theme
        self.setStyleSheet(f"""
            QMainWindow {{ background-color: {CP_BG}; }}
            QWidget {{ 
                color: {CP_TEXT}; 
                font-family: 'Consolas'; 
                font-size: 10pt; 
                background-color: {CP_BG};
            }}

            QLineEdit, QTextEdit {{
                background-color: {CP_PANEL}; 
                color: {CP_CYAN}; 
                border: 1px solid {CP_DIM}; 
                padding: 6px;
                selection-background-color: {CP_CYAN}; 
                selection-color: {CP_BG};
            }}
            QLineEdit:focus, QTextEdit:focus {{ 
                border: 1px solid {CP_CYAN}; 
            }}
            
            QPushButton {{
                background-color: {CP_DIM}; 
                border: 1px solid {CP_DIM}; 
                color: white; 
                padding: 8px 16px; 
                font-weight: bold;
                min-width: 80px;
            }}
            QPushButton:hover {{
                background-color: #2a2a2a; 
                border: 1px solid {CP_YELLOW}; 
                color: {CP_YELLOW};
            }}
            QPushButton:pressed {{
                background-color: {CP_YELLOW};
                color: {CP_BG};
            }}
            
            QPushButton#AccentButton {{
                background-color: {CP_PANEL}; 
                border: 2px solid {CP_GREEN}; 
                color: {CP_GREEN}; 
                padding: 12px 24px; 
                font-size: 11pt;
                font-weight: bold;
            }}
            QPushButton#AccentButton:hover {{
                background-color: {CP_GREEN}; 
                color: {CP_BG};
            }}
            
            QPushButton#BrowseButton {{
                background-color: {CP_PANEL}; 
                border: 1px solid {CP_ORANGE}; 
                color: {CP_ORANGE}; 
                padding: 6px 12px; 
                font-weight: bold;
            }}
            QPushButton#BrowseButton:hover {{
                background-color: {CP_ORANGE}; 
                color: {CP_BG};
            }}

            QPushButton#FilterButton {{
                background-color: {CP_PANEL};
                border: 1px solid {CP_CYAN};
                color: {CP_CYAN};
                padding: 12px 12px;
                min-width: 0;
                font-weight: bold;
            }}
            QPushButton#FilterButton:hover {{
                background-color: {CP_CYAN};
                color: {CP_BG};
            }}

            QPushButton#DangerButton {{
                background-color: {CP_PANEL};
                border: 2px solid {CP_RED};
                color: {CP_RED};
                padding: 12px 24px;
                font-size: 11pt;
                font-weight: bold;
            }}
            QPushButton#DangerButton:hover {{
                background-color: {CP_RED};
                color: {CP_BG};
            }}
            
            QGroupBox {{
                border: 1px solid {CP_DIM}; 
                margin-top: 12px; 
                padding-top: 15px; 
                font-weight: bold; 
                color: {CP_YELLOW};
            }}
            QGroupBox::title {{ 
                subcontrol-origin: margin; 
                subcontrol-position: top left; 
                padding: 0 8px; 
            }}
            
            QCheckBox {{
                color: {CP_TEXT};
                spacing: 8px;
            }}
            QCheckBox::indicator {{
                width: 14px;
                height: 14px;
                border: 1px solid {CP_DIM};
                background: {CP_PANEL};
            }}
            QCheckBox::indicator:checked {{
                background: {CP_YELLOW};
                border-color: {CP_YELLOW};
            }}
            
            QLabel#HeaderLabel {{
                color: {CP_GREEN};
                font-size: 18pt;
                font-weight: bold;
            }}
            QLabel#SectionLabel {{
                color: {CP_CYAN};
                font-weight: bold;
            }}
            QLabel#StatusLabel {{
                color: {CP_ORANGE};
                font-size: 9pt;
            }}
            
            QProgressBar {{
                border: 1px solid {CP_DIM};
                background-color: {CP_PANEL};
                color: {CP_TEXT};
                text-align: center;
                height: 20px;
            }}
            QProgressBar::chunk {{
                background-color: {CP_GREEN};
            }}
            
            QListWidget {{
                background-color: {CP_PANEL};
                border: 1px solid {CP_DIM};
                color: {CP_TEXT};
            }}

            QScrollBar:vertical {{ background: {CP_PANEL}; width: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:vertical {{ background: {CP_DIM}; min-height: 28px; border-radius: 4px; }}
            QScrollBar::handle:vertical:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:vertical:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; background: none; }}
            QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {{ background: none; }}
            QScrollBar:horizontal {{ background: {CP_PANEL}; height: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:horizontal {{ background: {CP_DIM}; min-width: 28px; border-radius: 4px; }}
            QScrollBar::handle:horizontal:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:horizontal:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0; background: none; }}
            QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {{ background: none; }}
        """)
        
        self.worker = None
        self.matches = []  # Store preview matches
        self.setup_ui()
        self.load_config()
        self.load_yml_config()
        
    def setup_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        root_layout = QVBoxLayout(central)
        root_layout.setContentsMargins(20, 20, 20, 20)
        root_layout.setSpacing(10)

        # Splitter: left controls | right panels
        splitter = QSplitter(Qt.Orientation.Horizontal)
        root_layout.addWidget(splitter, 1)

        left_widget = QWidget()
        main_layout = QVBoxLayout(left_widget)
        main_layout.setContentsMargins(0, 0, 10, 0)
        main_layout.setSpacing(10)
        splitter.addWidget(left_widget)

        right_widget = QWidget()
        right_layout = QVBoxLayout(right_widget)
        right_layout.setContentsMargins(10, 0, 0, 0)
        right_layout.setSpacing(10)
        splitter.addWidget(right_widget)
        splitter.setSizes([620, 580])

        # Header
        header = QLabel("SEARCH_REPLACE_PATHS")
        header.setObjectName("HeaderLabel")
        header.setAlignment(Qt.AlignmentFlag.AlignCenter)
        main_layout.addWidget(header)
        
        # Folder selection
        folder_group = QGroupBox("TARGET_FOLDERS")
        folder_layout = QHBoxLayout(folder_group)
        
        folder_label = QLabel("FOLDERS:")
        folder_label.setObjectName("SectionLabel")
        folder_layout.addWidget(folder_label)
        
        self.folder_input = QLineEdit()
        self.folder_input.setPlaceholderText("Select folders (comma separated paths allowed)...")
        folder_layout.addWidget(self.folder_input, 1)
        
        self.browse_btn = QPushButton("BROWSE")
        self.browse_btn.setObjectName("BrowseButton")
        self.browse_btn.clicked.connect(self.browse_folder)
        folder_layout.addWidget(self.browse_btn)
        
        main_layout.addWidget(folder_group)
        
        # Search and Replace inputs
        search_replace_group = QGroupBox("SEARCH_AND_REPLACE")
        search_replace_layout = QVBoxLayout(search_replace_group)
        
        # Search text
        search_layout = QHBoxLayout()
        search_label = QLabel("FIND:")
        search_label.setObjectName("SectionLabel")
        search_label.setMinimumWidth(80)
        search_layout.addWidget(search_label)
        
        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText("Enter path to find (any separator format)")
        search_layout.addWidget(self.search_input)
        
        search_replace_layout.addLayout(search_layout)
        
        # Replace text
        replace_layout = QHBoxLayout()
        replace_label = QLabel("REPLACE:")
        replace_label.setObjectName("SectionLabel")
        replace_label.setMinimumWidth(80)
        replace_layout.addWidget(replace_label)
        
        self.replace_input = QLineEdit()
        self.replace_input.setPlaceholderText("Enter replacement path (any separator format)")
        replace_layout.addWidget(self.replace_input)
        
        search_replace_layout.addLayout(replace_layout)
        
        # Info label
        info_label = QLabel("NOTE: Searches for path in all 4 formats (/, //, \\, \\\\) and replaces with matching format")
        info_label.setObjectName("StatusLabel")
        info_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        search_replace_layout.addWidget(info_label)
        
        main_layout.addWidget(search_replace_group)
        
        # File filters (loaded from YAML config)
        filter_group = QGroupBox("FILE_FILTERS")
        filter_layout = QVBoxLayout(filter_group)
        
        filter_info_layout = QHBoxLayout()
        filter_label = QLabel("FILTERS:")
        filter_label.setObjectName("SectionLabel")
        filter_info_layout.addWidget(filter_label)
        
        self.yaml_info_label = QLabel("loading from search_replace_config.yml...")
        self.yaml_info_label.setObjectName("StatusLabel")
        filter_info_layout.addWidget(self.yaml_info_label, 1)
        
        self.open_yaml_btn = QPushButton("OPEN_YAML")
        self.open_yaml_btn.setObjectName("BrowseButton")
        self.open_yaml_btn.clicked.connect(self.open_yaml_config)
        filter_info_layout.addWidget(self.open_yaml_btn)
        
        filter_layout.addLayout(filter_info_layout)
        
        # Search options
        options_layout = QHBoxLayout()
        self.search_paths_checkbox = QCheckBox("Search in file/folder names")
        self.search_paths_checkbox.setChecked(True)
        options_layout.addWidget(self.search_paths_checkbox)
        options_layout.addStretch()
        filter_layout.addLayout(options_layout)
        
        main_layout.addWidget(filter_group)
        
        # Execute buttons
        button_layout = QHBoxLayout()
        
        self.preview_btn = QPushButton("PREVIEW_MATCHES")
        self.preview_btn.setObjectName("AccentButton")
        self.preview_btn.clicked.connect(self.preview_matches)
        button_layout.addWidget(self.preview_btn)

        self.extensions_btn = QPushButton("EXTENSION_FILTERS")
        self.extensions_btn.setObjectName("FilterButton")
        self.extensions_btn.setFixedHeight(46)
        self.extensions_btn.clicked.connect(self.show_matched_extensions)
        button_layout.addWidget(self.extensions_btn)
        
        self.execute_btn = QPushButton("EXECUTE_REPLACE")
        self.execute_btn.setObjectName("DangerButton")
        self.execute_btn.clicked.connect(self.execute_replace)
        button_layout.addWidget(self.execute_btn)
        
        main_layout.addLayout(button_layout)
        
        # Progress bar
        self.progress_bar = QProgressBar()
        self.progress_bar.setVisible(False)
        self.progress_bar.setRange(0, 0)  # Indeterminate progress
        main_layout.addWidget(self.progress_bar)
        
        # Status (left side bottom)
        self.status_label = QLabel("SYSTEM_READY >> Configure search and replace parameters")
        self.status_label.setObjectName("StatusLabel")
        main_layout.addWidget(self.status_label)

        # RIGHT PANEL: Matches list
        matches_group = QGroupBox("MATCHES_FOUND (Right-click or Double-click to Inspect)")
        matches_layout = QVBoxLayout(matches_group)
        self.matches_list = QListWidget()
        self.matches_list.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.matches_list.customContextMenuRequested.connect(self.show_matches_context_menu)
        self.matches_list.itemDoubleClicked.connect(self.inspect_selected_match)
        matches_layout.addWidget(self.matches_list)
        right_layout.addWidget(matches_group, 1)

        # RIGHT PANEL: Log output
        log_group = QGroupBox("OPERATION_LOG")
        log_layout = QVBoxLayout(log_group)
        self.log_output = QTextEdit()
        self.log_output.setReadOnly(True)
        self.log_output.setStyleSheet(f"""
            QTextEdit {{
                background-color: {CP_PANEL}; 
                color: {CP_GREEN}; 
                border: 1px solid {CP_GREEN}; 
                padding: 6px;
                font-family: 'Consolas';
                font-size: 9pt;
            }}
            QScrollBar:vertical {{ background: {CP_PANEL}; width: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:vertical {{ background: {CP_DIM}; min-height: 28px; border-radius: 4px; }}
            QScrollBar::handle:vertical:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:vertical:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {{ height: 0; background: none; }}
            QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {{ background: none; }}
            QScrollBar:horizontal {{ background: {CP_PANEL}; height: 10px; margin: 2px; border-radius: 5px; }}
            QScrollBar::handle:horizontal {{ background: {CP_DIM}; min-width: 28px; border-radius: 4px; }}
            QScrollBar::handle:horizontal:hover {{ background: {CP_CYAN}; }}
            QScrollBar::handle:horizontal:pressed {{ background: {CP_YELLOW}; }}
            QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {{ width: 0; background: none; }}
            QScrollBar::add-page:horizontal, QScrollBar::sub-page:horizontal {{ background: none; }}
        """)
        log_layout.addWidget(self.log_output)
        right_layout.addWidget(log_group, 1)

    def load_config(self):
        """Load last used parameters from config file"""
        try:
            if os.path.exists(self.config_file):
                with open(self.config_file, 'r', encoding='utf-8') as f:
                    config = json.load(f)
                    self.folder_input.setText(config.get("last_folders", ""))
                    self.search_input.setText(config.get("last_search", ""))
                    self.replace_input.setText(config.get("last_replace", ""))
                    self.status_label.setText("CONFIG_LOADED >> Last session restored")
        except Exception as e:
            print(f"Error loading config: {e}")

    def load_yml_config(self):
        """Load extensions and ignore lists from YAML config file into attributes"""
        self.file_extensions = []
        self.ignore_folders = []
        self.exclude_extensions = []
        try:
            if os.path.exists(self.yml_file):
                with open(self.yml_file, 'r', encoding='utf-8') as f:
                    yml_config = yaml.safe_load(f)
                self.file_extensions = yml_config.get("extensions", []) or []
                self.ignore_folders = yml_config.get("ignore", []) or []
                self.exclude_extensions = yml_config.get("exclude_extensions", []) or []
                self.yaml_info_label.setText(
                    f"{len(self.file_extensions)} extensions · {len(self.ignore_folders)} ignored folders"
                )
                self.status_label.setText("YML_CONFIG_LOADED >> Filters loaded from search_replace_config.yml")
            else:
                self.yaml_info_label.setText("search_replace_config.yml NOT FOUND")
                self.status_label.setText("YML_MISSING >> search_replace_config.yml not found, using defaults")
        except Exception as e:
            print(f"Error loading yml config: {e}")

    def save_config(self):
        """Save current parameters to config file"""
        try:
            # Ensure directory exists
            os.makedirs(os.path.dirname(self.config_file), exist_ok=True)
            config = {
                "last_folders": self.folder_input.text().strip(),
                "last_search": self.search_input.text().strip(),
                "last_replace": self.replace_input.text().strip()
            }
            with open(self.config_file, 'w', encoding='utf-8') as f:
                json.dump(config, f, indent=4)
        except Exception as e:
            print(f"Error saving config: {e}")

    def closeEvent(self, event):
        """Save config when closing window"""
        self.save_config()
        super().closeEvent(event)
    
    def browse_folder(self):
        """Open folder browser dialog"""
        folder = QFileDialog.getExistingDirectory(
            self,
            "Select Folder to Add",
            "",
            QFileDialog.Option.ShowDirsOnly
        )
        
        if folder:
            current_text = self.folder_input.text().strip()
            if current_text:
                # Add to comma separated list if not already there
                folders = [f.strip() for f in current_text.split(',') if f.strip()]
                if folder not in folders:
                    folders.append(folder)
                    self.folder_input.setText(", ".join(folders))
            else:
                self.folder_input.setText(folder)
            
            self.status_label.setText(f"FOLDER_ADDED >> {folder}")
            self.log_output.append(f"<span style='color: {CP_CYAN};'>Added folder: {folder}</span>")
    
    def open_yaml_config(self):
        """Open the YAML config file in the default editor"""
        try:
            os.startfile(self.yml_file)
            self.status_label.setText(f"OPENING_YAML >> {self.yml_file}")
        except Exception as e:
            QMessageBox.warning(self, "Open YAML", f"Could not open YAML config file:\n{str(e)}")

    def preview_matches(self):
        """Preview what will be found without making changes"""
        folder_text = self.folder_input.text().strip()
        search_text = self.search_input.text().strip()
        
        if not folder_text:
            QMessageBox.warning(self, "Missing Input", "Please select at least one folder to search.")
            return
            
        folder_paths = [p.strip() for p in folder_text.split(',') if p.strip()]
        valid_paths = [p for p in folder_paths if os.path.exists(p)]
        
        if not valid_paths:
            QMessageBox.warning(self, "Invalid Folders", "None of the selected folders exist.")
            return
        
        if not search_text:
            QMessageBox.warning(self, "Missing Input", "Please enter text to search for.")
            return
        
        # File extensions from YAML config
        file_extensions = self.file_extensions
        
        # Clear previous results
        self.matches_list.clear()
        self.matches = []
        self.log_output.clear()
        self.log_output.append(f"<span style='color: {CP_YELLOW};'>PREVIEW_MODE...</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Folders: {', '.join(valid_paths)}</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Find: {search_text}</span>")
        if file_extensions:
            self.log_output.append(f"<span style='color: {CP_CYAN};'>Extensions: {', '.join(file_extensions)}</span>")
        else:
            self.log_output.append(f"<span style='color: {CP_CYAN};'>Extensions: All files</span>")
        self.log_output.append("")
        
        self.progress_bar.setVisible(True)
        self.preview_btn.setEnabled(False)
        self.execute_btn.setEnabled(False)
        self.status_label.setText("SCANNING >> Finding matches...")
        
        # Ignore folders from YAML config
        ignore_folders = self.ignore_folders
        
        # Start worker thread in preview mode
        search_in_paths = self.search_paths_checkbox.isChecked()
        self.worker = SearchReplaceWorker(valid_paths, search_text, "", file_extensions, ignore_folders=ignore_folders, exclude_extensions=self.exclude_extensions, preview_only=True, search_in_paths=search_in_paths)
        self.worker.progress.connect(self.on_progress)
        self.worker.match_found.connect(self.on_match_found)
        self.worker.finished.connect(self.on_preview_finished)
        self.worker.start()
    
    def execute_replace(self):
        """Execute the search and replace operation"""
        # Validate inputs
        folder_text = self.folder_input.text().strip()
        search_text = self.search_input.text().strip()
        replace_text = self.replace_input.text().strip()
        
        if not folder_text:
            QMessageBox.warning(self, "Missing Input", "Please select at least one folder to search.")
            return
            
        folder_paths = [p.strip() for p in folder_text.split(',') if p.strip()]
        valid_paths = [p for p in folder_paths if os.path.exists(p)]
        
        if not valid_paths:
            QMessageBox.warning(self, "Invalid Folders", "None of the selected folders exist.")
            return
        
        if not search_text:
            QMessageBox.warning(self, "Missing Input", "Please enter text to search for.")
            return
        
        if not replace_text:
            QMessageBox.warning(self, "Missing Input", "Please enter replacement text.")
            return
        
        # Confirm operation
        reply = QMessageBox.question(
            self,
            "Confirm Replace",
            f"This will search and replace in all files under {len(valid_paths)} folders.\n\n"
            f"Find: {search_text}\n"
            f"Replace: {replace_text}\n\n"
            f"Will search for all 4 separator variations and replace with matching format.\n\n"
            f"This operation cannot be undone. Continue?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No
        )
        
        if reply != QMessageBox.StandardButton.Yes:
            return
        
        # File extensions from YAML config
        file_extensions = self.file_extensions
        
        # Clear log and show progress
        self.matches_list.clear()
        self.matches = []
        self.log_output.clear()
        self.log_output.append(f"<span style='color: {CP_YELLOW};'>STARTING_OPERATION...</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Folders: {', '.join(valid_paths)}</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Find: {search_text}</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Replace: {replace_text}</span>")
        if file_extensions:
            self.log_output.append(f"<span style='color: {CP_CYAN};'>Extensions: {', '.join(file_extensions)}</span>")
        else:
            self.log_output.append(f"<span style='color: {CP_CYAN};'>Extensions: All files</span>")
        self.log_output.append("")
        
        self.progress_bar.setVisible(True)
        self.preview_btn.setEnabled(False)
        self.execute_btn.setEnabled(False)
        self.status_label.setText("PROCESSING >> Searching and replacing...")
        
        # Ignore folders from YAML config
        ignore_folders = self.ignore_folders
        
        # Start worker thread
        search_in_paths = self.search_paths_checkbox.isChecked()
        self.worker = SearchReplaceWorker(valid_paths, search_text, replace_text, file_extensions, ignore_folders=ignore_folders, exclude_extensions=self.exclude_extensions, preview_only=False, search_in_paths=search_in_paths)
        self.worker.progress.connect(self.on_progress)
        self.worker.match_found.connect(self.on_match_found)
        self.worker.finished.connect(self.on_finished)
        self.worker.start()
    
    def on_match_found(self, file_path, match_type, count):
        """Handle match found signal"""
        self.matches.append((file_path, match_type, count))
        
        # Add to matches list
        if match_type == "DIRECTORY_PATH":
            item_text = f"📁 DIR: {file_path}"
        elif match_type == "FILENAME":
            item_text = f"📄 FILE: {file_path}"
        else:  # CONTENT
            item_text = f"📝 CONTENT ({count}x): {file_path}"
        
        item = QListWidgetItem(item_text)
        self.matches_list.addItem(item)

    def show_matched_extensions(self):
        counts = {}
        for file_path, match_type, _count in self.matches:
            if match_type == "CONTENT":
                ext = os.path.splitext(file_path)[1].lower() or "(no extension)"
                counts[ext] = counts.get(ext, 0) + 1

        dialog = QDialog(self)
        dialog.setWindowTitle("Matched file extensions")
        dialog.resize(440, 360)
        layout = QVBoxLayout(dialog)
        layout.addWidget(QLabel("Select extensions to exclude from future content searches:"))
        items = QListWidget()
        for ext, count in sorted(counts.items()):
            item = QListWidgetItem(f"{ext} — {count} matched file(s)")
            item.setData(Qt.ItemDataRole.UserRole, ext)
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            item.setCheckState(Qt.CheckState.Unchecked)
            items.addItem(item)
        layout.addWidget(items)
        if not counts:
            layout.addWidget(QLabel("No content-matched extensions in the current results. Run preview first."))

        buttons = QDialogButtonBox()
        session_btn = buttons.addButton("Exclude for session", QDialogButtonBox.ButtonRole.ActionRole)
        save_btn = buttons.addButton("Save exclusions to YAML", QDialogButtonBox.ButtonRole.ActionRole)
        buttons.addButton(QDialogButtonBox.StandardButton.Close)
        def apply_exclusions(persist):
            selected = [items.item(i).data(Qt.ItemDataRole.UserRole)
                        for i in range(items.count())
                        if items.item(i).checkState() == Qt.CheckState.Checked]
            if not selected:
                QMessageBox.information(dialog, "No extensions selected", "Check at least one extension first.")
                return
            self.exclude_extensions = list(dict.fromkeys(
                [e.lower() for e in self.exclude_extensions] + selected
            ))
            if persist:
                try:
                    with open(self.yml_file, "r", encoding="utf-8") as f:
                        config = yaml.safe_load(f) or {}
                    config["exclude_extensions"] = self.exclude_extensions
                    with open(self.yml_file, "w", encoding="utf-8") as f:
                        yaml.safe_dump(config, f, sort_keys=False, allow_unicode=True)
                except Exception as error:
                    QMessageBox.warning(dialog, "YAML save failed", str(error))
                    return
            dialog.accept()
        session_btn.clicked.connect(lambda: apply_exclusions(False))
        save_btn.clicked.connect(lambda: apply_exclusions(True))
        layout.addWidget(buttons)
        buttons.rejected.connect(dialog.reject)
        dialog.exec()
    
    def on_progress(self, message):
        """Handle progress updates from worker thread"""
        if message.startswith("✓"):
            self.log_output.append(f"<span style='color: {CP_GREEN};'>{message}</span>")
        elif message.startswith("✗"):
            self.log_output.append(f"<span style='color: {CP_RED};'>{message}</span>")
        elif message.startswith("📁") or message.startswith("📄") or message.startswith("🔍") or message.startswith("📂"):
            self.log_output.append(f"<span style='color: {CP_YELLOW};'>{message}</span>")
        else:
            self.log_output.append(f"<span style='color: {CP_TEXT};'>{message}</span>")
        
        # Auto-scroll to bottom
        self.log_output.verticalScrollBar().setValue(
            self.log_output.verticalScrollBar().maximum()
        )
    
    def on_preview_finished(self, results):
        """Handle completion of preview operation"""
        self.progress_bar.setVisible(False)
        self.preview_btn.setEnabled(True)
        self.execute_btn.setEnabled(True)
        
        # Display summary
        self.log_output.append("")
        self.log_output.append(f"<span style='color: {CP_YELLOW};'>PREVIEW_COMPLETE</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Files scanned: {results['files_processed']}</span>")
        self.log_output.append(f"<span style='color: {CP_ORANGE};'>Path/filename matches: {results['path_matches']}</span>")
        self.log_output.append(f"<span style='color: {CP_GREEN};'>Content matches: {results['content_matches']}</span>")
        self.log_output.append(f"<span style='color: {CP_GREEN};'>Total occurrences in content: {results['total_replacements']}</span>")
        
        if results['errors']:
            self.log_output.append(f"<span style='color: {CP_RED};'>Errors: {len(results['errors'])}</span>")
        
        # Add helpful message
        if results['path_matches'] > 0 and results['content_matches'] == 0:
            self.log_output.append("")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>⚠ NOTE: Found matches in filenames/paths but NOT in file contents.</span>")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>This tool only modifies file CONTENT, not filenames or folder names.</span>")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>If you execute replace, 0 files will be modified.</span>")
        
        total_matches = results['path_matches'] + results['content_matches']
        self.status_label.setText(
            f"PREVIEW >> Found {total_matches} matches ({results['content_matches']} in content, {results['path_matches']} in paths)"
        )
        
        if total_matches == 0:
            QMessageBox.information(
                self,
                "No Matches Found",
                f"No matches found in the scanned folders.\n\n"
                f"Try checking:\n"
                f"- The search paths are correct\n"
                f"- File extensions filter isn't too restrictive\n"
                f"- The path exists in file contents or names"
            )
        elif results['path_matches'] > 0 and results['content_matches'] == 0:
            QMessageBox.warning(
                self,
                "Matches in Paths Only",
                f"Found {results['path_matches']} matches in filenames/directory paths,\n"
                f"but 0 matches in file contents.\n\n"
                f"⚠ This tool only modifies file CONTENT, not filenames.\n\n"
                f"If you execute replace, 0 files will be modified.\n"
                f"The search text appears in file paths but not inside the files themselves."
            )
    
    def show_matches_context_menu(self, pos):
        """Show context menu for matches list"""
        item = self.matches_list.itemAt(pos)
        if not item:
            return
        self.matches_list.setCurrentItem(item)

        menu = QMenu(self)
        menu.setStyleSheet(f"""
            QMenu {{ background-color: {CP_PANEL}; color: {CP_TEXT}; border: 1px solid {CP_DIM}; font-family: 'Consolas'; }}
            QMenu::item {{ padding: 6px 20px; }}
            QMenu::item:selected {{ background-color: {CP_YELLOW}; color: {CP_BG}; }}
        """)

        inspect_action = menu.addAction("Inspect Match & Diff...")
        inspect_action.triggered.connect(lambda: self.inspect_item(item))

        open_file_action = menu.addAction("Open File (External)")
        open_file_action.triggered.connect(lambda: self.open_file_external(item))

        menu.exec(self.matches_list.mapToGlobal(pos))

    def inspect_selected_match(self, item):
        self.inspect_item(item)

    def inspect_item(self, item):
        row = self.matches_list.row(item)
        if 0 <= row < len(self.matches):
            file_path, match_type, count = self.matches[row]
            search_text = self.search_input.text().strip()
            replace_text = self.replace_input.text().strip()

            dlg = MatchInspectorDialog(file_path, match_type, count, search_text, replace_text, self)
            dlg.exec()

    def open_file_external(self, item):
        row = self.matches_list.row(item)
        if 0 <= row < len(self.matches):
            file_path, _, _ = self.matches[row]
            if os.path.exists(file_path):
                try:
                    os.startfile(file_path)
                except Exception as e:
                    QMessageBox.warning(self, "Open File", f"Could not open file:\n{e}")

    def on_finished(self, results):
        """Handle completion of search and replace operation"""
        self.progress_bar.setVisible(False)
        self.preview_btn.setEnabled(True)
        self.execute_btn.setEnabled(True)
        
        # Display summary
        self.log_output.append("")
        self.log_output.append(f"<span style='color: {CP_YELLOW};'>OPERATION_COMPLETE</span>")
        self.log_output.append(f"<span style='color: {CP_CYAN};'>Files scanned: {results['files_processed']}</span>")
        self.log_output.append(f"<span style='color: {CP_ORANGE};'>Path/filename matches: {results['path_matches']} (not modified - filenames unchanged)</span>")
        self.log_output.append(f"<span style='color: {CP_GREEN};'>Content matches: {results['content_matches']}</span>")
        self.log_output.append(f"<span style='color: {CP_GREEN};'>Files modified: {results['files_modified']}</span>")
        self.log_output.append(f"<span style='color: {CP_GREEN};'>Total replacements in content: {results['total_replacements']}</span>")
        
        if results['errors']:
            self.log_output.append(f"<span style='color: {CP_RED};'>Errors: {len(results['errors'])}</span>")
            for error in results['errors'][:10]:  # Show first 10 errors
                self.log_output.append(f"<span style='color: {CP_RED};'>  {error}</span>")
            if len(results['errors']) > 10:
                self.log_output.append(f"<span style='color: {CP_RED};'>  ... and {len(results['errors']) - 10} more errors</span>")
        
        # Add helpful message if only path matches found
        if results['path_matches'] > 0 and results['files_modified'] == 0:
            self.log_output.append("")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>⚠ NOTE: Found matches in filenames/paths but NOT in file contents.</span>")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>This tool only modifies file CONTENT, not filenames or folder names.</span>")
            self.log_output.append(f"<span style='color: {CP_ORANGE};'>The search text exists in the file paths but not inside the files themselves.</span>")
        
        self.status_label.setText(
            f"COMPLETE >> {results['files_modified']} files modified, "
            f"{results['total_replacements']} replacements made"
        )
        
        # Show completion message
        msg = f"Search and replace completed!\n\n"
        msg += f"Files scanned: {results['files_processed']}\n"
        msg += f"Files modified: {results['files_modified']}\n"
        msg += f"Content replacements: {results['total_replacements']}\n"
        msg += f"Path/filename matches: {results['path_matches']}\n"
        msg += f"Errors: {len(results['errors'])}\n"
        
        if results['path_matches'] > 0 and results['files_modified'] == 0:
            msg += f"\n⚠ Note: Matches found in filenames/paths only.\n"
            msg += f"This tool modifies file CONTENT, not filenames.\n"
            msg += f"The search text appears in file paths but not inside files."
        
        QMessageBox.information(
            self,
            "Operation Complete",
            msg
        )


def main():
    app = QApplication(sys.argv)
    app.setWindowIcon(QIcon(APP_ICON_FILE))
    
    # Set application properties
    app.setApplicationName("Search Replace Paths")
    app.setApplicationVersion("1.1")
    
    window = SearchReplacePaths()
    window.show()
    
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
