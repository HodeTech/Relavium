import { tooSmallMessage } from './home-floor.js';
import { SheetLineText } from './sheet-lines-view.js';
import { fieldLine } from './field-line.js';
import { Box, Transform, useApp, useStdout, type DOMElement } from 'ink';
import { Text, usePlainGlyphs } from './text.js';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { withGlyphForm } from './glyphs.js';
import {
  legend,
  legendItems,
  legendRows,
  legendSeparator,
  renderedLegendRows,
  waitMark,
  type LegendRender,
} from './legend.js';
import { nativeLeave, type NativePromptSnapshot } from './native-prompt-channel.js';
import {
  nativePromptFits,
  type NativePromptAcknowledgement,
} from './native-prompt-acknowledgement.js';
import { dimProps } from './projection.js';
import { displayWidth } from './viewport.js';
import {
  nativeFramed,
  nativeLegendParts,
  pickerEmptyText,
  pickerLoadingText,
  pickerLegendParts,
  withLiveBullets,
} from '../../popups/native-popup-body.js';
import { PromptEditor } from './prompt-view.js';
import { PROMPT_WINDOW_MIN_ROWS } from './prompt-window.js';
import { clipLine, inkRows } from './sheet-frame.js';
import { SelectableText, selectionMarker } from './selectable-text.js';
import { hardWrap } from './question-card.js';
import {
  SELECT_MARKER_INDENT,
  selectLayout,
  selectRowLines,
  selectRowText,
} from './native-select-window.js';

/**
 * The host's gutter. EVERY row of a chord card's body starts with it, so column 0 belongs to the renderer: text the card's author wrote
 * (an MCP server's arguments, say) can neither begin at the start of a row nor, once wrapped, at any later row, and so cannot pass for
 * the card's own key rows (the same rule as the question card's gutter, ADR-0132).
 */
const gutter = (plain: boolean): string => (plain ? '| ' : '│ ');
/** What leaving a card does, where closing it is not the whole of it (ADR-0145 §2): a chord card refuses, and a busy card stops what it waits for. */
function leaveEffect(snapshot: NativePromptSnapshot): string | undefined {
  if (snapshot.kind === 'chord') return 'denies';
  return snapshot.kind === 'busy' ? 'cancels it' : undefined;
}

/**
 * The legend under a picker: what its keys do, or, after a failed read, how to try again or change the filter. Its leaving keys are the
 * card's own ({@link nativeLeave}), read from the same `escape` the channel reads, so a picker opened to step back says `Esc back` and
 * names `Ctrl+C` as the key that closes it. `Tab` flips between this directory and all of them, and says which one it goes to. The parts are
 * the popup frame's too (`pickerLegendParts`), so the card and the framed picker cannot drift.
 */
export function pickerLegend(snapshot: NativePromptSnapshot): string {
  const { items, exit } = pickerLegendParts(snapshot);
  return legend(items, exit);
}

/**
 * The one-line key legend under a prompt card: the channel's one legend (`nativeLegendParts`, shared with the popup frame), joined. `locked`
 * is the channel's lock (`NativePromptUi.lock`): a guarded option's `Enter` reads `Enter choose (wait)` while it holds.
 */
export function promptLegend(
  snapshot: NativePromptSnapshot,
  windowed: boolean,
  locked = false,
): string {
  const { items, exit } = nativeLegendParts(snapshot, windowed, 'card', locked);
  return legend(items, exit);
}

/**
 * Card answers use the same keys and action roles as the framed prompt.
 * Only the affirmative waits. A label containing a key never adds another span.
 */
export function chordRow(
  option: { readonly value: string; readonly label: string },
  locked: boolean,
): LegendRender {
  if (option.value === 'allow')
    return legendItems([{ keys: 'Ctrl+Y', verb: option.label, role: 'ok', ...waitMark(locked) }]);
  if (option.value === 'deny')
    return legendItems([{ keys: 'Ctrl+N', verb: option.label, role: 'danger' }]);
  return legendItems([{ text: option.label }]);
}

/**
 * A card's body rows (a chord card's facts; a select's lines, which only a flow's last step has), each wrapped and every row behind the host's
 * gutter, so text the card's author did not write never starts at column 0.
 */
function DetailRows({
  details,
  cols,
  plain,
}: Readonly<{ details: readonly string[]; cols: number; plain: boolean }>): ReactElement {
  return (
    <>
      {details.flatMap((line, index) =>
        hardWrap(line, Math.max(1, cols - gutter(plain).length - 2)).map((row, part) => (
          <Text key={`${String(index)}:${String(part)}`} wrap="truncate-end">
            {gutter(plain)}
            {row}
          </Text>
        )),
      )}
    </>
  );
}

