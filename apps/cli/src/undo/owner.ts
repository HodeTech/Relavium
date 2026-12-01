import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, opendirSync, realpathSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { normalizeNodeFsIdentity } from '../engine/tool-host/fs-stage-inventory.js';
import { withOwnedStateClaim } from '../instructions/owned-state-claim.js';
import {
  appendStateFile,
  assertStateDirectory,
  instructionStateChild,
  instructionStateDirectory,
  readStateFile,
  syncStateDirectory,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

const OWNER = '.owner.json';
const CLAIM = '.claim';
const SWEEP_IMAGES = '.sweep-images';
const MAX_OWNER_BYTES = 2048;
export const UNDO_SESSION_LIST = '.sessions.ndjson';
export const UNDO_SESSION_SLOT = 37;
export const UNDO_SESSION_LIST_LIMIT = 8 * 1024 * 1024;

const OwnerSchema = z
  .object({
    version: z.literal(1),
    pid: z.number().int().positive().max(0x7fffffff),
    instance: z.string().uuid(),
    dev: z.string().regex(/^\d{1,20}$/u),
    ino: z.string().regex(/^[1-9]\d{0,19}$/u),
    workspaceIdentity: z.string().regex(/^[a-f0-9]{64}$/u),
    startedAt: z.number().int().safe().nonnegative(),
    ended: z.boolean(),
    retiringSince: z.number().int().safe().nonnegative().optional(),
    sweepStartedAt: z.number().int().safe().nonnegative().optional(),
    sweepDirectory: z
      .object({
        at: z.number().int().safe().nonnegative(),
        dev: z.string().regex(/^\d{1,20}$/u),
        ino: z.string().regex(/^[1-9]\d{0,19}$/u),
      })
      .strict()
      .optional(),
  })
  .strict();

type Owner = z.infer<typeof OwnerSchema>;

export interface UndoOwnership {
  readonly root: InstructionStateDirectory;
  readonly folder: InstructionStateDirectory;
  assert(): void;
  close(): void;
}

function unavailable(): Error {
  return new Error('The undo store is unavailable for this session.');
}

export function undoOwnerEnded(owner: Owner): boolean {
  if (owner.ended) return true;
  try {
    process.kill(owner.pid, 0);
    return false;
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ESRCH';
  }
}

export function readUndoOwner(folder: InstructionStateDirectory): Owner | undefined {
  return withStateFile(folder, OWNER, 'read', (file) => {
    const { bytes } = readStateFile(file, MAX_OWNER_BYTES);
    const owner = OwnerSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    const { dev, ino } = normalizeNodeFsIdentity(folder.stat);
    if (owner.dev !== dev.toString() || owner.ino !== ino.toString()) throw unavailable();
    return owner;
  });
}

function publishOwner(folder: InstructionStateDirectory, owner: Owner): void {
  const temp = `.owner.${randomUUID()}.tmp`;
  withStateFile(folder, temp, 'new', (file) => {
    appendStateFile(file, file.stat, [Buffer.from(JSON.stringify(owner), 'utf8')]);
  });
  assertStateDirectory(folder);
  renameSync(join(folder.path, temp), join(folder.path, OWNER));
  syncStateDirectory(folder);
}

/** Called under the root claim after a complete checked retention inventory. */
export function retireUndoOwner(folder: InstructionStateDirectory, lastWrite: number): void {
  const owner = readUndoOwner(folder);
  if (owner === undefined || !undoOwnerEnded(owner)) throw unavailable();
  if (owner.retiringSince === undefined)
    publishOwner(folder, { ...owner, ended: true, retiringSince: Math.trunc(lastWrite) });
}

/** Keep checked images in the same private session directory while a bounded inventory advances. */
export function undoSweepDirectory(
  folder: InstructionStateDirectory,
  startAt?: number,
): InstructionStateDirectory | undefined {
  const owner = readUndoOwner(folder);
  if (owner === undefined || !undoOwnerEnded(owner)) throw unavailable();
  const startedAt = owner.sweepStartedAt ?? startAt;
  if (owner.sweepDirectory === undefined && startedAt === undefined) return undefined;
  const existing = instructionStateChild(folder, SWEEP_IMAGES, false);
  if (owner.sweepDirectory !== undefined) {
    // After retirement an empty staged directory may already have been removed.
    if (existing === undefined && owner.retiringSince !== undefined) return undefined;
    if (existing === undefined) throw unavailable();
    const { dev, ino } = normalizeNodeFsIdentity(existing.stat);
    if (owner.sweepDirectory.dev !== dev.toString() || owner.sweepDirectory.ino !== ino.toString())
      throw unavailable();
    return existing;
  }
  if (startedAt === undefined) throw unavailable();
  if (owner.sweepStartedAt === undefined) {
    if (existing !== undefined) throw unavailable();
    publishOwner(folder, { ...owner, ended: true, sweepStartedAt: Math.trunc(startedAt) });
  }
  const created = existing ?? instructionStateChild(folder, SWEEP_IMAGES, true);
  if (created === undefined) throw unavailable();
  // A crash after mkdir can leave an empty checked directory before identity is
  // published. Images are moved only after this identity is recorded.
  assertStateDirectory(created);
  const pending = opendirSync(created.path);
  try {
    if (pending.readSync() !== null) throw unavailable();
  } finally {
    pending.closeSync();
  }
  assertStateDirectory(created);
  const { dev, ino } = normalizeNodeFsIdentity(created.stat);
  publishOwner(folder, {
    ...owner,
    ended: true,
    sweepStartedAt: Math.trunc(startedAt),
    sweepDirectory: { at: Math.trunc(startedAt), dev: dev.toString(), ino: ino.toString() },
  });
  return created;
}

function workspaceIdentity(workspace: string): string {
  const canonical = realpathSync.native(workspace);
  const stat = lstatSync(canonical, { bigint: true });
  if (!stat.isDirectory() || stat.ino === 0n) throw unavailable();
  return createHash('sha256')
    .update(
      JSON.stringify([
        canonical,
        stat.dev.toString(),
        stat.ino.toString(),
        stat.birthtimeNs.toString(),
      ]),
    )
    .digest('hex');
}

export function openUndoRoot(home: string, create: boolean): InstructionStateDirectory | undefined {
  const parent = instructionStateDirectory(home, create);
  if (parent === undefined) return undefined;
  const root = instructionStateChild(parent, 'undo-v1', false);
  if (root !== undefined || !create) return root;
  const created = instructionStateChild(parent, 'undo-v1', true);
  syncStateDirectory(parent);
  return created;
}

export function withUndoRootClaim<T>(
  root: InstructionStateDirectory,
  action: () => T,
  timeout?: number,
): T {
  return withOwnedStateClaim(root, CLAIM, action, timeout);
}

/** Allocate and transfer each session under the same root claim used by removal. */
export function claimUndoSession(
  home: string,
  workspace: string,
  sessionId: string,
  create: boolean,
): UndoOwnership | undefined {
  const session = z.string().uuid().parse(sessionId);
  const root = openUndoRoot(home, create);
  if (root === undefined) return undefined;
  const workspaceKey = workspaceIdentity(workspace);
  return withUndoRootClaim(root, () => {
    const existing = instructionStateChild(root, session, false);
    if (existing === undefined && !create) return undefined;
    if (existing === undefined) {
      // The bounded sweep can seek to a fixed UUID slot across clock budgets.
      withStateFile(root, UNDO_SESSION_LIST, 'append', (file) => {
        if (
          file.stat.size % BigInt(UNDO_SESSION_SLOT) !== 0n ||
          file.stat.size + BigInt(UNDO_SESSION_SLOT) > BigInt(UNDO_SESSION_LIST_LIMIT)
        )
          throw unavailable();
        appendStateFile(file, file.stat, [Buffer.from(`${session}\n`, 'utf8')]);
      });
    }
    const folder = existing ?? instructionStateChild(root, session, true);
    if (folder === undefined) throw unavailable();
    if (existing !== undefined) {
      const previous = readUndoOwner(folder);
      if (
        previous === undefined ||
        previous.retiringSince !== undefined ||
        previous.sweepStartedAt !== undefined ||
        previous.sweepDirectory !== undefined ||
        previous.workspaceIdentity !== workspaceKey ||
        !undoOwnerEnded(previous)
      )
        throw unavailable();
    } else {
      syncStateDirectory(root);
    }
    const { dev, ino } = normalizeNodeFsIdentity(folder.stat);
    const owner = OwnerSchema.parse({
      version: 1,
      pid: process.pid,
      instance: randomUUID(),
      dev: dev.toString(),
      ino: ino.toString(),
      workspaceIdentity: workspaceKey,
      startedAt: Date.now(),
      ended: false,
    });
    publishOwner(folder, owner);
    const assert = () => {
      assertStateDirectory(root);
      const observed = readUndoOwner(folder);
      if (
        observed === undefined ||
        observed.ended ||
        observed.pid !== owner.pid ||
        observed.instance !== owner.instance ||
        observed.workspaceIdentity !== owner.workspaceIdentity
      )
        throw unavailable();
    };
    return {
      root,
      folder,
      assert,
      close: () =>
        withUndoRootClaim(root, () => {
          assert();
          publishOwner(folder, { ...owner, ended: true });
        }),
    };
  });
}
