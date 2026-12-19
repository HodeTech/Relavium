import { classified } from '../diagnostics/source.js';
import { AgentParseError, parseAgent, type AgentDefinition } from '@relavium/core';
import { isBuiltInLlmProviderId, type LlmProviderId, type ReasoningEffort } from '@relavium/shared';

import { legacyDefaultModel } from '../engine/chat-model-membership.js';
import { KNOWN_PROVIDER_IDS, KNOWN_PROVIDERS, type ProviderResolver } from '../engine/providers.js';
import { CliError } from '../process/errors.js';
import { sourceLabel } from '../process/source-label.js';
import { resolveYamlSource } from '../workflows/resolve.js';
import { buildDefaultChatAgent } from './default-agent.js';

export interface ResolveChatAgentOptions {
  readonly providers?: ProviderResolver;
  readonly cwd: string;
  readonly projectConfigDir: string | undefined;
  /**
   * The operator home a bare id is admitted against (a project artifact must not be read through a link into global state). The key
   * is required and never defaulted: a caller states the home it already resolved, or `undefined` when it has none (a hermetic
   * embedding), in which case a bare id is refused ({@link resolveYamlSource}) rather than judged by the process's real home.
   */
  readonly homeDir: string | undefined;
  /** The resolved `[chat].default_model` — used only to build the default agent when no `--agent` is given. */
  readonly defaultModel: string | undefined;
  /** The resolved `[chat].default_provider` (ADR-0059) — persisted at pick time, used verbatim for the DEFAULT
   *  agent so a live-discovered id whose prefix the inference cannot place still resolves. Absent ⇒ inference. */
  readonly defaultProvider?: LlmProviderId;
  /** The resolved `[chat].reasoning_effort` (ADR-0066) — baked onto the DEFAULT agent only (an authored `--agent`
   *  owns its own `reasoning_effort`, never overridden by config). Absent ⇒ no reasoning control. */
  readonly reasoningEffort?: ReasoningEffort;
  /**
   * Whether a provider has a resolvable key — a boolean, never the key (MVP-A4). Consulted only for the DEFAULT
   * agent when neither `defaultModel` nor `defaultProvider` is configured, so the zero-config chat binds a model a
   * keyed provider serves. Absent ⇒ the built-in default, as before.
   */
  readonly hasKey?: (id: LlmProviderId) => boolean;
}

/**
 * The default agent's model and provider (MVP-A4).
 *
 * A configured `defaultModel` wins, with its persisted provider (ADR-0059). Otherwise the provider is a
 * `defaultProvider` the caller passed, else the first provider in {@link KNOWN_PROVIDER_IDS} order that has a key,
 * else Anthropic. Config resolution never passes a provider without a model (it drops a stray one), so from config
 * the choice is always the key-aware one. Every provider gets its STARTER model (`KNOWN_PROVIDERS[id].starterModel`, the one starter
 * table of ADR-0146 §6, which `DEFAULT_CHAT_MODEL` is Anthropic's entry of), so a zero-config chat starts on the model a first setup
 * would choose, and a user with only an OpenAI key reaches a working chat instead of an Anthropic credential failure.
 */
export function defaultChatModel(
  opts: Pick<ResolveChatAgentOptions, 'defaultModel' | 'defaultProvider' | 'hasKey'>,
): {
  readonly model: string;
  readonly provider: LlmProviderId | undefined;
} {
  if (opts.defaultModel !== undefined) {
    return { model: opts.defaultModel, provider: opts.defaultProvider };
  }
  const hasKey = opts.hasKey;
  const provider =
    opts.defaultProvider ??
    (hasKey === undefined ? undefined : KNOWN_PROVIDER_IDS.find((id) => hasKey(id))) ??
    'anthropic';
  if (!isBuiltInLlmProviderId(provider)) {
    throw new CliError(
      'invalid_invocation',
      'Select an exact model for the configured provider before starting chat.',
    );
  }
  return {
    model: KNOWN_PROVIDERS[provider].starterModel,
    provider,
  };
}

/**
 * Resolve the agent a `relavium chat` session binds for its whole lifetime (ADR-0024 — one agent per
 * session, no mid-session switching): an explicit `--agent <ref>` (an `.agent.yaml` path, or a bare id
 * discovered under `<projectConfigDir>/agents/`) parsed by the same strict core {@link parseAgent} a
 * workflow uses, or — when omitted — the {@link buildDefaultChatAgent built-in default agent} over
 * `[chat].default_model`. The host owns the file read ({@link resolveYamlSource}); the parser stays pure.
 * A missing ref is a clean exit-2 invocation error; an invalid `.agent.yaml` surfaces the raw, field-named
 * {@link AgentParseError} (deliberately NOT re-tagged as a CliError — see agent-source.test.ts).
 */
export function resolveChatAgent(
  agentRef: string | undefined,
  opts: ResolveChatAgentOptions,
): AgentDefinition {
  return resolveChatAgentSource(agentRef, opts).agent;
}

/** The resolved agent together with the FILE it came from — `undefined` for the built-in default. */
export interface ResolvedChatAgent {
  readonly agent: AgentDefinition;
  /**
   * The path the agent was read from, for the MCP consent prompt.
   *
   * Not folded into `AgentDefinition`: that shape is the parsed artifact, is persisted into a session
   * snapshot, and is produced by the pure core parser, which has no business carrying a host path. It
   * travels beside the agent instead —
   * [ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §7 requires the prompt
   * to name the declaring file, and `chat --agent ./downloaded.agent.yaml` is precisely the imported-artifact
   * case the gate exists for, so "the user typed a word" is not a good enough answer there.
   */
  readonly artifact: string | undefined;
}

/** {@link resolveChatAgent}, plus the source path the consent prompt needs. */
export function resolveChatAgentSource(
  agentRef: string | undefined,
  opts: ResolveChatAgentOptions,
): ResolvedChatAgent {
  if (agentRef === undefined) {
    const { model, provider } = defaultChatModel(opts);
    const legacy =
      provider === undefined && opts.homeDir !== undefined
        ? legacyDefaultModel(model, opts.homeDir, opts.providers)
        : undefined;
    return {
      agent: buildDefaultChatAgent(
        legacy?.modelId ?? model,
        opts.reasoningEffort,
        legacy?.provider ?? provider,
      ),
      artifact: undefined,
    };
  }
  const source = resolveYamlSource(agentRef, {
    cwd: opts.cwd,
    kind: 'agent',
    subdir: 'agents',
    projectConfigDir: opts.projectConfigDir,
    idSuffixes: ['.agent.yaml', '.agent.yml', '.relavium.yaml', '.yaml', '.yml'],
    homeDir: opts.homeDir,
  });
  // The source label rides into `AgentParseError.message`, which the CLI now promotes to the user
  // (process/errors.ts). An absolute path there is what the error contract forbids, so it is relative
  // before it is handed over — `artifact` keeps the real path for the caller's own use.
  try {
    return {
      agent: parseAgent(source.yaml, { source: sourceLabel(opts.cwd, source.path) }),
      artifact: source.path,
    };
  } catch (error) {
    if (error instanceof AgentParseError)
      classified('validation_failed', error, { stage: 'validation' });
    throw error;
  }
}
