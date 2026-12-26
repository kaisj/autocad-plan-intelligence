import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Merge,
  Plus,
  Search,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
} from 'lucide-react';
import { BHS_EQUIPMENT_CATALOG } from '../schema/catalogs';
import type {
  AirportProject,
  AppLanguage,
  BhsEquipmentType,
  LayerVisibilityState,
  ModuleId,
} from '../schema/types';
import type { SelectionTarget, SymbologyMode } from './PlanCanvas';

interface LeftContextDrawerProps {
  project: AirportProject;
  activeModule: ModuleId;
  activeLevelId: string;
  activeScenarioId: string;
  visibility: LayerVisibilityState;
  onToggleVisibility: (key: keyof LayerVisibilityState) => void;
  onApplyPreset: (presetId: string) => void;
  symbology: SymbologyMode;
  onChangeSymbology: (s: SymbologyMode) => void;
  selectedTargets: SelectionTarget[];
  onSelect: (t: SelectionTarget, additive?: boolean) => void;
  onJumpToLevel: (lvId: string) => void;
  onOpenDxfWizard: () => void;
  onMergeSelectedZones: () => void;
  onSplitSelectedZone: () => void;
  onRunAutoClassify: () => void;
  onPickBhsCatalog: (type: BhsEquipmentType | null) => void;
  pendingBhsType: BhsEquipmentType | null;
  onToggleFlowVisible: (kind: 'PAX' | 'BHS' | 'VEH', id: string) => void;
  onDuplicateScenario: (scnId: string) => void;
  onSelectScenario: (scnId: string) => void;
  lang: AppLanguage;
}

