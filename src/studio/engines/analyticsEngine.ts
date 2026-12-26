/**
 * Analytics Engine — Aggregates surface by domain/category, zone counts, capacities,
 * utilization ratios, congestion alerts & documented formula metadata.
 */
import type { AirportProject } from '../schema/types';
import { applyScenarioOverrides } from './scenarioEngine';
import { analyzePassengerFlows } from './passengerFlowEngine';
import { analyzeBhsSystem } from './bhsEngine';
import { detectCirculationCrossings } from './circulationEngine';

export interface DomainAreaRow {
  domain: string;
  labelFr: string;
  labelEn: string;
  zoneCount: number;
  areaMeters2: number;
  sharePct: number;
  colorHex: string;
}

export interface CategoryAreaRow {
  categoryId: string;
  code: string;
  name: string;
  domain: string;
  zoneCount: number;
  areaMeters2: number;
  totalDeclaredCapacity: number;
  zonesWithCapacity: number;
  colorHex: string;
}

export interface ProjectAnalyticsSnapshot {
  totalAreaM2: number;
  totalZones: number;
  classifiedZones: number;
  unclassifiedZones: number;
  zonesWithoutCapacity: number;
  byDomain: DomainAreaRow[];
  byCategory: CategoryAreaRow[];
  byLevel: Array<{ levelId: string; code: string; name: string; zoneCount: number; areaMeters2: number; colorHex: string }>;
  passengerAnalysis: ReturnType<typeof analyzePassengerFlows>;
  bhsAnalysis: ReturnType<typeof analyzeBhsSystem>;
  crossingCount: number;
  totalVehicleHourly: number;
  documentedFormulas: Array<{ metric: string; formula: string; note: string }>;
}

const DOMAIN_META: Record<string, { labelFr: string; labelEn: string; color: string }> = {
  LANDSIDE_PUBLIC: { labelFr: 'Public Landside', labelEn: 'Landside Public', color: '#3B82F6' },
  AIRSIDE_CONTROLLED: { labelFr: 'Airside Contrôlé', labelEn: 'Airside Controlled', color: '#6366F1' },
  OPERATIONAL: { labelFr: 'Opérationnel / Staff', labelEn: 'Operations', color: '#64748B' },
  BHS: { labelFr: 'Système BHS', labelEn: 'BHS System', color: '#06B6D4' },
  EXTERNAL_VEHICLE: { labelFr: 'Curbside / Véhicules', labelEn: 'Curbside & Vehicles', color: '#F97316' },
  CUSTOM: { labelFr: 'Non classé / Perso.', labelEn: 'Unclassified / Custom', color: '#94A3B8' },
};

