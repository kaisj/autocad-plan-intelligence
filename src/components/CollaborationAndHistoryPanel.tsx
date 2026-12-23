import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  GitCompare,
  HardDrive,
  History,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import type { AppLanguage } from '../i18n/translations';
import { bridgeApi } from '../services/bridgeClient';
import type {
  ExtractionFilterConfig,
  LocalTeamProfile,
  PlanDiffSummary,
  PlanDocument,
  PlanSnapshotSummary,
  SyncLogEntry,
} from '../types/cad';
import { parseCsvProgressUpdate, type CsvImportPreview } from '../utils/csvProgressImport';
import { diffPlans } from '../utils/planDiff';

interface CollaborationAndHistoryPanelProps {
  lang: AppLanguage;
  plan: PlanDocument;
  extractionFilter?: ExtractionFilterConfig;
  onPlanUpdated: (plan: PlanDocument, log?: SyncLogEntry) => void;
  onNotify: (msg: string, tone: 'success' | 'info' | 'warning' | 'error') => void;
}

export function CollaborationAndHistoryPanel({
  lang,
  plan,
  onPlanUpdated,
  onNotify,
}: CollaborationAndHistoryPanelProps) {
  const isFr = lang === 'fr';

  // --- Local Collaborative Workspace (JSON disk store + WebSocket live sync) ---
  const [profiles, setProfiles] = useState<LocalTeamProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('local-owner');
  const [storageFile, setStorageFile] = useState<string>('.kjl-data/workspace-store.json');
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileRole, setNewProfileRole] = useState<'editor' | 'viewer'>('editor');
  const [localBusy, setLocalBusy] = useState(false);

  // --- CSV/Excel Progress Re-import ---
  const [csvPreview, setCsvPreview] = useState<CsvImportPreview | null>(null);
  const [csvApplying, setCsvApplying] = useState(false);

  // --- Version History & Comparison ---
  const [snapshots, setSnapshots] = useState<PlanSnapshotSummary[]>([]);
  const [snapLabel, setSnapLabel] = useState('');
  const [snapNote, setSnapNote] = useState('');
  const [snapBusy, setSnapBusy] = useState(false);
  const [compareFromId, setCompareFromId] = useState<string>('');
  const [compareToId, setCompareToId] = useState<string>('CURRENT');
  const [diffResult, setDiffResult] = useState<PlanDiffSummary | null>(null);

  const loadLocalProfiles = useCallback(async () => {
    try {
      const res = await bridgeApi.getLocalProfiles();
      setProfiles(res.profiles);
      setActiveProfileId(res.activeProfileId);
      setStorageFile(res.storageFile);
    } catch {
      // ignore during offline mode
    }
  }, []);

  const reloadSnapshots = useCallback(async () => {
    try {
      const list = await bridgeApi.getSnapshots(plan.document.id);
      setSnapshots(list);
      if (list.length > 0 && !compareFromId) {
        setCompareFromId(list[0].id);
      }
    } catch {
      // ignore
    }
  }, [plan.document.id, compareFromId]);

  useEffect(() => {
    void loadLocalProfiles();
  }, [loadLocalProfiles]);

  useEffect(() => {
    void reloadSnapshots();
  }, [reloadSnapshots]);

  const handleCreateProfile = async () => {
    const name = newProfileName.trim();
    if (!name) return;
    setLocalBusy(true);
    try {
      const res = await bridgeApi.createLocalProfile(name, newProfileRole);
      setProfiles(res.profiles);
      setNewProfileName('');
      onNotify(
        isFr ? `Profil local "${res.profile.name}" ajouté.` : `Local profile "${res.profile.name}" added.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur création profil', 'error');
    } finally {
      setLocalBusy(false);
    }
  };

  const handleSelectProfile = async (id: string) => {
    try {
      await bridgeApi.selectLocalProfile(id);
      setActiveProfileId(id);
      const picked = profiles.find((p) => p.id === id);
      if (picked) {
        onNotify(
          isFr ? `Profil actif : ${picked.name} (${picked.role})` : `Active profile: ${picked.name} (${picked.role})`,
          'info'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur sélection profil', 'error');
    }
  };

  const handleDeleteProfile = async (id: string) => {
    try {
      const res = await bridgeApi.deleteLocalProfile(id);
      setProfiles(res.profiles);
      setActiveProfileId(res.activeProfileId);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur suppression profil', 'error');
    }
  };

  const handleExportBundle = async () => {
    setLocalBusy(true);
    try {
      const blob = await bridgeApi.exportLocalWorkspaceBundle();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kjl-workspace-${plan.document.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(
        isFr ? 'Workspace local exporté (.json).' : 'Local workspace exported (.json).',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur export workspace', 'error');
    } finally {
      setLocalBusy(false);
    }
  };

  const handleImportBundle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      setLocalBusy(true);
      try {
        const raw = typeof reader.result === 'string' ? reader.result : '';
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
        const res = await bridgeApi.importLocalWorkspaceBundle(parsed);
        onPlanUpdated(res.plan, res.log);
        await Promise.all([loadLocalProfiles(), reloadSnapshots()]);
        onNotify(
          isFr
            ? `Workspace local importé : ${res.plan.document.name} (${res.plan.zones.length} zones).`
            : `Local workspace imported: ${res.plan.document.name} (${res.plan.zones.length} zones).`,
          'success'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur import workspace', 'error');
      } finally {
        setLocalBusy(false);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const preview = parseCsvProgressUpdate(text, plan.zones);
      setCsvPreview(preview);
      onNotify(
        isFr
          ? `CSV analysé : ${preview.matchedRows}/${preview.totalRows} zones correspondantes, ${preview.changedRows} modifications.`
          : `CSV parsed: ${preview.matchedRows}/${preview.totalRows} matched, ${preview.changedRows} changes.`,
        'info'
      );
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleApplyCsv = async () => {
    if (!csvPreview) return;
    const changed = csvPreview.matches.filter((m) => m.hasChange);
    if (changed.length === 0) return;
    setCsvApplying(true);
    try {
      const updates = changed.map((m) => ({
        uuid: m.uuid,
        ...(m.newProgress !== undefined ? { progress: m.newProgress } : {}),
        ...(m.newStatus !== undefined ? { status: m.newStatus } : {}),
      }));
      const res = await bridgeApi.batchUpdateZones(updates, 'CSV_PROGRESS_IMPORT');
      onPlanUpdated(res.plan, res.log);
      setCsvPreview(null);
      onNotify(
        isFr
          ? `${res.modifiedCount} zones mises à jour depuis le CSV.`
          : `Updated ${res.modifiedCount} zones from CSV.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur import CSV', 'error');
    } finally {
      setCsvApplying(false);
    }
  };

  const handleSaveSnapshot = async () => {
    setSnapBusy(true);
    try {
      const label =
        snapLabel.trim() || `Rev ${plan.document.revision} — ${new Date().toLocaleString('fr-FR')}`;
      const res = await bridgeApi.createSnapshot(label, snapNote.trim() || undefined);
      setSnapLabel('');
      setSnapNote('');
      await reloadSnapshots();
      setCompareFromId(res.snapshot.id);
      onNotify(
        isFr ? `Instantané "${res.snapshot.label}" sauvegardé.` : `Snapshot "${res.snapshot.label}" saved.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur sauvegarde version', 'error');
    } finally {
      setSnapBusy(false);
    }
  };

  const handleCompareSnapshots = async () => {
    if (!compareFromId) return;
    setSnapBusy(true);
    try {
      const fromSnap = await bridgeApi.getSnapshotById(compareFromId);
      const toPlan =
        compareToId === 'CURRENT'
          ? plan
          : (await bridgeApi.getSnapshotById(compareToId)).plan;
      setDiffResult(diffPlans(fromSnap.plan, toPlan));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur comparaison', 'error');
    } finally {
      setSnapBusy(false);
    }
  };

  const handleRestoreSnapshot = async (id: string) => {
    setSnapBusy(true);
    try {
      const res = await bridgeApi.restoreSnapshot(id);
      onPlanUpdated(res.plan, res.log);
      onNotify(
        isFr
          ? `Plan restauré (Rev ${res.plan.document.revision}).`
          : `Plan restored (Rev ${res.plan.document.revision}).`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur restauration', 'error');
    } finally {
      setSnapBusy(false);
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    try {
      await bridgeApi.deleteSnapshot(id);
      await reloadSnapshots();
      if (compareFromId === id) setCompareFromId('');
      if (compareToId === id) setCompareToId('CURRENT');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur suppression', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Local Workspace & Profiles (100% free, zero cloud) */}
      <section className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-sky-600" />
            <span>
              {isFr
                ? 'Stockage local & partage équipe (gratuit, hors cloud)'
                : 'Local Storage & Team Sharing (free, offline-first)'}
            </span>
          </h3>
          <span className="text-[11px] font-mono text-slate-400">{storageFile}</span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isFr
            ? 'Toutes les données (plans, filtre DASH_, versions, profils) sont enregistrées localement sur disque avec synchro temps réel WebSocket multi-onglets. Exportez le pack JSON pour partager via dossier réseau, OneDrive ou email en phase de développement.'
            : 'All data (plans, DASH_ filter, snapshots, profiles) is stored locally on disk with live multi-tab WebSocket sync. Export the JSON bundle to share over LAN, OneDrive, or email during development.'}
        </p>

        <div className="flex items-center gap-2 flex-wrap text-xs">
          <select
            value={activeProfileId}
            onChange={(e) => handleSelectProfile(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs min-w-[200px]"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.role})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={localBusy}
            onClick={handleExportBundle}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 dark:bg-sky-600 text-white hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isFr ? 'Exporter workspace (.json)' : 'Export workspace (.json)'}</span>
          </button>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{isFr ? 'Importer workspace' : 'Import workspace'}</span>
            <input
              type="file"
              accept=".json"
              onChange={handleImportBundle}
              className="hidden"
            />
          </label>
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <UserPlus className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder={isFr ? 'Nouveau profil local (nom)...' : 'New local profile name...'}
              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs w-48"
            />
            <select
              value={newProfileRole}
              onChange={(e) => setNewProfileRole(e.target.value as 'editor' | 'viewer')}
              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
            <button
              type="button"
              disabled={localBusy || !newProfileName.trim()}
              onClick={handleCreateProfile}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {isFr ? '+ Ajouter' : '+ Add'}
            </button>
          </div>

          {profiles.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {profiles.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300"
                >
                  <span>
                    {p.name} ({p.role})
                  </span>
                  {p.id !== 'local-owner' && (
                    <button
                      type="button"
                      onClick={() => handleDeleteProfile(p.id)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                      title={isFr ? 'Supprimer profil' : 'Delete profile'}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 2. Re-import Excel / CSV Progress */}
      <section className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>
              {isFr
                ? 'Ré-import CSV / Excel (avancement)'
                : 'CSV / Excel Progress Re-import'}
            </span>
          </h3>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{isFr ? 'Choisir un CSV' : 'Choose CSV'}</span>
            <input
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={handleCsvFile}
              className="hidden"
            />
          </label>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isFr
            ? 'Colonnes reconnues : uuid, handle ou code + progress / avancement, status / statut. Séparateur auto-détecté (; , tabulation).'
            : 'Recognized columns: uuid, handle, or code + progress, status. Delimiter auto-detected (; , tab).'}
        </p>

        {csvPreview && (
          <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span>
                {csvPreview.matchedRows}/{csvPreview.totalRows}{' '}
                {isFr ? 'correspondances' : 'matched'} ·{' '}
                <strong className="text-emerald-600">{csvPreview.changedRows}</strong>{' '}
                {isFr ? 'modifications' : 'changes'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCsvPreview(null)}
                  className="text-slate-500 hover:underline cursor-pointer"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={csvApplying || csvPreview.changedRows === 0}
                  onClick={handleApplyCsv}
                  className="px-3 py-1 rounded bg-emerald-600 text-white font-sans font-medium cursor-pointer disabled:opacity-50"
                >
                  {isFr ? 'Appliquer les mises à jour' : 'Apply updates'}
                </button>
              </div>
            </div>
            {csvPreview.matches.filter((m) => m.hasChange).length > 0 && (
              <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 sticky top-0">
                    <tr>
                      <th className="text-left px-2 py-1">Code</th>
                      <th className="text-left px-2 py-1">Match</th>
                      <th className="text-right px-2 py-1">{isFr ? 'Avanc.' : 'Prog.'}</th>
                      <th className="text-left px-2 py-1">{isFr ? 'Statut' : 'Status'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {csvPreview.matches
                      .filter((m) => m.hasChange)
                      .slice(0, 60)
                      .map((m) => (
                        <tr key={m.uuid}>
                          <td className="px-2 py-1 font-semibold">{m.code}</td>
                          <td className="px-2 py-1 text-slate-400">{m.matchedBy}</td>
                          <td className="px-2 py-1 text-right">
                            {m.oldProgress}% →{' '}
                            <span className="text-emerald-600 font-semibold">
                              {m.newProgress ?? m.oldProgress}%
                            </span>
                          </td>
                          <td className="px-2 py-1">
                            {m.oldStatus} → {m.newStatus ?? m.oldStatus}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
            {csvPreview.unmatchedKeys.length > 0 && (
              <div className="text-[11px] text-amber-700 dark:text-amber-400">
                {isFr ? 'Non trouvés' : 'Unmatched'}: {csvPreview.unmatchedKeys.join(', ')}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Version History & Plan Comparison */}
      <section className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <History className="w-3.5 h-3.5 text-indigo-600" />
          <span>
            {isFr
              ? 'Historique de versions & comparaison'
              : 'Version History & Plan Comparison'}
          </span>
        </h3>

        <div className="flex items-center gap-2 flex-wrap">
          <input
            type="text"
            value={snapLabel}
            onChange={(e) => setSnapLabel(e.target.value)}
            placeholder={isFr ? 'Libellé (ex: Indice B)' : 'Snapshot label (e.g. Rev B)'}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs flex-1 min-w-[160px]"
          />
          <input
            type="text"
            value={snapNote}
            onChange={(e) => setSnapNote(e.target.value)}
            placeholder={isFr ? 'Note optionnelle' : 'Optional note'}
            className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs flex-1 min-w-[140px]"
          />
          <button
            type="button"
            disabled={snapBusy}
            onClick={handleSaveSnapshot}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isFr ? 'Sauvegarder version' : 'Save snapshot'}</span>
          </button>
        </div>

        {snapshots.length > 0 && (
          <>
            <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded">
              {snapshots.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-950/50"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {s.label}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      Rev {s.documentRevision} · {s.zoneCount} zones · {s.totalArea} m² ·{' '}
                      {s.weightedProgress}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={snapBusy}
                      onClick={() => handleRestoreSnapshot(s.id)}
                      title={isFr ? 'Restaurer cette version' : 'Restore snapshot'}
                      className="p-1.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSnapshot(s.id)}
                      title={isFr ? 'Supprimer' : 'Delete'}
                      className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap pt-1">
              <select
                value={compareFromId}
                onChange={(e) => setCompareFromId(e.target.value)}
                className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs flex-1 min-w-[140px]"
              >
                <option value="">{isFr ? 'Base...' : 'Baseline...'}</option>
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} (Rev {s.documentRevision})
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">→</span>
              <select
                value={compareToId}
                onChange={(e) => setCompareToId(e.target.value)}
                className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs flex-1 min-w-[140px]"
              >
                <option value="CURRENT">{isFr ? 'Plan actif actuel' : 'Current active plan'}</option>
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} (Rev {s.documentRevision})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={snapBusy || !compareFromId}
                onClick={handleCompareSnapshots}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>{isFr ? 'Comparer' : 'Compare'}</span>
              </button>
            </div>
          </>
        )}

        {diffResult && (
          <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-2">
            <div className="flex items-center gap-3 flex-wrap text-xs font-mono">
              <span className="text-emerald-600">+{diffResult.addedCount}</span>
              <span className="text-red-600">-{diffResult.removedCount}</span>
              <span className="text-amber-600">~{diffResult.modifiedCount}</span>
              <span className="text-slate-400">={diffResult.unchangedCount}</span>
              <span className="text-slate-600 dark:text-slate-300">
                ΔS {diffResult.totalAreaDelta >= 0 ? '+' : ''}
                {diffResult.totalAreaDelta} m²
              </span>
              <span className="text-sky-600">
                ΔAvanc. {diffResult.weightedProgressDelta >= 0 ? '+' : ''}
                {diffResult.weightedProgressDelta}%
              </span>
            </div>
            {diffResult.entries.length > 0 && (
              <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded">
                <table className="w-full text-[11px] font-mono">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 sticky top-0">
                    <tr>
                      <th className="text-left px-2 py-1">Type</th>
                      <th className="text-left px-2 py-1">Code</th>
                      <th className="text-right px-2 py-1">m²</th>
                      <th className="text-right px-2 py-1">{isFr ? 'Avanc.' : 'Prog.'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {diffResult.entries.slice(0, 80).map((entry) => (
                      <tr key={entry.uuid}>
                        <td
                          className={`px-2 py-1 font-semibold ${
                            entry.changeType === 'added'
                              ? 'text-emerald-600'
                              : entry.changeType === 'removed'
                                ? 'text-red-600'
                                : 'text-amber-600'
                          }`}
                        >
                          {entry.changeType}
                        </td>
                        <td className="px-2 py-1">{entry.code}</td>
                        <td className="px-2 py-1 text-right">
                          {entry.changeType === 'modified'
                            ? `${(entry.areaBefore ?? 0).toFixed(1)} → ${(entry.areaAfter ?? 0).toFixed(1)}`
                            : (entry.areaAfter ?? entry.areaBefore ?? 0).toFixed(1)}
                        </td>
                        <td className="px-2 py-1 text-right">
                          {entry.changeType === 'modified'
                            ? `${entry.progressBefore ?? 0}% → ${entry.progressAfter ?? 0}%`
                            : `${entry.progressAfter ?? entry.progressBefore ?? 0}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
