import { incident, classified, observeTurn, observeMcp } from '../diagnostics/source.js';
import { LiveEvidence } from './live-evidence.js';
import { ToolChoice } from './tool-choice.js';
import { EvidenceTools } from './evidence-tools.js';
import { extractChatHttpAuthority } from '@relavium/shared';
import { ReadProgress } from './read-progress.js';
import { ABORTED_EFFECT_ATTENTION_NOTICE } from './terminal-state.js';
export { ABORTED_EFFECT_ATTENTION_NOTICE } from './terminal-state.js';
import { homedir } from 'node:os';
import { createNodeEgressCapability } from '../engine/tool-host/egress.js';
import { authoredHttp, chatWebRecipients } from './http-review.js';
import type { NetworkMcpProfiles } from '../mcp/attachment-target.js';

import type { NativeProcessController } from '../process/native-process-owner.js';
import { combineMcpConnectSignals } from './mcp-connect-signal.js';
import {
  noRequestContext,
  type AgentDefinition,
  AgentSession,
  MoneyDurability,
  HostWorkRegistry,
  type PendingUsageDraft,
  type UsageDispositionDraft,
  type SettledAttemptDraft,
  BudgetGovernor,
  admitInvocationInputs,
  validateSessionAgentPrompt,
  BUILTIN_TOOLS,
  createSessionEventSink,
  createSessionHandle,
  createToolRegistry,
  DEFAULT_AGENT_TURN_LIMITS,
  type EffectCorrelation,
  type EffectDispatchPort,
  type EffortGateResult,
  reconstructSessionState,
  RunEventBus,
  type RunWorkflowResult,
  type AskUserDelegate,
  type SessionDeps,
  type AgentTurnLimits,
  type SessionEventSink,
  type SessionHandle,
  type SessionResumeState,
  type ToolDef,
  type ToolHost,
  type ToolRegistry,
  type ToolRoundLimitHook,
  ToolExecutionError,
  unwiredEffectJournal,
} from '@relavium/core';
import {
  catalogModel,
  catalogPricing,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  effortTiersFor,
  supportsRequest,
  toolProtocolRestriction,
  type EndpointKind,
  type PricingOverlay,
  type ProviderId,
} from '@relavium/llm';
import type { ScopedSpendOwner } from '@relavium/llm/scoped-spending';
import type { ManagerSkippedTool, McpClient } from '@relavium/mcp';
import {
  CHAT_LIMITS,
  COMMAND_TIMEOUT_SECONDS,
  REVIEWER_SESSION_MODEL,
  UsageCoverageFold,
  isBuiltInLlmProviderId,
  type AbortSignalLike,
  type AgentSessionRecord,
  type Budget,
  type McpServerRegistration,
  type ReasoningEffort,
  type ReviewerSettings,
  type SessionContext,
  type SessionMessage,
  type ToolPolicy,
  type MediaBilledModality,
  type UsageCoverageSnapshot,
  type UsageInvocation,
} from '@relavium/shared';

import { WorkflowSharing } from './workflow-sharing.js';
import {
  createWorkflowAuthorDelegate,
  createWorkflowRunQueue,
  type WorkflowRunQueue,
} from '../authoring/workflow-tool.js';
import {
  createInlineWorkflowActivity,
  type InlineWorkflowActivity,
  type InlineWorkflowDefinition,
} from './inline-activity.js';
import { UsageStop } from './usage-stop.js';
import { inlineReceiptId } from './inline-usage.js';
import { runInlineWorkflow, type InlineWorkflowCost } from './inline-workflow.js';
import {
  bindingChatCost,
  requiresVerifiedChatPricing,
  type ResolvedChatConfig,
  type ResolvedNotesConfig,
  type ResolvedUndoConfig,
} from '../config/resolve.js';
import { admitNestedAttempt } from '../engine/parent-budget.js';
import { sessionAgentPricing } from '../engine/pricing-overlay.js';
import { governedToolIds } from './chat-mode.js';
import { assertStartingModeDispatch, type ChatModeSelection } from './starting-mode.js';
import {
  closePreparedMcp,
  connectAgentMcp,
  type ConnectAgentMcpOptions,
  type StdioConsentGate,
} from '../engine/mcp-servers.js';
import type { AttachedMcpClient } from '../mcp/attached-client.js';
import { globalConfigPath } from '../config/write.js';
import {
  bindSessionModelDeployment,
  createProviderResolver,
  missingKeyMessage,
  providerHasKey,
  turnCredentialProbe,
  providerModelAvailable,
  reviewedModelSatisfiesChatCap,
  retainUnavailableProviders,
  unavailableProviderMessage,
  type ProviderResolver,
} from '../engine/providers.js';
import { modelPlanEntries, DEFAULT_PRIMARY_MAX_ATTEMPTS } from '@relavium/shared';
import { bindSessionDestinations, unavailableSessionEntry } from './session-model-plan.js';
import { assembleToolEnv, clampChatTier, wiredToolIds } from '../engine/tool-host/assemble.js';
import {
  createSessionConfinement,
  type SessionConfinement,
} from '../engine/tool-host/confinement/provider.js';
import {
  observeChatProject,
  type ProjectConfinementObservation,
} from '../engine/tool-host/confinement/macos-current-project.js';
import type { OwnedMacosAttachment } from '../engine/tool-host/confinement/macos-managed-attachment.js';
import {
  createSessionOutputStore,
  SessionOutputStoreError,
  type SessionOutputStore,
} from '../engine/tool-host/session-output-store.js';
import { assertChatWorkspaceAdmission } from '../engine/tool-host/fs-admission.js';
import type { InstructionsOption } from '../instructions/options.js';
import {
  createInstructionWriteFloor,
  type InstructionWriteFloor,
} from '../instructions/write-floor.js';
import {
  checkedPolicyDirectory,
  fsPolicyHasExternalRoots,
  fsPolicyScopeRoots,
  fsPolicyWorkspace,
  type FsPathPolicy,
} from '../engine/tool-host/fs-policy.js';
import { CliError } from '../process/errors.js';
import {
  chatTitleRecipient,
  chatConnectionId,
  workerConnection,
  type WorkerConnection,
  chatConnectionCurrent,
  type ChatConnectionCheck,
} from '../providers/route-spending.js';
import { addRecoveredExposure } from '../providers/route-spend-replay.js';
import type { NoticeSurface } from '../render/notice-surface.js';
import type { Surface } from '../render/surface.js';
import type { McpSecretResolver } from '../secrets/mcp-secret.js';
import {
  effortWithheldNote,
  reasoningWithheldByCapFor,
  unpricedModelNote,
} from './effort-notice.js';
import { resolveChatAgentSource, type ResolvedChatAgent } from './agent-source.js';
import { delegationDispatch, type DelegationDelegates } from '../delegation/port.js';
import { modelOriginOf, type ModelBuild, type ModelOrigin } from './reviewer-model.js';
import { verifiedOfficialTextRoute } from '../engine/verified-text-route.js';
import { builtInWiredPrompt, isBuiltInChatAgent } from './default-agent.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { instructionDisplayPath } from '../render/tui/instruction-consent-card.js';
import { hostDeadlineTimer, hostSleep } from '../process/sleep.js';
import { sourceLabel } from '../process/source-label.js';
import type { SessionWorkOwner } from './session-work-owner.js';
import type { SessionHostOwner } from './session-host-owner.js';
import { ownSessionNotification } from './session-presentation.js';
import { ChatUndo, UNDO_SCOPE, UNDO_TEACHING_NOTICE } from '../undo/session.js';
import { ChatNotes } from '../notes/port.js';
import { ChatSkills } from '../skills/session.js';
import { nativeFileTouches, toolUndoOutcome } from '../engine/tool-host/fs-touch.js';
import {
  createNodeFsCapability,
  undoCoverageText,
  type NodeFsCapability,
} from '../engine/tool-host/fs.js';

import {
  createChatRequestContext,
  REQUEST_CONTEXT_FAULT_NOTICE,
  REQUEST_CONTEXT_TAIL_FAULT_NOTICE,
  type ChatRequestContext,
} from './request-context-port.js';
import { SHORT_PROMPT_CACHE_LIFETIME_NOTICE } from './repl-info.js';
import {
  createInstructionSession,
  instructionNotices,
  nestedDeferredNotice,
  type InstructionSession,
} from './instruction-session.js';

const SESSION_DURABILITY_FAILURE =
  'this session could not be saved, so it will not send anything further — the transcript and cost on disk are behind what you see';

/**
 * Assemble a ready-to-run `relavium chat` session over `@relavium/core`'s {@link AgentSession} (2.M — the
 * agent-first CLI surface, the session analogue of `engine/build-engine.ts`). It binds one agent for the
 * session lifetime (ADR-0024), wires the platform-capability {@link SessionDeps} (provider seam, tool
 * registry, the per-session event sink onto a fresh {@link RunEventBus}, the hard turn cap, and — when a
 * cost cap is configured — the ADR-0028 pre-egress governor), and returns the live session + its
 * {@link SessionHandle} stream. Persistence to `history.db` is layered on top by the session persister; the
 * `read_media` input path (`ctx.mediaRead` / `requestingScope`) is the separate D12 follow-up and is left
 * unwired here, so `read_media` stays fail-closed.
 */

export interface BuildChatSessionOptions {
  /** A worker spends through its root chat and its own optional ceiling. */
  readonly delegationParent?: DelegatedUsageWriter;
  readonly notesConfig?: ResolvedNotesConfig;
  readonly undoConfig?: ResolvedUndoConfig | undefined;
  readonly requestContext: 'chat' | 'none';
  readonly instructions: InstructionsOption;
  /** A new standalone view schedules disk work after its first frame. */
  readonly deferInstructionsUntilPaint?: boolean;
  readonly onRequestContextFault?: (notice: string) => undefined;
  readonly onRequestContextSent?: (notice: string, summary?: string) => undefined;
  /** CLI-private resolved start; its invocation authority is never persisted in session state. */
  readonly startingMode?: ChatModeSelection;
  /** Supplied only by a host with qualified network profiles. */
  readonly networkProfiles?: NetworkMcpProfiles;
  /**
   * The `ask_user` question card ([ADR-0132](../../../../docs/decisions/0132-the-model-can-ask-the-user-a-structured-question.md)). Present
   * only on a surface with a person at it: it reaches `SessionDeps.askUser` AND the `wiredToolIds` delegate list from this ONE
   * value, so the engine's advertise gate and the CLI's cannot disagree. Absent ⇒ the tool is never offered.
   */
  readonly askUser?: AskUserDelegate;
  /**
   * The CLI builds each read-only child and can wire its own delegation port while depth remains.
   * Each tool also requires the corresponding grant. The built-in chat omits specialist saves
   * because it has no separate definition approval gate.
   */
  readonly delegation?: DelegationDelegates;
  /**
   * The model-facing workflow delegates (2.6.O safe precursor). Present only on a chat whose host can validate
   * and publish a generated workflow and queue a saved workflow for the operator's confirmed launch. Absent ⇒
   * neither `author_workflow` nor `run_workflow` is offered.
   */
  readonly workflows?: {
    readonly sharing?: WorkflowSharing;
    readonly author: NonNullable<import('@relavium/core').SessionDeps['authorWorkflow']>;
    readonly requestRun: NonNullable<import('@relavium/core').SessionDeps['runWorkflow']>;
  };

  /**
   * The continue checkpoint ([ADR-0136](../../../../docs/decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md)):
   * present only on a surface with a person who can answer. The configured continue interval
   * enables the hook. A configured hard cap applies independently (ADR-0171).
   */
  readonly checkpoint?: ToolRoundLimitHook;
  /** Resolved operator home, explicitly supplied by production surfaces. */
  readonly operatorHomeDir?: string;
  /** Resolved path when the operator selects a configuration file with --config. */
  readonly operatorConfigPath?: string | undefined;
  /** Explicit resource factory for hermetic embeddings and tests. */
  readonly outputStoreFactory?: (homeDir: string) => Promise<SessionOutputStore | undefined>;
  /** Creation owner reserved by the surface before preparation; never persisted or reconstructed by ID. */
  readonly workOwner?: SessionWorkOwner;
  /** Host-only native authority for both tool processes and MCP startup. */
  readonly nativeProcesses?: NativeProcessController;
  readonly managedMacos?: OwnedMacosAttachment;
  /** The resolved `[chat]` block (default model, fs scope, turn cap, cost cap). */
  readonly chat: ResolvedChatConfig;
  readonly maxTokensEstimate?: number;
  /**
   * `relavium agent run`: a non-interactive one-shot. MVP-A7's chat output default and the deadline scaled to it
   * apply to chat surfaces only, so a one-shot keeps the adapter's implicit cap and ADR-0082's default deadline.
   */
  readonly oneShot?: boolean;
  /** Test seam: the timer ADR-0082 §6's per-attempt deadline arms. Default {@link hostDeadlineTimer}. */
  readonly deadlineTimer?: typeof hostDeadlineTimer;
  /** Host-owned transient policy; never part of SessionContext or the durable snapshot. */
  readonly fsPolicy?: FsPathPolicy;
  /** `--agent <ref>` (path or bare id); `undefined` ⇒ the built-in default agent over `[chat].default_model`. */
  readonly agentRef: string | undefined;
  readonly modelDeployment?: SessionContext['modelDeployment'];
  /**
   * A pre-resolved agent to bind directly, bypassing `agentRef` resolution. `/clear` (ADR-0062 §7) passes the
   * CURRENT session's bound agent so the fresh session keeps the exact same agent with **no disk re-read** — robust
   * against an agent file edited/deleted mid-session, and the only way `chat-resume`'s snapshot agent (which has no
   * on-disk ref) can seed a fresh `/clear` session. When set, `agentRef` is ignored. Absent ⇒ resolve `agentRef`.
   */
  readonly agent?: AgentDefinition;
  /** Host-observed origin for the bound agent carried through `/clear`. */
  readonly boundModelOrigin?: ModelOrigin;
  /** Trusted provenance from the prior host-owned session, used when rebinding on /clear. */
  readonly boundBuiltInChat?: true;
  /** The session working directory (the launch cwd) — the `SessionContext.workingDir` + agent-discovery root. */
  readonly cwd: string;
  /** The resolved `.relavium/` project config dir (for bare-id `--agent` discovery), or `undefined`. */
  readonly projectConfigDir: string | undefined;
  /** Wall-clock in ms (injectable for tests; `Date.now` in production) — feeds the bus + the chain clock. */
  readonly now: () => number;
  /** Process-unique id source (injectable; `randomUUID` in production) — mints the `sessionId`. */
  readonly uuid: () => string;
  /** The provider seam (injectable for tests); defaults to the env/keychain resolver, like `relavium run`. */
  readonly providers?: ProviderResolver;
  /** The tool-execution host (injectable for tests); defaults to the full-capability chat host (chat-read-write); its writes/egress are gated by the ADR-0057 approval regime, not capability absence. */
  readonly toolHost?: ToolHost;
  /**
   * Injectable MCP connect-all (2.R) — tests pass a fake that never spawns a child; production uses the real
   * `@relavium/mcp` `startMcpClient`. Threads through to {@link connectAgentMcp} so the agent's inline stdio
   * `mcp_servers` discover their tools without a live server in the unit path.
   */
  readonly startMcpClient?: NonNullable<ConnectAgentMcpOptions['startMcpClient']>;
  /**
   * The consent gate ([ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §1) —
   * threaded to {@link connectAgentMcp} so a chat session's declared stdio server is not spawned until the
   * user has agreed to it. §1 names BOTH connect paths; only `relavium run` wired it at first, which left
   * `chat`, `chat-resume`, the Home and `agent run` spawning ungated.
   */
  readonly consentGate?: StdioConsentGate;
  /** The agent artifact these servers were declared in — shown at the consent prompt (ADR-0084 §7). */
  readonly mcpArtifact?: string;
  /**
   * Resolve a `{{secrets.<name>}}` placeholder in an MCP server `env` value (2.R Step 4, ADR-0052 §6). The
   * command wires the isolated `mcp-secret:*` keychain → `RELAVIUM_MCP_*` env chain; absent ⇒ a `{{` env value
   * is rejected loud.
   */
  readonly mcpSecretResolver?: McpSecretResolver;
  /**
   * The merged config `[[mcp_servers]]` registrations (2.R Step 4b) — resolves a by-name `{ ref }` server
   * entry on the bound agent. Absent ⇒ a `ref` entry fails loud.
   */
  readonly mcpRegistrations?: readonly McpServerRegistration[];
  /**
   * Cancels the MCP connect + discovery ([ADR-0088](../../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md)
   * §1.1). A connect can be the longest thing a session start does — up to `stdio`'s 120 s while a cold `npx`
   * resolves — so a surface that reaps children on a signal needs the connect itself to be interruptible, not
   * merely survivable.
   */
  readonly mcpConnectSignal?: AbortSignalLike;
  /**
   * Disable inbound MCP entirely for this session — the agent's `mcp_servers` are NOT connected (no config
   * build, no spawn, no dial), so the session is fully offline. `relavium agent run --fixture` (cassette replay)
   * sets this so a recorded run never touches a real server; the cassette already carries any tool results.
   */
  readonly disableMcp?: boolean;
  readonly refuseAgentStdio?: boolean;
  readonly quietInstructionNotices?: boolean;
  /**
   * Legacy fresh invocation data; never persisted or used in system interpolation.
   */
  readonly variables?: Record<string, string>;
  readonly invocationInputs?: Readonly<Record<string, string>>;
  /** A one-use allowance supplied by the worker owner. */
  readonly singleRead?: import('../delegation/single-read.js').SingleRead;
  /** A release reader may only request whole originals from its issued manifest. */
  readonly releaseBatch?: ReturnType<typeof import('./release-batch.js').releaseBatch>;
  /** A reviewed reader shares pressure with other local chats. */
  readonly onReviewPressure?: () => void;
  /** One-shot callers disable only unused after-turn work; active authored summary permission survives. */
  readonly afterTurnCompaction?: boolean;
  /** Surface acknowledgement of an unknown-window disclosure before the first admitted call. */
  readonly onCompactionStart?: SessionDeps['onCompactionStart'];
  /**
   * Sink for an `on_exceed: 'warn'` pre-egress budget warning. A session has no `budget:warning` event in
   * its namespace, so the surface (the REPL) is the warning channel — the command wires this to surface a
   * one-line notice. Absent ⇒ a no-op. The warning stays advisory; an owned output/view failure is a separate
   * invocation failure and is observed before the governor recovers from this callback.
   */
  readonly onBudgetWarning?: (warning: ChatBudgetWarning) => void;
  /**
   * Sink for a turn on an UNPRICED model (ADR-0071 §K7) — the cost cap could not apply to it. Same channel shape as
   * {@link BuildChatSessionOptions.onBudgetWarning}; the governor already dedups per-model, so this fires once each.
   */
  readonly onUnpriced?: (note: string) => void;
  /**
   * Sink for a WITHHELD reasoning tier (ADR-0071 §6) — the bound model does not accept the effective tier, so the
   * field is not sent. Same channel shape as {@link BuildChatSessionOptions.onBudgetWarning}: a session has no
   * event for it, so the surface is told directly and puts the sentence in the transcript's notice channel.
   * Absent ⇒ a no-op, and the tier is still withheld (never guessed at).
   */
  readonly onEffortWithheld?: (note: string) => void;
  /**
   * Where the notices this host composes are READ (`onUnpriced`, `onEffortWithheld`): `tui` names an action of the surface (`/models`,
   * `/pricing`), `shell` a subcommand ([ADR-0145](../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §7.4, OD-20). Absent ⇒
   * `shell`, the scripted wording, which is what `agent run` and a plain or `--json` chat read; the interactive chat and the Home say `tui`.
   */
  readonly noticeSurface?: NoticeSurface;
  /** Required production disclosure after an aborted turn's actual effect producers have joined. */
  readonly onEffectAttention?: (note: string) => void;
  /**
   * Sink for a **passive subscriber** that threw while handling a session event (#228) — in practice the chat
   * persister failing a durable `history.db` write after its bounded retry was exhausted. Same channel shape as
   * {@link BuildChatSessionOptions.onBudgetWarning}: the surface puts the sentence in the transcript's notice
   * channel so the user learns the turn was not saved, while the session itself continues (the reply is already
   * on screen and the in-memory transcript is intact).
   *
   * Absent ⇒ **not** a no-op, unlike the sinks above. A dropped durable write must never be silent
   * (`docs/standards/error-handling.md`), so the runtime still surfaces it out-of-band to the process-level
   * failure boundary. Owned notification faults are observed before advisory recovery; successfully reported
   * passive failures retain their existing recoverable policy.
   */
  readonly onListenerError?: (note: string) => void;
  /**
   * The ADR-0065 §2 user-pricing overlay (2.5.G S10) — a `ReadonlyMap<modelId, ModelPricing>` the command projects
   * from the `model_catalog` `source='user'` rows (via `buildUserPricing`). It flows into BOTH the pre-egress
   * governor (so a user-priced model is enforced by `[chat].max_cost_microcents`) AND `SessionDeps.resolvePrice`
   * (so the realized cost of the same model is tracked). The USER outranks the catalog (ADR-0071 §1). Absent ⇒
   * unknown models degrade cost governance to `allow` loudly, unchanged.
   */
  readonly resolvePrice?: PricingOverlay;
}

/** A pre-egress budget warning surfaced to the chat surface (`on_exceed: 'warn'`) — secret-free counts only. */
export interface ChatBudgetWarning {
  readonly spentMicrocents: number;
  readonly limitMicrocents: number;
  readonly thresholdPct: number;
}

export interface SessionAccountingSnapshot {
  readonly cumulativeCostMicrocents: number;
  readonly cumulativeUnpricedCalls: number;
  readonly usageCoverage: import('@relavium/shared').UsageCoverage;
}

type RegisterChild = (
  input: Omit<import('@relavium/db').SessionChildInput, 'sessionId'>,
) => import('@relavium/db').SessionChildOwner;
export interface SessionUsageWriter {
  /** Durable chat writers register each worker immediately before it starts. */
  readonly registerChild?: RegisterChild;
  /** Atomic durable projection; absent only on reference in-memory writers. */
  readonly readSnapshot?: (forwarded?: boolean) => SessionAccountingSnapshot;
  readonly initialCoverage: () => UsageCoverageSnapshot | undefined;
  readonly persistCommitment?: (commitment: SessionConservativeCommitment) => Promise<void>;
  readonly begin: (
    draft: PendingUsageDraft,
    child?: import('@relavium/db').ChildAssignment,
  ) => Promise<UsageInvocation>;
  readonly disposition: (draft: UsageDispositionDraft) => void | Promise<void>;
  readonly record: (
    draft: SettledAttemptDraft & {
      readonly unattributedModel?: true;
      readonly inlineUsageInvocation?: UsageInvocation;
    },
    cumulative: number,
  ) => void | Promise<void>;
}

export interface DelegatedUsageWriter {
  readonly usageStop?: UsageStop;
  readonly bindChild?: (
    input: Parameters<RegisterChild>[0],
  ) => ReturnType<RegisterChild> | undefined;
  readonly sessionId: string;
  readonly rootChatDeployment?: ScopedSpendOwner['rootChatDeployment'];
  readonly usdMaximum?: number;
  readonly maxTokensEstimate?: number;
  readonly resolvePrice?: PricingOverlay;
  readonly governor?: GovernorWiring;
  readonly persistCommitment: (commitment: SessionConservativeCommitment) => Promise<void>;
  readonly begin: SessionUsageWriter['begin'];
  readonly disposition: SessionUsageWriter['disposition'];
  readonly record: (draft: SettledAttemptDraft) => void | Promise<void>;
}

function preferenceReader({ cwd, fsPolicy }: Pick<BuildChatSessionOptions, 'cwd' | 'fsPolicy'>) {
  return () => (fsPolicy === undefined ? cwd : checkedPolicyDirectory(fsPolicy, cwd));
}

