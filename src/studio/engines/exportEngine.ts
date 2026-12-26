/**
 * Export Engine — Real professional exports:
 *   - SVG with engineering cartouche (title, project, level, scenario, scale, legend, date, DEMO banner)
 *   - PNG rasterized via HTMLCanvas from SVG
 *   - Multi-sheet Excel (.xlsx) via SheetJS
 *   - CSV (UTF-8 BOM for Excel)
 *   - Versioned JSON project backup
 *   - Complete ZIP archive via JSZip
 */
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { AirportProject } from '../schema/types';
import { computeProjectAnalytics } from './analyticsEngine';
import { computeConstructionSummary } from './constructionProgressEngine';
import { compareScenarios } from './scenarioEngine';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 500);
}

export function exportProjectJson(project: AirportProject, filename?: string): void {
  const json = JSON.stringify(project, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, filename ?? `${project.code.toLowerCase()}-v2.json`);
}

function escapeCsv(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportZonesCsv(project: AirportProject): void {
  const catById = new Map(project.categories.map((c) => [c.id, c]));
  const lotById = new Map(project.lots.map((l) => [l.id, l]));
  const lvById = new Map(project.levels.map((l) => [l.id, l]));
  const recByZ = new Map(project.progressRecords.map((r) => [r.zoneId, r]));
  const header = ['Code', 'Nom', 'Niveau', 'Catégorie', 'Domaine', 'Lot', 'Surface_m2', 'Périmètre_m', 'Accès', 'Cap_Théorique', 'Source_ID', 'Confiance', 'Statut_Travaux', 'Avancement_%', 'Entreprise'];
  const rows = project.zones.map((z) => {
    const cat = catById.get(z.categoryId);
    const lot = lotById.get(z.lotId ?? '');
    const lv = lvById.get(z.levelId);
    const rec = recByZ.get(z.id);
    return [
      z.code, z.name, lv?.code ?? z.levelId, cat?.name ?? z.categoryId, cat?.domain ?? '',
      lot?.name ?? '', z.areaMeters2.toFixed(2), z.perimeterMeters.toFixed(2), z.accessRestriction,
      z.theoreticalCapacity.value ?? '', z.identificationSource, Math.round(z.identificationConfidence * 100) + '%',
      rec?.status ?? '', rec?.percentComplete ?? 0, rec?.contractor ?? '',
    ].map(escapeCsv).join(';');
  });
  const csv = '\uFEFF' + [header.join(';'), ...rows].join('\n');
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${project.code.toLowerCase()}-zones.csv`);
}

export function exportProjectXlsx(project: AirportProject, activeScenarioId: string): void {
  const wb = XLSX.utils.book_new();
  const catById = new Map(project.categories.map((c) => [c.id, c]));
  const lotById = new Map(project.lots.map((l) => [l.id, l]));
  const lvById = new Map(project.levels.map((l) => [l.id, l]));
  const recByZ = new Map(project.progressRecords.map((r) => [r.zoneId, r]));

  // Sheet 1: Project Meta
  const metaRows = [
    ['Projet', project.name],
    ['Code', project.code],
    ['Schéma IR', project.schemaVersion],
    ['Données de démonstration', project.isDemoData ? 'OUI (FICTIF)' : 'NON'],
    ['Scénario actif', project.scenarios.find((s) => s.id === activeScenarioId)?.name ?? activeScenarioId],
    ['Date export', new Date().toISOString()],
    ['Nb niveaux', project.levels.length],
    ['Nb zones', project.zones.length],
    ['Nb nœuds', project.nodes.length],
    ['Nb segments', project.segments.length],
    ['Nb équipements BHS', project.equipment.length],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(metaRows), 'Synthese');

  // Sheet 2: Zones
  const zoneRows = project.zones.map((z) => ({
    Code: z.code,
    Nom: z.name,
    Niveau: lvById.get(z.levelId)?.code ?? z.levelId,
    Categorie: catById.get(z.categoryId)?.name ?? '',
    Domaine: catById.get(z.categoryId)?.domain ?? '',
    Lot: lotById.get(z.lotId ?? '')?.name ?? '',
    Surface_m2: z.areaMeters2,
    Perimetre_m: z.perimeterMeters,
    Acces: z.accessRestriction,
    Capacite_Theorique: z.theoreticalCapacity.value ?? 'N/D',
    Source_Capacite: z.theoreticalCapacity.dataSource,
    Source_ID: z.identificationSource,
    Confiance_Pct: Math.round(z.identificationConfidence * 100),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(zoneRows), 'Zones_Surfaces');

  // Sheet 3: Passenger Flows
  const analytics = computeProjectAnalytics(project, activeScenarioId);
  const flowRows = project.passengerFlows.map((f) => ({
    Code: f.code,
    Nom: f.name,
    Type: f.type,
    Perimetre: f.scope,
    Debit_pax_h: f.hourlyRate.value ?? 'N/D',
    Source: f.hourlyRate.dataSource,
    Distance_m: analytics.passengerAnalysis.flowMetrics[f.id]?.distanceMeters ?? '',
    Temps_Estime_s: analytics.passengerAnalysis.flowMetrics[f.id]?.estimatedTravelTimeSec ?? 'N/D',
    Periode: f.periodLabel,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(flowRows), 'Flux_Passagers');

  // Sheet 4: BHS Equipment
  const bhsRows = analytics.bhsAnalysis.equipmentLoads.map((e) => ({
    Code: e.code,
    Nom: e.name,
    Type: e.type,
    Niveau: lvById.get(e.levelId)?.code ?? e.levelId,
    Statut: e.status,
    Charge_bags_h: e.loadBagsPerHour,
    Capacite_bags_h: e.capacityBagsPerHour ?? 'N/D',
    Utilisation_Pct: e.utilizationPct ?? 'N/D',
    Diagnostic: e.health,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bhsRows), 'BHS_Equipements');

  // Sheet 5: Scenarios Comparison
  const comp = compareScenarios(project, project.scenarios.map((s) => s.id));
  const scnRows = comp.map((c) => ({
    Code: c.code,
    Nom: c.name,
    Verrouille: c.isLocked ? 'OUI' : 'NON',
    Pax_h: c.summary.totalPaxPerHour,
    Bags_h: c.summary.totalBagsPerHour,
    Veh_h: c.summary.totalVehiclesPerHour,
    Temps_Moyen_s: c.summary.avgTravelTimeSec ?? 'N/D',
    Segments_Surcharges: c.summary.overloadedSegments.length,
    BHS_Satures: c.summary.overloadedEquipment.length,
    Conflits_Croisement: c.summary.crossingConflicts,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scnRows), 'Scenarios');

  // Sheet 6: Construction Progress
  const progSummary = computeConstructionSummary(project.zones, project.lots, project.progressRecords, project.constructionStatuses);
  const progRows = project.zones.map((z) => {
    const r = recByZ.get(z.id);
    return {
      Zone_Code: z.code,
      Zone_Nom: z.name,
      Lot: lotById.get(z.lotId ?? '')?.name ?? '',
      Surface_m2: z.areaMeters2,
      Statut: r?.status ?? 'NOT_STARTED',
      Avancement_Pct: r?.percentComplete ?? 0,
      Entreprise: r?.contractor ?? '',
      Responsable: r?.responsible ?? '',
      Debut_Prevu: r?.plannedStart ?? '',
      Fin_Prevue: r?.plannedEnd ?? '',
      Fin_Reelle: r?.actualEnd ?? '',
      Observations: r?.observations ?? '',
    };
  });
  progRows.push({
    Zone_Code: 'TOTAL',
    Zone_Nom: `Moy. simple ${progSummary.simpleAveragePct}% / Pondérée ${progSummary.weightedAveragePct}%`,
    Lot: '',
    Surface_m2: progSummary.totalAreaM2,
    Statut: '',
    Avancement_Pct: progSummary.weightedAveragePct,
    Entreprise: '',
    Responsable: '',
    Debut_Prevu: '',
    Fin_Prevue: '',
    Fin_Reelle: '',
    Observations: `Exécutée: ${progSummary.executedAreaM2} m² / Restante: ${progSummary.remainingAreaM2} m²`,
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(progRows), 'Avancement_Travaux');

  // Sheet 7: Validation Issues
  const issueRows = project.validationIssues.map((i) => ({
    Severite: i.severity,
    Categorie: i.category,
    Code: i.code,
    Titre: i.titleFr,
    Description: i.descriptionFr,
    Statut: i.status,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(issueRows), 'Anomalies_QA');

  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  triggerDownload(
    new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${project.code.toLowerCase()}-report.xlsx`
  );
}

