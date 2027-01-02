# PyAppLocker

A Windows background application locker built with **Python + PyQt6**. Add any `.exe` application or desktop `.lnk` shortcut, and whenever someone tries to launch it, PyAppLocker intercepts it immediately and shows a PIN/password prompt before allowing it to launch.

## Features

- **Lock Any App or Desktop Shortcut**: Browse `.exe` files, `.lnk` desktop shortcuts (automatically resolved), or pick directly from currently running apps.
- **Background Protection & System Tray**: Runs silently in the background (`--minimized` flag supported) and minimizes to the system tray when closed.
- **Reliable Tray Dashboard Access**: Opening PyAppLocker from the tray closes the native tray menu before showing any dashboard authentication prompt, then raises and activates the dashboard in the foreground.
- **Auto-Launch Prompt**: Immediately intercepts locked app launches, preserves the shortcut's command-line arguments/working directory, and relaunches the app once unlocked.
- **Auto Re-Lock**: Automatically re-locks once all windows of the unlocked app close (or after a configurable timer).
- **Dashboard & Quit Protection**: Optional PIN/password protection before opening the dashboard, pausing protection, or exiting from the system tray.
- **Windows Auto-Start**: Toggle automatic launch on Windows login directly inside Settings.
- **Secure Hashing**: Master PIN/password is salted and hashed with PBKDF2-HMAC-SHA256 (`200,000` iterations) and stored in `%APPDATA%\PyAppLocker\config.json`.
- **Responsive App List**: The dashboard app list expands to use the available window width, keeps names and paths readable with ellipsis when space is tight, and shows the full path as a tooltip. Its horizontal scrollbar is disabled so rows stay within the panel.
- **Custom Lock Toggles**: Each app row uses a purpose-built toggle switch with clear enabled/disabled states, alongside consistently sized status and Remove controls.
- **Live Usage Summaries**: App rows show whether an app is currently in focus or running, its current session foreground time, today's foreground time, and session count when available. Summaries refresh while the dashboard is visible.
- **Per-App Usage History**: Select **Info** on an app row to open its usage view with foreground-time and session history.

The main window opens at `900 × 600` pixels and can be resized down to `660 × 440` pixels. App rows adjust to the available width as the window is resized.

## Setup & Run

1. Install dependencies:

    pip install -r requirements.txt

2. Run the app:

    python main.py

   Or start directly hidden in the system tray:

    python main.py --minimized

## Tips

- **Apps with Launcher Stubs (e.g., Discord, Spotify)**: Their desktop shortcuts sometimes point to `Update.exe` rather than the main executable. Launch the app once, click **Pick Running App**, and select the main executable.
- **UAC / Elevated Apps**: If you want to lock an application that runs as Administrator, run PyAppLocker as Administrator as well.
