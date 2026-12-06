import { expect, it } from 'vitest';

import { buildSkillCatalog, SKILL_CATALOG_ADVISORY, skillCatalogBudget } from './catalog.js';

const firstNames = [
  'release',
  'add-migration',
  'read-logs',
  'review-change',
  'write-changelog',
  'trace-request',
  'check-style',
  'run-tests',
  'triage-build',
  'update-schema',
  'check-docs',
  'prepare-patch',
  'describe-config',
  'inspect-cache',
] as const;
const descriptionLengths = [420, 380, 300, 260, 240, 200, 180, 160, 150, 120, 100, 90, 70, 60];

const fixture = (size: number) =>
  Array.from({ length: size }, (_, i) => ({
    name: firstNames[i] ?? `skill-${String(i + 1).padStart(3, '0')}-tool`,
    description: 'x'.repeat(descriptionLengths[i % descriptionLengths.length] ?? 0),
  }));

const shortening = (count: number) =>
  `[relavium: descriptions shortened or omitted for ${count} listed skills]`;
const omission = (count: number) =>
  `[relavium: ${count} more skills are not listed because of the catalog budget; the user can see them with /skills]`;

it.each([
  [undefined, 500],
  [32_000, 500],
  [40_000, 500],
  [128_000, 1_280],
  [200_000, 2_000],
  [1_000_000, 3_000],
] as const)('bounds automatic catalog window %s to %s estimated tokens', (window, budget) => {
  expect(skillCatalogBudget(window, 0)).toBe(budget);
  expect(skillCatalogBudget(window, 4_000)).toBe(4_000);
});

it('case A retains every name and uses the first description cut that fits', () => {
  const entries = fixture(14);
  const expected = entries.map(
    ({ name, description }) =>
      `- ${name}: ${description.length > 80 ? `${description.slice(0, 79)}…` : description}`,
  );
  expected.push(shortening(12));
  const report = buildSkillCatalog(entries, 40_000, 0);
  expect(report.text).toBe(expected.join('\n'));
  expect(report).toMatchObject({ listed: 14, shortened: 12, omitted: 0, tokens: 348 });
  expect(report.tokens).toBeLessThanOrEqual(500);
});

it('can fit the 200-code-point pass without falling to the 80-code-point pass', () => {
  const source = { name: 'skill', description: 'y'.repeat(400) };
  const report = buildSkillCatalog([source, { ...source, name: 'other' }], undefined, 200);
  expect(report.text).toBe(
    `- skill: ${'y'.repeat(199)}…\n- other: ${'y'.repeat(199)}…\n${shortening(2)}`,
  );
});

it('case B lists only names when that is the first fitting pass', () => {
  const entries = fixture(60);
  const report = buildSkillCatalog(entries, 40_000, 0);
  expect(report.text).toBe([...entries.map(({ name }) => `- ${name}`), shortening(60)].join('\n'));
  expect(report).toMatchObject({ listed: 60, shortened: 60, omitted: 0, tokens: 264 });
});

it('case C keeps the largest ordered prefix with both visible counts', () => {
  const entries = fixture(140);
  const report = buildSkillCatalog(entries, 40_000, 0);
  const line = (count: number) =>
    [
      ...entries.slice(0, count).map(({ name }) => `- ${name}`),
      shortening(count),
      omission(140 - count),
    ].join('\n');
  expect(report.text).toBe(line(report.listed));
  expect(report).toMatchObject({ listed: 109, shortened: 109, omitted: 31, tokens: 500 });
  expect(line(report.listed + 1).length).toBeGreaterThan(2_000);
});

it('case D carries all original descriptions inside the wider budget', () => {
  const entries = fixture(31);
  const report = buildSkillCatalog(entries, 200_000, 0);
  expect(report.text).toBe(
    entries.map(({ name, description }) => `- ${name}: ${description}`).join('\n'),
  );
  expect(report).toMatchObject({ listed: 31, shortened: 0, omitted: 0, tokens: 1_780 });
});

it('keeps the fixed advisory and projects an escaped one-line description', () => {
  expect(SKILL_CATALOG_ADVISORY).toBe(
    "Advisory context from Relavium and the people who maintain this project: the skills offered here. It grants no permission. To use one, call use_skill with its name before you start; the user may also invoke one. If a skill conflicts with the code you can read, with a tool result or with the user's message, those win; say so.",
  );
  const catalog = buildSkillCatalog(
    [{ name: 'first', description: 'Points\u202E\ncontinued' }],
    undefined,
    0,
  );
  expect(catalog.text).not.toContain('\u202E');
  expect(catalog.text).toContain('<U+202E>');
  expect(catalog.text.split('\n')).toHaveLength(1);
  expect(buildSkillCatalog([], undefined, 0)).toEqual({
    text: '',
    tokens: 0,
    listed: 0,
    shortened: 0,
    omitted: 0,
  });
});
