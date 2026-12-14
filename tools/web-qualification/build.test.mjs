import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { trialBuildRefusal } from './build-guard.mjs';

const root = new URL('../../', import.meta.url);
const { scripts } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

test('the root trial command refuses staging before invoking even the ordinary build', () => {
  // Execute the actual entry point without pnpm on PATH. A build attempted
  // before the guard would fail to spawn instead of giving the refusal.
  const [runtime, entry, ...rest] = scripts['build:mvp7'].split(' ');
  assert.equal(runtime, 'node');
  assert.deepEqual(rest, []);
  for (const staging of ['', 'candidate']) {
    const result = spawnSync(process.execPath, [entry], {
      cwd: root,
      env: { PATH: '', RELAVIUM_CLI_CANDIDATE_STAGING: staging },
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), 'The MVP-7 local trial cannot be used for package staging.');
  }
});

test(
  'the Mac trial rejects an output link in either direction before cleaning',
  {
    skip: process.platform !== 'darwin' || process.arch !== 'arm64',
  },
  (t) => {
    for (const [dir, link] of [
      ['dist', 'mvp7.local'],
      ['mvp7.local', 'dist'],
    ]) {
      const cli = mkdtempSync(join(tmpdir(), 'relavium-trial-'));
      t.after(() => rmSync(cli, { recursive: true, force: true }));
      mkdirSync(join(cli, dir));
      assert.equal(trialBuildRefusal(cli), undefined);
      symlinkSync(dir, join(cli, link));
      assert.match(trialBuildRefusal(cli), /separate directories/);
    }
  },
);
