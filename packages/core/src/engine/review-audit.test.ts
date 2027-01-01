import { expect, it } from 'vitest';
import { planBlindReview, scoreAudit } from './review-audit.js';

const inventory = Array.from({ length: 160 }, (_, i) => 'item' + String(i));
function design(offset: number) {
  return {
    inventory: [...inventory],
    mandatory: ['item0', 'item20'],
    targeted: 20,
    blind: 20,
    strata: [{ members: [...inventory], count: 20, offset, stride: 1 }],
    reader: {},
    current: () => true,
  };
}
it('scores targeted confirmation separately from two preselected independent checks', () => {
  const hit = design(40),
    miss = design(20);
  const plans = [hit, miss].map((config) => {
    const plan = planBlindReview(config);
    if (plan?.state !== 'planned') throw new Error('No audit plan');
    return { plan, config };
  });
  const reported = inventory.slice(0, 20);
  const missing = ['item42', 'item65', 'item136'];
  const truth = [...reported, ...missing];
  expect(scoreAudit(inventory, truth, reported, reported, reported)).toMatchObject({
    initialHits: 20,
    remaining: missing,
    discovered: [],
    unexamined: 140,
  });
  for (const { plan, config } of plans) {
    const targets = plan.reveal(config.reader);
    if (!targets) throw new Error('No sample');
    expect(plan.reveal({})).toBeUndefined();
    expect(targets).toHaveLength(20);
    const findings = targets.filter((member) => truth.includes(member));
    const score = scoreAudit(inventory, truth, reported, targets, findings);
    expect(score).toMatchObject({
      initialHits: 20,
      initialMisses: missing,
      initialFalseAlarms: [],
      discovered: config === hit ? ['item42'] : [],
      remaining: config === hit ? missing.slice(1) : missing,
      needsReview: config === hit,
      falseAlarms: [],
      unexamined: 140,
    });
    expect(scoreAudit(inventory, truth, reported, targets, ['item0'])).toBeUndefined();
    const falseAlarm = config === hit ? 'item40' : 'item20';
    expect(
      scoreAudit(inventory, truth, [...reported, 'item41'], targets, [falseAlarm]),
    ).toMatchObject({
      initialFalseAlarms: ['item41'],
      falseAlarms: [falseAlarm],
      needsReview: true,
      overlooked: config === hit ? ['item42'] : [],
    });
    plan.close();
    expect(plan.reveal(config.reader)).toBeUndefined();
  }
  // A separate uniform draw from the apparently clean rows. The fixed
  // samples above do not estimate this probability.
  const missProbability = Array.from({ length: 20 }, (_, i) => (137 - i) / (140 - i)).reduce(
    (p, x) => p * x,
    1,
  );
  expect(missProbability * 100).toBeCloseTo(62.75, 2);
});
it('reserves blind capacity independently and rejects duplicate, partial or non-traversable strata', () => {
  const input = design(0);
  expect(planBlindReview({ ...input, blind: 0 })).toEqual({ state: 'held', missing: 20 });
  const stratum = input.strata[0];
  if (!stratum) throw new Error('Missing planned sample');
  for (const strata of [
    [{ ...stratum, stride: 2 }],
    [stratum, stratum],
    [{ ...stratum, members: inventory.slice(1) }],
  ])
    expect(planBlindReview({ ...input, strata })).toBeUndefined();
  let permitted = true;
  const plan = planBlindReview({ ...input, current: () => permitted });
  if (plan?.state !== 'planned') throw new Error('No plan');
  stratum.members.reverse();
  expect(plan.reveal(input.reader)).toEqual(inventory.slice(0, 20));
  permitted = false;
  expect(plan.reveal(input.reader)).toBeUndefined();
  permitted = true;
  expect(plan.reveal(input.reader)).toBeUndefined();
});
