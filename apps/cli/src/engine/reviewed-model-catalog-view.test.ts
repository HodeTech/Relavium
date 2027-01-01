import {
  createClient,
  createProviderObservationStore,
  createRoutePriceOverrideStore,
  runMigrations,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { reviewedModelRateReader } from '../providers/route-spending.js';
import { PROVIDER_ROUTE_DEADLINE_MS } from '../providers/route-transport.js';
import {
  providerRouteCoordinates,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { expect, it, vi } from 'vitest';

import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { readReviewedModelChoices } from './reviewed-model-catalog-view.js';
import type { PublishedModelRoster } from './published-model-roster.js';

const model = {
  id: 'Vendor/Exact',
  kind: 'chat',
  capabilities: { streaming: true, tools: false },
  limits: { context_tokens: 8192, max_output_tokens: 2048 },
} as const;
const definition: ProviderDefinitionV1 = {
  schema_version: 1,
  id: 'fixture-provider',
  name: 'Fixture provider',
  protocol: 'openai-chat',
  auth: { mode: 'bearer' },
  base_url: 'https://fixture.example.test/v1',
  models: [model],
};
const roster = (definitions: readonly ProviderDefinitionV1[]): PublishedModelRoster => ({
  definitions,
  catalogProviderIds: new Set([definition.id]),
  hasToolQualification: () => true,
});

it.each(['operator', 'catalog'] as const)(
  'projects a stored %s registration without borrowing another recipient’s facts',
  async (origin) => {
    const { db, sqlite } = createClient(':memory:');
    try {
      runMigrations(db);
      const drafts = createProviderDraftStore(db, () => 100);
      const staged = drafts.stage(
        definition,
        origin === 'catalog' ? { catalogManaged: true } : undefined,
      );
      const route = prepareProviderRouteReview(definition, 'default');
      if (staged.kind !== 'created' || route === undefined)
        throw new Error('Missing fixture route.');
      const facts = {
        routeKey: route.routeKey,
        definitionSha256: staged.draft.definitionSha256,
        draftRevision: staged.draft.revision,
      };
      const approval = await drafts.approveRoute({
        ...facts,
        provider: definition.id,
        route: 'default',
        expectedApprovalRevision: null,
        authority: { kind: 'interactive', credentialSource: 'keychain' },
      });
      const providerUuid = drafts.inspect(definition.id)?.providerUuid;
      if (approval.kind !== 'approved' || providerUuid === undefined)
        throw new Error('Missing fixture approval.');
      const key = {
        providerUuid,
        approvalRevision: approval.approval.revision,
        routeId: 'default',
        bindingRevision: 1,
      };
      let bindingRevision = 1;
      const inspectReviewedRoute = vi.fn(() => ({
        ...key,
        ...facts,
        bindingRevision,
        catalogToolQualification: origin === 'catalog',
        modelPrices: () => () => ({
          selectable: true,
          kind: 'metered' as const,
          unit: 'USD',
          source: 'operator' as const,
          label: 'Fixture rate',
        }),
      }));
      const read = (catalog?: PublishedModelRoster) =>
        readReviewedModelChoices(db, { inspectReviewedRoute }, 110, true, catalog, true);
      const account = createProviderObservationStore(db);
      const current = () => undefined;
      const start = account.start(key, current);
      account.record(
        key,
        {
          start,
          status: 'complete',
          checkedAt: 105,
          models: [
            {
              id: model.id,
              contextTokens: 2048,
              maxOutputTokens: 256,
              capabilities: { tools: true },
            },
            { id: 'Unpublished', capabilities: { tools: true } },
          ],
        },
        current,
      );
      const matching: PublishedModelRoster = {
        ...(origin === 'operator'
          ? { definitions: [], catalogProviderIds: new Set<string>() }
          : roster([definition])),
        packaged: true,
      };
      expect(read(matching)).toMatchObject([
        {
          modelId: model.id,
          available: true,
          accountListing: 'listed',
          contextWindowTokens: 2048,
          maxOutputTokens: 256,
          priceKnown: true,
          routePriceSource: 'operator',
          connectionCapabilities: { tools: false },
          deployment: { routeKey: route.routeKey, model: model.id },
        },
      ]);
      const cache = {};
      const pricing = vi.fn(() => true);
      const cached = (catalog = matching, at = 110) =>
        readReviewedModelChoices(
          db,
          {
            inspectReviewedRoute,
            inspectReviewedInventory: () => inspectReviewedRoute,
          },
          at,
          true,
          catalog,
          pricing,
          cache,
        )[0];
      const first = cached();
      expect(first?.accountListing).toBe('listed');
      expect(cached()).toBe(first);
      expect(pricing).toHaveBeenCalledTimes(2);
      pricing.mockReturnValueOnce(false);
      const changedPolicy = cached();
      expect(changedPolicy).toBeDefined();
      expect(changedPolicy).not.toBe(first);
      const restored = cached();
      expect(restored).not.toBe(changedPolicy);
      expect(cached()).toBe(restored);
      expect(cached(matching, 109)).not.toBe(restored);
      bindingRevision++;
      expect(cached()?.accountListing).toBeUndefined();
      bindingRevision--;
      expect(cached()?.accountListing).toBe('listed');
      if (origin === 'catalog') {
        const changed = roster([{ ...definition, models: [{ ...model, id: 'Added' }] }]);
        expect(cached(changed)?.modelId).toBe('Added');
        expect(cached()?.modelId).toBe(model.id);
      }
      if (origin === 'operator') {
        const coordinates = providerRouteCoordinates(definition, 'default');
        if (!coordinates) throw new Error('Missing coordinates');
        const from = '2026-12-10T00:00:00Z';
        const until = '2026-12-11T00:00:00Z';
        createRoutePriceOverrideStore(db).replace(
          {
            providerUuid,
            provider: definition.id,
            route: 'default',
            model: model.id,
            routeKey: route.routeKey,
            approvalRevision: key.approvalRevision,
            bindingRevision: 1,
          },
          {
            provider: definition.id,
            route: 'default',
            model: model.id,
            unit: 'USD',
            scale: 8,
            effectiveFrom: from,
            effectiveUntil: until,
            evidenceRef: 'manual',
            contextTiers: [],
            rates: [
              { meter: 'input_tokens', quantityUnit: 'tokens', amount: '0.5', per: 1000000 },
              { meter: 'output_tokens', quantityUnit: 'tokens', amount: '2', per: 1000000 },
            ],
          },
          undefined,
          100,
          () => undefined,
        );
        const actual = () => ({
          ...inspectReviewedRoute(),
          modelPrices: (database: typeof db, at: number) =>
            reviewedModelRateReader(
              {
                providerUuid,
                definition,
                definitionSha256: facts.definitionSha256,
                route: coordinates,
                routeKey: route.routeKey,
                catalogManaged: false,
                approvalRevision: key.approvalRevision,
                keyBindingRevision: 1,
                credentialSource: 'keychain',
                operation: 'generate',
              },
              database,
              '/offline',
              at,
            ),
        });
        const retained = {};
        const at = (now: number) =>
          readReviewedModelChoices(
            db,
            { inspectReviewedRoute: actual, inspectReviewedInventory: () => actual },
            now,
            true,
            matching,
            pricing,
            retained,
          )[0];
        const start = Date.parse(from),
          end = Date.parse(until);
        const cutoff = end - 30000 - PROVIDER_ROUTE_DEADLINE_MS;
        const writes = () => sqlite.prepare('SELECT total_changes() AS count').get();
        const before = writes();
        expect(at(start - 1)).toMatchObject({ available: false, priceKnown: false });
        pricing.mockReturnValueOnce(false);
        expect(at(start - 1)).toMatchObject({ available: true, priceKnown: false });
        expect(at(start - 1)).toMatchObject({ available: false, priceKnown: false });
        const active = at(start);
        expect(active).toMatchObject({
          available: true,
          priceKnown: true,
          routePriceSource: 'operator',
        });
        expect(at(cutoff - 1)).toBe(active);
        expect(at(cutoff)).toMatchObject({ available: false, priceKnown: false });
        expect(at(end)).toMatchObject({ available: false, priceKnown: false });
        expect(at(start)).toMatchObject({ available: true, priceKnown: true });
        expect(writes()).toEqual(before);
      }
      const empty = account.start(key, current);
      account.record(
        key,
        { start: empty, status: 'complete', checkedAt: 106, models: [] },
        current,
      );
      expect(read(matching)).toMatchObject([
        { accountListing: 'not-listed', available: origin === 'operator' },
      ]);

      expect(cached()?.accountListing).toBe('not-listed');
      inspectReviewedRoute.mockClear();
      const other = {
        ...definition,
        base_url: 'https://elsewhere.example.test/v1',
        models: [{ ...model, id: 'Other' }],
      };
      if (origin === 'operator') {
        expect(read(roster([other]))).toMatchObject([
          {
            available: true,
            modelId: model.id,
            routePriceSource: 'operator',
            accountListing: 'not-listed',
          },
        ]);
        inspectReviewedRoute.mockClear();
      }
      const conflict = read(roster([origin === 'operator' ? definition : other]));
      expect(conflict).toMatchObject([
        {
          available: false,
          connectionStatus: origin === 'operator' ? 'origin_conflict' : 'catalog_update',
          priceKnown: false,
          modelId: origin === 'operator' ? model.id : 'Other',
        },
      ]);
      expect(conflict[0]?.deployment).toBeUndefined();
      expect(conflict[0]?.accountListing).toBeUndefined();
      expect(inspectReviewedRoute).not.toHaveBeenCalled();
      if (origin === 'catalog') expect(read(roster([]))).toEqual([]);
      else {
        expect(read(roster([]))).toMatchObject([{ modelId: model.id, available: false }]);
        const unavailable: PublishedModelRoster = {
          definitions: [],
          catalogProviderIds: new Set(),
          unavailable: true,
        };
        sqlite.exec('DROP TABLE signed_catalog_heads');
        expect(cached(unavailable)?.modelId).toBe(model.id);
      }
    } finally {
      sqlite.close();
    }
  },
);
