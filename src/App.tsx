import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_PROGRESS_BRACKETS,
  DEFAULT_STATUS_CONFIGS,
} from './cad/geometryEngine';
import { buildCurbsideArrangementPlan } from './cad/samplePlans';
import { AnalyticsDashboard } from './components/AnalyticsDashboard';
import { AnomaliesValidationView } from './components/AnomaliesValidationView';
import { BottomDiagnosticsDrawer } from './components/BottomDiagnosticsDrawer';
import { BridgeAndValidationView } from './components/BridgeAndValidationView';
import { ConflictResolutionModal } from './components/ConflictResolutionModal';
import { DetectionAndLotsView } from './components/DetectionAndLotsView';
import { LayerAndFilterSidebar } from './components/LayerAndFilterSidebar';
import { PrintPdfModal } from './components/PrintPdfModal';
import { SvgPlanViewer } from './components/SvgPlanViewer';
import { TopToolbar, type WorkspaceTab } from './components/TopToolbar';
import { VisualCustomizerModal } from './components/VisualCustomizerModal';
import { ZoneInspectorPanel } from './components/ZoneInspectorPanel';
import {
  bridgeApi,
  ConflictError,
  type DocumentSummary,
} from './services/bridgeClient';
import type {
  BoundingBox,
  ClassificationRule,
  ConflictRecord,
  DeltaHighlightMap,
  PlanDelta,
  PlanDocument,
  SyncLogEntry,
  SyncMode,
  ValidationStatus,
  VisualPreferences,
  ZoneEntity,
  ZoneMetadata,
  ZoneStatus,
} from './types/cad';

const OFFLINE_SNAPSHOT_KEY = 'kjl_autocad_offline_snapshot_v1';
const LOCAL_PREFS_KEY = 'kjl_autocad_visual_prefs_v1';

const DEFAULT_PREFS: VisualPreferences = {
  language: 'fr',
  darkMode: false,
  density: 'comfortable',
  symbologyMode: 'LOT',
  showLegend: true,
  progressBrackets: DEFAULT_PROGRESS_BRACKETS,
  customStatuses: DEFAULT_STATUS_CONFIGS,
  kpiMethod: 'weighted',
};

