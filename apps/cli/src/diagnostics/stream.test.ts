import { expect } from 'vitest';
import { RunEventSchema, SessionEventSchema } from '@relavium/shared';
import { ownSessionSubscriber } from '../chat/session-presentation.js';
import { recordingCase, verifyRecording } from './recording.test-support.js';
import { observeStream } from './stream.js';
import { observeMcp } from './source.js';

const timestamp = '2026-12-18T00:00:00.000Z';
const error = { code: 'validation', retryable: false, message: 'PRIVATE_ECHO\n\u001b' };
const tokensUsed = { input: 0, output: 0 };
recordingCase(
  'records stamped originals with independent sequences and no repeated terminal',
  async () => {
    let shown = 0;
    const rows = await verifyRecording(
      [
        'node_retry',
        'node_failed',
        'run_timeout',
        'run_failed',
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
      [2, 1],
      [3, 0],
      [4, 0],
      [4, 1],
      [4, 3],
      [4, 5],
    ]);
  },
);
recordingCase(
  'ignores returned properties that would require calling untrusted getters',
  async () => {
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
  },
);
