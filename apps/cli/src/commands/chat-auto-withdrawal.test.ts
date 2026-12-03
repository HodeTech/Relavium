/**
 * A chat in `auto` whose acceptance is gone ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3) is moved to `ask` before the next turn is handed to the engine, and says why. Two real paths: the mode control over a real built session
 * (what the narrowing does to the Notes, to the turn policy and to the words), and the chat's line handler over a real session, store and
 * persister (the send site: a typed line and a queued one both take the step before the engine sees the turn).
 */
import { noInstructions } from '../instructions/options.js';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createInMemoryEffectJournal,
  type SessionTurnPolicy,
  type ToolApprovalRequest,
} from '@relavium/core';
import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import type { StreamChunk } from '@relavium/llm';
import { AUTO_RISKS_VERSION, NOTE_DEFAULTS } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import { createAutoAcceptance } from '../chat/auto-acceptance.js';
import { acceptanceStub } from '../chat/auto-acceptance.test-support.js';
import { AUTO_UNREADABLE_NOTICE, AUTO_WITHDRAWN_NOTICE } from '../chat/auto-risks-text.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession, type BuiltChatSession } from '../chat/session-host.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { ChatNotes } from '../notes/port.js';
import { autoRisksFake } from '../popups/auto-risks.test-support.js';
import type { Announce } from '../popups/notifications.js';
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
    const announce = vi.fn<Announce>();
    const control = createChatModeControl({ ...built, notes }, store, {
      commandPaths: undefined,
      autoAcceptance: stub.acceptance,
      announce,
    });
    expect(control.onModeChange('auto')).toBe(true);
    expect(store.getSnapshot().mode).toBe('auto');
    announce.mockClear(); // what changing into `auto` said is not under test
    return { control, store, stub, setNotesMode, pushes, announce };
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

  it('withdraws the word `auto` put on the host’s notification row when the chat leaves `auto`, so it never claims authority the chat no longer has', async () => {
    const t = await inAuto();
    t.control.beforeTurn();
    expect(t.announce, 'the record stands: the word stays').not.toHaveBeenCalled();
    t.stub.set(undefined);
    t.control.beforeTurn();
    // An empty text under the mode topic is the withdrawal of the previous word.
    expect(t.announce).toHaveBeenCalledExactlyOnceWith('', 'mode');
  });
});

/** One write the model asks for: governed, so the mode decides it. */
const writeRequest: ToolApprovalRequest = {
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path: 'out.txt' },
  unredactedPreview: { path: 'out.txt' },
};
const writeTurn = (): StreamChunk[] => [
  { type: 'tool_call_start', id: 'w1', name: 'write_file' },
  {
    type: 'tool_call_delta',
    id: 'w1',
    argsJsonDelta: JSON.stringify({ path: 'out.txt', content: 'x' }),
  },
  { type: 'tool_call_end', id: 'w1' },
  stop('tool_use'),
];

describe('the mode control over a real session, between turns and inside one', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });

  /** A control over a real built session whose cards the test answers by refusing, counted; nothing is in `auto` yet. */
  async function control(
    acceptance: ReturnType<typeof acceptanceStub>['acceptance'],
    resolver = scriptedResolver([]),
  ) {
    const built = await buildPlain(resolver);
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
    const cards = vi
      .spyOn(store, 'requestApproval')
      .mockImplementation(() => Promise.resolve({ outcome: 'reject', reason: 'asked' }));
    const ctl = createChatModeControl({ ...built, notes }, store, {
      commandPaths: undefined,
      autoAcceptance: acceptance,
    });
    return { built, ctl, store, cards, pushes, setNotesMode };
  }

  it('a change into `auto` is applied from the one read it made: a record withdrawn right after cannot leave the footer on `auto` over an `ask` policy', async () => {
    // The file says accepted at the first read and gone at every one after it.
    const reads: unknown[] = [AUTO_RISKS_VERSION];
    const t = await control(
      createAutoAcceptance({ initial: AUTO_RISKS_VERSION, read: () => reads.shift() }),
    );

    expect(t.ctl.onModeChange('auto')).toBe(true);

    expect(t.store.getSnapshot().mode).toBe('auto');
    const applied = t.pushes.mock.calls.at(-1)?.[0];
    expect(labelOf(applied), 'the policy agrees with the footer').toBe('auto');
    // The record is gone by the next look: the very next call is asked about, whatever the footer says, and the next turn's step narrows the chat.
    const confirm = applied?.confirm;
    if (confirm === undefined) throw new Error('Expected an approval hook.');
    expect((await confirm(writeRequest)).outcome).toBe('reject');
    expect(t.cards, 'the write raised a card').toHaveBeenCalledTimes(1);
    t.ctl.beforeTurn();
    expect(t.store.getSnapshot().mode).toBe('ask');
    expect(labelOf(t.pushes.mock.calls.at(-1)?.[0])).toBe('ask');
  });
});

