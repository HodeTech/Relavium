import { fieldFits, fieldRefuses } from './field-line.js';
import { alignField, fieldEdit, insertField } from './single-line-editor.js';
import {
  applyEditorAction,
  emptyEditor,
  reduceEditorMotion,
  type EditorState,
} from './chat-input.js';
import type { ChordKey } from './chord-guard.js';
import { NATIVE_PROMPT_INPUT_LIMIT } from './native-prompt-channel.js';

/** Only ordinary, durable gate text enters this editor. Secret re-entry stays in the masked flow. */
export interface GateInput {
  readonly editor: EditorState;
  readonly overdue: boolean;
  readonly problem?: string | undefined;
}

export function openGateInput(overdue: boolean): GateInput {
  return { editor: emptyEditor(), overdue };
}

export function editGateInput(field: GateInput, input: string, key: ChordKey): GateInput {
  if (key.return || key.tab || key.meta || key.super || key.hyper || key.eventType === 'release')
    return field;
  const problem = (reason: string): GateInput => ({ ...field, problem: reason });
  if (!key.ctrl && !key.backspace && !key.delete) {
    if (input.length + field.editor.text.length > NATIVE_PROMPT_INPUT_LIMIT)
      return problem('Use at most 4,096 UTF-16 units. The last edit was refused.');
    if (fieldRefuses(input) || /[\r\n\t]/u.test(input))
      return problem('Use one line of visible text. The last edit was refused.');
  }
  const accept = (editor: EditorState): GateInput => {
    if (editor.text === field.editor.text) return { ...field, editor };
    if (!fieldFits(editor.text)) return problem('Character too wide. The last edit was refused.');
    return { editor, overdue: field.overdue };
  };
  const moved = fieldEdit(field.editor, key);
  if (moved) return accept(moved);
  // The composer interprets both deletion keys as a backward code-point
  // deletion. Never fall through from a modified field key to that action.
  if (key.backspace || key.delete) return field;
  const applyMotion = (): GateInput => {
    const action = reduceEditorMotion(input, key);
    if (!action || action.kind === 'newline') return field;
    const original = field.editor;
    if (action.kind === 'append') return accept(insertField(original, action.char));
    const next = applyEditorAction(original, action);
    if (action.kind === 'move')
      return accept(alignField(next, next.cursor < original.cursor ? 'left' : 'right'));
    if (action.kind === 'kill' && action.motion === 'word-back') {
      // A selector on a symbol can look like the first character of the
      // following word. Keep the whole symbol unless it is the last cell.
      const at = { ...original, cursor: next.cursor };
      const right = alignField(at, 'right');
      const start = right.cursor === original.cursor ? alignField(at, 'left') : right;
      return accept(
        insertField(
          {
            ...start,
            text: original.text.slice(0, start.cursor) + original.text.slice(original.cursor),
          },
          '',
        ),
      );
    }
    return accept(alignField(next, 'right'));
  };
  return applyMotion();
}
