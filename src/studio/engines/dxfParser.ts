/**
 * DXF ASCII Parser — Flexible multi-floor CAD importer without AutoCAD dependency.
 * Upgraded from kaisj/autocad-plan-intelligence with:
 *   - Multi-level routing (single level assignment OR auto-split by layer prefix/token)
 *   - Layer filtering/cleaning preview (for real uncleaned DXF files!)
 *   - Bulge arcs (group 42), LWPOLYLINE, POLYLINE/VERTEX, CIRCLE, ELLIPSE, LINE, ARC, TEXT, MTEXT
 *   - $INSUNITS detection with explicit Unitless warning
 *   - Exact origin offset & unit conversion
 */
import type {
  CadVertex,
  Drawing,
  DrawingUnits,
  EntityGeometry,
  Layer,
  Level,
  Point2D,
} from '../schema/types';
import {
  analyzeRawGeometry,
  createEntityGeometry,
  hashString,
  UNIT_TO_METERS,
} from './geometryEngine';

const INSUNITS_MAP: Record<number, DrawingUnits> = {
  0: 'Unitless',
  1: 'Inches',
  2: 'Feet',
  4: 'Millimeters',
  5: 'Centimeters',
  6: 'Meters',
};

const ACI_HEX: Record<number, string> = {
  1: '#EF4444', 2: '#EAB308', 3: '#22C55E', 4: '#06B6D4', 5: '#3B82F6',
  6: '#D946EF', 7: '#64748B', 8: '#475569', 9: '#94A3B8', 30: '#F97316',
  40: '#F59E0B', 140: '#0284C7',
};

export interface DxfTextItem {
  handle: string;
  layer: string;
  text: string;
  position: Point2D;
}

export interface DxfInspectionSummary {
  fileName: string;
  detectedUnits: DrawingUnits;
  entityCounts: Record<string, number>;
  closedContourCount: number;
  openEntityCount: number;
  textCount: number;
  layers: Array<{ name: string; colorHex: string; count: number; closedCount: number; suggestedLevelHint: string | null }>;
  warnings: string[];
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface DxfImportOptions {
  /** Target level when mode='SINGLE_LEVEL' */
  targetLevelId: string;
  mode: 'SINGLE_LEVEL' | 'SPLIT_BY_LAYER_MAP';
  /** Map layer name -> levelId when splitting a multi-floor DXF */
  layerToLevelMap?: Record<string, string>;
  /** Exclude layers user unchecked during cleaning step */
  excludedLayers?: string[];
  /** Override detected units (useful for Unitless DXFs!) */
  overrideUnits?: DrawingUnits;
  /** Translate imported coordinates by this offset (in target meters) */
  originOffset?: Point2D;
  /** Only turn layers matching these prefixes into candidate zones (empty = all closed) */
  zoneLayerFilter?: string[];
  /** Optional scale multiplier applied after unit conversion */
  scaleMultiplier?: number;
}

export interface DxfImportResult {
  drawing: Drawing;
  layers: Layer[];
  geometries: EntityGeometry[];
  texts: DxfTextItem[];
  candidateZoneGeomIds: string[];
  warnings: string[];
  detectedUnits: DrawingUnits;
}

interface ParsedPair { code: number; value: string; }

function parsePairs(content: string): ParsedPair[] {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: ParsedPair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, value: lines[i + 1].trim() });
    }
  }
  return pairs;
}

function guessLevelHint(layerName: string): string | null {
  const u = layerName.toUpperCase();
  if (/(^|[-_\s])(BHS|SS|B1|L-1|LVL-1|UNDER|SOUS[-_\s]?SOL|BASEMENT)([-_\s]|$)/.test(u)) return 'L-1';
  if (/(^|[-_\s])(RDC|L0|LVL0|GF|GROUND|ARR|LANDSIDE)([-_\s]|$)/.test(u)) return 'L0';
  if (/(^|[-_\s])(R\+?1|L1|LVL1|F1|FIRST|DEP|AIRSIDE|ETAGE[-_\s]?1)([-_\s]|$)/.test(u)) return 'L1';
  if (/(^|[-_\s])(R\+?2|L2|LVL2|F2|MEZ|MEZZANINE|LOUNGE)([-_\s]|$)/.test(u)) return 'L2';
  return null;
}

function aciToHex(aci: number): string {
  return ACI_HEX[Math.abs(aci)] ?? '#64748B';
}

