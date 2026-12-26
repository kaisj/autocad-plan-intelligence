/**
 * Passenger Flow Engine — Quantitative load aggregation, travel time/distance estimates,
 * segment/zone utilization, congestion detection, with explicit assumptions & missing-data alerts.
 */
import type {
  CirculationNode,
  CirculationSegment,
  Level,
  PassengerFlow,
  Route,
  Zone,
} from '../schema/types';
import { buildRouteGeometry } from './circulationEngine';

export interface FlowSegmentLoad {
  segmentId: string;
  code: string;
  levelId: string;
  loadPaxPerHour: number;
  capacityPaxPerHour: number | null;
  utilizationPct: number | null;
  status: 'OK' | 'WARNING' | 'OVERLOADED' | 'INSUFFICIENT_DATA';
  contributingFlowIds: string[];
}

export interface FlowZoneLoad {
  zoneId: string;
  code: string;
  levelId: string;
  loadPaxPerHour: number;
  capacityPax: number | null;
  utilizationPct: number | null;
  status: 'OK' | 'WARNING' | 'OVERLOADED' | 'INSUFFICIENT_DATA';
}

export interface PassengerFlowMetrics {
  flowId: string;
  distanceMeters: number;
  estimatedTravelTimeSec: number | null;
  isEstimate: boolean;
  assumptions: string[];
  isBroken: boolean;
}

export interface PassengerNetworkAnalysis {
  totalHourlyPax: number;
  avgDistanceMeters: number | null;
  avgTravelTimeSec: number | null;
  flowMetrics: Record<string, PassengerFlowMetrics>;
  segmentLoads: FlowSegmentLoad[];
  zoneLoads: FlowZoneLoad[];
  overloadedSegments: FlowSegmentLoad[];
  insufficientDataWarnings: string[];
  globalAssumptions: string[];
}

const DEFAULT_WALK_SPEED_MPS = 1.2; // Explicit documented assumption only when segment speed missing

