/**
 * Construction Progress Engine — Independent domain referencing zoneId only.
 * Computes BOTH simple arithmetic average and surface-weighted average,
 * progress by lot & contractor, overdue checks, executed vs remaining area.
 */
import type { ConstructionStatusDef, Lot, ProgressRecord, Zone } from '../schema/types';

export interface LotProgressRow {
  lotId: string;
  code: string;
  name: string;
  colorHex: string;
  zoneCount: number;
  totalAreaM2: number;
  executedAreaM2: number;
  remainingAreaM2: number;
  simpleAvgPct: number;
  weightedAvgPct: number;
  completedCount: number;
  delayedCount: number;
}

export interface ContractorProgressRow {
  contractor: string;
  zoneCount: number;
  totalAreaM2: number;
  weightedAvgPct: number;
  completedCount: number;
  delayedCount: number;
}

export interface ConstructionSummary {
  totalZones: number;
  trackedZones: number;
  completedZones: number;
  inProgressZones: number;
  notStartedZones: number;
  delayedZones: number;
  totalAreaM2: number;
  executedAreaM2: number;
  remainingAreaM2: number;
  simpleAveragePct: number;
  weightedAveragePct: number;
  byLot: LotProgressRow[];
  byContractor: ContractorProgressRow[];
  byStatus: Array<{ statusId: string; labelFr: string; labelEn: string; colorHex: string; count: number; areaM2: number }>;
}

const COMPLETED_STATUSES = new Set(['COMPLETED', 'ACCEPTED']);

export function isRecordOverdue(record: ProgressRecord | undefined, todayIso: string): boolean {
  if (!record || !record.plannedEnd) return false;
  if (COMPLETED_STATUSES.has(record.status) || record.percentComplete >= 100) return false;
  return record.plannedEnd < todayIso.slice(0, 10);
}

export function computeConstructionSummary(
  zones: Zone[],
  lots: Lot[],
  records: ProgressRecord[],
  statuses: ConstructionStatusDef[],
  todayIso = new Date().toISOString().slice(0, 10)
): ConstructionSummary {
  const recByZone = new Map(records.map((r) => [r.zoneId, r]));
  const lotById = new Map(lots.map((l) => [l.id, l]));

  let totalAreaM2 = 0;
  let executedAreaM2 = 0;
  let sumSimple = 0;
  let sumWeighted = 0;
  let completedZones = 0;
  let inProgressZones = 0;
  let notStartedZones = 0;
  let delayedZones = 0;

  const lotAcc = new Map<string, { count: number; area: number; exec: number; sumP: number; completed: number; delayed: number }>();
  const ctrAcc = new Map<string, { count: number; area: number; exec: number; completed: number; delayed: number }>();
  const stAcc = new Map<string, { count: number; area: number }>();

  for (const z of zones) {
    const rec = recByZone.get(z.id);
    const pct = Math.max(0, Math.min(100, rec?.percentComplete ?? 0));
    const status = rec?.status ?? 'NOT_STARTED';
    const contractor = rec?.contractor?.trim() || 'Non attribué';
    const area = Math.max(0, z.areaMeters2);
    const exec = area * (pct / 100);
    const overdue = isRecordOverdue(rec, todayIso) || status === 'SUSPENDED';

    totalAreaM2 += area;
    executedAreaM2 += exec;
    sumSimple += pct;
    sumWeighted += exec;

    if (COMPLETED_STATUSES.has(status) || pct === 100) completedZones++;
    else if (status === 'NOT_STARTED' && pct === 0) notStartedZones++;
    else inProgressZones++;
    if (overdue) delayedZones++;

    const lotId = z.lotId ?? 'lot-unassigned';
    const l = lotAcc.get(lotId) ?? { count: 0, area: 0, exec: 0, sumP: 0, completed: 0, delayed: 0 };
    l.count++; l.area += area; l.exec += exec; l.sumP += pct;
    if (COMPLETED_STATUSES.has(status) || pct === 100) l.completed++;
    if (overdue) l.delayed++;
    lotAcc.set(lotId, l);

    const c = ctrAcc.get(contractor) ?? { count: 0, area: 0, exec: 0, completed: 0, delayed: 0 };
    c.count++; c.area += area; c.exec += exec;
    if (COMPLETED_STATUSES.has(status) || pct === 100) c.completed++;
    if (overdue) c.delayed++;
    ctrAcc.set(contractor, c);

    const s = stAcc.get(status) ?? { count: 0, area: 0 };
    s.count++; s.area += area;
    stAcc.set(status, s);
  }

  const byLot: LotProgressRow[] = Array.from(lotAcc.entries())
    .map(([lotId, v]) => {
      const lot = lotById.get(lotId);
      return {
        lotId,
        code: lot?.code ?? 'LOT-00',
        name: lot?.name ?? 'Non affecté',
        colorHex: lot?.colorHex ?? '#94A3B8',
        zoneCount: v.count,
        totalAreaM2: Number(v.area.toFixed(1)),
        executedAreaM2: Number(v.exec.toFixed(1)),
        remainingAreaM2: Number(Math.max(0, v.area - v.exec).toFixed(1)),
        simpleAvgPct: v.count > 0 ? Number((v.sumP / v.count).toFixed(1)) : 0,
        weightedAvgPct: v.area > 0 ? Number(((v.exec / v.area) * 100).toFixed(1)) : 0,
        completedCount: v.completed,
        delayedCount: v.delayed,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  const byContractor: ContractorProgressRow[] = Array.from(ctrAcc.entries())
    .map(([contractor, v]) => ({
      contractor,
      zoneCount: v.count,
      totalAreaM2: Number(v.area.toFixed(1)),
      weightedAvgPct: v.area > 0 ? Number(((v.exec / v.area) * 100).toFixed(1)) : 0,
      completedCount: v.completed,
      delayedCount: v.delayed,
    }))
    .sort((a, b) => b.totalAreaM2 - a.totalAreaM2);

  const byStatus = statuses.map((def) => {
    const v = stAcc.get(def.id) ?? { count: 0, area: 0 };
    return {
      statusId: def.id,
      labelFr: def.labelFr,
      labelEn: def.labelEn,
      colorHex: def.colorHex,
      count: v.count,
      areaM2: Number(v.area.toFixed(1)),
    };
  });

  return {
    totalZones: zones.length,
    trackedZones: records.length,
    completedZones,
    inProgressZones,
    notStartedZones,
    delayedZones,
    totalAreaM2: Number(totalAreaM2.toFixed(1)),
    executedAreaM2: Number(executedAreaM2.toFixed(1)),
    remainingAreaM2: Number(Math.max(0, totalAreaM2 - executedAreaM2).toFixed(1)),
    simpleAveragePct: zones.length > 0 ? Number((sumSimple / zones.length).toFixed(1)) : 0,
    weightedAveragePct: totalAreaM2 > 0 ? Number(((executedAreaM2 / totalAreaM2) * 100).toFixed(1)) : 0,
    byLot,
    byContractor,
    byStatus,
  };
}
