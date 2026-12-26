import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDemoAirportProject } from '../data/demoTerminal';
import { computeProjectAnalytics } from '../engines/analyticsEngine';
import { computeConstructionSummary, isRecordOverdue } from '../engines/constructionProgressEngine';
import { runProjectValidation } from '../engines/validationEngine';

describe('analytics, construction progress, QA validation & IR schema v2', () => {
  it('keeps area separate from regulatory capacity and documents every formula', () => {
    const proj = buildDemoAirportProject();
    const a = computeProjectAnalytics(proj, 'scn-base');
    expect(a.totalAreaM2).toBeGreaterThan(1000);
    expect(a.byLevel.length).toBe(3);
    expect(a.byDomain.length).toBeGreaterThanOrEqual(3);
    expect(a.documentedFormulas.length).toBeGreaterThanOrEqual(4);
    expect(a.zonesWithoutCapacity).toBeGreaterThan(0);
  });

  it('computes both simple average and area-weighted construction progress', () => {
    const proj = buildDemoAirportProject();
    const summary = computeConstructionSummary(proj.zones, proj.lots, proj.progressRecords, proj.constructionStatuses);
    expect(summary.totalZones).toBe(proj.zones.length);
    expect(summary.weightedAveragePct).toBeGreaterThanOrEqual(0);
    expect(summary.weightedAveragePct).toBeLessThanOrEqual(100);
    expect(summary.simpleAveragePct).toBeGreaterThanOrEqual(0);
    expect(summary.byLot.length).toBeGreaterThan(0);
    expect(summary.byContractor.length).toBeGreaterThan(0);
    expect(isRecordOverdue({
      id: 'x', zoneId: 'z', status: 'IN_PROGRESS', percentComplete: 30,
      contractor: 'C', responsible: 'R', plannedStart: '2025-01-01', plannedEnd: '2025-06-01',
      observations: '', lastUpdated: '2025-06-02', history: [],
    }, '2026-12-23')).toBe(true);
  });

  it('flags intentional QA anomalies in the DEMO terminal (crossings & missing categories)', () => {
    const proj = buildDemoAirportProject();
    const issues = runProjectValidation(proj, 'scn-base');
    const codes = new Set(issues.map((i) => i.code));
    expect(issues.length).toBeGreaterThan(0);
    expect(codes.has('FLOW_CROSSING')).toBe(true);
    expect(codes.has('MISSING_CATEGORY')).toBe(true);
  });

  it('ships a valid JSON Schema Draft 2020-12 file for IR v2', () => {
    const raw = readFileSync(resolve(__dirname, '../schema/ir-v2.schema.json'), 'utf-8');
    const schema = JSON.parse(raw);
    expect(schema.$schema).toContain('2020-12');
    expect(schema.properties.schemaVersion.const).toBe('2.0.0');
  });
});
