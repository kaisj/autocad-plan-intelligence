/**
 * AutoCAD Local Bridge Client (REST + WebSocket)
 * Connects strictly to loopback 127.0.0.1 / localhost with Bearer Token authentication.
 * Never fabricates a live AutoCAD connection when offline.
 */
export interface BridgeHealthResponse {
  status: string;
  autocadVersion?: string;
  dotnetRuntime?: string;
  activeDocument?: string | null;
  safetyMode?: 'READ_ONLY' | 'CONTROLLED_SYNC' | 'ADVANCED_SYNC';
  schemaVersion?: string;
}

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
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/health`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      return { connected: false, error: `HTTP ${res.status} — vérifiez le jeton Bearer fourni par STARTDASHBOARD.` };
    }
    const data = (await res.json()) as BridgeHealthResponse;
    return { connected: true, health: data };
  } catch (err) {
    return {
      connected: false,
      error: `Bridge AutoCAD non détecté sur ${baseUrl} (${(err as Error).message}). Utilisez l’import DXF/JSON ou lancez STARTDASHBOARD dans AutoCAD.`,
    };
  }
}
