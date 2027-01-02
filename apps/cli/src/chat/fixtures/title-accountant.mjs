// Native test child uses the same accounting owner as the compiled CLI.
import * as modules from 'node:module';
import process from 'node:process';
import { resolve } from '../../engine/fixtures/ts-resolve-hook.mjs';

// Keep the source mapping identical without a second loader thread on
// runtimes with native stripping and synchronous module hooks.
if (process.features.typescript && typeof modules.registerHooks === 'function') {
  modules.registerHooks({ resolve });
} else {
  await import('../../engine/fixtures/usage-coverage-crash-register.mjs');
}
// The real writer clears execArgv. At the workspace floor the child has
// no implicit TypeScript support. Keep the fallback inside this fixture.
if (process.features.typescript === false)
  modules.register('./title-source-loader.mjs', import.meta.url);
const { runTitleAccountant } = await import('../title-accountant.ts');
process.exitCode = await runTitleAccountant();
if (process.connected) process.disconnect();
