import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

import { acquireHistoryClaim, HistoryArchiveError } from '@relavium/db';

import { CliError } from '../process/errors.js';

class HeldWriter extends CliError {}
class WriterCapacity extends CliError {}
class HistoryBusy extends CliError {}

function reservationError(cause: unknown) {
  if (cause instanceof WriterCapacity) return new HistoryArchiveError('limit', { cause });
  if (cause instanceof HistoryBusy) return new HistoryArchiveError('busy', { cause });
  if (cause instanceof HeldWriter) return new HistoryArchiveError('changed', { cause });
  return new HistoryArchiveError('storage', { cause });
}

function heldSession(): CliError {
  return new HeldWriter(
    'invalid_invocation',
    'This conversation is open in another Relavium host. Close that host before resuming it.',
  );
}

/** Retain the same OS claim across a model switch while its writers run in sequence. */
function retainSessionWriter(acquire: () => () => void): () => () => void {
  let users = 0;
  let close: (() => void) | undefined;
  return () => {
    close ??= acquire();
    users += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      users -= 1;
      if (users === 0) {
        const release = close;
        close = undefined;
        release?.();
      }
    };
  };
}

/** A host may keep a draft or paused queue after the persister has closed.
 * Keep its existing OS claim until the controller releases that identity
 * or the same host takes it back for adoption. No new lock file is needed. */
export function sessionWriterClaims(
  held: (id: string) => boolean,
  retiring: (id: string) => boolean,
  active: (id: string) => boolean,
  close: (release: () => void) => void,
) {
  const parked = new Map<string, () => void>();
  let closed = false;
  const prune = () => {
    for (const [id, release] of parked) {
      if (!closed && (retiring(id) || held(id))) continue;
      parked.delete(id);
      close(release);
    }
  };
  return {
    prune,
    retain(id: string, acquire: () => () => void) {
      return retainSessionWriter(() => {
        if (closed) throw heldSession();
        const saved = parked.get(id);
        if (saved && (retiring(id) || active(id))) throw heldSession();
        const release = saved ?? acquire();
        parked.delete(id);
        return () => {
          if (!closed && (retiring(id) || held(id))) parked.set(id, release);
          else release();
        };
      });
    },
    close() {
      closed = true;
      prune();
    },
  };
}

// Hold the same claim as older clients until the visibility transaction
// ends. An empty probe alone would leave a final takeover window.
export function reserveHistoryWriter(root: string, id: string): () => void {
  try {
    // Reserve the child slot first. Maintenance must never pass for a
    // title worker's live parent, even during an interrupted handoff.
    const child = takeWriter(root, id, true, 'title');
    if (!child) throw heldSession();
    try {
      const primary = takeWriter(root, id, true);
      if (!primary) throw heldSession();
      return () => {
        try {
          primary();
        } finally {
          child();
        }
      };
    } catch (cause) {
      child();
      throw cause;
    }
  } catch (cause) {
    throw reservationError(cause);
  }
}

