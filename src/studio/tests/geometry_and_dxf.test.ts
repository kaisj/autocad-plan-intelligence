import { describe, expect, it } from 'vitest';
import {
  computeBulgeArc,
  computeContourMetrics,
  contourToSvgPath,
  segmentIntersection,
  SpatialIndex,
  UNIT_TO_METERS,
  wcsBBoxToSvgViewBox,
} from '../engines/geometryEngine';
import { importDxfFile, inspectDxfFile } from '../engines/dxfParser';

describe('geometryEngine', () => {
  it('converts AutoCAD drawing units accurately to meters', () => {
    expect(UNIT_TO_METERS.Millimeters).toBe(0.001);
    expect(UNIT_TO_METERS.Centimeters).toBe(0.01);
    expect(UNIT_TO_METERS.Meters).toBe(1);
    expect(UNIT_TO_METERS.Inches).toBeCloseTo(0.0254, 6);
    expect(UNIT_TO_METERS.Feet).toBeCloseTo(0.3048, 6);
  });

  it('computes exact semicircle bulge arc geometry and SVG Y-inverted sweep', () => {
    const arc = computeBulgeArc({ x: 0, y: 0 }, { x: 10, y: 0 }, 1);
    expect(arc).not.toBeNull();
    expect(arc!.radius).toBeCloseTo(5, 6);
    expect(arc!.arcLength).toBeCloseTo(5 * Math.PI, 5);
    expect(arc!.segmentSignedArea).toBeCloseTo(0.5 * Math.PI * 25, 5);
    expect(arc!.sweepFlagSvg).toBe(0);
    expect(arc!.largeArcFlag).toBe(0);

    const svgPath = contourToSvgPath({
      closed: true,
      vertices: [
        { x: 0, y: 0, bulge: 1 },
        { x: 10, y: 0, bulge: 0 },
      ],
    });
    expect(svgPath).toContain('A 5');
  });

  it('converts WCS bbox to SVG Y-inverted viewBox', () => {
    const vb = wcsBBoxToSvgViewBox({ minX: 0, minY: 10, maxX: 100, maxY: 60 }, 0);
    expect(vb.width).toBe(100);
    expect(vb.height).toBe(50);
    expect(vb.minY).toBe(-60);
  });

  it('computes closed rectangle contour area & perimeter', () => {
    const m = computeContourMetrics({
      closed: true,
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: 10, y: 0, bulge: 0 },
        { x: 10, y: 20, bulge: 0 },
        { x: 0, y: 20, bulge: 0 },
      ],
    });
    expect(m.area).toBeCloseTo(200, 4);
    expect(m.perimeter).toBeCloseTo(60, 4);
  });

  it('detects line segment intersection accurately', () => {
    const pt = segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 });
    expect(pt).not.toBeNull();
    expect(pt!.x).toBeCloseTo(5, 6);
    expect(pt!.y).toBeCloseTo(5, 6);
  });

  it('indexes and queries spatial bounding boxes', () => {
    const idx = new SpatialIndex(10);
    idx.build([
      { id: 'a', bbox: { minX: 0, minY: 0, maxX: 5, maxY: 5 } },
      { id: 'b', bbox: { minX: 50, minY: 50, maxX: 60, maxY: 60 } },
    ]);
    const hits = idx.queryBBox({ minX: 2, minY: 2, maxX: 4, maxY: 4 });
    expect(hits.map((h) => h.id)).toEqual(['a']);
  });
});

describe('dxfParser (multi-level)', () => {
  const sampleDxf = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$INSUNITS', '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '5', '1A', '8', 'L0_HALL', '70', '1',
    '10', '0', '20', '0',
    '10', '20', '20', '0',
    '10', '20', '20', '10',
    '10', '0', '20', '10',
    '0', 'LWPOLYLINE', '5', '2B', '8', 'L1_GATES', '70', '1',
    '10', '0', '20', '0',
    '10', '30', '20', '0',
    '10', '30', '20', '10',
    '10', '0', '20', '10',
    '0', 'TEXT', '5', '3C', '8', 'L0_HALL', '10', '10', '20', '5', '1', 'Hall Principal',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  it('inspects layers, texts and units before import', () => {
    const info = inspectDxfFile(sampleDxf, 'terminal.dxf');
    expect(info.detectedUnits).toBe('Meters');
    expect(info.closedContourCount).toBe(2);
    expect(info.textCount).toBe(1);
    expect(info.layers.map((l) => l.name)).toContain('L0_HALL');
    expect(info.layers.map((l) => l.name)).toContain('L1_GATES');
  });

  it('imports single DXF split across multiple levels by layer mapping with offset', () => {
    const res = importDxfFile(sampleDxf, 'terminal.dxf', {
      targetLevelId: 'lvl-0',
      mode: 'SPLIT_BY_LAYER_MAP',
      layerToLevelMap: { L0_HALL: 'lvl-0', L1_GATES: 'lvl-1' },
      excludedLayers: [],
      originOffset: { x: 5, y: 0 },
    });
    expect(res.geometries).toHaveLength(2);
    expect(res.geometries.find((g) => g.dwgHandle === '1A')?.levelId).toBe('lvl-0');
    expect(res.geometries.find((g) => g.dwgHandle === '2B')?.levelId).toBe('lvl-1');
    expect(res.geometries.find((g) => g.dwgHandle === '1A')?.areaMeters2).toBeCloseTo(200, 3);
    expect(res.geometries.find((g) => g.dwgHandle === '2B')?.areaMeters2).toBeCloseTo(300, 3);
    expect(res.geometries[0].bbox.minX).toBe(5);
  });
});
