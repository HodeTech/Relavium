// Native test child uses the same accounting owner as the compiled CLI.
import { register } from 'node:module';
import process from 'node:process';
import '../../engine/fixtures/usage-coverage-crash-register.mjs';
// The real writer clears execArgv. At the workspace floor the child has
// no implicit TypeScript support. Keep the fallback inside this fixture.
if (process.features.typescript === false) register('./title-source-loader.mjs', import.meta.url);
const { runTitleAccountant } = await import('../title-accountant.ts');
process.exitCode = await runTitleAccountant();
if (process.connected) process.disconnect();
