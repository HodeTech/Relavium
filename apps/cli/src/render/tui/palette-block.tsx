import { Box } from 'ink';
import type { ReactElement, ReactNode } from 'react';

import type { EditorState } from './chat-input.js';
import { glyphOf } from './glyphs.js';
import { thinRule } from './home-layout.js';
import type { PaletteList, PaletteState } from './palette-reducer.js';
import { DecisionLegend } from './decision-legend.js';
import { paletteLegendRow, PaletteView } from './palette-view.js';
import { dimProps } from './projection.js';
import { PromptEditor } from './prompt-view.js';
import { PROMPT_WINDOW_MIN_ROWS } from './prompt-window.js';
import { Text, usePlainGlyphs } from './text.js';

/**
 * What the palette's query reads as on the prompt's own row: the slash and what was typed, the cursor at the end of it. The one definition the
 * chat, the work page and the landing draw the query by: the person is typing on that row, so it is the prompt's and not a line of the list.
 */
export function paletteQueryEditor(query: string): EditorState {
  const text = `/${query}`;
  return { text, cursor: text.length };
}

/** The open palette a block draws: its list (the rows the key fold reads) and its state (the query and the highlighted row). */
export interface PaletteBlockPalette {
  readonly list: PaletteList;
  readonly state: PaletteState;
}

/**
 * The palette's block ABOVE the prompt, as a chat draws it and the work page's docked prompt does (ADR-0146 §4, ADR-0145 §7.1): `before`
 * (the in-flight turn, in a chat), the list with the first entry beside the prompt, the prompt row with the typed query, the thin rule `ruleColumns`
 * wide, and the palette's legend on the hint row. The list ends on the row above the prompt, so it has no query line, no legend line and no blank
 * row of its own (the `up` layout of {@link PaletteView}). `maxRows` is the budget of the whole block (the list's rows, the prompt, the rule and
 * the hint row).
 *
 * `contentColumns` is the width of the block's own rows, for a host that has a content column narrower than its own (the chat on the grid, unit 9:
 * 68 columns of a 74-column row at 80 columns): the list's rows are cut inside it, the typed query wraps at it (the editor's own width, as the
 * prompt's), and the rule is drawn at `ruleColumns`. The hint row's legend keeps the host's own width. Absent ⇒ the block takes the width it is
 * given, as the work page's docked prompt draws it.
 */
export function PaletteAbovePrompt(
  props: Readonly<{
    palette: PaletteBlockPalette;
    maxRows: number;
    ruleColumns: number;
    color: boolean;
    before?: ReactNode;
    contentColumns?: number | undefined;
  }>,
): ReactElement {
  const { palette, color } = props;
  const plain = usePlainGlyphs(color);
  const inner = (
    <>
      <PaletteView
        list={palette.list}
        state={palette.state}
        color={color}
        maxRows={props.maxRows}
        columns={props.contentColumns ?? props.ruleColumns}
      />
      <PromptEditor
        editor={paletteQueryEditor(palette.state.query)}
        color={color}
        glyph={glyphOf('yourTurn', plain)}
        maxRows={PROMPT_WINDOW_MIN_ROWS}
        columns={props.contentColumns ?? props.ruleColumns}
      />
      <Text {...dimProps(color)} wrap="truncate-end">
        {thinRule(props.ruleColumns, plain)}
      </Text>
    </>
  );
  return (
    <Box flexDirection="column" flexShrink={0}>
      {props.before}
      {props.contentColumns === undefined ? (
        inner
      ) : (
        <Box flexDirection="column" flexShrink={0} width={props.contentColumns}>
          {inner}
        </Box>
      )}
      <DecisionLegend
        color={color}
        row={paletteLegendRow(palette.list, palette.state.index, plain)}
      />
    </Box>
  );
}
