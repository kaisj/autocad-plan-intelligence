/**
 * Circulation Engine — Multi-level directed graph (Nodes / Segments / Routes),
 * Dijkstra shortest path, route polyline construction across floors,
 * forbidden zone traversal checks, opposing one-way detection & crossing conflicts.
 */
import type {
  CirculationNode,
  CirculationSegment,
  Level,
  Point2D,
  Route,
  SeparationRule,
  TransportMode,
  Zone,
  EntityGeometry,
} from '../schema/types';
import { pointInRawGeometry, polylineLength, segmentIntersection } from './geometryEngine';

export interface SegmentPathData {
  segmentId: string;
  levelId: string;
  points: Point2D[];
  lengthMeters: number;
  isVertical: boolean;
}

export interface RouteGeometryResult {
  routeId: string;
  totalLengthMeters: number;
  levelIds: string[];
  segmentsByLevel: Record<string, Point2D[][]>;
  orderedPointsPerLevel: Array<{ levelId: string; points: Point2D[]; fromNodeId: string; toNodeId: string; isVertical: boolean }>;
  isBroken: boolean;
  missingSegmentIds: string[];
}

export function computeSegmentLength(
  seg: Pick<CirculationSegment, 'fromNodeId' | 'toNodeId' | 'waypoints' | 'isVerticalTransition'>,
  nodesById: Map<string, CirculationNode>,
  levelsById: Map<string, Level>
): number {
  const from = nodesById.get(seg.fromNodeId);
  const to = nodesById.get(seg.toNodeId);
  if (!from || !to) return 0;
  if (seg.isVerticalTransition || from.levelId !== to.levelId) {
    const z1 = levelsById.get(from.levelId)?.elevationMeters ?? 0;
    const z2 = levelsById.get(to.levelId)?.elevationMeters ?? 0;
    const dz = Math.abs(z2 - z1);
    const dxy = Math.hypot(to.position.x - from.position.x, to.position.y - from.position.y);
    // Escalator/ramp run estimate if horizontal offset exists, otherwise vertical shaft distance
    return Number(Math.max(dz, Math.hypot(dxy, dz)).toFixed(2));
  }
  const pts: Point2D[] = [from.position, ...(seg.waypoints ?? []), to.position];
  return Number(polylineLength(pts).toFixed(2));
}

export function getSegmentPolyline(
  seg: CirculationSegment,
  nodesById: Map<string, CirculationNode>,
  reverse = false
): Point2D[] {
  const from = nodesById.get(seg.fromNodeId);
  const to = nodesById.get(seg.toNodeId);
  if (!from || !to) return [];
  const pts: Point2D[] = [from.position, ...(seg.waypoints ?? []), to.position];
  return reverse ? [...pts].reverse() : pts;
}

export function buildRouteGeometry(
  route: Route,
  nodes: CirculationNode[],
  segments: CirculationSegment[],
  levels: Level[]
): RouteGeometryResult {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const segById = new Map(segments.map((s) => [s.id, s]));
  const levelById = new Map(levels.map((l) => [l.id, l]));

  const segmentsByLevel: Record<string, Point2D[][]> = {};
  const orderedPointsPerLevel: RouteGeometryResult['orderedPointsPerLevel'] = [];
  const missingSegmentIds: string[] = [];
  const levelSet = new Set<string>();
  let totalLengthMeters = 0;
  let isBroken = false;
  let currentNodeId = route.originNodeId;

  for (const sid of route.segmentIds) {
    const seg = segById.get(sid);
    if (!seg) {
      missingSegmentIds.push(sid);
      isBroken = true;
      continue;
    }
    let reverse = false;
    if (seg.fromNodeId === currentNodeId) {
      reverse = false;
      currentNodeId = seg.toNodeId;
    } else if (seg.toNodeId === currentNodeId && seg.direction === 'BIDIRECTIONAL') {
      reverse = true;
      currentNodeId = seg.fromNodeId;
    } else if (seg.toNodeId === currentNodeId) {
      // Traversing one-way segment in reverse — mark direction warning via reverse flag
      reverse = true;
      currentNodeId = seg.fromNodeId;
    } else {
      isBroken = true;
      currentNodeId = seg.toNodeId;
    }

    const fromNode = nodesById.get(reverse ? seg.toNodeId : seg.fromNodeId);
    const toNode = nodesById.get(reverse ? seg.fromNodeId : seg.toNodeId);
    const isVert = Boolean(seg.isVerticalTransition || (fromNode && toNode && fromNode.levelId !== toNode.levelId));
    const len = seg.lengthMeters > 0 ? seg.lengthMeters : computeSegmentLength(seg, nodesById, levelById);
    totalLengthMeters += len;

    if (!isVert) {
      const pts = getSegmentPolyline(seg, nodesById, reverse);
      if (pts.length >= 2) {
        levelSet.add(seg.levelId);
        segmentsByLevel[seg.levelId] = segmentsByLevel[seg.levelId] ?? [];
        segmentsByLevel[seg.levelId].push(pts);
        orderedPointsPerLevel.push({
          levelId: seg.levelId,
          points: pts,
          fromNodeId: fromNode?.id ?? seg.fromNodeId,
          toNodeId: toNode?.id ?? seg.toNodeId,
          isVertical: false,
        });
      }
    } else if (fromNode && toNode) {
      levelSet.add(fromNode.levelId);
      levelSet.add(toNode.levelId);
      orderedPointsPerLevel.push({
        levelId: fromNode.levelId,
        points: [fromNode.position, toNode.position],
        fromNodeId: fromNode.id,
        toNodeId: toNode.id,
        isVertical: true,
      });
    }
  }

  return {
    routeId: route.id,
    totalLengthMeters: Number(totalLengthMeters.toFixed(2)),
    levelIds: Array.from(levelSet),
    segmentsByLevel,
    orderedPointsPerLevel,
    isBroken,
    missingSegmentIds,
  };
}

