using System;
using System.Collections.Concurrent;
using System.Threading;
using System.Threading.Tasks;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public class BridgeDocumentManager : IDisposable
    {
        private readonly DiagnosticLogger _logger;
        private SynchronizationContext? _uiSyncContext;
        private readonly ConcurrentQueue<Action> _idleQueue = new();
        private bool _idleHooked;
        private readonly object _idleLock = new();

        public BridgeDocumentManager(DiagnosticLogger logger)
        {
            _logger = logger;
            CaptureMainThreadContext();
        }

        /// <summary>
        /// Captures the AutoCAD main UI SynchronizationContext when running on the UI thread.
        /// Call from Initialize(), OnFirstIdle(), and commands.
        /// </summary>
        public void CaptureMainThreadContext()
        {
            if (SynchronizationContext.Current != null)
            {
                _uiSyncContext = SynchronizationContext.Current;
            }
        }

        public Document? ActiveDocument
        {
            get
            {
                try
                {
                    return Application.DocumentManager.MdiActiveDocument;
                }
                catch
                {
                    return null;
                }
            }
        }

        private void EnsureIdleHooked()
        {
            lock (_idleLock)
            {
                if (_idleHooked) return;
                Application.Idle += OnApplicationIdle;
                _idleHooked = true;
            }
        }

        private void OnApplicationIdle(object? sender, EventArgs e)
        {
            // Drain one queued task per idle tick while no command is active
            var doc = ActiveDocument;
            if (doc != null)
            {
                try
                {
                    if (!string.IsNullOrEmpty(doc.CommandInProgress))
                        return;
                }
                catch
                {
                    // continue safely if CommandInProgress is unavailable
                }
            }

            if (_idleQueue.TryDequeue(out var action))
            {
                action();
            }
        }

        /// <summary>
        /// Safely marshals AutoCAD database/editor operations onto the AutoCAD main UI thread
        /// WITHOUT calling ExecuteInCommandContextAsync (which can trigger *Annuler* loops).
        /// </summary>
        public async Task<T> RunInAcadContextAsync<T>(Func<Document, T> work, int timeoutMs = 15000)
        {
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);

            void ExecuteWork()
            {
                try
                {
                    var doc = ActiveDocument
                        ?? throw new InvalidOperationException("No active AutoCAD document.");
                    using var docLock = doc.LockDocument();
                    var result = work(doc);
                    tcs.TrySetResult(result);
                }
                catch (Autodesk.AutoCAD.Runtime.Exception acadEx)
                {
                    _logger.Error($"AutoCAD API error ({acadEx.ErrorStatus}): {acadEx.Message}");
                    tcs.TrySetException(acadEx);
                }
                catch (Exception ex)
                {
                    _logger.Error($"AutoCAD context execution error: {ex.Message}");
                    tcs.TrySetException(ex);
                }
            }

            // Already on AutoCAD UI thread
            if (_uiSyncContext != null && SynchronizationContext.Current == _uiSyncContext)
            {
                ExecuteWork();
            }
            else if (_uiSyncContext != null)
            {
                _uiSyncContext.Post(_ => ExecuteWork(), null);
            }
            else
            {
                EnsureIdleHooked();
                _idleQueue.Enqueue(ExecuteWork);
            }

            var completed = await Task.WhenAny(tcs.Task, Task.Delay(timeoutMs)).ConfigureAwait(false);
            if (completed != tcs.Task)
            {
                throw new TimeoutException($"AutoCAD main thread did not respond within {timeoutMs / 1000}s (check for open AutoCAD modal dialogs).");
            }

            return await tcs.Task.ConfigureAwait(false);
        }

        public bool SelectEntityByUuidOrHandle(string uuidOrHandle)
        {
            var doc = ActiveDocument;
            if (doc == null || doc.Editor == null) return false;
            var oid = ResolveObjectId(doc.Database, uuidOrHandle);
            if (oid.IsNull || oid.IsErased) return false;

            try
            {
                doc.Editor.SetImpliedSelection(new[] { oid });
                return true;
            }
            catch (Autodesk.AutoCAD.Runtime.Exception ex)
            {
                _logger.Warn($"SELECTZONE failed ({ex.ErrorStatus}): {ex.Message}");
                return false;
            }
        }

        public bool ZoomToZone(string uuidOrHandle)
        {
            var doc = ActiveDocument;
            if (doc == null || doc.Editor == null) return false;
            var oid = ResolveObjectId(doc.Database, uuidOrHandle);
            if (oid.IsNull || oid.IsErased) return false;

            using var tr = doc.Database.TransactionManager.StartTransaction();
            var ent = tr.GetObject(oid, OpenMode.ForRead) as Entity;
            if (ent == null || ent.IsErased) return false;

            Extents3d ext;
            try
            {
                ext = ent.GeometricExtents;
            }
            catch (Autodesk.AutoCAD.Runtime.Exception ex)
            {
                _logger.Warn($"GeometricExtents unavailable for {ent.Handle} ({ex.ErrorStatus}).");
                return false;
            }

            try
            {
                using var view = doc.Editor.GetCurrentView();
                double w = Math.Max(5.0, (ext.MaxPoint.X - ext.MinPoint.X) * 1.4);
                double h = Math.Max(5.0, (ext.MaxPoint.Y - ext.MinPoint.Y) * 1.4);
                view.CenterPoint = new Point2d(
                    (ext.MinPoint.X + ext.MaxPoint.X) * 0.5,
                    (ext.MinPoint.Y + ext.MaxPoint.Y) * 0.5);
                view.Width = w;
                view.Height = h;
                doc.Editor.SetCurrentView(view);
                doc.Editor.SetImpliedSelection(new[] { oid });
                tr.Commit();
                return true;
            }
            catch (Autodesk.AutoCAD.Runtime.Exception ex)
            {
                _logger.Warn($"SHOWZONE view update failed ({ex.ErrorStatus}): {ex.Message}");
                return false;
            }
        }

        public static ObjectId ResolveObjectId(Database db, string uuidOrHandle)
        {
            if (string.IsNullOrWhiteSpace(uuidOrHandle)) return ObjectId.Null;

            if (long.TryParse(uuidOrHandle, System.Globalization.NumberStyles.HexNumber, null, out long handleVal))
            {
                var handle = new Handle(handleVal);
                if (db.TryGetObjectId(handle, out ObjectId oid) && !oid.IsErased)
                    return oid;
            }

            using var tr = db.TransactionManager.StartTransaction();
            var bt = (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead);
            var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForRead);
            foreach (ObjectId id in ms)
            {
                if (id.IsErased) continue;
                try
                {
                    var ent = tr.GetObject(id, OpenMode.ForRead) as Entity;
                    if (ent == null || ent.IsErased) continue;
                    var (uuid, _, _) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, false);
                    if (string.Equals(uuid, uuidOrHandle, StringComparison.OrdinalIgnoreCase))
                        return id;
                }
                catch
                {
                    // skip non-applicable entities during scan
                }
            }
            return ObjectId.Null;
        }

        public void Dispose()
        {
            lock (_idleLock)
            {
                if (_idleHooked)
                {
                    try { Application.Idle -= OnApplicationIdle; } catch { }
                    _idleHooked = false;
                }
            }
        }
    }
}