/** SQLite holds the operator's per-session writer lock until close or process exit. */
export function claimSessionWriter(root: string, sessionId: string): () => void {
  const release = takeWriter(root, sessionId, true);
  if (!release) throw heldSession();
  try {
    // Takeover is safe only when an accounting child of a previous host
    // has also stopped writing. Keep the primary lock across this probe.
    takeWriter(root, sessionId, false, 'title')?.();
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

/** Maintenance already owns admission to the history DB at publication.
 * Probe existing claims only. Missing claims must not create lock files
 * for every historical session during a read-only preview. Fail closed. */
export function sessionWriterHeld(root: string, sessionId: string, phase?: 'preview'): boolean {
  try {
    takeWriter(root, sessionId, false, 'chat', phase)?.();
    takeWriter(root, sessionId, false, 'title', phase)?.();
    return false;
  } catch {
    return true;
  }
}

/** Held by one accounting child until its last database connection closes. */
export function claimTitleWriter(root: string, sessionId: string) {
  // Only an already-running host can delegate. An uncontended probe
  // proves there is no original owner, even after the child has started.
  try {
    takeWriter(root, sessionId, false)?.();
    throw new Error('No session writer.');
  } catch (error) {
    if (!(error instanceof HeldWriter)) throw error;
  }
  const release = takeWriter(root, sessionId, true, 'title');
  if (!release) throw heldSession();
  return release;
}

// Hosted legs may overlap during an engine handoff. A shared read on
// this per-run file excludes maintenance without extending the engine lease.
export function holdHostedRun(root: string, id: string): () => void {
  const release = takeWriter(root, id, true, 'run');
  if (!release) throw new CliError('invalid_invocation', 'Could not protect workflow history.');
  return release;
}

/** Keep sole access through selective publication, where peer readers remain open. */
export function reserveHostedRun(root: string, id: string): () => void {
  try {
    const close = takeWriter(root, id, true, 'run-reservation');
    if (!close) throw heldSession();
    return close;
  } catch (cause) {
    throw reservationError(cause);
  }
}

export function hostedRunHeld(root: string, id: string, phase?: 'preview'): boolean {
  try {
    takeWriter(root, id, false, 'run', phase)?.();
    return false;
  } catch {
    return true;
  }
}

type WriterKind = 'chat' | 'title' | 'run' | 'run-reservation';
function usesRunDirectory(kind: WriterKind) {
  return kind === 'run' || kind === 'run-reservation';
}
function writerFailure(cause: unknown, kind: WriterKind): never {
  if (
    cause instanceof Error &&
    'code' in cause &&
    (cause.code === 'EMFILE' || cause.code === 'ENFILE')
  )
    throw new WriterCapacity(
      'invalid_invocation',
      'Too many local files are open. Try a smaller selection.',
    );
  if (kind !== 'run' && cause instanceof Error && 'code' in cause && cause.code === 'SQLITE_BUSY')
    throw heldSession();
  // A transient WAL conflict is not proof of a parent host. In particular
  // it must never admit a title child on the HeldWriter path.
  if (
    cause instanceof Error &&
    'code' in cause &&
    typeof cause.code === 'string' &&
    (cause.code.startsWith('SQLITE_BUSY') || cause.code.startsWith('SQLITE_LOCKED'))
  )
    throw new HistoryBusy('invalid_invocation', 'Local history is busy. Try again in a moment.');
  if (usesRunDirectory(kind))
    throw new CliError('invalid_invocation', 'Could not verify access to workflow history.');
  throw new CliError(
    'invalid_invocation',
    'Relavium could not confirm exclusive access to this conversation.',
  );
}
function privateWriterEntry(entry: import('node:fs').BigIntStats, uid: number | undefined) {
  return uid === undefined || (entry.uid === BigInt(uid) && (entry.mode & 0o077n) === 0n);
}
function takeWriter(
  root: string,
  sessionId: string,
  create: boolean,
  kind: WriterKind = 'chat',
  phase?: 'preview',
) {
  const runClaim = usesRunDirectory(kind);
  const directory = join(root, runClaim ? 'run-holders' : 'session-writers');
  const name = createHash('sha256').update(sessionId, 'utf8').digest('hex');
  const path = join(directory, name + (kind === 'title' ? '.titles.db' : '.db'));
  let close: (() => void) | undefined;
  try {
    if (create) mkdirSync(directory, { mode: 0o700, recursive: true });
    const parent = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    if (parent === undefined) return undefined;
    const uid = process.getuid?.();
    if (!parent.isDirectory() || !privateWriterEntry(parent, uid))
      throw new Error('Private session writer directory is unavailable.');
    if (!create && !lstatSync(path, { throwIfNoEntry: false })) return undefined;
    const fd = openSync(
      path,
      constants.O_RDWR | (create ? constants.O_CREAT : 0) | constants.O_NOFOLLOW,
      0o600,
    );
    const file = (() => {
      try {
        return fstatSync(fd, { bigint: true });
      } finally {
        closeSync(fd);
      }
    })();
    if (!file.isFile() || file.nlink !== 1n || !privateWriterEntry(file, uid))
      throw new Error('Private session writer file is unavailable.');
    const runMode = kind === 'run' && create ? 'reader' : 'exclusive';
    close = acquireHistoryClaim(path, runClaim ? runMode : 'writer', phase);
    const current = lstatSync(path, { bigint: true });
    const currentParent = lstatSync(directory, { bigint: true });
    if (
      current.dev !== file.dev ||
      current.ino !== file.ino ||
      currentParent.dev !== parent.dev ||
      currentParent.ino !== parent.ino
    )
      throw new Error('Session writer storage changed.');
    return close;
  } catch (cause) {
    close?.();
    writerFailure(cause, kind);
  }
}
