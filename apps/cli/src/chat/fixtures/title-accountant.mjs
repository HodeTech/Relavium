// Native test child uses the same accounting owner as the compiled CLI.
import process from 'node:process';
import '../../engine/fixtures/usage-coverage-crash-register.mjs';
const { runTitleAccountant } = await import('../title-accountant.ts');
process.exitCode = await runTitleAccountant();
if (process.connected) process.disconnect();
