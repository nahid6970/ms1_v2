const { app, BrowserWindow, ipcMain, dialog, desktopCapturer, screen } = require('electron');
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');

let bridge = null;
let mainWindow = null;
let savedBounds = null;
let buildOnQuit = false;

function launchBuildTerminal() {
  const projectDir = app.isPackaged
    ? path.resolve(path.dirname(process.execPath), '..', '..')
    : app.getAppPath();
  const command = `title Build Gemini Live & timeout /t 2 /nobreak >nul & cd /d "${projectDir}" & npm run build:app & echo. & echo Build finished. Press any key to close this window. & pause >nul`;
  const terminal = spawn('cmd.exe', ['/d', '/k', command], {
    cwd: projectDir,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  terminal.unref();
}

function createWindow() {
  const w = new BrowserWindow({
    width: 560,
    height: 720,
    minWidth: 450,
    minHeight: 560,
    backgroundColor: '#0d120f',
    title: 'Gemini Live',
    frame: false,
    resizable: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (app.isPackaged) {
    w.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  } else {
    let tries = 0;
    const load = async () => {
      try {
        await w.loadURL('http://127.0.0.1:5173');
      } catch (e) {
        if (++tries < 30) setTimeout(load, 500);
        else console.error('Vite did not start', e);
      }
    };
    load();
  }

  w.on('closed', () => {
    if (mainWindow === w) mainWindow = null;
  });
  mainWindow = w;
  return w;
}

ipcMain.on('window:close', event => BrowserWindow.fromWebContents(event.sender)?.close());
ipcMain.on('build:app', () => {
  buildOnQuit = true;
  app.quit();
});
ipcMain.on('window:setAlwaysOnTop', (event, value) => BrowserWindow.fromWebContents(event.sender)?.setAlwaysOnTop(!!value));
ipcMain.on('window:setMiniMode', (event, mini) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w) return;
  if (mini) {
    savedBounds = w.getBounds();
    w.setMinimumSize(300, 82);
    w.setSize(370, 88, true);
  } else {
    w.setMinimumSize(450, 560);
    if (savedBounds) w.setBounds(savedBounds, true);
    else w.setSize(560, 720, true);
  }
});
ipcMain.on('window:setMiniHeight', (event, height) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (!w) return;
  const h = Math.max(82, Math.min(340, Math.ceil(Number(height) || 88)));
  const [cw] = w.getSize();
  w.setSize(cw, h, false);
});

ipcMain.handle('fonts:list', () =>
  new Promise((resolve, reject) => {
    const script = 'Add-Type -AssemblyName System.Drawing; [System.Drawing.FontFamily]::Families | ForEach-Object { $_.Name }';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error);
        resolve([...new Set(stdout.split(/\r?\n/).map(x => x.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
      }
    );
  })
);

ipcMain.handle('directory:pick', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('screen:capture', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const wasVisible = mainWindow.isVisible();
  const display = screen.getDisplayMatching(mainWindow.getBounds());
  const physW = Math.round(display.size.width * (display.scaleFactor || 1));
  const physH = Math.round(display.size.height * (display.scaleFactor || 1));
  const scale = Math.min(1, 1920 / Math.max(physW, physH));
  const thumbSize = {
    width: Math.max(1, Math.round(physW * scale)),
    height: Math.max(1, Math.round(physH * scale)),
  };

  try {
    if (wasVisible) {
      mainWindow.hide();
      await new Promise(resolve => setTimeout(resolve, 160));
    }
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: thumbSize,
    });
    if (!sources.length) return null;
    const match = sources.find(s => s.display_id === String(display.id)) || sources[0];
    const buf = match.thumbnail.toJPEG(90);
    const base64 = buf.toString('base64');
    return {
      name: `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`,
      mimeType: 'image/jpeg',
      size: buf.length,
      kind: 'image',
      data: base64,
      dataUrl: `data:image/jpeg;base64,${base64}`,
    };
  } finally {
    if (wasVisible && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  }
});

app.whenReady().then(() => {
  if (app.isPackaged) {
    const script = path.join(__dirname, '..', 'server.js');
    const config = path.resolve(__dirname, '../../../../../../gemini_live_config.json');
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', GEMINI_LIVE_CONFIG_PATH: config };
    bridge = spawn(process.execPath, [script], { env, windowsHide: true, stdio: 'ignore' });
    bridge.on('error', e => console.error('Gemini bridge failed to start', e));
  }
  createWindow();
  app.on('activate', () => {
    if (!mainWindow) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (bridge) bridge.kill();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (bridge) bridge.kill();
  if (buildOnQuit) launchBuildTerminal();
});
