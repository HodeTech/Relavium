import { sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { ProviderDraftStorageError } from './provider-registry-error.js';

const KEY_CUSTODY_MIGRATION = 1796595931705;
const KEY_SCOPE_MIGRATION = 1796597431589;
const KEY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function verifyKeyId(value: unknown): string {
  if (typeof value !== 'string' || !KEY_ID.test(value)) throw new ProviderDraftStorageError();
  return value;
}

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
  if (!stamped(KEY_CUSTODY_MIGRATION)) return false;
  for (const name of ['provider_route_bindings', 'provider_mutations']) {
    if (table(name) === undefined) throw new ProviderDraftStorageError();
  }
  if (!stamped(KEY_SCOPE_MIGRATION)) return false;
  for (const name of ['provider_route_bindings', 'provider_mutations']) {
    if (
      db.get(sql`SELECT 1 FROM pragma_table_info(${name}) WHERE name = 'registry_scope'`) ===
      undefined
    )
      throw new ProviderDraftStorageError();
  }
  return true;
}
