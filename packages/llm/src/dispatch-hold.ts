import type { AbortSignalLike } from '@relavium/shared';

/** A hold is local admission, never an active provider request. An abandoned
 * wait must neither resume dispatch nor leak a late rejection. */
export async function waitForDispatch(
  wait: Promise<void>,
  signal: AbortSignalLike | undefined,
  cancelled: () => Error,
): Promise<void> {
  if (!signal) return wait;
  let stop: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(cancelled());
    signal.addEventListener('abort', stop);
    if (signal.aborted) stop();
  });
  try {
    await Promise.race([wait, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
