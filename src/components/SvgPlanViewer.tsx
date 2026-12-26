import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BoxSelect,
  Compass,
  Grid,
  Hand,
  Maximize2,
  Minimize2,
  RotateCcw,
  Ruler,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../i18n/translations';
import type {
  BackgroundEntity,
  BoundingBox,
  DeltaHighlightMap,
  PlanDocument,
  Point2D,
  VisualPreferences,
  ZoneEntity,
} from '../types/cad';
import {
  buildSpatialIndex,
  computeSvgPathBounds,
  rectContains,
  zoneBoundsToSvg,
  type SpatialBounds,
  type SpatialIndex,
  type SpatialItem,
} from '../utils/spatialIndex';
import { buildDynamicLegend, resolveZoneVisualStyle } from '../utils/symbology';
import { DynamicLegend } from './DynamicLegend';

type ViewerTool = 'pan' | 'select' | 'measure';
type MeasureSubMode = 'distance' | 'area';

interface SvgPlanViewerProps {
  plan: PlanDocument;
  visibleZones: ZoneEntity[];
  hiddenLayers: Set<string>;
  lockedLayers?: Set<string>;
  frozenLayers?: Set<string>;
  layerColorOverrides?: Record<string, string>;
  applyLayerColorToZones?: boolean;
  selectedIds: Set<string>;
  hoveredId: string | null;
  onHoverZone: (uuid: string | null) => void;
  onSelectZone: (uuid: string | null, multi: boolean) => void;
  onSelectMultipleZones?: (uuids: string[], additive: boolean) => void;
  prefs: VisualPreferences;
  onToggleLegendVisible: () => void;
  backgroundOpacity: number;
  darkMode: boolean;
  focusZoneTrigger?: { uuid: string; nonce: number } | null;
  focusBoundsTrigger?: { bbox: BoundingBox; nonce: number } | null;
  deltaHighlights?: DeltaHighlightMap;
  onClearDeltaHighlights?: () => void;
}

interface ViewBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ZoneStyleEntry {
  key: string;
  fillHex: string;
  strokeHex: string;
}

const OVERSCAN_RATIO = 0.28;
const ZOOM_RECOMMIT_RATIO = 0.22;
const WHEEL_COMMIT_DELAY_MS = 95;
const MAX_SIMULTANEOUS_LABELS = 160;
const MINIMAP_WIDTH_PX = 184;
const MINIMAP_HEIGHT_PX = 108;

function expandViewBox(v: ViewBoxRect, ratio: number): SpatialBounds {
  const padX = v.w * ratio;
  const padY = v.h * ratio;
  return {
    minX: v.x - padX,
    minY: v.y - padY,
    maxX: v.x + v.w + padX,
    maxY: v.y + v.h + padY,
  };
}

function viewBoxToBounds(v: ViewBoxRect): SpatialBounds {
  return {
    minX: v.x,
    minY: v.y,
    maxX: v.x + v.w,
    maxY: v.y + v.h,
  };
}

function computePolygonMetrics(pts: Point2D[]): { area: number; perimeter: number } {
  if (pts.length < 2) return { area: 0, perimeter: 0 };
  let perimeter = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    perimeter += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  if (pts.length < 3) return { area: 0, perimeter };
  perimeter += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    sum += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return { area: Math.abs(sum) / 2, perimeter };
}

interface BackgroundLayerProps {
  entities: BackgroundEntity[];
  backgroundOpacity: number;
  darkMode: boolean;
  strokeScale: number;
  layerColorOverrides?: Record<string, string>;
}

const VirtualizedBackgroundLayer = React.memo(function VirtualizedBackgroundLayer({
  entities,
  backgroundOpacity,
  darkMode,
  strokeScale,
  layerColorOverrides,
}: BackgroundLayerProps) {
  return (
    <g opacity={backgroundOpacity} pointerEvents="none">
      {entities.map((bg) => {
        const overrideColor = layerColorOverrides?.[bg.layer];
        const effectiveStroke =
          overrideColor || (darkMode && bg.stroke === '#0F172A' ? '#CBD5E1' : bg.stroke);
        const effectiveFill =
          bg.fill && bg.fill !== 'none' ? overrideColor || bg.fill : 'none';
        const effectiveLabelColor = overrideColor || bg.labelColor;
        return (
          <g key={bg.id}>
            {bg.d && (
              <path
                d={bg.d}
                fill={effectiveFill}
                stroke={effectiveStroke}
                strokeWidth={Math.max(bg.strokeWidth, strokeScale * 0.65)}
                strokeDasharray={bg.dashArray}
                opacity={bg.opacity ?? 1}
              />
            )}
            {bg.label && bg.labelPosition && bg.labelVariant === 'callout' && (
              <g transform={`translate(${bg.labelPosition.x}, ${-bg.labelPosition.y})`}>
                <circle
                  r={Math.max(3.2, strokeScale * 6)}
                  fill={effectiveLabelColor ?? '#64748B'}
                  stroke="#FFFFFF"
                  strokeWidth={strokeScale * 0.8}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#FFFFFF"
                  fontSize={Math.max(2.6, strokeScale * 4.8)}
                  fontWeight="700"
                  fontFamily="var(--font-sans)"
                >
                  {bg.label}
                </text>
              </g>
            )}
            {bg.label &&
              bg.labelPosition &&
              (bg.labelVariant === 'badge-left' || bg.labelVariant === 'badge-right') && (
                <g transform={`translate(${bg.labelPosition.x}, ${-bg.labelPosition.y})`}>
                  <rect
                    x={-16}
                    y={-2.8}
                    width={32}
                    height={5.6}
                    rx={1.2}
                    fill={effectiveLabelColor ?? '#0284C7'}
                  />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="#FFFFFF"
                  fontSize={2.3}
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {bg.label}
                </text>
                </g>
              )}
          </g>
        );
      })}
    </g>
  );
});

interface ZoneLayerProps {
  zones: ZoneEntity[];
  zoneStyles: Map<string, ZoneStyleEntry>;
  lockedLayers?: Set<string>;
  selectedIds: Set<string>;
  hoveredId: string | null;
  deltaHighlights?: DeltaHighlightMap;
  showDeltaOverlay: boolean;
  showLabels: boolean;
  showAreaLabels: boolean;
  labelVisibleIds: Set<string>;
  darkMode: boolean;
  strokeScale: number;
  disableTransitions: boolean;
  onHoverZone: (uuid: string | null) => void;
  onZoneClick: (uuid: string, e: React.MouseEvent<SVGPathElement>) => void;
}

