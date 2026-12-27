using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;

namespace Kjl.AutoCadBridge
{
    public class DiagnosticLogger
    {
        public List<DiagnosticDto> Entries { get; } = new();

        public void Info(string msg) => Add("info", "BRIDGE_INFO", msg);
        public void Warn(string msg) => Add("warning", "BRIDGE_WARN", msg);
        public void Error(string msg) => Add("error", "BRIDGE_ERROR", msg);

        private void Add(string severity, string code, string message)
        {
            lock (Entries)
            {
                Entries.Add(new DiagnosticDto
                {
                    Severity = severity,
                    Code = code,
                    Message = message,
                    Timestamp = DateTime.UtcNow.ToString("O")
                });
                if (Entries.Count > 500) Entries.RemoveAt(0);
            }
        }
    }

    public class WebSocketManager
    {
        private readonly ConcurrentDictionary<string, WebSocket> _clients = new();

        public async Task HandleConnectionAsync(HttpListenerContext ctx)
        {
            var wsCtx = await ctx.AcceptWebSocketAsync(null);
            string id = Guid.NewGuid().ToString("N");
            _clients[id] = wsCtx.WebSocket;

            var buffer = new byte[4096];
            try
            {
                while (wsCtx.WebSocket.State == WebSocketState.Open)
                {
                    var result = await wsCtx.WebSocket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        await wsCtx.WebSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closed", CancellationToken.None);
                        break;
                    }
                }
            }
            finally
            {
                _clients.TryRemove(id, out _);
                wsCtx.WebSocket.Dispose();
            }
        }

        public async Task BroadcastAsync(string eventType, object payload)
        {
            var msg = JsonSerializer.Serialize(new { type = eventType, payload }, new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase
            });
            byte[] bytes = Encoding.UTF8.GetBytes(msg);

