/**
 * Typed, discriminated errors thrown by the engine-side `ToolRegistry` dispatch (1.T). They mirror the
 * parser/sandbox error pattern (a base class with a stable `code` discriminant, narrowed on `code` and
 * never on `message`) and carry the closed-enum {@link ErrorCode} a run surfaces plus the retryable
 * split owned by docs/standards/error-handling.md. Owned labels never interpolate a resolved argument,
 * host stack or managed secret. An optional approval explanation is host-supplied diagnostic text;
 * embedding hosts own its input protection and surfaces treat it as untrusted, not universally secret-free.
 * The taxonomy + the mapping rationale live in
 * [tool-registry.md](../../../../docs/reference/shared-core/tool-registry.md#error-taxonomy) and ADR-0037.
 */

import { byCodeUnit, RelaviumError } from '@relavium/shared';

import type { ErrorCode, ManagedCommandProgress } from '@relavium/shared';

import type { ToolDenialClass, ToolId } from './types.js';
import { markEffectAttentionError } from './effect-attention-marker.js';

export { ToolDispatchError } from './dispatch-error.js';
export type { ToolErrorCode } from './dispatch-error.js';
import { ToolDispatchError } from './dispatch-error.js';

/** A safe model-facing validation result, caught only before workflow approval and effect admission. */
export class WorkflowPreparationRefusal extends RelaviumError {
  override readonly name = 'WorkflowPreparationRefusal';
  readonly code = 'workflow_preparation_refused';
}

/** The id was not an exact registry match. The message lists the available ids (names, not secrets). */
export class UnknownToolError extends ToolDispatchError {
  readonly code = 'unknown_tool';
  readonly runErrorCode: ErrorCode = 'tool_failed';
  readonly retryable = false;

  constructor(toolId: ToolId, availableIds: readonly ToolId[]) {
    super(
      `unknown tool \`${toolId}\` — available tools: ${[...availableIds].sort(byCodeUnit).join(', ')}`,
      toolId,
      undefined,
    );
    this.name = 'UnknownToolError';
  }
}

/**
 * A guardrail or grant denial — fatal, never retried (re-issuing the same denied call just re-denies).
 * The message names the tool + the policy reason; it never echoes the resolved command/URL value.
 */
export class ToolPolicyError extends ToolDispatchError {
  readonly code = 'tool_denied';
  readonly runErrorCode: ErrorCode = 'tool_denied';
  readonly retryable = false;
  /** The policy that denied the call — a stable label, never an authored value. */
  readonly reason: ToolPolicyDenyReason;

  constructor(toolId: ToolId, reason: ToolPolicyDenyReason, message: string) {
    // A `media_scope_denied` is a SCOPE denial of an idempotent read (read_media) refused before any effect, so
    // it is RECOVERABLE — fed back so the model can adapt (Step 14). Every other guardrail reason stays fatal.
    super(message, toolId, undefined, reason === 'media_scope_denied');
    this.name = 'ToolPolicyError';
    this.reason = reason;
  }
}
export type ToolPolicyDenyReason =
  | 'not_granted' // the id is registered but not in the node's grant (registered ≠ authorized)
  | 'provider_executed' // a provider-executed tool_call the engine must not dispatch (content.ts; ADR-0030)
  | 'command_not_allowed' // the resolved command is not in allowedCommands / allowedCommandGlobs (or empty ⇒ deny-all)
  | 'domain_not_allowed' // the URL host is not in allowedDomains (or empty ⇒ deny-all)
  | 'insecure_url' // the URL is not HTTPS (or has credentials-in-URL)
  | 'gate_required' // git_commit reached without a human-gate approval
  | 'media_scope_denied'; // read_media: the requesting scope is not in the handle's allowedScopes (ADR-0044 §1)

/**
 * A per-tool approval (ADR-0057 EA3) denied the dispatch — the user rejected it, the session's mode does not
 * allow it, no one can answer (headless), or (fail-closed) the interactive-approval regime was active for a
 * governed-class tool but no `confirm` hook was wired. Carries the **existing** `tool_denied` run code (already
 * absent from `RETRYABLE_ERROR_CODES`), so a denial is **never retried** (re-issuing the same call just
 * re-denies). A distinct class from {@link ToolPolicyError} (a guardrail/grant denial of the engine's OWN
 * policy): this is the interactive consent verdict, with its own reason discriminant.
 *
 * **Returns to the model** ([ADR-0117](../../../../docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md)):
 * `reason: 'user_rejected'` is `recoverable`, so on the `recoverToolFailures` surfaces the turn feeds a FIXED
 * text per {@link denialClass} back as an `isError` tool result and continues. The wiring faults
 * (`no_approval_hook`, `approval_error`) stay fatal. Its message may include a host-supplied user explanation;
 * the code itself does not establish that text's origin or privacy.
 */