function loadInitialPrefs(): VisualPreferences {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export default function App() {
  const [prefs, setPrefs] = useState<VisualPreferences>(loadInitialPrefs);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('plan');
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [printPdfOpen, setPrintPdfOpen] = useState(false);

  const [plan, setPlan] = useState<PlanDocument>(() => buildCurbsideArrangementPlan());
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [safetyMode, setSafetyMode] = useState<SyncMode>('READ_ONLY');
  const [bridgeMode, setBridgeMode] = useState<'workspace' | 'local-autocad' | 'offline'>('workspace');
  const [localBridgeUrl, setLocalBridgeUrl] = useState('http://127.0.0.1:5080');
  const [localBridgeToken, setLocalBridgeToken] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  // Filters & isolation
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(() => new Set());
  const [isolatedLotId, setIsolatedLotId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ZoneStatus | 'ALL'>('ALL');
  const [validationFilter, setValidationFilter] = useState<ValidationStatus | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [backgroundOpacity, setBackgroundOpacity] = useState(0.85);

  // Selection, hover & focus-to-zone
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusZoneTrigger, setFocusZoneTrigger] = useState<{ uuid: string; nonce: number } | null>(null);
  const [focusBoundsTrigger, setFocusBoundsTrigger] = useState<{ bbox: BoundingBox; nonce: number } | null>(null);
  const [deltaHighlights, setDeltaHighlights] = useState<DeltaHighlightMap>({});

  // Undo stack for batch rules/assignments
  const [undoStack, setUndoStack] = useState<
    Array<Array<{ uuid: string; lotId?: string; lot: string; category: string; code: string; status: ZoneStatus; progress: number; customColor?: string }>>
  >([]);

  // Diagnostics, sync log & conflicts
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictRecord | null>(null);
  const [hasOfflineSnapshot, setHasOfflineSnapshot] = useState(() => {
    try {
      return Boolean(localStorage.getItem(OFFLINE_SNAPSHOT_KEY));
    } catch {
      return false;
    }
  });

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', prefs.darkMode);
    try {
      localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage quota errors
    }
  }, [prefs]);

  const handleUpdatePrefs = async (patch: Partial<VisualPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    if (bridgeMode === 'workspace') {
      try {
        await bridgeApi.updatePreferences(patch);
      } catch {
        // non-blocking
      }
    }
  };

  const connectWebSocket = useCallback((wsUrl: string) => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          payload: Record<string, unknown>;
        };
        if (msg.type === 'zone:updated') {
          const updatedZone = (msg.payload.zone ?? msg.payload) as ZoneEntity;
          const docRev = msg.payload.documentRevision as number | undefined;
          const log = msg.payload.log as SyncLogEntry | undefined;

          setPlan((prev) => ({
            ...prev,
            document: {
              ...prev.document,
              revision: docRev ?? prev.document.revision + 1,
            },
            zones: prev.zones.map((z) =>
              z.uuid === updatedZone.uuid ? updatedZone : z
            ),
          }));
          if (log) setSyncLogs((prev) => [log, ...prev].slice(0, 200));
        } else if (msg.type === 'plan:delta') {
          const delta = (msg.payload.delta ?? msg.payload) as PlanDelta;
          const log = msg.payload.log as SyncLogEntry | undefined;
          if (delta && typeof delta.documentRevision === 'number') {
            const removedUuids = new Set(delta.removedZoneUuids ?? []);
            const updatedByUuid = new Map(
              (delta.updatedZones ?? []).map((z) => [z.uuid, z])
            );
            const removedBgHandles = new Set(delta.removedBackgroundHandles ?? []);

            setPlan((prev) => {
              const keptZones = prev.zones
                .filter((z) => !removedUuids.has(z.uuid))
                .map((z) => updatedByUuid.get(z.uuid) ?? z);
              const existingUuids = new Set(keptZones.map((z) => z.uuid));
              const addedZones = (delta.addedZones ?? []).filter(
                (z) => !existingUuids.has(z.uuid)
              );

              const keptBg = prev.backgroundEntities.filter(
                (b) => !removedBgHandles.has(b.handle)
              );
              const nextBg = [
                ...keptBg,
                ...(delta.updatedBackgroundEntities ?? []),
              ];

              return {
                ...prev,
                document: {
                  ...prev.document,
                  revision: delta.documentRevision,
                  extractedAt: delta.timestamp || prev.document.extractedAt,
                },
                zones: [...keptZones, ...addedZones],
                backgroundEntities: nextBg,
              };
            });

            if (removedUuids.size > 0) {
              setSelectedIds((prev) => {
                let changed = false;
                const next = new Set<string>();
                prev.forEach((id) => {
                  if (removedUuids.has(id)) changed = true;
                  else next.add(id);
                });
                return changed ? next : prev;
              });
            }

            // Record visual delta highlights for recently modified / added zones
            setDeltaHighlights((prev) => {
              const next: DeltaHighlightMap = { ...prev };
              removedUuids.forEach((id) => {
                delete next[id];
              });
              for (const uz of delta.updatedZones ?? []) {
                next[uz.uuid] = 'updated';
              }
              for (const az of delta.addedZones ?? []) {
                next[az.uuid] = 'added';
              }
              return next;
            });
          }
          if (log) setSyncLogs((prev) => [log, ...prev].slice(0, 200));
        } else if (msg.type === 'plan:updated' || msg.type === 'document:switched') {
          const nextPlan = (msg.payload.plan ?? msg.payload) as PlanDocument;
          const log = msg.payload.log as SyncLogEntry | undefined;
          if (nextPlan && Array.isArray(nextPlan.zones)) {
            setPlan(nextPlan);
          }
          if (log) setSyncLogs((prev) => [log, ...prev].slice(0, 200));
        } else if (msg.type === 'safety:changed') {
          const mode = msg.payload.safetyMode as SyncMode;
          const log = msg.payload.log as SyncLogEntry | undefined;
          if (mode) setSafetyMode(mode);
          if (log) setSyncLogs((prev) => [log, ...prev].slice(0, 200));
        } else if (msg.type === 'preferences:updated') {
          setPrefs((prev) => ({ ...prev, ...(msg.payload as Partial<VisualPreferences>) }));
        } else if (msg.type === 'cad:command') {
          const log = msg.payload.log as SyncLogEntry | undefined;
          if (log) setSyncLogs((prev) => [log, ...prev].slice(0, 200));
        }
      } catch {
        // ignore malformed frames
      }
    };
  }, []);

  const initWorkspaceBridge = useCallback(async () => {
    try {
      const session = await bridgeApi.bootstrapWorkspaceSession();
      setSafetyMode(session.safetyMode);
      if (session.preferences) {
        setPrefs((prev) => ({ ...prev, ...session.preferences }));
      }
      setBridgeMode('workspace');
      const [docsRes, activePlan, logs] = await Promise.all([
        bridgeApi.getDocuments(),
        bridgeApi.getPlan(),
        bridgeApi.getSyncLog(),
      ]);
      setDocuments(docsRes.documents);
      setPlan(activePlan);
      setSyncLogs(logs);

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      connectWebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(session.token)}`);
    } catch {
      setBridgeMode('offline');
    }
  }, [connectWebSocket]);

  useEffect(() => {
    initWorkspaceBridge();
    return () => {
      wsRef.current?.close();
    };
  }, [initWorkspaceBridge]);

  const handleConnectLocalBridge = async (url: string, token: string) => {
    const cleanUrl = url.replace(/\/$/, '');
    setLocalBridgeUrl(cleanUrl);
    setLocalBridgeToken(token);
    bridgeApi.setConfig({ mode: 'local-autocad', baseUrl: cleanUrl, token });
    setBridgeMode('local-autocad');

    try {
      const activePlan = await bridgeApi.getPlan();
      setPlan(activePlan);
      setSelectedIds(new Set());
      const wsBase = cleanUrl.replace(/^http/i, 'ws');
      connectWebSocket(`${wsBase}/ws?token=${encodeURIComponent(token)}`);
    } catch (err) {
      setSaveFeedback(`Local AutoCAD Bridge error: ${(err as Error).message}`);
    }
  };

  const handleSwitchDocument = async (docId: string) => {
    if (bridgeMode === 'offline') return;
    setIsSyncing(true);
    try {
      const { plan: nextPlan } = await bridgeApi.switchDocument(docId);
      setPlan(nextPlan);
      setSelectedIds(new Set());
      setHiddenLayers(new Set());
      setIsolatedLotId(null);
      setCategoryFilter('ALL');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleFullSync = async () => {
    if (bridgeMode === 'offline') return;
    setIsSyncing(true);
    setSaveFeedback(null);
    try {
      const res = await bridgeApi.triggerFullSync();
      if (res.plan) {
        setPlan(res.plan);
      }
      setSaveFeedback(
        res.confirmedByAutoCAD
          ? prefs.language === 'fr'
            ? `Plan relu depuis AutoCAD (Rev ${res.plan?.document.revision ?? plan.document.revision}).`
            : `Re-read live plan from AutoCAD (Rev ${res.plan?.document.revision ?? plan.document.revision}).`
          : null
      );
    } catch (err) {
      setSaveFeedback((err as Error).message);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSafetyModeChange = async (mode: SyncMode) => {
    setSaveFeedback(null);
    if (bridgeMode === 'workspace' || bridgeMode === 'local-autocad') {
      try {
        const res = await bridgeApi.setSafetyMode(mode);
        setSafetyMode(res.safetyMode);
        setSaveFeedback(
          res.autoCadSynced
            ? prefs.language === 'fr'
              ? `Mode ${res.safetyMode} confirmé par AutoCAD.`
              : `Safety mode ${res.safetyMode} confirmed by AutoCAD.`
            : prefs.language === 'fr'
              ? `Mode ${res.safetyMode} actif en local (AutoCAD non connecté).`
              : `Safety mode ${res.safetyMode} set locally (AutoCAD not connected).`
        );
      } catch (err) {
        setSaveFeedback((err as Error).message);
      }
      return;
    }
    setSafetyMode(mode);
  };

  const handleSelectZone = useCallback((uuid: string | null, multi: boolean) => {
    setSaveFeedback(null);
    if (!uuid) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds((prev) => {
      if (!multi) return new Set([uuid]);
      const next = new Set(prev);
      if (next.has(uuid)) next.delete(uuid);
      else next.add(uuid);
      return next;
    });
  }, []);

  const handleFocusZoneOnPlan = useCallback((uuid: string) => {
    setSelectedIds(new Set([uuid]));
    setActiveTab('plan');
    setFocusZoneTrigger({ uuid, nonce: Date.now() });
  }, []);

  const handleSelectMultipleZones = useCallback((uuids: string[], additive: boolean) => {
    setSelectedIds((prev) => {
      if (!additive) return new Set(uuids);
      const next = new Set(prev);
      for (const id of uuids) next.add(id);
      return next;
    });
  }, []);

  const handleFocusLotOnPlan = useCallback(
    (lotId: string) => {
      const lotZones = plan.zones.filter(
        (z) => z.metadata.lotId === lotId || (!z.metadata.lotId && lotId === 'lot-unassigned')
      );
      if (lotZones.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const z of lotZones) {
        minX = Math.min(minX, z.boundingBox.minX);
        minY = Math.min(minY, z.boundingBox.minY);
        maxX = Math.max(maxX, z.boundingBox.maxX);
        maxY = Math.max(maxY, z.boundingBox.maxY);
      }
      if (!Number.isFinite(minX)) return;
      setSelectedIds(new Set(lotZones.map((z) => z.uuid)));
      setActiveTab('plan');
      setFocusBoundsTrigger({ bbox: { minX, minY, maxX, maxY }, nonce: Date.now() });
    },
    [plan.zones]
  );

  const handleSaveMetadata = async (
    uuid: string,
    metadata: Partial<ZoneMetadata>,
    expectedRevision: number,
    forceOverwrite = false,
    appOnly = false
  ) => {
    setIsSaving(true);
    setSaveFeedback(null);
    try {
      if (bridgeMode === 'offline') {
        setPlan((prev) => ({
          ...prev,
          zones: prev.zones.map((z) =>
            z.uuid === uuid
              ? {
                  ...z,
                  code: metadata.code ?? z.code,
                  name: metadata.name ?? z.name,
                  metadata: { ...z.metadata, ...metadata },
                  revision: z.revision + 1,
                  updatedAt: new Date().toISOString(),
                  updatedBy: 'Dashboard',
                }
              : z
          ),
        }));
        setSaveFeedback(
          prefs.language === 'fr'
            ? 'Enregistré en mode hors-ligne.'
            : 'Saved locally in Offline Snapshot mode.'
        );
        return;
      }

      const res = await bridgeApi.patchZoneMetadata(
        uuid,
        metadata,
        expectedRevision,
        forceOverwrite,
        appOnly
      );
      setPlan((prev) => ({
        ...prev,
        document: {
          ...prev.document,
          revision: res.documentRevision ?? prev.document.revision + 1,
        },
        zones: prev.zones.map((z) => (z.uuid === uuid ? res.zone : z)),
      }));
      setSaveFeedback(
        appOnly || !res.confirmedByAutoCAD
          ? prefs.language === 'fr'
            ? `Enregistré en base applicative uniquement (Rev ${res.zone.revision}).`
            : `Saved to App DB only (Rev ${res.zone.revision}).`
          : prefs.language === 'fr'
            ? `Confirmé et écrit dans AutoCAD (Rev ${res.zone.revision}).`
            : `Confirmed & written to AutoCAD XRecord (Rev ${res.zone.revision}).`
      );
    } catch (err) {
      if (err instanceof ConflictError) {
        const target = plan.zones.find((z) => z.uuid === uuid);
        if (target) {
          setConflict({
            id: `${uuid}-${Date.now()}`,
            zoneUuid: uuid,
            zoneCode: target.code,
            handle: target.handle,
            detectedAt: new Date().toISOString(),
            localRevision: expectedRevision,
            serverRevision: err.serverRevision,
            localMetadata: { ...target.metadata, ...metadata },
            serverMetadata: err.serverMetadata,
            reason: err.message,
          });
        }
      } else {
        setSaveFeedback((err as Error).message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Lot CRUD handlers
  const handleCreateLot = async (input: { code: string; name: string; colorHex: string }) => {
    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.createLot(input);
      setPlan(res.plan);
    }
  };

  const handleToggleLotVisible = async (lotId: string) => {
    const lot = (plan.lots ?? []).find((l) => l.id === lotId);
    if (!lot) return;
    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.updateLot(lotId, { visible: !lot.visible });
      setPlan(res.plan);
    } else {
      setPlan((prev) => ({
        ...prev,
        lots: (prev.lots ?? []).map((l) =>
          l.id === lotId ? { ...l, visible: !l.visible } : l
        ),
      }));
    }
  };

  const handleDeleteLot = async (lotId: string) => {
    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.deleteLot(lotId);
      setPlan(res.plan);
      if (isolatedLotId === lotId) setIsolatedLotId(null);
    }
  };

  const handleSaveRules = async (rules: ClassificationRule[]) => {
    if (bridgeMode === 'workspace') {
      await bridgeApi.saveRules(rules);
    }
    setPlan((prev) => ({ ...prev, rules }));
  };

  const handleApplyBatchUpdates = async (
    updates: Array<{
      uuid: string;
      lotId?: string;
      category?: string;
      code?: string;
      status?: ZoneStatus;
      progress?: number;
      customColor?: string;
      validationStatus?: ValidationStatus;
    }>,
    actionLabel: string
  ) => {
    // Capture undo snapshot before applying
    const affectedIds = new Set(updates.map((u) => u.uuid));
    const snapshot = plan.zones
      .filter((z) => affectedIds.has(z.uuid))
      .map((z) => ({
        uuid: z.uuid,
        lotId: z.metadata.lotId,
        lot: z.metadata.lot,
        category: z.metadata.category,
        code: z.code,
        status: z.metadata.status,
        progress: z.metadata.progress,
        customColor: z.metadata.customColor,
      }));
    setUndoStack((prev) => [snapshot, ...prev].slice(0, 10));

    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.batchUpdateZones(updates, actionLabel);
      setPlan(res.plan);
    }
  };

  const handleUndoLastBatch = async () => {
    const [latest, ...rest] = undoStack;
    if (!latest) return;
    setUndoStack(rest);
    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.batchUpdateZones(latest, 'UNDO_LAST_BATCH');
      setPlan(res.plan);
    }
  };

  const handleResolveZone = async (
    uuid: string,
    payload: {
      selectedCode?: string;
      manualName?: string;
      closeContour?: boolean;
      validationStatus?: ValidationStatus;
    }
  ) => {
    if (bridgeMode === 'workspace') {
      const res = await bridgeApi.resolveZoneAnomaly(uuid, payload);
      setPlan(res.plan);
    }
  };

  const handleServerPlanActivated = async (nextPlan: PlanDocument) => {
    setPlan(nextPlan);
    if (bridgeMode !== 'offline') {
      try {
        const docsRes = await bridgeApi.getDocuments();
        setDocuments(docsRes.documents);
      } catch {
        // ignore if unavailable in direct bridge mode
      }
    }
    setSelectedIds(new Set());
    setHiddenLayers(new Set());
    setIsolatedLotId(null);
    setCategoryFilter('ALL');
    setActiveTab('plan');
  };

  const handleImportPlan = async (nextPlan: PlanDocument) => {
    if (bridgeMode === 'workspace') {
      const { plan: serverPlan } = await bridgeApi.importPlan(nextPlan);
      await handleServerPlanActivated(serverPlan);
      return;
    }
    await handleServerPlanActivated(nextPlan);
  };

  const handleSaveOfflineSnapshot = () => {
    localStorage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(plan));
    setHasOfflineSnapshot(true);
  };

  const handleLoadOfflineSnapshot = () => {
    const raw = localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PlanDocument;
    setBridgeMode('offline');
    wsRef.current?.close();
    setPlan(parsed);
    setSelectedIds(new Set());
  };

  const categories = useMemo(
    () => Array.from(new Set(plan.zones.map((z) => z.metadata.category || z.layer))),
    [plan.zones]
  );

  const hiddenLotIds = useMemo(() => {
    const set = new Set<string>();
    for (const l of plan.lots ?? []) {
      if (!l.visible) set.add(l.id);
    }
    return set;
  }, [plan.lots]);

  const filteredZones = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plan.zones.filter((z) => {
      if (hiddenLayers.has(z.layer)) return false;
      const lotKey = z.metadata.lotId || 'lot-unassigned';
      if (isolatedLotId && lotKey !== isolatedLotId) return false;
      if (hiddenLotIds.has(lotKey)) return false;
      if (statusFilter !== 'ALL' && z.metadata.status !== statusFilter) return false;
      if (validationFilter !== 'ALL' && (z.validationStatus ?? 'TO_VERIFY') !== validationFilter) {
        return false;
      }
      if (categoryFilter !== 'ALL' && (z.metadata.category || z.layer) !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        z.code.toLowerCase().includes(q) ||
        z.name.toLowerCase().includes(q) ||
        z.handle.toLowerCase().includes(q) ||
        z.uuid.toLowerCase().includes(q) ||
        z.metadata.contractor.toLowerCase().includes(q) ||
        z.metadata.lot.toLowerCase().includes(q)
      );
    });
  }, [
    plan.zones,
    hiddenLayers,
    isolatedLotId,
    hiddenLotIds,
    statusFilter,
    validationFilter,
    categoryFilter,
    searchQuery,
  ]);

  const selectedZones = useMemo(
    () => plan.zones.filter((z) => selectedIds.has(z.uuid)),
    [plan.zones, selectedIds]
  );

  const anomalyCount = useMemo(
    () =>
      plan.zones.filter(
        (z) =>
          z.validationStatus !== 'VALIDATED' ||
          (z.anomalies?.some((a) => !a.resolved) ?? false)
      ).length,
    [plan.zones]
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      <TopToolbar
        lang={prefs.language}
        onChangeLang={(language) => handleUpdatePrefs({ language })}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        anomalyCount={anomalyCount}
        documents={documents}
        activeDocumentId={plan.document.id}
        activeDocumentName={plan.document.name}
        onSwitchDocument={handleSwitchDocument}
        safetyMode={safetyMode}
        onSafetyModeChange={handleSafetyModeChange}
        wsConnected={wsConnected}
        bridgeMode={bridgeMode}
        isSyncing={isSyncing}
        onFullSync={handleFullSync}
        darkMode={prefs.darkMode}
        onToggleDarkMode={() => handleUpdatePrefs({ darkMode: !prefs.darkMode })}
        onOpenCustomizer={() => setCustomizerOpen(true)}
      />

      {saveFeedback && (activeTab !== 'plan' || selectedZones.length !== 1) && (
        <div className="px-4 py-1.5 bg-sky-50 dark:bg-sky-950/50 border-b border-sky-200 dark:border-sky-900 flex items-center justify-between gap-3 text-xs text-sky-800 dark:text-sky-200">
          <span className="truncate">{saveFeedback}</span>
          <button
            type="button"
            onClick={() => setSaveFeedback(null)}
            className="text-sky-600 dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
          >
            {prefs.language === 'fr' ? 'Fermer' : 'Dismiss'}
          </button>
        </div>
      )}

      {activeTab === 'plan' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <LayerAndFilterSidebar
            lang={prefs.language}
            prefs={prefs}
            layers={plan.layers}
            lots={plan.lots ?? []}
            hiddenLayers={hiddenLayers}
            onToggleLayer={(name) =>
              setHiddenLayers((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              })
            }
            onSetAllLayers={(visible) => {
              if (visible) setHiddenLayers(new Set());
              else setHiddenLayers(new Set(plan.layers.map((l) => l.name)));
            }}
            isolatedLotId={isolatedLotId}
            onIsolateLot={setIsolatedLotId}
            onToggleLotVisible={handleToggleLotVisible}
            onCreateLot={handleCreateLot}
            onDeleteLot={handleDeleteLot}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            validationFilter={validationFilter}
            onValidationFilterChange={setValidationFilter}
            categoryFilter={categoryFilter}
            onCategoryFilterChange={setCategoryFilter}
            categories={categories}
            symbologyMode={prefs.symbologyMode}
            onSymbologyModeChange={(symbologyMode) => handleUpdatePrefs({ symbologyMode })}
            backgroundOpacity={backgroundOpacity}
            onBackgroundOpacityChange={setBackgroundOpacity}
            zones={plan.zones}
            filteredZones={filteredZones}
            selectedIds={selectedIds}
            onSelectZone={handleSelectZone}
            onFocusZoneOnPlan={handleFocusZoneOnPlan}
            onFocusLotOnPlan={handleFocusLotOnPlan}
          />

          <SvgPlanViewer
            plan={plan}
            visibleZones={filteredZones}
            hiddenLayers={hiddenLayers}
            selectedIds={selectedIds}
            hoveredId={hoveredId}
            onHoverZone={setHoveredId}
            onSelectZone={handleSelectZone}
            onSelectMultipleZones={handleSelectMultipleZones}
            prefs={prefs}
            onToggleLegendVisible={() =>
              handleUpdatePrefs({ showLegend: !prefs.showLegend })
            }
            backgroundOpacity={backgroundOpacity}
            darkMode={prefs.darkMode}
            focusZoneTrigger={focusZoneTrigger}
            focusBoundsTrigger={focusBoundsTrigger}
            deltaHighlights={deltaHighlights}
            onClearDeltaHighlights={() => setDeltaHighlights({})}
          />

          <ZoneInspectorPanel
            lang={prefs.language}
            statuses={prefs.customStatuses}
            lots={plan.lots ?? []}
            selectedZones={selectedZones}
            safetyMode={safetyMode}
            onZoomInAutoCAD={(uuid) => {
              if (bridgeMode === 'offline') return;
              bridgeApi
                .zoomZoneInAutoCAD(uuid)
                .then((res) => {
                  setSaveFeedback(
                    res.confirmedByAutoCAD
                      ? prefs.language === 'fr'
                        ? 'Zoom confirmé dans AutoCAD.'
                        : 'Zoom confirmed in AutoCAD.'
                      : res.error || (prefs.language === 'fr' ? 'AutoCAD non connecté.' : 'AutoCAD not connected.')
                  );
                })
                .catch((err) => setSaveFeedback((err as Error).message));
            }}
            onSelectInAutoCAD={(uuid) => {
              if (bridgeMode === 'offline') return;
              bridgeApi
                .selectZoneInAutoCAD(uuid)
                .then((res) => {
                  setSaveFeedback(
                    res.confirmedByAutoCAD
                      ? prefs.language === 'fr'
                        ? 'Sélection confirmée dans AutoCAD.'
                        : 'Selection confirmed in AutoCAD.'
                      : res.error || (prefs.language === 'fr' ? 'AutoCAD non connecté.' : 'AutoCAD not connected.')
                  );
                })
                .catch((err) => setSaveFeedback((err as Error).message));
            }}
            onSaveMetadata={(uuid, meta, rev, appOnly) =>
              handleSaveMetadata(uuid, meta, rev, false, appOnly)
            }
            onValidateZone={(uuid, validationStatus) =>
              handleResolveZone(uuid, { validationStatus })
            }
            isSaving={isSaving}
            saveFeedback={saveFeedback}
          />
        </div>
      )}

      {activeTab === 'detection' && (
        <DetectionAndLotsView
          lang={prefs.language}
          plan={plan}
          statuses={prefs.customStatuses}
          selectedIds={selectedIds}
          canUndo={undoStack.length > 0}
          onUndoLastBatch={handleUndoLastBatch}
          onSaveRules={handleSaveRules}
          onApplyBatchUpdates={handleApplyBatchUpdates}
          onSelectZoneAndLocate={handleFocusZoneOnPlan}
        />
      )}

      {activeTab === 'anomalies' && (
        <AnomaliesValidationView
          lang={prefs.language}
          plan={plan}
          onResolveZone={handleResolveZone}
          onBatchValidate={(uuids, status) =>
            handleApplyBatchUpdates(
              uuids.map((uuid) => ({ uuid, validationStatus: status })),
              'BATCH_VALIDATE_ZONES'
            )
          }
          onLocateZone={handleFocusZoneOnPlan}
        />
      )}

      {activeTab === 'analytics' && (
        <AnalyticsDashboard
          lang={prefs.language}
          plan={plan}
          prefs={prefs}
          onChangeKpiMethod={(kpiMethod) => handleUpdatePrefs({ kpiMethod })}
          onOpenPrintPdf={() => setPrintPdfOpen(true)}
          onSelectZoneAndInspect={handleFocusZoneOnPlan}
        />
      )}

      {activeTab === 'bridge' && (
        <BridgeAndValidationView
          lang={prefs.language}
          prefs={prefs}
          plan={plan}
          bridgeMode={bridgeMode}
          localBridgeUrl={localBridgeUrl}
          localBridgeToken={localBridgeToken}
          onConnectLocalBridge={handleConnectLocalBridge}
          onUseWorkspaceBridge={initWorkspaceBridge}
          onToggleOfflineMode={() => {
            setBridgeMode('offline');
            wsRef.current?.close();
          }}
          onSaveOfflineSnapshot={handleSaveOfflineSnapshot}
          onLoadOfflineSnapshot={handleLoadOfflineSnapshot}
          hasOfflineSnapshot={hasOfflineSnapshot}
          onImportPlan={handleImportPlan}
          onServerPlanActivated={handleServerPlanActivated}
          onDownloadZipPackage={async () => {
            const blob = await bridgeApi.downloadBridgePackage();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'KJL-AutoCAD-Plan-Intelligence-Package.zip';
            a.click();
            URL.revokeObjectURL(url);
          }}
          onTriggerExternalCadEvent={async (uuid) => {
            try {
              await bridgeApi.triggerExternalCadEdit(uuid, 10);
            } catch (err) {
              setSaveFeedback((err as Error).message);
              throw err;
            }
          }}
          onOpenPrintPdf={() => setPrintPdfOpen(true)}
        />
      )}

      <BottomDiagnosticsDrawer
        lang={prefs.language}
        plan={plan}
        diagnostics={plan.diagnostics}
        syncLogs={syncLogs}
      />

      <VisualCustomizerModal
        open={customizerOpen}
        lang={prefs.language}
        prefs={prefs}
        onUpdatePrefs={handleUpdatePrefs}
        onClose={() => setCustomizerOpen(false)}
      />

      <PrintPdfModal
        open={printPdfOpen}
        lang={prefs.language}
        plan={plan}
        zones={filteredZones.length > 0 ? filteredZones : plan.zones}
        prefs={prefs}
        onClose={() => setPrintPdfOpen(false)}
      />

      <ConflictResolutionModal
        lang={prefs.language}
        conflict={conflict}
        onCancel={() => setConflict(null)}
        onKeepServer={() => {
          if (!conflict) return;
          setPlan((prev) => ({
            ...prev,
            zones: prev.zones.map((z) =>
              z.uuid === conflict.zoneUuid
                ? {
                    ...z,
                    metadata: conflict.serverMetadata,
                    revision: conflict.serverRevision,
                  }
                : z
            ),
          }));
          setConflict(null);
          setSaveFeedback(
            prefs.language === 'fr'
              ? 'Révision AutoCAD conservée.'
              : 'Accepted latest AutoCAD revision.'
          );
        }}
        onForceLocal={async () => {
          if (!conflict) return;
          const c = conflict;
          setConflict(null);
          await handleSaveMetadata(
            c.zoneUuid,
            c.localMetadata,
            c.serverRevision,
            true,
            false
          );
        }}
      />
    </div>
  );
}
