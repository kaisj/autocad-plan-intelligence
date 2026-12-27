import type {
  CadDiagnostic,
  ClassificationRule,
  ExtractionFilterConfig,
  LocalTeamProfile,
  LotEntity,
  PlanDocument,
  PlanSnapshot,
  PlanSnapshotSummary,
  SyncLogEntry,
  SyncMode,
  ValidationStatus,
  VisualPreferences,
  ZoneEntity,
  ZoneMetadata,
  ZoneStatus,
} from '../types/cad';

export interface DocumentSummary {
  id: string;
  name: string;
  projectName: string;
  units: string;
  revision: number;
  zoneCount: number;
  sourceType: string;
}

export interface SyncStatusResponse {
  bridgeReachable: boolean;
  activeSessionDetected?: boolean;
  autoCadActiveDocument: string | null;
  autoCadDocumentId: string | null;
  autoCadSafetyMode: SyncMode | null;
  autoCadRevision: number | null;
  autoCadLastSyncedAt: string | null;
  autoCadError?: string | null;
  safetyMode: SyncMode;
  activeDocumentId: string;
  activeDocumentName: string;
  documentRevision: number;
  sourceType: string;
}

export interface LocalBridgeHealthResult {
  ok: boolean;
  status: number;
  bridge?: string;
  bridgeActive?: boolean;
  activeDocument?: string | null;
  safetyMode?: SyncMode;
  capabilities?: string[];
  authValid?: boolean;
  error?: string;
}

/** Options for the "Importer DWG via Bridge" DXF round-trip export. */
export interface ImportDwgViaBridgeOptions {
  /** "active" = DWG currently open in AutoCAD; "path" = .dwg file on the Windows workstation. */
  source: 'active' | 'path';
  /** Absolute Windows path to the .dwg file (required when source is "path"). */
  sourcePath?: string;
  /** Open/activate the file in AutoCAD first (path mode only, leaves session untouched by default). */
  openInAutoCad?: boolean;
  /** Open read-only in AutoCAD (default true, path mode with openInAutoCad). */
  readOnly?: boolean;
}

/** DXF produced by the Bridge (Database.DxfOut), ready for dxfParser.ts. */
export interface DwgViaBridgeExport {
  dxfBase64: string;
  fileName: string;
  source: 'active' | 'path';
  activeDocument: string | null;
  dxfBytes?: number;
}

const BRIDGE_DEPLOY_HINT_CLIENT =
  'Bridge AutoCAD trop ancien ou endpoint absent : fermez AutoCAD puis exécutez « npm run bridge:deploy » pour déployer la DLL à jour.';

export interface BridgeEndpointConfig {
  mode: 'workspace' | 'local-autocad' | 'offline';
  baseUrl: string;
  token: string;
}

export class ConflictError extends Error {
  serverRevision: number;
  serverMetadata: ZoneMetadata;
  constructor(message: string, serverRevision: number, serverMetadata: ZoneMetadata) {
    super(message);
    this.name = 'ConflictError';
    this.serverRevision = serverRevision;
    this.serverMetadata = serverMetadata;
  }
}

export class BridgeApiClient {
  private workspaceToken = '';
  private sessionBootstrapPromise: Promise<{
    token: string;
    safetyMode: SyncMode;
    activeDocumentId: string;
    preferences?: VisualPreferences;
  }> | null = null;
  private config: BridgeEndpointConfig = {
    mode: 'workspace',
    baseUrl: '',
    token: '',
  };

  setConfig(next: BridgeEndpointConfig) {
    this.config = next;
  }

  getConfig(): BridgeEndpointConfig {
    return this.config;
  }

