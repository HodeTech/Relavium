import { SKILL_BOUNDS, matchGlob, utf8ByteLength } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { parseRuleHeader, parseSkillHeader, type SkillHeaderFault } from './header.js';

const release = 'name: release\ndescription: Release instructions.\n';
const document = (header: string, body = 'Release checklist.') => `---\n${header}---\n${body}`;

describe('skill header', () => {
  it('folds the description and retains the exact start of the body, ignoring tool policy', () => {
    const text =
      '\uFEFF' +
      document(
        'name: release\ndescription: >\n  Release steps\n  for this repository.\nallowed-tools: [anything]\ncustom-key: display-only\n',
      ).replaceAll('\n', '\r\n');
    const parsed = parseSkillHeader(text, 'release');
    expect(parsed).toEqual({
      ok: true,
      name: 'release',
      description: 'Release steps for this repository.',
      bodyOffset: text.indexOf('Release checklist.'),
      ignoredAllowedTools: true,
      otherKeys: ['custom-key'],
    });
  });

  it('accepts a closing line at exactly 8 KiB of original UTF-8, including multibyte text', () => {
    const initial = release + '# ' + 'é'.repeat(2_000);
    const fill = SKILL_BOUNDS.headerBytes - utf8ByteLength(document(initial + '\n', ''));
    const base = initial + 'x'.repeat(fill);
    expect(parseSkillHeader(document(base + '\n'), 'release').ok).toBe(true);
    expect(parseSkillHeader(document(base + 'x\n'), 'release')).toEqual({
      ok: false,
      fault: 'unclosed_frontmatter',
    });
  });

  const invalid: readonly (readonly [string, SkillHeaderFault])[] = [
    ['release checklist', 'no_frontmatter'],
    ['---\n' + release, 'unclosed_frontmatter'],
    [document('- release\n'), 'not_mapping'],
    [document('description: Example\n'), 'name_missing'],
    [document('name: Release\ndescription: Example\n'), 'name_invalid'],
    [document('name: other\ndescription: Example\n'), 'name_mismatch'],
    [document('name: release\n'), 'description_missing'],
    [document('name: release\ndescription: "   "\n'), 'description_missing'],
    [document('name: release\ndescription: true\n'), 'description_not_text'],
    [document('name: release\ndescription: ' + 'é'.repeat(1_025) + '\n'), 'description_too_long'],
    [document('name: release\n' + release), 'bad_yaml'],
    [document('name: release\ndescription: *source\n'), 'bad_yaml'],
    [document('<<: {name: release, description: Example}\n'), 'bad_yaml'],
  ];

  it.each(invalid)('refuses malformed skill content %#', (text, fault) => {
    expect(parseSkillHeader(text, 'release')).toEqual({ ok: false, fault });
  });
});

describe('rule header', () => {
  it('keeps rules with no header or no paths always on', () => {
    expect(parseRuleHeader('\uFEFFUse short examples.')).toEqual({
      ok: true,
      mode: 'always',
      paths: [],
      patterns: [],
      bodyOffset: 1,
    });
    expect(parseRuleHeader(document('{}\n'))).toMatchObject({ ok: true, mode: 'always' });
  });

  it('distinguishes an explicitly manual rule and one attached to checked paths', () => {
    expect(parseRuleHeader(document('paths: []\n'))).toMatchObject({ ok: true, mode: 'manual' });
    const text = document('paths: [src/**/*.ts, docs/*.md]\n');
    const scoped = parseRuleHeader(text);
    if (!scoped.ok) throw new Error(`Unexpected rule parse fault: ${scoped.fault}`);
    expect(scoped.mode).toBe('scoped');
    expect(scoped.patterns.some((pattern) => matchGlob(pattern, 'src/api/handler.ts'))).toBe(true);
    expect(scoped.patterns.some((pattern) => matchGlob(pattern, 'spec/handler.ts'))).toBe(false);
    expect(text.slice(scoped.bodyOffset)).toBe('Release checklist.');
  });

  it.each([
    [document('description: short\n'), 'unknown_key'],
    [document('paths: src/*.ts\n'), 'paths_not_list'],
    [document('paths: [false]\n'), 'paths_not_list'],
    [document('paths: ["' + 'x'.repeat(257) + '"]\n'), 'glob_too_long'],
    [document('paths: [' + 'test,'.repeat(17) + ']\n'), 'too_many_globs'],
    ['---\npaths: []\n', 'bad_yaml'],
    [document('paths: []\npaths: []\n'), 'bad_yaml'],
    ['x'.repeat(SKILL_BOUNDS.ruleBytes + 1), 'too_large'],
  ])('never turns malformed rule content %# into always-on text', (text, fault) => {
    expect(parseRuleHeader(text)).toEqual({ ok: false, fault });
  });

  it('keeps a specific glob reason without including the rule text', () => {
    expect(parseRuleHeader(document('paths: ["src/[ab].js"]\n'))).toEqual({
      ok: false,
      fault: 'bad_glob',
      reason: 'char',
    });
  });
});
