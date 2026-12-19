import { MAX_CATALOG_FILES } from '../workflows/catalog.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
/**
 * The stand-alone chat through its real start path (`chatCommand` → `createChatLineHandler`) over a real operator config file
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §3): a configured `auto` start
 * without the acceptance begins in `ask` and says why once, in the transcript; and the file, edited while the chat runs, is what the next line
 * is held to.
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionTurnPolicy } from '@relavium/core';
import {
  createClient,
  createSessionStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTO_UNREADABLE_NOTICE, AUTO_WITHDRAWN_NOTICE } from '../chat/auto-risks-text.js';
import { buildChatSession } from '../chat/session-host.js';
import { STARTED_IN_ASK_NEVER } from '../chat/starting-mode.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import type { ChatStoreController } from '../render/tui/chat-store.js';
import { captureIo } from '../test-support.js';
import { chatCommand, type ChatCommandDeps, type ChatDriver } from './chat.js';

const inertTerminal = {
  writeControl: (): void => undefined,
  lifecycle: {
    onProcessExit: (): (() => void) => () => undefined,
    onTerminationSignal: (): (() => void) => () => undefined,
    onInterrupt: (): (() => void) => () => undefined,
    setRawMode: (): void => undefined,
    exit: (): void => undefined,
  },
  jobControlLifecycle: {
    supported: false,
    onSuspend: (): (() => void) => () => undefined,
    onContinue: (): (() => void) => () => undefined,
    suspendSelf: (): void => undefined,
  },
} as const;

let cwd: string;
let home: string;
let client: DbClient;
let sessions: SessionStore;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-auto-start-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-auto-start-home-')));
  // Never the operator's real home: the chat reads its config and its history from here.
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(':memory:');
  runMigrations(client.db);
  sessions = createSessionStore(client.db);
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

const configFile = (): string => join(home, '.relavium', 'config.toml');
/** The operator's global file as the test leaves it; `accepted` writes the key the acceptance is stored under. */
function writeGlobal(options: { readonly mode: string; readonly accepted: boolean }): void {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    configFile(),
    `[preferences]\n${options.accepted ? `auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\n` : ''}default_mode = "${options.mode}"\n`,
  );
}
const noticesOf = (chat: ChatStoreController): string[] =>
  chat
    .getSnapshot()
    .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));
const modeRecords = (): string[] =>
  (
    client.sqlite
      .prepare(
        "SELECT record_from AS f, record_to AS t FROM session_messages WHERE record_kind = 'mode_change' ORDER BY sequence_number",
      )
      .all() as { f: string; t: string }[]
  ).map((row) => `${row.f}→${row.t}`);

/** The chat command's dependencies, with the turn policy the session holds now (the last one pushed) observable through `policy`. */
function chatDeps(drive: ChatDriver, turns: number) {
  const { io } = captureIo();
  let id = 0;
  let lastPush: () => SessionTurnPolicy | undefined = () => undefined;
  const deps: ChatCommandDeps = {
    ...inertTerminal,
    io: { ...io, stdoutIsTty: true, stdinIsTty: true },
    global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
    providers: scriptedResolver(Array.from({ length: turns }, () => textTurn('ok'))),
    openSessionStore: () => ({ store: sessions, db: client.db, close: () => undefined }),
    // The real Undo store validates the session identity even on a read.
    uuid: () => `00000000-0000-4000-8000-${String(id++).padStart(12, '0')}`,
    drive,
    buildSession: async (options) => {
      const built = await buildChatSession(options);
      const observer = vi.spyOn(built.session, 'setTurnPolicy');
      lastPush = () => observer.mock.calls.at(-1)?.[0];
      return built;
    },
  };
  return { deps, policy: () => lastPush() };
}

