import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { byCodeUnit } from '@relavium/shared';
import { afterEach, expect, it, vi } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import { isFsStagePath, isProtectedPath } from '../engine/tool-host/fs.js';
import * as nativeMetadata from '../engine/tool-host/fs-native-metadata.js';
import { tryCall } from '../process/attempt.js';
import {
  prepareSkillImport,
  prepareSkillImportReview,
  scanSkillImports,
} from './import-candidates.js';
import { publishReviewedSkillImports, publishSkillImport } from './import-publication.js';
import { scanSkills } from './scan.js';

const fixtures: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function beforeNativePublish(run: (stage: string) => void): Promise<void> {
  const adapter = await nativeMetadata.loadNativeMetadataWriteAdapter();
  if (
    !nativeMetadata.supportsStructuralChanges(adapter) ||
    adapter.publishSkillDirectory === undefined
  )
    throw new Error('Expected native skill publication.');
  const publish = adapter.publishSkillDirectory.bind(adapter);
  const wrapped: typeof publish = (parent, stage, ...arguments_) => {
    run(join(parent.path, stage));
    return publish(parent, stage, ...arguments_);
  };
  vi.spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter').mockResolvedValueOnce(
    new Proxy(adapter, {
      get(target, key, receiver: unknown): unknown {
        return key === 'publishSkillDirectory' ? wrapped : Reflect.get(target, key, receiver);
      },
    }),
  );
}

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

it('retries beside a protected stage left before installation', async () => {
  const { work, home, candidate, manifest } = setup();
  const leftover = join(
    work.root,
    '.agents',
    'skills',
    '.relavium-skill-import-0123456789abcdef0123456789abcdef',
  );
  mkdirSync(leftover, { recursive: true, mode: 0o700 });
  const reserved = join(leftover, 'SKILL.md');
  writeFileSync(reserved, manifest);
  expect(isFsStagePath(reserved)).toBe(true);
  expect(isProtectedPath(reserved)).toBe(true);
  expect(scanSkills(work, home).skills).toEqual([]);

  await publishSkillImport(prepareSkillImport(work, home, candidate), new AbortController().signal);
  expect(scanSkills(work, home).skills.map(({ name }) => name)).toEqual(['release']);
  expect(readFileSync(reserved, 'utf8')).toBe(manifest);
});

it('checks companions again in native publication and retires an incomplete stage', async () => {
  const { work, home, candidate } = setup();
  const plan = prepareSkillImport(work, home, candidate);
  await beforeNativePublish((stage) => unlinkSync(join(stage, 'scripts', 'check.sh')));

  await expect(publishSkillImport(plan, new AbortController().signal)).rejects.toMatchObject({
    code: 'changed',
  });
  expect(scanSkills(work, home).skills).toEqual([]);
  expect(existsSync(candidate.destination)).toBe(false);
  expect(readdirSync(join(work.root, '.agents', 'skills'))).toEqual([]);
  await publishSkillImport(prepareSkillImport(work, home, candidate), new AbortController().signal);
  expect(scanSkills(work, home).skills.map(({ name }) => name)).toEqual(['release']);
});

it('retires the stage when cancelled at publication', async () => {
  const { work, home, candidate } = setup();
  const cancellation = new AbortController();
  await beforeNativePublish(() => cancellation.abort());
  await expect(
    publishSkillImport(prepareSkillImport(work, home, candidate), cancellation.signal),
  ).rejects.toThrow();
  expect(existsSync(candidate.destination)).toBe(false);
  expect(readdirSync(join(work.root, '.agents', 'skills'))).toEqual([]);
});

it.each([
  ['---\nname: other\ndescription: Review this.\n---\n', 'name_mismatch'],
  ['---\nname: release\ndescription: USE FOR: reviewing.\n---\n', 'bad_yaml'],
  ['---\nname: release\n---\n', 'description_missing'],
  ['Review the checklist.\n', 'no_frontmatter'],
])('reports an actionable header fault (%s)', (text, fault) => {
  const { work, home, source, candidate } = setup();
  writeFileSync(join(source, 'SKILL.md'), text);
  const attempt = tryCall(() => prepareSkillImportReview(work, home, candidate));
  if (attempt.ok) throw new Error('Expected a header refusal.');
  expect(attempt.cause).toMatchObject({ code: 'header', headerFault: fault });
});

it('keeps the exact reviewed bytes and continues after a destination conflict or source edit', async () => {
  const { work, home, source, candidate } = setup();
  for (const name of ['conflict', 'changed', 'later']) {
    const folder = join(work.root, '.claude', 'skills', name);
    mkdirSync(folder);
    writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: Test skill.\n---\n`);
  }
  const reviews = [...scanSkillImports(work, home)]
    .sort((left, right) => byCodeUnit(left.name, right.name))
    .map((choice) => prepareSkillImportReview(work, home, choice));
  writeFileSync(join(work.root, '.claude', 'skills', 'changed', 'notes.md'), 'A later edit.');
  const signal = new AbortController().signal;
  const results = await publishReviewedSkillImports(reviews, signal);
  expect(results.map(({ candidate: choice, kind }) => [choice.name, kind])).toEqual([
    ['changed', 'failed'],
    ['conflict', 'copied'],
    ['later', 'copied'],
    ['release', 'copied'],
  ]);
  expect(readFileSync(join(candidate.destination, 'scripts', 'check.sh'), 'utf8')).toBe(
    readFileSync(join(source, 'scripts', 'check.sh'), 'utf8'),
  );

  const existing = join(work.root, '.agents', 'skills', 'conflict', 'SKILL.md');
  const previous = readFileSync(existing, 'utf8');
  expect(await publishReviewedSkillImports(reviews.slice(1, 2), signal)).toMatchObject([
    { kind: 'failed', reason: 'Destination already exists.' },
  ]);
  expect(readFileSync(existing, 'utf8')).toBe(previous);
});

it.each([false, true])(
  'reports a destination without a manifest and preserves its contents (helper file: %s)',
  async (withHelper) => {
    const { work, home, candidate, manifest } = setup();
    const originalPlan = prepareSkillImport(work, home, candidate);
    mkdirSync(candidate.destination, { recursive: true });
    const helper = 'existing-notes.md';
    if (withHelper) writeFileSync(join(candidate.destination, helper), 'Existing notes.');

    const attempt = tryCall(() => prepareSkillImportReview(work, home, candidate));
    if (attempt.ok) throw new Error('Expected the existing folder to block the copy.');
    expect(attempt.cause).toMatchObject({
      code: 'destination_without_manifest',
      destinationOccupied: true,
    });
    const signal = new AbortController().signal;
    await expect(publishSkillImport(originalPlan, signal)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(readdirSync(candidate.destination)).toEqual(withHelper ? [helper] : []);

    const moved = `${candidate.destination}-previous`;
    renameSync(candidate.destination, moved);
    await publishSkillImport(prepareSkillImport(work, home, candidate), signal);
    expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(manifest);
    expect(readdirSync(moved)).toEqual(withHelper ? [helper] : []);
  },
);