function cleanMText(raw: string): string {
  return raw
    .replace(/\\P/gi, ' ')
    .replace(/\{|\}/g, '')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDxfRaw(content: string) {
  const pairs = parsePairs(content);
  let detectedUnits: DrawingUnits = 'Unitless';
  let insunitsFound = false;
  const layers = new Map<string, { name: string; aci: number; flags: number; count: number; closedCount: number }>();
  const entities: Array<{
    type: string; handle: string; layer: string; aci: number; closed: boolean;
    elevation: number; vertices: CadVertex[]; x1: number; y1: number; x2: number; y2: number;
    radius: number; startAngle: number; endAngle: number; ratio: number; text: string; blockName: string;
  }> = [];

  let section = '';
  let currentHeaderVar = '';
  let i = 0;

  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 0 && p.value === 'SECTION') {
      section = pairs[i + 1]?.code === 2 ? pairs[i + 1].value.toUpperCase() : '';
      i += 2;
      continue;
    }
    if (p.code === 0 && p.value === 'ENDSEC') {
      section = '';
      i++;
      continue;
    }

    if (section === 'HEADER') {
      if (p.code === 9) currentHeaderVar = p.value;
      else if (currentHeaderVar === '$INSUNITS' && p.code === 70) {
        insunitsFound = true;
        detectedUnits = INSUNITS_MAP[parseInt(p.value, 10)] ?? 'Unitless';
      }
      i++;
      continue;
    }

    if (section === 'TABLES' && p.code === 0 && p.value === 'LAYER') {
      let name = '0', aci = 7, flags = 0;
      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        if (pairs[i].code === 2) name = pairs[i].value;
        if (pairs[i].code === 62) aci = parseInt(pairs[i].value, 10) || 7;
        if (pairs[i].code === 70) flags = parseInt(pairs[i].value, 10) || 0;
        i++;
      }
      layers.set(name, { name, aci, flags, count: 0, closedCount: 0 });
      continue;
    }

    if (section === 'ENTITIES' && p.code === 0) {
      const type = p.value.toUpperCase();
      let handle = `DXF_${i}`;
      let layer = '0';
      let aci = 256;
      let closedFlag = 0;
      let elevation = 0;
      const vertices: CadVertex[] = [];
      let curV: CadVertex | null = null;
      let x1 = 0, y1 = 0, x2 = 0, y2 = 0, radius = 0, startAngle = 0, endAngle = 360, ratio = 1;
      let text = '';
      let blockName = '';

      i++;
      while (i < pairs.length && pairs[i].code !== 0) {
        const q = pairs[i];
        switch (q.code) {
          case 5: handle = q.value; break;
          case 8: layer = q.value; break;
          case 62: aci = parseInt(q.value, 10) || 256; break;
          case 70: closedFlag = parseInt(q.value, 10) || 0; break;
          case 38: elevation = parseFloat(q.value) || 0; break;
          case 2: blockName = q.value; break;
          case 10: {
            const v = parseFloat(q.value) || 0;
            if (type === 'LWPOLYLINE') {
              if (curV) vertices.push(curV);
              curV = { x: v, y: 0, bulge: 0 };
            } else x1 = v;
            break;
          }
          case 20: {
            const v = parseFloat(q.value) || 0;
            if (type === 'LWPOLYLINE' && curV) curV.y = v;
            else y1 = v;
            break;
          }
          case 42: {
            const b = parseFloat(q.value) || 0;
            if (type === 'LWPOLYLINE' && curV) curV.bulge = b;
            break;
          }
          case 11: x2 = parseFloat(q.value) || 0; break;
          case 21: y2 = parseFloat(q.value) || 0; break;
          case 40:
            if (type === 'ELLIPSE') ratio = parseFloat(q.value) || 1;
            else radius = parseFloat(q.value) || 0;
            break;
          case 50: startAngle = parseFloat(q.value) || 0; break;
          case 51: endAngle = parseFloat(q.value) || 0; break;
          case 1:
          case 3: text += q.value; break;
        }
        i++;
      }
      if (curV) vertices.push(curV);

      // Handle classic POLYLINE ... VERTEX ... SEQEND
      if (type === 'POLYLINE') {
        while (i < pairs.length) {
          if (pairs[i].code === 0 && pairs[i].value.toUpperCase() === 'VERTEX') {
            i++;
            let vx = 0, vy = 0, vb = 0;
            while (i < pairs.length && pairs[i].code !== 0) {
              if (pairs[i].code === 10) vx = parseFloat(pairs[i].value) || 0;
              if (pairs[i].code === 20) vy = parseFloat(pairs[i].value) || 0;
              if (pairs[i].code === 42) vb = parseFloat(pairs[i].value) || 0;
              i++;
            }
            vertices.push({ x: vx, y: vy, bulge: vb });
          } else if (pairs[i].code === 0 && pairs[i].value.toUpperCase() === 'SEQEND') {
            i++;
            while (i < pairs.length && pairs[i].code !== 0) i++;
            break;
          } else {
            break;
          }
        }
      }

      const isClosed =
        type === 'CIRCLE' ||
        type === 'ELLIPSE' ||
        ((type === 'LWPOLYLINE' || type === 'POLYLINE') && (closedFlag & 1) === 1 && vertices.length >= 3);

      if (!layers.has(layer)) layers.set(layer, { name: layer, aci: 7, flags: 0, count: 0, closedCount: 0 });
      const info = layers.get(layer)!;
      info.count++;
      if (isClosed) info.closedCount++;

      entities.push({
        type, handle, layer, aci, closed: isClosed, elevation,
        vertices, x1, y1, x2, y2, radius, startAngle, endAngle, ratio,
        text: cleanMText(text), blockName,
      });
      continue;
    }

    i++;
  }

  return { detectedUnits, insunitsFound, layers, entities };
}

