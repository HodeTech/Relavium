import type {
  DelegatedAgentSummary,
  DelegationControl,
  DelegationLaunch,
  DelegationResult,
  DelegationSaveDestination,
  DelegationSaveResult,
  EphemeralAgentSpec,
} from '@relavium/shared';

/**
 * The stable seam between a chat session and the delegation host that is built just after it.
 *
 * The session's `SessionDeps` are fixed at construction, but the host needs the built session's effective
 * tool grant, workspace and store. The port is created first (with the delegates the session captures) and
 * bound once the host exists — the same ordering the ask-user port uses. A call before the bind is a host
 * fault, never a silent no-op: a background action cannot start before the surface is wired.
 */
export interface DelegationDelegates {
  readonly invokeAgent: (nodeId: string, input: unknown) => Promise<DelegationLaunch>;
  readonly listAgents: () => Promise<readonly DelegatedAgentSummary[]>;
  readonly delegateTask: (spec: EphemeralAgentSpec) => Promise<DelegationLaunch>;
  readonly delegationStatus: (
    ids: readonly string[] | undefined,
    waitMs: number | undefined,
  ) => Promise<readonly DelegationResult[]>;
  readonly delegationControl: (control: DelegationControl) => Promise<DelegationResult>;
  readonly saveAgent: (
    id: string,
    destination: DelegationSaveDestination,
  ) => Promise<DelegationSaveResult>;
}

/**
 * The host surface the port and its readers need. It is deliberately structural, so a test can bind a small
 * fake instead of constructing the whole `DelegationHost` (the class satisfies it).
 */
export interface DelegationHostHandle {
  readonly delegates: DelegationDelegates;
  readonly list: () => readonly import('@relavium/shared').DelegationSnapshot[];
  readonly result: (id: string) => DelegationResult;
  /** Operator-only chat flow; never the model-facing `delegation_status` result. */
  readonly transcript: (
    id: string,
  ) => readonly import('@relavium/shared').DelegationTranscriptEntry[];
  readonly resultWasRead: (id: string) => boolean;
  readonly stop: (id: string) => boolean;
  readonly close: () => Promise<void>;
}

export interface DelegationPort {
  readonly delegates: DelegationDelegates;
  /** Attach the host for this session. Idempotent; the last bind wins. */
  bind(host: DelegationHostHandle | undefined): void;
  /** The live host, or `undefined` before bind / after the session closes. */
  host(): DelegationHostHandle | undefined;
}

export function createDelegationPort(): DelegationPort {
  let host: DelegationHostHandle | undefined;
  const hostOrThrow = (): DelegationHostHandle => {
    if (host === undefined) throw new Error('delegation is not ready for this chat');
    return host;
  };
  return {
    delegates: {
      invokeAgent: (nodeId, input) => hostOrThrow().delegates.invokeAgent(nodeId, input),
      listAgents: () => hostOrThrow().delegates.listAgents(),
      delegateTask: (spec) => hostOrThrow().delegates.delegateTask(spec),
      delegationStatus: (ids, waitMs) => hostOrThrow().delegates.delegationStatus(ids, waitMs),
      delegationControl: (control) => hostOrThrow().delegates.delegationControl(control),
      saveAgent: (id, destination) => hostOrThrow().delegates.saveAgent(id, destination),
    },
    bind: (next) => {
      host = next;
    },
    host: () => host,
  };
}
