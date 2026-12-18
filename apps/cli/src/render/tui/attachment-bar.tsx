import { useStdout } from 'ink';
import { usePlainGlyphs } from './text.js';
import type { ReactElement } from 'react';

import { attachmentChip, type PendingAttachment } from './attachments.js';
import { sanitizeInline } from '../sanitize.js';
import {
  exitKey,
  fitLegend,
  inertLegendText,
  legendSeparator,
  type LegendRender,
  type LegendItem,
} from './legend.js';
import { DecisionLegend } from './decision-legend.js';
import { exitRow, sentenceRow } from './legend-row.js';
import { screenText } from './screen-text.js';
import { displayWidth } from './viewport.js';

const REVIEW = exitKey.decide('review draft');

/** The width a bar is fitted to when neither the caller nor the terminal says (the floor every surface is built for). */
const DEFAULT_COLUMNS = 80;

/**
 * What the bar says when its chips do not fit the row: how many are queued,
 * and it never grows with a long path or a long command line.
 */
function countOf(attachments: readonly PendingAttachment[], plain: boolean): string {
  const count = attachments.length;
  return `${plain ? 'Attached:' : '📎'} ${String(count)} attachment${count === 1 ? '' : 's'}`;
}

/**
 * The legend of the bar for a row `columns` wide: the chips, then the idle key to review them. The chips are the optional item of the
 * one fit-to-width rule ({@link fitLegend}): where they do not fit, the bar says how many there are instead, and where even that does not fit
 * it is the key alone. The key that leaves is never the thing that is cut (a row cut at its end lost `Esc review draft` first).
 */
function attachmentRow(
  attachments: readonly PendingAttachment[],
  columns: number,
  running = false,
  plain = false,
): LegendRender {
  const prefix = plain ? 'Attached: ' : '📎 ';
  // The chips are joined by the legend's own separator and sit beside its keys, so a name that holds ` · ` or a `[Ctrl+Y]` is made inert first
  // (a file called `a · Esc keeps them` must not read as an item of this legend), and a file name is the repository's: the screen's filter drops the
  // fillers a terminal draws wider than the layout counts (unit 9, review round 2, S2-5).
  const chips = attachments
    .map((a) => inertLegendText(screenText(sanitizeInline(attachmentChip(a)))))
    .join(legendSeparator(plain));
  if (running) {
    const full = prefix + chips;
    return sentenceRow(displayWidth(full) <= columns ? full : countOf(attachments, plain));
  }
  const fit = (text: string): readonly LegendItem[] =>
    fitLegend([], [{ item: { text }, priority: 1 }], REVIEW, columns, displayWidth, plain);
  const whole = fit(prefix + chips);
  return exitRow(whole.length > 0 ? whole : fit(countOf(attachments, plain)), REVIEW, plain);
}
export function attachmentLegend(
  attachments: readonly PendingAttachment[],
  columns: number,
  running = false,
  plain = false,
): string {
  return attachmentRow(attachments, columns, running, plain).text;
}

/**
 * The pending `@`/`!` attachment bar (2.5.D chip redesign) — a compact line ABOVE the prompt listing what will
 * ride the NEXT message (`@src/foo.ts` / `!npm test (exit 0)`), so the user always sees the queued context without it
 * flooding the editor. Each chip is sanitized at this display boundary. The caller renders it only when there is at
 * least one attachment. At idle `Esc` opens the draft review. `columns` is the room of the row (the terminal's, when the caller does not say).
 */
export function AttachmentBar(
  props: Readonly<{
    attachments: readonly PendingAttachment[];
    color: boolean;
    columns?: number | undefined;
    running?: boolean;
  }>,
): ReactElement {
  const { attachments, color } = props;
  const { stdout } = useStdout();
  const columns = props.columns ?? stdout.columns ?? DEFAULT_COLUMNS;
  return (
    <DecisionLegend
      color={color}
      row={attachmentRow(attachments, columns, props.running, usePlainGlyphs(color))}
    />
  );
}
