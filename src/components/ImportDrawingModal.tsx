import { useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, Info, Loader2, Upload, X } from 'lucide-react';
import type { AppLanguage } from '../i18n/translations';
import { parseDxfToPlanDocument } from '../cad/dxfParser';
import { bridgeApi } from '../services/bridgeClient';
import type { PlanDocument } from '../types/cad';

type BridgeMode = 'workspace' | 'local-autocad' | 'offline';
type ImportStep = 'export' | 'parse' | 'import' | null;
type StatusKind = 'success' | 'warning' | 'error';
/** Single "Import Drawing" entry point covering every drawing source/format. */
type ImportMode = 'bridge-active' | 'bridge-path' | 'file';

interface ImportDrawingModalProps {
  open: boolean;
  lang: AppLanguage;
  bridgeMode: BridgeMode;
  onClose: () => void;
  /** Activates a client-parsed plan (DXF / DWG-via-Bridge); persists it in workspace mode. */
  onImportPlan: (plan: PlanDocument) => Promise<void>;
  /** Activates a plan already persisted by the server (uploaded .dwg via Bridge DLL). */
  onServerPlanActivated?: (plan: PlanDocument) => Promise<void>;
}

function decodeDxfBase64(base64: string): string {
  const binary = atob(base64.replace(/\s+/g, ''));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // AutoCAD ASCII DXF can carry legacy ANSI bytes outside valid UTF-8.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to encode file as base64.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Unified "Import Drawing" flow — one button, both formats:
 * - DWG open in AutoCAD: Bridge converts it to a temporary DXF
 *   (Database.DxfOut) which is parsed here (dxfParser.ts), preserving
 *   layers, texts, DWG handles and $INSUNITS units.
 * - .dwg file path on the AutoCAD workstation: same DxfOut round-trip via a
 *   SideDatabase (ReadDwgFile), optionally opening the file in AutoCAD first.
 * - Local .dwg/.dxf file: auto-detected by extension — .dwg is uploaded to the
 *   server and decoded natively by the Bridge DLL / accoreconsole, .dxf ASCII
 *   is parsed directly in the browser without AutoCAD.
 * Binary .dwg still requires a Windows AutoCAD Bridge; .dxf works anywhere.
 */
export function ImportDrawingModal({
  open,
  lang,
  bridgeMode,
  onClose,
  onImportPlan,
  onServerPlanActivated,
}: ImportDrawingModalProps) {
  const [mode, setMode] = useState<ImportMode>('bridge-active');
  const [dwgPath, setDwgPath] = useState('');
  const [openInAutoCad, setOpenInAutoCad] = useState(false);
  const [readOnly, setReadOnly] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<ImportStep>(null);
  const [status, setStatus] = useState<{ type: StatusKind; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setStep(null);
      setStatus(null);
    }
  }, [open]);

  if (!open) return null;

  const fr = lang === 'fr';
  const busy = step !== null;
  const isOffline = bridgeMode === 'offline';
  const canSubmit =
    !busy &&
    status?.type !== 'success' &&
    (mode !== 'bridge-path' || dwgPath.trim() !== '') &&
    (mode !== 'file' || file !== null);

  const stepLabel = (s: Exclude<ImportStep, null>) => {
    if (s === 'export') {
      return mode === 'file'
        ? fr
          ? 'Lecture du fichier DWG via le Bridge…'
          : 'Reading DWG file via Bridge…'
        : fr
          ? 'Export DXF via Bridge en cours (Database.DxfOut)…'
          : 'Exporting DXF via Bridge (Database.DxfOut)…';
    }
    if (s === 'parse') {
      return fr ? 'Analyse du DXF (dxfParser)…' : 'Parsing DXF (dxfParser)…';
    }
    return fr ? 'Activation du plan importé…' : 'Activating imported plan…';
  };

  const handleSubmit = async () => {
    setStatus(null);
    try {
      if (mode === 'file') {
        if (!file) return;
        const lowerName = file.name.toLowerCase();

        if (lowerName.endsWith('.dxf')) {
          setStep('parse');
          const text = await file.text();
          const parsed = parseDxfToPlanDocument(text, file.name);
          setStep('import');
          await onImportPlan(parsed);
          setStatus({
            type: parsed.zones.length > 0 ? 'success' : 'warning',
            message:
              parsed.zones.length > 0
                ? fr
                  ? `DXF « ${file.name} » analysé : ${parsed.zones.length} zones vectorielles extraites (${parsed.document.units}).`
                  : `Parsed DXF "${file.name}": ${parsed.zones.length} closed vector zones extracted (${parsed.document.units}).`
                : fr
                  ? `DXF « ${file.name} » chargé, mais aucune zone fermée n'a été détectée (vérifiez les polylignes fermées du plan).`
                  : `DXF "${file.name}" loaded, but no closed zone was detected (check closed polylines).`,
          });
          return;
        }

        if (lowerName.endsWith('.dwg')) {
          setStep('export');
          const base64 = await fileToBase64(file);
          const res = await bridgeApi.importDwgFile(file.name, base64);
          setStep('import');
          if (onServerPlanActivated) {
            await onServerPlanActivated(res.plan);
          } else {
            await onImportPlan(res.plan);
          }
          setStatus({
            type: 'success',
            message: fr
              ? `DWG « ${file.name} » lu via ${res.engine} : ${res.plan.zones.length} zones + ${res.plan.backgroundEntities.length} entités extraites.`
              : `Read DWG "${file.name}" via ${res.engine}: ${res.plan.zones.length} zones + ${res.plan.backgroundEntities.length} entities extracted.`,
          });
          return;
        }

        throw new Error(
          fr
            ? 'Format non pris en charge : sélectionnez un fichier .dwg ou .dxf.'
            : 'Unsupported format: please select a .dwg or .dxf file.'
        );
      }

      // Bridge modes: AutoCAD exports a temporary DXF, parsed below.
      setStep('export');
      const exported = await bridgeApi.exportDwgViaBridge({
        source: mode === 'bridge-path' ? 'path' : 'active',
        sourcePath: mode === 'bridge-path' ? dwgPath.trim() : undefined,
        openInAutoCad: mode === 'bridge-path' ? openInAutoCad : false,
        readOnly,
      });

      setStep('parse');
      const dxfText = decodeDxfBase64(exported.dxfBase64);
      if (!dxfText.includes('SECTION') || !dxfText.includes('ENTITIES')) {
        throw new Error(
          fr
            ? 'Le contenu renvoyé par le Bridge ne ressemble pas à un DXF ASCII (sections HEADER/ENTITIES introuvables).'
            : 'Bridge output does not look like an ASCII DXF (HEADER/ENTITIES sections not found).'
        );
      }
      const parsed = parseDxfToPlanDocument(dxfText, exported.fileName);
      parsed.document.sourceType = 'IMPORTED_DWG';

      setStep('import');
      await onImportPlan(parsed);

      setStatus(
        parsed.zones.length > 0
          ? {
              type: 'success',
              message: fr
                ? `DWG « ${exported.fileName} » importé via Bridge : ${parsed.zones.length} zones + ${parsed.backgroundEntities.length} entités extraites du DXF (${parsed.document.units}, ${parsed.layers.length} calques).`
                : `Imported DWG "${exported.fileName}" via Bridge: ${parsed.zones.length} zones + ${parsed.backgroundEntities.length} entities extracted from DXF (${parsed.document.units}, ${parsed.layers.length} layers).`,
            }
          : {
              type: 'warning',
              message: fr
                ? `DWG « ${exported.fileName} » converti en DXF et chargé, mais aucune zone fermée n'a été détectée (vérifiez les calques/polylignes fermées du plan).`
                : `DWG "${exported.fileName}" converted to DXF and loaded, but no closed zone was detected (check layers / closed polylines).`,
            }
      );
    } catch (err) {
      setStatus({ type: 'error', message: (err as Error).message });
    } finally {
      setStep(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null;
    setFile(picked);
    setStatus(null);
    e.target.value = '';
  };

  const fileSizeLabel = file
    ? file.size >= 1024 * 1024
      ? `${(file.size / (1024 * 1024)).toFixed(1)} Mo`
      : `${Math.max(1, Math.round(file.size / 1024))} Ko`
    : '';

  const inputClass =
    'w-full text-xs font-mono bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-sky-600/40';

  const radioRow = (
    value: ImportMode,
    title: string,
    description: string
  ) => (
    <label className="flex items-start gap-2 cursor-pointer">
      <input
        type="radio"
        name="import-drawing-mode"
        checked={mode === value}
        onChange={() => {
          setMode(value);
          setStatus(null);
        }}
        disabled={busy}
        className="mt-0.5 accent-sky-600"
      />
      <span>
        <span className="font-medium text-slate-800 dark:text-slate-200">{title}</span>
        <span className="block text-slate-500 dark:text-slate-400">{description}</span>
      </span>
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={fr ? 'Importer un dessin (DWG & DXF)' : 'Import Drawing (DWG & DXF)'}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg shadow-2xl flex flex-col overflow-hidden max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>{fr ? 'Import Drawing — DWG & DXF' : 'Import Drawing — DWG & DXF'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={fr ? 'Fermer' : 'Close'}
            className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 text-xs">
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
            {fr
              ? 'Un seul point d’entrée pour tous vos dessins : DWG ouvert dans AutoCAD, fichier .dwg du poste AutoCAD, ou fichier .dwg/.dxf de cet appareil (format détecté automatiquement).'
              : 'One entry point for every drawing: DWG open in AutoCAD, .dwg file on the AutoCAD workstation, or local .dwg/.dxf file (format auto-detected).'}
          </p>

          {isOffline && (
            <p className="rounded px-3 py-2 border text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 leading-relaxed">
              {fr
                ? 'Bridge AutoCAD non connecté (mode hors ligne) : les sources DWG nécessitent AutoCAD sous Windows (STARTDASHBOARD, onglet « Bridge & Technique »). L’import d’un fichier .DXF local fonctionne sans AutoCAD.'
                : 'AutoCAD Bridge not connected (offline mode): DWG sources require AutoCAD on Windows (STARTDASHBOARD, "Bridge & Technique" tab). Local .DXF import works without AutoCAD.'}
            </p>
          )}

          <div className="space-y-2.5" role="radiogroup" aria-label={fr ? 'Source du dessin' : 'Drawing source'}>
            {radioRow(
              'bridge-active',
              fr ? 'DWG ouvert dans AutoCAD (via Bridge)' : 'DWG open in AutoCAD (via Bridge)',
              fr
                ? 'AutoCAD convertit le document actif en DXF temporaire (Database.DxfOut) : calques, textes, poignées DWG et unités conservés.'
                : 'AutoCAD converts the active document to a temporary DXF (Database.DxfOut): layers, texts, DWG handles and units preserved.'
            )}
            {radioRow(
              'bridge-path',
              fr ? 'Fichier .dwg sur le poste AutoCAD (chemin, via Bridge)' : '.dwg file on the AutoCAD workstation (path, via Bridge)',
              fr
                ? 'Lu via une SideDatabase AutoCAD (ReadDwgFile + DxfOut), sans ouvrir le fichier dans votre session (sauf option ci-dessous).'
                : 'Read through an AutoCAD SideDatabase (ReadDwgFile + DxfOut), without opening it in your session (unless option below).'
            )}
            {radioRow(
              'file',
              fr ? 'Fichier .dwg ou .dxf (depuis cet appareil)' : 'Local .dwg or .dxf file (from this device)',
              fr
                ? '.dwg : lu nativement par la DLL Bridge / accoreconsole côté serveur. .dxf : analysé directement ici, sans AutoCAD.'
                : '.dwg: decoded natively by the Bridge DLL / accoreconsole server-side. .dxf: parsed directly here, no AutoCAD needed.'
            )}
          </div>

          {mode === 'bridge-path' && (
            <div className="space-y-2.5 pl-6">
              <div>
                <label htmlFor="import-drawing-path" className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {fr ? 'Chemin absolu du .dwg (poste Windows AutoCAD)' : 'Absolute .dwg path (Windows AutoCAD workstation)'}
                </label>
                <input
                  id="import-drawing-path"
                  type="text"
                  value={dwgPath}
                  onChange={(e) => setDwgPath(e.target.value)}
                  disabled={busy}
                  placeholder="C:\Plans\Terminal_T1.dwg"
                  className={inputClass}
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={openInAutoCad}
                  onChange={(e) => setOpenInAutoCad(e.target.checked)}
                  disabled={busy}
                  className="accent-sky-600"
                />
                <span>
                  {fr
                    ? 'Ouvrir aussi le DWG dans AutoCAD avant l’export (POST /api/v1/document/open)'
                    : 'Also open the DWG in AutoCAD before export (POST /api/v1/document/open)'}
                </span>
              </label>
              <label
                className={`flex items-center gap-2 ${
                  openInAutoCad
                    ? 'cursor-pointer text-slate-700 dark:text-slate-300'
                    : 'cursor-not-allowed text-slate-400 dark:text-slate-500'
                }`}
              >
                <input
                  type="checkbox"
                  checked={readOnly}
                  onChange={(e) => setReadOnly(e.target.checked)}
                  disabled={busy || !openInAutoCad}
                  className="accent-sky-600"
                />
                <span>{fr ? 'Ouverture en lecture seule' : 'Open read-only'}</span>
              </label>
            </div>
          )}

          {mode === 'file' && (
            <div className="space-y-2 pl-6">
              <input
                ref={fileInputRef}
                type="file"
                accept=".dwg,.dxf"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-dashed border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>
                  {fr ? 'Choisir un fichier (.dwg / .dxf)' : 'Choose a file (.dwg / .dxf)'}
                </span>
              </button>
              {file && (
                <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  {file.name} <span className="text-slate-400">· {fileSizeLabel}</span>
                </p>
              )}
            </div>
          )}

          {busy && step && (
            <p className="flex items-center gap-2 text-sky-700 dark:text-sky-300">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{stepLabel(step)}</span>
            </p>
          )}

          {status && (
            <p
              className={`rounded px-3 py-2 border leading-relaxed whitespace-pre-wrap ${
                status.type === 'error'
                  ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900'
                  : status.type === 'warning'
                    ? 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900'
                    : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900'
              }`}
            >
              {status.message}
            </p>
          )}

          <p className="flex items-start gap-1.5 text-slate-400 dark:text-slate-500 leading-relaxed">
            <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>
              {fr
                ? 'Le format .dwg binaire nécessite AutoCAD sous Windows avec le Bridge déployé (npm run bridge:deploy), ou un convertisseur externe (ODA File Converter, LibreDWG) vers .dxf. Le .dxf ASCII s’importe partout.'
                : 'Binary .dwg requires AutoCAD on Windows with the deployed Bridge (npm run bridge:deploy), or an external converter (ODA File Converter, LibreDWG) to .dxf. ASCII .dxf imports anywhere.'}
            </span>
          </p>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-50 cursor-pointer"
          >
            {status?.type === 'success' ? (fr ? 'Voir le plan' : 'View plan') : fr ? 'Annuler' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : status?.type === 'success' ? <Check className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />}
            <span>
              {busy
                ? fr
                  ? 'Import en cours…'
                  : 'Importing…'
                : fr
                  ? 'Importer le dessin'
                  : 'Import drawing'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