/** Step 1 of the cleaning wizard: inspect a DXF before importing so the user can filter layers & verify units/floors. */
export function inspectDxfFile(content: string, fileName: string): DxfInspectionSummary {
  const { detectedUnits, insunitsFound, layers, entities } = parseDxfRaw(content);
  const entityCounts: Record<string, number> = {};
  let closedContourCount = 0;
  let openEntityCount = 0;
  let textCount = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };

  for (const e of entities) {
    entityCounts[e.type] = (entityCounts[e.type] ?? 0) + 1;
    if (e.type === 'TEXT' || e.type === 'MTEXT') {
      textCount++;
      expand(e.x1, e.y1);
    } else if (e.closed) {
      closedContourCount++;
      if (e.type === 'CIRCLE') { expand(e.x1 - e.radius, e.y1 - e.radius); expand(e.x1 + e.radius, e.y1 + e.radius); }
      for (const v of e.vertices) expand(v.x, v.y);
    } else {
      openEntityCount++;
      expand(e.x1, e.y1);
      if (e.type === 'LINE') expand(e.x2, e.y2);
      for (const v of e.vertices) expand(v.x, v.y);
    }
  }

  const warnings: string[] = [];
  if (!insunitsFound || detectedUnits === 'Unitless') {
    warnings.push('Unité $INSUNITS absente ou "Unitless" : veuillez confirmer l’unité réelle du dessin (mm / cm / m / ft) avant import.');
  }
  const layerArr = Array.from(layers.values()).sort((a, b) => b.count - a.count);
  const floorHints = new Set(layerArr.map((l) => guessLevelHint(l.name)).filter(Boolean));
  if (floorHints.size > 1) {
    warnings.push(`Plusieurs niveaux détectés potentiellement dans les noms de calques (${Array.from(floorHints).join(', ')}) — vous pouvez répartir les calques par étage.`);
  }
  if (closedContourCount === 0) {
    warnings.push('Aucune polyligne fermée détectée : les entités seront importées en fond de plan (utilisez le module Zonage pour vérifier les contours ouverts).');
  }
  if (entityCounts['XREF'] || entityCounts['INSERT']) {
    warnings.push(`Présence de ${entityCounts['INSERT'] ?? 0} blocs INSERT — vérifiez les blocs imbriqués après import.`);
  }

  return {
    fileName,
    detectedUnits,
    entityCounts,
    closedContourCount,
    openEntityCount,
    textCount,
    layers: layerArr.map((l) => ({
      name: l.name,
      colorHex: aciToHex(Math.abs(l.aci)),
      count: l.count,
      closedCount: l.closedCount,
      suggestedLevelHint: guessLevelHint(l.name),
    })),
    warnings,
    bbox: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 100, maxY: 100 },
  };
}

