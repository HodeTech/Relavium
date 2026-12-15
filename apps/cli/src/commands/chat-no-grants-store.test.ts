/**
 * Nothing is remembered across chats ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md),
 * OD-U9-38): the stand-alone chat opens no grants store, so a grants file or a write-marks file an earlier release left in the
 * operator's home is never read for a decision in `auto`, is never written when a file is written, and cannot end a turn when it is unreadable. (`auto` asks
 * about no command that is not a hard stop, so a grant could not change a decision there either: what is left to prove is that the chat never touches the files.)
 *
 * The files below are bait: whatever they hold, the chat must not read them to decide a command or write them when a file changes. The
 * grants file holds a VALID, MAC-signed grant for the very command the chat then runs (the digest key sits in a fake keychain, as an
 * older version would have left it), so a chat that read it would call the command remembered, or fail on the key. The test runs the production path
 * end to end (`chatCommand` → `createChatLineHandler`, the real mode control and tool host).
 */
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn, toolUseTurn } from '../chat/test-support.js';
import {
  COMMAND_GRANTS_KEY_ACCOUNT,
  createCommandGrantStore,
} from '../permissions/command-grants.js';
import { grantLine } from '../permissions/command-grants.test-support.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { captureIo } from '../test-support.js';
import { chatCommand, type ChatCommandDeps, type ChatDriver } from './chat.js';

// The OS keychain is never the real one: it holds the digest key an older version stored (the one account the grants file is signed
// under), so the planted grant verifies, and nothing else.
const GRANTS_KEY = Buffer.alloc(32, 5);
const keychain = vi.hoisted(() => {
  const entries = new Map<string, string>();
  const reads: string[] = [];
  const store: KeychainStore = {
    get: (account) => {
      reads.push(account);
      return entries.get(account) ?? null;
    },
    set: (account, secret) => void entries.set(account, secret),
    delete: (account) => entries.delete(account),
  };
  return { entries, reads, store };
});
vi.mock('../secrets/os-keychain.js', () => ({ createOsKeychainStore: () => keychain.store }));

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

const GRANTS = 'command-grants.ndjson';
const MARKS = 'command-write-marks.json';
const BAIT_MARKS = '{"bait":"a marks file the chat must never write"}\n';
/** The exact argv the model runs in every session below: the one the planted grant covers. */
const COMMAND_ARGV = [process.execPath, '--version'] as const;

