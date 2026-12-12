import { RelaviumError } from '@relavium/shared/relavium-error';

export class SignedCatalogStateError extends RelaviumError {
  constructor(
    readonly reason: 'concurrent_change' | 'stale_candidate' | 'clock_changed' | 'unavailable',
  ) {
    super('The signed catalog could not change its local state.');
  }
}
