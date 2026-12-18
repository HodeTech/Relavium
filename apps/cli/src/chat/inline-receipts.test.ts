import { describe, expect, it } from 'vitest';
import { parseWorkflow } from '@relavium/core';
import { InlineWorkflowNodeSchema, RunEventSchema } from '@relavium/shared';
import { InlineReceipts, inlineFailure } from './inline-receipts.js';

const spec = parseWorkflow(`schema_version: '1.0'
workflow:
  id: join-review
  nodes:
    - { id: start, type: input }
    - { id: a, type: input }
    - { id: b, type: input }
    - { id: c, type: input }
    - { id: d, type: input }
    - { id: join, type: output }
    - { id: waiting, type: output }
  edges:
    - { from: a, to: join }
    - { from: b, to: join }
    - { from: c, to: join }
    - { from: d, to: join }
    - { from: start, to: waiting }
`).workflow;
describe('inline receipts after a run stop', () => {
  it.each([true, false])('uses the run initiator when the sibling settles first is %s', (first) => {
    const receipts = new InlineReceipts();
    const envelope = { runId: 'fixture', timestamp: '2026-12-18T00:00:00.000Z', sequenceNumber: 0 };
    const event = (row: object) =>
      RunEventSchema.parse({ ...envelope, ...row, sequenceNumber: ++envelope.sequenceNumber });
    const failure = (nodeId: string, code: string) =>
      event({
        type: 'node:failed',
        nodeId,
        error: { code, message: 'private failure', retryable: false },
        attemptNumber: 2,
      });
    const root = failure('a', 'turn_limit'),
      other = failure('b', 'provider_auth');
    for (const row of first ? [other, root] : [root, other]) receipts.observe(row);
    receipts.observe(failure('c', 'cancelled'));
    receipts.observe(
      event({
        type: 'node:completed',
        nodeId: 'd',
        output: 'private result',
        tokensUsed: { input: 15, output: 7 },
        durationMs: 1,
      }),
    );
    receipts.observe(event({ type: 'node:started', nodeId: 'start', nodeType: 'input' }));
    const failed = event({
      type: 'run:failed',
      error: { nodeId: 'a', code: 'turn_limit', message: 'private failure', retryable: false },
      partialOutputs: { d: 'private result' },
    });
    if (failed.type !== 'run:failed') throw new Error('expected failure');
    const rows = receipts
      .finish(spec, 'run-failure', failed.error.nodeId)
      .map((row) => InlineWorkflowNodeSchema.parse(row));
    expect(rows[0]).toMatchObject({ nodeId: 'a', failure: 'initiating', attemptNumber: 2 });
    expect(rows.find((x) => x.nodeId === 'b')).toMatchObject({ failure: 'independent' });
    expect(rows.find((x) => x.nodeId === 'c')).toMatchObject({
      status: 'cancelled',
      stoppedBy: 'run-failure',
    });
    expect(rows.find((x) => x.nodeId === 'd')).toMatchObject({ status: 'completed' });
    expect(rows.find((x) => x.nodeId === 'join')).toMatchObject({
      status: 'not-started',
      waitingFor: ['a', 'b', 'c'],
    });
    expect(rows.find((x) => x.nodeId === 'start')).toMatchObject({ status: 'unsettled' });
    expect(rows.find((x) => x.nodeId === 'waiting')).toMatchObject({
      status: 'not-started',
      waitingFor: ['start'],
    });
    expect(inlineFailure(failed, rows)).toContain('Task a (attempt 2)');
    expect(JSON.stringify(rows) + inlineFailure(failed, rows)).not.toContain('private');
  });
});
