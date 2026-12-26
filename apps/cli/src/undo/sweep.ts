import { incident } from '../diagnostics/source.js';
import { randomUUID } from 'node:crypto';
import { lstatSync, opendirSync, readSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setImmediate as yieldToLoop } from 'node:timers/promises';

import { z } from 'zod';

import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  readStateFile,
  withStateFile,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';
import { OwnedStateBusyError } from '../instructions/owned-state-claim.js';
import { publishUndoCharges, readUndoCharges } from './capacity.js';
import {
  openUndoRoot,
  readUndoOwner,
  retireUndoOwner,
  undoOwnerEnded,
  undoSweepDirectory,
  UNDO_SESSION_LIST,
  UNDO_SESSION_LIST_LIMIT,
  UNDO_SESSION_SLOT,
  withUndoRootClaim,
} from './owner.js';

const CURSOR = '.sweep-cursor';
const SESSION = z.string().uuid();
const SAFE_NAME =
  /^(?:\.owner\.json|index\.ndjson|[1-9]\d{0,8}\.pre(?:\.tmp)?|\.owner\.[0-9a-f-]{36}\.tmp)$/u;
const DAY = 86_400_000;
const started = new Set<string>();
const completed = new Map<string, 'complete' | 'incomplete'>();

function readCursor(root: InstructionStateDirectory): number {
  return (
    withStateFile(root, CURSOR, 'read', (file) => {
      const value = Buffer.from(readStateFile(file, 16).bytes).toString('ascii');
      if (!/^\d{1,8}$/u.test(value)) throw new Error('Invalid undo sweep cursor.');
      return Number(value);
    }) ?? 0
  );
}

function saveCursor(root: InstructionStateDirectory, next: number): void {
  const tmp = `.sweep.${randomUUID()}.tmp`;
  withStateFile(root, tmp, 'new', (file) => {
    appendStateFile(file, file.stat, [Buffer.from(String(next), 'ascii')]);
  });
  renameSync(join(root.path, tmp), join(root.path, CURSOR));
}

function checkEnded(root: InstructionStateDirectory, id: string) {
  const folder = instructionStateChild(root, id, false);
  if (folder === undefined) return undefined;
  const owner = readUndoOwner(folder);
  if (owner === undefined || !undoOwnerEnded(owner)) return undefined;
  const path = join(folder.path, 'index.ndjson');
  const last = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (last !== undefined) assertStateFilePath(folder, path, last);
  return {
    folder,
    at:
      owner.retiringSince ??
      owner.sweepDirectory?.at ??
      owner.sweepStartedAt ??
      (last === undefined ? owner.startedAt : Number(last.mtimeMs)),
    retiring:
      owner.retiringSince !== undefined ||
      owner.sweepDirectory !== undefined ||
      owner.sweepStartedAt !== undefined,
  };
}

type NameBudget = { names: number; failed: boolean };
type OwnedFile = { path: string; stat: ReturnType<typeof assertStateFilePath> };
type SweepCandidate = { id: string; at: number };

