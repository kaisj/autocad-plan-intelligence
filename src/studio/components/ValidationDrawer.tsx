import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, EyeOff, Info, ShieldAlert, X } from 'lucide-react';
import type { AppLanguage, ValidationIssue, ValidationIssueStatus, ValidationSeverity } from '../schema/types';

interface ValidationDrawerProps {
  open: boolean;
  onClose: () => void;
  issues: ValidationIssue[];
  onLocate: (issue: ValidationIssue) => void;
  onUpdateStatus: (issueId: string, status: ValidationIssueStatus) => void;
  lang: AppLanguage;
}

export function ValidationDrawer({ open, onClose, issues, onLocate, onUpdateStatus, lang }: ValidationDrawerProps) {
  const [sevFilter, setSevFilter] = useState<ValidationSeverity | 'ALL'>('ALL');
  const [showResolved, setShowResolved] = useState(false);

  if (!open) return null;

  const filtered = issues.filter((i) => {
    if (!showResolved && (i.status === 'RESOLVED' || i.status === 'IGNORED')) return false;
    if (sevFilter !== 'ALL' && i.severity !== sevFilter) return false;
    return true;
  });

  return (
    <div className="fixed inset-x-0 bottom-0 h-[300px] z-40 border-t studio-border studio-glass shadow-2xl flex flex-col">
      <div className="px-4 py-2 border-b studio-border flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="font-display text-xs font-bold studio-ink flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-amber-500" />
            {lang === 'fr' ? 'Centre de Contrôle & Validation' : 'Validation & Quality Center'}
          </span>
          <div className="flex items-center gap-1 text-[10px] font-mono">
            {(['ALL', 'critical', 'warning', 'info'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSevFilter(s)}
                className={`px-2 py-0.5 rounded-md cursor-pointer ${sevFilter === s ? 'bg-sky-600 text-white' : 'studio-surface-alt studio-ink-2 hover:bg-slate-500/10'}`}
              >
                {s.toUpperCase()}
              </button>
            ))}
          </div>
          <label className="text-[11px] studio-ink-muted inline-flex items-center gap-1 cursor-pointer">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} className="accent-sky-600" />
            {lang === 'fr' ? 'Afficher traitées' : 'Show resolved'}
          </label>
        </div>
        <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y studio-border">
        {filtered.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs studio-ink-muted">
            {lang === 'fr' ? 'Aucune anomalie ouverte pour ce filtre.' : 'No open issues for this filter.'}
          </div>
        ) : (
          filtered.map((iss) => (
            <div key={iss.id} className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-500/5 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                {iss.severity === 'critical' ? <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" /> :
                 iss.severity === 'warning' ? <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" /> :
                 <Info className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold studio-ink truncate">{lang === 'fr' ? iss.titleFr : iss.titleEn}</span>
                    <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-slate-500/10 studio-ink-muted">{iss.category}</span>
                  </div>
                  <div className="text-[11px] studio-ink-muted truncate">{lang === 'fr' ? iss.descriptionFr : iss.descriptionEn}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {iss.locationWcs && (
                  <button type="button" onClick={() => onLocate(iss)} className="px-2 py-1 rounded-md border studio-border text-[10px] font-medium studio-ink hover:bg-sky-500/10 hover:text-sky-600 inline-flex items-center gap-1 cursor-pointer">
                    <Crosshair className="w-3 h-3" /> {lang === 'fr' ? 'Voir' : 'Locate'}
                  </button>
                )}
                <button type="button" onClick={() => onUpdateStatus(iss.id, 'RESOLVED')} title="Marquer résolu" className="p-1 rounded-md hover:bg-emerald-500/15 text-emerald-600 cursor-pointer">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={() => onUpdateStatus(iss.id, 'IGNORED')} title="Ignorer" className="p-1 rounded-md hover:bg-slate-500/15 studio-ink-muted cursor-pointer">
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
