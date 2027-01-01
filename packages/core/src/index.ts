/**
 * Curated public surface of the platform-independent engine (ADR-0003).
 * Includes YAML validation, planning, execution, checkpoint recovery and agent sessions.
 */

// Workflow parsing, validation and static interpolation checks.
export { parseWorkflow, MAX_SOURCE_CHARS } from './parser.js';
export type { WorkflowDefinition, ParseWorkflowOptions } from './parser.js';

// The hardened decode's structural-token budget (ADR-0035): the CLI's catalog scan charges the same count against its own per-scan budget.
export { countYamlTokens, MAX_YAML_TOKENS } from './yaml-decode.js';

// Agent parser — the `.agent.yaml` sibling of parseWorkflow (CLI catalog scan 2.I, authoring 2.J).
export { parseAgent, AgentParseError } from './agent-parser.js';
export {
  admitInvocationInputs,
  validateSessionAgentPrompt,
  SessionContextError,
} from './engine/session-context.js';
export type { AgentDefinition, ParseAgentOptions } from './agent-parser.js';

// Catalog-aware load-check (1.AF/D15) — validates each agent node's `output_modalities` against its
// resolved model's `media.outputCombinations`, using a host-provided model→capabilities catalog.
export {
  validateWorkflowToolArms,
  validateWorkflowWithCatalog,
  type CatalogValidateOptions,
  type ToolHostArm,
  type WorkflowModelCatalog,
} from './validate-catalog.js';

// Typed, field-named, secret-free parse/validation errors — narrow on `code`, never on `message`.
export {
  WorkflowParseError,
  WorkflowSyntaxError,
  WorkflowValidationError,
  WorkflowSecretLeakError,
  WorkflowGraphError,
  InterpolationError,
  WorkflowContextError,
  SandboxError,
} from './errors.js';
export type {
  WorkflowParseErrorCode,
  WorkflowIssue,
  SecretLeak,
  GraphIssue,
  GraphIssueKind,
  InterpolationErrorCode,
  SandboxErrorReason,
} from './errors.js';

// Structured, un-evaluated interpolation references — the view the DAG builder (1.M) consumes.
export { parseTemplate, templateReferences } from './interpolation/references.js';
export type {
  TemplateSegment,
  InterpolationReference,
  ReferenceKind,
  PipeFilter,
  FilterArg,
} from './interpolation/references.js';
export { collectReferences } from './interpolation/collect.js';
export type { ReferenceSite, ReferenceSiteCategory } from './interpolation/collect.js';

// Static interpolation analyses (1.L2) — also consumed by the future VS Code language server.
export {
  analyzeSecretTaint,
  analyzePreRunReferences,
  analyzeResolvedAgentTaint,
} from './interpolation/analyze.js';

// The `{{ … }}` runtime resolver (1.L2) — evaluate templates against a run scope, eager-once context.
export { resolveTemplate, resolveContext, resolvePublicTemplate } from './interpolation/resolve.js';
export type { RunScope, ResolverCapabilities } from './interpolation/scope.js';
export type { PublicTemplateScope, ContextResolutionSource } from './interpolation/resolve.js';
export {
  createWorkflowContextProjection,
  createWorkflowProvenance,
  ownSecretInputNames,
} from './interpolation/provenance.js';
export type {
  WorkflowContextProjection,
  WorkflowProvenance,
  OwnedSecretInputNames,
} from './interpolation/provenance.js';

