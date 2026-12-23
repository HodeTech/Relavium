import { sql } from 'drizzle-orm';
import type { Db, TxDb } from './client.js';

// Only thresholds needed before migrating a predecessor. Generate from the named
// entries in drizzle/meta/_journal.json, checked by migration-stamp.test.ts. Keep
// startup free of file I/O and never rely on a user-selected migration directory.
export const migrations = Object.freeze({
  '0031_provider_definition_drafts': 1796589842809,
  '0032_provider_route_approvals': 1796592989549,
  '0033_provider_route_key_custody': 1796595931705,
  '0034_scope_provider_key_custody': 1796597431589,
  '0035_register_operator_provider_identity': 1796606916883,
  '0037_signed_catalog_installation': 1796617124542,
  '0047_model_picker_preferences': 1796628934022,
  '0048_provider_lifecycle': 1796629773769,
  '0049_project_model_effort': 1796631142536,
  '0050_provider_catalog_origin': 1796662884437,
  '0051_catalog_ownership_and_account_checks': 1796670024500,
  '0052_model_selection_and_discovery': 1797073575481,
} as const);

/** Missing tables can indicate an older reader schema only with intact migration evidence. */
export function migrationStamp(db: Db | TxDb): number | 'absent' | 'empty' | 'invalid' {
  // A fresh file may have just the empty journal created before migration.
  // Other tables rule out that explanation for lost migration records.
  const hasUserTables = () =>
    db.get(sql`SELECT 1 FROM sqlite_schema WHERE type='table'
      AND name NOT IN ('__drizzle_migrations','sqlite_sequence')`) !== undefined;
  if (
    db.get(sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='__drizzle_migrations'`) ===
    undefined
  )
    return hasUserTables() ? 'invalid' : 'absent';
  if (
    db.get(sql`SELECT 1 FROM pragma_table_info('__drizzle_migrations') WHERE name='created_at'`) ===
    undefined
  )
    return 'invalid';
  // MAX alone silently skips NULL, potentially hiding the latest migrations.
  const row = db.get<{ latest: number | null }>(sql`
    SELECT MAX(created_at) AS latest FROM __drizzle_migrations
    HAVING count(*) = count(CASE WHEN typeof(created_at)='integer' AND created_at >= 0 THEN 1 END)
  `);
  if (row?.latest === null) return hasUserTables() ? 'invalid' : 'empty';
  return row && Number.isSafeInteger(row.latest) ? row.latest : 'invalid';
}
