import type { CapabilityFlags, LlmProvider, ProviderId, StreamChunk } from '@relavium/llm';
import { RunEventSchema, type RunEvent } from '@relavium/shared';
import { beforeAll, describe, expect, it } from 'vitest';

import { parseWorkflow } from '../parser.js';
import { createExpressionSandbox, type ExpressionSandbox } from '../expression/sandbox.js';
import type { ToolDef as CoreToolDef, ToolRegistry, ToolResultPart } from '../tools/types.js';
import { BUILTIN_TOOLS } from '../tools/builtins.js';
import { createToolRegistry } from '../tools/registry.js';
import { markUntrusted } from '../tools/untrusted.js';
import { verifyAssignedRecords } from './declared-tables.js';
import { WorkflowEngine } from './engine.js';
import {
  createAbortController,
  createInMemoryEffectJournalStore,
  createInMemoryHost,
  InMemoryRunStore,
  type TimerKind,
} from './execution-host.js';
import { createStandardNodeExecutor } from './node-handlers/dispatcher.js';
import type { RunHandle } from './run-handle.js';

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

/** A provider that replays a different chunk list per call (call N → scripts[N]). */
function scriptedProvider(scripts: StreamChunk[][], id: ProviderId = 'anthropic'): LlmProvider {
  let call = 0;
  return {
    id,
    supports: CAPS,
    generate: () => {
      throw new Error('unused');
    },
    stream: () => streamOf(scripts[call++] ?? []),
  };
}

/** A registry that is never dispatched (the content-only e2e agents use no tools). */
const noToolRegistry: ToolRegistry = {
  has: () => false,
  list: () => [],
  dispatch: () => Promise.reject(new Error('no tool dispatch expected')),
};

/** A registry that returns a sanitized echo outcome (for the tool round-trip e2e). */
const echoRegistry: ToolRegistry = {
  has: () => true,
  list: () => ['echo'],
  dispatch: (call) => {
    const result: ToolResultPart = { type: 'tool_result', toolCallId: call.id, result: 'TOOL-OK' };
    return Promise.resolve({
      output: 'TOOL-OK',
      mediaAttachments: markUntrusted([]),
      toolResult: markUntrusted(result),
      truncated: false,
      events: {
        call: { toolId: call.name, toolInput: {} },
        result: { toolId: call.name, success: true, outputSummary: 'TOOL-OK' },
      },
    });
  },
};

/** The matching LLM-visible tool def for the echo registry. */
const echoToolDef: CoreToolDef = {
  id: 'echo',
  source: 'builtin',
  description: 'echo',
  parseArgs: (raw) => raw,
  llmVisibleParams: { type: 'object' },
  policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
  dispatch: () => Promise.reject(new Error('echoToolDef dispatch is not used directly')),
};

// **The budgeted twin, and it exists for one reason.** `agent-turn.ts` REBUILDS its `ChainCapabilities`
// when `preEgress` is defined, and the deadline ports survive that rebuild only by an object spread. A
// workflow with no `budget:` block gets no governor, so `ctx.preEgress` is `undefined` and the turn takes
// the pass-through branch instead. Measured: dropping the ports inside the rebuild left all 1335 core tests
// green — every budgeted run silently reverted to unbounded and nothing noticed.
const BUDGETED_WORKFLOW = parseWorkflow(
  `schema_version: '1.0'
workflow:
  id: e2e-agent-budgeted
  budget:
    max_cost_microcents: 5000000
    on_exceed: warn
  inputs:
    - name: text
      type: string
  agents:
    - id: summarizer
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: You summarize.
  nodes:
    - id: sum
      type: agent
      agent_ref: summarizer
      prompt_template: 'Summarize: {{inputs.text}}'
  edges: []
`,
);

const WORKFLOW = parseWorkflow(
  `schema_version: '1.0'
workflow:
  id: e2e-agent
  inputs:
    - name: text
      type: string
  agents:
    - id: summarizer
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: You summarize.
  nodes:
    - id: sum
      type: agent
      agent_ref: summarizer
      prompt_template: 'Summarize: {{inputs.text}}'
  edges: []
`,
);

async function drain(handle: RunHandle): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  return events;
}

function assertGapFreeSeq(events: readonly RunEvent[]): void {
  const seqs = events.map((e) => e.sequenceNumber).sort((a, b) => a - b);
  seqs.forEach((seq, index) => expect(seq).toBe(index));
}

let sandbox: ExpressionSandbox;

beforeAll(async () => {
  sandbox = await createExpressionSandbox();
});

// S02. The external manifest and print log determine the expected key.
// Neither the key nor another branch's findings are in a reader prompt.
describe('independent dispatch-label evidence before and after synthesis', () => {
  const manifest = Array.from({ length: 20 }, (_, i) => ({
    id: 'L' + String(i + 1).padStart(2, '0'),
    zone: i % 2 ? 'W' : 'E',
  }));
  const prints = manifest
    .map(({ id, zone }) => ({
      id,
      zone: ['L02', 'L07', 'L13', 'L18', 'L20'].includes(id) ? (zone === 'E' ? 'W' : 'E') : zone,
    }))
    .reverse();
  const observedSchema = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        version: { type: 'string' },
        disposition: { enum: ['include', 'exclude'] },
      },
      required: ['id', 'version', 'disposition'],
      additionalProperties: false,
    },
  };
  const finalSchema = {
    type: 'object',
    properties: {
      count: { type: 'integer' },
      reprint: { type: 'array', items: { type: 'string' } },
    },
    required: ['count', 'reprint'],
    additionalProperties: false,
  };
  const cases = [
    'original',
    'omit-void',
    'duplicate',
    'foreign',
    'wrong-reader',
    'stale',
    'void',
    'wrong-final',
    'wrong-count',
    'wrong-order',
    'reinstate',
    'restore-l18',
    'reverse',
    'corrected',
    'restored',
  ] as const;
  for (const width of [2, 4]) {
    const placements = cases.flatMap((variant) =>
      Array.from(
        {
          length: [
            'omit-void',
            'duplicate',
            'foreign',
            'wrong-reader',
            'stale',
            'void',
            'restore-l18',
          ].includes(variant)
            ? width
            : 1,
        },
        (_, offset) => ({ variant, offset }),
      ),
    );
    it.each(placements)(
      'checks ' + width + ' returning branches · $variant · rotation $offset',
      async ({ variant, offset }) => {
        const readers = Array.from({ length: width }, (_, i) => 'r' + String(i));
        const voids =
          variant === 'restore-l18'
            ? ['L03', 'L13']
            : variant === 'reinstate'
              ? ['L03', 'L18']
              : ['L03', 'L13', 'L18'];
        const log = variant === 'corrected' ? manifest : prints;
        const source = (variant === 'reverse' ? [...manifest].reverse() : manifest).map(
          ({ id, zone }, index) => ({
            id,
            reader: 'r' + String((index + offset) % width),
            version: 'v2',
            disposition:
              !voids.includes(id) && log.find((row) => row.id === id)?.zone !== zone
                ? 'include'
                : 'exclude',
          }),
        );
        const key =
          variant === 'restore-l18'
            ? ['L02', 'L07', 'L18', 'L20']
            : variant === 'reverse'
              ? ['L20', 'L07', 'L02']
              : variant === 'corrected'
                ? []
                : variant === 'reinstate'
                  ? ['L02', 'L07', 'L13', 'L20']
                  : ['L02', 'L07', 'L20'];
        const reprint =
          variant === 'wrong-final'
            ? ['L02', 'L07', 'L18']
            : variant === 'wrong-order'
              ? [...key].reverse()
              : key;
        const final = { count: variant === 'wrong-count' ? 2 : key.length, reprint };
        const observations = source
          .flatMap((row) => {
            if (row.id !== 'L18') return [row];
            switch (variant) {
              case 'omit-void':
                return [];
              case 'duplicate':
                return [row, row];
              case 'foreign':
                return [{ ...row, id: 'L21' }];
              case 'wrong-reader':
                return [{ ...row, reader: 'r' + String((18 + offset) % width) }];
              case 'stale':
                return [{ ...row, version: 'v1' }];
              case 'void':
                return [{ ...row, disposition: 'include' }];
              default:
                return [row];
            }
          })
          .reverse();
        const pre = ![
          'omit-void',
          'duplicate',
          'foreign',
          'wrong-reader',
          'stale',
          'void',
        ].includes(variant);
        const post = !['wrong-final', 'wrong-count', 'wrong-order'].includes(variant);
        expect(verifyAssignedRecords({ count: 20, source, observed: observations }).state).toBe(
          pre ? 'agrees' : 'disputed',
        );
        expect(
          verifyAssignedRecords({ count: 20, source, final: { count: final.count, ids: reprint } })
            .state,
        ).toBe(post ? 'agrees' : 'disputed');
        // Only fixture constants are authored here. Each node owns its reader
        // identity. Do not trust the report to supply it or infer it from timing.
        const verify = `(() => {
 const expected=${JSON.stringify(source)};
 const rows=${JSON.stringify(readers)}.flatMap(reader=>run.outputs[reader].map(record=>({...record,reader})));
 return rows.length===expected.length && expected.every(a=>rows.some(b=>a.id===b.id && a.reader===b.reader && a.version===b.version && a.disposition===b.disposition))
 ? expected.filter(r=>r.disposition==='include').map(r=>r.id) : null;
 })()`;
        const check = `(() => {
 const ids=run.outputs.verify, result=run.outputs.summarize;
 return result.count===ids.length && JSON.stringify(result.reprint)===JSON.stringify(ids) ? result : null;
 })()`;
        const agent = { type: 'agent', agent_ref: 'reader', require_answer: true };
        const edge = (from: string, to: string) => ({ from, to });
        const workflow = parseWorkflow(
          JSON.stringify({
            schema_version: '1.0',
            workflow: {
              id: 'labels',
              agents: [
                {
                  id: 'reader',
                  provider: 'anthropic',
                  model: 'claude-opus-4-8',
                  system_prompt: 'Return only the requested JSON.',
                },
              ],
              nodes: [
                { id: 'start', type: 'input' },
                { id: 'split', type: 'parallel', parallel_of: readers },
                ...readers.map((id) => {
                  const ids = new Set(
                    source.filter((row) => row.reader === id).map((row) => row.id),
                  );
                  const packet = {
                    manifest: manifest.filter((r) => ids.has(r.id)),
                    prints: log.filter((r) => ids.has(r.id)),
                    voids: voids.filter((i) => ids.has(i)),
                  };
                  return {
                    ...agent,
                    id,
                    prompt_template:
                      id +
                      ' Report each id, version v2 and disposition. Include nonvoid mismatches only. ' +
                      JSON.stringify(packet),
                    output_schema: observedSchema,
                  };
                }),
                { id: 'join', type: 'merge', merge_strategy: 'concat' },
                {
                  id: 'verify',
                  type: 'transform',
                  transform: verify,
                  output_schema: { type: 'array', items: { type: 'string' } },
                },
                {
                  ...agent,
                  id: 'summarize',
                  prompt_template:
                    'Report reprint array and count {{run.outputs["verify"] | json}}',
                  output_schema: finalSchema,
                },
                { id: 'check', type: 'transform', transform: check, output_schema: finalSchema },
                { id: 'release', type: 'output' },
              ],
              edges: [
                edge('start', 'split'),
                ...readers.map((id) => edge(id, 'join')),
                edge('join', 'verify'),
                edge('verify', 'summarize'),
                edge('summarize', 'check'),
                edge('check', 'release'),
              ],
            },
          }),
        );
        const calls: string[] = [];
        const script: LlmProvider = {
          ...provider([]),
          stream(request) {
            const prompt = request.messages.find((m) => m.role === 'user')?.content[0];
            if (prompt?.type !== 'text') throw new Error('No prompt');
            const role = prompt.text.split(' ')[0];
            if (!role) throw new Error('No role');
            calls.push(role);
            const reply =
              role === 'Report'
                ? final
                : observations
                    .filter((r) => r.reader === role)
                    .map(({ id, version, disposition }) => ({ id, version, disposition }));
            return streamOf([
              { type: 'text_delta', text: JSON.stringify(reply) },
              {
                type: 'stop',
                stopReason: 'stop',
                usage: { kind: 'complete', usage: { inputTokens: 30, outputTokens: 80 } },
              },
            ]);
          },
        };
        const engine = new WorkflowEngine({
          host: createInMemoryHost(),
          executor: agentExecutor(() => script),
        });
        const events = await drain(engine.start({ workflow }));
        assertGapFreeSeq(events);
        expect(
          calls.sort(),
          JSON.stringify(events.filter((e) => e.type === 'node:failed')),
        ).toEqual([...readers, ...(pre ? ['Report'] : [])].sort());
        expect(events.filter((e) => e.type === 'cost:updated')).toHaveLength(calls.length);
        expect(
          events.filter((e) => e.type === 'node:started' && e.nodeId === 'release'),
        ).toHaveLength(pre && post ? 1 : 0);
        if (!pre || !post)
          expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
            nodeId: !pre ? 'verify' : 'check',
            error: { code: 'validation' },
          });
        expect(events.at(-1)?.type).toBe(pre && post ? 'run:completed' : 'run:failed');
      },
    );
  }
});