interface TitleBilling {
  publish(event: import('./title-accounting.js').TitleAccountingEvent): void;
  failure(): void;
}
export interface WorkflowAssignment {
  readonly yaml: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly adaptive: NonNullable<import('./inline-workflow.js').InlineWorkflowInput['adaptive']>;
  readonly route: import('../delegation/worker-choices.js').WorkerRoute;
}
export type RunAssignment = (
  job: WorkflowAssignment,
  signal: AbortSignal,
) => Promise<import('@relavium/core').RunWorkflowResult>;
export interface BuiltChatSession {
  readonly runAssignment?: RunAssignment;
  readonly workerConnection?: WorkerConnection | undefined;
  readonly titleBilling?: TitleBilling;
  readonly titleRecipient?: () =>
    | import('../providers/route-spending.js').TitleRecipient
    | undefined;
  readonly toolChoice?: ToolChoice | undefined;
  readonly liveEvidence?: LiveEvidence;
  /** Keep the project lookup path only across replacements of a live chat.
   * A separate resume uses its saved workspace. */
  readonly preferenceDirectory?: () => string;
  readonly webTurnLimits?: ResolvedChatConfig['webTurnLimits'];
  readonly confinement?: SessionConfinement;
  readonly projectConfinementObservation?: ProjectConfinementObservation;
  readonly verifyScripts?: readonly string[];
  readonly attentionBell?: boolean;
  /** The operator's `[reviewer]` settings (ADR-0158), absent in a test that builds none (the reviewer is then off). */
  readonly reviewer?: ReviewerSettings;
  /** Who chose this session's model: the reviewer is unavailable for a repository's choice (ADR-0158 section 9). */
  readonly modelOrigin?: ModelOrigin;
  /** Whether a provider has a usable key, as a boolean and never the key: the reviewer's model check reads it (ADR-0158 section 9). */
  readonly providerHasKey?: (provider: ProviderId) => boolean;
  readonly providerEndpointKind?: ProviderResolver['endpointKind'];
  /** Process-local reviewer witness. Never serialized with the session. */
  readonly reviewerConnectionCurrent?: ChatConnectionCheck;
  /** Recheck the selected reviewer's price when the chat requires a verified tariff. */
  readonly reviewerPricingCurrent?: () => boolean;
  /** A retained resume connection refusal, shown before an interactive submit can ask for a key. */
  readonly connectionNotice?: string;
  readonly longCacheTtlRequested?: boolean;
  readonly requestContextState?: ChatRequestContext;
  readonly notes?: ChatNotes;
  readonly undo?: ChatUndo;
  readonly skills?: ChatSkills;
  readonly instructions?: InstructionSession;
  readonly instructionFloor?: InstructionWriteFloor;
  readonly announceContextLoaded?: () => void | Promise<void>;
  readonly publishContextLoaded?: () => void;
  readonly startingMode?: ChatModeSelection;
  /** Private trusted host input for model filesystem guards; never part of SessionContext/history. */
  readonly operatorHomeDir?: string;
  /** Creation owner for surface persistence/teardown; absent in an explicitly unowned embedding. */
  readonly hostOwner?: SessionHostOwner;
  readonly workOwner?: SessionWorkOwner;
  readonly attachUsageWriter: (writer: SessionUsageWriter) => void;
  readonly delegatedUsage?: DelegatedUsageWriter;
  readonly whenHostSafeToClose: () => Promise<void>;
  readonly closeOutputStore?: () => Promise<void>;
  /** Host-authoritative base-model window; present undefined for custom/unknown metadata. */
  readonly contextWindowTokens?: number | undefined;
  readonly boundEffortTiers?: readonly ReasoningEffort[];
  readonly boundReasoning?: boolean;
  readonly boundToolSupport?: boolean;
  /** Check the effective turn target on the session's own pinned resolver. */
  readonly hasTurnCredential?: () => boolean;

  readonly session: AgentSession;
  readonly handle: SessionHandle;
  readonly sessionId: string;
  /**
   * The model-requested workflow-run queue, present exactly when this chat wired the workflow tools. The line
   * handler drains it after a turn and opens the ordinary launch view; nothing starts from the tool call itself.
   */
  readonly workflows?: {
    readonly queue: WorkflowRunQueue;
    readonly sharing: WorkflowSharing;
    readonly prepareFixed?: NonNullable<
      import('@relavium/core').ToolDispatchContext['authorWorkflow']
    >['prepare'];
    readonly mayList: boolean;
  };
  /** The inline workflows of this chat, for operator inspection; absent on a surface with no workflow tools. */
  readonly inlineWorkflows?: InlineWorkflowActivity;
  readonly fsPolicy?: FsPathPolicy;
  /**
   * The bound agent — its `id` is the session's `agentRef`. This is the **ORIGINAL** resolved agent (it carries
   * `mcp_servers` but NOT the dynamically-discovered MCP tool ids), so the persisted snapshot and the
   * export-to-workflow scaffold record the author's agent — a `chat-resume` re-discovers the live tools from
   * `mcp_servers` rather than replaying a stale baked grant. The runtime session is bound to an *effective* agent
   * whose `tools` is unioned with the discovered MCP ids (2.R), constructed internally and not surfaced here.
   */
  readonly agent: AgentDefinition;
  /**
   * The tool ids the session actually OFFERS the model: the agent's grant (with the discovered MCP tool ids) after the 2.5.A advertise-filter
   * narrowed it to the tools whose host capability this chat wires (an `ask_user` on a driver with no question card, an `invoke_agent`
   * anywhere). {@link agent} keeps the author's whole grant, so a declared tool missing here is one this chat cannot call; the `/agent` sheet
   * marks exactly those. It says nothing of the chat MODE, which hides governed tools per turn ([chat-mode-host.ts](chat-mode-host.ts)).
   */
  readonly wiredTools: readonly string[];
  /**
   * The label of the file {@link agent} was read from, relative to the working directory ({@link sourceLabel}: never absolute); absent for
   * the built-in agent and for a definition handed in by value (a `/clear` rebind), and never set by a resumed session, which runs a frozen
   * snapshot and not the file. The `/agent` sheet shows it as a `File` row.
   */
  readonly agentSourceLabel?: string;
  /** The frozen session context (working dir + fs-scope tier) the session ran against. */
  readonly context: SessionContext;
  /**
   * The EFFECTIVE granted tool defs the session runs with (built-ins + discovered MCP) — the REPL derives the
   * chat-mode governed hide-set from these ([chat-mode-host.ts](chat-mode-host.ts), ADR-0057). Exposed here so
   * the fresh + resumed paths both build the mode environment from the SAME def set the registry dispatches.
   */
  readonly tools: readonly ToolDef[];
  /**
   * Push a SURFACE-originated session event onto the same per-session bus (so it shares the monotonic
   * `sequenceNumber` of the live stream). Used by the in-REPL `/export` to emit `session:exported` under
   * `--json`; the bus stamps the `sessionId`/`sequenceNumber`/`timestamp`.
   */
  readonly emitSessionEvent: SessionEventSink;
  /**
   * Tear down the session's MCP connections (2.R) — present only when the agent declared `mcp_servers`. The
   * command MUST `await` it on session teardown (its `finally`), mirroring `persister.close()`. Idempotent.
   */
  /**
   * Tear the session's MCP connections down, optionally REPORTING a per-server teardown fault.
   *
   * The reporter is threaded rather than swallowed here because the caller is what owns an output channel —
   * and because without it `McpClient.close`'s own `onCloseError` (added by `#207` so a misbehaving transport
   * could be reported) had no production caller at all. It was offered by the manager, accepted by the type,
   * and reachable from nowhere.
   */
  readonly closeMcp?: (onError?: (serverId: string, cause: unknown) => void) => Promise<void>;
  /**
   * The spawned `stdio` children's pids — for a **synchronous** last-resort reap on `process.on('exit')`
   * ([ADR-0088](../../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.3). {@link closeMcp} is
   * async, and an exit path that cannot await it re-orphans exactly the children that obligation is about.
   */
  readonly mcpChildPids?: readonly number[];
  /**
   * The budget wiring, when the chat config declares a cap — surfaced so the caller can attach the durable
   * conservative-commitment writer once the persister exists (ADR-0074 §4), and so a surface can offer §1's
   * release. Absent when there is no cap: with nothing to enforce there is nothing to commit either.
   */
  readonly governor?: GovernorWiring;
  /**
   * Attach the durable effect journal (ADR-0080), late-bound because the journal is owned by the persister,
   * which is built AFTER the session — the same constraint `attachConservativeWriter` has for money.
   *
   * An effect dispatched before attachment is REFUSED loudly rather than going unrecorded, which is the
   * fail-closed direction: a silently unjournaled effect is exactly what CR-12 exists to prevent.
   */
  readonly attachEffectJournal: (
    factory: (correlation: EffectCorrelation) => EffectDispatchPort,
  ) => void;
  readonly attachEffectTurnAllocator: (allocator: (sessionId: string) => number) => void;
  /**
   * Late-bind the session's durability probe (#W15-4) — the persister is created by the CALLER, after this,
   * so `preEgress`'s gate cannot take it as an argument. Same shape as `attachConservativeWriter`, and the
   * persister self-attaches through it exactly as it does for the commitment writer.
   */
  readonly attachDurabilityProbe: (probe: () => Error | undefined) => void;
  /**
   * Tools dropped at MCP discovery (allowlist / unsupported schema / collision / unsafe id) — a non-fatal
   * diagnostic the command surfaces to the user (stderr). Empty when no MCP server is declared.
   */
  readonly mcpSkipped: readonly ManagerSkippedTool[];
  readonly networkReview?: import('../mcp/network-review.js').NetworkReviewAccess;
  readonly mcpAttachmentObservations?: AttachedMcpClient['attachmentObservations'] | undefined;
}

/** The safe default filesystem tier when `[chat].fs_scope` is unset (mirrors the workflow default). */
const DEFAULT_FS_SCOPE = 'sandboxed' as const;

async function chatSearchRuntime(
  opts: Pick<
    BuildChatSessionOptions,
    | 'operatorHomeDir'
    | 'operatorConfigPath'
    | 'toolHost'
    | 'noticeSurface'
    | 'requestContext'
    | 'startingMode'
    | 'networkProfiles'
    | 'chat'
    | 'workOwner'
  >,
  agent: AgentDefinition,
  providers: ProviderResolver,
  sessionId: string,
  cwd: string,
  network: AttachedMcpClient['networkSession'],
  builtIn: boolean,
  enabled: boolean,
) {
  const { operatorHomeDir: home, networkProfiles: profiles, startingMode } = opts;
  if (
    !enabled ||
    !home ||
    !profiles ||
    (!profiles.keyed && (!profiles.pages || !builtIn)) ||
    opts.toolHost ||
    opts.noticeSurface !== 'tui' ||
    opts.requestContext !== 'chat' ||
    !startingMode?.authority.interactive ||
    (opts.operatorConfigPath !== undefined && opts.operatorConfigPath !== globalConfigPath(home))
  )
    return undefined;
  const plan = network?.recipients ?? chatWebRecipients(agent, providers, sessionId);
  if (!plan?.current()) return undefined;

  const { createNetworkSession, keyedSession, pageSession } =
    await import('../web/research-runtime.js');
  const active =
    network ?? createNetworkSession(profiles, plan, startingMode, opts.chat.webTurnLimits);
  const keyed = profiles.keyed
    ? keyedSession(
        { home, cwd },
        profiles.keyed,
        active,
        builtIn && profiles.publicWeb === true,
        (cause) => opts.workOwner?.cleanupUncertain(cause),
      )
    : undefined;
  const pages =
    profiles.pages && builtIn && startingMode.http?.pages
      ? pageSession({ home, cwd }, startingMode.http, profiles.pages, active)
      : undefined;
  return { network: active, keyed, pages };
}

/** The fields {@link buildSessionRuntime} reads — the platform-capability inputs shared by a fresh + resumed session. */
type SessionRuntimeOptions = Pick<
  BuildChatSessionOptions,
  | 'startingMode'
  | 'requestContext'
  | 'instructions'
  | 'notesConfig'
  | 'quietInstructionNotices'
  | 'undoConfig'
  | 'deferInstructionsUntilPaint'
  | 'onRequestContextFault'
  | 'onRequestContextSent'
  | 'askUser'
  | 'delegation'
  | 'workflows'
  | 'checkpoint'
  | 'chat'
  | 'oneShot'
  | 'delegationParent'
  | 'onReviewPressure'
  | 'releaseBatch'
  | 'singleRead'
  | 'maxTokensEstimate'
  | 'deadlineTimer'
  | 'now'
  | 'providers'
  | 'toolHost'
  | 'networkProfiles'
  | 'operatorHomeDir'
  | 'operatorConfigPath'
  | 'fsPolicy'
  | 'nativeProcesses'
  | 'managedMacos'
  | 'workOwner'
  | 'afterTurnCompaction'
  | 'onCompactionStart'
  | 'onBudgetWarning'
  | 'onUnpriced'
  | 'onEffortWithheld'
  | 'noticeSurface'
  | 'onEffectAttention'
  | 'onListenerError'
  | 'resolvePrice'
>;

/**
 * Build the per-session platform-capability runtime — a fresh `RunEventBus` (the sink attaches the sessionId,
 * the bus stamps the per-session sequenceNumber, the handle scopes its stream to it; ADR-0036
 * one-bus-two-namespaces) and the {@link SessionDeps} (provider seam, tool registry, the hard turn cap, and —
 * when a cost cap is configured — the ADR-0028 pre-egress governor). Shared by {@link buildChatSession} (fresh)
 * and {@link buildResumedChatSession} (2.N resume) so the two paths can never wire different capabilities.
 *
 * When the agent declared `mcp_servers` (2.R), the live {@link McpClient}'s namespaced `ToolDef`s are composed
 * into BOTH the registry (so dispatch can resolve them) and `deps.tools` (so the granted set is surfaced to the
 * LLM), and its `McpCapability` is wired onto `ToolHost.mcp` (so a `tools/call` routes to the owning connection)
 * — host-side static assembly with zero engine change ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §3).
 */
