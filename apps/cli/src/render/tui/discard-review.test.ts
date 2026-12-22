import './force-color.js';
import { describe, expect, it, vi } from 'vitest';
import { createChordHistory } from './chord-guard.js';
import { editorFromText } from './chat-input.js';
import { createDiscardReview, type UnsentWork } from './discard-review.js';
import { EMPTY_QUEUE, enqueueDraft, pauseQueue } from './type-ahead-queue.js';
import { mountHostedChat, mountStandaloneChat } from './surface-matrix/chat-host.js';
import { queueDraft } from './queue-host.js';

function reviewing() {
  let time = 0;
  const review = createDiscardReview({ history: createChordHistory(), now: () => time });
  const enqueued = enqueueDraft(EMPTY_QUEUE, 'content withheld', [], false);
  if (typeof enqueued === 'string') throw new Error('queue refused');
  let current: UnsentWork | undefined = {
    owner: {},
    editor: editorFromText('private'),
    attachments: [],
    queue: pauseQueue(enqueued),
    revision: 1,
  };
  const original = current;
  const commit = vi.fn();
  review.open('draft', () => current, commit);
  const frame = review.getSnapshot();
  if (!frame) throw new Error('missing review');
  return {
    review,
    commit,
    frame,
    original,
    replace: (work: UnsentWork | undefined) => {
      current = work;
    },
    advance: () => {
      time += 3000;
    },
  };
}
it('only grants a fresh chord on the measured decision, once', () => {
  const { review, commit, frame, advance } = reviewing();
  expect(frame).toEqual({
    question: 'Discard this draft?',
    verb: 'Discard draft',
    detail: '1 waiting message will stay paused.',
  });
  advance();
  review.input('y', { ctrl: true });
  let visible = false;
  review.shown(frame, () => visible);
  advance();
  review.input('y', { ctrl: true });
  visible = true;
  advance();
  review.paste();
  review.input('y', { ctrl: true });
  advance();
  review.input('y', { ctrl: true, eventType: 'repeat' });
  advance();
  review.input('y', { ctrl: true, eventType: 'release' });
  advance();
  for (const modifier of [{ meta: true }, { super: true }, { hyper: true }, { shift: true }]) {
    advance();
    review.input('y', { ctrl: true, ...modifier });
  }
  advance();
  review.input('', { return: true });
  expect(commit).not.toHaveBeenCalled();
  advance();
  review.input('y', { ctrl: true });
  expect(commit).toHaveBeenCalledOnce();
  expect(review.input('y', { ctrl: true })).toBe(false);
});
it.each(['owner', 'editor', 'queue', 'revision', 'attachments', 'custody'])(
  'forgets a decision after a change of %s',
  (kind) => {
    const { review, frame, original, replace, advance, commit } = reviewing();
    review.shown(frame, () => true);
    advance();
    const changed: UnsentWork = {
      owner: {},
      editor: editorFromText('private'),
      queue: EMPTY_QUEUE,
      attachments: [],
      revision: 2,
    };
    const work =
      kind === 'custody'
        ? undefined
        : kind === 'owner'
          ? { ...original, owner: changed.owner }
          : kind === 'editor'
            ? { ...original, editor: changed.editor }
            : kind === 'queue'
              ? { ...original, queue: changed.queue }
              : kind === 'revision'
                ? { ...original, revision: 2 }
                : { ...original, attachments: [] };
    replace(work);
    expect(review.input('y', { ctrl: true })).toBe(true);
    expect(review.getSnapshot()).toBeUndefined();
    expect(commit).not.toHaveBeenCalled();
  },
);

it.each(['/exit', '/cancel', '/clear'])(
  'blocks standalone type-ahead and paste until %s settles',
  async (command) => {
    let release = (): void => undefined;
    const m = mountStandaloneChat(
      { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } },
      {
        afterSubmit: () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      },
    );
    try {
      await m.settle();
      await m.typeLine(command);
      if (command === '/clear') {
        expect(await m.until(() => m.text().includes('Start a new chat?'))).toBe(true);
        expect(m.submitted).toEqual([]);
        expect(m.text()).not.toContain('Discard and continue');
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual([]);
        const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3000);
        try {
          m.key('\x19');
          await m.settle();
        } finally {
          clock.mockRestore();
        }
      }
      m.key('late');
      m.key('\x1b[200~injected\x1b[201~');
      m.key('\r');
      await m.settle();
      expect(m.submitted).toEqual([command]);
      expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      expect(m.text()).not.toContain('injected');
      release();
      await m.settle();
      m.key('restored');
      await m.settle();
      expect(m.text()).toContain('restored');
    } finally {
      release();
      m.unmount();
    }
  },
);

