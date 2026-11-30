import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { resolveWorkRoot } from '../config/work-root.js';
import { InstructionLedger } from '../instructions/ledger.js';
import { InstructionLoader, type InstructionConsentDelegate } from '../instructions/loader.js';
import { instructionsOptionFor } from '../instructions/options.js';

import { scanSkills } from './scan.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-skill-consent-')));
  roots.push(root);
  const home = join(root, 'operator');
  const work = join(root, 'repo');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(join(work, '.git'), { recursive: true });
  const config = resolveConfig({});
  const load = (confirm?: InstructionConsentDelegate, trust = false) =>
    new InstructionLoader(work, home, Date.now).load(
      instructionsOptionFor(
        config.instructions,
        { trustInstructions: trust },
        confirm,
        config.skills,
      ),
      new AbortController().signal,
    );
  return { home, work, load };
}

function manifest(
  where: string,
  name: string,
  description = 'Local examples',
  body = 'Example skill body.',
) {
  const directory = join(where, '.agents', 'skills', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n${body}`,
    { mode: 0o600 },
  );
}

it('asks once for checked project sources and holds skill text out of the startup budget', async () => {
  const { work, home, load } = fixture();
  writeFileSync(join(work, 'AGENTS.md'), 'Use short examples.');
  const rules = join(work, '.relavium', 'rules');
  mkdirSync(rules, { recursive: true });
  writeFileSync(join(rules, 'always.md'), 'Keep edits small.');
  writeFileSync(join(rules, 'scoped.md'), '---\npaths: [src/*.ts]\n---\nA scoped rule.');
  manifest(work, 'release', 'Review release notes', 'PROJECT_SKILL_BODY_SENTINEL.');
  manifest(home, 'reference', 'Review local examples', 'GLOBAL_SKILL_BODY_SENTINEL.');
  const confirm = vi.fn<InstructionConsentDelegate>(() => Promise.resolve('approve'));
  const result = await load(confirm);
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm.mock.calls[0]?.[0].questions.map(({ source }) => source.layer).sort()).toEqual([
    'project',
    'rule',
    'rules',
    'skill',
  ]);
  expect(result.skills?.skills.map(({ name, status }) => [name, status])).toEqual([
    ['release', 'available'],
    ['reference', 'available'],
  ]);
  expect(result.skills?.rules.map(({ status }) => status)).toEqual(['available', 'available']);
  expect(result.budget?.parts.map(({ text }) => text)).toEqual([
    'Use short examples.',
    'Keep edits small.',
  ]);
  const snapshot = JSON.stringify(result, (_key, value: unknown) =>
    typeof value === 'bigint' ? String(value) : value,
  );
  expect(snapshot).not.toContain('PROJECT_SKILL_BODY_SENTINEL');
  expect(snapshot).not.toContain('GLOBAL_SKILL_BODY_SENTINEL');
  for (const entry of result.skills?.skills ?? []) expect(entry).not.toHaveProperty('source');
  expect(result.entries.map(({ source }) => source.layer)).toEqual(['project', 'rules']);
});

it('requires exact approval for headless global use and detects later manifest changes', async () => {
  const { work, home, load } = fixture();
  manifest(work, 'release');
  manifest(home, 'reference');
  await load(() => Promise.resolve('approve'));
  const before = await load();
  expect(before.skills?.skills.map(({ status }) => status)).toEqual(['available', 'not_approved']);
  const found = scanSkills(resolveWorkRoot(work, home), home).skills.find(
    ({ name }) => name === 'reference',
  );
  if (found?.status !== 'checked') throw new Error('Expected the global source.');
  expect(new InstructionLedger(home).approve([found.source], 'trust_command')).toBe('saved');
  const exact = await load();
  expect(exact.skills?.skills.map(({ status }) => status)).toEqual(['available', 'available']);

  manifest(home, 'reference', 'Revised examples');
  const next = await load();
  expect(next.skills?.skills.map(({ status }) => status)).toEqual(['available', 'not_approved']);
  const noticed = await load(() => Promise.resolve('skip'));
  expect(noticed.skills?.skills.map(({ status }) => status)).toEqual(['available', 'available']);
  expect(noticed.notices).toContainEqual({ kind: 'global_skills_changed', count: 1 });
});

it('checks a newly decoded catalog link even when it is hidden behind YAML string escapes', async () => {
  const { work, load } = fixture();
  const body = 'Local examples. '.repeat(90);
  manifest(work, 'release', 'Check release notes', body);
  await load(() => Promise.resolve('approve'));
  const destination = [...'https://example.test/reference']
    .map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .join('');
  manifest(work, 'release', `"Reference ${destination}"`, body);
  const confirm = vi.fn<InstructionConsentDelegate>(() => Promise.resolve('skip'));
  const changed = await load(confirm);
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm.mock.calls[0]?.[0].questions[0]?.verdict.reasons).toContain('url');
  expect(changed.skills?.skills[0]?.status).toBe('not_approved');
});

it('the explicit trust flag admits checked sources for the invocation without saving consent', async () => {
  const { work, home, load } = fixture();
  manifest(work, 'release');
  manifest(home, 'reference');
  const result = await load(undefined, true);
  expect(result.skills?.skills.map(({ status }) => status)).toEqual(['available', 'available']);
  expect(existsSync(join(home, '.relavium', 'instruction-consent.ndjson'))).toBe(false);
});
