import React, { useState } from 'react';
import { Archive, FileCode2, FileDown, FileImage, FileJson, FileSpreadsheet, Printer } from 'lucide-react';
import {
  exportPngSheet,
  exportProjectBundleZip,
  exportProjectJson,
  exportProjectXlsx,
  exportSvgSheet,
  exportZonesCsv,
} from '../../engines/exportEngine';
import type { AirportProject, AppLanguage } from '../../schema/types';

interface ReportsViewProps {
  project: AirportProject;
  activeLevelId: string;
  activeScenarioId: string;
  svgRef: React.RefObject<SVGSVGElement | null>;
  lang: AppLanguage;
}

export function ReportsView({ project, activeLevelId, activeScenarioId, svgRef, lang }: ReportsViewProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [title, setTitle] = useState('Plan de Synthèse Opérationnelle & Zonage');
  const level = project.levels.find((l) => l.id === activeLevelId);
  const scenario = project.scenarios.find((s) => s.id === activeScenarioId);

  const meta = {
    projectName: project.name,
    projectCode: project.code,
    levelLabel: level ? `${level.code} (${level.name})` : activeLevelId,
    scenarioLabel: scenario ? `${scenario.code} · ${scenario.name}` : activeScenarioId,
    title,
    isDemo: project.isDemoData,
    unitsLabel: 'Mètres (m)',
  };

  const run = async (label: string, fn: () => void | Promise<void>) => {
    try {
      await fn();
      setFeedback(`Export "${label}" généré.`);
    } catch (err) {
      setFeedback(`Erreur export : ${(err as Error).message}`);
    }
  };

  const ensureSvg = () => {
    if (svgRef.current) return svgRef.current;
    // Create a minimal snapshot message if canvas is hidden
    throw new Error('Ouvrez d’abord une vue plan (Aperçu, Zonage, BHS, Animation) pour capturer le schéma SVG actif.');
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 studio-canvas-bg">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-xl font-bold studio-ink flex items-center gap-2">
            <FileDown className="w-5 h-5 text-sky-500" />
            {lang === 'fr' ? 'Rapports, Cartouches & Exports Professionnels' : 'Reports, Title Blocks & Exports'}
          </h1>
          <p className="text-xs studio-ink-muted mt-1">
            {lang === 'fr'
              ? 'Plans vectoriels SVG avec cartouche, flèche Nord et mention DÉMO si applicable, classeurs Excel 7 onglets, CSV, JSON v2 et archive ZIP.'
              : 'Vector SVG sheets with title block, North arrow and DEMO badge if applicable, 7-sheet Excel workbook, CSV, JSON v2, and ZIP bundle.'}
          </p>
        </div>

        <div className="p-4 rounded-2xl border studio-border studio-surface space-y-2">
          <label className="text-[10.5px] font-semibold studio-ink-muted uppercase tracking-wider">{lang === 'fr' ? 'Titre du cartouche plan' : 'Drawing Title Block'}</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className="studio-input w-full px-3 py-2 font-medium" />
          <div className="text-[10.5px] font-mono studio-ink-muted">
            {meta.projectCode} · {meta.levelLabel} · {meta.scenarioLabel}
          </div>
        </div>

        {feedback && (
          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-800 dark:text-sky-300">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            { icon: <FileSpreadsheet className="w-5 h-5 text-emerald-500" />, title: 'Excel (.xlsx) — 7 onglets', desc: 'Synthèse, Zones/Surfaces, Flux Passagers, BHS, Scénarios, Avancement Travaux, Anomalies QA.', action: () => run('Excel', () => exportProjectXlsx(project, activeScenarioId)) },
            { icon: <FileCode2 className="w-5 h-5 text-sky-500" />, title: 'Plan SVG avec Cartouche', desc: 'Export vectoriel sans perte (titre, date, flèche Nord, légende, scénario, bandeau DÉMO).', action: () => run('SVG', () => exportSvgSheet(ensureSvg(), meta)) },
            { icon: <FileImage className="w-5 h-5 text-indigo-500" />, title: 'Image PNG Haute Définition', desc: 'Rendu raster 2100×1440 px prêt pour présentations et rapports.', action: () => run('PNG', () => exportPngSheet(ensureSvg(), meta)) },
            { icon: <Printer className="w-5 h-5 text-slate-500" />, title: 'PDF / Impression directe', desc: 'Génère une impression PDF via le navigateur avec mise en page propre.', action: () => run('PDF', () => window.print()) },
            { icon: <FileSpreadsheet className="w-5 h-5 text-teal-500" />, title: 'Tableau Zones (CSV UTF-8)', desc: 'Compatible Excel (BOM UTF-8, séparateur ;) pour exploitation externe.', action: () => run('CSV', () => exportZonesCsv(project)) },
            { icon: <FileJson className="w-5 h-5 text-amber-500" />, title: 'Sauvegarde Projet JSON v2.0', desc: 'Export complet du modèle 5 couches (géométrie, zonage, flux, BHS, scénarios, chantier).', action: () => run('JSON', () => exportProjectJson(project)) },
            { icon: <Archive className="w-5 h-5 text-purple-500" />, title: 'Archive complète (.zip)', desc: 'Package regroupant le projet JSON v2, README et le plan SVG actif si ouvert.', action: () => run('ZIP', () => exportProjectBundleZip(project, activeScenarioId, svgRef.current, level?.code ?? 'ALL')) },
          ].map((card) => (
            <button
              key={card.title}
              type="button"
              onClick={card.action}
              className="text-left p-5 rounded-2xl border studio-border studio-surface hover:border-sky-500/60 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="w-9 h-9 rounded-xl studio-surface-alt border studio-border flex items-center justify-center">
                  {card.icon}
                </div>
                <div className="font-display text-sm font-bold studio-ink">{card.title}</div>
                <div className="text-[11px] studio-ink-muted leading-relaxed">{card.desc}</div>
              </div>
              <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                {lang === 'fr' ? 'Télécharger / Générer →' : 'Generate / Export →'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
