import type { LotEntity, ValidationStatus, ZoneEntity, ZoneStatus } from '../types/cad';

export interface GroupKpi {
  key: string;
  id?: string;
  count: number;
  totalArea: number;
  weightedProgress: number;
  simpleProgress: number;
  completedArea: number;
  completedCount: number;
}

export interface PlanKpis {
  totalZones: number;
  totalArea: number;
  totalPerimeter: number;
  weightedProgress: number;
  simpleProgress: number;
  completedArea: number;
  remainingArea: number;
  statusCounts: Record<ZoneStatus, number>;
  statusAreas: Record<ZoneStatus, number>;
  validationCounts: Record<ValidationStatus, number>;
  anomalyZoneCount: number;
  byCategory: GroupKpi[];
  byLot: GroupKpi[];
  byContractor: GroupKpi[];
}

export function calculatePlanKpis(
  zones: ZoneEntity[],
  lots: LotEntity[] = []
): PlanKpis {
  const statusCounts: Record<ZoneStatus, number> = {
    NOT_STARTED: 0,
    PREPARATION: 0,
    IN_PROGRESS: 0,
    ON_HOLD: 0,
    DELAYED: 0,
    TO_INSPECT: 0,
    UNDER_REVIEW: 0,
    COMPLETED: 0,
    HANDED_OVER: 0,
  };
  const statusAreas: Record<ZoneStatus, number> = {
    NOT_STARTED: 0,
    PREPARATION: 0,
    IN_PROGRESS: 0,
    ON_HOLD: 0,
    DELAYED: 0,
    TO_INSPECT: 0,
    UNDER_REVIEW: 0,
    COMPLETED: 0,
    HANDED_OVER: 0,
  };
  const validationCounts: Record<ValidationStatus, number> = {
    VALIDATED: 0,
    TO_VERIFY: 0,
    ANOMALY: 0,
  };

  let totalArea = 0;
  let totalPerimeter = 0;
  let weightedSum = 0;
  let simpleSum = 0;
  let completedArea = 0;
  let anomalyZoneCount = 0;

  const lotMap = new Map(lots.map((l) => [l.id, l]));

  type Bucket = {
    id?: string;
    count: number;
    area: number;
    wSum: number;
    sSum: number;
    doneArea: number;
    done: number;
  };
  const catMap = new Map<string, Bucket>();
  const lotBucketMap = new Map<string, Bucket>();
  const conMap = new Map<string, Bucket>();

  const addToGroup = (map: Map<string, Bucket>, key: string, z: ZoneEntity, id?: string) => {
    const cur = map.get(key) ?? {
      id,
      count: 0,
      area: 0,
      wSum: 0,
      sSum: 0,
      doneArea: 0,
      done: 0,
    };
    cur.count += 1;
    cur.area += z.area;
    cur.wSum += z.area * z.metadata.progress;
    cur.sSum += z.metadata.progress;
    cur.doneArea += z.area * (z.metadata.progress / 100);
    if (z.metadata.status === 'COMPLETED' || z.metadata.status === 'HANDED_OVER') {
      cur.done += 1;
    }
    map.set(key, cur);
  };

  for (const z of zones) {
    totalArea += z.area;
    totalPerimeter += z.perimeter;
    weightedSum += z.area * z.metadata.progress;
    simpleSum += z.metadata.progress;
    completedArea += z.area * (z.metadata.progress / 100);

    const st = z.metadata.status;
    statusCounts[st] = (statusCounts[st] ?? 0) + 1;
    statusAreas[st] = (statusAreas[st] ?? 0) + z.area;

    const val = z.validationStatus ?? 'TO_VERIFY';
    validationCounts[val] = (validationCounts[val] ?? 0) + 1;
    if ((z.anomalies?.filter((a) => !a.resolved).length ?? 0) > 0) {
      anomalyZoneCount += 1;
    }

    addToGroup(catMap, z.metadata.category || z.layer, z);

    const lotObj = z.metadata.lotId ? lotMap.get(z.metadata.lotId) : undefined;
    const lotLabel = lotObj ? `${lotObj.code} · ${lotObj.name}` : z.metadata.lot || 'Unassigned';
    addToGroup(lotBucketMap, lotLabel, z, z.metadata.lotId);

    addToGroup(conMap, z.metadata.contractor || 'Unassigned', z);
  }

  const toList = (map: Map<string, Bucket>): GroupKpi[] =>
    Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        id: v.id,
        count: v.count,
        totalArea: Number(v.area.toFixed(2)),
        weightedProgress: v.area > 0 ? Number((v.wSum / v.area).toFixed(1)) : 0,
        simpleProgress: v.count > 0 ? Number((v.sSum / v.count).toFixed(1)) : 0,
        completedArea: Number(v.doneArea.toFixed(2)),
        completedCount: v.done,
      }))
      .sort((a, b) => b.totalArea - a.totalArea);

  const simpleProgress =
    zones.length > 0 ? Number((simpleSum / zones.length).toFixed(1)) : 0;

  const weightedProgress =
    totalArea > 0 ? Number((weightedSum / totalArea).toFixed(1)) : simpleProgress;

  const safeCompletedArea = Number(completedArea.toFixed(2));
  const remainingArea = Number(Math.max(0, totalArea - completedArea).toFixed(2));

  return {
    totalZones: zones.length,
    totalArea: Number(totalArea.toFixed(2)),
    totalPerimeter: Number(totalPerimeter.toFixed(2)),
    weightedProgress,
    simpleProgress,
    completedArea: safeCompletedArea,
    remainingArea,
    statusCounts,
    statusAreas,
    validationCounts,
    anomalyZoneCount,
    byCategory: toList(catMap),
    byLot: toList(lotBucketMap),
    byContractor: toList(conMap),
  };
}
