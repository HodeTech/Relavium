import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveWorkRoot, workRootChain } from './work-root.js';

describe('the repository instruction work root', () => {
  let sandbox: string;
  let home: string;

  beforeEach(() => {
    sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-work-root-')));
    home = join(sandbox, 'home');
    mkdirSync(home);
  });

  afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

  it('selects the closest Git worktree marker ahead of project config and the outer repository', () => {
    const repository = join(home, 'project');
    const worktree = join(repository, 'worktree');
    const cwd = join(worktree, 'lib');
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    mkdirSync(join(repository, '.git'));
    writeFileSync(join(worktree, '.git'), 'gitdir: ../.git/worktrees/worktree\n');

    const root = resolveWorkRoot(cwd, home);
    expect(root).toMatchObject({ root: worktree, cwd, via: 'git' });
    expect(root.key).toMatch(/^[a-f0-9]{64}$/);
    expect(root.key).toBe(resolveWorkRoot(worktree, home).key);
    expect(root.key).not.toBe(resolveWorkRoot(repository, home).key);
    expect(workRootChain(root)).toEqual({ directories: [worktree, cwd], cut: false });
  });

  it('ignores a linked Git marker and uses the existing project config fallback', () => {
    const repository = join(home, 'project');
    const cwd = join(repository, 'lib');
    mkdirSync(join(repository, '.relavium'), { recursive: true });
    mkdirSync(cwd);
    const marker = join(sandbox, 'outside-marker');
    mkdirSync(marker);
    symlinkSync(marker, join(cwd, '.git'), 'junction');

    expect(resolveWorkRoot(cwd, home)).toMatchObject({ root: repository, cwd, via: 'relavium' });
  });

  it('does not cross home or treat home, its ancestors or operator state as projects', () => {
    const globalConfig = join(home, '.relavium');
    const local = join(home, 'folder');
    mkdirSync(join(home, '.git'));
    mkdirSync(globalConfig);
    mkdirSync(local);
    expect(resolveWorkRoot(local, home)).toMatchObject({ root: local, via: 'cwd' });
    for (const cwd of [globalConfig, home, dirname(home), parse(home).root]) {
      const root = resolveWorkRoot(cwd, home);
      expect(root.via).toBe('none');
      expect(workRootChain(root)).toEqual({ directories: [], cut: false });
    }
  });

  it('admits a Git marker outside home and keeps the 32 entries nearest to cwd', () => {
    const repository = join(sandbox, 'project');
    const directories = [repository];
    for (let index = 0; index < 39; index += 1)
      directories.push(join(directories[index] ?? repository, 'd'));
    const cwd = directories.at(-1) ?? repository;
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(repository, '.git'));

    const root = resolveWorkRoot(cwd, home);
    expect(root).toMatchObject({ root: repository, via: 'git' });
    expect(workRootChain(root)).toEqual({ directories: directories.slice(-32), cut: true });
  });
});
