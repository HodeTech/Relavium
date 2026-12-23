import { MEDIA_GEN_SUBMIT_TIMEOUT_MS } from '@relavium/shared';
import type { Agent, ContentPart, OutputModality, ReasoningEffort } from '@relavium/shared';
import { LlmProviderError, UnsupportedCapabilityError, makeLlmError } from '@relavium/llm';
import type {
  CapabilityFlags,
  LlmProvider,
  LlmRequest,
  MediaGenRequest,
  MediaGenResult,
  MediaJobStatus,
  ProviderId,
  PricingOverlay,
  StreamChunk,
} from '@relavium/llm';
import { describe, expect, it, vi } from 'vitest';

import {
  createWorkflowContextProjection,
  ownSecretInputNames,
} from '../interpolation/provenance.js';
import type { AgentPlanConfig, PlanVertex } from '../run-plan.js';
import { BUILTIN_TOOLS } from '../tools/builtins.js';
import { delegateAvailable } from '../tools/delegates.js';
import { ToolArgsInvalidError, ToolPolicyError } from '../tools/errors.js';
import { createToolRegistry } from '../tools/registry.js';
import type {
  ToolCallPart,
  ToolDispatchContext,
  ToolHost,
  ToolRegistry,
  ToolResultPart,
} from '../tools/types.js';
import { markUntrusted } from '../tools/untrusted.js';
import {
  buildMediaUnitsEstimate,
  createAgentNodeExecutor,
  DEFAULT_MEDIA_UNIT_ESTIMATE,
  generativeUnits,
  type AgentRunnerDeps,
} from './agent-runner.js';
import { BudgetExceededError, BudgetPauseError, BudgetGovernor } from './budget-governor.js';
import type { NodeExecContext, NodeStreamEvent, NodePreparationContext } from './node-executor.js';
import { createDispatchingNodeExecutor } from './node-handlers/dispatcher.js';
import type { PreEgressInfo } from './agent-turn.js';
import { parseWorkflow } from '../parser.js';
import {
  createInMemoryHost,
  createInMemoryEffectJournalStore,
  InMemoryRunStore,
} from './execution-host.js';
import { WorkflowEngine } from './engine.js';
import type { RunEvent } from '@relavium/shared';

const CAPS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: false,
  promptCache: false,
  reasoning: true,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
  },
};

async function* streamOf(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  await Promise.resolve();
  for (const c of chunks) yield c;
}

function provider(chunks: StreamChunk[], id: ProviderId = 'anthropic'): LlmProvider {
  return {
    id,
    supports: CAPS,
    generate: () => {
      throw new Error('unused');
    },
    stream: () => streamOf(chunks),
  };
}

const STOP: StreamChunk = {
  type: 'stop',
  stopReason: 'stop',
  usage: { kind: 'complete', usage: { inputTokens: 3, outputTokens: 2 } },
};

const AGENT: Agent = {
  id: 'summarizer',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'You summarize.',
};

describe('authored output-schema current-request admission (ADR-0096)', () => {
  it.each([
    { descriptionChars: 0, cap: 1000, allowed: true },
    { descriptionChars: 40_000, cap: 100_000, allowed: true },
    { descriptionChars: 40_000, cap: 1000, allowed: false },
  ])('prices schema input before egress ($descriptionChars chars, cap $cap)', async (testCase) => {
    const schema = {
      type: 'object',
      description: 'x'.repeat(testCase.descriptionChars),
      properties: {},
      additionalProperties: false,
      required: [],
    };
    const workflow = parseWorkflow(
      JSON.stringify({
        schema_version: '1.0',
        workflow: {
          id: 'schema-admission',
          budget: { max_cost_microcents: testCase.cap, on_exceed: 'fail' },
          agents: [{ ...AGENT, system_prompt: 's' }],
          nodes: [
            {
              id: 'work',
              type: 'agent',
              agent_ref: AGENT.id,
              prompt_template: 'hi',
              max_tokens: 1,
              output_schema: schema,
            },
          ],
          edges: [],
        },
      }),
    );
    const resolvePrice: PricingOverlay = new Map([
      [
        AGENT.model,
        {
          provider: 'anthropic',
          nativeId: AGENT.model,
          displayName: AGENT.model,
          contextWindowTokens: 1_000_000,
          maxOutputTokens: 128_000,
          inputPerMtokMicrocents: 1_000_000,
          outputPerMtokMicrocents: 1_000_000,
          cachedInputPerMtokMicrocents: 1_000_000,
        },
      ],
    ]);
    const requests: LlmRequest[] = [];
    const source = provider([{ type: 'text_delta', text: '{}' }, STOP]);
    const p: LlmProvider = {
      ...source,
      stream: (req, key) => {
        requests.push(req);
        return source.stream(req, key);
      },
    };
    const runner = createAgentNodeExecutor(deps(p, { resolvePrice }));
    const infos: PreEgressInfo[] = [];
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      resolvePrice,
      executor: {
        execute: (ctx) => {
          const preEgress = ctx.preEgress;
          return runner.execute({
            ...ctx,
            preEgress: (info) => {
              infos.push(info);
              return preEgress?.(info);
            },
          });
        },
      },
    });
    const events: RunEvent[] = [];
    for await (const event of engine.start({ workflow }).events) events.push(event);
    expect(infos).toHaveLength(1);
    expect(infos[0]?.inputTokensEstimate).toBeGreaterThanOrEqual(
      Math.ceil(JSON.stringify(schema).length / 4),
    );
    expect(requests).toHaveLength(testCase.allowed ? 1 : 0);
    expect(events.at(-1)?.type).toBe(testCase.allowed ? 'run:completed' : 'run:failed');
    if (testCase.allowed) {
      expect(requests[0]?.responseFormat).toMatchObject({ type: 'json', schema });
    } else {
      const terminal = events.at(-1);
      expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('budget_exceeded');
    }
  });
});

function stubRegistry(): ToolRegistry {
  return {
    has: () => true,
    list: () => [],
    dispatch: (call: ToolCallPart) => {
      const result: ToolResultPart = { type: 'tool_result', toolCallId: call.id, result: 'OK' };
      return Promise.resolve({
        output: 'OK',
        mediaAttachments: markUntrusted([]),
        toolResult: markUntrusted(result),
        truncated: false,
        events: {
          call: { toolId: call.name, toolInput: {} },
          result: { toolId: call.name, success: true, outputSummary: 'OK' },
        },
      });
    },
  };
}

function deps(p: LlmProvider, overrides: Partial<AgentRunnerDeps> = {}): AgentRunnerDeps {
  return {
    resolveProvider: (id) => (id === 'anthropic' ? p : undefined),
    registry: stubRegistry(),
    tools: [],
    keyFor: () => 'k',
    sleep: () => Promise.resolve(),
    now: () => 1,
    ...overrides,
  };
}

type AgentNodeT = AgentPlanConfig['node'];

function agentNode(overrides: Partial<AgentNodeT> = {}): AgentNodeT {
  return {
    id: 'n1',
    type: 'agent',
    agent_ref: 'summarizer',
    prompt_template: 'Summarize: {{inputs.text}}',
    ...overrides,
  };
}

function vertexFor(config: AgentPlanConfig): PlanVertex {
  return {
    id: 'n1',
    type: 'agent',
    dependencies: [],
    dependents: [],
    ancestors: [],
    inputSites: [],
    config,
  };
}

/** The common vertex: a resolved agent + a prompt referencing `{{inputs.text}}`. */
function agentVertex(): PlanVertex {
  return vertexFor({ kind: 'agent', node: agentNode(), resolvedAgent: AGENT });
}

const DEFAULT_INPUTS: Record<string, unknown> = { text: 'hi' };

const NO_OUTPUTS: ReadonlyMap<string, unknown> = new Map();

