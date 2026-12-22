import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createNodeFsCapability, readJailedFile } from './fs.js';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'relavium-scope-')));
});
afterEach(async () => rm(root, { recursive: true, force: true }));

function capability() {
  return createNodeFsCapability({
    operatorHomeDir: root,
    tier: 'sandboxed',
    workspaceDir: root,
    readOnly: true,
  });
}

const hint = 'No match at this level. Use **/name to include subdirectories.';

it('distinguishes the selected directory from its twelve nested manifests and an ignored sibling', async () => {
  await writeFile(join(root, '.gitignore'), '/skills/ignored/\n');
  await writeFile(join(root, 'SKILL.md'), 'outside');
  await mkdir(join(root, 'skills'));
  await writeFile(join(root, 'skills', 'README.md'), 'intro');
  for (let i = 0; i <= 12; i++) {
    const dir = join(root, 'skills', i === 0 ? 'ignored' : String(i));
    await mkdir(dir);
    await writeFile(join(dir, 'SKILL.md'), 'match match\nmatch');
  }
  const fs = capability();
  const glob = 'SKILL.md';
  const nested = '**/SKILL.md';
  const pattern = 'match';
  const find = await fs.findFiles?.('skills', { glob });
  expect(find).toMatchObject({
    files: [],
    scopeHint: hint,
    stats: { filesScanned: 0, incomplete: false },
  });
  expect(find?.stats.entriesVisited).toBe(26);
  expect(await fs.searchFiles?.('skills', { glob, pattern })).toMatchObject({
    matches: [],
    scopeHint: hint,
    stats: { filesScanned: 0, textFilesSearched: 0, incomplete: false },
  });
  const files = await fs.findFiles?.('skills', { glob: nested });
  expect(files?.files).toHaveLength(12);
  expect(files?.stats).toMatchObject({
    filesScanned: 12,
    filesReturned: 12,
    bytesScanned: 0,
    incomplete: false,
  });
  expect(files).not.toHaveProperty('scopeHint');
  const search = await fs.searchFiles?.('skills', { glob: nested, pattern });
  expect(search?.matches).toHaveLength(24);
  expect(search?.stats).toMatchObject({
    filesScanned: 12,
    textFilesSearched: 12,
    matchingLines: 24,
    matchingFiles: 12,
    bytesScanned: 204,
    incomplete: false,
  });
  expect(search).not.toHaveProperty('scopeHint');
  for (const filter of [glob, nested]) {
    const listing = await fs.listDirectory('skills', { glob: filter });
    expect(listing.entries).toEqual([]);
    expect(listing.scopeHint).toMatch(/recursive.*\*\*\/name/);
  }
  expect(await fs.listDirectory('skills', { glob, recursive: true })).toMatchObject({
    entries: [],
    scopeHint: hint,
  });
  // Listing applies the read floor and its own glob, without discovery ignore rules.
  expect(
    (await fs.listDirectory('skills', { glob: nested, recursive: true })).entries,
  ).toHaveLength(13);
  await writeFile(join(root, 'skills', glob), 'match');
  expect((await fs.findFiles?.('skills', { glob }))?.files).toHaveLength(1);
  expect((await fs.searchFiles?.('skills', { glob: nested, pattern }))?.stats.matchingFiles).toBe(
    13,
  );
});

it('counts charged binary reads and skips without treating every candidate as searched text', async () => {
  const fs = capability();
  await writeFile(join(root, 'binary.txt'), Buffer.from([65, 0, 66]));
  await writeFile(join(root, 'empty.txt'), '');
  const opts = { glob: '*.txt', pattern: 'missing' };
  expect(await fs.searchFiles?.('.', opts)).toMatchObject({
    scopeHint: hint,
    stats: {
      filesScanned: 2,
      textFilesSearched: 1,
      skippedBinary: 1,
      bytesScanned: 3,
      incomplete: false,
    },
  });
  await writeFile(join(root, 'big.txt'), Buffer.alloc(1024 * 1024 + 1));
  const partial = await fs.searchFiles?.('.', opts);
  expect(partial?.stats).toMatchObject({
    filesScanned: 3,
    textFilesSearched: 1,
    skippedOversize: 1,
    incomplete: true,
  });
  expect(partial?.stats).not.toHaveProperty('limit');
  expect(partial?.scopeHint).toMatch(/Partial.*\*\*\/name/);
  expect(partial?.scopeHint).not.toContain('No match at this level.');
});

