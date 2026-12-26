/**
 * KJL Airport Terminal & Plan Intelligence — Canonical Domain Schema v2.0
 *
 * Strict 5-layer orthogonal architecture:
 *   1. geometry     — Read-only CAD/DWG/DXF mirror (never duplicated inside business objects)
 *   2. domain       — Multi-level Levels, Zones, Lots, Categories, Circulation Graph, Flows, BHS Equipment
 *   3. scenarios    — Locked BASE reference + delta overrides + SimulationRuns
 *   4. presentation — Graphic styles, legends, layer visibility presets
 *   5. construction — Independent ProgressRecord referencing zoneId only
 */

export type ModuleId =
  | 'overview'
  | 'plans'
  | 'zoning'
  | 'landside'
  | 'airside'
  | 'passenger-flow'
  | 'bhs'
  | 'vehicles'
  | 'scenarios'
  | 'animation'
  | 'analytics'
  | 'construction'
  | 'reports'
  | 'settings';

export type AppLanguage = 'fr' | 'en';
export type ThemeMode = 'light' | 'dark';
export type SyncSafetyMode = 'READ_ONLY' | 'CONTROLLED_SYNC' | 'ADVANCED_SYNC';

export type DrawingUnits =
  | 'Millimeters'
  | 'Centimeters'
  | 'Meters'
  | 'Inches'
  | 'Feet'
  | 'Unitless';

export type DataSourceTag =
  | 'DWG_EXTRACTED'
  | 'DXF_IMPORTED'
  | 'USER_INPUT'
  | 'DOCUMENTED_LIBRARY'
  | 'DEMO_SAMPLE'
  | 'ESTIMATED';

/** Epistemic wrapper: every quantitative engineering value tracks its provenance & assumptions. */
export interface MeasuredValue<T = number> {
  value: T | null;
  unit: string;
  dataSource: DataSourceTag;
  isEstimate: boolean;
  assumptions?: string[];
  updatedAt?: string;
}

export interface Point2D { x: number; y: number; }
export interface Point3D { x: number; y: number; z: number; }
export interface Vector3D { x: number; y: number; z: number; }
export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CadVertex {
  x: number;
  y: number;
  bulge?: number; // AutoCAD tan(theta/4)
}

export interface RawContour {
  closed: boolean;
  isHole?: boolean;
  vertices: CadVertex[];
}

export type RawGeometry =
  | { kind: 'Contours'; contours: RawContour[] }
  | { kind: 'Circle'; center: Point2D; radius: number }
  | { kind: 'Ellipse'; center: Point2D; majorRadius: number; minorRadius: number; rotationRad: number }
  | { kind: 'Polyline'; closed: boolean; vertices: CadVertex[] };

export type CadEntityType =
  | 'Polyline'
  | 'LightweightPolyline'
  | 'Polyline2d'
  | 'Polyline3d'
  | 'Line'
  | 'Arc'
  | 'Circle'
  | 'Ellipse'
  | 'Spline'
  | 'Region'
  | 'Hatch'
  | 'DBText'
  | 'MText'
  | 'BlockReference'
  | 'AttributeReference'
  | 'Xref';

/** Layer 1: Read-only CAD mirror — shared geometry source of truth */
export interface EntityGeometry {
  id: string;
  appUuid: string;
  dwgHandle: string;
  drawingId: string;
  levelId: string;
  layerId: string;
  entityType: CadEntityType;
  sourceCoordinateSystem: 'WCS' | 'UCS' | 'OCS';
  elevation: number;
  normal: Vector3D;
  aciColor: number;
  trueColorHex: string;
  lineWeight?: number;
  transparency?: number;
  isClosed: boolean;
  hasBulgeSegments: boolean;
  holeCount: number;
  rawGeometry: RawGeometry;
  svgPath: string;
  fillRule: 'evenodd' | 'nonzero';
  bbox: BoundingBox;
  centroid: Point2D;
  nativeArea: number;
  nativePerimeter: number;
  areaMeters2: number;
  perimeterMeters: number;
  sourceHash: string;
  syncStatus: 'ACTIVE' | 'MODIFIED' | 'DELETED_IN_DWG' | 'CONFLICT' | 'APP_LOGICAL';
  textValue?: string;
  blockName?: string;
  attributes?: Record<string, string>;
  labelVariant?: 'badge' | 'callout' | 'text';
  labelSize?: number;
  strokeWidth?: number;
  dashArray?: string;
  opacity?: number;
}

