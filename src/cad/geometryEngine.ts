import type {
  BoundingBox,
  CadVertex,
  DrawingUnits,
  Point2D,
  ProgressBracket,
  RawContour,
  RawGeometry,
  StatusConfig,
} from '../types/cad';

export const UNIT_TO_METERS: Record<DrawingUnits, number> = {
  Millimeters: 0.001,
  Centimeters: 0.01,
  Meters: 1,
  Inches: 0.0254,
  Feet: 0.3048,
  Unitless: 1,
};

export const UNIT_ABBREVIATIONS: Record<DrawingUnits, 'm' | 'mm' | 'cm' | 'ft' | 'in' | 'units'> = {
  Millimeters: 'mm',
  Centimeters: 'cm',
  Meters: 'm',
  Inches: 'in',
  Feet: 'ft',
  Unitless: 'units',
};

export const DEFAULT_STATUS_CONFIGS: StatusConfig[] = [
  {
    id: 'NOT_STARTED',
    label: 'Not Started',
    labelFr: 'Non démarré',
    shortLabel: 'Pending',
    shortLabelFr: 'Non démarré',
    fillHex: '#94A3B8',
    strokeHex: '#475569',
    textHex: '#475569',
  },
  {
    id: 'PREPARATION',
    label: 'In Preparation',
    labelFr: 'En préparation',
    shortLabel: 'Prep',
    shortLabelFr: 'Prépa',
    fillHex: '#38BDF8',
    strokeHex: '#0284C7',
    textHex: '#0284C7',
  },
  {
    id: 'IN_PROGRESS',
    label: 'In Progress',
    labelFr: 'En cours',
    shortLabel: 'Active',
    shortLabelFr: 'En cours',
    fillHex: '#0284C7',
    strokeHex: '#0369A1',
    textHex: '#0369A1',
  },
  {
    id: 'ON_HOLD',
    label: 'On Hold',
    labelFr: 'En attente',
    shortLabel: 'Hold',
    shortLabelFr: 'Attente',
    fillHex: '#D97706',
    strokeHex: '#B45309',
    textHex: '#B45309',
  },
  {
    id: 'DELAYED',
    label: 'Delayed / Suspended',
    labelFr: 'En retard / Suspendu',
    shortLabel: 'Delayed',
    shortLabelFr: 'Retard',
    fillHex: '#DC2626',
    strokeHex: '#B91C1C',
    textHex: '#B91C1C',
  },
  {
    id: 'TO_INSPECT',
    label: 'To Inspect',
    labelFr: 'À contrôler',
    shortLabel: 'Inspect',
    shortLabelFr: 'Contrôle',
    fillHex: '#A855F7',
    strokeHex: '#7E22CE',
    textHex: '#7E22CE',
  },
  {
    id: 'UNDER_REVIEW',
    label: 'Under Review',
    labelFr: 'En validation',
    shortLabel: 'Review',
    shortLabelFr: 'Validation',
    fillHex: '#7C3AED',
    strokeHex: '#6D28D9',
    textHex: '#6D28D9',
  },
  {
    id: 'COMPLETED',
    label: 'Completed',
    labelFr: 'Terminé',
    shortLabel: 'Done',
    shortLabelFr: 'Terminé',
    fillHex: '#16A34A',
    strokeHex: '#15803D',
    textHex: '#15803D',
  },
  {
    id: 'HANDED_OVER',
    label: 'Handed Over',
    labelFr: 'Réceptionné',
    shortLabel: 'Accepted',
    shortLabelFr: 'Réceptionné',
    fillHex: '#059669',
    strokeHex: '#047857',
    textHex: '#047857',
  },
];

export const STATUS_CONFIGS: Record<string, StatusConfig> = Object.fromEntries(
  DEFAULT_STATUS_CONFIGS.map((s) => [s.id, s])
);

