/**
 * A notification is HELD (queued, unspent, not drawn) while the Home cannot draw the row it lives on (MVP-11 unit 7, round 2; `notificationHeld`
 * in `home-app.tsx`): a terminal below the Home's floor (80×24) shows the "too small" card in place of the body, so a notification raised then
 * waits for the terminal to grow back and is shown whole. At the floor itself it is shown at once.
 */
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';

import { createNotificationChannel } from '../../popups/notifications.js';
import { settleFrames, withoutStyles } from './harness-util.js';
import { RootApp } from './home-app.js';
import { createHomeController, type HomeChatSession } from './home-controller.js';
import { snapshotOf } from './home-controller.test-support.js';

afterEach(cleanup);

const SAID = 'Global startup default saved: plan.';

function mount(size: { readonly cols: number; readonly rows: number }, inline = false) {
  const notifications = createNotificationChannel({ inline, schedule: () => () => {} });
  const controller = createHomeController({
    startChat: () => new Promise<HomeChatSession>(() => {}),
    homeStore: { read: () => snapshotOf({ isEmpty: true }) },
    announce: (text) => notifications.notify(text),
    onExit: () => {},
    onError: (cause) => {
      throw cause;
    },
  });
  const harness = render(
    <RootApp
      controller={controller}
      notifications={notifications}
      nowMs={() => 0}
      color={false}
      alternateScreen={!inline}
      getSize={() => size}
      subscribeResize={() => () => {}}
    />,
  );
  return {
    controller,
    notifications,
    press: (key: string) => harness.stdin.write(key),
    frame: (): string => withoutStyles(harness.lastFrame() ?? ''),
  };
}

describe('a notification raised while the terminal is below the Home’s floor is held', () => {
  it.each([false, true])(
    'acknowledges an idle update action on the next key (inline %s)',
    async (inline) => {
      const m = mount({ cols: 80, rows: 24 }, inline);
      await settleFrames();
      m.notifications.notify('Update on hold. Open /update to review.', undefined, 'updates');
      await settleFrames();
      expect(m.frame()).toContain('Open /update to review.');
      m.press('a');
      await settleFrames();
      expect(m.frame()).not.toContain('Open /update to review.');
      expect(m.controller.getSnapshot().input.text).toBe('a');
    },
  );
  it.each([
    [79, 24],
    [80, 23],
    [60, 20],
  ] as const)('at %i×%i it waits in the queue and is not drawn', async (cols, rows) => {
    const m = mount({ cols, rows });
    await settleFrames();
    m.notifications.notify(SAID);
    await settleFrames();
    expect(m.notifications.getSnapshot().queued, 'unspent').toBe(1);
    expect(m.frame()).toContain(' | ' + String(cols) + 'x' + String(rows));
    expect(m.frame()).not.toContain(SAID);
  });

  it('keeps the exit beside a long persistent inline notice at 80 columns', async () => {
    const m = mount({ cols: 80, rows: 24 }, true);
    await settleFrames();
    m.notifications.notify('Saved ' + 'wide text '.repeat(12));
    await settleFrames();
    expect(
      m
        .frame()
        .split('\n')
        .find((row) => row.includes('Saved')),
    ).toContain('... | [Ctrl+D] exit');
  });

  it('at the floor (80×24) the same notification is shown at once', async () => {
    const m = mount({ cols: 80, rows: 24 });
    await settleFrames();
    m.notifications.notify(SAID);
    await settleFrames();
    expect(m.frame()).toContain(SAID);
  });
});

it('holds a notification during discard review and releases it on Keep', async () => {
  const m = mount({ cols: 80, rows: 24 });
  await settleFrames();
  m.controller.handlePaste('draft');
  m.controller.handleKey('c', { ctrl: true });
  await settleFrames();
  expect(m.frame()).toContain('Discard this draft?');
  expect(m.frame()).toContain(' | [Ctrl+N] Keep | ');
  m.notifications.notify(SAID);
  expect(m.notifications.getSnapshot().queued).toBe(1);
  expect(m.frame()).not.toContain(SAID);
  m.controller.discard.keep();
  await settleFrames();
  expect(m.frame()).toContain(SAID);
});
