import {
  McpNetworkAuthSchema,
  permitsMcpNetworkBearer,
  type McpNetworkAuth,
} from './mcp-registration.js';

import { z } from 'zod';

import {
  URL_HAS_CREDENTIALS,
  authoredUrl,
  chatLimit,
  findDuplicates,
  jsonSchemaMetadataSchema,
  kebabIdSchema,
  nonEmptyString,
  positiveInt,
  temperatureSchema,
} from './common.js';
import {
  isReservedProviderId,
  LLM_PROVIDERS,
  PROVIDER_ID_PATTERN,
  MCP_CONNECT_TIMEOUT_CEILING_MS,
  REASONING_EFFORTS,
  RETRYABLE_ERROR_CODES,
} from './constants.js';
import { validateDeclaredEnv } from './declared-env.js';
import { isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE } from './provider-model-id.js';
import { SessionContextLiteralsSchema } from './session-context-data.js';

/**
 * Agent schema (agent-yaml-spec.md). An agent is a named, reusable LLM
 * configuration: model, provider, system prompt, generation params, tools, and
 * resilience (retry + multi-provider fallback). Validated by `AgentSchema`.
 *
 * Agents never contain API keys — provider credentials resolve from the secret
 * store at call time and are never schema-representable.
 *
 * Every authored object is `.strict()`: an unknown or mistyped key is a validation
 * error, not a silently stripped field (ADR-0023).
 */

/** Shared admission bound for authored and durable fallback destinations. */
export const MAX_MODEL_FALLBACKS = 64;
export const BuiltInProviderSchema = z.enum(LLM_PROVIDERS);

/** Keep the adapter on the same pattern and reserved namespaces
 * as ProviderIdentitySchema. Its Zod 4 form is shipped in the pinned
 * catalog validator. provider-definition.test.ts exercises both. */
export const ProviderSchema = z
  .string()
  .regex(PROVIDER_ID_PATTERN, 'Use 2–32 lowercase ASCII letters, digits or hyphens.')
  .refine((id) => !isReservedProviderId(id), 'Choose an ID outside the reserved namespaces.');

/** Backoff curve for `retry` and for engine-side retry config. */
export const BackoffStrategySchema = z.enum(['linear', 'exponential']);
export type BackoffStrategy = z.infer<typeof BackoffStrategySchema>;

/**
 * A node's transient-failure **retry budget**, applied by the engine ABOVE the provider fallback chain
 * ([ADR-0040](../decisions/0040-node-retry-budget-above-the-chain.md)): on a retryable failure the *whole node*
 * is re-dispatched up to `max` **total attempts** (the initial attempt counts), with `backoff` over a
 * `backoff_ms` base. **Not** the within-chain same-model retry it once configured (ADR-0038, amended). On an
 * `agent` node this also defaults the agent's value (`node.retry ?? agent.retry`).
 */
export const RetrySchema = z
  .object({
    /** Total attempts, including the first (`max: 3` ⇒ the initial attempt + up to 2 re-dispatches). */
    max: positiveInt,
    /** How the inter-attempt delay grows: `linear` (`base * n`) or `exponential` (`base * 2^(n-1)`). */
    backoff: BackoffStrategySchema,
    /** The backoff base delay in ms the strategy scales; the engine defaults it when omitted (ADR-0040 A.3). */
    backoff_ms: positiveInt.optional(),
    /**
     * Restrict which retryable failures consume the budget — restricted to the retryable subset
     * ({@link RETRYABLE_ERROR_CODES}), so a non-retryable code (e.g. `tool_denied`) is rejected at parse
     * (ADR-0040 A.4), never a silent no-op. Omitted ⇒ any `retryable` failure is retried.
     */
    retry_on: z.array(z.enum(RETRYABLE_ERROR_CODES)).min(1).optional(),
  })
  .strict();
export type Retry = z.infer<typeof RetrySchema>;

/**
 * Transport for an agent-declared MCP server (mcp-integration.md), reconciled to the current MCP spec
 * ([ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5): `http` is the
 * **Streamable HTTP** transport (the SDK's `StreamableHTTPClientTransport`); `sse` is a **deprecated alias**
 * of `http` (the legacy HTTP+SSE transport, accepted for older servers). Both schemas (this + the config
 * `McpServerRegistrationSchema`) converge on `stdio | http | websocket`.
 */
