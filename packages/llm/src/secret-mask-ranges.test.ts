import { describe, expect, it } from 'vitest';
import { scrubSecrets, secretMaskRanges } from './scrub-secrets.js';

describe('original secret mask ranges', () => {
  it('exposes only source offsets for ambiguous URL credentials', () => {
    const text = '😀 postgresql+psycopg2://svc:123,Canary881@db.example';
    const start = text.indexOf('svc:');
    expect(secretMaskRanges(text)).toEqual([{ start, end: text.lastIndexOf('@') }]);
    expect(scrubSecrets(text)).toBe('😀 postgresql+psycopg2://[REDACTED]@db.example');
  });

  it('hides the diagnostic when only normalization exposes a split URL password', () => {
    const text = 'connect custom:\u001b[0m//svc:pw/Canary881@db.example failed';
    expect(scrubSecrets(text)).toBe('[REDACTED]');
    expect(secretMaskRanges(text)).toEqual([{ start: 0, end: text.length }]);
  });

  it.each(['\r', '\r\n', '\u2028', '\u2029', '\t\n'])(
    'masks a password across a line break in an unlisted scheme (%#)',
    (separator) => {
      const text = 'custom://svc:pw/Canary881' + separator + '@db.example';
      expect(scrubSecrets(text)).not.toContain('Canary881');
      expect(secretMaskRanges(text)).toHaveLength(1);
    },
  );
  it('retains exact immutable source coordinates with astral text and overlapping rules', () => {
    const text = '😀 Bearer sk-proj-abcdefghijklmnopqrstuvw public';
    const ranges = secretMaskRanges(text);
    expect(ranges).toEqual([{ start: 10, end: 41 }]);
    expect(text.slice(ranges[0]?.start, ranges[0]?.end)).toBe('sk-proj-abcdefghijklmnopqrstuvw');
    expect(Object.isFrozen(ranges)).toBe(true);
    expect(Object.isFrozen(ranges[0])).toBe(true);
  });
  it.each([
    'Bearer sk-proj-abcdefghijklmnopqrstuvw public',
    'prefix https://user:password@example.invalid end',
    '?token=opaque$code|sh&public=yes',
    'sk-proj-abcdef\nghijklmnopqrstuvw',
    'sk-proj-abcde\u001b[0mfghijklmnopqrstuvw',
    'BearerBearerBearerBearerBearerBearerBearerBearerBearer opaque',
  ])('is at least as conservative as the diagnostic masker: %j', (text) => {
    let cursor = 0;
    let projected = '';
    for (const range of secretMaskRanges(text)) {
      expect(range.start).toBeGreaterThanOrEqual(cursor);
      expect(range.end).toBeLessThanOrEqual(text.length);
      projected += text.slice(cursor, range.start) + '[REDACTED]';
      cursor = range.end;
    }
    projected += text.slice(cursor);
    expect(projected === '[REDACTED]' || projected === scrubSecrets(text)).toBe(true);
  });
  it('does not mistake literal display notation for original secrets', () => {
    expect(secretMaskRanges('literal [REDACTED] <MASK:id=1;bytes=2>')).toEqual([]);
  });
});
