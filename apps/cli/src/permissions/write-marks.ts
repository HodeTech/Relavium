import { createHmac, randomUUID } from 'node:crypto';
import { renameSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { z } from 'zod';

import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import {
  appendStateFile,
  assertStateDirectory,
  instructionStateDirectory,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { HEX_DIGEST, ISO_TIME, readRegularFile, sameDigest, statState } from './file-state.js';

/** Shared command write marks and native publication records (ADRs 0138 and 0160). */
/** The file's name beside the grants file. */
export const COMMAND_WRITE_MARKS_FILE = 'command-write-marks.json';

/** The bounds: roots kept (the oldest mark is dropped past them) and the size a file may have to be read. */
export const WRITE_MARK_LIMITS = Object.freeze({ roots: 256, bytes: 64 * 1024 });

const MARK_TAG = 'relavium/command-grants/write-mark/v1';

const MarkSchema = z
  .object({
    root: z.string().regex(HEX_DIGEST),
    at: z.string().regex(ISO_TIME),
    /** HMAC over the root and the time under the installation key: see {@link markMac}. */
    mac: z.string().regex(HEX_DIGEST),
  })
  .strict();

const MarksFileSchema = z
  .object({
    v: z.literal(1),
    marks: z.array(MarkSchema).max(WRITE_MARK_LIMITS.roots),
    /**
     * When a write was applied while the keychain was unavailable, so no root digest or MAC could be made. Unauthenticated on purpose:
     * it only ever makes a grant stricter (every grant older than it asks, whatever its root), so forging it gains nothing.
     */
    unkeyed: z.string().regex(ISO_TIME).optional(),
  })
  .strict();

const PENDING_LIMIT = 256;
const PENDING_BYTES = 128 * 1024;
const pendingBase = {
  id: z.string().uuid(),
  pid: z.number().int().positive().max(0x7fffffff),
  at: z.string().regex(ISO_TIME),
};
const PublicationSchema = z.discriminatedUnion('kind', [
  z.object({ ...pendingBase, kind: z.literal('global') }).strict(),
  z
    .object({
      ...pendingBase,
      kind: z.literal('project'),
      root: z.string().regex(HEX_DIGEST),
      mac: z.string().regex(HEX_DIGEST),
    })
    .strict(),
]);
const PendingMarksSchema = MarksFileSchema.extend({
  v: z.literal(2),
  pending: z.array(PublicationSchema).min(1).max(PENDING_LIMIT),
}).strict();

type Publication = z.infer<typeof PublicationSchema>;
type ProjectPublication = Extract<Publication, { kind: 'project' }>;
type Mark = z.infer<typeof MarkSchema>;
type RawMarks = {
  readonly marks: readonly Mark[];
  readonly unkeyed?: string;
  readonly pending: readonly Publication[];
};

export interface WriteMark extends Mark {
  readonly ms: number;
}

export type WriteMarks =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable'; readonly why: string }
  | {
      readonly kind: 'ready';
      readonly marks: readonly WriteMark[];
      readonly unkeyedMs?: number;
      readonly pending?: readonly Publication[];
    };

const EMPTY: RawMarks = { marks: [], pending: [] };
let syncedOperatorState: InstructionStateDirectory | undefined;

export function checkPermissionState(fd: number, path: string): void {
  checkedPermissionStateSync()?.(fd, path, false);
}

function unreadable(why: string): Extract<WriteMarks, { kind: 'unreadable' }> {
  return { kind: 'unreadable', why };
}

/** Read one immutable snapshot, including marks and pending state. */
function parseMarksFile(
  path: string,
): Exclude<WriteMarks, { kind: 'ready' }> | { kind: 'parsed'; raw: RawMarks } {
  const read = readRegularFile(path, PENDING_BYTES, checkPermissionState);
  if (read.kind === 'absent') return read;
  if (read.kind === 'refused') return unreadable(read.why);
  let json: unknown;
  try {
    json = JSON.parse(read.text);
  } catch {
    return unreadable(
      read.bytes > WRITE_MARK_LIMITS.bytes
        ? 'it is larger than the size bound'
        : 'it does not parse',
    );
  }
  const old = MarksFileSchema.safeParse(json);
  const current = old.success ? undefined : PendingMarksSchema.safeParse(json);
  const data = old.success ? old.data : current?.data;
  if (data === undefined) return unreadable('it is not a write-mark file');
  if (data.v === 1 && read.bytes > WRITE_MARK_LIMITS.bytes)
    return unreadable('it is larger than the size bound');
  const pending = data.v === 2 ? data.pending : [];
  if (data.v === 2 && !read.privateFile) return unreadable('it is not a private regular file');
  if (
    data.marks.some(({ at }) => !Number.isFinite(Date.parse(at))) ||
    (data.unkeyed !== undefined && !Number.isFinite(Date.parse(data.unkeyed))) ||
    pending.some(({ at }) => !Number.isFinite(Date.parse(at))) ||
    new Set(pending.map(({ id }) => id)).size !== pending.length
  )
    return unreadable('a permission record is invalid');
  return {
    kind: 'parsed',
    raw: {
      marks: data.marks,
      pending,
      ...(data.unkeyed === undefined ? {} : { unkeyed: data.unkeyed }),
    },
  };
}

function publicationMac(key: Buffer, record: Omit<ProjectPublication, 'mac'>): string {
  return createHmac('sha256', key)
    .update(
      [
        'relavium/command-grants/publication/v2',
        record.kind,
        record.id,
        record.root,
        record.pid,
        record.at,
      ].join('\0'),
    )
    .digest('hex');
}

function authenticated(pending: readonly Publication[], key: Buffer | undefined): boolean {
  return pending.every(
    (row) =>
      row.kind === 'global' || (key !== undefined && sameDigest(row.mac, publicationMac(key, row))),
  );
}

/** HMAC-SHA256 over the tag, the root digest and the time, NUL-separated. */
export function markMac(key: Buffer, root: string, at: string): string {
  return createHmac('sha256', key).update(`${MARK_TAG}\0${root}\0${at}`).digest('hex');
}

/**
 * Read the marks. An entry whose MAC does not verify is dropped (it was minted without this key, or under an overwritten one): a
 * dropped mark can only make a grant look fresher than a forged mark would, and a forger can already edit the grants file. A file
 * that cannot be read or does not have exactly the shape is `unreadable`, never "no marks": the reader then treats every
 * remembered command's file-change status as unavailable.
 */
export function readWriteMarks(path: string, key: Buffer | undefined): WriteMarks {
  const file = parseMarksFile(path);
  if (file.kind !== 'parsed') return file;
  if (!authenticated(file.raw.pending, key))
    return unreadable('a pending file change cannot be verified');
  const marks: WriteMark[] = [];
  for (const mark of file.raw.marks) {
    if (key === undefined || !sameDigest(mark.mac, markMac(key, mark.root, mark.at))) continue;
    marks.push({ ...mark, ms: Date.parse(mark.at) });
  }
  return {
    kind: 'ready',
    marks,
    ...(file.raw.pending.length === 0 ? {} : { pending: file.raw.pending }),
    ...(file.raw.unkeyed === undefined ? {} : { unkeyedMs: Date.parse(file.raw.unkeyed) }),
  };
}

/** The latest time a write was recorded for `root`, in milliseconds; `undefined` when none was. */
export function latestWriteMark(
  marks: WriteMark[] | readonly WriteMark[],
  root: string,
): number | undefined {
  let latest: number | undefined;
  for (const mark of marks) {
    if (!sameDigest(mark.root, root)) continue;
    if (latest === undefined || mark.ms > latest) latest = mark.ms;
  }
  return latest;
}

export type RecordWriteMarkResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'unreadable' | 'unwritable' };

/** All current writers, including ordinary writes, share the same checked coordinator. */
export function withWriteMarkClaim<T>(
  path: string,
  run: (folder: InstructionStateDirectory) => T,
): T {
  const folder = permissionStateDirectory(path, true);
  if (folder === undefined) throw new Error('The permission state directory is unavailable.');
  syncedOperatorState = folder;
  return withOwnedStateClaim(
    folder,
    '.command-write-claim',
    () => run(folder),
    undefined,
    checkPermissionState,
  );
}

export function permissionStateDirectory(
  path: string,
  create: boolean,
): InstructionStateDirectory | undefined {
  return instructionStateDirectory(
    dirname(dirname(path)),
    create,
    syncedOperatorState,
    true,
    process.platform === 'darwin' ? checkPermissionState : undefined,
    true,
  );
}

function markApplied(
  raw: RawMarks,
  identity: { key: Buffer; root: string } | undefined,
  when: Date,
): RawMarks {
  if (identity === undefined) {
    const ms = Math.max(raw.unkeyed === undefined ? 0 : Date.parse(raw.unkeyed), when.getTime());
    return { ...raw, unkeyed: new Date(ms).toISOString() };
  }
  const { key, root } = identity;
  let ms = when.getTime();
  for (const mark of raw.marks) {
    if (sameDigest(mark.root, root) && sameDigest(mark.mac, markMac(key, root, mark.at)))
      ms = Math.max(ms, Date.parse(mark.at));
  }
  const at = new Date(ms).toISOString();
  const others = raw.marks
    .filter((mark) => !sameDigest(mark.root, root))
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))
    .slice(0, WRITE_MARK_LIMITS.roots - 1);
  return { ...raw, marks: [{ root, at, mac: markMac(key, root, at) }, ...others] };
}