describe('required workflow answers (ADR-0301)', () => {
  const usage = { kind: 'complete', usage: { inputTokens: 8, outputTokens: 4 } } as const;
  function definition(
    required: boolean,
    schema = '',
    prompt = 'Read.',
    system = 'Report.',
    inherited = false,
  ) {
    const declaration = schema ? 'output_schema: ' + schema : '';
    return parseWorkflow(`schema_version: '1.0'
workflow:
  id: delivery
  agents:
    - id: reader
      provider: anthropic
      model: claude-opus-4-8
      system_prompt: '${system}'
      ${inherited ? declaration : ''}
  nodes:
    - id: read
      type: agent
      agent_ref: reader
      prompt_template: '${prompt}'
      ${required ? 'require_answer: true' : ''}
      ${inherited ? '' : declaration}
    - id: consumer
      type: output
  edges:
    - { from: read, to: consumer }
`);
  }
  const object = '{ type: object, properties: { code: { type: string } }, required: [code] }';
  const valid = '{"code":"ok"}';
  const cases = [
    ['complete', valid, 'stop'],
    ['empty', '', 'stop'],
    ['gap', '  ', 'stop'],
    ['cut-empty', '', 'length'],
    ['cut-prefix', '{"code":', 'length'],
    ['cut-parseable', valid, 'length'],
    ['blocked', '', 'content_filter'],
    ['blocked-partial', '{"code":', 'content_filter'],
    ['blocked-parseable', valid, 'content_filter'],
    ['wrong-shape', '{"other":1}', 'stop'],
    ['restored', valid, 'stop'],
  ] as const;
  async function execute(workflow: ReturnType<typeof definition>, chunks: StreamChunk[]) {
    let sends = 0;
    const source = provider(chunks);
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => ({
        ...source,
        stream(request, key) {
          sends++;
          return source.stream(request, key);
        },
      })),
    });
    const events = await drain(engine.start({ workflow, inputs: {} }));
    assertGapFreeSeq(events);
    expect(sends).toBe(1);
    expect(events.filter((e) => e.type === 'cost:updated')).toHaveLength(
      chunks.some((c) => c.type === 'stop') ? 1 : 0,
    );
    return events;
  }
  for (const required of [true, false])
    for (const structured of [true, false]) {
      it.each(cases)(
        'required=' + required + ' structured=' + structured + ' · %s',
        async (id, text, stopReason) => {
          const events = await execute(definition(required, structured ? object : ''), [
            ...(text ? [{ type: 'text_delta' as const, text }] : []),
            { type: 'stop', stopReason, usage },
          ]);
          const ok =
            (!structured || text === valid) &&
            (!required || (stopReason === 'stop' && !!text.trim()));
          expect(events.at(-1)?.type, id).toBe(ok ? 'run:completed' : 'run:failed');
          expect(
            events.filter((e) => e.type === 'node:started' && e.nodeId === 'consumer'),
          ).toHaveLength(ok ? 1 : 0);
          if (!ok)
            expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
              error: {
                code: required && stopReason === 'content_filter' ? 'content_filter' : 'validation',
                retryable: false,
              },
              evidence: { stopReason },
            });
        },
      );
    }

  it.each([
    ['false', 'boolean', true],
    ['0', 'integer', true],
    ['[]', 'array', true],
    ['{}', 'object', true],
    ['"  "', 'string', false],
    ['null', '"null"', false],
  ] as const)('checks inherited schema for %s', async (text, type, ok) => {
    const events = await execute(
      definition(true, '{ type: ' + type + ' }', 'Read.', 'Report.', true),
      [
        { type: 'text_delta', text },
        { type: 'stop', stopReason: 'stop', usage },
      ],
    );
    expect(events.at(-1)?.type).toBe(ok ? 'run:completed' : 'run:failed');
  });
  it.each([
    '{{run.outputs.read | json}}',
    '{{run.outputs["absent"] | json}}',
    '{{run.outputs["read"].[bad]}}',
    '{{inputs.missing}}',
    '{{run.outputs["read"].answer}}',
    '{{run.outputs["read"] | length | length}}',
    '{{run.outputs["read"] | length | read_file}}',
    '{{inputs.missing | unknown}}',
    '{{ctx.absent | default()}}',
  ])('refuses an invalid binding before the first paid node · %s', (prompt) => {
    const initial = definition(true);
    const workflow = parseWorkflow(
      JSON.stringify({
        ...initial,
        workflow: {
          ...initial.workflow,
          nodes: [
            ...initial.workflow.nodes,
            { id: 'review', type: 'agent', agent_ref: 'reader', prompt_template: prompt },
          ],
          edges: [...initial.workflow.edges, { from: 'read', to: 'review' }],
        },
      }),
    );
    let resolved = 0;
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => {
        resolved++;
        return provider([]);
      }),
    });
    expect(() => engine.start({ workflow, inputs: {} })).toThrow(/template|referenced/u);
    expect(resolved).toBe(0);
  });
  it.each(cases)(
    'requires the same answer with attempt projections disabled · %s',
    async (_name, text, stopReason) => {
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        includeAttemptEvidence: false,
        executor: agentExecutor(() =>
          provider([
            { type: 'text_delta', text },
            { type: 'stop', stopReason, usage },
          ]),
        ),
      });
      const events = await drain(engine.start({ workflow: definition(true, object) }));
      const ok = text === valid && stopReason === 'stop';
      if (!ok)
        expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
          error: {
            code: stopReason === 'content_filter' ? 'content_filter' : 'validation',
            retryable: false,
          },
        });
      expect(events.at(-1)?.type).toBe(ok ? 'run:completed' : 'run:failed');
      expect(events.some((e) => 'evidence' in e)).toBe(false);
      expect(events.filter((e) => e.type === 'cost:updated')).toHaveLength(1);
      expect(
        events.filter((e) => e.type === 'node:started' && e.nodeId === 'consumer'),
      ).toHaveLength(ok ? 1 : 0);
    },
  );

  it('does not consume a compatible stop when a native pause or unknown reason was observed', async () => {
    const events = await execute(definition(true), [
      { type: 'text_delta', text: 'partial' },
      { type: 'stop', stopReason: 'stop', unconfirmedStop: true, usage },
    ]);
    expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
      nodeId: 'read',
      error: { code: 'validation' },
      evidence: { send: 'received' },
    });
    expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'consumer')).toBe(false);
  });
  it.each([
    'human',
    'blank',
    'length',
    'unknown',
    'valid',
    'read-no-answer',
    'read-bad-snapshot',
    'read-lost',
    'read-wrong',
    'read-valid',
  ] as const)(
    'rechecks the completed required producer before a later approval (%s)',
    async (mode) => {
      const original = definition(true);
      const workflow = parseWorkflow(
        JSON.stringify({
          ...original,
          workflow: {
            ...original.workflow,
            agents: original.workflow.agents?.map((agent) =>
              mode.startsWith('read-') ? { ...agent, tools: ['list_directory'] } : agent,
            ),
            nodes: [
              ...original.workflow.nodes.map((node) =>
                node.type === 'agent' && mode.startsWith('read-')
                  ? {
                      ...node,
                      tools: ['list_directory'],
                      require_read: { tool: 'list_directory', path: '.' },
                    }
                  : node,
              ),
              {
                id: 'approval',
                type: 'human_gate',
                gate_type: 'approval',
                message_template: 'Release?',
              },
            ],
            edges: [
              { from: 'read', to: 'approval' },
              { from: 'approval', to: 'consumer' },
            ],
          },
        }),
      );
      const read = workflow.workflow.nodes.find((n) => n.id === 'read');
      if (read?.type === 'agent') {
        if (mode === 'read-no-answer') Object.assign(read, { require_answer: false });
        if (mode === 'read-bad-snapshot')
          Object.assign(read.require_read ?? {}, { snapshot_input: 'absent' });
      }
      const store = new InMemoryRunStore(JSON.stringify(workflow));
      const host = createInMemoryHost({ store });
      const runId = '11111111-2222-4333-8444-555555555555';
      const base = { runId, timestamp: host.clock.now() };
      const prefix: RunEvent[] = [
        {
          ...base,
          sequenceNumber: 0,
          type: 'run:started',
          workflowId: await store.resolveWorkflowId(workflow.workflow.id),
          inputs: {},
          executionMode: 'local',
        },
        { ...base, sequenceNumber: 1, type: 'node:started', nodeId: 'read', nodeType: 'agent' },
      ];
      if (mode === 'human') {
        prefix.push(
          {
            ...base,
            sequenceNumber: 2,
            type: 'human_gate:paused',
            nodeId: 'read',
            gateId: 'answer',
            gateType: 'input',
            message: 'Answer',
          },
          {
            ...base,
            sequenceNumber: 3,
            type: 'human_gate:resumed',
            nodeId: 'read',
            decision: 'input_provided',
            decidedBy: 'operator',
            payload: 'human',
          },
        );
      } else
        prefix.push({
          ...base,
          sequenceNumber: 2,
          type: 'node:completed',
          nodeId: 'read',
          output: mode === 'blank' ? '  ' : 'done',
          tokensUsed: { input: 3, output: 4 },
          durationMs: 10,
          ...(mode === 'unknown'
            ? {}
            : {
                evidence: {
                  stage: 'generation' as const,
                  send: 'received' as const,
                  ...(mode === 'read-valid' || mode === 'read-bad-snapshot'
                    ? { verifiedRead: 'list_directory' as const }
                    : mode === 'read-wrong'
                      ? { verifiedRead: 'read_file' as const }
                      : {}),
                  delivery: mode === 'length' ? ('truncated' as const) : ('visible' as const),
                  stopReason: mode === 'length' ? ('length' as const) : ('stop' as const),
                },
              }),
        });
      prefix.push({
        ...base,
        sequenceNumber: prefix.length,
        type: 'node:started',
        nodeId: 'approval',
        nodeType: 'human_in_the_loop',
      });
      prefix.push({
        ...base,
        sequenceNumber: prefix.length,
        type: 'human_gate:paused',
        nodeId: 'approval',
        gateId: 'review',
        gateType: 'approval',
        message: 'Release?',
      });
      prefix.push({
        ...base,
        sequenceNumber: prefix.length,
        type: 'run:paused',
        gateIds: ['review'],
        pendingGateCount: 1,
      });
      for (const event of prefix) await store.persistEvent(RunEventSchema.parse(event));
      const engine = new WorkflowEngine({
        host,
        executor: { execute: () => Promise.resolve({ kind: 'completed', output: 'done' }) },
      });
      const request = engine.resumeFromCheckpoint({
        workflow,
        runId,
        gateId: 'review',
        decision: { decision: 'approved', decidedBy: 'operator' },
      });
      if (mode === 'valid' || mode === 'read-valid') {
        const events = await drain(await request);
        expect(events.at(-1)?.type).toBe('run:completed');
      } else {
        if (mode === 'read-bad-snapshot' || mode === 'read-no-answer')
          await expect(request).rejects.toThrow(/required|require_read|snapshot/iu);
        else await expect(request).rejects.toThrow('Cannot verify the stored required answer.');
        expect(store.eventsFor(runId)).toEqual(prefix);
      }
    },
  );
  it('owns the admitted answer policy even when the caller edits the original node', async () => {
    const workflow = definition(true);
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: { execute: () => Promise.resolve({ kind: 'completed', output: '' }) },
    });
    const run = engine.start({ workflow });
    Object.assign(workflow.workflow.nodes[0] ?? {}, { require_answer: false });
    expect((await drain(run)).at(-1)?.type).toBe('run:failed');
  });
  it.each(['inherited', 'getter'] as const)(
    'does not promote a compatible stop with a %s marker',
    async (mode) => {
      let reads = 0;
      const stop = { type: 'stop' as const, stopReason: 'stop' as const, usage };
      Object.setPrototypeOf(
        stop,
        mode === 'inherited'
          ? { unconfirmedStop: true }
          : {
              get unconfirmedStop() {
                reads++;
                return true;
              },
            },
      );
      const events = await execute(definition(true), [
        { type: 'text_delta', text: 'partial' },
        stop,
      ]);
      expect(reads).toBe(0);
      expect(events.at(-1)?.type).toBe('run:failed');
      expect(events.filter((e) => e.type === 'cost:updated')).toHaveLength(1);
    },
  );
  it.each([
    ['{type: object, properties: {id: {type: string}}, additionalProperties: false}', ''],
    ['{type: object, properties: {id: {type: string}}, additionalProperties: false}', '.typo'],
    ['{type: object, properties: {id: {type: string}}}', '.id.invalid'],
    ['{type: array, items: {type: integer}}', '[0].bad'],
    ["{type: [string, 'null']}", '.bad'],
    ['{type: array, items: false}', '[0]'],
    ['{type: array}', '[4294967295]'],
    ['{type: object, properties: {blocked: false}}', '.blocked'],
    ['{type: number}', ' | default("none") | length'],
    ['{type: number, nullable: true}', ' | default("none") | length'],
    ['{const: 1}', '.typo'],
    ['{enum: ["ok"]}', '.typo'],
    [
      '{type: object, properties: {id: {type: number}}, required: [id]}',
      '.id | default("none") | length',
    ],
    ['{type: array, items: {type: number}, minItems: 1}', '[0] | default("none") | length'],
    ['', ' | length | default("oops") | length'],
  ])('rejects known impossible reader bindings before a charge (%s %s)', (schema, path) => {
    const original = definition(true, schema);
    const workflow = parseWorkflow(
      JSON.stringify({
        ...original,
        workflow: {
          ...original.workflow,
          nodes: [
            ...original.workflow.nodes,
            {
              id: 'writer',
              type: 'agent',
              agent_ref: 'reader',
              prompt_template: '{{run.outputs["read"]' + path + '}}',
            },
          ],
          edges: [
            { from: 'read', to: 'writer' },
            { from: 'writer', to: 'consumer' },
          ],
        },
      }),
    );
    let sent = 0;
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => {
        sent++;
        return provider([]);
      }),
    });
    expect(() => engine.start({ workflow })).toThrow(/template|collection/iu);
    expect(sent).toBe(0);
  });
  it.each([
    ['{type: number, nullable: true}', '', 'null'],
    ["{type: [number, 'null']}", '', 'null'],
    ['{enum: [null, 1]}', '', 'null'],
    ['{type: object, properties: {id: {type: number}}}', '.id', '{}'],
    [
      '{type: object, nullable: true, properties: {id: {type: number}}, required: [id]}',
      '.id',
      'null',
    ],
    ['{type: array, items: {type: number}}', '[0]', '[]'],
  ])('preserves an intentional fallback for %s%s', async (schema, path, value) => {
    const initial = definition(false, schema);
    const workflow = parseWorkflow(
      JSON.stringify({
        ...initial,
        workflow: {
          ...initial.workflow,
          nodes: [
            ...initial.workflow.nodes,
            {
              id: 'writer',
              type: 'agent',
              agent_ref: 'reader',
              prompt_template: '{{run.outputs["read"]' + path + ' | default("none") | length}}',
            },
          ],
          edges: [...initial.workflow.edges, { from: 'read', to: 'writer' }],
        },
      }),
    );
    let calls = 0;
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        provider([
          { type: 'text_delta', text: ++calls === 1 ? value : 'ok' },
          { type: 'stop', stopReason: 'stop', usage },
        ]),
      ),
    });
    const events = await drain(engine.start({ workflow }));
    expect(events.at(-1)?.type).toBe('run:completed');
    expect(calls).toBe(2);
  });
  it.each([true, false])(
    'preserves the media record when a scalar schema is ignored (inherited %s)',
    async (inherited) => {
      const initial = definition(false, '{type: string}', 'Read.', 'Report.', inherited);
      const workflow = parseWorkflow(
        JSON.stringify({
          ...initial,
          workflow: {
            ...initial.workflow,
            nodes: [
              { ...initial.workflow.nodes[0], output_modalities: ['image'] },
              {
                id: 'review',
                type: 'agent',
                agent_ref: 'reader',
                prompt_template: '{{run.outputs["read"].text}}',
              },
              initial.workflow.nodes[1],
            ],
            edges: [
              { from: 'read', to: 'review' },
              { from: 'review', to: 'consumer' },
            ],
          },
        }),
      );
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: {
          execute: () =>
            Promise.resolve({ kind: 'completed', output: { text: 'caption', media: [] } }),
        },
      });
      expect((await drain(engine.start({ workflow }))).at(-1)?.type).toBe('run:completed');
    },
  );
  it.each([false, true])(
    'retains required evidence across a parked run independently of projection (%s)',
    async (includeAttemptEvidence) => {
      const original = definition(true);
      const workflow = parseWorkflow(
        JSON.stringify({
          ...original,
          workflow: {
            ...original.workflow,
            nodes: [
              ...original.workflow.nodes,
              {
                id: 'approval',
                type: 'human_gate',
                gate_type: 'approval',
                message_template: 'Release?',
              },
            ],
            edges: [
              { from: 'read', to: 'approval' },
              { from: 'approval', to: 'consumer' },
            ],
          },
        }),
      );
      const store = new InMemoryRunStore(JSON.stringify(workflow));
      const host = createInMemoryHost({ store });
      let calls = 0;
      const build = () =>
        new WorkflowEngine({
          host,
          includeAttemptEvidence,
          executor: agentExecutor(() => {
            calls++;
            return provider([
              { type: 'text_delta', text: 'done' },
              { type: 'stop', stopReason: 'stop', usage },
            ]);
          }),
        });
      const handle = build().start({ workflow });
      const iterator = handle.events[Symbol.asyncIterator]();
      const projected: RunEvent[] = [];
      let gateId = '';
      for (;;) {
        const next = await iterator.next();
        if (next.done) throw new Error('missing pause');
        const event = next.value;
        projected.push(event);
        if (event.type === 'human_gate:paused') gateId = event.gateId;
        if (event.type === 'run:paused') break;
      }
      await handle.depart();
      expect(projected.some((e) => 'evidence' in e)).toBe(includeAttemptEvidence);
      expect(store.eventsFor(handle.runId).find((e) => e.type === 'node:completed')).toMatchObject({
        evidence: { send: 'received', stopReason: 'stop', delivery: 'visible' },
      });
      const resumed = await build().resumeFromCheckpoint({
        runId: handle.runId,
        workflow,
        gateId,
        decision: { decision: 'approved', decidedBy: 'operator' },
      });
      const events = await drain(resumed);
      expect(events.at(-1)?.type).toBe('run:completed');
      expect(calls).toBe(1);
    },
  );
  it.each([
    ['start', '.typo', false],
    ['start', '.value.typo', false],
    ['start', '.value', true],
    ['start', '.value | default(false) | length', false],
    ['start', '.value | default("not used") | length', false],
    ['array', '[1]', false],
    ['array', '[0]', true],
    ['array', '[1] | default("none")', true],
    ['map', '.item.err', false],
    ['map', '.item', true],
  ] as const)(
    'uses known bounds and input types for %s%s before the first request',
    async (kind, path, validPath) => {
      const array = kind === 'array';
      const schema = array
        ? '{type: array, maxItems: 1, items: {type: string}}'
        : '{type: object, additionalProperties: {type: string}}';
      const original = definition(true, schema);
      const name = kind === 'start' ? 'start' : 'read';
      const workflow = parseWorkflow(
        JSON.stringify({
          ...original,
          workflow: {
            ...original.workflow,
            inputs: [{ name: 'value', type: 'number', required: true }],
            nodes: [
              { id: 'start', type: 'input' },
              ...original.workflow.nodes,
              {
                id: 'writer',
                type: 'agent',
                agent_ref: 'reader',
                prompt_template: '{{run.outputs["' + name + '"]' + path + '}}',
              },
            ],
            edges: [
              { from: 'start', to: 'read' },
              { from: 'read', to: 'writer' },
              { from: 'writer', to: 'consumer' },
            ],
          },
        }),
      );
      let sent = 0;
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: agentExecutor(() => {
          sent++;
          return provider([
            { type: 'text_delta', text: array ? '["ok"]' : '{"item":"ok"}' },
            { type: 'stop', stopReason: 'stop', usage },
          ]);
        }),
      });
      const start = () => engine.start({ workflow, inputs: { value: 1 } });
      if (validPath) expect((await drain(start())).at(-1)?.type).toBe('run:completed');
      else expect(start).toThrow(/template/iu);
      expect(sent).toBe(validPath ? 2 : 0);
    },
  );
  it.each([
    ['concat', '', false],
    ['concat', '.typo', false],
    ['concat', '[2]', false],
    ['concat', '[0]', true],
    ['concat', '[0].typo', false],
    ['concat', ' | json', true],
    ['concat', ' | length', true],
    ['concat', '[2] | default("none")', true],
    ['object_merge', '', false],
    ['object_merge', '[0]', false],
    ['object_merge', '.id', true],
    ['object_merge', ' | json', true],
    ['object_merge', '.missing', false, 'closed'],
    ['object_merge', '.missing | default("allowed")', true, 'closed'],
    ['object_merge', '.id', true, 'closed'],
    ['object_merge', '.id.typo', false, 'closed'],
    ['object_merge', ' | json', false, 'text'],
    ['first', '', true],
    ['first', '.typo', false],
  ] as const)(
    'checks %s merge%s before spending on either reader',
    async (...[strategy, path, validPath, profile]) => {
      const objects = strategy === 'object_merge' && profile !== 'text';
      const initial = definition(
        true,
        profile === 'closed'
          ? '{type: object, properties: {id: {type: string}}, additionalProperties: false}'
          : objects
            ? '{type: object}'
            : '',
      );
      const branch = initial.workflow.nodes[0];
      const edge = (from: string, to: string) => ({ from, to });
      const workflow = parseWorkflow(
        JSON.stringify({
          ...initial,
          workflow: {
            ...initial.workflow,
            nodes: [
              { id: 'start', type: 'input' },
              { id: 'split', type: 'parallel', parallel_of: ['a', 'b'] },
              { ...branch, id: 'a' },
              { ...branch, id: 'b' },
              { id: 'join', type: 'merge', merge_strategy: strategy },
              {
                id: 'writer',
                type: 'agent',
                agent_ref: 'reader',
                prompt_template: '{{run.outputs["join"]' + path + '}}',
              },
              initial.workflow.nodes[1],
            ],
            edges: [
              edge('start', 'split'),
              edge('a', 'join'),
              edge('b', 'join'),
              edge('join', 'writer'),
              edge('writer', 'consumer'),
            ],
          },
        }),
      );
      let calls = 0;
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: agentExecutor(() => {
          calls++;
          return provider([
            { type: 'text_delta', text: objects ? '{"id":"ok"}' : 'ok' },
            { type: 'stop', stopReason: 'stop', usage },
          ]);
        }),
      });
      const start = () => engine.start({ workflow });
      if (validPath) expect((await drain(start())).at(-1)?.type).toBe('run:completed');
      else expect(start).toThrow(/collection|template|object_merge/iu);
      expect(calls).toBe(validPath ? 3 : 0);
    },
  );
  it('rejects a pending input substituted for a required agent at checkpoint recovery', async () => {
    const workflow = definition(true);
    const store = new InMemoryRunStore(JSON.stringify(workflow));
    const host = createInMemoryHost({ store });
    const runId = '11111111-2222-4333-8444-555555555555';
    const workflowId = await store.resolveWorkflowId(workflow.workflow.id);
    const base = { runId, timestamp: host.clock.now() };
    const prefix: RunEvent[] = [
      {
        ...base,
        sequenceNumber: 0,
        type: 'run:started',
        workflowId,
        inputs: {},
        executionMode: 'local',
      },
      { ...base, sequenceNumber: 1, type: 'node:started', nodeId: 'read', nodeType: 'agent' },
      {
        ...base,
        sequenceNumber: 2,
        type: 'human_gate:paused',
        nodeId: 'read',
        gateId: 'answer',
        gateType: 'input',
        message: 'Answer',
      },
      { ...base, sequenceNumber: 3, type: 'run:paused', gateIds: ['answer'], pendingGateCount: 1 },
    ];
    for (const event of prefix) await store.persistEvent(RunEventSchema.parse(event));
    const engine = new WorkflowEngine({
      host,
      executor: { execute: () => Promise.reject(new Error('unexpected dispatch')) },
    });
    await expect(
      engine.resumeFromCheckpoint({
        workflow,
        runId,
        gateId: 'answer',
        decision: { decision: 'input_provided', payload: 'unverified', decidedBy: 'operator' },
      }),
    ).rejects.toThrow('A pending human or media result');
    expect(store.eventsFor(runId)).toEqual(prefix);
  });

  it('requires an explicit node schema when the agent is resolved outside the frozen definition', async () => {
    const external = (schema: string) => {
      const base = definition(true, schema);
      return parseWorkflow(JSON.stringify({ ...base, workflow: { ...base.workflow, agents: [] } }));
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: { execute: () => Promise.resolve({ kind: 'completed', output: null }) },
    });
    expect(() => engine.start({ workflow: external('') })).toThrow('Inline the agent');
    const events = await drain(engine.start({ workflow: external(object) }));
    expect(events.at(-1)?.type).toBe('run:failed');
    expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'consumer')).toBe(false);
  });
  it('rejects a substituted input gate before the operator can answer', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: {
        execute: () =>
          Promise.resolve({ kind: 'paused', gate: { gateType: 'input', message: 'Answer' } }),
      },
    });
    const events = await drain(engine.start({ workflow: definition(true) }));
    expect(events.some((e) => e.type === 'human_gate:paused')).toBe(false);
    expect(events.at(-1)?.type).toBe('run:failed');
    expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
      nodeId: 'read',
      error: { code: 'validation' },
    });
  });

  it('keeps a literal system prompt, an intentional fallback and a valid output reference', async () => {
    const initial = definition(
      true,
      '',
      '{{inputs.absent | default("start")}}',
      'Literal {{not.a.binding}}',
    );
    const workflow = parseWorkflow(
      JSON.stringify({
        ...initial,
        workflow: {
          ...initial.workflow,
          nodes: [
            ...initial.workflow.nodes,
            {
              id: 'review',
              type: 'agent',
              agent_ref: 'reader',
              prompt_template: '{{run.outputs["read"] | json}}',
            },
          ],
        },
      }),
    );
    const received: string[] = [];
    const source = provider([
      { type: 'text_delta', text: 'report' },
      { type: 'stop', stopReason: 'stop', usage },
    ]);
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => ({
        ...source,
        stream(request, key) {
          received.push(JSON.stringify(request.messages));
          return source.stream(request, key);
        },
      })),
    });
    const events = await drain(engine.start({ workflow, inputs: {} }));
    expect(events.at(-1)?.type).toBe('run:completed');
    expect(received).toHaveLength(2);
    expect(received[0]).toContain('start');
    expect(received[1]).toContain('report');
  });
  it('keeps the fatal refusal cause for a filtered custom completion', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      includeAttemptEvidence: false,
      executor: {
        execute: () =>
          Promise.resolve({
            kind: 'completed',
            output: 'apparently valid',
            evidence: {
              stage: 'generation',
              send: 'received',
              stopReason: 'content_filter',
              delivery: 'refused',
            },
          }),
      },
    });
    const events = await drain(engine.start({ workflow: definition(true) }));
    expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
      error: { code: 'content_filter', retryable: false },
    });
    expect(events.filter((e) => e.type === 'node:started')).toHaveLength(1);
    expect(events.at(-1)?.type).toBe('run:failed');
  });

  it('withholds an unsupported completion, even from a custom executor', async () => {
    for (const kind of ['completed', 'branch'] as const) {
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: {
          execute: () =>
            Promise.resolve({ kind, output: 'apparently valid', selected: ['consumer'] }),
        },
      });
      const events = await drain(engine.start({ workflow: definition(true), inputs: {} }));
      expect(events.at(-1)?.type).toBe('run:failed');
      expect(events.filter((e) => e.type === 'node:started')).toHaveLength(1);
    }
  });

  it('requires an observed terminal even when text was visible', async () => {
    const events = await execute(definition(true), [{ type: 'text_delta', text: 'answer' }]);
    expect(events.at(-1)?.type).toBe('run:failed');
    expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'consumer')).toBe(false);
  });
});

