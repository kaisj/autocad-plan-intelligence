import { Eye, EyeOff, Layers } from 'lucide-react';
import { t, type AppLanguage } from '../i18n/translations';
import type { LegendEntry } from '../utils/symbology';

interface DynamicLegendProps {
  lang: AppLanguage;
  entries: LegendEntry[];
  visible: boolean;
  onToggleVisible: () => void;
  hiddenKeys: Set<string>;
  onToggleKey: (key: string) => void;
  onResetHidden: () => void;
}

export function DynamicLegend({
  lang,
  entries,
  visible,
  onToggleVisible,
  hiddenKeys,
  onToggleKey,
  onResetHidden,
}: DynamicLegendProps) {
  if (!visible) {
    return (
      <button
        type="button"
        onClick={onToggleVisible}
        className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
      >
        <Layers className="w-3.5 h-3.5" />
        <span>{t(lang, 'legendShow')}</span>
      </button>
    );
  }

  return (
    <div className="absolute bottom-3 right-3 z-10 w-[270px] max-h-[280px] flex flex-col rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
          {t(lang, 'legendTitle')}
        </span>
        <div className="flex items-center gap-2">
          {hiddenKeys.size > 0 && (
            <button
              type="button"
              onClick={onResetHidden}
              className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
            >
              {t(lang, 'showAll')}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleVisible}
            title={t(lang, 'legendHide')}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
        {entries.map((entry) => {
          const isHidden = hiddenKeys.has(entry.key);
          return (
            <button
              key={entry.key}
              type="button"
              onClick={() => onToggleKey(entry.key)}
              className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer ${
                isHidden ? 'opacity-45' : ''
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/10"
                  style={{ backgroundColor: isHidden ? 'transparent' : entry.colorHex }}
                />
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {entry.label}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                <span>{entry.count}</span>
                <span>·</span>
                <span>{entry.totalArea.toFixed(0)} m²</span>
                <span>·</span>
                <span>{entry.sharePct.toFixed(0)}%</span>
                {isHidden && <Eye className="w-3 h-3 text-slate-400 ml-0.5" />}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
