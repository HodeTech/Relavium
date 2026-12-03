import { createHmac } from 'node:crypto';
import { realpathSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { z } from 'zod';

import { AppendTargetRefusedError, appendToOwnerOnlyFile } from '../engine/owner-only-append.js';
import { stringifyJsonLine } from '../render/sanitize.js';
import type { KeychainStore } from '../secrets/keychain.js';

import {
  FILE_MODE,
  HEX_DIGEST,
  ISO_TIME,
  readRegularFile,
  sameDigest,
  statState,
} from './file-state.js';

/**
 * The remembered-command file, kept only so a person can see and delete it
 * ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §1, OD-U9-38).
 *
 * "Remember this command" is RETIRED in every mode: no card offers it, and nothing reads this file to decide whether a command may
 * run (the chat never opens it). What an older version stored stays on disk, unread, and `relavium permissions list|revoke` stays
 * for one release as housekeeping over it. This module is that housekeeping and nothing else: it lists a project's entries,
 * withdraws one or all of them, and never writes a new entry and never creates the digest key.
 *
 * What an entry is (as [ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2
 * stored it): a record holds a KEYED DIGEST of the argv and never the command, so a listing can name only the program (when it could
 * be named safely), how many arguments follow, and when it was remembered. The digest key lives in the OS keychain beside the
 * provider keys and never enters a file, a log or an event.
 *
 * The file protocol is [ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §5's, for the same
 * reasons: a revoke is one bounded record with a LEADING newline (so a process killed mid-append cannot weld its partial line onto
 * the next record), appended through the owner-only append (the mode `0600` self-healed on every write), and the file is
 * append-only with tombstones. It is opened WITHOUT following a symlink and without blocking (where the platform has those flags; a
 * symlink is refused on every platform by an `lstat`), and only a regular file is read or written.
 *
 * **What a record is worth.** A grant record carries a MAC over all of its fields under the installation key, so a record cannot
 * be forged, relabelled, or minted under a new `id` from a copied one without the key, and a record this key did not make is
 * ignored (and counted). A `revoked` line cancels the grant with that id wherever it sits in the file (a replayed or reordered
 * grant line stays revoked), and two records for one argv are ONE grant that one revoke withdraws. Tombstones are NOT
 * authenticated, which no longer matters: the entries have no effect, so a restored line cannot run anything. `revoke --all` removes
 * the file and the key.
 *
 * **Fail closed, never skip.** Any unparseable line makes the WHOLE store unreadable for the invocation. Skipping a bad line is the
 * tempting answer and the wrong one: a truncated line may be a tombstone, and dropping it would resurrect a grant the person
 * revoked.
 */

/** The file's name under `~/.relavium`. */
const COMMAND_GRANTS_FILE = 'command-grants.ndjson';

/** Where the grants live: beside `history.db`, the terminal outbox and the MCP consent log. */
export function commandGrantsPath(homeDir: string): string {
  return join(homeDir, '.relavium', COMMAND_GRANTS_FILE);
}

/** The keychain account of the per-installation digest key. Not a provider account, so it can never collide with one. */
export const COMMAND_GRANTS_KEY_ACCOUNT = 'relavium-internal:command-grants-digest-key';

/** The bounds of ADR-0118 §2, kept for READING: a file that passes one reads as unreadable, and a revoke that would pass one is refused. */
export const COMMAND_GRANT_LIMITS = Object.freeze({
  perRoot: 64,
  total: 1024,
  lines: 8192,
  bytes: 2 * 1024 * 1024,
});

/** A tombstone is about 110 bytes; this is what a revoke reserves for each line it appends. */
const TOMBSTONE_BYTES_BOUND = 256;
const ROOT_TAG = 'relavium/command-grants/root/v1';
const RECORD_TAG = 'relavium/command-grants/record/v1';
/** What a record's `program` may be: a bare name. Anything else is free text and is never accepted (ADR-0118 §2). */
const BARE_PROGRAM = /^[A-Za-z0-9._+-]{1,64}$/u;
/** What a listing says when the program was not named. */
export const UNNAMED_PROGRAM = '(unnamed program)';

/** What `toISOString()` writes. A free-text time would let a hand-edited line put a newline or an escape into a listing. */
const IsoTime = z.string().regex(ISO_TIME);

const GrantRecordSchema = z
  .object({
    v: z.literal(1),
    id: z.string().regex(/^[0-9a-zA-Z-]{1,64}$/u),
    root: z.string().regex(HEX_DIGEST),
    grant: z.string().regex(HEX_DIGEST),
    program: z.string().regex(BARE_PROGRAM).optional(),
    args: z.number().int().min(0).max(100_000),
    at: IsoTime,
    /** HMAC over every other field under the installation key: see {@link grantRecordMac}. */
    mac: z.string().regex(HEX_DIGEST),
  })
  .strict();
type GrantRecord = z.infer<typeof GrantRecordSchema>;

const TombstoneSchema = z
  .object({
    v: z.literal(1),
    revoked: z.string().regex(/^[0-9a-zA-Z-]{1,64}$/u),
    at: IsoTime,
  })
  .strict();

/** What `relavium permissions list` shows: never the command, only a label. */
export interface GrantSummary {
  /** 1-based, in file order, among THIS root's live grants. `revoke` takes it. */
  readonly index: number;
  readonly id: string;
  /** The program's bare name when it could be named safely, else {@link UNNAMED_PROGRAM}. */
  readonly program: string;
  /** How many arguments follow the program. */
  readonly args: number;
  readonly grantedAt: string;
}

/** Why the store cannot answer or accept a revoke right now. */
export type CommandGrantUnavailable =
  /** The OS keychain is absent, locked, denied or holds an unusable entry: no entry can be verified. */
  | 'no-key'
  /** A line did not parse, or the file passes a bound: the whole store reads as unreadable. */
  | 'unreadable'
  /** The file cannot be written safely (a symlink, a hard link, a permission). */
  | 'unwritable';

export type ListResult =
  | {
      readonly ok: true;
      readonly grants: readonly GrantSummary[];
      /**
       * How many well-formed records of the file this installation's key did not make (a reset keychain, a file from another machine):
       * they are ignored, so a list that shows nothing may be a list that cannot be verified, and the caller says so. Absent when none.
       */
      readonly ignored?: number;
    }
  | { readonly ok: false; readonly reason: CommandGrantUnavailable };

export type RevokeResult =
  | {
      readonly ok: true;
      readonly id: string;
      /** Every record the grant was written as (two processes remembering one argv at once left twins): all are withdrawn. */
      readonly ids: readonly string[];
      /** What was withdrawn, so the confirmation names it: a number taken from an older list can name a different grant. */
      readonly program: string;
      readonly args: number;
    }
  | {
      readonly ok: false;
      /** `full`: the tombstone would pass the line or size bound; only `revoke --all` recovers. */
      readonly reason: CommandGrantUnavailable | 'no-such-grant' | 'full';
    };

/** `removed: false` means there was no file to remove; a file that could not be removed is a failure, never "nothing to remove". */
export type RevokeAllResult =
  | { readonly ok: true; readonly removed: boolean }
  | { readonly ok: false; readonly reason: 'unwritable' };

/** The housekeeping store for ONE project root. */
export interface CommandGrantStore {
  /** This root's live grants, in file order. */
  list: () => ListResult;
  /** Withdraw the grant at the 1-based index of {@link list} by appending a tombstone. */
  revoke: (index: number) => RevokeResult;
  /**
   * Withdraw the grant that CONTAINS this record `id` (a listed grant's `id`, or the id of one of its twins), appending a
   * tombstone for every record of it. Unlike {@link revoke} it names an identity, not a position, so a list read a moment ago
   * cannot make it withdraw a different grant: a grant that is gone is `no-such-grant`.
   */
  revokeById: (id: string) => RevokeResult;
  /** Remove the whole file and the key: the recovery that needs no text editor. Every root's grants go. */
  revokeAll: () => RevokeAllResult;
}

export interface CommandGrantStoreDeps {
  /** The operator's home (the directory that holds `.relavium`). */
  readonly homeDir: string;
  /** The project root the grants are keyed by: its resolved real path is what is digested. */
  readonly projectRoot: string;
  readonly keychain: KeychainStore;
  /** Told once per distinct message when the file cannot be read: a bad line or a bound. Never given a command. */
  readonly notify?: (message: string) => void;
  /** The time a tombstone is dated. */
  readonly now?: () => Date;
}

/**
 * The project root remembered grants are keyed by: the directory that holds the nearest `.relavium/` (else the working
 * directory). One function for every surface that lists them, so a grant listed in one is the grant another lists.
 */
export function commandGrantRoot(cwd: string, projectConfigDir: string | undefined): string {
  return projectConfigDir === undefined ? cwd : dirname(projectConfigDir);
}

/** The canonical root: the resolved real path, so two paths to one tree share grants. Falls back to the resolved path. */
export function canonicalRoot(projectRoot: string): string {
  try {
    // `.native` canonicalizes case and 8.3 names on case-insensitive file systems; the JS version keeps the spelling it was given.
    return realpathSync.native(projectRoot);
  } catch {
    return resolve(projectRoot);
  }
}

/** HMAC-SHA256 over a version tag and the canonical root, under the digest key. */
export function rootDigest(key: Buffer, canonical: string): string {
  return createHmac('sha256', key).update(`${ROOT_TAG}\0`).update(canonical, 'utf8').digest('hex');
}

/**
 * HMAC-SHA256 over a version tag and every field of a grant record (the fields cannot contain NUL, so joining them with it is
 * unambiguous). A record minted without the key, or relabelled, or copied under a new `id`, fails this check and is ignored.
 */
export function grantRecordMac(key: Buffer, record: Omit<GrantRecord, 'mac'>): string {
  return createHmac('sha256', key)
    .update(
      [
        RECORD_TAG,
        record.id,
        record.root,
        record.grant,
        record.program ?? '',
        String(record.args),
        record.at,
      ].join('\0'),
      'utf8',
    )
    .digest('hex');
}

/** A live grant, with the ids of any OTHER records for the same argv (two processes that remembered it at the same moment). */
interface LiveGrant extends GrantRecord {
  readonly twins: readonly string[];
  /** The latest `at` among the grant's records: a renewal (Remember again after a file write) is a twin with a later time. */
  readonly renewedAt: string;
}

interface Fold {
  /** Live grants in file order, one per argv. */
  readonly grants: readonly LiveGrant[];
  /** Well-formed grant records whose MAC did not verify under the key (ignored). */
  readonly foreign: number;
  readonly lines: number;
  readonly bytes: number;
}

type ReadFold = { readonly ok: true; readonly fold: Fold } | { readonly ok: false };

/** A point-in-time read of the installation key. This module never generates it. */
type KeyState =
  | { readonly kind: 'ready'; readonly key: Buffer }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unavailable' };

export function createCommandGrantStore(deps: CommandGrantStoreDeps): CommandGrantStore {
  const path = commandGrantsPath(deps.homeDir);
  const canonical = canonicalRoot(deps.projectRoot);
  const now = deps.now ?? ((): Date => new Date());
  const reported = new Set<string>();

  /** Told once per distinct message: a transient first failure must not use up the notice for a later, persistent one. */
  const report = (message: string): void => {
    if (reported.has(message)) return;
    reported.add(message);
    deps.notify?.(message);
  };

  const readKey = (): KeyState => {
    try {
      const stored = deps.keychain.get(COMMAND_GRANTS_KEY_ACCOUNT);
      if (stored === null) return { kind: 'absent' };
      const key = Buffer.from(stored, 'base64');
      // A short or empty entry is not a key; treating it as one would make the digests guessable.
      if (key.length < 32) return { kind: 'unavailable' };
      return { kind: 'ready', key };
    } catch {
      // Absent, locked or denied: the store is present but unusable. Nothing about the failure is kept (it may carry secrets).
      return { kind: 'unavailable' };
    }
  };

  /** The grants file as text, through the one discipline the permission files share ({@link readRegularFile}); a refusal is told once. */
  const readText = ():
    | { readonly text: string; readonly bytes: number }
    | 'absent'
    | 'unreadable' => {
    const read = readRegularFile(path, COMMAND_GRANT_LIMITS.bytes);
    if (read.kind === 'absent') return 'absent';
    if (read.kind === 'refused') {
      report(unreadableMessage(path, read.why, read.byHand ? REMOVE_BY_HAND : REVOKE_ALL_HINT));
      return 'unreadable';
    }
    return { text: read.text, bytes: read.bytes };
  };

  /**
   * Fold the file. With a `key`, a grant record counts only if its MAC verifies; without one (no key yet) no grant counts, but the
   * file is still parsed so an unreadable one is still reported. A line that is not exactly a grant or a revocation fails the whole
   * store; a well-formed grant with a bad MAC is merely ignored (it may be from an overwritten key).
   */
  const readFold = (key: Buffer | undefined): ReadFold => {
    const read = readText();
    if (read === 'absent')
      return { ok: true, fold: { grants: [], foreign: 0, lines: 0, bytes: 0 } };
    if (read === 'unreadable') return { ok: false };
    const parsed = parseGrantLines(read.text, path, key);
    if (!parsed.ok) {
      report(parsed.message);
      return { ok: false };
    }
    if (parsed.foreign > 0) {
      report(
        `${String(parsed.foreign)} record(s) in ${path} were not made with this installation's key and are ignored; \`relavium permissions revoke --all\` removes the file and the key.`,
      );
    }
    const grants = foldGrants(parsed.records, parsed.revoked);
    if (!withinGrantBounds(grants)) {
      report(unreadableMessage(path, 'it has more grants than the bound'));
      return { ok: false };
    }
    return {
      ok: true,
      fold: { grants, foreign: parsed.foreign, lines: parsed.lines, bytes: read.bytes },
    };
  };

  const rootGrants = (fold: Fold, root: string): readonly LiveGrant[] =>
    fold.grants.filter((grant) => sameDigest(grant.root, root));

  const list = (): ListResult => {
    const state = readKey();
    if (state.kind === 'unavailable') return { ok: false, reason: 'no-key' };
    const folded = readFold(state.kind === 'ready' ? state.key : undefined);
    if (!folded.ok) return { ok: false, reason: 'unreadable' };
    // No key means no entry can be verified: the honest answer is an empty list (and the ignored count), not a fault.
    if (state.kind === 'absent') {
      return {
        ok: true,
        grants: [],
        ...(folded.fold.foreign > 0 ? { ignored: folded.fold.foreign } : {}),
      };
    }
    const root = rootDigest(state.key, canonical);
    return {
      ok: true,
      ...(folded.fold.foreign > 0 ? { ignored: folded.fold.foreign } : {}),
      grants: rootGrants(folded.fold, root).map((grant, offset) => ({
        index: offset + 1,
        id: grant.id,
        program: grant.program ?? UNNAMED_PROGRAM,
        args: grant.args,
        grantedAt: grant.renewedAt,
      })),
    };
  };

  /** Withdraw the live grant `select` picks from this root's grants: one tombstone per record of it (the grant and its twins). */
  const withdraw = (
    select: (
      grants: ReturnType<typeof rootGrants>,
    ) => ReturnType<typeof rootGrants>[number] | undefined,
  ): RevokeResult => {
    const state = readKey();
    if (state.kind === 'unavailable') return { ok: false, reason: 'no-key' };
    const folded = readFold(state.kind === 'ready' ? state.key : undefined);
    if (!folded.ok) return { ok: false, reason: 'unreadable' };
    if (state.kind === 'absent') return { ok: false, reason: 'no-such-grant' };
    const target = select(rootGrants(folded.fold, rootDigest(state.key, canonical)));
    if (target === undefined) return { ok: false, reason: 'no-such-grant' };
    const ids = [target.id, ...target.twins];
    // A tombstone is a line too, and a store at its bound cannot take another one: better to say so than to push the file past
    // the bound, where every grant in it would read as unreadable.
    if (
      folded.fold.lines + ids.length > COMMAND_GRANT_LIMITS.lines ||
      folded.fold.bytes + ids.length * TOMBSTONE_BYTES_BOUND > COMMAND_GRANT_LIMITS.bytes
    )
      return { ok: false, reason: 'full' };
    try {
      for (const id of ids) appendLine(path, { v: 1, revoked: id, at: now().toISOString() });
    } catch {
      return { ok: false, reason: 'unwritable' };
    }
    return {
      ok: true,
      id: target.id,
      ids,
      program: target.program ?? UNNAMED_PROGRAM,
      args: target.args,
    };
  };

  const revoke = (index: number): RevokeResult => withdraw((grants) => grants[index - 1]);

  const revokeById = (id: string): RevokeResult =>
    withdraw((grants) => grants.find((grant) => grant.id === id || grant.twins.includes(id)));

  const revokeAll = (): RevokeAllResult => removeCommandGrantsFile(deps.homeDir, deps.keychain);

  return { list, revoke, revokeById, revokeAll };
}

/**
 * Remove the whole file, for every project, and (best effort) the digest key: the recovery that needs no project root and no
 * readable file. Deleting the key is what makes a restored older copy of the file stop validating, and it clears an unusable
 * keychain entry; a keychain that cannot be reached is ignored, because the file is gone either way. A file that cannot be
 * removed is a failure, never "nothing to remove" (and then the key is kept, so the grants still verify). An unlink removes a
 * symlink itself, not what it points at.
 */
export function removeCommandGrantsFile(
  homeDir: string,
  keychain?: KeychainStore,
): RevokeAllResult {
  const path = commandGrantsPath(homeDir);
  let removed = false;
  if (statState(path) !== undefined) {
    try {
      unlinkSync(path);
      removed = true;
    } catch {
      if (statState(path) !== undefined) return { ok: false, reason: 'unwritable' };
    }
  }
  try {
    keychain?.delete(COMMAND_GRANTS_KEY_ACCOUNT);
  } catch {
    // A locked key is harmless once the file is gone.
  }
  return { ok: true, removed };
}

const REVOKE_ALL_HINT = '`relavium permissions revoke --all` removes it.';
const REMOVE_BY_HAND = 'Remove it by hand.';

/** One line of the grants file, classified: a revocation, a grant whose MAC verifies, a record this key did not make, or a line that is neither. */
type ParsedGrantLine =
  | { readonly kind: 'revocation'; readonly id: string }
  | { readonly kind: 'grant'; readonly record: GrantRecord }
  | { readonly kind: 'foreign' }
  | { readonly kind: 'invalid'; readonly why: string };

function parseGrantLine(line: string, key: Buffer | undefined): ParsedGrantLine {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return { kind: 'invalid', why: 'a line does not parse' };
  }
  const tombstone = TombstoneSchema.safeParse(raw);
  if (tombstone.success) return { kind: 'revocation', id: tombstone.data.revoked };
  const grant = GrantRecordSchema.safeParse(raw);
  if (!grant.success) return { kind: 'invalid', why: 'a line is not a grant or a revocation' };
  // No key, so nothing in the file can be verified: counted, and told like any record this key did not make.
  if (key === undefined) return { kind: 'foreign' };
  const { mac, ...fields } = grant.data;
  return sameDigest(mac, grantRecordMac(key, fields))
    ? { kind: 'grant', record: grant.data }
    : { kind: 'foreign' };
}