export interface CoordinateFrame {
  targetSystem: 'WCS' | 'UCS';
  yAxisSvgInverted: boolean;
  ucsOrigin: Point3D;
  ucsXAxis: Vector3D;
  ucsYAxis: Vector3D;
  ucsZAxis: Vector3D;
}

export interface Drawing {
  id: string;
  name: string;
  fileName: string;
  sourceType: 'LIVE_AUTOCAD' | 'IMPORTED_DXF' | 'IMPORTED_JSON' | 'IMPORTED_DWG' | 'DEMO_SAMPLE';
  units: DrawingUnits;
  unitToMetersFactor: number;
  isUnitlessFallback: boolean;
  scaleLabel?: string;
  coordinateFrame: CoordinateFrame;
  revision: number;
  extractedAt: string;
  isReadOnly: boolean;
  xrefStatus?: Array<{ name: string; resolved: boolean; path?: string }>;
  notes?: string;
}

/** Multi-floor support: flexible, reorderable, add/rename/delete, custom origin offset & drawings */
export interface Level {
  id: string;
  code: string;         // e.g. 'L-1', 'L0', 'L1', 'L2'
  name: string;         // e.g. 'Galerie BHS & Technique'
  nameEn?: string;
  elevationMeters: number; // e.g. -5.5, 0, 6.0
  order: number;        // ascending vertical display order
  drawingIds: string[];
  originOffset: Point2D; // translation applied when overlaying/aligning floors
  scaleOverride?: number;
  floorToFloorHeightM?: number;
  colorHex: string;
  visible: boolean;
  description?: string;
}

