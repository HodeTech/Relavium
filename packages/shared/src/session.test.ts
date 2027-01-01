import { describe, expect, it } from 'vitest';

import { AgentSchema } from './agent.js';
import { SessionContextSchema } from './run-event.js';
import {
  AgentSessionSchema,
  SessionMessageRoleSchema,
  SessionMessageSchema,
  SessionStatusSchema,
} from './session.js';
import { SessionContentPartSchema } from './session-content.js';

/** A syntactically valid canonical durable media handle (64 lowercase hex). */
const HANDLE = `media://sha256-${'a'.repeat(64)}`;
const TS = '2026-06-17T00:00:00.000Z';
const CTX = SessionContextSchema.parse({ workingDir: '/workspace/s', fsScopeTier: 'sandboxed' });

// `overrides` is intentionally loose so the reject tests can inject invalid data (a smuggled reasoning
// `signature`, inline base64 media, an unknown role) — the runtime `safeParse` is the real assertion.
const baseMessage = (overrides: Record<string, unknown> = {}): unknown => ({
  id: 'msg-1',
  sessionId: 'sess-1',
  sequenceNumber: 0,
  role: 'user',
  content: [{ type: 'text', text: 'hello' }],
  timestamp: TS,
  ...overrides,
});

const baseSession = (overrides: Record<string, unknown> = {}): unknown => ({
  id: 'sess-1',
  agentSlug: 'chatter',
  context: CTX,
  status: 'active',
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCostMicrocents: 0,
  createdAt: TS,
  updatedAt: TS,
  ...overrides,
});

