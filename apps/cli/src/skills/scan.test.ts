import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SKILL_BOUNDS } from '@relavium/shared';
import { afterEach, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { GLOBAL_INSTRUCTION_ROOT } from '../instructions/discover.js';
import { scanSkills } from './scan.js';

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const temporary = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-skill-scan-')));
  folders.push(temporary);
  const home = join(temporary, 'operator');
  const work = join(temporary, 'repository');
  const cwd = join(work, 'src');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(cwd, { recursive: true });
  mkdirSync(join(work, '.git'));
  return { home, work, cwd, root: resolveWorkRoot(cwd, home) };
}

function skill(
  directory: string,
  name: string,
  text = `---\nname: ${name}\ndescription: Checked text.\n---\nA short checklist.`,
): void {
  const parent = join(directory, '.agents', 'skills', name);
  mkdirSync(parent, { recursive: true });
  writeFileSync(join(parent, 'SKILL.md'), text, { mode: 0o600 });
}

it('a nearer invalid manifest shadows project and operator definitions of the same name', () => {
  const { root, work, home, cwd } = setup();
  skill(cwd, 'release', 'Missing the required header.');
  skill(work, 'release');
  skill(home, 'release');
  skill(home, 'read-docs');
  mkdirSync(join(cwd, '.agents', 'skills', 'no-manifest'), { recursive: true });
  mkdirSync(join(cwd, '.agents', 'skills', 'invalid_name'), { recursive: true });
  const result = scanSkills(root, home);
  expect(result.invalidSkillNames).toBe(1);
  expect(result.skills.map(({ name, scope, status }) => [name, scope, status])).toEqual([
    ['release', 'project', 'skipped'],
    ['release', 'project', 'shadowed'],
    ['read-docs', 'global', 'checked'],
    ['release', 'global', 'shadowed'],
  ]);
  expect(result.skills[0]).toMatchObject({ reason: 'bad_header', fault: 'no_frontmatter' });
  expect(result.skills[3]).toMatchObject({ nearer: 'src/.agents/skills/release/SKILL.md' });
});

it('keeps the exact manifest bytes and routes while distinguishing always-on and scoped rules', () => {
  const { root, work, home } = setup();
  const raw =
    '\uFEFF---\r\nname: release\r\ndescription: Project release.\r\n---\r\nRelease workflow.';
  skill(work, 'release', raw);
  skill(home, 'reference');
  const rules = join(work, '.relavium', 'rules');
  mkdirSync(rules, { recursive: true });
  writeFileSync(join(rules, 'always.md'), 'Work incrementally.');
  writeFileSync(join(rules, 'scoped.md'), '---\npaths: [src/**/*.ts]\n---\nKeep types strict.');
  writeFileSync(join(rules, 'invalid.md'), '---\ndescription: no\n---\nHidden guidance.');
  const found = scanSkills(root, home);
  expect(found.skills[0]).toMatchObject({
    status: 'checked',
    scope: 'project',
    header: { description: 'Project release.' },
    source: {
      layer: 'skill',
      rootKey: root.key,
      bytes: Buffer.from(raw),
      sha256: createHash('sha256').update(raw).digest('hex'),
    },
  });
  expect(found.skills[1]).toMatchObject({
    source: {
      layer: 'global',
      rootKey: GLOBAL_INSTRUCTION_ROOT,
      ledgerPath: '~/.agents/skills/reference/SKILL.md',
    },
  });
  expect(found.rules).toMatchObject([
    { status: 'checked', source: { layer: 'rules' }, header: { mode: 'always' } },
    { status: 'skipped', reason: 'bad_header', fault: { fault: 'unknown_key' } },
    { status: 'checked', source: { layer: 'rule' }, header: { mode: 'scoped' } },
  ]);
});

it('caps manifest and per-directory rule discovery with visible incomplete counts', () => {
  const { root, work, home } = setup();
  for (let n = 0; n <= SKILL_BOUNDS.manifests; n++)
    skill(work, `item-${String(n).padStart(3, '0')}`);
  const rules = join(work, '.relavium', 'rules');
  mkdirSync(rules, { recursive: true });
  for (let n = 0; n <= SKILL_BOUNDS.rulesPerRoot; n++)
    writeFileSync(join(rules, `rule-${String(n).padStart(2, '0')}.md`), 'A short rule.');
  const result = scanSkills(root, home);
  expect(result.skills).toHaveLength(SKILL_BOUNDS.manifests);
  expect(result.rules).toHaveLength(SKILL_BOUNDS.rulesPerRoot);
  expect(result).toMatchObject({ skillsLimited: true, rulesLimited: true });
  expect(result.skills.at(-1)?.name).toBe('item-199');
});

it('refuses over-limit and non-UTF-8 manifests without admitting their descriptions', () => {
  const { root, work, home } = setup();
  skill(work, 'large', 'a'.repeat(SKILL_BOUNDS.manifestBytes + 1));
  skill(work, 'binary');
  writeFileSync(join(work, '.agents', 'skills', 'binary', 'SKILL.md'), Buffer.from([0xff]));
  expect(scanSkills(root, home).skills).toMatchObject([
    { name: 'binary', status: 'skipped', reason: 'not_text' },
    { name: 'large', status: 'skipped', reason: 'too_large' },
  ]);
});