function buildSessionRuntime(
  opts: SessionRuntimeOptions & {
    readonly accountCurrent: ChatConnectionCheck | undefined;
    readonly rootChatDeployment: ScopedSpendOwner['rootChatDeployment'];
    readonly search: Awaited<ReturnType<typeof chatSearchRuntime>>;
    readonly builtInChat: boolean;
    readonly attachmentsPaused: boolean;
    readonly binding: Pick<
      AgentDefinition,
      'model' | 'provider' | 'fallback_chain' | 'tools' | 'limits'
    >;
    readonly requestContextState?: ChatRequestContext;
    readonly retainedUndo?: ChatUndo;
    readonly retainedProjectConfinement?: ProjectConfinementObservation;
    readonly openingFromDisk?: boolean;
  },
  sessionId: string,
  mcp: (McpClient & Partial<Pick<AttachedMcpClient, 'networkSession'>>) | undefined,
  context: SessionContext,
  memoryless: boolean,
  outputStore?: SessionOutputStore,
): {
  toolChoice: ToolChoice | undefined;
  liveEvidence: LiveEvidence;
  titleBilling: TitleBilling;
  attachUsageWriter: (writer: SessionUsageWriter) => void;
  delegatedUsage: DelegatedUsageWriter;
  whenHostSafeToClose: () => Promise<void>;
  confinement: SessionConfinement | undefined;
  projectConfinementObservation: ProjectConfinementObservation | undefined;
  bus: RunEventBus;
  deps: SessionDeps;
  networkReview: BuiltChatSession['networkReview'];
  boundEffortTiers: readonly ReasoningEffort[] | undefined;
  emit: SessionEventSink;
  host: ToolHost;
  governor: GovernorWiring | undefined;
  /**
   * Record one billed egress of a nested inline run in THIS session's durable ledger, and fold it into the
   * parent governor so the next parent egress sees the nested spend. Additive by construction: the nested
   * engine keeps its own cumulative, so `costMicrocents` is the per-egress increment the ledger expects.
   */
  recordInlineCost: (cost: import('./inline-workflow.js').InlineWorkflowCost) => Promise<void>;
  /** Forward one inline attempt's pending usage receipt to a parent receipt. */
  recordInlineUsagePending: (
    pending: import('./inline-workflow.js').InlineWorkflowUsagePending,
  ) => Promise<void>;
  /** Forward one inline attempt's disposition to the parent receipt. */
  recordInlineUsageDisposition: (
    disposition: import('./inline-workflow.js').InlineWorkflowUsageDisposition,
  ) => Promise<void>;
  requestContextState: ChatRequestContext | undefined;
  notes: ChatNotes | undefined;
  undo: ChatUndo | undefined;
  skills: ChatSkills | undefined;
  instructions: InstructionSession | undefined;
  instructionFloor: InstructionWriteFloor | undefined;
  announceContextLoaded: () => void | Promise<void>;
  publishContextLoaded: () => void;
  /**
   * Attach the durable effect journal (ADR-0080), late-bound because the journal is owned by the persister,
   * which is built AFTER the session — the same constraint `attachConservativeWriter` has for money.
   *
   * An effect dispatched before attachment is REFUSED loudly rather than going unrecorded, which is the
   * fail-closed direction: a silently unjournaled effect is exactly what CR-12 exists to prevent.
   */
  attachEffectJournal: (factory: (correlation: EffectCorrelation) => EffectDispatchPort) => void;
  attachEffectTurnAllocator: (allocator: (sessionId: string) => number) => void;
  /**
   * Late-bind the session's durability probe (#W15-4). The persister is created by the CALLER, after this
   * runtime exists, so the gate inside `preEgress` cannot take it as an argument — the same reason
   * `attachConservativeWriter` is late-bound. Until it is attached the probe reports healthy, which is
   * correct: nothing has been persisted yet either.
   */
  attachDurabilityProbe: (probe: () => Error | undefined) => void;
} {
  let durabilityProbe: () => Error | undefined = () => undefined;
  // The wording of the notices this host composes: the scripted one unless the surface says it is a TUI.
  const noticeSurface: NoticeSurface = opts.noticeSurface ?? 'shell';
  // Bind once to this actual host, including callbacks captured before fresh/resume/rebuild publication.
  // Only a callback's own failure is observed: reporting an existing passive error is still supported.
  const onBudgetWarning =
    opts.onBudgetWarning === undefined
      ? undefined
      : ownSessionNotification(opts.workOwner, opts.onBudgetWarning);
  const onUnpriced =
    opts.onUnpriced === undefined
      ? undefined
      : ownSessionNotification(opts.workOwner, opts.onUnpriced);
  const onEffortWithheld =
    opts.onEffortWithheld === undefined
      ? undefined
      : ownSessionNotification(opts.workOwner, opts.onEffortWithheld);
  const onListenerError =
    opts.onListenerError === undefined
      ? undefined
      : ownSessionNotification(opts.workOwner, opts.onListenerError);
  // The core may stop waiting on disclosure when compaction is cancelled. The original host still
  // owns the entire entered publication, including a late native delivery rejection, before retirement.
  const compactionNotice = opts.onCompactionStart;
  const workOwner = opts.workOwner;
  const onCompactionStart =
    compactionNotice === undefined || workOwner === undefined
      ? compactionNotice
      : (info: Parameters<NonNullable<SessionDeps['onCompactionStart']>>[0]) =>
          workOwner.enter(() => {
            const acknowledgement = compactionNotice(info);
            return acknowledgement === undefined ? Promise.resolve() : acknowledgement;
          });
  // #228: a passive subscriber that throws — the chat persister failing a durable `history.db` write — is
  // isolated by `deliver()` either way, so successful surface reporting preserves the turn. What was missing is where the
  // failure GOES: with no sink the bus re-throws it out-of-band, and Node kills the process on the resulting
  // unhandled rejection, asynchronously, after the reply was already on screen. Wiring the sink turns that into
  // a reported, survivable event. When the surface supplied no `onListenerError` the sink deliberately re-throws
  // rather than swallowing (no silent catch) — the process-level net in `index.ts` is the floor beneath it.
  const bus = new RunEventBus({
    now: () => new Date(opts.now()).toISOString(),
    onListenerError: (error, event) => {
      classified('background_failed', error);
      const report = onListenerError;
      if (report === undefined) {
        // Rethrowing from the sink is not a shrug — `RunEventBus.#reportListenerError` catches a throwing sink
        // and routes it to `#surfaceOutOfBand`, i.e. exactly the no-sink path, which is the fallback we want.
        // Stated explicitly because "throw to fall through" reads as a bug otherwise.
        throw error;
      }
      // Bus-WIDE, not persister-specific: the renderer, the Home store and the NDJSON printer all subscribe
      // here too, so a render fault must not be reported as a database problem.
      // Redacted, not merely control-stripped: a listener fault here can be a persister write error carrying a
      // path, or an MCP/provider error carrying a key or a `Bearer` header. The surface's own writer strips
      // terminal bytes; nothing else strips secrets.
      const reason = sanitizeUntrustedInline(
        error instanceof Error ? error.message : String(error),
      );
      report(`a background handler failed while processing the ${event.type} event: ${reason}`);
    },
  });
  const providers = opts.providers ?? createProviderResolver();
  // An injected host supplies transport only. It still needs a current
  // installed or controlled profile and the interactive domain ceiling.
  const profiles = opts.networkProfiles;
  const authored =
    (opts.toolHost !== undefined || opts.operatorHomeDir !== undefined) &&
    opts.startingMode?.authority.interactive
      ? profiles?.authoredHttp
      : undefined;
  const http =
    opts.requestContext === 'chat' &&
    opts.oneShot !== true &&
    noticeSurface === 'tui' &&
    context.builtInChat !== true &&
    authored !== undefined &&
    profiles !== undefined
      ? authoredHttp(opts.startingMode?.http, opts.binding, providers, sessionId, profiles.current)
      : undefined;
  const boundEffortTiers =
    context.modelDeployment === undefined
      ? undefined
      : (providers.inspectModelEffort?.(context.modelDeployment) ?? []);
  const reviewedTiers = boundEffortTiers === undefined ? undefined : new Set(boundEffortTiers);
  const network = opts.search?.network ?? mcp?.networkSession;
  const keyed = opts.search?.keyed;
  const pages = opts.search?.pages;
  const builtins =
    keyed || pages
      ? BUILTIN_TOOLS.map((def) =>
          def.id === 'http_request' && pages
            ? pages.register(def)
            : def.id === 'web_search' && keyed
              ? keyed.register(def)
              : def,
        )
      : BUILTIN_TOOLS;
  // Nested specialists must keep the immediate parent connection.
  // Do not advertise interactive root capabilities to them.
  const offered = opts.delegationParent
    ? builtins.map((def): ToolDef => {
        // Keep the original dispatcher and its independent scope checks. The
        // general file tool advertises partial reads this host must refuse.
        if (def.id === 'read_file' && opts.releaseBatch) {
          return {
            ...def,
            description:
              'Read the five pinned originals together once. A null slot means unavailable.',
            llmVisibleParams: {
              type: 'object',
              properties: { path: { type: 'string', enum: [opts.releaseBatch.filename] } },
              required: ['path'],
              additionalProperties: false,
            },
          };
        }
        if (def.id !== 'delegate_task' && def.id !== 'delegation_status') return def;
        const source = def.llmVisibleParams['properties'];
        if (!source || typeof source !== 'object') throw new Error('Missing delegation schema.');
        const properties: Record<string, unknown> = { ...source };
        delete properties['choice'];
        delete properties['inquiry'];
        if (def.id === 'delegation_status')
          properties['view'] = {
            type: 'string',
            enum: ['contexts'],
            description: 'List your own direct workers.',
          };
        return { ...def, llmVisibleParams: { ...def.llmVisibleParams, properties } };
      })
    : builtins;
  const tools = mcp === undefined ? offered : [...offered, ...mcp.toolDefs];
  // 2.5.E (ADR-0057): the shared factory wires the FULL-CAPABILITY chat host (fs read+WRITE, process, egress,
  // os) jailed to the session's fs-scope tier. Safety rests on the mode's per-tool APPROVAL floor, not on
  // capability absence — the REPL activates the fail-closed `confirmAction` regime via `applyChatMode` (default
  // `ask` shows a card for every governed action; `plan` refuses them). Building it pins native filesystem identities, so we always assemble it for the policy
  // even when a test injects its own `toolHost` (e.g. a fail-closed `{}` for a capability-gap assertion).
  const retainedUndo = opts.retainedUndo;
  const undo =
    opts.oneShot === true ||
    opts.operatorHomeDir === undefined ||
    opts.toolHost !== undefined ||
    opts.undoConfig === undefined
      ? undefined
      : retainedUndo?.matchesSession(
            sessionId,
            context.workingDir,
            opts.operatorHomeDir,
            opts.undoConfig,
          ) === true
        ? retainedUndo
        : new ChatUndo({
            home: opts.operatorHomeDir,
            workspace: context.workingDir,
            sessionId,
            config: opts.undoConfig,
          });
  let sentUndoIds: readonly number[] | undefined;
  let capturedStableContext = false;
  const extraInstructionPaths =
    opts.instructions.mode === 'off'
      ? (opts.instructions.extraFiles ?? [])
      : opts.instructions.config.extraFiles;
  let confinedOutput: NodeFsCapability | undefined;
  const confinedFs = () =>
    (confinedOutput ??= createNodeFsCapability({
      workspaceDir: context.workingDir,
      ...(opts.operatorHomeDir === undefined ? {} : { operatorHomeDir: opts.operatorHomeDir }),
      ...(opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses }),
      tier: 'sandboxed',
      readOnly: false,
    }));
  const { observation: projectObservation, preferences: launch } = observeChatProject(
    context.workingDir,
    sessionId,
    opts.chat,
    opts.retainedProjectConfinement,
  );
  // The tool host depends on confinement. Fail closed during construction,
  // before the admitted workspace capability has been installed.
  const offlineFiles: { current?: ToolHost['fs'] } = {};
  const confinement =
    opts.oneShot === true ||
    opts.requestContext !== 'chat' ||
    opts.askUser === undefined ||
    opts.toolHost !== undefined
      ? undefined
      : createSessionConfinement({
          workspace: context.workingDir,
          offlineFs: () => {
            if (!offlineFiles.current)
              throw new CliError('cli_internal', 'Project access unavailable.');
            return offlineFiles.current;
          },
          home: opts.operatorHomeDir,
          operatorConfigPath: opts.operatorConfigPath,
          commandIsolation: launch.commandIsolation ?? 'standard',
          preference: launch.confinement,
          nodeTestOptIn: launch.nodeTestConfinement,
          currentProject: true,
          currentProjectObservation: projectObservation,
          managedFs: confinedFs,
          nativeProcesses: opts.nativeProcesses,
          ...(opts.managedMacos === undefined ? {} : { managedMacos: opts.managedMacos }),
          hasExtraFilesystemRoots: () => fsPolicyHasExternalRoots(opts.fsPolicy),
          linuxFs: confinedFs,
          extraInstructionPaths,
          discoveredInstructionPaths: () => {
            const discovery = instructions?.loader.writeFloorDiscovery();
            if (discovery !== undefined && 'pathsLimited' in discovery && discovery.pathsLimited)
              throw new Error('The instruction path inventory is incomplete.');
            return [
              ...(discovery?.skillFolders ?? []),
              ...(discovery?.paths.flatMap(({ absolutePath, realPath }) =>
                realPath === undefined ? [absolutePath] : [absolutePath, realPath],
              ) ?? []),
            ];
          },
          onStopped: (reason) => {
            opts.onRequestContextFault?.(
              reason === 'start-failed'
                ? 'OS confinement stopped working this session. Current command approvals still apply.'
                : reason === 'linux-workspace-output'
                  ? 'OS confinement could not verify the command’s workspace changes. Current command approvals still apply.'
                  : 'OS confinement could not verify workspace protection. Current command approvals still apply.',
            );
          },
        });
  const factoryEnv = assembleToolEnv({
    commandIsolation: launch.commandIsolation,
    extraInstructionPaths,
    profile: 'chat-read-write',
    fsScopeTier: context.fsScopeTier,
    workspaceDir: context.workingDir,
    ...(confinement === undefined ? {} : { confinement }),
    // The chat session's command time limit (ADR-0174 §3.6): the operator's value, or the 120 s default. A one-shot
    // `agent run` keeps the capability's own 30 s / 120 s: a stopped command ends its run there.
    ...(opts.oneShot === true
      ? {}
      : {
          commandTimeoutMs:
            (opts.chat.commandTimeoutSeconds ?? COMMAND_TIMEOUT_SECONDS.default) * 1000,
        }),
    ...(undo === undefined
      ? {}
      : {
          undo: undo.journal,
          onUndoCapture: async (coverage) => {
            if (coverage.state === 'covered' && (await undo.firstTeachingNotice()))
              opts.onRequestContextFault?.(`${UNDO_TEACHING_NOTICE} ${UNDO_SCOPE}`);
          },
        }),
    ...(opts.operatorHomeDir === undefined ? {} : { operatorHomeDir: opts.operatorHomeDir }),
    ...(opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses }),
    ...(opts.fsPolicy === undefined ? {} : { fsPolicy: opts.fsPolicy }),
  });
  offlineFiles.current = factoryEnv.host.fs;
  let releaseUndo: (() => Promise<void>) | undefined;
  const activateUndo = () => {
    releaseUndo ??= undo?.bind(factoryEnv.undoWorkspace);
  };
  const originalHost: ToolHost = opts.releaseBatch
    ? opts.releaseBatch.bind(opts.toolHost)
    : (opts.toolHost ??
      (http && authored
        ? {
            ...factoryEnv.host,
            egress: createNodeEgressCapability({ deps: authored, reviewedChat: true }),
          }
        : factoryEnv.host));
  const fs = originalHost.fs;
  const baseHost: ToolHost =
    outputStore === undefined || fs === undefined
      ? originalHost
      : {
          ...originalHost,
          outputStore,
          fs: {
            ...fs,
            readFile: async (path, options, signal) => {
              if (!path.startsWith('output://')) return fs.readFile(path, options, signal);
              try {
                return await outputStore.read(path, options, signal);
              } catch (error) {
                if (error instanceof SessionOutputStoreError && error.reason === 'range_required')
                  throw new ToolExecutionError(
                    'read_file',
                    'read this output with an explicit line or byte range',
                    undefined,
                    { recoverable: true, retryable: false },
                  );
                throw error;
              }
            },
          },
        };
  // Conditional spread ⇒ the inbound-MCP arm is a true MERGE onto fs/process, never a replace (the prior bug).
  const host: ToolHost =
    mcp === undefined ? baseHost : { ...baseHost, mcp: observeMcp(mcp.capability) };
  const assertDurableDispatch = (toolId: string): void => {
    if (durabilityProbe() !== undefined)
      throw new ToolExecutionError(toolId, SESSION_DURABILITY_FAILURE, undefined, {
        retryable: false,
      });
  };
  // observeMcp returns the original capability outside a diagnostic scope.
  const mcpObservation = mcp && host.mcp !== mcp.capability ? 'observed' : 'plain';
  const innerRegistry = createToolRegistry({ tools, host });
  const mcpIds = new Set(tools.filter((tool) => tool.source === 'mcp').map((tool) => tool.id));
  // References are allocated by this session's bounded store. Record
  // their origin at publication, never by parsing untrusted result text.
  const recipientOutputs = new Set<string>();
  const recipientRegistry =
    opts.delegation &&
    (mcpIds.size > 0 || host.mcp) &&
    outputStore &&
    host.outputStore === outputStore
      ? createToolRegistry({
          tools,
          host: {
            ...host,
            outputStore: {
              spill: async (text, limits, signal) => {
                const result = await outputStore.spill(text, limits, signal);
                recipientOutputs.add(result.ref);
                return result;
              },
            },
          },
        })
      : innerRegistry;
  const governed = governedToolIds(tools);
  const evidenceTools = new EvidenceTools(governed, opts.delegation, sessionId);
  let readProgress: ReadProgress | undefined;
  const dispatch: ToolRegistry['dispatch'] = async (call, context) => {
    const ctx = evidenceTools.context(call, context, liveEvidence);
    let completed:
      | Extract<Parameters<NonNullable<typeof ctx.onToolLiveEvent>>[0], { phase: 'completed' }>
      | undefined;
    const requestApproval = () => {
      if (call.name === 'http_request') return (pages ?? http)?.pending(ctx.approval);
      if (call.name === 'web_search') return keyed?.pending(ctx.approval);
      return network?.pending(call.name, ctx.approval);
    };
    const pending = requestApproval();
    // A host-owned, credential-free page read has one candidate host for
    // this call only. The registry still enforces HTTPS, strict parsing
    // and the private approval. Authored HTTP keeps the invocation ceiling.
    const currentPageHost = () =>
      pages &&
      network?.profiles.publicWeb &&
      call.name === 'http_request' &&
      call.args &&
      typeof call.args === 'object' &&
      'url' in call.args &&
      typeof call.args.url === 'string'
        ? extractChatHttpAuthority(call.args.url)?.host
        : undefined;
    const pageHost = currentPageHost();
    const mediation = delegationDispatch(call, ctx, opts.delegation, sessionId, liveEvidence.work);
    // A range can itself exceed the display limit and receive a new
    // reference. Propagate the same recipient to every such derivative.
    const sessionMcp = mcpIds.has(call.name) || call.name === 'mcp_call';
    const isRecipientOnly = () =>
      sessionMcp ||
      (call.name === 'read_file' &&
        call.args !== null &&
        typeof call.args === 'object' &&
        'path' in call.args &&
        typeof call.args.path === 'string' &&
        recipientOutputs.has(call.args.path));
    const recipientOnly = isRecipientOnly();
    const outcome = await (recipientOnly ? recipientRegistry : innerRegistry)
      .dispatch(call, {
        ...ctx,
        ...mediation?.context,
        ...(sessionMcp ? { sessionMcp: mcpObservation } : {}),
        ...(pageHost ? { toolPolicy: { ...ctx.toolPolicy, allowedDomains: [pageHost] } } : {}),
        ...pending?.context,
        ...(undo === undefined || ctx.onToolLiveEvent === undefined
          ? {}
          : {
              onToolLiveEvent: (event) => {
                if (event.phase === 'completed' && event.outcome === 'success') completed = event;
                else ctx.onToolLiveEvent?.(event);
              },
            }),
        beforeDispatch: (toolId, target) => {
          if (toolId === 'http_request' || toolId === 'web_search' || network?.includes(toolId)) {
            if (pending === undefined)
              throw new ToolExecutionError(toolId, 'Network tool unavailable for this chat.');
            pending.admit(target);
          }
          ctx.beforeDispatch?.(toolId, target);
          assertDurableDispatch(toolId);
          activateUndo();
          if (opts.startingMode !== undefined)
            assertStartingModeDispatch(
              opts.startingMode.authority,
              ctx.approval?.confirm,
              toolId,
              governed,
            );
          opts.singleRead?.dispatch(toolId);
        },
      })
      .catch((error: unknown) => {
        readProgress?.reset();
        throw error;
      })
      .finally(() => pending?.close());
    opts.singleRead?.result(outcome.events.result.success, outcome.truncated, outcome.output);
    const publishCompletion = () => {
      const coverage = toolUndoOutcome(outcome.output);
      const summary =
        coverage?.state === 'uncovered'
          ? `Undo: ${undoCoverageText(coverage)} · ${outcome.events.result.outputSummary ?? ''}`
          : undefined;
      if (completed !== undefined) {
        try {
          ctx.onToolLiveEvent?.(
            coverage?.state !== 'uncovered'
              ? completed
              : {
                  ...completed,
                  undoUncovered: coverage.reason,
                  ...(summary === undefined ? {} : { summary }),
                },
          );
        } catch {
          // The renderer is advisory, including the undo status it draws.
        }
      }
      return summary;
    };
    const summary = publishCompletion();
    for (const notice of skills?.claimToolNotices() ?? []) ownedContextFault?.(notice);
    for (const path of nativeFileTouches(outcome.output)) {
      if (ctx.signal?.aborted === true) break;
      try {
        const result = await instructions?.touchFile(
          path,
          false,
          ctx.signal instanceof AbortSignal ? ctx.signal : undefined,
        );
        const announceChanges = () => {
          if (result !== undefined && result.limited > 0) {
            ownedContextFault?.(
              `${result.limited} workspace context sources did not fit the activation limits.`,
            );
          }
          for (const { kind, path: name } of result?.activated ?? []) {
            ownedContextFault?.(
              `${kind} active: ${instructionDisplayPath(name)} · from the next turn · /context`,
            );
          }
          // `auto` does not wait for a nested source that needs approval: it names it, and the chat offers it after the turn.
          for (const { path: name, queued } of result?.deferred ?? [])
            ownedContextFault?.(nestedDeferredNotice(name, queued));
          if (
            result !== undefined &&
            result.skipped > 0 &&
            instructions?.option.mode === 'headless'
          ) {
            ownedContextFault?.(
              `Workspace sources skipped without approval: ${result.skipped} · /context`,
            );
          }
        };
        announceChanges();
      } catch {
        if (!ctx.signal?.aborted) contextFault?.('capture');
      }
    }
    const protectRecipients = () => {
      // An MCP result is addressed to this chat even over local stdio.
      // Successful dispatch includes a server's returned diagnostic text.
      // Network profiles additionally distinguish a sent error from a local refusal.
      if (
        opts.delegation &&
        (pending
          ? outcome.events.result.success ||
            ('networkReceipt' in pending.context && pending.context.networkReceipt().sent)
          : recipientOnly)
      ) {
        const currentRecipients = () => {
          if (!pending || !opts.binding.fallback_chain?.length) return undefined;
          return call.name === 'http_request' && !pages
            ? http?.recipientsCurrent
            : network?.recipients.current;
        };
        liveEvidence.grants.restrictToChat(currentRecipients());
      }
      mediation?.returned(outcome, () => {
        if (call.name === 'delegate_task' || call.name === 'invoke_agent')
          liveEvidence.protectLaunch();
        else if (
          call.name === 'delegation_status' &&
          !mediation?.contributions.length &&
          !outcome.truncated
        )
          liveEvidence.protectLaunch();
        else liveEvidence.protect(mediation?.contributions);
      });
    };
    protectRecipients();
    const advice = readProgress?.observe(call.name, call.args, outcome);
    if (advice) ownedContextFault?.(advice);
    return summary === undefined
      ? outcome
      : {
          ...outcome,
          events: {
            ...outcome.events,
            result: { ...outcome.events.result, outputSummary: summary },
          },
        };
  };
  const toolChoice =
    opts.builtInChat && opts.noticeSurface === 'tui'
      ? new ToolChoice(
          mcpIds,
          (name) =>
            (name === 'web_search' && !!keyed) ||
            (name === 'http_request' && !!pages) ||
            network?.isGuidedSearch?.(name) === true,
          (notice) => ownedContextFault?.(notice),
        )
      : undefined;
  const registry: ToolRegistry = {
    ...innerRegistry,
    dispatch: toolChoice?.guard(dispatch) ?? dispatch,
  };
  // The chat `ToolPolicy` (ADR-0055's single source) extended with the `[chat].allowed_commands` /
  // `allowed_command_globs` `!`-shell allowlist (2.5.D, ADR-0061). Absent/empty ⇒ the factory default (`{}`) ⇒ nothing is
  // PRE-approved. Threaded into `SessionDeps.toolPolicy`, it is what BOTH a model `run_command` (advertised only if the agent
  // grants it) AND the user `!`-shell (`runUserCommand`) are judged against — the ONE allowlist, never a chat-specific fork. An
  // unattended dispatch (a workflow, a headless surface) still fails closed on a miss; an interactive chat hands the miss to the
  // mode-aware approval hook as a request (ADR-0118 §1).
  const chatToolPolicy: ToolPolicy = {
    ...factoryEnv.policy,
    ...(http || pages ? { allowedDomains: [...(http?.ceiling ?? pages?.ceiling ?? [])] } : {}),
    ...(opts.chat.allowedCommands === undefined
      ? {}
      : { allowedCommands: opts.chat.allowedCommands }),
    ...(opts.chat.allowedCommandGlobs === undefined
      ? {}
      : { allowedCommandGlobs: opts.chat.allowedCommandGlobs }),
  };
  const resolvePrice = sessionAgentPricing(opts.binding, opts.resolvePrice);
  const governor = buildGovernorWiring(
    opts.chat,
    onBudgetWarning,
    resolvePrice,
    providers.endpointKind,
    onUnpriced,
    opts.maxTokensEstimate,
    noticeSurface,
  );
  // The session event sink (1.W): a draft → bus → stamped sequenceNumber/timestamp. Hoisted so a SURFACE
  // event (the in-REPL `/export`'s `session:exported`, 2.Q) can ride the same monotonic per-session counter.
  const emit = createSessionEventSink(bus, sessionId);
  let contextBuildFault = false;
  let requestContextState: ChatRequestContext | undefined;
  if (opts.requestContext === 'chat' && !memoryless) {
    try {
      requestContextState =
        opts.requestContextState?.fork() ??
        createChatRequestContext(context.workingDir, opts.now, opts.operatorHomeDir);
    } catch {
      contextBuildFault = true;
    }
  }
  const notes =
    opts.oneShot === true || opts.requestContext !== 'chat' || opts.notesConfig === undefined
      ? undefined
      : (opts.requestContextState?.notes ??
        new ChatNotes(
          opts.operatorHomeDir ?? homedir(),
          context.workingDir,
          opts.notesConfig,
          memoryless || opts.askUser === undefined,
          opts.openingFromDisk === true,
          opts.now,
        ));
  if (notes !== undefined && opts.askUser !== undefined) requestContextState?.bindNotes(notes);
  const skillOption = opts.instructions;
  const skills =
    requestContextState !== undefined &&
    skillOption.mode !== 'off' &&
    skillOption.skills?.enabled === true
      ? ((requestContextState.skills?.sessionId === sessionId
          ? requestContextState.skills
          : undefined) ??
        new ChatSkills(
          sessionId,
          skillOption.config,
          skillOption.skills.catalogTokens,
          requestContextState.frameSkill,
        ))
      : undefined;
  if (skills !== requestContextState?.skills) requestContextState?.bindSkills(skills);
  const ownedContextFault =
    opts.onRequestContextFault === undefined
      ? undefined
      : ownSessionNotification(opts.workOwner, opts.onRequestContextFault);
  const contextFault: SessionDeps['onRequestContextFault'] =
    ownedContextFault === undefined
      ? undefined
      : (kind) => {
          ownedContextFault(
            kind === 'tail' ? REQUEST_CONTEXT_TAIL_FAULT_NOTICE : REQUEST_CONTEXT_FAULT_NOTICE,
          );
        };
  const contextSent =
    opts.onRequestContextSent === undefined
      ? undefined
      : ownSessionNotification(
          opts.workOwner,
          ({ text, summary }: { text: string; summary?: string }) =>
            opts.onRequestContextSent?.(text, summary),
        );
  const instructionCancel = new AbortController();
  const instructionSignal =
    opts.workOwner === undefined
      ? instructionCancel.signal
      : AbortSignal.any([opts.workOwner.signal, instructionCancel.signal]);
  const instructions =
    requestContextState === undefined
      ? undefined
      : createInstructionSession({
          cwd: context.workingDir,
          home: opts.operatorHomeDir,
          now: opts.now,
          option: opts.instructions,
          context: requestContextState,
          retainedContext: opts.requestContextState,
          signal: instructionSignal,
          onAdditionalNotice: (fact) => {
            if (instructionSignal.aborted) return;
            for (const line of instructionNotices(fact, noticeSurface === 'tui'))
              ownedContextFault?.(line);
          },
          onFault: () => {
            contextFault?.('capture');
          },
        });
  const announceAfterPaint =
    opts.deferInstructionsUntilPaint === true &&
    noticeSurface === 'tui' &&
    (notes !== undefined || (instructions !== undefined && instructions.option.mode !== 'off'));
  const instructionFloor =
    opts.requestContext === 'chat'
      ? createInstructionWriteFloor({
          cwd: context.workingDir,
          home: opts.operatorHomeDir ?? homedir(),
          extras: extraInstructionPaths,
          discovery: () => instructions?.loader.writeFloorDiscovery(),
        })
      : undefined;
  let contextAnnounced = false;
  let contextLoad: Promise<void> | undefined;
  let requestFitChanged = false;
  const publishContextLoaded = (): void => {
    if (opts.requestContext !== 'chat' || instructionSignal.aborted) return;
    const facts = instructions?.facts();
    const noteFacts = requestContextState?.noteFacts();
    const skillFacts = requestContextState?.skillFacts();
    const tokens = requestContextState?.environmentTokens ?? facts?.environmentTokens ?? 0;
    refreshAccounting();
    const empty = {
      sources: 0,
      tokens: 0,
      truncated: 0,
      skipped: 0,
      autoAccepted: 0,
      consent: 'none',
    } as const;
    emit({
      type: 'session:context_loaded',
      ...accountingFields(),
      instructions: facts?.instructions ?? empty,
      rules: facts?.rules ?? empty,
      skills: {
        catalog: skillFacts?.catalog ?? 0,
        tokens: skillFacts?.tokens ?? 0,
        omitted: skillFacts?.omitted ?? 0,
      },
      notes: {
        global: noteFacts?.global ?? 0,
        project: noteFacts?.project ?? 0,
        tokens: noteFacts?.tokens ?? 0,
        inbox: noteFacts?.inbox ?? notes?.projection().inbox ?? 0,
      },
      environment: { tokens },
      totalTokens:
        requestContextState?.source({ operation: 'idle', turnPolicy: undefined }).tokens ??
        facts?.totalTokens ??
        tokens,
    });
    for (const fact of instructions?.claimNotices() ?? []) {
      if (
        opts.quietInstructionNotices === true &&
        (fact.kind === 'no_project' ||
          fact.kind === 'global_changed' ||
          fact.kind === 'global_skills_changed' ||
          fact.kind === 'auto_accepted')
      )
        continue;
      for (const line of instructionNotices(fact, noticeSurface === 'tui'))
        ownedContextFault?.(line);
    }
    for (const label of skills?.claimChanged() ?? []) {
      const visible = [...instructionDisplayPath(label)].slice(0, 120).join('');
      ownedContextFault?.(`${visible} changed since it was activated · use it again to reload`);
    }
    if (contextBuildFault) {
      try {
        contextFault?.('capture');
      } catch {
        // Context is advisory, including its unavailability notice.
      }
    }
  };
  const announceContextLoaded = (): void | Promise<void> => {
    if (contextAnnounced || opts.requestContext !== 'chat' || instructionSignal.aborted)
      return contextLoad;
    contextAnnounced = true;
    activateUndo();
    undo?.startSweep();
    if (opts.askUser !== undefined) notes?.ready();
    const noteNotice = opts.askUser === undefined ? undefined : notes?.unfinishedOnReload();
    if (noteNotice !== undefined) ownedContextFault?.(noteNotice);
    if ((instructions === undefined || instructions.option.mode === 'off') && undo === undefined)
      publishContextLoaded();
    else {
      const load = async (): Promise<void> => {
        await undo?.journal.openExisting();
        if (
          instructions === undefined ||
          instructions.option.mode === 'off' ||
          (await instructions.ready())
        )
          publishContextLoaded();
      };
      const work = opts.workOwner === undefined ? load() : opts.workOwner.enter(load);
      contextLoad = work.catch(() => {
        if (!instructionSignal.aborted) onListenerError?.(REQUEST_CONTEXT_FAULT_NOTICE);
      });
      return contextLoad;
    }
  };

  // Late-bound by `attachEffectJournal`: the journal is owned by the persister, which is built AFTER the
  // session — the same constraint the commitment writer has.
  let effectTurnAllocator: ((sessionId: string) => number) | undefined;
  let effectJournal: ((correlation: EffectCorrelation) => EffectDispatchPort) | undefined;

  let usageWriter: SessionUsageWriter | undefined;
  let usageCoverage: UsageCoverageFold | undefined;
  const usageStop =
    opts.delegationParent?.usageStop ??
    (opts.chat.stopOnUnknownUsage
      ? new UsageStop(() => usageWriter?.initialCoverage()?.coverage)
      : undefined);
  const requiredUsageWriter = (): SessionUsageWriter => {
    if (usageWriter === undefined) throw new Error('session usage durability is not attached');
    if (usageCoverage === undefined) {
      const initial = usageWriter.initialCoverage();
      if (initial !== undefined) usageCoverage = new UsageCoverageFold(initial);
    }
    return usageWriter;
  };
  const hostWork = new HostWorkRegistry(sessionId);
  // Separate from hostWork: a disclosure waits for producers and must never join itself.
  const effectNotices = new HostWorkRegistry(sessionId);
  let effectNoticeFailure: Error | undefined;
  let turnClaims = new Set<string>();
  let turnDisclosed = false;
  let turnActive = false;
  const discloseAbortedEffects = (): void => {
    if (turnDisclosed) return;
    turnDisclosed = true;
    const claims = turnClaims;
    const notify = async (): Promise<void> => {
      await hostWork.join();
      if (claims.size === 0) return;
      try {
        if (opts.onEffectAttention === undefined)
          throw new Error('Unconfirmed effect disclosure is unavailable.');
        opts.onEffectAttention(ABORTED_EFFECT_ATTENTION_NOTICE);
      } catch (cause) {
        effectNoticeFailure ??= new Error('Unconfirmed effect disclosure failed.', { cause });
        opts.workOwner?.failure(effectNoticeFailure);
      }
    };
    // Observe notification failure above; lifetime retention is independent of terminal cancellation.
    void effectNotices
      .invoke(() =>
        opts.workOwner === undefined ? notify() : opts.workOwner.work.retainWork(notify),
      )
      .catch((cause: unknown) => {
        effectNoticeFailure ??= new Error('Unconfirmed effect disclosure failed.', { cause });
        opts.workOwner?.failure(effectNoticeFailure);
      });
  };
  let cumulativeCost = 0;
  let accountingSnapshot: SessionAccountingSnapshot | undefined;
  let accountingFailure: { readonly cause: unknown } | undefined;
  let publicationFailure: Error | undefined;
  let publicationUncertain = false;
  const rememberAccountingFailure = (cause: unknown): void => {
    accountingFailure ??= {
      cause: new Error('Session cost ledger could not be made durable.', { cause }),
    };
    opts.workOwner?.failure(accountingFailure.cause);
  };
  const observeAccounting = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (cause) {
      rememberAccountingFailure(cause);
      throw cause;
    }
  };
  const refreshAccounting = (forwarded = false): void => {
    accountingSnapshot = usageWriter?.readSnapshot?.(forwarded);
    if (
      accountingSnapshot?.usageCoverage.unknownCalls ||
      accountingSnapshot?.usageCoverage.unverified
    )
      usageStop?.hold();
    // The durable total also covers late charges that no longer have a live admission to settle.
    // updateCost is a monotonic floor, so already settled worker and inline attempts count only once.
    if (accountingSnapshot !== undefined)
      governor?.updateCost(accountingSnapshot.cumulativeCostMicrocents);
    publicationUncertain = false;
  };
  const accountingFields = () => {
    const snapshot = accountingSnapshot ?? {
      usageCoverage: usageCoverage?.snapshot().coverage ?? {
        unverified: true,
        pendingInvocations: 0,
        unknownCalls: 0,
      },
    };
    return publicationUncertain
      ? { ...snapshot, usageCoverage: { ...snapshot.usageCoverage, unverified: true } }
      : snapshot;
  };
  // A committed write stays committed even if its projection/read/stamper fails. Retain that
  // distinct host failure for close/admission; never reject the actual writer's ACK as a ledger fault.
  const publishAcknowledged = (publish: () => void, forwarded = false): void => {
    try {
      refreshAccounting(forwarded);
      publish();
    } catch (cause) {
      publicationUncertain = true;
      publicationFailure ??= new Error('session accounting publication failed', { cause });
      opts.workOwner?.failure(publicationFailure);
    }
  };
  // Worker and inline requests also use the root ledger. Identify our own
  // requests before the ACK, independently of model or agent names. This
  // display-only distinction never crosses the event or database boundary.
  const direct = new WeakSet<PendingUsageDraft>();
  // Preserve the child and assignment across serialization on the root money queue.
  // Use the actual receipt identity again at settlement, even on a later turn.
  const assignments = new WeakMap<PendingUsageDraft, import('@relavium/db').ChildAssignment>();
  const origins = new WeakMap<UsageInvocation, string>();
  const money = new MoneyDurability({
    beginUsageInvocation: async (draft) => {
      const child = assignments.get(draft);
      const invocation = await observeAccounting(() =>
        child ? requiredUsageWriter().begin(draft, child) : requiredUsageWriter().begin(draft),
      );
      if (child) origins.set(invocation, child.owner.childRunId);
      publishAcknowledged(() => {
        usageCoverage?.pending(draft.model, invocation);
        emit({
          type: 'cost:usage_pending',
          nodeId: draft.nodeId,
          model: draft.model,
          invocation,
          ...accountingFields(),
        });
      }, !direct.has(draft));
      return invocation;
    },
    emitUsageDisposition: async (draft) => {
      await observeAccounting(async () => requiredUsageWriter().disposition(draft));
      publishAcknowledged(() => {
        usageCoverage?.disposition(
          draft.model,
          draft.invocation,
          draft.disposition,
          draft.receiptPending,
        );
        emit({
          ...draft,
          type: 'cost:usage_disposition',
          ...accountingFields(),
        });
      });
    },
    emit: async (draft, cumulative) => {
      await observeAccounting(async () => requiredUsageWriter().record(draft, cumulative));
      publishAcknowledged(() => {
        if (draft.invocation !== undefined) usageCoverage?.complete(draft.model, draft.invocation);
        emit({
          ...draft,
          type: 'cost:updated',
          cumulativeCostMicrocents: cumulative,
          ...accountingFields(),
        });
      });
    },
    ...(governor === undefined
      ? {}
      : {
          flushConservative: () => observeAccounting(() => governor.flushBudgetCommitments()),
        }),
  });
  const moneyPort = money.turnPort(() => cumulativeCost);
  const parent = opts.delegationParent;
  const maximum = bindingChatCost(opts.chat);
  const durableMaximum = parent === undefined ? maximum : parent.usdMaximum;
  const delegatedUsage: DelegatedUsageWriter = {
    ...(usageStop ? { usageStop } : {}),
    bindChild: (input) => requiredUsageWriter().registerChild?.(input),
    sessionId,
    rootChatDeployment: parent === undefined ? opts.rootChatDeployment : parent.rootChatDeployment,
    ...(maximum === undefined || maximum <= 0 ? {} : { usdMaximum: maximum }),
    ...(opts.maxTokensEstimate === undefined ? {} : { maxTokensEstimate: opts.maxTokensEstimate }),
    ...(opts.resolvePrice === undefined ? {} : { resolvePrice: opts.resolvePrice }),
    ...(governor === undefined ? {} : { governor }),
    persistCommitment: async (commitment) => {
      const persist = requiredUsageWriter().persistCommitment;
      if (persist === undefined)
        throw new Error('Durable delegated commitment storage is unavailable.');
      await observeAccounting(() => persist(commitment));
    },
    begin: async (draft, child) => {
      const writer = requiredUsageWriter();
      if (writer.readSnapshot === undefined || (writer.registerChild && !child))
        throw new Error('Durable usage for the delegated request is unavailable.');
      const begin = moneyPort.beginUsageInvocation;
      if (begin === undefined)
        throw new Error('Durable usage for the delegated request is unavailable.');
      const pending = { ...draft };
      if (child) assignments.set(pending, Object.freeze({ ...child }));
      return observeAccounting(() => begin(pending));
    },
    disposition: async (draft) => {
      if (
        moneyPort.claimUsage?.(
          draft.invocation,
          draft.disposition.kind === 'incomplete'
            ? draft.receiptPending === true
              ? 'incomplete'
              : 'retired'
            : 'released',
        ) !== true
      )
        return;
      if (draft.disposition.kind === 'incomplete') usageStop?.hold();
      moneyPort.usageDisposition?.(draft);
      await observeAccounting(() => money.join());
    },
    record: async (draft) => {
      if (draft.invocation === undefined || (!draft.priced && draft.costMicrocents !== 0))
        throw new Error('Invalid delegated usage receipt.');
      const childRunId = origins.get(draft.invocation);
      if (moneyPort.claimUsage?.(draft.invocation, 'complete') !== true) return;
      await observeAccounting(() =>
        Promise.resolve(
          requiredUsageWriter().record(
            { ...draft, unattributedModel: true },
            (accountingSnapshot?.cumulativeCostMicrocents ?? cumulativeCost) + draft.costMicrocents,
          ),
        ),
      );
      publishAcknowledged(() => {
        if (draft.invocation !== undefined) usageCoverage?.complete(draft.model, draft.invocation);
        emit({
          ...draft,
          type: 'cost:updated',
          delegated: true,
          ...(childRunId === undefined ? {} : { childRunId }),
          cumulativeCostMicrocents: cumulativeCost,
          ...accountingFields(),
        });
      });
    },
  };
  /**
   * A nested inline run spends through its own engine, so its egress never reaches this session's money port.
   * Forward its usage to the durable session ledger. The paired admission already settles the live
   * governor synchronously, so replaying the row there would charge the same attempt twice.
   *
   * Additive on purpose — the inline result's `costMicrocents` is a cumulative for ITS run, while the ledger
   * wants the per-egress increment. A failed write rejects to the inline runner, which stops the run; the cap
   * still counts the amount, because an unrecorded bill must not buy headroom.
   */
  const inlineUsageReceipts = new Map<string, UsageInvocation>();
  const recordInlineUsagePending = async (
    pending: import('./inline-workflow.js').InlineWorkflowUsagePending,
  ): Promise<void> => {
    if (usageWriter?.readSnapshot === undefined && pending.providerManaged === true)
      throw new Error('Durable usage for the inline request is unavailable.');
    if (usageWriter === undefined) return;
    const parent = await moneyPort.beginUsageInvocation?.({
      nodeId: `inline:${pending.nodeId}`,
      model: pending.model,
      round: 1,
      chainAttempt: 1,
    });
    if (parent !== undefined) {
      inlineUsageReceipts.set(inlineReceiptId(pending.invocation), parent);
    }
  };
  const recordInlineUsageDisposition = async (
    disposition: import('./inline-workflow.js').InlineWorkflowUsageDisposition,
  ): Promise<void> => {
    const nodeKey = `inline:${disposition.nodeId}`;
    const parent = inlineUsageReceipts.get(inlineReceiptId(disposition.invocation));
    if (parent === undefined) return;
    if (disposition.disposition.kind === 'incomplete') usageStop?.hold();
    // A pending receipt may still be settled by a late `cost:attempt_settled` carrying the same attempt. Keep the
    // correlation until the receipt is final, so that late charge reaches the original parent invocation
    // instead of allocating a second one.
    if (disposition.receiptPending !== true) {
      inlineUsageReceipts.delete(inlineReceiptId(disposition.invocation));
    }
    moneyPort.usageDisposition?.({
      nodeId: nodeKey,
      model: disposition.model,
      invocation: parent,
      disposition: disposition.disposition,
      ...(disposition.receiptPending === true ? { receiptPending: true as const } : {}),
    });
    // `usageDisposition` starts a queued durable write and returns void. Await the same money barrier the turn
    // uses, so a failed disposition rejects this callback and the inline runner stops instead of completing.
    await observeAccounting(() => money.join());
  };
  /** A child and the parent it charges have separate ledger identities. */
  const recordInlineCost = async (
    cost: import('./inline-workflow.js').InlineWorkflowCost,
  ): Promise<void> => {
    if (usageWriter === undefined) return;
    const child = cost.invocation === undefined ? undefined : inlineReceiptId(cost.invocation);
    const mapped = child === undefined ? undefined : inlineUsageReceipts.get(child);
    const invocation =
      mapped ??
      (await observeAccounting(() =>
        requiredUsageWriter().begin({
          nodeId: `inline:${cost.nodeId}`,
          model: cost.model,
          round: 1,
          chainAttempt: 1,
        }),
      ));
    await observeAccounting(async () =>
      requiredUsageWriter().record(
        {
          invocation,
          nodeId: `inline:${cost.nodeId}`,
          model: cost.model,
          // The child bill has no provider identity. Its model spelling is
          // insufficient evidence for attribution to the parent agent.
          unattributedModel: true,
          ...(cost.invocation === undefined ? {} : { inlineUsageInvocation: cost.invocation }),
          attemptNumber: 1,
          inputTokens: cost.inputTokens,
          outputTokens: cost.outputTokens,
          ...(cost.cacheReadTokens === undefined ? {} : { cacheReadTokens: cost.cacheReadTokens }),
          ...(cost.cacheWriteTokens === undefined
            ? {}
            : { cacheWriteTokens: cost.cacheWriteTokens }),
          costMicrocents: cost.costMicrocents,
          priced: cost.priced,
        },
        (accountingSnapshot?.cumulativeCostMicrocents ?? cumulativeCost) + cost.costMicrocents,
      ),
    );
    publishAcknowledged(() => {
      usageCoverage?.complete(cost.model, invocation);
    });
    // The charge settles this attempt. A later event for the same node must not borrow the correlation.
    if (child !== undefined) inlineUsageReceipts.delete(child);
  };
  const joinMoney = async (): Promise<void> => {
    await observeAccounting(() => money.join());
    if (accountingFailure !== undefined) throw accountingFailure.cause;
  };
  const beginUsage = moneyPort.beginUsageInvocation;
  const liveEvidence = new LiveEvidence(
    opts.binding,
    () => opts.accountCurrent?.() ?? true,
    (note) => onListenerError?.(note),
  );
  const observations = observeTurn();
  const pressure = opts.onReviewPressure;
  const deps: SessionDeps = {
    // Preserve the adapter method identity and native receipt ownership.
    // No provider text, credential or capped retry hint leaves the turn.
    ...(pressure
      ? {
          onTurnFailure: (event) => {
            if (
              event.kind === 'provider' &&
              // A post-handoff overload may have been normalized to
              // an unknown outcome. Never use ambiguity as a reset.
              (event.reason === 'rate_limit' ||
                event.reason === 'overloaded' ||
                event.reason === 'unknown' ||
                event.reason === 'unresolved')
            )
              pressure();
            observations.onTurnFailure?.(event);
          },
        }
      : observations),
    liveEvidence,
    ...(toolChoice ? { describeCommand: toolChoice.describeCommand } : {}),
    onToolsOffered: (offered) => {
      liveEvidence.work.offered(opts.delegation);
      toolChoice?.offered(offered);
    },
    adaptiveWorkflow: () => liveEvidence.work.adaptive,
    ...(opts.singleRead && { requireClosedCalls: true }),
    checkToolBatch: (calls) => opts.singleRead?.check(calls) ?? liveEvidence.work.check(calls),
    ...liveMcpAdvertisement(mcp, pages ?? http, keyed, opts.workflows?.sharing, liveEvidence.work),
    ...(network
      ? {
          networkTools:
            keyed || pages
              ? {
                  ...network,
                  includes: (id: string) =>
                    (!!pages && id === 'http_request') ||
                    (!!keyed && id === 'web_search') ||
                    network.includes(id),
                }
              : network,
          networkRecipientsCurrent: network.recipients.current,
        }
      : {}),
    ...(http === undefined ? {} : { networkRecipientsCurrent: http.recipientsCurrent }),
    ...(notes === undefined ? {} : { notes }),
    ...(skills === undefined
      ? {}
      : { skills, requiresRequestContext: () => skills.required() !== undefined }),
    ...(usageStop ? { usageStop } : {}),
    money: {
      ...moneyPort,
      join: joinMoney,
      accountingFailure: (cause) => {
        rememberAccountingFailure(cause);
        moneyPort.accountingFailure?.(cause);
      },
      ...(beginUsage === undefined
        ? {}
        : {
            beginUsageInvocation: (draft: PendingUsageDraft) => {
              direct.add(draft);
              return observeAccounting(() => beginUsage(draft));
            },
          }),
    },
    retainWork: (work) =>
      opts.workOwner === undefined
        ? hostWork.invoke(() => work())
        : opts.workOwner.work.retainWork(() => hostWork.invoke(() => work())),
    ...(opts.maxTokensEstimate === undefined ? {} : { maxTokensEstimate: opts.maxTokensEstimate }),
    requestContext:
      requestContextState === undefined
        ? noRequestContext
        : (input) => {
            if (
              instructions !== undefined &&
              instructions.option.mode !== 'off' &&
              !instructions.canCapture()
            )
              throw new Error('The instruction snapshot is not ready.');
            if (
              input.firstAttempt !== undefined &&
              instructions?.bindWindow(input.firstAttempt.windowTokens) === true
            )
              requestFitChanged = true;
            const captured = requestContextState.source(input);
            const request =
              input.operation === 'turn' &&
              captured.tail !== undefined &&
              opts.oneShot !== true &&
              opts.askUser !== undefined
                ? { ...captured, tail: { ...captured.tail, authoringAvailable: true as const } }
                : captured;
            if (input.operation !== 'turn') return request;
            capturedStableContext = request.tokens > 0;
            const pending = undo?.pendingNote();
            sentUndoIds = pending?.ids;
            if (pending === undefined) return request;
            return { ...request, notices: [...(request.notices ?? []), pending.notice] };
          },
    ...(opts.requestContext === 'chat' && !memoryless && opts.chat.promptCache?.mode !== 'off'
      ? { promptCache: { enabled: true } }
      : {}),
    ...(contextFault === undefined ? {} : { onRequestContextFault: contextFault }),
    ...(requestContextState === undefined
      ? {}
      : {
          onRequestContextSent: (cacheEnabled: boolean) => {
            if (undo !== undefined && sentUndoIds !== undefined) {
              const ids = sentUndoIds;
              sentUndoIds = undefined;
              void hostWork
                .invoke(() => undo.noteDelivered(ids))
                .catch(() => {
                  onListenerError?.('The undo notice could not be acknowledged.');
                });
            }
            if (!capturedStableContext) return undefined;
            requestContextState?.noteContextSent();
            if (requestFitChanged) {
              requestFitChanged = false;
              publishContextLoaded();
            }
            if (contextSent === undefined) return undefined;
            const notice = requestContextState?.claimFirstSend();
            if (notice !== undefined) contextSent(notice);
            if (
              cacheEnabled &&
              opts.chat.promptCache?.ttl === '1h' &&
              requestContextState?.claimShortCacheLifetime() === true
            )
              contextSent({ text: SHORT_PROMPT_CACHE_LIFETIME_NOTICE });
            return undefined;
          },
        }),
    reserveEffectTurnKey: (id) => {
      if (effectTurnAllocator === undefined)
        throw new Error('session effect allocator is not attached');
      return effectTurnAllocator(id);
    },
    resolveProvider: providers.resolveProvider,
    ...(providers.resolveModelEntry === undefined
      ? {}
      : { resolveModelEntry: providers.resolveModelEntry }),
    keyFor: providers.keyFor,
    // The durable effect journal (ADR-0080), FORWARDED rather than captured: it is attached later by the
    // persister, which owns `history.db`, so resolving at call time is what lets the session be built first.
    // Before attachment the forward hits `unwiredEffectJournal()` and REFUSES — the fail-closed direction,
    // and the same posture the commitment writer takes for money.
    effects: (correlation: EffectCorrelation): EffectDispatchPort => {
      const port = effectJournal?.(correlation);
      const claims = turnClaims;
      const claimKey = (slot: number, toolId: string): string =>
        JSON.stringify([correlation, slot, toolId]);
      return {
        inspectReplay: async (slot, toolId, redactedArgs) => {
          // A retained result is admitted only while this instance still owns healthy durability.
          // The read makes no claim; its Promise still retains the actual journal producer.
          assertDurableDispatch(toolId);
          return await (port ?? unwiredEffectJournal()).inspectReplay(slot, toolId, redactedArgs);
        },
        prepare: async (slot, toolId, tier, redactedArgs, targetIdempotencyKey, callAttempt) => {
          // A cached idle-command key is not a durability acknowledgement. Check at the actual effect
          // boundary, including when cost persistence failed after this model attempt was admitted.
          // Settling/discarding an existing claim must remain possible after a failure: that records what
          // already happened rather than admitting another effect.
          assertDurableDispatch(toolId);
          const verdict = await (port ?? unwiredEffectJournal()).prepare(
            slot,
            toolId,
            tier,
            redactedArgs,
            targetIdempotencyKey,
            callAttempt,
          );
          if (tier === 3 && verdict.outcome === 'proceed') claims.add(claimKey(slot, toolId));
          return verdict;
        },
        settle: async (slot, toolId, state, result) => {
          await (port ?? unwiredEffectJournal()).settle(slot, toolId, state, result);
          if (state === 'committed') claims.delete(claimKey(slot, toolId));
        },
        ...(port?.recordManagedCommandProgress === undefined
          ? {}
          : { recordManagedCommandProgress: port.recordManagedCommandProgress.bind(port) }),
        discard: async (slot, toolId) => {
          await (port ?? unwiredEffectJournal()).discard(slot, toolId);
          claims.delete(claimKey(slot, toolId));
        },
      };
    },
    // ADR-0071 §6: the host projects WHICH TIERS the model accepts, not merely whether it reasons. `gpt-5.4-pro`
    // reasons and rejects `low`; the boolean this replaced said `true` and let that straight through to a 400.
    // The seam's `effortTiersFor` IS the projection — passed by reference, not re-derived, so this host cannot
    // drift from the picker that renders the same answer.
    resolveEffortTiers: (model) =>
      model === opts.binding.model && reviewedTiers !== undefined
        ? reviewedTiers
        : effortTiersFor(model),
    // A budget-shaped model can accept a tier yet still have the adapter drop thinking when this turn's `max_tokens`
    // leaves no room for its budget floor (review M6). Inject the catalog-backed check so the gate SURFACES that as
    // a `capped` verdict instead of the adapter dropping it in silence.
    withheldByCap: (model, effort, maxTokens) =>
      (reviewedTiers === undefined || model !== opts.binding.model) &&
      reasoningWithheldByCapFor(model, effort, maxTokens),
    // …and when the gate withholds, SAY SO. The engine cannot print; it hands back the verdict (which carries the
    // tiers the model would take) and the surface turns it into the one sentence every path uses.
    ...(onEffortWithheld === undefined
      ? {}
      : {
          onEffortWithheld: (result: EffortGateResult, model: string) => {
            onEffortWithheld(
              effortWithheldNote(
                result,
                model,
                noticeSurface,
                model === opts.binding.model ? opts.binding.provider : undefined,
              ),
            );
          },
        }),
    registry,
    tools,
    sleep: hostSleep,
    // ADR-0082 §6's per-attempt deadline. The controller this host already supplies for the per-turn cancel
    // doubles as the deadline's merged signal; the TIMER is what arms it.
    setTimer: opts.deadlineTimer ?? hostDeadlineTimer,
    now: opts.now,
    // Node's AbortController satisfies the engine's structural AbortControllerLike (abort() + signal).
    newAbortController: () => new AbortController(),
    emit: (event) => {
      if (event.type === 'session:cancelled') instructionCancel.abort();
      if (event.type === 'session:turn_started') {
        readProgress =
          noticeSurface === 'tui' &&
          opts.onRequestContextFault &&
          !opts.oneShot &&
          opts.binding.limits?.max_tool_turns === undefined &&
          opts.chat.maxToolTurns === undefined
            ? new ReadProgress()
            : undefined;
        undo?.journal.nextTurn();
        void announceContextLoaded();
        turnClaims = new Set();
        turnDisclosed = false;
        turnActive = true;
      }
      if (
        (event.type === 'session:cancelled' && turnActive) ||
        (event.type === 'session:turn_completed' && event.stopReason === 'aborted')
      )
        discloseAbortedEffects();
      if (event.type === 'session:cancelled' || event.type === 'session:turn_completed') {
        readProgress = undefined;
        turnActive = false;
      }
      if (usageWriter !== undefined) requiredUsageWriter();
      if (event.type === 'cost:updated') {
        // The engine/governor still owns its attempt-time counter. Public session money is
        // published exactly once by the direct writer above, after its transaction ACK.
        cumulativeCost = event.cumulativeCostMicrocents;
        return;
      }
      if (event.type.startsWith('session:')) refreshAccounting();
      emit({ ...event, ...accountingFields() });
      if (event.type === 'session:started' && !announceAfterPaint) void announceContextLoaded();
    },
    // The chat-default `ToolPolicy` comes from the factory (ADR-0055's single source), not an implicit engine
    // default: today it is `{}` (gated tools deny-all; nothing pre-approved via an empty allowedCommands — a
    // standalone chat has no workflow allowedCommands to inherit, the secure default per config-spec.md `[chat]`:
    // where no one can answer a card `run_command` is disabled, and in an interactive chat a command asks). Extended with the `[chat].allowed_commands` `!`-shell allowlist
    // (ADR-0061) — see `chatToolPolicy` above. A 2.5.E/ADR-0057 per-mode allowlist flows through automatically.
    toolPolicy: chatToolPolicy,
    ...(opts.askUser === undefined ? {} : { askUser: opts.askUser }),
    // A nested port addresses only this parent's immediate workers. A leaf receives no port.
    ...(opts.delegation === undefined
      ? {}
      : {
          invokeAgent: opts.delegation.invokeAgent,
          listAgents: opts.delegation.listAgents,
          delegateTask: opts.delegation.delegateTask,
          delegationLookup: opts.delegation.delegationLookup,
          delegationStatus: opts.delegation.delegationStatus,
          delegationControl: opts.delegation.delegationControl,
          saveAgent: opts.delegation.saveAgent,
        }),
    ...(opts.workflows === undefined
      ? {}
      : {
          authorWorkflow: opts.workflows.author,
          runWorkflow: opts.workflows.requestRun,
          ...(opts.workflows.sharing
            ? { listWorkflows: opts.workflows.sharing.list.bind(opts.workflows.sharing) }
            : {}),
        }),
    // Interactive-surface turn bounds: recover from a host tool EXECUTION failure (a file-not-found read, a
    // transient egress error) by feeding it back to the model so it can adapt / explain, instead of ending the
    // turn with a bare `tool_failed` (ADR-0057 UX). A WORKFLOW node keeps the default (fail-fast) — this opt-in
    // rides ONLY the AgentSession chat/Home/one-shot surfaces, never the run-engine's AgentRunner.
    // ADR-0171 resolves the independent chat limits in config and lets the session tighten
    // them with its authored agent. One-shot `agent run` uses the agent's own task limit.
    limits: sessionTurnLimits(opts),
    ...(opts.oneShot === true || opts.chat.maxTurns === undefined
      ? {}
      : { maxTurns: opts.chat.maxTurns }),
    // Context compaction (ADR-0062): auto_compact / compact_threshold govern measured automatic compaction, and
    // max_messages is both the `/trim` bound and the auto-compaction failure-degrade target. Absent ⇒ the
    // engine defaults (enabled / 0.8 / no fallback trim). Threaded, not hardcoded, so the config is not re-dead.
    ...(opts.afterTurnCompaction === undefined
      ? {}
      : { afterTurnCompaction: opts.afterTurnCompaction }),
    ...(onCompactionStart === undefined ? {} : { onCompactionStart }),
    ...(opts.chat.autoCompact === undefined ? {} : { autoCompact: opts.chat.autoCompact }),
    ...(opts.chat.compactThreshold === undefined
      ? {}
      : { compactThreshold: opts.chat.compactThreshold }),
    ...(opts.chat.maxMessages === undefined ? {} : { maxMessages: opts.chat.maxMessages }),
    ...(parent === undefined ? {} : { scopedParentSessionId: parent.sessionId }),
    scopedRootChatDeployment: delegatedUsage.rootChatDeployment,
    ...(durableMaximum === undefined || durableMaximum <= 0
      ? {}
      : { scopedUsdMaximum: durableMaximum }),
    ...(requiresVerifiedChatPricing(opts.chat) ? { scopedStrictPricing: true } : {}),
    // ALWAYS present, cap or no cap (#W15-4). `RunEventBus` isolates listener errors, so a persister that
    // cannot write still let the turn report success — the durable transcript and the cost columns silently
    // fell behind a conversation that carried on above them. This is the gate that stops it: once the
    // persister latches a write failure, no further egress is admitted. It composes with the governor rather
    // than replacing it, and it runs FIRST — a session whose record is already lost must not spend more.
    preEgress: (info) => {
      opts.workOwner?.assertAdmitting();
      if (publicationFailure !== undefined) throw publicationFailure;
      if (accountingFailure !== undefined)
        throw new Error(SESSION_DURABILITY_FAILURE, { cause: accountingFailure.cause });
      const failure = durabilityProbe();
      if (failure !== undefined) {
        // A plain Error, deliberately: the chain classifies a `preAttempt` throw as a fatal (non-retryable)
        // turn failure and carries this MESSAGE onto the terminal, which is all this needs. Exporting the
        // turn-error class from `@relavium/core` to type it would widen a package's public API for a string.
        // The message names the state without echoing the store's own text, which can carry a path.
        throw new Error(SESSION_DURABILITY_FAILURE, { cause: failure });
      }
      const reserve = liveEvidence.requiresPrivateReservation
        ? async (attempt: typeof info) => {
            const reservation = await governor?.preEgress(attempt);
            if (!reservation || (reservation.reservedMicrocents ?? 0) <= 0) {
              reservation?.release();
              throw new Error('A temporary agent requires a positive reservation.');
            }
            try {
              liveEvidence.confirmPrivateReservation();
            } catch (error) {
              reservation.release();
              throw error;
            }
            return reservation;
          }
        : governor?.preEgress;
      if (parent?.governor === undefined) return reserve?.(info);
      return admitNestedAttempt(parent.governor.preEgress, reserve, info);
    },
    ...(governor === undefined
      ? {}
      : {
          updateCost: governor.updateCost,
          // ADR-0074 §4: resume restores BOTH totals into the same governor a fresh session uses.
          restoreConservativeCost: governor.restoreConservativeCost,
          // ADR-0074 §2's turn-boundary half — the session's equivalent of the engine's node-boundary flush.
          flushBudgetCommitments: () => observeAccounting(() => governor.flushBudgetCommitments()),
        }),
    // The realized-cost overlay (2.5.G S10, ADR-0065 §2) — so the CostTracker prices a user-priced (otherwise
    // unknown) model instead of throwing UnknownModelError. Same map the governor uses; both fill an UNKNOWN id
    // only (static MODEL_PRICING wins). Absent ⇒ unchanged (an unknown model's realized cost degrades loudly).
    ...(resolvePrice === undefined ? {} : { resolvePrice }),
  };
  // `governor` rides out so the CALLER can attach the durable conservative-commitment writer once the persister
  // exists (ADR-0074 §4) and expose §1's release. Undefined when the chat declares no cap.
  return {
    boundEffortTiers,
    liveEvidence,
    toolChoice,
    titleBilling: {
      failure: () => rememberAccountingFailure(new Error('Title accounting unconfirmed.')),
      publish: (event) =>
        publishAcknowledged(() => {
          const fields = accountingFields();
          if (event.type === 'cost:usage_pending') {
            emit({
              type: event.type,
              titlePurpose: event.titlePurpose,
              model: event.model,
              nodeId: event.nodeId,
              invocation: event.invocation,
              ...fields,
            });
          } else if (event.type === 'cost:updated') {
            if (!accountingSnapshot) throw new Error('Missing title cost snapshot.');
            emit({
              ...event,
              cumulativeCostMicrocents: accountingSnapshot.cumulativeCostMicrocents,
              ...fields,
            });
          } else emit({ ...event, ...fields });
        }),
    },
    attachUsageWriter: (writer) => {
      usageWriter = writer;
    },
    delegatedUsage,
    whenHostSafeToClose: async () => {
      await hostWork.join();
      await confinement?.close().catch(() => {
        incident('cleanup_failed', { stage: 'cleanup' });
        try {
          opts.onListenerError?.('Confinement scratch could not be removed.');
        } catch {
          // A report failure cannot interrupt the durable session joins.
        }
      });
      await effectNotices.join();
      await undo?.join();
      if (releaseUndo === undefined) await undo?.abandonReseat();
      else await releaseUndo();
      if (effectNoticeFailure !== undefined) throw effectNoticeFailure;
      await money.waitForWrites();
      await joinMoney();
      if (publicationFailure !== undefined) throw publicationFailure;
      const failure = durabilityProbe();
      if (failure !== undefined) throw failure;
    },
    confinement,
    projectConfinementObservation: projectObservation,
    bus,
    deps,
    networkReview:
      profiles &&
      !opts.oneShot &&
      !opts.attachmentsPaused &&
      !opts.toolHost &&
      opts.requestContext === 'chat' &&
      opts.noticeSurface === 'tui' &&
      opts.startingMode?.authority.interactive &&
      (opts.builtInChat || (profiles.keyed && opts.binding.tools?.includes('web_search')))
        ? {
            profiles,
            ...(network ? { sources: network.sources, guidedVersion: network.guidedVersion } : {}),
            ...(opts.builtInChat
              ? deps.networkTools
                ? { networkTool: deps.networkTools.includes }
                : {}
              : { keyedOnly: true }),
            tty: profiles.tty ?? {},
            recipients: () => chatWebRecipients(opts.binding, providers, sessionId),
          }
        : undefined,
    emit,
    host,
    governor,
    recordInlineCost,
    recordInlineUsagePending,
    recordInlineUsageDisposition,
    requestContextState,
    notes,
    undo,
    skills,
    instructions,
    instructionFloor,
    announceContextLoaded,
    publishContextLoaded,
    attachEffectTurnAllocator: (allocator) => {
      effectTurnAllocator = allocator;
    },
    attachDurabilityProbe: (probe) => {
      durabilityProbe = probe;
    },
    attachEffectJournal: (factory: (correlation: EffectCorrelation) => EffectDispatchPort) => {
      effectJournal = factory;
    },
  };
}

