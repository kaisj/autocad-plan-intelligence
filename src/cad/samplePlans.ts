import type {
  BackgroundEntity,
  CadDiagnostic,
  CadVertex,
  ClassificationRule,
  LayerInfo,
  LotEntity,
  PlanDocument,
  ZoneEntity,
  ZoneMetadata,
  ZoneStatus,
} from '../types/cad';
import { detectPlanAnomalies } from './anomalyDetector';
import {
  analyzeRawGeometry,
  computeFingerprint,
  wcsBBoxToSvgViewBox,
} from './geometryEngine';

function makeZone(params: {
  uuid: string;
  handle: string;
  entityType: ZoneEntity['entityType'];
  layer: string;
  code: string;
  name: string;
  category: string;
  lot: string;
  status: ZoneStatus;
  progress: number;
  contractor: string;
  startDate: string;
  endDate: string;
  observations: string;
  aciColor: number;
  trueColorHex: string;
  elevation?: number;
  rawGeometry: ZoneEntity['rawGeometry'];
  identificationSource?: ZoneEntity['identificationSource'];
  phase?: string;
  lotId?: string;
  responsible?: string;
  textCandidates?: string[];
  validationStatus?: ZoneEntity['validationStatus'];
  confidence?: number;
}): ZoneEntity {
  const analysis = analyzeRawGeometry(params.rawGeometry);
  const metadata: ZoneMetadata = {
    uuid: params.uuid,
    code: params.code,
    name: params.name,
    category: params.category,
    lot: params.lot,
    lotId: params.lotId,
    status: params.status,
    progress: params.progress,
    contractor: params.contractor,
    responsible: params.responsible ?? 'K. Jlassi (Ing. Travaux)',
    startDate: params.startDate,
    endDate: params.endDate,
    observations: params.observations,
    phase: params.phase,
  };

  return {
    uuid: params.uuid,
    handle: params.handle,
    entityType: params.entityType,
    layer: params.layer,
    code: params.code,
    name: params.name,
    area: Number(analysis.area.toFixed(3)),
    perimeter: Number(analysis.perimeter.toFixed(3)),
    nativeArea: Number(analysis.area.toFixed(3)),
    nativePerimeter: Number(analysis.perimeter.toFixed(3)),
    measurementUnit: 'm',
    elevation: params.elevation ?? 0,
    isClosed: analysis.isClosed,
    hasBulgeSegments: analysis.hasBulgeSegments,
    holeCount: analysis.holeCount,
    identificationSource: params.identificationSource ?? 'EXTENSION_DICTIONARY_UUID',
    confidence: params.confidence ?? 0.96,
    validationStatus: params.validationStatus ?? 'VALIDATED',
    textCandidates: params.textCandidates,
    anomalies: [],
    history: [
      {
        id: `hist-${params.handle}-1`,
        timestamp: '2026-12-05T13:30:00.000Z',
        field: 'status',
        oldValue: 'NOT_STARTED',
        newValue: params.status,
        actor: 'AutoCAD Bridge',
        origin: 'AutoCAD',
      },
    ],
    aciColor: params.aciColor,
    trueColorHex: params.trueColorHex,
    centroid: {
      x: Number(analysis.centroid.x.toFixed(3)),
      y: Number(analysis.centroid.y.toFixed(3)),
    },
    boundingBox: analysis.boundingBox,
    rawGeometry: params.rawGeometry,
    geometry: {
      type: 'Path',
      d: analysis.svgPath,
      fillRule: analysis.fillRule,
    },
    metadata,
    revision: 1,
    fingerprint: computeFingerprint({ rawGeometry: params.rawGeometry, metadata }),
    updatedAt: '2026-12-05T13:30:00.000Z',
    updatedBy: 'AutoCAD',
  };
}

/**
 * Parametric vector CAD generator for CURBSIDE_ARRENGEMENT_ZONES-V2-Model.dwg
 * Produces genuine LWPOLYLINEs with true circular Bulge arcs, HATCH islands,
 * structural bridge deck bays, MSE retaining walls, cast-in-place curves,
 * and terminal concourse footprints in true Meters WCS coordinates.
 */
