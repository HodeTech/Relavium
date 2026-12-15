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
import { chatCommand, type ChatDriveContext } from './chat.js';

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
): Promise<void> {
  const requests: LlmRequest[] = [];
  const { io } = captureIo();
  let id = 0;
  let generatedCount = 0;
  const provider: LlmProvider = {
    ...scriptedProvider(scripts, 'anthropic', (request) => requests.push(request)),
    generate: async (request) => {
      requests.push(request);
      const reply = drafts[generatedCount++];
      if (reply === undefined) throw new Error('unexpected draft generation');
      return {
        content: [{ type: 'text', text: await reply }],
        stopReason: 'stop',
        raw: undefined,
        usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
      };
    },
  };
  await chatCommand(
    { agent: undefined },
    {
      ...inertTerminal,
      io: { ...io, stdoutIsTty: interactive, stdinIsTty: interactive },
      global: { cwd, json, color: false, configPath: undefined, verbosity: 'normal' },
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
      uuid: () => `direct-authoring-${String(id++)}`,
      drive: async (ctx) => {
        const off = observeEvents
          ? ctx.handle.subscribe((event) => ctx.store.apply(event))
          : undefined;
        try {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          await body(ctx, requests);
          return { kind: 'exit' };
        } finally {
          off?.();
        }
      },
    },
  );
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
