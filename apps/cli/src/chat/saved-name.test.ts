import { createNativePromptChannel } from '../render/tui/native-prompt-channel.js';
import { liveRenamePopup, requestChatName } from './rename.js';
import { headerRow } from '../render/tui/chat-layout.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { describe, expect, it } from 'vitest';
import {
  authoredChatName,
  chatReference,
  editableChatName,
  safeChatTitle,
} from './session-title.js';

describe('ADR-0243 · local names from editor evidence', () => {
  it('keeps a credential-shaped initial value out of the framed editor', async () => {
    const channel = createNativePromptChannel();
    const flow = liveRenamePopup(channel.flow);
    flow.begin();
    const raw = 'gsk_' + 'B'.repeat(25);
    const request = requestChatName(flow, 'session', raw);
    try {
      const snapshot = channel.ui.getSnapshot();
      expect(snapshot.popup).toMatchObject({ title: '/rename', origin: 'chat', stepIndex: 0 });
      expect(snapshot.kind).toBe('text');
      expect(JSON.stringify(snapshot)).not.toContain(raw);
    } finally {
      channel.flow.cancel();
      await request;
      await flow.end();
      channel.ui.dispose();
    }
  });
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
  it('enforces the byte limit before and after Unicode composition', () => {
    const text = '한'.repeat(79);
    expect(editableChatName(text)?.value).toBe(text);
    expect(editableChatName(text.normalize('NFD'))).toBeUndefined();
    expect(editableChatName('한'.repeat(56).normalize('NFD'))?.value).toBe('한'.repeat(56));
  });
  it.each(['gsk_', 'xai-', 'test_API_KEY=', '_sk-', 'sk‑', 'ｇｓｋ＿'])(
    'excludes provider shapes (%s) from editing, display and the entire capture',
    (prefix) => {
      const key = prefix + 'A'.repeat(26);
      expect(editableChatName(key)).toBeUndefined();
      expect(safeChatTitle(key)).toBeUndefined();
      expect(authoredChatName([{ text: 'Test the connection to ' + key }])).toBeUndefined();
    },
  );
  it.each(['Ｆｌｏｗ', 'Türkçe 👩‍💻', 'Ödeme  —  iade', 'テスト予算', 'Ticket ...', 'Bug…'])(
    'keeps the visible spelling of %s',
    (value) => {
      expect(editableChatName(value.normalize('NFD'))?.value).toBe(value);
      expect(safeChatTitle(value)).toBe(value);
      for (const plain of [true, false]) {
        expect(withGlyphForm(plain, () => headerRow({ value, clipped: false }, 80)).title).toBe(
          value,
        );
        expect(withGlyphForm(plain, () => headerRow({ value, clipped: true }, 80)).title).toBe(
          value + (plain ? '...' : '…'),
        );
      }
    },
  );
  it.each(['v 10 more', '🔺 Action', '^ 2 more cards'])(
    'rejects an altered Home row %s',
    (value) => {
      expect(editableChatName(value)).toBeUndefined();
    },
  );
  it('refuses one oversized terminal cell even when it fits the byte and grapheme limits', () => {
    const value = 'क्'.repeat(75) + 'क';
    expect(editableChatName(value)).toBeUndefined();
    expect(safeChatTitle(value)).toBeUndefined();
    expect(authoredChatName([{ text: value }])).toBeUndefined();
  });
  it('never substitutes a seed or a raw session ID', () => {
    expect(safeChatTitle(undefined)).toBeUndefined();
    expect(chatReference('a/b')).toMatch(/^[0-9a-f]{12}$/u);
    expect(chatReference('a/b')).not.toBe(chatReference('b/a'));
  });
});
