import type { ZoneEntity, ZoneStatus } from '../types/cad';

export interface CsvImportMatch {
  uuid: string;
  handle: string;
  code: string;
  name: string;
  matchedBy: 'uuid' | 'handle' | 'code';
  oldProgress: number;
  newProgress?: number;
  oldStatus: ZoneStatus;
  newStatus?: ZoneStatus;
  oldContractor: string;
  newContractor?: string;
  oldObservations: string;
  newObservations?: string;
  hasChange: boolean;
}

export interface CsvImportPreview {
  delimiter: string;
  totalRows: number;
  matchedRows: number;
  changedRows: number;
  unmatchedKeys: string[];
  matches: CsvImportMatch[];
}

function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}

function detectDelimiter(headerLine: string): string {
  const counts = [
    { d: ';', n: (headerLine.match(/;/g) ?? []).length },
    { d: '\t', n: (headerLine.match(/\t/g) ?? []).length },
    { d: ',', n: (headerLine.match(/,/g) ?? []).length },
  ];
  counts.sort((a, b) => b.n - a.n);
  return counts[0].n > 0 ? counts[0].d : ';';
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function parseProgress(raw: string): number | undefined {
  const cleaned = raw.replace('%', '').replace(',', '.').trim();
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(100, Math.max(0, Math.round(n)));
}

function parseStatus(raw: string): ZoneStatus | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const norm = normalizeHeader(s);
  if (['notstarted', 'noncommence', 'nondebute', 'todo', 'afaire'].includes(norm)) return 'NOT_STARTED';
  if (['preparation', 'prep', 'enpreparation'].includes(norm)) return 'PREPARATION';
  if (['inprogress', 'encours', 'progress', 'active'].includes(norm)) return 'IN_PROGRESS';
  if (['onhold', 'enpause', 'suspendu', 'bloque'].includes(norm)) return 'ON_HOLD';
  if (['delayed', 'retard', 'enretard'].includes(norm)) return 'DELAYED';
  if (['toinspect', 'acontroler', 'averifier', 'inspection'].includes(norm)) return 'TO_INSPECT';
  if (['underreview', 'enrevue', 'validation'].includes(norm)) return 'UNDER_REVIEW';
  if (['completed', 'termine', 'fini', 'done', 'complete', 'acheve'].includes(norm)) return 'COMPLETED';
  if (['handedover', 'livre', 'receptionne'].includes(norm)) return 'HANDED_OVER';
  return s.toUpperCase().replace(/\s+/g, '_') as ZoneStatus;
}

export function parseCsvProgressUpdate(rawText: string, zones: ZoneEntity[]): CsvImportPreview {
  const text = stripBom(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return {
      delimiter: ';',
      totalRows: 0,
      matchedRows: 0,
      changedRows: 0,
      unmatchedKeys: [],
      matches: [],
    };
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeHeader);

  const findCol = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));
  const idxUuid = findCol(['uuid', 'id', 'zoneuuid', 'identifiant']);
  const idxHandle = findCol(['handle', 'cadhandle', 'poignee']);
  const idxCode = findCol(['code', 'zonecode', 'ref', 'reference', 'zone']);
  const idxProgress = findCol(['progress', 'avancement', 'pct', 'pourcentage', 'progresspct']);
  const idxStatus = findCol(['status', 'statut', 'etat', 'state']);
  const idxContractor = findCol(['contractor', 'entreprise', 'lotentreprise', 'societe']);
  const idxObs = findCol(['observations', 'observation', 'notes', 'note', 'commentaire', 'commentaires']);

  const byUuid = new Map(zones.map((z) => [z.uuid.toLowerCase(), z]));
  const byHandle = new Map(zones.map((z) => [z.handle.toLowerCase(), z]));
  const byCode = new Map(zones.map((z) => [z.code.toLowerCase(), z]));

  const matches: CsvImportMatch[] = [];
  const unmatchedKeys: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const uuidVal = idxUuid >= 0 ? cols[idxUuid] ?? '' : '';
    const handleVal = idxHandle >= 0 ? cols[idxHandle] ?? '' : '';
    const codeVal = idxCode >= 0 ? cols[idxCode] ?? '' : '';

    let zone: ZoneEntity | undefined;
    let matchedBy: 'uuid' | 'handle' | 'code' = 'code';

    if (uuidVal && byUuid.has(uuidVal.toLowerCase())) {
      zone = byUuid.get(uuidVal.toLowerCase());
      matchedBy = 'uuid';
    } else if (handleVal && byHandle.has(handleVal.toLowerCase())) {
      zone = byHandle.get(handleVal.toLowerCase());
      matchedBy = 'handle';
    } else if (codeVal && byCode.has(codeVal.toLowerCase())) {
      zone = byCode.get(codeVal.toLowerCase());
      matchedBy = 'code';
    }

    if (!zone) {
      const key = uuidVal || handleVal || codeVal || `ligne ${i + 1}`;
      unmatchedKeys.push(key);
      continue;
    }

    const newProgress = idxProgress >= 0 ? parseProgress(cols[idxProgress] ?? '') : undefined;
    const newStatus = idxStatus >= 0 ? parseStatus(cols[idxStatus] ?? '') : undefined;
    const rawContractor = idxContractor >= 0 ? (cols[idxContractor] ?? '').trim() : '';
    const rawObs = idxObs >= 0 ? (cols[idxObs] ?? '').trim() : '';

    const hasChange =
      (newProgress !== undefined && newProgress !== zone.metadata.progress) ||
      (newStatus !== undefined && newStatus !== zone.metadata.status) ||
      (rawContractor !== '' && rawContractor !== zone.metadata.contractor) ||
      (rawObs !== '' && rawObs !== zone.metadata.observations);

    matches.push({
      uuid: zone.uuid,
      handle: zone.handle,
      code: zone.code,
      name: zone.name,
      matchedBy,
      oldProgress: zone.metadata.progress,
      newProgress,
      oldStatus: zone.metadata.status,
      newStatus,
      oldContractor: zone.metadata.contractor,
      newContractor: rawContractor || undefined,
      oldObservations: zone.metadata.observations,
      newObservations: rawObs || undefined,
      hasChange,
    });
  }

  return {
    delimiter,
    totalRows: lines.length - 1,
    matchedRows: matches.length,
    changedRows: matches.filter((m) => m.hasChange).length,
    unmatchedKeys: unmatchedKeys.slice(0, 25),
    matches,
  };
}
