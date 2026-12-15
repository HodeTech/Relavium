/**
 * The first end-to-end child-session delivery (Phase 2.6.N): a settled read-only worker's bounded result
 * reaches the PARENT MODEL at a safe boundary, as host-delivered data with a transcript notice, without the
 * person typing anything. The child is a real `AgentSession` built by the delegated factory; its lifecycle
 * is also covered by `delegation/host.test.ts`.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import type { LlmRequest, StreamChunk } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { createAutoAcceptance } from '../chat/auto-acceptance.js';
import { StartingModeAuthority, networkSelection } from '../chat/starting-mode.js';
import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import { createChatLineHandler } from './chat.js';

let cwd: string;
let home: string;
let client: DbClient;
let store: SessionStore;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delivery-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delivery-home-')));
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(join(home, '.relavium', 'history.db'));
  runMigrations(client.db);
  store = createSessionStore(client.db);
});

afterEach(() => {
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function latch() {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

describe('delegated result delivery into the parent chat', () => {
  it.each(['delivered', 'uncertain', 'paused', 'consumed', 'withdrawn'] as const)(
    'delivers a worker result at most once (%s)',
    async (scenario) => {
      const uncertain = scenario === 'uncertain';
      const racing = scenario === 'paused' || scenario === 'consumed';
      const requests: LlmRequest[] = [];
      const workerCalls = ['a*', 'b*', 'c*'].map((glob, index): StreamChunk[] => {
        const id = `list-${String(index)}`;
        return [
          { type: 'tool_call_start', id, name: 'list_directory' },
          { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path: cwd, glob }) },
          { type: 'tool_call_end', id },
          stop('tool_use'),
        ];
      });
      const providers = scriptedResolver(
        [
          ...workerCalls,
          textTurn('the worker checked three directories'),
          ...(racing ? [textTurn('Next user turn.')] : []),
          textTurn('Synthesized from the worker.'),
        ],
        'openai',
        (request) => requests.push(request),
      );
      const delegation = createDelegationPort();
      let accepted: number | undefined = AUTO_RISKS_VERSION;
      const acceptance = createAutoAcceptance({ initial: accepted, read: () => accepted });
      const authority = new StartingModeAuthority(
        true,
        { mode: 'auto', source: 'global', globalMode: 'auto', hintShown: true },
        acceptance,
      );
      const built = await buildChatSession({
        ...(scenario === 'withdrawn' ? { startingMode: authority.explicit('auto') } : {}),
        ...(racing ? { operatorHomeDir: home, undoConfig: resolveConfig({}).undo } : {}),
        requestContext: 'none',
        instructions: noInstructions,
        chat: {
          ...resolveConfig({}).chat,
          defaultProvider: 'openai',
          defaultModel: 'gpt-6.1-terra',
          reasoningEffort: 'max',
        },
        outputStoreFactory: () => Promise.resolve(undefined),
        agentRef: undefined,
        cwd,
        projectConfigDir: undefined,
        providers,
        now: Date.now,
        uuid: () => 'sess-delivery',
        delegation: delegation.delegates,
      });
      const chat = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      let row = 0;
      const persister = createSessionPersister({
        usageStore: createSessionUsageStore(client.db),
        mode: 'fresh',
        attachUsageWriter: built.attachUsageWriter,
        governor: built.governor,
        attachDurabilityProbe: built.attachDurabilityProbe,
        attachEffectTurnAllocator: built.attachEffectTurnAllocator,
        store,
        handle: built.handle,
        sessionId: built.sessionId,
        agent: built.agent,
        context: built.context,
        now: Date.now,
        uuid: () => `row-delivery-${String((row += 1))}`,
      });
      const { io } = captureIo();
      const policies = vi.spyOn(built.session, 'setTurnPolicy');
      const handler = createChatLineHandler(
        {
          built,
          ...(scenario === 'withdrawn' ? { autoAcceptance: acceptance } : {}),
          opened: { store, db: client.db, close: () => undefined },
          store: chat,
          persister,
          doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
          delegation: {
            port: delegation,
            buildSession: createDelegationSessionFactory({
              parentUsage: built.delegatedUsage,
              buildSession: buildChatSession,
              cwd,
              projectConfigDir: undefined,
              homeDir: home,
              providers,
              chat: resolveConfig({}).chat,
              now: Date.now,
              uuid: () => 'child-delivery',
            }),
            projectConfigDir: undefined,
            homeDir: home,
            providers,
            parentMaxCostMicrocents: undefined,
          },
        },
        {
          io: { ...io, stdoutIsTty: true, stdinIsTty: true },
          global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
          surface: 'home-chat',
        },
      );
      const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
      try {
        persister.start();
        built.session.start();
        await handler.processLine('/effort off');
        const original = built.session.sendMessage.bind(built.session);
        const send = vi.spyOn(built.session, 'sendMessage');
        let guarded = false;
        if (scenario === 'withdrawn') {
          expect(chat.getSnapshot().mode).toBe('auto');
          const begin = persister.beginUserTurn.bind(persister);
          vi.spyOn(persister, 'beginUserTurn').mockImplementation((...args) => {
            accepted = undefined;
            return begin(...args);
          });
          send.mockImplementationOnce((...args) => {
            const policy = policies.mock.calls.at(-1)?.[0];
            guarded =
              policy?.hostLabel === 'ask' && !!policy.confirm && !networkSelection(policy.confirm);
            return original(...args);
          });
        }
        if (uncertain)
          send.mockImplementation(() => {
            built.emitSessionEvent({
              type: 'session:turn_completed',
              stopReason: 'error',
              deliveryUncertain: true,
              tokensUsed: { input: 0, output: 0 },
              error: { code: 'provider_unavailable', message: 'unverified', retryable: false },
            });
            return Promise.resolve();
          });
        const waiting = latch();
        const release = latch();
        if (racing) {
          if (built.undo === undefined) throw new Error('expected undo journal');
          vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() => {
            waiting.resolve();
            return release.promise;
          });
        }
        const first = racing ? handler.processLine('first') : undefined;
        if (racing) await waiting.promise;
        const launch = await delegation.delegates.delegateTask({
          name: 'Directory checker',
          task: 'List the workspace with three different glob filters',
          tools: ['list_directory'],
        });
        expect(launch.status).toBe('accepted');
        if (launch.status !== 'accepted') return;

        if (racing) {
          // The status tool would consume the result. Observe the operator's list.
          await vi.waitFor(
            () => expect(handler.delegationHost?.list()[0]?.status).toBe('completed'),
            { timeout: 2000 },
          );
          // The delivery timer fires while the user holds the serial slot before sendMessage.
          await new Promise((resolve) => setTimeout(resolve, 150));
          if (scenario === 'consumed') {
            await delegation.delegates.delegationStatus([launch.worker.id], 0);
            expect(handler.delegationHost?.resultWasRead(launch.worker.id)).toBe(true);
          } else {
            send.mockImplementationOnce(() => {
              built.emitSessionEvent({
                type: 'session:turn_completed',
                stopReason: 'error',
                deliveryUncertain: true,
                tokensUsed: { input: 0, output: 0 },
                error: { code: 'provider_unavailable', message: 'unverified', retryable: false },
              });
              return Promise.resolve();
            });
          }
          release.resolve();
          await first;
          expect(send).toHaveBeenCalledOnce();
          if (scenario === 'paused') {
            await handler.processLine('next');
            await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
            expect(send.mock.calls[2]?.[0]).toContain('[Delegated worker result');
          } else {
            await handler.processLine('next');
            expect(send.mock.calls.map(([text]) => text)).toEqual(['first', 'next']);
          }
          return;
        }
        if (uncertain) {
          await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 2000 });
          await new Promise((resolve) => setTimeout(resolve, 1100));
          expect(send).toHaveBeenCalledOnce();
          expect(requests).toHaveLength(4);
          const worker = handler.delegationHost?.list()[0];
          if (worker === undefined) throw new Error('missing worker');
          expect(JSON.stringify(handler.delegationHost?.result(worker.id))).toContain(
            'the worker checked three directories',
          );
          expect(
            chat
              .getSnapshot()
              .state.transcript.some(
                (entry) => entry.role === 'notice' && entry.text.includes('/activity'),
              ),
          ).toBe(true);
          return;
        }
        await vi.waitFor(() => expect(requests).toHaveLength(5), { timeout: 2_000 });
        // The host must deliver the one settled result exactly once: the 80 ms delivery timer has fired by now.
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(requests).toHaveLength(5);
        if (scenario === 'withdrawn') {
          expect(guarded).toBe(true);
          expect(chat.getSnapshot().mode).toBe('ask');
          expect(networkSelection(policies.mock.calls.at(-1)?.[0]?.confirm)?.mode).toBe('ask');
        }
        expect(requests.map((request) => request.reasoningEffort)).toEqual([
          'off',
          'off',
          'off',
          'off',
          'off',
        ]);
        const toolResults = requests[3]?.messages
          .flatMap(({ content }) => content)
          .filter((part) => part.type === 'tool_result');
        expect(toolResults?.map((part) => part.toolCallId)).toEqual(['list-0', 'list-1', 'list-2']);
        expect(toolResults?.some((part) => part.isError === true)).toBe(false);
        const text = requests[4]?.messages
          .flatMap(({ content }) => content)
          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
          .join('\n');
        expect(text).toContain('[Delegated worker result');
        expect(text).toContain('the worker checked three directories');
        expect(text).toContain('List the workspace with three different glob filters');
        await vi.waitFor(
          () =>
            expect(
              chat
                .getSnapshot()
                .state.transcript.some(
                  (entry) =>
                    entry.role === 'assistant' &&
                    entry.text.includes('Synthesized from the worker.'),
                ),
            ).toBe(true),
          { timeout: 2_000 },
        );
        expect(
          chat
            .getSnapshot()
            .state.transcript.some(
              (entry) => entry.role === 'notice' && entry.text.includes('Worker result:'),
            ),
        ).toBe(true);
        expect(
          chat
            .getSnapshot()
            .state.transcript.some(
              (entry) => entry.role === 'user' && entry.text.includes('[Delegated worker result'),
            ),
        ).toBe(false);
      } finally {
        unsubscribe();
        await handler.closeDelegations();
        persister.close();
        built.session.cancel();
        await built.whenHostSafeToClose();
        await built.closeOutputStore?.();
        await built.closeMcp?.();
      }
    },
  );
});
