import { describe, expect, it, vi } from 'vitest';
import { queueDraft } from './queue-host.js';
import { removeQueuedHead } from './type-ahead-queue.js';
import { fakeCost } from '../../popups/report.test-support.js';
import type { ChatBudget } from '../../popups/report-port.js';
import { mountHostedChat, mountStandaloneChat } from './surface-matrix/chat-host.js';
import { reportsPortFor } from './surface-matrix/report-fixture.js';

const held: ChatBudget = {
  kind: 'reached',
  used: 10240,
  cap: 10000,
  message: '10,240 of 10,000 tokens used · Next message paused',
};
const off: ChatBudget = { kind: 'off' };

for (const renderer of ['inline', 'alt'] as const) {
  const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
  describe('a paused message in ' + renderer, () => {
    it.each(['home-chat', 'standalone-chat'] as const)(
      'keeps a draft across a check with no send on %s',
      async (surface) => {
        let current: ChatBudget = off;
        const checkBudget = vi.fn(() => current);
        const reports = {
          ...reportsPortFor(surface, 'cost'),
          cost: { ...fakeCost().port, checkBudget },
        };
        const m =
          surface === 'home-chat'
            ? await mountHostedChat(variant, { reports })
            : mountStandaloneChat(variant, { reports });
        try {
          await m.settle();
          current = held;
          await m.typeLine('keep this message');
          await m.until(() => m.text().includes('10,240 of 10,000'), 5000);
          expect(m.text()).toContain('Check again');
          expect(m.text()).toContain('back to draft');
          expect(m.submitted).toEqual([]);
          current = off;
          m.skip(1200);
          m.key('c');
          await m.until(() => m.text().includes('Chat token budget off'), 5000);
          expect(m.submitted).toEqual([]);
          m.key('\x1b');
          expect(
            await m.until(
              () => !m.popups.getSnapshot().open && m.text().includes('keep this message'),
              5000,
            ),
            m.text(),
          ).toBe(true);
          expect(m.submitted).toEqual([]);
          m.key('!');
          await m.settle();
          m.key('\r');
          await m.until(() => m.submitted.length > 0, 5000);
          expect(m.submitted).toEqual(['keep this message!']);
        } finally {
          m.unmount();
        }
      },
    );
    it.each(['home-chat', 'standalone-chat'] as const)(
      'restores a message refused after the preflight on %s',
      async (surface) => {
        const reports = {
          ...reportsPortFor(surface, 'cost'),
          cost: { ...fakeCost().port, checkBudget: () => off },
        };
        const delivered: string[] = [];
        const submit: import('./home-controller.js').HomeChatSession['processLine'] = (
          line,
          _display,
          _source,
          _queue,
          pause,
        ) => {
          if (line === 'hold me') pause?.(held);
          else if (line !== 'h') delivered.push(line);
          return Promise.resolve();
        };
        const m =
          surface === 'home-chat'
            ? await mountHostedChat(variant, {
                reports,
                hosted: { session: { processLine: submit } },
              })
            : mountStandaloneChat(variant, { reports, standalone: { onSubmit: submit } });
        try {
          await m.settle();
          await m.typeLine('hold me');
          await m.until(() => m.text().includes('10,240 of 10,000'), 5000);
          expect(delivered).toEqual([]);
          m.key('\x1b');
          expect(
            await m.until(() => !m.popups.getSnapshot().open && m.text().includes('hold me'), 5000),
            m.text(),
          ).toBe(true);
          m.key('!');
          await m.settle();
          m.key('\r');
          await m.until(() => delivered.length > 0, 5000);
          expect(delivered).toEqual(['hold me!']);
        } finally {
          m.unmount();
        }
      },
    );
    it.each([
      ['home-chat', 'cursor'],
      ['standalone-chat', 'cursor'],
      ['home-chat', 'retype'],
      ['standalone-chat', 'retype'],
    ] as const)(
      'clears only the original accepted full-queue draft on %s after %s',
      async (surface, edit) => {
        const reports = {
          ...reportsPortFor(surface, 'cost'),
          cost: { ...fakeCost().port, checkBudget: () => off },
        };
        let finish = () => {};
        const wait = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const delivered: string[] = [];
        const submit: import('./home-controller.js').HomeChatSession['processLine'] = async (
          line,
          _display,
          _source,
          _queue,
          pause,
        ) => {
          if (line === 'h') return;
          delivered.push(line);
          await wait;
          pause?.admitted?.();
        };
        const m =
          surface === 'home-chat'
            ? await mountHostedChat(variant, {
                reports,
                hosted: { session: { processLine: submit } },
              })
            : mountStandaloneChat(variant, { reports, standalone: { onSubmit: submit } });
        try {
          await m.settle();
          for (let i = 0; i < 8; i++)
            expect(queueDraft(m.store, 'queued ' + String(i), [], true)).toBe(true);
          await m.typeLine('send once');
          expect(
            await m.until(() => delivered.length > 0 && m.text().includes('send once'), 5000),
          ).toBe(true);
          if (edit === 'cursor') m.key('\x1b[D');
          else {
            m.key('\x7f');
            await m.settle();
            m.key('e');
          }
          await m.settle();
          finish();
          await m.settle();
          m.key('!');
          await m.settle();
          if (edit === 'cursor') expect(m.text()).not.toContain('send onc');
          else expect(m.text()).toContain('send once!');
          expect(delivered).toEqual(['send once']);
        } finally {
          finish();
          m.unmount();
        }
      },
    );
    for (const remove of [true, false])
      it.each(['home-chat', 'standalone-chat'] as const)(
        'keeps newer edits and excludes paused work from recall on %s (remove ' +
          String(remove) +
          ')',
        async (surface) => {
          const reports = {
            ...reportsPortFor(surface, 'cost'),
            cost: { ...fakeCost().port, checkBudget: () => off },
          };
          let finish = () => {};
          const wait = new Promise<void>((resolve) => {
            finish = resolve;
          });
          const delivered: string[] = [];
          const submit: import('./home-controller.js').HomeChatSession['processLine'] = async (
            line,
            _display,
            _source,
            queue,
            pause,
          ) => {
            if (queue) {
              if (queue.begin() && queue.commit()) delivered.push(line);
              return;
            }
            if (line === 'first draft') {
              await wait;
              pause?.(held);
            } else if (line !== 'h') delivered.push(line);
          };
          const m =
            surface === 'home-chat'
              ? await mountHostedChat(variant, {
                  reports,
                  hosted: { session: { processLine: submit } },
                })
              : mountStandaloneChat(variant, { reports, standalone: { onSubmit: submit } });
          try {
            await m.settle();
            await m.typeLine('first draft');
            m.key('second draft');
            await m.settle();
            m.key('\r');
            await m.until(() => m.store.getSnapshot().queue.items.length === 1, 5000);
            m.key('later');
            await m.settle();
            finish();
            await m.until(() => m.text().includes('10,240 of 10,000'), 5000);
            expect(delivered).toEqual([]);
            expect(m.store.getSnapshot().queue).toMatchObject({
              paused: true,
              items: [{ text: 'first draft' }, { text: 'second draft' }],
            });
            m.key('\x1b');
            expect(
              await m.until(() => !m.popups.getSnapshot().open && m.text().includes('later'), 5000),
              m.text(),
            ).toBe(true);
            expect(delivered).toEqual([]);
            const checkRecall = async (sent: boolean) => {
              m.key('\u0012');
              expect(await m.until(() => m.text().includes('reverse-i-search'), 5000)).toBe(true);
              for (const c of 'first') {
                m.key(c);
                await m.settle();
              }
              const search = m
                .text()
                .split('\n')
                .find((line) => line.includes('reverse-i-search'));
              if (sent) expect(search).toContain('first draft');
              else expect(search).toContain('failed reverse-i-search');
              m.key('\x1b');
              expect(await m.until(() => !m.text().includes('reverse-i-search'), 5000)).toBe(true);
            };
            await checkRecall(false);
            if (remove) {
              const first = m.store.getSnapshot().queue.items[0];
              if (!first) throw new Error('missing first message');
              m.store.updateQueue((q) => removeQueuedHead(q, first));
              await m.settle();
              expect(m.store.getSnapshot().queue.items).toHaveLength(1);
            } else {
              m.store.updateQueue((q) => ({ ...q, paused: false, eligible: true }));
              await m.until(() => delivered.length === 1, 2500);
              expect(delivered).toEqual(['first draft\n\nsecond draft']);
            }
            await checkRecall(!remove);
          } finally {
            finish();
            m.unmount();
          }
        },
      );
    it('restores the first Home message after activation', async () => {
      const reports = {
        ...reportsPortFor('home-chat', 'cost'),
        cost: { ...fakeCost().port, checkBudget: () => held },
      };
      const m = await mountHostedChat(variant, { reports });
      try {
        await m.until(() => m.text().includes('10,240 of 10,000'), 5000);
        m.key('\x1b');
        expect(await m.until(() => !m.popups.getSnapshot().open), m.text()).toBe(true);
        m.key('ere');
        await m.until(() => m.text().includes('here'), 5000);
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    });
  });
}
