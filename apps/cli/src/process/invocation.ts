import { createFileCatalogSeed } from './file-catalog-seed.js';
import { SignalCustody } from './signal-custody.js';
import { InvocationRegistry, type InvocationClock } from './invocation-registry.js';
import {
  createInvocationFiniteExit,
  type InvocationFiniteExit,
  type FiniteExitPorts,
} from './invocation-finite-exit.js';

export interface CliInvocation {
  readonly diagnostics?: import('../diagnostics/source.js').Slot;
  readonly registry: InvocationRegistry;
  readonly finiteExit: InvocationFiniteExit;
  readonly seedFileCatalogOnce: () => Promise<void>;
  readonly signalCustody?: SignalCustody;
}

/** Created once before guarded imports; authority is explicitly threaded, never module-global. */
export function createCliInvocation(finitePorts?: FiniteExitPorts): CliInvocation {
  const clock: InvocationClock = {
    now: () => performance.now(),
    schedule: (milliseconds, fire) => {
      const timer = setTimeout(fire, milliseconds);
      return () => clearTimeout(timer);
    },
  };
  const diagnostics: import('../diagnostics/source.js').Slot = {};
  const registry = new InvocationRegistry(clock, undefined, (site) =>
    diagnostics.current?.observe({ site }),
  );
  return Object.freeze({
    registry,
    diagnostics,
    signalCustody: new SignalCustody(),
    finiteExit: createInvocationFiniteExit(
      registry,
      clock,
      finitePorts ?? {
        setExitCode: (code) => {
          process.exitCode = code;
        },
        exit: (code) => process.exit(code),
      },
    ),
    seedFileCatalogOnce: createFileCatalogSeed(async () => {
      if (registry.termination !== undefined) return;
      const { seedFileCatalog } = await import('../engine/catalog-seed.js');
      if (registry.termination !== undefined) return;
      seedFileCatalog();
    }),
  });
}
