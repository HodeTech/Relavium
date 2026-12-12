import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
} from '@relavium/shared/provider-definition';
import { describe, expect, it } from 'vitest';
import { createClient, runMigrations } from './client.js';
import { createProviderDraftStore, ProviderDraftStorageError } from './provider-draft-store.js';
import { createProviderStore } from './provider-store.js';
import { providerDefinitionDrafts, providerRouteApprovals } from './schema.js';

const proposal = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  auth: { mode: 'bearer' },
};
const now = () => Date.UTC(2026, 11, 6);

async function withRegistry<T>(
  work: (
    first: ReturnType<typeof createClient>,
    second: ReturnType<typeof createClient>,
  ) => T | Promise<T>,
): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), 'relavium-drafts-'));
  const path = join(root, 'history.db');
  const first = createClient(path);
  const second = createClient(path);
  try {
    runMigrations(first.db);
    return await work(first, second);
  } finally {
    first.sqlite.close();
    second.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe('provider draft registry', () => {
  it('keeps catalog provenance when the local definition is revised or reopened', async () => {
    await withRegistry(async (left, right) => {
      const first = createProviderDraftStore(left.db, now);
      const second = createProviderDraftStore(right.db, now);
      const catalog = second.stage(proposal, { catalogManaged: true });
      if (catalog.kind !== 'created') throw new Error('Expected the catalog draft.');
      expect(first.catalogManagedIds()).toEqual([proposal.id]);
      const revision = { ...proposal, name: 'Catalog revision' };
      await expect(
        first.replace(revision, catalog.draft, { verifyRegistry: () => true }),
      ).resolves.toEqual({ kind: 'conflict' });
      await expect(
        first.replace(revision, catalog.draft, {
          verifyRegistry: () => true,
          catalogManaged: true,
        }),
      ).resolves.toMatchObject({ kind: 'updated', draft: { catalogManaged: true, revision: 2 } });
      expect(second.get(proposal.id)?.catalogManaged).toBe(true);
    });
  });

  it('never transfers a private registration on an identical publication or an older installer write', async () => {
    await withRegistry((left, right) => {
      const first = createProviderDraftStore(left.db, now);
      const reopened = createProviderDraftStore(right.db, now);
      expect(first.stage(proposal)).toMatchObject({
        kind: 'created',
        draft: { origin: 'operator' },
      });
      expect(reopened.stage(proposal, { catalogManaged: true })).toEqual({ kind: 'conflict' });
      left.sqlite.exec('UPDATE provider_definition_drafts SET catalog_managed=1');
      expect(reopened.get(proposal.id)).toMatchObject({
        origin: 'operator',
        catalogManaged: false,
      });
      left.sqlite.exec(
        'UPDATE provider_definition_drafts SET catalog_managed=0, revision=revision+1',
      );
      expect(reopened.get(proposal.id)).toMatchObject({ origin: 'legacy', catalogManaged: false });
    });
  });

  it('retains a proven private recipient across publication without allowing a transfer', async () => {
    await withRegistry(async (left, right) => {
      const store = createProviderDraftStore(left.db, now);
      const staged = store.stage(proposal);
      if (staged.kind !== 'created') throw new Error('Missing draft');
      left.sqlite.prepare('INSERT INTO signed_catalog_provider_ids VALUES (?)').run(proposal.id);
      const reopened = createProviderDraftStore(right.db, now);
      expect(reopened.inspect(proposal.id)?.catalogConflict).toBeUndefined();
      const guards = { verifyRegistry: () => true };
      expect(
        await reopened.replace(
          { ...proposal, base_url: 'https://public.example.org/v1' },
          staged.draft,
          guards,
        ),
      ).toEqual({ kind: 'conflict' });
      expect(
        await reopened.replace({ ...proposal, name: 'New name' }, staged.draft, guards),
      ).toMatchObject({ kind: 'updated', draft: { origin: 'operator' } });
      left.sqlite.exec('DELETE FROM provider_draft_origins');
      expect(reopened.inspect(proposal.id)?.catalogConflict).toBe(true);
    });
  });

  it('keeps the older ownership bit restrictive until a fresh reviewed revision', async () => {
    await withRegistry(async (left, right) => {
      const first = createProviderDraftStore(left.db, now);
      const reopened = createProviderDraftStore(right.db, now);
      first.stage(proposal);
      left.sqlite.exec(
        'DELETE FROM provider_draft_origins; UPDATE provider_definition_drafts SET catalog_managed=1',
      );
      const snapshot = reopened.inspect(proposal.id);
      expect(snapshot).toMatchObject({
        catalogConflict: true,
        draft: { origin: 'legacy', catalogManaged: true },
      });
      if (!snapshot) throw new Error('Missing draft');
      expect(first.stage(proposal, { catalogManaged: true })).toEqual({ kind: 'conflict' });
      expect(first.stage(proposal)).toEqual({ kind: 'conflict' });
      expect(
        await first.replace(proposal, snapshot.draft, {
          catalogManaged: true,
          verifyRegistry: () => true,
        }),
      ).toMatchObject({ kind: 'updated', draft: { revision: 2, origin: 'catalog' } });
      expect(reopened.inspect(proposal.id)?.catalogConflict).toBeUndefined();
      expect(reopened.get(proposal.id)?.origin).toBe('catalog');
    });
  });

  it('refuses an invalid legacy ownership bit instead of decoding it as operator control', async () => {
    await withRegistry((left) => {
      const store = createProviderDraftStore(left.db, now);
      store.stage(proposal);
      left.sqlite.exec(
        'DELETE FROM provider_draft_origins; UPDATE provider_definition_drafts SET catalog_managed=2',
      );
      expect(() => store.inspect(proposal.id)).toThrow(ProviderDraftStorageError);
      expect(() => store.catalogManagedIds()).toThrow(ProviderDraftStorageError);
    });
  });

  it('can inspect a registry before the catalog provenance migration runs', async () => {
    await withRegistry((left, right) => {
      const writer = createProviderDraftStore(left.db, now);
      expect(writer.stage(proposal).kind).toBe('created');
      left.sqlite.exec(`
        DROP TABLE signed_catalog_provider_ids;
        ALTER TABLE signed_catalog_receipts DROP COLUMN provider_scope_recorded;
        ALTER TABLE provider_discovery_refreshes DROP COLUMN last_complete_finished_at;
        ALTER TABLE provider_definition_drafts DROP COLUMN catalog_managed;
      `);
      left.sqlite.exec(
        readFileSync(
          new URL('../../../tools/test-support/rewind-selection-migration.sql', import.meta.url),
          'utf8',
        ),
      );
      left.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796662884437');
      const reader = createProviderDraftStore(right.db, now);
      expect(reader.get(proposal.id)).toMatchObject({ catalogManaged: false });
      expect(reader.list()).toHaveLength(1);
      expect(reader.catalogManagedIds()).toEqual([]);
      runMigrations(left.db);
      expect(writer.stage(proposal, { catalogManaged: true }).kind).toBe('conflict');
      expect(reader.get(proposal.id)?.origin).toBe('legacy');
      expect(reader.catalogManagedIds()).toEqual([]);
    });
  });

  it('keeps one canonical draft across two database connections without changing the active provider store', async () => {
    await withRegistry((left, right) => {
      const first = createProviderDraftStore(left.db, now);
      const second = createProviderDraftStore(right.db, now);
      const registered = createProviderStore(right.db, { uuid: () => 'legacy-id', now });
      const original = first.stage(proposal);
      expect(original).toMatchObject({
        kind: 'created',
        draft: { definition: proposal, revision: 1 },
      });
      expect(second.stage(proposal)).toMatchObject({ kind: 'unchanged' });
      expect(second.stage({ ...proposal, base_url: 'https://api.example.com/different' })).toEqual({
        kind: 'conflict',
      });
      expect(first.get(proposal.id)?.definition).toEqual(proposal);
      expect(registered.get(proposal.id)).toBeUndefined();
    });
  });

  it('rechecks registry identity under the acquired lock after a contended edit', async () => {
    await withRegistry(async (left, right) => {
      right.sqlite.pragma('busy_timeout = 0');
      const first = createProviderDraftStore(left.db, now);
      const second = createProviderDraftStore(right.db, now);
      const original = first.stage(proposal);
      if (original.kind !== 'created') throw new Error('Expected a saved draft.');
      let current = true;
      let delays = 0;
      left.sqlite.exec('BEGIN IMMEDIATE');
      try {
        const revised = { ...proposal, name: 'Revised provider' };
        const change = await second.replace(revised, original.draft, {
          verifyRegistry: () => current,
          sleep: () => {
            delays += 1;
            current = false;
            left.sqlite.exec('ROLLBACK');
            return Promise.resolve();
          },
        });
        expect(change).toEqual({ kind: 'registry_changed' });
        expect(delays).toBe(1);
        expect(first.get(proposal.id)).toEqual(original.draft);
      } finally {
        if (left.sqlite.inTransaction) left.sqlite.exec('ROLLBACK');
      }
    });
  });

  it('reserves built-in and historical provider IDs and preserves legacy rows', async () => {
    await withRegistry((left, right) => {
      const registered = createProviderStore(left.db, { uuid: () => 'legacy-id', now });
      const legacy = registered.upsert({
        name: proposal.id,
        displayName: 'Legacy',
        baseUrl: 'https://old.example.com/v1',
      });
      const staged = createProviderDraftStore(right.db, now);
      expect(staged.stage({ ...proposal, id: 'openai' })).toEqual({ kind: 'reserved_id' });
      expect(staged.stage(proposal)).toEqual({ kind: 'legacy_provider' });
      expect(staged.get(proposal.id)).toBeUndefined();
      expect(registered.get(proposal.id)).toEqual(legacy);
    });
  });

  it.each([
    ['digest', { definitionSha256: '0'.repeat(64) }],
    ['timestamp', { createdAt: 8_640_000_000_000_001 }],
    ['definition size', { definitionJson: ' '.repeat(1024 * 1024 + 1) }],
  ])('refuses a corrupt saved %s on both read and retry', async (_field, damaged) => {
    await withRegistry((left, right) => {
      const first = createProviderDraftStore(left.db, now);
      first.stage(proposal);
      right.db.update(providerDefinitionDrafts).set(damaged).run();
      expect(() => first.get(proposal.id)).toThrow(ProviderDraftStorageError);
      expect(() => first.stage(proposal)).toThrow(ProviderDraftStorageError);
    });
  });

  it('binds an approval to the exact draft and prior route revision across two connections', async () => {
    await withRegistry(async (left, right) => {
      const first = createProviderDraftStore(left.db, now);
      const second = createProviderDraftStore(right.db, now);
      const staged = first.stage(proposal);
      if (staged.kind !== 'created') throw new Error('Expected an imported draft.');
      expect(first.list('approved')).toEqual([]);
      const coordinates = providerRouteCoordinates(staged.draft.definition, 'default');
      if (coordinates === undefined) throw new Error('Expected a proposed route.');
      const routeKey = createHash('sha256')
        .update(JSON.stringify(providerRouteIdentity(coordinates)))
        .digest('hex');
      const candidate = {
        provider: proposal.id,
        route: 'default',
        routeKey,
        definitionSha256: staged.draft.definitionSha256,
        draftRevision: 1,
        expectedApprovalRevision: null,
        authority: { kind: 'interactive', credentialSource: 'keychain' },
      };
      expect(await first.approveRoute({ ...candidate, routeKey: 'a'.repeat(64) })).toEqual({
        kind: 'invalid_approval',
      });
      expect(await first.approveRoute({ ...candidate, draftRevision: 2 })).toEqual({
        kind: 'stale',
      });
      expect(first.inspect(proposal.id)?.providerUuid).toBeUndefined();
      expect(await first.approveRoute(candidate)).toMatchObject({
        kind: 'approved',
        approval: { revision: 1 },
      });
      const providerUuid = first.inspect(proposal.id)?.providerUuid;
      expect(providerUuid).toMatch(/^[0-9a-f-]{36}$/u);
      expect(second.inspect(proposal.id, 'default')?.providerUuid).toBe(providerUuid);
      expect(await second.approveRoute(candidate)).toEqual({ kind: 'stale' });
      expect(
        await second.approveRoute({ ...candidate, expectedApprovalRevision: 1 }),
      ).toMatchObject({
        kind: 'unchanged',
        approval: { revision: 1 },
      });
      expect(
        await second.approveRoute({
          ...candidate,
          expectedApprovalRevision: 1,
          authority: { kind: 'interactive', credentialSource: 'environment' },
        }),
      ).toMatchObject({ kind: 'approved', approval: { revision: 2 } });
      expect(left.db.select().from(providerRouteApprovals).all()).toHaveLength(2);
      expect(first.inspect(proposal.id, 'default')?.providerUuid).toBe(providerUuid);
      expect(first.inspect(proposal.id, 'default')?.approval).toMatchObject({
        revision: 2,
        authority: { credentialSource: 'environment' },
      });
      const [listed] = second.list();
      const local = first.projectionRevision();
      const peer = second.projectionRevision();
      expect(listed?.providerUuid).toBe(providerUuid);
      expect(second.list('approved')).toEqual([listed]);
      expect(first.stage({ ...proposal, id: 'unapproved-provider' }).kind).toBe('created');
      expect(first.projectionRevision()).not.toBe(local);
      expect(second.projectionRevision()).not.toBe(peer);
      expect(second.list()).toHaveLength(2);
      expect(second.list('approved')).toEqual([listed]);
      expect(listed?.draft).toEqual(staged.draft);
      expect(listed?.approvals.get('default')).toMatchObject({ revision: 2 });
      expect(
        createProviderStore(left.db, { uuid: () => 'legacy-id', now }).get(proposal.id),
      ).toBeUndefined();
      for (const damaged of [
        { authorityJson: '{"credentialSource":"none","kind":"interactive"}' },
        { draftRevision: 2 },
        { definitionSha256: 'b'.repeat(64) },
      ]) {
        right.db
          .update(providerRouteApprovals)
          .set({
            authorityJson: '{"credentialSource":"environment","kind":"interactive"}',
            draftRevision: 1,
            definitionSha256: staged.draft.definitionSha256,
            ...damaged,
          })
          .run();
        expect(() => first.inspect(proposal.id, 'default')).toThrow(ProviderDraftStorageError);
        expect(() => first.list()).toThrow(ProviderDraftStorageError);
        await expect(
          first.approveRoute({ ...candidate, expectedApprovalRevision: 2 }),
        ).rejects.toThrow(ProviderDraftStorageError);
      }
    });
  });

  it('assigns one stable local identity when a pre-migration approval is reconfirmed', async () => {
    await withRegistry(async (first, second) => {
      first.sqlite.exec('DROP TABLE operator_provider_lifecycle');
      first.sqlite.exec('DROP TABLE project_chat_model_defaults');
      first.sqlite.exec('DROP TABLE model_picker_preferences');
      first.sqlite.exec('DROP TABLE route_unpriced_grants');
      first.sqlite.exec('DROP TABLE catalog_price_history');
      first.sqlite.exec('DROP TABLE catalog_price_admissions');
      first.sqlite.exec('DROP TABLE route_price_overrides');
      first.sqlite.exec('DROP TABLE route_spend_attempts');
      first.sqlite.exec('DROP TABLE signed_catalog_provider_ids');
      first.sqlite.exec('DROP TABLE signed_catalog_withdrawals');
      first.sqlite.exec('DROP TABLE catalog_retry_windows');
      first.sqlite.exec('DROP TABLE signed_catalog_heads');
      first.sqlite.exec('DROP TABLE signed_catalog_receipts');
      first.sqlite.exec('DROP TABLE signed_catalog_key_sets');
      first.sqlite.exec('DROP TABLE provider_model_observations');
      first.sqlite.exec('DROP TABLE provider_discovery_refreshes');
      first.sqlite.exec('DROP TABLE operator_provider_identities');
      first.sqlite.exec('ALTER TABLE provider_definition_drafts DROP COLUMN catalog_managed');
      first.sqlite.exec(
        readFileSync(
          new URL('../../../tools/test-support/rewind-selection-migration.sql', import.meta.url),
          'utf8',
        ),
      );
      first.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796606916883');
      const store = createProviderDraftStore(first.db, now);
      const staged = store.stage(proposal);
      if (staged.kind !== 'created') throw new Error('Expected a staged draft.');
      const coordinates = providerRouteCoordinates(staged.draft.definition, 'default');
      if (coordinates === undefined) throw new Error('Expected a proposed route.');
      const candidate = {
        provider: proposal.id,
        route: 'default',
        routeKey: createHash('sha256')
          .update(JSON.stringify(providerRouteIdentity(coordinates)))
          .digest('hex'),
        draftRevision: 1,
        definitionSha256: staged.draft.definitionSha256,
        expectedApprovalRevision: null,
        authority: { kind: 'interactive', credentialSource: 'keychain' },
      };

      // This is the approval row a pre-0035 writer could have published.
      first.db
        .insert(providerRouteApprovals)
        .values({
          providerId: proposal.id,
          routeId: candidate.route,
          routeKey: candidate.routeKey,
          draftRevision: candidate.draftRevision,
          definitionSha256: candidate.definitionSha256,
          revision: 1,
          authorityJson: '{"credentialSource":"keychain","kind":"interactive"}',
          approvedAt: now(),
        })
        .run();
      expect(store.inspect(proposal.id)?.providerUuid).toBeUndefined();
      expect(await store.approveRoute({ ...candidate, expectedApprovalRevision: 1 })).toEqual({
        kind: 'registry_upgrade_required',
      });
      runMigrations(second.db);
      const refreshed = createProviderDraftStore(second.db, now);
      expect(
        await refreshed.approveRoute({ ...candidate, expectedApprovalRevision: 1 }),
      ).toMatchObject({
        kind: 'unchanged',
        approval: { revision: 1 },
      });
      const uuid = store.inspect(proposal.id)?.providerUuid;
      expect(uuid).toMatch(/^[0-9a-f-]{36}$/u);
      expect(refreshed.inspect(proposal.id)?.providerUuid).toBe(uuid);
      second.sqlite.exec('DROP INDEX idx_operator_provider_identities_slug');
      expect(() => store.inspect(proposal.id)).toThrow(ProviderDraftStorageError);
      await expect(
        refreshed.approveRoute({ ...candidate, expectedApprovalRevision: 1 }),
      ).rejects.toThrow(ProviderDraftStorageError);
    });
  });

  it('distinguishes an unmigrated registry from a missing approvals table after migration', async () => {
    await withRegistry((left) => {
      const store = createProviderDraftStore(left.db, now);
      store.stage(proposal);
      left.sqlite.exec('DROP TABLE provider_route_approvals');
      expect(() => store.inspect(proposal.id, 'default')).toThrow(ProviderDraftStorageError);
      left.sqlite.exec(
        readFileSync(
          new URL('../../../tools/test-support/rewind-selection-migration.sql', import.meta.url),
          'utf8',
        ),
      );
      left.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796592989549');
      expect(store.inspect(proposal.id, 'default')?.approval).toBeUndefined();
      left.sqlite.exec('DROP TABLE provider_definition_drafts');
      expect(() => store.inspect(proposal.id, 'default')).toThrow(ProviderDraftStorageError);
    });
  });

  it('leaves no receipt when the command stops while waiting for the writer', async () => {
    await withRegistry(async (left, right) => {
      const store = createProviderDraftStore(left.db, now);
      const staged = store.stage(proposal);
      if (staged.kind !== 'created') throw new Error('Expected an imported draft.');
      const coordinates = providerRouteCoordinates(staged.draft.definition, 'default');
      if (coordinates === undefined) throw new Error('Expected a proposed route.');
      const stopped = new Error('command stopped');
      const command = new AbortController();
      left.sqlite.pragma('busy_timeout = 0');
      right.sqlite.exec('BEGIN IMMEDIATE');
      try {
        await expect(
          store.approveRoute(
            {
              provider: proposal.id,
              route: 'default',
              routeKey: createHash('sha256')
                .update(JSON.stringify(providerRouteIdentity(coordinates)))
                .digest('hex'),
              definitionSha256: staged.draft.definitionSha256,
              draftRevision: 1,
              expectedApprovalRevision: null,
              authority: { kind: 'interactive', credentialSource: 'keychain' },
            },
            {
              assertAdmitting: () => command.signal.throwIfAborted(),
              sleep: () => {
                command.abort(stopped);
                right.sqlite.exec('COMMIT');
                return Promise.resolve();
              },
            },
          ),
        ).rejects.toBe(stopped);
        expect(store.inspect(proposal.id, 'default')?.approval).toBeUndefined();
      } finally {
        if (right.sqlite.inTransaction) right.sqlite.exec('ROLLBACK');
      }
    });
  });

  it.each(['https://[fd12::1]/v1', 'https://relay.internal/v1'])(
    'requires a verified HTTPS intranet grant for %s and preserves a large policy',
    async (base_url) => {
      await withRegistry(async (left, right) => {
        const first = createProviderDraftStore(left.db, now);
        const staged = first.stage({ ...proposal, base_url });
        if (staged.kind !== 'created') throw new Error('Expected private draft.');
        const route = providerRouteCoordinates(staged.draft.definition, 'default');
        if (route === undefined) throw new Error('Missing route.');
        const input = {
          provider: proposal.id,
          route: 'default',
          routeKey: createHash('sha256')
            .update(JSON.stringify(providerRouteIdentity(route)))
            .digest('hex'),
          definitionSha256: staged.draft.definitionSha256,
          draftRevision: 1,
          expectedApprovalRevision: null,
        };
        const policy = {
          kind: 'policy',
          credentialSource: 'keychain',
          policySha256: 'a'.repeat(64),
          operations: ['bind', 'generate'],
          expiresAt: now() + 10_000,
        };
        expect(
          await first.approveRoute({ ...input, authority: policy }, { verifyPolicy: () => true }),
        ).toEqual({ kind: 'invalid_approval' });
        if (base_url.includes('fd12'))
          expect(
            await first.approveRoute(
              { ...input, authority: { ...policy, intranetAddresses: ['fd12::2'] } },
              { verifyPolicy: () => true },
            ),
          ).toEqual({ kind: 'invalid_approval' });
        const authority = {
          ...policy,
          intranetAddresses: Array.from(
            { length: 16 },
            (_, i) => 'fd12:0000:0000:0000:0000:0000:0000:' + String(i + 1).padStart(4, '0'),
          ),
          unpricedGrant: {
            model: 'm'.repeat(512),
            max_input_tokens: 32768,
            max_output_tokens: 4096,
          },
        };
        expect(JSON.stringify(authority).length).toBeGreaterThan(1024);
        expect(await first.approveRoute({ ...input, authority })).toEqual({ kind: 'stale' });
        expect(
          await first.approveRoute({ ...input, authority }, { verifyPolicy: () => true }),
        ).toMatchObject({ kind: 'approved' });
        expect(
          createProviderDraftStore(right.db, now).inspect(proposal.id, 'default')?.approval
            ?.authority,
        ).toEqual(authority);
      });
    },
  );

  it('preserves active bindings and pending mutations through the policy capacity migration', async () => {
    await withRegistry((left) => {
      const store = createProviderDraftStore(left.db, now);
      store.stage(proposal);
      const sql = readFileSync(
        new URL('../drizzle/0058_provider_route_policy_capacity.sql', import.meta.url),
        'utf8',
      );
      left.sqlite
        .exec(`INSERT INTO provider_route_approvals VALUES ('example-ai','default',1,1,'${'a'.repeat(64)}','${'b'.repeat(64)}','{}',1);
       INSERT INTO provider_mutations (id,provider_id,route_id,approval_revision,owner_pid,state,created_at) VALUES ('fixture','example-ai','default',1,1,'writing',1);
       INSERT INTO provider_route_bindings (provider_id,route_id,revision,approval_revision,source,created_at) VALUES ('example-ai','default',1,1,'environment',1);
       BEGIN;`);
      left.sqlite.exec(sql);
      left.sqlite.exec('COMMIT');
      expect(left.sqlite.pragma('foreign_key_check')).toEqual([]);
      expect(left.sqlite.prepare('SELECT * FROM provider_mutations').all()).toMatchObject([
        { id: 'fixture' },
      ]);
      expect(left.sqlite.prepare('SELECT * FROM provider_route_bindings').all()).toMatchObject([
        { source: 'environment' },
      ]);
    });
  });

  it('checks the policy inside the admitted transaction after contention', async () => {
    await withRegistry(async (left, right) => {
      const store = createProviderDraftStore(left.db, now);
      const staged = store.stage(proposal);
      if (staged.kind !== 'created') throw new Error('Expected an imported draft.');
      const coordinates = providerRouteCoordinates(staged.draft.definition, 'default');
      if (coordinates === undefined) throw new Error('Expected a proposed route.');
      const candidate = {
        provider: proposal.id,
        route: 'default',
        routeKey: createHash('sha256')
          .update(JSON.stringify(providerRouteIdentity(coordinates)))
          .digest('hex'),
        definitionSha256: staged.draft.definitionSha256,
        draftRevision: 1,
        expectedApprovalRevision: null,
        authority: {
          kind: 'policy',
          credentialSource: 'keychain',
          policySha256: 'a'.repeat(64),
          operations: ['bind'],
          expiresAt: now() + 10_000,
        },
      };
      expect(await store.approveRoute(candidate)).toEqual({ kind: 'stale' });
      left.sqlite.pragma('busy_timeout = 0');
      right.sqlite.exec('BEGIN IMMEDIATE');
      let policyCurrent = true;
      let recertified = false;
      try {
        const result = await store.approveRoute(candidate, {
          sleep: () => {
            policyCurrent = false;
            right.sqlite.exec('COMMIT');
            return Promise.resolve();
          },
          verifyPolicy: () => {
            expect(left.sqlite.inTransaction).toBe(true);
            recertified = true;
            return policyCurrent;
          },
        });
        expect(recertified).toBe(true);
        expect(result).toEqual({ kind: 'stale' });
        expect(store.inspect(proposal.id, 'default')?.approval).toBeUndefined();
      } finally {
        if (right.sqlite.inTransaction) right.sqlite.exec('ROLLBACK');
      }
    });
  });
});
