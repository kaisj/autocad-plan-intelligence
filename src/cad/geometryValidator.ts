import type { RawGeometry } from '../types/cad';
import { analyzeRawGeometry, computeBulgeArc, pointInRawGeometry, UNIT_TO_METERS } from './geometryEngine';

export interface GeometryValidationCase {
  id: string;
  name: string;
  entityType: string;
  expectedArea: number;
  computedArea: number;
  areaError: number;
  expectedPerimeter: number;
  computedPerimeter: number;
  perimeterError: number;
  tolerance: number;
  passed: boolean;
  notes: string;
}

export function runGeometryValidationSuite(): GeometryValidationCase[] {
  const tol = 1e-3;
  const cases: Array<{
    id: string;
    name: string;
    entityType: string;
    raw: RawGeometry;
    expectedArea: number;
    expectedPerimeter: number;
    notes: string;
    unitScale?: number;
  }> = [
    {
      id: 'VAL-01',
      name: 'Axis-Aligned Rectangle (25m × 12m)',
      entityType: 'LWPOLYLINE',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 25, y: 0 },
              { x: 25, y: 12 },
              { x: 0, y: 12 },
            ],
          },
        ],
      },
      expectedArea: 300,
      expectedPerimeter: 74,
      notes: 'Baseline shoelace area and Euclidean perimeter.',
    },
    {
      id: 'VAL-02',
      name: 'Concave L-Shaped Polygon',
      entityType: 'LWPOLYLINE',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 20, y: 0 },
              { x: 20, y: 8 },
              { x: 8, y: 8 },
              { x: 8, y: 18 },
              { x: 0, y: 18 },
            ],
          },
        ],
      },
      expectedArea: 240,
      expectedPerimeter: 76,
      notes: 'Verifies non-convex vertex winding and zero triangulation drift.',
    },
    {
      id: 'VAL-03',
      name: 'Hatch with Internal Courtyard Island Hole',
      entityType: 'HATCH (Outer + Island)',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            isHole: false,
            vertices: [
              { x: 0, y: 0 },
              { x: 40, y: 0 },
              { x: 40, y: 30 },
              { x: 0, y: 30 },
            ],
          },
          {
            closed: true,
            isHole: true,
            vertices: [
              { x: 10, y: 10 },
              { x: 10, y: 20 },
              { x: 25, y: 20 },
              { x: 25, y: 10 },
            ],
          },
        ],
      },
      expectedArea: 1200 - 150,
      expectedPerimeter: 140 + 50,
      notes: 'Hole area (150 m²) subtracted; inner boundary included in total perimeter.',
    },
    {
      id: 'VAL-04',
      name: 'Stadium / Pill Contour (2 Semicircle Bulges, bulge = +1)',
      entityType: 'LWPOLYLINE (Bulge)',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 20, y: 0, bulge: 1 },
              { x: 20, y: 10 },
              { x: 0, y: 10, bulge: 1 },
            ],
          },
        ],
      },
      expectedArea: 20 * 10 + Math.PI * 5 * 5,
      expectedPerimeter: 40 + 2 * Math.PI * 5,
      notes: 'Exact analytical circular segment correction for 180° bulges.',
    },
    {
      id: 'VAL-05',
      name: 'Concave Quarter-Circle Bulge (bulge = -tan(π/8))',
      entityType: 'LWPOLYLINE (Negative Bulge)',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 10, y: 0 },
              { x: 10, y: 10, bulge: -Math.tan(Math.PI / 8) },
              { x: 0, y: 10 },
            ],
          },
        ],
      },
      expectedArea: 100 - 0.5 * 50 * (Math.PI / 2 - 1), // wait: chord = 10, R = 10/sqrt(2), seg = 0.5 * 50 * (pi/2 - 1)
      expectedPerimeter: 30 + (10 / Math.SQRT2) * (Math.PI / 2),
      notes: 'Negative bulge curves inward, subtracting circular segment area.',
    },
    {
      id: 'VAL-06',
      name: 'Native Circle (R = 12.00m)',
      entityType: 'CIRCLE',
      raw: {
        kind: 'Circle',
        center: { x: 50, y: 50 },
        radius: 12,
      },
      expectedArea: Math.PI * 144,
      expectedPerimeter: 24 * Math.PI,
      notes: 'Exact πr² and 2πr evaluation.',
    },
    {
      id: 'VAL-07',
      name: 'Rotated Ellipse (a=15m, b=9m, θ=0.25 rad)',
      entityType: 'ELLIPSE',
      raw: {
        kind: 'Ellipse',
        center: { x: 84, y: 64 },
        majorRadius: 15,
        minorRadius: 9,
        rotationRad: 0.25,
      },
      expectedArea: Math.PI * 15 * 9,
      expectedPerimeter: 76.5810,
      notes: 'Area exact πab; perimeter via Ramanujan II approximation.',
    },
    {
      id: 'VAL-08',
      name: 'Millimeter Drawing Unit Conversion (5000mm × 4000mm → 20m²)',
      entityType: 'LWPOLYLINE (Millimeters)',
      raw: {
        kind: 'Contours',
        contours: [
          {
            closed: true,
            vertices: [
              { x: 0, y: 0 },
              { x: 5000, y: 0 },
              { x: 5000, y: 4000 },
              { x: 0, y: 4000 },
            ],
          },
        ],
      },
      expectedArea: 20,
      expectedPerimeter: 18,
      unitScale: UNIT_TO_METERS.Millimeters,
      notes: 'Explicit Millimeters ($INSUNITS=4) to Meters conversion factor 0.001.',
    },
  ];

  const results: GeometryValidationCase[] = cases.map((c) => {
    const res = analyzeRawGeometry(c.raw);
    const scale = c.unitScale ?? 1;
    const computedArea = res.area * scale * scale;
    const computedPerimeter = res.perimeter * scale;
    const areaError = Math.abs(computedArea - c.expectedArea);
    const perimeterError = Math.abs(computedPerimeter - c.expectedPerimeter);
    return {
      id: c.id,
      name: c.name,
      entityType: c.entityType,
      expectedArea: Number(c.expectedArea.toFixed(4)),
      computedArea: Number(computedArea.toFixed(4)),
      areaError: Number(areaError.toFixed(6)),
      expectedPerimeter: Number(c.expectedPerimeter.toFixed(4)),
      computedPerimeter: Number(computedPerimeter.toFixed(4)),
      perimeterError: Number(perimeterError.toFixed(6)),
      tolerance: tol,
      passed: areaError <= tol && perimeterError <= 0.02,
      notes: c.notes,
    };
  });

  // Additional verification: Point-in-Polygon Hole Exclusion & Bulge SVG Sweep Flag
  const holeRaw = cases[2].raw;
  const insideRing = pointInRawGeometry({ x: 5, y: 5 }, holeRaw);
  const insideHole = pointInRawGeometry({ x: 15, y: 15 }, holeRaw);
  const bulgeCheck = computeBulgeArc({ x: 0, y: 0 }, { x: 10, y: 0 }, 1);

  results.push({
    id: 'VAL-09',
    name: 'Point-in-Polygon & Hatch Island Exclusion',
    entityType: 'TOPOLOGY',
    expectedArea: 1,
    computedArea: insideRing && !insideHole ? 1 : 0,
    areaError: insideRing && !insideHole ? 0 : 1,
    expectedPerimeter: bulgeCheck?.sweepFlagSvg === 0 ? 1 : 0,
    computedPerimeter: bulgeCheck?.sweepFlagSvg === 0 ? 1 : 0,
    perimeterError: 0,
    tolerance: 0,
    passed: insideRing && !insideHole && bulgeCheck?.sweepFlagSvg === 0,
    notes: 'Confirms point inside island hole is excluded and CCW WCS bulge maps to SVG sweep=0.',
  });

  return results;
}
