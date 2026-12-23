using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public class IrExportDocument
    {
        public string SchemaVersion { get; set; } = "1.0";
        public string ProjectId { get; set; } = "AUTOCAD-SELECTION";
        public string ProjectName { get; set; } = "";
        public IrDocumentHeader Document { get; set; } = new();
        public IrCoordinateFrame CoordinateFrame { get; set; } = new();
        public IrBoundingBox3D? BoundingBox { get; set; }
        public ViewBoxDto? ViewBox { get; set; }
        public List<IrEntityRecord> Entities { get; set; } = new();
        public List<DiagnosticDto> Diagnostics { get; set; } = new();
    }

    public class IrDocumentHeader
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Units { get; set; } = "Meters";
        public int InsunitsCode { get; set; }
        public double UnitToMetersFactor { get; set; } = 1.0;
        public double UnitToMillimetersFactor { get; set; } = 1000.0;
        public bool IsUnitlessFallback { get; set; }
        public int Revision { get; set; } = 1;
        public string ExtractedAt { get; set; } = DateTime.UtcNow.ToString("O");
    }

    public class IrPoint3D
    {
        public double X { get; set; }
        public double Y { get; set; }
        public double Z { get; set; }
    }

    public class IrBoundingBox3D
    {
        public double MinX { get; set; }
        public double MinY { get; set; }
        public double MinZ { get; set; }
        public double MaxX { get; set; }
        public double MaxY { get; set; }
        public double MaxZ { get; set; }
    }

    public class IrCoordinateFrame
    {
        public string TargetSystem { get; set; } = "WCS";
        public bool SourceEntityFramesNormalized { get; set; } = true;
        public bool YAxisSvgInverted { get; set; } = true;
        public IrPoint3D UcsOrigin { get; set; } = new();
        public IrPoint3D UcsXAxis { get; set; } = new() { X = 1 };
        public IrPoint3D UcsYAxis { get; set; } = new() { Y = 1 };
        public IrPoint3D UcsZAxis { get; set; } = new() { Z = 1 };
    }

    public class IrEntityRecord
    {
        public string Uuid { get; set; } = "";
        public string Handle { get; set; } = "";
        public string EntityType { get; set; } = "";
        public string Layer { get; set; } = "";
        public int AciColor { get; set; }
        public string TrueColorHex { get; set; } = "#64748B";
        public string SourceCoordinateSystem { get; set; } = "WCS";
        public IrPoint3D Normal { get; set; } = new() { Z = 1 };
        public double Elevation { get; set; }
        public bool IsClosed { get; set; }
        public double NativeLength { get; set; }
        public double LengthMeters { get; set; }
        public double NativeArea { get; set; }
        public double AreaSquareMeters { get; set; }
        public IrBoundingBox3D BoundingBox { get; set; } = new();
        public object Geometry { get; set; } = new();
        public SvgPathDto SvgPath { get; set; } = new();
        public IrEntityMetadata Metadata { get; set; } = new();
    }

    public class IrEntityMetadata
    {
        public string Uuid { get; set; } = "";
        public string IdentificationSource { get; set; } = "EXTENSION_DICTIONARY_UUID";
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
        public string Lot { get; set; } = "";
        public string Status { get; set; } = "NOT_STARTED";
        public double Progress { get; set; }
    }

    /// <summary>
    /// Extracts user-selected AutoCAD entities (Lines, Arcs, Polylines, Circles, Text)
    /// into the formal JSON Intermediate Representation with full IEEE-754 double precision,
    /// explicit WCS/UCS/OCS coordinate normalization, and explicit INSUNITS conversion.
    /// </summary>
    public static class SelectionExporter
    {
        private static string Fmt(double v) => v.ToString("R", CultureInfo.InvariantCulture);

        public static string? ExportSelectedEntities(Document doc, bool writeMissingUuids = true)
        {
            var ed = doc.Editor;
            var db = doc.Database;

            // Filter selection to supported CAD geometric and annotation entities
            var filterValues = new[]
            {
                new TypedValue((int)DxfCode.Operator, "<OR"),
                new TypedValue((int)DxfCode.Start, "LINE"),
                new TypedValue((int)DxfCode.Start, "ARC"),
                new TypedValue((int)DxfCode.Start, "LWPOLYLINE"),
                new TypedValue((int)DxfCode.Start, "POLYLINE"),
                new TypedValue((int)DxfCode.Start, "CIRCLE"),
                new TypedValue((int)DxfCode.Start, "ELLIPSE"),
                new TypedValue((int)DxfCode.Start, "SPLINE"),
                new TypedValue((int)DxfCode.Start, "HATCH"),
                new TypedValue((int)DxfCode.Start, "REGION"),
                new TypedValue((int)DxfCode.Start, "INSERT"),
                new TypedValue((int)DxfCode.Start, "TEXT"),
                new TypedValue((int)DxfCode.Start, "MTEXT"),
                new TypedValue((int)DxfCode.Operator, "OR>")
            };

            var selOpts = new PromptSelectionOptions
            {
                MessageForAdding = "\nSelect AutoCAD entities (Lines, Arcs, Polylines, Circles, Ellipses, Splines, Hatches, Regions, Blocks, Text) to export to IR JSON: "
            };

            var selResult = ed.GetSelection(selOpts, new SelectionFilter(filterValues));
            if (selResult.Status != PromptStatus.OK)
            {
                ed.WriteMessage("\n[KJL] Selection canceled or empty.");
                return null;
            }

            // Explicit drawing unit resolution (never assume 1 drawing unit == 1 meter)
            var (unitName, _, toMeters) = GeometryEngine.ResolveUnits(db);
            bool isUnitless = db.Insunits == UnitsValue.Undefined || (int)db.Insunits == 0;
            double effectiveToMeters = toMeters;

            if (isUnitless)
            {
                var unitKw = new PromptKeywordOptions("\nDrawing is Unitless ($INSUNITS=0). Specify source unit [Millimeters/Centimeters/Meters/Feet] <Meters>: ");
                unitKw.Keywords.Add("Millimeters");
                unitKw.Keywords.Add("Centimeters");
                unitKw.Keywords.Add("Meters");
                unitKw.Keywords.Add("Feet");
                unitKw.Keywords.Default = "Meters";
                var kwRes = ed.GetKeywords(unitKw);
                if (kwRes.Status == PromptStatus.OK)
                {
                    unitName = kwRes.StringResult;
                    effectiveToMeters = kwRes.StringResult switch
                    {
                        "Millimeters" => 0.001,
                        "Centimeters" => 0.01,
                        "Feet" => 0.3048,
                        _ => 1.0
                    };
                }
            }

            // Capture active UCS frame explicitly
            CoordinateSystem3d ucs = ed.CurrentUserCoordinateSystem.CoordinateSystem3d;

            var exportDoc = new IrExportDocument
            {
                ProjectId = "AUTOCAD-SELECTION",
                ProjectName = Path.GetFileNameWithoutExtension(doc.Name),
                Document = new IrDocumentHeader
                {
                    Id = db.FingerprintGuid,
                    Name = Path.GetFileName(doc.Name),
                    Units = unitName,
                    InsunitsCode = (int)db.Insunits,
                    UnitToMetersFactor = effectiveToMeters,
                    UnitToMillimetersFactor = effectiveToMeters * 1000.0,
                    IsUnitlessFallback = isUnitless,
                    Revision = 1,
                    ExtractedAt = DateTime.UtcNow.ToString("O")
                },
                CoordinateFrame = new IrCoordinateFrame
                {
                    TargetSystem = "WCS",
                    SourceEntityFramesNormalized = true,
                    YAxisSvgInverted = true,
                    UcsOrigin = ToIrPoint(ucs.Origin),
                    UcsXAxis = ToIrPoint(ucs.Xaxis),
                    UcsYAxis = ToIrPoint(ucs.Yaxis),
                    UcsZAxis = ToIrPoint(ucs.Zaxis)
                }
            };

            if (isUnitless)
            {
                exportDoc.Diagnostics.Add(new DiagnosticDto
                {
                    Severity = "warning",
                    Code = "UNITLESS_EXPLICIT_FALLBACK",
                    Message = $"Drawing $INSUNITS was Unitless; applied explicit operator unit mapping '{unitName}' (factor {effectiveToMeters} m/unit)."
                });
            }

            double gMinX = double.PositiveInfinity, gMinY = double.PositiveInfinity, gMinZ = double.PositiveInfinity;
            double gMaxX = double.NegativeInfinity, gMaxY = double.NegativeInfinity, gMaxZ = double.NegativeInfinity;

            using var docLock = doc.LockDocument();
            using var tr = db.TransactionManager.StartTransaction();

            foreach (SelectedObject selObj in selResult.Value)
            {
                if (selObj == null) continue;
                var ent = tr.GetObject(selObj.ObjectId, OpenMode.ForRead) as Entity;
                if (ent == null || ent.IsErased) continue;

                var record = ExtractSelectedEntity(tr, ent, effectiveToMeters, writeMissingUuids, exportDoc.Diagnostics);
                if (record == null) continue;

                exportDoc.Entities.Add(record);
                gMinX = Math.Min(gMinX, record.BoundingBox.MinX);
                gMinY = Math.Min(gMinY, record.BoundingBox.MinY);
                gMinZ = Math.Min(gMinZ, record.BoundingBox.MinZ);
                gMaxX = Math.Max(gMaxX, record.BoundingBox.MaxX);
                gMaxY = Math.Max(gMaxY, record.BoundingBox.MaxY);
                gMaxZ = Math.Max(gMaxZ, record.BoundingBox.MaxZ);
            }

            tr.Commit();

            if (!double.IsInfinity(gMinX))
            {
                exportDoc.BoundingBox = new IrBoundingBox3D
                {
                    MinX = gMinX, MinY = gMinY, MinZ = gMinZ,
                    MaxX = gMaxX, MaxY = gMaxY, MaxZ = gMaxZ
                };
                double w = Math.Max(1.0, gMaxX - gMinX);
                double h = Math.Max(1.0, gMaxY - gMinY);
                exportDoc.ViewBox = new ViewBoxDto
                {
                    MinX = gMinX - w * 0.06,
                    MinY = -gMaxY - h * 0.06,
                    Width = w * 1.12,
                    Height = h * 1.12
                };
            }

            string outFileName = Path.GetFileNameWithoutExtension(doc.Name) + ".selection.ir.json";
            string? outDir = Path.GetDirectoryName(doc.Name);
            if (string.IsNullOrWhiteSpace(outDir) || !Directory.Exists(outDir))
            {
                outDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            }
            string outPath = Path.Combine(outDir, outFileName);

            var json = JsonSerializer.Serialize(exportDoc, new JsonSerializerOptions
            {
                WriteIndented = true,
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
                DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
            });
            File.WriteAllText(outPath, json, new System.Text.UTF8Encoding(false));

            ed.WriteMessage($"\n[KJL] Exported {exportDoc.Entities.Count} selected entities ({unitName}, WCS) to: {outPath}");
            return outPath;
        }

        private static IrEntityRecord? ExtractSelectedEntity(
            Transaction tr,
            Entity ent,
            double toMeters,
            bool writeMissingUuids,
            List<DiagnosticDto> diagnostics)
        {
            var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);
            var bbox = SafeBoundingBox3D(ent);
            string hex = "#64748B";
            try
            {
                var c = ent.Color.ColorValue;
                hex = $"#{c.R:X2}{c.G:X2}{c.B:X2}";
            }
            catch
            {
                // Keep default hex if entity color is unavailable (e.g. ByLayer/eNotApplicable)
            }

            var baseRecord = new IrEntityRecord
            {
                Uuid = uuid,
                Handle = ent.Handle.ToString(),
                Layer = ent.Layer,
                AciColor = ent.ColorIndex,
                TrueColorHex = hex,
                BoundingBox = bbox,
                Metadata = new IrEntityMetadata
                {
                    Uuid = uuid,
                    IdentificationSource = source,
                    Code = meta?.Code ?? $"E-{ent.Handle}",
                    Name = meta?.Name ?? $"{ent.GetType().Name} {ent.Handle}",
                    Lot = meta?.Lot ?? ent.Layer,
                    Status = meta?.Status ?? "NOT_STARTED",
                    Progress = meta?.Progress ?? 0
                }
            };

            // 1. Line (native WCS coordinates)
            if (ent is Line line)
            {
                baseRecord.EntityType = "Line";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = ToIrPoint(line.Normal);
                baseRecord.Elevation = line.StartPoint.Z;
                baseRecord.IsClosed = false;
                baseRecord.NativeLength = line.Length;
                baseRecord.LengthMeters = line.Length * toMeters;
                baseRecord.Geometry = new
                {
                    kind = "Line",
                    start = ToIrPoint(line.StartPoint),
                    end = ToIrPoint(line.EndPoint)
                };
                baseRecord.SvgPath = new SvgPathDto
                {
                    D = $"M {Fmt(line.StartPoint.X)} {Fmt(-line.StartPoint.Y)} L {Fmt(line.EndPoint.X)} {Fmt(-line.EndPoint.Y)}",
                    FillRule = "nonzero"
                };
                return baseRecord;
            }

            // 2. Arc (OCS center/angles normalized to WCS via PlaneToWorld)
            if (ent is Arc arc)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(arc.Normal);
                Point3d wcsCenter = arc.Center.TransformBy(ocsToWcs);
                double sweep = arc.TotalAngle;
                int largeArc = sweep > Math.PI ? 1 : 0;
                // In AutoCAD, Arc is always CCW in its OCS around +Normal; in SVG (Y-down), CCW -> sweep=0
                int sweepFlagSvg = arc.Normal.Z >= 0 ? 0 : 1;

                baseRecord.EntityType = "Arc";
                baseRecord.SourceCoordinateSystem = "OCS";
                baseRecord.Normal = ToIrPoint(arc.Normal);
                baseRecord.Elevation = arc.Center.Z;
                baseRecord.IsClosed = false;
                baseRecord.NativeLength = arc.Length;
                baseRecord.LengthMeters = arc.Length * toMeters;
                baseRecord.Geometry = new
                {
                    kind = "Arc",
                    center = ToIrPoint(wcsCenter),
                    radius = arc.Radius,
                    startAngleRad = arc.StartAngle,
                    endAngleRad = arc.EndAngle,
                    totalAngleRad = arc.TotalAngle,
                    startPoint = ToIrPoint(arc.StartPoint),
                    endPoint = ToIrPoint(arc.EndPoint)
                };
                baseRecord.SvgPath = new SvgPathDto
                {
                    D = $"M {Fmt(arc.StartPoint.X)} {Fmt(-arc.StartPoint.Y)} A {Fmt(arc.Radius)} {Fmt(arc.Radius)} 0 {largeArc} {sweepFlagSvg} {Fmt(arc.EndPoint.X)} {Fmt(-arc.EndPoint.Y)}",
                    FillRule = "nonzero"
                };
                return baseRecord;
            }

            // 3. Lightweight Polyline (OCS vertices transformed to WCS, preserving exact Bulge floats)
            if (ent is Polyline pline)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(pline.Normal);
                var vertices = new List<object>();
                var contourVertices = new List<CadVertexDto>();
                bool hasBulges = false;

                for (int i = 0; i < pline.NumberOfVertices; i++)
                {
                    Point3d wcsPt = pline.GetPoint3dAt(i).TransformBy(ocsToWcs);
                    double bulge = pline.GetBulgeAt(i);
                    if (Math.Abs(bulge) > 1e-12) hasBulges = true;

                    vertices.Add(new
                    {
                        x = wcsPt.X,
                        y = wcsPt.Y,
                        z = wcsPt.Z,
                        bulge,
                        startWidth = pline.GetStartWidthAt(i),
                        endWidth = pline.GetEndWidthAt(i)
                    });
                    contourVertices.Add(new CadVertexDto { X = wcsPt.X, Y = wcsPt.Y, Bulge = bulge });
                }

                baseRecord.EntityType = "Polyline";
                baseRecord.SourceCoordinateSystem = "OCS";
                baseRecord.Normal = ToIrPoint(pline.Normal);
                try { baseRecord.Elevation = pline.Elevation; } catch { baseRecord.Elevation = 0.0; }
                baseRecord.IsClosed = pline.Closed;
                try { baseRecord.NativeLength = pline.Length; } catch { baseRecord.NativeLength = 0.0; }
                baseRecord.LengthMeters = baseRecord.NativeLength * toMeters;
                double plineArea = 0.0;
                if (pline.Closed)
                {
                    try { plineArea = pline.Area; } catch { plineArea = GeometryEngine.ComputeContoursMetrics(new List<RawContourDto> { new() { Closed = true, Vertices = contourVertices } }).Area; }
                }
                baseRecord.NativeArea = plineArea;
                baseRecord.AreaSquareMeters = plineArea * toMeters * toMeters;
                baseRecord.Geometry = new
                {
                    kind = "Polyline",
                    closed = pline.Closed,
                    hasBulges,
                    vertices
                };
                baseRecord.SvgPath = SvgConverter.ConvertContours(new List<RawContourDto>
                {
                    new() { Closed = pline.Closed, IsHole = false, Vertices = contourVertices }
                });
                return baseRecord;
            }

            // 4. Legacy 2D / 3D Polylines
            if (ent is Polyline2d p2d)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(p2d.Normal);
                var vertices = new List<object>();
                var contourVertices = new List<CadVertexDto>();
                bool hasBulges = false;

                foreach (ObjectId vid in p2d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is Vertex2d v2d)
                    {
                        Point3d wcsPt = v2d.Position.TransformBy(ocsToWcs);
                        if (Math.Abs(v2d.Bulge) > 1e-12) hasBulges = true;
                        vertices.Add(new { x = wcsPt.X, y = wcsPt.Y, z = wcsPt.Z, bulge = v2d.Bulge });
                        contourVertices.Add(new CadVertexDto { X = wcsPt.X, Y = wcsPt.Y, Bulge = v2d.Bulge });
                    }
                }

                baseRecord.EntityType = "Polyline2d";
                baseRecord.SourceCoordinateSystem = "OCS";
                baseRecord.Normal = ToIrPoint(p2d.Normal);
                try { baseRecord.Elevation = p2d.Elevation; } catch { baseRecord.Elevation = 0.0; }
                baseRecord.IsClosed = p2d.Closed;
                try { baseRecord.NativeLength = p2d.Length; } catch { baseRecord.NativeLength = 0.0; }
                baseRecord.LengthMeters = baseRecord.NativeLength * toMeters;
                double p2dArea = 0.0;
                if (p2d.Closed)
                {
                    try { p2dArea = p2d.Area; } catch { p2dArea = GeometryEngine.ComputeContoursMetrics(new List<RawContourDto> { new() { Closed = true, Vertices = contourVertices } }).Area; }
                }
                baseRecord.NativeArea = p2dArea;
                baseRecord.AreaSquareMeters = p2dArea * toMeters * toMeters;
                baseRecord.Geometry = new { kind = "Polyline", closed = p2d.Closed, hasBulges, vertices };
                baseRecord.SvgPath = SvgConverter.ConvertContours(new List<RawContourDto>
                {
                    new() { Closed = p2d.Closed, IsHole = false, Vertices = contourVertices }
                });
                return baseRecord;
            }

            if (ent is Polyline3d p3d)
            {
                var vertices = new List<object>();
                var contourVertices = new List<CadVertexDto>();
                foreach (ObjectId vid in p3d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is PolylineVertex3d v3d)
                    {
                        vertices.Add(new { x = v3d.Position.X, y = v3d.Position.Y, z = v3d.Position.Z, bulge = 0.0 });
                        contourVertices.Add(new CadVertexDto { X = v3d.Position.X, Y = v3d.Position.Y, Bulge = 0.0 });
                    }
                }
                diagnostics.Add(new DiagnosticDto
                {
                    Severity = "info",
                    Code = "POLYLINE3D_WCS_PROJECTION",
                    Message = $"Polyline3d {ent.Handle} projected onto WCS XY plane for SVG rendering; full 3D Z preserved in IR.",
                    Handle = ent.Handle.ToString(),
                    Layer = ent.Layer
                });
                baseRecord.EntityType = "Polyline3d";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = new IrPoint3D { Z = 1 };
                baseRecord.IsClosed = p3d.Closed;
                try { baseRecord.NativeLength = p3d.Length; } catch { baseRecord.NativeLength = 0.0; }
                baseRecord.LengthMeters = baseRecord.NativeLength * toMeters;
                baseRecord.Geometry = new { kind = "Polyline", closed = p3d.Closed, hasBulges = false, vertices };
                baseRecord.SvgPath = SvgConverter.ConvertContours(new List<RawContourDto>
                {
                    new() { Closed = p3d.Closed, IsHole = false, Vertices = contourVertices }
                });
                return baseRecord;
            }

            // 5. Circle
            if (ent is Circle circle)
            {
                baseRecord.EntityType = "Circle";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = ToIrPoint(circle.Normal);
                baseRecord.Elevation = circle.Center.Z;
                baseRecord.IsClosed = true;
                baseRecord.NativeLength = 2.0 * Math.PI * circle.Radius;
                baseRecord.LengthMeters = baseRecord.NativeLength * toMeters;
                baseRecord.NativeArea = Math.PI * circle.Radius * circle.Radius;
                baseRecord.AreaSquareMeters = baseRecord.NativeArea * toMeters * toMeters;
                baseRecord.Geometry = new
                {
                    kind = "Circle",
                    center = ToIrPoint(circle.Center),
                    radius = circle.Radius
                };
                baseRecord.SvgPath = SvgConverter.ConvertCircle(circle.Center.X, circle.Center.Y, circle.Radius);
                return baseRecord;
            }

            // 6. DBText / MText
            if (ent is DBText dbText)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(dbText.Normal);
                Point3d pos = dbText.Position.TransformBy(ocsToWcs);
                Point3d align = dbText.AlignmentPoint.TransformBy(ocsToWcs);

                baseRecord.EntityType = "DBText";
                baseRecord.SourceCoordinateSystem = "OCS";
                baseRecord.Normal = ToIrPoint(dbText.Normal);
                baseRecord.Elevation = dbText.Position.Z;
                baseRecord.Geometry = new
                {
                    kind = "Text",
                    contents = dbText.TextString,
                    position = ToIrPoint(pos),
                    alignmentPoint = ToIrPoint(align),
                    height = dbText.Height,
                    rotationRad = dbText.Rotation
                };
                baseRecord.SvgPath = new SvgPathDto { D = "", FillRule = "nonzero" };
                return baseRecord;
            }

            if (ent is MText mText)
            {
                baseRecord.EntityType = "MText";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = ToIrPoint(mText.Normal);
                baseRecord.Elevation = mText.Location.Z;
                baseRecord.Geometry = new
                {
                    kind = "Text",
                    contents = mText.Text,
                    position = ToIrPoint(mText.Location),
                    alignmentPoint = ToIrPoint(mText.Location),
                    height = mText.TextHeight,
                    rotationRad = mText.Rotation
                };
                baseRecord.SvgPath = new SvgPathDto { D = "", FillRule = "nonzero" };
                return baseRecord;
            }

            if (ent is Ellipse ellipse && ellipse.MajorRadius > 1e-6 && ellipse.MinorRadius > 1e-6)
            {
                double rotRad = Math.Atan2(ellipse.MajorAxis.Y, ellipse.MajorAxis.X);
                var metrics = GeometryEngine.ComputeEllipseMetrics(
                    ellipse.Center.X, ellipse.Center.Y, ellipse.MajorRadius, ellipse.MinorRadius, rotRad);
                double area = 0.0;
                if (ellipse.Closed)
                {
                    try { area = ellipse.Area; } catch { area = metrics.Area; }
                }
                baseRecord.EntityType = "Ellipse";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = ToIrPoint(ellipse.Normal);
                baseRecord.Elevation = ellipse.Center.Z;
                baseRecord.IsClosed = ellipse.Closed;
                baseRecord.NativeLength = metrics.Perimeter;
                baseRecord.LengthMeters = metrics.Perimeter * toMeters;
                baseRecord.NativeArea = area;
                baseRecord.AreaSquareMeters = area * toMeters * toMeters;
                baseRecord.Geometry = new
                {
                    kind = "Ellipse",
                    center = ToIrPoint(ellipse.Center),
                    majorRadius = ellipse.MajorRadius,
                    minorRadius = ellipse.MinorRadius,
                    rotationRad = rotRad,
                    closed = ellipse.Closed
                };
                baseRecord.SvgPath = SvgConverter.ConvertEllipse(
                    ellipse.Center.X, ellipse.Center.Y, ellipse.MajorRadius, ellipse.MinorRadius, rotRad);
                return baseRecord;
            }

            if (ent is Hatch hatch)
            {
                var (contours, hatchDiags) = HatchProcessor.ExtractHatchContours(hatch);
                diagnostics.AddRange(hatchDiags);
                if (contours.Count == 0) return null;
                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double area;
                try { area = hatch.Area; } catch { area = metrics.Area; }
                baseRecord.EntityType = "Hatch";
                baseRecord.SourceCoordinateSystem = "OCS";
                baseRecord.Normal = ToIrPoint(hatch.Normal);
                try { baseRecord.Elevation = hatch.Elevation; } catch { baseRecord.Elevation = 0.0; }
                baseRecord.IsClosed = true;
                baseRecord.NativeLength = metrics.Perimeter;
                baseRecord.LengthMeters = metrics.Perimeter * toMeters;
                baseRecord.NativeArea = area;
                baseRecord.AreaSquareMeters = area * toMeters * toMeters;
                baseRecord.Geometry = new { kind = "Contours", contours };
                baseRecord.SvgPath = SvgConverter.ConvertContours(contours);
                return baseRecord;
            }

            if (ent is Spline spline)
            {
                var contourVertices = new List<CadVertexDto>();
                try
                {
                    double t0 = spline.StartParam;
                    double t1 = spline.EndParam;
                    const int segments = 48;
                    for (int i = 0; i <= segments; i++)
                    {
                        double t = t0 + (t1 - t0) * (i / (double)segments);
                        var pt = spline.GetPointAtParameter(t);
                        contourVertices.Add(new CadVertexDto { X = pt.X, Y = pt.Y, Bulge = 0.0 });
                    }
                }
                catch { }
                if (contourVertices.Count < 2) return null;
                var contours = new List<RawContourDto> { new() { Closed = spline.Closed, IsHole = false, Vertices = contourVertices } };
                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double area = 0.0;
                if (spline.Closed)
                {
                    try { area = spline.Area; } catch { area = metrics.Area; }
                }
                baseRecord.EntityType = "Spline";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.IsClosed = spline.Closed;
                baseRecord.NativeLength = metrics.Perimeter;
                baseRecord.LengthMeters = metrics.Perimeter * toMeters;
                baseRecord.NativeArea = area;
                baseRecord.AreaSquareMeters = area * toMeters * toMeters;
                baseRecord.Geometry = new { kind = "Contours", closed = spline.Closed, contours };
                baseRecord.SvgPath = SvgConverter.ConvertContours(contours);
                return baseRecord;
            }

            if (ent is Region region)
            {
                var exploded = new DBObjectCollection();
                var contourVertices = new List<CadVertexDto>();
                try
                {
                    region.Explode(exploded);
                    foreach (DBObject obj in exploded)
                    {
                        if (obj is Line l)
                        {
                            if (contourVertices.Count == 0)
                                contourVertices.Add(new CadVertexDto { X = l.StartPoint.X, Y = l.StartPoint.Y });
                            contourVertices.Add(new CadVertexDto { X = l.EndPoint.X, Y = l.EndPoint.Y });
                        }
                        else if (obj is Arc a)
                        {
                            contourVertices.Add(new CadVertexDto { X = a.StartPoint.X, Y = a.StartPoint.Y, Bulge = Math.Tan(a.TotalAngle / 4.0) });
                        }
                    }
                }
                catch { }
                finally
                {
                    foreach (DBObject obj in exploded)
                    {
                        try { obj.Dispose(); } catch { }
                    }
                }
                if (contourVertices.Count < 3) return null;
                var contours = new List<RawContourDto> { new() { Closed = true, IsHole = false, Vertices = contourVertices } };
                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double area;
                double perim;
                try { area = region.Area; } catch { area = metrics.Area; }
                try { perim = region.Perimeter; } catch { perim = metrics.Perimeter; }
                baseRecord.EntityType = "Region";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.IsClosed = true;
                baseRecord.NativeLength = perim;
                baseRecord.LengthMeters = perim * toMeters;
                baseRecord.NativeArea = area;
                baseRecord.AreaSquareMeters = area * toMeters * toMeters;
                baseRecord.Geometry = new { kind = "Contours", contours };
                baseRecord.SvgPath = SvgConverter.ConvertContours(contours);
                return baseRecord;
            }

            if (ent is BlockReference bref)
            {
                var attrs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                try
                {
                    foreach (ObjectId attId in bref.AttributeCollection)
                    {
                        if (attId.IsErased) continue;
                        var att = tr.GetObject(attId, OpenMode.ForRead) as AttributeReference;
                        if (att == null || att.IsErased || att.Invisible) continue;
                        attrs[att.Tag ?? ""] = att.TextString ?? "";
                    }
                }
                catch { }
                string blockName = "";
                try { blockName = bref.Name ?? ""; } catch { }
                baseRecord.EntityType = "BlockReference";
                baseRecord.SourceCoordinateSystem = "WCS";
                baseRecord.Normal = ToIrPoint(bref.Normal);
                baseRecord.Elevation = bref.Position.Z;
                baseRecord.Geometry = new
                {
                    kind = "BlockReference",
                    name = blockName,
                    position = ToIrPoint(bref.Position),
                    rotationRad = bref.Rotation,
                    attributes = attrs
                };
                baseRecord.SvgPath = new SvgPathDto
                {
                    D = $"M {Fmt(bref.Position.X - 0.4)} {Fmt(-bref.Position.Y)} L {Fmt(bref.Position.X + 0.4)} {Fmt(-bref.Position.Y)} M {Fmt(bref.Position.X)} {Fmt(-(bref.Position.Y - 0.4))} L {Fmt(bref.Position.X)} {Fmt(-(bref.Position.Y + 0.4))}",
                    FillRule = "nonzero"
                };
                return baseRecord;
            }

            return null;
        }

        private static IrBoundingBox3D SafeBoundingBox3D(Entity ent)
        {
            try
            {
                var ext = ent.GeometricExtents;
                return new IrBoundingBox3D
                {
                    MinX = ext.MinPoint.X, MinY = ext.MinPoint.Y, MinZ = ext.MinPoint.Z,
                    MaxX = ext.MaxPoint.X, MaxY = ext.MaxPoint.Y, MaxZ = ext.MaxPoint.Z
                };
            }
            catch
            {
                return new IrBoundingBox3D();
            }
        }

        private static IrPoint3D ToIrPoint(Point3d pt) => new() { X = pt.X, Y = pt.Y, Z = pt.Z };
        private static IrPoint3D ToIrPoint(Vector3d v) => new() { X = v.X, Y = v.Y, Z = v.Z };
    }
}
