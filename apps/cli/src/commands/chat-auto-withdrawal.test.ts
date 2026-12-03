/**
 * A chat in `auto` whose acceptance is gone ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3) is moved to `ask` before the next turn is handed to the engine, and says why. Two real paths: the mode control over a real built session
 * (what the narrowing does to the Notes, to the turn policy and to the words), and the chat's line handler over a real session, store and
 * persister (the send site: a typed line and a queued one both take the step before the engine sees the turn).
 */
import { noInstructions } from '../instructions/options.js';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionTurnPolicy } from '@relavium/core';
import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import { NOTE_DEFAULTS } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptanceStub } from '../chat/auto-acceptance.test-support.js';
import { AUTO_UNREADABLE_NOTICE, AUTO_WITHDRAWN_NOTICE } from '../chat/auto-risks-text.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession, type BuiltChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { ChatNotes } from '../notes/port.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import type { QueuedTurnAdmission } from '../render/tui/queue-host.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { captureIo } from '../test-support.js';
import { createChatLineHandler, createChatModeControl, type ChatLineHandler } from './chat.js';

const keychain: KeychainStore = { get: () => null, set: () => undefined, delete: () => false };

let cwd: string;
let home: string;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-auto-withdrawal-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-auto-withdrawal-home-')));
  // Never the operator's real home: the chat reads its config and its history from here.
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
});
afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const notices = (chat: ChatStoreController): string[] =>
  chat
    .getSnapshot()
    .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));
const labelOf = (policy: SessionTurnPolicy | undefined): string | undefined => policy?.hostLabel;

async function buildPlain(resolver = scriptedResolver([])): Promise<BuiltChatSession> {
  return buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: resolveConfig({}).chat,
    operatorHomeDir: home,
    outputStoreFactory: () => Promise.resolve(undefined),
    agentRef: undefined,
    cwd,
    projectConfigDir: undefined,
    providers: resolver,
    now: Date.now,
    uuid: () => 'sess-withdrawal',
  });
}

describe('the step before a turn, on the mode control over a real built session', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });

  /** A control over a real session whose Notes are real, in `auto` with the acceptance in place; every mode push is observed. */
  async function inAuto() {
    const built = await buildPlain();
    closers.push(async () => {
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    });
    const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false);
    const setNotesMode = vi.spyOn(notes, 'setMode');
    const pushes = vi.spyOn(built.session, 'setTurnPolicy');
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const stub = acceptanceStub();
    const control = createChatModeControl({ ...built, notes }, store, {
      commandPaths: undefined,
      autoAcceptance: stub.acceptance,
    });
    expect(control.onModeChange('auto')).toBe(true);
    expect(store.getSnapshot().mode).toBe('auto');
    return { control, store, stub, setNotesMode, pushes };
  }

  it('moves the Notes to `ask` with the chat when the acceptance was withdrawn, and leaves them alone while it stands', async () => {
    const t = await inAuto();
    t.setNotesMode.mockClear();
    t.control.beforeTurn();
    expect(t.setNotesMode, 'the acceptance still stands: nothing to narrow').not.toHaveBeenCalled();
    // The operator's file lost the key (in another chat, or by hand).
    t.stub.set(undefined);
    t.control.beforeTurn();
    expect(t.store.getSnapshot().mode).toBe('ask');
    expect(t.setNotesMode).toHaveBeenCalledTimes(1);
    expect(t.setNotesMode).toHaveBeenCalledWith('ask');
  });

  it.each([
    {
      case: 'withdrawn from the file',
      stored: undefined,
      said: AUTO_WITHDRAWN_NOTICE,
      other: AUTO_UNREADABLE_NOTICE,
    },
    {
      case: 'that the file cannot be read',
      stored: new Error('unreadable'),
      said: AUTO_UNREADABLE_NOTICE,
      other: AUTO_WITHDRAWN_NOTICE,
    },
  ])(
    'moves to `ask` and says it once when the acceptance is $case, in the words that tell the two apart',
    async ({ stored, said, other }) => {
      const t = await inAuto();
      t.stub.set(stored);
      t.control.beforeTurn();
      expect(t.store.getSnapshot().mode).toBe('ask');
      const said1 = notices(t.store);
      expect(said1.filter((text) => text === said)).toHaveLength(1);
      expect(said1, 'never the words of the other cause').not.toContain(other);
      // The next turn finds the chat already in `ask`: nothing more is said.
      t.control.beforeTurn();
      expect(notices(t.store).filter((text) => text === said)).toHaveLength(1);
    },
  );

  it('hands the session an `ask` policy after the narrowing, not the `auto` one it held', async () => {
    const t = await inAuto();
    expect(labelOf(t.pushes.mock.calls.at(-1)?.[0]), 'the policy of the change into auto').toBe(
      'auto',
    );
    const before = t.pushes.mock.calls.length;
    t.stub.set(undefined);
    t.control.beforeTurn();
    expect(t.pushes.mock.calls.length, 'one push for the narrowing').toBe(before + 1);
    expect(labelOf(t.pushes.mock.calls.at(-1)?.[0])).toBe('ask');
  });
});

