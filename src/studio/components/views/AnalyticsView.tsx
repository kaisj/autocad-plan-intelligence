import React, { useMemo } from 'react';
import { AlertTriangle, BarChart3, Info } from 'lucide-react';
import { computeProjectAnalytics } from '../../engines/analyticsEngine';
import type { AirportProject, AppLanguage } from '../../schema/types';

interface AnalyticsViewProps {
  project: AirportProject;
  activeScenarioId: string;
  lang: AppLanguage;
}

export function AnalyticsView({ project, activeScenarioId, lang }: AnalyticsViewProps) {
  const data = useMemo(() => computeProjectAnalytics(project, activeScenarioId), [project, activeScenarioId]);
  const maxCatArea = Math.max(1, ...data.byCategory.map((c) => c.areaMeters2));
  const scn = project.scenarios.find((s) => s.id === activeScenarioId);

  return (
    <div className="flex-1 overflow-y-auto p-6 studio-canvas-bg">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-sky-500" />
              {lang === 'fr' ? 'Capacités, Surfaces & Analytics' : 'Capacity, Areas & Analytics'}
            </h1>
            <p className="text-xs studio-ink-muted mt-1">
              {lang === 'fr' ? `Scénario actif : ${scn?.code ?? 'BASE'} — Formules explicites, aucune capacité réglementaire inventée.` : `Active scenario: ${scn?.code ?? 'BASE'} — Transparent formulas, no fabricated regulatory capacities.`}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-[10.5px] font-mono font-semibold">
            {project.isDemoData ? (lang === 'fr' ? 'SIMULATION SUR DONNÉES DÉMO' : 'DEMO DATA SIMULATION') : (lang === 'fr' ? 'DONNÉES PROJET' : 'PROJECT DATA')}
          </span>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: lang === 'fr' ? 'Surface Totale Zonée' : 'Total Zoned Area', val: `${data.totalAreaM2.toLocaleString('fr-FR')} m²`, sub: `${data.totalZones} zones` },
            { label: lang === 'fr' ? 'Débit Passagers' : 'Pax Throughput', val: `${data.passengerAnalysis.totalHourlyPax} pax/h`, sub: data.passengerAnalysis.avgTravelTimeSec ? `~${data.passengerAnalysis.avgTravelTimeSec}s moy.` : 'N/D' },
            { label: lang === 'fr' ? 'Débit Bagages BHS' : 'BHS Throughput', val: `${data.bhsAnalysis.totalHourlyBags} bags/h`, sub: `${data.bhsAnalysis.saturatedEquipment.length} alerte(s)` },
            { label: lang === 'fr' ? 'Débit Véhicules' : 'Vehicle Flow', val: `${data.totalVehicleHourly} veh/h`, sub: `${data.crossingCount} croisement(s)` },
            { label: lang === 'fr' ? 'Zones sans capacité' : 'Missing Capacity', val: `${data.zonesWithoutCapacity}`, sub: `${data.unclassifiedZones} non classée(s)` },
          ].map((k) => (
            <div key={k.label} className="p-4 rounded-2xl border studio-border studio-surface">
              <div className="text-[10.5px] studio-ink-muted">{k.label}</div>
              <div className="font-mono text-lg font-bold studio-ink mt-1 tabular-nums">{k.val}</div>
              <div className="text-[10px] font-mono studio-ink-muted mt-0.5">{k.sub}</div>
            </div>
          ))}
        </div>

        {/* Domain Breakdown + Level Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Répartition des surfaces par domaine' : 'Area by Functional Domain'}</h2>
            {/* Stacked proportion bar */}
            <div className="h-3.5 rounded-full overflow-hidden flex bg-slate-500/10">
              {data.byDomain.map((d) => (
                <div key={d.domain} style={{ width: `${d.sharePct}%`, backgroundColor: d.colorHex }} title={`${d.labelFr}: ${d.sharePct}%`} />
              ))}
            </div>
            <div className="space-y-2 pt-1">
              {data.byDomain.map((d) => (
                <div key={d.domain} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 studio-ink">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: d.colorHex }} />
                    {lang === 'fr' ? d.labelFr : d.labelEn}
                    <span className="text-[10px] font-mono studio-ink-muted">({d.zoneCount})</span>
                  </span>
                  <span className="font-mono tabular-nums studio-ink font-semibold">
                    {d.areaMeters2.toLocaleString('fr-FR')} m² <span className="studio-ink-muted font-normal">({d.sharePct}%)</span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Surface par niveau / étage' : 'Area by Floor / Level'}</h2>
            <div className="space-y-2.5">
              {data.byLevel.map((lv) => {
                const pct = data.totalAreaM2 > 0 ? Math.round((lv.areaMeters2 / data.totalAreaM2) * 100) : 0;
                return (
                  <div key={lv.levelId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium studio-ink"><span className="font-mono font-bold mr-1.5">{lv.code}</span>{lv.name}</span>
                      <span className="font-mono tabular-nums studio-ink-2">{lv.areaMeters2.toLocaleString('fr-FR')} m² ({lv.zoneCount})</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-500/10 overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: lv.colorHex }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Segment Utilization + BHS Equipment Loads */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Charge des segments passagers' : 'Passenger Segment Utilization'}</h2>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {data.passengerAnalysis.segmentLoads.map((s) => {
                const barCol = s.status === 'OVERLOADED' ? '#EF4444' : s.status === 'WARNING' ? '#F59E0B' : s.status === 'INSUFFICIENT_DATA' ? '#94A3B8' : '#10B981';
                return (
                  <div key={s.segmentId} className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between font-mono">
                      <span className="studio-ink font-semibold">{s.code}</span>
                      <span style={{ color: barCol }} className="tabular-nums font-semibold">
                        {s.loadPaxPerHour} / {s.capacityPaxPerHour ?? 'N/D'} pax/h {s.utilizationPct !== null ? `(${s.utilizationPct}%)` : ''}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-500/10 overflow-hidden">
                      <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, s.utilizationPct ?? 0)}%`, backgroundColor: barCol }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Charge équipements BHS' : 'BHS Equipment Utilization'}</h2>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {data.bhsAnalysis.equipmentLoads.map((e) => {
                const barCol = e.health === 'BLOCKED' || e.health === 'SATURATED' ? '#EF4444' : e.health === 'WARNING' ? '#F59E0B' : e.health === 'INSUFFICIENT_DATA' ? '#94A3B8' : '#06B6D4';
                return (
                  <div key={e.equipmentId} className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between font-mono">
                      <span className="studio-ink font-semibold">{e.code} <span className="studio-ink-muted font-normal">{e.health === 'BLOCKED' ? '(HS)' : ''}</span></span>
                      <span style={{ color: barCol }} className="tabular-nums font-semibold">
                        {e.loadBagsPerHour} / {e.capacityBagsPerHour ?? 'N/D'} bags/h {e.utilizationPct !== null ? `(${e.utilizationPct}%)` : ''}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-500/10 overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${Math.min(100, e.utilizationPct ?? 0)}%`, backgroundColor: barCol }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Category Histogram */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
          <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Surface par catégorie fonctionnelle (m²)' : 'Area by Functional Category (m²)'}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
            {data.byCategory.map((c) => (
              <div key={c.categoryId} className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="studio-ink truncate">{c.code} · {c.name}</span>
                  <span className="font-mono studio-ink-2 tabular-nums ml-2 shrink-0">{c.areaMeters2.toFixed(0)} m²</span>
                </div>
                <div className="h-2 rounded-full bg-slate-500/10 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${(c.areaMeters2 / maxCatArea) * 100}%`, backgroundColor: c.colorHex }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Explicit Formulas & Warnings */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-2.5">
            <h3 className="text-xs font-bold studio-ink flex items-center gap-1.5"><Info className="w-4 h-4 text-sky-500" /> {lang === 'fr' ? 'Formules & Hypothèses documentées' : 'Documented Formulas & Assumptions'}</h3>
            {data.documentedFormulas.map((f) => (
              <div key={f.metric} className="p-2.5 rounded-lg studio-surface-alt border studio-border text-[11px]">
                <div className="font-semibold studio-ink">{f.metric}</div>
                <div className="font-mono text-[10px] text-sky-600 dark:text-sky-400 mt-0.5">{f.formula}</div>
                <div className="studio-ink-muted mt-0.5">{f.note}</div>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-2.5">
            <h3 className="text-xs font-bold studio-ink flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 text-amber-500" /> {lang === 'fr' ? 'Hypothèses & Données manquantes signalées' : 'Active Assumptions & Missing Data'}</h3>
            <ul className="space-y-1.5 text-[11px] studio-ink-2">
              {data.passengerAnalysis.globalAssumptions.map((a, i) => <li key={i}>• {a}</li>)}
              {data.passengerAnalysis.insufficientDataWarnings.length === 0 && (
                <li className="text-emerald-600 dark:text-emerald-400">✓ {lang === 'fr' ? 'Tous les segments passagers utilisés possèdent une capacité renseignée.' : 'All active passenger segments have declared capacities.'}</li>
              )}
              {data.passengerAnalysis.insufficientDataWarnings.map((w, i) => <li key={`w-${i}`} className="text-amber-700 dark:text-amber-300">⚠ {w}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