function scanSessions(
  root: InstructionStateDirectory,
  deadline: number,
  remaining: number,
  budget: NameBudget,
  candidates: SweepCandidate[],
): { visited: number; slots: number } {
  return withUndoRootClaim(
    root,
    () => {
      const charges = readUndoCharges(root);
      let changed = false;
      let next = readCursor(root);
      const scan = withStateFile(root, UNDO_SESSION_LIST, 'read', (list) => {
        if (
          list.stat.size > BigInt(UNDO_SESSION_LIST_LIMIT) ||
          list.stat.size % BigInt(UNDO_SESSION_SLOT) !== 0n
        )
          throw new Error('Invalid undo session list.');
        const slots = Number(list.stat.size) / UNDO_SESSION_SLOT;
        const slot = Buffer.alloc(UNDO_SESSION_SLOT);
        let visited = 0;
        const limit = Math.min(32, slots, remaining);
        while (visited < limit && performance.now() < deadline) {
          next %= slots;
          if (readSync(list.fd, slot, 0, slot.length, next * UNDO_SESSION_SLOT) !== slot.length)
            throw new Error('The undo session list changed.');
          next = (next + 1) % slots;
          visited++;
          budget.names--;
          try {
            if (slot.at(-1) !== 10) continue;
            const id = SESSION.parse(slot.subarray(0, -1).toString('ascii'));
            if (
              charges[id] !== undefined &&
              lstatSync(join(root.path, id), { throwIfNoEntry: false }) === undefined
            ) {
              delete charges[id];
              changed = true;
              continue;
            }
            const ended = checkEnded(root, id);
            if (ended !== undefined) candidates.push({ id, at: ended.at });
          } catch {
            // Unknown directory, owner or path evidence is retained.
            budget.failed = true;
          }
        }
        return { visited, slots };
      });
      if (changed && !publishUndoCharges(root, charges))
        throw new Error('Undo accounting is full.');
      if (scan !== undefined && scan.visited > 0) saveCursor(root, next);
      return scan ?? { visited: 0, slots: 0 };
    },
    0,
  );
}

function inspectSweepFiles(
  folder: InstructionStateDirectory,
  deadline: number,
  budget: NameBudget,
  allowedChild?: string,
): { complete: boolean; files: OwnedFile[] } {
  const names = opendirSync(folder.path);
  const files: OwnedFile[] = [];
  try {
    // Keep time for applying or advancing this batch after checking it.
    while (budget.names > 0 && performance.now() < deadline) {
      const item = names.readSync();
      if (item === null) return { complete: true, files };
      budget.names--;
      if (item.name === allowedChild) continue;
      if (!SAFE_NAME.test(item.name)) throw new Error('The session contains an unknown entry.');
      const path = join(folder.path, item.name);
      const stat = lstatSync(path, { bigint: true });
      files.push({ path, stat: assertStateFilePath(folder, path, stat) });
    }
    return { complete: false, files };
  } finally {
    names.closeSync();
  }
}

function advanceInventory(
  folder: InstructionStateDirectory,
  files: readonly OwnedFile[],
  staging: InstructionStateDirectory,
  deadline: number,
): void {
  for (const file of files) {
    if (performance.now() >= deadline) return;
    const name = basename(file.path);
    if (name === 'index.ndjson' || name === '.owner.json') continue;
    assertStateFilePath(folder, file.path, file.stat);
    assertStateDirectory(staging);
    const destination = join(staging.path, name);
    if (lstatSync(destination, { throwIfNoEntry: false }) !== undefined)
      throw new Error('The retained undo name is already occupied.');
    renameSync(file.path, destination);
    assertStateFilePath(staging, destination, file.stat);
  }
}

function removeSessionFolder(
  folder: InstructionStateDirectory,
  deadline: number,
  budget: NameBudget,
  lastWrite: number,
  releaseCharge: () => void,
): boolean {
  const staging = undoSweepDirectory(folder);
  const inspected = inspectSweepFiles(
    folder,
    deadline - 25,
    budget,
    staging === undefined ? undefined : basename(staging.path),
  );
  if (!inspected.complete) {
    if (inspected.files.length > 0 && performance.now() < deadline - 15) {
      const checked = staging ?? undoSweepDirectory(folder, lastWrite);
      if (checked !== undefined) advanceInventory(folder, inspected.files, checked, deadline);
    }
    return false;
  }

  // The owner marker names the checked staging directory. Images are never
  // destroyed until the remaining original names have all been accounted for.
  retireUndoOwner(folder, lastWrite);
  if (staging !== undefined) {
    const staged = inspectSweepFiles(staging, deadline - 15, budget);
    for (const file of staged.files) {
      if (performance.now() >= deadline) return false;
      assertStateFilePath(staging, file.path, file.stat);
      unlinkSync(file.path);
    }
    if (!staged.complete) return false;
    rmdirSync(staging.path);
  }
  const marker = join(folder.path, '.owner.json');
  const index = join(folder.path, 'index.ndjson');
  const priority = (path: string) => (path === marker ? 2 : path === index ? 1 : 0);
  const files = inspected.files.sort((left, right) => priority(left.path) - priority(right.path));
  for (const file of files) {
    if (performance.now() >= deadline) return false;
    if (file.path === marker) releaseCharge();
    const expected = file.path === marker ? lstatSync(marker, { bigint: true }) : file.stat;
    assertStateFilePath(folder, file.path, expected);
    unlinkSync(file.path);
  }
  rmdirSync(folder.path);
  return true;
}

