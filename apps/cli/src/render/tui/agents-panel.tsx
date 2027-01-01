import { countWorkers, workerCountsText } from '../../delegation/worker-counts.js';
import { Box, useApp } from 'ink';
import type { WorkerPage } from '../../delegation/worker-activity.js';
import type { HostedActivityPort } from '../../home/hosted-activity.js';
import { useCallback, useEffect, useReducer, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import type { DelegationSnapshot } from '@relavium/shared';

import { SELECTED_ROW } from './emphasis.js';
import { EmphText } from './emphasis-view.js';
import { DecisionLegend } from './decision-legend.js';
import { legendItems, legendSeparator } from './legend.js';
import { Text, usePlainGlyphs } from './text.js';

import { formatElapsed, formatWorkerCost } from '../notation.js';
import { flowLine } from './flow-text.js';
import { glyphOf, toneOf, wordOf, type StatusGlyphRole } from './glyphs.js';

/** Visibility window after the last current settlement. */
export const AGENTS_PANEL_RECENT_MS = 60_000;

/** The rows the dock draws at once. The full `/activity` popup lists every worker. */
export const AGENTS_PANEL_MAX_ROWS = 6;

export interface AgentsPanelState {
  readonly open: boolean;
  readonly selected: number;
}

function statusRole(worker: DelegationSnapshot): StatusGlyphRole {
  switch (worker.status) {
    case 'starting':
      return 'starting';
    case 'running':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'stopped':
      return 'cancelled';
    case 'idle':
      return 'pending';
  }
}

function isLive(worker: DelegationSnapshot): boolean {
  return worker.status === 'starting' || worker.status === 'running';
}

/** Age controls visibility only. While open, count the same current workers as Activity. */
export function visibleAgents(
  workers: readonly DelegationSnapshot[],
  nowMs: number,
): readonly DelegationSnapshot[] {
  return workers.some(
    (worker) =>
      isLive(worker) ||
      (worker.endedAt !== undefined && nowMs - worker.endedAt <= AGENTS_PANEL_RECENT_MS),
  )
    ? workers
    : [];
}

// Activity still owns admission order and the selected index. Keep that
// exact worker visible without sorting the full list on each repaint.
function dockWorkers(
  workers: readonly DelegationSnapshot[],
  selected: DelegationSnapshot | undefined,
) {
  if (workers.length <= AGENTS_PANEL_MAX_ROWS) return workers;
  const waiting: DelegationSnapshot[] = [];
  const live: DelegationSnapshot[] = [];
  const older: DelegationSnapshot[] = [];
  const bucketForWorker = (worker: DelegationSnapshot) => {
    if (worker.question !== undefined) return waiting;
    if (isLive(worker)) return live;
    return older;
  };
  for (const worker of workers) {
    const rows = bucketForWorker(worker);
    if (rows.length < AGENTS_PANEL_MAX_ROWS) rows.push(worker);
  }
  const dock = [...waiting, ...live, ...older].slice(0, AGENTS_PANEL_MAX_ROWS);
  if (selected && !dock.includes(selected)) dock[AGENTS_PANEL_MAX_ROWS - 1] = selected;
  return dock;
}

export function workflowCount(port: HostedActivityPort | undefined): number {
  if (!port) return 0;
  const hosted = port.snapshot();
  return (
    (port.inline?.liveCount?.() ??
      port.inline?.list().filter((row) => !port.history?.inline.has(row.id)).length ??
      0) + (hosted.active !== undefined || hosted.last !== undefined || hosted.launching ? 1 : 0)
  );
}

export function dockExpiresAt(page: WorkerPage): number | undefined {
  const { running, waiting, failed } = page.counts;
  if (running || waiting || (page.unresolved ?? failed)) return;
  return page.latestEndedAt === undefined ? 0 : page.latestEndedAt + AGENTS_PANEL_RECENT_MS + 1;
}

function visiblePage(page: WorkerPage, now: number): boolean {
  const expiry = dockExpiresAt(page);
  return page.counts.current > 0 && (expiry === undefined || now < expiry);
}

// Release and comparison owners do not publish ordinary worker rows.
// Subscribe to presence only. Progress belongs to the local inspector.
function liveReviews(port: HostedActivityPort | undefined) {
  const operator = port?.delegations?.operator;
  const release = operator?.release?.current;
  const comparison = operator?.comparison?.current;
  if (operator?.integration) {
    const total = 1 + Number(!!release) + Number(!!comparison);
    return total === 1 ? 'Integration review' : total + ' reviews';
  }
  if (release) {
    if (comparison) return '2 reviews';
    return 'Release review';
  }
  if (comparison) return 'Independent readings';
  return undefined;
}
export function useReviewDock(port: HostedActivityPort | undefined) {
  const op = port?.delegations?.operator;
  const subscribe = useCallback(
    (listener: () => void) => {
      const release = op?.release?.subscribe(listener);
      const comparison = op?.comparison?.subscribe(listener);
      return () => {
        release?.();
        comparison?.();
      };
    },
    [op],
  );
  return useSyncExternalStore(subscribe, () => liveReviews(port));
}

export function activityAvailable(
  port: HostedActivityPort | undefined,
  fallback: (() => readonly DelegationSnapshot[]) | undefined,
  now: number,
): boolean {
  if (!port) return false;
  const page = port.delegations?.operator?.snapshot();
  return (
    (page ? visiblePage(page, now) : visibleAgents(fallback?.() ?? [], now).length > 0) ||
    workflowCount(port) > 0 ||
    !!liveReviews(port)
  );
}

const noSubscription = () => () => undefined;
const noPage = () => undefined;

/** One stable snapshot per change, with a single cancellable expiry wake-up. */
export function useWorkerDock(port: HostedActivityPort | undefined): WorkerPage | undefined {
  const op = port?.delegations?.operator;
  const page = useSyncExternalStore(op?.subscribe ?? noSubscription, op?.snapshot ?? noPage);
  const [, wake] = useReducer((revision: number) => revision + 1, 0);
  // The dock uses just the current count. A node update may repaint the inspector, never an idle dock.
  useSyncExternalStore(port?.subscribe ?? noSubscription, () => workflowCount(port));
  useSyncExternalStore(port?.inline?.subscribe ?? port?.inline?.observe ?? noSubscription, () =>
    workflowCount(port),
  );
  const expiry = page && dockExpiresAt(page);
  useEffect(() => {
    if (!expiry) return;
    const timeout = setTimeout(wake, Math.max(0, expiry - Date.now()));
    timeout.unref();
    return () => clearTimeout(timeout);
  }, [expiry]);
  return page;
}

/** The number of rows the dock would occupy, for the prompt's own row budget. */
export function agentsPanelHeight(
  state: AgentsPanelState,
  visibleCount: number,
  workflows = 0,
): number {
  if (visibleCount === 0 && workflows === 0) return 0;
  if (!state.open || visibleCount === 0) return 1;
  // The header, up to six worker rows, and the one "N more" row when the list overflows.
  return (
    1 +
    Math.min(visibleCount, AGENTS_PANEL_MAX_ROWS) +
    (visibleCount > AGENTS_PANEL_MAX_ROWS ? 1 : 0)
  );
}

function WorkerRow(
  props: Readonly<{
    worker: DelegationSnapshot;
    selected: boolean;
    color: boolean;
  }>,
): ReactElement {
  const plain = usePlainGlyphs(props.color);
  const separator = legendSeparator(plain);
  const role = statusRole(props.worker);
  const mark = glyphOf(role, plain);
  const word = props.worker.question === undefined ? wordOf(role) : 'waiting';
  const spend =
    props.worker.costComplete !== true || props.worker.costMicrocents > 0
      ? formatWorkerCost(props.worker).full.replaceAll(' · ', separator)
      : '';
  const tail = [formatElapsed(props.worker.elapsedMs), spend].filter((part) => part.length > 0);
  const pending =
    props.worker.pendingMessages > 0
      ? `${separator}${String(props.worker.pendingMessages)} queued`
      : '';
  return (
    <Box>
      <Text>{props.selected ? glyphOf('selection', plain) : ' '} </Text>
      <Text {...(props.color ? { color: toneOf(role) } : {})}>{mark} </Text>
      <Box flexShrink={1} minWidth={0}>
        <EmphText emphasis={props.selected ? SELECTED_ROW : undefined} wrap="truncate-end">
          {`${flowLine(props.worker.name)}${separator}${word}${pending}`}
        </EmphText>
        <Text dimColor wrap="truncate-end">
          {`  ${flowLine(props.worker.question ?? props.worker.task)}`}
        </Text>
      </Box>
      <Box flexGrow={1} />
      <Box flexShrink={0}>
        <Text dimColor>{tail.join(separator)}</Text>
      </Box>
    </Box>
  );
}

export function visibleWorkerCount(
  page: WorkerPage | undefined,
  fallback: readonly DelegationSnapshot[],
  now: number,
): number {
  if (page) {
    if (visiblePage(page, now)) return page.counts.current;
    return 0;
  }
  return visibleAgents(fallback, now).length;
}

/** One status line above the composer. Down opens the Activity popup. */
export function AgentsPanel(
  props: Readonly<{
    workers: readonly DelegationSnapshot[];
    page?: WorkerPage | undefined;
    /** Inline workflow runs and the hosted saved run this chat holds, for the one-line work status. */
    workflows?: number | undefined;
    review?: ReturnType<typeof liveReviews>;
    state: AgentsPanelState;
    nowMs: number;
    columns?: number;
    color: boolean;
    /** A turn is streaming: `Esc` is the abort, not the dock's close key. */
    running?: boolean;
  }>,
): ReactElement | undefined {
  const plain = usePlainGlyphs(props.color);
  const app = useApp();
  // A launch can otherwise wait another full frame behind the Home transition.
  // Flush only a new label. This gives no authority to accept a decision.
  useEffect(() => {
    if (props.review) void app.waitUntilRenderFlush().catch(() => undefined);
  }, [app, props.review]);
  const separator = legendSeparator(plain);
  const visibleWorkers = () => {
    if (props.page) {
      if (visiblePage(props.page, props.nowMs)) return props.page.workers;
      return [];
    }
    return visibleAgents(props.workers, props.nowMs);
  };
  const visible = visibleWorkers();
  const workflows = props.workflows ?? 0;
  if (visible.length === 0 && workflows === 0 && !props.review) return undefined;
  const counts = (visible.length ? props.page?.counts : undefined) ?? countWorkers(visible);
  const summary = workerCountsText(counts, separator);
  const selected = visible[Math.max(0, Math.min(props.state.selected, visible.length - 1))];
  const shortcut = legendItems(
    [
      { keys: '↓', verb: 'open' },
      { keys: 'Ctrl+↓', verb: 'with draft' },
    ],
    plain,
  );
  const workerHeadings = () => {
    const workflowWords = `${String(workflows)} workflow${workflows === 1 ? '' : 's'}`;
    const alerts = (n: number) => String(n) + ' alert' + (n === 1 ? '' : 's');
    const unresolved = props.page?.unresolved ?? 0;
    const activityDetails = () => {
      if (props.review)
        return [
          'Activity',
          ...(unresolved ? [alerts(unresolved)] : []),
          props.review,
          ...(visible.length ? [summary] : []),
          ...(workflows ? [workflowWords] : []),
        ].join(separator);
      if (visible.length === 0) return `Activity${separator}${workflowWords}`;
      return [
        'Activity',
        summary,
        ...(unresolved ? [alerts(unresolved)] : []),
        ...(workflows ? [workflowWords] : []),
      ].join(separator);
    };
    const detailed = activityDetails();
    const attention =
      props.page?.attention ?? counts.waiting + (props.page?.unresolved ?? counts.failed);
    const focus = ['Activity', ...(attention ? [alerts(attention)] : [])].join(separator);
    const review = [focus, props.review].join(separator);
    const compactActivity = () => {
      if (props.review) {
        if (review.length + (plain ? 12 : 9) <= (props.columns ?? 80)) return review;
        return focus;
      }
      // Prefer a specific question count to a generic alert count. Keep
      // distinct attention totals when a waiting worker also has an alert.
      const room = (props.columns ?? 80) - (plain ? 12 : 9);
      const progress = [
        'Activity',
        ...(counts.waiting ? [String(counts.waiting) + ' waiting'] : []),
        ...(unresolved ? [alerts(unresolved)] : []),
        ...(counts.running ? [String(counts.running) + ' running'] : []),
        ...(workflows ? [workflowWords] : []),
      ].join(separator);
      if (counts.waiting && !counts.failed && progress.length <= room) return progress;
      return [
        'Activity',
        ...(attention ? [alerts(attention)] : []),
        String(counts.current) + (counts.current === 1 ? ' worker' : ' workers'),
        ...(workflows ? [workflowWords] : []),
      ].join(attention ? ' ' : separator);
    };
    const compact = compactActivity();
    return { detailed, compact };
  };
  const { detailed, compact } = workerHeadings();
  // Counts and labels above are fixed single-cell text. Keep the opener on the same line.
  const openerWidth = plain ? 12 : 9;
  const activityHeader = () => {
    if (
      visible.length &&
      !props.state.open &&
      detailed.length + (props.review ? shortcut.text.length + 3 : openerWidth) >
        (props.columns ?? 80)
    )
      return compact;
    return detailed;
  };
  const header = activityHeader();
  const panelHint = () => {
    if (props.state.open)
      return legendItems(
        [
          { keys: '↑/↓', verb: 'select' },
          { keys: 's', verb: 'stop' },
          { keys: 'Enter', verb: 'details' },
          { keys: 'Esc', verb: props.running === true ? 'stops the turn' : 'close' },
        ],
        plain,
      );
    if (header.length + shortcut.text.length + 3 <= (props.columns ?? 80)) return shortcut;
    return legendItems([{ keys: '↓', verb: 'open' }], plain);
  };
  const hint = panelHint();
  // Keep a long control legend separate from the label. Reserve the
  // two side cells and a gap before deciding whether counts will fit.
  const title =
    props.state.open &&
    props.columns !== undefined &&
    header.length + hint.text.length + 3 > props.columns
      ? 'Activity'
      : header;
  return (
    <Box flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Box>
        <EmphText emphasis="bold" wrap="truncate-end">
          {title}
        </EmphText>
        <Box flexGrow={1} minWidth={1} />
        <Box flexShrink={0}>
          <DecisionLegend row={hint} color={props.color} />
        </Box>
      </Box>
      {props.state.open && (
        <Box flexDirection="column">
          {dockWorkers(visible, selected).map((worker) => (
            <WorkerRow
              key={worker.id}
              worker={worker}
              selected={worker === selected}
              color={props.color}
            />
          ))}
          {visible.length > AGENTS_PANEL_MAX_ROWS && (
            <Text dimColor>
              {`${String(visible.length - AGENTS_PANEL_MAX_ROWS)} more${separator}/activity`}
            </Text>
          )}
        </Box>
      )}
    </Box>
  );
}
