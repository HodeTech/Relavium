import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClient, runMigrations } from './client.js';
import { createProviderDraftStore, ProviderDraftStorageError } from './provider-draft-store.js';
import { createProviderStore } from './provider-store.js';
import { providerDefinitionDrafts } from './schema.js';

const proposal = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  auth: { mode: 'bearer' },
};
const now = () => Date.UTC(2026, 11, 6);

function withRegistry<T>(
  work: (first: ReturnType<typeof createClient>, second: ReturnType<typeof createClient>) => T,
): T {
  const root = mkdtempSync(join(tmpdir(), 'relavium-drafts-'));
  const path = join(root, 'history.db');
  const first = createClient(path);
  const second = createClient(path);
  try {
    runMigrations(first.db);
    return work(first, second);
  } finally {
    first.sqlite.close();
    second.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
}

describe('provider draft registry', () => {
  it('keeps one canonical draft across two database connections without changing the active provider store', () => {
    withRegistry((left, right) => {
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

  it('reserves built-in and historical provider IDs and preserves legacy rows', () => {
    withRegistry((left, right) => {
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
  ])('refuses a corrupt saved %s on both read and retry', (_field, damaged) => {
    withRegistry((left, right) => {
      const first = createProviderDraftStore(left.db, now);
      first.stage(proposal);
      right.db.update(providerDefinitionDrafts).set(damaged).run();
      expect(() => first.get(proposal.id)).toThrow(ProviderDraftStorageError);
      expect(() => first.stage(proposal)).toThrow(ProviderDraftStorageError);
    });
  });
});
