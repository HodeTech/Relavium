import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProviderResolver, KNOWN_PROVIDERS } from '../engine/providers.js';
import type { ArtifactDraft, DraftHostOptions } from './draft.js';
import { canTestDraft, testDraftOnText } from './draft-sample.js';
import { preparePrivateDraft } from './private-drafts.js';

const model = 'claude-haiku-5-5';
const source = `id: summary
provider: anthropic
model: ${model}
system_prompt: Summarize supplied text.
tools: []
`;
const usage = { input: 25, output: 7 };
const completed = {
  kind: 'completed' as const,
  stopReason: 'stop',
  text: 'Concise summary.',
  content: [{ type: 'text' as const, text: 'Concise summary.' }],
  usage,
};

describe('an isolated sample evaluation of a reviewed agent draft', () => {
  let home: string;
  let draft: ArtifactDraft;
  let generate: ReturnType<typeof vi.fn<NonNullable<DraftHostOptions['generate']>>>;
  let options: DraftHostOptions;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-test-draft-sample-'));
    generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue(completed);
    options = {
      cwd: home,
      home,
      providers: {
        ...createProviderResolver({}),
        keyFor: () => {
          throw new Error('Key access is not part of local sample qualification.');
        },
      },
      route: () => ({ provider: 'anthropic', model }),
      canSave: () => true,
      generate,
    };
    draft = preparePrivateDraft('agent', source, {
      ...options,
      parentGrants: () => new Set<string>(),
      assertAdmitting: () => undefined,
    }).draft;
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  const signal = (): AbortSignal => new AbortController().signal;

  it('qualifies without egress, then submits exactly the reviewed guidance and sample once', async () => {
    expect(canTestDraft(draft, options)).toBe(true);
    expect(generate).not.toHaveBeenCalled();
    const sample = '  A supplied sample.\nSecond line.  ';
    const abort = signal();
    expect(await testDraftOnText(draft, sample, options, abort)).toEqual({
      kind: 'completed',
      text: 'Concise summary.',
      usage,
    });
    expect(generate).toHaveBeenCalledExactlyOnceWith({
      prompt: 'draft-sample',
      model,
      maxOutputTokens: 4096,
      signal: abort,
      user: JSON.stringify({ agentPrompt: 'Summarize supplied text.', sample }),
    });
    expect(readdirSync(home)).toEqual([]);
  });

  it('refuses noncanonical, non-private, tool-bearing or semantically wider definitions without egress', async () => {
    for (const candidate of [
      { ...draft, content: draft.content + '\n' },
      { ...draft, generated: false },
      { ...draft, kind: 'workflow' as const },
      { ...draft, tools: ['read_file'] },
      { ...draft, content: draft.content.replace('tools: []', 'tools: [read_file]') },
      ...['temperature: 0\n', 'fallback_chain: []\n', 'mcp_servers: []\n', 'max_tokens: 64\n'].map(
        (extra) =>
          preparePrivateDraft('agent', source + extra, {
            ...options,
            parentGrants: () => new Set<string>(),
            assertAdmitting: () => undefined,
          }).draft,
      ),
    ]) {
      expect(canTestDraft(candidate, options)).toBe(false);
      await expect(testDraftOnText(candidate, 'sample', options, signal())).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
    }
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses Plan, changed selected route and a nonofficial or unverifiable adapter', async () => {
    const official = createProviderResolver({});
    for (const changed of [
      { ...options, canSave: () => false },
      { ...options, route: () => ({ provider: 'anthropic' as const, model: 'claude-sonnet-4-6' }) },
      { ...options, providers: { ...official, endpointKind: () => 'custom' as const } },
      {
        ...options,
        providers: { resolveProvider: official.resolveProvider, keyFor: official.keyFor },
      },
    ]) {
      expect(canTestDraft(draft, changed)).toBe(false);
      await expect(testDraftOnText(draft, 'sample', changed, signal())).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
    }
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses a contradictory generative catalog surface even for a shipped text model', async () => {
    const client = createClient(join(home, '.relavium', 'history.db'));
    try {
      runMigrations(client.db);
      const deps = { uuid: randomUUID, now: Date.now };
      const providerId = createProviderStore(client.db, deps).upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
      }).id;
      createModelCatalogStore(client.db, deps).upsert({
        providerId,
        modelId: model,
        displayName: model,
        capabilities: {},
        mediaSurface: 'generative',
      });
      expect(canTestDraft(draft, options)).toBe(false);
      await expect(testDraftOnText(draft, 'sample', options, signal())).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
      expect(generate).not.toHaveBeenCalled();
    } finally {
      client.sqlite.close();
    }
  });

  it.each(['', '   ', 'x'.repeat(4097), 'https://example.invalid/?api_ key=synthetic-value'])(
    'refuses invalid or credential-shaped sample text without egress',
    async (sample) => {
      await expect(testDraftOnText(draft, sample, options, signal())).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it('keeps a cancelled or late changed-route result from being delivered', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await testDraftOnText(draft, 'sample', options, controller.signal)).toEqual({
      kind: 'cancelled',
    });
    expect(generate).not.toHaveBeenCalled();
    const during = new AbortController();
    generate.mockImplementationOnce(() => {
      during.abort();
      return Promise.resolve(completed);
    });
    expect(await testDraftOnText(draft, 'sample', options, during.signal)).toEqual({
      kind: 'cancelled',
    });
    let selected = model;
    const changing: DraftHostOptions = {
      ...options,
      route: () => ({ provider: 'anthropic', model: selected }),
    };
    generate.mockImplementationOnce(() => {
      selected = 'claude-sonnet-4-6';
      return Promise.resolve(completed);
    });
    await expect(testDraftOnText(draft, 'sample', changing, signal())).rejects.toMatchObject({
      code: 'invalid_invocation',
    });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    { kind: 'budget' as const },
    { kind: 'busy' as const },
    { kind: 'failed' as const, message: 'synthetic provider diagnostic' },
    { ...completed, stopReason: 'max_tokens' },
    { ...completed, text: 'x'.repeat(48_001) },
  ])('refuses an incomplete or unavailable result without correction or retry', async (result) => {
    generate.mockResolvedValueOnce(result);
    const work = testDraftOnText(draft, 'sample', options, signal());
    await expect(work).rejects.toMatchObject({ code: 'invalid_invocation' });
    await expect(work).rejects.not.toThrow(/synthetic provider diagnostic/);
    expect(generate).toHaveBeenCalledOnce();
  });

  it('does not swallow an auxiliary accounting fault even during cancellation', async () => {
    const controller = new AbortController();
    const fault = new Error('synthetic accounting failure');
    generate.mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(fault);
    });
    await expect(testDraftOnText(draft, 'sample', options, controller.signal)).rejects.toBe(fault);
  });
});