function ctxFor(
  vertex: PlanVertex,
  inputs: Record<string, unknown> = DEFAULT_INPUTS,
  runOutputs: ReadonlyMap<string, unknown> = NO_OUTPUTS,
  ctxValues: Record<string, string> = {},
): {
  ctx: NodeExecContext;
  events: NodeStreamEvent[];
} {
  const events: NodeStreamEvent[] = [];
  return {
    events,
    ctx: {
      vertex,
      runOutputs,
      inputs,
      ctx: createWorkflowContextProjection({
        values: ctxValues,
        deniedKeys: [],
        orderedKeys: Object.keys(ctxValues),
      }),
      secretInputNames: ownSecretInputNames([]).secretInputNames,
      toolPolicy: {},
      emit: (e) => events.push(e),
      signal: {
        aborted: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      attemptNumber: 1,
    },
  };
}

/** A provider that records the request it received (for asserting assembly/precedence). `supports`
 *  defaults to CAPS; pass an override to exercise the capability pre-skip (e.g. output combinations). */
function reqCapturingProvider(supports: CapabilityFlags = CAPS): {
  provider: LlmProvider;
  req: () => LlmRequest | undefined;
} {
  let captured: LlmRequest | undefined;
  const p: LlmProvider = {
    id: 'anthropic',
    supports,
    // A media-output turn routes to generate() (1.AG/ADR-0046); a text turn streams. Capture on both
    // so the request is observable whichever path the node's output_modalities select. Return a media part
    // for a media request so the node COMPLETES (not the no-media → validation failure), keeping these
    // request-assembly tests on the success path.
    generate: (r) => {
      captured = r;
      const wantsMedia = r.outputModalities?.some((m) => m !== 'text') ?? false;
      return Promise.resolve({
        content: wantsMedia
          ? [{ type: 'media', mimeType: 'image/png', source: { kind: 'base64', data: 'aW1n' } }]
          : [{ type: 'text', text: 'ok' }],
        stopReason: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
      });
    },
    stream: (r) => {
      captured = r;
      return streamOf([{ type: 'text_delta', text: 'ok' }, STOP]);
    },
  };
  return { provider: p, req: () => captured };
}

/** CAPS that can emit the given output-modality combinations (media-output capable). */
function capsWithOutput(combinations: readonly (readonly OutputModality[])[]): CapabilityFlags {
  return {
    ...CAPS,
    media: { input: CAPS.media.input, outputCombinations: combinations.map((c) => [...c]) },
  };
}

describe('workflow response evidence (ADR-0241)', () => {
  it.each([0, 2])(
    'links the failure to the exact unsent deployment at index %i',
    async (deploymentIndex) => {
      const fallback_chain = ['secondary', 'last'].map((model) => ({
        model,
        provider: AGENT.provider,
        max_attempts: 1,
      }));
      const workflow = parseWorkflow(
        JSON.stringify({
          schema_version: '1.0',
          workflow: {
            id: 'deployment-refusal',
            agents: [{ ...AGENT, fallback_chain }],
            nodes: [agentNode({ prompt_template: 'Check this.' })],
            edges: [],
          },
        }),
      );
      const source = provider([STOP]);
      const keyFor = vi.fn(() => 'fixture');
      const store = new InMemoryRunStore();
      const engine = new WorkflowEngine({
        host: createInMemoryHost({ store }),
        executor: createAgentNodeExecutor(
          deps(source, {
            resolveModelEntry: ({ entry }) =>
              entry.index === deploymentIndex ? undefined : source,
            keyFor,
          }),
        ),
      });
      const handle = engine.start({ workflow });
      const events: RunEvent[] = [];
      for await (const event of handle.events) events.push(event);
      expect(keyFor).not.toHaveBeenCalled();
      for (const rows of [events, store.eventsFor(handle.runId)]) {
        // The run identifies its initiating node. That node owns the evidence.
        expect(rows.at(-1)).toMatchObject({
          type: 'run:failed',
          error: { nodeId: 'n1', code: 'validation' },
        });
        expect(rows.find((event) => event.type === 'node:failed')).toMatchObject({
          nodeId: 'n1',
          evidence: { stage: 'admission', send: 'not-invoked', deploymentIndex },
        });
      }
    },
  );

  const requestEvidence = { effort: 'high', outputTokens: 4096 } as const;
  const terminal = { ...STOP, requestEvidence };
  const reasoning: StreamChunk[] = [
    { type: 'reasoning_start', id: 'r' },
    { type: 'reasoning_delta', id: 'r', text: 'private marker' },
    { type: 'reasoning_end', id: 'r', signature: 'private signature' },
  ];

  it.each([
    ['', 'stop', 'missing'],
    [' \n', 'stop', 'whitespace'],
    ['**unchanged**', 'stop', 'visible'],
    ['partial', 'length', 'truncated'],
    ['', 'content_filter', 'refused'],
    ['', 'error', 'malformed'],
  ] as const)(
    'preserves literal text %j on %s while reporting %s',
    async (text, stopReason, delivery) => {
      const { ctx } = ctxFor(agentVertex());
      const exec = createAgentNodeExecutor(
        deps(
          provider([
            { type: 'text_delta', text },
            { ...terminal, stopReason },
          ]),
        ),
      );
      expect(await exec.execute(ctx)).toMatchObject({
        kind: 'completed',
        output: text,
        tokensUsed: { input: 3, output: 2 },
        evidence: { stage: 'generation', send: 'received', delivery, stopReason, requestEvidence },
      });
    },
  );

  it('retains both a length stop and reasoning-only shape without the reasoning or signature', async () => {
    const { ctx } = ctxFor(agentVertex());
    const exec = createAgentNodeExecutor(
      deps(provider([...reasoning, { ...terminal, stopReason: 'length' }])),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({
      kind: 'completed',
      output: '',
      evidence: {
        stopReason: 'length',
        delivery: 'reasoning-only',
        requestEvidence,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      },
    });
    expect(JSON.stringify(outcome)).not.toContain('private');
  });

  it.each([
    ['[]', 'completed', 'empty-collection'],
    ['[1]', 'completed', 'structured'],
    ['{}', 'failed', 'malformed'],
    ['bad', 'failed', 'malformed'],
    ['  ', 'failed', 'whitespace'],
  ] as const)(
    'distinguishes validated collections from invalid output %j',
    async (text, kind, delivery) => {
      const { ctx } = ctxFor(
        vertexFor({
          kind: 'agent',
          resolvedAgent: AGENT,
          node: agentNode({ output_schema: { type: 'array', items: { type: 'number' } } }),
        }),
      );
      const exec = createAgentNodeExecutor(
        deps(provider([{ type: 'text_delta', text }, terminal])),
      );
      expect(await exec.execute(ctx)).toMatchObject({
        kind,
        evidence: {
          stage: kind === 'completed' ? 'generation' : 'validation',
          send: 'received',
          stopReason: 'stop',
          delivery,
          requestEvidence,
        },
      });
    },
  );

  it('separates a credential refusal, an unconfirmed invocation and a broken partial response', async () => {
    const { ctx } = ctxFor(agentVertex());
    const failure: StreamChunk = {
      type: 'error',
      error: makeLlmError({
        kind: 'unknown',
        provider: 'anthropic',
        code: 'outcome_unknown',
        message: 'private',
      }),
    };
    const rejected = createAgentNodeExecutor(
      deps(provider([terminal]), {
        keyFor: () => {
          throw new Error('private');
        },
      }),
    );
    expect(await rejected.execute(ctx)).toMatchObject({
      kind: 'failed',
      evidence: { stage: 'admission', send: 'not-invoked' },
    });
    for (const partial of [false, true]) {
      const exec = createAgentNodeExecutor(
        deps(provider(partial ? [{ type: 'text_delta', text: 'ignored' }, failure] : [failure])),
      );
      const outcome = await exec.execute(ctx);
      expect(outcome).toMatchObject({
        kind: 'failed',
        error: { code: 'provider_unavailable' },
        evidence: {
          stage: 'generation',
          send: partial ? 'received' : 'invoked',
          usageCoverage: { unknownCalls: 1 },
        },
      });
      if (outcome.kind === 'failed') {
        expect(outcome.evidence).not.toHaveProperty('stopReason');
        expect(outcome.evidence).not.toHaveProperty('requestEvidence');
      }
    }
  });

  it.each([
    ['content_filter', 'refused', undefined],
    ['protocol', 'malformed', undefined],
    ['timeout', undefined, 'deadline'],
  ] as const)(
    'projects a typed %s error without inventing a stop',
    async (kind, delivery, cause) => {
      const { ctx } = ctxFor(agentVertex());
      const exec = createAgentNodeExecutor(
        deps(
          provider([
            {
              type: 'error',
              error: makeLlmError({ kind, provider: 'anthropic', message: 'private marker' }),
            },
          ]),
        ),
      );
      const outcome = await exec.execute(ctx);
      expect(outcome.kind).toBe('failed');
      if (outcome.kind === 'failed') {
        expect(outcome.evidence?.delivery).toBe(delivery);
        expect(outcome.evidence?.cause).toBe(cause);
        expect(outcome.evidence).not.toHaveProperty('stopReason');
        expect(JSON.stringify(outcome.evidence)).not.toContain('private marker');
      }
    },
  );

  it('identifies correction exhaustion separately from batch and round limits', async () => {
    const exec = createAgentNodeExecutor(
      deps(
        provider([
          { type: 'tool_call_start', id: 't', name: 'read_file' },
          { type: 'tool_call_delta', id: 't', argsJsonDelta: '{}' },
          { type: 'tool_call_end', id: 't' },
          { ...terminal, stopReason: 'tool_use' },
        ]),
        {
          tools: BUILTIN_TOOLS,
          limits: { maxToolCorrections: 0 },
          registry: {
            ...stubRegistry(),
            dispatch: () =>
              Promise.reject(new ToolArgsInvalidError('read_file', ['path'], 'invalid arguments')),
          },
        },
      ),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        resolvedAgent: { ...AGENT, tools: ['read_file'] },
        node: agentNode(),
      }),
    );
    expect(await exec.execute(ctx)).toMatchObject({
      kind: 'failed',
      error: { code: 'tool_failed' },
      evidence: {
        stage: 'correction',
        cause: 'correction_limit',
        send: 'received',
        stopReason: 'tool_use',
        requestEvidence,
      },
    });
  });

  it.each([16, 24])('attributes %i requested calls to their own response', async (count) => {
    const batch: StreamChunk[] = [];
    for (let i = 0; i < count; i++) {
      const id = String(i);
      batch.push(
        { type: 'tool_call_start', id, name: 'read_file' },
        { type: 'tool_call_delta', id, argsJsonDelta: '{}' },
        { type: 'tool_call_end', id },
      );
    }
    batch.push({ ...terminal, stopReason: 'tool_use' });
    let first = true;
    const scripted: LlmProvider = {
      ...provider([]),
      stream: () => {
        const chunks = first ? batch : [];
        first = false;
        return streamOf(chunks);
      },
    };
    const registry = stubRegistry();
    const dispatch = vi.fn(registry.dispatch.bind(registry));
    const exec = createAgentNodeExecutor(
      deps(scripted, { registry: { ...registry, dispatch }, tools: BUILTIN_TOOLS }),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        resolvedAgent: { ...AGENT, tools: ['read_file'] },
        node: agentNode(),
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(dispatch).toHaveBeenCalledTimes(count === 16 ? 16 : 0);
    if (count === 24) {
      expect(outcome).toMatchObject({
        kind: 'failed',
        error: { code: 'turn_limit', retryable: false },
        evidence: {
          stage: 'tools',
          cause: 'response_call_limit',
          send: 'received',
          stopReason: 'tool_use',
          delivery: 'tool-calls',
          requestEvidence,
        },
      });
    } else {
      expect(outcome).toMatchObject({
        kind: 'failed',
        error: { code: 'provider_unavailable' },
        evidence: { stage: 'generation', send: 'invoked' },
      });
      if (outcome.kind === 'failed') {
        expect(outcome.evidence).not.toHaveProperty('stopReason');
        expect(outcome.evidence).not.toHaveProperty('requestEvidence');
      }
    }
  });
});

describe('createAgentNodeExecutor — dispatch', () => {
  it.each([undefined, 2])(
    'applies an authored round limit of %s in a workflow node',
    async (cap) => {
      const rounds = 17;
      let calls = 0;
      const scripted: LlmProvider = {
        ...provider([]),
        stream: () => {
          calls += 1;
          const id = `read-${calls}`;
          return streamOf(
            calls > rounds
              ? [{ type: 'text_delta', text: 'done' }, STOP]
              : [
                  { type: 'tool_call_start', id, name: 'read_file' },
                  { type: 'tool_call_delta', id, argsJsonDelta: '{"path":"fixture.txt"}' },
                  { type: 'tool_call_end', id },
                  { ...STOP, stopReason: 'tool_use' },
                ],
          );
        },
      };
      const registry = stubRegistry();
      const dispatch = vi.fn((...args: Parameters<ToolRegistry['dispatch']>) =>
        registry.dispatch(...args),
      );
      const exec = createAgentNodeExecutor(
        deps(scripted, { registry: { ...registry, dispatch }, tools: BUILTIN_TOOLS }),
      );
      const { ctx } = ctxFor(
        vertexFor({
          kind: 'agent',
          node: agentNode(),
          resolvedAgent: {
            ...AGENT,
            tools: ['read_file'],
            ...(cap === undefined ? {} : { limits: { max_tool_turns: cap } }),
          },
        }),
      );
      const outcome = await exec.execute(ctx);
      expect(outcome).toMatchObject(
        cap === undefined
          ? { kind: 'completed' }
          : {
              kind: 'failed',
              error: { code: 'turn_limit' },
              evidence: { stage: 'tools', cause: 'round_limit' },
            },
      );
      expect(dispatch).toHaveBeenCalledTimes(cap ?? rounds);
      expect(calls).toBe((cap ?? rounds) + 1);
    },
  );

  it('keeps the actual workflow-agent git gate closed and gives a truthful manual remedy (#308)', async () => {
    const spawn = vi.fn<NonNullable<ToolHost['process']>['spawn']>(() =>
      Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 0 }),
    );
    const actual = createToolRegistry({ tools: BUILTIN_TOOLS, host: { process: { spawn } } });
    let captured: ToolDispatchContext | undefined;
    let denial: unknown;
    const registry: ToolRegistry = {
      has: (id) => actual.has(id),
      list: () => actual.list(),
      dispatch: async (call, ctx) => {
        captured = ctx;
        try {
          return await actual.dispatch(call, ctx);
        } catch (error) {
          denial = error;
          throw error;
        }
      },
    };
    const p = provider([
      { type: 'tool_call_start', id: 'commit-call', name: 'git_commit' },
      {
        type: 'tool_call_delta',
        id: 'commit-call',
        argsJsonDelta: '{"message":"reviewed changes","files":["src/a.ts"]}',
      },
      { type: 'tool_call_end', id: 'commit-call' },
      { ...STOP, stopReason: 'tool_use' },
    ]);
    const stream = vi.fn<LlmProvider['stream']>((...args) => p.stream(...args));
    const exec = createAgentNodeExecutor(
      deps({ ...p, stream }, { registry, tools: BUILTIN_TOOLS }),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode(),
        resolvedAgent: { ...AGENT, tools: ['git_commit'] },
      }),
    );
    const journal = createInMemoryEffectJournalStore();
    const port = journal.for({ kind: 'run', runId: 'r-git', nodeId: 'n1', attempt: 1 });
    const prepare = vi.fn(port.prepare);
    const outcome = await exec.execute({ ...ctx, effects: { ...port, prepare } });
    expect(outcome).toMatchObject({
      kind: 'failed',
      error: { code: 'tool_denied', retryable: false },
    });
    expect(stream).toHaveBeenCalledTimes(1);
    expect(captured?.gateApproved).toBe(false);
    expect(captured).not.toHaveProperty('approval');
    expect(denial).toBeInstanceOf(ToolPolicyError);
    if (!(denial instanceof ToolPolicyError))
      throw new Error('missing actual workflow gate denial');
    expect(denial.reason).toBe('gate_required');
    expect(denial.message).toMatch(/chat cannot provide.*review.*commit manually/i);
    expect(prepare).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
    expect(journal.rows()).toEqual([]);
  });
  it.each(['none', 'window', 'summary'] as const)(
    'authored memory has no effect on a workflow agent node (%s)',
    async (type) => {
      const captured = reqCapturingProvider();
      const exec = createAgentNodeExecutor(deps(captured.provider));
      const { ctx } = ctxFor(
        vertexFor({
          kind: 'agent',
          node: agentNode(),
          resolvedAgent: {
            ...AGENT,
            memory: type === 'window' ? { type, window_size: 1 } : { type },
          },
        }),
      );
      const outcome = await exec.execute(ctx);
      expect(outcome.kind).toBe('completed');
      expect(captured.req()?.system).toBe(AGENT.system_prompt);
      expect(captured.req()?.messages).toEqual([
        { role: 'user', content: [{ type: 'text', text: 'Summarize: hi' }] },
      ]);
    },
  );

  it('runs an agent vertex and completes with the assistant text + tokensUsed', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: 'sum' }, STOP])),
    );
    const { ctx } = ctxFor(agentVertex());
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind === 'completed') {
      expect(outcome.output).toBe('sum');
      expect(outcome.tokensUsed).toEqual({ input: 3, output: 2, model: 'claude-opus-4-8' });
    }
  });

  it.each([undefined, 17])(
    'forwards the direct runner fallback and context precedence (context=%s)',
    async (contextEstimate) => {
      const seen: PreEgressInfo[] = [];
      const requests: LlmRequest[] = [];
      const base = provider([{ type: 'text_delta', text: 'sum' }, STOP]);
      const p: LlmProvider = {
        ...base,
        stream: (request, key) => {
          requests.push(request);
          return base.stream(request, key);
        },
      };
      const exec = createAgentNodeExecutor(
        deps(p, {
          maxTokensEstimate: contextEstimate === undefined ? 17 : 1,
          preEgress: (info) => {
            seen.push(info);
          },
        }),
      );
      const { ctx } = ctxFor(agentVertex());
      expect(
        (
          await exec.execute({
            ...ctx,
            ...(contextEstimate === undefined ? {} : { maxTokensEstimate: contextEstimate }),
          })
        ).kind,
      ).toBe('completed');
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ route: 'text', maxTokensEstimate: 17 });
      expect(requests[0]?.maxTokens).toBeUndefined();
    },
  );

  it('surfaces inline media-out as { text, media } so the engine can de-inline it (1.AG/ADR-0046)', async () => {
    const image: ContentPart = {
      type: 'media',
      mimeType: 'image/png',
      source: { kind: 'base64', data: 'aW1nLWJ5dGVz' },
    };
    // A provider whose generate() returns media; its stream THROWS — proving the media node routed to generate().
    const mediaProvider: LlmProvider = {
      id: 'gemini',
      supports: capsWithOutput([['text', 'image']]),
      generate: () =>
        Promise.resolve({
          content: [{ type: 'text', text: 'here' }, image],
          requestEvidence: { effort: 'omitted', outputTokens: 16384 },
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 3, outputTokens: 2 } },
        }),
      stream: (): AsyncIterable<StreamChunk> => {
        throw new Error('stream must NOT run for an inline media-out turn');
      },
    };
    const exec = createAgentNodeExecutor(deps(mediaProvider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_modalities: ['text', 'image'] }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind === 'completed') {
      // The in-flight base64 media survives to the node output; the engine de-inlines it at #emitDurable.
      expect(outcome.output).toEqual({ text: 'here', media: [image] });
      expect(outcome.evidence).toMatchObject({
        send: 'received',
        stopReason: 'stop',
        requestEvidence: { effort: 'omitted', outputTokens: 16384 },
      });
    }
  });

  it('FAILS visibly when a media node produced no media — never a silent text completion (Opus-fix, ADR-0046)', async () => {
    // A capable model that returns text-only (a refusal, or ignoring the modality) must not pass off the
    // incidental text as a successful media turn — the declared-capability pre-skip cannot catch this.
    const textOnlyProvider: LlmProvider = {
      id: 'gemini',
      supports: capsWithOutput([['text', 'image']]),
      generate: () =>
        Promise.resolve({
          content: [{ type: 'text', text: 'I cannot make an image' }],
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 3, outputTokens: 2 } },
        }),
      stream: (): AsyncIterable<StreamChunk> => {
        throw new Error('stream must NOT run for a media-out turn');
      },
    };
    const exec = createAgentNodeExecutor(deps(textOnlyProvider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_modalities: ['text', 'image'] }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({
      kind: 'failed',
      error: { code: 'validation', retryable: false },
    });
  });

  it('returns a loud typed failure for a non-agent node type (1.P not yet landed)', async () => {
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor({ ...agentVertex(), type: 'transform' });
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'internal' } });
  });

  it('fails with validation when the agent_ref did not resolve', async () => {
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor(vertexFor({ kind: 'agent', node: agentNode() }));
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({
      kind: 'failed',
      error: { code: 'validation', retryable: false },
    });
  });

  it('fails with internal when no provider is wired for the agent', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([STOP]), { resolveProvider: () => undefined }),
    );
    const { ctx } = ctxFor(agentVertex());
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'internal' } });
  });
});

