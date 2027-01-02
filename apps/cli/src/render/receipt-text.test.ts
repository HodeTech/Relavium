import { RunEventSchema, type RunEvent } from '@relavium/shared';
import { describe, expect, it } from 'vitest';
import { diagnosticUsage } from '../providers/model-diagnostic.js';
import { createUsageAccumulator } from '../history/usage-coverage.js';
import { captureIo } from '../test-support.js';
import { RunReceiptText, settledText, tokenComponents } from './receipt-text.js';
import { createPlainRenderer } from './renderer.js';
import { createRunStore } from './tui/run-store.js';

const invocation = {
  producerId: 'fixture',
  ordinal: 1,
  dispatchId: 'turn',
  round: 0,
  chainAttempt: 1,
};
const coverage = { unverified: false, unknownCalls: 0, pendingInvocations: 0 };
const envelope = {
  runId: 'id-1',
  nodeId: 'chat',
  model: 'test',
  sequenceNumber: 1,
  timestamp: '2026-12-10T00:00:00.000Z',
  invocation,
};
const started: RunEvent = {
  runId: envelope.runId,
  type: 'cost:coverage_started',
  timestamp: envelope.timestamp,
  sequenceNumber: 0,
  basis: 'complete',
};
const opening = { ...envelope, type: 'cost:usage_pending' } as const;
const secondOpening = { ...opening, invocation: { ...invocation, ordinal: 2 } };
const settled = {
  ...envelope,
  type: 'cost:attempt_settled',
  attemptNumber: 1,
  priced: true,
  inputTokens: 100,
  outputTokens: 40,
  cacheReadTokens: 20,
  cacheWriteTokens: 5,
  costMicrocents: 1,
  cumulativeCostMicrocents: 1,
} as const;
const partial: RunEvent = RunEventSchema.parse({
  ...envelope,
  type: 'cost:usage_disposition',
  receiptPending: true,
  disposition: {
    kind: 'incomplete',
    evidence: {
      kind: 'partial',
      known: { inputTokens: 95, cacheReadTokens: 20 },
      reason: 'interrupted',
    },
  },
});
describe('run and diagnostic receipts', () => {
  it('counts a late acknowledgement once across a sibling, an observation and a duplicate', () => {
    const text = new RunReceiptText();
    const view = createRunStore(false);
    const history = createUsageAccumulator();
    const deliver = (event: RunEvent) => {
      text.apply(event);
      history.apply(event);
      view.apply(event);
      view.flush();
    };
    deliver(started);
    deliver({ ...envelope, type: 'cost:usage_pending' });
    deliver({ ...partial, sequenceNumber: 2 });
    const unpriced = { ...settled, priced: false, costMicrocents: 0, cumulativeCostMicrocents: 0 };
    deliver({ ...unpriced, sequenceNumber: 3, nodeId: 'other' });
    expect(history.unpricedCalls()).toBe(0);
    expect(history.coverage().unknownCalls).toBe(1);
    expect(text.snapshot().partial.tokens).toBe(115);
    expect(text.snapshot().settled.calls).toBe(0);
    expect(view.getSnapshot().state.receipts?.settled.calls).toBe(0);
    const update = RunEventSchema.parse({ ...unpriced, sequenceNumber: 4, type: 'cost:updated' });
    text.apply(update);
    view.apply(update);
    view.flush();
    expect(view.getSnapshot().state.usageCoverage).toEqual(history.coverage());
    expect(text.snapshot().settled.calls).toBe(0);
    deliver({ ...unpriced, sequenceNumber: 5 });
    deliver({ ...unpriced, sequenceNumber: 6 });
    expect(history.coverage()).toEqual(coverage);
    expect(view.getSnapshot().state.usageCoverage).toEqual(coverage);
    expect(history.unpricedCalls()).toBe(1);
    expect(text.snapshot()).toMatchObject({
      settled: { calls: 1, tokens: 165 },
      partial: { calls: 0, tokens: 0 },
      unpriced: 1,
    });
    expect(view.getSnapshot().state.receipts).toEqual(text.snapshot());
  });

  it('keeps legacy rows while rejecting a media opening as text evidence', () => {
    const receipts = new RunReceiptText();
    receipts.apply(started);
    receipts.apply({ ...envelope, type: 'cost:usage_pending', mediaSubmission: true });
    receipts.apply({ ...settled, sequenceNumber: 2 });
    receipts.apply({ ...settled, sequenceNumber: 3, invocation: undefined });
    expect(receipts.snapshot()).toMatchObject({ media: true, settled: { tokens: 165, calls: 1 } });
  });

  it('keeps partial work once and replaces only the matching receipt, including late cache meters', () => {
    const receipts = new RunReceiptText();
    receipts.apply(started);
    receipts.apply(opening);
    receipts.apply(partial);
    receipts.apply(secondOpening);
    receipts.apply({
      ...settled,
      invocation: { ...invocation, ordinal: 2 },
      priced: false,
      costMicrocents: 0,
    });
    expect(receipts.summary({ ...coverage, unknownCalls: 1 }, 0, 1)).toBe(
      '280 known tokens · incomplete · usage unknown for 1 call · price unknown for 1 call',
    );
    receipts.apply(settled);
    expect(receipts.summary(coverage, 1, 1)).toBe(
      '330 tokens · Est. $0.00000001 recorded · 1 of 2 calls fully priced · price unknown for 1',
    );
    expect(settledText(settled)).toContain('20 cache read · 5 cache write · Est. $0.00000001');
    const mixed = new RunReceiptText();
    mixed.apply(started);
    mixed.apply(opening);
    mixed.apply(secondOpening);
    const floor = { ...settled, priced: false, costMicrocents: 42, cumulativeCostMicrocents: 42 };
    mixed.apply(floor);
    expect(settledText(floor)).toContain('Est. $0.00000042 recorded · price unknown');
    expect(mixed.summary(coverage, 42, 1)).toBe(
      '165 tokens · Est. $0.00000042 recorded · price unknown for 1 call',
    );
    mixed.apply({
      ...settled,
      invocation: { ...invocation, ordinal: 2 },
      cumulativeCostMicrocents: 43,
    });
    expect(mixed.summary(coverage, 43, 1)).toBe(
      '330 tokens · Est. $0.00000043 recorded · 1 of 2 calls fully priced · price unknown for 1',
    );
  });
  it('does not turn an empty legacy read into proof or invent components and shares', () => {
    const receipts = new RunReceiptText();
    expect(receipts.summary(undefined, 0, 0)).toBe('Usage unavailable · usage unverified');
    expect(tokenComponents({ outputTokens: 0 })).toBe('0 out');
    expect(
      diagnosticUsage({
        kind: 'partial',
        known: { outputTokens: 0, cacheReadTokens: 1400 },
        reason: 'missing_fields',
      }),
    ).toBe('0 out · 1,400 cache read · partial');
    receipts.apply({ ...settled, inputTokens: Number.MAX_SAFE_INTEGER });
    expect(receipts.summary(coverage, 1, 0)).toContain('Token total out of range');
  });
  it('shows unpriced usage in the final summary and preserves plain failure output', () => {
    const { io, out, err } = captureIo();
    const renderer = createPlainRenderer(io);
    const view = createRunStore(false);
    const events: RunEvent[] = [
      started,
      opening,
      {
        ...settled,
        sequenceNumber: 2,
        priced: false,
        costMicrocents: 0,
        cumulativeCostMicrocents: 0,
      },
      RunEventSchema.parse({
        ...envelope,
        sequenceNumber: 3,
        type: 'run:failed',
        usageCoverage: coverage,
        cumulativeCostMicrocents: 0,
        cumulativeUnpricedCalls: 1,
        error: { code: 'internal', retryable: false, message: 'private' },
        partialOutputs: {},
      }),
    ];
    for (const event of events) {
      renderer.onEvent(event);
      view.apply(event);
    }
    expect(view.summaryText()).toContain('165 tokens | price unknown for 1 call');
    expect(view.summaryText()).not.toContain('$');
    expect(out()).toBe('done: run failed (internal)\n');
    expect(err()).toBe('');
  });
});

