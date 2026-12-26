const { app, BrowserWindow, ipcMain, shell } = require('electron');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

let mainWindow = null;
let serverProc = null;
let activePort = 3000;
const desktopSessionToken = crypto.randomBytes(24).toString('hex');

function isLocalAppOrigin(rawUrl, port) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return (host === '127.0.0.1' || host === 'localhost') && String(parsed.port || '80') === String(port);
  } catch {
    return false;
  }
}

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

function waitForServerReady(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const probe = () => {
      const req = http.get(
        { hostname: '127.0.0.1', port, path: '/api/health', timeout: 1000 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode < 500) {
            resolve(true);
            return;
          }
          retry();
        }
      );
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(probe, 250);
    };

    probe();
  });
}

function startBackendServer(port) {
  const rootDir = path.resolve(__dirname, '..');
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'npx.cmd' : 'npx';
  const args = ['tsx', 'server.ts'];

  serverProc = spawn(cmd, args, {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      KJL_LOCAL_ONLY: '1',
      KJL_SESSION_TOKEN: desktopSessionToken,
    },
    stdio: 'pipe',
    shell: isWin,
  });

  serverProc.stdout.on('data', (d) => process.stdout.write(`[Server] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[Server] ${d}`));
}

function stopBackendServer() {
  if (!serverProc) return;
  const pid = serverProc.pid;
  serverProc = null;
  if (process.platform === 'win32' && pid) {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else if (pid) {
    try {
      process.kill(pid);
    } catch {
      // process already exited
    }
  }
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

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isLocalAppOrigin(url, port)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(parsed.href);
      }
    } catch {
      // Ignore malformed or disallowed URLs
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('kjl:get-session-token', (event) => {
  const senderUrl = event.senderFrame?.url || '';
  if (!isLocalAppOrigin(senderUrl, activePort)) {
    throw new Error('Unauthorized IPC origin.');
  }
  return desktopSessionToken;
});

app.whenReady().then(async () => {
  activePort = await findFreePort(3000);
  startBackendServer(activePort);
  await waitForServerReady(activePort);
  createWindow(activePort);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(activePort);
  });
});

app.on('window-all-closed', () => {
  stopBackendServer();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  stopBackendServer();
});