describe('createAgentNodeExecutor — output_schema + grant', () => {
  const SCHEMA = { type: 'object', properties: { n: { type: 'number' } } };

  it('parses a JSON output when output_schema is set', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: '{"n":1}' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: SCHEMA }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind === 'completed') expect(outcome.output).toEqual({ n: 1 });
  });

  it('tolerates a ```json markdown fence around the structured output', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: '```json\n{"n":2}\n```' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: SCHEMA }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind === 'completed') expect(outcome.output).toEqual({ n: 2 });
  });

  it('fails when the output PARSES but does not conform (ADR-0038 asked for this; ADR-0092 delivers it)', async () => {
    // The gap ADR-0092 §4 closes. `parse-as-JSON` was only the first half: a response that parsed but did
    // not conform was accepted, so a schema declaring `required: ['status']` admitted `{}` and the next
    // node read `undefined` from a field the author had marked required.
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: '{"other":1}' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: { type: 'object', required: ['status'] } }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({
      kind: 'failed',
      error: { code: 'validation', retryable: false },
    });
    // Names neither the failing property nor any part of the model output (ADR-0092 §5).
    expect(outcome.kind === 'failed' && outcome.error.message).not.toContain('status');
    expect(outcome.kind === 'failed' && outcome.error.message).not.toContain('other');
  });

  it('fails INTERNAL, not validation, when the schema could not be compiled', async () => {
    // The agent twin of the transform case. Both call sites were changed identically to propagate
    // `miss.code`, and only the transform one got a test — so a refactor that re-hardcoded `'validation'`
    // here would have been caught on one path and not the other.
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: '{"status":"ok"}' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: { oneOf: [{ type: 'string' }] } }),
        resolvedAgent: AGENT,
      }),
    );
    expect(await exec.execute(ctx)).toMatchObject({
      kind: 'failed',
      error: { code: 'internal', retryable: false },
    });
  });

  it('completes when the output conforms', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: '{"status":"ok"}' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: { type: 'object', required: ['status'] } }),
        resolvedAgent: AGENT,
      }),
    );
    expect((await exec.execute(ctx)).kind).toBe('completed');
  });

  it('fails with validation when output_schema is set but the output is not JSON', async () => {
    const exec = createAgentNodeExecutor(
      deps(provider([{ type: 'text_delta', text: 'not json' }, STOP])),
    );
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_schema: SCHEMA }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
  });

  it('rejects a node tools[] entry that widens the agent grant (ADR-0029)', async () => {
    const agentWithTools: Agent = { ...AGENT, tools: ['read_file'] };
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ tools: ['write_file'] }),
        resolvedAgent: agentWithTools,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
  });

  it('caps the widening diagnostic like its plan-build twin, and counts the rest', async () => {
    // `collectToolGrantIssues` caps at ten with a summary because an unbounded list amplified an authored
    // array into a 55 MB message. This dispatch-time twin builds the same list from the same array and was
    // left uncapped in the same PR — and then capped only its OUTPUT, still materializing every denied
    // index first. Nothing tested either half.
    const agentWithTools: Agent = { ...AGENT, tools: ['read_file'] };
    const widened = Array.from({ length: 40 }, (_, i) => `nope_${i}`);
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ tools: widened }),
        resolvedAgent: agentWithTools,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
    const message = outcome.kind === 'failed' ? outcome.error.message : '';
    // Ten positions, then a summary naming the true total — never forty.
    expect(message.match(/tools\[\d+\]/g)).toHaveLength(10);
    expect(message).toContain('and 30 more');
    expect(message).toContain('10 of 40 shown');
  });

  it('an agent with NO `tools:` grants nothing — the DISPATCH floor agrees with plan build', async () => {
    // The two checks must not disagree: one refusing what the other allows is the worst outcome. This is
    // the runtime half of the same edge, and it was equally uncovered — a mutation making an absent grant
    // mean "no restriction" left the whole core suite green while turning this deny into a completed run.
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ tools: ['read_file'] }),
        resolvedAgent: AGENT, // no `tools:` at all
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
    expect(outcome.kind === 'failed' ? outcome.error.message : '').toContain('tools[0]');
  });

  it('…and its message is POSITIONAL — a hostile tool id never reaches the event (ADR-0094)', async () => {
    // `node.tools` is only `nonEmptyString`: no charset, no length bound. This message rides a
    // `node:failed` event and a log line, so echoing the authored value would put an unbounded — possibly
    // secret-shaped or terminal-escaping — string there. The plan-build check (dag.ts) refuses this first
    // and reports it the same way; this is the floor for a host that builds no plan.
    const hostile = 'sk-live-AAAABBBBCCCC';
    const agentWithTools: Agent = { ...AGENT, tools: ['read_file'] };
    const exec = createAgentNodeExecutor(deps(provider([STOP])));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ tools: ['read_file', hostile] }),
        resolvedAgent: agentWithTools,
      }),
    );
    const outcome = await exec.execute(ctx);
    const message = outcome.kind === 'failed' ? outcome.error.message : '';
    expect(message).toContain('tools[1]'); // the INDEX
    expect(message).not.toContain(hostile); // never the value
  });

  it('does NOT use node.retry for within-chain primary retry (it is the engine above-chain budget, ADR-0040)', async () => {
    let streamCalls = 0;
    const failing: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: () => {
        streamCalls += 1;
        return streamOf([
          {
            type: 'error',
            error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
          },
        ]);
      },
    };
    const exec = createAgentNodeExecutor(deps(failing));
    // node.retry is the engine's ABOVE-chain budget now (ADR-0040) — the AgentRunner no longer feeds it
    // into the primary chain entry, so the primary still gets a single within-chain attempt. The
    // retryable failure surfaces to the engine, which owns the re-dispatch.
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ retry: { max: 2, backoff: 'linear' } }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') {
      expect(outcome.error.retryable).toBe(true); // surfaced as retryable for the engine's node-retry budget
    }
    expect(streamCalls).toBe(1); // a single primary attempt — node.retry does NOT drive within-chain retry
  });

  it('an UNAUTHORED node gets 2 within-chain attempts — nothing else retries it (#276)', async () => {
    // The companion to the test above. With an authored `retry:` the engine owns the budget above the chain,
    // so the primary stays at one attempt. WITHOUT one, `#shouldRetry` returns false (`RetrySchema.max` has no
    // default), so at a chain budget of 1 nothing retried at all and even the chain's backoff was unreachable.
    // That was invisible until #276 disabled the vendor SDKs' internal retry, which had been absorbing it.
    let streamCalls = 0;
    const failing: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: () => {
        streamCalls += 1;
        return streamOf([
          {
            type: 'error',
            error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
          },
        ]);
      },
    };
    const exec = createAgentNodeExecutor(deps(failing));
    const { ctx } = ctxFor(
      // No `retry` block — the case the roadmap's own default workflow shape produces.
      vertexFor({ kind: 'agent', node: agentNode({}), resolvedAgent: AGENT }),
    );

    const outcome = await exec.execute(ctx);

    expect(outcome.kind).toBe('failed');
    // TWO attempts: the chain is the only retry here, so it must carry a minimal budget. At 1 this is 1.
    expect(streamCalls).toBe(2);
  });

  it('resolves {{inputs.x}} into a user message, leaving system as the authored prompt', async () => {
    let capturedSystem: string | undefined;
    let capturedUser: string | undefined;
    const p: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: (req) => {
        capturedSystem = req.system;
        const userMsg = req.messages.find((m) => m.role === 'user');
        const part = userMsg?.content[0];
        capturedUser = part?.type === 'text' ? part.text : undefined;
        return streamOf([{ type: 'text_delta', text: 'ok' }, STOP]);
      },
    };
    const exec = createAgentNodeExecutor(deps(p));
    const { ctx } = ctxFor(agentVertex(), { text: 'the body' });
    await exec.execute(ctx);
    expect(capturedSystem).toBe('You summarize.');
    expect(capturedUser).toBe('Summarize: the body');
  });

  it('interpolates {{ctx.*}} alongside {{inputs.*}} in the prompt (the threaded workflow context)', async () => {
    let capturedUser: string | undefined;
    const p: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: (req) => {
        const userMsg = req.messages.find((m) => m.role === 'user');
        const part = userMsg?.content[0];
        capturedUser = part?.type === 'text' ? part.text : undefined;
        return streamOf([{ type: 'text_delta', text: 'ok' }, STOP]);
      },
    };
    const exec = createAgentNodeExecutor(deps(p));
    const vertex = vertexFor({
      kind: 'agent',
      node: agentNode({ prompt_template: 'Summarize {{ctx.topic}}: {{inputs.text}}' }),
      resolvedAgent: AGENT,
    });
    const { ctx } = ctxFor(vertex, { text: 'the body' }, NO_OUTPUTS, { topic: 'weather' });
    await exec.execute(ctx);
    expect(capturedUser).toBe('Summarize weather: the body');
  });

  it('applies node-over-agent precedence for model / temperature / max_tokens (ADR-0038)', async () => {
    const { provider, req } = reqCapturingProvider();
    const agent: Agent = {
      ...AGENT,
      model: 'claude-sonnet-4-6',
      temperature: 0.1,
      max_tokens: 100,
    };
    const exec = createAgentNodeExecutor(deps(provider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ model: 'claude-opus-4-8', temperature: 0.9, max_tokens: 500 }),
        resolvedAgent: agent,
      }),
    );
    await exec.execute(ctx);
    expect(req()?.model).toBe('claude-opus-4-8'); // node model wins (planEntries[0])
    expect(req()?.temperature).toBe(0.9); // node temperature wins
    expect(req()?.maxTokens).toBe(500); // node max_tokens wins
  });

  it('never resolves an untrusted run.outputs reference into the system role (ADR-0038)', async () => {
    const { provider, req } = reqCapturingProvider();
    const exec = createAgentNodeExecutor(deps(provider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ system_prompt_append: 'Ctx: {{run.outputs["up"]}}' }),
        resolvedAgent: AGENT,
      }),
      { text: 'hi' },
      new Map([['up', 'SENTINEL-UNTRUSTED-VALUE']]),
    );
    await exec.execute(ctx);
    // System is authored-only — an untrusted run.outputs value must NEVER appear resolved in `system`.
    expect(req()?.system).not.toContain('SENTINEL-UNTRUSTED-VALUE');
  });

  it("lowers a node's output_modalities onto the LlmRequest (1.AF/D15 — the FallbackChain pre-skip backstop)", async () => {
    // Without this the request carries no outputModalities and the FallbackChain output-combination
    // pre-skip can never fire, so an incapable model silently returns text (ADR-0044 §2's forbidden drop).
    const { provider, req } = reqCapturingProvider(capsWithOutput([['text', 'image']]));
    const exec = createAgentNodeExecutor(deps(provider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_modalities: ['text', 'image'] }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed'); // the media provider returns a media part → success path
    expect(req()?.outputModalities).toEqual(['text', 'image']);
  });

  it('the FallbackChain SKIPS a provider that cannot emit the requested output combination (no silent text drop)', async () => {
    // The backstop in action: a model whose outputCombinations lack the requested set is skipped — the
    // chain exhausts and the turn FAILS, rather than the incapable provider silently returning text.
    const { provider } = reqCapturingProvider(capsWithOutput([['text']])); // text-only model
    const exec = createAgentNodeExecutor(deps(provider));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({ output_modalities: ['text', 'image'] }),
        resolvedAgent: AGENT,
      }),
    );
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('failed'); // skipped → chain exhausted → a typed failure, never a text completion
  });

  it('omits outputModalities from the request for a text-only node (no spurious field)', async () => {
    const { provider, req } = reqCapturingProvider();
    const exec = createAgentNodeExecutor(deps(provider));
    const { ctx } = ctxFor(agentVertex());
    await exec.execute(ctx);
    expect(req()?.outputModalities).toBeUndefined();
  });
});

