export type DrawingUnits =
  | 'Millimeters'
  | 'Centimeters'
  | 'Meters'
  | 'Inches'
  | 'Feet'
  | 'Unitless';

export type ZoneStatus =
  | 'NOT_STARTED'
  | 'PREPARATION'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'DELAYED'
  | 'TO_INSPECT'
  | 'UNDER_REVIEW'
  | 'COMPLETED'
  | 'HANDED_OVER'
  | (string & {});

export type ValidationStatus = 'VALIDATED' | 'TO_VERIFY' | 'ANOMALY';

export type SyncMode = 'READ_ONLY' | 'CONTROLLED_SYNC' | 'ADVANCED_SYNC';

export type CadEntityType =
  | 'Polyline'
  | 'Polyline2d'
  | 'Polyline3d'
  | 'Region'
  | 'Circle'
  | 'Ellipse'
  | 'Hatch'
  | 'BlockReference'
  | 'Line'
  | 'Arc'
  | 'Spline'
  | 'DBText'
  | 'MText';

export type IdentificationSource =
  | 'EXTENSION_DICTIONARY_UUID'
  | 'XDATA'
  | 'AUTOCAD_HANDLE'
  | 'BLOCK_ATTRIBUTE'
  | 'CONTAINED_TEXT'
  | 'LAYER_FALLBACK'
  | 'MANUAL_OVERRIDE'
  | 'GENERATED_TEMP';

export type AnomalySeverity = 'info' | 'warning' | 'critical';

export type AnomalyCode =
  | 'OPEN_POLYLINE'
  | 'NEARLY_CLOSED'
  | 'SELF_INTERSECTING'
  | 'DUPLICATE_GEOMETRY'
  | 'OVERLAPPING_ZONES'
  | 'MISSING_NAME'
  | 'DUPLICATE_NAME'
  | 'MULTI_TEXT_AMBIGUITY'
  | 'MISSING_LOT'
  | 'ZERO_OR_ABNORMAL_AREA'
  | 'NON_PLANAR_ELEVATION'
  | 'HIDDEN_OR_FROZEN_LAYER';

export interface ZoneAnomaly {
  id: string;
  code: AnomalyCode;
  severity: AnomalySeverity;
  messageFr: string;
  messageEn: string;
  autoFixable: boolean;
  resolved: boolean;
}

export interface ZoneHistoryEntry {
  id: string;
  timestamp: string;
  field: string;
  oldValue: string;
  newValue: string;
  actor: string;
  origin: 'AutoCAD' | 'Dashboard' | 'BatchRule' | 'Correction';
}

export interface Point2D {
  x: number;
  y: number;
}

export interface CadVertex {
  x: number;
  y: number;
  bulge?: number;
}

export interface RawContour {
  closed: boolean;
  isHole?: boolean;
  vertices: CadVertex[];
}

export interface RawCircleGeometry {
  kind: 'Circle';
  center: Point2D;
  radius: number;
}

export interface RawEllipseGeometry {
  kind: 'Ellipse';
  center: Point2D;
  majorRadius: number;
  minorRadius: number;
  rotationRad: number;
}

export interface RawPolygonGeometry {
  kind: 'Contours';
  contours: RawContour[];
}

export type RawGeometry =
  | RawPolygonGeometry
  | RawCircleGeometry
  | RawEllipseGeometry;

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ZoneMetadata {
  uuid: string;
  code: string;
  name: string;
  category: string;
  lot: string;
  lotId?: string;
  status: ZoneStatus;
  progress: number;
  contractor: string;
  responsible?: string;
  startDate: string;
  endDate: string;
  actualEndDate?: string;
  observations: string;
  customColor?: string;
  phase?: string;
}

export interface ZoneEntity {
  uuid: string;
  handle: string;
  entityType: CadEntityType;
  layer: string;
  code: string;
  name: string;
  area: number;
  perimeter: number;
  nativeArea: number;
  nativePerimeter: number;
  measurementUnit: 'm' | 'mm' | 'cm' | 'ft' | 'in' | 'units';
  elevation: number;
  isClosed: boolean;
  hasBulgeSegments: boolean;
  holeCount: number;
  identificationSource: IdentificationSource;
  confidence?: number;
  validationStatus?: ValidationStatus;
  textCandidates?: string[];
  anomalies?: ZoneAnomaly[];
  history?: ZoneHistoryEntry[];
  aciColor: number;
  trueColorHex: string;
  centroid: Point2D;
  boundingBox: BoundingBox;
  rawGeometry: RawGeometry;
  geometry: {
    type: 'Path';
    d: string;
    fillRule: 'evenodd' | 'nonzero';
  };
  metadata: ZoneMetadata;
  revision: number;
  fingerprint: string;
  updatedAt: string;
  updatedBy: 'AutoCAD' | 'Dashboard' | 'Import';
  syncState?: 'SYNCED' | 'PENDING' | 'CONFLICT' | 'APP_ONLY' | 'DEMO';
}

export interface LotEntity {
  id: string;
  code: string;
  name: string;
  colorHex: string;
  order: number;
  visible: boolean;
}

export type RuleMatchType =
  | 'layerPrefix'
  | 'layerExact'
  | 'codeRegex'
  | 'containedText'
  | 'entityType'
  | 'aciColor';

