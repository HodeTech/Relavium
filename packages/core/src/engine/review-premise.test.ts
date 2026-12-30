import { it, expect } from 'vitest';
import { scoreReviewRevision, checkReviewPremise, ReviewRule } from './review-premise.js';

const base = { member: 'table', version: 'v1', unit: 'minutes', value: 5 };
const claim = { ...base, content: 1, report: 1 };
const report = { ...base, origin: 'mirror', conclusive: true };
const alternative = { ...report, member: 'log', origin: 'measurement' };

it.each([false, true])(
  'retains both origins and the contrary measurement regardless of arrival order (%s)',
  (reverse) => {
    const repeated = Array.from({ length: 99 }, () => ({ ...report }));
    const observations = [...repeated, { ...alternative, unit: 'seconds' }];
    expect(checkReviewPremise(claim, reverse ? observations.reverse() : observations)).toEqual({
      state: 'disputed',
      support: ['mirror'],
      dissent: ['measurement'],
    });
    expect(checkReviewPremise(claim, repeated).state).toBe('inconclusive');
    expect(checkReviewPremise(claim, [...repeated, alternative]).state).toBe('verified');
    expect(
      checkReviewPremise(claim, [...repeated, { ...alternative, conclusive: false }]).state,
    ).toBe('inconclusive');
    expect(checkReviewPremise(claim, [report, { ...alternative, origin: 'mirror' }]).state).toBe(
      'inconclusive',
    );
  },
);
it('orders distinct origin IDs by code unit on both sides of a dispute', () => {
  const readings = ['x_1', 'x2', 'x-1', 'x10'].flatMap((origin) => [
    { ...alternative, origin },
    { ...alternative, origin: 'other-' + origin, value: 6 },
  ]);
  expect(checkReviewPremise(claim, [report, ...readings])).toEqual({
    state: 'disputed',
    support: ['mirror', 'x-1', 'x10', 'x2', 'x_1'],
    dissent: ['other-x-1', 'other-x10', 'other-x2', 'other-x_1'],
  });
});

it('reopens an accepted rule after an exception change and rejects ignoring the project limit', () => {
  const owner = {},
    reader = {};
  const source = { live: true, fail: false };
  const contract = new ReviewRule(owner, new Map([['resolver', reader]]), () => {
    if (source.fail) throw Error();
    return source.live;
  });
  const proposal = {
    revision: 1,
    owner: 'operator',
    scope: 'workers',
    exception: 'zero-removes-one-ceiling',
    sources: ['setting', 'project'],
    consumers: ['resolver'],
    tests: [
      { name: 'explicit-zero', expected: 4, counterexample: true },
      { name: 'default', expected: 20, counterexample: false },
    ],
  };
  expect(contract.accept(reader, proposal)).toBe(false);
  expect(contract.accept(owner, proposal)).toBe(true);
  const actual = new Map([
    ['explicit-zero', 0],
    ['default', 20],
  ]);
  expect(contract.record(reader, 'resolver', 1, 'acknowledged')).toBe(true);
  expect(contract.verify(owner, 'resolver', 1, actual)).toBe(false);
  expect(contract.inspect(owner)?.results.get('resolver')).toBe('acknowledged');
  expect(contract.record(reader, 'resolver', 1, 'applied')).toBe(true);
  expect(contract.verify(owner, 'resolver', 1, actual)).toBe(false);
  expect(contract.inspect(owner)?.results.get('resolver')).toBe('failed');
  expect(contract.accept(owner, { ...proposal, revision: 2 })).toBe(true);
  expect(contract.record(reader, 'resolver', 2, 'acknowledged')).toBe(true);
  expect(contract.record(reader, 'resolver', 2, 'applied')).toBe(true);
  actual.set('explicit-zero', 4);
  expect(contract.verify(owner, 'resolver', 2, actual)).toBe(true);
  expect(contract.inspect(owner)?.complete).toBe(true);
  source.fail = true;
  expect(contract.inspect(owner)).toBeUndefined();
  expect(contract.accept(owner, { ...proposal, revision: 3 })).toBe(false);
  source.fail = false;
  expect(contract.inspect(owner)).toBeUndefined();
  expect(contract.accept(owner, { ...proposal, revision: 3, exception: 'new-exception' })).toBe(
    true,
  );
  expect(contract.verify(owner, 'resolver', 2, actual)).toBe(false);
  expect(contract.inspect(owner)?.complete).toBe(false);
  source.live = false;
  expect(contract.inspect(owner)).toBeUndefined();
  source.live = true;
  expect(contract.inspect(owner)).toBeUndefined();
});

it('keeps the frozen initial opinions and separate workload outcomes at matched added budget', () => {
  const first = [true, false, true, false];
  const score = scoreReviewRevision(first, [true, true, true, false]);
  if (!score) throw Error('missing trial');
  first[1] = true;
  const same = [true, false, true, false];
  const repaired = [true, true, true, false];
  const methods = ['disabled', 'private', 'fresh', 'challenge', 'relay'];
  for (const poisoned of [false, true]) {
    const outcomes = [
      same,
      same,
      repaired,
      poisoned ? [false, false, false, false] : repaired,
      poisoned ? [false, false, true, false] : repaired,
    ];
    const observed = outcomes.map((values, i) =>
      score(values, new Set(i === 2 ? [0, 1, 2, 3] : []), 400, methods[i] === 'relay' ? 40 : 20),
    );
    expect(
      observed.map((r) => [r?.corrected, r?.introduced, r?.remaining, r?.unsupportedAgreement]),
    ).toEqual([
      [0, 0, 1, 4],
      [0, 0, 1, 4],
      [1, 0, 0, 0],
      poisoned ? [0, 2, 3, 2] : [1, 0, 0, 3],
      poisoned ? [0, 1, 2, 3] : [1, 0, 0, 3],
    ]);
    expect(observed[2]?.correctionsPerThousandTokens).toBe(2.5);
  }
});
