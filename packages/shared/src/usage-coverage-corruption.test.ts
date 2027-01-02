import { describe, expect, it } from 'vitest';
import { CorruptRunEventError, isCorruptRunEventError } from './run-history-errors.js';
import { RunEventSchema, type RunEvent } from './run-event.js';
import { UsageCoverageFold } from './usage-coverage-fold.js';

const envelope = { runId: 'damaged-run', timestamp: '2026-10-11T00:00:00.000Z' };
const basis: RunEvent = {
  ...envelope,
  sequenceNumber: 0,
  type: 'cost:coverage_started',
  basis: 'complete',
};
const pending: RunEvent = {
  ...envelope,
  sequenceNumber: 1,
  type: 'cost:usage_pending',
  nodeId: 'n',
  model: 'm',
  invocation: { producerId: 'p', ordinal: 1, dispatchId: 'd', round: 0, chainAttempt: 1 },
};
function caught(operation: () => void): { readonly thrown: boolean; readonly value: unknown } {
  try {
    operation();
    return { thrown: false, value: undefined };
  } catch (value) {
    return { thrown: true, value };
  }
}

describe('usage event ownership', () => {
  const incomplete = {
    ...pending,
    type: 'cost:usage_disposition',
    sequenceNumber: 2,
    receiptPending: true,
    disposition: { kind: 'incomplete', evidence: { kind: 'missing', reason: 'interrupted' } },
  } as const;
  const settled = {
    ...pending,
    type: 'cost:attempt_settled',
    sequenceNumber: 3,
    attemptNumber: 1,
    inputTokens: 7,
    outputTokens: 2,
    costMicrocents: 9,
    cumulativeCostMicrocents: 9,
    priced: true,
  } as const;

  it('requires the opening even for the first correlated receipt on a tracked stream', () => {
    const fold = new UsageCoverageFold();
    const receipt = RunEventSchema.parse(settled);
    expect(fold.applyDurable(basis)).toBe(true);
    expect(fold.applyDurable(receipt)).toBe(false);
    expect(fold.applyDurable(RunEventSchema.parse(incomplete))).toBe(false);
    expect(fold.applyDurable(pending)).toBe(true);
    expect(fold.applyDurable(receipt)).toBe(true);
    expect(fold.applyDurable(receipt)).toBe(false);
    expect(new UsageCoverageFold().applyDurable(receipt)).toBe(true);
  });

  it.each([{ nodeId: 'sibling' }, { runId: 'another' }])(
    'preserves pending and late usage across a crossed receipt %j',
    (other) => {
      const fold = new UsageCoverageFold();
      fold.apply(basis);
      const opening = { ...pending };
      fold.apply(opening);
      Object.assign(opening, other);
      const before = fold.snapshot();
      fold.apply(RunEventSchema.parse({ ...incomplete, ...other }));
      fold.apply(RunEventSchema.parse({ ...settled, ...other }));
      fold.apply(RunEventSchema.parse({ ...settled, type: 'cost:updated', ...other }));
      expect(fold.snapshot()).toEqual(before);
      fold.apply(RunEventSchema.parse(incomplete));
      fold.apply(RunEventSchema.parse({ ...incomplete, receiptPending: undefined, ...other }));
      fold.apply(RunEventSchema.parse({ ...settled, ...other }));
      expect(fold.snapshot().coverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 1,
      });
      expect(fold.retainedInvocations).toBe(1);
      fold.apply(RunEventSchema.parse(settled));
      fold.apply(RunEventSchema.parse(settled));
      expect(fold.snapshot().coverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 0,
      });
      expect(fold.retainedInvocations).toBe(0);
    },
  );

  it('separates session updates from a run with the same identifier', () => {
    const fold = new UsageCoverageFold();
    fold.start('complete');
    const session = { runId: undefined, sessionId: envelope.runId };
    fold.apply(RunEventSchema.parse({ ...pending, ...session }));
    const update = { ...settled, type: 'cost:updated' };
    fold.apply(RunEventSchema.parse(update));
    fold.apply(RunEventSchema.parse({ ...update, ...session, sessionId: 'different' }));
    expect(fold.snapshot().coverage.pendingInvocations).toBe(1);
    fold.apply(RunEventSchema.parse({ ...update, ...session }));
    expect(fold.snapshot().coverage.pendingInvocations).toBe(0);
  });

  it('preserves the media opening across a text receipt and a foreign terminal', () => {
    const fold = new UsageCoverageFold();
    fold.apply(basis);
    fold.apply(RunEventSchema.parse({ ...pending, mediaSubmission: true }));
    fold.apply(RunEventSchema.parse(incomplete));
    fold.apply(RunEventSchema.parse(settled));
    const terminal = {
      ...envelope,
      sequenceNumber: 4,
      type: 'node:completed',
      nodeId: pending.nodeId,
      output: {},
      tokensUsed: { input: 0, output: 0 },
      durationMs: 1,
    };
    fold.apply(RunEventSchema.parse({ ...terminal, runId: 'another' }));
    expect(fold.snapshot().coverage.pendingInvocations).toBe(1);
    fold.apply(RunEventSchema.parse(terminal));
    expect(fold.snapshot().coverage.pendingInvocations).toBe(0);
    expect(fold.retainedInvocations).toBe(0);
  });
});
describe('semantic usage history corruption', () => {
  it.each(['duplicate basis', 'repeated ordinal', 'decreased ordinal'] as const)(
    'classifies %s without partially changing coverage',
    (kind) => {
      const fold = new UsageCoverageFold();
      fold.apply(RunEventSchema.parse(basis));
      if (kind !== 'duplicate basis')
        fold.apply(
          RunEventSchema.parse({ ...pending, invocation: { ...pending.invocation, ordinal: 2 } }),
        );
      const invalid = RunEventSchema.parse(
        kind === 'duplicate basis'
          ? { ...basis, sequenceNumber: 2 }
          : {
              ...pending,
              sequenceNumber: 2,
              invocation: { ...pending.invocation, ordinal: kind === 'repeated ordinal' ? 2 : 1 },
            },
      );
      const before = fold.snapshot();
      const result = caught(() => fold.apply(invalid));
      expect(result.thrown).toBe(true);
      expect(isCorruptRunEventError(result.value)).toBe(true);
      expect(result.value).toBeInstanceOf(CorruptRunEventError);
      expect(result.value).toMatchObject({
        code: 'corrupt_run_event',
        runId: envelope.runId,
        sequenceNumber: 2,
        eventType: invalid.type,
      });
      if (isCorruptRunEventError(result.value)) expect(result.value.cause).toBeInstanceOf(Error);
      expect(fold.snapshot()).toEqual(before);
    },
  );
  it.each([new Error('programming fault'), null, undefined])(
    'preserves unrelated thrown value %#',
    (fault) => {
      const fold = new UsageCoverageFold();
      fold.apply(basis);
      fold.pending = () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- External opaque failures must retain their exact identity at this wrapping boundary.
        throw fault;
      };
      const result = caught(() => fold.apply(pending));
      expect(result.thrown).toBe(true);
      expect(result.value).toBe(fault);
      expect(isCorruptRunEventError(result.value)).toBe(false);
    },
  );
  it('keeps valid increasing invocations and qualified retirement readable', () => {
    const fold = new UsageCoverageFold();
    fold.apply(basis);
    fold.apply(pending);
    fold.apply(
      RunEventSchema.parse({
        ...envelope,
        sequenceNumber: 2,
        type: 'cost:usage_disposition',
        nodeId: 'n',
        model: 'm',
        invocation: pending.invocation,
        disposition: { kind: 'not_invoked', reason: 'admission_refused' },
      }),
    );
    fold.apply(
      RunEventSchema.parse({
        ...pending,
        sequenceNumber: 3,
        invocation: { ...pending.invocation, ordinal: 2 },
      }),
    );
    fold.apply(
      RunEventSchema.parse({
        ...envelope,
        sequenceNumber: 4,
        type: 'cost:usage_disposition',
        nodeId: 'n',
        model: 'm',
        invocation: { ...pending.invocation, ordinal: 2 },
        disposition: { kind: 'incomplete', evidence: { kind: 'missing', reason: 'not_reported' } },
      }),
    );
    expect(fold.snapshot().coverage).toEqual({
      unverified: false,
      pendingInvocations: 0,
      unknownCalls: 1,
    });
    expect(fold.retainedInvocations).toBe(0);
  });
});
