import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES, DEFAULT_SEPARATION_RULES } from '../schema/catalogs';
import {
  identifyGeometryAsZone,
  logicalMergeZones,
  logicalSplitZone,
} from '../engines/zoneIntelligenceEngine';
import {
  detectCirculationCrossings,
  detectForbiddenZoneTraversals,
  findDisconnectedNodes,
  findShortestPath,
} from '../engines/circulationEngine';
import { buildDemoAirportProject } from '../data/demoTerminal';

describe('zoneIntelligenceEngine', () => {
  it('follows the 8-level zone naming cascade with source & confidence', () => {
    const proj = buildDemoAirportProject();
    const geom = proj.geometries[0];
    const layer = proj.layers.find((l) => l.id === geom.layerId);

    const fromAttr = identifyGeometryAsZone(
      { ...geom, attributes: { ZONE_NAME: 'Porte A12' }, dwgHandle: 'F1' },
      layer,
      []
    );
    expect(fromAttr.source).toBe('BLOCK_ATTRIBUTE');
    expect(fromAttr.confidence).toBeGreaterThanOrEqual(0.9);
    expect(fromAttr.name).toBe('Porte A12');

    const fromText = identifyGeometryAsZone(
      { ...geom, attributes: {}, dwgHandle: 'F2' },
      layer,
      [{
        handle: 'T1',
        layer: 'TEXT',
        text: 'Contrôle Sûreté',
        position: {
          x: (geom.bbox.minX + geom.bbox.maxX) / 2,
          y: (geom.bbox.minY + geom.bbox.maxY) / 2,
        },
      }]
    );
    expect(fromText.source).toBe('CONTAINED_TEXT');
    expect(fromText.name).toBe('Contrôle Sûreté');

    const fromFallback = identifyGeometryAsZone(
      { ...geom, attributes: {}, dwgHandle: '99AB' },
      { ...layer!, name: '0' },
      []
    );
    expect(fromFallback.name).toBeTruthy();
    expect(fromFallback.confidence).toBeLessThan(0.6);
    expect(DEFAULT_SEPARATION_RULES.length).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_CATEGORIES.some((c) => c.id === 'cat-unclassified')).toBe(true);
  });

  it('performs logical merge and split without deleting source geometry references', () => {
    const proj = buildDemoAirportProject();
    const z1 = proj.zones[0];
    const z2 = proj.zones[1];
    const merged = logicalMergeZones([z1, z2], 'Zone Fusionnée', 'ZF-01');
    expect(merged).not.toBeNull();
    expect(merged!.areaMeters2).toBeCloseTo(z1.areaMeters2 + z2.areaMeters2, 3);
    expect(merged!.geometryRefs).toEqual(expect.arrayContaining([...z1.geometryRefs, ...z2.geometryRefs]));
    expect(merged!.isLogicalMerge).toBe(true);
    expect(merged!.parentZoneIds).toEqual([z1.id, z2.id]);

    const [a, b] = logicalSplitZone(z1, 0.4);
    expect(a.areaMeters2 + b.areaMeters2).toBeCloseTo(z1.areaMeters2, 2);
  });
});

describe('circulationEngine', () => {
  it('finds multi-level shortest path through vertical connector', () => {
    const proj = buildDemoAirportProject();
    const route = findShortestPath('n-l0-ent-w', 'n-l1-g1', proj.nodes, proj.segments, { mode: 'PEDESTRIAN' });
    expect(route).not.toBeNull();
    expect(route!.segmentIds.length).toBeGreaterThan(2);
    expect(route!.totalLengthMeters).toBeGreaterThan(40);
  });

  it('detects pedestrian/vehicle crossings and disconnected nodes on DEMO terminal', () => {
    const proj = buildDemoAirportProject();
    const crossings = detectCirculationCrossings(proj.nodes, proj.segments, proj.separationRules);
    expect(crossings.length).toBeGreaterThanOrEqual(1);
    expect(crossings.some((c) => c.kind === 'PEDESTRIAN_VEHICLE')).toBe(true);

    const isolated = findDisconnectedNodes(proj.nodes, proj.segments);
    expect(Array.isArray(isolated)).toBe(true);

    const forbidden = detectForbiddenZoneTraversals(proj.nodes, proj.segments, proj.zones, proj.geometries);
    expect(Array.isArray(forbidden)).toBe(true);
  });
});
