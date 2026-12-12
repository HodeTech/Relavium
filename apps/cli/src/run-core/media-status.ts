import type { CheckpointState } from '@relavium/core';

import type { ProviderResolver } from '../engine/providers.js';

export const MEDIA_ACCOUNT_REVIEW =
  'Cannot verify the original account. Check job status with the provider.';

/**
 * ADR-0211. Bind every recorded job to its original status reader without polling it.
 * A preview grants no authority. Resume repeats the check and core binds again under the lease.
 */
export function canBindMediaJobs(
  runId: string,
  jobs: CheckpointState['pendingMediaJobs'],
  providers: ProviderResolver | undefined,
): boolean {
  try {
    return jobs.every((job) => {
      const { units, acceptedCostMicrocents } = job;
      return (
        units !== undefined &&
        acceptedCostMicrocents !== undefined &&
        typeof providers?.bindMediaJobStatus?.(
          runId,
          Object.freeze({ ...job, units, acceptedCostMicrocents }),
        ) === 'function'
      );
    });
  } catch {
    // A failed proof has the same remedy as an unavailable reader. Keep host details private.
    return false;
  }
}
