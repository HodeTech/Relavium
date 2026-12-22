import type { Db } from '@relavium/db';
import type { DelegationResult, DelegationSnapshot } from '@relavium/shared';
import type { HostedDecision, RunHost, RunHostSnapshot } from './run-host.js';
import type { NativePromptFlow, NativeChordPort } from '../render/tui/native-prompt-channel.js';
import { flowText } from '../render/tui/flow-text.js';
import { waitAndShowHostedResult } from '../authoring/standalone-launch.js';
import { framedFlow } from './framed-flow.js';
import type { InlineWorkflowActivityView } from '../chat/inline-activity.js';

export interface HostedActivitySelection {
  readonly generation?: number;
  readonly runId: string;
  readonly leg: NonNullable<RunHostSnapshot['active']>['leg'];
}

/** The delegated-worker half of `/activity` (Phase 2.6.N); read-only listing plus a bounded result and stop. */
export interface HostedActivityDelegations {
  readonly operator?: import('../delegation/worker-activity.js').WorkerActivity;
  readonly list: () => readonly DelegationSnapshot[];
  readonly result: (id: string) => DelegationResult;
  /** The worker's bounded, operator-only chat flow. Absent ⇒ the popup says it is unavailable. */
  readonly transcript?: (
    id: string,
  ) => readonly import('@relavium/shared').DelegationTranscriptEntry[] | undefined;
  readonly stop: (id: string) => boolean;
}

/** Ids that came from the durable journal, not this process; their detail is read-only. */
export interface HostedActivityHistory extends Pick<
  import('../chat/session-activity.js').RestoredSessionActivity,
  'note' | 'workerEvidence'
> {
  /** Journal rows only. Avoid reading a second live page while rendering the operator projection. */
  readonly earlier?: readonly DelegationSnapshot[];
  readonly workers: ReadonlySet<string>;
  readonly inline: ReadonlySet<string>;
}

/**
 * The one `/activity` view of a chat. The saved-workflow half is present only on the Home, which owns a hosted run;
 * a stand-alone chat wires {@link delegations} and its inline runs over the empty snapshot
 * {@link createDelegationsActivityPort} builds, so the same popup serves both surfaces and never claims a saved run
 * the chat does not have.
 */
export interface HostedActivityPort {
  readonly offline?:
    | import('../engine/tool-host/confinement/offline-profile.js').OfflineProfile['activity']
    | undefined;
  /** Render-safe. Reading the dock must never touch the database. */
  readonly snapshot: () => RunHostSnapshot;
  readonly activitySnapshot?: () => RunHostSnapshot;
  readonly subscribe?: (listener: () => void) => () => void;
  readonly decision?: () => HostedDecision;
  readonly watch: (selection: HostedActivitySelection) => Promise<void>;
  readonly stop: (selection: HostedActivitySelection) => Promise<void>;
  readonly delegations?: HostedActivityDelegations;
  /** Inline workflows that ran (or are running) inside this chat's turns; read-only, operator-facing. */
  readonly inline?: InlineWorkflowActivityView;
  /** Ids restored from the session journal; the sheet labels them as earlier work and offers no live action. */
  readonly history?: HostedActivityHistory;
}

/** The `/activity` port of a chat with no hosted run: delegated workers and inline runs, and no saved-run action. */
export function createDelegationsActivityPort(
  delegations: HostedActivityDelegations | undefined,
  inline?: InlineWorkflowActivityView,
  history?: HostedActivityHistory,
  offline?: HostedActivityPort['offline'],
): HostedActivityPort {
  return {
    offline,
    snapshot: () => ({ launching: false, active: undefined, last: undefined }),
    watch: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    ...(delegations ? { delegations } : {}),
    ...(inline === undefined ? {} : { inline }),
    ...(history === undefined ? {} : { history }),
  };
}

function sameLeg(state: RunHostSnapshot, selection: HostedActivitySelection): boolean {
  const actual = state.active ?? (state.launching ? undefined : state.last);
  return (
    state.generation === selection.generation &&
    actual?.runId === selection.runId &&
    actual.leg === selection.leg
  );
}

/** Operator-only view of the existing Home-owned run. Neither function can start a run. */
export function createHostedActivityPort(input: {
  readonly host: Pick<RunHost, 'snapshot' | 'cancel' | 'notices'> &
    Partial<Pick<RunHost, 'subscribe' | 'decision' | 'activitySnapshot'>>;
  readonly db: Db;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly assertAdmitting: () => void;
  readonly notice: (message: string) => void;
  /** The chat's own delegated workers and inline runs; the Home owns a run, the chat owns these. */
  readonly delegations?: HostedActivityDelegations;
  readonly inline?: InlineWorkflowActivityView;
  readonly history?: HostedActivityHistory;
  readonly offline?: HostedActivityPort['offline'];
}): HostedActivityPort {
  const { host, db, flow, assertAdmitting, notice, delegations, inline, history } = input;
  const snapshot = () => host.activitySnapshot?.() ?? host.snapshot();
  return {
    snapshot: () => host.snapshot(),
    activitySnapshot: snapshot,
    offline: input.offline,
    ...(host.subscribe ? { subscribe: host.subscribe.bind(host) } : {}),
    ...(host.decision ? { decision: host.decision.bind(host) } : {}),
    ...(delegations === undefined ? {} : { delegations }),
    ...(inline === undefined ? {} : { inline }),
    ...(history === undefined ? {} : { history }),
    watch: async (selection) => {
      assertAdmitting();
      const state = snapshot();
      if (!sameLeg(state, selection)) {
        notice('The selected workflow is no longer available. Reopen /activity.');
        return;
      }
      // Closing this inspection never cancels the independently owned run.
      const message = await waitAndShowHostedResult(host, selection.runId, db, flow, false, false);
      if (message !== '') notice(message);
    },
    stop: async (selection) => {
      assertAdmitting();
      const confirmation = framedFlow(flow, {
        title: '/activity',
        origin: 'chat',
        stepNames: ['Stop'],
        progress: 'manual',
      });
      const signal = confirmation.begin();
      try {
        const active = host.snapshot();
        if (!sameLeg(active, selection) || active.active?.cancelling !== false) {
          notice('The selected workflow is no longer running. Reopen /activity.');
          return;
        }
        const answer = await confirmation.at(0).chord({
          message: `Stop workflow ${flowText(selection.runId)}?`,
          details: ['Completed work and run history are retained.'],
          allow: 'Stop workflow',
          deny: 'Keep running',
        });
        if (answer !== 'allow' || signal.aborted) return;
        assertAdmitting();
        // An old confirmation must not cancel a different active leg.
        const current = host.snapshot();
        if (!sameLeg(current, selection) || current.active?.cancelling !== false) {
          notice('The selected workflow is no longer running. Nothing was stopped.');
          return;
        }
        if (host.cancel()) notice('Workflow stop requested. Its history is retained.');
        else notice('The selected workflow is no longer running. Nothing was stopped.');
      } finally {
        await confirmation.end();
      }
    },
  };
}
