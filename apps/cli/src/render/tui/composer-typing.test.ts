import { describe, expect, it } from 'vitest';
import { createDoubleSpacePeriod, DOUBLE_SPACE_MS } from './composer-typing.js';
import { editorFromText, insertAtCursor } from './chat-input.js';

describe('double-space period', () => {
  it('replaces two quick literal keystrokes after prose with a period and a space', () => {
    const typing = createDoubleSpacePeriod();
    const first = typing.append(editorFromText('Merhaba dünya'), ' ', ' ', 100);
    expect(typing.append(first, ' ', ' ', 250)).toEqual(editorFromText('Merhaba dünya. '));
  });
  it.each([
    '/settings',
    '!git status',
    '  indented',
    'src/file.ts',
    'example@example.com',
    '```ts\nconst value',
    'key: value',
    'Finished.',
    'git status',
    'pnpm install',
    'SELECT name FROM users',
    'select name from users',
    'README.md',
    'make test',
  ])('preserves literal spaces in %s', (text) => {
    const typing = createDoubleSpacePeriod();
    const first = typing.append(editorFromText(text), ' ', ' ', 100);
    expect(typing.append(first, ' ', ' ', 200)).toEqual(editorFromText(text + '  '));
  });
  it('keeps sentence-initial Select as prose', () => {
    const typing = createDoubleSpacePeriod();
    const first = typing.append(editorFromText('Select a file'), ' ', ' ', 100);
    expect(typing.append(first, ' ', ' ', 200)).toEqual(editorFromText('Select a file. '));
  });
  it('preserves slow, pasted, recalled, and mid-draft spaces', () => {
    const typing = createDoubleSpacePeriod();
    const source = editorFromText('A sentence');
    const first = typing.append(source, ' ', ' ', 0);
    expect(typing.append(first, ' ', ' ', DOUBLE_SPACE_MS + 1)).toEqual(
      editorFromText('A sentence  '),
    );
    expect(typing.append(source, '  ', '  ', 0)).toEqual(editorFromText('A sentence  '));
    const next = typing.append(source, ' ', ' ', 0);
    expect(typing.append(editorFromText(next.text), ' ', ' ', 1)).toEqual(
      editorFromText('A sentence  '),
    );
    const middle = { text: 'A sentence later', cursor: 10 };
    const mid = typing.append(middle, ' ', ' ', 0);
    expect(typing.append(mid, ' ', ' ', 1)).toEqual(insertAtCursor(mid, ' '));
  });
});
