import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Database,
  Lock,
  MousePointerClick,
  Save,
} from 'lucide-react';
import {
  getStatusLabel,
  getValidationLabel,
  t,
  type AppLanguage,
} from '../i18n/translations';
import type {
  LotEntity,
  StatusConfig,
  SyncMode,
  ZoneEntity,
  ZoneMetadata,
  ZoneStatus,
} from '../types/cad';

interface ZoneInspectorPanelProps {
  lang: AppLanguage;
  statuses: StatusConfig[];
  lots: LotEntity[];
  selectedZones: ZoneEntity[];
  safetyMode: SyncMode;
  onZoomInAutoCAD: (uuid: string) => void;
  onSelectInAutoCAD: (uuid: string) => void;
  onSaveMetadata: (
    uuid: string,
    metadata: Partial<ZoneMetadata>,
    expectedRevision: number,
    appOnly?: boolean
  ) => Promise<void>;
  onValidateZone: (uuid: string, state: 'VALIDATED' | 'TO_VERIFY' | 'ANOMALY') => Promise<void>;
  isSaving: boolean;
  saveFeedback: string | null;
}

export function ZoneInspectorPanel({
  lang,
  statuses,
  lots,
  selectedZones,
  safetyMode,
  onZoomInAutoCAD,
  onSelectInAutoCAD,
  onSaveMetadata,
  onValidateZone,
  isSaving,
  saveFeedback,
}: ZoneInspectorPanelProps) {
  const primary = selectedZones.length === 1 ? selectedZones[0] : null;
  const [draft, setDraft] = useState<ZoneMetadata | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (primary) {
      setDraft({ ...primary.metadata });
    } else {
      setDraft(null);
    }
  }, [primary?.uuid, primary?.revision]);

  if (selectedZones.length === 0) {
    return (
      <aside className="w-[330px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-6 flex flex-col justify-center items-center text-center">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
          {t(lang, 'noZoneSelected')}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-[240px]">
          {t(lang, 'noZoneHint')}
        </p>
      </aside>
    );
  }

  if (selectedZones.length > 1) {
    const totalArea = selectedZones.reduce((s, z) => s + z.area, 0);
    const totalPerimeter = selectedZones.reduce((s, z) => s + z.perimeter, 0);
    const weightedProg =
      totalArea > 0
        ? selectedZones.reduce((s, z) => s + z.area * z.metadata.progress, 0) / totalArea
        : 0;

    return (
      <aside className="w-[330px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 overflow-y-auto space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t(lang, 'multiSelectionTitle')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {selectedZones.length} {lang === 'fr' ? 'entités sélectionnées' : 'native entities selected'}
          </p>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-500">{t(lang, 'combinedArea')}</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {totalArea.toFixed(2)} m²
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">{t(lang, 'combinedPerimeter')}</span>
            <span className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">
              {totalPerimeter.toFixed(2)} m
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">{t(lang, 'weightedProgress')}</span>
            <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
              {weightedProg.toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-1.5">
          {selectedZones.map((z) => (
            <div
              key={z.uuid}
              className="flex items-center justify-between py-1.5 text-xs border-b border-slate-100 dark:border-slate-900"
            >
              <span className="font-mono text-slate-800 dark:text-slate-200">
                {z.code} · #{z.handle}
              </span>
              <span className="font-mono text-slate-500 tabular-nums">
                {z.area.toFixed(1)} m²
              </span>
            </div>
          ))}
        </div>
      </aside>
    );
  }

  if (!primary || !draft) return null;

  const isReadOnly = safetyMode === 'READ_ONLY';
  const activeAnomalies = (primary.anomalies ?? []).filter((a) => !a.resolved);

  const handleLotChange = (lotId: string) => {
    const found = lots.find((l) => l.id === lotId);
    setDraft({
      ...draft,
      lotId,
      lot: found ? `${found.code} · ${found.name}` : draft.lot,
    });
  };

  const handleSave = async (appOnly: boolean) => {
    if (!appOnly && isReadOnly) return;
    await onSaveMetadata(primary.uuid, draft, primary.revision, appOnly);
  };

  return (
    <aside className="w-[330px] shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {primary.code} — {primary.name}
            </h2>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              #{primary.handle} · Rev {primary.revision} · {primary.entityType}
              {primary.syncState === 'APP_ONLY' && (lang === 'fr' ? ' · App DB' : ' · App Only')}
              {primary.syncState === 'DEMO' && (lang === 'fr' ? ' · DÉMO' : ' · DEMO')}
              {primary.syncState === 'CONFLICT' && (lang === 'fr' ? ' · Conflit' : ' · Conflict')}
              {primary.syncState === 'SYNCED' && (lang === 'fr' ? ' · AutoCAD' : ' · Synced')}
            </p>
          </div>
          <span
            className={`text-[11px] font-medium shrink-0 ${
              primary.validationStatus === 'VALIDATED'
                ? 'text-emerald-600 dark:text-emerald-400'
                : primary.validationStatus === 'ANOMALY'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {getValidationLabel(primary.validationStatus, lang)}
          </span>
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => onZoomInAutoCAD(primary.uuid)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{t(lang, 'showInAutoCAD')}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectInAutoCAD(primary.uuid)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            <span>{t(lang, 'selectInAutoCAD')}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Properties + Form */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* Native CAD Geometry Properties */}
        <section className="p-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t(lang, 'nativeGeometry')}
          </h3>
          <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'netArea')}</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {primary.area.toFixed(3)} m²
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'perimeter')}</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {primary.perimeter.toFixed(3)} m
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'layer')}</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 truncate" title={primary.layer}>
                {primary.layer}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'elevation')}</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                {primary.elevation.toFixed(2)} {primary.measurementUnit}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'centroid')}</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                {primary.centroid.x.toFixed(1)}, {primary.centroid.y.toFixed(1)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t(lang, 'topology')}</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200">
                {primary.hasBulgeSegments ? 'Arcs' : 'Linear'} · {primary.holeCount} holes
              </dd>
            </div>
          </dl>

          {/* QA Validation Quick Switch */}
          <div className="pt-2 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-500">{t(lang, 'validationState')}</span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => onValidateZone(primary.uuid, 'VALIDATED')}
                className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                  primary.validationStatus === 'VALIDATED'
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <CheckCircle2 className="w-3 h-3 inline mr-1" />
                {t(lang, 'validated')}
              </button>
              <button
                type="button"
                onClick={() => onValidateZone(primary.uuid, 'TO_VERIFY')}
                className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                  primary.validationStatus === 'TO_VERIFY'
                    ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-medium'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                {t(lang, 'toVerify')}
              </button>
            </div>
          </div>

          {activeAnomalies.length > 0 && (
            <div className="mt-2 p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-800 dark:text-amber-200 space-y-1">
              {activeAnomalies.map((a) => (
                <div key={a.id} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{lang === 'fr' ? a.messageFr : a.messageEn}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-1 text-[11px] font-mono text-slate-400 truncate" title={primary.uuid}>
            UUID: {primary.uuid}
          </div>
        </section>

        {/* Progress & Metadata Tracking Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave(true);
          }}
          className="p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t(lang, 'trackingForm')}
            </h3>
            {isReadOnly && (
              <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                <Lock className="w-3 h-3" />
                DWG Read-Only
              </span>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="zone-progress" className="text-slate-600 dark:text-slate-400">
                {t(lang, 'progressPct')}
              </label>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {draft.progress}%
              </span>
            </div>
            <input
              id="zone-progress"
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.progress}
              onChange={(e) => setDraft({ ...draft, progress: Number(e.target.value) })}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="zone-status" className="text-xs text-slate-600 dark:text-slate-400 block">
              {t(lang, 'statusField')}
            </label>
            <select
              id="zone-status"
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value as ZoneStatus })}
              className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
            >
              {statuses.map((st) => (
                <option key={st.id} value={st.id}>
                  {getStatusLabel(st, lang)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="zone-lot-select" className="text-xs text-slate-600 dark:text-slate-400 block">
              {t(lang, 'lotField')}
            </label>
            <select
              id="zone-lot-select"
              value={draft.lotId || 'lot-unassigned'}
              onChange={(e) => handleLotChange(e.target.value)}
              className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
            >
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} · {l.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="zone-contractor" className="text-xs text-slate-600 dark:text-slate-400 block">
                {t(lang, 'contractorField')}
              </label>
              <input
                id="zone-contractor"
                type="text"
                value={draft.contractor}
                onChange={(e) => setDraft({ ...draft, contractor: e.target.value })}
                className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="zone-responsible" className="text-xs text-slate-600 dark:text-slate-400 block">
                {t(lang, 'responsibleField')}
              </label>
              <input
                id="zone-responsible"
                type="text"
                value={draft.responsible ?? ''}
                onChange={(e) => setDraft({ ...draft, responsible: e.target.value })}
                className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="zone-start" className="text-xs text-slate-600 dark:text-slate-400 block">
                {t(lang, 'startDateField')}
              </label>
              <input
                id="zone-start"
                type="date"
                value={draft.startDate}
                onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                className="w-full text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="zone-end" className="text-xs text-slate-600 dark:text-slate-400 block">
                {t(lang, 'endDateField')}
              </label>
              <input
                id="zone-end"
                type="date"
                value={draft.endDate}
                onChange={(e) => setDraft({ ...draft, endDate: e.target.value })}
                className="w-full text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="zone-color" className="text-xs text-slate-600 dark:text-slate-400 block">
              {t(lang, 'symbologyCustom')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="zone-color"
                type="color"
                value={draft.customColor || primary.trueColorHex}
                onChange={(e) => setDraft({ ...draft, customColor: e.target.value })}
                className="h-7 w-10 rounded border border-slate-200 dark:border-slate-800 cursor-pointer"
              />
              <span className="text-xs font-mono text-slate-500">
                {draft.customColor || primary.trueColorHex}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="zone-obs" className="text-xs text-slate-600 dark:text-slate-400 block">
              {t(lang, 'observationsField')}
            </label>
            <textarea
              id="zone-obs"
              rows={2}
              value={draft.observations}
              onChange={(e) => setDraft({ ...draft, observations: e.target.value })}
              className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 py-1.5 text-slate-900 dark:text-slate-100 resize-none"
            />
          </div>

          {saveFeedback && (
            <p className="text-xs text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-900 rounded px-2.5 py-1.5">
              {saveFeedback}
            </p>
          )}

          <div className="grid grid-cols-1 gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{isSaving ? t(lang, 'saving') : t(lang, 'saveAppOnly')}</span>
            </button>

            <button
              type="button"
              disabled={isReadOnly || isSaving}
              onClick={() => handleSave(false)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t(lang, 'commitToAutoCAD')}</span>
            </button>
          </div>
        </form>

        {/* Zone Change History */}
        <section className="p-4">
          <button
            type="button"
            onClick={() => setShowHistory((s) => !s)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            <span>
              {t(lang, 'zoneHistory')} ({primary.history?.length ?? 0})
            </span>
            {showHistory ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showHistory && (
            <div className="mt-2.5 space-y-2 text-[11px]">
              {(primary.history ?? []).length === 0 ? (
                <p className="text-slate-400">
                  {lang === 'fr' ? 'Aucune modification enregistrée.' : 'No history entries yet.'}
                </p>
              ) : (
                (primary.history ?? []).map((h) => (
                  <div
                    key={h.id}
                    className="pb-1.5 border-b border-slate-100 dark:border-slate-900 space-y-0.5"
                  >
                    <div className="flex items-center justify-between font-mono text-slate-400">
                      <span>{h.origin}</span>
                      <span>{new Date(h.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      <span className="font-mono">{h.field}</span>: {h.oldValue} →{' '}
                      <span className="font-semibold">{h.newValue}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
