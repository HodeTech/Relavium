import { Box } from 'ink';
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

/** How long a settled worker stays in the dock after it ends; `/activity` keeps the full history. */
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

/**
 * The workers the dock keeps: live work first (oldest first, as started), then the most recently settled ones
 * within {@link AGENTS_PANEL_RECENT_MS}. A worker older than the window remains reachable through `/activity`.
 */
export function visibleAgents(
  workers: readonly DelegationSnapshot[],
  nowMs: number,
): readonly DelegationSnapshot[] {
  const live = workers.filter(isLive);
  const recent = workers
    .filter(
      (worker) =>
        !isLive(worker) &&
        worker.endedAt !== undefined &&
        nowMs - worker.endedAt <= AGENTS_PANEL_RECENT_MS,
    )
    .sort((left, right) => (right.endedAt ?? 0) - (left.endedAt ?? 0));
  return [...live, ...recent];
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

function countWords(working: number, waiting: number, settled: number, separator: string): string {
  const parts: string[] = [];
  if (working > 0) parts.push(`${String(working)} working`);
  if (waiting > 0) parts.push(`${String(waiting)} waiting`);
  if (settled > 0) parts.push(`${String(settled)} settled`);
  return parts.length === 0 ? 'no live workers' : parts.join(separator);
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

/**
 * The delegated-agents dock (Phase 2.6.N): a one-line status above the composer, expanded by `Down` on an empty
 * composer into a small selectable list. It reads live snapshots every frame; it never starts or steers work. The
 * full result, the stop action and the untruncated task stay in `/activity`, which is why `Enter` opens that popup;
 * that one inspection is allowed through a running turn (ADR-0148 §2's turn gate has the activity exception).
 */
export function AgentsPanel(
  props: Readonly<{
    workers: readonly DelegationSnapshot[];
    /** Inline workflow runs and the hosted saved run this chat holds, for the one-line work status. */
    workflows?: number | undefined;
    state: AgentsPanelState;
    nowMs: number;
    color: boolean;
    /** A turn is streaming: `Esc` is the abort, not the dock's close key. */
    running?: boolean;
  }>,
): ReactElement | undefined {
  const plain = usePlainGlyphs(props.color);
  const separator = legendSeparator(plain);
  const visible = visibleAgents(props.workers, props.nowMs);
  const workflows = props.workflows ?? 0;
  if (visible.length === 0 && workflows === 0) return undefined;
  const active = visible.filter(isLive);
  const waiting = active.filter((worker) => worker.question !== undefined).length;
  const working = active.length - waiting;
  const settled = visible.length - active.length;
  const selected = Math.max(0, Math.min(props.state.selected, Math.max(visible.length - 1, 0)));
  const workflowWords = `${String(workflows)} workflow${workflows === 1 ? '' : 's'}`;
  const header =
    visible.length === 0
      ? `Workflows${separator}${workflowWords}`
      : workflows === 0
        ? `Agents${separator}${countWords(working, waiting, settled, separator)}`
        : `Agents${separator}${countWords(working, waiting, settled, separator)}${separator}${workflowWords}`;
  const hint = props.state.open
    ? legendItems(
        [
          { keys: '↑/↓', verb: 'select' },
          { keys: 's', verb: 'stop' },
          { keys: 'Enter', verb: 'details' },
          { keys: 'Esc', verb: props.running === true ? 'stops the turn' : 'close' },
        ],
        plain,
      )
    : legendItems([{ keys: '↓', verb: 'open' }], plain);
  return (
    <Box flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Box>
        <EmphText emphasis="bold">{header}</EmphText>
        <Box flexGrow={1} />
        <Box flexShrink={0}>
          <DecisionLegend row={hint} color={props.color} />
        </Box>
      </Box>
      {props.state.open && (
        <Box flexDirection="column">
          {visible.slice(0, AGENTS_PANEL_MAX_ROWS).map((worker, index) => (
            <WorkerRow
              key={worker.id}
              worker={worker}
              selected={index === selected}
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