describe('the send site: the chat’s line handler over a real session, store and persister', () => {
  interface Rig {
    readonly handler: ChatLineHandler;
    readonly chat: ChatStoreController;
    readonly built: BuiltChatSession;
    readonly accept: ReturnType<typeof acceptanceStub>;
    readonly dispose: () => Promise<void>;
  }
  let client: DbClient;
  let store: SessionStore;
  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    store = createSessionStore(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
  });
  const rigs: Rig[] = [];
  afterEach(async () => {
    for (const made of rigs.splice(0)) await made.dispose();
  });

  /** An interactive chat in `auto`, the acceptance held by a stub the test controls; `onRequest` runs when the model is called. */
  async function inAuto(
    turns: readonly string[],
    onRequest?: (accept: ReturnType<typeof acceptanceStub>) => void,
  ): Promise<Rig> {
    const accept = acceptanceStub();
    const built = await buildPlain(
      scriptedResolver(
        turns.map((text) => textTurn(text)),
        'anthropic',
        () => onRequest?.(accept),
      ),
    );
    let id = 0;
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
      uuid: () => `withdrawal-row-${String(id++)}`,
    });
    const chat = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const { io } = captureIo();
    const handler = createChatLineHandler(
      {
        built,
        opened: { store, db: client.db, close: () => undefined },
        store: chat,
        persister,
        doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
        autoAcceptance: accept.acceptance,
      },
      {
        keychain,
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
      },
    );
    persister.start();
    built.session.start();
    const rig: Rig = {
      handler,
      chat,
      built,
      accept,
      dispose: async () => {
        persister.close();
        built.session.cancel();
        await built.whenHostSafeToClose();
        await built.closeOutputStore?.();
        await built.closeMcp?.();
      },
    };
    rigs.push(rig);
    expect(handler.onModeChange('auto')).toBe(true);
    expect(chat.getSnapshot().mode).toBe('auto');
    return rig;
  }
  const modeRecords = (): string[] =>
    (
      client.sqlite
        .prepare(
          "SELECT record_from AS f, record_to AS t FROM session_messages WHERE record_kind = 'mode_change' ORDER BY sequence_number",
        )
        .all() as { f: string; t: string }[]
    ).map((row) => `${row.f}→${row.t}`);
  const admission = (): QueuedTurnAdmission => ({
    signal: new AbortController().signal,
    noteSources: [],
    begin: () => true,
    commit: () => true,
    refuse: vi.fn<(notice: string) => void>(),
  });

  it('keeps `auto` for a line sent while the acceptance stands, and says nothing', async () => {
    const r = await inAuto(['done']);
    await r.handler.processLine('hello');
    expect(r.chat.getSnapshot().mode).toBe('auto');
    expect(notices(r.chat)).toEqual([]);
    expect(modeRecords()).toEqual(['ask→auto']);
  });

  it('runs a line sent after the acceptance left the file in `ask`: the footer, the transcript, the record and the policy of that very turn', async () => {
    const r = await inAuto(['done']);
    const pushes = vi.spyOn(r.built.session, 'setTurnPolicy');
    const sends = vi.spyOn(r.built.session, 'sendMessage');
    r.accept.set(undefined);
    await r.handler.processLine('hello');
    expect(r.chat.getSnapshot().mode).toBe('ask');
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
    // The engine takes the policy once, when the turn starts: the narrowing must have been pushed BEFORE the message was handed over.
    expect(sends).toHaveBeenCalledTimes(1);
    expect(labelOf(pushes.mock.calls.at(-1)?.[0])).toBe('ask');
    expect(pushes.mock.invocationCallOrder.at(-1) ?? Infinity).toBeLessThan(
      sends.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('says the file could not be read, not that the risks were withdrawn, when the read fails at the send site', async () => {
    const r = await inAuto(['done']);
    r.accept.set(new Error('unreadable'));
    await r.handler.processLine('hello');
    expect(r.chat.getSnapshot().mode).toBe('ask');
    expect(notices(r.chat)).toContain(AUTO_UNREADABLE_NOTICE);
    expect(notices(r.chat)).not.toContain(AUTO_WITHDRAWN_NOTICE);
  });

  it('lets the running turn finish in `auto` and narrows at the queued line that follows it', async () => {
    // The file is withdrawn while the first turn runs (the model is being called).
    const r = await inAuto(['first', 'second'], (accept) => accept.set(undefined));
    await r.handler.processLine('first');
    expect(r.chat.getSnapshot().mode, 'a turn already running finishes as it began').toBe('auto');
    expect(notices(r.chat)).toEqual([]);
    const pushes = vi.spyOn(r.built.session, 'setTurnPolicy');
    const sends = vi.spyOn(r.built.session, 'sendMessage');
    const queued = admission();
    await r.handler.processLine('second', undefined, undefined, queued);
    expect(r.chat.getSnapshot().mode).toBe('ask');
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    expect(sends).toHaveBeenCalledTimes(1);
    expect(labelOf(pushes.mock.calls.at(-1)?.[0])).toBe('ask');
    expect(pushes.mock.invocationCallOrder.at(-1) ?? Infinity).toBeLessThan(
      sends.mock.invocationCallOrder[0] ?? 0,
    );
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
  });
});
