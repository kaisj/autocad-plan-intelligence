import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, Wrench } from 'lucide-react';
import { getValidationLabel, t, type AppLanguage } from '../i18n/translations';
import type { PlanDocument, ValidationStatus, ZoneEntity } from '../types/cad';

interface AnomaliesValidationViewProps {
  lang: AppLanguage;
  plan: PlanDocument;
  onResolveZone: (
    uuid: string,
    payload: {
      selectedCode?: string;
      manualName?: string;
      closeContour?: boolean;
      validationStatus?: ValidationStatus;
    }
  ) => Promise<void>;
  onBatchValidate: (uuids: string[], status: ValidationStatus) => Promise<void>;
  onLocateZone: (uuid: string) => void;
}

export function AnomaliesValidationView({
  lang,
  plan,
  onResolveZone,
  onBatchValidate,
  onLocateZone,
}: AnomaliesValidationViewProps) {
  const [filterState, setFilterState] = useState<'ALL' | 'WITH_ANOMALIES' | ValidationStatus>('WITH_ANOMALIES');
  const [manualEdits, setManualEdits] = useState<Record<string, { code: string; name: string }>>({});
  const [busyUuid, setBusyUuid] = useState<string | null>(null);

  const counts = useMemo(() => {
    let validated = 0;
    let toVerify = 0;
    let anomaly = 0;
    let withIssues = 0;
    for (const z of plan.zones) {
      if (z.validationStatus === 'VALIDATED') validated++;
      else if (z.validationStatus === 'ANOMALY') anomaly++;
      else toVerify++;
      if ((z.anomalies?.filter((a) => !a.resolved).length ?? 0) > 0) withIssues++;
    }
    return { validated, toVerify, anomaly, withIssues };
  }, [plan.zones]);

  const filteredZones = useMemo(() => {
    return plan.zones.filter((z) => {
      const hasIssues = (z.anomalies?.filter((a) => !a.resolved).length ?? 0) > 0;
      if (filterState === 'WITH_ANOMALIES') {
        return hasIssues || z.validationStatus !== 'VALIDATED';
      }
      if (filterState === 'ALL') return true;
      return (z.validationStatus ?? 'TO_VERIFY') === filterState;
    });
  }, [plan.zones, filterState]);

  const handleApplyManual = async (z: ZoneEntity) => {
    const edit = manualEdits[z.uuid];
    setBusyUuid(z.uuid);
    try {
      await onResolveZone(z.uuid, {
        selectedCode: edit?.code || z.code,
        manualName: edit?.name || z.name,
        validationStatus: 'VALIDATED',
      });
    } finally {
      setBusyUuid(null);
    }
  };

  const handleCloseContour = async (z: ZoneEntity) => {
    setBusyUuid(z.uuid);
    try {
      await onResolveZone(z.uuid, {
        closeContour: true,
        validationStatus: 'VALIDATED',
      });
    } finally {
      setBusyUuid(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#0B1120] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'anomaliesTitle')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t(lang, 'anomaliesSubtitle')}
            </p>
          </div>
          <button
            type="button"
            disabled={counts.toVerify === 0}
            onClick={() => {
              const target = plan.zones
                .filter(
                  (z) =>
                    z.validationStatus === 'TO_VERIFY' &&
                    (z.anomalies?.filter((a) => !a.resolved && a.severity === 'critical').length ?? 0) === 0
                )
                .map((z) => z.uuid);
              if (target.length > 0) onBatchValidate(target, 'VALIDATED');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {lang === 'fr' ? 'Valider zones sans erreur critique' : 'Validate Non-Critical Zones'}
            </span>
          </button>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500">{t(lang, 'validated')}</div>
            <div className="mt-1 text-2xl font-display font-semibold text-emerald-600 tabular-nums">
              {counts.validated}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500">{t(lang, 'toVerify')}</div>
            <div className="mt-1 text-2xl font-display font-semibold text-amber-600 tabular-nums">
              {counts.toVerify}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500">{t(lang, 'anomaly')}</div>
            <div className="mt-1 text-2xl font-display font-semibold text-red-600 tabular-nums">
              {counts.anomaly}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="text-xs text-slate-500">
              {lang === 'fr' ? 'Zones avec alertes QA' : 'Zones with QA Alerts'}
            </div>
            <div className="mt-1 text-2xl font-display font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {counts.withIssues}
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              { id: 'WITH_ANOMALIES', label: lang === 'fr' ? 'À traiter / Anomalies' : 'Action Needed' },
              { id: 'TO_VERIFY', label: t(lang, 'toVerify') },
              { id: 'ANOMALY', label: t(lang, 'anomaly') },
              { id: 'VALIDATED', label: t(lang, 'validated') },
              { id: 'ALL', label: lang === 'fr' ? 'Toutes les zones' : 'All Zones' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterState(tab.id)}
              className={`px-3 py-1.5 rounded border cursor-pointer ${
                filterState === tab.id
                  ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-medium'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Zone Cards List */}
        <div className="space-y-3">
          {filteredZones.length === 0 ? (
            <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center text-xs text-slate-500">
              {lang === 'fr'
                ? 'Aucune anomalie ou zone à vérifier dans ce filtre.'
                : 'No anomalies or pending validations in this filter.'}
            </div>
          ) : (
            filteredZones.map((z) => {
              const activeAnoms = (z.anomalies ?? []).filter((a) => !a.resolved);
              const edit = manualEdits[z.uuid] ?? { code: z.code, name: z.name };
              const hasOpenContour = activeAnoms.some(
                (a) => a.code === 'OPEN_POLYLINE' || a.code === 'NEARLY_CLOSED'
              );

              return (
                <div
                  key={z.uuid}
                  className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {z.code}
                      </span>
                      <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        {z.name}
                      </span>
                      <span className="text-xs font-mono text-slate-400">
                        #{z.handle} · {z.layer} · {z.area.toFixed(2)} m²
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-medium ${
                          z.validationStatus === 'VALIDATED'
                            ? 'text-emerald-600'
                            : z.validationStatus === 'ANOMALY'
                              ? 'text-red-600'
                              : 'text-amber-600'
                        }`}
                      >
                        {getValidationLabel(z.validationStatus, lang)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onLocateZone(z.uuid)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>{lang === 'fr' ? 'Localiser' : 'Locate'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Anomaly list */}
                  {activeAnoms.length > 0 && (
                    <div className="space-y-1.5 text-xs">
                      {activeAnoms.map((a) => (
                        <div
                          key={a.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded border ${
                            a.severity === 'critical'
                              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{lang === 'fr' ? a.messageFr : a.messageEn}</span>
                          </div>
                          {a.autoFixable && hasOpenContour && (
                            <button
                              type="button"
                              disabled={busyUuid === z.uuid}
                              onClick={() => handleCloseContour(z)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-current text-[11px] font-medium cursor-pointer shrink-0"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>{lang === 'fr' ? 'Fermer contour' : 'Close Contour'}</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Multi-text candidate quick selection */}
                  {z.textCandidates && z.textCandidates.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500">
                        {lang === 'fr' ? 'Textes candidats :' : 'Candidate texts:'}
                      </span>
                      {z.textCandidates.map((cand) => (
                        <button
                          key={cand}
                          type="button"
                          disabled={busyUuid === z.uuid}
                          onClick={() =>
                            onResolveZone(z.uuid, {
                              selectedCode: cand,
                              validationStatus: 'VALIDATED',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 font-mono text-sky-700 dark:text-sky-300 hover:bg-sky-100 cursor-pointer"
                        >
                          {cand}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Manual rename / validate */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={edit.code}
                      onChange={(e) =>
                        setManualEdits((prev) => ({
                          ...prev,
                          [z.uuid]: { ...edit, code: e.target.value },
                        }))
                      }
                      className="w-36 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={edit.name}
                      onChange={(e) =>
                        setManualEdits((prev) => ({
                          ...prev,
                          [z.uuid]: { ...edit, name: e.target.value },
                        }))
                      }
                      className="flex-1 min-w-[200px] text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
                    />
                    <button
                      type="button"
                      disabled={busyUuid === z.uuid}
                      onClick={() => handleApplyManual(z)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-500 disabled:opacity-40 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{lang === 'fr' ? 'Appliquer & Valider' : 'Apply & Validate'}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
