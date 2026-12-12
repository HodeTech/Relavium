import { createProviderObservationStore, type Db } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';

import { catalogModelTools } from '../providers/catalog-model-tools.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import {
  catalogProfilesMatch,
  catalogRequiresModelReview,
} from '../providers/catalog-model-qualification.js';
import { isProviderModelRetired } from '../providers/model-lifecycle.js';
import type { ReviewedRouteInspection } from '../providers/reviewed-model-resolver.js';
import { reviewedModelEffortTiers } from '../providers/route-adapter.js';
import { qualifiesForUsdChatCap } from '../providers/route-spending.js';
import { prepareProviderRouteReview, previewProviderRoute } from '../providers/route-preview.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import type { ModelPickerEntry } from './model-catalog-view.js';
import type { PublishedModelRoster } from './published-model-roster.js';
import type { ProviderResolver } from './providers.js';

type DeclaredModel = NonNullable<ProviderDefinitionV1['models']>[number];

/** Project current local declarations and account observations. Request admission still verifies the exact route. */
export function readReviewedModelChoices(
  db: Db,
  providers: Pick<ProviderResolver, 'inspectReviewedRoute' | 'inspectReviewedDiscoveryRoute'>,
  now: number,
  connectedOnly = false,
  catalog?: PublishedModelRoster,
  requiresVerifiedPricing = false,
): readonly ModelPickerEntry[] {
  const inspection = providers.inspectReviewedRoute;
  if (inspection === undefined) return [];
  const observations = createProviderObservationStore(db);
  const entries: ModelPickerEntry[] = [];
  const byProvider = new Map(catalog?.definitions.map((definition) => [definition.id, definition]));
  const drafts = createProviderDraftStore(db).list(connectedOnly ? 'approved' : 'all');
  for (const { draft, approvals, lifecycle } of drafts) {
    if (lifecycle.state === 'removed') continue;
    if (connectedOnly && (lifecycle.state !== 'enabled' || approvals.size === 0)) continue;
    const { definition } = draft;
    if (containsCredentialText(definition)) continue;
    const published = byProvider.get(definition.id);
    if (
      published === undefined &&
      (draft.catalogManaged || catalog?.catalogProviderIds.has(definition.id))
    )
      continue;
    const localModels = new Map(definition.models?.map((model) => [deploymentKey(model), model]));
    const byRoute = new Map<string, DeclaredModel[]>();
    for (const model of (published === undefined ? definition.models : published.models) ?? []) {
      const route = model.route ?? 'default';
      const models = byRoute.get(route) ?? [];
      models.push(model);
      byRoute.set(route, models);
    }
    for (const [routeId, models] of byRoute) {
      const publishedKey =
        published === undefined ? undefined : previewProviderRoute(published, routeId)?.routeKey;
      const routeChanged =
        publishedKey !== undefined &&
        publishedKey !== previewProviderRoute(definition, routeId)?.routeKey;
      const approval = approvals.get(routeId);
      const reviewed =
        approval?.draftRevision === draft.revision &&
        (approval.authority.kind === 'interactive' || approval.authority.expiresAt > now);
      const route =
        !routeChanged && reviewed && lifecycle.state === 'enabled'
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
      if (connectedOnly && listingKey === undefined && !routeChanged) continue;
      const account = listingKey === undefined ? undefined : observations.load(listingKey);
      const prices = key?.modelPrices?.(db, now);
      const accountById = new Map(account?.models.map((model) => [model.id, model]));
      for (const model of models) {
        const declared = localModels.get(deploymentKey(model));
        const profile = resolveProviderProfile(definition, routeId, model.id);
        const publishedProfile =
          published === undefined ? profile : resolveProviderProfile(published, routeId, model.id);
        const qualified =
          (publishedProfile?.protocol === 'openai-chat' ||
            publishedProfile?.protocol === 'openai-responses') &&
          model.kind === 'chat';
        const observed = accountById.get(model.id);
        const retired =
          isProviderModelRetired(model, now) ||
          (declared !== undefined && isProviderModelRetired(declared, now));
        const pricing = !qualified || retired ? undefined : prices?.(model.id);
        const requiresUsdRate = requiresVerifiedPricing && !qualifiesForUsdChatCap(pricing);
        const needsCatalogUpdate =
          routeChanged ||
          (published !== undefined &&
            (catalogRequiresModelReview(model, declared) ||
              !catalogProfilesMatch(definition, published, routeId, model.id)));
        const connectionStatus =
          lifecycle.state === 'disabled'
            ? 'disabled'
            : retired
              ? 'retired'
              : !qualified
                ? 'unsupported'
                : needsCatalogUpdate
                  ? 'catalog_update'
                  : !reviewed || declared === undefined
                    ? 'review'
                    : key === undefined
                      ? listingKey === undefined
                        ? 'connect'
                        : 'listing_only'
                      : model.capabilities?.streaming !== true ||
                          declared.capabilities?.streaming !== true
                        ? 'streaming_required'
                        : model.limits?.context_tokens === undefined ||
                            model.limits.max_output_tokens === undefined ||
                            declared.limits?.context_tokens === undefined ||
                            declared.limits.max_output_tokens === undefined
                          ? 'limits_required'
                          : requiresUsdRate
                            ? 'usd_rate_required'
                            : pricing?.selectable === false
                              ? 'price_required'
                              : undefined;
        const needsCreditReview =
          connectionStatus === 'price_required' && definition.billing?.class === 'credits';
        const onAccount =
          published === undefined ||
          declared === undefined ||
          account?.refresh.lastCompleteAt == null ||
          observed !== undefined;
        const context = restrictiveLimit(
          restrictiveLimit(model.limits?.context_tokens, declared?.limits?.context_tokens),
          observed?.contextTokens,
        );
        const tools =
          key?.catalogToolQualification === true
            ? catalogModelTools(
                definition,
                published,
                declared,
                model,
                routeId,
                now,
                catalog?.hasToolQualification?.(
                  catalogDeploymentId(definition.id, routeId, model.id),
                ) === true,
              )
            : declared?.capabilities?.tools;
        const streaming = capability(
          model.capabilities?.streaming,
          declared?.capabilities?.streaming,
        );
        const reasoning = capability(
          model.capabilities?.reasoning,
          declared?.capabilities?.reasoning,
        );
        const vision = false; // Governed portable routes currently admit text requests.
        const features = (['reasoning', 'tools', 'vision'] as const).filter(
          (id) => ({ reasoning, tools, vision })[id] === true,
        );
        const output = restrictiveLimit(
          restrictiveLimit(model.limits?.max_output_tokens, declared?.limits?.max_output_tokens),
          observed?.maxOutputTokens,
        );
        const approvedTiers =
          profile === undefined || declared === undefined
            ? []
            : reviewedModelEffortTiers(declared, profile);
        const effortTiers =
          publishedProfile === undefined
            ? []
            : reviewedModelEffortTiers(model, publishedProfile).filter((tier) =>
                approvedTiers.includes(tier),
              );
        entries.push({
          modelId: model.id,
          provider: definition.id,
          routeId,
          ...(published === undefined ? {} : { metadataSource: 'published-catalog' as const }),
          ...(destination === undefined ? {} : { destination }),
          ...(connectionStatus === undefined && onAccount && key !== undefined
            ? {
                deployment: {
                  provider: definition.id,
                  model: model.id,
                  route: routeId,
                  routeKey: key.routeKey,
                },
              }
            : {}),
          displayName: sanitizeUntrustedInline(model.name ?? model.id),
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
          ...(tools === true && key?.catalogToolQualification === true
            ? { toolsQualified: true }
            : {}),
          connectionCapabilities: { streaming, tools, reasoning },
          ...(model.capabilities?.prompt_cache === undefined
            ? {}
            : { promptCacheSupported: model.capabilities.prompt_cache }),
          effortTiers,
          lifecycle: retired ? 'retired' : model.status === 'deprecated' ? 'deprecated' : 'active',
          ...(account?.refresh.lastCompleteAt == null
            ? {}
            : {
                observedAt:
                  account.refresh.lastCompleteFinishedAt ?? account.refresh.lastCompleteAt,
                accountListing:
                  observed === undefined ? ('not-listed' as const) : ('listed' as const),
              }),
          available: connectionStatus === undefined && onAccount,
          ...(!onAccount && connectionStatus === undefined
            ? { unavailableReason: 'not-on-key' as const }
            : {}),
          deprecated: model.status === 'deprecated',
        });
      }
    }
  }
  return entries;
}

function deploymentKey(model: DeclaredModel): string {
  return JSON.stringify([model.route ?? 'default', model.id]);
}

function restrictiveLimit(declared: number | undefined, observed: number | undefined) {
  if (declared === undefined) return undefined;
  return observed === undefined ? declared : Math.min(declared, observed);
}

function capability(published: boolean | undefined, declared: boolean | undefined) {
  if (published === false || declared === false) return false;
  return published === true && declared === true ? true : undefined;
}
