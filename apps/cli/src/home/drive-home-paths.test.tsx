import { nameFixture } from '../chat/name-test-support.js';
import { confirmClear } from '../render/tui/confirm-clear.test-support.js';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import type { ToolApprovalLiveContext, ToolApprovalRequest } from '@relavium/core';
import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import { createElement } from 'react';
import { expect, it, vi, type MockInstance } from 'vitest';

import {
  buildChatSession,
  type BuildChatSessionOptions,
  type BuiltChatSession,
} from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { prepareOperatorSetting, prepareTurnLimitPreferences } from '../config/write.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import { queueDraft } from '../render/tui/queue-host.js';
import { pauseQueue, settleQueueTurn } from '../render/tui/type-ahead-queue.js';
import { mountInk, type InkMount } from '../render/tui/surface-matrix/mount.js';
import { captureIo } from '../test-support.js';
import { driveHome } from './drive-home.js';

vi.mock('../secrets/os-keychain.js', () => ({
  createOsKeychainStore: () => ({ get: () => null, set: () => undefined, delete: () => false }),
}));

/**
 * What the real `driveHome` hands the Home it mounts names a directory as the rest of the CLI does ([ADR-0145](../../../../docs/decisions/0145-the-cli-has-one-surface-language.md)
 * §8: project-relative or from `~`, never absolute unless it is outside both): the directory a command runs in on the card of the chat the
 * Home hosts, and no directory at all on the work page's session rows. The wire is the host's (`commandPaths` of the chat handler) and a
 * controller test that is handed fake props proves nothing of it, so this drives the real host, mounts the props it built, and reads the screen.
 */
const REQUEST: ToolApprovalRequest = {
  toolId: 'run_command',
  action: 'process',
  preview: { command: 'npm test' },
  unredactedPreview: { command: 'npm test' },
  argv: ['npm', 'test'],
  commandAdmitted: false,
};
const LIVE: ToolApprovalLiveContext = {
  callId: 'call',
  preview: {
    kind: 'operation',
    target: 'npm test',
    fields: [
      { name: '', value: 'npm' },
      { name: '', value: 'test' },
    ],
  },
};

interface Host {
  readonly props: RootAppProps;
  /** The roots the test's directories are named against. */
  readonly cwd: string;
  readonly homeDir: string;
  /** The turn policy the real chat handler pushed to the session the Home built. */
  readonly policy: () => Parameters<BuiltChatSession['session']['setTurnPolicy']>[0] | undefined;
  readonly db: import('@relavium/db').Db;
  readonly sessions: ReturnType<typeof createSessionStore>;
  readonly built: () => BuiltChatSession | undefined;
  readonly chatConfig: () => BuildChatSessionOptions['chat'] | undefined;
  /** Mount the props the host built, as the terminal would show them. */
  readonly mount: () => InkMount;
}

