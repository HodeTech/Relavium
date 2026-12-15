import type { EgressDeps } from '@relavium/db';
import { vi } from 'vitest';

/** Controlled Web profiles have no ambient network. Even a failed
 * assertion or an unexpected second call can reach only this fixture. */
export function offlineWebEgress() {
  return {
    resolveHost: vi
      .fn<EgressDeps['resolveHost']>()
      .mockRejectedValue(new Error('Unexpected lookup')),
    openConnection: vi
      .fn<EgressDeps['openConnection']>()
      .mockRejectedValue(new Error('Unexpected send')),
  };
}
