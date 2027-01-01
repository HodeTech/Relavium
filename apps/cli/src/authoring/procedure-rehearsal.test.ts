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
  expect(report.results[1]?.issue).toBe('Incorrect observation at al. Output answer affected.');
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
  const failures = report.results.filter((r) => r.state === 'failed');
  expect(failures).toHaveLength(count);
  expect(
    failures.every(
      (r) =>
        r.issue?.includes('decide') && r.issue.includes('expected') && r.issue.includes('observed'),
    ),
  ).toBe(true);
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
    // Compare raw observed node digests without either prediction helper.
    const observed = Array.from(sample.outputs ?? [])
      .filter(([node, digest]) => baseline.outputs?.get(node) !== digest)
      .map(([node]) => node);
    expect(new Set(observed)).toEqual(
      new Set(['start', sample.id.slice(7), 'combine', 'check', 'answer']),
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

it('processes a pending operator cancellation during a warmed batch', async () => {
  const cases = suppliedExamples('compare', 'trial');
  const source = procedureDraft(cases, 'trial');
  await rehearseProcedure(source, cases, new AbortController().signal, new Set(['baseline']));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 0);
  try {
    const report = await rehearseProcedure(source, cases, controller.signal);
    expect(report.complete).toBe(false);
    expect(report.results.some((r) => r.state === 'untested')).toBe(true);
  } finally {
    clearTimeout(timer);
  }
});
it('compares every subset of independence requirements after full baseline execution', async () => {
  const { reviewProcedure, compareProcedures } = await import('@relavium/authoring');
  const cases = suppliedExamples('compare', 'trial');
  const source = procedureDraft(cases, 'trial');
  const pairs = ['a', 'b', 'c'];
  const baselines = [];
  for (let mask = 0; mask < 8; mask++) {
    const { suite } = parseWorkflowCases(cases, 'trial');
    if (suite.objective !== 'compare') throw Error('Expected a comparison');
    expect(suite.items.map((item) => item.id)).toEqual(pairs);
    for (const [index, item] of suite.items.entries())
      item.independent = Boolean(mask & (1 << index));
    const companion = canonicalJson(suite) + '\n';
    const review = reviewProcedure(source, companion);
    const result = await run(source, companion);
    expect(result.complete).toBe(true);
    expect(result.results).toHaveLength(suite.cases.length);
    const sample = result.results.find((entry) => entry.id === 'baseline');
    if (!sample || sample.state !== 'passed') throw Error('Expected a passing baseline');
    expect(sample.steps).toHaveLength(11);
    expect(sample.steps.toSorted()).toEqual(review.plan.order.toSorted());
    expect(sample.outputs?.size).toBe(11);
    if (mask) expect(sample.outputs).toEqual(baselines[0]?.outputs);
    baselines.push({
      mask,
      review,
      example: sample.id,
      state: sample.state,
      outputs: sample.outputs,
      incomplete: !result.complete,
    });
  }
  for (const prior of baselines) {
    for (const current of baselines) {
      const diff = compareProcedures(prior, current);
      const changes = pairs.filter((_, i) => Boolean((prior.mask ^ current.mask) & (1 << i)));
      const affected = changes.flatMap((pair) => [pair + 'l', pair + 'r']);
      if (changes.length) affected.push('combine', 'check', 'answer');
      expect(diff).toMatchObject({
        changed: [],
        added: [],
        removed: [],
        revised: false,
        comparable: !changes.length,
        objectivesChanged: Boolean(changes.length),
      });
      const inReviewOrder = current.review.plan.order.filter((id) => affected.includes(id));
      expect(inReviewOrder).toHaveLength(affected.length);
      expect(diff.affected.map((row) => row.id)).toEqual(inReviewOrder);
      expect(diff.shared.filter((row) => row.historical).map((row) => row.id)).toEqual(changes);
      expect(
        diff.shared
          .filter(
            (row) =>
              row.historical && row.finding === 'unverifiable' && row.reasons.includes('objective'),
          )
          .map((row) => row.id),
      ).toEqual(changes);
    }
  }
}, 15000);
it('guides the operator to composition review before loading a child', async () => {
  const { authoredGraph } = await import('./procedure-preview.js');
  const source = JSON.stringify({
    schema_version: '1.1',
    workflow: {
      id: 'root',
      nodes: [
        {
          id: 'call',
          type: 'subworkflow',
          workflow_id: { file: 'leaf.relavium.yaml' },
          input_mapping: [],
          output_mapping: [{ output: 'result', as: 'summary' }],
        },
        { id: 'end', type: 'output' },
      ],
      edges: [{ from: 'call', to: 'end' }],
    },
  });
  expect(authoredGraph(source, 'root', 'home')).toContain('composition review in Home');
});

