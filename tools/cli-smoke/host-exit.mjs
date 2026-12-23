import { clearTimeout, setTimeout } from 'node:timers';

/** Bound both the graceful shutdown under test and the forced cleanup of a stuck host. */
export async function stopHost(host, grace = 15_000, cleanup = 5_000) {
  if (host.exitCode !== null || host.signalCode !== null) return 'Host exited before the signal.';
  const exited = new Promise((resolve) => host.once('exit', () => resolve(true)));
  async function stop(signal, budget) {
    let timer;
    try {
      host.kill(signal);
      return await Promise.race([
        exited,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), budget);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (await stop('SIGTERM', grace)) return undefined;
  if (await stop('SIGKILL', cleanup)) return 'Host timed out after SIGTERM and required SIGKILL.';
  host.unref();
  return 'Host timed out and cleanup could not be confirmed.';
}