            foreach (var kv in _clients)
            {
                if (kv.Value.State == WebSocketState.Open)
                {
                    await kv.Value.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
                }
            }
        }
    }

    public class ApiServer
    {
        private readonly BridgeDocumentManager _docManager;
        private readonly SynchronizationManager _syncManager;
        private readonly DiagnosticLogger _logger;
        private readonly WebSocketManager _ws = new();
        private HttpListener? _listener;
        private CancellationTokenSource? _cts;
        private string _sessionToken = "";
        private int _activePort = 5080;

        public bool IsRunning => _listener != null && _listener.IsListening;
        public string SessionToken => _sessionToken;

        private static readonly JsonSerializerOptions JsonOpts = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        };

        public ApiServer(BridgeDocumentManager docManager, SynchronizationManager syncManager, DiagnosticLogger logger)
        {
            _docManager = docManager;
            _syncManager = syncManager;
            _logger = logger;
            _syncManager.OnSyncEvent += (evt, payload) =>
            {
                if (evt == "document:switched" && IsRunning)
                {
                    WriteSessionDiscoveryFile(_activePort, _sessionToken);
                }
                _ = _ws.BroadcastAsync(evt, payload);
            };
        }

        public string Start(int port = 5080)
        {
            Stop();
            _activePort = port;
            byte[] tokenBytes = new byte[24];
            using (var rng = RandomNumberGenerator.Create())
            {
                rng.GetBytes(tokenBytes);
            }
            _sessionToken = Convert.ToBase64String(tokenBytes);
            _cts = new CancellationTokenSource();
            _listener = new HttpListener();
            // Bind strictly to loopback 127.0.0.1
            _listener.Prefixes.Add($"http://127.0.0.1:{port}/");
            _listener.Start();

            _syncManager.BridgeActive = true;
            Task.Run(() => ListenLoopAsync(_cts.Token));
            WriteSessionDiscoveryFile(port, _sessionToken);
            _logger.Info($"Localhost API server started on http://127.0.0.1:{port}/");
            return _sessionToken;
        }

        public void Stop()
        {
            _syncManager.BridgeActive = false;
            _cts?.Cancel();
            _listener?.Stop();
            _listener?.Close();
            _listener = null;
            RemoveSessionDiscoveryFile();
        }

        private void WriteSessionDiscoveryFile(int port, string token)
        {
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "KjlSmartPlanBridge");
                Directory.CreateDirectory(dir);
                string filePath = Path.Combine(dir, "bridge-session.json");
                string dwgName = _docManager.ActiveDocument?.Name ?? "";
                string json = JsonSerializer.Serialize(new
                {
                    url = $"http://127.0.0.1:{port}",
                    token,
                    dwg = dwgName,
                    pid = System.Diagnostics.Process.GetCurrentProcess().Id,
                    updatedAt = DateTime.UtcNow.ToString("O")
                }, JsonOpts);
                File.WriteAllText(filePath, json, new UTF8Encoding(false));
            }
            catch
            {
                // non-fatal if local app data is restricted
            }
        }

        private static void RemoveSessionDiscoveryFile()
        {
            try
            {
                string filePath = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "KjlSmartPlanBridge",
                    "bridge-session.json");
                if (File.Exists(filePath))
                {
                    File.Delete(filePath);
                }
            }
            catch
            {
                // ignore cleanup errors
            }
        }

        private async Task ListenLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested && _listener != null && _listener.IsListening)
            {
                try
                {
                    var ctx = await _listener.GetContextAsync();
                    _ = Task.Run(() => HandleRequestAsync(ctx), ct);
                }
                catch { break; }
            }
        }

        private async Task HandleRequestAsync(HttpListenerContext ctx)
        {
            var req = ctx.Request;
            var res = ctx.Response;

            // Restrict Origin strictly to localhost / 127.0.0.1 loopback origins
            string? origin = req.Headers["Origin"];
            if (IsAllowedLoopbackOrigin(origin))
            {
                res.Headers.Add("Access-Control-Allow-Origin", origin!);
                res.Headers.Add("Access-Control-Allow-Headers", "Authorization, Content-Type");
                res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
                res.Headers.Add("Vary", "Origin");
            }

            if (req.HttpMethod == "OPTIONS")
            {
                res.StatusCode = 204;
                res.Close();
                return;
            }

            string path = req.Url?.AbsolutePath ?? "/";

            if (req.IsWebSocketRequest && path == "/ws")
            {
                string? tokenQuery = req.QueryString["token"];
                if (tokenQuery != _sessionToken)
                {
                    res.StatusCode = 401;
                    res.Close();
                    return;
                }
                await _ws.HandleConnectionAsync(ctx);
                return;
            }

            if (path != "/api/health")
            {
                string? auth = req.Headers["Authorization"];
                if (auth != $"Bearer {_sessionToken}")
                {
                    await WriteJsonAsync(res, 401, new { error = "Unauthorized. Provide valid Bearer session token." });
                    return;
                }
            }

            try
            {
                if (req.HttpMethod == "GET" && path == "/api/health")
                {
                    await WriteJsonAsync(res, 200, new
                    {
                        status = "ok",
                        bridge = "Kjlsmartplanbridge",
                        bridgeActive = _syncManager.BridgeActive,
                        activeDocument = _docManager.ActiveDocument?.Name,
                        safetyMode = _syncManager.SafetyMode.ToString(),
                        capabilities = new[] { "document.open", "document.export-dxf", "dwg.read", "plan.extract" }
                    });
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/sync-status")
                {
                    await WriteJsonAsync(res, 200, _syncManager.GetSyncStatus());
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/safety-mode")
                {
                    await WriteJsonAsync(res, 200, new { safetyMode = _syncManager.SafetyMode.ToString() });
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/safety-mode")
                {
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<SafetyModeRequest>(body, JsonOpts);
                    if (payload == null || string.IsNullOrWhiteSpace(payload.Mode) ||
                        !Enum.TryParse<BridgeSafetyMode>(payload.Mode!.Trim(), true, out var parsedMode))
                    {
                        await WriteJsonAsync(res, 400, new { error = "Invalid safety mode. Use READ_ONLY, CONTROLLED_SYNC, or ADVANCED_SYNC." });
                        return;
                    }
                    _syncManager.SetSafetyMode(parsedMode, "REST_API");
                    await WriteJsonAsync(res, 200, new { safetyMode = parsedMode.ToString(), confirmedByAutoCAD = true });
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/extraction-filter")
                {
                    await WriteJsonAsync(res, 200, _syncManager.GetExtractionFilter());
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/extraction-filter")
                {
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<ExtractionFilterOptions>(body, JsonOpts);
                    if (payload == null)
                    {
                        await WriteJsonAsync(res, 400, new { error = "Invalid extraction filter payload." });
                        return;
                    }
                    var plan = await _docManager.RunInAcadContextAsync(
                        _ => _syncManager.SetExtractionFilter(payload),
                        requireWriteLock: payload.WriteMissingUuidsToDictionary);
                    await WriteJsonAsync(res, 200, new
                    {
                        filter = _syncManager.GetExtractionFilter(),
                        plan,
                        confirmedByAutoCAD = true
                    });
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/plan")
                {
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.GetCachedOrExtract()!);
                    await WriteJsonAsync(res, 200, plan);
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/document")
                {
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.GetCachedOrExtract()!);
                    await WriteJsonAsync(res, 200, plan.Document);
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/layers")
                {
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.GetCachedOrExtract()!);
                    await WriteJsonAsync(res, 200, plan.Layers);
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/zones")
                {
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.GetCachedOrExtract()!);
                    await WriteJsonAsync(res, 200, plan.Zones);
                    return;
                }

                if (req.HttpMethod == "GET" && path.StartsWith("/api/zones/") && !path.EndsWith("/metadata"))
                {
                    string uuid = Uri.UnescapeDataString(path.Substring("/api/zones/".Length));
                    var zone = await _docManager.RunInAcadContextAsync(_ => _syncManager.GetZoneByUuid(uuid));
                    if (zone == null)
                    {
                        await WriteJsonAsync(res, 404, new { error = $"Zone '{uuid}' not found." });
                        return;
                    }
                    await WriteJsonAsync(res, 200, zone);
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/sync")
                {
                    bool writeLock = _syncManager.GetExtractionFilter().WriteMissingUuidsToDictionary;
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.TriggerFullSync("REST_API"), requireWriteLock: writeLock);
                    await WriteJsonAsync(res, 200, plan);
                    return;
                }

                if (req.HttpMethod == "POST" && path.StartsWith("/api/zoom/"))
                {
                    string uuid = Uri.UnescapeDataString(path.Substring("/api/zoom/".Length));
                    bool ok = await _docManager.RunInAcadContextAsync(_ => _docManager.ZoomToZone(uuid), requireWriteLock: true);
                    await WriteJsonAsync(res, ok ? 200 : 404, new { ok, uuid, confirmedByAutoCAD = ok });
                    return;
                }

                if (req.HttpMethod == "POST" && path.StartsWith("/api/select/"))
                {
                    string uuid = Uri.UnescapeDataString(path.Substring("/api/select/".Length));
                    bool ok = await _docManager.RunInAcadContextAsync(_ => _docManager.SelectEntityByUuidOrHandle(uuid), requireWriteLock: true);
                    await WriteJsonAsync(res, ok ? 200 : 404, new { ok, uuid, confirmedByAutoCAD = ok });
                    return;
                }

                if (req.HttpMethod == "PATCH" && path.StartsWith("/api/zones/") && path.EndsWith("/metadata"))
                {
                    string uuid = Uri.UnescapeDataString(
                        path.Substring("/api/zones/".Length, path.Length - "/api/zones/".Length - "/metadata".Length));
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<PatchMetadataRequest>(body, JsonOpts);
                    if (payload == null)
                    {
                        await WriteJsonAsync(res, 400, new { error = "Invalid metadata payload." });
                        return;
                    }

                    var result = await _docManager.RunInAcadContextAsync(
                        _ => _syncManager.ApplyMetadataUpdate(uuid, payload.Metadata, payload.ExpectedRevision, payload.ForceOverwrite),
                        requireWriteLock: true);

                    if (result.StatusCode == 409)
                    {
                        await WriteJsonAsync(res, 409, new
                        {
                            error = result.Message,
                            message = result.Message,
                            confirmedByAutoCAD = false,
                            serverRevision = result.UpdatedZone?.Revision ?? 0,
                            serverMetadata = result.UpdatedZone?.Metadata,
                            zone = result.UpdatedZone
                        });
                        return;
                    }

                    await WriteJsonAsync(res, result.StatusCode, new
                    {
                        message = result.Message,
                        error = result.Success ? null : result.Message,
                        confirmedByAutoCAD = result.AutoCadCommitted,
                        documentRevision = result.DocumentRevision,
                        fingerprint = result.UpdatedZone?.Fingerprint,
                        zone = result.UpdatedZone
                    });
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/dwg/read")
                {
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<ReadDwgRequest>(body, JsonOpts);
                    if (payload == null || (string.IsNullOrWhiteSpace(payload.Base64) && string.IsNullOrWhiteSpace(payload.FilePath)))
                    {
                        await WriteJsonAsync(res, 400, new { error = "Provide base64 DWG content or filePath." });
                        return;
                    }

                    string? tempPath = null;
                    string targetPath = payload.FilePath ?? "";
                    string displayName = string.IsNullOrWhiteSpace(payload.FileName) ? "imported.dwg" : Path.GetFileName(payload.FileName);

                    try
                    {
                        if (!string.IsNullOrWhiteSpace(payload.Base64))
                        {
                            byte[] dwgBytes = Convert.FromBase64String(payload.Base64);
                            tempPath = Path.Combine(Path.GetTempPath(), $"kjl-{Guid.NewGuid():N}-{displayName}");
                            File.WriteAllBytes(tempPath, dwgBytes);
                            targetPath = tempPath;
                        }

                        var plan = await _docManager.RunInAcadContextAsync(_ =>
                        {
                            using var sideDb = new Autodesk.AutoCAD.DatabaseServices.Database(false, true);
                            sideDb.ReadDwgFile(targetPath, Autodesk.AutoCAD.DatabaseServices.FileOpenMode.OpenForReadAndAllShare, true, "");
                            sideDb.CloseInput(true);
                            var extractor = new EntityExtractor(_logger);
                            var extracted = extractor.ExtractFromDatabase(sideDb, displayName, 1, _syncManager.GetExtractionFilter());
                            extracted.Document.SourceType = "IMPORTED_DWG";
                            return extracted;
                        });

                        await WriteJsonAsync(res, 200, plan);
                    }
                    finally
                    {
                        if (tempPath != null && File.Exists(tempPath))
                        {
                            try { File.Delete(tempPath); } catch { }
                        }
                    }
                    return;
                }

                // "Importer DWG via Bridge" (step 1, optional): open a .dwg file in
                // AutoCAD (or activate it if already open). Loopback + Bearer token
                // required (handled above); path is a local Windows path.
                if (req.HttpMethod == "POST" && path == "/api/v1/document/open")
                {
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<OpenDocumentRequest>(body, JsonOpts);
                    if (payload == null || string.IsNullOrWhiteSpace(payload.Path))
                    {
                        await WriteJsonAsync(res, 400, new { error = "Chemin DWG absolu requis (ex : C:\\Plans\\Terminal.dwg)." });
                        return;
                    }

                    string fullPath;
                    try
                    {
                        fullPath = ValidateBridgeDwgPath(payload.Path);
                    }
                    catch (ArgumentException ex)
                    {
                        await WriteJsonAsync(res, 400, new { error = ex.Message });
                        return;
                    }
                    if (!File.Exists(fullPath))
                    {
                        await WriteJsonAsync(res, 404, new { error = "Fichier DWG introuvable : " + fullPath });
                        return;
                    }

                    bool readOnly = payload.ReadOnly;
                    var result = await _docManager.RunInAcadContextAsync(_ =>
                    {
                        foreach (Document openDoc in Application.DocumentManager)
                        {
                            if (openDoc != null && string.Equals(openDoc.Name, fullPath, StringComparison.OrdinalIgnoreCase))
                            {
                                try { Application.DocumentManager.MdiActiveDocument = openDoc; } catch { /* best effort under read lock */ }
                                return (opened: false, alreadyOpen: true, name: Path.GetFileName(openDoc.Name), docPath: openDoc.Name);
                            }
                        }

                        Document opened = Application.DocumentManager.Open(fullPath, readOnly);
                        return (opened: true, alreadyOpen: false, name: Path.GetFileName(opened.Name), docPath: opened.Name);
                    }, timeoutMs: 60000);

                    WriteSessionDiscoveryFile(_activePort, _sessionToken);
                    await WriteJsonAsync(res, 200, new
                    {
                        ok = true,
                        opened = result.opened,
                        alreadyOpen = result.alreadyOpen,
                        document = new { name = result.name, path = result.docPath }
                    });
                    return;
                }

                // "Importer DWG via Bridge" (step 2): serialize a DWG database to DXF
                // with Database.DxfOut (high precision). Source is either the active
                // document or a .dwg file read through a SideDatabase
                // (ReadDwgFile + DxfOut, session untouched). With returnContent the
                // DXF bytes are returned base64 so the web app can feed dxfParser.ts
                // (layers, texts, blocks, DWG handles and $INSUNITS preserved);
                // otherwise the DXF is left at outputPath on this workstation.
                if (req.HttpMethod == "POST" && path == "/api/v1/document/export-dxf")
                {
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<ExportDxfRequest>(body, JsonOpts);
                    if (payload == null)
                    {
                        await WriteJsonAsync(res, 400, new { error = "Invalid export-dxf payload." });
                        return;
                    }

                    string source = (payload.Source ?? "").Trim().ToLowerInvariant();
                    if (string.IsNullOrEmpty(source))
                    {
                        source = string.IsNullOrWhiteSpace(payload.SourcePath) ? "active" : "path";
                    }
                    if (source != "active" && source != "path")
                    {
                        await WriteJsonAsync(res, 400, new { error = "source doit valoir \"active\" ou \"path\"." });
                        return;
                    }

                    string? sourcePath = null;
                    if (source == "path")
                    {
                        try
                        {
                            sourcePath = ValidateBridgeDwgPath(payload.SourcePath);
                        }
                        catch (ArgumentException ex)
                        {
                            await WriteJsonAsync(res, 400, new { error = ex.Message });
                            return;
                        }
                        if (!File.Exists(sourcePath))
                        {
                            await WriteJsonAsync(res, 404, new { error = "Fichier DWG introuvable : " + sourcePath });
                            return;
                        }
                    }

                    string outputPath;
                    bool tempCreated = false;
                    if (!string.IsNullOrWhiteSpace(payload.OutputPath))
                    {
                        outputPath = Path.GetFullPath(payload.OutputPath.Trim());
                        if (!outputPath.EndsWith(".dxf", StringComparison.OrdinalIgnoreCase))
                        {
                            await WriteJsonAsync(res, 400, new { error = "outputPath doit se terminer par .dxf : " + outputPath });
                            return;
                        }
                        string? parentDir = Path.GetDirectoryName(outputPath);
                        if (string.IsNullOrEmpty(parentDir) || !Directory.Exists(parentDir))
                        {
                            await WriteJsonAsync(res, 400, new { error = "Dossier de destination DXF introuvable : " + parentDir });
                            return;
                        }
                    }
                    else
                    {
                        string stem = source == "path" && sourcePath != null
                            ? Path.GetFileNameWithoutExtension(sourcePath)
                            : "actif";
                        outputPath = Path.Combine(Path.GetTempPath(), $"kjl-{Guid.NewGuid():N}-{stem}.dxf");
                        tempCreated = true;
                    }

                    int precision = Math.Min(16, Math.Max(0, payload.Precision ?? 16));
                    string? exportSourcePath = sourcePath;
                    string exportOutputPath = outputPath;
                    try
                    {
                        var result = await _docManager.RunInAcadContextAsync(doc =>
                        {
                            string activeName = doc != null ? doc.Name : "";
                            string fileName;
                            if (source == "path")
                            {
                                using var sideDb = new Database(false, true);
                                try
                                {
                                    sideDb.ReadDwgFile(exportSourcePath!, FileOpenMode.OpenForReadAndAllShare, true, "");
                                    sideDb.DxfOut(exportOutputPath, precision, DwgVersion.Current);
                                }
                                finally
                                {
                                    try { sideDb.CloseInput(true); } catch { }
                                }
                                fileName = Path.GetFileName(exportSourcePath!);
                            }
                            else
                            {
                                if (doc == null)
                                {
                                    throw new InvalidOperationException("Aucun document AutoCAD actif. Ouvrez un fichier .dwg dans AutoCAD (STARTDASHBOARD).");
                                }
                                doc.Database.DxfOut(exportOutputPath, precision, DwgVersion.Current);
                                fileName = string.IsNullOrWhiteSpace(doc.Name) ? "plan-actif.dwg" : Path.GetFileName(doc.Name);
                            }
                            return (fileName, activeName);
                        }, timeoutMs: 120000);

                        long dxfBytes = new FileInfo(exportOutputPath).Length;
                        if (payload.ReturnContent && dxfBytes > MaxDxfReturnBytes)
                        {
                            await WriteJsonAsync(res, 413, new
                            {
                                error = $"DXF exporté trop volumineux pour un retour inline ({dxfBytes} octets, maximum {MaxDxfReturnBytes}). Précisez outputPath pour écrire le DXF sur le disque."
                            });
                            return;
                        }

                        string? dxfBase64 = payload.ReturnContent
                            ? Convert.ToBase64String(File.ReadAllBytes(exportOutputPath))
                            : null;

                        await WriteJsonAsync(res, 200, new
                        {
                            ok = true,
                            exported = true,
                            simulated = false,
                            simulation = false,
                            source,
                            fileName = result.fileName,
                            activeDocument = string.IsNullOrWhiteSpace(result.activeName) ? null : result.activeName,
                            path = exportOutputPath,
                            dxfBytes,
                            dxfBase64
                        });
                    }
                    finally
                    {
                        if (tempCreated && File.Exists(exportOutputPath))
                        {
                            try { File.Delete(exportOutputPath); } catch { }
                        }
                    }
                    return;
                }

                if (req.HttpMethod == "GET" && path == "/api/diagnostics")
                {
                    await WriteJsonAsync(res, 200, _logger.Entries);
                    return;
                }

                await WriteJsonAsync(res, 404, new { error = "Endpoint not found." });
            }
            catch (Exception ex)
            {
                _logger.Error(ex.Message);
                await WriteJsonAsync(res, 500, new { error = ex.Message });
            }
        }

        private static bool IsAllowedLoopbackOrigin(string? origin)
        {
            if (string.IsNullOrWhiteSpace(origin)) return false;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;
            if (uri.Scheme != "http" && uri.Scheme != "https") return false;
            return uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase)
                || uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase);
        }

        private class SafetyModeRequest
        {
            public string? Mode { get; set; }
        }

        private class ReadDwgRequest
        {
            public string? FileName { get; set; }
            public string? Base64 { get; set; }
            public string? FilePath { get; set; }
        }

        private class OpenDocumentRequest
        {
            public string? Path { get; set; }
            public bool ReadOnly { get; set; } = true;
        }

        private class ExportDxfRequest
        {
            public string? Source { get; set; }
            public string? SourcePath { get; set; }
            public string? OutputPath { get; set; }
            public bool ReturnContent { get; set; }
            public int? Precision { get; set; }
        }

        // DXF inline (base64) return limit; mirrors MAX_DXF_VIA_BRIDGE_BYTES on the server.
        private const long MaxDxfReturnBytes = 64L * 1024 * 1024;

        private static string ValidateBridgeDwgPath(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                throw new ArgumentException("Chemin DWG absolu requis (ex : C:\\Plans\\Terminal.dwg).");
            }
            string fullPath = Path.GetFullPath(raw.Trim());
            if (!fullPath.EndsWith(".dwg", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Un fichier .dwg est requis : " + fullPath);
            }
            return fullPath;
        }

        private class PatchMetadataRequest
        {
            public ZoneMetadataDto Metadata { get; set; } = new();
            public int ExpectedRevision { get; set; }
            public bool ForceOverwrite { get; set; }
        }

        private static async Task WriteJsonAsync(HttpListenerResponse res, int status, object payload)
        {
            res.StatusCode = status;
            res.ContentType = "application/json; charset=utf-8";
            byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload, JsonOpts));
            await res.OutputStream.WriteAsync(bytes, 0, bytes.Length);
            res.Close();
        }
    }
}
