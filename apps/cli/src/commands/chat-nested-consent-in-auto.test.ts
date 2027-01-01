/**
 * In `auto` a nested instruction file that needs approval does not stall the turn (ADR-0174 §3.6): the turn runs to its end with one notice that
 * names the file, and the question is asked after it. Where commands ask, the same file is asked about in the turn. The test runs the production
 * path end to end (`chatCommand` → `createChatLineHandler`, the real mode control, tool host and instruction session).
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { NESTED_NOT_OFFERED_NOTICE } from '../chat/instruction-session.js';
import { scriptedResolver, textTurn, toolUseTurn } from '../chat/test-support.js';
import { readNestedInstruction } from '../instructions/discover.js';
import { InstructionLedger } from '../instructions/ledger.js';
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
  mkdirSync(join(cwd, '.relavium'));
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

function startIn(mode: 'auto' | 'ask' | 'accept-edits', extra = ''): void {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "${mode}"\n${extra}`,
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
  beforeTurn?: () => void,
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
        beforeTurn?.();
        const turn =
          via === 'tool'
            ? ctx.processLine('Read the account component')
            : ctx.processLine('Read @components/account/index.ts', undefined, {
                text: 'Read @components/account/index.ts',
                fileTouches: [join(cwd, 'components', 'account', 'index.ts')],
              });
        if (ending === 'stop') {
          // A stopped turn is followed by no card: were one raised, the turn would wait for it, so the race below would end on the timer, a ceiling on a hang and not a measure of speed.
          const outcome = await Promise.race([
            turn.then(() => 'ended' as const),
            new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 15_000)),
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
  /** One auto chat in which the model reads one file under each folder in `folders` (each with an `AGENTS.md` nobody has approved), and the person approves them in the ledger while the turn runs. */
  async function runApprovedWhileTheTurnRuns(
    folders: readonly string[] = ['account'],
  ): Promise<string[]> {
    const read = (id: string, path: string) => {
      const chunks = toolUseTurn(id, 'read_file');
      chunks.splice(1, 0, { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path }) });
      return chunks;
    };
    for (const folder of folders) {
      mkdirSync(join(cwd, 'components', folder), { recursive: true });
      const agents = join(cwd, 'components', folder, 'AGENTS.md');
      if (!existsSync(agents)) writeFileSync(agents, `Guidance of the ${folder} area.`);
      writeFileSync(join(cwd, 'components', folder, 'index.ts'), `export const ${folder} = 1;\n`);
    }
    let notices: string[] = [];
    const requests: string[] = [];
    const { io } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    await chatCommand(
      { agent: undefined },
      {
        ...inertTerminal,
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        providers: scriptedResolver(
          [
            ...folders.map((folder) => read(`read-${folder}`, `components/${folder}/index.ts`)),
            textTurn('Done.'),
            textTurn('Next.'),
          ],
          'anthropic',
          (request) => requests.push(JSON.stringify(request)),
        ),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        uuid: () => `nested-consent-approved-${String(id++)}`,
        drive: async (ctx) => {
          const offEvents = ctx.handle.subscribe((event) => ctx.store.apply(event));
          let approved = false;
          // The person approves the files in the ledger (another window, `relavium instructions`) while the turn runs: the offer after
          // the turn then finds them approved and activates them without a card.
          const offStore = ctx.store.subscribe(() => {
            if (
              approved ||
              !ctx.store.getSnapshot().state.transcript.some((entry) => entry.text === NOTICE)
            )
              return;
            approved = true;
            for (const folder of folders) {
              const source = readNestedInstruction(
                resolveWorkRoot(cwd, home),
                home,
                `components/${folder}/AGENTS.md`,
                [],
              );
              if (source === undefined) throw new Error('The fixture has no nested source.');
              expect(new InstructionLedger(home).approve([source], 'sheet')).toBe('saved');
            }
          });
          try {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine('Read the components');
            // The ledger changed during a tool loop. The physical requests
            // retain their initial capture until this turn releases it.
            expect(requests).toHaveLength(folders.length + 1);
            for (const request of requests) expect(request).not.toContain('Guidance of the');
            await ctx.processLine('Continue');
            expect(requests).toHaveLength(folders.length + 2);
            const active = client.sqlite
              .prepare(
                "SELECT rel_path FROM session_active_context WHERE kind='nested_instruction' AND state='active'",
              )
              .pluck()
              .all();
            expect(active).toHaveLength(1);
            const [path] = active;
            expect(folders.map((name) => 'components/' + name + '/AGENTS.md')).toContain(path);
            for (const name of folders)
              expect(requests.at(-1)?.includes('Guidance of the ' + name + ' area.')).toBe(
                path === 'components/' + name + '/AGENTS.md',
              );
            notices = ctx.store
              .getSnapshot()
              .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));
            return { kind: 'exit' };
          } finally {
            offStore();
            offEvents();
          }
        },
      },
    );
    return notices;
  }

  it('in auto, a source approved by the time the turn ends is activated by the offer after it: announced, kept with the session, active from the next turn', async () => {
    startIn('auto');
    const notices = await runApprovedWhileTheTurnRuns();
    expect(notices).toContain(
      'instructions active: components/account/AGENTS.md · from the next turn · /context',
    );
    expect(
      client.sqlite.prepare('select kind, rel_path, state from session_active_context').all(),
    ).toEqual([
      { kind: 'nested_instruction', rel_path: 'components/account/AGENTS.md', state: 'active' },
    ]);
  });

  it('in auto, a source approved after the turn that does not fit the active context is said so, and is not kept', async () => {
    // Under the smallest limit only one of the two sources fits.
    startIn('auto', '\n[instructions]\nmax_tokens = 256\n');
    mkdirSync(join(cwd, 'components', 'billing'), { recursive: true });
    for (const folder of ['account', 'billing'])
      writeFileSync(
        join(cwd, 'components', folder, 'AGENTS.md'),
        `${`Guidance of the ${folder} area. `.repeat(300)}\n`,
      );
    const notices = await runApprovedWhileTheTurnRuns(['account', 'billing']);
    expect(notices.filter((text) => text.includes('did not fit'))).toEqual([
      '1 workspace context sources did not fit the activation limits.',
    ]);
  });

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

  it('uses the ask-mode consent card for a fresh attachment after auto acceptance is withdrawn', async () => {
    startIn('auto');
    const observed = await runSession('attachment', 'answer', () => {
      writeFileSync(
        join(home, '.relavium', 'config.toml'),
        '[preferences]\ndefault_mode = "auto"\n',
      );
    });
    expect(observed.mode).toBe('auto');
    expect(observed.askedInTheTurn).toBe(true);
    expect(observed.askedAfterTheAnswer).toBe(false);
    expect(observed.notices).not.toContain(NOTICE);
    expect(observed.final).toBe('Done.');
  });

  it('in auto, a turn the person stops is not followed by the question', async () => {
    startIn('auto');
    const observed = await runSession('tool', 'stop');
    expect(observed.notices.filter((text) => text === NOTICE)).toHaveLength(1);
    // The notice promised an offer: the stop takes the promise back, once.
    expect(observed.notices.filter((text) => text === NESTED_NOT_OFFERED_NOTICE)).toHaveLength(1);
    expect(observed.askedInTheTurn).toBe(false);
    expect(observed.askedAfterTheAnswer).toBe(false);
  });

  it.each(['ask', 'accept-edits'] as const)(
    'where commands ask (%s), the question is asked in the turn and the notice is not shown',
    async (mode) => {
      startIn(mode);
      const observed = await runSession();
      expect(observed.mode).toBe(mode);
      expect(observed.askedInTheTurn, 'the turn waited for the person').toBe(true);
      expect(observed.notices).not.toContain(NOTICE);
    },
  );
});

