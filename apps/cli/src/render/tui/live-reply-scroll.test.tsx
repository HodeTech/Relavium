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

async function start(
  host: string,
  color: boolean,
  copied?: string[],
  size = { cols: 80, rows: 24 },
): Promise<ChatMount> {
  const variant = { renderer: 'alt' as const, color, size };
  const clipboard = (text: string) => {
    copied?.push(text);
    return { kind: 'written' as const, characters: text.length };
  };
  const mount = await (host === 'home' ? mountHostedChat : mountStandaloneChat)(variant, {
    standalone: { clipboard },
    hosted: { home: { props: { clipboard } } },
  });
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
const tallList = () =>
  Array.from(
    { length: 64 },
    (_, i) => '- Line-' + String(i + 1).padStart(3, '0') + ' ' + 'line '.repeat(13),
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
      await append(m, 'Visible sentinel\x1b]0;hidden-control');
      expect(m.text()).toContain('Visible sentinel');
      expect(m.text()).not.toContain('hidden-control');
      await append(m, ' also hidden\x07 safe suffix\n' + lines(90), 3);
      m.key('\x1b[1;5H');
      await m.settle();
      expect(numbers(m)[0]).toBe('Line-001');
      expect(m.text()).toContain('Visible sentinel safe suffix');
      expect(m.text()).not.toContain('hidden-control');
      expect(m.text()).not.toContain('also hidden');
      m.store.apply({
        ...base,
        type: 'agent:tool_call',
        sequenceNumber: 4,
        nodeId: 'n',
        model: 'm',
        toolId: 'read_file',
        toolInput: {},
      });
      await append(m, 'replacement segment\n'.repeat(210), 5);
      expect(m.text()).not.toContain('Line-001');
      m.key('\x1b[1;5F');
      await m.settle();
      expect(m.text()).toContain('replacement segment');
    } finally {
      m.unmount();
    }
  });
  it.each([true, false])('can reach every row in a tall terminal (color %s)', async (color) => {
    const m = await start(host, color, undefined, { cols: 120, rows: 80 });
    try {
      const source = tallList();
      await append(m, source);
      expect(m.text()).toContain('Earlier text available with Page Up');
      m.key('\x1b[1;5H');
      await m.settle();
      expect(numbers(m)[0]).toBe('Line-001');
      expect(numbers(m).at(-1)).toBe('Line-064');
    } finally {
      m.unmount();
    }
  });
  it.each(['', '\n'])(
    'keeps a pending table literal when navigating and selecting (%j)',
    async (ending) => {
      const m = await start(host, true);
      try {
        await append(
          m,
          '|Row|Data|\n|---|---|\n' +
            Array.from(
              { length: 30 },
              (_, i) =>
                '|' +
                String(i + 101) +
                '|' +
                (i % 4 === 0 ? 'alpha beta gamma delta '.repeat(3) : 'Beta') +
                '|',
            ).join('\n') +
            ending,
        );
        const before = m.frame().filter((row) => row.includes('|'));
        expect(before.length).toBeGreaterThan(2);
        m.key('\x1b[<64;30;8M');
        await m.settle();
        expect(m.frame().filter((row) => row.includes('|'))).toContain(before[0]);
        expect(m.text()).not.toContain('│');
        m.key('\x1b[<65;30;8M');
        await m.settle();
        expect(m.frame().filter((row) => row.includes('|'))).toEqual(before);
      } finally {
        m.unmount();
      }
    },
  );
  it.each([true, false])(
    'copies exactly the live selection across growth (start in history %s)',
    async (mixed) => {
      const copied: string[] = [];
      const m = await start(host, true, copied);
      try {
        await append(m, lines(60));
        m.key('\x1b[1;5H');
        await m.settle();
        const row = m.frame().findIndex((line) => line.includes('Line-004')) + 1;
        const startAt = mixed ? 3 : row;
        m.key('\x1b[<0;' + (mixed ? '7' : '9') + ';' + String(startAt) + 'M');
        await m.settle();
        await append(m, '\n- Line-061 new', 3);
        m.key('\x1b[<32;16;' + String(row) + 'M');
        await m.settle();
        m.key('\x1b[<0;16;' + String(row) + 'm');
        await m.settle();
        expect(copied).toHaveLength(1);
        if (mixed) expect(copied[0]).toContain('A question here');
        expect(copied[0]?.endsWith('Line-004')).toBe(true);
        m.key('\x1b[1;5F');
        await m.settle();
        expect(
          m
            .cells()
            .slice(2, 15)
            .flat()
            .some((c) => c.style.inverse),
        ).toBe(false);
      } finally {
        m.unmount();
      }
    },
  );
  it('resumes following when a note is collapsed without user navigation', async () => {
    const m = await start(host, true);
    try {
      m.store.notice('Long note ' + 'words '.repeat(140), undefined, 'Short heading');
      await append(m, lines(12));
      for (const label of ['Short heading', 'Click to collapse']) {
        const row = m.frame().findIndex((line) => line.includes(label)) + 1;
        expect(row, m.text()).toBeGreaterThan(0);
        m.key('\x1b[<0;10;' + String(row) + 'M');
        await m.settle();
        m.key('\x1b[<0;10;' + String(row) + 'm');
        await m.settle();
      }
      await append(m, '\n- Line-013 more', 3);
      expect(numbers(m).at(-1), m.text()).toBe('Line-013');
      expect(m.text()).not.toContain('Ctrl+End');
    } finally {
      m.unmount();
    }
  });
  it.each([true, false])('keeps long prose aligned on press (color %s)', async (color) => {
    const m = await start(host, color);
    try {
      await append(
        m,
        Array.from({ length: 1050 }, (_, i) => 'word' + String(i).padStart(4, '0')).join(' '),
      );
      const previous = m.frame()[8];
      expect(previous).toContain('word');
      m.key('\x1b[<0;10;9M');
      await m.settle();
      expect(m.frame()[8]).toBe(previous);
    } finally {
      m.unmount();
    }
  });
  it.each(['token', 'tool'])('copies the painted rows across an unpublished %s', async (event) => {
    const copied: string[] = [];
    const m = await start(host, true, copied);
    try {
      await append(m, lines(99));
      const target = m.frame()[8]?.slice(8, 16);
      expect(target).toMatch(/Line-\d+/u);
      const next = { ...base, sequenceNumber: 3, nodeId: 'n', model: 'm' };
      m.store.apply(
        event === 'token'
          ? { ...next, type: 'agent:token', token: '\n- Line-100' }
          : { ...next, type: 'agent:tool_call', toolId: 'read_file', toolInput: {} },
      );
      m.key('\x1b[<0;9;9M');
      await m.settle();
      m.key('\x1b[<32;16;9M');
      m.key('\x1b[<0;16;9m');
      await m.settle();
      expect(copied).toEqual([target]);
    } finally {
      m.unmount();
    }
  });
  it.each(['**Answer** ', "The day's news. "])(
    'selects the exact word under the pointer after %s',
    async (prefix) => {
      const copied: string[] = [];
      const m = await start(host, true, copied);
      try {
        await append(
          m,
          prefix +
            Array.from({ length: 1048 }, (_, i) => 'word' + String(i).padStart(4, '0')).join(' '),
        );
        const target = m.frame()[8]?.slice(6, 14);
        expect(target).toMatch(/word\d+/u);
        m.key('\x1b[<0;7;9M');
        await m.settle();
        m.key('\x1b[<32;14;9M');
        m.key('\x1b[<0;14;9m');
        await m.settle();
        expect(copied).toEqual([target]);
      } finally {
        m.unmount();
      }
    },
  );
  it('reflows the current live source row on resize', async () => {
    const m = await start(host, true);
    try {
      await append(
        m,
        Array.from(
          { length: 80 },
          (_, i) =>
            '- Line-' + String(i + 1).padStart(3, '0') + ' ' + 'alpha beta gamma '.repeat(4),
        ).join('\n'),
      );
      for (let i = 0; i < 4; i++) {
        m.key('\x1b[5~');
        await m.settle();
      }
      const first = numbers(m)[0];
      expect(first).toBeDefined();
      m.resize(100, 24);
      await m.settle();
      expect(numbers(m).slice(0, 2)).toContain(first);
    } finally {
      m.unmount();
    }
  });

  it('keeps the visible record and clears a stale highlight on table completion', async () => {
    const m = await start(host, true);
    try {
      const table =
        '|Key|Value|\n|---|---|\n' +
        Array.from(
          { length: 80 },
          (_, i) =>
            '|Line-' + String(i + 1).padStart(3, '0') + '|' + 'alpha beta gamma '.repeat(5) + '|',
        ).join('\n');
      await append(m, table);
      m.key('\x1b[5~');
      await m.settle();
      const first = numbers(m)[0];
      expect(first).toBeDefined();
      m.key('\x1b[<0;8;9M');
      await m.settle();
      m.key('\x1b[<32;15;9M');
      m.key('\x1b[<0;15;9m');
      await m.settle();
      m.store.apply({
        ...base,
        type: 'session:turn_completed',
        sequenceNumber: 3,
        stopReason: 'stop',
        tokensUsed: { input: 1, output: 1 },
      });
      await m.settle();
      expect(numbers(m).slice(0, 2), m.text()).toContain(first);
      expect(
        m
          .cells()
          .slice(2, 15)
          .flat()
          .some((c) => c.style.inverse),
      ).toBe(false);
    } finally {
      m.unmount();
    }
  });

  it.each(['list', 'fence'])('keeps the last open %s in place across a press', async (kind) => {
    const m = await start(host, true);
    try {
      const answer =
        kind === 'list'
          ? lines(100) + '\n\n'
          : '\x60\x60\x60ts\n' +
            Array.from({ length: 1048 }, (_, i) => 'word' + String(i).padStart(4, '0')).join(' ');
      await append(m, answer);
      const target = m.frame()[8];
      expect(target).toMatch(/word|Line-/u);
      m.key('\x1b[<0;9;9M');
      await m.settle();
      expect(m.frame()[8]).toBe(target);
    } finally {
      m.unmount();
    }
  });

  it.each([true, false])(
    'copies the painted row in a short clipped preview (color %s)',
    async (color) => {
      const copied: string[] = [];
      const m = await start(host, color, copied, { cols: 120, rows: 80 });
      try {
        await append(m, tallList());
        const previous = m.frame()[22] ?? '';
        const target = previous.indexOf('Line-');
        expect(target).toBeGreaterThan(0);
        m.key('\x1b[<0;' + String(target + 1) + ';23M');
        await m.settle();
        expect(m.frame()[22]).toBe(previous);
        m.key('\x1b[<32;' + String(target + 8) + ';23M');
        m.key('\x1b[<0;' + String(target + 8) + ';23m');
        await m.settle();
        expect(copied).toEqual([previous.slice(target, target + 8)]);
        m.key('\x1b[1;5H');
        await m.settle();
        expect(numbers(m)[0]).toBe('Line-001');
      } finally {
        m.unmount();
      }
    },
  );

  it.each([true, false])(
    'does not advertise hidden prose when the entire reply fits (color %s)',
    async (color) => {
      const m = await start(host, color, undefined, { cols: 120, rows: 80 });
      try {
        await append(m, 'Firstword ' + 'line '.repeat(820) + 'Lastword');
        expect(m.text()).toContain('Firstword');
        expect(m.text()).toContain('Lastword');
        expect(m.text()).not.toContain('Earlier text available');
      } finally {
        m.unmount();
      }
    },
  );
});
