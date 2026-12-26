import React, { useState } from 'react';
import { Palette, Plus, RotateCcw, Settings2, ShieldCheck } from 'lucide-react';
import type { AirportProject, AppLanguage, Category, FlowColorPalette, Lot } from '../../schema/types';

interface SettingsViewProps {
  project: AirportProject;
  onUpdateFlowColors: (colors: Partial<FlowColorPalette>) => void;
  onAddCategory: (cat: Category) => void;
  onAddLot: (lot: Lot) => void;
  onToggleSeparationRule: (id: string) => void;
  onResetDemo: () => void;
  lang: AppLanguage;
}

export function SettingsView({
  project, onUpdateFlowColors, onAddCategory, onAddLot, onToggleSeparationRule, onResetDemo, lang,
}: SettingsViewProps) {
  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#0EA5E9');
  const [lotCode, setLotCode] = useState('');
  const [lotName, setLotName] = useState('');
  const [lotColor, setLotColor] = useState('#8B5CF6');

  const flowEntries: Array<{ key: keyof FlowColorPalette; fr: string; en: string }> = [
    { key: 'departure', fr: 'Passagers Départ', en: 'Departures' },
    { key: 'arrival', fr: 'Passagers Arrivée', en: 'Arrivals' },
    { key: 'transfer', fr: 'Correspondances', en: 'Transfers' },
    { key: 'public', fr: 'Circulation Publique', en: 'Public' },
    { key: 'baggage', fr: 'Bagages BHS', en: 'BHS Baggage' },
    { key: 'vehicle', fr: 'Véhicules', en: 'Vehicles' },
    { key: 'staff', fr: 'Personnel', en: 'Staff' },
    { key: 'prm', fr: 'PMR / Accessibilité', en: 'PRM' },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-6 studio-canvas-bg">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-sky-500" />
              {lang === 'fr' ? 'Paramètres, Bibliothèques & Règles Métier' : 'Settings, Libraries & Standards'}
            </h1>
            <p className="text-xs studio-ink-muted mt-1">
              {lang === 'fr' ? 'Couleurs personnalisables, catégories fonctionnelles, lots travaux et règles de séparation.' : 'Customizable flow palette, functional categories, work lots, and separation rules.'}
            </p>
          </div>
          <button type="button" onClick={onResetDemo} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10 text-xs font-medium hover:bg-amber-500/20 cursor-pointer">
            <RotateCcw className="w-3.5 h-3.5" />
            {lang === 'fr' ? 'Réinitialiser le terminal DÉMO' : 'Reset DEMO terminal'}
          </button>
        </div>

        {/* Flow Color Palette */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
          <h2 className="font-display text-sm font-bold studio-ink flex items-center gap-2"><Palette className="w-4 h-4 text-sky-500" /> {lang === 'fr' ? 'Palette de couleurs des flux' : 'Flow Color Palette'}</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {flowEntries.map((fe) => (
              <label key={fe.key} className="p-2.5 rounded-xl border studio-border studio-surface-alt flex items-center gap-2.5 cursor-pointer">
                <input
                  type="color"
                  value={project.graphicStyle.flowColors[fe.key]}
                  onChange={(e) => onUpdateFlowColors({ [fe.key]: e.target.value })}
                  className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium studio-ink truncate">{lang === 'fr' ? fe.fr : fe.en}</div>
                  <div className="text-[10px] font-mono studio-ink-muted">{project.graphicStyle.flowColors[fe.key]}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* Separation Rules */}
        <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
          <h2 className="font-display text-sm font-bold studio-ink flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-500" /> {lang === 'fr' ? 'Règles de séparation des flux' : 'Flow Separation Rules'}</h2>
          {project.separationRules.map((r) => (
            <label key={r.id} className="p-3 rounded-xl border studio-border studio-surface-alt flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-semibold studio-ink">{r.name}</div>
                <div className="text-[11px] studio-ink-muted mt-0.5">{r.description}</div>
              </div>
              <input type="checkbox" checked={r.enabled} onChange={() => onToggleSeparationRule(r.id)} className="accent-sky-600 mt-1" />
            </label>
          ))}
        </div>

        {/* Custom Category + Lot Creators */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Créer une catégorie fonctionnelle' : 'Add Custom Category'}</h2>
            <div className="flex gap-2">
              <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="w-9 h-8 rounded cursor-pointer border-0 bg-transparent" />
              <input value={catCode} onChange={(e) => setCatCode(e.target.value)} placeholder="Code" className="studio-input w-20 px-2 font-mono" />
              <input value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Nom catégorie" className="studio-input flex-1 px-2.5" />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!catCode.trim() || !catName.trim()) return;
                onAddCategory({ id: `cat-custom-${Date.now().toString(36)}`, code: catCode.trim().toUpperCase(), name: catName.trim(), domain: 'CUSTOM', colorHex: catColor, defaultAccessLevel: 'PUBLIC', isCustom: true });
                setCatCode(''); setCatName('');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {lang === 'fr' ? 'Ajouter catégorie' : 'Add category'}
            </button>
          </div>

          <div className="rounded-2xl border studio-border studio-surface p-5 space-y-3">
            <h2 className="font-display text-sm font-bold studio-ink">{lang === 'fr' ? 'Créer un lot travaux' : 'Add Work Lot'}</h2>
            <div className="flex gap-2">
              <input type="color" value={lotColor} onChange={(e) => setLotColor(e.target.value)} className="w-9 h-8 rounded cursor-pointer border-0 bg-transparent" />
              <input value={lotCode} onChange={(e) => setLotCode(e.target.value)} placeholder="LOT-07" className="studio-input w-24 px-2 font-mono" />
              <input value={lotName} onChange={(e) => setLotName(e.target.value)} placeholder="Nom du lot" className="studio-input flex-1 px-2.5" />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!lotCode.trim() || !lotName.trim()) return;
                onAddLot({ id: `lot-${Date.now().toString(36)}`, code: lotCode.trim().toUpperCase(), name: lotName.trim(), colorHex: lotColor, order: project.lots.length + 1, visible: true });
                setLotCode(''); setLotName('');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {lang === 'fr' ? 'Ajouter lot' : 'Add lot'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
