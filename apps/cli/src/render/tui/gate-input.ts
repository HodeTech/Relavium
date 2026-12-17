import { fieldFits } from './field-line.js';
import { fieldEdit, insertField } from './single-line-editor.js';
import {
  applyEditorAction,
  emptyEditor,
  reduceEditorMotion,
  type EditorState,
} from './chat-input.js';
import type { ChordKey } from './chord-guard.js';
import { fieldRefuses, NATIVE_PROMPT_INPUT_LIMIT } from './native-prompt-channel.js';

/** Only ordinary, durable gate text enters this editor. Secret re-entry stays in the masked flow. */
export interface GateInput {
  readonly editor: EditorState;
  readonly overdue: boolean;
  readonly problem?: string | undefined;
}

export function openGateInput(overdue: boolean): GateInput {
  return { editor: emptyEditor(), overdue };
}

export function isFieldEnter(input: string, key: ChordKey): boolean {
  return (
    key.return === true &&
    (input === '' || input === '\r') &&
    !key.shift &&
    !key.ctrl &&
    !key.meta &&
    !key.hyper &&
    !key.super &&
    key.eventType !== 'repeat' &&
    key.eventType !== 'release'
  );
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
  const action = reduceEditorMotion(input, key);
  if (!action || action.kind === 'newline') return field;
  const editor =
    action.kind === 'append'
      ? insertField(field.editor, action.char)
      : insertField(applyEditorAction(field.editor, action), '');
  return accept(editor);
}
