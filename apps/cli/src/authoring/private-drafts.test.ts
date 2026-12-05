import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as preflight from './preflight.js';
import { generatePrivateDraft, preparePrivateDraft } from './private-drafts.js';
import type { DraftHostOptions } from './draft.js';
import { draftDestination, renameDraft } from './draft.js';

const agent = `id: summary
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Summarize text only.
tools: []
`;

describe('private draft preview', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-private-preview-'));
    vi.spyOn(preflight, 'withAuthoringFacts').mockImplementation((_home, action) =>
      action({
        unwired: [],
        catalog: (model, provider) =>
          model === 'claude-sonnet-4-6' && provider === 'anthropic'
            ? {
                tools: true,
                streaming: true,
                parallelToolCalls: true,
                vision: false,
                promptCache: false,
                reasoning: false,
                media: {
                  input: { image: false, audio: false, video: false, document: false },
                  outputCombinations: [],
                },
              }
            : undefined,
      }),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(home, { recursive: true, force: true });
  });
  const options = () => ({
    home,
    parentGrants: () => new Set<string>(),
    assertAdmitting: () => undefined,
  });

  it('validates without a project or provider and forbids converting private preview into a project save', () => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    const prepared = preparePrivateDraft('agent', agent, { ...options(), generate });
    expect(generate).not.toHaveBeenCalled();
    expect(prepared.draft).toMatchObject({ kind: 'agent', reviewOnly: true, generated: true });
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    expect(() => draftDestination(prepared.draft, { home, cwd })).toThrow(/review only/);
    expect(() => renameDraft(prepared.draft, 'Another', { home, cwd })).toThrow(/private preview/);
    expect(existsSync(join(home, '.relavium'))).toBe(false);
    expect(existsSync(join(cwd, '.relavium'))).toBe(false);
  });

  it('uses only the explicit request and selected kind; correction does not echo invalid output', async () => {
    const generate = vi
      .fn<NonNullable<DraftHostOptions['generate']>>()
      .mockResolvedValueOnce({
        kind: 'completed',
        stopReason: 'stop',
        text: 'invalid untrusted result',
        content: [],
        usage: { input: 1, output: 1 },
      })
      .mockResolvedValueOnce({
        kind: 'completed',
        stopReason: 'stop',
        text: agent,
        content: [],
        usage: { input: 1, output: 1 },
      });
    const result = await generatePrivateDraft(
      'agent',
      'Summarize text',
      {
        ...options(),
        generate,
        route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
      },
      new AbortController().signal,
    );
    expect(result.draft.kind).toBe('agent');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(JSON.parse(generate.mock.calls[0]?.[0].user ?? '{}')).toEqual({
      kind: 'agent',
      request: 'Summarize text',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      correction: '',
    });
    expect(generate.mock.calls[1]?.[0].user).not.toContain('invalid untrusted result');
  });
});
