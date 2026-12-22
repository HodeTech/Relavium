import { describe, expect, it, vi } from 'vitest';
import { captureChatTitle, chatName, chatNameQuery } from './chat-name.js';

const literal = (text: string) => text;
const mask = (text: string) => text.replace(/PRIVATE-\w{24,}/gu, '[hidden]');
const compactChatName = (text: string, check: typeof literal) =>
  captureChatTitle([task(text)], check, check);
const task = (text: string) => ({ origin: 'authored', text }) as const;

describe('ADR-0243 · one literal name for discovery and editing', () => {
  it.each([
    'Ödeme — 回帰 確認',
    '문서  初稿',
    'Build 100%_\\review',
    '🧑🏾‍💻 Fix CI...',
    'Support…',
    'Test_suite',
    '東京'.repeat(40),
  ])('keeps %s intact', (value) => {
    expect(chatName('  ' + value + '  ', literal)).toEqual({
      value,
      comparison: value.normalize('NFKC'),
    });
    expect(chatNameQuery(value)).toBe(value.normalize('NFKC'));
  });
  it('compares like input across normalization and preserves the canonical spelling', () => {
    const name = chatName('O\u0308deme ％', literal);
    expect(name?.value).toBe('Ödeme ％');
    expect(name?.comparison).toBe(chatNameQuery('Ödeme %'));
  });
  it.each([
    ' ',
    'one\ntwo',
    '\rfirst',
    'last\t',
    'bad\u2028',
    'test\u2029',
    '\uFEFFtitle',
    '\u202Ehidden',
    '\ud800',
    '\udfff',
    '\u200d',
    'a\u200db',
    '\u0301word',
    '\u0000',
    '👨‍👩‍👧‍👦'.repeat(21),
    'x'.repeat(81),
    'a\u0300\u0301\u0302'.repeat(70),
    '\ufdfa'.repeat(15),
  ])('refuses an unsafe or over-limit entry %#', (value) => {
    expect(chatName(value, literal)).toBeUndefined();
  });
  it('checks the source, NFC spelling, comparison form and actual host rendering', () => {
    for (const probe of ['O\u0308', 'Ö', '%'])
      expect(chatName('O\u0308 ％', (text) => text.replace(probe, '?'))).toBeUndefined();
    expect(chatNameQuery('a'.repeat(257))).toBeUndefined();
    expect(chatNameQuery('\ufdfa'.repeat(15))).toBeUndefined();
  });
  it('counts whole clusters and UTF-8 bytes independently', () => {
    expect(chatName('👨‍👩‍👧‍👦'.repeat(20) + '文'.repeat(4), literal)).toBeDefined();
    expect(chatName('👨‍👩‍👧‍👦'.repeat(20) + '文'.repeat(4) + 'x', literal)).toBeUndefined();
  });
});

