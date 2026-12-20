import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';

import { createClient, type Db } from '@relavium/db';

import { CliError } from '../process/errors.js';

class HeldWriter extends CliError {}
function heldSession(): CliError {
  return new HeldWriter(
    'invalid_invocation',
    'This conversation is open in another Relavium host. Close that host before resuming it.',
  );
}

/** Retain the same OS claim across a Home model switch while its writers run in sequence. */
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

/** Home may keep a draft or paused queue after the persister has closed.
 * Keep its existing OS claim until the controller releases that identity
 * or the same Home takes it back for adoption. No new lock file is needed. */
export function homeWriterClaims(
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

// A host that takes its claim after maintenance's final probe must
// observe the commit before adoption. Never wait on the opposite lock.
function admitHistoryWriter(db: Db): void {
  const client = db.$client;
  const timeout: unknown = client.pragma('busy_timeout', { simple: true });
  if (
    client.inTransaction ||
    typeof timeout !== 'number' ||
    !Number.isSafeInteger(timeout) ||
    timeout < 0
  )
    throw new CliError('invalid_invocation', 'Could not verify access to local history.');
  try {
    client.pragma('busy_timeout = 0');
    client.transaction(() => {}).immediate();
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'SQLITE_BUSY')
      throw new CliError('invalid_invocation', 'History is busy. Wait a moment and try again.');
    throw new CliError('invalid_invocation', 'Could not verify access to local history.');
  } finally {
    client.pragma(`busy_timeout = ${String(timeout)}`);
  }
}

/** SQLite holds the operator's per-session writer lock until close or process exit. */
export function claimSessionWriter(root: string, sessionId: string, history?: Db): () => void {
  const release = takeWriter(root, sessionId, true);
  if (!release) throw heldSession();
  try {
    // Takeover is safe only when an accounting child of a previous host
    // has also stopped writing. Keep the primary lock across this probe.
    takeWriter(root, sessionId, false, true)?.();
    if (history) admitHistoryWriter(history);
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

/** Maintenance already owns admission to the history DB at publication.
 * Probe existing claims only. Missing claims must not create lock files
 * for every historical session during a read-only preview. Fail closed. */
export function sessionWriterHeld(root: string, sessionId: string): boolean {
  try {
    takeWriter(root, sessionId, false)?.();
    takeWriter(root, sessionId, false, true)?.();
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
  const release = takeWriter(root, sessionId, true, true);
  if (!release) throw heldSession();
  return release;
}

function takeWriter(root: string, sessionId: string, create: boolean, title = false) {
  const directory = join(root, 'session-writers');
  const name = createHash('sha256').update(sessionId, 'utf8').digest('hex');
  const path = join(directory, name + (title ? '.titles.db' : '.db'));
  let close: (() => void) | undefined;
  try {
    if (create) mkdirSync(directory, { mode: 0o700, recursive: true });
    const parent = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
    if (parent === undefined) return undefined;
    const uid = process.getuid?.();
    if (
      !parent.isDirectory() ||
      (uid !== undefined && (parent.uid !== BigInt(uid) || (parent.mode & 0o077n) !== 0n))
    )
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
    if (
      !file.isFile() ||
      file.nlink !== 1n ||
      (uid !== undefined && (file.uid !== BigInt(uid) || (file.mode & 0o077n) !== 0n))
    )
      throw new Error('Private session writer file is unavailable.');
    const owner = createClient(path);
    close = () => {
      if (owner.sqlite.open) owner.sqlite.close();
    };
    const current = lstatSync(path, { bigint: true });
    const currentParent = lstatSync(directory, { bigint: true });
    if (
      current.dev !== file.dev ||
      current.ino !== file.ino ||
      currentParent.dev !== parent.dev ||
      currentParent.ino !== parent.ino
    )
      throw new Error('Session writer storage changed.');
    // A second chat must get an immediate, actionable answer. It cannot wait
    // for the SQLite default timeout while the first user is at the composer.
    owner.sqlite.pragma('busy_timeout = 0');
    owner.sqlite.exec('BEGIN IMMEDIATE');
    return close;
  } catch (cause) {
    close?.();
    if (cause instanceof Error && 'code' in cause && cause.code === 'SQLITE_BUSY')
      throw heldSession();
    throw new CliError(
      'invalid_invocation',
      'Relavium could not confirm exclusive access to this conversation.',
    );
  }
}
