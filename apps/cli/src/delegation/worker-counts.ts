import type { DelegationSnapshot } from '@relavium/shared';

/** The host provides one current snapshot per identity. Earlier journal
 * records do not become current because the user opened the inspector. */
export function countWorkers(
  workers: readonly DelegationSnapshot[],
  earlier?: ReadonlySet<string>,
) {
  let running = 0;
  let waiting = 0;
  let finished = 0;
  let idle = 0;
  let failed = 0;
  for (const worker of workers) {
    if (earlier?.has(worker.id)) continue;
    switch (worker.status) {
      case 'starting':
      case 'running':
        if (worker.question === undefined) running++;
        else waiting++;
        break;
      case 'idle':
        idle++;
        break;
      case 'failed':
      case 'stopped':
      case 'completed':
        if (worker.status === 'failed') failed++;
        finished++;
        break;
    }
  }
  return { running, waiting, finished, idle, failed, current: running + waiting + finished + idle };
}

export function workerCountsText(
  counts: ReturnType<typeof countWorkers>,
  separator: string,
): string {
  const { running, waiting, finished, idle, failed } = counts;
  return [
    ...(running ? [String(running) + ' running'] : []),
    ...(waiting ? [String(waiting) + ' waiting'] : []),
    ...(finished
      ? [String(finished) + ' finished' + (failed ? ' (' + String(failed) + ' failed)' : '')]
      : []),
    ...(idle ? [String(idle) + ' idle'] : []),
  ].join(separator);
}