type ParsedGrantLines =
  | {
      readonly ok: true;
      readonly records: ReadonlyMap<string, GrantRecord>;
      readonly revoked: ReadonlySet<string>;
      readonly lines: number;
      readonly foreign: number;
    }
  | { readonly ok: false; readonly message: string };

/**
 * The file's lines folded into records and revocations. A line that is not exactly a grant or a revocation, or a file over the line
 * bound, fails the whole store (the message says why); a well-formed grant with a bad MAC is only counted as foreign (it may be from an
 * overwritten key). The first record of an id wins.
 */
function parseGrantLines(text: string, path: string, key: Buffer | undefined): ParsedGrantLines {
  const records = new Map<string, GrantRecord>();
  const revoked = new Set<string>();
  let lines = 0;
  let foreign = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue; // the leading-newline framing and a trailing terminator
    lines += 1;
    if (lines > COMMAND_GRANT_LIMITS.lines)
      return { ok: false, message: unreadableMessage(path, 'it has more lines than the bound') };
    const parsed = parseGrantLine(line, key);
    switch (parsed.kind) {
      case 'invalid':
        return { ok: false, message: unreadableMessage(path, parsed.why) };
      case 'revocation':
        revoked.add(parsed.id);
        break;
      case 'foreign':
        foreign += 1;
        break;
      case 'grant':
        if (!records.has(parsed.record.id)) records.set(parsed.record.id, parsed.record);
        break;
    }
  }
  return { ok: true, records, revoked, lines, foreign };
}

