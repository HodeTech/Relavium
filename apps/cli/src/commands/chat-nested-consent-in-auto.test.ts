/**
 * In `auto` a nested instruction file that needs approval does not stall the turn (ADR-0174 §3.6): the turn runs to its end with one notice that
 * names the file, and the question is asked after it. Where commands ask, the same file is asked about in the turn. The test runs the production
 * path end to end (`chatCommand` → `createChatLineHandler`, the real mode control, tool host and instruction session).
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn, toolUseTurn } from '../chat/test-support.js';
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

const NOTICE =
  'Not loaded: components/account/AGENTS.md needs your approval. It will be offered after this turn.';

let cwd: string;
let home: string;
let client: DbClient;
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-nested-consent-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-nested-consent-home-')));
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  mkdirSync(join(cwd, '.git'));
  mkdirSync(join(cwd, 'components', 'account'), { recursive: true });
  writeFileSync(join(cwd, 'components', 'account', 'AGENTS.md'), 'Guidance of the account area.');
  writeFileSync(join(cwd, 'components', 'account', 'index.ts'), 'export const account = 1;\n');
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

function startIn(mode: 'auto' | 'ask'): void {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = 1\ndefault_mode = "${mode}"\n`,
  );
}

function deps(drive: ChatDriver, via: 'tool' | 'attachment'): ChatCommandDeps {
  const { io } = captureIo();
  const store = createSessionStore(client.db);
  const chunks = toolUseTurn('read', 'read_file');
  chunks.splice(1, 0, {
    type: 'tool_call_delta',
    id: 'read',
    argsJsonDelta: JSON.stringify({ path: 'components/account/index.ts' }),
  });
  let id = 0;
  return {
    ...inertTerminal,
    io: { ...io, stdoutIsTty: true, stdinIsTty: true },
    global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
    providers: scriptedResolver(via === 'tool' ? [chunks, textTurn('Done.')] : [textTurn('Done.')]),
    openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
    uuid: () => `nested-consent-${String(id++)}`,
    drive,
  };
}

interface Observed {
  mode: string | undefined;
  /** Whether the instruction card was open when the turn's last answer had been given: the question comes after it. */
  askedAfterTheAnswer: boolean;
  /** Whether the card was open while the file was read, before the answer. */
  askedInTheTurn: boolean;
  notices: string[];
  final: string | undefined;
}

/** One chat in which the model reads a file under a folder with an `AGENTS.md` nobody has approved; the card is declined when it appears. */
async function runSession(
  via: 'tool' | 'attachment' = 'tool',
  ending: 'answer' | 'stop' = 'answer',
): Promise<Observed> {
  const observed: Observed = {
    mode: undefined,
    askedAfterTheAnswer: false,
    askedInTheTurn: false,
    notices: [],
    final: undefined,
  };
  await chatCommand(
    { agent: undefined },
    deps(async (ctx) => {
      const offEvents = ctx.handle.subscribe((event) => ctx.store.apply(event));
      // The card is a state of the store, not an event of the session: watch the store, and note a card open before the answer was given.
      const offStore = ctx.store.subscribe(() => {
        const snapshot = ctx.store.getSnapshot();
        if (
          snapshot.instructionConsent !== undefined &&
          snapshot.state.transcript.every((entry) => entry.text !== 'Done.')
        )
          observed.askedInTheTurn = true;
        if (snapshot.instructionConsent !== undefined && observed.askedInTheTurn)
          ctx.store.handleReviewInput('', { escape: true });
        // The person presses Esc as soon as the turn says it left a file out.
        if (
          ending === 'stop' &&
          snapshot.state.transcript.some((entry) => entry.text === NOTICE) &&
          !stopped
        ) {
          stopped = true;
          ctx.onAbort?.();
        }
      });
      let stopped = false;
      try {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        observed.mode = ctx.store.getSnapshot().mode;
        const turn =
          via === 'tool'
            ? ctx.processLine('Read the account component')
            : ctx.processLine('Read @components/account/index.ts', undefined, {
                text: 'Read @components/account/index.ts',
                fileTouches: [join(cwd, 'components', 'account', 'index.ts')],
              });
        if (ending === 'stop') {
          // A stopped turn is followed by no card: were one raised, the turn would wait for it, so the race below would end on the timer.
          const outcome = await Promise.race([
            turn.then(() => 'ended' as const),
            new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 3_000)),
          ]);
          expect(outcome, 'the stopped turn ended without a question').toBe('ended');
          expect(ctx.store.getSnapshot().instructionConsent).toBeUndefined();
          expect(stopped, 'the turn was stopped').toBe(true);
        } else {
          await vi.waitFor(
            () => {
              const snapshot = ctx.store.getSnapshot();
              const answered = snapshot.state.transcript.some((entry) => entry.text === 'Done.');
              if (snapshot.instructionConsent !== undefined) {
                observed.askedAfterTheAnswer = answered;
                ctx.store.handleReviewInput('', { escape: true });
              }
              expect(answered && snapshot.instructionConsent === undefined).toBe(true);
            },
            { timeout: 10_000 },
          );
          await turn;
        }
        const transcript = ctx.store.getSnapshot().state.transcript;
        observed.notices.push(
          ...transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : [])),
        );
        observed.final = transcript.findLast((entry) => entry.role === 'assistant')?.text;
        return { kind: 'exit' };
      } finally {
        offStore();
        offEvents();
      }
    }, via),
  );
  return observed;
}

describe('a nested instruction file that needs approval, read in a turn', () => {
  it('in auto is named in one notice, never asked about in the turn, and asked about after the answer', async () => {
    startIn('auto');
    const observed = await runSession();
    expect(observed.mode).toBe('auto');
    expect(observed.askedInTheTurn, 'the turn did not wait for the person').toBe(false);
    expect(observed.askedAfterTheAnswer, 'the question came once the turn had ended').toBe(true);
    expect(observed.notices.filter((text) => text === NOTICE)).toHaveLength(1);
    expect(observed.final).toBe('Done.');
  });

  it('in auto, one the person attached with @ is named, not waited for, and asked about after the answer', async () => {
    startIn('auto');
    const observed = await runSession('attachment');
    expect(observed.mode).toBe('auto');
    expect(observed.askedInTheTurn).toBe(false);
    expect(observed.askedAfterTheAnswer).toBe(true);
    expect(observed.notices.filter((text) => text === NOTICE)).toHaveLength(1);
  });

  it('in auto, a turn the person stops is not followed by the question', async () => {
    startIn('auto');
    const observed = await runSession('tool', 'stop');
    expect(observed.notices.filter((text) => text === NOTICE)).toHaveLength(1);
    expect(observed.askedInTheTurn).toBe(false);
    expect(observed.askedAfterTheAnswer).toBe(false);
  });

  it('where commands ask, the question is asked in the turn and the notice is not shown', async () => {
    startIn('ask');
    const observed = await runSession();
    expect(observed.mode).toBe('ask');
    expect(observed.askedInTheTurn, 'the turn waited for the person').toBe(true);
    expect(observed.notices).not.toContain(NOTICE);
  });
});
