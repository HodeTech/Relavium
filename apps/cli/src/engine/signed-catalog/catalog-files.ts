import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  type BigIntStats,
} from 'node:fs';
import { link, lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { digest, MAX_OFFLINE_BYTES, MAX_TRANSFER_BYTES, sha256 } from './catalog-bundle.js';
import { CatalogWireError, wireCheck } from './wire-json.js';

const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const DIRECTORY_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY;
const WRITE_FLAGS =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

function sameFile(first: BigIntStats, second: BigIntStats): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

function errorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function retireStage(path: string, identity: BigIntStats | undefined): Promise<void> {
  if (identity === undefined) return;
  try {
    const current = await lstat(path, { bigint: true });
    if (sameFile(identity, current)) await unlink(path);
  } catch {
    // An atomic repair may already have moved the stage. A leftover public
    // stage has no pointer and cannot be mistaken for a verified object.
  }
}

async function readStableBytes(
  path: string,
  maximum: number,
  signal: AbortSignal,
): Promise<Buffer> {
  signal.throwIfAborted();
  const entry = await lstat(path, { bigint: true });
  wireCheck(entry.isFile() && entry.size <= BigInt(maximum), 'Invalid catalog file');
  const file = await open(path, READ_FLAGS);
  try {
    const before = await file.stat({ bigint: true });
    wireCheck(
      before.isFile() &&
        sameFile(entry, before) &&
        before.size > 0n &&
        before.size <= BigInt(maximum),
      'Catalog file changed',
    );
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(
        bytes,
        offset,
        Math.min(bytes.length - offset, 64 * 1024),
        offset,
      );
      wireCheck(bytesRead > 0, 'Catalog file changed');
      offset += bytesRead;
    }
    const after = await file.stat({ bigint: true });
    wireCheck(
      before.size === after.size &&
        before.mtimeNs === after.mtimeNs &&
        before.ctimeNs === after.ctimeNs,
      'Catalog file changed',
    );
    return bytes;
  } finally {
    await file.close();
  }
}

export function readCatalogExchangeFile(path: string, signal: AbortSignal): Promise<Buffer> {
  return readStableBytes(path, MAX_OFFLINE_BYTES, signal);
}

