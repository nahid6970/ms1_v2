# Packaging a Vite + React App as a Windows Executable

This guide describes the general process used to turn a Vite + React interface into a Windows desktop app with Electron. The result is a Windows `.exe` that opens in its own application window rather than a normal browser tab.

## How the pieces fit together

- **React** builds the interface.
- **Vite** serves the interface during development and creates static production files.
- **Electron** opens the interface in a desktop window and provides the Windows application runtime.
- **electron-builder** packages Electron, the app files, and runtime dependencies into a Windows app directory or installer.

Electron apps render web technologies using Electron's bundled Chromium. The executable is a desktop app, while its interface is still HTML, CSS, and JavaScript.

## Prerequisites

Install Node.js and npm. From the project directory, install the app dependencies:

```powershell
npm install
```

A typical project contains:

```text
my-app/
  electron/
    main.cjs
  src/
    main.jsx
    style.css
  index.html
  package.json
  vite.config.js
```

## Add Electron and the packager

Install Electron and electron-builder as development dependencies:

```powershell
npm install --save-dev electron electron-builder
```

The `package.json` should identify Electron's main process file and include scripts similar to these:

```json
{
  "main": "electron/main.cjs",
  "scripts": {
    "dev": "vite --host 127.0.0.1",
    "electron": "electron .",
    "build:web": "vite build",
    "build:app": "npm run build:web && electron-builder --win dir"
  },
  "build": {
    "appId": "com.example.myapp",
    "productName": "My App",
    "asar": false,
    "files": [
      "electron/**/*",
      "dist/**/*",
      "package.json",
      "node_modules/**/*"
    ],
    "directories": {
      "output": "release"
    },
    "win": {
      "target": ["dir"]
    }
  }
}
```

Change `productName` and `appId` to match the app. Include any backend files and production dependencies the app needs in the packaging configuration.

## Configure Vite for a packaged window

Electron production windows commonly load the built `index.html` from disk. Set Vite's base path to relative paths so its JavaScript and CSS assets resolve from that file:

```js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
});
```

Without `base: './'`, a packaged app can open to a blank window because asset URLs beginning with `/` resolve incorrectly under `file://`.

## Show Nerd Font icons reliably

Nerd Font icons are private-use Unicode characters. A character such as `` (U+F00D) or `` (U+E690) only displays as an icon when the selected font contains that exact glyph. Otherwise Chromium shows an empty box. Setting a font name in CSS is not enough: the font must be installed on the computer running the app, or bundled with the app.

For a packaged app, bundle the patched Nerd Font file so rendering does not depend on fonts installed on the developer's PC. For example, copy the regular TTF from the installed Nerd Font distribution into this project:

```text
src/
  assets/
    fonts/
      JetBrainsMonoNerdFont-Regular.ttf
  style.css
```

Declare it in the stylesheet. Because the URL is relative to `src/style.css`, Vite includes the font in `dist` and rewrites the URL for the production build:

```css
@font-face {
  font-family: "App Nerd Icons";
  src: url("./assets/fonts/JetBrainsMonoNerdFont-Regular.ttf") format("truetype");
  font-style: normal;
  font-weight: 400;
  font-display: block;
}

.icon-font {
  font-family: "App Nerd Icons", sans-serif;
  font-weight: 400;
  line-height: 1;
}
```

Use the intended codepoints explicitly in React and give icon-only buttons accessible names:

```jsx
<button type="button" aria-label="Font settings" title="Font settings">
  <span className="icon-font" aria-hidden="true">{"\uE690"}</span>
</button>

<button type="button" aria-label="Close window" title="Close">
  <span className="icon-font" aria-hidden="true">{"\uF00D"}</span>
</button>
```

When icons still appear as boxes, check these items:

