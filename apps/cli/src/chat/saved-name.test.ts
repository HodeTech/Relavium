import { describe, expect, it } from 'vitest';
import {
  authoredChatName,
  chatReference,
  editableChatName,
  safeChatTitle,
} from './session-title.js';

describe('ADR-0243 · local names from editor evidence', () => {
  it('drops only attested picker markers, independent of terminal or file bodies', () => {
    expect(
      authoredChatName([
        { text: 'Hello' },
        undefined,
        { text: 'Compare @src/foo.ts to @team', fileMarkers: ['@src/foo.ts'] },
      ])?.value,
    ).toBe('Compare to @team');
    expect(authoredChatName([{ text: '@a', attachmentOnly: true }])).toBeUndefined();
    expect(authoredChatName([{ text: '@a', fileMarkers: ['@a'] }])).toBeUndefined();
    expect(authoredChatName([undefined])).toBeUndefined();
  });
  it('refuses sensitive or altered names before clipping', () => {
    const key = ['sk', 'ant', 'api03', 'A'.repeat(80)].join('-');
    for (const text of [
      'Here is a long introduction ' + key,
      key,
      'abc\u202e',
      '\u0007raw',
      'two\nlines',
      'Ctrl+Y',
    ]) {
      expect(editableChatName(text)).toBeUndefined();
      expect(safeChatTitle(text)).toBeUndefined();
    }
    expect(authoredChatName([{ text: 'x'.repeat(30) + ' ' + key }])).toBeUndefined();
  });
  it.each(['Türkçe 👩‍💻', 'Ödeme  —  iade', 'テスト予算', 'Ticket ...', 'Bug…'])(
    'keeps the visible spelling of %s',
    (value) => {
      expect(editableChatName(value.normalize('NFD'))?.value).toBe(value);
      expect(safeChatTitle(value)).toBe(value);
    },
  );
  it.each(['v 10 more', '🔺 Action', '^ 2 more cards'])(
    'rejects an altered Home row %s',
    (value) => {
      expect(editableChatName(value)).toBeUndefined();
    },
  );
  it('never substitutes a seed or a raw session ID', () => {
    expect(safeChatTitle(undefined)).toBeUndefined();
    expect(chatReference('a/b')).toMatch(/^[0-9a-f]{12}$/u);
    expect(chatReference('a/b')).not.toBe(chatReference('b/a'));
  });
});
