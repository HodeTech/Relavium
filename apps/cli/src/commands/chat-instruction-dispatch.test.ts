import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import type { LlmRequest } from '@relavium/llm';
import { NOTE_DEFAULTS, RunOrSessionEventSchema } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { buildChatSession } from '../chat/session-host.js';
import {
  captureAnthropicTextTurns,
  scriptedProvider,
  scriptedResolver,
  textTurn,
} from '../chat/test-support.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { discoverInstructions } from '../instructions/discover.js';
import { InstructionLedger } from '../instructions/ledger.js';
import { ChatNotes } from '../notes/port.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { selectChatDriver } from './chat-driver.js';
import { projectInstructionCard } from '../render/tui/instruction-consent-card.js';
import { APPROVAL_SETTLE_MS } from '../render/tui/tool-review-model.js';
import { captureIo } from '../test-support.js';
import { chatCommand } from './chat.js';

const HELD = 'INSTRUCTION_FIXTURE_HELD for the local test.';
const LATER = 'INSTRUCTION_FIXTURE_LATER on disk.';
const section =
  /<relavium-context id="[a-f0-9]+" origin="instruction file"[^>]*>[\s\S]+?<\/relavium-context:[a-f0-9]+>/u;
const wireMessages = z.object({
  messages: z.array(
    z.object({
      role: z.string(),
      content: z.array(z.object({ text: z.string().optional() })),
    }),
  ),
});

function region(request: LlmRequest | undefined): string | undefined {
  return request?.messages
    .flatMap((message) =>
      message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
    )
    .join('\n')
    .match(section)?.[0];
}

recordingCase(
  'reports lost instruction approvals at startup without sending a model request',
  async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'instruction-notice-')));
    const home = join(root, 'home');
    const cwd = join(root, 'work');
    mkdirSync(cwd);
    mkdirSync(join(home, '.relavium'), { recursive: true, mode: 0o700 });
    writeFileSync(join(cwd, 'AGENTS.md'), HELD);
    writeFileSync(join(home, '.relavium', 'instruction-consent.ndjson'), '{PRIVATE_INCOMPLETE', {
      mode: 0o600,
    });
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const store = createSessionStore(client.db);
      const { io, err } = captureIo();
      await verifyRecording(['instruction_approvals_unreadable'], async () => {
        const code = await chatCommand(
          { agent: undefined },
          {
            global: {
              cwd,
              json: false,
              color: false,
              noAltScreen: false,
              configPath: undefined,
              verbosity: 'normal',
            },
            io: { ...io, stdin: Readable.from(['/exit\n']) },
            providers: scriptedResolver([]),
            openSessionStore: () => ({ db: client.db, store, close: () => undefined }),
            drive: selectChatDriver,
          },
        );
        expect(code).toBe(EXIT_CODES.chatEnded);
        expect(err()).toContain('Saved approvals could not be read');
      });
    } finally {
      client.sqlite.close();
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it('loads the pending Notes count after the first paint with --no-instructions', async () => {
  const temporary = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-notes-start-')));
  const home = join(temporary, 'operator');
  const cwd = join(temporary, 'project');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(cwd);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const history = createSessionStore(client.db);
    const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false);
    notes.ready();
    notes.recordSubmitted({ text: 'I prefer short examples.' });
    const proposal = notes.beginTurn().noteProposal;
    expect(proposal?.admit()).toBe(true);
    expect(
      proposal?.propose({
        scope: 'project',
        summary: 'The user prefers short examples.',
        quote: 'I prefer short examples.',
      }),
    ).toBe('inbox');
    const { io } = captureIo();
    const code = await chatCommand(
      { agent: undefined, noInstructions: true },
      {
        global: {
          cwd,
          json: false,
          color: false,
          noAltScreen: true,
          configPath: undefined,
          verbosity: 'normal',
        },
        io: { ...io, stdinIsTty: true, stdoutIsTty: true },
        providers: scriptedResolver([]),
        openSessionStore: () => ({ db: client.db, store: history, close: () => undefined }),
        writeControl: () => undefined,
        drive: async (ctx) => {
          const unsubscribe = ctx.handle.subscribe((event) => ctx.store.apply(event));
          try {
            ctx.startSession();
            expect(ctx.store.getSnapshot().state.notesInbox).toBeUndefined();
            await ctx.onActivated?.(
              () => true,
              async (publish) => {
                await publish?.();
              },
            );
            expect(ctx.store.getSnapshot().state.notesInbox).toBe(1);
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          } finally {
            unsubscribe();
          }
        },
      },
    );
    expect(code).toBe(EXIT_CODES.chatEnded);
  } finally {
    client.sqlite.close();
    vi.unstubAllEnvs();
    rmSync(temporary, { recursive: true, force: true });
  }
});

