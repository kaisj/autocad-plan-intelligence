import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvCell } from './exportTools.ts';

test('escapeCsvCell quotes values and doubles quotes', () => {
  assert.equal(escapeCsvCell('plain'), '"plain"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
});

test('escapeCsvCell neutralises spreadsheet formulas', () => {
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(escapeCsvCell('-1'), `"'-1"`);
  assert.equal(escapeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
});
