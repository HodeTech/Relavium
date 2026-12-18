import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startMcpClient } from '@relavium/mcp';
import { AgentSchema } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import { buildResumedChatSession } from '../chat/session-host.js';
import { NOTIFICATION_MS } from '../popups/notifications.js';
import { queueDraft, restoreQueuedDraft } from '../render/tui/queue-host.js';
import { answerModelsPopup } from './models-popup.test-support.js';
import {
  ENTER,
  plain,
  deferred,
  expectRestartFrame,
  trackRestarts,
  fixture,
} from './starting-mode.test-support.js';

describe('Home HTTP authority across session changes', () => {
  it.each(['approved', 'withdrawn', 'suspended'] as const)(
    'reviews a resumed authored POST on the mounted Home (%s)',
    async (action) => {
      const web = {
        url: 'https://docs.example:9443/lookup?marker=private',
        sends: [],
        offered: [],
      };
      const f = await fixture({
        web,
        domains: ['docs.example'],
        refuseFreshAttempt: 1,
        seedAgent: AgentSchema.parse({
          id: 'authored-http',
          model: 'claude-sonnet-4-6',
          provider: 'anthropic',
          system_prompt: 'Look up documentation.',
          tools: ['http_request'],
        }),
      });
      try {
        const active = await f.resume();
        f.command('check the guide');
        await vi.waitFor(
          () => expect(active.store.getSnapshot().approval?.request.toolId).toBe('http_request'),
          { timeout: 7500 },
        );
        expect(web.offered).toEqual([true]);
        expect(web.sends).toEqual([]);
        expect(active.store.getSnapshot().approval?.cacheable).toBe(false);
        expect(JSON.stringify(active.store.getSnapshot().review?.document)).toContain(web.url);
        if (action !== 'approved') {
          if (action === 'withdrawn') f.writeDomains();
          else writeFileSync(f.configPath, 'broken [');
          await expect(active.clear?.()).rejects.toThrow();
          expect(active.store.getSnapshot().approval).toBeUndefined();
          expect(active.store.getSnapshot().review).toBeUndefined();
          f.writeDomains('docs.example');
        }
        active.store.answerApproval({ outcome: 'approve', scope: 'once' });
        await f.ready();
        expect(web.sends).toHaveLength(action === 'approved' ? 1 : 0);
        expect(JSON.stringify(active.store.getSnapshot().state.transcript)).not.toMatch(
          /test-body|result-body|marker=private/,
        );
      } finally {
        await f.close();
      }
    },
  );

  it('narrows one launch ceiling across Home chat, clear, resume and a real Models reseat', async () => {
    const f = await fixture({ domains: ['a.example', 'b.example', 'c.example'] });
    try {
      f.writeDomains('a.example', 'b.example', 'c.example', 'new.example');
      f.command('first');
      const first = await f.ready();
      const access = f.freshOptions[0]?.startingMode?.http;
      expect(access?.domains()).toEqual(['a.example', 'b.example', 'c.example']);
      expect(f.freshOptions[0]?.startingMode?.ignoredAddition).toBe(true);
      expect(
        first.store
          .getSnapshot()
          .state.transcript.filter(
            (entry) => entry.role === 'notice' && entry.text.startsWith('Added HTTP domains'),
          ),
      ).toHaveLength(1);
      expect(f.fresh[0]?.built.agent.tools ?? []).not.toContain('http_request');
      f.writeDomains('a.example', 'b.example');
      f.command('/clear');
      await f.confirmDiscard();
      await f.ready(first);
      expect(f.freshOptions[1]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual(['a.example', 'b.example']);
      f.command('keep this chat');
      await f.ready();
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      f.writeDomains('a.example', 'c.example');
      const resumed = await f.resume();
      expect(f.resumedOptions[0]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual(['a.example']);
      f.writeDomains('b.example');
      await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
      await f.ready(resumed);
      expect(f.resumedOptions[1]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual([]);
      expect(f.resumedOptions[1]?.startingMode?.ignoredAddition).toBe(true);
    } finally {
      await f.close();
    }
  });

  it.each([false, true])(
    'cancels a held clear from the keyboard without retrying or starting a cancelled chat, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        domains: ['a.example'],
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        f.command('/clear');
        await f.confirmDiscard();
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const late = f.fresh[1]?.built;
        if (!late) throw new Error('missing held replacement');
        const start = vi.spyOn(late.session, 'start');
        const cancel = vi.spyOn(late.session, 'cancel');
        if (owned) writeFileSync(f.configPath, 'broken [');
        const controller = f.props.controller;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        expect(f.freshOptions).toHaveLength(2);
        pending.release();
        await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
        await expectRestartFrame(f);
        expect(restarts()).toBe(1);
        expect(start).not.toHaveBeenCalled();
        expect(f.publications).toHaveLength(1);
        if (owned) {
          f.command('new chat');
          expect(controller.getSnapshot().input.text).toBe('new chat');
          expect(controller.getSnapshot().notice).toContain('/doctor');
          expect(f.freshOptions).toHaveLength(2);
        }
        f.writeDomains('a.example');
        if (owned) controller.handleKey('', { return: true });
        else f.command('new chat');
        await f.ready();
        expect(f.freshOptions).toHaveLength(3);
        expect(f.publications).toHaveLength(2);
      } finally {
        pending.release();
        f.writeDomains('a.example');
        await f.close();
      }
    },
  );

  it.each([false, true])(
    'permits a mode change in a resumed chat while the cancelled clear still drains, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        mode: 'ask',
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        await f.ready();
        f.command('/clear');
        await f.confirmDiscard();
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const controller = f.props.controller;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        const resumed = await f.resume();
        expect(resumed.store.getSnapshot().mode).toBe('ask');
        controller.handleKey('', { tab: true, shift: true });
        expect(resumed.store.getSnapshot().mode).toBe('plan');
        expect(f.freshOptions[1]?.mcpConnectSignal?.aborted).toBe(true);
        pending.release();
        f.command('continue');
        expect(await f.ready()).toBe(resumed);
        expect(resumed.store.getSnapshot().mode).toBe('plan');
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it.each([
    { kind: 'clear', inline: true, queued: true },
    { kind: 'clear', inline: false, queued: false },
    { kind: 'switch', inline: false, queued: true },
    { kind: 'switch', inline: true, queued: false },
  ])(
    'keeps the prior chat usable after one interrupt during a $kind (inline $inline)',
    async ({ kind, inline, queued }) => {
      const waiting = deferred();
      const pending = deferred();
      const pause = () => {
        waiting.release();
        return pending.promise;
      };
      const f = await fixture({
        owned: true,
        claimWriter: true,
        mode: 'ask',
        inline,
        domains: ['first.example'],
        beforeFreshReturn: (_built, n) => (n === 2 ? pause() : undefined),
        buildResumed: async (options) => {
          const built = await buildResumedChatSession(options);
          if (options.reseated) await pause();
          return built;
        },
      });
      try {
        f.command('first');
        const original = await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        if (queued) {
          expect(queueDraft(original.store, 'Save this', [], true)).toBe(true);
          original.store.pauseQueueForStop();
        }
        if (kind === 'clear') {
          f.command('/clear');
          await f.confirmDiscard();
        } else await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await waiting.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        controller.handleKey('c', { ctrl: true });
        const options = kind === 'clear' ? f.freshOptions[1] : f.resumedOptions[0];
        expect(options?.mcpConnectSignal?.aborted).toBe(true);
        expect(options?.startingMode?.ignoredAddition).toBe(true);
        expect(controller.getSnapshot().interruptArmed).toBe(true);
        await vi.waitFor(() => {
          const frame = plain(
            f.stdout.frames.findLast((line) => plain(line).trim().length > 0) ?? '',
          );
          expect(frame).toContain('[Ctrl+C] back to Home (again)');
          if (queued) expect(frame).toContain('1 queued message will be discarded');
        });
        pending.release();
        expect(await f.ready()).toBe(original);
        expect(original.store.getSnapshot().queue.items).toHaveLength(queued ? 1 : 0);
        expect(restarts()).toBe(1);
        controller.handleKey('z', {});
        controller.handleKey('', { backspace: true });
        await expectRestartFrame(f);
        if (queued) {
          expect(restoreQueuedDraft(original.store)).toMatchObject({ text: 'Save this' });
          expect(original.store.getSnapshot().queue.items).toHaveLength(0);
        }
        f.command('next');
        expect(await f.ready()).toBe(original);
        expect(f.publications).toHaveLength(1);
        expect(f.store.loadSession(original.sessionId)?.agentSnapshot?.model).toBe(
          f.fresh[0]?.built.agent.model,
        );
      } finally {
        pending.release();
        await f.ready();
        await f.close();
      }
    },
  );

  const switchAgent = AgentSchema.parse({
    id: 'agent-home',
    model: 'claude-haiku-5-5',
    provider: 'anthropic',
    system_prompt: 'Test.',
    tools: [],
    mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
  });

  it.each([
    { owned: false, claimWriter: false },
    { owned: true, claimWriter: false },
    { owned: false, claimWriter: true },
    { owned: true, claimWriter: true },
  ])(
    'ends a pending model switch without reopening MCP or changing history ($owned, $claimWriter)',
    async ({ owned, claimWriter }) => {
      const pending = deferred();
      const waiting = deferred();
      const settled = deferred();
      const open = vi.fn(() =>
        Promise.resolve({
          listTools: () => Promise.resolve([]),
          callTool: () => Promise.resolve({ content: [], isError: false }),
          close: () => Promise.resolve(),
        }),
      );
      const f = await fixture({
        owned,
        inline: owned,
        domains: ['a.example'],
        claimWriter,
        seedAgent: switchAgent,
        buildResumed: async (options) => {
          const switchModel = options.reseated;
          const build = async () =>
            buildResumedChatSession({
              ...options,
              consentGate: async () => {
                if (switchModel && claimWriter) {
                  waiting.release();
                  await pending.promise;
                }
                return new Map();
              },
              startMcpClient: () => startMcpClient([{ id: 'fixture', open }]),
            });
          try {
            const built = await build();
            if (switchModel && !claimWriter) {
              waiting.release();
              await pending.promise;
            }
            return built;
          } finally {
            if (switchModel) settled.release();
          }
        },
      });
      try {
        const first = await f.resume();
        expect(open).toHaveBeenCalledOnce();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await waiting.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        const opened = open.mock.calls.length;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        pending.release();
        await settled.promise;
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(open).toHaveBeenCalledTimes(opened);
        await expectRestartFrame(f);
        expect(restarts()).toBe(1);
        expect(f.store.loadSession(first.sessionId)).toMatchObject({
          status: 'ended',
          agentSnapshot: { model: 'claude-haiku-5-5' },
        });
        expect(f.publications).toHaveLength(1);
        expect(f.resumedOptions[1]?.mcpConnectSignal?.aborted).toBe(true);
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it.each([
    { owned: true, inline: false, queued: false, escape: false },
    { owned: false, inline: true, queued: true, escape: true },
    { owned: true, inline: true, queued: false, escape: true },
    { owned: false, inline: false, queued: true, escape: false },
  ])(
    'cancels a model switch during the writer drain (inline $inline, queued $queued)',
    async ({ owned, inline, queued, escape }) => {
      const draining = deferred();
      const finish = deferred();
      const closed = vi.fn();
      const f = await fixture({
        owned,
        inline,
        domains: ['first.example'],
        claimWriter: true,
        seedAgent: switchAgent,
        buildResumed: (options) =>
          buildResumedChatSession({
            ...options,
            consentGate: () => Promise.resolve(new Map()),
            startMcpClient: () =>
              startMcpClient([
                {
                  id: 'fixture',
                  open: () =>
                    Promise.resolve({
                      listTools: () => Promise.resolve([]),
                      callTool: () => Promise.resolve({ content: [], isError: false }),
                      close: async () => {
                        if (options.reseated) closed();
                        else {
                          draining.release();
                          await finish.promise;
                        }
                      },
                    }),
                },
              ]),
          }),
      });
      try {
        const first = await f.resume();
        f.writeDomains('new.example');
        const restarts = trackRestarts(f.props);
        if (queued) expect(queueDraft(first.store, 'Keep this', [], true)).toBe(true);
        await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await draining.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        const signal = f.resumedOptions[1]?.mcpConnectSignal;
        const expectHint = async (text: string) => {
          await vi.waitFor(() => {
            const frame = plain(
              f.stdout.frames.findLast((line) => plain(line).trim().length > 0) ?? '',
            );
            expect(frame).toContain(text);
            expect(frame).not.toMatch(/Enter queue|take back|stops the turn|queues the draft/iu);
          });
        };
        await expectHint('Input paused');
        expect(signal?.aborted).toBe(false);
        controller.handleKey('', ENTER);
        expect(signal?.aborted).toBe(false);
        if (escape) controller.handleKey('', { escape: true });
        else {
          controller.handleKey('c', { ctrl: true });
          controller.handleKey('c', { ctrl: true });
        }
        controller.handlePaste('no late edit');
        await expectHint('Cancelling');
        expect(controller.getSnapshot().input.text).toBe('');
        finish.release();
        await vi.waitFor(() => expect(controller.getSnapshot().submitBusy).toBe(false));
        expect(signal?.aborted).toBe(true);
        expect(controller.getSnapshot()).toMatchObject({ mode: 'home', interruptArmed: false });
        expect(f.publications).toHaveLength(1);
        expect(f.store.loadSession(first.sessionId)?.agentSnapshot?.model).toBe('claude-haiku-5-5');
        await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
        expect(restarts()).toBe(1);
        const restored = await f.resume();
        expect(restored.sessionId).toBe(first.sessionId);
        expect(restored.store.getSnapshot().state.model).toBe('claude-haiku-5-5');
      } finally {
        finish.release();
        await f.close();
      }
    },
  );

  it.each([false, true])(
    'narrows the retained chat before a same-turn clear cancellation, owned=%s',
    async (owned) => {
      const f = await fixture({ owned, domains: ['a.example', 'b.example'] });
      try {
        f.command('first');
        const prior = await f.ready();
        if (!prior.clear) throw new Error('Missing clear');
        const http = f.freshOptions[0]?.startingMode?.http;
        expect(http?.domains()).toEqual(['a.example', 'b.example']);
        f.writeDomains('b.example');
        const stop = new AbortController();
        const pending = prior.clear(stop.signal);
        const observed = http?.domains();
        stop.abort();
        f.writeDomains('a.example', 'b.example');
        await expect(pending).rejects.toThrow();
        expect(observed).toEqual(['b.example']);
        expect(http?.domains()).toEqual(['b.example']);
        expect(f.fresh).toHaveLength(1);
      } finally {
        await f.close();
      }
    },
  );

  it.each([false, true])(
    'discards an older clear after a newer build fails, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        domains: ['a.example', 'b.example'],
        refuseFreshAttempt: 3,
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        const prior = await f.ready();
        const http = f.freshOptions[0]?.startingMode?.http;
        f.command('/clear');
        await f.confirmDiscard();
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const late = f.fresh[1]?.built;
        if (!late || !prior.clear) throw new Error('missing held replacement');
        const start = vi.spyOn(late.session, 'start');
        const cancel = vi.spyOn(late.session, 'cancel');
        f.writeDomains('b.example');
        await expect(prior.clear()).rejects.toThrow('could not be constructed');
        expect(http?.domains()).toEqual(['b.example']);
        expect(late.startingMode?.http?.permits('https://a.example')).toBe(false);
        pending.release();
        expect(await f.ready()).toBe(prior);
        expect(start).not.toHaveBeenCalled();
        expect(cancel).toHaveBeenCalled();
        expect(f.publications).toHaveLength(1);
        writeFileSync(f.configPath, 'bad private [');
        f.command('/clear');
        await f.confirmDiscard();
        expect(await f.ready()).toBe(prior);
        expect(http?.suspended()).toBe(true);
        f.writeDomains('a.example', 'b.example');
        f.command('/clear');
        await f.confirmDiscard();
        await f.ready(prior);
        expect(http?.suspended()).toBe(false);
        expect(http?.domains()).toEqual(['b.example']);
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it.each([true, false])(
    'retires queued or visible restart guidance on a new refresh (inline %s)',
    async (inline) => {
      const f = await fixture({ inline, domains: ['first.example'], refuseFreshAttempt: 2 });
      try {
        f.command('first');
        const first = await f.ready();
        const notices = f.props.notifications;
        if (!notices) throw new Error('Missing notifications');
        const restarts = trackRestarts(f.props);
        if (!inline) notices.notify('Unrelated notice.');
        f.writeDomains('new.example');
        f.command('/clear');
        await f.confirmDiscard();
        expect(await f.ready()).toBe(first);
        expect(restarts()).toBe(1);
        if (inline) await expectRestartFrame(f);
        else expect(notices.getSnapshot().queued).toBeGreaterThan(0);
        const boundary = f.stdout.frames.length;
        f.writeDomains();
        f.command('/clear');
        await f.confirmDiscard();
        await f.ready(first);
        expect(f.freshOptions.at(-1)?.startingMode?.ignoredAddition).toBe(false);
        expect(restarts()).toBe(1);
        expect(notices.getSnapshot().current?.text).not.toBe(
          'Added HTTP domains need a restart to take effect.',
        );
        if (!inline) {
          await vi.waitFor(
            () => expect(notices.getSnapshot().current?.text).toBe('Unrelated notice.'),
            { timeout: NOTIFICATION_MS + 2000 },
          );
          expect(notices.getSnapshot().queued).toBe(0);
        }
        expect(
          f.stdout.frames
            .slice(boundary)
            .some((line) => plain(line).includes('Added HTTP domains')),
        ).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it.each(['clear', 'switch', 'project refresh'])(
    'shows one pending-domain notice after a failed %s',
    async (action) => {
      const f = await fixture({
        domains: ['first.example'],
        refuseFreshAttempt: 2,
        buildResumed: () => Promise.reject(new Error('fixture refusal')),
      });
      try {
        f.command('first');
        const prior = await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        if (action === 'project refresh') {
          mkdirSync(join(f.cwd, '.relavium'), { recursive: true });
          writeFileSync(join(f.cwd, '.relavium', 'project.toml'), 'bad [');
        }
        if (action === 'switch')
          await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        else {
          f.command('/clear');
          await f.confirmDiscard();
        }
        expect(await f.ready()).toBe(prior);
        expect(f.freshOptions[0]?.startingMode?.http?.domains()).toEqual([]);
        expect(restarts()).toBe(1);
        await expectRestartFrame(f);
      } finally {
        await f.close();
      }
    },
  );
});
