import { createRouteSpendStore, createRunHistoryReader, type Db } from '@relavium/db';

import { CliError } from '../process/errors.js';
import { spendOwnerSha256, spendUsageSha256 } from './route-spending.js';

type ExposureRow = ReturnType<ReturnType<typeof createRouteSpendStore>['readUsdExposure']>[number];

function sumExposure(rows: readonly ExposureRow[], reflected: (digest: string) => boolean): number {
  let amount = 0;
  for (const row of rows) {
    if (row.status === 'settled' && row.usageSha256 !== null && reflected(row.usageSha256))
      continue;
    amount += row.status === 'settled' ? (row.realized ?? row.reserved) : row.reserved;
  }
  return addRecoveredExposure(0, amount);
}

export function addRecoveredExposure(existing: number, restored: number): number {
  const amount = existing + restored;
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new CliError(
      'invalid_invocation',
      'The retained provider spending could not be verified.',
    );
  return amount;
}

/** Include a route receipt until the matching realized run event acknowledges its charge. */
export function restoreRunRouteExposure(db: Db, runId: string, sequence: number): number {
  const store = createRouteSpendStore(db);
  const rows = store.readUsdExposure(spendOwnerSha256({ kind: 'run', id: runId }));
  if (rows.length === 0) return 0;
  const keys = new Set(
    rows.flatMap(({ usageSha256, status }) =>
      status === 'settled' && usageSha256 !== null ? [usageSha256] : [],
    ),
  );
  const reflected = new Set<string>();
  if (keys.size > 0)
    createRunHistoryReader(db).visitRunEventsForReplay(runId, (event) => {
      if (
        event.sequenceNumber > sequence ||
        event.type !== 'cost:attempt_settled' ||
        event.invocation === undefined ||
        event.priced === false
      )
        return;
      const digest = spendUsageSha256(event.invocation);
      if (keys.has(digest)) reflected.add(digest);
    });
  return sumExposure(rows, (digest) => reflected.has(digest));
}

/** Session usage completion consumes its pending row in the same transaction as the charge. */
export function restoreSessionRouteExposure(db: Db, sessionId: string): number {
  const store = createRouteSpendStore(db);
  const rows = store.readUsdExposure(spendOwnerSha256({ kind: 'session', id: sessionId }));
  if (rows.length === 0) return 0;
  const unsettled = new Set(store.readSessionUnsettledUsage(sessionId).map(spendUsageSha256));
  return sumExposure(rows, (digest) => !unsettled.has(digest));
}
