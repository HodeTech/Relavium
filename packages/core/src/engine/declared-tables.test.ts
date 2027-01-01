import { expect, it } from 'vitest';
import {
  verifyAssignedRecords,
  verifyDeclaredTotals,
  verifyRankedQueue,
} from './declared-tables.js';

it('refuses a missing table at the JavaScript boundary before checking row counts', () => {
  for (const key of ['tickets', 'stock', 'inspections']) {
    const queue = { count: 1, places: 1, tickets: [], stock: [], inspections: [] };
    Reflect.deleteProperty(queue, key);
    expect(verifyRankedQueue(queue)).toMatchObject({ state: 'invalid' });
  }
});

const indices = Array.from({ length: 20 }, (_, i) => i + 1);
const id = (n: number) => String(n).padStart(2, '0');
const drawers = indices.map((i) => {
  const change = i === 3 ? 2 : i === 11 || i === 20 ? -1 : 0;
  return {
    section: 'store',
    member: 'd' + id(i),
    version: 'r1',
    unit: 'count',
    baseline: i % 7,
    value: (i % 7) + change,
    claimedChange: String(change),
  };
});
const totals = { expected: '63', observed: '63', net: '0' };
it('preserves S2 signed differences and the supplied order even when changes cancel', () => {
  const check = verifyDeclaredTotals(20, drawers, totals);
  expect(check).toMatchObject({ state: 'computed', totals, differences: ['d03', 'd11', 'd20'] });
  if (check.state !== 'computed') throw Error('Missing rows');
  expect(check.rows.map((r) => [r.member, r.change])).toEqual(
    drawers.map((r) => [r.member, r.claimedChange]),
  );
  const shifted = drawers.map((r, i) =>
    i === 2 || i === 10 ? { ...r, claimedChange: i === 2 ? '1' : '0' } : r,
  );
  expect(
    verifyDeclaredTotals(20, shifted, { ...totals, expected: '70', observed: '69' }),
  ).toMatchObject({
    state: 'disputed',
    issues: ['d03 change', 'd11 change', 'expected total', 'observed total'],
    totals,
  });
  expect(
    verifyDeclaredTotals(
      20,
      drawers.map((r, i) => (i === 6 ? { ...r, value: 1 } : r)),
      totals,
    ),
  ).toMatchObject({ issues: ['d07 change', 'observed total', 'net total'] });
  expect(verifyDeclaredTotals(20, drawers.slice(0, 19))).toMatchObject({
    state: 'disputed',
    issues: ['Row count'],
  });
});
it('refuses duplicate, noncanonical or mixed inputs and keeps exact differences beyond safe range', () => {
  for (const bad of [
    { member: 'd02' },
    { section: 'floor' },
    { unit: 'ms' },
    { version: 'r2' },
    { value: 1.2 },
    { claimedChange: '-0' },
    { baseline: 2 ** 53 },
  ]) {
    expect(
      verifyDeclaredTotals(20, [{ ...drawers[0], ...bad }, ...drawers.slice(1)]),
    ).toMatchObject({ state: 'invalid' });
  }
  const extreme = drawers.slice(0, 2).map((r) => ({
    ...r,
    baseline: Number.MIN_SAFE_INTEGER,
    value: Number.MAX_SAFE_INTEGER,
    claimedChange: '18014398509481982',
  }));
  expect(verifyDeclaredTotals(2, extreme)).toMatchObject({
    state: 'computed',
    totals: { net: '36028797018963964' },
  });
});

