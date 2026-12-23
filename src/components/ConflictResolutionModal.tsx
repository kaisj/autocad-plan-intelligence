import type { AppLanguage } from '../i18n/translations';
import type { ConflictRecord } from '../types/cad';

interface ConflictResolutionModalProps {
  lang: AppLanguage;
  conflict: ConflictRecord | null;
  onKeepServer: () => void;
  onForceLocal: () => void;
  onCancel: () => void;
}

export function ConflictResolutionModal({
  lang,
  conflict,
  onKeepServer,
  onForceLocal,
  onCancel,
}: ConflictResolutionModalProps) {
  if (!conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2
            id="conflict-modal-title"
            className="font-display text-base font-semibold text-red-600 dark:text-red-400"
          >
            {lang === 'fr'
              ? 'Conflit de révision détecté (AutoCAD ⇄ Dashboard)'
              : 'Synchronization Revision Conflict Detected'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            {conflict.reason}
          </p>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr' ? 'État AutoCAD actif' : 'Active AutoCAD State'} (Rev {conflict.serverRevision})
            </div>
            <div>Status: <span className="font-mono">{conflict.serverMetadata.status}</span></div>
            <div>Progress: <span className="font-mono tabular-nums">{conflict.serverMetadata.progress}%</span></div>
            <div>Contractor: {conflict.serverMetadata.contractor}</div>
            <div className="text-slate-500 pt-1">{conflict.serverMetadata.observations}</div>
          </div>

          <div className="p-3.5 rounded-md border border-sky-200 dark:border-sky-900 bg-sky-50/40 dark:bg-sky-950/30 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr' ? 'Modification Dashboard' : 'Your Dashboard Edit'} (Rev {conflict.localRevision})
            </div>
            <div>Status: <span className="font-mono">{conflict.localMetadata.status}</span></div>
            <div>Progress: <span className="font-mono tabular-nums">{conflict.localMetadata.progress}%</span></div>
            <div>Contractor: {conflict.localMetadata.contractor}</div>
            <div className="text-slate-500 pt-1">{conflict.localMetadata.observations}</div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer"
          >
            {lang === 'fr' ? 'Annuler' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={onKeepServer}
            className="px-3 py-1.5 rounded text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            {lang === 'fr' ? 'Conserver révision AutoCAD' : 'Accept AutoCAD Revision'}
          </button>
          <button
            type="button"
            onClick={onForceLocal}
            className="px-3 py-1.5 rounded text-xs font-medium bg-red-600 text-white hover:bg-red-700 cursor-pointer"
          >
            {lang === 'fr' ? 'Écraser par Dashboard' : 'Overwrite with Dashboard Edit'}
          </button>
        </div>
      </div>
    </div>
  );
}
