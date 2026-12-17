import { RunEventSchema, type UsageInvocation } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import type { InlineWorkflowInput } from './inline-workflow.js';
import { InlineUsageRunStore } from './inline-usage.js';

function usageRun(
  parent: Pick<InlineWorkflowInput, 'onCost' | 'onUsagePending' | 'onUsageDisposition'> = {},
) {
  const store = new InlineUsageRunStore(parent);
  let sequenceNumber = 0;
  const append = (payload: Record<string, unknown>) => {
    const event = RunEventSchema.parse({
      runId: 'inline',
      timestamp: '2026-12-16T00:00:00.000Z',
      sequenceNumber: sequenceNumber++,
      ...('invocation' in payload ? { nodeId: 'summarize', model: 'fixture' } : {}),
      ...payload,
    });
    return event.type === 'cost:updated' ? store.recordUsage(event) : store.persistEvent(event);
  };
  const settle = (invocation: UsageInvocation, inputTokens: number, priced = true) =>
    append({
      type: 'cost:attempt_settled',
      invocation,
      attemptNumber: invocation.chainAttempt,
      inputTokens,
      outputTokens: 5,
      cacheReadTokens: 3,
      cacheWriteTokens: 0,
      costMicrocents: priced ? 10 : 0,
      cumulativeCostMicrocents: 20,
      priced,
    });
  return { store, append, settle };
}

const first = { producerId: 'run', ordinal: 1, dispatchId: 'node', round: 0, chainAttempt: 1 };

