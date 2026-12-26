import JSZip from 'jszip';
import type { AppLanguage } from '../i18n/translations';
import { getStatusLabel, getValidationLabel } from '../i18n/translations';
import type { PlanDocument, VisualPreferences, ZoneEntity } from '../types/cad';
import { calculatePlanKpis } from './kpiCalculator';
import { buildDynamicLegend, getStatusConfig, resolveZoneVisualStyle } from './symbology';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Guard against spreadsheet formula injection
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeXml(value: string | number): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportZonesCsv(
  plan: PlanDocument,
  zones: ZoneEntity[],
  prefs: VisualPreferences
) {
  const lang = prefs.language;
  const headers =
    lang === 'fr'
      ? [
          'Code',
          'Nom',
          'Handle AutoCAD',
          'UUID',
          'Calque',
          'Lot',
          'Catégorie',
          'Type entité',
          'Surface nette (m2)',
          'Périmètre (m)',
          'Statut',
          'Avancement (%)',
          'Entreprise',
          'Responsable',
          'Validation',
          'Anomalies actives',
          'Observations',
        ]
      : [
          'Code',
          'Name',
          'AutoCAD Handle',
          'UUID',
          'Layer',
          'Work Lot',
          'Category',
          'Entity Type',
          'Net Area (m2)',
          'Perimeter (m)',
          'Status',
          'Progress (%)',
          'Contractor',
          'Responsible',
          'Validation',
          'Active Anomalies',
          'Observations',
        ];

  const rows = zones.map((z) => {
    const cfg = getStatusConfig(z.metadata.status, prefs.customStatuses);
    const activeAnoms = (z.anomalies ?? []).filter((a) => !a.resolved).length;
    return [
      z.code,
      z.name,
      z.handle,
      z.uuid,
      z.layer,
      z.metadata.lot,
      z.metadata.category,
      z.entityType,
      z.area.toFixed(3),
      z.perimeter.toFixed(3),
      getStatusLabel(cfg, lang),
      z.metadata.progress,
      z.metadata.contractor,
      z.metadata.responsible ?? '',
      getValidationLabel(z.validationStatus, lang),
      activeAnoms,
      z.metadata.observations,
    ]
      .map(escapeCsvCell)
      .join(';');
  });

  const bom = '\uFEFF';
  const csv = bom + [headers.map(escapeCsvCell).join(';'), ...rows].join('\r\n');
  const baseName = plan.document.name.replace(/\.(dwg|dxf)$/i, '');
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `${baseName}-zones-${lang}.csv`
  );
}

