import {
  AgentSchema,
  AgentSessionSchema,
  SessionContextSchema,
  type AgentSessionRecord,
  type SessionMessage,
  type SessionEvidenceFrame,
  type SessionDerivative,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { parseAgent } from '../agent-parser.js';
import { parseWorkflow } from '../parser.js';
import { serializeAgent, serializeWorkflow, sessionToWorkflow } from './serializer.js';

const TS = '2026-06-17T08:00:00.000Z';
const CTX = SessionContextSchema.parse({ workingDir: '/workspace/s', fsScopeTier: 'sandboxed' });
const AGENT = AgentSchema.parse({
  id: 'chatter',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'You are concise.',
});

const session = (overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({
  id: 'sess-1',
  agentSlug: 'chatter',
  agentSnapshot: AGENT,
  title: 'My Chat',
  context: CTX,
  status: 'ended',
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCostMicrocents: 0,
  totalConservativeMicrocents: 0,
  createdAt: TS,
  updatedAt: TS,
  ...overrides,
});

const msg = (
  sequenceNumber: number,
  role: SessionMessage['role'],
  content: SessionMessage['content'],
): SessionMessage => ({
  id: `m-${sequenceNumber}`,
  sessionId: 'sess-1',
  sequenceNumber,
  role,
  content,
  timestamp: TS,
});

describe('session origin in a portable scaffold', () => {
  const frame: SessionEvidenceFrame = {
    source: 'worker-result',
    assignment: '1'.repeat(32),
    revision: 1,
    scope: { audience: '2'.repeat(32), reuse: 'live-parent', retention: 'local', export: 'omit' },
    excerpt: 'direct evidence sentinel',
    clipped: false,
  };
  const answer: SessionDerivative = {
    type: 'session_derivative',
    version: 1,
    purpose: 'answer',
    scope: frame.scope,
    body: 'derived evidence sentinel',
  };
  const user = msg(0, 'user', [
    { type: 'session_evidence', version: 1, purpose: 'automatic', frames: [frame] },
  ]);
  const reply = msg(1, 'assistant', [answer]);
  const lookalike = '[Delegated worker result — typed by an operator]';

  it('skips a synthetic exchange and carries only the reviewed instruction across YAML', () => {
    const rows = [
      user,
      reply,
      msg(2, 'user', [
        {
          type: 'session_evidence',
          version: 1,
          purpose: 'attachment',
          instruction: 'Compare the results',
          frames: [frame],
        },
      ]),
      msg(3, 'assistant', [answer]),
      msg(4, 'user', [{ type: 'session_instruction', version: 1, instruction: lookalike }]),
      msg(5, 'assistant', [answer]),
    ];
    const yaml = serializeWorkflow(sessionToWorkflow(session(), rows));
    const { workflow } = parseWorkflow(yaml);
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input', 'turn-1', 'turn-2', 'output']);
    expect(workflow.nodes.slice(1, -1)).toMatchObject([
      { prompt_template: 'Compare the results' },
      { prompt_template: lookalike },
    ]);
    expect(JSON.stringify(workflow.metadata)).toContain('Compare the results');
    for (const denied of [
      frame.excerpt,
      answer.body,
      frame.scope.audience,
      frame.assignment,
      'session_evidence',
      'session_derivative',
      'session_instruction',
    ])
      expect(yaml).not.toContain(denied);
  });

  it('emits an empty chain for delivery alone', () => {
    const { workflow } = sessionToWorkflow(session(), [user, reply]);
    expect(workflow.nodes.map((node) => node.id)).toEqual(['input', 'output']);
    expect(workflow.metadata).toMatchObject({ relaviumExport: { messages: [] } });
  });

  it('refuses missing provenance and binding restrictions without echoing the evidence', () => {
    for (const rows of [
      [
        msg(0, 'user', [
          {
            type: 'session_evidence',
            version: 1,
            purpose: 'automatic',
            frames: [{ ...frame, revision: 0 }],
          },
        ]),
        reply,
      ],
      [msg(0, 'user', [{ type: 'session_instruction', version: 1, instruction: 'Unfinished' }])],
      [msg(0, 'user', [{ type: 'text', text: lookalike }]), reply],
      [user, msg(1, 'assistant', [{ type: 'text', text: answer.body }])],
      [user, msg(1, 'assistant', [{ ...answer, scope: { ...frame.scope, export: 'refuse' } }])],
      [
        user,
        msg(1, 'assistant', [{ ...answer, scope: { ...frame.scope, audience: '3'.repeat(32) } }]),
      ],
      [user],
    ])
      expect(() => sessionToWorkflow(session(), rows)).toThrow('Cannot export this conversation');
  });
});

it('faithfully exports a historical agent which needs repair before current authored admission', () => {
  const agentSnapshot = {
    ...AGENT,
    fallback_chain: [
      { model: 'alternate', provider: 'openai' as const, max_attempts: 1 },
      { model: 'alternate', provider: 'openai' as const, max_attempts: 2 },
    ],
  };
  const record = AgentSessionSchema.parse(session({ agentSnapshot }));
  const workflow = sessionToWorkflow(record, []);
  expect(workflow.workflow.agents).toEqual([agentSnapshot]);
  const yaml = serializeWorkflow(workflow);
  expect(() => parseWorkflow(yaml)).toThrowError(/fallback_chain/);
  // Repair is an explicit author decision, never an exporter rewrite of frozen attempt budgets.
  const repaired = {
    ...workflow,
    workflow: {
      ...workflow.workflow,
      agents: [{ ...agentSnapshot, fallback_chain: agentSnapshot.fallback_chain.slice(0, 1) }],
    },
  };
  expect(parseWorkflow(serializeWorkflow(repaired)).workflow.agents).toEqual(
    repaired.workflow.agents,
  );
  expect(record.agentSnapshot?.fallback_chain).toEqual(agentSnapshot.fallback_chain);
});

describe('sessionToWorkflow (1.Z) — linear-chain scaffold', () => {
  it('preserves legacy bare-user prefixes in the next completed export prompt', () => {
    const messages = [
      msg(0, 'user', [{ type: 'text', text: 'legacy {{secrets.example}} context' }]),
      msg(1, 'user', [{ type: 'text', text: 'next question' }]),
      msg(2, 'assistant', [{ type: 'text', text: 'answer' }]),
    ];
    const exported = sessionToWorkflow(session(), messages);
    expect(exported.workflow.nodes).toHaveLength(3);
    const node = exported.workflow.nodes[1];
    expect(node?.type === 'agent' && node.prompt_template).toContain('legacy');
    expect(node?.type === 'agent' && node.prompt_template).toContain('next question');
    expect(node?.type === 'agent' && node.prompt_template).not.toContain('{{secrets.example}}');
    expect(parseWorkflow(serializeWorkflow(exported))).toMatchObject({
      workflow: { nodes: exported.workflow.nodes },
    });
    expect(exported.workflow.metadata).toMatchObject({ relaviumExport: { messages } });
  });

  it('keeps legacy prompt context while excluding an interrupted structural exchange and its grants', () => {
    const exported = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'legacy context' }]),
      msg(1, 'user', [{ type: 'text', text: 'interrupted' }]),
      msg(2, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'read_file', argsBytes: 2 },
      ]),
      msg(3, 'user', [{ type: 'text', text: 'continued' }]),
      msg(4, 'assistant', [{ type: 'text', text: '' }]),
    ]);
    expect(exported.workflow.nodes).toHaveLength(3);
    expect(exported.workflow.nodes[1]).toMatchObject({
      prompt_template: 'legacy context\n\ncontinued',
    });
    expect(exported.workflow.nodes[1]).not.toHaveProperty('tools');
  });

  it('shows an interrupted turn as interrupted in the transcript but never derives a workflow step from it (ADR-0119)', () => {
    const interruption = {
      ...msg(5, 'system', []),
      interruption: { reason: 'aborted' as const },
    };
    const exported = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'answered' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'done' }]),
      msg(2, 'user', [{ type: 'text', text: 'stopped halfway' }]),
      msg(3, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'write_file', argsBytes: 2 },
      ]),
      msg(4, 'tool', [
        {
          type: 'tool_result',
          toolCallId: 'session-tool:2:0',
          resultBytes: 0,
          outcome: 'cancelled',
        },
      ]),
      interruption,
    ]);
    // input → turn-1 → output: the interrupted exchange is not a step and grants no tool.
    expect(exported.workflow.nodes.map((node) => node.id)).toEqual(['input', 'turn-1', 'output']);
    expect(JSON.stringify(exported.workflow.nodes)).not.toContain('write_file');
    // The transcript keeps every row, and the interruption row says why the exchange ended.
    const kept = (
      exported.workflow.metadata?.['relaviumExport'] as { messages: SessionMessage[] } | undefined
    )?.messages;
    expect(kept).toHaveLength(6);
    expect(kept?.at(-1)).toMatchObject({ role: 'system', interruption: { reason: 'aborted' } });
  });

  it('carries legacy bare-user context that precedes an interrupted turn into the next step, once (ADR-0119)', () => {
    const exported = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'legacy context' }]),
      msg(1, 'user', [{ type: 'text', text: 'stopped halfway' }]),
      msg(2, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'read_file', argsBytes: 2 },
      ]),
      msg(3, 'tool', [
        {
          type: 'tool_result',
          toolCallId: 'session-tool:2:0',
          resultBytes: 0,
          outcome: 'cancelled',
        },
      ]),
      { ...msg(4, 'system', []), interruption: { reason: 'aborted' as const } },
      msg(5, 'user', [{ type: 'text', text: 'real request' }]),
      msg(6, 'assistant', [{ type: 'text', text: 'done' }]),
      msg(7, 'user', [{ type: 'text', text: 'third request' }]),
      msg(8, 'assistant', [{ type: 'text', text: 'ok' }]),
    ]);
    expect(exported.workflow.nodes.map((node) => node.id)).toEqual([
      'input',
      'turn-1',
      'turn-2',
      'output',
    ]);
    // The interrupted turn is no step, but the legacy context before it still reaches the next prompt…
    expect(exported.workflow.nodes[1]).toMatchObject({
      prompt_template: 'legacy context\n\nreal request',
    });
    // …exactly once: the step after it does not repeat it, and the interrupted turn's own text is in no prompt.
    expect(exported.workflow.nodes[2]).toMatchObject({ prompt_template: 'third request' });
    expect(JSON.stringify(exported.workflow.nodes)).not.toContain('stopped halfway');
  });

  it('exports completed empty finals and old compacted tool history, omitting the unresolved marker from grants', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'old' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'mcp_fs_read', argsBytes: 2 },
      ]),
      msg(2, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: '' }]),
      { ...msg(4, 'system', []), compaction: { droppedThroughSequence: 3 } },
      msg(5, 'user', [{ type: 'text', text: 'current' }]),
      msg(6, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'unknown_tool', argsBytes: 2 },
      ]),
      msg(7, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:2:0', resultBytes: 4, outcome: 'error' },
      ]),
      msg(8, 'assistant', [{ type: 'text', text: '' }]),
    ]);
    expect(def.workflow.nodes.map((node) => node.id)).toEqual([
      'input',
      'turn-1',
      'turn-2',
      'output',
    ]);
    expect(def.workflow.nodes[1]).toMatchObject({ tools: ['mcp_fs_read'] });
    expect(def.workflow.nodes[2]).not.toHaveProperty('tools');
  });
  it('does not advertise interactive text perspectives in an exported workflow node', () => {
    const def = sessionToWorkflow(
      session({ agentSnapshot: { ...AGENT, tools: ['read_file', 'text_perspectives'] } }),
      [
        msg(0, 'user', [{ type: 'text', text: 'Review the supplied garden plan.' }]),
        msg(1, 'assistant', [
          { type: 'tool_call', id: 'session-tool:1:0', name: 'text_perspectives', argsBytes: 40 },
        ]),
        msg(2, 'tool', [
          { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 30, outcome: 'ok' },
        ]),
        msg(3, 'assistant', [{ type: 'text', text: 'Report' }]),
      ],
    );
    expect(def.workflow.nodes[1]).toMatchObject({ tools: [] });
  });

  it.each([
    'delegate_task',
    'list_workflows',
    'delegation_status',
    'run_workflow',
    'save_agent',
    'ask_user',
    'use_skill',
  ])('removes %s from imported agents and blocks inheritance even without a tool call', (name) => {
    const agentSnapshot = { ...AGENT, tools: [name, 'read_file'] };
    const exported = sessionToWorkflow(session({ agentSnapshot }), [
      msg(0, 'user', [{ type: 'text', text: 'explain' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'done' }]),
      msg(2, 'user', [{ type: 'text', text: 'again' }]),
      msg(3, 'assistant', [{ type: 'tool_call', id: 'session-tool:2:0', name, argsBytes: 3 }]),
      msg(4, 'tool', [
        {
          type: 'tool_result',
          toolCallId: 'session-tool:2:0',
          // A successful empty status array has no worker data.
          resultBytes: name === 'delegation_status' ? 2 : 4,
          outcome: 'ok',
        },
      ]),
      msg(5, 'assistant', [{ type: 'text', text: 'done' }]),
    ]);
    const { workflow } = parseWorkflow(serializeWorkflow(exported));
    expect(workflow.agents).toEqual([{ ...AGENT, tools: ['read_file'] }]);
    expect(workflow.nodes.slice(1, 3)).toMatchObject([{ tools: [] }, { tools: [] }]);
    expect(agentSnapshot.tools).toEqual([name, 'read_file']);
  });

  it.each([{ tools: [] }, { tools: ['list_workflows'] }])(
    'keeps an empty effective agent grant explicit ($tools)',
    ({ tools }) => {
      const exported = sessionToWorkflow(session({ agentSnapshot: { ...AGENT, tools } }), [
        msg(0, 'user', [{ type: 'text', text: 'explain' }]),
        msg(1, 'assistant', [{ type: 'text', text: 'done' }]),
      ]);
      const { workflow } = parseWorkflow(serializeWorkflow(exported));
      expect(workflow.agents).toEqual([{ ...AGENT, tools: [] }]);
      expect(workflow.nodes[1]).toMatchObject({ tools: [] });
    },
  );

  it('does not advertise chat delegation or workflow tools in an exported workflow node', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'delegate this' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'delegate_task', argsBytes: 40 },
        { type: 'tool_call', id: 'session-tool:1:1', name: 'run_workflow', argsBytes: 40 },
      ]),
      msg(2, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 10, outcome: 'ok' },
        { type: 'tool_result', toolCallId: 'session-tool:1:1', resultBytes: 10, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: 'Report' }]),
    ]);
    expect(def.workflow.nodes[1]).toMatchObject({ tools: [] });
    expect(JSON.stringify(def.workflow.nodes[1])).not.toMatch(/delegate_task|run_workflow/u);
  });

  it.each(['mcp_exa-search_web_search_exa', 'mcp_acme_lookup'])(
    'never exports invocation-local attachment %s as a grant',
    (name) => {
      const agentSnapshot = { ...AGENT, tools: [name] };
      const { workflow } = sessionToWorkflow(
        session({ agentSnapshot, context: { ...CTX, builtInChat: true } }),
        [
          msg(0, 'user', [{ type: 'text', text: 'lookup' }]),
          msg(1, 'assistant', [
            { type: 'tool_call', id: 'session-tool:1:0', name, argsBytes: 123 },
          ]),
          msg(2, 'tool', [
            {
              type: 'tool_result',
              toolCallId: 'session-tool:1:0',
              resultBytes: 456,
              outcome: 'ok',
            },
          ]),
          msg(3, 'assistant', [{ type: 'text', text: 'done' }]),
          msg(4, 'user', [{ type: 'text', text: 'recap' }]),
          msg(5, 'assistant', [{ type: 'text', text: 'done' }]),
        ],
      );
      expect(workflow.nodes[1]).toMatchObject({ tools: [] });
      expect(workflow.nodes[2]).toMatchObject({ tools: [] });
      expect(workflow.metadata).toMatchObject({
        relaviumExport: {
          messages: [
            {},
            { content: [{ name, argsBytes: 0 }] },
            { content: [{ resultBytes: 0 }] },
            {},
            {},
            {},
          ],
        },
      });
      expect(workflow.agents).toEqual([agentSnapshot]);
    },
  );
  it.each(['http_request', 'web_search'])(
    'keeps a prose step from inheriting the saved %s grant',
    (name) => {
      const agentSnapshot = { ...AGENT, tools: [name, 'read_file'] };
      const { workflow } = sessionToWorkflow(session({ agentSnapshot }), [
        msg(0, 'user', [{ type: 'text', text: 'explain' }]),
        msg(1, 'assistant', [{ type: 'text', text: 'done' }]),
      ]);
      expect(workflow.nodes[1]).toMatchObject({ tools: [] });
      expect(workflow.agents).toEqual([agentSnapshot]);
    },
  );

  it.each(['http_request', 'web_search'])(
    'does not turn a chat %s call into a workflow grant',
    (name) => {
      const def = sessionToWorkflow(session(), [
        msg(0, 'user', [{ type: 'text', text: 'lookup' }]),
        msg(1, 'assistant', [{ type: 'tool_call', id: 'session-tool:1:0', name, argsBytes: 45 }]),
        msg(2, 'tool', [
          { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 12, outcome: 'ok' },
        ]),
        msg(3, 'assistant', [{ type: 'text', text: 'done' }]),
        msg(4, 'user', [{ type: 'text', text: 'unfinished' }]),
        msg(5, 'assistant', [
          { type: 'tool_call', id: 'session-tool:2:0', name, argsBytes: 30 },
          { type: 'tool_call', id: 'session-tool:2:1', name: 'read_file', argsBytes: 22 },
        ]),
        msg(6, 'tool', [
          {
            type: 'tool_result',
            toolCallId: 'session-tool:2:0',
            resultBytes: 42,
            outcome: 'error',
          },
          { type: 'tool_result', toolCallId: 'session-tool:2:1', resultBytes: 15, outcome: 'ok' },
        ]),
      ]);
      expect(def.workflow.nodes[1]).toMatchObject({ tools: [] });
      expect(def.workflow.metadata).toMatchObject({
        relaviumExport: {
          messages: [
            {},
            { content: [{ argsBytes: 0 }] },
            { content: [{ resultBytes: 0 }] },
            {},
            {},
            { content: [{ argsBytes: 0 }, { argsBytes: 22 }] },
            { content: [{ resultBytes: 0 }, { resultBytes: 15 }] },
          ],
        },
      });
    },
  );

  it('omits ask_user from a node’s tools: a workflow node cannot ask a question (ADR-0132 §1)', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'which one' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'ask_user', argsBytes: 90 },
        { type: 'tool_call', id: 'session-tool:1:1', name: 'read_file', argsBytes: 12 },
      ]),
      msg(2, 'tool', [
        {
          type: 'tool_result',
          toolCallId: 'session-tool:1:0',
          resultBytes: 40,
          outcome: 'ok',
          // The rebuilt row keeps its other structural fields, media included.
          media: [
            {
              type: 'media',
              mimeType: 'image/png',
              source: { kind: 'handle', ref: `media://sha256-${'a'.repeat(64)}` },
            },
          ],
          // ADR-0133: the stored question record is conversation content; an export carries none of it.
          ask: {
            status: 'answered',
            items: [
              {
                header: 'Pick',
                question: 'QUESTION-WORDS-NOT-EXPORTED',
                selected: [],
                other: 'ANSWER-WORDS-NOT-EXPORTED',
              },
            ],
          },
        },
        { type: 'tool_result', toolCallId: 'session-tool:1:1', resultBytes: 4, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: 'done' }]),
      msg(4, 'user', [{ type: 'text', text: 'only a question' }]),
      msg(5, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'ask_user', argsBytes: 90 },
      ]),
      msg(6, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:2:0', resultBytes: 40, outcome: 'ok' },
      ]),
      msg(7, 'assistant', [{ type: 'text', text: 'ok' }]),
    ]);
    expect(def.workflow.nodes[1]).toMatchObject({ tools: ['read_file'] });
    // The interactive-only call leaves an explicitly empty grant, never an inert tool name.
    expect(def.workflow.nodes[2]).toMatchObject({ tools: [] });
    expect(JSON.stringify(def.workflow.nodes)).not.toContain('ask_user');
    expect(JSON.stringify(def)).not.toContain('NOT-EXPORTED');
    expect(JSON.stringify(def)).toContain(`media://sha256-${'a'.repeat(64)}`);
    // The rebuilt row is exactly the allow-listed structure: pairing id, size, outcome and media, and nothing else.
    const exported = (
      def.workflow.metadata?.['relaviumExport'] as { messages: SessionMessage[] } | undefined
    )?.messages;
    expect(exported?.[2]?.content[0]).toEqual({
      type: 'tool_result',
      toolCallId: 'session-tool:1:0',
      resultBytes: 40,
      outcome: 'ok',
      media: [
        {
          type: 'media',
          mimeType: 'image/png',
          source: { kind: 'handle', ref: `media://sha256-${'a'.repeat(64)}` },
        },
      ],
    });
  });
  it('maps assistant turns to a linear agent-node chain (input → turn-n → output) with edges', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'hello' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'hi there' }]),
      msg(2, 'user', [{ type: 'text', text: 'use a tool' }]),
      msg(3, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 12 },
      ]),
      msg(4, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]),
      msg(5, 'assistant', [{ type: 'text', text: 'done' }]),
    ]);
    const { nodes, edges } = def.workflow;
    expect(nodes.map((n) => n.id)).toEqual(['input', 'turn-1', 'turn-2', 'output']);
    expect(nodes.map((n) => n.type)).toEqual(['input', 'agent', 'agent', 'output']);

    const turn1 = nodes[1];
    expect(turn1?.type === 'agent' && turn1.agent_ref).toBe('chatter');
    expect(turn1?.type === 'agent' && turn1.prompt_template).toBe('hello');
    expect(turn1?.type === 'agent' && turn1.tools).toBeUndefined(); // text-only turn → no node-level tools

    const turn2 = nodes[2];
    expect(turn2?.type === 'agent' && turn2.prompt_template).toBe('use a tool');
    expect(turn2?.type === 'agent' && turn2.tools).toEqual(['read_file']);

    expect(edges).toEqual([
      { from: 'input', to: 'turn-1' },
      { from: 'turn-1', to: 'turn-2' },
      { from: 'turn-2', to: 'output' },
    ]);
    expect(def.workflow.agents).toEqual([AGENT]);
    expect(def.workflow.name).toBe('My Chat');
    expect(def.workflow.id).toBe('my-chat'); // kebab slug of the title
  });

  it('preserves the full transcript under metadata.relaviumExport', () => {
    const messages = [
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'yo' }]),
    ];
    const def = sessionToWorkflow(session(), messages);
    const serialized = JSON.stringify(def.workflow.metadata);
    expect(serialized).toContain('relaviumExport');
    expect(serialized).toContain('"sessionId":"sess-1"');
    expect(serialized).toContain('"agentSlug":"chatter"');
    // the entire transcript (both messages) is carried, not just the assistant turns
    expect(serialized).toContain('"sequenceNumber":0');
    expect(serialized).toContain('"sequenceNumber":1');
  });

  it('handles a session with no assistant turns (input → output)', () => {
    const def = sessionToWorkflow(session(), [msg(0, 'user', [{ type: 'text', text: 'hi' }])]);
    expect(def.workflow.nodes.map((n) => n.id)).toEqual(['input', 'output']);
    expect(def.workflow.edges).toEqual([{ from: 'input', to: 'output' }]);
    expect(() => parseWorkflow(serializeWorkflow(def))).not.toThrow();
  });

  it('omits agents when no snapshot was captured (the scaffold still parses)', () => {
    const def = sessionToWorkflow(session({ agentSnapshot: undefined }), [
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'yo' }]),
    ]);
    expect(def.workflow.agents).toBeUndefined();
    expect(() => parseWorkflow(serializeWorkflow(def))).not.toThrow();
  });

  it('collapses a split-row tool-loop turn into ONE node (prompt + tools), not one per assistant message', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'read the file' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 12 },
      ]),
      msg(2, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 10, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: 'here is what it says' }]),
    ]);
    expect(def.workflow.nodes.map((n) => n.id)).toEqual(['input', 'turn-1', 'output']); // ONE turn node
    const turn1 = def.workflow.nodes[1];
    expect(turn1?.type === 'agent' && turn1.prompt_template).toBe('read the file');
    expect(turn1?.type === 'agent' && turn1.tools).toEqual(['read_file']);
  });

  it('dedupes a tool invoked multiple times within one turn', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'read two files' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 12 },
        { type: 'tool_call', id: 'session-tool:1:1', name: 'read_file', argsBytes: 12 },
      ]),
      msg(2, 'assistant', [{ type: 'text', text: 'done' }]),
    ]);
    const turn1 = def.workflow.nodes[1];
    expect(turn1?.type === 'agent' && turn1.tools).toEqual(['read_file']); // not ['read_file', 'read_file']
  });

  it('derives a clean kebab workflow id (no leading/trailing/double dashes; fallback when empty)', () => {
    expect(sessionToWorkflow(session({ title: '  Hello -- World!  ' }), []).workflow.id).toBe(
      'hello-world',
    );
    expect(sessionToWorkflow(session({ title: '???' }), []).workflow.id).toBe(
      'exported-session-sess-1',
    );
  });

  it('normalizes supported Unicode title forms into deterministic ASCII IDs that round-trip', () => {
    const examples = [
      ['İstanbul Sohbeti', 'istanbul-sohbeti'],
      ['IŞIK ıslak', 'isik-islak'],
      ['Straße GROẞ', 'strasse-gross'],
      ['Café déjà vu', 'cafe-deja-vu'],
      ['Cafe\u0301 de\u0301ja\u0300 vu', 'cafe-deja-vu'],
      ['Ｆｕｌｌ １２３ ﬃ', 'full-123-ffi'],
      ['  Hello -- World!  ', 'hello-world'],
      ['東京 Launch 🚀', 'launch'],
    ];
    for (const [title, expected] of examples) {
      const record = AgentSessionSchema.parse(session({ title }));
      const def = sessionToWorkflow(record, []);
      expect(def.workflow.id, 'WAVE2_EXPORT_ASCII_NORMALIZATION').toBe(expected);
      expect(def.workflow.name).toBe(title);
      const yaml = serializeWorkflow(def);
      expect(serializeWorkflow(sessionToWorkflow(record, []))).toBe(yaml);
      expect(serializeWorkflow(parseWorkflow(yaml))).toBe(yaml);
    }
  });

  it('uses exact session identity for absent or unusable titles and preserves production UUIDs', () => {
    const ids = ['0195f389-9217-7890-aabc-0123456789ab', '0195f389-9217-7890-aabc-0123456789ac'];
    for (const id of ids) {
      for (const title of [undefined, '???', '東京', '🚀', '\u0301\u0308', '   ']) {
        const record = AgentSessionSchema.parse(session({ id, title }));
        const def = sessionToWorkflow(record, []);
        expect(def.workflow.id, 'WAVE2_EXPORT_IDENTITY_FALLBACK').toBe(`exported-session-${id}`);
        expect(def.workflow.metadata).toMatchObject({ relaviumExport: { sessionId: id } });
        const yaml = serializeWorkflow(def);
        expect(serializeWorkflow(parseWorkflow(yaml))).toBe(yaml);
        expect(serializeWorkflow(sessionToWorkflow(record, []))).toBe(yaml);
      }
    }
  });

  it('bounds odd external session identities with deterministic legal encoding and faithful metadata', () => {
    const examples = [
      ['sess-1', 'exported-session-sess-1'],
      ['a'.repeat(111), `exported-session-${'a'.repeat(111)}`],
      ['a'.repeat(112), `exported-session-id-${'0061'.repeat(24)}`],
      ['A/B', 'exported-session-id-0041002f0042'],
      ['!!!', 'exported-session-id-002100210021'],
      ['東京', 'exported-session-id-67714eac'],
      ['🚀', 'exported-session-id-d83dde80'],
      ['\ud800', 'exported-session-id-d800'],
      ['\u0000', 'exported-session-id-0000'],
      ['x'.repeat(10_000), `exported-session-id-${'0078'.repeat(24)}`],
    ];
    for (const [id, expected] of examples) {
      const record = AgentSessionSchema.parse({ ...session({ title: '???' }), id });
      const def = sessionToWorkflow(record, []);
      expect(def.workflow.id, 'WAVE2_EXPORT_EXTERNAL_ID_FALLBACK').toBe(expected);
      expect(def.workflow.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(def.workflow.id.length).toBeLessThanOrEqual(128);
      expect(def.workflow.metadata).toMatchObject({ relaviumExport: { sessionId: id } });
      const yaml = serializeWorkflow(def);
      expect(serializeWorkflow(parseWorkflow(yaml))).toBe(yaml);
      expect(serializeWorkflow(sessionToWorkflow(record, []))).toBe(yaml);
    }
  });

  it('bounds long normalized titles without a trailing separator and retains the full title', () => {
    for (const title of ['a'.repeat(10_000), `${'a'.repeat(127)} b`, 'ß'.repeat(100)]) {
      const def = sessionToWorkflow(session({ title }), []);
      expect(def.workflow.id.length).toBeLessThanOrEqual(128);
      expect(def.workflow.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(def.workflow.name).toBe(title);
      const yaml = serializeWorkflow(def);
      expect(serializeWorkflow(parseWorkflow(yaml))).toBe(yaml);
    }
    expect(sessionToWorkflow(session({ title: `${'a'.repeat(127)} b` }), []).workflow.id).toBe(
      'a'.repeat(127),
    );
  });

  it('does not promise unique IDs for normalized titles or truncated external identities', () => {
    const first = sessionToWorkflow(session({ id: 'one', title: 'Café' }), []);
    const second = sessionToWorkflow(session({ id: 'two', title: 'Cafe' }), []);
    expect(first.workflow.id).toBe('cafe');
    expect(second.workflow.id).toBe(first.workflow.id);
    expect(first.workflow.metadata).not.toEqual(second.workflow.metadata);
    const prefix = 'X'.repeat(24);
    expect(sessionToWorkflow(session({ id: `${prefix}one`, title: '???' }), []).workflow.id).toBe(
      sessionToWorkflow(session({ id: `${prefix}two`, title: '???' }), []).workflow.id,
    );
  });

  it('omits a trailing interrupted tool-loop turn from the node chain, keeping it in metadata (matches resume)', () => {
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'q1' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]), // a completed exchange
      msg(2, 'user', [{ type: 'text', text: 'q2 use a tool' }]), // interrupted — no final assistant text
      msg(3, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 2 },
      ]),
      msg(4, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]),
    ]);
    // only the completed turn becomes a node (consistent with reconstructSessionState's rollback)…
    expect(def.workflow.nodes.map((n) => n.id)).toEqual(['input', 'turn-1', 'output']);
    const turn1 = def.workflow.nodes[1];
    expect(turn1?.type === 'agent' && turn1.prompt_template).toBe('q1');
    // …but the interrupted attempt is still preserved verbatim in the transcript
    expect(JSON.stringify(def.workflow.metadata)).toContain('q2 use a tool');
  });
});

