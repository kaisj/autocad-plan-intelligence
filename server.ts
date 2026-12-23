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

const SESSION_TOKEN = crypto.randomBytes(24).toString('hex');
const store = new WorkspaceDiskStore(__dirname);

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
  const plan = state.documents[state.activeDocumentId];
  if (!plan) {
    const first = Object.values(state.documents)[0];
    if (!first) throw new Error('No active drawing loaded.');
    state.activeDocumentId = first.document.id;
    return first;
  }
  return plan;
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
  raw: Partial<PlanDocument>,
  fallbackSourceType?: PlanDocument['document']['sourceType']
): PlanDocument {
  const docId = raw.document?.id?.trim() || `doc-${crypto.randomUUID()}`;
  const docName = raw.document?.name?.trim() || raw.projectName?.trim() || 'imported-plan.dwg';
  const units = raw.document?.units || 'Meters';
  const existingLots: LotEntity[] = Array.isArray(raw.lots) ? raw.lots.map((l) => ({ ...l })) : [];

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

  const normalizedZones = (Array.isArray(raw.zones) ? raw.zones : []).map((z, idx) => {
    const code = z.code?.trim() || z.metadata?.code?.trim() || `Z-${idx + 1}`;
    const name = z.name?.trim() || z.metadata?.name?.trim() || code;
    const rawLotLabel = z.metadata?.lot?.trim() || '';
    let lotId = z.metadata?.lotId?.trim() || '';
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

    const meta: ZoneMetadata = {
      uuid: z.metadata?.uuid || z.uuid,
      code,
      name,
      category: z.metadata?.category || z.layer || 'CAD',
      lot: lotDisplay,
      lotId,
      status: z.metadata?.status || 'NOT_STARTED',
      progress: Number.isFinite(Number(z.metadata?.progress)) ? Number(z.metadata?.progress) : 0,
      contractor: z.metadata?.contractor || '',
      responsible: z.metadata?.responsible || '',
      startDate: z.metadata?.startDate || '',
      endDate: z.metadata?.endDate || '',
      actualEndDate: z.metadata?.actualEndDate,
      observations: z.metadata?.observations || '',
      customColor: z.metadata?.customColor,
      phase: z.metadata?.phase,
    };

    const confidence =
      typeof z.confidence === 'number'
        ? z.confidence
        : z.identificationSource === 'EXTENSION_DICTIONARY_UUID' || z.identificationSource === 'CONTAINED_TEXT'
          ? 0.92
          : 0.72;

    return {
      ...z,
      code,
      name,
      confidence,
      anomalies: Array.isArray(z.anomalies) ? z.anomalies : [],
      history: Array.isArray(z.history) ? z.history : [],
      geometry: z.geometry ?? { type: 'Path' as const, d: '', fillRule: 'nonzero' as const },
      metadata: meta,
      revision: typeof z.revision === 'number' && z.revision > 0 ? z.revision : 1,
      fingerprint: z.fingerprint || computeFingerprint({ rawGeometry: z.rawGeometry, metadata: meta }),
      updatedAt: z.updatedAt || new Date().toISOString(),
      updatedBy: z.updatedBy || 'Import',
    };
  });

  const bbox = raw.boundingBox && Number.isFinite(raw.boundingBox.minX)
    ? raw.boundingBox
    : { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  const viewBox =
    raw.viewBox && raw.viewBox.width > 0 && raw.viewBox.height > 0
      ? raw.viewBox
      : wcsBBoxToSvgViewBox(bbox, 0.08);

  const plan: PlanDocument = {
    schemaVersion: '1.0',
    projectId: raw.projectId || `CAD-${computeFingerprint(docName)}`,
    projectName: raw.projectName || docName.replace(/\.(dwg|dxf|json)$/i, ''),
    document: {
      id: docId,
      name: docName,
      units,
      unitToMetersFactor: raw.document?.unitToMetersFactor ?? 1,
      coordinateSystem: 'WCS',
      revision: raw.document?.revision ?? 1,
      extractedAt: raw.document?.extractedAt || new Date().toISOString(),
      sourceType: fallbackSourceType || raw.document?.sourceType || 'IMPORTED_DWG',
    },
    boundingBox: bbox,
    viewBox,
    layers: Array.isArray(raw.layers) ? raw.layers : [],
    lots: existingLots.sort((a, b) => a.order - b.order),
    rules: Array.isArray(raw.rules) ? raw.rules : [],
    zones: normalizedZones,
    backgroundEntities: Array.isArray(raw.backgroundEntities) ? raw.backgroundEntities : [],
    diagnostics: Array.isArray(raw.diagnostics) ? raw.diagnostics : [],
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
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  function broadcast(type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token');
    if (token !== SESSION_TOKEN) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    const state = store.getState();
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
  });

  function requireBearerAuth(req: Request, res: Response, next: NextFunction) {
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${SESSION_TOKEN}`) {
      res.status(401).json({ error: 'Unauthorized: valid Bearer session token required.' });
      return;
    }
    next();
  }

  app.get('/api/health', (_req, res) => {
    const state = store.getState();
    const plan = getActivePlan();
    res.json({
      status: 'ok',
      bridge: 'KJL Workspace Sync Server',
      schemaVersion: '1.0',
      activeDocument: plan.document.name,
      safetyMode: state.safetyMode,
      connectedClients: wss.clients.size,
    });
  });

  app.get('/api/session', (_req, res) => {
    const state = store.getState();
    res.json({
      token: SESSION_TOKEN,
      safetyMode: state.safetyMode,
      activeDocumentId: state.activeDocumentId,
      preferences: state.preferences,
    });
  });

  // Preferences (Bilingual FR/EN, Theme, Symbology, Progress Brackets, Custom Statuses)
  app.get('/api/preferences', requireBearerAuth, (_req, res) => {
    res.json(store.getState().preferences);
  });

  app.patch('/api/preferences', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const incoming = req.body as Partial<VisualPreferences>;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'Invalid preferences payload.' });
      return;
    }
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
    const list = Object.values(state.documents).map((d) => ({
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
    const { documentId } = req.body as { documentId?: string };
    if (!documentId || !state.documents[documentId]) {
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

  app.post('/api/documents/import', requireBearerAuth, (req, res) => {
    const incoming = req.body as Partial<PlanDocument>;
    if (
      !incoming ||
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
    const { code, name, colorHex } = req.body as Partial<LotEntity>;
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Lot name is required.' });
      return;
    }
    const lots = plan.lots ?? [];
    const newLot: LotEntity = {
      id: `lot-${crypto.randomBytes(4).toString('hex')}`,
      code: (code?.trim() || `LOT-${lots.length + 1}`).toUpperCase(),
      name: name.trim(),
      colorHex: colorHex || '#0284C7',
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
    const { name, code, colorHex, visible } = req.body as Partial<LotEntity>;
    if (typeof name === 'string' && name.trim()) lot.name = name.trim();
    if (typeof code === 'string' && code.trim()) lot.code = code.trim().toUpperCase();
    if (typeof colorHex === 'string') lot.colorHex = colorHex;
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
    const rules = req.body as ClassificationRule[];
    if (!Array.isArray(rules)) {
      res.status(400).json({ error: 'Rules array required.' });
      return;
    }
    plan.rules = rules;
    store.save();
    broadcast('plan:updated', { plan });
    res.json({ rules: plan.rules });
  });

  // Batch Zone Operations (Classification, Lot Assignment, Renaming, Status, Validation)
  app.post('/api/zones/batch', requireBearerAuth, (req, res) => {
    const plan = getActivePlan();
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

    if (!Array.isArray(updates) || updates.length === 0) {
      res.status(400).json({ error: 'Batch updates array is required.' });
      return;
    }

    const lotMap = new Map((plan.lots ?? []).map((l) => [l.id, l]));
    let modifiedCount = 0;

    for (const u of updates) {
      const z = plan.zones.find((item) => item.uuid === u.uuid);
      if (!z) continue;

      if (u.lotId && lotMap.has(u.lotId)) {
        const lot = lotMap.get(u.lotId)!;
        pushZoneHistory(z, 'lot', z.metadata.lot, `${lot.code} · ${lot.name}`, 'BatchRule');
        z.metadata.lotId = lot.id;
        z.metadata.lot = `${lot.code} · ${lot.name}`;
      }
      if (typeof u.category === 'string' && u.category.trim()) {
        z.metadata.category = u.category.trim();
      }
      if (typeof u.code === 'string' && u.code.trim()) {
        pushZoneHistory(z, 'code', z.code, u.code.trim(), 'BatchRule');
        z.code = u.code.trim();
        z.metadata.code = u.code.trim();
      }
      if (typeof u.status === 'string' && u.status.trim()) {
        pushZoneHistory(z, 'status', z.metadata.status, u.status, 'BatchRule');
        z.metadata.status = u.status;
      }
      if (typeof u.progress === 'number' && !Number.isNaN(u.progress)) {
        const clamped = Math.min(100, Math.max(0, u.progress));
        pushZoneHistory(z, 'progress', `${z.metadata.progress}%`, `${clamped}%`, 'BatchRule');
        z.metadata.progress = clamped;
      }
      if (typeof u.customColor === 'string') {
        z.metadata.customColor = u.customColor;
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

  app.post('/api/sync', requireBearerAuth, (_req, res) => {
    const plan = getActivePlan();
    plan.document.revision += 1;
    plan.document.extractedAt = new Date().toISOString();
    refreshAnomalies(plan);
    const log = appendLog({
      direction: 'AutoCAD → React',
      action: 'FULL_SYNC',
      status: 'SUCCESS',
      details: `Full plan re-synchronized (${plan.zones.length} zones, Rev ${plan.document.revision}).`,
    });
    broadcast('plan:updated', { plan, log });
    res.json({ plan, log });
  });

  app.post('/api/safety-mode', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const { mode } = req.body as { mode?: SyncMode };
    if (!mode || !VALID_MODES.has(mode)) {
      res.status(400).json({ error: 'Invalid synchronization safety mode.' });
      return;
    }
    state.safetyMode = mode;
    const log = appendLog({
      direction: 'System',
      action: 'SAFETY_MODE_CHANGED',
      status: 'INFO',
      details: `Bridge synchronization mode set to ${mode}.`,
    });
    broadcast('safety:changed', { safetyMode: mode, log });
    res.json({ safetyMode: mode, log });
  });

  app.post('/api/zoom/:uuid', requireBearerAuth, (req, res) => {
    const zone = getActivePlan().zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }
    const log = appendLog({
      direction: 'React → AutoCAD',
      action: 'SHOWZONE',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `Dispatched AutoCAD SHOWZONE viewport focus to Handle ${zone.handle} (${zone.code}).`,
    });
    broadcast('cad:command', { command: 'SHOWZONE', uuid: zone.uuid, handle: zone.handle, log });
    res.json({ ok: true, uuid: zone.uuid, handle: zone.handle, log });
  });

  app.post('/api/select/:uuid', requireBearerAuth, (req, res) => {
    const zone = getActivePlan().zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found.' });
      return;
    }
    const log = appendLog({
      direction: 'React → AutoCAD',
      action: 'SELECTZONE',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `Dispatched AutoCAD SELECTZONE implied selection for Handle ${zone.handle} (${zone.code}).`,
    });
    broadcast('cad:command', { command: 'SELECTZONE', uuid: zone.uuid, handle: zone.handle, log });
    res.json({ ok: true, uuid: zone.uuid, handle: zone.handle, log });
  });

  app.patch('/api/zones/:uuid/metadata', requireBearerAuth, (req, res) => {
    const state = store.getState();
    const plan = getActivePlan();
    const zone = plan.zones.find((z) => z.uuid === req.params.uuid);
    if (!zone) {
      res.status(404).json({ error: 'Zone not found in active drawing.' });
      return;
    }

    const { metadata, expectedRevision, forceOverwrite, appOnly } = req.body as {
      metadata?: Partial<ZoneMetadata>;
      expectedRevision?: number;
      forceOverwrite?: boolean;
      appOnly?: boolean;
    };

    // Application tracking fields (progress, status, lot, observations) can be saved in App DB
    // even in READ_ONLY mode if appOnly=true; writing back to AutoCAD DWG requires CONTROLLED_SYNC+
    if (state.safetyMode === 'READ_ONLY' && !appOnly) {
      const log = appendLog({
        direction: 'React → AutoCAD',
        action: 'WRITE_BLOCKED_READ_ONLY',
        status: 'REJECTED',
        details: `DWG write blocked for ${zone.code}: bridge is in READ_ONLY mode.`,
      });
      res.status(403).json({
        error: 'Bridge is in READ_ONLY mode. Switch to CONTROLLED_SYNC to write to AutoCAD, or save to App DB only.',
        log,
      });
      return;
    }

    if (!metadata || typeof metadata !== 'object') {
      res.status(400).json({ error: 'Invalid metadata payload.' });
      return;
    }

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
        details: `Conflict on ${zone.code} (${zone.handle}): dashboard expected rev ${expectedRevision}, bridge holds rev ${zone.revision}.`,
      });
      res.status(409).json({
        error: `Revision conflict: expected rev ${expectedRevision}, active drawing has rev ${zone.revision}.`,
        serverRevision: zone.revision,
        serverMetadata: zone.metadata,
        log,
      });
      return;
    }

    const nextProgress =
      metadata.progress !== undefined
        ? Math.min(100, Math.max(0, Number(metadata.progress)))
        : zone.metadata.progress;
    if (Number.isNaN(nextProgress)) {
      res.status(400).json({ error: 'Progress must be a numeric percentage (0-100).' });
      return;
    }

    const nextStatus = (metadata.status ?? zone.metadata.status).trim();
    if (!nextStatus) {
      res.status(400).json({ error: 'Status cannot be empty.' });
      return;
    }

    pushZoneHistory(zone, 'progress', `${zone.metadata.progress}%`, `${nextProgress}%`, 'Dashboard');
    pushZoneHistory(zone, 'status', zone.metadata.status, nextStatus, 'Dashboard');
    if (metadata.lot && metadata.lot !== zone.metadata.lot) {
      pushZoneHistory(zone, 'lot', zone.metadata.lot, metadata.lot, 'Dashboard');
    }

    const updatedMeta: ZoneMetadata = {
      ...zone.metadata,
      code: typeof metadata.code === 'string' && metadata.code.trim() ? metadata.code.trim() : zone.metadata.code,
      name: typeof metadata.name === 'string' && metadata.name.trim() ? metadata.name.trim() : zone.metadata.name,
      lot: typeof metadata.lot === 'string' ? metadata.lot.trim() : zone.metadata.lot,
      lotId: typeof metadata.lotId === 'string' ? metadata.lotId : zone.metadata.lotId,
      contractor: typeof metadata.contractor === 'string' ? metadata.contractor.trim() : zone.metadata.contractor,
      responsible: typeof metadata.responsible === 'string' ? metadata.responsible.trim() : zone.metadata.responsible,
      startDate: typeof metadata.startDate === 'string' ? metadata.startDate : zone.metadata.startDate,
      endDate: typeof metadata.endDate === 'string' ? metadata.endDate : zone.metadata.endDate,
      actualEndDate: typeof metadata.actualEndDate === 'string' ? metadata.actualEndDate : zone.metadata.actualEndDate,
      observations: typeof metadata.observations === 'string' ? metadata.observations : zone.metadata.observations,
      status: nextStatus,
      progress: nextProgress,
      customColor:
        typeof metadata.customColor === 'string' ? metadata.customColor : zone.metadata.customColor,
      uuid: zone.uuid,
    };

    zone.metadata = updatedMeta;
    zone.code = updatedMeta.code;
    zone.name = updatedMeta.name;
    zone.revision += 1;
    zone.updatedAt = new Date().toISOString();
    zone.updatedBy = 'Dashboard';
    zone.fingerprint = computeFingerprint({ rawGeometry: zone.rawGeometry, metadata: updatedMeta });
    plan.document.revision += 1;
    refreshAnomalies(plan);

    const log = appendLog({
      direction: appOnly ? 'System' : 'React → AutoCAD',
      action: appOnly ? 'APP_TRACKING_SAVED' : 'METADATA_COMMITTED',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `Updated ${zone.code} (${zone.handle}) -> ${updatedMeta.status} (${updatedMeta.progress}%) [Rev ${zone.revision}].`,
    });

    broadcast('zone:updated', { zone, documentRevision: plan.document.revision, log });
    res.json({ zone, documentRevision: plan.document.revision, log });
  });

  app.post('/api/cad-event/modify', requireBearerAuth, (req, res) => {
    const { uuid, progressDelta, status, observationNote } = req.body as {
      uuid?: string;
      progressDelta?: number;
      status?: ZoneStatus;
      observationNote?: string;
    };
    const plan = getActivePlan();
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

    pushZoneHistory(zone, 'progress', `${zone.metadata.progress}%`, `${nextProgress}%`, 'AutoCAD', 'AutoCAD Session');
    pushZoneHistory(zone, 'status', zone.metadata.status, nextStatus, 'AutoCAD', 'AutoCAD Session');

    zone.metadata = {
      ...zone.metadata,
      progress: nextProgress,
      status: nextStatus,
      observations:
        observationNote ??
        `AutoCAD Extension Dictionary updated externally at ${new Date().toLocaleTimeString()}.`,
    };
    zone.revision += 1;
    zone.updatedAt = new Date().toISOString();
    zone.updatedBy = 'AutoCAD';
    zone.fingerprint = computeFingerprint({ rawGeometry: zone.rawGeometry, metadata: zone.metadata });
    plan.document.revision += 1;

    const log = appendLog({
      direction: 'AutoCAD → React',
      action: 'AUTOCAD_OBJECT_MODIFIED',
      entityHandle: zone.handle,
      zoneCode: zone.code,
      status: 'SUCCESS',
      details: `AutoCAD database event on ${zone.code} (${zone.handle}) pushed Rev ${zone.revision} (${nextStatus}, ${nextProgress}%).`,
    });

    broadcast('zone:updated', { zone, documentRevision: plan.document.revision, log });
    res.json({ zone, documentRevision: plan.document.revision, log });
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

  // Deliverable E: Complete ZIP archive (C# Plugin + Electron Desktop Shell + Sample Plans)
  app.get('/api/bridge-package', requireBearerAuth, async (_req, res) => {
    try {
      const zip = new JSZip();

      const addConstrainedDir = (dirName: string) => {
        const root = path.resolve(__dirname, dirName);
        const prefix = root + path.sep;
        const walk = (dirPath: string, zipFolder: JSZip) => {
          if (!fs.existsSync(dirPath)) return;
          for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
            if (entry.name === 'bin' || entry.name === 'obj' || entry.name === 'node_modules') continue;
            const full = path.resolve(dirPath, entry.name);
            if (!full.startsWith(prefix) && full !== root) continue;
            if (entry.isDirectory()) {
              walk(full, zipFolder.folder(entry.name)!);
            } else {
              zipFolder.file(entry.name, fs.readFileSync(full));
            }
          }
        };
        walk(root, zip.folder(dirName)!);
      };

      addConstrainedDir('autocad-bridge');
      addConstrainedDir('electron');

      const activePlan = getActivePlan();
      zip.file(
        `sample-plans/${activePlan.document.name.replace(/\.dwg$/i, '')}.kjl-plan.json`,
        JSON.stringify(activePlan, null, 2)
      );

      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="KJL-AutoCAD-Plan-Intelligence-Package.zip"'
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Automatic Windows AutoCAD .bundle deployment & local session discovery
  function getWindowsBundleInfo() {
    const isWindows = process.platform === 'win32';
    const appData = process.env.APPDATA || '';
    const localAppData = process.env.LOCALAPPDATA || '';
    const bundlePath = appData
      ? path.join(appData, 'Autodesk', 'ApplicationPlugins', 'KjlAutoCadBridge.bundle')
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

    let activeSession: { url: string; token: string; dwg?: string; pid?: number; updatedAt?: string } | null = null;
    if (isWindows && localAppData) {
      const sessionFile = path.join(localAppData, 'KjlPlanIntelligence', 'bridge-session.json');
      if (fs.existsSync(sessionFile)) {
        try {
          const rawSession = fs.readFileSync(sessionFile, 'utf-8').replace(/^\uFEFF/, '').trim();
          activeSession = JSON.parse(rawSession);
        } catch {
          activeSession = null;
        }
      }
    }

    return {
      isWindows,
      installed,
      bundlePath,
      installedVersions,
      autoStartEnabled,
      activeSession,
    };
  }

  app.get('/api/bridge/deploy-status', requireBearerAuth, (_req, res) => {
    res.json(getWindowsBundleInfo());
  });

  app.post('/api/bridge/deploy', requireBearerAuth, (req, res) => {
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

    execFile('powershell.exe', args, { cwd: __dirname, timeout: 120000 }, (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      const status = getWindowsBundleInfo();
      if (err) {
        res.status(500).json({ ok: false, error: err.message, output, ...status });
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

  app.post('/api/bridge/uninstall', requireBearerAuth, (_req, res) => {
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
            'KjlAutoCadBridge.bundle',
            'Contents',
            year,
            'KjlAutoCadBridge.dll'
          )
        : '';
      const distDll = path.join(__dirname, 'autocad-bridge', 'dist', `AutoCAD-${year}`, 'KjlAutoCadBridge.dll');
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
  app.post('/api/cad/read-active-dwg', requireBearerAuth, async (_req, res) => {
    const info = getWindowsBundleInfo();
    if (!info.isWindows) {
      res.status(400).json({
        error: 'La lecture directe AutoCAD nécessite Windows avec le serveur lancé en local (npm run dev).',
      });
      return;
    }
    if (!info.activeSession?.url || !info.activeSession?.token) {
      res.status(404).json({
        error:
          'Aucune session AutoCAD active détectée. Ouvrez AutoCAD avec un fichier .DWG (ou exécutez STARTDASHBOARD).',
      });
      return;
    }

    try {
      const bridgeRes = await fetch(`${info.activeSession.url.replace(/\/$/, '')}/api/plan`, {
        headers: { Authorization: `Bearer ${info.activeSession.token}` },
        signal: AbortSignal.timeout(30000),
      });
      if (!bridgeRes.ok) {
        const msg = await bridgeRes.text();
        res.status(502).json({ error: `AutoCAD Bridge error (${bridgeRes.status}): ${msg}` });
        return;
      }

      const rawBridgeText = (await bridgeRes.text()).replace(/^\uFEFF/, '').trim();
      const rawPlan = JSON.parse(rawBridgeText) as Partial<PlanDocument>;
      const plan = normalizeImportedPlan(rawPlan, 'LIVE_AUTOCAD');
      const state = store.getState();
      state.documents[plan.document.id] = plan;
      state.activeDocumentId = plan.document.id;
      const log = appendLog({
        direction: 'AutoCAD → React',
        action: 'ACTIVE_DWG_EXTRACTED',
        status: 'SUCCESS',
        details: `Extracted active AutoCAD drawing ${plan.document.name} (${plan.zones.length} zones, ${plan.backgroundEntities.length} entities).`,
      });
      broadcast('plan:updated', { plan, log });
      res.json({ plan, log, dwg: info.activeSession.dwg || plan.document.name });
    } catch (err) {
      res.status(502).json({
        error: `Impossible de contacter le Bridge AutoCAD (${info.activeSession.url}): ${(err as Error).message}`,
      });
    }
  });

  // Native .DWG file import via AutoCAD .bundle Bridge (POST /api/dwg/read) or headless accoreconsole.exe
  app.post('/api/cad/import-dwg', requireBearerAuth, async (req, res) => {
    const { fileName, base64, filePath } = (req.body || {}) as {
      fileName?: string;
      base64?: string;
      filePath?: string;
    };

    if (!fileName && !filePath) {
      res.status(400).json({ error: 'fileName or filePath is required.' });
      return;
    }
    if (!base64 && !filePath) {
      res.status(400).json({ error: 'base64 DWG content or filePath is required.' });
      return;
    }
    if (process.platform !== 'win32') {
      res.status(400).json({
        error:
          'Le décodage binaire natif des fichiers .DWG nécessite Windows avec AutoCAD et la DLL .bundle déployée (ou utilisez un export .DXF / .JSON).',
      });
      return;
    }

    const safeFileName = path.basename(fileName || filePath || 'imported.dwg');
    const info = getWindowsBundleInfo();

    // Strategy 1: Live running AutoCAD Bridge (.bundle DLL -> POST /api/dwg/read)
    if (info.activeSession?.url && info.activeSession?.token) {
      try {
        const bridgeRes = await fetch(`${info.activeSession.url.replace(/\/$/, '')}/api/dwg/read`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${info.activeSession.token}`,
          },
          body: JSON.stringify({ fileName: safeFileName, base64, filePath }),
          signal: AbortSignal.timeout(45000),
        });

        if (bridgeRes.ok) {
          const rawBridgeText = (await bridgeRes.text()).replace(/^\uFEFF/, '').trim();
          const rawPlan = JSON.parse(rawBridgeText) as Partial<PlanDocument>;
          const plan = normalizeImportedPlan(rawPlan, 'IMPORTED_DWG');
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
      } catch {
        // Fall through cleanly to headless accoreconsole.exe
      }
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
        filePath && fs.existsSync(filePath)
          ? filePath
          : path.join(tempDir, safeFileName.endsWith('.dwg') ? safeFileName : `${safeFileName}.dwg`);

      if (base64) {
        fs.writeFileSync(targetDwgPath, Buffer.from(base64, 'base64'));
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
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
  const host = process.platform === 'win32' ? undefined : '0.0.0.0';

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
