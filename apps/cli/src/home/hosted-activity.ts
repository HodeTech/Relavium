import type { Db } from '@relavium/db';
import type { DelegationResult, DelegationSnapshot } from '@relavium/shared';
import type { RunHost, RunHostSnapshot } from './run-host.js';
import type { NativePromptFlow, NativeChordPort } from '../render/tui/native-prompt-channel.js';
import { flowText } from '../render/tui/flow-text.js';
import { waitAndShowHostedResult } from '../authoring/standalone-launch.js';
import { framedFlow } from './framed-flow.js';

export interface HostedActivitySelection {
  readonly runId: string;
  readonly leg: NonNullable<RunHostSnapshot['active']>['leg'];
}

/** The delegated-worker half of `/activity` (Phase 2.6.N); read-only listing plus a bounded result and stop. */
export interface HostedActivityDelegations {
  readonly list: () => readonly DelegationSnapshot[];
  readonly result: (id: string) => DelegationResult;
  readonly stop: (id: string) => boolean;
}

export interface HostedActivityPort {
  readonly snapshot: () => RunHostSnapshot;
  readonly watch: (selection: HostedActivitySelection) => Promise<void>;
  readonly stop: (selection: HostedActivitySelection) => Promise<void>;
  readonly delegations?: HostedActivityDelegations;
}

function sameLeg(
  actual: Pick<NonNullable<RunHostSnapshot['active']>, 'runId' | 'leg'> | undefined,
  selection: HostedActivitySelection,
): boolean {
  return actual?.runId === selection.runId && actual.leg === selection.leg;
}

/** Operator-only view of the existing Home-owned run. Neither function can start a run. */
export function createHostedActivityPort(input: {
  readonly host: Pick<RunHost, 'snapshot' | 'cancel' | 'notices'>;
  readonly db: Db;
  readonly flow: NativePromptFlow & NativeChordPort;
  readonly assertAdmitting: () => void;
  readonly notice: (message: string) => void;
}): HostedActivityPort {
  const { host, db, flow, assertAdmitting, notice } = input;
  return {
    snapshot: () => host.snapshot(),
    watch: async (selection) => {
      assertAdmitting();
      const state = host.snapshot();
      if (!sameLeg(state.active ?? (state.launching ? undefined : state.last), selection)) {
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
        const active = host.snapshot().active;
        if (!sameLeg(active, selection) || active?.cancelling === true) {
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
        const current = host.snapshot().active;
        if (!sameLeg(current, selection) || current?.cancelling === true) {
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