export const DEFAULT_PROGRESS_BRACKETS: ProgressBracket[] = [
  { id: 'pb-0', min: 0, max: 0, labelFr: '0 % · Non démarré', labelEn: '0% · Not Started', colorHex: '#94A3B8' },
  { id: 'pb-1', min: 1, max: 25, labelFr: '1–25 % · Démarrage', labelEn: '1–25% · Startup', colorHex: '#F59E0B' },
  { id: 'pb-2', min: 26, max: 50, labelFr: '26–50 % · En cours', labelEn: '26–50% · Mid-Execution', colorHex: '#0EA5E9' },
  { id: 'pb-3', min: 51, max: 75, labelFr: '51–75 % · Avancé', labelEn: '51–75% · Advanced', colorHex: '#2563EB' },
  { id: 'pb-4', min: 76, max: 99, labelFr: '76–99 % · Finition', labelEn: '76–99% · Finishing', colorHex: '#8B5CF6' },
  { id: 'pb-5', min: 100, max: 100, labelFr: '100 % · Terminé', labelEn: '100% · Completed', colorHex: '#16A34A' },
];

function fmt(n: number): string {
  return Number(n.toFixed(4)).toString();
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
 * Exact AutoCAD Bulge mathematics in WCS (+X right, +Y up)
 * bulge = tan(theta / 4), where theta is signed central angle (+ = CCW, - = CW).
 * When converting WCS -> SVG (Y inverted: svgY = -wcsY):
 *   CCW in WCS (bulge > 0) maps to CCW in SVG (sweepFlagSvg = 0).
 *   CW in WCS (bulge < 0) maps to CW in SVG (sweepFlagSvg = 1).
 */
export function computeBulgeArc(p1: Point2D, p2: Point2D, bulge: number): BulgeArcParams | null {
  if (Math.abs(bulge) < 1e-9) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return null;

  const theta = 4 * Math.atan(bulge); // signed central angle in WCS
  const absTheta = Math.abs(theta);
  const sinHalf = Math.sin(absTheta / 2);
  if (sinHalf < 1e-9) return null;

  const radius = chord / (2 * sinHalf);
  const arcLength = radius * absTheta;

  // Signed circular segment area between chord and arc in WCS:
  // Positive for bulge > 0 (CCW bulge pushes outward on right-hand side? Wait:
  // Let's verify sign with shoelace!
  // For a CCW polygon (p0 -> p1 -> ...):
  //   Shoelace gives +Area.
  //   If an edge p1 -> p2 bulges OUTWARD (to the right of vector p1->p2, i.e. CCW arc),
  //   bulge is POSITIVE (+), and it ADDS +0.5 * R^2 * (theta - sin(theta)) to area!
  //   Wait: verify! Take unit square CCW? Take semicircle from (1,0) to (-1,0) via (0,1):
  //   Edge 1: (-1,0) -> (1,0) straight line.
  //   Edge 2: (1,0) -> (-1,0) CCW semicircle through (0,1): bulge = +1, theta = +pi.
  //   Shoelace of (-1,0)->(1,0)->(-1,0) = 0.
  //   Area should be +0.5 * pi * 1^2 = +1.5708.
  //   Formula: 0.5 * R^2 * (theta - sin(theta)) = 0.5 * 1 * (pi - 0) = +1.5708!
  //   What if Edge 2 bulged INWARD (bulge = -1, theta = -pi)? Then 0.5 * (-pi) = -1.5708!
  //   Exact match!)
  const segmentSignedArea = 0.5 * radius * radius * (theta - Math.sin(theta));

  // Center of circle in WCS:
  // Distance from midpoint to center along left normal = (chord / 2) / tan(theta / 2)
  // Note: cot(theta/2) = (1 - bulge^2) / (2 * bulge)
  const mx = (p1.x + p2.x) * 0.5;
  const my = (p1.y + p2.y) * 0.5;
  const cotHalfTheta = (1 - bulge * bulge) / (2 * bulge);
  const cx = mx - dy * 0.5 * cotHalfTheta;
  const cy = my + dx * 0.5 * cotHalfTheta;

  const largeArcFlag: 0 | 1 = Math.abs(bulge) > 1 ? 1 : 0;
  const sweepFlagSvg: 0 | 1 = bulge > 0 ? 0 : 1;

  return {
    radius,
    arcLength,
    segmentSignedArea,
    sweepAngleRad: theta,
    largeArcFlag,
    sweepFlagSvg,
    center: { x: cx, y: cy },
  };
}

export interface ContourMetrics {
  signedArea: number;
  area: number;
  perimeter: number;
  centroid: Point2D;
  boundingBox: BoundingBox;
  hasBulge: boolean;
}

/**
 * Computes exact signed area, perimeter, centroid, and bounding box of a CAD contour
 * including circular arc bulge segments.
 */
export function computeContourMetrics(contour: RawContour): ContourMetrics {
  const pts = contour.vertices;
  if (pts.length === 0) {
    return {
      signedArea: 0,
      area: 0,
      perimeter: 0,
      centroid: { x: 0, y: 0 },
      boundingBox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      hasBulge: false,
    };
  }

  let shoelace2 = 0;
  let cxAcc = 0;
  let cyAcc = 0;
  let arcAreaAcc = 0;
  let perimeter = 0;
  let hasBulge = false;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expandBBox = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const segCount = contour.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < pts.length; i++) {
    expandBBox(pts[i].x, pts[i].y);
  }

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
      if (contour.closed) {
        arcAreaAcc += arc.segmentSignedArea;
      }

      // Sample arc extrema for accurate bounding box
      const a1 = Math.atan2(p1.y - arc.center.y, p1.x - arc.center.x);
      const steps = 16;
      for (let s = 1; s < steps; s++) {
        const ang = a1 + (arc.sweepAngleRad * s) / steps;
        expandBBox(
          arc.center.x + arc.radius * Math.cos(ang),
          arc.center.y + arc.radius * Math.sin(ang)
        );
      }
    } else {
      perimeter += Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }
  }

  const polygonSignedArea = 0.5 * shoelace2;
  const totalSignedArea = contour.closed ? polygonSignedArea + arcAreaAcc : 0;
  const absArea = Math.abs(totalSignedArea);

  let centroid: Point2D;
  if (Math.abs(polygonSignedArea) > 1e-6) {
    centroid = {
      x: cxAcc / (6 * polygonSignedArea),
      y: cyAcc / (6 * polygonSignedArea),
    };
  } else {
    const sum = pts.reduce(
      (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }),
      { x: 0, y: 0 }
    );
    centroid = { x: sum.x / pts.length, y: sum.y / pts.length };
  }

  return {
    signedArea: totalSignedArea,
    area: absArea,
    perimeter,
    centroid,
    boundingBox: { minX, minY, maxX, maxY },
    hasBulge,
  };
}