it('retains an earlier failed observation after rechecking a passing baseline', async () => {
  const cases = suppliedExamples('compare', 'trial').replaceAll(
    '"independent":true',
    '"independent":false',
  );
  const source = procedureDraft(cases, 'trial').replace('inputs.al', 'inputs.ar');
  const first = await run(source, cases);
  const again = await rehearseProcedure(
    source,
    cases,
    new AbortController().signal,
    new Set(['baseline']),
    first,
  );
  expect(again.results[0]?.state).toBe('passed');
  expect(again.results[1]).toMatchObject({
    state: 'failed',
    earlier: true,
    issue: first.results[1]?.issue,
  });
  expect(again.complete).toBe(false);
});
it('keeps successful single observations for the same candidate without claiming completeness', async () => {
  const cases = suppliedExamples('compare', 'trial');
  const source = procedureDraft(cases, 'trial');
  const signal = new AbortController().signal;
  const first = await rehearseProcedure(source, cases, signal, new Set(['baseline']));
  const again = await rehearseProcedure(source, cases, signal, new Set(['change-br']), first);
  expect(again.complete).toBe(false);
  expect(again.results.find((r) => r.id === 'baseline')).toMatchObject({
    state: 'passed',
    earlier: true,
    outputs: first.results[0]?.outputs,
  });
  expect(again.results.find((r) => r.id === 'change-br')?.state).toBe('passed');
  const all = await run(source, cases);
  const single = await rehearseProcedure(source, cases, signal, new Set(['baseline']), all);
  expect(single.results.filter((r) => r.earlier && r.state === 'passed')).toHaveLength(13);
  expect(single.complete).toBe(false);
  const revised = cases.replaceAll('"independent":true', '"independent":false');
  const other = await rehearseProcedure(source, revised, signal, new Set(['change-br']), all);
  expect(other.results[0]).toEqual({ id: 'baseline', state: 'untested', steps: [] });
});
it('reports the upstream malformed observation before its downstream failure', async () => {
  const cases = suppliedExamples('compare', 'trial').replaceAll(
    '"independent":true',
    '"independent":false',
  );
  const source = procedureDraft(cases, 'trial').replace(
    "({label: 'al', value: inputs.al})",
    'null',
  );
  const result = await rehearseProcedure(
    source,
    cases,
    new AbortController().signal,
    new Set(['baseline']),
  );
  expect(result.results[0]?.issue).toMatch(/Incorrect observation at al.*answer affected/u);
});

it('compares held-out runs after simplifying a check, adding inputs and renaming a check', async () => {
  const { reviewProcedure, compareProcedures } = await import('@relavium/authoring');
  const { observedChanges } = await import('./procedure-comparison.js');
  const { suite } = parseWorkflowCases(suppliedExamples('compare', 'trial'), 'trial');
  if (suite.objective !== 'compare') throw Error('Missing pairs');
  suite.cases.push({
    id: 'held-out',
    values: { al: 0, ar: 13, bl: 19, br: 18, cl: 0, cr: 0 },
    expected: [-1, 1, 0],
  });
  const cases = canonicalJson(suite) + '\n';
  const direct = procedureDraft(cases, 'trial');
  const redundant = direct.replace(
    'run.outputs.combine[0].value',
    '(run.outputs.combine[0].value + 0)',
  );
  expect(redundant).not.toBe(direct);
  const evaluate = async (candidate: string, text: string) => {
    const review = reviewProcedure(candidate, text);
    const report = await run(candidate, text);
    expect(report.complete).toBe(true);
    const result = report.results.find((r) => r.id === 'held-out');
    if (!result || result.state !== 'passed') throw Error('Missing new release');
    expect(result.steps.toSorted()).toEqual(review.plan.order.toSorted());
    return { review, example: result.id, state: result.state, result };
  };
  const prior = await evaluate(redundant, cases);
  const simpler = await evaluate(direct, cases);
  const change = compareProcedures(prior, simpler);
  expect(change).toMatchObject({ revised: true, comparable: true, changed: [] });
  expect(observedChanges(change, prior.result, simpler.result)).toEqual({
    changed: [],
    missed: [],
    removed: [],
    extra: simpler.review.plan.order,
  });
  const wrong = direct.replace('inputs.al', 'inputs.ar');
  expect(() => reviewProcedure(wrong, cases)).toThrow(/Independent origin unproved at al/u);
  const baseline = suite.cases.find((r) => r.id === 'baseline');
  const pair = suite.items[0];
  if (!pair || !baseline || baseline.expected === 'missing') throw Error('No baseline');
  pair.id = 'renamed';
  suite.items.push({
    id: 'd',
    left: 'dl',
    right: 'dr',
    leftProducer: 'dl',
    rightProducer: 'dr',
    independent: true,
    unit: 'count',
  });
  for (const sample of suite.cases) {
    Object.assign(sample.values, { dl: 7, dr: 7 });
    if (sample.expected !== 'missing') sample.expected.push(0);
  }
  for (const side of ['dl', 'dr']) {
    const values = { ...baseline.values };
    delete values[side];
    suite.cases.push({ id: 'omit-' + side, values, expected: 'missing' });
    suite.cases.push({
      id: 'change-' + side,
      values: { ...values, [side]: 8 },
      expected: [...baseline.expected.slice(0, 3), side === 'dl' ? 1 : -1],
    });
  }
  const expanded = canonicalJson(suite) + '\n';
  const next = await evaluate(procedureDraft(expanded, 'trial'), expanded);
  const diff = compareProcedures(simpler, next);
  expect(diff).toMatchObject({
    added: ['renamed', 'd'],
    removed: ['a'],
    comparable: false,
    changed: ['dl', 'dr'],
  });
  expect(diff.affected.map((step) => step.id)).toEqual(next.review.plan.order);
  const observed = observedChanges(diff, simpler.result, next.result);
  expect(observed?.missed).toEqual([]);
  expect(observed?.changed).toEqual(
    expect.arrayContaining(['dl', 'dr', 'combine', 'check', 'answer']),
  );
  expect(observed?.extra).toEqual(expect.arrayContaining(['al', 'ar', 'bl', 'br', 'cl', 'cr']));
}, 15000);