// DAG builder + RunPlan (1.M) — compile a validated definition into an executable, topologically
// ordered plan; the run loop (1.N) and AgentRunner (1.O) consume it.
// ADR-0086's ceilings, exported so a host can READ the number it will be judged against — a surface that
// shows an author "the limit is 500" before they hit it beats one that only reports the rejection. §9.3.
export {
  ABSOLUTE_TOOL_ROUNDS,
  ADMISSION_CEILINGS,
  DEFAULT_MAX_PARALLEL,
  collectAgentCeilingIssues,
} from './limits.js';
export { ReviewAdmissionError } from './engine/review-error.js';
export { validateLaunchBindings } from './interpolation/bindings.js';
export { buildRunPlan, engineType as engineNodeType } from './dag.js';
export type { BuildRunPlanOptions } from './dag.js';
export type {
  RunPlan,
  PlanVertex,
  PlanConfig,
  InputPlanConfig,
  AgentPlanConfig,
  ConditionPlanConfig,
  TransformPlanConfig,
  FanOutPlanConfig,
  FanInPlanConfig,
  HumanGatePlanConfig,
  OutputPlanConfig,
  JoinStrategy,
  MergeStrategy,
} from './run-plan.js';

export {
  AdaptiveRun,
  validAdaptiveInputs,
  type AdaptiveAdmission,
  type AdaptiveAssignment,
  type AdaptiveAttempt,
  type AdaptiveDecision,
  type AdaptiveSettlement,
} from './engine/adaptive-run.js';
export { ReviewGrouping } from './engine/review-grouping.js';
export {
  assessReview,
  type ReviewInventory,
  type ReviewCapacity,
  type ReviewEstimate,
  type ReviewAllowance,
} from './engine/review-admission.js';
export {
  ReleaseBook,
  type ReleaseLimit,
  type ReleaseRepair,
  type ReleasePartial,
  type ReleaseLease,
  type ReleaseReceipt,
} from './engine/release-review.js';
export { ReviewPool, type ReviewLease } from './engine/review-pool.js';
export {
  ReviewDelivery,
  type ReviewOrigin,
  type ReviewReference,
} from './engine/review-delivery.js';
export { comparisonInstruction } from './engine/root-comparison.js';
export type { RootComparisonCheck, RootComparisonResult } from './engine/root-comparison.js';
export { ReviewWindow, type ReviewSend } from './engine/review-window.js';
export type { ReviewQuote, ReleaseQuote } from './engine/review-funds.js';
export {
  chooseReviewRoute,
  type ReviewRequirements,
  type ReviewRoute,
} from './engine/review-route.js';
export {
  verifyAssignedRecords,
  verifyDeclaredTotals,
  verifyRankedQueue,
  type QueueSources,
} from './engine/declared-tables.js';
export { ReviewRecord, type ReviewRecordOwner, type ReviewFact } from './engine/review-record.js';
export {
  checkReviewPairs,
  checkReviewLimit,
  compareReviewLimits,
  type LimitPremise,
  type ExpectedPair,
} from './engine/review-verification.js';
export type {
  AdaptiveReply,
  AdaptiveWorkflowHost,
  AdaptiveAttemptGuard,
} from './tools/adaptive-workflow.js';
// ADR-0241 — opt-in assessment for an admitted job.
export {
  defineWorkflowDeliverable,
  type ExpectedWorkflowDeliverable,
  type WorkflowAssessment,
  type WorkflowDeliverable,
  type WorkflowDelivery,
  type WorkflowInspection,
  type WorkflowReviewReport,
} from './engine/deliverable.js';

// Expression sandbox (1.AB) — the deterministic, resource-capped QuickJS-wasm evaluator for the bare
// JS condition / transform / merge_fn expressions (ADR-0027; expression-sandbox-spec.md). The 1.P node
// handlers create one sandbox and call `evaluate`; failures surface as the typed `SandboxError` above.
export { createExpressionSandbox, DEFAULT_SANDBOX_LIMITS } from './expression/sandbox.js';
export type {
  ExpressionSandbox,
  EvaluateInput,
  ExpressionScope,
  ExpressionKind,
  SandboxLimits,
} from './expression/sandbox.js';

