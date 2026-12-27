import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FolderArchive,
  Layers,
  Play,
  PlugZap,
  Printer,
  RefreshCw,
  Rocket,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import { parseDxfToPlanDocument } from '../cad/dxfParser';
import {
  type GeometryValidationCase,
  runGeometryValidationSuite,
} from '../cad/geometryValidator';
import { t, type AppLanguage } from '../i18n/translations';
import { bridgeApi, type BridgeDeployStatus, type SyncStatusResponse } from '../services/bridgeClient';
import type { ExtractionFilterConfig, PlanDocument, VisualPreferences } from '../types/cad';
import {
  exportDetectionReportJson,
  exportPlanSvgWithLegend,
  exportWorkbookXlsx,
  exportZonesCsv,
} from '../utils/exportTools';
import { CollaborationAndHistoryPanel } from './CollaborationAndHistoryPanel';

interface BridgeAndValidationViewProps {
  lang: AppLanguage;
  prefs: VisualPreferences;
  plan: PlanDocument;
  bridgeMode: 'workspace' | 'local-autocad' | 'offline';
  wsStatus: 'connecting' | 'connected' | 'disconnected' | 'error';
  wsError: string | null;
  workspaceSessionReady: boolean;
  localBridgeUrl: string;
  localBridgeToken: string;
  onConnectLocalBridge: (
    url: string,
    token: string
  ) => Promise<{ ok: boolean; error?: string; activeDocument?: string }>;
  onUseWorkspaceBridge: () => Promise<{ ok: boolean; error?: string }>;
  onToggleOfflineMode: () => void;
  onSaveOfflineSnapshot: () => void;
  onLoadOfflineSnapshot: () => void;
  hasOfflineSnapshot: boolean;
  onImportPlan: (nextPlan: PlanDocument) => Promise<void>;
  onServerPlanActivated: (nextPlan: PlanDocument) => Promise<void>;
  onDownloadZipPackage: () => Promise<void>;
  onTriggerExternalCadEvent: (uuid: string) => Promise<void>;
  onOpenPrintPdf: () => void;
  /** Opens the "Importer DWG via Bridge" modal (DxfOut -> dxfParser flow). */
  onOpenDwgBridgeImport?: () => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to encode file as base64.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error.'));
    reader.readAsDataURL(file);
  });
}

