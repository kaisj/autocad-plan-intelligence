/**
 * Scenario Engine — Applies isolated delta overrides from any Operational Scenario
 * WITHOUT mutating the locked reference BASE scenario or base geometry.
 * Computes structured multi-scenario comparison KPIs.
 */
import type {
  AirportProject,
  BaggageFlow,
  CirculationSegment,
  Equipment,
  PassengerFlow,
  Scenario,
  SimulationResultSummary,
} from '../schema/types';
import { analyzeBhsSystem } from './bhsEngine';
import { detectCirculationCrossings, detectForbiddenZoneTraversals } from './circulationEngine';
import { analyzePassengerFlows } from './passengerFlowEngine';

export interface EffectiveScenarioState {
  scenario: Scenario;
  disabledZoneIds: Set<string>;
  disabledSegmentIds: Set<string>;
  disabledNodeIds: Set<string>;
  disabledEquipmentIds: Set<string>;
  segments: CirculationSegment[];
  passengerFlows: PassengerFlow[];
  baggageFlows: BaggageFlow[];
  equipment: Equipment[];
}

export function applyScenarioOverrides(project: AirportProject, scenarioId: string): EffectiveScenarioState {
  const scenario = project.scenarios.find((s) => s.id === scenarioId) ?? project.scenarios[0];
  const disabledZoneIds = new Set<string>();
  const disabledSegmentIds = new Set<string>();
  const disabledNodeIds = new Set<string>();
  const disabledEquipmentIds = new Set<string>();
  const flowScaleMap = new Map<string, number>();
  const segCapScaleMap = new Map<string, number>();
  const rerouteMap = new Map<string, string>();
  let globalFlowMult = 1;

  for (const ov of scenario.overrides) {
    switch (ov.kind) {
      case 'CLOSE_ZONE':
      case 'CONSTRUCTION_IMPACT':
        disabledZoneIds.add(ov.targetId);
        break;
      case 'DISABLE_SEGMENT':
        disabledSegmentIds.add(ov.targetId);
        break;
      case 'DISABLE_NODE':
        disabledNodeIds.add(ov.targetId);
        break;
      case 'DISABLE_EQUIPMENT':
        disabledEquipmentIds.add(ov.targetId);
        break;
      case 'SCALE_FLOW_RATE':
        if (ov.targetId === '*') globalFlowMult *= Number(ov.value ?? 1);
        else flowScaleMap.set(ov.targetId, (flowScaleMap.get(ov.targetId) ?? 1) * Number(ov.value ?? 1));
        break;
      case 'SCALE_SEGMENT_CAPACITY':
        segCapScaleMap.set(ov.targetId, Number(ov.value ?? 1));
        break;
      case 'REROUTE_FLOW':
        if (typeof ov.value === 'string') rerouteMap.set(ov.targetId, ov.value);
        break;
    }
  }

  const segments: CirculationSegment[] = project.segments.map((s) => {
    const scale = segCapScaleMap.get(s.id);
    const active = s.active && !disabledSegmentIds.has(s.id);
    return {
      ...s,
      active,
      maxCapacityPerHour:
        scale !== undefined && s.maxCapacityPerHour.value !== null
          ? {
              ...s.maxCapacityPerHour,
              value: Math.round(s.maxCapacityPerHour.value * scale),
              isEstimate: true,
              assumptions: [...(s.maxCapacityPerHour.assumptions ?? []), `Scénario ${scenario.code} : ×${scale}`],
            }
          : s.maxCapacityPerHour,
    };
  });

  const passengerFlows: PassengerFlow[] = project.passengerFlows.map((f) => {
    const mult = globalFlowMult * (flowScaleMap.get(f.id) ?? 1);
    const nextRoute = rerouteMap.get(f.id) ?? f.routeId;
    return {
      ...f,
      routeId: nextRoute,
      hourlyRate:
        f.hourlyRate.value !== null && mult !== 1
          ? {
              ...f.hourlyRate,
              value: Math.round(f.hourlyRate.value * mult),
              isEstimate: true,
              assumptions: [...(f.hourlyRate.assumptions ?? []), `Scénario ${scenario.code} : ×${mult.toFixed(2)}`],
            }
          : f.hourlyRate,
    };
  });

  const baggageFlows: BaggageFlow[] = project.baggageFlows.map((b) => {
    const mult = globalFlowMult * (flowScaleMap.get(b.id) ?? 1);
    return {
      ...b,
      hourlyBags:
        b.hourlyBags.value !== null && mult !== 1
          ? { ...b.hourlyBags, value: Math.round(b.hourlyBags.value * mult), isEstimate: true }
          : b.hourlyBags,
    };
  });

  const equipment: Equipment[] = project.equipment.map((e) =>
    disabledEquipmentIds.has(e.id) ? { ...e, status: 'OUT_OF_SERVICE' } : e
  );

  return {
    scenario,
    disabledZoneIds,
    disabledSegmentIds,
    disabledNodeIds,
    disabledEquipmentIds,
    segments,
    passengerFlows,
    baggageFlows,
    equipment,
  };
}

