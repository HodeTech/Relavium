import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { prepareSkillImport, scanSkillImports } from './import-candidates.js';
import { publishSkillImport } from './import-publication.js';
import { scanSkills } from './scan.js';

const fixtures: string[] = [];
afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-skill-import-')));
  fixtures.push(dir);
  const home = join(dir, 'home');
  const project = join(dir, 'project');
  const source = join(project, '.claude', 'skills', 'release');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(join(source, 'scripts'), { recursive: true });
  const manifest =
    '---\nname: release\ndescription: Prepare a release.\n---\nReview the checklist.\n';
  writeFileSync(join(source, 'SKILL.md'), manifest);
  writeFileSync(join(source, 'scripts', 'check.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const work = resolveWorkRoot(project, home);
  const candidate = scanSkillImports(work, home)[0];
  if (candidate === undefined) throw new Error('Expected a skill to import.');
  return { home, project, source, work, candidate, manifest };
}

it('publishes a complete copy and leaves the original available to its owner', async () => {
  const { work, home, source, candidate, manifest } = setup();
  const plan = prepareSkillImport(work, home, candidate);
  expect(existsSync(candidate.destination)).toBe(false);
  await publishSkillImport(plan, new AbortController().signal);
  expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(manifest);
  expect(readFileSync(join(source, 'SKILL.md'), 'utf8')).toBe(manifest);
  const script = join(candidate.destination, 'scripts', 'check.sh');
  expect(readFileSync(script, 'utf8')).toBe('#!/bin/sh\nexit 0\n');
  if (process.platform !== 'win32') expect(lstatSync(script).mode & 0o100).toBe(0o100);
  expect(scanSkills(work, home).skills.map(({ name }) => name)).toEqual(['release']);
  expect(readdirSync(join(work.root, '.agents', 'skills'))).toEqual(['release']);
});

it('refuses a source changed after review and preserves a destination created concurrently', async () => {
  const { work, home, source, candidate } = setup();
  const signal = new AbortController().signal;
  const stale = prepareSkillImport(work, home, candidate);
  writeFileSync(join(source, 'guide.md'), 'Later addition.');
  await expect(publishSkillImport(stale, signal)).rejects.toMatchObject({ code: 'changed' });
  expect(existsSync(candidate.destination)).toBe(false);

  const plan = prepareSkillImport(work, home, candidate);
  mkdirSync(candidate.destination, { recursive: true });
  writeFileSync(join(candidate.destination, 'SKILL.md'), 'Original destination bytes.');
  await expect(publishSkillImport(plan, signal)).rejects.toMatchObject({ code: 'conflict' });
  expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(
    'Original destination bytes.',
  );
});

it('does not discover skill folders in private .relavium state', () => {
  const { work, home, project, manifest } = setup();
  const privateSkill = join(project, '.relavium', 'skills', 'release');
  mkdirSync(privateSkill, { recursive: true });
  writeFileSync(join(privateSkill, 'SKILL.md'), manifest);
  expect(scanSkillImports(work, home).map(({ sourceKind }) => sourceKind)).toEqual(['.claude']);
  expect(scanSkills(work, home).skills).toEqual([]);
});
