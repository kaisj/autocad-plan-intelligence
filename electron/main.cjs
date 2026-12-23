const { app, BrowserWindow, shell } = require('electron');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

let mainWindow = null;
let serverProc = null;
let activePort = 3000;

function findFreePort(startPort) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', () => resolve(findFreePort(startPort + 1)));
    srv.listen(startPort, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function startBackendServer(port) {
  const rootDir = path.resolve(__dirname, '..');
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const args = ['tsx', 'server.ts'];

  serverProc = spawn(cmd, args, {
    cwd: rootDir,
    env: { ...process.env, PORT: String(port) },
    stdio: 'pipe',
  });

  serverProc.stdout.on('data', (d) => process.stdout.write(`[Server] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[Server] ${d}`));
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 700,
    title: 'KJL AutoCAD Native Plan Intelligence',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  activePort = await findFreePort(3000);
  startBackendServer(activePort);
  setTimeout(() => createWindow(activePort), 1400);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(activePort);
  });
});

app.on('window-all-closed', () => {
  if (serverProc) {
    serverProc.kill();
    serverProc = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
