import type { CompletedSessionTurn, SessionMessage } from '@relavium/shared';
import { describe, expect, it } from 'vitest';
import { firstAmbiguousOrigin } from './session-origin.js';

const row = (
  sequenceNumber: number,
  role: SessionMessage['role'],
  content: SessionMessage['content'],
): SessionMessage => ({
  id: String(sequenceNumber),
  sessionId: 'history',
  role,
  sequenceNumber,
  content,
  timestamp: '2026-12-01T00:00:00.000Z',
});
const question = row(10, 'user', [{ type: 'text', text: 'Check the report' }]);
const answer = row(19, 'assistant', [{ type: 'text', text: 'Done' }]);
const interruption = { reason: 'aborted' } as const;
const stop = { ...row(19, 'system', []), interruption };
const call = (id: string, name = 'delegation_status') =>
  row(11, 'assistant', [{ type: 'tool_call', id, name, argsBytes: 2 }]);
const result = (toolCallId: string, resultBytes: number, outcome: 'ok' | 'denied' = 'ok') =>
  row(12, 'tool', [{ type: 'tool_result', toolCallId, resultBytes, outcome }]);

function turn(inner: SessionMessage[], terminal = answer, user = question): CompletedSessionTurn {
  return {
    user,
    terminal,
    messages: [user, ...inner, terminal],
    legacyUserPrefix: [],
    ...(terminal.interruption ? { interruption: terminal.interruption } : {}),
  };
}
const boundary = (exchange: CompletedSessionTurn) =>
  firstAmbiguousOrigin(exchange.messages, [exchange]);

describe('the resume and export origin boundary', () => {
  it('takes the first ambiguous sequence even when a legacy delivery follows it', () => {
    const legacy = row(23, 'user', [
      { type: 'text', text: '[Delegated worker result — prior version]' },
    ]);
    const read = turn([call('one'), result('one', 3)]);
    expect(firstAmbiguousOrigin([...read.messages, legacy], [read])).toBe(10);
    expect(firstAmbiguousOrigin([legacy], [])).toBe(23);
    expect(firstAmbiguousOrigin([question, { ...legacy, role: 'assistant' }], [])).toBe(Infinity);
  });

  it('matches receipts by id, treats only the two-byte status as empty, and withholds a missing result', () => {
    expect(boundary(turn([call('one'), result('one', 2)]))).toBe(Infinity);
    expect(boundary(turn([call('one', 'delegation_control'), result('one', 2)]))).toBe(10);
    expect(boundary(turn([call('one'), result('one', 3)]))).toBe(10);
    expect(boundary(turn([call('one'), result('one', 99, 'denied')]))).toBe(Infinity);
    expect(boundary(turn([call('one'), result('other', 2)]))).toBe(10);
    expect(
      boundary(
        turn([
          call('one'),
          call('two', 'delegation_control'),
          result('two', 29, 'denied'),
          result('one', 2),
        ]),
      ),
    ).toBe(Infinity);
    expect(boundary(turn([call('other', 'read_file'), result('other', 99)]))).toBe(Infinity);
  });

  it('withholds interrupted reads only when an older question could quote a worker', () => {
    const read = [call('one'), result('one', 100)];
    expect(boundary(turn(read, stop))).toBe(Infinity);
    const ask = row(15, 'tool', [
      {
        type: 'tool_result',
        toolCallId: 'ask',
        outcome: 'ok',
        resultBytes: 19,
        ask: {
          status: 'answered',
          items: [{ header: 'Scope', question: 'What?', selected: ['A'] }],
        },
      },
    ]);
    expect(boundary(turn([...read, call('ask', 'ask_user'), ask], stop))).toBe(10);
  });

  it('requires a protected answer for the exact audience of automatic evidence', () => {
    const scope = {
      audience: 'a'.repeat(32),
      reuse: 'live-parent',
      retention: 'local',
      export: 'omit',
    } as const;
    const evidence = row(10, 'user', [
      {
        type: 'session_evidence',
        version: 1,
        purpose: 'automatic',
        frames: [
          {
            source: 'worker-result',
            assignment: 'b'.repeat(32),
            revision: 1,
            scope,
            excerpt: 'report',
            clipped: false,
          },
        ],
      },
    ]);
    const derivative = (audience: string) =>
      row(19, 'assistant', [
        {
          type: 'session_derivative',
          version: 1,
          purpose: 'answer',
          scope: { ...scope, audience },
          body: 'report',
        },
      ]);
    expect(boundary(turn([], answer, evidence))).toBe(10);
    expect(boundary(turn([], derivative('c'.repeat(32)), evidence))).toBe(10);
    expect(boundary(turn([], derivative(scope.audience), evidence))).toBe(Infinity);
    expect(boundary(turn([], stop, evidence))).toBe(Infinity);
    expect(boundary(turn([call('one')], derivative(scope.audience)))).toBe(Infinity);
  });
});
