import test from 'node:test';
import assert from 'node:assert/strict';
import { computeContourMetrics } from './geometryEngine.ts';

test('computeContourMetrics returns area, perimeter and centroid of a square', () => {
  const metrics = computeContourMetrics({
    closed: true,
    vertices: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ],
  });
  assert.equal(metrics.area, 100);
  assert.equal(metrics.perimeter, 40);
  assert.deepEqual(metrics.centroid, { x: 5, y: 5 });
  assert.deepEqual(metrics.boundingBox, { minX: 0, minY: 0, maxX: 10, maxY: 10 });
});

test('computeContourMetrics handles an empty contour', () => {
  const metrics = computeContourMetrics({ closed: true, vertices: [] });
  assert.equal(metrics.area, 0);
  assert.equal(metrics.perimeter, 0);
});