- Confirm the copied file is a **Nerd Font patched font**, not the regular JetBrains Mono font. The standard font does not contain Nerd Font's icon glyphs.
- Confirm the CSS `font-family` in DevTools is the `@font-face` name and that the font request succeeds. Check the built `dist` folder contains the emitted font file.
- Confirm the selected Nerd Font variant includes the requested codepoints. Nerd Font glyph mappings are codepoint-specific; changing the glyph character or font version can change what is shown.
- Use a relative asset URL from the source stylesheet, keep Vite's `base: './'`, and rebuild the web assets before packaging. A leading `/fonts/...` URL can fail when Electron loads the app from `file://`.
- Do not rely only on a font installed on the development PC. The packaged app may run under another Windows account or on a PC without that font.
- Include the font's license and notices when redistributing its files, and bundle only the font weights the UI uses.

`document.fonts.check('16px "App Nerd Icons"')` can help confirm that the face loaded in the page, but it does not guarantee that a particular private-use codepoint exists in that font. Verify each icon visually in the packaged app.

## Gemini Live window and Nerd Font controls

The Gemini Live Windows app removes the native Windows border and title bar with `frame: false` in `gemini-live-app/electron/main.cjs`. Its React header supplies the drag area and close control. The header uses `-webkit-app-region: drag`; buttons and other interactive controls use `no-drag`. Keep the window resizable and the BrowserWindow reference alive.

The app uses Nerd Font private-use glyphs for its header controls in `gemini-live-app/src/main.jsx`:

- Settings icon: U+E690 (`&#xE690;`).
- Close icon: U+F00D (`&#xF00D;`).

These glyphs are rendered using the app's selected conversation font. The font must contain those Nerd Font codepoints or the icons can appear as missing-glyph boxes. Icon-only buttons retain accessible labels and tooltips. The general font-bundling guidance above applies if the app needs identical icons on machines without a matching installed font.

## Create the Electron main process

The main process creates and retains the desktop window. It loads Vite during development and the built page in production:

```js
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (app.isPackaged) {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    mainWindow.loadURL('http://127.0.0.1:5173');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);
app.on('activate', () => {
  if (!mainWindow) createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
```

Keeping a reference to the `BrowserWindow` is important; otherwise it may be garbage-collected and close immediately.

## Run during development

Start Vite and Electron together. A process manager such as `concurrently` can run both scripts:

```json
{
  "scripts": {
    "dev": "vite --host 127.0.0.1",
    "electron": "electron .",
    "desktop": "concurrently -k \"npm:dev\" \"npm:electron\""
  }
}
```

The Electron main process should wait for the Vite URL to become available before loading it. If the app uses a local backend, start that service as another process and check its health independently from Vite.

## Build the Windows app

Create the production web assets and package the Windows app:

```powershell
npm run build:app
```

With the `dir` target, the executable and its required runtime files are placed in a folder similar to:

```text
release/
  win-unpacked/
    My App.exe
    resources/
    ...
```

Keep the whole `win-unpacked` folder together. The `.exe` depends on the adjacent runtime files; copying only the `.exe` is not sufficient. A distributable installer or portable single-file target can be configured separately in electron-builder.

## Ignore generated files

Add generated and local-only files to `.gitignore`:

```gitignore
node_modules/
dist/
release/
.vite/
.env*
```

Keep `package.json` and `package-lock.json` committed so another machine can reproduce the dependency setup with `npm install`.

## Common packaging problems

- **Blank window:** check Vite's relative `base` setting, the `dist/index.html` path, and DevTools console output.
- **Window opens then disappears:** retain the `BrowserWindow` in a variable for the lifetime of the app.
- **Development URL refused:** make sure Vite started successfully before Electron loads the URL.
- **Backend unavailable:** verify the backend process starts and its health endpoint responds; don't treat an occupied port alone as proof that the correct service is running.
- **Executable won't run alone:** distribute the entire unpacked app directory or build an installer/portable target.

## Alternative ways to create a Windows app

Electron is one option, not the only way to produce an `.exe`. The right choice depends on whether you want to keep a React interface, avoid shipping a browser runtime, or use native Windows controls.

