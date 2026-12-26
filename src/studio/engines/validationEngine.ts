/**
 * Unified Validation & Quality Control Center Engine.
 * Detects geometry, zoning, circulation, BHS, vehicle, and epistemic data issues
 * across the entire multi-level project.
 */
import type { AirportProject, ValidationIssue } from '../schema/types';
import {
  buildRouteGeometry,
  detectCirculationCrossings,
  detectForbiddenZoneTraversals,
  findDisconnectedNodes,
} from './circulationEngine';
import { analyzeBhsSystem } from './bhsEngine';
import { bboxesOverlap, SpatialIndex } from './geometryEngine';
import { applyScenarioOverrides } from './scenarioEngine';

export function runProjectValidation(project: AirportProject, activeScenarioId: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const now = new Date().toISOString();
  const prevStatus = new Map(project.validationIssues.map((i) => [i.id, i.status]));
  const statusOf = (id: string) => prevStatus.get(id) ?? 'OPEN';

  const geomById = new Map(project.geometries.map((g) => [g.id, g]));
  const zoneNames = new Map<string, string[]>();

  // 1. Unitless drawings
  for (const d of project.drawings) {
    if (d.isUnitlessFallback || d.units === 'Unitless') {
      const id = `val-unitless-${d.id}`;
      issues.push({
        id, code: 'UNITLESS_DRAWING', category: 'GEOMETRY', severity: 'warning',
        targetRef: d.id, targetType: 'DRAWING',
        titleFr: `Unité absente sur ${d.fileName}`,
        titleEn: `Missing drawing units on ${d.fileName}`,
        descriptionFr: 'Le dessin est déclaré "Unitless". Confirmez l’unité réelle (mm/cm/m) pour fiabiliser les surfaces.',
        descriptionEn: 'Drawing reports Unitless ($INSUNITS=0). Verify true units to ensure accurate areas.',
        suggestedFixFr: 'Ouvrir Plans & DWG et définir l’unité exacte du plan.',
        suggestedFixEn: 'Open Plan Manager and confirm exact units.',
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }
  }

  // 2. Zoning checks
  const zoneBoxesByLevel = new Map<string, Array<{ id: string; levelId: string; code: string; bbox: { minX: number; minY: number; maxX: number; maxY: number } }>>();
  for (const z of project.zones) {
    const firstG = geomById.get(z.geometryRefs[0]);
    const loc = firstG?.centroid;

    if (!z.name.trim() || z.name.toLowerCase().includes('sans nom')) {
      const id = `val-noname-${z.id}`;
      issues.push({
        id, code: 'MISSING_NAME', category: 'ZONING', severity: 'warning',
        levelId: z.levelId, targetRef: z.id, targetType: 'ZONE', locationWcs: loc,
        titleFr: `Zone sans nom (${z.code})`, titleEn: `Unnamed zone (${z.code})`,
        descriptionFr: 'Aucun texte ou attribut d’identification n’a été confirmé.',
        descriptionEn: 'No name or identifying text was confirmed.',
        suggestedFixFr: 'Sélectionner la zone et renseigner son nom officiel.',
        suggestedFixEn: 'Select zone and enter its official name.',
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }
    if (z.categoryId === 'cat-unclassified') {
      const id = `val-uncat-${z.id}`;
      issues.push({
        id, code: 'MISSING_CATEGORY', category: 'ZONING', severity: 'warning',
        levelId: z.levelId, targetRef: z.id, targetType: 'ZONE', locationWcs: loc,
        titleFr: `Zone non classée : ${z.code}`, titleEn: `Unclassified zone: ${z.code}`,
        descriptionFr: `${z.name} (${z.areaMeters2.toFixed(1)} m²) appartient à la catégorie "Non classée".`,
        descriptionEn: `${z.name} (${z.areaMeters2.toFixed(1)} m²) is assigned to "Unclassified".`,
        suggestedFixFr: 'Affecter une catégorie fonctionnelle dans le module Zonage.',
        suggestedFixEn: 'Assign a functional category in Zoning module.',
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }
    if (z.areaMeters2 <= 1.0) {
      const id = `val-tiny-${z.id}`;
      issues.push({
        id, code: 'ABNORMAL_AREA', category: 'ZONING', severity: 'info',
        levelId: z.levelId, targetRef: z.id, targetType: 'ZONE', locationWcs: loc,
        titleFr: `Surface inhabituellement faible (${z.code})`, titleEn: `Abnormally small area (${z.code})`,
        descriptionFr: `Surface calculée : ${z.areaMeters2.toFixed(2)} m². Vérifier le contour ou les unités.`,
        descriptionEn: `Computed area: ${z.areaMeters2.toFixed(2)} m². Verify contour or units.`,
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }

    const dupKey = `${z.levelId}:${z.name.trim().toLowerCase()}`;
    zoneNames.set(dupKey, [...(zoneNames.get(dupKey) ?? []), z.id]);

    if (firstG) {
      const list = zoneBoxesByLevel.get(z.levelId) ?? [];
      list.push({ id: z.id, levelId: z.levelId, code: z.code, bbox: firstG.bbox });
      zoneBoxesByLevel.set(z.levelId, list);
    }
  }

  for (const [key, ids] of zoneNames) {
    if (ids.length > 1) {
      const id = `val-dupname-${key}`;
      issues.push({
        id, code: 'DUPLICATE_NAME', category: 'ZONING', severity: 'info',
        targetRef: ids[0], targetType: 'ZONE',
        titleFr: `Noms en double (${ids.length} zones)`, titleEn: `Duplicate zone names (${ids.length})`,
        descriptionFr: `Plusieurs zones partagent le même libellé sur ce niveau.`,
        descriptionEn: `Multiple zones share the same label on this level.`,
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }
  }

  // Approximate overlap detection via bbox intersection (> 40% smaller area)
  for (const [levelId, list] of zoneBoxesByLevel) {
    const idx = new SpatialIndex(25);
    idx.build(list);
    const seen = new Set<string>();
    for (const a of list) {
      const near = idx.queryBBox(a.bbox, -0.5);
      for (const b of near) {
        if (a.id === b.id) continue;
        const pairKey = [a.id, b.id].sort().join('|');
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        if (!bboxesOverlap(a.bbox, b.bbox, -0.5)) continue;
        const ix = Math.max(0, Math.min(a.bbox.maxX, b.bbox.maxX) - Math.max(a.bbox.minX, b.bbox.minX));
        const iy = Math.max(0, Math.min(a.bbox.maxY, b.bbox.maxY) - Math.max(a.bbox.minY, b.bbox.minY));
        const inter = ix * iy;
        const minArea = Math.min(
          (a.bbox.maxX - a.bbox.minX) * (a.bbox.maxY - a.bbox.minY),
          (b.bbox.maxX - b.bbox.minX) * (b.bbox.maxY - b.bbox.minY)
        );
        if (minArea > 4 && inter / minArea > 0.45) {
          const zA = project.zones.find((z) => z.id === a.id);
          const zB = project.zones.find((z) => z.id === b.id);
          const id = `val-ovl-${pairKey}`;
          issues.push({
            id, code: 'OVERLAPPING_ZONES', category: 'ZONING', severity: 'warning',
            levelId, targetRef: a.id, targetType: 'ZONE',
            locationWcs: { x: (a.bbox.minX + a.bbox.maxX) / 2, y: (a.bbox.minY + a.bbox.maxY) / 2 },
            titleFr: `Chevauchement potentiel : ${zA?.code ?? a.id} / ${zB?.code ?? b.id}`,
            titleEn: `Potential overlap: ${zA?.code ?? a.id} / ${zB?.code ?? b.id}`,
            descriptionFr: 'Les emprises géométriques se recouvrent significativement (> 45% de la bounding box).',
            descriptionEn: 'Bounding boxes overlap substantially (> 45%).',
            suggestedFixFr: 'Vérifier les contours ou fusionner logiquement (sans altérer le DWG).',
            suggestedFixEn: 'Inspect contours or logically merge without altering the DWG.',
            autoFixable: false, status: statusOf(id), detectedAt: now,
          });
        }
      }
    }
  }

  // 3. Circulation graph checks (scenario-aware!)
  const eff = applyScenarioOverrides(project, activeScenarioId);
  const disconnected = findDisconnectedNodes(project.nodes, eff.segments);
  for (const n of disconnected) {
    const id = `val-disc-${n.id}`;
    issues.push({
      id, code: 'DISCONNECTED_NODE', category: 'CIRCULATION', severity: 'warning',
      levelId: n.levelId, targetRef: n.id, targetType: 'NODE', locationWcs: n.position,
      titleFr: `Nœud isolé : ${n.code}`, titleEn: `Disconnected node: ${n.code}`,
      descriptionFr: `Le nœud "${n.label}" n’est relié à aucun segment actif.`,
      descriptionEn: `Node "${n.label}" has no active connecting segments.`,
      autoFixable: false, status: statusOf(id), detectedAt: now,
    });
  }

  for (const r of project.routes) {
    const rg = buildRouteGeometry(r, project.nodes, eff.segments, project.levels);
    if (rg.isBroken) {
      const id = `val-route-${r.id}`;
      issues.push({
        id, code: 'BROKEN_ROUTE', category: 'CIRCULATION', severity: 'critical',
        targetRef: r.id, targetType: 'ROUTE',
        titleFr: `Itinéraire interrompu : ${r.code}`, titleEn: `Broken route: ${r.code}`,
        descriptionFr: `L’itinéraire "${r.name}" contient des segments manquants ou disjoints.`,
        descriptionEn: `Route "${r.name}" has missing or disconnected segments.`,
        autoFixable: false, status: statusOf(id), detectedAt: now,
      });
    }
  }

  const crossings = detectCirculationCrossings(project.nodes, eff.segments, project.separationRules);
  for (const c of crossings) {
    const id = `val-${c.id}`;
    issues.push({
      id, code: 'FLOW_CROSSING', category: 'VEHICLES', severity: c.severity,
      levelId: c.levelId, targetRef: c.segmentAId, targetType: 'SEGMENT', locationWcs: c.location,
      titleFr: 'Croisement flux piétons / véhicules', titleEn: 'Pedestrian / Vehicle grade crossing',
      descriptionFr: c.descriptionFr, descriptionEn: c.descriptionEn,
      suggestedFixFr: 'Prévoir passage protégé, dénivelé ou réorganisation Landside.',
      suggestedFixEn: 'Add protected crossing, grade separation, or reorganize Landside lane.',
      autoFixable: false, status: statusOf(id), detectedAt: now,
    });
  }

  const forbHits = detectForbiddenZoneTraversals(project.nodes, eff.segments, project.zones, project.geometries);
  for (const h of forbHits) {
    const id = `val-forb-${h.segmentId}-${h.zoneId}`;
    issues.push({
      id, code: 'FORBIDDEN_TRAVERSAL', category: 'CIRCULATION', severity: 'critical',
      levelId: h.levelId, targetRef: h.segmentId, targetType: 'SEGMENT', locationWcs: h.location,
      titleFr: 'Traversée d’une zone interdite', titleEn: 'Segment crosses forbidden zone',
      descriptionFr: `Un segment actif traverse une zone classée FORBIDDEN.`,
      descriptionEn: `An active segment traverses a zone marked FORBIDDEN.`,
      autoFixable: false, status: statusOf(id), detectedAt: now,
    });
  }

  // 4. BHS Checks
  const bhs = analyzeBhsSystem(eff.equipment, eff.baggageFlows, { disabledEquipmentIds: eff.disabledEquipmentIds });
  for (const a of bhs.anomalies) {
    const eq = a.equipmentId ? project.equipment.find((e) => e.id === a.equipmentId) : undefined;
    const id = `val-${a.id}`;
    issues.push({
      id, code: a.code, category: 'BHS', severity: a.severity,
      levelId: eq?.levelId, targetRef: a.equipmentId ?? a.flowId, targetType: a.equipmentId ? 'EQUIPMENT' : 'BHS_FLOW',
      locationWcs: eq?.position,
      titleFr: a.code === 'BHS_CAPACITY_EXCEEDED' ? `Saturation BHS (${eq?.code ?? ''})` : a.code === 'BHS_ISOLATED' ? `Équipement BHS isolé (${eq?.code ?? ''})` : `Alerte BHS`,
      titleEn: a.messageEn,
      descriptionFr: a.messageFr, descriptionEn: a.messageEn,
      autoFixable: false, status: statusOf(id), detectedAt: now,
    });
  }

  // Sort critical first
  const rank = { critical: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
