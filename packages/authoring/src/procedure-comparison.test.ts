import { canonicalJson } from '@relavium/shared';
import { it, expect } from 'vitest';
import { compareProcedures, type ProcedureObservation } from './procedure-comparison.js';
import { reviewProcedure } from './procedure-review.js';
import { suppliedExamples, procedureDraft } from './procedure-draft.js';
import { parseWorkflowCases } from './workflow-cases.js';

const text = suppliedExamples('compare', 'comparison');
const observe = (
  example: string,
  cases = text,
  state: ProcedureObservation['state'] = 'passed',
) => ({
  example,
  state,
  review: reviewProcedure(procedureDraft(cases, 'comparison'), cases),
});
const original = observe('baseline');
it.each([
  ['change-al', 'a', 'new'],
  ['change-br', 'b', 'resolved'],
  ['reverse-b', 'b', 'reversed'],
] as const)('compares changed inputs and verdicts for %s', (id, item, finding) => {
  const diff = compareProcedures(original, observe(id));
  expect(diff.comparable).toBe(true);
  expect(diff.shared.find((s) => s.id === item)).toMatchObject({ finding, reasons: ['inputs'] });
  expect(diff.affected.map((x) => x.id)).toContain('check');
  expect(diff.affected.map((x) => x.id)).not.toContain('cl');
  expect(diff.affected.map((x) => x.id)).toContain(diff.changed[0]);
});
it('withholds resolution when current evidence is missing or the unit changes', () => {
  for (const current of [
    observe('baseline', text, 'failed'),
    observe('baseline', text.replaceAll('"count"', '"seconds"')),
    observe('omit-br'),
  ]) {
    const diff = compareProcedures(original, current);
    expect(diff.comparable).toBe(false);
    expect(diff.shared.every((s) => s.finding === 'unverifiable')).toBe(true);
    expect(diff.affected.map((s) => s.id)).toEqual(current.review.plan.order);
  }
});
it('reconciles additions and removals before checking shared values', () => {
  const { suite } = parseWorkflowCases(text, 'comparison');
  if (suite.objective !== 'compare') throw Error();
  const [first] = suite.items;
  if (!first) throw new Error('Missing fixture');
  first.id = 'replacement';
  const diff = compareProcedures(original, observe('baseline', canonicalJson(suite) + '\n'));
  expect(diff).toMatchObject({ added: ['replacement'], removed: ['a'], comparable: false });
  expect(diff.before.required).toBe(diff.shared.length + diff.removed.length);
  expect(diff.after.required).toBe(diff.shared.length + diff.added.length);
});

function changeFirstRequirement() {
  const { suite } = parseWorkflowCases(text, 'comparison');
  if (suite.objective !== 'compare' || !suite.items[0]) throw Error('Expected a comparison');
  suite.items[0].independent = false;
  const cases = canonicalJson(suite) + '\n';
  return { ...original, review: reviewProcedure(procedureDraft(text, 'comparison'), cases) };
}

it.each([true, false])(
  'rechecks both producers and their consumers when independence changes from %s',
  (initial) => {
    const relaxed = changeFirstRequirement();
    const before = initial ? original : relaxed;
    const after = initial ? relaxed : original;
    expect(before.review.definition).toEqual(after.review.definition);
    expect(before.review.suite.cases).toEqual(after.review.suite.cases);
    expect(before.review.suite.items.slice(1)).toEqual(after.review.suite.items.slice(1));
    const diff = compareProcedures(before, after);
    expect(diff).toMatchObject({
      revised: false,
      changed: [],
      added: [],
      removed: [],
      comparable: false,
    });
    expect(diff.shared[0]).toMatchObject({
      id: 'a',
      finding: 'unverifiable',
      historical: true,
      reasons: ['objective'],
    });
    expect(diff.affected.map((step) => step.id)).toEqual([
      'al',
      'ar',
      'combine',
      'check',
      'answer',
    ]);
    expect(diff.affected.every((step) => step.reason.includes('objective'))).toBe(true);
  },
);

it('combines obligation and input changes and respects wider evidence gaps', () => {
  const relaxed = changeFirstRequirement();
  const diff = compareProcedures(original, { ...relaxed, example: 'change-br' });
  expect(diff.affected.map((step) => step.id)).toEqual(
    expect.arrayContaining(['al', 'ar', 'br', 'combine', 'check', 'answer']),
  );
  expect(diff.affected.some((step) => step.id === 'bl' || step.id === 'cl')).toBe(false);
  const unknown = compareProcedures(original, { ...relaxed, state: 'untested' });
  expect(unknown.affected.map((step) => step.id)).toEqual(relaxed.review.plan.order);
  expect(compareProcedures(original, original).affected).toEqual([]);
});
it('withholds resolution when the second companion omits independence controls', () => {
  const { suite } = parseWorkflowCases(text, 'comparison');
  if (suite.objective !== 'compare') throw Error();
  suite.cases = suite.cases.filter((sample) => sample.id === 'baseline');
  const minimal = observe('baseline', canonicalJson(suite) + '\n');
  const change = observe('change-al');
  expect(minimal.review.missing).toHaveLength(18);
  for (const diff of [compareProcedures(change, minimal), compareProcedures(minimal, change)]) {
    expect(diff).toMatchObject({ revised: false, comparable: false });
    expect(diff.shared[0]).toMatchObject({
      historical: true,
      finding: 'unverifiable',
    });
    expect(diff.shared[0]?.reasons).toContain('missing evidence');
    expect(diff.affected.map((step) => step.id)).toEqual(change.review.plan.order);
  }
});
