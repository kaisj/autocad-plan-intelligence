/**
 * KJL DEMO Multi-Level Airport Terminal — EXPLICITLY LABELED DEMONSTRATION DATA.
 * Never presented as extracted from a real DWG or validated OEM specification.
 *
 * Three aligned levels in true meters WCS (X: -100..100, Y: -60..98):
 *   L-1 : Galerie BHS & Technique (-5.50 m)
 *   L0  : Landside, Curbside (exact AutoCAD bulge arcs) & Arrivées (0.00 m)
 *   L1  : Départs, Sûreté, Airside & Jetée d'Embarquement A1–A5 (+6.00 m)
 */
import {
  DEFAULT_CATEGORIES,
  DEFAULT_CONSTRUCTION_STATUSES,
  DEFAULT_GRAPHIC_STYLE,
  DEFAULT_LAYER_PRESETS,
  DEFAULT_LOTS,
  DEFAULT_SEPARATION_RULES,
} from '../schema/catalogs';
import type {
  AirportProject,
  BaggageFlow,
  CadVertex,
  CirculationNode,
  CirculationSegment,
  Drawing,
  EntityGeometry,
  Equipment,
  Layer,
  Level,
  PassengerFlow,
  ProgressRecord,
  Route,
  Scenario,
  VehicleFlow,
  Zone,
} from '../schema/types';
import { createEntityGeometry, polylineLength } from '../engines/geometryEngine';
import { computeZoneAdjacencies } from '../engines/zoneIntelligenceEngine';
import { runProjectValidation } from '../engines/validationEngine';

const NOW = '2026-12-23T09:00:00.000Z';

function rectVerts(x: number, y: number, w: number, h: number): CadVertex[] {
  return [
    { x, y, bulge: 0 },
    { x: x + w, y, bulge: 0 },
    { x: x + w, y: y + h, bulge: 0 },
    { x, y: y + h, bulge: 0 },
  ];
}

function annularSectorVerts(cx: number, cy: number, rIn: number, rOut: number, a1Deg: number, a2Deg: number): CadVertex[] {
  const a1 = (a1Deg * Math.PI) / 180;
  const a2 = (a2Deg * Math.PI) / 180;
  const dTheta = a2 - a1;
  const bOut = Math.tan(dTheta / 4);
  const bIn = -bOut;
  return [
    { x: cx + rOut * Math.cos(a1), y: cy + rOut * Math.sin(a1), bulge: bOut },
    { x: cx + rOut * Math.cos(a2), y: cy + rOut * Math.sin(a2), bulge: 0 },
    { x: cx + rIn * Math.cos(a2), y: cy + rIn * Math.sin(a2), bulge: bIn },
    { x: cx + rIn * Math.cos(a1), y: cy + rIn * Math.sin(a1), bulge: 0 },
  ];
}