it.each([false, true])(
  'reports the initial JSON snapshot and the first applicable fit (send=%s)',
  async (send) => {
    const temporary = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'relavium-json-instructions-')),
    );
    const home = join(temporary, 'operator');
    const cwd = join(temporary, 'project');
    mkdirSync(home);
    mkdirSync(cwd);
    const agent = join(cwd, 'fixture.agent.yaml');
    writeFileSync(
      agent,
      [
        'id: context-fixture',
        'system_prompt: Use the local fixture.',
        'model: claude-haiku-4-5',
        'provider: anthropic',
        'fallback_chain:',
        '  - model: gpt-4o',
        '    provider: openai',
        '    max_attempts: 1',
      ].join('\n'),
    );
    writeFileSync(
      join(cwd, 'AGENTS.md'),
      send ? (HELD + '\n').repeat(160) : `${HELD}\n${'x'.repeat(20_000)}`,
    );
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const history = createSessionStore(client.db);
      const { io, out } = captureIo();
      const source = discoverInstructions(resolveWorkRoot(cwd, home), home, {
        loadGlobal: false,
        extraFiles: [],
      }).files[0];
      if (source?.kind !== 'source') throw new Error('Missing fixture source');
      expect(new InstructionLedger(home).approve([source], 'sheet')).toBe('saved');
      const requests: LlmRequest[] = [];
      const stub = scriptedProvider([], 'anthropic');
      const primary = {
        ...stub,
        supports: { ...stub.supports, streaming: false },
        contextLimit: () => 100_000,
      };
      const fallback = {
        ...scriptedProvider([textTurn('Fixture answer.')], 'openai', (request) =>
          requests.push(request),
        ),
        contextLimit: () => 4_096,
      };
      const code = await chatCommand(
        { agent },
        {
          global: {
            cwd,
            json: true,
            color: false,
            noAltScreen: false,
            configPath: undefined,
            verbosity: 'normal',
          },
          io: { ...io, stdin: Readable.from([send ? 'A fixture question.\n/exit\n' : '/exit\n']) },
          providers: {
            resolveProvider: (id) => (id === 'anthropic' ? primary : fallback),
            keyFor: () => 'fixture-key',
          },
          openSessionStore: () => ({ db: client.db, store: history, close: () => undefined }),
          drive: selectChatDriver,
        },
      );
      expect(code).toBe(EXIT_CODES.chatEnded);
      const contextEvents = out()
        .trim()
        .split('\n')
        .flatMap((line) => {
          const raw: unknown = JSON.parse(line);
          const parsed = RunOrSessionEventSchema.safeParse(raw);
          return parsed.success && parsed.data.type === 'session:context_loaded'
            ? [parsed.data]
            : [];
        });
      expect(contextEvents).toHaveLength(send ? 2 : 1);
      expect(contextEvents[0]?.instructions).toMatchObject({
        sources: 1,
        truncated: send ? 0 : 1,
        skipped: 0,
      });
      if (send) {
        expect(contextEvents[1]?.instructions).toMatchObject({
          sources: 0,
          truncated: 1,
          skipped: 0,
        });
        expect(requests).toHaveLength(1);
        expect(region(requests[0])).toContain('cut="yes"');
        expect(region(requests[0])).not.toContain(HELD);
      } else {
        expect(requests).toEqual([]);
        expect(contextEvents[0]?.instructions?.tokens).toBeLessThan(60);
      }
      expect(out()).not.toContain(HELD);
    } finally {
      client.sqlite.close();
      vi.unstubAllEnvs();
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

it.each(['message', 'compact'] as const)(
  'holds %s for the reviewed snapshot and keeps it outside history',
  async (initial) => {
    const temporary = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'relavium-dispatch-instructions-')),
    );
    const home = join(temporary, 'operator');
    const cwd = join(temporary, 'project');
    const file = join(cwd, 'AGENTS.md');
    mkdirSync(home);
    mkdirSync(cwd);
    writeFileSync(file, HELD);
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const history = createSessionStore(client.db);
      const { io, out } = captureIo();
      const wire = captureAnthropicTextTurns(['First reply.', 'Second reply.']);
      vi.stubGlobal('fetch', wire.fetch);
      const { requests } = wire;
      const compactStarted = vi.fn();
      let id = 0;
      const code = await chatCommand(
        {
          agent: undefined,
        },
        {
          global: {
            cwd,
            json: false,
            color: false,
            noAltScreen: true,
            configPath: undefined,
            verbosity: 'normal',
          },
          io: { ...io, stdinIsTty: true, stdoutIsTty: true },
          providers: wire.resolver(),
          openSessionStore: () => ({ db: client.db, store: history, close: () => undefined }),
          buildSession: async (options) => {
            const built = await buildChatSession(options);
            const compact = built.session.compact.bind(built.session);
            vi.spyOn(built.session, 'compact').mockImplementation((reason) => {
              compactStarted();
              return compact(reason);
            });
            return built;
          },
          uuid: () => `instruction-fixture-${String(id++)}`,
          writeControl: () => undefined,
          lifecycle: {
            onProcessExit: () => () => undefined,
            onTerminationSignal: () => () => undefined,
            onInterrupt: () => () => undefined,
            setRawMode: () => undefined,
            exit: () => undefined,
          },
          jobControlLifecycle: {
            supported: false,
            onSuspend: () => () => undefined,
            onContinue: () => () => undefined,
            suspendSelf: () => undefined,
          },
          drive: async (ctx) => {
            ctx.startSession();
            const first = ctx.processLine(initial === 'message' ? 'First question.' : '/compact');
            await vi.waitFor(() =>
              expect(ctx.store.getSnapshot().instructionConsent).toBeDefined(),
            );
            expect(requests).toEqual([]);
            expect(compactStarted).not.toHaveBeenCalled();
            expect(history.loadMessages('instruction-fixture-0')).toEqual([]);
            const { instructionConsent: card, instructionFrame: frame } = ctx.store.getSnapshot();
            if (card === undefined || frame === undefined) throw new Error('Missing consent frame');
            expect(card.request.questions[0]).not.toHaveProperty('source');
            writeFileSync(file, LATER);
            ctx.store.bindInstructionVisibility(() => true);
            ctx.store.acknowledgeInstructionFrame(
              frame,
              projectInstructionCard(card, { cols: 80, rows: 24 }, false),
            );
            await new Promise<void>((resolve) => setTimeout(resolve, APPROVAL_SETTLE_MS + 30));
            ctx.store.handleReviewInput('y', { ctrl: true });
            await first;
            if (initial === 'compact') {
              expect(compactStarted).toHaveBeenCalledOnce();
              await ctx.processLine('First question.');
            }
            await ctx.processLine('Second question.');
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        },
      );
      expect(code).toBe(EXIT_CODES.chatEnded);
      expect(requests).toHaveLength(2);
      const original = region(requests[0]);
      expect(original).toContain(HELD);
      expect(region(requests[1])).toBe(original);
      expect(JSON.stringify(requests)).not.toContain(LATER);
      expect(JSON.stringify(requests[0]?.system)).not.toContain(HELD);
      expect(wire.bodies).toHaveLength(2);
      for (const body of wire.bodies) {
        const parsed: unknown = JSON.parse(body);
        const leading = wireMessages.parse(parsed).messages[0];
        expect(leading?.role).toBe('user');
        expect(leading?.content.some(({ text }) => text?.includes(HELD) === true)).toBe(true);
        expect(body.split(HELD)).toHaveLength(2);
        expect(body).not.toContain(LATER);
      }
      expect(JSON.stringify(history.loadMessages('instruction-fixture-0'))).not.toContain(HELD);
      expect(out()).not.toContain(HELD);
    } finally {
      client.sqlite.close();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

it.each([false, true])(
  'uses exact headless consent when only stdout is a TTY (approved=%s)',
  async (approved) => {
    const temporary = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'relavium-instructions-pipe-')),
    );
    const home = join(temporary, 'operator');
    const cwd = join(temporary, 'project');
    mkdirSync(home);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'AGENTS.md'), HELD);
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const history = createSessionStore(client.db);
      const { io, out } = captureIo();
      const source = discoverInstructions(resolveWorkRoot(cwd, home), home, {
        loadGlobal: false,
        extraFiles: [],
      }).files[0];
      if (source?.kind !== 'source') throw new Error('Missing test instructions');
      if (approved) expect(new InstructionLedger(home).approve([source], 'sheet')).toBe('saved');
      const requests: LlmRequest[] = [];
      const code = await chatCommand(
        { agent: undefined },
        {
          global: {
            cwd,
            json: false,
            color: false,
            noAltScreen: false,
            configPath: undefined,
            verbosity: 'normal',
          },
          io: { ...io, stdin: Readable.from(['A piped question.\n/exit\n']), stdoutIsTty: true },
          providers: scriptedResolver([textTurn('Piped answer.')], 'anthropic', (request) =>
            requests.push(request),
          ),
          openSessionStore: () => ({ db: client.db, store: history, close: () => undefined }),
          drive: selectChatDriver,
        },
      );
      expect(code).toBe(EXIT_CODES.chatEnded);
      expect(out()).toContain('Piped answer.');
      expect(requests).toHaveLength(1);
      expect(region(requests[0])?.includes(HELD) ?? false).toBe(approved);
      expect(existsSync(join(home, '.relavium', 'instruction-consent.ndjson'))).toBe(approved);
    } finally {
      client.sqlite.close();
      vi.unstubAllEnvs();
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);