describe('serializeWorkflow (1.Z) — deterministic, round-trippable YAML emitter', () => {
  const transcript = [
    msg(0, 'user', [{ type: 'text', text: 'hello' }]),
    msg(1, 'assistant', [{ type: 'text', text: 'hi there' }]),
  ];

  it('round-trips: an exported session parses as a valid workflow, and parse→serialize is byte-stable', () => {
    const def = sessionToWorkflow(session(), transcript);
    const yaml1 = serializeWorkflow(def);
    const parsed = parseWorkflow(yaml1); // must not throw — the export is a valid workflow
    const yaml2 = serializeWorkflow(parsed);
    expect(yaml2).toBe(yaml1); // byte-stable round-trip (including metadata)
    // the parsed workflow's agent nodes mirror the turns
    expect(parsed.workflow.nodes.filter((n) => n.type === 'agent').map((n) => n.id)).toEqual([
      'turn-1',
    ]);
  });

  it('is deterministic (sorted keys) and stable across repeated emits', () => {
    const def = sessionToWorkflow(session(), transcript);
    expect(serializeWorkflow(def)).toBe(serializeWorkflow(def));
    const yaml = serializeWorkflow(def);
    // sorted map keys: within the document, `schema_version` precedes `workflow`
    expect(yaml.indexOf('schema_version')).toBeLessThan(yaml.indexOf('workflow:'));
  });

  it('preserves reasoning text literally; structural ephemeral fields are excluded upstream', () => {
    const yaml = serializeWorkflow(
      sessionToWorkflow(session(), [
        msg(0, 'user', [{ type: 'text', text: 'think about it' }]),
        msg(1, 'assistant', [
          { type: 'reasoning', text: 'internal reasoning here; signature: literal; secret: true' },
          { type: 'text', text: 'the answer' },
        ]),
      ]),
    );
    // The serializer faithfully emits a valid durable transcript. SessionMessage's upstream boundary
    // excludes structural signatures/MaskedSecret carriers; this text emitter does not filter keywords.
    const reparsed = parseWorkflow(yaml);
    expect(reparsed.workflow.metadata).toMatchObject({
      relaviumExport: {
        messages: [
          { role: 'user' },
          {
            role: 'assistant',
            content: [
              {
                type: 'reasoning',
                text: 'internal reasoning here; signature: literal; secret: true',
              },
              { type: 'text', text: 'the answer' },
            ],
          },
        ],
      },
    });
    expect(serializeWorkflow(reparsed)).toBe(yaml);
  });

  it('neutralizes interpolation syntax a user typed, so the export still parses + round-trips', () => {
    // A user literally typing `{{ secrets.X }}` in chat would otherwise make prompt_template fail the
    // parse-time secret-taint gate (ADR-0029) — breaking the round-trip. The opener is neutralized.
    const def = sessionToWorkflow(session(), [
      msg(0, 'user', [{ type: 'text', text: 'how do I reference {{ secrets.OPENAI_KEY }} here?' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'you do not — it stays in the keychain' }]),
    ]);
    const turn1 = def.workflow.nodes[1];
    expect(turn1?.type === 'agent' && turn1.prompt_template).toBe(
      'how do I reference { { secrets.OPENAI_KEY }} here?',
    );
    const yaml1 = serializeWorkflow(def);
    expect(() => parseWorkflow(yaml1)).not.toThrow(); // the neutralized prompt is no longer a secret reference
    expect(serializeWorkflow(parseWorkflow(yaml1))).toBe(yaml1); // still byte-stable
    // the FULL verbatim text is preserved untouched in the metadata transcript (not interpolation-scanned)
    expect(JSON.stringify(def.workflow.metadata)).toContain('{{ secrets.OPENAI_KEY }}');
  });
});

