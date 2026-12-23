using System;
using System.Collections.Generic;
using System.Threading;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;

namespace Kjl.AutoCadBridge
{
    public class SynchronizationManager : IDisposable
    {
        private readonly BridgeDocumentManager _docManager;
        private readonly DiagnosticLogger _logger;
        private readonly EntityExtractor _extractor;
        private readonly Dictionary<string, PlanDocumentDto> _planCache = new(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, int> _docRevisions = new(StringComparer.OrdinalIgnoreCase);
        private System.Threading.Timer? _debounceTimer;
        private string? _attachedDocId;
        private Database? _attachedDatabase;
        private Document? _attachedDocument;
        private bool _docEventsHooked;
        private bool _isSyncing;
        private bool _pendingSyncAfterCommand;
        private int _suppressWatcherDepth;
        private DateTime? _lastSyncedAt;

        public bool BridgeActive { get; set; }
        public BridgeSafetyMode SafetyMode { get; set; } = BridgeSafetyMode.READ_ONLY;
        public event Action<string, object>? OnSyncEvent;

        public SynchronizationManager(BridgeDocumentManager docManager, DiagnosticLogger logger)
        {
            _docManager = docManager;
            _logger = logger;
            _extractor = new EntityExtractor(logger);
        }

        public void SetSafetyMode(BridgeSafetyMode mode, string origin = "API")
        {
            SafetyMode = mode;
            _logger.Info($"Safety mode set to {mode} ({origin}).");
            OnSyncEvent?.Invoke("safety:changed", new { safetyMode = mode.ToString(), origin });
        }

        public object GetSyncStatus()
        {
            var doc = _docManager.ActiveDocument;
            string docId = GetDocId(doc);
            int rev = _docRevisions.TryGetValue(docId, out var r) ? r : 1;
            int zones = _planCache.TryGetValue(docId, out var cached) ? cached.Zones.Count : 0;

            return new
            {
                bridgeActive = BridgeActive,
                activeDocument = doc != null ? System.IO.Path.GetFileName(doc.Name) : null,
                documentId = string.IsNullOrEmpty(docId) ? null : docId,
                documentRevision = rev,
                safetyMode = SafetyMode.ToString(),
                lastSyncedAt = _lastSyncedAt?.ToString("O"),
                zoneCount = zones
            };
        }

        private static string GetDocId(Document? doc)
        {
            if (doc == null) return "";
            try { return doc.Database.FingerprintGuid ?? doc.Name; }
            catch { return doc.Name ?? ""; }
        }

        public void AttachToActiveDocument()
        {
            if (!_docEventsHooked)
            {
                Application.DocumentManager.DocumentActivated += OnDocumentActivated;
                Application.DocumentManager.DocumentCreated += OnDocumentActivated;
                _docEventsHooked = true;
            }

            if (!BridgeActive)
            {
                DetachDatabaseWatchers();
                return;
            }

            var doc = _docManager.ActiveDocument;
            if (doc == null) return;
            string docId = GetDocId(doc);
            if (_attachedDocId == docId && _attachedDatabase == doc.Database) return;

            DetachDatabaseWatchers();
            _attachedDocId = docId;
            _attachedDatabase = doc.Database;
            _attachedDocument = doc;

            doc.Database.ObjectModified += OnDatabaseChanged;
            doc.Database.ObjectAppended += OnDatabaseChanged;
            doc.Database.ObjectErased += OnDatabaseErased;
            doc.CommandEnded += OnCommandFinished;
            doc.CommandCancelled += OnCommandFinished;
            _logger.Info($"Attached synchronization watchers to {doc.Name} ({docId}).");
        }

        private void DetachDatabaseWatchers()
        {
            if (_attachedDatabase != null)
            {
                try
                {
                    _attachedDatabase.ObjectModified -= OnDatabaseChanged;
                    _attachedDatabase.ObjectAppended -= OnDatabaseChanged;
                    _attachedDatabase.ObjectErased -= OnDatabaseErased;
                }
                catch
                {
                    // database may already be disposed
                }
                _attachedDatabase = null;
            }
            if (_attachedDocument != null)
            {
                try
                {
                    _attachedDocument.CommandEnded -= OnCommandFinished;
                    _attachedDocument.CommandCancelled -= OnCommandFinished;
                }
                catch
                {
                    // document may already be closed
                }
                _attachedDocument = null;
            }
            _attachedDocId = null;
        }

        public void Detach()
        {
            _debounceTimer?.Dispose();
            _debounceTimer = null;
            DetachDatabaseWatchers();
            if (_docEventsHooked)
            {
                try
                {
                    Application.DocumentManager.DocumentActivated -= OnDocumentActivated;
                    Application.DocumentManager.DocumentCreated -= OnDocumentActivated;
                }
                catch { }
                _docEventsHooked = false;
            }
        }

        private void OnDocumentActivated(object sender, DocumentCollectionEventArgs e)
        {
            if (!BridgeActive) return;
            AttachToActiveDocument();
            OnSyncEvent?.Invoke("document:switched", new
            {
                documentName = e.Document?.Name,
                documentId = GetDocId(e.Document)
            });
        }

        private static bool IsRelevantCadEntity(DBObject? obj)
        {
            return obj is Curve || obj is Hatch || obj is Region || obj is DBText || obj is MText || obj is BlockReference;
        }

        private void OnDatabaseChanged(object sender, ObjectEventArgs e)
        {
            if (!BridgeActive || _isSyncing || _suppressWatcherDepth > 0) return;
            if (!IsRelevantCadEntity(e.DBObject)) return;
            ScheduleIncrementalSync();
        }

        private void OnDatabaseErased(object sender, ObjectErasedEventArgs e)
        {
            if (!BridgeActive || _isSyncing || _suppressWatcherDepth > 0) return;
            if (!IsRelevantCadEntity(e.DBObject)) return;
            ScheduleIncrementalSync();
        }

        private void OnCommandFinished(object sender, CommandEventArgs e)
        {
            if (!BridgeActive || !_pendingSyncAfterCommand || _isSyncing) return;
            _pendingSyncAfterCommand = false;
            ScheduleIncrementalSync();
        }

        private void ScheduleIncrementalSync()
        {
            if (!BridgeActive) return;
            var doc = _docManager.ActiveDocument;
            if (doc != null)
            {
                try
                {
                    if (!string.IsNullOrEmpty(doc.CommandInProgress))
                    {
                        _pendingSyncAfterCommand = true;
                        return;
                    }
                }
                catch { }
            }

            _debounceTimer?.Dispose();
            _debounceTimer = new System.Threading.Timer(_ =>
            {
                if (!BridgeActive || _isSyncing) return;
                _ = _docManager.RunInAcadContextAsync(activeDoc =>
                {
                    if (!BridgeActive || _isSyncing) return false;
                    try
                    {
                        if (!string.IsNullOrEmpty(activeDoc.CommandInProgress))
                        {
                            _pendingSyncAfterCommand = true;
                            return false;
                        }
                    }
                    catch { }

                    var updated = TriggerFullSync("AUTOCAD_EVENT");
                    OnSyncEvent?.Invoke("plan:updated", updated);
                    return true;
                });
            }, null, 650, Timeout.Infinite);
        }

        public PlanDocumentDto ExtractCurrentPlan()
        {
            var doc = _docManager.ActiveDocument
                ?? throw new InvalidOperationException("No active AutoCAD document.");
            string docId = GetDocId(doc);
            int rev = _docRevisions.TryGetValue(docId, out var r) ? r : 1;
            var extracted = _extractor.ExtractFromDatabase(doc.Database, doc.Name, rev);
            _lastSyncedAt = DateTime.UtcNow;
            return extracted;
        }

        public PlanDocumentDto TriggerFullSync(string reason)
        {
            if (_isSyncing)
            {
                var docNow = _docManager.ActiveDocument;
                string idNow = GetDocId(docNow);
                if (_planCache.TryGetValue(idNow, out var current)) return current;
            }

            _isSyncing = true;
            try
            {
                var doc = _docManager.ActiveDocument
                    ?? throw new InvalidOperationException("No active AutoCAD document.");
                string docId = GetDocId(doc);
                int nextRev = (_docRevisions.TryGetValue(docId, out var r) ? r : 0) + 1;
                _docRevisions[docId] = nextRev;
                var plan = _extractor.ExtractFromDatabase(doc.Database, doc.Name, nextRev);
                _planCache[docId] = plan;
                _lastSyncedAt = DateTime.UtcNow;
                _logger.Info($"Full sync triggered ({reason}) -> Rev {nextRev}.");
                return plan;
            }
            finally
            {
                _isSyncing = false;
            }
        }

        public PlanDocumentDto? GetCachedOrExtract()
        {
            var doc = _docManager.ActiveDocument;
            if (doc == null) return null;
            string docId = GetDocId(doc);
            if (_planCache.TryGetValue(docId, out var cached)) return cached;
            var extracted = ExtractCurrentPlan();
            _planCache[docId] = extracted;
            _docRevisions[docId] = extracted.Document.Revision;
            return extracted;
        }

        public ZoneDto? GetZoneByUuid(string uuid)
        {
            var plan = GetCachedOrExtract();
            return plan?.Zones.Find(z => string.Equals(z.Uuid, uuid, StringComparison.OrdinalIgnoreCase));
        }

        public (bool Success, int StatusCode, string Message, ZoneDto? UpdatedZone, int DocumentRevision, bool AutoCadCommitted) ApplyMetadataUpdate(
            string uuid,
            ZoneMetadataDto incoming,
            int expectedRevision,
            bool forceOverwrite = false)
        {
            if (SafetyMode == BridgeSafetyMode.READ_ONLY)
            {
                return (false, 403, "Bridge is in READ_ONLY mode. Switch to CONTROLLED_SYNC in AutoCAD (DASHSAFETYMODE) or dashboard settings.", null, 0, false);
            }

            var doc = _docManager.ActiveDocument;
            if (doc == null) return (false, 404, "No active drawing in AutoCAD.", null, 0, false);

            if (incoming == null)
                return (false, 400, "Invalid metadata payload.", null, 0, false);

            string docId = GetDocId(doc);
            var oid = BridgeDocumentManager.ResolveObjectId(doc.Database, uuid);
            if (oid.IsNull || oid.IsErased)
                return (false, 404, $"Source AutoCAD entity for zone '{uuid}' no longer exists.", null, 0, false);

            double clampedProgress = Math.Max(0, Math.Min(100, incoming.Progress));
            incoming.Progress = clampedProgress;
            if (string.IsNullOrWhiteSpace(incoming.Status))
                return (false, 400, "Status cannot be empty.", null, 0, false);

            var currentPlan = GetCachedOrExtract();
            var existingZone = currentPlan?.Zones.Find(z => string.Equals(z.Uuid, uuid, StringComparison.OrdinalIgnoreCase));

            Interlocked.Increment(ref _suppressWatcherDepth);
            try
            {
                using var tr = doc.Database.TransactionManager.StartTransaction();
                var ent = tr.GetObject(oid, OpenMode.ForRead) as Entity;
                if (ent == null || ent.IsErased)
                    return (false, 404, "Entity unavailable for write.", null, 0, false);

                // Read LIVE metadata & revision directly from AutoCAD XRecord (not stale cache)
                var (resolvedUuid, liveMeta, _) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, false);
                int liveRevision = Math.Max(1, liveMeta?.Revision ?? existingZone?.Revision ?? 1);

                if (expectedRevision > 0 && !forceOverwrite && liveRevision != expectedRevision)
                {
                    var conflictZone = existingZone ?? new ZoneDto
                    {
                        Uuid = resolvedUuid,
                        Handle = ent.Handle.ToString(),
                        Layer = ent.Layer
                    };
                    conflictZone.Revision = liveRevision;
                    if (liveMeta != null) conflictZone.Metadata = liveMeta;
                    return (false, 409, $"Revision conflict: dashboard expected rev {expectedRevision}, AutoCAD XRecord holds rev {liveRevision}.", conflictZone, _docRevisions.TryGetValue(docId, out var rNow) ? rNow : 1, false);
                }

                int nextRevision = liveRevision + 1;
                double nativeArea = existingZone?.NativeArea ?? 0;
                double nativePerim = existingZone?.NativePerimeter ?? 0;

                incoming.Uuid = resolvedUuid;
                incoming.Revision = nextRevision;
                incoming.Fingerprint = MetadataManager.ComputeFingerprint(ent.Handle.ToString(), nativeArea, nativePerim, incoming);

                MetadataManager.WriteZoneMetadata(tr, ent, incoming);
                tr.Commit();

                int nextDocRev = (_docRevisions.TryGetValue(docId, out var curDocRev) ? curDocRev : 1) + 1;
                _docRevisions[docId] = nextDocRev;
                _lastSyncedAt = DateTime.UtcNow;

                if (existingZone != null)
                {
                    existingZone.Metadata = incoming;
                    if (!string.IsNullOrWhiteSpace(incoming.Code)) existingZone.Code = incoming.Code;
                    if (!string.IsNullOrWhiteSpace(incoming.Name)) existingZone.Name = incoming.Name;
                    existingZone.Revision = nextRevision;
                    existingZone.Fingerprint = incoming.Fingerprint;
                    existingZone.UpdatedAt = DateTime.UtcNow.ToString("O");
                    existingZone.UpdatedBy = "Dashboard";
                    existingZone.SyncState = "SYNCED";
                    if (currentPlan != null) currentPlan.Document.Revision = nextDocRev;
                }

                var resultZone = existingZone ?? new ZoneDto
                {
                    Uuid = resolvedUuid,
                    Handle = ent.Handle.ToString(),
                    Layer = ent.Layer,
                    Code = incoming.Code,
                    Name = incoming.Name,
                    Metadata = incoming,
                    Revision = nextRevision,
                    Fingerprint = incoming.Fingerprint,
                    UpdatedAt = DateTime.UtcNow.ToString("O"),
                    UpdatedBy = "Dashboard",
                    SyncState = "SYNCED"
                };

                OnSyncEvent?.Invoke("zone:updated", new
                {
                    zone = resultZone,
                    documentRevision = nextDocRev,
                    confirmedByAutoCAD = true
                });

                _logger.Info($"Committed metadata for {resultZone.Code} (#{resultZone.Handle}) -> Rev {nextRevision} (XRecord).");
                return (true, 200, $"Metadata committed and confirmed in AutoCAD Extension Dictionary (Rev {nextRevision}).", resultZone, nextDocRev, true);
            }
            catch (Autodesk.AutoCAD.Runtime.Exception acadEx)
            {
                _logger.Error($"AutoCAD write failed ({acadEx.ErrorStatus}): {acadEx.Message}");
                return (false, 500, $"AutoCAD transaction rejected ({acadEx.ErrorStatus}): {acadEx.Message}", null, 0, false);
            }
            finally
            {
                Interlocked.Decrement(ref _suppressWatcherDepth);
            }
        }

        public void Dispose()
        {
            BridgeActive = false;
            Detach();
        }
    }
}
