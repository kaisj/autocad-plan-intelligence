using System;
using System.IO;
using System.Text.Json;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Runtime;

[assembly: ExtensionApplication(typeof(Kjl.AutoCadBridge.AutoCADPlugin))]
[assembly: CommandClass(typeof(Kjl.AutoCadBridge.AutoCADPlugin))]

namespace Kjl.AutoCadBridge
{
    public class AutoCADPlugin : IExtensionApplication
    {
        private static BridgeDocumentManager? _docManager;
        private static SynchronizationManager? _syncManager;
        private static ApiServer? _apiServer;
        private static readonly DiagnosticLogger _logger = new DiagnosticLogger();

        private static bool _startupNoticePrinted;

        public void Initialize()
        {
            _docManager = new BridgeDocumentManager(_logger);
            _syncManager = new SynchronizationManager(_docManager, _logger);
            _apiServer = new ApiServer(_docManager, _syncManager, _logger);

            if (ShouldAutoStart())
            {
                TryAutoStartBridge();
            }

            if (Application.DocumentManager.MdiActiveDocument?.Editor != null)
            {
                PrintStartupBanner();
            }
            else
            {
                Application.Idle += OnFirstIdle;
            }
        }

        private void OnFirstIdle(object? sender, EventArgs e)
        {
            try
            {
                if (Application.DocumentManager.MdiActiveDocument?.Editor == null) return;
                Application.Idle -= OnFirstIdle;
                _docManager?.CaptureMainThreadContext();
                if (_apiServer != null && _apiServer.IsRunning)
                {
                    _syncManager?.AttachToActiveDocument();
                }
                PrintStartupBanner();
            }
            catch (System.Exception ex)
            {
                _logger.Warn($"OnFirstIdle skipped: {ex.Message}");
            }
        }

        private static bool ShouldAutoStart()
        {
            if (string.Equals(Environment.GetEnvironmentVariable("KJL_AUTOSTART"), "1", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            try
            {
                string? asmDir = Path.GetDirectoryName(typeof(AutoCADPlugin).Assembly.Location);
                if (!string.IsNullOrEmpty(asmDir) && File.Exists(Path.Combine(asmDir, "autostart.flag")))
                {
                    return true;
                }
            }
            catch
            {
                // ignore path inspection errors
            }
            return false;
        }

        private static void TryAutoStartBridge()
        {
            if (_apiServer == null || _syncManager == null) return;
            try
            {
                _apiServer.Start(5080);
                _syncManager.AttachToActiveDocument();
            }
            catch (System.Exception ex)
            {
                _logger.Warn($"Auto-start skipped (port 5080 busy or restricted): {ex.Message}");
            }
        }

        private static void PrintStartupBanner()
        {
            if (_startupNoticePrinted) return;
            var ed = Application.DocumentManager.MdiActiveDocument?.Editor;
            if (ed == null) return;
            _startupNoticePrinted = true;

            if (_apiServer != null && _apiServer.IsRunning)
            {
                ed.WriteMessage("\n[KJL Plan Intelligence] Plugin auto-loaded. Bridge active on http://127.0.0.1:5080");
                ed.WriteMessage($"\n[KJL] Session Bearer Token: {_apiServer.SessionToken}");
            }
            else
            {
                ed.WriteMessage("\n[KJL Plan Intelligence] Plugin auto-loaded. Run STARTDASHBOARD to start the local bridge.");
            }
        }

        public void Terminate()
        {
            _apiServer?.Stop();
            _syncManager?.Dispose();
            _docManager?.Dispose();
        }

        [CommandMethod("STARTDASHBOARD")]
        public void StartDashboardCommand()
        {
            var ed = Application.DocumentManager.MdiActiveDocument?.Editor;
            if (_apiServer == null || _syncManager == null || _docManager == null)
            {
                ed?.WriteMessage("\n[KJL] Bridge not initialized.");
                return;
            }

            try
            {
                _docManager.CaptureMainThreadContext();
                string token = _apiServer.Start(5080);
                _syncManager.AttachToActiveDocument();
                var plan = _syncManager.TriggerFullSync("STARTDASHBOARD");

                ed?.WriteMessage($"\n[KJL] Bridge listening on http://127.0.0.1:5080 (WebSocket: ws://127.0.0.1:5080/ws)");
                ed?.WriteMessage($"\n[KJL] Safety mode: {_syncManager.SafetyMode} (use DASHSAFETYMODE to change)");
                ed?.WriteMessage($"\n[KJL] Extracted {plan.Zones.Count} zones ({plan.Diagnostics.Count} diagnostics).");
                ed?.WriteMessage($"\n[KJL] Session Bearer Token: {token}");
            }
            catch (System.Exception ex)
            {
                _logger.Error($"STARTDASHBOARD error: {ex.Message}");
                ed?.WriteMessage($"\n[KJL ERROR] {ex.Message}");
            }
        }

        [CommandMethod("STOPDASHBOARD")]
        public void StopDashboardCommand()
        {
            var ed = Application.DocumentManager.MdiActiveDocument?.Editor;
            _syncManager?.Detach();
            _apiServer?.Stop();
            ed?.WriteMessage("\n[KJL] Local AutoCAD bridge stopped safely.");
        }

        [CommandMethod("SYNCDASHBOARD")]
        public void SyncDashboardCommand()
        {
            var ed = Application.DocumentManager.MdiActiveDocument?.Editor;
            if (_syncManager == null) return;
            try
            {
                var plan = _syncManager.TriggerFullSync("SYNCDASHBOARD");
                ed?.WriteMessage($"\n[KJL] Full synchronization complete: {plan.Zones.Count} zones extracted (Rev {plan.Document.Revision}).");
            }
            catch (System.Exception ex)
            {
                _logger.Error($"SYNCDASHBOARD error: {ex.Message}");
                ed?.WriteMessage($"\n[KJL ERROR] {ex.Message}");
            }
        }

        [CommandMethod("SELECTZONE")]
        public void SelectZoneCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null || _docManager == null) return;
            var ed = doc.Editor;

            var prompt = new PromptStringOptions("\nEnter Zone UUID or AutoCAD Handle: ") { AllowSpaces = false };
            var res = ed.GetString(prompt);
            if (res.Status != PromptStatus.OK || string.IsNullOrWhiteSpace(res.StringResult)) return;

            bool ok = _docManager.SelectEntityByUuidOrHandle(res.StringResult.Trim());
            ed.WriteMessage(ok ? $"\n[KJL] Selected entity {res.StringResult}." : $"\n[KJL] Zone '{res.StringResult}' not found in active drawing.");
        }

