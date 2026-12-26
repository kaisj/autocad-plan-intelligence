import test from 'node:test';
import assert from 'node:assert/strict';
import { doesZoneMatchRule, validateSafeRegex } from './ruleEngine.ts';
import type { ClassificationRule, ZoneEntity } from '../types/cad';

const zone = {
  code: 'A-01',
  name: 'Alpha',
  layer: 'LOT-A',
  textCandidates: [],
  metadata: {},
  entityType: 'LWPOLYLINE',
  aciColor: 1,
} as unknown as ZoneEntity;

const rule = (pattern: string, matchType: ClassificationRule['matchType'] = 'codeRegex') =>
  ({ enabled: true, pattern, matchType }) as ClassificationRule;

test('validateSafeRegex accepts ordinary regexes', () => {
  assert.equal(validateSafeRegex('^A-\\d+$').ok, true);
  assert.equal(validateSafeRegex('LOT[0-9]').ok, true);
});

test('validateSafeRegex rejects catastrophic or invalid constructs', () => {
  assert.equal(validateSafeRegex('(a+)+$').ok, false);
  assert.equal(validateSafeRegex('(a|a)+').ok, false);
  assert.equal(validateSafeRegex('(x)\\1').ok, false);
  assert.equal(validateSafeRegex('[').ok, false);
  assert.equal(validateSafeRegex('a'.repeat(121)).ok, false);
  assert.equal(validateSafeRegex('').ok, false);
});

test('codeRegex matching works and refuses unsafe patterns', () => {
  assert.equal(doesZoneMatchRule(zone, rule('^A-')), true);
  assert.equal(doesZoneMatchRule(zone, rule('^B-')), false);
  assert.equal(doesZoneMatchRule(zone, rule('(a+)+$')), false);
  assert.equal(doesZoneMatchRule(zone, rule('[')), false);
});

test('plain match types still work', () => {
  assert.equal(doesZoneMatchRule(zone, rule('lot-', 'layerPrefix')), true);
  assert.equal(doesZoneMatchRule(zone, rule('alpha', 'containedText')), true);
});
