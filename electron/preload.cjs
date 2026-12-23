const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('kjlDesktop', {
  platform: process.platform,
  runtime: 'electron',
});
