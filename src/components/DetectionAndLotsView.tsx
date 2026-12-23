import { useMemo, useState } from 'react';
import { Check, Layers, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { previewClassificationRules } from '../cad/ruleEngine';
import { getStatusLabel, t, type AppLanguage } from '../i18n/translations';
import type {
  ClassificationRule,
  LotEntity,
  PlanDocument,
  RuleMatchType,
  StatusConfig,
  ZoneStatus,
} from '../types/cad';

interface DetectionAndLotsViewProps {
  lang: AppLanguage;
  plan: PlanDocument;
  statuses: StatusConfig[];
  selectedIds: Set<string>;
  canUndo: boolean;
  onUndoLastBatch: () => Promise<void>;
  onSaveRules: (rules: ClassificationRule[]) => Promise<void>;
  onApplyBatchUpdates: (
    updates: Array<{
      uuid: string;
      lotId?: string;
      category?: string;
      code?: string;
      status?: ZoneStatus;
      progress?: number;
      customColor?: string;
    }>,
    actionLabel: string
  ) => Promise<void>;
  onSelectZoneAndLocate: (uuid: string) => void;
}

export function DetectionAndLotsView({
  lang,
  plan,
  statuses,
  selectedIds,
  canUndo,
  onUndoLastBatch,
  onSaveRules,
  onApplyBatchUpdates,
  onSelectZoneAndLocate,
}: DetectionAndLotsViewProps) {
  const lots: LotEntity[] = plan.lots ?? [];
  const rules: ClassificationRule[] = plan.rules ?? [];

  const [newRuleName, setNewRuleName] = useState('');
  const [newMatchType, setNewMatchType] = useState<RuleMatchType>('layerPrefix');
  const [newPattern, setNewPattern] = useState('');
  const [newTargetLotId, setNewTargetLotId] = useState(lots[0]?.id ?? 'lot-unassigned');
  const [newTargetCategory, setNewTargetCategory] = useState('');
  const [newCodePrefix, setNewCodePrefix] = useState('');

  const [showPreview, setShowPreview] = useState(true);
  const [batchLotId, setBatchLotId] = useState(lots[0]?.id ?? 'lot-unassigned');
  const [batchStatus, setBatchStatus] = useState<string>('');
  const [batchProgress, setBatchProgress] = useState<string>('');
  const [batchPrefix, setBatchPrefix] = useState('');
  const [batchColor, setBatchColor] = useState('');
  const [applying, setApplying] = useState(false);

  const previewMatches = useMemo(
    () => previewClassificationRules(plan.zones, rules, lots),
    [plan.zones, rules, lots]
  );

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleName.trim() || !newPattern.trim()) return;
    const nextRule: ClassificationRule = {
      id: `rule-${Date.now()}`,
      name: newRuleName.trim(),
      enabled: true,
      priority: rules.length + 1,
      matchType: newMatchType,
      pattern: newPattern.trim(),
      targetLotId: newTargetLotId,
      targetCategory: newTargetCategory.trim() || undefined,
      codePrefix: newCodePrefix.trim() || undefined,
    };
    await onSaveRules([...rules, nextRule]);
    setNewRuleName('');
    setNewPattern('');
    setNewTargetCategory('');
    setNewCodePrefix('');
  };

  const handleToggleRule = async (id: string) => {
    const updated = rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    await onSaveRules(updated);
  };

  const handleDeleteRule = async (id: string) => {
    await onSaveRules(rules.filter((r) => r.id !== id));
  };

  const handleApplyRules = async () => {
    if (previewMatches.length === 0) return;
    setApplying(true);
    try {
      const updates = previewMatches.map((m) => ({
        uuid: m.zoneUuid,
        lotId: m.targetLotId,
        category: m.targetCategory,
        code: m.proposedCode,
      }));
      await onApplyBatchUpdates(updates, 'RULES_BATCH_CLASSIFICATION');
    } finally {
      setApplying(false);
    }
  };

  const selectedZones = useMemo(
    () => plan.zones.filter((z) => selectedIds.has(z.uuid)),
    [plan.zones, selectedIds]
  );

  const handleBatchSelected = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedZones.length === 0) return;
    setApplying(true);
    try {
      const updates = selectedZones.map((z) => ({
        uuid: z.uuid,
        lotId: batchLotId || undefined,
        status: batchStatus ? (batchStatus as ZoneStatus) : undefined,
        progress: batchProgress !== '' ? Number(batchProgress) : undefined,
        code:
          batchPrefix.trim() && !z.code.startsWith(batchPrefix.trim())
            ? `${batchPrefix.trim()}${z.code}`
            : undefined,
        customColor: batchColor || undefined,
      }));
      await onApplyBatchUpdates(updates, 'MULTI_SELECT_BATCH_EDIT');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#0B1120] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'detectionTitle')}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {t(lang, 'detectionSubtitle')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {canUndo && (
              <button
                type="button"
                onClick={onUndoLastBatch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t(lang, 'undoLastBatch')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={applying || previewMatches.length === 0}
              onClick={handleApplyRules}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {t(lang, 'applyRules')} ({previewMatches.length})
              </span>
            </button>
          </div>
        </div>

        {/* Rules Configuration + Rule Builder */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Règles de classification actives' : 'Active Classification Rules'} ({rules.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowPreview((p) => !p)}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                {t(lang, 'previewRules')}
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-900">
              {rules.map((rule) => {
                const targetLot = lots.find((l) => l.id === rule.targetLotId);
                return (
                  <div
                    key={rule.id}
                    className="px-4 py-3 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={() => handleToggleRule(rule.id)}
                        className="accent-sky-600 cursor-pointer"
                      />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {rule.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {rule.matchType}: "{rule.pattern}" →{' '}
                          {targetLot ? `${targetLot.code} · ${targetLot.name}` : rule.targetLotId}
                          {rule.codePrefix ? ` · prefix "${rule.codePrefix}"` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule.id)}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Add New Rule Form */}
          <form
            onSubmit={handleAddRule}
            className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {lang === 'fr' ? 'Ajouter une règle' : 'Add Detection Rule'}
            </h2>
            <input
              type="text"
              value={newRuleName}
              onChange={(e) => setNewRuleName(e.target.value)}
              placeholder={lang === 'fr' ? 'Nom de la règle...' : 'Rule name...'}
              className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newMatchType}
                onChange={(e) => setNewMatchType(e.target.value as RuleMatchType)}
                className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1.5"
              >
                <option value="layerPrefix">layerPrefix</option>
                <option value="layerExact">layerExact</option>
                <option value="codeRegex">codeRegex</option>
                <option value="containedText">containedText</option>
                <option value="entityType">entityType</option>
                <option value="aciColor">aciColor</option>
              </select>
              <input
                type="text"
                value={newPattern}
                onChange={(e) => setNewPattern(e.target.value)}
                placeholder={lang === 'fr' ? 'Motif / Calque...' : 'Pattern...'}
                className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1.5"
              />
            </div>
            <select
              value={newTargetLotId}
              onChange={(e) => setNewTargetLotId(e.target.value)}
              className="w-full text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            >
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} · {l.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newTargetCategory}
                onChange={(e) => setNewTargetCategory(e.target.value)}
                placeholder={lang === 'fr' ? 'Catégorie (opt.)' : 'Category (opt.)'}
                className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1.5"
              />
              <input
                type="text"
                value={newCodePrefix}
                onChange={(e) => setNewCodePrefix(e.target.value)}
                placeholder={lang === 'fr' ? 'Préfixe code (opt.)' : 'Code prefix (opt.)'}
                className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2 py-1.5"
              />
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'fr' ? 'Enregistrer la règle' : 'Save Rule'}</span>
            </button>
          </form>
        </div>

        {/* Batch Edit on Selected Zones */}
        <form
          onSubmit={handleBatchSelected}
          className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-600" />
              <span>
                {lang === 'fr'
                  ? `Classification manuelle par lot (${selectedZones.length} zones sélectionnées)`
                  : `Manual Batch Assignment (${selectedZones.length} zones selected)`}
              </span>
            </h2>
            <span className="text-xs text-slate-500">
              {lang === 'fr'
                ? 'Sélectionnez plusieurs zones dans le plan (Maj+Clic) puis appliquez en masse.'
                : 'Shift+Click zones on the SVG plan, then apply changes in one step.'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <select
              value={batchLotId}
              onChange={(e) => setBatchLotId(e.target.value)}
              className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            >
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} · {l.name}
                </option>
              ))}
            </select>
            <select
              value={batchStatus}
              onChange={(e) => setBatchStatus(e.target.value)}
              className="text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            >
              <option value="">{lang === 'fr' ? 'Statut (inchangé)' : 'Status (unchanged)'}</option>
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {getStatusLabel(s, lang)}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              max={100}
              value={batchProgress}
              onChange={(e) => setBatchProgress(e.target.value)}
              placeholder={lang === 'fr' ? 'Avancement %' : 'Progress %'}
              className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            />
            <input
              type="text"
              value={batchPrefix}
              onChange={(e) => setBatchPrefix(e.target.value)}
              placeholder={lang === 'fr' ? 'Préfixe code...' : 'Code prefix...'}
              className="text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
            />
            <input
              type="color"
              value={batchColor || '#0284C7'}
              onChange={(e) => setBatchColor(e.target.value)}
              title={t(lang, 'symbologyCustom')}
              className="h-8 w-full rounded border border-slate-200 dark:border-slate-800 cursor-pointer"
            />
            <button
              type="submit"
              disabled={applying || selectedZones.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 text-white text-xs font-medium hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{lang === 'fr' ? 'Appliquer au lot' : 'Apply to Selection'}</span>
            </button>
          </div>
        </form>

        {/* Rule Preview Table */}
        {showPreview && (
          <div className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {lang === 'fr' ? 'Prévisualisation de détection' : 'Rule Match Preview'} ({previewMatches.length})
              </h2>
              <span className="text-xs text-slate-500">
                {lang === 'fr' ? 'Cliquer une ligne pour localiser sur le plan' : 'Click row to locate on SVG plan'}
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Zone</th>
                    <th className="text-left px-4 py-2 font-medium">Handle</th>
                    <th className="text-left px-4 py-2 font-medium">{lang === 'fr' ? 'Règle' : 'Rule'}</th>
                    <th className="text-left px-4 py-2 font-medium">{lang === 'fr' ? 'Lot actuel' : 'Current Lot'}</th>
                    <th className="text-left px-4 py-2 font-medium">{lang === 'fr' ? 'Lot proposé' : 'Proposed Lot'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-900">
                  {previewMatches.map((m) => (
                    <tr
                      key={m.zoneUuid}
                      onClick={() => onSelectZoneAndLocate(m.zoneUuid)}
                      className="hover:bg-sky-50/50 dark:hover:bg-sky-950/30 cursor-pointer"
                    >
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {m.zoneCode}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-500">#{m.handle}</td>
                      <td className="px-4 py-2 text-slate-700 dark:text-slate-300">{m.ruleName}</td>
                      <td className="px-4 py-2 text-slate-500">{m.currentLotName}</td>
                      <td className="px-4 py-2 font-medium text-sky-700 dark:text-sky-300">
                        {m.targetLotName}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
