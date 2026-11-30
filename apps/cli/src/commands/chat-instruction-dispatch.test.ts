import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import type { LlmRequest } from '@relavium/llm';
import { expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { projectInstructionCard } from '../render/tui/instruction-consent-card.js';
import { APPROVAL_SETTLE_MS } from '../render/tui/tool-review-model.js';
import { captureIo } from '../test-support.js';
import { chatCommand } from './chat.js';

const HELD = 'INSTRUCTION_FIXTURE_HELD for the local test.';
const LATER = 'INSTRUCTION_FIXTURE_LATER on disk.';
const section =
  /<relavium-context id="[a-f0-9]+" origin="instruction file"[^>]*>[\s\S]+?<\/relavium-context:[a-f0-9]+>/u;

function region(request: LlmRequest | undefined): string | undefined {
  return request?.messages
    .flatMap((message) =>
      message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
    )
    .join('\n')
    .match(section)?.[0];
}

it('holds first send for the exact reviewed snapshot and keeps it outside history', async () => {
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
    const requests: LlmRequest[] = [];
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
        providers: scriptedResolver(
          [textTurn('First reply.'), textTurn('Second reply.')],
          'anthropic',
          (request) => requests.push(request),
        ),
        openSessionStore: () => ({ db: client.db, store: history, close: () => undefined }),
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
          const first = ctx.processLine('First question.');
          await vi.waitFor(() => expect(ctx.store.getSnapshot().instructionConsent).toBeDefined());
          expect(requests).toEqual([]);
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
    expect(JSON.stringify(history.loadMessages('instruction-fixture-0'))).not.toContain(HELD);
    expect(out()).not.toContain(HELD);
  } finally {
    client.sqlite.close();
    vi.unstubAllEnvs();
    rmSync(temporary, { recursive: true, force: true });
  }
});
