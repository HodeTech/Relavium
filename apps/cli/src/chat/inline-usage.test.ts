import { RunEventSchema, type UsageInvocation } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { InlineUsageRunStore } from './inline-usage.js';

it('keeps partial token evidence until a retired attempt settles after its fallback', async () => {
  const onCost = vi.fn();
  const store = new InlineUsageRunStore({ onCost });
  let sequenceNumber = 0;
  const append = (payload: Record<string, unknown>) =>
    store.persistEvent(
      RunEventSchema.parse({
        runId: 'inline',
        timestamp: '2026-12-16T00:00:00.000Z',
        sequenceNumber: sequenceNumber++,
        ...('invocation' in payload ? { nodeId: 'summarize', model: 'fixture' } : {}),
        ...payload,
      }),
    );
  const first = { producerId: 'run', ordinal: 1, dispatchId: 'node', round: 0, chainAttempt: 1 };
  const fallback = { ...first, ordinal: 2, chainAttempt: 2 };
  const settle = (invocation: UsageInvocation, inputTokens: number) =>
    append({
      type: 'cost:attempt_settled',
      invocation,
      attemptNumber: invocation.chainAttempt,
      inputTokens,
      outputTokens: 5,
      cacheReadTokens: 3,
      cacheWriteTokens: 0,
      costMicrocents: 10,
      cumulativeCostMicrocents: 20,
      priced: true,
    });
  await append({ type: 'cost:coverage_started', basis: 'complete' });
  await append({ type: 'cost:usage_pending', invocation: first });
  await append({
    type: 'cost:usage_disposition',
    invocation: first,
    receiptPending: true,
    disposition: {
      kind: 'incomplete',
      evidence: { kind: 'partial', reason: 'missing_fields', known: { inputTokens: 37 } },
    },
  });
  expect(store.summary()).toMatchObject({
    usageComplete: false,
    costComplete: false,
    tokens: { input: 37, output: 0 },
  });
  await append({ type: 'cost:usage_pending', invocation: fallback });
  await settle(fallback, 9);
  await append({ type: 'run:cancelled' });
  expect(store.summary()).toMatchObject({
    usageComplete: false,
    costMicrocents: 10,
    tokens: { input: 46, output: 5 },
  });
  await settle(first, 37);
  expect(store.summary()).toMatchObject({
    usageComplete: true,
    costComplete: true,
    costMicrocents: 20,
    tokens: { input: 46, output: 10 },
  });
  expect(onCost).toHaveBeenCalledTimes(2);
  expect(onCost).toHaveBeenNthCalledWith(1, expect.objectContaining({ invocation: fallback }));
  expect(onCost).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ invocation: first, cacheReadTokens: 3, cacheWriteTokens: 0 }),
  );
});
