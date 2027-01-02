/**
 * The engine-side `ToolRegistry` + dispatch (1.T). Pure: it owns tool POLICY + DISPATCH and performs
 * every side effect through the injected {@link ToolHost} (ADR-0037). The dispatch lifecycle's order is
 * security-load-bearing — the effective argument set is assembled and validated BEFORE the guardrail
 * checks, so a `tool` node (whose args come entirely from `input_mapping`, no model args) cannot bypass
 * the allowlist by being checked before its args exist. The canonical contract is
 * [tool-registry.md](../../../../docs/reference/shared-core/tool-registry.md).
 */

import {
  type DurableMediaPart,
  type EffectPrepareVerdict,
  type EffectTier,
  byCodeUnit,
  decodeRetainedEffectEnvelope,
  deepStructuralEquals,
  type RetainedEffectEnvelope,
  extractHttpsHost,
  isEffectConflictError,
  SessionAskRecordSchema,
  InlineWorkflowNodeSchema,
  type SessionAskRecord,
  type ToolActionClass,
  argvMatchesCommandLine,
  quoteCommandLine,
} from '@relavium/shared';

import { NOTE_PROPOSAL_RESULTS, PROPOSE_NOTE, noteProposalSummary } from '../notes/tools.js';
import { isPrivateContextTool } from '../skills/tools.js';

import {
  boundForModel,
  fitsModelLimits,
  commandArgumentMasks,
  projectSecretShapedValue,
  redactInlineMedia,
  redactSecretShapedText,
  secretShapedRanges,
  redactSecretShapedValue,
} from './bounding.js';
import {
  ToolEffectNeedsAttentionError,
  ToolNetworkOutcomeUnknownError,
  ToolUnavailableError,
  ToolEffectConflictError,
  ToolArgsInvalidError,
  ToolCancelledError,
  ToolCommandStoppedError,
  ToolDeniedByUserError,
  ToolDispatchError,
  ToolExecutionError,
  ToolPolicyError,
  WorkflowPreparationRefusal,
  ToolPreparationError,
  UnknownToolError,
} from './errors.js';
import { observeRequiredRead } from './required-read.js';
import { discoverySummary } from './discovery-summary.js';
import { takeMediaAttachment } from './media-attachment.js';
import { markUntrusted } from './untrusted.js';
import {
  DEFAULT_TOOL_RESULT_LIMITS,
  type CreateToolRegistryOptions,
  type PolicyTarget,
  type ToolActionPreview,
  type ToolApprovalDecision,
  type ToolApprovalRequest,
  type ToolCallPart,
  type ToolDef,
  type ToolDispatchContext,
  type ToolDispatchOutcome,
  type ToolHost,
  type ToolId,
  type ToolResultPart,
  type ToolRegistry,
  type ToolPreview,
  type PreparedCommand,
  type PreparedCommandFacts,
  type ToolPreparedCall,
  type ToolApprovalLiveContext,
  type ToolLiveEvent,
  type FileWriteOutcome,
} from './types.js';
import { workflowVariant } from './adaptive-workflow.js';
import { journaledTier } from './effect-predicate.js';

/**
 * The "no replay happened" marker. A unique object, never `undefined`: `undefined` is a legitimate retained
 * result, and conflating the two would re-dispatch a genuinely-nothing-returning effect on every resume.
 */
const NOT_REPLAYED: unique symbol = Symbol('not-replayed');
// Truncation replaces the structured value with a preview. Only the
// registry's own closed labels survive that boundary on journal replay.
const WORKFLOW_SAVE_REFUSED = 'Workflow save refused';
const WORKFLOW_SAVED = 'Workflow saved';
// Earlier registries used the public success label for any non-refusal.
const VERIFIED_TRUNCATED_SAVE = 'Workflow saved (validated receipt)';
const WORKFLOW_SAVE_UNKNOWN = 'Workflow save unconfirmed';
const UNKNOWN_SAVE_RESULT = {
  status: 'unconfirmed',
  reason: 'Check the destination before trying to save again.',
};

function workflowSaveSummary(value: unknown, slug: unknown, truncatedSummary?: string): string {
  if (truncatedSummary !== undefined) {
    if (truncatedSummary === VERIFIED_TRUNCATED_SAVE) return WORKFLOW_SAVED;
    return truncatedSummary === WORKFLOW_SAVE_REFUSED
      ? WORKFLOW_SAVE_REFUSED
      : WORKFLOW_SAVE_UNKNOWN;
  }
  if (!isRecord(value)) return WORKFLOW_SAVE_UNKNOWN;
  if (value['status'] === 'refused' && typeof value['reason'] === 'string')
    return WORKFLOW_SAVE_REFUSED;
  return value['status'] === 'saved' &&
    value['slug'] === slug &&
    ['slug', 'path', 'display', 'note'].every((key) => {
      const field = value[key];
      return typeof field === 'string' && field.trim().length > 0;
    })
    ? WORKFLOW_SAVED
    : WORKFLOW_SAVE_UNKNOWN;
}

interface ReplayEnvelope {
  readonly value: unknown;
  readonly truncated: boolean;
  readonly summary: string;
  readonly mapped: unknown;
  readonly outputMapping: Readonly<Record<string, string>> | null;
}
function toStoredEnvelope(envelope: ReplayEnvelope): RetainedEffectEnvelope {
  return {
    v: 2,
    truncated: envelope.truncated,
    summary: envelope.summary,
    outputMapping: envelope.outputMapping,
    ...(envelope.value === undefined
      ? { hasValue: false }
      : { hasValue: true, value: envelope.value }),
    ...(envelope.outputMapping === null || envelope.mapped === undefined
      ? { hasMappedValue: false }
      : { hasMappedValue: true, mapped: envelope.mapped }),
  };
}
function asReplayEnvelope(
  stored: unknown,
  mapping: Readonly<Record<string, string>> | null,
  toolId: string,
): ReplayEnvelope {
  const decoded = decodeRetainedEffectEnvelope(stored);
  if (decoded === undefined || !deepStructuralEquals(decoded.outputMapping, mapping))
    throw new ToolEffectConflictError(
      toolId,
      new Error('Retained effect evidence or mapping is unusable.'),
    );
  return {
    value: decoded.hasValue ? decoded.value : undefined,
    mapped: decoded.hasMappedValue ? decoded.mapped : undefined,
    truncated: decoded.truncated,
    summary: decoded.summary,
    outputMapping: decoded.outputMapping,
  };
}
/** Run a tool's own display-summary function; a throw yields a fixed phrase, never the exception's text. */
function contentFreeSummary(summarize: (result: unknown) => string, result: unknown): string {
  try {
    const summary = summarize(result);
    // A hook returns a short closed phrase. Anything else — long, multi-line, non-ASCII — is not one, and is not shown.
    return /^[\x20-\x7e]{1,64}$/u.test(summary) ? summary : 'completed';
  } catch {
    return 'completed';
  }
}
/**
 * Run a first-party tool's question-record hook (ADR-0133). The hook is pure and total, but it runs inside the dispatch of a
 * call that has already happened, so a throw must cost the record and nothing else: the result the model receives is unchanged.
 * The record is re-validated here against the shared schema, the same one the stored row is parsed with.
 */
