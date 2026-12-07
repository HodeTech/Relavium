import { createProviderObservationStore, type Db } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { containsCredentialText } from '../providers/definition-text-safety.js';
import { isProviderModelRetired } from '../providers/model-lifecycle.js';
import type { ReviewedRouteInspection } from '../providers/reviewed-model-resolver.js';
import { reviewedModelEffortTiers } from '../providers/route-adapter.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import type { ModelPickerEntry } from './model-catalog-view.js';
import type { ProviderResolver } from './providers.js';

type DeclaredModel = NonNullable<ProviderDefinitionV1['models']>[number];

/** Project current local declarations and account observations. Request admission still verifies the exact route. */
export function readReviewedModelChoices(
  db: Db,
  providers: Pick<ProviderResolver, 'inspectReviewedRoute' | 'inspectReviewedDiscoveryRoute'>,
  now: number,
  connectedOnly = false,
): readonly ModelPickerEntry[] {
  const inspection = providers.inspectReviewedRoute;
  if (inspection === undefined) return [];
  const observations = createProviderObservationStore(db);
  const entries: ModelPickerEntry[] = [];
  for (const { draft, approvals, lifecycle } of createProviderDraftStore(db).list()) {
    if (lifecycle.state === 'removed') continue;
    if (connectedOnly && (lifecycle.state !== 'enabled' || approvals.size === 0)) continue;
    const { definition } = draft;
    if (containsCredentialText(definition)) continue;
    const byRoute = new Map<string, DeclaredModel[]>();
    for (const model of definition.models ?? []) {
      const route = model.route ?? 'default';
      const models = byRoute.get(route) ?? [];
      models.push(model);
      byRoute.set(route, models);
    }
    for (const routeId of ['default', ...(definition.routes ?? []).map(({ id }) => id)]) {
      const approval = approvals.get(routeId);
      const reviewed =
        approval?.draftRevision === draft.revision &&
        (approval.authority.kind === 'interactive' || approval.authority.expiresAt > now);
      const route =
        reviewed && lifecycle.state === 'enabled'
          ? prepareProviderRouteReview(definition, routeId)
          : undefined;
      const matchesSnapshot = (current: ReviewedRouteInspection | undefined): boolean =>
        current !== undefined &&
        current.routeId === routeId &&
        current.routeKey === route?.routeKey &&
        current.approvalRevision === approval?.revision &&
        current.draftRevision === draft.revision &&
        current.definitionSha256 === draft.definitionSha256;
      const current = route === undefined ? undefined : inspection(definition.id, routeId);
      const key = matchesSnapshot(current) ? current : undefined;
      const destination = key === undefined ? undefined : route?.target;
      const discovery =
        route === undefined || key !== undefined
          ? undefined
          : providers.inspectReviewedDiscoveryRoute?.(definition.id, routeId);
      const listingKey = key ?? (matchesSnapshot(discovery) ? discovery : undefined);
      if (connectedOnly && listingKey === undefined) continue;
      const account = listingKey === undefined ? undefined : observations.load(listingKey);
      const prices = key?.modelPrices?.(db, now);
      const accountById = new Map(account?.models.map((model) => [model.id, model]));
      for (const model of byRoute.get(routeId) ?? []) {
        const profile = resolveProviderProfile(definition, routeId, model.id);
        const qualified =
          (profile?.protocol === 'openai-chat' || profile?.protocol === 'openai-responses') &&
          profile.compat.usage_layout !== 'evren' &&
          model.kind === 'chat';
        const observed = accountById.get(model.id);
        accountById.delete(model.id);
        const retired = isProviderModelRetired(model, now);
        const pricing = !qualified || retired ? undefined : prices?.(model.id);
        const needsCreditReview =
          key !== undefined &&
          !retired &&
          (profile?.compat.usage_layout === 'evren' ||
            (qualified &&
              definition.billing?.class === 'credits' &&
              pricing?.selectable === false));
        const connectionStatus =
          lifecycle.state === 'disabled'
            ? 'disabled'
            : retired
              ? 'retired'
              : !qualified
                ? 'unsupported'
                : !reviewed
                  ? 'review'
                  : key === undefined
                    ? listingKey === undefined
                      ? 'connect'
                      : 'listing_only'
                    : model.capabilities?.streaming !== true
                      ? 'streaming_required'
                      : model.limits?.context_tokens === undefined ||
                          model.limits.max_output_tokens === undefined
                        ? 'limits_required'
                        : pricing?.selectable === false
                          ? 'price_required'
                          : undefined;
        const context = restrictiveLimit(model.limits?.context_tokens, observed?.contextTokens);
        const features = (['reasoning', 'tools', 'vision'] as const).filter(
          (id) => model.capabilities?.[id] === true,
        );
        const output = restrictiveLimit(model.limits?.max_output_tokens, observed?.maxOutputTokens);
        entries.push({
          modelId: model.id,
          provider: definition.id,
          routeId,
          ...(destination === undefined ? {} : { destination }),
          ...(connectionStatus === undefined && key !== undefined
            ? {
                deployment: {
                  provider: definition.id,
                  model: model.id,
                  route: routeId,
                  routeKey: key.routeKey,
                },
              }
            : {}),
          displayName: sanitizeUntrustedInline(model.name ?? observed?.name ?? model.id),
          ...(model.alias === undefined ? {} : { alias: model.alias }),
          ...(context === undefined ? {} : { contextWindowTokens: context }),
          ...(output === undefined ? {} : { maxOutputTokens: output }),
          ...(connectionStatus === undefined ? {} : { connectionStatus }),
          pricingSource: 'none',
          priceKnown: pricing !== undefined && pricing.kind !== 'unpriced',
          ...(needsCreditReview ? { creditVerificationRequired: true as const } : {}),
          ...(pricing === undefined
            ? {}
            : { effectiveRateLabel: pricing.label, priceKind: pricing.kind }),
          ...(pricing?.effectiveFrom === undefined
            ? {}
            : { rateEffectiveFrom: pricing.effectiveFrom }),
          ...(pricing?.source === undefined ? {} : { routePriceSource: pricing.source }),
          features,
          effortTiers: profile === undefined ? [] : reviewedModelEffortTiers(model, profile),
          lifecycle: retired ? 'retired' : model.status === 'deprecated' ? 'deprecated' : 'active',
          ...(observed === undefined || account?.refresh.lastCompleteAt == null
            ? {}
            : { observedAt: account.refresh.lastCompleteAt }),
          available: connectionStatus === undefined,
          deprecated: model.status === 'deprecated',
        });
      }
      for (const observed of accountById.values()) {
        if (containsCredentialText(observed)) continue;
        entries.push({
          modelId: observed.id,
          provider: definition.id,
          routeId,
          displayName: sanitizeUntrustedInline(observed.name ?? observed.id),
          ...(observed.contextTokens === undefined
            ? {}
            : { contextWindowTokens: observed.contextTokens }),
          ...(observed.maxOutputTokens === undefined
            ? {}
            : { maxOutputTokens: observed.maxOutputTokens }),
          connectionStatus: 'declare_model',
          pricingSource: 'none',
          priceKnown: false,
          available: false,
          deprecated: false,
        });
      }
    }
  }
  return entries;
}

function restrictiveLimit(declared: number | undefined, observed: number | undefined) {
  if (declared === undefined) return observed;
  return observed === undefined ? declared : Math.min(declared, observed);
}
