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
        private readonly object _dirtyLock = new();
        private readonly HashSet<ObjectId> _dirtyObjectIds = new();
        private readonly HashSet<string> _erasedHandles = new(StringComparer.OrdinalIgnoreCase);
        private ExtractionFilterOptions _extractionFilter = new();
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

        public ExtractionFilterOptions GetExtractionFilter()
        {
            return new ExtractionFilterOptions
            {
                LayerPrefixes = new List<string>(_extractionFilter.LayerPrefixes ?? new List<string>()),
                StrictLayerPrefixFilter = _extractionFilter.StrictLayerPrefixFilter,
                IncludeLockedLayers = _extractionFilter.IncludeLockedLayers,
                IncludeFrozenLayers = _extractionFilter.IncludeFrozenLayers,
                IncludeHiddenLayers = _extractionFilter.IncludeHiddenLayers,
                IncludeXrefs = _extractionFilter.IncludeXrefs,
                WriteMissingUuidsToDictionary = _extractionFilter.WriteMissingUuidsToDictionary
            };
        }

        public PlanDocumentDto SetExtractionFilter(ExtractionFilterOptions next)
        {
            var sanitized = new ExtractionFilterOptions
            {
                LayerPrefixes = new List<string>(),
                StrictLayerPrefixFilter = next?.StrictLayerPrefixFilter ?? true,
                IncludeLockedLayers = next?.IncludeLockedLayers ?? true,
                IncludeFrozenLayers = next?.IncludeFrozenLayers ?? false,
                IncludeHiddenLayers = next?.IncludeHiddenLayers ?? false,
                IncludeXrefs = next?.IncludeXrefs ?? false,
                WriteMissingUuidsToDictionary = next?.WriteMissingUuidsToDictionary ?? false
            };

            if (next?.LayerPrefixes != null)
            {
                foreach (var p in next.LayerPrefixes)
                {
                    var trimmed = (p ?? "").Trim();
                    if (!string.IsNullOrEmpty(trimmed) &&
                        !sanitized.LayerPrefixes.Exists(x => string.Equals(x, trimmed, StringComparison.OrdinalIgnoreCase)))
                    {
                        sanitized.LayerPrefixes.Add(trimmed);
                    }
                }
            }

            _extractionFilter = sanitized;
            _logger.Info($"Extraction filter updated (prefixes=[{string.Join(", ", sanitized.LayerPrefixes)}], strict={sanitized.StrictLayerPrefixFilter}, writeUuids={sanitized.WriteMissingUuidsToDictionary}).");
            var plan = TriggerFullSync("FILTER_CHANGED");
            OnSyncEvent?.Invoke("plan:updated", plan);
            return plan;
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

        private void ClearDirtyQueues()
        {
            lock (_dirtyLock)
            {
                _dirtyObjectIds.Clear();
                _erasedHandles.Clear();
            }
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
            ClearDirtyQueues();
            _attachedDocId = docId;
            _attachedDatabase = doc.Database;
            _attachedDocument = doc;

            doc.Database.ObjectModified += OnDatabaseChanged;
            doc.Database.ObjectAppended += OnDatabaseChanged;
            doc.Database.ObjectErased += OnDatabaseErased;
            doc.CommandEnded += OnCommandFinished;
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
            ClearDirtyQueues();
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
            if (e.DBObject.Database != _attachedDatabase || e.DBObject.ObjectId.IsNull) return;
            lock (_dirtyLock)
            {
                _dirtyObjectIds.Add(e.DBObject.ObjectId);
            }
            ScheduleIncrementalSync();
        }

        private void OnDatabaseErased(object sender, ObjectErasedEventArgs e)
        {
            if (!BridgeActive || _isSyncing || _suppressWatcherDepth > 0) return;
            if (!IsRelevantCadEntity(e.DBObject)) return;
            lock (_dirtyLock)
            {
                string handle = e.DBObject.Handle.ToString();
                if (e.Erased)
                {
                    _erasedHandles.Add(handle);
                    _dirtyObjectIds.Remove(e.DBObject.ObjectId);
                }
                else
                {
                    _erasedHandles.Remove(handle);
                    if (!e.DBObject.ObjectId.IsNull)
                    {
                        _dirtyObjectIds.Add(e.DBObject.ObjectId);
                    }
                }
            }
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
                bool needsWrite = _extractionFilter.WriteMissingUuidsToDictionary;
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

                    var (delta, fullFallback) = TriggerIncrementalSync("AUTOCAD_EVENT");
                    if (fullFallback != null)
                    {
                        OnSyncEvent?.Invoke("plan:updated", fullFallback);
                    }
                    else if (delta != null)
                    {
                        OnSyncEvent?.Invoke("plan:delta", delta);
                    }
                    return true;
                }, timeoutMs: 15000, requireWriteLock: needsWrite);
            }, null, 1200, Timeout.Infinite);
        }

        public PlanDocumentDto ExtractCurrentPlan()
        {
            var doc = _docManager.ActiveDocument
                ?? throw new InvalidOperationException("No active AutoCAD document.");
            string docId = GetDocId(doc);
            int rev = _docRevisions.TryGetValue(docId, out var r) ? r : 1;
            var extracted = _extractor.ExtractFromDatabase(doc.Database, doc.Name, rev, _extractionFilter);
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

            ClearDirtyQueues();
            _isSyncing = true;
            try
            {
                var doc = _docManager.ActiveDocument
                    ?? throw new InvalidOperationException("No active AutoCAD document.");
                string docId = GetDocId(doc);
                int nextRev = (_docRevisions.TryGetValue(docId, out var r) ? r : 0) + 1;
                _docRevisions[docId] = nextRev;
                var plan = _extractor.ExtractFromDatabase(doc.Database, doc.Name, nextRev, _extractionFilter);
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

        public (PlanDeltaDto? Delta, PlanDocumentDto? FullFallback) TriggerIncrementalSync(string reason)
        {
            List<ObjectId> dirtyIds;
            List<string> erasedHandles;
            lock (_dirtyLock)
            {
                if (_dirtyObjectIds.Count == 0 && _erasedHandles.Count == 0)
                    return (null, null);

                dirtyIds = new List<ObjectId>(_dirtyObjectIds);
                erasedHandles = new List<string>(_erasedHandles);
                _dirtyObjectIds.Clear();
                _erasedHandles.Clear();
            }

            var doc = _docManager.ActiveDocument;
            if (doc == null) return (null, null);

            string docId = GetDocId(doc);
            if (!_planCache.TryGetValue(docId, out var cached) || (dirtyIds.Count + erasedHandles.Count) > 50)
            {
                var full = TriggerFullSync(reason);
                return (null, full);
            }

            bool needsFullFallback = false;
            _isSyncing = true;
            try
            {
                var delta = new PlanDeltaDto
                {
                    DocumentId = cached.Document.Id,
                    DocumentName = cached.Document.Name,
                    Reason = reason,
                    Timestamp = DateTime.UtcNow.ToString("O")
                };

                var removedZoneUuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var removedHandles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var removedBgHandles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var addedZonesByUuid = new Dictionary<string, ZoneDto>(StringComparer.OrdinalIgnoreCase);
                var updatedZonesByUuid = new Dictionary<string, ZoneDto>(StringComparer.OrdinalIgnoreCase);
                var updatedBgByHandle = new Dictionary<string, List<BackgroundEntityDto>>(StringComparer.OrdinalIgnoreCase);

                foreach (var handle in erasedHandles)
                {
                    var removedZ = cached.Zones.FindAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                    if (removedZ.Count > 0)
                    {
                        cached.Zones.RemoveAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                        removedHandles.Add(handle);
                        foreach (var rz in removedZ) removedZoneUuids.Add(rz.Uuid);
                    }

                    int bgRemoved = cached.BackgroundEntities.RemoveAll(b => string.Equals(b.Handle, handle, StringComparison.OrdinalIgnoreCase));
                    if (bgRemoved > 0)
                    {
                        removedBgHandles.Add(handle);
                    }
                }

                var filter = GetExtractionFilter();
                var diags = new List<DiagnosticDto>();

                using (var tr = doc.Database.TransactionManager.StartTransaction())
                {
                    foreach (var oid in dirtyIds)
                    {
                        if (oid.IsNull || oid.IsErased) continue;
                        Entity? ent;
                        try
                        {
                            ent = tr.GetObject(oid, OpenMode.ForRead) as Entity;
                        }
                        catch
                        {
                            continue;
                        }
                        if (ent == null || ent.IsErased) continue;

                        string handle = ent.Handle.ToString();
                        var existingLayer = cached.Layers.Find(l => string.Equals(l.Name, ent.Layer, StringComparison.OrdinalIgnoreCase));
                        bool layerSkipped = existingLayer != null &&
                            ((!filter.IncludeHiddenLayers && !existingLayer.Visible) ||
                             (!filter.IncludeFrozenLayers && existingLayer.Frozen) ||
                             (!filter.IncludeLockedLayers && existingLayer.Locked));

                        if (layerSkipped)
                        {
                            var hiddenOldZones = cached.Zones.FindAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                            if (hiddenOldZones.Count > 0)
                            {
                                cached.Zones.RemoveAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                                removedHandles.Add(handle);
                                foreach (var z in hiddenOldZones) removedZoneUuids.Add(z.Uuid);
                            }
                            if (cached.BackgroundEntities.RemoveAll(b => string.Equals(b.Handle, handle, StringComparison.OrdinalIgnoreCase)) > 0)
                            {
                                removedBgHandles.Add(handle);
                            }
                            continue;
                        }

                        var outcome = _extractor.ExtractSingleEntity(tr, ent, cached, filter, diags);
                        var oldZonesForHandle = cached.Zones.FindAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));

                        if (outcome.Zone != null)
                        {
                            int idx = cached.Zones.FindIndex(z =>
                                string.Equals(z.Uuid, outcome.Zone.Uuid, StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                            if (idx >= 0)
                            {
                                var prev = cached.Zones[idx];
                                outcome.Zone.Revision = Math.Max(outcome.Zone.Revision, prev.Revision + 1);
                                outcome.Zone.Metadata.Revision = outcome.Zone.Revision;
                                cached.Zones[idx] = outcome.Zone;
                                removedZoneUuids.Remove(outcome.Zone.Uuid);
                                if (!string.Equals(prev.Uuid, outcome.Zone.Uuid, StringComparison.OrdinalIgnoreCase))
                                {
                                    removedZoneUuids.Add(prev.Uuid);
                                }
                                updatedZonesByUuid[outcome.Zone.Uuid] = outcome.Zone;
                            }
                            else
                            {
                                cached.Zones.Add(outcome.Zone);
                                removedZoneUuids.Remove(outcome.Zone.Uuid);
                                addedZonesByUuid[outcome.Zone.Uuid] = outcome.Zone;
                            }
                        }
                        else if (oldZonesForHandle.Count > 0)
                        {
                            cached.Zones.RemoveAll(z => string.Equals(z.Handle, handle, StringComparison.OrdinalIgnoreCase));
                            removedHandles.Add(handle);
                            foreach (var oz in oldZonesForHandle)
                            {
                                addedZonesByUuid.Remove(oz.Uuid);
                                updatedZonesByUuid.Remove(oz.Uuid);
                                removedZoneUuids.Add(oz.Uuid);
                            }
                        }

                        int prevBgRemoved = cached.BackgroundEntities.RemoveAll(b => string.Equals(b.Handle, handle, StringComparison.OrdinalIgnoreCase));
                        if (outcome.BackgroundEntities.Count > 0)
                        {
                            cached.BackgroundEntities.AddRange(outcome.BackgroundEntities);
                            updatedBgByHandle[handle] = outcome.BackgroundEntities;
                            removedBgHandles.Add(handle);
                        }
                        else if (prevBgRemoved > 0)
                        {
                            removedBgHandles.Add(handle);
                        }
                    }

                    if (filter.WriteMissingUuidsToDictionary)
                    {
                        tr.Commit();
                    }
                }

                delta.AddedZones.AddRange(addedZonesByUuid.Values);
                delta.UpdatedZones.AddRange(updatedZonesByUuid.Values);
                delta.RemovedZoneUuids.AddRange(removedZoneUuids);
                delta.RemovedHandles.AddRange(removedHandles);
                delta.RemovedBackgroundHandles.AddRange(removedBgHandles);
                foreach (var list in updatedBgByHandle.Values)
                {
                    delta.UpdatedBackgroundEntities.AddRange(list);
                }

                bool hasChanges =
                    delta.AddedZones.Count > 0 ||
                    delta.UpdatedZones.Count > 0 ||
                    delta.RemovedZoneUuids.Count > 0 ||
                    delta.UpdatedBackgroundEntities.Count > 0 ||
                    delta.RemovedBackgroundHandles.Count > 0;

                if (!hasChanges)
                {
                    return (null, null);
                }

                int nextRev = (_docRevisions.TryGetValue(docId, out var r) ? r : cached.Document.Revision) + 1;
                _docRevisions[docId] = nextRev;
                cached.Document.Revision = nextRev;
                cached.Document.ExtractedAt = delta.Timestamp;
                delta.DocumentRevision = nextRev;
                delta.TotalZones = cached.Zones.Count;
                _lastSyncedAt = DateTime.UtcNow;

                _logger.Info($"Incremental delta sync ({reason}) -> Rev {nextRev}: +{delta.AddedZones.Count} ~{delta.UpdatedZones.Count} -{delta.RemovedZoneUuids.Count} zones.");
                return (delta, null);
            }
            catch (Exception ex)
            {
                _logger.Warn($"Incremental sync fallback to full sync: {ex.Message}");
                needsFullFallback = true;
            }
            finally
            {
                _isSyncing = false;
            }

            if (needsFullFallback)
            {
                var full = TriggerFullSync(reason);
                return (null, full);
            }
            return (null, null);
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
