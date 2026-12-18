import { describe, expect, it, vi } from 'vitest';
import { LiveEvidence } from '../chat/live-evidence.js';
import { intentLabels, ReportSelection } from '../delegation/report-selection.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { bracketed } from '../render/tui/harness-util.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import { attachmentFixture } from './attachment.test-support.js';

describe.each(['alt', 'inline'] as const)('Activity attachment at 80 by 24 in %s', (renderer) => {
  it.each(['home-chat', 'standalone-chat'] as const)(
    'reviews each page before returning to %s',
    async (surface) => {
      const { activity, review, attach, stop } = attachmentFixture(
        '界 first\n'.repeat(19) + 'last line',
      );
      const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
      const setup = { reports: { surface, activity } };
      const m =
        surface === 'home-chat'
          ? await mountHostedChat(variant, setup)
          : mountStandaloneChat(variant, setup);
      async function key(bytes: string) {
        m.key(bytes);
        await m.settle();
        m.skip(2500);
      }
      try {
        await m.settle();
        await m.typeLine('/activity');
        await vi.waitFor(() => expect(m.text()).toContain('Agents 1'), { timeout: 5000 });
        m.skip(2500);
        await key(KEYS.enter);
        await vi.waitFor(() => expect(m.text()).toContain('Use result in next message'));
        m.skip(2500);
        for (let i = 0; i < 3; i++) await key(KEYS.down);
        await key(KEYS.enter);
        expect(m.text()).toContain('Destination model');
        expect(m.text()).toContain('Local / Chat');
        await key(KEYS.enter);
        expect(m.popups.getSnapshot().depth).toBe(2);
        for (let i = 0; i < 6 && !m.text().includes('last line'); i++) await key(KEYS.pageDown);
        expect(m.text()).toContain('last line');
        await key(KEYS.enter);
        expect(m.text()).toContain('Nothing is sent');
        await key(bracketed('Attach\r'));
        expect(attach).not.toHaveBeenCalled();
        await key(KEYS.down);
        m.key(KEYS.enter);
        await m.settle();
        expect(attach).toHaveBeenCalledTimes(1);
        expect(attach.mock.calls[0]?.[0]).toBe(review);
        expect(m.popups.getSnapshot().open).toBe(false);
        m.key(KEYS.enter);
        await m.settle();
        expect(m.submitted).toEqual([]);
        expect(stop).not.toHaveBeenCalled();
        expect(m.text()).toContain('Nothing sent');
      } finally {
        m.unmount();
      }
    },
    15000,
  );
});

describe.each(['home-chat', 'standalone-chat'] as const)(
  'Worker drafts at 80 by 24 in %s',
  (surface) => {
    it.each(['continue', 'independent', 'handoff'] as const)(
      'reads the whole %s review before preparing a draft',
      async (intent) => {
        const { projection, stop } = attachmentFixture('A report with "quotes" and 界');
        const operator = {
          ...projection.operator,
          contextStatus: () => 'idle' as const,
          recipient: () => 'Local / Reviewer',
        };
        const show = vi.fn();
        const send = vi.fn();
        const attachment = new ReportSelection({
          operator,
          binding: new LiveEvidence({ provider: 'Local', model: 'Chat' }, () => true, vi.fn()),
          idle: () => true,
          valid: () => true,
          destination: 'Local / Chat',
          mode: () => 'plan',
          delivery: () => ({ state: 'sent', label: 'Sent to parent' }),
          show,
          send,
          note: vi.fn(),
        });
        const activity = createDelegationsActivityPort({
          operator: { ...operator, attachment },
          list: () => [],
          result: operator.result,
          stop,
        });
        const variant = {
          renderer: surface === 'home-chat' ? ('alt' as const) : ('inline' as const),
          color: false,
          size: { cols: 80, rows: 24 },
        };
        const setup = { reports: { surface, activity } };
        const m =
          surface === 'home-chat'
            ? await mountHostedChat(variant, setup)
            : mountStandaloneChat(variant, setup);
        async function key(bytes: string) {
          m.key(bytes);
          await m.settle();
          m.skip(2500);
        }
        try {
          await m.settle();
          await m.typeLine('/activity');
          await vi.waitFor(() => expect(m.text()).toContain('Agents 1'), { timeout: 5000 });
          m.skip(2500);
          await key(KEYS.enter);
          await vi.waitFor(() => expect(m.text()).toContain('Use result in next message'));
          m.skip(2500);
          for (let i = 0; i < { continue: 4, independent: 5, handoff: 6 }[intent]; i++)
            await key(KEYS.down);
          await key(KEYS.enter);
          expect(m.text()).toContain('Local / Chat');
          await key(KEYS.enter);
          expect(m.text()).not.toContain('Prepare draft');
          for (let i = 0; i < 6; i++) await key(KEYS.pageDown);
          await key(KEYS.enter);
          expect(m.text()).toContain('Prepare draft');
          expect(show).not.toHaveBeenCalled();
          await key(KEYS.down);
          await key(KEYS.enter);
          expect(show).toHaveBeenCalledWith(
            expect.objectContaining({
              labels: [intentLabels[intent] + ' · Review'],
              phase: 'draft',
            }),
          );
          expect(m.popups.getSnapshot().open).toBe(false);
          expect(send).not.toHaveBeenCalled();
          expect(m.submitted).toEqual([]);
        } finally {
          m.unmount();
          attachment.close();
        }
      },
      15000,
    );
  },
);