async function withHome(
  use: (host: Host) => Promise<void>,
  chat: Partial<BuildChatSessionOptions['chat']> = {},
  replies = [textTurn('first'), textTurn('queued reply')],
): Promise<void> {
  const f = invocationFixture();
  const client = createClient(':memory:');
  runMigrations(client.db);
  const sessions = createSessionStore(client.db);
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-home-paths-')));
  const homeDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-home-paths-operator-')));
  let props: RootAppProps | undefined;
  let built: BuiltChatSession | undefined;
  let chatConfig: BuildChatSessionOptions['chat'] | undefined;
  let policyPushes: MockInstance<BuiltChatSession['session']['setTurnPolicy']> | undefined;
  let id = 0;
  let finishRender = () => {};
  const exited = new Promise<void>((resolve) => {
    finishRender = resolve;
  });
  const running = driveHome({
    homeDir,
    invocation: f.invocation,
    io: { ...captureIo().io, stdoutIsTty: true, stdinIsTty: true },
    global: {
      cwd,
      json: false,
      color: false,
      configPath: join(cwd, 'absent-global.toml'),
      verbosity: 'normal',
    },
    providers: scriptedResolver(replies),
    now: () => Date.parse('2026-11-25T00:00:00.000Z'),
    uuid: () => `home-paths-${++id}`,
    buildSession: async (options) => {
      chatConfig = options.chat;
      built = await buildChatSession({ ...options, chat: { ...options.chat, ...chat } });
      policyPushes = vi.spyOn(built.session, 'setTurnPolicy');
      return built;
    },
    openSessionStore: () => ({
      store: sessions,
      db: client.db,
      close: () => client.sqlite.close(),
    }),
    // the test's mount draws the frames, its keys are the controller's: the Home's pages swap instead of sliding (MVP-11 unit 7)
    pageSlide: false,
    // The real controller, session and store; the mount below is the test's, over the props the host built.
    render: (value) => {
      props = value;
      value.onRendererReady?.(async (publish) => {
        await publish?.();
      });
      return {
        unmount: finishRender,
        waitUntilExit: () => exited,
        waitUntilRenderFlush: () => Promise.resolve(),
      };
    },
    getSize: () => ({ cols: 120, rows: 40 }),
    subscribeResize: () => () => {},
    subscribeSignals: () => () => {},
    subscribeProcessExit: () => () => {},
    jobControlLifecycle: {
      supported: false,
      onSuspend: () => () => {},
      onContinue: () => () => {},
      suspendSelf: () => {},
    },
  });
  try {
    if (props === undefined) throw new Error('Expected the Home to be mounted.');
    const hostProps = props;
    await use({
      props: hostProps,
      cwd,
      homeDir,
      policy: () => policyPushes?.mock.calls.at(-1)?.[0],
      sessions,
      db: client.db,
      built: () => built,
      chatConfig: () => chatConfig,
      mount: () =>
        mountInk(createElement(RootApp, hostProps), {
          renderer: hostProps.alternateScreen === true ? 'alt' : 'inline',
          color: false,
          size: { cols: 120, rows: 40 },
        }),
    });
  } finally {
    finishRender();
    await running;
    vi.restoreAllMocks();
    if (client.sqlite.open) client.sqlite.close();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  }
}

/** Type a first message and wait for the chat the Home builds for it to be idle. */
async function startChat(host: Host): Promise<void> {
  const { controller } = host.props;
  for (const char of 'hello world') controller.handleKey(char, {});
  controller.handleKey('', { return: true });
  await vi.waitFor(() => {
    expect(controller.getSnapshot().session).toBeDefined();
    expect(controller.getSnapshot().submitBusy).toBe(false);
  });
}

const rowsOf = (mount: InkMount): string[] => mount.frame().map((line) => line.trim());

it('takes a saved operator preference on the next Home chat build', async () => {
  await withHome(async (host) => {
    const options = {
      cwd: host.cwd,
      home: host.homeDir,
      configPath: join(host.cwd, 'absent-global.toml'),
    };
    prepareTurnLimitPreferences({ max_turns: 5, max_tool_turns: 12 }, options).publish();
    prepareOperatorSetting('preferences.auto_compact', false, options).publish();
    prepareOperatorSetting('preferences.compact_threshold', 0.72, options).publish();
    await startChat(host);
    const prior = host.built();
    expect(prior?.session.turnLimits).toMatchObject({ max_turns: 5, max_tool_turns: 12 });
    expect(host.chatConfig()).toMatchObject({ autoCompact: false, compactThreshold: 0.72 });
    prepareTurnLimitPreferences({ max_turns: null, max_tool_turns: 24 }, options).publish();
    prepareOperatorSetting('preferences.auto_compact', null, options).publish();
    prepareOperatorSetting('preferences.compact_threshold', null, options).publish();
    expect(prior?.session.turnLimits).toMatchObject({ max_turns: 5, max_tool_turns: 12 });
    const { controller } = host.props;
    for (const char of '/clear') controller.handleKey(char, {});
    controller.handleKey('', { return: true });
    confirmClear(controller);
    await vi.waitFor(() => {
      expect(controller.getSnapshot().submitBusy).toBe(false);
      const current = host.built();
      expect(current?.sessionId).not.toBe(prior?.sessionId);
      expect(current?.session.turnLimits).toMatchObject({
        max_turns: undefined,
        max_tool_turns: 24,
      });
      expect(host.chatConfig()).toMatchObject({
        autoCompact: undefined,
        compactThreshold: undefined,
      });
    });
  });
});

