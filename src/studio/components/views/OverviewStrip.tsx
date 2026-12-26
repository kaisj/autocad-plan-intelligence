import React, { useMemo } from 'react';
import { computeProjectAnalytics } from '../../engines/analyticsEngine';
import { computeConstructionSummary } from '../../engines/constructionProgressEngine';
import type { AirportProject, AppLanguage, ModuleId } from '../../schema/types';

interface OverviewStripProps {
  project: AirportProject;
  activeScenarioId: string;
  onNavigate: (m: ModuleId) => void;
  lang: AppLanguage;
}

export function OverviewStrip({ project, activeScenarioId, onNavigate, lang }: OverviewStripProps) {
  const analytics = useMemo(() => computeProjectAnalytics(project, activeScenarioId), [project, activeScenarioId]);
  const progress = useMemo(
    () => computeConstructionSummary(project.zones, project.lots, project.progressRecords, project.constructionStatuses),
    [project.zones, project.lots, project.progressRecords, project.constructionStatuses]
  );

  const cards = [
    { label: lang === 'fr' ? 'Niveaux / Zones' : 'Levels / Zones', val: `${project.levels.length} · ${analytics.totalZones}`, sub: `${analytics.totalAreaM2.toLocaleString('fr-FR')} m²`, mod: 'zoning' as ModuleId },
    { label: lang === 'fr' ? 'Flux Passagers' : 'Passenger Flow', val: `${analytics.passengerAnalysis.totalHourlyPax} pax/h`, sub: `${project.passengerFlows.length} flux`, mod: 'passenger-flow' as ModuleId },
    { label: lang === 'fr' ? 'Système BHS' : 'BHS System', val: `${analytics.bhsAnalysis.totalHourlyBags} bags/h`, sub: `${project.equipment.length} équip.`, mod: 'bhs' as ModuleId },
    { label: lang === 'fr' ? 'Chantier (Pond.)' : 'Progress (Wgt.)', val: `${progress.weightedAveragePct}%`, sub: `${progress.delayedZones} retard(s)`, mod: 'construction' as ModuleId },
  ];

  return (
    <div className="shrink-0 border-b studio-border studio-surface-alt px-3 py-2 flex items-center gap-2 overflow-x-auto">
      {cards.map((c) => (
        <button
          key={c.label}
          type="button"
          onClick={() => onNavigate(c.mod)}
          className="px-3 py-1.5 rounded-xl border studio-border studio-surface hover:border-sky-500/50 transition-colors cursor-pointer text-left shrink-0 flex items-center gap-3"
        >
          <div>
            <div className="text-[9.5px] font-semibold tracking-wider uppercase studio-ink-muted">{c.label}</div>
            <div className="font-mono text-sm font-bold studio-ink tabular-nums leading-tight">{c.val}</div>
          </div>
          <span className="text-[10px] font-mono studio-ink-muted">{c.sub}</span>
        </button>
      ))}
    </div>
  );
}
