/** Contributor-only source-bound APFS benchmark. Run before/after the correction. */
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { buildHost, requireHostCheckout } from './host-bundle.mjs';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectNativeAssets, nativeSourceBinding } from './assets.mjs';
import { hostTarget, NATIVE_DIRECTORY } from './catalog.mjs';
requireHostCheckout();
if (
  process.platform !== 'darwin' ||
  !['baseline', 'corrected'].includes(process.argv[2]) ||
  process.argv.length !== 3
)
  throw new Error('MACOS_BENCHMARK_ARGUMENTS');
const binding = nativeSourceBinding(resolve('.'));
const assets = inspectNativeAssets(resolve('apps/cli', NATIVE_DIRECTORY), { binding });
const target = hostTarget();
if (!assets.manifest.assets.some((asset) => asset.target === target))
  throw new Error('MACOS_BENCHMARK_ASSET');
const outfile = resolve(
  `apps/cli/src/engine/tool-host/.adr127-benchmark-${randomBytes(12).toString('hex')}.mjs`,
);
/** @param {string} left @param {string} right */
function compareSourceNames(left, right) {
  // Fingerprints require locale-independent byte ordering, not display collation.
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}
try {
  const result = await buildHost('apps/cli/src/engine/tool-host/macos-write-benchmark.ts', outfile);
  const inputs = Object.keys(result.metafile.inputs).sort(compareSourceNames);
  function digest() {
    const hash = createHash('sha256');
    for (const path of [...inputs, 'pnpm-lock.yaml'])
      hash.update(path).update('\0').update(readFileSync(path)).update('\0');
    const currentBinding = nativeSourceBinding(resolve('.'));
    const currentAssets = inspectNativeAssets(resolve('apps/cli', NATIVE_DIRECTORY), {
      binding: currentBinding,
    });
    hash.update(JSON.stringify(currentBinding)).update(JSON.stringify(currentAssets.manifest));
    for (const [name, bytes] of [...currentAssets.files].sort(([a], [b]) =>
      compareSourceNames(a, b),
    ))
      hash.update(name).update('\0').update(bytes).update('\0');
    return hash.update(readFileSync(outfile)).digest('hex');
  }
  const source = digest();
  process.stdout.write(`source-and-bundle-sha256 ${source} (${inputs.length} inputs)\n`);
  const child = spawnSync(process.execPath, [outfile, process.argv[2]], {
    stdio: 'inherit',
    timeout: 240000,
    shell: false,
  });
  if (child.status !== 0 || child.error) throw new Error('host benchmark failed');
  if (digest() !== source) throw new Error('MACOS_BENCHMARK_SOURCE_CHANGED');
} finally {
  rmSync(outfile, { force: true });
}