export function recordWriteMark(
  path: string,
  key: Buffer,
  root: string,
  when: Date,
): RecordWriteMarkResult {
  return recordWriteMarkUsing(
    path,
    () => ({ key, root }),
    () => when,
  );
}

type MarkIdentity = { key: Buffer; root: string };

export function recordWriteMarkUsing(
  path: string,
  resolveIdentity: () => MarkIdentity | 'absent' | undefined,
  now: () => Date,
): RecordWriteMarkResult {
  // Preserve the legacy diagnostic without trying to allocate a claim for a refused file.
  if (parseMarksFile(path).kind === 'unreadable') return { ok: false, reason: 'unreadable' };
  try {
    return withWriteMarkClaim(path, (folder) => {
      const file = parseMarksFile(path);
      if (file.kind === 'unreadable') return { ok: false, reason: 'unreadable' };
      const raw = file.kind === 'parsed' ? file.raw : EMPTY;
      const identity = resolveIdentity();
      if (identity === 'absent') return { ok: true };
      publishMarks(folder, path, markApplied(raw, identity, now()), raw.pending.length > 0);
      return { ok: true };
    });
  } catch {
    return { ok: false, reason: 'unwritable' };
  }
}

export type FinishWritePublication = (changed: boolean) => boolean;

export function beginWritePublication(
  path: string,
  resolveIdentity: () => MarkIdentity | undefined,
  now: () => Date,
): FinishWritePublication | undefined {
  try {
    const acquired = withWriteMarkClaim(path, (folder) => {
      const file = parseMarksFile(path);
      if (file.kind === 'unreadable') return undefined;
      let raw = file.kind === 'parsed' ? file.raw : EMPTY;
      const identity = resolveIdentity();
      if (identity !== undefined && !authenticated(raw.pending, identity.key)) return undefined;
      const at = now();
      if (raw.pending.length >= PENDING_LIMIT) {
        const finished = raw.pending.find(
          (row) => authenticated([row], identity?.key) && ownerExited(row),
        );
        if (finished === undefined) return undefined;
        const recovered =
          finished.kind === 'project' && identity !== undefined
            ? { key: identity.key, root: finished.root }
            : undefined;
        raw = markApplied(
          { ...raw, pending: raw.pending.filter(({ id }) => id !== finished.id) },
          recovered,
          at,
        );
      }
      const base = { id: randomUUID(), pid: process.pid, at: at.toISOString() };
      const project =
        identity === undefined
          ? undefined
          : { ...base, kind: 'project' as const, root: identity.root };
      const record: Publication =
        project === undefined || identity === undefined
          ? { ...base, kind: 'global' }
          : { ...project, mac: publicationMac(identity.key, project) };
      publishMarks(folder, path, { ...raw, pending: [...raw.pending, record] }, true);
      return record;
    });
    if (acquired === undefined) return undefined;
    const record = acquired;
    return (changed) => {
      try {
        return withWriteMarkClaim(path, (folder) => {
          const file = parseMarksFile(path);
          if (file.kind !== 'parsed') return false;
          const held = file.raw.pending.find(({ id }) => id === record.id);
          if (
            held === undefined ||
            held.pid !== record.pid ||
            held.at !== record.at ||
            held.kind !== record.kind ||
            (held.kind === 'project' &&
              (record.kind !== 'project' ||
                !sameDigest(held.mac, record.mac) ||
                !sameDigest(held.root, record.root)))
          )
            return false;
          const raw = {
            ...file.raw,
            pending: file.raw.pending.filter(({ id }) => id !== record.id),
          };
          const current = changed && record.kind === 'project' ? resolveIdentity() : undefined;
          const identity =
            record.kind === 'project' &&
            current !== undefined &&
            sameDigest(current.root, record.root)
              ? current
              : undefined;
          publishMarks(folder, path, changed ? markApplied(raw, identity, now()) : raw, true);
          return true;
        });
      } catch {
        return false;
      }
    };
  } catch {
    return undefined;
  }
}

