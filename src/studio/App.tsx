import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDemoAirportProject } from './data/demoTerminal';
import { BHS_EQUIPMENT_CATALOG, DEFAULT_VISIBILITY } from './schema/catalogs';
import type {
  AirportProject,
  BhsEquipmentType,
  Category,
  CirculationNode,
  CirculationSegment,
  Equipment,
  FlowColorPalette,
  LayerVisibilityState,
  Level,
  Lot,
  ModuleId,
  Point2D,
  ProgressRecord,
  ScenarioOverride,
  ValidationIssue,
  ValidationIssueStatus,
  Zone,
} from './schema/types';
import { computeSegmentLength } from './engines/circulationEngine';
import type { DxfImportResult } from './engines/dxfParser';
import { duplicateScenario } from './engines/scenarioEngine';
import {
  loadSavedProject,
  loadUiPrefs,
  saveProject,
  saveUiPrefs,
  type UiPreferences,
} from './engines/storage';
import { runProjectValidation } from './engines/validationEngine';
import {
  computeZoneAdjacencies,
  convertGeometriesToZones,
  logicalMergeZones,
  logicalSplitZone,
  suggestCategoryId,
} from './engines/zoneIntelligenceEngine';
import { DxfImportWizardModal } from './components/DxfImportWizardModal';
import { LeftContextDrawer } from './components/LeftContextDrawer';
import { PlanCanvas, type SelectionTarget, type SymbologyMode } from './components/PlanCanvas';
import { RightInspectorDrawer } from './components/RightInspectorDrawer';
import { ModuleIconRail, TopCommandBar } from './components/ShellChrome';
import { ValidationDrawer } from './components/ValidationDrawer';
import { AnalyticsView } from './components/views/AnalyticsView';
import { ConstructionView } from './components/views/ConstructionView';
import { OverviewStrip } from './components/views/OverviewStrip';
import { PlansManagerView } from './components/views/PlansManagerView';
import { ReportsView } from './components/views/ReportsView';
import { ScenariosView } from './components/views/ScenariosView';
import { SettingsView } from './components/views/SettingsView';

const CANVAS_MODULES = new Set<ModuleId>([
  'overview',
  'zoning',
  'landside',
  'airside',
  'passenger-flow',
  'bhs',
  'vehicles',
  'animation',
]);

const TIMELINE_MODULES = new Set<ModuleId>([
  'animation',
  'passenger-flow',
  'landside',
  'airside',
  'bhs',
  'vehicles',
]);