it('counts matching lines in a partial file without counting a complete text search', async () => {
  await writeFile(join(root, 'long'), 'match\n'.repeat(210));
  const search = await capability().searchFiles?.('.', { glob: 'long', pattern: 'match' });
  expect(search?.stats).toMatchObject({
    filesScanned: 1,
    textFilesSearched: 0,
    matchingFiles: 1,
    matchingLines: 200,
    limit: 'matches',
    incomplete: true,
  });
  expect(search).not.toHaveProperty('scopeHint');
  await writeFile(join(root, 'long'), 'match\n'.repeat(199) + 'match');
  const exact = await capability().searchFiles?.('.', { glob: 'long', pattern: 'match' });
  expect(exact?.stats).toMatchObject({
    matchingLines: 200,
    textFilesSearched: 1,
    incomplete: true,
    limit: 'matches',
  });
});

it('never repeats the supplied glob or gives a level hint for a recursive search', async () => {
  const fs = capability();
  for (const glob of ['**', '**/absent', 'nested/absent']) {
    expect(await fs.findFiles?.('.', { glob })).not.toHaveProperty('scopeHint');
    expect(await fs.listDirectory('.', { glob, recursive: true })).not.toHaveProperty('scopeHint');
  }
  expect(await fs.searchFiles?.('.', { pattern: 'missing' })).not.toHaveProperty('scopeHint');
  expect(await fs.findFiles?.('.', { glob: 'private-name*' })).toMatchObject({ scopeHint: hint });
});

it('keeps search accounting separate from the find host’s binary probe', async () => {
  const path = join(root, 'large.txt');
  await writeFile(path, 'a'.repeat(9000));
  const budget = { remaining: 9000 };
  // The same zero size limit as find. The probe runs before that size check.
  const read = await readJailedFile(path, 0, true, undefined, undefined, budget);
  expect(read.kind).toBe('oversize');
  expect(9000 - budget.remaining).toBe(8192);
  const find = await capability().findFiles?.('.', { glob: 'large.txt' });
  expect(find?.stats).toMatchObject({ filesScanned: 1, filesReturned: 1, bytesScanned: 0 });
});
it('keeps ignore policy in force for a narrower workflow assignment', async () => {
  await mkdir(join(root, 'src', 'docs'), { recursive: true });
  await writeFile(join(root, '.gitignore'), '/src/docs/hidden.md\n');
  for (const name of ['kept', 'hidden'])
    await writeFile(join(root, 'src', 'docs', name + '.md'), 'match');
  const fs = createNodeFsCapability({
    operatorHomeDir: root,
    tier: 'sandboxed',
    workspaceDir: root,
    readOnly: true,
    projectRead: (p) => p === 'src/docs' || p.startsWith('src/docs/'),
  });
  const files = await fs.findFiles?.('src/docs', { glob: '*.md' });
  expect(files?.stats.incomplete).toBe(false);
  expect(files?.files).toHaveLength(1);
  expect(JSON.stringify(files)).toContain('kept.md');
  expect(JSON.stringify(files)).not.toContain('hidden.md');
  expect((await fs.searchFiles?.('src/docs', { pattern: 'match' }))?.matches).toHaveLength(1);
  await writeFile(join(root, 'src', '.gitignore'), '');
  expect((await fs.findFiles?.('src/docs', { glob: '*.md' }))?.stats.incomplete).toBe(true);
});
