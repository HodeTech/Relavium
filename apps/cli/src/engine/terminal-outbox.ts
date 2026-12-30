/**
 * The CLI's {@link TerminalOutbox} — a terminal the store would not accept, held in a SEPARATE FILE
 * ([ADR-0078](../../../../docs/decisions/0078-ordered-durable-append-and-the-terminal-outbox.md) §4).
 *
 * **The separate file is the whole decision, not an implementation detail.** The store that must hold a
 * refused terminal is the store that just refused it: a full disk, a corrupt `history.db`, or an exhausted
 * `SQLITE_BUSY` budget fails an outbox row for exactly the reason it failed the terminal. The maintainer
 * ruled for real fault isolation over the cheaper in-database row, so this writes its own small file beside
 * the database and never opens the database at all.
 *
 * **One line per entry, newest-wins per run.** The format is NDJSON — an append-only log read whole, with the
 * LAST line for a run winning. Append rather than rewrite because the process writing here has already
 * demonstrated that a write failed; a rewrite that dies mid-truncate loses every other run's entry too. The
 * file is small by construction (one line per run whose terminal could not be written, which is meant to be
 * approximately never). A removal appends a tombstone so a concurrent write cannot be lost to a rewrite.
 *
 * **`0600`, like `history.db`.** A terminal payload carries `run:completed.outputs`, which may contain
 * sensitive user/tool content. Masking structured secret inputs is not universal output redaction.
 * The file inherits [ADR-0050](../../../../docs/decisions/0050-cli-history-db-at-rest-posture.md)'s
 * posture rather than defaulting to whatever the umask says.
 *
 * **Nothing here throws for a caller that cannot recover.** The engine calls `put` from inside its terminal
 * path, having already failed one write; a throw would break exactly-one-terminal on the way out of the code
 * that exists to protect it. `put` reports failure by leaving the entry unwritten — the run already reports
 * `uncertain`, which is the honest floor ADR-0078 §4's Consequences records. Recovery can report an
 * incomplete pass. Both `list` and `remove` reject with fixed messages when the operation fails.
 */

import { existsSync, lstatSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

import { RunEventSchema, type RunEvent, type TerminalOutbox } from '@relavium/shared';

import { readRegularFile } from '../permissions/file-state.js';
import { stringifyJsonLine } from '../render/sanitize.js';
import { appendToOwnerOnlyFile } from './owner-only-append.js';

/** Owner-only, matching `history.db` (ADR-0050). A no-op on Windows, as the at-rest guard there is the ACL. */
const FILE_MODE = 0o600;

/**
 * The most bytes of outbox {@link readEntries} reads, 32 MiB. An entry is one terminal event (bounded by the run-event size guard) and
 * the file is "approximately never" written, so this is far past a real outbox; one past it is a planted or runaway file, and it is
 * refused as unreadable rather than read whole into memory.
 */
export const MAX_OUTBOX_BYTES = 32 * 1024 * 1024;

/** The `errno` code of a Node fs error (`ENOENT`, `EACCES`, …), or `undefined` if it is not one. */
function errnoCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code: unknown = err.code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** The tombstone marker key. Deliberately not a `RunEvent` field, so a tombstone can never parse as one. */
const TOMBSTONE_KEY = '__relaviumOutboxRemoved';

/** The runId a tombstone line resolves, or `undefined` when the line is not a tombstone. */
function tombstoneRunId(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const value: unknown = Object.getOwnPropertyDescriptor(raw, TOMBSTONE_KEY)?.value;
  return typeof value === 'string' ? value : undefined;
}

/**
 * Read every line, keeping the LAST entry per run; unreadable LINES are skipped, never fatal.
 *
 * An absent file holds nothing. A file that exists but cannot be read is NOT empty: it throws a fixed error, so
 * `list` rejects and a reader can tell "nothing held" from "could not look". That difference is what keeps a
 * reconcile from repairing a run whose held terminal it could not see (ADR-0078 §4), and what lets `status` warn.
 *
 * **A link, a FIFO, a device, a directory or a file over {@link MAX_OUTBOX_BYTES} is "could not look", not a file to read.** The
 * read goes through the same descriptor discipline as the operator's permission files (`readRegularFile`: no link followed, no
 * wait on a FIFO, the size checked on the descriptor), so it is symmetric with the write, which already refused a link. The reader
 * parses what it finds as terminal events and persists them, so a planted link to attacker-chosen text would otherwise be a way to
 * fabricate one.
 */
function readEntries(path: string): Map<string, RunEvent> {
  const held = new Map<string, RunEvent>();
  const read = readRegularFile(path, MAX_OUTBOX_BYTES);
  if (read.kind === 'absent') return held;
  // Fixed text: a filesystem error may carry a private path.
  if (read.kind === 'refused') throw new Error('the terminal outbox could not be read');
  const { text } = read;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue; // a partial line from a killed process — one lost entry, never a lost file
    }
    // A tombstone: `remove` appends one rather than rewriting the file, because rewriting raced a
    // concurrent process's append and destroyed it. Order matters — a run put again AFTER its tombstone is
    // held again, which is what a retry that fails a second time must produce.
    const tombstoned = tombstoneRunId(raw);
    if (tombstoned !== undefined) {
      held.delete(tombstoned);
      continue;
    }
    try {
      // Parsed through the canonical schema, not trusted: this file is read on a LATER start, by a binary
      // that may differ from the one that wrote it, and a malformed line must not become a fabricated
      // terminal. A line that does not parse is dropped — the same posture the run-event reader takes.
      const parsed = RunEventSchema.parse(raw);
      if (parsed.runId !== undefined) held.set(parsed.runId, parsed);
    } catch {
      continue;
    }
  }
  return held;
}

