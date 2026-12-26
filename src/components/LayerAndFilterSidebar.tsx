import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  FolderPlus,
  Lock,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Snowflake,
  Trash2,
} from 'lucide-react';
import { getStatusLabel, getValidationLabel, t, type AppLanguage } from '../i18n/translations';
import type {
  LayerInfo,
  LotEntity,
  SymbologyMode,
  ValidationStatus,
  VisualPreferences,
  ZoneEntity,
  ZoneStatus,
} from '../types/cad';
import { getStatusConfig } from '../utils/symbology';
import { LayerManagerModal, type BulkLayerPatch } from './LayerManagerModal';

interface LayerAndFilterSidebarProps {
  lang: AppLanguage;
  prefs: VisualPreferences;
  layers: LayerInfo[];
  lots: LotEntity[];
  hiddenLayers: Set<string>;
  lockedLayers: Set<string>;
  frozenLayers: Set<string>;
  layerColorOverrides: Record<string, string>;
  applyLayerColorToZones: boolean;
  onToggleApplyColorToZones: (value: boolean) => void;
  onToggleLayer: (layerName: string) => void;
  onSetAllLayers: (visible: boolean) => void;
  onApplyLayerPatch: (layerNames: string[], patch: BulkLayerPatch) => void;
  onResetAllLayers: () => void;
  isolatedLotId: string | null;
  onIsolateLot: (lotId: string | null) => void;
  onToggleLotVisible: (lotId: string) => void;
  onCreateLot: (input: { code: string; name: string; colorHex: string }) => Promise<void>;
  onDeleteLot: (lotId: string) => Promise<void>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: ZoneStatus | 'ALL';
  onStatusFilterChange: (s: ZoneStatus | 'ALL') => void;
  validationFilter: ValidationStatus | 'ALL';
  onValidationFilterChange: (v: ValidationStatus | 'ALL') => void;
  categoryFilter: string;
  onCategoryFilterChange: (cat: string) => void;
  categories: string[];
  symbologyMode: SymbologyMode;
  onSymbologyModeChange: (m: SymbologyMode) => void;
  backgroundOpacity: number;
  onBackgroundOpacityChange: (v: number) => void;
  zones: ZoneEntity[];
  filteredZones: ZoneEntity[];
  selectedIds: Set<string>;
  onSelectZone: (uuid: string, multi: boolean) => void;
  onFocusZoneOnPlan: (uuid: string) => void;
  onFocusLotOnPlan?: (lotId: string) => void;
}