describe('serializeAgent (2.J authoring) — deterministic, round-trippable .agent.yaml emitter', () => {
  const AGENT = `# my agent (this comment is dropped on re-serialize)
id: code-reviewer
provider: anthropic
model: claude-sonnet-4-6
system_prompt: You are a precise reviewer.
tools: [read_file]
`;

  it('round-trips: parse → serialize → parse is byte-stable, and the output re-parses', () => {
    const agent = parseAgent(AGENT);
    const yaml1 = serializeAgent(agent);
    const reparsed = parseAgent(yaml1); // must not throw — the emitted agent is valid
    expect(serializeAgent(reparsed)).toBe(yaml1); // byte-stable round-trip
    expect(reparsed.id).toBe('code-reviewer');
  });

  it('is deterministic (sorted keys) and drops authored comments (re-serializing from the validated AST)', () => {
    const yaml = serializeAgent(parseAgent(AGENT));
    expect(serializeAgent(parseAgent(AGENT))).toBe(yaml); // stable across repeated emits
    expect(yaml).not.toContain('this comment is dropped'); // comments are not part of the AST
    // sorted map keys: `id` precedes `model` precedes `provider` precedes `system_prompt`
    expect(yaml.indexOf('id:')).toBeLessThan(yaml.indexOf('model:'));
    expect(yaml.indexOf('model:')).toBeLessThan(yaml.indexOf('provider:'));
  });

  it('preserves a {{secrets.*}} placeholder in an MCP server env (never a resolved value)', () => {
    const yaml = serializeAgent(
      parseAgent(
        `id: gh\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: go\nmcp_servers:\n  - id: github\n    transport: stdio\n    command: gh-mcp\n    env: { TOKEN: '{{secrets.gh}}' }\n`,
      ),
    );
    expect(yaml).toContain('{{secrets.gh}}'); // the placeholder survives without keychain resolution
  });

  it('faithfully retains sensitive authored literals instead of claiming whole-document scrubbing', () => {
    const literal = 'sk-authored-sensitive-literal-12345678901234567890';
    const agent = parseAgent(`${AGENT}\ndescription: ${literal}\n`);
    agent.system_prompt = `Review this sensitive text: ${literal}`;
    const yaml = serializeAgent(agent);
    expect(yaml).toContain(literal);
    expect(parseAgent(yaml)).toEqual(agent);
  });
});

