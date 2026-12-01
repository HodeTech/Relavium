import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdtemp, open, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import type { LinuxMountReceipt } from './linux-observation.js';
import { prepareLinuxLowerTree, sameLinuxFileVersion } from './linux-worktree.js';

export const LINUX_NPM_DIRECTORY = '/usr/local/lib/node_modules/npm';
export const LINUX_NPM_ENTRY = `${LINUX_NPM_DIRECTORY}/bin/npm-cli.js`;
export const LINUX_NPM_LAUNCHER = '/usr/local/bin/npm';
export const LINUX_NPM_ENV = '/usr/bin/env';

const RUNTIME_ROOT_ENTRIES = new Set(['bin', 'lib', 'node_modules', 'package.json']);
const SOURCE_BATCH = 64;
const PREPARATION_MS = 3_000;
const OPEN_DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

export function rootOwnedRuntime(info: BigIntStats): boolean {
  return info.uid === 0n && (info.mode & 0o022n) === 0n;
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
    if (tree.entries.get('bin/npm-cli.js')?.type !== 'file')
      throw new Error('The installed npm entry point is unavailable.');
    const version = await lstat(tree.directory, { bigint: true });

    async function pin(signal?: AbortSignalLike) {
      const source = await open(tree.source, OPEN_DIRECTORY);
      try {
        const sourceRoot = await source.stat({ bigint: true });
        const rootReceipt = tree.entries.get('');
        if (rootReceipt === undefined || !sameLinuxFileVersion(rootReceipt.version, sourceRoot))
          throw new Error('The installed npm runtime has changed.');
        const entries = [...tree.entries];
        const base = `/proc/self/fd/${source.fd}`;
        for (let start = 0; start < entries.length; start += SOURCE_BATCH) {
          throwIfAborted(signal, 'Confinement check cancelled.');
          const valid = await Promise.all(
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
          if (!valid.every(Boolean)) throw new Error('The installed npm runtime has changed.');
        }
        if (!sameLinuxFileVersion(sourceRoot, await lstat(tree.source, { bigint: true })))
          throw new Error('The installed npm runtime has changed.');
      } finally {
        await source.close();
      }
      throwIfAborted(signal, 'Confinement check cancelled.');
      const handle = await open(tree.directory, OPEN_DIRECTORY);
      try {
        const info = await handle.stat({ bigint: true });
        if (!sameLinuxFileVersion(version, info))
          throw new Error('The private npm runtime directory has changed.');
        return {
          handle,
          receipt: { path: LINUX_NPM_DIRECTORY, dev: String(info.dev), ino: String(info.ino) },
        };
      } catch (cause) {
        await handle.close();
        throw cause;
      }
    }

    return { pin };
  } catch (cause) {
    await rm(location, { recursive: true, force: true });
    throw cause;
  }
}

// Node checks the effective read-only mount within this command's namespace.
// The shell then replaces itself with the original launcher and its exact argv.
const CHECK_NPM_MOUNTS = String.raw`
const fs = require('node:fs');
const [runtime, executable, target] = JSON.parse(process.argv[1]);
const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').map(line => line.split(' '));
function matches({ path, dev, ino }) {
  const records = mounts.filter(row => row[4] === path);
  const info = fs.statSync(path, { bigint: true });
  return records.length === 1 && records[0][5].split(',').includes('ro') &&
    String(info.dev) === dev && String(info.ino) === ino;
}
try {
  if (runtime.every(matches) && fs.realpathSync(executable) === target) process.exit(0);
} catch {}
process.exit(125);
`;

export function linuxNpmLaunch(
  node: string,
  runtime: readonly LinuxMountReceipt[],
  args: readonly string[],
) {
  return {
    executable: '/usr/bin/sh',
    args: [
      '-c',
      'node=$1; proof=$2; shift 2; "$node" -e "$proof" "$1" || exit $?; shift; exec "$@"',
      'relavium-npm-runtime',
      node,
      CHECK_NPM_MOUNTS,
      JSON.stringify([runtime, LINUX_NPM_LAUNCHER, LINUX_NPM_ENTRY]),
      LINUX_NPM_LAUNCHER,
      ...args,
    ],
  };
}
