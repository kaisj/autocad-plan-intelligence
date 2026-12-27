import crypto from 'crypto';
import fs from 'fs';
import type http from 'http';
import path from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,120}$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isSafeObjectKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (DANGEROUS_KEYS.has(key)) return false;
  return SAFE_ID_RE.test(key);
}

export function hasOwn(obj: unknown, key: string): boolean {
  if (!obj || typeof obj !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function sanitizeDocId(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (isSafeObjectKey(trimmed)) return trimmed;
  }
  return `doc-${crypto.randomUUID()}`;
}

export function toNullProtoRecord<T>(input: unknown): Record<string, T> {
  const out: Record<string, T> = Object.create(null);
  if (!isPlainObject(input)) return out;
  for (const key of Object.keys(input)) {
    if (!isSafeObjectKey(key)) continue;
    out[key] = input[key] as T;
  }
  return out;
}

export function stripDangerousKeysDeep<T>(value: T, depth = 0): T {
  if (depth > 20 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeysDeep(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeysDeep((value as Record<string, unknown>)[key], depth + 1);
  }
  return clean as T;
}

export function safeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a), 'utf-8').digest();
  const hashB = crypto.createHash('sha256').update(String(b), 'utf-8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function sanitizeFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export function sanitizeString(value: unknown, fallback = '', maxLen = 512): string {
  if (typeof value !== 'string') return fallback;
  return value.slice(0, maxLen);
}

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

export function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  const addr = (remoteAddress || '').toLowerCase();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function extractHostname(hostHeader: string | undefined): string {
  if (!hostHeader) return '';
  const trimmed = hostHeader.split(',')[0].trim();
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isAllowedRequestOrigin(req: http.IncomingMessage): boolean {
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined;
  const allowedHosts = new Set<string>();
  const h1 = extractHostname(hostHeader);
  const h2 = extractHostname(forwardedHost);
  if (h1) allowedHosts.add(h1);
  if (h2) allowedHosts.add(h2);

  // If no Origin header, verify Host is loopback or explicitly allowed host (anti-DNS-rebinding)
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!origin) {
    if (isLoopbackHostname(h1)) return true;
    const configuredHosts = (process.env.ALLOWED_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (h1 && configuredHosts.includes(h1)) return true;
    if (h2 && configuredHosts.includes(h2)) return true;
    // Allow reverse-proxy preview requests carrying x-forwarded-host matching host policy
    if (forwardedHost && process.env.KJL_LOCAL_ONLY !== '1') return true;
    return false;
  }

  let originHost = '';
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    originHost = parsed.hostname.toLowerCase();
  } catch {
    return false;
  }

  if (allowedHosts.has(originHost)) return true;
  if (isLoopbackHostname(originHost) && isLoopbackHostname(h1)) return true;
  return false;
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createRateLimiter(options: { windowMs: number; max: number }): RequestHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const { windowMs, max } = options;

  return (req, res, next) => {
    const now = Date.now();
    // Periodically prune expired entries to prevent unbounded memory growth
    if (buckets.size > 2048) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }

    const key = req.socket?.remoteAddress || 'unknown';
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Trop de requêtes. Veuillez réessayer dans un instant.' });
      return;
    }
    next();
  };
}

export function resolveConfinedFilePath(
  allowedBaseDirs: string[],
  userPath: string,
  allowedExtensions: string[]
): { ok: true; resolvedPath: string } | { ok: false; error: string } {
  if (typeof userPath !== 'string' || !userPath.trim()) {
    return { ok: false, error: 'Chemin de fichier invalide.' };
  }
  if (userPath.includes('\0')) {
    return { ok: false, error: 'Chemin de fichier invalide.' };
  }

  const ext = path.extname(userPath).toLowerCase();
  if (!allowedExtensions.includes(ext)) {
    return {
      ok: false,
      error: `Extension non autorisée (${ext || 'aucune'}). Autorisées : ${allowedExtensions.join(', ')}.`,
    };
  }

  const candidate = path.resolve(userPath);
  for (const baseDir of allowedBaseDirs) {
    const resolvedBase = path.resolve(baseDir);
    const basePrefix = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
    if (!candidate.startsWith(basePrefix)) continue;

    if (!fs.existsSync(candidate)) {
      return { ok: false, error: 'Le fichier spécifié est introuvable dans le répertoire autorisé.' };
    }
    try {
      const realBase = fs.realpathSync(resolvedBase);
      const realBasePrefix = realBase.endsWith(path.sep) ? realBase : realBase + path.sep;
      const realCandidate = fs.realpathSync(candidate);
      if (!realCandidate.startsWith(realBasePrefix)) {
        return { ok: false, error: 'Accès refusé : lien symbolique hors du répertoire autorisé.' };
      }
      const stat = fs.statSync(realCandidate);
      if (!stat.isFile()) {
        return { ok: false, error: 'Le chemin spécifié doit correspondre à un fichier.' };
      }
      return { ok: true, resolvedPath: realCandidate };
    } catch {
      return { ok: false, error: 'Impossible de valider le chemin du fichier.' };
    }
  }

  return {
    ok: false,
    error: 'Accès refusé : le fichier .dwg doit être placé dans le dossier d’import autorisé (.kjl-data/imports).',
  };
}

