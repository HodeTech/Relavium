import { useRef, useSyncExternalStore } from 'react';
import { reflowTranscriptOffset, transcriptAnchor } from './chat-projection.js';

import type { ChatStoreController } from './chat-store.js';
import { useMouseHints } from './text.js';
import { chatGrid } from './chat-grid.js';
import type { MouseEvent } from './mouse.js';
import type { ScrollState, ViewportGeometry } from './scroll.js';
import type { TranscriptEntry } from './session-view-model.js';
import type { DisplayLine, TranscriptAction } from './viewport.js';

import { NO_EXPANDED_GROUPS } from './tool-fold.js';
export { NO_EXPANDED_GROUPS, groupToolCalls, noteMode } from './tool-fold.js';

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
  if (
    before.toolOrigin !== after.toolOrigin &&
    (before.toolOrigin?.length !== after.toolOrigin?.length ||
      before.toolOrigin?.some((call, index) => after.toolOrigin?.[index] !== call))
  )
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

const noSubscription = () => () => {};

/** Shared by both interactive chat hosts. A plain click acts; a drag always remains text selection. */
export function useToolGroups(
  owner: ChatStoreController | undefined,
  /**
   * The wrapped rows as they are NOW, not as the last `onFrame` measured them. A press on a row that an append
   * created in the same tick must pin that live row; otherwise the release compares against a frame that never
   * contained it and silently drops the copy.
   */
  liveFrame: () => ToolInteractionFrame | undefined,
  reflow: (offset: number | undefined) => void,
) {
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

  const currentExpanded = () => owner?.getSnapshot().expandedGroups ?? NO_EXPANDED_GROUPS;
  // Home normally repaints only its chat region. The root also owns the
  // selection and scroll position, so subscribe to just the disclosure set.
  const expanded = useSyncExternalStore(owner?.subscribe ?? noSubscription, currentExpanded);
  const displayedGroups = useRef(expanded);
  const openedByClick = useRef<string | undefined>(undefined);
  // Keep the exact pause we introduced. Any deliberate navigation replaces
  // the anchor and therefore cancels the automatic return to the tail.
  const notePause = useRef<object | undefined>(undefined);
  const mouse = useMouseHints();
  return {
    mouse,
    expanded,
    currentExpanded,
    onFrame: (frame: ToolInteractionFrame) => {
      const before = visible.current;
      const changed = displayedGroups.current !== expanded;
      displayedGroups.current = expanded;
      visible.current = frame;
      // Expansion changes the wrapped rows but leaves one entry per group.
      // Map the first visible row within its entry, even when /details owns input.
      const clicked = openedByClick.current;
      if (changed) openedByClick.current = undefined;
      if (changed && before?.source === frame.source) {
        const point = transcriptAnchor(before.lines, before.firstRow);
        let offset = point && reflowTranscriptOffset(frame.lines, point);
        if (clicked && expanded.has(clicked)) {
          // A disclosure on the last visible row would otherwise open below
          // the viewport. Keep the header and make room for its first rows.
          const head = frame.lines.findIndex(
            (line) => line.action?.kind === 'tool-group' && line.action.id === clicked,
          );
          if (head >= 0) {
            const height = before.endRow - before.firstRow;
            const reveal = Math.min(head, Math.min(head + 6, frame.lines.length) - height);
            offset = Math.min(head, Math.max(offset ?? 0, reveal));
          }
        }
        reflow(offset);
      }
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
    routeClick: (
      event: MouseEvent,
      geometry: ViewportGeometry,
      scroll: ScrollState,
    ): ScrollState | undefined => {
      const frame = visible.current;
      if (event.kind !== 'press' && event.kind !== 'release') {
        pressed.current = undefined;
        return undefined;
      }
      const action = frame === undefined ? undefined : toolActionAt(frame, geometry, event);
      if (event.kind === 'press') {
        const pressRow = (): undefined => {
          if (event.row <= geometry.top || event.row > geometry.top + geometry.height) {
            pressed.current = undefined;
            return undefined;
          }
          const pinned = liveFrame() ?? frame;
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
        };
        return pressRow();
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
      const toggleGroup = (): ScrollState | undefined => {
        const opening = !currentExpanded().has(action.id);
        openedByClick.current = opening ? action.id : undefined;
        owner.toggleToolGroup(action.id);
        const pause = { offset: frame.firstRow, following: false, noteAnchor: {} };
        const row = event.row - 1 - geometry.top + frame.firstRow;
        const margin = frame.lines[row]?.margin;
        if (margin === 'notice' || margin === 'agentActivity') {
          // A click already restored the pre-gesture follow state. Keep it for
          // notes unless following the new tail would scroll the heading away.
          // onFrame still reflows a reader who deliberately scrolled up.
          const after = liveFrame();
          // Other notes may be inspected during this pause. Only user
          // navigation cancels it. Closing the last obstructing note restores it.
          const pausedForNotes = !!scroll.noteAnchor && notePause.current === scroll.noteAnchor;
          if (
            !opening &&
            pausedForNotes &&
            after &&
            after.lines.length - frame.firstRow <= geometry.height
          ) {
            notePause.current = undefined;
            return { offset: frame.firstRow, following: true };
          }
          if (after && after.lines.length - row <= geometry.height) return undefined;
          if (scroll.following || pausedForNotes) notePause.current = pause.noteAnchor;
        }
        return pause;
      };
      return toggleGroup();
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
