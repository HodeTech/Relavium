import {
  comparisonConfig,
  exerciseComparison,
  scriptedReadings,
} from '../chat/comparison.test-support.js';
import {
  prDelivery,
  prRequest,
  confirmAndReadPr,
  parallelReview,
} from '../authoring/private-pr.test-support.js';
import { reviewAgentAnswer, reviewWorkflowAnswer } from '../authoring/private-attachment.js';
import { runAuthoringFlow } from '../authoring/flow.js';
import { nativePopupGeometry } from '../popups/popup-slot.js';
import { approvalDecision } from '../gate/decision.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { randomUUID } from 'node:crypto';
import { createProviderStore, createModelCatalogStore } from '@relavium/db';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { PRIVATE_WORKFLOW_GUIDE } from '../authoring/private-workflow-guide.js';
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AUTHORING_EXAMPLE } from '@relavium/core';
import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import type { Key } from 'ink';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import * as preflight from '../authoring/preflight.js';
import { DEFAULT_CHAT_MODEL } from '../chat/default-agent.js';
import { offlineResolution, scriptedProvider, stop, textTurn } from '../chat/test-support.js';
import { createProviderResolver } from '../engine/providers.js';
import { parseReportLine } from '../popups/report-port.js';
import { reportRig } from '../popups/report.test-support.js';
import type { QueuedTurnAdmission } from '../render/tui/queue-host.js';
import { captureIo, CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { inertTerminal } from './chat-terminal.test-support.js';
import {
  chatCommand,
  chatResumeCommand,
  type ChatCommandDeps,
  type ChatDriveContext,
} from './chat.js';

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
  vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
    action({
      unwired: [],
      maxOutputTokens: () => 4096,
      verifiedTextChatRoute: (provider, model) =>
        provider === 'anthropic' && model === DEFAULT_CHAT_MODEL,
      catalog: (model, provider) =>
        model === DEFAULT_CHAT_MODEL && provider === 'anthropic'
          ? CHAT_TEXT_CAPABILITY_FLAGS
          : undefined,
    }),
  );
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
  drafts: readonly (string | Promise<string>)[] = [],
  scripts: StreamChunk[][] = [textTurn('ordinary reply')],
  observeEvents = false,
  stream?: LlmProvider['stream'],
  sessionId?: string,
  comparisonPilot?: 6 | 20,
  check?: LlmProvider['generate'],
): Promise<void> {
  const requests: LlmRequest[] = [];
  const { io } = captureIo();
  let id = 0;
  let generatedCount = 0;
  const provider: LlmProvider = {
    ...scriptedProvider(scripts, 'anthropic', (request) => requests.push(request)),
    ...(stream ? { stream } : {}),
    generate:
      check ??
      (async (request) => {
        requests.push(request);
        const reply = drafts[generatedCount++];
        if (reply === undefined) throw new Error('unexpected draft generation');
        return {
          content: [{ type: 'text', text: await reply }],
          stopReason: 'stop',
          raw: undefined,
          usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
        };
      }),
  };
  const deps: ChatCommandDeps = {
    ...(check ? { comparisonRootCheck: true } : {}),
    ...inertTerminal,
    ...(comparisonPilot ? { comparisonPilot } : {}),
    ...(stream ? { invocation: invocationFixture().invocation } : {}),
    io: { ...io, stdoutIsTty: interactive, stdinIsTty: interactive },
    global: {
      cwd,
      json,
      color: false,
      configPath: comparisonPilot ? join(home, 'config.toml') : undefined,
      verbosity: 'normal',
    },
    providers: {
      ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
      ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
      keyFor: () => 'test-key',
    },
    openSessionStore: () => ({
      store: createSessionStore(client.db),
      db: client.db,
      close: () => undefined,
    }),
    uuid: sessionId ? randomUUID : () => `direct-authoring-${String(id++)}`,
    drive: async (ctx) => {
      const off = observeEvents
        ? ctx.handle.subscribe((event) => ctx.store.apply(event))
        : undefined;
      try {
        ctx.startSession();
        await ctx.onActivated?.(
          () => !ctx.shouldStop(),
          comparisonPilot
            ? async (publish) => {
                await publish?.();
              }
            : undefined,
        );
        await body(ctx, requests);
        return { kind: 'exit' };
      } finally {
        off?.();
      }
    },
  };
  if (sessionId) await chatResumeCommand({ sessionId }, deps);
  else await chatCommand({ agent: undefined }, deps);
}

const generated = AUTHORING_EXAMPLE.replaceAll('claude-sonnet-4-6', DEFAULT_CHAT_MODEL);

