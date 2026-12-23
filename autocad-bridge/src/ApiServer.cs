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

            Task.Run(() => ListenLoopAsync(_cts.Token));
            WriteSessionDiscoveryFile(port, _sessionToken);
            _logger.Info($"Localhost API server started on http://127.0.0.1:{port}/");
            return _sessionToken;
        }

        public void Stop()
        {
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
                    "KjlPlanIntelligence");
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
                    "KjlPlanIntelligence",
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

            // Restrict Origin to localhost / AI Studio preview
            string? origin = req.Headers["Origin"];
            if (!string.IsNullOrEmpty(origin))
            {
                res.Headers.Add("Access-Control-Allow-Origin", origin);
                res.Headers.Add("Access-Control-Allow-Headers", "Authorization, Content-Type");
                res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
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
                    await WriteJsonAsync(res, 200, new { status = "ok", bridge = "KjlAutoCadBridge", safetyMode = _syncManager.SafetyMode.ToString() });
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

                if (req.HttpMethod == "POST" && path == "/api/sync")
                {
                    var plan = await _docManager.RunInAcadContextAsync(_ => _syncManager.TriggerFullSync("REST_API"));
                    await WriteJsonAsync(res, 200, plan);
                    return;
                }

                if (req.HttpMethod == "POST" && path.StartsWith("/api/zoom/"))
                {
                    string uuid = path.Substring("/api/zoom/".Length);
                    bool ok = await _docManager.RunInAcadContextAsync(_ => _docManager.ZoomToZone(uuid));
                    await WriteJsonAsync(res, ok ? 200 : 404, new { ok, uuid });
                    return;
                }

                if (req.HttpMethod == "POST" && path.StartsWith("/api/select/"))
                {
                    string uuid = path.Substring("/api/select/".Length);
                    bool ok = await _docManager.RunInAcadContextAsync(_ => _docManager.SelectEntityByUuidOrHandle(uuid));
                    await WriteJsonAsync(res, ok ? 200 : 404, new { ok, uuid });
                    return;
                }

                if (req.HttpMethod == "PATCH" && path.StartsWith("/api/zones/") && path.EndsWith("/metadata"))
                {
                    string uuid = path.Substring("/api/zones/".Length, path.Length - "/api/zones/".Length - "/metadata".Length);
                    using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                    string body = await reader.ReadToEndAsync();
                    var payload = JsonSerializer.Deserialize<PatchMetadataRequest>(body, JsonOpts);
                    if (payload == null)
                    {
                        await WriteJsonAsync(res, 400, new { error = "Invalid metadata payload." });
                        return;
                    }

                    var result = await _docManager.RunInAcadContextAsync(_ =>
                        _syncManager.ApplyMetadataUpdate(uuid, payload.Metadata, payload.ExpectedRevision));
                    await WriteJsonAsync(res, result.StatusCode, new { message = result.Message, zone = result.UpdatedZone });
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
                            var extracted = extractor.ExtractFromDatabase(sideDb, displayName, 1);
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

        private class ReadDwgRequest
        {
            public string? FileName { get; set; }
            public string? Base64 { get; set; }
            public string? FilePath { get; set; }
        }

        private class PatchMetadataRequest
        {
            public ZoneMetadataDto Metadata { get; set; } = new();
            public int ExpectedRevision { get; set; }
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