export const McpTransportSchema = z.enum(['stdio', 'http', 'websocket', 'sse']);

/** The inline connection fields a by-name `ref` must NOT carry (the registration provides them). */
const INLINE_CONNECTION_FIELDS = [
  'id',
  'transport',
  'command',
  'args',
  'env',
  'url',
  'allow_local_endpoint',
  'auth',
  // `connect_timeout_ms` is a CONNECTION property, not a preference, so it belongs here rather than beside
  // `tools_allowlist` ([ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §1.4). Listing it means no
  // precedence rule is needed: the registration owns the connection, and an inline override alongside a `ref`
  // is refused at parse rather than resolved by a rule a reader would have to look up.
  'connect_timeout_ms',
] as const;

/**
 * An authored MCP connect deadline in milliseconds — a positive integer, at most
 * {@link MCP_CONNECT_TIMEOUT_CEILING_MS} ([ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §1.4).
 *
 * Shared by `McpServerRefSchema` (inline) and `McpServerRegistrationSchema` (config) so the two forms cannot
 * drift — a registration that accepted a value the inline form refuses would make `ref` a way around the
 * ceiling.
 */
export const McpConnectTimeoutSchema = z
  .number()
  .int()
  .positive()
  .max(
    MCP_CONNECT_TIMEOUT_CEILING_MS,
    `connect_timeout_ms must be at most ${MCP_CONNECT_TIMEOUT_CEILING_MS} ms`,
  );

/** The authored shape `McpServerRefSchema.superRefine` validates (every field optional pre-refinement). */
interface McpServerRefDraft {
  id?: string | undefined;
  transport?: 'stdio' | 'http' | 'websocket' | 'sse' | undefined;
  command?: string | undefined;
  args?: readonly string[] | undefined;
  env?: Record<string, string> | undefined;
  url?: string | undefined;
  allow_local_endpoint?: boolean | undefined;
  auth?: McpNetworkAuth | undefined;
  connect_timeout_ms?: number | undefined;
  ref?: string | undefined;
  tools_allowlist?: readonly string[] | undefined;
}

/** The by-name `ref` form: identity + connection come from the registration, so NO inline field may accompany it. */
function validateRefForm(ref: McpServerRefDraft, ctx: z.RefinementCtx): void {
  for (const field of INLINE_CONNECTION_FIELDS) {
    if (ref[field] !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `'${field}' is not allowed with 'ref' — the [[mcp_servers]] registration provides it`,
        path: [field],
      });
    }
  }
}

/** Inline `stdio`: needs a `command`, and rejects the network-only `url` / `allow_local_endpoint` (secure-by-default). */
function validateStdioFields(ref: McpServerRefDraft, ctx: z.RefinementCtx): void {
  validateDeclaredEnv(ref.env, ctx);
  if (!ref.command) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "command is required for the 'stdio' transport",
      path: ['command'],
    });
  }
  if (ref.url !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "url is not used by the 'stdio' transport",
      path: ['url'],
    });
  }
  if (ref.allow_local_endpoint !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "allow_local_endpoint is not used by the 'stdio' transport (network transports only)",
      path: ['allow_local_endpoint'],
    });
  }
}

/** Inline network (`http`/`sse`/`websocket`): needs a `url` (scheme-checked, credential-free), and rejects the
 *  stdio-only fields `command`/`args`/`env` — a network transport spawns no child, so they are inert; rejecting
 *  them keeps the schema strict + symmetric with the stdio branch and keeps `serverFingerprint` clean. */
