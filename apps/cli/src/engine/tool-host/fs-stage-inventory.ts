/** CLI-private reader and model-access floor for ADR-0125 staging ownership records. */
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, opendir, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';
import { HostDeniedError, throwIfAborted } from './errors.js';
import { foldPathComponent } from './fs-path-component.js';

export const SKILL_IMPORT_STAGE_PREFIX = '.relavium-skill-import-';

const MAX_RECORDS = 128;
/**
 * The nonce count a scan accepts: all that the entry bound (`MAX_RECORDS * 3 + 1` names, the lock file included)
 * can hold, one name per nonce; the native scan does the same. A producer pins without any claim, so a native
 * reservation can overshoot `MAX_RECORDS` by the pins that were in flight during one listing, a number with no
 * bound of its own that could be proven. Refusing at the first overshoot beyond a guessed slack would fail every
 * filesystem tool call with nothing supported to clear it; the entry bound is the limit that already exists.
 */
const MAX_SCAN_NONCES = MAX_RECORDS * 3;
const MAX_RECORD_BYTES = 16 * 1024;
const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const SCAN_MS = 2000;
/** Whole-scan attempts when a committed record vanishes mid-scan; the one SCAN_MS deadline bounds them all. */
/**
 * Whole scans a vanishing committed record may cost: the first plus the retries, all inside the same deadline.
 * Under heavy churn (many concurrent writers completing, each removing its record) a record can vanish in
 * several scans in a row; eight keeps that from refusing a tool call, and a record that keeps vanishing still
 * ends as the same fatal error.
 */
const SCAN_ATTEMPTS = 8;
const STAGE_PREFIX = '.relavium-fs-stage-v1.';
export const FS_PRIVATE_INDEX_PARENT = '.relavium-fs-private-v1';
const recordName = /^([a-f0-9]{32})\.(record|reserved|prepare)$/;
const MAGIC_V1 = Buffer.from('RVSTG001');
const MAGIC_V2 = Buffer.from('RVSTG002');

/** Closed binary protocol: header(24), nonce(32), owner, stage locator, 3 full identities(40 each). */
function parseRecord(bytes: Buffer, nonce: string, uid: bigint | undefined): readonly Identity[] {
  if (
    bytes.length < 176 ||
    !(
      (bytes.subarray(0, 8).equals(MAGIC_V1) && bytes[8] === 1) ||
      (bytes.subarray(0, 8).equals(MAGIC_V2) && bytes[8] === 2)
    ) ||
    bytes.subarray(9, 16).some((value) => value !== 0)
  )
    throw new FsStageInventoryError();
  const pid = bytes.readUInt32LE(16);
  const ownerLength = bytes.readUInt16LE(20);
  const pathLength = bytes.readUInt16LE(22);
  if (
    pid === 0 ||
    pid > 2147483647 ||
    ownerLength === 0 ||
    ownerLength > 184 ||
    pathLength === 0 ||
    pathLength > 4096 ||
    bytes.length !== 176 + ownerLength + pathLength ||
    bytes.subarray(24, 56).toString('ascii') !== nonce
  )
    throw new FsStageInventoryError();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const owner = decoder.decode(bytes.subarray(56, 56 + ownerLength));
  const stage = decoder.decode(bytes.subarray(56 + ownerLength, 56 + ownerLength + pathLength));
  if (
    (uid === undefined
      ? !/^S-1-(?:\d{1,10}-){1,15}\d{1,10}$/.test(owner)
      : owner !== String(uid)) ||
    !isAbsolute(stage) ||
    resolve(stage) !== stage ||
    basename(stage) !== `${STAGE_PREFIX}${pid}.${nonce}`
  )
    throw new FsStageInventoryError();
  const ids: Identity[] = [];
  for (let offset = 56 + ownerLength + pathLength; offset < bytes.length; offset += 40) {
    // Full native identities are retained in the record. Node uses only its independently proven witness.
    ids.push(
      normalizeNodeFsIdentity({
        dev: bytes.readBigUInt64LE(offset + 24),
        ino: bytes.readBigUInt64LE(offset + 32),
      }),
    );
  }
  return ids.slice(1);
}

