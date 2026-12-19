/**
 * The Home's `/models` ([ADR-0148](../../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3, §6;
 * [ADR-0064](../../../../../docs/decisions/0064-live-model-catalog.md) §10; [ADR-0059](../../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)),
 * at the controller: the routing of the line, the ports the controller builds for the popup (the bare Home's, and the `/models` member of the
 * chat in front) and the Home's writers the popup applies through, which stay the controller's: the default of new chats and the reseat of
 * the chat in front. The popup itself is `popups/models-*.test.ts`; the hosts are `popups/models-hosts.test.tsx`. The cases of the retired
 * picker that are about these writers moved here (`home-controller.test.ts`' `/models picker` block).
 */
import { confirmClear } from './confirm-clear.test-support.js';
import type { ModelCatalogEntry } from '@relavium/llm';
import { describe, expect, it, vi } from 'vitest';

import type { ReseatTarget } from '../../commands/chat.js';
import { ConfigWriteRefusedError } from '../../config/write.js';
import type { HomeSnapshot, HomeStore } from '../../home/home-store.js';
import { CliError } from '../../process/errors.js';
import {
  MODEL_SWITCH_FAILED,
  type ModelsSettingsPort,
  type SettingsKind,
  type SettingsPort,
} from '../../popups/settings-port.js';
import { createNotificationChannel } from '../../popups/notifications.js';
import { queueDraft } from './queue-host.js';
import { createChatStore } from './chat-store.js';
import {
  createHomeController,
  type HomeChatSession,
  type HomeControllerDeps,
  type HomeModelsPort,
} from './home-controller.js';
import { INLINE_TRANSCRIPT_BOUND, type TranscriptEntry } from './session-view-model.js';

const EMPTY: HomeSnapshot = {
  failedRuns: [],
  recentSessions: [],
  recentRuns: [],
  recentAgents: [],
  unreadableRuns: [],
  totals: { attention: 0, sessions: 0, runs: 0 },
  isEmpty: true,
};
const homeStore: HomeStore = { read: () => EMPTY };
const ENTER = { return: true } as const;
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const entry = (modelId: string, provider: ModelCatalogEntry['provider']): ModelCatalogEntry => ({
  modelId,
  provider,
  displayName: modelId,
  pricingSource: 'catalog',
  priceKnown: true,
  available: true,
  deprecated: false,
});

/** The Home's catalog port: its write recorded and what it comes to as asked; the effective default is the override, else the last write. */
function homeModels(
  options: {
    readonly write?: HomeModelsPort['writeDefault'];
    readonly override?: string;
    readonly readFault?: boolean;
  } = {},
) {
  const writes: Parameters<HomeModelsPort['writeDefault']>[] = [];
  let written: string | undefined;
  let writtenEffort: ReturnType<HomeModelsPort['currentEffort']>;
  const port: HomeModelsPort = {
    load: () => ({ entries: [entry('claude-opus-4-8', 'anthropic')], refreshedAt: undefined }),
    refreshIfStale: () => Promise.resolve(undefined),
    refresh: () => Promise.resolve({ providers: [] }),
    currentDefault: () => {
      if (options.readFault === true) throw new Error('the config does not parse now');
      return options.override ?? written;
    },
    currentEffort: () => writtenEffort ?? 'medium',
    writeDefault: (modelId, provider, effort) => {
      writes.push([modelId, provider, effort]);
      const result = options.write?.(modelId, provider, effort);
      written = modelId;
      writtenEffort = effort;
      return result;
    },
  };
  return { port, writes };
}

/** A Home over `deps`, its `openSettings` recorded, and the line typed and submitted. */
function home(deps: Partial<HomeControllerDeps>) {
  const opened: { command: SettingsKind | 'operator'; chat: SettingsPort }[] = [];
  const c = createHomeController({
    startChat: vi.fn(),
    homeStore,
    onExit: vi.fn(),
    onError: vi.fn(),
    openSettings: (request) => {
      opened.push(request);
    },
    ...deps,
  });
  const typeLine = (line: string): void => {
    for (const ch of line) c.handleKey(ch, {});
    c.handleKey('', ENTER);
  };
  return { c, opened, typeLine };
}

const membersOf = (opened: readonly { chat: SettingsPort }[]): ModelsSettingsPort => {
  const models = opened.at(-1)?.chat.models;
  if (models === undefined) throw new Error('no /models member was opened');
  return models;
};

