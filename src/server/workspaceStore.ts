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
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.filePath = path.join(dataDir, 'workspace-store.json');
    this.state = this.loadOrInitialize();
  }

  private loadOrInitialize(): PersistedWorkspaceState {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedWorkspaceState;
        if (parsed && parsed.documents && Object.keys(parsed.documents).length > 0) {
          return {
            ...parsed,
            preferences: {
              ...getDefaultPreferences(),
              ...(parsed.preferences ?? {}),
            },
          };
        }
      } catch {
        // Fall through to clean initialization if file was corrupted
      }
    }

    const curbside = buildCurbsideArrangementPlan();
    const campus = buildCampusInfrastructurePlan();
    const initial: PersistedWorkspaceState = {
      version: 1,
      activeDocumentId: curbside.document.id,
      safetyMode: 'READ_ONLY',
      preferences: getDefaultPreferences(),
      documents: {
        [curbside.document.id]: curbside,
        [campus.document.id]: campus,
      },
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
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }
}
