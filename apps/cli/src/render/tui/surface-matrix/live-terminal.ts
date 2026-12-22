import type { HomeSetup } from './home-host.js';
import type { InkMount } from './mount.js';

/** A terminal whose size the Home reads and whose resize it hears, so a Home-mounted test really resizes (the matrix's own are inert). */
export function liveTerminal(cols: number, rows: number) {
  let size = { cols, rows };
  const listeners = new Set<() => void>();
  const setup: Pick<HomeSetup, 'getSize' | 'subscribeResize'> = {
    getSize: () => size,
    subscribeResize: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    setup,
    resize: (m: Pick<InkMount, 'resize'>, next: { cols: number; rows: number }): void => {
      size = next;
      m.resize(next.cols, next.rows);
      // Resubscriptions during a resize belong to the next frame.
      const current = Array.from(listeners);
      for (const listener of current) listener();
    },
  };
}