export class ToolDeniedByUserError extends ToolDispatchError {
  readonly code = 'tool_denied';
  readonly runErrorCode: ErrorCode = 'tool_denied';
  readonly retryable = false;
  /** Why the dispatch was denied — a stable label, never an authored value. */
  readonly reason: ToolApprovalDenyReason;
  /** Which fixed text the model is shown (ADR-0117 §2). Always `user` for the wiring-fault reasons. */
  readonly denialClass: ToolDenialClass;
  /** The explanation the host supplied (the user's typed words, or the mode's fixed label). Untrusted display text. */
  readonly explanation: string | undefined;
  readonly networkStop:
    | 'search_limit'
    | 'search_stopped'
    | 'page_limit'
    | 'page_access'
    | undefined;
  readonly steer: 'file_ops_use_typed_tools' | undefined;
  /** `true` when no person could answer and the host named the action it refused: the model's text then carries {@link explanation} (ADR-0174 §3.5). */
  readonly unattendedStop: boolean;
  /** A required command isolation route was unavailable, or inspection could not verify the launch. */
  readonly isolationBlocked: boolean | 'inspection';
  /** `true` when the engine refused a repeat of an invocation the user already declined this turn (ADR-0117 §3). */
  readonly repeated: boolean;

  constructor(
    toolId: ToolId,
    reason: ToolApprovalDenyReason,
    message: string,
    detail?: {
      readonly denialClass?: ToolDenialClass;
      readonly explanation?: string;
      readonly networkStop?: 'search_limit' | 'search_stopped' | 'page_limit' | 'page_access';
      readonly steer?: 'file_ops_use_typed_tools';
      readonly unattendedStop?: boolean;
      readonly isolationBlocked?: boolean | 'inspection';
      readonly repeated?: boolean;
      /**
       * Keep this refusal fatal even though a decision made it: a consent AUTHORITY that was revoked mid-turn
       * (the starting `auto` mode) is a boundary, not a conversation — feeding it back would invite the model
       * to retry under an approval that no longer stands.
       */
      readonly fatal?: boolean;
    },
  ) {
    // Only a decision someone actually made returns to the model; a wiring fault is a defect to surface.
    super(message, toolId, undefined, reason === 'user_rejected' && detail?.fatal !== true);
    this.name = 'ToolDeniedByUserError';
    this.reason = reason;
    this.denialClass = detail?.denialClass ?? 'user';
    this.explanation = detail?.explanation;
    this.networkStop = detail?.networkStop;
    this.steer = detail?.steer;
    this.unattendedStop = detail?.unattendedStop === true;
    this.isolationBlocked = detail?.isolationBlocked ?? false;
    this.repeated = detail?.repeated === true;
  }
}
export type ToolApprovalDenyReason =
  | 'user_rejected' // the user (or the host's mode policy) rejected the interactive approval prompt
  | 'no_approval_hook' // fail-closed: the approval regime was active for a governed tool but no confirm hook was wired
  | 'approval_error'; // fail-closed: the confirm hook itself threw (a non-abort fault), so consent could not be obtained

/** A related action was refused or its outcome is unresolved (ADR-0247).
 * This call never reached preparation. Its arguments stay out of corrections. */
export class ToolChoicePausedError extends ToolDispatchError {
  readonly code = 'tool_denied';
  readonly runErrorCode: ErrorCode = 'tool_denied';
  readonly retryable = false;

  constructor(toolId: ToolId) {
    super(
      'Commands and attached tools are paused after a refusal or uncertain result. Stop this action. Explain what is known and wait for a new instruction.',
      toolId,
      undefined,
      true,
    );
    this.name = 'ToolChoicePausedError';
  }
}

/** The effective argument set failed the tool's validator or the secret-taint check. Field names only. */
export class ToolArgsInvalidError extends ToolDispatchError {
  readonly code = 'invalid_args';
  readonly runErrorCode: ErrorCode = 'validation';
  readonly retryable = false;
  /** The offending field paths (names only — never a received value). */
  readonly fields: readonly string[];

