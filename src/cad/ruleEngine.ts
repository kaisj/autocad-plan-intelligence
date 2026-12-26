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

const MAX_REGEX_LENGTH = 120;
const MAX_REGEX_INPUT_LENGTH = 256;

export function validateSafeRegex(pattern: string): { ok: boolean; reason?: string } {
  if (typeof pattern !== 'string') {
    return { ok: false, reason: 'Regex pattern must be a string.' };
  }
  const p = pattern.trim();
  if (!p) {
    return { ok: false, reason: 'Regex pattern cannot be empty.' };
  }
  if (p.length > MAX_REGEX_LENGTH) {
    return { ok: false, reason: `Regex pattern exceeds ${MAX_REGEX_LENGTH} characters.` };
  }
  // Reject backreferences which can trigger exponential backtracking
  if (/\\[1-9]/.test(p)) {
    return { ok: false, reason: 'Backreferences are not allowed in classification regexes.' };
  }
  // Reject nested quantifiers such as (a+)+, (a*)*, (a+){2,}, (a|aa)+
  if (/\([^()]*[+*][^()]*\)[+*{]/.test(p)) {
    return { ok: false, reason: 'Nested quantifiers are not allowed (backtracking risk).' };
  }
  if (/\([^()]*\|[^()]*\)[+*{]/.test(p)) {
    return { ok: false, reason: 'Quantified alternation groups are not allowed (backtracking risk).' };
  }
  if (/\.\*.*\.\*/.test(p) && /[+*]/.test(p.slice(p.indexOf('.*') + 2))) {
    return { ok: false, reason: 'Multiple greedy wildcards are not allowed.' };
  }
  // Reject consecutive quantifiers such as ++, *+, {2,}{2,}
  if (/[+*?]\s*[+*{]/.test(p.replace(/\+\?|\*\?|\?\?|\}\?/g, ''))) {
    return { ok: false, reason: 'Adjacent quantifiers are not allowed.' };
  }
  try {
    // eslint-disable-next-line no-new
    new RegExp(p, 'i');
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: (err as Error).message || 'Invalid regex syntax.' };
  }
}

export function doesZoneMatchRule(zone: ZoneEntity, rule: ClassificationRule): boolean {
  if (!rule.enabled || typeof rule.pattern !== 'string' || !rule.pattern.trim()) return false;
  const p = rule.pattern.trim();
  const pLower = p.toLowerCase();

  switch (rule.matchType) {
    case 'layerPrefix':
      return zone.layer.toLowerCase().startsWith(pLower);
    case 'layerExact':
      return zone.layer.toLowerCase() === pLower;
    case 'codeRegex': {
      if (!validateSafeRegex(p).ok) return false;
      try {
        const re = new RegExp(p, 'i');
        const codeSample = String(zone.code ?? '').slice(0, MAX_REGEX_INPUT_LENGTH);
        const nameSample = String(zone.name ?? '').slice(0, MAX_REGEX_INPUT_LENGTH);
        return re.test(codeSample) || re.test(nameSample);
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