describe('createAgentNodeExecutor — a delegate-backed tool is not OFFERED without its delegate (CR-73)', () => {
  // **The run path owes this as much as the chat path does.** The CLI advertise-filter only runs on the chat
  // path (`session-host.ts`), so an authored workflow granting `invoke_agent` still had it lowered into the
  // request — and `ctx.invokeAgent` is wired nowhere in the tree, so every such call answers `tool_unavailable`
  // for a tool the engine itself put in front of the model.
  function recordingProvider(): { provider: LlmProvider; toolNames: () => string[] } {
    let seen: readonly { readonly name: string }[] = [];
    return {
      provider: {
        id: 'anthropic',
        supports: CAPS,
        generate: () => {
          throw new Error('unused');
        },
        stream: (req) => {
          seen = req.tools ?? [];
          return streamOf([{ type: 'text_delta', text: 'ok' }, STOP]);
        },
      },
      toolNames: () => seen.map((t) => t.name),
    };
  }

  const INVOKE_AGENT = BUILTIN_TOOLS.find((d) => d.id === 'invoke_agent');
  if (INVOKE_AGENT === undefined) throw new Error('the invoke_agent built-in is missing');
  const READ_FILE = BUILTIN_TOOLS.find((d) => d.id === 'read_file');
  if (READ_FILE === undefined) throw new Error('the read_file built-in is missing');

  for (const ordinaryTool of [false, true])
    for (const nodeRetry of [false, true]) {
      it(`quotes actual lowered tools and chain attempts, ordinary=${ordinaryTool}, retry=${nodeRetry}`, async () => {
        const { provider: p } = recordingProvider();
        let keys = 0;
        let input: number | undefined;
        let names: string[] | undefined;
        const resolvePrice: PricingOverlay = new Map([
          [
            AGENT.model,
            {
              provider: 'anthropic',
              nativeId: AGENT.model,
              displayName: 'quote fixture',
              contextWindowTokens: 1000000,
              maxOutputTokens: 1000000,
              inputPerMtokMicrocents: 1000000,
              outputPerMtokMicrocents: 1000000,
              cachedInputPerMtokMicrocents: 0,
            },
          ],
        ]);
        const gov = new BudgetGovernor({
          budget: { max_cost_microcents: 1, on_exceed: 'pause_for_approval' },
          resolvePrice,
          emit: () => Promise.resolve(),
        });
        const exec = createAgentNodeExecutor(
          deps(p, {
            tools: [INVOKE_AGENT, READ_FILE],
            resolvePrice,
            keyFor: () => {
              keys += 1;
              return 'synthetic';
            },
            preEgress: (info) => {
              input = info.inputTokensEstimate;
              const context = info.allowanceQuoteContext;
              if (context?.route === 'text')
                names = context.request.tools?.map((tool) => tool.name) ?? [];
              return gov.checkPreEgress(info);
            },
          }),
        );
        const { ctx } = ctxFor(
          vertexFor({
            kind: 'agent',
            node: agentNode({
              max_tokens: 1,
              ...(nodeRetry ? { retry: { max: 3, backoff: 'linear' } } : {}),
            }),
            resolvedAgent: {
              ...AGENT,
              tools: ordinaryTool ? ['invoke_agent', 'read_file'] : ['invoke_agent'],
            },
          }),
        );
        const outcome = await exec.execute(ctx);
        expect(outcome.kind).toBe('paused');
        if (outcome.kind !== 'paused') throw new Error('expected quote pause');
        const result = outcome.gate.allowanceQuote;
        if (result?.kind !== 'quoted' || input === undefined)
          throw new Error('missing construction quote');
        const calls = ordinaryTool ? 17 : 1;
        const attempts = nodeRetry ? 1 : 2;
        expect(names).toEqual(ordinaryTool ? ['read_file'] : []);
        expect(result.quote.provenance).toMatchObject({ calls, attempts });
        expect(result.quote.amount).toEqual({
          kind: 'representable',
          microcents: calls * attempts * (input + 1),
        });
        expect(keys).toBe(0);
      });
    }

  it('drops `invoke_agent` from the lowered tool list, and leaves an ordinary granted tool alone', async () => {
    const { provider: p, toolNames } = recordingProvider();
    const exec = createAgentNodeExecutor(deps(p, { tools: [INVOKE_AGENT, READ_FILE] }));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({}),
        resolvedAgent: { ...AGENT, tools: ['invoke_agent', 'read_file'] },
      }),
    );
    expect((await exec.execute(ctx)).kind).toBe('completed');
    // `read_file` is the control: this must drop the tool whose DELEGATE is missing, not thin the list.
    expect(toolNames()).toEqual(['read_file']);
  });

  it('ADR-0132: a workflow node granted `ask_user` is never offered it — no run-path seam supplies the delegate', async () => {
    const ASK_USER = BUILTIN_TOOLS.find((d) => d.id === 'ask_user');
    if (ASK_USER === undefined) throw new Error('the ask_user built-in is missing');
    const { provider: p, toolNames } = recordingProvider();
    const exec = createAgentNodeExecutor(deps(p, { tools: [ASK_USER, READ_FILE] }));
    const { ctx } = ctxFor(
      vertexFor({
        kind: 'agent',
        node: agentNode({}),
        resolvedAgent: { ...AGENT, tools: ['ask_user', 'read_file'] },
      }),
    );
    expect((await exec.execute(ctx)).kind).toBe('completed');
    expect(toolNames()).toEqual(['read_file']); // inert, exactly as `invoke_agent` is
  });

  it('the predicate offers it again once a delegate IS present — the drop is by reason, not by id', () => {
    // The negative control, at the predicate rather than through the executor, because **the run path has no
    // seam to supply the delegate through**: `agent-runner.ts`'s `dispatchContext` literal has no
    // `invokeAgent` and no `mediaRead` field at all, so no host can populate one today. That is a sharper
    // statement of `CR-73` than "nothing wires it" — on this path the tool was advertised and *structurally*
    // guaranteed to fail. Delegate wiring is a separate tracked follow-up, outside W7's scope. This
    // predicate control fails if the filter is "fixed" by blacklisting the two ids forever.
    expect(delegateAvailable(INVOKE_AGENT, {})).toBe(false);
    expect(delegateAvailable(INVOKE_AGENT, { invokeAgent: () => Promise.resolve('done') })).toBe(
      true,
    );
    // An ordinary tool declares no delegate and is unaffected either way.
    expect(delegateAvailable(READ_FILE, {})).toBe(true);
  });
});