  constructor(toolId: ToolId, fields: readonly string[], message: string, cause?: unknown) {
    super(message, toolId, cause);
    this.name = 'ToolArgsInvalidError';
    this.fields = fields;
  }
}

/** The required `ToolHost` capability was not injected — a host/config gap, not the model's fault. */
export class ToolUnavailableError extends ToolDispatchError {
  readonly code = 'capability_unavailable';
  // EA1 (ADR-0055): a missing capability surfaces as its own `tool_unavailable` run code — naming the tool +
  // the unwired arm actionably — never a bare `internal` (an unexpected engine fault). FATAL, like `internal`.
  readonly runErrorCode: ErrorCode = 'tool_unavailable';
  readonly retryable = false;
  /** The missing capability (a name, e.g. `egress`). */
  readonly capability: string;

  constructor(toolId: ToolId, capability: string) {
    super(
      `tool \`${toolId}\` requires the host \`${capability}\` capability, which is not wired`,
      toolId,
      undefined,
    );
    this.name = 'ToolUnavailableError';
    this.capability = capability;
  }
}

/** The host capability threw a non-cancel error. The cause is kept for logs, off the user message. */
/**
 * Another attempt already holds this effect's journal identity
 * ([ADR-0080](../../../../docs/decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md) §7).
 *
 * A **refusal, not a fault**: the effect was not dispatched, and it must not be retried — a retry re-collides
 * on the same identity, burns the whole node budget, and reports the wrong cause. Its siblings
 * `AppendConflictError` and `LeaseFencedError` are excluded from their retry sets for exactly this reason.
 *
 * It carries `effect_needs_attention` rather than `tool_failed` because that is what it is: another attempt
 * owns this effect and a human, not a retry loop, decides what happened to it.
 */
export class ToolEffectConflictError extends ToolDispatchError {
  readonly code = 'effect_conflict';
  readonly runErrorCode: ErrorCode = 'effect_needs_attention';
  readonly retryable = false;

  constructor(toolId: ToolId, cause?: unknown) {
    super(
      `effect for tool \`${toolId}\` is already claimed by another attempt — not retried, because a retry could repeat it`,
      toolId,
      cause,
      false,
    );
    this.name = 'ToolEffectConflictError';
    markEffectAttentionError(this);
  }
}

/**
 * A tool's effect landed but its journal record could not be completed
 * ([ADR-0080](../../../../docs/decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md) §7
 * step 4). The row stays `prepared`, so a resumed run reads it as unresolved and refuses — the conservative
 * answer, reached by a different route.
 *
 * Distinct from `ToolExecutionError` on purpose: here the call SUCCEEDED and only the record failed, so
 * "fix the target and try again" is the one instruction that could make a human repeat a real effect.
 */
export class ToolEffectNeedsAttentionError extends ToolDispatchError {
  // Its OWN discriminant, not `effect_conflict`. The two map to the same `ErrorCode` and the same
  // retryability today, so sharing one read fine — until a future `switch (err.code)` needed to tell "another
  // attempt owns this identity" (nothing happened; a refusal) from "the effect landed and we failed to record
  // it" (something happened; the record is wrong). Those want different words in front of a human.
  readonly code = 'effect_unrecorded';
  readonly runErrorCode: ErrorCode = 'effect_needs_attention';
  readonly retryable = false;

  constructor(toolId: ToolId, cause?: unknown) {
    super(
      `tool \`${toolId}\` completed but its effect record could not be written — the effect may have landed; check the target before repeating it`,
      toolId,
      cause,
      false,
    );
    this.name = 'ToolEffectNeedsAttentionError';
    markEffectAttentionError(this);
  }
}

/** A reviewed write started. Its receipt cannot establish whether the remote action took effect. */
export class ToolNetworkOutcomeUnknownError extends ToolDispatchError {
  readonly code = 'effect_uncertain';
  readonly runErrorCode: ErrorCode = 'effect_needs_attention';
  readonly retryable = false;

  constructor(toolId: ToolId) {
    super(
      'The network request may have taken effect. Check the target before repeating it.',
      toolId,
      undefined,
      false,
    );
    this.name = 'ToolNetworkOutcomeUnknownError';
    markEffectAttentionError(this);
  }
}

