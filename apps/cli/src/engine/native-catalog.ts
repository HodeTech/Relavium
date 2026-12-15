import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openReadOnlyClient } from '@relavium/db';
import type { BuiltInProviderId, LlmProvider } from '@relavium/llm';
import { globalConfigDir } from '../config/paths.js';
import { installedCatalogAuthority, isWithdrawn } from '../providers/catalog-route-scope.js';
import { catalogChannelProfile } from './signed-catalog/catalog-profile.js';

/** Native capability metadata stays code-owned. An installed channel can still
 * stop the official recipient or an individual model, including on a retained plan. */
export function nativeCatalogProvider(
  home: string | undefined,
  id: BuiltInProviderId,
  model: string | undefined,
  resolve: () => LlmProvider,
  cache?: Map<
    BuiltInProviderId,
    { model: string | undefined; source: LlmProvider; guarded: LlmProvider }
  >,
): LlmProvider | undefined {
  const profile = catalogChannelProfile('stable');
  if (profile === undefined) return resolve();
  const directory = globalConfigDir(home ?? homedir());
  const path = join(directory, 'history.db');
  const read = () => {
    try {
      const state = lstatSync(path, { throwIfNoEntry: false });
      if (state === undefined) return undefined;
      if (!state.isFile()) return null;
      const client = openReadOnlyClient(path);
      try {
        return installedCatalogAuthority(
          client.db,
          directory,
          Date.now(),
          new AbortController().signal,
          false,
          profile,
        );
      } finally {
        client.sqlite.close();
      }
    } catch {
      // A channel is configured but its local authority could not be verified.
      return null;
    }
  };
  const permitted = (trust: ReturnType<typeof read>, target?: string) =>
    trust !== null &&
    trust?.executionBlocked !== true &&
    !isWithdrawn(trust, id, 'default', target);
  if (!permitted(read(), model)) return undefined;
  const provider = resolve();
  // Always recheck current authority and credentials before reusing a wrapper.
  const previous = cache?.get(id);
  if (previous?.source === provider && previous.model === model) return previous.guarded;
  const listModels = provider.listModels?.bind(provider);
  const guarded: LlmProvider = {
    ...provider,
    recipientCurrent: (lifetime) =>
      permitted(read(), model) && (provider.recipientCurrent?.(lifetime) ?? true),
    credentialCurrent: (key, lifetime) =>
      permitted(read(), model) && provider.credentialCurrent?.(key, lifetime) === true,
    ...(listModels === undefined
      ? {}
      : {
          listModels: async (...args: Parameters<typeof listModels>) => {
            if (!permitted(read()))
              throw new Error('The provider catalog no longer authorizes discovery.');
            const entries = await listModels(...args);
            const trust = read();
            if (!permitted(trust))
              throw new Error('The provider catalog changed during discovery.');
            return entries.filter((entry) => permitted(trust, entry.id));
          },
        }),
  };
  cache?.set(id, { model, source: provider, guarded });
  return guarded;
}
