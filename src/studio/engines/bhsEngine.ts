/**
 * BHS Engine — Dedicated Baggage Handling System topology, connectivity,
 * throughput/capacity balance, bottlenecks, isolated equipment & reroute detection.
 *
 * Strictly NO fabricated manufacturer capacities — flags missing values explicitly.
 */
import type { BaggageFlow, Equipment } from '../schema/types';

export interface BhsEquipmentLoad {
  equipmentId: string;
  code: string;
  name: string;
  type: Equipment['type'];
  levelId: string;
  status: Equipment['status'];
  loadBagsPerHour: number;
  capacityBagsPerHour: number | null;
  utilizationPct: number | null;
  health: 'OK' | 'WARNING' | 'SATURATED' | 'BLOCKED' | 'INSUFFICIENT_DATA';
  contributingFlowIds: string[];
}

export interface BhsAnomaly {
  id: string;
  code: 'BHS_ISOLATED' | 'BHS_CAPACITY_EXCEEDED' | 'BHS_MISSING_CAPACITY' | 'BHS_BLOCKED_IN_FLOW' | 'BHS_BROKEN_LINK';
  severity: 'info' | 'warning' | 'critical';
  equipmentId?: string;
  flowId?: string;
  messageFr: string;
  messageEn: string;
}

export interface BhsAnalysisResult {
  totalHourlyBags: number;
  equipmentLoads: BhsEquipmentLoad[];
  saturatedEquipment: BhsEquipmentLoad[];
  isolatedEquipmentIds: string[];
  anomalies: BhsAnomaly[];
  activeChainByFlowId: Record<string, { chainIds: string[]; usedAlternative: boolean; blocked: boolean }>;
}

