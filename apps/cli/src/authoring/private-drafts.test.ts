import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHORING_EXAMPLE, parseWorkflow } from '@relavium/core';
import { PRIVATE_WORKFLOW_GUIDE } from './private-workflow-guide.js';
import { DbOpenError } from '@relavium/db';
import Database from 'better-sqlite3';
import { DrizzleError } from 'drizzle-orm';
import { observeTurn } from '../diagnostics/source.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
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
        maxOutputTokens: () => 1024,
        verifiedTextChatRoute: (provider, model) =>
          (provider === 'anthropic' && ['claude-sonnet-4-6', 'claude-haiku-4-5'].includes(model)) ||
          (provider === 'openai' && model === 'gpt-4.1'),
        catalog: (model, provider) =>
          (provider === 'anthropic' && ['claude-sonnet-4-6', 'claude-haiku-4-5'].includes(model)) ||
          (provider === 'openai' && model === 'gpt-4.1')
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

  it('accepts both guide patterns through the real parser and private policy', () => {
    const { workflow } = parseWorkflow(AUTHORING_EXAMPLE);
    const guide = PRIVATE_WORKFLOW_GUIDE;
    const approval = {
      nodes: [
        { id: 'start', type: 'input' },
        { id: 'step', type: 'agent', agent_ref: 'writer', prompt_template: '{{inputs.text}}' },
        guide.approvalNode,
        { id: 'result', type: 'output' },
      ],
      edges: [
        { from: 'start', to: 'step' },
        { from: 'step', to: 'review' },
        { from: 'review', to: 'result' },
      ],
    };
    for (const graph of [guide.parallelGraph, approval]) {
      const text = JSON.stringify({ schema_version: '1.0', workflow: { ...workflow, ...graph } });
      const candidate = preparePrivateDraft('workflow', text, options());
      if (graph === guide.parallelGraph)
        expect(
          parseWorkflow(candidate.draft.content)
            .workflow.nodes.filter((node) => node.type === 'agent' && node.require_answer)
            .map((node) => node.id),
        ).toEqual(['first', 'second', 'report']);
      expect(
        parseWorkflow(candidate.draft.content).workflow.nodes.map((node) => node.type),
      ).toEqual(graph.nodes.map((node) => node.type));
      expect(candidate.draft.tools).toEqual([]);
    }
  });

  it.each([
    ['invalid node id', 'workflow', AUTHORING_EXAMPLE.replaceAll('summarize,', 'invalid_özel,')],
    ['bad syntax', 'workflow', 'workflow: ['],
    [
      'missing reference',
      'workflow',
      AUTHORING_EXAMPLE.replace('agent_ref: writer', 'agent_ref: missing'),
    ],
    ['effectful tool', 'workflow', AUTHORING_EXAMPLE.replace('tools: []', 'tools: [write_file]')],
    ['secret input', 'workflow', AUTHORING_EXAMPLE.replace('type: string', 'type: secret')],
    ['unknown route', 'agent', agent.replace('claude-sonnet-4-6', 'unknown-model')],
    ['wider grant', 'agent', agent.replace('tools: []', 'tools: [read_file]')],
    ['unknown tool', 'agent', agent.replace('tools: []', 'tools: [unknown_tool]')],
  ] as const)('never issues a candidate for %s after the correction', async (label, kind, text) => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue({
      kind: 'completed',
      stopReason: 'stop',
      text,
      usage: { input: 100, output: 45 },
      content: [],
    });
    const start = vi.fn();
    await expect(
      generatePrivateDraft(
        kind,
        'Review the supplied text',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        },
        new AbortController().signal,
      ).then(start),
    ).rejects.toThrow(/two attempts/);
    expect(generate).toHaveBeenCalledTimes(2);
    if (label === 'invalid node id') {
      const retry = generate.mock.calls[1]?.[0].user;
      expect(retry).toContain('lowercase ASCII letters');
      expect(retry).not.toContain('invalid_özel');
    }
    expect(start).not.toHaveBeenCalled();
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('screens recognized credentials in the definition itself before local validation', () => {
    const source = agent.replace(
      'Summarize text only.',
      'https://example.invalid/?client_secret=synthetic-example',
    );
    vi.mocked(preflight.withAuthoringFacts).mockClear();
    expect(() => preparePrivateDraft('agent', source, options())).toThrow(/credential-shaped/);
    expect(preflight.withAuthoringFacts).not.toHaveBeenCalled();
    expect(existsSync(join(home, '.relavium'))).toBe(false);
  });

  it('preserves existing deterministic value-free output-ceiling advisories for review', () => {
    const prepared = preparePrivateDraft('agent', agent + 'max_tokens: 2048\n', options());
    expect(prepared.draft.notices).toEqual([
      'warning: max_tokens: The requested maximum exceeds a known route ceiling (1024 tokens). The runtime clamps per route.\n',
    ]);
    expect(prepared.draft.notices.join(' ')).not.toContain('Summarize text only.');
  });

  recordingCase(
    'counts private draft candidates once across correction, exhaustion and truncation',
    async () => {
      const candidate = (
        text: string,
        stopReason: 'stop' | 'length' | 'content_filter' | 'error' = 'stop',
      ) => ({
        kind: 'completed' as const,
        stopReason,
        text,
        content: [],
        usage: { input: 1, output: 1 },
      });
      const request = (
        kind: 'agent' | 'workflow',
        generate: NonNullable<DraftHostOptions['generate']>,
      ) =>
        generatePrivateDraft(
          kind,
          'Summarize text',
          {
            ...options(),
            generate,
            route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
          },
          new AbortController().signal,
        );
      await verifyRecording(
        [
          'validation_failed',
          'validation_failed',
          'validation_failed',
          'validation_failed',
          'provider_filter',
          'provider_failed',
        ],
        async () => {
          const corrected = await request(
            'agent',
            vi
              .fn<NonNullable<DraftHostOptions['generate']>>()
              .mockResolvedValueOnce(candidate('PRIVATE_INVALID'))
              .mockResolvedValueOnce(candidate(agent)),
          );
          expect(corrected.draft.kind).toBe('agent');

          await expect(
            request('workflow', () => Promise.resolve(candidate('PRIVATE_INVALID'))),
          ).rejects.toThrow('in two attempts');

          await expect(
            request('agent', () => Promise.resolve(candidate('PRIVATE_PARTIAL', 'length'))),
          ).rejects.toThrow('incomplete');
          // Normalized failed stops have already been counted by the provider observer.
          for (const stop of ['content_filter', 'error'] as const) {
            await expect(
              request('agent', () => {
                observeTurn().onTurnFailure?.({
                  kind: 'provider',
                  operation: Symbol(),
                  attempt: 1,
                  occurrence: 1,
                  reason: stop === 'error' ? 'unknown' : stop,
                  delivery: 'received',
                });
                return Promise.resolve(candidate('PRIVATE_FILTERED', stop));
              }),
            ).rejects.toThrow('incomplete');
          }
        },
      );
    },
  );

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
      allowedTools: [],
      identifier:
        'Use a short English id such as text-writer. Only lowercase ASCII letters, digits and single hyphens. Use the requested language for system_prompt.',
      schemaExample: {
        id: 'short-summary',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        system_prompt: 'Write a concise summary of the supplied text.',
        tools: [],
      },
      correction: '',
    });
    expect(generate.mock.calls[1]?.[0].user).not.toContain('invalid untrusted result');
    expect(JSON.parse(generate.mock.calls[1]?.[0].user ?? '{}')).toMatchObject({
      correction:
        'The agent definition used unsupported fields or an incorrect top-level structure. Use the example mapping.',
    });
  });

  it('diagnoses invalid standalone agent fields and keeps arbitrary rejected keys out of correction and final errors', async () => {
    const invalid = `id: invalid_id
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Summarize text.
tools: []
unexpected-rejected-key: DO_NOT_ECHO
`;
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue({
      kind: 'completed',
      stopReason: 'stop',
      text: invalid,
      content: [],
      usage: { input: 1, output: 1 },
    });
    const result = generatePrivateDraft(
      'agent',
      'Summarize text',
      {
        ...options(),
        generate,
        route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
      },
      new AbortController().signal,
    );
    await expect(result).rejects.toThrow(/failed validation for: id/);
    await expect(result).rejects.not.toThrow(/unexpected-rejected-key|DO_NOT_ECHO/);
    expect(generate).toHaveBeenCalledTimes(2);
    const retry = generate.mock.calls[1]?.[0].user ?? '{}';
    expect(JSON.parse(retry)).toMatchObject({
      correction:
        'The agent definition failed validation for: id. Use an id like short-summary with lowercase ASCII letters, digits and single hyphens. Keep the requested language for system_prompt.',
    });
    expect(retry).not.toMatch(/unexpected-rejected-key|DO_NOT_ECHO/);
  });

  it('explains a missing empty tool grant, then accepts the corrected agent without widening it', async () => {
    const resultFor = (text: string) => ({
      kind: 'completed' as const,
      stopReason: 'stop' as const,
      text,
      content: [],
      usage: { input: 1, output: 1 },
    });
    const generate = vi
      .fn<NonNullable<DraftHostOptions['generate']>>()
      .mockResolvedValueOnce(resultFor(agent.replace('tools: []', '')))
      .mockResolvedValueOnce(
        resultFor(
          JSON.stringify({
            id: 'summary',
            provider: 'anthropic',
            model: 'claude-sonnet-4-6',
            system_prompt: 'Summarize text only.\nWrite in Turkish.',
            tools: [],
          }),
        ),
      );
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
    expect(result.draft).toMatchObject({ kind: 'agent', tools: [] });
    expect(JSON.parse(generate.mock.calls[1]?.[0].user ?? '{}')).toMatchObject({
      correction:
        'The draft omitted an explicit empty tool list or requested tools. Declare tools: [] on every agent.',
    });
  });

  it.each([
    ['agent', agent.replace('claude-sonnet-4-6', 'claude-haiku-4-5')],
    [
      'agent',
      agent
        .replace('provider: anthropic', 'provider: openai')
        .replace('claude-sonnet-4-6', 'gpt-4.1'),
    ],
    ['agent', agent + 'fallback_chain:\n  - {provider: openai, model: gpt-4.1, max_attempts: 1}\n'],
    [
      'workflow',
      `schema_version: '1.0'
workflow:
  id: review
  agents:
    - id: summary
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Summarize text only.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: main, type: agent, agent_ref: summary, model: claude-haiku-4-5 }
    - { id: out, type: output }
  edges:
    - { from: start, to: main }
    - { from: main, to: out }
`,
    ],
  ] as const)(
    'refuses generated alternate routes but admits explicitly authored verified %s routes',
    async (kind, text) => {
      expect(() => preparePrivateDraft(kind, text, options())).not.toThrow();
      const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue({
        kind: 'completed',
        stopReason: 'stop',
        text,
        content: [],
        usage: { input: 1, output: 1 },
      });
      await expect(
        generatePrivateDraft(
          kind,
          'Summarize text',
          {
            ...options(),
            generate,
            route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
          },
          new AbortController().signal,
        ),
      ).rejects.toThrow(/different model or provider/);
      expect(generate).toHaveBeenCalledTimes(2);
      if (kind === 'workflow') {
        const project = await generatePrivateDraft(
          kind,
          'Create a project workflow using the specified models',
          {
            ...options(),
            generate,
            route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
          },
          new AbortController().signal,
          true,
        );
        expect(project.draft.tools).toEqual([]);
        expect(project.draft.routes).toHaveLength(2);
      }
    },
  );

  it('refuses an unverified selected route before charging any auxiliary request', async () => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    await expect(
      generatePrivateDraft(
        'agent',
        'Summarize text',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model: 'unverified-model' }),
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/\/models/);
    expect(generate).not.toHaveBeenCalled();
  });

  it('refuses a credential-shaped synthetic request before generation using the CLI redaction floor', async () => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    await expect(
      generatePrivateDraft(
        'agent',
        'Create an agent. Example: https://example.invalid/?api_ key=opaque-test-value',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/Remove recognized credential values/);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    new DbOpenError('open_failed', 'synthetic private failure', '/synthetic-private-path'),
    new Database.SqliteError('synthetic private failure', 'SQLITE_BUSY'),
    new DrizzleError({
      cause: new Database.SqliteError('synthetic private failure', 'SQLITE_IOERR_READ'),
    }),
  ])('refuses a known local metadata read failure without provider egress', async (failure) => {
    vi.mocked(preflight.withAuthoringFacts).mockImplementation(() => {
      throw failure;
    });
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    await expect(
      generatePrivateDraft(
        'agent',
        'Summarize text',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      code: 'invalid_invocation',
      message:
        'Local authoring could not read model metadata. Check local catalog access and retry.',
      cause: failure,
    });
    expect(generate).not.toHaveBeenCalled();
  });

  it('does not pay for a correction when local metadata becomes unreadable after generation', async () => {
    const failure = new DbOpenError('open_failed', 'synthetic private failure', '/synthetic-path');
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockImplementation(() => {
      vi.mocked(preflight.withAuthoringFacts).mockImplementation(() => {
        throw failure;
      });
      return Promise.resolve({
        kind: 'completed',
        stopReason: 'stop',
        text: agent,
        content: [],
        usage: { input: 1, output: 1 },
      });
    });
    await expect(
      generatePrivateDraft(
        'agent',
        'Summarize text',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      code: 'invalid_invocation',
      cause: failure,
    });
    expect(generate).toHaveBeenCalledOnce();
  });

  it('preserves unexpected metadata and auxiliary faults rather than treating them as refusals', async () => {
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>();
    const args = {
      ...options(),
      generate,
      route: () => ({ provider: 'anthropic' as const, model: 'claude-sonnet-4-6' }),
    };
    const signal = new AbortController().signal;
    const unexpected = new Error('synthetic programming fault');
    vi.mocked(preflight.withAuthoringFacts).mockImplementationOnce(() => {
      throw unexpected;
    });
    await expect(generatePrivateDraft('agent', 'Summarize text', args, signal)).rejects.toBe(
      unexpected,
    );
    expect(generate).not.toHaveBeenCalled();
    const accounting = new Error('synthetic money durability failure');
    generate.mockRejectedValueOnce(accounting);
    await expect(generatePrivateDraft('agent', 'Summarize text', args, signal)).rejects.toBe(
      accounting,
    );
    expect(generate).toHaveBeenCalledOnce();
  });

  it('does not accept late output after the current route changes during generation', async () => {
    let model = 'claude-sonnet-4-6';
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockImplementation(() => {
      model = 'claude-haiku-4-5';
      return Promise.resolve({
        kind: 'completed',
        stopReason: 'stop',
        text: agent,
        content: [],
        usage: { input: 1, output: 1 },
      });
    });
    await expect(
      generatePrivateDraft(
        'agent',
        'Summarize text',
        {
          ...options(),
          generate,
          route: () => ({ provider: 'anthropic', model }),
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/\/models/);
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
