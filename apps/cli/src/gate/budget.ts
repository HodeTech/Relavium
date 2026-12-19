import type { CheckpointState } from '@relavium/core';
import {
  BudgetMicrocentsSchema,
  type BudgetAllowanceState,
  type GateDecision,
} from '@relavium/shared';

import { CliError } from '../process/errors.js';
import { formatUsdExact } from '../render/notation.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { DECIDED_BY_CLI, rejectionDecision } from './decision.js';

export interface BudgetDecisionFlags {
  readonly approveAmount?: string;
  readonly abort?: boolean;
}

/** Validate the amount transport before opening history, connecting tools or claiming a run. */
export function budgetDecisionFromFlags(flags: BudgetDecisionFlags): GateDecision {
  const approving = flags.approveAmount !== undefined;
  const aborting = flags.abort === true;
  if (approving === aborting) {
    throw new CliError(
      'invalid_invocation',
      'specify exactly one of --approve-amount <microcents> or --abort',
    );
  }
  if (aborting) return rejectionDecision();
  const raw = flags.approveAmount;
  const parsed = BudgetMicrocentsSchema.safeParse(Number(raw));
  if (raw === undefined || !/^\d+$/.test(raw) || !parsed.success) {
    throw new CliError(
      'invalid_invocation',
      '--approve-amount must be a non-negative safe integer in decimal microcents',
    );
  }
  return budgetApprovalDecision(parsed.data);
}

/** The approval of a budget gate: exactly the frozen amount, never a figure the person typed or a message carried. */
export function budgetApprovalDecision(microcents: number): GateDecision {
  return {
    decision: 'approved',
    decidedBy: DECIDED_BY_CLI,
    approvedAmountMicrocents: microcents,
  };
}

/** A display projection of recorded authority; pricing remains the engine's responsibility. */
export function budgetAllowanceLabel(allowance: BudgetAllowanceState | undefined): string {
  return budgetPromptLabel(budgetPromptContext(allowance));
}

/**
 * The authoritative scalar label; excluded candidate notices never supply an approval amount. The amount is the exact USD of the
 * recorded integer ({@link formatUsdExact}: display rounding must never understate what is being authorised); the integer itself
 * stays in the machine fields and in the `--approve-amount` commands of {@link budgetResumeHints}.
 */
export function budgetPromptLabel(context: BudgetPromptContext): string {
  if (context.kind === 'legacy') return 'legacy gate: no budget allowance';
  if (context.kind === 'amount') return `allowance ${formatUsdExact(context.microcents)}`;
  return context.reason === 'unpriced'
    ? 'reject only: no priced allowance'
    : 'reject only: allowance cannot be represented safely';
}

export type BudgetGateSelection =
  | { readonly kind: 'resume'; readonly gateId: string }
  | { readonly kind: 'idempotent'; readonly message: string }
  | { readonly kind: 'invalid'; readonly message: string };

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

/** Budget discovery uses the strict checkpoint, including authority-only crash prefixes. */
export function selectBudgetGate(
  checkpoint: CheckpointState,
  requested: string | undefined,
): BudgetGateSelection {
  if (TERMINAL.has(checkpoint.runStatus)) {
    return {
      kind: 'idempotent',
      message: `run ${checkpoint.runStatus}; nothing to resume`,
    };
  }
  const pending = checkpoint.pendingGates.filter((gate) => gate.isBudgetGate);
  const choices = pending.map((gate) => {
    const context = budgetPromptContext(gate.allowance);
    const details = budgetPromptDetails(context);
    const detailLabel = details.length === 0 ? '' : ` [${details.join('; ')}]`;
    return `${budgetIdentifier(gate.gateId)}: ${budgetPromptLabel(context)}${detailLabel}`;
  });
  const list = choices.length === 0 ? '' : ` (pending budget gates: ${choices.join('; ')})`;
  if (requested !== undefined) {
    const gate = pending.find((gate) => gate.gateId === requested);
    if (gate !== undefined) return { kind: 'resume', gateId: gate.gateId };
    if (checkpoint.resolvedBudgetGateIds?.includes(requested) === true) {
      return {
        kind: 'idempotent',
        message: `gate ${budgetIdentifier(requested)} already resolved`,
      };
    }
    return {
      kind: 'invalid',
      message: `no pending budget gate ${budgetIdentifier(requested)} on run${list}`,
    };
  }
  const [only, ...rest] = pending;
  if (only === undefined) {
    return {
      kind: 'invalid',
      message: 'the run is not paused at a budget gate',
    };
  }
  return rest.length === 0
    ? { kind: 'resume', gateId: only.gateId }
    : {
        kind: 'invalid',
        message: `more than one budget gate is pending — pass --gate <gateId>:${list}`,
      };
}

