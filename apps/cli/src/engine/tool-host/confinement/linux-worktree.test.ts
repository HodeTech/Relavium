import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FsCapability } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linuxOverlayArgs } from './linux-overlay.js';
import { publishLinuxChanges } from './linux-publication.js';
import { createLinuxWorkspace } from './linux-run.js';
import {
  expectedLinuxView,
  inspectLinuxUpperTree as inspectUpperWithIdentity,
  MAX_LINUX_OUTPUT_FILES,
  matchesLinuxLowerTree,
  prepareLinuxLowerTree,
  type LinuxLowerTree,
} from './linux-worktree.js';

async function inspectLinuxUpperTree(
  tree: LinuxLowerTree,
  upper: string,
  protects: (path: string) => boolean,
  inspect: (fd: number) => boolean,
) {
  const identity = await lstat(upper, { bigint: true });
  return inspectUpperWithIdentity(tree, upper, identity, protects, {
    entry: inspect,
    bookkeeping: inspect,
  });
}

describe.skipIf(process.platform !== 'linux')('checked copy-on-write workspace', () => {
  let fixture: string;
  let source: string;
  let lower: string;
  let upper: string;

  beforeEach(async () => {
    fixture = await mkdtemp(join(tmpdir(), 'relavium-cow-test-'));
    source = join(fixture, 'source');
    lower = join(fixture, 'lower');
    upper = join(fixture, 'upper');
    await Promise.all([mkdir(source), mkdir(upper)]);
    await writeFile(join(source, 'source.txt'), 'fixture');
  });

  afterEach(() => rm(fixture, { recursive: true, force: true }));

  it('checks a private lower tree and plans regular output against its source identity', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await expect(readFile(join(lower, 'source.txt'), 'utf8')).resolves.toBe('fixture');
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(true);
    await Promise.all([
      writeFile(join(upper, 'source.txt'), 'modified', { mode: 0o600 }),
      writeFile(join(upper, 'result.txt'), 'result'),
    ]);
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    expect(plan).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'result.txt',
          action: 'create',
          bytes: Buffer.from('result'),
        }),
        expect.objectContaining({
          path: 'source.txt',
          action: 'replace',
          bytes: Buffer.from('modified'),
          expected: tree.entries.get('source.txt')?.version,
        }),
      ]),
    );
    await expect(readFile(join(source, 'source.txt'), 'utf8')).resolves.toBe('fixture');
    await writeFile(join(source, 'source.txt'), 'operator');
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(false);
  });

  it('recreates a dependency alias and copies independently admitted bytes to an unshared inode', async () => {
    const dependency = join(source, 'node_modules', '.pnpm', 'fixture');
    await mkdir(dependency, { recursive: true });
    const stored = join(fixture, 'stored');
    await writeFile(stored, 'fixture');
    await link(stored, join(dependency, 'index.cjs'));
    await symlink('.pnpm/fixture', join(source, 'node_modules', 'fixture'));
    const tree = await prepareLinuxLowerTree(source, lower, undefined, undefined, undefined, {
      protects: () => false,
    });
    expect(tree.dependencyRoots).toEqual(['node_modules']);
    await expect(readlink(join(lower, 'node_modules', 'fixture'))).resolves.toBe('.pnpm/fixture');
    await expect(
      readFile(join(lower, 'node_modules', 'fixture', 'index.cjs'), 'utf8'),
    ).resolves.toBe('fixture');
    const captured = await lstat(join(lower, 'node_modules', 'fixture', 'index.cjs'));
    expect(captured.nlink).toBe(1);
    expect(captured.ino).not.toBe((await lstat(stored)).ino);
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(true);
    await writeFile(stored, 'changed');
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(false);
  });

  it('refuses a shared dependency without admitted bytes and an alias to an excluded input', async () => {
    const modules = join(source, 'node_modules');
    await mkdir(modules);
    const stored = join(fixture, 'stored');
    await writeFile(stored, 'authority missing');
    await link(stored, join(modules, 'shared.cjs'));
    const prepare = () =>
      prepareLinuxLowerTree(
        source,
        lower,
        undefined,
        (path) => path === join(source, 'source.txt'),
        undefined,
        { protects: () => false },
      );
    await expect(prepare()).rejects.toThrow('could not be verified');
    await rm(join(modules, 'shared.cjs'));
    await symlink('../source.txt', join(modules, 'alias'));
    await expect(prepare()).rejects.toThrow('could not be verified');
  });

  it('checks the kernel resolution bound for a complete dependency alias chain', async () => {
    const modules = join(source, 'node_modules');
    await mkdir(modules);
    for (let index = 40; index >= 0; index--)
      await symlink(
        index === 40 ? '../source.txt' : `alias-${index + 1}`,
        join(modules, `alias-${index}`),
      );
    await expect(
      prepareLinuxLowerTree(source, lower, undefined, undefined, undefined, {
        protects: () => false,
      }),
    ).rejects.toThrow('could not be verified');
  });

  it('refuses output to a protected file before constructing a publishable plan', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await writeFile(join(upper, 'AGENTS.md'), 'fixture instruction');
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        (path) => path === 'AGENTS.md',
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
  });

  it('discards a runtime input tree when a member fails its source authority check', async () => {
    const authorize = vi.fn((info: { readonly isDirectory: () => boolean }) => info.isDirectory());
    await expect(
      prepareLinuxLowerTree(source, lower, undefined, undefined, authorize),
    ).rejects.toThrow('could not be verified');
    expect(authorize).toHaveBeenCalledTimes(2);
    await expect(lstat(lower)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(source, 'source.txt'), 'utf8')).resolves.toBe('fixture');
  });

  it('requires metadata agreement for both the upper root and its regular output', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await writeFile(join(upper, 'result.txt'), 'fixture');
    const inspect = vi
      .fn<(fd: number) => boolean>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    await expect(inspectLinuxUpperTree(tree, upper, () => false, inspect)).rejects.toThrow(
      'could not be verified',
    );
    expect(inspect).toHaveBeenCalledTimes(2);
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => false,
      ),
    ).rejects.toThrow('could not be verified');
    const differentRoot = await lstat(source, { bigint: true });
    await expect(
      inspectUpperWithIdentity(tree, upper, differentRoot, () => false, {
        entry: () => true,
        bookkeeping: () => true,
      }),
    ).rejects.toThrow('could not be verified');
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => {
          throw new Error('The descriptor is unavailable.');
        },
      ),
    ).rejects.toThrow('could not be verified');
  });

  it('refuses changed upper-root timestamps with no regular output to publish', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    const before = await lstat(upper, { bigint: true });
    await utimes(upper, 1, 1);
    await expect(
      inspectUpperWithIdentity(tree, upper, before, () => false, {
        entry: () => true,
        bookkeeping: () => true,
      }),
    ).rejects.toThrow('could not be verified');
  });

  it('bounds empty outputs before inspecting more than the admitted file limit', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await Promise.all(
      Array.from({ length: MAX_LINUX_OUTPUT_FILES + 1 }, (_, index) =>
        writeFile(join(upper, `fixture-${index}`), ''),
      ),
    );
    const inspect = vi.fn(() => true);
    await expect(inspectLinuxUpperTree(tree, upper, () => false, inspect)).rejects.toThrow(
      'could not be verified',
    );
    expect(inspect).toHaveBeenCalledTimes(MAX_LINUX_OUTPUT_FILES + 1);
  });

  it('keeps credential and operator paths out of the private input and publication plan', async () => {
    await mkdir(join(source, '.relavium'));
    await Promise.all([
      writeFile(join(source, '.env'), 'synthetic fixture'),
      writeFile(join(source, '.relavium', 'state'), 'synthetic state'),
    ]);
    const tree = await prepareLinuxLowerTree(source, lower);
    await expect(readFile(join(lower, '.env'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(lower, '.relavium', 'state'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(true);
    await writeFile(join(upper, '.npmrc'), 'synthetic fixture');
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
  });

  it('applies a provider-owned exclusion throughout workspace capture and output checks', async () => {
    const excluded = join(source, 'private-store');
    await mkdir(excluded);
    await writeFile(join(excluded, 'data'), 'synthetic fixture');
    const tree = await prepareLinuxLowerTree(source, lower, undefined, (path) => path === excluded);
    await expect(readFile(join(lower, 'private-store', 'data'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(matchesLinuxLowerTree(tree)).resolves.toBe(true);
    await writeFile(join(upper, 'private-store'), 'fixture output');
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
  });

  it('refuses an output whose permissions the checked writer would discard', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await writeFile(join(upper, 'program'), 'fixture', { mode: 0o700 });
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
  });

  it('publishes create and replacement through checked writes without a structural adapter', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await Promise.all([
      writeFile(join(upper, 'source.txt'), 'replacement', { mode: 0o600 }),
      writeFile(join(upper, 'result.txt'), 'created'),
    ]);
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    const release = vi.fn();
    const prepareWrite = vi.fn<NonNullable<FsCapability['prepareWrite']>>(async (request) => {
      if (request.kind !== 'write') throw new Error('Expected a write request.');
      const { path, content } = request;
      const before = path === 'source.txt' ? await readFile(join(source, path), 'utf8') : null;
      return {
        path,
        before,
        after: content,
        async execute() {
          await writeFile(join(source, path), content, { flag: before === null ? 'wx' : 'w' });
          return { path, bytesWritten: Buffer.byteLength(content) };
        },
        release,
      };
    });
    await publishLinuxChanges({ prepareWrite }, tree, plan);
    await expect(readFile(join(source, 'source.txt'), 'utf8')).resolves.toBe('replacement');
    await expect(readFile(join(source, 'result.txt'), 'utf8')).resolves.toBe('created');
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('keeps a concurrent edit even when it occurs during checked write preparation', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await writeFile(join(upper, 'source.txt'), 'replacement', { mode: 0o600 });
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    const execute = vi.fn(() => Promise.resolve({ path: 'source.txt', bytesWritten: 11 }));
    const release = vi.fn();
    const prepareWrite = vi.fn<NonNullable<FsCapability['prepareWrite']>>(async () => {
      await writeFile(join(source, 'source.txt'), 'operator edit');
      return { path: 'source.txt', before: 'fixture', after: 'replacement', execute, release };
    });
    await expect(publishLinuxChanges({ prepareWrite }, tree, plan)).rejects.toThrow(
      'workspace changed',
    );
    expect(execute).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    await expect(readFile(join(source, 'source.txt'), 'utf8')).resolves.toBe('operator edit');
  });

  it('releases the admitted plan and makes no writes when a later preparation refuses', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    const execute = vi.fn(() => Promise.resolve({ path: 'a.txt', bytesWritten: 7 }));
    const release = vi.fn();
    const prepareWrite = vi
      .fn<NonNullable<FsCapability['prepareWrite']>>()
      .mockResolvedValueOnce({ path: 'a.txt', before: null, after: 'fixture', execute, release })
      .mockRejectedValueOnce(new Error('The second file cannot be prepared.'));
    const plan = [
      { path: 'a.txt', action: 'create', bytes: Buffer.from('fixture') },
      { path: 'b.txt', action: 'create', bytes: Buffer.from('fixture') },
    ] as const;
    await expect(publishLinuxChanges({ prepareWrite }, tree, plan)).rejects.toThrow(
      'The second file cannot be prepared.',
    );
    expect(execute).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });

  it('rechecks the entire baseline after preparation before the first write', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    const expected = tree.entries.get('source.txt')?.version;
    if (expected === undefined) throw new Error('Expected the source fixture.');
    const execute = vi.fn(() => Promise.resolve({ path: 'a.txt', bytesWritten: 7 }));
    const release = vi.fn();
    const prepareWrite = vi
      .fn<NonNullable<FsCapability['prepareWrite']>>()
      .mockResolvedValueOnce({ path: 'a.txt', before: null, after: 'fixture', execute, release })
      .mockImplementationOnce(async () => {
        await writeFile(join(source, 'source.txt'), 'operator');
        return { path: 'source.txt', before: 'fixture', after: 'output', execute, release };
      });
    await expect(
      publishLinuxChanges({ prepareWrite }, tree, [
        { path: 'a.txt', action: 'create', bytes: Buffer.from('fixture') },
        { path: 'source.txt', action: 'replace', bytes: Buffer.from('output'), expected },
      ]),
    ).rejects.toThrow('workspace changed');
    expect(execute).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('refuses a new directory before any part of its output can be published', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await mkdir(join(upper, 'result'), { mode: 0o700 });
    await writeFile(join(upper, 'result', 'child'), 'fixture');
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
    await expect(readFile(join(source, 'result', 'child'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('plans ordinary nested writes under an existing directory', async () => {
    await mkdir(join(source, 'feature'), { mode: 0o700 });
    await writeFile(join(source, 'feature', 'unchanged.txt'), 'fixture');
    const tree = await prepareLinuxLowerTree(source, lower);
    await mkdir(join(upper, 'feature'), { mode: 0o700 });
    await writeFile(join(upper, 'feature', 'created.txt'), 'result');
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    expect(plan).toMatchObject([
      { path: 'feature/created.txt', action: 'create', bytes: Buffer.from('result') },
    ]);
    expect(expectedLinuxView(tree, plan)).not.toBe(expectedLinuxView(tree, []));
    await expect(readFile(join(source, 'feature', 'unchanged.txt'), 'utf8')).resolves.toBe(
      'fixture',
    );
  });

  it('refuses a same-byte copy-up before an otherwise valid write can be admitted', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await Promise.all([
      writeFile(join(upper, 'source.txt'), 'fixture', { mode: 0o600 }),
      writeFile(join(upper, 'output.txt'), 'new output'),
    ]);
    await expect(
      inspectLinuxUpperTree(
        tree,
        upper,
        () => false,
        () => true,
      ),
    ).rejects.toThrow('could not be verified');
    await expect(readFile(join(source, 'output.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not prepare a write when the independent view disagrees with the plan', async () => {
    const scratch = join(fixture, 'scratch');
    await mkdir(scratch);
    const workspace = createLinuxWorkspace(source, fixture, () => false);
    const prepareWrite = vi.fn<NonNullable<FsCapability['prepareWrite']>>();
    const prepared = await workspace.prepare({
      command: { executable: process.execPath, args: [], cwd: source },
      scratch,
      runtimeFiles: [],
      protects: () => false,
      inspect: { entry: () => true, bookkeeping: () => true },
      fs: { prepareWrite },
      signal: undefined,
      onUnsupportedOutput: vi.fn(),
      observe: async ({ upper }, layers, expected, effects) => {
        expect(layers.receipts).toHaveLength(3);
        expect(effects).toMatchObject([{ path: 'output.txt' }]);
        expect(expected).toMatch(/^[0-9a-f]{64}$/u);
        expect(await readFile(join(upper, 'output.txt'), 'utf8')).toBe('fixture output');
        return false;
      },
    });
    try {
      const output = prepared.args[prepared.args.indexOf('--overlay') + 1];
      if (output === undefined) throw new Error('Unknown fixture output directory.');
      await writeFile(join(output, 'output.txt'), 'fixture output');
      await expect(prepared.publish(undefined, 'publish')).rejects.toThrow(
        'The merged workspace could not be verified.',
      );
      expect(prepareWrite).not.toHaveBeenCalled();
      await expect(readFile(join(source, 'output.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await prepared.cleanup();
    }
  });

  it('rebuilds dependency admission when an intermediate path gains protection', async () => {
    const scratch = join(fixture, 'scratch');
    await mkdir(scratch);
    await mkdir(join(source, 'parent'));
    await mkdir(join(source, 'node_modules'));
    await symlink('../parent/../source.txt', join(source, 'node_modules', 'fixture'));
    const workspace = createLinuxWorkspace(source, fixture, () => false);
    const input = {
      command: { executable: process.execPath, args: [], cwd: source },
      scratch,
      runtimeFiles: [],
      inspect: { entry: () => true, bookkeeping: () => true },
      fs: { prepareWrite: vi.fn<NonNullable<FsCapability['prepareWrite']>>() },
      signal: undefined,
      onUnsupportedOutput: vi.fn(),
      observe: () => Promise.resolve(true),
    };
    const first = await workspace.prepare({
      ...input,
      protects: () => false,
      protectionStamp: 'initial',
    });
    await first.cleanup();
    await expect(
      workspace.prepare({
        ...input,
        protects: (path) => path === 'parent',
        protectionStamp: 'protected-parent',
      }),
    ).rejects.toThrow('could not be verified');
  });

  it.each([false, true])(
    'rechecks dependencies between checked output effects (change=%s)',
    async (changed) => {
      const modules = join(source, 'node_modules');
      await mkdir(modules);
      await writeFile(join(modules, 'input.txt'), 'baseline');
      const tree = await prepareLinuxLowerTree(source, lower, undefined, undefined, undefined, {
        protects: () => false,
      });
      const first = { path: 'first.txt', action: 'create', bytes: Buffer.from('first') } as const;
      const second = {
        path: 'second.txt',
        action: 'create',
        bytes: Buffer.from('second'),
      } as const;
      const prepareWrite: NonNullable<FsCapability['prepareWrite']> = (request) => {
        if (request.kind !== 'write') throw new Error('Expected an ordinary write');
        return Promise.resolve({
          path: request.path,
          before: null,
          after: request.content,
          release: () => {},
          execute: async () => {
            await writeFile(join(source, request.path), request.content);
            if (changed && request.path === first.path)
              await writeFile(join(modules, 'input.txt'), 'operator change');
            return { path: request.path, bytesWritten: Buffer.byteLength(request.content) };
          },
        });
      };
      const publishing = publishLinuxChanges({ prepareWrite }, tree, [first, second]);
      if (changed) {
        await expect(publishing).rejects.toThrow('workspace changed');
        await expect(readFile(join(source, second.path))).rejects.toMatchObject({ code: 'ENOENT' });
      } else {
        await publishing;
        await expect(readFile(join(source, second.path), 'utf8')).resolves.toBe('second');
      }
      await expect(readFile(join(source, first.path), 'utf8')).resolves.toBe('first');
    },
  );

  it('rejects unsupported bytes throughout the plan before preparing a write', async () => {
    const tree = await prepareLinuxLowerTree(source, lower);
    await Promise.all([
      writeFile(join(upper, 'result.txt'), 'created'),
      writeFile(join(upper, 'unsupported.bin'), Buffer.from([0, 255])),
    ]);
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    const prepareWrite = vi.fn<NonNullable<FsCapability['prepareWrite']>>();
    await expect(publishLinuxChanges({ prepareWrite }, tree, plan)).rejects.toThrow(
      'unsupported by checked publication',
    );
    expect(prepareWrite).not.toHaveBeenCalled();
  });

  it('validates all replacement preimages before preparing any output', async () => {
    await writeFile(join(source, 'binary.dat'), Buffer.from([0, 255]));
    const tree = await prepareLinuxLowerTree(source, lower);
    await Promise.all([
      writeFile(join(upper, 'result.txt'), 'created'),
      writeFile(join(upper, 'binary.dat'), 'replacement', { mode: 0o600 }),
    ]);
    const plan = await inspectLinuxUpperTree(
      tree,
      upper,
      () => false,
      () => true,
    );
    const prepareWrite = vi.fn<NonNullable<FsCapability['prepareWrite']>>();
    await expect(
      publishLinuxChanges(
        { prepareWrite },
        tree,
        plan.toSorted((a, b) => a.action.localeCompare(b.action)),
      ),
    ).rejects.toThrow('unsupported by checked publication');
    expect(prepareWrite).not.toHaveBeenCalled();
  });
});

describe('Linux overlay mount layout', () => {
  const storage = {
    workspace: '/work/project',
    lower: '/private/lower',
    upper: '/private/upper',
    work: '/private/work',
    scratch: '/private/scratch',
    runtimeFiles: [{ path: '/usr/bin/node', fd: 4 }],
    protectedPaths: ['AGENTS.md'],
  };
  const command = { executable: '/usr/bin/node', args: ['fixture.mjs'], cwd: '/work/project' };

  it('provides a single read-only workspace mount for the fixed observer', () => {
    const args = linuxOverlayArgs(storage, command, [5, 6, 7]);
    const remount = args.indexOf('--remount-ro');
    expect(args.slice(remount, remount + 2)).toEqual(['--remount-ro', storage.workspace]);
    for (const [layer, fd] of [
      ['lower', '5'],
      ['upper', '6'],
      ['work', '7'],
    ] as const) {
      const target = args.indexOf(`/run/relavium-view/${layer}`);
      expect(args.slice(target - 2, target + 1)).toEqual([
        '--ro-bind-fd',
        fd,
        `/run/relavium-view/${layer}`,
      ]);
    }
    expect(args).not.toContain('--bind');
    expect(args).not.toContain(join(storage.workspace, 'AGENTS.md'));
  });

  it('mounts the private workspace over an empty root with explicit runtime files', () => {
    const args = linuxOverlayArgs(storage, command);
    expect(args.slice(0, args.indexOf('--remount-ro'))).not.toContain('/');
    expect(args.slice(-3)).toEqual(['--', '/usr/bin/node', 'fixture.mjs']);
    const position = args.indexOf('--overlay-src');
    expect(args.slice(position, position + 7)).toEqual([
      '--overlay-src',
      '/private/lower',
      '--overlay',
      '/private/upper',
      '/private/work',
      '/work/project',
      '--bind',
    ]);
    expect(args).toContain('/private/lower/AGENTS.md');
  });

  it('refuses overlapping storage and a host-root mount', () => {
    expect(() => linuxOverlayArgs({ ...storage, upper: '/private/lower/subdir' }, command)).toThrow(
      'could not be verified',
    );
    expect(() =>
      linuxOverlayArgs({ ...storage, runtimeFiles: [{ path: '/', fd: 4 }] }, command),
    ).toThrow('could not be verified');
  });

  it('binds a runtime tree before creating its launcher alias and refuses overlapping paths', () => {
    const runtimeFiles = [{ path: '/usr/local/lib/node_modules/npm', fd: 4 }];
    const alias = {
      path: '/usr/local/bin/npm',
      target: '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
    };
    const args = linuxOverlayArgs({ ...storage, runtimeFiles }, command, undefined, alias);
    const mount = args.indexOf('--ro-bind-fd');
    expect(args.slice(mount, mount + 6)).toEqual([
      '--ro-bind-fd',
      '4',
      runtimeFiles[0]?.path,
      '--symlink',
      alias.target,
      alias.path,
    ]);
    expect(() =>
      linuxOverlayArgs({ ...storage, runtimeFiles }, command, undefined, {
        ...alias,
        path: '/work/project/npm',
      }),
    ).toThrow('runtime alias could not be verified');
    expect(() =>
      linuxOverlayArgs({ ...storage, runtimeFiles: [{ path: '/work', fd: 4 }] }, command),
    ).toThrow('runtime path could not be verified');
  });
});