export interface Layer {
  id: string;
  drawingId: string;
  levelId?: string;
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

export interface Lot {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  colorHex: string;
  order: number;
  visible: boolean;
  description?: string;
}

export type ZoneDomainGroup = 'LANDSIDE_PUBLIC' | 'AIRSIDE_CONTROLLED' | 'OPERATIONAL' | 'BHS' | 'EXTERNAL_VEHICLE' | 'CUSTOM';

export interface Category {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  domain: ZoneDomainGroup;
  colorHex: string;
  defaultAccessLevel: AccessRestriction;
  defaultSpacePerPaxM2?: number | null; // Optional documented guideline, never silently assumed
  isCustom?: boolean;
}

export interface FunctionDef {
  id: string;
  code: string;
  name: string;
  nameEn?: string;
  categoryId: string;
  description?: string;
}

export type AccessRestriction =
  | 'PUBLIC'
  | 'SECURITY_RESTRICTED'
  | 'AIRSIDE_STERILE'
  | 'INTERNATIONAL_TRANSIT'
  | 'STAFF_ONLY'
  | 'BHS_RESTRICTED'
  | 'VEHICLE_ONLY'
  | 'FORBIDDEN';

/** 8-level zone identification cascade */
export type IdentificationSource =
  | 'UUID_META'
  | 'XDATA'
  | 'EXTENSION_DICTIONARY'
  | 'CONTAINED_TEXT'
  | 'BLOCK_ATTRIBUTE'
  | 'LAYER_NAME'
  | 'NAMING_CONVENTION'
  | 'MANUAL';

/** Layer 2: Business Zone referencing EntityGeometry (NO duplicated raw geometry!) */
export interface Zone {
  id: string;
  code: string;
  name: string;
  levelId: string;
  geometryRefs: string[]; // EntityGeometry.id[]
  categoryId: string;
  functionId?: string;
  lotId?: string;
  areaMeters2: number;      // derived cache from referenced EntityGeometry
  perimeterMeters: number;  // derived cache
  theoreticalCapacity: MeasuredValue<number>;
  targetCapacity: MeasuredValue<number>;
  colorOverride?: string;
  accessRestriction: AccessRestriction;
  adjacentZoneIds: string[];
  connectedZoneIds: string[];
  groupTag?: string;
  observations: string;
  identificationSource: IdentificationSource;
  identificationConfidence: number; // 0..1
  identificationEvidence?: string;
  verifiedByUser: boolean;
  isLogicalMerge?: boolean;
  isLogicalSplit?: boolean;
  parentZoneIds?: string[];
  syncState: 'SYNCED' | 'APP_ONLY' | 'DELETED_IN_DWG' | 'CONFLICT' | 'DEMO';
  updatedAt: string;
}

export type NodeType =
  | 'ENTRANCE'
  | 'EXIT'
  | 'DOOR'
  | 'CHECKPOINT'
  | 'DECISION'
  | 'SPLIT'
  | 'TRANSFER'
  | 'GATE'
  | 'STAIRCASE'
  | 'ESCALATOR'
  | 'ELEVATOR'
  | 'RAMP'
  | 'BAGGAGE_CHUTE'
  | 'VEHICLE_ACCESS'
  | 'BUS_STOP'
  | 'TAXI_STAND'
  | 'PARKING_NODE';

export type TransportMode = 'PEDESTRIAN' | 'VEHICLE' | 'BAGGAGE' | 'SERVICE_VEHICLE' | 'AIRSIDE_VEHICLE';

export interface CirculationNode {
  id: string;
  code: string;
  label: string;
  type: NodeType;
  levelId: string;
  position: Point2D; // WCS meters
  zoneId?: string;
  isVerticalConnector?: boolean;
  connectedLevelIds?: string[]; // when vertical connector links floors
  linkedNodeId?: string;        // target node on another level
  capacityPerHour: MeasuredValue<number>;
  processingTimeSec?: MeasuredValue<number>;
  accessRestriction?: AccessRestriction;
}

export type SegmentDirection = 'ONE_WAY' | 'BIDIRECTIONAL';

export interface CirculationSegment {
  id: string;
  code: string;
  label?: string;
  fromNodeId: string;
  toNodeId: string;
  levelId: string;
  isVerticalTransition?: boolean;
  waypoints?: Point2D[]; // optional intermediate curve/corner points on same level
  direction: SegmentDirection;
  widthMeters: MeasuredValue<number>;
  lengthMeters: number; // computed from geometry (+ height delta if vertical)
  allowedModes: TransportMode[];
  flowDomain: 'LANDSIDE' | 'AIRSIDE' | 'VEHICLE' | 'BHS' | 'MULTI';
  maxCapacityPerHour: MeasuredValue<number>;
  speedMps?: MeasuredValue<number>;
  turningRadiusM?: number;
  laneCount?: number;
  restrictions: string[];
  active: boolean;
}

export type RouteDomain = 'LANDSIDE' | 'AIRSIDE' | 'PASSENGER' | 'BHS' | 'VEHICLE';
export type PaxFlowType =
  | 'DEPARTURE'
  | 'ARRIVAL'
  | 'TRANSFER_INT_INT'
  | 'TRANSFER_INT_DOM'
  | 'TRANSFER_DOM_INT'
  | 'TRANSFER_DOM_DOM'
  | 'VISITOR'
  | 'ESCORT'
  | 'STAFF'
  | 'PRM';

export type VehicleFlowType =
  | 'PUBLIC_CAR'
  | 'TAXI'
  | 'BUS'
  | 'SHUTTLE'
  | 'RENTAL'
  | 'DELIVERY'
  | 'SERVICE'
  | 'MAINTENANCE'
  | 'SECURITY'
  | 'AIRSIDE_TUG';

export interface Route {
  id: string;
  code: string;
  name: string;
  domain: RouteDomain;
  segmentIds: string[];
  originNodeId: string;
  destinationNodeId: string;
  originZoneId?: string;
  destinationZoneId?: string;
  allowedFlowTypes: string[];
  description?: string;
  colorHex?: string;
  isAlternative?: boolean;
  primaryRouteId?: string;
}

export interface PassengerFlow {
  id: string;
  code: string;
  name: string;
  type: PaxFlowType;
  scope: 'LANDSIDE' | 'AIRSIDE' | 'FULL_TERMINAL';
  originZoneId: string;
  destinationZoneId: string;
  routeId: string;
  direction: 'FORWARD' | 'REVERSE';
  volumePax: MeasuredValue<number>;
  hourlyRate: MeasuredValue<number>;
  periodLabel: string; // e.g. '07:00–09:00'
  estimatedDurationSec: MeasuredValue<number>;
  priority: 1 | 2 | 3;
  colorHex: string;
  visualStyle: 'PARTICLES' | 'GLOW_LINE' | 'ARROWS' | 'RIBBON' | 'SYMBOLS' | 'HEAT';
  visible: boolean;
}

export interface VehicleFlow {
  id: string;
  code: string;
  name: string;
  vehicleType: VehicleFlowType;
  scope: 'LANDSIDE' | 'AIRSIDE';
  originNodeId: string;
  destinationNodeId: string;
  routeId: string;
  hourlyVehicles: MeasuredValue<number>;
  avgSpeedKmh: MeasuredValue<number>;
  colorHex: string;
  visible: boolean;
  notes?: string;
}

export type BhsEquipmentType =
  | 'CHECKIN_COUNTER'
  | 'BAG_DROP'
  | 'BAGGAGE_INPUT'
  | 'CONVEYOR_BELT'
  | 'INCLINED_CONVEYOR'
  | 'DIVERTER'
  | 'SCREENING_EQUIPMENT'
  | 'XRAY_SCREENING'
  | 'AUTO_SORTATION'
  | 'MANUAL_SORTING'
  | 'RECONCILIATION'
  | 'EARLY_BAGGAGE_STORAGE'
  | 'MAKE_UP_AREA'
  | 'BAGGAGE_PIER'
  | 'LOADING_POINT'
  | 'BAGGAGE_CART'
  | 'TRANSFER_BAGGAGE'
  | 'OVERSIZE_BAGGAGE'
  | 'RECLAIM_CAROUSEL';

export interface EquipmentPort {
  id: string;
  kind: 'IN' | 'OUT' | 'BIDIR';
  offset: Point2D;
}

export interface Equipment {
  id: string;
  code: string;
  name: string;
  type: BhsEquipmentType;
  levelId: string;
  zoneId?: string;
  position: Point2D;
  rotationDeg: number;
  widthM: number;
  lengthM: number;
  ports: EquipmentPort[];
  connectedToEquipmentIds: string[];
  /** Never fabricated OEM numbers — always explicit source & unit */
  capacityBagsPerHour: MeasuredValue<number>;
  speedMps: MeasuredValue<number>;
  processingTimeSec: MeasuredValue<number>;
  storageCapacityBags?: MeasuredValue<number>;
  status: 'OPERATIONAL' | 'DEGRADED' | 'OUT_OF_SERVICE' | 'PLANNED';
  isCustom?: boolean;
  notes?: string;
}

export type BaggageFlowType = 'DEPARTURE' | 'ARRIVAL' | 'TRANSFER' | 'INTERNATIONAL' | 'DOMESTIC' | 'OVERSIZE';

export interface BaggageFlow {
  id: string;
  code: string;
  name: string;
  flowType: BaggageFlowType;
  equipmentChainIds: string[];
  routeId?: string;
  hourlyBags: MeasuredValue<number>;
  colorHex: string;
  alternativeEquipmentChainIds?: string[];
  visible: boolean;
  notes?: string;
}

/** Layer 3: Operational Scenarios — BASE is strictly locked against silent mutation */
export interface ScenarioOverride {
  id: string;
  kind:
    | 'CLOSE_ZONE'
    | 'DISABLE_SEGMENT'
    | 'DISABLE_NODE'
    | 'DISABLE_EQUIPMENT'
    | 'SCALE_FLOW_RATE'
    | 'SCALE_SEGMENT_CAPACITY'
    | 'REROUTE_FLOW'
    | 'CONSTRUCTION_IMPACT';
  targetId: string;
  value?: number | string | boolean;
  label: string;
}

export interface Scenario {
  id: string;
  code: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  isReferenceLocked: boolean;
  isArchived?: boolean;
  parentScenarioId?: string;
  periodLabel: string;
  assumptions: string[];
  overrides: ScenarioOverride[];
  activeFlowIds?: string[]; // empty/undefined = inherit all
  badgeColor?: string;
}

export interface SimulationResultSummary {
  totalPaxPerHour: number;
  totalBagsPerHour: number;
  totalVehiclesPerHour: number;
  avgTravelTimeSec: number | null;
  avgDistanceMeters: number | null;
  overloadedSegments: Array<{ segmentId: string; code: string; load: number; capacity: number; utilizationPct: number }>;
  overloadedEquipment: Array<{ equipmentId: string; code: string; load: number; capacity: number; utilizationPct: number }>;
  overloadedZones: Array<{ zoneId: string; code: string; load: number; capacity: number; utilizationPct: number }>;
  crossingConflicts: number;
  forbiddenZoneViolations: number;
  insufficientDataWarnings: string[];
}

export interface SimulationRun {
  id: string;
  scenarioId: string;
  mode: 'VISUAL_ANIM' | 'QUANTITATIVE';
  executedAt: string;
  assumptions: string[];
  warnings: string[];
  inputsHash: string;
  summary: SimulationResultSummary;
}

/** Layer 4: Presentation & Layer Visibility Presets */
export interface LayerVisibilityState {
  dwgGeometry: boolean;
  functionalZoning: boolean;
  lots: boolean;
  landside: boolean;
  airside: boolean;
  paxDeparture: boolean;
  paxArrival: boolean;
  paxTransfer: boolean;
  bhs: boolean;
  vehicles: boolean;
  equipment: boolean;
  securityZones: boolean;
  constructionZones: boolean;
  anomalies: boolean;
  legend: boolean;
  labels: boolean;
  areaLabels: boolean;
  grid: boolean;
  heatmap: boolean;
}

export interface LayerViewPreset {
  id: string;
  name: string;
  nameEn?: string;
  visibility: LayerVisibilityState;
  symbology: 'CATEGORY' | 'LOT' | 'DOMAIN' | 'ACCESS' | 'CONSTRUCTION_STATUS' | 'CONSTRUCTION_PROGRESS' | 'HEATMAP';
}

export interface FlowColorPalette {
  departure: string;
  arrival: string;
  transfer: string;
  public: string;
  staff: string;
  baggage: string;
  vehicle: string;
  prm: string;
}

export interface GraphicStyle {
  id: string;
  name: string;
  flowColors: FlowColorPalette;
  zoneFillOpacity: number;
  backgroundOpacity: number;
  particleDensity: number; // 0.25 .. 2.0
  glowEnabled: boolean;
}

export interface SeparationRule {
  id: string;
  name: string;
  flowTypeA: string;
  flowTypeB: string;
  severity: 'warning' | 'critical';
  enabled: boolean;
  description: string;
}

export interface ClassificationRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  matchType: 'layerPrefix' | 'layerExact' | 'codeRegex' | 'containedText' | 'entityType';
  pattern: string;
  targetCategoryId: string;
  targetLotId?: string;
  codePrefix?: string;
}

