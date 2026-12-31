import { z } from 'zod';
import { normalizeChatHttpDomain } from './content.js';
import { isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE } from './provider-model-id.js';

import { McpConnectTimeoutSchema, ProviderSchema } from './agent.js';
import { McpNetworkAuthSchema, permitsMcpNetworkBearer } from './mcp-registration.js';
import {
  URL_HAS_CREDENTIALS,
  chatLimit,
  commandLineEntry,
  nonEmptyString,
  nonNegativeInt,
  positiveInt,
} from './common.js';
import { COMMAND_TIMEOUT_SECONDS, WEB_TURN_LIMITS, type WebTurnLimitKey } from './chat-limits.js';
import { DELEGATION_MAX_DEPTH } from './delegation.js';
import { ReviewerConfigSchema } from './reviewer.js';
import { validateDeclaredEnv } from './declared-env.js';
import { FS_ROOT_LIMITS } from './fs-root-limits.js';
import { foldPathComponent } from './fs-path-component.js';
import { OperatorNotesSchema } from './notes.js';
import { OperatorSkillsSchema } from './skills.js';
import { ReviewedModelDeploymentSchema } from './reviewed-model-deployment.js';
export { FS_ROOT_LIMITS } from './fs-root-limits.js';
import { CHAT_MODES, FS_SCOPE_TIERS, ON_EXCEED_ACTIONS, REASONING_EFFORTS } from './constants.js';

/**
 * Configuration schemas (config-spec.md). Validation only — no file IO. The global
 * `config.toml` and the per-project `project.toml` / `workspace.toml` are stable,
 * versioned, committed formats; the per-project layer overrides the global one.
 */

export const UpdateChannelSchema = z.enum(['stable', 'beta']);

/** Filesystem permission tier (built-in-tools.md) — derived from the shared tier vocabulary. */
export const FsScopeSchema = z.enum(FS_SCOPE_TIERS);

/**
 * Only operator defaults may select `auto` or `accept-edits`. Both dispatch `fs_write` without a review
 * card (ADR-0130 §3), so a committed repository file must not be able to start a chat in either one —
 * repository defaults deny or prompt for governed actions.
 */
export const ChatModeSchema = z.enum(CHAT_MODES);
export const RepositoryChatModeSchema = ChatModeSchema.exclude(['auto', 'accept-edits']);

/** A registered network MCP server must use http(s) (`http`) or ws(s) (`websocket`) — never file:/javascript:/etc. */
const SAFE_HTTP_URL = /^https?:\/\//i;
const SAFE_WS_URL = /^wss?:\/\//i;

/** The authored shape `McpServerRegistrationSchema.superRefine` validates (connection fields optional pre-refine). */
interface McpRegistrationDraft {
  name: string;
  transport: 'stdio' | 'http' | 'websocket' | 'sse';
  command?: string | undefined;
  args?: readonly string[] | undefined;
  autostart?: boolean | undefined;
  url?: string | undefined;
  env?: Record<string, string> | undefined;
  allow_local_endpoint?: boolean | undefined;
  connect_timeout_ms?: number | undefined;
}

/** `stdio` registration: needs a `command`; rejects the network-only `url` / `allow_local_endpoint` so a committed
 *  registration's contract matches the inline `McpServerRefSchema` (a dead flag would also skew `serverFingerprint`). */
function validateStdioRegistration(server: McpRegistrationDraft, ctx: z.RefinementCtx): void {
  // The same declared-environment rule the inline `mcp_servers` entry and `run_command` are held to
  // (ADR-0084 §4), reported the same echo-safe way: an env key's charset is unconstrained, and a `custom`
  // issue's message reaches a terminal on paths that do not sanitize.
  validateDeclaredEnv(server.env, ctx);
  if (!server.command) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "command is required for the 'stdio' transport",
      path: ['command'],
    });
  }
  if (server.url !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "url is not used by the 'stdio' transport",
      path: ['url'],
    });
  }
  if (server.allow_local_endpoint !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "allow_local_endpoint is not used by the 'stdio' transport (network transports only)",
      path: ['allow_local_endpoint'],
    });
  }
}

/** Network registration (`http`/`websocket`): needs a scheme-checked, credential-free `url`; rejects `env` (no child
 *  process to inject into — 2.R wires `env` ONLY into a stdio spawn; network Bearer authentication uses a separate auth field). */