export default function App() {
  const [ui, setUi] = useState<UiPreferences>(loadUiPrefs);
  const [project, setProject] = useState<AirportProject>(() => loadSavedProject() ?? buildDemoAirportProject());
  const [undoStack, setUndoStack] = useState<AirportProject[]>([]);
  const [redoStack, setRedoStack] = useState<AirportProject[]>([]);

  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
  const [activeLevelId, setActiveLevelId] = useState<string>(() => {
    const initial = loadSavedProject() ?? buildDemoAirportProject();
    return initial.levels.find((l) => l.code === 'L1')?.id ?? initial.levels[0]?.id ?? '';
  });
  const [activeScenarioId, setActiveScenarioId] = useState<string>(() => project.scenarios[0]?.id ?? 'scn-base');
  const [visibility, setVisibility] = useState<LayerVisibilityState>({ ...DEFAULT_VISIBILITY });
  const [symbology, setSymbology] = useState<SymbologyMode>('CATEGORY');

  const [selectedTargets, setSelectedTargets] = useState<SelectionTarget[]>([]);
  const [pendingBhsType, setPendingBhsType] = useState<BhsEquipmentType | null>(null);
  const [focusPointTrigger, setFocusPointTrigger] = useState<{ point: Point2D; nonce: number } | null>(null);
  const [validationOpen, setValidationOpen] = useState(false);
  const [dxfWizardOpen, setDxfWizardOpen] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Visual Animation State (strictly decoupled!)
  const [isPlaying, setIsPlaying] = useState(true);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [progressiveReveal, setProgressiveReveal] = useState(false);
  const [densityFactor, setDensityFactor] = useState(1.0);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3400);
  }, []);

  // Theme & UI persistence
  useEffect(() => {
    document.documentElement.classList.toggle('dark', ui.theme === 'dark');
    saveUiPrefs(ui);
  }, [ui]);

  // Project autosave
  useEffect(() => {
    saveProject(project);
  }, [project]);

  // Keep valid level & scenario ids
  useEffect(() => {
    if (!project.levels.some((l) => l.id === activeLevelId) && project.levels[0]) {
      setActiveLevelId(project.levels[0].id);
    }
    if (!project.scenarios.some((s) => s.id === activeScenarioId) && project.scenarios[0]) {
      setActiveScenarioId(project.scenarios[0].id);
    }
  }, [project.levels, project.scenarios, activeLevelId, activeScenarioId]);

  // Commit helper with Undo history + live validation refresh
  const commitProject = useCallback((updater: (prev: AirportProject) => AirportProject, scenarioIdOverride?: string) => {
    setProject((prev) => {
      setUndoStack((u) => [...u.slice(-19), prev]);
      setRedoStack([]);
      const next = updater(prev);
      const stamped: AirportProject = { ...next, updatedAt: new Date().toISOString() };
      stamped.validationIssues = runProjectValidation(stamped, scenarioIdOverride ?? activeScenarioId);
      return stamped;
    });
  }, [activeScenarioId]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, project]);
    setUndoStack((u) => u.slice(0, -1));
    setProject(prev);
  };
  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, project]);
    setRedoStack((r) => r.slice(0, -1));
    setProject(next);
  };

  // Adapt default visibility/level smoothly when switching business domain modules
  const handleSelectModule = (id: ModuleId) => {
    setActiveModule(id);
    if (id !== 'bhs') setPendingBhsType(null);
    if (id === 'bhs') {
      const b1 = project.levels.find((l) => l.code === 'L-1');
      if (b1) setActiveLevelId(b1.id);
      setSymbology('CATEGORY');
      setVisibility({ ...DEFAULT_VISIBILITY, landside: false, airside: false, vehicles: false, paxDeparture: false, paxArrival: false, paxTransfer: false, bhs: true, equipment: true });
    } else if (id === 'landside' || id === 'vehicles') {
      const l0 = project.levels.find((l) => l.code === 'L0');
      if (l0) setActiveLevelId(l0.id);
      setSymbology('DOMAIN');
      setVisibility({ ...DEFAULT_VISIBILITY, landside: true, airside: false, bhs: false, equipment: false, vehicles: true, paxDeparture: true, paxArrival: true, paxTransfer: false });
    } else if (id === 'airside') {
      const l1 = project.levels.find((l) => l.code === 'L1');
      if (l1) setActiveLevelId(l1.id);
      setSymbology('ACCESS');
      setVisibility({ ...DEFAULT_VISIBILITY, landside: false, airside: true, vehicles: false, bhs: false, equipment: false, paxDeparture: true, paxArrival: true, paxTransfer: true });
    } else if (id === 'zoning') {
      setSymbology('CATEGORY');
      setVisibility({ ...DEFAULT_VISIBILITY, functionalZoning: true, constructionZones: false, areaLabels: true, landside: false, airside: false, paxDeparture: false, paxArrival: false, paxTransfer: false, bhs: false, vehicles: false, equipment: false });
    } else if (id === 'animation') {
      setSymbology('DOMAIN');
      setVisibility({ ...DEFAULT_VISIBILITY, functionalZoning: true, areaLabels: false });
      setIsPlaying(true);
    } else if (id === 'overview') {
      setSymbology('CATEGORY');
      setVisibility({ ...DEFAULT_VISIBILITY });
    }
  };

  const handleSelectScenario = (scnId: string) => {
    setActiveScenarioId(scnId);
    setProject((prev) => ({
      ...prev,
      validationIssues: runProjectValidation(prev, scnId),
    }));
  };

  const handleSelectTarget = (target: SelectionTarget | null, additive = false) => {
    if (!target) {
      setSelectedTargets([]);
      return;
    }
    setSelectedTargets((prev) => {
      if (additive && target.kind === 'ZONE') {
        const exists = prev.some((x) => x.kind === 'ZONE' && x.id === target.id);
        return exists ? prev.filter((x) => !(x.kind === 'ZONE' && x.id === target.id)) : [...prev, target];
      }
      return [target];
    });
    setUi((u) => ({ ...u, rightDrawerOpen: true }));
  };

  // === Domain Mutations ===
  const handleUpdateZone = (id: string, patch: Partial<Zone>) => {
    commitProject((prev) => ({
      ...prev,
      zones: prev.zones.map((z) => (z.id === id ? { ...z, ...patch, updatedAt: new Date().toISOString() } : z)),
    }));
  };

  const handleUpdateProgress = (zoneId: string, patch: Partial<ProgressRecord>) => {
    commitProject((prev) => {
      const exists = prev.progressRecords.some((r) => r.zoneId === zoneId);
      const now = new Date().toISOString();
      const progressRecords = exists
        ? prev.progressRecords.map((r) =>
            r.zoneId === zoneId
              ? {
                  ...r, ...patch, lastUpdated: now,
                  history: [{ id: `h-${Date.now()}`, timestamp: now, field: Object.keys(patch).join(','), oldValue: String(r.percentComplete), newValue: String(patch.percentComplete ?? r.percentComplete), actor: 'User' }, ...r.history].slice(0, 25),
                }
              : r
          )
        : [
            ...prev.progressRecords,
            {
              id: `prog-${zoneId}`, zoneId, status: 'IN_PROGRESS', percentComplete: 0,
              contractor: 'Non attribué', responsible: '', plannedStart: now.slice(0, 10), plannedEnd: '',
              observations: '', lastUpdated: now, history: [], ...patch,
            },
          ];
      return { ...prev, progressRecords };
    });
  };

  const handleUpdateNode = (id: string, patch: Partial<CirculationNode>) => {
    commitProject((prev) => ({ ...prev, nodes: prev.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  };

  const handleUpdateSegment = (id: string, patch: Partial<CirculationSegment>) => {
    commitProject((prev) => ({ ...prev, segments: prev.segments.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  };

  const handleUpdateEquipment = (id: string, patch: Partial<Equipment>) => {
    commitProject((prev) => ({ ...prev, equipment: prev.equipment.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
  };

  const handleDeleteEquipment = (id: string) => {
    commitProject((prev) => ({
      ...prev,
      equipment: prev.equipment.filter((e) => e.id !== id).map((e) => ({ ...e, connectedToEquipmentIds: e.connectedToEquipmentIds.filter((c) => c !== id) })),
    }));
    setSelectedTargets([]);
  };

  const handlePlaceNode = (pos: Point2D) => {
    const newNode: CirculationNode = {
      id: `n-${Date.now().toString(36)}`,
      code: `N-${project.nodes.length + 1}`,
      label: `Nœud ${project.nodes.length + 1}`,
      type: 'DECISION',
      levelId: activeLevelId,
      position: pos,
      capacityPerHour: { value: null, unit: 'pax/h', dataSource: 'USER_INPUT', isEstimate: false },
    };
    commitProject((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedTargets([{ kind: 'NODE', id: newNode.id }]);
    setUi((u) => ({ ...u, rightDrawerOpen: true }));
    showToast(`Nœud ${newNode.code} placé sur ${project.levels.find((l) => l.id === activeLevelId)?.code}.`);
  };

  const handleConnectNodes = (fromId: string, toId: string) => {
    const nodesById = new Map(project.nodes.map((n) => [n.id, n]));
    const levelsById = new Map(project.levels.map((l) => [l.id, l]));
    const f = nodesById.get(fromId);
    const t = nodesById.get(toId);
    if (!f || !t) return;
    const domain: CirculationSegment['flowDomain'] =
      activeModule === 'vehicles' ? 'VEHICLE' : activeModule === 'bhs' ? 'BHS' : activeModule === 'airside' ? 'AIRSIDE' : 'LANDSIDE';
    const modes: CirculationSegment['allowedModes'] =
      domain === 'VEHICLE' ? ['VEHICLE'] : domain === 'BHS' ? ['BAGGAGE'] : ['PEDESTRIAN'];
    const seg: CirculationSegment = {
      id: `seg-${Date.now().toString(36)}`,
      code: `SEG-${project.segments.length + 1}`,
      fromNodeId: fromId, toNodeId: toId, levelId: f.levelId,
      isVerticalTransition: f.levelId !== t.levelId,
      direction: 'BIDIRECTIONAL',
      widthMeters: { value: null, unit: 'm', dataSource: 'USER_INPUT', isEstimate: false },
      lengthMeters: computeSegmentLength({ fromNodeId: fromId, toNodeId: toId }, nodesById, levelsById),
      allowedModes: modes, flowDomain: domain,
      maxCapacityPerHour: { value: null, unit: domain === 'VEHICLE' ? 'veh/h' : 'pax/h', dataSource: 'USER_INPUT', isEstimate: false },
      restrictions: [], active: true,
    };
    commitProject((prev) => ({ ...prev, segments: [...prev.segments, seg] }));
    showToast(`Segment ${seg.code} créé (${seg.lengthMeters} m).`);
  };

  const handlePlaceBhsEquipment = (type: BhsEquipmentType, pos: Point2D) => {
    const meta = BHS_EQUIPMENT_CATALOG.find((c) => c.type === type);
    const eq: Equipment = {
      id: `eq-${Date.now().toString(36)}`,
      code: `${meta?.shortCode ?? 'BHS'}-${project.equipment.length + 1}`,
      name: meta?.labelFr ?? type,
      type, levelId: activeLevelId, position: pos, rotationDeg: 0,
      widthM: meta?.defaultWidthM ?? 3, lengthM: meta?.defaultLengthM ?? 5,
      ports: [{ id: 'in', kind: 'IN', offset: { x: -2, y: 0 } }, { id: 'out', kind: 'OUT', offset: { x: 2, y: 0 } }],
      connectedToEquipmentIds: [],
      capacityBagsPerHour: { value: null, unit: 'bags/h', dataSource: 'USER_INPUT', isEstimate: false, assumptions: ['Capacité constructeur non inventée — à saisir.'] },
      speedMps: { value: null, unit: 'm/s', dataSource: 'USER_INPUT', isEstimate: false },
      processingTimeSec: { value: null, unit: 's', dataSource: 'USER_INPUT', isEstimate: false },
      status: 'PLANNED', isCustom: true,
    };
    commitProject((prev) => ({ ...prev, equipment: [...prev.equipment, eq] }));
    setSelectedTargets([{ kind: 'EQUIPMENT', id: eq.id }]);
    setUi((u) => ({ ...u, rightDrawerOpen: true }));
    showToast(`Équipement ${eq.code} ajouté (capacité à renseigner).`);
  };

  const handleMergeSelectedZones = () => {
    const ids = selectedTargets.filter((t) => t.kind === 'ZONE').map((t) => t.id);
    const toMerge = project.zones.filter((z) => ids.includes(z.id));
    if (toMerge.length < 2) return;
    const merged = logicalMergeZones(toMerge, `${toMerge[0].name} (fusion)`, `${toMerge[0].code}-M`);
    if (!merged) return;
    commitProject((prev) => ({
      ...prev,
      zones: [...prev.zones.filter((z) => !ids.includes(z.id)), merged],
    }));
    setSelectedTargets([{ kind: 'ZONE', id: merged.id }]);
    showToast(`Fusion logique de ${toMerge.length} zones effectuée (DWG intact).`);
  };

  const handleSplitSelectedZone = () => {
    const sel = selectedTargets.find((t) => t.kind === 'ZONE');
    if (!sel) return;
    const zone = project.zones.find((z) => z.id === sel.id);
    if (!zone) return;
    const [zA, zB] = logicalSplitZone(zone, 0.5);
    commitProject((prev) => ({
      ...prev,
      zones: [...prev.zones.filter((z) => z.id !== zone.id), zA, zB],
    }));
    setSelectedTargets([{ kind: 'ZONE', id: zA.id }]);
    showToast(`Zone ${zone.code} séparée logiquement en ${zA.code} / ${zB.code}.`);
  };

  const handleRunAutoClassify = () => {
    commitProject((prev) => {
      const layerMap = new Map(prev.layers.map((l) => [l.id, l.name]));
      const geomMap = new Map(prev.geometries.map((g) => [g.id, g]));
      return {
        ...prev,
        zones: prev.zones.map((z) => {
          if (z.verifiedByUser && z.categoryId !== 'cat-unclassified') return z;
          const g = geomMap.get(z.geometryRefs[0]);
          const lyrName = g ? (layerMap.get(g.layerId) ?? '') : '';
          const suggested = suggestCategoryId(z.name, lyrName, prev.classificationRules);
          return suggested !== 'cat-unclassified' ? { ...z, categoryId: suggested } : z;
        }),
      };
    });
    showToast('Classification automatique appliquée selon vos règles.');
  };

  const handleCompleteDxfImport = (result: DxfImportResult, autoDetectZones: boolean, newLevelsCreated: Level[]) => {
    commitProject((prev) => {
      const levelsMerged = [...prev.levels, ...newLevelsCreated];
      const existingGeomIds = new Set(prev.geometries.map((g) => g.id));
      const allGeoms = [...prev.geometries, ...result.geometries];
      const allLayers = [...prev.layers, ...result.layers];
      const newZones = autoDetectZones
        ? convertGeometriesToZones(
            result.geometries.filter((g) => result.candidateZoneGeomIds.includes(g.id)),
            allLayers, result.texts, prev.classificationRules, prev.categories, existingGeomIds
          )
        : [];
      const mergedZones = [...prev.zones, ...newZones];
      const adj = computeZoneAdjacencies(mergedZones, allGeoms, 2.0);
      for (const z of mergedZones) z.adjacentZoneIds = adj[z.id] ?? [];
      return {
        ...prev,
        isDemoData: false,
        drawings: [...prev.drawings, result.drawing],
        levels: levelsMerged,
        layers: allLayers,
        geometries: allGeoms,
        zones: mergedZones,
      };
    });
    showToast(`DXF importé : ${result.geometries.length} entités${autoDetectZones ? ' + zones détectées' : ''}.`);
  };

  const handleImportProjectJson = (jsonText: string) => {
    try {
      const parsed = JSON.parse(jsonText) as AirportProject;
      if (parsed.schemaVersion !== '2.0.0') throw new Error('Version de schéma non reconnue (attendu 2.0.0).');
      setProject(parsed);
      setActiveLevelId(parsed.levels[0]?.id ?? '');
      setActiveScenarioId(parsed.scenarios[0]?.id ?? '');
      showToast(`Projet JSON importé : ${parsed.name}.`);
    } catch (err) {
      showToast(`Erreur import JSON : ${(err as Error).message}`);
    }
  };

  const handleDuplicateScenario = (srcId: string) => {
    const src = project.scenarios.find((s) => s.id === srcId);
    if (!src) return;
    const copy = duplicateScenario(src, `${src.name} (Variante)`, `VAR-${project.scenarios.length}`);
    commitProject((prev) => ({ ...prev, scenarios: [...prev.scenarios, copy] }), copy.id);
    setActiveScenarioId(copy.id);
    showToast(`Scénario dupliqué : ${copy.code}.`);
  };

  const handleToggleFlowVisible = (kind: 'PAX' | 'BHS' | 'VEH', id: string) => {
    commitProject((prev) => {
      if (kind === 'PAX') return { ...prev, passengerFlows: prev.passengerFlows.map((f) => (f.id === id ? { ...f, visible: !f.visible } : f)) };
      if (kind === 'BHS') return { ...prev, baggageFlows: prev.baggageFlows.map((f) => (f.id === id ? { ...f, visible: !f.visible } : f)) };
      return { ...prev, vehicleFlows: prev.vehicleFlows.map((f) => (f.id === id ? { ...f, visible: !f.visible } : f)) };
    });
  };

  const handleLocateIssue = (issue: ValidationIssue) => {
    if (issue.levelId) setActiveLevelId(issue.levelId);
    if (!CANVAS_MODULES.has(activeModule)) setActiveModule('overview');
    if (issue.locationWcs) setFocusPointTrigger({ point: issue.locationWcs, nonce: Date.now() });
    setSelectedTargets([{ kind: 'ISSUE', id: issue.id }]);
    setUi((u) => ({ ...u, rightDrawerOpen: true }));
  };

  const handleUpdateIssueStatus = (issueId: string, status: ValidationIssueStatus) => {
    setProject((prev) => ({
      ...prev,
      validationIssues: prev.validationIssues.map((i) => (i.id === issueId ? { ...i, status } : i)),
    }));
  };

  const handleResetDemo = () => {
    const fresh = buildDemoAirportProject();
    setProject(fresh);
    setActiveLevelId(fresh.levels.find((l) => l.code === 'L1')?.id ?? fresh.levels[0].id);
    setActiveScenarioId(fresh.scenarios[0].id);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedTargets([]);
    showToast('Terminal DÉMO multi-niveaux réinitialisé.');
  };

  const activeScenario = useMemo(
    () => project.scenarios.find((s) => s.id === activeScenarioId) ?? project.scenarios[0],
    [project.scenarios, activeScenarioId]
  );

  const openIssues = useMemo(() => project.validationIssues.filter((i) => i.status === 'OPEN'), [project.validationIssues]);
  const criticalCount = useMemo(() => openIssues.filter((i) => i.severity === 'critical').length, [openIssues]);

  const showCanvas = CANVAS_MODULES.has(activeModule);
  const showTimeline = TIMELINE_MODULES.has(activeModule);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      <TopCommandBar
        project={project}
        activeLevelId={activeLevelId}
        onSelectLevel={(id) => { setActiveLevelId(id); setSelectedTargets([]); }}
        onOpenAddLevel={() => setActiveModule('plans')}
        activeScenario={activeScenario}
        onSelectScenario={handleSelectScenario}
        bridgeConnected={bridgeConnected}
        openIssuesCount={openIssues.length}
        criticalIssuesCount={criticalCount}
        onToggleValidation={() => setValidationOpen((v) => !v)}
        lang={ui.language}
        onChangeLang={(language) => setUi((u) => ({ ...u, language }))}
        theme={ui.theme}
        onToggleTheme={() => setUi((u) => ({ ...u, theme: u.theme === 'light' ? 'dark' : 'light' }))}
        leftOpen={ui.leftDrawerOpen}
        onToggleLeft={() => setUi((u) => ({ ...u, leftDrawerOpen: !u.leftDrawerOpen }))}
        rightOpen={ui.rightDrawerOpen}
        onToggleRight={() => setUi((u) => ({ ...u, rightDrawerOpen: !u.rightDrawerOpen }))}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <ModuleIconRail
          activeModule={activeModule}
          onSelectModule={handleSelectModule}
          expanded={ui.railExpanded}
          onToggleExpand={() => setUi((u) => ({ ...u, railExpanded: !u.railExpanded }))}
          lang={ui.language}
        />

        {ui.leftDrawerOpen && showCanvas && (
          <LeftContextDrawer
            project={project}
            activeModule={activeModule}
            activeLevelId={activeLevelId}
            activeScenarioId={activeScenarioId}
            visibility={visibility}
            onToggleVisibility={(k) => setVisibility((v) => ({ ...v, [k]: !v[k] }))}
            onApplyPreset={(pid) => {
              const p = project.layerPresets.find((x) => x.id === pid);
              if (p) { setVisibility({ ...p.visibility }); setSymbology(p.symbology); }
            }}
            symbology={symbology}
            onChangeSymbology={setSymbology}
            selectedTargets={selectedTargets}
            onSelect={(t, add) => handleSelectTarget(t, add)}
            onJumpToLevel={setActiveLevelId}
            onOpenDxfWizard={() => setDxfWizardOpen(true)}
            onMergeSelectedZones={handleMergeSelectedZones}
            onSplitSelectedZone={handleSplitSelectedZone}
            onRunAutoClassify={handleRunAutoClassify}
            onPickBhsCatalog={setPendingBhsType}
            pendingBhsType={pendingBhsType}
            onToggleFlowVisible={handleToggleFlowVisible}
            onDuplicateScenario={handleDuplicateScenario}
            onSelectScenario={handleSelectScenario}
            lang={ui.language}
          />
        )}

        {/* Main Workspace Stage */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
          {activeModule === 'overview' && (
            <OverviewStrip project={project} activeScenarioId={activeScenarioId} onNavigate={handleSelectModule} lang={ui.language} />
          )}

          {showCanvas && (
            <PlanCanvas
              project={project}
              activeModule={activeModule}
              activeLevelId={activeLevelId}
              activeScenarioId={activeScenarioId}
              visibility={visibility}
              symbology={symbology}
              onChangeSymbology={setSymbology}
              onToggleVisibility={(k) => setVisibility((v) => ({ ...v, [k]: !v[k] }))}
              onApplyPreset={(pid) => {
                const p = project.layerPresets.find((x) => x.id === pid);
                if (p) { setVisibility({ ...p.visibility }); setSymbology(p.symbology); }
              }}
              selectedTargets={selectedTargets}
              onSelect={handleSelectTarget}
              onJumpToLevel={setActiveLevelId}
              pendingBhsType={pendingBhsType}
              onPlaceNode={handlePlaceNode}
              onConnectNodes={handleConnectNodes}
              onPlaceBhsEquipment={handlePlaceBhsEquipment}
              focusPointTrigger={focusPointTrigger}
              svgRefExternal={svgRef}
              lang={ui.language}
              theme={ui.theme}
              isPlaying={isPlaying}
              onTogglePlay={() => setIsPlaying((v) => !v)}
              onStopAnim={() => setIsPlaying(false)}
              animSpeed={animSpeed}
              onChangeAnimSpeed={setAnimSpeed}
              progressiveReveal={progressiveReveal}
              onToggleProgressiveReveal={() => setProgressiveReveal((v) => !v)}
              densityFactor={densityFactor}
              onChangeDensity={setDensityFactor}
              showTimelineBar={showTimeline}
            />
          )}

          {activeModule === 'plans' && (
            <PlansManagerView
              project={project}
              activeLevelId={activeLevelId}
              onSelectLevel={(id) => { setActiveLevelId(id); setActiveModule('overview'); }}
              onAddLevel={(lv) => { commitProject((p) => ({ ...p, levels: [...p.levels, lv] })); setActiveLevelId(lv.id); showToast(`Niveau ${lv.code} créé.`); }}
              onUpdateLevel={(id, patch) => commitProject((p) => ({ ...p, levels: p.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))}
              onDeleteLevel={(id) => commitProject((p) => ({ ...p, levels: p.levels.filter((l) => l.id !== id) }))}
              onOpenDxfWizard={() => setDxfWizardOpen(true)}
              bridgeConnected={bridgeConnected}
              onBridgeStatusChange={setBridgeConnected}
              lang={ui.language}
            />
          )}

          {activeModule === 'scenarios' && (
            <ScenariosView
              project={project}
              activeScenarioId={activeScenarioId}
              onSelectScenario={handleSelectScenario}
              onDuplicate={handleDuplicateScenario}
              onAddOverride={(scnId, ov: ScenarioOverride) => commitProject((p) => ({ ...p, scenarios: p.scenarios.map((s) => (s.id === scnId && !s.isReferenceLocked ? { ...s, overrides: [...s.overrides, ov], updatedAt: new Date().toISOString() } : s)) }))}
              onRemoveOverride={(scnId, ovId) => commitProject((p) => ({ ...p, scenarios: p.scenarios.map((s) => (s.id === scnId && !s.isReferenceLocked ? { ...s, overrides: s.overrides.filter((o) => o.id !== ovId) } : s)) }))}
              onArchiveScenario={(scnId) => commitProject((p) => ({ ...p, scenarios: p.scenarios.map((s) => (s.id === scnId ? { ...s, isArchived: true } : s)) }))}
              lang={ui.language}
            />
          )}

          {activeModule === 'analytics' && (
            <AnalyticsView project={project} activeScenarioId={activeScenarioId} lang={ui.language} />
          )}

          {activeModule === 'construction' && (
            <ConstructionView
              project={project}
              onUpdateProgress={handleUpdateProgress}
              onOpenZoneOnPlan={(zid, lvid) => {
                setActiveLevelId(lvid);
                setActiveModule('overview');
                setSymbology('CONSTRUCTION_STATUS');
                setVisibility({ ...DEFAULT_VISIBILITY, functionalZoning: false, constructionZones: true, areaLabels: true, landside: false, airside: false, paxDeparture: false, paxArrival: false, paxTransfer: false, bhs: false, vehicles: false, equipment: false });
                setSelectedTargets([{ kind: 'ZONE', id: zid }]);
                setUi((u) => ({ ...u, rightDrawerOpen: true }));
              }}
              lang={ui.language}
            />
          )}

          {activeModule === 'reports' && (
            <ReportsView project={project} activeLevelId={activeLevelId} activeScenarioId={activeScenarioId} svgRef={svgRef} lang={ui.language} />
          )}

          {activeModule === 'settings' && (
            <SettingsView
              project={project}
              onUpdateFlowColors={(patch: Partial<FlowColorPalette>) => commitProject((p) => ({ ...p, graphicStyle: { ...p.graphicStyle, flowColors: { ...p.graphicStyle.flowColors, ...patch } } }))}
              onAddCategory={(cat: Category) => commitProject((p) => ({ ...p, categories: [...p.categories, cat] }))}
              onAddLot={(lot: Lot) => commitProject((p) => ({ ...p, lots: [...p.lots, lot] }))}
              onToggleSeparationRule={(rid) => commitProject((p) => ({ ...p, separationRules: p.separationRules.map((r) => (r.id === rid ? { ...r, enabled: !r.enabled } : r)) }))}
              onResetDemo={handleResetDemo}
              lang={ui.language}
            />
          )}

          {toast && (
            <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium shadow-xl">
              {toast}
            </div>
          )}
        </main>

        {ui.rightDrawerOpen && showCanvas && (
          <RightInspectorDrawer
            project={project}
            selectedTargets={selectedTargets}
            onClose={() => setUi((u) => ({ ...u, rightDrawerOpen: false }))}
            onUpdateZone={handleUpdateZone}
            onUpdateProgress={handleUpdateProgress}
            onUpdateNode={handleUpdateNode}
            onUpdateSegment={handleUpdateSegment}
            onUpdateEquipment={handleUpdateEquipment}
            onDeleteEquipment={handleDeleteEquipment}
            onJumpToLevel={setActiveLevelId}
            lang={ui.language}
          />
        )}
      </div>

      <ValidationDrawer
        open={validationOpen}
        onClose={() => setValidationOpen(false)}
        issues={project.validationIssues}
        onLocate={handleLocateIssue}
        onUpdateStatus={handleUpdateIssueStatus}
        lang={ui.language}
      />

      <DxfImportWizardModal
        open={dxfWizardOpen}
        onClose={() => setDxfWizardOpen(false)}
        levels={project.levels}
        activeLevelId={activeLevelId}
        lang={ui.language}
        onCompleteImport={handleCompleteDxfImport}
        onImportProjectJson={handleImportProjectJson}
      />
    </div>
  );
}