describe('AgentRunner end-to-end through the WorkflowEngine', () => {
  it('runs an agent node, streaming tokens + cost, to run:completed', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        provider([
          { type: 'text_delta', text: 'a summary' },
          {
            type: 'stop',
            stopReason: 'stop',
            usage: { kind: 'complete', usage: { inputTokens: 8, outputTokens: 4 } },
          },
        ]),
      ),
    });

    const events = await drain(
      engine.start({ workflow: WORKFLOW, inputs: { text: 'the report' } }),
    );
    const types = events.map((e) => e.type);

    // The canonical sequence by colon name, gap-free.
    expect(types).toContain('run:started');
    expect(types).toContain('node:started');
    expect(types).toContain('agent:token');
    expect(types).toContain('cost:updated');
    expect(types.at(-1)).toBe('run:completed');
    assertGapFreeSeq(events);

    // The agent's streamed token + the node output.
    const token = events.find((e) => e.type === 'agent:token');
    expect(token?.type === 'agent:token' && token.token).toBe('a summary');
    const completed = events.find((e) => e.type === 'node:completed');
    expect(completed?.type === 'node:completed' && completed.output).toBe('a summary');
  });

  it('drives the fallback chain and still completes when the primary errors pre-content', async () => {
    const primary = provider([
      {
        type: 'error',
        error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
      },
    ]);
    const fallback = provider(
      [
        { type: 'text_delta', text: 'fallback wins' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 2, outputTokens: 2 } },
        },
      ],
      'openai',
    );
    // The agent's fallback_chain adds a second provider id; resolveProvider maps both to stubs.
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-fallback
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      fallback_chain:
        - model: claude-sonnet-4-6
          provider: openai
          max_attempts: 1
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor((id) => (id === 'anthropic' ? primary : fallback)),
    });

    const events = await drain(engine.start({ workflow: wf }));
    expect(events.map((e) => e.type).at(-1)).toBe('run:completed');
    const completed = events.find((e) => e.type === 'node:completed');
    expect(completed?.type === 'node:completed' && completed.output).toBe('fallback wins');
  });

  it('streams a tool round-trip through the engine + bus, gap-free, to run:completed', async () => {
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-tool
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      tools: [echo]
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(
        () =>
          scriptedProvider([
            // turn 1: a tool call
            [
              { type: 'tool_call_start', id: 'c1', name: 'echo' },
              { type: 'tool_call_end', id: 'c1' },
              {
                type: 'stop',
                stopReason: 'tool_use',
                usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
              },
            ],
            // turn 2: the answer
            [
              { type: 'text_delta', text: 'answer' },
              {
                type: 'stop',
                stopReason: 'stop',
                usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
              },
            ],
          ]),
        echoRegistry,
        [echoToolDef],
      ),
    });

    const events = await drain(engine.start({ workflow: wf }));
    const types = events.map((e) => e.type);
    // tool events flow through the #nodeEmit shared-fallthrough and the bus, in order, gap-free.
    expect(types).toContain('agent:tool_call');
    expect(types).toContain('agent:tool_result');
    expect(types.indexOf('agent:tool_call')).toBeLessThan(types.indexOf('agent:tool_result'));
    expect(types.at(-1)).toBe('run:completed');
    assertGapFreeSeq(events);
    const completed = events.find((e) => e.type === 'node:completed');
    expect(completed?.type === 'node:completed' && completed.output).toBe('answer');
  });

  it('records the MEASURED tool duration on the node terminal: the engine clock reaches the turn through the runner (ADR-0140 §4)', async () => {
    // A host whose clock moves only when the tool "runs": the registry advances it by 250 ms inside `dispatch`. The
    // two tool events are emitted after the dispatch returned, so only a clock read BEFORE and AFTER the dispatch —
    // the engine's own, handed down through the node context and the runner — can see the 250.
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    let offset = 0;
    const host = {
      ...createInMemoryHost(),
      clock: { now: () => new Date(base + offset).toISOString() },
    };
    const timedRegistry: ToolRegistry = {
      ...echoRegistry,
      dispatch: (call, ctx) => {
        offset += 250;
        return echoRegistry.dispatch(call, ctx);
      },
    };
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-tool-duration
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      tools: [echo]
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const engine = new WorkflowEngine({
      host,
      executor: agentExecutor(
        () =>
          scriptedProvider([
            [
              { type: 'tool_call_start', id: 'c1', name: 'echo' },
              { type: 'tool_call_end', id: 'c1' },
              {
                type: 'stop',
                stopReason: 'tool_use',
                usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
              },
            ],
            [
              { type: 'text_delta', text: 'answer' },
              {
                type: 'stop',
                stopReason: 'stop',
                usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
              },
            ],
          ]),
        timedRegistry,
        [echoToolDef],
      ),
    });

    const events = await drain(engine.start({ workflow: wf }));
    const completed = events.find((e) => e.type === 'node:completed');
    if (completed?.type !== 'node:completed') throw new Error('expected node:completed');
    expect(completed.toolActivity).toEqual([
      { toolId: 'echo', ok: true, resultRecorded: true, durationMs: 250 },
    ]);
  });

  it.each([0, 7])(
    'keeps the private exit %i separate from successful tool delivery',
    async (exitCode) => {
      const wf = parseWorkflow(`schema_version: '1.0'
workflow:
  id: offline-trace
  tools: {allowedCommands: ['pnpm test'], isolatedSteps: [n]}
  agents:
    - {id: a, model: claude-opus-4-8, provider: anthropic, system_prompt: hi, tools: [run_command]}
  nodes:
    - {id: n, type: agent, agent_ref: a, prompt_template: go}
  edges: []
`);
      const usage = { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } } as const;
      const registry = createToolRegistry({
        tools: BUILTIN_TOOLS,
        host: {
          process: {
            spawn: () => Promise.reject(new Error('unexpected ordinary spawn')),
            spawnIsolated: (_command, _args, _env, opts) => {
              opts.onOfflineExit?.(exitCode);
              return Promise.resolve({
                exitCode,
                stdout: 'SECRET-RESULT offline exit 33',
                stderr: '',
                durationMs: 1,
              });
            },
          },
        },
      });
      const journal = createInMemoryEffectJournalStore();
      const engine = new WorkflowEngine({
        effectJournal: journal.for,
        effectResume: journal.resume,
        host: createInMemoryHost(),
        executor: agentExecutor(
          () =>
            scriptedProvider([
              [
                { type: 'tool_call_start', id: 'c1', name: 'run_command' },
                {
                  type: 'tool_call_delta',
                  id: 'c1',
                  argsJsonDelta: '{"command":"pnpm","args":["test"]}',
                },
                { type: 'tool_call_end', id: 'c1' },
                { type: 'stop', stopReason: 'tool_use', usage },
              ],
              [
                { type: 'text_delta', text: 'answer' },
                { type: 'stop', stopReason: 'stop', usage },
              ],
            ]),
          registry,
          [...BUILTIN_TOOLS],
        ),
      });
      const events = await drain(engine.start({ workflow: wf }));
      expect(events.find((event) => event.type === 'agent:tool_result')).toMatchObject({
        success: true,
        offlineExit: exitCode,
      });
      const completed = events.find((event) => event.type === 'node:completed');
      expect(completed).toMatchObject({
        toolActivity: [
          { toolId: 'run_command', ok: true, resultRecorded: true, offlineExit: exitCode },
        ],
      });
      expect(JSON.stringify(completed)).not.toContain('SECRET-RESULT');
    },
  );

  describe('the three outcomes of a tool call, through the REAL registry (ADR-0140 §4)', () => {
    const TOOL_WORKFLOW = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-tool-outcomes
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      tools: [echo]
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const usage = { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } } as const;
    const callThenAnswer = (): LlmProvider =>
      scriptedProvider([
        [
          { type: 'tool_call_start', id: 'c1', name: 'echo' },
          { type: 'tool_call_end', id: 'c1' },
          { type: 'stop', stopReason: 'tool_use', usage },
        ],
        [
          { type: 'text_delta', text: 'answer' },
          { type: 'stop', stopReason: 'stop', usage },
        ],
      ]);
    const realRegistryWith = (
      parseArgs: (raw: unknown) => unknown,
      dispatch: () => Promise<unknown>,
    ): ToolRegistry =>
      createToolRegistry({
        tools: [
          {
            id: 'echo',
            source: 'builtin',
            description: 'echo',
            parseArgs,
            llmVisibleParams: { type: 'object' },
            policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
            dispatch,
          },
        ],
        host: {},
      });
    const clockedHost = (advance: { offset: number }) => ({
      ...createInMemoryHost(),
      clock: {
        now: () => new Date(Date.parse('2026-01-01T00:00:00.000Z') + advance.offset).toISOString(),
      },
    });

    it('a REFUSAL the model is told about is a recorded result: ok:false, resultRecorded:true, and no duration', async () => {
      const advance = { offset: 0 };
      const registry = realRegistryWith(
        () => {
          advance.offset += 250; // time passes while the registry refuses — it is still not a measured dispatch
          throw new Error('the arguments do not parse');
        },
        () => Promise.resolve('never reached'),
      );
      const engine = new WorkflowEngine({
        host: clockedHost(advance),
        executor: agentExecutor(callThenAnswer, registry, [echoToolDef]),
      });
      const events = await drain(engine.start({ workflow: TOOL_WORKFLOW }));
      const completed = events.find((e) => e.type === 'node:completed');
      if (completed?.type !== 'node:completed') throw new Error('expected node:completed');
      // Before: a recorded refusal was indistinguishable from a call the node ended without a result for.
      expect(completed.toolActivity).toEqual([{ toolId: 'echo', ok: false, resultRecorded: true }]);
    });

    it('a call whose failure ENDS the node (a tool that throws, which a workflow node does not hand back) is UNPAIRED', async () => {
      const advance = { offset: 0 };
      const registry = realRegistryWith(
        (raw) => raw,
        () => {
          advance.offset += 40;
          return Promise.reject(new Error('boom'));
        },
      );
      const engine = new WorkflowEngine({
        host: clockedHost(advance),
        executor: agentExecutor(callThenAnswer, registry, [echoToolDef]),
      });
      const events = await drain(engine.start({ workflow: TOOL_WORKFLOW }));
      const failed = events.find((e) => e.type === 'node:failed');
      if (failed?.type !== 'node:failed') throw new Error('expected node:failed');
      expect(failed.error.code).toBe('tool_failed');
      // No result was ever emitted for it, so the call is on the trace as started and never answered.
      expect(failed.toolActivity).toEqual([{ toolId: 'echo', ok: false, resultRecorded: false }]);
    });

    it('a FATAL refusal (a registered tool the node was not granted) is UNPAIRED too — the refused row is for the two refusals a workflow node hands back (PR #102 review: P2)', async () => {
      // The reference states this as accepted ("A fatal tool failure is unpaired"): the turn announces the call and
      // then throws, with no `agent:tool_result`, so even a refusal decided before anything ran is on the trace as
      // "no result recorded" — the node's own `error` says why it failed. This pins that the entry is the schema's
      // valid unpaired shape and nothing the schema now refuses.
      let dispatched = 0;
      const other: CoreToolDef = {
        ...echoToolDef,
        id: 'other',
        dispatch: () => {
          dispatched += 1;
          return Promise.resolve('never reached');
        },
      };
      const registry = createToolRegistry({ tools: [echoToolDef, other], host: {} });
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: agentExecutor(
          () =>
            scriptedProvider([
              [
                { type: 'tool_call_start', id: 'c1', name: 'other' },
                { type: 'tool_call_end', id: 'c1' },
                { type: 'stop', stopReason: 'tool_use', usage },
              ],
            ]),
          registry,
          [echoToolDef, other],
        ),
      });
      const events = await drain(engine.start({ workflow: TOOL_WORKFLOW }));
      const failed = events.find((e) => e.type === 'node:failed');
      if (failed?.type !== 'node:failed') throw new Error('expected node:failed');
      expect(failed.error.code).toBe('tool_denied');
      expect(dispatched).toBe(0);
      expect(failed.toolActivity).toEqual([{ toolId: 'other', ok: false, resultRecorded: false }]);
      expect(events.some((e) => e.type === 'agent:tool_result')).toBe(false);
    });
  });

  it('runs two agent nodes concurrently against the shared executor, gap-free, with no cross-node bleed', async () => {
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-concurrent
  max_parallel: 2
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
  nodes:
    - id: n1
      type: agent
      agent_ref: a
      prompt_template: 'go1'
    - id: n2
      type: agent
      agent_ref: a
      prompt_template: 'go2'
  edges: []
`,
    );
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        // One executor instance serves both concurrent nodes; each builds its own chain + CostTracker.
        provider([
          { type: 'text_delta', text: 'done' },
          {
            type: 'stop',
            stopReason: 'stop',
            usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
          },
        ]),
      ),
    });

    const events = await drain(engine.start({ workflow: wf }));
    expect(events.map((e) => e.type).at(-1)).toBe('run:completed');
    assertGapFreeSeq(events); // the bus serializes delivery across the two concurrent nodes
    expect(events.filter((e) => e.type === 'node:completed')).toHaveLength(2);
    // Each node's tokens carry its own nodeId — no cross-node emit/cost bleed on the shared executor.
    const tokenNodes = new Set(
      events
        .filter((e) => e.type === 'agent:token')
        .map((e) => (e.type === 'agent:token' ? e.nodeId : '')),
    );
    expect(tokenNodes).toEqual(new Set(['n1', 'n2']));
  });

  it('retries an agent node via the engine budget resolved from agent.retry (1.S #retryConfig agent fallback, ADR-0040 A.8)', async () => {
    // Call 1 errors retryably (chain exhausts → a retryable NodeFailure); call 2 succeeds. The node has NO
    // node.retry, so #retryConfig falls back to the AGENT's retry — proving the agent arm + A.8 precedence.
    const scripted = scriptedProvider([
      [
        {
          type: 'error',
          error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
        },
      ],
      [
        { type: 'text_delta', text: 'recovered' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
        },
      ],
    ]);
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-agent-retry
  inputs:
    - name: text
      type: string
  agents:
    - id: flaky-sum
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: You summarize.
      retry: { max: 2, backoff: linear, backoff_ms: 10 }
  nodes:
    - id: sum
      type: agent
      agent_ref: flaky-sum
      prompt_template: 'Summarize: {{inputs.text}}'
  edges: []
`,
    );
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({
      host,
      executor: agentExecutor(() => scripted),
    });
    const events: RunEvent[] = [];
    for await (const event of engine.start({ workflow: wf, inputs: { text: 'x' } }).events) {
      events.push(event);
      if (event.type === 'node:retrying') {
        // Wait for the backoff timer to arm (it is armed in #dispatch's continuation, just after this event),
        // then fire it. A bounded guard fails fast instead of hanging if a regression never arms the timer.
        let waited = 0;
        while (host.armedCount() === 0) {
          waited += 1;
          if (waited > 1000) {
            throw new Error('backoff timer was never armed after node:retrying');
          }
          await Promise.resolve();
        }
        host.fireTimers();
      }
    }
    const retrying = events.filter((e) => e.type === 'node:retrying');
    expect(retrying).toHaveLength(1); // one re-dispatch (agent.retry max 2)
    expect(retrying[0]?.type === 'node:retrying' ? retrying[0].error.retryable : false).toBe(true);
    expect(events.map((e) => e.type).at(-1)).toBe('run:completed');
    expect(
      events.some(
        (e) => e.type === 'node:completed' && e.nodeId === 'sum' && e.attemptNumber === 2,
      ),
    ).toBe(true);
    assertGapFreeSeq(events);
  });
});

