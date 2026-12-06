import { lstatSync, realpathSync } from 'node:fs';
import { normalizeNodeFsIdentity } from '../engine/tool-host/fs-stage-inventory.js';
import { isWithinFsRoot } from '../engine/tool-host/fs-policy.js';
import { CliError } from '../process/errors.js';

export interface PathIdentity {
  readonly path: string;
  readonly dev: string;
  readonly ino: string;
}
export interface AuthoredLaunchIdentity {
  readonly artifact: PathIdentity;
  readonly project: PathIdentity;
  readonly workspace: PathIdentity;
}
export function observePathIdentity(path: string, kind: 'file' | 'directory'): PathIdentity {
  const canonical = realpathSync.native(path);
  const info = lstatSync(canonical, { bigint: true });
  if (kind === 'file' ? !info.isFile() || info.nlink !== 1n : !info.isDirectory())
    throw new CliError('invalid_invocation', 'The reviewed artifact or project is unavailable.');
  const identity = normalizeNodeFsIdentity(info);
  return { path: canonical, dev: identity.dev.toString(), ino: identity.ino.toString() };
}
export function samePathIdentity(actual: PathIdentity, expected: PathIdentity): boolean {
  return (
    actual.path === expected.path && actual.dev === expected.dev && actual.ino === expected.ino
  );
}
export function assertAuthoredLaunchIdentity(
  expected: AuthoredLaunchIdentity,
  source: string,
  cwd: string,
): void {
  let valid = false;
  try {
    valid =
      samePathIdentity(observePathIdentity(source, 'file'), expected.artifact) &&
      samePathIdentity(observePathIdentity(cwd, 'directory'), expected.workspace) &&
      samePathIdentity(observePathIdentity(expected.project.path, 'directory'), expected.project) &&
      isWithinFsRoot(expected.project.path, expected.artifact.path) &&
      isWithinFsRoot(expected.project.path, expected.workspace.path);
  } catch {
    /* An unavailable identity cannot authorize launch. */
  }
  if (!valid)
    throw new CliError(
      'invalid_invocation',
      'The reviewed artifact or project identity changed. Review it again.',
    );
}
