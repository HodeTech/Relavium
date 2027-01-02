import { expect, it } from 'vitest';
import { chooseReviewRoute, type ReviewRoute, type ReviewRequirements } from './review-route.js';

const scope: ReviewRequirements = {
  complete: true,
  deterministic: false,
  workflow: false,
  independentSections: 2,
  maximumStarts: 2,
  maximumMicrocents: 20,
  availableMs: 100,
};
const one: ReviewRoute = {
  kind: 'individual',
  assignments: 1,
  starts: 1,
  recipients: 1,
  durationMs: 50,
  microcents: 5,
  current: true,
  independentJoin: false,
  provenBenefit: false,
  quality: 'reference',
};
const parallel: ReviewRoute = {
  ...one,
  kind: 'parallel',
  assignments: 2,
  starts: 2,
  recipients: 2,
  durationMs: 30,
  microcents: 12,
  independentJoin: true,
  provenBenefit: true,
  quality: 'equivalent',
};
const choices: ReviewRoute[] = [
  one,
  parallel,
  { ...one, kind: 'workflow' },
  { ...one, kind: 'discovery' },
  { ...one, kind: 'local', assignments: 0, starts: 0, recipients: 0, durationMs: 1, microcents: 0 },
];
it('compares the entire eligible section and preserves explicit reviewer counts', () => {
  const choose = (change: Partial<ReviewRequirements>) =>
    chooseReviewRoute({ ...scope, ...change }, choices).chosen?.kind;
  expect(choose({})).toBe('parallel');
  expect(choose({ independentSections: 1 })).toBe('individual');
  expect(choose({ deterministic: true })).toBe('local');
  expect(choose({ workflow: true })).toBe('workflow');
  expect(choose({ complete: false })).toBe('discovery');
  expect(choose({ deterministic: true, reviewers: 1 })).toBe('individual');
  expect(choose({ reviewers: 2, maximumStarts: 1 })).toBeUndefined();
  expect(choose({ maximumMicrocents: 9 })).toBe('individual');
  expect(choose({ availableMs: 29 })).toBeUndefined();
});
it('withdraws an unsupported split without silently substituting for a required review', () => {
  for (const change of [{ independentJoin: false }, { provenBenefit: false }, { current: false }]) {
    expect(chooseReviewRoute(scope, [one, { ...parallel, ...change }]).chosen).toEqual(one);
  }
  expect(
    chooseReviewRoute({ ...scope, reviewers: 2 }, [one, { ...parallel, independentJoin: false }])
      .chosen,
  ).toBeUndefined();
});

it('bounds optional splits by independent work and keeps explicit repetitions distinct', () => {
  const large = { ...scope, maximumStarts: 21, maximumMicrocents: 200 };
  const split = { ...parallel, assignments: 20, starts: 21, durationMs: 5, microcents: 130 };
  expect(chooseReviewRoute(large, [split, one, parallel]).chosen).toEqual(parallel);
  expect(chooseReviewRoute({ ...large, reviewers: 20 }, [split, one]).chosen).toEqual(split);
  expect(chooseReviewRoute({ ...large, independentSections: 20 }, [split]).chosen).toEqual(split);
  expect(
    chooseReviewRoute({ ...large, reviewers: 20, maximumStarts: 20 }, [split, one]).chosen,
  ).toBeUndefined();
});

it('keeps explicit independent checks of one subject without inventing work or a join', () => {
  const repeated = { ...scope, independentSections: 1, reviewers: 2 };
  const choose = (changes: Partial<ReviewRequirements>, route = parallel) =>
    chooseReviewRoute({ ...repeated, ...changes }, [one, route]).chosen;
  expect(choose({})).toEqual(parallel);
  expect(choose({ independentSections: 0 })).toBeUndefined();
  expect(choose({ maximumStarts: 1 })).toBeUndefined();
  expect(choose({}, { ...parallel, independentJoin: false })).toBeUndefined();
  expect(choose({}, { ...parallel, starts: 1 })).toBeUndefined();
  expect(choose({}, { ...parallel, current: false })).toBeUndefined();
  expect(choose({ reviewers: 1 })).toEqual(one);
});

it('does not trade reviewed quality for a faster or cheaper route', () => {
  const fast: ReviewRoute = { ...parallel, durationMs: 1, microcents: 0 };
  const stronger: ReviewRoute = { ...one, quality: 'stronger' };
  for (const options of [
    [stronger, fast],
    [fast, stronger],
  ]) {
    expect(chooseReviewRoute(scope, options).chosen).toEqual(stronger);
  }
  expect(chooseReviewRoute(scope, [one, fast]).chosen).toEqual(fast);
  const failed: ReviewRoute = { ...fast, quality: 'insufficient' };
  const result = chooseReviewRoute(scope, [one, failed]);
  expect(result.chosen).toEqual(one);
  expect(result.judgments[1]?.reason).toBe('quality');
  expect(chooseReviewRoute({ ...scope, reviewers: 2 }, [one, failed]).chosen).toBeUndefined();
  expect(chooseReviewRoute({ ...scope, reviewers: 2 }, [stronger, fast]).chosen).toEqual(fast);
});

it('retains an ungraded single route without using timing to resolve unknown quality', () => {
  const solo = { ...one };
  const ungraded = { ...parallel };
  delete solo.quality;
  delete ungraded.quality;
  expect(chooseReviewRoute(scope, [ungraded, solo]).chosen).toEqual(solo);
  expect(chooseReviewRoute(scope, [ungraded]).chosen).toBeUndefined();
  expect(chooseReviewRoute({ ...scope, reviewers: 2 }, [solo, ungraded]).chosen).toEqual(ungraded);
  const choice = chooseReviewRoute(scope, [solo, { ...solo, durationMs: 1 }]);
  expect(choice.chosen).toBeUndefined();
  expect(choice.reason).toBe('quality-unknown');
});

it('requires a new reference before comparing two improvements on the same baseline', () => {
  for (const durationMs of [1, 80]) {
    const first: ReviewRoute = { ...one, quality: 'stronger' };
    const second: ReviewRoute = { ...parallel, durationMs, quality: 'stronger' };
    const decision = chooseReviewRoute(scope, [one, first, second]);
    expect(decision.chosen).toBeUndefined();
    expect(decision.reason).toBe('quality-unknown');
    expect(chooseReviewRoute(scope, [one, second]).chosen).toEqual(second);
  }
});
