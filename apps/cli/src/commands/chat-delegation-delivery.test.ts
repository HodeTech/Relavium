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
import type { LlmRequest } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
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

describe('delegated result delivery into the parent chat', () => {
  it('frames a settled worker result, calls the parent model, and leaves a transcript notice', async () => {
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [textTurn('the worker found three issues'), textTurn('Synthesized from the worker.')],
      'anthropic',
      (request) => requests.push(request),
    );
    const delegation = createDelegationPort();
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: resolveConfig({}).chat,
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
    const handler = createChatLineHandler(
      {
        built,
        opened: { store, db: client.db, close: () => undefined },
        store: chat,
        persister,
        doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
        delegation: {
          port: delegation,
          buildSession: createDelegationSessionFactory({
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
      const launch = await delegation.delegates.delegateTask({
        name: 'PR reviewer',
        task: 'Review the diff',
      });
      expect(launch.status).toBe('accepted');
      if (launch.status !== 'accepted') return;

      await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 2_000 });
      // The host must deliver the one settled result exactly once: the 80 ms delivery timer has fired by now.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(requests).toHaveLength(2);
      const text = requests[1]?.messages
        .flatMap(({ content }) => content)
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n');
      expect(text).toContain('[Delegated worker result');
      expect(text).toContain('the worker found three issues');
      expect(text).toContain('Review the diff');
      await vi.waitFor(
        () =>
          expect(
            chat
              .getSnapshot()
              .state.transcript.some(
                (entry) =>
                  entry.role === 'assistant' && entry.text.includes('Synthesized from the worker.'),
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
            (entry) =>
              entry.role === 'user' && entry.text.includes('[Delegated worker result'),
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
  });
});