// WorkflowEngine + RunEventBus (1.N) — the run loop. Walks the RunPlan, dispatches ready nodes through
// the injected NodeExecutor seam (1.O/1.P fill it), and emits the canonical RunEvent stream with the
// exactly-one-terminal-event guarantee (ADR-0036; sse-event-schema.md). Platform-free: host concerns
// (clock / ids / persistence / abort) are injected via ExecutionHost.
export {
  CompositionRefusal,
  freshCompositionIssue,
  admitComposition,
  compositionAgents,
  COMPOSITION_LIMITS,
} from './engine/composition.js';
export type {
  CompositionBinding,
  CompositionPlan,
  CompositionSource,
  CompositionReader,
  CompositionRoute,
} from './engine/composition.js';
export type {
  CompositionHost,
  ChildInvocation,
  ChildOutcome,
} from './engine/node-handlers/subworkflow.js';
export { WorkflowEngine, hasInactiveCheckpointRoute } from './engine/engine.js';
export type { StartInput, ResumeFromCheckpointInput, WorkflowEngineDeps } from './engine/engine.js';
export { RunEventBus } from './engine/event-bus.js';
export type {
  RunEventBusOptions,
  RunEventListener,
  BusEventListener,
  RunEventDraft,
  SessionEventDraft,
  BusEventDraft,
} from './engine/event-bus.js';
export { createClosedRunHandle } from './engine/run-handle.js';
export type { RunHandle, RunDeparture } from './engine/run-handle.js';
export type { EventConsumption } from './engine/event-stream.js';
export {
  InMemoryRunStore,
  createInMemoryHost,
  createInMemoryCheckpointer,
  createInMemoryRunLeases,
  createInMemoryEffectJournal,
  createInMemoryEffectJournalStore,
  resolveInMemoryLeases,
  createInMemoryTerminalOutbox,
  createAbortController,
  createManualTimerController,
} from './engine/execution-host.js';
// Checkpointer + resume (1.R) — reconstruct a run's state from its persisted event stream (no checkpoint
// table; ADR-0003). The in-memory reference ships here; the SQLite/cloud one is Phase-2/CLI.
export {
  reconstructCheckpointState,
  createCheckpointReconstructor,
  CHECKPOINT_SCHEMA_VERSION,
} from './engine/checkpoint.js';
export type {
  Checkpointer,
  CheckpointState,
  CheckpointNodeState,
  CheckpointPendingGate,
  CheckpointPendingMediaJob,
} from './engine/checkpoint.js';
// The durable-truth oracle (CR-91) — a SUPPORTED testing API, exported deliberately. It is engine-pure and
// ships in `dist` either way (the build excludes only `*.test.ts`), and the surfaces that most need it are
// outside this package: `apps/cli`'s regression harness runs against the real `history.db` store, which is
// where CR-92's acceptance ("live, history, resume and reconcile agree") actually has to be certified.
export { checkDurableTruth, formatDurableTruth } from './engine/durable-truth.js';
export type {
  DurableTruthInput,
  DurableTruthVerdict,
  TerminalView,
} from './engine/durable-truth.js';
// The append-audit harness (CR-10, ADR-0078) — exported for the same reason and on the same terms as the
// oracle above. It answers the one question the durable log CANNOT: whether the committed events are a prefix
// of what the engine asked to persist. Streamed events take sequence numbers and are never persisted, so a
// healthy log reads [0,1,2,3,5,10,…] and a lost event is indistinguishable from one that was never meant to
// land — the witness has to come from the ask side, which only a store decorator holds.
export { createAppendAudit, formatAppendAudit } from './engine/append-audit.js';
export type {
  AppendAskRecord,
  AppendAudit,
  AppendAuditOptions,
  AppendAuditVerdict,
  AppendFault,
} from './engine/append-audit.js';
export type {
  ExecutionHost,
  RunStore,
  Clock,
  IdSource,
  AbortControllerLike,
  InterruptedRun,
  SetTimer,
  ManualTimerController,
  HostMediaRequest,
  HostMediaFetch,
  HostMediaStream,
} from './engine/execution-host.js';
export type {
  NodeExecutor,
  NodeExecContext,
  NodeReceiptContext,
  NodePreparationContext,
  BudgetDispatchPreparation,
  BudgetDispatchPreparationResult,
  NodeOutcome,
  NodeFailure,
  NodeStreamEvent,
  GateRequest,
  GateType,
} from './engine/node-executor.js';
export { decisionsForGateType, gateAcceptsDecision } from './engine/gate-decision-fit.js';