export class ToolExecutionError extends ToolDispatchError {
  readonly code = 'execution_failed';
  readonly runErrorCode: ErrorCode = 'tool_failed';
  /**
   * Node-retryable by default, and **not** once the effect has left the process
   * ([ADR-0080](../../../../docs/decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md) §8,
   * amending [ADR-0037](../../../../docs/decisions/0037-engine-tool-execution-boundary.md)).
   *
   * A retryable failure after a target has acted is the duplicate the effect journal exists to prevent —
   * and the danger is not limited to a dispatch throw: a post-dispatch abort, an `output_mapping` error and
   * a bounding failure all occur after the effect. The registry stamps this `false` for every one of them.
   *
   * Distinct from the inherited `recoverable`, which is a different axis: that gates WITHIN-TURN model
   * recovery, this gates a fresh node dispatch.
   */
  readonly retryable: boolean;

  constructor(
    toolId: ToolId,
    message: string,
    cause?: unknown,
    opts?: { recoverable?: boolean; retryable?: boolean },
  ) {
    // `recoverable` (the inherited base flag) is true ONLY for an IDEMPOTENT tool (a read — no
    // `fs_write`/`egress`/`process`/`os` action), stamped by the registry from `governedAction`; a governed /
    // side-effecting failure (a half-run command, a POST that may have reached the server) stays false so it ends
    // the turn rather than risking a re-execution.
    super(message, toolId, cause, opts?.recoverable ?? false);
    this.retryable = opts?.retryable ?? true;
    this.name = 'ToolExecutionError';
  }
}

/**
 * A model's command that ended without a result the host could report: it ran past the session's time limit and was
 * stopped (`timed_out`), it could not be started after it was prepared (`start_failed`), or it ran under OS confinement and
 * its outcome could not be proven (`unverified`) (ADR-0174 §3.6).
 *
 * It is the ONE failure after effect admission that the registry lets through as itself, only for the built-in
 * `run_command`: a stopped command is a fact the model can act on (a server or a watch mode never exits here), not a
 * delivery fault. It is **never retried**, and the journal row is settled `ambiguous` exactly as for any other throw after
 * the command may have run. A workflow node never sets `recoverToolFailures`, and a one-shot `agent run` (which does) sets
 * {@link AgentTurnLimits.stoppedCommandEndsTurn}, so for them it still ends the node or the run.
 *
 * `output` is the captured output the registry has already bounded for the model (empty for `start_failed`); the host
 * puts the raw capture here and the registry replaces it. The message names a reason only, never an argument.
 */
export class ToolCommandStoppedError extends ToolDispatchError {
  readonly code: 'timed_out' | 'start_failed' | 'unverified';
  readonly runErrorCode: ErrorCode;
  readonly retryable = false;
  /** What the command wrote before it was stopped, bounded for the model. */
  readonly output: string;
  /** The limit that was applied, in whole seconds (`timed_out` only). */
  readonly limitSeconds: number | undefined;
  readonly managedProgress: ManagedCommandProgress | undefined;
  readonly managed: boolean;
  readonly offline: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed' | undefined;

  constructor(
    toolId: ToolId | undefined,
    kind: 'timed_out' | 'start_failed' | 'unverified',
    detail: {
      readonly output?: string;
      readonly limitSeconds?: number;
      readonly managedProgress?: ManagedCommandProgress;
      readonly managed?: boolean;
      readonly offline?: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed';
    } = {},
    cause?: unknown,
  ) {
    const failureMessage = () => {
      if (kind === 'timed_out')
        return `the command did not finish within ${String(detail.limitSeconds ?? 0)} s and was stopped`;
      if (kind === 'unverified') {
        const offlineFailure = () => {
          if (detail.offline === 'install-failed')
            return 'Private install failed. Command not started. Check local engine cleanup.';
          if (detail.offline === 'not-sent')
            return 'Offline command not sent. Check the local engine for unfinished cleanup.';
          if (detail.offline === 'retired')
            return 'Offline environment removed. Command outcome unverified.';
          return 'Offline execution and cleanup need verification. Check the local engine.';
        };
        if (detail.offline && !detail.managedProgress) return offlineFailure();
        if (detail.managedProgress === undefined)
          return 'the command ran under OS confinement and its outcome could not be verified';
        return [
          `The confined command exited with code ${String(detail.managedProgress.exitCode)}.`,
          `Confirmed file writes ${String(detail.managedProgress.confirmedWrites)}.`,
          ...(detail.managedProgress.publication === 'complete'
            ? []
            : ['Workspace publication needs verification.']),
          ...(detail.managedProgress.cleanup === 'released'
            ? []
            : ['Workspace cleanup needs verification.']),
          ...(detail.managedProgress.pendingWrite ? ['One later write needs verification.'] : []),
        ].join(' ');
      }
      return 'the command could not be started';
    };
    super(
      failureMessage(),
      toolId,
      cause,
      detail.managed !== true && detail.managedProgress === undefined,
    );
    this.code = kind;
    this.output = detail.output ?? '';
    this.limitSeconds = detail.limitSeconds;
    this.offline = detail.offline;
    this.managedProgress = detail.managedProgress;
    this.managed = detail.managed === true || detail.managedProgress !== undefined;
    this.runErrorCode = this.needsManagedAttention ? 'effect_needs_attention' : 'tool_failed';
    this.name = 'ToolCommandStoppedError';
  }

