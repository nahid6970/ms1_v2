const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  close: () => ipcRenderer.send('window:close'),
  buildApp: () => ipcRenderer.send('build:app'),
  setAlwaysOnTop: value => ipcRenderer.send('window:setAlwaysOnTop', !!value),
  setMiniMode: value => ipcRenderer.send('window:setMiniMode', !!value),
  setMiniHeight: height => ipcRenderer.send('window:setMiniHeight', Number(height) || 88),
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  pickDirectory: () => ipcRenderer.invoke('directory:pick'),
  captureScreen: () => ipcRenderer.invoke('screen:capture'),
});
