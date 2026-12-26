import fs from 'fs';
import path from 'path';
import {
  DEFAULT_PROGRESS_BRACKETS,
  DEFAULT_STATUS_CONFIGS,
} from '../cad/geometryEngine.ts';
import {
  buildCampusInfrastructurePlan,
  buildCurbsideArrangementPlan,
} from '../cad/samplePlans.ts';
import type {
  ExtractionFilterConfig,
  LocalTeamProfile,
  PlanDocument,
  PlanSnapshot,
  SyncLogEntry,
  SyncMode,
  VisualPreferences,
} from '../types/cad.ts';
import { toNullProtoRecord } from './security.ts';

export const DEFAULT_EXTRACTION_FILTER: ExtractionFilterConfig = {
  layerPrefixes: ['DASH_'],
  strictLayerPrefixFilter: true,
  includeLockedLayers: true,
  includeFrozenLayers: false,
  includeHiddenLayers: false,
  includeXrefs: false,
  writeMissingUuidsToDictionary: false,
};

export interface PersistedWorkspaceState {
  version: number;
  activeDocumentId: string;
  safetyMode: SyncMode;
  preferences: VisualPreferences;
  extractionFilter?: ExtractionFilterConfig;
  documents: Record<string, PlanDocument>;
  snapshots?: Record<string, PlanSnapshot[]>;
  teamProfiles?: LocalTeamProfile[];
  activeProfileId?: string;
  syncLogs: SyncLogEntry[];
}

export function getDefaultPreferences(): VisualPreferences {
  return {
    language: 'fr',
    darkMode: false,
    density: 'comfortable',
    symbologyMode: 'LOT',
    showLegend: true,
    progressBrackets: DEFAULT_PROGRESS_BRACKETS,
    customStatuses: DEFAULT_STATUS_CONFIGS,
    kpiMethod: 'weighted',
  };
}

export class WorkspaceDiskStore {
  private readonly filePath: string;
  private state: PersistedWorkspaceState;

  constructor(rootDir: string) {
    const dataDir = path.resolve(rootDir, '.kjl-data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    }
    this.filePath = path.join(dataDir, 'workspace-store.json');
    this.state = this.loadOrInitialize();
  }

  private loadOrInitialize(): PersistedWorkspaceState {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedWorkspaceState;
        const safeDocs = toNullProtoRecord<PlanDocument>(parsed?.documents);
        if (parsed && Object.keys(safeDocs).length > 0) {
          const safeSnaps = parsed.snapshots
            ? toNullProtoRecord<PlanSnapshot[]>(parsed.snapshots)
            : undefined;
          const activeId = safeDocs[parsed.activeDocumentId]
            ? parsed.activeDocumentId
            : Object.keys(safeDocs)[0];
          return {
            ...parsed,
            activeDocumentId: activeId,
            documents: safeDocs,
            snapshots: safeSnaps,
            preferences: {
              ...getDefaultPreferences(),
              ...(parsed.preferences ?? {}),
            },
            syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs.slice(0, 300) : [],
          };
        }
      } catch {
        // Fall through to clean initialization if file was corrupted
      }
    }

    const curbside = buildCurbsideArrangementPlan();
    const campus = buildCampusInfrastructurePlan();
    const initialDocs: Record<string, PlanDocument> = Object.create(null);
    initialDocs[curbside.document.id] = curbside;
    initialDocs[campus.document.id] = campus;
    const initial: PersistedWorkspaceState = {
      version: 1,
      activeDocumentId: curbside.document.id,
      safetyMode: 'READ_ONLY',
      preferences: getDefaultPreferences(),
      documents: initialDocs,
      snapshots: Object.create(null),
      syncLogs: [
        {
          id: 'init-1',
          timestamp: new Date().toISOString(),
          direction: 'System',
          action: 'BRIDGE_INITIALIZED',
          status: 'INFO',
          details: `Loaded ${curbside.document.name} (${curbside.zones.length} zones) in READ_ONLY safety mode.`,
        },
      ],
    };
    this.persist(initial);
    return initial;
  }

  getState(): PersistedWorkspaceState {
    return this.state;
  }

  save(): void {
    this.persist(this.state);
  }

  private persist(data: PersistedWorkspaceState): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Best-effort on Windows filesystems
    }
  }
}
