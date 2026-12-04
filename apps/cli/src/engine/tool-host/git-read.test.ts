import { execFileSync, spawn } from 'node:child_process';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCliInvocation } from '../../process/invocation.js';
import { nativeProcessesForInvocation } from '../../process/native-process-owner.js';
import { createFsPathPolicy } from './fs-policy.js';
import { createNodeGitReadCapability, type GitReadConfig } from './git-read.js';

vi.mock('node:child_process', { spy: true });

let repo: string;
let nested: string;

function readGit(workspaceDir: string, nativeProcesses?: GitReadConfig['nativeProcesses']) {
  return createNodeGitReadCapability({
    workspaceDir,
    fsPolicy: createFsPathPolicy({ workspaceDir }),
    ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
  });
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trimEnd();
}

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'relavium-git-read-'));
  nested = join(repo, 'nested');
  await mkdir(nested);
  git('init', '-q', '--initial-branch=development');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Git read fixture');
  git('config', 'commit.gpgsign', 'false');
  const initial = [
    writeFile(join(repo, 'outside.txt'), 'outside initial\n'),
    writeFile(join(nested, '.env'), 'withheld fixture baseline\n'),
    writeFile(join(nested, 'visible.txt'), 'visible initial\n'),
  ];
  await Promise.all(initial);
  git('add', '.');
  git('commit', '-qm', 'initial tree');
});

afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

async function changeAll() {
  await Promise.all([
    writeFile(join(repo, 'outside.txt'), 'outside change\n'),
    writeFile(join(nested, '.env'), 'withheld fixture change\n'),
    writeFile(join(nested, 'visible.txt'), 'visible change\n'),
  ]);
}

