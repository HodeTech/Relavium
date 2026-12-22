import './force-color.js';

import { noInstructions } from '../../instructions/options.js';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cleanup } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildChatSession } from '../../chat/session-host.js';
import { scriptedResolver } from '../../chat/test-support.js';
import { createChatModeControl } from '../../commands/chat.js';
import { resolveConfig } from '../../config/resolve.js';
import { chatGrid } from './chat-grid.js';
import { MODE_CHANGE_RUNNING_NOTICE } from './chat-input.js';
import {
  mountHostedChat,
  mountStandaloneChat,
  type ChatMount,
} from './surface-matrix/chat-host.js';
import type { Variant } from './surface-matrix/variants.js';

/**
 * SE7-1 (the scoped security sitting of unit 7): the notification channel is held while a chat's hint row is not drawn. Before the chat drew a
 * hint row while a turn runs, a running turn was one of those states, and the hosts held the channel for it. Since the prompt block draws the
 * hint row of a running turn (and `hintFor` already prefers a notification), the hold made the refusal of a mode change SILENT while the turn
 * ran and STALE after it (`Mode changes apply between turns · Esc stops the running turn` appearing when nothing runs). These tests mount the
 * REAL hosts (`ChatApp` for the stand-alone chat, `RootApp` for the Home's chat) over their real notification channels, with a store whose turn
 * is running: the notice an announcement writes onto the channel must be on the hint row within a frame, in both renderers and both hosts.
 */
afterEach(cleanup);

const HOSTS = ['standalone-chat', 'chat'] as const;
type Host = (typeof HOSTS)[number];

const variant = (renderer: 'alt' | 'inline'): Variant => ({
  renderer,
  color: false,
  size: { cols: 100, rows: 30 },
});

const turnCompleted = {
  type: 'session:turn_completed' as const,
  sessionId: 'matrix-session',
  sequenceNumber: 2,
  timestamp: '2026-11-26T00:00:01.000Z',
  stopReason: 'stop' as const,
  tokensUsed: { input: 1, output: 1 },
};
const turnStarted = {
  type: 'session:turn_started' as const,
  sessionId: 'matrix-session',
  sequenceNumber: 1,
  timestamp: '2026-11-26T00:00:00.000Z',
};

async function mountIn(host: Host, renderer: 'alt' | 'inline'): Promise<ChatMount> {
  const setup = {
    prepare: (store: ChatMount['store']) => store.appendUser('hi'),
    standalone: { provider: 'anthropic' },
    hosted: { session: { provider: 'anthropic' } },
  };
  const mount =
    host === 'chat'
      ? await mountHostedChat(variant(renderer), setup)
      : mountStandaloneChat(variant(renderer), setup);
  await mount.settle();
  return mount;
}

/** The last row of the live frame, as it is drawn: the hint row of the prompt block. */
const lastRow = (mount: ChatMount): string =>
  mount
    .frame()
    .filter((row) => row.trim() !== '')
    .at(-1) ?? '';

/** The hint row stands in the content column of the grid (unit 9): the margin to its left is blank, 8 columns at the 100 of these mounts. */
const GAP = ' '.repeat(chatGrid(100).margin);

/** The hint row's words: the last row of the live frame without the margin it begins after (a row that does not begin with one is returned whole). */
const hintRow = (mount: ChatMount): string => {
  const row = lastRow(mount);
  return row.startsWith(GAP) ? row.slice(GAP.length) : row;
};

describe.each(HOSTS)('a notification raised while a turn runs, in the %s host', (host) => {
  it.each(['alt', 'inline'] as const)(
    'is on the hint row within a frame (%s renderer), with the running hint under it gone for its few seconds',
    async (renderer) => {
      const m = await mountIn(host, renderer);
      try {
        m.store.apply(turnStarted);
        await m.until(() => hintRow(m).startsWith('Enter queue'));
        expect(hintRow(m), 'the running hint is the hint row before the notification').toMatch(
          /^Enter queue \| \[Ctrl\+C\] stop & arm exit \| Esc stops the turn$/u,
        );
        expect(lastRow(m), 'the hint row starts at the content column').toMatch(/^ {8}Enter/u);
        m.notifications.notify(MODE_CHANGE_RUNNING_NOTICE, undefined, 'mode');
        const shown = await m.until(() => hintRow(m).includes('Mode changes apply between turns'));
        expect(shown, m.text()).toBe(true);
        expect(hintRow(m)).toContain('[Ctrl+C] stop & arm | Esc stop');
        expect(
          m.notifications.getSnapshot().held,
          'the channel is not held by a turn that is running',
        ).toBe(false);
      } finally {
        m.unmount();
      }
    },
  );

  it('keeps the queue review action in the inline hint while paused', async () => {
    const m = await mountIn(host, 'inline');
    try {
      m.store.updateQueue((queue) => ({
        ...queue,
        paused: true,
        items: [{ text: 'next', attachments: [], noteEligible: true, bytes: 4 }],
      }));
      m.notifications.notify('Waiting for input');
      expect(
        await m.until(() => hintRow(m).includes('Waiting for input | [Ctrl+C] review queue')),
        m.text(),
      ).toBe(true);
    } finally {
      m.unmount();
    }
  });

  it('keeps inline feedback through silence, then advances once per paste or fresh key', async () => {
    const m = await mountIn(host, 'inline');
    try {
      // An inline notice must never schedule a timeout, even when queued.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        m.notifications.notify('Previous action saved');
        m.notifications.notify('Check this choice');
        await vi.advanceTimersByTimeAsync(3200);
      } finally {
        vi.useRealTimers();
      }
      expect(await m.until(() => hintRow(m).includes('Previous action saved'))).toBe(true);
      expect(hintRow(m)).toContain(
        'Previous action saved | [Ctrl+C] ' +
          (host === 'chat' ? 'back to Home (twice)' : 'end (twice)'),
      );
      m.key('\u001b[200~hello\u001b[201~');
      expect(await m.until(() => hintRow(m).includes('Check this choice'))).toBe(true);
      expect(hintRow(m)).toContain('Check this choice | [Ctrl+C] review draft');
      m.key('x');
      expect(await m.until(() => m.notifications.getSnapshot().current === undefined)).toBe(true);
      expect(m.text()).toContain('hellox');
    } finally {
      m.unmount();
    }
  }, 10000);

  it('still holds the channel where the hint row is not drawn: while the history search owns the bottom of the view', async () => {
    const m = await mountIn(host, 'alt');
    try {
      expect(m.notifications.getSnapshot().held).toBe(false);
      m.key('\u0012'); // Ctrl+R
      await m.until(() => m.text().includes('search'));
      await m.until(() => m.notifications.getSnapshot().held);
      expect(m.notifications.getSnapshot().held).toBe(true);
    } finally {
      m.unmount();
    }
  });
});

