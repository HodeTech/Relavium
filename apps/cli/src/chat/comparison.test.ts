import { expect, it } from 'vitest';
import {
  captureComparison,
  compareSupplied,
  comparisonInput,
  readComparison,
} from './comparison.js';

const line = 'one beta v2 ms -3 -2';
const first = {
  section: 'one',
  member: 'beta',
  version: 'v2',
  unit: 'ms',
  baseline: -3,
  value: -2,
};

it('separates the deterministic conclusion from an optional independent reading', () => {
  const local = compareSupplied(line + '\r\ntwo\talpha v3 count 0 0\n');
  expect(local).toEqual({
    ok: true,
    rows: [
      first,
      { section: 'two', member: 'alpha', version: 'v3', unit: 'count', baseline: 0, value: 0 },
    ],
    differences: ['beta'],
  });
  expect(compareSupplied('[]')).toEqual({ ok: true, rows: [], differences: [] });
  expect(captureComparison('[]', {}, () => true)).toBeUndefined();
  expect(comparisonInput(first)).toBe(
    '{"member":"beta","version":"v2","unit":"ms","expected":-3,"observed":-2}',
  );
  expect(readComparison(first, 'beta v2 ms -2 different\n')).toEqual({
    observations: [{ member: 'beta', version: 'v2', unit: 'ms', value: -2 }],
    verdict: 'different',
  });
  expect(readComparison(first, 'beta v2 ms missing')).toEqual({
    observations: [],
    verdict: 'incomplete',
  });
});

it.each([
  '',
  '   ',
  line + '\n\n',
  line + ' more',
  line + '\ntwo beta v1 other 4 4',
  line + '\r',
  line.replace('one', 'one\u2069'),
  line.replace('beta', '../next'),
  'one beta v2 ms 4',
  'a'.repeat(65537),
  ...[
    '+1',
    '-0',
    '00',
    '1e1',
    '1.0000000000000001',
    '9007199254740992',
    '-9007199254740992',
    '١',
    'Infinity',
    '1\u0000',
  ].map((value) => 'one beta v2 ms 1 ' + value),
])('rejects an incomplete, ambiguous or malformed table %#', (text) => {
  expect(compareSupplied(text).ok).toBe(false);
  expect(captureComparison(text, {}, () => true)).toBeUndefined();
});

it('binds every reading to a live capture and one approved target', () => {
  let current = true;
  const input = Array.from(
    { length: 200 },
    (_, index) => 'part m' + String(index) + ' v1 ms 2 2',
  ).join('\n');
  expect(compareSupplied(input + '\n' + line).ok).toBe(false);
  expect(captureComparison(input, {}, () => true, 'other')).toBeUndefined();
  const capture = captureComparison(input, {}, () => current, 'm4');
  expect(capture?.inventory.members).toHaveLength(200);
  expect(capture?.plan.replacement).toBe('m4');
  expect(capture?.read('m4')?.value).toBe(2);
  const next = captureComparison(input, {}, () => true);
  expect(next?.inventory.id).not.toBe(capture?.inventory.id);
  current = false;
  expect(capture?.read('m4')).toBeUndefined();
  current = true;
  expect(capture?.inventory.current()).toBe(false);
  next?.release();
  expect(next?.read('m1')).toBeUndefined();
});

it.each([
  'beta v2 ms -2.0000000000000001 different',
  'beta v2 ms -2 equal and more',
  'gamma v2 ms missing',
  'beta v1 ms missing',
  'beta v2 s missing',
  'beta v2 ms -2',
  'beta v2 ms -2 different\nbeta v2 ms missing',
])('never counts another reading or a partial reply as a confirmed omission (%s)', (text) => {
  expect(readComparison(first, text)).toBeUndefined();
});

it('retains the supplied bytes with sections, order and final separators', () => {
  const supplied = line + '\r\ntwo\talpha v3 count 0 0\n';
  const capture = captureComparison(supplied, {}, () => true);
  expect(capture?.inventory.bytes).toBe(Buffer.byteLength(supplied));
  expect(capture?.inventory.sizes).toEqual([line.length + 2, 'two\talpha v3 count 0 0\n'.length]);
  expect(capture?.readAll()?.map((item) => item.section)).toEqual(['one', 'two']);
  capture?.release();
  expect(capture?.readAll()).toBeUndefined();
});
