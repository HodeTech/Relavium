import { withRowKeys } from './row-keys.js';
import { ROLE_COLOUR } from './display-colours.js';
import { PromptEditor } from './prompt-view.js';
import { DecisionLegend } from './decision-legend.js';
import { Box, type DOMElement } from 'ink';
import { Text, usePlainGlyphs } from './text.js';
import { useLayoutEffect, useRef, type ReactElement } from 'react';

import { EmphText } from './emphasis-view.js';
import { fieldEditorView } from './field-line.js';
import { SELECTED_ROW, type EmphasisSet } from './emphasis.js';
import { withGlyphForm } from './glyphs.js';
import { layoutColumns } from './layout-columns.js';
import { colorProps } from './projection.js';
import {
  projectRunCard,
  type RunCardProjection,
  type RunCardRole,
  type RunCardRow,
  type RunCardSnapshot,
} from './run-card-model.js';

/**
 * The Home's human-gate card as the terminal shows it
 * ([ADR-0139](../../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §4): a PURE ink view over
 * {@link projectRunCard}. It owns no `useInput` (the Home's one input owner routes keys to the card) and no state.
 *
 * - **A glyph and a word for every state**, in the title row; colour only reinforces them, so the card reads the same under
 *   `NO_COLOR`.
 * - **The author's message sits behind the host's `│ ` gutter** and is the only text there; the card's own words never do.
 * - **Below 80×24** the card is the enlarge line and the key line, and no key answers.
 * - **`onFrame`** receives the card's box after every commit, the way the Home's landing hands its own to the measured-frame
 *   acknowledgement: the dwell before `Ctrl+Y` counts only from a frame that was measured and flushed.
 */
export interface RunCardViewProps {
  readonly snapshot: RunCardSnapshot;
  readonly columns: number;
  readonly rows: number;
  /** Wall-clock milliseconds: the only clock the card reads, for the overdue words. */
  readonly nowMs: number;
  /** The sheet's wait clock (the host's display value, ADR-0147 §2), drawn in the rule while the card waits. Absent: none. */
  readonly clock?: string | undefined;
  /** The card's lockout holds its guarded keys (`RunCard.lock`, a display value): their legend reads `(wait)`. Absent: free. */
  readonly locked?: boolean | undefined;
  readonly color: boolean;
  readonly onFrame?: ((node: DOMElement | null) => void) | undefined;
}

/** The colour of a row by its role (none with colour off); the weight of a row is {@link rowEmphasis}, which colour does not switch. */
function rowProps(
  color: boolean,
  row: RunCardRow,
  projection: RunCardProjection,
): Record<string, unknown> {
  const role: RunCardRole = row.role;
  switch (role) {
    case 'rule':
      return colorProps(color, ROLE_COLOUR.attention);
    case 'title':
      return color ? { color: projection.tone } : {};
    case 'warn':
      return colorProps(color, ROLE_COLOUR.attention);
    case 'cursor':
      return colorProps(color, ROLE_COLOUR.accent);
    case 'note':
      return projection.state === 'not-answered' ? colorProps(color, ROLE_COLOUR.failure) : {};
    case 'field':
    case 'fact':
    case 'keys':
      return {};
    case 'amount':
    case 'author':
    case 'list':
      return {};
  }
}

/** The weight of a row by its role, with colour on and off alike: the title and the amount are bold, the gate under the cursor is the selected row. */
function rowEmphasis(row: RunCardRow): EmphasisSet | undefined {
  switch (row.role) {
    case 'title':
    case 'amount':
      return 'bold';
    case 'cursor':
      return SELECTED_ROW;
    default:
      return undefined;
  }
}

export function RunCardView(props: Readonly<RunCardViewProps>): ReactElement {
  const frame = useRef<DOMElement | null>(null);
  useLayoutEffect(() => {
    props.onFrame?.(frame.current);
  });
  const projection = withGlyphForm(usePlainGlyphs(props.color), () =>
    projectRunCard(props.snapshot, {
      columns: props.columns,
      rows: props.rows,
      nowMs: props.nowMs,
      clock: props.clock,
      locked: props.locked,
    }),
  );
  const { color } = props;
  return (
    <Box ref={frame} flexDirection="column" width={layoutColumns(props.columns)}>
      {projection.tooSmall !== undefined && (
        <Text {...colorProps(color, ROLE_COLOUR.attention)} wrap="truncate-end">
          {projection.tooSmall}
        </Text>
      )}
      {withRowKeys(projection.rows, (row) => row.role + ':' + row.text).map(({ row, key }) => {
        if (row.role === 'field' && props.snapshot.field)
          return (
            <PromptEditor
              key="value"
              editor={fieldEditorView(props.snapshot.field.editor)}
              color={color}
              maxRows={3}
              columns={props.columns - 2}
            />
          );
        if (row.legend) return <DecisionLegend key={key} row={row.legend} color={color} />;
        return (
          <EmphText
            key={key}
            {...rowProps(color, row, projection)}
            emphasis={rowEmphasis(row)}
            wrap="truncate-end"
          >
            {row.text}
          </EmphText>
        );
      })}
    </Box>
  );
}
