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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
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
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-workflow-launch-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-workflow-home-')));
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

describe('a model-requested workflow run', () => {
  it('drains after the turn into the ordinary launch view, never from the tool call itself', async () => {
    const delegation = createDelegationPort();
    const providers = scriptedResolver([
      textTurn('I queued the run for you to confirm.'),
    ]);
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
      uuid: () => 'sess-workflow-launch',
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
      uuid: () => `row-workflow-${String((row += 1))}`,
    });
    const launchWorkflow = vi.fn(() => Promise.resolve('Workflow started.'));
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
          buildSession: () => Promise.reject(new Error('this test starts no worker')),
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
        launchWorkflow,
      },
    );
    const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
    try {
      persister.start();
      built.session.start();
      // The model's tool call only enqueues; the queue lives on the built session.
      expect(built.workflows?.queue).toBeDefined();
      await built.workflows?.queue.request({ workflow: 'review-pr' });
      expect(launchWorkflow).not.toHaveBeenCalled();
      await handler.sendLiteral('queue that workflow');
      expect(launchWorkflow).toHaveBeenCalledExactlyOnceWith({ workflow: 'review-pr' });
      expect(
        chat
          .getSnapshot()
          .state.transcript.some(
            (entry) => entry.role === 'notice' && entry.text.includes('Workflow started.'),
          ),
      ).toBe(true);
    } finally {
      unsubscribe();
      built.session.cancel();
      await built.whenHostSafeToClose();
    }
  });
});
