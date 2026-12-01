import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { byCodeUnit, type AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import { LINUX_MOUNT_CHECKS, type LinuxMountReceipt } from './linux-observation.js';
import { prepareLinuxLowerTree, sameLinuxFileVersion } from './linux-worktree.js';

export const LINUX_NPM_DIRECTORY = '/usr/local/lib/node_modules/npm';
export const LINUX_NPM_ENTRY = `${LINUX_NPM_DIRECTORY}/bin/npm-cli.js`;
export const LINUX_NPM_LAUNCHER = '/usr/local/bin/npm';
export const LINUX_NPM_ENV = '/usr/bin/env';

const RUNTIME_ROOT_ENTRIES = new Set(['bin', 'lib', 'node_modules', 'package.json']);
// Measured installed packages. Each inventory covers names, kinds, executable bits and content.
const NPM_RUNTIME_INVENTORIES = new Map([
  ['10.5.1', '5854b0135fd2a983666e373eae89061f38fb163ef83124eb071c7d2b2fbb6a9b'],
  ['10.9.2', '9d9c503446ed26a7fe2373f433dbb29973028b4ca12f9fe198ae07c9576225a7'],
  ['10.9.8', '60a0a70dacb2d8db7957b840fb672a4dcc35509c9b571b92df886d6c0c2b6406'],
  ['11.19.1', 'e1b4f7f5b96545bda4ea8de26d5ccd4b825b9ac436b62888d3ebfc5f43848f23'],
]);
const SOURCE_BATCH = 64;
const PREPARATION_MS = 3_000;
const OPEN_DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

export class LinuxNpmRuntimeChangedError extends Error {
  constructor() {
    super('The installed npm runtime has changed.');
  }
}

export function rootOwnedRuntime(info: BigIntStats): boolean {
  return info.uid === 0n && (info.mode & 0o022n) === 0n;
}

export async function hasLinuxNpmProfile(): Promise<boolean> {
  const maxBytes = 32 * 1024;
  const handle = await open(
    join(LINUX_NPM_DIRECTORY, 'package.json'),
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
      manifest.name === 'npm' &&
      'version' in manifest &&
      typeof manifest.version === 'string' &&
      NPM_RUNTIME_INVENTORIES.has(manifest.version)
    );
  } finally {
    await handle.close();
  }
}

function excludes(path: string): boolean {
  const [top] = relative(LINUX_NPM_DIRECTORY, path).split('/');
  return (
    (top !== '' && (top === undefined || !RUNTIME_ROOT_ENTRIES.has(top))) ||
    path.split('/').some((part) => part.startsWith('.'))
  );
}

/** Capture a private runtime from the fixed root-owned installation. */
export async function prepareLinuxNpmRuntime(anchor: string) {
  const location = await mkdtemp(join(anchor, 'linux-npm-'));
  const signal = AbortSignal.timeout(PREPARATION_MS);
  try {
    const tree = await prepareLinuxLowerTree(
      LINUX_NPM_DIRECTORY,
      join(location, 'npm'),
      signal,
      excludes,
      rootOwnedRuntime,
    );
    const inventory = createHash('sha256');
    for (const [path, entry] of [...tree.entries].sort(([a], [b]) => byCodeUnit(a, b))) {
      const executable = entry.type === 'file' && (entry.version.mode & 0o111n) !== 0n;
      inventory.update(JSON.stringify([path, entry.type, executable, entry.visible[4]]) + '\n');
    }
    if (![...NPM_RUNTIME_INVENTORIES.values()].includes(inventory.digest('hex')))
      throw new Error('The installed npm package does not match the verified inventory.');
    const launcher = await readFile(join(tree.directory, 'bin/npm-cli.js'), 'utf8');
    if (!launcher.startsWith('#!/usr/bin/env node\n'))
      throw new Error('The installed npm entry point could not be verified.');
    const version = await lstat(tree.directory, { bigint: true });

    async function pin(signal?: AbortSignalLike) {
      const source = await open(tree.source, OPEN_DIRECTORY).catch(() => {
        throw new LinuxNpmRuntimeChangedError();
      });
      try {
        const sourceRoot = await source.stat({ bigint: true });
        const rootReceipt = tree.entries.get('');
        if (rootReceipt === undefined || !sameLinuxFileVersion(rootReceipt.version, sourceRoot))
          throw new LinuxNpmRuntimeChangedError();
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
            throw new LinuxNpmRuntimeChangedError();
        }
        if (!sameLinuxFileVersion(sourceRoot, await lstat(tree.source, { bigint: true })))
          throw new LinuxNpmRuntimeChangedError();
      } catch (cause) {
        throwIfAborted(signal, 'Confinement check cancelled.');
        throw cause instanceof LinuxNpmRuntimeChangedError
          ? cause
          : new LinuxNpmRuntimeChangedError();
      } finally {
        await source.close();
      }
      throwIfAborted(signal, 'Confinement check cancelled.');
      const handle = await open(tree.directory, OPEN_DIRECTORY).catch(() => {
        throw new LinuxNpmRuntimeChangedError();
      });
      try {
        const info = await handle.stat({ bigint: true });
        if (!sameLinuxFileVersion(version, info)) throw new LinuxNpmRuntimeChangedError();
        return {
          handle,
          receipt: { path: LINUX_NPM_DIRECTORY, dev: String(info.dev), ino: String(info.ino) },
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
const CHECK_NPM_MOUNTS =
  String.raw`
const fs = require('node:fs');
const refuse = () => { throw new Error('npm runtime verification refused.'); };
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
try {
  const [tree, runtime, node, executable, target] = JSON.parse(process.argv[1]);
  const mounts = boundedRead('/proc/self/mountinfo', 1024 * 1024);
  const table = new Map();
  for (const line of mounts.trim().split('\n')) {
    const fields = line.split(' ');
    const path = fromMountInfo(fields[4] ?? '');
    if (path.startsWith(tree.path + '/') || table.has(path)) refuse();
    table.set(path, fields);
  }
  checkMount(tree.path, table, true, tree);
  for (const receipt of runtime) checkMount(receipt.path, table, false, receipt);
  const interpreter = runtime.find(({ path }) => path === node);
  if (interpreter === undefined || !matchesReceipt(fs.statSync('/proc/self/exe', { bigint: true }), interpreter) ||
      selectedNode() !== node || fs.realpathSync(executable) !== target) refuse();
  fs.writeSync(4, 'ready');
  process.exit(0);
} catch {}
fs.writeSync(4, 'refused');
process.exit(125);
`;

export function linuxNpmLaunch(
  node: string,
  tree: LinuxMountReceipt,
  runtime: readonly LinuxMountReceipt[],
  args: readonly string[],
) {
  return {
    executable: '/usr/bin/sh',
    args: [
      '-c',
      '"$1" -e "$2" "$3" || exit $?; shift 3; exec "$@" 4>&-',
      'relavium-npm-runtime',
      node,
      CHECK_NPM_MOUNTS,
      JSON.stringify([tree, runtime, node, LINUX_NPM_LAUNCHER, LINUX_NPM_ENTRY]),
      LINUX_NPM_LAUNCHER,
      ...args,
    ],
  };
}
