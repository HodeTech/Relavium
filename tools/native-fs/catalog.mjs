/** ADR-0125 finite delivery inventory. These are adapter targets, not whole-CLI support claims. */
export const NATIVE_TARGETS = Object.freeze([
  'aarch64-apple-darwin',
  'aarch64-pc-windows-msvc',
  'aarch64-unknown-linux-gnu',
  'aarch64-unknown-linux-musl',
  'x86_64-apple-darwin',
  'x86_64-pc-windows-msvc',
  'x86_64-unknown-linux-gnu',
  'x86_64-unknown-linux-musl',
]);
export const NATIVE_DIRECTORY = 'native/fs-metadata/runtime';
export const NATIVE_DIST_DIRECTORY = 'dist/native-fs';
export const NATIVE_HELPER = 'src/engine/tool-host/fs-native-metadata.ts';
export const NATIVE_SOURCE_IMPORT = '../../../native/fs-metadata/runtime/loader.cjs';
export const NATIVE_OUTPUT_IMPORT = './native-fs/loader.cjs';
export const NATIVE_TOOLCHAIN = '1.98.0';
export const NATIVE_BUILD_INPUTS = Object.freeze([
  '.github/workflows/native-fs.yml',
  'apps/cli/src/engine/tool-host/fs-native-loader-integrity.ts',
  'apps/cli/src/engine/tool-host/fs-native-metadata.ts',
  'apps/cli/src/engine/tool-host/lower-host-fixture.ts',
  'apps/cli/src/engine/tool-host/macos-write-benchmark.ts',
  'tools/ci/code-unit.mjs',
  'tools/ci/tool-entry.mjs',
  'tools/cli-package/files.mjs',
  'tools/native-fs/artifact.mjs',
  'tools/native-fs/assemble.mjs',
  'tools/native-fs/assets.mjs',
  'tools/native-fs/build.mjs',
  'tools/native-fs/catalog.mjs',
  'tools/native-fs/causal-assets.mjs',
  'tools/native-fs/check-target.mjs',
  'tools/native-fs/ci-build.mjs',
  'tools/native-fs/docker.mjs',
  'tools/native-fs/gnu.Dockerfile',
  'tools/native-fs/host-bundle.mjs',
  'tools/native-fs/loader.cjs',
  'tools/native-fs/lifecycle.mjs',
  'tools/native-fs/lower-host-run.mjs',
  'tools/native-fs/macos-write-benchmark.mjs',
  'tools/native-fs/profile-catalog.mjs',
  'tools/native-fs/profile.mjs',
  'tools/native-fs/musl.Dockerfile',
  'tools/native-fs/pid-namespace-custody.mjs',
  'tools/native-fs/probe.mjs',
  'tools/native-fs/stage.mjs',
]);
export const NATIVE_LIMITS = Object.freeze({
  manifestBytes: 128 * 1024,
  binaryBytes: 8 * 1024 * 1024,
  sourceFiles: 128,
  sourceBytes: 1024 * 1024,
});
// Reviewed shim bytes; a loader change requires a deliberate inventory-pin change too.
export const NATIVE_LOADER_SHA256 =
  'e7edb7aeb59fdd61fd933dade7d05eae852db6a69b8dff97590a94119e74040a';

export function hostTarget(platform = process.platform, arch = process.arch, libc) {
  let cpu;
  if (arch === 'x64') cpu = 'x86_64';
  else if (arch === 'arm64') cpu = 'aarch64';
  if (cpu === undefined) throw new Error('NATIVE_FS_UNSUPPORTED_TARGET');
  if (platform === 'darwin') return `${cpu}-apple-darwin`;
  if (platform === 'win32') return `${cpu}-pc-windows-msvc`;
  if (platform === 'linux' && ['gnu', 'musl'].includes(libc)) return `${cpu}-unknown-linux-${libc}`;
  throw new Error('NATIVE_FS_UNSUPPORTED_TARGET');
}
