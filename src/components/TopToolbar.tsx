import { Moon, PlugZap, RefreshCw, SlidersHorizontal, Sun } from 'lucide-react';
import { t, type AppLanguage } from '../i18n/translations';
import type { DocumentSummary } from '../services/bridgeClient';
import type { SyncMode } from '../types/cad';

export type WorkspaceTab = 'plan' | 'detection' | 'anomalies' | 'analytics' | 'bridge';

interface TopToolbarProps {
  lang: AppLanguage;
  onChangeLang: (lang: AppLanguage) => void;
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  anomalyCount: number;
  documents: DocumentSummary[];
  activeDocumentId: string;
  activeDocumentName: string;
  onSwitchDocument: (docId: string) => void;
  safetyMode: SyncMode;
  onSafetyModeChange: (mode: SyncMode) => void;
  wsConnected: boolean;
  bridgeMode: 'workspace' | 'local-autocad' | 'offline';
  isSyncing: boolean;
  onFullSync: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenCustomizer: () => void;
  /** Opens the "Importer DWG via Bridge" flow (Bridge DxfOut -> dxfParser). */
  onOpenDwgBridgeImport: () => void;
}

export function TopToolbar({
  lang,
  onChangeLang,
  activeTab,
  onTabChange,
  anomalyCount,
  documents,
  activeDocumentId,
  activeDocumentName,
  onSwitchDocument,
  safetyMode,
  onSafetyModeChange,
  wsConnected,
  bridgeMode,
  isSyncing,
  onFullSync,
  darkMode,
  onToggleDarkMode,
  onOpenCustomizer,
  onOpenDwgBridgeImport,
}: TopToolbarProps) {
  const navItems: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    { id: 'plan', label: t(lang, 'tabPlan') },
    { id: 'detection', label: t(lang, 'tabDetection') },
    { id: 'anomalies', label: t(lang, 'tabAnomalies'), count: anomalyCount },
    { id: 'analytics', label: t(lang, 'tabAnalytics') },
    { id: 'bridge', label: t(lang, 'tabBridge') },
  ];

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 flex items-center justify-between gap-4">
      {/* Brand + Active DWG Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="font-display text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
          {t(lang, 'brand')}
        </span>
        <span className="text-slate-300 dark:text-slate-700 select-none" aria-hidden="true">
          /
        </span>
        <select
          aria-label="Active AutoCAD Drawing"
          value={activeDocumentId}
          onChange={(e) => onSwitchDocument(e.target.value)}
          className="max-w-[220px] truncate text-xs font-mono font-medium bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-600/40"
          title={activeDocumentName}
        >
          {documents.length === 0 ? (
            <option value={activeDocumentId}>{activeDocumentName}</option>
          ) : (
            documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
              </option>
            ))
          )}
        </select>

        {/* Plan manager: import a DWG through the live AutoCAD Bridge (DxfOut -> dxfParser) */}
        <button
          type="button"
          onClick={onOpenDwgBridgeImport}
          title={t(lang, 'importDwgViaBridge')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlugZap className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">{t(lang, 'importDwgViaBridge')}</span>
        </button>
      </div>

      {/* Navigation Tabs */}
      <nav className="flex items-center gap-5 overflow-x-auto" aria-label="Workspace Views">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`relative py-4 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                active
                  ? 'text-slate-900 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                  ({item.count})
                </span>
              )}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-sky-600 dark:bg-sky-400" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right Controls: Connection, Language, Safety Mode, Theme, Sync */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="hidden 2xl:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 mr-1"
          title={wsConnected ? 'WebSocket OK' : 'Offline / Reconnecting'}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              bridgeMode === 'offline'
                ? 'bg-amber-500'
                : wsConnected
                  ? 'bg-emerald-600'
                  : 'bg-red-500'
            }`}
          />
          <span>
            {bridgeMode === 'offline'
              ? t(lang, 'offlineMode')
              : bridgeMode === 'local-autocad'
                ? t(lang, 'localLive')
                : t(lang, 'workspaceBridge')}
          </span>
        </div>

        {/* Instant FR / EN Switch */}
        <div
          className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-[11px] font-mono shrink-0"
          role="group"
          aria-label="Language"
        >
          <button
            type="button"
            onClick={() => onChangeLang('fr')}
            className={`px-1.5 py-1 rounded transition-colors cursor-pointer ${
              lang === 'fr'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
            }`}
          >
            FR
          </button>
          <button
            type="button"
            onClick={() => onChangeLang('en')}
            className={`px-1.5 py-1 rounded transition-colors cursor-pointer ${
              lang === 'en'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
            }`}
          >
            EN
          </button>
        </div>

        <select
          aria-label="Synchronization Safety Mode"
          value={safetyMode}
          onChange={(e) => onSafetyModeChange(e.target.value as SyncMode)}
          className="text-xs font-medium bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-600/40 whitespace-nowrap shrink-0"
        >
          <option value="READ_ONLY">{t(lang, 'modeReadOnly')}</option>
          <option value="CONTROLLED_SYNC">{t(lang, 'modeControlled')}</option>
          <option value="ADVANCED_SYNC">{t(lang, 'modeAdvanced')}</option>
        </select>

        <button
          type="button"
          onClick={onOpenCustomizer}
          title={t(lang, 'appearanceSettings')}
          className="p-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label="Toggle color theme"
          className="p-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={onFullSync}
          disabled={isSyncing || bridgeMode === 'offline'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-900 dark:bg-sky-600 text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>{t(lang, 'syncPlan')}</span>
        </button>
      </div>
    </header>
  );
}