/**
 * A resize empties a masked field before the renderer draws anything at the new size (ADR-0148 §4). The renderer registered its own `resize`
 * listener first and redraws the tree it already has (a shrink rewrites the whole screen), which still holds the field's bullets: so this
 * listener is PREPENDED, and the channel's change is rendered (the root is a legacy one: synchronously) before the renderer's redraw. Every host
 * that draws the channel mounts this view (the Home's root, the native prompt host), framed prompt or card.
 */
function useResizeClearsFirst(acknowledgement: NativePromptAcknowledgement): void {
  const { stdout } = useStdout();
  useEffect(() => {
    const noticed = (): void => acknowledgement.noticeSize();
    stdout.prependListener('resize', noticed);
    return () => {
      stdout.removeListener('resize', noticed);
    };
  }, [stdout, acknowledgement]);
}

/**
 * The field of a text or a masked card: what is typed (bullets for a secret, the channel's display). A masked field is drawn through the
 * renderer's output phase with the field as it is NOW: a resize redraws this tree before it is rendered again, and the field the resize emptied
 * must not be written with its old bullets (ADR-0148 §4). Nothing for any other card.
 */
function FieldRow({
  snapshot,
  acknowledgement,
  cols,
}: Readonly<{
  snapshot: NativePromptSnapshot;
  acknowledgement: NativePromptAcknowledgement;
  /** The terminal's columns: a field ink would count narrower than a terminal draws it is wrapped to them first ({@link inkRows}). */
  cols: number;
}>): ReactElement | null {
  if (snapshot.kind !== 'text' && snapshot.kind !== 'password') return null;
  const editor = <SheetLineText line={fieldLine(snapshot, cols)} color={false} />;
  return snapshot.kind === 'password' ? (
    <Transform transform={(row) => withLiveBullets(row, acknowledgement.current())}>
      {editor}
    </Transform>
  ) : (
    editor
  );
}

/** A sentence in place of a card the terminal cannot show: the reason, then what the keys that leave do (ADR-0145 §3). */
function refusal(
  snapshot: NativePromptSnapshot,
  reason: string,
  columns: number,
  plain: boolean,
): string {
  const { before, exit } = nativeLeave(snapshot.escape === 'back', leaveEffect(snapshot));
  return [reason, ...legendRows(before, exit, columns, displayWidth, plain)].join('\n');
}