function agentExecutor(
  resolveProvider: (id: ProviderId) => LlmProvider | undefined,
  registry: ToolRegistry = noToolRegistry,
  tools: CoreToolDef[] = [],
) {
  return createStandardNodeExecutor({
    sandbox,
    agent: {
      resolveProvider,
      registry,
      tools,
      keyFor: () => 'k',
      sleep: () => Promise.resolve(),
      now: () => 1,
    },
  });
}

/** A budget workflow whose model is UNPRICED — a custom id neither the catalog nor a user prices. */
function unpricedBudgetWorkflow(strict: boolean): ReturnType<typeof parseWorkflow> {
  return parseWorkflow(
    `schema_version: '1.0'
workflow:
  id: e2e-budget-unpriced
  inputs:
    - { name: text, type: string }
  budget:
    max_cost_microcents: 1000000
    on_exceed: warn${strict ? '\n    strict_cost_cap: true' : ''}
  agents:
    - id: a
      model: my-self-hosted-model
      provider: openai
      system_prompt: hi
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
  );
}

function budgetWorkflow(onExceed: string, required = false): ReturnType<typeof parseWorkflow> {
  return parseWorkflow(
    `schema_version: '1.0'
workflow:
  id: e2e-budget
  inputs:
    - { name: text, type: string }
  budget:
    max_cost_microcents: 1
    on_exceed: ${onExceed}
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
      ${required ? 'require_answer: true' : ''}
  edges: []
`,
  );
}

/** Two independently-admissible calls whose combined worst-case output cost exceeds the authored cap (G38). */
function parallelBudgetWorkflow(): ReturnType<typeof parseWorkflow> {
  return parseWorkflow(
    `schema_version: '1.0'
workflow:
  id: e2e-budget-parallel-admission
  max_parallel: 2
  budget:
    max_cost_microcents: 750000
    on_exceed: fail
  agents:
    - id: a
      model: claude-haiku-4-5
      provider: anthropic
      system_prompt: hi
      max_tokens: 1000
  nodes:
    - id: n1
      type: agent
      agent_ref: a
      prompt_template: 'one'
    - id: n2
      type: agent
      agent_ref: a
      prompt_template: 'two'
  edges: []
`,
  );
}

function cheapProvider(): LlmProvider {
  return provider([
    { type: 'text_delta', text: 'ok' },
    {
      type: 'stop',
      stopReason: 'stop',
      usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
    },
  ]);
}

describe('AgentRunner resource governance end-to-end (ADR-0028, 1.AC)', () => {
  it('keeps the true in-provider attempt admission while a max_parallel sibling is denied (G38)', async () => {
    // Haiku's 1,000-output-token worst case is 500,000µ¢. Each branch fits a 750,000µ¢ cap in isolation,
    // but two max_parallel:2 TRUE provider attempts must NOT both reach egress: their combined reservation is
    // 1,000,000µ¢. The first stream deliberately remains in-flight while the sibling reaches its own actual
    // attempt boundary; this proves the ledger is not merely a transient loop-top probe. Before G38 this goes red
    // with two provider calls and run:completed at 1,000,200µ¢ (the 1-input-token charge is included).
    let calls = 0;
    let signalFirstStarted: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      signalFirstStarted = () => resolve();
    });
    let releaseFirst: (() => void) | undefined;
    const firstMayFinish = new Promise<void>((resolve) => {
      releaseFirst = () => resolve();
    });
    let signalSecondProviderCall: (() => void) | undefined;
    const secondProviderCall = new Promise<void>((resolve) => {
      signalSecondProviderCall = () => resolve();
    });
    const providerWithCount: LlmProvider = {
      id: 'anthropic',
      supports: CAPS,
      generate: () => {
        throw new Error('unused');
      },
      stream: () => {
        calls += 1;
        if (calls === 1) {
          return (async function* (): AsyncGenerator<StreamChunk> {
            if (signalFirstStarted === undefined)
              throw new Error('first-attempt barrier was not initialized');
            signalFirstStarted();
            await firstMayFinish;
            yield { type: 'text_delta', text: 'ok' };
            yield {
              type: 'stop',
              stopReason: 'stop',
              usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1000 } },
            };
          })();
        }
        signalSecondProviderCall?.();
        return streamOf([
          { type: 'text_delta', text: 'ok' },
          {
            type: 'stop',
            stopReason: 'stop',
            usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1000 } },
          },
        ]);
      },
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => providerWithCount),
    });

    const handle = engine.start({ workflow: parallelBudgetWorkflow() });
    const events: RunEvent[] = [];
    let signalSiblingDenied: (() => void) | undefined;
    const siblingDenied = new Promise<void>((resolve) => {
      signalSiblingDenied = () => resolve();
    });
    const consume = (async (): Promise<void> => {
      for await (const event of handle.events) {
        events.push(event);
        if (event.type === 'node:failed' && event.error.code === 'budget_exceeded') {
          signalSiblingDenied?.();
        }
      }
    })();

    try {
      await firstStarted;
      const release = releaseFirst;
      if (release === undefined) throw new Error('first-attempt barrier was not initialized');
      // Race the sibling's budget failure against an observable second seam invocation WHILE the first provider is
      // still blocked. Before G38, the old released probe reaches `stream()` first; the repaired ledger instead
      // emits the sibling's budget failure before a second provider call exists.
      const boundary = await Promise.race([
        siblingDenied.then(() => 'denied' as const),
        secondProviderCall.then(() => 'second_provider_call' as const),
      ]);
      expect(boundary).toBe('denied');
      expect(calls).toBe(1);
    } finally {
      releaseFirst?.();
    }
    await consume;

    expect(calls).toBe(1);
    expect(events.at(-1)?.type).toBe('run:failed');
    const terminal = events.at(-1);
    expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('budget_exceeded');
    assertGapFreeSeq(events);
  });

  it('warns and continues when on_exceed is warn', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => cheapProvider()),
    });
    const events = await drain(
      engine.start({ workflow: budgetWorkflow('warn'), inputs: { text: 'x' } }),
    );
    expect(events.at(-1)?.type).toBe('run:completed');
    const warning = events.find((e) => e.type === 'budget:warning');
    expect(warning).toBeDefined();
    // `spentMicrocents` remains the honest realized 0, but G47 projects the post-call total for the warning
    // threshold; the 1µ¢ cap is therefore fully exceeded (clamped to the event schema's 100%).
    expect(warning?.type === 'budget:warning' && warning.thresholdPct).toBe(100);
  });

  it('an UNPRICED model reaches the onUnpriced sink THROUGH WorkflowEngine (ADR-0071 §K7)', async () => {
    // THE bug two commits missed: WorkflowEngine took `onUnpriced` in its deps and then never stored or forwarded
    // it, so the notice was DEAD on `relavium run` / `relavium gate` — the batch surfaces, where an unattended run
    // is the highest-risk place for a cap to silently not apply. The sink is injected here exactly as the CLI
    // injects it, and the model is unpriced, so a working forward is the only way this array is non-empty.
    const unpriced: string[] = [];
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        provider(
          [
            { type: 'text_delta', text: 'ok' },
            {
              type: 'stop',
              stopReason: 'stop',
              usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
            },
          ],
          'openai',
        ),
      ),
      onUnpriced: (model) => unpriced.push(model),
    });
    const events = await drain(
      engine.start({ workflow: unpricedBudgetWorkflow(false), inputs: { text: 'x' } }),
    );
    expect(events.at(-1)?.type).toBe('run:completed'); // unpriced degrades to allow — the run still finishes
    expect(unpriced).toEqual(['my-self-hosted-model']); // …but the notice fired, through the engine boundary
  });

  it('the cost:updated for an unrated modality says priced:false, on a model that IS priced', async () => {
    // `CR-55` on the busiest path, and the one the chain's own test could not reach. `FallbackChain` sets
    // `AttemptRecord.priced = false`, but the EVENT is built in `agent-turn`, which re-derived the flag from
    // `record.cost !== undefined`. For an unrated modality `cost` IS defined, so the event published
    // `priced: true` with a figure that omits the media charge — the defect surviving its own fix, one seam up.
    //
    // The usage shape is the real one: a token-based provider reports audio as a raw token COUNT
    // (`openai.ts` maps `completion_tokens_details.audio_tokens` this way), which no per-second rate can price.
    // No `output_modalities` is needed — this is an ordinary chat turn that happens to bill media units, which
    // is exactly how the case arises in production.
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        provider([
          { type: 'text_delta', text: 'ok' },
          {
            type: 'stop',
            stopReason: 'stop',
            usage: {
              kind: 'complete',
              usage: {
                inputTokens: 1_000,
                outputTokens: 10,
                mediaUnits: [{ modality: 'audio', direction: 'output', units: 500, unit: 'count' }],
              },
            },
          },
        ]),
      ),
    });
    const events = await drain(
      engine.start({ workflow: budgetWorkflow('warn'), inputs: { text: 'x' } }),
    );
    const cost = events.find((e) => e.type === 'cost:updated');
    expect(cost?.type === 'cost:updated' && cost.priced).toBe(false);
    // The TOKEN half is still priced and folded — a partial gap, not an abandoned total.
    expect(cost?.type === 'cost:updated' ? cost.costMicrocents : 0).toBeGreaterThan(0);
  });

  it('strict_cost_cap BLOCKS an unpriced model through WorkflowEngine, regardless of on_exceed', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() =>
        provider(
          [
            { type: 'text_delta', text: 'ok' },
            {
              type: 'stop',
              stopReason: 'stop',
              usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
            },
          ],
          'openai',
        ),
      ),
    });
    const events = await drain(
      engine.start({ workflow: unpricedBudgetWorkflow(true), inputs: { text: 'x' } }),
    );
    // on_exceed is `warn`, but strict overrides it: an unpriceable model is a HARD pre-egress fail.
    expect(events.at(-1)?.type).toBe('run:failed');
    const terminal = events.at(-1);
    expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('budget_exceeded');
  });

  it('fails the run when on_exceed is fail', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => cheapProvider()),
    });
    const events = await drain(
      engine.start({ workflow: budgetWorkflow('fail'), inputs: { text: 'x' } }),
    );
    expect(events.at(-1)?.type).toBe('run:failed');
    const terminal = events.at(-1);
    expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('budget_exceeded');
    expect(events.some((e) => e.type === 'node:failed')).toBe(true);
  });

  it.each([false, true])(
    'pauses, and exact allowance approval continues the deferred LLM call with its real output (required %s)',
    async (required) => {
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: agentExecutor(() => cheapProvider()),
      });
      const handle = engine.start({
        workflow: budgetWorkflow('pause_for_approval', required),
        inputs: { text: 'x' },
      });
      const events: RunEvent[] = [];
      for await (const event of handle.events) {
        events.push(event);
        if (event.type === 'budget:paused') {
          const quote = event.allowanceQuote;
          if (quote?.kind !== 'quoted' || quote.quote.amount.kind !== 'representable')
            throw new Error('missing frozen safe allowance');
          await engine.resume(handle.runId, event.gateId, {
            decision: 'approved',
            decidedBy: 'user-1',
            approvedAmountMicrocents: quote.quote.amount.microcents,
          });
        }
      }
      expect(events.at(-1)?.type).toBe('run:completed');
      expect(events.some((e) => e.type === 'budget:paused')).toBe(true);
      // Approval grants a governed dispatch and never completes the node with a decision object.
      // The initial paused attempt and the approved attempt each start; the real model supplies output.
      const nStarted = events.filter((e) => e.type === 'node:started' && e.nodeId === 'n');
      expect(nStarted.length).toBe(2);
      const nDone = events.find((e) => e.type === 'node:completed' && e.nodeId === 'n');
      expect(nDone?.type === 'node:completed' ? nDone.output : undefined).toBe('ok');
    },
  );

  it('fails the run when a paused budget gate is rejected', async () => {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => cheapProvider()),
    });
    const handle = engine.start({
      workflow: budgetWorkflow('pause_for_approval'),
      inputs: { text: 'x' },
    });
    const events: RunEvent[] = [];
    for await (const event of handle.events) {
      events.push(event);
      if (event.type === 'budget:paused') {
        await engine.resume(handle.runId, event.gateId, {
          decision: 'rejected',
          decidedBy: 'user-1',
        });
      }
    }
    expect(events.at(-1)?.type).toBe('run:failed');
    const terminal = events.at(-1);
    expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('budget_exceeded');
  });

  it('an approved node retains its consumed allowance on above-chain retry and fails without re-pausing', async () => {
    // An uncertain overloaded response retains E. The authored node retry does not multiply A,
    // so its next attempt must fail before a second provider call rather than minting credit or re-pausing.
    let providerCalls = 0;
    const base = scriptedProvider([
      [
        {
          type: 'error',
          error: { kind: 'overloaded', retryable: true, provider: 'anthropic', message: 'busy' },
        },
      ],
      [
        { type: 'text_delta', text: 'ok' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
        },
      ],
    ]);
    const scripted: LlmProvider = {
      ...base,
      stream: (request, key) => {
        providerCalls += 1;
        return base.stream(request, key);
      },
    };
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-budget-retry
  inputs:
    - { name: text, type: string }
  budget:
    max_cost_microcents: 1
    on_exceed: pause_for_approval
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      retry: { max: 2, backoff: linear, backoff_ms: 10 }
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({ host, executor: agentExecutor(() => scripted) });
    const handle = engine.start({ workflow: wf, inputs: { text: 'x' } });
    const events: RunEvent[] = [];
    for await (const event of handle.events) {
      events.push(event);
      if (event.type === 'budget:paused') {
        const quote = event.allowanceQuote;
        if (quote?.kind !== 'quoted' || quote.quote.amount.kind !== 'representable')
          throw new Error('missing frozen safe allowance');
        await engine.resume(handle.runId, event.gateId, {
          decision: 'approved',
          decidedBy: 'user-1',
          approvedAmountMicrocents: quote.quote.amount.microcents,
        });
      }
      if (event.type === 'node:retrying') {
        // Arm-then-fire the backoff timer (armed in #dispatch's continuation, just after this event).
        let waited = 0;
        while (host.armedCount() === 0) {
          waited += 1;
          if (waited > 1000) throw new Error('backoff timer was never armed after node:retrying');
          await Promise.resolve();
        }
        host.fireTimers();
      }
    }
    // Exactly ONE budget:paused (the initial over-budget check) — the retry did NOT re-pause.
    expect(events.filter((e) => e.type === 'budget:paused')).toHaveLength(1);
    // Retry sees the same exhausted grant; it never reaches credentials/provider a second time.
    expect(events.filter((e) => e.type === 'node:retrying')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'run:failed', error: { code: 'budget_exceeded' } });
    expect(events.some((e) => e.type === 'node:completed' && e.nodeId === 'n')).toBe(false);
    expect(providerCalls).toBe(1);
    expect(host.armedCount()).toBe(0);
    // Terminal delivery and joined actor retirement are separate; observe exact lease release.
    await expect.poll(() => host.runLeases.read(handle.runId)).toBeUndefined();
    expect(host.livenessCount()).toBe(0);
  });

  it('fails the run when timeout_ms elapses', async () => {
    const base = createInMemoryHost();
    const host = {
      ...base,
      // Fire the run's WORK timeout immediately and deterministically — but never a `deadline` backstop.
      // ADR-0085 §3 arms a grace window off the abort signal, and this double ignores both `ms` and `kind`,
      // so without the guard the window fired synchronously INSIDE `#onRunTimeout`'s abort and abandoned the
      // node before `run:timeout` was written. That is the same blunt-fire problem the `'deadline'` kind
      // exists to solve for the drive-to-quiescence loops; honouring it here is honouring the real
      // semantics, not working around them.
      setTimer: (_ms: number, onFire: () => void, kind: TimerKind = 'work') => {
        if (kind === 'work') onFire();
        return () => {};
      },
    };
    const engine = new WorkflowEngine({
      host,
      executor: agentExecutor(() => cheapProvider()),
    });
    const wf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-timeout
  inputs:
    - { name: text, type: string }
  timeout_ms: 1
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
  edges: []
`,
    );
    const events = await drain(engine.start({ workflow: wf, inputs: { text: 'x' } }));
    expect(events.some((e) => e.type === 'run:timeout')).toBe(true);
    expect(events.at(-1)?.type).toBe('run:failed');
    const terminal = events.at(-1);
    expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('run_timeout');
  });
});

/**
 * [ADR-0082](../../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
 * §4 — rule 7's node-retry half, through the REAL engine.
 *
 * **Why the real engine and not a unit stub.** The defect lived in the seam between three layers that each
 * looked correct alone: the chain refuses to fail over past content, `throwMappedChainError` copies
 * `error.retryable` onto the turn error, and `#shouldRetry` gates on that boolean. `timeout` and `transport`
 * are both in `RETRYABLE_KINDS`, so a content-committed transient failure was re-dispatched — a second
 * answer and a second charge for a call the user had already seen output from. Only a test that spans all
 * three layers can see it.
 */
describe('a content-committed failure is never node-retried (ADR-0082 §4)', () => {
  const RETRY_WORKFLOW = parseWorkflow(
    `schema_version: '1.0'
workflow:
  id: e2e-agent-retry
  inputs:
    - name: text
      type: string
  agents:
    - id: summarizer
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: You summarize.
  nodes:
    - id: sum
      type: agent
      agent_ref: summarizer
      prompt_template: 'Summarize: {{inputs.text}}'
      retry: { max: 3, backoff: linear, backoff_ms: 1 }
  edges: []
`,
  );

  const TIMEOUT: StreamChunk = {
    type: 'error',
    error: {
      kind: 'timeout',
      retryable: true,
      provider: 'anthropic',
      message: 'the provider stopped responding',
    },
  };

  /** Run the retrying workflow against a provider that counts its stream calls. */
  async function runCounting(
    chunks: StreamChunk[],
  ): Promise<{ calls: number; events: RunEvent[] }> {
    let calls = 0;
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({
      host,
      executor: agentExecutor(() => ({
        id: 'anthropic',
        supports: CAPS,
        generate: () => {
          throw new Error('unused');
        },
        stream: () => {
          calls += 1;
          return streamOf(chunks);
        },
      })),
    });
    const handle = engine.start({ workflow: RETRY_WORKFLOW, inputs: { text: 'the report' } });
    const events: RunEvent[] = [];
    for await (const event of handle.events) {
      events.push(event);
      if (event.type === 'node:retrying') {
        // The backoff timer is armed asynchronously AFTER the event, so poll rather than fire blind.
        let waited = 0;
        while (host.armedCount() === 0) {
          waited += 1;
          if (waited > 1000) throw new Error('backoff timer was never armed after node:retrying');
          await Promise.resolve();
        }
        host.fireTimers();
      }
    }
    return { calls, events };
  }

  it('a timeout AFTER content produces exactly one provider call, despite retry.max = 3', async () => {
    const { calls, events } = await runCounting([
      { type: 'text_delta', text: 'the user already saw this' },
      TIMEOUT,
    ]);

    expect(calls).toBe(1);
    expect(events.filter((e) => e.type === 'node:retrying')).toHaveLength(0);
    expect(events.some((e) => e.type === 'run:failed')).toBe(true);
  });

  it('a timeout in a LATER TOOL ROUND is not retried either — commitment is a TURN fact', async () => {
    // The gap a review measured, and the reason the carrier could not stay per-`stream()`-call. A tool-using
    // turn calls `chain.stream()` once PER ROUND, so round 1's failure carries no chain-level commitment
    // however much round 0 already streamed. Before the fix: six provider calls, the same assistant text
    // pushed to the user three times, and `echo` dispatched three times — verbatim the harm ADR-0082 §4
    // exists to remove, with only ADR-0080's effect journal between it and a duplicated side effect.
    const toolWf = parseWorkflow(
      `schema_version: '1.0'
workflow:
  id: e2e-agent-retry-tools
  agents:
    - id: a
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: hi
      tools: [echo]
  nodes:
    - id: n
      type: agent
      agent_ref: a
      prompt_template: 'go'
      retry: { max: 3, backoff: linear, backoff_ms: 1 }
  edges: []
`,
    );
    let calls = 0;
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({
      host,
      executor: agentExecutor(
        () => ({
          id: 'anthropic',
          supports: CAPS,
          generate: () => {
            throw new Error('unused');
          },
          stream: () => {
            calls += 1;
            // Round 0 streams text AND a tool call; round 1 times out having produced nothing itself.
            return streamOf(
              calls % 2 === 1
                ? [
                    { type: 'text_delta', text: 'the user already saw this' },
                    { type: 'tool_call_start', id: 'c1', name: 'echo' },
                    { type: 'tool_call_end', id: 'c1' },
                    {
                      type: 'stop',
                      stopReason: 'tool_use',
                      usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
                    },
                  ]
                : [TIMEOUT],
            );
          },
        }),
        echoRegistry,
        [echoToolDef],
      ),
    });

    const events: RunEvent[] = [];
    const handle = engine.start({ workflow: toolWf });
    for await (const event of handle.events) {
      events.push(event);
      if (event.type === 'node:retrying') {
        let waited = 0;
        while (host.armedCount() === 0) {
          waited += 1;
          if (waited > 1000) throw new Error('backoff timer was never armed after node:retrying');
          await Promise.resolve();
        }
        host.fireTimers();
      }
    }

    expect(calls).toBe(2); // round 0 + the failing round 1 — and then it STOPS
    expect(events.filter((e) => e.type === 'node:retrying')).toHaveLength(0);
    // The user saw the assistant's text exactly once, and the tool ran exactly once.
    expect(events.filter((e) => e.type === 'agent:token')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'agent:tool_call')).toHaveLength(1);
  });

  it('…and a timeout BEFORE content IS retried — the negative control', async () => {
    // Without this the assertion above is satisfied by an implementation that disabled node retry outright,
    // which would break every transient-failure recovery the budget exists for.
    const { calls, events } = await runCounting([TIMEOUT]);

    expect(calls).toBe(3); // the full budget
    expect(events.filter((e) => e.type === 'node:retrying')).toHaveLength(2);
  });
});

