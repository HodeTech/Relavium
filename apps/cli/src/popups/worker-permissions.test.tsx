import { it, expect, vi } from 'vitest';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';

it.each([false, true])(
  'distinguishes long model names before withdrawing only the chosen permission at 80 by 24 (paged %s)',
  async (paged) => {
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const prefix = 'specialist-text-instruct-version-2026-12-18-long-context-production-catalog-';
    const details =
      'Local · worker · chat · Default effort' +
      (paged ? ' · Measured deployment facts'.repeat(48) + ' · End of facts' : '');
    const choices = {
      inspect: () => [
        { title: prefix + 'alpha', details, withdraw: first },
        { title: prefix + 'bravo', details, withdraw: second },
      ],
      review: vi.fn(),
    };
    const operator = { ...new WorkerProjection().operator, choices };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      result: operator.result,
      stop: () => false,
    });
    const m = mountStandaloneChat(
      { renderer: 'inline', color: false, size: { cols: 80, rows: 24 } },
      { reports: { surface: 'standalone-chat', activity } },
    );
    async function key(bytes: string) {
      m.key(bytes);
      await m.settle();
      m.skip(2500);
    }
    try {
      await m.settle();
      await m.typeLine('/activity');
      await vi.waitFor(() => expect(m.text()).toContain('Model permissions'), { timeout: 5000 });
      m.skip(2500);
      await key(KEYS.enter);
      await key(KEYS.down);
      await key(KEYS.down);
      await key(KEYS.enter);
      expect(m.text()).toContain('bravo');
      if (paged) {
        await key(KEYS.enter);
        expect(m.text()).not.toContain('Withdraw this permission?');
        for (let i = 0; i < 6 && !m.text().includes('End of facts'); i++) await key(KEYS.pageDown);
        expect(m.text()).toContain('End of facts');
        await key(KEYS.enter);
      }
      expect(m.text()).toContain('Withdraw this permission?');
      expect(m.text()).toContain('bravo');
      expect(first).not.toHaveBeenCalled();
      expect(second).not.toHaveBeenCalled();
      await key(KEYS.down);
      await key(KEYS.enter);
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledOnce();
    } finally {
      m.unmount();
    }
  },
  15000,
);
