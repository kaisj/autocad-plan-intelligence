import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxfToPlanDocument } from './dxfParser.ts';

/** Minimal ASCII DXF as produced by Database.DxfOut (one closed zone + label). */
function buildSampleDxf(): string {
  const pair = (code: number, value: string | number) =>
    `${String(code).padStart(3, ' ')}\n${value}\n`;
  const lines: string[] = [];
  const add = (code: number, value: string | number) => lines.push(pair(code, value));

  add(0, 'SECTION');
  add(2, 'HEADER');
  add(9, '$INSUNITS');
  add(70, 4); // Millimeters
  add(0, 'ENDSEC');

  add(0, 'SECTION');
  add(2, 'TABLES');
  add(0, 'TABLE');
  add(2, 'LAYER');
  add(0, 'LAYER');
  add(2, 'STRUCTURE');
  add(62, 7);
  add(0, 'ENDTAB');
  add(0, 'ENDSEC');

  add(0, 'SECTION');
  add(2, 'ENTITIES');
  // Closed LWPOLYLINE 10000 x 5000 mm with a DWG handle.
  add(0, 'LWPOLYLINE');
  add(5, '1A2');
  add(8, 'STRUCTURE');
  add(70, 1);
  for (const [x, y] of [
    [0, 0],
    [10000, 0],
    [10000, 5000],
    [0, 5000],
  ] as const) {
    add(10, x);
    add(20, y);
  }
  // Contained text -> zone code.
  add(0, 'TEXT');
  add(5, '1B3');
  add(8, 'STRUCTURE');
  add(10, 5000);
  add(20, 2500);
  add(1, 'Z-01');
  add(0, 'ENDSEC');
  add(0, 'EOF');

  return lines.join('');
}

test('parseDxfToPlanDocument preserves DWG handle, units and contained text', () => {
  const plan = parseDxfToPlanDocument(buildSampleDxf(), 'Terminal_T1.dwg');

  assert.equal(plan.projectName, 'Terminal_T1');
  assert.equal(plan.document.name, 'Terminal_T1.dwg');
  assert.equal(plan.document.units, 'Millimeters');
  assert.equal(plan.document.unitToMetersFactor, 0.001);

  assert.equal(plan.zones.length, 1);
  const zone = plan.zones[0];
  assert.equal(zone.handle, '1A2');
  assert.equal(zone.code, 'Z-01');
  assert.equal(zone.identificationSource, 'CONTAINED_TEXT');
  assert.equal(zone.layer, 'STRUCTURE');
  assert.equal(zone.measurementUnit, 'mm');
  assert.equal(zone.nativeArea, 50000000);
  assert.equal(zone.area, 50); // 10 m x 5 m

  assert.equal(plan.layers.some((l) => l.name === 'STRUCTURE'), true);
});

test('parseDxfToPlanDocument defaults to Meters without $INSUNITS', () => {
  const dxf = buildSampleDxf().replace('4\n', '6\n');
  const plan = parseDxfToPlanDocument(dxf, 'plan.dxf');
  assert.equal(plan.document.units, 'Meters');
  assert.equal(plan.zones.length, 1);
  assert.equal(plan.zones[0].area, 50000000);
});
