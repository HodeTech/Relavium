import { describe, expect, it } from 'vitest';
import { chatName } from './chat-name.js';
import {
  ChatTitleActivationSchema,
  ChatTitlePurposeSchema,
  titleExcerpt,
  combineTitleExcerpts,
  modelChatName,
} from './chat-title.js';

const id = 'ec4ce0ef-70ff-4d01-a6fb-ffe97740a025';
const digest = 'a'.repeat(64);
const activation = {
  version: 1,
  operator: digest,
  generation: id,
  grant: {
    process: 'a74ed493-2db4-46ee-a3d4-eaecf544ff8b',
    connection: 'b'.repeat(64),
    deployment: {
      provider: 'local-chat',
      model: 'devstral:24b',
      route: 'default',
      routeKey: digest,
    },
  },
};
const literal = (text: string) => text;
const mask = (text: string) => (text.includes('PRIVATE') ? '' : text);
const authored = (text: string) => ({ origin: 'authored', text }) as const;

describe('ADR-0244 · title authority', () => {
  it('requires a closed versioned grant or an explicit retirement independent of preferences', () => {
    expect(ChatTitleActivationSchema.parse(activation)).toEqual(activation);
    expect(ChatTitleActivationSchema.parse({ ...activation, grant: null }).grant).toBeNull();
    for (const invalid of [
      true,
      { enabled: true },
      { ...activation, version: 2 },
      { ...activation, generation: '' },
      { ...activation, grant: undefined },
      { ...activation, credential: 'x' },
      { ...activation, grant: { ...activation.grant, scope: 'all' } },
      { ...activation, grant: { ...activation.grant, process: '1' } },
      {
        ...activation,
        grant: {
          ...activation.grant,
          deployment: { ...activation.grant.deployment, routeKey: '' },
        },
      },
    ])
      expect(ChatTitleActivationSchema.safeParse(invalid).success).toBe(false);
  });

  it('does not confuse a suggestion with automatic authority or a reviewer request', () => {
    for (const purpose of ['automatic', 'suggestion'])
      expect(ChatTitlePurposeSchema.parse(purpose)).toBe(purpose);
    for (const purpose of ['reviewer', 'title', undefined])
      expect(ChatTitlePurposeSchema.safeParse(purpose).success).toBe(false);
  });
});

describe('title excerpts from live authored messages', () => {
  const capture = (text: string) => titleExcerpt([authored(text)], mask);
  it('uses the first eligible task, stripping only proven markers', () => {
    expect(
      titleExcerpt(
        [
          { origin: 'unavailable' },
          authored('Merhaba!'),
          { ...authored('Fix\n@a.txt CI'), fileMarkers: ['@a.txt'] },
          authored('Next'),
        ],
        mask,
      ),
    ).toBe('Fix CI');
    expect(capture('Thanks.')).toBeUndefined();
    expect(capture('TEŞEKKÜR EDERİM')).toBeUndefined();
    expect(capture('HAYIR.')).toBeUndefined();
    expect(capture('HAYIR, CI testini düzelt')).toBe('HAYIR, CI testini düzelt');
    expect(capture('x'.repeat(2042) + ' ﹟441')).toBe('x'.repeat(2042));
    expect(capture('Fix @team CI')).toBe('Fix @team CI');
  });
  it('checks the entire source before clipping or normalization', () => {
    for (const bad of [
      'x'.repeat(2100) + 'PRIVATE',
      'ＰＲＩＶＡＴＥ',
      'x'.repeat(16385),
      'fix\u202eCI',
      'a\u0000b',
    ])
      expect(capture(bad)).toBeUndefined();
    expect(capture('a'.repeat(2045) + '👩‍💻')).toBe('a'.repeat(2045));
    expect(capture('ş'.repeat(1200))).toBe('ş'.repeat(1024));
  });
  it('never turns a ticket into a different one at either byte boundary', () => {
    for (const [prefix, ref] of [
      [2044, '#441'],
      [2043, '# 441'],
      [2041, '＃４４１'],
    ] as const) {
      const base = 'x'.repeat(prefix);
      expect(capture(base + ' ' + ref)).toBe(base);
    }
    expect(capture('x'.repeat(2039) + ' issue 441')).toBe('x'.repeat(2039) + ' issue');
    expect(modelChatName('Fix issue 991', 'Fix CI #441', literal)).toBeUndefined();
    expect(modelChatName('Fix issue 441', 'Fix CI #441', literal)?.value).toBe('Fix issue 441');
    const clipped = combineTitleExcerpts(['x'.repeat(2041) + ' #441', 'CI'], mask);
    expect(clipped).toBe('x'.repeat(2041) + '\nCI');
    expect(modelChatName('Fix #44', clipped ?? '', literal)).toBeUndefined();
    expect(modelChatName('Fix # 441', '#441', literal)?.value).toBe('Fix # 441');
    expect(capture('x'.repeat(2043) + ' #441a')).toContain('#441');
  });
  it('packs the newest three first in chronological order and checks the combined text', () => {
    expect(combineTitleExcerpts(['one', 'two', 'three', 'four'], mask)).toBe('two\nthree\nfour');
    expect(combineTitleExcerpts(['x'.repeat(2048), 'new'], mask)).toBe('x'.repeat(2044) + '\nnew');
    expect(combineTitleExcerpts(['old', 'ş'.repeat(1024)], mask)).toBe('ş'.repeat(1024));
    expect(
      combineTitleExcerpts(['old', 'new'], (s) => (s.includes('\n') ? '' : s)),
    ).toBeUndefined();
    expect(combineTitleExcerpts([], mask)).toBeUndefined();
  });
});