const VirtualizedZoneLayer = React.memo(function VirtualizedZoneLayer({
  zones,
  zoneStyles,
  lockedLayers,
  selectedIds,
  hoveredId,
  deltaHighlights,
  showDeltaOverlay,
  showLabels,
  showAreaLabels,
  labelVisibleIds,
  darkMode,
  strokeScale,
  disableTransitions,
  onHoverZone,
  onZoneClick,
}: ZoneLayerProps) {
  const pathClass = disableTransitions
    ? 'cursor-pointer'
    : 'transition-opacity duration-150 cursor-pointer';

  return (
    <g>
      {zones.map((zone) => {
        const isLocked = lockedLayers?.has(zone.layer) ?? false;
        const isSelected = selectedIds.has(zone.uuid);
        const isHovered = !isLocked && hoveredId === zone.uuid;
        const deltaKind = showDeltaOverlay ? deltaHighlights?.[zone.uuid] : undefined;
        const style = zoneStyles.get(zone.uuid);
        const hasAnomaly =
          zone.validationStatus === 'ANOMALY' ||
          (zone.anomalies?.some((a) => !a.resolved && a.severity === 'critical') ?? false);
        const strokeHex = isSelected
          ? '#0284C7'
          : deltaKind === 'added'
            ? '#10B981'
            : deltaKind === 'updated'
              ? '#F59E0B'
              : isHovered
                ? '#0EA5E9'
                : hasAnomaly
                  ? '#DC2626'
                  : style?.strokeHex ?? '#64748B';

        const renderLabel = showLabels && labelVisibleIds.has(zone.uuid);

        return (
          <g key={zone.uuid}>
            <path
              id={`zone-${zone.uuid}`}
              data-handle={zone.handle}
              data-layer={zone.layer}
              data-code={zone.code}
              d={zone.geometry.d}
              fillRule={zone.geometry.fillRule}
              fill={style?.fillHex ?? '#94A3B8'}
              fillOpacity={
                isLocked
                  ? 0.42
                  : isSelected
                    ? 0.85
                    : isHovered
                      ? 0.78
                      : deltaKind
                        ? 0.82
                        : 0.65
              }
              stroke={strokeHex}
              strokeDasharray={
                hasAnomaly && !isSelected && !deltaKind
                  ? `${strokeScale * 2} ${strokeScale}`
                  : deltaKind === 'added'
                    ? `${strokeScale * 2.5} ${strokeScale * 1.1}`
                    : isLocked
                      ? `${strokeScale * 1.6} ${strokeScale * 1.2}`
                      : undefined
              }
              strokeWidth={
                isSelected
                  ? strokeScale * 2.3
                  : deltaKind
                    ? strokeScale * 2.4
                    : isHovered
                      ? strokeScale * 1.6
                      : hasAnomaly
                        ? strokeScale * 1.25
                        : strokeScale * 0.7
              }
              pointerEvents={isLocked ? 'none' : undefined}
              className={isLocked ? 'cursor-default' : pathClass}
              onMouseEnter={isLocked ? undefined : () => onHoverZone(zone.uuid)}
              onMouseLeave={isLocked ? undefined : () => onHoverZone(null)}
              onClick={isLocked ? undefined : (e) => onZoneClick(zone.uuid, e)}
            />
            {deltaKind && (
              <circle
                cx={zone.centroid.x}
                cy={-zone.centroid.y}
                r={strokeScale * 4.5}
                fill="none"
                stroke={deltaKind === 'added' ? '#10B981' : '#F59E0B'}
                strokeWidth={strokeScale * 0.9}
                pointerEvents="none"
                className="animate-ping"
                style={{ transformOrigin: `${zone.centroid.x}px ${-zone.centroid.y}px` }}
              />
            )}
            {renderLabel && (
              <g pointerEvents="none">
                <text
                  x={zone.centroid.x}
                  y={-zone.centroid.y - (showAreaLabels ? strokeScale * 2.1 : 0)}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={darkMode ? '#F8FAFC' : '#0F172A'}
                  stroke={darkMode ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.85)'}
                  strokeWidth={strokeScale * 0.9}
                  paintOrder="stroke"
                  fontSize={Math.min(3.2, Math.max(1.3, strokeScale * 3.8))}
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {zone.code}
                </text>
                {showAreaLabels && (
                  <text
                    x={zone.centroid.x}
                    y={-zone.centroid.y + strokeScale * 2.6}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={darkMode ? '#CBD5E1' : '#334155'}
                    stroke={darkMode ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.85)'}
                    strokeWidth={strokeScale * 0.7}
                    paintOrder="stroke"
                    fontSize={Math.min(2.4, Math.max(1.0, strokeScale * 2.8))}
                    fontFamily="var(--font-mono)"
                  >
                    {zone.area.toFixed(1)} m²
                  </text>
                )}
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
});

interface MinimapCanvasProps {
  zones: ZoneEntity[];
  viewBox: PlanDocument['viewBox'];
  selectedIds: Set<string>;
  deltaHighlights?: DeltaHighlightMap;
  showDeltaOverlay: boolean;
  darkMode: boolean;
}

/**
 * Renders the static minimap zone geometry onto a HiDPI HTML5 Canvas using Path2D
 * so thousands of entities never inflate the SVG DOM or slow down pan/zoom frames.
 */
const MinimapCanvasLayer = React.memo(function MinimapCanvasLayer({
  zones,
  viewBox,
  selectedIds,
  deltaHighlights,
  showDeltaOverlay,
  darkMode,
}: MinimapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const pathCache = useMemo(() => {
    if (typeof Path2D === 'undefined') return null;
    const map = new Map<string, Path2D>();
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z.geometry.d) continue;
      try {
        map.set(z.uuid, new Path2D(z.geometry.d));
      } catch {
        // ignore malformed SVG path strings
      }
    }
    return map;
  }, [zones]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(MINIMAP_WIDTH_PX * dpr);
    const targetH = Math.round(MINIMAP_HEIGHT_PX * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, targetW, targetH);

    const vbW = Math.max(1e-6, viewBox.width);
    const vbH = Math.max(1e-6, viewBox.height);
    const scale = Math.min(targetW / vbW, targetH / vbH);
    const offsetX = (targetW - vbW * scale) * 0.5;
    const offsetY = (targetH - vbH * scale) * 0.5;

    ctx.translate(offsetX - viewBox.minX * scale, offsetY - viewBox.minY * scale);
    ctx.scale(scale, scale);

    const baseFill = darkMode ? 'rgba(71, 85, 105, 0.62)' : 'rgba(148, 163, 184, 0.62)';
    const selectedFill = 'rgba(2, 132, 199, 0.92)';
    const addedFill = 'rgba(16, 185, 129, 0.92)';
    const updatedFill = 'rgba(245, 158, 11, 0.92)';

    const highlighted: ZoneEntity[] = [];

    ctx.fillStyle = baseFill;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const isSel = selectedIds.has(z.uuid);
      const dKind = showDeltaOverlay ? deltaHighlights?.[z.uuid] : undefined;
      if (isSel || dKind) {
        highlighted.push(z);
        continue;
      }
      const p2d = pathCache?.get(z.uuid);
      if (p2d) {
        ctx.fill(p2d, z.geometry.fillRule);
      } else {
        const b = zoneBoundsToSvg(z.boundingBox);
        ctx.fillRect(b.minX, b.minY, Math.max(b.maxX - b.minX, 1 / scale), Math.max(b.maxY - b.minY, 1 / scale));
      }
    }

    for (let i = 0; i < highlighted.length; i++) {
      const z = highlighted[i];
      const isSel = selectedIds.has(z.uuid);
      const dKind = showDeltaOverlay ? deltaHighlights?.[z.uuid] : undefined;
      ctx.fillStyle = isSel ? selectedFill : dKind === 'added' ? addedFill : updatedFill;
      const p2d = pathCache?.get(z.uuid);
      if (p2d) {
        ctx.fill(p2d, z.geometry.fillRule);
      } else {
        const b = zoneBoundsToSvg(z.boundingBox);
        ctx.fillRect(b.minX, b.minY, Math.max(b.maxX - b.minX, 2 / scale), Math.max(b.maxY - b.minY, 2 / scale));
      }
    }
  }, [zones, pathCache, viewBox, selectedIds, deltaHighlights, showDeltaOverlay, darkMode]);

  return (
    <canvas
      ref={canvasRef}
      width={MINIMAP_WIDTH_PX}
      height={MINIMAP_HEIGHT_PX}
      className="w-full h-[108px] block pointer-events-none"
    />
  );
});

export function SvgPlanViewer({
  plan,
  visibleZones,
  hiddenLayers,
  lockedLayers,
  frozenLayers,
  layerColorOverrides,
  applyLayerColorToZones = true,
  selectedIds,
  hoveredId,
  onHoverZone,
  onSelectZone,
  onSelectMultipleZones,
  prefs,
  onToggleLegendVisible,
  backgroundOpacity,
  darkMode,
  focusZoneTrigger,
  focusBoundsTrigger,
  deltaHighlights,
  onClearDeltaHighlights,
}: SvgPlanViewerProps) {
  const lang = prefs.language;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gridRectRef = useRef<SVGRectElement | null>(null);
  const minimapRef = useRef<SVGSVGElement | null>(null);
  const minimapRectRef = useRef<SVGRectElement | null>(null);
  const zoomReadoutRef = useRef<HTMLSpanElement | null>(null);
  const coordSepRef = useRef<HTMLSpanElement | null>(null);
  const coordReadoutRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const initialVb: ViewBoxRect = {
    x: plan.viewBox.minX,
    y: plan.viewBox.minY,
    w: plan.viewBox.width,
    h: plan.viewBox.height,
  };

  // `culledVb` is the React-committed viewport driving spatial index queries and LOD.
  // `liveVbRef` tracks the exact 60fps camera position directly on the DOM via rAF.
  const [culledVb, setCulledVb] = useState<ViewBoxRect>(initialVb);
  const liveVbRef = useRef<ViewBoxRect>(initialVb);
  const overscanRef = useRef<SpatialBounds>(expandViewBox(initialVb, OVERSCAN_RATIO));
  const committedZoomWRef = useRef<number>(initialVb.w);
  const rafIdRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const lastCursorPxRef = useRef<{ x: number; y: number } | null>(null);

  const [viewportPx, setViewportPx] = useState<{ w: number; h: number }>({ w: 1200, h: 720 });
  const [showGrid, setShowGrid] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showAreaLabels, setShowAreaLabels] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showDeltaOverlay, setShowDeltaOverlay] = useState(true);
  const [tool, setTool] = useState<ViewerTool>('pan');
  const [measureMode, setMeasureMode] = useState<MeasureSubMode>('distance');
  const [rulerPts, setRulerPts] = useState<Point2D[]>([]);
  const [marqueeStart, setMarqueeStart] = useState<Point2D | null>(null);
  const [marqueeEnd, setMarqueeEnd] = useState<Point2D | null>(null);
  const [hiddenLegendKeys, setHiddenLegendKeys] = useState<Set<string>>(() => new Set());
  const [isFullscreen, setIsFullscreen] = useState(false);

  const dragRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startVb: ViewBoxRect;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    startVb: initialVb,
  });

  const minimapDragRef = useRef(false);
  const toolRef = useRef<ViewerTool>(tool);
  toolRef.current = tool;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportPx((prev) =>
          Math.abs(prev.w - rect.width) > 4 || Math.abs(prev.h - rect.height) > 4
            ? { w: rect.width, h: rect.height }
            : prev
        );
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Direct DOM camera update — zero React re-renders during drag/wheel frames
  const applyCameraToDom = useCallback(
    (next: ViewBoxRect) => {
      liveVbRef.current = next;
      const svgEl = svgRef.current;
      if (svgEl) {
        svgEl.setAttribute('viewBox', `${next.x} ${next.y} ${next.w} ${next.h}`);
      }
      const gridRect = gridRectRef.current;
      if (gridRect) {
        gridRect.setAttribute('x', String(next.x - next.w));
        gridRect.setAttribute('y', String(next.y - next.h));
        gridRect.setAttribute('width', String(next.w * 3));
        gridRect.setAttribute('height', String(next.h * 3));
      }
      const mmRect = minimapRectRef.current;
      if (mmRect) {
        mmRect.setAttribute('x', String(next.x));
        mmRect.setAttribute('y', String(next.y));
        mmRect.setAttribute('width', String(next.w));
        mmRect.setAttribute('height', String(next.h));
      }
      if (zoomReadoutRef.current) {
        const z = Number((plan.viewBox.width / Math.max(1e-6, next.w)).toFixed(2));
        zoomReadoutRef.current.textContent = `Zoom ${z}×`;
      }
    },
    [plan.viewBox.width]
  );

  const commitViewport = useCallback(
    (next: ViewBoxRect) => {
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
      overscanRef.current = expandViewBox(next, OVERSCAN_RATIO);
      committedZoomWRef.current = next.w;
      applyCameraToDom(next);
      setCulledVb(next);
    },
    [applyCameraToDom]
  );

  const scheduleCameraFrame = useCallback(
    (next: ViewBoxRect, allowHysteresisRecommit: boolean) => {
      liveVbRef.current = next;
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(() => {
          rafIdRef.current = null;
          const current = liveVbRef.current;
          applyCameraToDom(current);

          if (allowHysteresisRecommit) {
            const insideOverscan = rectContains(overscanRef.current, viewBoxToBounds(current));
            const zoomDelta =
              Math.abs(current.w - committedZoomWRef.current) /
              Math.max(1e-6, committedZoomWRef.current);
            if (!insideOverscan || zoomDelta > ZOOM_RECOMMIT_RATIO) {
              overscanRef.current = expandViewBox(current, OVERSCAN_RATIO);
              committedZoomWRef.current = current.w;
              setCulledVb(current);
            }
          }
        });
      }
    },
    [applyCameraToDom]
  );

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const next: ViewBoxRect = {
      x: plan.viewBox.minX,
      y: plan.viewBox.minY,
      w: plan.viewBox.width,
      h: plan.viewBox.height,
    };
    commitViewport(next);
    setHiddenLegendKeys(new Set());
  }, [
    plan.document.id,
    plan.viewBox.minX,
    plan.viewBox.minY,
    plan.viewBox.width,
    plan.viewBox.height,
    commitViewport,
  ]);

  useEffect(() => {
    setHiddenLegendKeys(new Set());
  }, [prefs.symbologyMode]);

  // Zoom smoothly to zone when triggered from tree / anomalies / analytics
  useEffect(() => {
    if (!focusZoneTrigger) return;
    const z = plan.zones.find((item) => item.uuid === focusZoneTrigger.uuid);
    if (!z) return;
    const bbox = z.boundingBox;
    const w = Math.max(12, (bbox.maxX - bbox.minX) * 3.2);
    const h = Math.max(10, (bbox.maxY - bbox.minY) * 3.2);
    const aspect = plan.viewBox.width / Math.max(1, plan.viewBox.height);
    const finalW = Math.max(w, h * aspect);
    const finalH = finalW / aspect;
    commitViewport({
      x: z.centroid.x - finalW / 2,
      y: -z.centroid.y - finalH / 2,
      w: finalW,
      h: finalH,
    });
  }, [focusZoneTrigger, plan.zones, plan.viewBox.width, plan.viewBox.height, commitViewport]);

  // Zoom smoothly to lot / selection bounding box
  useEffect(() => {
    if (!focusBoundsTrigger) return;
    const { minX, minY, maxX, maxY } = focusBoundsTrigger.bbox;
    const rawW = Math.max(12, (maxX - minX) * 1.28);
    const rawH = Math.max(10, (maxY - minY) * 1.28);
    const svgEl = svgRef.current;
    const rect = svgEl?.getBoundingClientRect();
    const aspect =
      rect && rect.height > 0
        ? rect.width / rect.height
        : plan.viewBox.width / Math.max(1, plan.viewBox.height);
    const finalW = Math.max(rawW, rawH * aspect);
    const finalH = finalW / aspect;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    commitViewport({
      x: cx - finalW / 2,
      y: -cy - finalH / 2,
      w: finalW,
      h: finalH,
    });
  }, [focusBoundsTrigger, plan.viewBox.width, plan.viewBox.height, commitViewport]);

  const fitToPlan = useCallback(() => {
    commitViewport({
      x: plan.viewBox.minX,
      y: plan.viewBox.minY,
      w: plan.viewBox.width,
      h: plan.viewBox.height,
    });
  }, [plan.viewBox, commitViewport]);

  const zoomAtFactor = useCallback(
    (factor: number, clientX?: number, clientY?: number, immediate = false) => {
      const svgEl = svgRef.current;
      if (!svgEl) return;
      const rect = svgEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const relX = clientX !== undefined ? (clientX - rect.left) / rect.width : 0.5;
      const relY = clientY !== undefined ? (clientY - rect.top) / rect.height : 0.5;

      const prev = liveVbRef.current;
      const scale = Math.min(rect.width / prev.w, rect.height / prev.h);
      const renderedW = rect.width / scale;
      const renderedH = rect.height / scale;
      const offsetX = prev.x - (renderedW - prev.w) / 2;
      const offsetY = prev.y - (renderedH - prev.h) / 2;

      const focusX = offsetX + relX * renderedW;
      const focusY = offsetY + relY * renderedH;

      const nextW = Math.min(plan.viewBox.width * 8, Math.max(4, prev.w * factor));
      const ratio = nextW / prev.w;
      const nextH = prev.h * ratio;

      const next: ViewBoxRect = {
        x: focusX - (focusX - prev.x) * ratio,
        y: focusY - (focusY - prev.y) * ratio,
        w: nextW,
        h: nextH,
      };

      if (immediate) {
        commitViewport(next);
        return;
      }

      scheduleCameraFrame(next, true);
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        commitViewport(liveVbRef.current);
      }, WHEEL_COMMIT_DELAY_MS);
    },
    [plan.viewBox.width, scheduleCameraFrame, commitViewport]
  );

  const clientToWcs = (clientX: number, clientY: number): Point2D | null => {
    const svgEl = svgRef.current;
    if (!svgEl) return null;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const cur = liveVbRef.current;
    const scale = Math.min(rect.width / cur.w, rect.height / cur.h);
    const renderedW = rect.width / scale;
    const renderedH = rect.height / scale;
    const offsetX = cur.x - (renderedW - cur.w) / 2;
    const offsetY = cur.y - (renderedH - cur.h) / 2;
    const svgX = offsetX + ((clientX - rect.left) / rect.width) * renderedW;
    const svgY = offsetY + ((clientY - rect.top) / rect.height) * renderedH;
    return { x: svgX, y: -svgY };
  };

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.86 : 1.16;
      zoomAtFactor(factor, e.clientX, e.clientY, false);
    },
    [zoomAtFactor]
  );

  const legendEntries = useMemo(
    () =>
      buildDynamicLegend(
        visibleZones,
        prefs.symbologyMode,
        plan,
        prefs,
        darkMode,
        layerColorOverrides,
        applyLayerColorToZones
      ),
    [visibleZones, prefs, plan, darkMode, layerColorOverrides, applyLayerColorToZones]
  );

  const displayedZones = useMemo(() => {
    if (hiddenLegendKeys.size === 0) return visibleZones;
    return visibleZones.filter((z) => {
      const style = resolveZoneVisualStyle(
        z,
        prefs.symbologyMode,
        plan,
        prefs,
        darkMode,
        layerColorOverrides,
        applyLayerColorToZones
      );
      return !hiddenLegendKeys.has(style.key);
    });
  }, [
    visibleZones,
    hiddenLegendKeys,
    prefs,
    plan,
    darkMode,
    layerColorOverrides,
    applyLayerColorToZones,
  ]);

  // Precomputed O(1) style & entity lookup caches
  const zoneStyles = useMemo(() => {
    const map = new Map<string, ZoneStyleEntry>();
    for (let i = 0; i < displayedZones.length; i++) {
      const z = displayedZones[i];
      const st = resolveZoneVisualStyle(
        z,
        prefs.symbologyMode,
        plan,
        prefs,
        darkMode,
        layerColorOverrides,
        applyLayerColorToZones
      );
      map.set(z.uuid, { key: st.key, fillHex: st.fillHex, strokeHex: st.strokeHex });
    }
    return map;
  }, [displayedZones, prefs, plan, darkMode, layerColorOverrides, applyLayerColorToZones]);

  const zoneById = useMemo(() => {
    const map = new Map<string, ZoneEntity>();
    for (let i = 0; i < displayedZones.length; i++) {
      const z = displayedZones[i];
      map.set(z.uuid, z);
    }
    return map;
  }, [displayedZones]);

  // STR-packed R-tree spatial index for extracted zones (SVG coordinates)
  const zoneSpatialIndex: SpatialIndex<ZoneEntity> = useMemo(() => {
    const items: SpatialItem<ZoneEntity>[] = new Array(displayedZones.length);
    for (let i = 0; i < displayedZones.length; i++) {
      const z = displayedZones[i];
      const b = zoneBoundsToSvg(z.boundingBox);
      items[i] = { ...b, value: z };
    }
    return buildSpatialIndex(items, 16);
  }, [displayedZones]);

  // Filter visible background entities once per layer change, then index via STR R-tree
  const visibleBackgrounds = useMemo(
    () =>
      plan.backgroundEntities.filter(
        (b) => !hiddenLayers.has(b.layer) && !(frozenLayers?.has(b.layer) ?? false)
      ),
    [plan.backgroundEntities, hiddenLayers, frozenLayers]
  );

  // Cache parsed SVG path bounds across layer toggles for the active document
  const bgBoundsCache = useMemo(() => {
    const map = new Map<string, SpatialBounds | null>();
    for (let i = 0; i < plan.backgroundEntities.length; i++) {
      const bg = plan.backgroundEntities[i];
      map.set(bg.id, computeSvgPathBounds(bg.d, bg.labelPosition, 18));
    }
    return map;
  }, [plan.backgroundEntities]);

  const backgroundSpatialIndex: SpatialIndex<BackgroundEntity> = useMemo(() => {
    const items: SpatialItem<BackgroundEntity>[] = [];
    for (let i = 0; i < visibleBackgrounds.length; i++) {
      const bg = visibleBackgrounds[i];
      const b = bgBoundsCache.get(bg.id);
      if (!b) continue;
      items.push({ ...b, value: bg });
    }
    return buildSpatialIndex(items, 16);
  }, [visibleBackgrounds, bgBoundsCache]);

  // Active screen pixel scale based on committed virtualization viewport
  const pxPerUnit = useMemo(() => {
    const sx = viewportPx.w / Math.max(1e-6, culledVb.w);
    const sy = viewportPx.h / Math.max(1e-6, culledVb.h);
    return Math.min(sx, sy);
  }, [viewportPx.w, viewportPx.h, culledVb.w, culledVb.h]);

  // Query overscan viewport once per committed `culledVb` change
  const queryRect = useMemo(() => expandViewBox(culledVb, OVERSCAN_RATIO), [culledVb]);

  const virtualizedBackgrounds = useMemo(() => {
    if (backgroundSpatialIndex.size === 0) return [];
    const minBgSpan = backgroundSpatialIndex.size > 300 ? 1.2 / Math.max(1e-6, pxPerUnit) : 0;
    return backgroundSpatialIndex.query(
      queryRect.minX,
      queryRect.minY,
      queryRect.maxX,
      queryRect.maxY,
      minBgSpan
    );
  }, [backgroundSpatialIndex, queryRect, pxPerUnit]);

  const virtualizedZones = useMemo(() => {
    if (zoneSpatialIndex.size === 0) return [];
    const largeScene = zoneSpatialIndex.size > 1200;
    const minZoneSpan = largeScene ? 0.7 / Math.max(1e-6, pxPerUnit) : 0;
    const hits = zoneSpatialIndex.query(
      queryRect.minX,
      queryRect.minY,
      queryRect.maxX,
      queryRect.maxY,
      minZoneSpan
    );

    if (minZoneSpan <= 0) return hits;

    // Always retain selected, hovered, or delta-highlighted zones regardless of sub-pixel size
    const present = new Set<string>();
    for (let i = 0; i < hits.length; i++) present.add(hits[i].uuid);
    const ensureZone = (uuid: string) => {
      if (present.has(uuid)) return;
      const z = zoneById.get(uuid);
      if (!z) return;
      const b = zoneBoundsToSvg(z.boundingBox);
      if (
        b.maxX >= queryRect.minX &&
        b.minX <= queryRect.maxX &&
        b.maxY >= queryRect.minY &&
        b.minY <= queryRect.maxY
      ) {
        hits.push(z);
        present.add(uuid);
      }
    };

    selectedIds.forEach(ensureZone);
    if (hoveredId) ensureZone(hoveredId);
    if (deltaHighlights) {
      for (const uuid of Object.keys(deltaHighlights)) ensureZone(uuid);
    }
    return hits;
  }, [zoneSpatialIndex, queryRect, pxPerUnit, selectedIds, hoveredId, deltaHighlights, zoneById]);

  // Smart LOD label culling: only render text labels for zones legible on screen (capped for 60fps)
  const labelVisibleIds = useMemo(() => {
    const out = new Set<string>();
    if (!showLabels) return out;

    const candidates: Array<{ uuid: string; screenArea: number }> = [];
    for (let i = 0; i < virtualizedZones.length; i++) {
      const z = virtualizedZones[i];
      if (
        selectedIds.has(z.uuid) ||
        hoveredId === z.uuid ||
        (showDeltaOverlay && deltaHighlights?.[z.uuid])
      ) {
        out.add(z.uuid);
        continue;
      }
      const wPx = Math.abs(z.boundingBox.maxX - z.boundingBox.minX) * pxPerUnit;
      const hPx = Math.abs(z.boundingBox.maxY - z.boundingBox.minY) * pxPerUnit;
      if (wPx >= 28 && hPx >= 14) {
        candidates.push({ uuid: z.uuid, screenArea: wPx * hPx });
      }
    }

    if (out.size + candidates.length <= MAX_SIMULTANEOUS_LABELS) {
      for (let i = 0; i < candidates.length; i++) out.add(candidates[i].uuid);
      return out;
    }

    candidates.sort((a, b) => b.screenArea - a.screenArea);
    const remaining = Math.max(0, MAX_SIMULTANEOUS_LABELS - out.size);
    for (let i = 0; i < remaining; i++) out.add(candidates[i].uuid);
    return out;
  }, [
    showLabels,
    virtualizedZones,
    selectedIds,
    hoveredId,
    showDeltaOverlay,
    deltaHighlights,
    pxPerUnit,
  ]);

  const updateTooltipDom = useCallback((px: number, py: number) => {
    const el = tooltipRef.current;
    if (!el) return;
    const maxW = containerRef.current?.clientWidth ?? 800;
    el.style.left = `${Math.min(px + 14, maxW - 280)}px`;
    el.style.top = `${Math.max(12, py - 12)}px`;
  }, []);

  const handleZoneClick = useCallback(
    (uuid: string, e: React.MouseEvent<SVGPathElement>) => {
      if (toolRef.current !== 'pan') return;
      e.stopPropagation();
      if (dragRef.current.moved) return;
      onSelectZone(uuid, e.shiftKey || e.metaKey || e.ctrlKey);
    },
    [onSelectZone]
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (tool === 'measure' && e.button === 0) {
      const pt = clientToWcs(e.clientX, e.clientY);
      if (pt) {
        if (measureMode === 'distance') {
          setRulerPts((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
        } else {
          setRulerPts((prev) => [...prev, pt]);
        }
      }
      return;
    }
    if (tool === 'select' && e.button === 0) {
      const pt = clientToWcs(e.clientX, e.clientY);
      if (pt) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setMarqueeStart(pt);
        setMarqueeEnd(pt);
      }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tooltipRef.current) {
      tooltipRef.current.style.visibility = 'hidden';
    }
    dragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startVb: liveVbRef.current,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();

    const wcs = clientToWcs(e.clientX, e.clientY);
    if (wcs) {
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      lastCursorPxRef.current = { x: px, y: py };

      if (coordReadoutRef.current && coordSepRef.current) {
        coordSepRef.current.style.display = 'inline';
        coordReadoutRef.current.style.display = 'inline';
        coordReadoutRef.current.textContent = `X ${wcs.x.toFixed(2)} · Y ${wcs.y.toFixed(2)}`;
      }
      if (!dragRef.current.dragging) {
        updateTooltipDom(px, py);
      }
      if (tool === 'select' && marqueeStart) {
        setMarqueeEnd(wcs);
        return;
      }
    }

    if (!dragRef.current.dragging) return;
    const dxPx = e.clientX - dragRef.current.startX;
    const dyPx = e.clientY - dragRef.current.startY;
    if (Math.hypot(dxPx, dyPx) > 3) {
      dragRef.current.moved = true;
    }

    const scale = Math.min(
      rect.width / dragRef.current.startVb.w,
      rect.height / dragRef.current.startVb.h
    );
    if (scale <= 0) return;

    const next: ViewBoxRect = {
      ...dragRef.current.startVb,
      x: dragRef.current.startVb.x - dxPx / scale,
      y: dragRef.current.startVb.y - dyPx / scale,
    };
    scheduleCameraFrame(next, true);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool === 'select' && marqueeStart && marqueeEnd) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const minX = Math.min(marqueeStart.x, marqueeEnd.x);
      const maxX = Math.max(marqueeStart.x, marqueeEnd.x);
      const minY = Math.min(marqueeStart.y, marqueeEnd.y);
      const maxY = Math.max(marqueeStart.y, marqueeEnd.y);
      const isBox = Math.abs(maxX - minX) > 0.3 || Math.abs(maxY - minY) > 0.3;
      if (isBox) {
        // Spatial R-tree query in SVG space (O(log N + K))
        const candidates = zoneSpatialIndex.query(minX, -maxY, maxX, -minY);
        const matched = candidates
          .filter((z) => {
            if (lockedLayers?.has(z.layer) || frozenLayers?.has(z.layer)) return false;
            const b = z.boundingBox;
            const intersects = b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY;
            const centroidIn =
              z.centroid.x >= minX &&
              z.centroid.x <= maxX &&
              z.centroid.y >= minY &&
              z.centroid.y <= maxY;
            return intersects || centroidIn;
          })
          .map((z) => z.uuid);
        if (onSelectMultipleZones) {
          onSelectMultipleZones(matched, e.shiftKey || e.metaKey || e.ctrlKey);
        } else if (matched.length > 0) {
          onSelectZone(matched[0], false);
        }
      }
      setMarqueeStart(null);
      setMarqueeEnd(null);
      return;
    }

    if (dragRef.current.dragging) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current.dragging = false;
      if (tooltipRef.current) {
        tooltipRef.current.style.visibility = 'visible';
      }
      commitViewport(liveVbRef.current);
    }
  };

  const panFromMinimap = useCallback(
    (clientX: number, clientY: number, commitNow = false) => {
      const mmEl = minimapRef.current;
      if (!mmEl) return;
      const rect = mmEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const relX = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const relY = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      const vbW = plan.viewBox.width;
      const vbH = plan.viewBox.height;
      const scale = Math.min(rect.width / Math.max(1e-6, vbW), rect.height / Math.max(1e-6, vbH));
      const renderedW = rect.width / scale;
      const renderedH = rect.height / scale;
      const offsetX = plan.viewBox.minX - (renderedW - vbW) / 2;
      const offsetY = plan.viewBox.minY - (renderedH - vbH) / 2;
      const targetSvgX = offsetX + relX * renderedW;
      const targetSvgY = offsetY + relY * renderedH;
      const prev = liveVbRef.current;
      const next: ViewBoxRect = {
        ...prev,
        x: targetSvgX - prev.w / 2,
        y: targetSvgY - prev.h / 2,
      };
      if (commitNow) {
        commitViewport(next);
      } else {
        scheduleCameraFrame(next, true);
      }
    },
    [plan.viewBox, scheduleCameraFrame, commitViewport]
  );

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const hoveredZone = hoveredId ? zoneById.get(hoveredId) ?? null : null;

  useEffect(() => {
    if (hoveredZone && lastCursorPxRef.current && !dragRef.current.dragging) {
      updateTooltipDom(lastCursorPxRef.current.x, lastCursorPxRef.current.y);
    }
  }, [hoveredZone, updateTooltipDom]);

  const zoomRatio = Number((plan.viewBox.width / Math.max(1e-6, culledVb.w)).toFixed(2));
  const rawStep = culledVb.w / 10;
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(0.1, rawStep))));
  const gridStep = rawStep / pow10 > 5 ? pow10 * 5 : rawStep / pow10 > 2 ? pow10 * 2 : pow10;
  const scaleBarUnits = gridStep;
  const strokeScale = Math.max(0.18, culledVb.w * 0.0022);
  const unitLabel = plan.zones[0]?.measurementUnit ?? 'm';

  const rulerDist =
    measureMode === 'distance' && rulerPts.length === 2
      ? Math.hypot(rulerPts[1].x - rulerPts[0].x, rulerPts[1].y - rulerPts[0].y)
      : null;

  const polyMetrics = useMemo(
    () => (measureMode === 'area' ? computePolygonMetrics(rulerPts) : { area: 0, perimeter: 0 }),
    [measureMode, rulerPts]
  );

  const deltaStats = useMemo(() => {
    if (!deltaHighlights) return { total: 0, added: 0, updated: 0 };
    const values = Object.values(deltaHighlights);
    return {
      total: values.length,
      added: values.filter((v) => v === 'added').length,
      updated: values.filter((v) => v === 'updated').length,
    };
  }, [deltaHighlights]);

  const marqueeRect =
    marqueeStart && marqueeEnd
      ? {
          x: Math.min(marqueeStart.x, marqueeEnd.x),
          y: -Math.max(marqueeStart.y, marqueeEnd.y),
          w: Math.abs(marqueeEnd.x - marqueeStart.x),
          h: Math.abs(marqueeEnd.y - marqueeStart.y),
        }
      : null;

  const disableZoneTransitions = virtualizedZones.length > 250;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 h-full overflow-hidden bg-slate-50 dark:bg-[#0B1120] select-none"
    >
      {/* Top-Left Plan Header Strip */}
      <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5 items-start">
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 text-xs">
          <span className="font-medium text-slate-900 dark:text-slate-100">
            {plan.projectName}
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-slate-500 dark:text-slate-400">
            WCS ({plan.document.units})
          </span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            Rev {plan.document.revision}
          </span>
        </div>

        {/* Delta Sync Highlight Indicator */}
        {deltaStats.total > 0 && (
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-amber-50/95 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-700 text-[11px] font-mono text-amber-900 dark:text-amber-200">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>
              {lang === 'fr'
                ? `Delta synchro : +${deltaStats.added} / ~${deltaStats.updated}`
                : `Sync delta: +${deltaStats.added} / ~${deltaStats.updated}`}
            </span>
            <button
              type="button"
              onClick={() => setShowDeltaOverlay((v) => !v)}
              className="underline cursor-pointer text-amber-800 dark:text-amber-300"
            >
              {showDeltaOverlay
                ? lang === 'fr'
                  ? 'Masquer'
                  : 'Hide'
                : lang === 'fr'
                  ? 'Afficher'
                  : 'Show'}
            </button>
            {onClearDeltaHighlights && (
              <button
                type="button"
                onClick={onClearDeltaHighlights}
                title={lang === 'fr' ? 'Effacer la surbrillance' : 'Clear highlight'}
                className="p-0.5 hover:bg-amber-200/60 dark:hover:bg-amber-800/60 rounded cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Top-Right Viewport Controls */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-1 p-1 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => zoomAtFactor(0.8, undefined, undefined, true)}
          title="Zoom +"
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomAtFactor(1.25, undefined, undefined, true)}
          title="Zoom -"
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitToPlan}
          title="Fit Plan"
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
        <span className="w-px h-4 bg-slate-200 dark:bg-slate-800 mx-0.5" />
        <button
          type="button"
          onClick={() => {
            setTool('pan');
            setRulerPts([]);
            setMarqueeStart(null);
            setMarqueeEnd(null);
          }}
          title={lang === 'fr' ? 'Déplacer / Sélection simple' : 'Pan / Select'}
          className={`p-1.5 rounded cursor-pointer ${
            tool === 'pan'
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Hand className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTool((cur) => (cur === 'select' ? 'pan' : 'select'));
            setRulerPts([]);
          }}
          title={lang === 'fr' ? 'Sélection multiple par rectangle (lasso)' : 'Box / marquee multi-select'}
          className={`p-1.5 rounded cursor-pointer ${
            tool === 'select'
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <BoxSelect className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTool((cur) => {
              if (cur === 'measure') {
                setRulerPts([]);
                return 'pan';
              }
              return 'measure';
            });
          }}
          title={t(lang, 'rulerTool')}
          className={`p-1.5 rounded cursor-pointer ${
            tool === 'measure'
              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Ruler className="w-4 h-4" />
        </button>
        <span className="w-px h-4 bg-slate-200 dark:bg-slate-800 mx-0.5" />
        <button
          type="button"
          onClick={() => setShowGrid((g) => !g)}
          title="Grid"
          className={`p-1.5 rounded cursor-pointer ${
            showGrid
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Grid className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowLabels((l) => !l)}
          title="Labels"
          className={`p-1.5 rounded cursor-pointer ${
            showLabels
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Tag className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowAreaLabels((a) => !a)}
          title={t(lang, 'areaLabelsToggle')}
          className={`px-1.5 py-1 rounded text-[11px] font-mono cursor-pointer ${
            showAreaLabels
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 font-semibold'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          m²
        </button>
        <button
          type="button"
          onClick={() => setShowMinimap((m) => !m)}
          title={lang === 'fr' ? 'Afficher / masquer la minimap' : 'Toggle minimap'}
          className={`p-1.5 rounded cursor-pointer ${
            showMinimap
              ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Compass className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          title="Fullscreen"
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Interactive Native Vector SVG Canvas (Virtualized via STR R-tree) */}
      <svg
        ref={svgRef}
        viewBox={`${culledVb.x} ${culledVb.y} ${culledVb.w} ${culledVb.h}`}
        className={`w-full h-full touch-none ${
          tool === 'measure' || tool === 'select'
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          onHoverZone(null);
          lastCursorPxRef.current = null;
          if (coordSepRef.current) coordSepRef.current.style.display = 'none';
          if (coordReadoutRef.current) coordReadoutRef.current.style.display = 'none';
        }}
        onClick={(e) => {
          if (tool === 'pan' && !dragRef.current.moved && e.target === svgRef.current) {
            onSelectZone(null, false);
          }
        }}
      >
        <defs>
          {showGrid && (
            <pattern
              id="cad-grid-pattern"
              width={gridStep}
              height={gridStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${gridStep} 0 L 0 0 0 ${gridStep}`}
                fill="none"
                stroke={darkMode ? 'rgba(148,163,184,0.10)' : 'rgba(15,23,42,0.06)'}
                strokeWidth={strokeScale * 0.45}
              />
            </pattern>
          )}
        </defs>

        {showGrid && (
          <rect
            ref={gridRectRef}
            x={culledVb.x - culledVb.w}
            y={culledVb.y - culledVb.h}
            width={culledVb.w * 3}
            height={culledVb.h * 3}
            fill="url(#cad-grid-pattern)"
            pointerEvents="none"
          />
        )}

        {/* Background & Reference CAD Layers (Spatially culled + Memoized) */}
        <VirtualizedBackgroundLayer
          entities={virtualizedBackgrounds}
          backgroundOpacity={backgroundOpacity}
          darkMode={darkMode}
          strokeScale={strokeScale}
          layerColorOverrides={layerColorOverrides}
        />

        {/* Extracted Engineering Zones (Spatially culled + LOD labels + Memoized) */}
        <VirtualizedZoneLayer
          zones={virtualizedZones}
          zoneStyles={zoneStyles}
          lockedLayers={lockedLayers}
          selectedIds={selectedIds}
          hoveredId={hoveredId}
          deltaHighlights={deltaHighlights}
          showDeltaOverlay={showDeltaOverlay}
          showLabels={showLabels}
          showAreaLabels={showAreaLabels}
          labelVisibleIds={labelVisibleIds}
          darkMode={darkMode}
          strokeScale={strokeScale}
          disableTransitions={disableZoneTransitions}
          onHoverZone={onHoverZone}
          onZoneClick={handleZoneClick}
        />

        {/* Marquee Multi-Select Box */}
        {marqueeRect && (
          <rect
            x={marqueeRect.x}
            y={marqueeRect.y}
            width={marqueeRect.w}
            height={marqueeRect.h}
            fill="rgba(2, 132, 199, 0.14)"
            stroke="#0284C7"
            strokeWidth={strokeScale * 1.1}
            strokeDasharray={`${strokeScale * 3} ${strokeScale * 1.5}`}
            pointerEvents="none"
          />
        )}

        {/* WCS Distance / Area Measure Overlay */}
        {tool === 'measure' && rulerPts.length > 0 && (
          <g pointerEvents="none">
            {measureMode === 'area' && rulerPts.length >= 3 && (
              <polygon
                points={rulerPts.map((p) => `${p.x},${-p.y}`).join(' ')}
                fill="rgba(217, 119, 6, 0.18)"
                stroke="#D97706"
                strokeWidth={strokeScale * 1.1}
                strokeDasharray={`${strokeScale * 2.5} ${strokeScale * 1.2}`}
              />
            )}
            {measureMode === 'distance' && rulerPts.length === 2 && (
              <line
                x1={rulerPts[0].x}
                y1={-rulerPts[0].y}
                x2={rulerPts[1].x}
                y2={-rulerPts[1].y}
                stroke="#D97706"
                strokeWidth={strokeScale * 1.2}
                strokeDasharray={`${strokeScale * 3} ${strokeScale * 1.5}`}
              />
            )}
            {measureMode === 'area' && rulerPts.length === 2 && (
              <line
                x1={rulerPts[0].x}
                y1={-rulerPts[0].y}
                x2={rulerPts[1].x}
                y2={-rulerPts[1].y}
                stroke="#D97706"
                strokeWidth={strokeScale * 1.1}
                strokeDasharray={`${strokeScale * 2.5} ${strokeScale * 1.2}`}
              />
            )}
            {rulerPts.map((pt, i) => (
              <circle
                key={i}
                cx={pt.x}
                cy={-pt.y}
                r={strokeScale * 2.1}
                fill="#D97706"
                stroke="#FFFFFF"
                strokeWidth={strokeScale * 0.6}
              />
            ))}
          </g>
        )}
      </svg>

      {/* Active Tool Readout (Measure / Marquee) */}
      {tool === 'measure' && (
        <div className="absolute top-14 right-3 z-10 px-3 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/95 border border-amber-200 dark:border-amber-800 text-xs font-mono text-amber-900 dark:text-amber-200 flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex rounded border border-amber-300 dark:border-amber-700 overflow-hidden text-[11px]">
            <button
              type="button"
              onClick={() => {
                setMeasureMode('distance');
                setRulerPts([]);
              }}
              className={`px-2 py-0.5 cursor-pointer ${
                measureMode === 'distance'
                  ? 'bg-amber-600 text-white font-semibold'
                  : 'bg-white/60 dark:bg-amber-900/40'
              }`}
            >
              {lang === 'fr' ? 'Distance' : 'Distance'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMeasureMode('area');
                setRulerPts([]);
              }}
              className={`px-2 py-0.5 cursor-pointer ${
                measureMode === 'area'
                  ? 'bg-amber-600 text-white font-semibold'
                  : 'bg-white/60 dark:bg-amber-900/40'
              }`}
            >
              {lang === 'fr' ? 'Surface' : 'Area'}
            </button>
          </div>

          {measureMode === 'distance' ? (
            rulerDist !== null ? (
              <span>
                D = {rulerDist.toFixed(3)} {unitLabel} · ΔX{' '}
                {Math.abs(rulerPts[1].x - rulerPts[0].x).toFixed(2)} · ΔY{' '}
                {Math.abs(rulerPts[1].y - rulerPts[0].y).toFixed(2)}
              </span>
            ) : (
              <span>{lang === 'fr' ? 'Cliquez 2 points' : 'Click 2 points'}</span>
            )
          ) : rulerPts.length >= 3 ? (
            <span>
              S = {polyMetrics.area.toFixed(2)} {unitLabel}² · P = {polyMetrics.perimeter.toFixed(2)}{' '}
              {unitLabel} ({rulerPts.length} pts)
            </span>
          ) : (
            <span>
              {lang === 'fr'
                ? `Cliquez ${3 - rulerPts.length} pt(s) min.`
                : `Click ${3 - rulerPts.length} more pt(s)`}
            </span>
          )}

          {rulerPts.length > 0 && (
            <button
              type="button"
              onClick={() => setRulerPts([])}
              className="underline text-[11px] cursor-pointer"
            >
              {t(lang, 'rulerClear')}
            </button>
          )}
        </div>
      )}

      {tool === 'select' && (
        <div className="absolute top-14 right-3 z-10 px-3 py-1.5 rounded-md bg-sky-50 dark:bg-sky-950/95 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
          {lang === 'fr'
            ? 'Glissez pour sélectionner plusieurs zones (Shift pour ajouter)'
            : 'Drag a box to multi-select zones (Shift to add)'}
        </div>
      )}

      {/* Hover Inspector Tooltip (positioned directly via ref to avoid React re-renders) */}
      {hoveredZone && !marqueeRect && (
        <div
          ref={tooltipRef}
          className="pointer-events-none absolute z-20 px-3 py-2 rounded-md bg-slate-900/95 text-white border border-slate-700 text-xs shadow-sm max-w-[270px]"
          style={{
            left: Math.min(
              (lastCursorPxRef.current?.x ?? 0) + 14,
              (containerRef.current?.clientWidth ?? 800) - 280
            ),
            top: Math.max(12, (lastCursorPxRef.current?.y ?? 24) - 12),
            visibility: dragRef.current.dragging ? 'hidden' : 'visible',
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono font-semibold">{hoveredZone.code}</span>
            <span className="font-mono text-sky-300 tabular-nums">
              {hoveredZone.metadata.progress}%
            </span>
          </div>
          <div className="text-slate-300 truncate mt-0.5">{hoveredZone.name}</div>
          <div className="text-[11px] text-slate-400 truncate">{hoveredZone.metadata.lot}</div>
          <div className="mt-1 pt-1 border-t border-slate-700/80 flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
            <span>{hoveredZone.area.toFixed(2)} m²</span>
            <span>·</span>
            <span>L={hoveredZone.perimeter.toFixed(1)} m</span>
            <span>·</span>
            <span>#{hoveredZone.handle}</span>
          </div>
        </div>
      )}

      {/* Bottom-Left CAD Scale Bar & WCS Coordinates */}
      <div className="absolute bottom-3 left-3 z-10 flex items-center gap-3 px-3 py-1.5 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
        <span ref={zoomReadoutRef}>Zoom {zoomRatio}×</span>
        <span className="text-slate-300 dark:text-slate-700">|</span>
        <span>
          Grid {scaleBarUnits} {unitLabel}
        </span>
        <span
          ref={coordSepRef}
          className="text-slate-300 dark:text-slate-700"
          style={{ display: 'none' }}
        >
          |
        </span>
        <span ref={coordReadoutRef} style={{ display: 'none' }} />
      </div>

      {/* Interactive HiDPI Canvas Minimap + Live 60fps SVG Viewport Rect */}
      {showMinimap && (
        <div className="absolute bottom-14 left-3 z-10 rounded-md overflow-hidden bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 shadow-sm w-[184px]">
          <div className="flex items-center justify-between px-2 py-1 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400">
            <span>MINIMAP</span>
            <button
              type="button"
              onClick={fitToPlan}
              className="hover:text-sky-600 cursor-pointer"
              title="Reset view"
            >
              1:1
            </button>
          </div>
          <div className="relative w-full h-[108px] bg-slate-100/70 dark:bg-slate-950/80">
            <MinimapCanvasLayer
              zones={displayedZones}
              viewBox={plan.viewBox}
              selectedIds={selectedIds}
              deltaHighlights={deltaHighlights}
              showDeltaOverlay={showDeltaOverlay}
              darkMode={darkMode}
            />
            <svg
              ref={minimapRef}
              viewBox={`${plan.viewBox.minX} ${plan.viewBox.minY} ${plan.viewBox.width} ${plan.viewBox.height}`}
              className="absolute inset-0 w-full h-full block cursor-crosshair"
              onPointerDown={(e) => {
                e.stopPropagation();
                minimapDragRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                panFromMinimap(e.clientX, e.clientY, false);
              }}
              onPointerMove={(e) => {
                if (!minimapDragRef.current) return;
                panFromMinimap(e.clientX, e.clientY, false);
              }}
              onPointerUp={(e) => {
                if (minimapDragRef.current) {
                  minimapDragRef.current = false;
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  commitViewport(liveVbRef.current);
                }
              }}
            >
              <rect
                ref={minimapRectRef}
                x={culledVb.x}
                y={culledVb.y}
                width={culledVb.w}
                height={culledVb.h}
                fill="rgba(2, 132, 199, 0.14)"
                stroke="#0284C7"
                strokeWidth={Math.max(plan.viewBox.width * 0.012, 0.5)}
                pointerEvents="none"
              />
            </svg>
          </div>
        </div>
      )}

      {/* Bottom-Right Automatic Dynamic Legend */}
      <DynamicLegend
        lang={lang}
        entries={legendEntries}
        visible={prefs.showLegend}
        onToggleVisible={onToggleLegendVisible}
        hiddenKeys={hiddenLegendKeys}
        onToggleKey={(k) =>
          setHiddenLegendKeys((prev) => {
            const next = new Set(prev);
            if (next.has(k)) next.delete(k);
            else next.add(k);
            return next;
          })
        }
        onResetHidden={() => setHiddenLegendKeys(new Set())}
      />
    </div>
  );
}
