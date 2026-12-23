using System;
using System.Collections.Generic;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public static class HatchProcessor
    {
        public static (List<RawContourDto> Contours, List<DiagnosticDto> Diagnostics) ExtractHatchContours(Hatch hatch)
        {
            var contours = new List<RawContourDto>();
            var diagnostics = new List<DiagnosticDto>();

            if (!hatch.Associative)
            {
                diagnostics.Add(new DiagnosticDto
                {
                    Severity = "warning",
                    Code = "NON_ASSOCIATIVE_HATCH",
                    Message = $"Hatch {hatch.Handle} on layer {hatch.Layer} is non-associative; extracting loop vertices directly.",
                    Handle = hatch.Handle.ToString(),
                    Layer = hatch.Layer
                });
            }

            Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(hatch.Normal);

            for (int i = 0; i < hatch.NumberOfLoops; i++)
            {
                try
                {
                    HatchLoop loop = hatch.GetLoopAt(i);
                    bool isExternal = (loop.LoopType & HatchLoopTypes.External) != 0;
                    bool isOutermost = (loop.LoopType & HatchLoopTypes.Outermost) != 0;
                    bool isHole = !isExternal && !isOutermost && i > 0;

                    var contour = new RawContourDto
                    {
                        Closed = true,
                        IsHole = isHole,
                        Vertices = new List<CadVertexDto>()
                    };

                    if (loop.IsPolyline)
                    {
                        foreach (BulgeVertex bv in loop.Polyline)
                        {
                            var wcs = new Point3d(bv.Vertex.X, bv.Vertex.Y, hatch.Elevation).TransformBy(ocsToWcs);
                            contour.Vertices.Add(new CadVertexDto
                            {
                                X = wcs.X,
                                Y = wcs.Y,
                                Bulge = bv.Bulge
                            });
                        }
                    }
                    else if (loop.Curves != null)
                    {
                        foreach (Curve2d curve in loop.Curves)
                        {
                            if (curve == null) continue;
                            var sp = curve.StartPoint;
                            var wcs = new Point3d(sp.X, sp.Y, hatch.Elevation).TransformBy(ocsToWcs);
                            double bulge = 0;
                            if (curve is CircularArc2d arc)
                            {
                                double sweep = arc.EndAngle - arc.StartAngle;
                                if (arc.IsClockWise) sweep = -sweep;
                                bulge = Math.Tan(sweep / 4.0);
                            }
                            contour.Vertices.Add(new CadVertexDto
                            {
                                X = wcs.X,
                                Y = wcs.Y,
                                Bulge = bulge
                            });
                        }
                    }

                    if (contour.Vertices.Count >= 3)
                    {
                        contours.Add(contour);
                    }
                }
                catch (System.Exception ex)
                {
                    diagnostics.Add(new DiagnosticDto
                    {
                        Severity = "warning",
                        Code = "HATCH_LOOP_SKIPPED",
                        Message = $"Hatch {hatch.Handle} loop #{i} skipped ({ex.Message}).",
                        Handle = hatch.Handle.ToString(),
                        Layer = hatch.Layer
                    });
                }
            }

            return (contours, diagnostics);
        }
    }

    public static class TextRecognition
    {
        public sealed class ExtractedText
        {
            public string Handle { get; }
            public string Layer { get; }
            public string Content { get; }
            public Point2DDto Position { get; }

            public ExtractedText(string handle, string layer, string content, Point2DDto position)
            {
                Handle = handle;
                Layer = layer;
                Content = content;
                Position = position;
            }
        }

        public static void AssociateTextsWithZones(
            List<ExtractedText> texts,
            List<ZoneDto> zones,
            List<DiagnosticDto> diagnostics)
        {
            foreach (var txt in texts)
            {
                var matched = new List<ZoneDto>();
                foreach (var zone in zones)
                {
                    if (zone.RawGeometry.Contours == null || zone.RawGeometry.Contours.Count == 0) continue;
                    bool insideOuter = false;
                    bool insideHole = false;

                    foreach (var c in zone.RawGeometry.Contours)
                    {
                        if (GeometryEngine.PointInPolygon(txt.Position, c.Vertices))
                        {
                            if (c.IsHole) insideHole = true;
                            else insideOuter = true;
                        }
                    }

                    if (insideOuter && !insideHole)
                    {
                        matched.Add(zone);
                    }
                }

                if (matched.Count == 1)
                {
                    var target = matched[0];
                    if (target.IdentificationSource != "EXTENSION_DICTIONARY_UUID")
                    {
                        target.Code = txt.Content;
                        target.Metadata.Code = txt.Content;
                        target.IdentificationSource = "CONTAINED_TEXT";
                    }
                }
                else if (matched.Count > 1)
                {
                    diagnostics.Add(new DiagnosticDto
                    {
                        Severity = "warning",
                        Code = "AMBIGUOUS_TEXT_MATCH",
                        Message = $"Text '{txt.Content}' ({txt.Handle}) falls inside {matched.Count} overlapping zones.",
                        Handle = txt.Handle,
                        Layer = txt.Layer
                    });
                }
            }
        }
    }
}
