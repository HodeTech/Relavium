import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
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
import {
  publishReviewedSkillImports,
  publishSkillImport,
  reviewSkillImport,
} from './import-publication.js';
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

it('hides installed skills only at the candidate’s destination scope', () => {
  const { home, project, work, candidate, manifest } = setup();
  const nested = join(project, 'nested');
  const nestedSource = join(nested, '.claude', 'skills', 'release');
  const otherSource = join(project, '.opencode', 'skills', 'release');
  mkdirSync(join(project, '.git'));
  for (const source of [nestedSource, otherSource]) {
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'SKILL.md'), manifest);
  }
  mkdirSync(candidate.destination, { recursive: true });
  writeFileSync(join(candidate.destination, 'guide.md'), 'Existing helper.');
  const nestedWork = resolveWorkRoot(nested, home);
  expect(scanSkillImports(nestedWork, home)).toHaveLength(3);

  writeFileSync(join(candidate.destination, 'SKILL.md'), manifest);
  expect(scanSkillImports(nestedWork, home).map(({ source }) => source)).toEqual([nestedSource]);
  const staleReview = tryCall(() => prepareSkillImportReview(work, home, candidate));
  if (staleReview.ok) throw new Error('Expected the imported manifest to block a stale review.');
  expect(staleReview.cause).toMatchObject({ code: 'manifest_exists' });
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
  'completes a destination in place (matching and extra helpers: %s)',
  async (withHelper) => {
    const { work, home, source, candidate, manifest } = setup();
    writeFileSync(join(source, 'guide.md'), 'Instructions.');
    const originalPlan = prepareSkillImport(work, home, candidate);
    mkdirSync(candidate.destination, { recursive: true });
    const root = lstatSync(candidate.destination, { bigint: true });
    const notes = join(candidate.destination, 'existing-notes.md');
    const script = join(candidate.destination, 'scripts', 'check.sh');
    if (withHelper) {
      writeFileSync(notes, 'Existing notes.');
      mkdirSync(join(candidate.destination, 'scripts'));
      writeFileSync(script, readFileSync(join(source, 'scripts', 'check.sh')), { mode: 0o700 });
    }
    const priorScript = withHelper ? lstatSync(script, { bigint: true }) : undefined;

    const signal = new AbortController().signal;
    await expect(publishSkillImport(originalPlan, signal)).rejects.toMatchObject({
      code: 'conflict',
    });

    const review = prepareSkillImportReview(work, home, candidate);
    expect(review.existingDestination?.kept).toHaveLength(withHelper ? 3 : 0);
    expect(await publishReviewedSkillImports([review], signal)).toEqual([
      { kind: 'copied', candidate },
    ]);
    expect(lstatSync(candidate.destination, { bigint: true }).ino).toBe(root.ino);
    expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(manifest);
    expect(readFileSync(join(candidate.destination, 'guide.md'), 'utf8')).toBe('Instructions.');
    expect(readFileSync(script, 'utf8')).toBe('#!/bin/sh\nexit 0\n');
    if (priorScript !== undefined) {
      expect(lstatSync(script, { bigint: true }).ino).toBe(priorScript.ino);
      expect(readFileSync(notes, 'utf8')).toBe('Existing notes.');
    }
  },
);

it('completes an existing skill at the 80-entry bound including its manifest', async () => {
  const { work, home, candidate, manifest } = setup();
  mkdirSync(candidate.destination, { recursive: true });
  for (let index = 0; index < 77; index += 1)
    writeFileSync(join(candidate.destination, `helper-${index}.md`), 'Retained helper.');

  const review = prepareSkillImportReview(work, home, candidate);
  expect(review.existingDestination?.kept).toHaveLength(77);
  expect(await publishReviewedSkillImports([review], new AbortController().signal)).toEqual([
    { kind: 'copied', candidate },
  ]);
  expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(manifest);
  expect(readFileSync(join(candidate.destination, 'helper-76.md'), 'utf8')).toBe(
    'Retained helper.',
  );
});

it('leaves an existing conflicting file at its original path', () => {
  const { work, home, candidate } = setup();
  mkdirSync(join(candidate.destination, 'scripts'), { recursive: true });
  const existing = join(candidate.destination, 'scripts', 'check.sh');
  writeFileSync(existing, 'Operator-owned data.');
  const attempt = tryCall(() => prepareSkillImportReview(work, home, candidate));
  if (attempt.ok) throw new Error('Expected a compatibility conflict.');
  expect(attempt.cause).toMatchObject({
    code: 'destination_conflict',
    conflictPath: ['scripts', 'check.sh'],
  });
  expect(readFileSync(existing, 'utf8')).toBe('Operator-owned data.');
  expect(existsSync(join(candidate.destination, 'SKILL.md'))).toBe(false);
});

