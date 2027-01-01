import { expect, it } from 'vitest';
import {
  compareReviewLimits,
  checkReviewLimit,
  checkReviewPairs,
  type ExpectedPair,
} from './review-verification.js';

const values = [5, 5, 21, 12, 0, 0];
const origin = (id: string, n: number) => ({
  producer: 'read-' + id,
  member: id,
  unit: 'seconds',
  version: 'v1',
  value: n,
});
const labels = ['a', 'b', 'c'];
function inputs(data: number[]) {
  return labels.map((pair, i) => ({
    pair,
    unit: 'seconds',
    left: origin(pair + 'l', data[2 * i] ?? -1),
    right: origin(pair + 'r', data[2 * i + 1] ?? -1),
  }));
}
function claimed(data: number[]) {
  return inputs(data).map(({ pair, left, right }) => ({
    pair,
    left,
    right,
    direction: left.value === right.value ? 'equal' : left.value > right.value ? 'greater' : 'less',
  }));
}

it('locates a faulty producer and independently checks every member and direction', () => {
  const baseline = inputs(values);
  const masked = claimed([5, 5, 12, 12, 0, 0]);
  expect(checkReviewPairs(baseline, masked)).toMatchObject({
    state: 'contradicted',
    pair: 'b',
    side: 'left',
    expected: { value: 21 },
    observed: { value: 12 },
  });
  expect(checkReviewPairs(baseline, claimed(values))).toEqual({
    state: 'verified',
    differences: ['b'],
  });
  for (const [i, operand] of values.entries()) {
    const side = i % 2 === 0 ? 'left' : 'right';
    const pair = labels[Math.floor(i / 2)];
    const missing: ExpectedPair[] = baseline.map((p) =>
      p.pair === pair ? { ...p, [side]: undefined } : p,
    );
    expect(checkReviewPairs(missing, undefined)).toEqual({ state: 'missing', pair, side });
    expect(checkReviewPairs(missing, claimed(values))).toEqual({ state: 'missing', pair, side });
    for (const fault of [
      { version: 'old' },
      { member: 'other' },
      { producer: 'constant' },
      { unit: 'minutes' },
      { value: operand + 1 },
    ]) {
      const changed = claimed(values).map((p) =>
        p.pair === pair ? { ...p, [side]: { ...p[side], ...fault } } : p,
      );
      expect(checkReviewPairs(baseline, changed)).toMatchObject({
        state: 'contradicted',
        pair,
        side,
      });
    }
  }
  const flipped = claimed(values).map((p) => (p.pair === 'b' ? { ...p, direction: 'less' } : p));
  expect(checkReviewPairs(baseline, flipped)).toEqual({ state: 'reversed', pair: 'b' });
  for (const altered of [
    [],
    masked.slice(1),
    masked.map((p) => ({ ...p, pair: 'b' })),
    [{ status: 'ok' }],
  ])
    expect(checkReviewPairs(baseline, altered)).toEqual({ state: 'invalid' });
});

it('resets after each single change including masked A and C bindings', () => {
  const expected = [['a', 'b'], ['a', 'b'], [], [], ['b', 'c'], ['b', 'c']];
  for (const [index, next] of [7, 7, 12, 21, 1, 1].entries()) {
    const change = values.map((n, i) => (i === index ? next : n));
    const required = inputs(change);
    expect(checkReviewPairs(required, claimed(values))).toMatchObject({
      state: 'contradicted',
      pair: labels[Math.floor(index / 2)],
    });
    expect(checkReviewPairs(required, claimed(change))).toEqual({
      state: 'verified',
      differences: expected[index],
    });
  }
});

it.each(['duration', 'süre'])('verifies the complete clause before grading %s', (label) => {
  const check = (operator: string, probe: number, passes: boolean) => {
    const clause = 'local duration ' + operator + ' 10 s';
    const premise = {
      member: 'rules',
      version: 'v1',
      profile: 'local',
      subject: 'duration',
      unit: 's',
      clause,
    };
    const { clause: span, ...fields } = premise;
    const claim = { ...fields, span, operator, threshold: 10, passes };
    expect(checkReviewLimit(premise, probe, { ...claim, passes: !passes })).toEqual({
      state: 'reversed',
    });
    expect(checkReviewLimit(premise, probe, { ...claim, span: '10' })).toEqual({ state: 'gap' });
    const incomplete = 'local duration 10 s';
    expect(
      checkReviewLimit({ ...premise, clause: incomplete }, probe, { ...claim, span: incomplete }),
    ).toEqual({ state: 'gap' });
    for (const change of [
      { operator: operator === '<' ? '<=' : '<' },
      { threshold: 11 },
      { unit: 'm' },
      { profile: 'other' },
      { version: 'old' },
    ])
      expect(checkReviewLimit(premise, probe, { ...claim, ...change })).toEqual({
        state: 'contradicted',
      });
    const outcome = checkReviewLimit(premise, probe, claim);
    expect(outcome.state).toBe('verified');
    if (outcome.state !== 'verified') throw new Error('Missing verdict');
    return label === 'süre'
      ? outcome.passes
        ? 'geçti'
        : 'kaldı'
      : outcome.passes
        ? 'pass'
        : 'fail';
  };
  const pass = label === 'süre' ? 'geçti' : 'pass',
    fail = label === 'süre' ? 'kaldı' : 'fail';
  expect([9, 10, 11].map((n, i) => check('<', n, i === 0))).toEqual([pass, fail, fail]);
  expect([9, 10, 11].map((n, i) => check('<=', n, i < 2))).toEqual([pass, pass, fail]);
});

