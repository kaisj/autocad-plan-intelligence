import { Printer, X } from 'lucide-react';
import { t, type AppLanguage } from '../i18n/translations';
import type { PlanDocument, VisualPreferences, ZoneEntity } from '../types/cad';
import { calculatePlanKpis } from '../utils/kpiCalculator';
import { buildDynamicLegend, resolveZoneVisualStyle } from '../utils/symbology';

interface PrintPdfModalProps {
  open: boolean;
  lang: AppLanguage;
  plan: PlanDocument;
  zones: ZoneEntity[];
  prefs: VisualPreferences;
  onClose: () => void;
}

export function PrintPdfModal({
  open,
  lang,
  plan,
  zones,
  prefs,
  onClose,
}: PrintPdfModalProps) {
  if (!open) return null;

  const vb = plan.viewBox;
  const kpis = calculatePlanKpis(zones, plan.lots ?? []);
  const legend = buildDynamicLegend(zones, prefs.symbologyMode, plan, prefs, false);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4 kjl-print-overlay"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-5xl max-h-[92vh] bg-white text-slate-900 rounded-lg shadow-2xl flex flex-col overflow-hidden kjl-print-container">
        {/* Non-printed toolbar */}
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 kjl-no-print">
          <div className="text-sm font-semibold">
            {lang === 'fr'
              ? 'Aperçu mise en page PDF vectorielle (Cartouche + Plan + Légende + Synthèse)'
              : 'Vector PDF Print Layout Preview (Title Block + Plan + Legend + Summary)'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{lang === 'fr' ? 'Imprimer / Enregistrer en PDF' : 'Print / Save PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Architectural Sheet */}
        <div className="p-6 overflow-y-auto space-y-5 kjl-print-sheet bg-white text-slate-900">
          {/* Title Block / Cartouche */}
          <div className="border-2 border-slate-900 p-4 grid grid-cols-4 gap-4 text-xs">
            <div className="col-span-2">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {lang === 'fr' ? 'Projet / Plan de référence' : 'Project / Source Drawing'}
              </div>
              <div className="font-display text-base font-bold text-slate-900">
                {plan.projectName}
              </div>
              <div className="font-mono text-slate-600 mt-0.5">{plan.document.name}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {lang === 'fr' ? 'Avancement global' : 'Global Progress'}
              </div>
              <div className="text-lg font-bold font-mono tabular-nums">
                {kpis.weightedProgress.toFixed(1)}%
              </div>
              <div className="text-slate-500 font-mono tabular-nums">
                {kpis.totalArea.toFixed(1)} m² · {zones.length} zones
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {lang === 'fr' ? 'Révision & Unités' : 'Revision & Units'}
              </div>
              <div className="font-mono font-semibold">
                Rev {plan.document.revision} · {plan.document.units}
              </div>
              <div className="text-slate-500 font-mono">
                {new Date().toLocaleDateString()}
              </div>
            </div>
          </div>

          {/* Vector Plan + Legend */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-start">
            <div className="md:col-span-3 border border-slate-300 rounded p-2 bg-slate-50">
              <svg
                viewBox={`${vb.minX} ${vb.minY} ${vb.width} ${vb.height}`}
                className="w-full h-[360px]"
              >
                {plan.backgroundEntities.map((bg) =>
                  bg.d ? (
                    <path
                      key={bg.id}
                      d={bg.d}
                      fill={bg.fill ?? 'none'}
                      stroke={bg.stroke}
                      strokeWidth={Math.max(0.15, bg.strokeWidth * 0.7)}
                      opacity={0.5}
                    />
                  ) : null
                )}
                {zones.map((z) => {
                  const style = resolveZoneVisualStyle(z, prefs.symbologyMode, plan, prefs, false);
                  return (
                    <g key={z.uuid}>
                      <path
                        d={z.geometry.d}
                        fill={style.fillHex}
                        fillOpacity={0.75}
                        fillRule={z.geometry.fillRule}
                        stroke={style.strokeHex}
                        strokeWidth={Math.max(0.2, vb.width * 0.0014)}
                      />
                      <text
                        x={z.centroid.x}
                        y={-z.centroid.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize={Math.max(1.4, vb.width * 0.0075)}
                        fontFamily="monospace"
                        fill="#0F172A"
                      >
                        {z.code}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="border border-slate-300 rounded p-3 space-y-2 text-[11px]">
              <div className="font-semibold border-b border-slate-200 pb-1">
                {t(lang, 'legendTitle')}
              </div>
              <div className="space-y-1.5">
                {legend.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: item.colorHex }}
                      />
                      <span className="truncate">{item.label}</span>
                    </div>
                    <span className="font-mono text-slate-600 shrink-0 tabular-nums">
                      {item.count} · {item.totalArea.toFixed(0)}m²
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Lots Summary Table */}
          <div className="border border-slate-300 rounded overflow-hidden">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-100 border-b border-slate-300">
                <tr>
                  <th className="text-left px-3 py-1.5">{lang === 'fr' ? 'Lot' : 'Lot'}</th>
                  <th className="text-right px-3 py-1.5">Zones</th>
                  <th className="text-right px-3 py-1.5">{lang === 'fr' ? 'Surface (m²)' : 'Area (m²)'}</th>
                  <th className="text-right px-3 py-1.5">{lang === 'fr' ? 'Avancement pondéré' : 'Weighted Progress'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {kpis.byLot.map((l) => (
                  <tr key={l.key}>
                    <td className="px-3 py-1.5 font-medium">{l.key}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{l.count}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums">{l.totalArea.toFixed(2)}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">
                      {l.weightedProgress.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
