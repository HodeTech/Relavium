import { tryCall } from '../process/attempt.js';
import type { InvocationWorkOwner } from '../process/invocation-work-owner.js';
import { runBackgroundUpdate } from '../updates/service.js';

/** For one native Home. A remount can report renderer readiness more than once.
 * The service reads the operator preference and owns daily throttling. */
export function onHomeReadyForUpdates(
  work: Pick<InvocationWorkOwner, 'enter' | 'failure' | 'signal'> | undefined,
  open: () => boolean,
  notify: (notice: string) => void,
  idle?: () => boolean,
) {
  let started = false;
  return () => {
    if (!work || started || !open()) return;
    started = true;
    // A close between the first frame and the next event loop turn can seal admission.
    let running = false;
    const check = () => {
      if (running || work.signal.aborted || !open() || (idle && !idle())) return;
      const entered = tryCall(() =>
        work.enter(async () => {
          const notice = await runBackgroundUpdate(work.signal);
          if (notice && !work.signal.aborted && open()) notify(notice);
        }),
      );
      if (entered.ok) {
        running = true;
        void entered.value
          .finally(() => {
            running = false;
          })
          .catch(work.failure);
      }
    };
    setImmediate(check);
    if (idle && !work.signal.aborted) {
      // A long-lived Home may outlast the shared reservation. The timer only
      // asks the same service when idle, and never keeps a process alive.
      const timer = setInterval(() => {
        if (work.signal.aborted || !open()) clearInterval(timer);
        else check();
      }, 15 * 60_000);
      timer.unref();
      work.signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    }
  };
}
