import { sql } from 'drizzle-orm';
import type { Db, TxDb } from './client.js';

/** Missing tables can indicate an older reader schema only with intact migration evidence. */
export function migrationStamp(db: Db | TxDb): number | 'absent' | 'empty' | 'invalid' {
  if (
    db.get(sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='__drizzle_migrations'`) ===
    undefined
  )
    return 'absent';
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
  if (row?.latest === null) return 'empty';
  return row && Number.isSafeInteger(row.latest) ? row.latest : 'invalid';
}
