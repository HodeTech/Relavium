/** Local, read-only summary for the editor of an isolated coding
 * review. The host supplies file references and revisions, never
 * command output or reader prose. Reading this creates no approval. */
import type { IntegrationReview } from '@relavium/core';
import { flowText } from './flow-text.js';

export function integrationReport(job: IntegrationReview, scope: string, candidate: string) {
  const { plan, findings, disagreements } = job.preview();
  const { files, check, evidence, current, stopped, sealed } = job.inspect(scope, candidate);
  const uncertain = files.some((row) => row.effect === 'uncertain') || check === 'uncertain';
  const next = uncertain
    ? 'Reconcile the original operation before any further action.'
    : !current || check === 'stale'
      ? 'Review the changed inputs before another check.'
      : stopped
        ? 'Work stopped. Review each file and any pending effects.'
        : !sealed
          ? 'Review the proposal. Each edit and command needs its own permission.'
          : check === 'verified'
            ? 'Selected checks verified. Publication requires a separate decision.'
            : check === 'running'
              ? 'Wait for the approved check to finish.'
              : check === 'pending'
                ? 'Check the remaining file decisions and test selection.'
                : 'Check the recorded outcome. No automatic retry or alternate reader.';
  const lines = [
    'Integration · ' + check,
    next,
    'Known failures · ' + (plan.failures.join(', ') || 'none recorded'),
    'Conflicting recommendations · ' + (disagreements.join(', ') || 'none recorded'),
    ...files.flatMap(({ file, effect }, i) => {
      const change = plan.changes[i];
      if (!change) throw Error('Missing reviewed change.');
      return [
        file + ' · ' + effect + ' · rule ' + change.rule,
        'Consumers · ' + (change.consumers.join(', ') || 'none recorded'),
        ...findings
          .filter((item) => item.file === file)
          .map(
            (item) =>
              item.reader +
              ' · ' +
              item.severity +
              ' · ' +
              item.evidence +
              (item.rule === change.rule && item.proposal === change.after
                ? ' · supports the proposal'
                : ' · differs from the proposal'),
          ),
      ];
    }),
    'Required checks · ' + plan.checks.join(', '),
    'Independent checks · ' + plan.heldOut.join(', '),
    ...(evidence
      ? [
          'Check ' +
            evidence.operation +
            ' · exit ' +
            evidence.exit +
            (evidence.complete ? '' : ' · incomplete evidence'),
          ...evidence.observed.map((test) => test.id + ' · ' + test.result),
        ]
      : []),
    'Only these checks are covered. Other surfaces remain untested.',
    'Review /undo for covered file changes. It cannot undo a command or guarantee a full rollback.',
  ];
  return lines.map((line) => flowText(line));
}
