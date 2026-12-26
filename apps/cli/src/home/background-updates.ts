import { tryCall } from '../process/attempt.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import { runBackgroundUpdate } from '../updates/service.js';

/** For one native Home. A remount can report renderer readiness more than once.
 * The service reads the operator preference and owns daily throttling. */
export function onHomeReadyForUpdates(
  work: Pick<InvocationWorkOwner, 'enter' | 'failure' | 'signal'> | undefined,
  open: () => boolean,
  notify: (notice: string) => void,
) {
  let started = false;
  return () => {
    if (!work || started || !open()) return;
    started = true;
    // A close between the first frame and the next event loop turn can seal admission.
    setImmediate(() => {
      if (work.signal.aborted || !open()) return;
      const entered = tryCall(() =>
        work.enter(async () => {
          const notice = await runBackgroundUpdate(work.signal);
          if (notice && !work.signal.aborted && open()) notify(notice);
        }),
      );
      if (entered.ok) void entered.value.catch(work.failure);
    });
  };
}
