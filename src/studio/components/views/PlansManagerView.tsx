import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Building2, FileUp, FolderKanban, Plug, Plus, Trash2 } from 'lucide-react';
import { probeAutoCadBridge, type BridgeHealthResponse } from '../../services/bridgeClient';
import type { AirportProject, AppLanguage, Level } from '../../schema/types';

interface PlansManagerViewProps {
  project: AirportProject;
  activeLevelId: string;
  onSelectLevel: (id: string) => void;
  onAddLevel: (lv: Level) => void;
  onUpdateLevel: (id: string, patch: Partial<Level>) => void;
  onDeleteLevel: (id: string) => void;
  onOpenDxfWizard: () => void;
  bridgeConnected: boolean;
  onBridgeStatusChange: (connected: boolean) => void;
  lang: AppLanguage;
}

export function PlansManagerView({
  project, activeLevelId, onSelectLevel, onAddLevel, onUpdateLevel, onDeleteLevel,
  onOpenDxfWizard, bridgeConnected, onBridgeStatusChange, lang,
}: PlansManagerViewProps) {
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:5080');
  const [bridgeToken, setBridgeToken] = useState('');
  const [bridgeMsg, setBridgeMsg] = useState<string | null>(null);
  const [bridgeInfo, setBridgeInfo] = useState<BridgeHealthResponse | null>(null);
  const [probing, setProbing] = useState(false);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newElev, setNewElev] = useState('12');

  const handleProbe = async () => {
    setProbing(true);
    setBridgeMsg(null);
    const res = await probeAutoCadBridge(bridgeUrl, bridgeToken);
    onBridgeStatusChange(res.connected);
    setBridgeInfo(res.health ?? null);
    setBridgeMsg(res.connected ? `Connecté à AutoCAD (${res.health?.autocadVersion ?? 'Bridge actif'})` : (res.error ?? 'Échec connexion'));
    setProbing(false);
  };

  const sortedLevels = [...project.levels].sort((a, b) => a.order - b.order);

  const handleCreateLevel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCode.trim() || !newName.trim()) return;
    const maxOrder = sortedLevels.reduce((m, l) => Math.max(m, l.order), 0);
    const palette = ['#6366F1', '#EC4899', '#14B8A6', '#F59E0B', '#0EA5E9'];
    onAddLevel({
      id: `lvl-${Date.now().toString(36)}`,
      code: newCode.trim().toUpperCase(),
      name: newName.trim(),
      elevationMeters: Number(newElev) || 0,
      order: maxOrder + 1,
      drawingIds: [],
      originOffset: { x: 0, y: 0 },
      colorHex: palette[sortedLevels.length % palette.length],
      visible: true,
    });
    setNewCode('');
    setNewName('');
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 studio-canvas-bg">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
              <FolderKanban className="w-5 h-5 text-sky-500" />
              {lang === 'fr' ? 'Plans, Connexion AutoCAD & Gestion Multi-Niveaux' : 'DWG, AutoCAD Bridge & Multi-Level Manager'}
            </h1>
            <p className="text-xs studio-ink-muted mt-1">
              {lang === 'fr' ? 'Mode lecture seule par défaut vis-à-vis du DWG. Importez vos DXF réels bruts ou nettoyés étage par étage.' : 'Read-only DWG mode by default. Import raw or cleaned DXF floor by floor.'}
            </p>
          </div>
          <button type="button" onClick={onOpenDxfWizard} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer shadow-sm">
            <FileUp className="w-4 h-4" />
            {lang === 'fr' ? 'Ouvrir l’assistant DXF / JSON' : 'Open DXF / JSON Wizard'}
          </button>
        </div>

        {/* AutoCAD Local Bridge Panel */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Plug className={`w-4 h-4 ${bridgeConnected ? 'text-emerald-500' : 'studio-ink-muted'}`} />
              <h2 className="font-display text-sm font-bold studio-ink">
                {lang === 'fr' ? 'Bridge AutoCAD C#/.NET (Loopback local uniquement)' : 'AutoCAD C#/.NET Bridge (Loopback only)'}
              </h2>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${bridgeConnected ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-slate-500/15 studio-ink-muted'}`}>
              {bridgeConnected ? 'CONNECTED LIVE' : 'OFFLINE · READ ONLY'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input value={bridgeUrl} onChange={(e) => setBridgeUrl(e.target.value)} className="studio-input px-3 py-2 font-mono" placeholder="http://127.0.0.1:5080" />
            <input value={bridgeToken} onChange={(e) => setBridgeToken(e.target.value)} type="password" className="studio-input px-3 py-2 font-mono" placeholder="Bearer Token (STARTDASHBOARD)" />
            <button type="button" onClick={handleProbe} disabled={probing} className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer">
              {probing ? 'Test en cours...' : (lang === 'fr' ? 'Tester la connexion AutoCAD' : 'Test AutoCAD Connection')}
            </button>
          </div>
          {bridgeMsg && (
            <div className={`p-3 rounded-lg border text-xs ${bridgeConnected ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'}`}>
              {bridgeMsg}
              {bridgeInfo?.activeDocument && <span className="ml-2 font-mono">DWG: {bridgeInfo.activeDocument}</span>}
            </div>
          )}
          <div className="text-[11px] studio-ink-muted leading-relaxed">
            {lang === 'fr'
              ? 'Cibles compilables dans autocad-bridge/ : net48 (AutoCAD 2015/2024), net8.0-windows (AutoCAD 2025/2026) et net10.0-windows (AutoCAD 2027). Sur environnement Linux/Web, la connexion AutoCAD live est inactive : utilisez l’import DXF ou le terminal DEMO.'
              : 'Build targets in autocad-bridge/: net48 (AutoCAD 2015/2024), net8.0-windows (AutoCAD 2025/2026), and net10.0-windows (AutoCAD 2027). Use DXF import or the DEMO terminal when AutoCAD is unavailable.'}
          </div>
        </div>

        {/* Flexible Multi-Level Manager */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-4">
          <h2 className="font-display text-sm font-bold studio-ink flex items-center gap-2">
            <Building2 className="w-4 h-4 text-sky-500" />
            {lang === 'fr' ? 'Gestion flexible des Niveaux / Étages' : 'Flexible Multi-Floor Manager'}
          </h2>
          <div className="divide-y studio-border border studio-border rounded-xl overflow-hidden">
            {sortedLevels.map((lv, idx) => (
              <div key={lv.id} className={`px-4 py-3 flex items-center justify-between gap-3 flex-wrap ${lv.id === activeLevelId ? 'bg-sky-500/6' : 'studio-surface'}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <input type="color" value={lv.colorHex} onChange={(e) => onUpdateLevel(lv.id, { colorHex: e.target.value })} className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent" />
                  <input value={lv.code} onChange={(e) => onUpdateLevel(lv.id, { code: e.target.value })} className="studio-input w-20 px-2 py-1 font-mono font-bold" />
                  <input value={lv.name} onChange={(e) => onUpdateLevel(lv.id, { name: e.target.value })} className="studio-input w-56 px-2.5 py-1" />
                  <label className="text-[11px] studio-ink-muted inline-flex items-center gap-1 font-mono">
                    Z=
                    <input type="number" step="0.5" value={lv.elevationMeters} onChange={(e) => onUpdateLevel(lv.id, { elevationMeters: Number(e.target.value) })} className="studio-input w-16 px-1.5 py-1 font-mono" />
                    m
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => onSelectLevel(lv.id)} className="px-2.5 py-1 rounded-md border studio-border text-[10.5px] font-medium studio-ink hover:bg-sky-500/10 hover:text-sky-600 cursor-pointer">
                    {lang === 'fr' ? 'Afficher' : 'View'}
                  </button>
                  <button type="button" disabled={idx === 0} onClick={() => { const prev = sortedLevels[idx - 1]; onUpdateLevel(lv.id, { order: prev.order }); onUpdateLevel(prev.id, { order: lv.order }); }} className="p-1 rounded hover:bg-slate-500/10 disabled:opacity-30 cursor-pointer">
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" disabled={idx === sortedLevels.length - 1} onClick={() => { const next = sortedLevels[idx + 1]; onUpdateLevel(lv.id, { order: next.order }); onUpdateLevel(next.id, { order: lv.order }); }} className="p-1 rounded hover:bg-slate-500/10 disabled:opacity-30 cursor-pointer">
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" disabled={sortedLevels.length <= 1} onClick={() => onDeleteLevel(lv.id)} className="p-1 rounded hover:bg-red-500/10 text-red-500 disabled:opacity-30 cursor-pointer">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleCreateLevel} className="grid grid-cols-1 md:grid-cols-4 gap-2 pt-1">
            <input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="Code (ex. L2)" className="studio-input px-3 py-1.5 font-mono" />
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nom (ex. Mezzanine / Bureaux)" className="studio-input px-3 py-1.5" />
            <input value={newElev} onChange={(e) => setNewElev(e.target.value)} type="number" step="0.5" placeholder="Altitude (m)" className="studio-input px-3 py-1.5 font-mono" />
            <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> {lang === 'fr' ? 'Ajouter un niveau' : 'Add level'}
            </button>
          </form>
        </div>

        {/* Registered Drawings */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
          <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Références de plans enregistrées' : 'Registered Drawings'}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b studio-border text-[10px] uppercase tracking-wider studio-ink-muted">
                <tr>
                  <th className="text-left py-2 px-2">Fichier</th>
                  <th className="text-left py-2 px-2">Source</th>
                  <th className="text-left py-2 px-2">Unités</th>
                  <th className="text-left py-2 px-2">Système</th>
                  <th className="text-right py-2 px-2">Révision</th>
                </tr>
              </thead>
              <tbody className="divide-y studio-border">
                {project.drawings.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 px-2 font-mono font-semibold studio-ink">{d.fileName}</td>
                    <td className="py-2 px-2"><span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-500/10 studio-ink-2">{d.sourceType}</span></td>
                    <td className="py-2 px-2 font-mono studio-ink-2">{d.units} (×{d.unitToMetersFactor})</td>
                    <td className="py-2 px-2 font-mono studio-ink-muted">{d.coordinateFrame.targetSystem}</td>
                    <td className="py-2 px-2 text-right font-mono studio-ink-2">Rev {d.revision}</td>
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