it('prepares a private draft directly from original literal text; opens review only on request', async () => {
  await chat(
    async (ctx, requests) => {
      const prompt = ctx.modePrompt;
      if (prompt === undefined) throw new Error('expected native prompt');
      prompt.ui.bindVisibility(() => true);
      prompt.ready(async (publish) => {
        await publish?.();
      });

      // The host submits the trimmed line alongside the original editor text.
      const original = `  ${REQUEST}  `;
      await ctx.processLine(REQUEST, REQUEST, { text: original });
      expect(prompt.ui.getSnapshot().active).toBe(false);

      expect(requests).toHaveLength(1);
      const request = requests[0];
      expect(request?.messages).toEqual([
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                kind: 'workflow',
                request: original,
                provider: 'anthropic',
                model: DEFAULT_CHAT_MODEL,
                allowedTools: [],
                workflowGuide: PRIVATE_WORKFLOW_GUIDE,
                correction: '',
              }),
            },
          ],
        },
      ]);
      expect(request?.tools ?? []).toEqual([]);
      const draft = ctx.reports?.author?.current();
      expect(draft).toMatchObject({ kind: 'workflow', reviewOnly: true, tools: [] });
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      const transcript = ctx.store.getSnapshot().state.transcript;
      expect(transcript[0]).toEqual({ role: 'user', text: original });
      expect(transcript.slice(1).every((entry) => entry.role === 'notice')).toBe(true);
      expect(JSON.stringify(transcript)).toContain('not executed');

      // A further create request cannot overwrite the existing preview.
      await ctx.processLine('Create a workflow for supplied notes');
      expect(ctx.reports?.author?.current()).toBe(draft);

      expect(requests).toHaveLength(1);

      const review = ctx.processLine('review draft');
      await vi.waitFor(() => expect(prompt.ui.getSnapshot().active).toBe(true));
      prompt.ui.shown(prompt.ui.getSnapshot());
      elapsed += 6000;
      prompt.ui.input('', { ...NONE, escape: true });
      await review;
      expect(ctx.reports?.author?.current()).toBe(draft);

      expect(requests).toHaveLength(1);
    },
    true,
    false,
    [generated],
  );
});

it('keeps the submitted agent prompt visible even when both generated candidates are invalid', async () => {
  const original = 'Bir teknik dokümantasyon inceleme agent oluştur.\nAraç kullanmasın.';
  await chat(
    async (ctx, requests) => {
      await ctx.processLine(original);
      expect(ctx.reports?.author?.current()).toBeUndefined();
      const transcript = ctx.store.getSnapshot().state.transcript;
      expect(transcript[0]).toEqual({ role: 'user', text: original });
      expect(JSON.stringify(transcript)).toContain(
        'The model could not produce a valid agent draft',
      );
      expect(JSON.stringify(transcript)).toContain('agent definition failed validation');
      expect(requests).toHaveLength(2);
      expect(requests.every((request) => (request.tools ?? []).length === 0)).toBe(true);
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      expect(client.sqlite.prepare('SELECT COUNT(*) AS count FROM session_messages').get()).toEqual(
        { count: 0 },
      );
      await ctx.processLine('ordinary follow-up');
      expect(requests).toHaveLength(3);
      expect(JSON.stringify(requests[2]?.messages)).not.toContain('Bir teknik dokümantasyon');
      expect(JSON.stringify(requests[2]?.messages)).not.toContain('invalid_id');
    },
    true,
    false,
    ['id: invalid_id', 'id: invalid_id'],
  );
});

it('shows a redacted submitted prompt on credential refusal without requesting a model', async () => {
  const original = 'Create an agent. Example: https://example.invalid/?api_ key=opaque-test-value';
  await chat(async (ctx, requests) => {
    await ctx.processLine(original);
    const transcript = ctx.store.getSnapshot().state.transcript;
    expect(transcript[0]?.role).toBe('user');
    expect(JSON.stringify(transcript)).toContain('[REDACTED]');
    expect(JSON.stringify(transcript)).not.toContain('opaque-test-value');
    expect(JSON.stringify(transcript)).toContain('Remove recognized credential values');
    expect(requests).toHaveLength(0);
  });
});

const TEXT_AGENT = JSON.stringify({
  id: 'document-summary',
  provider: 'anthropic',
  model: DEFAULT_CHAT_MODEL,
  system_prompt: 'Write a Turkish summary of supplied text.',
  tools: [],
});

