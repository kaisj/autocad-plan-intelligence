import type { LayerInfo, ZoneAnomaly, ZoneEntity } from '../types/cad';
import { computeContourMetrics } from './geometryEngine';

function segmentsIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number }
): boolean {
  const ccw = (p1: { x: number; y: number }, p2: { x: number; y: number }, p3: { x: number; y: number }) =>
    (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function hasSelfIntersection(vertices: Array<{ x: number; y: number }>): boolean {
  const n = vertices.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = vertices[j];
      const d = vertices[(j + 1) % n];
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

/**
 * Runs deterministic geometric, topological, and identification anomaly checks
 * across all extracted zones and layers.
 */
export function detectPlanAnomalies(
  zones: ZoneEntity[],
  layers: LayerInfo[],
  closureTolerance = 0.05
): Map<string, ZoneAnomaly[]> {
  const result = new Map<string, ZoneAnomaly[]>();
  const layerMap = new Map(layers.map((l) => [l.name, l]));

  // Count duplicate codes / names and identical geometry fingerprints
  const codeCounts = new Map<string, number>();
  const geomFpCounts = new Map<string, number>();

  const safeNum = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

  for (const z of zones) {
    const codeKey = String(z.code ?? '').trim().toUpperCase();
    if (codeKey) codeCounts.set(codeKey, (codeCounts.get(codeKey) ?? 0) + 1);
    const geomKey = `${safeNum(z.area).toFixed(2)}:${safeNum(z.centroid?.x).toFixed(2)}:${safeNum(z.centroid?.y).toFixed(2)}`;
    geomFpCounts.set(geomKey, (geomFpCounts.get(geomKey) ?? 0) + 1);
  }

  for (const z of zones) {
    const anomalies: ZoneAnomaly[] = [];

    // 1. Open / nearly closed contours
    if (z.rawGeometry?.kind === 'Contours' && Array.isArray(z.rawGeometry.contours) && z.rawGeometry.contours.length > 0) {
      const main = z.rawGeometry.contours[0];
      if (!main.closed && main.vertices.length >= 2) {
        const first = main.vertices[0];
        const last = main.vertices[main.vertices.length - 1];
        const gap = Math.hypot(last.x - first.x, last.y - first.y);
        if (gap <= closureTolerance) {
          anomalies.push({
            id: `${z.uuid}-near-close`,
            code: 'NEARLY_CLOSED',
            severity: 'warning',
            messageFr: `Polyligne presque fermée (écart ${gap.toFixed(4)} m ≤ tolérance). Fermeture automatique proposée.`,
            messageEn: `Nearly closed polyline (gap ${gap.toFixed(4)} m ≤ tolerance). Auto-closure available.`,
            autoFixable: true,
            resolved: false,
          });
        } else {
          anomalies.push({
            id: `${z.uuid}-open`,
            code: 'OPEN_POLYLINE',
            severity: 'critical',
            messageFr: `Polyligne ouverte (écart ${gap.toFixed(3)} m). Surface non fiable sans fermeture.`,
            messageEn: `Open polyline (gap ${gap.toFixed(3)} m). Area unreliable until closed.`,
            autoFixable: true,
            resolved: false,
          });
        }
      }

      if (main.closed && !z.hasBulgeSegments && hasSelfIntersection(main.vertices)) {
        anomalies.push({
          id: `${z.uuid}-self-int`,
          code: 'SELF_INTERSECTING',
          severity: 'critical',
          messageFr: 'Contour auto-intersecté détecté (boucle en 8).',
          messageEn: 'Self-intersecting contour detected.',
          autoFixable: false,
          resolved: false,
        });
      }

      // Verify zero area
      const m = computeContourMetrics(main);
      if (m.area <= 0.01) {
        anomalies.push({
          id: `${z.uuid}-zero-area`,
          code: 'ZERO_OR_ABNORMAL_AREA',
          severity: 'critical',
          messageFr: `Surface nulle ou quasi-nulle (${m.area.toFixed(4)} m²).`,
          messageEn: `Zero or negligible area (${m.area.toFixed(4)} m²).`,
          autoFixable: false,
          resolved: false,
        });
      }
    }

    // 2. Duplicate geometry
    const geomKey = `${safeNum(z.area).toFixed(2)}:${safeNum(z.centroid?.x).toFixed(2)}:${safeNum(z.centroid?.y).toFixed(2)}`;
    if ((geomFpCounts.get(geomKey) ?? 0) > 1) {
      anomalies.push({
        id: `${z.uuid}-dup-geom`,
        code: 'DUPLICATE_GEOMETRY',
        severity: 'warning',
        messageFr: 'Géométrie superposée ou dupliquée détectée aux mêmes coordonnées.',
        messageEn: 'Duplicate or coincident geometry detected at same coordinates.',
        autoFixable: false,
        resolved: false,
      });
    }

    // 3. Missing or duplicate name/code
    if (!z.code || z.code.startsWith('Z-') || z.identificationSource === 'GENERATED_TEMP') {
      anomalies.push({
        id: `${z.uuid}-missing-name`,
        code: 'MISSING_NAME',
        severity: 'warning',
        messageFr: 'Zone identifiée par fallback technique (Handle). Identification métier requise.',
        messageEn: 'Zone identified via fallback Handle. Explicit code/name assignment recommended.',
        autoFixable: false,
        resolved: false,
      });
    } else if ((codeCounts.get(z.code.trim().toUpperCase()) ?? 0) > 1) {
      anomalies.push({
        id: `${z.uuid}-dup-name`,
        code: 'DUPLICATE_NAME',
        severity: 'warning',
        messageFr: `Code "${z.code}" présent en double dans le dessin.`,
        messageEn: `Duplicate zone code "${z.code}" detected in drawing.`,
        autoFixable: false,
        resolved: false,
      });
    }

    // 4. Multi-text candidates ambiguity
    if (z.textCandidates && z.textCandidates.length > 1) {
      anomalies.push({
        id: `${z.uuid}-multi-txt`,
        code: 'MULTI_TEXT_AMBIGUITY',
        severity: 'warning',
        messageFr: `${z.textCandidates.length} textes détectés dans le contour (${z.textCandidates.join(', ')}). Choix requis.`,
        messageEn: `${z.textCandidates.length} candidate texts found inside contour (${z.textCandidates.join(', ')}). Selection required.`,
        autoFixable: false,
        resolved: false,
      });
    }

    // 5. Missing lot assignment
    if (!z.metadata.lotId && (!z.metadata.lot || z.metadata.lot === 'UNASSIGNED')) {
      anomalies.push({
        id: `${z.uuid}-no-lot`,
        code: 'MISSING_LOT',
        severity: 'info',
        messageFr: 'Zone placée dans « Non classées » (aucun lot affecté).',
        messageEn: 'Zone placed in Unassigned (no work lot assigned).',
        autoFixable: false,
        resolved: false,
      });
    }

    // 6. Hidden / Frozen layer check
    const layer = layerMap.get(z.layer);
    if (layer && (!layer.visible || layer.frozen)) {
      anomalies.push({
        id: `${z.uuid}-hidden-layer`,
        code: 'HIDDEN_OR_FROZEN_LAYER',
        severity: 'info',
        messageFr: `Entité située sur un calque masqué ou gelé (${z.layer}).`,
        messageEn: `Entity resides on a hidden or frozen layer (${z.layer}).`,
        autoFixable: false,
        resolved: false,
      });
    }

    // 7. Non-zero elevation notice
    const elev = safeNum(z.elevation);
    if (Math.abs(elev) > 0.001) {
      anomalies.push({
        id: `${z.uuid}-elev`,
        code: 'NON_PLANAR_ELEVATION',
        severity: 'info',
        messageFr: `Élévation Z = ${elev.toFixed(2)} m (projection WCS XY active).`,
        messageEn: `Elevation Z = ${elev.toFixed(2)} m (projected to WCS XY plane).`,
        autoFixable: false,
        resolved: false,
      });
    }

    result.set(z.uuid, anomalies);
  }

  return result;
}
