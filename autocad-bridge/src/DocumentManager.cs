using System;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public class BridgeDocumentManager : IDisposable
    {
        private static readonly MethodInfo? ExecInCmdCtxMethod =
            typeof(DocumentCollection).GetMethod(
                "ExecuteInCommandContextAsync",
                new[] { typeof(Func<object?, Task>), typeof(object) });

        private readonly DiagnosticLogger _logger;
        private readonly SynchronizationContext? _uiSyncContext;

        public BridgeDocumentManager(DiagnosticLogger logger)
        {
            _logger = logger;
            _uiSyncContext = SynchronizationContext.Current;
        }

        public Document? ActiveDocument => Application.DocumentManager.MdiActiveDocument;

        /// <summary>
        /// Marshals database operations onto the AutoCAD main command context safely.
        /// Uses ExecuteInCommandContextAsync on AutoCAD 2016-2027 and SynchronizationContext on AutoCAD 2015.
        /// </summary>
        public async Task<T> RunInAcadContextAsync<T>(Func<Document, T> work)
        {
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);

            void ExecuteWork()
            {
                try
                {
                    var doc = Application.DocumentManager.MdiActiveDocument
                        ?? throw new InvalidOperationException("No active AutoCAD document.");
                    using var docLock = doc.LockDocument();
                    var result = work(doc);
                    tcs.TrySetResult(result);
                }
                catch (Exception ex)
                {
                    _logger.Error($"AutoCAD context execution error: {ex.Message}");
                    tcs.TrySetException(ex);
                }
            }

            if (ExecInCmdCtxMethod != null)
            {
                Func<object?, Task> callback = _ =>
                {
                    ExecuteWork();
                    return Task.CompletedTask;
                };
                var taskObj = ExecInCmdCtxMethod.Invoke(Application.DocumentManager, new object?[] { callback, null });
                if (taskObj is Task acadTask)
                {
                    await acadTask;
                }
            }
            else if (_uiSyncContext != null)
            {
                _uiSyncContext.Post(_ => ExecuteWork(), null);
            }
            else
            {
                ExecuteWork();
            }

            return await tcs.Task;
        }

        public bool SelectEntityByUuidOrHandle(string uuidOrHandle)
        {
            var doc = ActiveDocument;
            if (doc == null) return false;
            var oid = ResolveObjectId(doc.Database, uuidOrHandle);
            if (oid.IsNull) return false;

            doc.Editor.SetImpliedSelection(new[] { oid });
            return true;
        }

        public bool ZoomToZone(string uuidOrHandle)
        {
            var doc = ActiveDocument;
            if (doc == null) return false;
            var oid = ResolveObjectId(doc.Database, uuidOrHandle);
            if (oid.IsNull) return false;

            using var tr = doc.Database.TransactionManager.StartTransaction();
            var ent = tr.GetObject(oid, OpenMode.ForRead) as Entity;
            if (ent == null) return false;

            var ext = ent.GeometricExtents;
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

        public static ObjectId ResolveObjectId(Database db, string uuidOrHandle)
        {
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
                var ent = tr.GetObject(id, OpenMode.ForRead) as Entity;
                if (ent == null) continue;
                var (uuid, _, _) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, false);
                if (string.Equals(uuid, uuidOrHandle, StringComparison.OrdinalIgnoreCase))
                    return id;
            }
            return ObjectId.Null;
        }

        public void Dispose() { }
    }
}