it('exports the materialized authored session prompt without invocation context or a second expansion', () => {
  const agentSnapshot = AgentSchema.parse({
    ...AGENT,
    system_prompt: 'Focus on {{ctx.focus}}.',
    session_context: { focus: '{{ctx.another}}' },
  });
  const record = session({
    agentSnapshot,
    context: { ...CTX, variables: { legacy: 'historical-marker' } },
  });
  const exported = sessionToWorkflow(record, []);
  const yaml = serializeWorkflow(exported);
  expect(parseWorkflow(yaml).workflow.agents).toEqual([
    { ...AGENT, system_prompt: 'Focus on { {ctx.another}}.' },
  ]);
  expect(yaml).not.toContain('session_context');
  expect(yaml).not.toContain('historical-marker');
  expect(record.agentSnapshot?.session_context).toEqual({ focus: '{{ctx.another}}' });
});

it('exports a literal secret-reference example from session context without admitting a secret reference', () => {
  const record = session({
    agentSnapshot: AgentSchema.parse({
      ...AGENT,
      system_prompt: 'Explain {{ctx.focus}}.',
      session_context: { focus: '{{secrets.example}} and {{input.topic}}' },
    }),
  });
  const yaml = serializeWorkflow(sessionToWorkflow(record, []));
  expect(parseWorkflow(yaml).workflow.agents).toEqual([
    { ...AGENT, system_prompt: 'Explain { {secrets.example}} and { {input.topic}}.' },
  ]);
});

