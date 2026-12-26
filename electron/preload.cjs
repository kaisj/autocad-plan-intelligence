const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kjlDesktop', {
  platform: process.platform,
  runtime: 'electron',
  getSessionToken: () => ipcRenderer.invoke('kjl:get-session-token'),
});