describe('ADR-0243 · host evidence before framing', () => {
  it('stores truncation separately and never splits a grapheme', () => {
    const prefix = 'x'.repeat(38) + '👨‍👩‍👧‍👦';
    expect(compactChatName(prefix + 'zz', literal)).toMatchObject({ value: prefix, clipped: true });
    expect(compactChatName(prefix + '.', literal)).toMatchObject({
      value: prefix + '.',
      clipped: false,
    });
  });
  it('clips matching prefixes to the same name and preserves a literal ellipsis', () => {
    const prefix = 'a'.repeat(40);
    expect(compactChatName(prefix + 'Alpha', literal)).toEqual(
      compactChatName(prefix + 'Bravo', literal),
    );
    expect(compactChatName('a'.repeat(39) + '…', literal)).toMatchObject({ clipped: false });
  });
  it('checks uncut input before selecting a short name and bounds work on bulk input', () => {
    const inspect = vi.fn(mask);
    expect(
      captureChatTitle([task('x'.repeat(32) + ' PRIVATE-' + 'A'.repeat(30))], inspect, literal),
    ).toBeUndefined();
    expect(inspect).toHaveBeenCalledWith('x'.repeat(32) + ' PRIVATE-' + 'A'.repeat(30));
    inspect.mockClear();
    expect(captureChatTitle([task('long'.repeat(500_000))], inspect, literal)).toBeUndefined();
    expect(inspect).not.toHaveBeenCalled();
  });
  it('uses the first substantive authored item, preserving literal mentions', () => {
    const source = { ...task('Fix  @team\nCI @docs/file.md'), fileMarkers: ['@docs/file.md'] };
    expect(
      captureChatTitle(
        [
          task('Hello!'),
          task('Merhaba'),
          task('Tamam.'),
          { origin: 'unavailable' },
          source,
          task('something else'),
        ],
        literal,
        literal,
      ),
    ).toMatchObject({ value: 'Fix @team CI', clipped: false });
    expect(captureChatTitle([task('hi! fix CI')], literal, literal)?.value).toBe('Fix CI');
    expect(captureChatTitle([task('Fix CI')], literal, literal)?.value).toBe('Fix CI');
  });
  it('requires unambiguous provenance and never guesses boundaries from a payload', () => {
    for (const source of [
      { origin: 'unavailable' } as const,
      { ...task('x @a @a'), fileMarkers: ['@a'] },
      { ...task('read @b'), fileMarkers: ['@a'] },
      { ...task('@a'), fileMarkers: ['@a'] },
      task('selam!'),
      task('OK.'),
      task('Thanks'),
    ]) {
      expect(captureChatTitle([source], literal, literal)).toBeUndefined();
    }
    expect(
      captureChatTitle([task('Review <file>my literal</file>')], literal, literal)?.value,
    ).toBe('Review <file>my literal</file>');
  });
});

it('extracts a compact local topic after checking the complete original input', () => {
  const request = 'Dinamik iş akışı çalıştır. Projeyi incele, inceleme görevlerini dağıt.';
  const local = compactChatName(request, literal);
  expect(local?.value).toBe('Dinamik iş akışı - Projeyi incele');
  expect(
    compactChatName('Run the API review. Check pagination, then summarize the results.', literal)
      ?.value,
  ).toBe('API review - Check pagination');
  expect(
    compactChatName('Hello, could you please review the model picker? Thanks!', literal)?.value,
  ).toBe('Review the model picker');
  expect(
    compactChatName('Lütfen ödeme hatalarını incele ve ayrıntılı bir değerlendirme yap', literal)
      ?.value,
  ).toBe('Ödeme hatalarını incele');
  expect(compactChatName('Lütfen ilgili dosyaları incele', literal)?.value).toBe(
    'İlgili dosyaları incele',
  );
  for (const greeting of [
    'Merhaba ekip, ',
    'MERHABA EKİP, ',
    'İYİ GÜNLER, ',
    'Selam arkadaşlar! ',
    'Hello there, ',
    'Hi everyone, ',
  ]) {
    expect(compactChatName(greeting + 'ödeme raporlarını test et ve özetle.', literal)?.value).toBe(
      'Ödeme raporlarını test et ve özetle',
    );
  }
  expect(compactChatName('İyi günler, ödeme sistemini inceleyebilir misin?', literal)?.value).toBe(
    'Ödeme sistemini inceleyebilir misin',
  );
  expect(
    compactChatName('Merhaba ekip, müşteri giriş ekranındaki hataları bul.', literal)?.value,
  ).toBe('Müşteri giriş ekranındaki hataları bul');
  expect(compactChatName('Please do not delete the history', literal)?.value).toBe(
    'Do not delete the history',
  );
  expect(compactChatName(request + ' PRIVATE-' + 'a'.repeat(25), mask)).toBeUndefined();
  expect(
    compactChatName('Please check payments', (s) => (s === 'Check payments' ? '' : s))?.value,
  ).toBe('Please check payments');
});
