import { it, expect, vi } from 'vitest';
import { WorkerChoices } from '../delegation/worker-choices.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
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

it.each(['home-chat', 'standalone-chat'] as const)(
  'withdraws only the selected assignment on a shared model in %s',
  async (surface) => {
    const choices = new WorkerChoices({
      parent: { provider: 'openai', model: 'parent' },
      catalog: {
        load: () => ({
          entries: [
            {
              provider: 'openai',
              modelId: 'review',
              displayName: 'Review',
              available: true,
              priceKnown: false,
              pricingSource: 'none',
              deprecated: false,
            },
          ],
          refreshedAt: undefined,
        }),
        captureConnection: () => () => true,
      },
      review: (request) => {
        request.decision([0], 'task');
        return Promise.resolve(true);
      },
      capped: () => false,
      current: () => true,
      parentCurrent: () => true,
      mode: () => 'ask',
    });
    async function assign(id: string) {
      const turn = {};
      const end = choices.beginTurn(turn);
      try {
        const offer = await choices.browse(
          { purpose: 'worker', tools: false, review: true },
          1,
          turn,
        );
        if (!('models' in offer) || !offer.models[0]) throw new Error('Missing choice');
        const route = choices.admit({ key: offer.models[0].choice }, 'worker', false, {});
        if ('reason' in route) throw new Error(route.reason);
        choices.identifyAssignment(route.owner, id, 1);
        return route;
      } finally {
        end();
      }
    }
    const first = await assign('work-aaa'),
      second = await assign('work-bbb');
    const operator = { ...new WorkerProjection().operator, choices: choices.actions };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      result: operator.result,
      stop: () => false,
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
      await vi.waitFor(() => expect(m.text()).toContain('Model permissions'), { timeout: 5000 });
      m.skip(2500);
      await key(KEYS.enter);
      await key(KEYS.down);
      await key(KEYS.down);
      await key(KEYS.enter);
      expect(m.text()).toContain('work-bbb');
      expect(m.text()).not.toContain('work-aaa');
      expect(m.text()).toContain('revision 1');
      expect(first.valid() && second.valid()).toBe(true);
      await key(KEYS.down);
      await key(KEYS.enter);
      expect(first.valid()).toBe(true);
      expect(second.valid()).toBe(false);
    } finally {
      m.unmount();
      choices.close();
    }
  },
  15000,
);

it('reports a rejected model review after both popup frames close', async () => {
  const review = vi.fn(() => Promise.reject(new Error('private')));
  const operator = { ...new WorkerProjection().operator, choices: { inspect: () => [], review } };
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
  try {
    await m.settle();
    await m.typeLine('/activity');
    await vi.waitFor(() => expect(m.text()).toContain('Model permissions'), { timeout: 5000 });
    for (const key of [KEYS.enter, KEYS.down, KEYS.enter]) {
      m.skip(2500);
      m.key(key);
      await m.settle();
    }
    expect(review).toHaveBeenCalledOnce();
    expect(m.popupFrame()).toBeUndefined();
    await vi.waitFor(() => expect(m.text()).toContain('Model review unavailable.'));
    expect(m.text()).not.toContain('private');
  } finally {
    m.unmount();
  }
});
