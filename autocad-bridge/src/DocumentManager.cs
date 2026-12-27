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
        private sealed class QueuedWorkItem
        {
            private readonly Action<Document?> _execute;
            private readonly Func<bool> _isCancelled;

            public bool IsCancelled => _isCancelled();

            public QueuedWorkItem(Action<Document?> execute, Func<bool> isCancelled)
            {
                _execute = execute;
                _isCancelled = isCancelled;
            }

            public void Run(Document? doc) => _execute(doc);
        }

        private readonly DiagnosticLogger _logger;
        private readonly ConcurrentQueue<QueuedWorkItem> _idleQueue = new();
        private bool _idleHooked;
        private bool _inIdleCallback;
        private int _mainThreadId;
        private readonly object _idleLock = new();

        public BridgeDocumentManager(DiagnosticLogger logger)
        {
            _logger = logger;
            CaptureMainThreadContext();
        }

        /// <summary>
        /// Captures the AutoCAD main UI thread ID and hooks Application.Idle safely
        /// on the main thread (never from a background ThreadPool thread).
        /// </summary>
        public void CaptureMainThreadContext()
        {
            _mainThreadId = Thread.CurrentThread.ManagedThreadId;
            EnsureIdleHooked();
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
                try
                {
                    Application.Idle += OnApplicationIdle;
                    _idleHooked = true;
                }
                catch (Exception ex)
                {
                    _logger.Warn($"Unable to hook Application.Idle: {ex.Message}");
                }
            }
        }

        private void OnApplicationIdle(object? sender, EventArgs e)
        {
            // Lock-free fast path: zero AutoCAD API calls when queue is empty (no cursor flicker)
            if (_inIdleCallback || _idleQueue.IsEmpty) return;

            _inIdleCallback = true;
            try
            {
                var doc = ActiveDocument;
                if (doc != null)
                {
                    try
                    {
                        // Never interrupt active commands or locked documents (prevents *Annuler* loops)
                        if (!string.IsNullOrEmpty(doc.CommandInProgress))
                            return;
                        if (doc.LockMode() != DocumentLockMode.NotLocked)
                            return;
                    }
                    catch
                    {
                        return;
                    }
                }
                // doc == null (AutoCAD open with no DWG): still drain the queue so
                // document-less work can run — e.g. POST /api/v1/document/open and
                // the SideDatabase DXF export. Work that needs the active document
                // receives null and fails with its own explicit error.

                // Drain expired items without touching document locks; run at most one live item per tick
                while (_idleQueue.TryDequeue(out var item))
                {
                    if (item.IsCancelled) continue;
                    item.Run(doc);
                    break;
                }
            }
            finally
            {
                _inIdleCallback = false;
            }
        }

        /// <summary>
        /// Safely marshals AutoCAD database/editor operations strictly onto AutoCAD's Application.Idle loop
        /// WITHOUT calling ExecuteInCommandContextAsync or DispatcherSynchronizationContext.Post
        /// (both of which can trigger *Annuler* loops and cursor flickering).
        /// </summary>
        public async Task<T> RunInAcadContextAsync<T>(
            Func<Document, T> work,
            int timeoutMs = 15000,
            bool requireWriteLock = false)
        {
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            int cancelled = 0;

            void ExecuteWork(Document? doc)
            {
                if (Volatile.Read(ref cancelled) != 0) return;
                try
                {
                    // No document lock when AutoCAD has no DWG open (doc == null):
                    // the work itself decides whether that is acceptable.
                    IDisposable? docLock = doc == null
                        ? null
                        : requireWriteLock
                            ? doc.LockDocument()
                            : doc.LockDocument(DocumentLockMode.Read, "", "", false);
                    using (docLock)
                    {
                        var result = work(doc!);
                        tcs.TrySetResult(result);
                    }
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

            // If already executing on AutoCAD's main thread outside a command, run directly
            if (_mainThreadId != 0 && Thread.CurrentThread.ManagedThreadId == _mainThreadId)
            {
                var doc = ActiveDocument;
                if (doc != null)
                {
                    try
                    {
                        if (string.IsNullOrEmpty(doc.CommandInProgress) &&
                            doc.LockMode() == DocumentLockMode.NotLocked)
                        {
                            ExecuteWork(doc);
                            return await tcs.Task.ConfigureAwait(false);
                        }
                    }
                    catch
                    {
                        // fall through to idle queue
                    }
                }
            }

            _idleQueue.Enqueue(new QueuedWorkItem(ExecuteWork, () => Volatile.Read(ref cancelled) != 0));

            var completed = await Task.WhenAny(tcs.Task, Task.Delay(timeoutMs)).ConfigureAwait(false);
            if (completed != tcs.Task)
            {
                Interlocked.Exchange(ref cancelled, 1);
                throw new TimeoutException($"AutoCAD main thread did not respond within {timeoutMs / 1000}s (check for open AutoCAD modal dialogs or active commands).");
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
            while (_idleQueue.TryDequeue(out _)) { }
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
