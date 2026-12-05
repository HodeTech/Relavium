import {
  chmodSync,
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

import { afterEach, expect, it } from 'vitest';

import {
  inspectGlobalSkillsJail,
  inspectInstructionPath,
  inspectProjectJail,
  inspectRulesJail,
  readCheckedInstruction,
} from './instruction-file-state.js';

const folders: string[] = [];
afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-skill-files-')));
  folders.push(root);
  const home = join(root, 'operator');
  const cwd = join(root, 'project');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(cwd);
  return { home, cwd };
}

it('uses the existing descriptor reader only for a regular markdown file in the checked rules directory', () => {
  const { home, cwd } = fixture();
  const rule = join(cwd, '.relavium', 'rules', 'api.md');
  const sibling = join(cwd, '.relavium', 'unrelated.md');
  mkdirSync(join(cwd, '.relavium', 'rules'), { recursive: true });
  writeFileSync(rule, 'Keep types strict.');
  writeFileSync(sibling, 'Private operator setting.');
  const project = inspectProjectJail(cwd, home);
  if (project === undefined) throw new Error('Expected the work root jail');
  const rules = inspectRulesJail(project, cwd);
  if (rules === undefined) throw new Error('Expected the rules jail');
  expect(inspectInstructionPath(rule, project)).toEqual({
    kind: 'skipped',
    reason: 'outside_root',
  });
  expect(inspectInstructionPath(sibling, rules)).toEqual({
    kind: 'skipped',
    reason: 'outside_root',
  });
  const opened = inspectInstructionPath(rule, rules);
  if (opened.kind !== 'checked') throw new Error('Expected a checked rule');
  expect(readCheckedInstruction(opened, rules)).toEqual({
    kind: 'bytes',
    bytes: Buffer.from('Keep types strict.'),
  });
  expect(readCheckedInstruction(opened, rules, [], 3)).toEqual({
    kind: 'skipped',
    reason: 'too_large',
  });
});

it('an independent scope replacement invalidates an already checked global skill route', () => {
  const { home } = fixture();
  const root = join(home, '.agents', 'skills');
  const folder = join(root, 'release');
  const path = join(folder, 'SKILL.md');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, 'Review the release.', { mode: 0o600 });
  const jail = inspectGlobalSkillsJail(home);
  if (jail === undefined) throw new Error('Expected the checked operator skill tree');
  const route = inspectInstructionPath(path, jail);
  if (route.kind !== 'checked') throw new Error('Expected the checked skill');
  renameSync(root, root + '-old');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, 'Review the release.', { mode: 0o600 });
  expect(readCheckedInstruction(route, jail).kind).toBe('skipped');
});

it.skipIf(process.platform === 'win32')(
  'refuses outside links, hard links and writable global directories',
  () => {
    const { home, cwd } = fixture();
    const folder = join(home, '.agents', 'skills', 'release');
    const path = join(folder, 'SKILL.md');
    const outside = join(cwd, 'elsewhere.md');
    mkdirSync(folder, { recursive: true });
    writeFileSync(outside, 'Outside the operator skill tree.');
    const jail = inspectGlobalSkillsJail(home);
    if (jail === undefined) throw new Error('Expected the checked operator skill tree');
    symlinkSync(outside, path);
    expect(inspectInstructionPath(path, jail)).toEqual({ kind: 'skipped', reason: 'outside_root' });
    rmSync(path);
    linkSync(outside, path);
    expect(inspectInstructionPath(path, jail)).toEqual({ kind: 'skipped', reason: 'outside_root' });
    rmSync(path);
    writeFileSync(path, 'Checked file.');
    chmodSync(folder, 0o777);
    expect(inspectInstructionPath(path, jail)).toEqual({ kind: 'skipped', reason: 'outside_root' });
  },
);