describe('typed Git reads (ADR-0154)', () => {
  it.each(['probe-failed', 'macos-version-unknown'] as const)(
    'keeps Git from spawning when the dedicated read confinement reports %s',
    async (reason) => {
      const wrap = vi.fn(() => Promise.reject(new Error('Unexpected confined launch.')));
      const spawnSpy = vi.mocked(spawn);
      spawnSpy.mockClear();
      const state = { kind: 'unavailable', reason } as const;
      const readConfinement = {
        detect: () => Promise.resolve(state),
        peek: () => state,
        wrap,
        startFailed: () => {},
      };
      const git = createNodeGitReadCapability({
        workspaceDir: repo,
        fsPolicy: createFsPathPolicy({ workspaceDir: repo }),
        confinement: { ...readConfinement, gitRead: readConfinement, close: async () => {} },
      });
      await expect(git.availability?.()).rejects.toThrow(
        'Git inspection is unavailable inside OS confinement',
      );
      await expect(git.inspect({ op: 'status' })).rejects.toThrow(
        'Git inspection is unavailable inside OS confinement',
      );
      expect(wrap).not.toHaveBeenCalled();
      expect(spawnSpy).not.toHaveBeenCalled();
    },
  );

  it('scopes status in a subdirectory and filters protected names', async () => {
    await changeAll();
    const host = readGit(nested);
    const result = await host.inspect({ op: 'status' });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1, stderr: '' });
    expect(result.stdout).toContain('"visible.txt"');
    expect(result.stdout).not.toContain('nested/');
    expect(result.stdout).not.toMatch(/\.env|outside/);
    expect(await host.inspect({ op: 'status', paths: ['visible.txt'] })).toMatchObject({
      exitCode: 0,
      omittedPaths: 0,
    });
  });

  it('keeps both records for a staged deletion and its untracked replacement', async () => {
    git('rm', '--cached', 'nested/visible.txt');
    const host = readGit(nested);
    const result = await host.inspect({ op: 'status' });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 0 });
    expect(result.stdout).toMatch(/^1 D\..*"visible\.txt"$/mu);
    expect(result.stdout).toMatch(/^\? "visible\.txt"$/mu);
  });

  it('screens untracked directories by their actual file names', async () => {
    const folder = join(nested, 'new-folder');
    await mkdir(folder);
    await writeFile(join(folder, '.env'), 'withheld fixture');
    await writeFile(join(folder, 'guide.txt'), 'public fixture');
    const result = await readGit(nested).inspect({
      op: 'status',
    });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1 });
    expect(result.stdout).toContain('"new-folder/guide.txt"');
    expect(result.stdout).not.toContain('.env');
  });

  it.skipIf(process.platform === 'win32')(
    'screens links and protected names when status shares directory metadata',
    async () => {
      await Promise.all([
        ...Array.from({ length: 40 }, (_, index) =>
          writeFile(join(nested, `visible-${index}.txt`), 'public fixture'),
        ),
        writeFile(join(nested, '.env'), 'withheld fixture change'),
        symlink(join(repo, 'outside.txt'), join(nested, 'outside-link.txt')),
      ]);
      await link(join(repo, 'outside.txt'), join(nested, 'linked-file.txt'));
      const result = await readGit(nested).inspect({
        op: 'status',
      });
      expect(result).toMatchObject({ exitCode: 0, omittedPaths: 3 });
      expect(result.stdout.match(/^\? "visible-\d+\.txt"$/gmu)).toHaveLength(40);
      expect(result.stdout).not.toMatch(/\.env|outside-link|linked-file/);
    },
  );

  it('publishes only the admitted diff and stat while keeping their count', async () => {
    await changeAll();
    const host = readGit(nested);
    const diff = await host.inspect({ op: 'diff' });
    expect(diff).toMatchObject({ exitCode: 0, omittedPaths: 1, stderr: '' });
    expect(diff.stdout).toContain('+visible change');
    expect(diff.stdout).not.toMatch(/withheld fixture|\.env|outside/);
    const stat = await host.inspect({ op: 'diff', stat: true });
    expect(stat).toMatchObject({ exitCode: 0, omittedPaths: 1, stderr: '' });
    expect(stat.stdout).toContain('visible.txt');
    expect(stat.stdout).not.toMatch(/withheld fixture|\.env|outside/);
    const names = await host.inspect({ op: 'diff', namesOnly: true });
    expect(names.stdout.split('\n')[0]).toBe('"visible.txt"');
    expect(names.stdout).not.toMatch(/withheld fixture|\.env|outside/);
  });

  it('preserves a legitimate unresolved path in diff, stat, and names-only output', async () => {
    const base = git('rev-parse', 'HEAD');
    const file = join(nested, 'visible.txt');
    await writeFile(file, 'left\n');
    git('add', 'nested/visible.txt');
    const left = git('commit-tree', git('write-tree'), '-p', base, '-m', 'left fixture');
    await writeFile(file, 'right\n');
    git('add', 'nested/visible.txt');
    const right = git('commit-tree', git('write-tree'), '-p', base, '-m', 'right fixture');
    git('read-tree', left);
    git('read-tree', '-i', '-m', base, left, right);
    await writeFile(file, 'unresolved fixture\n');
    const host = readGit(nested);
    const patch = await host.inspect({ op: 'diff' });
    expect(patch).toMatchObject({ exitCode: 0, omittedPaths: 0 });
    expect(patch.stdout).toMatch(/unresolved paths|unresolved fixture/u);
    const stat = await host.inspect({ op: 'diff', stat: true });
    expect(stat).toMatchObject({ exitCode: 0, omittedPaths: 0 });
    expect(stat.stdout).toContain('visible.txt');
    expect(await host.inspect({ op: 'diff', namesOnly: true })).toMatchObject({
      exitCode: 0,
      omittedPaths: 0,
      stdout: '"visible.txt"\n',
    });
  });

  it.each(['filter.fixture.clean', 'filter.fixture.process', 'include.path'])(
    'refuses a working-tree projection with the local configuration key %s',
    async (key) => {
      git('config', '--local', key, key === 'include.path' ? 'missing-fixture' : '');
      const host = readGit(nested);
      await expect(host.inspect({ op: 'status' })).rejects.toThrow('requires local configuration');
      await expect(host.inspect({ op: 'diff', rev: 'HEAD' })).rejects.toThrow(
        'requires local configuration',
      );
      expect(await host.inspect({ op: 'log' })).toMatchObject({ exitCode: 0 });
    },
  );

  it('also checks a separate worktree configuration', async () => {
    git('config', '--local', 'extensions.worktreeConfig', 'true');
    git('config', '--worktree', 'filter.fixture.clean', '');
    const host = readGit(nested);
    await expect(host.inspect({ op: 'status' })).rejects.toThrow('requires local configuration');
    expect(await host.inspect({ op: 'diff', staged: true })).toMatchObject({ exitCode: 0 });
  });

  it('uses the fixed working-tree profile and the compatible empty monitor override', async () => {
    vi.mocked(spawn).mockClear();
    expect(await readGit(nested).inspect({ op: 'status' })).toMatchObject({ exitCode: 0 });
    const invocation = vi.mocked(spawn).mock.calls.find(([, args]) => args.includes('status'));
    expect(invocation?.[1]).toContain('core.fsmonitor=');
    expect(invocation?.[1]).not.toContain('core.fsmonitor=false');
    expect(invocation?.[1]).toContain('--literal-pathspecs');
    expect(invocation?.[2]).toMatchObject({
      env: {
        GIT_ALLOW_PROTOCOL: '',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_NO_LAZY_FETCH: '1',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
      },
      shell: false,
    });
  });

  it('terminates options before the revision argument in native commit verification', async () => {
    vi.mocked(spawn).mockClear();
    expect(await readGit(nested).inspect({ op: 'show', rev: 'HEAD' })).toMatchObject({
      exitCode: 0,
    });
    const verify = vi.mocked(spawn).mock.calls.find(([, args]) => args.includes('--verify'));
    expect(verify?.[1].slice(-4)).toEqual([
      'rev-parse',
      '--verify',
      '--end-of-options',
      'HEAD^{commit}',
    ]);
  });

  it('disables configured signature display on both Git history projections', async () => {
    git('config', '--local', 'log.showSignature', 'true');
    vi.mocked(spawn).mockClear();
    const host = readGit(nested);
    expect(await host.inspect({ op: 'log' })).toMatchObject({ exitCode: 0 });
    expect(await host.inspect({ op: 'show' })).toMatchObject({ exitCode: 0 });
    const observations = vi.mocked(spawn).mock.calls.map(([, args]) => args);
    for (const operation of ['log', 'show']) {
      const invocation = observations.find(
        (args) => Array.isArray(args) && args.includes(operation),
      );
      expect(invocation).toContain('log.showSignature=false');
      expect(invocation).toContain('--no-show-signature');
    }
  });

  it('never starts a Git child after the shared deadline expires during native reservation', async () => {
    const owner = nativeProcessesForInvocation(createCliInvocation());
    if (owner === undefined) throw new Error('Expected native reservation owner');
    const expired = performance.now() + 31_000;
    const clock = vi.spyOn(performance, 'now');
    const bindChild = vi.fn();
    const abandon = vi.fn();
    try {
      const host = readGit(nested, {
        ...owner,
        reserve: async (kind) => {
          const reservation = await owner.reserve(kind);
          clock.mockReturnValue(expired);
          return {
            ...reservation,
            bindChild: (child) => {
              bindChild();
              reservation.bindChild(child);
            },
            abandon: () => {
              abandon();
              reservation.abandon();
            },
          };
        },
      });
      await expect(host.inspect({ op: 'status' })).rejects.toThrow('Git inspection timed out');
      expect(bindChild).not.toHaveBeenCalled();
      expect(abandon).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it('checks an explicit path before Git and emits no patch when every changed path is withheld', async () => {
    await writeFile(join(nested, '.env'), 'withheld fixture change\n');
    const host = readGit(nested);
    const request = host.inspect({ op: 'diff', paths: ['.env'] });
    await expect(request).rejects.toThrow('Git path is unavailable within the workspace');
    const result = await host.inspect({ op: 'diff' });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1, stderr: '' });
    expect(result.stdout).toMatch(/^1 protected or out-of-scope paths omitted\.\n$/u);
  });

  it('peels commit revisions, scopes history, and refuses a non-commit object', async () => {
    await changeAll();
    git('add', '.');
    git('commit', '-qm', 'change tracked files');
    const host = readGit(nested);
    const log = await host.inspect({ op: 'log', rev: 'HEAD~1..HEAD', maxCount: 2 });
    expect(log).toMatchObject({ exitCode: 0, stderr: '' });
    expect(log.stdout).toContain('change tracked files');
    expect(log.stdout).not.toMatch(/initial tree|example\.invalid/);
    const show = await host.inspect({ op: 'show', rev: 'HEAD' });
    expect(show).toMatchObject({ exitCode: 0, omittedPaths: 1, stderr: '' });
    expect(show.stdout).toContain('+visible change');
    expect(show.stdout).not.toMatch(/withheld fixture|\.env|outside/);
    const fileObject = git('hash-object', 'nested/visible.txt');
    await expect(host.inspect({ op: 'show', rev: fileObject })).rejects.toThrow(
      'does not name a commit',
    );
  });

  it('filters first-parent merge stats and does not emit a combined patch', async () => {
    const base = git('rev-parse', 'HEAD');
    await changeAll();
    git('add', '.');
    const changedTree = git('write-tree');
    const initialTree = git('rev-parse', 'HEAD^{tree}');
    const sibling = git('commit-tree', initialTree, '-p', base, '-m', 'second parent');
    const merge = git('commit-tree', changedTree, '-p', base, '-p', sibling, '-m', 'merge fixture');
    const result = await readGit(nested).inspect({
      op: 'show',
      rev: merge,
    });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1 });
    expect(result.stdout).toContain('Merge commit compared with its first parent.');
    expect(result.stdout).toContain('visible.txt');
    expect(result.stdout).not.toMatch(/diff --|withheld fixture|\.env|outside/);
  });

  it('uses the file read floor for multiply linked working-tree files', async () => {
    await writeFile(join(nested, 'visible.txt'), 'synthetic linked contents\n');
    await link(join(nested, 'visible.txt'), join(nested, 'alias.txt'));
    const read = readGit(nested);
    await expect(read.inspect({ op: 'diff', paths: ['visible.txt'] })).rejects.toThrow(
      'Git path is unavailable within the workspace',
    );
    const result = await read.inspect({ op: 'diff' });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1 });
    expect(result.stdout).not.toMatch(/visible.txt|linked contents/);
  });
});
