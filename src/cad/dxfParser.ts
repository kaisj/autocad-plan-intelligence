import type {
  BackgroundEntity,
  CadDiagnostic,
  CadVertex,
  DrawingUnits,
  LayerInfo,
  LotEntity,
  PlanDocument,
  Point2D,
  ZoneEntity,
} from '../types/cad';
import { detectPlanAnomalies } from './anomalyDetector';
import {
  analyzeRawGeometry,
  computeFingerprint,
  pointInRawGeometry,
  UNIT_ABBREVIATIONS,
  UNIT_TO_METERS,
  wcsBBoxToSvgViewBox,
} from './geometryEngine';

interface DxfTextItem {
  handle: string;
  layer: string;
  text: string;
  position: Point2D;
}

const INSUNITS_MAP: Record<number, DrawingUnits> = {
  0: 'Unitless',
  1: 'Inches',
  2: 'Feet',
  4: 'Millimeters',
  5: 'Centimeters',
  6: 'Meters',
};

const ACI_HEX: Record<number, string> = {
  1: '#EF4444',
  2: '#EAB308',
  3: '#22C55E',
  4: '#06B6D4',
  5: '#3B82F6',
  6: '#D946EF',
  7: '#64748B',
  8: '#475569',
  9: '#94A3B8',
  30: '#F97316',
  40: '#F59E0B',
  140: '#0284C7',
};

function aciToHex(aci: number): string {
  return ACI_HEX[Math.abs(aci)] ?? '#64748B';
}

