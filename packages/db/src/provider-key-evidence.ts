import { migrations } from './migration-stamp.js';
import { sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { ProviderDraftStorageError } from './provider-registry-error.js';
export { verifyRegistryUuid as verifyKeyId } from './provider-registry-error.js';

export function safeKeyRevision(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new ProviderDraftStorageError();
  return value;
}

/** Read and write paths distinguish a pending migration from damage to committed custody storage. */
export function custodySchemaReady(db: Db | TxDb): boolean {
  const table = (name: string) =>
    db.get(sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ${name}`);
  const stamped = (timestamp: number) =>
    db.get(sql`SELECT 1 FROM __drizzle_migrations WHERE created_at >= ${timestamp} LIMIT 1`) !==
    undefined;
  if (table('__drizzle_migrations') === undefined) throw new ProviderDraftStorageError();
  if (!stamped(migrations['0033_provider_route_key_custody'])) return false;
  for (const name of ['provider_route_bindings', 'provider_mutations']) {
    if (table(name) === undefined) throw new ProviderDraftStorageError();
  }
  if (!stamped(migrations['0034_scope_provider_key_custody'])) return false;
  for (const name of ['provider_route_bindings', 'provider_mutations']) {
    if (
      db.get(sql`SELECT 1 FROM pragma_table_info(${name}) WHERE name = 'registry_scope'`) ===
      undefined
    )
      throw new ProviderDraftStorageError();
  }
  return true;
}