describe('buildMediaUnitsEstimate (1.AF/D17 — media-cost unit estimate)', () => {
  it('returns [] for a text-only node (no output_modalities)', () => {
    expect(buildMediaUnitsEstimate(undefined, undefined)).toEqual([]);
  });

  it('excludes `text` and emits one entry per BILLED modality with the config unit count', () => {
    expect(buildMediaUnitsEstimate(['text', 'image', 'audio'], { image: 2, audio: 30 })).toEqual([
      { modality: 'image', units: 2 },
      { modality: 'audio', units: 30 },
    ]);
  });

  it('falls back to the built-in default count for a modality the config omits', () => {
    expect(buildMediaUnitsEstimate(['video'], { image: 9 })).toEqual([
      { modality: 'video', units: DEFAULT_MEDIA_UNIT_ESTIMATE.video },
    ]);
    expect(buildMediaUnitsEstimate(['image'], undefined)).toEqual([
      { modality: 'image', units: DEFAULT_MEDIA_UNIT_ESTIMATE.image },
    ]);
  });
});

describe('createAgentNodeExecutor — generative media (1.AG Section C, generateMedia)', () => {
  // Typed as the media variant so it satisfies MediaGenResult.media (and a node output) without a cast.
  const image: Extract<ContentPart, { type: 'media' }> = {
    type: 'media',
    mimeType: 'image/png',
    source: { kind: 'base64', data: 'Z2VuLWltYWdl' },
  };

  /** A provider flagged media_surface 'generative' whose generateMedia returns (or throws). generate/stream
   *  THROW — proving a generative node never touches the inline turn path. */
  function generativeProvider(behavior?: { result?: MediaGenResult; throws?: Error }): LlmProvider {
    const base = capsWithOutput([['image']]);
    return {
      id: 'openai',
      supports: { ...base, media: { ...base.media, surface: 'generative' } },
      generate: () => {
        throw new Error('generate must NOT run for a generative node');
      },
      stream: (): AsyncIterable<StreamChunk> => {
        throw new Error('stream must NOT run for a generative node');
      },
      generateMedia: () =>
        behavior?.throws === undefined
          ? Promise.resolve(behavior?.result ?? { media: image, raw: { internal: true } })
          : Promise.reject(behavior.throws),
    };
  }
  const genDeps = (p: LlmProvider, over: Partial<AgentRunnerDeps> = {}): AgentRunnerDeps =>
    deps(p, { resolveMediaSurface: () => 'generative', ...over });
  const genVertex = (over: Partial<AgentPlanConfig['node']> = {}): PlanVertex =>
    vertexFor({
      kind: 'agent',
      node: agentNode({ output_modalities: ['image'], ...over }),
      resolvedAgent: AGENT,
    });

  for (const providerFailure of [false, true])
    it(`preserves a media provider refusal over secondary deadline cleanup (${providerFailure})`, async () => {
      let disarms = 0;
      const p = generativeProvider(
        providerFailure
          ? {
              throws: new LlmProviderError(
                makeLlmError({
                  provider: 'openai',
                  kind: 'auth',
                  message: 'synthetic media authentication refusal',
                }),
              ),
            }
          : undefined,
      );
      const executor = createAgentNodeExecutor(
        genDeps(p, {
          newAbortController: createInMemoryHost().newAbortController,
          setTimer: () => () => {
            disarms++;
            throw new Error('PRIVATE-DISARM-FAULT');
          },
        }),
      );
      const pending = executor.execute(ctxFor(genVertex()).ctx);
      if (providerFailure) {
        const outcome = await pending;
        expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'provider_auth' } });
        expect(JSON.stringify(outcome)).not.toContain('PRIVATE-DISARM-FAULT');
      } else {
        // The executor retains the original host diagnostic for its engine boundary to classify.
        await expect(pending).rejects.toThrow('PRIVATE-DISARM-FAULT');
      }
      expect(disarms).toBe(1);
    });

  it('carries a primary-only generative quote with token zeros and one attempt before credentials', async () => {
    let keys = 0;
    const p = generativeProvider();
    const resolvePrice: PricingOverlay = new Map([
      [
        AGENT.model,
        {
          provider: 'anthropic',
          nativeId: AGENT.model,
          displayName: 'quote fixture',
          contextWindowTokens: 1000000,
          maxOutputTokens: 1000000,
          inputPerMtokMicrocents: 1000000,
          outputPerMtokMicrocents: 1000000,
          cachedInputPerMtokMicrocents: 0,
          mediaOutputRates: { image: 1000 },
        },
      ],
    ]);
    const gov = new BudgetGovernor({
      budget: { max_cost_microcents: 1, on_exceed: 'pause_for_approval' },
      resolvePrice,
      emit: () => Promise.resolve(),
    });
    const exec = createAgentNodeExecutor(
      genDeps(p, {
        resolvePrice,
        keyFor: () => {
          keys += 1;
          return 'synthetic';
        },
        preEgress: (info) => gov.checkPreEgress(info),
      }),
    );
    const vertex = vertexFor({
      kind: 'agent',
      node: agentNode({ output_modalities: ['image'], count: 2 }),
      resolvedAgent: {
        ...AGENT,
        fallback_chain: [{ provider: 'anthropic', model: 'unused-fallback', max_attempts: 7 }],
      },
    });
    const outcome = await exec.execute(ctxFor(vertex).ctx);
    expect(outcome.kind).toBe('paused');
    if (outcome.kind !== 'paused') throw new Error('expected generative pause');
    const result = outcome.gate.allowanceQuote;
    if (result?.kind !== 'quoted') throw new Error('missing generative quote');
    expect(result.quote.amount).toEqual({ kind: 'representable', microcents: 2000 });
    expect(result.quote.provenance).toMatchObject({ route: 'generative', calls: 1, attempts: 1 });
    expect(result.quote.provenance.entries).toHaveLength(1);
    const estimate = result.quote.provenance.entries[0]?.estimate;
    if (estimate === undefined || estimate.kind === 'scoped_route')
      throw new Error('expected model estimate');
    expect(estimate.basis).toMatchObject({
      inputTokensEstimate: 0,
      outputTokensReservation: 0,
      media: [{ modality: 'image', units: 2, rateMicrocents: 1000 }],
    });
    expect(keys).toBe(0);
  });

  it('routes a generative model to generateMedia and outputs { text:"", media:[part] } + one token-free cost:updated', async () => {
    const exec = createAgentNodeExecutor(genDeps(generativeProvider()));
    const { ctx, events } = ctxFor(genVertex());
    const outcome = await exec.execute(ctx);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind === 'completed') {
      expect(outcome.output).toEqual({ text: '', media: [image] }); // raw is NOT placed in the media part
    }
    const cost = events.filter((e) => e.type === 'cost:updated');
    expect(cost).toHaveLength(1); // exactly one realized addend (ADR-0045 §5)
    expect(cost[0]).toMatchObject({
      inputTokens: 0,
      outputTokens: 0,
      nodeId: 'n1',
      model: 'claude-opus-4-8',
    });
  });

  it('marks the generative cost:updated `priced: false` when the model has no rate for the modality', async () => {
    // `CR-55` on the path it is actually about ([ADR-0089](../../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4).
    // No shipped catalog row carries a media rate, so this image generation costs 0 — and a bare 0 is
    // indistinguishable from a genuinely free call. This path does NOT go through a `FallbackChain` attempt
    // record, so the `priced: false` the chain emits for an unpriced model never reached it: the one cost
    // event most likely to be unpriced was the one that could not say so.
    const exec = createAgentNodeExecutor(genDeps(generativeProvider()));
    const { ctx, events } = ctxFor(genVertex());
    await exec.execute(ctx);
    const cost = events.filter((e) => e.type === 'cost:updated');
    expect(cost[0]).toMatchObject({ costMicrocents: 0, priced: false });
  });

  it('omits `priced` entirely when the modality IS rated — absence is the fully-priced signal', async () => {
    // The flag is only ever `false`, mirroring the chain's `#emitFolded`: a reader treats its PRESENCE as the
    // warning. Without this test the one above would also pass if `priced: false` were emitted unconditionally,
    // which would make every media cost look untrustworthy and the signal worthless.
    const overlay = new Map([
      [
        'claude-opus-4-8',
        {
          provider: 'anthropic' as const,
          nativeId: 'claude-opus-4-8',
          displayName: 'Priced Media',
          contextWindowTokens: 1_000,
          maxOutputTokens: 1_000,
          inputPerMtokMicrocents: 0,
          outputPerMtokMicrocents: 0,
          cachedInputPerMtokMicrocents: 0,
          mediaOutputRates: { image: 1_000 },
        },
      ],
    ]);
    const exec = createAgentNodeExecutor({
      ...genDeps(generativeProvider()),
      resolvePrice: overlay,
    });
    const { ctx, events } = ctxFor(genVertex());
    await exec.execute(ctx);
    const cost = events.filter((e) => e.type === 'cost:updated');
    expect(cost[0]).not.toHaveProperty('priced');
    expect(cost[0]).toMatchObject({ costMicrocents: 1_000 }); // 1 image × 1_000µ¢
  });

  it('a chat model (default surface, no resolveMediaSurface) keeps the normal turn — never generateMedia', async () => {
    // No resolveMediaSurface dep → default 'chat'. The provider's generateMedia would throw if reached.
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: () => streamOf([{ type: 'text_delta', text: 'hi' }, STOP]),
      generateMedia: () => Promise.reject(new Error('generateMedia must NOT run for a chat node')),
    };
    const exec = createAgentNodeExecutor(deps(provider)); // no resolveMediaSurface
    const { ctx } = ctxFor(agentVertex());
    const outcome = await exec.execute(ctx);
    expect(outcome).toMatchObject({ kind: 'completed', output: 'hi' });
  });

  it('fails internal when the model is generative but the provider implements no generateMedia (host-wiring gap)', async () => {
    const base = capsWithOutput([['image']]);
    const provider: LlmProvider = {
      id: 'openai',
      supports: { ...base, media: { ...base.media, surface: 'generative' } },
      generate: () => {
        throw new Error('unused');
      },
      stream: (): AsyncIterable<StreamChunk> => streamOf([STOP]),
      // no generateMedia
    };
    const exec = createAgentNodeExecutor(genDeps(provider));
    const outcome = await exec.execute(ctxFor(genVertex()).ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'internal' } });
  });

  it.each([
    [undefined, 4],
    [8, 8],
  ] as const)(
    'uses the same video seconds for admission, generation and settlement (duration=%s)',
    async (duration, expected) => {
      let sent: number | undefined;
      let gate: import('./agent-turn.js').PreEgressInfo | undefined;
      const provider: LlmProvider = {
        ...generativeProvider(),
        defaultVideoDurationSeconds: 4,
        generateMedia: (request) => {
          sent = request.durationSeconds;
          return Promise.resolve({ jobId: 'clip', raw: {} });
        },
      };
      const exec = createAgentNodeExecutor(
        genDeps(provider, {
          preEgress: (info) => {
            gate = info;
          },
        }),
      );
      const target = genVertex({
        output_modalities: ['video'],
        ...(duration === undefined ? {} : { duration_seconds: duration }),
      });
      const outcome = await exec.execute(ctxFor(target).ctx);
      expect(outcome).toMatchObject({ kind: 'media_job', job: { units: expected } });
      expect(gate?.mediaUnitsEstimate).toEqual([{ modality: 'video', units: expected }]);
      expect(sent).toBe(expected);
    },
  );

  it('hands a jobId off as a media_job outcome for the engine poll loop (1.AG Section D)', async () => {
    const jobExec = createAgentNodeExecutor(
      genDeps(generativeProvider({ result: { jobId: 'job-1', raw: {} } })),
    );
    const outcome = await jobExec.execute(ctxFor(genVertex({ count: 2 })).ctx);
    expect(outcome).toMatchObject({
      kind: 'media_job',
      job: {
        jobId: 'job-1',
        provider: 'openai',
        model: 'claude-opus-4-8',
        modality: 'image',
        units: 2, // the authored count → the engine's lone realized cost addend at done
      },
    });
  });

  it('fails validation when a generative node does not declare exactly one media modality', async () => {
    const exec = createAgentNodeExecutor(genDeps(generativeProvider()));
    // text+image (has text + two members) is rejected — a generative model emits pure media.
    const outcome = await exec.execute(
      ctxFor(genVertex({ output_modalities: ['text', 'image'] })).ctx,
    );
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
  });

  it('refuses an effective tool grant rather than silently discarding it on the generative route', async () => {
    let submitted = false;
    const provider = generativeProvider();
    const exec = createAgentNodeExecutor(
      genDeps({
        ...provider,
        generateMedia: () => {
          submitted = true;
          return Promise.resolve({ media: image, raw: {} });
        },
      }),
    );
    const outcome = await exec.execute(
      ctxFor(
        vertexFor({
          kind: 'agent',
          node: agentNode({ output_modalities: ['image'] }),
          resolvedAgent: { ...AGENT, tools: ['read_file'] },
        }),
      ).ctx,
    );
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'validation' } });
    if (outcome.kind === 'failed')
      expect(outcome.error.message).toContain('generative primary cannot use tools');
    expect(submitted).toBe(false);
  });

  it('gates pre-egress with maxTokens:0 + the media estimate → budget_exceeded (no generateMedia egress)', async () => {
    let called = false;
    let info: import('./agent-turn.js').PreEgressInfo | undefined;
    const provider = generativeProvider();
    const wrapped: LlmProvider = {
      ...provider,
      generateMedia: (req, key) => {
        called = true;
        return provider.generateMedia?.(req, key) ?? Promise.reject(new Error('no'));
      },
    };
    const exec = createAgentNodeExecutor(
      genDeps(wrapped, {
        preEgress: (i) => {
          info = i;
          return Promise.reject(new BudgetExceededError(100, 50, 120));
        },
      }),
    );
    const outcome = await exec.execute(ctxFor(genVertex({ count: 2 })).ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'budget_exceeded' } });
    expect(called).toBe(false); // gate fails before any provider egress
    // The gate pins the TOKEN estimate to 0 (a generative call emits none) + carries the authored media volume.
    expect(info?.maxTokens).toBe(0);
    expect(info?.inputTokensEstimate).toBe(0);
    expect(info?.route).toBe('generative-media');
    if (info?.route === 'generative-media') expect(info.outputTokensEstimate).toBe(0);
    expect(info?.mediaUnitsEstimate).toEqual([{ modality: 'image', units: 2 }]);
  });

  it('settles the direct generative admission with realized cost before its event is emitted', async () => {
    let releases = 0;
    const settlements: number[] = [];
    let settled = false;
    const admission = {
      settle: (realizedMicrocents: number): void => {
        if (settled) return;
        settled = true;
        settlements.push(realizedMicrocents);
      },
      settleAtReservedEstimate: (): void => {
        if (settled) return;
        settled = true;
      },
      release: (): void => {
        if (settled) return;
        settled = true;
        releases += 1;
      },
    };
    const exec = createAgentNodeExecutor(
      genDeps(generativeProvider(), {
        preEgress: () => admission,
        resolvePrice: new Map([
          [
            AGENT.model,
            {
              provider: AGENT.provider,
              nativeId: AGENT.model,
              displayName: 'known media settlement',
              contextWindowTokens: 10000,
              maxOutputTokens: 1000,
              inputPerMtokMicrocents: 0,
              outputPerMtokMicrocents: 0,
              cachedInputPerMtokMicrocents: 0,
              mediaOutputRates: { image: 7 },
            },
          ],
        ]),
      }),
    );

    const ctx = ctxFor(genVertex()).ctx;
    expect(
      (
        await exec.execute({
          ...ctx,
          emit: (event) => {
            if (event.type === 'cost:updated') expect(settlements).toEqual([7]);
            ctx.emit(event);
          },
        })
      ).kind,
    ).toBe('completed');
    expect(settlements).toEqual([7]);
    expect(releases).toBe(0);
  });

  it('maps a generateMedia provider error through the chat taxonomy (content_filter stays content_filter)', async () => {
    const exec = createAgentNodeExecutor(
      genDeps(
        generativeProvider({
          throws: new LlmProviderError(
            makeLlmError({ provider: 'openai', kind: 'content_filter', message: 'blocked' }),
          ),
        }),
      ),
    );
    const outcome = await exec.execute(ctxFor(genVertex()).ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'content_filter' } });
  });

  for (const customEndpoint of [false, true]) {
    it(`generative overflow keeps content-free facts and endpoint authority, custom=${customEndpoint}`, async () => {
      const provider: LlmProvider = {
        ...generativeProvider({
          throws: new LlmProviderError(
            makeLlmError({
              provider: 'openai',
              kind: 'context_overflow',
              message: 'PRIVATE_PROVIDER_TEXT',
            }),
          ),
        }),
        customEndpoint,
        contextLimit: () => 12345,
      };
      const outcome = await createAgentNodeExecutor(genDeps(provider)).execute(
        ctxFor(genVertex()).ctx,
      );
      expect(outcome).toMatchObject({
        kind: 'failed',
        error: { code: customEndpoint ? 'validation' : 'context_overflow', retryable: false },
      });
      if (outcome.kind !== 'failed') throw new Error('expected media failure');
      expect(outcome.error.message).not.toContain('PRIVATE_PROVIDER_TEXT');
      expect(outcome.error.message).toContain(customEndpoint ? 'size unknown' : '12345-token');
    });
  }

  it('fails validation for an empty resolved prompt (the seam nonEmptyString contract) — no provider egress', async () => {
    let called = false;
    const provider = generativeProvider();
    const wrapped: LlmProvider = {
      ...provider,
      generateMedia: (req, key) => {
        called = true;
        return provider.generateMedia?.(req, key) ?? Promise.reject(new Error('no'));
      },
    };
    // A node with no prompt_template resolves to an empty prompt.
    const exec = createAgentNodeExecutor(genDeps(wrapped));
    const ctx = ctxFor(
      vertexFor({
        kind: 'agent',
        node: { id: 'n1', type: 'agent', agent_ref: 'summarizer', output_modalities: ['image'] },
        resolvedAgent: AGENT,
      }),
    ).ctx;
    expect(await exec.execute(ctx)).toMatchObject({
      kind: 'failed',
      error: { code: 'validation' },
    });
    expect(called).toBe(false);
  });

  it('maps the authored count/duration_seconds onto the MediaGenRequest at dispatch', async () => {
    let captured: MediaGenRequest | undefined;
    const base = capsWithOutput([['image']]);
    const provider: LlmProvider = {
      id: 'openai',
      supports: { ...base, media: { ...base.media, surface: 'generative' } },
      generate: () => {
        throw new Error('unused');
      },
      stream: (): AsyncIterable<StreamChunk> => {
        throw new Error('unused');
      },
      generateMedia: (req) => {
        captured = req;
        return Promise.resolve({ media: image, raw: {} });
      },
    };
    const exec = createAgentNodeExecutor(genDeps(provider));
    await exec.execute(ctxFor(genVertex({ count: 4 })).ctx);
    expect(captured?.count).toBe(4);
    expect(captured?.durationSeconds).toBeUndefined();
    expect(captured?.modality).toBe('image');
    expect(captured?.prompt).toBe('Summarize: hi'); // the resolved prompt_template
  });

  it('forwards duration_seconds → durationSeconds for an audio generative node', async () => {
    let captured: MediaGenRequest | undefined;
    const audio: Extract<ContentPart, { type: 'media' }> = {
      type: 'media',
      mimeType: 'audio/wav',
      source: { kind: 'base64', data: 'YXVkaW8=' },
    };
    const base = capsWithOutput([['audio']]);
    const provider: LlmProvider = {
      id: 'openai',
      supports: { ...base, media: { ...base.media, surface: 'generative' } },
      generate: () => {
        throw new Error('unused');
      },
      stream: (): AsyncIterable<StreamChunk> => {
        throw new Error('unused');
      },
      generateMedia: (req) => {
        captured = req;
        return Promise.resolve({ media: audio, raw: {} });
      },
    };
    const exec = createAgentNodeExecutor(genDeps(provider));
    const outcome = await exec.execute(
      ctxFor(genVertex({ output_modalities: ['audio'], duration_seconds: 8 })).ctx,
    );
    expect(outcome.kind).toBe('completed');
    expect(captured?.durationSeconds).toBe(8);
    expect(captured?.modality).toBe('audio');
    expect(captured?.count).toBeUndefined();
  });

  it('reports unknown billing on a neither-media-nor-jobId result (the unreachable-in-practice guard)', async () => {
    const exec = createAgentNodeExecutor(genDeps(generativeProvider({ result: { raw: {} } })));
    expect(await exec.execute(ctxFor(genVertex()).ctx)).toMatchObject({
      kind: 'failed',
      error: {
        code: 'provider_unavailable',
        retryable: false,
        message:
          'No usable media or job ID was returned. The provider may have charged for this request. Check usage before sending again.',
      },
    });
  });

  it('reports unknown billing on a BOTH-media-and-jobId result — the XOR is enforced, media is never silently discarded', async () => {
    // The seam refine (MediaGenResultSchema) forbids both, and capture at the
    // executor boundary enforces it; a hand-built result with both must fail loud (the async jobId branch would otherwise
    // win and silently DROP the media), not produce a handle-less media_job nor a discarded image.
    const exec = createAgentNodeExecutor(
      genDeps(generativeProvider({ result: { media: image, jobId: 'job-x', raw: {} } })),
    );
    expect(await exec.execute(ctxFor(genVertex()).ctx)).toMatchObject({
      kind: 'failed',
      error: {
        code: 'provider_unavailable',
        retryable: false,
        message:
          'No usable media or job ID was returned. The provider may have charged for this request. Check usage before sending again.',
      },
    });
  });

  it('classifies a seam UnsupportedCapabilityError as validation (not opaque internal)', async () => {
    const exec = createAgentNodeExecutor(
      genDeps(
        generativeProvider({
          throws: new UnsupportedCapabilityError('openai', 'media', 'no audio'),
        }),
      ),
    );
    expect(await exec.execute(ctxFor(genVertex()).ctx)).toMatchObject({
      kind: 'failed',
      error: { code: 'validation' },
    });
  });

  it('redacts a keyFor throw into a fixed provider_auth failure (no secret leak)', async () => {
    const exec = createAgentNodeExecutor(
      genDeps(generativeProvider(), {
        keyFor: () => {
          throw new Error('SECRET-BEARING-KEY-RESOLUTION-DETAIL');
        },
      }),
    );
    const outcome = await exec.execute(ctxFor(genVertex()).ctx);
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'provider_auth' } });
    if (outcome.kind === 'failed') {
      expect(outcome.error.message).not.toContain('SECRET-BEARING-KEY-RESOLUTION-DETAIL');
    }
  });

  for (const customEndpoint of [false, true]) {
    it(`media poll overflow honours custom endpoint authority, custom=${customEndpoint}`, async () => {
      const provider: LlmProvider = {
        ...generativeProvider(),
        customEndpoint,
        contextLimit: () => 12345,
        pollMediaJob: () =>
          Promise.resolve({
            state: 'failed',
            error: makeLlmError({
              provider: 'openai',
              kind: 'context_overflow',
              message: 'PRIVATE_PROVIDER_TEXT',
            }),
          }),
      };
      const exec = createAgentNodeExecutor(genDeps(provider, { resolveProvider: () => provider }));
      const status = await exec.pollMediaJob?.(
        { jobId: 'j1', provider: 'openai', model: 'actual-model', modality: 'image', units: 1 },
        new AbortController().signal,
      );
      expect(status).toMatchObject({
        state: 'failed',
        error: { kind: customEndpoint ? 'bad_request' : 'context_overflow', retryable: false },
      });
      if (customEndpoint && status?.state === 'failed') {
        expect(status.error.message).toBe(
          'The request exceeded its context window (size unknown) for model actual-model. No tools ran in this turn.',
        );
      }
    });
  }

  it('pollMediaJob (the engine delegate): missing pollMediaJob → failed(unknown); a keyFor throw → secret-free failed(auth)', async () => {
    const job = {
      jobId: 'j1',
      provider: 'anthropic' as const,
      model: 'm',
      modality: 'image' as const,
      units: 1,
    };
    const signal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    // (1) The resolved provider implements no pollMediaJob → a secret-free failed(unknown) MediaJobStatus.
    const noPoll: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: (): AsyncIterable<StreamChunk> => streamOf([STOP]),
    };
    const exec1 = createAgentNodeExecutor(deps(noPoll));
    const r1: MediaJobStatus | undefined = await exec1.pollMediaJob?.(job, signal);
    expect(r1).toMatchObject({ state: 'failed', error: { kind: 'unknown', retryable: false } });

    // (2) keyFor throws a secret-bearing error → a FIXED secret-free failed(auth), the original dropped.
    const withPoll: LlmProvider = {
      ...noPoll,
      pollMediaJob: () => Promise.resolve({ state: 'pending' }),
    };
    const exec2 = createAgentNodeExecutor(
      deps(withPoll, {
        keyFor: () => {
          throw new Error('SECRET-KEY-RESOLUTION-DETAIL');
        },
      }),
    );
    const r2: MediaJobStatus | undefined = await exec2.pollMediaJob?.(job, signal);
    expect(r2).toMatchObject({ state: 'failed', error: { kind: 'auth' } });
    if (r2?.state === 'failed') {
      expect(r2.error.message).not.toContain('SECRET-KEY-RESOLUTION-DETAIL');
    }
  });

  it('reports unknown billing when the produced media modality does not match the request (defense-in-depth)', async () => {
    const audio: Extract<ContentPart, { type: 'media' }> = {
      type: 'media',
      mimeType: 'audio/wav',
      source: { kind: 'base64', data: 'YXVkaW8=' },
    };
    const exec = createAgentNodeExecutor(
      genDeps(generativeProvider({ result: { media: audio, raw: {} } })),
    );
    // node requests image, provider returns audio → unusable result
    expect(await exec.execute(ctxFor(genVertex()).ctx)).toMatchObject({
      kind: 'failed',
      error: {
        code: 'provider_unavailable',
        retryable: false,
        message:
          'No usable media or job ID was returned. The provider may have charged for this request. Check usage before sending again.',
      },
    });
  });

  it('a pre-aborted signal fails cancelled with no generateMedia egress', async () => {
    let called = false;
    const provider = generativeProvider();
    const wrapped: LlmProvider = {
      ...provider,
      generateMedia: (req, key) => {
        called = true;
        return provider.generateMedia?.(req, key) ?? Promise.reject(new Error('no'));
      },
    };
    const { ctx } = ctxFor(genVertex());
    const aborted: NodeExecContext = {
      ...ctx,
      signal: {
        aborted: true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    };
    expect(await createAgentNodeExecutor(genDeps(wrapped)).execute(aborted)).toMatchObject({
      kind: 'failed',
      error: { code: 'cancelled' },
    });
    expect(called).toBe(false);
  });

  it('a cancel during async credential resolution releases before generateMedia egress', async () => {
    const signal = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    let resolveKey: ((key: string) => void) | undefined;
    const deferredKey = new Promise<string>((resolve) => {
      resolveKey = resolve;
    });
    let signalKeyRequested: (() => void) | undefined;
    const keyRequested = new Promise<void>((resolve) => {
      signalKeyRequested = resolve;
    });
    let generateCalls = 0;
    const base = generativeProvider();
    const provider: LlmProvider = {
      ...base,
      generateMedia: (request, key) => {
        generateCalls += 1;
        return base.generateMedia?.(request, key) ?? Promise.reject(new Error('missing generator'));
      },
    };
    let releases = 0;
    let conservativeSettlements = 0;
    const admission = {
      settle: (): void => undefined,
      settleAtReservedEstimate: (): void => {
        conservativeSettlements += 1;
      },
      release: (): void => {
        releases += 1;
      },
    };
    const { ctx } = ctxFor(genVertex());
    const pending = createAgentNodeExecutor(
      genDeps(provider, {
        keyFor: () => {
          signalKeyRequested?.();
          return deferredKey;
        },
        preEgress: () => admission,
      }),
    ).execute({ ...ctx, signal });

    await keyRequested;
    signal.aborted = true;
    if (resolveKey === undefined) throw new Error('credential lookup was not initialized');
    resolveKey('test-key');

    await expect(pending).resolves.toMatchObject({ kind: 'failed', error: { code: 'cancelled' } });
    expect(generateCalls).toBe(0);
    expect(releases).toBe(1);
    expect(conservativeSettlements).toBe(0);
  });

  it('a BudgetPauseError on the generative pre-egress gate → paused (the human-gate seam, not internal)', async () => {
    // The generative path must map a budget PAUSE to the gate seam exactly like the chat path — a future
    // refactor that dropped the pause arm would leave a budget-paused generative run non-resumably internal-failed.
    const exec = createAgentNodeExecutor(
      genDeps(generativeProvider(), {
        preEgress: () => Promise.reject(new BudgetPauseError(100, 50, 90)),
      }),
    );
    expect((await exec.execute(ctxFor(genVertex()).ctx)).kind).toBe('paused');
  });

  it('CR-21b: a cancel during a HUNG generateMedia is `cancelled`, not a 120 s `provider_unavailable`', async () => {
    // **The regression `CR-21b` shipped, and the branch every prior cancel test avoided.** The bound opens a
    // scope whose merged signal REPLACES `ctx.signal` on the request — so the merge is the only thing still
    // connecting a run cancel to the adapter. Opened without a caller signal, three things broke at once: the
    // adapter never saw the cancel (its controller is aborted only by the 120 s timer), `race()` had no
    // caller waker so the node waited out the whole bound after a Ctrl-C, and `classify()` could never
    // return `'caller'`, making the `cancelled` arm dead code that reported a cancel as a RETRYABLE
    // `provider_unavailable` — which a node-retry budget can then spend on a second paid submission.
    //
    // Every other generative cancel test in this file wires no timer port, so all of them take the
    // `deadline === undefined` arm — the branch `CR-21b` did not change. That is the same "the port is
    // forwarded and the test takes the branch that does not use it" shape the commit itself named.
    let adapterSawCancel = false;
    const caller = new AbortController();
    const provider: LlmProvider = {
      ...generativeProvider(),
      // Never settles, but DOES honour its signal — a well-behaved adapter, which is what makes the
      // assertion about the merge rather than about the race.
      generateMedia: (req) =>
        new Promise((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => {
            adapterSawCancel = true;
            reject(new Error('aborted'));
          });
        }),
    };
    const { ctx } = ctxFor(genVertex());
    const armed: number[] = [];
    const outcome = createAgentNodeExecutor(
      genDeps(provider, {
        newAbortController: () => new AbortController(),
        // Armed but NEVER fired: if the deadline had to fire for this to settle, the defect is present.
        setTimer: (ms: number) => {
          armed.push(ms);
          return () => undefined;
        },
      }),
    ).execute({ ...ctx, signal: caller.signal });

    for (let i = 0; i < 200 && armed.length === 0; i += 1) await Promise.resolve();
    expect(armed).toEqual([MEDIA_GEN_SUBMIT_TIMEOUT_MS]); // the bound is armed, and it is the right one
    caller.abort();

    // Assert the merge BEFORE awaiting the outcome. Without this the mutation reddens only by a 5 s vitest
    // timeout — honest, since waiting out the bound IS the defect, but it cannot tell "the adapter never
    // heard the cancel" from "the outcome never settled for some other reason". Draining bounded microtasks
    // and checking the adapter turns that into a 3 ms assertion that names which.
    for (let i = 0; i < 200 && !adapterSawCancel; i += 1) await Promise.resolve();
    expect(adapterSawCancel).toBe(true); // the provider was actually told to stop — the merge held

    expect(await outcome).toMatchObject({ kind: 'failed', error: { code: 'cancelled' } });
  });

  it('a cancel landing DURING generateMedia (the post-await re-check) → cancelled, no stray cost:updated', async () => {
    // The pre-egress abort check passes (signal not yet aborted), generateMedia resolves a VALID result while
    // the run cancels mid-flight, and the post-await re-check must win — returning `cancelled` BEFORE the cost
    // emit (#onOutcome's #settled guard cannot un-emit a fired cost:updated).
    const sig = {
      aborted: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const provider: LlmProvider = {
      ...generativeProvider(),
      generateMedia: () => {
        sig.aborted = true; // the run cancels while generateMedia is in-flight (it still resolves a result)
        return Promise.resolve({ media: image, raw: {} });
      },
    };
    const { ctx, events } = ctxFor(genVertex());
    const outcome = await createAgentNodeExecutor(genDeps(provider)).execute({
      ...ctx,
      signal: sig,
    });
    expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'cancelled' } });
    expect(events.filter((e) => e.type === 'cost:updated')).toHaveLength(0); // the post-await guard suppresses it
  });
});