describe('AgentRunner — the ADR-0082 deadline ports actually reach the chain (workflow path)', () => {
  for (const variant of [
    { label: 'no budget block (the pass-through branch)', workflow: WORKFLOW },
    { label: 'a budget block (the rebuild branch)', workflow: BUDGETED_WORKFLOW },
  ] as const) {
    it(`arms the attempt deadline from \`AgentRunnerDeps.setTimer\` — ${variant.label}`, async () => {
      // The workflow twin of `agent-session.test.ts`'s forwarding test, and it is a SEPARATE test because the
      // two paths express "both or neither" differently: `agent-session.ts` gates BOTH keys on `setTimer`
      // being present, while `chainCapabilities()` here spreads them INDEPENDENTLY. Same runtime outcome,
      // two code paths — so one test cannot cover both, and neither was covered at all.
      //
      // Drop `setTimer` from `chainCapabilities()` and this hangs: every workflow agent node reverts to an
      // unbounded provider wait, with the CLI host's source-grep guard still green.
      const armed: number[] = [];
      const hung: LlmProvider = {
        id: 'anthropic',
        supports: CAPS,
        // THROWS rather than hangs — this node streams, and the file's other doubles all throw here. A
        // hanging `generate` would read as coverage of a path this test never takes.
        generate: () => {
          throw new Error('unused — this node streams');
        },
        stream: () => ({
          [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => undefined) }),
        }),
      };

      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: createStandardNodeExecutor({
          sandbox,
          agent: {
            resolveProvider: () => hung,
            registry: noToolRegistry,
            tools: [],
            keyFor: () => 'k',
            sleep: () => Promise.resolve(),
            now: () => 1,
            newAbortController: createAbortController,
            attemptTimeoutMs: 45_000,
            // Trips each attempt's deadline on the next microtask — a chain attempt opens its own scope, so
            // firing only the first would leave a retry waiting on a timer nothing fires.
            setTimer: (ms: number, onFire: () => void) => {
              armed.push(ms);
              queueMicrotask(onFire);
              return () => undefined;
            },
          },
        }),
      });

      const handle = engine.start({ workflow: variant.workflow, inputs: { text: 'the report' } });
      // Drain bounded microtasks BEFORE draining the run, so a missing timer port reddens on an assertion in
      // ~0 ms instead of hanging out the 5 s vitest budget. The two failures then read differently: "the port
      // was not forwarded" (`armed` empty) versus "the run deadlocked for an unrelated reason" (`armed`
      // populated, the drain never ends) — a bare timeout cannot tell those apart.
      for (let i = 0; i < 500 && armed.length === 0; i += 1) await Promise.resolve();

      // **A NON-DEFAULT value, and that is the whole point.** Asserting 120_000 here would be hollow:
      // `DEFAULT_ATTEMPT_TIMEOUT_MS` is exactly what `FallbackChain` falls back to when `attemptTimeoutMs`
      // is ABSENT (`fallback-chain.ts`), so the assertion would pass whether or not the third port is
      // forwarded. Measured: with both `attemptTimeoutMs` forwarding lines deleted, the whole core suite —
      // this test included — stayed green. Asserting a value only the port can deliver break-verifies it.
      expect(armed.length).toBeGreaterThan(0); // the timer port arrived — the assertion no guard made
      expect(armed.every((ms) => ms === 45_000)).toBe(true); // …and so did the timeout port, intact

      const events = await drain(handle);
      const terminal = events.at(-1);
      expect(terminal?.type).toBe('run:failed');
      // …classified, not merely failed. ADR-0082 §5 maps a deadline abort to `timeout`, which
      // `codeForLlmError` maps to the retryable `provider_unavailable`. Asserting only `run:failed` would stay
      // green if a regression reclassified the deadline as a non-retryable `internal` — the exact property
      // CR-21's acceptance names. The session twin asserts the code; this one did not.
      expect(terminal?.type === 'run:failed' && terminal.error.code).toBe('provider_unavailable');
      assertGapFreeSeq(events);
    });
  }
});

