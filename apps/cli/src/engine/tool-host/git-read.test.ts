import { execFileSync } from 'node:child_process';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodeGitReadCapability } from './git-read.js';

let repo: string;
let nested: string;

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
  it('scopes status in a subdirectory and filters protected names', async () => {
    await changeAll();
    const host = createNodeGitReadCapability({ workspaceDir: nested });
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
    const host = createNodeGitReadCapability({ workspaceDir: nested });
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
    const result = await createNodeGitReadCapability({ workspaceDir: nested }).inspect({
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
      const result = await createNodeGitReadCapability({ workspaceDir: nested }).inspect({
        op: 'status',
      });
      expect(result).toMatchObject({ exitCode: 0, omittedPaths: 3 });
      expect(result.stdout.match(/^\? "visible-\d+\.txt"$/gmu)).toHaveLength(40);
      expect(result.stdout).not.toMatch(/\.env|outside-link|linked-file/);
    },
  );

  it('publishes only the admitted diff and stat while keeping their count', async () => {
    await changeAll();
    const host = createNodeGitReadCapability({ workspaceDir: nested });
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

  it('checks an explicit path before Git and emits no patch when every changed path is withheld', async () => {
    await writeFile(join(nested, '.env'), 'withheld fixture change\n');
    const host = createNodeGitReadCapability({ workspaceDir: nested });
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
    const host = createNodeGitReadCapability({ workspaceDir: nested });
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
    const result = await createNodeGitReadCapability({ workspaceDir: nested }).inspect({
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
    const read = createNodeGitReadCapability({ workspaceDir: nested });
    await expect(read.inspect({ op: 'diff', paths: ['visible.txt'] })).rejects.toThrow(
      'Git path is unavailable within the workspace',
    );
    const result = await read.inspect({ op: 'diff' });
    expect(result).toMatchObject({ exitCode: 0, omittedPaths: 1 });
    expect(result.stdout).not.toMatch(/visible.txt|linked contents/);
  });
});
