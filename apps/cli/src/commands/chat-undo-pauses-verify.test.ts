/**
 * A revert of files changes the project the same way a write does, so a verify command the person allowed for this chat asks again
 * ([ADR-0154](../../../../docs/decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md)): the mode control's
 * `noteUndoWrite` pauses the kind and says so once, and the undo popup is handed that very function as the port's `markMutation`, which
 * its confirmed revert passes to the undo session (`undo-session.ts`; the session calling it once per revert is `fs-structural.test.ts`'s).
 *
 * Through `createChatLineHandler` over a real session, store and tool policy, so the wiring of the port is the production wiring, not a stub
 * of it. A new file: the pinned counts of `chat.test.ts` belong to the causal and secrets controls.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import type {
  ToolApprovalDecision,
  ToolApprovalLiveContext,
  ToolApprovalRequest,
} from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptanceStub } from '../chat/auto-acceptance.test-support.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import { createChatLineHandler, type ChatLineHandler } from './chat.js';

const REVERTED_NOTICE = 'Files were reverted: verify commands ask again in this chat.';

let cwd: string;
let home: string;
let client: DbClient;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-undo-verify-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-undo-verify-home-')));
  // Never the operator's real home: the chat reads its config and its history from here.
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(':memory:');
  runMigrations(client.db);
});
afterEach(() => {
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

type Confirm = (
  request: ToolApprovalRequest,
  signal?: undefined,
  live?: ToolApprovalLiveContext,
) => Promise<ToolApprovalDecision>;

interface Rig {
  readonly handler: ChatLineHandler;
  readonly chat: ChatStoreController;
  /** The turn policy's decision hook, as the engine calls it for a governed call. */
  readonly confirm: Confirm;
  readonly dispose: () => Promise<void>;
}

/** An interactive chat over a real session and store, with undo on (as a chat's default config has it). */
async function made(): Promise<Rig> {
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: resolveConfig({}).chat,
    operatorHomeDir: home,
    undoConfig: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
    outputStoreFactory: () => Promise.resolve(undefined),
    agentRef: undefined,
    cwd,
    projectConfigDir: undefined,
    providers: scriptedResolver([]),
    now: Date.now,
    uuid: randomUUID,
  });
  const pushes = vi.spyOn(built.session, 'setTurnPolicy');
  const sessions = createSessionStore(client.db);
  let id = 0;
  const persister = createSessionPersister({
    usageStore: createSessionUsageStore(client.db),
    mode: 'fresh',
    attachUsageWriter: built.attachUsageWriter,
    governor: built.governor,
    attachDurabilityProbe: built.attachDurabilityProbe,
    attachEffectTurnAllocator: built.attachEffectTurnAllocator,
    store: sessions,
    handle: built.handle,
    sessionId: built.sessionId,
    agent: built.agent,
    context: built.context,
    now: Date.now,
    uuid: () => `undo-verify-row-${String(id++)}`,
  });
  const chat = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  const { io } = captureIo();
  const handler = createChatLineHandler(
    {
      built,
      opened: { store: sessions, db: client.db, close: () => undefined },
      store: chat,
      persister,
      doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
      autoAcceptance: acceptanceStub().acceptance,
    },
    {
      io: { ...io, stdoutIsTty: true, stdinIsTty: true },
      global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
    },
  );
  persister.start();
  built.session.start();
  const confirm: Confirm = (request, signal, live) => {
    const decide = pushes.mock.calls.at(-1)?.[0]?.confirm;
    if (decide === undefined) throw new Error('the session holds no turn policy');
    return decide(request, signal, live);
  };
  const rig: Rig = {
    handler,
    chat,
    confirm,
    dispose: async () => {
      persister.close();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    },
  };
  rigs.push(rig);
  return rig;
}
const rigs: Rig[] = [];
afterEach(async () => {
  for (const rig of rigs.splice(0)) {
    rig.chat.sealToolPreviews(); // a card still open is cancelled, not answered
    await rig.dispose();
  }
});

/** A verify command (class C1: a program the host trusts, operands admitted), as the registry hands it to the decision hook. */
function verifyRequest(argv: readonly string[]): ToolApprovalRequest {
  return {
    toolId: 'run_command',
    action: 'process',
    preview: { command: argv.join(' ') },
    unredactedPreview: { command: argv.join(' ') },
    argv,
    commandAdmitted: false,
    preparedCommand: { cwd, executableTrusted: true, operands: 'admitted' },
  };
}
const liveOf = (argv: readonly string[]): ToolApprovalLiveContext => ({
  callId: `call-${argv.join('-')}`,
  preview: {
    kind: 'operation',
    target: argv.join(' '),
    fields: argv.map((value) => ({ name: '', value })),
  },
});