/** Layer 5: Independent Construction Progress domain referencing zoneId */
export type ConstructionStatusId =
  | 'NOT_STARTED'
  | 'PREPARATION'
  | 'IN_PROGRESS'
  | 'SUSPENDED'
  | 'ON_HOLD'
  | 'COMPLETED'
  | 'TO_INSPECT'
  | 'ACCEPTED'
  | (string & {});

export interface ConstructionStatusDef {
  id: ConstructionStatusId;
  labelFr: string;
  labelEn: string;
  colorHex: string;
  isDefault?: boolean;
}

export interface ProgressHistoryEntry {
  id: string;
  timestamp: string;
  field: string;
  oldValue: string;
  newValue: string;
  actor: string;
}

export interface ProgressRecord {
  id: string;
  zoneId: string;
  status: ConstructionStatusId;
  percentComplete: number; // 0..100
  contractor: string;
  responsible: string;
  plannedStart: string;
  plannedEnd: string;
  actualEnd?: string;
  observations: string;
  lastUpdated: string;
  history: ProgressHistoryEntry[];
}

export interface Observation {
  id: string;
  targetType: 'ZONE' | 'NODE' | 'SEGMENT' | 'EQUIPMENT' | 'SCENARIO' | 'DRAWING';
  targetId: string;
  author: string;
  text: string;
  createdAt: string;
}

