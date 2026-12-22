import type { ResolvedChatConfig } from '../config/resolve.js';
import type { ProjectConfinementObservation } from '../engine/tool-host/confinement/macos-current-project.js';
import type { SessionConfinement } from '../engine/tool-host/confinement/provider.js';
import type {
  ConfinementAvailability,
  ConfinementState,
} from '../engine/tool-host/confinement/state.js';

type Preferences = Pick<
  ResolvedChatConfig,
  'confinement' | 'nodeTestConfinement' | 'commandIsolation'
>;
type Readiness = ConfinementAvailability & Pick<SessionConfinement, 'close'>;

function stopped(state: ConfinementState | undefined): boolean {
  return (
    state?.kind === 'unavailable' &&
    (state.reason === 'start-failed' ||
      state.reason === 'workspace-protection' ||
      state.reason === 'linux-workspace-output')
  );
}

/**
 * Home reports readiness for the next chat. Only the Home probe can be
 * replaced. An existing chat owns its own preferences and launch authority.
 * Keep the observation across replacements, including a withdrawn grant.
 */
export function homeConfinementReadiness(
  root: string,
  initial: Preferences,
  read: () => Preferences,
  create: (preferences: Preferences, observation: ProjectConfinementObservation) => Readiness,
): Readiness & {
  readonly warm: Readiness['detect'];
  readonly refresh: NonNullable<Readiness['refresh']>;
} {
  const observation = { root, sessionId: 'home', granted: false };
  let preferences = initial;
  let probe = create(preferences, observation);
  const { currentProject, nodeSetup } = probe;
  let unavailable = false;
  let closed = false;
  let cleanupFailed = false;
  const retiring = new Set<Promise<void>>();
  const retire = (old: Readiness): void => {
    const cleanup = old.close().catch(() => {
      cleanupFailed = true;
    });
    retiring.add(cleanup);
    void cleanup.then(() => retiring.delete(cleanup));
  };
  const unknown = (): ConfinementState => ({
    kind: 'unavailable',
    reason: 'current-project-unverified',
    ...(observation.granted ? { currentProjectRequired: true } : {}),
  });

  const sync = (): Readiness | undefined => {
    if (closed) return undefined;
    try {
      const next = read();
      if (
        (next.commandIsolation !== preferences.commandIsolation ||
          next.confinement !== preferences.confinement ||
          next.nodeTestConfinement !== preferences.nodeTestConfinement) &&
        !stopped(probe.peek())
      ) {
        const old = probe;
        probe = create(next, observation);
        preferences = next;
        retire(old);
      }
      unavailable = false;
      return probe;
    } catch {
      // A malformed preference file or a changed directory invalidates the
      // previous answer. No old green result or setup profile is usable.
      unavailable = true;
      return undefined;
    }
  };

  // The Home observer never authorizes commands. Keep its history, but only
  // describe a mandatory stop for a new chat while access is still required.
  function forNewChats(state: ConfinementState): ConfinementState {
    const { currentProjectRequired, ...rest } = state;
    if (!currentProjectRequired || !currentProject) return state;
    const access = currentProject.status();
    if (access.kind !== 'off' || access.replaced) return state;
    if (rest.kind === 'active' && rest.currentProject)
      return {
        kind: 'unavailable',
        ...(state.commandIsolation ? { commandIsolation: state.commandIsolation } : {}),
        ...(state.nodeRequested !== undefined ? { nodeRequested: state.nodeRequested } : {}),
        reason: 'current-project-grant-required',
        homeAccessWithdrawn: true,
      };
    return { ...rest, homeAccessWithdrawn: true };
  }

  const check = async (
    fresh: boolean,
    signal?: Parameters<Readiness['detect']>[0],
  ): Promise<ConfinementState> => {
    const active = sync();
    if (active === undefined) return unknown();
    const result = fresh && active.refresh ? await active.refresh() : await active.detect(signal);
    // Never publish an answer to an older configuration.
    return active === sync() ? forNewChats(result) : unknown();
  };

  return {
    // The initial warmup uses the already-loaded settings, after first paint.
    warm: async () => forNewChats(await probe.detect()),
    detect: (signal) => check(false, signal),
    refresh: () => check(true),
    peek: () => {
      const state = unavailable || closed ? unknown() : probe.peek();
      return state && forNewChats(state);
    },
    ...(currentProject === undefined ? {} : { currentProject }),
    // Keep this getter on the returned object. Spreading it would capture
    // the first profile and leave Settings pointing at a retired owner.
    get offline() {
      return closed || unavailable ? undefined : probe.offline;
    },
    ...(nodeSetup === undefined
      ? {}
      : {
          nodeSetup: {
            async prepareDownload(signal) {
              if (unavailable || closed) return undefined;
              const owner = probe;
              const guard = await owner.nodeSetup?.prepareDownload?.(signal);
              if (unavailable || closed || owner !== probe) return undefined;
              return typeof guard === 'function'
                ? () => !unavailable && !closed && owner === probe && guard()
                : guard;
            },
            profile: () => (unavailable || closed ? undefined : probe.nodeSetup?.profile()),
            check: async (path, signal) =>
              unavailable || closed || !probe.nodeSetup
                ? { kind: 'unknown' as const }
                : probe.nodeSetup.check(path, signal),
          },
        }),
    close: async () => {
      if (!closed) {
        closed = true;
        retire(probe);
      }
      await Promise.all([...retiring]);
      if (cleanupFailed) throw new Error('Home confinement cleanup failed.');
    },
  };
}
