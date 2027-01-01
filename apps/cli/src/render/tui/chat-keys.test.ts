// Chalk's level is read once, when it is first imported: the matrix's own first import (see `force-color.ts`).
import './force-color.js';

/**
 * The keys `/help` lists for a chat ([ADR-0148](../../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §10, MVP-11 step 4b): every one is PRESSED on a mounted chat and must do what its verb says, in the stand-alone chat and in the chat the Home
 * hosts, as the Home's `/help` popup is held to the landing (`home-landing-words.test.ts` presses each key of the landing). A help that names a key cannot name one the chat
 * does not have, or say it does something else, and a key added to the chat's own handler has to be listed here to be documented.
 */
import { describe, expect, it, vi } from 'vitest';

import { nextMode } from '../../chat/chat-mode.js';
import { operatorSettingsPortFor } from './surface-matrix/settings-fixture.js';
import { CHAT_KEYS, type ChatKeyPress } from './chat-keys.js';
import { CHAT_HEADER_ROWS } from './chat-layout.js';
import { chatGrid } from './chat-grid.js';
import { queueDraft } from './queue-host.js';
import {
  beginQueuedTurn,
  claimQueued,
  pauseQueue,
  removeQueuedHead,
  settleQueueTurn,
  stopAndContinueQueue,
} from './type-ahead-queue.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';
import { testReportPopup } from './surface-matrix/popup-fixture.js';
import { cellsOf, type Variant } from './surface-matrix/variants.js';
import type { SessionViewSeed } from './session-view-model.js';
import { createInlineWorkflowActivity } from '../../chat/inline-activity.js';
import { createDelegationsActivityPort } from '../../home/hosted-activity.js';
import type { ClipboardWriter } from '../clipboard.js';

type Id = keyof typeof CHAT_KEYS;
type Host = 'chat' | 'standalone-chat';

/** The bytes a terminal sends for a press the data module names (`Ctrl+J` is a line feed, `Shift+Tab` a back-tab, an arrow an escape sequence). */
function bytesOf({ input, key }: ChatKeyPress): string {
  // A modified arrow is a CSI sequence with the modifier (5 is Ctrl); a meta key is the letter after an escape; Home and End are their CSI finals.
  if (key.ctrl && key.downArrow) return '\u001b[1;5B';
  if (key.leftArrow === true) return key.ctrl === true ? '\u001b[1;5D' : '\u001b[D';
  if (key.rightArrow === true) return key.ctrl === true ? '\u001b[1;5C' : '\u001b[C';
  if (key.home === true) return '\u001b[H';
  if (key.end === true) return '\u001b[F';
  if (key.meta === true) return `\u001b${input}`;
  if (key.ctrl === true) return String.fromCharCode(input.toUpperCase().charCodeAt(0) - 64);
  if (key.return === true) return '\r';
  if (key.escape === true) return '\u001b';
  if (key.tab === true && key.shift === true) return '\u001b[Z';
  if (key.pageUp === true) return '\u001b[5~';
  if (key.pageDown === true) return '\u001b[6~';
  if (key.upArrow === true) return '\u001b[A';
  if (key.downArrow === true) return '\u001b[B';
  return input;
}

/** Left arrow, the way a terminal sends it: the editor's cursor motion the kill checks start from. */
const LEFT = '\u001b[D';

const pressAll = (m: ChatMount, id: Id, only?: number): void => {
  CHAT_KEYS[id].presses.forEach((press, index) => {
    if (only === undefined || index === only) m.key(bytesOf(press));
  });
};

const MENTION_READER = {
  list: () =>
    Promise.resolve([
      { name: 'src', type: 'directory' as const, path: 'src' },
      { name: 'README.md', type: 'file' as const, path: 'README.md' },
    ]),
  read: () => Promise.resolve({ content: 'x', sizeBytes: 1 }),
};

describe.each(['home', 'standalone'] as const)('%s claimed Enter', (host) => {
  it('does not release a paused head on a repeat of Enter pressed before the stop settled', async () => {
    const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
    const onAbort = vi.fn();
    const mounted =
      host === 'home'
        ? await mountHostedChat(variant, { hosted: { session: { onAbort } } })
        : mountStandaloneChat(variant, { standalone: { onAbort } });
    const event = { sessionId: 'matrix-session', timestamp: '2026-12-02T00:00:00.000Z' };
    const clock = vi.spyOn(performance, 'now');
    const start = performance.now();
    try {
      await mounted.settle();
      clock.mockReturnValue(start);
      mounted.store.apply({ ...event, type: 'session:turn_started', sequenceNumber: 10 });
      await mounted.typeLine('queued message');
      expect(mounted.store.getSnapshot().queue.items).toHaveLength(1);
      clock.mockReturnValue(start + 2100);
      mounted.key('\x03');
      await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
      expect(mounted.store.getSnapshot().queue.paused).toBe(true);
      expect(mounted.store.getSnapshot().state.status).toBe('running');
      clock.mockReturnValue(start + 2200);
      mounted.key('\r');
      await mounted.settle();
      mounted.store.apply({
        ...event,
        type: 'session:turn_completed',
        sequenceNumber: 11,
        stopReason: 'aborted',
        tokensUsed: { input: 0, output: 0 },
      });
      await mounted.settle();
      clock.mockReturnValue(start + 4000);
      mounted.key('\r');
      await mounted.settle();
      expect(mounted.submitted).toEqual([]);
      expect(mounted.store.getSnapshot().queue.items).toHaveLength(1);
      clock.mockReturnValue(start + 6101);
      mounted.key('\r');
      await mounted.settle();
      expect(mounted.submitted).toEqual(['queued message']);
    } finally {
      clock.mockRestore();
      mounted.unmount();
    }
  });

  it.each(['alt', 'inline'] as const)(
    'fits a live answer above a variable file picker in %s',
    async (renderer) => {
      const variant = { renderer, color: false, size: { cols: 80, rows: 24 } } as const;
      const reader = {
        ...MENTION_READER,
        list: () =>
          Promise.resolve(
            Array.from({ length: 8 }, (_, i) => ({
              name: 'entry' + i + '.md',
              path: 'entry' + i + '.md',
              type: 'file' as const,
            })),
          ),
      };
      const m =
        host === 'home'
          ? await mountHostedChat(variant, { hosted: { session: { mentionReader: reader } } })
          : mountStandaloneChat(variant, { standalone: { mentionReader: reader } });
      try {
        await m.settle();
        const event = { sessionId: 'matrix-session', timestamp: '2026-11-24T00:00:00.000Z' };
        m.store.apply({ ...event, type: 'session:turn_started', sequenceNumber: 1 });
        m.store.apply({
          ...event,
          type: 'agent:token',
          sequenceNumber: 2,
          nodeId: 'relavium-chat',
          model: 'fixture',
          token: Array.from({ length: 20 }, (_, i) => 'stream row ' + i).join('\n'),
        });
        m.store.tick();
        expect(await m.until(() => m.text().includes('stream row 19'))).toBe(true);
        m.key('@');
        expect(await m.until(() => m.text().includes('entry7.md'))).toBe(true);
        for (const count of [8, 1]) {
          if (count === 1) {
            m.key('7');
            expect(await m.until(() => !m.text().includes('entry0.md'))).toBe(true);
          }
          await m.settle();
          const frame = m.frame().slice(m.staticRows());
          expect(frame.length, frame.join('\n')).toBeLessThanOrEqual(23);
          const text = frame.join('\n');
          expect(text).toContain('stream row 19');
          expect(text).toContain('entry7.md');
          expect(text).toContain('Esc');
        }
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual([]);
        expect(m.text()).toContain('entry7.md');
      } finally {
        m.unmount();
      }
    },
  );

  it.each(['release', 'picker'] as const)(
    'does not repeat from %s into a later question',
    async (action) => {
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      const reader = {
        ...MENTION_READER,
        list: () =>
          Promise.resolve([{ name: 'README.md', type: 'file' as const, path: 'README.md' }]),
      };
      const mounted =
        host === 'home'
          ? await mountHostedChat(variant, { hosted: { session: { mentionReader: reader } } })
          : mountStandaloneChat(variant, { standalone: { mentionReader: reader } });
      let restoreClock = (): void => {};
      const turnStarted = {
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 10,
        timestamp: '2026-12-02T00:00:00.000Z',
      } as const;
      try {
        await mounted.settle();
        if (action === 'release') {
          queueDraft(mounted.store, 'queued message', [], true);
          mounted.store.updateQueue(pauseQueue);
        } else {
          mounted.store.apply(turnStarted);
          mounted.key('@');
          expect(await mounted.until(() => mounted.text().includes('README.md'))).toBe(true);
        }
        const started = performance.now();
        const clock = vi.spyOn(performance, 'now').mockReturnValue(started);
        restoreClock = () => {
          clock.mockRestore();
        };
        mounted.key('\r');
        await mounted.settle();
        if (action === 'release') {
          expect(mounted.submitted).toEqual(['queued message']);
          mounted.store.apply(turnStarted);
        }
        clock.mockReturnValue(started + 100);
        let answer: unknown;
        const question = mounted.store.requestQuestion({
          questions: [
            {
              header: 'Pick',
              question: 'Select an answer?',
              multiSelect: false,
              options: [
                { label: 'First', description: 'Default' },
                { label: 'Second', description: 'Explicit' },
              ],
            },
          ],
        });
        void question.then(
          (value) => {
            answer = value;
          },
          () => {},
        );
        expect(await mounted.until(() => mounted.text().includes('Select an answer?'))).toBe(true);
        await mounted.settle();
        clock.mockReturnValue(started + 1800);
        mounted.key('\r');
        await mounted.settle();
        expect(mounted.store.getSnapshot().question).toBeDefined();
        mounted.key('2');
        await mounted.settle();
        expect(answer).toMatchObject({ answers: [{ selected: ['Second'] }] });
      } finally {
        restoreClock();
        mounted.store.sealToolPreviews();
        mounted.unmount();
      }
    },
  );
});