describe('a configured `auto` start without the acceptance', () => {
  it('begins in `ask` (footer and policy) and says why once in the transcript, never again after a turn', async () => {
    writeGlobal({ mode: 'auto', accepted: false });
    let atStart: readonly string[] = [];
    let afterTurn: readonly string[] = [];
    let mode: string | undefined;
    let policyLabel: string | undefined;
    const { deps, policy } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      atStart = noticesOf(ctx.store);
      mode = ctx.store.getSnapshot().mode;
      policyLabel = policy()?.hostLabel;
      await ctx.processLine('hello');
      afterTurn = noticesOf(ctx.store);
      return { kind: 'exit' };
    }, 1);
    await chatCommand({ agent: undefined }, deps);
    expect(mode).toBe('ask');
    expect(policyLabel, 'the session was handed an `ask` policy, not only a label').toBe('ask');
    expect(atStart.filter((text) => text === STARTED_IN_ASK_NEVER)).toHaveLength(1);
    expect(afterTurn.filter((text) => text === STARTED_IN_ASK_NEVER)).toHaveLength(1);
    expect(modeRecords(), 'a start is not a change of mode').toEqual([]);
  });

  it('says nothing, and starts in `auto`, when the acceptance is in the file', async () => {
    writeGlobal({ mode: 'auto', accepted: true });
    let seen: readonly string[] = [];
    let mode: string | undefined;
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      seen = noticesOf(ctx.store);
      mode = ctx.store.getSnapshot().mode;
      return { kind: 'exit' };
    }, 0);
    await chatCommand({ agent: undefined }, deps);
    expect(mode).toBe('auto');
    expect(seen).not.toContain(STARTED_IN_ASK_NEVER);
  });

  it('says nothing for a start that was never `auto`, accepted or not', async () => {
    writeGlobal({ mode: 'plan', accepted: false });
    let seen: readonly string[] = [];
    let mode: string | undefined;
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      seen = noticesOf(ctx.store);
      mode = ctx.store.getSnapshot().mode;
      return { kind: 'exit' };
    }, 0);
    await chatCommand({ agent: undefined }, deps);
    expect(mode).toBe('plan');
    expect(seen).not.toContain(STARTED_IN_ASK_NEVER);
  });
});

describe('a chat in `auto` whose operator file changes while it runs', () => {
  it('moves to `ask` at the next line when the key is removed from the file, and says the risks were withdrawn', async () => {
    writeGlobal({ mode: 'ask', accepted: true });
    let seen: readonly string[] = [];
    let mode: string | undefined;
    let policyLabel: string | undefined;
    const { deps, policy } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      ctx.onModeChange?.('auto');
      expect(ctx.store.getSnapshot().mode).toBe('auto');
      writeGlobal({ mode: 'ask', accepted: false }); // another process withdrew the acceptance
      await ctx.processLine('hello');
      seen = noticesOf(ctx.store);
      mode = ctx.store.getSnapshot().mode;
      policyLabel = policy()?.hostLabel;
      return { kind: 'exit' };
    }, 1);
    await chatCommand({ agent: undefined }, deps);
    expect(mode).toBe('ask');
    expect(policyLabel).toBe('ask');
    expect(seen.filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(1);
    expect(seen).not.toContain(AUTO_UNREADABLE_NOTICE);
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
  });

  it('moves to `ask` and says the file could not be read when it no longer parses', async () => {
    writeGlobal({ mode: 'ask', accepted: true });
    let seen: readonly string[] = [];
    let mode: string | undefined;
    const { deps, policy } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      ctx.onModeChange?.('auto');
      expect(ctx.store.getSnapshot().mode).toBe('auto');
      writeFileSync(configFile(), '[preferences\nauto_risks_accepted = = 1\n'); // not TOML
      await ctx.processLine('hello');
      seen = noticesOf(ctx.store);
      mode = ctx.store.getSnapshot().mode;
      return { kind: 'exit' };
    }, 1);
    await chatCommand({ agent: undefined }, deps);
    expect(mode).toBe('ask');
    expect(policy()?.hostLabel).toBe('ask');
    expect(modeRecords()).toEqual(['ask→auto', 'auto→ask']);
    expect(seen.some((text) => text.includes('Cannot verify the token budget'))).toBe(true);
    expect(seen.filter((text) => text === AUTO_UNREADABLE_NOTICE)).toHaveLength(1);
    expect(seen).not.toContain(AUTO_WITHDRAWN_NOTICE);
  });
});

