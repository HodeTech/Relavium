import { createProviderObservationStore, type Db } from '@relavium/db';
import {
  evaluateModelOperation,
  registrationScope,
  type ModelOperationDecision,
} from '@relavium/llm';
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
    const release = byProvider.get(definition.id);
    const scope = registrationScope(
      draft.origin ?? 'legacy',
      draft.catalogManaged || catalog?.catalogProviderIds.has(definition.id) === true,
      release !== undefined,
    );
    if (scope === 'withdrawn') continue;
    // A public slug collision cannot import the public recipient, rates or tool proof.
    // Retain the current spending gate until independent registrations are qualified.
    const conflict = scope === 'private-conflict' || scope === 'review-origin';
    const published = scope === 'catalog' ? release : undefined;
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
        conflict ||
        (publishedKey !== undefined &&
          publishedKey !== previewProviderRoute(definition, routeId)?.routeKey);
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
        const needsCatalogUpdate =
          routeChanged ||
          (published !== undefined &&
            (catalogRequiresModelReview(model, declared) ||
              !catalogProfilesMatch(definition, published, routeId, model.id)));
        const toolEvidence =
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
        const approvedTiers =
          profile === undefined || declared === undefined
            ? []
            : reviewedModelEffortTiers(declared, profile);
        const decision = evaluateModelOperation({
          provider: definition.id,
          route: routeId,
          model,
          now,
          consumer: 'chat',
          installed: {
            consumer: 'chat',
            activation: 'existing',
            protocol: profile?.protocol ?? publishedProfile?.protocol,
            qualified,
            effortTiers: approvedTiers,
            tools: toolEvidence,
            vision: false, // Governed portable routes currently admit text requests.
          },
          target: {
            kind: 'reviewed',
            declared,
            profile,
            requiresUpdate: needsCatalogUpdate,
            ...(conflict
              ? {
                  registrationIssue:
                    scope === 'private-conflict'
                      ? ('origin_conflict' as const)
                      : ('review_origin' as const),
                }
              : {}),
            approved: reviewed,
            enabled: lifecycle.state === 'enabled',
            effortTiers:
              publishedProfile === undefined
                ? []
                : reviewedModelEffortTiers(model, publishedProfile),
          },
          connection:
            key !== undefined ? 'connected' : listingKey === undefined ? 'missing' : 'listing-only',
          ...(account?.refresh.lastCompleteAt == null
            ? {}
            : {
                account: {
                  coverage: account.refresh.coverage,
                  observed,
                  manual: published === undefined,
                },
              }),
          prices: pricing === undefined ? [] : [pricing],
          requiresUsdRate: requiresVerifiedPricing,
          requiresStreaming: true,
        });
        const connectionStatus = pickerStatus(decision.reason);
        const needsCreditReview =
          connectionStatus === 'price_required' && definition.billing?.class === 'credits';
        const { streaming, tools, reasoning, promptCache } = decision.capabilities;
        const features = (['reasoning', 'tools', 'vision'] as const).filter(
          (id) => decision.capabilities[id] === true,
        );
        const { context, output } = decision.limits;
        entries.push({
          modelId: model.id,
          provider: definition.id,
          routeId,
          ...(published === undefined ? {} : { metadataSource: 'published-catalog' as const }),
          ...(destination === undefined ? {} : { destination }),
          ...(decision.reason === undefined && key !== undefined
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
          priceKnown: decision.price.known,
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
          ...(promptCache === undefined ? {} : { promptCacheSupported: promptCache }),
          effortTiers: decision.controls.effortTiers,
          lifecycle: decision.lifecycle,
          ...(account?.refresh.lastCompleteAt == null || decision.account === 'unknown'
            ? {}
            : {
                observedAt:
                  account.refresh.lastCompleteFinishedAt ?? account.refresh.lastCompleteAt,
                accountListing: decision.account,
              }),
          available: decision.reason === undefined,
          ...(decision.reason === 'excluded' ? { unavailableReason: 'not-on-key' as const } : {}),
          deprecated: decision.lifecycle === 'deprecated',
        });
      }
    }
  }
  return entries;
}

function deploymentKey(model: DeclaredModel): string {
  return JSON.stringify([model.route ?? 'default', model.id]);
}

function pickerStatus(
  reason: ModelOperationDecision['reason'],
): ModelPickerEntry['connectionStatus'] {
  switch (reason) {
    case 'excluded':
      return undefined; // The picker has a separate account reason.
    case 'ambiguous':
    case 'unique_required':
    case 'permission_required':
      return 'review';
    case 'tools_required':
    case 'effort_required':
    case 'measurement_required':
    case 'request_limit':
      return 'unsupported';
    default:
      return reason;
  }
}