/** A conversation long enough to scroll in the full-screen view. */
const LONG: SessionViewSeed = {
  transcript: Array.from({ length: 40 }, (_, turn) => [
    { role: 'user' as const, text: `question ${String(turn)} about the thing` },
    { role: 'assistant' as const, text: `answer ${String(turn)}` },
  ]).flat(),
};

interface Mounted {
  readonly m: ChatMount;
  readonly onModeChange: ReturnType<typeof vi.fn>;
  readonly onAbort: ReturnType<typeof vi.fn>;
}

/** What a host is handed besides the session's ports: the job control request and the clipboard of the selection (both are RootApp's and ChatApp's own props). */
interface Wiring {
  readonly onSuspend?: () => void;
  readonly clipboard?: ClipboardWriter;
}

async function mount(
  host: Host,
  variant: Variant,
  seed?: SessionViewSeed,
  wiring: Wiring = {},
  afterSubmit?: (message: string) => Promise<void>,
): Promise<Mounted> {
  const onModeChange = vi.fn();
  const onAbort = vi.fn();
  const ports = { mentionReader: MENTION_READER, onModeChange, onAbort };
  const m =
    host === 'chat'
      ? await mountHostedChat(variant, {
          ...(seed === undefined ? {} : { seed }),
          ...(afterSubmit === undefined ? {} : { afterSubmit }),
          hosted: { session: ports, home: { props: wiring } },
        })
      : mountStandaloneChat(variant, {
          ...(seed === undefined ? {} : { seed }),
          ...(afterSubmit === undefined ? {} : { afterSubmit }),
          standalone: { ...ports, ...wiring },
        });
  await m.settle();
  return { m, onModeChange, onAbort };
}

const ALT: Variant = { renderer: 'alt', color: false, size: { cols: 100, rows: 30 } };

it.each(['standalone-chat', 'chat'] as const)(
  'pins a pending approval while paging in %s',
  async (host) => {
    const { m, onAbort } = await mount(host, ALT, LONG);
    try {
      expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 1,
        timestamp: '2026-12-17T00:00:00.000Z',
      });
      const decision = m.store.requestApproval(
        {
          toolId: 'write_file',
          action: 'fs_write',
          preview: { path: 'notes.md' },
          unredactedPreview: { path: 'notes.md' },
        },
        false,
      );
      expect(await m.until(() => m.text().includes('Ctrl+Y'))).toBe(true);
      const target = m.store.getSnapshot().approval;
      expect(target).toBeDefined();
      expect(m.text()).toContain('answer 39');
      // Column three is inside the speaker margin, left of the text.
      m.key('\u001b[<64;3;5M');
      expect(await m.until(() => m.text().includes('Reading earlier messages'))).toBe(true);
      expect(m.store.getSnapshot().approval).toBe(target);
      pressAll(m, 'wheel', 1);
      expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
      for (let i = 0; i < 12; i++) {
        pressAll(m, 'scroll', 0);
        await m.settle();
      }
      expect(m.text()).toContain('question 0 ');
      expect(m.text()).not.toContain('answer 39');
      expect(m.text()).toContain('Reading earlier messages');
      expect(m.text()).toContain('End to latest');
      expect(m.text()).toContain('Ctrl+Y');
      expect(m.store.getSnapshot().approval).toBe(target);
      expect(m.submitted).toEqual([]);
      expect(onAbort).not.toHaveBeenCalled();
      m.key('\x03');
      await expect(decision).resolves.toEqual({ outcome: 'reject' });
      expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
      expect(m.text()).toContain('answer 39');
    } finally {
      m.unmount();
    }
  },
);