it.each([false, true])(
  'forwards the Home queue claim to real session admission (stop during preparation %s)',
  async (stop) => {
    await withHome(async (host) => {
      await startChat(host);
      const { controller } = host.props;
      const active = controller.getSnapshot().session;
      const built = host.built();
      if (active === undefined || built?.instructions === undefined)
        throw new Error('Expected chat.');
      const send = vi.spyOn(built.session, 'sendMessage');
      expect(queueDraft(active.store, 'queued message', [], true)).toBe(true);
      expect(queueDraft(active.store, 'with this clarification', [], true)).toBe(true);
      active.store.updateQueue(pauseQueue);
      let release: () => void = () => undefined;
      const readiness = vi.spyOn(built.instructions, 'ready');
      if (stop) {
        const ready = new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        });
        readiness.mockReturnValueOnce(ready);
      }
      try {
        controller.handleKey('', { return: true });
        if (stop) {
          await vi.waitFor(() => expect(readiness).toHaveBeenCalled());
          expect(active.store.getSnapshot().queue.release).toBeDefined();
          controller.handleKey('', { escape: true });
          expect(active.store.getSnapshot().queue.release).toBeUndefined();
          release();
        }
        await vi.waitFor(() => {
          expect(active.store.getSnapshot().queue.release).toBeUndefined();
          expect(controller.getSnapshot().submitBusy).toBe(false);
        });
        if (stop) {
          expect(send).not.toHaveBeenCalled();
          expect(active.store.getSnapshot().queue.items).toHaveLength(2);
        } else {
          const batch = 'queued message\n\nwith this clarification';
          expect(send).toHaveBeenCalledExactlyOnceWith(batch);
          expect(active.store.getSnapshot().queue.items).toHaveLength(0);
          expect(controller.getSnapshot().historyEntries).toContain(batch);
        }
      } finally {
        release();
      }
    });
  },
);

it('releases a single queued turn automatically past the former session cap', async () => {
  await withHome(
    async (host) => {
      await startChat(host);
      const active = host.props.controller.getSnapshot().session;
      const built = host.built();
      if (active === undefined || built === undefined) throw new Error('Expected an active chat');
      for (let turn = built.session.completedTurnCount; turn < 49; turn += 1)
        await built.session.sendMessage('earlier turn');
      expect(built.session.completedTurnCount).toBe(49);
      expect(queueDraft(active.store, 'prepare the report', [], true)).toBe(true);
      expect(queueDraft(active.store, 'show only totals', [], true)).toBe(true);
      await built.session.sendMessage('turn 50');
      await vi.waitFor(() => {
        expect(built.session.completedTurnCount).toBe(51);
        expect(active.store.getSnapshot().queue.items).toHaveLength(0);
        expect(host.props.controller.getSnapshot().historyEntries).toContain(
          'prepare the report\n\nshow only totals',
        );
      });
    },
    {},
    Array.from({ length: 51 }, () => textTurn('reply')),
  );
});

it.each(['turn_limit', 'budget_exceeded'] as const)(
  'retains the whole waiting turn when the next turn is blocked by %s',
  async (code) => {
    const limited = code === 'turn_limit';
    await withHome(
      async (host) => {
        await startChat(host);
        const { controller } = host.props;
        const active = controller.getSnapshot().session;
        const built = host.built();
        if (active === undefined || built === undefined) throw new Error('Expected an active chat');
        expect(active.store.getSnapshot().state.sessionTurnCap).toBe(limited ? 1 : undefined);
        // Establish a real charged turn before testing rejection of the much larger queued draft.
        expect(built.session.lastRequestComposition()).toBeDefined();
        expect(
          host.sessions.loadFull(built.sessionId)?.messages.filter((m) => m.role === 'user'),
        ).toHaveLength(1);
        const completion = vi.fn();
        const unsubscribe = built.handle.subscribe((event) => {
          if (event.type === 'session:turn_completed') completion(event.error?.code);
        });
        try {
          const drafts = limited
            ? ['prepare the report', 'show only totals']
            : [
                'prepare the report ' + 'details '.repeat(7000),
                'show only totals ' + 'counts '.repeat(8000),
              ];
          for (const draft of drafts) expect(queueDraft(active.store, draft, [], true)).toBe(true);
          const priorRequest = built.session.lastRequestComposition();
          active.store.updateQueue((queue) => settleQueueTurn(queue, true));
          await vi.waitFor(() => {
            if (limited) expect(completion).not.toHaveBeenCalled();
            else expect(completion).toHaveBeenCalledExactlyOnceWith(code);
            const { state, queue } = active.store.getSnapshot();
            expect(state.sessionTurnCap).toBe(limited ? 1 : undefined);
            expect(queue.opening).toBeUndefined();
            expect(queue.paused).toBe(true);
            expect(queue.items.map(({ text }) => text)).toEqual(drafts);
          });
          expect(built.session.lastRequestComposition()).toBe(priorRequest);
          expect(controller.getSnapshot().historyEntries).toEqual(['hello world']);
          if (limited) {
            controller.handleKey('', { return: true });
            expect(active.store.getSnapshot().queue.items).toHaveLength(2);
            expect(completion).not.toHaveBeenCalled();
            controller.handleKey('c', { ctrl: true });
            expect(active.store.getSnapshot().queue.items).toHaveLength(2);
            const review = controller.discard.getSnapshot();
            if (!review) throw new Error('Missing discard review');
            controller.discard.shown(review, () => true);
            const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3000);
            try {
              controller.handleKey('y', { ctrl: true });
            } finally {
              clock.mockRestore();
            }
            const discarded = active.store.getSnapshot();
            expect(discarded.queue.items).toHaveLength(0);
            expect(discarded.state.warnings).toContain('2 queued messages discarded');
            expect(discarded.state.warnings).not.toContain(
              'Waiting messages kept · review before retrying',
            );
          }
          const saved = host.sessions.loadFull(built.sessionId);
          expect(saved?.messages.filter((message) => message.role === 'user')).toHaveLength(1);
        } finally {
          unsubscribe();
        }
      },
      limited
        ? { maxTurns: 1 }
        : { maxTokens: 32, maxCostMicrocents: 650_000, onExceed: 'fail', strictCostCap: true },
    );
  },
);

