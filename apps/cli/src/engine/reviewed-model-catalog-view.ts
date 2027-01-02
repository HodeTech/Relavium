import { qualifiesForUsdChatCap } from '../providers/route-spending.js';
import { independentRecipient } from '../providers/catalog-route-scope.js';
import { createProviderObservationStore, type Db, type ProviderObservationKey } from '@relavium/db';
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

import { bundledFeatures } from './signed-catalog/setup-proposals.js';
import { chatControls } from '../providers/catalog-chat-controls.js';
import { deploymentIndex } from './deployment-index.js';
import { catalogModelTools } from '../providers/catalog-model-tools.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import {
  packagedChat,
  tryStreaming,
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

type Registry = ReturnType<ReturnType<typeof createProviderDraftStore>['list']>;
type Inspectors = Pick<
  ProviderResolver,
  'inspectReviewedRoute' | 'inspectReviewedDiscoveryRoute' | 'inspectReviewedInventory'
>;
interface RouteProjection {
  readonly revision: string;
  readonly expires: number;
  readonly published: ProviderDefinitionV1 | undefined;
  readonly qualification: PublishedModelRoster['hasToolQualification'];
  readonly rows: readonly ModelPickerEntry[];
}

/** The port retains at most one scope. Keys are local revisions and validated
 * binding facts. This cache never holds a resolver, authority or credential. */
export interface ReviewedProjectionCache {
  snapshot?: {
    readonly revision: string;
    readonly readAt: number;
    readonly drafts: Registry;
    readonly routes: Map<string, RouteProjection>;
  };
}

function routeProfiles(definition: ProviderDefinitionV1, route: string) {
  const defaults = resolveProviderProfile(definition, route);
  const overrides = new Set(definition.model_overrides?.map(({ model }) => model));
  return (id: string) =>
    overrides.has(id) ? resolveProviderProfile(definition, route, id) : defaults;
}

/** Project current local declarations and account observations. Request admission still verifies the exact route. */
export function readReviewedModelChoices(
  db: Db,
  providers: Inspectors,
  now: number,
  connectedOnly = false,
  catalog?: PublishedModelRoster,
  pricingPolicy: boolean | (() => boolean) = false,
  cache?: ReviewedProjectionCache,
): readonly ModelPickerEntry[] {
  return db.transaction(() =>
    projectReviewed(db, providers, now, connectedOnly, catalog, pricingPolicy, cache),
  );
}

