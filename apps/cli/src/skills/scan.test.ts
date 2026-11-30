import { createHash } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SKILL_BOUNDS } from '@relavium/shared';
import { afterEach, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { GLOBAL_INSTRUCTION_ROOT } from '../instructions/discover.js';
import { listSkillFiles, loadSkillBody, readSkillHelper } from './files.js';
import { settleSkillsScan } from './inventory.js';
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

function approvedSkill(root: ReturnType<typeof resolveWorkRoot>, home: string) {
  const scan = scanSkills(root, home);
  const first = scan.skills[0];
  if (first?.status !== 'checked') throw new Error('Expected a checked fixture skill.');
  const entry = settleSkillsScan(scan, new Set([first.source])).skills[0];
  if (entry?.status !== 'available') throw new Error('Expected an approved fixture skill.');
  return entry;
}

it('checks the current manifest, admits a plain helper, and projects hidden controls visibly', () => {
  const { root, work, home } = setup();
  skill(work, 'release');
  const folder = join(work, '.agents', 'skills', 'release');
  writeFileSync(join(folder, 'template.md'), 'A checklist.\u202e');
  writeFileSync(join(folder, 'binary.md'), Buffer.from([0, 0xff]));
  writeFileSync(join(folder, 'large.md'), Buffer.alloc(SKILL_BOUNDS.helperBytes + 1, 65));
  writeFileSync(join(folder, '.env.local'), 'sensitive');
  mkdirSync(join(folder, 'scripts'));
  writeFileSync(join(folder, 'scripts', 'preflight.sh'), 'echo check');
  const entry = approvedSkill(root, home);
  expect(loadSkillBody(entry)).toBe('A short checklist.');
  expect(readSkillHelper(entry, 'template.md')).toBe('A checklist.<U+202E>');
  for (const path of [
    'binary.md',
    '.env.local',
    '../SKILL.md',
    'scripts//preflight.sh',
    '/template.md',
    'template.md:stream',
    'scripts\\preflight.sh',
    'nul.txt',
    'large.md.',
  ]) {
    expect(readSkillHelper(entry, path)).toBe('That file is not available.');
  }
  expect(readSkillHelper(entry, 'large.md')).toBe(
    'That file is larger than 128 KiB and was not read.',
  );
  expect(listSkillFiles(entry)).toContainEqual({ path: 'scripts/preflight.sh', script: true });
  expect(listSkillFiles(entry).map(({ path }) => path)).not.toContain('.env.local');
  writeFileSync(join(folder, 'SKILL.md'), 'Changed without approval.');
  expect(loadSkillBody(entry)).toBeUndefined();
  expect(readSkillHelper(entry, 'template.md')).toBe('That skill is not available.');
});

it.skipIf(process.platform === 'win32')(
  'binds a global helper to the admitted canonical folder',
  () => {
    const { root, home } = setup();
    skill(home, 'release');
    skill(home, 'z-other');
    const folder = join(home, '.agents', 'skills', 'release');
    const other = join(home, '.agents', 'skills', 'z-other', 'template.md');
    writeFileSync(other, 'Other skill data');
    symlinkSync(other, join(folder, 'link.md'));
    linkSync(other, join(folder, 'hard.md'));
    const entry = approvedSkill(root, home);
    expect(readSkillHelper(entry, 'link.md')).toBe('That file is not available.');
    expect(readSkillHelper(entry, 'hard.md')).toBe('That file is not available.');
    renameSync(folder, folder + '-original');
    skill(home, 'release');
    expect(loadSkillBody(entry)).toBeUndefined();
  },
);