/**
 * The live grants of the records. Revocation does not depend on file order: a replayed or reordered grant line stays revoked. Two live
 * records for one argv are one grant (the first is kept, the other ids are its twins, so revoking it withdraws both, and a renewal is
 * the latest of them).
 */
function foldGrants(
  records: ReadonlyMap<string, GrantRecord>,
  revoked: ReadonlySet<string>,
): LiveGrant[] {
  const byDigest = new Map<string, { record: GrantRecord; twins: string[]; renewedMs: number }>();
  for (const record of records.values()) {
    if (revoked.has(record.id)) continue;
    const identity = `${record.root}:${record.grant}`;
    const seen = byDigest.get(identity);
    const ms = Date.parse(record.at);
    if (seen === undefined) byDigest.set(identity, { record, twins: [], renewedMs: ms });
    else {
      seen.twins.push(record.id);
      if (ms > seen.renewedMs) seen.renewedMs = ms;
    }
  }
  return [...byDigest.values()].map(
    ({ record, twins, renewedMs }): LiveGrant => ({
      ...record,
      twins,
      renewedAt: Number.isNaN(renewedMs) ? record.at : new Date(renewedMs).toISOString(),
    }),
  );
}

/** Whether the grants are within the file's bounds: in all, and per project root. */
function withinGrantBounds(grants: readonly LiveGrant[]): boolean {
  if (grants.length > COMMAND_GRANT_LIMITS.total) return false;
  const perRoot = new Map<string, number>();
  for (const grant of grants) perRoot.set(grant.root, (perRoot.get(grant.root) ?? 0) + 1);
  return ![...perRoot.values()].some((count) => count > COMMAND_GRANT_LIMITS.perRoot);
}