function ownerExited({ pid }: Publication): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH';
  }
}

export function publicationAffects(record: Publication, root: string): boolean {
  return record.kind === 'global' || sameDigest(record.root, root);
}

export function publicationNeedsRecovery(record: Publication, root: string): boolean {
  return publicationAffects(record, root) && ownerExited(record);
}

/** Called under the writer claim with the freshest key available. */
export function recoverWritePublications(
  folder: InstructionStateDirectory,
  path: string,
  key: Buffer | undefined,
  root: string,
  changedAt: Date,
): void {
  const file = parseMarksFile(path);
  if (file.kind !== 'parsed' || !authenticated(file.raw.pending, key)) return;
  const finished = file.raw.pending.filter(
    (row) => publicationAffects(row, root) && ownerExited(row),
  );
  if (finished.length === 0) return;
  const retired = new Set(finished.map(({ id }) => id));
  let next = { ...file.raw, pending: file.raw.pending.filter(({ id }) => !retired.has(id)) };
  for (const row of finished) {
    const identity =
      row.kind === 'project' && key !== undefined ? { key, root: row.root } : undefined;
    const marked = markApplied(next, identity, changedAt);
    next = { ...marked, pending: next.pending };
  }
  publishMarks(folder, path, next, true);
}

export function canResetWriteMarks(path: string): boolean {
  const file = parseMarksFile(path);
  return file.kind !== 'parsed' || file.raw.pending.every(ownerExited);
}