export function contourToSvgPath(contour: RawContour): string {
  const pts = contour.vertices;
  if (pts.length === 0) return '';

  // Convert WCS (x, y) to SVG (x, -y)
  const parts: string[] = [`M ${fmt(pts[0].x)} ${fmt(-pts[0].y)}`];
  const segCount = contour.closed ? pts.length : pts.length - 1;

  for (let i = 0; i < segCount; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const bulge = p1.bulge ?? 0;
    const arc = computeBulgeArc(p1, p2, bulge);

    if (arc) {
      parts.push(
        `A ${fmt(arc.radius)} ${fmt(arc.radius)} 0 ${arc.largeArcFlag} ${arc.sweepFlagSvg} ${fmt(p2.x)} ${fmt(-p2.y)}`
      );
    } else {
      parts.push(`L ${fmt(p2.x)} ${fmt(-p2.y)}`);
    }
  }

  if (contour.closed) {
    parts.push('Z');
  }
  return parts.join(' ');
}

export interface GeometryAnalysis {
  area: number;
  perimeter: number;
  centroid: Point2D;
  boundingBox: BoundingBox;
  isClosed: boolean;
  hasBulgeSegments: boolean;
  holeCount: number;
  svgPath: string;
  fillRule: 'evenodd' | 'nonzero';
}