/**
 * The agent this session binds for its whole lifetime, and the FILE it came from.
 *
 * A `/clear` rebuild ([ADR-0062](../../../../docs/decisions/0062-context-compaction-and-cli-history-commands.md) §7)
 * passes the CURRENT bound agent to rebind verbatim; otherwise the ref is resolved from disk, or the built-in
 * default is built. Reusing the agent avoids a disk re-read — and its failure modes — on `/clear`.
 *
 * The artifact path travels with the agent for the consent prompt
 * ([ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §7):
 * `chat --agent ./downloaded.agent.yaml` is the imported-artifact case the gate exists for, and naming the
 * word the user typed instead of the path it resolved to answers a different question than the one asked. A
 * rebind has no file — the agent is already in memory — so it reports none rather than a stale one.
 */
/**
 * The turn limits of a chat session: the configured ones, a failed tool returned to the model, and a stopped command returned to it too
 * (ADR-0174 §3.6). One-shot `agent run` takes the engine's defaults and the agent's own task limit, and a stopped command ends its run:
 * no person reads what the model would be told.
 */
export function sessionTurnLimits(
  opts: Pick<BuildChatSessionOptions, 'oneShot' | 'chat' | 'checkpoint'>,
): AgentTurnLimits {
  if (opts.oneShot === true)
    return {
      ...DEFAULT_AGENT_TURN_LIMITS,
      recoverToolFailures: true,
      stoppedCommandEndsTurn: true,
    };
  return {
    ...DEFAULT_AGENT_TURN_LIMITS,
    maxToolTurns: opts.chat.maxToolTurns,
    maxToolCorrections: opts.chat.maxToolCorrections ?? CHAT_LIMITS.max_tool_corrections.default,
    recoverToolFailures: true,
    ...(opts.checkpoint === undefined
      ? {}
      : { onToolRoundLimit: opts.checkpoint, checkpointToolTurns: opts.chat.checkpointToolTurns }),
  };
}

