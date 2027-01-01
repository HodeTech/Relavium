// Reuse the npm consumer's receipt, strict USTAR parser and asset validators.
// Extraction always reads the bytes whose digest was bound to that receipt.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { byCodeUnit } from '../ci/code-unit.mjs';
import { ARCHIVE_LIMITS, assertPublicPackagePath } from '../cli-package/archive.mjs';
import { originFromEnvironment } from '../cli-package/binding.mjs';
import { sha256 } from '../cli-package/files.mjs';
import { boundedFile, verifyPackageArtifact } from '../cli-package/package-artifact.mjs';
import { readUstar } from '../cli-package/ustar.mjs';
import { inspectNativeAssets, nativeSourceBinding } from '../native-fs/assets.mjs';
import { NATIVE_TARGETS } from '../native-fs/catalog.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [, , source, target, mode] = process.argv;
assert.ok(
  process.argv.length === 4 || (process.argv.length === 5 && mode === '--artifact'),
  'NATIVE_CLI_ARGUMENTS',
);
// build.py launches this helper inside the disposable payload's dependency directory.
// build.py bounds and stages two ordinary files outside the payload. Neither the
// artifact directory nor the destination is selected by a command line path.
assert.equal(basename(process.cwd()), 'node_modules', 'NATIVE_CLI_WORKSPACE');
const artifact = join(process.cwd(), '..', '..', 'package-input');
const destination = join(process.cwd(), 'relavium');
const pins = JSON.parse(readFileSync(new URL('runtime-pins.json', import.meta.url), 'utf8'));
assert.deepEqual(Object.keys(pins.targets).sort(byCodeUnit), NATIVE_TARGETS);
assert.ok(pins.targets[target] && NATIVE_TARGETS.includes(target));

function materialize() {
  const origin = originFromEnvironment(process.env);
  const receipt = verifyPackageArtifact(artifact, {
    source,
    origin,
    nodeMajor: Number(readFileSync(join(root, '.nvmrc'), 'utf8')),
    allowLocal: origin.kind === 'local',
  });
  assert.equal(receipt.dirty, false);
  const bytes = boundedFile(join(artifact, receipt.tarball), ARCHIVE_LIMITS.compressedBytes);
  assert.equal(sha256(bytes), receipt.tarballSha256);
  mkdirSync(destination, { mode: 0o700 });
  readUstar(gunzipSync(bytes, { maxOutputLength: ARCHIVE_LIMITS.expandedBytes }), {
    admitPath: assertPublicPackagePath,
    modeFor: (path) => (path === 'package/dist/index.js' ? 0o755 : 0o644),
    maxFiles: ARCHIVE_LIMITS.files,
    maxFileBytes: ARCHIVE_LIMITS.fileBytes,
    refuse: () => assert.fail('NATIVE_CLI_INVALID_TAR'),
    onFile: ({ path, contents }) => {
      const out = join(destination, path.slice('package/'.length));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, contents, { mode: 0o644, flag: 'wx' });
    },
  });
  return receipt.tarballSha256;
}

const npmSha256 = mode === '--artifact' ? materialize() : null;
const { manifest } = inspectNativeAssets(join(destination, 'dist/native-fs'), {
  binding: nativeSourceBinding(root),
  complete: mode === '--artifact',
});
assert.ok(manifest.assets.some((entry) => entry.target === target));
process.stdout.write(JSON.stringify({ npmSha256 }));
