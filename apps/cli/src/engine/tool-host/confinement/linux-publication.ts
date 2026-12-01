import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { FsCapability } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { throwIfAborted } from '../errors.js';
import {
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
    throw new Error('The confined output is unsupported by checked publication.');
  return text;
}

/** The tool journal already holds the command. Every mutation uses the ordinary checked file host. */
export async function publishLinuxChanges(
  fs: Pick<FsCapability, 'prepareWrite' | 'prepareStructural'>,
  lower: LinuxLowerTree,
  changes: readonly LinuxOverlayChange[],
  signal?: AbortSignalLike,
): Promise<void> {
  if (changes.length === 0) return;
  const prepareWrite = fs.prepareWrite;
  const prepareDirectory = fs.prepareStructural;
  if (
    prepareWrite === undefined ||
    (prepareDirectory === undefined && changes.some((change) => change.action === 'make-directory'))
  )
    throw new Error('Checked publication of confined output is unavailable.');
  if (!(await matchesLinuxLowerTree(lower, signal))) throw conflict();

  // Validate all bytes before publishing the first path.
  const decoded = changes.map((change) =>
    change.action === 'make-directory' ? change : { ...change, content: decode(change.bytes) },
  );
  for (const change of decoded) {
    throwIfAborted(signal, 'Confinement workspace publication cancelled.');
    if (change.action === 'make-directory') {
      if (prepareDirectory === undefined)
        throw new Error('Checked directory publication is unavailable.');
      const prepared = await prepareDirectory({ kind: 'mkdir', path: change.path }, signal);
      try {
        const created = await prepared.execute(signal);
        if (!('created' in created) || !created.created) throw conflict();
      } finally {
        await prepared.release();
      }
      continue;
    }

    let before: string | null = null;
    const assertOriginal = async (): Promise<void> => {
      if (change.action !== 'replace') return;
      const visible = await lstat(join(lower.source, change.path), { bigint: true });
      if (
        !visible.isFile() ||
        visible.nlink !== 1n ||
        !sameLinuxFileVersion(change.expected, visible)
      )
        throw conflict();
    };
    if (change.action === 'replace') {
      before = decode(await readFile(join(lower.directory, change.path)));
      await assertOriginal();
    }
    const prepared = await prepareWrite(
      { kind: 'write', path: change.path, content: change.content },
      signal,
    );
    try {
      if (prepared.before !== before) throw conflict();
      await assertOriginal();
      await prepared.execute(signal);
    } finally {
      await prepared.release();
    }
  }
}