describe('/models on the bare Home: routed to the popup over the Home’s own port', () => {
  it('a typed bare /models opens it, with the Home’s catalog, its effective default and tier, and the Home’s writer; nothing in the notice', () => {
    const { port } = homeModels({ override: 'claude-opus-4-8' });
    const announce = vi.fn();
    const { c, opened, typeLine } = home({ models: port, announce });
    typeLine('/models');
    expect(opened).toHaveLength(1);
    expect(opened[0]?.command).toBe('models');
    expect(opened[0]?.chat).toMatchObject({ surface: 'home', announce });
    const models = membersOf(opened);
    expect(models.scope).toBe('home');
    expect(models.current()).toBe('claude-opus-4-8');
    expect(models.currentEffort()).toBe('medium');
    expect(models.load().entries.map((row) => row.modelId)).toEqual(['claude-opus-4-8']);
    // On the Home there is no live chat: nothing to switch, no session tier.
    expect(models.switchModel).toBeUndefined();
    expect(models.setEffort).toBeUndefined();
    expect(c.getSnapshot().notice).toBeUndefined();
    expect(c.getSnapshot().input.text).toBe('');
  });

  it('the palette’s /models opens it the same way', () => {
    const { port } = homeModels();
    const { c, opened } = home({ models: port, announce: vi.fn() });
    c.handleKey('/', {});
    for (const ch of 'models') c.handleKey(ch, {});
    c.handleKey('', ENTER);
    expect(opened.map((request) => request.command)).toEqual(['models']);
  });

  it('`/models x` is refused in one line and opens nothing; a Home without the catalog or a channel says /models is unavailable', () => {
    const { port } = homeModels();
    const withArgs = home({ models: port, announce: vi.fn() });
    withArgs.typeLine('/models x');
    expect(withArgs.opened).toEqual([]);
    expect(withArgs.c.getSnapshot().notice).toBe(
      '/models accepts no arguments here. Start a chat to use them.',
    );
    for (const deps of [{ announce: vi.fn() }, { models: port }]) {
      const missing = home(deps);
      missing.typeLine('/models');
      expect(missing.opened).toEqual([]);
      expect(missing.c.getSnapshot().notice).toBe('/models is unavailable here.');
    }
  });
});

describe('the Home’s writer of the default of new chats (the popup hands off to it)', () => {
  it('writes the model, its provider and its tier in one write, gates input while it runs, and says it applies', async () => {
    let release: () => void = () => {};
    const { port, writes } = homeModels({
      write: () =>
        new Promise((resolve) => {
          release = () => {
            resolve({ durability: 'confirmed' });
          };
        }),
    });
    const { c, opened, typeLine } = home({ models: port, announce: vi.fn() });
    typeLine('/models');
    const pending = membersOf(opened).saveDefault?.({
      modelId: 'gpt-5',
      provider: 'openai',
      reasoningEffort: 'high',
    });
    expect(writes).toEqual([['gpt-5', 'openai', 'high']]);
    expect(c.getSnapshot().submitBusy).toBe(true);
    release();
    await expect(pending).resolves.toEqual({
      kind: 'saved',
      durability: 'confirmed',
      effect: 'applies',
    });
    expect(c.getSnapshot().submitBusy).toBe(false);
    expect(c.getSnapshot().notice).toBeUndefined();
  });

  it('a project or workspace that names another model is overridden, never applied; a config that cannot be read back is unknown', async () => {
    const overridden = homeModels({ override: 'claude-opus-4-8' });
    const a = home({ models: overridden.port, announce: vi.fn() });
    a.typeLine('/models');
    await expect(
      membersOf(a.opened).saveDefault?.({ modelId: 'gpt-5', provider: 'openai' }),
    ).resolves.toMatchObject({ kind: 'saved', effect: 'overridden' });
    const unreadable = homeModels({ readFault: true });
    const b = home({ models: unreadable.port, announce: vi.fn() });
    b.typeLine('/models');
    // The popup reads what is in force when it opens; the write's own read back is what fails here.
    await expect(
      membersOf(b.opened).saveDefault?.({ modelId: 'gpt-5', provider: 'openai' }),
    ).resolves.toMatchObject({ kind: 'saved', effect: 'unknown' });
  });

  it('a refused or failed write is said by kind, an unexpected fault is the owner’s first, and the Home takes input again', async () => {
    const failure = vi.fn();
    for (const [cause, reason] of [
      [new ConfigWriteRefusedError(), 'symlink'],
      [new CliError('invalid_invocation', 'Default model change cancelled.'), 'cancelled'],
      [new Error('disk full'), 'failed'],
    ] as const) {
      const { port } = homeModels({ write: () => Promise.reject(cause) });
      const { c, opened, typeLine } = home({
        models: port,
        announce: vi.fn(),
        workOwner: { enter: (operation) => operation(), failure },
      });
      typeLine('/models');
      await expect(
        membersOf(opened).saveDefault?.({ modelId: 'gpt-5', provider: 'openai' }),
      ).resolves.toEqual({ kind: 'refused', reason });
      expect(c.getSnapshot().submitBusy).toBe(false);
    }
    expect(failure).toHaveBeenCalledTimes(3);
  });

  it('a Home that is exiting says nothing and writes nothing', async () => {
    const { port, writes } = homeModels();
    const onExit = vi.fn();
    const { c, opened, typeLine } = home({ models: port, announce: vi.fn(), onExit });
    typeLine('/models');
    const save = membersOf(opened).saveDefault;
    c.handleKey('d', { ctrl: true }); // Ctrl+D on the empty buffer: the Home exits
    expect(onExit).toHaveBeenCalledTimes(1);
    await expect(save?.({ modelId: 'gpt-5', provider: 'openai' })).resolves.toEqual({
      kind: 'refused',
      reason: 'closing',
    });
    expect(writes).toEqual([]);
  });
});

