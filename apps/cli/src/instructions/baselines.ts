import { createHash, randomUUID } from 'node:crypto';
import { futimesSync, lstatSync, opendirSync, renameSync, unlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

import { HEX_DIGEST } from '../permissions/file-state.js';
import { MAX_INSTRUCTION_BYTES } from '../permissions/instruction-file-state.js';
import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  readStateFile,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from './owned-state.js';

const BASELINE_DIRECTORY = 'instruction-baselines-v1';
export const MAX_INSTRUCTION_BASELINES = 128;
const MAX_ENTRIES = 256;
const DAY_MS = 86_400_000;
const COLLECTION_MS = 5;

interface BaselineEntry {
  readonly name: string;
  readonly stamp: bigint;
  readonly pending: boolean;
}

function contentHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function baselineFile(
  directory: InstructionStateDirectory,
  digest: string,
  touchAt?: number,
  corrupt?: () => void,
): Uint8Array | undefined {
  return withStateFile(directory, digest, 'read', (file) => {
    if (file.stat.size > MAX_INSTRUCTION_BYTES) {
      corrupt?.();
      return undefined;
    }
    const { bytes, stat } = readStateFile(file, MAX_INSTRUCTION_BYTES);
    if (contentHash(bytes) !== digest) {
      corrupt?.();
      return undefined;
    }
    if (touchAt !== undefined) {
      try {
        futimesSync(file.fd, Number(stat.atimeNs) / 1e9, touchAt / 1_000);
      } catch {
        // The verified bytes remain usable if last-use tracking is unavailable.
      }
    }
    return bytes;
  });
}

/** Baselines are comparison material only. A missing or corrupt copy cannot lend approval. */
export function readInstructionBaseline(
  state: InstructionStateDirectory,
  digest: string,
  touchAt?: number,
  corrupt?: () => void,
): Uint8Array | undefined {
  if (!HEX_DIGEST.test(digest)) return undefined;
  try {
    const directory = instructionStateChild(state, BASELINE_DIRECTORY, false);
    return directory === undefined ? undefined : baselineFile(directory, digest, touchAt, corrupt);
  } catch {
    return undefined;
  }
}

function listBaselines(
  directory: InstructionStateDirectory,
  deadline?: number,
): BaselineEntry[] | undefined {
  assertStateDirectory(directory);
  const results: BaselineEntry[] = [];
  const listing = opendirSync(directory.path);
  try {
    for (let inspected = 0; inspected < MAX_ENTRIES; inspected += 1) {
      if (deadline !== undefined && performance.now() >= deadline) return undefined;
      const entry = listing.readSync();
      if (entry === null) return results;
      const pending = /^\.pending-[0-9a-f-]{36}$/u.test(entry.name);
      if (!pending && !HEX_DIGEST.test(entry.name)) continue;
      const stat = lstatSync(join(directory.path, entry.name), {
        bigint: true,
        throwIfNoEntry: false,
      });
      // Count all digest-shaped entries against the hard cap. Only verified regular files can be evicted.
      results.push({ name: entry.name, stamp: stat?.mtimeNs ?? 0n, pending });
    }
    return listing.readSync() === null ? results : undefined;
  } finally {
    listing.closeSync();
  }
}

function removeBaseline(directory: InstructionStateDirectory, name: string): boolean {
  return (
    withStateFile(directory, name, 'read', (file) => {
      assertStateFilePath(directory, file.path, file.stat);
      unlinkSync(file.path);
      return true;
    }) ?? false
  );
}

/** Writer-claim only. It may have been repaired since the original read. */
export function removeCorruptInstructionBaseline(
  state: InstructionStateDirectory,
  digest: string,
): void {
  if (!HEX_DIGEST.test(digest)) return;
  const directory = instructionStateChild(state, BASELINE_DIRECTORY, false);
  if (directory === undefined) return;
  withStateFile(directory, digest, 'read', (file) => {
    const read =
      file.stat.size > MAX_INSTRUCTION_BYTES
        ? undefined
        : readStateFile(file, MAX_INSTRUCTION_BYTES);
    if (read !== undefined && contentHash(read.bytes) === digest) return;
    const stat = read?.stat ?? file.stat;
    assertStateFilePath(directory, file.path, stat);
    unlinkSync(file.path);
  });
}

/** Writer-claim only. Evict the oldest safe entry before a new digest can breach the hard cap. */
function makeRoom(
  directory: InstructionStateDirectory,
  keep: ReadonlySet<string>,
  referenced: ReadonlySet<string>,
): boolean {
  // An approval requires a complete bounded inventory before it can safely make room.
  const entries = listBaselines(directory);
  if (entries === undefined) return false;
  let count = entries.filter(({ pending }) => !pending).length;
  if (count < MAX_INSTRUCTION_BASELINES) return true;
  const candidates = entries
    .filter(({ name, pending }) => !pending && !keep.has(name))
    .sort((a, b) => {
      const priority = Number(referenced.has(a.name)) - Number(referenced.has(b.name));
      if (priority !== 0) return priority;
      return a.stamp === b.stamp ? a.name.localeCompare(b.name) : a.stamp < b.stamp ? -1 : 1;
    });
  for (const entry of candidates) {
    if (removeBaseline(directory, entry.name)) count -= 1;
    if (count < MAX_INSTRUCTION_BASELINES) return true;
  }
  return false;
}

/** Writer-claim only. Publish confirmed bytes before their approval becomes visible. */
export function publishInstructionBaseline(
  state: InstructionStateDirectory,
  digest: string,
  bytes: Uint8Array,
  keep: ReadonlySet<string>,
  referenced: ReadonlySet<string>,
): boolean {
  if (
    !HEX_DIGEST.test(digest) ||
    bytes.length > MAX_INSTRUCTION_BYTES ||
    contentHash(bytes) !== digest
  )
    return false;
  const directory = instructionStateChild(state, BASELINE_DIRECTORY, true);
  if (directory === undefined) return false;
  const finalPath = join(directory.path, digest);
  if (baselineFile(directory, digest) !== undefined) {
    // Re-sync the final directory before reusing an entry left by an interrupted approval.
    syncStateDirectory(directory);
    syncStateDirectory(state);
    return true;
  }
  removeBaseline(directory, digest);
  if (!makeRoom(directory, keep, referenced)) return false;

  const tempName = `.pending-${randomUUID()}`;
  const tempPath = join(directory.path, tempName);
  const published = withStateFile(directory, tempName, 'new', (file) => {
    let renamed = false;
    try {
      appendStateFile(file, file.stat, [bytes]);
      const written = readStateFile(file, MAX_INSTRUCTION_BYTES);
      if (contentHash(written.bytes) !== digest) return false;
      assertStateFilePath(directory, tempPath, written.stat);
      // The same writer claim excludes another publisher between the absence check and rename.
      if (lstatSync(finalPath, { throwIfNoEntry: false }) !== undefined) return false;
      renameSync(tempPath, finalPath);
      renamed = true;
      return true;
    } finally {
      if (!renamed) unlinkSync(tempPath);
    }
  });
  if (published !== true || baselineFile(directory, digest) === undefined) return false;
  syncStateDirectory(directory);
  syncStateDirectory(state);
  return true;
}

/** Writer-claim only and never from an invalid ledger fold. Collection is opportunistic. */
export function collectInstructionBaselines(
  state: InstructionStateDirectory,
  stillReferenced: ReadonlySet<string>,
  now: number,
): void {
  const directory = instructionStateChild(state, BASELINE_DIRECTORY, false);
  if (directory === undefined || now - Number(directory.stat.mtimeNs / 1_000_000n) < DAY_MS) return;
  const deadline = performance.now() + COLLECTION_MS;
  const entries = listBaselines(directory, deadline);
  if (entries === undefined) return;
  for (const { name, pending } of entries) {
    if (performance.now() >= deadline) return;
    if (pending || !stillReferenced.has(name)) removeBaseline(directory, name);
  }
  assertStateDirectory(directory);
  utimesSync(directory.path, now / 1_000, now / 1_000);
}