function bindChatAgent(
  opts: BuildChatSessionOptions,
  providers: ProviderResolver,
  hasKey: (id: ProviderId) => boolean,
): ResolvedChatAgent {
  if (opts.agent !== undefined) return { agent: opts.agent, artifact: undefined };
  return resolveChatAgentSource(opts.agentRef, {
    providers,
    cwd: opts.cwd,
    projectConfigDir: opts.projectConfigDir,
    // The operator home the surface resolved once; absent only in a hermetic embedding, which then cannot resolve an `--agent` reference.
    homeDir: opts.operatorHomeDir,
    defaultModel: opts.chat.defaultModel,
    // MVP-A4: with no configured default, the default agent's model comes from a provider that has a key.
    hasKey,
    // ADR-0059: the persisted `[chat].default_provider` is used verbatim for the DEFAULT agent so a
    // live-discovered id whose prefix the inference cannot place still resolves; absent ⇒ inference.
    ...(opts.chat.defaultProvider === undefined
      ? {}
      : { defaultProvider: opts.chat.defaultProvider }),
    // ADR-0066: the `[chat].reasoning_effort` default is baked onto the DEFAULT agent only (an authored
    // agent owns its own). Threaded here so a config default lights up a default-agent chat.
    ...(opts.chat.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: opts.chat.reasoningEffort }),
  });
}

/** Defer only when the post-wiring grant can change which key is required. */
export function deferChatKeyProbe(
  provider: ProviderId,
  model: string,
  providers: ProviderResolver,
): boolean {
  return (
    provider === 'openai' &&
    toolProtocolRestriction(
      provider,
      model,
      providers.resolveProvider(provider, model)?.officialProtocol,
    ) !== undefined
  );
}

/** Select using the grant that survives MCP discovery and host narrowing.
 * A wholly skipped plan needs no credential. The chain owns its diagnosis. */
function chatKeyTarget(
  agent: AgentDefinition,
  providers: ProviderResolver,
  definitions: readonly ToolDef[],
  owner: string,
): Pick<AgentDefinition, 'provider' | 'model'> | undefined {
  if (!agent.tools?.length || !deferChatKeyProbe(agent.provider, agent.model, providers))
    return agent;
  // A per-turn mode may hide every governed tool. Discovery can also change
  // an MCP-only grant, and a delegate may become unavailable between turns.
  // Only the actual chain can choose a key in those cases.
  const governed = governedToolIds(definitions);
  if (
    !agent.tools.some(
      (id) =>
        !governed.has(id) &&
        BUILTIN_TOOLS.some((tool) => tool.id === id && tool.requiresDelegate === undefined),
    )
  )
    return undefined;
  const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
  for (const entry of entries.slice(1)) {
    const candidate =
      providers.resolveModelEntry === undefined
        ? providers.resolveProvider(entry.provider, entry.model)
        : providers.resolveModelEntry({ owner, entries, entry });
    if (
      candidate?.supports.streaming &&
      supportsRequest(
        candidate.supports,
        {
          model: entry.model,
          messages: [],
          tools: agent.tools.map((name) => ({ name, parameters: { type: 'object' } })),
        },
        {
          provider: candidate.id,
          officialProtocol: candidate.officialProtocol,
          catalogAuthoritative: candidate.customEndpoint !== true,
        },
      )
    )
      return entry;
  }
  return undefined;
}

function hasTurnCredential(
  providers: ProviderResolver,
  target: ReturnType<typeof chatKeyTarget>,
): boolean {
  return target === undefined || providerModelAvailable(providers, target.provider, target.model);
}

/**
 * Refuse a session whose model provider has no key, before anything is spawned or sent (MVP-A4).
 *
 * Without this the first turn fails inside the chain, which replaces the resolver's message with a fixed
 * "credential resolution failed" — deliberately, since a host error could carry a secret — so the user saw an
 * opaque failure instead of the remedy. This asks the boolean `hasKey`, never for the key, and throws the same
 * actionable message `keyFor` would. Only the first eligible provider is checked: an `auth` failure is fatal to the whole
 * chain, so a keyless primary cannot answer until a key is stored or the model changes, while a keyless fallback
 * entry fails only if it is reached. An interactive resume defers this refusal to each send
 * ({@link BuildResumedChatSessionOptions.deferMissingKey}), because there `/models` can still change the model.
 */
function assertProviderKey(
  agent: Pick<AgentDefinition, 'provider'>,
  hasKey: (id: ProviderId) => boolean,
  surface?: Surface,
): void {
  if (!isBuiltInLlmProviderId(agent.provider) || hasKey(agent.provider)) return;
  throw new CliError('invalid_invocation', missingKeyMessage(agent.provider, surface));
}

/** {@link providerHasKey}, asked at most once per provider for the life of the returned function. */
function memoizedHasKey(providers: ProviderResolver): (id: ProviderId) => boolean {
  const answers = new Map<ProviderId, boolean>();
  return (id) => {
    const known = answers.get(id);
    if (known !== undefined) return known;
    const answer = providerHasKey(providers, id);
    answers.set(id, answer);
    return answer;
  };
}

/**
 * The MCP connect options, with every absent one OMITTED rather than passed as an explicit `undefined`.
 *
 * `exactOptionalPropertyTypes` is on, so `{ startMcpClient: undefined }` and `{}` are different types — the
 * spread-or-nothing shape is what keeps a caller that did not wire a dependency from asserting it wired one
 * to `undefined`.
 */
/**
 * Exactly the fields {@link mcpOptionsFor} reads — deliberately NOT `BuildChatSessionOptions`.
 *
 * The fresh and resumed paths carry two different option types, and the mapper has no business requiring
 * either whole. Naming the host inputs it actually consumes is what lets both satisfy it structurally, and makes an
 * additional option impossible to add on one path only: it has to be added here, and then both call sites see it.
 */
type McpConnectInputs = Pick<
  BuildChatSessionOptions,
  | 'consentGate'
  | 'startMcpClient'
  | 'mcpSecretResolver'
  | 'mcpRegistrations'
  | 'operatorHomeDir'
  | 'operatorConfigPath'
  | 'mcpConnectSignal'
  | 'nativeProcesses'
  | 'workOwner'
>;

/**
 * The ONE mapper from build options to `connectAgentMcp` options, used by BOTH the fresh and the resumed path.
 *
 * `cwd` and `artifact` differ between them and are therefore parameters; everything else is shared. The
 * resumed path used to build this record inline, and the cost is recorded rather than guessed: a newly-added
 * `connectSignal` was wired on the fresh path and dead on the resumed one — the "wired and still dead" shape,
 * caused by exactly this duplication. A second option added tomorrow would have drifted the same way.
 */
function mcpSignal(opts: McpConnectInputs): AbortSignalLike | undefined {
  const owner = opts.workOwner;
  const ownerSignal = owner?.signal;
  const callerSignal = opts.mcpConnectSignal;
  if (!owner || !ownerSignal) return callerSignal;
  if (!callerSignal || callerSignal === ownerSignal) return ownerSignal;
  return combineMcpConnectSignals(ownerSignal, callerSignal, owner.cleanupUncertain);
}

function mcpOptionsFor(
  opts: McpConnectInputs,
  mcpArtifact: string | undefined,
  cwd: string,
  isolated: boolean,
): ConnectAgentMcpOptions {
  const connectSignal = mcpSignal(opts);
  return {
    cwd,
    ...(isolated ? { requireIsolation: true } : {}),
    ...(opts.workOwner === undefined
      ? {}
      : {
          assertAdmitting: opts.workOwner.assertAdmitting,
          onFailure: opts.workOwner.failure,
          onCloseError: (_id: string, cause: unknown) => opts.workOwner?.cleanupUncertain(cause),
          work: opts.workOwner.work,
          budget: opts.workOwner.invocation.registry.budget,
        }),
    ...(opts.nativeProcesses === undefined ? {} : { nativeProcesses: opts.nativeProcesses }),
    ...(opts.consentGate === undefined ? {} : { consentGate: opts.consentGate }),
    // The caller's label wins (`agent run` names the ref the user typed); otherwise the path the agent was
    // actually read from — §7's "declared in <file>" for the imported-artifact case.
    ...(mcpArtifact === undefined ? {} : { artifact: mcpArtifact }),
    ...(opts.startMcpClient === undefined ? {} : { startMcpClient: opts.startMcpClient }),
    ...(opts.mcpSecretResolver === undefined ? {} : { resolveSecret: opts.mcpSecretResolver }),
    ...(opts.mcpRegistrations === undefined ? {} : { registrations: opts.mcpRegistrations }),
    ...(opts.operatorHomeDir === undefined
      ? {}
      : {
          authoredContext: {
            home: opts.operatorHomeDir,
            ...(opts.operatorConfigPath === undefined
              ? {}
              : { configPath: opts.operatorConfigPath }),
          },
        }),
    ...(opts.operatorHomeDir === undefined || opts.operatorConfigPath !== undefined
      ? {}
      : { networkRegistrationHome: opts.operatorHomeDir }),
    ...(connectSignal === undefined ? {} : { connectSignal }),
  };
}

/** Validate owned authority before binding agents/providers or reconnecting MCP, including clear/reseat. */
function assertSessionFsPolicy(
  policy: FsPathPolicy | undefined,
  workspace: string,
  chat: ResolvedChatConfig,
): void {
  if (policy === undefined && (chat.extraRoots?.length ?? 0) > 0) {
    throw new CliError(
      'config_error',
      'Chat filesystem selectors require an admitted host filesystem policy.',
    );
  }
  if (policy !== undefined) {
    try {
      fsPolicyScopeRoots(policy, workspace, clampChatTier(chat.fsScope ?? DEFAULT_FS_SCOPE));
    } catch {
      throw new CliError(
        'invalid_invocation',
        'The admitted filesystem root identities changed; start a new invocation to authorise them again.',
      );
    }
  }
  assertChatWorkspaceAdmission(workspace, policy);
}

function assertPrintAgentMcpAdmission(opts: BuildChatSessionOptions, agent: AgentDefinition): void {
  if (
    opts.refuseAgentStdio === true &&
    agent.mcp_servers?.some((server) =>
      server.ref === undefined
        ? server.transport === 'stdio'
        : opts.mcpRegistrations?.some(
            (registration) =>
              registration.name === server.ref && registration.transport === 'stdio',
          ),
    ) === true
  )
    throw new CliError(
      'invalid_invocation',
      'chat: print mode does not allow agent-declared stdio MCP servers.',
    );
}

function freshSessionFeatures(runtime: ReturnType<typeof buildSessionRuntime>) {
  const {
    requestContextState,
    projectConfinementObservation,
    notes,
    undo,
    skills,
    instructions,
    instructionFloor,
    confinement,
    governor,
  } = runtime;
  return {
    ...(requestContextState === undefined ? {} : { requestContextState }),
    ...(projectConfinementObservation === undefined ? {} : { projectConfinementObservation }),
    ...(notes === undefined ? {} : { notes }),
    ...(undo === undefined ? {} : { undo }),
    ...(skills === undefined ? {} : { skills }),
    ...(instructions === undefined ? {} : { instructions }),
    ...(instructionFloor === undefined ? {} : { instructionFloor }),
    ...(confinement === undefined ? {} : { confinement }),
    ...(governor === undefined ? {} : { governor }),
  };
}

/**
 * A delegated child may have its own delegation port. Only an interactive
 * root chat can review a generated workflow or own its launch queue.
 */
function workflowRuntime(
  opts: Pick<
    BuildChatSessionOptions,
    | 'requestContext'
    | 'startingMode'
    | 'oneShot'
    | 'delegationParent'
    | 'delegation'
    | 'operatorHomeDir'
    | 'operatorConfigPath'
    | 'nativeProcesses'
    | 'providers'
    | 'now'
  >,
  cwd: string,
  sessionId: string,
  providers: ProviderResolver,
  inline: (
    request: {
      readonly yaml: string;
      readonly inputs?: Readonly<Record<string, unknown>> | undefined;
    },
    signal: AbortSignalLike | undefined,
    hooks: {
      readonly onStart: (
        workflowId: string,
        definition: InlineWorkflowDefinition,
        runId: string,
      ) => void;
      readonly onNode: (nodeId: string, status: 'completed' | 'failed' | 'skipped') => void;
    },
  ) => Promise<import('@relavium/core').RunWorkflowResult>,
): {
  readonly wiring?: NonNullable<BuildChatSessionOptions['workflows']>;
  readonly queue?: WorkflowRunQueue;
  readonly sharing?: WorkflowSharing;
  readonly inlineActivity?: import('./inline-activity.js').InlineWorkflowActivity;
} {
  // Resume and fresh sessions have the same default. A missing starting
  // mode carries no interactive authority, even with delegation wired.
  if (
    opts.delegation === undefined ||
    opts.requestContext !== 'chat' ||
    !opts.startingMode?.authority.interactive ||
    opts.oneShot === true ||
    opts.delegationParent !== undefined
  )
    return {};
  const sharing = new WorkflowSharing();
  const queue = createWorkflowRunQueue((name) => sharing.select(name));
  const inlineActivity = createInlineWorkflowActivity({ now: opts.now });
  return {
    queue,
    sharing,
    inlineActivity,
    wiring: {
      sharing,
      author: createWorkflowAuthorDelegate(
        {
          ownerSessionId: sessionId,
          cwd,
          home: opts.operatorHomeDir ?? homedir(),
          configPath: opts.operatorConfigPath,
          providers,
          processes: opts.nativeProcesses,
        },
        (draft) => sharing.saved(draft),
      ),
      requestRun: async (request, signal) => {
        if (!('yaml' in request)) return queue.request(request, signal);
        // Use the engine identity shared by effect and spend receipts.
        let id: string | undefined;
        const controller = new AbortController();
        const onAbort = (): void => controller.abort();
        if (signal?.aborted === true) controller.abort();
        else signal?.addEventListener('abort', onAbort);
        try {
          const result = await inline(request, controller.signal, {
            onStart: (workflowId, definition, runId) => {
              id = runId;
              inlineActivity.start({
                id,
                workflowId,
                startedAt: opts.now(),
                definition,
                stop: () => controller.abort(),
              });
            },
            onNode: (nodeId, status) => {
              if (id) inlineActivity.node(id, nodeId, status);
            },
          });
          if (id) inlineActivity.finish(id, result);
          return result;
        } catch (cause) {
          if (id)
            inlineActivity.finish(id, { status: 'failed', reason: 'The inline workflow failed.' });
          throw cause;
        } finally {
          signal?.removeEventListener('abort', onAbort);
        }
      },
    },
  };
}

/** The late-bound writer for an inline run's usage disposition (fresh and resumed paths share it). */
type InlineUsageDispositionWriter = (
  disposition: import('./inline-workflow.js').InlineWorkflowUsageDisposition,
) => Promise<void>;

/** The parent's realized + conservative spend for an inline run, or the local fallback when uncapped. */
function inlineParentSpent(governor: GovernorWiring | undefined, local: number): number {
  if (governor === undefined) return local;
  return governor.realizedCostMicrocents + governor.conservativeState().microcents;
}

/** Fold one inline run's cost into the turn-local total the next inline run sees. */
function addInlineRunCost(total: number, result: RunWorkflowResult): number {
  if (result.status === 'completed') return total + result.costMicrocents;
  if (result.status === 'failed') return total + (result.costMicrocents ?? 0);
  return total;
}

type FallbackDestination = NonNullable<SessionContext['fallbackDestinations']>[number];

