using System;
using System.Collections.Generic;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public class ExtractionFilterOptions
    {
        public List<string> LayerPrefixes { get; set; } = new() { "DASH_" };
        public bool StrictLayerPrefixFilter { get; set; } = true;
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
            bool hasMatchingPrefixLayer = false;

            foreach (ObjectId lid in layerTable)
            {
                var ltr = (LayerTableRecord)tr.GetObject(lid, OpenMode.ForRead);
                var c = ltr.Color.ColorValue;
                string hex = $"#{c.R:X2}{c.G:X2}{c.B:X2}";
                bool isMatch = MatchesPrefix(ltr.Name, filter.LayerPrefixes);
                if (isMatch && filter.LayerPrefixes.Count > 0) hasMatchingPrefixLayer = true;

                var dto = new LayerDto
                {
                    Name = ltr.Name,
                    Category = ltr.Name.StartsWith("DASH_", StringComparison.OrdinalIgnoreCase) ? ltr.Name.Substring(5) : "CAD Layer",
                    ColorHex = hex,
                    AciColor = ltr.Color.ColorIndex,
                    Visible = !ltr.IsOff,
                    Locked = ltr.IsLocked,
                    Frozen = ltr.IsFrozen,
                    IsBackground = !isMatch
                };
                layerLookup[ltr.Name] = dto;
            }

            bool enforcePrefixOnZones = filter.StrictLayerPrefixFilter && filter.LayerPrefixes.Count > 0 && hasMatchingPrefixLayer;
            if (filter.StrictLayerPrefixFilter && filter.LayerPrefixes.Count > 0 && !hasMatchingPrefixLayer)
            {
                plan.Diagnostics.Add(new DiagnosticDto
                {
                    Severity = "warning",
                    Code = "NO_DASH_LAYERS_FALLBACK",
                    Message = $"No layers matching prefix [{string.Join(", ", filter.LayerPrefixes)}] found in {plan.Document.Name}; extracting closed entities from all visible layers."
                });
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

                    string layerHex = layerLookup.TryGetValue(ent.Layer, out var li) ? li.ColorHex : "#64748B";
                    bool allowAsZone = !enforcePrefixOnZones || MatchesPrefix(ent.Layer, filter.LayerPrefixes);

                    var outcome = ExtractEntityInternal(
                        tr,
                        ent,
                        toMeters,
                        unitAbbr,
                        layerHex,
                        allowAsZone,
                        filter.WriteMissingUuidsToDictionary,
                        plan.Diagnostics,
                        texts);

                    if (outcome.Zone != null)
                    {
                        plan.Zones.Add(outcome.Zone);
                        gMinX = Math.Min(gMinX, outcome.Zone.BoundingBox.MinX);
                        gMinY = Math.Min(gMinY, outcome.Zone.BoundingBox.MinY);
                        gMaxX = Math.Max(gMaxX, outcome.Zone.BoundingBox.MaxX);
                        gMaxY = Math.Max(gMaxY, outcome.Zone.BoundingBox.MaxY);
                    }
                    if (outcome.BackgroundEntities.Count > 0)
                    {
                        plan.BackgroundEntities.AddRange(outcome.BackgroundEntities);
                        if (outcome.HasBounds)
                        {
                            gMinX = Math.Min(gMinX, outcome.Bounds.MinX);
                            gMinY = Math.Min(gMinY, outcome.Bounds.MinY);
                            gMaxX = Math.Max(gMaxX, outcome.Bounds.MaxX);
                            gMaxY = Math.Max(gMaxY, outcome.Bounds.MaxY);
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
            if (filter.WriteMissingUuidsToDictionary)
            {
                tr.Commit();
            }
            _logger.Info($"Extracted {plan.Zones.Count} zones ({plan.BackgroundEntities.Count} bg entities) from {plan.Document.Name}.");
            return plan;
        }

        public sealed class SingleEntityOutcome
        {
            public ZoneDto? Zone { get; set; }
            public List<BackgroundEntityDto> BackgroundEntities { get; } = new();
            public BoundingBoxDto Bounds { get; set; } = new();
            public bool HasBounds { get; set; }
        }

        /// <summary>
        /// Extracts a single AutoCAD entity using active plan context (used for true incremental delta sync).
        /// </summary>
        public SingleEntityOutcome ExtractSingleEntity(
            Transaction tr,
            Entity ent,
            PlanDocumentDto existingPlan,
            ExtractionFilterOptions filter,
            List<DiagnosticDto> diagnostics)
        {
            double toMeters = existingPlan.Document.UnitToMetersFactor > 0 ? existingPlan.Document.UnitToMetersFactor : 1.0;
            string unitAbbr = existingPlan.Document.Units switch
            {
                "Millimeters" => "mm",
                "Centimeters" => "cm",
                "Inches" => "in",
                "Feet" => "ft",
                "Meters" => "m",
                _ => "units"
            };

            var layer = existingPlan.Layers.Find(l => string.Equals(l.Name, ent.Layer, StringComparison.OrdinalIgnoreCase));
            string layerHex = layer?.ColorHex ?? "#64748B";
            bool hasMatchingPrefixLayer = existingPlan.Layers.Exists(l => MatchesPrefix(l.Name, filter.LayerPrefixes) && filter.LayerPrefixes.Count > 0);
            bool enforcePrefix = filter.StrictLayerPrefixFilter && filter.LayerPrefixes.Count > 0 && hasMatchingPrefixLayer;
            bool allowAsZone = !enforcePrefix || MatchesPrefix(ent.Layer, filter.LayerPrefixes);

            var texts = new List<TextRecognition.ExtractedText>();
            var outcome = ExtractEntityInternal(
                tr,
                ent,
                toMeters,
                unitAbbr,
                layerHex,
                allowAsZone,
                filter.WriteMissingUuidsToDictionary,
                diagnostics,
                texts);

            if (outcome.Zone != null && texts.Count > 0)
            {
                TextRecognition.AssociateTextsWithZones(texts, new List<ZoneDto> { outcome.Zone }, diagnostics);
            }
            return outcome;
        }

        private SingleEntityOutcome ExtractEntityInternal(
            Transaction tr,
            Entity ent,
            double toMeters,
            string unitAbbr,
            string layerColorHex,
            bool allowAsZone,
            bool writeMissingUuids,
            List<DiagnosticDto> diagnostics,
            List<TextRecognition.ExtractedText> texts)
        {
            var outcome = new SingleEntityOutcome();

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
                    outcome.BackgroundEntities.Add(new BackgroundEntityDto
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
                        LabelColor = layerColorHex
                    });
                }
                return outcome;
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
                    outcome.BackgroundEntities.Add(new BackgroundEntityDto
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
                        LabelColor = layerColorHex
                    });
                }
                return outcome;
            }

            if (ent is BlockReference bref)
            {
                var pos = bref.Position;
                var labels = new List<string>();
                try
                {
                    foreach (ObjectId attId in bref.AttributeCollection)
                    {
                        if (attId.IsErased) continue;
                        var att = tr.GetObject(attId, OpenMode.ForRead) as AttributeReference;
                        if (att == null || att.IsErased || att.Invisible) continue;
                        string val = (att.TextString ?? "").Trim();
                        if (!string.IsNullOrWhiteSpace(val))
                        {
                            labels.Add($"{att.Tag}: {val}");
                            texts.Add(new TextRecognition.ExtractedText(
                                att.Handle.ToString(),
                                bref.Layer,
                                val,
                                new Point2DDto { X = att.Position.X, Y = att.Position.Y }));
                        }
                    }
                }
                catch
                {
                    // skip unreadable attribute collections safely
                }

                string blockName = "";
                try { blockName = bref.Name ?? ""; } catch { }
                double r = 0.4;
                string marker = $"M {FmtSvg(pos.X - r)} {FmtSvg(-pos.Y)} L {FmtSvg(pos.X + r)} {FmtSvg(-pos.Y)} M {FmtSvg(pos.X)} {FmtSvg(-(pos.Y - r))} L {FmtSvg(pos.X)} {FmtSvg(-(pos.Y + r))}";
                outcome.BackgroundEntities.Add(new BackgroundEntityDto
                {
                    Id = $"blk-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "BlockReference",
                    Layer = ent.Layer,
                    Stroke = layerColorHex,
                    StrokeWidth = 0.8,
                    Opacity = 0.8,
                    D = marker,
                    Label = labels.Count > 0 ? string.Join(" · ", labels) : (string.IsNullOrWhiteSpace(blockName) ? null : blockName),
                    LabelPosition = new Point2DDto { X = pos.X, Y = -pos.Y },
                    LabelSize = 0.5,
                    LabelColor = layerColorHex
                });
                outcome.Bounds = SafeBoundingBox(ent, new BoundingBoxDto { MinX = pos.X - r, MinY = pos.Y - r, MaxX = pos.X + r, MaxY = pos.Y + r });
                outcome.HasBounds = true;
                return outcome;
            }

            if (allowAsZone)
            {
                ZoneDto? zone = ExtractZoneEntity(tr, ent, toMeters, unitAbbr, writeMissingUuids, diagnostics);
                if (zone != null)
                {
                    outcome.Zone = zone;
                    outcome.Bounds = zone.BoundingBox;
                    outcome.HasBounds = true;
                    return outcome;
                }
            }

            var bg = ExtractBackgroundEntity(tr, ent, layerColorHex, out var bgBounds);
            if (bg != null)
            {
                outcome.BackgroundEntities.Add(bg);
                outcome.Bounds = bgBounds;
                outcome.HasBounds = true;
            }
            return outcome;
        }

        private static bool MatchesPrefix(string layerName, List<string> prefixes)
        {
            if (prefixes.Count == 0) return true;
            foreach (var p in prefixes)
            {
                if (!string.IsNullOrWhiteSpace(p) && layerName.StartsWith(p, StringComparison.OrdinalIgnoreCase))
                    return true;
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

            if (ent is Ellipse ellipse && ellipse.Closed && ellipse.MajorRadius > 1e-6 && ellipse.MinorRadius > 1e-6)
            {
                double rotRad = Math.Atan2(ellipse.MajorAxis.Y, ellipse.MajorAxis.X);
                var metrics = GeometryEngine.ComputeEllipseMetrics(
                    ellipse.Center.X,
                    ellipse.Center.Y,
                    ellipse.MajorRadius,
                    ellipse.MinorRadius,
                    rotRad);
                double nativeArea;
                try { nativeArea = ellipse.Area; } catch { nativeArea = metrics.Area; }

                var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);
                return FinalizeZone(new ZoneDto
                {
                    Uuid = uuid,
                    Handle = ent.Handle.ToString(),
                    EntityType = "Ellipse",
                    Layer = ent.Layer,
                    Code = meta?.Code ?? $"EL-{ent.Handle}",
                    Name = meta?.Name ?? $"Ellipse {ent.Handle}",
                    NativeArea = Math.Round(nativeArea, 4),
                    NativePerimeter = Math.Round(metrics.Perimeter, 4),
                    Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                    Perimeter = Math.Round(metrics.Perimeter * toMeters, 4),
                    MeasurementUnit = unitAbbr,
                    Elevation = SafeElevation(() => ellipse.Center.Z),
                    IsClosed = true,
                    HasBulgeSegments = true,
                    IdentificationSource = source,
                    AciColor = ent.ColorIndex,
                    Centroid = new Point2DDto { X = ellipse.Center.X, Y = ellipse.Center.Y },
                    BoundingBox = SafeBoundingBox(ent, metrics.Bounds),
                    RawGeometry = new RawGeometryDto
                    {
                        Kind = "Ellipse",
                        Center = new Point2DDto { X = ellipse.Center.X, Y = ellipse.Center.Y },
                        MajorRadius = ellipse.MajorRadius,
                        MinorRadius = ellipse.MinorRadius,
                        RotationRad = rotRad
                    },
                    Geometry = SvgConverter.ConvertEllipse(
                        ellipse.Center.X,
                        ellipse.Center.Y,
                        ellipse.MajorRadius,
                        ellipse.MinorRadius,
                        rotRad),
                    Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"EL-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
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

            if (ent is Region region)
            {
                var contours = ExtractRegionContours(region);
                if (contours.Count == 0) return null;

                var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                double nativeArea;
                double nativePerim;
                try { nativeArea = region.Area; } catch { nativeArea = metrics.Area; }
                try { nativePerim = region.Perimeter; } catch { nativePerim = metrics.Perimeter; }

                var bbox = SafeBoundingBox(ent, metrics.Bounds);
                var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);

                return FinalizeZone(new ZoneDto
                {
                    Uuid = uuid,
                    Handle = ent.Handle.ToString(),
                    EntityType = "Region",
                    Layer = ent.Layer,
                    Code = meta?.Code ?? $"REG-{ent.Handle}",
                    Name = meta?.Name ?? $"Region {ent.Handle}",
                    NativeArea = Math.Round(nativeArea, 4),
                    NativePerimeter = Math.Round(nativePerim, 4),
                    Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                    Perimeter = Math.Round(nativePerim * toMeters, 4),
                    MeasurementUnit = unitAbbr,
                    Elevation = 0,
                    IsClosed = true,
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
                    Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"REG-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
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

            if (ent is Polyline3d p3d && p3d.Closed)
            {
                var vertices = new List<CadVertexDto>();
                double zSum = 0;
                foreach (ObjectId vid in p3d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is PolylineVertex3d v3d)
                    {
                        vertices.Add(new CadVertexDto { X = v3d.Position.X, Y = v3d.Position.Y, Bulge = 0 });
                        zSum += v3d.Position.Z;
                    }
                }
                if (vertices.Count >= 3)
                {
                    var contours = new List<RawContourDto> { new() { Closed = true, IsHole = false, Vertices = vertices } };
                    var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                    double nativePerim;
                    try { nativePerim = p3d.Length; } catch { nativePerim = metrics.Perimeter; }
                    var bbox = SafeBoundingBox(ent, metrics.Bounds);
                    var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);

                    return FinalizeZone(new ZoneDto
                    {
                        Uuid = uuid,
                        Handle = ent.Handle.ToString(),
                        EntityType = "Polyline3d",
                        Layer = ent.Layer,
                        Code = meta?.Code ?? $"P3D-{ent.Handle}",
                        Name = meta?.Name ?? $"Polyline3d {ent.Handle}",
                        NativeArea = Math.Round(metrics.Area, 4),
                        NativePerimeter = Math.Round(nativePerim, 4),
                        Area = Math.Round(metrics.Area * toMeters * toMeters, 4),
                        Perimeter = Math.Round(nativePerim * toMeters, 4),
                        MeasurementUnit = unitAbbr,
                        Elevation = Math.Round(zSum / vertices.Count, 4),
                        IsClosed = true,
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
                        Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"P3D-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                    }, meta);
                }
            }

            if (ent is Spline spline && spline.Closed)
            {
                var vertices = SampleSpline(spline, 48);
                if (vertices.Count >= 3)
                {
                    var contours = new List<RawContourDto> { new() { Closed = true, IsHole = false, Vertices = vertices } };
                    var metrics = GeometryEngine.ComputeContoursMetrics(contours);
                    double nativeArea;
                    try { nativeArea = spline.Area; } catch { nativeArea = metrics.Area; }
                    var bbox = SafeBoundingBox(ent, metrics.Bounds);
                    var (uuid, meta, source) = MetadataManager.ReadOrCreateZoneMetadata(tr, ent, writeMissingUuids);

                    return FinalizeZone(new ZoneDto
                    {
                        Uuid = uuid,
                        Handle = ent.Handle.ToString(),
                        EntityType = "Spline",
                        Layer = ent.Layer,
                        Code = meta?.Code ?? $"SPL-{ent.Handle}",
                        Name = meta?.Name ?? $"Spline {ent.Handle}",
                        NativeArea = Math.Round(nativeArea, 4),
                        NativePerimeter = Math.Round(metrics.Perimeter, 4),
                        Area = Math.Round(nativeArea * toMeters * toMeters, 4),
                        Perimeter = Math.Round(metrics.Perimeter * toMeters, 4),
                        MeasurementUnit = unitAbbr,
                        Elevation = 0,
                        IsClosed = true,
                        HasBulgeSegments = true,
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
                        Metadata = meta ?? new ZoneMetadataDto { Uuid = uuid, Code = $"SPL-{ent.Handle}", Name = ent.Layer, Lot = ent.Layer }
                    }, meta);
                }
            }

            return null;
        }

        private static List<CadVertexDto> SampleSpline(Spline spline, int segments)
        {
            var pts = new List<CadVertexDto>();
            try
            {
                double t0 = spline.StartParam;
                double t1 = spline.EndParam;
                int count = Math.Max(8, segments);
                for (int i = 0; i <= count; i++)
                {
                    double t = t0 + (t1 - t0) * (i / (double)count);
                    var p = spline.GetPointAtParameter(t);
                    pts.Add(new CadVertexDto { X = p.X, Y = p.Y, Bulge = 0 });
                }
            }
            catch
            {
                // skip invalid spline parameterization
            }
            return pts;
        }

        private static List<RawContourDto> ExtractRegionContours(Region region)
        {
            var contours = new List<RawContourDto>();
            var exploded = new DBObjectCollection();
            try
            {
                region.Explode(exploded);
                var vertices = new List<CadVertexDto>();
                foreach (DBObject obj in exploded)
                {
                    if (obj is Line l)
                    {
                        if (vertices.Count == 0)
                            vertices.Add(new CadVertexDto { X = l.StartPoint.X, Y = l.StartPoint.Y });
                        vertices.Add(new CadVertexDto { X = l.EndPoint.X, Y = l.EndPoint.Y });
                    }
                    else if (obj is Arc a)
                    {
                        var sp = a.StartPoint;
                        double sweep = a.TotalAngle;
                        double bulge = Math.Tan(sweep / 4.0);
                        vertices.Add(new CadVertexDto { X = sp.X, Y = sp.Y, Bulge = bulge });
                    }
                    else if (obj is Polyline p && p.NumberOfVertices >= 3)
                    {
                        var loop = new List<CadVertexDto>();
                        Matrix3d ocs = Matrix3d.PlaneToWorld(p.Normal);
                        for (int i = 0; i < p.NumberOfVertices; i++)
                        {
                            var pt = p.GetPoint3dAt(i).TransformBy(ocs);
                            loop.Add(new CadVertexDto { X = pt.X, Y = pt.Y, Bulge = p.GetBulgeAt(i) });
                        }
                        contours.Add(new RawContourDto { Closed = true, IsHole = contours.Count > 0, Vertices = loop });
                    }
                }
                if (contours.Count == 0 && vertices.Count >= 3)
                {
                    contours.Add(new RawContourDto { Closed = true, IsHole = false, Vertices = vertices });
                }
            }
            catch
            {
                // fallback handled by caller
            }
            finally
            {
                foreach (DBObject obj in exploded)
                {
                    try { obj.Dispose(); } catch { }
                }
            }
            return contours;
        }

        private static string FmtSvg(double v) => Math.Round(v, 4).ToString(System.Globalization.CultureInfo.InvariantCulture);

        private static BackgroundEntityDto? ExtractBackgroundEntity(
            Transaction tr,
            Entity ent,
            string layerColorHex,
            out BoundingBoxDto bounds)
        {
            bounds = new BoundingBoxDto();
            string stroke = layerColorHex;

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

            if (ent is Circle circle)
            {
                bounds = new BoundingBoxDto
                {
                    MinX = circle.Center.X - circle.Radius,
                    MinY = circle.Center.Y - circle.Radius,
                    MaxX = circle.Center.X + circle.Radius,
                    MaxY = circle.Center.Y + circle.Radius
                };
                return new BackgroundEntityDto
                {
                    Id = $"bg-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "Circle",
                    Layer = ent.Layer,
                    Stroke = stroke,
                    StrokeWidth = 0.8,
                    Opacity = 0.75,
                    D = SvgConverter.ConvertCircle(circle.Center.X, circle.Center.Y, circle.Radius).D
                };
            }

            if (ent is Ellipse ellipse && ellipse.MajorRadius > 1e-6 && ellipse.MinorRadius > 1e-6)
            {
                double rotRad = Math.Atan2(ellipse.MajorAxis.Y, ellipse.MajorAxis.X);
                bounds = SafeBoundingBox(ent, GeometryEngine.ComputeEllipseMetrics(
                    ellipse.Center.X, ellipse.Center.Y, ellipse.MajorRadius, ellipse.MinorRadius, rotRad).Bounds);
                string d;
                if (ellipse.Closed)
                {
                    d = SvgConverter.ConvertEllipse(ellipse.Center.X, ellipse.Center.Y, ellipse.MajorRadius, ellipse.MinorRadius, rotRad).D;
                }
                else
                {
                    var pts = new List<CadVertexDto>();
                    double t0 = ellipse.StartParam;
                    double t1 = ellipse.EndParam;
                    for (int i = 0; i <= 24; i++)
                    {
                        var p = ellipse.GetPointAtParameter(t0 + (t1 - t0) * (i / 24.0));
                        pts.Add(new CadVertexDto { X = p.X, Y = p.Y });
                    }
                    d = SvgConverter.ConvertContours(new List<RawContourDto> { new() { Closed = false, Vertices = pts } }).D;
                }
                return new BackgroundEntityDto
                {
                    Id = $"bg-{ent.Handle}",
                    Handle = ent.Handle.ToString(),
                    EntityType = "Ellipse",
                    Layer = ent.Layer,
                    Stroke = stroke,
                    StrokeWidth = 0.8,
                    Opacity = 0.75,
                    D = d
                };
            }

            if (ent is Polyline pline && pline.NumberOfVertices >= 2)
            {
                Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(pline.Normal);
                var vertices = new List<CadVertexDto>();
                for (int i = 0; i < pline.NumberOfVertices; i++)
                {
                    var pt3 = pline.GetPoint3dAt(i).TransformBy(ocsToWcs);
                    vertices.Add(new CadVertexDto { X = pt3.X, Y = pt3.Y, Bulge = pline.GetBulgeAt(i) });
                }
                var contours = new List<RawContourDto> { new() { Closed = pline.Closed, IsHole = false, Vertices = vertices } };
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

            if (ent is Polyline2d p2d)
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
                    var contours = new List<RawContourDto> { new() { Closed = p2d.Closed, IsHole = false, Vertices = vertices } };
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

            if (ent is Polyline3d p3d)
            {
                var vertices = new List<CadVertexDto>();
                foreach (ObjectId vid in p3d)
                {
                    if (tr.GetObject(vid, OpenMode.ForRead) is PolylineVertex3d v3d)
                    {
                        vertices.Add(new CadVertexDto { X = v3d.Position.X, Y = v3d.Position.Y });
                    }
                }
                if (vertices.Count >= 2)
                {
                    var contours = new List<RawContourDto> { new() { Closed = p3d.Closed, Vertices = vertices } };
                    bounds = SafeBoundingBox(ent, GeometryEngine.ComputeContoursMetrics(contours).Bounds);
                    return new BackgroundEntityDto
                    {
                        Id = $"bg-{ent.Handle}",
                        Handle = ent.Handle.ToString(),
                        EntityType = "Polyline3d",
                        Layer = ent.Layer,
                        Stroke = stroke,
                        StrokeWidth = 0.85,
                        Opacity = 0.75,
                        D = SvgConverter.ConvertContours(contours).D
                    };
                }
            }

            if (ent is Spline spline)
            {
                var pts = SampleSpline(spline, 32);
                if (pts.Count >= 2)
                {
                    var contours = new List<RawContourDto> { new() { Closed = spline.Closed, Vertices = pts } };
                    bounds = SafeBoundingBox(ent, GeometryEngine.ComputeContoursMetrics(contours).Bounds);
                    return new BackgroundEntityDto
                    {
                        Id = $"bg-{ent.Handle}",
                        Handle = ent.Handle.ToString(),
                        EntityType = "Spline",
                        Layer = ent.Layer,
                        Stroke = stroke,
                        StrokeWidth = 0.85,
                        Opacity = 0.75,
                        D = SvgConverter.ConvertContours(contours).D
                    };
                }
            }

            if (ent is Hatch hatch)
            {
                var (contours, _) = HatchProcessor.ExtractHatchContours(hatch);
                if (contours.Count > 0)
                {
                    bounds = SafeBoundingBox(ent, GeometryEngine.ComputeContoursMetrics(contours).Bounds);
                    return new BackgroundEntityDto
                    {
                        Id = $"bg-{ent.Handle}",
                        Handle = ent.Handle.ToString(),
                        EntityType = "Hatch",
                        Layer = ent.Layer,
                        Stroke = stroke,
                        Fill = stroke,
                        StrokeWidth = 0.5,
                        Opacity = 0.25,
                        D = SvgConverter.ConvertContours(contours).D
                    };
                }
            }

            return null;
        }
    }
}
