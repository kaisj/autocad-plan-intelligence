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

            try
            {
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
            }
            catch
            {
                // ignore eNotApplicable on associative property
            }

            Matrix3d ocsToWcs = Matrix3d.PlaneToWorld(hatch.Normal);
            double elevation = 0;
            try { elevation = hatch.Elevation; } catch { elevation = 0; }

            int loopCount = 0;
            try { loopCount = hatch.NumberOfLoops; } catch { return (contours, diagnostics); }

            for (int i = 0; i < loopCount; i++)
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
                            var wcs = new Point3d(bv.Vertex.X, bv.Vertex.Y, elevation).TransformBy(ocsToWcs);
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

                            if (curve is CircularArc2d arc)
                            {
                                var sp = arc.StartPoint;
                                var wcs = new Point3d(sp.X, sp.Y, elevation).TransformBy(ocsToWcs);
                                double sweep = arc.EndAngle - arc.StartAngle;
                                if (arc.IsClockWise) sweep = -sweep;
                                double bulge = Math.Tan(sweep / 4.0);
                                contour.Vertices.Add(new CadVertexDto { X = wcs.X, Y = wcs.Y, Bulge = bulge });
                            }
                            else if (curve is EllipticalArc2d ell)
                            {
                                int samples = 24;
                                var pts = ell.GetSamplePoints(samples);
                                for (int s = 0; s < pts.Length - 1; s++)
                                {
                                    var p = pts[s].Point;
                                    var wcs = new Point3d(p.X, p.Y, elevation).TransformBy(ocsToWcs);
                                    contour.Vertices.Add(new CadVertexDto { X = wcs.X, Y = wcs.Y, Bulge = 0 });
                                }
                            }
                            else if (curve is NurbCurve2d nurb)
                            {
                                int samples = Math.Max(12, Math.Min(64, nurb.NumControlPoints * 4));
                                var pts = nurb.GetSamplePoints(samples);
                                for (int s = 0; s < pts.Length - 1; s++)
                                {
                                    var p = pts[s].Point;
                                    var wcs = new Point3d(p.X, p.Y, elevation).TransformBy(ocsToWcs);
                                    contour.Vertices.Add(new CadVertexDto { X = wcs.X, Y = wcs.Y, Bulge = 0 });
                                }
                            }
                            else
                            {
                                var sp = curve.StartPoint;
                                var wcs = new Point3d(sp.X, sp.Y, elevation).TransformBy(ocsToWcs);
                                contour.Vertices.Add(new CadVertexDto { X = wcs.X, Y = wcs.Y, Bulge = 0 });
                            }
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
                if (string.IsNullOrWhiteSpace(txt.Content)) continue;
                var matched = new List<ZoneDto>();
                foreach (var zone in zones)
                {
                    if (GeometryEngine.PointInRawGeometry(txt.Position, zone.RawGeometry))
                    {
                        matched.Add(zone);
                    }
                }

                if (matched.Count == 1)
                {
                    var target = matched[0];
                    target.TextCandidates ??= new List<string>();
                    if (!target.TextCandidates.Contains(txt.Content))
                    {
                        target.TextCandidates.Add(txt.Content);
                    }
                    if (target.IdentificationSource != "EXTENSION_DICTIONARY_UUID" &&
                        target.IdentificationSource != "CONTAINED_TEXT")
                    {
                        target.Code = txt.Content;
                        target.Metadata.Code = txt.Content;
                        target.IdentificationSource = "CONTAINED_TEXT";
                    }
                }
                else if (matched.Count > 1)
                {
                    foreach (var target in matched)
                    {
                        target.TextCandidates ??= new List<string>();
                        if (!target.TextCandidates.Contains(txt.Content))
                        {
                            target.TextCandidates.Add(txt.Content);
                        }
                    }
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