type Identity = { readonly dev: bigint; readonly ino: bigint };
/** Normalize only the Windows libuv signed-inode representation at the host boundary. */
export function normalizeNodeFsIdentity(
  identity: Identity,
  platform: NodeJS.Platform = process.platform,
): Identity {
  if (platform !== 'win32') return identity;
  if (
    identity.dev < 0n ||
    identity.dev > 0xffff_ffffn ||
    identity.ino < -(1n << 63n) ||
    identity.ino > (1n << 64n) - 1n
  )
    throw new FsStageInventoryError();
  return { dev: identity.dev, ino: BigInt.asUintN(64, identity.ino) };
}
export interface FsStageInventory {
  assertPath(path: string): void;
  assertIdentity(identity: Identity): void;
  assertReadIdentity(path: string, identity: Identity): Promise<void>;
}
export class FsStageInventoryError extends HostDeniedError {
  constructor(message = 'filesystem staging inventory is unavailable or unsafe') {
    super(message);
  }
}
/** Internal signal: a committed `.record` disappeared between the directory read and its inspection. */
class RecordVanished extends Error {
  constructor() {
    super('a committed staging record vanished during the inventory scan');
  }
}
function code(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}
function tick(start: number, signal: AbortSignalLike | undefined): void {
  throwIfAborted(signal, 'filesystem staging inventory scan was aborted');
  if (performance.now() - start > SCAN_MS) throw new FsStageInventoryError();
}
async function nameIsAbsent(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return false;
  } catch (error) {
    return code(error) === 'ENOENT';
  }
}
function same(a: Identity, b: Identity): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

/** An uncommitted entry (or the lock) over its bytes bound; only a `.prepare` may hold bytes, and only up to it. */
function uncommittedOverBound(size: bigint, total: number, prepare: boolean): boolean {
  return size > BigInt(MAX_RECORD_BYTES) || total > MAX_SCAN_BYTES || (!prepare && size !== 0n);
}
/** A committed record whose read ended over its bounds or short of its stat size. */
function readOverBound(bytesRead: number, total: number, size: bigint): boolean {
  return bytesRead > MAX_RECORD_BYTES || total > MAX_SCAN_BYTES || BigInt(bytesRead) !== size;
}
/** The identities a committed record pins; nothing for any other entry. */
function recordedIdentities(
  match: RegExpExecArray | null,
  bytes: Buffer,
  uid: bigint | undefined,
): readonly Identity[] {
  return match?.[2] === 'record' && match[1] ? parseRecord(bytes, match[1], uid) : [];
}

type OpenedVerdict = 'intact' | 'unlinked' | 'suspect' | 'changed';
/**
 * Judge a freshly opened entry against the `lstat` that selected it. A different file than the one looked at is a
 * changed index, whatever the name says afterwards. The same file at link count zero was unlinked under the scan:
 * the held file's link count only goes down, so it is exact proof, and unlike a lookup of the name it also holds in
 * the instant where `unlink` has lowered the count but the name still resolves (seen on Linux). Anything else that
 * fails the checks is `suspect`: it counts as vanished only when the name is really absent now.
 */
function judgeOpened(
  observed: BigIntStats,
  before: BigIntStats,
  transient: boolean,
  privateOwner: boolean,
): OpenedVerdict {
  if (!same(observed, before)) return 'changed';
  if (before.nlink === 0n) return 'unlinked';
  const intact =
    before.isFile() &&
    before.nlink === 1n &&
    privateOwner &&
    (transient || observed.ctimeNs === before.ctimeNs);
  return intact ? 'intact' : 'suspect';
}
/**
 * Judge a committed record after it was read: still the same private file, or being unlinked (the whole scan runs
 * again), or changed. A record unlinked between the two stats and the final `lstat` reads link count zero on one
 * of them; the name then has to still be the same file, because a different file under it is a changed index, not
 * a record that vanished.
 */
function judgeRead(
  before: BigIntStats,
  after: BigIntStats,
  current: BigIntStats,
  privateOwner: boolean,
): 'intact' | 'unlinked' | 'changed' {
  if (after.nlink === 0n || current.nlink === 0n)
    return same(before, current) ? 'unlinked' : 'changed';
  const unchanged =
    same(before, after) &&
    same(before, current) &&
    after.nlink === 1n &&
    current.nlink === 1n &&
    privateOwner &&
    before.ctimeNs === current.ctimeNs &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs;
  return unchanged ? 'intact' : 'changed';
}