export function analyzePassengerFlows(
  flows: PassengerFlow[],
  routes: Route[],
  nodes: CirculationNode[],
  segments: CirculationSegment[],
  zones: Zone[],
  levels: Level[],
  options: {
    warningThresholdPct?: number;
    overloadThresholdPct?: number;
    defaultWalkSpeedMps?: number;
    disabledSegmentIds?: Set<string>;
    disabledZoneIds?: Set<string>;
  } = {}
): PassengerNetworkAnalysis {
  const warnPct = options.warningThresholdPct ?? 75;
  const overPct = options.overloadThresholdPct ?? 95;
  const walkSpeed = options.defaultWalkSpeedMps ?? DEFAULT_WALK_SPEED_MPS;
  const disabledSeg = options.disabledSegmentIds ?? new Set<string>();
  const disabledZone = options.disabledZoneIds ?? new Set<string>();

  const routeById = new Map(routes.map((r) => [r.id, r]));
  const segById = new Map(segments.map((s) => [s.id, s]));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const segLoadMap = new Map<string, { load: number; flowIds: string[] }>();
  const zoneLoadMap = new Map<string, number>();
  const flowMetrics: Record<string, PassengerFlowMetrics> = {};
  const insufficientDataWarnings: string[] = [];
  const globalAssumptions: string[] = [
    `Vitesse piétonne par défaut (si absente du segment) : ${walkSpeed} m/s (estimation).`,
    `Seuils d’alerte configurés : attention ≥ ${warnPct}%, surcharge ≥ ${overPct}%.`,
  ];

  let totalHourlyPax = 0;
  let distSum = 0;
  let distCount = 0;
  let timeSum = 0;
  let timeCount = 0;

  for (const flow of flows) {
    if (!flow.visible) continue;
    const rate = flow.hourlyRate.value;
    const route = routeById.get(flow.routeId);
    const localAssumptions: string[] = [];

    if (rate === null) {
      insufficientDataWarnings.push(`Flux ${flow.code} : débit horaire manquant.`);
    } else {
      totalHourlyPax += rate;
    }

    if (!route) {
      insufficientDataWarnings.push(`Flux ${flow.code} : itinéraire introuvable (${flow.routeId}).`);
      flowMetrics[flow.id] = {
        flowId: flow.id,
        distanceMeters: 0,
        estimatedTravelTimeSec: null,
        isEstimate: true,
        assumptions: ['Itinéraire absent — calcul impossible.'],
        isBroken: true,
      };
      continue;
    }

    const geom = buildRouteGeometry(route, nodes, segments, levels);
    let travelTimeSec = 0;
    let usedFallbackSpeed = false;

    for (const sid of route.segmentIds) {
      const seg = segById.get(sid);
      if (!seg) continue;
      if (disabledSeg.has(sid)) {
        localAssumptions.push(`Segment ${seg.code} indisponible dans ce scénario.`);
      }
      if (rate !== null) {
        const cur = segLoadMap.get(sid) ?? { load: 0, flowIds: [] };
        cur.load += rate;
        cur.flowIds.push(flow.id);
        segLoadMap.set(sid, cur);
      }
      const sp = seg.speedMps?.value ?? walkSpeed;
      if (!seg.speedMps?.value) usedFallbackSpeed = true;
      travelTimeSec += seg.lengthMeters / Math.max(0.2, sp);

      // Include explicit node processing times (e.g. security/passport checkpoints)
      const toNode = nodeById.get(seg.toNodeId);
      if (toNode?.processingTimeSec?.value) {
        travelTimeSec += toNode.processingTimeSec.value;
      }
    }

    if (usedFallbackSpeed) {
      localAssumptions.push(`Temps de parcours estimé avec vitesse ${walkSpeed} m/s (donnée segment absente).`);
    }

    if (rate !== null) {
      zoneLoadMap.set(flow.originZoneId, (zoneLoadMap.get(flow.originZoneId) ?? 0) + rate);
      if (flow.destinationZoneId !== flow.originZoneId) {
        zoneLoadMap.set(flow.destinationZoneId, (zoneLoadMap.get(flow.destinationZoneId) ?? 0) + rate);
      }
    }

    if (geom.totalLengthMeters > 0) {
      distSum += geom.totalLengthMeters;
      distCount++;
    }
    if (travelTimeSec > 0) {
      timeSum += travelTimeSec;
      timeCount++;
    }

    flowMetrics[flow.id] = {
      flowId: flow.id,
      distanceMeters: geom.totalLengthMeters,
      estimatedTravelTimeSec: travelTimeSec > 0 ? Math.round(travelTimeSec) : null,
      isEstimate: true,
      assumptions: localAssumptions,
      isBroken: geom.isBroken,
    };
  }

  const segmentLoads: FlowSegmentLoad[] = segments
    .filter((s) => segLoadMap.has(s.id))
    .map((seg) => {
      const entry = segLoadMap.get(seg.id)!;
      const cap = disabledSeg.has(seg.id) ? 0 : seg.maxCapacityPerHour.value;
      if (cap === null) {
        insufficientDataWarnings.push(`Segment ${seg.code} : capacité max non définie (charge ${entry.load} pax/h).`);
        return {
          segmentId: seg.id,
          code: seg.code,
          levelId: seg.levelId,
          loadPaxPerHour: Math.round(entry.load),
          capacityPaxPerHour: null,
          utilizationPct: null,
          status: 'INSUFFICIENT_DATA' as const,
          contributingFlowIds: entry.flowIds,
        };
      }
      const util = cap > 0 ? Math.round((entry.load / cap) * 100) : entry.load > 0 ? 999 : 0;
      const status: FlowSegmentLoad['status'] = util >= overPct ? 'OVERLOADED' : util >= warnPct ? 'WARNING' : 'OK';
      return {
        segmentId: seg.id,
        code: seg.code,
        levelId: seg.levelId,
        loadPaxPerHour: Math.round(entry.load),
        capacityPaxPerHour: cap,
        utilizationPct: util,
        status,
        contributingFlowIds: entry.flowIds,
      };
    })
    .sort((a, b) => (b.utilizationPct ?? -1) - (a.utilizationPct ?? -1));

  const zoneLoads: FlowZoneLoad[] = zones
    .filter((z) => zoneLoadMap.has(z.id))
    .map((z) => {
      const load = zoneLoadMap.get(z.id) ?? 0;
      const cap = disabledZone.has(z.id) ? 0 : z.theoreticalCapacity.value;
      if (cap === null) {
        return {
          zoneId: z.id,
          code: z.code,
          levelId: z.levelId,
          loadPaxPerHour: Math.round(load),
          capacityPax: null,
          utilizationPct: null,
          status: 'INSUFFICIENT_DATA' as const,
        };
      }
      const util = cap > 0 ? Math.round((load / cap) * 100) : load > 0 ? 999 : 0;
      const status = util >= overPct ? 'OVERLOADED' : util >= warnPct ? 'WARNING' : 'OK';
      return {
        zoneId: z.id,
        code: z.code,
        levelId: z.levelId,
        loadPaxPerHour: Math.round(load),
        capacityPax: cap,
        utilizationPct: util,
        status,
      };
    });

  return {
    totalHourlyPax: Math.round(totalHourlyPax),
    avgDistanceMeters: distCount > 0 ? Number((distSum / distCount).toFixed(1)) : null,
    avgTravelTimeSec: timeCount > 0 ? Math.round(timeSum / timeCount) : null,
    flowMetrics,
    segmentLoads,
    zoneLoads,
    overloadedSegments: segmentLoads.filter((s) => s.status === 'OVERLOADED'),
    insufficientDataWarnings,
    globalAssumptions,
  };
}
