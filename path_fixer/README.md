# Path Fixer

Path Fixer is a desktop utility for finding and replacing path strings inside project files. It is built with Python and PyQt6. The main application is `search_replace_paths.py`; filtering defaults are in `search_replace_config.yml` beside it.

## What it does

- Searches selected folders for a path and its slash/backslash variants.
- Can search file and folder names, and searches file contents for replacement candidates.
- Previews content matches before replacement; replacement is explicitly confirmed in the UI.
- Shows matched files in the results panel, with context inspection available from the list.
- Provides an extension filter dialog after preview. Selected extensions can be excluded for the current session or saved in YAML.

## File scanning and filters

`extensions: []` means content search considers all files and skips files containing NUL bytes as a basic binary-file guard. A nonempty `extensions` list restricts content scanning to those suffixes. `exclude_extensions` always excludes matching suffixes, case-insensitively. Currently `.snap` and `.log` are excluded by default.

`ignore` is a list of directory names pruned during recursive traversal. It includes common dependency, environment, IDE, build, cache, and framework output folders. These are exact directory-name matches.

## Main code map

- `SearchReplaceWorker`: background directory walker, filtering, preview matching, and replacement.
- `SearchReplacePaths`: PyQt6 UI, configuration loading, preview and replace actions, and result handling.
- `MatchInspectorDialog`: displays matching content context and replacement preview.
- `search_replace_config.yml`: extension and ignored-directory defaults.

## Requirements and launch

Requires Python with PyQt6 and PyYAML installed. Run with:

```powershell
python search_replace_paths.py
```

The YAML config is optional at runtime; the app reports if it is missing. Keep it next to the script for project-specific defaults.