export function buildCurbsideArrangementPlan(): PlanDocument {
  const zones: ZoneEntity[] = [];
  const backgroundEntities: BackgroundEntity[] = [];
  const diagnostics: CadDiagnostic[] = [];

  // Central bridge span (Post-Tensioned Deck: X from -38 to +38, Y from 58 to 74)
  // Left curve: Center (-38, -2), outer radius 76, inner radius 60, angle 90 deg -> 178 deg
  // Right curve: Center (+38, -2), outer radius 76, inner radius 60, angle 90 deg -> 2 deg
  const leftCenter = { x: -38, y: -2 };
  const rightCenter = { x: 38, y: -2 };
  const rInner = 60;
  const rMid1 = 64.5; // MSE Wall 1 inner edge
  const rMid2 = 69.5; // Cast in Place outer edge
  const rOuter = 76;

  // Helper to build a curved annular sector polyline with exact AutoCAD bulge arcs!
  function buildAnnularSector(
    cx: number,
    cy: number,
    rIn: number,
    rOut: number,
    ang1Deg: number,
    ang2Deg: number
  ): CadVertex[] {
    const a1 = (ang1Deg * Math.PI) / 180;
    const a2 = (ang2Deg * Math.PI) / 180;
    const dTheta = a2 - a1;
    // Bulge = tan(dTheta / 4)
    const bulgeOut = Math.tan(dTheta / 4);
    const bulgeIn = -bulgeOut;

    const p1 = { x: cx + rOut * Math.cos(a1), y: cy + rOut * Math.sin(a1), bulge: bulgeOut };
    const p2 = { x: cx + rOut * Math.cos(a2), y: cy + rOut * Math.sin(a2), bulge: 0 };
    const p3 = { x: cx + rIn * Math.cos(a2), y: cy + rIn * Math.sin(a2), bulge: bulgeIn };
    const p4 = { x: cx + rIn * Math.cos(a1), y: cy + rIn * Math.sin(a1), bulge: 0 };
    return [p1, p2, p3, p4];
  }

  // 1. Left Curbside Ramp — Sector N (Angles 92° to 176°)
  // Outer roadway apron (Area TER / Curbside approach) + MSE Wall 1 (A-18..A-12) + Cast-in-Place (A-11..A-1)
  const leftMseCount = 8;
  const leftCipCount = 8;

  // Left MSE Wall 1 segments (176° -> 134°, outer strip)
  for (let i = 0; i < leftMseCount; i++) {
    const aStart = 176 - i * (42 / leftMseCount);
    const aEnd = 176 - (i + 1) * (42 / leftMseCount);
    const segNum = 18 - i;
    const code = `A-${segNum}`;
    const progress = segNum >= 15 ? 100 : segNum >= 13 ? 78 : 45;
    const status: ZoneStatus =
      progress === 100 ? 'COMPLETED' : progress >= 60 ? 'IN_PROGRESS' : 'DELAYED';

    zones.push(
      makeZone({
        uuid: `4c8a1000-0001-4a00-8000-0000000001${String(segNum).padStart(2, '0')}`,
        handle: `1A${(10 + i).toString(16).toUpperCase()}`,
        entityType: 'Polyline',
        layer: 'DASH_MSE_WALL_1',
        code,
        name: `MSE Wall 1 Left Panel ${code}`,
        category: 'AREA 1 · MSE WALL 1',
        lot: 'RETAINING_STRUCTURES',
        status,
        progress,
        contractor: 'GeoWall Civil Corp',
        startDate: '2026-02-01',
        endDate: '2026-09-30',
        observations:
          status === 'DELAYED'
            ? 'Awaiting backfill compaction sign-off prior to panel lift.'
            : 'Precast MSE panels anchored with geogrid reinforcement.',
        aciColor: 140,
        trueColorHex: '#23586C',
        rawGeometry: {
          kind: 'Contours',
          contours: [
            {
              closed: true,
              vertices: buildAnnularSector(leftCenter.x, leftCenter.y, rInner + 2.2, rMid1 + 1.4, aStart, aEnd),
            },
          ],
        },
        phase: 'Phase 01',
      })
    );
  }

  // Left Cast-in-Place segments (134° -> 92°, curved ramp wall)
  for (let i = 0; i < leftCipCount; i++) {
    const aStart = 134 - i * (42 / leftCipCount);
    const aEnd = 134 - (i + 1) * (42 / leftCipCount);
    const segNum = 10 - i;
    const code = `A-${segNum}`;
    const progress = i < 3 ? 100 : i < 6 ? 68 : 25;
    const status: ZoneStatus =
      progress === 100 ? 'COMPLETED' : progress >= 50 ? 'IN_PROGRESS' : 'NOT_STARTED';

    zones.push(
      makeZone({
        uuid: `4c8a1000-0002-4a00-8000-0000000002${String(segNum).padStart(2, '0')}`,
        handle: `2B${(10 + i).toString(16).toUpperCase()}`,
        entityType: 'Polyline',
        layer: 'DASH_CAST_IN_PLACE',
        code,
        name: `Cast-in-Place Left Ramp ${code}`,
        category: 'AREA 2 · CAST IN PLACE',
        lot: 'CONCRETE_WALLS',
        status,
        progress,
        contractor: 'Atlas Structural Concrete',
        startDate: '2026-03-10',
        endDate: '2026-11-20',
        observations: 'Formwork & rebar cage poured in sequential 5.25° curved bays.',
        aciColor: 30,
        trueColorHex: '#9C5B25',
        rawGeometry: {
          kind: 'Contours',
          contours: [
            {
              closed: true,
              vertices: buildAnnularSector(leftCenter.x, leftCenter.y, rInner + 2.2, rMid1 + 1.4, aStart, aEnd),
            },
          ],
        },
        phase: 'Phase 01',
      })
    );
  }

  // 2. Right Curbside Ramp — Sector M (Angles 88° to 4°)
  const rightCipCount = 8;
  const rightMseCount = 8;

  // Right Cast-in-Place segments (88° -> 46°)
  for (let i = 0; i < rightCipCount; i++) {
    const aStart = 88 - i * (42 / rightCipCount);
    const aEnd = 88 - (i + 1) * (42 / rightCipCount);
    const segNum = i + 1;
    const code = `B-${segNum}`;
    const progress = i < 4 ? 90 : i < 7 ? 55 : 15;
    const status: ZoneStatus =
      progress >= 90 ? 'UNDER_REVIEW' : progress >= 40 ? 'IN_PROGRESS' : 'ON_HOLD';

    zones.push(
      makeZone({
        uuid: `4c8a1000-0003-4a00-8000-0000000003${String(segNum).padStart(2, '0')}`,
        handle: `3C${(10 + i).toString(16).toUpperCase()}`,
        entityType: 'Polyline',
        layer: 'DASH_CAST_IN_PLACE',
        code,
        name: `Cast-in-Place Right Ramp ${code}`,
        category: 'AREA 2 · CAST IN PLACE',
        lot: 'CONCRETE_WALLS',
        status,
        progress,
        contractor: 'Atlas Structural Concrete',
        startDate: '2026-03-15',
        endDate: '2026-12-10',
        observations:
          status === 'ON_HOLD'
            ? 'Pending utility duct relocation near East abutment.'
            : 'Curing monitoring & post-pour alignment verified.',
        aciColor: 30,
        trueColorHex: '#9C5B25',
        rawGeometry: {
          kind: 'Contours',
          contours: [
            {
              closed: true,
              vertices: buildAnnularSector(rightCenter.x, rightCenter.y, rInner + 2.2, rMid1 + 1.4, aStart, aEnd),
            },
          ],
        },
        phase: 'Phase 02',
      })
    );
  }

  // Right MSE Wall 1 segments (46° -> 4°)
  for (let i = 0; i < rightMseCount; i++) {
    const aStart = 46 - i * (42 / rightMseCount);
    const aEnd = 46 - (i + 1) * (42 / rightMseCount);
    const segNum = 9 + i;
    const code = `B-${segNum}`;
    const progress = i < 2 ? 100 : i < 5 ? 72 : 35;
    const status: ZoneStatus =
      progress === 100 ? 'COMPLETED' : progress >= 60 ? 'IN_PROGRESS' : 'NOT_STARTED';

    zones.push(
      makeZone({
        uuid: `4c8a1000-0004-4a00-8000-0000000004${String(segNum).padStart(2, '0')}`,
        handle: `4D${(10 + i).toString(16).toUpperCase()}`,
        entityType: 'Polyline',
        layer: 'DASH_MSE_WALL_1',
        code,
        name: `MSE Wall 1 Right Panel ${code}`,
        category: 'AREA 1 · MSE WALL 1',
        lot: 'RETAINING_STRUCTURES',
        status,
        progress,
        contractor: 'GeoWall Civil Corp',
        startDate: '2026-02-20',
        endDate: '2026-11-15',
        observations: 'Curved retaining strip verified against WCS radial stations.',
        aciColor: 140,
        trueColorHex: '#23586C',
        rawGeometry: {
          kind: 'Contours',
          contours: [
            {
              closed: true,
              vertices: buildAnnularSector(rightCenter.x, rightCenter.y, rInner + 2.2, rMid1 + 1.4, aStart, aEnd),
            },
          ],
        },
        phase: 'Phase 02',
      })
    );
  }

  // 3. Central Post-Tensioned Elevated Bridge Deck (AREA 3 · POST-TENSION)
  // 6 structural deck bays across X = -38 to +38, Y = 59.5 to 71.5
  const ptBays = [
    { code: 'PT-01', name: 'Post-Tension West Approach (R2-A)', x1: -38, x2: -25.5, y1: 60.2, y2: 67.8, status: 'COMPLETED' as ZoneStatus, progress: 100 },
    { code: 'PT-02', name: 'Post-Tension Pier Span West (R2-B)', x1: -25.5, x2: -12.5, y1: 60.2, y2: 68.5, status: 'COMPLETED' as ZoneStatus, progress: 100 },
    { code: 'PT-03', name: 'Post-Tension Central Spine West (R2-C)', x1: -12.5, x2: 0, y1: 60.2, y2: 71.8, status: 'IN_PROGRESS' as ZoneStatus, progress: 82 },
    { code: 'PT-04', name: 'Post-Tension Central Spine East (R1-A)', x1: 0, x2: 12.5, y1: 60.2, y2: 71.8, status: 'IN_PROGRESS' as ZoneStatus, progress: 74 },
    { code: 'PT-05', name: 'Post-Tension Pier Span East (R1-B)', x1: 12.5, x2: 25.5, y1: 60.2, y2: 71.8, status: 'IN_PROGRESS' as ZoneStatus, progress: 60 },
    { code: 'PT-06', name: 'Post-Tension East Transition (R1-C)', x1: 25.5, x2: 38, y1: 60.2, y2: 68.5, status: 'UNDER_REVIEW' as ZoneStatus, progress: 92 },
  ];

  ptBays.forEach((bay, i) => {
    zones.push(
      makeZone({
        uuid: `4c8a1000-0005-4a00-8000-00000000050${i + 1}`,
        handle: `5E0${i + 1}`,
        entityType: 'Hatch',
        layer: 'DASH_POST_TENSION',
        code: bay.code,
        name: bay.name,
        category: 'AREA 3 · POST-TENSION',
        lot: 'POST_TENSION_DECK',
        status: bay.status,
        progress: bay.progress,
        contractor: 'AeroBridge Prestressing',
        startDate: '2026-01-15',
        endDate: '2026-10-30',
        observations: 'Tendon stressing & grouting logged at +9.40m deck elevation.',
        aciColor: 40,
        trueColorHex: '#EAB308',
        elevation: 9.4,
        rawGeometry: {
          kind: 'Contours',
          contours: [
            {
              closed: true,
              vertices: [
                { x: bay.x1, y: bay.y1 },
                { x: bay.x2, y: bay.y1 },
                { x: bay.x2, y: bay.y2 },
                { x: bay.x1, y: bay.y2 },
              ],
            },
          ],
        },
        phase: 'Phase 01',
      })
    );
  });

  // 4. Terminal Apron & Curbside Slab Zones (AREA TER · TERMINAL)
  // Left & Right Curved Approach Slabs + Central Terminal Interface (with an inner service hatch island hole!)
  zones.push(
    makeZone({
      uuid: '4c8a1000-0006-4a00-8000-000000000601',
      handle: '6F01',
      entityType: 'Hatch',
      layer: 'DASH_TERMINAL',
      code: 'TER-W',
      name: 'Curbside West Apron Slab (Sector N)',
      category: 'AREA TER · TERMINAL',
      lot: 'TERMINAL_APRON',
      status: 'IN_PROGRESS',
      progress: 58,
      contractor: 'Horizon Civil Works',
      startDate: '2026-04-01',
      endDate: '2026-12-20',
      observations: 'Curved outer roadway deck flanking MSE Wall 1 & Cast-in-Place ramp.',
      aciColor: 9,
      trueColorHex: '#CBD5E1',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: buildAnnularSector(leftCenter.x, leftCenter.y, rMid1 + 1.4, rOuter, 176, 92),
          },
        ],
      },
      phase: 'Phase 01',
    })
  );

  zones.push(
    makeZone({
      uuid: '4c8a1000-0006-4a00-8000-000000000602',
      handle: '6F02',
      entityType: 'Hatch',
      layer: 'DASH_TERMINAL',
      code: 'TER-E',
      name: 'Curbside East Apron Slab (Sector M)',
      category: 'AREA TER · TERMINAL',
      lot: 'TERMINAL_APRON',
      status: 'IN_PROGRESS',
      progress: 44,
      contractor: 'Horizon Civil Works',
      startDate: '2026-04-15',
      endDate: '2027-01-15',
      observations: 'Symmetric East curbside approach slab with drainage channels.',
      aciColor: 9,
      trueColorHex: '#CBD5E1',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: buildAnnularSector(rightCenter.x, rightCenter.y, rMid1 + 1.4, rOuter, 88, 4),
          },
        ],
      },
      phase: 'Phase 02',
    })
  );

  // Central Terminal Interface Zone with an explicit inner Hatch Island Hole (elevation shaft / void)
  zones.push(
    makeZone({
      uuid: '4c8a1000-0006-4a00-8000-000000000603',
      handle: '6F03',
      entityType: 'Hatch',
      layer: 'DASH_TERMINAL',
      code: 'TER-C',
      name: 'Central Terminal Interface Deck (with Service Void)',
      category: 'AREA TER · TERMINAL',
      lot: 'TERMINAL_APRON',
      status: 'IN_PROGRESS',
      progress: 65,
      contractor: 'Horizon Civil Works',
      startDate: '2026-02-10',
      endDate: '2026-12-30',
      observations: 'Associative Hatch with 1 internal service courtyard island excluded from net area.',
      aciColor: 9,
      trueColorHex: '#E2E8F0',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            isHole: false,
            vertices: [
              { x: -38, y: 68.5 },
              { x: -24, y: 68.5 },
              { x: -24, y: 73.5 },
              { x: -12, y: 73.5 },
              { x: -12, y: 75.5 },
              { x: 16, y: 75.5 },
              { x: 16, y: 73.5 },
              { x: 28, y: 73.5 },
              { x: 28, y: 72.5 },
              { x: 38, y: 72.5 },
              { x: 38, y: 56 },
              { x: -38, y: 56 },
            ],
          },
          {
            closed: true,
            isHole: true,
            vertices: [
              { x: -30, y: 61.5 },
              { x: -30, y: 66.5 },
              { x: 30, y: 66.5 },
              { x: 30, y: 61.5 },
            ],
          },
        ],
      },
      phase: 'Phase 01',
    })
  );

  // 5. Background CAD Reference Layers (Terminal Roof Outline, Pier Columns, Structural Grid, Callouts)
  // Terminal Roof Concourse Polygon (Dashed reference outline)
  const roofOutline = analyzeRawGeometry({
    kind: 'Contours',
    contours: [
      {
        closed: true,
        vertices: [
          { x: -94, y: 78 },
          { x: -38, y: 95 },
          { x: -5, y: 138 },
          { x: 0, y: 135 },
          { x: 5, y: 138 },
          { x: 38, y: 95 },
          { x: 94, y: 78 },
          { x: 90, y: 69 },
          { x: 38, y: 84 },
          { x: 29, y: 86 },
          { x: 29, y: 77 },
          { x: -29, y: 77 },
          { x: -29, y: 86 },
          { x: -38, y: 84 },
          { x: -90, y: 69 },
        ],
      },
    ],
  });

  backgroundEntities.push({
    id: 'bg-terminal-roof',
    handle: '9A01',
    entityType: 'Polyline',
    layer: 'REF_TERMINAL_ROOF',
    stroke: '#94A3B8',
    strokeWidth: 0.35,
    dashArray: '1.8 1.2',
    opacity: 0.7,
    d: roofOutline.svgPath,
  });

  // Outer terminal concourse setback envelope (rose/pink dashed line from CAD model)
  const setbackOutline = analyzeRawGeometry({
    kind: 'Contours',
    contours: [
      {
        closed: false,
        vertices: [
          { x: -97, y: 76 },
          { x: -99, y: 81 },
          { x: -41, y: 98 },
          { x: -6, y: 144 },
          { x: 0, y: 140 },
          { x: 6, y: 144 },
          { x: 41, y: 98 },
          { x: 99, y: 81 },
          { x: 97, y: 76 },
        ],
      },
    ],
  });
  backgroundEntities.push({
    id: 'bg-setback-envelope',
    handle: '9A02',
    entityType: 'Polyline',
    layer: 'REF_TERMINAL_ROOF',
    stroke: '#F43F5E',
    strokeWidth: 0.25,
    dashArray: '2.5 1.0 0.5 1.0',
    opacity: 0.45,
    d: setbackOutline.svgPath,
  });

  // Pier Columns along central bridge front edge (Circles at Y = 54.5, X = -33 to +33)
  for (let i = 0; i < 23; i++) {
    const px = -33 + i * 3;
    const py = 54.5;
    const colSvg = analyzeRawGeometry({
      kind: 'Circle',
      center: { x: px, y: py },
      radius: 0.65,
    });
    backgroundEntities.push({
      id: `bg-pier-${i}`,
      handle: `9B${(10 + i).toString(16).toUpperCase()}`,
      entityType: 'Circle',
      layer: 'REF_PIER_COLUMNS',
      stroke: '#334155',
      fill: '#E2E8F0',
      strokeWidth: 0.25,
      d: colSvg.svgPath,
    });
  }

  // Sector Callout Badges & Arrows (N, M, R2, R1, CURB_LEFT SIDE, CURB_RIGHT SIDE)
  backgroundEntities.push(
    {
      id: 'bg-callout-N',
      handle: '9C01',
      entityType: 'BlockReference',
      layer: 'REF_ANNOTATIONS',
      stroke: '#0F172A',
      strokeWidth: 0.3,
      d: 'M -73 -35 L -79 -50',
      label: 'N',
      labelPosition: { x: -73, y: 31 },
      labelColor: '#22C55E',
      labelVariant: 'callout',
    },
    {
      id: 'bg-callout-M',
      handle: '9C02',
      entityType: 'BlockReference',
      layer: 'REF_ANNOTATIONS',
      stroke: '#0F172A',
      strokeWidth: 0.3,
      d: 'M 73 -35 L 79 -50',
      label: 'M',
      labelPosition: { x: 73, y: 31 },
      labelColor: '#22C55E',
      labelVariant: 'callout',
    },
    {
      id: 'bg-callout-R2',
      handle: '9C03',
      entityType: 'BlockReference',
      layer: 'REF_ANNOTATIONS',
      stroke: '#0F172A',
      strokeWidth: 0.3,
      d: 'M -18 -51 L -21 -60',
      label: 'R2',
      labelPosition: { x: -18, y: 47 },
      labelColor: '#94A3B8',
      labelVariant: 'callout',
    },
    {
      id: 'bg-callout-R1',
      handle: '9C04',
      entityType: 'BlockReference',
      layer: 'REF_ANNOTATIONS',
      stroke: '#0F172A',
      strokeWidth: 0.3,
      d: 'M 18 -51 L 21 -60',
      label: 'R1',
      labelPosition: { x: 18, y: 47 },
      labelColor: '#94A3B8',
      labelVariant: 'callout',
    },
    {
      id: 'bg-callout-left-curb',
      handle: '9C05',
      entityType: 'DBText',
      layer: 'REF_ANNOTATIONS',
      stroke: '#0369A1',
      strokeWidth: 0.25,
      d: '',
      label: 'A · CURB_LEFT SIDE',
      labelPosition: { x: -102, y: -4 },
      labelColor: '#0284C7',
      labelVariant: 'badge-left',
    },
    {
      id: 'bg-callout-right-curb',
      handle: '9C06',
      entityType: 'DBText',
      layer: 'REF_ANNOTATIONS',
      stroke: '#B91C1C',
      strokeWidth: 0.25,
      d: '',
      label: '01 · CURB_RIGHT SIDE',
      labelPosition: { x: 102, y: -4 },
      labelColor: '#DC2626',
      labelVariant: 'badge-right',
    }
  );

  // Diagnostics for transparency
  diagnostics.push(
    {
      id: 'diag-1',
      severity: 'info',
      code: 'BULGE_PRECISION_VERIFIED',
      message: '32 curved LWPOLYLINE ramp zones extracted with exact circular Bulge arcs (zero polyline tessellation distortion).',
      layer: 'DASH_MSE_WALL_1',
      timestamp: '2026-12-05T13:30:00.000Z',
    },
    {
      id: 'diag-2',
      severity: 'info',
      code: 'HATCH_ISLAND_DEDUCTED',
      message: 'Zone TER-C (6F03) contains 1 associative internal island hole (300.00 m²) subtracted from gross area.',
      handle: '6F03',
      layer: 'DASH_TERMINAL',
      timestamp: '2026-12-05T13:30:00.000Z',
    },
    {
      id: 'diag-3',
      severity: 'warning',
      code: 'ELEVATION_PROJECTION',
      message: 'Post-Tension deck bays PT-01..PT-06 reside at Elevation +9.40m; projected orthogonally onto WCS XY plane.',
      layer: 'DASH_POST_TENSION',
      timestamp: '2026-12-05T13:30:00.000Z',
    }
  );

  const layers: LayerInfo[] = [
    {
      name: 'DASH_MSE_WALL_1',
      category: 'AREA 1 · MSE WALL 1',
      colorHex: '#23586C',
      aciColor: 140,
      visible: true,
      locked: false,
      frozen: false,
      isBackground: false,
      entityCount: 16,
    },
    {
      name: 'DASH_CAST_IN_PLACE',
      category: 'AREA 2 · CAST IN PLACE',
      colorHex: '#9C5B25',
      aciColor: 30,
      visible: true,
      locked: false,
      frozen: false,
      isBackground: false,
      entityCount: 16,
    },
    {
      name: 'DASH_POST_TENSION',
      category: 'AREA 3 · POST-TENSION',
      colorHex: '#EAB308',
      aciColor: 40,
      visible: true,
      locked: false,
      frozen: false,
      isBackground: false,
      entityCount: 6,
    },
    {
      name: 'DASH_TERMINAL',
      category: 'AREA TER · TERMINAL',
      colorHex: '#94A3B8',
      aciColor: 9,
      visible: true,
      locked: false,
      frozen: false,
      isBackground: false,
      entityCount: 3,
    },
    {
      name: 'REF_TERMINAL_ROOF',
      category: 'Background Reference',
      colorHex: '#94A3B8',
      aciColor: 8,
      visible: true,
      locked: true,
      frozen: false,
      isBackground: true,
      entityCount: 2,
    },
    {
      name: 'REF_PIER_COLUMNS',
      category: 'Structural Reference',
      colorHex: '#475569',
      aciColor: 7,
      visible: true,
      locked: true,
      frozen: false,
      isBackground: true,
      entityCount: 23,
    },
    {
      name: 'REF_ANNOTATIONS',
      category: 'CAD Callouts',
      colorHex: '#0F172A',
      aciColor: 7,
      visible: true,
      locked: true,
      frozen: false,
      isBackground: true,
      entityCount: 6,
    },
  ];

  const lots: LotEntity[] = [
    { id: 'lot-mse', code: 'LOT-01', name: 'MSE Retaining Walls', colorHex: '#23586C', order: 1, visible: true },
    { id: 'lot-cip', code: 'LOT-02', name: 'Cast-in-Place Concrete', colorHex: '#9C5B25', order: 2, visible: true },
    { id: 'lot-pt', code: 'LOT-03', name: 'Post-Tensioned Deck', colorHex: '#EAB308', order: 3, visible: true },
    { id: 'lot-ter', code: 'LOT-04', name: 'Terminal Apron & Slabs', colorHex: '#0284C7', order: 4, visible: true },
    { id: 'lot-unassigned', code: 'UNASSIGNED', name: 'Non classées / Unassigned', colorHex: '#94A3B8', order: 99, visible: true },
  ];

  const lotByKey: Record<string, { id: string; name: string }> = {
    RETAINING_STRUCTURES: { id: 'lot-mse', name: 'LOT-01 · MSE Retaining Walls' },
    CONCRETE_WALLS: { id: 'lot-cip', name: 'LOT-02 · Cast-in-Place Concrete' },
    POST_TENSION_DECK: { id: 'lot-pt', name: 'LOT-03 · Post-Tensioned Deck' },
    TERMINAL_APRON: { id: 'lot-ter', name: 'LOT-04 · Terminal Apron & Slabs' },
  };

  for (const z of zones) {
    const mapped = lotByKey[z.metadata.lot];
    if (mapped) {
      z.metadata.lotId = mapped.id;
      z.metadata.lot = mapped.name;
    }
  }

  // Flag two realistic verification cases (multi-text candidate + pending verification) for the Validation Center
  if (zones[38]) {
    zones[38].textCandidates = ['TER-W', 'SECTOR-N-APRON', 'CURB-LEFT'];
    zones[38].validationStatus = 'TO_VERIFY';
    zones[38].confidence = 0.72;
  }
  if (zones[34]) {
    zones[34].validationStatus = 'TO_VERIFY';
    zones[34].confidence = 0.81;
  }

  const anomalyMap = detectPlanAnomalies(zones, layers);
  for (const z of zones) {
    const list = anomalyMap.get(z.uuid) ?? [];
    z.anomalies = list;
    if (list.some((a) => a.severity === 'critical')) {
      z.validationStatus = 'ANOMALY';
    } else if (list.some((a) => a.severity === 'warning') && z.validationStatus === 'VALIDATED') {
      z.validationStatus = 'TO_VERIFY';
    }
  }

  const rules: ClassificationRule[] = [
    {
      id: 'rule-mse',
      name: 'MSE Wall Prefix → LOT-01',
      enabled: true,
      priority: 1,
      matchType: 'layerPrefix',
      pattern: 'DASH_MSE_',
      targetLotId: 'lot-mse',
      targetCategory: 'AREA 1 · MSE WALL 1',
    },
    {
      id: 'rule-cip',
      name: 'Cast-in-Place Layer → LOT-02',
      enabled: true,
      priority: 2,
      matchType: 'layerExact',
      pattern: 'DASH_CAST_IN_PLACE',
      targetLotId: 'lot-cip',
      targetCategory: 'AREA 2 · CAST IN PLACE',
    },
    {
      id: 'rule-pt',
      name: 'PT Code Regex → LOT-03',
      enabled: true,
      priority: 3,
      matchType: 'codeRegex',
      pattern: '^PT-\\d+',
      targetLotId: 'lot-pt',
      targetCategory: 'AREA 3 · POST-TENSION',
    },
    {
      id: 'rule-ter',
      name: 'Terminal Layer → LOT-04',
      enabled: true,
      priority: 4,
      matchType: 'layerPrefix',
      pattern: 'DASH_TERM',
      targetLotId: 'lot-ter',
      targetCategory: 'AREA TER · TERMINAL',
    },
  ];

  const bbox = { minX: -116, minY: -10, maxX: 116, maxY: 146 };

  return {
    schemaVersion: '1.0',
    projectId: 'PRJ-AIRPORT-CURBSIDE-01',
    projectName: 'Terminal Curbside Arrangement & Elevated Deck',
    document: {
      id: 'doc-curbside-v2-8841',
      name: 'CURBSIDE_ARRENGEMENT_ZONES-V2-Model.dwg',
      units: 'Meters',
      unitToMetersFactor: 1,
      coordinateSystem: 'WCS',
      revision: 14,
      extractedAt: '2026-12-05T13:30:00.000Z',
      sourceType: 'WORKSPACE_BRIDGE',
    },
    boundingBox: bbox,
    viewBox: wcsBBoxToSvgViewBox(bbox, 0.05),
    layers,
    lots,
    rules,
    zones,
    backgroundEntities,
    diagnostics,
  };
}

