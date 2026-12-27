import { useEffect, useState } from 'react';
import { Check, Info, Loader2, PlugZap, X } from 'lucide-react';
import type { AppLanguage } from '../i18n/translations';
import { parseDxfToPlanDocument } from '../cad/dxfParser';
import { bridgeApi } from '../services/bridgeClient';
import type { PlanDocument } from '../types/cad';

type BridgeMode = 'workspace' | 'local-autocad' | 'offline';
type ImportStep = 'export' | 'parse' | 'import' | null;
type StatusKind = 'success' | 'warning' | 'error';

interface ImportDwgViaBridgeModalProps {
  open: boolean;
  lang: AppLanguage;
  bridgeMode: BridgeMode;
  onClose: () => void;
  /** Activates the parsed plan (persists it server-side in workspace mode). */
  onImportPlan: (plan: PlanDocument) => Promise<void>;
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

/**
 * "Importer DWG via Bridge" flow:
 * 1. The live AutoCAD Bridge converts the active DWG (or a chosen .dwg file)
 *    into a temporary DXF via Database.DxfOut
 *    (POST /api/v1/document/open + /api/v1/document/export-dxf, proxied by
 *    /api/cad/import-dwg-via-bridge in workspace mode).
 * 2. The DXF content is returned to the browser and fed to dxfParser.ts,
 *    preserving layers, texts, DWG handles and $INSUNITS units.
 * 3. The resulting PlanDocument is activated through the regular import flow.
 * Without a Windows AutoCAD Bridge the binary .dwg cannot be read here:
 * import a .DXF file instead (Bridge tab).
 */
export function ImportDwgViaBridgeModal({
  open,
  lang,
  bridgeMode,
  onClose,
  onImportPlan,
}: ImportDwgViaBridgeModalProps) {
  const [sourceTab, setSourceTab] = useState<'active' | 'path'>('active');
  const [dwgPath, setDwgPath] = useState('');
  const [openInAutoCad, setOpenInAutoCad] = useState(false);
  const [readOnly, setReadOnly] = useState(true);
  const [step, setStep] = useState<ImportStep>(null);
  const [status, setStatus] = useState<{ type: StatusKind; message: string } | null>(null);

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
    !busy && !status?.type.startsWith('success') && (sourceTab === 'active' || dwgPath.trim() !== '');

  const stepLabel = (s: Exclude<ImportStep, null>) =>
    s === 'export'
      ? fr
        ? 'Export DXF via Bridge en cours (Database.DxfOut)…'
        : 'Exporting DXF via Bridge (Database.DxfOut)…'
      : s === 'parse'
        ? fr
          ? 'Analyse du DXF (dxfParser)…'
          : 'Parsing DXF (dxfParser)…'
        : fr
          ? 'Activation du plan importé…'
          : 'Activating imported plan…';

  const handleSubmit = async () => {
    setStatus(null);
    try {
      setStep('export');
      const exported = await bridgeApi.exportDwgViaBridge({
        source: sourceTab,
        sourcePath: sourceTab === 'path' ? dwgPath.trim() : undefined,
        openInAutoCad: sourceTab === 'path' ? openInAutoCad : false,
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

  const inputClass =
    'w-full text-xs font-mono bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-sky-600/40';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={fr ? 'Importer un DWG via Bridge' : 'Import a DWG via Bridge'}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <PlugZap className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>{fr ? 'Importer DWG via Bridge' : 'Import DWG via Bridge'}</span>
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
              ? 'AutoCAD convertit le DWG en DXF temporaire (Database.DxfOut, haute précision) côté Bridge, puis le DXF est analysé ici même : calques, textes, poignées DWG et unités $INSUNITS sont conservés. Le DXF généré contient aussi les définitions de blocs.'
              : 'AutoCAD converts the DWG into a temporary DXF (Database.DxfOut, high precision) on the Bridge side, then the DXF is parsed right here: layers, texts, DWG handles and $INSUNITS units are preserved. The generated DXF also contains block definitions.'}
          </p>

          {isOffline && (
            <p className="rounded px-3 py-2 border text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 leading-relaxed">
              {fr
                ? 'Bridge AutoCAD non connecté (mode hors ligne). Lancez AutoCAD sous Windows (STARTDASHBOARD) puis connectez le Bridge dans l’onglet « Bridge & Technique ». Sans AutoCAD Windows, importez un fichier .DXF depuis cet onglet : le format .dwg binaire ne peut pas être lu par le navigateur seul.'
                : 'AutoCAD Bridge not connected (offline mode). Start AutoCAD on Windows (STARTDASHBOARD), then connect the Bridge in the "Bridge & Technique" tab. Without Windows AutoCAD, import a .DXF file from that tab: binary .dwg cannot be decoded by the browser alone.'}
            </p>
          )}

          <div className="space-y-2" role="radiogroup" aria-label={fr ? 'Source du DWG' : 'DWG source'}>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                name="dwg-bridge-source"
                checked={sourceTab === 'active'}
                onChange={() => setSourceTab('active')}
                disabled={busy || isOffline}
                className="mt-0.5 accent-sky-600"
              />
              <span>
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {fr ? 'DWG actif dans AutoCAD' : 'Active DWG in AutoCAD'}
                </span>
                <span className="block text-slate-500 dark:text-slate-400">
                  {fr
                    ? 'Exporte le document ouvert dans AutoCAD (MdiActiveDocument), sans quitter votre session.'
                    : 'Exports the document open in AutoCAD (MdiActiveDocument), without leaving your session.'}
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="radio"
                name="dwg-bridge-source"
                checked={sourceTab === 'path'}
                onChange={() => setSourceTab('path')}
                disabled={busy || isOffline}
                className="mt-0.5 accent-sky-600"
              />
              <span>
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {fr ? 'Fichier .dwg choisi sur le poste AutoCAD' : '.dwg file on the AutoCAD workstation'}
                </span>
                <span className="block text-slate-500 dark:text-slate-400">
                  {fr
                    ? 'Lu via une SideDatabase AutoCAD (ReadDwgFile), sans ouvrir le fichier dans votre session.'
                    : 'Read through an AutoCAD SideDatabase (ReadDwgFile), without opening the file in your session.'}
                </span>
              </span>
            </label>
          </div>

          {sourceTab === 'path' && (
            <div className="space-y-2.5 pl-6">
              <div>
                <label htmlFor="dwg-bridge-path" className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {fr ? 'Chemin absolu du .dwg (poste Windows AutoCAD)' : 'Absolute .dwg path (Windows AutoCAD workstation)'}
                </label>
                <input
                  id="dwg-bridge-path"
                  type="text"
                  value={dwgPath}
                  onChange={(e) => setDwgPath(e.target.value)}
                  disabled={busy || isOffline}
                  placeholder="C:\Plans\Terminal_T1.dwg"
                  className={inputClass}
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={openInAutoCad}
                  onChange={(e) => setOpenInAutoCad(e.target.checked)}
                  disabled={busy || isOffline}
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
                  disabled={busy || isOffline || !openInAutoCad}
                  className="accent-sky-600"
                />
                <span>{fr ? 'Ouverture en lecture seule' : 'Open read-only'}</span>
              </label>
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
                ? 'Prérequis : AutoCAD 2015 / 2024–2027 sous Windows avec le Bridge déployé (npm run bridge:deploy). Sans AutoCAD Windows (navigateur seul ou serveur Linux), utilisez l’import .DXF / le convertisseur externe (ODA File Converter, LibreDWG).'
                : 'Prerequisites: AutoCAD 2015 / 2024–2027 on Windows with the Bridge deployed (npm run bridge:deploy). Without Windows AutoCAD (browser only or Linux server), use .DXF import / an external converter (ODA File Converter, LibreDWG).'}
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
            disabled={!canSubmit || isOffline}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : status?.type === 'success' ? <Check className="w-3.5 h-3.5" /> : <PlugZap className="w-3.5 h-3.5" />}
            <span>
              {busy
                ? fr
                  ? 'Import en cours…'
                  : 'Importing…'
                : fr
                  ? 'Importer DWG via Bridge'
                  : 'Import DWG via Bridge'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