const tickets = indices.map((i) => ({
  id: 't' + id(i),
  score: [4, 8, 12].includes(i) ? 99 : 100 - i,
  age: i,
}));
const stock = tickets.map((t) => ({ id: t.id, parts: t.age === 1 || t.age === 6 ? 0 : 1 }));
const inspections = tickets.flatMap(({ id, age }) =>
  age === 5
    ? []
    : age === 7
      ? [
          { id, state: 'clear' },
          { id, state: 'failed' },
        ]
      : [{ id, state: age === 2 ? 'failed' : age === 3 ? 'pending' : 'clear' }],
);
const queue = { count: 20, places: 2, tickets, stock, inspections };
const order = [12, 8, 4, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20].map((i) => 't' + id(i));
const review = tickets.map(({ id, age }) => ({
  id,
  state: [1, 2, 6].includes(age) ? 'excluded' : [3, 5, 7].includes(age) ? 'unknown' : 'eligible',
  rank: order.indexOf(id) + 1 || null,
  lines: age === 7 ? [7, 8] : age === 5 ? [] : age === 6 ? [6] : [age + 1],
}));
it('ranks all of C2 across the tied cutoff while preserving distinct reasons and both records', () => {
  const answer = verifyRankedQueue({ ...queue, review: [...review].reverse() });
  expect(answer).toMatchObject({ state: 'computed', selected: ['t12', 't08'], next: 't04', order });
  if (answer.state === 'invalid') throw Error('Invalid fixture');
  expect(
    answer.rows
      .filter((row) => row.state !== 'eligible')
      .map((row) => [row.id, row.state, row.reason]),
  ).toEqual([
    ['t01', 'excluded', 'no stock'],
    ['t02', 'excluded', 'inspection failed'],
    ['t03', 'unknown', 'pending inspection'],
    ['t05', 'unknown', 'missing inspection'],
    ['t06', 'excluded', 'no stock'],
    ['t07', 'unknown', 'conflicting inspections'],
  ]);
  expect(answer.rows[6]?.checks).toMatchObject([
    { line: 7, state: 'clear' },
    { line: 8, state: 'failed' },
  ]);
  expect(
    verifyRankedQueue({
      ...queue,
      inspections: [...inspections].reverse(),
      stock: [...stock].reverse(),
    }),
  ).toMatchObject({ state: 'computed', order });
  const changed = tickets.map((t) => (t.id === 't04' ? { ...t, age: 8 } : t));
  expect(verifyRankedQueue({ ...queue, tickets: changed })).toMatchObject({
    selected: ['t12', 't04'],
    next: 't08',
  });
  expect(verifyRankedQueue({ ...queue, tickets: changed, review })).toMatchObject({
    state: 'held',
    selected: [],
    issues: ['t04 rank', 't08 rank'],
  });
});
it('bounds the inspection reference list before reading its entries', () => {
  const lines = Array.from({ length: 401 }, () => 2);
  Object.defineProperty(lines, 400, {
    get() {
      throw Error('Past the bound');
    },
  });
  const checked = verifyRankedQueue({ ...queue, review: [{ ...review[0], lines }] });
  expect(checked).toEqual({ state: 'invalid', reason: '@review line 2 · Check inspection lines.' });
});
it('holds recommendations on missing coverage, shifted lines, incorrect eligibility or an unsupported cutoff', () => {
  const changes = [
    { review: review.slice(0, 19) },
    { review: review.map((r) => (r.id === 't07' ? { ...r, lines: [7] } : r)) },
    { review: review.map((r) => (r.id === 't05' ? { ...r, state: 'excluded' } : r)) },
    { review: review.map((r) => (r.id === 't07' ? { ...r, lines: [7, 7, 8] } : r)) },
    { review, inspections: [...inspections].reverse() },
    { stock: stock.slice(1) },
    { count: 21 },
    { places: 15 },
    { inspections: [] },
  ];
  for (const changed of changes)
    expect(verifyRankedQueue({ ...queue, ...changed })).toMatchObject({
      state: 'held',
      selected: [],
      next: undefined,
    });
  for (const changed of [
    { tickets: [...tickets, tickets[0]] },
    { stock: [...stock, stock[0]] },
    { review: [...review, review[0]] },
    { stock: [{ id: 'unknown', parts: 1 }] },
    { inspections: [{ id: 'bad', state: 'pending' }] },
    { places: 0 },
    { places: 21 },
    { count: 201 },
    { inspections: Array.from({ length: 401 }, () => inspections[0]) },
  ])
    expect(verifyRankedQueue({ ...queue, ...changed })).toMatchObject({ state: 'invalid' });
});

it('reports the status of each supplied check separately at the exact coverage bound', () => {
  const source = Array.from({ length: 200 }, (_, i) => ({
    id: 'L' + String(i + 1),
    reader: 'r' + String(i % 4),
    version: 'V1',
    disposition: i === 199 ? 'include' : 'exclude',
  }));
  const single = { count: 1, ids: ['L200'] };
  const key = { count: 200, source };
  expect(verifyAssignedRecords({ ...key, observed: [...source].reverse() })).toMatchObject({
    observations: 'agrees',
    matched: 200,
    selection: 'unchecked',
  });
  expect(verifyAssignedRecords({ ...key, final: single })).toMatchObject({
    observations: 'unchecked',
    matched: undefined,
    selection: 'agrees',
  });
  const repeated = [...source.slice(0, 199), source[0]];
  for (const observed of [repeated, [...repeated].reverse()]) {
    expect(verifyAssignedRecords({ ...key, observed, final: single })).toMatchObject({
      state: 'disputed',
      matched: 198,
      observations: 'disputed',
      selection: 'agrees',
    });
  }
  expect(
    verifyAssignedRecords({ ...key, observed: source, final: { count: 2, ids: single.ids } }),
  ).toMatchObject({ observations: 'agrees', selection: 'disputed', countMismatch: true });
  const extra = [...source, source[0]];
  for (const data of [
    key,
    { ...key, observed: extra },
    { count: 201, source: extra, final: single },
    { ...key, final: { count: 1, ids: extra } },
    { ...key, observed: [{ ...source[0], unexpected: 'private-value' }] },
  ]) {
    const result = verifyAssignedRecords(data);
    expect(result.state).toBe('invalid');
    expect(JSON.stringify(result)).not.toContain('private-value');
  }
});