function validateNetworkFields(ref: McpServerRefDraft, ctx: z.RefinementCtx): void {
  if (!ref.url) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `url is required for the '${ref.transport ?? '?'}' transport`,
      path: ['url'],
    });
  }
  for (const field of ['command', 'args', 'env'] as const) {
    if (ref[field] !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${field} is not used by a network transport — it applies only to a stdio server process${field === 'env' ? ' (network header-auth is a follow-up)' : ''}`,
        path: [field],
      });
    }
  }
  if (ref.url !== undefined) {
    // Per-transport scheme: `websocket` is WS(S); `http`/`sse` are HTTP(S). Also blocks file:/javascript:/etc.
    const schemeOk =
      ref.transport === 'websocket' ? /^wss?:\/\//i.test(ref.url) : /^https?:\/\//i.test(ref.url);
    if (!schemeOk) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `url scheme is invalid for the '${ref.transport ?? '?'}' transport (http/sse → http(s), websocket → ws(s))`,
        path: ['url'],
      });
    }
    if (URL_HAS_CREDENTIALS.test(ref.url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'url must not embed credentials (user:pass@…) — use env/keychain auth',
        path: ['url'],
      });
    }
  }
}

/**
 * A reference to an MCP server an agent consumes (`McpServerRef`) — one of two mutually-exclusive forms
 * ([ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5):
 *
 * - **Inline**: a self-contained `{ id, transport, … }` where the transport dictates the required connection
 *   field — `stdio` needs a `command`; `http`/`sse`/`websocket` need a `url`.
 * - **By-name `ref`**: `{ ref: <registration-name>, tools_allowlist? }` — identity AND connection come from a
 *   config `[[mcp_servers]]` registration (config.ts), so the inline `id`/`transport`/`command`/`url`/`env`
 *   fields are forbidden (the registration provides them). This realizes "register once, reference from many
 *   agents"; the host resolves the `ref` against the merged config at connect time.
 *
 * Enforced at the contract boundary so a mis-declared server is rejected at parse time, not at engine connect time.
 */
export const McpServerRefSchema = z
  .object({
    id: kebabIdSchema.optional(),
    transport: McpTransportSchema.optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    url: authoredUrl.optional(),
    // Opt into a private/loopback network endpoint (ADR-0053 §3), scoped to the declared host:port — relaxes the
    // SSRF range-block AND permits plaintext for THAT local endpoint only. Network transports only.
    allow_local_endpoint: z.boolean().optional(),
    auth: McpNetworkAuthSchema.optional(),
    // Raise this server's connect deadline (ADR-0088 §1.4) — every transport, not just stdio: a network server
    // behind a cold container can be slow too. Absent ⇒ the per-transport default.
    connect_timeout_ms: McpConnectTimeoutSchema.optional(),
    ref: nonEmptyString.optional(),
    // A declared allowlist must name at least one tool — an empty `[]` would silently grant the agent ZERO tools
    // from that server (a footgun); OMIT the field to admit all discovered tools.
    tools_allowlist: z
      .array(nonEmptyString)
      .min(1, 'tools_allowlist must name at least one tool (omit it to admit all)')
      .optional(),
  })
  .strict()
  .superRefine((ref, ctx) => {
    // By-name `ref` vs inline are mutually exclusive; each form has its own validator (kept small for clarity).
    if (ref.ref !== undefined) {
      validateRefForm(ref, ctx);
      return;
    }
    // The inline form: `id` + `transport` are required (a `ref` is the only way to omit them).
    if (ref.id === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "an inline server requires 'id' (or use 'ref' to reference a [[mcp_servers]] registration)",
        path: ['id'],
      });
    }
    if (ref.transport === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "an inline server requires 'transport' (or use 'ref')",
        path: ['transport'],
      });
      return; // the per-transport checks need a transport
    }
    if (
      ref.auth !== undefined &&
      !permitsMcpNetworkBearer(ref.transport, ref.url, ref.allow_local_endpoint)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['auth'],
        message: 'Bearer authentication requires a public HTTPS HTTP or SSE endpoint.',
      });
    if (ref.transport === 'stdio') validateStdioFields(ref, ctx);
    else validateNetworkFields(ref, ctx);
  });
export type McpServerRef = z.infer<typeof McpServerRefSchema>;

/**
 * Conversational memory policy. Modeled as a discriminated union so that the retention
 * depth (`window_size`) is required exactly when `type` is `window` (agent-yaml-spec.md):
 * `none`/`summary` carry no depth; `window` must specify one.
 */
export const MemorySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('summary') }).strict(),
  z.object({ type: z.literal('window'), window_size: positiveInt }).strict(),
]);
export type Memory = z.infer<typeof MemorySchema>;

/** One ordered alternate tried after the primary model is exhausted. */
export const FallbackChainEntrySchema = z
  .object({
    model: nonEmptyString,
    provider: ProviderSchema,
    max_attempts: positiveInt,
  })
  .strict();
export type FallbackChainEntry = z.infer<typeof FallbackChainEntrySchema>;

/**
 * Frozen session snapshots retain the structural admission contract they were written under.
 * New authored fallback uniqueness is intentionally applied only by AgentSchema below; history
 * must preserve old ordered entries and their attempt budgets, not deduplicate or reject them.
 */
export const AgentSnapshotSchema = z
  .object({
    id: kebabIdSchema,
    name: z.string().optional(),
    description: z.string().optional(),
    model: nonEmptyString,
    provider: ProviderSchema,
    system_prompt: nonEmptyString,
    session_context: SessionContextLiteralsSchema.optional(),
    temperature: temperatureSchema.optional(), // provider-agnostic [0, 2] (common.ts)
    max_tokens: positiveInt.optional(),
    // Normalized reasoning-effort tier (ADR-0066) — off/low/medium/high/max. Threaded into each turn's
    // `LlmRequest.reasoningEffort`; the adapter maps it to the provider's native tier control. Absent ⇒ the
    // `[chat].reasoning_effort` config default, else the provider default. Only sent to a reasoning-capable model.
    reasoning_effort: z.enum(REASONING_EFFORTS).optional(),
    // Optional agent-level JSON-Schema metadata (agent-yaml-spec.md) — the engine validates
    // turn I/O against these when present; absent on most agents.
    input_schema: jsonSchemaMetadataSchema.optional(),
    output_schema: jsonSchemaMetadataSchema.optional(),
    tools: z.array(nonEmptyString).optional(),
    mcp_servers: z.array(McpServerRefSchema).optional(),
    memory: MemorySchema.optional(),
    limits: z
      .object({
        max_turns: chatLimit('max_turns').optional(),
        max_tool_turns: chatLimit('max_tool_turns').optional(),
        checkpoint_tool_turns: chatLimit('checkpoint_tool_turns').optional(),
      })
      .strict()
      .optional(),
    retry: RetrySchema.optional(),
    fallback_chain: z.array(FallbackChainEntrySchema).max(MAX_MODEL_FALLBACKS).optional(),
  })
  .strict()
  .superRefine((agent, ctx) => {
    // MCP server identities must be unique within an agent (they namespace the registered tools). The identity
    // here is the EXACT inline `id` or by-name `ref` registration name. This catches the common exact-duplicate
    // case at parse; a host-side *sanitization* collision (two distinct free-form registration names that map to
    // the same namespace segment, e.g. `a.b` and `a b`) is NOT visible to the schema and is caught fail-loud at
    // discovery instead (ADR-0052 §4 — the manager's duplicate-id/collision guards). (The `superRefine` on each
    // ref guarantees exactly one of `ref`/`id` is present; the filter only narrows the type for TS.)
    const ids = (agent.mcp_servers ?? [])
      .map((server) => server.ref ?? server.id)
      .filter((identity): identity is string => identity !== undefined);
    const duplicates = findDuplicates(ids);
    if (duplicates.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'duplicate mcp_servers identity',
        path: ['mcp_servers'],
      });
    }
  });
/** A reusable agent definition (`.agent.yaml` or an inline `agents:` entry). */
export const AgentSchema = AgentSnapshotSchema.superRefine((agent, ctx) => {
  if (!isExactUpstreamModelId(agent.model)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['model'],
      message: UPSTREAM_MODEL_ID_MESSAGE,
    });
  }
  for (const [index, fallback] of (agent.fallback_chain ?? []).entries()) {
    if (!isExactUpstreamModelId(fallback.model)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fallback_chain', index, 'model'],
        message: UPSTREAM_MODEL_ID_MESSAGE,
      });
    }
  }
  // Identity is the model/provider pair within the fallback list, not the attempt count.
  // Equality with the primary is permitted; tuple encoding avoids delimiter collisions.
  const fallbacks = (agent.fallback_chain ?? []).map(({ model, provider }) =>
    JSON.stringify([model, provider]),
  );
  if (findDuplicates(fallbacks).length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fallback_chain'],
      message: 'duplicate fallback_chain model/provider pair(s)',
    });
  }
});
export type Agent = z.infer<typeof AgentSchema>;