/** Cheap native amount/kind refusals precede secrets/MCP; the engine rechecks the whole quote. */
export function assertBudgetDecision(
  allowance: BudgetAllowanceState | undefined,
  decision: GateDecision,
): void {
  if (decision.decision === 'rejected') return;
  const label = budgetAllowanceLabel(allowance);
  if (allowance?.kind !== 'frozen') {
    throw new CliError(
      'invalid_invocation',
      'this legacy budget gate has no budget allowance to approve; --abort rejects it. ' +
        'An interactive legacy continuation grants no allowance and remains governed by the current cap.',
    );
  }
  const result = allowance.quote;
  if (result.kind !== 'quoted' || result.quote.amount.kind !== 'representable') {
    throw new CliError('invalid_invocation', `${label}; use --abort to reject the budget gate`);
  }
  const frozen = result.quote.amount.microcents;
  if (decision.decision !== 'approved' || decision.approvedAmountMicrocents !== frozen) {
    // The sentence states the exact USD; the flag takes the integer (decimal micro-cents), so the corrected flag is named whole.
    throw new CliError(
      'invalid_invocation',
      `the budget allowance is ${formatUsdExact(frozen)}; --approve-amount must equal it exactly (--approve-amount ${frozen})`,
    );
  }
}

/** Scalar authority and safe excluded-candidate notices, without priced model/rate provenance. */
export type BudgetPromptContext = (
  | { readonly kind: 'amount'; readonly microcents: number }
  | {
      readonly kind: 'reject_only';
      readonly reason: 'unpriced' | 'unrepresentable';
    }
  | { readonly kind: 'legacy' }
) & { readonly excludedEntries?: readonly string[] };

const EXCLUDED_REASON = {
  unsupported: 'unsupported request',
  unpriced_model: 'unpriced model',
  unpriced_modality: 'unpriced modality',
} as const;

/** Only an excluded model is disclosed, quoted after redaction and bounded inline sanitization. */
function excludedBudgetEntries(allowance: BudgetAllowanceState): readonly string[] {
  if (allowance.kind !== 'frozen') return [];
  const result = allowance.quote;
  const entries =
    result.kind === 'unpriced' ? result.excludedEntries : result.quote.excludedEntries;
  return entries.map(
    (entry) =>
      `Excluded ${entry.provider} candidate ${entry.index + 1} ${JSON.stringify(budgetIdentifier(entry.model))}: ${EXCLUDED_REASON[entry.reason]}`,
  );
}

/** Already-projected notices: no raw quote is forwarded to a prompt or status renderer. */
export function budgetPromptDetails(context: BudgetPromptContext): readonly string[] {
  return context.excludedEntries ?? [];
}

export function budgetPromptContext(
  allowance: BudgetAllowanceState | undefined,
): BudgetPromptContext {
  if (allowance?.kind !== 'frozen') return { kind: 'legacy' };
  const result = allowance.quote;
  const entries = excludedBudgetEntries(allowance);
  const details = entries.length === 0 ? {} : { excludedEntries: entries };
  if (result.kind === 'unpriced') return { kind: 'reject_only', reason: 'unpriced', ...details };
  return result.quote.amount.kind === 'unrepresentable'
    ? { kind: 'reject_only', reason: 'unrepresentable', ...details }
    : { kind: 'amount', microcents: result.quote.amount.microcents, ...details };
}

/** Gate/node IDs are untrusted display text; do not echo secret-shaped or unbounded values. */
export function budgetIdentifier(id: string): string {
  const safe = sanitizeUntrustedInline(id);
  return safe.length > 160 ? `${safe.slice(0, 160)}…` : safe;
}

/** Raw triple identity joins display companions without relying on redacted labels. */
export function budgetGateIdentity(gate: {
  readonly runId: string;
  readonly nodeId: string;
  readonly gateId: string;
}): string {
  return JSON.stringify([gate.runId, gate.nodeId, gate.gateId]);
}

/** A command base exists only for unchanged, shell-inert recorded identifiers. */
export function resumeCommandBase(
  kind: 'human' | 'budget',
  runId: string,
  gateId: string,
): string | undefined {
  if (
    [runId, gateId].some(
      (id) => budgetIdentifier(id) !== id || id.startsWith('-') || !/^[A-Za-z0-9_.:-]+$/.test(id),
    )
  )
    return undefined;
  return `${kind === 'budget' ? 'relavium budget resume' : 'relavium gate'} ${runId} --gate ${gateId}`;
}

/** Complete, copyable operator commands; the display never turns provenance into authorization. */
export function budgetResumeHints(
  runId: string,
  gateId: string,
  context: BudgetPromptContext,
  style: 'describe' | 'commands' = 'commands',
): readonly string[] {
  // Copyable shell commands use only unchanged, shell-inert identifiers. A historical or
  // redacted display id must not become an executable shell fragment or an invented gate id.
  const command = style === 'describe' ? undefined : resumeCommandBase('budget', runId, gateId);
  if (command === undefined) {
    const choice =
      context.kind === 'amount' ? `--approve-amount ${context.microcents} or --abort` : '--abort';
    if (style === 'describe')
      return [
        'Choose ' + choice + ' with the recorded run and gate IDs in relavium budget resume.',
      ];
    return [`Use relavium budget resume with the recorded run and gate IDs and ${choice}.`];
  }
  const reject = `reject: ${command} --abort`;
  return context.kind === 'amount'
    ? [`approve: ${command} --approve-amount ${context.microcents}`, reject]
    : [reject];
}
