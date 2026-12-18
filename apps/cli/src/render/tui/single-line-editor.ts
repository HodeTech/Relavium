import { insertAtCursor, type ChatKey, type EditorState } from './chat-input.js';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** One local edit. Segment indexes are UTF-16 offsets, like the composer.
 * Do not retain the text or segments outside the owner's field. */
export function fieldEdit(editor: EditorState, key: ChatKey): EditorState | undefined {
  if (key.meta || key.ctrl || key.hyper || key.super) return undefined;
  const { text, cursor } = editor;
  if (key.home || key.end) return { text, cursor: key.home ? 0 : text.length };
  if (!key.leftArrow && !key.rightArrow && !key.backspace && !key.delete) return undefined;
  const parts = graphemes.segment(text);
  const left = parts.containing(cursor - 1)?.index ?? 0;
  const right = cursor + (parts.containing(cursor)?.segment.length ?? 0);
  if (key.backspace)
    return insertField({ text: text.slice(0, left) + text.slice(cursor), cursor: left }, '');
  if (key.delete)
    return insertField({ text: text.slice(0, cursor) + text.slice(right), cursor }, '');
  return { text, cursor: key.leftArrow ? left : right };
}

/** A joiner or a combining character can join the material on either side
 * of an edit. Move the caret to the next boundary of the resulting text. */
export function insertField(editor: EditorState, chunk: string): EditorState {
  return alignField(insertAtCursor(editor, chunk), 'right');
}

/** Composer word actions use code-point offsets. Snap them to whole
 * graphemes before using them in a field, including before a cut. */
export function alignField(next: EditorState, side: 'left' | 'right'): EditorState {
  if (next.cursor === 0 || next.cursor === next.text.length) return next;
  const part = graphemes.segment(next.text).containing(next.cursor);
  return !part || part.index === next.cursor
    ? next
    : { ...next, cursor: side === 'left' ? part.index : part.index + part.segment.length };
}

/** Keep at most 32 markers and a position relative to that window. No
 * length, absolute cursor or content is needed by either renderer. */
export function maskedField(editor: EditorState): { display: string; fieldCursor: number } {
  const limit = 32;
  const parts = graphemes.segment(editor.text);
  let before = 0,
    after = 0;
  let i = editor.cursor;
  while (i > 0 && before < limit) {
    i = parts.containing(i - 1)?.index ?? 0;
    before++;
  }
  i = editor.cursor;
  while (i < editor.text.length && after < limit) {
    i += parts.containing(i)?.segment.length ?? 1;
    after++;
  }
  const size = Math.min(limit, before + after);
  const fieldCursor = Math.min(before, Math.max(size - after, limit / 2));
  return { display: '•'.repeat(size), fieldCursor };
}
