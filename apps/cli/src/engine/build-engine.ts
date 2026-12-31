import { CliError } from '../process/cli-error.js';
import { incident, observeTurn, observeMcp } from '../diagnostics/source.js';
import type { NativeProcessController } from '../process/native-process-owner.js';
import {
  type AdaptiveAttemptGuard,
  type FsCapability,
  type AgentRunnerDeps,
  BUILTIN_TOOLS,
  createExpressionSandbox,
  createStandardNodeExecutor,
  createToolRegistry,
  type EffectCorrelation,
  type EffectDispatchPort,
  type EffectResumePort,
  type ExecutionHost,
  type FsScopeTier,
  type McpCapability,
  type PreEgressHook,
  type ToolDef,
  type ToolHost,
  WorkflowEngine,
  type WorkflowEngineDeps,
} from '@relavium/core';
import {
  acceptedTiers,
  catalogModel,
  reasoningWithheldByCap,
  type PricingOverlay,
} from '@relavium/llm';
import {
  isBuiltInLlmProviderId,
  type MediaBilledModality,
  type MediaCostEstimate,
  type MediaSurface,
} from '@relavium/shared';

import { effortWithheldNote } from '../chat/effort-notice.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import { hostAbortController, hostDeadlineTimer, hostSleep } from '../process/sleep.js';
import { createCliHost } from './host.js';
import { admitNestedAttempt } from './parent-budget.js';
import { createProviderResolver, type ProviderResolver } from './providers.js';
import { assembleToolEnv, type ToolEnvProfile } from './tool-host/assemble.js';

interface BuildEngineBaseOptions {
  readonly composition?: import('@relavium/core').CompositionHost;
  readonly adaptive?: {
    readonly attempts: AdaptiveAttemptGuard;
    readonly projectRead: (relativePath: string) => boolean;
    readonly restrict: (fs: FsCapability) => FsCapability;
  };
  /** ADR-0139 keeps the original NDJSON emission contract on shell commands. */
  readonly includeAttemptEvidence?: boolean;
  /** A blocking inline workflow spends against the live parent chat as well as its own budget. */
  readonly usageStopped?: () => boolean;
  readonly parentPreEgress?: PreEgressHook;
  /**
   * The tool-host profile the run uses. `workflow-read-write` is the author-trusted shell/Home run; a model-authored
   * inline workflow passes `chat-read-only`, so a generated definition can never reach fs-write or a model command.
   * Absent ⇒ {@link RUN_TOOL_PROFILE}.
   */
  readonly toolProfile?: ToolEnvProfile | undefined;
  /** Local-only v2 admission observation; never grants additional authority. */
  readonly checkPrivateContinuation?: NonNullable<WorkflowEngineDeps['checkPrivateContinuation']>;
  readonly checkDispatchAdmission?: NonNullable<WorkflowEngineDeps['checkDispatchAdmission']>;
  /**
   * The durable effect journal factory (ADR-0080) — built per node from the run correlation the engine
   * supplies. Absent ⇒ a dispatch gets `unwiredEffectJournal()` and an effect is REFUSED rather than
   * silently unrecorded, which is the fail-closed direction.
   */
  readonly effectJournal?: (correlation: EffectCorrelation) => EffectDispatchPort;
  /**
   * The journal's READ half — the resume gate
   * ([effect-journal.md](../../../../docs/reference/shared-core/effect-journal.md) §4). Wired wherever
   * `effectJournal` is: a surface that records effects and cannot read them back on resume has the write
   * half of a guarantee and none of the enforcement.
   */
  readonly effectResume?: EffectResumePort;

