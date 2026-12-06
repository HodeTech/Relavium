import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
} from '@relavium/shared/provider-definition';
import { describe, expect, it } from 'vitest';

import { createClient, openExistingRegistryWriter, runMigrations } from './client.js';
import { createProviderDraftStore } from './provider-draft-store.js';
import { createProviderKeyStore, type ProviderKeyTarget } from './provider-key-store.js';

const definition = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  auth: { mode: 'bearer' },
};
const guards = { verifyRegistry: () => true };

async function withKeys(
  run: (
    left: ReturnType<typeof createProviderKeyStore>,
    right: ReturnType<typeof createProviderKeyStore>,
    target: ProviderKeyTarget,
    setup: ReturnType<typeof createClient>,
  ) => Promise<void>,
) {
  const folder = mkdtempSync(join(tmpdir(), 'relavium-key-custody-'));
  const database = join(folder, 'history.db');
  const setup = createClient(database);
  let left: ReturnType<typeof openExistingRegistryWriter> | undefined;
  let right: ReturnType<typeof openExistingRegistryWriter> | undefined;
  try {
    runMigrations(setup.db);
    const drafts = createProviderDraftStore(setup.db);
    const staged = drafts.stage(definition);
    if (staged.kind !== 'created') throw new Error('Expected a saved draft.');
    const coordinates = providerRouteCoordinates(staged.draft.definition, 'default');
    if (coordinates === undefined) throw new Error('Expected a reviewed route.');
    const route = {
      provider: definition.id,
      route: 'default',
      routeKey: createHash('sha256')
        .update(JSON.stringify(providerRouteIdentity(coordinates)))
        .digest('hex'),
      definitionSha256: staged.draft.definitionSha256,
      draftRevision: staged.draft.revision,
    };
    const approved = await drafts.approveRoute({
      ...route,
      expectedApprovalRevision: null,
      authority: { kind: 'interactive', credentialSource: 'keychain' },
    });
    if (approved.kind !== 'approved') throw new Error('Expected an approved route.');
    left = openExistingRegistryWriter(database);
    right = openExistingRegistryWriter(database);
    return await run(
      createProviderKeyStore(left.db),
      createProviderKeyStore(right.db),
      {
        ...route,
        approvalRevision: approved.approval.revision,
        authority: approved.approval.authority,
        expectedBindingRevision: null,
      },
      setup,
    );
  } finally {
    right?.sqlite.close();
    left?.sqlite.close();
    setup.sqlite.close();
    rmSync(folder, { force: true, recursive: true });
  }
}

describe('provider key custody persistence', () => {
  it('permits one writer and never publishes a receipt superseded by another process', async () => {
    await withKeys(async (first, second, target, setup) => {
      const reserved = await first.reserve(target, guards);
      if (reserved.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await second.reserve(target, guards)).toEqual({ kind: 'write_in_progress' });
      expect(await second.revoke(target, guards)).toEqual({ kind: 'write_in_progress' });
      const updated = await createProviderDraftStore(setup.db).approveRoute({
        provider: target.provider,
        route: target.route,
        routeKey: target.routeKey,
        definitionSha256: target.definitionSha256,
        draftRevision: target.draftRevision,
        expectedApprovalRevision: target.approvalRevision,
        authority: { kind: 'interactive', credentialSource: 'environment' },
      });
      expect(updated.kind).toBe('approved');
      expect(await first.publish(reserved.write, guards)).toEqual({ kind: 'conflict' });
      expect(first.inspect(target).binding).toBeUndefined();
      await first.abandon(reserved.write, guards);
      expect(await second.collectCleanup(target, () => false, guards)).toMatchObject({
        kind: 'collected',
        items: [{ keyId: reserved.write.keyId, source: 'mutation' }],
      });
    });
  });

  it('reclaims an ended writer and never includes a committed binding in cleanup', async () => {
    await withKeys(async (first, second, target) => {
      const abandoned = await first.reserve(target, guards);
      if (abandoned.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await second.collectCleanup(target, () => false, guards)).toMatchObject({
        items: [],
      });
      const recovered = await second.collectCleanup(target, () => true, guards);
      if (recovered.kind !== 'collected') throw new Error('Expected one recoverable account.');
      expect(recovered.items.map((item) => item.keyId)).toEqual([abandoned.write.keyId]);
      expect(await first.publish(abandoned.write, guards)).toEqual({ kind: 'conflict' });
      for (const item of recovered.items) await second.acknowledgeCleanup(item, guards);
      const replacement = await second.reserve(target, guards);
      if (replacement.kind !== 'reserved') throw new Error('Expected a replacement intent.');
      expect(replacement.write.keyId).not.toBe(abandoned.write.keyId);
      expect(await second.publish(replacement.write, guards)).toEqual({
        kind: 'published',
        revision: 1,
      });
      expect(await first.collectCleanup(target, () => true, guards)).toMatchObject({
        items: [],
      });
      expect(first.inspect(target).binding).toMatchObject({ revision: 1, source: 'keychain' });
    });
  });
});
