import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { t, type AppLanguage } from '../i18n/translations';
import type { CadDiagnostic, PlanDocument, SyncLogEntry } from '../types/cad';
import { calculatePlanKpis } from '../utils/kpiCalculator';

interface BottomDiagnosticsDrawerProps {
  lang: AppLanguage;
  plan: PlanDocument;
  diagnostics: CadDiagnostic[];
  syncLogs: SyncLogEntry[];
}

export function BottomDiagnosticsDrawer({
  lang,
  plan,
  diagnostics,
  syncLogs,
}: BottomDiagnosticsDrawerProps) {
  const [expanded, setExpanded] = useState(false);
  const [subTab, setSubTab] = useState<'sync' | 'diagnostics'>('sync');
  const kpis = calculatePlanKpis(plan.zones, plan.lots ?? []);

  return (
    <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
      <div className="h-9 px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-xs overflow-x-auto whitespace-nowrap">
          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
            {kpis.totalZones} {t(lang, 'totalZonesLabel')}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
            {kpis.validationCounts.VALIDATED} {t(lang, 'validated')}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-amber-600 dark:text-amber-400 tabular-nums">
            {kpis.validationCounts.TO_VERIFY} {t(lang, 'toVerify')}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-red-600 dark:text-red-400 tabular-nums">
            {kpis.anomalyZoneCount} {t(lang, 'anomaly')}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-slate-700 dark:text-slate-200 tabular-nums">
            {kpis.totalArea.toFixed(1)} m²
          </span>
          <span className="text-slate-300 dark:text-slate-700">|</span>
          <button
            type="button"
            onClick={() => {
              setSubTab('sync');
              setExpanded(true);
            }}
            className={`font-medium cursor-pointer ${
              expanded && subTab === 'sync'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {lang === 'fr' ? 'Journal synchro' : 'Sync Log'} ({syncLogs.length})
          </button>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <button
            type="button"
            onClick={() => {
              setSubTab('diagnostics');
              setExpanded(true);
            }}
            className={`font-medium cursor-pointer ${
              expanded && subTab === 'diagnostics'
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {lang === 'fr' ? 'Diagnostics CAD' : 'CAD Diagnostics'} ({diagnostics.length})
          </button>
          {!expanded && syncLogs[0] && (
            <span className="hidden xl:inline text-slate-400 font-mono truncate max-w-[320px]">
              · {syncLogs[0].action}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-label={expanded ? 'Collapse diagnostics panel' : 'Expand diagnostics panel'}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-500 cursor-pointer shrink-0"
        >
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      {expanded && (
        <div className="h-44 overflow-y-auto border-t border-slate-200 dark:border-slate-800 px-4 py-2 text-xs font-mono">
          {subTab === 'sync' ? (
            syncLogs.length === 0 ? (
              <p className="text-slate-500 py-4">
                {lang === 'fr' ? 'Aucun événement de synchronisation.' : 'No synchronization events logged yet.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-900">
                {syncLogs.map((entry) => (
                  <div key={entry.id} className="py-1.5 flex items-baseline gap-3">
                    <span className="text-slate-400 shrink-0 tabular-nums">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        entry.status === 'CONFLICT'
                          ? 'text-amber-600'
                          : entry.status === 'REJECTED'
                            ? 'text-red-600'
                            : entry.status === 'SUCCESS'
                              ? 'text-emerald-600'
                              : 'text-sky-600'
                      }`}
                    >
                      [{entry.direction}]
                    </span>
                    <span className="text-slate-800 dark:text-slate-200 shrink-0">
                      {entry.action}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 truncate">
                      {entry.details}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : diagnostics.length === 0 ? (
            <p className="text-slate-500 py-4">
              {lang === 'fr' ? 'Aucun avertissement géométrique.' : 'No geometry or extraction warnings reported.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-900">
              {diagnostics.map((d) => (
                <div key={d.id} className="py-1.5 flex items-baseline gap-3">
                  <span
                    className={`uppercase font-semibold shrink-0 ${
                      d.severity === 'error'
                        ? 'text-red-600'
                        : d.severity === 'warning'
                          ? 'text-amber-600'
                          : 'text-sky-600'
                    }`}
                  >
                    {d.severity}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 shrink-0">
                    {d.code}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">{d.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