/** A chat session for the Home: its store bound to `model`, its tier setter and its settings port recorded. */
function chatSession(model: string, sessionId = 'sess-A', setter = true) {
  const store = createChatStore(false, { model, transcript: [] }, INLINE_TRANSCRIPT_BOUND);
  store.setReasoningEffort('low');
  const onSetEffort = vi.fn();
  const teardown = vi.fn(() => Promise.resolve());
  const announce = vi.fn();
  const lines: string[] = [];
  const session: HomeChatSession = {
    store,
    sessionId,
    processLine: (line) => {
      lines.push(line);
      return Promise.resolve();
    },
    shouldStop: () => false,
    stopReason: () => 'exit',
    teardown,
    ...(setter ? { onSetEffort } : {}),
    settings: { surface: 'home-chat', announce },
  };
  return { session, store, onSetEffort, teardown, announce, lines };
}

async function inChat(deps: Partial<HomeControllerDeps>, session: HomeChatSession) {
  const h = home({ startChat: () => Promise.resolve(session), ...deps });
  h.typeLine('hi');
  await flush();
  expect(h.c.getSnapshot().mode).toBe('chat');
  return h;
}

describe('/models in a chat the Home hosts: the chat’s member, the Home’s reseat', () => {
  it('routes the chat’s bare /models to the popup with a member over the Home’s catalog and the chat’s own model and tier', async () => {
    const a = chatSession('claude-opus-4-8');
    const { port } = homeModels();
    const reseatChat = vi.fn(() => new Promise<HomeChatSession>(() => {}));
    const { opened, typeLine } = await inChat({ models: port, reseatChat }, a.session);
    typeLine('/models');
    expect(opened.map((request) => request.command)).toEqual(['models']);
    expect(opened[0]?.chat.surface).toBe('home-chat');
    const models = membersOf(opened);
    expect(models.scope).toBe('chat');
    expect(models.current()).toBe('claude-opus-4-8');
    expect(models.currentEffort()).toBe('low');
    models.setEffort?.('high');
    expect(a.onSetEffort).toHaveBeenCalledWith('high');
    expect(a.lines).toEqual(['hi']);
  });

  it('`This chat` reseats the chat in front with its rendered transcript, and swaps it in (the marker is the reseat’s)', async () => {
    const a = chatSession('claude-opus-4-8');
    a.store.appendUser('what is 2+2');
    const b = chatSession('gpt-5');
    b.store.setMode('plan');
    const notice = vi.spyOn(b.store, 'notice');
    const reseatChat = vi.fn<
      (
        id: string,
        target: ReseatTarget,
        carried: readonly TranscriptEntry[],
      ) => Promise<HomeChatSession>
    >(() => Promise.resolve(b.session));
    const { c, opened, typeLine } = await inChat(
      { models: homeModels().port, reseatChat },
      a.session,
    );
    typeLine('/models');
    const carried = a.store.getSnapshot().state.transcript;
    membersOf(opened).switchModel?.({
      modelId: 'gpt-5',
      provider: 'openai',
      reasoningEffort: 'high',
    });
    await flush();
    expect(reseatChat).toHaveBeenCalledWith(
      'sess-A',
      { modelId: 'gpt-5', provider: 'openai', reasoningEffort: 'high' },
      carried,
      undefined,
      undefined,
      undefined,
      expect.any(AbortSignal),
    );
    expect(carried).not.toHaveLength(0);
    expect(a.teardown).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot().session).toBe(b.session);
    expect(c.getSnapshot().mode).toBe('chat');
    const marker = notice.mock.calls
      .map((call) => call[0])
      .find((line) => line.includes('model changed'));
    expect(marker).toContain('plan mode · low effort');
    expect(marker).not.toContain('high effort');
  });

  it.each(['build', 'drain'])(
    'never publishes a connection that changed during %s',
    async (phase) => {
      const a = chatSession('claude-opus-4-8');
      const b = chatSession('claude-sonnet-4-6');
      let current = true;
      const announce = vi.fn();
      const start = vi.fn();
      const next: HomeChatSession = {
        ...b.session,
        startReseated: async (drain) => {
          current = false;
          if (!(await drain())) return false;
          start();
          return true;
        },
      };
      const { c, opened, typeLine } = await inChat(
        {
          models: homeModels().port,
          announce,
          reseatChat: async () => {
            await Promise.resolve();
            if (phase === 'build') current = false;
            return next;
          },
        },
        a.session,
      );
      typeLine('/models');
      membersOf(opened).switchModel?.({
        modelId: 'claude-sonnet-4-6',
        provider: 'anthropic',
        connectionCurrent: () => current,
      });
      await vi.waitFor(() => expect(c.getSnapshot().submitBusy).toBe(false));
      expect(c.getSnapshot().session).toBe(phase === 'build' ? a.session : undefined);
      expect(start).not.toHaveBeenCalled();
      expect(b.teardown).toHaveBeenCalledOnce();
      expect(announce).toHaveBeenCalledOnce();
    },
  );

  it('a reseat whose build fails says so on the Home’s channel, never in the transcript, and the chat stays, taking input', async () => {
    const a = chatSession('claude-opus-4-8');
    const note = vi.spyOn(a.store, 'note');
    const announce = vi.fn();
    const { c, opened, typeLine } = await inChat(
      {
        models: homeModels().port,
        reseatChat: () => Promise.reject(new Error('the build failed')),
        announce,
      },
      a.session,
    );
    typeLine('/models');
    membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
    await flush();
    expect(announce).toHaveBeenCalledWith(MODEL_SWITCH_FAILED);
    expect(note).not.toHaveBeenCalled();
    expect(a.teardown).not.toHaveBeenCalled();
    expect(c.getSnapshot().session).toBe(a.session);
    expect(c.getSnapshot().submitBusy).toBe(false);
  });

  it.each([true, false])(
    'gates a persisted replacement until the old writer drains (%s)',
    async (drained) => {
      const a = chatSession('claude-opus-4-8');
      const b = chatSession('gpt-5');
      let finish = (): void => undefined;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      a.teardown.mockReturnValue(pending);
      const onActivated = vi.fn();
      const announce = vi.fn();
      const startReseated: NonNullable<HomeChatSession['startReseated']> = (drain) => drain();
      const next = { ...b.session, startReseated, onActivated };
      const { c, opened, typeLine } = await inChat(
        {
          models: homeModels().port,
          announce,
          reseatChat: () => Promise.resolve(next),
          boundTeardown: drained ? (work) => work : () => flush(),
        },
        a.session,
      );
      typeLine('/models');
      membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
      await Promise.resolve();
      expect(c.getSnapshot().session).toBe(a.session);
      expect(c.getSnapshot().submitBusy).toBe(true);
      expect(onActivated).not.toHaveBeenCalled();
      if (drained) finish();
      await vi.waitFor(() => {
        expect(c.getSnapshot().session).toBe(drained ? next : undefined);
        expect(c.getSnapshot().submitBusy).toBe(false);
      });
      if (drained) {
        expect(onActivated).toHaveBeenCalledOnce();
        expect(b.teardown).not.toHaveBeenCalled();
      } else {
        expect(announce).toHaveBeenCalledWith(expect.stringContaining('Resume this conversation'));
        expect(onActivated).not.toHaveBeenCalled();
        expect(b.teardown).toHaveBeenCalledOnce();
        finish();
      }
    },
  );

  it('pauses messages queued during activation when there is no first turn', async () => {
    const a = chatSession('claude-opus-4-8');
    const b = chatSession('gpt-5');
    let finish = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const next = { ...b.session, onActivated: () => held };
    const { c, opened, typeLine } = await inChat(
      {
        models: homeModels().port,
        reseatChat: () => Promise.resolve(next),
      },
      a.session,
    );
    typeLine('/models');
    membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
    await vi.waitFor(() => expect(c.getSnapshot().session).toBe(next));
    expect(c.getSnapshot().submitBusy).toBe(true);
    c.handlePaste('during activation');
    c.handleKey('', { return: true });
    expect(b.store.getSnapshot().queue.items).toHaveLength(1);
    finish();
    await flush();
    expect(c.getSnapshot().submitBusy).toBe(false);
    c.handleKey('c', { ctrl: true });
    expect(c.discard.getSnapshot()?.question).toContain('1 waiting message');
    expect(b.store.getSnapshot().queue.paused).toBe(true);
    expect(b.lines).toEqual([]);
    c.handleKey('c', { ctrl: true });
    expect(c.getSnapshot().session).toBe(next);
    expect(b.store.getSnapshot().queue.items).toHaveLength(1);
    await c.teardownActive();
  });

  it.each(['clear failed', 'clear cancelled', 'resume lost authority', 'resume late file'])(
    'keeps the selected draft after %s',
    async (event) => {
      let now = 10000;
      let read = (): void => undefined;
      let close = (): void => undefined;
      let valid = true;
      const active = chatSession('fixture');
      const replacement = chatSession('fixture', 'sess-B');
      const restored = chatSession('fixture');
      let stop = false;
      const resume = event.startsWith('resume');
      const late = event === 'resume late file';
      const { c, typeLine } = await inChat(
        {
          now: () => now,
          resumeChat: (id) =>
            Promise.resolve(
              id === 'sess-A'
                ? restored.session
                : { ...replacement.session, buildCurrent: () => valid },
            ),
          pickSession: () => Promise.resolve('sess-B'),
        },
        {
          ...active.session,
          mentionReader: {
            list: () => Promise.resolve([{ type: 'file', name: 'notes', path: 'notes' }]),
            read: () =>
              new Promise((resolve) => {
                read = () => resolve({ content: 'x', sizeBytes: 1 });
              }),
          },
          processLine: (line) => {
            stop = line === '/clear';
            return Promise.resolve();
          },
          stopReason: () => 'clear',
          shouldStop: () => stop,
          clear: () => Promise.reject(new Error('fixture')),
          resumeAfterFailedClear: () => {
            stop = false;
          },
          teardown: () =>
            new Promise((resolve) => {
              close = resolve;
            }),
        },
      );
      c.handleKey('@', {});
      await flush();
      c.handleKey('', ENTER);
      for (const ch of resume ? '/resume' : '/clear') c.handleKey(ch, {});
      if (!late) read();
      await flush();
      now += 3000;
      c.handleKey('', ENTER);
      if (!late) {
        const frame = c.discard.getSnapshot();
        if (!frame) throw new Error('missing review');
        expect(frame.question).toContain('this draft and 1 attachment');
        c.discard.shown(frame, () => true);
        now += 3000;
        c.handleKey('y', { ctrl: true });
        if (!resume) {
          now += 3000;
          c.handleKey('', { ...ENTER, eventType: 'press' });
        }
        if (event === 'clear cancelled') c.handleKey('', { escape: true });
      }
      await flush();
      if (late) {
        read();
        await flush();
      }
      const draft = c.getSnapshot().input;
      expect(draft.text).toBe('@notes ');
      if (resume) {
        if (!late) valid = false;
        close();
        await vi.waitFor(() => expect(c.getSnapshot().mode).toBe('home'));
        expect(c.getSnapshot().input.text).toBe('');
        expect(c.getSnapshot().attachments).toHaveLength(0);
        typeLine('/resume');
        await vi.waitFor(() => expect(c.getSnapshot().session).toBe(restored.session));
      }
      c.handleKey('', { ...ENTER, eventType: 'repeat' });
      c.handleKey('', ENTER);
      await flush();
      expect(restored.lines).toHaveLength(0);
      expect(c.getSnapshot().input).toBe(draft);
      expect(c.getSnapshot().attachments).toHaveLength(1);
      expect(c.getSnapshot().submitBusy).toBe(false);
      expect(stop).toBe(false);
    },
  );

  it.each(['before', 'building', 'activation'])(
    'keeps a report attached %s a tool refresh',
    async (phase) => {
      const a = chatSession('current');
      const b = chatSession('replacement');
      const attach = () =>
        a.store.showReports?.({
          labels: ['Retained report'],
          mode: 'ask',
          phase: 'draft',
          remove: vi.fn(),
          clear: vi.fn(),
          submit: vi.fn(() => Promise.resolve()),
        });
      const next: HomeChatSession = {
        ...b.session,
        startReseated: async (drain) => {
          if (phase === 'activation') attach();
          return drain();
        },
      };
      const reseatChat = vi.fn(async () => {
        if (phase === 'building') attach();
        return Promise.resolve(next);
      });
      const { c, opened, typeLine } = await inChat(
        { models: homeModels().port, reseatChat },
        a.session,
      );
      typeLine('/models');
      if (phase === 'before') attach();
      membersOf(opened).switchModel?.({
        modelId: 'current',
        provider: 'openai',
        refreshTools: 'ask',
      });
      await vi.waitFor(() => expect(c.getSnapshot().submitBusy).toBe(false));
      expect(reseatChat).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
      expect(b.teardown).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
      expect(a.teardown).not.toHaveBeenCalled();
      expect(c.getSnapshot().session).toBe(a.session);
      expect(a.store.getSnapshot().resultChips?.labels).toEqual(['Retained report']);
    },
  );

  it('refuses to retire a command chip on a model change', async () => {
    const active = chatSession('fixture');
    const reseatChat = vi.fn(() => Promise.resolve(chatSession('next').session));
    const { c, opened, typeLine } = await inChat(
      { models: homeModels().port, reseatChat },
      {
        ...active.session,
        runShellCommand: () =>
          Promise.resolve({ kind: 'ran', exitCode: 0, stdout: 'x', stderr: '' }),
      },
    );
    typeLine('!pwd');
    await flush();
    expect(c.getSnapshot().attachments).toHaveLength(1);
    typeLine('/models');
    membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
    expect(reseatChat).not.toHaveBeenCalled();
    expect(c.getSnapshot().attachments).toHaveLength(1);
    expect(c.getSnapshot().input.text).toBe('');
  });

  it.each(['/exit', '/cancel'])(
    'reserves input throughout %s and writer retirement',
    async (command) => {
      let settle = (): void => undefined;
      let finish = (): void => undefined;
      const active = chatSession('fixture');
      let stopped = false;
      const { c, typeLine } = await inChat(
        {},
        {
          ...active.session,
          processLine: async (line) => {
            if (line !== command) return;
            await new Promise<void>((resolve) => {
              settle = resolve;
            });
            stopped = true;
          },
          shouldStop: () => stopped,
          teardown: () =>
            new Promise<void>((resolve) => {
              finish = resolve;
            }),
        },
      );
      typeLine(command);
      for (const phase of ['submission', 'teardown']) {
        c.handlePaste(phase);
        typeLine('late');
        c.handlePaste('late');
        expect(c.getSnapshot().input.text).toBe('');
        expect(active.store.getSnapshot().queue.items).toHaveLength(0);
        settle();
        await flush();
      }
      finish();
      await flush();
      expect(c.getSnapshot().mode).toBe('home');
      c.handlePaste('next');
      expect(c.getSnapshot().input.text).toBe('next');
    },
  );

  it.each(['mention', 'queue', 'paste', 'interrupt', 'escape', 'end'])(
    'reserves input synchronously when submitting /clear with %s in the same read',
    async (key) => {
      const active = chatSession('claude-opus-4-8');
      const fresh = chatSession('claude-opus-4-8', 'fresh');
      let finish = (): void => undefined;
      const held = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const clear = vi.fn(() => held.then(() => fresh.session));
      let stopped = false;
      const session: HomeChatSession = {
        ...active.session,
        mentionReader: {
          list: () => Promise.resolve([]),
          read: () => Promise.resolve({ content: 'x', sizeBytes: 1 }),
        },
        processLine(line) {
          stopped = line === '/clear' || line === '/cancel';
          return active.session.processLine(line);
        },
        shouldStop: () => stopped,
        stopReason: () => 'clear',
        resumeAfterFailedClear: () => {
          stopped = false;
        },
        clear,
      };
      const { c, typeLine } = await inChat({}, session);
      expect(queueDraft(active.store, 'still here', [], true)).toBe(true);
      const items = active.store.getSnapshot().queue.items;
      typeLine('/clear');
      const frame = c.discard.getSnapshot();
      if (!frame) throw new Error('Expected review before clearing the queue');
      c.discard.shown(frame, () => true);
      const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3000);
      try {
        c.handleKey('y', { ctrl: true });
      } finally {
        clock.mockRestore();
      }
      if (key === 'mention') c.handleKey('@', {});
      if (key === 'queue') c.handleKey('', { upArrow: true });
      if (key === 'paste') c.handlePaste('same read');
      if (key === 'escape') c.handleKey('', { escape: true });
      if (key === 'interrupt' || key === 'end') c.handleKey('c', { ctrl: true });
      if (key === 'end') c.handleKey('c', { ctrl: true });
      await flush();
      if (['mention', 'queue', 'paste'].includes(key)) {
        expect(c.getSnapshot().mention).toBeUndefined();
        expect(c.getSnapshot().input.text).toBe('');
        expect(c.getSnapshot().swapHint).toContain('Input paused');
        expect(clear).toHaveBeenCalledOnce();
        c.handleKey('c', { ctrl: true });
      } else expect(clear).not.toHaveBeenCalled();
      finish();
      await flush();
      expect(c.getSnapshot().swapHint).toBeUndefined();
      if (key === 'end') expect(c.getSnapshot().mode).toBe('home');
      else {
        expect(c.getSnapshot().session).toBe(session);
        expect(active.store.getSnapshot().queue.items).toEqual(items);
        expect(stopped).toBe(false);
        if (key === 'interrupt') {
          expect(c.getSnapshot().interruptArmed).toBe(true);
          c.handleKey('', { return: true });
          expect(c.getSnapshot().interruptArmed).toBe(false);
          c.handleKey('c', { ctrl: true });
          await flush();
          expect(c.getSnapshot().session).toBe(session);
          expect(active.store.getSnapshot().queue.items).toEqual(items);
          c.discard.keep();
        }
        c.handleKey('z', {});
        expect(c.getSnapshot().input.text).toBe('z');
      }
      await c.teardownActive();
    },
  );

  it.each(['escape', 'interrupt', 'double-interrupt', 'finish'])(
    'keeps the newer writer drain owned when a previous clear finishes (%s)',
    async (action) => {
      function holdClose(session: ReturnType<typeof chatSession>) {
        let release = (): void => undefined;
        session.teardown.mockReturnValue(
          new Promise<void>((resolve) => {
            release = resolve;
          }),
        );
        return () => release();
      }
      const prior = chatSession('claude-opus-4-8', 'prior');
      const active = chatSession('claude-opus-4-8');
      const next = chatSession('gpt-5');
      const restored = chatSession('claude-opus-4-8');
      const finishClear = holdClose(prior);
      const finishSwitch = holdClose(active);
      const dispose = action === 'finish' ? undefined : holdClose(next);
      const persist = vi.fn();
      const notices = createNotificationChannel();
      const priorSource = {};
      const queued = action === 'interrupt';
      if (queued) notices.notify('First notice.', priorSource);
      const announce = (text: string) => notices.notify(text);
      const replacement: HomeChatSession = {
        ...next.session,
        async startReseated(drain) {
          if (!(await drain())) return false;
          persist();
          return true;
        },
      };
      const { c, typeLine, opened } = await inChat(
        {
          models: homeModels().port,
          announce,
          reseatChat: () => Promise.resolve(replacement),
          pickSession: () => Promise.resolve('sess-A'),
          resumeChat: () => Promise.resolve(restored.session),
        },
        {
          ...prior.session,
          shouldStop: () => prior.lines.includes('/clear'),
          stopReason: () => 'clear',
          clear: () => Promise.resolve(active.session),
        },
      );
      typeLine('/clear');
      confirmClear(c);
      await flush();
      expect(c.getSnapshot().session).toBe(active.session);
      expect(prior.teardown).toHaveBeenCalledOnce();
      expect(queueDraft(active.store, 'Still queued', [], true)).toBe(true);
      const items = active.store.getSnapshot().queue.items;
      typeLine('/models');
      membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
      // Same stack as the picker closing. The replacement promise has not resolved.
      if (action === 'escape') c.handleKey('', { upArrow: true });
      if (action === 'interrupt') c.handleKey('x', {});
      if (action === 'finish') c.handlePaste('before adoption');
      expect(c.getSnapshot().input.text).toBe('');
      expect(active.store.getSnapshot().queue.items).toEqual(items);
      await flush();
      expect(active.teardown).toHaveBeenCalledOnce();
      c.handlePaste('during retirement');
      c.handleKey('x', { ctrl: true });
      c.handleKey('q', {});
      expect(c.getSnapshot().input.text).toBe('');
      expect(active.store.getSnapshot().queueControls).toBeUndefined();
      expect(c.getSnapshot().swapHint).toBe('Input paused during the switch · Esc cancels');
      expect(notices.getSnapshot().queued).toBe(0);
      finishClear();
      await flush();
      if (action === 'escape') c.handleKey('', { escape: true });
      if (action.includes('interrupt')) c.handleKey('c', { ctrl: true });
      if (action === 'double-interrupt') c.handleKey('c', { ctrl: true });
      if (action !== 'finish') expect(c.getSnapshot().swapHint).toContain('Cancelling');
      finishSwitch();
      await flush();
      expect(c.getSnapshot().swapHint).toBeUndefined();
      if (queued) {
        expect(notices.getSnapshot().current?.text).toBe('First notice.');
        notices.discard(priorSource);
      }
      if (action === 'finish') expect(notices.getSnapshot().current).toBeUndefined();
      else expect(notices.getSnapshot().current?.text).toContain('Resume this conversation');
      expect(notices.getSnapshot().queued).toBe(0);
      notices.dispose();
      expect(active.lines).not.toContain('/cancel');
      expect(persist).toHaveBeenCalledTimes(action === 'finish' ? 1 : 0);
      if (action !== 'finish') {
        expect(c.getSnapshot()).toMatchObject({ mode: 'home', interruptArmed: false });
        expect(next.teardown).toHaveBeenCalledOnce();
        typeLine('/resume');
        await flush();
      }
      const expected = action === 'finish' ? replacement : restored.session;
      expect(c.getSnapshot().session).toBe(expected);
      c.handleKey('', { ...ENTER, eventType: 'repeat' });
      c.handleKey('', ENTER);
      await flush();
      expect(expected.store.getSnapshot().queue).toMatchObject({ items, paused: true });
      if (dispose) {
        const closed = vi.fn();
        const shutdown = c.teardownActive().then(closed);
        await flush();
        expect(closed).not.toHaveBeenCalled();
        dispose();
        await shutdown;
        expect(closed).toHaveBeenCalledOnce();
      }
    },
  );

  it('retains the typed resume command and its cursor on Keep without counting it as a draft', async () => {
    const active = chatSession('fixture');
    const pickSession = vi.fn(() => Promise.resolve('sess-B'));
    const { c } = await inChat({ pickSession }, active.session);
    queueDraft(active.store, 'paused', [], true);
    c.handlePaste('/resume');
    c.handleKey('', { leftArrow: true });
    const before = c.getSnapshot().input;
    c.handleKey('', ENTER);
    expect(c.discard.getSnapshot()?.question).toBe('Switch chats and discard 1 waiting message?');
    c.handleKey('n', { ctrl: true });
    expect(c.getSnapshot().input).toBe(before);
    expect(pickSession).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'carries a reviewed queue across the real writer seal (replacement valid %s)',
    async (valid) => {
      const active = chatSession('fixture');
      const fresh = chatSession('fixture', 'sess-B');
      let current = true;
      let now = 0;
      const { c, typeLine } = await inChat(
        {
          now: () => now,
          pickSession: () => Promise.resolve('sess-B'),
          resumeChat: () => Promise.resolve({ ...fresh.session, buildCurrent: () => current }),
        },
        {
          ...active.session,
          teardown: () => {
            active.store.sealToolPreviews();
            current = valid;
            return Promise.resolve();
          },
        },
      );
      queueDraft(active.store, 'paused', [], true);
      typeLine('/resume');
      const frame = c.discard.getSnapshot();
      if (!frame) throw new Error('missing review');
      c.discard.shown(frame, () => true);
      now = 3000;
      c.handleKey('y', { ctrl: true });
      await flush();
      expect(active.store.getSnapshot().queue.items).toHaveLength(0);
      if (valid) {
        expect(c.getSnapshot().session?.sessionId).toBe('sess-B');
        expect(fresh.store.getSnapshot().queue.items).toHaveLength(0);
      } else {
        expect(c.getSnapshot().mode).toBe('home');
        expect(c.getSnapshot().recovery).toBe(true);
        typeLine('next chat');
        expect(c.getSnapshot().startupRecovery).toEqual({ drafts: 0, messages: 1, files: 0 });
      }
    },
  );

  it.each(['writer-timeout', 'persistence-failure', 'interrupt'])(
    'recovers the paused queue after a failed switch (%s)',
    async (failure) => {
      const active = chatSession('claude-opus-4-8');
      const target = chatSession('gpt-5');
      const restored = chatSession('claude-opus-4-8');
      const attachment = {
        kind: 'file' as const,
        path: 'report.txt',
        content: 'fixture content',
        sizeBytes: 15,
        canonicalTouch: '/workspace/report.txt',
      };
      expect(queueDraft(active.store, 'Review @report.txt', [attachment], true)).toBe(true);
      const pending = active.store.getSnapshot().queue.items;
      active.teardown.mockImplementation(() => {
        active.store.sealToolPreviews();
        return Promise.resolve();
      });
      const timeout = failure === 'writer-timeout';
      if (timeout) active.teardown.mockReturnValue(new Promise<void>(() => {}));
      const started = vi.fn();
      const next: HomeChatSession = {
        ...target.session,
        async startReseated(drain) {
          if (!(await drain())) return false;
          started();
          throw new Error('Fixture persistence failed');
        },
      };
      const { c, opened, typeLine } = await inChat(
        {
          models: homeModels().port,
          reseatChat: () => Promise.resolve(next),
          ...(timeout ? { boundTeardown: () => flush() } : {}),
          pickSession: () => Promise.resolve('sess-A'),
          resumeChat: () => Promise.resolve(restored.session),
        },
        active.session,
      );
      typeLine('/models');
      membersOf(opened).switchModel?.({ modelId: 'gpt-5', provider: 'openai' });
      if (failure === 'interrupt') {
        await Promise.resolve();
        expect(active.teardown).toHaveBeenCalledOnce();
        c.handleKey('c', { ctrl: true });
      }
      await vi.waitFor(() => expect(c.getSnapshot().mode).toBe('home'));
      expect(started).toHaveBeenCalledTimes(failure === 'persistence-failure' ? 1 : 0);
      expect(active.lines).not.toContain('/cancel');
      if (failure === 'interrupt') c.handleKey('c', { ctrl: true });
      else if (failure === 'writer-timeout') c.handleKey('d', { ctrl: true });
      else typeLine('/exit');
      expect(c.discard.getSnapshot()?.question).toBe(
        'Exit Relavium and discard 1 paused message and 1 saved attachment?',
      );
      c.handleKey('c', { ctrl: true });
      expect(c.discard.getSnapshot()).toBeUndefined();
      expect(c.getSnapshot().mode).toBe('home');
      c.handleKey('u', { ctrl: true });
      typeLine('/resume');
      await vi.waitFor(() => expect(c.getSnapshot().session).toBe(restored.session));
      c.handleKey('', { ...ENTER, eventType: 'repeat' });
      c.handleKey('', ENTER);
      await flush();
      expect(restored.lines).toHaveLength(0);
      expect(restored.store.getSnapshot().queue.items).toEqual(pending);
      expect(restored.store.getSnapshot().queue.paused).toBe(true);
    },
  );

  it('`New chats` is the Home’s own writer of the default', async () => {
    const a = chatSession('claude-opus-4-8');
    const { port, writes } = homeModels();
    const { opened, typeLine } = await inChat(
      { models: port, reseatChat: () => new Promise<HomeChatSession>(() => {}) },
      a.session,
    );
    typeLine('/models');
    await expect(
      membersOf(opened).saveDefault?.({ modelId: 'gpt-5', provider: 'openai' }),
    ).resolves.toMatchObject({ kind: 'saved' });
    expect(writes).toEqual([['gpt-5', 'openai', undefined]]);
  });

  it('a Home with no catalog or no reseat builder, or a chat with no tier setter, has no /models popup: the line is dispatched', async () => {
    for (const [deps, setter] of [
      [{ reseatChat: () => new Promise<HomeChatSession>(() => {}) }, true],
      [{ models: homeModels().port }, true],
      [
        { models: homeModels().port, reseatChat: () => new Promise<HomeChatSession>(() => {}) },
        false,
      ],
    ] as const) {
      const a = chatSession('claude-opus-4-8', 'sess-A', setter);
      const { opened, typeLine } = await inChat(deps, a.session);
      typeLine('/models');
      await flush();
      expect(opened).toEqual([]);
      expect(a.lines).toContain('/models');
    }
  });
});
