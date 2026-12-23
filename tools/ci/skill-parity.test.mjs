import assert from 'node:assert/strict';
import { resolveGit } from './tool-entry.mjs';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { TextDecoder } from 'node:util';

// Compare staged paths and blob IDs without opening files or following links.
function checkSkills(index) {
  const source = new Map();
  const copies = new Map();
  for (const entry of index.split('\0').filter(Boolean)) {
    const match = /^(100644|100755) ([0-9a-f]+) 0\t\.(agents|claude)\/skills\/(.+)$/s.exec(entry);
    assert.ok(match, `Expected a regular file at stage zero, got ${JSON.stringify(entry)}`);
    const [, mode, blob, tree, path] = match;
    const files = tree === 'agents' ? source : copies;
    files.set(path, { mode, blob });
  }
  assert.ok(copies.delete('README.md'), 'Missing .claude/skills/README.md');
  assert.ok(
    [...source.keys()].some((path) => /^[^/]+\/SKILL\.md$/.test(path)),
    'No source skills',
  );
  assert.deepEqual(copies, source);
}

test('staged compatibility copies match the repository skills', () => {
  const index = execFileSync(
    resolveGit(),
    ['ls-files', '--stage', '-z', '--', '.agents/skills', '.claude/skills'],
    {
      cwd: new URL('../../', import.meta.url),
    },
  );
  checkSkills(new TextDecoder('utf-8', { fatal: true }).decode(index));
});

test('the reviewer is mirrored from the shared agent tree', () => {
  const rows = execFileSync(
    resolveGit(),
    [
      'ls-files',
      '--stage',
      '--',
      '.agents/agents/relavium-reviewer.md',
      '.claude/agents/relavium-reviewer.md',
    ],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8' },
  )
    .trim()
    .split('\n');
  assert.equal(rows.length, 2);
  assert.match(rows[0], /^100644 [a-f0-9]+ 0\t\.agents\/agents\/relavium-reviewer\.md$/u);
  assert.equal(rows[1], rows[0].replace('.agents/', '.claude/'));
});

test('both skill trees match the staged files locally', () => {
  const changes = execFileSync(
    resolveGit(),
    [
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--',
      '.agents/skills',
      '.claude/skills',
      '.agents/agents/relavium-reviewer.md',
      '.claude/agents/relavium-reviewer.md',
    ],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8' },
  );
  // The first column describes staged changes, already compared above.
  for (const row of changes.split('\0').filter(Boolean))
    assert.equal(
      row[1],
      ' ',
      'Stage both skill trees before comparing them: ' + JSON.stringify(row.slice(3)),
    );
});

function file(tree, path, blob = 'a', mode = '100644') {
  return `${mode} ${blob.repeat(40)} 0\t.${tree}/skills/${path}\0`;
}

const base =
  file('agents', 'one/SKILL.md') + file('claude', 'one/SKILL.md') + file('claude', 'README.md');

test('only the compatibility index is exempt', () => {
  checkSkills(base);
  assert.throws(() => checkSkills(base + file('agents', 'README.md')), assert.AssertionError);
});

for (const path of ['two/SKILL.md', 'one/helpers/README.md']) {
  test(`reject missing, extra or changed copies of ${path}`, () => {
    const source = file('agents', path);
    const copy = file('claude', path);
    checkSkills(base + source + copy);
    assert.throws(() => checkSkills(base + source), assert.AssertionError);
    assert.throws(() => checkSkills(base + copy), assert.AssertionError);
    assert.throws(
      () => checkSkills(base + source + file('claude', path, 'b')),
      assert.AssertionError,
    );
  });
}

test('equal helper bytes still require the same path and executable bit', () => {
  const source = base + file('agents', 'one/lib/run');
  assert.throws(() => checkSkills(source + file('claude', 'one/run')), assert.AssertionError);
  assert.throws(
    () => checkSkills(source + file('claude', 'one/lib/run', 'a', '100755')),
    assert.AssertionError,
  );
});

test('matching links cannot replace skill folders', () => {
  const link = (tree) => file(tree, 'two', 'a', '120000');
  assert.throws(() => checkSkills(base + link('agents') + link('claude')), /regular file/);
});