// Typed run-loop API-boundary errors (1.N) — narrow on `code`, never on `message`.
export {
  EngineStateError,
  isTransientEngineStateError,
  TRANSIENT_ENGINE_STATE_CODES,
} from './engine/errors.js';

// ADR-0080's dispatch-side journal seam, re-exported so a `ToolDispatchContext` consumer can satisfy the
// required port from this package alone. The loud unwired variant is what a fixture with no effects passes.
export { unwiredEffectJournal } from '@relavium/shared';
export { journaledTier } from './tools/effect-predicate.js';
export type {
  EffectDispatchPort,
  EffectResumePort,
  EffectSlot,
  EffectTier,
  EffectState,
  EffectCorrelation,
} from '@relavium/shared';
export type { EngineStateErrorCode } from './engine/errors.js';

// ADR-0083 §1's admission gate. The TYPE is the reason this is exported: `EngineStateError.issues` is
// typed by it, so a surface rendering an `input_admission_failed` cannot name what it is holding without
// it. The function comes with it because it is pure and synchronous — a surface that wants to validate a
// form before calling `start()` should run the ENGINE's contract, not a second copy of it.
export { resolveAndValidateWorkflowInputs } from './engine/input-admission.js';
export type {
  InputAdmissionIssue,
  InputAdmissionMode,
  InputAdmissionResult,
} from './engine/input-admission.js';

// Typed run-loop substrate INVARIANT breaches (the bus/stream "can never happen" asserts) — surfaced loud
// so a producer/consumer bug is caught at source rather than silently un-gapping the sequence (ADR-0036).
export { RunLoopInvariantError } from './engine/invariant-error.js';
export type { RunLoopInvariantCode } from './engine/invariant-error.js';

// AgentRunner (1.O) — the single dispatching NodeExecutor for `agent` vertices; a surface constructs
// it with host capabilities (resolveProvider + the chain's keyFor/sleep) and injects it as
// WorkflowEngineDeps.executor (ADR-0038). The correlation-agnostic turn core it wraps stays internal
// to the package — AgentSession (1.V) imports it intra-package, not from this curated surface.
export { createAgentNodeExecutor } from './engine/agent-runner.js';
export type { TurnFailureObservation, TurnFailureObserver } from './engine/turn-failure.js';
export type { AgentRunnerDeps } from './engine/agent-runner.js';
// The per-model reasoning-effort gate (ADR-0071 §6). The engine decides WHETHER a tier is sent; the host injects
// which tiers a model takes and receives the verdict when one is withheld, so it can say so in its own voice.
export { effortToSend, gateReasoningEffort } from './engine/reasoning-effort.js';
export type {
  EffortGateResult,
  ReasoningCapCheck,
  ResolveEffortTiers,
} from './engine/reasoning-effort.js';
export {
  DEFAULT_AGENT_TURN_LIMITS,
  NETWORK_RESULT_WITHHELD,
  NETWORK_TOOL_UNAVAILABLE,
} from './engine/agent-turn.js';
export type {
  AgentTurnLimits,
  ToolRoundCheckpoint,
  ToolRoundLimitDecision,
  ToolRoundLimitHook,
  PreEgressHook,
  PreEgressInfo,
  TextPreEgressInfo,
  GenerativePreEgressInfo,
} from './engine/agent-turn.js';

