import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import type { Slot } from '../../diagnostics/source.js';

type Watch = (refresh: () => void) => () => void;
interface Indicator {
  readonly read: () => string | undefined;
  readonly watch: Watch;
}
const absent: Indicator = { read: () => undefined, watch: () => () => {} };
const Status = createContext<Indicator>(absent);

/** Only the passive label enters the rendered tree. Repaint on state
 * transitions, never on a timer or each additional pending incident. */
export function withDiagnosticStatus(tree: ReactElement, slot: Slot | undefined) {
  if (!slot) return tree;
  const value: Indicator = {
    read: () => slot.current?.status(),
    watch: (refresh) => {
      let release = slot.current?.subscribe(refresh);
      const ready = () => {
        release?.();
        release = slot.current?.subscribe(refresh);
        refresh();
      };
      const changes = (slot.changed ??= new Set());
      changes.add(ready);
      return () => {
        changes.delete(ready);
        release?.();
      };
    },
  };
  return createElement(Status.Provider, { value }, tree);
}
export function useDiagnosticStatus() {
  const stream = useContext(Status);
  return useSyncExternalStore(stream.watch, stream.read, stream.read);
}
