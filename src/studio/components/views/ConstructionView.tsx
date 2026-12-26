import React, { useMemo, useState } from 'react';
import { HardHat, Search } from 'lucide-react';
import { computeConstructionSummary, isRecordOverdue } from '../../engines/constructionProgressEngine';
import type { AirportProject, AppLanguage, ProgressRecord } from '../../schema/types';

interface ConstructionViewProps {
  project: AirportProject;
  onUpdateProgress: (zoneId: string, patch: Partial<ProgressRecord>) => void;
  onOpenZoneOnPlan: (zoneId: string, levelId: string) => void;
  lang: AppLanguage;
}

export function ConstructionView({ project, onUpdateProgress, onOpenZoneOnPlan, lang }: ConstructionViewProps) {
  const [lotFilter, setLotFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [query, setQuery] = useState('');

  const summary = useMemo(
    () => computeConstructionSummary(project.zones, project.lots, project.progressRecords, project.constructionStatuses),
    [project.zones, project.lots, project.progressRecords, project.constructionStatuses]
  );

  const recByZone = useMemo(() => new Map(project.progressRecords.map((r) => [r.zoneId, r])), [project.progressRecords]);
  const lotById = useMemo(() => new Map(project.lots.map((l) => [l.id, l])), [project.lots]);
  const lvById = useMemo(() => new Map(project.levels.map((l) => [l.id, l])), [project.levels]);
  const today = new Date().toISOString().slice(0, 10);

  const rows = project.zones.filter((z) => {
    const rec = recByZone.get(z.id);
    if (lotFilter !== 'ALL' && (z.lotId ?? 'lot-unassigned') !== lotFilter) return false;
    if (statusFilter !== 'ALL' && (rec?.status ?? 'NOT_STARTED') !== statusFilter) return false;
    if (query.trim() && !`${z.code} ${z.name} ${rec?.contractor ?? ''}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="flex-1 overflow-y-auto p-6 studio-canvas-bg">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
            <HardHat className="w-5 h-5 text-emerald-500" />
            {lang === 'fr' ? 'Suivi de l’Avancement des Travaux' : 'Construction Progress Tracking'}
          </h1>
          <p className="text-xs studio-ink-muted mt-1">
            {lang === 'fr'
              ? 'Domaine métier indépendant relié au zonage par zoneId. Palette chantier dissociée des flux Landside / Airside / BHS.'
              : 'Independent construction domain referencing zones by ID. Dedicated status palette isolated from circulation flows.'}
          </p>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {[
            { label: lang === 'fr' ? 'Moy. Pondérée (m²)' : 'Area-Weighted %', val: `${summary.weightedAveragePct}%`, color: 'text-emerald-600 dark:text-emerald-400' },
            { label: lang === 'fr' ? 'Moy. Simple' : 'Simple Avg %', val: `${summary.simpleAveragePct}%`, color: 'studio-ink' },
            { label: lang === 'fr' ? 'Terminées' : 'Completed', val: `${summary.completedZones}/${summary.totalZones}`, color: 'studio-ink' },
            { label: lang === 'fr' ? 'En cours' : 'In Progress', val: `${summary.inProgressZones}`, color: 'text-sky-600 dark:text-sky-400' },
            { label: lang === 'fr' ? 'En retard' : 'Overdue', val: `${summary.delayedZones}`, color: summary.delayedZones > 0 ? 'text-red-600 dark:text-red-400' : 'studio-ink' },
            { label: lang === 'fr' ? 'Surface exécutée' : 'Executed Area', val: `${summary.executedAreaM2.toLocaleString('fr-FR')} m²`, color: 'studio-ink' },
          ].map((k) => (
            <div key={k.label} className="p-3.5 rounded-2xl border studio-border studio-surface">
              <div className="text-[10px] studio-ink-muted">{k.label}</div>
              <div className={`font-mono text-lg font-bold mt-1 tabular-nums ${k.color}`}>{k.val}</div>
            </div>
          ))}
        </div>

        {/* By Lot & By Contractor */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-2.5">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Avancement par Lot' : 'Progress by Lot'}</h2>
            {summary.byLot.map((l) => (
              <div key={l.lotId} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="studio-ink font-medium truncate flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: l.colorHex }} />
                    {l.code} · {l.name}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums studio-ink font-semibold">
                    {l.weightedAvgPct}% <span className="studio-ink-muted font-normal">({l.executedAreaM2}/{l.totalAreaM2} m²)</span>
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-500/10 overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${l.weightedAvgPct}%`, backgroundColor: l.colorHex }} />
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-2.5">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Avancement par Entreprise' : 'Progress by Contractor'}</h2>
            {summary.byContractor.map((c) => (
              <div key={c.contractor} className="flex items-center justify-between text-xs py-1.5 border-b studio-border last:border-0">
                <div>
                  <div className="font-medium studio-ink">{c.contractor}</div>
                  <div className="text-[10px] font-mono studio-ink-muted">{c.zoneCount} zones · {c.totalAreaM2} m² {c.delayedCount > 0 ? `· ${c.delayedCount} retard` : ''}</div>
                </div>
                <span className="font-mono font-bold studio-ink tabular-nums">{c.weightedAvgPct}%</span>
              </div>
            ))}
          </div>
        </div>

        {/* Editable Zone Progress Table */}
        <div className="rounded-2xl border studio-border studio-surface overflow-hidden">
          <div className="px-4 py-3 border-b studio-border flex items-center justify-between flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 studio-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={lang === 'fr' ? 'Rechercher zone ou entreprise...' : 'Search zone or contractor...'} className="studio-input w-full pl-8 pr-2.5 py-1.5" />
            </div>
            <div className="flex items-center gap-2">
              <select value={lotFilter} onChange={(e) => setLotFilter(e.target.value)} className="studio-input px-2.5 py-1.5">
                <option value="ALL">{lang === 'fr' ? 'Tous les lots' : 'All lots'}</option>
                {project.lots.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
              </select>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="studio-input px-2.5 py-1.5">
                <option value="ALL">{lang === 'fr' ? 'Tous statuts' : 'All statuses'}</option>
                {project.constructionStatuses.map((s) => <option key={s.id} value={s.id}>{lang === 'fr' ? s.labelFr : s.labelEn}</option>)}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-xs">
              <thead className="studio-surface-alt border-b studio-border text-[10px] uppercase tracking-wider studio-ink-muted sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2">Zone</th>
                  <th className="text-left px-3 py-2">Niv.</th>
                  <th className="text-left px-3 py-2">Lot</th>
                  <th className="text-right px-3 py-2">m²</th>
                  <th className="text-left px-3 py-2">{lang === 'fr' ? 'Statut' : 'Status'}</th>
                  <th className="text-right px-3 py-2">%</th>
                  <th className="text-left px-3 py-2">{lang === 'fr' ? 'Entreprise' : 'Contractor'}</th>
                  <th className="text-left px-3 py-2">{lang === 'fr' ? 'Échéance' : 'Due'}</th>
                </tr>
              </thead>
              <tbody className="divide-y studio-border">
                {rows.map((z) => {
                  const rec = recByZone.get(z.id);
                  const overdue = isRecordOverdue(rec, today);
                  const lot = lotById.get(z.lotId ?? '');
                  return (
                    <tr key={z.id} className="hover:bg-slate-500/5">
                      <td className="px-3 py-2">
                        <button type="button" onClick={() => onOpenZoneOnPlan(z.id, z.levelId)} className="text-left hover:text-sky-600 cursor-pointer">
                          <span className="font-mono font-bold studio-ink">{z.code}</span>
                          <span className="block text-[10px] studio-ink-muted truncate max-w-[190px]">{z.name}</span>
                        </button>
                      </td>
                      <td className="px-3 py-2 font-mono text-[10.5px] studio-ink-muted">{lvById.get(z.levelId)?.code}</td>
                      <td className="px-3 py-2 text-[10.5px] studio-ink-2">{lot?.code ?? '—'}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums studio-ink-2">{z.areaMeters2.toFixed(0)}</td>
                      <td className="px-3 py-2">
                        <select value={rec?.status ?? 'NOT_STARTED'} onChange={(e) => onUpdateProgress(z.id, { status: e.target.value })} className="studio-input px-2 py-1 text-[10.5px]">
                          {project.constructionStatuses.map((s) => <option key={s.id} value={s.id}>{lang === 'fr' ? s.labelFr : s.labelEn}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number" min={0} max={100}
                          value={rec?.percentComplete ?? 0}
                          onChange={(e) => onUpdateProgress(z.id, { percentComplete: Math.max(0, Math.min(100, Number(e.target.value))) })}
                          className="studio-input w-16 px-2 py-1 text-right font-mono text-[11px]"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          value={rec?.contractor ?? ''}
                          onChange={(e) => onUpdateProgress(z.id, { contractor: e.target.value })}
                          className="studio-input w-36 px-2 py-1 text-[11px]"
                        />
                      </td>
                      <td className={`px-3 py-2 font-mono text-[10.5px] tabular-nums ${overdue ? 'text-red-600 dark:text-red-400 font-bold' : 'studio-ink-muted'}`}>
                        {rec?.plannedEnd ?? '—'} {overdue ? '⚠' : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
