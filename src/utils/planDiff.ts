import type { PlanDiffSummary, PlanDocument, ZoneDiffEntry } from '../types/cad';

function weightedProgressOf(plan: PlanDocument): number {
  const totalArea = plan.zones.reduce((s, z) => s + (Number.isFinite(z.area) ? z.area : 0), 0);
  if (totalArea > 0) {
    return plan.zones.reduce((s, z) => s + (z.area || 0) * (z.metadata.progress || 0), 0) / totalArea;
  }
  if (plan.zones.length === 0) return 0;
  return plan.zones.reduce((s, z) => s + (z.metadata.progress || 0), 0) / plan.zones.length;
}

export function diffPlans(before: PlanDocument, after: PlanDocument): PlanDiffSummary {
  const beforeMap = new Map(before.zones.map((z) => [z.uuid, z]));
  const afterMap = new Map(after.zones.map((z) => [z.uuid, z]));

  const entries: ZoneDiffEntry[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;

  for (const [uuid, az] of afterMap) {
    const bz = beforeMap.get(uuid);
    if (!bz) {
      addedCount++;
      entries.push({
        uuid,
        handle: az.handle,
        code: az.code,
        name: az.name,
        changeType: 'added',
        areaAfter: az.area,
        progressAfter: az.metadata.progress,
        statusAfter: az.metadata.status,
        lotAfter: az.metadata.lot,
      });
      continue;
    }

    const areaChanged = Math.abs((bz.area || 0) - (az.area || 0)) > 0.01;
    const progressChanged = bz.metadata.progress !== az.metadata.progress;
    const statusChanged = bz.metadata.status !== az.metadata.status;
    const lotChanged = bz.metadata.lot !== az.metadata.lot;

    if (areaChanged || progressChanged || statusChanged || lotChanged) {
      modifiedCount++;
      entries.push({
        uuid,
        handle: az.handle,
        code: az.code,
        name: az.name,
        changeType: 'modified',
        areaBefore: bz.area,
        areaAfter: az.area,
        progressBefore: bz.metadata.progress,
        progressAfter: az.metadata.progress,
        statusBefore: bz.metadata.status,
        statusAfter: az.metadata.status,
        lotBefore: bz.metadata.lot,
        lotAfter: az.metadata.lot,
      });
    } else {
      unchangedCount++;
    }
  }

  for (const [uuid, bz] of beforeMap) {
    if (!afterMap.has(uuid)) {
      removedCount++;
      entries.push({
        uuid,
        handle: bz.handle,
        code: bz.code,
        name: bz.name,
        changeType: 'removed',
        areaBefore: bz.area,
        progressBefore: bz.metadata.progress,
        statusBefore: bz.metadata.status,
        lotBefore: bz.metadata.lot,
      });
    }
  }

  const areaBefore = before.zones.reduce((s, z) => s + (z.area || 0), 0);
  const areaAfter = after.zones.reduce((s, z) => s + (z.area || 0), 0);

  return {
    addedCount,
    removedCount,
    modifiedCount,
    unchangedCount,
    totalAreaDelta: Number((areaAfter - areaBefore).toFixed(2)),
    weightedProgressDelta: Number((weightedProgressOf(after) - weightedProgressOf(before)).toFixed(1)),
    entries,
  };
}
