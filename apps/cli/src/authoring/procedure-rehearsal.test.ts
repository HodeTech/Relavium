import { procedureDraft, suppliedExamples, parseWorkflowCases } from '@relavium/authoring';
import { canonicalJson } from '@relavium/shared';
import { it, expect } from 'vitest';
import { rehearseProcedure } from './procedure-rehearsal.js';
const run = (source: string, cases: string) =>
  rehearseProcedure(source, cases, new AbortController().signal);
it.each(['compare', 'joint-approval'] as const)(
  'runs the effective %s control and reverse through the isolated engine',
  async (objective) => {
    const cases = suppliedExamples(objective, 'trial');
    const source = procedureDraft(cases, 'trial');
    const { suite } = parseWorkflowCases(cases, 'trial');
    suite.cases.reverse();
    for (const text of [cases, canonicalJson(suite) + '\n']) {
      const report = await run(source, text);
      expect(report.results.filter((r) => r.state !== 'passed').slice(0, 1)).toEqual([]);
      expect(report.complete).toBe(true);
      expect(report.results.filter((r) => !r.steps.length)).toHaveLength(
        objective === 'compare' ? 6 : 0,
      );
    }
  },
  20000,
);
it('catches the first changed value without trusting the labels', async () => {
  const cases = suppliedExamples('compare', 'trial').replaceAll(
    '"independent":true',
    '"independent":false',
  );
  const source = procedureDraft(cases, 'trial');
  const report = await run(source.replace('inputs.al', 'inputs.ar'), cases);
  expect(report.results[0]?.state).toBe('passed');
  expect(report.results[1]?.issue).toBe('Incorrect observation at al');
  expect(report.complete).toBe(false);
});
it.each([
  ['either', 6],
  ['first', 3],
  ['second', 3],
  ['neither', 3],
] as const)('detects a guard accepting %s', async (variant, count) => {
  const cases = suppliedExamples('joint-approval', 'trial');
  const source = procedureDraft(cases, 'trial');
  const a = "run.outputs['a'].decision === 'approved'";
  const b = "run.outputs['b'].decision === 'approved'";
  const candidate = source.replace(/&&\s+/u, '&& ');
  const altered =
    variant === 'either'
      ? source.replace('&&', '||')
      : candidate.replace(
          a + ' && ' + b,
          variant === 'first' ? a : variant === 'second' ? b : '1 === 0',
        );
  expect(altered).not.toBe(candidate);
  const report = await run(altered, cases);
  expect(report.results.filter((r) => r.state === 'failed')).toHaveLength(count);
  expect(report.complete).toBe(false);
});

it('checks every predicted affected set against fresh output on all held-out input changes', async () => {
  const { reviewProcedure, compareProcedures } = await import('@relavium/authoring');
  const { observedChanges } = await import('./procedure-comparison.js');
  const cases = suppliedExamples('compare', 'trial');
  const source = procedureDraft(cases, 'trial');
  const review = reviewProcedure(source, cases);
  const { results } = await run(source, cases);
  const baseline = results.find((r) => r.id === 'baseline');
  if (!baseline) throw Error('No baseline');
  const changed = results.filter((r) => r.id.startsWith('change-'));
  expect(changed).toHaveLength(6);
  for (const sample of changed) {
    const diff = compareProcedures(
      { review, example: baseline.id, state: baseline.state },
      { review, example: sample.id, state: sample.state },
    );
    const actual = observedChanges(diff, baseline, sample);
    expect(actual?.missed).toEqual([]);
    expect(actual?.removed).toEqual([]);
    expect(actual?.changed).toEqual(
      expect.arrayContaining([sample.id.slice(7), 'combine', 'check', 'answer']),
    );
    expect(actual?.extra.length).toBeLessThanOrEqual(2);
  }
  expect(
    observedChanges(
      compareProcedures(
        { review, example: baseline.id, state: 'passed' },
        { review, example: baseline.id, state: 'untested' },
      ),
      baseline,
      { ...baseline, state: 'untested' },
    ),
  ).toBeUndefined();
});

it('compares a reviewed replacement of A by D without treating removal as resolution', async () => {
  const { compareProcedures, reviewProcedure } = await import('@relavium/authoring');
  const { observedChanges } = await import('./procedure-comparison.js');
  const source = suppliedExamples('compare', 'trial');
  const { suite } = parseWorkflowCases(source, 'trial');
  if (suite.objective !== 'compare') throw Error('Expected counts');
  const [pair] = suite.items;
  if (!pair) throw Error('No pair');
  Object.assign(pair, {
    id: 'd',
    left: 'dl',
    right: 'dr',
    leftProducer: 'dl',
    rightProducer: 'dr',
  });
  for (const { values } of suite.cases) {
    for (const [from, to] of [
      ['al', 'dl'],
      ['ar', 'dr'],
    ] as const) {
      const prior = values[from];
      if (prior !== undefined) values[to] = prior;
      delete values[from];
    }
  }
  suite.cases.push({
    id: 'new-release',
    values: { dl: 5, dr: 5, bl: 12, br: 12, cl: 1, cr: 0 },
    expected: [0, 0, 1],
  });
  const revision = canonicalJson(suite) + '\n';
  const check = async (text: string, id: string) => {
    const candidate = procedureDraft(text, 'trial');
    const review = reviewProcedure(candidate, text);
    const report = await run(candidate, text);
    expect(report.complete).toBe(true);
    const result = report.results.find((r) => r.id === id);
    if (!result) throw Error('Missing example');
    return { review, example: id, state: result.state, result };
  };
  const previous = await check(source, 'change-bl');
  const next = await check(revision, 'new-release');
  const diff = compareProcedures(previous, next);
  expect(diff).toMatchObject({
    comparable: false,
    added: ['d'],
    removed: ['a'],
    additions: [{ direction: 0 }],
    removals: [{ direction: 0 }],
  });
  expect(diff.shared.map((item) => [item.id, item.finding])).toEqual([
    ['b', 'still equal'],
    ['c', 'new'],
  ]);
  const evidence = observedChanges(diff, previous.result, next.result);
  expect(evidence?.missed).toEqual([]);
  expect(evidence?.removed.sort()).toEqual(['al', 'ar']);
  expect(evidence?.changed).toContain('cl');
  expect(evidence?.extra).toContain('bl');
});
