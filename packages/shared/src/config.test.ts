import { describe, expect, it } from 'vitest';

import { CHAT_LIMITS, isChatLimitInBounds } from './chat-limits.js';
import { GlobalConfigSchema, McpServerRegistrationSchema, ProjectConfigSchema } from './config.js';
import { MCP_CONNECT_TIMEOUT_CEILING_MS } from './constants.js';

describe('config schemas', () => {
  it('checks the exact catalog and MCP URL spelling', () => {
    const endpoint = 'https://docs.example/mcp';
    const server = { name: 'docs', transport: 'http', url: endpoint };
    expect(McpServerRegistrationSchema.parse(server).url).toBe(endpoint);
    expect(McpServerRegistrationSchema.safeParse({ ...server, url: ' ' + endpoint }).success).toBe(
      false,
    );
    for (const mirror_url of [' ' + endpoint, endpoint + ' ']) {
      expect(GlobalConfigSchema.safeParse({ catalog: { mirror_url } }).success).toBe(false);
    }
  });

  it('points at the invalid domain without disclosing its value', () => {
    const result = GlobalConfigSchema.safeParse({
      chat_http: { allowed_domains: ['a.example', 'bad.internal'] },
    });
    if (result.success) throw new Error('expected invalid domain');
    expect(result.error.issues[0]?.path).toEqual(['chat_http', 'allowed_domains', 1]);
    expect(result.error.message).not.toContain('bad.internal');
  });
  it('keeps Skills operator-owned and bounds the catalog token override', () => {
    for (const catalog_tokens of [0, 200, 8_000]) {
      expect(
        GlobalConfigSchema.safeParse({ skills: { enabled: false, catalog_tokens } }).success,
      ).toBe(true);
    }
    for (const catalog_tokens of [-1, 1, 199, 200.5, 8_001, '200']) {
      expect(GlobalConfigSchema.safeParse({ skills: { catalog_tokens } }).success).toBe(false);
    }
    expect(GlobalConfigSchema.safeParse({ skills: { extra: true } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ skills: {} }).success).toBe(false);
  });

  it('keeps instruction preferences operator-owned except for a repository token budget', () => {
    const instructions = {
      enabled: false,
      load_global: false,
      max_tokens: 256,
      max_file_tokens: 200,
      extra_files: ['guides/build.md', 'notes with spaces.md'],
      silent_drift_lines: 0,
      reconfirm_days: 0,
    };
    expect(GlobalConfigSchema.safeParse({ instructions }).success).toBe(true);
    expect(ProjectConfigSchema.safeParse({ instructions }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ instructions: { max_tokens: 256 } }).success).toBe(true);
    expect(
      GlobalConfigSchema.safeParse({ instructions: { max_tokens: 256, max_file_tokens: 257 } })
        .success,
    ).toBe(false);
  });

  it.each(
    [
      ['../handbook.md'],
      ['/handbook.md'],
      ['C:/handbook.md'],
      ['docs\\handbook.md'],
      ['docs//handbook.md'],
      ['agents.md'],
      ['AGENTS.local.md'],
      ['docs/handbook.md', 'Docs/HANDBOOK.md.'],
      ['x'.repeat(129)],
      Array.from({ length: 9 }, (_, index) => `handbook-${String(index)}.md`),
    ].map((extra_files) => ({ extra_files })),
  )('rejects invalid instruction extras $extra_files', (instructions) => {
    expect(GlobalConfigSchema.safeParse({ instructions }).success).toBe(false);
  });

  it('keeps verify scripts and the attention bell owned by the operator', () => {
    const preferences = { verify_scripts: ['test', 'check:types'], attention_bell: false };
    expect(GlobalConfigSchema.safeParse({ preferences }).success).toBe(true);
    expect(GlobalConfigSchema.safeParse({ preferences: { verify_scripts: [] } }).success).toBe(
      true,
    );
    expect(
      GlobalConfigSchema.safeParse({ preferences: { verify_scripts: ['--run'] } }).success,
    ).toBe(false);
    expect(
      GlobalConfigSchema.safeParse({
        preferences: { verify_scripts: Array.from({ length: 33 }, () => 'check') },
      }).success,
    ).toBe(false);
    expect(ProjectConfigSchema.safeParse({ preferences }).success).toBe(false);
    expect(
      ProjectConfigSchema.safeParse({ chat: { verify_scripts: ['test'], attention_bell: true } })
        .success,
    ).toBe(false);
  });
  it('accepts a global config.toml shape', () => {
    expect(
      GlobalConfigSchema.safeParse({
        update_channel: 'stable',
        preferences: { default_model: 'claude-sonnet-4-6', theme: 'dark' },
        mcp_servers: [
          {
            name: 'filesystem',
            transport: 'stdio',
            command: 'npx',
            args: ['-y', 'x'],
            autostart: true,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown update_channel', () => {
    expect(GlobalConfigSchema.safeParse({ update_channel: 'nightly' }).success).toBe(false);
  });

  it('accepts a boolean [preferences].alt_screen; rejects a non-boolean (2.6.F / ADR-0068)', () => {
    expect(GlobalConfigSchema.safeParse({ preferences: { alt_screen: false } }).success).toBe(true);
    expect(GlobalConfigSchema.safeParse({ preferences: { alt_screen: true } }).success).toBe(true);
    expect(GlobalConfigSchema.safeParse({ preferences: { alt_screen: 'yes' } }).success).toBe(
      false,
    );
  });

  it('accepts a project.toml / workspace.toml shape', () => {
    expect(
      ProjectConfigSchema.safeParse({
        defaults: { model: 'gpt-4o', fs_scope: 'sandboxed' },
        variables: { focus_area: 'security and type safety' },
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown fs_scope tier', () => {
    expect(ProjectConfigSchema.safeParse({ defaults: { fs_scope: 'everything' } }).success).toBe(
      false,
    );
  });

  it('accepts empty configs (every field optional)', () => {
    expect(GlobalConfigSchema.safeParse({}).success).toBe(true);
    expect(ProjectConfigSchema.safeParse({}).success).toBe(true);
  });

  it('accepts the media_job poll/deadline defaults; rejects non-positive (1.AG/ADR-0045 §7)', () => {
    expect(
      ProjectConfigSchema.safeParse({
        defaults: {
          media_job_poll_initial_ms: 5000,
          media_job_poll_max_ms: 30000,
          media_job_deadline_ms: 1_800_000,
        },
      }).success,
    ).toBe(true);
    expect(
      ProjectConfigSchema.safeParse({ defaults: { media_job_poll_initial_ms: 0 } }).success,
    ).toBe(false); // positiveInt rejects 0
    expect(ProjectConfigSchema.safeParse({ defaults: { media_job_deadline_ms: -1 } }).success).toBe(
      false,
    );
    expect(
      ProjectConfigSchema.safeParse({ defaults: { media_job_poll_max_ms: 1.5 } }).success,
    ).toBe(false); // fractional rejected
  });

  it('rejects media_job_poll_max_ms < media_job_poll_initial_ms (cross-field refine)', () => {
    expect(
      ProjectConfigSchema.safeParse({
        defaults: { media_job_poll_initial_ms: 30000, media_job_poll_max_ms: 5000 },
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown/typo config key (strict — ADR-0023 parity)', () => {
    expect(GlobalConfigSchema.safeParse({ updatechannel: 'stable' }).success).toBe(false); // top-level typo
    expect(
      GlobalConfigSchema.safeParse({ preferences: { theme: 'dark', themer: 'x' } }).success,
    ).toBe(false); // nested typo
    expect(ProjectConfigSchema.safeParse({ varaibles: { a: '1' } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ defaults: { modell: 'x' } }).success).toBe(false); // nested defaults typo
    expect(
      ProjectConfigSchema.safeParse({ chat: { default_model: 'm', maxx_messages: 1 } }).success,
    ).toBe(false); // [chat] typo
  });

  it('accepts an http MCP registration with a url', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'remote', transport: 'http', url: 'http://localhost:4000' }],
      }).success,
    ).toBe(true);
  });

  it('enforces transport-specific required fields on MCP registrations', () => {
    expect(
      GlobalConfigSchema.safeParse({ mcp_servers: [{ name: 'x', transport: 'stdio' }] }).success,
    ).toBe(false); // stdio needs command
    expect(
      GlobalConfigSchema.safeParse({ mcp_servers: [{ name: 'x', transport: 'http' }] }).success,
    ).toBe(false); // http needs url
  });

  it('accepts `allow_local_endpoint` on a network MCP registration (ADR-0053 §3)', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [
          {
            name: 'local',
            transport: 'http',
            url: 'http://localhost:4000/mcp',
            allow_local_endpoint: true,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects `env` on EVERY network MCP registration (env is injected only into a stdio child — fail-closed)', () => {
    // Mirrors the inline `McpServerRefSchema` guard for http AND websocket: a committed network registration
    // can't carry a dead `env` whose `{{secrets.*}}` would be silently discarded.
    for (const net of [
      { transport: 'http', url: 'https://docs.example/mcp' },
      { transport: 'websocket', url: 'wss://docs.example/ws' },
    ] as const) {
      expect(
        GlobalConfigSchema.safeParse({
          mcp_servers: [{ name: 'docs', ...net, env: { TOKEN: 'x' } }],
        }).success,
      ).toBe(false);
    }
    // env on a stdio registration is still accepted.
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'npx', env: { TOKEN: 'x' } }],
      }).success,
    ).toBe(true);
  });

  it('rejects the stdio-only fields `command`/`args` on a network MCP registration (symmetric with the inline schema)', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'docs', transport: 'http', url: 'https://h/mcp', command: 'npx' }],
      }).success,
    ).toBe(false);
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'docs', transport: 'websocket', url: 'wss://h/ws', args: ['--x'] }],
      }).success,
    ).toBe(false);
  });

  it('rejects a stray `url` on a stdio MCP registration (network-only — matches the inline ref schema)', () => {
    // The inline `McpServerRefSchema` rejects a url on stdio; the registration schema must agree so a committed
    // config can't carry a mis-declared stdio server (its scheme is irrelevant — its mere presence is the error).
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'fs', transport: 'stdio', command: 'npx', url: 'https://host/mcp' }],
      }).success,
    ).toBe(false);
  });

  it('rejects `allow_local_endpoint` on a stdio MCP registration (network-only — matches the inline ref schema)', () => {
    // The inline `McpServerRefSchema` (agent.ts) rejects the network-only flag on stdio; the registration
    // schema must agree, so a committed config can't carry a dead opt-in that an equivalent inline entry refuses.
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [
          { name: 'fs', transport: 'stdio', command: 'npx', allow_local_endpoint: true },
        ],
      }).success,
    ).toBe(false);
  });

  it('accepts the deprecated `sse` alias on a registration (symmetric with the inline agent schema, ADR-0052 §5)', () => {
    // `sse` is a deprecated alias of `http` (same http(s) url) — a `[[mcp_servers]]` registration accepts it
    // just like an inline `agent.mcp_servers` entry, so a server can be registered once and `ref`-reused.
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'legacy', transport: 'sse', url: 'https://host/sse' }],
      }).success,
    ).toBe(true);
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'legacy', transport: 'sse', url: 'wss://host/sse' }],
      }).success,
    ).toBe(false); // sse → http(s), not ws(s)
  });

  it('accepts a `websocket` MCP registration with a ws(s) url, rejecting a non-ws scheme (ADR-0052 §5)', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'live', transport: 'websocket', url: 'wss://host/mcp' }],
      }).success,
    ).toBe(true);
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'live', transport: 'websocket', url: 'https://host/mcp' }],
      }).success,
    ).toBe(false); // websocket → ws(s), not http(s)
    expect(
      GlobalConfigSchema.safeParse({ mcp_servers: [{ name: 'live', transport: 'websocket' }] })
        .success,
    ).toBe(false); // websocket needs url
  });

  it('accepts project-scoped MCP registrations (merge with global)', () => {
    expect(
      ProjectConfigSchema.safeParse({
        mcp_servers: [{ name: 'local-fs', transport: 'stdio', command: 'npx' }],
      }).success,
    ).toBe(true);
  });

  it('rejects a malformed url in an http MCP registration', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'r', transport: 'http', url: 'not-a-url' }],
      }).success,
    ).toBe(false);
  });

  it('rejects an unsafe url scheme in an http MCP registration (SSRF guard)', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'r', transport: 'http', url: 'file:///etc/passwd' }],
      }).success,
    ).toBe(false);
  });

  it('rejects a url that embeds credentials in an http MCP registration', () => {
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'r', transport: 'http', url: 'https://user:pass@host' }],
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown/typo key in an MCP registration (strict — ADR-0033)', () => {
    // `autostrat` is a typo for `autostart`; McpServerRegistrationSchema.strict() rejects it
    // rather than silently dropping it (config files are strict per ADR-0033).
    expect(
      GlobalConfigSchema.safeParse({
        mcp_servers: [{ name: 'x', transport: 'stdio', command: 'npx', autostrat: true }],
      }).success,
    ).toBe(false);
  });

  it('accepts defaults.max_tokens_estimate (ADR-0028 pre-egress estimate)', () => {
    expect(
      ProjectConfigSchema.safeParse({ defaults: { model: 'gpt-4o', max_tokens_estimate: 4096 } })
        .success,
    ).toBe(true);
    // It is a positive integer.
    expect(ProjectConfigSchema.safeParse({ defaults: { max_tokens_estimate: 0 } }).success).toBe(
      false,
    );
  });

  it('accepts defaults.media_cost_estimate (1.AF/D17 per-modality unit counts) and rejects bad shapes', () => {
    expect(
      ProjectConfigSchema.safeParse({
        defaults: { media_cost_estimate: { image: 2, audio: 60, video: 10 } },
      }).success,
    ).toBe(true);
    // A partial subset is fine (only the declared modalities).
    expect(
      ProjectConfigSchema.safeParse({ defaults: { media_cost_estimate: { image: 1 } } }).success,
    ).toBe(true);
    // Non-negative integers — a negative count is rejected.
    expect(
      ProjectConfigSchema.safeParse({ defaults: { media_cost_estimate: { image: -1 } } }).success,
    ).toBe(false);
    // Strict: `document` is not a billed output modality (no such key).
    expect(
      ProjectConfigSchema.safeParse({ defaults: { media_cost_estimate: { document: 1 } } }).success,
    ).toBe(false);
  });

  it('accepts a [chat] block (agent-session defaults) and rejects a bad on_exceed', () => {
    expect(
      ProjectConfigSchema.safeParse({
        chat: {
          default_model: 'claude-sonnet-4-6',
          fs_scope: 'sandboxed',
          max_turns: 50,
          max_messages: 200,
          max_cost_microcents: 5000000,
          on_exceed: 'pause_for_approval',
        },
      }).success,
    ).toBe(true);
    expect(ProjectConfigSchema.safeParse({ chat: { on_exceed: 'explode' } }).success).toBe(false);
    // 0 = unbounded here (nonNegativeInt) — deliberately unlike the workflow budget's positiveInt.
    expect(ProjectConfigSchema.safeParse({ chat: { max_cost_microcents: 0 } }).success).toBe(true);
    // [chat].max_tokens (MVP-A7) is a positive cap: 0 would mean nothing.
    expect(ProjectConfigSchema.safeParse({ chat: { max_tokens: 4000 } }).success).toBe(true);
    expect(ProjectConfigSchema.safeParse({ chat: { max_tokens: 0 } }).success).toBe(false);
  });

  it('preserves absent and empty filesystem selectors and admits relative selectors (ADR-0105)', () => {
    expect(ProjectConfigSchema.parse({ chat: {} }).chat?.extra_roots).toBeUndefined();
    expect(ProjectConfigSchema.parse({ chat: { extra_roots: [] } }).chat?.extra_roots).toEqual([]);
    const selectors = ['../shared', 'nested/assets'];
    expect(
      ProjectConfigSchema.parse({ chat: { extra_roots: selectors } }).chat?.extra_roots,
    ).toEqual(selectors);
  });

  it('bounds filesystem selectors to 16 entries and 4096 characters per entry (ADR-0105)', () => {
    const atLimit = Array.from({ length: 16 }, () => 'x'.repeat(4096));
    expect(ProjectConfigSchema.safeParse({ chat: { extra_roots: atLimit } }).success).toBe(true);
    expect(
      ProjectConfigSchema.safeParse({ chat: { extra_roots: [...atLimit, 'one-more'] } }).success,
    ).toBe(false);
    expect(
      ProjectConfigSchema.safeParse({ chat: { extra_roots: ['x'.repeat(4097)] } }).success,
    ).toBe(false);
  });

  it.each([null, '../shared', {}, [null], [1], [''], [' \t\n']])(
    'rejects malformed filesystem selectors: %j (ADR-0105)',
    (extra_roots) => {
      expect(ProjectConfigSchema.safeParse({ chat: { extra_roots } }).success).toBe(false);
    },
  );

  it('refuses filesystem roots in global config at every plausible location (ADR-0105)', () => {
    for (const config of [
      { extra_roots: ['/outside'] },
      { preferences: { extra_roots: ['/outside'] } },
      { chat: { extra_roots: ['/outside'] } },
    ]) {
      expect(GlobalConfigSchema.safeParse(config).success).toBe(false);
    }
  });

  it('accepts [chat].max_turns (the hard turn cap → SessionDeps.maxTurns) as a positive int only', () => {
    // max_turns is the surface-mapped hard session turn cap, DISTINCT from max_messages (history-trim).
    expect(ProjectConfigSchema.safeParse({ chat: { max_turns: 10 } }).success).toBe(true);
    // positiveInt rejects 0 and negatives here at the config layer; only an ABSENT max_turns falls
    // back to the engine default downstream (0 never reaches the engine's `<= 0 ⇒ default` arm).
    expect(ProjectConfigSchema.safeParse({ chat: { max_turns: 0 } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ chat: { max_turns: -1 } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ chat: { max_turns: 1.5 } }).success).toBe(false);
    // .strict() still rejects an unknown/typo key alongside the new field.
    expect(ProjectConfigSchema.safeParse({ chat: { max_turns: 10, max_turn: 5 } }).success).toBe(
      false,
    );
  });

  it('accepts [chat].auto_compact + compact_threshold, bounding the threshold to (0, 1] (ADR-0062)', () => {
    expect(
      ProjectConfigSchema.safeParse({ chat: { auto_compact: false, compact_threshold: 0.9 } })
        .success,
    ).toBe(true);
    // A fraction in (0, 1]: 1 (compact only at the very edge) is allowed; 0 and >1 are not; a non-bool
    // auto_compact is rejected. Absent ⇒ the engine defaults (true / 0.8) apply downstream.
    expect(ProjectConfigSchema.safeParse({ chat: { compact_threshold: 1 } }).success).toBe(true);
    expect(ProjectConfigSchema.safeParse({ chat: { compact_threshold: 0 } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ chat: { compact_threshold: 1.5 } }).success).toBe(false);
    expect(ProjectConfigSchema.safeParse({ chat: { auto_compact: 'yes' } }).success).toBe(false);
  });

  it('accepts [chat].allowed_commands / allowed_command_globs (the `!`-shell allowlist — ADR-0061)', () => {
    expect(
      ProjectConfigSchema.safeParse({
        chat: { allowed_commands: ['git status', 'ls -la'], allowed_command_globs: ['git *'] },
      }).success,
    ).toBe(true);
    // Absent ⇒ `!`-shell disabled (secure-by-default) — a bare [chat] is still valid.
    expect(ProjectConfigSchema.safeParse({ chat: {} }).success).toBe(true);
    // An empty-string entry is rejected (nonEmptyString) — an empty allowlist entry can never match.
    expect(ProjectConfigSchema.safeParse({ chat: { allowed_commands: [''] } }).success).toBe(false);
    // A non-array is rejected.
    expect(
      ProjectConfigSchema.safeParse({ chat: { allowed_commands: 'git status' } }).success,
    ).toBe(false);
  });

  it('bounds the four chat limits and rejects a breach instead of clamping it (ADR-0136 §1)', () => {
    const limits = {
      max_turns: 1000,
      max_tool_turns: 256,
      checkpoint_tool_turns: 1,
      max_tool_corrections: 0,
    };
    expect(ProjectConfigSchema.safeParse({ chat: limits }).success).toBe(true);
    // The same keys are the operator's base in the global `[preferences]`.
    expect(GlobalConfigSchema.safeParse({ preferences: limits }).success).toBe(true);
    for (const [key, bad] of [
      ['max_turns', 1001],
      ['max_turns', 0],
      ['max_tool_turns', 257],
      ['max_tool_turns', 0],
      ['checkpoint_tool_turns', 257],
      ['checkpoint_tool_turns', 0],
      ['max_tool_corrections', 11],
      ['max_tool_corrections', -1],
      ['max_tool_corrections', 1.5],
    ] as const) {
      expect(ProjectConfigSchema.safeParse({ chat: { [key]: bad } }).success, `${key}=${bad}`).toBe(
        false,
      );
      expect(
        GlobalConfigSchema.safeParse({ preferences: { [key]: bad } }).success,
        `[preferences] ${key}=${bad}`,
      ).toBe(false);
    }
  });

  it('publishes the limits as data the schema reads (one source for loader, engine and docs)', () => {
    expect(CHAT_LIMITS).toEqual({
      checkpoint_tool_turns: { min: 1, max: 256, default: undefined, suggested: 32 },
      max_tool_turns: { min: 1, max: 256, default: undefined, suggested: 16 },
      max_tool_corrections: { min: 0, max: 10, default: 3 },
      max_turns: { min: 1, max: 1000, default: undefined, suggested: 50 },
    });
    expect(isChatLimitInBounds('max_turns', 1000)).toBe(true);
    expect(isChatLimitInBounds('max_turns', 1001)).toBe(false);
    expect(isChatLimitInBounds('max_tool_corrections', 0)).toBe(true);
    expect(isChatLimitInBounds('max_tool_turns', 2.5)).toBe(false);
  });

  it('refuses an allowed_commands entry that is not a command line (ADR-0118 §3)', () => {
    // A quote left open used to be a silent non-match; it is a loud strict-config error now.
    const open = ProjectConfigSchema.safeParse({ chat: { allowed_commands: ['echo "a b'] } });
    expect(open.success).toBe(false);
    // A whitespace-only entry has no token and can never match.
    expect(ProjectConfigSchema.safeParse({ chat: { allowed_commands: ['   '] } }).success).toBe(
      false,
    );
    // A balanced quote is fine, and the diagnostic is a fixed string that never echoes the rejected entry.
    expect(
      ProjectConfigSchema.safeParse({ chat: { allowed_commands: ['echo "a b"'] } }).success,
    ).toBe(true);
    if (!open.success) expect(JSON.stringify(open.error.issues)).not.toContain('a b');
    // Globs are not command lines: they stay free text.
    expect(
      ProjectConfigSchema.safeParse({ chat: { allowed_command_globs: ['git "*'] } }).success,
    ).toBe(true);
  });
});

describe('McpServerRegistration — connect_timeout_ms (ADR-0088 §1.4)', () => {
  it('shares the inline form’s ceiling, so `ref` is not a way around it', () => {
    // The registration and the inline `McpServerRef` use the SAME schema deliberately: a registration that
    // accepted a value the inline form refuses would turn a by-name `ref` into a bypass of the ceiling.
    const reg = (ms: number): unknown => ({
      name: 'gh',
      transport: 'stdio',
      command: 'npx',
      connect_timeout_ms: ms,
    });
    expect(McpServerRegistrationSchema.safeParse(reg(MCP_CONNECT_TIMEOUT_CEILING_MS)).success).toBe(
      true,
    );
    expect(
      McpServerRegistrationSchema.safeParse(reg(MCP_CONNECT_TIMEOUT_CEILING_MS + 1)).success,
    ).toBe(false);
  });
});