export type ValidationSeverity = 'info' | 'warning' | 'critical';
export type ValidationCategory = 'GEOMETRY' | 'ZONING' | 'CIRCULATION' | 'BHS' | 'VEHICLES' | 'DATA' | 'SCENARIO';
export type ValidationIssueStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'IGNORED';

export interface ValidationIssue {
  id: string;
  code: string;
  category: ValidationCategory;
  severity: ValidationSeverity;
  levelId?: string;
  targetRef?: string;
  targetType?: string;
  locationWcs?: Point2D;
  titleFr: string;
  titleEn: string;
  descriptionFr: string;
  descriptionEn: string;
  suggestedFixFr?: string;
  suggestedFixEn?: string;
  autoFixable: boolean;
  status: ValidationIssueStatus;
  detectedAt: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  domain: string;
  action: string;
  summary: string;
  actor: string;
}

export interface ExportDocument {
  id: string;
  kind: 'SVG' | 'PNG' | 'PDF' | 'XLSX' | 'CSV' | 'JSON' | 'ZIP';
  module: ModuleId;
  title: string;
  createdAt: string;
  metadata: Record<string, string>;
}

/** Unified Project Aggregate Root */
export interface AirportProject {
  schemaVersion: '2.0.0';
  id: string;
  code: string;
  name: string;
  description: string;
  isDemoData: boolean;
  createdAt: string;
  updatedAt: string;
  drawings: Drawing[];
  levels: Level[];
  layers: Layer[];
  geometries: EntityGeometry[];      // Layer 1 (read-only CAD mirror)
  lots: Lot[];
  categories: Category[];
  functions: FunctionDef[];
  zones: Zone[];                     // Layer 2 (business refs)
  nodes: CirculationNode[];
  segments: CirculationSegment[];
  routes: Route[];
  passengerFlows: PassengerFlow[];
  vehicleFlows: VehicleFlow[];
  equipment: Equipment[];
  baggageFlows: BaggageFlow[];
  scenarios: Scenario[];             // Layer 3
  simulationRuns: SimulationRun[];
  separationRules: SeparationRule[];
  classificationRules: ClassificationRule[];
  constructionStatuses: ConstructionStatusDef[];
  progressRecords: ProgressRecord[]; // Layer 5
  observations: Observation[];
  graphicStyle: GraphicStyle;        // Layer 4
  layerPresets: LayerViewPreset[];
  validationIssues: ValidationIssue[];
  auditLog: AuditEvent[];
}