describe('SessionMessageSchema', () => {
  it.each(['2026-12-31T21:00Z', '2026-12-31T21:00-0330'])(
    'keeps the original clock spelling %s',
    (timestamp) => {
      expect(SessionMessageSchema.parse(baseMessage({ timestamp })).timestamp).toBe(timestamp);
    },
  );
  it.each(['2026-12-31T21:00', '2026-12-31T21:00+2460', '2026-02-30T21:00Z'])(
    'refuses an invalid instant %s',
    (timestamp) => {
      expect(SessionMessageSchema.safeParse(baseMessage({ timestamp })).success).toBe(false);
    },
  );

  it('accepts a message for each role', () => {
    for (const role of SessionMessageRoleSchema.options) {
      const content =
        role === 'tool'
          ? [{ type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' }]
          : [{ type: 'text', text: 'hello' }];
      expect(SessionMessageSchema.safeParse(baseMessage({ role, content })).success).toBe(true);
    }
  });

  it('accepts each durable content-part arm (text, tool_call, tool_result, reasoning, handle-media)', () => {
    const content = [
      { type: 'text', text: 'hi' },
      { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 12 },
      { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 11, outcome: 'ok' },
      { type: 'reasoning', text: 'thinking', redacted: false },
      { type: 'media', mimeType: 'image/png', source: { kind: 'handle', ref: HANDLE } },
    ];
    for (const part of content) expect(SessionContentPartSchema.safeParse(part).success).toBe(true);
  });

  it('accepts an optional modelId on an assistant turn', () => {
    const parsed = SessionMessageSchema.safeParse(
      baseMessage({ role: 'assistant', modelId: 'claude-opus-4-8' }),
    );
    expect(parsed.success).toBe(true);
  });

  it('refuses a reasoning signature instead of silently stripping it (ADR-0030/0095)', () => {
    expect(
      SessionMessageSchema.safeParse(
        baseMessage({
          role: 'assistant',
          content: [{ type: 'reasoning', text: 'thinking', signature: 'sig-should-not-survive' }],
        }),
      ).success,
    ).toBe(false);
  });

  it('rejects inline base64 media — the durable form is handle-only (ADR-0031)', () => {
    const parsed = SessionMessageSchema.safeParse(
      baseMessage({
        content: [
          { type: 'media', mimeType: 'image/png', source: { kind: 'base64', data: 'aGVsbG8=' } },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty id / sessionId, a negative sequenceNumber, and an unknown role', () => {
    expect(SessionMessageSchema.safeParse(baseMessage({ id: '' })).success).toBe(false);
    expect(SessionMessageSchema.safeParse(baseMessage({ sessionId: '' })).success).toBe(false);
    expect(SessionMessageSchema.safeParse(baseMessage({ sequenceNumber: -1 })).success).toBe(false);
    expect(SessionMessageSchema.safeParse(baseMessage({ role: 'root' })).success).toBe(false);
  });

  it('rejects a non-ISO timestamp', () => {
    expect(SessionMessageSchema.safeParse(baseMessage({ timestamp: 'not-a-date' })).success).toBe(
      false,
    );
  });

  it('pins the four transcript roles (an added/removed role must update this test)', () => {
    expect(SessionMessageRoleSchema.options).toEqual(['system', 'user', 'assistant', 'tool']);
  });
});

describe('AgentSessionSchema', () => {
  it('accepts a minimal valid session record', () => {
    expect(AgentSessionSchema.safeParse(baseSession()).success).toBe(true);
  });

  it('accepts the optional fields (agentId, agentSnapshot, title, modelId, exportedWorkflowPath, deletedAt)', () => {
    const full = baseSession({
      agentId: 'agent-uuid',
      title: 'My chat',
      modelId: 'claude-opus-4-8',
      status: 'exported',
      exportedWorkflowPath: 'flows/chat.relavium.yaml',
      deletedAt: TS,
      agentSnapshot: {
        id: 'chatter',
        model: 'claude-opus-4-8',
        provider: 'anthropic',
        system_prompt: 'You are concise.',
      },
    });
    expect(AgentSessionSchema.safeParse(full).success).toBe(true);
  });

  it('preserves historical fallback entries while fresh authored admission rejects duplicates', () => {
    const agentSnapshot = {
      id: 'chatter',
      model: 'primary',
      provider: 'openai',
      system_prompt: 'hello',
      fallback_chain: [
        { model: 'alternate', provider: 'openai', max_attempts: 1 },
        { model: 'alternate', provider: 'openai', max_attempts: 2 },
      ],
    };
    expect(AgentSchema.safeParse(agentSnapshot).success).toBe(false);
    const parsed = AgentSessionSchema.parse(baseSession({ agentSnapshot }));
    expect(parsed.agentSnapshot).toEqual(agentSnapshot);
    // Historical compatibility does not bypass pre-existing shape or MCP identity validation.
    expect(
      AgentSessionSchema.safeParse(
        baseSession({
          agentSnapshot: { ...agentSnapshot, provider: 'system-reserved' },
        }),
      ).success,
    ).toBe(false);
    expect(
      AgentSessionSchema.safeParse(
        baseSession({
          agentSnapshot: { ...agentSnapshot, mcp_servers: [{ ref: 'same' }, { ref: 'same' }] },
        }),
      ).success,
    ).toBe(false);
  });

  it('reads a saved provider identity after its connection has been retired', () => {
    const agentSnapshot = {
      id: 'chatter',
      model: 'Team/OpaqueModel',
      provider: 'retired-gateway',
      system_prompt: 'hello',
    };
    expect(AgentSessionSchema.parse(baseSession({ agentSnapshot })).agentSnapshot).toEqual(
      agentSnapshot,
    );
  });

  it('rejects a status outside the closed set', () => {
    expect(AgentSessionSchema.safeParse(baseSession({ status: 'paused' })).success).toBe(false);
  });

  it('rejects a missing context, an empty agentSlug, and a negative token/cost total', () => {
    const noContext = {
      id: 'sess-1',
      agentSlug: 'chatter',
      status: 'active',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      createdAt: TS,
      updatedAt: TS,
    };
    expect(AgentSessionSchema.safeParse(noContext).success).toBe(false);
    expect(AgentSessionSchema.safeParse(baseSession({ agentSlug: '' })).success).toBe(false);
    // agentSlug is kebab-case (it IS an agent_ref) — a non-kebab slug is rejected, so it transfers
    // verbatim into an exported workflow's kebab `agent_ref` without breaking the round-trip (1.Z).
    expect(AgentSessionSchema.safeParse(baseSession({ agentSlug: 'Not Kebab' })).success).toBe(
      false,
    );
    expect(AgentSessionSchema.safeParse(baseSession({ totalInputTokens: -1 })).success).toBe(false);
    expect(AgentSessionSchema.safeParse(baseSession({ totalCostMicrocents: -1 })).success).toBe(
      false,
    );
  });
});

describe('SessionStatusSchema', () => {
  it('pins the four persisted statuses (distinct from the session:* event lifecycle)', () => {
    expect(SessionStatusSchema.options).toEqual(['active', 'idle', 'exported', 'ended']);
  });
});

it('refuses unexpected fields on the durable session record', () => {
  expect(AgentSessionSchema.safeParse(baseSession({ toolResult: 'unexpected' })).success).toBe(
    false,
  );
});

it('preserves own session variable names without admitting non-string values', () => {
  const variables = { ['__proto__']: 'value' };
  const result = SessionContextSchema.parse({ ...CTX, variables });
  expect(result.variables?.['__proto__']).toBe('value');
  expect(SessionContextSchema.safeParse({ ...CTX, variables: { ['__proto__']: 1 } }).success).toBe(
    false,
  );
});