  /** Override the execution host (tests use the in-memory reference). */
  readonly host?: ExecutionHost;
  /** Override the provider seam (tests inject a stub provider + dummy key). */
  readonly providers?: ProviderResolver;
  /**
   * The model → `media_surface` routing projection (2.S, ADR-0045 §1) the caller builds from the DB
   * `model_catalog` (`createModelCatalogStore(...).resolveMediaSurface`). Absent / `undefined` ⇒ every model
   * routes inline (`'chat'`), so no generative-surface model is reachable.
   */
  readonly resolveMediaSurface?: (
    model: string,
    provider?: import('@relavium/llm').ProviderId,
  ) => MediaSurface | undefined;
  /**
   * The `[defaults].media_cost_estimate` per-modality unit-count defaults (2.S/D17, ADR-0044 §3) the caller
   * resolves from config. Threads into the pre-egress media-cost governor; absent ⇒ the built-in default
   * unit estimate is used. Media still folds at 0 until a verified catalog rate lands (never fabricated).
   */
  readonly mediaCostEstimate?: MediaCostEstimate;
  readonly maxTokensEstimate?: number;
  /**
   * The inbound MCP wiring (2.R Step 3b) — the discovered namespaced `ToolDef`s + the `McpCapability` to route
   * `tools/call`. Absent ⇒ the registry/host carry built-ins only. The defs are composed into BOTH the registry
   * and `AgentRunnerDeps.tools` (so the granted set is surfaced to the LLM); the capability is wired onto
   * `ToolHost.mcp`. The host owns the connections' lifecycle (teardown at the run terminal) — see `run.ts`.
   */
  readonly mcp?: { readonly toolDefs: readonly ToolDef[]; readonly capability: McpCapability };
  /**
   * The workflow-run tool-environment inputs (2.5.A, ADR-0055) — when given, the shared factory wires the
   * **read+write** `fs` + `process` host arms jailed to `workspaceDir` at `fsScopeTier` (the workflow-author
   * trust model governs the run path). Absent (the in-memory unit/harness path) ⇒ a fail-closed `{}` host, so
   * a tool needing a capability is cleanly `tool_unavailable`. `run.ts` passes the launch cwd + the resolved
   * `fs_scope`. The MCP arm is merged on top below.
   */
  readonly toolEnv?: {
    readonly extraInstructionPaths?: readonly string[] | undefined;
    readonly commandIsolation?:
      | import('./tool-host/confinement/isolation.js').CommandIsolation
      | undefined;
    /** Trusted operator home for private filesystem inventory; never workflow/model configuration. */
    readonly operatorHomeDir?: string;
    readonly workspaceDir: string;
    readonly fsScopeTier: FsScopeTier;
    readonly nativeProcesses?: NativeProcessController;
  };
  /**
   * The ADR-0065 §2 user-pricing overlay (2.5.G S10) — a `ReadonlyMap<modelId, ModelPricing>` the caller (`run.ts`)
   * projects from the `model_catalog` `source='user'` rows. Threaded into BOTH the workflow PRE-EGRESS governor
   * (so a user-priced model is enforced by `budget.max_cost_microcents`) AND the agent node's realized
   * `AgentRunnerDeps.resolvePrice` (so the same model's realized cost is tracked, not thrown as `UnknownModel`).
   * The USER outranks the catalog (ADR-0071 §1). Absent ⇒ an unknown model degrades cost governance
   * to `allow` loudly, unchanged.
   */
  readonly resolvePrice?: PricingOverlay;
  /**
   * Sink for an UNPRICED model turn (ADR-0071 §K7) — the cost cap could not apply. `run.ts` wires it to stderr,
   * never stdout (`--json`). The governor already dedups per model. Absent ⇒ silent.
   */
  readonly onUnpriced?: (
    model: string,
    capMicrocents: number,
    modalities?: readonly MediaBilledModality[],
  ) => void;
  /** ADR-0074 §3 — new egress is held while a resumed legacy media job's cost basis is unknown. Routed to stderr. */
  readonly onLegacyMediaJobHold?: (nodeIds: readonly string[]) => void;
}