it('the card of the command a Home-hosted chat asks about names the directory from the project, as the real handler passes the roots', async () => {
  await withHome(async (host) => {
    await startChat(host);
    const session = host.props.controller.getSnapshot().session;
    if (session === undefined) throw new Error('Expected the chat the Home hosts.');
    void host
      .policy()
      ?.confirm?.(REQUEST, undefined, LIVE)
      ?.catch(() => undefined);
    await vi.waitFor(() => expect(session.store.getSnapshot().approval).toBeDefined());
    const approval = session.store.getSnapshot().approval;
    // The facts keep the absolute directory (the protected-path check reads it) and carry the roots the card shortens it against.
    expect(approval?.facts?.cwd).toBe(host.cwd);
    expect(approval?.facts?.paths).toEqual({
      cwd: host.cwd,
      home: host.homeDir,
      win32: process.platform === 'win32',
    });
    const mount = host.mount();
    try {
      await mount.until(() => mount.frame().some((line) => line.includes('Runs in:')));
      await mount.settle();
      const row = mount.frame().find((line) => line.includes('Runs in:')) ?? '';
      expect(row, mount.frame().join('\n')).toContain(
        `Runs in: . (project root: ${basename(host.cwd)})`,
      );
      expect(row).not.toContain(host.cwd);
    } finally {
      mount.unmount();
      session.store.sealToolPreviews(); // a card still open is cancelled, not answered
    }
    host.props.controller.handleKey('c', { ctrl: true });
    host.props.controller.handleKey('c', { ctrl: true });
    await vi.waitFor(() => expect(host.props.controller.getSnapshot().mode).toBe('home'));
    host.props.controller.handleKey('c', { ctrl: true });
    host.props.controller.handleKey('c', { ctrl: true });
  });
});