/** Two reads of files in the same folder, then a text turn: the model asks about nothing, and the folder's file is named once. */
describe('a nested instruction file read twice in one turn', () => {
  it('in auto is named once, and asked about once after the answer', async () => {
    startIn('auto');
    writeFileSync(join(cwd, 'components', 'account', 'other.ts'), 'export const other = 2;\n');
    const read = (id: string, path: string) => {
      const chunks = toolUseTurn(id, 'read_file');
      chunks.splice(1, 0, {
        type: 'tool_call_delta',
        id,
        argsJsonDelta: JSON.stringify({ path }),
      });
      return chunks;
    };
    const { io } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    let asked = 0;
    let notices: string[] = [];
    await chatCommand(
      { agent: undefined },
      {
        ...inertTerminal,
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        providers: scriptedResolver([
          read('one', 'components/account/index.ts'),
          read('two', 'components/account/other.ts'),
          textTurn('Done.'),
        ]),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        uuid: () => `nested-consent-twice-${String(id++)}`,
        drive: async (ctx) => {
          const offEvents = ctx.handle.subscribe((event) => ctx.store.apply(event));
          const offStore = ctx.store.subscribe(() => {
            if (ctx.store.getSnapshot().instructionConsent === undefined) return;
            asked += 1;
            ctx.store.handleReviewInput('', { escape: true });
          });
          try {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine('Read both account files');
            notices = ctx.store
              .getSnapshot()
              .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));
            return { kind: 'exit' };
          } finally {
            offStore();
            offEvents();
          }
        },
      },
    );
    expect(notices.filter((text) => text === NOTICE)).toHaveLength(1);
    expect(asked, 'one card, after the answer').toBe(1);
  });
});

