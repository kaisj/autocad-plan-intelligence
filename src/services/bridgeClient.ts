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
  autoCadActiveDocument: string | null;
  autoCadDocumentId: string | null;
  autoCadSafetyMode: SyncMode | null;
  autoCadRevision: number | null;
  autoCadLastSyncedAt: string | null;
  safetyMode: SyncMode;
  activeDocumentId: string;
  activeDocumentName: string;
  documentRevision: number;
  sourceType: string;
}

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
    const base = this.config.baseUrl.replace(/\/$/, '');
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
    const tok = this.workspaceToken || this.config.token;
    if (tok) {
      h['Authorization'] = `Bearer ${tok}`;
    }
    return h;
  }

  async bootstrapWorkspaceSession(): Promise<{
    token: string;
    safetyMode: SyncMode;
    activeDocumentId: string;
    preferences?: VisualPreferences;
  }> {
    const res = await fetch('/api/session');
    if (!res.ok) throw new Error('Failed to initialize bridge session.');
    const data = await res.json();
    this.workspaceToken = data.token;
    this.config = {
      mode: 'workspace',
      baseUrl: '',
      token: data.token,
    };
    return data;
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
    const res = await fetch(this.url('/api/sync-status'), { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to check sync status.');
    return res.json();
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
    const res = await fetch(this.url('/api/extraction-filter'), { headers: this.headers() });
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
    const res = await fetch(this.url('/api/bridge-package'), { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to generate ZIP package.');
    return res.blob();
  }

  async getIrSchema(): Promise<string> {
    const res = await fetch(this.url('/api/schema/ir'), { headers: this.headers() });
    if (!res.ok) throw new Error('Failed to load IR JSON Schema.');
    return res.text();
  }

  async getSelectionExporterSource(): Promise<string> {
    const res = await fetch(this.url('/api/bridge-source/selection-exporter'), {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error('Failed to load SelectionExporter.cs source.');
    return res.text();
  }

  async getBridgeDeployStatus(): Promise<BridgeDeployStatus> {
    const res = await fetch('/api/bridge/deploy-status', {
      headers: this.workspaceHeaders(),
    });
    if (!res.ok) throw new Error('Failed to check bridge deployment status.');
    return res.json();
  }

  async deployAutoCadBridge(autoStart: boolean): Promise<BridgeDeployResult> {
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
    token: string;
    dwg?: string;
    pid?: number;
    updatedAt?: string;
  } | null;
}

export interface BridgeDeployResult extends BridgeDeployStatus {
  ok: boolean;
  output: string;
}

export const bridgeApi = new BridgeApiClient();
