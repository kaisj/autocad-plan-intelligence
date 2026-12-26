/**
 * AutoCAD Local Bridge Client (REST)
 * Connects strictly to loopback 127.0.0.1 / localhost with an optional Bearer token.
 * Supports both the v1 bridge (/api/health) and the v2 bridge (/api/v1/health).
 * Never fabricates a live AutoCAD connection when offline.
 */
export interface BridgeHealthResponse {
  status: string;
  bridge?: string;
  bridgeActive?: boolean;
  autocadVersion?: string;
  dotnetRuntime?: string;
  activeDocument?: string | null;
  safetyMode?: 'READ_ONLY' | 'CONTROLLED_SYNC' | 'ADVANCED_SYNC';
  schemaVersion?: string;
}

const HEALTH_PATHS = ['/api/health', '/api/v1/health'] as const;
const AUTH_PROBE_PATH = '/api/sync-status';
const PROBE_TIMEOUT_MS = 3500;

export function isAllowedLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

export async function probeAutoCadBridge(
  baseUrl: string,
  token: string
): Promise<{ connected: boolean; health?: BridgeHealthResponse; error?: string }> {
  if (!isAllowedLoopbackUrl(baseUrl)) {
    return { connected: false, error: 'Sécurité : seule une URL loopback locale (127.0.0.1 / localhost) est autorisée.' };
  }

  const root = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  let lastStatus = 'aucune réponse';

  for (const path of HEALTH_PATHS) {
    let res: Response;
    try {
      res = await fetch(`${root}${path}`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
    } catch (err) {
      return {
        connected: false,
        error: `Bridge AutoCAD non détecté sur ${root} (${(err as Error).message}). Lancez STARTDASHBOARD dans AutoCAD ou utilisez l'import DXF/JSON.`,
      };
    }

    if (res.ok) {
      let health: BridgeHealthResponse;
      try {
        health = (await res.json()) as BridgeHealthResponse;
      } catch {
        lastStatus = `réponse non JSON sur ${path}`;
        continue;
      }
      const authError = await checkAuth(root, token);
      if (authError) return { connected: false, error: authError };
      return { connected: true, health };
    }

    lastStatus = `HTTP ${res.status} sur ${path}`;
    if (res.status !== 404) break;
  }

  return {
    connected: false,
    error: `Bridge AutoCAD injoignable (${lastStatus}). Vérifiez l'URL, le port 5080 et le jeton affiché par STARTDASHBOARD.`,
  };
}

async function checkAuth(root: string, token: string): Promise<string | null> {
  try {
    const res = await fetch(`${root}${AUTH_PROBE_PATH}`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) {
      return token
        ? 'Bridge détecté, mais le jeton Bearer est refusé. Copiez celui affiché par STARTDASHBOARD.'
        : 'Bridge détecté, mais un jeton Bearer est requis. Copiez celui affiché par STARTDASHBOARD.';
    }
  } catch {
    // Health already answered; a missing auth probe endpoint is not fatal.
  }
  return null;
}