function questionRecord(
  def: ToolDef,
  args: unknown,
  result: unknown,
): SessionAskRecord | undefined {
  if (def.askRecord === undefined || def.source !== 'builtin') return undefined;
  try {
    const parsed = SessionAskRecordSchema.safeParse(def.askRecord(args, result));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
let nextLiveCall = 0;
function observe(ctx: Pick<ToolDispatchContext, 'onToolLiveEvent'>, event: ToolLiveEvent): void {
  // This display-only observer cannot influence admission, receipts or effect truth.
  try {
    ctx.onToolLiveEvent?.(Object.freeze(event));
  } catch {
    /* Ephemeral display failure. */
  }
}

/** The turn vetoed this identical call before re-entering the registry. No preview or approval. */
export function observeRepeatedWriteDenial(
  ctx: Pick<ToolDispatchContext, 'onToolLiveEvent'>,
  callId: string,
  toolId: string,
): void {
  observe(ctx, { phase: 'started', callId, toolId });
  observe(ctx, { phase: 'completed', callId, toolId, outcome: 'denied', writeOutcome: 'declined' });
}

function failedLiveOutcome(
  error: unknown,
  networkNotSent: boolean,
): 'unknown' | 'denied' | 'failure' {
  if (error instanceof ToolCancelledError || error instanceof ToolNetworkOutcomeUnknownError)
    return networkNotSent ? 'failure' : 'unknown';
  if (error instanceof ToolDispatchError && error.runErrorCode === 'tool_denied') return 'denied';
  return 'failure';
}

/**
 * What a person may be shown of a refusal that RETURNS to the model: its fixed text, so a denied row is not a bare mark with
 * no reason. Only a recoverable denial qualifies — the engine already hands that exact text to the model, and by
 * [ADR-0117](../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md) it is one fixed string per class, naming
 * no policy and no target. A user rejection is excluded: its explanation is the person's own typed words, not a refusal text.
 */
function returnedRefusalSummary(error: unknown): string | undefined {
  if (error instanceof ToolDeniedByUserError) return undefined;
  if (
    error instanceof ToolDispatchError &&
    error.recoverable &&
    error.runErrorCode === 'tool_denied'
  )
    return error.message;
  return undefined;
}

/** Build the engine-side tool registry. Performs no I/O and reads no ambient state (engine purity). */
export function createToolRegistry(options: CreateToolRegistryOptions): ToolRegistry {
  const tools = new Map<ToolId, ToolDef>();
  for (const def of options.tools) {
    if (tools.has(def.id)) {
      throw new Error(`duplicate tool id \`${def.id}\` registered`);
    }
    tools.set(def.id, def);
  }
  const host = options.host;

  return {
    promoteReadScope: (scope) => host.fs?.promoteReadScope?.(scope),
    releaseReadScope: (scope) => host.fs?.releaseReadScope?.(scope),
    has: (id) => tools.has(id),
    list: () => [...tools.keys()].sort(byCodeUnit),
    dispatch: async (toolCall, ctx) => {
      // Never promote a provider/model supplied id to the engine's live correlation domain.
      const callId = ctx.effectAttempt?.toolCallId ?? `registry-call:${String(++nextLiveCall)}`;
      // Local to this call. Approval and journal preparation precede entry into the tool itself.
      const progress: DispatchProgress = { callId, dispatchStarted: false };
      observe(ctx, { phase: 'started', callId, toolId: toolCall.name });
      try {
        const result = await dispatch(tools, host, toolCall, ctx, progress);
        observe(ctx, {
          phase: 'completed',
          ...(progress.commandExecution ? { commandExecution: progress.commandExecution } : {}),
          callId,
          toolId: toolCall.name,
          outcome: result.events.result.success ? 'success' : 'failure',
          ...reportWrite(
            ctx,
            progress.fileWrite && progress.dispatchStarted && result.events.result.success
              ? 'written'
              : undefined,
          ),
          summary: progress.liveSummary ?? result.events.result.outputSummary,
          ...(result.workflowStatus ? { workflowStatus: result.workflowStatus } : {}),
          ...(result.workflowCause ? { workflowCause: result.workflowCause } : {}),
        });
        return result;
      } catch (error) {
        if (error instanceof ToolDispatchError && error.refusedBeforeLaunch === true)
          progress.commandExecution = {
            route: 'blocked',
            ...(error.privateInstallFailed ? { privateInstallFailed: true } : {}),
          };
        const network =
          ctx.reviewNetwork !== undefined && tools.get(toolCall.name)?.policy.egress !== undefined;
        const receipt = network ? ctx.networkReceipt?.() : undefined;
        // A cancelled review cannot have sent this request before the tool was entered.
        // After entry only a positive host observation can establish non-dispatch.
        const networkNotSent =
          (network && neverLeftTheProcess(error)) ||
          (receipt?.sent === false && !(error instanceof ToolNetworkOutcomeUnknownError)) ||
          (network &&
            error instanceof ToolCancelledError &&
            !progress.dispatchStarted &&
            receipt?.sent === undefined);
        const currentStop =
          error instanceof ToolDeniedByUserError &&
          (error.networkStop === 'search_limit' ||
            error.networkStop === 'page_limit' ||
            error.networkStop === 'search_stopped')
            ? ctx.networkRecipientsCurrent?.() !== false
            : undefined;
        const resolveSummary = () => {
          if (network) {
            if (currentStop === false) return 'Network access changed. Request not sent.';
            if (error instanceof ToolNetworkOutcomeUnknownError && receipt?.sent !== true)
              return 'Network outcome unknown.';
            return receipt?.summary ?? (networkNotSent ? 'Request not sent.' : undefined);
          }
          return returnedRefusalSummary(error);
        };
        const summary = resolveSummary();
        const requestStop = () => {
          if (
            networkNotSent &&
            error instanceof ToolDeniedByUserError &&
            error.recoverable &&
            currentStop === true
          ) {
            if (error.networkStop === 'search_stopped') return { searchSkipped: true as const };
            return {
              networkLimit:
                error.networkStop === 'page_limit' ? ('page' as const) : ('search' as const),
            };
          }
          return {};
        };
        observe(ctx, {
          phase: 'completed',
          ...(progress.commandExecution ? { commandExecution: progress.commandExecution } : {}),
          callId,
          toolId: toolCall.name,
          outcome: failedLiveOutcome(error, networkNotSent),
          ...reportWrite(
            ctx,
            progress.fileWrite &&
              (progress.dispatchStarted ||
                error instanceof ToolEffectConflictError ||
                error instanceof ToolEffectNeedsAttentionError)
              ? 'uncertain'
              : progress.writeRefusal,
          ),
          ...(networkNotSent ? { networkNotSent: true as const } : {}),
          ...requestStop(),
          ...(summary === undefined ? {} : { summary }),
        });
        throw error;
      }
    },
  };
}

/**
 * Settle a journal row without letting the settle's own failure replace the error that caused it.
 *
 * A settle that cannot be written leaves the row `prepared`, which a resumed run reads as unresolved and
 * refuses — the same conservative answer, reached by a different route. Swallowing here is therefore not a
 * silent catch: the fail-closed outcome is preserved by the row's state, and rethrowing would discard the
 * dispatch error that actually explains what happened.
 */
/**
 * Whether a dispatch throw proves the call never reached a target.
 *
 * A trusted egress or process host can attest a pre-send or pre-launch refusal. For capability gaps, `requireFs`/`requireProcess`/`requireEgress` throw synchronously inside
 * the dispatch arm before the host is touched, so the effect demonstrably did not happen. Everything else —
 * a network error, a timeout, an abort — is genuinely ambiguous and must be recorded as such.
 */
function neverLeftTheProcess(cause: unknown): boolean {
  return (
    cause instanceof ToolUnavailableError ||
    (cause instanceof ToolDispatchError &&
      cause.code === 'tool_denied' &&
      (cause.refusedBeforeSend === true || cause.refusedBeforeLaunch === true))
  );
}

/**
 * §7 step 8's SETTLE — after bounding, and deliberately so.
 *
 * ADR-0080 §7 said "immediately"; what ships settles once the BOUNDED value exists, for two reasons the spec
 * is being corrected to state. First, the gate's job is to RE-DELIVER the model-facing result, so the bounded
 * value is the one worth keeping — persisting the raw result would put unbounded `run_command` stdout into
 * `history.db` with no cap and no sweep. Second, the wider window costs nothing but interruptions: a crash
 * before this leaves the row `prepared`, which resume reads as unresolved and REFUSES. `prepared` is safe.
 *
 * **All four projections the outcome is built from, not just the bounded value.** A review proved why:
 * storing only `bounded.value` and re-deriving the rest on replay ran `output_mapping` over the TRUNCATION
 * PREVIEW. Same tool, same args, `output_mapping: { code: 'status' }` — the first dispatch put `200` into
 * workflow state and the replayed one put `undefined`, silently, and only when the result had exceeded the
 * bounding ceiling. §4 promises to RE-DELIVER what the original produced, so that is what is kept.
 */
async function settleCommitted(
  ctx: ToolDispatchContext,
  toolId: ToolId,
  bounded: { readonly value: unknown; readonly truncated: boolean; readonly summary: string },
  outputMapped: unknown,
  outputMapping: Readonly<Record<string, string>> | null,
): Promise<void> {
  try {
    // Encoded for storage on the way out (`toStoredEnvelope`), because the in-memory shape is not JSON-safe:
    // a `value` of `undefined` is a legitimate result here and a deleted property there.
    await ctx.effects.settle(
      ctx.effectSlot,
      toolId,
      'committed',
      toStoredEnvelope({
        value: bounded.value,
        truncated: bounded.truncated,
        summary: bounded.summary,
        mapped: outputMapped,
        outputMapping,
      } satisfies ReplayEnvelope),
    );
  } catch (cause) {
    // **The one window where the effect PROVABLY happened and the record does not say so.** Spec §7 step 4:
    // the row stays `prepared`, the run stops, and it is never retried. Letting this fall into the generic
    // ladder made it `tool_failed` — indistinguishable from an ordinary tool bug, and on the chat surface it
    // routed to the "fix the target and resend" hint, the one instruction that could make a human repeat a
    // real external effect.
    throw new ToolEffectNeedsAttentionError(toolId, cause);
  }
}

/** The built-in `run_command`: the one tool whose stopped command the registry lets reach the model (ADR-0174 §3.6). */
function isModelCommand(def: ToolDef): boolean {
  return def.source === 'builtin' && def.id === 'run_command';
}

/**
 * A stopped command's captured output, bounded as a result is: the same ceiling and the same spill, so a server's
 * flood of lines reaches the model as a preview and a reference, never whole.
 */
async function boundedStoppedCommand(
  cause: ToolCommandStoppedError,
  toolId: ToolId,
  host: ToolHost,
  ctx: ToolDispatchContext,
): Promise<ToolCommandStoppedError> {
  if (cause.output === '' || (cause.needsManagedAttention && ctx.signal?.aborted === true))
    return cause.withOutput(toolId, '');
  const bounded = await boundForModel(
    cause.output,
    ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS,
    host,
    ctx.signal,
  ).catch((error: unknown) => {
    if (cause.needsManagedAttention && ctx.signal?.aborted === true) return undefined;
    throw error;
  });
  return cause.withOutput(toolId, typeof bounded?.value === 'string' ? bounded.value : '');
}

/**
 * What a FAILED dispatch means for the journal row — the whole of §7 step 4, in one place.
 *
 * Three outcomes, and the distinctions are the point:
 *
 * - **Not journaled at all** (`tier === undefined`), or a REPLAY: nothing to record. The replay guard is not
 *   redundant even though only the dispatch is wrapped — a replay takes the other arm of the ternary and
 *   cannot throw here today, and this is what keeps that true if the arm ever grows. A replay's row is
 *   already terminal, and settling out of `committed` would lose the result the replay re-delivered.
 * - **A proven NON-dispatch**: a missing host capability throws synchronously inside the dispatch arm before
 *   the host is ever touched, so the effect demonstrably did not happen. `ambiguous` would claim we do not
 *   know what the target did, about a call that never reached one — but doing nothing left the row
 *   `prepared`, which the machine reads as UNRESOLVED: it blocked resume, was disclosed as an effect that
 *   may have landed, and was never swept. The claim is released instead, restoring the state that preceded
 *   the prepare a moment earlier.
 * - **Everything else** — a network error, a timeout, an abort — is genuinely ambiguous and recorded as such.
 *
 * Both writes are quiet: the dispatch error is the one that explains what happened, and a failed write
 * leaves the row `prepared`, which is the same conservative answer reached the long way.
 */
async function journalDispatchFailure(
  ctx: ToolDispatchContext,
  toolId: ToolId,
  tier: EffectTier | undefined,
  isFirstDispatch: boolean,
  cause: unknown,
): Promise<void> {
  if (tier === undefined || !isFirstDispatch) return;
  if (neverLeftTheProcess(cause)) {
    await discardQuietly(ctx, toolId);
    return;
  }

  await settleQuietly(ctx, toolId, 'ambiguous');
}

/**
 * Release a `prepared` claim for an effect that provably never left, swallowing a failure.
 *
 * Swallowing is not a silent catch here for the same reason it is not in {@link settleQuietly}: a release
 * that cannot be written leaves the row `prepared`, which a resumed run reads as unresolved and refuses —
 * the conservative outcome, reached by the longer route. Rethrowing would discard the dispatch error that
 * actually explains what happened.
 */
async function discardQuietly(ctx: ToolDispatchContext, toolId: ToolId): Promise<boolean> {
  try {
    await ctx.effects.discard(ctx.effectSlot, toolId);
    return true;
  } catch {
    // Left `prepared`; resume treats it as unresolved, which is the safe reading.
    return false;
  }
}

async function settleQuietly(
  ctx: ToolDispatchContext,
  toolId: ToolId,
  state: 'committed' | 'ambiguous',
): Promise<void> {
  try {
    await ctx.effects.settle(ctx.effectSlot, toolId, state);
  } catch {
    // Left `prepared`; resume treats it as unresolved, which is the honest reading.
  }
}

/**
 * §7 step 2's PREPARE — durable, and BEFORE the effect leaves the process.
 *
 * Everything above this in `dispatch` is a refusal that journals nothing; everything below it may have
 * reached a target. A `prepare` that cannot be written REFUSES the dispatch, which is the fail-closed
 * direction: no journal row means no way to tell a resumed run whether the effect happened.
 */
function journalProjection(
  def: ToolDef,
  effective: Readonly<Record<string, unknown>>,
  ctx: ToolDispatchContext,
): unknown {
  const journal = projectInput(def, effective, ctx.secretArgKeys, 'journal');
  if (journal.unsettled.length > 0) {
    const fields = [...new Set(journal.unsettled.map(redactSecretShapedText))];
    throw new ToolArgsInvalidError(
      def.id,
      fields,
      `tool \`${def.id}\`: credential-shaped text in ${fields.join(', ')} has no stable, distinct redacted form, so this effect cannot be given a journal identity`,
    );
  }
  return journal.input;
}
async function prepareEffect(
  def: ToolDef,
  tier: EffectTier,
  projection: unknown,
  ctx: ToolDispatchContext,
): Promise<EffectPrepareVerdict> {
  try {
    const args = [ctx.effectSlot, def.id, tier, projection] as const;
    return await (ctx.effectAttempt === undefined
      ? ctx.effects.prepare(...args)
      : ctx.effects.prepare(...args, undefined, ctx.effectAttempt));
  } catch (cause) {
    if (isEffectConflictError(cause)) throw new ToolEffectConflictError(def.id, cause);
    throw cause;
  }
}
function snapshotMapping(
  def: ToolDef,
  ctx: ToolDispatchContext,
): Readonly<Record<string, string>> | null {
  const mapping = ctx.config.outputMapping;
  if (mapping === undefined) return null;
  if (!isPlainRecord(mapping) || Object.values(mapping).some((value) => typeof value !== 'string'))
    throw new ToolArgsInvalidError(
      def.id,
      ['output_mapping'],
      'Invalid output mapping declaration.',
    );
  return Object.freeze({ ...mapping });
}

/**
 * Step 1 — the tool this call names, if the node is allowed to use it.
 *
 * Three refusals, none of which has reached a target: a provider-executed call the engine never dispatches
 * at all (content.ts; ADR-0030/0029 — surfacing one here is a caller bug), an id no registry entry matches,
 * and an id the node was not granted. REGISTERED IS NOT AUTHORIZED, which is the whole reason the grant
 * check sits beside the lookup rather than anywhere later.
 */
function resolveGrantedTool(
  tools: ReadonlyMap<ToolId, ToolDef>,
  toolCall: ToolCallPart,
  ctx: ToolDispatchContext,
): ToolDef {
  if (toolCall.providerExecuted === true) {
    throw new ToolPolicyError(
      toolCall.name,
      'provider_executed',
      `tool \`${toolCall.name}\` is provider-executed and is not dispatched by the engine`,
    );
  }
  const def = tools.get(toolCall.name);
  if (def === undefined) throw new UnknownToolError(toolCall.name, [...tools.keys()]);
  if (!ctx.grantedToolIds.has(def.id)) {
    throw new ToolPolicyError(
      def.id,
      'not_granted',
      `tool \`${def.id}\` is not granted to node \`${ctx.nodeId}\``,
    );
  }
  return def;
}

/**
 * Steps 2-4 — the argument set this call will actually run with, admitted or refused.
 *
 * **The order is security-load-bearing and is the reason these three live together.** The effective set is
 * assembled (model args + `input_mapping` + config-only, config wins) and VALIDATED before the guardrail
 * check, so a `tool` node — whose args come entirely from `input_mapping`, with no model args at all —
 * cannot bypass the allowlist by being checked before its args exist. Secret-taint runs first within the
 * validation (ADR-0029(c)), and the policy target is resolved once here and reused by the approval step.
 *
 * Nothing here has reached a target: every exit is still a refusal that journals nothing.
 */
function admitArgs(
  def: ToolDef,
  toolCall: ToolCallPart,
  ctx: ToolDispatchContext,
): { effective: Readonly<Record<string, unknown>>; args: unknown; target: PolicyTarget } {
  const effective = assembleArgs(def, toolCall.args, ctx);
  assertNoTaintedArgs(def.id, effective, ctx.secretArgKeys);
  let args: unknown;
  try {
    args = def.parseArgs(effective);
  } catch (cause) {
    throw toArgsInvalid(def.id, cause);
  }
  // Keep only the fields understood by policy. Read each once and own the sole
  // nested array before approval, replay inspection or effect preparation can yield.
  const { command, argv, url, path } = def.policyTarget?.(args) ?? {};
  const target: PolicyTarget = Object.freeze({
    ...(command === undefined ? {} : { command }),
    ...(argv === undefined ? {} : { argv: Object.freeze([...argv]) }),
    ...(url === undefined ? {} : { url }),
    ...(path === undefined ? {} : { path }),
  });
  enforcePolicy(def, target, ctx);
  return { effective, args, target };
}

async function releasePreparation(
  prepared: ToolPreparedCall,
  primaryFailure: boolean,
  toolId: string,
): Promise<void> {
  try {
    await prepared.release();
  } catch (cause) {
    // Cleanup preserves user denial/cancellation; a standalone cleanup fault is conservatively fatal.
    if (!primaryFailure) {
      // A host-classified failure (e.g. the native write's `effect_needs_attention`, raised because the write was
      // dispatched and its cleanup could not be confirmed) already says exactly what happened and what the
      // operator must do; wrapping it would replace that with a generic `tool_failed`. The journal row is already
      // committed by this point, so only the classification is at stake.
      if (cause instanceof ToolDispatchError) throw cause;
      throw new ToolExecutionError(toolId, 'Prepared operation release failed.', cause, {
        recoverable: false,
        retryable: false,
      });
    }
  }
}

// A session dispatch allocates this object once per attempted call, even when the
// provider reuses an id. Never infer a write from an error identity or a live row.
const writeOutcomes = new WeakMap<
  NonNullable<ToolDispatchContext['effectAttempt']>,
  FileWriteOutcome
>();
export function takeWriteOutcome(
  attempt: NonNullable<ToolDispatchContext['effectAttempt']>,
): FileWriteOutcome | undefined {
  const outcome = writeOutcomes.get(attempt);
  writeOutcomes.delete(attempt);
  return outcome;
}

function reportWrite(ctx: ToolDispatchContext, writeOutcome: FileWriteOutcome | undefined) {
  if (!writeOutcome || !ctx.effectAttempt) return {};
  writeOutcomes.set(ctx.effectAttempt, writeOutcome);
  return { writeOutcome };
}

interface DispatchProgress {
  commandExecution?:
    | PreparedCommand['execution']
    | {
        readonly route: 'blocked';
        readonly inspection?: true;
        readonly privateInstallFailed?: true;
      };
  fileWrite?: true;
  writeRefusal?: Exclude<FileWriteOutcome, 'written' | 'uncertain'>;
  readonly callId: string;
  dispatchStarted: boolean;
  liveSummary?: string | undefined;
}

async function dispatch(
  tools: ReadonlyMap<ToolId, ToolDef>,
  supplied: ToolHost,
  toolCall: ToolCallPart,
  ctx: ToolDispatchContext,
  progress: DispatchProgress,
): Promise<ToolDispatchOutcome> {
  const { callId } = progress;
  throwIfAborted(ctx, undefined);
  const def = workflowVariant(resolveGrantedTool(tools, toolCall, ctx), ctx.adaptive);
  let host = supplied;
  let offlineExit: number | undefined;
  if (
    def.source === 'builtin' &&
    (def.id === 'run_command' || def.id === 'git_commit') &&
    (ctx.toolPolicy.requireIsolation || ctx.toolPolicy.isolatedSteps?.includes(ctx.nodeId))
  ) {
    const process = supplied.process;
    if (!process?.spawnIsolated || ctx.approval)
      throw new ToolUnavailableError(def.id, 'isolated process');
    // Bind to this dispatch only. Other nodes may be running concurrently on the same registry.
    host = { ...supplied, process: { spawn: process.spawnIsolated.bind(process) } };
  }
  // A live host observation belongs to this dispatch only. Replayed results, mappings
  // and the program's own output cannot supply it. Leave ordinary hosts unchanged.
  if (!ctx.approval && isModelCommand(def) && supplied.process?.spawnIsolated && host.process) {
    const arm = host.process;
    host = {
      ...host,
      process: {
        spawn: async (command, args, env, opts, signal) => {
          let observed: number | undefined;
          const result = await arm.spawn(
            command,
            args,
            env,
            {
              ...opts,
              onOfflineExit: (code) => {
                observed = code;
              },
            },
            signal,
          );
          if (
            observed !== undefined &&
            observed === result.exitCode &&
            Number.isInteger(observed) &&
            observed >= 0 &&
            observed <= 255
          )
            offlineExit = observed;
          return result;
        },
      },
    };
  }
  const adaptive =
    ctx.adaptive !== undefined && def.source === 'builtin' && def.id === 'run_workflow';
  const network = def.policy.egress === undefined ? undefined : ctx.reviewNetwork;
  const localSessionMcp =
    ctx.sessionMcp &&
    network === undefined &&
    (def.source === 'mcp' || (def.source === 'builtin' && def.id === 'mcp_call'));
  const workflowWrite = def.source === 'builtin' && def.id === 'author_workflow';
  if (
    def.source === 'builtin' &&
    def.policy.fsWrite &&
    def.prepare &&
    (def.id === 'write_file' || def.id === 'edit_file' || workflowWrite)
  )
    progress.fileWrite = true;
  // Chat worker references and returns belong to the current turn. Even a clipped
  // response must stay out of the output store and general event stream.
  const delegation =
    def.source === 'builtin' &&
    (def.id === 'delegation_status' ||
      def.id === 'delegation_control' ||
      def.id === 'delegate_task' ||
      (def.id === 'invoke_agent' && ctx.delegationStatus !== undefined));
  const privatePayload =
    adaptive ||
    delegation ||
    workflowWrite ||
    network !== undefined ||
    (def.source === 'builtin' && isPrivateContextTool(def.id));
  if (def.source === 'builtin' && def.id === PROPOSE_NOTE && ctx.noteProposal?.admit() === false) {
    const result = NOTE_PROPOSAL_RESULTS.limit;
    return {
      output: result,
      toolResult: markUntrusted({ type: 'tool_result', toolCallId: toolCall.id, result }),
      mediaAttachments: markUntrusted([]),
      truncated: false,
      events: {
        call: { toolId: def.id, toolInput: {} },
        result: { toolId: def.id, success: true, outputSummary: noteProposalSummary(result) },
      },
    };
  }
  const { effective, args, target } = admitArgs(def, toolCall, ctx);
  let localClaim:
    | Parameters<NonNullable<ToolDispatchContext['beforeLocalDispatch']>>[2]
    | undefined;
  let commandOutcome: number | 'denied' | undefined;
  const admitDispatch = () => {
    ctx.beforeDispatch?.(def.id, target);
    if (!ctx.beforeLocalDispatch) return;
    if (
      !localClaim ||
      localClaim.identity.slot !== ctx.effectSlot ||
      localClaim.identity.toolId !== def.id
    )
      throw new ToolUnavailableError(def.id, 'prepared session operation');
    if (def.source === 'builtin' && isRecord(args)) {
      if (
        def.id === 'write_file' &&
        typeof args['content'] === 'string' &&
        !args['append'] &&
        !args['createDirs']
      )
        return ctx.beforeLocalDispatch(def.id, target, localClaim, args['content']);
      if (
        def.id === 'run_command' &&
        args['env'] === undefined &&
        args['cwd'] === undefined &&
        args['timeoutMs'] === undefined
      )
        return ctx.beforeLocalDispatch(def.id, target, localClaim);
    }
    throw new ToolUnavailableError(def.id, 'reviewed local operation');
  };
  const tier = journaledTier(def, args);
  const outputMapping = snapshotMapping(def, ctx);
  // Stable projection is admitted once, before any lookup or preparation, and reused at atomic prepare.
  // A reviewed MCP tool can expose a narrower phrase to the model. Its
  // effect identity must cover the full validated object handed to the SDK.
  const identity = network && def.source === 'mcp' && isRecord(args) ? args : effective;
  const projection = tier === undefined ? undefined : journalProjection(def, identity, ctx);
  const prepare = def.source === 'builtin' && def.policy.fsWrite === true ? def.prepare : undefined;
  let effectDispatched = false;
  let replayHit = false;
  let replayed: ReplayEnvelope | typeof NOT_REPLAYED = NOT_REPLAYED;
  let prepared: ToolPreparedCall | undefined;
  let preparedCommand: PreparedCommand | undefined;
  let commandDisposition: Extract<
    ToolApprovalDecision,
    { outcome: 'approve' }
  >['commandDisposition'];
  let preview: ToolPreview | undefined;
  let onDispatchSucceeded: (() => void) | undefined;
  let onMutation: (() => void) | undefined;
  let primaryFailure = false;
  let outputMapped: unknown;
  let bounded: Awaited<ReturnType<typeof boundForModel>>;
  let failedResponse = false;
  let saveSummary: string | undefined;
  let workflowStatus: ToolDispatchOutcome['workflowStatus'];
  let workflowCause: ToolDispatchOutcome['workflowCause'];
  let mediaAttachments: readonly DurableMediaPart[] = [];
  let ask: SessionAskRecord | undefined;
  const publish = (value: ToolPreview): ToolApprovalLiveContext => {
    preview = Object.freeze({
      ...value,
      fields: Object.freeze(value.fields.map((field) => Object.freeze({ ...field }))),
    });
    observe(ctx, { phase: 'preview', callId, toolId: def.id, preview });
    return Object.freeze({ callId, preview });
  };
  const savedResult = async (result: unknown): Promise<void> => {
    // Flip before decoder, mapping, preview or approval; no post-hit fault may enable retry.
    replayHit = true;
    replayed = asReplayEnvelope(result, outputMapping, def.id);
    onDispatchSucceeded = undefined;
    onMutation = undefined;
    if (prepared !== undefined) {
      const unused = prepared;
      prepared = undefined;
      await unused.release();
    }
    const live = publish(Object.freeze({ kind: 'saved-result', fields: Object.freeze([]) }));
    // Delivery approval never commits mutation authority, even if a hook offers a callback.
    await confirmDispatch(def, target, ctx, live);
  };
  try {
    try {
      throwIfAborted(ctx, def.id);
      if (prepare !== undefined && tier !== undefined) {
        let inspection;
        try {
          inspection = await ctx.effects.inspectReplay(ctx.effectSlot, def.id, projection);
        } catch (cause) {
          if (isEffectConflictError(cause)) throw new ToolEffectConflictError(def.id, cause);
          if (isAbort(cause, ctx)) throw cause;
          throw new ToolExecutionError(def.id, 'Retained effect inspection failed.', cause, {
            recoverable: false,
            retryable: false,
          });
        }
        throwIfAborted(ctx, def.id);
        if (inspection.outcome === 'replay') await savedResult(inspection.result);
      }
      if (!replayHit) {
        if (prepare !== undefined) {
          // This is the only cut that can certify a content-free edit correction as pre-effect.
          try {
            prepared = await prepare(args, host, ctx);
          } catch (cause) {
            // Only this pre-effect branch can attribute a verified missing parent.
            if (progress.fileWrite) {
              if (
                def.id === 'write_file' &&
                cause instanceof ToolPreparationError &&
                cause.reason === 'missing_parent'
              )
                progress.writeRefusal = 'missing_parent';
              else if (
                cause instanceof ToolDispatchError &&
                cause.recoverable &&
                Object.getOwnPropertyDescriptor(cause, 'protectedWrite')?.value === true
              )
                progress.writeRefusal = 'protected';
            }
            if (workflowWrite && cause instanceof WorkflowPreparationRefusal) {
              // A draft that cannot be reviewed has no effect to journal. Preserve
              // its typed refusal and never put the diagnostic on a durable event.
              const result = { status: 'refused', reason: cause.message };
              const boundedRefusal = await boundForModel(
                result,
                ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS,
                {},
                ctx.signal,
              );
              throwIfAborted(ctx, def.id);
              return {
                output: applyOutputMapping(result, outputMapping ?? undefined),
                toolResult: markUntrusted({
                  type: 'tool_result',
                  toolCallId: toolCall.id,
                  result: boundedRefusal.value,
                  isError: true,
                }),
                mediaAttachments: markUntrusted([]),
                truncated: boundedRefusal.truncated,
                events: {
                  call: { toolId: def.id, toolInput: {} },
                  result: { toolId: def.id, success: false, outputSummary: WORKFLOW_SAVE_REFUSED },
                },
              };
            }
            if (cause instanceof ToolPreparationError)
              throw new ToolExecutionError(def.id, cause.message, undefined, {
                recoverable: true,
                retryable: false,
              });
            throw cause;
          }
          throwIfAborted(ctx, def.id);
          // Only the pending decision receives the generated workflow. Ordinary live
          // observers retain the built-in slug preview, never the pending YAML.
          if (workflowWrite) {
            if (!def.preview) throw new ToolUnavailableError(def.id, 'workflow preview');
            publish(def.preview(args));
          } else publish(prepared.preview);
        } else if (def.preview !== undefined && def.source === 'builtin')
          publish(def.preview(args));
        if (
          ctx.approval !== undefined &&
          def.source === 'builtin' &&
          def.prepareCommand !== undefined
        ) {
          preparedCommand = await def.prepareCommand(args, host, ctx);
          throwIfAborted(ctx, def.id);
        }
        if (network && def.source === 'mcp') publish({ kind: 'operation', fields: [] });
        const privateReview = workflowWrite ? prepared?.preview : network?.(args, target);
        if (
          network !== undefined &&
          (!privateReview || preview === undefined || ctx.approval?.confirm === undefined)
        )
          throw new ToolDeniedByUserError(
            def.id,
            'no_approval_hook',
            'Network review is unavailable.',
          );
        const decision = await confirmDispatch(
          def,
          target,
          ctx,
          preview === undefined
            ? undefined
            : Object.freeze({
                callId,
                preview,
                ...(privateReview === undefined ? {} : { privateReview }),
              }),
          preparedCommand?.facts,
          prepared,
          progress,
        );
        commandDisposition = decision?.commandDisposition;
        if (commandDisposition !== undefined && preparedCommand === undefined)
          throw new ToolExecutionError(
            def.id,
            'The approved command could not be prepared.',
            undefined,
            {
              recoverable: true,
              retryable: false,
            },
          );
        if (
          commandDisposition?.kind === 'require' &&
          (commandDisposition.offerRelease !== undefined ||
            commandDisposition.offerToolchainRelease !== undefined)
        )
          commandDisposition = {
            ...commandDisposition,
            beforeRelease: () => {
              throwIfAborted(ctx, def.id);
              admitDispatch();
            },
          };
        if (
          commandDisposition?.kind === 'require' &&
          tier !== undefined &&
          isModelCommand(def) &&
          ctx.effects.recordManagedCommandProgress !== undefined
        ) {
          const record = ctx.effects.recordManagedCommandProgress.bind(ctx.effects);
          commandDisposition = {
            ...commandDisposition,
            recordManagedProgress: (progress) => record(ctx.effectSlot, progress),
          };
        }
        onDispatchSucceeded = decision?.onDispatchSucceeded;
        onMutation = decision?.onMutation;
        if (tier !== undefined) {
          const verdict = await prepareEffect(def, tier, projection, ctx);
          effectDispatched = true;
          if (verdict.outcome === 'replay') await savedResult(verdict.result);
          else if (ctx.beforeLocalDispatch && verdict.sessionClaim) {
            localClaim = Object.freeze({
              id: verdict.sessionClaim.id,
              identity: verdict.sessionClaim.identity,
              commandOutcome: () => commandOutcome,
            });
          }
        }
      }
      if (replayed === NOT_REPLAYED) {
        try {
          // An asynchronous prepare may return a fresh claim after cancellation.
          // Release it through the same non-dispatch path as a withdrawn grant.
          throwIfAborted(ctx, def.id);
          admitDispatch();
          if (def.source === 'mcp' || def.policy.os === true || def.policy.egress !== undefined)
            ctx.noteExposure?.();
        } catch (cause) {
          if (tier !== undefined) await discardQuietly(ctx, def.id);
          throw cause;
        }
        let output: unknown;
        let marked = false;
        const mark = () => {
          if (marked || onMutation === undefined) return;
          marked = true;
          onMutation();
        };
        const dispatchContext =
          onMutation === undefined
            ? ctx
            : {
                ...ctx,
                hostCallOptions: { ...ctx.hostCallOptions, onCheckedMutation: mark },
              };
        try {
          if (prepared !== undefined) effectDispatched = true;
          progress.dispatchStarted = true;
          const dispatched = takeMediaAttachment(
            await (preparedCommand !== undefined
              ? commandDisposition === undefined
                ? preparedCommand.dispatch(ctx.signal)
                : preparedCommand.dispatch(ctx.signal, commandDisposition)
              : prepared === undefined
                ? def.dispatch(args, host, ctx)
                : prepared.dispatch(dispatchContext)),
          );
          if (preparedCommand) progress.commandExecution = preparedCommand.execution;
          if (tier !== undefined && dispatched.media.length > 0)
            throw new ToolExecutionError(
              def.id,
              'A journaled tool returned unsupported media.',
              undefined,
              { recoverable: false, retryable: false },
            );
          output = dispatched.value;
          // A local MCP server can return diagnostic data with a tool error.
          // Classify the original envelope before a mapping or spill hides it.
          // Network receipts have their own classifier. Session effects never replay.
          if (
            localSessionMcp &&
            isRecord(output) &&
            Object.getOwnPropertyDescriptor(output, 'isError')?.value === true
          )
            failedResponse = true;
          // A workflow can settle normally with failed nodes. Classify the host
          // result before mapping or bounding can hide its status or reason.
          // A host refusal is a handled call, but no worker action
          // succeeded. Keep the private reason inside the bounded reply.
          if (
            delegation &&
            def.id !== 'delegation_status' &&
            isRecord(output) &&
            output['status'] === 'refused'
          )
            failedResponse = true;
          if (def.source === 'builtin' && def.id === 'list_workflows')
            failedResponse = !isRecord(output) || output['status'] !== 'ok';
          if (adaptive) failedResponse = !isRecord(output) || output['status'] !== 'ok';
          else if (def.source === 'builtin' && def.id === 'run_workflow') {
            const status = isRecord(output) ? output['status'] : undefined;
            workflowStatus =
              status === 'completed' || status === 'queued' || status === 'refused'
                ? status
                : 'failed';
            failedResponse = workflowStatus === 'failed' || workflowStatus === 'refused';
            // The host places the initiating failure first. Never infer
            // causality from a sibling, model text or a preview.
            if (
              workflowStatus === 'failed' &&
              isRecord(output) &&
              Array.isArray(output['summary'])
            ) {
              const first = InlineWorkflowNodeSchema.safeParse(output['summary'][0]);
              if (
                first.success &&
                first.data.status === 'failed' &&
                first.data.failure === 'initiating'
              )
                workflowCause = first.data.evidence?.cause;
            }
          }
          if (def.source === 'builtin' && def.id === 'author_workflow') {
            saveSummary = workflowSaveSummary(output, effective['slug']);
            failedResponse = saveSummary !== WORKFLOW_SAVED;
            if (saveSummary === WORKFLOW_SAVE_UNKNOWN) output = { ...UNKNOWN_SAVE_RESULT };
          }
          mediaAttachments = dispatched.media;
        } catch (cause) {
          if (
            cause instanceof ToolPreparationError &&
            (prepared?.targets !== undefined ||
              ((cause.reason === 'confinement_start_failed' ||
                cause.reason === 'confinement_start_cancelled' ||
                cause.reason === 'confinement_release_preparation_failed' ||
                cause.reason === 'confinement_release_declined') &&
                preparedCommand !== undefined &&
                commandDisposition?.kind === 'require'))
          ) {
            // Prepared structural hosts use this type only before a workspace
            // mutation, including a native refusal that proves it never ran.
            const discarded = tier !== undefined && (await discardQuietly(ctx, def.id));
            effectDispatched = false;
            if (cause.reason === 'confinement_release_declined') {
              if (discarded) commandOutcome = 'denied';
              progress.dispatchStarted = false;
              throw new ToolDeniedByUserError(def.id, 'user_rejected', cause.message);
            }
            if (cause.reason === 'confinement_start_cancelled')
              throw new ToolCancelledError(def.id, cause);
            if (cause.reason === 'confinement_release_preparation_failed') {
              progress.dispatchStarted = false;
              if (cause.cause instanceof ToolDispatchError) throw cause.cause;
              throw new ToolExecutionError(def.id, cause.message, cause, { retryable: false });
            }
            throw new ToolExecutionError(def.id, cause.message, undefined, {
              retryable: false,
              recoverable: true,
            });
          }
          await journalDispatchFailure(ctx, def.id, tier, true, cause);
          if (cause instanceof ToolCommandStoppedError && isModelCommand(def))
            throw await boundedStoppedCommand(cause, def.id, host, ctx);
          throw cause;
        } finally {
          if (prepared?.didMutate?.() === true) mark();
        }
        throwIfAborted(ctx, def.id);
        outputMapped = applyOutputMapping(output, outputMapping ?? undefined);
        bounded = await boundForModel(
          output,
          ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS,
          privatePayload ? {} : host,
          ctx.signal,
        );
        if (ctx.onToolLiveEvent && def.source === 'builtin')
          progress.liveSummary = discoverySummary(def.id, args, output, bounded.truncated);
        // A tool whose result carries a person's own words supplies its own content-free summary (ADR-0132 §6); the
        // derived one would be a masked, truncated COPY of those words. It replaces the summary only — never the
        // value the model receives.
        if (def.displaySummary !== undefined && def.source === 'builtin')
          bounded = { ...bounded, summary: contentFreeSummary(def.displaySummary, output) };
        if (delegation)
          bounded = {
            ...bounded,
            summary: bounded.truncated
              ? 'Delegation response truncated.'
              : 'Delegation response returned.',
          };
        if (localSessionMcp && failedResponse)
          bounded = { ...bounded, summary: 'MCP tool returned an error.' };
        if (saveSummary !== undefined) bounded = { ...bounded, summary: saveSummary };
        if (def.source === 'builtin' && def.id === 'list_workflows')
          bounded = {
            ...bounded,
            summary: failedResponse
              ? 'Shared workflow names unavailable.'
              : 'Shared workflow names returned.',
          };
        if (workflowStatus) bounded = { ...bounded, summary: 'Workflow ' + workflowStatus };
        // The person's own words are kept with the session (ADR-0133) — in the typed tool history only, never on an event.
        ask = questionRecord(def, args, output);
        if (
          def.source === 'builtin' &&
          def.id === 'read_file' &&
          !bounded.truncated &&
          ctx.readScope
        )
          host.fs?.acknowledgeReadResult?.(ctx.readScope, output);
        if (
          def.source === 'builtin' &&
          !bounded.truncated &&
          ctx.readScope &&
          ['read_file', 'list_directory', 'find_files', 'search_files'].includes(def.id)
        )
          host.fs?.acknowledgeInspection?.(ctx.readScope, output);
        if (network !== undefined) {
          // A remote refusal consumes the attempt. Commit the content-free
          // effect separately from whether the service supplied a useful result.
          const receipt = ctx.networkReceipt?.();
          failedResponse = receipt?.failed === true;
          bounded = { ...bounded, summary: receipt?.summary ?? 'Network request completed.' };
        }
        if (tier !== undefined) {
          if (network === undefined) {
            const evidence =
              saveSummary === WORKFLOW_SAVED && bounded.truncated
                ? { ...bounded, summary: VERIFIED_TRUNCATED_SAVE }
                : bounded;
            await settleCommitted(ctx, def.id, evidence, outputMapped, outputMapping);
          } else await settleCommitted(ctx, def.id, { ...bounded, value: null }, null, null);
        }
        throwIfAborted(ctx, def.id);
        if (
          localClaim &&
          def.id === 'run_command' &&
          isRecord(output) &&
          typeof output['exitCode'] === 'number' &&
          Number.isInteger(output['exitCode'])
        )
          commandOutcome = output['exitCode'];
        // Provisional always authority is committed only once a real non-replay call succeeds.
        if (!failedResponse && prepared?.didMutate?.() !== false) onDispatchSucceeded?.();
      } else {
        const retained: ReplayEnvelope = replayed;
        if (def.source === 'builtin' && def.id === 'author_workflow') {
          saveSummary = workflowSaveSummary(
            retained.value,
            effective['slug'],
            retained.truncated ? retained.summary : undefined,
          );
          failedResponse = saveSummary !== WORKFLOW_SAVED;
        }
        // New unconfirmed results already carry the registry's bounded
        // preview and separately mapped output. Replace only legacy evidence
        // whose uncontrolled value was never classified on the way in.
        const legacyUnknown =
          saveSummary === WORKFLOW_SAVE_UNKNOWN && retained.summary !== WORKFLOW_SAVE_UNKNOWN;
        if (legacyUnknown) {
          const safe = { ...UNKNOWN_SAVE_RESULT };
          bounded = {
            ...(await boundForModel(
              safe,
              ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS,
              {},
              ctx.signal,
            )),
            summary: WORKFLOW_SAVE_UNKNOWN,
          };
          outputMapped = applyOutputMapping(safe, outputMapping ?? undefined);
        } else {
          bounded = {
            value: retained.value,
            truncated: retained.truncated,
            summary: saveSummary ?? retained.summary,
          };
          outputMapped = retained.outputMapping === null ? bounded.value : retained.mapped;
        }
      }
      throwIfAborted(ctx, def.id);
      if (saveSummary === WORKFLOW_SAVED)
        progress.liveSummary = 'Workflow saved. Inspect with /workflows.';
      let modelValue = bounded.value;
      if (ctx.readScope && !replayHit && !failedResponse && !bounded.truncated) {
        const visibleCounts = observeRequiredRead(ctx.readScope, def, args, bounded.value);
        // Keep the source object, output mapping and event summary intact.
        if (visibleCounts && isRecord(bounded.value)) {
          const counted = { ...bounded.value, visibleCounts };
          if (fitsModelLimits(counted, ctx.limits ?? DEFAULT_TOOL_RESULT_LIMITS))
            modelValue = counted;
        }
      }
      const toolResult: ToolResultPart = {
        type: 'tool_result',
        toolCallId: toolCall.id,
        result: modelValue,
        ...(failedResponse ? { isError: true } : {}),
      };
      return {
        output: outputMapped,
        ...(replayHit ? { replayed: true as const } : {}),
        ...(localSessionMcp && failedResponse && ctx.sessionMcp === 'observed'
          ? { mcpErrorObserved: true as const }
          : {}),
        toolResult: markUntrusted(toolResult),
        mediaAttachments: markUntrusted(mediaAttachments),
        truncated: bounded.truncated,
        ...(ask === undefined ? {} : { ask }),
        ...(workflowStatus ? { workflowStatus } : {}),
        ...(workflowCause ? { workflowCause } : {}),
        events: {
          call: {
            toolId: def.id,
            toolInput: privatePayload
              ? {}
              : sanitizeInput(def, effective, ctx.secretArgKeys, 'display'),
          },
          result: {
            toolId: def.id,
            success: !failedResponse,
            outputSummary: bounded.summary,
            ...(offlineExit !== undefined && !failedResponse && !replayHit ? { offlineExit } : {}),
          },
        },
      };
    } catch (cause) {
      primaryFailure = true;
      throw cause;
    } finally {
      if (prepared !== undefined) await releasePreparation(prepared, primaryFailure, def.id);
    }
  } catch (cause) {
    if (cause instanceof ToolCancelledError) throw cause;
    // A rejection the person DECIDED stays a denial even when an abort follows it in the same tick (ADR-0115 §2). The CLI settles
    // the approval as a rejection and then signals the abort in one synchronous stack, so by the time this code runs the signal is
    // already aborted; without this the call would be recorded cancelled, "execution state unknown", which is false: the decision
    // was made before any effect was admitted, so nothing ran and the record can say so. The turn still ends at its next boundary
    // (the abort is already signalled), and an APPROVE that lands after an abort is untouched: it still cancels (confirmDispatch).
    if (
      cause instanceof ToolDeniedByUserError &&
      cause.reason === 'user_rejected' &&
      !effectDispatched &&
      !progress.dispatchStarted &&
      !replayHit
    )
      throw cause;
    // A transport may time out with AbortError while the caller is still
    // active. An admitted write then has an uncertain outcome.
    if (
      network !== undefined &&
      tier !== undefined &&
      progress.dispatchStarted &&
      ctx.signal?.aborted !== true &&
      !neverLeftTheProcess(cause) &&
      !(cause instanceof ToolEffectNeedsAttentionError)
    )
      throw new ToolNetworkOutcomeUnknownError(def.id);
    if (isAbort(cause, ctx)) {
      if (
        cause instanceof ToolCommandStoppedError &&
        cause.needsManagedAttention &&
        isModelCommand(def)
      )
        throw new ToolCancelledError(def.id, undefined, {
          ...(cause.offline ? { offline: cause.offline } : {}),
          ...(cause.managedProgress === undefined ? {} : { progress: cause.managedProgress }),
        });
      throw new ToolCancelledError(def.id, cause);
    }
    // ADR-0174 §3.6: a model's command that was stopped or could not start is the one failure after effect admission that stays
    // itself, so the model is told what happened. The journal row was settled above; it is never retried or replayed.
    if (cause instanceof ToolCommandStoppedError && isModelCommand(def) && !replayHit) throw cause;
    if (cause instanceof ToolDispatchError) {
      if ((effectDispatched || replayHit) && (cause.retryable || cause.recoverable)) {
        // A refusal of a saved-result delivery (or of anything after an effect was admitted) stays FATAL, as it
        // always was: the model is not invited to retry a call whose effect identity is already held
        // (ADR-0117 returns the refusal of a NEW call, decided before any effect, to the model).
        if (cause instanceof ToolDeniedByUserError)
          throw new ToolDeniedByUserError(def.id, cause.reason, cause.message, {
            denialClass: cause.denialClass,
            ...(cause.networkStop === undefined ? {} : { networkStop: cause.networkStop }),
            ...(cause.steer === undefined ? {} : { steer: cause.steer }),
            unattendedStop: cause.unattendedStop,
            repeated: cause.repeated,
            ...(cause.explanation === undefined ? {} : { explanation: cause.explanation }),
            fatal: true,
          });
        throw new ToolExecutionError(
          def.id,
          'Tool delivery failed after effect admission.',
          cause,
          { recoverable: false, retryable: false },
        );
      }
      throw cause;
    }
    throw new ToolExecutionError(def.id, `tool \`${def.id}\` failed`, cause, {
      recoverable: !replayHit && !effectDispatched && governedAction(def, target) === undefined,
      ...(effectDispatched || replayHit ? { retryable: false } : {}),
    });
  }
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 2 — effective args. Precedence: model args (base) < input_mapping (author-wired) < config-only.
 * A config-only param's value comes ONLY from `ctx.config.parameters` — neither a model argument nor an
 * `input_mapping` value may supply one (ADR-0037: "a model argument can never override one", enforced by
 * the engine, not by convention). Prototype-polluting keys are dropped from every source.
 * ------------------------------------------------------------------------------------------------ */

/** Keys that would walk/poison the prototype chain — never a legitimate tool argument name. */
const UNSAFE_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function assembleArgs(
  def: ToolDef,
  modelArgs: unknown,
  ctx: ToolDispatchContext,
): Record<string, unknown> {
  const configOnly = new Set(def.configOnlyParams ?? []);
  const effective: Record<string, unknown> = {};
  // 1. Model-supplied args are the base — but a config-only key from the model is dropped (config is its
  //    only source) and a prototype-polluting key is never copied.
  copyArgs(effective, modelArgs, configOnly);
  // 2. Author-wired input_mapping — same exclusions, so a config-only value cannot enter via state either.
  copyArgs(effective, ctx.config.inputMapping, configOnly);
  // 3. Config-only params — the ONE source for these (config wins; absent ⇒ the tool's own default).
  const params = ctx.config.parameters;
  if (params !== undefined) {
    for (const key of configOnly) {
      if (UNSAFE_ARG_KEYS.has(key)) {
        continue;
      }
      if (Object.hasOwn(params, key)) {
        effective[key] = params[key];
      }
    }
  }
  return effective;
}

/** Copy own keys from `source` into `target`, skipping the `exclude` set and prototype-polluting names. */
function copyArgs(
  target: Record<string, unknown>,
  source: unknown,
  exclude: ReadonlySet<string>,
): void {
  if (!isRecord(source)) {
    return;
  }
  for (const key of Object.keys(source)) {
    if (UNSAFE_ARG_KEYS.has(key) || exclude.has(key)) {
      continue;
    }
    target[key] = source[key];
  }
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 3 — secret taint (ADR-0029(c), re-applied on the effective set) + arg validation.
 * ------------------------------------------------------------------------------------------------ */

function assertNoTaintedArgs(
  toolId: ToolId,
  effective: Record<string, unknown>,
  secretArgKeys: ReadonlySet<string> | undefined,
): void {
  if (secretArgKeys === undefined || secretArgKeys.size === 0) {
    return;
  }
  const tainted = Object.keys(effective).filter((key) => secretArgKeys.has(key));
  if (tainted.length > 0) {
    const sorted = tainted.toSorted(byCodeUnit);
    throw new ToolArgsInvalidError(
      toolId,
      sorted,
      `tool \`${toolId}\`: a secret-typed value cannot flow into tool arguments (${sorted.join(
        ', ',
      )}) — use a credential reference (ADR-0029)`,
    );
  }
}

function toArgsInvalid(toolId: ToolId, cause: unknown): ToolArgsInvalidError {
  const fields = zodIssuePaths(cause);
  const where = fields.length > 0 ? ` (${fields.join(', ')})` : '';
  return new ToolArgsInvalidError(
    toolId,
    fields,
    `tool \`${toolId}\`: invalid arguments${where}`,
    cause,
  );
}

/** Extract field paths from a ZodError-shaped cause — names only, never the received value. */
function zodIssuePaths(cause: unknown): readonly string[] {
  if (!isRecord(cause)) {
    return [];
  }
  const issues = cause['issues'];
  if (!Array.isArray(issues)) {
    return [];
  }
  const paths = new Set<string>();
  for (const issue of issues) {
    if (isRecord(issue)) {
      const path = issue['path'];
      if (Array.isArray(path)) {
        paths.add(path.map(String).join('.') || '(root)');
      }
    }
  }
  return [...paths].sort(byCodeUnit);
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 4 — guardrail policy on the effective args.
 * ------------------------------------------------------------------------------------------------ */

function enforcePolicy(def: ToolDef, target: PolicyTarget, ctx: ToolDispatchContext): void {
  if (def.policy.requiresGateApproval && !ctx.gateApproved) {
    throw new ToolPolicyError(
      def.id,
      'gate_required',
      def.id === 'save_agent'
        ? 'Saving a specialist requires a separate operator-owned definition review. Chat cannot supply that approval; use operator-owned authoring.'
        : `tool \`${def.id}\` requires a human-gate approval. Chat cannot provide that approval; review the changes and commit manually instead.`,
    );
  }

  if (def.policy.spawnsProcess && target.command !== undefined) {
    // Under an interactive approval regime a miss is the HOST's decision (ADR-0118 §1): it reaches the confirm hook as a request
    // carrying `commandAdmitted: false`, and a regime with no hook still fails closed there (`no_approval_hook`). Without a regime
    // — a workflow runs unattended — the allowlist stays the only authority and a miss throws, as it always did.
    // "The host decides" only when the call WILL reach the hook as a `process` request: a tool that is also a write or an egress
    // is classified by that first (see `governedAction`) and would arrive without an argv or an admitted flag, so for it the
    // allowlist stays the authority.
    const hostDecides = ctx.approval !== undefined && governedAction(def, target) === 'process';
    if (!hostDecides && !commandAllowed(target.command, target.argv, ctx.toolPolicy)) {
      throw new ToolPolicyError(
        def.id,
        'command_not_allowed',
        `tool \`${def.id}\`: command not in the allowedCommands allowlist`,
      );
    }
  }

  if (def.policy.egress === 'http' && target.url !== undefined) {
    enforceHttpEgress(def.id, target.url, ctx);
  }
  // egress 'search' / 'mcp' reach a CONFIGURED provider/server (not an allowedDomains allowlist); the
  // SSRF range-block runs inside the host egress capability. No engine allowlist check here.
}

/**
 * What a `process` request adds for the host: the raw argv (never scrubbed, in-process only) and whether the allowlist admitted
 * the call (ADR-0118 §1). Nothing for any other action class.
 */
function commandRequestFields(
  action: ToolActionClass,
  target: PolicyTarget,
  ctx: ToolDispatchContext,
): { readonly argv?: readonly string[]; readonly commandAdmitted?: boolean } {
  if (action !== 'process' || target.command === undefined) return {};
  return {
    argv: Object.freeze([...(target.argv ?? [target.command])]),
    commandAdmitted: commandAllowed(target.command, target.argv, ctx.toolPolicy),
  };
}

function commandAllowed(
  command: string,
  argv: readonly string[] | undefined,
  policy: import('@relavium/shared').ToolPolicy,
): boolean {
  // An exact entry is a COMMAND LINE: it is split by the shared tokenizer and compared with the call's argv element by
  // element, so `cat a b` admits `["cat","a","b"]` and never `["cat","a b"]` (ADR-0118 §3, amending ADR-0029(a)) — and `git`
  // still never authorizes `git push --force`. A target without an argv is one program name, which fails closed.
  const callArgv = argv ?? [command];
  for (const entry of policy.allowedCommands ?? []) {
    if (argvMatchesCommandLine(callArgv, entry)) {
      return true;
    }
  }
  // Opt-in globs stay string-level over the space-joined command (so they cannot tell one argument with a space
  // from two — the reason they are the riskier field).
  for (const glob of policy.allowedCommandGlobs ?? []) {
    if (globMatch(glob, command)) {
      return true;
    }
  }
  return false; // empty/absent ⇒ deny-all (symmetry with allowedDomains)
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 4b — per-tool approval (ADR-0057 EA3). Fail-closed under an active interactive-approval regime;
 * a no-op on the workflow author-trust path (no `ctx.approval`) so the workflow path is unchanged.
 * ------------------------------------------------------------------------------------------------ */

async function confirmDispatch(
  def: ToolDef,
  target: PolicyTarget,
  ctx: ToolDispatchContext,
  live?: ToolApprovalLiveContext,
  preparedCommand?: PreparedCommandFacts,
  prepared?: ToolPreparedCall,
  progress?: DispatchProgress,
): Promise<Extract<ToolApprovalDecision, { outcome: 'approve' }> | undefined> {
  const approval = ctx.approval;
  if (approval === undefined) {
    return; // the workflow author-trust path — governed tools proceed under the enforcePolicy floor above
  }
  const action = governedAction(def, target);
  if (action === undefined) {
    return; // a read-only / pre-approved tool (fs read, git_status, invoke_agent) is never gated
  }
  // Fail-closed: an active approval regime with no confirm hook DENIES a governed dispatch — so a wiring bug
  // (the chat host wired a write arm but not the hook) can never let `ask` mode write. The floor is the hook,
  // not the advertise-filter.
  if (approval.confirm === undefined) {
    throw new ToolDeniedByUserError(
      def.id,
      'no_approval_hook',
      `tool \`${def.id}\` requires interactive approval, but no approval hook is wired`,
    );
  }
  throwIfAborted(ctx, def.id); // do not prompt for a turn that is already aborting

  const request: ToolApprovalRequest = {
    toolId: def.id,
    action,
    preview: previewFor(action, target),
    ...commandRequestFields(action, target, ctx),
    ...(action === 'process' && preparedCommand !== undefined ? { preparedCommand } : {}),
    ...(action === 'fs_write' && prepared?.coverage !== undefined
      ? { coverage: Object.freeze({ ...prepared.coverage }) }
      : {}),
    ...(action === 'fs_write' && prepared?.targets !== undefined
      ? { targets: Object.freeze([...prepared.targets]) }
      : {}),
    // The same field selection, UNSCRUBBED, for CLASSIFICATION only (see the field's own doc). In-process:
    // it never reaches the event, so `preview` stays the one thing crossing the observability boundary.
    unredactedPreview: rawPreviewFor(action, target),
  };
  // EA5: emit the observability event for EVERY governed dispatch that reaches this gate, just before the host
  // decides — a durable "a governed action was gated" trace on the session / `--json` stream (the session
  // stamps the envelope + nodeId), whether the host then prompts a human or auto-decides. Side-effect only — a
  // throwing or absent emitter must NOT change the fail-closed floor, so it is best-effort (swallow any fault;
  // a schema-invalid drift would throw inside the sink's parse and is dropped here rather than breaking the turn).
  try {
    approval.emitApprovalRequested?.(request);
  } catch {
    /* an observability emit must never break the approval decision */
  }

  let decision: ToolApprovalDecision;
  try {
    decision = await approval.confirm(request, ctx.signal, live);
  } catch (cause) {
    // An abort raised WHILE prompting is a cancellation (cancel precedence) — rethrow so the dispatch
    // ladder classifies it as `cancelled`, never a denial. Any OTHER throw is a fault in the consent layer
    // itself; the approval can't be obtained, so fail-closed: DENY (the side effect must not run on a broken
    // gate — never the retryable `tool_failed` a host-capability throw gets).
    if (isAbort(cause, ctx)) {
      throw cause;
    }
    throw new ToolDeniedByUserError(
      def.id,
      'approval_error',
      `tool \`${def.id}\` denied: the approval could not be obtained`,
    );
  }
  if (decision.outcome !== 'approve') {
    if (progress && decision.isolationBlocked && action === 'process')
      progress.commandExecution = {
        route: 'blocked',
        ...(decision.isolationBlocked === 'inspection' ? { inspection: true } : {}),
      };
    // The embedding host owns protection of optional diagnostic text; it may be a user explanation,
    // not a fixed label. A public denial code establishes neither origin nor privacy.
    const why =
      decision.reason !== undefined && decision.reason.length > 0
        ? `: ${decision.reason}`
        : ' by the user';
    // A saved-result delivery never carries fresh dispatch progress.
    if (progress?.fileWrite) {
      if (decision.denialClass === 'mode') progress.writeRefusal = 'mode';
      else if (decision.denialClass === undefined || decision.denialClass === 'user')
        progress.writeRefusal = 'declined';
    }
    throw new ToolDeniedByUserError(def.id, 'user_rejected', `tool \`${def.id}\` denied${why}`, {
      denialClass: decision.denialClass ?? 'user',
      ...(decision.isolationBlocked && action === 'process'
        ? { isolationBlocked: decision.isolationBlocked }
        : {}),
      ...(decision.steer === 'file_ops_use_typed_tools' ? { steer: decision.steer } : {}),
      // Only an `unavailable` refusal can name a stop for a run with no person (ADR-0174 §3.5); any other class ignores the flag.
      ...(decision.unattendedStop === true && decision.denialClass === 'unavailable'
        ? { unattendedStop: true }
        : {}),
      ...(decision.reason !== undefined && decision.reason.length > 0
        ? { explanation: decision.reason }
        : {}),
    });
  }
  // An abort that landed WHILE the prompt was pending — the hook approved anyway / ignored the signal —
  // must still cancel: the governed side effect must not run. Mirrors the post-dispatch guard in dispatch()
  // (cancel precedence). Without this, an `approve` that resolves after the signal aborted would proceed.
  throwIfAborted(ctx, def.id);
  return decision;
}

/**
 * Classify a dispatch's governed ACTION class — the authoritative confirmAction floor — or `undefined` for an
 * un-gated tool. A model-controlled `run_command` (a resolved `command` target) is `process`; the pre-approved
 * `git_status` (no command target) is NOT governed — matching `enforcePolicy`, which runs the command allowlist
 * only when a command target is present. An fs READ and `invoke_agent` are not governed
 * ([ADR-0041](../../../../docs/decisions/0041-external-action-governance-seam.md) §ActionClass); every egress
 * IS, even a read-only `web_search` (an exfiltration sink); and an `os` action (`read_clipboard` / `notify`)
 * IS — the clipboard is ambient, un-jailed OS state that routinely holds a freshly-copied secret (ADR-0057).
 * Exported (from this module, NOT the package index) so a drift-lock test can pin the exact engine-governed
 * set, distinct from the CLI advertise-filter's superset.
 */
export function governedAction(def: ToolDef, target: PolicyTarget): ToolActionClass | undefined {
  if (def.policy.fsWrite === true) {
    return 'fs_write';
  }
  if (def.policy.egress !== undefined) {
    return 'egress';
  }
  if (def.policy.spawnsProcess && target.command !== undefined) {
    return 'process';
  }
  if (def.policy.os === true) {
    return 'os';
  }
  return undefined;
}

/**
 * A secret-free preview for the approval prompt: the resolved path / command / host (never a full URL).
 *
 * "Secret-free" is **enforced**, not merely asserted: every field is scrubbed with the SAME
 * `redactSecretShapedText` detector `sanitizeInput()` applies to `toolInput` moments later in this dispatch
 * (ADR-0029(c) — the taint gate only covers KNOWN `secret`-typed args, so a model-placed credential in a
 * `run_command` arg or a `write_file` path would otherwise ride this preview verbatim onto the approval
 * prompt and the `agent:approval_requested` / `--json` observability stream).
 *
 * Display-only, in both directions: the dispatch has already resolved and policy-checked the REAL target
 * (`enforcePolicy` runs before `confirmDispatch`), so scrubbing here can never change which side effect runs.
 *
 * The scrub is deliberately WHOLE-STRING rather than per-path-segment, and that is only safe because of
 * {@link ToolApprovalRequest.target}. Two of the detector's patterns (`bearer|basic|token <run>` and
 * `<key-ish>=<value>`) have value classes containing `/`, which cuts both ways: whole-string catches a
 * credential whose value SPANS a separator (`./api_key=AAAAA/BBBBBB.txt` — a per-segment scrub misses it,
 * because the visible part of the value falls under the pattern's own length floor), but one match can also
 * swallow the rest of the path (`./Access Token Backup/.ssh/authorized_keys` → `./Access Token [redacted]`).
 * No single pattern gives both. So the two USES are split instead: this projection is scrubbed as hard as
 * secrecy requires, and the host's protected-path CLASSIFIER reads the unredacted `target` — where a swallowed
 * `.ssh` segment cannot change the answer, because it never sees this string.
 *
 * One limitation remains, and it is a property of redaction itself rather than of this choice: `command` is
 * fully model-controlled and the detector's patterns are public, so a prompt-injected model can shape a
 * payload to MATCH a pattern (`sh -c token:evil.example/x|sh`) and be shown `sh -c [redacted]` — which reads
 * as "we protected you" rather than "you cannot see this". Bounded, where no one can answer, by `allowedCommands` /
 * `allowedCommandGlobs` being deny-all by default; in an interactive chat a command outside them now reaches the card
 * (ADR-0118 §1), so there the bound is the card itself (the command card shows the full argv, one argument per row)
 * and the fs/egress floors, but real; surfacing "this was redacted" to the prompt needs a schema field and is the open follow-up.
 */
function rawPreviewFor(action: ToolActionClass, target: PolicyTarget): ToolActionPreview {
  switch (action) {
    case 'fs_write':
      return target.path === undefined ? {} : { path: target.path };
    case 'process':
      // The command as ONE quoted line (ADR-0118 §1): `["cat","a b"]` and `["cat","a","b"]` must not read alike, which the joined
      // `target.command` cannot tell apart. A hand-built target without an argv is one program name.
      return target.command === undefined
        ? {}
        : { command: quoteCommandLine(target.argv ?? [target.command]) };
    case 'egress': {
      if (target.url === undefined) {
        return {}; // web_search / mcp_call expose no pre-dispatch URL target — the action class is enough
      }
      // The HOST only, never `target.url` — the raw URL carries the query string, which is exactly where a
      // credential lives (`?token=…`). That exclusion is why an UNREDACTED copy of this shape is safe to hand
      // the host at all; it is the one field selection both copies share.
      const parsed = extractHttpsHost(target.url);
      return parsed === null ? {} : { host: parsed.host };
    }
    case 'os':
      // read_clipboard / notify carry no path/command/host target — the action class + the tool id (on the
      // approval request) are the whole preview (the prompt reads "Approve read_clipboard?").
      return {};
    default: {
      // Exhaustiveness guard — a future ToolActionClass member fails loud HERE at compile time (the `never`
      // assignment) with a precise error, not a generic "not all paths return".
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

const REDACTED = '[redacted]';

/**
 * The scrubbed display line of a command. The line is shell-quoted (ADR-0118 §1), and quoting rewrites an embedded `'` as
 * `'"'"'`, which breaks the `key='value'` context the detector reads: scrubbing the quoted line alone let `password='S'` through
 * where the joined `psql password='S'` (what the display copy was before the line was quoted) masks it. So each element is
 * scrubbed on its own, the quoted line is scrubbed again, and the joined line is the oracle: if it carries more masks than the
 * quoted result, a span the old projection masked is not masked here, and every argument after the program is masked instead
 * (over-masking is the safe direction: the in-process copy and the full card keep the real text for the person).
 */
function scrubbedCommandLine(target: PolicyTarget, quoted: string): string {
  return commandMaskPolicy(target.argv ?? [target.command ?? ''], quoted).display;
}

/** The same fallback decision and original joined spans for the event and the host's review. */
export function commandMaskPolicy(
  argv: readonly string[],
  quoted = quoteCommandLine(argv),
): {
  readonly display: string;
  readonly hideArguments: boolean;
  readonly joinedSpans: ReturnType<typeof secretShapedRanges>;
} {
  const { display, hideArguments, joinedSpans } = commandMasks(argv, quoted);
  return { display, hideArguments, joinedSpans };
}

function commandMasks(argv: readonly string[], quoted: string) {
  const joined = argv.join(' ');
  const textSpans = secretShapedRanges(joined);
  const { elements, joinedSpans } = commandArgumentMasks(argv, textSpans);
  const quotedElements = quoteCommandLine(elements);
  const elementwise = redactSecretShapedText(quotedElements);
  const scrubbedQuoted = redactSecretShapedText(quoted);
  const masks = (text: string): number => text.split(REDACTED).length - 1;
  // Quoting can both expose an outer password and add masks inside it.
  // A higher count cannot prove coverage. Where both readings changed
  // the command but disagree, no spelling has a reliable offset map.
  const disputed =
    quotedElements !== quoted && scrubbedQuoted !== quoted && scrubbedQuoted !== elementwise;
  const program = argv[0] ?? '';
  const hideProgram =
    (textSpans[0]?.start ?? program.length) < program.length &&
    joinedMasksLeaveAnArgument([program], textSpans);
  const safeProgram = hideProgram ? REDACTED : (elements[0] ?? '');
  const fallback = argv.length > 1 ? quoteCommandLine([safeProgram, REDACTED]) : REDACTED;
  const hideArguments =
    disputed ||
    (elementwise !== quotedElements && elementwise !== scrubbedQuoted) ||
    (argv.length > 1 && elementwise === fallback && elementwise !== quoted) ||
    (argv.length > 1 &&
      (masks(redactSecretShapedText(joined)) > masks(elementwise) ||
        joinedMasksLeaveAnArgument(argv, textSpans)));
  return {
    display: hideArguments ? fallback : elementwise,
    hideArguments,
    joinedSpans,
    // Text masks introduced by quoting have no offsets in the raw vector.
    event:
      elementwise !== quotedElements
        ? [REDACTED, REDACTED]
        : hideArguments
          ? argv.length > 1
            ? [safeProgram, REDACTED]
            : [REDACTED]
          : elements,
  };
}

// A different mask in the same argument proves nothing about the joined
// span. Walk both sets of ordered ranges on the argument's own offsets.
function joinedMasksLeaveAnArgument(
  argv: readonly string[],
  ranges: ReturnType<typeof secretShapedRanges>,
): boolean {
  if (!ranges.length) return false;
  let start = 0;
  let cursor = 0;
  for (const element of argv) {
    const end = start + element.length;
    while (cursor < ranges.length && (ranges[cursor]?.end ?? 0) <= start) cursor++;
    if ((ranges[cursor]?.start ?? end) < end) {
      const own = secretShapedRanges(element);
      let covered = 0;
      for (let i = cursor; i < ranges.length; i++) {
        const span = ranges[i];
        if (!span || span.start >= end) break;
        let pos = Math.max(start, span.start) - start;
        const until = Math.min(end, span.end) - start;
        while (pos < until) {
          const range = own[covered];
          if (!range || range.start > pos) return true;
          pos = Math.max(pos, range.end);
          if (range.end <= until) covered++;
        }
      }
    }
    start = end + 1;
  }
  return false;
}

/**
 * The scrubbed display line of an argv the host holds without a tool call: what the command card's title shows for the same
 * command (the `/permissions` sheet lists the commands approved for the session). Pure; the one scrub, exported rather than copied.
 */
export function scrubbedCommandDisplay(argv: readonly string[]): string {
  return commandMaskPolicy(argv).display;
}

/** The DISPLAY copy: {@link rawPreviewFor}'s field selection with every string scrubbed. */
function previewFor(action: ToolActionClass, target: PolicyTarget): ToolActionPreview {
  const raw = rawPreviewFor(action, target);
  return {
    ...(raw.path === undefined ? {} : { path: redactSecretShapedText(raw.path) }),
    ...(raw.command === undefined ? {} : { command: scrubbedCommandLine(target, raw.command) }),
    ...(raw.host === undefined ? {} : { host: redactSecretShapedText(raw.host) }),
  };
}

function enforceHttpEgress(toolId: ToolId, url: string, ctx: ToolDispatchContext): void {
  const parsed = extractHttpsHost(url);
  if (parsed === null || parsed.hasCredentials) {
    throw new ToolPolicyError(
      toolId,
      'insecure_url',
      `tool \`${toolId}\`: outbound URL must be HTTPS without embedded credentials`,
    );
  }
  const allowed = ctx.toolPolicy.allowedDomains ?? [];
  if (!allowed.includes(parsed.host)) {
    throw new ToolPolicyError(
      toolId,
      'domain_not_allowed',
      `tool \`${toolId}\`: host not in the allowedDomains allowlist`,
    );
  }
  // The SSRF range-block (private/loopback/link-local/metadata) + connect-pinning is the host egress
  // capability's job (the one shared primitive, 1.AE) — never re-implemented in the pure engine.
}

/**
 * A minimal glob: `*` (any run, incl. empty) and `?` (exactly one char); everything else is literal;
 * full-string match. Implemented as a **linear-time** iterative matcher with a single backtrack point
 * for the last `*` — NOT a compiled RegExp. A RegExp translation (`a*a*a*…`) backtracks catastrophically
 * (ReDoS) on an author-supplied pathological glob; this matcher is O(len(value) × len(glob)) worst case,
 * with no exponential blowup. (`allowedCommandGlobs` is opt-in and author-controlled, but a community /
 * imported workflow is a real threat surface — see ADR-0029.)
 */
function globMatch(glob: string, value: string): boolean {
  let g = 0; // index into glob
  let v = 0; // index into value
  let star = -1; // glob index just past the last `*` seen, or -1
  let mark = 0; // value index to resume from when backtracking the last `*`
  while (v < value.length) {
    const gc = glob[g];
    if (gc === '?' || (gc !== undefined && gc !== '*' && gc === value[v])) {
      g++;
      v++;
    } else if (gc === '*') {
      star = ++g; // `*` matches zero chars first; remember where to extend it
      mark = v;
    } else if (star >= 0) {
      g = star; // mismatch — let the last `*` swallow one more char of value
      v = ++mark;
    } else {
      return false;
    }
  }
  while (glob[g] === '*') {
    g++; // trailing `*`s match the empty remainder
  }
  return g === glob.length;
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 6 — output_mapping (full result → workflow-state projection).
 * ------------------------------------------------------------------------------------------------ */

function applyOutputMapping(
  full: unknown,
  mapping: Readonly<Record<string, string>> | undefined,
): unknown {
  if (mapping === undefined) {
    return full;
  }
  const out: Record<string, unknown> = {};
  for (const [stateKey, path] of Object.entries(mapping)) {
    if (UNSAFE_ARG_KEYS.has(stateKey)) {
      continue; // a `__proto__` stateKey would mutate `out`'s prototype, not add an own property
    }
    out[stateKey] = readPath(full, path);
  }
  return out;
}

/**
 * Read a simple dot-path (`a.b.c`) from a value; undefined when any segment is absent. Walks ONLY own
 * data properties (`Object.hasOwn`) — a segment naming an inherited member (`__proto__`, `constructor`,
 * `toString`) returns undefined, never the prototype/constructor function. Mirrors the hardened
 * `interpolation/path.ts` reader; do not regress to a bare `cursor[segment]`.
 */
function readPath(value: unknown, path: string): unknown {
  if (path === '') {
    return value;
  }
  let cursor = value;
  for (const segment of path.split('.')) {
    if (!isRecord(cursor) || !Object.hasOwn(cursor, segment)) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return cursor;
}

/* ------------------------------------------------------------------------------------------------ *
 * Step 8 — event-input sanitization (config-only + secret-tainted keys removed, then a shape scrub).
 * This protects event copies here; the bus does not perform generic content-secret masking.
 * Arbitrary user/model/tool content can still be sensitive (ADR-0050's at-rest correction).
 * ------------------------------------------------------------------------------------------------ */

function coversOriginalMasks(
  item: string,
  prior: string | undefined,
  covered: ReturnType<typeof secretShapedRanges>,
): boolean {
  // A joined header may cover a scheme as well as its value. Never
  // drop a separate flag mask or expose a prior text mask.
  if (prior !== redactSecretShapedText(item)) return false;
  let i = 0;
  for (const own of secretShapedRanges(item)) {
    while ((covered[i]?.end ?? Infinity) <= own.start) i++;
    const range = covered[i];
    if (!range || range.start > own.start || range.end < own.end) return false;
  }
  return true;
}

// A key and its value can be separate arguments. Preserve argument boundaries
// and all public text for replay. A display fallback that hides every argument
// is never an effect identity.
function journalCommand(argv: readonly string[]): readonly string[] | undefined {
  const vector = projectSecretShapedValue(argv);
  const masked = vector.value;
  if (
    !vector.settled ||
    !Array.isArray(masked) ||
    !masked.every((s: unknown): s is string => typeof s === 'string')
  )
    return undefined;
  const plain = maskJoinedCommand(argv, argv, masked);
  if (!plain) return undefined;
  const quoted = argv.map((item) => quoteCommandLine([item]));
  return quoted.some((item, index) => item !== argv[index])
    ? maskJoinedCommand(argv, quoted, plain)
    : plain;
}

function maskJoinedCommand(
  original: readonly string[],
  argv: readonly string[],
  masked: string[],
): string[] | undefined {
  const joined = argv.join(' ');
  const spans = secretShapedRanges(joined);
  if (!joinedMasksLeaveAnArgument(argv, spans)) return masked;
  const projection = projectSecretShapedValue(joined);
  if (!projection.settled) return undefined;

  // The ranges API may return a whole-line display fallback. Only trust
  // source offsets if replacing the ranges reproduces the settled mask.
  let end = 0;
  let check = '';
  for (const span of spans) {
    check += joined.slice(end, span.start) + REDACTED;
    end = span.end;
  }
  if (check + joined.slice(end) !== projection.value) return undefined;

  let offset = 0;
  let cursor = 0;
  for (const [index, token] of argv.entries()) {
    const item = original[index];
    if (item === undefined) return undefined;
    const wrapped = token !== item && token.slice(1, -1) === item;
    const start = offset + (wrapped ? 1 : 0);
    const limit = offset + token.length - (wrapped ? 1 : 0);
    let from = start;
    let value = '';
    const covered: { start: number; end: number }[] = [];
    while (cursor < spans.length) {
      const span = spans[cursor];
      if (!span || span.start >= limit) break;
      if (span.end > start) {
        covered.push({
          start: Math.max(0, span.start - start),
          end: Math.min(item.length, span.end - start),
        });
        value += joined.slice(from, Math.max(from, span.start)) + REDACTED;
        from = Math.min(limit, span.end);
      }
      if (span.end > limit) break;
      cursor++;
    }
    value += joined.slice(from, limit);
    if (covered.length && value !== item && masked[index] !== REDACTED) {
      // Generated quoting can split one input character across several
      // runs. Only a full-token mask is safe to transfer in that case.
      if (item !== token && !wrapped && value !== REDACTED) return undefined;
      if (
        masked[index] !== item &&
        masked[index] !== value &&
        value !== REDACTED &&
        !coversOriginalMasks(item, masked[index], covered)
      )
        return undefined;
      masked[index] = value;
    }
    offset += token.length + 1;
  }
  return masked;
}

function sanitizeInput(
  def: ToolDef,
  effective: Record<string, unknown>,
  secretArgKeys: ReadonlySet<string> | undefined,
  purpose: 'display' | 'journal',
): Readonly<Record<string, unknown>> {
  return projectInput(def, effective, secretArgKeys, purpose).input;
}

/**
 * `sanitizeInput`'s projection, with the top-level arguments whose journal projection did not settle
 * (always none for the display projection, which needs no identity).
 */
function projectInput(
  def: ToolDef,
  effective: Readonly<Record<string, unknown>>,
  secretArgKeys: ReadonlySet<string> | undefined,
  purpose: 'display' | 'journal',
): { readonly input: Readonly<Record<string, unknown>>; readonly unsettled: readonly string[] } {
  const out: Record<string, unknown> = { ...effective };
  if (
    purpose === 'display' &&
    def.source === 'builtin' &&
    def.id === 'read_file' &&
    typeof out['path'] === 'string' &&
    out['path'].startsWith('output://')
  )
    delete out['path'];
  for (const key of def.configOnlyParams ?? []) {
    delete out[key];
  }
  if (secretArgKeys !== undefined) {
    // **RECURSIVELY.** A top-level-only deletion misses `{"auth":{"api_key": …}}`, which is the ordinary
    // shape for an MCP tool whose schema this repo does not own. The shape scrub below is the second line;
    // this is the first, using external declared names when supplied. Absence is unverified;
    // no current authored mapping producer exists (tool-registry.md §Secret argument provenance).
    for (const key of Object.keys(out)) {
      out[key] = dropSecretKeysDeep(out[key], secretArgKeys);
    }
    for (const key of secretArgKeys) {
      delete out[key];
    }
  }
  if (isModelCommand(def) && typeof out['command'] === 'string') {
    const args = out['args'] ?? [];
    if (Array.isArray(args) && args.every((s: unknown): s is string => typeof s === 'string')) {
      const argv = [out['command'], ...args];
      const masked =
        purpose === 'display'
          ? commandMasks(argv, quoteCommandLine(argv)).event
          : journalCommand(argv);
      if (!masked) return { input: {}, unsettled: ['command', 'args'] };
      out['command'] = masked[0];
      if ('args' in out) out['args'] = masked.slice(1);
    }
  }
  // Redact inline media bytes AND secret-shaped values from every surviving arg before it becomes
  // `agent:tool_call.toolInput`: that field rides the event/IPC/log/`--json` stream (an I3 boundary). The
  // `secretArgKeys` deletion above only covers KNOWN top-level key names, so a model-set credential in an
  // arbitrary place (an `http_request` `Authorization` header value, a token in the body or url query) would
  // otherwise pass through — `redactSecretShapedValue` scrubs it by shape, keeping the object keys (header
  // names) intact. This projection also protects the journal's digest from credential equality oracles.
  // Neither projection changes the real args passed to the host.
  //
  // **Walked ONCE over the whole object, not per key.** A per-key loop handed the walker each VALUE with
  // its key already stripped, so the key-name rule — the one that catches an opaque credential with no
  // recognisable shape — could only ever fire on NESTED members, where `Object.entries` still has the key.
  // A tool's own TOP-LEVEL secretish parameter, which is exactly what an MCP server declares freely, went
  // through untouched into both the durable digest and the event stream. A review recovered `api_key`
  // verbatim from a real dispatch.
  // A display preview may omit a tail; the journal's collision guard may not. Both still exclude
  // declared secrets and credential/media-shaped values BEFORE the host computes its digest.
  // Recognition needs the complete value: clipping may remove a quote or URL authority separator.
  const media = redactInlineMedia(out);
  const journal = purpose === 'journal' ? projectSecretShapedValue(media) : undefined;
  const walked = journal === undefined ? redactSecretShapedValue(media) : journal.value;
  const projection = purpose === 'display' ? boundArgsForDisplay(walked) : walked;
  // Name the arguments that did not settle (the walk itself reports only that one did not).
  const unsettled =
    journal === undefined || journal.settled || !isPlainRecord(media)
      ? []
      : Object.keys(media)
          .filter((key) => !projectSecretShapedValue({ [key]: media[key] }).settled)
          .toSorted(byCodeUnit);
  // The walk preserves plain-object shape, so this is the same record with scrubbed members; the guard is
  // a boundary check rather than a cast, and the fallback can only be reached if the walk ever stops
  // returning an object for an object input.
  return {
    input: isPlainRecord(projection) ? projection : out,
    unsettled:
      journal?.settled === false && unsettled.length === 0
        ? Object.keys(out).toSorted(byCodeUnit)
        : unsettled,
  };
}

/**
 * The display-only string preview ceiling. The journal scans the full redacted argument set, bounded by
 * tool admission, because an omitted non-secret tail may distinguish one effect from another.
 */
const ARG_SCAN_MAX_CHARS = 16 * 1024;

/**
 * Truncate already-redacted display STRING leaves with their surviving length. This is never a journal input:
 * equal-length values can differ after the retained prefix and must not replay each other's result.
 */
function boundArgsForDisplay(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (typeof value === 'string') {
    return value.length <= ARG_SCAN_MAX_CHARS
      ? value
      : `${value.slice(0, ARG_SCAN_MAX_CHARS)}…[${String(value.length)} chars total]`;
  }
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[cyclic]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => boundArgsForDisplay(item, seen));
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(out, key, {
        value: boundArgsForDisplay(item, seen),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Narrow the walk's `unknown` result back to a record, without an unsafe cast. */
function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Drop every declared secret key at ANY depth. Bounded by a `WeakSet` cycle guard, mirroring the shape walk
 * next to it — a tool's args can be an arbitrary object graph, and an MCP tool's more so.
 */
function dropSecretKeysDeep(
  value: unknown,
  secretArgKeys: ReadonlySet<string>,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[cyclic]';
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => dropSecretKeysDeep(item, secretArgKeys, seen));
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value; // Date/RegExp/Map/… — left for the shape walk, exactly as it leaves them
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (secretArgKeys.has(key)) continue;
      Object.defineProperty(out, key, {
        value: dropSecretKeysDeep(item, secretArgKeys, seen),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/* ------------------------------------------------------------------------------------------------ *
 * Cancellation + small guards.
 * ------------------------------------------------------------------------------------------------ */

function throwIfAborted(ctx: ToolDispatchContext, toolId: ToolId | undefined): void {
  if (ctx.signal?.aborted === true) {
    throw new ToolCancelledError(toolId);
  }
}

function isAbort(cause: unknown, ctx: ToolDispatchContext): boolean {
  if (ctx.signal?.aborted === true) {
    return true;
  }
  return cause instanceof Error && cause.name === 'AbortError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
