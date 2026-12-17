import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ChatKey } from './chat-input.js';
import type { ChatStoreController } from './chat-store.js';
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

interface DecisionReader {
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
  const returnToTail = useRef<boolean | undefined>(undefined);
  useLayoutEffect(() => {
    returnToTail.current = undefined;
    return store?.subscribe(() => {
      if (returnToTail.current === undefined) return;
      const s = store.getSnapshot();
      if (s.approval || s.question || s.checkpoint) return;
      const following = returnToTail.current;
      returnToTail.current = undefined;
      if (following) apply(INITIAL_SCROLL);
    });
  }, [store]);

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
    return (
      snapshot !== undefined &&
      (snapshot.review !== undefined
        ? snapshot.review.kind === 'approval' && snapshot.review.screen === 'card'
        : snapshot.question !== undefined || snapshot.checkpoint !== undefined)
    );
  }

  function move(motion: ScrollMotion, count: number) {
    if (store === undefined || !accepts()) return false;
    // Do not send this key to the evidence reader or the answer reducer.
    // Navigation is foreign input, including for an armed session grant.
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
        if (s?.review?.denial === undefined && s?.question?.field === undefined)
          return move('bottom', 1);
      }
      return false;
    },
    wheel(mouse: { row: number; column: number; direction: 'up' | 'down' }) {
      const { top, height, left, width } = reader.measured.current;
      if (
        mouse.row <= top ||
        mouse.row > top + height ||
        mouse.column <= left ||
        mouse.column > left + width
      )
        return false;
      return move(mouse.direction === 'up' ? 'line-up' : 'line-down', WHEEL_LINES);
    },
  };
}