function publishMarks(
  folder: InstructionStateDirectory,
  path: string,
  raw: RawMarks,
  durable: boolean,
): void {
  const files =
    raw.pending.length === 0
      ? { v: 1, marks: raw.marks, unkeyed: raw.unkeyed }
      : { v: 2, marks: raw.marks, unkeyed: raw.unkeyed, pending: raw.pending };
  const bytes = Buffer.from(`${JSON.stringify(files)}\n`, 'utf8');
  if (bytes.length > (raw.pending.length === 0 ? WRITE_MARK_LIMITS.bytes : PENDING_BYTES))
    throw new Error('The permission state exceeds its size bound.');
  const name = basename(path);
  const sibling = `.${name}.${randomUUID()}.tmp`;
  const tempPath = join(folder.path, sibling);
  const sync = checkedPermissionStateSync();
  const flush = sync === undefined ? undefined : (fd: number, path: string) => sync(fd, path, true);
  try {
    if (sync !== undefined) syncStateDirectory(folder, checkPermissionState);
    withStateFile(folder, sibling, 'new', (file) => {
      sync?.(file.fd, file.path, false);
      appendStateFile(file, file.stat, [bytes], durable ? (flush ?? true) : false);
    });
    assertStateDirectory(folder);
    renameSync(tempPath, join(folder.path, name));
    if (durable) syncStateDirectory(folder, flush);
  } catch (error) {
    removeQuietly(tempPath);
    throw error;
  }
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Already gone, or not ours to remove: the caller is already reporting a failure.
  }
}

/** Remove the mark file (the recovery `revoke --all` offers); `false` only when it exists and could not be removed. */
export function removeWriteMarks(path: string): boolean {
  if (statState(path) === undefined) return true;
  try {
    unlinkSync(path);
    return true;
  } catch {
    return statState(path) === undefined;
  }
}