// Budget governor (1.AC) — the pre-egress cost gate a surface wires behind the `PreEgressHook` seam and
// whose typed cap errors the run/session loops classify (ADR-0028). Exported so a surface can construct the
// governor and narrow on `BudgetExceededError`/`BudgetPauseError` — by `.code` via the exported guards (D10),
// never by message, and never by `instanceof` from a surface: the CLI bundles the engine, so two realizations of
// a class can coexist and `instanceof` answers `false` at the one boundary that must catch it.
export {
  BudgetGovernor,
  BudgetExceededError,
  BudgetPauseError,
  // ADR-0074 §2 — a conservative commitment's durable write failed. A host that wires the governor (the chat path
  // does) must be able to narrow on it: the reservation is deliberately still consuming capacity when it throws.
  CommitmentDurabilityError,
  isBudgetExceededError,
  isBudgetPauseError,
  DEFAULT_MAX_TOKENS_ESTIMATE,
} from './engine/budget-governor.js';
export {
  budgetAllowancePricesMatch,
  quoteBudgetAllowance,
  sameBudgetAllowanceQuote,
} from './engine/budget-allowance.js';
export type {
  AllowanceQuote,
  AllowanceQuoteResult,
  AllowanceQuoteInput,
  AllowanceQuoteContext,
  AllowanceAmount,
  AllowanceProvenance,
  AllowanceEntryIdentity,
  AllowancePricedEntry,
  AllowanceExcludedEntry,
} from './engine/budget-allowance.js';
export type { DispatchAllowanceToken } from './engine/dispatch-allowance.js';
export type {
  BudgetCheckResult,
  CommitmentOrigin,
  GovernorEventDraft,
} from './engine/budget-governor.js';

// AgentSession (1.V) — the agent-first entry point: a multi-turn conversation bound to one agent,
// driving the SAME turn core a workflow `agent` node uses ([ADR-0024], agent-session-spec.md). A surface
// mints a sessionId and constructs it with host capabilities + an injected SessionEventSink; wiring that
// sink onto the shared RunEventBus (per-session sequenceNumber + gap/resync + a SessionHandle) is 1.W,
// and persistence is 1.X. The hard turn cap fails loud with `turn_limit` — never a silent stop.
export {
  AgentSession,
  DEFAULT_SESSION_MAX_TURNS,
  // Context compaction (ADR-0062): the auto-compaction default threshold + the summariser system prompt.
  DEFAULT_COMPACT_THRESHOLD,
  SessionStateError,
  // The id scheme of a command the person typed (`!`): the reviewer is never asked about one (ADR-0158 section 2).
  isUserCommandCallId,
} from './engine/agent-session.js';
export type {
  SessionDeps,
  RequestComposition,
  AgentSessionParams,
  SessionEventSink,
  SessionStreamEvent,
  SessionLifecycleEvent,
  // The envelope-less `agent:approval_requested` body the engine's confirmDispatch emits through the
  // SessionEventSink (ADR-0057 EA5; the Step-4 chat-approval wiring needs to reference it by name).
  SessionApprovalStreamEvent,
  // The reseat-less mode policy (advertise-filter + confirm hook) a host pushes via setTurnPolicy (ADR-0057).
  SessionTurnPolicy,
  // The classified result of a `!`-shell runUserCommand (ADR-0061) — the host renders each case (2.5.D).
  UserCommandOutcome,
  // The classified results of context compaction / trim (ADR-0062) — the host renders each case (2.5.F).
  CompactionResult,
  MemoryPolicyRefusal,
  TrimResult,
  // One tool-less auxiliary model call made through the session's own accounted path (the reviewer, ADR-0158 section 10).
  AuxiliaryRequestInput,
  AuxiliaryRequestResult,
} from './engine/agent-session.js';
// Session checkpoint/resume (1.Y) — reconstruct the in-flight state from a persisted transcript (1.X) so a
// session continues after a restart; the host loads via the @relavium/db SessionStore and hands the result
// to AgentSession.resume. Directly-stored, not event-sourced (ADR-0003); reuses the 1.R idempotency principle.
export {
  reconstructSessionState,
  resumableMessageSequences,
  resumableTurnBoundarySequences,
  completedSessionTurns,
} from './engine/session-resume.js';
export type {
  SessionResumeState,
  CompletedSessionTurn,
  CompletedTurnSpan,
} from './engine/session-resume.js';
// ADR-0128 — the content-free tool-receipt vocabulary a completed-turn span carries. Types only: the prose,
// the retention rule and the derivation are engine internals, reached through `reconstructSessionState`.
export type { ReceiptOutcome, ReceiptRecord, TurnReceipts } from './engine/turn-receipts.js';
export { interruptionPhrase } from './engine/turn-receipts.js';
// 1.W — the session:* namespace on the shared bus: the SessionEventSink→RunEventBus adapter (attaches the
// sessionId; the bus stamps the per-session sequenceNumber) and the SessionHandle (mirrors RunHandle,
// scoped to sessionId, terminal on session:cancelled). See sse-event-schema.md §"The session stream".
export { createSessionHandle, createSessionEventSink } from './engine/session-handle.js';
export type { SessionHandle, SessionStreamHandleEvent } from './engine/session-handle.js';

