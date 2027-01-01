import { chatGrid } from './chat-grid.js';
import { displayWidth } from './viewport.js';
import { screenText } from './screen-text.js';
import { HOME_MIN_COLS, homeFitsTerminal } from './home-floor.js';
import { parseSessionToolCallId } from '@relavium/shared';
import type { TranscriptEntry, ToolCallView, TurnSummary } from './session-view-model.js';
import type { ToolDisplay } from './tool-display.js';

export const NO_EXPANDED_GROUPS: ReadonlySet<string> = new Set();

type ToolEntry = Extract<TranscriptEntry, { role: 'tools' }>;
// Details and click validation use a keyboard projection. They must not evict
// the pointer surface's wrapped rows while inspecting the same transcript.
const makeProjectionCache = () =>
  new WeakMap<
    readonly TranscriptEntry[],
    {
      displays: ReadonlyMap<string, ToolDisplay> | undefined;
      expanded: ReadonlySet<string>;
      entries: readonly TranscriptEntry[];
    }
  >();

// Keyboard-only readers need the original text when Details cannot open.
// Use the terminal dimensions here, before subtracting the chat chrome.
export function noteMode(mouse: boolean, cols: number, rows: number) {
  if (mouse) return cols < HOME_MIN_COLS ? 'narrowMouse' : 'mouse';
  return homeFitsTerminal(cols, rows) ? 'keyboard' : 'static';
}
const projectionCaches = {
  mouse: makeProjectionCache(),
  narrowMouse: makeProjectionCache(),
  keyboard: makeProjectionCache(),
  static: makeProjectionCache(),
};
type NoteEntry = Extract<TranscriptEntry, { role: 'notice' }>;
const shortNotes = new WeakSet<NoteEntry>();
const minimumWidth = chatGrid(HOME_MIN_COLS).content;
const noteCaches = {
  mouse: new WeakMap<NoteEntry, NoteEntry>(),
  narrowMouse: new WeakMap<NoteEntry, NoteEntry>(),
  keyboard: new WeakMap<NoteEntry, NoteEntry>(),
};

// An append changes the transcript array, but not the earlier notices.
// Reuse each projection so the row cache can retain measured text.
function projectNote(
  entry: NoteEntry,
  mode: keyof typeof projectionCaches,
  expanded: ReadonlySet<string>,
  index: number,
) {
  if (
    mode === 'static' ||
    entry.hostLead ||
    entry.turn ||
    entry.launches ||
    entry.retainedBoundary ||
    (!entry.informational && !entry.disclosure) ||
    (mode !== 'narrowMouse' && shortNotes.has(entry))
  )
    return entry;
  const id = entry.disclosure?.id ?? 'note:' + String(index);
  const open = expanded.has(id);
  const cache = noteCaches[mode];
  const previous = cache.get(entry);
  if (previous?.disclosure?.expanded === open && previous.disclosure.id === id) return previous;
  if (
    mode !== 'narrowMouse' &&
    !entry.disclosure &&
    !entry.text.includes('\n') &&
    displayWidth(screenText(entry.text)) <= minimumWidth
  ) {
    shortNotes.add(entry);
    return entry;
  }
  const disclosure = entry.disclosure ?? {
    id,
    summary: entry.text.split('\n', 1)[0]?.trim() || 'Details',
  };
  const next = {
    ...entry,
    disclosure: { ...disclosure, expanded: open, mouse: mode !== 'keyboard' },
  };
  cache.set(entry, next);
  return next;
}

export function toolOutcome(call: ToolCallView, display?: ToolDisplay): ToolDisplay['outcome'] {
  if (display) return display.outcome;
  if (call.outcome) return call.outcome;
  if (!call.resolved) return 'running';
  if (call.success === true) return 'success';
  if (call.success === false) return 'failure';
  return 'unknown';
}

function foldKind(call: ToolCallView, display?: ToolDisplay) {
  if (
    !(
      call.resolved &&
      !display?.reviewed &&
      !display?.undoUncovered &&
      call.toolId !== 'delegate_task' &&
      call.toolId !== 'invoke_agent' &&
      !call.reviewed &&
      !call.undoUncovered &&
      !call.networkNotSent &&
      !call.webLimit &&
      !call.pageExcerpt &&
      !call.guidedSearch &&
      !call.keyedSearch
    )
  )
    return;
  const outcome = toolOutcome(call, display);
  if (call.toolId !== 'run_workflow') return outcome === 'success' ? 'routine' : undefined;
  if (
    outcome === 'running' ||
    call.workflowStatus === 'queued' ||
    call.workflowCause === 'response_call_limit' ||
    call.writeOutcome
  )
    return;
  return 'workflow';
}