export function LeftContextDrawer({
  project, activeModule, activeLevelId, activeScenarioId,
  visibility, onToggleVisibility, onApplyPreset,
  symbology, onChangeSymbology,
  selectedTargets, onSelect, onJumpToLevel,
  onOpenDxfWizard, onMergeSelectedZones, onSplitSelectedZone, onRunAutoClassify,
  onPickBhsCatalog, pendingBhsType, onToggleFlowVisible,
  onDuplicateScenario, onSelectScenario, lang,
}: LeftContextDrawerProps) {
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');

  const selectedZoneIds = selectedTargets.filter((t) => t.kind === 'ZONE').map((t) => t.id);
  const levelZones = project.zones
    .filter((z) => z.levelId === activeLevelId)
    .filter((z) => catFilter === 'ALL' || z.categoryId === catFilter)
    .filter((z) => !query.trim() || `${z.code} ${z.name}`.toLowerCase().includes(query.toLowerCase()));

  const layerToggles: Array<{ key: keyof LayerVisibilityState; fr: string; en: string }> = [
    { key: 'dwgGeometry', fr: 'Géométrie CAD / DWG', en: 'CAD / DWG Geometry' },
    { key: 'functionalZoning', fr: 'Zonage fonctionnel', en: 'Functional Zoning' },
    { key: 'landside', fr: 'Réseau Landside', en: 'Landside Network' },
    { key: 'airside', fr: 'Réseau Airside', en: 'Airside Network' },
    { key: 'paxDeparture', fr: 'Passagers Départ', en: 'Departure Pax' },
    { key: 'paxArrival', fr: 'Passagers Arrivée', en: 'Arrival Pax' },
    { key: 'paxTransfer', fr: 'Correspondances', en: 'Transfers' },
    { key: 'bhs', fr: 'Circuits BHS Bagages', en: 'BHS Circuits' },
    { key: 'equipment', fr: 'Équipements BHS', en: 'BHS Equipment' },
    { key: 'vehicles', fr: 'Véhicules', en: 'Vehicles' },
    { key: 'constructionZones', fr: 'Zones de travaux', en: 'Construction Zones' },
    { key: 'heatmap', fr: 'Carte de chaleur', en: 'Heatmap' },
    { key: 'anomalies', fr: 'Anomalies & Conflits', en: 'Issues & Conflicts' },
    { key: 'areaLabels', fr: 'Surfaces / % sur plan', en: 'Area / % labels' },
    { key: 'legend', fr: 'Légende flottante', en: 'Floating Legend' },
  ];

  return (
    <aside className="w-[268px] shrink-0 border-r studio-border studio-surface flex flex-col overflow-hidden z-10">
      {/* Contextual Header */}
      <div className="px-3.5 py-2.5 border-b studio-border">
        <div className="text-[10px] font-bold tracking-[0.1em] uppercase studio-ink-muted">
          {activeModule === 'zoning' ? (lang === 'fr' ? 'Outils de Zonage' : 'Zoning Tools') :
           activeModule === 'bhs' ? (lang === 'fr' ? 'Bibliothèque BHS' : 'BHS Library') :
           activeModule === 'landside' ? (lang === 'fr' ? 'Réseaux Landside' : 'Landside Networks') :
           activeModule === 'airside' ? (lang === 'fr' ? 'Réseaux Airside' : 'Airside Networks') :
           activeModule === 'vehicles' ? (lang === 'fr' ? 'Flux Véhicules' : 'Vehicle Flows') :
           activeModule === 'passenger-flow' ? (lang === 'fr' ? 'Flux Passagers' : 'Passenger Flows') :
           activeModule === 'scenarios' ? (lang === 'fr' ? 'Variantes' : 'Variants') :
           activeModule === 'animation' ? (lang === 'fr' ? 'Contrôle Animation' : 'Animation Layers') :
           (lang === 'fr' ? 'Calques & Vues' : 'Layers & Presets')}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* === ZONING CONTEXT === */}
        {activeModule === 'zoning' && (
          <>
            <div className="space-y-1.5">
              <button type="button" onClick={onRunAutoClassify} className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer">
                <Sparkles className="w-3.5 h-3.5" />
                {lang === 'fr' ? 'Re-classifier selon règles' : 'Re-classify by rules'}
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={selectedZoneIds.length < 2}
                  onClick={onMergeSelectedZones}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border studio-border text-[11px] font-medium studio-ink hover:bg-slate-500/10 disabled:opacity-35 cursor-pointer"
                >
                  <Merge className="w-3 h-3" />
                  {lang === 'fr' ? 'Fusionner' : 'Merge'}
                </button>
                <button
                  type="button"
                  disabled={selectedZoneIds.length !== 1}
                  onClick={onSplitSelectedZone}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border studio-border text-[11px] font-medium studio-ink hover:bg-slate-500/10 disabled:opacity-35 cursor-pointer"
                >
                  <SplitSquareHorizontal className="w-3 h-3" />
                  {lang === 'fr' ? 'Séparer' : 'Split'}
                </button>
              </div>
              <p className="text-[10px] studio-ink-muted leading-snug">
                {lang === 'fr' ? 'Fusion/séparation logique : le DWG reste strictement intact.' : 'Logical merge/split never alters the DWG.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={lang === 'fr' ? 'Filtrer zones...' : 'Filter zones...'} className="studio-input w-full pl-8 pr-2.5 py-1.5" />
              </div>
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="studio-input w-full px-2 py-1.5">
                <option value="ALL">{lang === 'fr' ? 'Toutes catégories' : 'All categories'}</option>
                {project.categories.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
              <select value={symbology} onChange={(e) => onChangeSymbology(e.target.value as SymbologyMode)} className="studio-input w-full px-2 py-1.5">
                <option value="CATEGORY">{lang === 'fr' ? 'Couleur par Catégorie' : 'Color by Category'}</option>
                <option value="DOMAIN">{lang === 'fr' ? 'Couleur par Domaine' : 'Color by Domain'}</option>
                <option value="ACCESS">{lang === 'fr' ? 'Couleur par Accès' : 'Color by Access'}</option>
                <option value="LOT">{lang === 'fr' ? 'Couleur par Lot' : 'Color by Lot'}</option>
              </select>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold studio-ink-muted">
                {levelZones.length} {lang === 'fr' ? 'zones sur ce niveau' : 'zones on level'}
              </div>
              {levelZones.map((z) => {
                const cat = project.categories.find((c) => c.id === z.categoryId);
                const sel = selectedZoneIds.includes(z.id);
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={(e) => onSelect({ kind: 'ZONE', id: z.id }, e.shiftKey)}
                    className={`w-full text-left px-2 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      sel ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold' : 'studio-ink hover:bg-slate-500/10'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: z.colorOverride ?? cat?.colorHex ?? '#94A3B8' }} />
                      <div className="truncate">
                        <div className="font-mono text-[10px] font-bold">{z.code}</div>
                        <div className="text-[10px] studio-ink-muted truncate">{z.name}</div>
                      </div>
                    </div>
                    <span className="font-mono text-[10px] studio-ink-muted shrink-0 tabular-nums">{Math.round(z.areaMeters2)} m²</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* === BHS CONTEXT === */}
        {activeModule === 'bhs' && (
          <>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'CLIQUEZ PUIS POSEZ SUR LE PLAN' : 'CLICK THEN PLACE ON PLAN'}</span>
                {pendingBhsType && (
                  <button type="button" onClick={() => onPickBhsCatalog(null)} className="text-[10px] text-sky-600 hover:underline cursor-pointer">
                    {lang === 'fr' ? 'Annuler' : 'Cancel'}
                  </button>
                )}
              </div>
              <div className="space-y-1 max-h-60 overflow-y-auto pr-0.5">
                {BHS_EQUIPMENT_CATALOG.map((item) => {
                  const active = pendingBhsType === item.type;
                  return (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => onPickBhsCatalog(active ? null : item.type)}
                      className={`w-full text-left px-2 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        active ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-semibold' : 'studio-border studio-ink hover:bg-slate-500/10'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.colorHex }} />
                        <span className="truncate">{lang === 'fr' ? item.labelFr : item.labelEn}</span>
                      </div>
                      <span className="font-mono text-[9.5px] studio-ink-muted">{item.shortCode}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t studio-border pt-3 space-y-1.5">
              <div className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'CIRCUITS BAGAGES' : 'BAGGAGE CIRCUITS'}</div>
              {project.baggageFlows.map((bf) => (
                <button
                  key={bf.id}
                  type="button"
                  onClick={() => onToggleFlowVisible('BHS', bf.id)}
                  className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-500/10 flex items-center justify-between text-[11px] cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: bf.visible ? bf.colorHex : '#94A3B8' }} />
                    <span className={`truncate ${bf.visible ? 'studio-ink' : 'studio-ink-muted line-through'}`}>{bf.code} · {bf.name}</span>
                  </span>
                  {bf.visible ? <Eye className="w-3.5 h-3.5 studio-ink-muted" /> : <EyeOff className="w-3.5 h-3.5 studio-ink-muted" />}
                </button>
              ))}
            </div>
          </>
        )}

        {/* === LANDSIDE / AIRSIDE / PASSENGER FLOW CONTEXT === */}
        {(activeModule === 'landside' || activeModule === 'airside' || activeModule === 'passenger-flow') && (
          <>
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'ITINÉRAIRES CONFIGURÉS' : 'CONFIGURED ROUTES'}</div>
              {project.routes
                .filter((r) => activeModule === 'passenger-flow' || r.domain === (activeModule === 'landside' ? 'LANDSIDE' : 'AIRSIDE'))
                .map((r) => (
                  <div key={r.id} className="p-2 rounded-lg border studio-border studio-surface-alt text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold studio-ink">{r.code}</span>
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.colorHex ?? '#3B82F6' }} />
                    </div>
                    <div className="text-[10px] studio-ink-muted mt-0.5 leading-snug">{r.name}</div>
                    <div className="text-[9.5px] font-mono studio-ink-muted mt-1">{r.segmentIds.length} segments</div>
                  </div>
                ))}
            </div>

            <div className="border-t studio-border pt-3 space-y-1.5">
              <div className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'FLUX PASSAGERS' : 'PASSENGER FLOWS'}</div>
              {project.passengerFlows.map((pf) => (
                <button
                  key={pf.id}
                  type="button"
                  onClick={() => onToggleFlowVisible('PAX', pf.id)}
                  className="w-full px-2 py-1.5 rounded-lg hover:bg-slate-500/10 flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0 text-left">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: pf.visible ? pf.colorHex : '#94A3B8' }} />
                    <div className="truncate">
                      <div className={`font-mono text-[10px] font-semibold ${pf.visible ? 'studio-ink' : 'studio-ink-muted line-through'}`}>{pf.code} · {pf.hourlyRate.value ?? 'N/D'} pax/h</div>
                      <div className="text-[10px] studio-ink-muted truncate">{pf.name}</div>
                    </div>
                  </div>
                  {pf.visible ? <Eye className="w-3.5 h-3.5 studio-ink-muted shrink-0" /> : <EyeOff className="w-3.5 h-3.5 studio-ink-muted shrink-0" />}
                </button>
              ))}
            </div>
          </>
        )}

        {/* === VEHICLES CONTEXT === */}
        {activeModule === 'vehicles' && (
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'FLUX VÉHICULES ACTIFS' : 'VEHICLE FLOWS'}</div>
            {project.vehicleFlows.map((vf) => (
              <button
                key={vf.id}
                type="button"
                onClick={() => onToggleFlowVisible('VEH', vf.id)}
                className="w-full p-2 rounded-lg border studio-border studio-surface-alt flex items-center justify-between text-[11px] cursor-pointer"
              >
                <div className="text-left min-w-0">
                  <div className="font-mono font-bold studio-ink flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: vf.colorHex }} />
                    {vf.code}
                  </div>
                  <div className="text-[10px] studio-ink-muted truncate">{vf.name}</div>
                  <div className="text-[10px] font-mono studio-ink-muted">{vf.hourlyVehicles.value ?? 'N/D'} veh/h</div>
                </div>
                {vf.visible ? <Eye className="w-3.5 h-3.5 studio-ink-muted" /> : <EyeOff className="w-3.5 h-3.5 studio-ink-muted" />}
              </button>
            ))}
          </div>
        )}

        {/* === SCENARIOS CONTEXT === */}
        {activeModule === 'scenarios' && (
          <div className="space-y-1.5">
            {project.scenarios.filter((s) => !s.isArchived).map((s) => (
              <div
                key={s.id}
                className={`p-2.5 rounded-xl border transition-colors ${s.id === activeScenarioId ? 'border-sky-500 bg-sky-500/10' : 'studio-border studio-surface-alt'}`}
              >
                <button type="button" onClick={() => onSelectScenario(s.id)} className="w-full text-left cursor-pointer">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold studio-ink flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.badgeColor ?? '#64748B' }} />
                      {s.code}
                    </span>
                    {s.isReferenceLocked && <Lock className="w-3 h-3 text-emerald-500" />}
                  </div>
                  <div className="text-[11px] studio-ink-2 mt-0.5">{s.name}</div>
                </button>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[10px] font-mono studio-ink-muted">{s.overrides.length} delta(s)</span>
                  <button type="button" onClick={() => onDuplicateScenario(s.id)} className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline font-medium cursor-pointer">
                    + {lang === 'fr' ? 'Dupliquer' : 'Duplicate'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* === DEFAULT LAYERS & PRESETS (Overview, Animation, Plans, etc.) === */}
        {(activeModule === 'overview' || activeModule === 'animation' || activeModule === 'plans' || activeModule === 'analytics' || activeModule === 'construction' || activeModule === 'reports' || activeModule === 'settings') && (
          <>
            {activeModule === 'plans' && (
              <button type="button" onClick={onOpenDxfWizard} className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer">
                <Plus className="w-3.5 h-3.5" />
                {lang === 'fr' ? 'Importer DXF / JSON' : 'Import DXF / JSON'}
              </button>
            )}

            <div className="space-y-1">
              <div className="text-[10px] font-semibold tracking-wider studio-ink-muted mb-1">
                {lang === 'fr' ? 'NIVEAUX / ÉTAGES' : 'FLOORS / LEVELS'}
              </div>
              {[...project.levels].sort((a, b) => a.order - b.order).map((lv) => (
                <button
                  key={lv.id}
                  type="button"
                  onClick={() => onJumpToLevel(lv.id)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-[11px] flex items-center justify-between transition-colors cursor-pointer ${
                    lv.id === activeLevelId ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold' : 'studio-ink hover:bg-slate-500/10'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: lv.colorHex }} />
                    <span className="font-mono">{lv.code}</span>
                    <span className="truncate studio-ink-muted font-normal">{lv.name}</span>
                  </span>
                  <span className="font-mono text-[9.5px] studio-ink-muted">{lv.elevationMeters >= 0 ? '+' : ''}{lv.elevationMeters}m</span>
                </button>
              ))}
            </div>

            <div className="border-t studio-border pt-3 space-y-1">
              <div className="text-[10px] font-semibold tracking-wider studio-ink-muted mb-1">
                {lang === 'fr' ? 'CALQUES DE VISIBILITÉ' : 'LAYER VISIBILITY'}
              </div>
              {layerToggles.map((lt) => {
                const on = visibility[lt.key];
                return (
                  <button
                    key={lt.key}
                    type="button"
                    onClick={() => onToggleVisibility(lt.key)}
                    className="w-full px-2 py-1 rounded-md hover:bg-slate-500/10 flex items-center justify-between text-[11px] cursor-pointer"
                  >
                    <span className={on ? 'studio-ink' : 'studio-ink-muted'}>{lang === 'fr' ? lt.fr : lt.en}</span>
                    {on ? <Eye className="w-3.5 h-3.5 text-sky-500" /> : <EyeOff className="w-3.5 h-3.5 studio-ink-muted" />}
                  </button>
                );
              })}
            </div>

            <div className="border-t studio-border pt-3 space-y-1">
              <div className="text-[10px] font-semibold tracking-wider studio-ink-muted mb-1">
                {lang === 'fr' ? 'VUES SAUVEGARDÉES' : 'SAVED PRESETS'}
              </div>
              <div className="flex flex-wrap gap-1">
                {project.layerPresets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onApplyPreset(p.id)}
                    className="px-2 py-1 rounded-md border studio-border studio-surface-alt text-[10px] font-medium studio-ink-2 hover:border-sky-500/50 hover:text-sky-600 cursor-pointer"
                  >
                    {lang === 'fr' ? p.name : (p.nameEn ?? p.name)}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
