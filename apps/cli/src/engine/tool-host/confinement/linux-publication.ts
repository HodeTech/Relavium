import { constants } from 'node:fs';
import { access, lstat, open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { FsCapability, FsPreparedWrite } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import { isProtectedPath } from '../fs.js';
import { visibleLinuxEntry } from './linux-observation.js';
import {
  LinuxWorkspaceUnsupportedError,
  MAX_LINUX_OUTPUT_FILES,
  matchesLinuxLowerTree,
  sameLinuxFileVersion,
  type LinuxLowerTree,
  type LinuxOverlayChange,
} from './linux-worktree.js';

function conflict(): Error {
  return new Error('The workspace changed while the confined command was running.');
}

function decode(bytes: Buffer): string {
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text, 'utf8').equals(bytes))
    throw new LinuxWorkspaceUnsupportedError(
      'The confined output is unsupported by checked publication.',
    );
  return text;
}

/** The tool journal already holds the command. Every mutation uses the ordinary checked file host. */
export async function publishLinuxChanges(
  fs: Pick<FsCapability, 'prepareWrite'>,
  lower: LinuxLowerTree,
  changes: readonly LinuxOverlayChange[],
  signal?: AbortSignalLike,
): Promise<void> {
  if (changes.length === 0) return;
  if (process.getuid?.() !== process.geteuid?.() || process.getgid?.() !== process.getegid?.())
    throw new LinuxWorkspaceUnsupportedError(
      'The workspace writer credentials could not be verified.',
    );
  if (changes.length > MAX_LINUX_OUTPUT_FILES)
    throw new LinuxWorkspaceUnsupportedError(
      'The confined output contains too many changed files.',
    );
  const prepareWrite = fs.prepareWrite;
  if (prepareWrite === undefined)
    throw new LinuxWorkspaceUnsupportedError(
      'Checked publication of confined output is unavailable.',
    );
  if (!(await matchesLinuxLowerTree(lower, signal))) throw conflict();

  // Check predictable refusals for the entire plan before the first host mutation.
  const decoded: (LinuxOverlayChange & { content: string; before: string | null })[] = [];
  let preimageBytes = 0;
  for (const change of changes) {
    throwIfAborted(signal, 'Confinement workspace publication cancelled.');
    if (
      isProtectedPath(join(lower.source, change.path)) ||
      lower.dependencyRoots.some(
        (root) => change.path === root || change.path.startsWith(`${root}/`),
      )
    )
      throw new LinuxWorkspaceUnsupportedError();
    let before: string | null = null;
    if (change.action === 'replace') {
      const bytes = await readFile(join(lower.directory, change.path));
      preimageBytes += bytes.length;
      if (preimageBytes > 64 * 1024 * 1024) throw new LinuxWorkspaceUnsupportedError();
      before = decode(bytes);
    }
    decoded.push({ ...change, content: decode(change.bytes), before });
  }
  async function assertParents(path: string): Promise<void> {
    for (let parent = dirname(path); ; parent = dirname(parent)) {
      const lowerEntry = lower.entries.get(parent === '.' ? '' : parent);
      const current = await lstat(join(lower.source, parent), { bigint: true });
      if (
        !current.isDirectory() ||
        lowerEntry?.type !== 'directory' ||
        lowerEntry.version.dev !== current.dev ||
        lowerEntry.version.ino !== current.ino ||
        lowerEntry.version.birthtimeNs !== current.birthtimeNs
      )
        throw conflict();
      if (parent === '.') return;
    }
  }
  async function assertOriginal(change: LinuxOverlayChange): Promise<void> {
    if (change.action !== 'replace') return;
    const visible = await lstat(join(lower.source, change.path), { bigint: true });
    if (
      !visible.isFile() ||
      visible.nlink !== 1n ||
      !sameLinuxFileVersion(change.expected, visible)
    )
      throw conflict();
  }
  async function assertWritableParent(path: string): Promise<void> {
    const parent = dirname(path);
    const baseline = lower.entries.get(parent === '.' ? '' : parent)?.version;
    const handle = await open(
      join(lower.source, parent),
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isDirectory() || info.dev !== baseline?.dev || info.ino !== baseline.ino)
        throw conflict();
      await access('/proc/self/fd/' + handle.fd, constants.W_OK | constants.X_OK).catch(() => {
        throw new LinuxWorkspaceUnsupportedError('A workspace output directory is not writable.');
      });
    } finally {
      await handle.close();
    }
  }
  const ready: { change: LinuxOverlayChange; prepared: FsPreparedWrite }[] = [];
  let releaseFailed: boolean;
  try {
    for (const change of decoded) {
      throwIfAborted(signal, 'Confinement workspace publication cancelled.');
      await assertParents(change.path);
      await assertOriginal(change);
      await assertWritableParent(change.path);
      const prepared = await prepareWrite(
        { kind: 'write', path: change.path, content: change.content },
        signal,
      );
      ready.push({ change, prepared });
      if (prepared.before !== change.before) throw conflict();
    }
    if (!(await matchesLinuxLowerTree(lower, signal))) throw conflict();
    const live =
      ready.length > 1 && lower.dependencyRoots.length !== 0 ? new Map(lower.entries) : undefined;
    for (const [index, { change, prepared }] of ready.entries()) {
      throwIfAborted(signal, 'Confinement workspace publication cancelled.');
      if (
        index !== 0 &&
        live !== undefined &&
        !(await matchesLinuxLowerTree({ ...lower, entries: live }, signal))
      )
        throw conflict();
      await assertParents(change.path);
      await assertOriginal(change);
      await prepared.execute(signal);
      if (live !== undefined && index + 1 < ready.length) {
        // Renew only this checked output and its parent. The remaining source receipts stay fixed.
        await assertParents(change.path);
        const target = join(lower.source, change.path);
        const handle = await open(
          target,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const version = await handle.stat({ bigint: true });
          if (
            !version.isFile() ||
            version.nlink !== 1n ||
            version.size !== BigInt(change.bytes.length)
          )
            throw conflict();
          const buffer = Buffer.alloc(change.bytes.length + 1);
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
            if (bytesRead === 0) break;
            offset += bytesRead;
          }
          if (
            offset !== change.bytes.length ||
            !buffer.subarray(0, offset).equals(change.bytes) ||
            !sameLinuxFileVersion(version, await handle.stat({ bigint: true }))
          )
            throw conflict();
          live.set(change.path, {
            type: 'file',
            version,
            visible: visibleLinuxEntry('f', version, change.bytes),
          });
        } finally {
          await handle.close();
        }
        const parent = dirname(change.path);
        const key = parent === '.' ? '' : parent;
        const receipt = live.get(key);
        if (receipt?.type !== 'directory') throw conflict();
        const version = await lstat(join(lower.source, parent), { bigint: true });
        if (
          !version.isDirectory() ||
          version.dev !== receipt.version.dev ||
          version.ino !== receipt.version.ino ||
          version.birthtimeNs !== receipt.version.birthtimeNs ||
          version.mode !== receipt.version.mode ||
          version.uid !== receipt.version.uid ||
          version.gid !== receipt.version.gid ||
          version.nlink !== receipt.version.nlink
        )
          throw conflict();
        live.set(key, { ...receipt, version });
      }
    }
  } finally {
    const releases = await Promise.allSettled(
      ready.map(async ({ prepared }) => prepared.release()),
    );
    releaseFailed = releases.some(({ status }) => status === 'rejected');
  }
  if (releaseFailed)
    throw new LinuxWorkspaceUnsupportedError('Checked publication handles could not be closed.');
}