export function BridgeAndValidationView({
  lang,
  prefs,
  plan,
  bridgeMode,
  wsStatus,
  wsError,
  workspaceSessionReady,
  localBridgeUrl,
  localBridgeToken,
  onConnectLocalBridge,
  onUseWorkspaceBridge,
  onToggleOfflineMode,
  onSaveOfflineSnapshot,
  onLoadOfflineSnapshot,
  hasOfflineSnapshot,
  onImportPlan,
  onServerPlanActivated,
  onDownloadZipPackage,
  onTriggerExternalCadEvent,
  onOpenPrintPdf,
  onOpenDwgBridgeImport,
}: BridgeAndValidationViewProps) {
  const dwgFileInputRef = useRef<HTMLInputElement | null>(null);
  const dxfFileInputRef = useRef<HTMLInputElement | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  const [urlInput, setUrlInput] = useState(localBridgeUrl || 'http://127.0.0.1:5080');
  const [tokenInput, setTokenInput] = useState(localBridgeToken);
  const [validationResults, setValidationResults] = useState<GeometryValidationCase[]>(() =>
    runGeometryValidationSuite()
  );
  const [cadImportStatus, setCadImportStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [jsonImportStatus, setJsonImportStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [importingDwg, setImportingDwg] = useState(false);
  const [readingActiveDwg, setReadingActiveDwg] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [selectedTestZoneUuid, setSelectedTestZoneUuid] = useState(
    plan.zones[0]?.uuid ?? ''
  );
  const [irSchemaText, setIrSchemaText] = useState<string>('');
  const [selectionCsText, setSelectionCsText] = useState<string>('');
  const [artifactTab, setArtifactTab] = useState<'snapshot' | 'schema' | 'csharp'>('schema');
  const [deployStatus, setDeployStatus] = useState<BridgeDeployStatus | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [demoEventError, setDemoEventError] = useState<string | null>(null);
  const [autoStartOpt, setAutoStartOpt] = useState(true);
  const [deployingBridge, setDeployingBridge] = useState(false);
  const [deployOutput, setDeployOutput] = useState<string | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [isRefreshingStatus, setIsRefreshingStatus] = useState(false);
  const [isConnectingLocal, setIsConnectingLocal] = useState(false);
  const [isAutoDetecting, setIsAutoDetecting] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [filterConfig, setFilterConfig] = useState<ExtractionFilterConfig>({
    layerPrefixes: ['DASH_'],
    strictLayerPrefixFilter: true,
    includeLockedLayers: true,
    includeFrozenLayers: false,
    includeHiddenLayers: false,
    includeXrefs: false,
    writeMissingUuidsToDictionary: false,
  });
  const [prefixInput, setPrefixInput] = useState('DASH_');
  const [savingFilter, setSavingFilter] = useState(false);
  const [filterStatus, setFilterStatus] = useState<{
    type: 'success' | 'local' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (localBridgeUrl) setUrlInput(localBridgeUrl);
  }, [localBridgeUrl]);

  useEffect(() => {
    setTokenInput(localBridgeToken);
  }, [localBridgeToken]);

  const refreshDeployStatus = async (options?: { silent?: boolean }) => {
    if (!options?.silent) setIsRefreshingStatus(true);
    try {
      if (bridgeMode === 'offline') {
        setSyncStatus(null);
        const s = workspaceSessionReady
          ? await bridgeApi.getBridgeDeployStatus().catch(() => null)
          : null;
        if (s) setDeployStatus(s);
        return s;
      }

      const [s, live, fRes] = await Promise.all([
        bridgeApi.getBridgeDeployStatus().catch(() => null),
        bridgeApi.getSyncStatus().catch(() => null),
        bridgeApi.getExtractionFilter().catch(() => null),
      ]);
      if (s) setDeployStatus(s);
      setSyncStatus(live);
      if (fRes?.filter) {
        setFilterConfig(fRes.filter);
        setPrefixInput(fRes.filter.layerPrefixes.join(', '));
      }
      return s;
    } finally {
      if (!options?.silent) setIsRefreshingStatus(false);
    }
  };

  useEffect(() => {
    if (!workspaceSessionReady) return;
    bridgeApi.getIrSchema().then(setIrSchemaText).catch(() => {});
    bridgeApi.getSelectionExporterSource().then(setSelectionCsText).catch(() => {});
  }, [workspaceSessionReady]);

  useEffect(() => {
    refreshDeployStatus({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeMode, localBridgeUrl, localBridgeToken, workspaceSessionReady, wsStatus]);

  const passedCount = useMemo(
    () => validationResults.filter((r) => r.passed).length,
    [validationResults]
  );

  const handleDwgUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.dwg')) {
      setCadImportStatus({
        type: 'error',
        message:
          lang === 'fr'
            ? 'Veuillez sélectionner un fichier .DWG valide.'
            : 'Please select a valid .DWG file.',
      });
      e.target.value = '';
      return;
    }

    setImportingDwg(true);
    setCadImportStatus(null);
    try {
      const base64 = await fileToBase64(file);
      const res = await bridgeApi.importDwgFile(file.name, base64);
      setCadImportStatus({
        type: 'success',
        message:
          lang === 'fr'
            ? `DWG « ${file.name} » lu via ${res.engine} : ${res.plan.zones.length} zones + ${res.plan.backgroundEntities.length} entités extraites.`
            : `Read DWG "${file.name}" via ${res.engine}: ${res.plan.zones.length} zones + ${res.plan.backgroundEntities.length} entities extracted.`,
      });
      await onServerPlanActivated(res.plan);
    } catch (err) {
      setCadImportStatus({
        type: 'error',
        message: (err as Error).message,
      });
    } finally {
      setImportingDwg(false);
      e.target.value = '';
    }
  };

  const handleReadActiveAutoCad = async () => {
    setReadingActiveDwg(true);
    setCadImportStatus(null);
    try {
      const res = await bridgeApi.readActiveAutoCadDwg();
      setCadImportStatus({
        type: 'success',
        message:
          lang === 'fr'
            ? `DWG actif « ${res.plan.document.name} » synchronisé depuis AutoCAD (${res.plan.zones.length} zones).`
            : `Synced active DWG "${res.plan.document.name}" from AutoCAD (${res.plan.zones.length} zones).`,
      });
      await onServerPlanActivated(res.plan);
    } catch (err) {
      setCadImportStatus({
        type: 'error',
        message: (err as Error).message,
      });
    } finally {
      setReadingActiveDwg(false);
    }
  };

  const handleDxfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.dxf')) {
      setCadImportStatus({
        type: 'error',
        message:
          lang === 'fr'
            ? 'Veuillez sélectionner un fichier .DXF valide.'
            : 'Please select a valid .DXF file.',
      });
      e.target.value = '';
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseDxfToPlanDocument(text, file.name);
      await onImportPlan(parsed);
      setCadImportStatus({
        type: 'success',
        message:
          lang === 'fr'
            ? `DXF « ${file.name} » analysé : ${parsed.zones.length} zones vectorielles extraites (${parsed.document.units}).`
            : `Parsed DXF "${file.name}": ${parsed.zones.length} closed vector zones extracted (${parsed.document.units}).`,
      });
    } catch (err) {
      setCadImportStatus({
        type: 'error',
        message: `DXF error: ${(err as Error).message}`,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) {
      setJsonImportStatus({
        type: 'error',
        message:
          lang === 'fr'
            ? 'Veuillez sélectionner un fichier .JSON conforme au contrat IR v1.0.'
            : 'Please select a valid .JSON Plan IR v1.0 file.',
      });
      e.target.value = '';
      return;
    }

    try {
      const text = (await file.text()).replace(/^\uFEFF/, '').trim();
      const parsed = JSON.parse(text) as PlanDocument;
      if (parsed.schemaVersion !== '1.0' || !Array.isArray(parsed.zones)) {
        throw new Error(
          lang === 'fr'
            ? 'Le fichier JSON ne respecte pas le contrat IR Schema v1.0.'
            : 'JSON does not match Schema v1.0 contract.'
        );
      }
      await onImportPlan(parsed);
      setJsonImportStatus({
        type: 'success',
        message:
          lang === 'fr'
            ? `Plan JSON « ${parsed.document.name} » chargé (${parsed.zones.length} zones).`
            : `Loaded JSON Plan "${parsed.document.name}" (${parsed.zones.length} zones).`,
      });
    } catch (err) {
      setJsonImportStatus({
        type: 'error',
        message: `JSON error: ${(err as Error).message}`,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(plan, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${plan.document.name.replace(/\.(dwg|dxf)$/i, '')}.kjl-plan.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleZipDownload = async () => {
    setDownloadingZip(true);
    try {
      await onDownloadZipPackage();
    } finally {
      setDownloadingZip(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#0B1120] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Title */}
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'bridgeTitle')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {lang === 'fr'
                ? 'Connectez AutoCAD 2015 / 2024–2027 sous Windows, importez directement vos fichiers .DWG / .DXF (séparés du JSON IR) ou téléchargez le package complet.'
                : 'Connect Windows AutoCAD 2015 / 2024–2027, import native .DWG / .DXF drawings separately from IR JSON, or download the complete package.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleZipDownload}
            disabled={downloadingZip}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <FolderArchive className="w-4 h-4" />
            <span>
              {downloadingZip
                ? lang === 'fr'
                  ? 'Création du ZIP...'
                  : 'Bundling ZIP...'
                : lang === 'fr'
                  ? 'Télécharger Package complet (C# + Electron + Plan)'
                  : 'Download Complete C# Plugin, Electron & Plan ZIP'}
            </span>
          </button>
        </div>

        {/* Row 1: Bridge Configuration + Import/Export */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Transport Bridge & Synchro temps réel' : 'Bridge Transport & Live Sync'}
              </h2>
              <div className="flex items-start gap-2">
                <div className="text-right space-y-0.5">
                  <div className="flex items-center justify-end gap-2 text-[11px] font-mono">
                    <span className="text-slate-500">Active: {bridgeMode}</span>
                    <span
                      className={
                        wsStatus === 'connected'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : wsStatus === 'connecting'
                            ? 'text-sky-600 dark:text-sky-400'
                            : wsStatus === 'error'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-400'
                      }
                      title={wsError || undefined}
                    >
                      WS:{' '}
                      {wsStatus === 'connected'
                        ? lang === 'fr'
                          ? 'connecté'
                          : 'connected'
                        : wsStatus === 'connecting'
                          ? lang === 'fr'
                            ? 'connexion...'
                            : 'connecting...'
                          : wsStatus === 'error'
                            ? lang === 'fr'
                              ? 'erreur'
                              : 'error'
                            : lang === 'fr'
                              ? 'hors ligne'
                              : 'offline'}
                    </span>
                  </div>
                  {bridgeMode === 'offline' ? (
                    <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400 block">
                      {lang === 'fr' ? 'Mode hors ligne' : 'Offline mode'}
                    </span>
                  ) : (
                    syncStatus && (
                      <span
                        className={`text-[11px] font-mono block ${
                          syncStatus.bridgeReachable
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                        title={syncStatus.autoCadError || undefined}
                      >
                        {syncStatus.bridgeReachable
                          ? `AutoCAD OK${syncStatus.autoCadActiveDocument ? ` · ${syncStatus.autoCadActiveDocument}` : ''} · ${syncStatus.autoCadSafetyMode ?? syncStatus.safetyMode}`
                          : syncStatus.activeSessionDetected
                            ? lang === 'fr'
                              ? 'Session AutoCAD détectée mais injoignable'
                              : 'AutoCAD session detected but unreachable'
                            : lang === 'fr'
                              ? 'AutoCAD déconnecté (App DB)'
                              : 'AutoCAD offline (App DB)'}
                      </span>
                    )
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => refreshDeployStatus()}
                  disabled={isRefreshingStatus}
                  title={lang === 'fr' ? 'Actualiser le statut' : 'Refresh status'}
                  aria-label={lang === 'fr' ? 'Actualiser le statut' : 'Refresh status'}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingStatus ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  setConnectionNotice(null);
                  const res = await onUseWorkspaceBridge();
                  if (res.ok) {
                    setConnectionNotice({
                      type: 'success',
                      message:
                        lang === 'fr'
                          ? 'Connecté au serveur Workspace (HTTP + WebSocket).'
                          : 'Connected to Workspace sync server (HTTP + WebSocket).',
                    });
                  } else {
                    setConnectionNotice({
                      type: 'error',
                      message: res.error || (lang === 'fr' ? 'Serveur Workspace inaccessible.' : 'Workspace server unreachable.'),
                    });
                  }
                }}
                className={`px-3 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                  bridgeMode === 'workspace'
                    ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {t(lang, 'workspaceBridge')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConnectionNotice(null);
                  setSyncStatus(null);
                  onToggleOfflineMode();
                }}
                className={`px-3 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                  bridgeMode === 'offline'
                    ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {t(lang, 'offlineMode')}
              </button>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'fr'
                  ? 'Connexion Bridge AutoCAD .NET local (STARTDASHBOARD)'
                  : 'Connect Local Windows AutoCAD .NET Bridge (STARTDASHBOARD)'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="http://127.0.0.1:5080"
                  className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Bearer session token"
                  className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isConnectingLocal || isAutoDetecting}
                  onClick={async () => {
                    setIsConnectingLocal(true);
                    setConnectionNotice(null);
                    try {
                      const res = await onConnectLocalBridge(urlInput, tokenInput);
                      if (res.ok) {
                        setConnectionNotice({
                          type: 'success',
                          message:
                            lang === 'fr'
                              ? `Connecté au Bridge AutoCAD${res.activeDocument ? ` (${res.activeDocument})` : ''}.`
                              : `Connected to local AutoCAD Bridge${res.activeDocument ? ` (${res.activeDocument})` : ''}.`,
                        });
                      } else {
                        setConnectionNotice({
                          type: 'error',
                          message:
                            res.error ||
                            (lang === 'fr'
                              ? 'Échec de connexion au Bridge AutoCAD local.'
                              : 'Failed to connect to local AutoCAD Bridge.'),
                        });
                      }
                    } finally {
                      setIsConnectingLocal(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-50 cursor-pointer"
                >
                  {isConnectingLocal
                    ? lang === 'fr'
                      ? 'Connexion...'
                      : 'Connecting...'
                    : lang === 'fr'
                      ? 'Connecter au Bridge C#'
                      : 'Connect to Local C# Bridge'}
                </button>
                <button
                  type="button"
                  disabled={isAutoDetecting || isConnectingLocal}
                  onClick={async () => {
                    setIsAutoDetecting(true);
                    setConnectionNotice(null);
                    try {
                      const status = await refreshDeployStatus({ silent: true });
                      if (!status) {
                        setConnectionNotice({
                          type: 'error',
                          message:
                            lang === 'fr'
                              ? 'Impossible d’interroger le serveur local pour détecter une session AutoCAD.'
                              : 'Unable to query local server to discover an AutoCAD session.',
                        });
                        return;
                      }
                      if (!status.isWindows) {
                        setConnectionNotice({
                          type: 'info',
                          message:
                            lang === 'fr'
                              ? 'L’auto-détection locale nécessite Windows avec le serveur lancé sur le même PC (npm run dev).'
                              : 'Local auto-detection requires Windows with the app server running locally (npm run dev).',
                        });
                        return;
                      }
                      const session = status.activeSession;
                      if (!session?.hasToken || !session?.url) {
                        setConnectionNotice({
                          type: 'info',
                          message:
                            lang === 'fr'
                              ? 'Aucune session AutoCAD active détectée. Lancez AutoCAD (ou exécutez STARTDASHBOARD).'
                              : 'No active AutoCAD Bridge session detected. Start AutoCAD (or run STARTDASHBOARD).',
                        });
                        return;
                      }
                      setUrlInput(session.url);
                      if (session.reachable === false) {
                        setConnectionNotice({
                          type: 'error',
                          message:
                            session.error ||
                            (lang === 'fr'
                              ? `Session trouvée (${session.url}) mais AutoCAD ne répond plus. Relancez STARTDASHBOARD.`
                              : `Session found (${session.url}) but AutoCAD is not responding. Re-run STARTDASHBOARD.`),
                        });
                        return;
                      }
                      const res = await onUseWorkspaceBridge();
                      if (res.ok) {
                        setConnectionNotice({
                          type: 'success',
                          message:
                            lang === 'fr'
                              ? `Session AutoCAD détectée (${session.url}${session.dwg ? ` · ${session.dwg}` : ''}). Le serveur local relaie désormais les appels de façon sécurisée (token conservé côté serveur).`
                              : `AutoCAD session detected (${session.url}${session.dwg ? ` · ${session.dwg}` : ''}). The local server now proxies requests securely (token kept server-side).`,
                        });
                      } else {
                        setConnectionNotice({
                          type: 'error',
                          message:
                            res.error ||
                            (lang === 'fr'
                              ? 'Session trouvée mais le relais serveur Workspace a échoué.'
                              : 'Session found but workspace server proxy connection failed.'),
                        });
                      }
                    } finally {
                      setIsAutoDetecting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 disabled:opacity-50 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {isAutoDetecting
                      ? lang === 'fr'
                        ? 'Détection...'
                        : 'Detecting...'
                      : lang === 'fr'
                        ? 'Auto-détecter session AutoCAD'
                        : 'Auto-Detect AutoCAD Session'}
                  </span>
                </button>
              </div>
              {connectionNotice && (
                <p
                  className={`text-[11px] rounded px-2.5 py-1.5 border ${
                    connectionNotice.type === 'error'
                      ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60'
                      : connectionNotice.type === 'success'
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60'
                        : 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900/60'
                  }`}
                >
                  {connectionNotice.message}
                </p>
              )}
              {wsStatus === 'error' && wsError && !connectionNotice && (
                <p className="text-[11px] rounded px-2.5 py-1.5 border text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60">
                  {wsError}
                </p>
              )}
            </div>

            {/* Automatic .bundle Deployment */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {lang === 'fr'
                    ? 'Déploiement automatique AutoCAD (.bundle — sans NETLOAD manuel)'
                    : 'Automatic AutoCAD .bundle Deployment (Zero manual NETLOAD)'}
                </div>
                {deployStatus?.installed && (
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    {lang === 'fr' ? 'Installé' : 'Installed'} ({deployStatus.installedVersions.join(', ')})
                  </span>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoStartOpt}
                  onChange={(e) => setAutoStartOpt(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                />
                <span>
                  {lang === 'fr'
                    ? 'Démarrer automatiquement le Bridge à l’ouverture d’AutoCAD (AutoStart)'
                    : 'Auto-start local Bridge when AutoCAD opens (AutoStart)'}
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={deployingBridge || (deployStatus !== null && !deployStatus.isWindows)}
                  onClick={async () => {
                    setDeployingBridge(true);
                    setDeployError(null);
                    setDeployOutput(null);
                    try {
                      const res = await bridgeApi.deployAutoCadBridge(autoStartOpt);
                      setDeployStatus(res);
                      setDeployOutput(res.output);
                      await refreshDeployStatus({ silent: true });
                    } catch (err) {
                      setDeployError((err as Error).message);
                    } finally {
                      setDeployingBridge(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-45 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>
                    {deployingBridge
                      ? lang === 'fr'
                        ? 'Compilation & déploiement...'
                        : 'Building & deploying...'
                      : lang === 'fr'
                        ? 'Déployer dans AutoCAD (2015, 2024–2027)'
                        : 'Auto-Deploy to AutoCAD (2015, 2024–2027)'}
                  </span>
                </button>

                {deployStatus?.installed && (
                  <button
                    type="button"
                    disabled={deployingBridge}
                    onClick={async () => {
                      setDeployingBridge(true);
                      setDeployError(null);
                      try {
                        const res = await bridgeApi.uninstallAutoCadBridge();
                        setDeployStatus(res);
                        setDeployOutput(res.output);
                        await refreshDeployStatus({ silent: true });
                      } catch (err) {
                        setDeployError((err as Error).message);
                      } finally {
                        setDeployingBridge(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{lang === 'fr' ? 'Désinstaller' : 'Uninstall'}</span>
                  </button>
                )}
              </div>

              {deployStatus && !deployStatus.isWindows && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'fr'
                    ? 'Exécutez l’app en local sur Windows (npm run dev) ou lancez : npm run bridge:deploy'
                    : 'Run the app locally on Windows (npm run dev) or execute: npm run bridge:deploy'}
                </p>
              )}

              {deployError && (
                <pre className="text-[11px] font-mono text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded p-2 overflow-x-auto max-h-60 whitespace-pre-wrap">
                  {deployError}
                </pre>
              )}

              {deployOutput && (
                <pre className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded p-2 overflow-x-auto max-h-60 whitespace-pre-wrap">
                  {deployOutput}
                </pre>
              )}
            </div>

            {/* Configurable Extraction Filter (DASH_ / Layer States / UUID Persistence) */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {lang === 'fr'
                    ? 'Filtre d’extraction AutoCAD (DASH_ / Calques)'
                    : 'AutoCAD Extraction Filter (DASH_ / Layers)'}
                </div>
                <span className="text-[10px] font-mono text-slate-400">
                  {filterConfig.strictLayerPrefixFilter ? 'STRICT' : 'ALL'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={prefixInput}
                  onChange={(e) => setPrefixInput(e.target.value)}
                  placeholder="DASH_, ZONE_"
                  aria-label={lang === 'fr' ? 'Préfixes de calques' : 'Layer prefixes'}
                  className="flex-1 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={savingFilter || bridgeMode === 'offline'}
                  onClick={async () => {
                    setSavingFilter(true);
                    setFilterStatus(null);
                    try {
                      const prefixes = prefixInput
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const next: ExtractionFilterConfig = {
                        ...filterConfig,
                        layerPrefixes: prefixes,
                      };
                      const res = await bridgeApi.setExtractionFilter(next);
                      setFilterConfig(res.filter);
                      setPrefixInput(res.filter.layerPrefixes.join(', '));
                      if (res.plan) {
                        await onServerPlanActivated(res.plan);
                      }
                      setFilterStatus({
                        type: res.autoCadSynced ? 'success' : 'local',
                        message: res.autoCadSynced
                          ? lang === 'fr'
                            ? `Filtre appliqué et plan ré-extrait depuis AutoCAD (${res.plan?.zones.length ?? plan.zones.length} zones).`
                            : `Filter applied and plan re-extracted from AutoCAD (${res.plan?.zones.length ?? plan.zones.length} zones).`
                          : lang === 'fr'
                            ? 'Filtre enregistré en local (AutoCAD non connecté) — sera appliqué à la prochaine connexion.'
                            : 'Filter saved locally (AutoCAD offline) — will apply on next connection.',
                      });
                    } catch (err) {
                      setFilterStatus({
                        type: 'error',
                        message: (err as Error).message,
                      });
                    } finally {
                      setSavingFilter(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-45 whitespace-nowrap cursor-pointer"
                >
                  {savingFilter
                    ? lang === 'fr'
                      ? 'Application...'
                      : 'Applying...'
                    : lang === 'fr'
                      ? 'Appliquer'
                      : 'Apply'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={filterConfig.strictLayerPrefixFilter}
                    onChange={(e) =>
                      setFilterConfig((prev) => ({
                        ...prev,
                        strictLayerPrefixFilter: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                  />
                  <span>
                    {lang === 'fr' ? 'Préfixe strict (repli auto)' : 'Strict prefix (auto fallback)'}
                  </span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={filterConfig.includeLockedLayers}
                    onChange={(e) =>
                      setFilterConfig((prev) => ({
                        ...prev,
                        includeLockedLayers: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                  />
                  <span>{lang === 'fr' ? 'Calques verrouillés' : 'Locked layers'}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={filterConfig.includeFrozenLayers}
                    onChange={(e) =>
                      setFilterConfig((prev) => ({
                        ...prev,
                        includeFrozenLayers: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                  />
                  <span>{lang === 'fr' ? 'Calques gelés' : 'Frozen layers'}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={filterConfig.includeHiddenLayers}
                    onChange={(e) =>
                      setFilterConfig((prev) => ({
                        ...prev,
                        includeHiddenLayers: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                  />
                  <span>{lang === 'fr' ? 'Calques masqués' : 'Hidden layers'}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer select-none sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={filterConfig.writeMissingUuidsToDictionary}
                    onChange={(e) =>
                      setFilterConfig((prev) => ({
                        ...prev,
                        writeMissingUuidsToDictionary: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
                  />
                  <span>
                    {lang === 'fr'
                      ? 'Écrire les UUID manquants dans Extension Dictionary (XRecord)'
                      : 'Write missing UUIDs to Extension Dictionary (XRecord)'}
                  </span>
                </label>
              </div>

              {filterStatus && (
                <p
                  className={`text-[11px] rounded px-2.5 py-1.5 border ${
                    filterStatus.type === 'error'
                      ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900'
                      : filterStatus.type === 'success'
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                        : 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900'
                  }`}
                >
                  {filterStatus.message}
                </p>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {lang === 'fr'
                    ? '[DÉMO] Simulation push CAD → React (non réel)'
                    : '[DEMO] Simulated CAD → React Push (non-live)'}
                </div>
                {plan.document.sourceType === 'LIVE_AUTOCAD' && (
                  <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                    {lang === 'fr' ? 'Désactivé sur DWG réel' : 'Disabled on live DWG'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={selectedTestZoneUuid}
                  onChange={(e) => setSelectedTestZoneUuid(e.target.value)}
                  className="flex-1 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                >
                  {plan.zones.map((z) => (
                    <option key={z.uuid} value={z.uuid}>
                      {z.code} (#{z.handle}) — Rev {z.revision} ({z.metadata.progress}%)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={
                    !selectedTestZoneUuid ||
                    bridgeMode === 'offline' ||
                    plan.document.sourceType === 'LIVE_AUTOCAD'
                  }
                  onClick={async () => {
                    setDemoEventError(null);
                    try {
                      await onTriggerExternalCadEvent(selectedTestZoneUuid);
                    } catch (err) {
                      setDemoEventError((err as Error).message);
                    }
                  }}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  {lang === 'fr' ? '[DÉMO] +10% Push' : '[DEMO] +10% Push'}
                </button>
              </div>
              {demoEventError && (
                <p className="text-[11px] text-red-600 dark:text-red-400">{demoEventError}</p>
              )}
            </div>
          </div>

          {/* Separated CAD Import (.DWG / .DXF) vs JSON Import & Professional Exports */}
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-5">
            {/* Section 1: Native CAD Import (.DWG & .DXF) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>
                    {lang === 'fr'
                      ? 'Import CAD natif (.DWG AutoCAD Bridge & .DXF)'
                      : 'Native CAD Import (.DWG AutoCAD Bridge & .DXF)'}
                  </span>
                </h2>
                <span className="text-[11px] font-mono text-slate-400">.DWG · .DXF</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {lang === 'fr'
                  ? 'Le format .DWG est lu nativement par la DLL .bundle (AutoCAD ouvert ou accoreconsole.exe). « Importer DWG via Bridge » convertit le DWG actif (ou un fichier choisi) en DXF temporaire via Database.DxfOut puis l’analyse immédiatement (calques, textes, poignées et unités conservés). Le format .DXF ASCII est analysé sans AutoCAD.'
                  : 'Binary .DWG files are decoded natively via the .bundle DLL (live AutoCAD or accoreconsole.exe). "Import DWG via Bridge" converts the active DWG (or a chosen file) into a temporary DXF via Database.DxfOut and parses it immediately (layers, texts, handles and units preserved). ASCII .DXF files are parsed standalone.'}
              </p>

              <div className="flex flex-wrap gap-2">
                {onOpenDwgBridgeImport && (
                  <button
                    type="button"
                    disabled={importingDwg || readingActiveDwg}
                    onClick={onOpenDwgBridgeImport}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    <PlugZap className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'fr' ? 'Importer DWG via Bridge' : 'Import DWG via Bridge'}
                    </span>
                  </button>
                )}

                <input
                  ref={dwgFileInputRef}
                  type="file"
                  accept=".dwg"
                  onChange={handleDwgUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importingDwg || readingActiveDwg}
                  onClick={() => dwgFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {importingDwg
                      ? lang === 'fr'
                        ? 'Lecture .DWG en cours...'
                        : 'Reading .DWG...'
                      : lang === 'fr'
                        ? 'Importer .DWG (Bridge DLL)'
                        : 'Import .DWG (Bridge DLL)'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={readingActiveDwg || importingDwg}
                  onClick={handleReadActiveAutoCad}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {readingActiveDwg
                      ? lang === 'fr'
                        ? 'Extraction AutoCAD...'
                        : 'Extracting...'
                      : lang === 'fr'
                        ? 'Lire DWG ouvert dans AutoCAD'
                        : 'Read Open DWG from AutoCAD'}
                  </span>
                </button>

                <input
                  ref={dxfFileInputRef}
                  type="file"
                  accept=".dxf"
                  onChange={handleDxfUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => dxfFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{lang === 'fr' ? 'Importer .DXF' : 'Import .DXF'}</span>
                </button>
              </div>

              {cadImportStatus && (
                <p
                  className={`text-xs rounded px-3 py-2 border whitespace-pre-wrap ${
                    cadImportStatus.type === 'error'
                      ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900'
                      : 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900'
                  }`}
                >
                  {cadImportStatus.message}
                </p>
              )}
            </div>

            {/* Section 2: Strictly Separated JSON IR v1.0 Import / Export */}
            <div className="pt-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'fr'
                    ? 'Échange JSON (Contrat IR Schema v1.0)'
                    : 'JSON Exchange (IR Schema v1.0 Contract)'}
                </div>
                <span className="text-[11px] font-mono text-slate-400">.JSON</span>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  ref={jsonFileInputRef}
                  type="file"
                  accept=".json"
                  onChange={handleJsonUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => jsonFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{lang === 'fr' ? 'Importer .JSON (Plan IR)' : 'Import .JSON (Plan IR)'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t(lang, 'exportJson')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportDetectionReportJson(plan, prefs)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'fr' ? 'Rapport Audit JSON' : 'Audit Report JSON'}</span>
                </button>
              </div>

              {jsonImportStatus && (
                <p
                  className={`text-xs rounded px-3 py-2 border ${
                    jsonImportStatus.type === 'error'
                      ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900'
                      : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900'
                  }`}
                >
                  {jsonImportStatus.message}
                </p>
              )}
            </div>

            {/* Section 3: Professional Exports */}
            <div className="pt-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {lang === 'fr' ? 'Exports professionnels' : 'Professional Deliverables'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => exportZonesCsv(plan, plan.zones, prefs)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t(lang, 'exportCsv')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportWorkbookXlsx(plan, plan.zones, prefs)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{t(lang, 'exportXlsx')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportPlanSvgWithLegend(plan, plan.zones, prefs, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>{t(lang, 'exportSvg')}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenPrintPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t(lang, 'exportPdf')}</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'fr' ? 'Sauvegarde locale navigateur' : 'Local Browser Snapshot Recovery'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onSaveOfflineSnapshot}
                  className="px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                >
                  {lang === 'fr' ? 'Enregistrer snapshot' : 'Save Snapshot Locally'}
                </button>
                <button
                  type="button"
                  disabled={!hasOfflineSnapshot}
                  onClick={onLoadOfflineSnapshot}
                  className="px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-40 cursor-pointer"
                >
                  {lang === 'fr' ? 'Restaurer snapshot' : 'Restore Saved Snapshot'}
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'fr' ? 'Commandes AutoCAD .NET incluses' : 'Included C# AutoCAD .NET Commands'}
              </div>
              <div className="font-mono text-[11px] leading-relaxed">
                STARTDASHBOARD · STOPDASHBOARD · SYNCDASHBOARD · DASHSAFETYMODE · DASHFILTER · SELECTZONE · SHOWZONE · EXPORTPLANJSON · EXPORTPLANJSONTO · EXPORTSELECTEDJSON · DASHSTATUS · VALIDATEDASH
              </div>
            </div>
          </div>
        </div>

        {/* Row 2: Automated Geometry Validation Suite */}
        <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr'
                  ? `Suite de validation géométrique analytique (${passedCount}/${validationResults.length})`
                  : `Automated Geometry Engine Validation Suite (${passedCount}/${validationResults.length} Passed)`}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setValidationResults(runGeometryValidationSuite())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{lang === 'fr' ? 'Relancer tests' : 'Re-Run Validation'}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500">
                  <th className="text-left font-medium px-4 py-2.5">Test</th>
                  <th className="text-left font-medium px-4 py-2.5">CAD Entity</th>
                  <th className="text-right font-medium px-4 py-2.5">Expected</th>
                  <th className="text-right font-medium px-4 py-2.5">Computed</th>
                  <th className="text-right font-medium px-4 py-2.5">Δ</th>
                  <th className="text-right font-medium px-4 py-2.5">Perim</th>
                  <th className="text-left font-medium px-4 py-2.5">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                {validationResults.map((tc) => (
                  <tr key={tc.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {tc.id} — {tc.name}
                      </div>
                      <div className="text-[11px] text-slate-500">{tc.notes}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {tc.entityType}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {tc.expectedArea.toFixed(4)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {tc.computedArea.toFixed(4)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {tc.areaError.toFixed(6)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {tc.computedPerimeter.toFixed(4)}
                    </td>
                    <td className="px-4 py-2.5">
                      {tc.passed ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400">
                          <XCircle className="w-3.5 h-3.5" />
                          Fail
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Row 3: Formal IR Schema, C# Selection Exporter & Live Contract Inspector */}
        <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Intermediate Representation & C# Selection Plugin
              </h2>
              <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-900 rounded border border-slate-200 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setArtifactTab('schema')}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    artifactTab === 'schema'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  kjl-cad-ir.schema.json
                </button>
                <button
                  type="button"
                  onClick={() => setArtifactTab('csharp')}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    artifactTab === 'csharp'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  SelectionExporter.cs
                </button>
                <button
                  type="button"
                  onClick={() => setArtifactTab('snapshot')}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    artifactTab === 'snapshot'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Live IR Snapshot
                </button>
              </div>
            </div>
          </div>

          <pre className="p-4 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-80">
            {artifactTab === 'schema'
              ? irSchemaText || 'Loading formal JSON Schema Draft 2020-12...'
              : artifactTab === 'csharp'
                ? selectionCsText || 'Loading C# SelectionExporter source...'
                : JSON.stringify(
                    {
                      schemaVersion: plan.schemaVersion,
                      projectId: plan.projectId,
                      document: plan.document,
                      viewBox: plan.viewBox,
                      sampleZone: plan.zones[0]
                        ? {
                            uuid: plan.zones[0].uuid,
                            handle: plan.zones[0].handle,
                            entityType: plan.zones[0].entityType,
                            layer: plan.zones[0].layer,
                            area: plan.zones[0].area,
                            perimeter: plan.zones[0].perimeter,
                            measurementUnit: plan.zones[0].measurementUnit,
                            hasBulgeSegments: plan.zones[0].hasBulgeSegments,
                            geometry: plan.zones[0].geometry,
                            metadata: plan.zones[0].metadata,
                            revision: plan.zones[0].revision,
                          }
                        : null,
                    },
                    null,
                    2
                  )}
          </pre>
        </div>

        <CollaborationAndHistoryPanel
          lang={lang}
          plan={plan}
          extractionFilter={filterConfig}
          onPlanUpdated={(nextPlan) => {
            void onServerPlanActivated(nextPlan);
          }}
          onNotify={(message, tone) => {
            setFilterStatus({
              type: tone === 'error' ? 'error' : tone === 'success' ? 'success' : 'local',
              message,
            });
          }}
        />
      </div>
    </div>
  );
}