export function computeProjectAnalytics(project: AirportProject, activeScenarioId: string): ProjectAnalyticsSnapshot {
  const catById = new Map(project.categories.map((c) => [c.id, c]));
  const totalAreaM2 = project.zones.reduce((s, z) => s + z.areaMeters2, 0);
  const unclassifiedZones = project.zones.filter((z) => z.categoryId === 'cat-unclassified').length;
  const zonesWithoutCapacity = project.zones.filter((z) => z.theoreticalCapacity.value === null).length;

  const domainMap = new Map<string, { count: number; area: number }>();
  const categoryMap = new Map<string, { count: number; area: number; cap: number; capCount: number }>();
  const levelMap = new Map<string, { count: number; area: number }>();

  for (const z of project.zones) {
    const cat = catById.get(z.categoryId);
    const domain = cat?.domain ?? 'CUSTOM';
    const dEntry = domainMap.get(domain) ?? { count: 0, area: 0 };
    dEntry.count++;
    dEntry.area += z.areaMeters2;
    domainMap.set(domain, dEntry);

    const cEntry = categoryMap.get(z.categoryId) ?? { count: 0, area: 0, cap: 0, capCount: 0 };
    cEntry.count++;
    cEntry.area += z.areaMeters2;
    if (z.theoreticalCapacity.value !== null) {
      cEntry.cap += z.theoreticalCapacity.value;
      cEntry.capCount++;
    }
    categoryMap.set(z.categoryId, cEntry);

    const lEntry = levelMap.get(z.levelId) ?? { count: 0, area: 0 };
    lEntry.count++;
    lEntry.area += z.areaMeters2;
    levelMap.set(z.levelId, lEntry);
  }

  const byDomain: DomainAreaRow[] = Array.from(domainMap.entries())
    .map(([domain, v]) => {
      const m = DOMAIN_META[domain] ?? DOMAIN_META.CUSTOM;
      return {
        domain,
        labelFr: m.labelFr,
        labelEn: m.labelEn,
        zoneCount: v.count,
        areaMeters2: Number(v.area.toFixed(1)),
        sharePct: totalAreaM2 > 0 ? Number(((v.area / totalAreaM2) * 100).toFixed(1)) : 0,
        colorHex: m.color,
      };
    })
    .sort((a, b) => b.areaMeters2 - a.areaMeters2);

  const byCategory: CategoryAreaRow[] = Array.from(categoryMap.entries())
    .map(([cid, v]) => {
      const cat = catById.get(cid);
      return {
        categoryId: cid,
        code: cat?.code ?? 'UNC',
        name: cat?.name ?? 'Non classée',
        domain: cat?.domain ?? 'CUSTOM',
        zoneCount: v.count,
        areaMeters2: Number(v.area.toFixed(1)),
        totalDeclaredCapacity: v.cap,
        zonesWithCapacity: v.capCount,
        colorHex: cat?.colorHex ?? '#94A3B8',
      };
    })
    .sort((a, b) => b.areaMeters2 - a.areaMeters2);

  const byLevel = [...project.levels]
    .sort((a, b) => a.order - b.order)
    .map((lv) => {
      const v = levelMap.get(lv.id) ?? { count: 0, area: 0 };
      return {
        levelId: lv.id,
        code: lv.code,
        name: lv.name,
        zoneCount: v.count,
        areaMeters2: Number(v.area.toFixed(1)),
        colorHex: lv.colorHex,
      };
    });

  const eff = applyScenarioOverrides(project, activeScenarioId);
  const passengerAnalysis = analyzePassengerFlows(
    eff.passengerFlows,
    project.routes,
    project.nodes,
    eff.segments,
    project.zones,
    project.levels,
    { disabledSegmentIds: eff.disabledSegmentIds, disabledZoneIds: eff.disabledZoneIds }
  );
  const bhsAnalysis = analyzeBhsSystem(eff.equipment, eff.baggageFlows, {
    disabledEquipmentIds: eff.disabledEquipmentIds,
  });
  const crossings = detectCirculationCrossings(project.nodes, eff.segments, project.separationRules);
  const totalVehicleHourly = project.vehicleFlows.reduce((s, v) => s + (v.visible ? v.hourlyVehicles.value ?? 0 : 0), 0);

  return {
    totalAreaM2: Number(totalAreaM2.toFixed(1)),
    totalZones: project.zones.length,
    classifiedZones: project.zones.length - unclassifiedZones,
    unclassifiedZones,
    zonesWithoutCapacity,
    byDomain,
    byCategory,
    byLevel,
    passengerAnalysis,
    bhsAnalysis,
    crossingCount: crossings.length,
    totalVehicleHourly: Math.round(totalVehicleHourly),
    documentedFormulas: [
      { metric: 'Surface nette zone', formula: 'Σ(aire contour extérieur) - Σ(aire trous) × facteur_unité²', note: 'Incluant les segments circulaires exacts (bulge).' },
      { metric: 'Taux d’utilisation segment', formula: '(Σ débits flux actifs / capacité déclarée) × 100', note: 'Si capacité manquante : statut INSUFFICIENT_DATA.' },
      { metric: 'Temps de parcours estimé', formula: 'Σ(longueur_segment / vitesse_segment) + Σ(temps_traitement_nœud)', note: 'Estimation indicative — vitesse défaut 1.2 m/s si non renseignée.' },
      { metric: 'Charge BHS', formula: 'Σ(débits bagages empruntant chaîne active ou déviation)', note: 'Aucune capacité constructeur inventée.' },
    ],
  };
}
