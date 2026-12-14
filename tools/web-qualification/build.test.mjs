import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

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