describe('MVP-12 3I.1 fixed-workflow review controls', () => {
  const usage = { kind: 'complete', usage: { inputTokens: 30, outputTokens: 12 } } as const;
  const stop: StreamChunk = { type: 'stop', stopReason: 'stop', usage };
  const lengthStop: StreamChunk = { type: 'stop', stopReason: 'length', usage };

  // Preserve ordinary, unstructured workflows when a required review contract is added.
  it.each([
    { name: 'empty stop', chunks: [stop], output: '' },
    { name: 'whitespace', chunks: [{ type: 'text_delta', text: ' \t' }, stop], output: ' \t' },
    {
      name: 'reasoning only at length',
      chunks: [
        { type: 'reasoning_start', id: 'r' },
        { type: 'reasoning_delta', id: 'r', text: 'PRIVATE reasoning' },
        { type: 'reasoning_end', id: 'r' },
        lengthStop,
      ],
      output: '',
    },
    {
      name: 'partial at length',
      chunks: [{ type: 'text_delta', text: 'Partial' }, lengthStop],
      output: 'Partial',
    },
    {
      name: 'visible stop',
      chunks: [{ type: 'text_delta', text: 'Report' }, stop],
      output: 'Report',
    },
  ] satisfies { name: string; chunks: StreamChunk[]; output: string }[])(
    'returns the visible text for $name',
    async ({ chunks, output }) => {
      let calls = 0;
      const engine = new WorkflowEngine({
        host: createInMemoryHost(),
        executor: agentExecutor(() => ({
          ...provider([]),
          stream: () => {
            calls += 1;
            return streamOf(chunks);
          },
        })),
      });
      const events = await drain(engine.start({ workflow: WORKFLOW, inputs: { text: 'review' } }));
      expect(calls).toBe(1);
      expect(events.filter((e) => e.type === 'cost:updated')).toMatchObject([
        { nodeId: 'sum', ...usage.usage },
      ]);
      expect(events.find((e) => e.type === 'node:completed')).toMatchObject({
        nodeId: 'sum',
        output,
      });
      expect(events.at(-1)).toMatchObject({
        type: 'run:completed',
        totalTokensUsed: { input: 30, output: 12 },
      });
    },
  );

  const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: review
  max_parallel: 4
  agents:
    - id: reviewer
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: Review
      tools: [read_file]
  nodes:
    - { id: start, type: input }
    - { id: fan, type: parallel, parallel_of: [a, b, c, d] }
    - { id: a, type: agent, agent_ref: reviewer, prompt_template: a }
    - { id: b, type: agent, agent_ref: reviewer, prompt_template: b }
    - { id: c, type: agent, agent_ref: reviewer, prompt_template: c }
    - { id: d, type: agent, agent_ref: reviewer, prompt_template: d }
    - { id: join, type: merge, merge_strategy: concat }
    - { id: out, type: output }
  edges:
    - { from: start, to: fan }
    - { from: a, to: join }
    - { from: b, to: join }
    - { from: c, to: join }
    - { from: d, to: join }
    - { from: join, to: out }
`);

  function gate() {
    let open: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { ready, open };
  }

  function batch(size: number, round: number): StreamChunk[] {
    const chunks: StreamChunk[] = [];
    for (let i = 0; i < size; i++) {
      const id = `r${round}-${i}`;
      chunks.push(
        { type: 'tool_call_start', id, name: 'read_file' },
        { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path: id }) },
        { type: 'tool_call_end', id },
      );
    }
    return [...chunks, { type: 'stop', stopReason: 'tool_use', usage }];
  }

  async function runReview(batches: readonly number[], first: 'a' | 'siblings') {
    const tools = BUILTIN_TOOLS.filter((tool) => tool.id === 'read_file');
    const reads: string[] = [];
    const registry = createToolRegistry({
      tools,
      host: {
        fs: {
          readFile: (path) => {
            reads.push(path);
            return Promise.resolve({
              content: 'x',
              mimeType: 'text/plain',
              sizeBytes: 1,
              lastModified: 't',
            });
          },
          writeFile: () => Promise.reject(new Error('unexpected write')),
          listDirectory: () => Promise.reject(new Error('unexpected listing')),
        },
      },
    });
    const calls: string[] = [];
    // Hold all four sends until all streams have entered. Release the slower
    // group on a real node terminal so both orders work without a timer.
    const entered = gate();
    const settled = gate();
    let round = 0;
    const script: LlmProvider = {
      ...provider([]),
      async *stream(req): AsyncGenerator<StreamChunk> {
        const prompt = req.messages.find((m) => m.role === 'user')?.content[0];
        if (prompt?.type !== 'text') throw new Error('missing prompt');
        const branch = prompt.text;
        calls.push(branch);
        if (calls.length === 4) entered.open();
        await entered.ready;
        if ((branch === 'a') !== (first === 'a')) await settled.ready;
        if (req.signal?.aborted) return;
        if (branch === 'a') {
          const size = batches[round];
          if (size !== undefined) {
            yield* batch(size, round++);
            return;
          }
        }
        yield { type: 'text_delta', text: `report ${branch}` };
        yield stop;
      },
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => script, registry, tools),
    });
    const events: RunEvent[] = [];
    let siblings = 0;
    for await (const event of engine.start({ workflow }).events) {
      events.push(event);
      if (event.type !== 'node:completed' && event.type !== 'node:failed') continue;
      if (['b', 'c', 'd'].includes(event.nodeId)) siblings++;
      if (first === 'a' ? event.nodeId === 'a' : siblings === 3) settled.open();
    }
    return { calls, reads, events };
  }

  it.each([
    { batches: [3], first: 'a' },
    { batches: [3], first: 'siblings' },
    { batches: [16], first: 'a' },
    { batches: [12, 12], first: 'a' },
    { batches: [17], first: 'a' },
    { batches: [24], first: 'a' },
    { batches: [24], first: 'siblings' },
  ] as const)('runs $batches with $first settling first', async ({ batches, first }) => {
    const { calls, reads, events } = await runReview(batches, first);
    assertGapFreeSeq(events);
    const rejected = batches[0] > 16;
    const cancelled = rejected && first === 'a';
    const requests = rejected ? 4 : 4 + batches.length;
    const receipts = events.filter((e) => e.type === 'cost:updated');
    expect(calls.slice(0, 4).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(calls.slice(4)).toEqual(Array.from({ length: requests - 4 }, () => 'a'));
    expect(receipts.map((e) => e.nodeId).sort()).toEqual(cancelled ? ['a'] : [...calls].sort());
    for (const receipt of receipts) {
      expect(receipt).toMatchObject(usage.usage);
      expect(receipt.costMicrocents).toBeGreaterThan(0);
    }
    const terminal = events.at(-1);
    expect(terminal).toMatchObject({
      cumulativeCostMicrocents: receipts.reduce((cost, e) => cost + e.costMicrocents, 0),
      usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: cancelled ? 3 : 0 },
    });
    if (!rejected) {
      expect(reads).toEqual(
        batches.flatMap((size, round) => Array.from({ length: size }, (_, i) => `r${round}-${i}`)),
      );
      expect(terminal).toMatchObject({
        type: 'run:completed',
        outputs: { out: ['report a', 'report b', 'report c', 'report d'] },
        totalTokensUsed: { input: 30 * requests, output: 12 * requests },
      });
      return;
    }
    expect(reads).toEqual([]);
    expect(events.some((e) => e.type === 'agent:tool_call' || e.type === 'node:retrying')).toBe(
      false,
    );
    expect(
      events.some((e) => e.type === 'node:started' && ['join', 'out'].includes(e.nodeId)),
    ).toBe(false);
    expect(terminal).toMatchObject({
      type: 'run:failed',
      error: { code: 'turn_limit', nodeId: 'a', retryable: false },
    });
    const failures = events.filter((e) => e.type === 'node:failed');
    expect(failures).toHaveLength(cancelled ? 4 : 1);
    expect(failures.find((e) => e.nodeId === 'a')).toMatchObject({ error: { code: 'turn_limit' } });
    expect(
      failures
        .filter((e) => e.nodeId !== 'a')
        .map((e) => [e.nodeId, e.error.code])
        .sort(),
    ).toEqual(
      cancelled
        ? [
            ['b', 'cancelled'],
            ['c', 'cancelled'],
            ['d', 'cancelled'],
          ]
        : [],
    );
    expect(terminal?.type === 'run:failed' && terminal.partialOutputs).toEqual({
      start: {},
      fan: null,
      ...(cancelled ? {} : { b: 'report b', c: 'report c', d: 'report d' }),
    });
    // A completed sibling keeps a live edge to the join. On this graph only
    // the all-failed order propagates upstream_unreachable. Neither order starts it.
    if (cancelled) {
      expect(
        events
          .filter((e) => e.type === 'node:skipped')
          .map((e) => e.nodeId)
          .sort(),
      ).toEqual(['join', 'out']);
    }
  });
});

describe('required read before a workflow handoff (ADR-0309)', () => {
  const usage = { kind: 'complete', usage: { inputTokens: 12, outputTokens: 5 } } as const;
  const answer = (text: string): StreamChunk[] => [
    { type: 'text_delta', text },
    { type: 'stop', stopReason: 'stop', usage },
  ];
  it.each([
    'file',
    'unicode',
    'short',
    'unclosed',
    'directory',
    'omitted',
    'different',
    'twice',
    'later',
    'filtered',
    'recursive',
    'incomplete',
    'truncated',
    'failed',
    'old',
    'old-directory',
    'wrong-answer',
    'oversized',
  ])('checks the producing attempt and independent answer (%s)', async (trial) => {
    const file = ['file', 'unicode', 'short', 'old', 'oversized', 'wrong-answer'].includes(trial);
    const tool = file ? 'read_file' : 'list_directory';
    const path = file ? 'manifest.txt' : '.';
    const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: inspection
  inputs:
    - { name: snapshot, type: string, required: true }
  agents:
    - { id: reader, provider: anthropic, model: claude-opus-4-8, system_prompt: Inspect., tools: [${tool}] }
  nodes:
    - id: read
      type: agent
      agent_ref: reader
      prompt_template: Inspect.
      require_answer: true
      require_read: { tool: ${tool}, path: '${path}', snapshot_input: snapshot }
      output_schema: { type: object, required: [selected], properties: { selected: { enum: [A] } } }
    - { id: combine, type: agent, agent_ref: reader, tools: [], prompt_template: 'Check {{run.outputs["read"].selected}}' }
    - { id: end, type: output }
  edges:
    - { from: read, to: combine }
    - { from: combine, to: end }
`);
    let reads = 0;
    const tools = BUILTIN_TOOLS.filter((t) => t.id === tool);
    const registry = createToolRegistry({
      tools,
      host: {
        fs: {
          writeFile: () => Promise.reject(new Error('unexpected write')),
          readFile: () => {
            reads++;
            const content =
              trial === 'oversized' ? 'x'.repeat(500000) : trial === 'unicode' ? 'İş' : 'A';
            return Promise.resolve({
              content,
              sizeBytes: trial === 'short' ? 1000 : trial === 'unicode' ? 4 : content.length,
              lastModified: 't',
              mimeType: 'text/plain',
            });
          },
          listDirectory: () => {
            reads++;
            if (trial === 'failed') return Promise.reject(new Error('failed'));
            return Promise.resolve({
              entries: [{ type: 'file', name: 'A', lastModified: 't', sizeBytes: 0 }],
              incomplete: trial === 'incomplete',
              truncated: trial === 'truncated',
            });
          },
        },
      },
    });
    const call = (id: string): StreamChunk[] => [
      { type: 'tool_call_start', id, name: tool },
      {
        type: 'tool_call_delta',
        id,
        argsJsonDelta: JSON.stringify({
          path: trial === 'different' ? 'elsewhere' : path,
          ...(trial === 'filtered' ? { glob: '*' } : {}),
          ...(trial === 'recursive' ? { recursive: true } : {}),
        }),
      },
      ...(trial === 'unclosed' ? [] : [{ type: 'tool_call_end' as const, id }]),
    ];
    const stop = { type: 'stop', stopReason: 'tool_use', usage } as const;
    const scripts: StreamChunk[][] = [];
    if (trial !== 'omitted')
      scripts.push([...call('one'), ...(trial === 'twice' ? call('two') : []), stop]);
    if (trial === 'later') scripts.push([...call('later'), stop]);
    scripts.push(
      answer(trial === 'wrong-answer' ? '{"selected":"B"}' : '{"selected":"A"}'),
      answer('Checked'),
    );
    const scripted = scriptedProvider(scripts);
    const followUps: unknown[] = [];
    const source: LlmProvider = {
      ...scripted,
      stream(request, key) {
        const last = request.messages.at(-1);
        if (last?.role === 'tool') followUps.push(last.content);
        return scripted.stream(request, key);
      },
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: agentExecutor(() => source, registry, tools),
    });
    const snapshot = file
      ? trial === 'old'
        ? 'B'
        : trial === 'unicode'
          ? 'İş'
          : 'A'
      : trial === 'old-directory'
        ? '[]'
        : '[["A","file"]]';
    const events = await drain(engine.start({ workflow, inputs: { snapshot } }));
    if (
      [
        'short',
        'old',
        'old-directory',
        'omitted',
        'filtered',
        'later',
        'oversized',
        'incomplete',
      ].includes(trial)
    ) {
      const readGap = trial.startsWith('old')
        ? 'snapshot'
        : trial === 'omitted'
          ? 'missing'
          : trial === 'filtered' || trial === 'later'
            ? 'request'
            : 'result';
      expect(events.find((e) => e.type === 'node:failed')).toMatchObject({ evidence: { readGap } });
    }
    if (trial === 'directory')
      expect(followUps).toMatchObject([
        [
          {
            type: 'tool_result',
            result: {
              entries: [{ name: 'A', type: 'file' }],
              visibleCounts: { entries: 1, files: 1, directories: 0, symlinks: 0 },
            },
          },
        ],
      ]);
    if (trial === 'old-directory') expect(followUps).toEqual([]);
    const ok = trial === 'unicode' || trial === 'file' || trial === 'directory';
    expect(
      events.at(-1)?.type,
      JSON.stringify(events.filter((e) => e.type === 'node:failed')),
    ).toBe(ok ? 'run:completed' : 'run:failed');
    expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'combine')).toBe(ok);
    expect(reads).toBe(
      ['unclosed', 'omitted', 'different', 'twice', 'filtered', 'recursive'].includes(trial)
        ? 0
        : 1,
    );
    if (ok)
      expect(events.find((e) => e.type === 'node:completed' && e.nodeId === 'read')).toMatchObject({
        evidence: { verifiedRead: tool },
      });
  });
});
