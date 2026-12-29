import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { changeScope } from './change-scope.mjs';
import { resolveGit } from './tool-entry.mjs';

const push = {
  event: 'push',
  ref: 'refs/heads/main',
  forced: 'false',
  before: 'b'.repeat(40),
  head: 'a'.repeat(40),
};
const reader = (files) => (op) => (op === 'rev-parse' ? push.head : files);

test('only unambiguous documentation and website pushes qualify', () => {
  const pages = [
    'README.md',
    'docs/decisions/01-file.md',
    'apps/cli/README.md',
    'site/index.html',
    'site/script.js',
    'site/assets/icon.svg',
    'site/docs/index.html',
    'assets/readme/cover.jpg',
  ];
  for (const file of [...pages, pages.join('\0')])
    assert.equal(changeScope(push, reader(file + '\0')), 'content');
  for (const file of [
    '',
    'site/script.js', // Missing the NUL terminator of a complete Git diff.
    'site/install.ps1\0',
    'site/install.sh\0',
    'site/install.cmd\0',
    'site/native/pins.json\0',
    'site/install-v1.sh\0',
    'tools/native-cli/host/Cargo.lock\0',
    'docs/test.md\n\0',
    'README.md\0package.json\0',
    'apps/cli/src/index.ts\0',
    'apps/cli/src/prompt.md\0',
    '.github/workflows/ci.yml\0',
    'docs/check.py\0',
    'tools/ci/change-scope.mjs\0',
    'pnpm-lock.yaml\0',
    'docs/a.md\0apps/cli/src/a.ts\0',
  ]) {
    assert.equal(changeScope(push, reader(file)), 'full', file);
  }
  for (const patch of [
    { forced: 'true' },
    { forced: '' },
    { event: 'workflow_dispatch' },
    { ref: 'refs/heads/other' },
    { before: '0'.repeat(40) },
    { before: '' },
    { head: '1'.repeat(40) },
  ]) {
    assert.equal(changeScope({ ...push, ...patch }, reader('site/index.html\0')), 'full');
  }
  assert.equal(
    changeScope(push, () => {
      throw new Error('no history');
    }),
    'full',
  );
});

test('a docs-only final push cannot hide a code change in a PR or a rename across scopes', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'relavium-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(resolveGit(), args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    });
  git('init', '-q', '-b', 'development');
  const commit = (file) => {
    writeFileSync(join(cwd, file), 'fixture');
    git('add', '-A');
    git('-c', 'user.email=test@example.com', '-c', 'user.name=Fixture', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD').trim();
  };
  const base = commit('code.js');
  git('update-ref', 'refs/remotes/origin/main', base);
  const input = { ...push, ref: 'refs/heads/development', before: base, head: commit('README.md') };
  assert.equal(changeScope(input, git), 'content');
  const mismatched = (...args) => (args[0] === 'rev-parse' ? base : git(...args));
  assert.equal(changeScope(input, mismatched), 'full');
  // A reverse docs-only diff is content too, but its old tip is not an ancestor.
  const newer = commit('another.md');
  git('checkout', '-q', '--detach', input.head);
  assert.equal(changeScope({ ...input, before: newer }, git), 'full');
  mkdirSync(join(cwd, 'site'));
  git('mv', 'code.js', 'site/example.js');
  const moved = commit('site/test.html');
  assert.equal(changeScope({ ...push, before: input.head, head: moved }, git), 'full');
  input.before = moved;
  input.head = commit('site/index.html');
  assert.equal(changeScope(input, git), 'full');
  assert.equal(changeScope({ ...input, ref: push.ref }, git), 'content');
});
