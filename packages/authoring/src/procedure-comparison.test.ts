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
