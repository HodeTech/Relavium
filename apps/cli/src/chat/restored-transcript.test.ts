import { reconstructSessionState, unwrapUntrusted } from '@relavium/core';
import {
  projectSessionHistory,
  resumableSessionMessages,
  type AgentSessionRecord,
  type SessionAskRecord,
  type Memory,
  type SessionMessage,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';
import { detailRows, groupToolCalls } from '../render/tui/tool-fold.js';
import { entryLines, transcriptDocument, wrapTranscript } from '../render/tui/chat-projection.js';
import {
  appendUserMessage,
  FULLSCREEN_TRANSCRIPT_BOUND,
  INLINE_TRANSCRIPT_BOUND,
  initialSessionViewState,
} from '../render/tui/session-view-model.js';
import {
  LEGACY_DISPLAY_EXPLANATION,
  LEGACY_USER_DISPLAY,
  restoreSessionTranscript,
  RestoredDisplayReadError,
} from './restored-transcript.js';

const timestamp = '2026-11-10T00:00:00.000Z';
const record: AgentSessionRecord = {
  id: 's',
  agentSlug: 'chat',
  context: { workingDir: '/workspace', fsScopeTier: 'project' },
  status: 'active',
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCostMicrocents: 0,
  totalConservativeMicrocents: 0,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const row = (
  sequenceNumber: number,
  role: SessionMessage['role'],
  text: string,
): SessionMessage => ({
  id: `m${sequenceNumber}`,
  sessionId: 's',
  sequenceNumber,
  role,
  content: [{ type: 'text', text }],
  timestamp,
});
const marker = (
  sequence: number,
  droppedThroughSequence: number,
  summary = '',
): SessionMessage => ({
  ...row(sequence, 'system', summary),
  compaction: { droppedThroughSequence },
});
const body = (message: SessionMessage): string =>
  message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n\n');
function restore(
  messages: readonly SessionMessage[],
  display: ReadonlyMap<number, string> = new Map(),
  memory?: Readonly<Memory>,
) {
  return restoreSessionTranscript({
    record,
    messages,
    memory,
    transcriptBound: FULLSCREEN_TRANSCRIPT_BOUND,
    readDisplay: () => display,
  });
}

describe('safe initial archive display', () => {
  it('draws a host-delivered worker result as a notice, never as the person’s own turn', () => {
    const messages = [
      row(0, 'user', '[Delegated worker result — data]\nWorker: reviewer\nResult: found 3 issues'),
      row(1, 'assistant', 'Synthesized from the worker.'),
    ];
    const entries = restore(messages, new Map([[0, 'Worker result: PR reviewer · completed']]));
    expect(entries.find((entry) => entry.text.includes('Worker result: PR reviewer'))).toEqual({
      role: 'notice',
      text: 'Worker result: PR reviewer · completed',
      informational: true,
    });
    expect(entries.some((entry) => entry.role === 'user')).toBe(false);
  });

  it.each([true, false])(
    'keeps a synthetic delivery out of the user column with a recorded label %s',
    (withLabel) => {
      const scope = {
        audience: 'a'.repeat(32),
        retention: 'local',
        reuse: 'live-parent',
        export: 'omit',
      } as const;
      const messages: SessionMessage[] = [
        {
          ...row(0, 'user', ''),
          content: [
            {
              type: 'session_evidence',
              version: 1,
              purpose: 'automatic',
              frames: [
                {
                  source: 'worker-result',
                  assignment: 'c'.repeat(32),
                  revision: 1,
                  excerpt: 'not a display label',
                  clipped: false,
                  scope,
                },
              ],
            },
          ],
        },
        {
          ...row(1, 'assistant', ''),
          content: [
            {
              type: 'session_derivative',
              version: 1,
              purpose: 'answer',
              scope,
              body: 'Recorded reply',
            },
          ],
        },
        {
          ...row(2, 'user', ''),
          content: [
            {
              type: 'session_instruction',
              version: 1,
              instruction: '[Delegated worker result] literal',
            },
          ],
        },
        row(3, 'assistant', 'Done'),
      ];
      const display = new Map([[2, 'Worker result: my own sentence']]);
      if (withLabel) display.set(0, 'Worker results: 1 settled worker');
      const entries = restore(messages, display);
      expect(entries.filter((e) => e.role === 'user').map((e) => e.text)).toEqual([
        'Worker result: my own sentence',
      ]);
      expect(entries.filter((entry) => entry.role === 'notice' && entry.agentActivity)).toEqual([
        expect.objectContaining({
          text: withLabel ? 'Worker results: 1 settled worker' : 'Earlier worker delivery',
        }),
      ]);
      const notices = entries.filter((e) => e.role === 'notice').map((e) => e.text);
      expect(notices).toContain(
        withLabel ? 'Worker results: 1 settled worker' : 'Earlier worker delivery',
      );
      expect(notices.join(' ')).toContain('withheld from model context');
      expect(notices.join(' ')).not.toContain(LEGACY_DISPLAY_EXPLANATION);
      expect(entries.filter((e) => e.role === 'assistant').map((e) => e.text)).toEqual([
        'Recorded reply',
        'Done',
      ]);
      expect(JSON.stringify(entries)).not.toContain('not a display label');
    },
  );

  it('does not take a person’s own sentence that merely starts “Worker result:” as host text', () => {
    const entries = restore(
      [
        row(0, 'user', 'Worker result: this is my own note'),
        row(1, 'assistant', 'A normal answer.'),
      ],
      new Map([[0, 'Worker result: this is my own note']]),
    );
    expect(entries.some((entry) => entry.role === 'user')).toBe(true);
    expect(
      entries.some((entry) => entry.role === 'notice' && entry.text.startsWith('Worker result:')),
    ).toBe(false);
  });

  it('uses only explicit user display, sanitizes terminals, and invents no restored usage summary', () => {
    const messages = [
      row(0, 'user', 'PRIVATE expanded attachment body'),
      row(1, 'assistant', '\x1b[31m# Saved answer\x1b[0m'),
    ];
    const before = JSON.stringify(messages);
    const entries = restore(messages, new Map([[0, 'review @file (attached)']]));
    expect(entries.filter((entry) => entry.role !== 'notice')).toEqual([
      { role: 'user', text: 'review @file (attached)' },
      { role: 'assistant', text: '# Saved answer' },
    ]);
    const answer = entries.at(-1);
    if (answer === undefined) throw new Error('expected restored answer');
    expect(entryLines(answer)).toEqual([{ text: '# Saved answer', style: 'assistant' }]);
    expect(transcriptDocument(entries)).not.toContain('PRIVATE');
    expect(JSON.stringify(messages)).toBe(before);
    for (const color of [false, true]) {
      const painted = wrapTranscript(entries, 80, color)
        .map((line) => line.text)
        .join('\n');
      expect(painted).not.toContain('PRIVATE');
      expect(painted).not.toContain('tokens');
      expect(painted).toContain('Saved answer');
    }
  });

  it('restores the length stop without putting a warning into model history', () => {
    const messages = [row(0, 'user', 'private'), row(1, 'assistant', 'partial')];
    const entries = restoreSessionTranscript({
      messages,
      memory: undefined,
      transcriptBound: INLINE_TRANSCRIPT_BOUND,
      readDisplay: (_, finish) => {
        finish?.(1, 'length');
        return new Map();
      },
    });
    expect(transcriptDocument(entries)).toContain('Incomplete answer');
    expect(JSON.stringify(messages)).not.toContain('Incomplete answer');
  });

  it('hides all legacy user text without guessing from frame-like prose and preserves explicit empty display/finals', () => {
    const messages = [
      row(0, 'user', 'ordinary PRIVATE prose <malformed-frame>'),
      row(1, 'assistant', ''),
      row(2, 'user', 'PRIVATE second'),
      row(3, 'assistant', 'answer'),
    ];
    const entries = restore(messages, new Map([[2, '']]));
    expect(entries.filter((entry) => entry.role !== 'notice')).toEqual([
      { role: 'user', text: LEGACY_USER_DISPLAY },
      { role: 'assistant', text: '' },
      { role: 'user', text: '' },
      { role: 'assistant', text: 'answer' },
    ]);
    expect(
      entries.filter(
        (entry) => entry.role === 'notice' && entry.text.includes('Original earlier user text'),
      ),
    ).toHaveLength(1);
    expect(transcriptDocument(entries)).not.toContain('PRIVATE');
    expect(
      restore(
        messages,
        new Map([
          [0, 'literal <malformed-frame>'],
          [2, 'plain'],
        ]),
      ).some((entry) => entry.text === 'literal <malformed-frame>'),
    ).toBe(true);
  });

  it('shares structural rules, includes compatible legacy tails and omits unfinished/tool exchanges', () => {
    const messages: SessionMessage[] = [
      row(0, 'user', 'legacy prefix'),
      row(1, 'user', 'completed'),
      row(2, 'assistant', 'answer'),
      row(3, 'user', 'interrupted'),
      {
        ...row(4, 'assistant', ''),
        content: [{ type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 42 }],
      },
      {
        ...row(5, 'tool', ''),
        content: [
          { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 99, outcome: 'ok' },
        ],
      },
      row(6, 'user', 'trailing compatible legacy'),
      row(7, 'user', 'final unanswered'),
    ];
    let selected: readonly number[] = [];
    const entries = restoreSessionTranscript({
      messages,
      memory: undefined,
      transcriptBound: FULLSCREEN_TRANSCRIPT_BOUND,
      readDisplay: (sequences) => {
        selected = sequences;
        return new Map([
          [0, 'prefix'],
          [1, 'complete'],
          [6, 'tail'],
        ]);
      },
    });
    expect(selected).toEqual([0, 1, 2, 6]);
    expect(entries.filter((entry) => entry.role !== 'notice').map((entry) => entry.text)).toEqual([
      'prefix',
      'complete',
      'answer',
      'tail',
    ]);
    expect(transcriptDocument(entries)).not.toMatch(/interrupted|read_file|unanswered|argsBytes/u);
  });

  it.each([false, true])(
    'matches actual reconstruction identities before caps while retaining archived regions (later trim=%s)',
    (trim) => {
      const messages = [
        row(0, 'user', 'u0'),
        row(1, 'assistant', 'a1'),
        row(2, 'user', 'u2'),
        row(3, 'assistant', ''),
        marker(4, 1, 'PRIVATE saved summary'),
        row(5, 'user', 'u5'),
        row(6, 'assistant', 'a6'),
        ...(trim ? [marker(7, 3)] : []),
      ];
      const projection = projectSessionHistory(messages, true);
      const identities = [
        ...projection.turns.flatMap((turn) => [
          ...turn.legacyUserPrefix,
          turn.user,
          ...(body(turn.terminal) === '' ? [] : [turn.terminal]),
        ]),
        ...projection.trailingLegacyUsers,
      ];
      expect(identities.map((message) => message.id)).toEqual(
        resumableSessionMessages(messages).map((message) => message.id),
      );
      const actual = reconstructSessionState(record, messages);
      expect(
        actual.messages.map((message) =>
          message.content
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join('\n\n'),
        ),
      ).toEqual(identities.map(body));
      expect(actual.turnCount).toBe(projection.turns.length);
      if (actual.compactionSummary === undefined) throw new Error('expected a retained summary');
      expect(unwrapUntrusted(actual.compactionSummary)).toBe('PRIVATE saved summary');
      const entries = restore(
        messages,
        new Map([
          [0, 'd0'],
          [2, 'd2'],
          [5, 'd5'],
        ]),
      );
      expect(entries.filter((entry) => entry.role !== 'notice')).toHaveLength(6);
      expect(entries.some((entry) => entry.text.startsWith('Archived history — compaction'))).toBe(
        true,
      );
      expect(entries.some((entry) => entry.text.startsWith('Later history removed by /trim'))).toBe(
        trim,
      );
      expect(
        entries.some((entry) => entry.text === 'Retained conversation text begins here.'),
      ).toBe(true);
      const rows = wrapTranscript(groupToolCalls(entries, new Set()), 68);
      expect(rows.some((row) => row.text.includes('Summary may omit details'))).toBe(true);
      expect(rows.some((row) => row.text.includes('Saved summary may remain'))).toBe(trim);
      expect(rows.some((row) => row.text.includes('Summaries are lossy'))).toBe(false);
      expect(transcriptDocument(entries)).not.toContain('PRIVATE saved summary');
    },
  );

  it.each([INLINE_TRANSCRIPT_BOUND, FULLSCREEN_TRANSCRIPT_BOUND] as const)(
    'includes partial notices in the restored prefix budget (%s)',
    (transcriptBound) => {
      const messages = Array.from({ length: 300 }, (_, i) => [
        row(i * 2, 'user', 'user'),
        row(i * 2 + 1, 'assistant', 'partial'),
      ]).flat();
      const entries = restoreSessionTranscript({
        messages,
        memory: undefined,
        transcriptBound,
        readDisplay: (sequences, finish) => {
          const users = new Map<number, string>();
          for (const n of sequences)
            if (n % 2 === 0) users.set(n, 'user');
            else finish?.(n, 'length');
          return users;
        },
      });
      expect(entries.length).toBeLessThanOrEqual(
        transcriptBound === INLINE_TRANSCRIPT_BOUND ? 200 : 500,
      );
      const last = entries.at(-1);
      expect(last?.role === 'notice' && last.text).toContain('Incomplete answer');
    },
  );
  it.each([INLINE_TRANSCRIPT_BOUND, FULLSCREEN_TRANSCRIPT_BOUND] as const)(
    'bounds a 5,000-turn restored prefix to whole exchanges, including every notice (%s)',
    (transcriptBound) => {
      const messages = Array.from({ length: 5000 }, (_, i) => [
        row(i * 2, 'user', `PRIVATE ${i}`),
        row(i * 2 + 1, 'assistant', `answer ${i}`),
      ]).flat();
      let reads = 0;
      const entries = restoreSessionTranscript({
        messages,
        memory: undefined,
        transcriptBound,
        readDisplay: (sequences) => {
          reads++;
          expect(sequences.length).toBeLessThanOrEqual(500);
          return new Map(
            sequences
              .filter((sequence) => sequence % 2 === 0)
              .map((sequence) => [sequence, `display ${sequence / 2}`]),
          );
        },
      });
      expect(reads).toBe(1);
      expect(entries).toHaveLength(transcriptBound === INLINE_TRANSCRIPT_BOUND ? 200 : 500);
      const source = entries.filter((entry) => entry.role !== 'notice');
      expect(source.length % 2).toBe(0);
      expect(source[0]?.role).toBe('user');
      expect(source.at(-1)?.text).toBe('answer 4999');
      expect(entries[0]?.text).toContain(
        `${10000 - source.length} earlier entries remain in history`,
      );
      expect(transcriptDocument(entries)).not.toContain('PRIVATE');
    },
  );

  it('reserves actual policy/legacy/divider notices before adding older units and does not make a legacy prefix indivisible', () => {
    const messages = [
      ...Array.from({ length: 1000 }, (_, i) => row(i, 'user', `PRIVATE prefix ${i}`)),
      row(1000, 'assistant', 'latest answer'),
    ];
    const entries = restoreSessionTranscript({
      messages,
      memory: { type: 'none' },
      transcriptBound: INLINE_TRANSCRIPT_BOUND,
      readDisplay: () => new Map(),
    });
    expect(entries).toHaveLength(200);
    expect(entries.at(-1)?.text).toBe('latest answer');
    expect(entries.at(-2)?.role).toBe('user');
    expect(entries.filter((entry) => entry.role === 'assistant')).toHaveLength(1);
    expect(entries.some((entry) => entry.text.includes('Memory policy: none'))).toBe(true);
  });

  it('does not clip a large restored entry in inline or source hatches and does not cap live appends/reseats', () => {
    const answer = '# Answer\n' + 'long source '.repeat(10000);
    const entries = restore(
      [row(0, 'user', 'PRIVATE'), row(1, 'assistant', answer)],
      new Map([[0, 'compact']]),
    );
    expect(entries.at(-1)?.text).toBe(answer);
    expect(transcriptDocument(entries)).toContain(answer);
    let inline = initialSessionViewState(
      { transcript: entries, initialRestore: true },
      INLINE_TRANSCRIPT_BOUND,
    );
    expect(inline.transcript).toEqual(entries);
    for (let i = 0; i < 600; i++) inline = appendUserMessage(inline, `live ${i}`);
    expect(inline.transcript).toHaveLength(entries.length + 600);
    expect(
      initialSessionViewState({ transcript: inline.transcript }, INLINE_TRANSCRIPT_BOUND)
        .transcript,
    ).toEqual([]);
    expect(
      initialSessionViewState({ transcript: inline.transcript }, FULLSCREEN_TRANSCRIPT_BOUND)
        .transcript,
    ).toEqual(inline.transcript);
    expect(initialSessionViewState(undefined, FULLSCREEN_TRANSCRIPT_BOUND).transcript).toEqual([]);
  });

  it('refuses a display lookup failure without fallback and does no metadata read for an empty archive', () => {
    expect(() =>
      restoreSessionTranscript({
        messages: [row(0, 'user', 'PRIVATE'), row(1, 'assistant', 'answer')],
        memory: undefined,
        transcriptBound: INLINE_TRANSCRIPT_BOUND,
        readDisplay: () => {
          throw new Error('lookup refused');
        },
      }),
    ).toThrow(RestoredDisplayReadError);
    expect(
      restoreSessionTranscript({
        messages: [],
        memory: undefined,
        transcriptBound: INLINE_TRANSCRIPT_BOUND,
        readDisplay: () => {
          throw new Error('must not read');
        },
      }),
    ).toHaveLength(1);
  });
});

describe('MVP-3 restored structural tool groups', () => {
  function toolTurn(start: number, turn: number, count: number): SessionMessage[] {
    return [
      row(start, 'user', 'private original user'),
      {
        ...row(start + 1, 'assistant', 'PRIVATE TOOL PREAMBLE'),
        content: [
          { type: 'text', text: 'PRIVATE TOOL PREAMBLE' },
          ...Array.from({ length: count }, (_, slot) => ({
            type: 'tool_call' as const,
            id: `session-tool:${turn}:${slot}`,
            name: 'write_file',
            argsBytes: 999,
          })),
        ],
      },
      {
        ...row(start + 2, 'tool', ''),
        content: Array.from({ length: Math.max(0, count - 1) }, (_, slot) => ({
          type: 'tool_result' as const,
          toolCallId: `session-tool:${turn}:${slot}`,
          resultBytes: 123,
          outcome: slot === 0 ? ('denied' as const) : ('ok' as const),
        })),
      },
      row(start + 3, 'assistant', ''),
    ];
  }
  it('labels recorded delegation calls without inferring acceptance or concealing failures', () => {
    const messages = toolTurn(0, 1, 4).map((message) => ({
      ...message,
      content: message.content.map((part) =>
        part.type === 'tool_call' ? { ...part, name: 'delegate_task' } : part,
      ),
    }));
    const entries = restore(messages, new Map([[0, 'Delegation calls · 9 recorded']]));
    expect(entries[0]?.text).toContain(
      '4 structural tool calls restored (2 summarized as delegation)',
    );
    expect(
      entries.filter(
        (entry) => entry.role === 'notice' && entry.text.startsWith('Delegation calls'),
      ),
    ).toEqual([
      {
        role: 'notice',
        agentActivity: true,
        text: 'Delegation calls · 2 recorded · launch status unknown',
      },
    ]);
    expect(entries.find((entry) => entry.role === 'user')?.text).toBe(
      'Delegation calls · 9 recorded',
    );
    expect(
      entries.flatMap((entry) =>
        entry.role === 'tools' ? entry.calls.map((call) => call.outcome) : [],
      ),
    ).toEqual(['denied', 'unknown']);
    expect(JSON.stringify(entries)).not.toContain('Started ');
  });
  it('joins ids inside the completed turn, preserves missing outcomes and excludes preambles/results/targets', () => {
    const messages = toolTurn(0, 1, 3);
    const entries = restore(messages, new Map([[0, 'safe display']]));
    const group = entries.find((entry) => entry.role === 'tools');
    expect(group?.role).toBe('tools');
    if (group?.role !== 'tools') throw new Error('missing tools');
    expect(group.calls.map((call) => call.outcome)).toEqual(['denied', 'success', 'unknown']);
    expect(group.calls.map((call) => call.id)).toEqual([
      'session-tool:1:0',
      'session-tool:1:1',
      'session-tool:1:2',
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/PRIVATE|argsBytes|resultBytes|"target"|"diff"/);
    expect(entries.at(-1)).toEqual({ role: 'assistant', text: '' });
  });
  it.each([INLINE_TRANSCRIPT_BOUND, FULLSCREEN_TRANSCRIPT_BOUND] as const)(
    'reserves collapsed group rows inside the existing cap %s',
    (transcriptBound) => {
      const messages = Array.from({ length: 300 }, (_, index) =>
        toolTurn(index * 4, index + 1, 20),
      ).flat();
      const entries = restoreSessionTranscript({
        messages,
        memory: undefined,
        transcriptBound,
        readDisplay: () =>
          new Map(
            messages
              .filter((message) => message.role === 'user')
              .map((message) => [message.sequenceNumber, 'safe']),
          ),
      });
      const group = entries.findLast((entry) => entry.role === 'tools');
      if (group?.role !== 'tools') throw new Error('missing latest tools');
      expect(group.calls).toHaveLength(16);
      expect(group.omitted).toBe(4);
      expect(entryLines(group)).toHaveLength(4);
      const logical = entries.reduce(
        (sum, entry) => sum + (entry.role === 'tools' ? entryLines(entry).length : 1),
        0,
      );
      expect(logical).toBeLessThanOrEqual(transcriptBound === INLINE_TRANSCRIPT_BOUND ? 200 : 500);
      expect(entries.at(-1)).toEqual({ role: 'assistant', text: '' });
      expect(entries[0]?.text).toContain('omitted tool calls');
      expect(JSON.stringify(entries)).not.toContain('PRIVATE TOOL PREAMBLE');
    },
  );
});

describe('ADR-0119 restored interrupted turns', () => {
  const interruptionRow = (
    sequence: number,
    interruption: NonNullable<SessionMessage['interruption']>,
  ): SessionMessage => ({
    ...row(sequence, 'system', ''),
    content: [],
    interruption,
  });
  const interrupted = (
    start: number,
    interruption: NonNullable<SessionMessage['interruption']>,
  ) => [
    row(start, 'user', 'original private text'),
    {
      ...row(start + 1, 'assistant', ''),
      content: [
        { type: 'tool_call' as const, id: 'session-tool:1:0', name: 'write_file', argsBytes: 999 },
      ],
    },
    {
      ...row(start + 2, 'tool', ''),
      content: [
        {
          type: 'tool_result' as const,
          toolCallId: 'session-tool:1:0',
          resultBytes: 0,
          outcome: 'cancelled' as const,
        },
      ],
    },
    interruptionRow(start + 3, interruption),
  ];

  it('shows the user line, the structural calls and one fixed dim row where an answer would be', () => {
    const messages = [
      row(0, 'user', 'first'),
      row(1, 'assistant', 'answer'),
      ...interrupted(2, { reason: 'aborted' }),
    ];
    const entries = restore(
      messages,
      new Map([
        [0, 'first'],
        [2, 'second (display)'],
      ]),
    );
    const roles = entries.map((entry) => entry.role);
    // notice, [user, assistant] for the answered turn, [user, tools, notice] for the interrupted one.
    expect(roles.slice(-5)).toEqual(['user', 'assistant', 'user', 'tools', 'notice']);
    const last = entries.at(-1);
    expect(last).toEqual({
      role: 'notice',
      disclosure: {
        id: 'resume:stop:2',
        summary: 'Interrupted by you · stop saved · Check effects first',
      },
      text: 'Interrupted — the user stopped it. Stop marker saved. Unfinished answer omitted. Live previews expired. Check any effects before continuing.',
    });
    const group = entries.find((entry) => entry.role === 'tools');
    expect(group?.role === 'tools' && group.calls.map((call) => call.outcome)).toEqual(['unknown']);
    // The canonical text never appears as a fallback, and nothing is invented for the missing answer.
    expect(JSON.stringify(entries)).not.toContain('original private text');
    expect(entries.filter((entry) => entry.role === 'assistant')).toHaveLength(1);
  });

  it('names every reason from the closed phrase table and nothing from stored text', () => {
    const cases: [NonNullable<SessionMessage['interruption']>, string][] = [
      [{ reason: 'aborted' }, 'Interrupted — the user stopped it'],
      [{ reason: 'failed', code: 'provider_auth' }, 'Interrupted — it failed (provider_auth)'],
      [{ reason: 'denied' }, 'Interrupted — a tool call was refused and the turn ended'],
      [{ reason: 'turn_limit' }, 'Interrupted — it reached a limit on tool use'],
    ];
    for (const [interruption, expected] of cases) {
      const entries = restore(interrupted(0, interruption), new Map([[0, 'shown']]));
      const final = entries.at(-1);
      if (final?.role !== 'notice') throw new Error('Missing stop notice');
      expect(final.disclosure?.summary).toMatch(/^Interrupted.*stop saved.*Check effects first$/u);
      expect(final).toEqual({
        role: 'notice',
        disclosure: {
          id: 'resume:stop:0',
          summary: final.disclosure?.summary,
        },
        text:
          expected +
          '. Stop marker saved. Unfinished answer omitted. Live previews expired. Check any effects before continuing.',
      });
    }
  });

  it('counts an interrupted unit as two entries in the restore budget, like a completed turn', () => {
    const entries = restore(interrupted(0, { reason: 'aborted' }), new Map([[0, 'shown']]));
    // The user line and the dim row: two history entries (the structural tool group is reported separately).
    expect(entries[0]).toMatchObject({ role: 'notice' });
    expect(entries[0]?.text).toContain('Restored 2 history entries');
  });

  it('says a window policy counts permitted turns, interrupted ones included', () => {
    const entries = restore([row(0, 'user', 'a'), row(1, 'assistant', 'b')], new Map([[0, 'a']]), {
      type: 'window',
      window_size: 2,
    });
    expect(entries.map((entry) => entry.text).join('\n')).toContain(
      'only the most recent 2 permitted turns enter the next request',
    );
  });

  it('does not mistake a crash remnant for an interrupted turn', () => {
    // User + structural rows with NO terminal: ADR-0095's remnant, still omitted from the restored view.
    const remnant = interrupted(0, { reason: 'aborted' }).slice(0, 3);
    const looked: number[][] = [];
    const entries = restoreSessionTranscript({
      messages: remnant,
      memory: undefined,
      transcriptBound: FULLSCREEN_TRANSCRIPT_BOUND,
      readDisplay: (sequences) => {
        looked.push([...sequences]);
        return new Map([[0, 'shown']]);
      },
    });
    // The remnant is invisible: no interrupted row, no user line, and no display lookup for its sequence.
    expect(JSON.stringify(entries)).not.toContain('Interrupted —');
    expect(entries.some((entry) => entry.role === 'user')).toBe(false);
    expect(looked.flat()).not.toContain(0);
  });
});

describe('ADR-0133 restored question records', () => {
  const answered: SessionAskRecord = {
    status: 'answered',
    items: [
      { header: 'Scope', question: 'Which module?', selected: ['alpha'] },
      { header: 'Note', question: 'Anything else?', selected: [], other: 'keep the API' },
    ],
  };
  const skipped: SessionAskRecord = {
    status: 'skipped',
    items: [{ header: 'Scope', question: 'Which module?' }],
  };
  /** One turn: the user, one call/result row pair per tool (the persister's shape), the answer. */
  function turnWith(
    calls: readonly {
      name: string;
      ask?: SessionAskRecord;
      outcome?: 'ok' | 'error' | 'cancelled';
    }[],
    start = 0,
  ): SessionMessage[] {
    const rows: SessionMessage[] = [row(start, 'user', 'original private user')];
    calls.forEach((call, slot) => {
      const id = `session-tool:1:${String(slot)}`;
      rows.push({
        ...row(start + 1 + slot * 2, 'assistant', ''),
        content: [{ type: 'tool_call', id, name: call.name, argsBytes: 10 }],
      });
      rows.push({
        ...row(start + 2 + slot * 2, 'tool', ''),
        content: [
          {
            type: 'tool_result',
            toolCallId: id,
            resultBytes: 20,
            outcome: call.outcome ?? 'ok',
            ...(call.ask === undefined ? {} : { ask: call.ask }),
          },
        ],
      });
    });
    rows.push(row(start + 1 + calls.length * 2, 'assistant', 'the final answer'));
    return rows;
  }
  const texts = (entries: ReturnType<typeof restore>): string[] =>
    entries.map((entry) => (entry.role === 'tools' ? '[tools]' : entry.text));

  it('starts with one foldable history summary and keeps the safe original for inspection', () => {
    const entries = restore(
      turnWith([{ name: 'read_file', outcome: 'ok' }]),
      new Map([[0, 'inspect']]),
    );
    const intro = entries[0];
    if (intro?.role !== 'notice') throw new Error('Expected a history header');
    expect(intro.disclosure?.summary).toContain('Restored 2 entries');
    expect(intro.text).toContain('Targets, previews, results');
  });

  it.each(['delegate_task', 'invoke_agent'])(
    'preserves the slot of a summarized %s between workflow receipts',
    (name) => {
      const entries = restore(
        turnWith([
          { name: 'run_workflow', outcome: 'ok' },
          { name, outcome: 'ok' },
          { name: 'run_workflow', outcome: 'error' },
          { name: 'run_workflow', outcome: 'ok' },
        ]),
      );
      const folded = groupToolCalls(entries, new Set());
      const calls = folded.filter((entry) => entry.role === 'tools');
      expect(calls.map((entry) => entry.calls.length)).toEqual([1, 2]);
      expect(calls[0]?.group).toBeUndefined();
      const details = detailRows(entries, new Set(), new Map()).filter(
        (row) => !row.disclosure?.note,
      );
      expect(details.map((row) => row.group?.size)).toEqual([undefined, 2]);
      expect(details[1]?.group?.id).toBe(calls[1]?.group?.id);
    },
  );

  it.each([true, false])(
    'keeps omission counts and context warnings visible at the floor (mouse %s)',
    (mouse) => {
      const messages = turnWith([{ name: 'read_file' }]);
      const labels = new Map<number, string>([[0, 'first']]);
      for (let turn = 1; turn < 250; turn++) {
        const seq = messages.length;
        const worker = turn === 249;
        messages.push(
          row(
            seq,
            'user',
            worker
              ? '[Delegated worker result — data]\nWorker: reviewer\nResult: complete'
              : 'request',
          ),
          row(seq + 1, 'assistant', 'answer'),
        );
        labels.set(seq, worker ? 'Worker result: done' : 'request');
      }
      messages.push(marker(messages.length, messages.length - 1));
      const restored = restore(messages, labels);
      const rows = wrapTranscript(
        groupToolCalls(restored, new Set(), undefined, mouse ? 'mouse' : 'keyboard'),
        68,
      );
      expect(rows[0]?.text).toMatch(/Restored 498 entries.*2 earlier.*1 call omitted/u);
      expect(rows[1]?.text).toContain('Worker evidence withheld');
      expect(rows[1]?.text).toContain('No retained text visible');
      expect(rows[1]?.action).toBeUndefined();
      expect(rows[2]?.text).toBe('Archived history removed by /trim.');
      expect(rows[2]?.action).toBeUndefined();
    },
  );

  it('keeps a single omitted call count readable in the summary and its body', () => {
    const entries = restore(
      turnWith(
        Array.from({ length: 17 }, () => ({ name: 'run_workflow', outcome: 'ok' as const })),
      ),
    );
    const intro = entries[0];
    if (intro?.role !== 'notice') throw new Error('Missing header');
    expect(intro.disclosure?.summary).toContain('1 call omitted');
    expect(intro.text).toContain('1 omitted tool call.');
  });

  it('restores workflow failures without treating an accepted launch as completed', () => {
    const entries = restore(
      turnWith([
        { name: 'run_workflow', outcome: 'ok' },
        { name: 'run_workflow', outcome: 'error' },
      ]),
    );
    const rendered = entries
      .flatMap((entry) => entryLines(entry))
      .map((line) => line.text)
      .join(' ');
    expect(rendered).toContain('request accepted');
    expect(rendered).toContain('failed');
    expect(rendered).not.toContain('completed');
  });

  it("rebuilds the card's transcript entry where the live one stood: after the tool row, before the answer", () => {
    const entries = restore(
      turnWith([{ name: 'ask_user', ask: answered }]),
      new Map([[0, 'my request']]),
    );
    const list = texts(entries);
    const at = list.findIndex((text) => text.startsWith('› Asked: Scope'));
    expect(at).toBeGreaterThan(0);
    expect(list[at - 1]).toBe('[tools]');
    expect(list[at]).toBe(
      '› Asked: Scope — Which module?\n  └ alpha\n› Asked: Note — Anything else?\n  └ “keep the API”',
    );
    expect(list[at + 1]).toBe('the final answer');
    expect(entries[at]?.role).toBe('notice');
  });

  it('names the host’s own lead on the rebuilt record (ADR-0145 §6): its `›` rows are the one thing the row guard keeps in it', () => {
    const entries = restore(
      turnWith([
        { name: 'ask_user', ask: answered },
        { name: 'ask_user', ask: skipped },
      ]),
    );
    const records = entries.filter(
      (entry) => entry.role === 'notice' && entry.text.startsWith('› '),
    );
    expect(records).toHaveLength(2);
    for (const entry of records)
      expect(entry).toMatchObject({ role: 'notice', hostLead: 'yourTurn' });
    // …and no other notice of the restored transcript names a lead of its own.
    for (const entry of entries.filter((e) => e.role === 'notice' && !records.includes(e)))
      expect(entry).not.toHaveProperty('hostLead');
  });

  it('rebuilds a skip as the live card words it', () => {
    const list = texts(restore(turnWith([{ name: 'ask_user', ask: skipped }])));
    expect(list).toContain("› Skipped the agent's question: Scope");
  });

  it('one entry per question call, in call order', () => {
    const second: SessionAskRecord = {
      status: 'answered',
      items: [{ header: 'Tests', question: 'Add tests?', selected: ['yes'] }],
    };
    const list = texts(
      restore(
        turnWith([
          { name: 'ask_user', ask: answered },
          { name: 'read_file' },
          { name: 'ask_user', ask: second },
        ]),
      ),
    );
    const asks = list.filter((text) => text.startsWith('› Asked:'));
    expect(asks).toHaveLength(2);
    expect(asks[1]).toBe('› Asked: Tests — Add tests?\n  └ yes');
  });

  it('reads a record only from an ask_user call that succeeded', () => {
    const list = texts(
      restore(
        turnWith([
          { name: 'write_file', ask: answered }, // a forged row: another tool cannot carry a question record
          { name: 'ask_user', ask: answered, outcome: 'cancelled' },
          { name: 'ask_user', ask: answered, outcome: 'error' },
          { name: 'ask_user', ask: skipped, outcome: 'cancelled' },
          { name: 'ask_user' }, // no card was shown (or an older session): nothing to rebuild
        ]),
      ),
    );
    // Both entry shapes begin with the host's `› ` marker, so a filter on the bare words would match nothing.
    expect(list.some((text) => text.startsWith('› Asked:') || text.startsWith('› Skipped'))).toBe(
      false,
    );
  });

  it('shows at most sixteen records of a turn and counts the rest', () => {
    const many = Array.from({ length: 20 }, () => ({ name: 'ask_user', ask: skipped }));
    const list = texts(restore(turnWith(many)));
    expect(list.filter((text) => text.startsWith('› Skipped the agent')).length).toBe(16);
    expect(list).toContain('4 more saved questions are not shown.');
  });

  it('counts the entries in the restore budget, so the display cap still holds', () => {
    const turns = Array.from({ length: 60 }, (_, index) =>
      turnWith([{ name: 'ask_user', ask: answered }], index * 4),
    ).flat();
    const entries = restoreSessionTranscript({
      messages: turns,
      memory: undefined,
      transcriptBound: INLINE_TRANSCRIPT_BOUND,
      readDisplay: () => new Map(),
    });
    // 60 turns × (user + assistant + 1 tool row group + 1 question notice) cannot all fit a 200-entry inline cap.
    expect(entries.length).toBeLessThanOrEqual(200);
    expect(entries.length).toBeGreaterThan(100);
  });

  it("keeps the question's words out of the structural tool row", () => {
    const entries = restore(turnWith([{ name: 'ask_user', ask: answered }]));
    const tools = entries.find((entry) => entry.role === 'tools');
    expect(JSON.stringify(tools)).not.toContain('Which module?');
    expect(JSON.stringify(tools)).not.toContain('keep the API');
  });
});
