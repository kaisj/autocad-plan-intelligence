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
        private System.Threading.Timer? _debounceTimer;
        private PlanDocumentDto? _cachedPlan;
        private int _documentRevision = 1;
        private string? _attachedDocId;
        private Database? _attachedDatabase;
        private bool _docEventsHooked;

        public BridgeSafetyMode SafetyMode { get; set; } = BridgeSafetyMode.READ_ONLY;
        public event Action<string, object>? OnSyncEvent;

        public SynchronizationManager(BridgeDocumentManager docManager, DiagnosticLogger logger)
        {
            _docManager = docManager;
            _logger = logger;
            _extractor = new EntityExtractor(logger);
        }

        public void AttachToActiveDocument()
        {
            if (!_docEventsHooked)
            {
                Application.DocumentManager.DocumentActivated += OnDocumentActivated;
                Application.DocumentManager.DocumentCreated += OnDocumentActivated;
                _docEventsHooked = true;
            }

            var doc = _docManager.ActiveDocument;
            if (doc == null) return;
            string docId = doc.Database.FingerprintGuid;
            if (_attachedDocId == docId && _attachedDatabase == doc.Database) return;

            DetachDatabaseWatchers();
            _attachedDocId = docId;
            _attachedDatabase = doc.Database;

            doc.Database.ObjectModified += OnDatabaseChanged;
            doc.Database.ObjectAppended += OnDatabaseChanged;
            doc.Database.ObjectErased += OnDatabaseErased;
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
            _attachedDocId = null;
        }

        public void Detach()
        {
            DetachDatabaseWatchers();
            if (_docEventsHooked)
            {
                Application.DocumentManager.DocumentActivated -= OnDocumentActivated;
                Application.DocumentManager.DocumentCreated -= OnDocumentActivated;
                _docEventsHooked = false;
            }
        }

        private void OnDocumentActivated(object sender, DocumentCollectionEventArgs e)
        {
            _cachedPlan = null;
            _documentRevision = 1;
            AttachToActiveDocument();
            OnSyncEvent?.Invoke("document:switched", new { documentName = e.Document?.Name });
        }

        private void OnDatabaseChanged(object sender, ObjectEventArgs e) => ScheduleIncrementalSync();
        private void OnDatabaseErased(object sender, ObjectErasedEventArgs e) => ScheduleIncrementalSync();

        private void ScheduleIncrementalSync()
        {
            _debounceTimer?.Dispose();
            _debounceTimer = new System.Threading.Timer(_ =>
            {
                _ = _docManager.RunInAcadContextAsync(doc =>
                {
                    var updated = TriggerFullSync("AUTOCAD_EVENT");
                    OnSyncEvent?.Invoke("plan:updated", updated);
                    return true;
                });
            }, null, 450, Timeout.Infinite);
        }

        public PlanDocumentDto ExtractCurrentPlan()
        {
            var doc = _docManager.ActiveDocument
                ?? throw new InvalidOperationException("No active AutoCAD document.");
            return _extractor.ExtractFromDatabase(doc.Database, doc.Name, _documentRevision);
        }

        public PlanDocumentDto TriggerFullSync(string reason)
        {
            _documentRevision++;
            _cachedPlan = ExtractCurrentPlan();
            _logger.Info($"Full sync triggered ({reason}) -> Rev {_documentRevision}.");
            return _cachedPlan;
        }

        public PlanDocumentDto? GetCachedOrExtract() => _cachedPlan ??= ExtractCurrentPlan();

        public (bool Success, int StatusCode, string Message, ZoneDto? UpdatedZone) ApplyMetadataUpdate(
            string uuid,
            ZoneMetadataDto incoming,
            int expectedRevision)
        {
            if (SafetyMode == BridgeSafetyMode.READ_ONLY)
            {
                return (false, 403, "Bridge is in READ_ONLY mode. Enable CONTROLLED_SYNC in AutoCAD or dashboard settings.", null);
            }

            var doc = _docManager.ActiveDocument;
            if (doc == null) return (false, 404, "No active drawing.", null);

            var currentPlan = GetCachedOrExtract();
            var existingZone = currentPlan?.Zones.Find(z => z.Uuid == uuid);
            if (existingZone == null) return (false, 404, $"Zone {uuid} not found.", null);

            if (expectedRevision > 0 && existingZone.Revision != expectedRevision)
            {
                return (false, 409, $"Revision conflict: expected rev {expectedRevision}, AutoCAD has rev {existingZone.Revision}.", existingZone);
            }

            var oid = BridgeDocumentManager.ResolveObjectId(doc.Database, uuid);
            if (oid.IsNull) return (false, 404, "Source AutoCAD entity no longer exists.", null);

            using var tr = doc.Database.TransactionManager.StartTransaction();
            var ent = tr.GetObject(oid, OpenMode.ForWrite) as Entity;
            if (ent == null) return (false, 404, "Entity unavailable for write.", null);

            incoming.Uuid = uuid;
            MetadataManager.WriteZoneMetadata(tr, ent, incoming);
            tr.Commit();

            existingZone.Metadata = incoming;
            existingZone.Revision++;
            existingZone.UpdatedAt = DateTime.UtcNow.ToString("O");
            existingZone.UpdatedBy = "Dashboard";
            _documentRevision++;

            OnSyncEvent?.Invoke("zone:updated", existingZone);
            return (true, 200, "Metadata committed to AutoCAD Extension Dictionary.", existingZone);
        }

        public void Dispose()
        {
            _debounceTimer?.Dispose();
            Detach();
        }
    }
}
