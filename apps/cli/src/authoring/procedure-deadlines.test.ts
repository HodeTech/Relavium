import { procedureDraft, suppliedExamples } from '@relavium/authoring';
import {
  parseWorkflow,
  WorkflowEngine,
  createInMemoryHost,
  createExpressionSandbox,
  createStandardNodeExecutor,
} from '@relavium/core';
import type { RunEvent } from '@relavium/shared';
import { expect, it } from 'vitest';
import { approvalDecision, rejectionDecision } from '../gate/decision.js';

const slug = 'two-decisions';
const base = parseWorkflow(procedureDraft(suppliedExamples('joint-approval', slug), slug));
it.each(
  ['a', 'b'].flatMap((node) => ['human', 'reject', 'approve'].map((winner) => ({ node, winner }))),
)(
  'keeps the decision source for $node when $winner wins the deadline',
  async ({ node, winner }) => {
    const workflow = parseWorkflow(
      JSON.stringify({
        ...base,
        workflow: {
          ...base.workflow,
          nodes: base.workflow.nodes.map((n) =>
            n.id === node
              ? {
                  ...n,
                  timeout_ms: 1000,
                  timeout_action: winner === 'approve' ? 'approve' : 'reject',
                }
              : n,
          ),
        },
      }),
    );
    const sandbox = await createExpressionSandbox();
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({ host, executor: createStandardNodeExecutor({ sandbox }) });
    const handle = engine.start({ workflow });
    const events: RunEvent[] = [];
    let due: string | undefined;
    for await (const event of handle.events) {
      events.push(event);
      if (event.type !== 'run:paused' || due) continue;
      const pauses = events.filter((e) => e.type === 'human_gate:paused');
      const target = pauses.find((e) => e.nodeId === node);
      const other = pauses.find((e) => e.nodeId !== node);
      if (!target || !other) throw Error('Incomplete two-gate pause');
      expect(target.timeoutMs).toBe(1000);
      expect(other.timeoutMs).toBeUndefined();
      due = target.gateId;
      await engine.resume(handle.runId, other.gateId, approvalDecision());
      // Take one claim and deliver its competitor before the first
      // continuation can finish the effect check or commit the outcome.
      expect(host.armedCount()).toBe(1);
      if (winner === 'human') {
        const writing = engine.resume(handle.runId, due, rejectionDecision());
        expect(host.armedCount()).toBe(1);
        host.fireTimers();
        await writing;
      } else {
        host.fireTimers();
        await engine.resume(
          handle.runId,
          due,
          winner === 'approve' ? rejectionDecision() : approvalDecision(),
        );
      }
      expect(host.armedCount()).toBe(0);
    }
    expect((await handle.depart()).kind).toBe('closed');
    const answers = events.filter((e) => e.type === 'human_gate:resumed');
    expect(answers.filter((e) => e.nodeId !== node)).toMatchObject([
      { decision: 'approved', decidedBy: 'cli' },
    ]);
    const selected = answers.filter((e) => e.nodeId === node);
    expect(events.filter((e) => e.type === 'node:started' && e.nodeId === 'allowed')).toHaveLength(
      winner === 'approve' ? 1 : 0,
    );
    if (winner === 'reject') {
      expect(selected).toEqual([]);
      expect(events.filter((e) => e.type === 'node:failed')).toMatchObject([
        { nodeId: node, error: { code: 'run_timeout' } },
      ]);
      expect(events.at(-1)).toMatchObject({
        type: 'run:failed',
        error: { code: 'run_timeout', nodeId: node },
      });
    } else {
      expect(selected).toMatchObject([
        winner === 'human' ? rejectionDecision() : { decision: 'approved', decidedBy: 'timeout' },
      ]);
      expect(events.at(-1)).toMatchObject({
        type: 'run:completed',
        outputs: { answer: { value: winner === 'human' ? 'NO' : 'YES' } },
      });
    }
  },
);