describe.each(['standalone-chat', 'chat'] as const)('%s decision keyboard ownership', (host) => {
  it.each(['prose', 'table', 'code', 'quote', 'literal'])(
    'holds the same words in a long %s answer through consecutive reflows',
    async (kind) => {
      const table = kind === 'table';
      const variant = { ...ALT, color: kind !== 'prose' };
      const source = Array.from(
        { length: 900 },
        (_, i) => String(i).padStart(4, '0') + 'abcde' + 'x'.repeat(61),
      );
      const text =
        kind === 'code'
          ? ['~~~', ...source, '~~~'].join('\n')
          : kind === 'quote'
            ? '> ' + source.join(' ')
            : kind === 'literal'
              ? '|' +
                ('ColumnName'.repeat(3) + '|').repeat(3) +
                '\n|---|---|---|\n' +
                Array.from(
                  { length: 100 },
                  (_, i) => '|' + String(i).padStart(3, '0') + '|a|b|',
                ).join('\n')
              : table
                ? '| Index | First | Second | Third |\n|---|---|---|---|\n' +
                  Array.from(
                    { length: 100 },
                    (_, i) =>
                      '| ' +
                      i +
                      ' | ' +
                      (String(i).padStart(3, '0') + 'x'.repeat(15) + ' | ').repeat(3),
                  ).join('\n')
                : Array.from(
                    { length: 6040 },
                    (_, i) => String(i).padStart(4, '0') + 'abcde'.repeat((i % 3) + 1),
                  ).join(' ');
      const seed: SessionViewSeed = { transcript: [{ role: 'assistant', text }] };
      let size = ALT.size;
      let resized = () => {};
      const m =
        host === 'chat'
          ? await mountHostedChat(variant, {
              seed,
              hosted: {
                home: {
                  getSize: () => size,
                  subscribeResize: (notify) => {
                    resized = notify;
                    return () => {
                      resized = () => {};
                    };
                  },
                },
              },
            })
          : mountStandaloneChat(variant, { seed });
      const stop = new AbortController();
      const first = () =>
        (table ? /\d{3}xxxxx/u : kind === 'literal' ? /\b0\d{2}\b/u : /\d{4}abcde/u).exec(
          m.text(),
        )?.[0];
      try {
        expect(
          await m.until(() =>
            m
              .text()
              .includes(
                table
                  ? '099xxxxx'
                  : kind === 'literal'
                    ? '099'
                    : kind === 'prose'
                      ? '6039abcde'
                      : '0899abcde',
              ),
          ),
        ).toBe(true);
        void m.store
          .requestApproval(
            { toolId: 'write_file', action: 'fs_write', preview: { path: 'notes.md' } },
            false,
            stop.signal,
          )
          .catch(() => undefined);
        expect(await m.until(() => m.text().includes('Ctrl+Y'))).toBe(true);
        pressAll(m, 'scroll', 0);
        await m.settle();
        const word = first();
        if (!word) throw new Error('expected a numbered word');
        for (const cols of [86, 80, 91, 100]) {
          size = { cols, rows: 30 };
          m.resize(cols, size.rows);
          resized();
          await m.settle();
          expect(m.text()).toContain(word);
        }
        expect(first()).toBe(word);
      } finally {
        stop.abort();
        m.unmount();
      }
    },
  );

  it('preserves the top turn over reflow, inspection and new messages', async () => {
    const seed: SessionViewSeed = {
      transcript: Array.from({ length: 40 }, (_, turn) => [
        { role: 'user' as const, text: `question ${turn} ` + 'x'.repeat(63) },
        { role: 'assistant' as const, text: `answer ${turn}` },
      ]).flat(),
    };
    let size = ALT.size;
    let resized = () => {};
    const m =
      host === 'chat'
        ? await mountHostedChat(ALT, {
            seed,
            hosted: {
              home: {
                getSize: () => size,
                subscribeResize: (notify) => {
                  resized = notify;
                  return () => {
                    resized = () => {};
                  };
                },
              },
            },
          })
        : mountStandaloneChat(ALT, { seed });
    const first = () => /question (\d+) /u.exec(m.frame().slice(CHAT_HEADER_ROWS).join('\n'))?.[1];
    const stop = new AbortController();
    try {
      expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
      pressAll(m, 'scroll', 0);
      await m.settle();
      void m.store
        .requestApproval(
          { toolId: 'write_file', action: 'fs_write', preview: { path: 'notes.md' } },
          false,
          stop.signal,
          {
            callId: 'pinned-approval',
            preview: { kind: 'operation', target: 'notes.md', fields: [] },
          },
        )
        .catch(() => undefined);
      expect(await m.until(() => m.text().includes('Ctrl+Y'))).toBe(true);
      pressAll(m, 'scroll', 0);
      await m.settle();
      const turn = first();
      expect(turn).toBeDefined();
      expect(turn).not.toBe('0');
      size = { cols: 80, rows: 30 };
      m.resize(size.cols, size.rows);
      resized();
      await m.settle();
      expect(first()).toBe(turn);
      const active = m.store.getSnapshot().approval;
      m.key('v');
      expect(await m.until(() => m.store.getSnapshot().review?.screen === 'full')).toBe(true);
      m.key('b');
      expect(await m.until(() => m.store.getSnapshot().review?.screen === 'card')).toBe(true);
      expect(await m.until(() => first() === turn)).toBe(true);
      expect(m.store.getSnapshot().approval).toBe(active);
      m.store.appendUser('late message');
      expect(await m.until(() => m.text().includes('New messages below'))).toBe(true);
      expect(first()).toBe(turn);
      stop.abort();
      await m.settle();
      expect(first()).toBe(turn);
      expect(m.text()).toContain('New messages below');
    } finally {
      stop.abort();
      m.unmount();
    }
  });

  it.each(['question', 'checkpoint'] as const)(
    'pages behind a %s without answering',
    async (kind) => {
      const { m, onAbort } = await mount(host, ALT, LONG);
      const stop = new AbortController();
      try {
        expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
        const answer =
          kind === 'checkpoint'
            ? m.store.requestCheckpoint({ rounds: 8, interval: 8 }, stop.signal)
            : m.store.requestQuestion(
                {
                  questions: [
                    {
                      header: 'Pick',
                      question: 'Continue?',
                      multiSelect: false,
                      options: [
                        { label: 'One', description: 'First' },
                        { label: 'Two', description: 'Second' },
                      ],
                    },
                  ],
                },
                stop.signal,
              );
        const settled = vi.fn();
        void answer.then(settled, settled);
        await m.settle();
        const pending = m.store.getSnapshot()[kind];
        expect(pending).toBeDefined();
        pressAll(m, 'scroll', 0);
        expect(await m.until(() => m.text().includes('Reading earlier messages'))).toBe(true);
        expect(m.text()).not.toContain('answer 39');
        expect(m.store.getSnapshot()[kind]).toBe(pending);
        pressAll(m, 'scroll', 1);
        expect(await m.until(() => m.text().includes('answer 39'))).toBe(true);
        expect(settled).not.toHaveBeenCalled();
        expect(onAbort).not.toHaveBeenCalled();
        expect(m.submitted).toEqual([]);
      } finally {
        stop.abort();
        m.unmount();
      }
    },
  );
});