export function evaluateScenario(project: AirportProject, scenarioId: string): SimulationResultSummary {
  const eff = applyScenarioOverrides(project, scenarioId);
  const pax = analyzePassengerFlows(
    eff.passengerFlows,
    project.routes,
    project.nodes,
    eff.segments,
    project.zones,
    project.levels,
    {
      disabledSegmentIds: eff.disabledSegmentIds,
      disabledZoneIds: eff.disabledZoneIds,
    }
  );
  const bhs = analyzeBhsSystem(eff.equipment, eff.baggageFlows, {
    disabledEquipmentIds: eff.disabledEquipmentIds,
  });
  const crossings = detectCirculationCrossings(project.nodes, eff.segments, project.separationRules);
  const forbiddenHits = detectForbiddenZoneTraversals(project.nodes, eff.segments, project.zones, project.geometries);
  const totalVehicles = project.vehicleFlows.reduce((s, v) => s + (v.visible ? v.hourlyVehicles.value ?? 0 : 0), 0);

  return {
    totalPaxPerHour: pax.totalHourlyPax,
    totalBagsPerHour: bhs.totalHourlyBags,
    totalVehiclesPerHour: Math.round(totalVehicles),
    avgTravelTimeSec: pax.avgTravelTimeSec,
    avgDistanceMeters: pax.avgDistanceMeters,
    overloadedSegments: pax.overloadedSegments.map((s) => ({
      segmentId: s.segmentId,
      code: s.code,
      load: s.loadPaxPerHour,
      capacity: s.capacityPaxPerHour ?? 0,
      utilizationPct: s.utilizationPct ?? 0,
    })),
    overloadedEquipment: bhs.saturatedEquipment.map((e) => ({
      equipmentId: e.equipmentId,
      code: e.code,
      load: e.loadBagsPerHour,
      capacity: e.capacityBagsPerHour ?? 0,
      utilizationPct: e.utilizationPct ?? 0,
    })),
    overloadedZones: pax.zoneLoads
      .filter((z) => z.status === 'OVERLOADED')
      .map((z) => ({
        zoneId: z.zoneId,
        code: z.code,
        load: z.loadPaxPerHour,
        capacity: z.capacityPax ?? 0,
        utilizationPct: z.utilizationPct ?? 0,
      })),
    crossingConflicts: crossings.length,
    forbiddenZoneViolations: forbiddenHits.length,
    insufficientDataWarnings: pax.insufficientDataWarnings,
  };
}

export interface ScenarioComparisonRow {
  scenarioId: string;
  code: string;
  name: string;
  isLocked: boolean;
  summary: SimulationResultSummary;
  deltaPaxVsRef: number;
  deltaTimeSecVsRef: number | null;
  deltaOverloadedVsRef: number;
}

export function compareScenarios(project: AirportProject, scenarioIds: string[]): ScenarioComparisonRow[] {
  const uniqueIds = Array.from(new Set(scenarioIds));
  const rows = uniqueIds
    .map((id) => {
      const sc = project.scenarios.find((s) => s.id === id);
      if (!sc) return null;
      return { sc, summary: evaluateScenario(project, id) };
    })
    .filter(Boolean) as Array<{ sc: Scenario; summary: SimulationResultSummary }>;

  if (rows.length === 0) return [];
  const ref = rows[0].summary;
  return rows.map(({ sc, summary }) => ({
    scenarioId: sc.id,
    code: sc.code,
    name: sc.name,
    isLocked: sc.isReferenceLocked,
    summary,
    deltaPaxVsRef: summary.totalPaxPerHour - ref.totalPaxPerHour,
    deltaTimeSecVsRef:
      summary.avgTravelTimeSec !== null && ref.avgTravelTimeSec !== null
        ? summary.avgTravelTimeSec - ref.avgTravelTimeSec
        : null,
    deltaOverloadedVsRef:
      summary.overloadedSegments.length + summary.overloadedEquipment.length -
      (ref.overloadedSegments.length + ref.overloadedEquipment.length),
  }));
}

export function duplicateScenario(source: Scenario, newName: string, newCode: string): Scenario {
  const now = new Date().toISOString();
  return {
    ...source,
    id: `scn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    code: newCode,
    name: newName,
    description: `Dupliqué depuis ${source.code} (${source.name}).`,
    createdAt: now,
    updatedAt: now,
    isReferenceLocked: false,
    isArchived: false,
    parentScenarioId: source.id,
    overrides: source.overrides.map((o) => ({ ...o, id: `ov-${Math.random().toString(36).slice(2, 8)}` })),
    assumptions: [...source.assumptions],
  };
}