/** Publish an explicit export without replacing any pre-existing destination. */
export async function writeCatalogExchangeFile(
  path: string,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<void> {
  wireCheck(bytes.length > 0 && bytes.length <= MAX_OFFLINE_BYTES, 'Invalid catalog export length');
  signal.throwIfAborted();
  const directory = dirname(path);
  const parent = await open(directory, DIRECTORY_FLAGS);
  const staged = join(directory, '.catalog-export-' + randomUUID() + '.tmp');
  let identity: BigIntStats | undefined;
  try {
    const output = await open(staged, WRITE_FLAGS, 0o600);
    try {
      identity = await output.stat({ bigint: true });
      await output.writeFile(bytes, { signal });
      await output.sync();
    } finally {
      await output.close();
    }
    signal.throwIfAborted();
    wireCheck(sameFile(identity, await lstat(staged, { bigint: true })), 'Catalog export changed');
    await link(staged, path);
    await parent.sync();
  } finally {
    await retireStage(staged, identity);
    await parent.close();
  }
}

export async function readCatalogObject(directory: string, id: string, signal: AbortSignal) {
  const expected = digest(id);
  const bytes = await readStableBytes(join(directory, expected), MAX_TRANSFER_BYTES, signal);
  wireCheck(sha256(bytes) === expected, 'Stored catalog object failed verification');
  return bytes;
}

function objectStamp(entry: BigIntStats, expectedBytes: number) {
  wireCheck(entry.isFile() && entry.size === BigInt(expectedBytes), 'Invalid catalog object');
  return [entry.dev, entry.ino, entry.size, entry.mtimeNs, entry.ctimeNs].join(':');
}

export function installedCatalogObjectStamp(
  directory: string,
  id: string,
  expectedBytes: number,
): string {
  return objectStamp(lstatSync(join(directory, digest(id)), { bigint: true }), expectedBytes);
}

/** Binary identity of an already admitted object. Recovery needs only its signed descriptor. */
export function verifyInstalledCatalogObject(
  directory: string,
  id: string,
  expectedBytes: number,
  signal: AbortSignal,
): { readonly stamp: string; readonly bytes: Buffer } {
  signal.throwIfAborted();
  wireCheck(
    expectedBytes > 0 && expectedBytes <= MAX_TRANSFER_BYTES,
    'Invalid catalog object length',
  );
  const path = join(directory, digest(id));
  const initial = installedCatalogObjectStamp(directory, id, expectedBytes);
  const fd = openSync(path, READ_FLAGS);
  try {
    const stamp = objectStamp(fstatSync(fd, { bigint: true }), expectedBytes);
    wireCheck(stamp === initial, 'Catalog object changed');
    const bytes = Buffer.alloc(expectedBytes);
    let offset = 0;
    while (offset < expectedBytes) {
      signal.throwIfAborted();
      const amount = readSync(
        fd,
        bytes,
        offset,
        Math.min(expectedBytes - offset, 64 * 1024),
        offset,
      );
      wireCheck(amount > 0, 'Catalog object changed');
      offset += amount;
    }
    wireCheck(
      objectStamp(fstatSync(fd, { bigint: true }), expectedBytes) === stamp &&
        installedCatalogObjectStamp(directory, id, expectedBytes) === stamp &&
        sha256(bytes) === id,
      'Stored catalog object failed verification',
    );
    return { stamp, bytes };
  } finally {
    closeSync(fd);
  }
}

/** Public content only. New assets are linked into place without replacing a competing entry. */
export async function stageCatalogObject(
  directory: string,
  id: string,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<void> {
  const expected = digest(id);
  wireCheck(
    bytes.length > 0 && bytes.length <= MAX_TRANSFER_BYTES && sha256(bytes) === expected,
    'Invalid catalog object',
  );
  signal.throwIfAborted();
  await mkdir(directory, { mode: 0o700, recursive: true });
  const entry = await lstat(directory, { bigint: true });
  wireCheck(entry.isDirectory(), 'Invalid catalog object directory');
  const parent = await open(directory, DIRECTORY_FLAGS);
  const staged = join(directory, '.catalog-' + randomUUID() + '.tmp');
  let stageIdentity: BigIntStats | undefined;
  try {
    const opened = await parent.stat({ bigint: true });
    wireCheck(sameFile(entry, opened), 'Catalog object directory changed');
    const owner = process.getuid?.();
    wireCheck(
      owner === undefined || (opened.uid === BigInt(owner) && (opened.mode & 0o022n) === 0n),
      'Catalog directory is not operator-owned',
    );
    const output = await open(staged, WRITE_FLAGS, 0o600);
    try {
      stageIdentity = await output.stat({ bigint: true });
      await output.writeFile(bytes, { signal });
      await output.sync();
    } finally {
      await output.close();
    }
    signal.throwIfAborted();
    const current = await lstat(staged, { bigint: true });
    wireCheck(current.isFile() && sameFile(stageIdentity, current), 'Catalog staging file changed');
    wireCheck(
      sameFile(opened, await lstat(directory, { bigint: true })),
      'Catalog object directory changed',
    );
    const target = join(directory, expected);
    try {
      await link(staged, target);
    } catch (cause) {
      if (!errorCode(cause, 'EEXIST')) throw cause;
      try {
        await readCatalogObject(directory, expected, signal);
      } catch (readFailure) {
        if (!(readFailure instanceof CatalogWireError) && !errorCode(readFailure, 'ENOENT'))
          throw readFailure;
        signal.throwIfAborted();
        wireCheck(
          sameFile(opened, await lstat(directory, { bigint: true })),
          'Catalog object directory changed',
        );
        await rename(staged, target);
      }
    }
    await parent.sync();
    const ownerDirectory = await open(dirname(directory), DIRECTORY_FLAGS);
    try {
      await ownerDirectory.sync();
    } finally {
      await ownerDirectory.close();
    }
  } finally {
    await retireStage(staged, stageIdentity);
    await parent.close();
  }
}
