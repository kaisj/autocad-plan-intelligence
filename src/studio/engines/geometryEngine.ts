/**
 * Geometry Engine — Exact AutoCAD WCS/UCS/OCS calculations, bulge circular arcs,
 * contours with holes, SVG Y-flip projection, spatial indexing, and intersection checks.
 * Pure TypeScript — zero UI dependencies.
 */
import type {
  BoundingBox,
  CadVertex,
  DrawingUnits,
  EntityGeometry,
  Point2D,
  Point3D,
  RawContour,
  RawGeometry,
  Vector3D,
} from '../schema/types';

export const UNIT_TO_METERS: Record<DrawingUnits, number> = {
  Millimeters: 0.001,
  Centimeters: 0.01,
  Meters: 1,
  Inches: 0.0254,
  Feet: 0.3048,
  Unitless: 1,
};

export const UNIT_ABBREVIATIONS: Record<DrawingUnits, string> = {
  Millimeters: 'mm',
  Centimeters: 'cm',
  Meters: 'm',
  Inches: 'in',
  Feet: 'ft',
  Unitless: 'u',
};

function fmt(n: number): string {
  return Number(n.toFixed(4)).toString();
}

export function hashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function makeDeterministicUuid(seed: string): string {
  const h = hashString(seed) + hashString(seed + ':kjl2');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(0, 12)}`.toLowerCase();
}

export interface BulgeArcParams {
  radius: number;
  arcLength: number;
  segmentSignedArea: number;
  sweepAngleRad: number;
  largeArcFlag: 0 | 1;
  sweepFlagSvg: 0 | 1;
  center: Point2D;
}

/**
 * Exact AutoCAD Bulge mathematics in WCS (+X right, +Y up):
 *   bulge = tan(theta / 4), theta > 0 CCW, theta < 0 CW.
 * When mapped to SVG (svgY = -wcsY): CCW -> sweepFlagSvg 0, CW -> sweepFlagSvg 1.
 */
export function computeBulgeArc(p1: Point2D, p2: Point2D, bulge: number): BulgeArcParams | null {
  if (Math.abs(bulge) < 1e-9) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return null;

  const theta = 4 * Math.atan(bulge);
  const absTheta = Math.abs(theta);
  const sinHalf = Math.sin(absTheta / 2);
  if (sinHalf < 1e-9) return null;

  const radius = chord / (2 * sinHalf);
  const arcLength = radius * absTheta;
  const segmentSignedArea = 0.5 * radius * radius * (theta - Math.sin(theta));

  const mx = (p1.x + p2.x) * 0.5;
  const my = (p1.y + p2.y) * 0.5;
  const cotHalfTheta = (1 - bulge * bulge) / (2 * bulge);
  const center = {
    x: mx - dy * 0.5 * cotHalfTheta,
    y: my + dx * 0.5 * cotHalfTheta,
  };

  return {
    radius,
    arcLength,
    segmentSignedArea,
    sweepAngleRad: theta,
    largeArcFlag: Math.abs(bulge) > 1 ? 1 : 0,
    sweepFlagSvg: bulge > 0 ? 0 : 1,
    center,
  };
}

export function sampleBulgeSegment(p1: Point2D, p2: Point2D, bulge: number, steps = 12): Point2D[] {
  const arc = computeBulgeArc(p1, p2, bulge);
  if (!arc) return [p1, p2];
  const a1 = Math.atan2(p1.y - arc.center.y, p1.x - arc.center.x);
  const pts: Point2D[] = [];
  for (let s = 0; s <= steps; s++) {
    const a = a1 + (arc.sweepAngleRad * s) / steps;
    pts.push({ x: arc.center.x + arc.radius * Math.cos(a), y: arc.center.y + arc.radius * Math.sin(a) });
  }
  return pts;
}

export function contourToSampledPolygon(contour: RawContour, arcSteps = 12): Point2D[] {
  const pts = contour.vertices;
  if (pts.length === 0) return [];
  const out: Point2D[] = [];
  const segCount = contour.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const bulge = p1.bulge ?? 0;
    if (Math.abs(bulge) > 1e-9) {
      const sampled = sampleBulgeSegment(p1, p2, bulge, arcSteps);
      for (let j = 0; j < sampled.length - 1; j++) out.push(sampled[j]);
    } else {
      out.push({ x: p1.x, y: p1.y });
    }
  }
  if (!contour.closed && pts.length > 0) {
    out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
  }
  return out;
}

export function computeContourMetrics(contour: RawContour) {
  const pts = contour.vertices;
  if (pts.length === 0) {
    return {
      signedArea: 0,
      area: 0,
      perimeter: 0,
      centroid: { x: 0, y: 0 },
      bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      hasBulge: false,
    };
  }

  let shoelace2 = 0;
  let cxAcc = 0;
  let cyAcc = 0;
  let arcAreaAcc = 0;
  let perimeter = 0;
  let hasBulge = false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const p of pts) expand(p.x, p.y);
  const segCount = contour.closed ? pts.length : pts.length - 1;

  for (let i = 0; i < segCount; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const bulge = p1.bulge ?? 0;

    if (contour.closed) {
      const cross = p1.x * p2.y - p2.x * p1.y;
      shoelace2 += cross;
      cxAcc += (p1.x + p2.x) * cross;
      cyAcc += (p1.y + p2.y) * cross;
    }

    const arc = computeBulgeArc(p1, p2, bulge);
    if (arc) {
      hasBulge = true;
      perimeter += arc.arcLength;
      if (contour.closed) arcAreaAcc += arc.segmentSignedArea;
      const sampled = sampleBulgeSegment(p1, p2, bulge, 16);
      for (const sp of sampled) expand(sp.x, sp.y);
    } else {
      perimeter += Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }
  }

  const polygonArea = shoelace2 * 0.5;
  const signedArea = contour.closed ? polygonArea + arcAreaAcc : 0;
  const centroid =
    contour.closed && Math.abs(shoelace2) > 1e-6
      ? { x: cxAcc / (3 * shoelace2), y: cyAcc / (3 * shoelace2) }
      : { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };

  return {
    signedArea,
    area: Math.abs(signedArea),
    perimeter,
    centroid,
    bbox: { minX, minY, maxX, maxY },
    hasBulge,
  };
}

export function contourToSvgPath(contour: RawContour): string {
  const pts = contour.vertices;
  if (pts.length === 0) return '';
  let d = `M ${fmt(pts[0].x)} ${fmt(-pts[0].y)}`;
  const segCount = contour.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const bulge = p1.bulge ?? 0;
    const arc = computeBulgeArc(p1, p2, bulge);
    if (arc) {
      d += ` A ${fmt(arc.radius)} ${fmt(arc.radius)} 0 ${arc.largeArcFlag} ${arc.sweepFlagSvg} ${fmt(p2.x)} ${fmt(-p2.y)}`;
    } else {
      d += ` L ${fmt(p2.x)} ${fmt(-p2.y)}`;
    }
  }
  if (contour.closed) d += ' Z';
  return d;
}

export interface AnalyzedGeometry {
  svgPath: string;
  fillRule: 'evenodd' | 'nonzero';
  bbox: BoundingBox;
  centroid: Point2D;
  area: number;
  perimeter: number;
  isClosed: boolean;
  hasBulgeSegments: boolean;
  holeCount: number;
}

export function analyzeRawGeometry(raw: RawGeometry): AnalyzedGeometry {
  if (raw.kind === 'Circle') {
    const { center, radius } = raw;
    const d = [
      `M ${fmt(center.x - radius)} ${fmt(-center.y)}`,
      `A ${fmt(radius)} ${fmt(radius)} 0 1 0 ${fmt(center.x + radius)} ${fmt(-center.y)}`,
      `A ${fmt(radius)} ${fmt(radius)} 0 1 0 ${fmt(center.x - radius)} ${fmt(-center.y)} Z`,
    ].join(' ');
    return {
      svgPath: d,
      fillRule: 'nonzero',
      bbox: { minX: center.x - radius, minY: center.y - radius, maxX: center.x + radius, maxY: center.y + radius },
      centroid: { ...center },
      area: Math.PI * radius * radius,
      perimeter: 2 * Math.PI * radius,
      isClosed: true,
      hasBulgeSegments: true,
      holeCount: 0,
    };
  }

  if (raw.kind === 'Ellipse') {
    const { center, majorRadius: a, minorRadius: b, rotationRad } = raw;
    const pts: CadVertex[] = [];
    const steps = 48;
    const cosR = Math.cos(rotationRad);
    const sinR = Math.sin(rotationRad);
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const lx = a * Math.cos(t);
      const ly = b * Math.sin(t);
      pts.push({ x: center.x + lx * cosR - ly * sinR, y: center.y + lx * sinR + ly * cosR });
    }
    const c: RawContour = { closed: true, vertices: pts };
    const m = computeContourMetrics(c);
    const h = Math.pow(a - b, 2) / Math.max(1e-9, Math.pow(a + b, 2));
    const perim = Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
    return {
      svgPath: contourToSvgPath(c),
      fillRule: 'nonzero',
      bbox: m.bbox,
      centroid: { ...center },
      area: Math.PI * a * b,
      perimeter: perim,
      isClosed: true,
      hasBulgeSegments: false,
      holeCount: 0,
    };
  }

  if (raw.kind === 'Polyline') {
    const c: RawContour = { closed: raw.closed, vertices: raw.vertices };
    const m = computeContourMetrics(c);
    return {
      svgPath: contourToSvgPath(c),
      fillRule: 'nonzero',
      bbox: m.bbox,
      centroid: m.centroid,
      area: m.area,
      perimeter: m.perimeter,
      isClosed: raw.closed,
      hasBulgeSegments: m.hasBulge,
      holeCount: 0,
    };
  }

  // Contours (with optional holes)
  const paths: string[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let outerArea = 0;
  let holeArea = 0;
  let totalPerim = 0;
  let hasBulge = false;
  let holeCount = 0;
  let mainCentroid: Point2D = { x: 0, y: 0 };
  let maxOuter = -1;
  let allClosed = raw.contours.length > 0;

  for (const c of raw.contours) {
    if (!c.closed) allClosed = false;
    const m = computeContourMetrics(c);
    paths.push(contourToSvgPath(c));
    minX = Math.min(minX, m.bbox.minX);
    minY = Math.min(minY, m.bbox.minY);
    maxX = Math.max(maxX, m.bbox.maxX);
    maxY = Math.max(maxY, m.bbox.maxY);
    totalPerim += m.perimeter;
    if (m.hasBulge) hasBulge = true;
    if (c.isHole) {
      holeCount++;
      holeArea += m.area;
    } else {
      outerArea += m.area;
      if (m.area > maxOuter) {
        maxOuter = m.area;
        mainCentroid = m.centroid;
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 1; maxY = 1;
  }

  return {
    svgPath: paths.join(' '),
    fillRule: holeCount > 0 ? 'evenodd' : 'nonzero',
    bbox: { minX, minY, maxX, maxY },
    centroid: mainCentroid,
    area: Math.max(0, outerArea - holeArea),
    perimeter: totalPerim,
    isClosed: allClosed,
    hasBulgeSegments: hasBulge,
    holeCount,
  };
}

/** Transforms a 2D point from UCS to WCS (origin + orthonormal X/Y axes) */
export function ucsToWcs(pt: Point3D, origin: Point3D, xAxis: Vector3D, yAxis: Vector3D, zAxis: Vector3D): Point3D {
  return {
    x: origin.x + pt.x * xAxis.x + pt.y * yAxis.x + pt.z * zAxis.x,
    y: origin.y + pt.x * xAxis.y + pt.y * yAxis.y + pt.z * zAxis.y,
    z: origin.z + pt.x * xAxis.z + pt.y * yAxis.z + pt.z * zAxis.z,
  };
}

/** Converts WCS bounding box to SVG viewBox (Y axis inverted, padding preserving aspect ratio). */
export function wcsBBoxToSvgViewBox(bbox: BoundingBox, paddingRatio = 0.06) {
  const w = Math.max(1, bbox.maxX - bbox.minX);
  const h = Math.max(1, bbox.maxY - bbox.minY);
  const px = w * paddingRatio;
  const py = h * paddingRatio;
  return {
    minX: Number((bbox.minX - px).toFixed(3)),
    minY: Number((-bbox.maxY - py).toFixed(3)),
    width: Number((w + px * 2).toFixed(3)),
    height: Number((h + py * 2).toFixed(3)),
  };
}

export function mergeBBoxes(boxes: BoundingBox[]): BoundingBox {
  if (boxes.length === 0) return { minX: 0, minY: 0, maxX: 120, maxY: 80 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function bboxesOverlap(a: BoundingBox, b: BoundingBox, tolerance = 0): boolean {
  return !(
    a.maxX < b.minX - tolerance ||
    a.minX > b.maxX + tolerance ||
    a.maxY < b.minY - tolerance ||
    a.minY > b.maxY + tolerance
  );
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInRawGeometry(pt: Point2D, raw: RawGeometry): boolean {
  if (raw.kind === 'Circle') {
    return Math.hypot(pt.x - raw.center.x, pt.y - raw.center.y) <= raw.radius;
  }
  if (raw.kind === 'Ellipse') {
    const dx = pt.x - raw.center.x;
    const dy = pt.y - raw.center.y;
    const c = Math.cos(-raw.rotationRad), s = Math.sin(-raw.rotationRad);
    const lx = dx * c - dy * s;
    const ly = dx * s + dy * c;
    return (lx * lx) / Math.max(1e-9, raw.majorRadius ** 2) + (ly * ly) / Math.max(1e-9, raw.minorRadius ** 2) <= 1;
  }
  if (raw.kind === 'Polyline') {
    if (!raw.closed) return false;
    return pointInPolygon(pt, contourToSampledPolygon({ closed: true, vertices: raw.vertices }));
  }
  let inOuter = false;
  let inHole = false;
  for (const contour of raw.contours) {
    if (!contour.closed) continue;
    const poly = contourToSampledPolygon(contour);
    if (pointInPolygon(pt, poly)) {
      if (contour.isHole) inHole = true;
      else inOuter = true;
    }
  }
  return inOuter && !inHole;
}

/** Proper segment intersection test returning intersection point (excluding touching endpoints if strict). */
export function segmentIntersection(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
  endpointTolerance = 0.05
): Point2D | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-9) return null;

  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  const u = ((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    const ix = a1.x + t * dax;
    const iy = a1.y + t * day;
    const nearA = Math.hypot(ix - a1.x, iy - a1.y) < endpointTolerance || Math.hypot(ix - a2.x, iy - a2.y) < endpointTolerance;
    const nearB = Math.hypot(ix - b1.x, iy - b1.y) < endpointTolerance || Math.hypot(ix - b2.x, iy - b2.y) < endpointTolerance;
    if (nearA && nearB) return null; // shared junction node is valid, not a crossing conflict
    return { x: ix, y: iy };
  }
  return null;
}

export function polylineLength(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return sum;
}

export function samplePointAlongPolyline(pts: Point2D[], progress01: number): { point: Point2D; angleRad: number } {
  if (pts.length === 0) return { point: { x: 0, y: 0 }, angleRad: 0 };
  if (pts.length === 1) return { point: pts[0], angleRad: 0 };
  const clamped = Math.max(0, Math.min(1, progress01));
  const total = polylineLength(pts);
  if (total < 1e-9) return { point: pts[0], angleRad: 0 };
  const target = clamped * total;
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (acc + segLen >= target || i === pts.length - 2) {
      const local = segLen > 1e-9 ? (target - acc) / segLen : 0;
      return {
        point: { x: p1.x + (p2.x - p1.x) * local, y: p1.y + (p2.y - p1.y) * local },
        angleRad: Math.atan2(p2.y - p1.y, p2.x - p1.x),
      };
    }
    acc += segLen;
  }
  return { point: pts[pts.length - 1], angleRad: 0 };
}

/** Lightweight uniform-grid spatial index for fast bbox queries across thousands of entities. */
export class SpatialIndex<T extends { id: string; bbox: BoundingBox }> {
  private readonly cellSize: number;
  private readonly buckets = new Map<string, T[]>();

  constructor(cellSize = 20) {
    this.cellSize = Math.max(1, cellSize);
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  insert(item: T): void {
    const x0 = Math.floor(item.bbox.minX / this.cellSize);
    const y0 = Math.floor(item.bbox.minY / this.cellSize);
    const x1 = Math.floor(item.bbox.maxX / this.cellSize);
    const y1 = Math.floor(item.bbox.maxY / this.cellSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const k = this.key(cx, cy);
        const list = this.buckets.get(k);
        if (list) list.push(item);
        else this.buckets.set(k, [item]);
      }
    }
  }

  build(items: T[]): void {
    this.buckets.clear();
    for (const item of items) this.insert(item);
  }

  queryBBox(bbox: BoundingBox, tolerance = 0): T[] {
    const seen = new Set<string>();
    const results: T[] = [];
    const x0 = Math.floor((bbox.minX - tolerance) / this.cellSize);
    const y0 = Math.floor((bbox.minY - tolerance) / this.cellSize);
    const x1 = Math.floor((bbox.maxX + tolerance) / this.cellSize);
    const y1 = Math.floor((bbox.maxY + tolerance) / this.cellSize);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const list = this.buckets.get(this.key(cx, cy));
        if (!list) continue;
        for (const item of list) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          if (bboxesOverlap(item.bbox, bbox, tolerance)) results.push(item);
        }
      }
    }
    return results;
  }
}

export function createEntityGeometry(input: {
  id?: string;
  appUuid?: string;
  dwgHandle: string;
  drawingId: string;
  levelId: string;
  layerId: string;
  entityType: EntityGeometry['entityType'];
  rawGeometry: RawGeometry;
  unitToMeters?: number;
  aciColor?: number;
  trueColorHex?: string;
  elevation?: number;
  syncStatus?: EntityGeometry['syncStatus'];
  textValue?: string;
  labelVariant?: EntityGeometry['labelVariant'];
  labelSize?: number;
  strokeWidth?: number;
  dashArray?: string;
  opacity?: number;
}): EntityGeometry {
  const factor = input.unitToMeters ?? 1;
  const analyzed = analyzeRawGeometry(input.rawGeometry);
  const id = input.id ?? `geom-${input.drawingId}-${input.dwgHandle}`;
  const appUuid = input.appUuid ?? makeDeterministicUuid(`${input.drawingId}:${input.dwgHandle}`);
  return {
    id,
    appUuid,
    dwgHandle: input.dwgHandle,
    drawingId: input.drawingId,
    levelId: input.levelId,
    layerId: input.layerId,
    entityType: input.entityType,
    sourceCoordinateSystem: 'WCS',
    elevation: input.elevation ?? 0,
    normal: { x: 0, y: 0, z: 1 },
    aciColor: input.aciColor ?? 7,
    trueColorHex: input.trueColorHex ?? '#64748B',
    isClosed: analyzed.isClosed,
    hasBulgeSegments: analyzed.hasBulgeSegments,
    holeCount: analyzed.holeCount,
    rawGeometry: input.rawGeometry,
    svgPath: analyzed.svgPath,
    fillRule: analyzed.fillRule,
    bbox: analyzed.bbox,
    centroid: analyzed.centroid,
    nativeArea: Number(analyzed.area.toFixed(4)),
    nativePerimeter: Number(analyzed.perimeter.toFixed(4)),
    areaMeters2: Number((analyzed.area * factor * factor).toFixed(3)),
    perimeterMeters: Number((analyzed.perimeter * factor).toFixed(3)),
    sourceHash: hashString(JSON.stringify(input.rawGeometry)),
    syncStatus: input.syncStatus ?? 'ACTIVE',
    textValue: input.textValue,
    labelVariant: input.labelVariant,
    labelSize: input.labelSize,
    strokeWidth: input.strokeWidth,
    dashArray: input.dashArray,
    opacity: input.opacity,
  };
}
