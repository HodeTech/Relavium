import { createClient, runMigrations } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { expect, it } from 'vitest';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import {
  readConnectionInventory,
  hasConnectedRoute,
  isSavedConnection,
} from './connection-inventory.js';
import { prepareProviderRouteReview } from './route-preview.js';

it.each(['bundled', 'signed', 'legacy'] as const)(
  'shows %s conflicts as requiring attention even with a current approval',
  async (kind) => {
    const { db, sqlite } = createClient(':memory:');
    try {
      runMigrations(db);
      const fixture = bundledProviderSetup('evren');
      if (!fixture) throw new Error('Missing bundled fixture');
      const definition = kind === 'bundled' ? fixture : { ...fixture, id: 'fixture-example' };
      const drafts = createProviderDraftStore(db);
      const staged = drafts.stage(definition);
      const route = prepareProviderRouteReview(definition, 'default');
      if (staged.kind !== 'created' || !route) throw new Error('Missing draft');
      const approved = await drafts.approveRoute({
        provider: definition.id,
        route: 'default',
        routeKey: route.routeKey,
        draftRevision: staged.draft.revision,
        definitionSha256: staged.draft.definitionSha256,
        expectedApprovalRevision: null,
        authority: { kind: 'interactive', credentialSource: 'keychain' },
      });
      expect(approved.kind).toBe('approved');
      if (kind === 'signed')
        sqlite
          .prepare('INSERT INTO signed_catalog_provider_ids(provider_id) VALUES (?)')
          .run(definition.id);
      if (kind === 'legacy')
        sqlite.exec(
          'DELETE FROM provider_draft_origins; UPDATE provider_definition_drafts SET catalog_managed=1',
        );
      const [entry] = readConnectionInventory(db, Date.now());
      if (!entry) throw new Error('Missing connection');
      expect(entry.routes[0]?.state).toBe(kind === 'legacy' ? 'review_origin' : 'origin_conflict');
      expect(hasConnectedRoute(entry)).toBe(false);
      expect(isSavedConnection(entry)).toBe(true);
    } finally {
      sqlite.close();
    }
  },
);
