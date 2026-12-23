/** Host-side probes share the same bounded invocation and ownership cleanup. */
import { resolveDocker } from '../ci/tool-entry.mjs';
import { spawnSync } from 'node:child_process';

export function docker(args, timeout = 10_000) {
  return spawnSync(resolveDocker(), args, {
    encoding: 'utf8',
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 16_384,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
export const success = (result) => !result.error && !result.signal && result.status === 0;

// A nonzero client exit alone cannot prove the daemon did not create the container.
// Query the exact generated name after a normal refusal. Preserve evidence on lost replies.
export function creationUncertain(result, name, run = docker) {
  if (success(result)) return false;
  if (result.error) return !['ENOENT', 'EACCES', 'ENOEXEC', 'ENOTDIR'].includes(result.error.code);
  if (result.signal || result.status === null) return true;
  const listed = run(['container', 'ls', '--all', '--quiet', '--filter', 'name=^/' + name + '$']);
  return !success(listed) || listed.stdout.trim() !== '';
}

// Only call this for a successful, uniquely named create initiated by the current run.
export function removeOwned(name, run = docker) {
  const inspect = () => run(['inspect', '--format', '{{.State.Running}}', name]);
  const state = inspect();
  if (!success(state) || !['true', 'false'].includes(state.stdout.trim())) return 'INSPECT';
  if (state.stdout.trim() === 'true' && !success(run(['kill', name]))) {
    // A natural exit can race kill. Only a confirmed stop permits joining.
    const after = inspect();
    if (!success(after) || after.stdout.trim() !== 'false') return 'KILL_CLEANUP';
  }
  if (!success(run(['wait', name])) || !success(run(['rm', name]))) return 'JOIN_CLEANUP';
  return undefined;
}
