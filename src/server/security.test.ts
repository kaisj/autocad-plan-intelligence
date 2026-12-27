import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hasOwn,
  isAllowedRequestOrigin,
  isLoopbackHostname,
  isLoopbackRemoteAddress,
  isSafeObjectKey,
  resolveConfinedFilePath,
  safeEqualString,
  sanitizeDocId,
  stripDangerousKeysDeep,
  toNullProtoRecord,
  validateWindowsDwgPath,
} from './security.ts';

type OriginRequest = Parameters<typeof isAllowedRequestOrigin>[0];
const req = (headers: Record<string, string>): OriginRequest =>
  ({ headers }) as unknown as OriginRequest;

test('isSafeObjectKey rejects dangerous and malformed keys', () => {
  for (const key of ['__proto__', 'constructor', 'prototype', '', 'a b', 7, null, 'x'.repeat(121)]) {
    assert.equal(isSafeObjectKey(key), false, String(key));
  }
  assert.equal(isSafeObjectKey('doc-123'), true);
  assert.equal(isSafeObjectKey('lot_1.2'), true);
});

test('hasOwn ignores inherited keys', () => {
  const map = { a: 1 };
  assert.equal(hasOwn(map, 'a'), true);
  assert.equal(hasOwn(map, 'toString'), false);
  assert.equal(hasOwn(map, '__proto__'), false);
  assert.equal(hasOwn(null, 'a'), false);
});

test('sanitizeDocId replaces unsafe ids with a generated one', () => {
  assert.equal(sanitizeDocId('doc-123'), 'doc-123');
  for (const unsafe of ['__proto__', 'constructor', '', '   ', 7, undefined]) {
    assert.match(sanitizeDocId(unsafe), /^doc-[0-9a-f-]{36}$/);
  }
});

test('stripDangerousKeysDeep removes nested prototype keys', () => {
  const polluted = JSON.parse('{"a":{"__proto__":{"x":1},"b":2},"constructor":3}');
  const clean = stripDangerousKeysDeep(polluted) as Record<string, unknown>;
  assert.deepEqual(Object.keys(clean), ['a']);
  assert.deepEqual(Object.keys(clean.a as Record<string, unknown>), ['b']);
  assert.equal((clean.a as Record<string, unknown>).b, 2);
});

test('toNullProtoRecord drops dangerous keys and uses a null prototype', () => {
  const out = toNullProtoRecord({ a: 1, __proto__: 2, constructor: 3 });
  assert.equal(Object.getPrototypeOf(out), null);
  assert.deepEqual(Object.keys(out), ['a']);
});

test('safeEqualString compares without leaking length', () => {
  assert.equal(safeEqualString('abc', 'abc'), true);
  assert.equal(safeEqualString('abc', 'abd'), false);
  assert.equal(safeEqualString('abc', 'abcd'), false);
});

test('loopback helpers recognise IPv4, IPv6 and mapped addresses', () => {
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('[::1]'), true);
  assert.equal(isLoopbackHostname('10.0.0.1'), false);
  assert.equal(isLoopbackRemoteAddress('127.0.0.1'), true);
  assert.equal(isLoopbackRemoteAddress('::1'), true);
  assert.equal(isLoopbackRemoteAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackRemoteAddress('10.0.0.1'), false);
  assert.equal(isLoopbackRemoteAddress(undefined), false);
});

test('isAllowedRequestOrigin blocks cross-origin and rebinding hosts', () => {
  assert.equal(isAllowedRequestOrigin(req({ host: '127.0.0.1:3000' })), true);
  assert.equal(
    isAllowedRequestOrigin(req({ host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })),
    true
  );
  assert.equal(
    isAllowedRequestOrigin(req({ host: '127.0.0.1:3000', origin: 'http://evil.example' })),
    false
  );
  assert.equal(isAllowedRequestOrigin(req({ host: 'evil.example' })), false);
});

test('resolveConfinedFilePath confines imports to allowed directories', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kjl-sec-'));
  const inside = path.join(base, 'plan.dwg');
  fs.writeFileSync(inside, 'dwg');
  const outside = path.join(os.tmpdir(), `kjl-outside-${process.pid}.dwg`);
  fs.writeFileSync(outside, 'dwg');

  try {
    const ok = resolveConfinedFilePath([base], inside, ['.dwg']);
    assert.equal(ok.ok, true);
    assert.equal(ok.ok && ok.resolvedPath, fs.realpathSync(inside));

    assert.equal(resolveConfinedFilePath([base], outside, ['.dwg']).ok, false);
    assert.equal(resolveConfinedFilePath([base], path.join(base, 'x.txt'), ['.dwg']).ok, false);
    assert.equal(resolveConfinedFilePath([base], path.join(base, 'missing.dwg'), ['.dwg']).ok, false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  }
});

test('validateWindowsDwgPath accepts absolute drive and UNC .dwg paths', () => {
  const drive = validateWindowsDwgPath('C:\\Plans\\Terminal_T1.dwg');
  assert.equal(drive.ok, true);
  assert.equal(drive.resolvedPath?.toLowerCase().endsWith('terminal_t1.dwg'), true);

  const upper = validateWindowsDwgPath('D:\\Projets\\NIVEAU 2\\Plan.DWG');
  assert.equal(upper.ok, true);

  const unc = validateWindowsDwgPath('\\\\serveur\\partage\\Plans\\Terminal.dwg');
  assert.equal(unc.ok, true);
  assert.match(unc.resolvedPath ?? '', /^\\\\serveur\\partage\\/);
});

test('validateWindowsDwgPath rejects relative, wrong-extension and traversal paths', () => {
  for (const bad of [
    '',
    '   ',
    'Terminal.dwg',
    'Plans\\Terminal.dwg',
    'C:Terminal.dwg',
    'C:\\Plans\\Terminal.dxf',
    'C:\\Plans\\Terminal',
    'C:\\Plans\\..\\Secret.dwg',
    '\\\\serveur\\partage\\..\\Terminal.dwg',
    42,
    null,
    undefined,
  ]) {
    assert.equal(validateWindowsDwgPath(bad).ok, false, String(bad));
  }
  assert.equal(validateWindowsDwgPath('C:\\Plans\\Ta\0b.dwg').ok, false);
  assert.equal(validateWindowsDwgPath(`C:\\${'a'.repeat(1100)}.dwg`).ok, false);
});