describe('generativeUnits — authored media volume (ADR-0045 §5)', () => {
  it('image: count, defaulting to the conservative built-in when unset', () => {
    expect(generativeUnits('image', agentNode({ count: 4 }))).toBe(4);
    expect(generativeUnits('image', agentNode())).toBe(DEFAULT_MEDIA_UNIT_ESTIMATE.image);
  });

  it('audio/video: duration_seconds, defaulting to the conservative built-in when unset', () => {
    expect(generativeUnits('audio', agentNode({ duration_seconds: 12 }))).toBe(12);
    expect(generativeUnits('video', agentNode())).toBe(DEFAULT_MEDIA_UNIT_ESTIMATE.video);
  });

  it('audio/video: DURATION only — `count` is not billed, because no adapter sends it', () => {
    // This test previously pinned `count × duration_seconds` and was the reason the over-charge survived:
    // it asserted the ADR's formula rather than what the adapters do. Gemini's Veo hard-codes
    // `numberOfVideos: 1` and never reads `req.count`, so `count: 3, duration_seconds: 10` produced ONE
    // ten-second clip and billed thirty seconds — a 3× over-charge recorded as realized cost.
    expect(generativeUnits('video', agentNode({ duration_seconds: 10, count: 3 }))).toBe(10);
    // `count` alone likewise does not scale the conservative duration default.
    expect(generativeUnits('audio', agentNode({ count: 2 }))).toBe(
      DEFAULT_MEDIA_UNIT_ESTIMATE.audio,
    );
  });
});