/**
 * Validates an absolute Windows .dwg path typed by the local user for the
 * "Importer DWG via Bridge" flow (server.ts -> AutoCAD Bridge export-dxf).
 *
 * Unlike resolveConfinedFilePath, the file lives on the Windows workstation
 * running AutoCAD (not in the server sandbox), so it cannot be confined to
 * .kjl-data/imports. The actual filesystem access is still performed by the
 * token-authenticated loopback Bridge, which re-validates the path. This
 * check guarantees the value is a well-formed absolute drive/UNC path to a
 * .dwg file, without traversal segments or control characters.
 */
export function validateWindowsDwgPath(raw: unknown): {
  ok: boolean;
  resolvedPath?: string;
  error?: string;
} {
  const fail = (error: string) => ({ ok: false, error });
  if (typeof raw !== 'string' || !raw.trim()) {
    return fail('Chemin DWG requis (ex : C:\\Plans\\Terminal.dwg).');
  }
  const trimmed = raw.trim();
  if (trimmed.length > 1024) {
    return fail('Chemin DWG trop long (1024 caractères maximum).');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\0-\x1F\x7F]/.test(trimmed)) {
    return fail('Chemin DWG invalide (caractères de contrôle interdits).');
  }
  const ext = path.win32.extname(trimmed).toLowerCase();
  if (ext !== '.dwg') {
    return fail(`Extension non autorisée : un fichier .dwg est requis (reçu : ${ext || 'aucune'}).`);
  }
  const isDriveAbsolute = /^[A-Za-z]:[\\/]/.test(trimmed);
  const isUncAbsolute = /^\\\\[^\\/]+[\\/][^\\/]+[\\/]/.test(trimmed);
  if (!isDriveAbsolute && !isUncAbsolute) {
    return fail('Chemin DWG absolu requis (ex : C:\\Plans\\Terminal.dwg ou \\\\serveur\\partage\\Terminal.dwg).');
  }
  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  if (segments.some((segment) => segment === '..')) {
    return fail('Chemin DWG invalide (segment ".." interdit).');
  }
  const normalized = path.win32.normalize(trimmed);
  if (!normalized.toLowerCase().endsWith('.dwg')) {
    return fail('Chemin DWG invalide après normalisation.');
  }
  return { ok: true, resolvedPath: normalized };
}

export class WsTicketStore {
  private readonly tickets = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxPending: number;

  constructor(ttlMs = 30_000, maxPending = 128) {
    this.ttlMs = ttlMs;
    this.maxPending = maxPending;
  }

  private prune(now: number): void {
    for (const [k, exp] of this.tickets) {
      if (exp <= now) this.tickets.delete(k);
    }
  }

  issue(): { ticket: string; expiresInMs: number } {
    const now = Date.now();
    this.prune(now);
    if (this.tickets.size >= this.maxPending) {
      const oldest = this.tickets.keys().next().value;
      if (oldest) this.tickets.delete(oldest);
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    this.tickets.set(ticket, now + this.ttlMs);
    return { ticket, expiresInMs: this.ttlMs };
  }

  consume(candidate: string | null | undefined): boolean {
    if (!candidate || typeof candidate !== 'string') return false;
    const now = Date.now();
    this.prune(now);
    let matchedKey: string | null = null;
    for (const key of this.tickets.keys()) {
      if (safeEqualString(key, candidate)) {
        matchedKey = key;
      }
    }
    if (!matchedKey) return false;
    this.tickets.delete(matchedKey);
    return true;
  }
}
