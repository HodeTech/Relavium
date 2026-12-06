import type { CheckpointState } from '@relavium/core';
import type { RunResumeSnapshot } from '@relavium/db';
import { CATALOG_ADMISSION_VERSIONS } from '@relavium/shared';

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
  if (
    version === CATALOG_ADMISSION_VERSIONS.textData &&
    snapshot.privateAuthorityBindingJson === null
  )
    throw new CliError('invalid_invocation', 'The text/data run has no private authority binding.');
  // A strictly reconstructed budget rejection sends no work, regardless of the catalog.
  if (rejectsBudget) return 'candidate-aware';
  if (
    version !== CATALOG_ADMISSION_VERSIONS.staging &&
    version !== CATALOG_ADMISSION_VERSIONS.textData
  )
    throw new CliError(
      'invalid_invocation',
      'This run requires a newer admission contract. Continue using a compatible Relavium version.',
    );
  return 'candidate-aware';
}