/** Wraps the live SVG element inside a clean A3-landscape vector sheet with professional cartouche. */
export function buildFramedSvgSheet(
  svgElement: SVGSVGElement,
  meta: {
    projectName: string;
    projectCode: string;
    levelLabel: string;
    scenarioLabel: string;
    title: string;
    isDemo: boolean;
    unitsLabel?: string;
  }
): string {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  const vb = clone.getAttribute('viewBox') || '0 0 1200 700';
  clone.setAttribute('x', '28');
  clone.setAttribute('y', '66');
  clone.setAttribute('width', '1344');
  clone.setAttribute('height', '760');
  clone.removeAttribute('class');

  const innerSvg = new XMLSerializer().serializeToString(clone);
  const dateStr = new Date().toISOString().slice(0, 10);
  const demoBanner = meta.isDemo
    ? `<rect x="1080" y="18" width="292" height="30" rx="6" fill="#FEF3C7" stroke="#D97706" stroke-width="1.2"/>
       <text x="1226" y="38" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="11" font-weight="700" fill="#92400E">DONNÉES DE DÉMONSTRATION</text>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="960" viewBox="0 0 1400 960">
  <rect width="1400" height="960" fill="#FFFFFF"/>
  <rect x="18" y="14" width="1364" height="932" fill="none" stroke="#0F172A" stroke-width="1.5"/>
  <!-- Header -->
  <text x="34" y="36" font-family="Inter,Arial,sans-serif" font-size="16" font-weight="700" fill="#0F172A">${meta.title}</text>
  <text x="34" y="53" font-family="Inter,Arial,sans-serif" font-size="11" fill="#475569">${meta.projectCode} · ${meta.projectName} · Niveau ${meta.levelLabel} · Scénario ${meta.scenarioLabel}</text>
  ${demoBanner}
  <rect x="28" y="66" width="1344" height="760" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1"/>
  ${innerSvg}
  <!-- Title Block / Cartouche -->
  <g transform="translate(28,842)">
    <rect width="1344" height="90" fill="#F8FAFC" stroke="#0F172A" stroke-width="1"/>
    <line x1="420" y1="0" x2="420" y2="90" stroke="#CBD5E1"/>
    <line x1="760" y1="0" x2="760" y2="90" stroke="#CBD5E1"/>
    <line x1="1080" y1="0" x2="1080" y2="90" stroke="#CBD5E1"/>
    <text x="16" y="26" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#64748B">PROJET</text>
    <text x="16" y="48" font-family="Inter,Arial,sans-serif" font-size="14" font-weight="700" fill="#0F172A">${meta.projectName}</text>
    <text x="16" y="70" font-family="monospace" font-size="11" fill="#475569">Code: ${meta.projectCode} · IR v2.0</text>
    <text x="436" y="26" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#64748B">NIVEAU / SCÉNARIO</text>
    <text x="436" y="48" font-family="Inter,Arial,sans-serif" font-size="13" font-weight="600" fill="#0F172A">${meta.levelLabel}</text>
    <text x="436" y="70" font-family="Inter,Arial,sans-serif" font-size="11" fill="#475569">${meta.scenarioLabel}</text>
    <text x="776" y="26" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#64748B">COORDONNÉES / UNITÉS</text>
    <text x="776" y="48" font-family="monospace" font-size="12" fill="#0F172A">WCS · ${meta.unitsLabel ?? 'Mètres (m)'}</text>
    <text x="776" y="70" font-family="monospace" font-size="10" fill="#64748B">viewBox: ${vb}</text>
    <!-- North arrow + date -->
    <g transform="translate(1110,16)">
      <polygon points="18,0 26,30 18,24 10,30" fill="#0F172A"/>
      <text x="18" y="44" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#0F172A">N</text>
    </g>
    <text x="1170" y="34" font-family="Inter,Arial,sans-serif" font-size="10" font-weight="700" fill="#64748B">DATE EXPORT</text>
    <text x="1170" y="54" font-family="monospace" font-size="12" fill="#0F172A">${dateStr}</text>
    <text x="1170" y="72" font-family="Inter,Arial,sans-serif" font-size="10" fill="#64748B">KJL Airport Intelligence</text>
  </g>
</svg>`;
}