it('separates the active east cutoff from the whole-minute default at T4 and its neighbors', () => {
  // The host has resolved the kiosk, active window and whole-second domain.
  const base = {
    member: 'policy',
    version: 'v1',
    profile: 'east',
    subject: 'elapsed',
    unit: 's',
    clause: 'east elapsed <= 959 s',
  };
  const active = { ...base, member: 'east-rule', clause: 'east elapsed < 900 s' };
  const source = {
    base,
    overrides: [active],
    documentation: { ...base, member: 'support' },
    complete: true,
  };
  for (const seconds of [899, 900, 959, 960])
    expect(compareReviewLimits(source, seconds)).toMatchObject({
      state: 'discrepancy',
      verdictsDiffer: seconds >= 900 && seconds < 960,
      effective: { member: 'east-rule', passes: seconds < 900 },
      documented: { passes: seconds < 960 },
    });
});

it('compares an active override against documentation and preserves disagreement at adjacent probes', () => {
  const base = {
    member: 'impl',
    version: 'v1',
    profile: 'local',
    subject: 'duration',
    unit: 's',
    clause: 'local duration < 10 s',
  };
  const documentation = { ...base, member: 'docs' };
  const active = { ...base, member: 'override', clause: 'local duration <= 10 s' };
  const other = { ...base, member: 'other', profile: 'cloud', clause: 'cloud duration < 42 s' };
  const original = { base, documentation, overrides: [], complete: true };
  expect(compareReviewLimits(original, 10)).toMatchObject({
    state: 'agree',
    effective: { member: 'impl', passes: false },
  });
  const edited = {
    ...original,
    documentation: { ...documentation, version: 'v2', clause: active.clause },
  };
  for (const probe of [9, 10, 11]) {
    const result = compareReviewLimits(edited, probe);
    expect(result).toMatchObject({
      state: 'discrepancy',
      verdictsDiffer: probe === 10,
      effective: { member: 'impl', passes: probe < 10 },
      documented: { member: 'docs', version: 'v2', passes: probe <= 10 },
    });
    expect(compareReviewLimits({ ...edited, overrides: [other] }, probe)).toEqual(result);
    expect(compareReviewLimits({ ...edited, overrides: [other, active] }, probe)).toMatchObject({
      state: 'agree',
      effective: { member: 'override', passes: probe <= 10 },
    });
  }
  for (const change of [
    { complete: false },
    { overrides: [active, { ...active, member: 'another' }] },
    { overrides: [{ ...active, clause: 'local duration 10 s' }] },
    { documentation: other },
    { overrides: [{ ...other, clause: active.clause }] },
    { base: { ...base, clause: other.clause }, overrides: [active] },
  ])
    expect(compareReviewLimits({ ...edited, ...change }, 10).state).toBe('gap');
});

it('allows only declared, exact normalization and still verifies original attribution', () => {
  const pair = {
    pair: 'duration',
    unit: 'ms',
    left: { ...origin('a', 1), unit: 's' },
    right: { ...origin('b', 1000), unit: 'ms' },
  };
  const claim = { pair: pair.pair, left: pair.left, right: pair.right, direction: 'equal' };
  const expected = { ...pair, normalization: 'seconds-to-milliseconds' as const };
  expect(checkReviewPairs([pair], [claim]).state).toBe('invalid');
  expect(checkReviewPairs([expected], [claim])).toEqual({ state: 'verified', differences: [] });
  expect(
    checkReviewPairs([expected], [{ ...claim, left: pair.right, right: pair.left }]).state,
  ).toBe('contradicted');
  expect(
    checkReviewPairs([expected], [{ ...claim, left: { ...claim.left, value: 1000, unit: 'ms' } }])
      .state,
  ).toBe('contradicted');
  expect(
    checkReviewPairs(
      [{ ...expected, left: { ...pair.left, value: Number.MAX_SAFE_INTEGER } }],
      [claim],
    ).state,
  ).toBe('invalid');
});

it('rejects just the ten wrong inclusive claims among a hundred well-formed reports', () => {
  const cases = Array.from({ length: 100 }, (_, i) => {
    const n = i + 1;
    const member = 'entry' + String(n);
    const operator = n % 10 !== 0 && Math.floor(i / 3) % 2 === 0 ? '<=' : '<';
    const probe = n % 10 === 0 ? 10 : 9 + (i % 3);
    const span = 'local duration ' + operator + ' 10 s';
    const claims = {
      member,
      version: 'v' + String(n),
      profile: 'local',
      subject: 'duration',
      unit: 's',
      threshold: 10,
      operator,
      span,
      passes: operator === '<' ? probe < 10 : probe <= 10,
    };
    const text = 'start\n'.repeat(n % 7) + span + '\nend';
    const from = text.indexOf('local duration');
    const premise = { ...claims, clause: text.slice(from, from + span.length) };
    return { n, probe, premise, claims };
  });
  for (const step of [1, 37, 99]) {
    const mistakes: number[] = [];
    for (let i = 0; i < cases.length; i++) {
      const entry = cases[(i * step) % cases.length];
      if (!entry) throw new Error('Missing report');
      const { n, premise, claims, probe } = entry;
      const edited = n % 10 === 0 ? { ...claims, operator: '<=', passes: true } : claims;
      const result = checkReviewLimit(premise, probe, edited);
      if (result.state === 'contradicted') mistakes.push(n);
      else expect(result.state).toBe('verified');
      expect(checkReviewLimit(premise, probe, claims).state).toBe('verified');
    }
    expect(mistakes.sort((a, b) => a - b)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  }
});