function workflowOverview(
  calls: readonly ToolCallView[],
  displays?: ReadonlyMap<string, ToolDisplay>,
): NonNullable<NonNullable<ToolEntry['group']>['workflows']> {
  const counts = { completed: 0, accepted: 0, failed: 0, refused: 0, denied: 0, unknown: 0 };
  for (const call of calls) {
    const outcome = toolOutcome(call, displays?.get(call.id));
    if (outcome === 'success')
      counts[call.workflowStatus === 'completed' ? 'completed' : 'accepted']++;
    else if (outcome === 'failure')
      counts[call.workflowStatus === 'refused' ? 'refused' : 'failed']++;
    else if (outcome === 'denied') counts.denied++;
    else counts.unknown++;
  }
  const summary = Object.entries(counts)
    .filter(([, n]) => n)
    .map(([label, n]) => n + ' ' + label)
    .join(' · ');
  const workflowOutcome = () => {
    if (counts.unknown) return 'unknown' as const;
    if (counts.failed) return 'failure' as const;
    if (counts.denied || counts.refused) return 'denied' as const;
    return 'success' as const;
  };
  return {
    summary: 'Workflows · ' + summary,
    outcome: workflowOutcome(),
    accepted: counts.accepted > 0,
  };
}

/** Partition live and restored calls by the turn key embedded in the
 * dispatch identity. The store owns one session. An intervening message,
 * omission or exception also closes the current run. Keep the first
 * occurrence stable when later calls arrive or a group is expanded. */
export function groupToolCalls(
  transcript: readonly TranscriptEntry[],
  expanded: ReadonlySet<string>,
  displays?: ReadonlyMap<string, ToolDisplay>,
  mode: keyof typeof projectionCaches = 'keyboard',
): readonly TranscriptEntry[] {
  const projectionCache = projectionCaches[mode];
  const cached = projectionCache.get(transcript);
  if (cached?.expanded === expanded && cached.displays === displays) return cached.entries;
  const output: TranscriptEntry[] = [];
  let pending: ToolCallView[] = [];
  let first: ToolEntry | undefined;
  let lastTurn: number | undefined;
  let lastSlot: number | undefined;
  let kind: ReturnType<typeof foldKind>;
  const repeats = new Map<string, number>();
  const flush = () => {
    const head = pending[0];
    if (!head) return;
    if (pending.length === 1)
      output.push(
        first?.calls.length === 1 && !first.omitted
          ? first
          : { role: 'tools', text: '', calls: pending },
      );
    else {
      const occurrence = repeats.get(head.id) ?? 0;
      repeats.set(head.id, occurrence + 1);
      const id = JSON.stringify(['calls', lastTurn, head.id, occurrence]);
      output.push({
        role: 'tools',
        text: '',
        calls: pending,
        group: {
          id,
          expanded: expanded.has(id),
          ...(kind === 'workflow'
            ? { workflows: workflowOverview(pending, displays) }
            : { routine: true as const }),
        },
      });
    }
    pending = [];
    first = undefined;
  };
  const appendText = (entry: TranscriptEntry, index: number) => {
    if (entry.role === 'notice' && entry.retainedBoundary && output.length === 1) {
      const firstRow = output[0];
      if (firstRow?.role === 'notice' && firstRow.disclosure?.id === 'resume:history')
        output[0] = { ...firstRow, text: firstRow.text + '\n' + entry.text };
      else output.push(entry);
    } else output.push(entry.role === 'notice' ? projectNote(entry, mode, expanded, index) : entry);
  };
  const appendCall = (entry: ToolEntry, call: ToolCallView) => {
    const display = displays?.get(call.id);
    const identity = parseSessionToolCallId(call.id);
    const turn = identity?.turnKey;
    const nextKind = foldKind(call, display);
    if (
      turn !== lastTurn ||
      kind !== nextKind ||
      // Restoration lifts successful delegations into a separate notice.
      // A gap still breaks the workflow sequence in both views.
      (nextKind === 'workflow' && (lastSlot === undefined || identity?.slot !== lastSlot + 1))
    )
      flush();
    lastTurn = turn;
    lastSlot = identity?.slot;
    kind = nextKind;
    if (kind) {
      first ??= entry;
      pending.push(call);
    } else {
      flush();
      output.push(
        entry.calls.length === 1 && !entry.omitted
          ? entry
          : { role: 'tools', text: '', calls: [call] },
      );
    }
  };
  for (const [index, entry] of transcript.entries()) {
    if (entry.role !== 'tools') {
      flush();
      appendText(entry, index);
      continue;
    }
    for (const call of entry.calls) {
      appendCall(entry, call);
    }
    if (entry.omitted) {
      flush();
      output.push({ role: 'tools', text: '', calls: [], omitted: entry.omitted });
    }
  }
  flush();
  const entries =
    output.length === transcript.length && output.every((entry, i) => transcript[i] === entry)
      ? transcript
      : output;
  projectionCache.set(transcript, { expanded, displays, entries });
  return entries;
}