const notices = (rig: Rig): string[] =>
  rig.chat
    .getSnapshot()
    .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));

describe('an undo of files makes the verify kind ask again', () => {
  it('through the port the undo popup is handed: the next verify command shows its card, and the chat says so once', async () => {
    const r = await made();
    const undo = r.handler.reports?.undo;
    if (undo === undefined)
      throw new Error('an interactive chat with undo on hands the popup a port');
    const test = ['pnpm', 'test'];
    const lint = ['pnpm', 'run', 'lint'];

    // The person allows the verify kind at the card of the first verify command...
    const first = r.confirm(verifyRequest(test), undefined, liveOf(test));
    await vi.waitFor(() => expect(r.chat.getSnapshot().approval).toBeDefined());
    expect(r.chat.getSnapshot().approval?.facts?.offers).toMatchObject({ kind: 'verify' });
    r.chat.answerApproval({ outcome: 'approve', scope: 'kind' });
    const allowed = await first;
    if (allowed.outcome !== 'approve') throw new Error('the card was answered with an approval');
    // The kind is allowed once the approved command has really run (the engine reports it).
    allowed.onDispatchSucceeded?.();
    // ...and another verify command then runs without a card: the control for what the undo takes away.
    expect(await r.confirm(verifyRequest(lint), undefined, liveOf(lint))).toEqual({
      outcome: 'approve',
    });
    expect(r.chat.getSnapshot().approval, 'the kind is live: no card').toBeUndefined();
    expect(notices(r)).not.toContain(REVERTED_NOTICE);

    // The undo reports its first change to the project (and again for the next one: the session reports once per revert, and the chat
    // would still say it once, as a write does).
    undo.markMutation();
    undo.markMutation();
    expect(notices(r).filter((text) => text === REVERTED_NOTICE)).toHaveLength(1);

    const again = r.confirm(verifyRequest(lint), undefined, liveOf(lint));
    await vi.waitFor(() => expect(r.chat.getSnapshot().approval).toBeDefined());
    expect(r.chat.getSnapshot().approval?.request.argv).toEqual(lint);
    r.chat.answerApproval({ outcome: 'reject' });
    expect(await again).toMatchObject({ outcome: 'reject' });
  });

  it('in auto the kind is paused all the same, but the chat does not say commands ask again: none asks there', async () => {
    const r = await made();
    const undo = r.handler.reports?.undo;
    if (undo === undefined)
      throw new Error('an interactive chat with undo on hands the popup a port');
    const test = ['pnpm', 'test'];
    const first = r.confirm(verifyRequest(test), undefined, liveOf(test));
    await vi.waitFor(() => expect(r.chat.getSnapshot().approval).toBeDefined());
    r.chat.answerApproval({ outcome: 'approve', scope: 'kind' });
    const allowed = await first;
    if (allowed.outcome !== 'approve') throw new Error('the card was answered with an approval');
    allowed.onDispatchSucceeded?.();

    r.chat.setMode('auto');
    undo.markMutation();
    expect(notices(r)).not.toContain(REVERTED_NOTICE);
    // The kind was paused all the same: back where commands ask, the next verify command shows its card.
    r.chat.setMode('ask');
    const lint = ['pnpm', 'run', 'lint'];
    const again = r.confirm(verifyRequest(lint), undefined, liveOf(lint));
    await vi.waitFor(() => expect(r.chat.getSnapshot().approval).toBeDefined());
    r.chat.answerApproval({ outcome: 'reject' });
    expect(await again).toMatchObject({ outcome: 'reject' });
  });

  it('with no verify kind live there is nothing to pause and nothing to say', async () => {
    const r = await made();
    r.handler.reports?.undo?.markMutation();
    expect(notices(r)).not.toContain(REVERTED_NOTICE);
  });

  it('the mode control and the popup’s port are one function: a handler member that did nothing would leave the popup silent', async () => {
    const r = await made();
    expect(r.handler.reports?.undo?.markMutation).toBe(r.handler.noteUndoWrite);
  });
});
