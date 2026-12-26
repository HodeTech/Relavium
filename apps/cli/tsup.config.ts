import { chmodSync, cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { defineConfig } from 'tsup';
import { reviewerFingerprints } from '../../tools/reviewer-eval/fingerprints.mjs';

// Stamp the published version into the bundle at build time (see `define` below + program.ts). Read from
// THIS package's manifest (resolved beside the config, not via cwd) so it is correct from any build entry point.
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };
const { corpusHash, harnessHash } = reviewerFingerprints();

// The website generator consumes the same sources. No script is fetched at runtime.
function installerProgram(platform: 'unix' | 'windows') {
  const source = (name: string) =>
    readFileSync(new URL('../../tools/' + name + '.cjs', import.meta.url), 'utf8').replaceAll(
      '\r\n',
      '\n',
    );
  const common = source('website/install-common');
  const marker = 'const updateRequest = null;';
  const policy = "const installCompat = require('../cli-package/install-compat.cjs');";
  if (common.split(marker).length !== 2 || common.split(policy).length !== 2)
    throw new Error('Invalid installer boundaries.');
  return [
    "'use strict';",
    common
      .replace(policy, () =>
        source('cli-package/install-compat').replace('module.exports = ', 'const installCompat = '),
      )
      .replace(marker, 'const updateRequest = JSON.parse(process.env.RELAVIUM_UPDATE_REQUEST);'),
    source('website/install-' + platform),
  ].join('\n');
}

/**
 * The CLI distribution bundle (2.L, [ADR-0051](../../docs/decisions/0051-cli-distribution-thin-bundle-private-engine.md)).
 *
 * INLINE only the `@relavium/*` engine packages (`noExternal`); EXTERNALIZE every third-party
 * dependency — they are declared in `package.json` and installed normally by npm (the prebuilt native addons
 * `better-sqlite3` + `@napi-rs/keyring` cannot be bundled; the quickjs WASM + the vendor SDKs + `ink`/`react`
 * are bundler-hostile). `tools/bundle-closure/check.mjs` guards that this `external` list equals the declared
 * runtime `dependencies`, so the two can never drift.
 *
 * `minify: true` and no maps in `dist/`: the published package ships no source tree or maps. This is the npm
 * distribution boundary, not a claim that the public repository's sources are secret (ADR-0111).
 * The entry-source shebang makes `dist/index.js` directly executable as the `relavium` bin.
 *
 * Ordinary builds are map-free. A candidate build — this build with `RELAVIUM_CLI_CANDIDATE_STAGING` defined, which
 * the prepack lifecycle (`tools/cli-package/prepack.mjs`, Wave 3 Step 9a.1) runs only after it validates that
 * directory as private staging — emits external maps without embedded sources. The prepack finalizer
 * (`tools/cli-package/finalize.mjs`) then checks that they chain to original TypeScript, moves them and the
 * metafile out of the package and removes their link trailers before anything is hashed or packed; the ordinary
 * closure guard refuses any map that a build outside prepack leaves in `dist`.
 */
