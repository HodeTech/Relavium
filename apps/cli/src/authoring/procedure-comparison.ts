import { compareProcedures, type ProcedureObservation } from '@relavium/authoring';
import type { FramedChordFlow } from '../home/framed-flow.js';
import { inspectPages } from './private-preview.js';
import type { CaseResult } from './procedure-rehearsal.js';

export function observedChanges(
  diff: ReturnType<typeof compareProcedures>,
  first: CaseResult,
  second: CaseResult,
) {
  const a = first.outputs,
    b = second.outputs;
  if (!a || !b || first.state !== 'passed' || second.state !== 'passed') return;
  const projected = new Set(diff.affected.map((item) => item.id));
  const changed = [...b.keys()].filter((id) => b.get(id) !== a.get(id));
  const modified = new Set(changed);
  return {
    changed,
    missed: changed.filter((id) => !projected.has(id)),
    extra: [...projected].filter((id) => !modified.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
  };
}

export async function compareExamples(
  flow: FramedChordFlow,
  signal: AbortSignal,
  review: ProcedureObservation['review'],
  results: readonly CaseResult[],
  current: () => boolean,
  revision?: {
    review: ProcedureObservation['review'];
    results: readonly CaseResult[];
    complete: boolean;
  },
) {
  async function choose(
    message: string,
    candidate: ProcedureObservation['review'],
    observations: readonly CaseResult[],
    exclude?: string,
  ) {
    const id = await flow.at(2).select({
      message,
      options: observations
        .filter((r) => r.id !== exclude)
        .map((r) => ({
          value: r.id,
          label: r.id,
          hint: r.earlier ? 'earlier - ' + r.state : r.state,
        })),
      escape: 'back',
    });
    const found = observations.find((r) => r.id === id && r.id !== exclude);
    if (!found || signal.aborted || !current()) return;
    return { review: candidate, example: found.id, state: found.state, result: found };
  }
  const before = await choose('Compare from ' + review.suite.workflow, review, results);
  if (!before) return;
  const after = await choose(
    'Compare with ' + (revision?.review ?? review).suite.workflow,
    revision?.review ?? review,
    revision?.results ?? results,
    revision ? undefined : before.example,
  );
  if (!after) return;
  const diff = compareProcedures(before, {
    ...after,
    incomplete: !!revision && !revision.complete,
  });
  const observed = observedChanges(diff, before.result, after.result);
  const counts = (side: typeof diff.before) => side.verified + ' of ' + side.required + ' verified';
  const total = after.review.plan.order.length;
  const affected = diff.affected.length;
  const scopeLabel = () => {
    if (affected === 0) return 'No steps flagged for review.';
    if (affected === total) return 'Review all ' + total + ' steps.';
    return 'Review ' + affected + ' of ' + total + ' steps.';
  };
  const scope = scopeLabel();
  const lines = [
    (diff.comparable ? '' : 'Not comparable. ') + scope,
    ...(revision
      ? [
          review.suite.workflow + ' to ' + revision.review.suite.workflow,
          revision.complete
            ? 'Second full rehearsal passed'
            : 'Second rehearsal incomplete. Check missing controls, failed and untested examples.',
        ]
      : []),
    (before.result.earlier ? 'Earlier - ' : '') + before.example + ', ' + counts(diff.before),
    (after.result.earlier ? 'Earlier - ' : '') + after.example + ', ' + counts(diff.after),
    ...(!diff.comparable ? ['Review earlier evidence before claiming a resolution.'] : []),
    ...(affected ? ['Review these steps'] : []),
    ...diff.affected.map((step) => step.id + ', ' + step.reason),
    'The list never limits what a rehearsal runs.',
    'Missing required inputs prevent a start.',
    ...review.missing.map((m) => 'Missing - ' + m),
    ...(revision?.review.missing.map((m) => 'Second workflow missing - ' + m) ?? []),
    'Shared ' +
      diff.shared.length +
      ', added ' +
      diff.added.length +
      ', removed ' +
      diff.removed.length,
    ...diff.additions.map(
      ({ item, left, right, direction }) =>
        'Added ' +
        item.id +
        ' - ' +
        item.unit +
        ' - ' +
        (left ?? 'missing') +
        ' versus ' +
        (right ?? 'missing') +
        ', direction ' +
        (direction ?? 'unverified'),
    ),
    ...diff.removals.map(
      ({ item, direction }) =>
        'Removed ' +
        item.id +
        ' - previous direction ' +
        (direction ?? 'unverified') +
        '. Removal cannot establish resolution.',
    ),
    diff.revised
      ? 'Definition changed. Inspect both workflows before drawing conclusions.'
      : 'Same graph and inputs schema.',
    ...(diff.objectivesChanged
      ? ['Objective or membership changed. Review each binding again.']
      : []),
    'Synthetic examples only. No charge, human wait or live effects.',
    ...(revision
      ? revision.results
          .filter((r) => r.state !== 'passed')
          .map((r) => r.id + ', ' + r.state + (r.issue ? ', ' + r.issue : ''))
      : []),
    ...diff.shared.flatMap((s) => [
      s.id + ', ' + s.finding + (s.historical ? ' - review earlier evidence' : ''),
      ...[s.before, s.after].map(
        (row, index) =>
          (index ? 'After - ' : 'Before - ') +
          row.item.unit +
          ' - ' +
          row.item.left +
          ' from ' +
          row.item.leftProducer +
          ', ' +
          row.item.right +
          ' from ' +
          row.item.rightProducer +
          (row.item.independent ? ', independent - ' : ', independence not required - ') +
          (row.left ?? 'missing') +
          ' versus ' +
          (row.right ?? 'missing') +
          ', direction ' +
          (row.direction ?? 'unverified'),
      ),
      ...(s.reasons.length ? ['Changed or unknown, ' + s.reasons.join(', ')] : []),
    ]),
    ...(observed
      ? [
          'Changed or added outputs - ' + (observed.changed.join(', ') || 'none'),
          'Removed outputs - ' + (observed.removed.join(', ') || 'none'),
          'Unpredicted changes - ' + (observed.missed.join(', ') || 'none'),
          'Review without an observed change - ' + (observed.extra.join(', ') || 'none'),
        ]
      : ['Output comparison unavailable. Rehearse two admitted examples.']),
  ];
  await inspectPages(flow, signal, 'Example comparison', lines.join('\n'));
}
