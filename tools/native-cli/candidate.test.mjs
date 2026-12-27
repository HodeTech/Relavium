import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { inspectPackageArchive } from '../cli-package/archive.mjs';
import { ustar } from '../cli-package/ustar-fixture.mjs';

const candidate = fileURLToPath(new URL('./candidate.mjs', import.meta.url));
const source = 'a'.repeat(40);

// A valid package receipt without native assets reaches extraction, then fails closed.
function artifactAt(directory) {
  const manifest = {
    name: 'relavium',
    version: '0.2.0',
    type: 'module',
    bin: { relavium: './dist/index.js' },
    engines: { node: '>=22' },
    dependencies: { commander: '^14.0.0' },
  };
  const expectedFiles = new Map([
    ['package/dist/index.js', Buffer.from('#!/usr/bin/env node\n')],
    ['package/package.json', Buffer.from(JSON.stringify(manifest))],
  ]);
  const bytes = gzipSync(ustar(expectedFiles));
  const archive = inspectPackageArchive(bytes, { expectedFiles, expectedPackage: manifest });
  const receipt = {
    version: 1,
    mode: 'package_test',
    source,
    dirty: false,
    packageVersion: manifest.version,
    tarball: `relavium-${manifest.version}.tgz`,
    tarballSha256: archive.sha256,
    archiveBytes: archive.bytes,
    files: archive.files,
    package: manifest,
    origin: { kind: 'local' },
    toolchain: { node: process.version, pnpm: '9.12.3' },
  };
  mkdirSync(directory);
  writeFileSync(join(directory, receipt.tarball), bytes);
  writeFileSync(join(directory, 'package-test-receipt.json'), JSON.stringify(receipt));
}

test('a candidate can only extract into a fresh relavium directory in the staging workspace', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'relavium candidate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = join(root, 'node_modules');
  mkdirSync(modules);
  const artifact = join(root, 'inputs');
  artifactAt(artifact);
  function refused(cwd, ...args) {
    const result = spawnSync(
      process.execPath,
      [candidate, source, 'aarch64-apple-darwin', ...args],
      {
        cwd,
        env: { ...process.env, GITHUB_ACTIONS: 'false' },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(result.status, 1, result.stderr);
    return result.stderr;
  }
  assert.match(refused(modules, '../outside', artifact), /NATIVE_CLI_ARGUMENTS/u);
  assert.equal(existsSync(join(root, 'outside')), false);
  assert.match(refused(root, artifact), /NATIVE_CLI_WORKSPACE/u);
  assert.equal(existsSync(join(root, 'relavium')), false);
  assert.match(refused(modules, artifact), /NATIVE_FS_ASSET_UNREADABLE/u);
  const entry = join(modules, 'relavium/dist/index.js');
  assert.equal(readFileSync(entry, 'utf8'), '#!/usr/bin/env node\n');
  writeFileSync(entry, 'retained');
  assert.match(refused(modules, artifact), /EEXIST/u);
  assert.equal(readFileSync(entry, 'utf8'), 'retained');
});