/**
 * The sink for a WITHHELD reasoning tier and where its note is read. An agent authored `reasoning_effort: <tier>` that the bound model
 * does not accept has the field withheld (ADR-0071 §6). The gate replaced a loud provider 400 with a quiet no-op, and on an authored
 * workflow that no-op is the dangerous one: the run succeeds, the knob does nothing, and the bill lands at the provider's default tier.
 * `run.ts` wires the sink to stderr — never stdout, which `--json` owns. Absent ⇒ silent (the tier is still withheld).
 *
 * **A sink says where it is read.** The note names a remedy, and a remedy that exists in the shell (`relavium models refresh`) does not
 * exist in the Home (`/models`; ADR-0145 §7.4, MVP-11 OD-20). A caller that gives a sink without saying so fails the typecheck, so a host
 * can no more take the scripted wording by forgetting than it could before by default; a caller with no sink has nothing to word.
 */
type EffortNoticeOptions =
  | { readonly onEffortWithheld?: undefined; readonly noticeSurface?: NoticeSurface }
  | {
      readonly onEffortWithheld: (note: string) => void;
      readonly noticeSurface: NoticeSurface;
    };

export type BuildEngineOptions = BuildEngineBaseOptions & EffortNoticeOptions;

/** The tool-host profile of `relavium run` and `gate` (the author-trusted run host; see {@link buildEngine}). */
export const RUN_TOOL_PROFILE: ToolEnvProfile = 'workflow-read-write';

/**
 * Assemble a {@link WorkflowEngine} for a CLI run: a node-backed host, the standard node executor
 * (the six non-agent handlers + the agent arm), the expression sandbox, and the `ToolHost`.
 * `host`/`providers` are injectable so tests drive a stub provider + the in-memory host.
 *
 * The `ToolHost` (2.5.A, ADR-0055): when `options.toolEnv` is given, the shared factory wires the
 * **read+write** `fs` + `process` arms jailed to the workspace at the resolved `fs_scope` (the workflow-author
 * trust model governs the run path); the inbound-MCP `McpCapability` (2.R) is then **merged** on top with a
 * conditional spread — a true merge, never a replace. The `egress` / `os` arms are **intentionally never wired
 * on this run path** — they belong only to the ADR-0057 approval-gated `chat-read-write` profile (a permanent
 * scope boundary, not a 2.5.E deferral: workflow-run egress/os is a separate author-trusted concern) — so a
 * tool needing one is cleanly `tool_unavailable`, and `relavium run` refuses such a grant before the engine is
 * built (2.6.A). Absent `toolEnv` (the in-memory unit/harness path) ⇒ a fail-closed `{}` base host.
 */