const CANDIDATE = process.env['RELAVIUM_CLI_CANDIDATE_STAGING'] !== undefined;
const THIRD_PARTY_EXTERNAL = [
  '@anthropic-ai/sdk',
  '@clack/prompts',
  '@google/genai',
  '@jitl/quickjs-singlefile-mjs-release-sync',
  // The MCP SDK is a vendor SDK like the others — externalize it (root + every subpath the stdio adapter
  // imports, e.g. `…/client/stdio.js`) so it and its own transitive deps install via npm, never inlined.
  // `@relavium/mcp` (inlined) is the only importer; the bundle then carries just `@modelcontextprotocol/sdk`.
  '@modelcontextprotocol/sdk',
  '@modelcontextprotocol/sdk/*',
  '@napi-rs/keyring',
  'better-sqlite3',
  'commander',
  'drizzle-orm',
  'ink',
  'openai',
  'parse5-sax-parser',
  'quickjs-emscripten-core',
  'react',
  'smol-toml',
  'string-width',
  'yaml',
  'zod',
];

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: CANDIDATE,
  esbuildOptions(options) {
    // Original sources never enter a candidate map; the finalizer refuses any that does.
    if (CANDIDATE) options.sourcesContent = false;
  },
  minify: true,
  splitting: true,
  // Emit esbuild's metafile (`dist/metafile-esm.json`) — the authoritative record of every externalized import,
  // read by `tools/bundle-closure/check.mjs` to guard that the `external` list ≡ the declared `dependencies`. It
  // is EXCLUDED from the published tarball (the `files` negation in package.json): its `inputs` would reveal the
  // inlined engine's source-file layout, which ADR-0051 keeps unpublished.
  metafile: true,
  // Only this trusted host import may leave the flat ESM graph for the reviewed native shim.
  // No external wildcard is added: every other loader acquisition remains forbidden by closure.
  esbuildPlugins: [
    {
      name: 'relavium-fixed-native-fs-loader',
      setup(build) {
        build.onResolve(
          { filter: /^\.\.\/\.\.\/\.\.\/native\/fs-metadata\/runtime\/loader\.cjs$/ },
          (args) => {
            if (
              args.importer !== resolve('src/engine/tool-host/fs-native-metadata.ts') ||
              args.kind !== 'dynamic-import'
            ) {
              return {
                errors: [
                  { text: 'Native metadata loader must be owned by its lazy host boundary' },
                ],
              };
            }
            return { path: './native-fs/loader.cjs', external: true };
          },
        );
      },
    },
  ],
  dts: false,
  noExternal: [/^@relavium\//],
  external: THIRD_PARTY_EXTERNAL,
  // Replace the `__RELAVIUM_CLI_VERSION__` token (program.ts) with the literal package version, so the
  // bundled `relavium --version` reports the real version with no runtime file read. Source runs (tsx/vitest)
  // have no define and fall back to a dev sentinel.
  define: {
    __RELAVIUM_CLI_VERSION__: JSON.stringify(version),
    __RELAVIUM_INSTALL_UNIX__: JSON.stringify(installerProgram('unix')),
    __RELAVIUM_INSTALL_WINDOWS__: JSON.stringify(installerProgram('windows')),
    __RELAVIUM_CLI_NATIVE_PACKAGED__: 'true',
    __RELAVIUM_REVIEWER_CORPUS_HASH__: JSON.stringify(corpusHash),
    __RELAVIUM_REVIEWER_HARNESS_HASH__: JSON.stringify(harnessHash),
  },
  // The inlined `@relavium/db` resolves its drizzle migrations via `new URL('../drizzle', import.meta.url)`,
  // which — once bundled — points beside THIS bundle, not the db package. So ship the migration set alongside
  // `dist/` (`files: ["dist","drizzle"]`); `<pkg>/drizzle` is then what the bundled db code finds at runtime.
  onSuccess: async () => {
    // Only the executable entry owns a hashbang; lazy chunks are regular flat ESM files.
    for (const file of readdirSync('./dist')) {
      if (file.endsWith('.js')) chmodSync(`./dist/${file}`, file === 'index.js' ? 0o755 : 0o644);
    }
    // Clean first: cpSync merges (recursive) and never deletes, so a migration removed/renamed in the source
    // would otherwise linger here and ship stale. Recreate from the source of truth each build.
    rmSync('./drizzle', { recursive: true, force: true });
    cpSync('../../packages/db/drizzle', './drizzle', { recursive: true });
    // tsup clean has completed. Copy only source-bound prebuilt assets; never compile/download here.
    const staged = spawnSync(process.execPath, ['../../tools/native-fs/stage.mjs'], {
      stdio: 'inherit',
      shell: false,
    });
    if (staged.error !== undefined || staged.status !== 0)
      throw new Error('NATIVE_FS_ASSET_STAGE_FAILED');
  },
});