export function buildDemoAirportProject(): AirportProject {
  const drawingId = 'dwg-demo-kjl-terminal';

  const levels: Level[] = [
    {
      id: 'lvl-b1', code: 'L-1', name: 'Galerie BHS & Technique', nameEn: 'BHS & Technical Basement',
      elevationMeters: -5.5, order: -1, drawingIds: [drawingId], originOffset: { x: 0, y: 0 },
      floorToFloorHeightM: 5.5, colorHex: '#06B6D4', visible: true,
      description: 'Tri automatique des bagages, EDS X-ray, EBS, Make-up & locaux MEP.',
    },
    {
      id: 'lvl-0', code: 'L0', name: 'Landside, Curbside & Arrivées', nameEn: 'Landside, Curbside & Arrivals',
      elevationMeters: 0, order: 0, drawingIds: [drawingId], originOffset: { x: 0, y: 0 },
      floorToFloorHeightM: 6.0, colorHex: '#10B981', visible: true,
      description: 'Dépose-minute courbe, parkings, bus, taxis, arrivées, livraison bagages & douane.',
    },
    {
      id: 'lvl-1', code: 'L1', name: 'Départs, Airside & Embarquement', nameEn: 'Departures, Airside & Gates',
      elevationMeters: 6.0, order: 1, drawingIds: [drawingId], originOffset: { x: 0, y: 0 },
      floorToFloorHeightM: 7.2, colorHex: '#3B82F6', visible: true,
      description: 'Check-in, contrôle sûreté (PIF), passeports, Duty Free, salon & 5 portes A1–A5.',
    },
  ];

  const drawings: Drawing[] = [
    {
      id: drawingId,
      name: 'KJL_DEMO_TERMINAL_MULTI_NIVEAUX',
      fileName: 'KJL_DEMO_TERMINAL_V2.dwg [DEMO]',
      sourceType: 'DEMO_SAMPLE',
      units: 'Meters',
      unitToMetersFactor: 1,
      isUnitlessFallback: false,
      scaleLabel: '1:500',
      coordinateFrame: {
        targetSystem: 'WCS', yAxisSvgInverted: true,
        ucsOrigin: { x: 0, y: 0, z: 0 },
        ucsXAxis: { x: 1, y: 0, z: 0 },
        ucsYAxis: { x: 0, y: 1, z: 0 },
        ucsZAxis: { x: 0, y: 0, z: 1 },
      },
      revision: 1, extractedAt: NOW, isReadOnly: true,
      notes: 'Jeu de données de démonstration généré paramétriquement (non issu d’un DWG client).',
    },
  ];

  const layers: Layer[] = [
    { id: 'lyr-arch', drawingId, name: 'A-WALL-SHELL', category: 'Architecture', colorHex: '#475569', aciColor: 8, visible: true, locked: true, frozen: false, isBackground: true, entityCount: 0 },
    { id: 'lyr-grid', drawingId, name: 'S-STRUCT-GRID', category: 'Structure', colorHex: '#94A3B8', aciColor: 9, visible: true, locked: true, frozen: false, isBackground: true, entityCount: 0 },
    { id: 'lyr-apron', drawingId, name: 'AIR-APRON-STANDS', category: 'Airside', colorHex: '#64748B', aciColor: 7, visible: true, locked: true, frozen: false, isBackground: true, entityCount: 0 },
    { id: 'lyr-zones-land', drawingId, name: 'DASH_ZONES_LANDSIDE', category: 'Landside', colorHex: '#3B82F6', aciColor: 5, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 0 },
    { id: 'lyr-zones-air', drawingId, name: 'DASH_ZONES_AIRSIDE', category: 'Airside', colorHex: '#6366F1', aciColor: 140, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 0 },
    { id: 'lyr-zones-bhs', drawingId, name: 'DASH_ZONES_BHS', category: 'BHS', colorHex: '#06B6D4', aciColor: 4, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 0 },
    { id: 'lyr-zones-curb', drawingId, name: 'DASH_CURBSIDE_MSE', category: 'Curbside', colorHex: '#F97316', aciColor: 30, visible: true, locked: false, frozen: false, isBackground: false, entityCount: 0 },
  ];

  const geometries: EntityGeometry[] = [];
  const zones: Zone[] = [];
  let handleSeq = 100;
  const nextHandle = () => (handleSeq++).toString(16).toUpperCase();

  const addBgRect = (levelId: string, layerId: string, x: number, y: number, w: number, h: number, stroke: string, strokeWidth = 0.6, dash?: string, opacity = 0.7) => {
    geometries.push(createEntityGeometry({
      dwgHandle: nextHandle(), drawingId, levelId, layerId, entityType: 'LightweightPolyline',
      rawGeometry: { kind: 'Contours', contours: [{ closed: true, vertices: rectVerts(x, y, w, h) }] },
      trueColorHex: stroke, strokeWidth, dashArray: dash, opacity,
    }));
  };

  const addBgLine = (levelId: string, layerId: string, x1: number, y1: number, x2: number, y2: number, stroke: string, strokeWidth = 0.35, dash?: string, opacity = 0.5) => {
    geometries.push(createEntityGeometry({
      dwgHandle: nextHandle(), drawingId, levelId, layerId, entityType: 'Line',
      rawGeometry: { kind: 'Polyline', closed: false, vertices: [{ x: x1, y: y1 }, { x: x2, y: y2 }] },
      trueColorHex: stroke, strokeWidth, dashArray: dash, opacity,
    }));
  };

  const addBgAircraft = (levelId: string, cx: number, cy: number) => {
    // Minimal architectural aircraft footprint on apron (nose pointing down toward jetbridge)
    const fuselage: CadVertex[] = [
      { x: cx, y: cy - 11 }, { x: cx + 2.2, y: cy - 6 }, { x: cx + 2.2, y: cy + 12 },
      { x: cx, y: cy + 16 }, { x: cx - 2.2, y: cy + 12 }, { x: cx - 2.2, y: cy - 6 },
    ];
    const wings: CadVertex[] = [
      { x: cx - 2, y: cy + 1 }, { x: cx - 15.5, y: cy + 7 }, { x: cx - 15, y: cy + 9 },
      { x: cx - 2, y: cy + 5.5 }, { x: cx + 2, y: cy + 5.5 }, { x: cx + 15, y: cy + 9 },
      { x: cx + 15.5, y: cy + 7 }, { x: cx + 2, y: cy + 1 },
    ];
    const tail: CadVertex[] = [
      { x: cx - 1.5, y: cy + 12.5 }, { x: cx - 6, y: cy + 15 }, { x: cx - 5.5, y: cy + 16 },
      { x: cx + 5.5, y: cy + 16 }, { x: cx + 6, y: cy + 15 }, { x: cx + 1.5, y: cy + 12.5 },
    ];
    for (const v of [fuselage, wings, tail]) {
      geometries.push(createEntityGeometry({
        dwgHandle: nextHandle(), drawingId, levelId, layerId: 'lyr-apron', entityType: 'Polyline',
        rawGeometry: { kind: 'Contours', contours: [{ closed: true, vertices: v }] },
        trueColorHex: '#64748B', strokeWidth: 0.35, dashArray: '1.6 1.2', opacity: 0.45,
      }));
    }
    // Jetbridge
    addBgLine(levelId, 'lyr-apron', cx, cy - 11.5, cx, 78, '#64748B', 0.9, undefined, 0.55);
  };

  // Structural shell & column grid on all 3 floors
  for (const lv of levels) {
    addBgRect(lv.id, 'lyr-arch', -70, 0, 140, 56, '#334155', 0.9, undefined, 0.85);
    for (let gx = -56; gx <= 56; gx += 14) {
      addBgLine(lv.id, 'lyr-grid', gx, 0, gx, 56, '#94A3B8', 0.18, '2 2', 0.35);
    }
    for (let gy = 14; gy <= 42; gy += 14) {
      addBgLine(lv.id, 'lyr-grid', -70, gy, 70, gy, '#94A3B8', 0.18, '2 2', 0.35);
    }
  }
  // Pier & Apron stands on L1
  addBgRect('lvl-1', 'lyr-arch', -58, 56, 116, 22, '#334155', 0.9, undefined, 0.85);
  addBgLine('lvl-1', 'lyr-apron', -92, 79, 92, 79, '#475569', 0.4, '4 2', 0.5);
  [-46, -23, 0, 23, 46].forEach((ax) => addBgAircraft('lvl-1', ax, 94));
  // Curbside roadway outlines on L0
  addBgRect('lvl-0', 'lyr-arch', -88, -22, 176, 18, '#64748B', 0.45, '3 2', 0.5);

  const addZone = (params: {
    id: string; code: string; name: string; levelId: string; layerId: string;
    categoryId: string; lotId: string; access: Zone['accessRestriction'];
    verts: CadVertex[]; capPax?: number | null; groupTag?: string;
    idSource?: Zone['identificationSource']; conf?: number; obs?: string;
  }) => {
    const geom = createEntityGeometry({
      dwgHandle: nextHandle(), drawingId, levelId: params.levelId, layerId: params.layerId,
      entityType: 'LightweightPolyline',
      rawGeometry: { kind: 'Contours', contours: [{ closed: true, vertices: params.verts }] },
      trueColorHex: DEFAULT_CATEGORIES.find((c) => c.id === params.categoryId)?.colorHex ?? '#64748B',
    });
    geometries.push(geom);
    zones.push({
      id: params.id, code: params.code, name: params.name, levelId: params.levelId,
      geometryRefs: [geom.id], categoryId: params.categoryId, lotId: params.lotId,
      areaMeters2: geom.areaMeters2, perimeterMeters: geom.perimeterMeters,
      theoreticalCapacity: {
        value: params.capPax === undefined ? null : params.capPax,
        unit: 'pax',
        dataSource: params.capPax != null ? 'DEMO_SAMPLE' : 'USER_INPUT',
        isEstimate: params.capPax != null,
        assumptions: params.capPax != null ? ['Capacité de démonstration fictive — remplacer par critères projet/IATA.'] : ['Non renseignée.'],
      },
      targetCapacity: { value: null, unit: 'pax', dataSource: 'USER_INPUT', isEstimate: false },
      accessRestriction: params.access, adjacentZoneIds: [], connectedZoneIds: [],
      groupTag: params.groupTag, observations: params.obs ?? '',
      identificationSource: params.idSource ?? 'EXTENSION_DICTIONARY',
      identificationConfidence: params.conf ?? 0.96,
      identificationEvidence: 'Métadonnée DEMO structurée',
      verifiedByUser: true, syncState: 'DEMO', updatedAt: NOW,
    });
  };

  // ==================== LEVEL -1: BHS & TECHNICAL BASEMENT ====================
  addZone({ id: 'z-b1-in-a', code: 'BHI-A', name: 'Injection Bagages Check-in A', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-input', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-66, 30, 26, 18), obs: 'Collecte gravitaire / élévateurs depuis Check-in A.' });
  addZone({ id: 'z-b1-in-b', code: 'BHI-B', name: 'Injection Bagages Check-in B', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-input', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-36, 30, 26, 18) });
  addZone({ id: 'z-b1-scr', code: 'BHS-SCR', name: 'Zone Contrôle Sûreté EDS (HBS)', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-screen', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-6, 30, 34, 18) });
  addZone({ id: 'z-b1-srt', code: 'BHS-SRT', name: 'Hall Tri Automatique', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-sort', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-22, 6, 48, 21) });
  addZone({ id: 'z-b1-ebs', code: 'BHS-EBS', name: 'Stockage Anticipé (EBS)', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-ebs', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-66, 6, 40, 21) });
  addZone({ id: 'z-b1-mku1', code: 'MKU-01', name: 'Make-up Départs A (Vols Int.)', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-makeup', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(30, 30, 36, 18) });
  addZone({ id: 'z-b1-mku2', code: 'MKU-02', name: 'Make-up Départs B (Vols Dom.)', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-makeup', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(30, 6, 20, 21) });
  addZone({ id: 'z-b1-oog', code: 'OOG-01', name: 'Bagages Hors Format (OOG)', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-oog', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(53, 6, 13, 21) });
  addZone({ id: 'z-b1-trf', code: 'BTF-01', name: 'Zone Transfert Bagages', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-bhs-transfer', lotId: 'lot-bhs', access: 'BHS_RESTRICTED', verts: rectVerts(-66, 49, 44, 6) });
  addZone({ id: 'z-b1-tech', code: 'MEP-01', name: 'Locaux Techniques CVC / HT', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-tech', lotId: 'lot-mep', access: 'STAFF_ONLY', verts: rectVerts(-18, 49, 42, 6) });
  // Intentional unclassified small zone for QA demo!
  addZone({ id: 'z-b1-unc', code: 'UNC-99', name: 'Annexe technique sans nom', levelId: 'lvl-b1', layerId: 'lyr-zones-bhs', categoryId: 'cat-unclassified', lotId: 'lot-unassigned', access: 'STAFF_ONLY', verts: rectVerts(28, 49, 14, 6), idSource: 'MANUAL', conf: 0.25, obs: 'Zone volontairement non classée pour démonstration du contrôle qualité.' });

  // ==================== LEVEL 0: LANDSIDE, CURBSIDE (BULGE ARCS) & ARRIVALS ====================
  // Curved MSE / Drop-off curbside ramps using TRUE AutoCAD bulge arcs!
  addZone({ id: 'z-l0-curb-w', code: 'CRB-W', name: 'Rampe Dépose Ouest (Courbe)', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-dropoff', lotId: 'lot-curb', access: 'VEHICLE_ONLY', verts: annularSectorVerts(-42, -52, 34, 44, 90, 148), groupTag: 'Curbside' });
  addZone({ id: 'z-l0-curb-c', code: 'CRB-C', name: 'Esplanade Dépose-Minute Centrale', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-dropoff', lotId: 'lot-curb', access: 'VEHICLE_ONLY', verts: rectVerts(-42, -16, 84, 11), groupTag: 'Curbside' });
  addZone({ id: 'z-l0-curb-e', code: 'CRB-E', name: 'Rampe Sortie Est (Courbe)', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-dropoff', lotId: 'lot-curb', access: 'VEHICLE_ONLY', verts: annularSectorVerts(42, -52, 34, 44, 32, 90), groupTag: 'Curbside' });
  addZone({ id: 'z-l0-prk1', code: 'PRK-P1', name: 'Parking Public P1', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-parking', lotId: 'lot-curb', access: 'PUBLIC', verts: rectVerts(-76, -54, 42, 24), capPax: 420 });
  addZone({ id: 'z-l0-taxi', code: 'TAX-01', name: 'Station Taxis / VTC', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-dropoff', lotId: 'lot-curb', access: 'VEHICLE_ONLY', verts: rectVerts(-24, -38, 48, 13) });
  addZone({ id: 'z-l0-bus', code: 'BUS-01', name: 'Gare Bus & Navettes', levelId: 'lvl-0', layerId: 'lyr-zones-curb', categoryId: 'cat-dropoff', lotId: 'lot-curb', access: 'VEHICLE_ONLY', verts: rectVerts(34, -54, 42, 24), capPax: 180 });
  // Inside L0 terminal
  addZone({ id: 'z-l0-arr-hall', code: 'ARR-H', name: 'Hall Public des Arrivées', levelId: 'lvl-0', layerId: 'lyr-zones-land', categoryId: 'cat-arr-hall', lotId: 'lot-fitout', access: 'PUBLIC', verts: rectVerts(-42, 2, 84, 17), capPax: 900 });
  addZone({ id: 'z-l0-pub-w', code: 'PUB-W', name: 'Hall Accueil & Location Voitures', levelId: 'lvl-0', layerId: 'lyr-zones-land', categoryId: 'cat-public-hall', lotId: 'lot-fitout', access: 'PUBLIC', verts: rectVerts(-67, 2, 23, 17), capPax: 260 });
  addZone({ id: 'z-l0-fb0', code: 'F&B-0', name: 'Café & Services Arrivées', levelId: 'lvl-0', layerId: 'lyr-zones-land', categoryId: 'cat-fb', lotId: 'lot-fitout', access: 'PUBLIC', verts: rectVerts(44, 2, 23, 17), capPax: 180 });
  addZone({ id: 'z-l0-cst', code: 'CST-01', name: 'Contrôle Douane (Vert/Rouge)', levelId: 'lvl-0', layerId: 'lyr-zones-air', categoryId: 'cat-customs', lotId: 'lot-sec', access: 'SECURITY_RESTRICTED', verts: rectVerts(-38, 21, 76, 8), capPax: 280 });
  addZone({ id: 'z-l0-rcl', code: 'RCL-01', name: 'Salle Livraison Bagages (3 Carrousels)', levelId: 'lvl-0', layerId: 'lyr-zones-air', categoryId: 'cat-reclaim', lotId: 'lot-bhs', access: 'AIRSIDE_STERILE', verts: rectVerts(-52, 31, 104, 15), capPax: 650 });
  addZone({ id: 'z-l0-pas-arr', code: 'PAS-A', name: 'Contrôle Passeports Arrivées', levelId: 'lvl-0', layerId: 'lyr-zones-air', categoryId: 'cat-passport', lotId: 'lot-sec', access: 'SECURITY_RESTRICTED', verts: rectVerts(-42, 48, 84, 7), capPax: 360 });
  addZone({ id: 'z-l0-off', code: 'ARL-01', name: 'Bureaux Compagnies & Police', levelId: 'lvl-0', layerId: 'lyr-zones-land', categoryId: 'cat-airline-off', lotId: 'lot-fitout', access: 'STAFF_ONLY', verts: rectVerts(-67, 21, 13, 33) });
  addZone({ id: 'z-l0-wc0', code: 'WC-0', name: 'Sanitaires RDC & Assistance PMR', levelId: 'lvl-0', layerId: 'lyr-zones-land', categoryId: 'cat-toilets', lotId: 'lot-mep', access: 'PUBLIC', verts: rectVerts(54, 21, 13, 33) });

  // ==================== LEVEL +1: DEPARTURES, AIRSIDE & PIER ====================
  addZone({ id: 'z-l1-dep-hall', code: 'DEP-H', name: 'Hall Public Départs', levelId: 'lvl-1', layerId: 'lyr-zones-land', categoryId: 'cat-dep-hall', lotId: 'lot-fitout', access: 'PUBLIC', verts: rectVerts(-67, 2, 134, 11), capPax: 1100 });
  addZone({ id: 'z-l1-chk-a', code: 'CHK-A', name: 'Îlot Check-in A (Int.)', levelId: 'lvl-1', layerId: 'lyr-zones-land', categoryId: 'cat-checkin', lotId: 'lot-bhs', access: 'PUBLIC', verts: rectVerts(-64, 15, 36, 13), capPax: 320 });
  addZone({ id: 'z-l1-chk-b', code: 'CHK-B', name: 'Îlot Check-in B (Dom./Rég.)', levelId: 'lvl-1', layerId: 'lyr-zones-land', categoryId: 'cat-checkin', lotId: 'lot-bhs', access: 'PUBLIC', verts: rectVerts(-22, 15, 36, 13), capPax: 300 });
  addZone({ id: 'z-l1-chk-c', code: 'CHK-C', name: 'Billetterie & Dépose Auto', levelId: 'lvl-1', layerId: 'lyr-zones-land', categoryId: 'cat-ticketing', lotId: 'lot-sec', access: 'PUBLIC', verts: rectVerts(20, 15, 28, 13), capPax: 180 });
  addZone({ id: 'z-l1-adm', code: 'ADM-1', name: 'Poste Commandement Terminal', levelId: 'lvl-1', layerId: 'lyr-zones-land', categoryId: 'cat-admin', lotId: 'lot-sec', access: 'STAFF_ONLY', verts: rectVerts(52, 15, 15, 13) });
  addZone({ id: 'z-l1-sec', code: 'SEC-01', name: 'Contrôle Sûreté Central (PIF)', levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-security', lotId: 'lot-sec', access: 'SECURITY_RESTRICTED', verts: rectVerts(-48, 30, 74, 9), capPax: 450 });
  addZone({ id: 'z-l1-trf', code: 'TRF-01', name: 'Circuit Correspondances / Transit', levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-transfer', lotId: 'lot-sec', access: 'INTERNATIONAL_TRANSIT', verts: rectVerts(30, 30, 36, 9), capPax: 220 });
  addZone({ id: 'z-l1-pas', code: 'PAS-D', name: 'Contrôle Passeports Départs', levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-passport', lotId: 'lot-sec', access: 'SECURITY_RESTRICTED', verts: rectVerts(-48, 40, 74, 6), capPax: 380 });
  addZone({ id: 'z-l1-ret', code: 'RET-DF', name: 'Galerie Duty Free & Commerces', levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-retail', lotId: 'lot-fitout', access: 'AIRSIDE_STERILE', verts: rectVerts(-66, 47, 88, 8), capPax: 600 });
  addZone({ id: 'z-l1-lng', code: 'LNG-01', name: 'Salon Lounge Premium', levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-lounge', lotId: 'lot-fitout', access: 'AIRSIDE_STERILE', verts: rectVerts(25, 47, 41, 8), capPax: 160 });
  // Boarding Gates A1..A5 along Pier
  const gateXs = [-56, -33, -10, 13, 36];
  gateXs.forEach((gx, idx) => {
    addZone({
      id: `z-l1-gate-${idx + 1}`, code: `A${idx + 1}`, name: `Porte d’Embarquement A${idx + 1}`,
      levelId: 'lvl-1', layerId: 'lyr-zones-air', categoryId: 'cat-gate', lotId: 'lot-go',
      access: 'AIRSIDE_STERILE', verts: rectVerts(gx, 58, 20, 18), capPax: 190, groupTag: 'Pier A',
    });
  });

  // Compute adjacencies
  const adjMap = computeZoneAdjacencies(zones, geometries, 2.5);
  for (const z of zones) z.adjacentZoneIds = adjMap[z.id] ?? [];

  // Update layer counts
  const layerCounts = new Map<string, number>();
  for (const g of geometries) layerCounts.set(g.layerId, (layerCounts.get(g.layerId) ?? 0) + 1);
  for (const l of layers) l.entityCount = layerCounts.get(l.id) ?? 0;

  // ==================== MULTI-LEVEL CIRCULATION GRAPH ====================
  const mkNode = (
    id: string, code: string, label: string, type: CirculationNode['type'], levelId: string,
    x: number, y: number, zoneId?: string, extra?: Partial<CirculationNode>
  ): CirculationNode => ({
    id, code, label, type, levelId, position: { x, y }, zoneId,
    capacityPerHour: { value: null, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: false },
    ...extra,
  });

  const nodes: CirculationNode[] = [
    // L0 Landside & Vehicle nodes
    mkNode('n-l0-prk', 'N-PRK', 'Sortie Parking P1', 'PARKING_NODE', 'lvl-0', -55, -42, 'z-l0-prk1'),
    mkNode('n-l0-bus', 'N-BUS', 'Quai Bus / Navette', 'BUS_STOP', 'lvl-0', 55, -42, 'z-l0-bus'),
    mkNode('n-l0-taxi', 'N-TAX', 'Station Taxis', 'TAXI_STAND', 'lvl-0', 0, -31, 'z-l0-taxi'),
    mkNode('n-l0-curb-w', 'N-CW', 'Dépose-minute Ouest', 'VEHICLE_ACCESS', 'lvl-0', -58, -11, 'z-l0-curb-w'),
    mkNode('n-l0-curb-c', 'N-CC', 'Dépose-minute Centrale', 'VEHICLE_ACCESS', 'lvl-0', 0, -11, 'z-l0-curb-c'),
    mkNode('n-l0-curb-e', 'N-CE', 'Sortie Curbside Est', 'VEHICLE_ACCESS', 'lvl-0', 58, -11, 'z-l0-curb-e'),
    mkNode('n-l0-ent-w', 'N-EW', 'Entrée Terminal Ouest', 'ENTRANCE', 'lvl-0', -28, 2, 'z-l0-arr-hall'),
    mkNode('n-l0-ent-c', 'N-EC', 'Entrée / Sortie Centrale', 'ENTRANCE', 'lvl-0', 0, 2, 'z-l0-arr-hall'),
    mkNode('n-l0-ent-e', 'N-EE', 'Entrée Bus / Est', 'ENTRANCE', 'lvl-0', 28, 2, 'z-l0-arr-hall'),
    mkNode('n-l0-arr-mid', 'N-AM', 'Hall Arrivées Central', 'DECISION', 'lvl-0', 0, 11, 'z-l0-arr-hall'),
    mkNode('n-l0-esc-up', 'ESC-U1', 'Escalator Montant L0→L1', 'ESCALATOR', 'lvl-0', -28, 12, 'z-l0-arr-hall', { isVerticalConnector: true, connectedLevelIds: ['lvl-0', 'lvl-1'], linkedNodeId: 'n-l1-esc-in' }),
    mkNode('n-l0-cst', 'N-CST', 'Sortie Douane', 'CHECKPOINT', 'lvl-0', 0, 25, 'z-l0-cst', { processingTimeSec: { value: 25, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l0-rcl', 'N-RCL', 'Carrousels Bagages', 'DECISION', 'lvl-0', 0, 38, 'z-l0-rcl'),
    mkNode('n-l0-pas-a', 'N-PASA', 'Passeports Arrivées', 'CHECKPOINT', 'lvl-0', 0, 51, 'z-l0-pas-arr', { processingTimeSec: { value: 45, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l0-esc-arr', 'ESC-D1', 'Escalator Arrivées L1→L0', 'ESCALATOR', 'lvl-0', 36, 51, 'z-l0-pas-arr', { isVerticalConnector: true, connectedLevelIds: ['lvl-1', 'lvl-0'], linkedNodeId: 'n-l1-arr-dn' }),

    // L1 Departures, Airside & Gates
    mkNode('n-l1-esc-in', 'ESC-I1', 'Arrivée Escalator Départs', 'ESCALATOR', 'lvl-1', -28, 7, 'z-l1-dep-hall', { isVerticalConnector: true, connectedLevelIds: ['lvl-0', 'lvl-1'], linkedNodeId: 'n-l0-esc-up' }),
    mkNode('n-l1-dep-c', 'N-DEPC', 'Hall Départs Central', 'DECISION', 'lvl-1', -8, 7, 'z-l1-dep-hall'),
    mkNode('n-l1-chk-a', 'N-CHKA', 'Check-in A', 'CHECKPOINT', 'lvl-1', -46, 21, 'z-l1-chk-a', { processingTimeSec: { value: 65, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l1-chk-b', 'N-CHKB', 'Check-in B', 'CHECKPOINT', 'lvl-1', -4, 21, 'z-l1-chk-b', { processingTimeSec: { value: 55, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l1-sec', 'N-SEC', 'Contrôle Sûreté PIF', 'CHECKPOINT', 'lvl-1', -12, 34, 'z-l1-sec', { processingTimeSec: { value: 90, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l1-pas-d', 'N-PASD', 'Passeports Départs', 'CHECKPOINT', 'lvl-1', -12, 43, 'z-l1-pas', { processingTimeSec: { value: 40, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l1-ret', 'N-RET', 'Duty Free / Carrefour Airside', 'SPLIT', 'lvl-1', -12, 51, 'z-l1-ret'),
    mkNode('n-l1-trf', 'N-TRF', 'Hub Correspondances', 'TRANSFER', 'lvl-1', 46, 34, 'z-l1-trf', { processingTimeSec: { value: 50, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkNode('n-l1-g1', 'G-A1', 'Porte A1', 'GATE', 'lvl-1', -46, 68, 'z-l1-gate-1'),
    mkNode('n-l1-g2', 'G-A2', 'Porte A2', 'GATE', 'lvl-1', -23, 68, 'z-l1-gate-2'),
    mkNode('n-l1-g3', 'G-A3', 'Porte A3', 'GATE', 'lvl-1', 0, 68, 'z-l1-gate-3'),
    mkNode('n-l1-g4', 'G-A4', 'Porte A4', 'GATE', 'lvl-1', 23, 68, 'z-l1-gate-4'),
    mkNode('n-l1-g5', 'G-A5', 'Porte A5', 'GATE', 'lvl-1', 46, 68, 'z-l1-gate-5'),
    mkNode('n-l1-arr-dn', 'ESC-A1', 'Descente Arrivées L1→L0', 'ESCALATOR', 'lvl-1', 36, 51, 'z-l1-lng', { isVerticalConnector: true, connectedLevelIds: ['lvl-1', 'lvl-0'], linkedNodeId: 'n-l0-esc-arr' }),

    // L-1 Vertical baggage chutes reference nodes
    mkNode('n-b1-chute-a', 'CHU-A', 'Chute Bagages Check-in A', 'BAGGAGE_CHUTE', 'lvl-b1', -52, 39, 'z-b1-in-a', { isVerticalConnector: true, connectedLevelIds: ['lvl-1', 'lvl-b1'] }),
    mkNode('n-b1-chute-b', 'CHU-B', 'Chute Bagages Check-in B', 'BAGGAGE_CHUTE', 'lvl-b1', -24, 39, 'z-b1-in-b', { isVerticalConnector: true, connectedLevelIds: ['lvl-1', 'lvl-b1'] }),
    mkNode('n-b1-lift-arr', 'BLF-1', 'Élévateur Bagages Arrivées', 'BAGGAGE_CHUTE', 'lvl-b1', 42, 41, 'z-b1-mku1', { isVerticalConnector: true, connectedLevelIds: ['lvl-b1', 'lvl-0'] }),
  ];

  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const levelsById = new Map(levels.map((l) => [l.id, l]));

  const mkSeg = (
    id: string, code: string, fromId: string, toId: string, levelId: string,
    direction: CirculationSegment['direction'], flowDomain: CirculationSegment['flowDomain'],
    allowedModes: CirculationSegment['allowedModes'], capPerH: number | null,
    opts?: Partial<CirculationSegment>
  ): CirculationSegment => {
    const f = nodesById.get(fromId)!;
    const t = nodesById.get(toId)!;
    const isVert = Boolean(opts?.isVerticalTransition || f.levelId !== t.levelId);
    const pts = [f.position, ...(opts?.waypoints ?? []), t.position];
    const len = isVert
      ? Math.max(5.5, Math.abs((levelsById.get(t.levelId)?.elevationMeters ?? 0) - (levelsById.get(f.levelId)?.elevationMeters ?? 0)))
      : Number(polylineLength(pts).toFixed(2));
    return {
      id, code, label: opts?.label ?? code, fromNodeId: fromId, toNodeId: toId,
      levelId, isVerticalTransition: isVert, waypoints: opts?.waypoints,
      direction, widthMeters: { value: opts?.widthMeters?.value ?? 4.0, unit: 'm', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      lengthMeters: len, allowedModes, flowDomain,
      maxCapacityPerHour: {
        value: capPerH,
        unit: allowedModes.includes('VEHICLE') ? 'veh/h' : 'pax/h',
        dataSource: capPerH === null ? 'USER_INPUT' : 'DEMO_SAMPLE',
        isEstimate: capPerH !== null,
      },
      speedMps: { value: allowedModes.includes('VEHICLE') ? 5.5 : 1.25, unit: 'm/s', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      restrictions: opts?.restrictions ?? [], active: true,
    };
  };

  const segments: CirculationSegment[] = [
    // L0 Landside pedestrian
    mkSeg('s-prk-ew', 'PED-PRK', 'n-l0-prk', 'n-l0-ent-w', 'lvl-0', 'BIDIRECTIONAL', 'LANDSIDE', ['PEDESTRIAN'], 1600, { waypoints: [{ x: -46, y: -22 }, { x: -32, y: -4 }] }),
    mkSeg('s-bus-ee', 'PED-BUS', 'n-l0-bus', 'n-l0-ent-e', 'lvl-0', 'BIDIRECTIONAL', 'LANDSIDE', ['PEDESTRIAN'], 1400, { waypoints: [{ x: 46, y: -22 }, { x: 32, y: -4 }] }),
    mkSeg('s-tax-ec', 'PED-TAX', 'n-l0-taxi', 'n-l0-ent-c', 'lvl-0', 'BIDIRECTIONAL', 'LANDSIDE', ['PEDESTRIAN'], 1200),
    mkSeg('s-ew-esc', 'L0-EW-ESC', 'n-l0-ent-w', 'n-l0-esc-up', 'lvl-0', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1800),
    mkSeg('s-ec-am', 'L0-EC-AM', 'n-l0-ent-c', 'n-l0-arr-mid', 'lvl-0', 'BIDIRECTIONAL', 'LANDSIDE', ['PEDESTRIAN'], 2200),
    mkSeg('s-ee-am', 'L0-EE-AM', 'n-l0-ent-e', 'n-l0-arr-mid', 'lvl-0', 'BIDIRECTIONAL', 'LANDSIDE', ['PEDESTRIAN'], 1600),
    mkSeg('s-am-esc', 'L0-AM-ESC', 'n-l0-arr-mid', 'n-l0-esc-up', 'lvl-0', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1800),
    // L0 Vehicle lanes (note intentional grade crossing across pedestrian drop-off for QA demo!)
    mkSeg('s-veh-w-c', 'VEH-CRB1', 'n-l0-curb-w', 'n-l0-curb-c', 'lvl-0', 'ONE_WAY', 'VEHICLE', ['VEHICLE'], 650, { widthMeters: { value: 7.0, unit: 'm', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkSeg('s-veh-c-e', 'VEH-CRB2', 'n-l0-curb-c', 'n-l0-curb-e', 'lvl-0', 'ONE_WAY', 'VEHICLE', ['VEHICLE'], 650, { widthMeters: { value: 7.0, unit: 'm', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkSeg('s-veh-bus', 'VEH-BUS', 'n-l0-bus', 'n-l0-curb-e', 'lvl-0', 'ONE_WAY', 'VEHICLE', ['VEHICLE'], 120, { waypoints: [{ x: 64, y: -28 }], widthMeters: { value: 4.5, unit: 'm', dataSource: 'DEMO_SAMPLE', isEstimate: true } }),
    mkSeg('s-veh-taxi', 'VEH-TAX', 'n-l0-taxi', 'n-l0-curb-c', 'lvl-0', 'ONE_WAY', 'VEHICLE', ['VEHICLE'], 240, { waypoints: [{ x: -16, y: -24 }] }),
    // L0 Arrivals sterile corridor
    mkSeg('s-arr-v', 'V-ARR-DN', 'n-l1-arr-dn', 'n-l0-esc-arr', 'lvl-0', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1800, { isVerticalTransition: true }),
    mkSeg('s-arr-pasa', 'A0-ESC-PAS', 'n-l0-esc-arr', 'n-l0-pas-a', 'lvl-0', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1400),
    mkSeg('s-pasa-rcl', 'A0-PAS-RCL', 'n-l0-pas-a', 'n-l0-rcl', 'lvl-0', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1400),
    mkSeg('s-rcl-cst', 'A0-RCL-CST', 'n-l0-rcl', 'n-l0-cst', 'lvl-0', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1400),
    mkSeg('s-cst-am', 'A0-CST-AM', 'n-l0-cst', 'n-l0-arr-mid', 'lvl-0', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1600),
    // Vertical L0 -> L1 Departures
    mkSeg('s-dep-v', 'V-DEP-UP', 'n-l0-esc-up', 'n-l1-esc-in', 'lvl-0', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1800, { isVerticalTransition: true }),
    // L1 Departures & Airside
    mkSeg('s-l1-in-dc', 'D1-IN-DC', 'n-l1-esc-in', 'n-l1-dep-c', 'lvl-1', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1800),
    mkSeg('s-l1-dc-chka', 'D1-CHKA', 'n-l1-dep-c', 'n-l1-chk-a', 'lvl-1', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1200, { waypoints: [{ x: -46, y: 12 }] }),
    mkSeg('s-l1-dc-chkb', 'D1-CHKB', 'n-l1-dep-c', 'n-l1-chk-b', 'lvl-1', 'ONE_WAY', 'LANDSIDE', ['PEDESTRIAN'], 1200),
    mkSeg('s-l1-chka-sec', 'D1-A-SEC', 'n-l1-chk-a', 'n-l1-sec', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1200, { waypoints: [{ x: -34, y: 31 }] }),
    mkSeg('s-l1-chkb-sec', 'D1-B-SEC', 'n-l1-chk-b', 'n-l1-sec', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1200),
    mkSeg('s-l1-sec-pas', 'D1-SEC-PAS', 'n-l1-sec', 'n-l1-pas-d', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1250), // intentionally tight under PEAK_AM!
    mkSeg('s-l1-pas-ret', 'D1-PAS-RET', 'n-l1-pas-d', 'n-l1-ret', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1800),
    mkSeg('s-l1-ret-g1', 'D1-G1', 'n-l1-ret', 'n-l1-g1', 'lvl-1', 'BIDIRECTIONAL', 'AIRSIDE', ['PEDESTRIAN'], 900, { waypoints: [{ x: -46, y: 55 }] }),
    mkSeg('s-l1-ret-g2', 'D1-G2', 'n-l1-ret', 'n-l1-g2', 'lvl-1', 'BIDIRECTIONAL', 'AIRSIDE', ['PEDESTRIAN'], 900, { waypoints: [{ x: -23, y: 55 }] }),
    mkSeg('s-l1-ret-g3', 'D1-G3', 'n-l1-ret', 'n-l1-g3', 'lvl-1', 'BIDIRECTIONAL', 'AIRSIDE', ['PEDESTRIAN'], 900),
    mkSeg('s-l1-ret-g4', 'D1-G4', 'n-l1-ret', 'n-l1-g4', 'lvl-1', 'BIDIRECTIONAL', 'AIRSIDE', ['PEDESTRIAN'], 900, { waypoints: [{ x: 23, y: 55 }] }),
    mkSeg('s-l1-ret-g5', 'D1-G5', 'n-l1-ret', 'n-l1-g5', 'lvl-1', 'BIDIRECTIONAL', 'AIRSIDE', ['PEDESTRIAN'], 900, { waypoints: [{ x: 46, y: 55 }] }),
    // L1 Arrivals from Pier & Transfers
    mkSeg('s-l1-g5-arr', 'A1-G5-DN', 'n-l1-g5', 'n-l1-arr-dn', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 1100, { waypoints: [{ x: 46, y: 55 }] }),
    mkSeg('s-l1-g4-trf', 'T1-G4-TRF', 'n-l1-g4', 'n-l1-trf', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 800, { waypoints: [{ x: 46, y: 52 }] }),
    mkSeg('s-l1-trf-sec', 'T1-TRF-SEC', 'n-l1-trf', 'n-l1-sec', 'lvl-1', 'ONE_WAY', 'AIRSIDE', ['PEDESTRIAN'], 900),
    // BHS Vertical connectors
    mkSeg('s-bhs-va', 'V-BHS-A', 'n-l1-chk-a', 'n-b1-chute-a', 'lvl-b1', 'ONE_WAY', 'BHS', ['BAGGAGE'], 1200, { isVerticalTransition: true }),
    mkSeg('s-bhs-vb', 'V-BHS-B', 'n-l1-chk-b', 'n-b1-chute-b', 'lvl-b1', 'ONE_WAY', 'BHS', ['BAGGAGE'], 1200, { isVerticalTransition: true }),
    mkSeg('s-bhs-varr', 'V-BHS-ARR', 'n-b1-lift-arr', 'n-l0-rcl', 'lvl-b1', 'ONE_WAY', 'BHS', ['BAGGAGE'], 1400, { isVerticalTransition: true }),
  ];

  // ==================== ROUTES ====================
  const routes: Route[] = [
    {
      id: 'rt-land-prk-dep', code: 'R-LND-01', name: 'Parking P1 → Départs (Check-in A)', domain: 'LANDSIDE',
      segmentIds: ['s-prk-ew', 's-ew-esc', 's-dep-v', 's-l1-in-dc', 's-l1-dc-chka'],
      originNodeId: 'n-l0-prk', destinationNodeId: 'n-l1-chk-a', originZoneId: 'z-l0-prk1', destinationZoneId: 'z-l1-chk-a',
      allowedFlowTypes: ['DEPARTURE'], colorHex: '#2563EB',
    },
    {
      id: 'rt-land-bus-dep', code: 'R-LND-02', name: 'Gare Bus → Départs (Check-in B)', domain: 'LANDSIDE',
      segmentIds: ['s-bus-ee', 's-ee-am', 's-am-esc', 's-dep-v', 's-l1-in-dc', 's-l1-dc-chkb'],
      originNodeId: 'n-l0-bus', destinationNodeId: 'n-l1-chk-b', originZoneId: 'z-l0-bus', destinationZoneId: 'z-l1-chk-b',
      allowedFlowTypes: ['DEPARTURE'], colorHex: '#3B82F6',
    },
    {
      id: 'rt-air-dep-g1', code: 'R-DEP-A1', name: 'Départs Int. : Check-in A → PIF → Passeports → Porte A1', domain: 'AIRSIDE',
      segmentIds: ['s-l1-chka-sec', 's-l1-sec-pas', 's-l1-pas-ret', 's-l1-ret-g1'],
      originNodeId: 'n-l1-chk-a', destinationNodeId: 'n-l1-g1', originZoneId: 'z-l1-chk-a', destinationZoneId: 'z-l1-gate-1',
      allowedFlowTypes: ['DEPARTURE'], colorHex: '#2563EB',
    },
    {
      id: 'rt-air-dep-g3', code: 'R-DEP-A3', name: 'Départs : Check-in B → PIF → Passeports → Porte A3', domain: 'AIRSIDE',
      segmentIds: ['s-l1-chkb-sec', 's-l1-sec-pas', 's-l1-pas-ret', 's-l1-ret-g3'],
      originNodeId: 'n-l1-chk-b', destinationNodeId: 'n-l1-g3', originZoneId: 'z-l1-chk-b', destinationZoneId: 'z-l1-gate-3',
      allowedFlowTypes: ['DEPARTURE'], colorHex: '#0EA5E9',
    },
    {
      id: 'rt-air-arr', code: 'R-ARR-01', name: 'Arrivées : Porte A5 → Passeports → Bagages → Douane → Hall', domain: 'AIRSIDE',
      segmentIds: ['s-l1-g5-arr', 's-arr-v', 's-arr-pasa', 's-pasa-rcl', 's-rcl-cst', 's-cst-am', 's-ec-am'],
      originNodeId: 'n-l1-g5', destinationNodeId: 'n-l0-ent-c', originZoneId: 'z-l1-gate-5', destinationZoneId: 'z-l0-arr-hall',
      allowedFlowTypes: ['ARRIVAL'], colorHex: '#10B981',
    },
    {
      id: 'rt-air-trf', code: 'R-TRF-01', name: 'Correspondance Int→Int : A4 → Transit → Sûreté → A2', domain: 'AIRSIDE',
      segmentIds: ['s-l1-g4-trf', 's-l1-trf-sec', 's-l1-sec-pas', 's-l1-pas-ret', 's-l1-ret-g2'],
      originNodeId: 'n-l1-g4', destinationNodeId: 'n-l1-g2', originZoneId: 'z-l1-gate-4', destinationZoneId: 'z-l1-gate-2',
      allowedFlowTypes: ['TRANSFER_INT_INT'], colorHex: '#8B5CF6',
    },
    {
      id: 'rt-veh-curb', code: 'R-VEH-01', name: 'Boucle Dépose-Minute Curbside (Ouest → Est)', domain: 'VEHICLE',
      segmentIds: ['s-veh-w-c', 's-veh-c-e'],
      originNodeId: 'n-l0-curb-w', destinationNodeId: 'n-l0-curb-e', originZoneId: 'z-l0-curb-w', destinationZoneId: 'z-l0-curb-e',
      allowedFlowTypes: ['PUBLIC_CAR', 'TAXI'], colorHex: '#F97316',
    },
    {
      id: 'rt-veh-bus', code: 'R-VEH-02', name: 'Sortie Gare Bus → Curbside Est', domain: 'VEHICLE',
      segmentIds: ['s-veh-bus'],
      originNodeId: 'n-l0-bus', destinationNodeId: 'n-l0-curb-e', originZoneId: 'z-l0-bus', destinationZoneId: 'z-l0-curb-e',
      allowedFlowTypes: ['BUS'], colorHex: '#F59E0B',
    },
  ];

  // ==================== PASSENGER & VEHICLE FLOWS ====================
  const passengerFlows: PassengerFlow[] = [
    {
      id: 'pf-dep-a1', code: 'PAX-D1', name: 'Départs Int. (Check-in A → A1)', type: 'DEPARTURE', scope: 'FULL_TERMINAL',
      originZoneId: 'z-l1-chk-a', destinationZoneId: 'z-l1-gate-1', routeId: 'rt-air-dep-g1', direction: 'FORWARD',
      volumePax: { value: 960, unit: 'pax', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      hourlyRate: { value: 480, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: true, assumptions: ['Débit fictif DEMO'] },
      periodLabel: '07:00–09:00', estimatedDurationSec: { value: 360, unit: 's', dataSource: 'ESTIMATED', isEstimate: true },
      priority: 1, colorHex: '#2563EB', visualStyle: 'PARTICLES', visible: true,
    },
    {
      id: 'pf-dep-a3', code: 'PAX-D2', name: 'Départs Dom. (Check-in B → A3)', type: 'DEPARTURE', scope: 'AIRSIDE',
      originZoneId: 'z-l1-chk-b', destinationZoneId: 'z-l1-gate-3', routeId: 'rt-air-dep-g3', direction: 'FORWARD',
      volumePax: { value: 780, unit: 'pax', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      hourlyRate: { value: 390, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      periodLabel: '07:00–09:00', estimatedDurationSec: { value: 310, unit: 's', dataSource: 'ESTIMATED', isEstimate: true },
      priority: 1, colorHex: '#0EA5E9', visualStyle: 'PARTICLES', visible: true,
    },
    {
      id: 'pf-arr-main', code: 'PAX-A1', name: 'Arrivées Principales (A5 → Hall)', type: 'ARRIVAL', scope: 'FULL_TERMINAL',
      originZoneId: 'z-l1-gate-5', destinationZoneId: 'z-l0-arr-hall', routeId: 'rt-air-arr', direction: 'FORWARD',
      volumePax: { value: 920, unit: 'pax', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      hourlyRate: { value: 460, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      periodLabel: '07:00–09:00', estimatedDurationSec: { value: 290, unit: 's', dataSource: 'ESTIMATED', isEstimate: true },
      priority: 1, colorHex: '#10B981', visualStyle: 'PARTICLES', visible: true,
    },
    {
      id: 'pf-trf-1', code: 'PAX-T1', name: 'Correspondance Int→Int (A4 → A2)', type: 'TRANSFER_INT_INT', scope: 'AIRSIDE',
      originZoneId: 'z-l1-gate-4', destinationZoneId: 'z-l1-gate-2', routeId: 'rt-air-trf', direction: 'FORWARD',
      volumePax: { value: 360, unit: 'pax', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      hourlyRate: { value: 180, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      periodLabel: '07:00–09:00', estimatedDurationSec: { value: 340, unit: 's', dataSource: 'ESTIMATED', isEstimate: true },
      priority: 2, colorHex: '#8B5CF6', visualStyle: 'PARTICLES', visible: true,
    },
    {
      id: 'pf-land-prk', code: 'PAX-L1', name: 'Accès Landside Parking P1 → L1', type: 'DEPARTURE', scope: 'LANDSIDE',
      originZoneId: 'z-l0-prk1', destinationZoneId: 'z-l1-chk-a', routeId: 'rt-land-prk-dep', direction: 'FORWARD',
      volumePax: { value: 600, unit: 'pax', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      hourlyRate: { value: 300, unit: 'pax/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      periodLabel: '07:00–09:00', estimatedDurationSec: { value: 220, unit: 's', dataSource: 'ESTIMATED', isEstimate: true },
      priority: 2, colorHex: '#F59E0B', visualStyle: 'PARTICLES', visible: true,
    },
  ];

  const vehicleFlows: VehicleFlow[] = [
    {
      id: 'vf-curb', code: 'VEH-01', name: 'Véhicules Particuliers & Taxis (Dépose)', vehicleType: 'PUBLIC_CAR', scope: 'LANDSIDE',
      originNodeId: 'n-l0-curb-w', destinationNodeId: 'n-l0-curb-e', routeId: 'rt-veh-curb',
      hourlyVehicles: { value: 340, unit: 'veh/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      avgSpeedKmh: { value: 22, unit: 'km/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      colorHex: '#F97316', visible: true, notes: 'Boucle unidirectionnelle Curbside.',
    },
    {
      id: 'vf-bus', code: 'VEH-02', name: 'Navettes & Bus Aéroport', vehicleType: 'BUS', scope: 'LANDSIDE',
      originNodeId: 'n-l0-bus', destinationNodeId: 'n-l0-curb-e', routeId: 'rt-veh-bus',
      hourlyVehicles: { value: 38, unit: 'veh/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      avgSpeedKmh: { value: 18, unit: 'km/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      colorHex: '#EAB308', visible: true,
    },
  ];

  // ==================== BHS EQUIPMENT (DEMO capacities explicitly labeled!) ====================
  const mkEq = (
    id: string, code: string, name: string, type: Equipment['type'], levelId: string,
    zoneId: string, x: number, y: number, w: number, l: number,
    connectedTo: string[], capBagsH: number | null, speedMps: number | null = 1.2, status: Equipment['status'] = 'OPERATIONAL'
  ): Equipment => ({
    id, code, name, type, levelId, zoneId, position: { x, y }, rotationDeg: 0, widthM: w, lengthM: l,
    ports: [{ id: `${id}-in`, kind: 'IN', offset: { x: -l / 2, y: 0 } }, { id: `${id}-out`, kind: 'OUT', offset: { x: l / 2, y: 0 } }],
    connectedToEquipmentIds: connectedTo,
    capacityBagsPerHour: { value: capBagsH, unit: 'bags/h', dataSource: capBagsH === null ? 'USER_INPUT' : 'DEMO_SAMPLE', isEstimate: capBagsH !== null, assumptions: capBagsH != null ? ['Valeur DEMO — saisir la fiche technique fournisseur.'] : ['Capacité non renseignée.'] },
    speedMps: { value: speedMps, unit: 'm/s', dataSource: 'DEMO_SAMPLE', isEstimate: true },
    processingTimeSec: { value: type.includes('SCREEN') || type.includes('XRAY') ? 8 : 2, unit: 's', dataSource: 'DEMO_SAMPLE', isEstimate: true },
    status,
  });

  const equipment: Equipment[] = [
    // L-1 main departure chain
    mkEq('eq-inp-a', 'INP-A', 'Injection Check-in A', 'BAGGAGE_INPUT', 'lvl-b1', 'z-b1-in-a', -53, 39, 4, 5, ['eq-cnv-1'], 900),
    mkEq('eq-inp-b', 'INP-B', 'Injection Check-in B', 'BAGGAGE_INPUT', 'lvl-b1', 'z-b1-in-b', -23, 39, 4, 5, ['eq-div-1'], 900),
    mkEq('eq-cnv-1', 'CNV-01', 'Convoyeur Collecte Nord', 'CONVEYOR_BELT', 'lvl-b1', 'z-b1-in-b', -38, 39, 2, 12, ['eq-div-1'], 1100, 1.4),
    mkEq('eq-div-1', 'DIV-01', 'Aiguillage vers EDS', 'DIVERTER', 'lvl-b1', 'z-b1-scr', -9, 39, 3.5, 4, ['eq-scr-1', 'eq-scr-2'], 1200),
    mkEq('eq-scr-1', 'SCR-01', 'Poste EDS X-ray Ligne 1', 'XRAY_SCREENING', 'lvl-b1', 'z-b1-scr', 10, 42, 3.2, 6, ['eq-srt-1'], 650),
    mkEq('eq-scr-2', 'SCR-02', 'Poste EDS X-ray Ligne 2', 'XRAY_SCREENING', 'lvl-b1', 'z-b1-scr', 10, 34, 3.2, 6, ['eq-srt-1'], 650),
    mkEq('eq-srt-1', 'SRT-01', 'Trieur Automatique Boucle', 'AUTO_SORTATION', 'lvl-b1', 'z-b1-srt', 2, 17, 7, 16, ['eq-ebs-1', 'eq-mku-1', 'eq-mku-2'], 1400, 1.8),
    mkEq('eq-ebs-1', 'EBS-01', 'Stockage Anticipé EBS', 'EARLY_BAGGAGE_STORAGE', 'lvl-b1', 'z-b1-ebs', -46, 17, 10, 16, ['eq-srt-1'], 800, 0.8),
    mkEq('eq-mku-1', 'MKU-1', 'Make-up Départs Int.', 'MAKE_UP_AREA', 'lvl-b1', 'z-b1-mku1', 48, 39, 8, 12, ['eq-lod-1'], 950),
    mkEq('eq-mku-2', 'MKU-2', 'Make-up Départs Dom.', 'MAKE_UP_AREA', 'lvl-b1', 'z-b1-mku2', 40, 17, 7, 10, ['eq-lod-1'], 750),
    mkEq('eq-lod-1', 'LOD-01', 'Point Chargement Chariots', 'LOADING_POINT', 'lvl-b1', 'z-b1-mku1', 61, 28, 4, 6, [], 1500),
    mkEq('eq-oog-1', 'OOG-01', 'Circuit Hors Format', 'OVERSIZE_BAGGAGE', 'lvl-b1', 'z-b1-oog', 59, 15, 3.5, 6, [], null), // intentionally unlinked/no-cap for QA demo
    // L0 Reclaim carousels
    mkEq('eq-rcl-1', 'RCL-1', 'Carrousel Livraison 1', 'RECLAIM_CAROUSEL', 'lvl-0', 'z-l0-rcl', -30, 38, 5, 16, [], 700),
    mkEq('eq-rcl-2', 'RCL-2', 'Carrousel Livraison 2', 'RECLAIM_CAROUSEL', 'lvl-0', 'z-l0-rcl', 0, 38, 5, 16, [], 700),
    mkEq('eq-rcl-3', 'RCL-3', 'Carrousel Livraison 3', 'RECLAIM_CAROUSEL', 'lvl-0', 'z-l0-rcl', 30, 38, 5, 16, [], 700),
  ];

  const baggageFlows: BaggageFlow[] = [
    {
      id: 'bf-dep-a', code: 'BHS-D1', name: 'Départs A → EDS-1 → Tri → Make-up Int.', flowType: 'DEPARTURE',
      equipmentChainIds: ['eq-inp-a', 'eq-cnv-1', 'eq-div-1', 'eq-scr-1', 'eq-srt-1', 'eq-mku-1', 'eq-lod-1'],
      alternativeEquipmentChainIds: ['eq-inp-a', 'eq-cnv-1', 'eq-div-1', 'eq-scr-2', 'eq-srt-1', 'eq-mku-1', 'eq-lod-1'],
      hourlyBags: { value: 460, unit: 'bags/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      colorHex: '#06B6D4', visible: true,
    },
    {
      id: 'bf-dep-b', code: 'BHS-D2', name: 'Départs B → EDS-2 → Tri → Make-up Dom.', flowType: 'DEPARTURE',
      equipmentChainIds: ['eq-inp-b', 'eq-div-1', 'eq-scr-2', 'eq-srt-1', 'eq-mku-2', 'eq-lod-1'],
      alternativeEquipmentChainIds: ['eq-inp-b', 'eq-div-1', 'eq-scr-1', 'eq-srt-1', 'eq-mku-2', 'eq-lod-1'],
      hourlyBags: { value: 380, unit: 'bags/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      colorHex: '#0EA5E9', visible: true,
    },
    {
      id: 'bf-arr', code: 'BHS-A1', name: 'Distribution Bagages Arrivées (Carrousels)', flowType: 'ARRIVAL',
      equipmentChainIds: ['eq-rcl-1', 'eq-rcl-2', 'eq-rcl-3'],
      hourlyBags: { value: 410, unit: 'bags/h', dataSource: 'DEMO_SAMPLE', isEstimate: true },
      colorHex: '#14B8A6', visible: true,
    },
  ];

  // ==================== OPERATIONAL SCENARIOS (BASE IS LOCKED!) ====================
  const scenarios: Scenario[] = [
    {
      id: 'scn-base', code: 'BASE', name: 'Référence · Exploitation Normale',
      description: 'Scénario de référence verrouillé. Toute variante doit être dupliquée.',
      createdAt: NOW, updatedAt: NOW, isReferenceLocked: true, periodLabel: '07:00–09:00',
      assumptions: ['Hypothèses de trafic de démonstration (non mesurées).', 'Tous équipements BHS et postes sûreté disponibles.'],
      overrides: [], badgeColor: '#10B981',
    },
    {
      id: 'scn-peak-am', code: 'PEAK-AM', name: 'Heure de pointe matin (+45 %)',
      description: 'Simulation de forte affluence départs/arrivées révélant la saturation PIF et trieur BHS.',
      createdAt: NOW, updatedAt: NOW, isReferenceLocked: false, parentScenarioId: 'scn-base', periodLabel: '07:30–08:45',
      assumptions: ['Facteur ×1.45 appliqué à tous les flux passagers et bagages (DEMO).'],
      overrides: [{ id: 'ov-pk-1', kind: 'SCALE_FLOW_RATE', targetId: '*', value: 1.45, label: 'Trafic global ×1.45' }],
      badgeColor: '#F59E0B',
    },
    {
      id: 'scn-sec-out', code: 'SEC-DEG', name: 'Sûreté dégradée (PIF -35 %)',
      description: 'Indisponibilité partielle de lignes de contrôle PIF impactant les débits départs.',
      createdAt: NOW, updatedAt: NOW, isReferenceLocked: false, parentScenarioId: 'scn-base', periodLabel: 'Mode dégradé',
      assumptions: ['Capacité segment PIF → Passeports réduite à 65 %.'],
      overrides: [{ id: 'ov-sec-1', kind: 'SCALE_SEGMENT_CAPACITY', targetId: 's-l1-sec-pas', value: 0.65, label: 'PIF réduit à 65 %' }],
      badgeColor: '#EF4444',
    },
    {
      id: 'scn-bhs-wrk', code: 'BHS-MAINT', name: 'Maintenance EDS-2 & Bascule SCR-01',
      description: 'Fermeture de SCR-02 entraînant la redirection automatique de BHS-D2 sur SCR-01.',
      createdAt: NOW, updatedAt: NOW, isReferenceLocked: false, parentScenarioId: 'scn-base', periodLabel: 'Travaux BHS',
      assumptions: ['SCR-02 hors service — déviation active sur SCR-01.'],
      overrides: [{ id: 'ov-bhs-1', kind: 'DISABLE_EQUIPMENT', targetId: 'eq-scr-2', label: 'SCR-02 hors service' }],
      badgeColor: '#06B6D4',
    },
  ];

  // ==================== INDEPENDENT CONSTRUCTION PROGRESS (Layer 5) ====================
  const progressRecords: ProgressRecord[] = zones.map((z, idx) => {
    const presets: Array<{ s: ProgressRecord['status']; p: number; c: string; end: string }> = [
      { s: 'ACCEPTED', p: 100, c: 'Atlas Génie Civil', end: '2026-09-15' },
      { s: 'COMPLETED', p: 100, c: 'KJL Systems MEP', end: '2026-10-30' },
      { s: 'IN_PROGRESS', p: 72, c: 'AeroBHS Solutions', end: '2027-02-28' },
      { s: 'IN_PROGRESS', p: 54, c: 'EuroFitout Terminal', end: '2027-03-15' },
      { s: 'ON_HOLD', p: 30, c: 'SecuTech Intégration', end: '2026-11-30' }, // overdue!
      { s: 'TO_INSPECT', p: 92, c: 'GeoWall Curbside', end: '2026-12-20' }, // overdue!
      { s: 'PREPARATION', p: 12, c: 'EuroFitout Terminal', end: '2027-04-30' },
      { s: 'NOT_STARTED', p: 0, c: 'Non attribué', end: '2027-06-30' },
    ];
    const pick = presets[idx % presets.length];
    return {
      id: `prog-${z.id}`, zoneId: z.id, status: pick.s, percentComplete: pick.p,
      contractor: pick.c, responsible: 'K. Jlassi (MOE)',
      plannedStart: '2026-03-01', plannedEnd: pick.end,
      actualEnd: pick.p === 100 ? pick.end : undefined,
      observations: pick.p < 100 ? 'Suivi chantier DEMO — indépendant du module de circulation.' : 'Zone réceptionnée.',
      lastUpdated: NOW,
      history: [{ id: `h-${z.id}`, timestamp: NOW, field: 'status', oldValue: 'NOT_STARTED', newValue: pick.s, actor: 'DEMO Init' }],
    };
  });

  const project: AirportProject = {
    schemaVersion: '2.0.0',
    id: 'proj-kjl-demo-terminal',
    code: 'KJL-APT-DEMO',
    name: 'Terminal Aéroportuaire KJL (Démo Multi-Niveaux)',
    description: 'Projet de démonstration complet (3 niveaux : L-1 BHS, L0 Landside/Curbside/Arrivées, L1 Départs/Airside/Gates).',
    isDemoData: true,
    createdAt: NOW, updatedAt: NOW,
    drawings, levels, layers, geometries,
    lots: [...DEFAULT_LOTS],
    categories: [...DEFAULT_CATEGORIES],
    functions: [],
    zones, nodes, segments, routes, passengerFlows, vehicleFlows, equipment, baggageFlows,
    scenarios, simulationRuns: [],
    separationRules: [...DEFAULT_SEPARATION_RULES],
    classificationRules: [
      { id: 'rule-1', name: 'Calques BHS', enabled: true, priority: 1, matchType: 'layerPrefix', pattern: 'DASH_ZONES_BHS', targetCategoryId: 'cat-bhs-sort', targetLotId: 'lot-bhs' },
      { id: 'rule-2', name: 'Calques Curbside', enabled: true, priority: 2, matchType: 'layerPrefix', pattern: 'DASH_CURBSIDE', targetCategoryId: 'cat-dropoff', targetLotId: 'lot-curb' },
      { id: 'rule-3', name: 'Calques Airside', enabled: true, priority: 3, matchType: 'layerPrefix', pattern: 'DASH_ZONES_AIR', targetCategoryId: 'cat-lounge', targetLotId: 'lot-sec' },
    ],
    constructionStatuses: [...DEFAULT_CONSTRUCTION_STATUSES],
    progressRecords,
    observations: [],
    graphicStyle: { ...DEFAULT_GRAPHIC_STYLE },
    layerPresets: [...DEFAULT_LAYER_PRESETS],
    validationIssues: [],
    auditLog: [{ id: 'aud-1', timestamp: NOW, domain: 'System', action: 'DEMO_LOADED', summary: 'Terminal DEMO multi-niveaux chargé (données fictives explicites).', actor: 'KJL Engine' }],
  };

  project.validationIssues = runProjectValidation(project, 'scn-base');
  return project;
}
