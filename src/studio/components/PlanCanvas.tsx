import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Crosshair,
  FastForward,
  Grid,
  Hand,
  Layers,
  Maximize2,
  MousePointer2,
  Pause,
  Play,
  PlusCircle,
  RotateCcw,
  Ruler,
  Square,
  Tag,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BHS_EQUIPMENT_CATALOG } from '../schema/catalogs';
import type {
  AirportProject,
  AppLanguage,
  BhsEquipmentType,
  CirculationNode,
  EntityGeometry,
  LayerVisibilityState,
  ModuleId,
  Point2D,
  ThemeMode,
  Zone,
} from '../schema/types';
import { buildRouteGeometry, getSegmentPolyline } from '../engines/circulationEngine';
import { computeParticlesAtTime, type AnimatedTrack } from '../engines/animationEngine';
import { mergeBBoxes, wcsBBoxToSvgViewBox } from '../engines/geometryEngine';
import { applyScenarioOverrides } from '../engines/scenarioEngine';
import { analyzePassengerFlows } from '../engines/passengerFlowEngine';
import { analyzeBhsSystem } from '../engines/bhsEngine';
import { ACCESS_LABELS } from '../i18n';

export type CanvasTool = 'select' | 'pan' | 'measure-dist' | 'measure-area' | 'add-node' | 'add-segment' | 'place-bhs';
export type SymbologyMode = 'CATEGORY' | 'LOT' | 'DOMAIN' | 'ACCESS' | 'CONSTRUCTION_STATUS' | 'CONSTRUCTION_PROGRESS' | 'HEATMAP';

export interface SelectionTarget {
  kind: 'ZONE' | 'NODE' | 'SEGMENT' | 'EQUIPMENT' | 'ISSUE';
  id: string;
  multi?: boolean;
}

interface PlanCanvasProps {
  project: AirportProject;
  activeModule: ModuleId;
  activeLevelId: string;
  activeScenarioId: string;
  visibility: LayerVisibilityState;
  symbology: SymbologyMode;
  onChangeSymbology: (s: SymbologyMode) => void;
  onToggleVisibility: (k: keyof LayerVisibilityState) => void;
  onApplyPreset: (presetId: string) => void;
  selectedTargets: SelectionTarget[];
  onSelect: (target: SelectionTarget | null, additive?: boolean) => void;
  onJumpToLevel: (levelId: string) => void;
  pendingBhsType: BhsEquipmentType | null;
  onPlaceNode: (pos: Point2D) => void;
  onConnectNodes: (fromId: string, toId: string) => void;
  onPlaceBhsEquipment: (type: BhsEquipmentType, pos: Point2D) => void;
  focusPointTrigger?: { point: Point2D; nonce: number } | null;
  svgRefExternal?: React.RefObject<SVGSVGElement | null>;
  lang: AppLanguage;
  theme: ThemeMode;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStopAnim: () => void;
  animSpeed: number;
  onChangeAnimSpeed: (s: number) => void;
  progressiveReveal: boolean;
  onToggleProgressiveReveal: () => void;
  densityFactor: number;
  onChangeDensity: (d: number) => void;
  timelineMaxSec?: number;
  showTimelineBar: boolean;
}

interface ViewBox { x: number; y: number; w: number; h: number; }

function progressColor(pct: number): string {
  if (pct <= 0) return '#94A3B8';
  if (pct < 30) return '#F59E0B';
  if (pct < 65) return '#0EA5E9';
  if (pct < 100) return '#6366F1';
  return '#10B981';
}

function heatColor(pct: number | null): string {
  if (pct === null) return '#94A3B8';
  if (pct < 50) return '#10B981';
  if (pct < 75) return '#84CC16';
  if (pct < 95) return '#F59E0B';
  return '#EF4444';
}

function domainColor(domain: string): string {
  switch (domain) {
    case 'LANDSIDE_PUBLIC': return '#3B82F6';
    case 'AIRSIDE_CONTROLLED': return '#6366F1';
    case 'OPERATIONAL': return '#64748B';
    case 'BHS': return '#06B6D4';
    case 'EXTERNAL_VEHICLE': return '#F97316';
    default: return '#94A3B8';
  }
}