  private url(path: string): string {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    return `${base}${path}`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.token) {
      h['Authorization'] = `Bearer ${this.config.token}`;
    }
    return h;
  }

  private workspaceHeaders(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const tok = this.workspaceToken || (this.config.mode === 'workspace' ? this.config.token : '');
    if (tok) {
      h['Authorization'] = `Bearer ${tok}`;
    }
    return h;
  }

  private async ensureWorkspaceToken(): Promise<void> {
    if (this.workspaceToken) return;
    await this.fetchWorkspaceSessionInternal();
  }

  private async fetchWorkspaceSessionInternal(): Promise<{
    token: string;
    safetyMode: SyncMode;
    activeDocumentId: string;
    preferences?: VisualPreferences;
  }> {
    if (!this.sessionBootstrapPromise) {
      this.sessionBootstrapPromise = (async () => {
        const desktop = (window as unknown as {
          kjlDesktop?: { getSessionToken?: () => Promise<string> };
        }).kjlDesktop;

        if (desktop?.getSessionToken) {
          const token = await desktop.getSessionToken();
          this.workspaceToken = token;
          const headers = { Authorization: `Bearer ${token}` };
          const [syncRes, prefsRes] = await Promise.all([
            fetch('/api/sync-status', { headers, signal: AbortSignal.timeout(5000) }),
            fetch('/api/preferences', { headers, signal: AbortSignal.timeout(5000) }),
          ]);
          if (!syncRes.ok) {
            throw new Error(`Failed to initialize desktop bridge session (HTTP ${syncRes.status}).`);
          }
          const syncData = (await syncRes.json()) as SyncStatusResponse;
          const preferences = prefsRes.ok ? ((await prefsRes.json()) as VisualPreferences) : undefined;
          return {
            token,
            safetyMode: syncData.safetyMode,
            activeDocumentId: syncData.activeDocumentId,
            preferences,
          };
        }

        const res = await fetch('/api/session', {
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          throw new Error(`Failed to initialize bridge session (HTTP ${res.status}).`);
        }
        const data = await res.json();
        this.workspaceToken = data.token;
        return data;
      })().finally(() => {
        this.sessionBootstrapPromise = null;
      });
    }
    return this.sessionBootstrapPromise;
  }

  async bootstrapWorkspaceSession(): Promise<{
    token: string;
    safetyMode: SyncMode;
    activeDocumentId: string;
    preferences?: VisualPreferences;
  }> {
    const data = await this.fetchWorkspaceSessionInternal();
    this.config = {
      mode: 'workspace',
      baseUrl: '',
      token: data.token,
    };
    return data;
  }

  async getWsTicket(): Promise<string> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/ws-ticket', {
      method: 'POST',
      headers: this.workspaceHeaders(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`Failed to obtain WebSocket ticket (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { ticket?: string };
    if (!data.ticket) {
      throw new Error('Server returned an empty WebSocket ticket.');
    }
    return data.ticket;
  }

  async probeLocalBridgeHealth(
    rawUrl: string,
    token?: string,
    timeoutMs = 2500
  ): Promise<LocalBridgeHealthResult> {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, status: 0, error: 'URL invalide (utilisez http://127.0.0.1:5080).' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, status: 0, error: 'Le protocole doit être http:// ou https://.' };
    }
    const baseUrl = parsed.origin;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      const healthData = (await healthRes.json().catch(() => ({}))) as {
        bridge?: string;
        bridgeActive?: boolean;
        activeDocument?: string | null;
        safetyMode?: SyncMode;
        capabilities?: string[];
        error?: string;
      };
      if (!healthRes.ok) {
        return {
          ok: false,
          status: healthRes.status,
          error: healthData.error || `HTTP ${healthRes.status} on /api/health`,
        };
      }

      const capabilities = Array.isArray(healthData.capabilities)
        ? (healthData.capabilities as string[])
        : undefined;

      if (token) {
        const authRes = await fetch(`${baseUrl}/api/sync-status`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (authRes.status === 401) {
          return {
            ok: false,
            status: 401,
            bridge: healthData.bridge,
            bridgeActive: healthData.bridgeActive,
            activeDocument: healthData.activeDocument ?? null,
            safetyMode: healthData.safetyMode,
            authValid: false,
            error: 'Token de session refusé (401 Unauthorized). Vérifiez le token affiché par STARTDASHBOARD.',
          };
        }
        if (!authRes.ok) {
          return {
            ok: false,
            status: authRes.status,
            bridge: healthData.bridge,
            authValid: false,
            error: `Erreur d'authentification /api/sync-status (HTTP ${authRes.status}).`,
          };
        }
      }

      return {
        ok: true,
        status: healthRes.status,
        bridge: healthData.bridge,
        bridgeActive: healthData.bridgeActive,
        activeDocument: healthData.activeDocument ?? null,
        safetyMode: healthData.safetyMode,
        capabilities,
        authValid: token ? true : undefined,
      };
    } catch (err) {
      const isHttpsMixed =
        typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        parsed.protocol === 'http:';
      const msg = (err as Error).message || 'Network error';
      return {
        ok: false,
        status: 0,
        error: isHttpsMixed
          ? `Impossible de joindre ${baseUrl} depuis une page HTTPS (contenu mixte bloqué ou Bridge non démarré). Lancez l'app en local (npm run dev).`
          : `Impossible de joindre ${baseUrl} (${msg}).`,
      };
    }
  }

  async updatePreferences(patch: Partial<VisualPreferences>): Promise<VisualPreferences> {
    const res = await fetch(this.url('/api/preferences'), {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('Failed to persist preferences.');
    return res.json();
  }

  async getDocuments(): Promise<{ activeDocumentId: string; documents: DocumentSummary[] }> {
    const res = await fetch(this.url('/api/documents'), { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to load drawings list.');
    return res.json();
  }

  async switchDocument(documentId: string): Promise<{ plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/documents/switch'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ documentId }),
    });
    if (!res.ok) throw new Error('Failed to switch active drawing.');
    return res.json();
  }

  async importPlan(plan: PlanDocument): Promise<{ plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/documents/import'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(plan),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to import plan.');
    }
    return res.json();
  }

  async getPlan(): Promise<PlanDocument> {
    const res = await fetch(this.url('/api/plan'), { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to fetch extracted plan.');
    return res.json();
  }

  async getSyncStatus(): Promise<SyncStatusResponse> {
    const res = await fetch(this.url('/api/sync-status'), {
      headers: this.headers(),
      signal: AbortSignal.timeout(4000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error((data.error as string) || `Failed to check sync status (HTTP ${res.status}).`);
    }
    // Normalize direct C# AutoCAD Bridge shape vs Express workspace proxy shape
    if ('bridgeActive' in data && !('bridgeReachable' in data)) {
      const safetyMode = (data.safetyMode as SyncMode | undefined) ?? 'READ_ONLY';
      const activeDoc = (data.activeDocument as string | null | undefined) ?? null;
      const docId = (data.documentId as string | null | undefined) ?? '';
      const docRev = typeof data.documentRevision === 'number' ? data.documentRevision : 0;
      const lastSynced = (data.lastSyncedAt as string | null | undefined) ?? null;
      return {
        bridgeReachable: Boolean(data.bridgeActive),
        activeSessionDetected: true,
        autoCadActiveDocument: activeDoc,
        autoCadDocumentId: docId || null,
        autoCadSafetyMode: safetyMode,
        autoCadRevision: docRev,
        autoCadLastSyncedAt: lastSynced,
        autoCadError: null,
        safetyMode,
        activeDocumentId: docId,
        activeDocumentName: activeDoc ?? '',
        documentRevision: docRev,
        sourceType: 'LIVE_AUTOCAD',
      };
    }
    return data as unknown as SyncStatusResponse;
  }

  async triggerFullSync(): Promise<{
    plan?: PlanDocument;
    log?: SyncLogEntry;
    confirmedByAutoCAD?: boolean;
    syncedFrom?: string;
  }> {
    const res = await fetch(this.url('/api/sync'), {
      method: 'POST',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Full synchronization failed.');
    }
    if (data.schemaVersion === '1.0') {
      return { plan: data as PlanDocument, confirmedByAutoCAD: true, syncedFrom: 'LIVE_AUTOCAD' };
    }
    return data;
  }

  async setSafetyMode(mode: SyncMode): Promise<{
    safetyMode: SyncMode;
    autoCadSynced?: boolean;
    autoCadMessage?: string;
    log?: SyncLogEntry;
  }> {
    const res = await fetch(this.url('/api/safety-mode'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to update safety mode.');
    return data;
  }

  async getExtractionFilter(): Promise<{
    filter: ExtractionFilterConfig;
    autoCadSynced?: boolean;
  }> {
    const res = await fetch(this.url('/api/extraction-filter'), {
      headers: this.headers(),
      signal: AbortSignal.timeout(4000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load extraction filter.');
    if (Array.isArray(data.layerPrefixes)) {
      return { filter: data as ExtractionFilterConfig, autoCadSynced: true };
    }
    return data;
  }

  async setExtractionFilter(filter: ExtractionFilterConfig): Promise<{
    filter: ExtractionFilterConfig;
    autoCadSynced?: boolean;
    autoCadMessage?: string;
    plan?: PlanDocument;
    log?: SyncLogEntry;
  }> {
    const res = await fetch(this.url('/api/extraction-filter'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(filter),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to update extraction filter.');
    return data;
  }

  async zoomZoneInAutoCAD(uuid: string): Promise<{
    ok: boolean;
    confirmedByAutoCAD?: boolean;
    error?: string;
    log?: SyncLogEntry;
  }> {
    const res = await fetch(this.url(`/api/zoom/${encodeURIComponent(uuid)}`), {
      method: 'POST',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to zoom to zone in AutoCAD.');
    return data;
  }

  async selectZoneInAutoCAD(uuid: string): Promise<{
    ok: boolean;
    confirmedByAutoCAD?: boolean;
    error?: string;
    log?: SyncLogEntry;
  }> {
    const res = await fetch(this.url(`/api/select/${encodeURIComponent(uuid)}`), {
      method: 'POST',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to select zone in AutoCAD.');
    return data;
  }

  async patchZoneMetadata(
    uuid: string,
    metadata: Partial<ZoneMetadata>,
    expectedRevision: number,
    forceOverwrite = false,
    appOnly = false
  ): Promise<{
    zone: ZoneEntity;
    documentRevision?: number;
    confirmedByAutoCAD?: boolean;
    syncState?: 'SYNCED' | 'APP_ONLY';
    log?: SyncLogEntry;
  }> {
    const res = await fetch(this.url(`/api/zones/${encodeURIComponent(uuid)}/metadata`), {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify({ metadata, expectedRevision, forceOverwrite, appOnly }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      throw new ConflictError(
        data.error || 'Revision conflict detected.',
        data.serverRevision,
        data.serverMetadata
      );
    }
    if (!res.ok) {
      throw new Error(data.error || `Metadata update failed (${res.status}).`);
    }
    return data;
  }

  async createLot(input: {
    code?: string;
    name: string;
    colorHex?: string;
  }): Promise<{ lot: LotEntity; plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/lots'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to create lot.');
    return data;
  }

  async updateLot(
    id: string,
    patch: Partial<LotEntity>
  ): Promise<{ lot: LotEntity; plan: PlanDocument }> {
    const res = await fetch(this.url(`/api/lots/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      headers: this.headers(),
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to update lot.');
    return data;
  }

  async deleteLot(id: string): Promise<{ plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url(`/api/lots/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to delete lot.');
    return data;
  }

  async saveRules(rules: ClassificationRule[]): Promise<{ rules: ClassificationRule[] }> {
    const res = await fetch(this.url('/api/rules'), {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify(rules),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to save rules.');
    return data;
  }

  async batchUpdateZones(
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
    actionLabel?: string
  ): Promise<{ plan: PlanDocument; modifiedCount: number; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/zones/batch'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ updates, actionLabel }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Batch operation failed.');
    return data;
  }

  async resolveZoneAnomaly(
    uuid: string,
    payload: {
      selectedCode?: string;
      manualName?: string;
      closeContour?: boolean;
      validationStatus?: ValidationStatus;
    }
  ): Promise<{ zone: ZoneEntity; plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url(`/api/zones/${encodeURIComponent(uuid)}/resolve`), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to resolve anomaly.');
    return data;
  }

  async triggerExternalCadEdit(
    uuid: string,
    progressDelta: number,
    status?: ZoneStatus,
    observationNote?: string
  ): Promise<{ zone: ZoneEntity; documentRevision: number; simulated?: boolean; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/cad-event/modify'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ uuid, progressDelta, status, observationNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to trigger simulated CAD event.');
    return data;
  }

  async getSyncLog(): Promise<SyncLogEntry[]> {
    const res = await fetch(this.url('/api/sync-log'), { headers: this.headers() });
    if (!res.ok) return [];
    return res.json();
  }

  async getDiagnostics(): Promise<CadDiagnostic[]> {
    const res = await fetch(this.url('/api/diagnostics'), { headers: this.headers() });
    if (!res.ok) return [];
    return res.json();
  }

  async downloadBridgePackage(): Promise<Blob> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/bridge-package', { headers: this.workspaceHeaders() });
    if (!res.ok) throw new Error('Failed to generate ZIP package.');
    return res.blob();
  }

  async getIrSchema(): Promise<string> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/schema/ir', { headers: this.workspaceHeaders() });
    if (!res.ok) throw new Error('Failed to load IR JSON Schema.');
    return res.text();
  }

  async getSelectionExporterSource(): Promise<string> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/bridge-source/selection-exporter', {
      headers: this.workspaceHeaders(),
    });
    if (!res.ok) throw new Error('Failed to load SelectionExporter.cs source.');
    return res.text();
  }

  async getBridgeDeployStatus(): Promise<BridgeDeployStatus> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/bridge/deploy-status', {
      headers: this.workspaceHeaders(),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) throw new Error(`Failed to check bridge deployment status (HTTP ${res.status}).`);
    return res.json();
  }

  async deployAutoCadBridge(autoStart: boolean): Promise<BridgeDeployResult> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/bridge/deploy', {
      method: 'POST',
      headers: this.workspaceHeaders(),
      body: JSON.stringify({ autoStart }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.output || data.error || 'AutoCAD bridge deployment failed.');
    }
    return data;
  }

  async uninstallAutoCadBridge(): Promise<BridgeDeployResult> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/bridge/uninstall', {
      method: 'POST',
      headers: this.workspaceHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.output || data.error || 'AutoCAD bridge uninstall failed.');
    }
    return data;
  }

  async importDwgFile(
    fileName: string,
    base64: string
  ): Promise<{ plan: PlanDocument; log: SyncLogEntry; engine: string }> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/cad/import-dwg', {
      method: 'POST',
      headers: this.workspaceHeaders(),
      body: JSON.stringify({ fileName, base64 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to read .DWG file via AutoCAD Bridge.');
    }
    return data;
  }

  async readActiveAutoCadDwg(): Promise<{ plan: PlanDocument; log: SyncLogEntry; dwg: string }> {
    await this.ensureWorkspaceToken();
    const res = await fetch('/api/cad/read-active-dwg', {
      method: 'POST',
      headers: this.workspaceHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to read open .DWG from AutoCAD.');
    }
    return data;
  }

  /**
   * "Importer DWG via Bridge": asks the live AutoCAD Bridge to convert the
   * active DWG (or a chosen .dwg file) into a temporary DXF via
   * Database.DxfOut and returns its content (base64) so the caller can feed
   * it to dxfParser.ts. In workspace mode the Express server proxies to the
   * loopback Bridge session; in local-autocad mode the browser calls the
   * Bridge directly (/api/v1/document/open then /api/v1/document/export-dxf).
   */
  async exportDwgViaBridge(options: ImportDwgViaBridgeOptions): Promise<DwgViaBridgeExport> {
    const body = {
      source: options.source,
      sourcePath: options.sourcePath,
      openInAutoCad: options.openInAutoCad ?? false,
      readOnly: options.readOnly ?? true,
    };

    if (this.config.mode === 'workspace') {
      await this.ensureWorkspaceToken();
      const res = await fetch('/api/cad/import-dwg-via-bridge', {
        method: 'POST',
        headers: this.workspaceHeaders(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(150_000),
      });
      const data = (await res.json().catch(() => ({}))) as DwgViaBridgeExport & { error?: string };
      if (!res.ok || !data.dxfBase64) {
        throw new Error(data.error || `Export DXF via Bridge échoué (HTTP ${res.status}).`);
      }
      return data;
    }

    if (this.config.mode === 'local-autocad') {
      const baseUrl = this.config.baseUrl.replace(/\/+$/, '');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.config.token) headers['Authorization'] = `Bearer ${this.config.token}`;

      const callBridge = async (path: string, payload: unknown, timeoutMs: number) => {
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
        if (!res.ok) {
          throw new Error(
            res.status === 404
              ? `${data.error || `Endpoint ${path} introuvable (HTTP 404).`} ${BRIDGE_DEPLOY_HINT_CLIENT}`
              : data.error || `Bridge AutoCAD HTTP ${res.status} sur ${path}.`
          );
        }
        return data;
      };

      if (options.source === 'path' && options.openInAutoCad) {
        await callBridge('/api/v1/document/open', {
          path: options.sourcePath,
          readOnly: options.readOnly ?? true,
        }, 60_000);
      }

      const exported = await callBridge('/api/v1/document/export-dxf', {
        source: options.source,
        sourcePath: options.sourcePath,
        returnContent: true,
      }, 120_000);

      const dxfBase64 = exported.dxfBase64 as string | undefined;
      if (!dxfBase64) {
        throw new Error(
          'Le Bridge AutoCAD n\u2019a renvoyé aucun contenu DXF (returnContent). Vérifiez que la DLL déployée prend en charge /api/v1/document/export-dxf.'
        );
      }
      const activeDocument = (exported.activeDocument as string | null | undefined) ?? null;
      const fileName =
        (exported.fileName as string | undefined) ||
        activeDocument?.split(/[\\/]/).pop() ||
        options.sourcePath?.split(/[\\/]/).pop() ||
        'plan-actif.dwg';
      return {
        dxfBase64,
        fileName,
        source: options.source,
        activeDocument,
        dxfBytes: exported.dxfBytes as number | undefined,
      };
    }

    throw new Error(
      'Importer un DWG via Bridge nécessite une connexion Bridge active (workspace local Windows ou AutoCAD .NET direct). Connectez le Bridge dans l\u2019onglet « Bridge & Technique », ou importez un fichier .DXF.'
    );
  }

  async getSnapshots(documentId?: string): Promise<PlanSnapshotSummary[]> {
    const q = documentId ? `?documentId=${encodeURIComponent(documentId)}` : '';
    const res = await fetch(this.url(`/api/snapshots${q}`), { headers: this.headers() });
    if (!res.ok) return [];
    return res.json();
  }

  async getSnapshotById(id: string): Promise<PlanSnapshot> {
    const res = await fetch(this.url(`/api/snapshots/${encodeURIComponent(id)}`), {
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load snapshot.');
    return data;
  }

  async createSnapshot(
    label: string,
    note?: string
  ): Promise<{ snapshot: PlanSnapshotSummary; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/snapshots'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ label, note }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to save snapshot.');
    return data;
  }

  async restoreSnapshot(id: string): Promise<{ plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url(`/api/snapshots/${encodeURIComponent(id)}/restore`), {
      method: 'POST',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to restore snapshot.');
    return data;
  }

  async deleteSnapshot(id: string): Promise<{ ok: boolean }> {
    const res = await fetch(this.url(`/api/snapshots/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to delete snapshot.');
    return data;
  }

  async getLocalProfiles(): Promise<{
    profiles: LocalTeamProfile[];
    activeProfileId: string;
    storageFile: string;
  }> {
    const res = await fetch(this.url('/api/local-workspace/profiles'), {
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to load local profiles.');
    return data;
  }

  async createLocalProfile(
    name: string,
    role: 'owner' | 'editor' | 'viewer'
  ): Promise<{ profile: LocalTeamProfile; profiles: LocalTeamProfile[] }> {
    const res = await fetch(this.url('/api/local-workspace/profiles'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ name, role }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to create local profile.');
    return data;
  }

  async selectLocalProfile(id: string): Promise<{ activeProfileId: string }> {
    const res = await fetch(this.url('/api/local-workspace/profiles/select'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to select local profile.');
    return data;
  }

  async deleteLocalProfile(
    id: string
  ): Promise<{ profiles: LocalTeamProfile[]; activeProfileId: string }> {
    const res = await fetch(this.url(`/api/local-workspace/profiles/${encodeURIComponent(id)}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to delete local profile.');
    return data;
  }

  async exportLocalWorkspaceBundle(): Promise<Blob> {
    const res = await fetch(this.url('/api/local-workspace/export'), {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error('Failed to export local workspace bundle.');
    return res.blob();
  }

  async importLocalWorkspaceBundle(
    bundle: unknown
  ): Promise<{ plan: PlanDocument; log: SyncLogEntry }> {
    const res = await fetch(this.url('/api/local-workspace/import'), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(bundle),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to import local workspace bundle.');
    return data;
  }
}

export interface BridgeDeployStatus {
  isWindows: boolean;
  installed: boolean;
  bundlePath: string;
  installedVersions: string[];
  autoStartEnabled: boolean;
  activeSession: {
    url: string;
    hasToken: boolean;
    dwg?: string;
    pid?: number;
    updatedAt?: string;
    reachable?: boolean;
    error?: string;
  } | null;
}

export interface BridgeDeployResult extends BridgeDeployStatus {
  ok: boolean;
  output: string;
}

export const bridgeApi = new BridgeApiClient();
