import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ChatKey } from './chat-input.js';
import { chatGrid } from './chat-grid.js';
import {
  reflowTranscriptOffset,
  transcriptAnchor,
  transcriptRows,
  type TranscriptAnchor,
} from './chat-projection.js';
import { groupToolCalls, type noteMode } from './tool-groups.js';
import type { ChatStoreController, ChatStoreSnapshot } from './chat-store.js';
import type { OverlayFlags } from './overlay-flags.js';
import {
  INITIAL_SCROLL,
  reduceScroll,
  WHEEL_LINES,
  type ScrollGeometry,
  type ScrollMotion,
  type ScrollState,
  type ViewportGeometry,
} from './scroll.js';

export function decisionReadingKey(snapshot: ChatStoreSnapshot): 'End' | 'PgDn' | undefined {
  if (snapshot.instructionConsent !== undefined) return undefined;
  const review = snapshot.review;
  if (review !== undefined) {
    if (review.kind !== 'approval' || review.screen !== 'card') return undefined;
    return review.denial === undefined ? 'End' : 'PgDn';
  }
  if (snapshot.question !== undefined)
    return snapshot.question.field === undefined ? 'End' : 'PgDn';
  return snapshot.checkpoint === undefined ? undefined : 'End';
}

interface DecisionReader {
  readonly columns: number;
  readonly notes: ReturnType<typeof noteMode>;
  readonly plain: boolean;
  readonly expanded: () => ReadonlySet<string>;
  readonly store: ChatStoreController | undefined;
  readonly overlays: () => OverlayFlags;
  readonly measured: RefObject<ViewportGeometry>;
  readonly geometry: () => ScrollGeometry;
  readonly scroll: RefObject<ScrollState>;
  readonly apply: (state: ScrollState) => void;
}

/** A decision keeps keyboard ownership. Only the transcript's viewport changes.
 * Full inspection, repository disclosures and picker pages keep their keys. */
export function useDecisionScroll(reader: DecisionReader) {
  const { store, scroll, apply } = reader;
  // Re-anchoring to a rounded row at each resize drifts backwards. A
  // real navigation chooses a new anchor, a width change only projects it.
  const anchor = useRef<
    | { point: TranscriptAnchor; columns: number; notes: DecisionReader['notes']; mapped: number }
    | undefined
  >(undefined);
  const returnToTail = useRef<boolean | undefined>(undefined);
  useLayoutEffect(() => {
    returnToTail.current = undefined;
    anchor.current = undefined;
    return store?.subscribe(() => {
      if (returnToTail.current === undefined && anchor.current === undefined) return;
      const s = store.getSnapshot();
      if (s.approval || s.question || s.checkpoint) return;
      anchor.current = undefined;
      const following = returnToTail.current;
      returnToTail.current = undefined;
      if (following) apply(INITIAL_SCROLL);
    });
  }, [store]);

  useLayoutEffect(() => {
    if (!store || reader.columns < 1) return;
    const snapshot = store.getSnapshot();
    if (
      scroll.current.following ||
      (!snapshot.approval && !snapshot.question && !snapshot.checkpoint)
    ) {
      anchor.current = undefined;
      return;
    }
    const current = anchor.current;
    if (
      current?.mapped === scroll.current.offset &&
      current.columns === reader.columns &&
      current.notes === reader.notes
    )
      return;
    const rows = transcriptRows(
      groupToolCalls(
        snapshot.state.transcript,
        reader.expanded(),
        snapshot.toolDisplays,
        reader.notes,
      ),
      chatGrid(reader.columns),
      snapshot.color,
      snapshot.toolDisplays,
      undefined,
      reader.plain,
    );
    const point =
      current?.mapped === scroll.current.offset
        ? current.point
        : transcriptAnchor(rows, scroll.current.offset);
    if (!point) return;
    const mapped = reflowTranscriptOffset(rows, point) ?? scroll.current.offset;
    anchor.current = { point, columns: reader.columns, notes: reader.notes, mapped };
    if (mapped !== scroll.current.offset) apply({ offset: mapped, following: false });
  });
  function accepts() {
    const flags = reader.overlays();
    if (
      flags.nativePrompt ||
      flags.nativeActionBusy ||
      flags.popup ||
      flags.screen ||
      flags.exitGuard ||
      flags.replacesBody ||
      flags.instructionConsent
    )
      return false;
    const snapshot = store?.getSnapshot();
    return snapshot !== undefined && decisionReadingKey(snapshot) !== undefined;
  }

  function move(motion: ScrollMotion, count: number) {
    if (store === undefined || !accepts()) return false;
    // Do not send this key to the evidence reader or the answer reducer.
    // Navigation is foreign input, including for an armed session grant.
    anchor.current = undefined;
    store.noteForeignInput();
    const geometry = reader.geometry();
    let state = scroll.current;
    returnToTail.current ??= state.following;
    for (let i = 0; i < count; ++i) state = reduceScroll(state, motion, geometry);
    apply(state);
    return true;
  }

  return {
    key(key: ChatKey) {
      if (key.pageUp) return move('page-up', 1);
      if (key.pageDown) return move('page-down', 1);
      if (key.end) {
        const s = store?.getSnapshot();
        if (s && decisionReadingKey(s) === 'End') return move('bottom', 1);
      }
      return false;
    },
    wheel(mouse: { row: number; column: number; direction: 'up' | 'down' }) {
      const { top, height, left, width, boxLeft = left } = reader.measured.current;
      if (
        mouse.row <= top ||
        mouse.row > top + height ||
        mouse.column <= boxLeft ||
        mouse.column > boxLeft + width
      )
        return false;
      return move(mouse.direction === 'up' ? 'line-up' : 'line-down', WHEEL_LINES);
    },
  };
}