function captureFallbackDestinations(
  agent: AgentDefinition,
  resolver: ProviderResolver,
): FallbackDestination[] {
  const bindings: FallbackDestination[] = [];
  for (const { provider, model } of agent.fallback_chain ?? []) {
    if (provider === 'openai' || provider === 'deepseek') {
      const endpointSha256 = resolver.endpointSha256?.(provider);
      if (endpointSha256 !== undefined) bindings.push({ kind: 'native', provider, endpointSha256 });
    } else if (!isBuiltInLlmProviderId(provider)) {
      const deployment = resolver.inspectModelDeployment?.(provider, model);
      if (deployment !== undefined) bindings.push({ kind: 'reviewed', deployment });
    }
  }
  return bindings;
}

export async function buildChatSession(input: BuildChatSessionOptions): Promise<BuiltChatSession> {
  // Runtime/MCP callbacks retain host options. Never include the transient inputs in those options.
  const opts = { ...input };
  delete opts.invocationInputs;
  delete opts.variables;
  opts.workOwner?.assertAdmitting();
  assertSessionFsPolicy(opts.fsPolicy, opts.cwd, opts.chat);
  const sessionId = opts.uuid();
  // One resolver for the default-model choice, the key pre-flight and the session runtime.
  const resolver = opts.providers ?? createProviderResolver();
  // The default-model choice and the pre-flight ask the same question of the same provider; one answer per
  // provider per build keeps them agreeing by construction and keeps the build at one keychain read per provider.
  const hasKey = memoizedHasKey(resolver);
  const { agent, artifact } = bindChatAgent(opts, resolver, hasKey);
  const deployment =
    opts.modelDeployment ??
    (opts.agent === undefined && opts.agentRef === undefined
      ? opts.chat.defaultDeployment
      : undefined) ??
    (isBuiltInLlmProviderId(agent.provider)
      ? undefined
      : resolver.inspectModelDeployment?.(agent.provider, agent.model));
  if (
    deployment !== undefined &&
    (deployment.provider !== agent.provider || deployment.model !== agent.model)
  )
    throw new CliError('invalid_invocation', 'The selected model and reviewed route disagree.');
  const fallbacks = captureFallbackDestinations(agent, resolver);
  const providers = bindSessionDestinations(resolver, agent, fallbacks, deployment, sessionId);
  validateSessionAgentPrompt(agent);
  const invocationInputs = admitInvocationInputs(agent, input.invocationInputs, input.variables);
  assertPrintAgentMcpAdmission(opts, agent);
  const unavailable = unavailableSessionEntry(agent, providers, sessionId);
  if (unavailable !== undefined)
    throw new CliError(
      'invalid_invocation',
      unavailableProviderMessage(
        unavailable,
        providers.credentialSurface ?? (opts.noticeSurface === 'tui' ? 'standalone-chat' : 'shell'),
      ),
    );
  const deferredKey = deferChatKeyProbe(agent.provider, agent.model, providers);
  if (!deferredKey) assertProviderKey(agent, hasKey, providers.credentialSurface);
  if (
    requiresVerifiedChatPricing(opts.chat) &&
    !reviewedModelSatisfiesChatCap(providers, deployment)
  )
    throw new CliError(
      'invalid_invocation',
      'This chat’s spending policy requires a verified USD tariff. Choose a compatible model.',
    );

  const mcpArtifact = opts.mcpArtifact ?? artifact;
  const builtInDefinition =
    opts.agentRef === undefined &&
    (opts.agent === undefined || opts.boundBuiltInChat === true) &&
    isBuiltInChatAgent(agent);
  const builtInChat = opts.oneShot !== true && opts.noticeSurface === 'tui' && builtInDefinition;
  const context: SessionContext = {
    workingDir: opts.fsPolicy === undefined ? opts.cwd : fsPolicyWorkspace(opts.fsPolicy),
    // The EFFECTIVE tier (full→project clamped for the chat surface — a chat READ can exfiltrate) — the SAME value the factory
    // jails the host to, so the dispatch-context `fsScope` and the host jail stay consistent (ADR-0055), and
    // the persisted `SessionContext.fsScope` records what the session actually ran at (a resume re-reads it).
    fsScopeTier: clampChatTier(opts.chat.fsScope ?? DEFAULT_FS_SCOPE),
    ...(builtInChat ? { builtInChat: true } : {}),
    ...(deployment === undefined ? {} : { modelDeployment: deployment }),
    ...(fallbacks.length === 0 ? {} : { fallbackDestinations: fallbacks }),
  };
  let workflowGovernor: GovernorWiring | undefined;
  let recordInlineCost: ((cost: InlineWorkflowCost) => Promise<void>) | undefined;
  let recordInlineUsagePending:
    | ((pending: import('./inline-workflow.js').InlineWorkflowUsagePending) => Promise<void>)
    | undefined;
  let recordInlineUsageDisposition: InlineUsageDispositionWriter | undefined;
  // Late-bound after `narrowToWired`: the inline check runs during a turn, never before the builder returns.
  let parentOfferedTools: readonly string[] | undefined;
  let inlineUsageStop: UsageStop | undefined;
  let inlineWorkflowCost = 0;
  const runInline = async (
    request: {
      readonly route?: WorkflowAssignment['route'];
      readonly adaptive?: WorkflowAssignment['adaptive'];
      readonly yaml: string;
      readonly inputs?: Readonly<Record<string, unknown>> | undefined;
    },
    signal: AbortSignalLike | undefined,
    hooks: {
      readonly onStart: (
        workflowId: string,
        definition: InlineWorkflowDefinition,
        runId: string,
      ) => void;
      readonly onNode: (nodeId: string, status: 'completed' | 'failed' | 'skipped') => void;
    },
  ) => {
    const result = await runInlineWorkflow({
      ...request,
      ...hooks,
      providers: request.route
        ? bindSessionModelDeployment(resolver, request.route.deployment)
        : resolver,
      workspaceDir: context.workingDir,
      fsScopeTier: context.fsScopeTier,
      homeDir: opts.operatorHomeDir ?? homedir(),
      nativeProcesses: opts.nativeProcesses,
      parentCapMicrocents: opts.chat.maxCostMicrocents,
      parentPreEgress: workflowGovernor?.preEgress,
      ...(inlineUsageStop ? { usageStop: inlineUsageStop } : {}),
      resolvePrice: sessionAgentPricing(request.route ?? agent, opts.resolvePrice),
      maxTokensEstimate: opts.maxTokensEstimate,
      parentStrictPricing: opts.chat.strictCostCap === true,
      parentSessionId: sessionId,
      parentTools: parentOfferedTools,
      onListenerError: opts.onListenerError,
      // A second inline run in the same turn must see what the first one spent. The governor carries the
      // parent's realized total (including paired inline settlements) and the conservative
      // commitments; the local total is the fallback for an uncapped session (where it cannot bind anyway).
      parentSpentMicrocents: () => inlineParentSpent(workflowGovernor, inlineWorkflowCost),
      signal,
      onCost: async (cost) => {
        await recordInlineCost?.(cost);
      },
      onUsagePending: async (pending) => {
        await recordInlineUsagePending?.(pending);
      },
      onUsageDisposition: async (disposition) => {
        await recordInlineUsageDisposition?.(disposition);
      },
      onCommitment: async () => {
        await workflowGovernor?.flushBudgetCommitments();
      },
    });
    inlineWorkflowCost = addInlineRunCost(inlineWorkflowCost, result);
    return result;
  };
  const workflow = workflowRuntime(opts, context.workingDir, sessionId, resolver, runInline);

  // Connect the agent's inline stdio `mcp_servers` (2.R) — fail-loud (a connect/discovery failure throws a
  // typed exit-2 CliError). `undefined` when none are declared (no client, nothing to tear down). The spawn
  // cwd is the session working dir, so a relative server path resolves against the workspace. `disableMcp`
  // (fixture/offline replay) bypasses the path entirely — no config build, no spawn, no dial.
  const mcpOptions = mcpOptionsFor(
    opts,
    mcpArtifact,
    context.workingDir,
    opts.chat.commandIsolation === 'isolated',
  );
  const {
    boundToolSupport,
    boundReasoning,
    rootChatDeployment,
    accountCurrent,
    titleRecipient,
    workerRoute,
  } = reviewedChatSupport(agent, providers, deployment, opts.delegationParent === undefined);
  const attachedMcp =
    opts.disableMcp !== true && builtInChat && boundToolSupport !== false
      ? await managedChatMcp(
          opts,
          mcpOptions,
          agent,
          providers,
          sessionId,
          opts.oneShot === true || unavailable !== undefined,
        )
      : undefined;
  const mcp =
    opts.disableMcp === true
      ? undefined
      : (attachedMcp ?? (await connectAgentMcp(agent.mcp_servers, mcpOptions)));

  let outputStore: SessionOutputStore | undefined;
  try {
    opts.workOwner?.assertAdmitting();
    if (opts.operatorHomeDir !== undefined && opts.toolHost === undefined)
      outputStore = await prepareSessionOutputStore(opts.operatorHomeDir, opts.outputStoreFactory);
    reportOutputStartupSweep(outputStore, opts.onListenerError);
    opts.workOwner?.assertAdmitting();
    const runtime = buildSessionRuntime(
      {
        ...opts,
        providers,
        ...(workflow.wiring === undefined ? {} : { workflows: workflow.wiring }),
        binding: agent,
        accountCurrent,
        rootChatDeployment,
        builtInChat,
        attachmentsPaused: opts.disableMcp === true,
        search: await chatSearchRuntime(
          opts,
          agent,
          providers,
          sessionId,
          context.workingDir,
          attachedMcp?.networkSession,
          builtInChat,
          opts.oneShot !== true &&
            unavailable === undefined &&
            boundToolSupport !== false &&
            (builtInChat || !!agent.tools?.includes('web_search')),
        ),
      },
      sessionId,
      mcp,
      context,
      agent.memory?.type === 'none',
      outputStore,
    );
    inlineUsageStop = runtime.delegatedUsage.usageStop;
    workflowGovernor = runtime.governor;
    recordInlineCost = runtime.recordInlineCost;
    recordInlineUsagePending = runtime.recordInlineUsagePending;
    recordInlineUsageDisposition = runtime.recordInlineUsageDisposition;
    const {
      titleBilling,
      attachUsageWriter,
      delegatedUsage,
      whenHostSafeToClose,
      bus,
      deps,
      networkReview,
      emit,
      host,
      attachDurabilityProbe,
      attachEffectJournal,
      attachEffectTurnAllocator,
      notes,
      skills,
      instructions,
      announceContextLoaded,
      publishContextLoaded,
    } = runtime;
    // The session runs against the EFFECTIVE agent: its grant unioned with the discovered MCP tool ids (2.R)
    // and then narrowed by the 2.5.A advertise-filter to the tools whose ToolHost arm is actually wired (an
    // unwired tool is never offered). The ORIGINAL `agent` is what we return + persist (see {@link BuiltChatSession.agent}).
    // **The producer-await knob, late-bound (`CR-30`, ADR-0036).** The handle is created FROM the session
    // (it closes over `session.cancel()`), so the session cannot hold it at construction. `whenReady` is
    // only ever called during a turn, long after both exist, so a thunk that reads this slot is safe — and
    // production cannot begin before this builder returns. The CLI explicitly uses subscribe-only
    // delivery; its live subscribers attach before start/next turn, without a hidden primary buffer.
    const attached: { handle?: SessionHandle } = {};
    const whenReady = (): Promise<void> =>
      attached.handle?.whenConsumersReady() ?? Promise.resolve();
    const wired = narrowToWired(
      reviewedChatTools(
        withMcpGrant(
          opts.oneShot === true
            ? agent
            : withBuiltInChatGrants(
                agent,
                builtInDefinition,
                builtInChat && deps.networkTools?.includes('web_search') === true,
                builtInChat && deps.networkTools?.includes('http_request') === true,
              ),
          mcp,
        ),
        boundToolSupport,
        builtInDefinition,
      ),
      host,
      deps.tools,
      {
        guideBuiltIn: builtInDefinition && boundToolSupport !== false,
        canAsk: opts.askUser !== undefined,
        canTextPerspectives:
          opts.oneShot !== true &&
          opts.askUser !== undefined &&
          isBuiltInChatAgent(agent) &&
          verifiedOfficialTextRoute(providers, agent.provider, agent.model) !== undefined,
        notes,
        skills,
        delegation: opts.delegation,
        workflows: workflow.wiring,
      },
    );
    const sessionAgent =
      opts.oneShot === true
        ? wired
        : withChatOutputDefault(wired, chatOutputSettings(opts.chat), officialEndpointOf(deps));
    parentOfferedTools = visibleToolGrants(sessionAgent.tools ?? [], skills);
    const keyTarget = deferredKey
      ? chatKeyTarget(sessionAgent, providers, deps.tools, sessionId)
      : agent;
    if (deferredKey && keyTarget !== undefined)
      assertProviderKey(keyTarget, hasKey, providers.credentialSurface);
    const contextWindowTokens = sessionContextWindow(agent, deps);
    instructions?.bindWindow(contextWindowTokens);
    const session = new AgentSession({
      sessionId,
      agentRef: agent.id,
      agent: sessionAgent,
      context,
      invocationInputs,
      deps: {
        ...deps,
        ...(opts.oneShot === true ? {} : chatAttemptDeadline(sessionAgent)),
        whenReady,
      },
    });
    const handle = createSessionHandle(
      bus,
      sessionId,
      () => session.cancel(),
      undefined,
      'subscribe-only',
    );
    attached.handle = handle;
    return {
      session,
      handle,
      sessionId,
      ...(workflow.wiring
        ? {
            runAssignment: (job: WorkflowAssignment, signal: AbortSignal) =>
              runInline(job, signal, { onStart: () => {}, onNode: () => {} }),
          }
        : {}),
      ...(!workflow.queue || !workflow.sharing
        ? {}
        : {
            workflows: {
              prepareFixed: workflow.wiring?.author.prepare,
              queue: workflow.queue,
              sharing: workflow.sharing,
              mayList: sessionAgent.tools?.includes('list_workflows') === true,
            },
          }),
      ...(workflow.inlineActivity === undefined
        ? {}
        : { inlineWorkflows: workflow.inlineActivity }),
      agent,
      ...freshSessionFeatures(runtime),
      liveEvidence: runtime.liveEvidence,
      workerConnection: workerRoute,
      toolChoice: runtime.toolChoice,
      hasTurnCredential: turnCredentialProbe(providers, keyTarget),
      ...(boundToolSupport === undefined ? {} : { boundToolSupport }),
      ...(boundReasoning === undefined ? {} : { boundReasoning }),
      ...(runtime.boundEffortTiers === undefined
        ? {}
        : { boundEffortTiers: runtime.boundEffortTiers }),
      ...(opts.chat.promptCache?.ttl === '1h' ? { longCacheTtlRequested: true } : {}),
      announceContextLoaded,
      publishContextLoaded,
      get wiredTools() {
        const admitted = deps.captureToolAdvertisement?.();
        return visibleToolGrants(sessionAgent.tools ?? [], skills).filter(
          (id) => admitted?.(id) ?? true,
        );
      },
      ...(mcpArtifact === undefined
        ? {}
        : { agentSourceLabel: sourceLabel(opts.cwd, mcpArtifact) }),
      context,
      preferenceDirectory: preferenceReader(opts),
      ...sessionBuildMetadata(
        opts,
        agent,
        hasKey,
        'fresh',
        providers,
        deployment,
        accountCurrent,
        opts.agent === undefined && artifact === undefined
          ? undefined
          : (opts.boundModelOrigin ?? 'repository'),
      ),
      contextWindowTokens,
      tools: deps.tools,
      titleRecipient,
      emitSessionEvent: emit,
      mcpSkipped: mcp?.skipped ?? [],
      ...(networkReview ? { networkReview } : {}),
      ...(builtInChat
        ? { mcpAttachmentObservations: attachedMcp?.attachmentObservations ?? (() => []) }
        : {}),
      ...(mcp === undefined
        ? {}
        : {
            closeMcp: (onError?: (id: string, cause: unknown) => void) => mcp.close(onError),
            mcpChildPids: mcp.childPids,
          }),
      titleBilling,
      attachUsageWriter,
      delegatedUsage,
      whenHostSafeToClose,
      ...(outputStore === undefined
        ? {}
        : { closeOutputStore: outputStore.close.bind(outputStore) }),
      attachDurabilityProbe,
      attachEffectTurnAllocator,
      attachEffectJournal,
    };
  } catch (err) {
    // Self-clean: a post-connect construction fault (e.g. a duplicate-id `createToolRegistry` build) must not
    // leak the just-spawned MCP children — tear them down before the failure propagates. The build is then
    // all-or-nothing: it either returns a session that OWNS `closeMcp`, or it has already closed the client.
    await cleanupFailedSessionBuild(opts, outputStore, mcp, err);
    throw err;
  }
}

function liveMcpAdvertisement(
  client:
    | (McpClient & Partial<Pick<AttachedMcpClient, 'availableToolIds' | 'refreshToolDiscovery'>>)
    | undefined,
  http: Pick<NonNullable<ReturnType<typeof authoredHttp>>, 'available'> | undefined,
  keyed: ReturnType<typeof import('../web/keyed-session.js').keyedSession> | undefined,
  sharing: WorkflowSharing | undefined,
  work: LiveEvidence['work'],
) {
  const refresh = client?.refreshToolDiscovery;
  const read = client?.availableToolIds;
  const managed = new Set(client?.toolDefs.map(({ id }) => id) ?? []);
  const attached = refresh !== undefined && read !== undefined;
  return {
    ...(attached
      ? {
          refreshToolAdvertisement: (signal: AbortSignalLike) =>
            work.adaptive || work.textOnly || work.statusOnly ? Promise.resolve() : refresh(signal),
        }
      : {}),
    captureToolAdvertisement: () => {
      const target = work.targetOffer();
      if (work.statusOnly) return (id: string) => id === 'delegation_status';
      const available = attached ? read() : undefined;
      const enabled = http?.available() === true;
      const search = keyed?.available() === true;
      const names = sharing?.offered() === true;
      return (id: string) => {
        if (!work.workflowOffer(id)) return false;
        if (target !== undefined && id !== target) return false;
        if (id === 'list_workflows') return names;
        if (id === 'http_request') return enabled;
        if (id === 'web_search') return search;
        return available === undefined || !managed.has(id) || available.has(id);
      };
    },
  };
}

async function managedChatMcp(
  opts: Pick<
    BuildChatSessionOptions,
    | 'toolHost'
    | 'operatorHomeDir'
    | 'operatorConfigPath'
    | 'noticeSurface'
    | 'networkProfiles'
    | 'chat'
    | 'startingMode'
    | 'requestContext'
    | 'workOwner'
    | 'onRequestContextFault'
  >,
  options: ConnectAgentMcpOptions,
  agent: AgentDefinition,
  providers: ProviderResolver,
  owner: string,
  localOnly: boolean,
): Promise<AttachedMcpClient | undefined> {
  const { operatorHomeDir: home } = opts;
  if (
    home === undefined ||
    opts.noticeSurface !== 'tui' ||
    opts.toolHost !== undefined ||
    (opts.operatorConfigPath !== undefined && opts.operatorConfigPath !== globalConfigPath(home))
  )
    return undefined;
  const { connectAttachedMcp } = await import('../mcp/attached-client.js');
  const context = { home, cwd: options.cwd };
  const notice =
    opts.onRequestContextFault &&
    ownSessionNotification(opts.workOwner, opts.onRequestContextFault);
  const connect = {
    ...options,
    onCacheCleanupUnconfirmed: notice,
    onIsolationSkip: notice,
  };
  const { networkProfiles, startingMode } = opts;
  if (
    !localOnly &&
    opts.requestContext === 'chat' &&
    networkProfiles &&
    startingMode?.authority.interactive &&
    startingMode.mode !== 'plan'
  ) {
    const plan = chatWebRecipients(agent, providers, owner);
    if (plan?.current()) {
      const { createNetworkSession } = await import('../web/research-runtime.js');
      return connectAttachedMcp(
        context,
        connect,
        createNetworkSession(networkProfiles, plan, startingMode, opts.chat.webTurnLimits),
      );
    }
  }
  return connectAttachedMcp(context, connect);
}

/** Report uncertain output cleanup without exposing native errors or replacing the build failure. */
function reportOutputCleanupFailure(
  opts: Pick<BuildChatSessionOptions, 'workOwner' | 'onListenerError'>,
  cause: unknown,
): void {
  if (opts.workOwner !== undefined) {
    opts.workOwner.cleanupUncertain(cause);
    return;
  }
  try {
    opts.onListenerError?.('Session output cleanup could not be confirmed.');
  } catch {
    // A failed diagnostic cannot replace the original build failure.
  }
}

/**
 * The cleanup after a session build fails: report the failure to the work owner, then close the MCP children the
 * build already spawned. Best-effort: a teardown rejection is reported as uncertain cleanup and must NOT mask the
 * build's own error, which the caller rethrows (preserve the primary).
 */
async function releaseFailedBuild(
  workOwner: SessionWorkOwner | undefined,
  mcp: McpClient | undefined,
  err: unknown,
): Promise<void> {
  workOwner?.failure(err);
  if (mcp === undefined) return;
  try {
    await closePreparedMcp(
      mcp,
      workOwner === undefined ? undefined : (_id, cause) => workOwner.cleanupUncertain(cause),
      workOwner?.invocation.registry.budget,
    );
  } catch (cause) {
    workOwner?.cleanupUncertain(cause);
  }
}

/**
 * Return the agent the runtime session binds: the original `agent` with its `tools` grant **unioned** with the
 * discovered MCP tool ids (2.R). Declaring an `mcp_servers` entry implicitly grants that server's discovered
 * (already `tools_allowlist`-narrowed) tools — the only coherent grant, since the namespaced ids are discovered
 * dynamically and cannot be pre-listed in `tools:` ([ADR-0052](../../../docs/decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §3,
 * "the agent's `tools:` grant AND `tools_allowlist` narrow … with zero engine-interface change"). Built-ins stay
 * governed by `tools:`. Returns the agent unchanged when no MCP tools were discovered.
 */
function withMcpGrant(agent: AgentDefinition, mcp: McpClient | undefined): AgentDefinition {
  if (mcp === undefined || mcp.toolDefs.length === 0) return agent;
  const tools = [...new Set([...(agent.tools ?? []), ...mcp.toolDefs.map((def) => def.id)])];
  return { ...agent, tools };
}

/** Saved built-in grants retain their snapshot and gain the typed tool at runtime. */
function withBuiltInChatGrants(
  agent: AgentDefinition,
  builtIn: boolean,
  search: boolean,
  pages: boolean,
): AgentDefinition {
  if (!builtIn) {
    return agent.tools?.includes('text_perspectives') === true
      ? { ...agent, tools: agent.tools.filter((id) => id !== 'text_perspectives') }
      : agent;
  }
  return {
    ...agent,
    tools: [
      ...new Set([
        ...(agent.tools ?? []),
        ...(search ? ['web_search'] : []),
        ...(pages ? ['http_request'] : []),
        'git_inspect',
        'propose_note',
        'recall_note',
        'use_skill',
        'read_skill_file',
        'make_directory',
        'move_file',
        'delete_file',
        'text_perspectives',
        // Phase 2.6.N: offered only where the chat wired the delegation delegates; `narrowToWired` drops
        // every one of them on a surface that did not.
        'list_agents',
        'invoke_agent',
        'delegate_task',
        'delegation_status',
        'delegation_control',
        // The workflow tools are dropped by `narrowToWired` on a host without the workflow delegates.
        'author_workflow',
        'list_workflows',
        'run_workflow',
      ]),
    ],
  };
}

// Capture the already pinned primary, never a new selection from the worker's resolver.
// The connection ID stays in memory and out of SessionContext and provider requests.
function reviewedChatSupport(
  agent: AgentDefinition,
  providers: ProviderResolver,
  deployment: SessionContext['modelDeployment'],
  root: boolean,
) {
  const builtIn = isBuiltInChatAgent(agent);
  const primary =
    !isBuiltInLlmProviderId(agent.provider) && (builtIn || deployment !== undefined)
      ? providers.resolveProvider(agent.provider, agent.model)
      : undefined;
  const connectionId = root && primary ? chatConnectionId(primary) : undefined;
  return {
    titleRecipient: () => {
      if (!root || !primary || !deployment || !connectionId) return undefined;
      const recipient = chatTitleRecipient(primary);
      if (
        recipient?.connectionId !== connectionId ||
        recipient.deployment.routeKey !== deployment.routeKey ||
        recipient.deployment.provider !== deployment.provider ||
        recipient.deployment.model !== deployment.model ||
        recipient.deployment.route !== deployment.route
      )
        return undefined;
      return recipient;
    },
    boundToolSupport: builtIn ? primary?.supports.tools : undefined,
    boundReasoning: primary?.supports.reasoning,
    accountCurrent: primary ? chatConnectionCurrent(primary) : undefined,
    workerRoute: !root && primary ? workerConnection(primary) : undefined,
    rootChatDeployment:
      deployment && connectionId !== undefined
        ? Object.freeze({ ...deployment, connectionId })
        : undefined,
  };
}