/**
 * The whole path with the PRODUCTION control: `Shift+Tab` in a mounted chat while a turn runs reaches the real mode control, whose refusal is
 * announced on the host's real channel. The channel's hold is what made it silent, so nothing here stubs the hold; when the turn ends the control
 * withdraws the refusal, so the hint row goes back to the idle hint at once.
 */
describe.each(HOSTS)(
  'Shift+Tab while a turn runs, through the real mode control, in the %s host',
  (host) => {
    const SHIFT_TAB = '\x1b[Z';
    const dirs: string[] = [];
    const closers: (() => Promise<void>)[] = [];
    afterEach(async () => {
      for (const close of closers.splice(0)) await close();
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    async function mountWithControl(renderer: 'alt' | 'inline'): Promise<ChatMount> {
      const workspace = mkdtempSync(join(tmpdir(), 'relavium-notification-running-'));
      dirs.push(workspace);
      const built = await buildChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: resolveConfig({}).chat,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        agentRef: undefined,
        cwd: workspace,
        providers: scriptedResolver([]),
        projectConfigDir: undefined,
        now: Date.now,
        uuid: randomUUID,
      });
      closers.push(async () => {
        built.session.cancel();
        await built.whenHostSafeToClose();
        await built.closeOutputStore?.();
        await built.closeMcp?.();
      });
      const holder: { mount?: ChatMount } = {};
      let onModeChange: ((mode: 'ask' | 'plan' | 'accept-edits' | 'auto') => void) | undefined;
      const setup = {
        prepare: (store: ChatMount['store']) => {
          store.appendUser('hi');
          const control = createChatModeControl(built, store, {
            announce: (text, topic) => holder.mount?.notifications.notify(text, undefined, topic),
            commandPaths: undefined,
          });
          onModeChange = (mode) => {
            control.onModeChange(mode);
          };
        },
        standalone: {
          provider: 'anthropic',
          onModeChange: (mode: 'ask' | 'plan' | 'accept-edits' | 'auto') => onModeChange?.(mode),
        },
        hosted: {
          session: {
            provider: 'anthropic',
            onModeChange: (mode: 'ask' | 'plan' | 'accept-edits' | 'auto') => onModeChange?.(mode),
          },
        },
      };
      const mounted =
        host === 'chat'
          ? await mountHostedChat(variant(renderer), setup)
          : mountStandaloneChat(variant(renderer), setup);
      holder.mount = mounted;
      await mounted.settle();
      return mounted;
    }

    it.each(['alt', 'inline'] as const)(
      'says the refusal on the hint row while the turn runs and not after it ends (%s renderer)',
      async (renderer) => {
        const m = await mountWithControl(renderer);
        try {
          m.store.apply(turnStarted);
          await m.until(() => hintRow(m).startsWith('[Ctrl+C]'));
          m.key(SHIFT_TAB);
          const shown = await m.until(() =>
            hintRow(m).includes('Mode changes apply between turns'),
          );
          expect(shown, m.text()).toBe(true);
          expect(m.store.getSnapshot().mode, 'record-first: the mode did not change').toBe('ask');
          m.store.apply(turnCompleted);
          const gone = await m.until(() => !m.text().includes('Mode changes apply between turns'));
          expect(gone, `the refusal outlived the turn it spoke about:\n${m.text()}`).toBe(true);
          expect(hintRow(m)).toMatch(/^\[\/\] commands/u);
        } finally {
          m.unmount();
        }
      },
    );

    it.each(['alt', 'inline'] as const)(
      'at the idle, empty prompt `Shift+Tab`, which the idle hint lists, changes the mode the status line names (%s renderer)',
      async (renderer) => {
        const m = await mountWithControl(renderer);
        try {
          expect(hintRow(m), 'the idle hint lists the key it is about to be pressed for').toContain(
            ' | Shift+Tab mode | ',
          );
          expect(m.text()).toContain(' | ask mode | ');
          m.key(SHIFT_TAB);
          const changed = await m.until(() => m.text().includes(' | plan mode | '));
          expect(changed, m.text()).toBe(true);
          expect(m.store.getSnapshot().mode).toBe('plan');
        } finally {
          m.unmount();
        }
      },
    );
  },
);