// A list row refers to existing presentation evidence only. Collapsed
// calls may still have a single inspectable member after preview eviction.
export interface DetailRow extends Pick<
  ToolDisplay,
  'toolId' | 'outcome' | 'target' | 'stats' | 'searchSkipped'
> {
  readonly callId?: string | undefined;
  readonly stop?: TurnSummary;
  readonly disclosure?: {
    summary: string;
    note?: boolean;
    nestedEvent?: true;
    body?: string;
    accepted?: boolean;
  };
  readonly group?: { id: string; size: number; expanded: boolean } | undefined;
}

export function detailRows(
  transcript: readonly TranscriptEntry[],
  expanded: ReadonlySet<string>,
  displays: ReadonlyMap<string, ToolDisplay>,
): readonly DetailRow[] {
  const result: DetailRow[] = [];
  const recorded = new Set<string>();
  const workflowDetails = (call: ToolCallView, display: ToolDisplay | undefined) => {
    if (
      call.toolId !== 'run_workflow' ||
      !call.resolved ||
      toolOutcome(call, display) === 'running'
    )
      return {};
    const disclosure =
      call.workflowStatus === 'queued'
        ? { summary: 'Workflow · queued for confirmation', accepted: true }
        : workflowOverview([call], displays);
    return { disclosure };
  };
  const appendDetail = (call: ToolCallView, group: DetailRow['group']) => {
    recorded.add(call.id);
    const display = displays.get(call.id);
    result.push({
      callId: display?.callId,
      toolId: call.toolId,
      outcome: toolOutcome(call, display),
      ...(call.searchSkipped || display?.searchSkipped ? { searchSkipped: true as const } : {}),
      ...workflowDetails(call, display),
      ...(display?.target === undefined ? {} : { target: display.target }),
      ...(display?.stats === undefined ? {} : { stats: display.stats }),
      group,
    });
  };
  const appendGroup = (item: ToolEntry) => {
    const group = item.group && { ...item.group, size: item.calls.length };
    const calls = item.calls;
    if (group && !group.expanded) {
      let first: ToolDisplay | undefined;
      for (const call of calls) {
        recorded.add(call.id);
        first ??= displays.get(call.id);
      }
      result.push({
        group,
        callId: first?.callId,
        toolId: group.size + ' tool calls',
        outcome: group.workflows?.outcome ?? 'success',
        ...(group.workflows ? { disclosure: group.workflows } : {}),
      });
    } else {
      for (const call of calls) {
        appendDetail(call, group);
      }
    }
    if (item.omitted) result.push({ toolId: item.omitted + ' omitted', outcome: 'unknown' });
  };
  for (const item of groupToolCalls(transcript, expanded, displays)) {
    if (item.role === 'assistant' && item.summary?.recovery) {
      result.push({ toolId: 'Stopped turn', outcome: 'unknown', stop: item.summary });
      continue;
    }
    if (item.role === 'notice' && item.disclosure) {
      const { id, expanded, summary } = item.disclosure;
      const group = { id, expanded: !!expanded, size: 1 };
      result.push({
        toolId: 'Note',
        outcome: 'unknown',
        group,
        disclosure: {
          summary,
          note: true,
          ...(expanded && !item.nested ? { body: item.text } : {}),
        },
      });
      // A fixed-height note preview cannot reach the last event in native scrollback.
      if (expanded && item.nested) {
        for (const line of item.text.split('\n')) {
          result.push({
            toolId: 'Note',
            outcome: 'unknown',
            group,
            disclosure: { summary: line, note: true, nestedEvent: true },
          });
        }
      }
      continue;
    }
    if (item.role !== 'tools') continue;
    appendGroup(item);
  }
  for (const entry of displays.values()) if (!recorded.has(entry.callId)) result.push(entry);
  return result;
}