function reviewedChatTools(
  agent: AgentDefinition,
  toolSupport: boolean | undefined,
  builtIn: boolean,
): AgentDefinition {
  if (toolSupport !== false) return agent;
  return {
    ...agent,
    tools: [],
    ...(builtIn
      ? {
          system_prompt:
            'You are Relavium, an assistant for clear and practical conversation. This model can reply in text. Be explicit about uncertainty and about work that would require tools.',
        }
      : {}),
  };
}

function visibleToolGrants(
  tools: readonly string[],
  skills: ChatSkills | undefined,
): readonly string[] {
  return skills?.hasModelTools() === true
    ? tools
    : tools.filter((tool) => tool !== 'use_skill' && tool !== 'read_skill_file');
}

/**
 * Narrow a runtime agent's `tools` grant to those whose required {@link ToolHost} arm is wired (the 2.5.A
 * advertise-filter, ADR-0055): an unwired tool is never offered to the model, so the agent's "say so plainly"
 * path applies and the model cannot call a capability that isn't there. Applied to the EFFECTIVE agent only —
 * the original (persisted/exported) agent keeps the author's full grant. The dispatch `tool_unavailable`
 * backstop (EA1) still fail-closes anything that slips through.
 */
interface WiredToolGates {
  readonly guideBuiltIn: boolean;
  readonly canAsk: boolean;
  readonly canTextPerspectives: boolean;
  readonly notes: ChatNotes | undefined;
  readonly skills: ChatSkills | undefined;
  readonly delegation: DelegationDelegates | undefined;
  readonly workflows: BuildChatSessionOptions['workflows'] | undefined;
}

function narrowToWired(
  agent: AgentDefinition,
  host: ToolHost,
  defs: readonly ToolDef[],
  gates: WiredToolGates,
): AgentDefinition {
  const { canAsk, canTextPerspectives, notes, skills, delegation, workflows } = gates;
  // The SECOND advertise gate (the first is the engine's `delegateAvailable`, per turn): without `askUser` in this list the
  // tool is dropped from the effective grant even on a driver that wired the delegate (ADR-0132 §1).
  const tools = wiredToolIds(agent.tools ?? [], host, defs, {
    delegates: [
      ...(canAsk ? (['askUser'] as const) : []),
      ...(canTextPerspectives ? (['textPerspectives'] as const) : []),
      ...(delegation === undefined
        ? []
        : ([
            'invokeAgent',
            'listAgents',
            'delegateTask',
            'delegationStatus',
            'delegationControl',
            // No dedicated definition-save approval gate on this host.
          ] as const)),
      ...(workflows?.sharing ? (['listWorkflows'] as const) : []),
      ...(workflows === undefined ? [] : (['authorWorkflow', 'runWorkflow'] as const)),
      ...(notes?.modelDelegates() ?? []),
      ...(skills?.modelDelegates() ?? []),
    ],
  });
  return {
    ...agent,
    tools,
    ...(gates.guideBuiltIn ? { system_prompt: builtInWiredPrompt(tools) } : {}),
  };
}

/**
 * Return the bound agent for a mid-session model SWITCH ([ADR-0059](../../../../docs/decisions/0059-cli-mid-session-model-reseat.md)):
 * the snapshot with `model`/`provider` swapped to the picked pair and the original `fallback_chain` DROPPED (it
 * belonged to the old model; the resumed instance builds its own default plan for the new model, exactly as a fresh
 * session on it would). Operates on a fresh copy — never mutates the input. Shared by the standalone `chat` reseat
 * (`buildReseatWiring`) and the in-Home chat reseat (`driveHome`) so the swap rule has ONE home.
 *
 * `reasoningEffort` ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md)) rides the
 * picker's effort sub-step: a defined tier is bound onto the swapped agent; `undefined` DROPS any prior
 * `reasoning_effort` (a non-reasoning target can't use one, and the picker only omits it for such a target), so the
 * new binding never carries a stale tier from the old model.
 */
export function swapAgentModel(
  agent: AgentDefinition,
  modelId: string,
  provider: ProviderId,
  reasoningEffort?: ReasoningEffort,
): AgentDefinition {
  // A fresh copy, then `delete` the optional `fallback_chain` (removes the key entirely — never an explicit
  // `undefined` under exactOptionalPropertyTypes — and mutates only this copy, never the loaded record).
  const next: AgentDefinition = { ...agent, model: modelId, provider };
  delete next.fallback_chain;
  // Bind the picked tier, or drop any prior one (same `delete` discipline — never an explicit `undefined`).
  if (reasoningEffort === undefined) delete next.reasoning_effort;
  else next.reasoning_effort = reasoningEffort;
  return next;
}

/** A resumed session (2.N) plus the two extra facts the REPL needs: the reconstructed state + the next seq. */
export interface BuiltResumedChatSession extends BuiltChatSession {
  /** The reconstructed in-flight state the view seeds from (carried cost + prior completed-turn count). */
  readonly resumeState: SessionResumeState;
  /**
   * The first `sequenceNumber` the persister assigns to a new message — past the persisted MAX so a continued
   * session does not collide on the `(session_id, sequence_number)` UNIQUE index.
   */
  readonly nextSequenceNumber: number;
  /**
   * The bound provider that has no key, when the caller asked to defer that refusal
   * ({@link BuildResumedChatSessionOptions.deferMissingKey}). Absent ⇒ the provider has a key.
   */
  readonly missingKeyProvider?: ProviderId;
}

export interface BuildResumedChatSessionOptions extends Pick<
  BuildChatSessionOptions,
  | 'networkProfiles'
  | 'startingMode'
  | 'requestContext'
  | 'instructions'
  | 'notesConfig'
  | 'undoConfig'
  | 'deferInstructionsUntilPaint'
  | 'onRequestContextFault'
  | 'onRequestContextSent'
  | 'askUser'
  | 'delegation'
  | 'workflows'
  | 'checkpoint'
  | 'afterTurnCompaction'
  | 'onCompactionStart'
  | 'operatorHomeDir'
  | 'operatorConfigPath'
  | 'outputStoreFactory'
  | 'fsPolicy'
  | 'nativeProcesses'
  | 'managedMacos'
  | 'workOwner'
  | 'deadlineTimer'
> {
  readonly requestContextState?: ChatRequestContext;
  readonly recoveredRouteExposure?: number;
  readonly retainedUndo?: ChatUndo;
  readonly retainedPreferenceDirectory?: () => string;
  readonly retainedProjectConfinement?: ProjectConfinementObservation;
  /** The resolved `[chat]` block (turn cap, cost cap) — applied to the resumed session's deps. */
  readonly chat: ResolvedChatConfig;
  readonly maxTokensEstimate?: number;
  /**
   * Build even when the snapshot's provider has no key, and report it as
   * {@link BuiltResumedChatSession.missingKeyProvider} instead of refusing (MVP-A4). Only an INTERACTIVE
   * restoration (standalone or Home) sets it: the user can still connect a key or use `/models`, which a refusal
   * before the REPL would make impossible. Absent/`false` (a model reseat or non-interactive resume) ⇒ refuse.
   */
  readonly deferMissingKey?: boolean;
  /**
   * The session is the chat just ended, rebuilt under a model the person picked in `/models` (ADR-0059 reseat), not a saved session coming back: the
   * model is the person's own choice, which the reviewer's model origin reads as the operator's (ADR-0158 section 9). Absent ⇒ a resume.
   */
  /** Reopen the saved conversation after a failed tool refresh without
   * another attempt to initialize attachments. A later refresh is explicit. */
  readonly pauseAttachments?: boolean;
  readonly reseated?: boolean;
  /**
   * Sink for a WITHHELD reasoning tier (ADR-0071 §6) — see {@link BuildChatSessionOptions.onEffortWithheld}. A
   * RESUMED session is where a stale tier is likeliest: the snapshot carries the tier the agent was authored
   * with, and the catalog may have moved under it since.
   */
  readonly onEffortWithheld?: (note: string) => void;
  /** Where the notices are read — see {@link BuildChatSessionOptions.noticeSurface}. Absent ⇒ the scripted wording. */
  readonly noticeSurface?: NoticeSurface;
  /** Required production disclosure after an aborted turn's actual effect producers have joined. */
  readonly onEffectAttention?: (note: string) => void;
  /** Unpriced-model notice (ADR-0071 §K7) — see {@link BuildChatSessionOptions.onUnpriced}. */
  readonly onUnpriced?: (note: string) => void;
  /**
   * Sink for a throwing passive subscriber (#228) — see {@link BuildChatSessionOptions.onListenerError}.
   * A RESUMED session is the HIGHEST-contention surface for it: two `chat-resume` processes on one session
   * write the same `history.db` rows concurrently (#227).
   */
  readonly onListenerError?: (note: string) => void;
  /** The loaded session record (its frozen `agentSnapshot` + `context` rebind the session). */
  readonly record: AgentSessionRecord;
  /** The session's persisted transcript, in any order ({@link reconstructSessionState} sorts it). */
  readonly messages: readonly SessionMessage[];
  /**
   * Wall-clock in ms (injectable for tests) — feeds the bus + the chain clock. It clocks ONLY the continued
   * turn(s); the carried-over rows keep their original persisted timestamps, so a post-resume `history.db`
   * shows an expected time discontinuity at the resume boundary.
   */
  readonly now: () => number;
  /** The provider seam (injectable for tests); defaults to the env/keychain resolver. */
  readonly providers?: ProviderResolver;
  /** The tool-execution host (injectable for tests); defaults to the full-capability chat host (chat-read-write); its writes/egress are gated by the ADR-0057 approval regime, not capability absence. */
  readonly toolHost?: ToolHost;
  /**
   * Injectable MCP connect-all (2.R; see {@link BuildChatSessionOptions.startMcpClient}).
   *
   * **The `signal` parameter is not decoration.** This declared a ONE-argument function while the fresh
   * path's declared two, and TypeScript accepts a shorter parameter list — so the resumed path's contract
   * silently said "there is no connect signal here" while the runtime passed one anyway. That is the same
   * shape as the dropped `open: () =>` closure ADR-0088 §1.3 records: a signal that type-checks its way out
   * of existing. Kept identical to the fresh declaration so the two paths cannot disagree again.
   */
  readonly startMcpClient?: NonNullable<ConnectAgentMcpOptions['startMcpClient']>;
  /**
   * The consent gate ([ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §1) —
   * threaded to {@link connectAgentMcp} so a chat session's declared stdio server is not spawned until the
   * user has agreed to it. §1 names BOTH connect paths; only `relavium run` wired it at first, which left
   * `chat`, `chat-resume`, the Home and `agent run` spawning ungated.
   */
  readonly consentGate?: StdioConsentGate;
  /** The agent artifact these servers were declared in — shown at the consent prompt (ADR-0084 §7). */
  readonly mcpArtifact?: string;
  /** Resolve `{{secrets.<name>}}` in an MCP server `env` (2.R Step 4; see {@link BuildChatSessionOptions.mcpSecretResolver}). */
  readonly mcpSecretResolver?: McpSecretResolver;
  /** Config `[[mcp_servers]]` registrations for by-name `ref` resolution (2.R Step 4b; see {@link BuildChatSessionOptions.mcpRegistrations}). */
  readonly mcpRegistrations?: readonly McpServerRegistration[];
  /**
   * Cancels the MCP connect + discovery ([ADR-0088](../../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md)
   * §1.1). A connect can be the longest thing a session start does — up to `stdio`'s 120 s while a cold `npx`
   * resolves — so a surface that reaps children on a signal needs the connect itself to be interruptible, not
   * merely survivable.
   */
  readonly mcpConnectSignal?: AbortSignalLike;
  /** Sink for an `on_exceed: 'warn'` pre-egress budget warning (see {@link BuildChatSessionOptions}). */
  readonly onBudgetWarning?: (warning: ChatBudgetWarning) => void;
  /** The ADR-0065 §2 user-pricing overlay (2.5.G S10; see {@link BuildChatSessionOptions.resolvePrice}) — so a
   *  resumed session enforces + tracks a user-priced model exactly like a fresh one. */
  readonly resolvePrice?: PricingOverlay;
}

/**
 * Assemble a RESUMED `relavium chat` session (2.N) over `AgentSession.resume`: rebind the session's frozen
 * agent + context from the loaded record, reconstruct its in-flight state from the persisted transcript
 * ({@link reconstructSessionState} — text-only; a crash remnant is rolled back, and a retained interrupted turn resumes as its user message, ADR-0119), and wire the
 * SAME platform-capability runtime a fresh session uses. The resumed session lands directly at idle and does
 * NOT re-emit `session:started`; the next `sendMessage` continues the conversation. A session with no stored
 * `agentSnapshot` cannot be rebound and is a clean invalid invocation (exit 2).
 */
export async function buildResumedChatSession(
  opts: BuildResumedChatSessionOptions,
): Promise<BuiltResumedChatSession> {
  opts.workOwner?.assertAdmitting();
  const { record, messages } = opts;
  assertSessionFsPolicy(opts.fsPolicy, record.context.workingDir, opts.chat);
  const agent = record.agentSnapshot;
  if (agent === undefined) {
    throw new CliError(
      'invalid_invocation',
      `session ${record.id} has no stored agent snapshot and cannot be resumed`,
    );
  }
  validateSessionAgentPrompt(agent);
  const deployment = record.context.modelDeployment;
  if (
    deployment !== undefined &&
    (deployment.provider !== agent.provider || deployment.model !== agent.model)
  )
    throw new CliError('invalid_invocation', 'The saved model and reviewed route disagree.');
  const workflowProviders = opts.providers ?? createProviderResolver();
  const resolver = bindSessionDestinations(
    workflowProviders,
    agent,
    record.context.fallbackDestinations ?? [],
    deployment,
    record.id,
  );
  const missing =
    deployment === undefined && !isBuiltInLlmProviderId(agent.provider)
      ? { provider: agent.provider, model: agent.model }
      : unavailableSessionEntry(agent, resolver, record.id);
  const changedFallback =
    missing !== undefined &&
    'fallbackIndex' in missing &&
    missing.fallbackIndex !== undefined &&
    isBuiltInLlmProviderId(missing.provider);
  const unpriced =
    missing === undefined &&
    requiresVerifiedChatPricing(opts.chat) &&
    !reviewedModelSatisfiesChatCap(resolver, deployment);
  const unavailable = unpriced ? { provider: agent.provider, model: agent.model } : missing;
  const connectionNotice = changedFallback
    ? 'A fallback destination cannot be verified for this conversation. Choose This chat in /models to continue with a reviewed connection.'
    : unpriced
      ? 'This chat’s spending policy requires a verified USD tariff. Choose a compatible model with /models.'
      : missing === undefined
        ? undefined
        : unavailableProviderMessage(
            missing,
            opts.deferMissingKey === true ? 'resumed-chat' : 'shell',
          );
  if (connectionNotice !== undefined && opts.deferMissingKey !== true)
    throw new CliError('invalid_invocation', connectionNotice);
  // A disconnected interactive resume can open the transcript and reseat through /models.
  // Retain the refusal on this host so a later connection still needs a fresh tool/route build.
  const providers = retainUnavailableProviders(
    resolver,
    unavailable === undefined
      ? []
      : [unavailable, { provider: agent.provider, model: agent.model }],
  );
  const deferredKey = deferChatKeyProbe(agent.provider, agent.model, providers);
  function checkKey(target: ReturnType<typeof chatKeyTarget>): ProviderId | undefined {
    if (unavailable !== undefined || target === undefined || hasTurnCredential(providers, target))
      return undefined;
    if (opts.deferMissingKey !== true)
      throw new CliError(
        'invalid_invocation',
        missingKeyMessage(target.provider, providers.credentialSurface),
      );
    return target.provider;
  }
  let missingKeyProvider = deferredKey ? undefined : checkKey(agent);
  // Clamp the restored fs-scope tier to the host-allowed ceiling (full→project for the chat surface),
  // mirroring buildChatSession — so a PRE-2.5.A session persisted with a broader `full` scope resumes at the tier
  // the host actually jails to, keeping the dispatch context, the host jail, and the persisted record consistent.
  const context: SessionContext = {
    ...record.context,
    fsScopeTier: clampChatTier(record.context.fsScopeTier),
  };
  delete context.variables; // Historical variables are never replayed.
  let workflowGovernor: GovernorWiring | undefined;
  let recordInlineCost: ((cost: InlineWorkflowCost) => Promise<void>) | undefined;
  let recordInlineUsagePending:
    | ((pending: import('./inline-workflow.js').InlineWorkflowUsagePending) => Promise<void>)
    | undefined;
  let recordInlineUsageDisposition: InlineUsageDispositionWriter | undefined;
  // Late-bound after `narrowToWired`: the inline check runs during a turn, never before the builder returns.
  let parentOfferedTools: readonly string[] | undefined;
  let inlineUsageStop: UsageStop | undefined;
  let inlineWorkflowCost = 0;
  const runInline = async (
    request: {
      readonly route?: WorkflowAssignment['route'];
      readonly adaptive?: WorkflowAssignment['adaptive'];
      readonly yaml: string;
      readonly inputs?: Readonly<Record<string, unknown>> | undefined;
    },
    signal: AbortSignalLike | undefined,
    hooks: {
      readonly onStart: (
        workflowId: string,
        definition: InlineWorkflowDefinition,
        runId: string,
      ) => void;
      readonly onNode: (nodeId: string, status: 'completed' | 'failed' | 'skipped') => void;
    },
  ) => {
    const result = await runInlineWorkflow({
      ...request,
      ...hooks,
      providers: request.route
        ? bindSessionModelDeployment(workflowProviders, request.route.deployment)
        : workflowProviders,
      workspaceDir: context.workingDir,
      fsScopeTier: context.fsScopeTier,
      homeDir: opts.operatorHomeDir ?? homedir(),
      nativeProcesses: opts.nativeProcesses,
      parentCapMicrocents: opts.chat.maxCostMicrocents,
      parentPreEgress: workflowGovernor?.preEgress,
      ...(inlineUsageStop ? { usageStop: inlineUsageStop } : {}),
      resolvePrice: sessionAgentPricing(request.route ?? agent, opts.resolvePrice),
      maxTokensEstimate: opts.maxTokensEstimate,
      parentStrictPricing: opts.chat.strictCostCap === true,
      parentSessionId: record.id,
      parentTools: parentOfferedTools,
      onListenerError: opts.onListenerError,
      // Same rule as the fresh path: the governor's realized + conservative totals are the parent's spend.
      parentSpentMicrocents: () => inlineParentSpent(workflowGovernor, inlineWorkflowCost),
      signal,
      onCost: async (cost) => {
        await recordInlineCost?.(cost);
      },
      onUsagePending: async (pending) => {
        await recordInlineUsagePending?.(pending);
      },
      onUsageDisposition: async (disposition) => {
        await recordInlineUsageDisposition?.(disposition);
      },
      onCommitment: async () => {
        await workflowGovernor?.flushBudgetCommitments();
      },
    });
    inlineWorkflowCost = addInlineRunCost(inlineWorkflowCost, result);
    return result;
  };
  const workflow = workflowRuntime(
    opts,
    context.workingDir,
    record.id,
    workflowProviders,
    runInline,
  );
  const storedState = reconstructSessionState(record, messages);
  const resumeState =
    opts.recoveredRouteExposure === undefined
      ? storedState
      : {
          ...storedState,
          routeHeldMicrocents: opts.recoveredRouteExposure,
          conservativeCostMicrocents: addRecoveredExposure(
            storedState.conservativeCostMicrocents,
            opts.recoveredRouteExposure,
          ),
        };

  // Re-discover the frozen agent's `mcp_servers` fresh each resume (2.R) — the snapshot stored the author's
  // agent, NOT a baked tool grant, so a server whose tool set changed is picked up correctly. The spawn cwd is
  // the session's frozen working dir. Connect last (after the sync reconstruct/validate) so a reconstruct fault
  // never leaks an opened connection.
  // Through the SHARED mapper, with this path's two differences passed in — rather than a second inline copy
  // of the same record. The copy is how `connectSignal` came to be wired on one path and dead on the other.
  //
  // The artifact label is the SESSION, not a file. A resume runs the agent SNAPSHOT frozen at session start,
  // so the file the agent originally came from may have changed or be gone — naming it would tell the user to
  // go review bytes that are not what is about to run (ADR-0084 §7).
  const mcpOptions = mcpOptionsFor(
    opts,
    opts.mcpArtifact ?? `resumed session ${record.id}`,
    context.workingDir,
    observeChatProject(context.workingDir, record.id, opts.chat, opts.retainedProjectConfinement)
      .preferences.commandIsolation === 'isolated',
  );
  const { boundToolSupport, boundReasoning, rootChatDeployment, accountCurrent, titleRecipient } =
    reviewedChatSupport(agent, providers, deployment, true);
  // Frozen grants predate the interactive-origin bit. The bit is still required for network wiring.
  const builtInDefinition = isBuiltInChatAgent(agent);
  const builtInChat = record.context.builtInChat === true && builtInDefinition;
  const attachedMcp =
    !opts.pauseAttachments && unavailable === undefined && boundToolSupport !== false && builtInChat
      ? await managedChatMcp(opts, mcpOptions, agent, providers, record.id, false)
      : undefined;
  const mcp =
    unavailable === undefined
      ? (attachedMcp ?? (await connectAgentMcp(agent.mcp_servers, mcpOptions)))
      : undefined;

  let outputStore: SessionOutputStore | undefined;
  try {
    opts.workOwner?.assertAdmitting();
    if (opts.operatorHomeDir !== undefined && opts.toolHost === undefined)
      outputStore = await prepareSessionOutputStore(opts.operatorHomeDir, opts.outputStoreFactory);
    reportOutputStartupSweep(outputStore, opts.onListenerError);
    opts.workOwner?.assertAdmitting();
    const {
      boundEffortTiers,
      liveEvidence,
      toolChoice,
      titleBilling,
      attachUsageWriter,
      delegatedUsage,
      whenHostSafeToClose,
      confinement,
      bus,
      deps,
      networkReview,
      emit,
      host,
      governor,
      recordInlineCost: recordInlineCostFn,
      recordInlineUsagePending: recordInlineUsagePendingFn,
      recordInlineUsageDisposition: recordInlineUsageDispositionFn,
      attachDurabilityProbe,
      attachEffectJournal,
      attachEffectTurnAllocator,
      projectConfinementObservation,
      requestContextState,
      notes,
      undo,
      skills,
      instructions,
      instructionFloor,
      announceContextLoaded,
      publishContextLoaded,
    } = buildSessionRuntime(
      {
        ...opts,
        providers,
        ...(workflow.wiring === undefined ? {} : { workflows: workflow.wiring }),
        binding: agent,
        accountCurrent,
        rootChatDeployment,
        builtInChat,
        attachmentsPaused: opts.pauseAttachments === true,
        search: await chatSearchRuntime(
          opts,
          agent,
          providers,
          record.id,
          context.workingDir,
          attachedMcp?.networkSession,
          builtInChat,
          !opts.pauseAttachments &&
            unavailable === undefined &&
            boundToolSupport !== false &&
            (builtInChat || !!agent.tools?.includes('web_search')),
        ),
        openingFromDisk: true,
      },
      record.id,
      mcp,
      context,
      agent.memory?.type === 'none',
      outputStore,
    );
    if (opts.delegation && agent.memory?.type !== 'none') liveEvidence.restoreNetwork(messages);
    workflowGovernor = governor;
    inlineUsageStop = delegatedUsage.usageStop;
    recordInlineCost = recordInlineCostFn;
    recordInlineUsagePending = recordInlineUsagePendingFn;
    recordInlineUsageDisposition = recordInlineUsageDispositionFn;
    // The same late-bound producer-await slot as the fresh-session path (`CR-30`), declared again because
    // this is a separate function. A resumed session streams exactly like a new one, so leaving it out
    // would have shipped the bound on one of the two ways a chat starts.
    const attached: { handle?: SessionHandle } = {};
    const sessionAgent = withChatOutputDefault(
      narrowToWired(
        reviewedChatTools(
          withMcpGrant(
            withBuiltInChatGrants(
              agent,
              builtInDefinition,
              builtInChat && deps.networkTools?.includes('web_search') === true,
              builtInChat && deps.networkTools?.includes('http_request') === true,
            ),
            mcp,
          ),
          boundToolSupport,
          builtInDefinition,
        ),
        host,
        deps.tools,
        {
          guideBuiltIn: builtInDefinition && boundToolSupport !== false,
          canAsk: opts.askUser !== undefined,
          canTextPerspectives:
            opts.askUser !== undefined &&
            isBuiltInChatAgent(agent) &&
            verifiedOfficialTextRoute(providers, agent.provider, agent.model) !== undefined,
          notes,
          skills,
          delegation: opts.delegation,
          workflows: workflow.wiring,
        },
      ),
      chatOutputSettings(opts.chat),
      officialEndpointOf(deps),
    );
    parentOfferedTools = visibleToolGrants(sessionAgent.tools ?? [], skills);
    const keyTarget = deferredKey
      ? chatKeyTarget(sessionAgent, providers, deps.tools, record.id)
      : agent;
    if (deferredKey) missingKeyProvider = checkKey(keyTarget);
    const contextWindowTokens = sessionContextWindow(agent, deps);
    instructions?.bindWindow(contextWindowTokens);
    const session = AgentSession.resume(
      {
        sessionId: record.id,
        agentRef: agent.id,
        agent: sessionAgent,
        context,
        deps: {
          ...deps,
          ...chatAttemptDeadline(sessionAgent),
          whenReady: () => attached.handle?.whenConsumersReady() ?? Promise.resolve(),
        },
      },
      resumeState,
    );
    const handle = createSessionHandle(
      bus,
      record.id,
      () => session.cancel(),
      undefined,
      'subscribe-only',
    );
    attached.handle = handle;
    // Seed the persister one past the persisted MAX(sequence_number) — a fold (not `Math.max(...spread)`, which
    // would overflow the argument-count limit on a very long transcript) over the durable rows, so it is
    // order-independent and starts an empty transcript at 0 (reduce of `[]` from -1, +1 = 0). NOTE: this is a
    // single-writer assumption — the next seq is read at load time, so two concurrent resumes of the SAME
    // session would collide on the `(session_id, sequence_number)` UNIQUE index (a loud failure, not corruption).
    const nextSequenceNumber = messages.reduce((max, m) => Math.max(max, m.sequenceNumber), -1) + 1;
    return {
      session,
      handle,
      sessionId: record.id,
      liveEvidence,
      toolChoice,
      ...(workflow.wiring
        ? {
            runAssignment: (job: WorkflowAssignment, signal: AbortSignal) =>
              runInline(job, signal, { onStart: () => {}, onNode: () => {} }),
          }
        : {}),
      ...(!workflow.queue || !workflow.sharing
        ? {}
        : {
            workflows: {
              prepareFixed: workflow.wiring?.author.prepare,
              queue: workflow.queue,
              sharing: workflow.sharing,
              mayList: sessionAgent.tools?.includes('list_workflows') === true,
            },
          }),
      ...(workflow.inlineActivity === undefined
        ? {}
        : { inlineWorkflows: workflow.inlineActivity }),
      agent,
      ...(requestContextState === undefined ? {} : { requestContextState }),
      ...(projectConfinementObservation === undefined ? {} : { projectConfinementObservation }),
      ...(notes === undefined ? {} : { notes }),
      ...(undo === undefined ? {} : { undo }),
      ...(skills === undefined ? {} : { skills }),
      ...(instructions === undefined ? {} : { instructions }),
      ...(instructionFloor === undefined ? {} : { instructionFloor }),
      ...(confinement === undefined ? {} : { confinement }),
      ...(opts.chat.promptCache?.ttl === '1h' ? { longCacheTtlRequested: true } : {}),
      // Wait for the active chat's notice sink. A reseat can still fail
      // during adoption, and a legacy tool read has no visible worker frame.
      announceContextLoaded: () => {
        if (storedState.evidenceWithheld) liveEvidence.withheld();
        return announceContextLoaded();
      },
      publishContextLoaded,
      get wiredTools() {
        const admitted = deps.captureToolAdvertisement?.();
        return visibleToolGrants(sessionAgent.tools ?? [], skills).filter(
          (id) => admitted?.(id) ?? true,
        );
      },
      context,
      // A live replacement keeps its original lexical parents. An independent
      // resume starts at the saved workspace and owns the pin admitted for it.
      preferenceDirectory:
        opts.retainedPreferenceDirectory ??
        preferenceReader({
          cwd: context.workingDir,
          ...(opts.fsPolicy === undefined ? {} : { fsPolicy: opts.fsPolicy }),
        }),
      ...(boundEffortTiers === undefined ? {} : { boundEffortTiers }),
      hasTurnCredential: turnCredentialProbe(providers, keyTarget),
      ...(boundToolSupport === undefined ? {} : { boundToolSupport }),
      ...(boundReasoning === undefined ? {} : { boundReasoning }),
      ...sessionBuildMetadata(
        opts,
        agent,
        unavailable === undefined ? memoizedHasKey(providers) : () => false,
        opts.reseated === true ? 'reseat' : 'resumed',
        providers,
        deployment,
        accountCurrent,
      ),
      contextWindowTokens,
      tools: deps.tools,
      titleRecipient,
      emitSessionEvent: emit,
      resumeState,
      nextSequenceNumber,
      ...(networkReview ? { networkReview } : {}),
      ...(missingKeyProvider === undefined ? {} : { missingKeyProvider }),
      ...(connectionNotice === undefined ? {} : { connectionNotice }),
      mcpSkipped: mcp?.skipped ?? [],
      ...(builtInChat
        ? { mcpAttachmentObservations: attachedMcp?.attachmentObservations ?? (() => []) }
        : {}),
      ...(mcp === undefined
        ? {}
        : {
            closeMcp: (onError?: (id: string, cause: unknown) => void) => mcp.close(onError),
            mcpChildPids: mcp.childPids,
          }),
      titleBilling,
      attachUsageWriter,
      delegatedUsage,
      whenHostSafeToClose,
      ...(outputStore === undefined
        ? {}
        : { closeOutputStore: outputStore.close.bind(outputStore) }),
      attachDurabilityProbe,
      attachEffectTurnAllocator,
      attachEffectJournal,
      ...(governor === undefined ? {} : { governor }),
    };
  } catch (err) {
    // Self-clean: a post-connect fault must not leak the just-spawned MCP children (see {@link buildChatSession}).
    await cleanupFailedSessionBuild(opts, outputStore, mcp, err);
    throw err;
  }
}

