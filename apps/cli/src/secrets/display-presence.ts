import type { KeychainDisplay } from './keychain.js';

type Observation = Awaited<ReturnType<KeychainDisplay['read']>>;
interface Waiter {
  readonly current: () => boolean;
  readonly finish: (value: Observation) => void;
}
interface Batch {
  readonly generation: object;
  readonly stop: AbortController;
  readonly waiters: Set<Waiter>;
}

/**
 * One owner, purpose and OS store. Group only requests waiting in this
 * turn. The native operation produces presence alone. Each caller still
 * decides eligibility independently. No entry survives the start of a read.
 */
export function displayPresence(store: KeychainDisplay) {
  const waiting = new Map<string, Batch>();
  let outstanding = 0;
  let scheduled = 0;
  let running = 0;
  const start = async (batch: Batch, key: string, account: string) => {
    if (waiting.get(key) === batch) waiting.delete(key);
    for (const waiter of batch.waiters) {
      if (!waiter.current()) waiter.finish(undefined);
    }
    if (!batch.waiters.size) return;
    let result: Observation;
    // Count even a cancelled native job until its promise actually settles.
    if (running < 4) {
      running++;
      try {
        result = await store.read(account, batch.stop.signal);
      } catch {
        // A custom store failure carries no displayable evidence.
        result = undefined;
      } finally {
        running--;
      }
    }
    for (const waiter of batch.waiters) waiter.finish(waiter.current() ? result : undefined);
  };

  return (
    account: string,
    revision: string,
    signal: AbortSignal,
    current: () => boolean,
  ): Promise<Observation> => {
    if (signal.aborted || outstanding >= 16 || scheduled >= 16) return Promise.resolve(undefined);
    const generation = store.generation();
    const key = JSON.stringify([account, revision]);
    const pending = waiting.get(key);
    const batch: Batch =
      pending && pending.generation === generation && !pending.stop.signal.aborted
        ? pending
        : { generation, stop: new AbortController(), waiters: new Set() };
    if (batch !== pending) {
      waiting.set(key, batch);
      // Same-turn cancellations can release waiter slots before this task runs.
      scheduled++;
      queueMicrotask(() => {
        scheduled--;
        void start(batch, key, account);
      });
    }
    return new Promise((resolve) => {
      const abort = () => {
        waiter.finish(undefined);
        if (!batch.waiters.size) batch.stop.abort();
      };
      const waiter: Waiter = {
        current: () => {
          try {
            return !signal.aborted && generation === store.generation() && current();
          } catch {
            return false;
          }
        },
        finish: (value) => {
          if (!batch.waiters.delete(waiter)) return;
          outstanding--;
          signal.removeEventListener('abort', abort);
          resolve(value);
        },
      };
      outstanding++;
      batch.waiters.add(waiter);
      signal.addEventListener('abort', abort, { once: true });
    });
  };
}
