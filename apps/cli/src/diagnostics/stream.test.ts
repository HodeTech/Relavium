import { describe, it, expect } from 'vitest';
import { RunEventSchema, SessionEventSchema } from '@relavium/shared';
import { ownSessionSubscriber } from '../chat/session-presentation.js';
import { recordingSupported, verifyRecording } from './recording.test-support.js';
import { observeStream } from './stream.js';
import { observeTurn, observeMcp } from './source.js';

const timestamp = '2026-12-18T00:00:00.000Z';
const error = { code: 'validation', retryable: false, message: 'PRIVATE_ECHO\n\u001b' };
const tokensUsed = { input: 0, output: 0 };
describe.runIf(recordingSupported)('stream diagnostics', () => {
  it('records stamped originals with independent sequences and no repeated terminal', async () => {
    let shown = 0;
    const rows = await verifyRecording(
      [
        'node_retry',
        'node_failed',
        'run_failed',
        'run_timeout',
        'run_failed',
        'budget_exhausted',
        'compaction_failed',
        'turn_failed',
        'delivery_unknown',
        'write_uncertain',
      ],
      () => {
        const send = observeStream();
        const base = { timestamp, runId: 'PRIVATE_RUN', nodeId: 'PRIVATE_NODE', error };
        send?.(
          RunEventSchema.parse({
            ...base,
            sequenceNumber: 1,
            type: 'node:retrying',
            attemptNumber: 1,
            delayMs: 0,
          }),
        );
        send?.(RunEventSchema.parse({ ...base, sequenceNumber: 2, type: 'node:failed' }));
        send?.(
          RunEventSchema.parse({
            ...base,
            sequenceNumber: 3,
            type: 'run:failed',
            partialOutputs: {},
            error: { ...error, nodeId: base.nodeId },
          }),
        );
        send?.(
          RunEventSchema.parse({
            ...base,
            sequenceNumber: 4,
            type: 'run:failed',
            partialOutputs: {},
            error: { ...error, nodeId: 'PRIVATE_OTHER_NODE' },
          }),
        );
        const timeout = observeStream();
        timeout?.(
          RunEventSchema.parse({
            ...base,
            type: 'run:timeout',
            sequenceNumber: 1,
            elapsedMs: 5000,
            timeoutMs: 5000,
          }),
        );
        timeout?.(
          RunEventSchema.parse({
            ...base,
            type: 'run:failed',
            sequenceNumber: 2,
            partialOutputs: {},
            error: { ...error, code: 'run_timeout' },
          }),
        );
        observeStream()?.(
          RunEventSchema.parse({
            ...base,
            type: 'run:failed',
            sequenceNumber: 0,
            partialOutputs: { key: 'PRIVATE_RESULT' },
          }),
        );
        observeStream()?.(
          RunEventSchema.parse({
            ...base,
            type: 'run:failed',
            sequenceNumber: 9,
            error: { ...error, code: 'budget_exceeded', nodeId: base.nodeId },
            partialOutputs: {},
          }),
        );
        const session = ownSessionSubscriber(undefined, () => {
          shown++;
        });
        const common = { timestamp, sessionId: 'PRIVATE_CHAT', tokensUsed };
        session(
          SessionEventSchema.parse({
            ...common,
            type: 'session:compaction_failed',
            reason: 'manual',
            sequenceNumber: 0,
            error,
          }),
        );
        const completion = { ...common, type: 'session:turn_completed' };
        session(
          SessionEventSchema.parse({
            ...completion,
            stopReason: 'error',
            error,
            sequenceNumber: 1,
          }),
        );
        session(
          SessionEventSchema.parse({ ...completion, stopReason: 'aborted', sequenceNumber: 2 }),
        );
        session(
          SessionEventSchema.parse({
            ...completion,
            stopReason: 'aborted',
            sequenceNumber: 3,
            deliveryUncertain: true,
          }),
        );
        session(
          SessionEventSchema.parse({
            ...completion,
            stopReason: 'error',
            sequenceNumber: 4,
            toolStop: { refusal: 'declined' },
          }),
        );
        session(
          SessionEventSchema.parse({
            ...completion,
            stopReason: 'aborted',
            sequenceNumber: 5,
            toolStop: { uncertain: true },
          }),
        );
      },
    );
    expect(shown).toBe(6);
    expect(rows.map((row) => [row.stream, row.sequence])).toEqual([
      [1, 1],
      [1, 2],
      [1, 4],
      [2, 1],
      [3, 0],
      [4, 9],
      [5, 0],
      [5, 1],
      [5, 3],
      [5, 5],
    ]);
  });
  it('records truncated final replies once and keeps normal and aborted turns quiet', async () => {
    await verifyRecording(['turn_failed'], () => {
      const session = ownSessionSubscriber(undefined, () => undefined);
      for (const [sequenceNumber, stopReason] of ['stop', 'length', 'aborted'].entries()) {
        const event = SessionEventSchema.parse({
          type: 'session:turn_completed',
          timestamp,
          sessionId: 'PRIVATE_CHAT',
          tokensUsed,
          sequenceNumber,
          stopReason,
        });
        session(event);
        session(event);
      }
    });
  });
  it('ignores returned properties that would require calling untrusted getters', async () => {
    let reads = 0;
    await verifyRecording([], async () => {
      const result = {
        get isError() {
          reads++;
          throw new Error('PRIVATE_SOURCE');
        },
      };
      const client = observeMcp({ call: () => Promise.resolve(result) });
      expect(await client.call({ server: 'PRIVATE_NAME', tool: 'PRIVATE_NAME', args: {} })).toBe(
        result,
      );
    });
    expect(reads).toBe(0);
  });

  it('keeps each turn classification, retry and occurrence distinct at the file boundary', async () => {
    const providers = [
      'preparation',
      'auth',
      'rate_limit',
      'overloaded',
      'timeout',
      'transport',
      'protocol',
      'bad_request',
      'context_overflow',
      'content_filter',
      'unknown',
      'unresolved',
      'recovered',
    ] as const;
    const tools = [
      'invalid_args',
      'unknown_tool',
      'capability_unavailable',
      'tool_denied',
      'approval_error',
      'no_approval_hook',
      'effect_conflict',
      'effect_unrecorded',
      'effect_uncertain',
      'execution_failed',
      'timed_out',
      'start_failed',
      'attention',
      'network_response',
      'returned_failure',
    ] as const;
    const rows = await verifyRecording(
      [
        'provider_preparation',
        'provider_refused',
        'provider_limited',
        'provider_overloaded',
        'provider_timeout',
        'provider_transport',
        'provider_protocol',
        'provider_request',
        'provider_context',
        'provider_filter',
        'provider_failed',
        'delivery_unknown',
        'provider_recovered',
        'receipt_late',
        'tool_invalid',
        'tool_unavailable',
        'tool_unavailable',
        'access_failed',
        'approval_failed',
        'approval_missing',
        'effect_conflict',
        'effect_unrecorded',
        'effect_uncertain',
        'tool_failed',
        'command_timeout',
        'sandbox_failed',
        'command_attention',
        'network_failed',
        'tool_failed',
      ],
      () => {
        const sink = observeTurn().onTurnFailure;
        if (!sink) throw new Error('Missing turn consumer');
        const operation = Symbol('PRIVATE_OPERATION');
        for (const [index, reason] of providers.entries()) {
          sink({
            kind: 'provider',
            reason,
            operation,
            attempt: 1,
            occurrence: index + 1,
            delivery: reason === 'recovered' ? 'received' : 'unknown',
          });
        }
        sink({ kind: 'receipt', reason: 'late', delivery: 'unknown' });
        for (const reason of tools) sink({ kind: 'tool', reason, delivery: 'unknown' });
      },
    );
    expect(
      rows.slice(0, providers.length).map((r) => [r.operation, r.attempt, r.occurrence]),
    ).toEqual(providers.map((_, i) => [1, 1, i + 1]));
    expect(rows.find((r) => r.site === 'provider_recovered')?.recovery).toBe('continued');
  });

  it('counts a provisional loss and its retirement as one call within each stream', async () => {
    const rows = await verifyRecording(['usage_unknown', 'usage_unknown', 'usage_unknown'], () => {
      const send = observeStream();
      function partial(sequenceNumber: number, ordinal: number, open = false) {
        return RunEventSchema.parse({
          runId: 'PRIVATE_RUN',
          nodeId: 'PRIVATE_NODE',
          type: 'cost:usage_disposition',
          timestamp,
          model: 'PRIVATE_MODEL',
          sequenceNumber,
          invocation: {
            producerId: 'PRIVATE_PRODUCER',
            ordinal,
            dispatchId: 'PRIVATE_DISPATCH',
            round: 0,
            chainAttempt: 1,
          },
          ...(open ? { receiptPending: true } : {}),
          disposition: {
            kind: 'incomplete',
            evidence: { kind: 'partial', known: { inputTokens: 95 }, reason: 'interrupted' },
          },
        });
      }
      send?.(partial(1, 1, true));
      send?.(partial(2, 2));
      send?.(partial(3, 1));
      observeStream()?.(partial(1, 1));
    });
    expect(rows.map((row) => [row.stream, row.sequence])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
  });
});
