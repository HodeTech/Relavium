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
