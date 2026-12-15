/**
 * The words the reviewer may read are fed by the turn, on every path a message takes to the model ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 4): a typed message with a source keeps its words; a message without one (a refusal of the Notes) and a skill's expansion
 * keep none and end the words before them; a queued group is fed in order, an ineligible message ending the words before it. The test runs the
 * production path end to end (`chatCommand` → `createChatLineHandler`, the real mode control, store and a real skill file). POSIX paths.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn } from '../chat/test-support.js';
import type { QueuedTurnAdmission } from '../render/tui/queue-host.js';
import { captureIo } from '../test-support.js';
import { chatCommand, type ChatCommandDeps, type ChatDriver } from './chat.js';

const posix = process.platform !== 'win32';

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
const saved = new Map<string, string | undefined>();
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-reviewer-feed-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-reviewer-feed-home-')));
  // Never the operator's real home: the chat reads its config and its history from here.
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  mkdirSync(join(cwd, '.git'));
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

function writeGlobal(reviewer: 'on' | 'off'): void {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n[reviewer]\nmode = "${reviewer}"\n`,
  );
}

function deps(drive: ChatDriver, turns: number): ChatCommandDeps {
  const { io } = captureIo();
  const store = createSessionStore(client.db);
  let id = 0;
  return {
    ...inertTerminal,
    io: { ...io, stdoutIsTty: true, stdinIsTty: true },
    global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
    providers: {
      ...scriptedResolver(Array.from({ length: turns }, () => textTurn('ok'))),
      endpointKind: () => 'official',
      captureConnection: () => () => true,
    },
    openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
    uuid: () => `reviewer-feed-${String(id++)}`,
    drive,
  };
}

/** The words the reviewer would be shown after each step of `steps`, in a chat with the reviewer as configured. */
async function windowsAfter(
  reviewer: 'on' | 'off',
  steps: readonly ((ctx: Parameters<ChatDriver>[0]) => Promise<void>)[],
  options: { readonly trustInstructions?: boolean } = {},
): Promise<string[][]> {
  writeGlobal(reviewer);
  const seen: string[][] = [];
  await chatCommand(
    { agent: undefined, ...options },
    deps(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      for (const step of steps) {
        await step(ctx);
        seen.push([...ctx.store.reviewerState.window()]);
      }
      return { kind: 'exit' };
    }, steps.length),
  );
  return seen;
}

const queued = (typedSources: QueuedTurnAdmission['typedSources']): QueuedTurnAdmission => ({
  signal: new AbortController().signal,
  noteSources: [],
  typedSources,
  begin: () => true,
  commit: () => true,
  refuse: () => undefined,
});

describe.skipIf(!posix)(
  'the reviewer reads what the person typed, from every path to the model',
  () => {
    it('keeps a typed message’s words, and a message with no source ends them', async () => {
      const seen = await windowsAfter('on', [
        (ctx) => ctx.processLine('push my branch', undefined, { text: 'push my branch' }),
        (ctx) => ctx.processLine('and the tags', undefined, { text: 'and the tags' }),
        // A message with no source (the Notes refused it, or it is a paste the person did not type): nothing of it is shown, and it ends the words before it.
        (ctx) => ctx.processLine('see the attached log'),
        (ctx) => ctx.processLine('now rebase', undefined, { text: 'now rebase' }),
      ]);
      expect(seen).toEqual([
        ['push my branch'],
        ['push my branch', 'and the tags'],
        [],
        ['now rebase'],
      ]);
    });

    it('a queued group is fed in order, and an ineligible message ends the words before it', async () => {
      const seen = await windowsAfter('on', [
        (ctx) =>
          ctx.processLine(
            'first\n\npasted\n\nthird',
            undefined,
            undefined,
            queued([
              { text: 'first', fileMarkers: [] },
              undefined,
              { text: 'third', fileMarkers: [] },
            ]),
          ),
        (ctx) =>
          ctx.processLine(
            'fourth',
            undefined,
            undefined,
            queued([{ text: 'fourth', fileMarkers: [] }]),
          ),
      ]);
      expect(seen).toEqual([['third'], ['third', 'fourth']]);
    });

    it('a skill’s expansion is not the person’s words, even with arguments they typed', async () => {
      const folder = join(cwd, '.agents', 'skills', 'release');
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, 'SKILL.md'),
        '---\nname: release\ndescription: Review before release.\n---\nPrivate release guidance.\n',
      );
      const seen = await windowsAfter(
        'on',
        [
          (ctx) => ctx.processLine('push my branch', undefined, { text: 'push my branch' }),
          (ctx) => ctx.processLine('/skills release  Review the staging checklist.'),
          (ctx) => ctx.processLine('now rebase', undefined, { text: 'now rebase' }),
        ],
        { trustInstructions: true },
      );
      expect(seen).toEqual([['push my branch'], [], ['now rebase']]);
    });

    it('control: with the reviewer off the chat keeps no words at all', async () => {
      const seen = await windowsAfter('off', [
        (ctx) => ctx.processLine('push my branch', undefined, { text: 'push my branch' }),
      ]);
      expect(seen).toEqual([[]]);
    });
  },
);

describe.skipIf(!posix)(
  'what the reviewer remembers of a conversation, across a rebuilt session',
  () => {
    /** The words the reviewer holds in the second session of a chat whose first session typed one message and then ended as `ending`. */
    async function windowAfter(ending: 'reseat' | 'clear'): Promise<{
      readonly second: string[];
      readonly sameStore: boolean;
    }> {
      writeGlobal('on');
      let first: unknown;
      let second: string[] = [];
      let sameStore = true;
      let drives = 0;
      await chatCommand(
        { agent: undefined },
        deps(async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          if (drives++ > 0) {
            sameStore = ctx.store === first;
            second = [...ctx.store.reviewerState.window()];
            return { kind: 'exit' };
          }
          first = ctx.store;
          await ctx.processLine('push my branch', undefined, { text: 'push my branch' });
          if (ending === 'clear') {
            await ctx.processLine('/clear');
            return { kind: 'clear' };
          }
          const target = { modelId: 'claude-opus-4-8', provider: 'anthropic' as const };
          ctx.onReseat?.(target);
          return { kind: 'reseat', target };
        }, 1),
      );
      return { second, sameStore };
    }

    it('a /models reseat starts a fresh reviewer window even when the provider stays the same', async () => {
      const result = await windowAfter('reseat');
      expect(result.sameStore, 'the second session has its own store').toBe(false);
      expect(result.second).toEqual([]);
    });

    it('control: a /clear is a new chat, and the new session holds none of them', async () => {
      const result = await windowAfter('clear');
      expect(result.sameStore).toBe(false);
      expect(result.second).toEqual([]);
    });
  },
);
