import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PreEgressInfo } from '@relavium/core';
import { noInstructions } from '../instructions/options.js';
import { prepareOutputCapPlan, type LlmRequest } from '@relavium/llm';
import { NOTE_DEFAULTS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { resolveConfig, type ResolvedChatConfig } from '../config/resolve.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import { encodeNote } from '../notes/format.js';
import { ChatNotes } from '../notes/port.js';

import { buildChatSession as buildFreshSession, buildGovernorWiring } from './session-host.js';
import {
  collectSubscribedSessionEvents,
  scriptedProvider,
  scriptedResolver,
  textTurn,
} from './test-support.js';

// The same unit host `session-host.test.ts` builds over: an explicit reference allocator, an in-memory journal and a usage writer, so a turn runs.
async function buildChatSession(opts: Parameters<typeof buildFreshSession>[0]) {
  const built = await buildFreshSession(opts);
  let key = 0;
  built.attachEffectTurnAllocator(() => ++key);
  let invocationOrdinal = 0;
  built.attachUsageWriter({
    initialCoverage: () => ({
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      models: [],
      started: true,
      highWater: 0,
    }),
    begin: (draft) =>
      Promise.resolve(
        Object.freeze({
          producerId: 'unit-host',
          ordinal: ++invocationOrdinal,
          dispatchId: draft.nodeId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      ),
    disposition: () => undefined,
    record: () => undefined,
  });
  built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
  return { ...built, recordedEvents: collectSubscribedSessionEvents(built.handle) };
}

/**
 * Where the notices the session host composes are READ (MVP-11 Step 2 review, C6). They were hard-wired to the TUI wording, so a scripted
 * `agent run` and a plain or `--json` chat printed `Open /models and press Ctrl+R…` and `Add one from the Home with /pricing`, remedies a
 * script has no way to follow. The host now takes a `noticeSurface` and defaults to the scripted wording; only the interactive chat and the
 * Home say `tui`. A new file: the pinned test counts of `chat.test.ts` and `run.test.ts` belong to the causal and secrets controls.
 */
const CHAT: ResolvedChatConfig = {
  defaultMode: 'ask',
  defaultModeSource: 'fallback',
  defaultModel: 'my-self-hosted-model',
  defaultProvider: 'anthropic',
  fsScope: undefined,
  maxTurns: undefined,
  maxMessages: undefined,
  autoCompact: undefined,
  compactThreshold: undefined,
  maxCostMicrocents: undefined,
  maxTokens: undefined,
  onExceed: undefined,
  strictCostCap: false,
  allowedCommands: undefined,
  allowedCommandGlobs: undefined,
  reasoningEffort: 'high',
};

async function withheldNote(noticeSurface?: 'shell' | 'tui'): Promise<string> {
  let tick = Date.parse('2026-06-25T00:00:00.000Z');
  const notes: string[] = [];
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: CHAT,
    agentRef: undefined,
    cwd: '/workspace',
    projectConfigDir: undefined,
    now: () => tick++,
    uuid: () => 'sess-notice-surface',
    providers: scriptedResolver([textTurn('hello there')]),
    consentGate: () => Promise.resolve(new Map()),
    onEffortWithheld: (note) => notes.push(note),
    ...(noticeSurface === undefined ? {} : { noticeSurface }),
  });
  built.session.start();
  await built.session.sendMessage('hello');
  built.session.cancel();
  await built.recordedEvents;
  expect(notes, 'the unknown model withheld its tier once').toHaveLength(1);
  return notes[0] ?? '';
}

describe('the withheld-tier note a session host composes', () => {
  it('is the scripted wording when the host is not told it is a TUI (agent run, a plain or --json chat)', async () => {
    const note = await withheldNote();
    expect(note).toContain('Run `relavium models refresh`');
    expect(note).not.toContain('/models');
  });

  it('is the scripted wording for an explicit shell surface', async () => {
    expect(await withheldNote('shell')).toContain('relavium models refresh');
  });

  it('names the picker’s own refresh when the host is the interactive chat or the Home', async () => {
    const note = await withheldNote('tui');
    expect(note).toContain('Open /models and choose "Refresh the list"');
    expect(note).not.toContain('relavium');
  });
});

it('reports the fitted Notes footprint on the first provider request with instructions disabled', async () => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'notes-fitted-context-'));
  const home = join(root, 'home');
  const cwd = join(root, 'project');
  const now = () => Date.parse('2026-11-30T12:00:00Z');
  let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
  try {
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(cwd);
    const notes = new ChatNotes(home, cwd, NOTE_DEFAULTS, false, false, now);
    expect(notes.remember('project', 'Seed the project vocabulary fixture.')).toContain(
      'Note saved',
    );
    const record = notes.snapshot().project?.notes[0]?.record;
    const directory = join(home, '.relavium/notes-v1/projects');
    const key = readdirSync(directory)[0];
    if (record === undefined || key === undefined) throw new Error('Missing first project note');
    for (let i = 0; i < 64; i += 1) {
      const id = `p-${i.toString(16).padStart(8, '0')}`;
      const summary = `Fixture item ${i} uses blue stationery of ordinary thickness and a label on the top of each written page.`;
      writeFileSync(join(directory, key, `${id}.md`), encodeNote({ ...record, id, summary }), {
        mode: 0o600,
      });
    }
    const requests: LlmRequest[] = [];
    const provider = {
      ...scriptedProvider([textTurn('Done.')], 'anthropic', (request) => requests.push(request)),
      contextLimit: () => 6_600,
      managesOwnContext: () => true,
    };
    const config = resolveConfig({});
    built = await buildChatSession({
      instructions: noInstructions,
      requestContext: 'chat',
      notesConfig: config.notes,
      chat: config.chat,
      askUser: () => Promise.resolve({ kind: 'skipped' }),
      deferInstructionsUntilPaint: true,
      noticeSurface: 'tui',
      cwd,
      operatorHomeDir: home,
      agentRef: undefined,
      projectConfigDir: undefined,
      providers: {
        resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
        keyFor: () => 'fixture-key',
      },
      outputStoreFactory: () => Promise.resolve(undefined),
      now,
      uuid: () => 'notes-fitted-context',
    });
    built.session.start();
    await built.announceContextLoaded?.();
    await built.instructions?.ready();
    await built.session.sendMessage('Print a greeting.');
    expect(requests).toHaveLength(1);
    const wire = JSON.stringify(requests[0]);
    expect(wire).not.toContain('Fixture item');
    expect(wire).toContain('origin=\\"notes\\" tokens=\\"0\\" cut=\\"yes\\"');
    expect(built.requestContextState?.noteFacts()).toMatchObject({ project: 0, omitted: 65 });
    expect(built.requestContextState?.lastSentNotesTokens()).toBe(0);
    built.session.cancel();
    const figures = (await built.recordedEvents).filter(
      (event) => event.type === 'session:context_loaded',
    );
    expect(figures).toHaveLength(1);
    expect(figures[0]).toMatchObject({
      notes: { project: 0, tokens: 0 },
      environment: { tokens: built.requestContextState?.environmentTokens },
    });
  } finally {
    built?.session.cancel();
    await built?.closeOutputStore?.();
    await built?.closeMcp?.();
    rmSync(root, { recursive: true, force: true });
  }
});