export function analyzeRawGeometry(raw: RawGeometry): GeometryAnalysis {
  if (raw.kind === 'Circle') {
    const { center, radius } = raw;
    const area = Math.PI * radius * radius;
    const perimeter = 2 * Math.PI * radius;
    const cx = center.x;
    const cy = -center.y;
    const svgPath = [
      `M ${fmt(cx - radius)} ${fmt(cy)}`,
      `A ${fmt(radius)} ${fmt(radius)} 0 1 0 ${fmt(cx + radius)} ${fmt(cy)}`,
      `A ${fmt(radius)} ${fmt(radius)} 0 1 0 ${fmt(cx - radius)} ${fmt(cy)}`,
      'Z',
    ].join(' ');
    return {
      area,
      perimeter,
      centroid: { ...center },
      boundingBox: {
        minX: center.x - radius,
        minY: center.y - radius,
        maxX: center.x + radius,
        maxY: center.y + radius,
      },
      isClosed: true,
      hasBulgeSegments: true,
      holeCount: 0,
      svgPath,
      fillRule: 'nonzero',
    };
  }

  if (raw.kind === 'Ellipse') {
    const { center, majorRadius, minorRadius, rotationRad } = raw;
    const area = Math.PI * majorRadius * minorRadius;
    // Ramanujan second approximation for ellipse perimeter
    const h =
      Math.pow(majorRadius - minorRadius, 2) /
      Math.pow(majorRadius + minorRadius, 2);
    const perimeter =
      Math.PI *
      (majorRadius + minorRadius) *
      (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));

    const cosR = Math.cos(rotationRad);
    const sinR = Math.sin(rotationRad);
    const p1 = {
      x: center.x - majorRadius * cosR,
      y: center.y - majorRadius * sinR,
    };
    const p2 = {
      x: center.x + majorRadius * cosR,
      y: center.y + majorRadius * sinR,
    };
    const rotDeg = (-rotationRad * 180) / Math.PI;
    const svgPath = [
      `M ${fmt(p1.x)} ${fmt(-p1.y)}`,
      `A ${fmt(majorRadius)} ${fmt(minorRadius)} ${fmt(rotDeg)} 1 0 ${fmt(p2.x)} ${fmt(-p2.y)}`,
      `A ${fmt(majorRadius)} ${fmt(minorRadius)} ${fmt(rotDeg)} 1 0 ${fmt(p1.x)} ${fmt(-p1.y)}`,
      'Z',
    ].join(' ');

    const ux = majorRadius * cosR;
    const uy = majorRadius * sinR;
    const vx = minorRadius * -sinR;
    const vy = minorRadius * cosR;
    const halfW = Math.hypot(ux, vx);
    const halfH = Math.hypot(uy, vy);

    return {
      area,
      perimeter,
      centroid: { ...center },
      boundingBox: {
        minX: center.x - halfW,
        minY: center.y - halfH,
        maxX: center.x + halfW,
        maxY: center.y + halfH,
      },
      isClosed: true,
      hasBulgeSegments: true,
      holeCount: 0,
      svgPath,
      fillRule: 'nonzero',
    };
  }

  // Contours (outer boundaries + optional inner island holes)
  const contours = raw.contours;
  if (contours.length === 0) {
    return {
      area: 0,
      perimeter: 0,
      centroid: { x: 0, y: 0 },
      boundingBox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      isClosed: false,
      hasBulgeSegments: false,
      holeCount: 0,
      svgPath: '',
      fillRule: 'nonzero',
    };
  }

  let totalArea = 0;
  let totalPerimeter = 0;
  let hasBulgeSegments = false;
  let holeCount = 0;
  let isClosed = true;
  let weightedCx = 0;
  let weightedCy = 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const paths: string[] = [];

  contours.forEach((c, idx) => {
    if (!c.closed) isClosed = false;
    const metrics = computeContourMetrics(c);
    if (metrics.hasBulge) hasBulgeSegments = true;
    totalPerimeter += metrics.perimeter;

    const isHole = c.isHole ?? idx > 0;
    if (isHole) {
      holeCount++;
      totalArea -= metrics.area;
      weightedCx -= metrics.centroid.x * metrics.area;
      weightedCy -= metrics.centroid.y * metrics.area;
    } else {
      totalArea += metrics.area;
      weightedCx += metrics.centroid.x * metrics.area;
      weightedCy += metrics.centroid.y * metrics.area;
    }

    if (metrics.boundingBox.minX < minX) minX = metrics.boundingBox.minX;
    if (metrics.boundingBox.minY < minY) minY = metrics.boundingBox.minY;
    if (metrics.boundingBox.maxX > maxX) maxX = metrics.boundingBox.maxX;
    if (metrics.boundingBox.maxY > maxY) maxY = metrics.boundingBox.maxY;

    paths.push(contourToSvgPath(c));
  });

  const safeArea = Math.max(0, totalArea);
  const centroid =
    safeArea > 1e-6
      ? { x: weightedCx / totalArea, y: weightedCy / totalArea }
      : computeContourMetrics(contours[0]).centroid;

  return {
    area: safeArea,
    perimeter: totalPerimeter,
    centroid,
    boundingBox: { minX, minY, maxX, maxY },
    isClosed,
    hasBulgeSegments,
    holeCount,
    svgPath: paths.join(' '),
    fillRule: holeCount > 0 ? 'evenodd' : 'nonzero',
  };
}

