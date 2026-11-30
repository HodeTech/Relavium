import { describe, expect, it } from 'vitest';

import { compileGlob, matchGlob, type GlobError } from './glob.js';

const vectors: readonly (readonly [string, string, boolean])[] = [
  ['src/**', 'src/a.ts', true],
  ['src/**', 'src/a/b/c.ts', true],
  ['src/**', 'src', false],
  ['src/**', 'lib/a.ts', false],
  ['src/**/*.ts', 'src/a.ts', true],
  ['src/**/*.ts', 'src/a/b.ts', true],
  ['src/**/*.ts', 'src/a/b.tsx', false],
  ['*.test.ts', 'a.test.ts', true],
  ['*.test.ts', 'src/deep/a.test.ts', true],
  ['*.test.ts', 'src/a.ts', false],
  ['./docs/*.md', 'docs/a.md', true],
  ['./docs/*.md', 'docs/sub/a.md', false],
  ['*', '.env', true],
  ['docs/', 'docs/a.md', true],
  ['docs/', 'docs', false],
  ['**', 'x/y/z', true],
  ['**/x', 'x', true],
  ['**/x', 'a/b/x', true],
  ['a/**/b', 'a/b', true],
  ['a/**/b', 'a/x/y/b', true],
  ['a/**/b', 'a/x/y/c', false],
  ['src/{api,lib}/**', 'src/api/x.ts', true],
  ['src/{api,lib}/**', 'src/lib/y/z.ts', true],
  ['src/{api,lib}/**', 'src/ui/x.ts', false],
  ['src/**/*.{ts,tsx}', 'src/a/b.tsx', true],
  ['src/**/*.{ts,tsx}', 'src/a/b.js', false],
  ['a?c', 'abc', true],
  ['a?c', 'a/c', false],
  ['a?c', 'ac', false],
  ['a?c', 'a🟠c', true],
  ['a*c', 'abbbc', true],
  ['a*c', 'a/c', false],
  ['SRC/**', 'src/a.ts', true],
  ['src/(a).ts', 'src/(a).ts', true],
  ['src/a b.ts', 'src/a b.ts', true],
  ['Süß/*.md', 'süss/README.MD', true],
];

describe('scoped rules glob', () => {
  it.each(vectors)('%s matched against %s is %s', (pattern, path, expected) => {
    const compiled = compileGlob(pattern);
    if (!compiled.ok) throw new Error(`Unexpected compile failure: ${compiled.error}`);
    expect(matchGlob(compiled, path)).toBe(expected);
  });

  const invalid: readonly (readonly [string, GlobError])[] = [
    ['', 'length'],
    ['🙂'.repeat(257), 'length'],
    ['/src/**', 'leading_slash'],
    ['src/../x', 'segment'],
    ['src//x', 'segment'],
    ['src/a**b', 'double_star'],
    ['src\\x', 'char'],
    ['src/[ab].ts', 'char'],
    ['!src/**', 'negation'],
    ['a:b/x', 'char'],
    ['src/+(a).ts', 'char'],
    ['src/\u0000name', 'char'],
    ['src/\u202Ename', 'char'],
    ['{a,b', 'brace'],
    ['{a}', 'brace'],
    ['{a,{b,c}}', 'brace'],
    ['src/{a/b,c}/x', 'brace'],
    ['src/{1..8,a}', 'brace'],
    ['{a,b}'.repeat(5), 'expansions'],
  ];

  it.each(invalid)('refuses %s with a closed %s reason', (pattern, error) => {
    expect(compileGlob(pattern)).toEqual({ ok: false, error });
  });

  it('lets a caller limit all comparisons across recursive segments and brace alternatives', () => {
    const compiled = compileGlob('**/a*a*a*a*b/**/end.{txt,md}');
    if (!compiled.ok) throw new Error('Expected a supported rule');
    const exceeded = new Error('test work bound');
    let left = 100;
    expect(() =>
      matchGlob(compiled, `${'a'.repeat(48)}/`.repeat(20) + 'end.js', () => {
        if (--left === 0) throw exceeded;
      }),
    ).toThrow(exceeded);
  });
});