it.each(['delegation_status', 'delegation_control'])(
  'refuses an untraceable legacy %s reply but accepts bound replies',
  (name) => {
    const id = 'session-tool:1:0';
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'Check the worker' }]),
      msg(1, 'assistant', [{ type: 'tool_call', id, name, argsBytes: 31 }]),
      msg(2, 'tool', [{ type: 'tool_result', toolCallId: id, resultBytes: 415, outcome: 'ok' }]),
    ];
    const body = 'Quoted answer';
    expect(() =>
      sessionToWorkflow(session(), [...rows, msg(3, 'assistant', [{ type: 'text', text: body }])]),
    ).toThrow('Cannot export this conversation');
    const scope = {
      audience: '3'.repeat(32),
      reuse: 'live-parent',
      retention: 'local',
      export: 'omit',
    } as const;
    const exported = sessionToWorkflow(session(), [
      ...rows,
      msg(3, 'assistant', [
        { type: 'session_derivative', version: 1, purpose: 'answer', scope, body },
      ]),
      msg(4, 'user', [{ type: 'text', text: 'Next' }]),
      msg(5, 'assistant', [{ type: 'text', text: 'unrelated answer' }]),
    ]);
    expect(JSON.stringify(exported)).not.toContain(body);
    expect(JSON.stringify(exported)).toContain('unrelated answer');
  },
);
