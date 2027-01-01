import { parseSessionToolCallId } from '@relavium/shared';
import type { LaunchObservation, NestedProgress } from '../../delegation/port.js';
import { flowLine } from './flow-text.js';
import {
  appendNotice,
  type LaunchCounts,
  INLINE_TRANSCRIPT_BOUND,
  type SessionViewState,
} from './session-view-model.js';

// The transcript is append-only. Only a contiguous run of routine observations
// shares a heading. Bound the cost of replacing a live group, never its history.
const MAX_NESTED_EVENTS = 64;

export function appendNestedProgress(
  state: SessionViewState,
  event: NestedProgress,
): SessionViewState {
  const parent = flowLine(event.parent) || 'Parent';
  if (event.status === 'refused') {
    const reason = event.atCapacity ? ' · live worker limit reached' : '';
    return appendNotice(state, 'Child request refused' + reason + ' · ' + parent, undefined, {
      agentActivity: true,
    });
  }
  const transcript = [...state.transcript];
  const tail = transcript.at(-1);
  const prior =
    tail?.role === 'notice' &&
    tail.nested &&
    tail.nested.started + tail.nested.completed + tail.nested.followUps < MAX_NESTED_EVENTS
      ? tail
      : undefined;
  if (prior) transcript.pop();
  const started = (prior?.nested?.started ?? 0) + Number(event.status === 'started');
  const completed = (prior?.nested?.completed ?? 0) + Number(event.status === 'completed');
  const followUps = (prior?.nested?.followUps ?? 0) + Number(event.status === 'followUp');
  const verb = { started: 'Started', completed: 'Completed', followUp: 'Follow-up completed' }[
    event.status
  ];
  const line = verb + ' · ' + parent + ' / ' + (flowLine(event.name) || 'Worker');
  const counts = [
    ...(started ? [String(started) + ' started'] : []),
    ...(completed ? [String(completed) + ' completed'] : []),
    ...(followUps ? [String(followUps) + (followUps === 1 ? ' follow-up' : ' follow-ups')] : []),
  ].join(' · ');
  transcript.push({
    role: 'notice',
    text: prior ? prior.text + '\n' + line : line,
    agentActivity: true,
    nested: { started, completed, followUps },
    disclosure: {
      id: 'nested:' + String(transcript.length),
      summary: 'Nested agents · ' + counts,
      compact: 'Nested · ' + counts,
    },
  });
  return { ...state, transcript };
}

interface Group {
  readonly index: number;
  readonly attention: Set<string>;
  hasFailure?: true;
  count: number;
}

/** Session-private identities, never reconstructed from displayed or stored text. */
export function createLaunchSummary() {
  const byWorker = new Map<string, Group>();
  let current: { readonly turnKey: number; readonly group: Group } | undefined;

  function paint(state: SessionViewState, group: Group): SessionViewState {
    const launches: LaunchCounts = {
      count: group.count,
      attention: group.attention.size,
      ...(group.attention.size && !group.hasFailure ? { grantsOnly: true } : {}),
    };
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
      if (!group || (group.hasFailure && group.attention.has(workerId))) return state;
      group.hasFailure = true;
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
  return {
    role: 'notice' as const,
    agentActivity: true as const,
    launches,
    text: launchText(launches),
  };
}

/** Only fixed, single-cell host labels and numeric counts. */
export function launchText(
  { count, attention, grantsOnly }: LaunchCounts,
  cols = Infinity,
  separator = ' · ',
): string {
  const workers = String(count) + (count === 1 ? ' worker' : ' workers');
  const issue = grantsOnly
    ? String(attention) + ' with fewer tools'
    : String(attention) + (attention === 1 ? ' needs attention' : ' need attention');
  const full = ['Started ' + workers, ...(attention ? [issue] : []), '/activity'].join(separator);
  if (full.length <= cols) return full;
  const alert = String(attention) + (attention === 1 ? ' alert' : ' alerts');
  const short = [workers, ...(attention ? [alert] : []), '/activity'].join(separator);
  if (short.length <= cols) return short;
  return attention ? alert + ' /activity' : String(count) + ' /activity';
}
