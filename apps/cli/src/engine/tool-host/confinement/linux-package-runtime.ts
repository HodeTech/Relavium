import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { byCodeUnit, type AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import {
  LINUX_MOUNT_CHECKS,
  LINUX_VIEW_LIMITS,
  type LinuxMountReceipt,
} from './linux-observation.js';
import { prepareLinuxLowerTree, sameLinuxFileVersion } from './linux-worktree.js';

export const LINUX_NPM_LAUNCHER = '/usr/local/bin/npm';
export const LINUX_NPM_ENV = '/usr/bin/env';
export const LINUX_PNPM_HELPERS = ['/usr/bin/dirname', '/usr/bin/sed', '/usr/bin/uname'] as const;

export interface LinuxPackageProfile {
  readonly name: 'npm' | 'pnpm';
  readonly directory: string;
  readonly entry: string;
  readonly launcher: string;
  readonly roots: ReadonlySet<string>;
  readonly inventories: ReadonlyMap<string, string>;
  readonly accepts: (args: readonly string[]) => boolean;
  readonly fileLimit?: (path: string) => number;
}

// Measured installed packages. Each inventory covers names, kinds, executable bits and content.
export const LINUX_PACKAGE_PROFILES: readonly LinuxPackageProfile[] = [
  {
    name: 'npm',
    directory: '/usr/local/lib/node_modules/npm',
    entry: '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
    launcher: LINUX_NPM_LAUNCHER,
    roots: new Set(['bin', 'lib', 'node_modules', 'package.json']),
    inventories: new Map([
      ['10.5.1', '5854b0135fd2a983666e373eae89061f38fb163ef83124eb071c7d2b2fbb6a9b'],
      ['10.9.2', '9d9c503446ed26a7fe2373f433dbb29973028b4ca12f9fe198ae07c9576225a7'],
      ['10.9.8', '60a0a70dacb2d8db7957b840fb672a4dcc35509c9b571b92df886d6c0c2b6406'],
      ['11.19.1', 'e1b4f7f5b96545bda4ea8de26d5ccd4b825b9ac436b62888d3ebfc5f43848f23'],
    ]),
    accepts: (args) => args.length === 1 && args[0] === 'test',
  },
  {
    name: 'pnpm',
    directory: '/usr/local/lib/node_modules/pnpm',
    entry: '/usr/local/lib/node_modules/pnpm/bin/pnpm.cjs',
    launcher: '/usr/local/bin/pnpm',
    roots: new Set(['bin', 'dist', 'package.json']),
    inventories: new Map([
      ['9.12.3', '63783911060ad4e882fdb285a545b78e881c798a4d91d36bdc4cacd0c096466c'],
    ]),
    accepts: (args) =>
      (args.length === 1 && args[0] === 'test') ||
      (args.length === 2 && args[0] === 'run' && (args[1] === 'lint' || args[1] === 'typecheck')),
    fileLimit: (path) =>
      path === 'dist/pnpm.cjs' ? 16 * 1024 * 1024 : LINUX_VIEW_LIMITS.fileBytes,
  },
];
const SOURCE_BATCH = 64;
const PREPARATION_MS = 3_000;
const OPEN_DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

export class LinuxPackageRuntimeChangedError extends Error {
  constructor() {
    super('The installed package runtime has changed.');
  }
}

export function rootOwnedRuntime(info: BigIntStats): boolean {
  return info.uid === 0n && (info.mode & 0o022n) === 0n;
}

export async function hasLinuxPackageProfile(profile: LinuxPackageProfile): Promise<boolean> {
  const maxBytes = 32 * 1024;
  const handle = await open(
    join(profile.directory, 'package.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const version = await handle.stat({ bigint: true });
    if (!version.isFile() || !rootOwnedRuntime(version) || version.size > maxBytes) return false;
    const bytes = Buffer.alloc(Number(version.size) + 1);
    const { bytesRead } = await handle.read(bytes);
    if (
      bytesRead !== Number(version.size) ||
      !sameLinuxFileVersion(version, await handle.stat({ bigint: true }))
    )
      return false;
    const manifest: unknown = JSON.parse(bytes.subarray(0, bytesRead).toString('utf8'));
    return (
      typeof manifest === 'object' &&
      manifest !== null &&
      'name' in manifest &&
      manifest.name === profile.name &&
      'version' in manifest &&
      typeof manifest.version === 'string' &&
      profile.inventories.has(manifest.version)
    );
  } finally {
    await handle.close();
  }
}

function excludes(profile: LinuxPackageProfile, path: string): boolean {
  const [top] = relative(profile.directory, path).split('/');
  return (
    (top !== '' && (top === undefined || !profile.roots.has(top))) ||
    path.split('/').some((part) => part.startsWith('.'))
  );
}

/** Capture a private runtime from the fixed root-owned installation. */
export async function prepareLinuxPackageRuntime(anchor: string, profile: LinuxPackageProfile) {
  const location = await mkdtemp(join(anchor, `linux-${profile.name}-`));
  const signal = AbortSignal.timeout(PREPARATION_MS);
  try {
    const tree = await prepareLinuxLowerTree(
      profile.directory,
      join(location, profile.name),
      signal,
      (path) => excludes(profile, path),
      rootOwnedRuntime,
      profile.fileLimit === undefined ? undefined : { fileLimit: profile.fileLimit },
    );
    const inventory = createHash('sha256');
    for (const [path, entry] of [...tree.entries].sort(([a], [b]) => byCodeUnit(a, b))) {
      const executable = entry.type === 'file' && (entry.version.mode & 0o111n) !== 0n;
      inventory.update(JSON.stringify([path, entry.type, executable, entry.visible[4]]) + '\n');
    }
    if (![...profile.inventories.values()].includes(inventory.digest('hex')))
      throw new Error('The installed package does not match the verified inventory.');
    const launcher = await readFile(
      join(tree.directory, relative(profile.directory, profile.entry)),
      'utf8',
    );
    if (!launcher.startsWith('#!/usr/bin/env node\n'))
      throw new Error('The installed package entry point could not be verified.');
    const version = await lstat(tree.directory, { bigint: true });

    async function pin(signal?: AbortSignalLike) {
      const source = await open(tree.source, OPEN_DIRECTORY).catch(() => {
        throw new LinuxPackageRuntimeChangedError();
      });
      try {
        const sourceRoot = await source.stat({ bigint: true });
        const rootReceipt = tree.entries.get('');
        if (rootReceipt === undefined || !sameLinuxFileVersion(rootReceipt.version, sourceRoot))
          throw new LinuxPackageRuntimeChangedError();
        const entries = [...tree.entries];
        const base = `/proc/self/fd/${source.fd}`;
        for (let start = 0; start < entries.length; start += SOURCE_BATCH) {
          throwIfAborted(signal, 'Confinement check cancelled.');
          const valid = await Promise.allSettled(
            entries.slice(start, start + SOURCE_BATCH).map(async ([name, entry]) => {
              const info =
                name === '' ? sourceRoot : await lstat(join(base, name), { bigint: true });
              return (
                rootOwnedRuntime(info) &&
                (entry.type === 'directory'
                  ? info.isDirectory()
                  : info.isFile() && info.nlink === 1n) &&
                sameLinuxFileVersion(entry.version, info)
              );
            }),
          );
          if (valid.some((entry) => entry.status === 'rejected' || !entry.value))
            throw new LinuxPackageRuntimeChangedError();
        }
        if (!sameLinuxFileVersion(sourceRoot, await lstat(tree.source, { bigint: true })))
          throw new LinuxPackageRuntimeChangedError();
      } catch (cause) {
        throwIfAborted(signal, 'Confinement check cancelled.');
        throw cause instanceof LinuxPackageRuntimeChangedError
          ? cause
          : new LinuxPackageRuntimeChangedError();
      } finally {
        await source.close();
      }
      throwIfAborted(signal, 'Confinement check cancelled.');
      const handle = await open(tree.directory, OPEN_DIRECTORY).catch(() => {
        throw new LinuxPackageRuntimeChangedError();
      });
      try {
        const info = await handle.stat({ bigint: true });
        if (!sameLinuxFileVersion(version, info)) throw new LinuxPackageRuntimeChangedError();
        return {
          handle,
          receipt: { path: profile.directory, dev: String(info.dev), ino: String(info.ino) },
        };
      } catch (cause) {
        await handle.close();
        throw cause;
      }
    }

    return { pin, close: () => rm(location, { recursive: true, force: true }) };
  } catch (cause) {
    await rm(location, { recursive: true, force: true });
    throw cause;
  }
}

// Node checks the effective read-only mount within this command's namespace.
// The shell then replaces itself with the original launcher and its exact argv.
const CHECK_LAUNCH_MOUNTS =
  String.raw`
const fs = require('node:fs');
const refuse = () => { throw new Error('Linux launch verification refused.'); };
` +
  LINUX_MOUNT_CHECKS +
  String.raw`
function selectedNode() {
  const path = process.env.PATH;
  if (path === undefined || path.length > 16384) refuse();
  const directories = path.split(':');
  if (directories.length > 64 || !directories.every(path => path.startsWith('/'))) refuse();
  for (const directory of directories) {
    const candidate = directory + '/node';
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }
  refuse();
}
let refusal = 'refused';
try {
  const [tree, runtime, node, executable, target, dependencies] = JSON.parse(process.argv[1]);
  const mounts = boundedRead('/proc/self/mountinfo', 1024 * 1024);
  const table = new Map();
  for (const line of mounts.trim().split('\n')) {
    const fields = line.split(' ');
    const path = fromMountInfo(fields[4] ?? '');
    if (dependencies.some(receipt => path.startsWith(receipt.path + '/') ||
        (path === receipt.path && table.has(path)))) {
      refusal = 'workspace';
      refuse();
    }
    if ((tree !== null && path.startsWith(tree.path + '/')) || table.has(path)) refuse();
    table.set(path, fields);
  }
  if (tree !== null) checkMount(tree.path, table, true, tree);
  for (const receipt of runtime) checkMount(receipt.path, table, false, receipt);
  const interpreter = runtime.find(({ path }) => path === node);
  if (interpreter === undefined || !matchesReceipt(fs.statSync('/proc/self/exe', { bigint: true }), interpreter) ||
      (target !== null && (selectedNode() !== node || fs.realpathSync(executable) !== target))) refuse();
  refusal = 'workspace';
  for (const dependency of dependencies) checkMount(dependency.path, table, true, dependency);
  fs.writeSync(4, 'ready');
  process.exit(0);
} catch {}
fs.writeSync(4, refusal);
process.exit(125);
`;

export function linuxVerifiedLaunch(
  node: string,
  runtime: readonly LinuxMountReceipt[],
  command: { readonly executable: string; readonly args: readonly string[] },
  dependencies: readonly LinuxMountReceipt[],
  packageRuntime?: { readonly receipt: LinuxMountReceipt; readonly target: string },
) {
  const proof = JSON.stringify([
    packageRuntime?.receipt ?? null,
    runtime,
    node,
    command.executable,
    packageRuntime?.target ?? null,
    dependencies,
  ]);
  if (Buffer.byteLength(proof) > 64 * 1024)
    throw new Error('The Linux launch proof exceeds its byte limit.');
  return {
    executable: '/usr/bin/sh',
    args: [
      '-c',
      '"$1" -e "$2" "$3" || exit $?; shift 3; exec "$@" 4>&-',
      'relavium-runtime',
      node,
      CHECK_LAUNCH_MOUNTS,
      proof,
      command.executable,
      ...command.args,
    ],
  };
}