function unreadableMessage(path: string, why: string, recovery: string = REVOKE_ALL_HINT): string {
  return `The remembered-command file ${path} could not be read (${why}). Its entries have no effect now. ${recovery}`;
}

/** The sentence the append's refusal of a link, or of a path that cannot be inspected, carries. */
const REFUSED_LINK_OR_UNINSPECTABLE =
  'the remembered-command file cannot be inspected or is a symbolic link; refusing to write';
const REFUSED_HARD_LINK =
  'the remembered-command file has more than one hard link; refusing to write to it';
/** This store's own sentence for each way the shared append refuses its target. */
const APPEND_REFUSAL_SENTENCES: Readonly<Record<AppendTargetRefusedError['reason'], string>> = {
  symlink: REFUSED_LINK_OR_UNINSPECTABLE,
  'hard-link': REFUSED_HARD_LINK,
  'not-regular': 'the remembered-command file is not a regular file',
};

/**
 * One tombstone, one write, with a LEADING newline (a process killed mid-append leaves a partial last line with no terminator, and
 * appending straight onto it would weld two records into one corrupt line, which the fail-closed fold would turn into an unreadable
 * store). The check by path here refuses a link or a path that cannot be inspected before anything is opened; the append itself is
 * the CLI's shared single-descriptor one ({@link appendToOwnerOnlyFile}): opened without following a symlink and without blocking
 * where the platform allows, and checked on the descriptor to be a regular file with one name, so a path swapped for a link or a
 * FIFO after the read is neither written through nor waited on. Its refusals keep this store's own sentences. A revoke only ever
 * follows a read of a file that exists, so it never creates the directory.
 */
function appendLine(path: string, record: object): void {
  const seen = statState(path);
  if (seen === 'error' || seen?.isSymbolicLink() === true)
    throw new Error(REFUSED_LINK_OR_UNINSPECTABLE);
  try {
    appendToOwnerOnlyFile(path, `\n${stringifyJsonLine(record)}\n`, FILE_MODE);
  } catch (error) {
    if (!(error instanceof AppendTargetRefusedError)) throw error;
    throw new Error(APPEND_REFUSAL_SENTENCES[error.reason]);
  }
}