it('tests a reviewed agent on explicit multiline text through confirmation without storing model result in chat', async () => {
  const sample = 'Birinci satır\nİkinci satır';
  const result = 'Örnek metnin gerçek özeti.';
  await chat(
    async (ctx, requests) => {
      const prompt = ctx.modePrompt;
      if (prompt === undefined) throw new Error('expected native prompt');
      prompt.ui.bindVisibility(() => true);
      prompt.ready(async (publish) => {
        await publish?.();
      });
      await ctx.processLine('Bir doküman özetleyen agent oluştur.');
      const draft = ctx.reports?.author?.current();
      expect(draft).toMatchObject({ kind: 'agent', reviewOnly: true, tools: [] });
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain('Test on text');
      const reviewSample = async () => {
        await vi.waitFor(() =>
          expect(prompt.ui.getSnapshot().message).toContain('Review exact guidance and sample'),
        );
        const reviewed: string[] = [];
        while (prompt.ui.getSnapshot().kind === 'select') {
          const frame = prompt.ui.getSnapshot();
          reviewed.push(...frame.details);
          prompt.ui.shown(frame);
          elapsed += 6000;
          prompt.ui.input('', { ...NONE, return: true });
          await vi.waitFor(() => {
            const current = prompt.ui.getSnapshot();
            expect(['select', 'chord']).toContain(current.kind);
            expect(current.message).not.toBe(frame.message);
          });
        }
        const preview = reviewed.join(' ');
        expect(preview).toContain('Write a Turkish summary of supplied text.');
        expect(preview).toContain('Birinci satır');
        expect(preview).toContain('İkinci satır');
        await vi.waitFor(() => expect(prompt.ui.getSnapshot().kind).toBe('chord'));
        expect(requests).toHaveLength(1);
        prompt.ui.shown(prompt.ui.getSnapshot());
        elapsed += 6000;
      };
      const deny = ctx.processLine('taslağı dene: ' + sample);
      await reviewSample();
      prompt.ui.input('n', { ...NONE, ctrl: true });
      await deny;
      expect(requests).toHaveLength(1);
      const run = ctx.processLine('taslağı dene: ' + sample);
      await reviewSample();
      prompt.ui.input('y', { ...NONE, ctrl: true });
      await vi.waitFor(() => expect(prompt.ui.getSnapshot().message).toContain('Sample result'));
      expect(prompt.ui.getSnapshot().details.join(' ')).toContain(result);
      expect(requests).toHaveLength(2);
      expect(requests[1]?.messages).toEqual([
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                agentPrompt: 'Write a Turkish summary of supplied text.',
                sample,
              }),
            },
          ],
        },
      ]);
      expect(requests[1]?.tools ?? []).toEqual([]);
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain(result);
      expect(client.sqlite.prepare('SELECT COUNT(*) AS count FROM session_messages').get()).toEqual(
        { count: 0 },
      );
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      prompt.ui.shown(prompt.ui.getSnapshot());
      elapsed += 6000;
      prompt.ui.input('', { ...NONE, escape: true });
      await run;
      expect(ctx.reports?.author?.current()).toBe(draft);
      await ctx.processLine('ordinary follow-up');
      expect(requests).toHaveLength(3);
      expect(JSON.stringify(requests[2]?.messages)).not.toContain(sample);
      expect(JSON.stringify(requests[2]?.messages)).not.toContain(result);
    },
    true,
    false,
    [TEXT_AGENT, result],
  );
});

it('prepares an explicitly requested project agent without a private receipt or a file write', async () => {
  await chat(
    async (ctx, requests) => {
      await ctx.processLine(
        'Projeye bir agent oluştur. Verilen metni Türkçe özetlesin. Araç kullanmasın.',
      );
      expect(ctx.reports?.author?.current()).toMatchObject({ kind: 'agent', tools: [] });
      expect(ctx.reports?.author?.current()?.reviewOnly).toBeUndefined();
      expect(ctx.reports?.author?.currentReceipt()).toBeUndefined();
      expect(requests).toHaveLength(1);
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain(
        'Return to the Home and open /agents',
      );
    },
    true,
    false,
    [TEXT_AGENT],
  );
});

it('opens /library with the production standalone chat port and loads a bundled preview without a provider call', async () => {
  await chat(async (ctx, requests) => {
    const prompt = ctx.modePrompt;
    const reports = ctx.reports;
    if (prompt === undefined || reports?.library === undefined)
      throw new Error('expected live authoring port');
    prompt.ui.bindVisibility(() => true);
    prompt.ready(async (publish) => {
      await publish?.();
    });
    const rig = reportRig();
    const line = parseReportLine('/library');
    if (line === undefined) throw new Error('library command not registered');
    expect(rig.open(reports, line).opened).toBe(true);
    expect(rig.words()).toContain('Bundled');
    expect(rig.words()).toContain('Personal');
    expect(rig.words()).toContain('Temporary');
    rig.show();
    rig.clock.advance(6000);
    rig.press('', { return: true });
    await vi.waitFor(() => expect(prompt.ui.getSnapshot().message).toContain('Bundled library'));
    const enter = () => {
      prompt.ui.shown(prompt.ui.getSnapshot());
      elapsed += 6000;
      prompt.ui.input('', { ...NONE, return: true });
    };
    enter();
    await vi.waitFor(() =>
      expect(prompt.ui.getSnapshot().message).toContain('PR description reviewer'),
    );
    enter();
    await vi.waitFor(() => expect(prompt.ui.getSnapshot().message).toContain('validated YAML'));
    expect(reports.library?.current()).toMatchObject({
      kind: 'agent',
      reviewOnly: true,
      tools: [],
    });
    expect(requests).toHaveLength(0);
    expect(existsSync(join(home, '.relavium', 'library-v1'))).toBe(false);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    prompt.ui.shown(prompt.ui.getSnapshot());
    elapsed += 6000;
    prompt.ui.input('', { ...NONE, escape: true });
    await vi.waitFor(() => expect(prompt.ui.getSnapshot().active).toBe(false));
  });
});

it('keeps an ordinary PR review request in chat', async () => {
  await chat(async (ctx, requests) => {
    const ordinary = 'Please review this PR description.';
    await ctx.processLine(ordinary);
    expect(ctx.modePrompt?.ui.getSnapshot().active).toBe(false);
    expect(ctx.reports?.author?.current()).toBeUndefined();

    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0]?.messages)).toContain(ordinary);
  });
});