export async function buildEngine(options: BuildEngineOptions = {}): Promise<WorkflowEngine> {
  const host = options.host ?? createCliHost();
  const providers = options.providers ?? createProviderResolver();
  const sandbox = await createExpressionSandbox();

  // Compose the inbound MCP tools (2.R Step 3b): the discovered namespaced ToolDefs join the built-ins in the
  // registry AND `AgentRunnerDeps.tools` below (so a granted MCP tool is surfaced to the LLM), and the
  // McpCapability is wired onto the registry's `ToolHost.mcp` so a `tools/call` routes to the owning connection.
  if (options.composition && (options.mcp || options.toolEnv || options.adaptive))
    throw new CliError('invalid_invocation', 'A workflow tree only supports tool-free text.');
  const tools = options.composition
    ? []
    : options.mcp === undefined
      ? BUILTIN_TOOLS
      : [...BUILTIN_TOOLS, ...options.mcp.toolDefs];
  // 2.5.A (ADR-0055): the shared factory wires the read+write fs + process arms when `toolEnv` is given;
  // absent ⇒ a fail-closed `{}` base host. The MCP arm is then MERGED with a conditional spread — a true
  // merge, never a replace (the prior bug that dropped a sibling fs/process arm once one was added).
  const baseToolHost: ToolHost =
    options.toolEnv === undefined
      ? {}
      : assembleToolEnv({
          ...(options.adaptive ? { projectRead: options.adaptive.projectRead } : {}),
          profile: options.toolProfile ?? RUN_TOOL_PROFILE,
          extraInstructionPaths: options.toolEnv.extraInstructionPaths,
          commandIsolation: options.toolEnv.commandIsolation,
          fsScopeTier: options.toolEnv.fsScopeTier,
          workspaceDir: options.toolEnv.workspaceDir,
          ...(options.toolEnv.operatorHomeDir === undefined
            ? {}
            : { operatorHomeDir: options.toolEnv.operatorHomeDir }),
          ...(options.toolEnv.nativeProcesses === undefined
            ? {}
            : { nativeProcesses: options.toolEnv.nativeProcesses }),
        }).host;
  let toolHost: ToolHost =
    options.mcp === undefined
      ? baseToolHost
      : { ...baseToolHost, mcp: observeMcp(options.mcp.capability) };
  if (options.adaptive) {
    if (options.toolProfile !== 'chat-read-only' || !baseToolHost.fs || options.mcp)
      throw new CliError('cli_internal', 'A project assignment requires the read-only host.');
    // A project assignment receives only the reviewed filesystem reader.
    // Merging the ordinary host here would grant process and Git access.
    toolHost = { fs: options.adaptive.restrict(baseToolHost.fs) };
  }
  const registry = createToolRegistry({ tools, host: toolHost });

  // The single host CAS (`host.mediaStore`) also backs the D8 failover re-materialization: resolve a durable
  // handle in a transcript message to the in-flight source a provider needs, before egress. Bound here (when a
  // store is wired) so the fallback chain stays byte-free/platform-free. `ProviderId === LlmProviderId`, so the
  // `MediaStore.resolveForEgress` signature matches `ChainCapabilities['resolveForEgress']` exactly.
  const mediaStore = host.mediaStore;
  const agent: AgentRunnerDeps = {
    ...observeTurn(),
    ...(options.adaptive ? { adaptiveAttempt: options.adaptive.attempts } : {}),
    resolveProvider: providers.resolveProvider,
    ...(providers.bindMediaJobStatus === undefined
      ? {}
      : { bindMediaJobStatus: providers.bindMediaJobStatus }),
    ...(providers.resolveModelEntry === undefined
      ? {}
      : { resolveModelEntry: providers.resolveModelEntry }),
    keyFor: providers.keyFor,
    // Use the exact reviewed deployment for portable models and provider-qualified metadata for official ones.
    resolveEffortTiers: (model, provider) => {
      if (!isBuiltInLlmProviderId(provider.id)) {
        const deployment = providers.inspectModelDeployment?.(provider.id, model);
        return deployment === undefined
          ? undefined
          : new Set(providers.inspectModelEffort?.(deployment));
      }
      if (provider.customEndpoint === true) return undefined;
      return acceptedTiers(provider.id, catalogModel(model, provider.id)?.reasoning);
    },
    withheldByCap: (model, tier, maxTokens, provider) => {
      if (
        !isBuiltInLlmProviderId(provider.id) ||
        provider.customEndpoint === true ||
        tier === 'off'
      )
        return false;
      const reasoning = catalogModel(model, provider.id)?.reasoning;
      return (
        reasoning !== undefined && reasoningWithheldByCap(provider.id, reasoning, tier, maxTokens)
      );
    },
    // …and when it withholds, the author hears about it. See {@link BuildEngineOptions.onEffortWithheld}.
    ...(options.onEffortWithheld === undefined
      ? {}
      : {
          onEffortWithheld: (result, model, provider) => {
            options.onEffortWithheld?.(
              effortWithheldNote(result, model, options.noticeSurface, provider),
            );
          },
        }),
    registry,
    tools,
    sleep: hostSleep,
    // ADR-0082 §6's per-attempt deadline. Both primitives together — a chain given only one keeps the
    // pre-ADR-0082 unbounded behaviour, and an unbounded wait on a provider that ignores its abort signal
    // is precisely the hang the deadline removes.
    newAbortController: hostAbortController,
    setTimer: hostDeadlineTimer,
    now: () => Date.now(),
    // Keep the dispatch-context `fsScope` consistent with the tier the fs host jails to (ADR-0055's
    // "three concepts, three channels"); absent ⇒ the engine default `sandboxed`.
    ...(options.toolEnv === undefined ? {} : { fsScope: options.toolEnv.fsScopeTier }),
    // The media routing/cost/egress deps (2.S) — each present only when its source is wired (`undefined` is
    // OMITTED, not assigned — the fields are `?:`, exactOptionalPropertyTypes). resolveMediaSurface routes a
    // generative model to generateMedia (ADR-0045 §1); resolveForEgress re-materializes a handle on failover
    // (D8, ADR-0043); mediaCostEstimate threads the per-modality unit defaults into the pre-egress governor (D17).
    ...(options.resolveMediaSurface === undefined
      ? {}
      : { resolveMediaSurface: options.resolveMediaSurface }),
    ...(mediaStore === undefined
      ? {}
      : { resolveForEgress: (handle, provider) => mediaStore.resolveForEgress(handle, provider) }),
    ...(options.mediaCostEstimate === undefined
      ? {}
      : { mediaCostEstimate: options.mediaCostEstimate }),
    // The user-pricing overlay for the agent node's REALIZED CostTracker (2.5.G S10, ADR-0065 §2) — so a
    // user-priced (otherwise unknown) model's realized cost is priced, not thrown as UnknownModelError.
    ...(options.resolvePrice === undefined ? {} : { resolvePrice: options.resolvePrice }),
  };

  const endpointKind = providers.endpointKind;
  const executor = createStandardNodeExecutor({
    sandbox,
    agent,
    humanGate: {},
    ...(options.composition ? { composition: options.composition } : {}),
  });
  const parent = options.parentPreEgress;
  return new WorkflowEngine({
    host,
    includeAttemptEvidence: options.includeAttemptEvidence ?? true,
    ...(options.maxTokensEstimate === undefined
      ? {}
      : { maxTokensEstimate: options.maxTokensEstimate }),
    // A workflow supplies its own dispatch-scoped hook, which takes precedence over the agent
    // default. Compose at the dispatch boundary to keep the run's own cap and liveness checks.
    executor:
      parent === undefined && !options.usageStopped
        ? executor
        : {
            ...executor,
            execute: (context) =>
              executor.execute({
                ...context,
                ...(options.usageStopped && context.money
                  ? { money: { ...context.money, usageStopped: options.usageStopped } }
                  : {}),
                ...(parent
                  ? {
                      preEgress: (info: Parameters<PreEgressHook>[0]) =>
                        admitNestedAttempt(parent, context.preEgress, info),
                    }
                  : {}),
              }),
          },
    ...(options.checkPrivateContinuation === undefined
      ? {}
      : { checkPrivateContinuation: options.checkPrivateContinuation }),
    ...(options.checkDispatchAdmission === undefined
      ? {}
      : { checkDispatchAdmission: options.checkDispatchAdmission }),
    // ADR-0080: forwarded, not defaulted. A caller that omits it gets a run whose effectful dispatches are
    // REFUSED — loudly — rather than one that silently dispatches unrecorded effects.
    ...(options.effectJournal === undefined ? {} : { effectJournal: options.effectJournal }),
    ...(options.effectResume === undefined ? {} : { effectResume: options.effectResume }),
    // The same overlay for the workflow PRE-EGRESS budget governor (2.5.G S10) — so `budget.max_cost_microcents`
    // is enforced on a user-priced model, closing the ADR-0064 §6 cost-cap gap for the run path.
    ...(options.resolvePrice === undefined ? {} : { resolvePrice: options.resolvePrice }),
    // Deprecated host-API compatibility only; admission uses the actual factory-bound plan (ADR-0101).
    ...(endpointKind === undefined ? {} : { resolveEndpoint: endpointKind }),
    // ADR-0071 §K7: a workflow turn ran on a model we could not price, so `budget.max_cost_microcents` did not
    // apply to it. `run.ts` routes this to stderr (never stdout — `--json`); `budget.strict_cost_cap` is the
    // block-instead option for a run that must not proceed unpriced.
    onUnpriced: (model, cap, modalities) => {
      incident('budget_unpriced');
      options.onUnpriced?.(model, cap, modalities);
    },
    ...(options.onLegacyMediaJobHold === undefined
      ? {}
      : { onLegacyMediaJobHold: options.onLegacyMediaJobHold }),
  });
}
