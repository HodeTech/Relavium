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
`);
describe('inline receipts after a run stop', () => {
  it('uses the admitted graph for implicit data references, fan-out and condition targets', () => {
    const graph = parseWorkflow(`schema_version: '1.0'
workflow:
  id: implicit
  agents:
    - { id: writer, provider: anthropic, model: fixture, system_prompt: 'Write.' }
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: writer }
    - { id: b, type: agent, agent_ref: writer, prompt_template: '{{run.outputs["a"]}} {{run.outputs["start"]}}' }
    - { id: split, type: parallel, parallel_of: [route] }
    - { id: route, type: condition, expression: 'true', branches: [{ when: true, target_node: yes }], default: other }
    - { id: yes, type: output }
    - { id: other, type: output }
  edges: []`);
    const receipts = new InlineReceipts();
    receipts.observe(
      RunEventSchema.parse({
        runId: 'inline',
        timestamp: '2026-12-18T00:00:00.000Z',
        sequenceNumber: 1,
        type: 'node:completed',
        nodeId: 'start',
        output: {},
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
      }),
    );
    receipts.observe(
      RunEventSchema.parse({
        runId: 'inline',
        timestamp: '2026-12-18T00:00:00.000Z',
        sequenceNumber: 2,
        type: 'node:failed',
        nodeId: 'a',
        error: { code: 'validation', message: 'failure', retryable: false },
      }),
    );
    const rows = receipts.finish(graph, 'run-failure', 'a');
    expect(rows.find((row) => row.nodeId === 'b')?.waitingFor).toEqual(['a']);
    expect(rows.find((row) => row.nodeId === 'route')?.waitingFor).toEqual(['split']);
    for (const id of ['yes', 'other'])
      expect(rows.find((row) => row.nodeId === id)?.waitingFor).toEqual(['route']);
  });

  it('excludes graph skips and caps the waiting list in plan order', () => {
    const ids = Array.from({ length: 10 }, (_, index) => 'task-' + String(index));
    const graph = parseWorkflow(`schema_version: '1.0'
workflow:
  id: waiting
  nodes:
${ids.map((id) => '    - { id: ' + id + ', type: input }').join('\n')}
    - { id: out, type: output }
  edges:
${ids.map((id) => '    - { from: ' + id + ', to: out }').join('\n')}`);
    const receipts = new InlineReceipts();
    receipts.observe(
      RunEventSchema.parse({
        runId: 'inline',
        timestamp: '2026-12-18T00:00:00.000Z',
        sequenceNumber: 1,
        type: 'node:skipped',
        nodeId: 'task-0',
        reason: 'branch_not_taken',
      }),
    );
    const last = receipts.finish(graph, 'operator').at(-1);
    expect(InlineWorkflowNodeSchema.parse(last)).toMatchObject({
      nodeId: 'out',
      status: 'not-started',
      waitingFor: ids.slice(1, 9),
      moreDependencies: 1,
    });
  });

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

it.each([
  [0, 'the primary model'],
  [1, 'fallback 1'],
] as const)('points to rejected deployment %i', (deploymentIndex, target) => {
  const envelope = { runId: 'fixture', timestamp: '2026-12-18T00:00:00.000Z' };
  const error = { code: 'provider_auth', message: 'private', retryable: false };
  const receipts = new InlineReceipts();
  receipts.observe(
    RunEventSchema.parse({
      ...envelope,
      sequenceNumber: 1,
      type: 'node:failed',
      nodeId: 'a',
      error,
      evidence: {
        stage: 'admission',
        send: 'not-invoked',
        deploymentIndex,
      },
    }),
  );
  const failed = RunEventSchema.parse({
    ...envelope,
    sequenceNumber: 2,
    type: 'run:failed',
    error: { ...error, nodeId: 'a' },
    partialOutputs: {},
  });
  if (failed.type !== 'run:failed') throw new Error('expected failure');
  expect(
    inlineFailure(failed, receipts.finish(spec, 'run-failure', failed.error.nodeId)),
  ).toContain('saved deployment for ' + target);
});
