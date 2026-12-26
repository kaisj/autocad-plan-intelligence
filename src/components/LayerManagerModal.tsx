import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Lock,
  Palette,
  RotateCcw,
  Search,
  Snowflake,
  Square,
  Unlock,
  X,
} from 'lucide-react';
import type { AppLanguage } from '../i18n/translations';
import type { LayerInfo } from '../types/cad';

export interface BulkLayerPatch {
  hidden?: boolean;
  locked?: boolean;
  frozen?: boolean;
  /** Pass hex string to override color, or `null` to reset to native CAD color */
  colorOverride?: string | null;
}

interface LayerManagerModalProps {
  open: boolean;
  lang: AppLanguage;
  layers: LayerInfo[];
  hiddenLayers: Set<string>;
  lockedLayers: Set<string>;
  frozenLayers: Set<string>;
  layerColorOverrides: Record<string, string>;
  applyLayerColorToZones: boolean;
  onToggleApplyColorToZones: (value: boolean) => void;
  onApplyLayerPatch: (layerNames: string[], patch: BulkLayerPatch) => void;
  onResetAllLayers: () => void;
  onClose: () => void;
}

type LayerStateFilter =
  | 'ALL'
  | 'VISIBLE'
  | 'HIDDEN'
  | 'LOCKED'
  | 'FROZEN'
  | 'OVERRIDDEN'
  | 'ZONES'
  | 'BACKGROUND';

const QUICK_SWATCHES = [
  '#0284C7',
  '#16A34A',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#0D9488',
  '#E11D48',
  '#64748B',
  '#0F172A',
  '#F59E0B',
];

function extractLayerGroup(layerName: string): string {
  const xrefSplit = layerName.split('|');
  if (xrefSplit.length > 1 && xrefSplit[0].trim()) {
    return xrefSplit[0].trim();
  }
  const match = layerName.match(/^([^_\-|$]+)[_\-|$]/);
  if (match && match[1].trim()) {
    return match[1].trim().toUpperCase();
  }
  return layerName.toUpperCase();
}

