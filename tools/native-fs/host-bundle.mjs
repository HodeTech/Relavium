/** The two native source probes must exercise the same implementations, without stale workspace dist. */
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = require(
  require.resolve('esbuild', { paths: [require.resolve('vitest/package.json')] }),
);

// The runners hash relative inputs, create temporary bundles and bind the
// checkout to the child. Those paths must describe this exact source tree.
export function requireHostCheckout() {
  if (realpathSync('.') !== realpathSync(root)) throw new Error('NATIVE_HOST_CHECKOUT_MISMATCH');
}

export function buildHost(entry, outfile) {
  return esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile,
    write: outfile !== undefined,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    metafile: true,
    external: ['../../../native/fs-metadata/runtime/loader.cjs'],
    plugins: [
      {
        name: 'workspace-source',
        setup(build) {
          const sources = {
            '@relavium/authoring': 'packages/authoring/src/index.ts',
            '@relavium/core': 'packages/core/src/index.ts',
            '@relavium/core/tool-dispatch-error': 'packages/core/src/tools/dispatch-error.ts',
            '@relavium/shared': 'packages/shared/src/index.ts',
            '@relavium/shared/fs-root-limits': 'packages/shared/src/fs-root-limits.ts',
            '@relavium/shared/fs-path-component': 'packages/shared/src/fs-path-component.ts',
            '@relavium/shared/relavium-error': 'packages/shared/src/relavium-error.ts',
            '@relavium/shared/provider-definition': 'packages/shared/src/provider-definition.ts',
            '@relavium/shared/terminal-safe': 'packages/shared/src/terminal-safe.ts',
            '@relavium/shared/url-credential-ranges':
              'packages/shared/src/url-credential-ranges.ts',
            '@relavium/llm': 'packages/llm/src/index.ts',
            '@relavium/llm/adapters': 'packages/llm/src/adapters/index.ts',
            '@relavium/llm/scrub-secrets': 'packages/llm/src/scrub-secrets.ts',
          };
          build.onResolve({ filter: /^@relavium\// }, (args) => {
            const source = sources[args.path];
            if (source === undefined) throw new Error(`Unmapped workspace input: ${args.path}`);
            return { path: resolve(root, source) };
          });
        },
      },
    ],
    banner: {
      js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
    },
  });
}
