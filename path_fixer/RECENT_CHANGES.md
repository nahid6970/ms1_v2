# Recent Changes

## 2026-12-20

- Changed the default extension filter to scan files of any extension, with a NUL-byte check to skip common binary files.
- Added case-insensitive extension matching for explicit inclusion filters.
- Added `exclude_extensions` support and excluded `.snap` and `.log` files by default.
- Expanded ignored directory defaults for common web frameworks, Python environments, Android/native builds, and other ecosystem caches and generated output.
- Added the **EXTENSION_FILTERS** action next to preview. After a preview, it lists extensions with content matches and lets the user exclude selected extensions for the session or save exclusions to YAML.
- Styled the extension filter button with a cyan accent and matched its height to the primary action buttons.
- Styled **EXECUTE_REPLACE** with a red accent.
- Added `README.md` with a quick project overview and code map.
