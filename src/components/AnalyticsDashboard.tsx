import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { getStatusLabel, t, type AppLanguage } from '../i18n/translations';
import type { PlanDocument, VisualPreferences, ZoneStatus } from '../types/cad';
import { exportWorkbookXlsx, exportZonesCsv } from '../utils/exportTools';
import { calculatePlanKpis } from '../utils/kpiCalculator';
import { getStatusConfig } from '../utils/symbology';

interface AnalyticsDashboardProps {
  lang: AppLanguage;
  plan: PlanDocument;
  prefs: VisualPreferences;
  onChangeKpiMethod: (method: 'weighted' | 'simple') => void;
  onOpenPrintPdf: () => void;
  onSelectZoneAndInspect: (uuid: string) => void;
}

export function AnalyticsDashboard({
  lang,
  plan,
  prefs,
  onChangeKpiMethod,
  onOpenPrintPdf,
  onSelectZoneAndInspect,
}: AnalyticsDashboardProps) {
  const kpis = calculatePlanKpis(plan.zones, plan.lots ?? []);
  const activeProgress =
    prefs.kpiMethod === 'weighted' ? kpis.weightedProgress : kpis.simpleProgress;

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#0B1120] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header + Export Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'analyticsTitle')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {plan.document.name} · {plan.document.units} · {t(lang, 'analyticsSubtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Formula Toggle */}
            <div className="inline-flex items-center p-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-xs">
              <button
                type="button"
                onClick={() => onChangeKpiMethod('weighted')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  prefs.kpiMethod === 'weighted'
                    ? 'bg-slate-900 dark:bg-sky-600 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t(lang, 'methodWeighted')}
              </button>
              <button
                type="button"
                onClick={() => onChangeKpiMethod('simple')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  prefs.kpiMethod === 'simple'
                    ? 'bg-slate-900 dark:bg-sky-600 text-white font-medium'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t(lang, 'methodSimple')}
              </button>
            </div>

            <button
              type="button"
              onClick={() => exportZonesCsv(plan, plan.zones, prefs)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t(lang, 'exportCsv')}</span>
            </button>
            <button
              type="button"
              onClick={() => exportWorkbookXlsx(plan, plan.zones, prefs)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{t(lang, 'exportXlsx')}</span>
            </button>
            <button
              type="button"
              onClick={onOpenPrintPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-sky-500 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{t(lang, 'exportPdf')}</span>
            </button>
          </div>
        </div>

        {/* 4-Column Top KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {prefs.kpiMethod === 'weighted'
                ? t(lang, 'weightedProgress')
                : t(lang, 'methodSimple')}
            </div>
            <div className="mt-1.5 text-2xl font-display font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {activeProgress.toFixed(1)}%
            </div>
            <div className="mt-2 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-600 transition-all duration-300"
                style={{ width: `${Math.min(100, activeProgress)}%` }}
              />
            </div>
          </div>

          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t(lang, 'netArea')} ({plan.zones.length} zones)
            </div>
            <div className="mt-1.5 text-2xl font-display font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {kpis.totalArea.toLocaleString(undefined, { maximumFractionDigits: 2 })} m²
            </div>
            <div className="mt-1.5 text-xs font-mono text-slate-500 tabular-nums">
              {t(lang, 'completedArea')}: {kpis.completedArea.toFixed(1)} m²
            </div>
          </div>

          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {t(lang, 'remainingArea')}
            </div>
            <div className="mt-1.5 text-2xl font-display font-semibold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
              {kpis.remainingArea.toLocaleString(undefined, { maximumFractionDigits: 2 })} m²
            </div>
            <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
              {kpis.statusCounts.COMPLETED + (kpis.statusCounts.HANDED_OVER ?? 0)} {lang === 'fr' ? 'terminées' : 'completed'} · {kpis.statusCounts.IN_PROGRESS} {lang === 'fr' ? 'en cours' : 'active'}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'fr' ? 'Zones en retard / bloquées' : 'Delayed / On-Hold Zones'}
            </div>
            <div className="mt-1.5 text-2xl font-display font-semibold text-red-600 dark:text-red-400 tabular-nums">
              {(kpis.statusCounts.DELAYED ?? 0) + (kpis.statusCounts.ON_HOLD ?? 0)}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 tabular-nums">
              {((kpis.statusAreas.DELAYED ?? 0) + (kpis.statusAreas.ON_HOLD ?? 0)).toFixed(1)} m² · QA {kpis.validationCounts.VALIDATED}/{plan.zones.length}
            </div>
          </div>
        </div>

        {/* Category & Status Distribution */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Métré & Avancement par catégorie' : 'Quantity Takeoff by Category'}
              </h2>
              <span className="text-xs font-mono text-slate-500">
                {prefs.kpiMethod === 'weighted' ? 'Σ(S × %) / ΣS' : 'Σ(%) / N'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/50">
                    <th className="text-left font-medium px-4 py-2.5">{lang === 'fr' ? 'Catégorie' : 'Category'}</th>
                    <th className="text-right font-medium px-4 py-2.5">Zones</th>
                    <th className="text-right font-medium px-4 py-2.5">{t(lang, 'netArea')}</th>
                    <th className="text-right font-medium px-4 py-2.5">{lang === 'fr' ? 'Part' : 'Share'}</th>
                    <th className="text-right font-medium px-4 py-2.5">{lang === 'fr' ? 'Avancement' : 'Progress'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                  {kpis.byCategory.map((cat) => {
                    const share = kpis.totalArea > 0 ? (cat.totalArea / kpis.totalArea) * 100 : 0;
                    const pct =
                      prefs.kpiMethod === 'weighted' ? cat.weightedProgress : cat.simpleProgress;
                    return (
                      <tr key={cat.key} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          {cat.key}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                          {cat.count}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                          {cat.totalArea.toFixed(2)} m²
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                          {share.toFixed(1)}%
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-2 justify-end">
                            <div className="w-20 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div className="h-full bg-sky-600" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="font-mono font-medium text-slate-800 dark:text-slate-200 w-11 text-right tabular-nums">
                              {pct.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Area Distribution by Status */}
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr' ? 'Répartition des surfaces par statut' : 'Area Distribution by Status'}
            </h2>
            <div className="space-y-2.5">
              {prefs.customStatuses.map((st) => {
                const area = kpis.statusAreas[st.id as ZoneStatus] ?? 0;
                const count = kpis.statusCounts[st.id as ZoneStatus] ?? 0;
                if (count === 0 && st.isCustom) return null;
                const pct = kpis.totalArea > 0 ? (area / kpis.totalArea) * 100 : 0;
                return (
                  <div key={st.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {getStatusLabel(st, lang)} ({count})
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        {area.toFixed(1)} m² · {pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: st.fillHex }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Work Lots & Contractors Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Avancement par Lot' : 'Progress by Work Lot'}
              </h2>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                {kpis.byLot.map((lot) => (
                  <tr key={lot.key} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                      {lot.key}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                      {lot.count} zones
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {lot.totalArea.toFixed(1)} m²
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                      {(prefs.kpiMethod === 'weighted'
                        ? lot.weightedProgress
                        : lot.simpleProgress
                      ).toFixed(1)}
                      %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Avancement par Entreprise' : 'Progress by Contractor'}
              </h2>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                {kpis.byContractor.map((con) => (
                  <tr key={con.key} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                      {con.key}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                      {con.completedCount}/{con.count}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {con.totalArea.toFixed(1)} m²
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                      {(prefs.kpiMethod === 'weighted'
                        ? con.weightedProgress
                        : con.simpleProgress
                      ).toFixed(1)}
                      %
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Complete CAD Entity Ledger */}
        <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr' ? 'Registre complet des entités CAD' : 'Complete CAD Entity Ledger'}
            </h2>
            <span className="text-xs text-slate-500">
              {lang === 'fr' ? 'Cliquer une ligne pour localiser sur le plan SVG' : 'Click row to locate in SVG plan'}
            </span>
          </div>
          <div className="overflow-x-auto max-h-[340px]">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2">Code</th>
                  <th className="text-left font-medium px-4 py-2">Handle</th>
                  <th className="text-left font-medium px-4 py-2">Lot</th>
                  <th className="text-left font-medium px-4 py-2">{t(lang, 'layer')}</th>
                  <th className="text-right font-medium px-4 py-2">{t(lang, 'netArea')}</th>
                  <th className="text-right font-medium px-4 py-2">{t(lang, 'perimeter')}</th>
                  <th className="text-left font-medium px-4 py-2">{t(lang, 'statusField')}</th>
                  <th className="text-right font-medium px-4 py-2">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                {plan.zones.map((z) => {
                  const cfg = getStatusConfig(z.metadata.status, prefs.customStatuses);
                  return (
                    <tr
                      key={z.uuid}
                      onClick={() => onSelectZoneAndInspect(z.uuid)}
                      className="hover:bg-sky-50/50 dark:hover:bg-sky-950/30 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {z.code}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-500">#{z.handle}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                        {z.metadata.lot}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-600 dark:text-slate-400">
                        {z.layer}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {z.area.toFixed(2)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {z.perimeter.toFixed(2)}
                      </td>
                      <td className="px-4 py-2 font-medium" style={{ color: cfg.textHex }}>
                        {getStatusLabel(cfg, lang, true)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {z.metadata.progress}%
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
