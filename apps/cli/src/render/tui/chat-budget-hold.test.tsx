import { describe, expect, it, vi } from 'vitest';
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
          await m.until(
            () => !m.popups.getSnapshot().open && m.text().includes('keep this message'),
            5000,
          );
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
          await m.until(() => !m.popups.getSnapshot().open && m.text().includes('hold me'), 5000);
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
    it.each(['home-chat', 'standalone-chat'] as const)(
      'keeps newer edits and pauses earlier work on %s',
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
          _queue,
          pause,
        ) => {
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
          await m.until(() => !m.popups.getSnapshot().open && m.text().includes('later'), 5000);
          expect(delivered).toEqual([]);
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
        await m.settle();
        m.key('ere');
        await m.until(() => m.text().includes('here'), 5000);
        expect(m.submitted).toEqual([]);
      } finally {
        m.unmount();
      }
    });
  });
}
