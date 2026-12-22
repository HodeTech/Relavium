import { describe, it, expect, vi } from 'vitest';
import { mountHostedChat, mountStandaloneChat } from './surface-matrix/chat-host.js';
import { reportsPortFor } from './surface-matrix/report-fixture.js';
import { fakeCost } from '../../popups/report.test-support.js';
import type { ReportSubmit, ResultChips } from '../../delegation/report-selection.js';
import type { ChatBudget } from '../../popups/report-port.js';

for (const renderer of ['inline', 'alt'] as const) {
  const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
  describe('attachments in ' + renderer, () => {
    it.each(['standalone-chat', 'home-chat'] as const)(
      'preserves draft and staged reports through a failed admission in %s',
      async (surface) => {
        const reports = {
          ...reportsPortFor(surface, 'cost'),
          cost: { ...fakeCost().port, checkBudget: (): ChatBudget => ({ kind: 'off' }) },
        };
        const m =
          surface === 'home-chat'
            ? await mountHostedChat(variant, { reports })
            : mountStandaloneChat(variant, { reports });
        try {
          await m.settle();
          m.key('retain my draft');
          await m.settle();
          let refused = true;
          const submit = vi.fn((input: ReportSubmit) => {
            if (refused)
              input.pause({
                kind: 'reached',
                used: 10240,
                cap: 10000,
                message: '10,240 of 10,000 tokens used · Next message paused',
              });
            else {
              m.store.showReports?.(undefined);
              input.sent();
            }
            return Promise.resolve();
          });
          const clear = () => m.store.showReports?.(undefined);
          const chip: ResultChips = {
            mode: 'ask',
            labels: ['First report', 'Other result'],
            phase: 'draft',
            clear,
            remove: () =>
              m.store.showReports?.({ ...chip, labels: ['First report'], remove: clear }),
            submit,
          };
          m.store.showReports?.(chip);
          await m.until(() => m.text().includes('Other result'), 3000);
          expect(m.text()).toContain('This message');
          expect(m.text()).toContain('Ask');
          expect(m.text()).toContain('First report');
          expect(m.text()).toContain('retain my draft');
          m.key('\x0f');
          await m.settle();
          expect(m.text()).not.toContain('Other result');
          expect(m.text()).toContain('First report');
          expect(m.text()).toContain('retain my draft');
          m.skip(1600);
          m.key('\r');
          await m.until(() => m.text().includes('10,240 of 10,000'), 5000);
          expect(m.submitted).toEqual([]);
          expect(submit).toHaveBeenCalledOnce();
          m.skip(1600);
          m.key('\x1b');
          expect(
            await m.until(
              () => !m.popups.getSnapshot().open && !m.text().includes('10,240 of 10,000'),
              5000,
            ),
            m.text(),
          ).toBe(true);
          expect(m.text()).toContain('retain my draft');
          expect(m.text()).toContain('First report');
          expect(m.store.getSnapshot().queue.items).toHaveLength(0);
          // A repeated return straight out of the popup must not submit.
          m.key('\r');
          await m.settle();
          expect(submit).toHaveBeenCalledOnce();
          refused = false;
          m.key('!');
          await m.settle();
          m.skip(2500);
          m.key('\r');
          await m.settle();
          expect(submit, m.text()).toHaveBeenCalledTimes(2);
          expect(submit.mock.calls[1]?.[0].text).toBe('retain my draft!');
          expect(m.submitted).toEqual([]);
          expect(m.text()).not.toContain('First report');
          expect(m.text()).not.toContain('retain my draft');
        } finally {
          m.unmount();
        }
      },
      15000,
    );
  });
}
