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
import { buildDynamicLegend, resolveZoneVisualStyle } from '../utils/symbology';
import { DynamicLegend } from './DynamicLegend';

type ViewerTool = 'pan' | 'select' | 'measure';
type MeasureSubMode = 'distance' | 'area';

interface SvgPlanViewerProps {
  plan: PlanDocument;
  visibleZones: ZoneEntity[];
  hiddenLayers: Set<string>;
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

export function SvgPlanViewer({
  plan,
  visibleZones,
  hiddenLayers,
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
  const minimapRef = useRef<SVGSVGElement | null>(null);

  const initialVb: ViewBoxRect = {
    x: plan.viewBox.minX,
    y: plan.viewBox.minY,
    w: plan.viewBox.width,
    h: plan.viewBox.height,
  };

  const [vb, setVb] = useState<ViewBoxRect>(initialVb);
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
  const [cursorWcs, setCursorWcs] = useState<Point2D | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);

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

  useEffect(() => {
    setVb({
      x: plan.viewBox.minX,
      y: plan.viewBox.minY,
      w: plan.viewBox.width,
      h: plan.viewBox.height,
    });
    setHiddenLegendKeys(new Set());
  }, [plan.document.id, plan.viewBox.minX, plan.viewBox.minY, plan.viewBox.width, plan.viewBox.height]);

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
    setVb({
      x: z.centroid.x - finalW / 2,
      y: -z.centroid.y - finalH / 2,
      w: finalW,
      h: finalH,
    });
  }, [focusZoneTrigger, plan.zones, plan.viewBox.width, plan.viewBox.height]);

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
    setVb({
      x: cx - finalW / 2,
      y: -cy - finalH / 2,
      w: finalW,
      h: finalH,
    });
  }, [focusBoundsTrigger, plan.viewBox.width, plan.viewBox.height]);

  const fitToPlan = useCallback(() => {
    setVb({
      x: plan.viewBox.minX,
      y: plan.viewBox.minY,
      w: plan.viewBox.width,
      h: plan.viewBox.height,
    });
  }, [plan.viewBox]);

  const zoomAtFactor = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const svgEl = svgRef.current;
      if (!svgEl) return;
      const rect = svgEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const relX = clientX !== undefined ? (clientX - rect.left) / rect.width : 0.5;
      const relY = clientY !== undefined ? (clientY - rect.top) / rect.height : 0.5;

      setVb((prev) => {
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

        return {
          x: focusX - (focusX - prev.x) * ratio,
          y: focusY - (focusY - prev.y) * ratio,
          w: nextW,
          h: nextH,
        };
      });
    },
    [plan.viewBox.width]
  );

  const clientToWcs = (clientX: number, clientY: number): Point2D | null => {
    const svgEl = svgRef.current;
    if (!svgEl) return null;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const scale = Math.min(rect.width / vb.w, rect.height / vb.h);
    const renderedW = rect.width / scale;
    const renderedH = rect.height / scale;
    const offsetX = vb.x - (renderedW - vb.w) / 2;
    const offsetY = vb.y - (renderedH - vb.h) / 2;
    const svgX = offsetX + ((clientX - rect.left) / rect.width) * renderedW;
    const svgY = offsetY + ((clientY - rect.top) / rect.height) * renderedH;
    return { x: svgX, y: -svgY };
  };

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.86 : 1.16;
      zoomAtFactor(factor, e.clientX, e.clientY);
    },
    [zoomAtFactor]
  );

  const legendEntries = useMemo(
    () => buildDynamicLegend(visibleZones, prefs.symbologyMode, plan, prefs, darkMode),
    [visibleZones, prefs, plan, darkMode]
  );

  const displayedZones = useMemo(() => {
    if (hiddenLegendKeys.size === 0) return visibleZones;
    return visibleZones.filter((z) => {
      const style = resolveZoneVisualStyle(z, prefs.symbologyMode, plan, prefs, darkMode);
      return !hiddenLegendKeys.has(style.key);
    });
  }, [visibleZones, hiddenLegendKeys, prefs, plan, darkMode]);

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
    dragRef.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startVb: vb,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();

    const wcs = clientToWcs(e.clientX, e.clientY);
    if (wcs) {
      setCursorWcs(wcs);
      setTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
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

    setVb({
      ...dragRef.current.startVb,
      x: dragRef.current.startVb.x - dxPx / scale,
      y: dragRef.current.startVb.y - dyPx / scale,
    });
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
        const matched = displayedZones
          .filter((z) => {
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
    }
  };

  const panFromMinimap = useCallback(
    (clientX: number, clientY: number) => {
      const mmEl = minimapRef.current;
      if (!mmEl) return;
      const rect = mmEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const relX = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const relY = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      const targetSvgX = plan.viewBox.minX + relX * plan.viewBox.width;
      const targetSvgY = plan.viewBox.minY + relY * plan.viewBox.height;
      setVb((prev) => ({
        ...prev,
        x: targetSvgX - prev.w / 2,
        y: targetSvgY - prev.h / 2,
      }));
    },
    [plan.viewBox]
  );

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const zoomRatio = Number((plan.viewBox.width / vb.w).toFixed(2));
  const hoveredZone = hoveredId ? displayedZones.find((z) => z.uuid === hoveredId) ?? null : null;

  const visibleBackgrounds = plan.backgroundEntities.filter(
    (b) => !hiddenLayers.has(b.layer)
  );

  const rawStep = vb.w / 10;
  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(0.1, rawStep))));
  const gridStep = rawStep / pow10 > 5 ? pow10 * 5 : rawStep / pow10 > 2 ? pow10 * 2 : pow10;
  const scaleBarUnits = gridStep;
  const strokeScale = Math.max(0.18, vb.w * 0.0022);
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
          onClick={() => zoomAtFactor(0.8)}
          title="Zoom +"
          className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomAtFactor(1.25)}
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

      {/* Interactive Native Vector SVG Canvas */}
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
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
          setCursorWcs(null);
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
            x={vb.x - vb.w}
            y={vb.y - vb.h}
            width={vb.w * 3}
            height={vb.h * 3}
            fill="url(#cad-grid-pattern)"
            pointerEvents="none"
          />
        )}

        {/* Background & Reference CAD Layers */}
        <g opacity={backgroundOpacity} pointerEvents="none">
          {visibleBackgrounds.map((bg: BackgroundEntity) => (
            <g key={bg.id}>
              {bg.d && (
                <path
                  d={bg.d}
                  fill={bg.fill ?? 'none'}
                  stroke={darkMode && bg.stroke === '#0F172A' ? '#CBD5E1' : bg.stroke}
                  strokeWidth={Math.max(bg.strokeWidth, strokeScale * 0.65)}
                  strokeDasharray={bg.dashArray}
                  opacity={bg.opacity ?? 1}
                />
              )}
              {bg.label && bg.labelPosition && bg.labelVariant === 'callout' && (
                <g transform={`translate(${bg.labelPosition.x}, ${-bg.labelPosition.y})`}>
                  <circle
                    r={Math.max(3.2, strokeScale * 6)}
                    fill={bg.labelColor ?? '#64748B'}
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
                      fill={bg.labelColor ?? '#0284C7'}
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
          ))}
        </g>

        {/* Extracted Engineering Zones */}
        <g>
          {displayedZones.map((zone) => {
            const isSelected = selectedIds.has(zone.uuid);
            const isHovered = hoveredId === zone.uuid;
            const deltaKind = showDeltaOverlay ? deltaHighlights?.[zone.uuid] : undefined;
            const style = resolveZoneVisualStyle(zone, prefs.symbologyMode, plan, prefs, darkMode);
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
                      : style.strokeHex;

            return (
              <g key={zone.uuid}>
                <path
                  id={`zone-${zone.uuid}`}
                  data-handle={zone.handle}
                  data-layer={zone.layer}
                  data-code={zone.code}
                  d={zone.geometry.d}
                  fillRule={zone.geometry.fillRule}
                  fill={style.fillHex}
                  fillOpacity={isSelected ? 0.85 : isHovered ? 0.78 : deltaKind ? 0.82 : 0.65}
                  stroke={strokeHex}
                  strokeDasharray={
                    hasAnomaly && !isSelected && !deltaKind
                      ? `${strokeScale * 2} ${strokeScale}`
                      : deltaKind === 'added'
                        ? `${strokeScale * 2.5} ${strokeScale * 1.1}`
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
                  className="transition-opacity duration-150 cursor-pointer"
                  onMouseEnter={() => onHoverZone(zone.uuid)}
                  onMouseLeave={() => onHoverZone(null)}
                  onClick={(e) => {
                    if (tool !== 'pan') return;
                    e.stopPropagation();
                    if (dragRef.current.moved) return;
                    onSelectZone(zone.uuid, e.shiftKey || e.metaKey || e.ctrlKey);
                  }}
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
                {showLabels && (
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

      {/* Hover Inspector Tooltip */}
      {hoveredZone && tooltipPos && !dragRef.current.dragging && !marqueeRect && (
        <div
          className="pointer-events-none absolute z-20 px-3 py-2 rounded-md bg-slate-900/95 text-white border border-slate-700 text-xs shadow-sm max-w-[270px]"
          style={{
            left: Math.min(tooltipPos.x + 14, (containerRef.current?.clientWidth ?? 800) - 280),
            top: Math.max(12, tooltipPos.y - 12),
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
        <span>Zoom {zoomRatio}×</span>
        <span className="text-slate-300 dark:text-slate-700">|</span>
        <span>
          Grid {scaleBarUnits} {unitLabel}
        </span>
        {cursorWcs && (
          <>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <span>
              X {cursorWcs.x.toFixed(2)} · Y {cursorWcs.y.toFixed(2)}
            </span>
          </>
        )}
      </div>

      {/* Interactive Minimap (Bottom-Left above scale bar) */}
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
          <svg
            ref={minimapRef}
            viewBox={`${plan.viewBox.minX} ${plan.viewBox.minY} ${plan.viewBox.width} ${plan.viewBox.height}`}
            className="w-full h-[108px] block cursor-crosshair bg-slate-100/70 dark:bg-slate-950/80"
            onPointerDown={(e) => {
              e.stopPropagation();
              minimapDragRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              panFromMinimap(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (!minimapDragRef.current) return;
              panFromMinimap(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (minimapDragRef.current) {
                minimapDragRef.current = false;
                try {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
            }}
          >
            {displayedZones.map((z) => {
              const isSel = selectedIds.has(z.uuid);
              const dKind = showDeltaOverlay ? deltaHighlights?.[z.uuid] : undefined;
              return (
                <path
                  key={z.uuid}
                  d={z.geometry.d}
                  fillRule={z.geometry.fillRule}
                  fill={
                    isSel
                      ? '#0284C7'
                      : dKind === 'added'
                        ? '#10B981'
                        : dKind === 'updated'
                          ? '#F59E0B'
                          : darkMode
                            ? '#475569'
                            : '#94A3B8'
                  }
                  fillOpacity={isSel || dKind ? 0.9 : 0.6}
                  stroke="none"
                />
              );
            })}
            <rect
              x={vb.x}
              y={vb.y}
              width={vb.w}
              height={vb.h}
              fill="rgba(2, 132, 199, 0.14)"
              stroke="#0284C7"
              strokeWidth={Math.max(plan.viewBox.width * 0.012, 0.5)}
              pointerEvents="none"
            />
          </svg>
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

