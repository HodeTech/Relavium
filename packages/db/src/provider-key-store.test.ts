import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
} from '@relavium/shared/provider-definition';
import { describe, expect, it } from 'vitest';

import {
  acquireProviderKeyClaim,
  createClient,
  openExistingRegistryWriter,
  runMigrations,
} from './client.js';
import { createProviderDraftStore, ProviderDraftStorageError } from './provider-draft-store.js';
import { createProviderKeyStore, type ProviderKeyTarget } from './provider-key-store.js';

const definition = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  auth: { mode: 'bearer' },
};
const guards = { verifyRegistry: () => true, verifyClaim: () => true };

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
    expect(left.sqlite.pragma('synchronous', { simple: true })).toBe(2);
    if (process.platform === 'darwin') {
      expect(left.sqlite.pragma('fullfsync', { simple: true })).toBe(1);
      expect(left.sqlite.pragma('checkpoint_fullfsync', { simple: true })).toBe(1);
      expect(setup.sqlite.pragma('checkpoint_fullfsync', { simple: true })).toBe(1);
    }
    right = openExistingRegistryWriter(database);
    return await run(
      createProviderKeyStore(left.db, 'test-physical-registry'),
      createProviderKeyStore(right.db, 'test-physical-registry'),
      {
        ...route,
        approvalRevision: approved.approval.revision,
        authority: approved.approval.authority,
        expectedBindingRevision: null,
        expectedLatestRevision: 0,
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
  it('takes an exclusive claim on the separate SQLite lock file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'relavium-key-claim-'));
    const path = join(folder, 'claim');
    writeFileSync(path, '', { mode: 0o600 });
    try {
      const first = acquireProviderKeyClaim(path, () => undefined);
      expect(first.kind).toBe('held');
      try {
        const contender = acquireProviderKeyClaim(path, () => undefined);
        expect(contender.kind).toBe('busy');
        contender.close();
      } finally {
        first.close();
      }
      const recovered = acquireProviderKeyClaim(path, () => undefined);
      expect(recovered.kind).toBe('held');
      recovered.close();
    } finally {
      rmSync(folder, { force: true, recursive: true });
    }
  });

  it('refuses revocation if the draft changes after the removal confirmation was prepared', async () => {
    await withKeys(async (first, second, target, setup) => {
      const write = await first.reserve(target, guards);
      if (write.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await first.publish(write.write, guards)).toMatchObject({ revision: 1 });
      const drafts = createProviderDraftStore(setup.db);
      const original = drafts.get(definition.id);
      if (original === undefined) throw new Error('Expected the original draft.');
      const changed = await drafts.replace({ ...definition, name: 'Updated AI' }, original, {
        verifyRegistry: () => true,
      });
      if (changed.kind !== 'updated') throw new Error('Expected a revised draft.');
      const targetBinding = {
        ...target,
        expectedLatestRevision: 1,
        expectedBindingRevision: 1,
      };
      expect(await second.revoke(targetBinding, guards, original)).toEqual({ kind: 'conflict' });
      expect(first.inspect(target).binding).toMatchObject({ revision: 1 });
      expect(await second.revoke(targetBinding, guards, changed.draft)).toEqual({
        kind: 'revoked',
      });
    });
  });

  it('rejects an absent-state challenge after an intervening publish and revoke', async () => {
    await withKeys(async (first, second, target) => {
      const reserved = await second.reserve(target, guards);
      if (reserved.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await second.publish(reserved.write, guards)).toMatchObject({ revision: 1 });
      expect(
        await second.revoke(
          {
            ...target,
            expectedLatestRevision: 1,
            expectedBindingRevision: 1,
          },
          guards,
        ),
      ).toEqual({ kind: 'revoked' });
      expect(first.inspect(target)).toMatchObject({ latestRevision: 1, binding: undefined });
      expect(await first.reserve(target, guards)).toEqual({ kind: 'conflict' });
    });
  });

  it('fails closed for malformed key UUID storage during inspection and cleanup', async () => {
    await withKeys(async (first, _second, target, setup) => {
      const reserved = await first.reserve(target, guards);
      if (reserved.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await first.publish(reserved.write, guards)).toMatchObject({ revision: 1 });
      setup.sqlite
        .prepare('update provider_route_bindings set key_id = cast(key_id as blob)')
        .run();
      expect(() => first.inspect(target)).toThrow(ProviderDraftStorageError);
      setup.sqlite
        .prepare(
          `insert into provider_mutations
        (id, provider_id, route_id, approval_revision, owner_pid, state, created_at, registry_scope)
        values (?, ?, ?, ?, ?, 'cleanup', ?, 'test-physical-registry')`,
        )
        .run(
          reserved.write.keyId,
          target.provider,
          target.route,
          target.approvalRevision,
          process.pid,
          Date.now(),
        );
      await expect(first.collectCleanup(target, guards)).rejects.toThrow(ProviderDraftStorageError);
    });
  });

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
      expect(await second.collectCleanup(target, guards)).toMatchObject({
        kind: 'collected',
        items: [{ keyId: reserved.write.keyId, source: 'mutation' }],
      });
    });
  });

  it('reclaims an ended writer and never includes a committed binding in cleanup', async () => {
    await withKeys(async (first, second, target) => {
      const abandoned = await first.reserve(target, guards);
      if (abandoned.kind !== 'reserved') throw new Error('Expected a write intent.');
      expect(await second.collectCleanup(target, { ...guards, verifyClaim: () => false })).toEqual({
        kind: 'conflict',
      });
      const recovered = await second.collectCleanup(target, guards);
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
      expect(await first.collectCleanup(target, guards)).toMatchObject({
        items: [],
      });
      expect(first.inspect(target).binding).toMatchObject({ revision: 1, source: 'keychain' });
    });
  });
});