/** Step 2: actually parse & convert the DXF into canonical IR v2.0 Layer-1 entities. */
export function importDxfFile(content: string, fileName: string, options: DxfImportOptions, existingLevels?: Level[]): DxfImportResult {
  const { detectedUnits, insunitsFound, layers, entities } = parseDxfRaw(content);
  const units = options.overrideUnits ?? (detectedUnits === 'Unitless' ? 'Meters' : detectedUnits);
  const factor = UNIT_TO_METERS[units] * (options.scaleMultiplier ?? 1);
  const offset = options.originOffset ?? { x: 0, y: 0 };
  const excluded = new Set((options.excludedLayers ?? []).map((s) => s.toLowerCase()));
  const drawingId = `dwg-dxf-${hashString(fileName + ':' + content.slice(0, 512)).slice(0, 10)}`;
  const warnings: string[] = [];

  if (!insunitsFound || detectedUnits === 'Unitless') {
    warnings.push(`$INSUNITS=${detectedUnits} — unité appliquée : ${units} (facteur ${factor} vers m).`);
  }

  const outLayers: Layer[] = [];
  const layerIdByName = new Map<string, string>();
  for (const info of layers.values()) {
    if (excluded.has(info.name.toLowerCase())) continue;
    const layerId = `lyr-${drawingId}-${hashString(info.name).slice(0, 6)}`;
    layerIdByName.set(info.name, layerId);
    const assignedLevel =
      options.mode === 'SPLIT_BY_LAYER_MAP'
        ? options.layerToLevelMap?.[info.name] ?? options.targetLevelId
        : options.targetLevelId;
    outLayers.push({
      id: layerId,
      drawingId,
      levelId: assignedLevel,
      name: info.name,
      category: info.name.startsWith('DASH_') ? info.name.slice(5) : 'DXF Layer',
      colorHex: aciToHex(Math.abs(info.aci)),
      aciColor: Math.abs(info.aci),
      visible: info.aci >= 0,
      locked: (info.flags & 4) !== 0,
      frozen: (info.flags & 1) !== 0,
      isBackground: false,
      entityCount: info.count,
    });
  }

  const geometries: EntityGeometry[] = [];
  const texts: DxfTextItem[] = [];
  const candidateZoneGeomIds: string[] = [];
  const prefixFilter = (options.zoneLayerFilter ?? []).map((s) => s.toUpperCase()).filter(Boolean);

  const tx = (x: number) => x * factor + offset.x;
  const ty = (y: number) => y * factor + offset.y;

  for (const e of entities) {
    if (excluded.has(e.layer.toLowerCase())) continue;
    const layerId = layerIdByName.get(e.layer) ?? `lyr-${drawingId}-0`;
    const levelId =
      options.mode === 'SPLIT_BY_LAYER_MAP'
        ? options.layerToLevelMap?.[e.layer] ?? options.targetLevelId
        : options.targetLevelId;
    const layerColor = outLayers.find((l) => l.id === layerId)?.colorHex ?? '#64748B';
    const color = e.aci === 256 ? layerColor : aciToHex(Math.abs(e.aci));

    if (e.type === 'TEXT' || e.type === 'MTEXT') {
      if (e.text) {
        texts.push({ handle: e.handle, layer: e.layer, text: e.text, position: { x: tx(e.x1), y: ty(e.y1) } });
      }
      continue;
    }

    if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      if (e.vertices.length < 2) continue;
      const verts: CadVertex[] = e.vertices.map((v) => ({ x: tx(v.x), y: ty(v.y), bulge: v.bulge ?? 0 }));
      const rawGeometry = e.closed
        ? { kind: 'Contours' as const, contours: [{ closed: true, vertices: verts }] }
        : { kind: 'Polyline' as const, closed: false, vertices: verts };
      const geom = createEntityGeometry({
        dwgHandle: e.handle,
        drawingId,
        levelId,
        layerId,
        entityType: e.type === 'LWPOLYLINE' ? 'LightweightPolyline' : 'Polyline',
        rawGeometry,
        unitToMeters: 1, // already converted to meters!
        aciColor: e.aci === 256 ? 7 : Math.abs(e.aci),
        trueColorHex: color,
        elevation: e.elevation * factor,
      });
      geometries.push(geom);
      const layerOk = prefixFilter.length === 0 || prefixFilter.some((pf) => e.layer.toUpperCase().startsWith(pf));
      if (e.closed && layerOk && geom.areaMeters2 >= 0.5) candidateZoneGeomIds.push(geom.id);
      continue;
    }

    if (e.type === 'CIRCLE' && e.radius > 0) {
      const geom = createEntityGeometry({
        dwgHandle: e.handle,
        drawingId,
        levelId,
        layerId,
        entityType: 'Circle',
        rawGeometry: { kind: 'Circle', center: { x: tx(e.x1), y: ty(e.y1) }, radius: e.radius * factor },
        unitToMeters: 1,
        trueColorHex: color,
      });
      geometries.push(geom);
      const layerOk = prefixFilter.length === 0 || prefixFilter.some((pf) => e.layer.toUpperCase().startsWith(pf));
      if (layerOk && geom.areaMeters2 >= 0.5) candidateZoneGeomIds.push(geom.id);
      continue;
    }

    if (e.type === 'ELLIPSE') {
      const maj = Math.hypot(e.x2, e.y2) * factor;
      const min = maj * Math.max(0.05, Math.min(1, e.ratio));
      if (maj > 0) {
        const geom = createEntityGeometry({
          dwgHandle: e.handle,
          drawingId,
          levelId,
          layerId,
          entityType: 'Ellipse',
          rawGeometry: {
            kind: 'Ellipse',
            center: { x: tx(e.x1), y: ty(e.y1) },
            majorRadius: maj,
            minorRadius: min,
            rotationRad: Math.atan2(e.y2, e.x2),
          },
          unitToMeters: 1,
          trueColorHex: color,
        });
        geometries.push(geom);
      }
      continue;
    }

    if (e.type === 'LINE') {
      const geom = createEntityGeometry({
        dwgHandle: e.handle,
        drawingId,
        levelId,
        layerId,
        entityType: 'Line',
        rawGeometry: {
          kind: 'Polyline',
          closed: false,
          vertices: [{ x: tx(e.x1), y: ty(e.y1) }, { x: tx(e.x2), y: ty(e.y2) }],
        },
        unitToMeters: 1,
        trueColorHex: color,
        strokeWidth: 0.45,
      });
      geometries.push(geom);
      continue;
    }

    if (e.type === 'ARC' && e.radius > 0) {
      const a1 = (e.startAngle * Math.PI) / 180;
      let a2 = (e.endAngle * Math.PI) / 180;
      if (a2 <= a1) a2 += Math.PI * 2;
      const dTheta = a2 - a1;
      const r = e.radius * factor;
      const cx = tx(e.x1);
      const cy = ty(e.y1);
      const bulge = Math.tan(dTheta / 4);
      const geom = createEntityGeometry({
        dwgHandle: e.handle,
        drawingId,
        levelId,
        layerId,
        entityType: 'Arc',
        rawGeometry: {
          kind: 'Polyline',
          closed: false,
          vertices: [
            { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1), bulge },
            { x: cx + r * Math.cos(a2), y: cy + r * Math.sin(a2), bulge: 0 },
          ],
        },
        unitToMeters: 1,
        trueColorHex: color,
        strokeWidth: 0.45,
      });
      geometries.push(geom);
    }
  }

  // Verify geometry bbox sanity
  if (geometries.length > 0) {
    const sample = analyzeRawGeometry(geometries[0].rawGeometry);
    if (!Number.isFinite(sample.centroid.x)) warnings.push('Coordonnées non finies détectées dans la première entité.');
  }

  const levelSummary = existingLevels?.map((l) => l.code).join(', ');
  const drawing: Drawing = {
    id: drawingId,
    name: fileName.replace(/\.dxf$/i, ''),
    fileName,
    sourceType: 'IMPORTED_DXF',
    units,
    unitToMetersFactor: factor,
    isUnitlessFallback: detectedUnits === 'Unitless',
    coordinateFrame: {
      targetSystem: 'WCS',
      yAxisSvgInverted: true,
      ucsOrigin: { x: offset.x, y: offset.y, z: 0 },
      ucsXAxis: { x: 1, y: 0, z: 0 },
      ucsYAxis: { x: 0, y: 1, z: 0 },
      ucsZAxis: { x: 0, y: 0, z: 1 },
    },
    revision: 1,
    extractedAt: new Date().toISOString(),
    isReadOnly: true,
    notes: levelSummary ? `Import DXF nettoyé vers niveaux: ${levelSummary}` : 'Import DXF local (lecture seule)',
  };

  return { drawing, layers: outLayers, geometries, texts, candidateZoneGeomIds, warnings, detectedUnits };
}