export function LayerManagerModal({
  open,
  lang,
  layers,
  hiddenLayers,
  lockedLayers,
  frozenLayers,
  layerColorOverrides,
  applyLayerColorToZones,
  onToggleApplyColorToZones,
  onApplyLayerPatch,
  onResetAllLayers,
  onClose,
}: LayerManagerModalProps) {
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<LayerStateFilter>('ALL');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [groupByPrefix, setGroupByPrefix] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [selectedNames, setSelectedNames] = useState<Set<string>>(() => new Set());
  const [batchColor, setBatchColor] = useState('#0284C7');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of layers) {
      const g = extractLayerGroup(l.name);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [layers]);

  const filteredLayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return layers
      .filter((layer) => {
        const grp = extractLayerGroup(layer.name);
        if (groupFilter !== 'ALL' && grp !== groupFilter) return false;

        const isHidden = hiddenLayers.has(layer.name);
        const isLocked = lockedLayers.has(layer.name);
        const isFrozen = frozenLayers.has(layer.name);
        const hasOverride = Boolean(layerColorOverrides[layer.name]);

        switch (stateFilter) {
          case 'VISIBLE':
            if (isHidden || isFrozen) return false;
            break;
          case 'HIDDEN':
            if (!isHidden) return false;
            break;
          case 'LOCKED':
            if (!isLocked) return false;
            break;
          case 'FROZEN':
            if (!isFrozen) return false;
            break;
          case 'OVERRIDDEN':
            if (!hasOverride) return false;
            break;
          case 'ZONES':
            if (layer.isBackground) return false;
            break;
          case 'BACKGROUND':
            if (!layer.isBackground) return false;
            break;
        }

        if (!q) return true;
        return (
          layer.name.toLowerCase().includes(q) ||
          layer.category.toLowerCase().includes(q) ||
          grp.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [
    layers,
    search,
    stateFilter,
    groupFilter,
    hiddenLayers,
    lockedLayers,
    frozenLayers,
    layerColorOverrides,
  ]);

  const groupedEntries = useMemo(() => {
    const map = new Map<string, LayerInfo[]>();
    for (const layer of filteredLayers) {
      const grp = extractLayerGroup(layer.name);
      const bucket = map.get(grp);
      if (bucket) bucket.push(layer);
      else map.set(grp, [layer]);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredLayers]);

  const stats = useMemo(() => {
    let hidden = 0;
    let locked = 0;
    let frozen = 0;
    let overridden = 0;
    for (const l of layers) {
      if (hiddenLayers.has(l.name)) hidden++;
      if (lockedLayers.has(l.name)) locked++;
      if (frozenLayers.has(l.name)) frozen++;
      if (layerColorOverrides[l.name]) overridden++;
    }
    return { total: layers.length, hidden, locked, frozen, overridden };
  }, [layers, hiddenLayers, lockedLayers, frozenLayers, layerColorOverrides]);

  const activeSelected = useMemo(() => {
    const valid = new Set(layers.map((l) => l.name));
    return Array.from(selectedNames).filter((name) => valid.has(name));
  }, [selectedNames, layers]);

  const allFilteredSelected =
    filteredLayers.length > 0 && filteredLayers.every((l) => selectedNames.has(l.name));

  if (!open) return null;

  const toggleSelect = (name: string) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const l of filteredLayers) next.delete(l.name);
      } else {
        for (const l of filteredLayers) next.add(l.name);
      }
      return next;
    });
  };

  const toggleSelectGroup = (groupLayers: LayerInfo[]) => {
    const allInGroup = groupLayers.every((l) => selectedNames.has(l.name));
    setSelectedNames((prev) => {
      const next = new Set(prev);
      for (const l of groupLayers) {
        if (allInGroup) next.delete(l.name);
        else next.add(l.name);
      }
      return next;
    });
  };

  const toggleGroupCollapsed = (groupName: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) next.delete(groupName);
      else next.add(groupName);
      return next;
    });
  };

  const targetNames =
    activeSelected.length > 0 ? activeSelected : filteredLayers.map((l) => l.name);

  const renderLayerRow = (layer: LayerInfo, indented = false) => {
    const isSelected = selectedNames.has(layer.name);
    const isHidden = hiddenLayers.has(layer.name);
    const isLocked = lockedLayers.has(layer.name);
    const isFrozen = frozenLayers.has(layer.name);
    const overrideColor = layerColorOverrides[layer.name];
    const effectiveColor = overrideColor || layer.colorHex || '#64748B';

    return (
      <div
        key={layer.name}
        className={`grid grid-cols-[28px_minmax(0,1fr)_64px_150px_138px] items-center gap-2 px-3 py-1.5 border-b border-slate-100 dark:border-slate-900 text-xs transition-colors ${
          isSelected
            ? 'bg-sky-50/70 dark:bg-sky-950/35'
            : 'hover:bg-slate-50 dark:hover:bg-slate-900/70'
        } ${indented ? 'pl-7' : ''}`}
      >
        <button
          type="button"
          onClick={() => toggleSelect(layer.name)}
          aria-label={layer.name}
          className="text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer flex items-center justify-center"
        >
          {isSelected ? (
            <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          ) : (
            <Square className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/15"
            style={{
              backgroundColor: isHidden || isFrozen ? 'transparent' : effectiveColor,
              borderColor: effectiveColor,
            }}
          />
          <span
            className={`font-mono truncate ${
              isFrozen
                ? 'text-cyan-700/70 dark:text-cyan-400/70 line-through'
                : isHidden
                  ? 'text-slate-400 line-through'
                  : 'text-slate-800 dark:text-slate-200'
            }`}
            title={layer.name}
          >
            {layer.name}
          </span>
          <span className="text-[10px] font-mono text-slate-400 shrink-0 hidden sm:inline">
            {layer.isBackground ? 'BG' : 'ZONE'}
          </span>
        </div>

        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums text-right pr-1">
          {layer.entityCount}
        </span>

        {/* Color Override Cell */}
        <div className="flex items-center gap-1.5 justify-end">
          <input
            type="color"
            value={effectiveColor}
            onChange={(e) =>
              onApplyLayerPatch([layer.name], { colorOverride: e.target.value })
            }
            title={
              lang === 'fr'
                ? 'Remplacer la couleur globale du calque'
                : 'Override global layer color'
            }
            className="w-6 h-5 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
          />
          <span
            className={`text-[10px] font-mono w-[58px] truncate ${
              overrideColor
                ? 'text-sky-700 dark:text-sky-300 font-semibold'
                : 'text-slate-400'
            }`}
            title={overrideColor ? `${effectiveColor} (override)` : `${layer.colorHex} (CAD)`}
          >
            {effectiveColor.toUpperCase()}
          </span>
          {overrideColor ? (
            <button
              type="button"
              onClick={() => onApplyLayerPatch([layer.name], { colorOverride: null })}
              title={
                lang === 'fr'
                  ? `Rétablir la couleur AutoCAD (${layer.colorHex})`
                  : `Reset to native CAD color (${layer.colorHex})`
              }
              className="p-1 rounded text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          ) : (
            <span className="w-5" />
          )}
        </div>

        {/* Visibility / Lock / Freeze Actions */}
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => onApplyLayerPatch([layer.name], { hidden: !isHidden })}
            title={
              isHidden
                ? lang === 'fr'
                  ? 'Afficher'
                  : 'Show'
                : lang === 'fr'
                  ? 'Masquer'
                  : 'Hide'
            }
            className={`p-1.5 rounded border cursor-pointer transition-colors ${
              isHidden
                ? 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-400'
                : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => onApplyLayerPatch([layer.name], { locked: !isLocked })}
            title={
              isLocked
                ? lang === 'fr'
                  ? 'Déverrouiller le calque'
                  : 'Unlock layer'
                : lang === 'fr'
                  ? 'Verrouiller le calque (non sélectionnable)'
                  : 'Lock layer (non-selectable)'
            }
            className={`p-1.5 rounded border cursor-pointer transition-colors ${
              isLocked
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => onApplyLayerPatch([layer.name], { frozen: !isFrozen })}
            title={
              isFrozen
                ? lang === 'fr'
                  ? 'Dégeler le calque'
                  : 'Thaw layer'
                : lang === 'fr'
                  ? 'Geler le calque (exclu du rendu)'
                  : 'Freeze layer (excluded from render)'
            }
            className={`p-1.5 rounded border cursor-pointer transition-colors ${
              isFrozen
                ? 'border-cyan-300 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300'
                : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Snowflake className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'fr' ? 'Gestionnaire de calques CAD' : 'CAD Layer Manager'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr'
                ? 'Gestionnaire avancé des calques CAD'
                : 'CAD Layer Management'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
              {stats.total} {lang === 'fr' ? 'calques' : 'layers'} · {stats.hidden}{' '}
              {lang === 'fr' ? 'masqués' : 'hidden'} · {stats.locked}{' '}
              {lang === 'fr' ? 'verrouillés' : 'locked'} · {stats.frozen}{' '}
              {lang === 'fr' ? 'gelés' : 'frozen'} · {stats.overridden}{' '}
              {lang === 'fr' ? 'surcharges couleur' : 'color overrides'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'fr' ? 'Fermer' : 'Close'}
            className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Grouping Toolbar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  lang === 'fr'
                    ? 'Filtrer par nom de calque, préfixe ou catégorie...'
                    : 'Filter by layer name, prefix, or category...'
                }
                className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
              />
            </div>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              aria-label={lang === 'fr' ? 'Groupe de préfixe' : 'Prefix group'}
              className="text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-700 dark:text-slate-200"
            >
              <option value="ALL">
                {lang === 'fr' ? 'Tous les groupes' : 'All groups'} ({groups.length})
              </option>
              {groups.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name} ({g.count})
                </option>
              ))}
            </select>

            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value as LayerStateFilter)}
              aria-label={lang === 'fr' ? 'Filtrer par état' : 'Filter by state'}
              className="text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-700 dark:text-slate-200"
            >
              <option value="ALL">{lang === 'fr' ? 'Tous les états' : 'All states'}</option>
              <option value="VISIBLE">{lang === 'fr' ? 'Visibles' : 'Visible'}</option>
              <option value="HIDDEN">{lang === 'fr' ? 'Masqués' : 'Hidden'}</option>
              <option value="LOCKED">{lang === 'fr' ? 'Verrouillés' : 'Locked'}</option>
              <option value="FROZEN">{lang === 'fr' ? 'Gelés' : 'Frozen'}</option>
              <option value="OVERRIDDEN">
                {lang === 'fr' ? 'Couleur modifiée' : 'Color overridden'}
              </option>
              <option value="ZONES">{lang === 'fr' ? 'Calques Zones' : 'Zone layers'}</option>
              <option value="BACKGROUND">
                {lang === 'fr' ? 'Fond de plan (BG)' : 'Background (BG)'}
              </option>
            </select>

            <button
              type="button"
              onClick={() => setGroupByPrefix((v) => !v)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer ${
                groupByPrefix
                  ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400'
              }`}
            >
              {lang === 'fr' ? 'Grouper' : 'Group'}
            </button>
          </div>

          {/* Bulk Operations Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-1">
                {activeSelected.length > 0
                  ? lang === 'fr'
                    ? `${activeSelected.length} sélectionnés :`
                    : `${activeSelected.length} selected:`
                  : lang === 'fr'
                    ? `${filteredLayers.length} filtrés :`
                    : `${filteredLayers.length} filtered:`}
              </span>

              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { hidden: false })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Afficher' : 'Show'}</span>
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { hidden: true })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <EyeOff className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Masquer' : 'Hide'}</span>
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { locked: true })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-40 cursor-pointer"
              >
                <Lock className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Verrouiller' : 'Lock'}</span>
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { locked: false })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <Unlock className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Déverrouiller' : 'Unlock'}</span>
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { frozen: true })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-cyan-200 dark:border-cyan-900/70 bg-cyan-50/70 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-900/50 disabled:opacity-40 cursor-pointer"
              >
                <Snowflake className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Geler' : 'Freeze'}</span>
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { frozen: false })}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 disabled:opacity-40 cursor-pointer"
              >
                <span>{lang === 'fr' ? 'Dégeler' : 'Thaw'}</span>
              </button>
            </div>

            {/* Bulk Color Override */}
            <div className="flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <div className="hidden md:flex items-center gap-1">
                {QUICK_SWATCHES.slice(0, 6).map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setBatchColor(hex)}
                    title={hex}
                    className={`w-4 h-4 rounded-xs border cursor-pointer ${
                      batchColor.toUpperCase() === hex
                        ? 'ring-2 ring-sky-500 border-white'
                        : 'border-black/15'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <input
                type="color"
                value={batchColor}
                onChange={(e) => setBatchColor(e.target.value)}
                className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
              />
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { colorOverride: batchColor })}
                className="px-2.5 py-1 rounded text-[11px] font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
              >
                {lang === 'fr' ? 'Appliquer couleur' : 'Apply color'}
              </button>
              <button
                type="button"
                disabled={targetNames.length === 0}
                onClick={() => onApplyLayerPatch(targetNames, { colorOverride: null })}
                title={
                  lang === 'fr'
                    ? 'Réinitialiser la couleur native des calques ciblés'
                    : 'Reset target layers to native CAD color'
                }
                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Column Header */}
        <div className="grid grid-cols-[28px_minmax(0,1fr)_64px_150px_138px] items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={toggleSelectAllFiltered}
            title={
              allFilteredSelected
                ? lang === 'fr'
                  ? 'Tout désélectionner'
                  : 'Deselect all'
                : lang === 'fr'
                  ? 'Sélectionner tout le filtre'
                  : 'Select all filtered'
            }
            className="text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer flex items-center justify-center"
          >
            {allFilteredSelected ? (
              <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            ) : (
              <Square className="w-3.5 h-3.5" />
            )}
          </button>
          <span>{lang === 'fr' ? 'Calque / Sous-calque DWG' : 'DWG Layer / Sub-layer'}</span>
          <span className="text-right pr-1">{lang === 'fr' ? 'Entités' : 'Count'}</span>
          <span className="text-right pr-1">
            {lang === 'fr' ? 'Couleur globale' : 'Global Color'}
          </span>
          <span className="text-right pr-1">
            {lang === 'fr' ? 'Vis / Verr / Gel' : 'Vis / Lock / Frz'}
          </span>
        </div>

        {/* Layer Rows */}
        <div className="flex-1 overflow-y-auto min-h-[220px]">
          {filteredLayers.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {lang === 'fr'
                ? 'Aucun calque ne correspond aux filtres.'
                : 'No layers match the current filters.'}
            </div>
          ) : groupByPrefix ? (
            groupedEntries.map(([groupName, groupLayers]) => {
              const isCollapsed = collapsedGroups.has(groupName);
              const allInGroupSelected = groupLayers.every((l) => selectedNames.has(l.name));
              const groupNames = groupLayers.map((l) => l.name);
              const groupEntities = groupLayers.reduce((sum, l) => sum + l.entityCount, 0);
              const anyLocked = groupLayers.some((l) => lockedLayers.has(l.name));
              const anyFrozen = groupLayers.some((l) => frozenLayers.has(l.name));

              return (
                <div key={groupName}>
                  <div className="grid grid-cols-[28px_minmax(0,1fr)_64px_150px_138px] items-center gap-2 px-3 py-1.5 bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => toggleSelectGroup(groupLayers)}
                      className="text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer flex items-center justify-center"
                    >
                      {allInGroupSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(groupName)}
                      className="flex items-center gap-1.5 min-w-0 text-left font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="font-mono truncate">{groupName}</span>
                      <span className="text-[10px] font-mono font-normal text-slate-400 shrink-0">
                        ({groupLayers.length})
                      </span>
                    </button>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums text-right pr-1">
                      {groupEntities}
                    </span>
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          onApplyLayerPatch(groupNames, { colorOverride: batchColor })
                        }
                        title={
                          lang === 'fr'
                            ? `Appliquer ${batchColor} à tout le groupe ${groupName}`
                            : `Apply ${batchColor} to all layers in ${groupName}`
                        }
                        className="text-[10px] font-mono text-sky-700 dark:text-sky-300 hover:underline cursor-pointer"
                      >
                        {lang === 'fr' ? 'Colorer groupe' : 'Color group'}
                      </button>
                    </div>
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onApplyLayerPatch(groupNames, {
                            hidden: !groupLayers.every((l) => hiddenLayers.has(l.name)),
                          })
                        }
                        title={lang === 'fr' ? 'Basculer visibilité du groupe' : 'Toggle group visibility'}
                        className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onApplyLayerPatch(groupNames, { locked: !anyLocked })
                        }
                        title={lang === 'fr' ? 'Basculer verrouillage du groupe' : 'Toggle group lock'}
                        className={`p-1 rounded cursor-pointer ${
                          anyLocked
                            ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40'
                            : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onApplyLayerPatch(groupNames, { frozen: !anyFrozen })
                        }
                        title={lang === 'fr' ? 'Basculer gel du groupe' : 'Toggle group freeze'}
                        className={`p-1 rounded cursor-pointer ${
                          anyFrozen
                            ? 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/40'
                            : 'text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Snowflake className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {!isCollapsed && groupLayers.map((l) => renderLayerRow(l, true))}
                </div>
              );
            })
          ) : (
            filteredLayers.map((l) => renderLayerRow(l, false))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={applyLayerColorToZones}
              onChange={(e) => onToggleApplyColorToZones(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700 text-sky-600"
            />
            <span>
              {lang === 'fr'
                ? 'Appliquer aussi les surcharges couleur aux zones (tous modes de symbologie)'
                : 'Apply global color overrides to zones across all symbology modes'}
            </span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onResetAllLayers();
                setSelectedNames(new Set());
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{lang === 'fr' ? 'Réinitialiser tout' : 'Reset all'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 cursor-pointer"
            >
              {lang === 'fr' ? 'Terminer' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
