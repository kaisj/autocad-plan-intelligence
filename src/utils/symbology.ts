import type { AppLanguage } from '../i18n/translations';
import { getStatusLabel } from '../i18n/translations';
import type {
  LotEntity,
  PlanDocument,
  StatusConfig,
  SymbologyMode,
  VisualPreferences,
  ZoneEntity,
} from '../types/cad';

export interface LegendEntry {
  key: string;
  label: string;
  colorHex: string;
  count: number;
  totalArea: number;
  sharePct: number;
}

const PALETTE = [
  '#0284C7',
  '#16A34A',
  '#D97706',
  '#7C3AED',
  '#0D9488',
  '#E11D48',
  '#2563EB',
  '#CA8A04',
  '#059669',
  '#9333EA',
  '#EA580C',
  '#4F46E5',
];

function stableHashColor(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

export function getStatusConfig(
  statusId: string,
  statuses: StatusConfig[]
): StatusConfig {
  return (
    statuses.find((s) => s.id === statusId) ?? {
      id: statusId,
      label: statusId,
      labelFr: statusId,
      shortLabel: statusId,
      shortLabelFr: statusId,
      fillHex: '#64748B',
      strokeHex: '#334155',
      textHex: '#334155',
    }
  );
}

export interface ZoneVisualStyle {
  key: string;
  label: string;
  fillHex: string;
  strokeHex: string;
}

export function resolveZoneVisualStyle(
  zone: ZoneEntity,
  mode: SymbologyMode,
  plan: PlanDocument,
  prefs: VisualPreferences,
  darkMode: boolean,
  layerColorOverrides?: Record<string, string>,
  applyLayerColorToZones = true
): ZoneVisualStyle {
  const lang: AppLanguage = prefs.language;
  const lotMap = new Map<string, LotEntity>((plan.lots ?? []).map((l) => [l.id, l]));
  const layerMap = new Map(plan.layers.map((l) => [l.name, l]));
  const overrideColor = layerColorOverrides?.[zone.layer];

  if (overrideColor && (applyLayerColorToZones || mode === 'LAYER')) {
    return {
      key: `override:${zone.layer}`,
      label: `${zone.layer}`,
      fillHex: overrideColor,
      strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
    };
  }

  switch (mode) {
    case 'LOT': {
      const lot = zone.metadata.lotId ? lotMap.get(zone.metadata.lotId) : undefined;
      if (lot) {
        return {
          key: lot.id,
          label: `${lot.code} · ${lot.name}`,
          fillHex: lot.colorHex,
          strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
        };
      }
      const fallbackLabel = zone.metadata.lot || (lang === 'fr' ? 'Non classées' : 'Unassigned');
      return {
        key: fallbackLabel,
        label: fallbackLabel,
        fillHex: '#94A3B8',
        strokeHex: darkMode ? '#CBD5E1' : '#334155',
      };
    }

    case 'CATEGORY': {
      const cat = zone.metadata.category || zone.layer;
      return {
        key: cat,
        label: cat,
        fillHex: stableHashColor(cat),
        strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
      };
    }

    case 'LAYER': {
      const layer = layerMap.get(zone.layer);
      const fillHex = overrideColor || layer?.colorHex || zone.trueColorHex || '#0284C7';
      return {
        key: zone.layer,
        label: zone.layer,
        fillHex,
        strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
      };
    }

    case 'STATUS': {
      const cfg = getStatusConfig(zone.metadata.status, prefs.customStatuses);
      return {
        key: cfg.id,
        label: getStatusLabel(cfg, lang, false),
        fillHex: cfg.fillHex,
        strokeHex: cfg.strokeHex,
      };
    }

    case 'PROGRESS': {
      const p = zone.metadata.progress;
      const bracket =
        prefs.progressBrackets.find((b) => p >= b.min && p <= b.max) ??
        prefs.progressBrackets[prefs.progressBrackets.length - 1];
      return {
        key: bracket?.id ?? 'pb-other',
        label: bracket ? (lang === 'fr' ? bracket.labelFr : bracket.labelEn) : `${p}%`,
        fillHex: bracket?.colorHex ?? '#0284C7',
        strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
      };
    }

    case 'CONTRACTOR': {
      const contractor =
        zone.metadata.contractor?.trim() || (lang === 'fr' ? 'Non attribué' : 'Unassigned');
      return {
        key: contractor,
        label: contractor,
        fillHex: stableHashColor(contractor),
        strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
      };
    }

    case 'CUSTOM': {
      const fill = zone.metadata.customColor || zone.trueColorHex || '#0284C7';
      return {
        key: fill,
        label: zone.metadata.customColor
          ? `${lang === 'fr' ? 'Couleur' : 'Color'} ${fill.toUpperCase()}`
          : lang === 'fr'
            ? 'Couleur AutoCAD native'
            : 'Native AutoCAD Color',
        fillHex: fill,
        strokeHex: darkMode ? '#E2E8F0' : '#1E293B',
      };
    }
  }
}

export function buildDynamicLegend(
  zones: ZoneEntity[],
  mode: SymbologyMode,
  plan: PlanDocument,
  prefs: VisualPreferences,
  darkMode: boolean,
  layerColorOverrides?: Record<string, string>,
  applyLayerColorToZones = true
): LegendEntry[] {
  const totalArea = zones.reduce((sum, z) => sum + z.area, 0);
  const buckets = new Map<string, { label: string; colorHex: string; count: number; area: number }>();

  for (const z of zones) {
    const style = resolveZoneVisualStyle(
      z,
      mode,
      plan,
      prefs,
      darkMode,
      layerColorOverrides,
      applyLayerColorToZones
    );
    const cur = buckets.get(style.key) ?? {
      label: style.label,
      colorHex: style.fillHex,
      count: 0,
      area: 0,
    };
    cur.count += 1;
    cur.area += z.area;
    buckets.set(style.key, cur);
  }

  return Array.from(buckets.entries())
    .map(([key, v]) => ({
      key,
      label: v.label,
      colorHex: v.colorHex,
      count: v.count,
      totalArea: Number(v.area.toFixed(2)),
      sharePct: totalArea > 0 ? Number(((v.area / totalArea) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.totalArea - a.totalArea);
}
