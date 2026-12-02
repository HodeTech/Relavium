import { useLayoutEffect } from 'react';

import type { ChatStoreController } from './chat-store.js';
import { useVisibleRenderFlush } from './render-acknowledgement.js';
import type { QueueControls, QueuedMessage } from './type-ahead-queue.js';

/** Mounted only beside the visible preview and action hint. The binding is unique to this frame. */
export function QueueFrame({
  store,
  head,
  controls,
  columns,
  rows,
  removalVisible,
}: {
  readonly store: ChatStoreController;
  readonly head: QueuedMessage;
  readonly controls: QueueControls | undefined;
  readonly columns: number;
  readonly rows: number | undefined;
  readonly removalVisible: boolean;
}): null {
  const flush = useVisibleRenderFlush(undefined);
  useLayoutEffect(() => {
    let visible = false;
    const unbind = store.bindQueueFrame(head, controls, () => visible);
    if (removalVisible) {
      void flush().then(() => {
        visible = true;
      }, unbind);
    }
    return unbind;
  }, [store, head, controls, columns, rows, removalVisible, flush]);
  return null;
}