// Session export-to-workflow (1.Z) — the inverse of parseWorkflow (1.L is parse-only). `serializeWorkflow`
// emits a WorkflowDefinition as deterministic, round-trippable YAML; `serializeAgent` is its `.agent.yaml`
// counterpart (the CLI authoring 2.J `create`/`import`/`export` path); `sessionToWorkflow` maps a persisted
// session + transcript into a linear-chain scaffold (ADR-0026; agent-session-spec.md §"Export to workflow").
export { SessionExportOriginError } from './export/session-origin.js';
export { serializeWorkflow, serializeAgent, sessionToWorkflow } from './export/serializer.js';
export { readSessionExportMarker } from './export/session-marker.js';

// Node-type handlers (1.P) — the six non-agent NodeExecutor arms (condition / transform / fan_out /
// fan_in / input / output) plus the dispatcher that composes them (and the 1.O agent arm) into the one
// executor the engine holds. `createStandardNodeExecutor` is the convenience wirer; the per-type
// factories support custom composition. condition/transform/fan_in(custom) take the 1.AB sandbox.
export {
  createDispatchingNodeExecutor,
  createStandardNodeExecutor,
} from './engine/node-handlers/dispatcher.js';
export type {
  NodeExecutorMap,
  StandardNodeExecutorDeps,
} from './engine/node-handlers/dispatcher.js';
export { createConditionNodeExecutor } from './engine/node-handlers/condition.js';
export type { ConditionNodeExecutorDeps } from './engine/node-handlers/condition.js';
export { createTransformNodeExecutor } from './engine/node-handlers/transform.js';
export type { TransformNodeExecutorDeps } from './engine/node-handlers/transform.js';
export { createFanInNodeExecutor } from './engine/node-handlers/fan-in.js';
export type { FanInNodeExecutorDeps } from './engine/node-handlers/fan-in.js';
export { createFanOutNodeExecutor } from './engine/node-handlers/fan-out.js';
export { createHumanGateNodeExecutor } from './engine/node-handlers/human-gate.js';
export type { HumanGateNodeExecutorDeps } from './engine/node-handlers/human-gate.js';
export { createInputNodeExecutor, createOutputNodeExecutor } from './engine/node-handlers/io.js';