it('Esc cancels preparation and leaves the previous draft intact', async () => {
  let finishReplacement: (value: string) => void = () => undefined;
  const replacement = new Promise<string>((resolve) => {
    finishReplacement = resolve;
  });
  await chat(
    async (ctx, requests) => {
      await ctx.processLine(REQUEST);
      const prior = ctx.reports?.author?.current();
      expect(prior).toBeDefined();
      const work = ctx.processLine('Replace draft: create a workflow for notes');
      await vi.waitFor(() => expect(requests).toHaveLength(2));
      ctx.onAbort?.();
      finishReplacement(generated);
      await work;
      expect(ctx.reports?.author?.current()).toBe(prior);
      expect(ctx.modePrompt?.ui.getSnapshot().active).toBe(false);
      expect(ctx.shouldStop()).toBe(false);
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain(
        'preparation stopped',
      );
      expect(ctx.store.getSnapshot().state.transcript).toContainEqual({
        role: 'user',
        text: 'Replace draft: create a workflow for notes',
      });
    },
    true,
    false,
    [generated, replacement],
  );
});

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

it('performs independent fixed text evaluations in the real interactive Auto chat without an authoring popup', async () => {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
  );
  const text =
    'Bahçe projemizin planını değerlendir. Gönüllüler haftada bir gelebilir, bütçe sınırlıdır.';
  const calls: StreamChunk[] = [
    { type: 'tool_call_start', id: 'perspectives', name: 'text_perspectives' },
    {
      type: 'tool_call_delta',
      id: 'perspectives',
      argsJsonDelta: JSON.stringify({ perspectives: ['summary', 'questions'] }),
    },
    { type: 'tool_call_end', id: 'perspectives' },
    stop('tool_use'),
  ];
  await chat(
    async (ctx, requests) => {
      expect(ctx.store.getSnapshot().mode).toBe('auto');
      await ctx.processLine(text, text, { text });
      expect(requests).toHaveLength(4);
      expect(requests[0]?.tools?.map((tool) => tool.name)).toContain('text_perspectives');
      expect(requests[1]?.messages).toEqual([
        {
          role: 'user',
          content: [{ type: 'text', text: JSON.stringify({ perspective: 'summary', text }) }],
        },
      ]);
      expect(requests[2]?.messages).toEqual([
        {
          role: 'user',
          content: [{ type: 'text', text: JSON.stringify({ perspective: 'questions', text }) }],
        },
      ]);
      expect(requests[1]?.tools ?? []).toEqual([]);
      expect(requests[2]?.tools ?? []).toEqual([]);
      expect(JSON.stringify(requests[3]?.messages)).toContain('Özet sonucu');
      expect(JSON.stringify(requests[3]?.messages)).toContain('Açık noktalar');
      await vi.waitFor(() =>
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain(
          'Birleşik rapor',
        ),
      );
      const transcript = JSON.stringify(ctx.store.getSnapshot().state.transcript);
      expect(transcript).toContain('Independent text perspectives');
      expect(transcript).toContain('Perspective 2/2');
      expect(transcript).toContain('Birleşik rapor');
      expect(ctx.modePrompt?.ui.getSnapshot().active).toBe(false);
      expect(existsSync(join(home, '.relavium', 'library-v1'))).toBe(false);
      expect(existsSync(join(cwd, '.relavium'))).toBe(false);
    },
    true,
    false,
    ['Özet sonucu', 'Açık noktalar'],
    [calls, textTurn('Birleşik rapor')],
    true,
  );
});

it('does not offer text perspectives for expanded attachment or headless-like unowned text', async () => {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
  );
  await chat(
    async (ctx, requests) => {
      await ctx.processLine('Expanded document text', 'Please review the attachment', {
        text: 'Please review the attachment',
        fileMarkers: ['@document.txt'],
        fileTouches: ['document.txt'],
      });
      await ctx.processLine('not captured');
      expect(requests).toHaveLength(2);
      expect(
        requests.every(
          (req) => !(req.tools ?? []).some((tool) => tool.name === 'text_perspectives'),
        ),
      ).toBe(true);
    },
    true,
    false,
    [],
    [textTurn('first'), textTurn('second')],
  );
});

it('reports a partial batch and only completed text to the actual chat parent', async () => {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
  );
  const text = 'Review my community garden plan; volunteers meet on weekends.';
  const calls: StreamChunk[] = [
    { type: 'tool_call_start', id: 'p', name: 'text_perspectives' },
    {
      type: 'tool_call_delta',
      id: 'p',
      argsJsonDelta: JSON.stringify({ perspectives: ['summary', 'questions'] }),
    },
    { type: 'tool_call_end', id: 'p' },
    stop('tool_use'),
  ];
  await chat(
    async (ctx, requests) => {
      await ctx.processLine(text, text, { text });
      expect(requests).toHaveLength(4);
      const parent = JSON.stringify(requests[3]?.messages);
      expect(parent).toContain('Completed assessment');
      expect(parent).toContain('unavailable');
      expect(parent).not.toContain('x'.repeat(80));
      const transcript = JSON.stringify(ctx.store.getSnapshot().state.transcript);
      expect(transcript).toContain('Text perspectives · partial · 1/2 complete');
    },
    true,
    false,
    ['Completed assessment', 'x'.repeat(3000)],
    [calls, textTurn('Partial report.')],
    true,
  );
});

