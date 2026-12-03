import { AUTO_RISKS_VERSION } from '@relavium/shared';

import { createAutoAcceptance, type AutoAcceptance } from './auto-acceptance.js';

/**
 * An acceptance of the current text that a test controls. With no argument the current version is accepted; an argument is what the operator's global
 * file holds now, and an explicit `undefined` is "nothing stored" (a default parameter would turn it back into the current version).
 */
export function acceptanceStub(...args: [initial?: unknown]): {
  readonly acceptance: AutoAcceptance;
  readonly set: (value: unknown) => void;
  readonly reads: () => number;
} {
  const initial = args.length === 0 ? AUTO_RISKS_VERSION : args[0];
  let stored = initial;
  let reads = 0;
  const acceptance = createAutoAcceptance({
    initial,
    read: () => {
      reads += 1;
      if (stored instanceof Error) throw stored;
      return stored;
    },
  });
  return {
    acceptance,
    set: (value) => {
      stored = value;
    },
    reads: () => reads,
  };
}
