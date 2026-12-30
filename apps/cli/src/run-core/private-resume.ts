import { readHeldTerminalRunIds } from '../engine/terminal-outbox.js';
import { terminalOutboxPath } from '../history/open.js';
import type { CheckpointState, WorkflowDefinition } from '@relavium/core';
import {
  createPrivateRunCustody,
  type Db,
  type RunResumeSnapshot,
  type PrivateRunReceipt,
} from '@relavium/db';
import { CATALOG_ADMISSION_VERSIONS } from '@relavium/shared';
import type { PrivateRunSourceStore } from '../authoring/private-run-source.js';
import { projectRootOf } from '../history/project-root.js';
import { CliError } from '../process/errors.js';
import {
  assertPrivateDefinition,
  privateAdmissionChecks,
  type PrivateTextRunPreparation,
} from './prepare-run.js';
import type { ResumeRunRequest, ResumeRunDeps, ResumeRunHost } from './resume-run.js';

export interface PrivateDispatchRequest {
  readonly runId: string;
  readonly kind: 'private-dispatch';
}

export interface PrivateResumeReview {
  readonly store: PrivateRunSourceStore;
  readonly receipt: PrivateRunReceipt;
  readonly lastSequenceNumber: number;
}

export function pendingPrivateRelease(checkpoint: CheckpointState) {
  return (
    checkpoint.catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData &&
    checkpoint.runStatus === 'running' &&
    !checkpoint.pendingDispatchHold &&
    !!checkpoint.releasedDispatchBasis?.length &&
    !checkpoint.pendingGates.length &&
    !checkpoint.pendingMediaJobs.length &&
    !checkpoint.budgetRejections.length
  );
}

export function assertPrivateTerminalClear(review: PrivateResumeReview, runId: string) {
  if (readHeldTerminalRunIds(terminalOutboxPath(review.store.options.home)).has(runId))
    throw new CliError(
      'invalid_invocation',
      'A workflow outcome is waiting for recovery. Check status before proceeding.',
    );
}

export function verifyPrivateOwner(
  db: Db,
  review: PrivateResumeReview,
  runId: string,
  sequence: number,
) {
  const { receipt, store } = review;
  const row = createPrivateRunCustody(db)
    .pending(receipt.ownerSessionId)
    .find((entry) => entry.runId === runId);
  if (
    receipt.runId !== runId ||
    receipt.state !== 'entered' ||
    receipt.ownerSessionId !== store.options.ownerSessionId ||
    review.lastSequenceNumber !== sequence ||
    row?.state !== 'entered' ||
    row.invocationDigest !== receipt.invocationDigest ||
    row.artifactId !== receipt.artifactId ||
    row.sourceDigest !== receipt.sourceDigest
  )
    throw new CliError('invalid_invocation', 'The private delivery changed. Review it again.');
}

// Admission accounts for the existing estimate commitments and realized
// spend together. The governor adds live reservations at every send.
export function requiredPrivateBudget(
  ceiling: number,
  history: Pick<CheckpointState, 'cumulativeCostMicrocents' | 'conservativeCostMicrocents'>,
  amount: number,
) {
  const spent = history.cumulativeCostMicrocents + history.conservativeCostMicrocents;
  const required = Math.max(ceiling, spent + amount);
  if (
    ![
      ceiling,
      history.cumulativeCostMicrocents,
      history.conservativeCostMicrocents,
      amount,
      required,
    ].every((value) => Number.isSafeInteger(value) && value >= 0)
  )
    throw new CliError(
      'invalid_invocation',
      'Check the original spending record before continuing.',
    );
  return required;
}

export function restorePrivateReview(
  ctx: { deps: ResumeRunDeps; host: ResumeRunHost; runId: string },
  parked: {
    checkpoint: CheckpointState;
    snapshot: RunResumeSnapshot;
    db: Db;
    workflow: WorkflowDefinition;
  },
  review: PrivateResumeReview,
  request: ResumeRunRequest | PrivateDispatchRequest,
  rejectsBudget: boolean,
): PrivateTextRunPreparation | undefined {
  const { deps, host, runId } = ctx;
  const { receipt, store } = review;
  const { checkpoint, snapshot, db, workflow } = parked;
  const refuse = (): never => {
    throw new CliError(
      'invalid_invocation',
      'The reviewed private run changed. Restore its original workspace and routes or start a new review.',
    );
  };
  if (
    receipt.runId !== runId ||
    receipt.state !== 'entered' ||
    receipt.ownerSessionId !== store.options.ownerSessionId ||
    (checkpoint.runStatus !== 'paused' &&
      !(request.kind === 'private-dispatch' && pendingPrivateRelease(checkpoint))) ||
    checkpoint.executionMode !== 'local' ||
    review.lastSequenceNumber !== checkpoint.lastSequenceNumber ||
    snapshot.catalogAdmissionVersion !== CATALOG_ADMISSION_VERSIONS.textData ||
    (host.config.fsScope ?? 'sandboxed') !== 'sandboxed' ||
    projectRootOf(host.homeDir) !== projectRootOf(store.options.home) ||
    projectRootOf(deps.global.cwd) !== snapshot.projectRoot ||
    deps.global.json ||
    request.kind === 'media' ||
    (request.kind !== 'private-dispatch' &&
      (request.secretStdin || !request.gate || checkpoint.pendingDispatchHold))
  )
    return refuse();
  verifyPrivateOwner(db, review, runId, checkpoint.lastSequenceNumber);
  // Only the exact, already checked budget rejection is execution-free.
  // Keep the owner and sequence pinned, without opening source material or providers.
  if (
    rejectsBudget &&
    request.kind === 'budget' &&
    request.decision.decision === 'rejected' &&
    checkpoint.pendingGates.some((g) => g.gateId === request.gate && g.isBudgetGate)
  )
    return undefined;
  if (!deps.providers) return refuse();
  const source = store.reopenAssociated(receipt.artifactId, receipt.sourceDigest, runId);
  const amount =
    request.kind === 'budget' && request.decision.decision === 'approved'
      ? (request.decision.approvedAmountMicrocents ?? 0)
      : 0;
  const minimumAuthority = requiredPrivateBudget(
    workflow.workflow.budget?.max_cost_microcents ?? 0,
    checkpoint,
    amount,
  );
  const approvalCeiling =
    request.kind === 'budget' && request.decision.decision === 'approved'
      ? store.options.currentMaximum?.()
      : undefined;
  if (
    approvalCeiling !== undefined &&
    (!Number.isSafeInteger(approvalCeiling) || minimumAuthority > approvalCeiling)
  )
    return refuse();
  const selected = {
    source,
    ...(approvalCeiling === undefined ? {} : { approvalCeiling }),
    store,
    runId,
    ...(store.options.currentMaximum ? { minimumAuthority } : {}),
  };
  if (
    source.binding.workspace.path !== snapshot.projectRoot ||
    snapshot.workflowDefinitionSnapshot !== source.definitionJson ||
    snapshot.privateAuthorityBindingJson !== JSON.stringify(source.binding) ||
    !privateAdmissionChecks(selected, deps.providers, db).checkPrivateContinuation(runId)
  )
    return refuse();
  assertPrivateDefinition(source, workflow, deps.providers, host.homeDir);
  return selected;
}