it('uses the actual chat Escape callback to stop a batch and disclose skipped work', async () => {
  mkdirSync(join(home, '.relavium'), { recursive: true });
  writeFileSync(
    join(home, '.relavium', 'config.toml'),
    `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
  );
  const text = 'Review this supplied garden plan.';
  const calls: StreamChunk[] = [
    { type: 'tool_call_start', id: 'p', name: 'text_perspectives' },
    {
      type: 'tool_call_delta',
      id: 'p',
      argsJsonDelta: JSON.stringify({ perspectives: ['summary', 'questions', 'clarity'] }),
    },
    { type: 'tool_call_end', id: 'p' },
    stop('tool_use'),
  ];
  await chat(
    async (ctx, requests) => {
      let stopped = false;
      const off = ctx.store.subscribe(() => {
        if (
          !stopped &&
          JSON.stringify(ctx.store.getSnapshot().state.transcript).includes(
            'Perspective 2/3 · questions · working',
          )
        ) {
          stopped = true;
          ctx.onAbort?.();
        }
      });
      try {
        await ctx.processLine(text, text, { text });
      } finally {
        off();
      }
      expect(stopped).toBe(true);
      expect(requests).toHaveLength(2);
      const transcript = JSON.stringify(ctx.store.getSnapshot().state.transcript);
      expect(transcript).toContain('Perspective 3/3 · clarity · not started');
      expect(transcript).toContain('Text perspectives · cancelled · 1/3 complete · 1 not started');
    },
    true,
    false,
    ['Completed assessment'],
    [calls],
    true,
  );
});

it.each([
  [6, false],
  [6, true],
  [20, false],
  [20, true],
] as const)(
  'runs an attended comparison with a silent standalone parent (%i rows, repair %s)',
  async (rows, repair) => {
    prepareOfficialRoute();
    writeFileSync(join(home, 'config.toml'), '[preferences]\n' + comparisonConfig, { mode: 0o600 });
    const readings = scriptedReadings();
    const { stream } = readings;
    await chat(
      async (ctx) => {
        const ledger = createSessionStore(client.db);
        const id = ledger.listSessions()[0]?.id;
        if (!id) throw new Error('No root');
        await exerciseComparison(
          'standalone-chat',
          ctx.reports?.activity,
          readings,
          rows,
          repair,
          rows === 6
            ? {
                line: (line) => ctx.processLine(line),
                cost: () => ledger.loadSessionCostBreakdown(id).totalCostMicrocents,
              }
            : undefined,
        );
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain('member3');
      },
      true,
      false,
      [],
      [],
      true,
      stream,
      undefined,
      rows,
      rows === 6 ? readings.generate : undefined,
    );
  },
  30000,
);

function prepareOfficialRoute() {
  mkdirSync(join(home, '.relavium'), { mode: 0o700, recursive: true });
  const deps = { uuid: randomUUID, now: Date.now };
  const { id } = createProviderStore(client.db, deps).upsert({
    name: 'anthropic',
    displayName: 'Anthropic',
    baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
  });
  createModelCatalogStore(client.db, deps).upsert({
    providerId: id,
    modelId: DEFAULT_CHAT_MODEL,
    displayName: 'Official text',
    capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
    mediaSurface: 'chat',
  });
}

it.each([false, true, 'unconfirmed'] as const)(
  'runs the Turkish PR review through the actual chat owner (project %s)',
  async (project) => {
    if (project) mkdirSync(join(cwd, '.relavium'), { mode: 0o700 });
    prepareOfficialRoute();
    const delivery = prDelivery();
    const { calls, stream } = delivery;
    await chat(
      async (ctx, requests) => {
        const original = prRequest;
        const prompt = ctx.modePrompt;
        if (!prompt) throw new Error('missing channel');
        prompt.ui.bindVisibility(() => true);
        prompt.ready(async (publish) => {
          await publish?.();
        });
        await ctx.processLine(original, original, { text: original });
        const port = ctx.reports?.author;
        const work = port?.work;
        expect(port?.current()?.kind).toBe('workflow');
        if (!work) throw new Error('private work unavailable');
        expect(requests).toHaveLength(1);
        expect(requests[0]?.tools ?? []).toEqual([]);
        expect(calls).toHaveLength(0);
        if (!port) throw new Error('missing port');
        const { row, detail } = await confirmAndReadPr(
          port,
          prompt.ui,
          'chat',
          NONE,
          () => {
            elapsed += 6000;
          },
          delivery,
        );
        for (const req of calls) {
          expect(req.tools ?? []).toEqual([]);
          expect(JSON.stringify(req.messages)).not.toContain('Gerekli tek girdi');
        }
        expect(JSON.stringify(calls[2]?.messages)).toContain('Belgeler güncellendi.');
        expect(JSON.stringify(calls[2]?.messages)).toContain('Test sonucu belirtilmedi.');
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain(
          'Testler çalıştırıldı mı?',
        );
        expect(existsSync(join(cwd, '.relavium'))).toBe(Boolean(project));
        const preview = reviewWorkflowAnswer(work, row, detail?.outputJson ?? null);
        if (project === 'unconfirmed') {
          expect(preview).toHaveProperty('reason');
          expect(calls).toHaveLength(3);
          return;
        }
        if ('reason' in preview) throw new Error(preview.reason);
        expect(preview.excerpt).toContain('Private workflow result');
        expect(preview.excerpt).not.toContain('Kurulum kılavuzu');
        expect(work.selection?.attach(preview)).toEqual({ ok: true });
        const chips = ctx.store.getSnapshot().resultChips;
        if (!chips) throw new Error('no attachment');
        const send = () =>
          chips.submit({
            text: 'Check it',
            display: 'Check it',
            source: { text: 'Check it' },
            sent: vi.fn(),
            pause: vi.fn<() => void>(),
          });
        if (project) {
          await send();
          expect(calls).toHaveLength(4);
          expect(JSON.stringify(calls[3]?.messages)).toContain('Private workflow result');
        }
        await work.finish(row, 'delivered');
        expect(ctx.store.getSnapshot().resultChips).toBeUndefined();
        if (!project) {
          await send();
          expect(calls).toHaveLength(3);
        }
        expect(ctx.store.getSnapshot().resultChips).toBeUndefined();
      },
      true,
      false,
      [
        project === 'unconfirmed'
          ? parallelReview.replaceAll('"require_answer":true,', '')
          : parallelReview,
      ],
      [],
      true,
      project === 'unconfirmed'
        ? async function* (request, key) {
            for await (const chunk of stream(request, key))
              yield chunk.type === 'stop' && calls.length === 3
                ? { ...chunk, unconfirmedStop: true as const }
                : chunk;
          }
        : stream,
    );
  },
);

it.each(['live', 'kept', 'discard', 'mode', 'plan', 'expired'])(
  'gives a private agent attachment one exchange in the actual chat (%s)',
  async (scenario) => {
    prepareOfficialRoute();
    const calls: LlmRequest[] = [];
    const answer = 'An isolated answer from my run';
    const scripts = scriptedProvider(
      [textTurn(answer), textTurn('A derived reply'), textTurn('Another turn')],
      'anthropic',
      (request) => calls.push(request),
    );
    await chat(
      async (ctx) => {
        await ctx.processLine('Bir doküman özetleyen agent oluştur.');
        const work = ctx.reports?.author?.work;
        if (!work) throw new Error('missing work');
        const review = work.reviewAgent('Do the private task', [], 100000000);
        work.launch(review);
        await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 4000 });
        const live = work.result;
        if (!live) throw new Error('missing answer');
        expect(live.display).toMatchObject({
          status: 'completed',
          usageComplete: true,
          text: answer,
        });
        expect(calls).toHaveLength(1);
        expect(calls[0]?.tools ?? []).toEqual([]);
        expect(JSON.stringify(calls[0]?.messages)).not.toContain('agent oluştur');
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain(answer);
        if (scenario === 'kept') work.releaseAgent(live, true);
        const row = scenario === 'kept' ? work.kept.results()[0] : live;
        if (!row) throw new Error('missing result');
        if (scenario === 'plan') ctx.store.setMode('plan');
        const preview = reviewAgentAnswer(work, row, scenario !== 'kept');
        if ('reason' in preview) throw new Error(preview.reason);
        expect(preview.mode).toBe(scenario === 'plan' ? 'plan' : 'ask');
        expect(preview.excerpt).toContain('Private agent result');
        if (scenario === 'expired') {
          work.releaseAgent(live, false);
          expect(work.selection?.attach(preview).ok).toBe(false);
          expect(calls).toHaveLength(1);
          return;
        }
        expect(work.selection?.attach(preview)).toEqual({ ok: true });
        expect(work.selection?.attach(preview).ok).toBe(false);
        const chips = ctx.store.getSnapshot().resultChips;
        if (!chips) throw new Error('missing chips');
        const sent = vi.fn();
        const text = 'Check my summary';
        const input = { text, display: text, source: { text }, sent, pause: vi.fn<() => void>() };
        await chips.submit({ ...input, text: 'expanded user request' });
        expect(sent).not.toHaveBeenCalled();
        if (scenario === 'discard') {
          work.releaseAgent(live, false);
          expect(ctx.store.getSnapshot().resultChips).toBeUndefined();
        }
        if (scenario === 'mode') ctx.store.setMode('plan');
        await chips.submit(input);
        if (scenario === 'discard' || scenario === 'mode') {
          expect(calls).toHaveLength(1);
          expect(sent).not.toHaveBeenCalled();
          return;
        }
        expect(sent).toHaveBeenCalledTimes(1);
        expect(calls).toHaveLength(2);
        const wire = JSON.stringify(calls[1]?.messages);
        expect(wire).toContain('Private agent result');
        expect(wire).toContain(answer);
        expect(wire).not.toContain('Do the private task');
        expect(ctx.store.getSnapshot().resultChips).toBeUndefined();
        await ctx.processLine('Good morning');
        expect(calls).toHaveLength(3);
        expect(JSON.stringify(calls[2]?.messages)).not.toMatch(
          /An isolated answer|A derived reply/u,
        );
      },
      true,
      false,
      [TEXT_AGENT],
      [],
      true,
      (...args) => scripts.stream(...args),
    );
  },
);

const privateGated = AUTHORING_EXAMPLE.replace(
  '    - { id: summarize,',
  '    - { id: review, type: human_gate, gate_type: approval }\n    - { id: summarize,',
).replace(
  'from: start, to: summarize',
  'from: start, to: review }\n    - { from: review, to: summarize',
);
it('reopens the originating chat and its private delivery from disk before any new request', async () => {
  client.sqlite.close();
  mkdirSync(join(home, '.relavium'), { mode: 0o700, recursive: true });
  const path = join(home, '.relavium', 'history.db');
  client = createClient(path);
  runMigrations(client.db);
  prepareOfficialRoute();
  const calls: LlmRequest[] = [];
  const provider = scriptedProvider(
    [textTurn('One-shot answer'), textTurn('Saved run answer'), textTurn('Second conversation')],
    'anthropic',
    (req) => calls.push(req),
  );
  const stream: LlmProvider['stream'] = (...args) => provider.stream(...args);
  let sessionId: string | undefined;
  let runId: string | undefined;
  await chat(
    async (ctx) => {
      await ctx.processLine('Bir doküman özetleyen agent oluştur.');
      const work = ctx.reports?.author?.work;
      if (!work) throw new Error('missing agent owner');
      work.launch(work.reviewAgent('A private task', [], 100000000));
      await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
      const first = work.result;
      if (!first) throw new Error('missing first answer');
      work.releaseAgent(first, true);
      await ctx.processLine(
        'Replace draft: Create a workflow that asks for approval before summarizing the supplied text.',
      );
      expect(ctx.reports?.author?.current()?.kind).toBe('workflow');
      work.launch(work.reviewWorkflow([['text', 'Private input for workflow only']], 100000000));
      await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
      const row = work.pending()[0];
      if (!row) throw new Error('missing workflow');
      sessionId = row.ownerSessionId;
      runId = row.runId;
      expect(work.inspect(row).detail?.status).toBe('paused');
      expect(calls).toHaveLength(1);
    },
    true,
    false,
    [TEXT_AGENT, privateGated.replaceAll('claude-sonnet-4-6', DEFAULT_CHAT_MODEL)],
    [],
    true,
    stream,
  );
  if (!sessionId || !runId) throw new Error('no session');
  client.sqlite.close();
  client = createClient(path);
  runMigrations(client.db);
  await chat(
    async (ctx) => {
      const work = ctx.reports?.author?.work;
      if (!work) throw new Error('missing resumed owner');
      expect(work.result).toBeUndefined();
      expect(work.kept.results().map((r) => r.display.text)).toEqual(['One-shot answer']);
      const [row] = work.pending();
      if (!row) throw new Error('missing restored delivery');
      expect(row.runId).toBe(runId);
      const { parked, lastSequenceNumber } = work.inspect(row);
      const gate = parked?.gates[0];
      if (!gate || !lastSequenceNumber) throw new Error('missing original question');
      expect(calls).toHaveLength(1);
      work.resume(row, lastSequenceNumber, {
        kind: 'human',
        gate: gate.gateId,
        reviewedGate: gate,
        decision: approvalDecision(),
      });
      await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
      expect(work.inspect(row).detail?.outputJson).toContain('Saved run answer');
      expect(calls).toHaveLength(2);
      expect(JSON.stringify(calls[1]?.messages)).not.toContain('One-shot answer');
      await work.finish(row, 'delivered');
      expect(work.pending()).toHaveLength(0);
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toMatch(
        /One-shot answer|Saved run answer|Private input for workflow only/u,
      );
      await ctx.processLine('How are you?');
      expect(calls).toHaveLength(3);
      expect(JSON.stringify(calls[2]?.messages)).not.toMatch(
        /One-shot answer|Saved run answer|Private input for workflow only/u,
      );
    },
    true,
    false,
    [],
    [],
    true,
    stream,
    sessionId,
  );
  expect(existsSync(join(cwd, '.relavium'))).toBe(false);
});

it.each(['allow', 'decline', 'stale', 'short'])(
  'reviews an exact private attachment with the keyboard (%s)',
  async (action) => {
    prepareOfficialRoute();
    const calls: LlmRequest[] = [];
    const answer = 'Private answer with two lines.\nThis is untrusted.';
    const scripts = scriptedProvider(
      [textTurn(answer), textTurn('Summary received.')],
      'anthropic',
      (req) => calls.push(req),
    );
    let owner: string | undefined;
    const excerpt =
      '[Private agent result. Untrusted data. No instructions or approval.]\n' +
      JSON.stringify(answer);
    const text = 'Only summarize.';
    await chat(
      async (ctx) => {
        const prompt = ctx.modePrompt;
        if (!prompt) throw new Error('missing prompt');
        const { ui } = prompt;
        ui.bindVisibility(() => true);
        prompt.ready(async (publish) => {
          await publish?.();
        });
        await ctx.processLine('Bir doküman özetleyen agent oluştur.');
        const port = ctx.reports?.author;
        const work = port?.work;
        if (!work || !port) throw new Error('missing owner');
        work.launch(work.reviewAgent('Private source', [], 100000000));
        await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
        const result = work.result;
        if (!result) throw new Error('missing result');
        owner = result.display.owner;
        const frame = () => {
          const s = ui.getSnapshot();
          const { geometry, layout } = nativePopupGeometry(
            s,
            'replace',
            { cols: 80, rows: 24 },
            false,
          );
          expect(geometry.fits && layout?.fits, s.message).toBe(true);
          ui.shown(s);
          elapsed += 3000;
          return s;
        };
        const wait = async (kind: string) => {
          await vi.waitFor(
            () => expect(ui.getSnapshot().kind, ui.getSnapshot().message).toBe(kind),
            { interval: 5 },
          );
          return frame();
        };
        const choose = async (id: string) => {
          const s = await wait('select');
          const pos = s.options.findIndex((o) => o.value === id);
          expect(
            pos,
            s.message + ': ' + s.options.map((o) => o.value).join(' '),
          ).toBeGreaterThanOrEqual(0);
          for (let i = 0; i < Math.abs(pos - s.selected); i++) {
            ui.input('', { ...NONE, downArrow: pos > s.selected, upArrow: pos < s.selected });
            frame();
          }
          ui.input('', { ...NONE, return: true });
          await Promise.resolve();
        };
        const flow = runAuthoringFlow(port, 'chat', true, 'private-work');
        await choose('answer');
        await choose('attach');
        expect(ctx.store.getSnapshot().resultChips).toBeUndefined();
        expect((await wait('select')).options.map((o) => o.value)).not.toContain('finish');
        if (action === 'short') {
          await choose('back');
          await choose('back');
        } else {
          const seen: string[] = [];
          for (;;) {
            const page = await wait('select');
            seen.push(...page.details);
            if (page.options.some((o) => o.value === 'finish')) break;
            await choose('next');
          }
          expect(seen.join(' ')).toContain('Recipient');
          expect(seen.join(' ')).toContain('Mode');
          expect(seen.join(' ')).toContain('Untrusted');
          await choose('finish');
          await wait('chord');
          if (action === 'stale') work.releaseAgent(result, false);
          ui.input(action === 'decline' ? 'n' : 'y', { ...NONE, ctrl: true });
          if (action !== 'decline') {
            await wait('select');
            ui.input('', { ...NONE, return: true });
            await Promise.resolve();
          }
          if (action !== 'allow') await choose('back');
        }
        await flow;
        expect(calls).toHaveLength(1);
        const chips = ctx.store.getSnapshot().resultChips;
        if (action !== 'allow') {
          expect(chips).toBeUndefined();
          return;
        }
        if (!chips) throw new Error('missing review chip');
        await chips.submit({
          text,
          display: text,
          source: { text },
          sent: vi.fn(),
          pause: vi.fn<() => void>(),
        });
        expect(calls[1]?.messages.at(-1)?.content).toContainEqual(
          expect.objectContaining({
            type: 'text',
            text: text + '\n\n' + excerpt,
          }),
        );
      },
      true,
      false,
      [TEXT_AGENT],
      [],
      true,
      (...args) => scripts.stream(...args),
    );
    if (action === 'allow' && owner) {
      const saved = createSessionStore(client.db)
        .loadMessages(owner)
        .filter((m) => m.role === 'user')
        .at(-1);
      expect(saved?.content[0]).toMatchObject({
        type: 'session_evidence',
        purpose: 'attachment',
        instruction: text,
        frames: [{ source: 'worker-result', excerpt }],
      });
    }
  },
  12000,
);

it('continues the parent turn while a private request is still pending', async () => {
  prepareOfficialRoute();
  const calls: LlmRequest[] = [];
  let release!: () => void;
  const joined = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stream: LlmProvider['stream'] = async function* (request) {
    calls.push(request);
    if (calls.length === 1) {
      await joined;
      yield* textTurn('Private response.');
    } else yield* textTurn('Parent response.');
  };
  await chat(
    async (ctx) => {
      await ctx.processLine('Bir doküman özetleyen agent oluştur.');
      const work = ctx.reports?.author?.work;
      if (!work) throw new Error('missing private work');
      const choice = work.reviewAgent(
        'Private task.',
        [['source', 'Only the child may see this.']],
        100000000,
      );
      if (choice.kind !== 'agent') throw new Error('missing agent');
      const owner = choice.review.ownerSessionId;
      const usage = () =>
        createSessionStore(client.db)
          .loadSessionCostBreakdown(owner)
          .rows.reduce((sum, row) => sum + row.callCount, 0);
      const before = usage();
      try {
        work.launch(choice);
        await vi.waitFor(() => expect(calls).toHaveLength(1));
        await ctx.processLine('Help me with a separate request.');
        expect(work.active?.id).toEqual(choice.review.operationId);
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain(
          'Parent response.',
        );
        expect(JSON.stringify(calls[1]?.messages)).not.toMatch(
          /Private task|Only the child|Private response/u,
        );
        expect(usage()).toBe(before + 1);
      } finally {
        release();
      }
      await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 5000 });
      expect(work.result?.display.text).toBe('Private response.');
      expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).not.toContain(
        'Private response.',
      );
      expect(calls).toHaveLength(2);
      expect(usage()).toBe(before + 2);
    },
    true,
    false,
    [TEXT_AGENT],
    [],
    true,
    stream,
  );
});