describe('createAgentNodeExecutor — reasoning-effort gate (ADR-0066, the workflow path)', () => {
  const reasoningAgent: Agent = { ...AGENT, reasoning_effort: 'high' };
  async function capturedReq(
    overrides: Partial<AgentRunnerDeps>,
    agent: Agent,
    node = agentNode(),
  ): Promise<LlmRequest | undefined> {
    const cap = reqCapturingProvider();
    const exec = createAgentNodeExecutor(deps(cap.provider, overrides));
    const { ctx } = ctxFor(vertexFor({ kind: 'agent', node, resolvedAgent: agent }));
    await exec.execute(ctx);
    return cap.req();
  }

  it('SENDS the authored tier when the model is reasoning-capable', async () => {
    const req = await capturedReq(
      {
        resolveEffortTiers: () => new Set<ReasoningEffort>(['off', 'low', 'medium', 'high', 'max']),
      },
      reasoningAgent,
    );
    expect(req?.reasoningEffort).toBe('high');
  });

  it('uses the node override for both effort eligibility and the cap check', async () => {
    const model = 'claude-opus-4-8';
    const agent = { ...reasoningAgent, model: 'claude-haiku-4-5' };
    const withhold = vi.fn(() => true);
    const notice = vi.fn();
    const lookup: NonNullable<AgentRunnerDeps['resolveEffortTiers']> = (id) =>
      new Set<ReasoningEffort>(id === model ? ['high'] : []);
    const overrides = { resolveEffortTiers: lookup, onEffortWithheld: notice };
    const node = agentNode({ model, max_tokens: 512 });
    const admitted = await capturedReq(overrides, agent, node);
    expect(admitted).toMatchObject({ model, reasoningEffort: 'high' });
    expect(notice).not.toHaveBeenCalled();

    const capped = await capturedReq({ ...overrides, withheldByCap: withhold }, agent, node);
    expect(capped).toMatchObject({ model, maxTokens: 512 });
    expect(capped?.reasoningEffort).toBeUndefined();
    expect(withhold).toHaveBeenCalledWith(
      model,
      'high',
      512,
      expect.objectContaining({ id: 'anthropic' }),
    );
    expect(notice).toHaveBeenCalledWith(
      { kind: 'capped', requested: 'high', maxTokens: 512 },
      model,
      'anthropic',
    );
  });

  it('WITHHOLDS the tier when the model is NOT reasoning-capable (a non-reasoning model would reject it)', async () => {
    const req = await capturedReq(
      { resolveEffortTiers: () => new Set<ReasoningEffort>() },
      reasoningAgent,
    );
    expect(req?.reasoningEffort).toBeUndefined();
  });

  it('WITHHOLDS the tier when NO resolver is wired (the safe default)', async () => {
    const req = await capturedReq({}, reasoningAgent);
    expect(req?.reasoningEffort).toBeUndefined();
  });

  it('WITHHOLDS a tier the model REJECTS — a NON-EMPTY accepted set that omits the authored one', async () => {
    // THE case this gate exists for, and the one the suite was missing: the two tests above use "everything" and
    // "nothing", and both pass against a gate that merely checks whether the set is empty. The real bug is a model
    // that reasons, offers a ladder, and is simply not offering THIS rung — `gpt-5.4-pro` with `low`. A review
    // pointed out that `effortToSend` could be changed to promote a rejected tier to `accepted[0]` and every
    // integration test would still be green.
    const req = await capturedReq(
      { resolveEffortTiers: () => new Set<ReasoningEffort>(['medium', 'high', 'max']) },
      reasoningAgent, // authors `high`… which IS accepted — so re-author to the rejected one below.
    );
    expect(req?.reasoningEffort).toBe('high');

    const rejected = await capturedReq(
      { resolveEffortTiers: () => new Set<ReasoningEffort>(['medium', 'high', 'max']) },
      { ...reasoningAgent, reasoning_effort: 'low' as const },
    );
    expect(rejected?.reasoningEffort).toBeUndefined(); // withheld — NEVER promoted to a neighbouring tier
  });

  it('TELLS the host when it withholds — a silently-dropped tier is billed at the provider default', async () => {
    // The gate replaced a loud 400 with a quiet no-op. On an authored workflow the quiet no-op is the worse of the
    // two: the run succeeds, the knob does nothing, and nothing in the output admits it.
    const withheld: Array<{ kind: string; model: string }> = [];
    await capturedReq(
      {
        resolveEffortTiers: () => new Set<ReasoningEffort>(['medium', 'high', 'max']),
        onEffortWithheld: (result, model) => withheld.push({ kind: result.kind, model }),
      },
      { ...reasoningAgent, reasoning_effort: 'low' as const },
    );
    expect(withheld).toHaveLength(1);
    expect(withheld[0]?.kind).toBe('rejected');
    expect(withheld[0]?.model).toBe(reasoningAgent.model);

    // …and it stays quiet when the tier rides, so the channel is a signal and not noise on every turn.
    const quiet: string[] = [];
    await capturedReq(
      {
        resolveEffortTiers: () => new Set<ReasoningEffort>(['medium', 'high', 'max']),
        onEffortWithheld: (result) => quiet.push(result.kind),
      },
      reasoningAgent,
    );
    expect(quiet).toEqual([]);
  });

  it('sends nothing when the agent authored NO tier — even on a capable model', async () => {
    const req = await capturedReq(
      {
        resolveEffortTiers: () => new Set<ReasoningEffort>(['off', 'low', 'medium', 'high', 'max']),
      },
      AGENT,
    );
    expect(req?.reasoningEffort).toBeUndefined();
  });
});

