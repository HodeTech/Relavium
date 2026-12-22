import type { Db } from './client.js';

/** Synchronous connection changes only. Always attempt every restore, even when the operation
 * or an earlier PRAGMA failed. A cleanup failure must never replace the primary failure. */
export function withRestoration<T>(operation: () => T, ...restore: readonly (() => void)[]): T {
  let outcome: { value: T } | { cause: unknown };
  try {
    outcome = { value: operation() };
  } catch (cause) {
    outcome = { cause };
  }

  const failures: unknown[] = [];
  for (const reset of restore) {
    try {
      reset();
    } catch (cause) {
      failures.push(cause);
    }
  }
  if ('cause' in outcome) failures.unshift(outcome.cause);
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Database connection restoration failed.', {
      cause: failures[0],
    });
  }
  if ('cause' in outcome) throw outcome.cause;
  if (failures.length) throw failures[0];
  return outcome.value;
}

/** Reset early inside a rename's transaction, before calling any owner callback. The fallback
 * handles failed BEGIN IMMEDIATE, failed setup and advisory writes which never reset early. */
export function withoutBusyWait<T>(
  db: Db,
  invalid: () => never,
  operation: (restore: () => void) => T,
): T {
  const client = db.$client;
  const timeout: unknown = client.pragma('busy_timeout', { simple: true });
  if (typeof timeout !== 'number' || !Number.isSafeInteger(timeout) || timeout < 0)
    return invalid();

  let restored = false;
  const restore = () => {
    if (restored) return;
    client.pragma('busy_timeout = ' + String(timeout));
    restored = true;
  };
  return withRestoration(() => {
    client.pragma('busy_timeout = 0');
    return operation(restore);
  }, restore);
}