| Approach | Reuse a Vite + React UI? | What the Windows app uses | Main trade-off |
|---|---:|---|---|
| **Electron** | Yes | Electron's bundled Chromium and Node.js | Straightforward JavaScript workflow; app packages are larger because the runtime is included. |
| **Tauri 2** | Yes | Windows WebView2 (Edge's embedded web runtime), with a Rust native host | Usually a smaller package and retains React, but needs Rust and Microsoft C++ Build Tools; it still renders HTML. |
| **C# WPF / WinUI** | No, normally | Native Windows UI controls | Strong native Windows fit; the interface must be rebuilt in XAML/C#, though a web view can be embedded if desired. |
| **PyInstaller** | No, for Python UI apps | Bundled Python app and its dependencies | Useful for packaging an existing Python GUI; it does not turn a React UI into a native interface. |

### Tauri 2 with Vite + React

Tauri keeps the Vite + React frontend and uses a small Rust host to create the desktop window. On Windows it renders the frontend through WebView2, which is separate from opening the full Edge browser. Windows 10 and 11 generally include the WebView2 runtime; installers can also bootstrap or bundle it when needed. Tauri development requires Rust and the Microsoft C++ Build Tools on Windows. See the [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/) and [Windows installer options](https://v2.tauri.app/distribute/windows-installer/).

Typical build flow after configuring a Tauri project:

```powershell
npm install
npm run tauri build
```

The generated installer or executable bundle is written under Tauri's `src-tauri/target` output directories. The exact artifact depends on the configured Windows bundle target.

### Native C# UI

For an app that should use Windows controls without rendering HTML, build the interface in WPF or WinUI. This is a rewrite of the React view rather than a different way to package the same JSX. .NET can publish self-contained and single-file Windows apps, subject to framework and deployment settings; see [Microsoft's single-file deployment guide](https://learn.microsoft.com/en-us/dotnet/core/deploying/single-file/) and [WPF build documentation](https://learn.microsoft.com/en-us/dotnet/desktop/wpf/app-development/building-a-wpf-application-wpf).

### Choosing between them

- Keep **Electron** when sharing the React UI across platforms and a predictable bundled runtime matter most.
- Choose **Tauri** when keeping React matters and a smaller native host is preferred; remember that the frontend is still HTML rendered by WebView2.
- Choose **WPF or WinUI** when native Windows controls and Windows-specific behavior matter more than reusing the React UI.
- Choose **PyInstaller** when the app is already a Python GUI and the goal is to package that Python program.

## Create a frameless Electron window

To remove the operating system title bar and frame, set `frame: false` on `BrowserWindow`. The page then draws its own title area and window controls. This is still an Electron desktop app; its interface remains HTML/CSS/React rendered by Chromium.

```js
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 560,
    height: 720,
    minWidth: 450,
    minHeight: 560,
    frame: false,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Load the Vite URL in development and dist/index.html in production.

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.on('window:close', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});

app.whenReady().then(createWindow);
```

Keep a reference to the `BrowserWindow` for as long as it is open. Without it, the window may be garbage-collected and disappear.

Expose only the close action to React through a preload script instead of enabling Node integration in the page:

```js
// preload.cjs
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  close: () => ipcRenderer.send('window:close'),
});
```

The React header can include the custom close button:

```jsx
<header className="titlebar">
  <div className="brand">My App</div>
  <button
    type="button"
    className="close-window"
    aria-label="Close window"
    onClick={() => window.electronAPI.close()}
  >
    ×
  </button>
</header>
```

Make the titlebar draggable, then opt interactive controls out of dragging so the close button remains clickable:

```css
.titlebar {
  -webkit-app-region: drag;
}

.titlebar button,
.titlebar input,
.titlebar a {
  -webkit-app-region: no-drag;
}

.close-window:hover {
  background: #e5484d;
  color: white;
}
```

A frameless window has no native caption buttons. Add your own close, minimize, and maximize controls through preload/IPC if needed. Keep `resizable: true` and configure minimum dimensions. Frameless resizing behavior should be checked on the Windows versions you plan to support; custom resize grips may be needed if the platform window edge is not sufficient.

For a clean edge-to-edge appearance, let the root React container fill the window (`width: 100vw; height: 100vh`) and remove its outer margin, border, and rounded corners. Add an inner border only if the design needs one.
