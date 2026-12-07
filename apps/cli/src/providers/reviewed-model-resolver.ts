import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { isOwnedStorageFailure, openReadOnlyClient, RoutePriceOverrideError } from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import type { LlmProvider, ProviderId } from '@relavium/llm';
import {
  CustomProviderIdentitySchema,
  UpstreamModelIdSchema,
} from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from './approved-route.js';
import { createGovernedRouteAdapter } from './route-spending.js';

export interface ReviewedModelResolverOptions {
  readonly home: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly bindingPolicy?: string;
  readonly ownerScope?: string;
}

export function reviewedRouteOptions(
  home: string,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): Omit<ReviewedModelResolverOptions, 'env'> {
  const policy = env['RELAVIUM_PROVIDER_BINDING_POLICY'];
  return { home, cwd, ...(policy === undefined || policy === '' ? {} : { bindingPolicy: policy }) };
}

/** Resolve a unique declared deployment without sampling a key. */
export function createReviewedModelResolver(options: ReviewedModelResolverOptions) {
  const directory = globalConfigDir(options.home);
  const ownerScopeSha256 = createHash('sha256')
    .update(JSON.stringify(['reviewed-model-owner-v1', options.ownerScope ?? randomUUID()]), 'utf8')
    .digest('hex');
  const cache = new Map<string, LlmProvider>();
  return (provider: ProviderId, model: string | undefined): LlmProvider | undefined => {
    if (
      !CustomProviderIdentitySchema.safeParse(provider).success ||
      !UpstreamModelIdSchema.safeParse(model).success ||
      model === undefined
    )
      return undefined;
    const key = JSON.stringify([provider, model]);
    const saved = cache.get(key);
    if (saved !== undefined) return saved;
    try {
      const opened = openReadOnlyClient(join(directory, 'history.db'));
      let declared: readonly string[];
      try {
        const { draft } = createProviderDraftStore(opened.db).inspect(provider) ?? {};
        declared = [
          ...new Set(
            draft?.definition.models
              ?.filter((item) => item.id === model)
              .map(({ route }) => route ?? 'default'),
          ),
        ];
      } finally {
        opened.sqlite.close();
      }
      const route = declared.length === 1 ? declared[0] : undefined;
      if (route === undefined) return undefined;
      const connection = admitProviderRoute({
        ...options,
        directory,
        provider,
        route,
        operation: 'generate',
        ...(options.bindingPolicy === undefined ? {} : { policyFile: options.bindingPolicy }),
      });
      const adapter = createGovernedRouteAdapter(connection, model, {
        directory,
        ownerScopeSha256,
      });
      if (adapter !== undefined) cache.set(key, adapter);
      return adapter;
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        error instanceof RoutePriceOverrideError ||
        isOwnedStorageFailure(error)
      )
        return undefined;
      throw error;
    }
  };
}
