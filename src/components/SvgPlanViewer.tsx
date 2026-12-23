import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Grid,
  Maximize2,
  Minimize2,
  RotateCcw,
  Ruler,
  Tag,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { t } from '../i18n/translations';
import type {
  BackgroundEntity,
  PlanDocument,
  Point2D,
  VisualPreferences,
  ZoneEntity,
} from '../types/cad';
import { buildDynamicLegend, resolveZoneVisualStyle } from '../utils/symbology';
import { DynamicLegend } from './DynamicLegend';

interface SvgPlanViewerProps {
  plan: PlanDocument;
  visibleZones: ZoneEntity[];
  hiddenLayers: Set<string>;
  selectedIds: Set<string>;
  hoveredId: string | null;
  onHoverZone: (uuid: string | null) => void;
  onSelectZone: (uuid: string | null, multi: boolean) => void;
  prefs: VisualPreferences;
  onToggleLegendVisible: () => void;
  backgroundOpacity: number;
  darkMode: boolean;
  focusZoneTrigger?: { uuid: string; nonce: number } | null;
}

interface ViewBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function SvgPlanViewer({
  plan,
  visibleZones,
  hiddenLayers,
  selectedIds,
  hoveredId,
  onHoverZone,
  onSelectZone,
  prefs,
  onToggleLegendVisible,
  backgroundOpacity,
  darkMode,
  focusZoneTrigger,
}: SvgPlanViewerProps) {
  const lang = prefs.language;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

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
  const [rulerActive, setRulerActive] = useState(false);
  const [rulerPts, setRulerPts] = useState<Point2D[]>([]);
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

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (rulerActive && e.button === 0) {
      const pt = clientToWcs(e.clientX, e.clientY);
      if (pt) {
        setRulerPts((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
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
    if (dragRef.current.dragging) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragRef.current.dragging = false;
    }
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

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

  const rulerDist =
    rulerPts.length === 2
      ? Math.hypot(rulerPts[1].x - rulerPts[0].x, rulerPts[1].y - rulerPts[0].y)
      : null;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 h-full overflow-hidden bg-slate-50 dark:bg-[#0B1120] select-none"
    >
      {/* Top-Left Plan Header Strip */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-2 px-3 py-1.5 rounded-md bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 text-xs">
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
          onClick={() => {
            setRulerActive((r) => {
              if (r) setRulerPts([]);
              return !r;
            });
          }}
          title={t(lang, 'rulerTool')}
          className={`p-1.5 rounded cursor-pointer ${
            rulerActive
              ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          <Ruler className="w-4 h-4" />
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
          rulerActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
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
          if (!rulerActive && !dragRef.current.moved && e.target === svgRef.current) {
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
            const style = resolveZoneVisualStyle(zone, prefs.symbologyMode, plan, prefs, darkMode);
            const hasAnomaly =
              zone.validationStatus === 'ANOMALY' ||
              (zone.anomalies?.some((a) => !a.resolved && a.severity === 'critical') ?? false);
            const strokeHex = isSelected
              ? '#0284C7'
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
                  fillOpacity={isSelected ? 0.85 : isHovered ? 0.78 : 0.65}
                  stroke={strokeHex}
                  strokeDasharray={hasAnomaly && !isSelected ? `${strokeScale * 2} ${strokeScale}` : undefined}
                  strokeWidth={
                    isSelected
                      ? strokeScale * 2.3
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
                    if (rulerActive) return;
                    e.stopPropagation();
                    if (dragRef.current.moved) return;
                    onSelectZone(zone.uuid, e.shiftKey || e.metaKey || e.ctrlKey);
                  }}
                />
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

        {/* WCS Distance Ruler Overlay */}
        {rulerActive && rulerPts.length > 0 && (
          <g pointerEvents="none">
            {rulerPts.map((pt, i) => (
              <circle
                key={i}
                cx={pt.x}
                cy={-pt.y}
                r={strokeScale * 2.2}
                fill="#D97706"
                stroke="#FFFFFF"
                strokeWidth={strokeScale * 0.6}
              />
            ))}
            {rulerPts.length === 2 && (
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
          </g>
        )}
      </svg>

      {/* Ruler Readout */}
      {rulerActive && (
        <div className="absolute top-14 right-3 z-10 px-3 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/90 border border-amber-200 dark:border-amber-800 text-xs font-mono text-amber-900 dark:text-amber-200 flex items-center gap-3">
          {rulerDist !== null ? (
            <>
              <span>
                D = {rulerDist.toFixed(3)} {plan.zones[0]?.measurementUnit ?? 'm'}
              </span>
              <span className="text-amber-600/70">·</span>
              <span>
                ΔX {Math.abs(rulerPts[1].x - rulerPts[0].x).toFixed(2)} · ΔY{' '}
                {Math.abs(rulerPts[1].y - rulerPts[0].y).toFixed(2)}
              </span>
            </>
          ) : (
            <span>
              {lang === 'fr'
                ? 'Cliquez 2 points sur le plan WCS'
                : 'Click 2 points on WCS plan'}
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

      {/* Hover Inspector Tooltip */}
      {hoveredZone && tooltipPos && !dragRef.current.dragging && (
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
          Grid {scaleBarUnits} {plan.zones[0]?.measurementUnit ?? 'm'}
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
