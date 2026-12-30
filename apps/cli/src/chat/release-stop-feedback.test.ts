/** ADR-0291. Visible acknowledgement must not wait for a child's final join. */
import { expect, it } from 'vitest';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { highlightedRow } from '../popups/popup-reducer.js';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import { FRAME_MS } from '../render/tui/tui-constants.js';
import { ReleaseHost } from './release-host.js';
import { cleanups, rig } from './release-run.test-support.js';

const cases = [2, 10, 20].flatMap((sections) =>
  (['home-chat', 'standalone-chat'] as const).map((surface) => ({ sections, surface })),
);

it.each(cases)(
  'acknowledges Stop before releasing active readers in $surface with $sections sections',
  async ({ sections, surface }) => {
    const { context, input, requests, tree, policy } = await rig(sections);
    let unlock = () => {};
    const blocked = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    let waiting = 0;
    const release = new ReleaseHost(
      {
        ...context,
        host: {
          ...context.host,
          buildSession: async (options) => {
            const child = await context.host.buildSession(options);
            return {
              ...child,
              whenHostSafeToClose: async () => {
                await child.whenHostSafeToClose();
                waiting++;
                await blocked;
                waiting--;
              },
            };
          },
        },
      },
      () => input,
    );
    cleanups.push(() => release.close());
    const operator = { ...new WorkerProjection().operator, release };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      stop: () => false,
      result: operator.result,
    });
    const setup = { reports: { surface, activity } };
    const variant = { renderer: 'inline' as const, color: false, size: { cols: 80, rows: 24 } };
    const options = { maxFps: Math.max(1, Math.round(1000 / FRAME_MS)) };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, setup, options)
        : mountStandaloneChat(variant, setup, options);
    // The inline emulator keeps scrollback. Only the last screenful is visible.
    const screen = () => m.frame().slice(-variant.size.rows).join('\n');
    const visible = (label: string) => expect.poll(screen).toContain(label);
    const press = (key: string) => {
      m.skip(2300);
      m.key(key);
    };
    const selected = () => {
      const frame = m.popupFrame();
      return frame && highlightedRow(frame)?.id;
    };
    try {
      await m.settle();
      const view = release.review();
      const run = view && release.confirm(view);
      if (!run) throw Error('Missing release');
      policy.onSend = () => {
        if (requests.length === 1) run.hold('spending', true);
      };
      await visible('Release review');
      await expect.poll(() => requests.length).toBe(1);
      press(KEYS.down);
      await visible('Inspect progress, pause or stop');
      press(KEYS.enter);
      await visible('Resume requests');
      for (let i = 0; i < 8 && selected() !== 'stop'; i++) {
        const before = selected();
        press(KEYS.down);
        await expect.poll(selected).not.toBe(before);
      }
      expect(selected()).toBe('stop');
      press(KEYS.enter);
      await visible('Stop every outstanding reader');
      press(KEYS.enter);
      await visible('Stop all remaining readers?');
      expect(run.inspect().reason).toBeUndefined();
      expect(screen()).not.toMatch(/\bstopped\b/u);
      press(KEYS.ctrlY);
      const stopped = (count: number) =>
        expect
          .poll(() => {
            const frame = screen();
            return /\bstopped\b/u.test(frame) && frame.includes(' ' + count + ' running');
          })
          .toBe(true);
      const readers = Math.min(4, sections);
      await stopped(readers);
      await expect.poll(() => waiting).toBe(readers);
      expect(tree.active).toBe(waiting);
      expect(run.inspect()).toMatchObject({ reason: 'stopped', busy: true, running: waiting });
      unlock();
      await run.done;
      await stopped(0);
      expect(waiting).toBe(0);
      expect(tree.active).toBe(0);
      expect(run.inspect()).toMatchObject({ reason: 'stopped', busy: false, running: 0 });
      expect(requests).toHaveLength(1);
      expect(m.submitted).toEqual([]);
    } finally {
      unlock();
      m.unmount();
    }
  },
);
