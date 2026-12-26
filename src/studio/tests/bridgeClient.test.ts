import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { isAllowedLoopbackUrl, probeAutoCadBridge } from '../services/bridgeClient';

const servers: Server[] = [];

async function startServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No TCP address');
  return `http://127.0.0.1:${address.port}`;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

describe('isAllowedLoopbackUrl', () => {
  it('accepts loopback hosts only', () => {
    expect(isAllowedLoopbackUrl('http://127.0.0.1:5080')).toBe(true);
    expect(isAllowedLoopbackUrl('http://localhost:5080')).toBe(true);
    expect(isAllowedLoopbackUrl('https://localhost')).toBe(true);
    expect(isAllowedLoopbackUrl('http://192.168.1.10:5080')).toBe(false);
    expect(isAllowedLoopbackUrl('http://127.0.0.1.evil.example')).toBe(false);
    expect(isAllowedLoopbackUrl('ftp://127.0.0.1')).toBe(false);
    expect(isAllowedLoopbackUrl('not-a-url')).toBe(false);
  });
});

describe('probeAutoCadBridge', () => {
  it('connects through the v1 /api/health endpoint and validates the token', async () => {
    let authHeader: string | undefined;
    const url = await startServer((req, res) => {
      if (req.url === '/api/health') {
        json(res, 200, {
          status: 'ok',
          bridge: 'Kjlsmartplanbridge',
          bridgeActive: true,
          activeDocument: 'A.dwg',
          safetyMode: 'READ_ONLY',
        });
        return;
      }
      if (req.url === '/api/sync-status') {
        authHeader = req.headers.authorization;
        json(res, 200, { ok: true });
        return;
      }
      json(res, 404, { error: 'not found' });
    });

    const result = await probeAutoCadBridge(url, 'secret');
    expect(result.connected).toBe(true);
    expect(result.health?.activeDocument).toBe('A.dwg');
    expect(authHeader).toBe('Bearer secret');
  });

  it('falls back to /api/v1/health for the v2 bridge', async () => {
    const url = await startServer((req, res) => {
      if (req.url === '/api/v1/health') {
        json(res, 200, { status: 'ok', schemaVersion: '2.0.0' });
        return;
      }
      json(res, 404, { error: 'not found' });
    });

    const result = await probeAutoCadBridge(url, '');
    expect(result.connected).toBe(true);
    expect(result.health?.schemaVersion).toBe('2.0.0');
  });

  it('reports a refused token instead of a fake connection', async () => {
    const url = await startServer((req, res) => {
      if (req.url === '/api/health') return json(res, 200, { status: 'ok' });
      json(res, 401, { error: 'unauthorized' });
    });

    const result = await probeAutoCadBridge(url, 'wrong');
    expect(result.connected).toBe(false);
    expect(result.error).toMatch(/jeton/i);
  });

  it('asks for a token when the bridge is up but unauthenticated', async () => {
    const url = await startServer((req, res) => {
      if (req.url === '/api/health') return json(res, 200, { status: 'ok' });
      json(res, 401, { error: 'unauthorized' });
    });

    const result = await probeAutoCadBridge(url, '');
    expect(result.connected).toBe(false);
    expect(result.error).toMatch(/requis/i);
  });

  it('rejects a non-loopback URL without any network call', async () => {
    const result = await probeAutoCadBridge('http://evil.example:5080', 'x');
    expect(result.connected).toBe(false);
    expect(result.error).toMatch(/loopback/i);
  });

  it('reports an unreachable bridge', async () => {
    const result = await probeAutoCadBridge('http://127.0.0.1:1', '');
    expect(result.connected).toBe(false);
    expect(result.error).toMatch(/non détecté/i);
  });
});