let cwd: string;
let home: string;
let client: DbClient;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-no-grants-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-no-grants-home-')));
  // Never the operator's real home: the chat reads its config from here.
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(':memory:');
  runMigrations(client.db);
  keychain.entries.set(COMMAND_GRANTS_KEY_ACCOUNT, GRANTS_KEY.toString('base64'));
});
afterEach(() => {
  keychain.entries.clear();
  keychain.reads.length = 0;
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const operatorDir = (): string => join(home, '.relavium');

/** The grants file as an older release left it: one valid grant, signed under {@link GRANTS_KEY}, for {@link COMMAND_ARGV} in the work root. */
const plantedGrants = (): string =>
  `${grantLine(GRANTS_KEY, realpathSync.native(cwd), COMMAND_ARGV, 'planted-grant', { program: 'node' })}\n`;

/** The operator has accepted auto's risks and starts in `startIn`; the old release's files are planted as `kind`. */
function plantOperatorHome(kind: 'files' | 'directories', startIn: 'auto' | 'ask' = 'auto'): void {
  mkdirSync(operatorDir(), { recursive: true });
  writeFileSync(
    join(operatorDir(), 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "${startIn}"\n`,
  );
  if (kind === 'files') {
    writeFileSync(join(operatorDir(), GRANTS), plantedGrants());
    writeFileSync(join(operatorDir(), MARKS), BAIT_MARKS);
  } else {
    // Unreadable as files: a store that opened them would fail here, and the old one ended the turn's decision with a notice.
    mkdirSync(join(operatorDir(), GRANTS));
    mkdirSync(join(operatorDir(), MARKS));
  }
}

function use(id: string, name: string, args: object) {
  const chunks = toolUseTurn(id, name);
  chunks.splice(1, 0, { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) });
  return chunks;
}

function deps(drive: ChatDriver, turns = 'write-and-run'): ChatCommandDeps {
  const { io } = captureIo();
  const store = createSessionStore(client.db);
  let id = 0;
  return {
    ...inertTerminal,
    io: { ...io, stdoutIsTty: true, stdinIsTty: true },
    global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
    providers: scriptedResolver(
      turns === 'run-only'
        ? [
            use('run', 'run_command', { command: COMMAND_ARGV[0], args: COMMAND_ARGV.slice(1) }),
            textTurn('Done.'),
          ]
        : [
            // The model writes a file and then runs a command (`auto` runs both unasked, ADR-0174), then finishes.
            use('write', 'write_file', { path: 'notes.txt', content: 'hello' }),
            use('run', 'run_command', { command: COMMAND_ARGV[0], args: COMMAND_ARGV.slice(1) }),
            textTurn('Done.'),
          ],
    ),
    openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
    uuid: () => `no-grants-${String(id++)}`,
    drive,
  };
}

interface Observed {
  mode: string | undefined;
  /** The card the turn was waiting on when it ended, if any: in `auto` the file write and the command raise none. */
  card: unknown;
  /** The outcome of the command's own row: it ran. */
  commandOutcome: string | undefined;
  readonly notices: string[];
  /** What the assistant said once the turn was over: the turn ran to its end. */
  final: string | undefined;
}

/** One chat that writes a file and runs a command in `auto`: nothing is asked, so a card that appeared would hang the turn and fail the test. */
async function runSession(): Promise<Observed> {
  const observed: Observed = {
    mode: undefined,
    card: undefined,
    commandOutcome: undefined,
    notices: [],
    final: undefined,
  };
  await chatCommand(
    { agent: undefined },
    deps(async (ctx) => {
      const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
      try {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        observed.mode = ctx.store.getSnapshot().mode;
        await ctx.processLine('Write a note, then check the node version');
        observed.card = ctx.store.getSnapshot().approval;
        observed.commandOutcome = [...ctx.store.getSnapshot().toolDisplays.values()].find(
          (display) => display.toolId === 'run_command',
        )?.outcome;
        const transcript = ctx.store.getSnapshot().state.transcript;
        observed.notices.push(
          ...transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : [])),
        );
        observed.final = transcript.findLast((entry) => entry.role === 'assistant')?.text;
        return { kind: 'exit' };
      } finally {
        off();
      }
    }),
  );
  return observed;
}

/** One chat in `ask` where the model runs the planted command: the standing of the card it raises, which the chat then rejects. */
async function askedStanding(): Promise<{
  standing: unknown;
  argv: unknown;
  final: string | undefined;
}> {
  const seen: { standing: unknown; argv: unknown; final: string | undefined } = {
    standing: undefined,
    argv: undefined,
    final: undefined,
  };
  await chatCommand(
    { agent: undefined },
    deps(async (ctx) => {
      const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
      try {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        const turn = ctx.processLine('Check the node version');
        await vi.waitFor(() => expect(ctx.store.getSnapshot().approval).toBeDefined(), {
          timeout: 10_000,
        });
        const card = ctx.store.getSnapshot().approval;
        seen.standing = card?.facts?.standing;
        seen.argv = card?.request.argv;
        ctx.store.answerApproval({ outcome: 'reject' });
        await turn;
        seen.final = ctx.store
          .getSnapshot()
          .state.transcript.findLast((entry) => entry.role === 'assistant')?.text;
        return { kind: 'exit' };
      } finally {
        off();
      }
    }, 'run-only'),
  );
  return seen;
}

describe('the chat leaves the operator’s earlier grants and write marks alone', () => {
  it('a valid grant for the very command on disk never pre-approves it where commands ask: in ask the card is raised, not pre-approved, and the files stay as they were', async () => {
    plantOperatorHome('files', 'ask');
    const planted = createCommandGrantStore({
      homeDir: home,
      projectRoot: cwd,
      keychain: keychain.store,
    }).list();
    expect(planted, 'the planted grant verifies under the planted key').toMatchObject({
      ok: true,
      grants: [{ program: 'node', args: 1 }],
    });

    const seen = await askedStanding();

    expect(seen.argv, 'the card was raised for the planted command').toEqual([...COMMAND_ARGV]);
    expect(seen.standing, 'the grant of an earlier release did not pre-approve it').toBe(
      'not-pre-approved',
    );
    expect(readFileSync(join(operatorDir(), GRANTS), 'utf8')).toBe(plantedGrants());
    expect(readFileSync(join(operatorDir(), MARKS), 'utf8')).toBe(BAIT_MARKS);
  });

  it('a valid grant for the very command on disk is never read in auto: the command runs without a card, as any other, and nothing is written when a file is', async () => {
    plantOperatorHome('files');
    // The bait is no bait unless it is a live grant: the housekeeping store, which an older version's file is still read by, lists it.
    const planted = createCommandGrantStore({
      homeDir: home,
      projectRoot: cwd,
      keychain: keychain.store,
    }).list();
    expect(planted, 'the planted grant verifies under the planted key').toMatchObject({
      ok: true,
      grants: [{ program: 'node', args: 1 }],
    });
    keychain.reads.length = 0;

    const observed = await runSession();

    expect(observed.mode).toBe('auto');
    expect(observed.card, 'no card was raised').toBeUndefined();
    expect(observed.commandOutcome, 'the command ran').toBe('success');
    expect(readFileSync(join(cwd, 'notes.txt'), 'utf8'), 'the file write did happen').toBe('hello');
    expect(
      readFileSync(join(operatorDir(), GRANTS), 'utf8'),
      'the grants file is left as it was',
    ).toBe(plantedGrants());
    expect(readFileSync(join(operatorDir(), MARKS), 'utf8'), 'a write records no mark').toBe(
      BAIT_MARKS,
    );
    expect(
      readdirSync(operatorDir())
        .filter((name) => name.startsWith('command-'))
        .sort(),
      'no sibling of the two files was made',
    ).toEqual([GRANTS, MARKS]);
    expect(keychain.reads, 'the digest key of the grants was never read').not.toContain(
      COMMAND_GRANTS_KEY_ACCOUNT,
    );
    expect(observed.final, 'the turn ran to its end').toBe('Done.');
    expect(observed.notices.join('\n')).not.toMatch(/remember|grants|could not be read/iu);
  });

  it('files the chat could not read cannot end the turn or say anything: the command runs and the turn completes', async () => {
    plantOperatorHome('directories');

    const observed = await runSession();

    expect(observed.card).toBeUndefined();
    expect(observed.commandOutcome, 'the command ran').toBe('success');
    expect(existsSync(join(cwd, 'notes.txt'))).toBe(true);
    expect(observed.final, 'the turn ran to its end').toBe('Done.');
    expect(observed.notices.join('\n')).not.toMatch(/remember|grants|could not be read/iu);
    expect(readdirSync(join(operatorDir(), GRANTS)), 'still the empty directory').toEqual([]);
    expect(readdirSync(join(operatorDir(), MARKS))).toEqual([]);
  });
});