async function requireLegacyAbsent(
  requestedHome: string,
  home: string,
  homeInfo: Identity,
  start: number,
  signal: AbortSignalLike | undefined,
): Promise<void> {
  const parent = join(home, '.relavium');
  const verifyHome = async (): Promise<void> => {
    tick(start, signal);
    if (
      !same(homeInfo, await stat(requestedHome, { bigint: true })) ||
      (await realpath(requestedHome)) !== home
    )
      throw new FsStageInventoryError();
  };
  let parentInfo: BigIntStats;
  try {
    tick(start, signal);
    parentInfo = await lstat(parent, { bigint: true });
  } catch (error) {
    if (code(error) !== 'ENOENT') throw error;
    await verifyHome();
    try {
      await lstat(parent);
      throw new FsStageInventoryError();
    } catch (error_) {
      if (code(error_) !== 'ENOENT') throw error_;
    }
    await verifyHome();
    return;
  }
  if (
    !parentInfo.isDirectory() ||
    parentInfo.isSymbolicLink() ||
    (await realpath(parent)) !== parent
  )
    throw new FsStageInventoryError();
  async function verifyParent(): Promise<void> {
    const current = await lstat(parent, { bigint: true });
    if (
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      !same(parentInfo, current) ||
      (await realpath(parent)) !== parent
    )
      throw new FsStageInventoryError();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    tick(start, signal);
    try {
      await lstat(join(parent, 'fs-staging-v1'));
      throw new FsStageInventoryError('filesystem staging operator recovery required');
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error;
    }
    await verifyHome();
    await verifyParent();
  }
}

