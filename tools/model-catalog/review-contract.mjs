// The publisher uses the running client's exact preset and model-patch precedence.
import { createHash } from 'node:crypto';

import { resolveProviderProfile } from '../../packages/shared/dist/provider-definition.js';
import {
  catalogDeploymentId,
  CatalogBundleV1Schema,
} from '../../packages/shared/dist/signed-catalog.js';

export {
  describeCatalogV1,
  validateCatalogV1,
  validateCatalogRevocations,
} from '../../apps/cli/src/engine/signed-catalog/publisher-contract.ts';

// Additional publication check. A wire-valid bundle may still contain stale proof references.
// The source audit separately binds the underlying receipts to recipient and request profile.
export function reviewCatalogV1(payload) {
  const bundle = CatalogBundleV1Schema.safeParse(payload);
  if (!bundle.success) return null;
  const proofs = new Map(
    bundle.data.evidence
      .filter(({ id }) => id.startsWith('tool-round-trip-'))
      .map((fact) => [fact.id, fact]),
  );
  const profiles = [];
  for (const provider of bundle.data.providers) {
    for (const model of provider.models ?? []) {
      const route = model.route ?? 'default';
      const profile = resolveProviderProfile(provider, route, model.id);
      if (profile === undefined) return null;
      const target = catalogDeploymentId(provider.id, route, model.id);
      const proof = proofs.get(
        'tool-round-trip-' + createHash('sha256').update(target).digest('hex'),
      );
      if (proof !== undefined) {
        if (
          proof.provider !== provider.id ||
          proof.appliesTo !== target ||
          proof.method !== 'contract' ||
          model.capabilities?.tools !== true ||
          model.capabilities.streaming !== true
        )
          return null;
        proofs.delete(proof.id);
      }
      profiles.push({
        provider: provider.id,
        model: model.id,
        ...profile,
        toolProof: proof?.id ?? null,
      });
    }
  }
  return proofs.size === 0 ? profiles : null;
}
