import type { ClassificationRule, LotEntity, ZoneEntity } from '../types/cad';

export interface RulePreviewMatch {
  zoneUuid: string;
  zoneCode: string;
  handle: string;
  currentLotName: string;
  ruleId: string;
  ruleName: string;
  targetLotId: string;
  targetLotName: string;
  targetCategory?: string;
  proposedCode?: string;
  alreadyClassified: boolean;
}

export function doesZoneMatchRule(zone: ZoneEntity, rule: ClassificationRule): boolean {
  if (!rule.enabled || !rule.pattern.trim()) return false;
  const p = rule.pattern.trim();
  const pLower = p.toLowerCase();

  switch (rule.matchType) {
    case 'layerPrefix':
      return zone.layer.toLowerCase().startsWith(pLower);
    case 'layerExact':
      return zone.layer.toLowerCase() === pLower;
    case 'codeRegex': {
      try {
        const re = new RegExp(p, 'i');
        return re.test(zone.code) || re.test(zone.name);
      } catch {
        return false;
      }
    }
    case 'containedText': {
      const haystack = [
        zone.code,
        zone.name,
        ...(zone.textCandidates ?? []),
        zone.metadata.observations,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(pLower);
    }
    case 'entityType':
      return zone.entityType.toLowerCase() === pLower;
    case 'aciColor':
      return String(zone.aciColor) === p;
    default:
      return false;
  }
}

export function previewClassificationRules(
  zones: ZoneEntity[],
  rules: ClassificationRule[],
  lots: LotEntity[]
): RulePreviewMatch[] {
  const lotMap = new Map(lots.map((l) => [l.id, l]));
  const sortedRules = [...rules].filter((r) => r.enabled).sort((a, b) => a.priority - b.priority);
  const matches: RulePreviewMatch[] = [];

  for (const z of zones) {
    for (const rule of sortedRules) {
      if (doesZoneMatchRule(z, rule)) {
        const targetLot = lotMap.get(rule.targetLotId);
        if (!targetLot) break;
        const proposedCode =
          rule.codePrefix && !z.code.startsWith(rule.codePrefix)
            ? `${rule.codePrefix}${z.code}`
            : undefined;
        matches.push({
          zoneUuid: z.uuid,
          zoneCode: z.code,
          handle: z.handle,
          currentLotName: z.metadata.lot || 'Unassigned',
          ruleId: rule.id,
          ruleName: rule.name,
          targetLotId: targetLot.id,
          targetLotName: targetLot.name,
          targetCategory: rule.targetCategory,
          proposedCode,
          alreadyClassified: Boolean(z.metadata.lotId && z.metadata.lotId !== 'lot-unassigned'),
        });
        break;
      }
    }
  }

  return matches;
}