/** Capture one bounded inventory per model operation; subsequent identity checks are constant-time. */
export async function captureFsStageInventory(
  operatorHomeDir: string,
  signal?: AbortSignalLike,
): Promise<FsStageInventory> {
  const start = performance.now();
  const identities = new Set<string>();
  const privateRoots: string[][] = [];
  const pathParts = (path: string): string[] =>
    resolve(path)
      .split(sep)
      .map((part) => (process.platform === 'win32' ? foldPathComponent(part) : part));
  const protectIdentity = (identity: Identity): void => {
    const normalized = normalizeNodeFsIdentity(identity);
    identities.add(`${normalized.dev}:${normalized.ino}`);
  };
  const assertIdentity = (identity: Identity): void => {
    const normalized = normalizeNodeFsIdentity(identity);
    if (identities.has(`${normalized.dev}:${normalized.ino}`)) throw new FsStageInventoryError();
  };
  const captured = (): FsStageInventory =>
    Object.freeze({
      assertPath(path: string): void {
        const parts = pathParts(path);
        if (privateRoots.some((root) => root.every((part, index) => parts[index] === part)))
          throw new FsStageInventoryError();
      },
      assertIdentity,
      async assertReadIdentity(path: string, identity: Identity): Promise<void> {
        assertIdentity(identity);
        // A shared parent may permit renaming the directory, while its private mode or ACL
        // still protects the leaf name. The record precedes all payload bytes. Check a fresh
        // inventory for that leaf after opening and measuring the descriptor to catch new pins.
        if (foldPathComponent(basename(path)) === 'payload') {
          const current = await captureFsStageInventory(operatorHomeDir, signal);
          current.assertIdentity(identity);
        }
      },
    });
  try {
    tick(start, signal);
    if (!isAbsolute(operatorHomeDir)) throw new FsStageInventoryError();
    const requestedHome = resolve(operatorHomeDir);
    tick(start, signal);
    const homeInfo = await stat(requestedHome, { bigint: true });
    if (!homeInfo.isDirectory()) throw new FsStageInventoryError();
    tick(start, signal);
    const home = await realpath(requestedHome);
    const requestedParent = join(requestedHome, FS_PRIVATE_INDEX_PARENT);
    const requestedIndex = join(requestedParent, 'fs-staging-v1');
    privateRoots.push(
      pathParts(requestedParent),
      pathParts(join(home, FS_PRIVATE_INDEX_PARENT)),
      pathParts(join(requestedHome, '.relavium', 'fs-staging-v1')),
      pathParts(join(home, '.relavium', 'fs-staging-v1')),
    );
    await requireLegacyAbsent(requestedHome, home, homeInfo, start, signal);
    const windows = process.platform === 'win32';
    if (!windows && typeof process.geteuid !== 'function') throw new FsStageInventoryError();
    const uid = !windows && process.geteuid ? BigInt(process.geteuid()) : undefined;
    const privatePolicy = (info: { readonly uid: bigint; readonly mode: bigint }): boolean =>
      windows || (info.uid === uid && (info.mode & 0o077n) === 0n);
    async function verifyAbsentIndex(): Promise<void> {
      tick(start, signal);
      try {
        const parentInfo = await lstat(requestedParent, { bigint: true });
        if (
          !parentInfo.isDirectory() ||
          parentInfo.isSymbolicLink() ||
          !privatePolicy(parentInfo) ||
          (await realpath(requestedParent)) !== join(home, FS_PRIVATE_INDEX_PARENT)
        )
          throw new FsStageInventoryError();
        protectIdentity(parentInfo);
      } catch (parentError) {
        if (code(parentError) !== 'ENOENT') throw parentError;
      }
      const currentHome = await stat(requestedHome, { bigint: true });
      if (
        !same(homeInfo, currentHome) ||
        !currentHome.isDirectory() ||
        (await realpath(requestedHome)) !== home
      )
        throw new FsStageInventoryError();
    }
    async function scanIndex(): Promise<FsStageInventory> {
      // Each attempt is one coherent snapshot: nothing a previous, abandoned attempt pinned may survive into it.
      identities.clear();
      let indexInfo;
      try {
        tick(start, signal);
        indexInfo = await lstat(requestedIndex, { bigint: true });
      } catch (error) {
        if (code(error) === 'ENOENT') {
          await verifyAbsentIndex();
          return captured();
        }
        throw error;
      }
      // Windows follows ADR-0050's explicit operator-home ACL trust boundary. Native
      // placement proves its private ACL; Node mode bits are never ACL evidence.
      tick(start, signal);
      const parent = join(home, FS_PRIVATE_INDEX_PARENT);
      const index = join(parent, 'fs-staging-v1');
      tick(start, signal);
      const parentInfo = await lstat(parent, { bigint: true });
      if (
        !parentInfo.isDirectory() ||
        parentInfo.isSymbolicLink() ||
        !privatePolicy(parentInfo) ||
        !indexInfo.isDirectory() ||
        indexInfo.isSymbolicLink() ||
        !privatePolicy(indexInfo) ||
        (await realpath(index)) !== index
      )
        throw new FsStageInventoryError();
      protectIdentity(parentInfo);
      protectIdentity(indexInfo);
      tick(start, signal);
      const directory = await opendir(index);
      const nonces = new Set<string>();
      let count = 0;
      let total = 0;
      async function captureEntry(entry: import('node:fs').Dirent): Promise<void> {
        tick(start, signal);
        const match = recordName.exec(entry.name);
        if (
          ++count > MAX_RECORDS * 3 + 1 ||
          !entry.isFile() ||
          (entry.name !== 'inventory.lock' && !match)
        )
          throw new FsStageInventoryError();
        const transient = match?.[2] === 'reserved' || match?.[2] === 'prepare';
        if (match?.[1]) nonces.add(match[1]);
        if (nonces.size > MAX_SCAN_NONCES) throw new FsStageInventoryError();
        const path = join(index, entry.name);
        let observed;
        try {
          tick(start, signal);
          observed = await lstat(path, { bigint: true });
        } catch (error) {
          if (
            code(error) === 'ENOENT' &&
            (entry.name.endsWith('.reserved') || entry.name.endsWith('.prepare'))
          )
            return;
          if (code(error) === 'ENOENT' && match?.[2] === 'record') throw new RecordVanished();
          throw error;
        }
        if (observed.nlink === 0n) {
          // `lstat` can still succeed for an entry in the middle of being unlinked (seen on macOS): its link
          // count is already zero. That is a vanished entry, not a changed index.
          if (transient) return;
          if (match?.[2] === 'record') throw new RecordVanished();
        }
        if (
          !observed.isFile() ||
          observed.isSymbolicLink() ||
          observed.nlink !== 1n ||
          !privatePolicy(observed) ||
          observed.size > BigInt(MAX_RECORD_BYTES)
        )
          throw new FsStageInventoryError();
        let handle;
        try {
          tick(start, signal);
          handle = await open(
            path,
            constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK,
          );
        } catch (error) {
          if (transient && code(error) === 'ENOENT') return;
          if (code(error) === 'ENOENT' && match?.[2] === 'record') throw new RecordVanished();
          throw error;
        }
        async function inspectOpened(
          opened: Awaited<ReturnType<typeof open>>,
          observedEntry: BigIntStats,
        ): Promise<void> {
          tick(start, signal);
          const before = await opened.stat({ bigint: true });
          const verdict = judgeOpened(observedEntry, before, transient, privatePolicy(before));
          // A producer's pin removes its `.reserved` and renames its `.prepare` without any claim this
          // reader could hold, and a completing write removes its `.record`: the file we just opened can
          // be unlinked under us, which reads like a changed index (see `judgeOpened`). An uncommitted entry
          // that is gone is skipped (as one that vanished before the open), a committed record runs the whole
          // scan again, and a file that is still there and fails a check stays fatal.
          if (verdict === 'changed' || (verdict === 'suspect' && !(await nameIsAbsent(path))))
            throw new FsStageInventoryError();
          if (verdict !== 'intact') {
            if (transient) return;
            if (match?.[2] === 'record') throw new RecordVanished();
            throw new FsStageInventoryError();
          }
          protectIdentity(before);
          if (transient || entry.name === 'inventory.lock') {
            total += Number(before.size);
            if (uncommittedOverBound(before.size, total, match?.[2] === 'prepare'))
              throw new FsStageInventoryError();
            return;
          }
          tick(start, signal);
          const bytes = Buffer.alloc(MAX_RECORD_BYTES + 1);
          tick(start, signal);
          const { bytesRead } = await opened.read(bytes, 0, bytes.length, 0);
          total += bytesRead;
          if (readOverBound(bytesRead, total, before.size)) throw new FsStageInventoryError();
          tick(start, signal);
          const after = await opened.stat({ bigint: true });
          tick(start, signal);
          const current = await lstat(path, { bigint: true }).catch((error: unknown) => {
            // Only a committed `.record` reaches this point (reservations/prepares/the lock returned above).
            throw code(error) === 'ENOENT' ? new RecordVanished() : error;
          });
          const read = judgeRead(before, after, current, privatePolicy(current));
          if (read === 'unlinked') throw new RecordVanished();
          if (read === 'changed') throw new FsStageInventoryError();
          for (const pinned of recordedIdentities(match, bytes.subarray(0, bytesRead), uid))
            protectIdentity(pinned);
          // .prepare is a bounded private, uncommitted record. Its producer cannot write payload yet.
        }
        try {
          await inspectOpened(handle, observed);
        } finally {
          await handle.close();
        }
      }
      for await (const entry of directory) await captureEntry(entry);
      tick(start, signal);
      const final = await lstat(index, { bigint: true });
      tick(start, signal);
      const finalParent = await lstat(parent, { bigint: true });
      tick(start, signal);
      const finalHome = await stat(requestedHome, { bigint: true });
      if (
        !same(homeInfo, finalHome) ||
        !finalHome.isDirectory() ||
        (await realpath(requestedHome)) !== home ||
        !same(indexInfo, final) ||
        !final.isDirectory() ||
        !privatePolicy(final) ||
        !same(parentInfo, finalParent) ||
        !finalParent.isDirectory() ||
        !privatePolicy(finalParent)
      )
        throw new FsStageInventoryError();
      return captured();
    }
    // A committed record can legitimately vanish mid-scan (a concurrent write completing removes it). Skipping it
    // would leave a snapshot that never saw that record's pins, so the WHOLE scan runs again, a few times at most
    // and inside the same deadline. A record that keeps vanishing ends as the same fatal error it always was.
    for (let attempt = 1; ; attempt++) {
      try {
        return await scanIndex();
      } catch (error) {
        if (!(error instanceof RecordVanished) || attempt >= SCAN_ATTEMPTS) throw error;
      }
    }
  } catch (error) {
    throwIfAborted(signal, 'filesystem staging inventory scan was aborted');
    if (error instanceof FsStageInventoryError) throw error;
    throw new FsStageInventoryError();
  }
}
