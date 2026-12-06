import { useRef, useState } from 'react';

import type { ChatStoreController } from './chat-store.js';
import { chatGrid } from './chat-grid.js';
import type { MouseEvent } from './mouse.js';
import type { ViewportGeometry } from './scroll.js';
import type { TranscriptEntry, ToolCallView } from './session-view-model.js';
import type { DisplayLine, TranscriptAction } from './viewport.js';

export const NO_EXPANDED_GROUPS: ReadonlySet<string> = new Set();

type ToolEntry = Extract<TranscriptEntry, { role: 'tools' }>;
const projectionCache = new WeakMap<
  readonly TranscriptEntry[],
  { expanded: ReadonlySet<string>; entries: readonly TranscriptEntry[] }
>();

/** Presentation only: never replace the store's transcript or lose the original notice identities. */
export function groupToolCalls(
  transcript: readonly TranscriptEntry[],
  expanded: ReadonlySet<string>,
): readonly TranscriptEntry[] {
  const cached = projectionCache.get(transcript);
  if (cached?.expanded === expanded) return cached.entries;
  const entries: TranscriptEntry[] = [];
  for (let index = 0; index < transcript.length; ) {
    const entry = transcript[index];
    if (entry === undefined) break;
    if (entry.role !== 'tools') {
      entries.push(entry);
      index += 1;
      continue;
    }
    const start = index;
    const calls: ToolCallView[] = [];
    let omitted = 0;
    while (index < transcript.length) {
      const next = transcript[index];
      if (next?.role !== 'tools') break;
      for (const call of next.calls) calls.push(call);
      omitted += next.omitted ?? 0;
      index += 1;
    }
    if (calls.length + omitted < 2) {
      for (let i = start; i < index; i += 1) {
        const original = transcript[i];
        if (original !== undefined) entries.push(original);
      }
      continue;
    }
    // Position disambiguates restored histories with repeated provider call IDs.
    const id = `tools:${start}:${calls[0]?.id ?? 'omitted'}`;
    const group: ToolEntry = {
      role: 'tools',
      text: '',
      calls,
      omitted,
      group: { id, expanded: expanded.has(id) },
    };
    entries.push(group);
  }
  const projected =
    entries.length === transcript.length &&
    entries.every((entry, index) => entry === transcript[index])
      ? transcript
      : entries;
  projectionCache.set(transcript, { expanded, entries: projected });
  return projected;
}

export interface ToolInteractionFrame {
  readonly source: readonly TranscriptEntry[];
  readonly lines: readonly DisplayLine[];
  readonly firstRow: number;
  readonly endRow: number;
  readonly measuredWidth: number;
}

/** Only host-authored actions on the actually measured frame are clickable. */
export function toolActionAt(
  frame: ToolInteractionFrame,
  geometry: ViewportGeometry,
  event: Extract<MouseEvent, { kind: 'press' | 'release' }>,
): TranscriptAction | undefined {
  const left = geometry.left - chatGrid(geometry.width).margin;
  const row = event.row - 1 - geometry.top + frame.firstRow;
  if (
    frame.measuredWidth !== geometry.width ||
    event.column - 1 < left ||
    event.column - 1 >= left + geometry.width ||
    row < frame.firstRow ||
    row >= frame.endRow
  )
    return undefined;
  return frame.lines[row]?.action;
}

function sameAction(a: TranscriptAction, b: TranscriptAction): boolean {
  return a.kind === b.kind && a.id === b.id;
}

/** A growing tail group can replace a row while a drag is in progress. Never copy a different anchor. */
export function sameSelectionAnchor(
  before: DisplayLine | undefined,
  after: DisplayLine | undefined,
): boolean {
  if (before === after) return true;
  if (before === undefined || after === undefined) return false;
  if (before.text !== after.text || before.style !== after.style || before.margin !== after.margin)
    return false;
  if (before.action === undefined) return after.action === undefined;
  if (after.action === undefined) return false;
  return sameAction(before.action, after.action);
}

/**
 * Whether every existing row in the selected range still has the content the person pinned. Checking only the
 * endpoints lets a changed group header or interior row copy text the person never saw; a row the pinned frame
 * never had (an append in the same tick, or a selection that extends past the viewport) is allowed when it exists
 * live. Appends BELOW the range are not inspected, so an otherwise unchanged selection stays valid.
 */
export function selectionStillPinned(
  pinned: readonly DisplayLine[],
  rows: readonly DisplayLine[],
  startLine: number,
  endLine: number,
): boolean {
  const first = Math.min(startLine, endLine);
  const last = Math.max(startLine, endLine);
  for (let line = first; line <= last; line += 1) {
    const measured = pinned[line];
    const live = rows[line];
    if (measured === undefined) {
      if (live === undefined) return false;
      continue;
    }
    if (!sameSelectionAnchor(measured, live)) return false;
  }
  return true;
}

