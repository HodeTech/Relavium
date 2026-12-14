import { chmod, cp, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Options } from 'tsup';
import ordinary from './tsup.config.js';

// Private qualification only. Keep the normal dist, package inputs and
// migration directory intact. No runtime flag can select this table.
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw new Error('The MVP-7 local trial requires macOS arm64.');
if (process.env['RELAVIUM_CLI_CANDIDATE_STAGING'] !== undefined)
  throw new Error('The MVP-7 local trial cannot be used for package staging.');
if (Array.isArray(ordinary) || typeof ordinary === 'function')
  throw new Error('Expected the ordinary CLI bundle configuration.');

const outDir = 'mvp7.local';
const version = ordinary.define?.['__RELAVIUM_CLI_VERSION__'];
if (!version) throw new Error('Missing CLI version.');
const packageVersion: unknown = JSON.parse(version);
if (typeof packageVersion !== 'string') throw new Error('Invalid CLI version.');

async function verifyTable(dir: string, expected: string, unwanted: string) {
  const meta: unknown = JSON.parse(await readFile(resolve(dir, 'metafile-esm.json'), 'utf8'));
  if (
    !meta ||
    typeof meta !== 'object' ||
    !('inputs' in meta) ||
    !meta.inputs ||
    typeof meta.inputs !== 'object' ||
    !Object.hasOwn(meta.inputs, 'src/web/installed-profiles.ts') ||
    !Object.hasOwn(meta.inputs, expected) ||
    Object.hasOwn(meta.inputs, unwanted)
  )
    throw new Error('Unexpected network profile in ' + dir);
}

const standard = 'src/web/network-targets.ts';
const trial = 'src/web/qualification-targets.ts';
const local: Options = {
  ...ordinary,
  outDir,
  define: {
    ...ordinary.define,
    __RELAVIUM_CLI_VERSION__: JSON.stringify(packageVersion + '+mvp7.local'),
  },
  esbuildPlugins: [
    ...(ordinary.esbuildPlugins ?? []),
    {
      name: 'mvp7-local-target',
      setup(build) {
        build.onResolve({ filter: /^\.\/network-targets\.js$/ }, (args) => {
          if (args.importer !== resolve('src/web/installed-profiles.ts'))
            return { errors: [{ text: 'Unexpected network profile importer.' }] };
          return { path: resolve(trial) };
        });
      },
    },
  ],
  onSuccess: async () => {
    await verifyTable(outDir, trial, standard);
    await cp('dist/native-fs', resolve(outDir, 'native-fs'), { recursive: true });
    await chmod(resolve(outDir, 'index.js'), 0o755);
    console.log(
      'Start the private trial from the repository root with node apps/cli/mvp7.local/index.js',
    );
  },
};

export default defineConfig(async (overrides) => {
  // Check before tsup cleans its output. Never redirect a trial into dist.
  if (overrides.outDir !== undefined && overrides.outDir !== outDir)
    throw new Error('The MVP-7 trial requires its own output directory.');
  const existing = await realpath(outDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (existing && existing !== resolve(outDir))
    throw new Error('The MVP-7 output directory must not be a link.');
  await verifyTable('dist', standard, trial);
  return local;
});
