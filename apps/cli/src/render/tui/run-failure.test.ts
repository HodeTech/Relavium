import { it, expect } from 'vitest';
import type { WorkflowAttemptEvidence } from '@relavium/shared';
import { initialRunViewState } from './run-view-model.js';
import { runFailureRows } from './run-failure.js';

function advice(evidence: WorkflowAttemptEvidence) {
  const rows = runFailureRows(
    {
      ...initialRunViewState(),
      nodes: {
        reader: {
          nodeId: 'reader',
          attempt: 1,
          status: 'failed',
          errorCode: 'validation',
          failure: { retryable: false, evidence, lastTool: undefined },
        },
      },
      summary: { outcome: 'failed', failedNodeId: 'reader', errorCode: 'validation' },
    },
    true,
  );
  expect(rows.every((line) => line.length <= 80)).toBe(true);
  return rows.at(-1);
}
it.each([
  ['missing', 'stop', 'No usable answer'],
  ['whitespace', 'stop', 'No usable answer'],
  ['reasoning-only', 'length', 'Review the output limit'],
  ['refused', 'content_filter', 'Answer refused'],
  ['malformed', 'stop', 'required output format'],
] as const)(
  'explains %s before attributing a received answer to a route fault',
  (delivery, stopReason, message) => {
    const receipt = {
      stage: 'validation',
      send: 'received',
      deploymentIndex: 1,
      delivery,
      stopReason,
    } as const;
    expect(advice(receipt)).toContain(message);
    expect(
      advice({
        ...receipt,
        usageCoverage: { unknownCalls: 1, pendingInvocations: 0, unverified: false },
      }),
    ).toContain('billing');
  },
);
it('distinguishes an unconfirmed finish from malformed output', () => {
  expect(advice({ stage: 'validation', send: 'received', delivery: 'visible' })).toContain(
    'Finish unconfirmed',
  );
});
it('keeps connection advice for admission failures', () => {
  expect(advice({ stage: 'admission', send: 'not-invoked', deploymentIndex: 2 })).toContain(
    'fallback 2',
  );
});

it.each([
  ['missing', 'Required read missing'],
  ['snapshot', 'supplied snapshot'],
  ['request', 'exact target'],
  ['result', 'incomplete result'],
] as const)('explains %s read evidence after checking usage', (readGap, message) => {
  const receipt = {
    stage: 'validation',
    send: 'received',
    stopReason: 'stop',
    delivery: 'visible',
    readGap,
  } as const;
  expect(advice(receipt)).toContain(message);
  expect(
    advice({
      ...receipt,
      usageCoverage: { unknownCalls: 1, pendingInvocations: 0, unverified: false },
    }),
  ).toContain('billing');
});
