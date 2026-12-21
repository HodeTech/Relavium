import './force-color.js';

import { cleanup } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';

afterEach(cleanup);
const base = { sessionId: 'matrix-session', timestamp: '2026-12-21T00:00:01Z' };

async function start(host: string, color: boolean): Promise<ChatMount> {
  const variant = { renderer: 'alt' as const, color, size: { cols: 80, rows: 24 } };
  const mount = host === 'home' ? await mountHostedChat(variant) : mountStandaloneChat(variant);
  await mount.settle();
  mount.store.appendUser('A question here');
  mount.store.apply({ ...base, type: 'session:turn_started', sequenceNumber: 1 });
  return mount;
}

async function append(m: ChatMount, token: string, sequenceNumber = 2) {
  m.store.apply({ ...base, nodeId: 'n', type: 'agent:token', sequenceNumber, model: 'm', token });
  m.store.flush();
  await m.settle();
}

const lines = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => '- Line-' + String(i + 1).padStart(3, '0') + ' text that fills the buffer',
  ).join('\n');
const numbers = (m: ChatMount) => m.text().match(/Line-\d+/gu) ?? [];

describe.each(['home', 'standalone'])('streaming in %s', (host) => {
  it.each([true, false])(
    'keeps the same gap and position on completion (color %s)',
    async (color) => {
      const m = await start(host, color);
      try {
        await append(m, 'The first sentence');
        const row = () => m.frame().findIndex((line) => line.includes('The first sentence'));
        const live = row();
        expect(live, m.text()).toBe(
          m
            .frame()
            .findIndex(
              (line) =>
                line.includes('A question here') && line.trim().startsWith(color ? '›' : '>'),
            ) + 2,
        );
        m.store.apply({
          ...base,
          type: 'session:turn_completed',
          sequenceNumber: 3,
          stopReason: 'stop',
          tokensUsed: { input: 1, output: 1 },
        });
        await m.settle();
        expect(row()).toBe(live);
      } finally {
        m.unmount();
      }
    },
  );

  it.each([true, false])(
    'scrolls beyond the tail while tokens arrive (color %s)',
    async (color) => {
      const m = await start(host, color);
      try {
        await append(m, lines(190));
        const tail = numbers(m);
        expect(tail.at(-1)).toBe('Line-190');
        m.key('\x1b[<64;30;8M');
        await m.settle();
        const paused = numbers(m);
        expect(paused.at(-1), m.text()).toBe('Line-187');
        await append(m, '\n- Line-191 stream continues', 3);
        expect(numbers(m)).toEqual(paused);
        expect(m.text()).toContain('Ctrl+End');
        m.key('\x1b[5~');
        await m.settle();
        expect(numbers(m).at(-1)).toBe(paused[0]);
        m.key('\x1b[6~');
        await m.settle();
        expect(numbers(m)).toEqual(paused);
        m.key('\x1b[1;5H');
        await m.settle();
        expect(numbers(m)[0]).toBe('Line-001');
        expect(
          m.store.getSnapshot().state.transcript.some((entry) => entry.role === 'assistant'),
        ).toBe(false);
        m.key('\x1b[1;5F');
        await m.settle();
        expect(numbers(m).at(-1)).toBe('Line-191');
        await append(m, '\n- Line-192 still following', 4);
        expect(numbers(m).at(-1)).toBe('Line-192');
      } finally {
        m.unmount();
      }
    },
  );

  it('reads new rows as they arrive and resumes by wheeling to the end', async () => {
    const m = await start(host, false);
    try {
      await append(m, lines(90));
      const wheel = async (direction: 'up' | 'down') => {
        m.key(direction === 'up' ? '\x1b[<64;30;8M' : '\x1b[<65;30;8M');
        await m.settle();
      };
      await wheel('up');
      await append(m, '\n- Line-091\n- Line-092\n- Line-093\n- Line-094', 3);
      await wheel('down');
      expect(numbers(m).at(-1)).toBe('Line-090');
      await wheel('down');
      expect(numbers(m).at(-1)).toBe('Line-093');
      await wheel('down');
      expect(numbers(m).at(-1)).toBe('Line-094');
      await append(m, '\n- Line-095', 4);
      expect(numbers(m).at(-1)).toBe('Line-095');
      m.key('\x1b[5~');
      await m.settle();
      const paused = numbers(m);
      m.store.apply({
        ...base,
        type: 'session:turn_completed',
        sequenceNumber: 5,
        stopReason: 'stop',
        tokensUsed: { input: 1, output: 1 },
      });
      await m.settle();
      expect(numbers(m)[0]).toBe(paused[0]);
      m.key('\x1b[1;5F');
      await m.settle();
      expect(numbers(m).at(-1)).toBe('Line-095');
    } finally {
      m.unmount();
    }
  });

  it('keeps split controls out of scrollback and discards a pre-tool segment', async () => {
    const m = await start(host, false);
    try {
      await append(m, lines(90) + '\x1b]0;hidden-control');
      m.key('\x1b[1;5H');
      await m.settle();
      expect(numbers(m)[0]).toBe('Line-001');
      expect(m.text()).not.toContain('hidden-control');
      m.store.apply({
        ...base,
        type: 'agent:tool_call',
        sequenceNumber: 3,
        nodeId: 'n',
        model: 'm',
        toolId: 'read_file',
        toolInput: {},
      });
      await append(m, 'replacement segment\n'.repeat(210), 4);
      expect(m.text()).not.toContain('Line-001');
      m.key('\x1b[1;5F');
      await m.settle();
      expect(m.text()).toContain('replacement segment');
    } finally {
      m.unmount();
    }
  });
});
