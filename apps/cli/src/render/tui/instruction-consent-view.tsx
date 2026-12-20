import { ROLE_COLOUR } from './display-colours.js';
import { DecisionLegend } from './decision-legend.js';
import { Box, useApp, useStdout, type DOMElement } from 'ink';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';

import type { ChatStoreController } from './chat-store.js';
import { armApprovalBell } from './approval-bell.js';
import { projectInstructionCard, type InstructionCardFrame } from './instruction-consent-card.js';
import { exitKey, legendRows } from './legend.js';
import {
  createMeasuredFrameAcknowledgement,
  reviewTerminalFits,
  TERMINAL_TOO_SMALL_TEXT,
} from './measured-frame-acknowledgement.js';
import { colorProps } from './projection.js';
import { sheetRule } from './sheet-frame.js';
import { withGlyphForm } from './glyphs.js';
import { Text, usePlainGlyphs } from './text.js';
import { displayWidth } from './viewport.js';
import { useInlineDecision } from './inline-decision.js';
import { useWaitClock, type WaitClockForm } from './wait-clock.js';

export function InstructionConsentHost(
  props: Readonly<{
    store: ChatStoreController;
    size: { cols: number; rows: number };
    hasCustody: () => boolean;
    color?: boolean | undefined;
    waitClock?: WaitClockForm | undefined;
    canCopy?: boolean | undefined;
    writeControl?: ((sequence: string) => void | Promise<void>) | undefined;
  }>,
): ReactElement | null {
  const snapshot = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot);
  const locked = useSyncExternalStore(
    props.store.answerLock.subscribe,
    props.store.answerLock.read,
  );
  const card = snapshot.instructionConsent;
  const frame = snapshot.instructionFrame;
  const clock = useWaitClock(
    card?.screen === 'sheet' ? snapshot.state.approvalSinceMs : undefined,
    props.waitClock,
  );
  useInlineDecision(
    props.waitClock,
    clock,
    card?.screen === 'sheet' ? card.request : undefined,
    card?.request.projectReview
      ? 'Review project work'
      : card?.request.modelReview
        ? 'Review models'
        : 'Review instructions',
    0,
    props.hasCustody,
  );
  const app = useApp();
  const { stdout } = useStdout();
  const ref = useRef<DOMElement | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const shown = useRef<{ frame: object; proof: InstructionCardFrame } | undefined>(undefined);
  const [blocked, setBlocked] = useState<object | undefined>(undefined);
  const rang = useRef<object | undefined>(undefined);
  const pending = card?.request;
  const [acknowledgement] = useState(() =>
    createMeasuredFrameAcknowledgement<object | undefined>({
      current: () => latest.current.store.getSnapshot().instructionFrame,
      getSize: () => latest.current.size,
      hasCustody: () =>
        latest.current.hasCustody() &&
        stdout.writable &&
        !stdout.destroyed &&
        !stdout.writableEnded &&
        !stdout.errored,
      onAcknowledge: (current) => {
        const proof = shown.current;
        if (current !== undefined && proof?.frame === current)
          latest.current.store.acknowledgeInstructionFrame(current, proof.proof);
      },
    }),
  );
  const { cols, rows } = props.size;
  const color = props.color === true;
  const plain = usePlainGlyphs(color);
  const projection = useMemo(
    () =>
      card === undefined
        ? undefined
        : withGlyphForm(plain, () =>
            projectInstructionCard(card, { cols, rows }, locked, props.canCopy),
          ),
    [card, cols, rows, locked, props.canCopy, plain],
  );
  useEffect(() => {
    if (pending === undefined) rang.current = undefined;
    const write = props.writeControl;
    if (
      pending === undefined ||
      rang.current === pending ||
      props.waitClock !== 'ticking' ||
      stdout.isTTY !== true ||
      !props.store.attentionBellEnabled() ||
      write === undefined
    )
      return undefined;
    return armApprovalBell(
      () =>
        props.store.getSnapshot().instructionConsent?.request === pending &&
        stdout.writable &&
        !stdout.destroyed &&
        latest.current.hasCustody(),
      () => undefined,
      (sequence) => {
        rang.current = pending;
        return write(sequence);
      },
    );
  }, [pending, props.store, props.waitClock, props.writeControl, stdout]);
  useEffect(() => {
    props.store.bindInstructionVisibility(() =>
      acknowledgement.visible(props.store.getSnapshot().instructionFrame),
    );
    return () => props.store.bindInstructionVisibility(undefined);
  }, [props.store, acknowledgement]);
  useEffect(() => () => acknowledgement.dispose(), [acknowledgement]);
  useLayoutEffect(() => {
    acknowledgement.invalidate();
  }, [props.size.cols, props.size.rows, acknowledgement]);
  useLayoutEffect(() => {
    if (frame === undefined || projection === undefined || !reviewTerminalFits(props.size)) {
      shown.current = undefined;
      acknowledgement.invalidate();
      if (blocked !== undefined) setBlocked(undefined);
      return;
    }
    if (blocked !== undefined && blocked !== frame) setBlocked(undefined);
    if (blocked === frame) return;
    shown.current = { frame, proof: projection };
    if (!acknowledgement.commit(frame, ref.current, () => app.waitUntilRenderFlush()))
      setBlocked(frame);
  });
  if (card === undefined || projection === undefined) return null;
  if (!reviewTerminalFits(props.size) || blocked === frame) {
    const escape = card.request.modelReview
      ? exitKey.decide('cancel', 'Ctrl+N')
      : card.request.projectReview
        ? exitKey.decide('cancel', ['Ctrl+N', 'Esc'])
        : card.screen === 'sheet'
          ? exitKey.decide('skips for now', ['Ctrl+N', 'Esc'])
          : exitKey.step(['b', 'Esc']);
    return (
      <Text>
        {legendRows(
          [{ text: TERMINAL_TOO_SMALL_TEXT }],
          escape,
          props.size.cols,
          displayWidth,
          true,
        ).join('\n')}
      </Text>
    );
  }
  const rule =
    card.screen === 'sheet'
      ? withGlyphForm(
          plain,
          () =>
            sheetRule(
              card.request.projectReview
                ? 'Project workflow'
                : card.request.modelReview
                  ? 'Review models for this task'
                  : 'Instruction files',
              clock ?? '',
              Math.min(96, cols - 2),
            ).text,
        )
      : undefined;
  return (
    <Box ref={ref} flexDirection="column" flexShrink={0} alignSelf="stretch">
      {rule === undefined ? null : (
        <Text {...colorProps(color, ROLE_COLOUR.attention)} wrap="truncate-end">
          {rule}
        </Text>
      )}
      {projection.rows.map((row, index) => (
        <Text key={index} wrap="truncate-end">
          {row}
        </Text>
      ))}
      {projection.keyRows.map((row, index) => (
        <DecisionLegend key={index} row={row} color={color} />
      ))}
    </Box>
  );
}