function validateNetworkRegistration(server: McpRegistrationDraft, ctx: z.RefinementCtx): void {
  if (!server.url) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `url is required for the '${server.transport}' transport`,
      path: ['url'],
    });
  }
  // Reject the stdio-only fields `command`/`args`/`env` on a network registration — symmetric with the inline
  // `McpServerRefSchema`; a network transport spawns no child, so they are inert (and would skew the fingerprint).
  for (const field of ['command', 'args', 'env'] as const) {
    if (server[field] !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${field} is not used by a network transport — it applies only to a stdio server process`,
        path: [field],
      });
    }
  }
  if (server.url !== undefined) {
    const schemeOk =
      server.transport === 'websocket'
        ? SAFE_WS_URL.test(server.url)
        : SAFE_HTTP_URL.test(server.url);
    if (!schemeOk) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'url scheme is invalid (http → http(s), websocket → ws(s))',
        path: ['url'],
      });
    }
    if (URL_HAS_CREDENTIALS.test(server.url)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'url must not embed credentials (user:pass@…) — use env/keychain auth',
        params: { mcpUrlCredentials: true },
        path: ['url'],
      });
    }
  }
}

/**
 * An MCP server registration (`[[mcp_servers]]`). The transport dictates the required connection field:
 * `stdio` needs a `command`; `http` (Streamable HTTP) / `websocket` need a `url`; `sse` is the deprecated alias
 * of `http` (accepted for older servers, same `http(s)` url). Reconciled with the agent `McpServerRefSchema` to
 * one vocabulary — `stdio | http | websocket` (+ the `sse` alias)
 * ([ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5).
 */
export const McpServerRegistrationSchema = z
  .object({
    name: nonEmptyString,
    transport: z.enum(['stdio', 'http', 'websocket', 'sse']),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    autostart: z.boolean().optional(),
    disabled: z.boolean().optional(),
    auth: McpNetworkAuthSchema.optional(),
    url: z.string().url().optional(),
    env: z.record(z.string(), z.string()).optional(),
    // Opt into a private/loopback network endpoint (ADR-0053 §3) — see `McpServerRefSchema`. Network transports only.
    allow_local_endpoint: z.boolean().optional(),
    // Raise this server's connect deadline (ADR-0088 §1.4). The SAME schema the inline form uses, deliberately:
    // a registration that accepted a value the inline form refuses would make `ref` a way around the ceiling.
    connect_timeout_ms: McpConnectTimeoutSchema.optional(),
  })
  // .strict(): a typo in a committed MCP key (e.g. `autostrat`) fails loudly — strict config per ADR-0033 (which amends ADR-0023's config carve-out).
  .strict()
  .superRefine((server, ctx) => {
    if (
      server.auth !== undefined &&
      !permitsMcpNetworkBearer(server.transport, server.url, server.allow_local_endpoint)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['auth'],
        message: 'Bearer authentication requires a public HTTPS HTTP or SSE endpoint.',
      });
    if (server.transport === 'stdio') validateStdioRegistration(server, ctx);
    else validateNetworkRegistration(server, ctx);
  });
export type McpServerRegistration = z.infer<typeof McpServerRegistrationSchema>;

export const INSTRUCTION_DEFAULTS = Object.freeze({
  maxTokens: 8_000,
  maxFileTokens: 4_000,
  silentDriftLines: 40,
  reconfirmDays: 90,
});

const InstructionBudgetSchema = z.number().int().min(256).max(32_000);
const ExtraInstructionPathSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (path) =>
      !/[\\:\p{Cc}\p{Cf}]/u.test(path) &&
      path.split('/').every((part) => foldPathComponent(part) !== ''),
    'use a relative POSIX path with nonempty components',
  )
  .refine((path) => {
    const folded = path.split('/').map(foldPathComponent).join('/');
    return folded !== 'agents.md' && folded !== 'agents.local.md';
  }, 'the standard instruction filenames are loaded separately');

const OperatorInstructionsSchema = z
  .object({
    enabled: z.boolean().optional(),
    load_global: z.boolean().optional(),
    max_tokens: InstructionBudgetSchema.optional(),
    max_file_tokens: z.number().int().min(200).max(32_000).optional(),
    extra_files: z
      .array(ExtraInstructionPathSchema)
      .max(8)
      .refine(
        (paths) =>
          new Set(paths.map((path) => path.split('/').map(foldPathComponent).join('/'))).size ===
          paths.length,
        'instruction filenames must be distinct',
      )
      .optional(),
    silent_drift_lines: z.number().int().min(0).max(1_000).optional(),
    reconfirm_days: z.number().int().min(0).max(365).optional(),
  })
  .strict()
  .refine(
    ({ max_tokens, max_file_tokens }) =>
      max_file_tokens === undefined ||
      max_file_tokens <= (max_tokens ?? INSTRUCTION_DEFAULTS.maxTokens),
    { path: ['max_file_tokens'], message: 'max_file_tokens must not exceed max_tokens' },
  );

export const UNDO_DEFAULTS = Object.freeze({
  enabled: true,
  retentionDays: 14,
  maxSessionMb: 256,
  maxStoreMb: 1024,
});

export const UNDO_RETENTION_DAYS = Object.freeze({ min: 1, max: 90 });

const OperatorUndoSchema = z
  .object({
    enabled: z.boolean().optional(),
    retention_days: z
      .number()
      .int()
      .min(UNDO_RETENTION_DAYS.min)
      .max(UNDO_RETENTION_DAYS.max)
      .optional(),
    max_session_mb: z.number().int().min(16).max(2048).optional(),
    max_store_mb: z.number().int().min(64).max(16384).optional(),
  })
  .strict()
  .refine(
    ({ max_session_mb, max_store_mb }) =>
      (max_session_mb ?? UNDO_DEFAULTS.maxSessionMb) <= (max_store_mb ?? UNDO_DEFAULTS.maxStoreMb),
    { path: ['max_session_mb'], message: 'max_session_mb must not exceed max_store_mb' },
  );

/** `~/.relavium/config.toml` — global preferences + MCP registrations.
 *  `.strict()`: a typo in a committed config key fails loudly rather than being silently dropped —
 *  config files are strict too per ADR-0033 (which amends ADR-0023's config carve-out). */
/** Fraction of a known context window that triggers automatic compaction (ADR-0062, ADR-0191). */
export const DEFAULT_COMPACT_THRESHOLD = 0.8;
const CompactThresholdSchema = z.number().gt(0).lte(1);

// Validate the original count before canonical duplicates disappear (ADR-0112).
const ChatHttpDomainsSchema = z
  .array(z.string())
  .max(128)
  .transform((values, ctx) => {
    const names = new Set<string>();
    for (const [index, value] of values.entries()) {
      const name = normalizeChatHttpDomain(value);
      if (name === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index],
          message: 'Expected an exact public DNS hostname.',
        });
        return z.NEVER;
      }
      names.add(name);
    }
    return [...names];
  });

function webTurnLimit(key: WebTurnLimitKey) {
  const { min, max } = WEB_TURN_LIMITS[key];
  return z.number().int().min(min).max(max).optional();
}

export const GlobalConfigSchema = z
  .object({
    update_channel: UpdateChannelSchema.optional(),
    chat_http: z.object({ allowed_domains: ChatHttpDomainsSchema.optional() }).strict().optional(),
    instructions: OperatorInstructionsSchema.optional(),
    notes: OperatorNotesSchema.optional(),
    skills: OperatorSkillsSchema.optional(),
    undo: OperatorUndoSchema.optional(),
    /**
     * The model-metadata catalog ([ADR-0071](../../../docs/decisions/0071-models-dev-as-the-model-metadata-source.md) §4).
     *
     * Relavium ships a generated snapshot of models.dev — every price, ceiling and reasoning control, embedded in the
     * binary and answering **offline**. That is the whole design, and it is what makes the default here `false`.
     */
    catalog: z
      .object({
        /**
         * Refresh the catalog from models.dev automatically. **DEFAULT `false`, and deliberately.**
         *
         * A local-first tool that contacts a third party BY DEFAULT violates its own spirit even when the payload is
         * innocuous (CLAUDE.md rule 6) — so the standing background egress is opt-in, and the shipped snapshot is a
         * complete answer without it. [ADR-0068](../../../docs/decisions/0068-full-screen-tui-renderer-ink7-harness.md)
         * established the convention this follows: ship a new risk-bearing surface default-OFF, validate it, then
         * decide about flipping.
         *
         * `relavium models refresh` fetches regardless — an explicit command IS consent. That is what makes
         * default-OFF a livable default rather than a dead end: a user who wants current prices types one command.
         */
        auto_refresh: z.boolean().optional(),
        /** HTTPS catalog base. Changing the host keeps the trusted signing roots and channel. */
        mirror_url: z
          .string()
          .url()
          .max(512)
          .refine(
            (value) =>
              /^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/u.test(value) &&
              !/[\\\s\p{Cc}\p{Cf}]/u.test(value),
            'Use an HTTPS catalog address without credentials, a query or a fragment.',
          )
          .optional(),
      })
      .strict()
      .optional(),
    preferences: z
      .object({
        prompt_cache: z.enum(['auto', 'off']).optional(),
        confinement: z.enum(['auto', 'off']).optional(),
        command_isolation: z.enum(['standard', 'protected', 'isolated']).optional(),
        node_test_confinement: z.boolean().optional(),
        prompt_cache_ttl: z.enum(['5m', '1h']).optional(),
        auto_compact: z.boolean().optional(),
        compact_threshold: CompactThresholdSchema.optional(),
        default_mode: ChatModeSchema.optional(),
        default_mode_hint_shown: z.boolean().optional(),
        export_hint: z.boolean().optional(),
        // The version of the text of `auto`'s risks the operator accepted (ADR-0174 §3). Operator-only like every `[preferences]` key; written
        // only by the closed acceptance setter, never by a flag, an environment variable, a repository file, a tool or a model.
        auto_risks_accepted: z.number().int().min(1).optional(),
        // The longest a model's command runs in a chat session before it is stopped (ADR-0174 §3.6). Operator-only: a repository
        // never sets how long its own commands may run.
        command_timeout_seconds: z
          .number()
          .int()
          .min(COMMAND_TIMEOUT_SECONDS.min)
          .max(COMMAND_TIMEOUT_SECONDS.max)
          .optional(),
        default_model: z
          .string()
          .refine(isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE)
          .optional(),
        // The provider that serves `default_model`, PERSISTED at pick time (ADR-0059 — the provider is authoritative,
        // never re-inferred from the id). Written alongside `default_model` by the `/models` picker + the onboarding
        // wizard so a next-session chat over a live-discovered id whose spelling the prefix map cannot place (e.g.
        // `chatgpt-4o-latest`) still resolves its provider. Absent ⇒ fall back to prefix/catalog inference.
        default_provider: ProviderSchema.optional(),
        default_model_deployment: ReviewedModelDeploymentSchema.optional(),
        standard_env_key_consent: z
          .object({
            anthropic: z.literal('ANTHROPIC_API_KEY').optional(),
            openai: z.literal('OPENAI_API_KEY').optional(),
            gemini: z.literal('GEMINI_API_KEY').optional(),
            deepseek: z.literal('DEEPSEEK_API_KEY').optional(),
          })
          .strict()
          .optional(),
        keychain_unavailable_acknowledged: z.boolean().optional(),
        // Operator-owned onboarding state (ADR-0112; ADR-0146 §6, ruled 2026-11-24): the person SKIPPED the first-run provider setup, so the
        // Home does not open it by itself again (`/providers` and the keyless `Enter` still open it at any time). Written only by its own
        // closed setter (`prepareFirstRunSetupSkipped`); it records the skip, never anything the person typed.
        first_run_setup_skipped: z.boolean().optional(),
        // Explicit local authoring controls (ADR-0292). No repository layer.
        workflow_examples: z.boolean().optional(),
        workflow_rehearsal: z.boolean().optional(),
        workflow_comparison: z.boolean().optional(),
        // The historical theme string never opted an operator into a palette.
        theme: z.string().optional(),
        terminal_palette_v1: z.enum(['terminal', 'pastel-dark', 'pastel-light']).optional(),
        reduce_motion: z.boolean().optional(),
        // The GLOBAL default reasoning-effort tier (ADR-0066 §6) — the effort counterpart of `default_model`, the
        // write target of the `/models` picker's effort sub-step. Resolved BELOW project/workspace
        // `[chat].reasoning_effort` (config-spec.md), so a project override still wins; absent ⇒ the provider default.
        reasoning_effort: z.enum(REASONING_EFFORTS).optional(),
        // Full-screen alt-screen renderer (2.6.F, ADR-0068 §e). The DEFAULT is ON for an interactive TTY, so this key
        // is the durable OPT-OUT: `false` (like the `--no-alt-screen` flag) keeps the byte-identical INLINE renderer
        // (native scrollback + the emulator's own a11y), the screen-reader fallback; `true` forces it on. The flag
        // overrides this key; a non-TTY / machine (`--json`/CI) path ignores both and always renders inline.
        alt_screen: z.boolean().optional(),
        attention_bell: z.boolean().optional(),
        verify_scripts: z
          .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/u))
          .max(32)
          .optional(),
        // Terminal MOUSE reporting (DECSET 1002+1006) in the full-screen renderer (2.6.F, ADR-0068 §e). It is what
        // makes the wheel scroll the transcript and what lets Relavium run its OWN click-drag selection, since the
        // emulator forwards clicks to us instead of selecting. DEFAULT ON. `false` (like `--no-mouse`) turns it off
        // durably: the wheel stops scrolling (PgUp/PgDn/Ctrl+Home/Ctrl+End still page), in-app selection goes with it,
        // and the emulator's native selection works again. The flag overrides this key.
        // Ignored outside the alt screen — the inline renderer NEVER enables mouse reporting.
        mouse: z.boolean().optional(),
        // COPY-ON-SELECT (2.6.F Step 6e, ADR-0068 §e amendment): releasing a drag writes the selection to the system
        // clipboard over OSC 52. DEFAULT ON, matching every competing agent CLI. `false` keeps the highlight (and the
        // wheel) but never touches the clipboard — for anyone who does not want a stray drag clobbering what they
        // copied elsewhere. `/copy` still copies the whole transcript on demand. Meaningless without `mouse`, and
        // ignored when it is off: there is no selection to copy.
        copy_on_select: z.boolean().optional(),
        // The branded Home BANNER (2.6.F Step 5g, ADR-0068; meaning revised by ADR-0146 §1 and §3). `true` or ABSENT ⇒
        // the landing's block (wordmark, rail, taglines) on page 1 of the Home, in both states of the Home. `false` ⇒ the
        // one-line spaced wordmark in its place, whatever the Home holds. (Before MVP-11 an ABSENT key showed the banner
        // only while the Home was empty, and `false` meant never.) Cosmetic: it gates no feature.
        show_banner: z.boolean().optional(),
        // The operator's base for the four chat limits (ADR-0136 §1): what a repository's `[chat]` values may not exceed.
        // The three turn-count preferences are editable through the typed writer (ADR-0171).
        web_searches_per_turn: webTurnLimit('web_searches_per_turn'),
        web_page_reads_per_turn: webTurnLimit('web_page_reads_per_turn'),
        max_turns: chatLimit('max_turns').optional(),
        max_tool_turns: chatLimit('max_tool_turns').optional(),
        checkpoint_tool_turns: chatLimit('checkpoint_tool_turns').optional(),
        max_tool_corrections: chatLimit('max_tool_corrections').optional(),
        // Operator ceilings for the chat and its delegated workers (Phase 2.6.N). A repository may only lower
        // them; `0` is the documented "no cap" value and never raises a positive operator ceiling.
        stop_on_unknown_usage: z.boolean().optional(),
        chat_max_cost_microcents: nonNegativeInt.optional(),
        chat_max_total_tokens: nonNegativeInt.optional(),
        delegation_max_active: nonNegativeInt.max(256).optional(),
        delegation_max_depth: z.number().int().min(1).max(DELEGATION_MAX_DEPTH).optional(),
        delegation_child_max_cost_microcents: nonNegativeInt.optional(),
        delegation_child_max_total_tokens: nonNegativeInt.optional(),
      })
      .strict()
      .refine(
        (prefs) =>
          prefs.default_model_deployment === undefined ||
          (prefs.default_model_deployment.model === prefs.default_model &&
            prefs.default_model_deployment.provider === prefs.default_provider),
        {
          path: ['default_model_deployment'],
          message: 'Select the deployment for the configured default provider and model.',
        },
      )
      .optional(),
    // The optional second-model reviewer (ADR-0158 section 9): operator-only. It is declared in no other schema, so a project or workspace file that
    // names it fails the strict parse; no flag, environment variable, tool or model reads or changes it.
    reviewer: ReviewerConfigSchema.optional(),
    mcp_servers: z.array(McpServerRegistrationSchema).optional(),
  })
  .strict();
export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

/**
 * Chat-mode (`[chat]`) defaults for the agent-first entry point (config-spec.md, ADR-0024).
 * Distinct from `[defaults]` (which governs workflow runs); a chat session may carry its own pre-egress cost cap
 * (`max_cost_microcents` + `on_exceed`) enforced by the same governor as a workflow budget (ADR-0028), and — since
 * 2.5.D ([ADR-0061](../../../docs/decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) — its own
 * `allowed_commands` / `allowed_command_globs` gating the `!`-shell escape (mapping to the engine's camelCase
 * `allowedCommands` / `allowedCommandGlobs`). **Empty/absent ⇒ nothing is pre-approved** (a command then asks, or is
 * refused where no one can answer, [ADR-0118](../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)
 * §1) — there is NO curated default and no chat-specific relaxation of what the allowlist pre-approves.
 */
export const ChatConfigSchema = z
  .object({
    default_mode: RepositoryChatModeSchema.optional(),
    default_model: z.string().refine(isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE).optional(),
    // The provider serving `[chat].default_model`, persisted at pick time (ADR-0059). See the identical
    // `[preferences].default_provider` note above; the project layer overrides the global one, like `default_model`.
    default_provider: ProviderSchema.optional(),
    fs_scope: FsScopeSchema.optional(),
    // Select only within this invocation's independently admitted filesystem grants.
    extra_roots: z
      .array(
        z
          .string()
          .min(1)
          .max(FS_ROOT_LIMITS.characters)
          .refine((value) => value.trim() !== '', {
            message: 'a filesystem selector must be non-empty',
          }),
      )
      .max(FS_ROOT_LIMITS.count)
      .optional(),
    // Command allowlist (ADR-0061, ADR-0118 §3): each `allowed_commands` entry is a command line compared with the argv element by element + opt-in glob patterns
    // (`allowed_command_globs`, riskier). Both empty/absent ⇒ `!` denied (secure-by-default; the user opts in per
    // config-spec.md `[chat]`). Enforced by the SAME `enforcePolicy(allowedCommands)` the workflow run_command uses.
    allowed_commands: z.array(commandLineEntry).optional(),
    allowed_command_globs: z.array(nonEmptyString).optional(),
    // Optional session cap. The engine refuses a send past this count before provider egress (ADR-0171).
    max_turns: chatLimit('max_turns').optional(),
    // Individual bounds apply here. Resolution checks finite operator values before selecting a layer.
    max_tool_turns: chatLimit('max_tool_turns').optional(),
    checkpoint_tool_turns: chatLimit('checkpoint_tool_turns').optional(),
    max_tool_corrections: chatLimit('max_tool_corrections').optional(),
    max_messages: positiveInt.optional(), // history-trim threshold — consumed by `/trim` + auto-compaction (ADR-0062)
    // Automatic context compaction (ADR-0062). `auto_compact` gates the after-turn threshold check (absent ⇒
    // enabled — the read site applies `?? true`); `compact_threshold` is the fraction of the model's context
    // window that, once the last turn's real input tokens exceed it, triggers a compaction before the next
    // turn (absent ⇒ 0.8). A fraction in (0, 1].
    auto_compact: z.boolean().optional(),
    compact_threshold: CompactThresholdSchema.optional(),
    max_cost_microcents: nonNegativeInt.optional(), // 0/absent = unbounded; >0 = per-session cap
    // A whole-session token cap beside the cost cap. Enforced at each turn boundary (not pre-egress): the host
    // refuses a new turn once the session's recorded input+output tokens cross it. 0/absent = unbounded.
    max_total_tokens: nonNegativeInt.optional(),
    // Delegation limits (Phase 2.6.N). `delegation_max_active` 0 = unlimited; absent ⇒ the operator default
    // (20). `delegation_max_depth` is 1–3 worker levels below the root chat (root → w1 → … → w3; 1 = direct
    // workers only). The child caps are per worker and default to none; a positive parent budget no longer
    // silently creates a one-tenth slice.
    delegation_max_active: nonNegativeInt.max(256).optional(),
    delegation_max_depth: z.number().int().min(1).max(DELEGATION_MAX_DEPTH).optional(),
    delegation_child_max_cost_microcents: nonNegativeInt.optional(),
    delegation_child_max_total_tokens: nonNegativeInt.optional(),
    // The output cap for a chat whose bound agent authors no `max_tokens` (MVP-A7, ADR-0101 amendment of
    // 2026-11-05). Absent ⇒ an Anthropic chat on the official endpoint uses the model's catalog ceiling.
    max_tokens: positiveInt.optional(),
    on_exceed: z.enum(ON_EXCEED_ACTIONS).optional(),
    // Refuse a turn on a model we cannot PRICE (ADR-0071 §K7). Default false. The chat counterpart of a workflow
    // `budget.strict_cost_cap`: an unpriced model is a hole in the cap, and a user who set `max_cost_microcents`
    // to bound an untrusted model may prefer "if you can't price it, don't run it" over the silent degrade.
    strict_cost_cap: z.boolean().optional(),
    // The default reasoning-effort tier for a chat whose bound agent authors none (ADR-0066) — off/low/medium/high/
    // max. Applied to the built-in default chat agent + surfaced as the picker's starting effort; only sent to a
    // reasoning-capable model. Absent ⇒ the provider default (no reasoning control sent).
    reasoning_effort: z.enum(REASONING_EFFORTS).optional(),
  })
  .strict() // fail loud on an unknown [chat] key (strict config — ADR-0033, amends ADR-0023)
  .optional();

/**
 * Per-modality media-output **unit-count** default for the pre-egress media cost estimate (1.AF/D17,
 * [ADR-0044](../../../docs/decisions/0044-media-access-governance-read-media-save-to-cost.md) §3) — the analogue of
 * `max_tokens_estimate`, but a **count** not a price: how many billed units (images, audio-seconds,
 * video-seconds) a media-output turn is assumed to produce when it does not declare its own volume. The
 * per-unit **price** lives in the model catalog (`ModelPricing.mediaOutputRates`), never here. `document`
 * is absent (PDF bills as tokens, never a chat-turn output — the billed set is image/audio/video).
 */
export const MediaCostEstimateSchema = z
  .object({
    image: nonNegativeInt.optional(), // assumed images per media-output turn
    audio: nonNegativeInt.optional(), // assumed audio-seconds per media-output turn
    video: nonNegativeInt.optional(), // assumed video-seconds per media-output turn
  })
  .strict();
export type MediaCostEstimate = z.infer<typeof MediaCostEstimateSchema>;

/** `project.toml` / `workspace.toml` — project defaults, variables, project-scoped MCP, chat defaults. */
export const ProjectConfigSchema = z
  .object({
    defaults: z
      .object({
        model: z.string().refine(isExactUpstreamModelId, UPSTREAM_MODEL_ID_MESSAGE).optional(),
        fs_scope: FsScopeSchema.optional(),
        // Per-call output-token estimate the pre-egress budget governor uses when a node/session
        // omits maxTokens (ADR-0028) — not the model's absolute max, which would over-block.
        max_tokens_estimate: positiveInt.optional(),
        // Per-modality media-output unit-count default for the pre-egress media cost estimate (1.AF/D17).
        media_cost_estimate: MediaCostEstimateSchema.optional(),
        // Async media-job (generateMedia LRO) poll cadence + deadline (1.AG/ADR-0045 §7). The engine
        // polls at `poll_initial_ms`, exponential-backs-off (no jitter) capped at `poll_max_ms`, and
        // abandons a job past `deadline_ms` (from submit) as a retryable timeout. Defaults: 5s / 30s / 30min.
        media_job_poll_initial_ms: positiveInt.optional(),
        media_job_poll_max_ms: positiveInt.optional(),
        media_job_deadline_ms: positiveInt.optional(),
        // Grace window (in DAYS) before a zero-reference media handle's CAS bytes are reclaimed by the host
        // media GC (ADR-0042 §4c). Absent ⇒ the built-in 7-day default (DEFAULT_MEDIA_GC_GRACE_MS).
        media_gc_grace_days: positiveInt.optional(),
      })
      .strict()
      .refine(
        (d) =>
          d.media_job_poll_max_ms === undefined ||
          d.media_job_poll_initial_ms === undefined ||
          d.media_job_poll_max_ms >= d.media_job_poll_initial_ms,
        {
          message: 'media_job_poll_max_ms must be >= media_job_poll_initial_ms',
          path: ['media_job_poll_max_ms'],
        },
      )
      .optional(),
    variables: z.record(z.string(), z.string()).optional(),
    chat: ChatConfigSchema,
    instructions: z.object({ max_tokens: InstructionBudgetSchema.optional() }).strict().optional(),
    // Project-scoped MCP registrations merge with the global ones (config-spec.md §resolution).
    mcp_servers: z.array(McpServerRegistrationSchema).optional(),
  })
  .strict();
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;
