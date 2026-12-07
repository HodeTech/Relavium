import { describe, expect, it } from 'vitest';

import { AgentSchema, AgentSnapshotSchema, McpServerRefSchema, MemorySchema } from './agent.js';
import { MCP_CONNECT_TIMEOUT_CEILING_MS } from './constants.js';

/** The reference agent example from docs/reference/contracts/agent-yaml-spec.md. */
const summarizer = {
  id: 'summarizer',
  name: 'Summarizer Agent',
  description: 'Produces a concise 3-bullet summary focused on a context-supplied area.',
  model: 'claude-sonnet-4-6',
  provider: 'anthropic',
  system_prompt: 'You are a concise summarizer. Summarize the input in 3 bullet points.\n',
  temperature: 0.3,
  max_tokens: 512,
  tools: [],
  retry: { max: 3, backoff: 'exponential' },
  fallback_chain: [
    { model: 'gpt-4o', provider: 'openai', max_attempts: 2 },
    { model: 'gemini-2.5-pro', provider: 'gemini', max_attempts: 1 },
  ],
};

describe('AgentSchema', () => {
  it('accepts and round-trips the reference agent with no drift', () => {
    const once = AgentSchema.parse(summarizer);
    expect(once).toEqual(summarizer);
  });

  it('accepts independent opt-in limits and rejects invalid or unknown settings', () => {
    const limits = { max_turns: 75, max_tool_turns: 24, checkpoint_tool_turns: 8 };
    expect(AgentSchema.parse({ ...summarizer, limits }).limits).toEqual(limits);
    for (const invalid of [
      { max_turns: 0 },
      { max_turns: 1001 },
      { max_tool_turns: 257 },
      { checkpoint_tool_turns: 1.5 },
      { off: true },
    ])
      expect(AgentSchema.safeParse({ ...summarizer, limits: invalid }).success).toBe(false);
  });

  it('preserves exact upstream spellings across the primary and fallback entries', () => {
    const routes = {
      ...summarizer,
      provider: 'example-relay',
      model: 'vendor/Exact-Model:tag',
      fallback_chain: [{ model: '另一个/Model', provider: 'example-backup', max_attempts: 1 }],
    };
    expect(AgentSchema.parse(routes)).toEqual(routes);
  });

  it('refuses unsafe new model selections and retains the same identifiers in old snapshots', () => {
    const old = {
      ...summarizer,
      model: 'vendor/old?alias',
      fallback_chain: [{ model: 'old/../alias', provider: 'openai', max_attempts: 1 }],
    };
    const fresh = AgentSchema.safeParse(old);
    expect(fresh.success ? [] : fresh.error.issues.map(({ path }) => path)).toEqual([
      ['model'],
      ['fallback_chain', 0, 'model'],
    ]);
    expect(AgentSnapshotSchema.parse(old)).toEqual(old);
  });

  it('rejects a missing model', () => {
    expect(AgentSchema.safeParse({ ...summarizer, model: undefined }).success).toBe(false);
  });

  it('accepts a portable provider identity and rejects invalid or reserved identities', () => {
    expect(AgentSchema.parse({ ...summarizer, provider: 'example-relay' }).provider).toBe(
      'example-relay',
    );
    for (const provider of ['UPPERCASE', 'system-reserved', 'with/slash']) {
      expect(AgentSchema.safeParse({ ...summarizer, provider }).success).toBe(false);
    }
  });

  it('rejects a fallback entry with a non-positive max_attempts', () => {
    expect(
      AgentSchema.safeParse({
        ...summarizer,
        fallback_chain: [{ model: 'gpt-4o', provider: 'openai', max_attempts: 0 }],
      }).success,
    ).toBe(false);
  });

  it('rejects a repeated fallback model/provider even when attempt budgets differ, without echoing model values', () => {
    const model = 'private-model-sentinel';
    const result = AgentSchema.safeParse({
      ...summarizer,
      fallback_chain: [
        { model, provider: 'openai', max_attempts: 1 },
        { model: 'other', provider: 'gemini', max_attempts: 1 },
        { model, provider: 'openai', max_attempts: 3 },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual([expect.objectContaining({ path: ['fallback_chain'] })]);
      expect(result.error.issues[0]?.message).toContain('duplicate');
      expect(result.error.message).not.toContain(model);
    }
  });

  it('preserves ordered fallback tuples sharing a model or provider and allows the primary once in the list', () => {
    const agent = {
      ...summarizer,
      fallback_chain: [
        { model: summarizer.model, provider: summarizer.provider, max_attempts: 2 },
        { model: summarizer.model, provider: 'openai', max_attempts: 1 },
        { model: 'different-model', provider: summarizer.provider, max_attempts: 1 },
      ],
    };
    expect(AgentSchema.parse(agent)).toEqual(agent);
    expect(AgentSchema.safeParse({ ...summarizer, fallback_chain: [] }).success).toBe(true);
  });

  it('rejects an empty system_prompt', () => {
    expect(AgentSchema.safeParse({ ...summarizer, system_prompt: '' }).success).toBe(false);
  });

  it('reports duplicate MCP registrations without reflecting their identity values', () => {
    const identity = 'private-registration-sentinel';
    const result = AgentSchema.safeParse({
      ...summarizer,
      mcp_servers: [{ ref: identity }, { ref: identity }],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual([
        expect.objectContaining({
          path: ['mcp_servers'],
          message: 'duplicate mcp_servers identity',
        }),
      ]);
      expect(result.error.message).not.toContain(identity);
    }
  });

  it('rejects duplicate mcp_servers ids within an agent', () => {
    const server = { id: 'gh', transport: 'stdio', command: 'npx' };
    expect(
      AgentSchema.safeParse({ ...summarizer, mcp_servers: [server, { ...server }] }).success,
    ).toBe(false);
  });

  it('rejects duplicate `ref` names within an agent (the dedup keys on `ref ?? id`)', () => {
    expect(
      AgentSchema.safeParse({
        ...summarizer,
        mcp_servers: [{ ref: 'shared-fs' }, { ref: 'shared-fs', tools_allowlist: ['read'] }],
      }).success,
    ).toBe(false);
  });

  it('rejects a `ref` whose name collides with an inline server `id` (same namespace segment)', () => {
    // `ref ?? id` makes a `{ ref: fs }` and an inline `{ id: fs }` share one namespace key — a collision the
    // schema rejects, so the host never resolves two distinct servers onto one `mcp_fs_*` namespace.
    expect(
      AgentSchema.safeParse({
        ...summarizer,
        mcp_servers: [{ ref: 'fs' }, { id: 'fs', transport: 'stdio', command: 'npx' }],
      }).success,
    ).toBe(false);
  });

  it('accepts a minimal agent with only the required fields', () => {
    expect(
      AgentSchema.safeParse({
        id: 'minimal',
        model: 'claude-sonnet-4-6',
        provider: 'anthropic',
        system_prompt: 'Be helpful.',
      }).success,
    ).toBe(true);
  });

  it('accepts optional fields independently present', () => {
    const min = { id: 'a', model: 'm', provider: 'anthropic', system_prompt: 'p' };
    expect(AgentSchema.safeParse({ ...min, temperature: 0.7 }).success).toBe(true);
    expect(
      AgentSchema.safeParse({ ...min, memory: { type: 'window', window_size: 5 } }).success,
    ).toBe(true);
    expect(AgentSchema.safeParse({ ...min, retry: { max: 2, backoff: 'linear' } }).success).toBe(
      true,
    );
  });

  it('accepts optional input_schema / output_schema (agent-yaml-spec.md)', () => {
    const min = { id: 'a', model: 'm', provider: 'anthropic', system_prompt: 'p' };
    expect(
      AgentSchema.safeParse({
        ...min,
        input_schema: { type: 'object', properties: { text: { type: 'string' } } },
        output_schema: { type: 'object' },
      }).success,
    ).toBe(true);
  });

  it('rejects non-object input_schema / output_schema metadata (but not an unknown inner JSON-Schema type)', () => {
    const min = { id: 'a', model: 'm', provider: 'anthropic', system_prompt: 'p' };
    // The metadata is a JSON-Schema-subset bag — `jsonSchemaMetadataSchema = z.record(string, unknown)`
    // (common.ts): a NON-OBJECT value is rejected...
    expect(AgentSchema.safeParse({ ...min, input_schema: 'not-an-object' }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...min, output_schema: 42 }).success).toBe(false);
    // ...but the bag intentionally does NOT deep-validate the inner JSON Schema, so an unknown inner
    // `type` is accepted (the engine/consumer validates the schema body, not the authored-shape layer).
    expect(
      AgentSchema.safeParse({ ...min, input_schema: { type: 'invalid_json_schema_type' } }).success,
    ).toBe(true);
  });

  it('accepts zero or one mcp_servers (uniqueness boundary)', () => {
    const min = { id: 'a', model: 'm', provider: 'anthropic', system_prompt: 'p' };
    expect(AgentSchema.safeParse({ ...min, mcp_servers: [] }).success).toBe(true);
    expect(
      AgentSchema.safeParse({
        ...min,
        mcp_servers: [{ id: 'one', transport: 'stdio', command: 'npx' }],
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown / typo key — strict authored YAML (ADR-0023)', () => {
    // `temprature` is a typo for `temperature`; strict rejects it instead of dropping it.
    expect(AgentSchema.safeParse({ ...summarizer, temprature: 0.3 }).success).toBe(false);
  });

  it('rejects a non-finite or out-of-range temperature', () => {
    // provider: 'openai' genuinely supports the full [0, 2] envelope (Anthropic caps at 1;
    // that provider-specific limit is the adapter's job, not the schema's).
    const min = { id: 'a', model: 'm', provider: 'openai', system_prompt: 'p' };
    expect(AgentSchema.safeParse({ ...min, temperature: Infinity }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...min, temperature: Number.NaN }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...min, temperature: -0.1 }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...min, temperature: 2.5 }).success).toBe(false);
    expect(AgentSchema.safeParse({ ...min, temperature: 0 }).success).toBe(true);
    expect(AgentSchema.safeParse({ ...min, temperature: 2 }).success).toBe(true);
  });
});

describe('MemorySchema', () => {
  it('accepts none and summary without a window_size', () => {
    expect(MemorySchema.safeParse({ type: 'none' }).success).toBe(true);
    expect(MemorySchema.safeParse({ type: 'summary' }).success).toBe(true);
  });

  it('requires window_size only when type is window', () => {
    expect(MemorySchema.safeParse({ type: 'window', window_size: 10 }).success).toBe(true);
    expect(MemorySchema.safeParse({ type: 'window' }).success).toBe(false);
    expect(MemorySchema.safeParse({ type: 'window', window_size: 0 }).success).toBe(false);
  });

  it('rejects an unknown memory type', () => {
    expect(MemorySchema.safeParse({ type: 'episodic' }).success).toBe(false);
  });
});

describe('McpServerRefSchema', () => {
  it('requires command for stdio transport', () => {
    expect(
      McpServerRefSchema.safeParse({ id: 'github', transport: 'stdio', command: 'npx' }).success,
    ).toBe(true);
    expect(McpServerRefSchema.safeParse({ id: 'github', transport: 'stdio' }).success).toBe(false);
  });

  it('rejects a stray url on a stdio transport (a mis-declared server fails at parse)', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'github',
        transport: 'stdio',
        command: 'npx',
        url: 'https://host/mcp',
      }).success,
    ).toBe(false);
  });

  it('requires url for sse / websocket transports', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'docs',
        transport: 'sse',
        url: 'http://localhost:4000/mcp',
      }).success,
    ).toBe(true);
    expect(McpServerRefSchema.safeParse({ id: 'docs', transport: 'sse' }).success).toBe(false);
    expect(McpServerRefSchema.safeParse({ id: 'docs', transport: 'websocket' }).success).toBe(
      false,
    );
  });

  it('rejects an unknown transport', () => {
    expect(
      McpServerRefSchema.safeParse({ id: 'x', transport: 'grpc', url: 'http://x' }).success,
    ).toBe(false);
  });

  it('rejects a malformed url', () => {
    expect(
      McpServerRefSchema.safeParse({ id: 'd', transport: 'sse', url: 'not-a-url' }).success,
    ).toBe(false);
  });

  it('rejects an unsafe url scheme (SSRF guard — file:/javascript: etc.)', () => {
    expect(
      McpServerRefSchema.safeParse({ id: 'x', transport: 'sse', url: 'file:///etc/passwd' })
        .success,
    ).toBe(false);
    expect(
      McpServerRefSchema.safeParse({ id: 'x', transport: 'websocket', url: 'wss://host/mcp' })
        .success,
    ).toBe(true);
  });

  it('rejects a url scheme that mismatches the transport', () => {
    // websocket must be ws(s), not http(s); sse must be http(s), not ws(s).
    expect(
      McpServerRefSchema.safeParse({ id: 'x', transport: 'websocket', url: 'https://host/mcp' })
        .success,
    ).toBe(false);
    expect(
      McpServerRefSchema.safeParse({ id: 'x', transport: 'sse', url: 'wss://host/mcp' }).success,
    ).toBe(false);
  });

  it('rejects a url that embeds credentials (secret hygiene)', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'x',
        transport: 'sse',
        url: 'https://user:pass@host/mcp',
      }).success,
    ).toBe(false);
  });

  it('accepts the reconciled `http` (Streamable HTTP) transport with an http(s) url (ADR-0052 §5)', () => {
    expect(
      McpServerRefSchema.safeParse({ id: 'docs', transport: 'http', url: 'https://host/mcp' })
        .success,
    ).toBe(true);
    expect(McpServerRefSchema.safeParse({ id: 'docs', transport: 'http' }).success).toBe(false); // needs url
    expect(
      McpServerRefSchema.safeParse({ id: 'docs', transport: 'http', url: 'wss://host/mcp' })
        .success,
    ).toBe(false); // http → http(s), not ws(s)
  });

  it('accepts `allow_local_endpoint` on an inline network server (ADR-0053 §3)', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'local',
        transport: 'http',
        url: 'http://localhost:4000/mcp',
        allow_local_endpoint: true,
      }).success,
    ).toBe(true);
  });

  it('admits `connect_timeout_ms` up to the ceiling and REJECTS above it (ADR-0088 §1.4)', () => {
    // The field exists because a cold `npx` outruns any sane default (`#205`); the ceiling exists because the
    // field would otherwise be a way to write "wait forever", which is the unbounded connect ADR-0088 closes.
    const stdio = (ms: number): unknown => ({
      id: 'gh',
      transport: 'stdio',
      command: 'npx',
      connect_timeout_ms: ms,
    });
    // EXACTLY at the ceiling, not near it — the boundary is where an off-by-one lives, and "10 under" would
    // pass against a `<` comparison that rejects the legal maximum.
    expect(McpServerRefSchema.safeParse(stdio(MCP_CONNECT_TIMEOUT_CEILING_MS)).success).toBe(true);
    expect(McpServerRefSchema.safeParse(stdio(MCP_CONNECT_TIMEOUT_CEILING_MS + 1)).success).toBe(
      false,
    );
    // Over-ceiling is a REJECTION, never a clamp (the ADR-0086 admission shape): silently running under a
    // limit the author did not write is how a bound becomes a surprise instead of a contract.
    const over = McpServerRefSchema.safeParse(stdio(MCP_CONNECT_TIMEOUT_CEILING_MS * 2));
    expect(over.success).toBe(false);
    // Not a duration at all — zero and negative are refused rather than treated as "no timeout".
    expect(McpServerRefSchema.safeParse(stdio(0)).success).toBe(false);
    expect(McpServerRefSchema.safeParse(stdio(-1)).success).toBe(false);
    expect(McpServerRefSchema.safeParse(stdio(1.5)).success).toBe(false);
  });

  it('accepts `connect_timeout_ms` on a NETWORK transport too — a cold container is slow as well', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'docs',
        transport: 'http',
        url: 'https://docs.example/mcp',
        connect_timeout_ms: 45_000,
      }).success,
    ).toBe(true);
  });

  it('rejects the stdio-only fields `command`/`args` on a network transport (strict + symmetric)', () => {
    // A network transport spawns no child, so command/args are inert; rejecting them keeps the schema strict
    // and symmetric with the stdio branch (which rejects url/allow_local) and keeps the dedup fingerprint clean.
    expect(
      McpServerRefSchema.safeParse({
        id: 'docs',
        transport: 'http',
        url: 'https://docs.example/mcp',
        command: 'npx',
      }).success,
    ).toBe(false);
    expect(
      McpServerRefSchema.safeParse({
        id: 'docs',
        transport: 'websocket',
        url: 'wss://docs.example/ws',
        args: ['--stdio'],
      }).success,
    ).toBe(false);
  });

  it('rejects an EMPTY `tools_allowlist` (an empty list silently grants zero tools — omit it to admit all)', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'fs',
        transport: 'stdio',
        command: 'npx',
        tools_allowlist: [],
      }).success,
    ).toBe(false);
    // A non-empty allowlist still parses.
    expect(
      McpServerRefSchema.safeParse({
        id: 'fs',
        transport: 'stdio',
        command: 'npx',
        tools_allowlist: ['read'],
      }).success,
    ).toBe(true);
  });

  it('rejects `allow_local_endpoint` on a stdio transport (network-only field)', () => {
    expect(
      McpServerRefSchema.safeParse({
        id: 'fs',
        transport: 'stdio',
        command: 'npx',
        allow_local_endpoint: true,
      }).success,
    ).toBe(false);
  });

  it('rejects `env` on EVERY network transport (2.R injects env only into a stdio child; fail-closed not silent-drop)', () => {
    // env carries `{{secrets.*}}`; a network transport spawns no child, so the host would silently discard it —
    // rejecting at parse keeps the fail-closed posture (ADR-0052 §6) for http, its sse alias, AND websocket.
    for (const net of [
      { transport: 'http' as const, url: 'https://docs.example/mcp' },
      { transport: 'sse' as const, url: 'https://docs.example/sse' },
      { transport: 'websocket' as const, url: 'wss://docs.example/ws' },
    ]) {
      expect(
        McpServerRefSchema.safeParse({ id: 'docs', ...net, env: { TOKEN: '{{secrets.gh}}' } })
          .success,
      ).toBe(false);
    }
    // `env` on stdio still parses.
    expect(
      McpServerRefSchema.safeParse({
        id: 'fs',
        transport: 'stdio',
        command: 'npx',
        env: { TOKEN: '{{secrets.gh}}' },
      }).success,
    ).toBe(true);
  });

  describe('by-name `ref` form (ADR-0052 §5)', () => {
    it('accepts a bare { ref } and { ref, tools_allowlist } (the registration provides the connection)', () => {
      expect(McpServerRefSchema.safeParse({ ref: 'github' }).success).toBe(true);
      expect(
        McpServerRefSchema.safeParse({ ref: 'github', tools_allowlist: ['create_issue'] }).success,
      ).toBe(true);
    });

    it('rejects a `ref` mixed with ANY inline connection field (mutual exclusivity)', () => {
      for (const inline of [
        { id: 'gh' },
        { transport: 'stdio' as const },
        { command: 'npx' },
        { args: ['-y', 'pkg'] },
        { env: { TOKEN: 'x' } },
        { url: 'https://h/mcp' },
        { allow_local_endpoint: true },
        // A CONNECTION property, not a preference (ADR-0088 §1.4) — the registration owns the connection, so
        // an inline override alongside `ref` is refused at parse rather than resolved by a precedence rule.
        { connect_timeout_ms: 30_000 },
      ]) {
        expect(McpServerRefSchema.safeParse({ ref: 'github', ...inline }).success).toBe(false);
      }
    });

    it('accepts `tools_allowlist` alongside `ref` (the only field allowed with it)', () => {
      expect(
        McpServerRefSchema.safeParse({ ref: 'github', tools_allowlist: ['read'] }).success,
      ).toBe(true);
    });

    it('rejects an inline entry missing id or transport (a ref is the only way to omit them)', () => {
      expect(McpServerRefSchema.safeParse({ transport: 'stdio', command: 'npx' }).success).toBe(
        false,
      ); // no id
      expect(McpServerRefSchema.safeParse({ id: 'gh', command: 'npx' }).success).toBe(false); // no transport
      expect(McpServerRefSchema.safeParse({}).success).toBe(false); // neither inline nor ref
    });
  });
});