  get needsManagedAttention(): boolean {
    return this.managed && this.code === 'unverified';
  }

  /**
   * The same failure with the captured output the registry bounded and the id of the tool it belongs to. It does NOT chain
   * this error as the cause: the host's error holds the raw capture, which only the bounded text may replace.
   */
  withOutput(toolId: ToolId, output: string): ToolCommandStoppedError {
    return new ToolCommandStoppedError(toolId, this.code, {
      output,
      ...(this.limitSeconds === undefined ? {} : { limitSeconds: this.limitSeconds }),
      ...(this.managedProgress === undefined ? {} : { managedProgress: this.managedProgress }),
      ...(this.managed ? { managed: true } : {}),
      ...(this.offline ? { offline: this.offline } : {}),
    });
  }
}

/**
 * The run's `AbortSignal` fired during the tool — surfaced on the cooperative-cancel path (`cancelled`),
 * never `tool_failed`, so it composes with ADR-0036's cancel precedence.
 */
export class ToolCancelledError extends ToolDispatchError {
  readonly code = 'cancelled';
  readonly runErrorCode: ErrorCode = 'cancelled';
  readonly retryable = false;

  constructor(
    toolId: ToolId | undefined,
    cause?: unknown,
    readonly managedCommandAttention?: {
      readonly progress?: ManagedCommandProgress;
      readonly offline?: 'not-sent' | 'unconfirmed' | 'retired' | 'install-failed';
    },
  ) {
    super(
      toolId === undefined ? 'tool dispatch cancelled' : `tool \`${toolId}\` cancelled`,
      toolId,
      cause,
    );
    this.name = 'ToolCancelledError';
  }
}

/** Correctable only at a registry boundary that can prove the effect never started. */
export type ToolPreparationReason =
  | 'missing_parent'
  | 'read_required'
  | 'stale_file'
  | 'match_not_found'
  | 'match_not_unique'
  | 'unobserved_match'
  | 'unsupported_text'
  | 'diff_limit'
  | 'undo_capture_failed'
  | 'structural_in_use'
  | 'confinement_start_failed'
  | 'confinement_start_cancelled'
  | 'confinement_release_declined'
  | 'confinement_release_preparation_failed'
  | 'structural_unavailable';
export class ToolPreparationError extends RelaviumError {
  override readonly name = 'ToolPreparationError';
  readonly code = 'tool_preparation_refused';
  constructor(
    readonly reason: ToolPreparationReason,
    options?: ErrorOptions,
  ) {
    const writeMessage = () => {
      if (reason === 'missing_parent')
        return 'The folder is missing. To create it with the file, set createDirs to true.';
      if (reason === 'undo_capture_failed')
        return 'The operation was not applied: its undo copy could not be kept.';
      if (reason === 'confinement_start_failed')
        return 'The command was not run: OS confinement could not start.';
      if (reason === 'confinement_start_cancelled')
        return 'The command was cancelled before it ran.';
      if (reason === 'confinement_release_declined')
        return 'The command was denied by the user before it ran.';
      if (reason === 'confinement_release_preparation_failed')
        return 'The approved command could not be prepared to run outside OS confinement.';
      if (reason === 'structural_in_use')
        return 'The filesystem refused the operation because the target is in use or access is restricted.';
      if (reason === 'structural_unavailable')
        return 'The filesystem does not support this checked operation.';
      return `File preparation refused: ${reason}. Re-read the file, narrow the match or reduce the change.`;
    };
    super(writeMessage(), options);
  }
}