it('the strip of the Home the host mounts lists this directory’s sessions only: the others are `/resume`’s, and no row names a directory (every row is this one’s)', async () => {
  await withHome(async (host) => {
    await startChat(host);
    const session = host.props.controller.getSnapshot().session;
    if (session === undefined) throw new Error('Expected the chat the Home hosts.');
    const record = host.sessions.loadFull(session.sessionId)?.session;
    if (record === undefined) throw new Error('Expected the durable session record.');
    const inProject = join(host.cwd, 'packages', 'app');
    mkdirSync(inProject, { recursive: true });
    const places = [
      ['in-project', inProject],
      ['in-home', join(host.homeDir, 'other')],
      ['elsewhere', '/opt/shared/tools'],
    ] as const;
    places.forEach(([name, workingDir], index) => {
      host.sessions.createSession({
        ...record,
        id: `strip-${name}`,
        title: `Strip ${name}`,
        context: { ...record.context, workingDir },
        updatedAt: `2026-11-25T00:00:0${String(index + 1)}.000Z`,
      });
      nameFixture(host.db, `strip-${name}`, workingDir, `Strip ${name}`);
    });
    // Back to the Home, which reads the strip again.
    const { controller } = host.props;
    for (const char of '/cancel') controller.handleKey(char, {});
    controller.handleKey('', { return: true });
    await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
    const mount = host.mount();
    try {
      // the sessions are the work page's rows (MVP-11 unit 7): down to them
      controller.handleKey('', { downArrow: true });
      await mount.until(() => rowsOf(mount).join('\n').includes('hello world | just now'));
      await mount.settle();
      const rows = rowsOf(mount);
      // The Home lists this directory's work only (MVP-11 unit 7): the chat it hosted is here, one row with no directory line under it (every
      // row is this directory's); the sessions of a directory below it, of the home and of elsewhere are other directories', reachable in
      // `/resume` (the next test, which names each one's directory), not on the strip.
      // the built-in chat agent is not named on a session's row (round 2: it said nothing a row of a Home that mostly chats could use)
      expect(rows.join('\n'), mount.frame().join('\n')).toContain('hello world | just now');
      expect(rows, 'no directory line under a session').not.toContain('. (project root)');
      for (const away of ['packages/app', '~/other', '/opt/shared/tools'])
        expect(rows, away).not.toContain(away);
      expect(rows.join('\n')).not.toContain('Strip ');
      expect(rows.join('\n')).not.toContain(host.cwd);
      expect(controller.getSnapshot().snapshot.totals.sessions).toBe(1);
    } finally {
      mount.unmount();
    }
    controller.handleKey('c', { ctrl: true });
    controller.handleKey('c', { ctrl: true });
  });
});

it('the resume picker of the Home, in All directories, names each session’s directory from the project or the home, as the real handler passes the roots', async () => {
  await withHome(async (host) => {
    await startChat(host);
    const session = host.props.controller.getSnapshot().session;
    if (session === undefined) throw new Error('Expected the chat the Home hosts.');
    const record = host.sessions.loadFull(session.sessionId)?.session;
    if (record === undefined) throw new Error('Expected the durable session record.');
    const places = [
      ['in-project', join(host.cwd, 'packages', 'app')],
      ['in-home', join(host.homeDir, 'other')],
      ['elsewhere', '/opt/shared/tools'],
    ] as const;
    places.forEach(([name, workingDir], index) => {
      host.sessions.createSession({
        ...record,
        id: `pick-${name}`,
        title: `Pick ${name}`,
        context: { ...record.context, workingDir },
        updatedAt: `2026-11-25T00:00:0${String(index + 1)}.000Z`,
      });
      nameFixture(host.db, `pick-${name}`, workingDir, `Pick ${name}`);
    });
    const { controller } = host.props;
    for (const char of '/cancel') controller.handleKey(char, {});
    controller.handleKey('', { return: true });
    await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
    const mount = host.mount();
    try {
      controller.handleKey('/resume', {}); // a paste: a command line, not the palette
      controller.handleKey('', { return: true });
      // The picker takes keys once its first page is in (a key sent while it loads is not one).
      await vi.waitFor(
        async () => {
          await mount.settle();
          expect(rowsOf(mount).some((row) => row.includes('hello'))).toBe(true);
        },
        { timeout: 30_000, interval: 20 },
      );
      mount.key('\t'); // This directory -> All directories
      await vi.waitFor(
        async () => {
          await mount.settle();
          expect(rowsOf(mount), mount.frame().join('\n')).toContain('~/other');
        },
        { timeout: 30_000, interval: 20 },
      );
      // A row of the picker is read at its end: the popup lies over the landing (MVP-11 unit 7), whose dimmed rows stand to its left in the
      // terminal's row (the landing's hint beside the third directory at 120×40).
      const rows = rowsOf(mount);
      const listed = (dir: string): boolean =>
        rows.some((row) => row === dir || row.endsWith(`  ${dir}`));
      expect(listed('packages/app'), mount.frame().join('\n')).toBe(true);
      expect(listed('~/other')).toBe(true);
      expect(listed('/opt/shared/tools')).toBe(true);
      expect(rows.join('\n')).not.toContain(host.cwd);
      expect(rows.join('\n')).not.toContain(host.homeDir);
    } finally {
      mount.unmount();
    }
    controller.handleKey('c', { ctrl: true });
    controller.handleKey('c', { ctrl: true });
  });
});