describe('a turn that never sent', () => {
  it('in auto leaves no offer behind: the question is not asked at the end of a later turn', async () => {
    startIn('auto');
    const { io } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    let asked = 0;
    let named = 0;
    let retracted = 0;
    await chatCommand(
      { agent: undefined },
      {
        ...inertTerminal,
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        providers: scriptedResolver([textTurn('Done.')]),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        uuid: () => `nested-consent-withdrawn-${String(id++)}`,
        drive: async (ctx) => {
          const offEvents = ctx.handle.subscribe((event) => ctx.store.apply(event));
          const offStore = ctx.store.subscribe(() => {
            if (ctx.store.getSnapshot().instructionConsent === undefined) return;
            asked += 1;
            ctx.store.handleReviewInput('', { escape: true });
          });
          try {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            // A queued message whose turn was withdrawn after its file was read: the attachment named the folder's file, and the turn never began.
            const file = join(cwd, 'components', 'account', 'index.ts');
            await ctx.processLine(
              'Read @components/account/index.ts',
              undefined,
              { text: 'Read @components/account/index.ts', fileTouches: [file] },
              {
                signal: new AbortController().signal,
                noteSources: [],
                typedSources: [],
                begin: () => false,
                commit: () => true,
                refuse: () => undefined,
              },
            );
            // The next turn touches nothing: were the withdrawn one's offer kept, it would be asked about now.
            await ctx.processLine('Say hello');
            await vi.waitFor(
              () => {
                const snapshot = ctx.store.getSnapshot();
                expect(snapshot.state.transcript.some((entry) => entry.text === 'Done.')).toBe(
                  true,
                );
                expect(snapshot.instructionConsent).toBeUndefined();
              },
              { timeout: 10_000 },
            );
            const transcript = ctx.store.getSnapshot().state.transcript;
            named = transcript.filter((entry) => entry.text === NOTICE).length;
            retracted = transcript.filter(
              (entry) => entry.text === NESTED_NOT_OFFERED_NOTICE,
            ).length;
            return { kind: 'exit' };
          } finally {
            offStore();
            offEvents();
          }
        },
      },
    );
    expect(asked, 'the withdrawn turn left no question for the later one').toBe(0);
    // Its notice was held for the turn that never began, and never shown: there is no promise to take back.
    expect(named).toBe(0);
    expect(retracted).toBe(0);
  });

  it('in auto, a queued turn that began and was then withdrawn takes its promise of an offer back, and is not followed by the question', async () => {
    startIn('auto');
    const { io } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    let asked = 0;
    let texts: string[] = [];
    await chatCommand(
      { agent: undefined },
      {
        ...inertTerminal,
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
        providers: scriptedResolver([textTurn('Done.')]),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        uuid: () => `nested-consent-began-${String(id++)}`,
        drive: async (ctx) => {
          const offEvents = ctx.handle.subscribe((event) => ctx.store.apply(event));
          const withdrawn = new AbortController();
          const offStore = ctx.store.subscribe(() => {
            if (ctx.store.getSnapshot().instructionConsent !== undefined) {
              asked += 1;
              ctx.store.handleReviewInput('', { escape: true });
            }
            // The person withdraws the message once the turn has shown the notice that named the file.
            if (ctx.store.getSnapshot().state.transcript.some((entry) => entry.text === NOTICE))
              withdrawn.abort();
          });
          try {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            const file = join(cwd, 'components', 'account', 'index.ts');
            await ctx.processLine(
              'Read @components/account/index.ts',
              undefined,
              { text: 'Read @components/account/index.ts', fileTouches: [file] },
              {
                signal: withdrawn.signal,
                noteSources: [],
                typedSources: [],
                begin: () => true,
                commit: () => true,
                refuse: () => undefined,
              },
            );
            texts = ctx.store.getSnapshot().state.transcript.map((entry) => entry.text);
            return { kind: 'exit' };
          } finally {
            offStore();
            offEvents();
          }
        },
      },
    );
    expect(texts.filter((text) => text === NOTICE)).toHaveLength(1);
    expect(texts.filter((text) => text === NESTED_NOT_OFFERED_NOTICE)).toHaveLength(1);
    expect(asked, 'a withdrawn turn is not followed by the question').toBe(0);
  });
});
