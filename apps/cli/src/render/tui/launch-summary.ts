import { parseSessionToolCallId } from '@relavium/shared';
import type { LaunchObservation } from '../../delegation/port.js';
import {
  type LaunchCounts,
  INLINE_TRANSCRIPT_BOUND,
  type SessionViewState,
} from './session-view-model.js';

interface Group {
  readonly index: number;
  readonly attention: Set<string>;
  count: number;
}

/** Session-private identities, never reconstructed from displayed or stored text. */
export function createLaunchSummary() {
  const byWorker = new Map<string, Group>();
  let current: { readonly turnKey: number; readonly group: Group } | undefined;

  function paint(state: SessionViewState, group: Group): SessionViewState {
    const launches = { count: group.count, attention: group.attention.size };
    if (state.transcriptBound === INLINE_TRANSCRIPT_BOUND)
      return { ...state, inlineLaunches: launches };
    const transcript = [...state.transcript];
    transcript[group.index] = launchNotice(launches);
    return { ...state, transcript };
  }

  return {
    observe(state: SessionViewState, callId: string, launch: LaunchObservation): SessionViewState {
      const key = parseSessionToolCallId(callId);
      const call = state.liveToolCalls.find(
        (item) => item.id === callId && !item.resolved && !item.launch,
      );
      if (
        !key ||
        !call ||
        (call.toolId !== 'delegate_task' && call.toolId !== 'invoke_agent') ||
        (current && current.turnKey !== key.turnKey)
      )
        return state;
      const next = {
        ...state,
        liveToolCalls: state.liveToolCalls.map((item) =>
          item === call ? { ...item, launch: launch.status } : item,
        ),
      };
      if (launch.status === 'refused') return next;
      if (byWorker.has(launch.workerId)) return next;
      current ??= {
        turnKey: key.turnKey,
        group: { index: state.transcript.length, count: 0, attention: new Set() },
      };
      const { group } = current;
      byWorker.set(launch.workerId, group);
      group.count++;
      if (launch.omitted) group.attention.add(launch.workerId);
      return paint(next, group);
    },
    attention(state: SessionViewState, workerId: string): SessionViewState {
      const group = byWorker.get(workerId);
      if (!group || group.attention.has(workerId)) return state;
      group.attention.add(workerId);
      return paint(state, group);
    },
    finish(state: SessionViewState): SessionViewState {
      current = undefined;
      // The alternate screen can update an earlier launch for a late worker
      // failure. Inline scrollback is immutable after the turn is printed.
      if (!state.inlineLaunches) return state;
      byWorker.clear();
      return {
        ...state,
        inlineLaunches: undefined,
        transcript: [...state.transcript, launchNotice(state.inlineLaunches)],
      };
    },
  };
}

function launchNotice(launches: LaunchCounts) {
  return { role: 'notice' as const, launches, text: launchText(launches) };
}

/** Only fixed, single-cell host labels and numeric counts. */
export function launchText(
  { count, attention }: LaunchCounts,
  cols = Infinity,
  separator = ' · ',
): string {
  const workers = String(count) + (count === 1 ? ' worker' : ' workers');
  const issue = String(attention) + (attention === 1 ? ' needs attention' : ' need attention');
  const full = ['Started ' + workers, ...(attention ? [issue] : []), '/activity'].join(separator);
  if (full.length <= cols) return full;
  const alert = String(attention) + (attention === 1 ? ' alert' : ' alerts');
  const short = [workers, ...(attention ? [alert] : []), '/activity'].join(separator);
  if (short.length <= cols) return short;
  return attention ? alert + ' /activity' : String(count) + ' /activity';
}