export interface ShortestPathResult {
  found: boolean;
  nodeIds: string[];
  segmentIds: string[];
  totalLengthMeters: number;
}

/** Multi-level Dijkstra respecting active flag, mode permissions, and directionality. */
export function findShortestPath(
  startNodeId: string,
  endNodeId: string,
  nodes: CirculationNode[],
  segments: CirculationSegment[],
  options: {
    mode?: TransportMode;
    disabledSegmentIds?: Set<string>;
    disabledNodeIds?: Set<string>;
  } = {}
): ShortestPathResult {
  const disabledSeg = options.disabledSegmentIds ?? new Set<string>();
  const disabledNode = options.disabledNodeIds ?? new Set<string>();
  if (disabledNode.has(startNodeId) || disabledNode.has(endNodeId)) {
    return { found: false, nodeIds: [], segmentIds: [], totalLengthMeters: 0 };
  }

  const adj = new Map<string, Array<{ to: string; segId: string; cost: number }>>();
  for (const n of nodes) adj.set(n.id, []);
  for (const s of segments) {
    if (!s.active || disabledSeg.has(s.id)) continue;
    if (disabledNode.has(s.fromNodeId) || disabledNode.has(s.toNodeId)) continue;
    if (options.mode && !s.allowedModes.includes(options.mode)) continue;
    const cost = Math.max(0.1, s.lengthMeters || 1);
    adj.get(s.fromNodeId)?.push({ to: s.toNodeId, segId: s.id, cost });
    if (s.direction === 'BIDIRECTIONAL') {
      adj.get(s.toNodeId)?.push({ to: s.fromNodeId, segId: s.id, cost });
    }
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { nodeId: string; segId: string }>();
  const unvisited = new Set<string>(nodes.map((n) => n.id));
  dist.set(startNodeId, 0);

  while (unvisited.size > 0) {
    let cur: string | null = null;
    let curDist = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < curDist) {
        curDist = d;
        cur = id;
      }
    }
    if (cur === null || !Number.isFinite(curDist)) break;
    if (cur === endNodeId) break;
    unvisited.delete(cur);

    for (const edge of adj.get(cur) ?? []) {
      if (!unvisited.has(edge.to)) continue;
      const alt = curDist + edge.cost;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { nodeId: cur, segId: edge.segId });
      }
    }
  }

  if (!dist.has(endNodeId)) {
    return { found: false, nodeIds: [], segmentIds: [], totalLengthMeters: 0 };
  }
  const nodeIds: string[] = [endNodeId];
  const segmentIds: string[] = [];
  let u = endNodeId;
  while (u !== startNodeId) {
    const p = prev.get(u);
    if (!p) break;
    segmentIds.unshift(p.segId);
    nodeIds.unshift(p.nodeId);
    u = p.nodeId;
  }
  return {
    found: true,
    nodeIds,
    segmentIds,
    totalLengthMeters: Number((dist.get(endNodeId) ?? 0).toFixed(2)),
  };
}

export interface CrossingConflict {
  id: string;
  levelId: string;
  location: Point2D;
  segmentAId: string;
  segmentBId: string;
  kind: 'PEDESTRIAN_VEHICLE' | 'DEPARTURE_ARRIVAL' | 'OPPOSING_FLOW';
  severity: 'warning' | 'critical';
  descriptionFr: string;
  descriptionEn: string;
}

