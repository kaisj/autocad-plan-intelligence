import React from 'react';
import { AlertTriangle, Crosshair, Layers, Shield, Trash2, X } from 'lucide-react';
import type {
  AccessRestriction,
  AirportProject,
  AppLanguage,
  CirculationNode,
  CirculationSegment,
  Equipment,
  ProgressRecord,
  Zone,
} from '../schema/types';
import type { SelectionTarget } from './PlanCanvas';
import { ACCESS_LABELS } from '../i18n';

interface RightInspectorDrawerProps {
  project: AirportProject;
  selectedTargets: SelectionTarget[];
  onClose: () => void;
  onUpdateZone: (id: string, patch: Partial<Zone>) => void;
  onUpdateProgress: (zoneId: string, patch: Partial<ProgressRecord>) => void;
  onUpdateNode: (id: string, patch: Partial<CirculationNode>) => void;
  onUpdateSegment: (id: string, patch: Partial<CirculationSegment>) => void;
  onUpdateEquipment: (id: string, patch: Partial<Equipment>) => void;
  onDeleteEquipment: (id: string) => void;
  onJumpToLevel: (lvId: string) => void;
  lang: AppLanguage;
}

function ProvenanceBadge({ src }: { src: string }) {
  const col =
    src === 'DEMO_SAMPLE' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' :
    src === 'USER_INPUT' ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30' :
    src === 'ESTIMATED' ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30' :
    'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  return <span className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-semibold ${col}`}>{src.replace('_', ' ')}</span>;
}

