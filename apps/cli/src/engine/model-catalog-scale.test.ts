import { createClient, runMigrations } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { it, expect } from 'vitest';
import type { ReviewedRouteInspection } from '../providers/reviewed-model-resolver.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { createModelCatalogPort } from './model-catalog-port.js';

// Keep the workload identical on each revision. The local benchmark expands the
// correctness case to the 300-provider distribution in provider-model-evidence.md.
const dense = process.env['RELAVIUM_CATALOG_BENCH'] === '1';
it(
  'preserves every repeated upstream id across sparse and approved catalogs',
  async () => {
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const now = () => Date.UTC(2026, 11, 12, 9);
      const drafts = createProviderDraftStore(client.db, now);
      const approved = new Map<string, ReviewedRouteInspection>();
      const port = createModelCatalogPort({
        db: client.db,
        now,
        uuid: () => 'unused',
        providers: {
          hasKey: () => false,
          keyFor: () => {
            throw new Error('Unexpected credential lookup');
          },
          resolveProvider: () => undefined,
          inspectReviewedRoute: (id) => approved.get(id),
        },
      });
      const expected = new Set<string>();
      const count = dense ? 300 : 3;
      for (let i = 0; i < count; i++) {
        const id = 'fixture-' + i;
        const models = Array.from({ length: i < count / 3 ? 34 : 33 }, (_, index) => {
          const model = 'Model/' + index;
          expected.add(id + '/' + model);
          return {
            id: model,
            kind: 'chat',
            capabilities: { streaming: true },
            limits: { context_tokens: 8192, max_output_tokens: 1024 },
          };
        });
        const result = drafts.stage({
          schema_version: 1,
          id,
          name: 'Fixture ' + i,
          protocol: 'openai-chat',
          base_url: 'https://' + id + '.example.org/v1',
          auth: { mode: 'bearer' },
          models,
        });
        expect(result.kind).toBe('created');
      }
      function sample<T extends readonly unknown[]>(name: string, read: () => T): T {
        if (!dense) return read();
        for (let i = 0; i < 3; i++) read();
        const values = Array.from({ length: 30 }, () => {
          const start = performance.now();
          read();
          return performance.now() - start;
        }).sort((a, b) => a - b);
        process.stdout.write(
          JSON.stringify({ name, unit: 'ms', p50: values[14], p95: values[28] }) + '\n',
        );
        return read();
      }
      expect(sample('draft-connected', () => port.load('connected').entries)).toHaveLength(0);
      const all = sample('draft-all', () => port.load().entries);
      expect(all.filter((entry) => entry.provider.startsWith('fixture-'))).toHaveLength(
        expected.size,
      );
      for (const { draft } of drafts.list('all')) {
        const provider = draft.definition.id;
        const route = prepareProviderRouteReview(draft.definition, 'default');
        if (route === undefined) throw new Error('Expected fixture route');
        const facts = {
          routeKey: route.routeKey,
          definitionSha256: draft.definitionSha256,
          draftRevision: draft.revision,
        };
        const result = await drafts.approveRoute({
          ...facts,
          provider,
          route: 'default',
          expectedApprovalRevision: null,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        });
        const providerUuid = drafts.inspect(provider)?.providerUuid;
        if (result.kind !== 'approved' || providerUuid === undefined)
          throw new Error('Missing fixture approval');
        approved.set(provider, {
          ...facts,
          providerUuid,
          approvalRevision: result.approval.revision,
          routeId: 'default',
          bindingRevision: 1,
        });
      }
      expect(sample('approved-list', () => drafts.list('approved'))).toHaveLength(count);
      const rows = sample('approved-connected', () => port.load('connected').entries);
      expect(rows).toHaveLength(expected.size);
      expect(new Set(rows.map((entry) => entry.provider + '/' + entry.modelId))).toEqual(expected);
    } finally {
      client.sqlite.close();
    }
  },
  dense ? 180_000 : 10_000,
);
