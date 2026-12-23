using System;
using System.Collections.Generic;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public class ExtractionFilterOptions
    {
        public List<string> LayerPrefixes { get; set; } = new() { "DASH_" };
        public bool IncludeLockedLayers { get; set; } = true;
        public bool IncludeFrozenLayers { get; set; } = false;
        public bool IncludeHiddenLayers { get; set; } = false;
        public bool IncludeXrefs { get; set; } = false;
        public bool WriteMissingUuidsToDictionary { get; set; } = false;
    }

    public class EntityExtractor
    {
        private readonly DiagnosticLogger _logger;

        public EntityExtractor(DiagnosticLogger logger)
        {
            _logger = logger;
        }

        public PlanDocumentDto ExtractFromDatabase(Database db, string docName, int revision, ExtractionFilterOptions? filter = null)
        {
            filter ??= new ExtractionFilterOptions();
            var (unitName, unitAbbr, toMeters) = GeometryEngine.ResolveUnits(db);

            var plan = new PlanDocumentDto
            {
                ProjectId = "AUTOCAD-ACTIVE",
                ProjectName = System.IO.Path.GetFileNameWithoutExtension(docName),
                Document = new DocumentInfoDto
                {
                    Id = db.FingerprintGuid,
                    Name = System.IO.Path.GetFileName(docName),
                    Units = unitName,
                    UnitToMetersFactor = toMeters,
                    Revision = revision,
                    ExtractedAt = DateTime.UtcNow.ToString("O")
                }
            };

            var texts = new List<TextRecognition.ExtractedText>();

            using var tr = db.TransactionManager.StartTransaction();
            var layerTable = (LayerTable)tr.GetObject(db.LayerTableId, OpenMode.ForRead);
            var layerLookup = new Dictionary<string, LayerDto>(StringComparer.OrdinalIgnoreCase);

            foreach (ObjectId lid in layerTable)
            {
                var ltr = (LayerTableRecord)tr.GetObject(lid, OpenMode.ForRead);
                var c = ltr.Color.ColorValue;
                string hex = $"#{c.R:X2}{c.G:X2}{c.B:X2}";
                var dto = new LayerDto
                {
                    Name = ltr.Name,
                    Category = ltr.Name.StartsWith("DASH_", StringComparison.OrdinalIgnoreCase) ? ltr.Name.Substring(5) : "CAD Layer",
                    ColorHex = hex,
                    AciColor = ltr.Color.ColorIndex,
                    Visible = !ltr.IsOff,
                    Locked = ltr.IsLocked,
                    Frozen = ltr.IsFrozen,
                    IsBackground = !MatchesPrefix(ltr.Name, filter.LayerPrefixes)
                };
                layerLookup[ltr.Name] = dto;
            }

            var bt = (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead);
            var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForRead);

            double gMinX = double.PositiveInfinity, gMinY = double.PositiveInfinity;
            double gMaxX = double.NegativeInfinity, gMaxY = double.NegativeInfinity;

            foreach (ObjectId eid in ms)
            {
                if (eid.IsErased) continue;
                try
                {
                    var ent = tr.GetObject(eid, OpenMode.ForRead) as Entity;
                    if (ent == null || ent.IsErased) continue;

                    if (layerLookup.TryGetValue(ent.Layer, out var layerInfo))
                    {
                        if (!filter.IncludeHiddenLayers && !layerInfo.Visible) continue;
                        if (!filter.IncludeFrozenLayers && layerInfo.Frozen) continue;
                        if (!filter.IncludeLockedLayers && layerInfo.Locked) continue;
                        layerInfo.EntityCount++;
                    }

                    if (ent is DBText dbText)
                    {
                        var pos = dbText.Position.TransformBy(Matrix3d.PlaneToWorld(dbText.Normal));
                        string txtVal = dbText.TextString ?? "";
                        texts.Add(new TextRecognition.ExtractedText(
                            ent.Handle.ToString(),
                            ent.Layer,
                            txtVal,
                            new Point2DDto { X = pos.X, Y = pos.Y }));
                        if (!string.IsNullOrWhiteSpace(txtVal))
                        {
                            string txtColor = layerLookup.TryGetValue(ent.Layer, out var li) ? li.ColorHex : "#475569";
                            plan.BackgroundEntities.Add(new BackgroundEntityDto
                            {
                                Id = $"txt-{ent.Handle}",
                                Handle = ent.Handle.ToString(),
                                EntityType = "DBText",
                                Layer = ent.Layer,
                                Stroke = "none",
                                StrokeWidth = 0,
                                Opacity = 0.85,
                                D = "",
                                Label = txtVal,
                                LabelPosition = new Point2DDto { X = pos.X, Y = -pos.Y },
                                LabelSize = Math.Max(0.25, dbText.Height),
                                LabelColor = txtColor
                            });
                        }
                        continue;
                    }

                    if (ent is MText mText)
                    {
                        string txtVal = mText.Text ?? "";
                        texts.Add(new TextRecognition.ExtractedText(
                            ent.Handle.ToString(),
                            ent.Layer,
                            txtVal,
                            new Point2DDto { X = mText.Location.X, Y = mText.Location.Y }));
                        if (!string.IsNullOrWhiteSpace(txtVal))
                        {
                            string txtColor = layerLookup.TryGetValue(ent.Layer, out var li) ? li.ColorHex : "#475569";
                            plan.BackgroundEntities.Add(new BackgroundEntityDto
                            {
                                Id = $"mtxt-{ent.Handle}",
                                Handle = ent.Handle.ToString(),
                                EntityType = "MText",
                                Layer = ent.Layer,
                                Stroke = "none",
                                StrokeWidth = 0,
                                Opacity = 0.85,
                                D = "",
                                Label = txtVal,
                                LabelPosition = new Point2DDto { X = mText.Location.X, Y = -mText.Location.Y },
                                LabelSize = Math.Max(0.25, mText.TextHeight),
                                LabelColor = txtColor
                            });
                        }
                        continue;
                    }

                    ZoneDto? zone = ExtractZoneEntity(tr, ent, toMeters, unitAbbr, filter.WriteMissingUuidsToDictionary, plan.Diagnostics);
                    if (zone != null)
                    {
                        plan.Zones.Add(zone);
                        gMinX = Math.Min(gMinX, zone.BoundingBox.MinX);
                        gMinY = Math.Min(gMinY, zone.BoundingBox.MinY);
                        gMaxX = Math.Max(gMaxX, zone.BoundingBox.MaxX);
                        gMaxY = Math.Max(gMaxY, zone.BoundingBox.MaxY);
                    }
                    else
                    {
                        var bg = ExtractBackgroundEntity(tr, ent, layerLookup.TryGetValue(ent.Layer, out var li2) ? li2.ColorHex : "#64748B", out var bgBounds);
                        if (bg != null)
                        {
                            plan.BackgroundEntities.Add(bg);
                            gMinX = Math.Min(gMinX, bgBounds.MinX);
                            gMinY = Math.Min(gMinY, bgBounds.MinY);
                            gMaxX = Math.Max(gMaxX, bgBounds.MaxX);
                            gMaxY = Math.Max(gMaxY, bgBounds.MaxY);
                        }
                    }
                }
                catch (System.Exception ex)
                {
                    plan.Diagnostics.Add(new DiagnosticDto
                    {
                        Severity = "warning",
                        Code = "ENTITY_EXTRACTION_SKIPPED",
                        Message = $"Entity {eid.Handle} skipped during DWG scan: {ex.Message}",
                        Handle = eid.Handle.ToString()
                    });
                }
            }

            TextRecognition.AssociateTextsWithZones(texts, plan.Zones, plan.Diagnostics);

            if (double.IsInfinity(gMinX))
            {
                gMinX = 0; gMinY = 0; gMaxX = 100; gMaxY = 100;
            }

            plan.BoundingBox = new BoundingBoxDto { MinX = gMinX, MinY = gMinY, MaxX = gMaxX, MaxY = gMaxY };
            double w = Math.Max(1.0, gMaxX - gMinX);
            double h = Math.Max(1.0, gMaxY - gMinY);
            double mx = w * 0.06, my = h * 0.06;
            plan.ViewBox = new ViewBoxDto
            {
                MinX = Math.Round(gMinX - mx, 3),
                MinY = Math.Round(-gMaxY - my, 3),
                Width = Math.Round(w + mx * 2, 3),
                Height = Math.Round(h + my * 2, 3)
            };

            plan.Layers.AddRange(layerLookup.Values);
            tr.Commit();
            _logger.Info($"Extracted {plan.Zones.Count} zones from {plan.Document.Name}.");
            return plan;
        }

        private static bool MatchesPrefix(string layerName, List<string> prefixes)
        {
            if (prefixes.Count == 0) return true;
            foreach (var p in prefixes)
            {
                if (layerName.StartsWith(p, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static BoundingBoxDto SafeBoundingBox(Entity ent, BoundingBoxDto fallback)
        {
            try
            {
                var ext = ent.GeometricExtents;
                return new BoundingBoxDto
                {
                    MinX = ext.MinPoint.X,
                    MinY = ext.MinPoint.Y,
                    MaxX = ext.MaxPoint.X,
                    MaxY = ext.MaxPoint.Y
                };
            }
            catch
            {
                return fallback;
            }
        }

        private static double SafeElevation(Func<double> getter)
        {
            try { return Math.Round(getter(), 4); }
            catch { return 0; }
        }

        private static ZoneDto FinalizeZone(ZoneDto zone, ZoneMetadataDto? meta)
        {
            var resolvedMeta = meta ?? zone.Metadata;
            resolvedMeta.Uuid = zone.Uuid;
            int rev = Math.Max(1, meta?.Revision ?? 1);
            string fp = MetadataManager.ComputeFingerprint(zone.Handle, zone.NativeArea, zone.NativePerimeter, resolvedMeta);
            resolvedMeta.Revision = rev;
            resolvedMeta.Fingerprint = fp;
            zone.Metadata = resolvedMeta;
            zone.Revision = rev;
            zone.Fingerprint = fp;
            zone.SyncState = "SYNCED";
            return zone;
        }

        private ZoneDto? ExtractZoneEntity(
            Transaction tr,
            Entity ent,
            double toMeters,
            string unitAbbr,
            bool writeMissingUuids,
            List<DiagnosticDto> diagnostics)
        {
            if (ent is Polyline pline && pline.Closed && pline.NumberOfVertices >= 3)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(pline.Normal);
                var vertices = new List<CadVertexDto>();
                bool hasBulge = false;

                for (int i = 0; i < pline.NumberOfVertices; i++)
                {
                    var pt3 = pline.GetPoint3dAt(i).TransformBy(ocsToWcs);
                    double bulge = pline.GetBulgeAt(i);
                    if (Math.Abs(bulge) > 1e-9) hasBulge = true;
                    vertices.Add(new CadVertexDto { X = pt3.X, Y = pt3.Y, Bulge = bulge });
                }

                var contours = new List<RawContourDto> { new() { Closed = true, IsHole = false, Vertices = vertices } };
                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double nativeArea;
                double nativePerim;
                try { nativeArea = pline.Area; } catch { nativeArea = metrics.Area; }
                try { nativePerim = pline.Length; } catch { nativePerim = metrics.Perimeter; }

                var bbox = SafeBoundingBox(ent, metrics.Bounds);
                var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);

                return FinalizeZone(new ZoneDto
                {
                    Uuid = uuid,
                    Handle = ent.Handle.ToString(),
                    EntityType = "Polyline",
                    Layer = ent.Layer,
                    Code = meta?.Code ?? $"Z-{ent.Handle}",
                    Name = meta?.Name ?? $"{ent.Layer} ({ent.Handle})",
                    NativeArea = Math.Round(nativeArea, 4),
                    NativePerimeter = Math.Round(nativePerim, 4),
                    Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                    Perimeter = Math.Round(nativePerim * toMeters, 4),
                    MeasurementUnit = unitAbbr,
                    Elevation = SafeElevation(() => pline.Elevation),
                    IsClosed = true,
                    HasBulgeSegments = hasBulge,
                    IdentificationSource = source,
                    AciColor = ent.ColorIndex,
                    Centroid = new Point2DDto
                    {
                        X = (bbox.MinX + bbox.MaxX) * 0.5,
                        Y = (bbox.MinY + bbox.MaxY) * 0.5
                    },
                    BoundingBox = bbox,
                    RawGeometry = new RawGeometryDto { Kind = "Contours", Contours = contours },
                    Geometry = SvgConverter.ConvertContours(contours),
                    Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"Z-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                }, meta);
            }

            if (ent is Circle circle)
            {
                var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);
                double area = Math.PI * circle.Radius * circle.Radius;
                double perim = 2.0 * Math.PI * circle.Radius;
                return FinalizeZone(new ZoneDto
                {
                    Uuid = uuid,
                    Handle = ent.Handle.ToString(),
                    EntityType = "Circle",
                    Layer = ent.Layer,
                    Code = meta?.Code ?? $"CIR-{ent.Handle}",
                    Name = meta?.Name ?? $"Circle {ent.Handle}",
                    NativeArea = Math.Round(area, 4),
                    NativePerimeter = Math.Round(perim, 4),
                    Area = Math.Round(area * toMeters * toMeters, 4),
                    Perimeter = Math.Round(perim * toMeters, 4),
                    MeasurementUnit = unitAbbr,
                    IsClosed = true,
                    HasBulgeSegments = true,
                    IdentificationSource = source,
                    AciColor = ent.ColorIndex,
                    Centroid = new Point2DDto { X = circle.Center.X, Y = circle.Center.Y },
                    BoundingBox = new BoundingBoxDto
                    {
                        MinX = circle.Center.X - circle.Radius,
                        MinY = circle.Center.Y - circle.Radius,
                        MaxX = circle.Center.X + circle.Radius,
                        MaxY = circle.Center.Y + circle.Radius
                    },
                    RawGeometry = new RawGeometryDto
                    {
                        Kind = "Circle",
                        Center = new Point2DDto { X = circle.Center.X, Y = circle.Center.Y },
                        Radius = circle.Radius
                    },
                    Geometry = SvgConverter.ConvertCircle(circle.Center.X, circle.Center.Y, circle.Radius),
                    Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"CIR-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                }, meta);
            }

            if (ent is Hatch hatch)
            {
                var (contours, hatchDiags) = HatchProcessor.ExtractHatchContours(hatch);
                diagnostics.AddRange(hatchDiags);
                if (contours.Count == 0) return null;

                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double nativeArea;
                try
                {
                    nativeArea = hatch.Area;
                }
                catch (Autodesk.AutoCAD.Runtime.Exception ex)
                {
                    nativeArea = metrics.Area;
                    diagnostics.Add(new DiagnosticDto
                    {
                        Severity = "warning",
                        Code = "HATCH_AREA_FALLBACK",
                        Message = $"Hatch {hatch.Handle} native Area unavailable ({ex.ErrorStatus}); computed {Math.Round(nativeArea, 4)} from extracted contour loops.",
                        Handle = hatch.Handle.ToString(),
                        Layer = hatch.Layer
                    });
                }

                var bbox = SafeBoundingBox(ent, metrics.Bounds);
                var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);
                int holes = 0;
                foreach (var c in contours) if (c.IsHole) holes++;

                return FinalizeZone(new ZoneDto
                {
                    Uuid = uuid,
                    Handle = ent.Handle.ToString(),
                    EntityType = "Hatch",
                    Layer = ent.Layer,
                    Code = meta?.Code ?? $"H-{ent.Handle}",
                    Name = meta?.Name ?? $"Hatch Zone {ent.Handle}",
                    NativeArea = Math.Round(nativeArea, 4),
                    NativePerimeter = Math.Round(metrics.Perimeter, 4),
                    Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                    Perimeter = Math.Round(metrics.Perimeter * toMeters, 4),
                    MeasurementUnit = unitAbbr,
                    Elevation = SafeElevation(() => hatch.Elevation),
                    IsClosed = true,
                    HoleCount = holes,
                    IdentificationSource = source,
                    AciColor = ent.ColorIndex,
                    Centroid = new Point2DDto
                    {
                        X = (bbox.MinX + bbox.MaxX) * 0.5,
                        Y = (bbox.MinY + bbox.MaxY) * 0.5
                    },
                    BoundingBox = bbox,
                    RawGeometry = new RawGeometryDto { Kind = "Contours", Contours = contours },
                    Geometry = SvgConverter.ConvertContours(contours),
                    Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"H-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                }, meta);
            }

            if (ent is Polyline2d p2d && p2d.Closed)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(p2d.Normal);
                var vertices = new List<CadVertexDto>();
                bool hasBulge = false;

                foreach (ObjectId vid in p2d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is Vertex2d v2d)
                    {
                        var pt3 = v2d.Position.TransformBy(ocsToWcs);
                        if (Math.Abs(v2d.Bulge) > 1e-9) hasBulge = true;
                        vertices.Add(new CadVertexDto { X = pt3.X, Y = pt3.Y, Bulge = v2d.Bulge });
                    }
                }

                if (vertices.Count >= 3)
                {
                    var contours = new List<RawContourDto> { new() { Closed = true, IsHole = false, Vertices = vertices } };
                    var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                    double nativeArea;
                    double nativePerim;
                    try { nativeArea = p2d.Area; } catch { nativeArea = metrics.Area; }
                    try { nativePerim = p2d.Length; } catch { nativePerim = metrics.Perimeter; }

                    var bbox = SafeBoundingBox(ent, metrics.Bounds);
                    var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);

                    return FinalizeZone(new ZoneDto
                    {
                        Uuid = uuid,
                        Handle = ent.Handle.ToString(),
                        EntityType = "Polyline2d",
                        Layer = ent.Layer,
                        Code = meta?.Code ?? $"Z-{ent.Handle}",
                        Name = meta?.Name ?? $"{ent.Layer} ({ent.Handle})",
                        NativeArea = Math.Round(nativeArea, 4),
                        NativePerimeter = Math.Round(nativePerim, 4),
                        Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                        Perimeter = Math.Round(nativePerim * toMeters, 4),
                        MeasurementUnit = unitAbbr,
                        Elevation = SafeElevation(() => p2d.Elevation),
                        IsClosed = true,
                        HasBulgeSegments = hasBulge,
                        IdentificationSource = source,
                        AciColor = ent.ColorIndex,
                        Centroid = new Point2DDto
                        {
                            X = (bbox.MinX + bbox.MaxX) * 0.5,
                            Y = (bbox.MinY + bbox.MaxY) * 0.5
                        },
                        BoundingBox = bbox,
                        RawGeometry = new RawGeometryDto { Kind = "Contours", Contours = contours },
                        Geometry = SvgConverter.ConvertContours(contours),
                        Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"Z-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                    }, meta);
                }
            }

            return null;
        }

        private static string FmtSvg(double v) => Math.Round(v, 4).ToString(System.Globalization.CultureInfo.InvariantCulture);

        private static BackgroundEntityDto? ExtractBackgroundEntity(
            Transaction tr,
            Entity ent,
            string layerColorHex,
            out BoundingBoxDto bounds)
        {
            bounds = new BoundingBoxDto();
            string stroke = ent.ColorIndex is > 0 and < 256 ? layerColorHex : layerColorHex;

            if (ent is Line line)
            {
                bounds = new BoundingBoxDto
                {
                    MinX = Math.Min(line.StartPoint.X, line.EndPoint.X),
                    MinY = Math.Min(line.StartPoint.Y, line.EndPoint.Y),
                    MaxX = Math.Max(line.StartPoint.X, line.EndPoint.X),
                    MaxY = Math.Max(line.StartPoint.Y, line.EndPoint.Y)
                };
                return new BackgroundEntityDto
                {
                    Id = $"bg-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "Line",
                    Layer = ent.Layer,
                    Stroke = stroke,
                    StrokeWidth = 0.8,
                    Opacity = 0.75,
                    D = $"M {FmtSvg(line.StartPoint.X)} {FmtSvg(-line.StartPoint.Y)} L {FmtSvg(line.EndPoint.X)} {FmtSvg(-line.EndPoint.Y)}"
                };
            }

            if (ent is Arc arc)
            {
                double sweep = arc.TotalAngle;
                int largeArc = sweep > Math.PI ? 1 : 0;
                int sweepFlagSvg = arc.Normal.Z >= 0 ? 0 : 1;
                bounds = SafeBoundingBox(ent, new BoundingBoxDto
                {
                    MinX = Math.Min(arc.StartPoint.X, arc.EndPoint.X),
                    MinY = Math.Min(arc.StartPoint.Y, arc.EndPoint.Y),
                    MaxX = Math.Max(arc.StartPoint.X, arc.EndPoint.X),
                    MaxY = Math.Max(arc.StartPoint.Y, arc.EndPoint.Y)
                });
                return new BackgroundEntityDto
                {
                    Id = $"bg-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "Arc",
                    Layer = ent.Layer,
                    Stroke = stroke,
                    StrokeWidth = 0.8,
                    Opacity = 0.75,
                    D = $"M {FmtSvg(arc.StartPoint.X)} {FmtSvg(-arc.StartPoint.Y)} A {FmtSvg(arc.Radius)} {FmtSvg(arc.Radius)} 0 {largeArc} {sweepFlagSvg} {FmtSvg(arc.EndPoint.X)} {FmtSvg(-arc.EndPoint.Y)}"
                };
            }

            if (ent is Polyline pline && !pline.Closed && pline.NumberOfVertices >= 2)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(pline.Normal);
                var vertices = new List<CadVertexDto>();
                for (int i = 0; i < pline.NumberOfVertices; i++)
                {
                    var pt3 = pline.GetPoint3dAt(i).TransformBy(ocsToWcs);
                    vertices.Add(new CadVertexDto { X = pt3.X, Y = pt3.Y, Bulge = pline.GetBulgeAt(i) });
                }
                var contours = new List<RawContourDto> { new() { Closed = false, IsHole = false, Vertices = vertices } };
                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                bounds = SafeBoundingBox(ent, metrics.Bounds);
                return new BackgroundEntityDto
                {
                    Id = $"bg-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "Polyline",
                    Layer = ent.Layer,
                    Stroke = stroke,
                    StrokeWidth = 0.9,
                    Opacity = 0.8,
                    D = SvgConverter.ConvertContours(contours).D
                };
            }

            if (ent is Polyline2d p2d && !p2d.Closed)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(p2d.Normal);
                var vertices = new List<CadVertexDto>();
                foreach (ObjectId vid in p2d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is Vertex2d v2d)
                    {
                        var pt3 = v2d.Position.TransformBy(ocsToWcs);
                        vertices.Add(new CadVertexDto { X = pt3.X, Y = pt3.Y, Bulge = v2d.Bulge });
                    }
                }
                if (vertices.Count >= 2)
                {
                    var contours = new List<RawContourDto> { new() { Closed = false, IsHole = false, Vertices = vertices } };
                    var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                    bounds = SafeBoundingBox(ent, metrics.Bounds);
                    return new BackgroundEntityDto
                    {
                        Id = $"bg-{ent.Handle}",
                        Handle = ent.Handle.ToString(),
                        EntityType = "Polyline2d",
                        Layer = ent.Layer,
                        Stroke = stroke,
                        StrokeWidth = 0.9,
                        Opacity = 0.8,
                        D = SvgConverter.ConvertContours(contours).D
                    };
                }
            }

            return null;
        }
    }
}
