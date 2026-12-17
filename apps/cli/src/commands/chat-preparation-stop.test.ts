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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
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
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-boundary-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-boundary-home-')));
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

it.each(['immediate', 'journal', 'serialized'])(
  'a stop before dispatch sends no user request (%s)',
  async (phase) => {
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver([textTurn('deliberate only')], 'openai', (req) =>
      requests.push(req),
    );
    const built = await buildChatSession({
      operatorHomeDir: home,
      undoConfig: resolveConfig({}).undo,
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
      uuid: () => 'sess-dispatch',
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
      uuid: () => `row-dispatch-${String((row += 1))}`,
    });
    const { io } = captureIo();
    const handler = createChatLineHandler(
      {
        built,
        opened: { store, db: client.db, close: () => undefined },
        store: chat,
        persister,
        doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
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

      const waiting = latch(),
        release = latch();
      if (built.undo === undefined) throw new Error('expected journal');
      if (phase !== 'immediate')
        vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() => {
          waiting.resolve();
          return release.promise;
        });
      const first = handler.processLine('original');
      if (phase !== 'immediate') await waiting.promise;
      // A message waiting for the same turn slot cannot restart a stopped preparation.
      const second = phase === 'serialized' ? handler.processLine('waiting for slot') : undefined;
      handler.onAbort();
      release.resolve();
      await first;
      await second;
      expect(requests).toHaveLength(0);
      expect(store.loadFull(built.sessionId)?.messages).toHaveLength(0);
      await handler.processLine('deliberate');
      expect(requests).toHaveLength(1);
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