        [CommandMethod("SHOWZONE")]
        public void ShowZoneCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null || _docManager == null) return;
            var ed = doc.Editor;

            var prompt = new PromptStringOptions("\nEnter Zone UUID or AutoCAD Handle to zoom: ") { AllowSpaces = false };
            var res = ed.GetString(prompt);
            if (res.Status != PromptStatus.OK || string.IsNullOrWhiteSpace(res.StringResult)) return;

            bool ok = _docManager.ZoomToZone(res.StringResult.Trim());
            ed.WriteMessage(ok ? $"\n[KJL] Zoomed to zone {res.StringResult}." : $"\n[KJL] Zone '{res.StringResult}' not found.");
        }

        [CommandMethod("EXPORTPLANJSON")]
        public void ExportPlanJsonCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null || _syncManager == null) return;
            var ed = doc.Editor;

            var plan = _syncManager.ExtractCurrentPlan();
            string fileName = Path.GetFileNameWithoutExtension(doc.Name) + ".kjl-plan.json";
            string? docDir = Path.GetDirectoryName(doc.Name);
            if (string.IsNullOrWhiteSpace(docDir) || !Directory.Exists(docDir))
            {
                docDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            }
            string outPath = Path.Combine(docDir, fileName);

            var json = JsonSerializer.Serialize(plan, new JsonSerializerOptions { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            File.WriteAllText(outPath, json, new System.Text.UTF8Encoding(false));
            ed.WriteMessage($"\n[KJL] Plan exported to: {outPath}");
        }

        [CommandMethod("EXPORTPLANJSONTO")]
        public void ExportPlanJsonToCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null) return;
            var ed = doc.Editor;

            var prompt = new PromptStringOptions("\nEnter output JSON file path: ") { AllowSpaces = true };
            var res = ed.GetString(prompt);
            if (res.Status != PromptStatus.OK || string.IsNullOrWhiteSpace(res.StringResult)) return;

            string outPath = res.StringResult.Trim().Trim('"');
            var extractor = new EntityExtractor(_logger);
            var filter = _syncManager?.GetExtractionFilter() ?? new ExtractionFilterOptions();
            var plan = extractor.ExtractFromDatabase(doc.Database, doc.Name, 1, filter);

            var json = JsonSerializer.Serialize(plan, new JsonSerializerOptions { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            File.WriteAllText(outPath, json, new System.Text.UTF8Encoding(false));
            ed.WriteMessage($"\n[KJL] Plan exported to: {outPath}");
        }

        [CommandMethod("EXPORTSELECTEDJSON")]
        public void ExportSelectedJsonCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null) return;
            SelectionExporter.ExportSelectedEntities(doc);
        }

        [CommandMethod("VALIDATEDASH")]
        public void ValidateDashCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            if (doc == null || _syncManager == null) return;
            var ed = doc.Editor;

            var plan = _syncManager.ExtractCurrentPlan();
            ed.WriteMessage($"\n[KJL] Validation Summary for {plan.Document.Name} ({plan.Document.Units}):");
            ed.WriteMessage($"\n      Zones: {plan.Zones.Count} | Layers: {plan.Layers.Count} | Diagnostics: {plan.Diagnostics.Count}");
            foreach (var d in plan.Diagnostics)
            {
                ed.WriteMessage($"\n      [{d.Severity.ToUpperInvariant()}] {d.Code}: {d.Message}");
            }
        }

        [CommandMethod("DASHSTATUS")]
        public void DashStatusCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            var ed = doc?.Editor;
            if (ed == null) return;

            string activeName = doc != null ? Path.GetFileName(doc.Name) : "None";
            string safety = _syncManager?.SafetyMode.ToString() ?? "UNINITIALIZED";
            var cached = _syncManager?.GetCachedOrExtract();

            var filter = _syncManager?.GetExtractionFilter();
            string prefixText = filter != null && filter.LayerPrefixes.Count > 0 ? string.Join(", ", filter.LayerPrefixes) : "(all)";

            ed.WriteMessage($"\n[KJL Bridge Status]");
            ed.WriteMessage($"\n  Active DWG    : {activeName}");
            ed.WriteMessage($"\n  Safety Mode   : {safety}");
            ed.WriteMessage($"\n  Layer Filter  : {prefixText} (strict={filter?.StrictLayerPrefixFilter ?? true})");
            ed.WriteMessage($"\n  Cached Zones  : {cached?.Zones.Count ?? 0}");
            ed.WriteMessage($"\n  Bridge URL    : http://127.0.0.1:5080 (WS: ws://127.0.0.1:5080/ws)");
            ed.WriteMessage($"\n  Bridge Active : {_apiServer?.IsRunning == true}");
        }

        [CommandMethod("DASHFILTER")]
        public void DashFilterCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            var ed = doc?.Editor;
            if (ed == null || _syncManager == null) return;

            var current = _syncManager.GetExtractionFilter();
            string curPrefixes = current.LayerPrefixes.Count > 0 ? string.Join(", ", current.LayerPrefixes) : "(all)";
            var opts = new PromptKeywordOptions($"\n[KJL] Current filter: [{curPrefixes}] strict={current.StrictLayerPrefixFilter}. Choose action");
            opts.Keywords.Add("STRICT");
            opts.Keywords.Add("ALL");
            opts.Keywords.Add("PREFIXES");
            opts.AllowNone = true;

            var res = ed.GetKeywords(opts);
            if (res.Status != PromptStatus.OK)
            {
                ed.WriteMessage($"\n[KJL] Extraction filter unchanged.");
                return;
            }

            if (res.StringResult == "STRICT")
            {
                current.StrictLayerPrefixFilter = true;
                var plan = _syncManager.SetExtractionFilter(current);
                ed.WriteMessage($"\n[KJL] Strict layer prefix filter enabled ({plan.Zones.Count} zones).");
            }
            else if (res.StringResult == "ALL")
            {
                current.StrictLayerPrefixFilter = false;
                var plan = _syncManager.SetExtractionFilter(current);
                ed.WriteMessage($"\n[KJL] Extracting closed entities from all visible layers ({plan.Zones.Count} zones).");
            }
            else if (res.StringResult == "PREFIXES")
            {
                var pOpts = new PromptStringOptions($"\nEnter comma-separated layer prefixes <{curPrefixes}>: ") { AllowSpaces = true };
                var pRes = ed.GetString(pOpts);
                if (pRes.Status == PromptStatus.OK && !string.IsNullOrWhiteSpace(pRes.StringResult))
                {
                    current.LayerPrefixes = new System.Collections.Generic.List<string>(
                        pRes.StringResult.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries));
                    current.StrictLayerPrefixFilter = true;
                    var plan = _syncManager.SetExtractionFilter(current);
                    ed.WriteMessage($"\n[KJL] Layer prefixes updated ({plan.Zones.Count} zones).");
                }
            }
        }

        [CommandMethod("DASHSAFETYMODE")]
        public void DashSafetyModeCommand()
        {
            var doc = Application.DocumentManager.MdiActiveDocument;
            var ed = doc?.Editor;
            if (ed == null || _syncManager == null) return;

            var opts = new PromptKeywordOptions($"\n[KJL] Current mode: {_syncManager.SafetyMode}. Select new safety mode");
            opts.Keywords.Add("READ_ONLY");
            opts.Keywords.Add("CONTROLLED_SYNC");
            opts.Keywords.Add("ADVANCED_SYNC");
            opts.AllowNone = true;

            var res = ed.GetKeywords(opts);
            if (res.Status == PromptStatus.OK && Enum.TryParse<BridgeSafetyMode>(res.StringResult, true, out var nextMode))
            {
                _syncManager.SetSafetyMode(nextMode, "AUTOCAD_COMMAND");
                ed.WriteMessage($"\n[KJL] Safety mode updated to {nextMode}.");
            }
            else
            {
                ed.WriteMessage($"\n[KJL] Safety mode remains {_syncManager.SafetyMode}.");
            }
        }
    }
}