export function NativePromptView({
  snapshot,
  color,
  acknowledgement,
  size,
}: Readonly<{
  snapshot: NativePromptSnapshot;
  color: boolean;
  acknowledgement: NativePromptAcknowledgement;
  size: { cols: number; rows: number };
}>): ReactElement | null {
  const ref = useRef<DOMElement | null>(null);
  const app = useApp();
  const plain = usePlainGlyphs(color);
  useResizeClearsFirst(acknowledgement);
  // The lock is a display value, not a field of the snapshot: its change re-renders this card and is no new frame (ADR-0147 §2).
  const locked = useSyncExternalStore(acknowledgement.lock.subscribe, acknowledgement.lock.read);
  const [overflow, setOverflow] = useState<{
    snapshot: NativePromptSnapshot;
    cols: number;
    rows: number;
  }>();
  // A chord can never be answered from a clipped choice, even after its wait clears.
  const blocked =
    (snapshot.kind === 'chord' &&
      snapshot.options.some((option) => displayWidth(chordRow(option, true).text) > size.cols)) ||
    (overflow?.snapshot === snapshot && overflow.cols === size.cols && overflow.rows === size.rows);
  // A prompt a flow set as a popup is drawn in the popup frame by the host's overlay slot (ADR-0148 §2), which measures it there.
  const framed = nativeFramed(snapshot);
  const selectWindow =
    snapshot.active && !framed && snapshot.kind === 'select'
      ? withGlyphForm(plain, () => selectLayout(snapshot, size))
      : undefined;
  useLayoutEffect(() => {
    acknowledgement.bindCardPage(() => selectWindow?.page);
    return () => acknowledgement.bindCardPage(undefined);
  }, [acknowledgement, selectWindow]);
  useLayoutEffect(() => {
    if (!snapshot.active || framed || !nativePromptFits(size) || blocked) return;
    if (!acknowledgement.commit(snapshot, ref.current, () => app.waitUntilRenderFlush()))
      setOverflow({ snapshot, cols: size.cols, rows: size.rows });
  });
  if (!snapshot.active || framed) return null;
  // `Esc` ends the flow unless the prompt was opened to step back; `Ctrl+C` always leaves it.
  if (!nativePromptFits(size))
    return <Text>{refusal(snapshot, tooSmallMessage(size.cols, size.rows), size.cols, true)}</Text>;
  if (blocked)
    return (
      <Text>
        {refusal(snapshot, 'Prompt does not fit - enlarge the terminal', size.cols, plain)}
      </Text>
    );
  const { items, exit } = nativeLegendParts(snapshot, selectWindow !== undefined, 'card', locked);
  const hints = renderedLegendRows(items, exit, size.cols, displayWidth, plain);
  // A row's text is built in the glyph form the colour setting asks for (the cursor is the table's selection marker). The row under the
  // cursor is the selected row: bold and inverse, with colour on and off alike.
  const cut = plain ? '...' : '…';
  const rowText = (index: number): ReactElement => (
    <SelectableText selected={index === snapshot.selected}>
      {clipLine(
        withGlyphForm(plain, () => selectRowText(snapshot, index)),
        size.cols,
        cut,
      )}
    </SelectableText>
  );
  // A card drawn whole gives each option the rows it needs: the rows of one that wraps hang under its label, and the selected option is
  // selected on every one of them.
  const rowLines = (index: number): ReactElement[] =>
    withGlyphForm(plain, () => selectRowLines(snapshot, index, size.cols)).map((line, at) => (
      <Text key={at}>
        <SelectableText selected={index === snapshot.selected}>{line}</SelectableText>
      </Text>
    ));
  return (
    <Box ref={ref} flexDirection="column" flexShrink={0}>
      {/* ink wraps these itself only where it counts them as a terminal draws them; else they are the layout's own rows (review round 5) */}
      {snapshot.note !== '' &&
        inkRows(snapshot.note, size.cols, 'wrap').map((row, at) => (
          <Text key={`note-${String(at)}`} wrap="wrap">
            {row}
          </Text>
        ))}
      {snapshot.message !== '' &&
        inkRows(snapshot.message, size.cols, 'wrap').map((row, at) => (
          <Text key={`message-${String(at)}`} wrap="wrap">
            {row}
          </Text>
        ))}
      {snapshot.kind === 'picker' && (
        <>
          <Text wrap="truncate-end">
            {snapshot.picker?.purpose === 'choose'
              ? ''
              : (snapshot.picker?.allDirectories === true ? 'All directories' : 'This directory') +
                legendSeparator(plain)}
            Page {snapshot.picker?.page ?? 1}
          </Text>
          <PromptEditor
            editor={{
              text: snapshot.display,
              cursor: snapshot.picker?.cursor ?? snapshot.display.length,
            }}
            color={color}
            maxRows={PROMPT_WINDOW_MIN_ROWS}
            columns={size.cols}
          />
          {snapshot.picker?.loading === true ? (
            <Text>{pickerLoadingText(snapshot, plain)}</Text>
          ) : snapshot.options.length === 0 && snapshot.error === '' ? (
            <Text>{pickerEmptyText(snapshot, plain)}</Text>
          ) : null}
          {snapshot.options.map((option, index) => (
            <Box key={option.value} flexDirection="column">
              <Text wrap="truncate-end">
                <SelectableText selected={index === snapshot.selected}>
                  {clipLine(
                    `${selectionMarker(index === snapshot.selected, !plain)} ${option.label}`,
                    size.cols,
                    cut,
                  )}
                </SelectableText>
              </Text>
              {option.hint !== undefined && (
                <Text wrap="truncate-end">{clipLine(`  ${option.hint}`, size.cols, cut)}</Text>
              )}
            </Box>
          ))}
        </>
      )}
      {snapshot.kind === 'select' && (
        <DetailRows details={snapshot.details} cols={size.cols} plain={plain} />
      )}
      {snapshot.kind === 'chord' && (
        <>
          <DetailRows details={snapshot.details} cols={size.cols} plain={plain} />
          {snapshot.options.map((option) => (
            <SheetLineText
              key={option.value}
              line={{ kind: 'legend', ...chordRow(option, locked) }}
              color={color}
            />
          ))}
        </>
      )}
      {snapshot.kind === 'select' &&
        (selectWindow === undefined
          ? snapshot.options.map((option, index) => (
              <Box key={option.value} flexDirection="column">
                {rowLines(index)}
              </Box>
            ))
          : selectWindow.lines.map((line) =>
              line.kind === 'marker' ? (
                <Text key={line.position} {...dimProps(color)} wrap="truncate-end">
                  {SELECT_MARKER_INDENT}
                  {line.text}
                </Text>
              ) : (
                <Text key={snapshot.options[line.index]?.value ?? line.index} wrap="truncate-end">
                  {rowText(line.index)}
                </Text>
              ),
            ))}
      <FieldRow snapshot={snapshot} acknowledgement={acknowledgement} cols={size.cols} />
      {snapshot.error !== '' &&
        inkRows(snapshot.error, size.cols, 'wrap').map((row, at) => (
          <Text key={`error-${String(at)}`}>{row}</Text>
        ))}
      {hints.map((row, index) => (
        <SheetLineText key={index} line={{ kind: 'legend', ...row }} color={color} />
      ))}
    </Box>
  );
}
