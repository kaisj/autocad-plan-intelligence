using System;
using System.Globalization;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;

namespace Kjl.AutoCadBridge
{
    public static class GeometryEngine
    {
        public static (string UnitName, string Abbreviation, double ToMetersFactor) ResolveUnits(Database db)
        {
            return db.Insunits switch
            {
                UnitsValue.Millimeters => ("Millimeters", "mm", 0.001),
                UnitsValue.Centimeters => ("Centimeters", "cm", 0.01),
                UnitsValue.Meters => ("Meters", "m", 1.0),
                UnitsValue.Inches => ("Inches", "in", 0.0254),
                UnitsValue.Feet => ("Feet", "ft", 0.3048),
                _ => ("Unitless", "units", 1.0)
            };
        }

        public static Point2d ToWcs2D(Point3d pt, Matrix3d ocsToWcs)
        {
            var wcs = pt.TransformBy(ocsToWcs);
            return new Point2d(wcs.X, wcs.Y);
        }

        public static (double Radius, double ArcLength, double SegmentSignedArea, int LargeArcFlag, int SweepFlagSvg) ComputeBulgeArc(
            Point2DDto p1,
            Point2DDto p2,
            double bulge)
        {
            double dx = p2.X - p1.X;
            double dy = p2.Y - p1.Y;
            double chord = Math.Sqrt(dx * dx + dy * dy);
            double theta = 4.0 * Math.Atan(bulge);
            double absTheta = Math.Abs(theta);
            double sinHalf = Math.Sin(absTheta / 2.0);
            double radius = chord / (2.0 * sinHalf);
            double arcLength = radius * absTheta;
            double segmentArea = 0.5 * radius * radius * (theta - Math.Sin(theta));

            int largeArc = Math.Abs(bulge) > 1.0 ? 1 : 0;
            // WCS (+Y up) CCW (bulge > 0) converts to SVG (+Y down) CCW (sweep = 0)
            int sweepSvg = bulge > 0 ? 0 : 1;

            return (radius, arcLength, segmentArea, largeArc, sweepSvg);
        }

        public static bool PointInPolygon(Point2DDto pt, List<CadVertexDto> vertices)
        {
            bool inside = false;
            int count = vertices.Count;
            for (int i = 0, j = count - 1; i < count; j = i++)
            {
                double xi = vertices[i].X, yi = vertices[i].Y;
                double xj = vertices[j].X, yj = vertices[j].Y;
                bool intersect = ((yi > pt.Y) != (yj > pt.Y)) &&
                                 (pt.X < (xj - xi) * (pt.Y - yi) / (yj - yi + 1e-12) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }

        public static (double Area, double Perimeter, BoundingBoxDto Bounds) ComputeContoursMetrics(List<RawContourDto> contours)
        {
            double totalArea = 0.0;
            double totalPerim = 0.0;
            double minX = double.PositiveInfinity, minY = double.PositiveInfinity;
            double maxX = double.NegativeInfinity, maxY = double.NegativeInfinity;

            foreach (var c in contours)
            {
                if (c.Vertices.Count == 0) continue;
                foreach (var v in c.Vertices)
                {
                    if (v.X < minX) minX = v.X;
                    if (v.Y < minY) minY = v.Y;
                    if (v.X > maxX) maxX = v.X;
                    if (v.Y > maxY) maxY = v.Y;
                }

                if (c.Vertices.Count < 2) continue;
                double signedArea = 0.0;
                double perim = 0.0;
                int segCount = c.Closed ? c.Vertices.Count : c.Vertices.Count - 1;

                for (int i = 0; i < segCount; i++)
                {
                    var p1 = c.Vertices[i];
                    var p2 = c.Vertices[(i + 1) % c.Vertices.Count];
                    signedArea += (p1.X * p2.Y - p2.X * p1.Y) * 0.5;

                    if (Math.Abs(p1.Bulge) > 1e-9)
                    {
                        var arc = ComputeBulgeArc(
                            new Point2DDto { X = p1.X, Y = p1.Y },
                            new Point2DDto { X = p2.X, Y = p2.Y },
                            p1.Bulge);
                        signedArea += arc.SegmentSignedArea;
                        perim += arc.ArcLength;
                    }
                    else
                    {
                        double dx = p2.X - p1.X;
                        double dy = p2.Y - p1.Y;
                        perim += Math.Sqrt(dx * dx + dy * dy);
                    }
                }

                double absArea = Math.Abs(signedArea);
                totalArea += c.IsHole ? -absArea : absArea;
                totalPerim += perim;
            }

            if (double.IsInfinity(minX))
            {
                minX = 0; minY = 0; maxX = 0; maxY = 0;
            }

            return (
                Math.Max(0.0, totalArea),
                totalPerim,
                new BoundingBoxDto { MinX = minX, MinY = minY, MaxX = maxX, MaxY = maxY }
            );
        }
    }

    public static class SvgConverter
    {
        private static string Fmt(double v) => Math.Round(v, 4).ToString(CultureInfo.InvariantCulture);

        public static SvgPathDto ConvertContours(List<RawContourDto> contours)
        {
            var segments = new List<string>();
            int holes = 0;

            foreach (var c in contours)
            {
                if (c.IsHole) holes++;
                if (c.Vertices.Count == 0) continue;

                segments.Add($"M {Fmt(c.Vertices[0].X)} {Fmt(-c.Vertices[0].Y)}");
                int segCount = c.Closed ? c.Vertices.Count : c.Vertices.Count - 1;

                for (int i = 0; i < segCount; i++)
                {
                    var p1 = c.Vertices[i];
                    var p2 = c.Vertices[(i + 1) % c.Vertices.Count];

                    if (Math.Abs(p1.Bulge) > 1e-9)
                    {
                        var arc = GeometryEngine.ComputeBulgeArc(
                            new Point2DDto { X = p1.X, Y = p1.Y },
                            new Point2DDto { X = p2.X, Y = p2.Y },
                            p1.Bulge);
                        segments.Add($"A {Fmt(arc.Radius)} {Fmt(arc.Radius)} 0 {arc.LargeArcFlag} {arc.SweepFlagSvg} {Fmt(p2.X)} {Fmt(-p2.Y)}");
                    }
                    else
                    {
                        segments.Add($"L {Fmt(p2.X)} {Fmt(-p2.Y)}");
                    }
                }

                if (c.Closed) segments.Add("Z");
            }

            return new SvgPathDto
            {
                Type = "Path",
                D = string.Join(" ", segments),
                FillRule = holes > 0 ? "evenodd" : "nonzero"
            };
        }

        public static SvgPathDto ConvertCircle(double cx, double cy, double r)
        {
            double svgY = -cy;
            string d = $"M {Fmt(cx - r)} {Fmt(svgY)} A {Fmt(r)} {Fmt(r)} 0 1 0 {Fmt(cx + r)} {Fmt(svgY)} A {Fmt(r)} {Fmt(r)} 0 1 0 {Fmt(cx - r)} {Fmt(svgY)} Z";
            return new SvgPathDto { Type = "Path", D = d, FillRule = "nonzero" };
        }
    }
}
