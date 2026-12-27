import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import { WebSocket, WebSocketServer } from 'ws';
import { detectPlanAnomalies } from './src/cad/anomalyDetector.ts';
import {
  analyzeRawGeometry,
  computeFingerprint,
  wcsBBoxToSvgViewBox,
} from './src/cad/geometryEngine.ts';
import { validateSafeRegex } from './src/cad/ruleEngine.ts';
import {
  asyncHandler,
  createRateLimiter,
  hasOwn,
  isAllowedRequestOrigin,
  isLoopbackRemoteAddress,
  isPlainObject,
  isSafeObjectKey,
  resolveConfinedFilePath,
  safeEqualString,
  sanitizeDocId,
  sanitizeFiniteNumber,
  sanitizeString,
  stripDangerousKeysDeep,
  validateWindowsDwgPath,
  WsTicketStore,
} from './src/server/security.ts';
import { WorkspaceDiskStore } from './src/server/workspaceStore.ts';
import type {
  ClassificationRule,
  LotEntity,
  PlanDocument,
  SyncLogEntry,
  SyncMode,
  ValidationStatus,
  VisualPreferences,
  ZoneHistoryEntry,
  ZoneMetadata,
  ZoneStatus,
} from './src/types/cad.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_MODES = new Set<SyncMode>([
  'READ_ONLY',
  'CONTROLLED_SYNC',
  'ADVANCED_SYNC',
]);

const VALID_VALIDATION_STATES = new Set<ValidationStatus>([
  'VALIDATED',
  'TO_VERIFY',
  'ANOMALY',
]);

const ENV_SESSION_TOKEN =
  typeof process.env.KJL_SESSION_TOKEN === 'string' && process.env.KJL_SESSION_TOKEN.trim().length >= 16
    ? process.env.KJL_SESSION_TOKEN.trim()
    : '';
const HAS_OUT_OF_BAND_TOKEN = Boolean(ENV_SESSION_TOKEN);
const SESSION_TOKEN = ENV_SESSION_TOKEN || crypto.randomBytes(24).toString('hex');
const store = new WorkspaceDiskStore(__dirname);
const DWG_IMPORT_DIR = path.resolve(__dirname, '.kjl-data', 'imports');
const ALLOWED_DWG_IMPORT_DIRS = [
  DWG_IMPORT_DIR,
  ...(process.env.KJL_DWG_IMPORT_DIR ? [path.resolve(process.env.KJL_DWG_IMPORT_DIR)] : []),
];
const MAX_DWG_BYTES = 20 * 1024 * 1024;
// Upper bound for the DXF text returned (base64) by the Bridge DxfOut export
// in the "Importer DWG via Bridge" flow. Larger drawings should use an
// explicit outputPath on the Bridge instead of an inline returnContent.
const MAX_DXF_VIA_BRIDGE_BYTES = 64 * 1024 * 1024;
const BRIDGE_DEPLOY_HINT =
  'Bridge AutoCAD trop ancien ou endpoint absent : fermez AutoCAD puis exécutez « npm run bridge:deploy » pour déployer la DLL à jour.';
const PACKAGE_ALLOWED_EXTENSIONS = new Set([
  '.cs',
  '.csproj',
  '.sln',
  '.ps1',
  '.md',
  '.cjs',
  '.js',
  '.json',
  '.xml',
  '.txt',
]);
const PACKAGE_EXCLUDED_DIRS = new Set([
  'bin',
  'obj',
  'node_modules',
  'dist',
  'release',
  '.git',
  '.kjl-data',
]);
const PACKAGE_EXCLUDED_FILES = new Set([
  'bridge-session.json',
  'workspace-store.json',
]);

function appendLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>) {
  const full: SyncLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  const state = store.getState();
  state.syncLogs.unshift(full);
  if (state.syncLogs.length > 300) state.syncLogs.pop();
  store.save();
  return full;
}

function getActivePlan(): PlanDocument {
  const state = store.getState();
  const activeId = state.activeDocumentId;
  const plan = isSafeObjectKey(activeId) && hasOwn(state.documents, activeId)
    ? state.documents[activeId]
    : undefined;
  if (!plan) {
    const keys = Object.keys(state.documents).filter((k) => isSafeObjectKey(k));
    const first = keys.length > 0 ? state.documents[keys[0]] : undefined;
    if (!first) throw new Error('No active drawing loaded.');
    state.activeDocumentId = first.document.id;
    return first;
  }
  return plan;
}

interface LocalBridgeSession {
  url: string;
  token: string;
  dwg?: string;
  pid?: number;
  updatedAt?: string;
}

function validateLoopbackBridgeUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function readLocalBridgeSession(): LocalBridgeSession | null {
  if (process.platform !== 'win32') return null;
  const localAppData = process.env.LOCALAPPDATA || '';
  if (!localAppData) return null;
  const sessionFile = path.join(localAppData, 'KjlSmartPlanBridge', 'bridge-session.json');
  if (!fs.existsSync(sessionFile)) return null;
  try {
    const raw = fs.readFileSync(sessionFile, 'utf-8').replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(raw) as Partial<LocalBridgeSession>;
    if (!parsed.url || !parsed.token) return null;
    const safeOrigin = validateLoopbackBridgeUrl(parsed.url);
    if (!safeOrigin) return null;
    return {
      url: safeOrigin,
      token: parsed.token,
      dwg: parsed.dwg,
      pid: parsed.pid,
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

async function callLocalAutoCadBridge<T = Record<string, unknown>>(
  method: 'GET' | 'POST' | 'PATCH',
  apiPath: string,
  body?: unknown,
  timeoutMs = 15000
): Promise<{
  reachable: boolean;
  status: number;
  data: T | null;
  error?: string;
  session: LocalBridgeSession | null;
}> {
  const session = readLocalBridgeSession();
  if (!session) {
    return {
      reachable: false,
      status: 0,
      data: null,
      error:
        process.platform !== 'win32'
          ? 'Bridge AutoCAD local non disponible hors Windows.'
          : 'Aucune session AutoCAD active détectée (lancez AutoCAD / STARTDASHBOARD).',
      session: null,
    };
  }

  const safeOrigin = validateLoopbackBridgeUrl(session.url);
  if (!safeOrigin || !apiPath.startsWith('/api/')) {
    return {
      reachable: false,
      status: 0,
      data: null,
      error: 'URL de session AutoCAD invalide (loopback 127.0.0.1 uniquement).',
      session: null,
    };
  }

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.token}`,
    };
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const res = await fetch(`${safeOrigin}${apiPath}`, init);
    const rawText = (await res.text()).replace(/^\uFEFF/, '').trim();
    let parsed: T | null = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText) as T;
      } catch {
        parsed = null;
      }
    }

    return {
      reachable: true,
      status: res.status,
      data: parsed,
      error: res.ok
        ? undefined
        : ((parsed as Record<string, unknown> | null)?.error as string | undefined) ||
          ((parsed as Record<string, unknown> | null)?.message as string | undefined) ||
          `AutoCAD Bridge HTTP ${res.status}`,
      session,
    };
  } catch (err) {
    return {
      reachable: false,
      status: 0,
      data: null,
      error: `Impossible de contacter le Bridge AutoCAD (${safeOrigin}): ${(err as Error).message}`,
      session,
    };
  }
}

function mergeWithExistingAppState(incoming: PlanDocument, existing: PlanDocument | undefined): PlanDocument {
  if (!existing) return incoming;
  const existingByUuid = new Map(existing.zones.map((z) => [z.uuid, z]));
  const existingByHandle = new Map(existing.zones.map((z) => [z.handle, z]));

  if (existing.lots && existing.lots.length > 0 && (!incoming.lots || incoming.lots.length <= 1)) {
    incoming.lots = existing.lots;
  }
  if (existing.rules && existing.rules.length > 0 && (!incoming.rules || incoming.rules.length === 0)) {
    incoming.rules = existing.rules;
  }

  for (const z of incoming.zones) {
    const prev = existingByUuid.get(z.uuid) ?? existingByHandle.get(z.handle);
    if (!prev) {
      z.syncState = 'SYNCED';
      continue;
    }
    if (prev.validationStatus) z.validationStatus = prev.validationStatus;
    if (prev.history && prev.history.length > 0) z.history = prev.history;
    if (prev.metadata.lotId && (!z.metadata.lotId || z.metadata.lotId === 'lot-unassigned')) {
      z.metadata.lotId = prev.metadata.lotId;
      z.metadata.lot = prev.metadata.lot;
    }
    if (prev.metadata.customColor && !z.metadata.customColor) {
      z.metadata.customColor = prev.metadata.customColor;
    }
    z.syncState = 'SYNCED';
  }
  return incoming;
}

function refreshAnomalies(plan: PlanDocument) {
  const map = detectPlanAnomalies(plan.zones, plan.layers);
  for (const z of plan.zones) {
    z.anomalies = map.get(z.uuid) ?? [];
  }
}

function pushZoneHistory(
  zone: PlanDocument['zones'][number],
  field: string,
  oldValue: string,
  newValue: string,
  origin: ZoneHistoryEntry['origin'],
  actor = 'Site Engineer'
) {
  if (oldValue === newValue) return;
  zone.history = [
    {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      field,
      oldValue,
      newValue,
      actor,
      origin,
    },
    ...(zone.history ?? []),
  ].slice(0, 60);
}

function normalizeImportedPlan(
  rawInput: Partial<PlanDocument>,
  fallbackSourceType?: PlanDocument['document']['sourceType']
): PlanDocument {
  const raw = stripDangerousKeysDeep(rawInput) as Partial<PlanDocument>;
  const docId = sanitizeDocId(raw.document?.id);
  const docName = sanitizeString(raw.document?.name, '', 180).trim()
    || sanitizeString(raw.projectName, '', 180).trim()
    || 'imported-plan.dwg';
  const units = sanitizeString(raw.document?.units, 'Meters', 32) as PlanDocument['document']['units'];
  const existingLots: LotEntity[] = Array.isArray(raw.lots)
    ? raw.lots
        .filter((l) => isPlainObject(l))
        .slice(0, 200)
        .map((l, idx) => ({
          id: sanitizeString(l.id, `lot-${idx + 1}`, 80).trim() || `lot-${idx + 1}`,
          code: sanitizeString(l.code, `LOT-${idx + 1}`, 40).trim() || `LOT-${idx + 1}`,
          name: sanitizeString(l.name, `Lot ${idx + 1}`, 120).trim() || `Lot ${idx + 1}`,
          colorHex: sanitizeString(l.colorHex, '#0284C7', 24) || '#0284C7',
          order: sanitizeFiniteNumber(l.order, idx + 1),
          visible: typeof l.visible === 'boolean' ? l.visible : true,
        }))
    : [];

  if (!existingLots.some((l) => l.id === 'lot-unassigned')) {
    existingLots.push({
      id: 'lot-unassigned',
      code: 'UNASSIGNED',
      name: 'Non classées / Unassigned',
      colorHex: '#94A3B8',
      order: 99,
      visible: true,
    });
  }

  const lotPalette = ['#0284C7', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0D9488'];
  const lotByName = new Map(existingLots.map((l) => [l.name.toLowerCase(), l]));
  const lotById = new Map(existingLots.map((l) => [l.id, l]));

  const normalizedZones = (Array.isArray(raw.zones) ? raw.zones : [])
    .filter((z) => isPlainObject(z))
    .slice(0, 20000)
    .map((z, idx) => {
      const zMeta: Record<string, unknown> = isPlainObject(z.metadata) ? z.metadata : {};
      const code =
        sanitizeString(z.code, '', 120).trim() ||
        sanitizeString(zMeta.code, '', 120).trim() ||
        `Z-${idx + 1}`;
      const name =
        sanitizeString(z.name, '', 200).trim() ||
        sanitizeString(zMeta.name, '', 200).trim() ||
        code;
      const rawLotLabel = sanitizeString(zMeta.lot, '', 120).trim();
      let lotId = sanitizeString(zMeta.lotId, '', 80).trim();
      let lotDisplay = rawLotLabel;

      if (lotId && lotById.has(lotId)) {
        const matched = lotById.get(lotId)!;
        lotDisplay = matched.id === 'lot-unassigned' ? matched.name : `${matched.code} · ${matched.name}`;
      } else if (
        !rawLotLabel ||
        rawLotLabel.toLowerCase() === 'unassigned' ||
        rawLotLabel.toLowerCase().includes('non class')
      ) {
        lotId = 'lot-unassigned';
        lotDisplay = 'Non classées / Unassigned';
      } else {
        const existing = lotByName.get(rawLotLabel.toLowerCase());
        if (existing) {
          lotId = existing.id;
          lotDisplay = `${existing.code} · ${existing.name}`;
        } else {
          const createdLot: LotEntity = {
            id: `lot-${crypto.randomBytes(3).toString('hex')}`,
            code: `LOT-${existingLots.length}`,
            name: rawLotLabel,
            colorHex: lotPalette[existingLots.length % lotPalette.length],
            order: existingLots.length,
            visible: true,
          };
          existingLots.push(createdLot);
          lotByName.set(rawLotLabel.toLowerCase(), createdLot);
          lotById.set(createdLot.id, createdLot);
          lotId = createdLot.id;
          lotDisplay = `${createdLot.code} · ${createdLot.name}`;
        }
      }

      const zoneUuid = sanitizeString(z.uuid, '', 120).trim() || `zone-${crypto.randomUUID()}`;
      const zoneHandle = sanitizeString(z.handle, '', 64).trim() || `H-${idx + 1}`;
      const zoneLayer = sanitizeString(z.layer, '0', 120).trim() || '0';
      const safeProgress = Math.min(100, Math.max(0, sanitizeFiniteNumber(zMeta.progress, 0)));

      const meta: ZoneMetadata = {
        uuid: sanitizeString(zMeta.uuid, zoneUuid, 120) || zoneUuid,
        code,
        name,
        category: sanitizeString(zMeta.category, zoneLayer || 'CAD', 120) || 'CAD',
        lot: lotDisplay,
        lotId,
        status: sanitizeString(zMeta.status, 'NOT_STARTED', 80).trim() || 'NOT_STARTED',
        progress: safeProgress,
        contractor: sanitizeString(zMeta.contractor, '', 160),
        responsible: sanitizeString(zMeta.responsible, '', 160),
        startDate: sanitizeString(zMeta.startDate, '', 40),
        endDate: sanitizeString(zMeta.endDate, '', 40),
        actualEndDate: typeof zMeta.actualEndDate === 'string' ? zMeta.actualEndDate.slice(0, 40) : undefined,
        observations: sanitizeString(zMeta.observations, '', 2000),
        customColor: typeof zMeta.customColor === 'string' ? zMeta.customColor.slice(0, 32) : undefined,
        phase: typeof zMeta.phase === 'string' ? zMeta.phase.slice(0, 80) : undefined,
      };

      const confidenceRaw =
        typeof z.confidence === 'number' && Number.isFinite(z.confidence)
          ? Math.min(1, Math.max(0, z.confidence))
          : z.identificationSource === 'EXTENSION_DICTIONARY_UUID' || z.identificationSource === 'CONTAINED_TEXT'
            ? 0.92
            : 0.72;

      const rawGeom = isPlainObject(z.rawGeometry)
        ? (z.rawGeometry as PlanDocument['zones'][number]['rawGeometry'])
        : { kind: 'Contours' as const, contours: [] };
      const safeBbox = isPlainObject(z.boundingBox)
        ? {
            minX: sanitizeFiniteNumber(z.boundingBox.minX, 0),
            minY: sanitizeFiniteNumber(z.boundingBox.minY, 0),
            maxX: sanitizeFiniteNumber(z.boundingBox.maxX, 0),
            maxY: sanitizeFiniteNumber(z.boundingBox.maxY, 0),
          }
        : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      const safeCentroid = isPlainObject(z.centroid)
        ? {
            x: sanitizeFiniteNumber(z.centroid.x, 0),
            y: sanitizeFiniteNumber(z.centroid.y, 0),
          }
        : { x: 0, y: 0 };
      const safeGeometry = isPlainObject(z.geometry)
        ? {
            type: 'Path' as const,
            d: sanitizeString(z.geometry.d, '', 500_000),
            fillRule: (z.geometry.fillRule === 'evenodd' ? 'evenodd' : 'nonzero') as 'evenodd' | 'nonzero',
          }
        : { type: 'Path' as const, d: '', fillRule: 'nonzero' as const };
      const safeArea = Math.max(0, sanitizeFiniteNumber(z.area, 0));
      const safePerimeter = Math.max(0, sanitizeFiniteNumber(z.perimeter, 0));
      const safeNativeArea = Math.max(0, sanitizeFiniteNumber(z.nativeArea, safeArea));
      const safeNativePerimeter = Math.max(0, sanitizeFiniteNumber(z.nativePerimeter, safePerimeter));
      const rawUnit = sanitizeString(z.measurementUnit, 'm', 12);
      const safeMeasurementUnit = (['m', 'mm', 'cm', 'ft', 'in', 'units'].includes(rawUnit)
        ? rawUnit
        : 'm') as PlanDocument['zones'][number]['measurementUnit'];
      const safeHoleCount = Math.max(0, Math.trunc(sanitizeFiniteNumber(z.holeCount, 0)));
      const safeUpdatedBy = (z.updatedBy === 'AutoCAD' || z.updatedBy === 'Dashboard' || z.updatedBy === 'Import'
        ? z.updatedBy
        : 'Import') as PlanDocument['zones'][number]['updatedBy'];
      const safeValidation =
        typeof z.validationStatus === 'string' && VALID_VALIDATION_STATES.has(z.validationStatus as ValidationStatus)
          ? (z.validationStatus as ValidationStatus)
          : undefined;

      return {
        uuid: zoneUuid,
        handle: zoneHandle,
        entityType: sanitizeString(z.entityType, 'Polyline', 40) as PlanDocument['zones'][number]['entityType'],
        layer: zoneLayer,
        code,
        name,
        isClosed: typeof z.isClosed === 'boolean' ? z.isClosed : true,
        area: safeArea,
        perimeter: safePerimeter,
        nativeArea: safeNativeArea,
        nativePerimeter: safeNativePerimeter,
        measurementUnit: safeMeasurementUnit,
        elevation: sanitizeFiniteNumber(z.elevation, 0),
        aciColor: Math.trunc(sanitizeFiniteNumber(z.aciColor, 7)),
        trueColorHex: sanitizeString(z.trueColorHex, '#94A3B8', 24) || '#94A3B8',
        hasBulgeSegments: Boolean(z.hasBulgeSegments),
        holeCount: safeHoleCount,
        boundingBox: safeBbox,
        centroid: safeCentroid,
        geometry: safeGeometry,
        rawGeometry: rawGeom,
        textCandidates: Array.isArray(z.textCandidates)
          ? z.textCandidates.filter((t): t is string => typeof t === 'string').map((t) => t.slice(0, 120)).slice(0, 20)
          : undefined,
        identificationSource: sanitizeString(
          z.identificationSource,
          'GENERATED_TEMP',
          64
        ) as PlanDocument['zones'][number]['identificationSource'],
        confidence: confidenceRaw,
        validationStatus: safeValidation,
        anomalies: Array.isArray(z.anomalies) ? z.anomalies.slice(0, 50) : [],
        history: Array.isArray(z.history) ? z.history.slice(0, 60) : [],
        metadata: meta,
        revision: Math.max(1, Math.trunc(sanitizeFiniteNumber(z.revision, 1))),
        fingerprint:
          sanitizeString(z.fingerprint, '', 128) || computeFingerprint({ rawGeometry: rawGeom, metadata: meta }),
        updatedAt: sanitizeString(z.updatedAt, new Date().toISOString(), 64),
        updatedBy: safeUpdatedBy,
        syncState: typeof z.syncState === 'string' ? (z.syncState as PlanDocument['zones'][number]['syncState']) : undefined,
      } satisfies PlanDocument['zones'][number];
    });

  const bbox =
    raw.boundingBox &&
    Number.isFinite(raw.boundingBox.minX) &&
    Number.isFinite(raw.boundingBox.minY) &&
    Number.isFinite(raw.boundingBox.maxX) &&
    Number.isFinite(raw.boundingBox.maxY)
      ? {
          minX: raw.boundingBox.minX,
          minY: raw.boundingBox.minY,
          maxX: raw.boundingBox.maxX,
          maxY: raw.boundingBox.maxY,
        }
      : { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  const viewBox =
    raw.viewBox &&
    Number.isFinite(raw.viewBox.width) &&
    Number.isFinite(raw.viewBox.height) &&
    raw.viewBox.width > 0 &&
    raw.viewBox.height > 0
      ? {
          minX: sanitizeFiniteNumber(raw.viewBox.minX, 0),
          minY: sanitizeFiniteNumber(raw.viewBox.minY, 0),
          width: raw.viewBox.width,
          height: raw.viewBox.height,
        }
      : wcsBBoxToSvgViewBox(bbox, 0.08);

  const safeUnitFactor = sanitizeFiniteNumber(raw.document?.unitToMetersFactor, 1);
  const plan: PlanDocument = {
    schemaVersion: '1.0',
    projectId: sanitizeString(raw.projectId, `CAD-${computeFingerprint(docName)}`, 120),
    projectName: sanitizeString(raw.projectName, docName.replace(/\.(dwg|dxf|json)$/i, ''), 180),
    document: {
      id: docId,
      name: docName,
      units,
      unitToMetersFactor: safeUnitFactor > 0 ? safeUnitFactor : 1,
      coordinateSystem: 'WCS',
      revision: Math.max(1, Math.trunc(sanitizeFiniteNumber(raw.document?.revision, 1))),
      extractedAt: sanitizeString(raw.document?.extractedAt, new Date().toISOString(), 64),
      sourceType: fallbackSourceType || raw.document?.sourceType || 'IMPORTED_DWG',
    },
    boundingBox: bbox,
    viewBox,
    layers: Array.isArray(raw.layers) ? raw.layers.filter((l) => isPlainObject(l)).slice(0, 5000) : [],
    lots: existingLots.sort((a, b) => a.order - b.order),
    rules: Array.isArray(raw.rules)
      ? raw.rules.filter((r) => isPlainObject(r)).slice(0, 500)
      : [],
    zones: normalizedZones,
    backgroundEntities: Array.isArray(raw.backgroundEntities)
      ? raw.backgroundEntities.filter((b) => isPlainObject(b)).slice(0, 50000)
      : [],
    diagnostics: Array.isArray(raw.diagnostics) ? raw.diagnostics.slice(0, 1000) : [],
  };

  refreshAnomalies(plan);
  for (const z of plan.zones) {
    if (!z.validationStatus) {
      const list = z.anomalies ?? [];
      if (list.some((a) => a.severity === 'critical')) {
        z.validationStatus = 'ANOMALY';
      } else if (list.some((a) => a.severity === 'warning') || (z.confidence ?? 1) < 0.85) {
        z.validationStatus = 'TO_VERIFY';
      } else {
        z.validationStatus = 'VALIDATED';
      }
    }
  }

  return plan;
}

async function startServer() {
  process.on('unhandledRejection', (reason) => {
    console.error('[Server] Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[Server] Uncaught exception:', err);
  });

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  const generalApiLimiter = createRateLimiter({ windowMs: 60_000, max: 300 });
  const sensitiveApiLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  app.use('/api', generalApiLimiter);

  const importJsonParser = express.json({ limit: '25mb' });
  app.use('/api/documents/import', importJsonParser);
  app.use('/api/local-workspace/import', importJsonParser);
  app.use('/api/cad/import-dwg', importJsonParser);
  app.use('/api/cad/import-dwg-via-bridge', importJsonParser);
  app.use(express.json({ limit: '5mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wsTickets = new WsTicketStore(30_000, 128);

  function broadcast(type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(msg);
        } catch {
          // ignore transient send errors on closing sockets
        }
      }
    });
  }

  const aliveSockets = new WeakMap<WebSocket, boolean>();
  const wsHeartbeat = setInterval(() => {
    wss.clients.forEach((client) => {
      if (aliveSockets.get(client) === false) {
        client.terminate();
        return;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    });
  }, 30000);
  server.on('close', () => clearInterval(wsHeartbeat));

  server.on('upgrade', (request, socket, head) => {
    if (!isAllowedRequestOrigin(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    let url: URL;
    try {
      url = new URL(request.url ?? '/', `http://${request.headers.host || '127.0.0.1'}`);
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const ticket = url.searchParams.get('ticket');
    if (!wsTickets.consume(ticket)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    aliveSockets.set(ws, true);
    ws.on('pong', () => aliveSockets.set(ws, true));
    ws.on('error', () => {
      // avoid unhandled socket errors on abrupt disconnects
    });
    const state = store.getState();
    try {
      ws.send(
        JSON.stringify({
          type: 'connection:established',
          payload: {
            activeDocumentId: state.activeDocumentId,
            safetyMode: state.safetyMode,
            clientCount: wss.clients.size,
          },
          timestamp: new Date().toISOString(),
        })
      );
    } catch {
      // ignore if socket closed immediately
    }
  });

  function requireBearerAuth(req: Request, res: Response, next: NextFunction) {
    const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const expected = `Bearer ${SESSION_TOKEN}`;
    if (!auth || !safeEqualString(auth, expected)) {
      res.status(401).json({ error: 'Unauthorized: valid Bearer session token required.' });
      return;
    }
    next();
  }

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok' });
  });

  app.get('/api/session', (req, res) => {
    if (HAS_OUT_OF_BAND_TOKEN) {
      res.status(403).json({
        error: 'Session token bootstrap is disabled when an out-of-band token is configured.',
      });
      return;
    }
    if (!isAllowedRequestOrigin(req)) {
      res.status(403).json({ error: 'Forbidden origin or host header.' });
      return;
    }
    const state = store.getState();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: SESSION_TOKEN,
      safetyMode: state.safetyMode,
      activeDocumentId: state.activeDocumentId,
      preferences: state.preferences,
    });
  });

  app.post('/api/ws-ticket', requireBearerAuth, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(wsTickets.issue());
  });

  // Preferences (Bilingual FR/EN, Theme, Symbology, Progress Brackets, Custom Statuses)
  app.get('/api/preferences', requireBearerAuth, (_req, res) => {
    res.json(store.getState().preferences);
  });

  app.patch('/api/preferences', requireBearerAuth, (req, res) => {
    const state = store.getState();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid preferences payload.' });
      return;
    }
    const incoming = stripDangerousKeysDeep(req.body) as Partial<VisualPreferences>;
    state.preferences = {
      ...state.preferences,
      ...incoming,
    };
    store.save();
    broadcast('preferences:updated', state.preferences);
    res.json(state.preferences);
  });

  // Document catalog & switching
  app.get('/api/documents', requireBearerAuth, (_req, res) => {
    const state = store.getState();
    const list = Object.keys(state.documents)
      .filter((k) => isSafeObjectKey(k) && hasOwn(state.documents, k))
      .map((k) => state.documents[k])
      .map((d) => ({
        id: d.document.id,
        name: d.document.name,
        projectName: d.projectName,
        units: d.document.units,
        revision: d.document.revision,
        zoneCount: d.zones.length,
        sourceType: d.document.sourceType,
      }));
    res.json({ activeDocumentId: state.activeDocumentId, documents: list });
  });

  app.post('/api/documents/switch', requireBearerAuth, (req, res) => {
    const state = store.getState();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    const { documentId } = req.body as { documentId?: unknown };
    if (!isSafeObjectKey(documentId) || !hasOwn(state.documents, documentId)) {
      res.status(404).json({ error: 'Requested drawing not found.' });
      return;
    }
    state.activeDocumentId = documentId;
    const plan = getActivePlan();
    const log = appendLog({
      direction: 'AutoCAD → React',
      action: 'DOCUMENT_SWITCHED',
      status: 'INFO',
      details: `Switched active DWG context to ${plan.document.name} (Rev ${plan.document.revision}).`,
    });
    broadcast('document:switched', { plan, log });
    res.json({ plan, log });
  });

  app.post('/api/documents/import', sensitiveApiLimiter, requireBearerAuth, (req, res) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid PlanDocument v1.0 schema.' });
      return;
    }
    const incoming = req.body as Partial<PlanDocument>;
    if (
      incoming.schemaVersion !== '1.0' ||
      !Array.isArray(incoming.zones)
    ) {
      res.status(400).json({ error: 'Invalid PlanDocument v1.0 schema.' });
      return;
    }
    const normalized = normalizeImportedPlan(
      incoming,
      incoming.document?.sourceType || 'IMPORTED_JSON'
    );
    const state = store.getState();
    state.documents[normalized.document.id] = normalized;
    state.activeDocumentId = normalized.document.id;
    const log = appendLog({
      direction: 'System',
      action: 'DOCUMENT_IMPORTED',
      status: 'SUCCESS',
      details: `Imported ${normalized.document.name} (${normalized.zones.length} zones, ${normalized.document.units}).`,
    });
    broadcast('plan:updated', { plan: normalized, log });
    res.json({ plan: normalized, log });
  });

  // Core Plan Endpoints
  app.get('/api/document', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().document);
  });

  app.get('/api/plan', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan());
  });

  app.get('/api/layers', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().layers);
  });

  app.get('/api/zones', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().zones);
  });

  app.get('/api/zones/:uuid', requireBearerAuth, (req, res) => {
    const zone = getActivePlan().zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }
    res.json(zone);
  });

  // Lots Management CRUD (Application-only, never deletes DWG entities)
  app.get('/api/lots', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().lots ?? []);
  });

  app.post('/api/lots', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid lot payload.' });
      return;
    }
    const { code, name, colorHex } = req.body as { code?: unknown; name?: unknown; colorHex?: unknown };
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Lot name is required and must be a string.' });
      return;
    }
    if (code !== undefined && typeof code !== 'string') {
      res.status(400).json({ error: 'Lot code must be a string.' });
      return;
    }
    const lots = plan.lots ?? [];
    const cleanCode = typeof code === 'string' && code.trim() ? code.trim().slice(0, 40) : `LOT-${lots.length + 1}`;
    const newLot: LotEntity = {
      id: `lot-${crypto.randomBytes(4).toString('hex')}`,
      code: cleanCode.toUpperCase(),
      name: name.trim().slice(0, 120),
      colorHex: typeof colorHex === 'string' && colorHex.trim() ? colorHex.trim().slice(0, 24) : '#0284C7',
      order: lots.length + 1,
      visible: true,
    };
    plan.lots = [...lots, newLot];
    const log = appendLog({
      direction: 'System',
      action: 'LOT_CREATED',
      status: 'SUCCESS',
      details: `Created application lot "${newLot.code} · ${newLot.name}".`,
    });
    broadcast('plan:updated', { plan, log });
    res.json({ lot: newLot, plan, log });
  });

  app.patch('/api/lots/:id', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    const lots = plan.lots ?? [];
    const lot = lots.find((l) => l.id === req.params.id);
    if (!lot) {
      res.status(404).json({ error: 'Lot not found.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid lot payload.' });
      return;
    }
    const { name, code, colorHex, visible } = req.body as Partial<LotEntity>;
    if (typeof name === 'string' && name.trim()) lot.name = name.trim().slice(0, 120);
    if (typeof code === 'string' && code.trim()) lot.code = code.trim().slice(0, 40).toUpperCase();
    if (typeof colorHex === 'string') lot.colorHex = colorHex.slice(0, 24);
    if (typeof visible === 'boolean') lot.visible = visible;

    for (const z of plan.zones) {
      if (z.metadata.lotId === lot.id) {
        z.metadata.lot = `${lot.code} · ${lot.name}`;
      }
    }
    store.save();
    broadcast('plan:updated', { plan });
    res.json({ lot, plan });
  });

  app.delete('/api/lots/:id', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    if (req.params.id === 'lot-unassigned') {
      res.status(400).json({ error: 'Cannot delete Unassigned bucket.' });
      return;
    }
    const lots = plan.lots ?? [];
    const target = lots.find((l) => l.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Lot not found.' });
      return;
    }
    plan.lots = lots.filter((l) => l.id !== req.params.id);
    for (const z of plan.zones) {
      if (z.metadata.lotId === req.params.id) {
        z.metadata.lotId = 'lot-unassigned';
        z.metadata.lot = 'Non classées / Unassigned';
      }
    }
    refreshAnomalies(plan);
    const log = appendLog({
      direction: 'System',
      action: 'LOT_REMOVED_APP_ONLY',
      status: 'INFO',
      details: `Removed lot "${target.name}" from application (DWG entities untouched, moved to Unassigned).`,
    });
    broadcast('plan:updated', { plan, log });
    res.json({ plan, log });
  });

  // Classification Rules CRUD
  app.get('/api/rules', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().rules ?? []);
  });

  app.put('/api/rules', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    const rules = req.body as unknown;
    if (!Array.isArray(rules) || rules.length > 200) {
      res.status(400).json({ error: 'Rules array required (max 200).' });
      return;
    }
    const cleanRules: ClassificationRule[] = [];
    for (const item of rules) {
      if (!isPlainObject(item)) {
        res.status(400).json({ error: 'Each classification rule must be an object.' });
        return;
      }
      const matchType = sanitizeString(item.matchType, '', 40);
      const pattern = typeof item.pattern === 'string' ? item.pattern.trim() : '';
      if (!pattern || pattern.length > 120) {
        res.status(400).json({ error: 'Each rule pattern must be a non-empty string (max 120 chars).' });
        return;
      }
      if (matchType === 'codeRegex') {
        const check = validateSafeRegex(pattern);
        if (!check.ok) {
          res.status(400).json({
            error: `Expression régulière invalide ou non sécurisée ("${pattern}") : ${check.reason}`,
          });
          return;
        }
      }
      cleanRules.push({
        ...(stripDangerousKeysDeep(item) as unknown as ClassificationRule),
        id: sanitizeString(item.id, `rule-${crypto.randomBytes(4).toString('hex')}`, 80),
        name: sanitizeString(item.name, 'Rule', 120),
        pattern,
        matchType: matchType as ClassificationRule['matchType'],
        enabled: Boolean(item.enabled),
        priority: sanitizeFiniteNumber(item.priority, cleanRules.length + 1),
        targetLotId: sanitizeString(item.targetLotId, 'lot-unassigned', 80),
      });
    }
    plan.rules = cleanRules;
    store.save();
    broadcast('plan:updated', { plan });
    res.json({ rules: plan.rules });
  });

  // Batch Zone Operations (Classification, Lot Assignment, Renaming, Status, Validation)
  app.post('/api/zones/batch', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid batch payload.' });
      return;
    }
    const { updates, actionLabel } = req.body as {
      updates?: Array<{
        uuid: string;
        lotId?: string;
        category?: string;
        code?: string;
        status?: ZoneStatus;
        progress?: number;
        customColor?: string;
        validationStatus?: ValidationStatus;
      }>;
      actionLabel?: string;
    };

    if (!Array.isArray(updates) || updates.length === 0 || updates.length > 2000) {
      res.status(400).json({ error: 'Batch updates array is required (1-2000 items).' });
      return;
    }

    const lotMap = new Map((plan.lots ?? []).map((l) => [l.id, l]));
    let modifiedCount = 0;

    for (const u of updates) {
      if (!isPlainObject(u) || typeof u.uuid !== 'string') continue;
      const z = plan.zones.find((item) => item.uuid === u.uuid);
      if (!z) continue;

      if (typeof u.lotId === 'string' && lotMap.has(u.lotId)) {
        const lot = lotMap.get(u.lotId)!;
        pushZoneHistory(z, 'lot', z.metadata.lot, `${lot.code} · ${lot.name}`, 'BatchRule');
        z.metadata.lotId = lot.id;
        z.metadata.lot = `${lot.code} · ${lot.name}`;
      }
      if (typeof u.category === 'string' && u.category.trim()) {
        z.metadata.category = u.category.trim().slice(0, 120);
      }
      if (typeof u.code === 'string' && u.code.trim()) {
        const cleanCode = u.code.trim().slice(0, 120);
        pushZoneHistory(z, 'code', z.code, cleanCode, 'BatchRule');
        z.code = cleanCode;
        z.metadata.code = cleanCode;
      }
      if (typeof u.status === 'string' && u.status.trim()) {
        const cleanStatus = u.status.trim().slice(0, 80);
        pushZoneHistory(z, 'status', z.metadata.status, cleanStatus, 'BatchRule');
        z.metadata.status = cleanStatus;
      }
      if (typeof u.progress === 'number' && Number.isFinite(u.progress)) {
        const clamped = Math.min(100, Math.max(0, u.progress));
        pushZoneHistory(z, 'progress', `${z.metadata.progress}%`, `${clamped}%`, 'BatchRule');
        z.metadata.progress = clamped;
      }
      if (typeof u.customColor === 'string') {
        z.metadata.customColor = u.customColor.slice(0, 32);
      }
      if (u.validationStatus && VALID_VALIDATION_STATES.has(u.validationStatus)) {
        pushZoneHistory(
          z,
          'validationStatus',
          z.validationStatus ?? 'TO_VERIFY',
          u.validationStatus,
          'BatchRule'
        );
        z.validationStatus = u.validationStatus;
      }
      z.revision += 1;
      z.updatedAt = new Date().toISOString();
      z.updatedBy = 'Dashboard';
      modifiedCount++;
    }

    refreshAnomalies(plan);
    plan.document.revision += 1;
    const log = appendLog({
      direction: 'System',
      action: actionLabel || 'BATCH_UPDATE',
      status: 'SUCCESS',
      details: `Batch operation updated ${modifiedCount} zones in ${plan.document.name}.`,
    });
    broadcast('plan:updated', { plan, log });
    res.json({ plan, modifiedCount, log });
  });

  // Anomaly & Identification Resolution Endpoint
  app.post('/api/zones/:uuid/resolve', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    const zone = plan.zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }

    const {
      selectedCode,
      manualName,
      closeContour,
      validationStatus,
    } = req.body as {
      selectedCode?: string;
      manualName?: string;
      closeContour?: boolean;
      validationStatus?: ValidationStatus;
    };

    if (typeof selectedCode === 'string' && selectedCode.trim()) {
      pushZoneHistory(zone, 'code', zone.code, selectedCode.trim(), 'Correction');
      zone.code = selectedCode.trim();
      zone.metadata.code = selectedCode.trim();
      zone.identificationSource = 'MANUAL_OVERRIDE';
      zone.confidence = 1;
    }
    if (typeof manualName === 'string' && manualName.trim()) {
      pushZoneHistory(zone, 'name', zone.name, manualName.trim(), 'Correction');
      zone.name = manualName.trim();
      zone.metadata.name = manualName.trim();
    }
    if (closeContour && zone.rawGeometry.kind === 'Contours' && zone.rawGeometry.contours[0]) {
      zone.rawGeometry.contours[0].closed = true;
      const analysis = analyzeRawGeometry(zone.rawGeometry);
      zone.isClosed = true;
      zone.area = Number(analysis.area.toFixed(3));
      zone.perimeter = Number(analysis.perimeter.toFixed(3));
      zone.geometry.d = analysis.svgPath;
      pushZoneHistory(zone, 'geometry', 'Open', 'Closed', 'Correction');
    }
    if (validationStatus && VALID_VALIDATION_STATES.has(validationStatus)) {
      pushZoneHistory(
        zone,
        'validationStatus',
        zone.validationStatus ?? 'TO_VERIFY',
        validationStatus,
        'Correction'
      );
      zone.validationStatus = validationStatus;
      if (validationStatus === 'VALIDATED') {
        zone.confidence = 1;
      }
    }

    zone.revision += 1;
    zone.updatedAt = new Date().toISOString();
    refreshAnomalies(plan);
    const log = appendLog({
      direction: 'System',
      action: 'ANOMALY_RESOLVED',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `Updated identification/validation state for ${zone.code} (#${zone.handle}) → ${zone.validationStatus}.`,
    });
    broadcast('plan:updated', { plan, log });
    res.json({ zone, plan, log });
  });

  app.get('/api/sync-status', requireBearerAuth, asyncHandler(async (_req, res) => {
    const state = store.getState();
    const plan = getActivePlan();
    const bridge = await callLocalAutoCadBridge<{
      bridgeActive?: boolean;
      activeDocument?: string | null;
      documentId?: string | null;
      documentRevision?: number;
      safetyMode?: SyncMode;
      lastSyncedAt?: string | null;
      zoneCount?: number;
    }>('GET', '/api/sync-status', undefined, 1500);

    const bridgeReachable = bridge.reachable && bridge.status === 200;
    res.json({
      bridgeReachable,
      activeSessionDetected: Boolean(bridge.session),
      autoCadActiveDocument: bridge.data?.activeDocument ?? null,
      autoCadDocumentId: bridge.data?.documentId ?? null,
      autoCadSafetyMode: bridge.data?.safetyMode ?? null,
      autoCadRevision: bridge.data?.documentRevision ?? null,
      autoCadLastSyncedAt: bridge.data?.lastSyncedAt ?? null,
      autoCadError: bridgeReachable ? null : bridge.error ?? null,
      safetyMode: state.safetyMode,
      activeDocumentId: plan.document.id,
      activeDocumentName: plan.document.name,
      documentRevision: plan.document.revision,
      sourceType: plan.document.sourceType,
    });
  }));

  app.post('/api/sync', requireBearerAuth, asyncHandler(async (_req, res) => {
    const state = store.getState();
    const currentPlan = getActivePlan();
    const bridge = await callLocalAutoCadBridge<Partial<PlanDocument>>('POST', '/api/sync', undefined, 30000);

    if (bridge.reachable && bridge.status === 200 && bridge.data && Array.isArray(bridge.data.zones)) {
      const normalized = normalizeImportedPlan(bridge.data, 'LIVE_AUTOCAD');
      const existing = hasOwn(state.documents, normalized.document.id)
        ? state.documents[normalized.document.id]
        : currentPlan;
      const merged = mergeWithExistingAppState(normalized, existing);
      state.documents[merged.document.id] = merged;
      state.activeDocumentId = merged.document.id;
      const log = appendLog({
        direction: 'AutoCAD → React',
        action: 'FULL_SYNC_AUTOCAD',
        status: 'SUCCESS',
        details: `Re-read live AutoCAD drawing ${merged.document.name} (${merged.zones.length} zones, Rev ${merged.document.revision}).`,
      });
      broadcast('plan:updated', { plan: merged, log });
      res.json({ plan: merged, log, confirmedByAutoCAD: true, syncedFrom: 'LIVE_AUTOCAD' });
      return;
    }

    // Never simulate a fake revision bump when AutoCAD is not reachable
    const log = appendLog({
      direction: 'System',
      action: 'SYNC_NO_AUTOCAD_SOURCE',
      status: 'REJECTED',
      details: bridge.error || 'Aucune session AutoCAD active pour relire le fichier source.',
    });
    res.status(422).json({
      error:
        bridge.error ||
        'Aucune session AutoCAD active connectée : impossible de relire le fichier source. Ouvrez AutoCAD (STARTDASHBOARD) ou réimportez le fichier .DWG/.DXF.',
      confirmedByAutoCAD: false,
      sourceUnavailable: true,
      log,
    });
  }));

  app.post('/api/safety-mode', requireBearerAuth, asyncHandler(async (req, res) => {
    const state = store.getState();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid synchronization safety mode payload.' });
      return;
    }
    const { mode } = req.body as { mode?: SyncMode };
    if (!mode || !VALID_MODES.has(mode)) {
      res.status(400).json({ error: 'Invalid synchronization safety mode.' });
      return;
    }

    state.safetyMode = mode;
    const bridge = await callLocalAutoCadBridge<{ safetyMode?: string; confirmedByAutoCAD?: boolean }>(
      'POST',
      '/api/safety-mode',
      { mode },
      4000
    );
    const autoCadSynced = bridge.reachable && bridge.status === 200 && Boolean(bridge.data?.confirmedByAutoCAD);

    const log = appendLog({
      direction: autoCadSynced ? 'React → AutoCAD' : 'System',
      action: autoCadSynced ? 'SAFETY_MODE_SYNCED_AUTOCAD' : 'SAFETY_MODE_LOCAL_ONLY',
      status: autoCadSynced ? 'SUCCESS' : 'INFO',
      details: autoCadSynced
        ? `Safety mode propagated and confirmed by AutoCAD: ${mode}.`
        : `Safety mode set locally to ${mode} (AutoCAD bridge not connected).`,
    });
    broadcast('safety:changed', { safetyMode: mode, autoCadSynced, log });
    res.json({
      safetyMode: mode,
      autoCadSynced,
      autoCadMessage: autoCadSynced ? 'Confirmed by AutoCAD Bridge.' : bridge.error,
      log,
    });
  }));

  // Configurable AutoCAD extraction filter (persisted in disk store)
  const storedFilter = store.getState().extractionFilter;
  let currentExtractionFilter = {
    layerPrefixes:
      storedFilter && Array.isArray(storedFilter.layerPrefixes)
        ? storedFilter.layerPrefixes.slice(0, 20)
        : ['DASH_'],
    strictLayerPrefixFilter: Boolean(storedFilter?.strictLayerPrefixFilter ?? true),
    includeLockedLayers: Boolean(storedFilter?.includeLockedLayers ?? true),
    includeFrozenLayers: Boolean(storedFilter?.includeFrozenLayers ?? false),
    includeHiddenLayers: Boolean(storedFilter?.includeHiddenLayers ?? false),
    includeXrefs: Boolean(storedFilter?.includeXrefs ?? false),
    writeMissingUuidsToDictionary: Boolean(storedFilter?.writeMissingUuidsToDictionary ?? false),
  };

  app.get('/api/extraction-filter', requireBearerAuth, asyncHandler(async (_req, res) => {
    const bridge = await callLocalAutoCadBridge<Partial<typeof currentExtractionFilter>>(
      'GET',
      '/api/extraction-filter',
      undefined,
      2500
    );
    if (bridge.reachable && bridge.status === 200 && bridge.data && Array.isArray(bridge.data.layerPrefixes)) {
      currentExtractionFilter = {
        layerPrefixes: bridge.data.layerPrefixes.map((p) => String(p).trim()).filter(Boolean).slice(0, 20),
        strictLayerPrefixFilter: Boolean(bridge.data.strictLayerPrefixFilter ?? true),
        includeLockedLayers: Boolean(bridge.data.includeLockedLayers ?? true),
        includeFrozenLayers: Boolean(bridge.data.includeFrozenLayers ?? false),
        includeHiddenLayers: Boolean(bridge.data.includeHiddenLayers ?? false),
        includeXrefs: Boolean(bridge.data.includeXrefs ?? false),
        writeMissingUuidsToDictionary: Boolean(bridge.data.writeMissingUuidsToDictionary ?? false),
      };
      store.getState().extractionFilter = currentExtractionFilter;
      store.save();
      res.json({ filter: currentExtractionFilter, autoCadSynced: true });
      return;
    }
    res.json({ filter: currentExtractionFilter, autoCadSynced: false });
  }));

  app.post('/api/extraction-filter', requireBearerAuth, asyncHandler(async (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const rawPrefixes = Array.isArray(body.layerPrefixes) ? body.layerPrefixes : ['DASH_'];
    const cleanedPrefixes = Array.from(
      new Set(
        rawPrefixes
          .map((p) => (typeof p === 'string' ? p.trim() : ''))
          .filter((p) => p.length > 0 && p.length <= 64)
      )
    ).slice(0, 20);

    const nextFilter = {
      layerPrefixes: cleanedPrefixes,
      strictLayerPrefixFilter: Boolean(body.strictLayerPrefixFilter ?? true),
      includeLockedLayers: Boolean(body.includeLockedLayers ?? true),
      includeFrozenLayers: Boolean(body.includeFrozenLayers ?? false),
      includeHiddenLayers: Boolean(body.includeHiddenLayers ?? false),
      includeXrefs: Boolean(body.includeXrefs ?? false),
      writeMissingUuidsToDictionary: Boolean(body.writeMissingUuidsToDictionary ?? false),
    };
    currentExtractionFilter = nextFilter;
    store.getState().extractionFilter = nextFilter;
    store.save();

    const bridge = await callLocalAutoCadBridge<{
      filter?: typeof currentExtractionFilter;
      plan?: Partial<PlanDocument>;
      confirmedByAutoCAD?: boolean;
    }>('POST', '/api/extraction-filter', nextFilter, 30000);

    const autoCadSynced =
      bridge.reachable && bridge.status === 200 && Boolean(bridge.data?.confirmedByAutoCAD);

    let updatedPlan: PlanDocument | undefined;
    if (autoCadSynced && bridge.data?.plan && Array.isArray(bridge.data.plan.zones)) {
      const state = store.getState();
      const currentPlan = getActivePlan();
      const normalized = normalizeImportedPlan(bridge.data.plan, 'LIVE_AUTOCAD');
      const existing = hasOwn(state.documents, normalized.document.id)
        ? state.documents[normalized.document.id]
        : currentPlan;
      updatedPlan = mergeWithExistingAppState(normalized, existing);
      state.documents[updatedPlan.document.id] = updatedPlan;
      state.activeDocumentId = updatedPlan.document.id;
      store.save();
    }

    const log = appendLog({
      direction: autoCadSynced ? 'React → AutoCAD' : 'System',
      action: autoCadSynced ? 'EXTRACTION_FILTER_APPLIED' : 'EXTRACTION_FILTER_SAVED_LOCAL',
      status: autoCadSynced ? 'SUCCESS' : 'INFO',
      details: autoCadSynced
        ? `Filter applied in AutoCAD (prefixes=[${nextFilter.layerPrefixes.join(', ')}], strict=${nextFilter.strictLayerPrefixFilter}, writeUuids=${nextFilter.writeMissingUuidsToDictionary}).`
        : `Filter saved on disk (prefixes=[${nextFilter.layerPrefixes.join(', ')}]); will apply on next AutoCAD connection.`,
    });

    if (updatedPlan) {
      broadcast('plan:updated', { plan: updatedPlan, log });
    }

    res.json({
      filter: nextFilter,
      autoCadSynced,
      autoCadMessage: autoCadSynced ? 'Filter applied and plan re-extracted from AutoCAD.' : bridge.error,
      plan: updatedPlan,
      log,
    });
  }));

  // Plan Version History & Snapshot Comparison Endpoints (capped at 20 per document)
  const MAX_SNAPSHOTS_PER_DOC = 20;

  function computeSnapshotMetrics(plan: PlanDocument) {
    const totalArea = plan.zones.reduce((sum, z) => sum + (Number.isFinite(z.area) ? z.area : 0), 0);
    const weightedProgress =
      totalArea > 0
        ? plan.zones.reduce((sum, z) => sum + (z.area || 0) * (z.metadata.progress || 0), 0) / totalArea
        : plan.zones.length > 0
          ? plan.zones.reduce((sum, z) => sum + (z.metadata.progress || 0), 0) / plan.zones.length
          : 0;
    const completedCount = plan.zones.filter(
      (z) => z.metadata.status === 'COMPLETED' || z.metadata.status === 'HANDED_OVER' || z.metadata.progress >= 100
    ).length;
    return {
      zoneCount: plan.zones.length,
      totalArea: Number(totalArea.toFixed(2)),
      weightedProgress: Number(weightedProgress.toFixed(1)),
      completedCount,
    };
  }

  app.get('/api/snapshots', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const rawDocId = typeof req.query.documentId === 'string' ? req.query.documentId.trim() : '';
    const docId = isSafeObjectKey(rawDocId) ? rawDocId : getActivePlan().document.id;
    const list =
      state.snapshots && isSafeObjectKey(docId) && hasOwn(state.snapshots, docId)
        ? state.snapshots[docId] ?? []
        : [];
    res.json(list.map(({ plan: _omit, ...summary }) => summary));
  });

  app.get('/api/snapshots/:id', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const docId = getActivePlan().document.id;
    const list =
      state.snapshots && isSafeObjectKey(docId) && hasOwn(state.snapshots, docId)
        ? state.snapshots[docId] ?? []
        : [];
    const snap = list.find((s) => s.id === req.params.id);
    if (!snap) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }
    res.json(snap);
  });

  app.post('/api/snapshots', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const plan = getActivePlan();
    const { label, note } = isPlainObject(req.body) ? (req.body as { label?: unknown; note?: unknown }) : {};
    const cleanLabel =
      typeof label === 'string' && label.trim()
        ? label.trim().slice(0, 120)
        : `Rev ${plan.document.revision} — ${new Date().toLocaleDateString('fr-FR')}`;
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 400) : undefined;

    const metrics = computeSnapshotMetrics(plan);
    const snapshot = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      documentId: plan.document.id,
      label: cleanLabel,
      note: cleanNote,
      createdAt: new Date().toISOString(),
      documentRevision: plan.document.revision,
      ...metrics,
      plan: JSON.parse(JSON.stringify(plan)) as PlanDocument,
    };

    const snapshotsMap = state.snapshots ?? (Object.create(null) as NonNullable<typeof state.snapshots>);
    state.snapshots = snapshotsMap;
    const existingList = hasOwn(snapshotsMap, plan.document.id) ? snapshotsMap[plan.document.id] ?? [] : [];
    snapshotsMap[plan.document.id] = [snapshot, ...existingList].slice(0, MAX_SNAPSHOTS_PER_DOC);
    store.save();

    const log = appendLog({
      direction: 'System',
      action: 'SNAPSHOT_SAVED',
      status: 'INFO',
      details: `Saved plan snapshot "${cleanLabel}" (${metrics.zoneCount} zones, ${metrics.weightedProgress}%).`,
    });
    const { plan: _omit, ...summary } = snapshot;
    res.status(201).json({ snapshot: summary, log });
  });

  app.post('/api/snapshots/:id/restore', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const docId = getActivePlan().document.id;
    const list =
      state.snapshots && isSafeObjectKey(docId) && hasOwn(state.snapshots, docId)
        ? state.snapshots[docId] ?? []
        : [];
    const snap = list.find((s) => s.id === req.params.id);
    if (!snap) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    const restored = JSON.parse(JSON.stringify(snap.plan)) as PlanDocument;
    restored.document.revision = Math.max(restored.document.revision, getActivePlan().document.revision) + 1;
    state.documents[docId] = restored;
    store.save();

    const log = appendLog({
      direction: 'System',
      action: 'SNAPSHOT_RESTORED',
      status: 'SUCCESS',
      details: `Restored plan snapshot "${snap.label}" (now Rev ${restored.document.revision}).`,
    });
    broadcast('plan:updated', { plan: restored, log });
    res.json({ plan: restored, log });
  });

  app.delete('/api/snapshots/:id', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const docId = getActivePlan().document.id;
    const list =
      state.snapshots && isSafeObjectKey(docId) && hasOwn(state.snapshots, docId)
        ? state.snapshots[docId] ?? []
        : [];
    const next = list.filter((s) => s.id !== req.params.id);
    if (next.length === list.length) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }
    const snapshotsMap = state.snapshots ?? (Object.create(null) as NonNullable<typeof state.snapshots>);
    state.snapshots = snapshotsMap;
    snapshotsMap[docId] = next;
    store.save();
    res.json({ ok: true });
  });

  // Local Collaborative Workspace (free, offline-first dev alternative to cloud DB)
  function ensureLocalProfiles() {
    const state = store.getState();
    if (!state.teamProfiles || state.teamProfiles.length === 0) {
      state.teamProfiles = [
        {
          id: 'local-owner',
          name: 'Administrateur local',
          role: 'owner',
          createdAt: new Date().toISOString(),
        },
      ];
      state.activeProfileId = 'local-owner';
      store.save();
    }
    return state.teamProfiles;
  }

  app.get('/api/local-workspace/profiles', requireBearerAuth, (_req, res) => {
    const profiles = ensureLocalProfiles();
    res.json({
      profiles,
      activeProfileId: store.getState().activeProfileId ?? profiles[0].id,
      storageFile: '.kjl-data/workspace-store.json',
    });
  });

  app.post('/api/local-workspace/profiles', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const profiles = ensureLocalProfiles();
    const { name, role } = (req.body ?? {}) as { name?: string; role?: string };
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Le nom du profil est requis.' });
      return;
    }
    const cleanRole =
      role === 'editor' || role === 'viewer' || role === 'owner' ? role : 'editor';
    const profile = {
      id: `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      role: cleanRole as 'owner' | 'editor' | 'viewer',
      createdAt: new Date().toISOString(),
    };
    state.teamProfiles = [...profiles, profile];
    store.save();
    res.status(201).json({ profile, profiles: state.teamProfiles });
  });

  app.post('/api/local-workspace/profiles/select', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const profiles = ensureLocalProfiles();
    const { id } = (req.body ?? {}) as { id?: string };
    if (!id || !profiles.some((p) => p.id === id)) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    state.activeProfileId = id;
    store.save();
    res.json({ activeProfileId: id });
  });

  app.delete('/api/local-workspace/profiles/:id', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const profiles = ensureLocalProfiles();
    const target = profiles.find((p) => p.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Profil introuvable.' });
      return;
    }
    if (target.id === 'local-owner') {
      res.status(400).json({ error: 'Le profil administrateur principal ne peut pas être supprimé.' });
      return;
    }
    state.teamProfiles = profiles.filter((p) => p.id !== req.params.id);
    if (state.activeProfileId === req.params.id) {
      state.activeProfileId = 'local-owner';
    }
    store.save();
    res.json({ profiles: state.teamProfiles, activeProfileId: state.activeProfileId });
  });

  app.get('/api/local-workspace/export', requireBearerAuth, (_req, res) => {
    const state = store.getState();
    const activePlan = getActivePlan();
    const bundle = {
      format: 'KJL_LOCAL_WORKSPACE_V1',
      exportedAt: new Date().toISOString(),
      activePlan,
      snapshots: state.snapshots?.[activePlan.document.id] ?? [],
      extractionFilter: currentExtractionFilter,
      teamProfiles: ensureLocalProfiles(),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="kjl-workspace-${activePlan.document.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json"`
    );
    res.send(JSON.stringify(bundle, null, 2));
  });

  app.post('/api/local-workspace/import', sensitiveApiLimiter, requireBearerAuth, (req, res) => {
    const state = store.getState();
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Fichier de workspace local invalide (format attendu : KJL_LOCAL_WORKSPACE_V1).' });
      return;
    }
    const body = stripDangerousKeysDeep(req.body) as {
      format?: string;
      activePlan?: Partial<PlanDocument>;
      snapshots?: Array<Record<string, unknown>>;
      extractionFilter?: typeof currentExtractionFilter;
      teamProfiles?: Array<{ id: string; name: string; role: 'owner' | 'editor' | 'viewer'; createdAt: string }>;
    };
    if (body.format !== 'KJL_LOCAL_WORKSPACE_V1' || !body.activePlan || !Array.isArray(body.activePlan.zones)) {
      res.status(400).json({ error: 'Fichier de workspace local invalide (format attendu : KJL_LOCAL_WORKSPACE_V1).' });
      return;
    }

    const normalized = normalizeImportedPlan(body.activePlan, body.activePlan.document?.sourceType ?? 'IMPORTED_JSON');
    state.documents[normalized.document.id] = normalized;
    state.activeDocumentId = normalized.document.id;

    if (Array.isArray(body.snapshots)) {
      const snapshotsMap = state.snapshots ?? (Object.create(null) as NonNullable<typeof state.snapshots>);
      state.snapshots = snapshotsMap;
      snapshotsMap[normalized.document.id] = body.snapshots
        .filter((s) => isPlainObject(s) && typeof s.id === 'string' && isPlainObject(s.plan))
        .slice(0, MAX_SNAPSHOTS_PER_DOC) as unknown as typeof snapshotsMap[string];
    }
    if (body.extractionFilter && Array.isArray(body.extractionFilter.layerPrefixes)) {
      currentExtractionFilter = {
        layerPrefixes: body.extractionFilter.layerPrefixes
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0 && p.trim().length <= 64)
          .map((p) => p.trim())
          .slice(0, 20),
        strictLayerPrefixFilter: Boolean(body.extractionFilter.strictLayerPrefixFilter ?? true),
        includeLockedLayers: Boolean(body.extractionFilter.includeLockedLayers ?? true),
        includeFrozenLayers: Boolean(body.extractionFilter.includeFrozenLayers ?? false),
        includeHiddenLayers: Boolean(body.extractionFilter.includeHiddenLayers ?? false),
        includeXrefs: Boolean(body.extractionFilter.includeXrefs ?? false),
        writeMissingUuidsToDictionary: Boolean(body.extractionFilter.writeMissingUuidsToDictionary ?? false),
      };
      state.extractionFilter = currentExtractionFilter;
    }
    if (Array.isArray(body.teamProfiles) && body.teamProfiles.length > 0) {
      state.teamProfiles = body.teamProfiles
        .filter((p) => isPlainObject(p) && typeof p.id === 'string' && typeof p.name === 'string')
        .slice(0, 50)
        .map((p) => ({
          id: sanitizeString(p.id, `prof-${crypto.randomBytes(3).toString('hex')}`, 80),
          name: sanitizeString(p.name, 'Membre', 80),
          role: p.role === 'owner' || p.role === 'editor' || p.role === 'viewer' ? p.role : 'editor',
          createdAt: sanitizeString(p.createdAt, new Date().toISOString(), 64),
        }));
    }
    store.save();

    const log = appendLog({
      direction: 'System',
      action: 'LOCAL_WORKSPACE_IMPORTED',
      status: 'SUCCESS',
      details: `Imported local workspace bundle for ${normalized.document.name} (${normalized.zones.length} zones).`,
    });
    broadcast('plan:updated', { plan: normalized, log });
    res.json({ plan: normalized, log });
  });



  app.post('/api/zoom/:uuid', requireBearerAuth, asyncHandler(async (req, res) => {
    const zone = getActivePlan().zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }
    const bridge = await callLocalAutoCadBridge<{ ok?: boolean; confirmedByAutoCAD?: boolean }>(
      'POST',
      `/api/zoom/${encodeURIComponent(zone.uuid)}`,
      undefined,
      6000
    );
    const confirmed = bridge.reachable && bridge.status === 200 && Boolean(bridge.data?.confirmedByAutoCAD);

    const log = appendLog({
      direction: 'React → AutoCAD',
      action: confirmed ? 'SHOWZONE_CONFIRMED' : 'SHOWZONE_UNAVAILABLE',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: confirmed ? 'SUCCESS' : 'REJECTED',
      details: confirmed
        ? `AutoCAD confirmed SHOWZONE focus on Handle ${zone.handle} (${zone.code}).`
        : `SHOWZONE could not reach AutoCAD for Handle ${zone.handle}: ${bridge.error || 'entity not found'}.`,
    });
    broadcast('cad:command', {
      command: 'SHOWZONE',
      uuid: zone.uuid,
      handle: zone.handle,
      confirmedByAutoCAD: confirmed,
      log,
    });

    if (!confirmed) {
      res.status(bridge.reachable ? bridge.status || 404 : 503).json({
        ok: false,
        confirmedByAutoCAD: false,
        uuid: zone.uuid,
        handle: zone.handle,
        error: bridge.error || `Zone ${zone.code} introuvable dans le DWG actif AutoCAD.`,
        log,
      });
      return;
    }
    res.json({ ok: true, confirmedByAutoCAD: true, uuid: zone.uuid, handle: zone.handle, log });
  }));

  app.post('/api/select/:uuid', requireBearerAuth, asyncHandler(async (req, res) => {
    const zone = getActivePlan().zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }
    const bridge = await callLocalAutoCadBridge<{ ok?: boolean; confirmedByAutoCAD?: boolean }>(
      'POST',
      `/api/select/${encodeURIComponent(zone.uuid)}`,
      undefined,
      6000
    );
    const confirmed = bridge.reachable && bridge.status === 200 && Boolean(bridge.data?.confirmedByAutoCAD);

    const log = appendLog({
      direction: 'React → AutoCAD',
      action: confirmed ? 'SELECTZONE_CONFIRMED' : 'SELECTZONE_UNAVAILABLE',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: confirmed ? 'SUCCESS' : 'REJECTED',
      details: confirmed
        ? `AutoCAD confirmed SELECTZONE on Handle ${zone.handle} (${zone.code}).`
        : `SELECTZONE could not reach AutoCAD for Handle ${zone.handle}: ${bridge.error || 'entity not found'}.`,
    });
    broadcast('cad:command', {
      command: 'SELECTZONE',
      uuid: zone.uuid,
      handle: zone.handle,
      confirmedByAutoCAD: confirmed,
      log,
    });

    if (!confirmed) {
      res.status(bridge.reachable ? bridge.status || 404 : 503).json({
        ok: false,
        confirmedByAutoCAD: false,
        uuid: zone.uuid,
        handle: zone.handle,
        error: bridge.error || `Zone ${zone.code} introuvable dans le DWG actif AutoCAD.`,
        log,
      });
      return;
    }
    res.json({ ok: true, confirmedByAutoCAD: true, uuid: zone.uuid, handle: zone.handle, log });
  }));

  app.patch('/api/zones/:uuid/metadata', requireBearerAuth, asyncHandler(async (req, res) => {
    const state = store.getState();
    const plan = getActivePlan();
    const zone = plan.zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found in active drawing.' });
      return;
    }

    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const { metadata, expectedRevision, forceOverwrite, appOnly } = req.body as {
      metadata?: unknown;
      expectedRevision?: number;
      forceOverwrite?: boolean;
      appOnly?: boolean;
    };

    if (!isPlainObject(metadata)) {
      res.status(400).json({ error: 'Invalid metadata payload.' });
      return;
    }

    const rawProgress = metadata.progress !== undefined ? Number(metadata.progress) : zone.metadata.progress;
    if (metadata.progress !== undefined && (typeof metadata.progress === 'boolean' || !Number.isFinite(rawProgress))) {
      res.status(400).json({ error: 'Progress must be a finite numeric percentage (0-100).' });
      return;
    }
    const nextProgress = Math.min(100, Math.max(0, rawProgress));

    if (metadata.status !== undefined && typeof metadata.status !== 'string') {
      res.status(400).json({ error: 'Status must be a string.' });
      return;
    }
    const nextStatus = (typeof metadata.status === 'string' ? metadata.status : zone.metadata.status).trim().slice(0, 80);
    if (!nextStatus) {
      res.status(400).json({ error: 'Status cannot be empty.' });
      return;
    }

    const candidateMeta: ZoneMetadata = {
      ...zone.metadata,
      code:
        typeof metadata.code === 'string' && metadata.code.trim()
          ? metadata.code.trim().slice(0, 120)
          : zone.metadata.code,
      name:
        typeof metadata.name === 'string' && metadata.name.trim()
          ? metadata.name.trim().slice(0, 200)
          : zone.metadata.name,
      lot: typeof metadata.lot === 'string' ? metadata.lot.trim().slice(0, 120) : zone.metadata.lot,
      lotId: typeof metadata.lotId === 'string' ? metadata.lotId.slice(0, 80) : zone.metadata.lotId,
      contractor:
        typeof metadata.contractor === 'string' ? metadata.contractor.trim().slice(0, 160) : zone.metadata.contractor,
      responsible:
        typeof metadata.responsible === 'string' ? metadata.responsible.trim().slice(0, 160) : zone.metadata.responsible,
      startDate: typeof metadata.startDate === 'string' ? metadata.startDate.slice(0, 40) : zone.metadata.startDate,
      endDate: typeof metadata.endDate === 'string' ? metadata.endDate.slice(0, 40) : zone.metadata.endDate,
      actualEndDate:
        typeof metadata.actualEndDate === 'string' ? metadata.actualEndDate.slice(0, 40) : zone.metadata.actualEndDate,
      observations:
        typeof metadata.observations === 'string' ? metadata.observations.slice(0, 2000) : zone.metadata.observations,
      status: nextStatus,
      progress: nextProgress,
      customColor:
        typeof metadata.customColor === 'string' ? metadata.customColor.slice(0, 32) : zone.metadata.customColor,
      uuid: zone.uuid,
    };

    // Path A: App-DB-only tracking save (explicitly allowed even in READ_ONLY mode)
    if (appOnly) {
      if (
        typeof expectedRevision === 'number' &&
        !forceOverwrite &&
        zone.revision !== expectedRevision
      ) {
        const log = appendLog({
          direction: 'Conflict',
          action: 'REVISION_CONFLICT',
          entityHandle: zone.handle,
          zoneCode: zone.code,
          status: 'CONFLICT',
          details: `App DB conflict on ${zone.code} (${zone.handle}): expected rev ${expectedRevision}, store holds rev ${zone.revision}.`,
        });
        res.status(409).json({
          error: `Revision conflict: expected rev ${expectedRevision}, App DB has rev ${zone.revision}.`,
          serverRevision: zone.revision,
          serverMetadata: zone.metadata,
          confirmedByAutoCAD: false,
          log,
        });
        return;
      }

      pushZoneHistory(zone, 'progress', `${zone.metadata.progress}%`, `${nextProgress}%`, 'Dashboard');
      pushZoneHistory(zone, 'status', zone.metadata.status, nextStatus, 'Dashboard');
      if (typeof metadata.lot === 'string' && metadata.lot !== zone.metadata.lot) {
        pushZoneHistory(zone, 'lot', zone.metadata.lot, metadata.lot, 'Dashboard');
      }

      zone.metadata = candidateMeta;
      zone.code = candidateMeta.code;
      zone.name = candidateMeta.name;
      zone.revision += 1;
      zone.updatedAt = new Date().toISOString();
      zone.updatedBy = 'Dashboard';
      zone.syncState = 'APP_ONLY';
      zone.fingerprint = computeFingerprint({ rawGeometry: zone.rawGeometry, metadata: candidateMeta });
      plan.document.revision += 1;
      refreshAnomalies(plan);

      const log = appendLog({
        direction: 'System',
        action: 'APP_TRACKING_SAVED',
        entityHandle: zone.handle,
        zoneCode: zone.code,
        status: 'SUCCESS',
        details: `Saved ${zone.code} (${zone.handle}) to App DB only -> ${candidateMeta.status} (${candidateMeta.progress}%) [Rev ${zone.revision}].`,
      });

      broadcast('zone:updated', { zone, documentRevision: plan.document.revision, confirmedByAutoCAD: false, log });
      res.json({
        zone,
        documentRevision: plan.document.revision,
        confirmedByAutoCAD: false,
        syncState: 'APP_ONLY',
        log,
      });
      return;
    }

    // Path B: REAL React → AutoCAD Extension Dictionary write
    if (state.safetyMode === 'READ_ONLY') {
      const log = appendLog({
        direction: 'React → AutoCAD',
        action: 'WRITE_BLOCKED_READ_ONLY',
        status: 'REJECTED',
        details: `DWG write blocked for ${zone.code}: bridge is in READ_ONLY mode.`,
      });
      res.status(403).json({
        error: 'Bridge is in READ_ONLY mode. Switch to CONTROLLED_SYNC to write to AutoCAD, or save to App DB only.',
        confirmedByAutoCAD: false,
        log,
      });
      return;
    }

    const bridge = await callLocalAutoCadBridge<{
      confirmedByAutoCAD?: boolean;
      documentRevision?: number;
      fingerprint?: string;
      serverRevision?: number;
      serverMetadata?: ZoneMetadata;
      zone?: Partial<PlanDocument['zones'][number]>;
      error?: string;
      message?: string;
    }>(
      'PATCH',
      `/api/zones/${encodeURIComponent(zone.uuid)}/metadata`,
      {
        metadata: candidateMeta,
        expectedRevision: typeof expectedRevision === 'number' ? expectedRevision : zone.revision,
        forceOverwrite: Boolean(forceOverwrite),
      },
      15000
    );

    if (!bridge.reachable) {
      const log = appendLog({
        direction: 'React → AutoCAD',
        action: 'AUTOCAD_BRIDGE_UNREACHABLE',
        entityHandle: zone.handle,
        zoneCode: zone.code,
        status: 'REJECTED',
        details: `Cannot write ${zone.code} to AutoCAD DWG: ${bridge.error}`,
      });
      res.status(503).json({
        error: `${bridge.error} Utilisez "Enregistrer (App DB)" pour conserver localement sans écrire dans le DWG.`,
        confirmedByAutoCAD: false,
        log,
      });
      return;
    }

    if (bridge.status === 409) {
      const log = appendLog({
        direction: 'Conflict',
        action: 'REVISION_CONFLICT',
        entityHandle: zone.handle,
        zoneCode: zone.code,
        status: 'CONFLICT',
        details: `AutoCAD 409 conflict on ${zone.code} (${zone.handle}): expected rev ${expectedRevision}, AutoCAD XRecord holds rev ${bridge.data?.serverRevision ?? '?'}.`,
      });
      res.status(409).json({
        error: bridge.data?.error || bridge.error || 'AutoCAD revision conflict detected.',
        serverRevision: bridge.data?.serverRevision ?? zone.revision,
        serverMetadata: bridge.data?.serverMetadata ?? zone.metadata,
        confirmedByAutoCAD: false,
        log,
      });
      return;
    }

    if (bridge.status !== 200 || !bridge.data?.confirmedByAutoCAD) {
      const log = appendLog({
        direction: 'React → AutoCAD',
        action: 'AUTOCAD_WRITE_REJECTED',
        entityHandle: zone.handle,
        zoneCode: zone.code,
        status: 'REJECTED',
        details: `AutoCAD rejected write for ${zone.code} (${bridge.status}): ${bridge.error}`,
      });
      res.status(bridge.status || 502).json({
        error: bridge.error || 'AutoCAD did not confirm the XRecord commit.',
        confirmedByAutoCAD: false,
        log,
      });
      return;
    }

    // Confirmed by AutoCAD transaction commit (tr.Commit())
    const committedZone = bridge.data.zone;
    const nextRev = committedZone?.revision ?? zone.revision + 1;
    const nextDocRev = bridge.data.documentRevision ?? plan.document.revision + 1;

    pushZoneHistory(zone, 'progress', `${zone.metadata.progress}%`, `${nextProgress}%`, 'Dashboard');
    pushZoneHistory(zone, 'status', zone.metadata.status, nextStatus, 'Dashboard');
    if (typeof metadata.lot === 'string' && metadata.lot !== zone.metadata.lot) {
      pushZoneHistory(zone, 'lot', zone.metadata.lot, metadata.lot, 'Dashboard');
    }

    zone.metadata = {
      ...candidateMeta,
      ...(committedZone?.metadata ?? {}),
    };
    zone.code = zone.metadata.code;
    zone.name = zone.metadata.name;
    zone.revision = nextRev;
    zone.fingerprint =
      committedZone?.fingerprint ||
      bridge.data.fingerprint ||
      computeFingerprint({ rawGeometry: zone.rawGeometry, metadata: zone.metadata });
    zone.updatedAt = committedZone?.updatedAt || new Date().toISOString();
    zone.updatedBy = 'Dashboard';
    zone.syncState = 'SYNCED';
    plan.document.revision = nextDocRev;
    refreshAnomalies(plan);

    const log = appendLog({
      direction: 'React → AutoCAD',
      action: 'AUTOCAD_METADATA_CONFIRMED',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `Confirmed & committed in AutoCAD XRecord: ${zone.code} (${zone.handle}) -> ${zone.metadata.status} (${zone.metadata.progress}%) [Rev ${zone.revision}].`,
    });

    broadcast('zone:updated', { zone, documentRevision: nextDocRev, confirmedByAutoCAD: true, log });
    res.json({
      zone,
      documentRevision: nextDocRev,
      confirmedByAutoCAD: true,
      syncState: 'SYNCED',
      log,
    });
  }));

  // Explicitly marked DEMO / SIMULATION endpoint — blocked on live AutoCAD drawings
  app.post('/api/cad-event/modify', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
    if (plan.document.sourceType === 'LIVE_AUTOCAD') {
      res.status(403).json({
        error: 'Simulation désactivée sur un plan AutoCAD réel (LIVE_AUTOCAD). Modifiez directement l’entité dans AutoCAD.',
        simulated: true,
      });
      return;
    }

    const { uuid, progressDelta, status, observationNote } = req.body as {
      uuid?: string;
      progressDelta?: number;
      status?: ZoneStatus;
      observationNote?: string;
    };
    const zone = plan.zones.find((z) => z.uuid === uuid) ?? plan.zones[0];
    if (!zone) {
      res.status(404).json({ error: 'No zones available.' });
      return;
    }

    const nextProgress = Math.min(
      100,
      Math.max(0, zone.metadata.progress + (typeof progressDelta === 'number' ? progressDelta : 10))
    );
    const nextStatus = status || (nextProgress === 100 ? 'COMPLETED' : 'IN_PROGRESS');

    pushZoneHistory(zone, 'progress', `${zone.metadata.progress}%`, `${nextProgress}%`, 'AutoCAD', '[DÉMO] Simulation');
    pushZoneHistory(zone, 'status', zone.metadata.status, nextStatus, 'AutoCAD', '[DÉMO] Simulation');

    zone.metadata = {
      ...zone.metadata,
      progress: nextProgress,
      status: nextStatus,
      observations:
        observationNote ??
        `[DÉMO] Simulated external CAD update at ${new Date().toLocaleTimeString()}.`,
    };
    zone.revision += 1;
    zone.updatedAt = new Date().toISOString();
    zone.updatedBy = 'AutoCAD';
    zone.syncState = 'DEMO';
    zone.fingerprint = computeFingerprint({ rawGeometry: zone.rawGeometry, metadata: zone.metadata });
    plan.document.revision += 1;

    const log = appendLog({
      direction: 'System',
      action: 'DEMO_SIMULATED_CAD_EVENT',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'INFO',
      details: `[DÉMO] Simulated CAD push on ${zone.code} (${zone.handle}) -> Rev ${zone.revision} (${nextStatus}, ${nextProgress}%).`,
    });

    broadcast('zone:updated', { zone, documentRevision: plan.document.revision, simulated: true, log });
    res.json({ zone, documentRevision: plan.document.revision, simulated: true, log });
  });

  app.get('/api/diagnostics', requireBearerAuth, (_req, res) => {
    res.json(getActivePlan().diagnostics);
  });

  app.get('/api/sync-log', requireBearerAuth, (_req, res) => {
    res.json(store.getState().syncLogs);
  });

  app.get('/api/schema/ir', requireBearerAuth, (_req, res) => {
    const schemaPath = path.resolve(__dirname, 'autocad-bridge', 'schema', 'kjl-cad-ir.schema.json');
    if (!fs.existsSync(schemaPath)) {
      res.status(404).json({ error: 'IR schema file not found.' });
      return;
    }
    res.type('application/schema+json').send(fs.readFileSync(schemaPath, 'utf-8'));
  });

  app.get('/api/bridge-source/selection-exporter', requireBearerAuth, (_req, res) => {
    const csPath = path.resolve(__dirname, 'autocad-bridge', 'src', 'SelectionExporter.cs');
    if (!fs.existsSync(csPath)) {
      res.status(404).json({ error: 'SelectionExporter.cs not found.' });
      return;
    }
    res.type('text/plain; charset=utf-8').send(fs.readFileSync(csPath, 'utf-8'));
  });

  // Deliverable E: Complete ZIP archive (allowlisted safe source files only)
  app.get('/api/bridge-package', sensitiveApiLimiter, requireBearerAuth, asyncHandler(async (req, res) => {
    if (!isLoopbackRemoteAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'The bridge package can only be downloaded from the local machine.' });
      return;
    }
    if (process.env.ALLOW_PACKAGE_EXPORT === 'false') {
      res.status(403).json({ error: 'Package export is disabled on this server.' });
      return;
    }
    const zip = new JSZip();

    const addConstrainedDir = (dirName: string) => {
      const root = path.resolve(__dirname, dirName);
      const prefix = root + path.sep;
      const walk = (dirPath: string, zipFolder: JSZip) => {
        if (!fs.existsSync(dirPath)) return;
        for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
          const lowerName = entry.name.toLowerCase();
          if (entry.isDirectory()) {
            if (PACKAGE_EXCLUDED_DIRS.has(lowerName)) continue;
            const full = path.resolve(dirPath, entry.name);
            if (!full.startsWith(prefix) && full !== root) continue;
            walk(full, zipFolder.folder(entry.name)!);
            continue;
          }
          if (!entry.isFile()) continue;
          if (
            lowerName.startsWith('.env') ||
            PACKAGE_EXCLUDED_FILES.has(lowerName) ||
            lowerName.endsWith('.user') ||
            lowerName.endsWith('.key') ||
            lowerName.endsWith('.pem') ||
            lowerName.endsWith('.pfx') ||
            lowerName.endsWith('.log')
          ) {
            continue;
          }
          const ext = path.extname(lowerName);
          if (!PACKAGE_ALLOWED_EXTENSIONS.has(ext)) continue;
          const full = path.resolve(dirPath, entry.name);
          if (!full.startsWith(prefix)) continue;
          zipFolder.file(entry.name, fs.readFileSync(full));
        }
      };
      walk(root, zip.folder(dirName)!);
    };

    addConstrainedDir('autocad-bridge');
    addConstrainedDir('electron');

    const activePlan = getActivePlan();
    zip.file(
      `sample-plans/${activePlan.document.name.replace(/\.dwg$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_')}.kjl-plan.json`,
      JSON.stringify(activePlan, null, 2)
    );

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="KJL-AutoCAD-Plan-Intelligence-Package.zip"'
    );
    res.send(buffer);
  }));

  // Automatic Windows AutoCAD .bundle deployment & local session discovery
  function getWindowsBundleInfo() {
    const isWindows = process.platform === 'win32';
    const appData = process.env.APPDATA || '';
    const bundlePath = appData
      ? path.join(appData, 'Autodesk', 'ApplicationPlugins', 'KjlsmartplanBridge.bundle')
      : '';
    const manifestPath = bundlePath ? path.join(bundlePath, 'PackageContents.xml') : '';
    const contentsPath = bundlePath ? path.join(bundlePath, 'Contents') : '';
    const installed = Boolean(isWindows && manifestPath && fs.existsSync(manifestPath));
    let installedVersions: string[] = [];
    let autoStartEnabled = false;

    if (installed && fs.existsSync(contentsPath)) {
      installedVersions = fs
        .readdirSync(contentsPath, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      autoStartEnabled = installedVersions.some((v) =>
        fs.existsSync(path.join(contentsPath, v, 'autostart.flag'))
      );
    }

    const validatedSession = readLocalBridgeSession();
    // Never expose the raw AutoCAD Bridge bearer token to HTTP clients
    const activeSession: {
      url: string;
      hasToken: boolean;
      dwg?: string;
      pid?: number;
      updatedAt?: string;
      reachable?: boolean;
      error?: string;
    } | null = validatedSession
      ? {
          url: validatedSession.url,
          hasToken: Boolean(validatedSession.token),
          dwg: validatedSession.dwg,
          pid: validatedSession.pid,
          updatedAt: validatedSession.updatedAt,
        }
      : null;

    return {
      isWindows,
      installed,
      bundlePath,
      installedVersions,
      autoStartEnabled,
      activeSession,
    };
  }

  app.get('/api/bridge/deploy-status', requireBearerAuth, asyncHandler(async (_req, res) => {
    const info = getWindowsBundleInfo();
    if (info.activeSession) {
      const probe = await callLocalAutoCadBridge<{
        status?: string;
        activeDocument?: string | null;
      }>('GET', '/api/health', undefined, 1200);
      info.activeSession.reachable = probe.reachable && probe.status === 200;
      if (probe.data?.activeDocument && !info.activeSession.dwg) {
        info.activeSession.dwg = probe.data.activeDocument;
      }
      if (!info.activeSession.reachable) {
        info.activeSession.error =
          probe.error || 'La session AutoCAD détectée ne répond plus (bridge-session.json obsolète).';
      }
    }
    res.json(info);
  }));

  app.post('/api/bridge/deploy', sensitiveApiLimiter, requireBearerAuth, (req, res) => {
    if (process.platform !== 'win32') {
      res.status(400).json({
        error:
          'Le déploiement automatique AutoCAD (.bundle) nécessite Windows avec AutoCAD et .NET SDK installés en local (lancez npm run dev sur votre PC Windows).',
      });
      return;
    }

    const scriptPath = path.resolve(__dirname, 'autocad-bridge', 'deploy-bridge.ps1');
    if (!fs.existsSync(scriptPath)) {
      res.status(404).json({ error: 'deploy-bridge.ps1 not found.' });
      return;
    }

    const autoStart = Boolean((req.body as { autoStart?: boolean } | undefined)?.autoStart);
    const args = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      autoStart ? '-AutoStart' : '-NoAutoStart',
    ];

    execFile(
      'powershell.exe',
      args,
      { cwd: __dirname, timeout: 300000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join('\n').trim();
        const status = getWindowsBundleInfo();
        if (err) {
          res.status(500).json({ ok: false, error: err.message, output: output || err.message, ...status });
          return;
        }
      const log = appendLog({
        direction: 'System',
        action: 'BRIDGE_AUTO_DEPLOYED',
        status: 'SUCCESS',
        details: `Deployed AutoCAD .bundle for versions [${status.installedVersions.join(', ')}] (AutoStart=${autoStart}).`,
      });
      res.json({ ok: true, output, log, ...status });
    });
  });

  app.post('/api/bridge/uninstall', sensitiveApiLimiter, requireBearerAuth, (_req, res) => {
    if (process.platform !== 'win32') {
      res.status(400).json({ error: 'Windows local server required.' });
      return;
    }
    const scriptPath = path.resolve(__dirname, 'autocad-bridge', 'deploy-bridge.ps1');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Uninstall'],
      { cwd: __dirname, timeout: 30000 },
      (err, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join('\n').trim();
        const status = getWindowsBundleInfo();
        if (err) {
          res.status(500).json({ ok: false, error: err.message, output, ...status });
          return;
        }
        res.json({ ok: true, output, ...status });
      }
    );
  });

  function findInstalledAutoCadConsole(): { year: string; consoleExe: string; dllPath: string } | null {
    if (process.platform !== 'win32') return null;
    const programFiles = process.env.ProgramW6432 || process.env['ProgramFiles'] || 'C:\\Program Files';
    const appData = process.env.APPDATA || '';
    const years = ['2027', '2026', '2025', '2024', '2015'];

    for (const year of years) {
      const consoleExe = path.join(programFiles, 'Autodesk', `AutoCAD ${year}`, 'accoreconsole.exe');
      if (!fs.existsSync(consoleExe)) continue;

      const bundleDll = appData
        ? path.join(
            appData,
            'Autodesk',
            'ApplicationPlugins',
            'KjlsmartplanBridge.bundle',
            'Contents',
            year,
            'Kjlsmartplanbridge.dll'
          )
        : '';
      const distDll = path.join(__dirname, 'autocad-bridge', 'dist', `AutoCAD-${year}`, 'Kjlsmartplanbridge.dll');
      const dllPath = bundleDll && fs.existsSync(bundleDll)
        ? bundleDll
        : fs.existsSync(distDll)
          ? distDll
          : '';

      if (dllPath) {
        return { year, consoleExe, dllPath };
      }
    }
    return null;
  }

  // Direct read of the currently active DWG inside running AutoCAD via .bundle Bridge
  app.post('/api/cad/read-active-dwg', requireBearerAuth, asyncHandler(async (_req, res) => {
    if (process.platform !== 'win32') {
      res.status(400).json({
        error: 'La lecture directe AutoCAD nécessite Windows avec le serveur lancé en local (npm run dev).',
      });
      return;
    }

    const bridge = await callLocalAutoCadBridge<Partial<PlanDocument>>('GET', '/api/plan', undefined, 30000);
    if (!bridge.reachable) {
      res.status(bridge.session ? 502 : 404).json({
        error:
          bridge.error ||
          'Aucune session AutoCAD active détectée. Ouvrez AutoCAD avec un fichier .DWG (ou exécutez STARTDASHBOARD).',
      });
      return;
    }
    if (bridge.status !== 200 || !bridge.data) {
      res.status(502).json({ error: `AutoCAD Bridge error (${bridge.status}): ${bridge.error}` });
      return;
    }

    const plan = normalizeImportedPlan(bridge.data, 'LIVE_AUTOCAD');
    const state = store.getState();
    const existing = hasOwn(state.documents, plan.document.id) ? state.documents[plan.document.id] : undefined;
    const merged = mergeWithExistingAppState(plan, existing);
    state.documents[merged.document.id] = merged;
    state.activeDocumentId = merged.document.id;
    const log = appendLog({
      direction: 'AutoCAD → React',
      action: 'ACTIVE_DWG_EXTRACTED',
      status: 'SUCCESS',
      details: `Extracted active AutoCAD drawing ${merged.document.name} (${merged.zones.length} zones, ${merged.backgroundEntities.length} entities).`,
    });
    broadcast('plan:updated', { plan: merged, log });
    res.json({ plan: merged, log, dwg: bridge.session?.dwg || merged.document.name });
  }));

  // "Importer DWG via Bridge": ask the live AutoCAD Bridge to convert the active
  // DWG (or a chosen .dwg file on the Windows workstation) into a temporary DXF
  // via Database.DxfOut (POST /api/v1/document/open + /api/v1/document/export-dxf),
  // then return the DXF (base64) so the browser can feed it to dxfParser.ts —
  // preserving layers, texts, blocks, DWG handles and INSUNITS — and persist the
  // resulting plan through the regular /api/documents/import flow.
  app.post('/api/cad/import-dwg-via-bridge', sensitiveApiLimiter, requireBearerAuth, asyncHandler(async (req, res) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid DWG-via-Bridge import payload.' });
      return;
    }
    const { source: rawSource, sourcePath: rawSourcePath, openInAutoCad, readOnly } = req.body as {
      source?: unknown;
      sourcePath?: unknown;
      openInAutoCad?: unknown;
      readOnly?: unknown;
    };

    if (openInAutoCad !== undefined && typeof openInAutoCad !== 'boolean') {
      res.status(400).json({ error: 'openInAutoCad must be a boolean.' });
      return;
    }
    if (readOnly !== undefined && typeof readOnly !== 'boolean') {
      res.status(400).json({ error: 'readOnly must be a boolean.' });
      return;
    }

    const source =
      rawSource === 'path' || (rawSource === undefined && typeof rawSourcePath === 'string' && rawSourcePath.trim())
        ? 'path'
        : rawSource === undefined || rawSource === 'active'
          ? 'active'
          : null;
    if (!source) {
      res.status(400).json({ error: 'source doit valoir "active" (DWG ouvert dans AutoCAD) ou "path" (fichier .dwg choisi).' });
      return;
    }

    let confinedDwgPath: string | undefined;
    if (source === 'path') {
      const checked = validateWindowsDwgPath(rawSourcePath);
      if (!checked.ok || !checked.resolvedPath) {
        res.status(400).json({ error: checked.error || 'Chemin DWG invalide.' });
        return;
      }
      confinedDwgPath = checked.resolvedPath;
    }

    if (process.platform !== 'win32') {
      res.status(400).json({
        error:
          'L’import DWG via Bridge nécessite Windows avec AutoCAD et le serveur lancé en local (npm run dev). Sans AutoCAD Windows, importez un fichier .DXF ou .JSON depuis l’onglet Bridge.',
      });
      return;
    }

    const bridgeFailure = (status: number, error?: string) =>
      res.status(502).json({
        error:
          status === 404
            ? `${error ? `${error} ` : ''}${BRIDGE_DEPLOY_HINT}`
            : error || `AutoCAD Bridge error (HTTP ${status}).`,
      });

    // Optional step: open (or activate) the chosen DWG inside AutoCAD first.
    // Omitted by default: the file is read through a SideDatabase, leaving the
    // user's current AutoCAD session untouched.
    if (source === 'path' && openInAutoCad && confinedDwgPath) {
      const opened = await callLocalAutoCadBridge(
        'POST',
        '/api/v1/document/open',
        { path: confinedDwgPath, readOnly: readOnly ?? true },
        60_000
      );
      if (!opened.reachable) {
        res.status(opened.session ? 502 : 404).json({
          error:
            opened.error ||
            'Aucune session AutoCAD active détectée. Ouvrez AutoCAD (STARTDASHBOARD) ou démarrez le Bridge.',
        });
        return;
      }
      if (opened.status !== 200) {
        bridgeFailure(opened.status, opened.error);
        return;
      }
    }

    const exported = await callLocalAutoCadBridge<{
      ok?: boolean;
      exported?: boolean;
      dxfBase64?: string;
      fileName?: string;
      activeDocument?: string | null;
      path?: string;
    }>(
      'POST',
      '/api/v1/document/export-dxf',
      { source, sourcePath: confinedDwgPath, returnContent: true },
      120_000
    );
    if (!exported.reachable) {
      res.status(exported.session ? 502 : 404).json({
        error:
          exported.error ||
          'Aucune session AutoCAD active détectée. Ouvrez AutoCAD avec un fichier .DWG (ou exécutez STARTDASHBOARD).',
      });
      return;
    }
    if (exported.status !== 200 || !exported.data?.dxfBase64) {
      bridgeFailure(exported.status, exported.error);
      return;
    }

    const dxfBase64 = exported.data.dxfBase64;
    if (typeof dxfBase64 !== 'string' || !dxfBase64) {
      res.status(502).json({ error: 'Le Bridge AutoCAD a renvoyé un DXF vide.' });
      return;
    }
    const dxfBuffer = Buffer.from(dxfBase64, 'base64');
    if (dxfBuffer.length === 0) {
      res.status(502).json({ error: 'Le Bridge AutoCAD a renvoyé un DXF vide.' });
      return;
    }
    if (dxfBuffer.length > MAX_DXF_VIA_BRIDGE_BYTES) {
      res.status(413).json({
        error:
          `DXF exporté trop volumineux (${Math.round(dxfBuffer.length / (1024 * 1024))} Mo, maximum ${MAX_DXF_VIA_BRIDGE_BYTES / (1024 * 1024)} Mo). ` +
          'Utilisez un plan plus léger ou exportez le DXF depuis AutoCAD puis importez le .DXF.',
      });
      return;
    }
    if (!dxfBuffer.includes(Buffer.from('ENTITIES', 'ascii'))) {
      res.status(502).json({
        error: 'Le contenu renvoyé par le Bridge ne ressemble pas à un DXF ASCII (section ENTITIES introuvable). Vérifiez que le DWG contient bien des entités.',
      });
      return;
    }

    const activeDocument = exported.data.activeDocument ?? null;
    const fileName =
      source === 'path' && confinedDwgPath
        ? path.win32.basename(confinedDwgPath)
        : exported.data.fileName ||
          (activeDocument ? path.win32.basename(activeDocument) : '') ||
          'plan-actif.dwg';

    appendLog({
      direction: 'AutoCAD → React',
      action: 'DWG_DXF_EXPORTED_VIA_BRIDGE',
      status: 'SUCCESS',
      details: `Exported DXF via AutoCAD Bridge (Database.DxfOut) from "${fileName}" (${dxfBuffer.length} bytes) for client-side dxfParser import.`,
    });

    res.json({ dxfBase64, fileName, source, activeDocument, dxfBytes: dxfBuffer.length });
  }));

  // Native .DWG file import via AutoCAD .bundle Bridge (POST /api/dwg/read) or headless accoreconsole.exe
  app.post('/api/cad/import-dwg', sensitiveApiLimiter, requireBearerAuth, asyncHandler(async (req, res) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Invalid DWG import payload.' });
      return;
    }
    const { fileName, base64, filePath } = req.body as {
      fileName?: unknown;
      base64?: unknown;
      filePath?: unknown;
    };

    if (fileName !== undefined && typeof fileName !== 'string') {
      res.status(400).json({ error: 'fileName must be a string.' });
      return;
    }
    if (base64 !== undefined && typeof base64 !== 'string') {
      res.status(400).json({ error: 'base64 content must be a string.' });
      return;
    }
    if (filePath !== undefined && typeof filePath !== 'string') {
      res.status(400).json({ error: 'filePath must be a string.' });
      return;
    }

    if (!fileName && !filePath) {
      res.status(400).json({ error: 'fileName or filePath is required.' });
      return;
    }
    if (!base64 && !filePath) {
      res.status(400).json({ error: 'base64 DWG content or filePath is required.' });
      return;
    }

    let confinedFilePath: string | undefined;
    if (filePath) {
      if (!fs.existsSync(DWG_IMPORT_DIR)) {
        fs.mkdirSync(DWG_IMPORT_DIR, { recursive: true, mode: 0o700 });
      }
      const checked = resolveConfinedFilePath(ALLOWED_DWG_IMPORT_DIRS, filePath, ['.dwg']);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }
      confinedFilePath = checked.resolvedPath;
    }

    let decodedDwgBuffer: Buffer | undefined;
    if (base64) {
      decodedDwgBuffer = Buffer.from(base64, 'base64');
      if (decodedDwgBuffer.length === 0 || decodedDwgBuffer.length > MAX_DWG_BYTES) {
        res.status(400).json({ error: 'Invalid or oversized DWG payload (max 20 MB).' });
        return;
      }
    }

    if (process.platform !== 'win32') {
      res.status(400).json({
        error:
          'Le décodage binaire natif des fichiers .DWG nécessite Windows avec AutoCAD et la DLL .bundle déployée (ou utilisez un export .DXF / .JSON).',
      });
      return;
    }

    const rawName = path.basename(fileName || confinedFilePath || 'imported.dwg');
    const safeFileName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'imported.dwg';

    // Strategy 1: Live running AutoCAD Bridge (.bundle DLL -> POST /api/dwg/read)
    const liveRead = await callLocalAutoCadBridge<Partial<PlanDocument>>(
      'POST',
      '/api/dwg/read',
      { fileName: safeFileName, base64, filePath: confinedFilePath },
      45000
    );
    if (liveRead.reachable && liveRead.status === 200 && liveRead.data) {
      const plan = normalizeImportedPlan(liveRead.data, 'IMPORTED_DWG');
      const state = store.getState();
      state.documents[plan.document.id] = plan;
      state.activeDocumentId = plan.document.id;
      const log = appendLog({
        direction: 'AutoCAD → React',
        action: 'DWG_IMPORTED_VIA_BRIDGE',
        status: 'SUCCESS',
        details: `Imported .DWG "${plan.document.name}" via AutoCAD Bridge DLL (${plan.zones.length} zones, ${plan.backgroundEntities.length} entities).`,
      });
      broadcast('plan:updated', { plan, log });
      res.json({ plan, log, engine: 'AutoCAD Live Bridge (.bundle)' });
      return;
    }

    // Strategy 2: Headless Autodesk Core Console (accoreconsole.exe) + deployed .bundle DLL
    const coreMatch = findInstalledAutoCadConsole();
    if (!coreMatch) {
      res.status(400).json({
        error:
          'Aucun Bridge AutoCAD actif ni DLL .bundle compilée pour accoreconsole.exe détectés. Fermez AutoCAD puis exécutez "npm run bridge:deploy" afin d’activer la lecture native .DWG.',
      });
      return;
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjl-dwg-'));
    try {
      const targetDwgPath =
        confinedFilePath && !decodedDwgBuffer
          ? confinedFilePath
          : path.join(tempDir, safeFileName.toLowerCase().endsWith('.dwg') ? safeFileName : `${safeFileName}.dwg`);

      if (decodedDwgBuffer) {
        fs.writeFileSync(targetDwgPath, decodedDwgBuffer, { mode: 0o600 });
      }

      const outJsonPath = path.join(tempDir, 'extracted-plan.json');
      const scriptPath = path.join(tempDir, 'extract.scr');

      const scrContent = [
        '._FILEDIA',
        '0',
        '._CMDDIA',
        '0',
        '._NETLOAD',
        `"${coreMatch.dllPath}"`,
        'EXPORTPLANJSONTO',
        `"${outJsonPath}"`,
        '._QUIT',
        '',
      ].join('\r\n');
      fs.writeFileSync(scriptPath, scrContent, 'utf-8');

      await new Promise<void>((resolve, reject) => {
        execFile(
          coreMatch.consoleExe,
          ['/i', targetDwgPath, '/s', scriptPath],
          { cwd: tempDir, timeout: 90000, windowsHide: true },
          (err, stdout, stderr) => {
            if (fs.existsSync(outJsonPath)) {
              resolve();
              return;
            }
            const tail = [stdout, stderr].filter(Boolean).join('\n').slice(-1200);
            reject(
              new Error(
                `AutoCAD Core Console (${coreMatch.year}) n'a pas pu extraire le DWG.${
                  err ? ` (${err.message})` : ''
                } Si vous venez de mettre à jour l'application, fermez AutoCAD et lancez "npm run bridge:deploy" pour mettre à jour la DLL.\n${tail}`
              )
            );
          }
        );
      });

      const rawJsonText = fs.readFileSync(outJsonPath, 'utf-8').replace(/^\uFEFF/, '').trim();
      const rawPlan = JSON.parse(rawJsonText) as Partial<PlanDocument>;
      if (rawPlan.document) {
        rawPlan.document.name = safeFileName;
        rawPlan.document.sourceType = 'IMPORTED_DWG';
      }
      const plan = normalizeImportedPlan(rawPlan, 'IMPORTED_DWG');
      const state = store.getState();
      state.documents[plan.document.id] = plan;
      state.activeDocumentId = plan.document.id;
      const log = appendLog({
        direction: 'AutoCAD → React',
        action: 'DWG_IMPORTED_VIA_CORECONSOLE',
        status: 'SUCCESS',
        details: `Imported .DWG "${plan.document.name}" via AutoCAD ${coreMatch.year} Core Console (${plan.zones.length} zones, ${plan.backgroundEntities.length} entities).`,
      });
      broadcast('plan:updated', { plan, log });
      res.json({ plan, log, engine: `AutoCAD ${coreMatch.year} Core Console (.bundle DLL)` });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    }
  }));

  // Global API error handler — prevents malformed JSON or async rejections from crashing the server
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { status?: number; statusCode?: number; type?: string; message?: string };
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Requête JSON malformée.' });
      return;
    }
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Charge utile trop volumineuse.' });
      return;
    }
    console.error('[API Error]', e?.message || err);
    const status = typeof e?.status === 'number' && e.status >= 400 && e.status < 600 ? e.status : 500;
    res.status(status).json({
      error: status >= 500 ? 'Erreur interne du serveur.' : e?.message || 'Requête invalide.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Only relax Vite's dev-host check when HOST is explicitly bound
        // (cloud/preview deployments); local Windows runs stay loopback-only
        // and Express still enforces its own origin policy above.
        allowedHosts: process.env.HOST ? true : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const preferredPort = Number(process.env.PORT) || 3000;
  // Bind to loopback by default on desktop/local runs.
  // Cloud containers may explicitly set HOST=0.0.0.0 or KJL_ALLOW_REMOTE=1.
  const host =
    process.env.HOST ||
    (process.env.KJL_LOCAL_ONLY === '1' || process.platform === 'win32'
      ? '127.0.0.1'
      : process.env.KJL_ALLOW_REMOTE === '1' || Boolean(process.env.K_SERVICE)
        ? '0.0.0.0'
        : '127.0.0.1');

  const listenOnPort = (port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('error', onError);
        reject(err);
      };
      server.once('error', onError);
      server.listen(port, host, () => {
        server.off('error', onError);
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve(boundPort);
      });
    });

  let actualPort = preferredPort;
  const allowDynamicFallback = !process.env.PORT || process.platform === 'win32';
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = preferredPort + attempt;
    try {
      actualPort = await listenOnPort(candidate);
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (allowDynamicFallback && (code === 'EADDRINUSE' || code === 'EACCES') && attempt < 19) {
        continue;
      }
      if (allowDynamicFallback && attempt === 19) {
        actualPort = await listenOnPort(0);
        break;
      }
      throw err;
    }
  }

  console.log(`KJL AutoCAD Plan Intelligence server ready:`);
  console.log(`  Local:    http://localhost:${actualPort}`);
  console.log(`  Loopback: http://127.0.0.1:${actualPort}`);
}

startServer();
