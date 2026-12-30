import {
  assertPrivateTerminalClear,
  verifyPrivateOwner,
  type PrivateResumeReview,
} from './private-resume.js';
import { randomUUID } from 'node:crypto';
import { createRunHistoryStore, loadRunSnapshot, type Db } from '@relavium/db';
import {
  CATALOG_ADMISSION_VERSIONS,
  RUN_LEASE_TTL_MS,
  WorkflowSnapshotSchema,
} from '@relavium/shared';

import { createHistoryCheckpointer } from '../engine/checkpointer.js';
import { CliError } from '../process/errors.js';
import { verifyResumeCatalogContract } from './resume-catalog-contract.js';

/** An explicit operator decision tied to the hold displayed in the review. */
export interface AbandonDispatchRequest {
  readonly runId: string;
  readonly reviewedBlockedSequence: number;
  readonly privateReview?: PrivateResumeReview;
}

/**
 * Close an exact protected dispatch hold without acquiring any provider,
 * tool, workspace or credential authority. A missing original source does
 * not prevent this non-dispatching action. The caller owns visible consent.
 */
export async function abandonProtectedDispatch(
  db: Db,
  request:
    | AbandonDispatchRequest
    | { readonly runId: string; readonly released: PrivateResumeReview },
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const before = loadRunSnapshot(db, request.runId);
  if (before?.catalogAdmissionVersion !== CATALOG_ADMISSION_VERSIONS.textData)
    throw new CliError('invalid_invocation', 'No protected text/data run matches that review.');
  let workflow: ReturnType<typeof WorkflowSnapshotSchema.parse>;
  try {
    workflow = WorkflowSnapshotSchema.parse(JSON.parse(before.workflowDefinitionSnapshot));
  } catch (cause) {
    throw new CliError('invalid_invocation', 'The frozen workflow cannot be verified.', { cause });
  }
  const store = createRunHistoryStore(db, {
    uuid: randomUUID,
    now: Date.now,
    workflow: {
      slug: workflow.workflow.id,
      name: workflow.workflow.name ?? workflow.workflow.id,
      definitionJson: before.workflowDefinitionSnapshot,
    },
  });
  const lease = store.leases.acquire(request.runId, randomUUID(), RUN_LEASE_TTL_MS);
  if (lease === undefined)
    throw new CliError('run_owned_elsewhere', 'That run is owned by another process.');
  try {
    const checkpoint = await createHistoryCheckpointer(store).load(request.runId);
    const current = loadRunSnapshot(db, request.runId);
    if (
      current === undefined ||
      checkpoint === undefined ||
      current.workflowDefinitionSnapshot !== before.workflowDefinitionSnapshot ||
      current.inputJson !== before.inputJson ||
      current.projectRoot !== before.projectRoot ||
      current.catalogAdmissionVersion !== before.catalogAdmissionVersion ||
      current.privateAuthorityBindingJson !== before.privateAuthorityBindingJson
    )
      throw new CliError('invalid_invocation', 'The frozen run changed. Review it again.');
    verifyResumeCatalogContract(current, checkpoint, false);
    const hold = checkpoint.pendingDispatchHold;
    if ('released' in request) {
      verifyPrivateOwner(db, request.released, request.runId, checkpoint.lastSequenceNumber);
      assertPrivateTerminalClear(request.released, request.runId);
      if (
        hold ||
        (!checkpoint.releasedDispatchBasis?.length && !checkpoint.pendingGates.length) ||
        checkpoint.budgetRejections.length ||
        (checkpoint.runStatus !== 'paused' && checkpoint.runStatus !== 'running') ||
        checkpoint.executionMode !== 'local' ||
        checkpoint.pendingMediaJobs.length
      )
        throw new CliError(
          'invalid_invocation',
          'The interrupted dispatch changed. Review it again.',
        );
      signal.throwIfAborted();
      if (!store.leases.heartbeat(request.runId, lease.ownerId, lease.generation, RUN_LEASE_TTL_MS))
        throw new CliError('run_owned_elsewhere', 'Run ownership changed. Review it again.');
      // No hold remains. Cancel the exact pending decision or interrupted work
      // under its lease. No second release, source read or authority lookup.
      await store.persistEvent(
        {
          type: 'run:cancelled',
          runId: request.runId,
          sequenceNumber: checkpoint.lastSequenceNumber + 1,
          timestamp: new Date().toISOString(),
        },
        {
          fence: { ownerId: lease.ownerId, generation: lease.generation },
          expectedLastSequenceNumber: checkpoint.lastSequenceNumber,
        },
      );
      return;
    }
    if (request.privateReview) {
      verifyPrivateOwner(db, request.privateReview, request.runId, checkpoint.lastSequenceNumber);
      assertPrivateTerminalClear(request.privateReview, request.runId);
    }
    if (
      hold === undefined ||
      checkpoint.runStatus !== 'paused' ||
      hold.sequenceNumber !== request.reviewedBlockedSequence ||
      checkpoint.lastSequenceNumber !== hold.sequenceNumber
    )
      throw new CliError(
        'invalid_invocation',
        'The protected suspension changed. Review it again.',
      );
    signal.throwIfAborted();
    if (!store.leases.heartbeat(request.runId, lease.ownerId, lease.generation, RUN_LEASE_TTL_MS))
      throw new CliError('run_owned_elsewhere', 'Run ownership changed. Review it again.');
    // This is the commit point: after it the durable transaction completes
    // independently of the review screen's lifetime.
    await store.abandonDispatchHold(
      {
        type: 'run:dispatch_released',
        runId: request.runId,
        sequenceNumber: hold.sequenceNumber + 1,
        timestamp: new Date().toISOString(),
        blockedSequenceNumber: hold.sequenceNumber,
        disposition: 'abandon',
      },
      {
        fence: { ownerId: lease.ownerId, generation: lease.generation },
        expectedLastSequenceNumber: hold.sequenceNumber,
      },
    );
  } finally {
    store.leases.release(request.runId, lease.ownerId, lease.generation);
  }
}
