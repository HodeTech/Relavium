import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import type { LlmRequest } from '@relavium/llm';
import type { Key } from 'ink';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn } from '../chat/test-support.js';
import type { QueuedTurnAdmission } from '../render/tui/queue-host.js';
import { captureIo } from '../test-support.js';
import { chatCommand, type ChatDriveContext } from './chat.js';
import { previewRows } from '../authoring/flow.js';

const REQUEST = 'PR açıklamasını inceleyen bir workflow oluştur.';
const NONE: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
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
let elapsed: number;
const realNow = performance.now.bind(performance);
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  elapsed = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => realNow() + elapsed);
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-direct-authoring-cwd-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-direct-authoring-home-')));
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

/** Real command and shared line handler, with the terminal's native frame acknowledgement supplied by the test driver. */
async function chat(
  body: (ctx: ChatDriveContext, requests: readonly LlmRequest[]) => Promise<void>,
  interactive = true,
  json = false,
): Promise<void> {
  const requests: LlmRequest[] = [];
  const { io } = captureIo();
  let id = 0;
  await chatCommand(
    { agent: undefined },
    {
      ...inertTerminal,
      io: { ...io, stdoutIsTty: interactive, stdinIsTty: interactive },
      global: { cwd, json, color: false, configPath: undefined, verbosity: 'normal' },
      providers: scriptedResolver([textTurn('ordinary reply')], 'anthropic', (request) =>
        requests.push(request),
      ),
      openSessionStore: () => ({
        store: createSessionStore(client.db),
        db: client.db,
        close: () => undefined,
      }),
      uuid: () => `direct-authoring-${String(id++)}`,
      drive: async (ctx) => {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        await body(ctx, requests);
        return { kind: 'exit' };
      },
    },
  );
}

it.each(['cancel', 'chat'] as const)(
  'shows the literal creation request before any provider call; choosing %s settles the originating line',
  async (choice) => {
    await chat(async (ctx, requests) => {
      const prompt = ctx.modePrompt;
      if (prompt === undefined) throw new Error('expected native prompt');
      prompt.ui.bindVisibility(() => true);
      prompt.ready(async (publish) => {
        await publish?.();
      });
      // Home's landing submission passes a trimmed line and the original editor source.
      const original = choice === 'cancel' ? `  ${REQUEST}  ` : REQUEST;
      const work = ctx.processLine(REQUEST, REQUEST, { text: original });
      await vi.waitFor(() => {
        expect(prompt.ui.getSnapshot().message).toContain('Create a workflow from your message?');
      });
      const snapshot = prompt.ui.getSnapshot();
      expect(snapshot.details.slice(0, -1)).toEqual(previewRows(original));
      expect(requests).toHaveLength(0);
      expect(ctx.reports?.author?.current()).toBeUndefined();
      prompt.ui.shown(snapshot);
      elapsed += 6000;
      if (choice === 'cancel') {
        prompt.ui.input('', { ...NONE, escape: true });
      } else {
        const target = snapshot.options.findIndex((option) => option.value === 'chat');
        expect(target).toBeGreaterThanOrEqual(0);
        for (
          let step = 0;
          step < snapshot.options.length && prompt.ui.getSnapshot().selected !== target;
          step += 1
        ) {
          const selected = prompt.ui.getSnapshot().selected;
          prompt.ui.input('', {
            ...NONE,
            downArrow: selected < target,
            upArrow: selected > target,
          });
          prompt.ui.shown(prompt.ui.getSnapshot());
        }
        expect(prompt.ui.getSnapshot().selected).toBe(target);
        elapsed += 6000;
        prompt.ui.input('', { ...NONE, return: true });
      }
      await work;
      expect(prompt.ui.getSnapshot().active).toBe(false);
      expect(ctx.reports?.author?.current()).toBeUndefined();
      expect(requests).toHaveLength(choice === 'chat' ? 1 : 0);
      if (choice === 'chat') expect(JSON.stringify(requests[0]?.messages)).toContain(REQUEST);
    });
  },
);

function queued(): QueuedTurnAdmission {
  return {
    signal: new AbortController().signal,
    noteSources: [],
    typedSources: [{ text: REQUEST, fileMarkers: [] }],
    begin: () => true,
    commit: () => true,
    refuse: () => undefined,
  };
}

it.each(['expanded', 'attachment-marker', 'queue', 'plain', 'json'] as const)(
  'does not route %s input into the authoring flow',
  async (source) => {
    await chat(
      async (ctx, requests) => {
        const line = source === 'expanded' ? `${REQUEST}\nAttached report data` : REQUEST;
        await ctx.processLine(
          line,
          source === 'expanded' ? REQUEST : undefined,
          source === 'attachment-marker'
            ? { text: REQUEST, fileMarkers: ['@report.md'] }
            : { text: REQUEST },
          source === 'queue' ? queued() : undefined,
        );
        expect(ctx.modePrompt?.ui.getSnapshot().active ?? false).toBe(false);
        expect(requests).toHaveLength(1);
        expect(JSON.stringify(requests[0]?.messages)).toContain(REQUEST);
      },
      source !== 'plain',
      source === 'json',
    );
  },
);