export interface ClassificationRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  matchType: RuleMatchType;
  pattern: string;
  targetLotId: string;
  targetCategory?: string;
  codePrefix?: string;
}

export type SymbologyMode =
  | 'LOT'
  | 'CATEGORY'
  | 'LAYER'
  | 'STATUS'
  | 'PROGRESS'
  | 'CONTRACTOR'
  | 'CUSTOM';

export interface ProgressBracket {
  id: string;
  min: number;
  max: number;
  labelFr: string;
  labelEn: string;
  colorHex: string;
}

export interface BackgroundEntity {
  id: string;
  handle: string;
  entityType: CadEntityType;
  layer: string;
  stroke: string;
  fill?: string;
  strokeWidth: number;
  dashArray?: string;
  opacity?: number;
  d: string;
  label?: string;
  labelPosition?: Point2D;
  labelSize?: number;
  labelColor?: string;
  labelVariant?: 'callout' | 'badge-left' | 'badge-right' | 'text';
}

export interface LayerInfo {
  name: string;
  category: string;
  colorHex: string;
  aciColor: number;
  visible: boolean;
  locked: boolean;
  frozen: boolean;
  isBackground: boolean;
  entityCount: number;
}

export interface CadDiagnostic {
  id: string;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  handle?: string;
  layer?: string;
  timestamp: string;
}

export interface PlanDocument {
  schemaVersion: '1.0';
  projectId: string;
  projectName: string;
  document: {
    id: string;
    name: string;
    units: DrawingUnits;
    unitToMetersFactor: number;
    coordinateSystem: 'WCS';
    revision: number;
    extractedAt: string;
    sourceType: 'LIVE_AUTOCAD' | 'IMPORTED_JSON' | 'IMPORTED_DXF' | 'IMPORTED_DWG' | 'WORKSPACE_BRIDGE';
  };
  boundingBox: BoundingBox;
  viewBox: {
    minX: number;
    minY: number;
    width: number;
    height: number;
  };
  layers: LayerInfo[];
  lots?: LotEntity[];
  rules?: ClassificationRule[];
  zones: ZoneEntity[];
  backgroundEntities: BackgroundEntity[];
  diagnostics: CadDiagnostic[];
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  direction: 'AutoCAD → React' | 'React → AutoCAD' | 'System' | 'Conflict';
  action: string;
  entityHandle?: string;
  zoneCode?: string;
  status: 'SUCCESS' | 'REJECTED' | 'CONFLICT' | 'INFO';
  details: string;
}

export interface ConflictRecord {
  id: string;
  zoneUuid: string;
  zoneCode: string;
  handle: string;
  detectedAt: string;
  localRevision: number;
  serverRevision: number;
  localMetadata: ZoneMetadata;
  serverMetadata: ZoneMetadata;
  reason: string;
}

export interface StatusConfig {
  id: ZoneStatus;
  label: string;
  labelFr: string;
  shortLabel: string;
  shortLabelFr: string;
  fillHex: string;
  strokeHex: string;
  textHex: string;
  isCustom?: boolean;
}

export interface VisualPreferences {
  language: 'fr' | 'en';
  darkMode: boolean;
  density: 'compact' | 'comfortable';
  symbologyMode: SymbologyMode;
  showLegend: boolean;
  progressBrackets: ProgressBracket[];
  customStatuses: StatusConfig[];
  kpiMethod: 'weighted' | 'simple';
}

export interface ExtractionFilterConfig {
  layerPrefixes: string[];
  strictLayerPrefixFilter: boolean;
  includeLockedLayers: boolean;
  includeFrozenLayers: boolean;
  includeHiddenLayers: boolean;
  includeXrefs: boolean;
  writeMissingUuidsToDictionary: boolean;
}

export interface PlanDelta {
  documentId: string;
  documentName: string;
  documentRevision: number;
  reason: string;
  timestamp: string;
  addedZones: ZoneEntity[];
  updatedZones: ZoneEntity[];
  removedZoneUuids: string[];
  removedHandles: string[];
  updatedBackgroundEntities: BackgroundEntity[];
  removedBackgroundHandles: string[];
  totalZones: number;
}

export type DeltaHighlightMap = Record<string, 'added' | 'updated'>;

export interface PlanSnapshot {
  id: string;
  documentId: string;
  label: string;
  note?: string;
  createdAt: string;
  documentRevision: number;
  zoneCount: number;
  totalArea: number;
  weightedProgress: number;
  completedCount: number;
  plan: PlanDocument;
}

export interface PlanSnapshotSummary {
  id: string;
  documentId: string;
  label: string;
  note?: string;
  createdAt: string;
  documentRevision: number;
  zoneCount: number;
  totalArea: number;
  weightedProgress: number;
  completedCount: number;
}

export interface ZoneDiffEntry {
  uuid: string;
  handle: string;
  code: string;
  name: string;
  changeType: 'added' | 'removed' | 'modified';
  areaBefore?: number;
  areaAfter?: number;
  progressBefore?: number;
  progressAfter?: number;
  statusBefore?: string;
  statusAfter?: string;
  lotBefore?: string;
  lotAfter?: string;
}

export interface PlanDiffSummary {
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  unchangedCount: number;
  totalAreaDelta: number;
  weightedProgressDelta: number;
  entries: ZoneDiffEntry[];
}

export interface LocalTeamProfile {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  createdAt: string;
}


