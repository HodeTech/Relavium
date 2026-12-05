import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveWorkRoot } from '../config/work-root.js';
import {
  inspectInstructionPath,
  inspectProjectJail,
  MAX_INSTRUCTION_BYTES,
  readCheckedInstruction,
} from '../permissions/instruction-file-state.js';
import {
  discoverInstructions,
  GLOBAL_INSTRUCTION_PATH,
  GLOBAL_INSTRUCTION_ROOT,
} from './discover.js';

describe('instruction discovery', () => {
  let sandbox: string;
  let home: string;
  let project: string;
  let child: string;
  let global: string;

  beforeEach(() => {
    sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-instruction-read-')));
    home = join(sandbox, 'home');
    project = join(home, 'repo');
    child = join(project, 'app');
    global = join(home, '.relavium');
    mkdirSync(join(project, '.git'), { recursive: true });
    mkdirSync(child);
    mkdirSync(global, { mode: 0o700 });
  });
  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  function discover(extraFiles: readonly string[] = [], cwd = child) {
    return discoverInstructions(resolveWorkRoot(cwd, home), home, { loadGlobal: true, extraFiles });
  }

  it('walks the exact names in candidate order and leaves deeper directories alone', () => {
    for (const parent of [project, child]) {
      writeFileSync(join(parent, 'AGENTS.md'), 'Check the test output.\n');
      writeFileSync(join(parent, 'AGENTS.local.md'), 'Keep worktree defaults.\n');
      mkdirSync(join(parent, 'guide'));
      writeFileSync(join(parent, 'guide', 'checks.md'), 'Read the test summary.\n');
    }
    writeFileSync(join(global, 'AGENTS.md'), 'Prefer concise summaries.\n');
    mkdirSync(join(child, 'deep'));
    writeFileSync(join(child, 'deep', 'AGENTS.md'), 'Read the requirements.\n');

    const { files, paths, chainCut } = discover(['guide/checks.md']);
    expect(files.map(({ layer, path, depth }) => [layer, path, depth])).toEqual([
      ['project', 'AGENTS.md', 0],
      ['local', 'AGENTS.local.md', 0],
      ['extra', 'guide/checks.md', 0],
      ['project', 'app/AGENTS.md', 1],
      ['local', 'app/AGENTS.local.md', 1],
      ['extra', 'app/guide/checks.md', 1],
      ['global', GLOBAL_INSTRUCTION_PATH, -1],
    ]);
    expect(paths).toHaveLength(files.length);
    expect(chainCut).toBe(false);
    expect(files.at(-1)).toMatchObject({ kind: 'source', rootKey: GLOBAL_INSTRUCTION_ROOT });
    expect(discover([], home).files.map(({ path }) => path)).toEqual([GLOBAL_INSTRUCTION_PATH]);
  });

  it('keeps the first source for independently checked hard links and internal symbolic aliases', () => {
    const first = join(project, 'AGENTS.md');
    writeFileSync(first, 'Run the test suite.\n');
    linkSync(first, join(project, 'AGENTS.local.md'));
    symlinkSync(first, join(child, 'guide.md'), 'file');

    const { files, paths } = discover(['guide.md']);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      kind: 'source',
      path: 'AGENTS.md',
      aliases: ['AGENTS.local.md', 'app/guide.md'],
    });
    expect(paths).toHaveLength(3);
    expect(new Set(paths.map(({ identity }) => identity)).size).toBe(1);
  });

  it('holds a bounded scrubbed request label alongside the checked path', () => {
    const concealed = 'guides-sk-proj-fixture\u202Eopaquevalue57486';
    const directory = join(project, concealed);
    mkdirSync(directory);
    writeFileSync(join(directory, 'AGENTS.md'), 'Use the local test fixture.\n');
    expect(discover([], directory).files[0]).toMatchObject({
      kind: 'source',
      path: `${concealed}/AGENTS.md`,
      modelLabel: '[REDACTED]',
    });
    const long = join(project, '~' + 'a'.repeat(130));
    mkdirSync(long);
    writeFileSync(join(long, 'AGENTS.md'), 'Use the local test fixture.\n');
    const source = discover([], long).files[0];
    if (source?.kind !== 'source') throw new Error('Expected a checked source');
    expect(source.modelLabel).toHaveLength(120);
    expect(source.modelLabel).toMatch(/^\.\/~a+…$/u);
  });

  it('uses a checked target for an internal link and binds both route and content', () => {
    const first = join(project, 'guide-a.md');
    const second = join(project, 'guide-b.md');
    const link = join(project, 'AGENTS.md');
    writeFileSync(first, 'Use the guide.\n');
    writeFileSync(second, 'Use the guide.\n');
    symlinkSync(first, link, 'file');
    const original = discover().files[0];
    expect(original).toMatchObject({ kind: 'source', linkTarget: 'guide-a.md' });
    rmSync(link);
    symlinkSync(second, link, 'file');
    const replaced = discover().files[0];
    expect(replaced).toMatchObject({ kind: 'source', linkTarget: 'guide-b.md' });
    if (original?.kind !== 'source' || replaced?.kind !== 'source')
      throw new Error('Missing source');
    expect(replaced.sha256).toBe(original.sha256);
    expect(replaced.realDigest).not.toBe(original.realDigest);
  });

  it('isolates target, file type, unknown hard link, size and decoding refusals', () => {
    const neighbor = join(home, 'repo-other.txt');
    writeFileSync(neighbor, 'Outside the project.\n');
    symlinkSync(neighbor, join(project, 'AGENTS.md'), 'file');
    mkdirSync(join(project, 'AGENTS.local.md'));
    linkSync(neighbor, join(project, 'other.md'));
    writeFileSync(join(child, 'AGENTS.md'), Buffer.alloc(MAX_INSTRUCTION_BYTES + 1, 0x62));
    writeFileSync(join(child, 'invalid.md'), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(child, 'nul.md'), Buffer.from([0x61, 0, 0x62]));
    writeFileSync(join(child, 'empty.md'), '  \r\n');
    writeFileSync(join(child, 'AGENTS.local.md'), 'Keep this valid source.\n');
    symlinkSync(join(child, 'AGENTS.local.md'), join(global, 'AGENTS.md'), 'file');

    expect(discover(['other.md', 'invalid.md', 'nul.md', 'empty.md']).files).toMatchObject([
      { path: 'AGENTS.md', reason: 'outside_root' },
      { path: 'AGENTS.local.md', reason: 'not_regular' },
      { path: 'other.md', reason: 'outside_root' },
      { path: 'app/AGENTS.md', reason: 'too_large' },
      { path: 'app/AGENTS.local.md', kind: 'source' },
      { path: 'app/invalid.md', reason: 'not_text' },
      { path: 'app/nul.md', reason: 'not_text' },
      { path: 'app/empty.md', reason: 'empty' },
      { path: GLOBAL_INSTRUCTION_PATH, reason: 'outside_root' },
    ]);
  });

  it('excludes the operator store when its physical directory has a project-like name', () => {
    rmSync(global, { recursive: true });
    const state = join(project, 'fixtures');
    mkdirSync(state, { mode: 0o700 });
    symlinkSync(state, global, 'junction');
    writeFileSync(join(state, 'AGENTS.md'), 'Only operator state.\n');
    symlinkSync(join(state, 'AGENTS.md'), join(project, 'AGENTS.md'), 'file');
    writeFileSync(join(child, 'AGENTS.md'), 'Ordinary project instructions.\n');

    expect(discover(['fixtures/AGENTS.md']).files).toMatchObject([
      { path: 'AGENTS.md', kind: 'skipped', reason: 'outside_root' },
      { path: 'fixtures/AGENTS.md', kind: 'skipped', reason: 'outside_root' },
      { path: 'app/AGENTS.md', kind: 'source' },
      { path: GLOBAL_INSTRUCTION_PATH, kind: 'skipped', reason: 'outside_root' },
    ]);
  });

  it('uses actual link metadata when an exact candidate has different case on disk', () => {
    writeFileSync(join(project, 'agents.md'), 'Project instructions.\n');
    writeFileSync(join(global, 'agents.md'), 'Operator instructions.\n');
    const resolvesExactName = existsSync(join(project, 'AGENTS.md'));
    expect(discover().files).toMatchObject(
      resolvesExactName
        ? [
            { kind: 'source', path: 'AGENTS.md', linkTarget: undefined },
            { kind: 'source', path: GLOBAL_INSTRUCTION_PATH, linkTarget: undefined },
          ]
        : [],
    );
  });

  it('hashes the raw snapshot and derives model text from that snapshot', () => {
    const path = join(project, 'AGENTS.md');
    const original = Buffer.from('\uFEFFRead this first.\r\nA\u200BB\r');
    writeFileSync(path, original);
    const source = discover().files[0];
    if (source?.kind !== 'source') throw new Error('Missing source');
    writeFileSync(path, 'An edit for the next load.');

    expect(source.sha256).toBe(createHash('sha256').update(original).digest('hex'));
    expect(source.bytes).toEqual(original);
    expect(source.model).toMatchObject({ text: 'Read this first.\nA<U+200B>B<U+000D>' });
    expect(source.model.findings).toMatchObject([{ codePoint: 0x200b }, { codePoint: 0x0d }]);
    expect(discover().files[0]).not.toMatchObject({ sha256: source.sha256 });
  });

  it('accepts the exact byte cap and refuses an outdated route snapshot', () => {
    const path = join(project, 'AGENTS.md');
    writeFileSync(path, Buffer.alloc(MAX_INSTRUCTION_BYTES, 0x61));
    expect(discover().files[0]).toMatchObject({
      kind: 'source',
      tokens: MAX_INSTRUCTION_BYTES / 4,
    });
    const jail = inspectProjectJail(project, home);
    if (jail === undefined) throw new Error('Missing project root');
    const route = inspectInstructionPath(path, jail);
    if (route.kind !== 'checked') throw new Error('Missing route');
    writeFileSync(path, 'This is a shorter file.');
    expect(readCheckedInstruction(route, jail)).toEqual({
      kind: 'skipped',
      reason: 'changed_while_reading',
    });
  });
});
