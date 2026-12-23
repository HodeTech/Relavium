import { expect, it } from 'vitest';
import { additionalUrlCredentials } from './url-credential-ranges.js';

it.each([
  'https://user:pa,Canary881@db.example/path',
  'https://u:pa/123://456://Canary881@host',
  'https:/\n/user:pw/Canary881@host',
  'git+ssh://git:pa/Canary881@repo.example/a',
])('covers the original password span %#', (text) => {
  const spans = additionalUrlCredentials(text, () => false);
  expect(spans.some(({ start, end }) => text.slice(start, end).includes('Canary881'))).toBe(true);
});

it('leaves a public contact intact', () => {
  expect(
    additionalUrlCredentials('https://example.org/contact/help@example.org', () => true),
  ).toEqual([]);
});
