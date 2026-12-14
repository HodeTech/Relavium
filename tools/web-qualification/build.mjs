import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trialBuildRefusal } from './build-guard.mjs';

function refuse(message) {
  process.stderr.write(message + '\n');
  process.exit(1);
}

const reason = trialBuildRefusal(fileURLToPath(new URL('../../apps/cli/', import.meta.url)));
if (reason) refuse(reason);
if (process.argv.length !== 2) refuse('The MVP-7 local trial takes no arguments.');

const cwd = new URL('../../', import.meta.url);
const run = (...args) => execFileSync('pnpm', ['--filter', ...args], { cwd, stdio: 'inherit' });
run('relavium...', 'run', 'build');
run('relavium', 'exec', 'tsup', '--config', 'tsup.mvp7.config.ts');