export function exportSvgSheet(svgEl: SVGSVGElement, meta: Parameters<typeof buildFramedSvgSheet>[1]): void {
  const xml = buildFramedSvgSheet(svgEl, meta);
  triggerDownload(
    new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }),
    `${meta.projectCode.toLowerCase()}-${meta.levelLabel.replace(/[^A-Za-z0-9-]/g, '_')}.svg`
  );
}

export async function exportPngSheet(svgEl: SVGSVGElement, meta: Parameters<typeof buildFramedSvgSheet>[1]): Promise<void> {
  const xml = buildFramedSvgSheet(svgEl, meta);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = (e) => reject(e);
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = 2100;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }
  URL.revokeObjectURL(url);
  await new Promise<void>((resolve) => {
    canvas.toBlob((pngBlob) => {
      if (pngBlob) triggerDownload(pngBlob, `${meta.projectCode.toLowerCase()}-${meta.levelLabel.replace(/[^A-Za-z0-9-]/g, '_')}.png`);
      resolve();
    }, 'image/png');
  });
}

export async function exportProjectBundleZip(
  project: AirportProject,
  activeScenarioId: string,
  svgEl?: SVGSVGElement | null,
  levelLabel = 'ALL'
): Promise<void> {
  const zip = new JSZip();
  zip.file('project-v2.json', JSON.stringify(project, null, 2));
  zip.file('README.txt', `KJL Airport Terminal & Plan Intelligence\nProject: ${project.name} (${project.code})\nSchema: ${project.schemaVersion}\nDemo Data: ${project.isDemoData}\nExported: ${new Date().toISOString()}\n`);
  if (svgEl) {
    const svgXml = buildFramedSvgSheet(svgEl, {
      projectName: project.name,
      projectCode: project.code,
      levelLabel,
      scenarioLabel: project.scenarios.find((s) => s.id === activeScenarioId)?.code ?? 'BASE',
      title: 'Plan de Synthèse — Export Archive',
      isDemo: project.isDemoData,
    });
    zip.file(`plan-${levelLabel.replace(/[^A-Za-z0-9-]/g, '_')}.svg`, svgXml);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerDownload(blob, `${project.code.toLowerCase()}-bundle.zip`);
}