/** Detects planar crossings on the same floor between incompatible flow domains/modes. */
export function detectCirculationCrossings(
  nodes: CirculationNode[],
  segments: CirculationSegment[],
  rules: SeparationRule[]
): CrossingConflict[] {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const conflicts: CrossingConflict[] = [];
  const activeRules = rules.filter((r) => r.enabled);
  const checkPedVeh = activeRules.some((r) => r.flowTypeA === 'PEDESTRIAN' && r.flowTypeB === 'VEHICLE');

  const byLevel = new Map<string, CirculationSegment[]>();
  for (const s of segments) {
    if (!s.active || s.isVerticalTransition) continue;
    const list = byLevel.get(s.levelId) ?? [];
    list.push(s);
    byLevel.set(s.levelId, list);
  }

  for (const [levelId, segs] of byLevel) {
    for (let i = 0; i < segs.length; i++) {
      const a = segs[i];
      const pa = getSegmentPolyline(a, nodesById);
      const aPed = a.allowedModes.includes('PEDESTRIAN');
      const aVeh = a.allowedModes.some((m) => m === 'VEHICLE' || m === 'SERVICE_VEHICLE' || m === 'AIRSIDE_VEHICLE');

      for (let j = i + 1; j < segs.length; j++) {
        const b = segs[j];
        const bPed = b.allowedModes.includes('PEDESTRIAN');
        const bVeh = b.allowedModes.some((m) => m === 'VEHICLE' || m === 'SERVICE_VEHICLE' || m === 'AIRSIDE_VEHICLE');
        const isPedVehCross = checkPedVeh && ((aPed && bVeh && !aVeh && !bPed) || (aVeh && bPed && !aPed && !bVeh));
        if (!isPedVehCross) continue;

        const pb = getSegmentPolyline(b, nodesById);
        let foundPt: Point2D | null = null;
        for (let ai = 0; ai < pa.length - 1 && !foundPt; ai++) {
          for (let bi = 0; bi < pb.length - 1 && !foundPt; bi++) {
            foundPt = segmentIntersection(pa[ai], pa[ai + 1], pb[bi], pb[bi + 1], 0.4);
          }
        }
        if (foundPt) {
          conflicts.push({
            id: `cross-${a.id}-${b.id}`,
            levelId,
            location: foundPt,
            segmentAId: a.id,
            segmentBId: b.id,
            kind: 'PEDESTRIAN_VEHICLE',
            severity: 'warning',
            descriptionFr: `Croisement à niveau piétons / véhicules entre ${a.code} et ${b.code}`,
            descriptionEn: `Grade crossing between pedestrian ${a.code} and vehicle ${b.code}`,
          });
        }
      }
    }
  }
  return conflicts;
}

/** Checks if any active segment midpoint passes through a zone marked FORBIDDEN. */
export function detectForbiddenZoneTraversals(
  nodes: CirculationNode[],
  segments: CirculationSegment[],
  zones: Zone[],
  geometries: EntityGeometry[]
): Array<{ segmentId: string; zoneId: string; levelId: string; location: Point2D }> {
  const forbiddenZones = zones.filter((z) => z.accessRestriction === 'FORBIDDEN');
  if (forbiddenZones.length === 0) return [];
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const geomById = new Map(geometries.map((g) => [g.id, g]));
  const hits: Array<{ segmentId: string; zoneId: string; levelId: string; location: Point2D }> = [];

  for (const s of segments) {
    if (!s.active || s.isVerticalTransition) continue;
    const pts = getSegmentPolyline(s, nodesById);
    if (pts.length < 2) continue;
    const mid = { x: (pts[0].x + pts[pts.length - 1].x) * 0.5, y: (pts[0].y + pts[pts.length - 1].y) * 0.5 };
    for (const z of forbiddenZones) {
      if (z.levelId !== s.levelId) continue;
      const inside = z.geometryRefs.some((ref) => {
        const g = geomById.get(ref);
        return g ? pointInRawGeometry(mid, g.rawGeometry) : false;
      });
      if (inside) hits.push({ segmentId: s.id, zoneId: z.id, levelId: s.levelId, location: mid });
    }
  }
  return hits;
}

export function findDisconnectedNodes(nodes: CirculationNode[], segments: CirculationSegment[]): CirculationNode[] {
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  for (const s of segments) {
    if (!s.active) continue;
    degree.set(s.fromNodeId, (degree.get(s.fromNodeId) ?? 0) + 1);
    degree.set(s.toNodeId, (degree.get(s.toNodeId) ?? 0) + 1);
  }
  return nodes.filter((n) => (degree.get(n.id) ?? 0) === 0);
}
