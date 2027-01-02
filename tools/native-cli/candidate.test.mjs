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
import { syntheticNativeAssets } from '../native-fs/fixture.mjs';
import { nativeSourceBinding } from '../native-fs/assets.mjs';
import { requireNpmOnly } from '../cli-package/native-release-admission.mjs';
import { ustar } from '../cli-package/ustar-fixture.mjs';

const candidate = fileURLToPath(new URL('./candidate.mjs', import.meta.url));
const source = 'a'.repeat(40);

// A valid package receipt without native assets reaches extraction, then fails closed.
function artifactAt(directory, nativeFiles = []) {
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
  for (const [name, data] of nativeFiles) expectedFiles.set('package/dist/native-fs/' + name, data);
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
  return receipt;
}

test('a candidate can only extract into a fresh relavium directory in the staging workspace', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'relavium candidate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = join(root, 'payload', 'node_modules');
  mkdirSync(modules, { recursive: true });
  const artifact = join(root, 'package-input');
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
  assert.match(refused(modules, artifact), /NATIVE_CLI_ARGUMENTS/u);
  assert.match(refused(root, '--artifact'), /NATIVE_CLI_WORKSPACE/u);
  assert.equal(existsSync(join(root, 'relavium')), false);
  assert.match(refused(modules, '--artifact'), /NATIVE_FS_ASSET_UNREADABLE/u);
  const entry = join(modules, 'relavium/dist/index.js');
  assert.equal(readFileSync(entry, 'utf8'), '#!/usr/bin/env node\n');
  writeFileSync(entry, 'retained');
  assert.match(refused(modules, '--artifact'), /EEXIST/u);
  assert.equal(readFileSync(entry, 'utf8'), 'retained');
});

test('a production path blocks packing until signed adapter admission exists', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prepack-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'production');
  requireNpmOnly(directory);
  mkdirSync(directory);
  assert.throws(() => requireNpmOnly(directory), /NATIVE_ADAPTER_SIGNING_REQUIRED_BEFORE_PACK/u);
});

// The headers below are validator fixtures. No native library is executed.
test('a candidate binds all eight adapters to the checkout and returns the admitted npm digest', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'relavium synthetic-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { manifest, files } = syntheticNativeAssets(root);
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const bound = { ...manifest, ...nativeSourceBinding(repository) };
  files.set(
    'THIRD_PARTY_NOTICES.txt',
    readFileSync(join(repository, 'apps/cli/native/fs-metadata/THIRD_PARTY_NOTICES.txt')),
  );
  files.set('native-assets.json', Buffer.from(JSON.stringify(bound)));
  const target = 'aarch64-apple-darwin';
  const name = target + '.node';
  for (const variant of ['valid', 'damaged', 'wrong-target', 'unsupported']) {
    const modules = join(root, variant, 'payload', 'node_modules');
    mkdirSync(modules, { recursive: true });
    const artifact = join(root, variant, 'package-input');
    const assets = new Map(files);
    if (variant === 'damaged') assets.set(name, Buffer.from('damaged'));
    if (variant === 'wrong-target') assets.set(name, files.get('x86_64-apple-darwin.node'));
    const receipt = artifactAt(artifact, assets);
    const result = spawnSync(
      process.execPath,
      [candidate, source, variant === 'unsupported' ? 'other' : target, '--artifact'],
      {
        cwd: modules,
        env: { ...process.env, GITHUB_ACTIONS: 'false' },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    if (variant === 'valid') {
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { npmSha256: receipt.tarballSha256 });
      assert.deepEqual(
        readFileSync(join(modules, 'relavium/dist/native-fs', name)),
        files.get(name),
      );
    } else {
      assert.equal(result.status, 1, variant);
      assert.equal(result.stdout, '');
      if (variant !== 'unsupported') assert.match(result.stderr, /NATIVE_FS_ASSET_BINARY_BINDING/u);
    }
  }
});