it('keeps partial token evidence until a retired attempt settles after its fallback', async () => {
  const onCost = vi.fn();
  const { store, append, settle } = usageRun({ onCost });
  const fallback = { ...first, ordinal: 2, chainAttempt: 2 };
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
  await append({ type: 'run:cancelled', cumulativeCostMicrocents: 10 });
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

it('refuses provider-managed work when the parent cannot register pending usage', async () => {
  const { store, append } = usageRun();
  await expect(
    append({ type: 'cost:usage_pending', invocation: first, providerManaged: true }),
  ).rejects.toThrow('Durable usage');
  expect(store.summary().failure).toBeInstanceOf(Error);
  expect(store.summary().costComplete).toBe(false);
});

it.each(['pending', 'disposition'] as const)(
  'retains a parent %s failure and rejects the append',
  async (step) => {
    const failure = new Error('private ledger failure');
    const reject = () => Promise.reject(failure);
    const { store, append } = usageRun(
      step === 'pending' ? { onUsagePending: reject } : { onUsageDisposition: reject },
    );
    await append({ type: 'cost:coverage_started', basis: 'complete' });
    const pending = append({ type: 'cost:usage_pending', invocation: first });
    if (step === 'pending') await expect(pending).rejects.toBe(failure);
    else {
      await pending;
      await expect(
        append({
          type: 'cost:usage_disposition',
          invocation: first,
          disposition: {
            kind: 'incomplete',
            evidence: { kind: 'missing', reason: 'not_reported' },
          },
        }),
      ).rejects.toBe(failure);
    }
    expect(store.summary().failure).toBe(failure);
    expect(store.summary().costComplete).toBe(false);
  },
);

it('retains a coverage fold failure as an accounting fault', async () => {
  const { store, append } = usageRun();
  const start = { type: 'cost:coverage_started', basis: 'complete' };
  await append(start);
  await expect(append(start)).rejects.toThrow();
  expect(store.summary().failure).toBeInstanceOf(Error);
  expect(store.summary().costComplete).toBe(false);
});

it('distinguishes complete tokens from an unpriced attempt', async () => {
  const { store, append, settle } = usageRun();
  await append({ type: 'cost:coverage_started', basis: 'complete' });
  await append({ type: 'cost:usage_pending', invocation: first });
  await settle(first, 12, false);
  expect(store.summary()).toMatchObject({
    tokens: { input: 12, output: 5 },
    usageComplete: true,
    costComplete: false,
  });
});

it('does not report a verified cost when a closing total includes charges outside the attempt ledger', async () => {
  const { store, append, settle } = usageRun();
  await append({ type: 'cost:coverage_started', basis: 'complete' });
  await append({ type: 'cost:usage_pending', invocation: first });
  await settle(first, 12);
  await append({
    type: 'run:completed',
    outputs: {},
    totalTokensUsed: { input: 12, output: 5 },
    totalCostMicrocents: 20,
    durationMs: 5,
  });
  expect(store.summary()).toMatchObject({
    costMicrocents: 10,
    usageComplete: true,
    costComplete: false,
  });
});

const mediaCost = {
  type: 'cost:updated',
  nodeId: 'summarize',
  model: 'fixture',
  inputTokens: 0,
  outputTokens: 0,
  costMicrocents: 7,
  cumulativeCostMicrocents: 7,
};

it.each([{}, { invocation: first }])(
  'waits for the durable text receipt with live metadata %j',
  async (metadata) => {
    const onCost = vi.fn();
    const { store, append, settle } = usageRun({ onCost });
    await append({ type: 'cost:coverage_started', basis: 'complete' });
    await append({ type: 'cost:usage_pending', invocation: first });
    await append({
      ...mediaCost,
      ...metadata,
      attemptNumber: 1,
      inputTokens: 12,
      outputTokens: 5,
      costMicrocents: 10,
      cumulativeCostMicrocents: 10,
    });
    expect(onCost).not.toHaveBeenCalled();
    expect(store.summary().usageComplete).toBe(false);
    await settle(first, 12);
    expect(onCost).toHaveBeenCalledOnce();
    expect(store.summary()).toMatchObject({
      costMicrocents: 10,
      costComplete: true,
      tokens: { input: 12, output: 5 },
    });
  },
);

it.each([true, false])(
  'attributes the media delta even if the live reader trails the terminal (priced %s)',
  async (priced) => {
    const onCost = vi.fn();
    const { store, append, settle } = usageRun({ onCost });
    await append({ type: 'cost:coverage_started', basis: 'complete' });
    await append({ type: 'cost:usage_pending', invocation: first });
    await settle(first, 12);
    const invocation = { ...first, ordinal: 2, dispatchId: 'image' };
    await append({ type: 'cost:usage_pending', invocation, mediaSubmission: true });
    await append({
      type: 'node:completed',
      nodeId: 'summarize',
      output: {},
      tokensUsed: { input: 0, output: 0, model: 'fixture' },
      durationMs: 1,
    });
    await append({
      type: 'run:completed',
      outputs: {},
      totalTokensUsed: { input: 12, output: 5 },
      totalCostMicrocents: 17,
      durationMs: 5,
    });
    expect(store.summary().costComplete).toBe(false);
    await append({
      ...mediaCost,
      cumulativeCostMicrocents: 17,
      ...(priced ? {} : { priced: false }),
    });
    expect(onCost).toHaveBeenCalledTimes(2);
    expect(onCost).toHaveBeenLastCalledWith(
      expect.objectContaining({
        invocation,
        nodeId: 'summarize',
        model: 'fixture',
        costMicrocents: 7,
        priced,
      }),
    );
    expect(store.summary()).toMatchObject({
      costMicrocents: 17,
      costComplete: priced,
      tokens: { input: 12, output: 5 },
    });
  },
);

it.each(['run:failed', 'run:cancelled', 'node:failed'])(
  'keeps an abandoned media estimate unverified at %s',
  async (terminal) => {
    const onCost = vi.fn();
    const { store, append } = usageRun({ onCost });
    await append({ type: 'cost:coverage_started', basis: 'complete' });
    await append({ type: 'cost:usage_pending', invocation: first, mediaSubmission: true });
    await append({
      type: 'media_job:submitted',
      nodeId: 'summarize',
      model: 'fixture',
      provider: 'openai',
      jobId: 'job-1',
      modality: 'video',
      units: 1,
      startedAt: '2026-12-16T00:00:00.000Z',
      deadlineAt: '2026-12-16T00:30:00.000Z',
      acceptedCostMicrocents: 7,
    });
    expect(store.summary()).toMatchObject({ costComplete: false, costMicrocents: 0 });
    expect(onCost).not.toHaveBeenCalled();
    await append(mediaCost);
    if (terminal === 'node:failed')
      await append({
        type: terminal,
        nodeId: 'summarize',
        error: { code: 'provider_unavailable', message: 'media deadline', retryable: true },
        cumulativeCostMicrocents: 7,
      });
    const type = terminal === 'node:failed' ? 'run:failed' : terminal;
    await append({
      type,
      cumulativeCostMicrocents: 7,
      ...(type === 'run:failed'
        ? { error: { code: 'internal', message: 'boom', retryable: false }, partialOutputs: {} }
        : {}),
    });
    expect(onCost).toHaveBeenCalledOnce();
    expect(store.summary()).toMatchObject({ costMicrocents: 7, costComplete: false });
  },
);

it.each([
  mediaCost,
  { ...mediaCost, priced: false, costMicrocents: 0, cumulativeCostMicrocents: 0 },
])(
  'keeps an unidentified charge of $costMicrocents unverified without inventing a receipt',
  async (event) => {
    const onCost = vi.fn();
    const { store, append } = usageRun({ onCost });
    await append({ type: 'cost:coverage_started', basis: 'complete' });
    await append(event);
    await append({ type: 'run:cancelled' });
    expect(onCost).not.toHaveBeenCalled();
    expect(store.summary()).toMatchObject({ costMicrocents: 0, costComplete: false });
  },
);