it('validates completed companions in native publication and can resume the copy', async () => {
  const { work, home, source, candidate, manifest } = setup();
  mkdirSync(candidate.destination, { recursive: true });
  const plan = prepareSkillImport(work, home, candidate);
  const adapter = await nativeMetadata.loadNativeMetadataWriteAdapter();
  if (
    !nativeMetadata.supportsStructuralChanges(adapter) ||
    adapter.publishSkillManifest === undefined
  )
    throw new Error('Expected native skill manifest publication.');
  const publish = adapter.publishSkillManifest.bind(adapter);
  const helper = join(candidate.destination, 'scripts', 'check.sh');
  const wrapped: typeof publish = (...arguments_) => {
    writeFileSync(helper, 'Edited after the JavaScript check.');
    return publish(...arguments_);
  };
  vi.spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter').mockResolvedValueOnce(
    new Proxy(adapter, {
      get(target, key, receiver: unknown): unknown {
        return key === 'publishSkillManifest' ? wrapped : Reflect.get(target, key, receiver);
      },
    }),
  );
  const signal = new AbortController().signal;
  await expect(publishSkillImport(plan, signal)).rejects.toMatchObject({ code: 'incomplete' });
  expect(readFileSync(helper, 'utf8')).toBe('Edited after the JavaScript check.');
  expect(scanSkills(work, home).skills).toEqual([]);

  writeFileSync(helper, readFileSync(join(source, 'scripts', 'check.sh')));
  const kept = lstatSync(helper, { bigint: true });
  await publishSkillImport(prepareSkillImport(work, home, candidate), signal);
  expect(readFileSync(join(candidate.destination, 'SKILL.md'), 'utf8')).toBe(manifest);
  expect(lstatSync(helper, { bigint: true }).ino).toBe(kept.ino);
});

it('verifies copied contents before adopting a companion version for publication', async () => {
  const { work, home, candidate } = setup();
  mkdirSync(candidate.destination, { recursive: true });
  const plan = prepareSkillImport(work, home, candidate);
  const adapter = await nativeMetadata.loadNativeMetadataWriteAdapter();
  const helper = join(candidate.destination, 'scripts', 'check.sh');
  const edited = '#!/bin/sh\nexit 1\n';
  const publish: typeof adapter.publishMetadata = async (...args) => {
    const receipt = await adapter.publishMetadata(...args);
    if (existsSync(helper)) writeFileSync(helper, edited);
    return receipt;
  };
  vi.spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter').mockResolvedValueOnce(
    new Proxy(adapter, {
      get(target, key, receiver: unknown): unknown {
        return key === 'publishMetadata' ? publish : Reflect.get(target, key, receiver);
      },
    }),
  );
  await expect(publishSkillImport(plan, new AbortController().signal)).rejects.toMatchObject({
    code: 'incomplete',
  });
  expect(readFileSync(helper, 'utf8')).toBe(edited);
  expect(existsSync(join(candidate.destination, 'SKILL.md'))).toBe(false);
});

it('reports a failed check after the manifest is published as unconfirmed', async () => {
  const { work, home, candidate } = setup();
  mkdirSync(candidate.destination, { recursive: true });
  const review = prepareSkillImportReview(work, home, candidate);
  const adapter = await nativeMetadata.loadNativeMetadataWriteAdapter();
  if (
    !nativeMetadata.supportsStructuralChanges(adapter) ||
    adapter.publishSkillManifest === undefined
  )
    throw new Error('Expected native skill manifest publication.');
  const publish = adapter.publishSkillManifest.bind(adapter);
  const wrapped: typeof publish = async (...args) => {
    const receipt = await publish(...args);
    unlinkSync(join(candidate.destination, 'SKILL.md'));
    return receipt;
  };
  vi.spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter').mockResolvedValueOnce(
    new Proxy(adapter, {
      get(target, key, receiver: unknown): unknown {
        return key === 'publishSkillManifest' ? wrapped : Reflect.get(target, key, receiver);
      },
    }),
  );
  const outcomes = await publishReviewedSkillImports([review], new AbortController().signal);
  expect(outcomes).toMatchObject([{ kind: 'unconfirmed', candidate }]);
});

it('asks native recovery about reserved staging without adopting unowned entries', async () => {
  const { work, home, candidate } = setup();
  const reserved = join(candidate.destination, '.relavium-fs-stage-v1.1000000.unowned');
  mkdirSync(reserved, { recursive: true });
  const adapter = await nativeMetadata.loadNativeMetadataWriteAdapter();
  const recover = vi.fn(adapter.recoverMetadataStaging.bind(adapter));
  vi.spyOn(nativeMetadata, 'loadNativeMetadataWriteAdapter').mockResolvedValueOnce(
    new Proxy(adapter, {
      get(target, key, receiver: unknown): unknown {
        return key === 'recoverMetadataStaging' ? recover : Reflect.get(target, key, receiver);
      },
    }),
  );
  const signal = new AbortController().signal;
  await expect(reviewSkillImport(work, home, candidate, signal)).rejects.toMatchObject({
    code: 'pending_stage',
  });
  expect(recover).toHaveBeenCalledOnce();
  expect(existsSync(reserved)).toBe(true);
});

it('requires a fresh review when the existing destination changes after preview', async () => {
  const { work, home, candidate } = setup();
  mkdirSync(candidate.destination, { recursive: true });
  const plan = prepareSkillImport(work, home, candidate);
  writeFileSync(join(candidate.destination, 'new-notes.md'), 'New operator notes.');
  await expect(publishSkillImport(plan, new AbortController().signal)).rejects.toMatchObject({
    code: 'changed',
  });
  expect(readdirSync(candidate.destination)).toEqual(['new-notes.md']);
});