export function PlanCanvas({
  project, activeModule, activeLevelId, activeScenarioId,
  visibility, symbology, onChangeSymbology, onToggleVisibility, onApplyPreset,
  selectedTargets, onSelect, onJumpToLevel, pendingBhsType,
  onPlaceNode, onConnectNodes, onPlaceBhsEquipment,
  focusPointTrigger, svgRefExternal, lang, theme,
  isPlaying, onTogglePlay, onStopAnim, animSpeed, onChangeAnimSpeed,
  progressiveReveal, onToggleProgressiveReveal, densityFactor, onChangeDensity,
  timelineMaxSec = 60, showTimelineBar,
}: PlanCanvasProps) {
  const internalSvgRef = useRef<SVGSVGElement | null>(null);
  const svgRef = svgRefExternal ?? internalSvgRef;
  const particleLayerRef = useRef<SVGGElement | null>(null);
  const [tool, setTool] = useState<CanvasTool>('select');
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [connectStartNodeId, setConnectStartNodeId] = useState<string | null>(null);
  const [measurePts, setMeasurePts] = useState<Point2D[]>([]);
  const [cursorWcs, setCursorWcs] = useState<Point2D | null>(null);
  const [hoverZone, setHoverZone] = useState<Zone | null>(null);
  const [timelineSec, setTimelineSec] = useState(0);
  const animTimeRef = useRef(0);

  // Switch into BHS placement tool automatically when catalog item chosen
  useEffect(() => {
    if (pendingBhsType) setTool('place-bhs');
    else if (tool === 'place-bhs') setTool('select');
  }, [pendingBhsType]);

  // Memoized lookups
  const geomById = useMemo(() => new Map(project.geometries.map((g) => [g.id, g])), [project.geometries]);
  const catById = useMemo(() => new Map(project.categories.map((c) => [c.id, c])), [project.categories]);
  const lotById = useMemo(() => new Map(project.lots.map((l) => [l.id, l])), [project.lots]);
  const nodeById = useMemo(() => new Map(project.nodes.map((n) => [n.id, n])), [project.nodes]);
  const progByZone = useMemo(() => new Map(project.progressRecords.map((r) => [r.zoneId, r])), [project.progressRecords]);
  const statusById = useMemo(() => new Map(project.constructionStatuses.map((s) => [s.id, s])), [project.constructionStatuses]);

  const effective = useMemo(() => applyScenarioOverrides(project, activeScenarioId), [project, activeScenarioId]);
  const paxAnalysis = useMemo(
    () => analyzePassengerFlows(effective.passengerFlows, project.routes, project.nodes, effective.segments, project.zones, project.levels, { disabledSegmentIds: effective.disabledSegmentIds, disabledZoneIds: effective.disabledZoneIds }),
    [effective, project.routes, project.nodes, project.zones, project.levels]
  );
  const bhsAnalysis = useMemo(
    () => analyzeBhsSystem(effective.equipment, effective.baggageFlows, { disabledEquipmentIds: effective.disabledEquipmentIds }),
    [effective]
  );

  // Active level geometry bounds
  const baseViewBox = useMemo<ViewBox>(() => {
    const levelGeoms = project.geometries.filter((g) => g.levelId === activeLevelId);
    const levelNodes = project.nodes.filter((n) => n.levelId === activeLevelId);
    const boxes = levelGeoms.map((g) => g.bbox);
    for (const n of levelNodes) boxes.push({ minX: n.position.x - 4, minY: n.position.y - 4, maxX: n.position.x + 4, maxY: n.position.y + 4 });
    const raw = wcsBBoxToSvgViewBox(mergeBBoxes(boxes), 0.08);
    return { x: raw.minX, y: raw.minY, w: raw.width, h: raw.height };
  }, [project.geometries, project.nodes, activeLevelId]);

  const [vb, setVb] = useState<ViewBox>(baseViewBox);
  useEffect(() => { setVb(baseViewBox); }, [activeLevelId, project.id]);

  useEffect(() => {
    if (!focusPointTrigger) return;
    setVb((prev) => {
      const w = Math.min(prev.w, 60);
      const h = (w / prev.w) * prev.h;
      return { x: focusPointTrigger.point.x - w / 2, y: -focusPointTrigger.point.y - h / 2, w, h };
    });
  }, [focusPointTrigger]);

  const levelBgGeoms = useMemo(() => {
    const zoneGeomIds = new Set(project.zones.flatMap((z) => z.geometryRefs));
    return project.geometries.filter((g) => g.levelId === activeLevelId && !zoneGeomIds.has(g.id));
  }, [project.geometries, project.zones, activeLevelId]);

  const levelZones = useMemo(() => project.zones.filter((z) => z.levelId === activeLevelId), [project.zones, activeLevelId]);
  const levelNodes = useMemo(() => project.nodes.filter((n) => n.levelId === activeLevelId), [project.nodes, activeLevelId]);
  const levelSegments = useMemo(
    () => effective.segments.filter((s) => s.levelId === activeLevelId && !s.isVerticalTransition),
    [effective.segments, activeLevelId]
  );
  const levelEquipment = useMemo(() => effective.equipment.filter((e) => e.levelId === activeLevelId), [effective.equipment, activeLevelId]);
  const levelIssues = useMemo(
    () => project.validationIssues.filter((i) => i.status === 'OPEN' && i.levelId === activeLevelId && i.locationWcs),
    [project.validationIssues, activeLevelId]
  );

  const selectedIds = useMemo(() => new Set(selectedTargets.map((t) => `${t.kind}:${t.id}`)), [selectedTargets]);
  const segLoadById = useMemo(() => new Map(paxAnalysis.segmentLoads.map((s) => [s.segmentId, s])), [paxAnalysis]);
  const eqLoadById = useMemo(() => new Map(bhsAnalysis.equipmentLoads.map((e) => [e.equipmentId, e])), [bhsAnalysis]);
  const zoneLoadById = useMemo(() => new Map(paxAnalysis.zoneLoads.map((z) => [z.zoneId, z])), [paxAnalysis]);

  // Build decoupled VISUAL animation tracks for the active floor
  const animatedTracks = useMemo<AnimatedTrack[]>(() => {
    const tracks: AnimatedTrack[] = [];
    const fc = project.graphicStyle.flowColors;
    const routeById = new Map(project.routes.map((r) => [r.id, r]));

    // Passenger flows
    for (const pf of effective.passengerFlows) {
      if (!pf.visible) continue;
      if (pf.type === 'DEPARTURE' && !visibility.paxDeparture) continue;
      if (pf.type === 'ARRIVAL' && !visibility.paxArrival) continue;
      if (pf.type.startsWith('TRANSFER') && !visibility.paxTransfer) continue;
      if (pf.scope === 'LANDSIDE' && !visibility.landside) continue;
      if (pf.scope === 'AIRSIDE' && !visibility.airside) continue;
      const route = routeById.get(pf.routeId);
      if (!route) continue;
      const rg = buildRouteGeometry(route, project.nodes, effective.segments, project.levels);
      const chunks = rg.segmentsByLevel[activeLevelId] ?? [];
      const rate = pf.hourlyRate.value ?? 200;
      const color =
        pf.type === 'DEPARTURE' ? fc.departure :
        pf.type === 'ARRIVAL' ? fc.arrival :
        pf.type.startsWith('TRANSFER') ? fc.transfer :
        pf.type === 'PRM' ? fc.prm : fc.public;

      chunks.forEach((pts, idx) => {
        tracks.push({
          id: `trk-pax-${pf.id}-${idx}`,
          kind: 'PASSENGER',
          colorHex: color,
          points: pts,
          lengthMeters: 0,
          particleCount: Math.max(2, Math.min(10, Math.round(rate / 95))),
          speedScale: 0.9,
          label: pf.code,
        });
      });
    }

    // Vehicle flows
    if (visibility.vehicles) {
      for (const vf of project.vehicleFlows) {
        if (!vf.visible) continue;
        const route = routeById.get(vf.routeId);
        if (!route) continue;
        const rg = buildRouteGeometry(route, project.nodes, effective.segments, project.levels);
        const chunks = rg.segmentsByLevel[activeLevelId] ?? [];
        chunks.forEach((pts, idx) => {
          tracks.push({
            id: `trk-veh-${vf.id}-${idx}`,
            kind: 'VEHICLE',
            colorHex: vf.colorHex || fc.vehicle,
            points: pts,
            lengthMeters: 0,
            particleCount: Math.max(2, Math.min(8, Math.round((vf.hourlyVehicles.value ?? 60) / 55))),
            speedScale: 1.55,
          });
        });
      }
    }

    // BHS baggage flows
    if (visibility.bhs) {
      const eqById = new Map(effective.equipment.map((e) => [e.id, e]));
      for (const bf of effective.baggageFlows) {
        if (!bf.visible) continue;
        const chainInfo = bhsAnalysis.activeChainByFlowId[bf.id];
        if (!chainInfo || chainInfo.blocked) continue;
        const pts: Point2D[] = [];
        for (const eid of chainInfo.chainIds) {
          const eq = eqById.get(eid);
          if (eq && eq.levelId === activeLevelId) pts.push(eq.position);
        }
        if (pts.length >= 2) {
          tracks.push({
            id: `trk-bhs-${bf.id}`,
            kind: 'BAGGAGE',
            colorHex: bf.colorHex || fc.baggage,
            points: pts,
            lengthMeters: 0,
            particleCount: Math.max(3, Math.min(12, Math.round((bf.hourlyBags.value ?? 300) / 80))),
            speedScale: 1.1,
          });
        }
      }
    }
    return tracks;
  }, [effective, project.routes, project.nodes, project.levels, project.vehicleFlows, project.graphicStyle.flowColors, activeLevelId, visibility, bhsAnalysis]);

  // Direct DOM particle update via requestAnimationFrame — silky 60fps without React re-render overhead!
  const renderParticlesToDom = useCallback((tSec: number) => {
    const g = particleLayerRef.current;
    if (!g) return;
    const pts = computeParticlesAtTime(animatedTracks, tSec, {
      densityFactor: densityFactor * project.graphicStyle.particleDensity,
      progressiveReveal,
    });
    const svgNs = 'http://www.w3.org/2000/svg';
    while (g.firstChild) g.removeChild(g.firstChild);
    for (const p of pts) {
      if (p.kind === 'VEHICLE') {
        const rect = document.createElementNS(svgNs, 'rect');
        rect.setAttribute('x', String(p.x - 1.55));
        rect.setAttribute('y', String(-p.y - 0.85));
        rect.setAttribute('width', '3.1');
        rect.setAttribute('height', '1.7');
        rect.setAttribute('rx', '0.4');
        rect.setAttribute('fill', p.colorHex);
        rect.setAttribute('fill-opacity', String(p.opacity));
        rect.setAttribute('transform', `rotate(${p.angleDeg} ${p.x} ${-p.y})`);
        g.appendChild(rect);
      } else if (p.kind === 'BAGGAGE') {
        const rect = document.createElementNS(svgNs, 'rect');
        rect.setAttribute('x', String(p.x - 0.85));
        rect.setAttribute('y', String(-p.y - 0.65));
        rect.setAttribute('width', '1.7');
        rect.setAttribute('height', '1.3');
        rect.setAttribute('rx', '0.25');
        rect.setAttribute('fill', p.colorHex);
        rect.setAttribute('stroke', theme === 'dark' ? '#0F172A' : '#FFFFFF');
        rect.setAttribute('stroke-width', '0.2');
        rect.setAttribute('fill-opacity', String(p.opacity));
        rect.setAttribute('transform', `rotate(${p.angleDeg} ${p.x} ${-p.y})`);
        g.appendChild(rect);
      } else {
        const circle = document.createElementNS(svgNs, 'circle');
        circle.setAttribute('cx', String(p.x));
        circle.setAttribute('cy', String(-p.y));
        circle.setAttribute('r', '0.95');
        circle.setAttribute('fill', p.colorHex);
        circle.setAttribute('fill-opacity', String(p.opacity));
        if (project.graphicStyle.glowEnabled && theme === 'dark') {
          circle.setAttribute('filter', 'url(#kjl-glow)');
        }
        g.appendChild(circle);
      }
    }
  }, [animatedTracks, densityFactor, progressiveReveal, project.graphicStyle.particleDensity, project.graphicStyle.glowEnabled, theme]);

  useEffect(() => {
    renderParticlesToDom(animTimeRef.current);
  }, [renderParticlesToDom]);

  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    let lastTs = performance.now();
    let uiTick = 0;
    const step = (ts: number) => {
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      animTimeRef.current = (animTimeRef.current + dt * animSpeed) % timelineMaxSec;
      renderParticlesToDom(animTimeRef.current);
      if (++uiTick % 8 === 0) setTimelineSec(animTimeRef.current);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, animSpeed, timelineMaxSec, renderParticlesToDom]);

  // Pointer pan/zoom helpers
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; startVb: ViewBox } | null>(null);

  const clientToWcs = useCallback((cx: number, cy: number): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / vb.w, rect.height / vb.h);
    const rW = rect.width / scale;
    const rH = rect.height / scale;
    const ox = vb.x - (rW - vb.w) / 2;
    const oy = vb.y - (rH - vb.h) / 2;
    const sx = ox + ((cx - rect.left) / rect.width) * rW;
    const sy = oy + ((cy - rect.top) / rect.height) * rH;
    return { x: Number(sx.toFixed(2)), y: Number((-sy).toFixed(2)) };
  }, [vb, svgRef]);

  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const rx = cx !== undefined ? (cx - rect.left) / rect.width : 0.5;
    const ry = cy !== undefined ? (cy - rect.top) / rect.height : 0.5;
    setVb((prev) => {
      const nextW = Math.max(8, Math.min(baseViewBox.w * 6, prev.w * factor));
      const ratio = nextW / prev.w;
      const nextH = prev.h * ratio;
      const fx = prev.x + rx * prev.w;
      const fy = prev.y + ry * prev.h;
      return { x: fx - (fx - prev.x) * ratio, y: fy - (fy - prev.y) * ratio, w: nextW, h: nextH };
    });
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    zoomBy(e.deltaY > 0 ? 1.15 : 0.87, e.clientX, e.clientY);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToWcs(e.clientX, e.clientY);
    if (e.button === 1 || tool === 'pan') {
      dragRef.current = { active: true, startX: e.clientX, startY: e.clientY, startVb: vb };
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    if (!pt) return;
    if (tool === 'measure-dist' || tool === 'measure-area') {
      setMeasurePts((prev) => [...prev, pt]);
    } else if (tool === 'add-node') {
      onPlaceNode(pt);
      setTool('select');
    } else if (tool === 'place-bhs' && pendingBhsType) {
      onPlaceBhsEquipment(pendingBhsType, pt);
    } else if (tool === 'select' && e.target === svgRef.current) {
      onSelect(null);
      setConnectStartNodeId(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    setCursorWcs(clientToWcs(e.clientX, e.clientY));
    if (!dragRef.current?.active) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scale = Math.min(rect.width / dragRef.current.startVb.w, rect.height / dragRef.current.startVb.h);
    const dx = (e.clientX - dragRef.current.startX) / scale;
    const dy = (e.clientY - dragRef.current.startY) / scale;
    setVb({
      ...dragRef.current.startVb,
      x: dragRef.current.startVb.x - dx,
      y: dragRef.current.startVb.y - dy,
    });
  };

  const handlePointerUp = () => { dragRef.current = null; };

  const zoneFill = (z: Zone): { fill: string; stroke: string; opacity: number } => {
    if (effective.disabledZoneIds.has(z.id)) {
      return { fill: '#EF4444', stroke: '#DC2626', opacity: 0.35 };
    }
    if (symbology === 'CONSTRUCTION_STATUS' || visibility.constructionZones && !visibility.functionalZoning) {
      const rec = progByZone.get(z.id);
      const st = statusById.get(rec?.status ?? 'NOT_STARTED');
      const col = st?.colorHex ?? '#94A3B8';
      return { fill: col, stroke: col, opacity: theme === 'dark' ? 0.34 : 0.28 };
    }
    if (symbology === 'CONSTRUCTION_PROGRESS') {
      const rec = progByZone.get(z.id);
      const col = progressColor(rec?.percentComplete ?? 0);
      return { fill: col, stroke: col, opacity: theme === 'dark' ? 0.34 : 0.28 };
    }
    if (symbology === 'HEATMAP' || visibility.heatmap) {
      const zl = zoneLoadById.get(z.id);
      const col = heatColor(zl?.utilizationPct ?? null);
      return { fill: col, stroke: col, opacity: zl ? 0.42 : 0.14 };
    }
    if (symbology === 'LOT') {
      const lot = lotById.get(z.lotId ?? '');
      const col = lot?.colorHex ?? '#94A3B8';
      return { fill: col, stroke: col, opacity: project.graphicStyle.zoneFillOpacity };
    }
    if (symbology === 'ACCESS') {
      const col = ACCESS_LABELS[z.accessRestriction]?.color ?? '#64748B';
      return { fill: col, stroke: col, opacity: project.graphicStyle.zoneFillOpacity };
    }
    if (symbology === 'DOMAIN') {
      const cat = catById.get(z.categoryId);
      const col = domainColor(cat?.domain ?? 'CUSTOM');
      return { fill: col, stroke: col, opacity: project.graphicStyle.zoneFillOpacity };
    }
    const cat = catById.get(z.categoryId);
    const col = z.colorOverride ?? cat?.colorHex ?? '#94A3B8';
    return { fill: col, stroke: col, opacity: project.graphicStyle.zoneFillOpacity };
  };

  // Compute live measure readout
  const measureReadout = useMemo(() => {
    if (measurePts.length < 2) return null;
    let dist = 0;
    for (let i = 0; i < measurePts.length - 1; i++) {
      dist += Math.hypot(measurePts[i + 1].x - measurePts[i].x, measurePts[i + 1].y - measurePts[i].y);
    }
    if (tool === 'measure-area' && measurePts.length >= 3) {
      dist += Math.hypot(measurePts[0].x - measurePts[measurePts.length - 1].x, measurePts[0].y - measurePts[measurePts.length - 1].y);
      let s = 0;
      for (let i = 0; i < measurePts.length; i++) {
        const j = (i + 1) % measurePts.length;
        s += measurePts[i].x * measurePts[j].y - measurePts[j].x * measurePts[i].y;
      }
      return { dist, area: Math.abs(s) / 2 };
    }
    return { dist, area: null };
  }, [measurePts, tool]);

  const activeLevel = project.levels.find((l) => l.id === activeLevelId);
  const scaleMeters = vb.w > 220 ? 50 : vb.w > 100 ? 20 : vb.w > 40 ? 10 : 5;

  const isFlowRelevant = (segDomain: string) => {
    if (segDomain === 'LANDSIDE') return visibility.landside;
    if (segDomain === 'AIRSIDE') return visibility.airside;
    if (segDomain === 'VEHICLE') return visibility.vehicles;
    if (segDomain === 'BHS') return visibility.bhs;
    return true;
  };

  return (
    <div className="relative flex-1 min-w-0 h-full overflow-hidden studio-canvas-bg select-none">
      {/* Main Native Vector SVG Canvas */}
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        preserveAspectRatio="xMidYMid meet"
        className={`w-full h-full block ${tool === 'pan' ? 'cursor-grab active:cursor-grabbing' : tool === 'add-node' || tool === 'place-bhs' || tool.startsWith('measure') ? 'cursor-crosshair' : 'cursor-default'}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => { handlePointerUp(); setCursorWcs(null); }}
      >
        <defs>
          <filter id="kjl-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="1.1" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <marker id="kjl-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={theme === 'dark' ? '#94A3B8' : '#475569'} />
          </marker>
          <pattern id="kjl-cad-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke={theme === 'dark' ? 'rgba(148,163,184,0.06)' : 'rgba(100,116,139,0.09)'} strokeWidth="0.25" />
          </pattern>
        </defs>

        {/* Subtle CAD Drafting Grid */}
        {visibility.grid && (
          <rect x={vb.x - 100} y={vb.y - 100} width={vb.w + 200} height={vb.h + 200} fill="url(#kjl-cad-grid)" pointerEvents="none" />
        )}

        {/* Layer 1: Read-only Architectural / CAD Background Entities */}
        {visibility.dwgGeometry && (
          <g opacity={project.graphicStyle.backgroundOpacity} pointerEvents="none">
            {levelBgGeoms.map((g: EntityGeometry) => (
              <path
                key={g.id}
                d={g.svgPath}
                fill="none"
                stroke={theme === 'dark' ? '#475569' : g.trueColorHex}
                strokeWidth={g.strokeWidth ?? 0.5}
                strokeDasharray={g.dashArray}
                opacity={g.opacity ?? 0.75}
              />
            ))}
          </g>
        )}

        {/* Layer 2: Functional / Construction / Heatmap Zones */}
        {(visibility.functionalZoning || visibility.constructionZones || visibility.heatmap) && (
          <g>
            {levelZones.map((z) => {
              const st = zoneFill(z);
              const isSel = selectedIds.has(`ZONE:${z.id}`);
              const isHov = hoverZone?.id === z.id;
              const isClosedInScn = effective.disabledZoneIds.has(z.id);
              const firstG = geomById.get(z.geometryRefs[0]);
              const cx = firstG?.centroid.x ?? 0;
              const cy = -(firstG?.centroid.y ?? 0);
              const rec = progByZone.get(z.id);

              return (
                <g
                  key={z.id}
                  onMouseEnter={() => setHoverZone(z)}
                  onMouseLeave={() => setHoverZone(null)}
                  onClick={(e) => {
                    if (tool !== 'select') return;
                    e.stopPropagation();
                    onSelect({ kind: 'ZONE', id: z.id }, e.shiftKey);
                  }}
                  className="cursor-pointer transition-opacity"
                >
                  {z.geometryRefs.map((ref) => {
                    const g = geomById.get(ref);
                    if (!g) return null;
                    return (
                      <path
                        key={ref}
                        d={g.svgPath}
                        fill={st.fill}
                        fillOpacity={isSel ? Math.min(0.6, st.opacity + 0.24) : isHov ? st.opacity + 0.12 : st.opacity}
                        fillRule={g.fillRule}
                        stroke={isSel ? (theme === 'dark' ? '#38BDF8' : '#0284C7') : isClosedInScn ? '#EF4444' : st.stroke}
                        strokeWidth={isSel ? 1.15 : isClosedInScn ? 0.85 : 0.45}
                        strokeDasharray={isClosedInScn ? '2 1.2' : undefined}
                      />
                    );
                  })}
                  {visibility.labels && (
                    <text
                      x={cx}
                      y={visibility.areaLabels ? cy - 0.8 : cy + 0.4}
                      textAnchor="middle"
                      fontSize={z.areaMeters2 > 450 ? 2.6 : 2.0}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                      fill={theme === 'dark' ? '#E2E8F0' : '#0F172A'}
                      pointerEvents="none"
                    >
                      {z.code}
                    </text>
                  )}
                  {visibility.areaLabels && (
                    <text
                      x={cx}
                      y={cy + 2.1}
                      textAnchor="middle"
                      fontSize={1.7}
                      fontFamily="var(--font-mono)"
                      fill={theme === 'dark' ? '#94A3B8' : '#475569'}
                      pointerEvents="none"
                    >
                      {visibility.constructionZones && !visibility.functionalZoning
                        ? `${rec?.percentComplete ?? 0}%`
                        : `${Math.round(z.areaMeters2)} m²`}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* BHS Conveyor Links */}
        {visibility.bhs && (
          <g>
            {effective.equipment
              .filter((e) => e.levelId === activeLevelId)
              .flatMap((eq) =>
                eq.connectedToEquipmentIds.map((tid) => {
                  const target = effective.equipment.find((x) => x.id === tid && x.levelId === activeLevelId);
                  if (!target) return null;
                  const blocked = eq.status === 'OUT_OF_SERVICE' || target.status === 'OUT_OF_SERVICE';
                  return (
                    <line
                      key={`lnk-${eq.id}-${tid}`}
                      x1={eq.position.x} y1={-eq.position.y}
                      x2={target.position.x} y2={-target.position.y}
                      stroke={blocked ? '#EF4444' : project.graphicStyle.flowColors.baggage}
                      strokeWidth={blocked ? 0.9 : 1.1}
                      strokeDasharray={blocked ? '2 1.2' : isPlaying ? '3 2' : undefined}
                      className={!blocked && isPlaying ? 'kjl-animated-flow' : undefined}
                      style={!blocked && isPlaying ? { animationDuration: `${Math.max(0.4, 1.4 / animSpeed)}s` } : undefined}
                      opacity={0.85}
                    />
                  );
                })
              )}
          </g>
        )}

        {/* Circulation Graph Segments */}
        <g>
          {levelSegments.map((seg) => {
            if (!isFlowRelevant(seg.flowDomain)) return null;
            const pts = getSegmentPolyline(seg, nodeById);
            if (pts.length < 2) return null;
            const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${-p.y}`).join(' ');
            const isSel = selectedIds.has(`SEGMENT:${seg.id}`);
            const loadInfo = segLoadById.get(seg.id);
            const isOver = loadInfo?.status === 'OVERLOADED';
            const isDisabled = !seg.active;
            const baseColor =
              isDisabled ? '#EF4444' :
              isOver ? '#EF4444' :
              seg.flowDomain === 'VEHICLE' ? project.graphicStyle.flowColors.vehicle :
              seg.flowDomain === 'AIRSIDE' ? project.graphicStyle.flowColors.departure :
              seg.flowDomain === 'BHS' ? project.graphicStyle.flowColors.baggage :
              project.graphicStyle.flowColors.public;

            return (
              <g key={seg.id} onClick={(e) => { if (tool !== 'select') return; e.stopPropagation(); onSelect({ kind: 'SEGMENT', id: seg.id }); }} className="cursor-pointer">
                <path d={d} fill="none" stroke="transparent" strokeWidth={3.5} />
                <path
                  d={d}
                  fill="none"
                  stroke={baseColor}
                  strokeWidth={isSel ? 1.5 : isOver ? 1.3 : 0.72}
                  strokeDasharray={isDisabled ? '1.8 1.4' : isPlaying ? '3.5 2.5' : undefined}
                  opacity={isDisabled ? 0.55 : isSel ? 1 : 0.78}
                  markerEnd={seg.direction === 'ONE_WAY' ? 'url(#kjl-arrow)' : undefined}
                  className={!isDisabled && isPlaying ? 'kjl-animated-flow' : isOver ? 'kjl-congestion-pulse' : undefined}
                  style={!isDisabled && isPlaying ? { animationDuration: `${Math.max(0.35, 1.5 / animSpeed)}s` } : undefined}
                />
              </g>
            );
          })}
        </g>

        {/* BHS Equipment Schematic Symbols */}
        {visibility.equipment && (
          <g>
            {levelEquipment.map((eq) => {
              const meta = BHS_EQUIPMENT_CATALOG.find((c) => c.type === eq.type);
              const load = eqLoadById.get(eq.id);
              const isSel = selectedIds.has(`EQUIPMENT:${eq.id}`);
              const statusColor =
                eq.status === 'OUT_OF_SERVICE' ? '#EF4444' :
                load?.health === 'SATURATED' ? '#EF4444' :
                load?.health === 'WARNING' ? '#F59E0B' :
                meta?.colorHex ?? '#06B6D4';

              return (
                <g
                  key={eq.id}
                  transform={`translate(${eq.position.x}, ${-eq.position.y}) rotate(${eq.rotationDeg})`}
                  onClick={(e) => { if (tool !== 'select') return; e.stopPropagation(); onSelect({ kind: 'EQUIPMENT', id: eq.id }); }}
                  className="cursor-pointer"
                >
                  <rect
                    x={-eq.lengthM / 2} y={-eq.widthM / 2}
                    width={eq.lengthM} height={eq.widthM}
                    rx={eq.type === 'RECLAIM_CAROUSEL' ? eq.widthM / 2 : 0.6}
                    fill={theme === 'dark' ? '#0F172A' : '#FFFFFF'}
                    stroke={isSel ? '#38BDF8' : statusColor}
                    strokeWidth={isSel ? 1.15 : 0.65}
                    className={eq.status === 'OUT_OF_SERVICE' || load?.health === 'SATURATED' ? 'kjl-congestion-pulse' : undefined}
                  />
                  <text
                    x={0} y={0.55} textAnchor="middle" fontSize={1.5} fontWeight={700}
                    fontFamily="var(--font-mono)" fill={statusColor} pointerEvents="none"
                  >
                    {eq.code}
                  </text>
                  {load?.utilizationPct != null && load.utilizationPct > 0 && eq.status !== 'OUT_OF_SERVICE' && (
                    <text x={0} y={eq.widthM / 2 + 1.8} textAnchor="middle" fontSize={1.25} fontFamily="var(--font-mono)" fill={statusColor} pointerEvents="none">
                      {load.utilizationPct}%
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Decoupled 60fps Particle Layer (direct DOM updates, zero React churn!) */}
        <g ref={particleLayerRef} pointerEvents="none" />

        {/* Circulation Nodes + Vertical Floor Jump Chips */}
        <g>
          {levelNodes.map((n: CirculationNode) => {
            const isSel = selectedIds.has(`NODE:${n.id}`) || connectStartNodeId === n.id;
            const isVert = Boolean(n.isVerticalConnector && n.connectedLevelIds && n.connectedLevelIds.length > 1);
            const targetLvId = isVert ? n.connectedLevelIds?.find((id) => id !== activeLevelId) : undefined;
            const targetLv = targetLvId ? project.levels.find((l) => l.id === targetLvId) : undefined;
            const col =
              n.type === 'GATE' ? '#4F46E5' :
              n.type === 'CHECKPOINT' ? '#EF4444' :
              n.type === 'TRANSFER' ? '#8B5CF6' :
              isVert ? '#0EA5E9' :
              n.type === 'BUS_STOP' || n.type === 'TAXI_STAND' || n.type === 'PARKING_NODE' || n.type === 'VEHICLE_ACCESS' ? '#F97316' :
              '#10B981';

            return (
              <g
                key={n.id}
                transform={`translate(${n.position.x}, ${-n.position.y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (tool === 'add-segment') {
                    if (!connectStartNodeId) setConnectStartNodeId(n.id);
                    else if (connectStartNodeId !== n.id) {
                      onConnectNodes(connectStartNodeId, n.id);
                      setConnectStartNodeId(null);
                      setTool('select');
                    }
                    return;
                  }
                  if (tool === 'select') onSelect({ kind: 'NODE', id: n.id });
                }}
                onDoubleClick={(e) => {
                  if (targetLvId) { e.stopPropagation(); onJumpToLevel(targetLvId); }
                }}
                className="cursor-pointer"
              >
                <circle r={isSel ? 2.4 : 1.55} fill={theme === 'dark' ? '#0B1120' : '#FFFFFF'} stroke={isSel ? '#38BDF8' : col} strokeWidth={isSel ? 0.9 : 0.6} />
                {isVert && targetLv && (
                  <g transform="translate(2.2, -3.2)" onClick={(e) => { e.stopPropagation(); onJumpToLevel(targetLv.id); }}>
                    <rect width={8.6} height={3.2} rx={0.9} fill="#0284C7" />
                    <text x={4.3} y={2.2} textAnchor="middle" fontSize={1.5} fontWeight={700} fontFamily="var(--font-mono)" fill="#FFFFFF">
                      ↕{targetLv.code}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>

        {/* Anomaly / Conflict Overlay Pins */}
        {visibility.anomalies && (
          <g>
            {levelIssues.map((iss) => {
              const pt = iss.locationWcs!;
              const col = iss.severity === 'critical' ? '#EF4444' : '#F59E0B';
              return (
                <g
                  key={iss.id}
                  transform={`translate(${pt.x}, ${-pt.y})`}
                  onClick={(e) => { e.stopPropagation(); onSelect({ kind: 'ISSUE', id: iss.id }); }}
                  className="cursor-pointer"
                >
                  <circle r={3.1} fill={col} fillOpacity={0.2} stroke={col} strokeWidth={0.55} className="kjl-congestion-pulse" />
                  <text y={0.9} textAnchor="middle" fontSize={2.4} fontWeight={800} fill={col}>!</text>
                </g>
              );
            })}
          </g>
        )}

        {/* Measurement Overlay */}
        {measurePts.length > 0 && (
          <g pointerEvents="none">
            <path
              d={measurePts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${-p.y}`).join(' ') + (tool === 'measure-area' && measurePts.length >= 3 ? ' Z' : '')}
              fill={tool === 'measure-area' ? 'rgba(2,132,199,0.16)' : 'none'}
              stroke="#0284C7"
              strokeWidth={0.7}
              strokeDasharray="1.8 1.1"
            />
            {measurePts.map((p, idx) => (
              <circle key={idx} cx={p.x} cy={-p.y} r={0.9} fill="#0284C7" />
            ))}
          </g>
        )}
      </svg>

      {/* Top-Left Floating CAD Tool Dock */}
      <div className="absolute top-3 left-3 flex items-center gap-1 p-1 rounded-xl border studio-border studio-glass shadow-lg z-10">
        {[
          { id: 'select' as CanvasTool, icon: <MousePointer2 className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Sélectionner' : 'Select' },
          { id: 'pan' as CanvasTool, icon: <Hand className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Déplacer (Pan)' : 'Pan' },
          { id: 'measure-dist' as CanvasTool, icon: <Ruler className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Mesurer distance' : 'Measure distance' },
          { id: 'measure-area' as CanvasTool, icon: <Square className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Mesurer surface' : 'Measure area' },
          { id: 'add-node' as CanvasTool, icon: <PlusCircle className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Ajouter nœud de circulation' : 'Add circulation node' },
          { id: 'add-segment' as CanvasTool, icon: <Waypoints className="w-3.5 h-3.5" />, tip: lang === 'fr' ? 'Relier 2 nœuds (segment)' : 'Connect 2 nodes' },
        ].map((bt) => (
          <button
            key={bt.id}
            type="button"
            title={bt.tip}
            onClick={() => {
              setTool(bt.id);
              if (!bt.id.startsWith('measure')) setMeasurePts([]);
              if (bt.id !== 'add-segment') setConnectStartNodeId(null);
            }}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              tool === bt.id ? 'bg-sky-600 text-white shadow-sm' : 'studio-ink-2 hover:bg-slate-500/10'
            }`}
          >
            {bt.icon}
          </button>
        ))}

        <div className="w-px h-5 bg-slate-500/20 mx-0.5" />

        <button type="button" title={lang === 'fr' ? 'Grille' : 'Grid'} onClick={() => onToggleVisibility('grid')} className={`p-1.5 rounded-lg cursor-pointer ${visibility.grid ? 'text-sky-600 dark:text-sky-400 bg-sky-500/10' : 'studio-ink-muted hover:bg-slate-500/10'}`}>
          <Grid className="w-3.5 h-3.5" />
        </button>
        <button type="button" title={lang === 'fr' ? 'Étiquettes' : 'Labels'} onClick={() => onToggleVisibility('labels')} className={`p-1.5 rounded-lg cursor-pointer ${visibility.labels ? 'text-sky-600 dark:text-sky-400 bg-sky-500/10' : 'studio-ink-muted hover:bg-slate-500/10'}`}>
          <Tag className="w-3.5 h-3.5" />
        </button>
        <button type="button" title="Zoom +" onClick={() => zoomBy(0.8)} className="p-1.5 rounded-lg studio-ink-2 hover:bg-slate-500/10 cursor-pointer">
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button type="button" title="Zoom -" onClick={() => zoomBy(1.25)} className="p-1.5 rounded-lg studio-ink-2 hover:bg-slate-500/10 cursor-pointer">
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button type="button" title={lang === 'fr' ? 'Cadrer le plan' : 'Fit to plan'} onClick={() => setVb(baseViewBox)} className="p-1.5 rounded-lg studio-ink-2 hover:bg-slate-500/10 cursor-pointer">
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        {/* Presets dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setPresetsOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg studio-ink-2 hover:bg-slate-500/10 text-[11px] font-medium cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{lang === 'fr' ? 'Vues' : 'Views'}</span>
          </button>
          {presetsOpen && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setPresetsOpen(false)} />
              <div className="absolute left-0 mt-1.5 w-52 rounded-xl border studio-border studio-surface shadow-xl p-1.5 z-30">
                <div className="px-2 py-1 text-[10px] font-semibold tracking-wider studio-ink-muted">
                  {lang === 'fr' ? 'VUES PRÉDÉFINIES' : 'VIEW PRESETS'}
                </div>
                {project.layerPresets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { onApplyPreset(p.id); setPresetsOpen(false); }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs studio-ink hover:bg-sky-500/10 hover:text-sky-600 cursor-pointer"
                  >
                    {lang === 'fr' ? p.name : (p.nameEn ?? p.name)}
                  </button>
                ))}
                <div className="border-t studio-border my-1 pt-1 px-2">
                  <div className="text-[10px] studio-ink-muted mb-1">{lang === 'fr' ? 'Symbologie' : 'Symbology'}</div>
                  <select value={symbology} onChange={(e) => onChangeSymbology(e.target.value as SymbologyMode)} className="studio-input w-full px-2 py-1 text-[11px]">
                    <option value="CATEGORY">{lang === 'fr' ? 'Catégorie fonctionnelle' : 'Functional Category'}</option>
                    <option value="DOMAIN">{lang === 'fr' ? 'Domaine' : 'Domain'}</option>
                    <option value="ACCESS">{lang === 'fr' ? 'Accès / Sûreté' : 'Access Restriction'}</option>
                    <option value="LOT">{lang === 'fr' ? 'Lot travaux' : 'Work Lot'}</option>
                    <option value="HEATMAP">{lang === 'fr' ? 'Carte de chaleur' : 'Heatmap'}</option>
                    <option value="CONSTRUCTION_STATUS">{lang === 'fr' ? 'Statut chantier' : 'Construction Status'}</option>
                    <option value="CONSTRUCTION_PROGRESS">{lang === 'fr' ? 'Avancement %' : 'Progress %'}</option>
                  </select>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Active Tool Helper Banner */}
      {(tool === 'add-node' || tool === 'add-segment' || tool === 'place-bhs' || measureReadout) && (
        <div className="absolute top-14 left-3 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-[11px] font-medium shadow-md flex items-center gap-2 z-10">
          {tool === 'add-node' && (lang === 'fr' ? 'Cliquez sur le plan pour placer un nœud.' : 'Click plan to place a node.')}
          {tool === 'add-segment' && (connectStartNodeId ? (lang === 'fr' ? 'Cliquez le nœud de destination.' : 'Click destination node.') : (lang === 'fr' ? 'Cliquez le nœud de départ.' : 'Click start node.'))}
          {tool === 'place-bhs' && pendingBhsType && (lang === 'fr' ? `Placement BHS (${pendingBhsType}) : cliquez sur le plan.` : `Place BHS (${pendingBhsType}): click plan.`)}
          {measureReadout && (
            <span className="font-mono">
              L = {measureReadout.dist.toFixed(2)} m {measureReadout.area !== null ? `· S = ${measureReadout.area.toFixed(2)} m²` : ''}
            </span>
          )}
          {measurePts.length > 0 && (
            <button type="button" onClick={() => setMeasurePts([])} className="underline text-[10px] cursor-pointer">
              Reset
            </button>
          )}
        </div>
      )}

      {/* Top-Right Active Level Indicator Pill */}
      {activeLevel && (
        <div className="absolute top-3 right-3 px-3 py-1.5 rounded-xl border studio-border studio-glass shadow-sm flex items-center gap-2 z-10 text-xs">
          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: activeLevel.colorHex }} />
          <div>
            <div className="font-mono text-[11px] font-bold studio-ink leading-tight">
              {activeLevel.code} · {activeLevel.elevationMeters >= 0 ? '+' : ''}{activeLevel.elevationMeters.toFixed(1)} m
            </div>
            <div className="text-[10px] studio-ink-muted leading-tight">{lang === 'fr' ? activeLevel.name : (activeLevel.nameEn ?? activeLevel.name)}</div>
          </div>
        </div>
      )}

      {/* Hover Tooltip */}
      {hoverZone && (
        <div className="absolute top-16 right-3 w-56 rounded-xl border studio-border studio-glass shadow-lg p-3 z-10 pointer-events-none">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold studio-ink">{hoverZone.code}</span>
            <span className="font-mono text-[10px] studio-ink-muted">{hoverZone.areaMeters2.toFixed(1)} m²</span>
          </div>
          <div className="text-xs font-medium studio-ink mt-0.5 truncate">{hoverZone.name}</div>
          <div className="text-[10px] studio-ink-muted mt-1 flex items-center justify-between">
            <span>{catById.get(hoverZone.categoryId)?.name ?? ''}</span>
            <span>{Math.round(hoverZone.identificationConfidence * 100)}% conf.</span>
          </div>
        </div>
      )}

      {/* Floating Bottom-Center Animation Timeline */}
      {showTimelineBar && (
        <div className="absolute bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-2 rounded-2xl border studio-border studio-glass shadow-xl z-10 max-w-[92%]">
          <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 text-[9.5px] font-bold tracking-wide whitespace-nowrap">
            {lang === 'fr' ? 'ANIMATION VISUELLE' : 'VISUAL ANIMATION'}
          </span>
          <button type="button" onClick={onTogglePlay} title={isPlaying ? 'Pause' : 'Play'} className="w-7 h-7 rounded-full bg-sky-600 text-white flex items-center justify-center hover:bg-sky-700 cursor-pointer shrink-0">
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
          </button>
          <button type="button" onClick={() => { animTimeRef.current = 0; setTimelineSec(0); renderParticlesToDom(0); onStopAnim(); }} title="Stop / Reset" className="p-1.5 rounded-lg studio-ink-2 hover:bg-slate-500/10 cursor-pointer">
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={0}
            max={timelineMaxSec}
            step={0.2}
            value={timelineSec}
            onChange={(e) => {
              const v = Number(e.target.value);
              animTimeRef.current = v;
              setTimelineSec(v);
              renderParticlesToDom(v);
            }}
            className="w-28 sm:w-44 accent-sky-600 cursor-pointer"
          />
          <span className="font-mono text-[10px] studio-ink-muted w-9 text-right tabular-nums">{timelineSec.toFixed(0)}s</span>
          <div className="inline-flex items-center gap-1 text-[10px] font-mono studio-ink-2 border-l studio-border pl-2">
            <FastForward className="w-3 h-3 studio-ink-muted" />
            <select value={animSpeed} onChange={(e) => onChangeAnimSpeed(Number(e.target.value))} className="bg-transparent focus:outline-none cursor-pointer">
              <option value={0.25}>0.25×</option>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={4}>4×</option>
            </select>
          </div>
          <label className="hidden lg:inline-flex items-center gap-1 text-[10px] studio-ink-muted border-l studio-border pl-2 cursor-pointer" title="Densité de particules">
            <span>ρ</span>
            <input type="range" min={0.4} max={2} step={0.2} value={densityFactor} onChange={(e) => onChangeDensity(Number(e.target.value))} className="w-14 accent-sky-600" />
          </label>
          <button
            type="button"
            onClick={onToggleProgressiveReveal}
            title={lang === 'fr' ? 'Apparition progressive' : 'Progressive reveal'}
            className={`hidden sm:inline-flex px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer ${progressiveReveal ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300' : 'studio-ink-muted hover:bg-slate-500/10'}`}
          >
            {lang === 'fr' ? 'Prog.' : 'Reveal'}
          </button>
        </div>
      )}

      {/* Bottom-Right Compact Dynamic Legend */}
      {visibility.legend && (
        <div className="hidden lg:flex absolute bottom-11 right-3 flex-col gap-1 p-2.5 rounded-xl border studio-border studio-glass shadow-sm z-10 text-[10px] max-w-[200px]">
          <div className="font-semibold tracking-wider studio-ink-muted flex items-center justify-between gap-2">
            <span>{lang === 'fr' ? 'LÉGENDE FLUX' : 'FLOW LEGEND'}</span>
            <ArrowUpDown className="w-3 h-3" />
          </div>
          {[
            { c: project.graphicStyle.flowColors.departure, label: lang === 'fr' ? 'Passagers Départ' : 'Departures' },
            { c: project.graphicStyle.flowColors.arrival, label: lang === 'fr' ? 'Passagers Arrivée' : 'Arrivals' },
            { c: project.graphicStyle.flowColors.transfer, label: lang === 'fr' ? 'Correspondances' : 'Transfers' },
            { c: project.graphicStyle.flowColors.baggage, label: 'Bagages BHS' },
            { c: project.graphicStyle.flowColors.vehicle, label: lang === 'fr' ? 'Véhicules' : 'Vehicles' },
          ].map((it) => (
            <div key={it.label} className="flex items-center gap-1.5 studio-ink-2">
              <span className="w-2.5 h-1 rounded-full shrink-0" style={{ backgroundColor: it.c }} />
              <span className="truncate">{it.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Bottom Status Strip (Coordinates, Scale, Object Counts) */}
      <div className="absolute bottom-0 inset-x-0 h-7 px-3 border-t studio-border studio-glass flex items-center justify-between text-[10px] font-mono studio-ink-muted z-10">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <Crosshair className="w-3 h-3" />
            {cursorWcs ? `X ${cursorWcs.x.toFixed(1)} · Y ${cursorWcs.y.toFixed(1)} m` : 'WCS (m)'}
          </span>
          <span className="hidden sm:inline">
            {levelZones.length} {lang === 'fr' ? 'zones' : 'zones'} · {levelNodes.length} nœuds · {levelEquipment.length} BHS
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden md:inline-flex items-center gap-1.5">
            <span className="inline-block w-10 h-0.5 bg-current" />
            {scaleMeters} m
          </span>
          <span className="uppercase">{activeModule}</span>
        </div>
      </div>
    </div>
  );
}