describe.each(['standalone-chat', 'chat'] as const)('%s waiting messages', (host) => {
  const event = { sessionId: 'matrix-session', timestamp: '2026-12-02T00:00:00.000Z' };
  const startTurn = (m: ChatMount, sequenceNumber: number) =>
    m.store.apply({ ...event, type: 'session:turn_started', sequenceNumber });
  const finishTurn = (m: ChatMount, sequenceNumber: number, stopReason: 'stop' | 'aborted') =>
    m.store.apply({
      ...event,
      type: 'session:turn_completed',
      sequenceNumber,
      stopReason,
      tokensUsed: { input: 0, output: 0 },
    });

  it.each(cellsOf(({ size }) => size.rows >= 24))(
    'keeps the waiting status and auto disclosure together in $renderer color=$color $size.cols×$size.rows',
    async (variant) => {
      const { m } = await mount(host, variant);
      try {
        m.store.setMode('auto');
        queueDraft(m.store, 'first pending', [], true);
        queueDraft(m.store, 'second pending', [], true);
        m.store.updateQueue(stopAndContinueQueue);
        await vi.waitFor(() => {
          expect(m.text()).toContain('continuing after stop');
          expect(m.text()).toMatch(/auto (unasked|can continue without asking)/u);
        });
        m.store.updateQueue((queue) => claimQueued(settleQueueTurn(queue, true), false));
        await vi.waitFor(() => {
          expect(m.text()).toContain('preparing to send');
          expect(m.text()).toMatch(/auto (unasked|can continue without asking)/u);
        });
        m.store.updateQueue((queue) =>
          queue.release === undefined ? queue : beginQueuedTurn(queue, queue.release),
        );
        startTurn(m, 10);
        queueDraft(m.store, 'added during preparation', [], true);
        await vi.waitFor(() => {
          const text = m.text();
          expect(text).toContain(
            variant.color ? '2 preparing to send · 1 waiting' : '2 preparing to send | 1 waiting',
          );
          expect(text).toContain('first pending');
          expect(text).toContain('added during preparation');
          expect(text).toContain('Esc pauses the queue');
          expect(text).not.toContain('Esc stop & continue');
          expect(text).toMatch(/auto (unasked|can continue without asking)/u);
        });
      } finally {
        m.unmount();
      }
    },
  );

  it.each([
    ['alt', true],
    ['inline', true],
    ['alt', false],
    ['inline', false],
  ] as const)(
    'keeps waiting messages recoverable at the session cap in %s (known cap %s)',
    async (renderer, proactive) => {
      const { m } = await mount(host, { ...ALT, renderer, size: { cols: 80, rows: 24 } });
      try {
        let reached = false;
        if (proactive) m.store.bindSessionTurnCap(() => (reached ? 50 : undefined));
        startTurn(m, 10);
        queueDraft(m.store, 'first waiting', [], true);
        queueDraft(m.store, 'second waiting', [], true);
        reached = true;
        m.store.apply({
          ...event,
          type: 'session:turn_completed',
          sequenceNumber: 11,
          stopReason: proactive ? 'stop' : 'error',
          tokensUsed: { input: 0, output: 0 },
          ...(proactive
            ? {}
            : {
                error: {
                  code: 'turn_limit',
                  message: 'session reached its hard cap of 50 turns',
                  retryable: false,
                },
              }),
        });
        await vi.waitFor(() => {
          const text = m.text();
          expect(text).toContain('Turn limit 50 reached');
          if (!proactive) expect(text).toContain('Session turn limit reached (limit 50)');
          expect(text).toContain('Up take back');
          expect(text).not.toContain('Enter send waiting');
        });
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual([]);
        expect(m.store.getSnapshot().queue.items.map(({ text }) => text)).toEqual([
          'first waiting',
          'second waiting',
        ]);
        m.key('\x1b[A');
        await vi.waitFor(() => expect(m.store.getSnapshot().queue.items).toHaveLength(1));
        m.key('\r');
        await m.settle();
        expect(m.text()).toMatch(/[›>] second waiting/u);
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    },
  );

  it.each(['alt', 'inline'] as const)(
    'sends one turn with all waiting messages after the composer stop in %s',
    async (renderer) => {
      const batch = 'first follow-up\n\nsecond follow-up';
      const stop = renderer === 'inline' ? '\x1b[27;1:1u' : '\x1b';
      const repeat = renderer === 'inline' ? '\x1b[27;1:2u' : '\x1b';
      let finishFirstTurn = (): void => {};
      const firstTurn = new Promise<void>((resolve) => {
        finishFirstTurn = resolve;
      });
      const questionStop = new AbortController();
      const { m, onAbort } = await mount(
        host,
        { renderer, color: false, size: { cols: 80, rows: 24 } },
        undefined,
        {},
        (message) => (message === batch ? firstTurn : Promise.resolve()),
      );
      try {
        startTurn(m, 10);
        await m.typeLine('first follow-up');
        await m.typeLine('second follow-up');
        m.key('unsent draft ');
        await m.settle();
        m.key('@');
        await vi.waitFor(() => expect(m.text()).toContain('README.md'));
        m.key('\x1b[B');
        await m.settle();
        m.key('\r');
        await vi.waitFor(() => {
          expect(m.text()).toContain('@README.md');
          expect(m.text()).toContain('2 messages waiting');
          expect(m.text()).toContain('Esc stop & continue');
          expect(m.text()).toContain('[Ctrl+C] stop, pause & arm');
          expect(m.text()).not.toMatch(/1\s+first follow-up/u);
        });
        m.key(stop);
        await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
        expect(m.submitted).toEqual([]);
        finishTurn(m, 11, 'aborted');
        await vi.waitFor(() => expect(m.submitted).toEqual([batch]));
        startTurn(m, 12);
        const question = m.store.requestQuestion(
          {
            questions: [
              {
                header: 'Pick',
                question: 'Continue?',
                multiSelect: false,
                options: [
                  { label: 'One', description: 'First choice' },
                  { label: 'Two', description: 'Second choice' },
                ],
              },
            ],
          },
          questionStop.signal,
        );
        const questionRejected = expect(question).rejects.toThrow();
        await vi.waitFor(() => expect(m.store.getSnapshot().question).toBeDefined());
        if (renderer === 'inline') {
          m.key('\x1b[D');
          await m.settle();
        }
        m.key(repeat);
        await m.settle();
        expect(onAbort).toHaveBeenCalledOnce();
        expect(m.store.getSnapshot().question).toBeDefined();
        questionStop.abort();
        await questionRejected;
        finishTurn(m, 13, 'stop');
        finishFirstTurn();
        m.key(repeat);
        await m.settle();
        expect(m.submitted).toEqual([batch]);
        expect(m.text()).toContain('unsent draft @README.md');
        expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      } finally {
        questionStop.abort();
        finishFirstTurn();
        m.unmount();
      }
    },
  );

  it('withholds automatic naming while a draft remains across a queued turn', async () => {
    const { m } = await mount(host, ALT);
    try {
      await vi.waitFor(() => expect(m.store.titleInputIdle?.()).toBe(true));
      startTurn(m, 10);
      await m.typeLine('Fix CI');
      m.key('third unsent draft');
      await vi.waitFor(() => expect(m.text()).toContain('third unsent draft'));
      finishTurn(m, 11, 'stop');
      await vi.waitFor(() => expect(m.submitted).toEqual(['Fix CI']));
      expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      expect(m.store.titleInputIdle?.()).toBe(false);
      expect(m.text()).toContain('third unsent draft');
    } finally {
      m.unmount();
    }
  });

  it.each(['normal completion', 'manual resume'] as const)(
    'sends one waiting turn on %s',
    async (trigger) => {
      const { m, onAbort } = await mount(host, ALT);
      try {
        startTurn(m, 10);
        await m.typeLine('prepare the report');
        await m.typeLine('show only totals');
        if (trigger === 'manual resume') {
          m.key('\x03');
          await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
          finishTurn(m, 11, 'aborted');
          await m.settle();
          expect(m.submitted).toEqual([]);
          expect(m.store.getSnapshot().queue.items).toHaveLength(2);
          m.key('\x1b[D');
          await vi.waitFor(() => expect(m.text()).toContain('Enter send waiting'));
          m.key('\r');
        } else {
          finishTurn(m, 11, 'stop');
        }
        await vi.waitFor(() =>
          expect(m.submitted).toEqual(['prepare the report\n\nshow only totals']),
        );
        expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      } finally {
        m.unmount();
      }
    },
  );

  it('keeps pending messages paused when a question owns the stop', async () => {
    const { m, onAbort } = await mount(host, ALT);
    try {
      const abort = new AbortController();
      onAbort.mockImplementation(() => abort.abort());
      startTurn(m, 10);
      await m.typeLine('waiting for the question');
      const answer = m.store.requestQuestion(
        {
          questions: [
            {
              header: 'Pick',
              question: 'Choose?',
              multiSelect: false,
              options: [
                { label: 'One', description: 'First choice' },
                { label: 'Two', description: 'Second choice' },
              ],
            },
          ],
        },
        abort.signal,
      );
      const rejected = expect(answer).rejects.toThrow();
      await vi.waitFor(() => expect(m.store.getSnapshot().question).toBeDefined());
      m.key('\x1b');
      await rejected;
      await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
      finishTurn(m, 11, 'aborted');
      await m.settle();
      expect(m.submitted).toEqual([]);
      expect(m.store.getSnapshot().queue.paused).toBe(true);
    } finally {
      m.unmount();
    }
  });

  it.each(['prefix', 'remove'] as const)(
    'drops stale %s keys when the head changes',
    async (kind) => {
      const { m, onAbort } = await mount(host, ALT);
      try {
        startTurn(m, 10);
        await m.typeLine('first pending');
        await m.typeLine('second pending');
        m.key('draft');
        await vi.waitFor(() => {
          expect(m.text()).toContain('> draft');
          expect(m.text()).toContain('[Ctrl+X] [q] Queue');
        });
        m.key('\x18qd');
        await m.settle();
        expect(m.store.getSnapshot().queue.items).toHaveLength(2);
        expect(m.text()).not.toMatch(/draft[qd]/u);
        m.key(kind === 'prefix' ? '\x18' : '\x18q');
        await vi.waitFor(() =>
          expect(m.text()).toContain(
            kind === 'prefix' ? '[q] Queue | Esc back' : '[d] Remove message',
          ),
        );
        const head = m.store.getSnapshot().queue.items[0];
        if (head === undefined) throw new Error('Expected the displayed pending message');
        m.store.updateQueue((queue) => removeQueuedHead(queue, head));
        m.key(kind === 'prefix' ? 'q' : 'd');
        await m.settle();
        expect(m.store.getSnapshot().queue.items.map((item) => item.text)).toEqual([
          'second pending',
        ]);
        expect(m.text()).not.toMatch(/draft[qd]/u);
        expect(onAbort).not.toHaveBeenCalled();
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    },
  );

  it.each(['prefix', 'remove'] as const)(
    'keeps a held Escape from stopping the answer after closing %s',
    async (kind) => {
      const { m, onAbort } = await mount(host, ALT);
      try {
        startTurn(m, 10);
        await m.typeLine('waiting message');
        m.key(kind === 'prefix' ? '\x18' : '\x18q');
        await vi.waitFor(() => expect(m.store.getSnapshot().queueControls?.kind).toBe(kind));
        m.key('\x1b');
        await vi.waitFor(() => expect(m.store.getSnapshot().queueControls).toBeUndefined());
        m.key('\x1b');
        await m.settle();
        expect(onAbort).not.toHaveBeenCalled();
        expect(m.submitted).toEqual([]);
        expect(m.store.getSnapshot().queue.continueAfterStop).toBeUndefined();
      } finally {
        m.unmount();
      }
    },
  );

  it('offers removal only when the focused preview contains visible message text', async () => {
    const { m } = await mount(host, { ...ALT, size: { cols: 80, rows: 24 } });
    try {
      startTurn(m, 10);
      await m.typeLine('─'.repeat(80) + 'first pending');
      await m.typeLine('\u2800');
      m.key('\x18q');
      await vi.waitFor(() => {
        expect(m.text()).toContain('first pending');
        expect(m.text()).toContain('[d] Remove message');
      });
      await m.settle();
      m.key('d');
      await vi.waitFor(() => expect(m.store.getSnapshot().queue.items).toHaveLength(1));
      m.key('\x18q');
      await vi.waitFor(() => {
        expect(m.text()).toContain('Preview unavailable');
        expect(m.text()).toContain('Esc back');
        expect(m.text()).not.toContain('[d] Remove message');
      });
      await m.settle();
      m.key('\x1b[100;1:1u');
      await m.settle();
      m.key('\x1b');
      await vi.waitFor(() => expect(m.store.getSnapshot().queueControls).toBeUndefined());
      m.key('\x1b[100;1:2u');
      await m.settle();
      expect(m.text()).not.toMatch(/> d/u);
      expect(m.store.getSnapshot().queue.items.map((item) => item.text)).toEqual(['\u2800']);
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  });

  it('keeps a reported repeat of the removal key out of the draft after typing', async () => {
    const { m } = await mount(host, ALT);
    try {
      startTurn(m, 10);
      await m.typeLine('first pending');
      await m.typeLine('second pending');
      m.key('\x18q');
      await vi.waitFor(() => expect(m.text()).toContain('[d] Remove message'));
      await m.settle();
      m.key('\x1b[100;1:1u');
      await vi.waitFor(() => expect(m.store.getSnapshot().queue.items).toHaveLength(1));
      m.key('draft');
      await vi.waitFor(() => expect(m.text()).toContain('> draft'));
      m.key('\x1b[100;1:2u');
      await m.settle();
      expect(m.text()).not.toContain('draftd');
      m.key('\x1b[100;1:1u');
      await vi.waitFor(() => expect(m.text()).toContain('> draftd'));
    } finally {
      m.unmount();
    }
  });

  it('pauses on a legacy double-Escape chunk that is indistinguishable from Alt+Escape', async () => {
    const { m, onAbort } = await mount(host, ALT);
    try {
      startTurn(m, 10);
      await m.typeLine('waiting message');
      m.key('\x1b\x1b');
      await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
      finishTurn(m, 11, 'aborted');
      await m.settle();
      expect(m.submitted).toEqual([]);
      expect(m.store.getSnapshot().queue.paused).toBe(true);
    } finally {
      m.unmount();
    }
  });

  it('keeps the file picker dismissal from stopping the answer on a held Escape', async () => {
    const { m, onAbort } = await mount(host, ALT);
    try {
      startTurn(m, 10);
      await m.typeLine('waiting message');
      m.key('@');
      await vi.waitFor(() => expect(m.text()).toContain('README.md'));
      m.key('\x1b');
      await vi.waitFor(() => expect(m.text()).not.toContain('README.md'));
      m.key('\x1b');
      await m.settle();
      expect(onAbort).not.toHaveBeenCalled();
      expect(m.text()).toContain('> @');
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  });

  it('keeps a reported Escape repeat from closing a later report popup', async () => {
    const { m } = await mount(host, ALT);
    try {
      queueDraft(m.store, 'waiting message', [], true);
      m.store.updateQueue(pauseQueue);
      await vi.waitFor(() => expect(m.text()).toContain('[Ctrl+X] [q] Queue'));
      m.key('\x18q');
      await vi.waitFor(() => expect(m.text()).toContain('[d] Remove message'));
      m.key('\x1b[27;1:1u');
      await vi.waitFor(() => expect(m.store.getSnapshot().queueControls).toBeUndefined());
      expect(m.popups.openForUser(testReportPopup('chat')).opened).toBe(true);
      await m.settle();
      m.key('\x1b[27;1:2u');
      await m.settle();
      expect(m.popups.getSnapshot().open).toBe(true);
      m.key('\x1b[27;1:1u');
      await vi.waitFor(() => expect(m.popups.getSnapshot().open).toBe(false));
    } finally {
      m.unmount();
    }
  });

  it('keeps a reported interrupt repeat in its dismissed queue view', async () => {
    const { m, onAbort } = await mount(host, ALT);
    try {
      startTurn(m, 10);
      await m.typeLine('waiting message');
      m.key('\x18q');
      await vi.waitFor(() => expect(m.text()).toContain('[d] Remove message'));
      m.key('\x1b[99;5:1u');
      await vi.waitFor(() => expect(m.store.getSnapshot().queueControls).toBeUndefined());
      m.key('\x1b[99;5:2u');
      await m.settle();
      expect(onAbort).not.toHaveBeenCalled();
      m.key('\x1b[99;5:1u');
      await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
      expect(m.store.getSnapshot().queue.paused).toBe(true);
    } finally {
      m.unmount();
    }
  });
});

it('gives the Home queue controls the first Escape during a transcript selection', async () => {
  const { m } = await mount('chat', ALT);
  try {
    m.store.appendUser('Select this piece of chat');
    queueDraft(m.store, 'pending while idle', [], true);
    m.store.updateQueue(pauseQueue);
    await vi.waitFor(() => expect(m.text()).toContain('[Ctrl+X] [q] Queue'));
    await m.settle();
    const row = m.frame().findLastIndex((line) => line.includes('Select this piece of chat')) + 1;
    expect(row).toBeGreaterThan(0);
    m.key(`\x1b[<0;1;${row}M`);
    await m.settle();
    m.key('\x18q');
    await vi.waitFor(() => expect(m.text()).toContain('[d] Remove message'));
    m.key('\x1b');
    await vi.waitFor(() => expect(m.store.getSnapshot().queueControls).toBeUndefined());
    expect(m.store.getSnapshot().queue.items).toHaveLength(1);
    expect(m.submitted).toEqual([]);
  } finally {
    m.unmount();
  }
});

it.each(['alt', 'inline'] as const)(
  'invalidates a removal frame at a row-only resize in standalone %s',
  async (renderer) => {
    const { m } = await mount('standalone-chat', {
      renderer,
      color: false,
      size: { cols: 80, rows: 24 },
    });
    try {
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 10,
        timestamp: new Date().toISOString(),
      });
      await m.typeLine('first pending');
      await m.typeLine('second pending');
      m.key('\x18q');
      await vi.waitFor(() => expect(m.text()).toContain('[d] Remove message'));
      await m.settle();
      m.resize(80, 23);
      m.key('d');
      await m.settle();
      expect(m.store.getSnapshot().queue.items.map((item) => item.text)).toEqual([
        'first pending',
        'second pending',
      ]);
    } finally {
      m.unmount();
    }
  },
);

/**
 * A key that moves by a word: back from the end of `one two` to the start of `two` (where the `X` lands), and forward again past it (where the `Y`
 * lands), so each press moved by exactly one word and in its own direction.
 */
async function checkWordMotion(host: Host, id: 'wordMotion' | 'wordMotionAlt'): Promise<void> {
  const { m } = await mount(host, ALT);
  try {
    m.key('one two');
    await m.settle();
    pressAll(m, id, 0);
    await m.settle();
    m.key('X');
    await m.settle();
    pressAll(m, id, 1);
    await m.settle();
    m.key('Y');
    await m.settle();
    pressAll(m, 'send');
    await vi.waitFor(() => expect(m.submitted).toEqual(['one XtwoY']));
  } finally {
    m.unmount();
  }
}

/** Each key's check: what its verb says, on a chat that has it. The table must name every key of the data module. */
const CHECKS: Readonly<Record<Id, (host: Host) => Promise<void>>> = {
  send: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('hello');
      await m.settle();
      pressAll(m, 'send');
      await vi.waitFor(() => expect(m.submitted).toEqual(['hello']));
      // `or run the command`: a typed command goes the same way.
      m.key('/mode');
      await m.settle();
      pressAll(m, 'send');
      await vi.waitFor(() => expect(m.submitted).toEqual(['hello', '/mode']));
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 10,
        timestamp: '2026-11-25T00:00:00.000Z',
      });
      await m.typeLine('next draft');
      await vi.waitFor(() => expect(m.store.getSnapshot().queue.items).toHaveLength(1));
      expect(m.submitted).toEqual(['hello', '/mode']);
      m.store.apply({
        type: 'session:turn_completed',
        sessionId: 'matrix-session',
        sequenceNumber: 11,
        timestamp: '2026-11-25T00:00:01.000Z',
        stopReason: 'stop',
        tokensUsed: { input: 0, output: 0 },
      });
      await vi.waitFor(() => expect(m.submitted).toEqual(['hello', '/mode', 'next draft']));
    } finally {
      m.unmount();
    }
  },
  queueRecall: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 10,
        timestamp: '2026-11-25T00:00:00.000Z',
      });
      await m.typeLine('first item');
      await m.typeLine('newest item');
      pressAll(m, 'queueRecall');
      await vi.waitFor(() => {
        expect(m.store.getSnapshot().queue.items.map((item) => item.text)).toEqual(['first item']);
        expect(m.text()).toContain('newest item');
      });
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  inspectActivity: async (host) => {
    const inline = createInlineWorkflowActivity({ now: () => 2 });
    const stop = vi.fn();
    const activity = createDelegationsActivityPort(
      { list: () => [], result: () => ({ status: 'refused', reason: 'unknown' }), stop },
      inline,
    );
    const m =
      host === 'chat'
        ? await mountHostedChat(ALT, { reports: { surface: 'home-chat', activity } })
        : mountStandaloneChat(ALT, { reports: { surface: 'standalone-chat', activity } });
    try {
      await m.settle();
      inline.start({ id: 'reading', workflowId: 'read-sample', startedAt: 1, stop });
      m.key('draft');
      await m.settle();
      pressAll(m, 'inspectActivity');
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
      m.key('\u001b');
      await vi.waitFor(() => expect(m.popupFrame()).toBeUndefined());
      await vi.waitFor(() => expect(m.text()).toContain('draft'));
      expect(m.submitted).toEqual([]);
      expect(stop).not.toHaveBeenCalled();
    } finally {
      m.unmount();
    }
  },
  preferences: async (host) => {
    const operator = operatorSettingsPortFor();
    const settings = { operator, announce: () => {} };
    const m =
      host === 'chat'
        ? await mountHostedChat(ALT, { settings: { ...settings, surface: 'home-chat' } })
        : mountStandaloneChat(ALT, { settings: { ...settings, surface: 'standalone-chat' } });
    try {
      await m.settle();
      queueDraft(m.store, 'still waiting', [], true);
      m.store.updateQueue(pauseQueue);
      const previous = m.store.getSnapshot().queue;
      m.key('draft');
      await m.settle();
      pressAll(m, 'preferences');
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('operator-settings'));
      m.key('\u001b');
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBeUndefined());
      await vi.waitFor(() => expect(m.text()).toContain('draft'));
      expect(m.store.getSnapshot().queue).toBe(previous);
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  rename: async (host) => {
    for (const waiting of [true, false]) {
      let size = { cols: 80, rows: 24 };
      const variant = { ...ALT, size };
      let resized = () => {};
      const m =
        host === 'chat'
          ? await mountHostedChat(variant, {
              hosted: {
                home: {
                  getSize: () => size,
                  subscribeResize: (notify) => {
                    resized = notify;
                    return () => {
                      resized = () => {};
                    };
                  },
                },
              },
            })
          : mountStandaloneChat(variant, {});
      await m.settle();
      const resize = (cols: number) => {
        size = { cols, rows: 24 };
        m.resize(cols, size.rows);
        resized();
      };
      try {
        const launch = vi.fn();
        m.store.bindRenameChat(launch);
        if (waiting) {
          queueDraft(m.store, 'still waiting', [], true);
          m.store.updateQueue(pauseQueue);
        }
        const previous = m.store.getSnapshot().queue;
        m.key('review 仕様');
        m.key('\x1b[D');
        await m.settle();
        pressAll(m, 'rename', 0);
        await vi.waitFor(() => expect(m.text()).toContain('[r] Rename chat'));
        resize(81);
        await m.settle();
        expect(m.store.getSnapshot().queueControls).toBeUndefined();
        pressAll(m, 'rename', 1);
        await m.settle();
        expect(launch).not.toHaveBeenCalled();
        expect(m.text()).toContain('review 仕様');
        resize(80);
        await m.settle();
        pressAll(m, 'rename', 0);
        await vi.waitFor(() => expect(m.text()).toContain('[r] Rename chat'));
        pressAll(m, 'rename', 1);
        await m.settle();
        expect(launch).toHaveBeenCalledExactlyOnceWith('/rename');
        await m.settle();
        m.key('A');
        await vi.waitFor(() => expect(m.text()).toContain('review 仕A様'));
        m.key('\x18r');
        await m.settle();
        expect(launch).toHaveBeenCalledTimes(2);
        expect(m.store.getSnapshot().queue).toBe(previous);
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    }
  },
  queueManage: async (host) => {
    const { m, onAbort } = await mount(host, { ...ALT, size: { cols: 80, rows: 24 } });
    try {
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 10,
        timestamp: '2026-12-02T00:00:00.000Z',
      });
      await m.typeLine('\nremove this');
      await m.typeLine('keep this');
      m.key('my draft');
      await m.settle();
      await vi.waitFor(() => expect(m.text()).toContain('[Ctrl+X] [q] Queue'));
      pressAll(m, 'queueManage', 0);
      await vi.waitFor(() => expect(m.text()).toContain('[q] Queue | Esc back'));
      pressAll(m, 'queueManage', 1);
      await vi.waitFor(() => {
        expect(m.text()).toContain('[d] Remove message | Esc back');
        expect(m.text()).toContain('remove this');
        expect(m.text()).not.toContain('Esc stops the turn');
      });
      await m.settle();
      m.key('d');
      await vi.waitFor(() => {
        expect(m.store.getSnapshot().queue.items.map((item) => item.text)).toEqual(['keep this']);
        expect(m.text()).toContain(
          'Message removed | [Ctrl+C] stop, pause & arm | Esc stop & continue',
        );
      });
      m.key('dd');
      await m.settle();
      expect(m.text()).toContain('my draft');
      expect(m.text()).not.toContain('my draftd');
      expect(m.submitted).toEqual([]);
      expect(onAbort).not.toHaveBeenCalled();
    } finally {
      m.unmount();
    }
  },
  newline: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('a');
      await m.settle();
      pressAll(m, 'newline');
      m.key('b');
      await m.settle();
      // The line break is in what is sent: one message of two lines, and nothing was sent by the key itself.
      expect(m.submitted).toEqual([]);
      m.key('\r');
      await vi.waitFor(() => expect(m.submitted).toEqual(['a\nb']));
    } finally {
      m.unmount();
    }
  },
  history: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('earlier question');
      await m.settle();
      pressAll(m, 'send');
      await vi.waitFor(() => expect(m.submitted).toEqual(['earlier question']));
      await m.settle();
      expect(m.text()).not.toContain('earlier question');
      // `↑` on the first line brings back what was sent, and `↓` goes forward again to the empty prompt.
      pressAll(m, 'history', 0);
      await m.until(() => m.text().includes('earlier question'));
      expect(m.text()).toContain('earlier question');
      expect(m.submitted).toEqual(['earlier question']);
      pressAll(m, 'history', 1);
      await m.until(() => !m.text().includes('earlier question'));
      expect(m.text()).not.toContain('earlier question');
    } finally {
      m.unmount();
    }
  },
  lineEdges: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('abc');
      await m.settle();
      // One key at a time: bytes written together reach the terminal's reader as one chunk, which is text.
      pressAll(m, 'lineEdges', 0);
      await m.settle();
      m.key('X');
      await m.settle();
      pressAll(m, 'lineEdges', 1);
      await m.settle();
      m.key('Y');
      await m.settle();
      pressAll(m, 'send');
      // The start of the line took the `X`, and the end of the line took the `Y`.
      await vi.waitFor(() => expect(m.submitted).toEqual(['XabcY']));
    } finally {
      m.unmount();
    }
  },
  lineEdgeKeys: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('abc');
      await m.settle();
      pressAll(m, 'lineEdgeKeys', 0);
      await m.settle();
      m.key('X');
      await m.settle();
      pressAll(m, 'lineEdgeKeys', 1);
      await m.settle();
      m.key('Y');
      await m.settle();
      pressAll(m, 'send');
      // The start of the line took the `X`, and the end of the line took the `Y`.
      await vi.waitFor(() => expect(m.submitted).toEqual(['XabcY']));
    } finally {
      m.unmount();
    }
  },
  wordMotion: async (host) => {
    await checkWordMotion(host, 'wordMotion');
  },
  wordMotionAlt: async (host) => {
    await checkWordMotion(host, 'wordMotionAlt');
  },
  deleteWord: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('one two');
      await m.settle();
      pressAll(m, 'deleteWord');
      await m.settle();
      m.key('X');
      await m.settle();
      pressAll(m, 'send');
      // Only the word before the cursor went.
      await vi.waitFor(() => expect(m.submitted).toEqual(['one X']));
    } finally {
      m.unmount();
    }
  },
  deleteToStart: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('abcdef');
      await m.settle();
      m.key(LEFT.repeat(3));
      await m.settle();
      pressAll(m, 'deleteToStart');
      await m.settle();
      pressAll(m, 'send');
      // What was before the cursor went, what was after it stayed.
      await vi.waitFor(() => expect(m.submitted).toEqual(['def']));
    } finally {
      m.unmount();
    }
  },
  deleteToEnd: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('abcdef');
      await m.settle();
      m.key(LEFT.repeat(3));
      await m.settle();
      pressAll(m, 'deleteToEnd');
      await m.settle();
      pressAll(m, 'send');
      // What was after the cursor went, what was before it stayed.
      await vi.waitFor(() => expect(m.submitted).toEqual(['abc']));
    } finally {
      m.unmount();
    }
  },
  commands: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      pressAll(m, 'commands');
      await m.until(() => m.text().includes('Enter run'));
      expect(m.text()).toContain('Enter run');
      m.key('\u001b');
      // A lone `Esc` is told from the start of a key sequence after a short wait of the terminal's own, so this waits in real time.
      await vi.waitFor(() => expect(m.text()).not.toContain('Enter run'), {
        timeout: 30_000,
        interval: 15,
      });
      // From an empty prompt only: with something typed, `/` is a character of the message.
      m.key('a');
      await m.settle();
      pressAll(m, 'commands');
      await m.settle();
      expect(m.text()).not.toContain('Enter run');
      m.key('\r');
      await vi.waitFor(() => expect(m.submitted).toEqual(['a/']));
    } finally {
      m.unmount();
    }
  },
  files: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      pressAll(m, 'files');
      await m.until(() => m.text().includes('README.md'));
      expect(m.text()).toContain('README.md');
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  search: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      pressAll(m, 'search');
      await m.until(() => /search/iu.test(m.text()));
      expect(m.text()).toMatch(/search/iu);
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  mode: async (host) => {
    const { m, onModeChange } = await mount(host, ALT);
    try {
      const was = m.store.getSnapshot().mode;
      pressAll(m, 'mode');
      await vi.waitFor(() => expect(onModeChange).toHaveBeenCalledOnce());
      expect(onModeChange).toHaveBeenCalledWith(nextMode(was), 'cycle');
    } finally {
      m.unmount();
    }
  },
  thinking: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      expect(m.store.getSnapshot().reasoningVisible).toBe(false);
      pressAll(m, 'thinking');
      await vi.waitFor(() => expect(m.store.getSnapshot().reasoningVisible).toBe(true));
      pressAll(m, 'thinking');
      await vi.waitFor(() => expect(m.store.getSnapshot().reasoningVisible).toBe(false));
    } finally {
      m.unmount();
    }
  },
  stop: async (host) => {
    const { m, onAbort } = await mount(host, ALT);
    try {
      // Idle, `Esc` stops nothing: it asks no turn to stop.
      pressAll(m, 'stop');
      await m.settle();
      expect(onAbort).not.toHaveBeenCalled();
      m.store.apply({
        type: 'session:turn_started',
        sessionId: 'matrix-session',
        sequenceNumber: 1,
        timestamp: '2026-11-25T00:00:00.000Z',
      });
      await m.settle();
      pressAll(m, 'stop');
      await vi.waitFor(() => expect(onAbort).toHaveBeenCalledOnce());
      // `keep the chat`: nothing ended it.
      expect(m.submitted).not.toContain('/cancel');
    } finally {
      m.unmount();
    }
  },
  scroll: async (host) => {
    const { m } = await mount(host, ALT, LONG);
    try {
      await m.until(() => m.text().includes('answer 39'));
      expect(m.text()).toContain('answer 39');
      // PgUp moves back through the conversation until the first turn is on screen, and PgDn brings the last one back.
      for (let page = 0; page < 12; page += 1) {
        pressAll(m, 'scroll', 0);
        await m.settle();
      }
      expect(m.text()).toContain('question 0 ');
      expect(m.text()).not.toContain('answer 39');
      for (let page = 0; page < 12; page += 1) {
        pressAll(m, 'scroll', 1);
        await m.settle();
      }
      expect(m.text()).toContain('answer 39');
      // `the full-screen view`: the inline view keeps the terminal's own scrollback, and these keys scroll nothing there.
      const inline = await mount(host, { ...ALT, renderer: 'inline' }, LONG);
      try {
        const shown = inline.m.text();
        for (let page = 0; page < 6; page += 1) {
          pressAll(inline.m, 'scroll', 0);
          await inline.m.settle();
        }
        expect(inline.m.text()).toBe(shown);
      } finally {
        inline.m.unmount();
      }
    } finally {
      m.unmount();
    }
  },
  wheel: async (host) => {
    const { m } = await mount(host, ALT, LONG);
    try {
      await m.until(() => m.text().includes('answer 39'));
      // Wheel up moves back through the conversation to the first turn, and wheel down brings the last one back.
      for (let notch = 0; notch < 40; notch += 1) {
        pressAll(m, 'wheel', 0);
        await m.settle();
      }
      expect(m.text()).toContain('question 0 ');
      expect(m.text()).not.toContain('answer 39');
      for (let notch = 0; notch < 40; notch += 1) {
        pressAll(m, 'wheel', 1);
        await m.settle();
      }
      expect(m.text()).toContain('answer 39');
      // The reports were consumed: none of their bytes were typed into the prompt.
      expect(m.text()).not.toContain('<64;');
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  select: async (host) => {
    const copied: string[] = [];
    const { m } = await mount(host, ALT, LONG, {
      clipboard: (text) => {
        copied.push(text);
        return { kind: 'written', characters: text.length };
      },
    });
    try {
      await m.until(() => m.text().includes('answer 39'));
      // The header takes the rows above the viewport (ADR-0146 §4): the second row OF THE VIEWPORT is the one the presses are on. The copy is
      // the row's CONTENT, right of the grid's margin (MVP-11 unit 9, OQ9): the press at its first column lands in the margin and clamps.
      const row = (m.text().split('\n')[CHAT_HEADER_ROWS + 1] ?? '')
        .slice(chatGrid(ALT.size.cols).margin)
        .trimEnd();
      expect(row).toMatch(/question|answer/u);
      // Press at the start of the second row, drag past its end, release: the whole of that row is what was copied.
      for (const press of CHAT_KEYS.select.presses) {
        m.key(bytesOf(press));
        await m.settle();
      }
      await vi.waitFor(() => expect(copied.map((text) => text.trimEnd())).toEqual([row]));
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  suspend: async (host) => {
    const onSuspend = vi.fn();
    const { m } = await mount(host, ALT, undefined, { onSuspend });
    try {
      m.key('draft');
      await m.settle();
      pressAll(m, 'suspend');
      await vi.waitFor(() => expect(onSuspend).toHaveBeenCalledOnce());
      // It is the shell's job control, not text and not a message: the draft is as it was, and nothing was sent.
      expect(m.text()).toContain('draft');
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
  interrupt: async (host) => {
    const { m } = await mount(host, ALT);
    try {
      m.key('draft text');
      await m.until(() => m.text().includes('draft text'));
      pressAll(m, 'interrupt');
      expect(await m.until(() => m.text().includes('Discard this draft?'))).toBe(true);
      pressAll(m, 'interrupt');
      expect(await m.until(() => m.text().includes('draft text'))).toBe(true);
      expect(m.submitted).toEqual([]);
    } finally {
      m.unmount();
    }
  },
};

describe('every key `/help` lists for a chat does what its verb says', () => {
  it('has a check for every key of the data module, and none for a key that is not in it', () => {
    expect(Object.keys(CHECKS).sort()).toEqual(Object.keys(CHAT_KEYS).sort());
  });

  it('says exactly these words for exactly these keys, in this order (a verb changed to say something else is a decision, not a drift)', () => {
    expect(Object.entries(CHAT_KEYS).map(([id, key]) => [id, key.keys, key.verb])).toEqual([
      [
        'send',
        'Enter',
        'queue a plain draft during work. When idle, send the draft, run the command, or send waiting messages together from an empty prompt',
      ],
      ['queueRecall', '↑', 'from an empty draft, take the last queued message back to edit it'],
      ['inspectActivity', 'Ctrl+↓', 'inspect work without losing a draft or answering a card'],
      ['preferences', 'Ctrl+P', 'open Settings while idle and keep your draft'],
      ['rename', 'Ctrl+X then r', 'rename this chat while idle and keep your draft'],
      [
        'queueManage',
        'Ctrl+X then q',
        'open the waiting message controls to remove the shown message',
      ],
      ['newline', 'Shift+Enter / Ctrl+J', 'add a line to what you are typing'],
      [
        'history',
        '↑/↓',
        'recall what you sent before, from the first or the last line of the prompt; when this chat has work, ↓ on an empty prompt opens its work sheet',
      ],
      ['lineEdges', 'Ctrl+A/Ctrl+E', 'move to the start or the end of the line'],
      ['lineEdgeKeys', 'Home/End', 'move to the start or the end of the line'],
      ['wordMotion', 'Ctrl+←/Ctrl+→', 'move back or forward by one word'],
      ['wordMotionAlt', 'Alt+B/Alt+F', 'move back or forward by one word'],
      ['deleteWord', 'Ctrl+W', 'delete the word before the cursor'],
      ['deleteToStart', 'Ctrl+U', 'delete from the cursor back to the start of the line'],
      ['deleteToEnd', 'Ctrl+K', 'delete from the cursor to the end of the line'],
      ['commands', '/', 'the commands, from an empty prompt'],
      ['files', '@', 'attach a file by name, from the start of a word'],
      ['search', 'Ctrl+R', 'search the messages you sent before'],
      ['mode', 'Shift+Tab', 'change the mode, between turns'],
      ['thinking', 'Ctrl+T', 'show or hide the reasoning of the model'],
      ['stop', 'Esc', 'stop the running turn from the composer and continue with waiting messages'],
      ['scroll', 'PgUp/PgDn', 'scroll the conversation (the full-screen view)'],
      ['wheel', 'Mouse wheel', 'scroll the conversation (the full-screen view)'],
      ['select', 'Mouse drag', 'select text and copy it (the full-screen view)'],
      [
        'suspend',
        'Ctrl+Z',
        'send the chat to the background of the shell, where the system has job control',
      ],
      [
        'interrupt',
        'Ctrl+C',
        'stop and pause waiting messages. Press again within two seconds to leave and lose unsent work. Forced exit also loses it. When idle, review the draft or queue, or press twice when empty to leave',
      ],
    ]);
  });

  it('names each key once, with a verb that names no key (a key in a sentence is the legend builder’s token)', () => {
    const names = Object.values(CHAT_KEYS).map((key) => key.keys);
    expect(new Set(names).size).toBe(names.length);
    for (const key of Object.values(CHAT_KEYS)) {
      expect(key.presses.length).toBeGreaterThan(0);
      expect(key.verb).not.toMatch(/\b(?:Esc|Enter|Ctrl\+|Tab|PgUp|PgDn)\b/u);
    }
  });

  describe.each(['standalone-chat', 'chat'] as const)('in the %s host', (host) => {
    it.each(Object.keys(CHAT_KEYS) as Id[])('%s', async (id) => {
      await CHECKS[id](host);
    });
  });
});
