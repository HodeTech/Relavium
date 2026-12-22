import { modelChatName } from '@relavium/shared';
import { titleDestination, reviewableTitleLine } from './title-review.js';
import { exactReviewPath } from '../popups/settings-path.js';
import {
  NATIVE_PROMPT_BACK,
  createNativePromptChannel,
} from '../render/tui/native-prompt-channel.js';
import { liveRenamePopup, requestChatName } from './rename.js';
import { headerRow } from '../render/tui/chat-layout.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { describe, expect, it } from 'vitest';
import {
  authoredChatName,
  authoredTitleExcerpt,
  chatReference,
  editableChatName,
  project,
  safeChatTitle,
} from './session-title.js';

describe('ADR-0243 · local names from editor evidence', () => {
  it('keeps the extracted subject through terminal filtering and saved-name projection', () => {
    const text =
      "Dinamik iş akışı çalıştır. Projeyi incele, inceleme görevlerini konularına göre farklı agent'lara dağıt ve sonuçları birleştir.";
    const name = authoredChatName([{ text }]);
    expect(name?.value).toBe('Dinamik iş akışı - Projeyi incele');
    expect(safeChatTitle(name?.value)).toBe(name?.value);
  });

  it('distinguishes punctuated Turkish greetings from the task for display and requests', () => {
    for (const greeting of [
      'Merhaba,',
      'Merhaba ekip,',
      'Selam!',
      'İyi günler.',
      'MERHABA EKİP,',
      'İYİ GÜNLER.',
    ]) {
      const source = { text: greeting + ' ilgili metni incele.' };
      expect(authoredChatName([source])?.value).toBe('İlgili metni incele');
      expect(authoredTitleExcerpt([source])).toBe(source.text);
      expect(authoredChatName([{ text: greeting }])).toBeUndefined();
      expect(authoredTitleExcerpt([{ text: greeting }])).toBeUndefined();
    }
    expect(authoredChatName([{ text: 'Hello, improve settings.' }])?.value).toBe(
      'Improve settings',
    );
  });

  it('withdraws a suggestion review on resize or when another decision needs the keyboard', async () => {
    for (const reason of ['resize', 'decision']) {
      const channel = createNativePromptChannel();
      const flow = liveRenamePopup(channel.flow);
      let idle = true;
      let notify = () => {};
      let bound = true;
      const signal = flow.begin({
        subscribe: (callback) => {
          notify = callback;
          return () => {
            bound = false;
          };
        },
        current: () => idle,
      });
      const pending = flow.chord({
        message: 'Suggest a name',
        chatNameReview: true,
        allow: 'send once',
        deny: 'keep editing',
        signal,
      });
      try {
        expect(channel.ui.getSnapshot().kind).toBe('chord');
        if (reason === 'resize') channel.ui.resized();
        else {
          idle = false;
          notify();
        }
        expect(channel.ui.getSnapshot().kind).not.toBe('chord');
        expect(signal.aborted).toBe(reason === 'decision');
        if (reason === 'resize') expect(await pending).toBe(NATIVE_PROMPT_BACK);
      } finally {
        channel.flow.cancel();
        await pending;
        await flow.end();
        channel.ui.dispose();
      }
      expect(bound).toBe(false);
    }
  });

  it('keeps operator and recipient identities distinct through review', () => {
    for (const key of ['ctrl-y', 'ctrl-n']) {
      expect(exactReviewPath('/tmp/foo/' + key + '.toml')).toBeUndefined();
    }
    expect(reviewableTitleLine('Foo Ctrl+Y now')).toBe(false);
    const display = (model: string) =>
      titleDestination({
        connection: 'connection',
        connectionId: 'current',
        address: 'http://127.0.0.1:1234',
        deployment: { provider: 'local', route: 'default', routeKey: 'first', model },
      });
    const label = 'a'.repeat(50);
    expect(display(label + ' right')).toBeDefined();
    expect(display(label + ' right')).not.toEqual(display(label + '   right'));
    expect(display('Foo Ctrl+Y now')).toBeUndefined();
  });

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
  it.each(['password=', 'token=', 'secret=', 'ｐａｓｓｗｏｒｄ＝'])(
    'withholds credential-shaped assignments from every title surface (%s)',
    (prefix) => {
      const text = 'Review access ' + prefix + 'synthetic-fixture';
      for (const value of [text, 'Project '.repeat(380) + text]) {
        expect(authoredTitleExcerpt([{ text: value }])).toBeUndefined();
        expect(authoredChatName([{ text: value }])).toBeUndefined();
      }
      expect(modelChatName(text, 'Review access', project)).toBeUndefined();
      expect(editableChatName(text)).toBeUndefined();
      expect(safeChatTitle(text)).toBeUndefined();
      const task = 'Review password rotation';
      expect(authoredTitleExcerpt([{ text: task }])).toBe(task);
      expect(safeChatTitle(task)).toBe(task);
    },
  );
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
  it('publishes only names the native editor can restore without changing the spacing', () => {
    const excerpt = 'Fix CI';
    expect(modelChatName(excerpt, excerpt, project)?.value).toBe(excerpt);
    for (const space of ['\u00a0', '\u2002', '\u202f', '\u205f', '\u3000']) {
      const name = 'Fix' + space + 'CI';
      expect(modelChatName(name, excerpt, project)).toBeUndefined();
      expect(editableChatName(name)).toBeUndefined();
      expect(safeChatTitle(name)).toBeUndefined();
    }
  });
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
