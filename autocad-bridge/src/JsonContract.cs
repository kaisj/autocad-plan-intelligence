using System;
using System.Collections.Generic;

namespace Kjl.AutoCadBridge
{
    public enum BridgeSafetyMode
    {
        READ_ONLY,
        CONTROLLED_SYNC,
        ADVANCED_SYNC
    }

    public class Point2DDto
    {
        public double X { get; set; }
        public double Y { get; set; }
    }

    public class CadVertexDto
    {
        public double X { get; set; }
        public double Y { get; set; }
        public double Bulge { get; set; }
    }

    public class RawContourDto
    {
        public bool Closed { get; set; }
        public bool IsHole { get; set; }
        public List<CadVertexDto> Vertices { get; set; } = new();
    }

    public class RawGeometryDto
    {
        public string Kind { get; set; } = "Contours"; // Contours | Circle | Ellipse
        public List<RawContourDto>? Contours { get; set; }
        public Point2DDto? Center { get; set; }
        public double? Radius { get; set; }
        public double? MajorRadius { get; set; }
        public double? MinorRadius { get; set; }
        public double? RotationRad { get; set; }
    }

    public class BoundingBoxDto
    {
        public double MinX { get; set; }
        public double MinY { get; set; }
        public double MaxX { get; set; }
        public double MaxY { get; set; }
    }

    public class ViewBoxDto
    {
        public double MinX { get; set; }
        public double MinY { get; set; }
        public double Width { get; set; }
        public double Height { get; set; }
    }

    public class ZoneMetadataDto
    {
        public string Uuid { get; set; } = "";
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
        public string Category { get; set; } = "";
        public string Lot { get; set; } = "";
        public string Status { get; set; } = "NOT_STARTED";
        public double Progress { get; set; }
        public string Contractor { get; set; } = "";
        public string StartDate { get; set; } = "";
        public string EndDate { get; set; } = "";
        public string? ActualEndDate { get; set; }
        public string Observations { get; set; } = "";
        public string? CustomColor { get; set; }
        public string? Phase { get; set; }
        public int Revision { get; set; } = 1;
        public string Fingerprint { get; set; } = "";
    }

    public class SvgPathDto
    {
        public string Type { get; set; } = "Path";
        public string D { get; set; } = "";
        public string FillRule { get; set; } = "nonzero";
    }

    public class ZoneDto
    {
        public string Uuid { get; set; } = "";
        public string Handle { get; set; } = "";
        public string EntityType { get; set; } = "";
        public string Layer { get; set; } = "";
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
        public double Area { get; set; }
        public double Perimeter { get; set; }
        public double NativeArea { get; set; }
        public double NativePerimeter { get; set; }
        public string MeasurementUnit { get; set; } = "m";
        public double Elevation { get; set; }
        public bool IsClosed { get; set; }
        public bool HasBulgeSegments { get; set; }
        public int HoleCount { get; set; }
        public string IdentificationSource { get; set; } = "EXTENSION_DICTIONARY_UUID";
        public int AciColor { get; set; }
        public string TrueColorHex { get; set; } = "#64748B";
        public Point2DDto Centroid { get; set; } = new();
        public BoundingBoxDto BoundingBox { get; set; } = new();
        public RawGeometryDto RawGeometry { get; set; } = new();
        public SvgPathDto Geometry { get; set; } = new();
        public ZoneMetadataDto Metadata { get; set; } = new();
        public int Revision { get; set; } = 1;
        public string Fingerprint { get; set; } = "";
        public string UpdatedAt { get; set; } = DateTime.UtcNow.ToString("O");
        public string UpdatedBy { get; set; } = "AutoCAD";
        public string SyncState { get; set; } = "SYNCED";
        public List<string>? TextCandidates { get; set; }
    }

    public class LayerDto
    {
        public string Name { get; set; } = "";
        public string Category { get; set; } = "";
        public string ColorHex { get; set; } = "#64748B";
        public int AciColor { get; set; } = 7;
        public bool Visible { get; set; } = true;
        public bool Locked { get; set; }
        public bool Frozen { get; set; }
        public bool IsBackground { get; set; }
        public int EntityCount { get; set; }
    }

    public class DiagnosticDto
    {
        public string Id { get; set; } = Guid.NewGuid().ToString("N");
        public string Severity { get; set; } = "info";
        public string Code { get; set; } = "";
        public string Message { get; set; } = "";
        public string? Handle { get; set; }
        public string? Layer { get; set; }
        public string Timestamp { get; set; } = DateTime.UtcNow.ToString("O");
    }

    public class DocumentInfoDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Units { get; set; } = "Meters";
        public double UnitToMetersFactor { get; set; } = 1.0;
        public string CoordinateSystem { get; set; } = "WCS";
        public int Revision { get; set; } = 1;
        public string ExtractedAt { get; set; } = DateTime.UtcNow.ToString("O");
        public string SourceType { get; set; } = "LIVE_AUTOCAD";
    }

    public class BackgroundEntityDto
    {
        public string Id { get; set; } = "";
        public string Handle { get; set; } = "";
        public string EntityType { get; set; } = "";
        public string Layer { get; set; } = "";
        public string Stroke { get; set; } = "#64748B";
        public string? Fill { get; set; }
        public double StrokeWidth { get; set; } = 0.8;
        public string? DashArray { get; set; }
        public double Opacity { get; set; } = 0.75;
        public string D { get; set; } = "";
        public string? Label { get; set; }
        public Point2DDto? LabelPosition { get; set; }
        public double? LabelSize { get; set; }
        public string? LabelColor { get; set; }
    }

    public class PlanDocumentDto
    {
        public string SchemaVersion { get; set; } = "1.0";
        public string ProjectId { get; set; } = "AUTOCAD-ACTIVE";
        public string ProjectName { get; set; } = "";
        public DocumentInfoDto Document { get; set; } = new();
        public BoundingBoxDto BoundingBox { get; set; } = new();
        public ViewBoxDto ViewBox { get; set; } = new();
        public List<LayerDto> Layers { get; set; } = new();
        public List<ZoneDto> Zones { get; set; } = new();
        public List<BackgroundEntityDto> BackgroundEntities { get; set; } = new();
        public List<DiagnosticDto> Diagnostics { get; set; } = new();
    }

    public class PlanDeltaDto
    {
        public string DocumentId { get; set; } = "";
        public string DocumentName { get; set; } = "";
        public int DocumentRevision { get; set; } = 1;
        public string Reason { get; set; } = "AUTOCAD_DELTA";
        public string Timestamp { get; set; } = DateTime.UtcNow.ToString("O");
        public List<ZoneDto> AddedZones { get; set; } = new();
        public List<ZoneDto> UpdatedZones { get; set; } = new();
        public List<string> RemovedZoneUuids { get; set; } = new();
        public List<string> RemovedHandles { get; set; } = new();
        public List<BackgroundEntityDto> UpdatedBackgroundEntities { get; set; } = new();
        public List<string> RemovedBackgroundHandles { get; set; } = new();
        public int TotalZones { get; set; }
    }
}
