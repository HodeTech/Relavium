import type { AbortSignalLike } from '@relavium/llm';
import { MAX_CONCURRENT_ACCOUNT_CHECKS } from './route-discovery.js';

/** A single capacity budget per open history handle, across both provider
 * families. A focused check can pass queued background work. */
interface Slot {
  readonly foreground: boolean;
  readonly enter: () => void;
}
interface Pool {
  active: number;
  readonly waiting: Slot[];
}
const pools = new WeakMap<object, Pool>();
export function accountCheck<T>(
  owner: object,
  signal: AbortSignal,
  foreground: boolean,
  run: (waited: boolean) => Promise<T>,
): Promise<T> {
  const pool: Pool = pools.get(owner) ?? { active: 0, waiting: [] };
  pools.set(owner, pool);
  const drain = () => {
    if (pool.active >= MAX_CONCURRENT_ACCOUNT_CHECKS) return;
    const at = pool.waiting.findIndex((task) => task.foreground);
    pool.waiting.splice(Math.max(0, at), 1)[0]?.enter();
  };
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const waited = pool.active >= MAX_CONCURRENT_ACCOUNT_CHECKS;
    const cancel = () => {
      const at = pool.waiting.indexOf(slot);
      if (at >= 0) pool.waiting.splice(at, 1);
      reject(new Error('Queued account check stopped.'));
    };
    const slot: Slot = {
      foreground,
      enter: () => {
        signal.removeEventListener('abort', cancel);
        pool.active++;
        const start = async () => {
          try {
            signal.throwIfAborted();
            resolve(await run(waited));
          } catch (error) {
            reject(error instanceof Error ? error : new Error('Account check failed.'));
          } finally {
            pool.active--;
            drain();
          }
        };
        void start();
      },
    };
    if (!waited) slot.enter();
    else {
      pool.waiting.push(slot);
      signal.addEventListener('abort', cancel, { once: true });
    }
  });
}

interface SharedCheck<T> {
  readonly controller: AbortController;
  readonly result: Promise<T>;
  waiters: number;
}

/** One owner per in-flight operation. The last cancelled waiter drains the
 * sender before the host may close the database. */
export function joinAccountChecks<T>(owner: object) {
  const pending = new Map<string, SharedCheck<T>>();
  return async (
    identity: string,
    signal: AbortSignalLike | undefined,
    foreground: boolean,
    run: (signal: AbortSignal, waited: boolean) => Promise<T>,
  ): Promise<T> => {
    let existing = pending.get(identity);
    if (!existing || existing.controller.signal.aborted) {
      const controller = new AbortController();
      existing = {
        controller,
        waiters: 0,
        result: accountCheck(owner, controller.signal, foreground, (waited) =>
          run(controller.signal, waited),
        ),
      };
      pending.set(identity, existing);
    }
    const job = existing;
    job.waiters++;
    let stop: (() => void) | undefined;
    try {
      if (!signal) return await job.result;
      const cancellation = new Promise<never>((_, reject) => {
        stop = () => {
          if (job.waiters === 1) job.controller.abort();
          reject(new Error('Account check stopped.'));
        };
        signal.addEventListener('abort', stop);
        if (signal.aborted) stop();
      });
      return await Promise.race([job.result, cancellation]);
    } finally {
      if (stop) signal?.removeEventListener('abort', stop);
      if (--job.waiters === 0) {
        if (pending.get(identity) === job) pending.delete(identity);
        if (signal?.aborted) {
          job.controller.abort();
          await Promise.allSettled([job.result]);
        }
      }
    }
  };
}