/**
 * Second switchable DWG drawing to demonstrate document isolation,
 * Buildings with Courtyard Holes, Circles, Ellipses, Roads, and Underground Utilities.
 */
export function buildCampusInfrastructurePlan(): PlanDocument {
  const zones: ZoneEntity[] = [
    makeZone({
      uuid: '7f100000-0001-4b00-9000-000000000001',
      handle: 'C101',
      entityType: 'Hatch',
      layer: 'DASH_BUILDING',
      code: 'BLD-001',
      name: 'Administration & Control Building (Courtyard Island)',
      category: 'BUILDING',
      lot: 'ARCHITECTURE',
      status: 'IN_PROGRESS',
      progress: 68,
      contractor: 'Meridian Builders',
      startDate: '2026-01-20',
      endDate: '2026-12-15',
      observations: 'Outer building footprint with central landscaped atrium excluded.',
      aciColor: 5,
      trueColorHex: '#2563EB',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            isHole: false,
            vertices: [
              { x: 10, y: 20 },
              { x: 65, y: 20 },
              { x: 65, y: 60 },
              { x: 10, y: 60 },
            ],
          },
          {
            closed: true,
            isHole: true,
            vertices: [
              { x: 26, y: 31 },
              { x: 26, y: 49 },
              { x: 49, y: 49 },
              { x: 49, y: 31 },
            ],
          },
        ],
      },
      phase: 'Phase 01',
    }),
    makeZone({
      uuid: '7f100000-0002-4b00-9000-000000000002',
      handle: 'C102',
      entityType: 'Polyline',
      layer: 'DASH_ROADS',
      code: 'VRD-01',
      name: 'Main Access Boulevard (Curved Fillet)',
      category: 'ROADS',
      lot: 'CIVIL_VRD',
      status: 'COMPLETED',
      progress: 100,
      contractor: 'Eurovia Paving',
      startDate: '2026-01-05',
      endDate: '2026-06-30',
      observations: 'Asphalt binder + wearing course completed.',
      aciColor: 8,
      trueColorHex: '#475569',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 95, y: 0, bulge: 0.41421356 },
              { x: 115, y: 20 },
              { x: 115, y: 78 },
              { x: 103, y: 78 },
              { x: 103, y: 22, bulge: -0.41421356 },
              { x: 91, y: 10 },
              { x: 0, y: 10 },
            ],
          },
        ],
      },
      phase: 'Phase 01',
    }),
    makeZone({
      uuid: '7f100000-0003-4b00-9000-000000000003',
      handle: 'C103',
      entityType: 'Circle',
      layer: 'DASH_UTILITIES',
      code: 'UTL-R01',
      name: 'Stormwater Retention Tank (Circular)',
      category: 'UTILITIES',
      lot: 'HYDRAULIC_NETWORKS',
      status: 'UNDER_REVIEW',
      progress: 94,
      contractor: 'HydroTech Systems',
      startDate: '2026-03-01',
      endDate: '2026-09-15',
      observations: 'Hydrostatic tightness test passed; awaiting final punch-list.',
      aciColor: 4,
      trueColorHex: '#0891B2',
      rawGeometry: {
        kind: 'Circle',
        center: { x: 84, y: 36 },
        radius: 12,
      },
      phase: 'Phase 01',
    }),
    makeZone({
      uuid: '7f100000-0004-4b00-9000-000000000004',
      handle: 'C104',
      entityType: 'Ellipse',
      layer: 'DASH_LANDSCAPE',
      code: 'LND-01',
      name: 'Elliptical Civic Forecourt Plaza',
      category: 'LANDSCAPE',
      lot: 'LANDSCAPING',
      status: 'DELAYED',
      progress: 32,
      contractor: 'GreenScape Urban',
      startDate: '2026-05-01',
      endDate: '2026-11-30',
      observations: 'Granite paver delivery delayed by 3 weeks.',
      aciColor: 3,
      trueColorHex: '#15803D',
      rawGeometry: {
        kind: 'Ellipse',
        center: { x: 84, y: 64 },
        majorRadius: 15,
        minorRadius: 9,
        rotationRad: 0.25,
      },
      phase: 'Phase 02',
    }),
    makeZone({
      uuid: '7f100000-0005-4b00-9000-000000000005',
      handle: 'C105',
      entityType: 'Polyline',
      layer: 'DASH_PARKING',
      code: 'PRK-02',
      name: 'North Visitor Parking Bay',
      category: 'PARKING',
      lot: 'CIVIL_VRD',
      status: 'NOT_STARTED',
      progress: 0,
      contractor: 'Eurovia Paving',
      startDate: '2026-09-01',
      endDate: '2027-02-28',
      observations: 'Scheduled for Phase 02 earthworks.',
      aciColor: 7,
      trueColorHex: '#64748B',
      rawGeometry: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 10, y: 66 },
              { x: 65, y: 66 },
              { x: 65, y: 84 },
              { x: 10, y: 84 },
            ],
          },
        ],
      },
      phase: 'Phase 02',
    }),
  ];

  const layers: LayerInfo[] = [
    { name: 'DASH_BUILDING', category: 'BUILDING', colorHex: '#2563EB', aciColor: 5, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 1 },
    { name: 'DASH_ROADS', category: 'ROADS', colorHex: '#475569', aciColor: 8, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 1 },
    { name: 'DASH_UTILITIES', category: 'UTILITIES', colorHex: '#0891B2', aciColor: 4, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 1 },
    { name: 'DASH_LANDSCAPE', category: 'LANDSCAPE', colorHex: '#15803D', aciColor: 3, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 1 },
    { name: 'DASH_PARKING', category: 'PARKING', colorHex: '#64748B', aciColor: 7, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 1 },
  ];

  const lots: LotEntity[] = [
    { id: 'lot-arch', code: 'LOT-ARCH', name: 'Architecture & Buildings', colorHex: '#2563EB', order: 1, visible: true },
    { id: 'lot-vrd', code: 'LOT-VRD', name: 'Roads & Parking (VRD)', colorHex: '#475569', order: 2, visible: true },
    { id: 'lot-hyd', code: 'LOT-HYD', name: 'Hydraulic Utilities', colorHex: '#0891B2', order: 3, visible: true },
    { id: 'lot-lnd', code: 'LOT-LND', name: 'Urban Landscaping', colorHex: '#15803D', order: 4, visible: true },
    { id: 'lot-unassigned', code: 'UNASSIGNED', name: 'Non classées / Unassigned', colorHex: '#94A3B8', order: 99, visible: true },
  ];

  const campusLotMap: Record<string, { id: string; name: string }> = {
    ARCHITECTURE: { id: 'lot-arch', name: 'LOT-ARCH · Architecture & Buildings' },
    CIVIL_VRD: { id: 'lot-vrd', name: 'LOT-VRD · Roads & Parking (VRD)' },
    HYDRAULIC_NETWORKS: { id: 'lot-hyd', name: 'LOT-HYD · Hydraulic Utilities' },
    LANDSCAPING: { id: 'lot-lnd', name: 'LOT-LND · Urban Landscaping' },
  };
  for (const z of zones) {
    const m = campusLotMap[z.metadata.lot];
    if (m) {
      z.metadata.lotId = m.id;
      z.metadata.lot = m.name;
    }
  }
  const anomalyMap = detectPlanAnomalies(zones, layers);
  for (const z of zones) {
    z.anomalies = anomalyMap.get(z.uuid) ?? [];
  }

  const rules: ClassificationRule[] = [
    {
      id: 'rule-c-bld',
      name: 'Building Layer → LOT-ARCH',
      enabled: true,
      priority: 1,
      matchType: 'layerExact',
      pattern: 'DASH_BUILDING',
      targetLotId: 'lot-arch',
    },
    {
      id: 'rule-c-vrd',
      name: 'Parking Text → LOT-VRD',
      enabled: true,
      priority: 2,
      matchType: 'containedText',
      pattern: 'PARKING',
      targetLotId: 'lot-vrd',
    },
  ];

  const bbox = { minX: 0, minY: 0, maxX: 115, maxY: 84 };

  return {
    schemaVersion: '1.0',
    projectId: 'PRJ-CAMPUS-PHASE2',
    projectName: 'Campus Infrastructure & Utilities Phase 2',
    document: {
      id: 'doc-campus-phase2-3310',
      name: 'CAMPUS_UTILITIES_PHASE2.dwg',
      units: 'Meters',
      unitToMetersFactor: 1,
      coordinateSystem: 'WCS',
      revision: 6,
      extractedAt: '2026-12-05T13:30:00.000Z',
      sourceType: 'WORKSPACE_BRIDGE',
    },
    boundingBox: bbox,
    viewBox: wcsBBoxToSvgViewBox(bbox, 0.08),
    layers,
    lots,
    rules,
    zones,
    backgroundEntities: [],
    diagnostics: [
      {
        id: 'diag-camp-1',
        severity: 'info',
        code: 'MULTI_ENTITY_EXTRACTED',
        message: 'Extracted Hatch (with island hole), Bulge Polyline, Circle, and rotated Ellipse native entities.',
        timestamp: '2026-12-05T13:30:00.000Z',
      },
    ],
  };
}