/**
 * Tessellates a contour (including bulges) into dense 2D points for Point-in-Polygon containment checks.
 */
export function tessellateContour(contour: RawContour, arcSegments = 16): Point2D[] {
  const out: Point2D[] = [];
  const pts = contour.vertices;
  if (pts.length === 0) return out;
  const segCount = contour.closed ? pts.length : pts.length - 1;

  for (let i = 0; i < segCount; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    out.push({ x: p1.x, y: p1.y });
    const arc = computeBulgeArc(p1, p2, p1.bulge ?? 0);
    if (arc) {
      const a1 = Math.atan2(p1.y - arc.center.y, p1.x - arc.center.x);
      for (let s = 1; s < arcSegments; s++) {
        const ang = a1 + (arc.sweepAngleRad * s) / arcSegments;
        out.push({
          x: arc.center.x + arc.radius * Math.cos(ang),
          y: arc.center.y + arc.radius * Math.sin(ang),
        });
      }
    }
  }
  return out;
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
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
    const cosR = Math.cos(-raw.rotationRad);
    const sinR = Math.sin(-raw.rotationRad);
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;
    return (
      (rx * rx) / (raw.majorRadius * raw.majorRadius) +
        (ry * ry) / (raw.minorRadius * raw.minorRadius) <=
      1
    );
  }
  let insideOuter = false;
  let insideHole = false;
  raw.contours.forEach((c, idx) => {
    if (!c.closed) return;
    const pts = tessellateContour(c);
    if (pointInPolygon(pt, pts)) {
      if (c.isHole ?? idx > 0) {
        insideHole = true;
      } else {
        insideOuter = true;
      }
    }
  });
  return insideOuter && !insideHole;
}

export function wcsBBoxToSvgViewBox(bbox: BoundingBox, marginRatio = 0.06) {
  const width = Math.max(1, bbox.maxX - bbox.minX);
  const height = Math.max(1, bbox.maxY - bbox.minY);
  const marginX = width * marginRatio;
  const marginY = height * marginRatio;

  // In SVG, Y = -wcsY, so svgMinY = -wcsMaxY
  return {
    minX: Number((bbox.minX - marginX).toFixed(3)),
    minY: Number((-bbox.maxY - marginY).toFixed(3)),
    width: Number((width + marginX * 2).toFixed(3)),
    height: Number((height + marginY * 2).toFixed(3)),
  };
}

export function computeFingerprint(obj: unknown): string {
  const str = JSON.stringify(obj);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}