export function analyzeBhsSystem(
  equipment: Equipment[],
  baggageFlows: BaggageFlow[],
  options: {
    disabledEquipmentIds?: Set<string>;
    warningPct?: number;
    overloadPct?: number;
  } = {}
): BhsAnalysisResult {
  const disabled = options.disabledEquipmentIds ?? new Set<string>();
  const warnPct = options.warningPct ?? 80;
  const overPct = options.overloadPct ?? 95;

  const eqById = new Map(equipment.map((e) => [e.id, e]));
  const anomalies: BhsAnomaly[] = [];
  const loadMap = new Map<string, { load: number; flowIds: string[] }>();
  const activeChainByFlowId: BhsAnalysisResult['activeChainByFlowId'] = {};

  // Degree count for isolation check
  const connectedSet = new Set<string>();
  for (const eq of equipment) {
    if (eq.connectedToEquipmentIds.length > 0) connectedSet.add(eq.id);
    for (const targetId of eq.connectedToEquipmentIds) {
      if (eqById.has(targetId)) {
        connectedSet.add(targetId);
      } else {
        anomalies.push({
          id: `bhs-broken-${eq.id}-${targetId}`,
          code: 'BHS_BROKEN_LINK',
          severity: 'warning',
          equipmentId: eq.id,
          messageFr: `Liaison BHS rompue depuis ${eq.code} vers équipement introuvable (${targetId}).`,
          messageEn: `Broken BHS link from ${eq.code} to missing equipment (${targetId}).`,
        });
      }
    }
  }

  const isolatedEquipmentIds = equipment
    .filter((e) => !connectedSet.has(e.id))
    .map((e) => e.id);

  for (const isoId of isolatedEquipmentIds) {
    const eq = eqById.get(isoId)!;
    anomalies.push({
      id: `bhs-iso-${isoId}`,
      code: 'BHS_ISOLATED',
      severity: 'warning',
      equipmentId: isoId,
      messageFr: `Équipement BHS isolé (aucune connexion entrante/sortante) : ${eq.code} (${eq.name}).`,
      messageEn: `Isolated BHS equipment (no upstream/downstream connection): ${eq.code} (${eq.name}).`,
    });
  }

  let totalHourlyBags = 0;

  for (const flow of baggageFlows) {
    if (!flow.visible) continue;
    const rate = flow.hourlyBags.value ?? 0;
    totalHourlyBags += rate;

    const primaryBlocked = flow.equipmentChainIds.some((id) => {
      const e = eqById.get(id);
      return !e || e.status === 'OUT_OF_SERVICE' || disabled.has(id);
    });

    let chosenChain = flow.equipmentChainIds;
    let usedAlternative = false;
    let blocked = primaryBlocked;

    if (primaryBlocked && flow.alternativeEquipmentChainIds && flow.alternativeEquipmentChainIds.length > 0) {
      const altBlocked = flow.alternativeEquipmentChainIds.some((id) => {
        const e = eqById.get(id);
        return !e || e.status === 'OUT_OF_SERVICE' || disabled.has(id);
      });
      chosenChain = flow.alternativeEquipmentChainIds;
      usedAlternative = true;
      blocked = altBlocked;
    }

    activeChainByFlowId[flow.id] = { chainIds: chosenChain, usedAlternative, blocked };

    if (blocked) {
      anomalies.push({
        id: `bhs-blk-${flow.id}`,
        code: 'BHS_BLOCKED_IN_FLOW',
        severity: 'critical',
        flowId: flow.id,
        messageFr: `Circuit bagages ${flow.code} bloqué : un équipement est hors service (aucune déviation opérationnelle disponible).`,
        messageEn: `Baggage flow ${flow.code} blocked: equipment out of service with no healthy reroute.`,
      });
    }

    for (const id of chosenChain) {
      const cur = loadMap.get(id) ?? { load: 0, flowIds: [] };
      cur.load += rate;
      cur.flowIds.push(flow.id);
      loadMap.set(id, cur);
    }
  }

  const equipmentLoads: BhsEquipmentLoad[] = equipment.map((eq) => {
    const entry = loadMap.get(eq.id) ?? { load: 0, flowIds: [] };
    const isOut = eq.status === 'OUT_OF_SERVICE' || disabled.has(eq.id);
    const cap = eq.capacityBagsPerHour.value;

    if (isOut) {
      return {
        equipmentId: eq.id,
        code: eq.code,
        name: eq.name,
        type: eq.type,
        levelId: eq.levelId,
        status: 'OUT_OF_SERVICE',
        loadBagsPerHour: Math.round(entry.load),
        capacityBagsPerHour: cap,
        utilizationPct: entry.load > 0 ? 999 : 0,
        health: 'BLOCKED',
        contributingFlowIds: entry.flowIds,
      };
    }

    if (cap === null) {
      if (entry.load > 0) {
        anomalies.push({
          id: `bhs-nocap-${eq.id}`,
          code: 'BHS_MISSING_CAPACITY',
          severity: 'info',
          equipmentId: eq.id,
          messageFr: `${eq.code} : capacité non renseignée (charge actuelle ${entry.load} bags/h).`,
          messageEn: `${eq.code}: capacity not provided (current load ${entry.load} bags/h).`,
        });
      }
      return {
        equipmentId: eq.id,
        code: eq.code,
        name: eq.name,
        type: eq.type,
        levelId: eq.levelId,
        status: eq.status,
        loadBagsPerHour: Math.round(entry.load),
        capacityBagsPerHour: null,
        utilizationPct: null,
        health: 'INSUFFICIENT_DATA',
        contributingFlowIds: entry.flowIds,
      };
    }

    const util = cap > 0 ? Math.round((entry.load / cap) * 100) : 0;
    const health = util >= overPct ? 'SATURATED' : util >= warnPct ? 'WARNING' : 'OK';

    if (health === 'SATURATED') {
      anomalies.push({
        id: `bhs-sat-${eq.id}`,
        code: 'BHS_CAPACITY_EXCEEDED',
        severity: 'critical',
        equipmentId: eq.id,
        messageFr: `Surcharge BHS sur ${eq.code} : ${Math.round(entry.load)} bags/h vs capacité ${cap} bags/h (${util}%).`,
        messageEn: `BHS saturation at ${eq.code}: ${Math.round(entry.load)} bags/h vs ${cap} bags/h capacity (${util}%).`,
      });
    }

    return {
      equipmentId: eq.id,
      code: eq.code,
      name: eq.name,
      type: eq.type,
      levelId: eq.levelId,
      status: eq.status,
      loadBagsPerHour: Math.round(entry.load),
      capacityBagsPerHour: cap,
      utilizationPct: util,
      health,
      contributingFlowIds: entry.flowIds,
    };
  });

  return {
    totalHourlyBags: Math.round(totalHourlyBags),
    equipmentLoads,
    saturatedEquipment: equipmentLoads.filter((e) => e.health === 'SATURATED' || e.health === 'BLOCKED'),
    isolatedEquipmentIds,
    anomalies,
    activeChainByFlowId,
  };
}
