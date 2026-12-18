import { describe, expect, it, vi } from 'vitest';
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