export function LayerAndFilterSidebar({
  lang,
  prefs,
  layers,
  lots,
  hiddenLayers,
  lockedLayers,
  frozenLayers,
  layerColorOverrides,
  applyLayerColorToZones,
  onToggleApplyColorToZones,
  onToggleLayer,
  onSetAllLayers,
  onApplyLayerPatch,
  onResetAllLayers,
  isolatedLotId,
  onIsolateLot,
  onToggleLotVisible,
  onCreateLot,
  onDeleteLot,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  validationFilter,
  onValidationFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  categories,
  symbologyMode,
  onSymbologyModeChange,
  backgroundOpacity,
  onBackgroundOpacityChange,
  zones,
  filteredZones,
  selectedIds,
  onSelectZone,
  onFocusZoneOnPlan,
  onFocusLotOnPlan,
}: LayerAndFilterSidebarProps) {
  const [expandedLots, setExpandedLots] = useState<Set<string>>(() => new Set());
  const [showNewLotForm, setShowNewLotForm] = useState(false);
  const [newLotCode, setNewLotCode] = useState('');
  const [newLotName, setNewLotName] = useState('');
  const [newLotColor, setNewLotColor] = useState('#0284C7');
  const [layerModalOpen, setLayerModalOpen] = useState(false);

  const activeLayerOverrideCount =
    lockedLayers.size + frozenLayers.size + Object.keys(layerColorOverrides).length;

  const toggleLotExpanded = (id: string) => {
    setExpandedLots((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLotName.trim()) return;
    await onCreateLot({
      code: newLotCode.trim() || `LOT-${lots.length + 1}`,
      name: newLotName.trim(),
      colorHex: newLotColor,
    });
    setNewLotCode('');
    setNewLotName('');
    setShowNewLotForm(false);
  };

  const pad = prefs.density === 'compact' ? 'p-3' : 'p-4';

  return (
    <aside className="w-[300px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col overflow-hidden">
      {/* Search, Symbology & Filters */}
      <div className={`${pad} border-b border-slate-200 dark:border-slate-800 space-y-2.5`}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t(lang, 'searchPlaceholder')}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          />
        </div>

        {/* Symbology Mode Selector */}
        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label={t(lang, 'symbologyLabel')}
            value={symbologyMode}
            onChange={(e) => onSymbologyModeChange(e.target.value as SymbologyMode)}
            className="text-xs font-medium bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          >
            <option value="LOT">{t(lang, 'symbologyLot')}</option>
            <option value="CATEGORY">{t(lang, 'symbologyCategory')}</option>
            <option value="LAYER">{t(lang, 'symbologyLayer')}</option>
            <option value="STATUS">{t(lang, 'symbologyStatus')}</option>
            <option value="PROGRESS">{t(lang, 'symbologyProgress')}</option>
            <option value="CONTRACTOR">{t(lang, 'symbologyContractor')}</option>
            <option value="CUSTOM">{t(lang, 'symbologyCustom')}</option>
          </select>

          <select
            aria-label="Validation Filter"
            value={validationFilter}
            onChange={(e) => onValidationFilterChange(e.target.value as ValidationStatus | 'ALL')}
            className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          >
            <option value="ALL">QA: {t(lang, 'allStatuses')}</option>
            <option value="VALIDATED">{t(lang, 'validated')}</option>
            <option value="TO_VERIFY">{t(lang, 'toVerify')}</option>
            <option value="ANOMALY">{t(lang, 'anomaly')}</option>
          </select>
        </div>

        {/* Category & Status Selects */}
        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="Filter by Zone Category"
            value={categoryFilter}
            onChange={(e) => onCategoryFilterChange(e.target.value)}
            className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          >
            <option value="ALL">{t(lang, 'allCategories')}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Status"
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value as ZoneStatus | 'ALL')}
            className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          >
            <option value="ALL">{t(lang, 'allStatuses')}</option>
            {prefs.customStatuses.map((st) => (
              <option key={st.id} value={st.id}>
                {getStatusLabel(st, lang, true)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable Hierarchy, Layers & Zones */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* Project / Lots Hierarchy Tree */}
        <section className={`${pad} space-y-2`}>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t(lang, 'lotsHierarchy')}
            </h2>
            <div className="flex items-center gap-2">
              {isolatedLotId && (
                <button
                  type="button"
                  onClick={() => onIsolateLot(null)}
                  className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  {t(lang, 'showAll')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowNewLotForm((v) => !v)}
                title={t(lang, 'createLot')}
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {showNewLotForm && (
            <form
              onSubmit={handleAddLot}
              className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-1.5"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newLotCode}
                  onChange={(e) => setNewLotCode(e.target.value)}
                  placeholder={t(lang, 'lotCodePlaceholder')}
                  className="w-16 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded px-1.5 py-1"
                />
                <input
                  type="text"
                  value={newLotName}
                  onChange={(e) => setNewLotName(e.target.value)}
                  placeholder={t(lang, 'lotNamePlaceholder')}
                  className="flex-1 min-w-0 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded px-2 py-1"
                />
                <input
                  type="color"
                  value={newLotColor}
                  onChange={(e) => setNewLotColor(e.target.value)}
                  className="w-6 h-6 rounded border border-slate-200 dark:border-slate-800 cursor-pointer shrink-0"
                />
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowNewLotForm(false)}
                  className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  {lang === 'fr' ? 'Annuler' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded text-[11px] font-medium bg-slate-900 dark:bg-sky-600 text-white cursor-pointer"
                >
                  {lang === 'fr' ? 'Créer' : 'Create'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-1">
            {lots.map((lot) => {
              const lotZones = zones.filter(
                (z) =>
                  z.metadata.lotId === lot.id ||
                  (!z.metadata.lotId && lot.id === 'lot-unassigned')
              );
              const lotArea = lotZones.reduce((s, z) => s + z.area, 0);
              const isExpanded = expandedLots.has(lot.id);
              const isIsolated = isolatedLotId === lot.id;

              return (
                <div key={lot.id} className="rounded border border-slate-100 dark:border-slate-900">
                  <div className="flex items-center justify-between gap-1 px-1.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-900 rounded">
                    <button
                      type="button"
                      onClick={() => toggleLotExpanded(lot.id)}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{
                          backgroundColor: lot.visible ? lot.colorHex : 'transparent',
                          border: `1px solid ${lot.colorHex}`,
                        }}
                      />
                      <span
                        className={`text-xs truncate ${
                          lot.visible
                            ? 'font-medium text-slate-800 dark:text-slate-200'
                            : 'text-slate-400 line-through'
                        }`}
                        title={`${lot.code} · ${lot.name}`}
                      >
                        {lot.code} · {lot.name}
                      </span>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {lotZones.length}
                      </span>
                      {onFocusLotOnPlan && lotZones.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onFocusLotOnPlan(lot.id)}
                          title={lang === 'fr' ? 'Zoomer sur ce lot' : 'Zoom to lot'}
                          className="p-0.5 rounded text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                        >
                          <ScanSearch className="w-3 h-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onIsolateLot(isIsolated ? null : lot.id)}
                        title={t(lang, 'isolate')}
                        className={`p-0.5 rounded cursor-pointer ${
                          isIsolated
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        <Crosshair className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleLotVisible(lot.id)}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {lot.visible ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3" />
                        )}
                      </button>
                      {lot.id !== 'lot-unassigned' && (
                        <button
                          type="button"
                          onClick={() => onDeleteLot(lot.id)}
                          title={lang === 'fr' ? 'Supprimer lot (app uniquement)' : 'Delete lot (app only)'}
                          className="p-0.5 rounded text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pl-5 pr-2 pb-1.5 space-y-0.5 text-[11px]">
                      <div className="text-slate-400 font-mono pb-0.5 tabular-nums">
                        {lotArea.toFixed(1)} m²
                      </div>
                      {lotZones.map((z) => {
                        const selected = selectedIds.has(z.uuid);
                        return (
                          <div key={z.uuid} className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              onClick={(e) =>
                                onSelectZone(z.uuid, e.shiftKey || e.metaKey || e.ctrlKey)
                              }
                              onDoubleClick={() => onFocusZoneOnPlan(z.uuid)}
                              className={`flex-1 text-left px-1.5 py-0.5 rounded truncate cursor-pointer font-mono ${
                                selected
                                  ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900'
                              }`}
                            >
                              {z.code}
                            </button>
                            <span className="font-mono text-slate-400 tabular-nums shrink-0">
                              {z.metadata.progress}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* CAD Layer Tree */}
        <section className={`${pad} space-y-2`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
              {t(lang, 'layersTitle')}
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] shrink-0">
              <button
                type="button"
                onClick={() => onSetAllLayers(true)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                {t(lang, 'showAll')}
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => onSetAllLayers(false)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                {t(lang, 'hideAll')}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLayerModalOpen(true)}
            className="w-full inline-flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>
                {lang === 'fr' ? 'Gérer les sous-calques DWG' : 'Manage DWG Sub-layers'}
              </span>
            </span>
            {activeLayerOverrideCount > 0 ? (
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 tabular-nums">
                {activeLayerOverrideCount}
              </span>
            ) : (
              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                {layers.length}
              </span>
            )}
          </button>

          <div className="space-y-0.5">
            {layers.map((layer) => {
              const isHidden = hiddenLayers.has(layer.name);
              const isLocked = lockedLayers.has(layer.name);
              const isFrozen = frozenLayers.has(layer.name);
              const effectiveColor = layerColorOverrides[layer.name] || layer.colorHex;
              return (
                <button
                  key={layer.name}
                  type="button"
                  onClick={() => onToggleLayer(layer.name)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-900 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/10"
                      style={{
                        backgroundColor: isHidden || isFrozen ? 'transparent' : effectiveColor,
                        borderColor: effectiveColor,
                      }}
                    />
                    <span
                      className={`text-xs font-mono truncate ${
                        isFrozen
                          ? 'text-cyan-700/70 dark:text-cyan-400/70 line-through'
                          : isHidden
                            ? 'text-slate-400 line-through'
                            : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {layer.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isLocked && (
                      <Lock
                        className="w-3 h-3 text-amber-600 dark:text-amber-400"
                        aria-label={lang === 'fr' ? 'Verrouillé' : 'Locked'}
                      />
                    )}
                    {isFrozen && (
                      <Snowflake
                        className="w-3 h-3 text-cyan-600 dark:text-cyan-400"
                        aria-label={lang === 'fr' ? 'Gelé' : 'Frozen'}
                      />
                    )}
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {layer.entityCount}
                    </span>
                    {isHidden ? (
                      <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-1.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{t(lang, 'refOpacity')}</span>
              <span className="font-mono tabular-nums">
                {Math.round(backgroundOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={backgroundOpacity}
              onChange={(e) => onBackgroundOpacityChange(parseFloat(e.target.value))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>
        </section>

        {/* Filtered Zone Explorer */}
        <section className={`${pad} space-y-2`}>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t(lang, 'zonesExplorer')}
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {filteredZones.length} zones
            </span>
          </div>

          {filteredZones.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              {t(lang, 'noZoneMatches')}
            </p>
          ) : (
            <div className="space-y-1">
              {filteredZones.map((zone) => {
                const selected = selectedIds.has(zone.uuid);
                const statusCfg = getStatusConfig(zone.metadata.status, prefs.customStatuses);
                const activeAnoms = (zone.anomalies ?? []).filter((a) => !a.resolved).length;
                return (
                  <button
                    key={zone.uuid}
                    type="button"
                    onClick={(e) =>
                      onSelectZone(zone.uuid, e.shiftKey || e.metaKey || e.ctrlKey)
                    }
                    onDoubleClick={() => onFocusZoneOnPlan(zone.uuid)}
                    className={`w-full px-2.5 py-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/40'
                        : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {zone.code}
                      </span>
                      <span className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {zone.metadata.progress}%
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate font-mono">
                        {zone.area.toFixed(1)} m² · #{zone.handle}
                        {activeAnoms > 0 ? ` · !${activeAnoms}` : ''}
                      </span>
                      <span className="shrink-0" style={{ color: statusCfg.textHex }}>
                        {getStatusLabel(statusCfg, lang, true)}
                      </span>
                    </div>
                    {zone.validationStatus && zone.validationStatus !== 'VALIDATED' && (
                      <div className="mt-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        {getValidationLabel(zone.validationStatus, lang)}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <LayerManagerModal
        open={layerModalOpen}
        lang={lang}
        layers={layers}
        hiddenLayers={hiddenLayers}
        lockedLayers={lockedLayers}
        frozenLayers={frozenLayers}
        layerColorOverrides={layerColorOverrides}
        applyLayerColorToZones={applyLayerColorToZones}
        onToggleApplyColorToZones={onToggleApplyColorToZones}
        onApplyLayerPatch={onApplyLayerPatch}
        onResetAllLayers={onResetAllLayers}
        onClose={() => setLayerModalOpen(false)}
      />
    </aside>
  );
}