describe('plain model names', () => {
  it('accepts one screen-safe line in the task language with an original reference', () => {
    expect(modelChatName('  #114 KDV hesabı ', 'KDV hesabı bozuk #114', literal)?.value).toBe(
      '#114 KDV hesabı',
    );
    expect(modelChatName('👩‍💻'.repeat(20), 'Emoji', literal)?.value).toBe('👩‍💻'.repeat(20));
    expect(modelChatName('Ö'.repeat(60), 'Şablon', literal)?.value).toBe('Ö'.repeat(60));
  });
  it('distinguishes ordinary brackets from a formatted model response', () => {
    for (const title of [
      '[Android] Derleme',
      'Fix CI [Android]',
      '[Build [test]]',
      'CI (Android)',
      'CI [A] and [B]',
      '#114 [CI]',
    ]) {
      expect(modelChatName(title, 'Fix CI #114', literal)?.value).toBe(title);
    }
    for (const raw of [
      '![[]](icon.png)',
      '![\\]](icon.png)',
      '[Fix CI [Android]](guide.md)',
      '[Fix CI [Android]]: guide.md',
      '[![Alt](icon.png)](guide.md)',
      '![CI][logo]',
      '[Guide][ref]',
      '![CI][]',
      '![CI]',
      'Fix CI ![logo]',
      '［Fix CI ［Android］］（guide.md）',
      '![a](a) ![b](b)',
      '[CI](a(b).md "label")',
      ' **[CI](guide.md)** ',
      '`[CI](guide.md)`',
    ]) {
      expect(modelChatName(raw, 'Fix CI', literal), raw).toBeUndefined();
      expect(chatName(raw, literal)?.value).toBe(raw.trim());
    }
  });
  it('rejects markup, hidden lines, fabricated tickets and masked material', () => {
    for (const raw of [
      '[label]: /link-target',
      '#11 Wrong',
      '#115 Unknown',
      '# 115 Unknown',
      '```markdown',
      '~~~yaml',
      '![](icon.png)',
      '＃１１５ Unknown',
      '**',
      '---',
      '<b></b>',
      '```',
      'line\n',
      'one\ntwo',
      'a'.repeat(61),
      'a\u2028b',
      'PRIVATE',
    ])
      expect(modelChatName(raw, 'Task #114', mask)).toBeUndefined();
  });
});