export function RightInspectorDrawer({
  project, selectedTargets, onClose, onUpdateZone, onUpdateProgress,
  onUpdateNode, onUpdateSegment, onUpdateEquipment, onDeleteEquipment, onJumpToLevel, lang,
}: RightInspectorDrawerProps) {
  const primary = selectedTargets[0];

  if (!primary) {
    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col items-center justify-center p-6 text-center z-10">
        <Layers className="w-8 h-8 studio-ink-muted opacity-40 mb-2" />
        <p className="text-xs font-semibold studio-ink">{lang === 'fr' ? 'Aucune sélection' : 'Nothing selected'}</p>
        <p className="text-[11px] studio-ink-muted mt-1 leading-relaxed">
          {lang === 'fr'
            ? 'Cliquez sur une zone, un nœud, un segment ou un équipement BHS pour afficher et éditer ses propriétés.'
            : 'Click any zone, node, segment, or BHS equipment to inspect and edit its properties.'}
        </p>
      </aside>
    );
  }

  // Multi-zone summary
  if (selectedTargets.length > 1 && selectedTargets.every((t) => t.kind === 'ZONE')) {
    const zones = selectedTargets.map((t) => project.zones.find((z) => z.id === t.id)).filter(Boolean) as Zone[];
    const totalArea = zones.reduce((s, z) => s + z.areaMeters2, 0);
    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col overflow-hidden z-10">
        <div className="px-4 py-3 border-b studio-border flex items-center justify-between">
          <div>
            <div className="text-xs font-bold studio-ink">{zones.length} {lang === 'fr' ? 'zones sélectionnées' : 'zones selected'}</div>
            <div className="font-mono text-[10px] studio-ink-muted">{totalArea.toFixed(1)} m² total</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-3 overflow-y-auto space-y-1.5">
          {zones.map((z) => (
            <div key={z.id} className="px-2.5 py-1.5 rounded-lg border studio-border studio-surface-alt flex items-center justify-between text-[11px]">
              <span className="font-mono font-semibold studio-ink">{z.code}</span>
              <span className="font-mono studio-ink-muted">{z.areaMeters2.toFixed(1)} m²</span>
            </div>
          ))}
        </div>
      </aside>
    );
  }

  // ZONE
  if (primary.kind === 'ZONE') {
    const zone = project.zones.find((z) => z.id === primary.id);
    if (!zone) return null;
    const prog = project.progressRecords.find((r) => r.zoneId === zone.id);
    const issues = project.validationIssues.filter((i) => i.targetRef === zone.id && i.status === 'OPEN');
    const level = project.levels.find((l) => l.id === zone.levelId);

    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col overflow-hidden z-10">
        <div className="px-4 py-3 border-b studio-border flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-bold studio-ink">{zone.code}</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-500/10 studio-ink-2">{level?.code}</span>
              <ProvenanceBadge src={zone.identificationSource} />
            </div>
            <div className="text-[11px] studio-ink-muted truncate mt-0.5">{zone.name}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Metrics strip */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-lg border studio-border studio-surface-alt">
              <div className="text-[10px] studio-ink-muted">{lang === 'fr' ? 'Surface nette' : 'Net area'}</div>
              <div className="font-mono text-sm font-bold studio-ink tabular-nums">{zone.areaMeters2.toFixed(2)} m²</div>
            </div>
            <div className="p-2.5 rounded-lg border studio-border studio-surface-alt">
              <div className="text-[10px] studio-ink-muted">{lang === 'fr' ? 'Périmètre' : 'Perimeter'}</div>
              <div className="font-mono text-sm font-bold studio-ink tabular-nums">{zone.perimeterMeters.toFixed(2)} m</div>
            </div>
          </div>

          {issues.length > 0 && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1">
              {issues.map((iss) => (
                <div key={iss.id} className="flex items-start gap-1.5 text-[10.5px] text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{lang === 'fr' ? iss.titleFr : iss.titleEn}</span>
                </div>
              ))}
            </div>
          )}

          {/* Core Functional Properties */}
          <div className="space-y-2.5">
            <div>
              <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Nom officiel' : 'Official name'}</label>
              <input value={zone.name} onChange={(e) => onUpdateZone(zone.id, { name: e.target.value, identificationSource: 'MANUAL', identificationConfidence: 1, verifiedByUser: true })} className="studio-input w-full px-2.5 py-1.5" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold studio-ink-muted block mb-1">Code</label>
                <input value={zone.code} onChange={(e) => onUpdateZone(zone.id, { code: e.target.value })} className="studio-input w-full px-2.5 py-1.5 font-mono" />
              </div>
              <div>
                <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Niveau' : 'Level'}</label>
                <select value={zone.levelId} onChange={(e) => onUpdateZone(zone.id, { levelId: e.target.value })} className="studio-input w-full px-2 py-1.5 font-mono">
                  {project.levels.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Catégorie fonctionnelle' : 'Functional category'}</label>
              <select value={zone.categoryId} onChange={(e) => onUpdateZone(zone.id, { categoryId: e.target.value })} className="studio-input w-full px-2 py-1.5">
                {project.categories.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-semibold studio-ink-muted block mb-1 flex items-center gap-1"><Shield className="w-3 h-3" /> {lang === 'fr' ? 'Restriction d’accès' : 'Access restriction'}</label>
              <select value={zone.accessRestriction} onChange={(e) => onUpdateZone(zone.id, { accessRestriction: e.target.value as AccessRestriction })} className="studio-input w-full px-2 py-1.5">
                {Object.entries(ACCESS_LABELS).map(([k, v]) => <option key={k} value={k}>{lang === 'fr' ? v.fr : v.en}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Lot travaux' : 'Work lot'}</label>
              <select value={zone.lotId ?? 'lot-unassigned'} onChange={(e) => onUpdateZone(zone.id, { lotId: e.target.value })} className="studio-input w-full px-2 py-1.5">
                {project.lots.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'Capacité théorique (pax)' : 'Theoretical capacity'}</label>
                <ProvenanceBadge src={zone.theoreticalCapacity.dataSource} />
              </div>
              <input
                type="number"
                value={zone.theoreticalCapacity.value ?? ''}
                placeholder={lang === 'fr' ? 'Non renseigné' : 'Not set'}
                onChange={(e) => {
                  const v = e.target.value === '' ? null : Number(e.target.value);
                  onUpdateZone(zone.id, {
                    theoreticalCapacity: { value: v, unit: 'pax', dataSource: 'USER_INPUT', isEstimate: false, assumptions: ['Saisie utilisateur manuelle.'] },
                  });
                }}
                className="studio-input w-full px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Observations' : 'Notes'}</label>
              <textarea rows={2} value={zone.observations} onChange={(e) => onUpdateZone(zone.id, { observations: e.target.value })} className="studio-input w-full px-2.5 py-1.5 resize-none" />
            </div>
          </div>

          {/* Independent Construction Progress snippet */}
          <div className="border-t studio-border pt-3 space-y-2">
            <div className="text-[10px] font-bold tracking-wider studio-ink-muted">
              {lang === 'fr' ? 'SUIVI CHANTIER (INDÉPENDANT)' : 'CONSTRUCTION (INDEPENDENT)'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={prog?.status ?? 'NOT_STARTED'} onChange={(e) => onUpdateProgress(zone.id, { status: e.target.value })} className="studio-input px-2 py-1.5 text-[11px]">
                {project.constructionStatuses.map((s) => <option key={s.id} value={s.id}>{lang === 'fr' ? s.labelFr : s.labelEn}</option>)}
              </select>
              <input type="number" min={0} max={100} value={prog?.percentComplete ?? 0} onChange={(e) => onUpdateProgress(zone.id, { percentComplete: Math.max(0, Math.min(100, Number(e.target.value))) })} className="studio-input px-2 py-1.5 font-mono" />
            </div>
            <input value={prog?.contractor ?? ''} onChange={(e) => onUpdateProgress(zone.id, { contractor: e.target.value })} placeholder={lang === 'fr' ? 'Entreprise' : 'Contractor'} className="studio-input w-full px-2.5 py-1.5" />
          </div>

          <div className="border-t studio-border pt-3 text-[10px] font-mono studio-ink-muted space-y-0.5">
            <div>geomRefs: {zone.geometryRefs.length} · conf: {Math.round(zone.identificationConfidence * 100)}%</div>
            <div>adjacentes: {zone.adjacentZoneIds.length} zone(s)</div>
          </div>
        </div>
      </aside>
    );
  }

  // NODE
  if (primary.kind === 'NODE') {
    const node = project.nodes.find((n) => n.id === primary.id);
    if (!node) return null;
    const otherLvId = node.connectedLevelIds?.find((id) => id !== node.levelId);
    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col overflow-hidden z-10">
        <div className="px-4 py-3 border-b studio-border flex items-center justify-between">
          <div>
            <div className="font-mono text-xs font-bold studio-ink">{node.code}</div>
            <div className="text-[10px] studio-ink-muted">{node.type}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">Label</label>
            <input value={node.label} onChange={(e) => onUpdateNode(node.id, { label: e.target.value })} className="studio-input w-full px-2.5 py-1.5" />
          </div>
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Temps de traitement (s)' : 'Processing time (s)'}</label>
            <input
              type="number"
              value={node.processingTimeSec?.value ?? ''}
              placeholder="0"
              onChange={(e) => onUpdateNode(node.id, { processingTimeSec: { value: e.target.value === '' ? null : Number(e.target.value), unit: 's', dataSource: 'USER_INPUT', isEstimate: false } })}
              className="studio-input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <div className="font-mono text-[10px] studio-ink-muted">WCS: X {node.position.x.toFixed(2)} · Y {node.position.y.toFixed(2)} m</div>
          {otherLvId && (
            <button type="button" onClick={() => onJumpToLevel(otherLvId)} className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer">
              <Crosshair className="w-3.5 h-3.5" />
              {lang === 'fr' ? 'Aller à l’étage relié' : 'Jump to linked floor'} ({project.levels.find((l) => l.id === otherLvId)?.code})
            </button>
          )}
        </div>
      </aside>
    );
  }

  // SEGMENT
  if (primary.kind === 'SEGMENT') {
    const seg = project.segments.find((s) => s.id === primary.id);
    if (!seg) return null;
    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col overflow-hidden z-10">
        <div className="px-4 py-3 border-b studio-border flex items-center justify-between">
          <div>
            <div className="font-mono text-xs font-bold studio-ink">{seg.code}</div>
            <div className="text-[10px] studio-ink-muted">{seg.flowDomain} · {seg.lengthMeters} m</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Sens de circulation' : 'Direction'}</label>
            <select value={seg.direction} onChange={(e) => onUpdateSegment(seg.id, { direction: e.target.value as CirculationSegment['direction'] })} className="studio-input w-full px-2.5 py-1.5">
              <option value="ONE_WAY">{lang === 'fr' ? 'Sens unique' : 'One way'}</option>
              <option value="BIDIRECTIONAL">{lang === 'fr' ? 'Bidirectionnel' : 'Bidirectional'}</option>
            </select>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'Capacité max' : 'Max capacity'} ({seg.maxCapacityPerHour.unit})</label>
              <ProvenanceBadge src={seg.maxCapacityPerHour.dataSource} />
            </div>
            <input
              type="number"
              value={seg.maxCapacityPerHour.value ?? ''}
              onChange={(e) => onUpdateSegment(seg.id, { maxCapacityPerHour: { value: e.target.value === '' ? null : Number(e.target.value), unit: seg.maxCapacityPerHour.unit, dataSource: 'USER_INPUT', isEstimate: false } })}
              className="studio-input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Largeur utile (m)' : 'Usable width (m)'}</label>
            <input
              type="number" step="0.5"
              value={seg.widthMeters.value ?? ''}
              onChange={(e) => onUpdateSegment(seg.id, { widthMeters: { value: e.target.value === '' ? null : Number(e.target.value), unit: 'm', dataSource: 'USER_INPUT', isEstimate: false } })}
              className="studio-input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs studio-ink cursor-pointer">
            <input type="checkbox" checked={seg.active} onChange={(e) => onUpdateSegment(seg.id, { active: e.target.checked })} className="accent-sky-600" />
            {lang === 'fr' ? 'Segment ouvert / actif' : 'Segment open / active'}
          </label>
        </div>
      </aside>
    );
  }

  // BHS EQUIPMENT
  if (primary.kind === 'EQUIPMENT') {
    const eq = project.equipment.find((e) => e.id === primary.id);
    if (!eq) return null;
    return (
      <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col overflow-hidden z-10">
        <div className="px-4 py-3 border-b studio-border flex items-center justify-between">
          <div>
            <div className="font-mono text-xs font-bold studio-ink">{eq.code}</div>
            <div className="text-[10px] studio-ink-muted">{eq.type}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Nom' : 'Name'}</label>
            <input value={eq.name} onChange={(e) => onUpdateEquipment(eq.id, { name: e.target.value })} className="studio-input w-full px-2.5 py-1.5" />
          </div>
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'État opérationnel' : 'Status'}</label>
            <select value={eq.status} onChange={(e) => onUpdateEquipment(eq.id, { status: e.target.value as Equipment['status'] })} className="studio-input w-full px-2.5 py-1.5">
              <option value="OPERATIONAL">{lang === 'fr' ? 'Opérationnel' : 'Operational'}</option>
              <option value="DEGRADED">{lang === 'fr' ? 'Dégradé' : 'Degraded'}</option>
              <option value="OUT_OF_SERVICE">{lang === 'fr' ? 'Hors service / Bloqué' : 'Out of service'}</option>
              <option value="PLANNED">{lang === 'fr' ? 'Prévu' : 'Planned'}</option>
            </select>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-semibold studio-ink-muted">{lang === 'fr' ? 'Capacité (bags/h)' : 'Capacity (bags/h)'}</label>
              <ProvenanceBadge src={eq.capacityBagsPerHour.dataSource} />
            </div>
            <input
              type="number"
              value={eq.capacityBagsPerHour.value ?? ''}
              placeholder={lang === 'fr' ? 'Non renseigné' : 'Not set'}
              onChange={(e) => onUpdateEquipment(eq.id, { capacityBagsPerHour: { value: e.target.value === '' ? null : Number(e.target.value), unit: 'bags/h', dataSource: 'USER_INPUT', isEstimate: false, assumptions: ['Capacité saisie par l’utilisateur.'] } })}
              className="studio-input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Vitesse convoyeur (m/s)' : 'Speed (m/s)'}</label>
            <input
              type="number" step="0.1"
              value={eq.speedMps.value ?? ''}
              onChange={(e) => onUpdateEquipment(eq.id, { speedMps: { value: e.target.value === '' ? null : Number(e.target.value), unit: 'm/s', dataSource: 'USER_INPUT', isEstimate: false } })}
              className="studio-input w-full px-2.5 py-1.5 font-mono"
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold studio-ink-muted block mb-1">{lang === 'fr' ? 'Connecté vers (sorties)' : 'Downstream connections'}</label>
            <div className="text-[10px] font-mono studio-ink-2">
              {eq.connectedToEquipmentIds.length === 0 ? (lang === 'fr' ? 'Aucune sortie liée' : 'No downstream links') : eq.connectedToEquipmentIds.map((id) => project.equipment.find((e) => e.id === id)?.code ?? id).join(' → ')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDeleteEquipment(eq.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-medium cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {lang === 'fr' ? 'Retirer équipement' : 'Remove equipment'}
          </button>
        </div>
      </aside>
    );
  }

  // ISSUE
  const issue = project.validationIssues.find((i) => i.id === primary.id);
  if (!issue) return null;
  return (
    <aside className="w-[304px] shrink-0 border-l studio-border studio-surface flex flex-col p-4 space-y-3 z-10 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">{issue.code}</span>
        <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-500/10 studio-ink-muted cursor-pointer"><X className="w-4 h-4" /></button>
      </div>
      <div className="font-semibold studio-ink">{lang === 'fr' ? issue.titleFr : issue.titleEn}</div>
      <p className="text-[11px] studio-ink-2 leading-relaxed">{lang === 'fr' ? issue.descriptionFr : issue.descriptionEn}</p>
      {issue.suggestedFixFr && (
        <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[11px] text-sky-800 dark:text-sky-300">
          {lang === 'fr' ? issue.suggestedFixFr : issue.suggestedFixEn}
        </div>
      )}
    </aside>
  );
}