describe('approval preparation through the actual dispatcher', () => {
  it('prepares without keys, notices, tools or egress and executes the retained first request', async () => {
    const requests: LlmRequest[] = [];
    const underlying = provider([{ type: 'text_delta', text: 'ANSWER' }, STOP]);
    const stream = vi.fn((request: LlmRequest, key: string) => {
      requests.push(request);
      return underlying.stream(request, key);
    });
    const keyFor = vi.fn(() => 'offline-key');
    const notice = vi.fn();
    const runner = createAgentNodeExecutor(
      deps(
        { ...underlying, stream },
        {
          keyFor,
          onEffortWithheld: notice,
          resolveEffortTiers: () => undefined,
        },
      ),
    );
    const executor = createDispatchingNodeExecutor({ agent: runner });
    const config: AgentPlanConfig = {
      kind: 'agent',
      node: agentNode({ max_tokens: 1 }),
      resolvedAgent: { ...AGENT, reasoning_effort: 'high' },
    };
    const inputs = { text: 'original' };
    const { ctx, events } = ctxFor(vertexFor(config), inputs);
    const preparationContext: NodePreparationContext = {
      vertex: ctx.vertex,
      runOutputs: ctx.runOutputs,
      inputs: ctx.inputs,
      ctx: ctx.ctx,
      secretInputNames: ctx.secretInputNames,
      toolPolicy: ctx.toolPolicy,
      signal: ctx.signal,
    };
    const prepare = executor.prepareBudgetDispatch?.bind(executor);
    expect(prepare).toBeTypeOf('function');
    if (prepare === undefined) throw new Error('dispatcher dropped preparation capability');
    const prepared = await prepare(preparationContext);
    expect(prepared.kind).toBe('prepared');
    if (prepared.kind !== 'prepared') throw new Error('preparation failed');
    const resolvePrice: PricingOverlay = new Map([
      [
        AGENT.model,
        {
          provider: 'anthropic',
          nativeId: AGENT.model,
          displayName: AGENT.model,
          contextWindowTokens: 1000000,
          maxOutputTokens: 128000,
          inputPerMtokMicrocents: 1000000,
          outputPerMtokMicrocents: 1000000,
          cachedInputPerMtokMicrocents: 1000000,
        },
      ],
    ]);
    const quote = prepared.preparation.quote({ strictCostCap: true, resolvePrice });
    expect(quote.kind).toBe('quoted');
    expect(keyFor).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    inputs.text = 'changed after preparation';
    expect(await prepared.preparation.execute(ctx)).toMatchObject({
      kind: 'completed',
      output: 'ANSWER',
    });
    expect(keyFor).toHaveBeenCalledTimes(1);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(requests[0]?.messages).toMatchObject([{ content: [{ text: 'Summarize: original' }] }]);
  });
});