it('keeps inherited costs separate from token receipts delivered on resume', () => {
  const receipts = new RunReceiptText();
  receipts.apply(settled);
  receipts.apply({
    ...settled,
    priced: false,
    costMicrocents: 0,
    invocation: { ...invocation, ordinal: 2 },
  });
  expect(receipts.summary(coverage, 1234, 1)).toBe(
    '330 known tokens · incomplete · Est. $0.00001234 recorded · price unknown for 1 call',
  );
});

it('only rules out calls with a complete basis and no dispatched or refused request', () => {
  const receipts = new RunReceiptText();
  receipts.apply(started);
  expect(receipts.summary(coverage, 0, 0)).toBe('No model calls');
  receipts.apply(settled);
  expect(receipts.snapshot().settled.calls).toBe(0);
  receipts.apply(opening);
  receipts.apply({
    ...envelope,
    type: 'cost:usage_disposition',
    disposition: { kind: 'official_refusal', reason: 'pre_content_refusal' },
  });
  expect(receipts.summary(coverage, 0, 0)).toBe('Usage unavailable');
});

it('excludes a failed append and does not count a transient observation as a receipt', () => {
  const receipts = new RunReceiptText();
  receipts.apply(started);
  receipts.apply(opening);
  const pending = { ...coverage, pendingInvocations: 1 };
  receipts.apply({ ...settled, usageCoverage: pending });
  expect(receipts.summary(pending, 1, 0)).toBe(
    'Usage unavailable · Est. $0.00000001 recorded · 1 usage pending',
  );
  receipts.apply(settled);
  expect(receipts.summary(coverage, 1, 0)).toBe('165 tokens · Est. $0.00000001');
});
