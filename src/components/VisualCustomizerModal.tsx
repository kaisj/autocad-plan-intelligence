import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { AppLanguage } from '../i18n/translations';
import type { StatusConfig, VisualPreferences } from '../types/cad';

interface VisualCustomizerModalProps {
  open: boolean;
  lang: AppLanguage;
  prefs: VisualPreferences;
  onUpdatePrefs: (patch: Partial<VisualPreferences>) => Promise<void>;
  onClose: () => void;
}

export function VisualCustomizerModal({
  open,
  lang,
  prefs,
  onUpdatePrefs,
  onClose,
}: VisualCustomizerModalProps) {
  const [newStatusLabel, setNewStatusLabel] = useState('');
  const [newStatusColor, setNewStatusColor] = useState('#0EA5E9');

  if (!open) return null;

  const handleBracketColor = (id: string, colorHex: string) => {
    const next = prefs.progressBrackets.map((b) =>
      b.id === id ? { ...b, colorHex } : b
    );
    onUpdatePrefs({ progressBrackets: next });
  };

  const handleAddCustomStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStatusLabel.trim()) return;
    const id = newStatusLabel
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_');
    const created: StatusConfig = {
      id,
      label: newStatusLabel.trim(),
      labelFr: newStatusLabel.trim(),
      shortLabel: newStatusLabel.trim().slice(0, 12),
      shortLabelFr: newStatusLabel.trim().slice(0, 12),
      fillHex: newStatusColor,
      strokeHex: newStatusColor,
      textHex: newStatusColor,
      isCustom: true,
    };
    await onUpdatePrefs({
      customStatuses: [...prefs.customStatuses, created],
    });
    setNewStatusLabel('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {lang === 'fr' ? 'Personnalisation visuelle & Seuils' : 'Visual Symbology & Thresholds'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Density & KPI method */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'fr' ? 'Densité d’affichage' : 'UI Density'}
              </div>
              <select
                value={prefs.density}
                onChange={(e) =>
                  onUpdatePrefs({ density: e.target.value as 'compact' | 'comfortable' })
                }
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
              >
                <option value="comfortable">{lang === 'fr' ? 'Confort' : 'Comfortable'}</option>
                <option value="compact">{lang === 'fr' ? 'Compacte' : 'Compact'}</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'fr' ? 'Calcul avancement global' : 'Global Progress Formula'}
              </div>
              <select
                value={prefs.kpiMethod}
                onChange={(e) =>
                  onUpdatePrefs({ kpiMethod: e.target.value as 'weighted' | 'simple' })
                }
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
              >
                <option value="weighted">
                  {lang === 'fr' ? 'Pondérée par surface' : 'Area-Weighted'}
                </option>
                <option value="simple">
                  {lang === 'fr' ? 'Moyenne simple' : 'Simple Average'}
                </option>
              </select>
            </div>
          </div>

          {/* Progress Brackets Colors */}
          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              {lang === 'fr' ? 'Paliers d’avancement (%)' : 'Progress Brackets (%)'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {prefs.progressBrackets.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800"
                >
                  <span className="truncate">{lang === 'fr' ? b.labelFr : b.labelEn}</span>
                  <input
                    type="color"
                    value={b.colorHex}
                    onChange={(e) => handleBracketColor(b.id, e.target.value)}
                    className="w-6 h-6 rounded border border-slate-200 cursor-pointer shrink-0"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Custom Statuses */}
          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              {lang === 'fr' ? 'Statuts personnalisés' : 'Custom Construction Statuses'}
            </div>
            <form onSubmit={handleAddCustomStatus} className="flex items-center gap-2">
              <input
                type="text"
                value={newStatusLabel}
                onChange={(e) => setNewStatusLabel(e.target.value)}
                placeholder={lang === 'fr' ? 'Ex: Réserve levée...' : 'e.g. Snag Cleared...'}
                className="flex-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
              />
              <input
                type="color"
                value={newStatusColor}
                onChange={(e) => setNewStatusColor(e.target.value)}
                className="w-8 h-8 rounded border border-slate-200 cursor-pointer"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-slate-900 dark:bg-sky-600 text-white font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'fr' ? 'Ajouter' : 'Add'}</span>
              </button>
            </form>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium cursor-pointer"
          >
            {lang === 'fr' ? 'Fermer' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