// A predecessor's startup drain discards terminals for runs it cannot
// enumerate. Only the reviewed tree owner can acknowledge these entries.
export function compositionOutboxPath(path: string) {
  return path + '.composition';
}
export async function listHistoryTerminals(path: string) {
  const [base, tree] = await Promise.all([
    createFileTerminalOutbox(path).list(),
    createFileTerminalOutbox(compositionOutboxPath(path)).list(),
  ]);
  return [...base, ...tree];
}
export function historyTerminalStamp(path: string) {
  const base = terminalOutboxStamp(path),
    tree = terminalOutboxStamp(compositionOutboxPath(path));
  if (base !== undefined && tree !== undefined) return base + '|' + tree;
  return undefined;
}

/** History maintenance excludes runs with a terminal still held for recovery. */
export function readHeldTerminalRunIds(path: string): ReadonlySet<string> {
  return new Set([...readEntries(path).keys(), ...readEntries(compositionOutboxPath(path)).keys()]);
}

/**
 * The stamp of the outbox file at `path`: its size and modification time, or `absent` for a file that is not there. A poll compares two
 * stamps to know the file did not change and does not parse it again. Every write here APPENDS (a put adds a line, a removal adds a
 * tombstone), so a change always changes the size. `undefined` when the file cannot be looked at (the caller then reads it whole).
 */
export function terminalOutboxStamp(path: string): string | undefined {
  try {
    const stat = statSync(path);
    return `${String(stat.size)}:${String(stat.mtimeMs)}`;
  } catch (error) {
    return errnoCode(error) === 'ENOENT' ? 'absent' : undefined;
  }
}

/**
 * Create the file-backed outbox at `path` (conventionally `~/.relavium/terminal-outbox.ndjson`).
 *
 * The directory is assumed to exist — the same one `history.db` lives in, created with `0700` by the history
 * opener. Creating it here would duplicate that permission logic in a second place.
 */
export function createFileTerminalOutbox(path: string): TerminalOutbox {
  /**
   * One append through ONE descriptor, refusing to write through a SYMLINK (or any file that is not a regular one) at the outbox path.
   *
   * `appendFileSync` and `chmodSync` both follow links, so a process that replaced this file with one turned the outbox into a write
   * primitive against any file the CLI can write. The first guard was an `lstat` before the two path-based calls
   * ([ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §5, added with the identical guard on the MCP
   * consent store); a link put there AFTER the `lstat` was still followed. The open is now `O_NOFOLLOW`, the regular-file check is
   * the descriptor's, and the write and the `0600` mode go to that same descriptor ({@link appendToOwnerOnlyFile}).
   * Each caller handles a refusal according to its recovery contract.
   */
  const append = (text: string): void => {
    appendToOwnerOnlyFile(path, text, FILE_MODE);
  };

  return {
    put: (event) => {
      try {
        if (!existsSync(dirname(path))) return Promise.resolve();
        // **A LEADING newline, not only a trailing one** — found by this file's own test. A process killed
        // mid-append leaves a partial last line with no terminator; appending straight onto it CONCATENATES,
        // producing one corrupt line that swallows the NEW entry as well as the truncated one. So a crash
        // during the write that this outbox exists to survive would have cost the very next terminal. The
        // reader skips blank lines, so the extra byte is free, and this needs no read of the existing file —
        // which matters, because `put` runs on a path that has just seen I/O fail.
        //
        // `stringifyJsonLine`, not a bare `JSON.stringify` — this line is read back and re-parsed, and the
        // payload carries model output. The escape is lossless, so the round-trip is exact (`CR-03`).
        append(`\n${stringifyJsonLine(event)}\n`); // never through a link (ADR-0084 §5)
      } catch {
        // Deliberately silent — see the module docblock. The run reports `uncertain` either way.
      }
      return Promise.resolve();
    },
    list: () => {
      try {
        return Promise.resolve([...readEntries(path).values()]);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    remove: (runId) => {
      try {
        // An absent entry needs no cleanup. Keep lookup failures and dangling links
        // distinguishable from absence, and leave write authority to the descriptor.
        if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return Promise.resolve();
        // **A TOMBSTONE, not a rewrite — and the rewrite it replaces was a real data-loss race.** Reproduced
        // against this file: a concurrent `relavium` process appending a `put()` inside another process's
        // truncate-then-write window had its terminal SILENTLY DESTROYED, with no error on either side. That
        // is exactly the unrecoverable loss ADR-0078 §4 exists to close, reintroduced by the compaction.
        // Concurrent processes over one `~/.relavium` are a first-class, designed-for scenario here
        // (ADR-0073, ADR-0064 §5), not an edge case.
        //
        // So the file is now append-only in BOTH operations, which is also what the docblock above always
        // claimed. A removal appends one marker line and the reader drops the run when it sees one. The file
        // grows by a line per resolved entry rather than shrinking, which is affordable by construction: an
        // entry exists only for a run whose terminal write failed, which is meant to be approximately never.
        append(`\n${stringifyJsonLine({ [TOMBSTONE_KEY]: runId })}\n`); // never through a link (ADR-0084 §5)
      } catch {
        // The engine keeps a durable terminal and can report incomplete cleanup.
        // A later drain retries the removal without replaying the terminal.
        return Promise.reject(new Error('the terminal outbox removal could not be recorded'));
      }
      return Promise.resolve();
    },
  };
}
