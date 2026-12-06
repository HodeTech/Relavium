import { RelaviumError } from '@relavium/shared';

export class ProviderDraftStorageError extends RelaviumError {
  readonly code = 'provider_draft_invalid';
  constructor() {
    super('The saved provider draft is invalid. Inspect the registration before using it.');
    this.name = 'ProviderDraftStorageError';
  }
}
