import { and, eq } from 'drizzle-orm';

import type { Db } from './client.js';
import { withBusyRetry } from './retry.js';
import { routeUnpricedGrants } from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

interface Claim extends Omit<typeof routeUnpricedGrants.$inferInsert, 'status'> {
  readonly grantSha256: string;
}

/** One explicit grant can reach dispatch once across all local invocation owners. */
export function createRouteUnpricedStore(db: Db) {
  return {
    claim(input: Claim): boolean {
      if (input.claimedAt >= input.expiresAt) return false;
      // A released grant can be reclaimed by a different (or standalone)
      // invocation. Never inherit attribution from an earlier claim.
      const next = {
        ...input,
        ownerScopeSha256: input.ownerScopeSha256 ?? null,
        runNodeId: input.runNodeId ?? null,
        parentSessionScopeSha256: input.parentSessionScopeSha256 ?? null,
        status: 'claimed' as const,
      };
      return withOwnedSqlite(() =>
        withBusyRetry(
          () =>
            db
              .insert(routeUnpricedGrants)
              .values(next)
              .onConflictDoUpdate({
                target: routeUnpricedGrants.grantSha256,
                set: next,
                setWhere: eq(routeUnpricedGrants.status, 'released'),
              })
              .run().changes === 1,
        ),
      );
    },
    close(grantSha256: string, invocationId: string, status: 'released' | 'uncertain'): boolean {
      return withOwnedSqlite(() =>
        withBusyRetry(
          () =>
            db
              .update(routeUnpricedGrants)
              .set({ status })
              .where(
                and(
                  eq(routeUnpricedGrants.grantSha256, grantSha256),
                  eq(routeUnpricedGrants.invocationId, invocationId),
                  eq(routeUnpricedGrants.status, 'claimed'),
                ),
              )
              .run().changes === 1,
        ),
      );
    },
  };
}