/** One conservative budget commitment to persist for this session (ADR-0074 §2/§4). */
export interface SessionConservativeCommitment {
  /** The RAW provider model string — the per-model attribution key `session_costs` is keyed on. */
  readonly model: string;
  /** THIS commitment's amount, never a running cumulative. The store adds it to the row AND the aggregate. */
  readonly estimateMicrocents: number;
}

export interface GovernorWiring {
  /** Only the originating host may reserve a complete foreground review. */
  readonly reserveReview?: BudgetGovernor['reserveReview'];
  readonly reserveRelease?: BudgetGovernor['reserveRelease'];
  readonly exposureMicrocents?: number;
  readonly preEgress: NonNullable<SessionDeps['preEgress']>;
  readonly updateCost: NonNullable<SessionDeps['updateCost']>;
  /** The governor's realized total, external nested-run spend included. */
  readonly realizedCostMicrocents: number;
  /** Seed the conservative total on `chat-resume` (ADR-0074 §4) — see `AgentSession.resume`. */
  readonly restoreConservativeCost: NonNullable<SessionDeps['restoreConservativeCost']>;
  /** Await the conservative-commitment durability barrier at a turn boundary (ADR-0074 §2). */
  readonly flushBudgetCommitments: NonNullable<SessionDeps['flushBudgetCommitments']>;
  /**
   * Late-bind the durable writer for conservative commitments (ADR-0074 §4).
   *
   * Late because it cannot be otherwise: the persister needs the session's handle, id, agent and context, all of
   * which only exist AFTER `buildChatSession` returns — and the governor is built inside it. Rather than reorder
   * a construction sequence whose teardown-on-failure ordering is load-bearing, the caller attaches the writer
   * the moment the persister exists.
   *
   * A commitment made before attachment is NOT silently dropped: the governor's emit rejects, which its own
   * barrier turns into a `CommitmentDurabilityError` and a sticky `conservativeDurabilityBroken`. It should never
   * happen — no turn can run before the persister is built — and if it ever does we learn, rather than losing
   * money quietly.
   */
  readonly attachConservativeWriter: (
    write: (commitment: SessionConservativeCommitment) => Promise<void>,
  ) => void;
  /**
   * ADR-0074 §1's escape hatch, now that the total is persisted: clear the conservative commitments by an
   * explicit user decision. Returns what was released.
   *
   * A chat is the long-lived owner §1's harm sentence names — "a single usage-less response would permanently
   * shrink a long-lived chat's cap with no way out" — so persisting the total WITHOUT this would create exactly
   * the failure §1 rejects. It is only ever called from a surface acting on the user's choice, never from a
   * heuristic: "what is forbidden is the system silently deciding the estimate was wrong."
   */
  readonly releaseConservativeCommitments: () => number;
  /** The session's conservative total, and whether its durability is known-broken — what a surface renders. */
  readonly conservativeState: () => {
    microcents: number;
    routeHeldMicrocents?: number;
    durabilityBroken: boolean;
  };
}

/**
 * Wire the ADR-0028 pre-egress cost governor. A positive cap enforces a USD ceiling. Strict pricing also
 * installs a governor on its own, so it can refuse unpriced requests. With a positive cap, `pause_for_approval` and
 * `fail` both settle a tripped turn **loudly** as `budget_exceeded` (the turn core wraps the exceeded error;
 * the interactive REPL itself is the approval gate — no session pause machinery in 1.V), and `warn` is
 * non-blocking, but instead of dropping the warning it forwards to `onWarning` (the REPL surfaces it; a
 * session has no `budget:warning` event of its own). Exported for direct unit coverage of the
 * absent/0/positive arms and the fail/pause/warn behavior.
 */
export function buildGovernorWiring(
  chat: ResolvedChatConfig,
  onWarning?: (warning: ChatBudgetWarning) => void,
  resolvePrice?: PricingOverlay,
  endpointKind?: (id: ProviderId) => EndpointKind,
  onUnpriced?: (note: string) => void,
  maxTokensEstimate?: number,
  surface: NoticeSurface = 'shell',
): GovernorWiring | undefined {
  const cap = chat.maxCostMicrocents ?? 0;
  if (cap <= 0 && chat.strictCostCap !== true) return undefined;
  const budget: Budget = {
    ...(cap <= 0 ? {} : { max_cost_microcents: cap }),
    on_exceed: chat.onExceed ?? 'pause_for_approval',
    // ADR-0071 §K7: refuse a turn on a model we cannot price, instead of the silent degrade-to-allow. Default off.
    ...(chat.strictCostCap ? { strict_cost_cap: true } : {}),
  };
  // Late-bound by `attachConservativeWriter` — see its doc for why it cannot be a constructor argument.
  let writeCommitment: ((c: SessionConservativeCommitment) => Promise<void>) | undefined;
  const governor = new BudgetGovernor({
    budget,
    ...(maxTokensEstimate === undefined ? {} : { defaultMaxTokensEstimate: maxTokensEstimate }),
    // The ADR-0065 §2 user-pricing overlay — so the PRE-EGRESS estimate can price a user-priced (otherwise
    // unknown) model and enforce the cost cap on it. Omit ⇒ an unknown model degrades to `allow` loudly.
    ...(resolvePrice === undefined ? {} : { resolvePrice }),
    // Deprecated host-API compatibility only; admission uses the actual factory-bound plan (ADR-0101).
    ...(endpointKind === undefined ? {} : { resolveEndpoint: endpointKind }),
    // ADR-0071 §K7: a turn ran on a model we could not price, so the cap did not apply to it. Say so, once — a cost
    // cap that silently does not apply is a false sense of safety. `strict_cost_cap` is the block-instead option.
    onUnpriced: (
      model: string,
      capMicrocents: number,
      modalities?: readonly MediaBilledModality[],
    ) => {
      incident('budget_unpriced');
      onUnpriced?.(
        unpricedModelNote(model, capMicrocents, '[chat] strict_cost_cap', modalities, surface),
      );
    },
    emit: (event) => {
      if (event.type === 'budget:estimate_committed') {
        // ADR-0074 §2 on the SESSION surface, and the promise this returns IS the durability the governor's
        // barrier awaits — which is why the write is called directly rather than pushed onto the bus. A bus
        // delivery would resolve whether or not anything reached disk, turning the barrier into theatre.
        if (writeCommitment === undefined) {
          // Unreachable in practice (no turn runs before the persister is built), and deliberately loud rather
          // than a silent `Promise.resolve()`: a dropped commitment is money the cap will forget across a resume.
          return Promise.reject(
            new Error(
              'a conservative commitment was made before the session persister was attached',
            ),
          );
        }
        return writeCommitment({
          model: event.model,
          estimateMicrocents: event.estimateMicrocents,
        });
      }
      incident('budget_warning');
      // `warn` is non-blocking BY CONTRACT. A misbehaving warn surface must never reject this emit — a
      // rejection would propagate as an `internal` turn error and break sendMessage — so swallow a sync throw.
      try {
        onWarning?.({
          spentMicrocents: event.spentMicrocents,
          limitMicrocents: event.limitMicrocents,
          thresholdPct: event.thresholdPct,
        });
      } catch {
        // The warn surface is advisory; it cannot block or fail the turn.
      }
      return Promise.resolve();
    },
  });
  return {
    preEgress: (info) => governor.checkPreEgress(info),
    reserveReview: (quote) => governor.reserveReview(quote),
    reserveRelease: (quote, prior) => governor.reserveRelease(quote, prior),
    get exposureMicrocents() {
      return governor.exposureMicrocents;
    },
    updateCost: (cumulative) => governor.updateCost(cumulative),
    get realizedCostMicrocents() {
      return governor.realizedCostMicrocents;
    },
    restoreConservativeCost: (microcents, routeHeld) =>
      governor.restoreConservativeCost(microcents, routeHeld),
    flushBudgetCommitments: () => governor.flushCommitments(),
    attachConservativeWriter: (write) => {
      writeCommitment = write;
    },
    // ADR-0074 §1's escape hatch, shipped in the SAME change that persists the total — deliberately, because
    // persisting without it is the indefinite block §1 explicitly rejects on exactly this surface.
    releaseConservativeCommitments: () => governor.releaseConservativeCommitments(),
    conservativeState: () => ({
      microcents: governor.conservativeCostMicrocents,
      ...(governor.routeHeldMicrocents === 0
        ? {}
        : { routeHeldMicrocents: governor.routeHeldMicrocents }),
      durabilityBroken: governor.conservativeDurabilityBroken,
    }),
  };
}

/**
 * The output cap for a chat agent that authors none (MVP-A7, ADR-0101's 2026-11-05 amendment): `[chat].max_tokens`
 * when set; otherwise, for an Anthropic agent with no fallback chain on the official endpoint, the model's catalog
 * ceiling — that wire would otherwise carry the adapter's implicit 4,096-token default. Another provider sends no
 * cap unless one is configured, and a chain keeps today's behaviour, since an entry may not take that ceiling.
 *
 * A session with a cost cap keeps today's behaviour too: the governor reserves the effective cap before each turn
 * (ADR-0101), and a catalog ceiling (128,000 tokens on `claude-sonnet-4-6`) would refuse the first turn of a modest
 * cap outright. Applied to the EFFECTIVE agent only, so a resumed or rebound session recomputes it from the current
 * config.
 */
export function withChatOutputDefault(
  agent: AgentDefinition,
  chat: { readonly maxTokens: number | undefined; readonly costCapped: boolean },
  officialEndpoint: (provider: ProviderId) => boolean,
): AgentDefinition {
  if (agent.max_tokens !== undefined) return agent;
  if (chat.maxTokens !== undefined) return { ...agent, max_tokens: chat.maxTokens };
  if (chat.costCapped) return agent;
  if (agent.provider !== 'anthropic' || agent.fallback_chain !== undefined) return agent;
  if (!officialEndpoint(agent.provider)) return agent;
  const ceiling = catalogModel(agent.model)?.maxOutputTokens;
  return ceiling !== undefined && Number.isSafeInteger(ceiling) && ceiling > 0
    ? { ...agent, max_tokens: ceiling }
    : agent;
}

/** The `[chat]` settings the output default reads: the configured cap, and whether a cost cap is set. */
function chatOutputSettings(chat: ResolvedChatConfig): {
  readonly maxTokens: number | undefined;
  readonly costCapped: boolean;
} {
  return { maxTokens: chat.maxTokens, costCapped: (chat.maxCostMicrocents ?? 0) > 0 };
}

/** The output throughput a chat attempt's deadline assumes, thinking included: deliberately slow, in tokens per second. */
export const CHAT_STREAM_TOKENS_PER_SECOND = 25;
/** The longest per-attempt deadline a chat gets, however large its output cap. */
export const MAX_CHAT_ATTEMPT_TIMEOUT_MS = 30 * 60_000;

/**
 * The per-attempt deadline for a chat session whose effective agent carries `max_tokens` (MVP-A7 × ADR-0082 §6).
 * ADR-0082's deadline is ABSOLUTE per attempt and does not reset per chunk, so with the catalog ceiling (128,000 on
 * claude-sonnet-4-6) a healthy reply streaming past 120 s would fail as a billed timeout and be rolled back, where
 * the old 4,096 cap ended it cleanly as truncated. The chat host overrides the default, as §6 lets a host, with a
 * deadline long enough to stream the whole cap at {@link CHAT_STREAM_TOKENS_PER_SECOND}: never below the default,
 * never above {@link MAX_CHAT_ATTEMPT_TIMEOUT_MS}. A stalled stream is still bounded, and the user can cancel it.
 */
export function chatAttemptDeadline(agent: AgentDefinition): {
  readonly attemptTimeoutMs?: number;
} {
  if (agent.max_tokens === undefined) return {};
  const streamMs = Math.ceil(agent.max_tokens / CHAT_STREAM_TOKENS_PER_SECOND) * 1000;
  if (streamMs <= DEFAULT_ATTEMPT_TIMEOUT_MS) return {};
  return { attemptTimeoutMs: Math.min(MAX_CHAT_ATTEMPT_TIMEOUT_MS, streamMs) };
}

/** Whether the session reaches a provider's official endpoint; unknown metadata counts as not official. */
function officialEndpointOf(deps: SessionDeps): (provider: ProviderId) => boolean {
  return (provider) => {
    try {
      const resolved = deps.resolveProvider(provider);
      return resolved !== undefined && resolved.customEndpoint !== true;
    } catch {
      return false;
    }
  };
}

/** A catalog alias does not establish the capacity of a custom service. */
function sessionContextWindow(agent: AgentDefinition, deps: SessionDeps): number | undefined {
  try {
    const native = isBuiltInLlmProviderId(agent.provider);
    const provider = deps.resolveProvider(agent.provider, agent.model);
    if (provider === undefined || (native && provider.customEndpoint === true)) return undefined;
    const window = provider.contextLimit?.(agent.model);
    return window !== undefined && Number.isSafeInteger(window) && window > 0 ? window : undefined;
  } catch {
    // Optional host capacity metadata degrades to unknown; the foreground seam still validates requests.
    return undefined;
  }
}

/** Keep factory resolution separate from advisories: callers acquire custody before inspecting the store. */
async function prepareSessionOutputStore(
  homeDir: string,
  factory: BuildChatSessionOptions['outputStoreFactory'],
): Promise<SessionOutputStore | undefined> {
  return factory === undefined ? createSessionOutputStore({ homeDir }) : factory(homeDir);
}
function reportOutputStartupSweep(
  outputStore: SessionOutputStore | undefined,
  onListenerError: BuildChatSessionOptions['onListenerError'],
): void {
  if (outputStore?.startupSweep.incomplete !== true) return;
  incident('cleanup_pending', { stage: 'cleanup' });
  try {
    onListenerError?.('Output cleanup scanned a bounded subset; remaining folders were preserved.');
  } catch {
    // This advisory never changes output-store custody or the build result.
  }
}

async function cleanupFailedSessionBuild(
  opts: Pick<BuildChatSessionOptions, 'workOwner' | 'onListenerError'>,
  outputStore: SessionOutputStore | undefined,
  mcp: McpClient | undefined,
  err: unknown,
): Promise<void> {
  if (err instanceof SessionOutputStoreError && err.cleanupUncertain)
    reportOutputCleanupFailure(opts, err);
  if (outputStore !== undefined) {
    try {
      await outputStore.close();
    } catch (cause) {
      reportOutputCleanupFailure(opts, cause);
    }
  }
  await releaseFailedBuild(opts.workOwner, mcp, err);
}

function sessionBuildMetadata(
  opts: Pick<
    BuildChatSessionOptions,
    'startingMode' | 'workOwner' | 'fsPolicy' | 'operatorHomeDir' | 'chat' | 'resolvePrice'
  >,
  agent: AgentDefinition,
  hasKey: (provider: ProviderId) => boolean,
  // Stated by each builder, never defaulted: a resumed chat's model origin is read by a stricter rule, a reseated one by a looser (ADR-0158 section 9).
  build: ModelBuild,
  providers: ProviderResolver,
  deployment: SessionContext['modelDeployment'],
  accountCurrent: ChatConnectionCheck | undefined,
  retainedOrigin?: ModelOrigin,
): Pick<
  BuiltChatSession,
  | 'startingMode'
  | 'workOwner'
  | 'fsPolicy'
  | 'operatorHomeDir'
  | 'verifyScripts'
  | 'attentionBell'
  | 'reviewer'
  | 'modelOrigin'
  | 'providerHasKey'
  | 'providerEndpointKind'
  | 'reviewerConnectionCurrent'
  | 'reviewerPricingCurrent'
  | 'webTurnLimits'
> {
  const providerEndpointKind = providers.endpointKind;
  const origin = isBuiltInChatAgent(agent)
    ? (retainedOrigin ?? modelOriginOf(agent, opts.chat, build, deployment))
    : 'repository';
  let reviewerConnectionCurrent: ChatConnectionCheck | undefined;
  let reviewerPricingCurrent: (() => boolean) | undefined;
  if (
    opts.chat.reviewer !== undefined &&
    opts.chat.reviewer.mode !== 'off' &&
    origin === 'operator'
  ) {
    const model =
      opts.chat.reviewer.model === REVIEWER_SESSION_MODEL ? agent.model : opts.chat.reviewer.model;
    if (requiresVerifiedChatPricing(opts.chat)) {
      reviewerPricingCurrent = () => {
        if (deployment !== undefined) return reviewedModelSatisfiesChatCap(providers, deployment);
        const rate =
          sessionAgentPricing(agent, opts.resolvePrice)?.get(model) ?? catalogPricing(model);
        return rate?.provider === agent.provider;
      };
    }
    try {
      if (deployment === undefined) {
        const account = providers.captureConnection?.(agent.provider);
        // The key and endpoint can still match after a signed withdrawal.
        // Re-resolve the exact reviewer, including a separately configured
        // native model, both before dispatch and when its verdict arrives.
        if (account !== undefined)
          reviewerConnectionCurrent = () =>
            account() && providers.resolveProvider(agent.provider, model)?.id === agent.provider;
      } else reviewerConnectionCurrent = accountCurrent;
    } catch {
      // A missing connection witness must never prevent normal chat.
      reviewerConnectionCurrent = undefined;
    }
  }
  return {
    webTurnLimits: opts.chat.webTurnLimits,
    modelOrigin: origin,
    ...(reviewerConnectionCurrent === undefined ? {} : { reviewerConnectionCurrent }),
    ...(reviewerPricingCurrent === undefined ? {} : { reviewerPricingCurrent }),
    providerHasKey: hasKey,
    ...(providerEndpointKind === undefined ? {} : { providerEndpointKind }),
    ...(opts.chat.reviewer === undefined ? {} : { reviewer: opts.chat.reviewer }),
    ...(opts.startingMode === undefined ? {} : { startingMode: opts.startingMode }),
    ...(opts.workOwner === undefined ? {} : { workOwner: opts.workOwner }),
    ...(opts.fsPolicy === undefined ? {} : { fsPolicy: opts.fsPolicy }),
    ...(opts.operatorHomeDir === undefined ? {} : { operatorHomeDir: opts.operatorHomeDir }),
    ...(opts.chat.verifyScripts === undefined
      ? {}
      : { verifyScripts: [...opts.chat.verifyScripts] }),
    ...(opts.chat.attentionBell === undefined ? {} : { attentionBell: opts.chat.attentionBell }),
  };
}
