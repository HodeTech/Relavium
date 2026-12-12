import { RelaviumError } from '@relavium/shared';

export class ProviderDraftStorageError extends RelaviumError {
  readonly code = 'provider_draft_invalid';
  constructor() {
    super('The saved provider draft is invalid. Inspect the registration before using it.');
    this.name = 'ProviderDraftStorageError';
  }
}

const REGISTRY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function verifyRegistryUuid(value: unknown): string {
  if (typeof value !== 'string' || !REGISTRY_UUID.test(value))
    throw new ProviderDraftStorageError();
  return value;
}
