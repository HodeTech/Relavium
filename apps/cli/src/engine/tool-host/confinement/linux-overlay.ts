import { isAbsolute, join } from 'node:path';

import { isWithinFsRoot } from '../fs-policy.js';

export interface LinuxRuntimeMount {
  readonly path: string;
  readonly fd: number;
}

export interface LinuxRuntimeAlias {
  readonly path: string;
  readonly target: string;
}

export interface LinuxOverlayLayout {
  readonly workspace: string;
  readonly lower: string;
  readonly upper: string;
  readonly work: string;
  readonly scratch: string;
  readonly runtimeFiles: readonly LinuxRuntimeMount[];
  readonly protectedPaths: readonly string[];
}

export const LINUX_OBSERVER_MOUNTS = {
  lower: '/run/relavium-view/lower',
  upper: '/run/relavium-view/upper',
  work: '/run/relavium-view/work',
} as const;

/** Takes checked private paths from the host. Model arguments are appended after the wrapper boundary. */
export function linuxOverlayArgs(
  layout: LinuxOverlayLayout,
  command: { readonly executable: string; readonly args: readonly string[]; readonly cwd: string },
  readOnlyLayers?: readonly [number, number, number],
  runtimeAlias?: LinuxRuntimeAlias,
  dependencies: readonly LinuxRuntimeMount[] = [],
): string[] {
  const { workspace, lower, upper, work, scratch } = layout;
  const storage = [lower, upper, work, scratch];
  if (
    !isWithinFsRoot(workspace, command.cwd) ||
    !isAbsolute(command.executable) ||
    ![workspace, ...storage].every(isAbsolute) ||
    storage.some((path) => isWithinFsRoot(workspace, path) || isWithinFsRoot(path, workspace)) ||
    storage.some((path, index) =>
      storage
        .slice(index + 1)
        .some((other) => isWithinFsRoot(path, other) || isWithinFsRoot(other, path)),
    )
  )
    throw new Error('The Linux confinement mount layout could not be verified.');

  const readonlyFiles = layout.runtimeFiles.flatMap(({ path, fd }) => {
    if (
      !isAbsolute(path) ||
      path === '/' ||
      isWithinFsRoot(workspace, path) ||
      isWithinFsRoot(path, workspace) ||
      !Number.isSafeInteger(fd) ||
      fd < 4
    )
      throw new Error('The Linux confinement runtime path could not be verified.');
    return ['--ro-bind-fd', String(fd), path];
  });
  if (
    runtimeAlias !== undefined &&
    (!isAbsolute(runtimeAlias.path) ||
      isWithinFsRoot(workspace, runtimeAlias.path) ||
      isWithinFsRoot(runtimeAlias.path, workspace) ||
      !isAbsolute(runtimeAlias.target) ||
      !layout.runtimeFiles.some(({ path }) => isWithinFsRoot(path, runtimeAlias.target)))
  )
    throw new Error('The Linux confinement runtime alias could not be verified.');
  const protectedPaths = layout.protectedPaths.flatMap((path) => {
    if (
      isAbsolute(path) ||
      path.split('/').some((name) => name === '' || name === '.' || name === '..')
    )
      throw new Error('The Linux confinement protected path could not be verified.');
    return ['--ro-bind', join(lower, path), join(workspace, path)];
  });
  const dependencyPaths = dependencies.flatMap(({ path, fd }) => {
    if (
      !isWithinFsRoot(workspace, path) ||
      path === workspace ||
      !path.endsWith('/node_modules') ||
      !Number.isSafeInteger(fd) ||
      fd < 4
    )
      throw new Error('The Linux confinement dependency path could not be verified.');
    return ['--ro-bind-fd', String(fd), path];
  });

  return [
    '--json-status-fd',
    '3',
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    // Wait for the kernel to tear down this PID namespace before reading its output layer.
    '--as-pid-1',
    '--cap-drop',
    'ALL',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--tmpfs',
    '/tmp',
    '--tmpfs',
    '/run',
    ...readonlyFiles,
    ...(runtimeAlias === undefined ? [] : ['--symlink', runtimeAlias.target, runtimeAlias.path]),
    '--overlay-src',
    lower,
    '--overlay',
    upper,
    work,
    workspace,
    ...(readOnlyLayers !== undefined
      ? [
          '--remount-ro',
          workspace,
          '--ro-bind-fd',
          String(readOnlyLayers[0]),
          LINUX_OBSERVER_MOUNTS.lower,
          '--ro-bind-fd',
          String(readOnlyLayers[1]),
          LINUX_OBSERVER_MOUNTS.upper,
          '--ro-bind-fd',
          String(readOnlyLayers[2]),
          LINUX_OBSERVER_MOUNTS.work,
        ]
      : ['--bind', scratch, scratch, ...protectedPaths]),
    ...dependencyPaths,
    '--remount-ro',
    '/',
    '--chdir',
    command.cwd,
    '--',
    command.executable,
    ...command.args,
  ];
}
