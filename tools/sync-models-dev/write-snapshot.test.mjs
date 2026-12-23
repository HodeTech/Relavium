import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeSnapshot } from './write-snapshot.mjs';

test('a failed catalog update never truncates the last snapshot or retains partial output', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-write-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const target = join(dir, 'snapshot.ts');
  writeFileSync(target, 'previous');
  const noSpace = (file, data) => {
    writeFileSync(file, data.slice(0, 1));
    throw new Error('write failed');
  };
  assert.throws(() => writeSnapshot(target, 'updated', noSpace), /write failed/);
  assert.equal(readFileSync(target, 'utf8'), 'previous');
  assert.deepEqual(readdirSync(dir), ['snapshot.ts']);
  writeSnapshot(target, 'updated');
  assert.equal(readFileSync(target, 'utf8'), 'updated');
  assert.deepEqual(readdirSync(dir), ['snapshot.ts']);
});
