import { execFileSync } from 'node:child_process';

function refuse(message) {
  process.stderr.write(message + '\n');
  process.exit(1);
}

// Candidate mode changes the ordinary build too. Check before touching
// dist or the native inventory, even for an empty staging variable.
if (process.env.RELAVIUM_CLI_CANDIDATE_STAGING !== undefined)
  refuse('The MVP-7 local trial cannot be used for package staging.');
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  refuse('The MVP-7 local trial requires macOS arm64.');
if (process.argv.length !== 2) refuse('The MVP-7 local trial takes no arguments.');

const cwd = new URL('../../', import.meta.url);
const run = (...args) => execFileSync('pnpm', ['--filter', ...args], { cwd, stdio: 'inherit' });
run('relavium...', 'run', 'build');
run('relavium', 'exec', 'tsup', '--config', 'tsup.mvp7.config.ts');
