/** Compare only public examples on the narrow reviewed procedure.
 * No report from disk can assert successful execution. The caller
 * supplies the observation status from its current rehearsal. */
import { canonicalJson, type ComparisonCases } from '@relavium/shared';
import { AuthoringError } from './document.js';
import type { reviewProcedure } from './procedure-review.js';

type Candidate = ReturnType<typeof reviewProcedure>;
type Item = ComparisonCases['items'][number];
export interface ProcedureObservation {
  readonly review: Candidate;
  readonly example: string;
  /** A second revision needs a full successful run, even for a passing sample. */
  readonly incomplete?: boolean;
  readonly state: 'passed' | 'failed' | 'untested';
}
function position(o: ProcedureObservation) {
  const suite = o.review.suite;
  if (suite.objective !== 'compare')
    throw new AuthoringError('Choose two public comparison examples.');
  const sample = suite.cases.find((c) => c.id === o.example);
  if (!sample) throw new AuthoringError('Choose an example in this review.');
  const values = sample.values;
  const recorded =
    !o.incomplete &&
    !o.review.missing.length &&
    sample.expected !== 'missing' &&
    o.state === 'passed';
  const checks = new Map(
    suite.items.map((item, index) => {
      const direction =
        sample.expected === 'missing' || !recorded ? undefined : sample.expected[index];
      return [
        item.id,
        { item, index, direction, left: values[item.left], right: values[item.right] },
      ] as const;
    }),
  );
  return { checks, recorded, values, profile: suite.oracle };
}
type Check = ReturnType<typeof position>['checks'] extends Map<string, infer T> ? T : never;
function changedPair(a: Item, b: Item) {
  return (
    a.left !== b.left ||
    a.right !== b.right ||
    a.unit !== b.unit ||
    a.independent !== b.independent ||
    (a.independent && (a.leftProducer !== b.leftProducer || a.rightProducer !== b.rightProducer))
  );
}
function finding(before: Check, after: Check, comparable: boolean) {
  if (!comparable || before.direction === undefined || after.direction === undefined)
    return 'unverifiable';
  if (before.direction === 0) return after.direction === 0 ? 'still equal' : 'new';
  if (after.direction === 0) return 'resolved';
  return after.direction === before.direction ? 'persisted' : 'reversed';
}

function shape(candidate: Candidate) {
  const { nodes, edges, inputs } = candidate.definition.workflow;
  return canonicalJson({ nodes, edges, inputs: inputs ?? [] });
}

export function compareProcedures(prior: ProcedureObservation, current: ProcedureObservation) {
  const a = position(prior),
    b = position(current);
  const added = [...b.checks.keys()].filter((id) => !a.checks.has(id));
  const removed = [...a.checks.keys()].filter((id) => !b.checks.has(id));
  const revised = shape(prior.review) !== shape(current.review);
  const inputs = new Set([...Object.keys(a.values), ...Object.keys(b.values)]);
  const changed = [...inputs].filter((k) => a.values[k] !== b.values[k]);
  const unknown = !a.recorded || !b.recorded;
  const objectivesChanged =
    canonicalJson(prior.review.suite.items) !== canonicalJson(current.review.suite.items);
  // On the same graph only an independence toggle has an unambiguous
  // producer boundary. A changed binding, order or unit needs full review.
  const obligations = new Set<string>();
  const stableBindings = [...b.checks].every(([id, next]) => {
    const old = a.checks.get(id);
    if (!old || old.index !== next.index) return false;
    if (!objectivesChanged) return true;
    const item = next.item;
    if (canonicalJson({ ...old.item, independent: item.independent }) !== canonicalJson(item))
      return false;
    if (old.item.independent !== item.independent) {
      obligations.add(item.leftProducer);
      obligations.add(item.rightProducer);
    }
    return true;
  });
  const plan = current.review.plan;
  const all =
    unknown ||
    revised ||
    !stableBindings ||
    removed.length > 0 ||
    [...obligations].some((id) => !plan.vertices.has(id));
  const shared = [...a.checks].flatMap(([id, old]) => {
    const next = b.checks.get(id);
    if (!next) return [];
    const different = changedPair(old.item, next.item);
    const reasons: string[] = [];
    if (unknown) reasons.push('missing evidence');
    if (revised) reasons.push('definition');
    if (added.length || removed.length) reasons.push('membership');
    if (old.index !== next.index) reasons.push('order');
    if (different) reasons.push('objective');
    if (
      old.item.leftProducer !== next.item.leftProducer ||
      old.item.rightProducer !== next.item.rightProducer
    )
      reasons.push('producer');
    if (old.left !== next.left || old.right !== next.right) reasons.push('inputs');
    return [
      {
        id,
        before: old,
        after: next,
        reasons,
        finding: finding(old, next, !different && a.profile === b.profile),
        historical: all || reasons.length > 0,
      },
    ];
  });
  // Arbitrary expressions can read any input. Only exact independent
  // projections are narrowable. The join, condition, guards and answer
  // still depend on the full vector and must be re-evaluated.
  const direct = new Map<string, string>();
  for (const { item } of b.checks.values())
    if (item.independent) {
      direct.set(item.leftProducer, item.left);
      direct.set(item.rightProducer, item.right);
    }
  const affected = plan.order.flatMap((id) => {
    const source = direct.get(id);
    if (all)
      return [
        { id, reason: unknown ? 'missing evidence' : 'new definition, objective or membership' },
      ];
    if (obligations.has(id)) return [{ id, reason: 'changed objective · producer independence' }];
    if (
      obligations.size &&
      plan.vertices.get(id)?.ancestors.some((parent) => obligations.has(parent))
    )
      return [{ id, reason: 'depends on a changed objective' }];
    if (!changed.length) return [];
    if (source) return changed.includes(source) ? [{ id, reason: 'input ' + source }] : [];
    return [{ id, reason: 'shared inputs, order or dynamic expression' }];
  });
  return {
    added,
    removed,
    additions: [...b.checks.values()].filter(({ item }) => !a.checks.has(item.id)),
    removals: [...a.checks.values()].filter(({ item }) => !b.checks.has(item.id)),
    shared,
    changed,
    affected,
    revised,
    objectivesChanged,
    before: { required: a.checks.size, verified: a.recorded ? a.checks.size : 0 },
    after: { required: b.checks.size, verified: b.recorded ? b.checks.size : 0 },
    comparable:
      !added.length &&
      !removed.length &&
      !unknown &&
      shared.every((s) => s.finding !== 'unverifiable'),
  };
}