/** The request a pre-egress check reads, for a model neither the catalog nor a user prices. */
function requestInfo(): PreEgressInfo {
  const identity = {
    model: 'my-self-hosted-model',
    maxTokens: 1000,
    provider: 'anthropic' as const,
    endpoint: 'official' as const,
    providerOptions: undefined,
  };
  return {
    ...identity,
    route: 'text',
    inputTokensEstimate: 0,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  };
}

describe('the unpriced-model note the governor wiring composes', () => {
  const cap = { ...CHAT, maxCostMicrocents: 1_000_000, onExceed: 'fail' as const };
  async function unpricedNote(surface?: 'shell' | 'tui'): Promise<string> {
    const notes: string[] = [];
    const wiring = buildGovernorWiring(
      cap,
      undefined,
      undefined,
      undefined,
      (note) => notes.push(note),
      undefined,
      surface,
    );
    await wiring?.preEgress(requestInfo());
    expect(notes).toHaveLength(1);
    return notes[0] ?? '';
  }

  it('defaults to the scripted wording', async () => {
    const note = await unpricedNote();
    expect(note).toContain('relavium models pricing');
    expect(note).not.toContain('from the Home');
  });

  it('says the Home’s action on the TUI surface', async () => {
    const note = await unpricedNote('tui');
    expect(note).toContain('/pricing');
    expect(note).not.toContain('relavium models pricing');
  });
});