function projectReviewed(
  db: Db,
  providers: Inspectors,
  now: number,
  connectedOnly: boolean,
  catalog: PublishedModelRoster | undefined,
  pricingPolicy: boolean | (() => boolean),
  cache: ReviewedProjectionCache | undefined,
): readonly ModelPickerEntry[] {
  const inspection = providers.inspectReviewedRoute;
  if (inspection === undefined) return [];
  const observations = createProviderObservationStore(db);
  const entries: ModelPickerEntry[] = [];
  const byProvider = new Map(catalog?.definitions.map((definition) => [definition.id, definition]));
  const store = createProviderDraftStore(db);
  const revision = JSON.stringify([store.projectionRevision(), connectedOnly]);
  // Signed generations may have time-dependent proof or price boundaries.
  // Always reevaluate them. The packaged release has immutable records.
  const reusable = cache !== undefined && catalog?.packaged === true && !catalog.unavailable;
  const prior =
    reusable && cache.snapshot?.revision === revision && cache.snapshot.readAt <= now
      ? cache.snapshot
      : undefined;
  const drafts =
    prior?.drafts ??
    store
      .list(connectedOnly ? 'approved' : 'all')
      .filter(({ draft }) => !containsCredentialText(draft.definition));
  // Home reads policy from disk. Drafts are independent of that policy.
  // Recheck it once per nonempty projection, even when reusing drafts.
  const requiresVerifiedPricing =
    drafts.length > 0 && (typeof pricingPolicy === 'function' ? pricingPolicy() : pricingPolicy);
  const inventory = drafts.length === 0 ? undefined : providers.inspectReviewedInventory?.(db);
  const routes = new Map<string, RouteProjection>();
  const accountKeys: ProviderObservationKey[] = [];
  const pending: (() => void)[] = [];
  const sanitized = new Map<string, string>();
  const display = (name: string) => {
    let value = sanitized.get(name);
    if (value === undefined) {
      value = sanitizeUntrustedInline(name);
      sanitized.set(name, value);
    }
    return value;
  };
  for (const { draft, approvals, lifecycle, providerUuid } of drafts) {
    if (lifecycle.state === 'removed') continue;
    if (connectedOnly && (lifecycle.state !== 'enabled' || approvals.size === 0)) continue;
    const { definition } = draft;

    const release = byProvider.get(definition.id);
    const scope = registrationScope(
      draft.origin ?? 'legacy',
      draft.catalogManaged || catalog?.catalogProviderIds.has(definition.id) === true,
      release !== undefined,
    );
    if (scope === 'withdrawn') continue;
    // A public slug collision cannot import the public recipient, rates or tool proof.
    const published = scope === 'catalog' ? release : undefined;
    const localModels = deploymentIndex(definition).byRoute;
    const byRoute = published === undefined ? localModels : deploymentIndex(published).byRoute;
    for (const [routeId, models] of byRoute) {
      const conflict =
        scope === 'review-origin' ||
        (scope === 'private-conflict' &&
          !independentRecipient(
            definition,
            routeId,
            catalog?.recipients ?? catalog?.definitions ?? [],
          ));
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
      // Keep independent operator routes on the batch reader. Catalog-owned
      // rows still need the per-route trust and withdrawal checks.
      const ordinary =
        inventory !== undefined &&
        approval?.authority.kind === 'interactive' &&
        (catalog?.packaged === true ||
          (catalog !== undefined && scope === 'local' && draft.origin === 'operator'));
      const current =
        route === undefined
          ? undefined
          : ordinary
            ? inventory(draft, providerUuid, route, approval)
            : inspection(definition.id, routeId);
      const key = matchesSnapshot(current) ? current : undefined;
      const destination = key === undefined ? undefined : route?.target;
      const discovery =
        ordinary || route === undefined || key !== undefined
          ? undefined
          : providers.inspectReviewedDiscoveryRoute?.(definition.id, routeId);
      const listingKey = key ?? (matchesSnapshot(discovery) ? discovery : undefined);
      if (connectedOnly && listingKey === undefined && !routeChanged) continue;
      const identity = JSON.stringify([definition.id, routeId]);
      const connectionRevision = JSON.stringify([
        listingKey?.providerUuid,
        listingKey?.approvalRevision,
        listingKey?.bindingRevision,
        lifecycle.revision,
        listingKey?.routeKey,
      ]);
      const stamp = JSON.stringify([
        requiresVerifiedPricing,
        connectionRevision,
        reviewed,
        key !== undefined,
        key?.catalogToolQualification,
        scope,
        conflict,
      ]);
      const saved = prior?.routes.get(identity);
      if (
        saved !== undefined &&
        saved.revision === stamp &&
        saved.published === published &&
        saved.qualification === catalog?.hasToolQualification &&
        now < saved.expires
      ) {
        pending.push(() => {
          for (const entry of saved.rows) entries.push(entry);
        });
        routes.set(identity, saved);
        continue;
      }
      if (listingKey !== undefined) accountKeys.push(listingKey);
      pending.push(() => {
        const start = entries.length;
        let expires =
          approval?.authority.kind === 'policy' ? approval.authority.expiresAt : Infinity;
        const account =
          listingKey === undefined || !headers.has(listingKey)
            ? undefined
            : observations.load(listingKey);
        const prices = key?.modelPrices?.(db, now);
        const accountById = new Map(account?.models.map((model) => [model.id, model]));
        const localProfile = routeProfiles(definition, routeId);
        const activeProfile =
          published === undefined ? localProfile : routeProfiles(published, routeId);
        for (const model of models.values()) {
          const declared = localModels.get(routeId)?.get(model.id);
          for (const at of [model.retires_at, declared?.retires_at]) {
            if (at !== undefined && Date.parse(at) > now)
              expires = Math.min(expires, Date.parse(at));
          }
          const profile = localProfile(model.id);
          const publishedProfile = published === undefined ? profile : activeProfile(model.id);
          const qualified =
            (publishedProfile?.protocol === 'openai-chat' ||
              publishedProfile?.protocol === 'openai-responses') &&
            model.kind === 'chat';
          const observed = accountById.get(model.id);
          const retired =
            isProviderModelRetired(model, now) ||
            (declared !== undefined && isProviderModelRetired(declared, now));
          const pricing = !qualified || retired ? undefined : prices?.(model.id);
          if (pricing?.recheckAt !== undefined) expires = Math.min(expires, pricing.recheckAt);
          const needsCatalogUpdate =
            routeChanged ||
            (published !== undefined &&
              (catalogRequiresModelReview(model, declared) ||
                !catalogProfilesMatch(definition, published, routeId, model.id)));
          const attempt =
            key?.catalogToolQualification === true &&
            packagedChat(published) &&
            qualified &&
            !needsCatalogUpdate;
          const roundTrip =
            catalog?.hasToolQualification?.(
              catalogDeploymentId(definition.id, routeId, model.id),
            ) === true;
          const toolEvidence =
            key?.catalogToolQualification === true
              ? catalogModelTools(
                  definition,
                  published,
                  declared,
                  model,
                  routeId,
                  now,
                  roundTrip,
                  attempt,
                )
              : declared?.capabilities?.tools;
          const facts = attempt ? bundledFeatures(definition.id, routeId, model.id) : undefined;
          const local = declared && profile ? chatControls(declared, profile, facts) : undefined;
          const active = publishedProfile
            ? chatControls(model, publishedProfile, facts).model
            : model;
          const approvedTiers =
            profile === undefined || declared === undefined
              ? []
              : reviewedModelEffortTiers(declared, profile, facts);
          const decision = evaluateModelOperation({
            provider: definition.id,
            route: routeId,
            model: attempt ? tryStreaming(active) : model,
            now,
            consumer: 'chat',
            installed: {
              consumer: 'chat',
              activation: 'existing',
              protocol: profile?.protocol ?? publishedProfile?.protocol,
              qualified,
              ...(facts ? { boundedChatOutput: true as const } : {}),
              effortTiers: approvedTiers,
              tools: toolEvidence,
              vision: false, // The interactive composer currently sends text.
            },
            target: {
              kind: 'reviewed',
              declared: attempt && local ? tryStreaming(local.model) : declared,
              profile: local?.profile ?? profile,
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
                  : reviewedModelEffortTiers(model, publishedProfile, facts),
            },
            connection:
              key !== undefined
                ? 'connected'
                : listingKey === undefined
                  ? 'missing'
                  : 'listing-only',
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
            displayName: display(model.name ?? model.id),
            ...(cache === undefined || listingKey === undefined ? {} : { connectionRevision }),
            ...(cache === undefined || profile === undefined ? {} : { protocol: profile.protocol }),
            ...(cache === undefined || pricing?.rateRevision === undefined
              ? {}
              : { rateRevision: pricing.rateRevision }),
            ...(model.alias === undefined ? {} : { alias: model.alias }),
            ...(context === undefined ? {} : { contextWindowTokens: context }),
            ...(output === undefined ? {} : { maxOutputTokens: output }),
            ...(connectionStatus === undefined ? {} : { connectionStatus }),
            pricingSource: 'none',
            priceKnown: decision.price.known,
            ...(needsCreditReview ? { creditVerificationRequired: true as const } : {}),
            ...(pricing === undefined
              ? {}
              : {
                  effectiveRateLabel: pricing.label,
                  priceKind: pricing.kind,
                  verifiedUsd: qualifiesForUsdChatCap(pricing),
                  ...(pricing.schedule ? { schedule: pricing.schedule } : {}),
                }),
            ...(pricing?.effectiveFrom === undefined
              ? {}
              : { rateEffectiveFrom: pricing.effectiveFrom }),
            ...(pricing?.source === undefined ? {} : { routePriceSource: pricing.source }),
            features,
            ...(facts ? { providerFeatures: facts } : {}),
            ...(attempt &&
            (declared?.capabilities?.streaming !== true ||
              declared.limits?.context_tokens === undefined ||
              declared.limits.max_output_tokens === undefined)
              ? { independentAttempt: true }
              : {}),
            ...(attempt && streaming === true && model.capabilities?.streaming !== true
              ? { streamAttempt: true }
              : {}),
            ...(attempt && tools === true && !roundTrip ? { toolAttempt: true } : {}),
            ...(tools === true && roundTrip && key?.catalogToolQualification === true
              ? { toolsQualified: true }
              : {}),
            connectionCapabilities: {
              streaming,
              tools,
              reasoning,
              ...(tools === true &&
              declared?.capabilities?.tools === true &&
              declared.capabilities.parallel_tools === true &&
              model.capabilities?.parallel_tools === true &&
              profile?.compat.parallel_tools === 'boolean'
                ? { parallelToolCalls: true as const }
                : {}),
            },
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
        if (
          reusable &&
          entries.length <= 12_000 &&
          approval?.authority.kind !== 'policy' &&
          (ordinary || key?.modelPrices === undefined)
        )
          routes.set(identity, {
            revision: stamp,
            published,
            qualification: catalog?.hasToolQualification,
            expires,
            rows: entries.slice(start),
          });
      });
    }
  }
  const headers = observations.headers(accountKeys);
  for (const append of pending) append();
  if (reusable) {
    if (
      entries.length <= 12_000 &&
      drafts.length <= 512 &&
      drafts.reduce((count, row) => count + (row.draft.definition.models?.length ?? 0), 0) <= 12_000
    )
      cache.snapshot = { revision, readAt: now, drafts, routes };
    else delete cache.snapshot;
  }
  return entries;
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