/** Shared by both interactive chat hosts. A plain click acts; a drag always remains text selection. */
export function useToolGroups(
  owner: ChatStoreController | undefined,
  /**
   * The wrapped rows as they are NOW, not as the last `onFrame` measured them. A press on a row that an append
   * created in the same tick must pin that live row; otherwise the release compares against a frame that never
   * contained it and silently drops the copy.
   */
  liveFrame?: () => ToolInteractionFrame | undefined,
) {
  const [state, setState] = useState<{
    owner: ChatStoreController | undefined;
    expanded: ReadonlySet<string>;
  }>({ owner, expanded: NO_EXPANDED_GROUPS });
  const current = useRef(state);
  const visible = useRef<ToolInteractionFrame | undefined>(undefined);
  const anchor = useRef<{ owner: ChatStoreController; frame: ToolInteractionFrame } | undefined>(
    undefined,
  );
  const pressed = useRef<
    | {
        owner: ChatStoreController;
        action: TranscriptAction;
        row: number;
        column: number;
        frame: ToolInteractionFrame;
      }
    | undefined
  >(undefined);

  const expanded = state.owner === owner ? state.expanded : NO_EXPANDED_GROUPS;
  const currentExpanded = () =>
    current.current.owner === owner ? current.current.expanded : NO_EXPANDED_GROUPS;

  return {
    expanded,
    currentExpanded,
    onFrame: (frame: ToolInteractionFrame) => {
      visible.current = frame;
    },
    cancelClick: () => {
      pressed.current = undefined;
    },
    canCopySelection: (startLine: number, endLine: number, rows: readonly DisplayLine[]) => {
      const pin = anchor.current;
      if (pin === undefined) return true;
      if (pin.owner !== owner) return false;
      return selectionStillPinned(pin.frame.lines, rows, startLine, endLine);
    },
    routeClick: (event: MouseEvent, geometry: ViewportGeometry) => {
      const frame = visible.current;
      if (event.kind !== 'press' && event.kind !== 'release') {
        pressed.current = undefined;
        return undefined;
      }
      const action = frame === undefined ? undefined : toolActionAt(frame, geometry, event);
      if (event.kind === 'press') {
        const pinned = liveFrame?.() ?? frame;
        anchor.current =
          owner !== undefined && frame !== undefined && event.button === 'left'
            ? { owner, frame: pinned ?? frame }
            : undefined;
        pressed.current =
          owner !== undefined &&
          frame !== undefined &&
          frame.source === owner.getSnapshot().state.transcript &&
          event.button === 'left' &&
          action !== undefined &&
          !event.modifiers.shift &&
          !event.modifiers.alt &&
          !event.modifiers.ctrl
            ? { owner, action, frame, row: event.row, column: event.column }
            : undefined;
        return undefined;
      }
      const press = pressed.current;
      pressed.current = undefined;
      anchor.current = undefined;
      if (
        owner === undefined ||
        press?.owner !== owner ||
        frame === undefined ||
        frame.source !== owner.getSnapshot().state.transcript ||
        frame.lines !== press.frame.lines ||
        frame.firstRow !== press.frame.firstRow ||
        action === undefined ||
        !sameAction(action, press.action) ||
        event.row !== press.row ||
        event.column !== press.column ||
        (event.button !== 'left' && event.button !== undefined)
      )
        return undefined;
      if (action.kind === 'tool-detail') {
        owner.openDetails(action.id);
        return undefined;
      }
      const next = new Set(currentExpanded());
      if (next.has(action.id)) next.delete(action.id);
      else next.add(action.id);
      current.current = { owner, expanded: next };
      setState(current.current);
      // Keep the disclosure in place, rather than following the newly grown tail.
      return frame.firstRow;
    },
  };
}

/** A wheel may navigate a read-only details screen, never a pending approval. */
export function scrollToolDetails(
  store: ChatStoreController | undefined,
  direction: 'up' | 'down',
): boolean {
  const snapshot = store?.getSnapshot();
  if (
    store === undefined ||
    snapshot?.review?.kind !== 'details' ||
    snapshot.approval !== undefined ||
    snapshot.question !== undefined ||
    snapshot.checkpoint !== undefined ||
    snapshot.instructionConsent !== undefined
  )
    return false;
  // Each navigation invalidates the measured page. One movement per physical wheel notch.
  store.handleReviewInput('', direction === 'up' ? { upArrow: true } : { downArrow: true });
  return true;
}
