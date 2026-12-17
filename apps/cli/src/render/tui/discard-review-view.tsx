import { Box, type DOMElement } from 'ink';
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Text } from './text.js';
import { EmphText } from './emphasis-view.js';
import { DecisionLegend } from './decision-legend.js';
import { exitKey, renderedLegendRows, waitMark } from './legend.js';
import { displayWidth, wrapText } from './viewport.js';
import {
  createMeasuredFrameAcknowledgement,
  reviewTerminalFits,
  TERMINAL_TOO_SMALL_TEXT,
  type TerminalFrameSize,
} from './measured-frame-acknowledgement.js';
import type { DiscardPrompt, DiscardReview } from './discard-review.js';

export function DiscardReviewView(props: {
  readonly review: DiscardReview;
  readonly frame: DiscardPrompt;
  readonly getSize: () => TerminalFrameSize;
  readonly hasCustody: () => boolean;
  readonly flush: () => Promise<void>;
  readonly color: boolean;
}): ReactElement {
  const { review, frame } = props;
  const current = useRef(props);
  current.current = props;
  const ref = useRef<DOMElement>(null);
  const locked = useSyncExternalStore(review.lock.subscribe, review.lock.read);
  const [seen] = useState(() =>
    createMeasuredFrameAcknowledgement({
      current: review.getSnapshot,
      getSize: () => current.current.getSize(),
      hasCustody: () => current.current.hasCustody(),
    }),
  );
  useLayoutEffect(() => () => seen.invalidate(), [seen]);
  useLayoutEffect(() => {
    review.check();
    if (!props.hasCustody()) {
      review.keep();
      return;
    }
    seen.commit(frame, ref.current, props.flush, () =>
      review.shown(frame, () => seen.visible(frame)),
    );
  });
  const size = props.getSize();
  if (!reviewTerminalFits(size)) return <Text>{TERMINAL_TOO_SMALL_TEXT}</Text>;
  const width = size.cols - 2;
  const rows = renderedLegendRows(
    [
      { keys: 'Ctrl+Y', verb: frame.verb, role: 'danger', ...waitMark(locked) },
      { keys: 'Ctrl+N', verb: 'Keep' },
    ],
    exitKey.close(['Ctrl+C', 'Esc'], 'keep'),
    width,
    displayWidth,
  );
  return (
    <Box flexDirection="column" ref={ref} paddingX={1}>
      <EmphText emphasis="bold">{wrapText(frame.question, width).join('\n')}</EmphText>
      {frame.detail && <Text>{frame.detail}</Text>}
      {rows.map((row) => (
        <DecisionLegend key={row.text} row={row} color={props.color} />
      ))}
    </Box>
  );
}