function makeUuid(seed: string): string {
  const hex = computeFingerprint(seed) + computeFingerprint(seed + '_kjl');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(1, 4)}-${hex.slice(4, 16)}`.toLowerCase();
}

/**
 * Parses an ASCII DXF file exported from AutoCAD into a validated PlanDocument.
 * Extracts LWPOLYLINE (with Bulge group 42), CIRCLE, ELLIPSE, LINE, ARC, TEXT, MTEXT, and LAYERs.
 */
export function parseDxfToPlanDocument(dxfContent: string, fileName: string): PlanDocument {
  const rawLines = dxfContent.replace(/\r\n/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];

  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    const value = rawLines[i + 1].trim();
    if (!Number.isNaN(code)) {
      pairs.push({ code, value });
    }
  }

  let units: DrawingUnits = 'Meters';
  const layersMap = new Map<string, LayerInfo>();
  const zones: ZoneEntity[] = [];
  const backgroundEntities: BackgroundEntity[] = [];
  const texts: DxfTextItem[] = [];
  const diagnostics: CadDiagnostic[] = [];

  let section = '';
  let inTables = false;
  let inEntities = false;
  let currentHeaderVar = '';

  let idx = 0;
  while (idx < pairs.length) {
    const { code, value } = pairs[idx];

    if (code === 0 && value === 'SECTION') {
      const next = pairs[idx + 1];
      section = next?.code === 2 ? next.value.toUpperCase() : '';
      inTables = section === 'TABLES';
      inEntities = section === 'ENTITIES';
      idx += 2;
      continue;
    }

    if (code === 0 && value === 'ENDSEC') {
      section = '';
      inTables = false;
      inEntities = false;
      idx++;
      continue;
    }

    if (section === 'HEADER') {
      if (code === 9) {
        currentHeaderVar = value;
      } else if (currentHeaderVar === '$INSUNITS' && code === 70) {
        const unitCode = parseInt(value, 10);
        units = INSUNITS_MAP[unitCode] ?? 'Unitless';
      }
      idx++;
      continue;
    }

    if (inTables && code === 0 && value === 'LAYER') {
      let layerName = '0';
      let aci = 7;
      let flags = 0;
      idx++;
      while (idx < pairs.length && pairs[idx].code !== 0) {
        const p = pairs[idx];
        if (p.code === 2) layerName = p.value;
        if (p.code === 62) aci = parseInt(p.value, 10);
        if (p.code === 70) flags = parseInt(p.value, 10);
        idx++;
      }
      const isOff = aci < 0;
      const absAci = Math.abs(aci);
      layersMap.set(layerName, {
        name: layerName,
        category: layerName.startsWith('DASH_') ? layerName.replace('DASH_', '') : 'CAD Layer',
        colorHex: aciToHex(absAci),
        aciColor: absAci,
        visible: !isOff,
        locked: (flags & 4) !== 0,
        frozen: (flags & 1) !== 0,
        isBackground: false,
        entityCount: 0,
      });
      continue;
    }

    if (inEntities && code === 0) {
      const entityType = value.toUpperCase();
      let handle = `DXF_${idx}`;
      let layer = '0';
      let aci = 256;
      let closedFlag = 0;
      let elevation = 0;

      // Polyline vertices
      const vertices: CadVertex[] = [];
      let curVertex: CadVertex | null = null;

      // Circle / Arc / Line / Ellipse / Text fields
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;
      let radius = 0;
      let startAngle = 0;
      let endAngle = 360;
      let ratio = 1;
      let textValue = '';

      idx++;
      while (idx < pairs.length && pairs[idx].code !== 0) {
        const p = pairs[idx];
        switch (p.code) {
          case 5:
            handle = p.value;
            break;
          case 8:
            layer = p.value;
            break;
          case 62:
            aci = parseInt(p.value, 10);
            break;
          case 70:
            closedFlag = parseInt(p.value, 10);
            break;
          case 38:
            elevation = parseFloat(p.value) || 0;
            break;
          case 10: {
            const val = parseFloat(p.value) || 0;
            if (entityType === 'LWPOLYLINE') {
              if (curVertex) vertices.push(curVertex);
              curVertex = { x: val, y: 0, bulge: 0 };
            } else {
              x1 = val;
            }
            break;
          }
          case 20: {
            const val = parseFloat(p.value) || 0;
            if (entityType === 'LWPOLYLINE' && curVertex) {
              curVertex.y = val;
            } else {
              y1 = val;
            }
            break;
          }
          case 42: {
            const bulgeVal = parseFloat(p.value) || 0;
            if (entityType === 'LWPOLYLINE' && curVertex) {
              curVertex.bulge = bulgeVal;
            }
            break;
          }
          case 11:
            x2 = parseFloat(p.value) || 0;
            break;
          case 21:
            y2 = parseFloat(p.value) || 0;
            break;
          case 40:
            if (entityType === 'ELLIPSE') {
              ratio = parseFloat(p.value) || 1;
            } else {
              radius = parseFloat(p.value) || 0;
            }
            break;
          case 50:
            startAngle = parseFloat(p.value) || 0;
            break;
          case 51:
            endAngle = parseFloat(p.value) || 0;
            break;
          case 1:
          case 3:
            textValue += p.value;
            break;
        }
        idx++;
      }

      if (curVertex) vertices.push(curVertex);

      if (!layersMap.has(layer)) {
        layersMap.set(layer, {
          name: layer,
          category: layer.startsWith('DASH_') ? layer.replace('DASH_', '') : 'CAD Layer',
          colorHex: aciToHex(aci === 256 ? 7 : aci),
          aciColor: aci === 256 ? 7 : aci,
          visible: true,
          locked: false,
          frozen: false,
          isBackground: false,
          entityCount: 0,
        });
      }
      const layerObj = layersMap.get(layer)!;
      layerObj.entityCount++;
      const colorHex = aci === 256 ? layerObj.colorHex : aciToHex(aci);

      if (entityType === 'TEXT' || entityType === 'MTEXT') {
        const cleanText = textValue
          .replace(/\\P/g, ' ')
          .replace(/\{|\}|\\[A-Za-z][^;]*;/g, '')
          .trim();
        if (cleanText) {
          texts.push({ handle, layer, text: cleanText, position: { x: x1, y: y1 } });
        }
        continue;
      }

      if (entityType === 'LWPOLYLINE') {
        const isClosed = (closedFlag & 1) === 1;
        if (!isClosed || vertices.length < 3) {
          if (vertices.length >= 2) {
            const analysis = analyzeRawGeometry({
              kind: 'Contours',
              contours: [{ closed: isClosed, vertices }],
            });
            backgroundEntities.push({
              id: `bg-${handle}`,
              handle,
              entityType: 'Polyline',
              layer,
              stroke: colorHex,
              strokeWidth: 0.4,
              d: analysis.svgPath,
            });
            if (!isClosed) {
              diagnostics.push({
                id: `diag-${handle}`,
                severity: 'warning',
                code: 'OPEN_POLYLINE',
                message: `Polyline ${handle} on layer ${layer} is open and classified as background reference geometry.`,
                handle,
                layer,
                timestamp: new Date().toISOString(),
              });
            }
          }
          continue;
        }

        const rawGeometry = {
          kind: 'Contours' as const,
          contours: [{ closed: true, vertices }],
        };
        const analysis = analyzeRawGeometry(rawGeometry);
        const unitFactor = UNIT_TO_METERS[units];
        const uuid = makeUuid(`${fileName}:${handle}`);
        const codeStr = `Z-${handle}`;

        zones.push({
          uuid,
          handle,
          entityType: 'Polyline',
          layer,
          code: codeStr,
          name: `${layer} Zone ${handle}`,
          area: Number((analysis.area * unitFactor * unitFactor).toFixed(4)),
          perimeter: Number((analysis.perimeter * unitFactor).toFixed(4)),
          nativeArea: Number(analysis.area.toFixed(4)),
          nativePerimeter: Number(analysis.perimeter.toFixed(4)),
          measurementUnit: UNIT_ABBREVIATIONS[units],
          elevation,
          isClosed: true,
          hasBulgeSegments: analysis.hasBulgeSegments,
          holeCount: 0,
          identificationSource: 'AUTOCAD_HANDLE',
          aciColor: aci === 256 ? layerObj.aciColor : aci,
          trueColorHex: colorHex,
          centroid: analysis.centroid,
          boundingBox: analysis.boundingBox,
          rawGeometry,
          geometry: {
            type: 'Path',
            d: analysis.svgPath,
            fillRule: 'nonzero',
          },
          metadata: {
            uuid,
            code: codeStr,
            name: `${layer} Zone ${handle}`,
            category: layer.replace(/^DASH_/, ''),
            lot: layer,
            status: 'NOT_STARTED',
            progress: 0,
            contractor: 'Unassigned',
            startDate: '2026-06-01',
            endDate: '2026-12-31',
            observations: 'Imported from native DXF LWPOLYLINE entity.',
          },
          revision: 1,
          fingerprint: computeFingerprint(rawGeometry),
          updatedAt: new Date().toISOString(),
          updatedBy: 'Import',
        });
        continue;
      }

      if (entityType === 'CIRCLE' && radius > 0) {
        const rawGeometry = {
          kind: 'Circle' as const,
          center: { x: x1, y: y1 },
          radius,
        };
        const analysis = analyzeRawGeometry(rawGeometry);
        const unitFactor = UNIT_TO_METERS[units];
        const uuid = makeUuid(`${fileName}:${handle}`);
        const codeStr = `CIR-${handle}`;
        zones.push({
          uuid,
          handle,
          entityType: 'Circle',
          layer,
          code: codeStr,
          name: `Circular Structure ${handle}`,
          area: Number((analysis.area * unitFactor * unitFactor).toFixed(4)),
          perimeter: Number((analysis.perimeter * unitFactor).toFixed(4)),
          nativeArea: Number(analysis.area.toFixed(4)),
          nativePerimeter: Number(analysis.perimeter.toFixed(4)),
          measurementUnit: UNIT_ABBREVIATIONS[units],
          elevation,
          isClosed: true,
          hasBulgeSegments: true,
          holeCount: 0,
          identificationSource: 'AUTOCAD_HANDLE',
          aciColor: aci === 256 ? layerObj.aciColor : aci,
          trueColorHex: colorHex,
          centroid: analysis.centroid,
          boundingBox: analysis.boundingBox,
          rawGeometry,
          geometry: {
            type: 'Path',
            d: analysis.svgPath,
            fillRule: 'nonzero',
          },
          metadata: {
            uuid,
            code: codeStr,
            name: `Circular Structure ${handle}`,
            category: layer.replace(/^DASH_/, ''),
            lot: layer,
            status: 'NOT_STARTED',
            progress: 0,
            contractor: 'Unassigned',
            startDate: '2026-06-01',
            endDate: '2026-12-31',
            observations: 'Imported from native DXF CIRCLE entity.',
          },
          revision: 1,
          fingerprint: computeFingerprint(rawGeometry),
          updatedAt: new Date().toISOString(),
          updatedBy: 'Import',
        });
        continue;
      }

      if (entityType === 'ELLIPSE') {
        const majorRadius = Math.hypot(x2, y2);
        const minorRadius = majorRadius * ratio;
        const rotationRad = Math.atan2(y2, x2);
        if (majorRadius > 0 && minorRadius > 0) {
          const rawGeometry = {
            kind: 'Ellipse' as const,
            center: { x: x1, y: y1 },
            majorRadius,
            minorRadius,
            rotationRad,
          };
          const analysis = analyzeRawGeometry(rawGeometry);
          const unitFactor = UNIT_TO_METERS[units];
          const uuid = makeUuid(`${fileName}:${handle}`);
          const codeStr = `ELP-${handle}`;
          zones.push({
            uuid,
            handle,
            entityType: 'Ellipse',
            layer,
            code: codeStr,
            name: `Elliptical Zone ${handle}`,
            area: Number((analysis.area * unitFactor * unitFactor).toFixed(4)),
            perimeter: Number((analysis.perimeter * unitFactor).toFixed(4)),
            nativeArea: Number(analysis.area.toFixed(4)),
            nativePerimeter: Number(analysis.perimeter.toFixed(4)),
            measurementUnit: UNIT_ABBREVIATIONS[units],
            elevation,
            isClosed: true,
            hasBulgeSegments: true,
            holeCount: 0,
            identificationSource: 'AUTOCAD_HANDLE',
            aciColor: aci === 256 ? layerObj.aciColor : aci,
            trueColorHex: colorHex,
            centroid: analysis.centroid,
            boundingBox: analysis.boundingBox,
            rawGeometry,
            geometry: {
              type: 'Path',
              d: analysis.svgPath,
              fillRule: 'nonzero',
            },
            metadata: {
              uuid,
              code: codeStr,
              name: `Elliptical Zone ${handle}`,
              category: layer.replace(/^DASH_/, ''),
              lot: layer,
              status: 'NOT_STARTED',
              progress: 0,
              contractor: 'Unassigned',
              startDate: '2026-06-01',
              endDate: '2026-12-31',
              observations: 'Imported from native DXF ELLIPSE entity.',
            },
            revision: 1,
            fingerprint: computeFingerprint(rawGeometry),
            updatedAt: new Date().toISOString(),
            updatedBy: 'Import',
          });
        }
        continue;
      }

      if (entityType === 'LINE') {
        backgroundEntities.push({
          id: `bg-${handle}`,
          handle,
          entityType: 'Line',
          layer,
          stroke: colorHex,
          strokeWidth: 0.35,
          d: `M ${x1} ${-y1} L ${x2} ${-y2}`,
        });
        continue;
      }

      if (entityType === 'ARC' && radius > 0) {
        const a1 = (startAngle * Math.PI) / 180;
        const a2 = (endAngle * Math.PI) / 180;
        const sx = x1 + radius * Math.cos(a1);
        const sy = y1 + radius * Math.sin(a1);
        const ex = x1 + radius * Math.cos(a2);
        const ey = y1 + radius * Math.sin(a2);
        let sweep = endAngle - startAngle;
        if (sweep < 0) sweep += 360;
        const largeArc = sweep > 180 ? 1 : 0;
        backgroundEntities.push({
          id: `bg-${handle}`,
          handle,
          entityType: 'Arc',
          layer,
          stroke: colorHex,
          strokeWidth: 0.35,
          d: `M ${sx} ${-sy} A ${radius} ${radius} 0 ${largeArc} 0 ${ex} ${-ey}`,
        });
        continue;
      }

      continue;
    }

    idx++;
  }

  // Associate DBTEXT / MTEXT inside zones using point-in-polygon
  for (const t of texts) {
    const matches = zones.filter((z) => pointInRawGeometry(t.position, z.rawGeometry));
    if (matches.length === 1) {
      const target = matches[0];
      target.textCandidates = [...(target.textCandidates ?? []), t.text];
      if (target.textCandidates.length === 1) {
        target.code = t.text;
        target.name = `${target.layer} · ${t.text}`;
        target.metadata.code = t.text;
        target.metadata.name = `${target.layer} · ${t.text}`;
        target.identificationSource = 'CONTAINED_TEXT';
        target.confidence = 0.92;
        target.validationStatus = 'VALIDATED';
      } else {
        target.confidence = 0.55;
        target.validationStatus = 'TO_VERIFY';
      }
    } else if (matches.length > 1) {
      diagnostics.push({
        id: `diag-txt-${t.handle}`,
        severity: 'warning',
        code: 'AMBIGUOUS_TEXT_MATCH',
        message: `Text "${t.text}" (${t.handle}) intersects ${matches.length} overlapping zones; manual verification recommended.`,
        handle: t.handle,
        layer: t.layer,
        timestamp: new Date().toISOString(),
      });
    }
  }

  const layersArr = Array.from(layersMap.values());
  const lots: LotEntity[] = [
    { id: 'lot-unassigned', code: 'UNASSIGNED', name: 'Non classées / Unassigned', colorHex: '#94A3B8', order: 99, visible: true },
  ];
  const anomalyMap = detectPlanAnomalies(zones, layersArr);
  for (const z of zones) {
    const list = anomalyMap.get(z.uuid) ?? [];
    z.anomalies = list;
    z.metadata.lotId = 'lot-unassigned';
    z.metadata.lot = 'Non classées / Unassigned';
    if (list.some((a) => a.severity === 'critical')) {
      z.validationStatus = 'ANOMALY';
    } else if (list.some((a) => a.severity === 'warning')) {
      z.validationStatus = 'TO_VERIFY';
    }
  }

  // Compute global bounding box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const z of zones) {
    if (z.boundingBox.minX < minX) minX = z.boundingBox.minX;
    if (z.boundingBox.minY < minY) minY = z.boundingBox.minY;
    if (z.boundingBox.maxX > maxX) maxX = z.boundingBox.maxX;
    if (z.boundingBox.maxY > maxY) maxY = z.boundingBox.maxY;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 100;
    maxY = 100;
  }

  const bbox = { minX, minY, maxX, maxY };

  return {
    schemaVersion: '1.0',
    projectId: `DXF-${computeFingerprint(fileName)}`,
    projectName: fileName.replace(/\.(dxf|dwg)$/i, ''),
    document: {
      id: makeUuid(fileName + Date.now()),
      name: fileName,
      units,
      unitToMetersFactor: UNIT_TO_METERS[units],
      coordinateSystem: 'WCS',
      revision: 1,
      extractedAt: new Date().toISOString(),
      sourceType: 'IMPORTED_DXF',
    },
    boundingBox: bbox,
    viewBox: wcsBBoxToSvgViewBox(bbox, 0.08),
    layers: layersArr,
    lots,
    rules: [],
    zones,
    backgroundEntities,
    diagnostics,
  };
}