it.each([
  { accepted: true, preflight: false },
  { accepted: false, preflight: false },
  { accepted: true, preflight: true },
  { accepted: false, preflight: true },
])(
  'keeps the budget pause and independently samples Auto acceptance (accepted=$accepted, preflight=$preflight)',
  async ({ accepted, preflight }) => {
    writeGlobal({ mode: 'ask', accepted: true });
    const paused = vi.fn();
    const { deps, policy } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      ctx.onModeChange?.('auto');
      await ctx.processLine('first');
      expect(ctx.store.getSnapshot().mode).toBe('auto');
      writeFileSync(
        configFile(),
        '[preferences]\nchat_max_total_tokens = 15\n' +
          (accepted ? 'auto_risks_accepted = ' + String(AUTO_RISKS_VERSION) + '\n' : ''),
      );
      const reached = { kind: 'reached', used: 15, cap: 15 };
      if (preflight) {
        // The composer returns before processLine. Rechecking from the
        // budget popup should not duplicate the withdrawal record.
        expect(ctx.reports?.cost?.checkBudget?.()).toMatchObject(reached);
        expect(ctx.store.getSnapshot().mode).toBe(accepted ? 'auto' : 'ask');
        expect(ctx.reports?.cost?.checkBudget?.()).toMatchObject(reached);
      } else {
        await ctx.processLine('held', undefined, undefined, undefined, paused);
        expect(paused).toHaveBeenCalledWith(expect.objectContaining(reached));
      }
      expect(ctx.store.getSnapshot().mode).toBe(accepted ? 'auto' : 'ask');
      expect(noticesOf(ctx.store).filter((text) => text === AUTO_WITHDRAWN_NOTICE)).toHaveLength(
        accepted ? 0 : 1,
      );
      return { kind: 'exit' };
    }, 1);
    await chatCommand({ agent: undefined }, deps);
    expect(policy()?.hostLabel).toBe(accepted ? 'auto' : 'ask');
    expect(modeRecords()).toEqual(accepted ? ['ask→auto'] : ['ask→auto', 'auto→ask']);
  },
);

recordingCase(
  'reports the Auto reread and blocked admission, without counting the cost probe',
  async () => {
    writeGlobal({ mode: 'ask', accepted: true });
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      ctx.onModeChange?.('auto');
      writeFileSync(configFile(), 'PRIVATE_FILE = [');
      await ctx.processLine('/cost');
      await ctx.processLine('hello');
      expect(ctx.store.getSnapshot().mode).toBe('ask');
      expect(noticesOf(ctx.store)).toContain(AUTO_UNREADABLE_NOTICE);
      return { kind: 'exit' };
    }, 1);
    await verifyRecording(['budget_unverified', 'auto_consent_unreadable'], async () => {
      await chatCommand({ agent: undefined }, deps);
    });
  },
);

