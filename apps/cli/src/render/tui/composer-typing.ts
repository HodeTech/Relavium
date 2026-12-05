import { insertAtCursor, type ChatKey, type EditorState } from './chat-input.js';

/** A deliberate pause keeps two literal spaces. Pasted text never enters this path. */
export const DOUBLE_SPACE_MS = 500;

export function plainTypedSpace(
  input: string,
  key: ChatKey & { readonly eventType?: string | undefined },
): boolean {
  return (
    key.eventType !== 'repeat' &&
    key.eventType !== 'release' &&
    input === ' ' &&
    !key.ctrl &&
    !key.meta &&
    !key.shift &&
    !key.super &&
    !key.hyper
  );
}

// Common command/keyword leads remain literal even when typed by hand.
const TECHNICAL_LEADS = new Set([
  'git',
  'pnpm',
  'npm',
  'npx',
  'yarn',
  'cd',
  'ls',
  'pwd',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'curl',
  'ssh',
  'docker',
  'kubectl',
  'python',
  'python3',
  'node',
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'ALTER',
  'DROP',
  'const',
  'let',
  'var',
  'import',
  'export',
  'function',
  'class',
  'def',
  'return',
]);

/** Be conservative in a coding assistant: never rewrite commands, paths, indentation, fenced code or a mid-draft edit. */
function proseBeforeSpace(editor: EditorState): boolean {
  if (editor.cursor !== editor.text.length || !editor.text.endsWith(' ')) return false;
  const prefix = editor.text.slice(0, -1);
  const line = prefix.slice(prefix.lastIndexOf('\n') + 1);
  return (
    !/^\s*[/!]/u.test(prefix) &&
    !/(?:^|\n)\s*(?:```|~~~)/u.test(prefix) &&
    !TECHNICAL_LEADS.has(line.split(/\s/u, 1)[0] ?? '') &&
    /^\p{L}[\p{L}\p{N} '’.,?!;()…-]*$/u.test(line) &&
    /[\p{L}\p{N}]$/u.test(line)
  );
}

/** Per composer, not per render: the exact first-space editor identity prevents carrying the gesture across a draft replacement. */
export function createDoubleSpacePeriod() {
  let previous: { readonly editor: EditorState; readonly at: number } | undefined;
  return {
    reset: () => {
      previous = undefined;
    },
    append(editor: EditorState, char: string, raw: string, now: number): EditorState {
      if (char !== ' ' || raw !== ' ') {
        previous = undefined;
        return insertAtCursor(editor, char);
      }
      const first = previous;
      previous = undefined;
      if (
        first?.editor === editor &&
        now >= first.at &&
        now - first.at <= DOUBLE_SPACE_MS &&
        proseBeforeSpace(editor)
      ) {
        return { text: editor.text.slice(0, -1) + '. ', cursor: editor.cursor + 1 };
      }
      const next = insertAtCursor(editor, char);
      previous = { editor: next, at: now };
      return next;
    },
  };
}