function colLetter(index: number): string {
  let s = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildWorksheetXml(rows: Array<Array<string | number>>): string {
  const rowXml = rows
    .map((cells, rIdx) => {
      const cellXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          const rawStr = String(val ?? '');
          const safeStr = /^[=+\-@]/.test(rawStr) ? `'${rawStr}` : rawStr;
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(safeStr)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml}</sheetData>
</worksheet>`;
}

/**
 * Generates a multi-sheet standards-compliant OOXML Excel (.xlsx) workbook using JSZip:
 *   Sheet 1: Lots & KPIs Summary
 *   Sheet 2: All Zones Detail
 *   Sheet 3: Anomalies & QA Report
 */
export async function exportWorkbookXlsx(
  plan: PlanDocument,
  zones: ZoneEntity[],
  prefs: VisualPreferences
) {
  const lang: AppLanguage = prefs.language;
  const kpis = calculatePlanKpis(zones, plan.lots ?? []);

  const summaryRows: Array<Array<string | number>> = [
    [
      lang === 'fr' ? 'Projet' : 'Project',
      plan.projectName,
      lang === 'fr' ? 'Document DWG' : 'DWG Document',
      plan.document.name,
      lang === 'fr' ? 'Unités' : 'Units',
      plan.document.units,
    ],
    [
      lang === 'fr' ? 'Avancement pondéré (%)' : 'Area-Weighted Progress (%)',
      kpis.weightedProgress,
      lang === 'fr' ? 'Moyenne simple (%)' : 'Simple Average (%)',
      kpis.simpleProgress,
      lang === 'fr' ? 'Surface nette totale (m2)' : 'Total Net Area (m2)',
      kpis.totalArea,
    ],
    [],
    [
      lang === 'fr' ? 'Lot / Groupe' : 'Work Lot',
      lang === 'fr' ? 'Nb Zones' : 'Zones',
      lang === 'fr' ? 'Surface (m2)' : 'Net Area (m2)',
      lang === 'fr' ? 'Surface réalisée eq. (m2)' : 'Completed Area eq. (m2)',
      lang === 'fr' ? 'Avancement pondéré (%)' : 'Weighted Progress (%)',
      lang === 'fr' ? 'Moyenne simple (%)' : 'Simple Avg (%)',
    ],
    ...kpis.byLot.map((l) => [
      l.key,
      l.count,
      l.totalArea,
      l.completedArea,
      l.weightedProgress,
      l.simpleProgress,
    ]),
  ];

  const zoneRows: Array<Array<string | number>> = [
    [
      'Code',
      lang === 'fr' ? 'Désignation' : 'Name',
      'Handle',
      'UUID',
      lang === 'fr' ? 'Calque' : 'Layer',
      'Lot',
      lang === 'fr' ? 'Catégorie' : 'Category',
      lang === 'fr' ? 'Surface (m2)' : 'Area (m2)',
      lang === 'fr' ? 'Périmètre (m)' : 'Perimeter (m)',
      lang === 'fr' ? 'Statut' : 'Status',
      lang === 'fr' ? 'Avancement (%)' : 'Progress (%)',
      lang === 'fr' ? 'Entreprise' : 'Contractor',
      'Validation',
      'Observations',
    ],
    ...zones.map((z) => {
      const cfg = getStatusConfig(z.metadata.status, prefs.customStatuses);
      return [
        z.code,
        z.name,
        z.handle,
        z.uuid,
        z.layer,
        z.metadata.lot,
        z.metadata.category,
        Number(z.area.toFixed(3)),
        Number(z.perimeter.toFixed(3)),
        getStatusLabel(cfg, lang),
        z.metadata.progress,
        z.metadata.contractor,
        getValidationLabel(z.validationStatus, lang),
        z.metadata.observations,
      ];
    }),
  ];

  const anomalyRows: Array<Array<string | number>> = [
    [
      'Code',
      'Handle',
      lang === 'fr' ? 'Calque' : 'Layer',
      lang === 'fr' ? 'Statut validation' : 'Validation Status',
      lang === 'fr' ? 'Sévérité' : 'Severity',
      lang === 'fr' ? 'Code anomalie' : 'Anomaly Code',
      'Description',
    ],
  ];
  for (const z of zones) {
    for (const a of z.anomalies ?? []) {
      if (a.resolved) continue;
      anomalyRows.push([
        z.code,
        z.handle,
        z.layer,
        getValidationLabel(z.validationStatus, lang),
        a.severity.toUpperCase(),
        a.code,
        lang === 'fr' ? a.messageFr : a.messageEn,
      ]);
    }
  }

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${lang === 'fr' ? 'Synthese Lots' : 'Lots Summary'}" sheetId="1" r:id="rId1"/>
    <sheet name="${lang === 'fr' ? 'Zones Detail' : 'Zones Detail'}" sheetId="2" r:id="rId2"/>
    <sheet name="${lang === 'fr' ? 'Anomalies' : 'Anomalies'}" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`
  );

  zip.file('xl/worksheets/sheet1.xml', buildWorksheetXml(summaryRows));
  zip.file('xl/worksheets/sheet2.xml', buildWorksheetXml(zoneRows));
  zip.file('xl/worksheets/sheet3.xml', buildWorksheetXml(anomalyRows));

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const baseName = plan.document.name.replace(/\.(dwg|dxf)$/i, '');
  triggerDownload(blob, `${baseName}-report-${lang}.xlsx`);
}

export function exportPlanSvgWithLegend(
  plan: PlanDocument,
  zones: ZoneEntity[],
  prefs: VisualPreferences,
  includeLegend = true
) {
  const vb = plan.viewBox;
  const legend = buildDynamicLegend(zones, prefs.symbologyMode, plan, prefs, false);
  const paths = zones
    .map((z) => {
      const style = resolveZoneVisualStyle(z, prefs.symbologyMode, plan, prefs, false);
      return `<path id="zone-${escapeXml(z.uuid)}" data-handle="${escapeXml(z.handle)}" data-layer="${escapeXml(z.layer)}" data-code="${escapeXml(z.code)}" d="${z.geometry.d}" fill="${style.fillHex}" fill-opacity="0.72" fill-rule="${z.geometry.fillRule}" stroke="${style.strokeHex}" stroke-width="0.35" />`;
    })
    .join('\n    ');

  const labels = zones
    .map(
      (z) =>
        `<text x="${z.centroid.x}" y="${-z.centroid.y}" text-anchor="middle" dominant-baseline="central" font-family="monospace" font-size="2.2" fill="#0F172A">${escapeXml(z.code)}</text>`
    )
    .join('\n    ');

  let legendBlock = '';
  if (includeLegend && legend.length > 0) {
    const lx = vb.minX + vb.width * 0.02;
    const ly = vb.minY + vb.height * 0.02;
    const scale = Math.max(0.4, vb.width / 220);
    const items = legend
      .slice(0, 12)
      .map(
        (item, idx) =>
          `<g transform="translate(0, ${idx * 6 * scale})">
      <rect x="0" y="0" width="${4 * scale}" height="${4 * scale}" fill="${item.colorHex}" rx="${0.6 * scale}" />
      <text x="${6 * scale}" y="${3 * scale}" font-family="sans-serif" font-size="${3 * scale}" fill="#0F172A">${escapeXml(item.label)} (${item.count} · ${item.totalArea} m²)</text>
    </g>`
      )
      .join('\n    ');
    legendBlock = `<g id="dynamic-legend" transform="translate(${lx}, ${ly})">\n    ${items}\n  </g>`;
  }

  const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.minX} ${vb.minY} ${vb.width} ${vb.height}">
  <title>${escapeXml(plan.document.name)}</title>
  <g id="zones">
    ${paths}
  </g>
  <g id="labels">
    ${labels}
  </g>
  ${legendBlock}
</svg>`;

  const baseName = plan.document.name.replace(/\.(dwg|dxf)$/i, '');
  triggerDownload(new Blob([svgDoc], { type: 'image/svg+xml' }), `${baseName}.svg`);
}

export function exportDetectionReportJson(plan: PlanDocument, prefs: VisualPreferences) {
  const kpis = calculatePlanKpis(plan.zones, plan.lots ?? []);
  const report = {
    generatedAt: new Date().toISOString(),
    language: prefs.language,
    document: plan.document,
    kpis,
    lots: plan.lots ?? [],
    rules: plan.rules ?? [],
    anomalies: plan.zones
      .filter((z) => (z.anomalies ?? []).length > 0)
      .map((z) => ({
        uuid: z.uuid,
        code: z.code,
        handle: z.handle,
        layer: z.layer,
        validationStatus: z.validationStatus,
        anomalies: z.anomalies,
      })),
  };
  const baseName = plan.document.name.replace(/\.(dwg|dxf)$/i, '');
  triggerDownload(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    `${baseName}-audit-report.json`
  );
}