function claimBusy(cause: unknown): boolean {
  if (cause instanceof OwnedStateBusyError) return true;
  return (
    cause instanceof Error &&
    'code' in cause &&
    typeof cause.code === 'string' &&
    /^SQLITE_BUSY(?:_|$)/u.test(cause.code)
  );
}

export async function sweepEndedUndo(
  home: string,
  retentionDays: number,
  maxStoreBytes: number,
): Promise<'complete' | 'incomplete'> {
  const deadline = performance.now() + 100;
  // Leave room to persist progress even when checking local session folders is slow.
  const scanDeadline = deadline - 50;
  const budget = { names: 512, failed: false };
  try {
    const root = openUndoRoot(home, false);
    if (root === undefined) return 'complete';
    const candidates: SweepCandidate[] = [];
    let scanned = 0;
    let slots = Infinity;
    while (scanned < Math.min(slots, 256) && performance.now() < scanDeadline) {
      const scan = scanSessions(
        root,
        scanDeadline,
        Math.min(256, slots) - scanned,
        budget,
        candidates,
      );
      slots = scan.slots;
      scanned += scan.visited;
      if (scan.visited === 0 || scanned >= Math.min(slots, 256)) break;
      await yieldToLoop();
    }
    let unfinished = scanned < slots;
    let trim = false;
    const now = Date.now();
    const retire = (candidate: SweepCandidate) => {
      try {
        const removed = withUndoRootClaim(
          root,
          () => {
            // A resume could have claimed or updated the session while the loop yielded.
            const row = checkEnded(root, candidate.id);
            if (row === undefined) return true;
            const charges = readUndoCharges(root);
            const total = Object.values(charges).reduce((sum, size) => sum + size, 0);
            trim ||= total >= maxStoreBytes;
            if (
              !row.retiring &&
              now - row.at < retentionDays * DAY &&
              (!trim || total <= maxStoreBytes * 0.9)
            )
              return true;
            const releaseCharge = () => {
              if (charges[candidate.id] === undefined) return;
              delete charges[candidate.id];
              if (!publishUndoCharges(root, charges)) throw new Error('Undo accounting is full.');
            };
            return removeSessionFolder(row.folder, deadline - 10, budget, row.at, releaseCharge);
          },
          0,
        );
        if (!removed) unfinished = true;
      } catch (cause) {
        if (!claimBusy(cause)) budget.failed = true;
        unfinished = true;
      }
    };
    for (const candidate of candidates.sort((left, right) => left.at - right.at)) {
      await yieldToLoop();
      if (performance.now() >= deadline - 10 || budget.names === 0) return 'incomplete';
      retire(candidate);
    }
    return !unfinished && performance.now() < deadline ? 'complete' : 'incomplete';
  } catch (cause) {
    // The zero-timeout root claim deliberately skips a competing writer.
    if (!claimBusy(cause)) budget.failed = true;
    return 'incomplete';
  } finally {
    // One warning per pass. Reaching the time or name budget is routine.
    if (budget.failed) incident('cleanup_failed', { stage: 'cleanup' });
  }
}

export function startUndoSweep(home: string, retentionDays: number, maxStoreMb: number): void {
  if (started.has(home)) return;
  started.add(home);
  setImmediate(() => {
    void sweepEndedUndo(home, retentionDays, maxStoreMb * 1024 * 1024).then((result) =>
      completed.set(home, result),
    );
  });
}

export function undoSweepIncomplete(home: string): boolean {
  return completed.get(home) === 'incomplete';
}
