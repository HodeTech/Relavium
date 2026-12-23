import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@relavium/db';
import { migrateThrough } from '../../../../packages/db/test-support/migrate-through.js';

/** Reopen a disposable, closed command fixture at the requested historical schema.
 * Preserve only rows that a provider registration could already have written. */
export function installProviderPredecessor(
  directory: string,
  tag:
    | '0030_shallow_lord_tyger'
    | '0034_scope_provider_key_custody'
    | '0035_register_operator_provider_identity',
): void {
  const path = join(directory, 'history.db');
  const source = join(directory, 'registered.db');
  renameSync(path, source);
  writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  const client = createClient(path);
  try {
    migrateThrough(client.db, tag);
    if (tag === '0030_shallow_lord_tyger') return;
    client.sqlite.prepare('ATTACH DATABASE ? AS registered').run(source);
    client.sqlite.exec(`
      INSERT INTO provider_definition_drafts
        (provider_id, schema_version, revision, definition_json, definition_sha256, created_at)
        SELECT provider_id, schema_version, revision, definition_json, definition_sha256, created_at
        FROM registered.provider_definition_drafts;
      INSERT INTO provider_route_approvals
        (provider_id, route_id, revision, draft_revision, definition_sha256, route_key, authority_json, approved_at)
        SELECT provider_id, route_id, revision, draft_revision, definition_sha256, route_key, authority_json, approved_at
        FROM registered.provider_route_approvals;
    `);
    if (tag === '0035_register_operator_provider_identity')
      client.sqlite.exec(`
        INSERT INTO operator_provider_identities (id, provider_slug, created_at)
        SELECT id, provider_slug, created_at FROM registered.operator_provider_identities;
      `);
  } finally {
    client.sqlite.close();
  }
}
