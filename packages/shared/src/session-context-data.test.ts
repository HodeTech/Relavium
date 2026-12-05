import { describe, expect, it } from 'vitest';
import { admitSessionData, SessionContextLiteralsSchema } from './session-context-data.js';

describe('bounded session name/value data', () => {
  it('owns a valid mapping including empty strings and ordinary prototype-like names', () => {
    const original = Object.fromEntries([
      ['normal', ''],
      ['__proto__', 'ordinary'],
      ['constructor', 'value'],
    ]);
    const parsed = SessionContextLiteralsSchema.parse(original);
    original['normal'] = 'changed';
    expect(parsed['normal']).toBe('');
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(Object.entries(parsed)).toEqual([
      ['normal', ''],
      ['__proto__', 'ordinary'],
      ['constructor', 'value'],
    ]);
  });
  const invalidEntries: readonly (readonly (readonly [string, unknown])[])[] = [
    Array.from({ length: 65 }, (_, i) => [`v${i}`, ''] as const),
    [['bad.name', 'value']],
    [['x', 3]],
    [
      ['same', 'first'],
      ['same', 'second'],
    ],
    [['long', 'x'.repeat(4097)]],
    Array.from({ length: 4 }, (_, i) => [`v${i}`, 'x'.repeat(4096)] as const),
  ];
  it.each(invalidEntries.map((entries, index) => ({ entries, index })))(
    'rejects invalid entries ($index) without exposing their contents',
    ({ entries }) => {
      expect(admitSessionData(entries)).toMatchObject({ ok: false });
    },
  );
  it('enforces authored collisions and refuses non-record sources', () => {
    expect(admitSessionData([['a', 'one']], { a: 'two' })).toMatchObject({ ok: false });
    expect(SessionContextLiteralsSchema.safeParse(['value']).success).toBe(false);
    expect(
      SessionContextLiteralsSchema.safeParse({
        get a() {
          throw new Error('must not read');
        },
      }).success,
    ).toBe(false);
  });
});