it('disarms exit on a no-op suspend after stopping a turn', async () => {
  let stop = (): void => undefined;
  const onSuspend = vi.fn();
  const m = mountStandaloneChat(
    { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } },
    {
      standalone: { onAbort: () => stop(), onSuspend },
      afterSubmit: () =>
        new Promise<void>((resolve) => {
          stop = resolve;
        }),
    },
  );
  try {
    await m.settle();
    await m.typeLine('work');
    m.key('draft');
    await m.settle();
    m.key('\x03');
    await m.settle();
    expect(m.text()).toContain('again');
    m.key('\x1a');
    await m.settle();
    expect(onSuspend).toHaveBeenCalledOnce();
    expect(m.text()).not.toContain('again');
    m.key('\x03');
    await m.settle();
    expect(m.text()).toContain('Discard this draft?');
    expect(m.submitted).toEqual(['work']);
  } finally {
    stop();
    m.unmount();
  }
});

describe.each(['hosted', 'standalone'])('%s discard', (host) => {
  const mount = () => {
    const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
    return host === 'hosted' ? mountHostedChat(variant) : mountStandaloneChat(variant);
  };
  it.each(['loading', 'no match'])(
    'does not send a draft when a picker closes without a selection (%s)',
    async (route) => {
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      const ports = {
        mentionReader: {
          list: () =>
            route === 'loading'
              ? new Promise<never>(() => {})
              : Promise.resolve([{ type: 'file' as const, name: 'notes', path: 'notes' }]),
          read: () => Promise.resolve({ content: 'x', sizeBytes: 1 }),
        },
      };
      const setup = { standalone: ports, hosted: { session: ports } };
      const m =
        host === 'hosted'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      try {
        await m.settle();
        m.key('private draft ');
        await m.settle();
        m.key('@');
        await m.settle();
        m.key('z');
        await m.settle();
        m.key('\r');
        await m.settle();
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual([]);
        expect(m.text()).toContain('private draft @z');
        m.key('\x1b[13;1:1u');
        await m.settle();
        expect(m.submitted).toEqual(['private draft @z']);
      } finally {
        m.unmount();
      }
    },
  );
  it.each(['draft', 'queue', 'recall'])(
    'requires a new Enter after reverse search over %s',
    async (kind) => {
      const m = await mount();
      try {
        await m.settle();
        if (kind === 'queue') {
          queueDraft(m.store, 'waiting', [], false);
          m.store.updateQueue(pauseQueue);
        } else if (kind === 'recall') await m.typeLine('earlier');
        else m.key('unsent');
        await m.settle();
        const before = [...m.submitted];
        m.key('\x12');
        await m.settle();
        if (kind === 'recall') m.key('e');
        await m.settle();
        expect(m.text()).toContain('reverse-i-search');
        m.key('\r');
        await m.settle();
        expect(m.text()).not.toContain('reverse-i-search');
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual(before);
        if (kind === 'queue') expect(m.store.getSnapshot().queue.items).toHaveLength(1);
        else expect(m.text()).toContain(kind === 'recall' ? 'earlier' : 'unsent');
        m.key('\x1b[13;1:1u');
        await m.settle();
        expect(m.submitted).toEqual([
          ...before,
          kind === 'recall' ? 'earlier' : kind === 'queue' ? 'waiting' : 'unsent',
        ]);
      } finally {
        m.unmount();
      }
    },
  );

  it.each(['stop', 'refuse', 'send', 'change', 'queue'])(
    'keeps pending file reads bound to the draft through a queued file check (%s)',
    async (outcome) => {
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      let finish = (): void => undefined;
      let checked = (): void => undefined;
      const read = vi.fn(
        (path: string) =>
          new Promise<{ content: string; sizeBytes: number; canonicalTouch: string }>((resolve) => {
            const done = () =>
              resolve({
                content: 'x',
                sizeBytes: 1,
                canonicalTouch: path === 'first' && outcome === 'refuse' ? 'changed' : path,
              });
            if (path === 'first') checked = done;
            else finish = done;
          }),
      );
      const ports = {
        mentionReader: {
          list: () => Promise.resolve([{ type: 'file' as const, name: 'second', path: 'second' }]),
          read,
        },
      };
      const setup = { standalone: ports, hosted: { session: ports } };
      const m =
        host === 'hosted'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      try {
        await m.settle();
        queueDraft(
          m.store,
          '@first',
          [
            {
              kind: 'file',
              path: 'first',
              content: 'x',
              sizeBytes: 1,
              markerStarts: [0],
              canonicalTouch: 'first',
            },
          ],
          false,
        );
        m.store.updateQueue(pauseQueue);
        await m.settle();
        m.key('\x1b[A');
        await m.settle();
        expect(m.store.getSnapshot().queue.items).toHaveLength(0);
        m.key(' ');
        await m.settle();
        m.key('@');
        await m.settle();
        m.key('\t');
        await m.settle();
        expect(read).toHaveBeenCalledWith('second');
        m.key('\r');
        await m.settle();
        expect(read).toHaveBeenCalledWith('first');
        if (outcome === 'queue') {
          m.key('\x1b[13;1:1u');
          await m.settle();
          checked();
          await m.settle();
          expect(m.store.getSnapshot().queue.items).toHaveLength(1);
          expect(m.store.getSnapshot().queue.paused).toBe(true);
          m.key('\x03');
          await m.settle();
          expect(m.text()).toContain('Discard 1 waiting message');
          expect(m.submitted).toHaveLength(0);
          return;
        }
        if (outcome === 'stop') m.key('\x03');
        if (outcome === 'change') {
          finish();
          await m.settle();
          m.key('\r');
          await m.settle();
          expect(m.store.getSnapshot().queue.items).toHaveLength(0);
        }
        await m.settle();
        checked();
        await m.settle();
        finish();
        await m.settle();
        if (outcome === 'change' || outcome === 'refuse') {
          m.key('\r');
          await m.settle();
          checked();
          await m.settle();
          expect(read).toHaveBeenCalledTimes(2);
        }
        expect(m.submitted).toHaveLength(outcome === 'send' ? 1 : 0);
        if (outcome === 'send') expect(m.text()).not.toContain('@second');
        else {
          expect(m.text()).toContain('@first');
          expect(m.text()).toContain('@second');
          if (outcome === 'change') {
            m.key('\x1b[13;1:1u');
            await m.settle();
            checked();
            await m.settle();
            expect(m.submitted).toHaveLength(1);
            expect(m.submitted[0]).toContain('second');
          }
        }
      } finally {
        checked();
        finish();
        m.unmount();
      }
    },
  );

  it('keeps the closing Enter of a question away from the draft', async () => {
    const m = await mount();
    const clock = vi.spyOn(performance, 'now');
    try {
      await m.settle();
      m.key('private draft');
      await m.settle();
      m.store.keyHistory.lastForeignKeyAt = Number.NEGATIVE_INFINITY;
      const answer = m.store.requestQuestion({
        questions: [
          {
            header: 'Pick',
            question: 'Which file?',
            multiSelect: false,
            options: [
              { label: 'A', description: 'First' },
              { label: 'B', description: 'Second' },
            ],
          },
        ],
      });
      await m.settle();
      expect(m.text()).toContain('Which file?');
      clock.mockReturnValue(performance.now() + 350);
      m.key('\r');
      await m.settle();
      expect(m.store.getSnapshot().question).toBeUndefined();
      await answer;
      m.key('\r');
      await m.settle();
      expect(m.submitted).toEqual([]);
      expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      expect(m.text()).toContain('private draft');
      m.key('\x1b[13;1:1u');
      await m.settle();
      expect(m.submitted).toEqual(['private draft']);
    } finally {
      clock.mockRestore();
      m.unmount();
    }
  });

  it.each(['palette', 'line', 'message', 'space'])(
    'does not release the waiting group with Enter held after submitting from %s',
    async (kind) => {
      const m = await mount();
      try {
        await m.settle();
        queueDraft(m.store, 'waiting', [], false);
        m.store.updateQueue(pauseQueue);
        await m.settle();
        const sent = kind === 'message' ? 'hello' : kind === 'space' ? ' ' : '/unknown';
        if (kind === 'palette') {
          for (const ch of sent) {
            m.key(ch);
            await m.settle();
          }
          m.key('\r');
        } else await m.typeLine(sent);
        await m.settle();
        expect(m.submitted).toEqual([sent]);
        m.key('\r');
        await m.settle();
        expect(m.submitted).toEqual([sent]);
        expect(m.store.getSnapshot().queue.items).toHaveLength(1);
        m.key('\x1b[13;1:1u');
        await m.settle();
        expect(m.submitted).toEqual([sent, 'waiting']);
      } finally {
        m.unmount();
      }
    },
  );

  it.each(
    host === 'hosted'
      ? ['empty hint', 'palette paste', 'palette local command']
      : ['empty hint', 'palette paste'],
  )('keeps a pending file when it becomes the draft under %s', async (route) => {
    const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
    let finish = (): void => undefined;
    const read = vi.fn(
      () =>
        new Promise<{ content: string; sizeBytes: number }>((resolve) => {
          finish = () => resolve({ content: 'x', sizeBytes: 1 });
        }),
    );
    const ports = {
      mentionReader: {
        list: () => Promise.resolve([{ type: 'file' as const, name: 'notes', path: 'notes' }]),
        read,
      },
    };
    const setup = { standalone: ports, hosted: { session: ports } };
    const m =
      host === 'hosted'
        ? await mountHostedChat(variant, setup)
        : mountStandaloneChat(variant, setup);
    try {
      await m.settle();
      m.key('@');
      await m.settle();
      m.key('\r');
      await m.settle();
      expect(read).toHaveBeenCalledOnce();
      if (route === 'empty hint') {
        m.key('\x03');
        await m.settle();
        expect(m.text()).toContain('again');
      } else {
        m.key('/');
        await m.settle();
        if (route === 'palette local command') {
          for (const ch of 'resume extra') {
            m.key(ch);
            await m.settle();
          }
        }
      }
      finish();
      await m.settle();
      if (route === 'palette paste') m.key('\x1b[200~/tmp/example.txt\x1b[201~');
      if (route === 'palette local command') m.key('\r');
      await m.settle();
      expect(m.text()).toContain('@notes');
      m.key('\x03');
      await m.settle();
      expect(m.text()).toContain('Discard this draft and 1 attachment?');
      expect(m.submitted).toEqual([]);
    } finally {
      finish();
      m.unmount();
    }
  });
  it.each(['draft', 'queue'])(
    'does not send the %s on a reported Enter repeat after Keep',
    async (kind) => {
      const m = await mount();
      try {
        await m.settle();
        if (kind === 'draft') m.key('unsent');
        else {
          queueDraft(m.store, 'waiting', [], false);
          m.store.updateQueue(pauseQueue);
        }
        await m.settle();
        m.key('\x03');
        await m.settle();
        expect(m.text()).toContain(
          kind === 'draft' ? 'Discard this draft?' : 'Discard 1 waiting message?',
        );
        m.key('\x1b[13;1:1u');
        m.key('\x0e');
        await m.settle();
        expect(m.text()).not.toContain('Discard ');
        const history = m.store.keyHistory;
        let latest = history.previousKeyAt;
        let recorded = 0;
        Object.defineProperty(history, 'previousKeyAt', {
          configurable: true,
          get: () => latest,
          set: (time: number) => {
            latest = time;
            recorded += 1;
          },
        });
        m.key('\x1b[13;1:2u');
        await m.settle();
        expect(recorded).toBe(1);
        expect(m.submitted).toEqual([]);
        if (kind === 'queue') expect(m.store.getSnapshot().queue.items).toHaveLength(1);
        else expect(m.text()).toContain('unsent');
      } finally {
        m.unmount();
      }
    },
  );
  it('withdraws a measured decision as soon as the waiting messages change', async () => {
    const m = await mount();
    try {
      await m.settle();
      queueDraft(m.store, 'waiting', [], false);
      m.store.updateQueue(pauseQueue);
      await m.settle();
      m.key('\x03');
      await m.settle();
      expect(m.text()).toContain('Discard 1 waiting message?');
      queueDraft(m.store, 'later', [], false);
      await m.settle();
      expect(m.text()).not.toContain('Discard 1 waiting message?');
      expect(m.store.getSnapshot().queue.items).toHaveLength(2);
    } finally {
      m.unmount();
    }
  });
  it.each(['keep', 'history', 'search', 'kill', 'backspace', 'partial'])(
    'binds a selected file to the stopped draft on %s',
    async (choice) => {
      const variant = { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } } as const;
      let stop = (): void => undefined;
      let finish = (): void => undefined;
      const read = vi.fn(
        () =>
          new Promise<{ content: string; sizeBytes: number }>((resolve) => {
            finish = () => resolve({ content: 'x', sizeBytes: 1 });
          }),
      );
      const ports = {
        onAbort: vi.fn(() => stop()),
        mentionReader: {
          list: () => Promise.resolve([{ type: 'file' as const, name: 'notes', path: 'notes' }]),
          read,
        },
      };
      const setup = {
        standalone: ports,
        hosted: { session: ports },
        afterSubmit: (line: string) =>
          line === 'work'
            ? new Promise<void>((resolve) => {
                stop = resolve;
              })
            : Promise.resolve(),
      };
      const m =
        host === 'hosted'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      try {
        await m.settle();
        await m.typeLine('work');
        const edited = choice === 'kill' || choice === 'backspace' || choice === 'partial';
        if (edited) {
          m.key(choice === 'backspace' ? ' ' : 'first ');
          await m.settle();
        }
        m.key('@');
        await m.settle();
        m.key('\r');
        await m.settle();
        expect(read).toHaveBeenCalledOnce();
        m.key('\x03');
        await m.settle();
        expect(ports.onAbort).toHaveBeenCalledOnce();
        if (choice === 'history') m.key('\x1b[A');
        if (choice === 'search') {
          m.key('\x12');
          await m.settle();
          m.key('w');
          await m.settle();
          m.key('\r');
        }
        await m.settle();
        if (edited) {
          m.key(choice === 'kill' ? '\x15' : '\x7f');
          await m.settle();
          m.key('second ');
          await m.settle();
          expect(m.text()).toContain('second');
        } else if (choice !== 'keep') {
          expect(m.text()).toContain('work');
          m.key('\x01');
          await m.settle();
        }
        finish();
        await m.settle();
        expect(m.text().includes('@notes')).toBe(choice === 'keep' || choice === 'partial');
        if (!edited) expect(m.text().includes('Esc review draft')).toBe(choice === 'keep');
      } finally {
        stop();
        finish();
        m.unmount();
      }
    },
  );

  it('keeps the paused queue distinct from the editor through two measured decisions', async () => {
    const m = await mount();
    const clock = vi.spyOn(performance, 'now');
    try {
      await m.settle();
      for (const text of ['one', 'two']) queueDraft(m.store, text, [], false);
      m.store.updateQueue(pauseQueue);
      await m.settle();
      m.key('review 文字');
      await m.settle();
      m.key('\x03');
      expect(await m.until(() => m.text().includes('2 waiting messages will stay paused.'))).toBe(
        true,
      );
      await m.settle();
      clock.mockReturnValue(performance.now() + 3000);
      m.key('\x19');
      await m.settle();
      expect(m.text()).not.toContain('Discard this draft?');
      expect(m.text()).not.toContain('review 文字');
      expect(m.store.getSnapshot().queue.items).toHaveLength(2);
      m.key('\x03');
      expect(await m.until(() => m.text().includes('Discard 2 waiting messages?'))).toBe(true);
      await m.settle();
      clock.mockReturnValue(performance.now() + 3000);
      m.key('\x19');
      await m.settle();
      expect(m.store.getSnapshot().queue.items).toHaveLength(0);
      expect(m.submitted).toEqual([]);
    } finally {
      clock.mockRestore();
      m.unmount();
    }
  });
  it.each(['/clear', '/cancel', '/exit'])(
    'keeps the waiting group on refusing %s',
    async (command) => {
      const m = await mount();
      try {
        await m.settle();
        queueDraft(m.store, 'one', [], false);
        m.store.updateQueue(pauseQueue);
        await m.settle();
        m.key(command);
        await m.settle();
        m.key('\r');
        expect(await m.until(() => m.text().includes('discard 1 waiting message?'))).toBe(true);
        m.key('\r');
        await m.settle();
        m.key('\x0e');
        await m.settle();
        expect(m.text()).toContain(command);
        expect(m.store.getSnapshot().queue.items).toHaveLength(1);
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    },
  );
});
