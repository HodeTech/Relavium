import type { CheckpointState, WorkflowDefinition } from '@relavium/core';
import type { RunResumeSnapshot } from '@relavium/db';

import { CliError } from '../process/errors.js';

/** The row is not authority on its own: strict replay must attest the same contract. */
export function verifyResumeCatalogContract(
  snapshot: RunResumeSnapshot,
  checkpoint: Pick<CheckpointState, 'catalogAdmissionVersion'>,
  rejectsBudget: boolean,
): 'historical' | 'candidate-aware' {
  const version = snapshot.catalogAdmissionVersion;
  if ((version ?? undefined) !== checkpoint.catalogAdmissionVersion)
    throw new CliError(
      'invalid_invocation',
      'The run admission record does not match its event history. Inspect the run with a compatible Relavium version.',
    );
  if (version === null) {
    if (snapshot.privateAuthorityBindingJson !== null)
      throw new CliError('invalid_invocation', 'The private run has no valid admission record.');
    return 'historical';
  }
  // A strictly reconstructed budget rejection sends no work, regardless of the catalog.
  if (rejectsBudget) return 'candidate-aware';
  if (version !== 1)
    throw new CliError(
      'invalid_invocation',
      'This run requires a newer admission contract. Continue using a compatible Relavium version.',
    );
  return 'candidate-aware';
}

/** Current catalog capability is relevant to new calls, not settled outputs. */
export function uncompletedCatalogWork(
  workflow: WorkflowDefinition,
  checkpoint: Pick<CheckpointState, 'nodeStates'>,
): WorkflowDefinition {
  const remaining = workflow.workflow.nodes.filter((node) => {
    const status = checkpoint.nodeStates.get(node.id)?.status;
    return status !== 'completed' && status !== 'failed' && status !== 'skipped';
  });
  return {
    ...workflow,
    workflow: { ...workflow.workflow, nodes: remaining },
  };
}