describe('the send site: the chat’s line handler over a real session, store and persister', () => {
  interface Rig {
    readonly handler: ChatLineHandler;
    readonly chat: ChatStoreController;
    readonly built: BuiltChatSession;
    readonly accept: ReturnType<typeof acceptanceStub>;
    /** The cards the chat drew (each is answered with a refusal). */
    readonly cards: MockInstance<ChatStoreController['requestApproval']>;
    readonly notes: ChatNotes;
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

  /**
   * An interactive chat in `auto`, the acceptance held by a stub the test controls; `onRequest` runs when the model is called. A turn is the
   * text the model says, or the chunks it streams.
   */
  async function inAuto(
    turns: readonly (string | StreamChunk[])[],
    onRequest?: (accept: ReturnType<typeof acceptanceStub>) => void,
    extra?: { readonly modeMember?: boolean },
  ): Promise<Rig> {
    const accept = acceptanceStub();
    const plain = await buildPlain(
      scriptedResolver(
        turns.map((turn) => (typeof turn === 'string' ? textTurn(turn) : turn)),
        'anthropic',
        () => onRequest?.(accept),
      ),
    );
    // A governed write is a retained effect: the journal the persister's database would back is a memory one here.
    plain.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
    const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false);
    const built: BuiltChatSession = { ...plain, notes };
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
    const cards = vi
      .spyOn(chat, 'requestApproval')
      .mockImplementation(() => Promise.resolve({ outcome: 'reject', reason: 'asked' }));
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
        // The `/mode` popup's member exists only where the startup default can be saved and the acceptance is shown.
        ...(extra?.modeMember === true
          ? {
              saveStartupDefault: () => Promise.resolve({ kind: 'closed' }),
              autoRisks: autoRisksFake(),
            }
          : {}),
      },
    );
    persister.start();
    built.session.start();
    const rig: Rig = {
      handler,
      chat,
      built,
      accept,
      cards,
      notes,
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

  it('a governed call of a running turn that finds the record gone moves the chat to `ask` there: footer, policy, Notes and record, one notice, and the call is asked about', async () => {
    // The record is withdrawn as the model is called: gone by the time its write is decided, with no turn boundary between the two.
    const r = await inAuto([writeTurn(), 'done'], (accept) => accept.set(undefined));
    const setNotesMode = vi.spyOn(r.notes, 'setMode');
    const pushes = vi.spyOn(r.built.session, 'setTurnPolicy');

    await r.handler.processLine('write it');

    expect(r.cards, 'the write was asked about, not approved on its own').toHaveBeenCalledTimes(1);
    expect(existsSync(join(cwd, 'out.txt'))).toBe(false);
    expect(r.chat.getSnapshot().mode).toBe('ask');
    expect(labelOf(pushes.mock.calls.at(-1)?.[0])).toBe('ask');
    // The turn began in `auto` and told the Notes so; the narrowing then told them `ask`, once, and nothing after it said otherwise.
    expect(setNotesMode.mock.calls.map(([mode]) => mode)).toEqual(['auto', 'ask']);
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    // The next turn's step finds the chat already in `ask`: the words are not said again.
    r.handler.beforeTurn();
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
  });

  it('the `/mode` popup reads the mode in force from a chat whose record went elsewhere while it was idle: it opens on `ask`, and says so once', async () => {
    const r = await inAuto(['unused'], undefined, { modeMember: true });
    const mode = r.handler.settings?.mode;
    if (mode?.scope !== 'chat') throw new Error('no /mode member of a chat');
    expect(mode.current(), 'the control: the record stands').toBe('auto');
    expect(notices(r.chat)).toEqual([]);

    r.accept.set(undefined); // withdrawn in another chat, with no turn here to notice

    expect(mode.current()).toBe('ask');
    expect(r.chat.getSnapshot().mode).toBe('ask');
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    expect(mode.current()).toBe('ask');
    expect(notices(r.chat).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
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
