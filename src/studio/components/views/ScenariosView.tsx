import React, { useMemo, useState } from 'react';
import { Archive, Copy, GitBranch, Lock, Plus, Trash2 } from 'lucide-react';
import { compareScenarios } from '../../engines/scenarioEngine';
import type { AirportProject, AppLanguage, Scenario, ScenarioOverride } from '../../schema/types';

interface ScenariosViewProps {
  project: AirportProject;
  activeScenarioId: string;
  onSelectScenario: (id: string) => void;
  onDuplicate: (sourceId: string) => void;
  onAddOverride: (scenarioId: string, ov: ScenarioOverride) => void;
  onRemoveOverride: (scenarioId: string, overrideId: string) => void;
  onArchiveScenario: (scenarioId: string) => void;
  lang: AppLanguage;
}

export function ScenariosView({
  project, activeScenarioId, onSelectScenario, onDuplicate,
  onAddOverride, onRemoveOverride, onArchiveScenario, lang,
}: ScenariosViewProps) {
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>(() =>
    project.scenarios.filter((s) => !s.isArchived).slice(0, 4).map((s) => s.id)
  );
  const [ovKind, setOvKind] = useState<ScenarioOverride['kind']>('SCALE_FLOW_RATE');
  const [ovTarget, setOvTarget] = useState('*');
  const [ovValue, setOvValue] = useState('1.25');

  const activeScenario: Scenario = project.scenarios.find((s) => s.id === activeScenarioId) ?? project.scenarios[0];
  const visibleScenarios = project.scenarios.filter((s) => !s.isArchived);

  const comparison = useMemo(
    () => compareScenarios(project, selectedCompareIds.length > 0 ? selectedCompareIds : [activeScenarioId]),
    [project, selectedCompareIds, activeScenarioId]
  );

  const toggleCompare = (id: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  const handleAddOverride = () => {
    if (activeScenario.isReferenceLocked) return;
    const labelMap: Record<string, string> = {
      SCALE_FLOW_RATE: `Flux ${ovTarget} ×${ovValue}`,
      CLOSE_ZONE: `Fermeture zone ${ovTarget}`,
      DISABLE_SEGMENT: `Segment indisponible ${ovTarget}`,
      DISABLE_EQUIPMENT: `Équipement BHS HS ${ovTarget}`,
      SCALE_SEGMENT_CAPACITY: `Capacité segment ${ovTarget} ×${ovValue}`,
    };
    onAddOverride(activeScenario.id, {
      id: `ov-${Date.now().toString(36)}`,
      kind: ovKind,
      targetId: ovTarget,
      value: ovKind.includes('SCALE') ? Number(ovValue) || 1 : undefined,
      label: labelMap[ovKind] ?? ovTarget,
    });
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6 studio-canvas-bg">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
              <GitBranch className="w-5 h-5 text-sky-500" />
              {lang === 'fr' ? 'Scénarios Opérationnels & Comparaison' : 'Operational Scenarios & Comparison'}
            </h1>
            <p className="text-xs studio-ink-muted mt-1">
              {lang === 'fr'
                ? 'Le scénario de référence BASE est verrouillé. Chaque variante applique uniquement des deltas sans altérer le plan ni la base.'
                : 'The BASE reference scenario is locked. Variants apply isolated delta overrides without altering geometry.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onDuplicate(activeScenario.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer shadow-sm"
          >
            <Copy className="w-3.5 h-3.5" />
            {lang === 'fr' ? `Dupliquer ${activeScenario.code}` : `Duplicate ${activeScenario.code}`}
          </button>
        </div>

        {/* Scenario Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {visibleScenarios.map((sc) => {
            const active = sc.id === activeScenarioId;
            const compared = selectedCompareIds.includes(sc.id);
            return (
              <div
                key={sc.id}
                className={`p-4 rounded-2xl border transition-all studio-surface space-y-2 ${active ? 'border-sky-500 ring-2 ring-sky-500/20' : 'studio-border'}`}
              >
                <div className="flex items-center justify-between">
                  <button type="button" onClick={() => onSelectScenario(sc.id)} className="inline-flex items-center gap-1.5 font-mono text-xs font-bold studio-ink cursor-pointer">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: sc.badgeColor ?? '#64748B' }} />
                    {sc.code}
                  </button>
                  <div className="flex items-center gap-1">
                    {sc.isReferenceLocked && (
                      <span title={lang === 'fr' ? 'Scénario référence verrouillé' : 'Locked reference'}>
                        <Lock className="w-3.5 h-3.5 text-emerald-500" />
                      </span>
                    )}
                    {!sc.isReferenceLocked && (
                      <button type="button" onClick={() => onArchiveScenario(sc.id)} title="Archiver" className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer">
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-xs font-semibold studio-ink leading-snug">{sc.name}</div>
                <div className="text-[10.5px] studio-ink-muted leading-snug line-clamp-2">{sc.description}</div>
                <div className="pt-2 border-t studio-border flex items-center justify-between text-[10px]">
                  <label className="inline-flex items-center gap-1.5 studio-ink-2 cursor-pointer">
                    <input type="checkbox" checked={compared} onChange={() => toggleCompare(sc.id)} className="accent-sky-600" />
                    {lang === 'fr' ? 'Comparer' : 'Compare'}
                  </label>
                  <span className="font-mono studio-ink-muted">{sc.overrides.length} deltas</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Comparison Table */}
        <div className="rounded-2xl border studio-border studio-surface overflow-hidden">
          <div className="px-5 py-3.5 border-b studio-border flex items-center justify-between">
            <h2 className="font-display text-sm font-bold studio-ink">
              {lang === 'fr' ? 'Tableau comparatif des variantes' : 'Side-by-side Variant Comparison'}
            </h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
              {lang === 'fr' ? 'INDICATEURS ESTIMÉS' : 'ESTIMATED METRICS'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="studio-surface-alt border-b studio-border text-[10.5px] studio-ink-muted uppercase tracking-wider">
                <tr>
                  <th className="text-left px-4 py-2.5">{lang === 'fr' ? 'Scénario' : 'Scenario'}</th>
                  <th className="text-right px-4 py-2.5">Pax / h</th>
                  <th className="text-right px-4 py-2.5">Bags / h</th>
                  <th className="text-right px-4 py-2.5">Veh / h</th>
                  <th className="text-right px-4 py-2.5">{lang === 'fr' ? 'Temps moy. (s)' : 'Avg time (s)'}</th>
                  <th className="text-right px-4 py-2.5">{lang === 'fr' ? 'Dist. moy. (m)' : 'Avg dist (m)'}</th>
                  <th className="text-right px-4 py-2.5">{lang === 'fr' ? 'Seg. saturés' : 'Overloaded Seg.'}</th>
                  <th className="text-right px-4 py-2.5">{lang === 'fr' ? 'BHS saturés' : 'BHS Sat.'}</th>
                  <th className="text-right px-4 py-2.5">{lang === 'fr' ? 'Croisements' : 'Crossings'}</th>
                </tr>
              </thead>
              <tbody className="divide-y studio-border">
                {comparison.map((row, idx) => (
                  <tr key={row.scenarioId} className={row.scenarioId === activeScenarioId ? 'bg-sky-500/5' : ''}>
                    <td className="px-4 py-3 font-medium studio-ink">
                      <span className="font-mono font-bold">{row.code}</span>
                      {row.isLocked && <Lock className="w-3 h-3 inline ml-1.5 text-emerald-500" />}
                      <div className="text-[10.5px] studio-ink-muted">{row.name}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink">
                      {row.summary.totalPaxPerHour}
                      {idx > 0 && row.deltaPaxVsRef !== 0 && (
                        <span className={`block text-[10px] ${row.deltaPaxVsRef > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                          {row.deltaPaxVsRef > 0 ? `+${row.deltaPaxVsRef}` : row.deltaPaxVsRef}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink">{row.summary.totalBagsPerHour}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink">{row.summary.totalVehiclesPerHour}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink">{row.summary.avgTravelTimeSec ?? 'N/D'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink">{row.summary.avgDistanceMeters ?? 'N/D'}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${row.summary.overloadedSegments.length > 0 ? 'bg-red-500/15 text-red-600 dark:text-red-400' : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'}`}>
                        {row.summary.overloadedSegments.length}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${row.summary.overloadedEquipment.length > 0 ? 'bg-red-500/15 text-red-600 dark:text-red-400' : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'}`}>
                        {row.summary.overloadedEquipment.length}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums studio-ink-2">{row.summary.crossingConflicts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Delta Override Editor */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="font-display text-sm font-bold studio-ink">
                {lang === 'fr' ? `Paramètres & Deltas — ${activeScenario.code}` : `Overrides — ${activeScenario.code}`}
              </h2>
              <p className="text-[11px] studio-ink-muted">
                {activeScenario.isReferenceLocked
                  ? (lang === 'fr' ? 'Scénario de référence verrouillé — dupliquez-le pour modifier des paramètres.' : 'Reference scenario is locked — duplicate it to add overrides.')
                  : (lang === 'fr' ? 'Ajoutez des fermetures temporaires, facteurs de pointe ou pannes équipements.' : 'Add closures, peak multipliers, or equipment outages.')}
              </p>
            </div>
          </div>

          {!activeScenario.isReferenceLocked && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <select value={ovKind} onChange={(e) => { setOvKind(e.target.value as ScenarioOverride['kind']); if (e.target.value === 'SCALE_FLOW_RATE') setOvTarget('*'); else if (e.target.value === 'DISABLE_EQUIPMENT') setOvTarget(project.equipment[0]?.id ?? ''); else if (e.target.value === 'CLOSE_ZONE') setOvTarget(project.zones[0]?.id ?? ''); else setOvTarget(project.segments[0]?.id ?? ''); }} className="studio-input px-2.5 py-1.5">
                <option value="SCALE_FLOW_RATE">Facteur débit flux</option>
                <option value="CLOSE_ZONE">Fermeture zone</option>
                <option value="DISABLE_SEGMENT">Segment indisponible</option>
                <option value="SCALE_SEGMENT_CAPACITY">Réduction capacité segment</option>
                <option value="DISABLE_EQUIPMENT">Équipement BHS HS</option>
              </select>
              {ovKind === 'DISABLE_EQUIPMENT' ? (
                <select value={ovTarget} onChange={(e) => setOvTarget(e.target.value)} className="studio-input px-2.5 py-1.5 font-mono">
                  {project.equipment.map((eq) => <option key={eq.id} value={eq.id}>{eq.code} · {eq.name}</option>)}
                </select>
              ) : ovKind === 'CLOSE_ZONE' ? (
                <select value={ovTarget} onChange={(e) => setOvTarget(e.target.value)} className="studio-input px-2.5 py-1.5 font-mono">
                  {project.zones.map((z) => <option key={z.id} value={z.id}>{z.code} · {z.name}</option>)}
                </select>
              ) : ovKind === 'DISABLE_SEGMENT' || ovKind === 'SCALE_SEGMENT_CAPACITY' ? (
                <select value={ovTarget} onChange={(e) => setOvTarget(e.target.value)} className="studio-input px-2.5 py-1.5 font-mono">
                  {project.segments.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
                </select>
              ) : (
                <input value={ovTarget} onChange={(e) => setOvTarget(e.target.value)} placeholder="* (tous flux)" className="studio-input px-2.5 py-1.5 font-mono" />
              )}
              <input value={ovValue} onChange={(e) => setOvValue(e.target.value)} disabled={!ovKind.includes('SCALE')} placeholder="Multiplicateur (ex. 1.3)" className="studio-input px-2.5 py-1.5 font-mono disabled:opacity-40" />
              <button type="button" onClick={handleAddOverride} className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> {lang === 'fr' ? 'Ajouter delta' : 'Add override'}
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            {activeScenario.overrides.length === 0 ? (
              <div className="text-xs studio-ink-muted italic">{lang === 'fr' ? 'Aucun delta actif — identique au réseau nominal.' : 'No overrides active — nominal network.'}</div>
            ) : (
              activeScenario.overrides.map((ov) => (
                <div key={ov.id} className="px-3 py-2 rounded-lg border studio-border studio-surface-alt flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono font-semibold studio-ink">{ov.kind}</span>
                    <span className="studio-ink-muted ml-2">{ov.label}</span>
                  </div>
                  {!activeScenario.isReferenceLocked && (
                    <button type="button" onClick={() => onRemoveOverride(activeScenario.id, ov.id)} className="p-1 rounded hover:bg-red-500/10 text-red-500 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