// Built-in ToolRegistry + dispatch (1.T) — the engine-side registry the AgentRunner (1.O) and
// AgentSession (1.V) invoke; side effects go through the injected ToolHost seam (ADR-0037;
// tool-registry.md). Pure: zero platform imports, unit-testable against a stub host.
export { commandMaskPolicy, createToolRegistry, scrubbedCommandDisplay } from './tools/registry.js';
// Where the event preview's secret projection masks a text, as ranges of that text (the command card hides the same spans).
export { redactSecretShapedText, secretShapedRanges } from './tools/bounding.js';
export type { SecretShapedRange } from './tools/bounding.js';
export { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './tools/builtins.js';
export { receiptLabel } from './engine/turn-receipts.js';
// `ask_user` (ADR-0132): the question/answer contract a host's card implements, and its closed bounds.
export { ASK_USER_BOUNDS, ASK_USER_OWN_ANSWER_GLYPH, plainTextRefusal } from './tools/ask-user.js';
export type {
  AskUserAnswer,
  AskUserDelegate,
  AskUserQuestion,
  AskUserQuestionAnswer,
  AskUserRequest,
} from './tools/ask-user.js';
export { DEFAULT_TOOL_RESULT_LIMITS } from './tools/types.js';
export { TEXT_PERSPECTIVE_MAX_INPUT_BYTES } from './tools/text-perspectives.js';
export type { TextPerspectiveTurnOptions } from './tools/text-perspectives.js';
export { markUntrusted, unwrapUntrusted, isUntrusted } from './tools/untrusted.js';
export {
  noRequestContext,
  type HostNotice,
  type RequestContextCapture,
  type RequestContextSource,
  type TailObservation,
} from './engine/request-context.js';
export {
  ToolDispatchError,
  UnknownToolError,
  ToolPolicyError,
  ToolArgsInvalidError,
  ToolUnavailableError,
  ToolExecutionError,
  ToolCancelledError,
  ToolCommandStoppedError,
  ToolChoicePausedError,
  ToolDeniedByUserError,
} from './tools/errors.js';
export type {
  ToolErrorCode,
  ToolPolicyDenyReason,
  ToolApprovalDenyReason,
} from './tools/errors.js';
export type { Untrusted } from './tools/untrusted.js';
export type {
  ToolRegistry,
  CreateToolRegistryOptions,
  ToolDef,
  ToolDelegateName,
  ToolId,
  ToolSource,
  JsonSchema,
  EgressKind,
  ToolPolicyClass,
  PolicyTarget,
  ConfirmActionHook,
  ToolApprovalContext,
  ToolApprovalRequest,
  ToolApprovalDecision,
  ToolDenialClass,
  ToolActionPreview,
  ToolHost,
  FsCapability,
  FsReadRange,
  FileReadRange,
  ToolReadScope,
  FsScanLimit,
  FsScanStats,
  FsFindOpts,
  FsSearchOpts,
  FsFoundFile,
  FsFindResult,
  FsSearchMatch,
  FsSearchResult,
  PreparedCommand,
  PreparedCommandFacts,
  ProcessCapability,
  EgressCapability,
  ToolHostCallOptions,
  OsCapability,
  McpCapability,
  ToolOutputStore,
  FileRead,
  FileWritten,
  DirEntry,
  DirListing,
  ProcessResult,
  GitInspectRequest,
  GitInspectResult,
  GitReadCapability,
  EgressRequest,
  EgressResponse,
  SpilledResult,
  NotifyInput,
  McpCallInput,
  FsReadOpts,
  FsWriteOpts,
  FsListOpts,
  SpawnOpts,
  ToolNodeConfig,
  ToolDispatchContext,
  // ADR-0080: `ToolDispatchContext` REQUIRES an effect-journal port, so a consumer of that type must be
  // able to satisfy it without taking a dependency on `@relavium/shared` — `packages/mcp` is exactly such a
  // consumer. Re-exported here because the requirement originates at this seam.
  MediaReadAccess,
  MediaHandleInfo,
  ToolDispatchOutcome,
  ToolCallPart,
  ToolResultPart,
  ToolCallEventData,
  ToolResultEventData,
  ToolResultLimits,
  FsScopeTier,
  AuthorWorkflowRequest,
  AuthorWorkflowResult,
  RunWorkflowRequest,
  RunWorkflowResult,
  InlineWorkflowNodeStatus,
} from './tools/types.js';

export {
  MoneyDurability,
  // A realized-cost ledger write that did not become durable: a host that makes a side request (the reviewer's) must tell it from an ordinary failure,
  // because it is the one fault that propagates (ADR-0074, ADR-0158 section 7).
  isLedgerDurabilityError,
  type TurnMoneyPort,
  type UsageStopPort,
  type SettledAttemptDraft,
  type PendingUsageDraft,
  type UsageDispositionDraft,
} from './engine/money-durability.js';
export { HostWorkRegistry } from './engine/host-work-registry.js';

export { ToolPreparationError } from './tools/errors.js';
export type { ToolPreparationReason } from './tools/errors.js';
export type {
  ToolDiffSourceSpan,
  ToolDiffLine,
  ToolFileEndings,
  ToolFileDiff,
  ToolPreview,
  FsPrepareWriteRequest,
  FsPreparedStructural,
  FsStructuralRequest,
  FsStructuralResult,
  UndoCoverage,
  FsPreparedWrite,
  ToolPreparedCall,
  ToolApprovalLiveContext,
  ToolLiveEvent,
  ToolLiveObserver,
} from './tools/types.js';

export { decideNoteCapture, type NotesExposure, type NotesCapture } from './notes/capture.js';
export {
  collapseNoteWhitespace,
  normalizeNoteText,
  verifyNoteQuote,
  type NoteEvidence,
  type VerifiedNoteQuote,
} from './notes/quote.js';
export {
  NOTE_RECALL_EMPTY,
  NOTE_RECALL_SHAPE,
  NOTE_RECALL_UNAVAILABLE,
  PROPOSE_NOTE,
  RECALL_NOTE,
  type NoteProposal,
  type NoteProposalStatus,
  type NoteRecall,
  type NotesSessionPort,
  type NotesToolTurn,
} from './notes/tools.js';
export {
  READ_SKILL_FILE,
  SKILL_FILE_TOO_LARGE,
  SKILL_FILE_UNAVAILABLE,
  SKILL_UNAVAILABLE,
  USE_SKILL,
  type SkillSessionPort,
  type SkillToolTurn,
} from './skills/tools.js';
export {
  parseRuleHeader,
  parseSkillHeader,
  type RuleHeader,
  type SkillHeader,
  type SkillHeaderFault,
} from './skills/header.js';
export {
  buildSkillCatalog,
  SKILL_CATALOG_ADVISORY,
  skillCatalogBudget,
  type SkillCatalog,
  type SkillCatalogEntry,
} from './skills/catalog.js';

export type { ModelPlanResolver } from './engine/provider-resolution.js';

// The reviewer's pure modules (ADR-0158 section 11).
export {
  REVIEWER_EXAMPLE_TOKEN,
  REVIEWER_PROMPT_EXAMPLES,
  REVIEWER_SYSTEM_PROMPT,
  type ReviewerPromptExample,
  extractReplyText,
  isEchoOfFrame,
  parseReviewerReply,
  readReviewerResponse,
  type ReviewerInvalid,
  type ReviewerParse,
  type ReviewerResponse,
  buildReviewerFrame,
  cutKeepingEnd,
  selectTypedWindow,
  type ReviewerFrame,
  type ReviewerFrameInput,
  type ReviewerTokenSource,
  type TypedSubmission,
  isFitToJudge,
  type FitInput,
  type FitReason,
  type FitVerdict,
  postVerdictHolds,
  reviewerGate,
  type ClassifiedStop,
  type PostVerdictFacts,
  type ReviewerGateInput,
  type ReviewerGateResult,
  reviewerRequestParams,
  type ReviewerModelFacts,
  type ReviewerRequestParams,
  type ReviewerRequestResult,
} from './reviewer/index.js';

export { AUTHORING_EXAMPLE } from './engine/authoring-guide.js';

export {
  ChildArtifactSchema,
  inspectArtifacts,
  type ArtifactAccess,
  type ArtifactReader,
  type ArtifactIndex,
  type ArtifactView,
  type ArtifactEntry,
  type ArtifactStore,
  type ChildArtifact,
} from './engine/child-artifacts.js';
export { ReviewExchange, type ExchangeOwner } from './engine/review-exchange.js';
export { ReviewRule, checkReviewPremise, type PremiseReading } from './engine/review-premise.js';
export {
  ReviewRequirementSchema,
  ReviewCaptureSchema,
  verifyManifest,
  recoverReview,
  type RecoveryItem,
  type ReviewCapture,
  type ReviewRequirement,
} from './engine/review-recovery.js';
export { inspectRunPlan, reviewConcatSize } from './inspect-plan.js';
export {
  IntegrationReview,
  type IntegrationPlan,
  type IntegrationFinding,
  type IntegrationObservation,
} from './engine/integration-review.js';
