import type { AbortSignalLike } from '@relavium/shared';

/** Cancel this wait without cancelling an identity probe another command may use. */
export async function awaitConfinementCheck<T>(
  start: () => Promise<T>,
  signal?: AbortSignalLike,
): Promise<T> {
  const aborted = () => new DOMException('Confinement check cancelled.', 'AbortError');
  if (signal?.aborted === true) throw aborted();
  if (signal === undefined) return start();
  let cancel: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(aborted());
    signal.addEventListener('abort', cancel);
  });
  try {
    return await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        if (signal.aborted) throw aborted();
        return start();
      }),
    ]);
  } finally {
    if (cancel !== undefined) signal.removeEventListener('abort', cancel);
  }
}