recordingCase(
  'records two distinct handled commands and a failed submission, excluding /cost',
  async () => {
    writeGlobal({ mode: 'ask', accepted: false });
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      writeFileSync(configFile(), 'PRIVATE_BROKEN = [');
      for (const line of ['/workflows', '/export', '/cost', 'hello']) await ctx.processLine(line);
      const notices = noticesOf(ctx.store).join(' ');
      expect(notices).toContain('could not list workflows');
      expect(notices).toContain('export failed');
      expect(notices).toContain('Cannot verify the token budget');
      return { kind: 'exit' };
    }, 0);
    await verifyRecording(
      ['configuration_invalid', 'configuration_invalid', 'budget_unverified'],
      async () => {
        await chatCommand({ agent: undefined }, deps);
      },
    );
  },
);
recordingCase('records a catalog above the cap once and keeps no project quiet', async () => {
  const { deps } = chatDeps(async (ctx) => {
    ctx.startSession();
    await ctx.onActivated?.(() => !ctx.shouldStop());
    await ctx.processLine('/workflows');
    expect(noticesOf(ctx.store).join(' ')).toContain('No .relavium/ project');
    const folder = join(cwd, '.relavium', 'workflows');
    mkdirSync(folder, { recursive: true });
    for (let i = 0; i <= MAX_CATALOG_FILES; i++)
      writeFileSync(join(folder, 'w' + String(i) + '.relavium.yaml'), '');
    await ctx.processLine('/workflows');
    expect(noticesOf(ctx.store).join(' ')).toContain('too many workflow files');
    return { kind: 'exit' };
  }, 0);
  await verifyRecording(['invocation_refused'], async () => {
    await chatCommand({ agent: undefined }, deps);
  });
});
recordingCase('a budget recheck and the cost panel do not repeat a composer pause', async () => {
  writeGlobal({ mode: 'ask', accepted: false });
  const { deps } = chatDeps(async (ctx) => {
    ctx.startSession();
    await ctx.onActivated?.(() => !ctx.shouldStop());
    await ctx.processLine('first');
    writeFileSync(configFile(), '[preferences]\nchat_max_total_tokens=15\n');
    expect(ctx.reports?.cost?.checkBudget?.('submit').kind).toBe('reached');
    expect(ctx.reports?.cost?.checkBudget?.().kind).toBe('reached');
    await ctx.processLine('/cost');
    return { kind: 'exit' };
  }, 1);
  await verifyRecording(['budget_exhausted'], async () => {
    await chatCommand({ agent: undefined }, deps);
  });
});

recordingCase(
  'records live report failures at the popup, with separate usage and budget reads',
  async () => {
    const { reportRig, settleWork } = await import('../popups/report.test-support.js');
    const { CliError } = await import('../process/errors.js');
    writeGlobal({ mode: 'ask', accepted: false });
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      const reports = ctx.reports;
      if (!reports) throw Error('reports missing');
      const open = async (kind: 'cost' | 'workflows' | 'export') => {
        const r = reportRig();
        expect(r.open(reports, { kind }).opened).toBe(true);
        r.show();
        await settleWork();
        return r.words();
      };
      const fail = () => {
        throw new CliError('storage_unavailable', 'PRIVATE_HISTORY');
      };
      writeFileSync(configFile(), '[preferences]\nchat_max_total_tokens = 15\n');
      const read = vi.spyOn(sessions, 'loadSessionCostBreakdown').mockImplementation(fail);
      expect(await open('cost')).toContain('Could not read the session cost');
      expect(reports.cost?.checkBudget?.('submit').kind).toBe('hold');
      read.mockRestore();
      writeFileSync(configFile(), 'PRIVATE_BROKEN = [');
      expect(await open('export')).toContain('Not exported');
      expect(await open('workflows')).toContain('TOML');
      return { kind: 'exit' };
    }, 0);
    await verifyRecording(
      [
        'storage_failed',
        'budget_usage_unverified',
        'configuration_invalid',
        'configuration_invalid',
      ],
      async () => {
        await chatCommand({ agent: undefined }, deps);
      },
    );
  },
);

recordingCase(
  'reports failed skill activation and withdrawal, preserving the actual selection',
  async () => {
    const { deps } = chatDeps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      const skills = ctx.reports?.skills;
      const skill = (await skills?.read())?.builtins[0];
      if (!skills?.use || !skills.stop || !skills.isActive || !skill)
        throw Error('missing fixture');
      try {
        client.sqlite.pragma('query_only=ON');
        expect(skills.use(skill).used).toBe(false);
        client.sqlite.pragma('query_only=OFF');
        expect(skills.use(skill).used).toBe(true);
        client.sqlite.pragma('query_only=ON');
        expect(skills.stop(skill)).toContain('could not be saved');
        expect(skills.isActive(skill)).toBe(true);
      } finally {
        client.sqlite.pragma('query_only=OFF');
      }
      expect(skills.stop(skill)).toContain('Stopped');
      return { kind: 'exit' };
    }, 0);
    await verifyRecording(['persistence_failed', 'persistence_failed'], async () => {
      await chatCommand({ agent: undefined }, deps);
    });
  },
);
